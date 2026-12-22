import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { getLocalN8nStackLabels, LOCAL_N8N_PINS, localN8nPin, stackDataVolume, validStackOperationId, validateLocalN8nStackMarker } from "../domain/local-n8n-stack.js";
import { isolatedN8nCompose, renderStackCompose } from "../templates/local-n8n-stack/index.js";

export const digest = data => createHash("sha256").update(data).digest("hex");
export const fingerprint = data => digest(JSON.stringify(data));
export const validDigest = value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
export const backupRoot = root => join(dirname(root), "n8n-backups");
export const backupLocation = id => `~/.relmio/local/n8n-backups/${id}`;

export function requireEvidence(condition) {
  if (!condition) throw new Error("Local n8n ownership or backup verification failed.");
}

export async function exists(fs, path) {
  try { await fs.lstat(path); return true; } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export async function checkPath({ fileSystem, platform, lockDownPath }, path, kind = "directory", publicFile = false) {
  const stat = await fileSystem.lstat(path);
  requireEvidence(!stat.isSymbolicLink() && (kind === "file" ? stat.isFile() && stat.nlink === 1 && stat.size <= 65536 : stat.isDirectory()));
  if (platform === "win32") await lockDownPath(path, { platform, kind, verifyOnly: true, verifyEffectiveOwnerOnly: kind === "file" });
  else requireEvidence(stat.uid === process.getuid() && (stat.mode & (publicFile ? 0o022 : 0o077)) === 0);
}

export async function readPrivate(ctx, path, publicFile) {
  await checkPath(ctx, path, "file", publicFile);
  return ctx.fileSystem.readFile(path, "utf8");
}

export async function syncDirectory(ctx, path) {
  if (ctx.platform === "win32") return;
  const dir = await ctx.fileSystem.open(path, "r");
  try { await dir.sync(); } finally { await dir.close(); }
}

export async function publish(ctx, path, contents) {
  const fs = ctx.fileSystem;
  const temp = `${path}.tmp-${randomUUID()}`;
  const handle = await fs.open(temp, "wx", 0o600);
  try {
    try {
      await ctx.lockDownPath(temp, { platform: ctx.platform, kind: "file" });
      await handle.writeFile(contents);
      await handle.sync();
    } finally { await handle.close(); }
    await fs.rename(temp, path);
    await syncDirectory(ctx, dirname(path));
    requireEvidence(await readPrivate(ctx, path) === contents);
  } catch (error) {
    if (await exists(fs, temp)) await fs.unlink(temp);
    throw error;
  }
}

export async function docker(ctx, args, input, timeoutMs = 60000) {
  const result = await ctx.runProcess({ file: "docker", args, cwd: ctx.cwd, dockerHost: ctx.marker.dockerHost,
    timeoutMs, maxOutputBytes: 1024 * 1024, ...(input === undefined ? {} : { input }) });
  requireEvidence(result.code === 0 && typeof result.stdout === "string");
  return result.stdout.trim();
}

export async function inspect(ctx, kind, name) {
  return JSON.parse(await docker(ctx, [kind, "inspect", "--format", "{{json .}}", name]));
}

export function ownedLabels(marker, labels) {
  return labels?.["com.docker.compose.project"] === marker.projectName &&
    Object.entries(getLocalN8nStackLabels(marker)).every(([key, value]) => labels[key] === value);
}

export function workingLabels(marker, operationId) {
  requireEvidence(validStackOperationId(operationId));
  return { ...getLocalN8nStackLabels(marker), "io.relmio.upgrade": operationId };
}

export async function composeService(ctx, spec, suffix) {
  const text = renderStackCompose(ctx.marker, spec);
  const input = isolatedN8nCompose(text, ctx.marker, stackDataVolume(ctx.marker, spec.operationId ?? null));
  return docker(ctx, ["compose", "--project-name", ctx.marker.projectName, "--env-file", ".env", "--file", "-", ...suffix], input);
}

export function runtimeFingerprint(config, overrides = {}) {
  const env = new Map();
  for (const line of config.Env) {
    const i = line.indexOf("=");
    requireEvidence(i > 0 && !env.has(line.slice(0, i)));
    env.set(line.slice(0, i), line.slice(i + 1));
  }
  for (const [name, value] of Object.entries(overrides)) env.set(name, value);
  return fingerprint([config.User, config.Entrypoint ?? [], config.Cmd ?? [], [...env].sort()]);
}

export async function imageBinding(ctx, spec) {
  const image = await inspect(ctx, "image", localN8nPin(spec.version));
  requireEvidence(typeof image.Id === "string" && /^sha256:[a-f0-9]{64}$/u.test(image.Id));
  const { services } = JSON.parse(await composeService(ctx, spec, ["config", "--format", "json"]));
  return { image: image.Id, runtime: runtimeFingerprint(image.Config, services.n8n.environment) };
}

export async function volumeIdentity(ctx, operationId, tls = false, container) {
  const name = tls ? `${ctx.marker.projectName}_sandbox-tls` : stackDataVolume(ctx.marker, operationId);
  const v = await inspect(ctx, "volume", name);
  requireEvidence(v.Name === name && v.Driver === "local" && v.Scope === "local" &&
    (!v.Options || Object.keys(v.Options).length === 0) && typeof v.Mountpoint === "string" && v.Mountpoint.endsWith(`/${name}/_data`) &&
    typeof v.CreatedAt === "string" && Number.isFinite(Date.parse(v.CreatedAt)));
  if (operationId) {
    const expected = workingLabels(ctx.marker, operationId);
    requireEvidence(Object.keys(v.Labels).length === Object.keys(expected).length &&
      Object.entries(expected).every(([key, value]) => v.Labels[key] === value));
  } else requireEvidence(ownedLabels(ctx.marker, v.Labels) && v.Labels["com.docker.compose.volume"] === (tls ? "sandbox-tls" : "n8n-data"));
  if (container) {
    const mount = container.Mounts[0];
    requireEvidence(mount.Source === v.Mountpoint && !mount.Subpath && !mount.SubPath &&
      !container.HostConfig.Mounts?.some(item => item.VolumeOptions?.Subpath || item.VolumeOptions?.SubPath));
  }
  return fingerprint([v.Name, v.CreatedAt, v.Mountpoint, v.Driver, v.Scope, v.Labels]);
}

export async function assertExclusive(ctx, volume, id = "") {
  const ids = await docker(ctx, ["ps", "--all", "--no-trunc", "--quiet", "--filter", `volume=${volume}`]);
  requireEvidence(ids === id);
}

export async function attestLegacyContainer(ctx) {
  const { marker } = ctx;
  const name = `${marker.projectName}-n8n-1`;
  const c = await inspect(ctx, "container", name);
  const mount = c.Mounts[0];
  requireEvidence(validDigest(c.Id) && c.Name === `/${name}` && ownedLabels(marker, c.Config.Labels) &&
    c.Config.Labels["com.docker.compose.service"] === "n8n" && !c.Config.Labels["io.relmio.upgrade"] &&
    c.Mounts.length === 1 && mount.Type === "volume" && mount.Name === stackDataVolume(marker) &&
    mount.Destination === "/home/node/.n8n" && mount.RW === true);
  await volumeIdentity(ctx, null, false, c);
  const versions = marker.schemaVersion === 1 ? ["2.36.8"] : marker.schemaVersion === 2 ? ["2.42.5"] :
    Object.keys(LOCAL_N8N_PINS).filter(version => version !== "2.36.8");
  const version = versions.find(v => {
    const pin = localN8nPin(v).slice("docker.io/".length);
    const image = c.Config.Image?.replace(/^docker\.io\//u, "");
    return image === pin || image === pin.replace(`:${v}@`, "@");
  });
  requireEvidence(version && /^sha256:[a-f0-9]{64}$/u.test(c.Image) &&
    (await inspect(ctx, "image", localN8nPin(version))).Id === c.Image);
}

export async function attestActiveVolume(ctx, containerPresent, resume = false) {
  const { marker } = ctx;
  const name = stackDataVolume(marker);
  const found = await docker(ctx, ["volume", "ls", "--quiet", "--filter", `name=^${name}$`]);
  if (!containerPresent && !found) return false;
  const c = containerPresent && await inspect(ctx, "container", `${marker.projectName}-n8n-1`);
  requireEvidence(found === name && await volumeIdentity(ctx, marker.upgrade.operationId, false, c) === marker.upgrade.activeFingerprint);
  if (containerPresent) {
    requireEvidence(validDigest(c.Id) && c.Mounts.length === 1 && c.Mounts[0].Type === "volume" && c.Mounts[0].Name === name &&
      c.Mounts[0].Destination === "/home/node/.n8n" && c.Mounts[0].RW === true && ownedLabels(marker, c.Config.Labels));
    await assertExclusive(ctx, name, c.Id);
    if (resume) {
      const expected = await imageBinding(ctx, marker.upgrade);
      requireEvidence(c.State.Status === "exited" && !c.State.Running && c.Image === expected.image &&
        runtimeFingerprint(c.Config) === expected.runtime && c.Config.Labels["com.docker.compose.service"] === "n8n" &&
        c.HostConfig.ReadonlyRootfs === true && c.HostConfig.Privileged === false && !c.HostConfig.CapAdd?.length &&
        c.HostConfig.CapDrop?.includes("ALL"));
    }
  }
  return true;
}

export async function readBackup(ctx, id) {
  requireEvidence(validStackOperationId(id));
  const root = backupRoot(ctx.installRoot);
  await checkPath(ctx, root);
  const dir = join(root, id);
  await checkPath(ctx, dir);
  const record = JSON.parse(await readPrivate(ctx, join(dir, "backup.json")));
  const marker = validateLocalN8nStackMarker(record.marker);
  const failed = record.failed === true;
  requireEvidence(record.schemaVersion === 1 && record.operationId === id && validDigest(record.volumeFingerprint) &&
    validDigest(record.keyHash) && Number.isSafeInteger(record.createdAt) && record.createdAt > 0 &&
    ((failed && record.bytes === null) || (validDigest(record.digest) && Number.isSafeInteger(record.bytes) && record.bytes > 0)) &&
    (failed || record.version === (marker.upgrade?.version ?? (marker.schemaVersion === 1 ? "2.36.8" : "2.42.5"))));
  localN8nPin(record.version);
  const summary = { operationId: id, location: backupLocation(id), volume: failed ? stackDataVolume(marker, id) : stackDataVolume(marker),
    version: record.version, bytes: record.bytes, ageMs: Math.max(0, ctx.now() - record.createdAt), ...(failed ? { failed } : {}) };
  return { record, marker, dir, summary };
}

export async function listBackups(ctx, installId) {
  const root = backupRoot(ctx.installRoot);
  if (!await exists(ctx.fileSystem, root)) return [];
  await checkPath(ctx, root);
  const backups = [];
  for (const id of await ctx.fileSystem.readdir(root)) {
    if (!validStackOperationId(id)) continue;
    await checkPath(ctx, join(root, id));
    if (!await exists(ctx.fileSystem, join(root, id, "backup.json"))) continue;
    const { marker, summary } = await readBackup(ctx, id);
    if (!installId || installId === marker.installId) backups.push(summary);
  }
  return backups;
}
