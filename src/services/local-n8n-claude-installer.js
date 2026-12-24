import { createHash, randomUUID } from "node:crypto";
import * as defaultFileSystem from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  LOCAL_N8N_CLAUDE_TARGET, LOCAL_N8N_CLAUDE_ENDPOINT, createLocalN8nClaudePlan, normalizeLocalN8nClaudePlan,
  validateClaudeReview, createSafeLocalN8nClaudeSnapshot,
} from "../domain/local-n8n-claude.js";
import { CANDIDATE_VERSION, validModels } from "../claude/launcher.js";
import { buildClaudeCompanionBundle, claudeArchFromMachine, claudeBuildPin, claudeCompanionPin, parseClaudeAuthStatus, renewClaudeLaunchConfig } from "../claude/companion.js";
import { validateDockerName } from "../domain/validation.js";
import { runLocalProcess, validateLocalDockerHost, lockDownLocalPath } from "../infrastructure/local-process.js";
import { getLocalProcessIdentity } from "../infrastructure/process-identity.js";
import { acquireLocalIntegrationLifecycleLock, settleLocalIntegrationLifecycleOperation } from "./local-integration-lifecycle-lock.js";
import { MAX_INSTALL_MARKER_BYTES, MAX_ROOT_MARKER_BYTES, readBoundedRegularFile } from "./bounded-managed-file.js";
import { attestLocalN8nAliases } from "../domain/local-n8n-network.js";

const ALIAS = "relmio-claude";
// A companion keeps the image tag and Claude Code binary of the release it was built with.
const imageOf = marker => `relmio-claude:${marker.launchConfig.version}`;
const VOLUME = "relmio-claude_claude-account";
const MARKER = ".managed-by-relmio.json";
const ROOT_MARKER = ".managed-by-relmio-root.json";
const MAX_CLAUDE_FILE_BYTES = 1024 * 1024;
const ID = /^[a-f0-9]{64}$/u;
const SHA = /^[a-f0-9]{64}$/u;
const FILES = ["Dockerfile", "compose.yml", "login.sh", "renew.sh", "app/src/gateway/claude-chat.js", "app/src/claude/launcher.js", "app/package.json", ".env", "launch.json"];
const DOCKER_ENV = new Set(["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH", "BUILDKIT_HOST"]);
const authArgs = version => ["env", "-i", "HOME=/home/claude", "USER=claude", "LOGNAME=claude", "CLAUDE_CONFIG_DIR=/data/account/config", "PATH=/usr/bin:/bin:/usr/sbin:/sbin", "TMPDIR=/tmp", `/opt/claude/${version}/claude`, "auth"];
// http.get to 127.0.0.1 with Host relmio-claude:14502. fetch() cannot set Host, and companionHost mode rejects loopback Host.
export const LOCAL_CLAUDE_HEALTH_PROBE = 'const http=require("node:http");let b="";process.stdin.setEncoding("utf8");process.stdin.on("data",x=>{b+=x;if(b.length>256)process.exit(2)});process.stdin.on("end",()=>{if(!/^[A-Za-z0-9_-]{43}$/u.test(b))process.exit(2);let n=0;const once=()=>{const req=http.get({host:"127.0.0.1",port:14502,path:"/health",headers:{Host:"relmio-claude:14502",Authorization:"Bearer "+b},timeout:1000},res=>{res.resume();if(res.statusCode===200){process.stdout.write("ok");return}process.exit(1)});req.on("timeout",()=>req.destroy());req.on("error",()=>{if(++n>=90)process.exit(1);setTimeout(once,1000)})};once()})';
export const LOCAL_CLAUDE_MODELS_PROBE = 'const http=require("node:http");let b="";process.stdin.setEncoding("utf8");process.stdin.on("data",x=>{b+=x;if(b.length>256)process.exit(2)});process.stdin.on("end",()=>{if(!/^[A-Za-z0-9_-]{43}$/u.test(b))process.exit(2);const req=http.get({host:"127.0.0.1",port:14502,path:"/v1/models",headers:{Host:"relmio-claude:14502",Authorization:"Bearer "+b},timeout:10000},res=>{let d="";res.setEncoding("utf8");res.on("data",c=>d+=c);res.on("end",()=>{if(res.statusCode!==200)process.exit(1);try{process.stdout.write(JSON.stringify(JSON.parse(d).data.map(m=>m.id)))}catch{process.exit(1)}})});req.on("timeout",()=>req.destroy());req.on("error",()=>process.exit(1))})';

const sha = value => createHash("sha256").update(value).digest("hex");
function noOverrides(env) {
  if (!env || typeof env !== "object" || Array.isArray(env) || Object.entries(env).some(([key, value]) => DOCKER_ENV.has(key.toUpperCase()) && value)) throw new Error("Relmio requires the selected local Docker context without environment overrides.");
}
function rootPath(path) {
  if (typeof path !== "string" || !isAbsolute(path) || /[\0\r\n,]/u.test(path) || resolve(path) !== path || basename(path) !== LOCAL_N8N_CLAUDE_TARGET || basename(dirname(path)) !== "local" || basename(resolve(path, "..", "..")) !== ".relmio") throw new Error("The local Claude install directory is invalid.");
  return path;
}
async function stat(fs, path) { try { return await fs.lstat(path); } catch (error) { if (error?.code === "ENOENT") return null; throw error; } }
function directory(entry) { if (!entry?.isDirectory?.() || entry.isSymbolicLink()) throw new Error("Relmio refuses an unsafe local Claude directory."); }
async function privateFile(fs, path, data, { exclusive = false, mode = 0o600 } = {}) {
  const before = await stat(fs, path);
  if (before && (!before.isFile?.() || before.isSymbolicLink() || exclusive)) throw new Error("Relmio refuses to overwrite an unsafe local Claude file.");
  const temporary = exclusive ? path : `${path}.tmp-${randomUUID()}`;
  await fs.writeFile(temporary, data, { flag: "wx", mode });
  await fs.chmod(temporary, mode);
  if (!exclusive) await fs.rename(temporary, path);
}
function json(text) {
  if (typeof text !== "string" || Buffer.byteLength(text) > 1024 * 1024) throw new Error("Docker returned invalid Claude metadata.");
  try { return JSON.parse(text); } catch { throw new Error("Docker returned invalid Claude metadata."); }
}
// A Docker step that fails, cannot start or times out is not a bad request. Status 500 keeps the browser from advising a settings fix.
function dockerFailure(error) {
  return Object.assign(error instanceof Error ? error : new Error("Local Claude Docker operation failed."), { statusCode: 500 });
}
async function docker(deps, spec) {
  try { return await deps.runProcess({ file: "docker", ...spec }); } catch (error) { throw dockerFailure(error); }
}
async function run(deps, root, host, args, extra = {}) {
  const result = await docker(deps, { args, cwd: root, ...(host ? { dockerHost: host } : {}), maxOutputBytes: 1024 * 1024, ...extra });
  if (result?.code !== 0) throw dockerFailure();
  return result;
}
async function inspect(deps, root, host, kind, name) {
  return json((await run(deps, root, host, [kind, "inspect", "--format", "{{json .}}", name])).stdout.trim());
}
function options(deps = {}) {
  return { fileSystem: defaultFileSystem, env: process.env, homeDirectory: homedir(), runProcess: runLocalProcess,
    platform: process.platform, lockDownPath: lockDownLocalPath, getProcessIdentity: getLocalProcessIdentity,
    now: () => new Date(), ...deps };
}
// Owner decision: local Claude is macOS/Linux only. The refusal runs before any Docker call, lock or write.
export const LOCAL_CLAUDE_UNSUPPORTED_MESSAGE = "Claude on this computer needs macOS or Linux. It is not available on Windows.";
function requireSupportedPlatform(platform) { if (platform === "win32") throw new Error(LOCAL_CLAUDE_UNSUPPORTED_MESSAGE); }
export async function resolveLocalN8nClaudeInstallRoot(dependencies = {}) {
  const deps = options(dependencies);
  const home = typeof deps.env.RELMIO_HOME === "string" && deps.env.RELMIO_HOME.trim() ? deps.env.RELMIO_HOME : join(deps.homeDirectory, ".relmio");
  if (!isAbsolute(home) || /[\0\r\n]/u.test(home) || basename(home) !== ".relmio") throw new Error("The Relmio local storage path is invalid.");
  const parent = dirname(resolve(home));
  if (await deps.fileSystem.realpath(parent) !== parent) throw new Error("Relmio refuses a local storage path with a symbolic-link ancestor.");
  return join(parent, ".relmio", "local", LOCAL_N8N_CLAUDE_TARGET);
}
export async function acquireLocalN8nClaudeChangeLock({ installRoot, ...dependencies } = {}) {
  const deps = options(dependencies);
  const root = rootPath(installRoot);
  return acquireLocalIntegrationLifecycleLock({ fileSystem: deps.fileSystem, getProcessIdentity: deps.getProcessIdentity,
    lockDownPath: deps.lockDownPath, platform: deps.platform, now: deps.lifecycleLockNow ?? Date.now,
    lockPath: join(dirname(resolve(root, "..", "..")), ".relmio-local-n8n-claude-oauth.lock"), label: "local Claude companion operation lock" });
}
async function dockerHost(deps, root) {
  noOverrides(deps.env);
  const host = json((await run(deps, root, null, ["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"])).stdout.trim());
  return validateLocalDockerHost(host, { platform: deps.platform });
}
async function readMarker(deps, root) {
  const fs = deps.fileSystem;
  const home = resolve(root, "..", "..");
  const homeEntry = await stat(fs, home);
  if (!homeEntry) return null;
  directory(homeEntry);
  const entry = await stat(fs, join(home, ROOT_MARKER));
  if (!entry?.isFile?.() || entry.isSymbolicLink()) throw new Error("The Relmio local storage directory is not an owned managed root.");
  const rootMarker = json(await readBoundedRegularFile(fs, join(home, ROOT_MARKER), MAX_ROOT_MARKER_BYTES));
  if (rootMarker?.schemaVersion !== 1 || rootMarker.kind !== "relmio-local-root") throw new Error("The Relmio root marker is invalid.");
  const local = await stat(fs, dirname(root));
  if (!local) return null;
  directory(local);
  const found = await stat(fs, root);
  if (!found) return null;
  directory(found);
  const markerFile = await stat(fs, join(root, MARKER));
  if (!markerFile?.isFile?.() || markerFile.isSymbolicLink() || markerFile.size > MAX_INSTALL_MARKER_BYTES) throw new Error("The local Claude directory is unmanaged. Remove it yourself before wizard setup.");
  const marker = json(await readBoundedRegularFile(fs, join(root, MARKER), MAX_INSTALL_MARKER_BYTES));
  if (marker?.schemaVersion !== 1 || marker.kind !== "relmio-claude-companion" || !/^[a-f0-9]{32}$/u.test(marker.installId ?? "") ||
      marker.target !== LOCAL_N8N_CLAUDE_TARGET || !SHA.test(marker.tokenSha256 ?? "") ||
      !["arm64", "amd64"].includes(marker.arch) || !validModels(marker.models) || !ID.test(marker.n8nContainerId ?? "") ||
      !ID.test(marker.dockerNetworkId ?? "") || !marker.files || Object.keys(marker.files).length !== FILES.length ||
      FILES.some(name => !SHA.test(marker.files[name] ?? "")) || (marker.imageId !== null && !/^sha256:[a-f0-9]{64}$/u.test(marker.imageId ?? ""))) throw new Error("The local Claude managed marker is invalid.");
  validateLocalDockerHost(marker.dockerHost, { platform: deps.platform });
  validateDockerName(marker.network); validateDockerName(marker.n8nContainerName);
  // An approval Relmio wrote for any Claude Code release it pinned, so a later pin cannot lock the companion out.
  const pin = claudeCompanionPin(marker.arch, marker.launchConfig?.version);
  renewClaudeLaunchConfig(marker.launchConfig, () => deps.now().getTime(), pin.version);
  if (marker.launchConfig.executableSha256 !== pin.executableSha256 ||
      JSON.stringify(marker.launchConfig.models) !== JSON.stringify(marker.models) ||
      marker.expiresAt !== marker.launchConfig.qualification.expiresAt ||
      marker.files["launch.json"] !== sha(`${JSON.stringify(marker.launchConfig, null, 2)}\n`)) throw new Error("The local Claude approval marker is invalid.");
  return marker;
}
// Only status, sign-out and removal may use an earlier release.
function requireCurrentPin(marker) {
  if (marker.launchConfig.version !== CANDIDATE_VERSION) {
    throw new Error(`This Claude companion uses Claude Code ${marker.launchConfig.version}, but Relmio now uses ${CANDIDATE_VERSION}. Remove it with Keep my Claude sign-in for a reinstall, then set it up again.`);
  }
}
function owned(container, marker) {
  const labels = container?.Config?.Labels;
  return marker && container.Name === `/${ALIAS}` && labels?.["com.relmio.managed"] === "claude-companion" &&
    labels["com.docker.compose.project"] === ALIAS && labels["com.docker.compose.service"] === ALIAS &&
    labels["io.relmio.target"] === LOCAL_N8N_CLAUDE_TARGET && labels["io.relmio.install"] === marker.installId && labels["io.relmio.managed"] === "true";
}
// Docker lists only the containers that could be the companion: the exact name (engines match it with or without the
// leading slash) or the Compose project label. The separate alias check covers peers on the selected network.
const CANDIDATE_FILTERS = [`name=^/?${ALIAS}$`, `label=com.docker.compose.project=${ALIAS}`];
async function resources(deps, root, host, marker, { requireOwnedVolume = false } = {}) {
  const listings = await Promise.all(CANDIDATE_FILTERS.map(filter =>
    run(deps, root, host, ["ps", "--all", "--no-trunc", "--filter", filter, "--format", "{{json .}}"])));
  const candidates = new Set();
  for (const { stdout } of listings) {
    const rows = stdout.trim() ? stdout.trim().split("\n").map(json) : [];
    if (rows.length > 100) throw new Error("The local Claude container inventory is too large to attest.");
    for (const row of rows) {
      if (!ID.test(row?.ID ?? "")) throw new Error("The local Claude container inventory is invalid.");
      candidates.add(row.ID);
    }
  }
  let container = null;
  for (const id of candidates) {
    const item = await inspect(deps, root, host, "container", id);
    if (item.Name === `/${ALIAS}` || item.Config?.Labels?.["com.docker.compose.project"] === ALIAS) {
      // The server replaces any message over 240 characters with a generic sentence, so this refusal stays under it.
      if (container || !owned(item, marker)) throw new Error("An existing non-wizard relmio-claude container is here. Remove that manual companion and its old image yourself from its original bundle folder first. Removing its login volume signs Claude out. Relmio did not change it.");
      container = item;
    }
  }
  const volumeResult = await docker(deps, { args: ["volume", "inspect", "--format", "{{json .}}", VOLUME], cwd: root, dockerHost: host });
  if (volumeResult.code === 0) {
    const volume = json(volumeResult.stdout);
    const labeled = volume.Name === VOLUME && volume.Labels?.["com.docker.compose.project"] === ALIAS && volume.Labels?.["com.docker.compose.volume"] === "claude-account";
    // A labeled volume with no marker is a login left by a removed companion. Any other volume stays refused.
    if (!labeled || (requireOwnedVolume && (volume.Labels["io.relmio.managed"] !== "true" ||
        volume.Labels["io.relmio.target"] !== LOCAL_N8N_CLAUDE_TARGET || volume.Labels["io.relmio.install"] !== marker.installId))) {
      throw new Error("An unowned Claude login volume already exists. Nothing was changed.");
    }
  }
  return container;
}
async function boundary(deps, root, marker, { plan, container } = {}) {
  const { dockerHost, dockerNetworkId } = plan ?? marker;
  const networkName = plan ? plan.networkName : marker.network;
  const network = await inspect(deps, root, dockerHost, "network", networkName);
  if (network.Id !== dockerNetworkId || network.Name !== networkName || network.Driver !== "bridge" || network.Internal === true) {
    throw new Error("The selected Docker network changed. Review a fresh plan.");
  }
  if (plan) {
    if (!network.Containers?.[plan.n8nContainerId]) throw new Error("Select a running n8n container on this network and review a fresh plan.");
    container = await inspect(deps, root, dockerHost, "container", plan.n8nContainerId);
    if (container.Id !== plan.n8nContainerId || container.Name !== `/${plan.n8nContainerName}` || container.State?.Running !== true ||
        container.NetworkSettings?.Networks?.[networkName]?.NetworkID !== dockerNetworkId) throw new Error("The selected n8n container changed. Review a fresh plan.");
  }
  await attestLocalN8nAliases({
    network, inspected: container, aliases: [ALIAS],
    inspect: id => inspect(deps, root, dockerHost, "container", id),
    ownsAlias: item => owned(item, marker),
  });
}
async function launchHash(deps, root, marker, path = join(root, "launch.json"), { prepare = false } = {}) {
  if (!marker.imageId) {
    if (sha(await deps.fileSystem.readFile(path)) !== marker.files["launch.json"]) throw new Error("The Claude approval file changed.");
    return;
  }
  const mount = `type=bind,src=${path},dst=/launch.json`;
  const base = ["run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true"];
  if (prepare) await run(deps, root, marker.dockerHost, [...base, "--cap-add", "CHOWN", "--user", "0:0", "--mount", mount, "--entrypoint", "/bin/chown", marker.imageId, "10001:10001", "/launch.json"]);
  const probe = 'const fs=require("node:fs"),c=require("node:crypto");const s=fs.statSync("/launch.json");if(!s.isFile()||(s.mode&63)!==0||![0,10001].includes(s.uid))process.exit(1);process.stdout.write(c.createHash("sha256").update(fs.readFileSync("/launch.json")).digest("hex"))';
  const result = await run(deps, root, marker.dockerHost, [...base, "--user", "10001:10001", "--mount", `${mount},readonly`, "--entrypoint", "node", marker.imageId, "-e", probe]);
  if (result.stdout.trim() !== marker.files["launch.json"]) throw new Error("The Claude approval file is unreadable or changed.");
}
async function attestFiles(deps, root, marker, { skipLaunch = false } = {}) {
  const fs = deps.fileSystem;
  let dockerfile;
  let composeFile;
  for (const name of FILES) {
    for (let parent = dirname(join(root, name)); parent !== dirname(root); parent = dirname(parent)) directory(await stat(fs, parent));
    const entry = await stat(fs, join(root, name));
    if (!entry?.isFile?.() || entry.isSymbolicLink() || entry.nlink !== 1 || entry.size > MAX_CLAUDE_FILE_BYTES) throw new Error("The managed Claude files are unsafe.");
    if (name === "launch.json") continue;
    const bytes = await readBoundedRegularFile(fs, join(root, name), MAX_CLAUDE_FILE_BYTES, { encoding: null });
    if (sha(bytes) !== marker.files[name]) throw new Error("The managed Claude files changed. Nothing was changed.");
    if (name === "Dockerfile") dockerfile = bytes.toString("utf8");
    if (name === "compose.yml") composeFile = bytes.toString("utf8");
  }
  const pin = claudeBuildPin(marker.arch, dockerfile, composeFile);
  if (marker.launchConfig.version !== pin.version) throw new Error("The Claude approval does not match its build.");
  if (!skipLaunch) await launchHash(deps, root, marker);
}
// Docker keeps State.Running true while a container restarts, so the reported runtime reads Status, Restarting and Health.
function containerRuntime(container) {
  const state = container?.State;
  if (state?.Restarting === true || state?.Status === "restarting") return "restarting";
  if (state?.Status !== "running" || state.Running !== true) return "stopped";
  const health = state.Health?.Status;
  return health === "starting" || health === "unhealthy" ? health : "running";
}
// `container` is the result of a resources() call made moments earlier in the same read-only status check.
async function attestContainer(deps, root, marker, { running = true, container, removing = false } = {}) {
  const item = container === undefined ? await resources(deps, root, marker.dockerHost, marker) : container;
  if (!item) { if (!running) return null; throw new Error("The managed Claude companion is missing."); }
  const host = item.HostConfig; const mounts = item.Mounts;
  const network = item.NetworkSettings?.Networks?.[marker.network];
  if (!ID.test(item.Id ?? "") || item.Image !== marker.imageId || item.Config?.Image !== imageOf(marker) ||
      item.Config?.User !== "10001:10001" || (running && item.State?.Running !== true) ||
      host?.ReadonlyRootfs !== true || !host.CapDrop?.includes("ALL") || !host.SecurityOpt?.includes("no-new-privileges:true") ||
      Object.keys(host.PortBindings ?? {}).length !== 0 || Object.values(item.NetworkSettings?.Ports ?? {}).some(value => value !== null) ||
      (!removing && (Object.keys(item.NetworkSettings?.Networks ?? {}).length !== 1 || network?.NetworkID !== marker.dockerNetworkId || !network.Aliases?.includes(ALIAS))) ||
      !Array.isArray(mounts) || mounts.length !== 2 || !mounts.some(mount => mount.Type === "volume" && mount.Name === VOLUME && mount.Destination === "/data/account" && mount.RW === true) ||
      !mounts.some(mount => mount.Type === "bind" && mount.Source === join(root, "launch.json") && mount.Destination === "/run/relmio/launch.json" && mount.RW === false)) throw new Error("The local Claude companion safety attestation failed.");
  return item;
}
function compose(args) { return ["compose", "--project-name", ALIAS, "--file", "compose.yml", ...args]; }
async function withChange(dependencies, operation) {
  const deps = options(dependencies); requireSupportedPlatform(deps.platform); noOverrides(deps.env);
  const root = await resolveLocalN8nClaudeInstallRoot(deps);
  const release = await acquireLocalN8nClaudeChangeLock({ ...deps, installRoot: root });
  return settleLocalIntegrationLifecycleOperation({ completionLabel: "Local Claude change", releaseLock: release,
    operation: async () => operation(deps, root) });
}

export async function inspectLocalN8nClaudeHost(selection, dependencies = {}) {
  const deps = options(dependencies); requireSupportedPlatform(deps.platform);
  const safe = createLocalN8nClaudePlan({ ...selection, arch: "arm64" });
  const root = await resolveLocalN8nClaudeInstallRoot(deps);
  const marker = await readMarker(deps, root);
  const cwd = dirname(resolve(root, "..", ".."));
  const host = await dockerHost(deps, cwd);
  if (host !== safe.dockerHost) throw new Error("The selected Docker context changed.");
  await resources(deps, cwd, host, marker);
  const arch = claudeArchFromMachine((await run(deps, cwd, host, ["info", "--format", "{{.Architecture}}"])).stdout);
  await boundary(deps, cwd, marker, { plan: safe });
  return { arch };
}

async function ownedImage(deps, root, marker, { absentAllowed = false, recorded = false } = {}) {
  // An install interrupted before its build finished recorded no image.
  if (recorded && marker.imageId === null) {
    if (absentAllowed) return null;
    throw new Error("The local Claude companion image is missing.");
  }
  const result = await docker(deps, { args: ["image", "inspect", "--format", "{{json .}}", recorded ? marker.imageId : imageOf(marker)], cwd: root, dockerHost: marker.dockerHost });
  if (result.code !== 0 && absentAllowed) return null;
  if (result.code !== 0) throw new Error("The local Claude companion image is missing.");
  const image = json(result.stdout);
  const labels = image.Config?.Labels;
  if (!/^sha256:[a-f0-9]{64}$/u.test(image.Id ?? "") || (marker.imageId && marker.imageId !== image.Id) ||
      labels?.["io.relmio.target"] !== LOCAL_N8N_CLAUDE_TARGET || labels["io.relmio.install"] !== marker.installId ||
      labels["io.relmio.managed"] !== "true") throw new Error("An unowned Claude companion image already exists. Nothing was changed.");
  return image.Id;
}

async function initialize(deps, root) {
  const fs = deps.fileSystem; const home = resolve(root, "..", "..");
  if (!(await stat(fs, home))) {
    await fs.mkdir(home, { mode: 0o700 });
    await privateFile(fs, join(home, ROOT_MARKER), `${JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" })}\n`, { exclusive: true });
  }
  for (const path of [home, dirname(root)]) {
    const existing = await stat(fs, path);
    if (existing) directory(existing); else await fs.mkdir(path, { mode: 0o700 });
    await fs.chmod(path, 0o700);
  }
  if (await stat(fs, root)) throw new Error("A local Claude directory appeared during installation. Nothing was overwritten.");
  await fs.mkdir(root, { mode: 0o700 });
}

export async function installLocalN8nClaude({ plan, confirmed, review }, dependencies = {}) {
  if (confirmed !== true) throw new Error("Confirm installation of the local Claude companion.");
  validateClaudeReview(review);
  const normalized = normalizeLocalN8nClaudePlan(plan);
  return withChange(dependencies, async (deps, root) => {
    const existing = await readMarker(deps, root);
    if (existing) throw new Error("The wizard-managed Claude companion is already installed. Remove it before installing again.");
    const selected = await inspectLocalN8nClaudeHost(normalized, deps);
    if (selected.arch !== normalized.arch) throw new Error("The Docker architecture changed. Review a fresh plan.");
    const buildBundle = deps.buildBundle ?? buildClaudeCompanionBundle;
    const bundle = await buildBundle({ network: normalized.networkName, arch: normalized.arch, models: normalized.models, now: () => deps.now().getTime() });
    const installId = randomUUID().replaceAll("-", "");
    const marker = { schemaVersion: 1, kind: "relmio-claude-companion", target: LOCAL_N8N_CLAUDE_TARGET,
      installId, network: normalized.networkName, arch: normalized.arch, models: [...normalized.models],
      dockerHost: normalized.dockerHost, n8nContainerId: normalized.n8nContainerId,
      n8nContainerName: normalized.n8nContainerName, dockerNetworkId: normalized.dockerNetworkId,
      tokenSha256: bundle.keySha256, launchConfig: bundle.launchConfig, expiresAt: bundle.expiresAt, imageId: null, files: {} };
    const image = await docker(deps, { args: ["image", "inspect", imageOf(marker)], cwd: dirname(resolve(root, "..", "..")), dockerHost: marker.dockerHost });
    if (image.code === 0) throw new Error("An existing Claude image is not owned by this wizard. Remove the manual companion from its original bundle directory first.");
    if (!Array.isArray(bundle.files) || bundle.files.length !== FILES.length ||
        new Set(bundle.files.map(file => file.path)).size !== FILES.length ||
        bundle.files.some(file => !FILES.includes(file.path) || typeof file.contents !== "string")) throw new Error("The packaged Claude bundle is invalid.");
    for (const file of bundle.files) {
      if (file.path === "compose.yml") {
        const label = '      com.relmio.managed: "claude-companion"';
        if (file.contents.split(label).length !== 2) throw new Error("The packaged Claude Compose ownership label is invalid.");
        file.contents = file.contents.replace(label, `${label}\n      io.relmio.managed: "true"\n      io.relmio.target: "${LOCAL_N8N_CLAUDE_TARGET}"\n      io.relmio.install: "${installId}"`);
        const volume = "  claude-account: {}";
        if (file.contents.split(volume).length !== 2) throw new Error("The packaged Claude Compose volume is invalid.");
        file.contents = file.contents.replace(volume, `  claude-account:\n    labels:\n      io.relmio.managed: "true"\n      io.relmio.target: "${LOCAL_N8N_CLAUDE_TARGET}"\n      io.relmio.install: "${installId}"`);
      }
      if (file.path === "Dockerfile") file.contents += `\nLABEL io.relmio.managed="true" io.relmio.target="${LOCAL_N8N_CLAUDE_TARGET}" io.relmio.install="${installId}"\n`;
      marker.files[file.path] = sha(file.contents);
    }
    let wrote = false;
    const priorVolume = await docker(deps, { args: ["volume", "inspect", "--format", "{{json .}}", VOLUME], cwd: dirname(resolve(root, "..", "..")), dockerHost: marker.dockerHost });
    const reuseLogin = priorVolume.code === 0 && json(priorVolume.stdout).Name === VOLUME &&
      json(priorVolume.stdout).Labels?.["com.docker.compose.project"] === ALIAS &&
      json(priorVolume.stdout).Labels?.["com.docker.compose.volume"] === "claude-account";
    try {
      await initialize(deps, root);
      wrote = true;
      for (const path of ["app", "app/src", "app/src/gateway", "app/src/claude"]) {
        await deps.fileSystem.mkdir(join(root, path), { mode: 0o755 });
        await deps.fileSystem.chmod(join(root, path), 0o755);
      }
      for (const file of bundle.files) await privateFile(deps.fileSystem, join(root, file.path), file.contents,
        { exclusive: true, mode: [".env", "launch.json"].includes(file.path) ? 0o600 : 0o644 });
      await privateFile(deps.fileSystem, join(root, MARKER), `${JSON.stringify(marker)}\n`, { exclusive: true });
      await run(deps, root, marker.dockerHost, compose(["config", "--quiet"]));
      await boundary(deps, root, marker, { plan: normalized });
      await resources(deps, root, marker.dockerHost, marker);
      await run(deps, root, marker.dockerHost, compose(["build", ALIAS]), { timeoutMs: 600_000 });
      marker.imageId = await ownedImage(deps, root, marker);
      await privateFile(deps.fileSystem, join(root, MARKER), `${JSON.stringify(marker)}\n`);
      await launchHash(deps, root, marker, join(root, "launch.json"), { prepare: true });
      await attestFiles(deps, root, marker);
      await run(deps, root, marker.dockerHost, compose(["up", "-d", "--no-deps", ALIAS]));
      await attestContainer(deps, root, marker);
      const checked = await run(deps, root, marker.dockerHost, ["exec", "-i", ALIAS, "node", "-e", LOCAL_CLAUDE_HEALTH_PROBE],
        { input: bundle.key, timeoutMs: 190_000, maxOutputBytes: 4096 });
      if (checked.stdout.trim() !== "ok") throw new Error("The local Claude private-network health check failed.");
      return { target: LOCAL_N8N_CLAUDE_TARGET, endpoint: LOCAL_N8N_CLAUDE_ENDPOINT, baseUrl: LOCAL_N8N_CLAUDE_ENDPOINT,
        protocol: "openai-chat-completions", n8nContainerName: normalized.n8nContainerName, networkName: normalized.networkName,
        hostPublication: "none", clientKey: bundle.key, credentialShownOnce: true, deploymentMode: "installed",
        models: [...marker.models], expiresAt: marker.expiresAt };
    } catch (error) {
      if (!wrote) throw error;
      try { await rollbackInstall(deps, root, marker, { keepVolume: reuseLogin }); }
      catch {
        const unconfirmed = "Claude installation failed and automatic cleanup could not be confirmed.";
        throw Object.assign(new Error(unconfirmed.length + error.message.length < 240 ? `${unconfirmed} ${error.message}` : unconfirmed), { statusCode: 500 });
      }
      throw error;
    }
  });
}

export async function attestLocalN8nClaudeInstallation({ installDirectory }, dependencies = {}) {
  return attestInstallation(options(dependencies), rootPath(installDirectory));
}

async function attestInstallation(deps, root, { authStatus = false } = {}) {
  const marker = await readMarker(deps, root);
  if (!marker) throw new Error("The wizard-managed local Claude companion is not installed.");
  if (!authStatus) requireCurrentPin(marker);
  if (await dockerHost(deps, root) !== marker.dockerHost) throw new Error("The selected local Docker context changed.");
  await ownedImage(deps, root, marker);
  await attestFiles(deps, root, marker);
  const container = await attestContainer(deps, root, marker);
  await boundary(deps, root, marker, { container });
  return { installDirectory: root, projectName: ALIAS, dockerHost: marker.dockerHost, serviceName: ALIAS,
    containerId: container.Id, version: marker.launchConfig.version };
}

export async function getLocalN8nClaudeStatus(dependencies = {}) {
  const deps = options(dependencies);
  const absent = { target: LOCAL_N8N_CLAUDE_TARGET, managed: false, state: "absent" };
  try {
    const root = await resolveLocalN8nClaudeInstallRoot(deps);
    const marker = await readMarker(deps, root);
    if (!marker) return absent;
    const host = await dockerHost(deps, root);
    if (host !== marker.dockerHost) throw new Error("Docker context changed.");
    await attestFiles(deps, root, marker, { skipLaunch: true });
    const container = await resources(deps, root, host, marker);
    const runtime = containerRuntime(container);
    const snapshot = createSafeLocalN8nClaudeSnapshot({ target: LOCAL_N8N_CLAUDE_TARGET, endpoint: LOCAL_N8N_CLAUDE_ENDPOINT,
      auth: { configured: true, disclosure: "one-time" }, canRemove: true, models: marker.models,
      expiresAt: marker.expiresAt, approvalExpired: Date.parse(marker.expiresAt) <= deps.now().getTime(), runtime,
      version: marker.launchConfig.version, executableSha256: marker.launchConfig.executableSha256,
      ...(marker.launchConfig.version !== CANDIDATE_VERSION ? { securityRebuild: ["claude-code"] } : {}) });
    let healthy = false;
    try {
      await ownedImage(deps, root, marker);
      await attestContainer(deps, root, marker, { container });
      healthy = runtime === "running" && !snapshot.approvalExpired;
    } catch {}
    return { target: LOCAL_N8N_CLAUDE_TARGET, managed: true, state: healthy ? "healthy" : "partial", snapshot };
  } catch { return { target: LOCAL_N8N_CLAUDE_TARGET, managed: false, state: "unavailable" }; }
}

export async function getLocalN8nClaudeAuthStatus(_request = {}, dependencies = {}) {
  const deps = options(dependencies);
  const root = await resolveLocalN8nClaudeInstallRoot(deps);
  const installed = await attestInstallation(deps, root, { authStatus: true });
  const result = await docker(deps, { args: ["exec", "-w", "/data/account/empty", installed.containerId, ...authArgs(installed.version), "status", "--json"],
    cwd: root, dockerHost: installed.dockerHost, maxOutputBytes: 64 * 1024, timeoutMs: 60_000 });
  if (![0, 1].includes(result?.code)) throw dockerFailure(new Error("The Claude sign-in status check failed."));
  return parseClaudeAuthStatus(result.stdout);
}

async function removeFiles(deps, root, marker) {
  const identity = await deps.fileSystem.lstat(root, { bigint: true });
  const detached = join(dirname(root), `.claude-cleanup-${randomUUID()}`);
  if (await stat(deps.fileSystem, detached)) throw new Error("Claude cleanup storage is unavailable.");
  await deps.fileSystem.rename(root, detached);
  try {
    const current = await deps.fileSystem.lstat(detached, { bigint: true });
    if (identity.dev !== current.dev || identity.ino !== current.ino) throw new Error("The managed Claude directory changed.");
    await attestFiles(deps, detached, marker, { skipLaunch: true });
    const expected = new Set([...FILES, MARKER]);
    const walk = async (path = "") => {
      for (const entry of await deps.fileSystem.readdir(join(detached, path), { withFileTypes: true })) {
        const name = path ? `${path}/${entry.name}` : entry.name;
        if (entry.isDirectory() && !entry.isSymbolicLink() && [...expected].some(file => file.startsWith(`${name}/`))) await walk(name);
        else if (!entry.isFile() || entry.isSymbolicLink() || !expected.delete(name)) throw new Error("The managed Claude directory changed. It was kept.");
      }
    };
    await walk();
    if (expected.size || await deps.fileSystem.readFile(join(detached, MARKER), "utf8") !== `${JSON.stringify(marker)}\n`) throw new Error("The managed Claude directory changed. It was kept.");
    await deps.fileSystem.rm(detached, { recursive: true, force: false });
  } catch (error) {
    if (!(await stat(deps.fileSystem, root))) await deps.fileSystem.rename(detached, root);
    throw error;
  }
}
async function removeFreshRoot(deps, root) {
  const allowed = new Set(FILES);
  const walk = async (path = "") => {
    for (const entry of await deps.fileSystem.readdir(join(root, path), { withFileTypes: true })) {
      const name = path ? `${path}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error("The managed Claude directory changed. It was kept.");
      if (entry.isDirectory()) {
        if (![...allowed].some(file => file.startsWith(`${name}/`))) throw new Error("The managed Claude directory changed. It was kept.");
        await walk(name);
      } else if (!entry.isFile() || !allowed.has(name)) throw new Error("The managed Claude directory changed. It was kept.");
    }
  };
  await walk();
  await deps.fileSystem.rm(root, { recursive: true, force: false });
}
async function rollbackInstall(deps, root, marker, { keepVolume = false }) {
  if (await stat(deps.fileSystem, join(root, "compose.yml"))) {
    await resources(deps, root, marker.dockerHost, marker, { requireOwnedVolume: !keepVolume });
    await run(deps, root, marker.dockerHost, compose(keepVolume ? ["down"] : ["down", "--volumes"]));
    if (await resources(deps, root, marker.dockerHost, marker)) throw new Error("The Claude container remains.");
    if (!keepVolume) {
      const volume = await docker(deps, { args: ["volume", "inspect", VOLUME], cwd: root, dockerHost: marker.dockerHost });
      if (volume.code === 0) throw new Error("The Claude login volume remains.");
    }
  }
  // ownedImage only accepts this attempt's install label, so a build that tagged the image and then failed is still removed.
  const imageId = await ownedImage(deps, root, marker, { absentAllowed: true });
  if (imageId) {
    await run(deps, root, marker.dockerHost, ["image", "rm", imageOf(marker)]);
    if (await ownedImage(deps, root, marker, { absentAllowed: true })) throw new Error("The Claude image remains.");
  }
  if (!(await stat(deps.fileSystem, root))) return;
  if (await stat(deps.fileSystem, join(root, MARKER))) await removeFiles(deps, root, marker);
  else await removeFreshRoot(deps, root);
}


// keepLogin applies to removal only: the container, image and managed files go, the labeled login volume stays for a later install to reuse.
export async function changeLocalN8nClaude({ action, confirmed, review, keepLogin = false }, dependencies = {}) {
  if (!["renew", "sign-out", "remove"].includes(action) || typeof keepLogin !== "boolean" || (keepLogin && action !== "remove")) throw new Error("The local Claude action is invalid.");
  if (confirmed !== true) throw new Error("Confirm the local Claude action.");
  if (action === "renew") validateClaudeReview(review);
  return withChange(dependencies, async (deps, root) => {
    const marker = await readMarker(deps, root);
    if (!marker) throw new Error("The wizard-managed local Claude companion is not installed.");
    if (action === "renew") requireCurrentPin(marker);
    if (await dockerHost(deps, root) !== marker.dockerHost) throw new Error("The selected Docker context changed.");
    const launchImageMissing = action === "remove" && !(await ownedImage(deps, root, marker, { absentAllowed: true, recorded: true }));
    await attestFiles(deps, root, marker, { skipLaunch: launchImageMissing });
    const container = await attestContainer(deps, root, marker, { running: action === "sign-out", removing: action === "remove" });
    if (action === "sign-out") {
      await run(deps, root, marker.dockerHost, ["exec", "-w", "/data/account/empty", container.Id, ...authArgs(marker.launchConfig.version), "logout"], { timeoutMs: 60_000, maxOutputBytes: 4096 });
      return { target: LOCAL_N8N_CLAUDE_TARGET, changed: true };
    }
    if (action === "renew") {
      if (!container) throw new Error("The managed Claude companion is missing.");
      await boundary(deps, root, marker, { container });
      // The host may not read launch.json once it is 10001-owned; readMarker proved this text hashes to the marker.
      const previous = { contents: `${JSON.stringify(marker.launchConfig, null, 2)}\n`, hash: marker.files["launch.json"] };
      marker.launchConfig = renewClaudeLaunchConfig(marker.launchConfig, () => deps.now().getTime());
      marker.expiresAt = marker.launchConfig.qualification.expiresAt;
      const contents = `${JSON.stringify(marker.launchConfig, null, 2)}\n`;
      marker.files["launch.json"] = sha(contents);
      try {
        await privateFile(deps.fileSystem, join(root, "launch.json"), contents);
        await launchHash(deps, root, marker, join(root, "launch.json"), { prepare: true });
      } catch (error) {
        // The marker still holds the old hash, so put the old approval file back, owned for the container again.
        marker.files["launch.json"] = previous.hash;
        try {
          await privateFile(deps.fileSystem, join(root, "launch.json"), previous.contents);
          await launchHash(deps, root, marker, join(root, "launch.json"), { prepare: true });
        } catch { /* The renewal error below is the one to report. */ }
        throw error;
      }
      await privateFile(deps.fileSystem, join(root, MARKER), `${JSON.stringify(marker)}\n`);
      await run(deps, root, marker.dockerHost, ["restart", container.Id]);
      await attestContainer(deps, root, marker);
      return { target: LOCAL_N8N_CLAUDE_TARGET, changed: true, expiresAt: marker.expiresAt };
    }
    await run(deps, root, marker.dockerHost, compose(keepLogin ? ["down"] : ["down", "--volumes"]));
    if (await resources(deps, root, marker.dockerHost, marker)) throw new Error("The Claude container remains. Managed files were kept.");
    const volume = await docker(deps, { args: ["volume", "inspect", VOLUME], cwd: root, dockerHost: marker.dockerHost });
    if (!keepLogin && volume.code === 0) throw new Error("The Claude login volume remains. Managed files were kept.");
    const imageId = await ownedImage(deps, root, marker, { absentAllowed: true });
    if (imageId) await run(deps, root, marker.dockerHost, ["image", "rm", imageOf(marker)]);
    await removeFiles(deps, root, marker);
    return { target: LOCAL_N8N_CLAUDE_TARGET, removed: true, loginKept: keepLogin && volume.code === 0 };
  });
}

export async function discoverLocalN8nClaudeModels({ clientKey }, dependencies = {}) {
  if (typeof clientKey !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(clientKey)) throw new Error("Enter the one-time Relmio Claude key.");
  const deps = options(dependencies);
  const root = await resolveLocalN8nClaudeInstallRoot(deps);
  const installed = await attestLocalN8nClaudeInstallation({ installDirectory: root }, deps);
  const probe = LOCAL_CLAUDE_MODELS_PROBE;
  const result = await run(deps, root, installed.dockerHost, ["exec", "-i", installed.containerId, "node", "-e", probe],
    { input: clientKey, timeoutMs: 15_000, maxOutputBytes: 4096 });
  const models = json(result.stdout);
  if (!validModels(models)) throw new Error("The Claude model list is invalid.");
  return { models: [...models] };
}
