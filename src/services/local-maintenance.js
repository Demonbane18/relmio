import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createLocalImageMissingError, createLocalServiceImageName } from "../domain/local-endpoints.js";
import { validateDockerName } from "../domain/validation.js";
import { lockDownLocalPath, runLocalProcess, validateLocalDockerHost } from "../infrastructure/local-process.js";
import { readBoundedRegularFile } from "./bounded-managed-file.js";

const SERVICES = Object.freeze({
  "codex-chatgpt": "codex", "codex-chat": "codex-chat", "xai-grok-build": "grok-build",
  "n8n-openai-oauth": "openai-oauth", "n8n-supergrok-oauth": "supergrok-oauth",
});
const IMAGE_ID = /^sha256:[a-f0-9]{64}$/u;

function validateInstallation({ target, projectName, installRoot, dockerHost }) {
  if (typeof target !== "string" || !Object.hasOwn(SERVICES, target) || typeof projectName !== "string" ||
      !new RegExp(`^relmio-${target}-[a-f0-9]{32}$`, "u").test(projectName) ||
      typeof installRoot !== "string" || !isAbsolute(installRoot) || installRoot.includes("\0")) {
    throw new TypeError("The local maintenance installation is invalid.");
  }
  validateLocalDockerHost(dockerHost);
  return SERVICES[target];
}

function inspection(result) {
  if (result?.code !== 0 || typeof result.stdout !== "string" || Buffer.byteLength(result.stdout) > 1024 * 1024) return null;
  try { return JSON.parse(result.stdout); } catch { return null; }
}

export async function inspectLocalServiceImage({ target, projectName, installRoot, dockerHost,
  recoverFromContainer = false, runProcess = runLocalProcess }) {
  const service = validateInstallation({ target, projectName, installRoot, dockerHost });
  const installId = projectName.slice(-32);
  const imageName = createLocalServiceImageName(target, installId);
  const inspect = (kind, name, format) => runProcess({ file: "docker",
    args: [kind, "inspect", "--format", format, name], cwd: installRoot, dockerHost });
  const result = await inspect("image", imageName, "{{.Id}}");
  if (result?.code === 0 && typeof result.stdout === "string" && IMAGE_ID.test(result.stdout.trim())) {
    return result.stdout.trim();
  }
  if (recoverFromContainer && result?.code !== 0) {
    const name = `${projectName}-${service}-1`;
    const container = inspection(await inspect("container", name, "{{json .}}"));
    const labels = container?.Config?.Labels;
    const composeOwner = value => value?.["com.docker.compose.project"] === projectName &&
      value["com.docker.compose.service"] === service;
    const relmioOwner = value => value?.["io.relmio.managed"] === "true" &&
      value["io.relmio.target"] === target && value["io.relmio.install"] === installId;
    if (container?.Name === `/${name}` && container.Config?.Image === imageName &&
        typeof container.Image === "string" && IMAGE_ID.test(container.Image) &&
        composeOwner(labels) && relmioOwner(labels) &&
        (!Object.hasOwn(labels, "com.docker.compose.image") || labels["com.docker.compose.image"] === container.Image)) {
      // Compose labels its Codex builds. The sidecar also stamps its own installation labels.
      const image = inspection(await inspect("image", container.Image,
        '{"Id":{{json .Id}},"Labels":{{json .Config.Labels}}}'));
      if (image?.Id === container.Image && (target === "n8n-openai-oauth"
        ? relmioOwner(image.Labels) : composeOwner(image.Labels))) return container.Image;
    }
  }
  throw createLocalImageMissingError();
}

// Never round-trip `compose config`: it expands environment values and Compose 2.17 emits
// core: 0 as {}, which it cannot load again. Use only identities from the reviewed installation.
function maintenanceModel({ target, service, projectName, networkName, imageId, command, removalNetworkMode }) {
  const codex = target === "codex-chatgpt" || target === "codex-chat";
  const sidecar = target === "n8n-openai-oauth";
  const shared = target.startsWith("n8n-");
  const network = shared ? "n8n-shared" : "default";
  if (removalNetworkMode !== undefined && !(sidecar && (
    (command === "account" && removalNetworkMode === "none") ||
    (command === "images-sign-out" && removalNetworkMode === "bridge")
  ))) throw new TypeError("The sidecar removal network mode is invalid.");
  const installId = projectName.slice(-32);
  const labels = { "io.relmio.managed": "true", "io.relmio.target": target, "io.relmio.install": installId };
  const mounts = {};
  if (codex || sidecar) {
    // The catalog probe needs only network access and the one-time key on stdin.
    if (command !== "catalog") mounts["siwc-store"] = "/home/node/.relmio-siwc";
  } else {
    mounts["grok-home"] = "/home/node/.grok";
  }
  // Only initial Codex provisioning needs to create the other two labelled volumes.
  if (codex && command === "host") {
    mounts["codex-state"] = "/home/node/.codex";
    mounts["codex-workspace"] = "/workspace";
  }
  const tmpfs = sidecar
    ? ["/tmp:size=16m,mode=1777", "/home/node/.local:uid=1000,gid=1000,mode=0700"]
    : ["/tmp:size=64m,mode=1777,nodev,nosuid", "/run:size=16m,mode=0755,nodev,nosuid"];
  if (codex) tmpfs.push("/home/node/.cache:uid=1000,gid=1000,mode=0700,nodev,nosuid");
  const volumes = {};
  const serviceVolumes = Object.entries(mounts).map(([source, destination]) => {
    volumes[source] = { name: `${projectName}_${source}`, labels };
    return { type: "volume", source, target: destination };
  });
  return {
    services: { [service]: {
      image: imageId, pull_policy: "never", user: "node", init: true, read_only: true,
      cap_drop: ["ALL"], security_opt: ["no-new-privileges:true"], tmpfs,
      pids_limit: 128, mem_limit: sidecar ? "512m" : "2g", cpus: sidecar ? 1 : 2,
      ...(codex ? { ulimits: { core: 0, nofile: { soft: 1024, hard: 1024 } } } : {}),
      ...(mounts["siwc-store"] ? { environment: {
        N8N_OPENAI_OAUTH_HOME: mounts["siwc-store"], RELMIO_RUNTIME_ID: installId,
      } } : {}),
      ...(serviceVolumes.length ? { volumes: serviceVolumes } : {}),
      logging: { driver: "none" }, labels,
      ...(removalNetworkMode ? { network_mode: removalNetworkMode } : { networks: { [network]: null } }),
    } },
    ...(!removalNetworkMode && { networks: { [network]: shared
      ? { external: true, name: validateDockerName(networkName) }
      : { name: `${projectName}_default`, labels } } }),
    ...(serviceVolumes.length ? { volumes } : {}),
  };
}

// A file keeps stdin available for the protected handoff or interactive credential action.
export async function withLocalMaintenanceCompose({ target, projectName, installRoot, dockerHost,
  imageId, networkName, command, removalNetworkMode, fileSystem = fs, platform = process.platform, lockDownPath = lockDownLocalPath }, operation) {
  const service = validateInstallation({ target, projectName, installRoot, dockerHost });
  if (typeof imageId !== "string" || !IMAGE_ID.test(imageId)) throw new TypeError("The local maintenance image identity is invalid.");
  const model = maintenanceModel({ target, service, projectName, networkName, imageId, command, removalNetworkMode });
  const directory = await fileSystem.mkdtemp(join(tmpdir(), "relmio-maintenance-"));
  try {
    if (platform === "win32") await lockDownPath(directory, { platform });
    const path = join(directory, "compose.json");
    await fileSystem.writeFile(path, JSON.stringify(model), { flag: "wx", mode: 0o600 });
    if (platform === "win32") await lockDownPath(path, { platform, kind: "file" });
    return await operation(["compose", "--project-name", projectName, "--file", path]);
  } finally {
    try {
      await fileSystem.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // The file contains no secrets. Preserve the operation's result, including any revocation warning.
    }
  }
}

// The helper requests stdin only after its image, temporary Compose file and permissions are ready.
export async function acceptLocalAuthHandoff({ registration, binding, destination, backgroundConsent, saveStage }, accept) {
  // The CLI's sign-in commands also load this file, and they must not load the OAuth library.
  const { prepareAuthHandoff, readAuthHandoff } = await import("./siwc-session.mjs");
  let handoffId;
  const readInput = async () => {
    await saveStage("handoff-pending");
    const prepared = await prepareAuthHandoff(registration, {
      expectedGeneration: binding.generation, target: destination, backgroundConsent,
    });
    const contents = await readAuthHandoff(registration, {
      handoffId: prepared.handoffId, expectedGeneration: binding.generation,
    });
    handoffId = prepared.handoffId;
    return contents;
  };
  let accepted;
  try {
    accepted = await accept(readInput);
  } catch (error) {
    if (!handoffId) throw error;
    // Never replay an exported handoff. Recovery reads the destination's durable receipt.
    throw Object.assign(new Error("The SIWC transfer outcome is unresolved. The source remains frozen; reconcile the destination before retrying."),
      { remoteOutcomeUnknown: true });
  }
  if (!handoffId || accepted?.handoffId !== handoffId ||
      accepted.account?.registrationId !== binding.registrationId ||
      accepted.account?.ownerHostId !== destination.hostId ||
      accepted.account?.ownerRuntimeId !== destination.runtimeId ||
      accepted.account?.ownership !== "owned") {
    throw new Error("The SIWC handoff receipt or destination account did not match. The source remains frozen.");
  }
  return accepted;
}

const UPDATE_JOURNAL = ".runtime-update.json";
const MAX_UPDATE_JOURNAL_BYTES = 2 * 1024 * 1024;
const RUNTIME_FILE = /^(?:[a-z-]+\/)?\.?[A-Za-z][A-Za-z0-9.-]*$/u;

// The tag that keeps the replaced image while an update runs. Some Docker versions drop an image
// as soon as a build takes over its only tag.
export function previousLocalImageName(target, installId) {
  return `${createLocalServiceImageName(target, installId).replace(/:local$/u, "")}:previous`;
}

// The record of an update that has not finished, or null. A record from another installation was
// left by a connection that has been replaced since.
export async function readLocalRuntimeUpdate({ fileSystem = fs, installRoot, installId }) {
  let journal;
  try {
    journal = JSON.parse(await readBoundedRegularFile(fileSystem, join(installRoot, UPDATE_JOURNAL), MAX_UPDATE_JOURNAL_BYTES));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw new Error("The record of an unfinished update could not be read.");
  }
  if (journal?.installId !== installId) return null;
  if (journal.schemaVersion !== 1 || !IMAGE_ID.test(journal.imageId) || typeof journal.running !== "boolean" ||
      !journal.files || typeof journal.files !== "object" ||
      !Object.entries(journal.files).every(([name, contents]) =>
        RUNTIME_FILE.test(name) && (contents === null || typeof contents === "string"))) {
    throw new Error("The record of an unfinished update is invalid.");
  }
  return journal;
}

async function readInstalledFile(fileSystem, installRoot, name) {
  try { return await readBoundedRegularFile(fileSystem, join(installRoot, name), undefined, { encoding: null }); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
}

// Whether an installed runtime file differs from the one this release writes.
export async function localRuntimeFilesDiffer({ fileSystem = fs, installRoot, files }) {
  for (const [name, contents] of files) {
    if (!(await readInstalledFile(fileSystem, installRoot, name))?.equals(contents)) return true;
  }
  return false;
}

// Plan use never resumes on a runtime that misses security fixes or whose update did not finish.
export function requireCurrentLocalRuntime({ securityRebuild, pending }) {
  if (!pending && securityRebuild.length === 0) return;
  throw Object.assign(new Error(pending
    ? "An update of this connection did not finish. Update it again before plan use resumes. Nothing was changed."
    : "An earlier Relmio built this connection's runtime, and it misses security fixes. Update this connection before plan use resumes. Nothing was changed."),
  { code: "local_security_rebuild_required" });
}

async function writeInstalledFile({ fileSystem = fs, installRoot, platform = process.platform, lockDownPath = lockDownLocalPath }, name, contents) {
  const path = join(installRoot, name);
  // A fixed name, so the next update clears what an interrupted one left.
  const temporaryPath = `${path}.tmp-update`;
  await fileSystem.rm(temporaryPath, { force: true });
  try {
    // Flushed, so a power cut never leaves an empty file under the final name.
    await fileSystem.writeFile(temporaryPath, contents, { flag: "wx", mode: 0o600, flush: true });
    // Protected before it takes the name: status refuses a file whose Windows access rules are open.
    if (platform === "win32") await lockDownPath(temporaryPath, { platform, kind: "file" });
    await fileSystem.rename(temporaryPath, path);
  } catch (error) {
    await fileSystem.rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

// A pause or sign-out also counts for an unfinished update, which would otherwise start the companion again.
export async function recordLocalRuntimeStopped(installation) {
  const journal = await readLocalRuntimeUpdate(installation);
  if (journal?.running) await writeInstalledFile(installation, UPDATE_JOURNAL, JSON.stringify({ ...journal, running: false }));
}

// Rebuilds one attested companion from this release's files. The journal is written before the first
// change and removed after the last check, so a second update can finish or undo an interrupted one:
// journal, files, image, container, check, journal removed. `inspectRuntime` returns the owned
// container or null, `verifyRunning` checks a started one, and `readAccount` attests its owner.
export async function updateLocalRuntime({ target, projectName, installRoot, dockerHost, files, pending, runtime,
  inspectRuntime, verifyRunning, readAccount,
  runProcess = runLocalProcess, fileSystem = fs, platform = process.platform, lockDownPath = lockDownLocalPath }) {
  const installation = { target, projectName, installRoot, dockerHost };
  const service = validateInstallation(installation);
  const installId = projectName.slice(-32);
  const imageName = createLocalServiceImageName(target, installId);
  const previousImageName = previousLocalImageName(target, installId);
  const docker = async (args, options = {}) => {
    const result = await runProcess({ file: "docker", args, cwd: installRoot, dockerHost, ...options });
    if (result.code !== 0) throw new Error("Docker refused a step of the update.");
  };
  const compose = (args, options) => docker(
    ["compose", "--project-name", projectName, "--file", "docker-compose.yml", ...args], options);
  const write = (name, contents) => writeInstalledFile({ fileSystem, installRoot, platform, lockDownPath }, name, contents);
  // Removing the container first leaves none or one. Compose's own replacement can be interrupted
  // with two containers, one under a temporary name.
  const recreate = async (imageId, running) => {
    await compose(["stop", "--timeout", "30", service]);
    await compose(["rm", "--force", service]);
    await compose(["up", ...(running ? ["-d", "--wait", "--wait-timeout", "90"] : ["--no-start"]),
      "--no-build", "--pull", "never", "--no-deps", service]);
    if (running) await verifyRunning();
    const current = await inspectRuntime();
    if (current?.imageId !== imageId || current.running !== running) {
      throw new Error("The companion is not in the expected state.");
    }
    return readAccount(running);
  };

  const journal = pending ?? { schemaVersion: 1, installId, imageId: runtime.imageId, running: runtime.running, files: {} };
  for (const name of files.keys()) {
    // An earlier attempt recorded the file it was about to replace; what is on disk now may be newer.
    if (Object.hasOwn(journal.files, name)) continue;
    journal.files[name] = (await readInstalledFile(fileSystem, installRoot, name))?.toString("base64") ?? null;
  }
  if (!pending) {
    await docker(["image", "tag", journal.imageId, previousImageName]).catch(() => {
      throw new Error("Docker could not keep a copy of the current version, so the update did not start. Nothing was changed.");
    });
  }
  await write(UPDATE_JOURNAL, JSON.stringify(journal));

  const finish = async () => {
    await fileSystem.rm(join(installRoot, UPDATE_JOURNAL), { force: true });
    await docker(["image", "rm", previousImageName]).catch(() => { /* The next update takes the tag over. */ });
  };
  const restore = async () => {
    for (const [name, contents] of Object.entries(journal.files)) {
      if (contents === null) await fileSystem.rm(join(installRoot, name), { force: true });
      else await write(name, Buffer.from(contents, "base64"));
    }
    await docker(["image", "tag", journal.imageId, imageName]);
    const current = await inspectRuntime();
    // A failed build leaves the old container as it was.
    if (current?.imageId !== journal.imageId || current.running !== journal.running) {
      await recreate(journal.imageId, journal.running);
    }
  };

  let account;
  let built = false;
  try {
    for (const [name, contents] of files) await write(name, contents);
    await compose(["build", service], { timeoutMs: 600_000 });
    const imageId = await inspectLocalServiceImage({ ...installation, runProcess });
    built = true;
    account = await recreate(imageId, journal.running);
  } catch (cause) {
    try {
      await restore();
      await finish();
    } catch {
      throw Object.assign(new Error(
        "The update did not finish, and the previous version could not be confirmed. Check that Docker is running, then update this connection again.",
        { cause }), { recovery: "review-again", remoteOutcomeUnknown: true });
    }
    throw Object.assign(new Error(built
      ? "The updated version did not start correctly, so Relmio put the previous version back. You can try the update again."
      : "The update could not be built, so the previous version stays in place. Check Docker and your internet connection, then try again.",
    { cause }), { recovery: "retry-later" });
  }
  await finish();
  return { account, runtimeState: journal.running ? "running" : "stopped", keyChanged: false };
}
