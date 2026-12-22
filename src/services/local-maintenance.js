import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createLocalImageMissingError, createLocalServiceImageName } from "../domain/local-endpoints.js";
import { validateDockerName } from "../domain/validation.js";
import { lockDownLocalPath, runLocalProcess, validateLocalDockerHost } from "../infrastructure/local-process.js";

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
