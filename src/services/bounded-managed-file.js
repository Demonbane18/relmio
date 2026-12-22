// Bounded descriptor reads shared by inventory and doctor. Windows Node lacks
// O_NOFOLLOW/O_NONBLOCK: open may follow a swapped leaf or wait on a swapped
// pipe before stat can reject it. Identity checks reject ordinary leaf swaps
// before reading, but pathname checks cannot make traversal atomic.
import { constants as fileConstants } from "node:fs";

export const MAX_MANAGED_TEXT_BYTES = 512 * 1024;
export const MAX_ROOT_MARKER_BYTES = 1024;
export const MAX_INSTALL_MARKER_BYTES = 16 * 1024;
export const MAX_MIGRATION_JOURNAL_BYTES = 4 * 1024;
const OWNED_FILE_MISMATCH = "relmio-owned-file-mismatch";

export function ownedFileMismatch(message) {
  return Object.assign(new Error(message), { code: OWNED_FILE_MISMATCH });
}

export function isOwnedFileMismatch(error) {
  return error?.code === OWNED_FILE_MISMATCH;
}

function regularWithin(metadata, maxBytes) {
  return metadata?.isFile?.() === true
    && metadata.isSymbolicLink?.() !== true
    && Number.isSafeInteger(Number(metadata.size))
    && metadata.size >= 0
    && metadata.size <= maxBytes;
}

export function sameFileIdentity(left, right) {
  return left.dev !== undefined && left.ino !== undefined
    && left.dev === right.dev && left.ino === right.ino;
}

export async function readBoundedRegularFile(fileSystem, path, maxBytes = MAX_MANAGED_TEXT_BYTES, { afterOpen, encoding = "utf8" } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new TypeError("The managed file limit is invalid.");
  }
  const listed = await fileSystem.lstat(path, { bigint: true });
  if (!regularWithin(listed, maxBytes)) {
    throw new Error("Relmio refuses an oversized or unsafe managed file.");
  }
  const flags = fileConstants.O_RDONLY | (fileConstants.O_NOFOLLOW ?? 0) | (fileConstants.O_NONBLOCK ?? 0);
  const handle = await fileSystem.open(path, flags);
  try {
    const opened = await handle.stat({ bigint: true });
    if (!regularWithin(opened, maxBytes) || !sameFileIdentity(listed, opened)) {
      throw new Error("Relmio refuses an oversized or unsafe managed file.");
    }
    if (afterOpen) await afterOpen();
    const buffer = Buffer.alloc(Number(opened.size));
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!Number.isInteger(bytesRead) || bytesRead <= 0 || bytesRead > buffer.length - offset) {
        throw new Error("Relmio could not read the complete managed file.");
      }
      offset += bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    if (!regularWithin(after, maxBytes) || after.size !== opened.size || !sameFileIdentity(opened, after)) {
      throw new Error("Relmio refuses an oversized or unsafe managed file.");
    }
    return encoding === null ? buffer : buffer.toString(encoding);
  } finally {
    await handle.close();
  }
}
