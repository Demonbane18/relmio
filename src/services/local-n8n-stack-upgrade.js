import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { NODE_24_IMAGE } from "../domain/local-endpoints.js";
import {
  LOCAL_N8N_PINS, LOCAL_N8N_STACK_TARGET, LOCAL_N8N_VERSION, STACK_TEMPLATES,
  getLocalN8nStackServiceNames, localN8nPin, stackDataVolume,
  validStackOperationId, validateLocalN8nStackMarker, validateStackInspector,
} from "../domain/local-n8n-stack.js";
import { lockDownLocalPath, runLocalProcess } from "../infrastructure/local-process.js";
import { HELPER_PROBE, STACK_COPY, STACK_INVENTORY, STACK_PROBE } from "../templates/local-n8n-stack/backup.js";
import {
  createLocalN8nStackEnv, createNgrokConfig, createNgrokTrafficPolicy, createSearxngSettings,
  renderStackCompose,
} from "../templates/local-n8n-stack/index.js";
import {
  assertNoStackUpgrade, attestOwnedResources, checkRetainedBackups, composeArgs,
  LOCAL_N8N_STACK_COMPOSE_PULL_TIMEOUT_MS, LOCAL_N8N_STACK_COMPOSE_UP_TIMEOUT_MS,
  resolveAttestedDockerHost, resolveLocalN8nStackInstallRoot, validateManagedLocalRootOwnership,
  stackOperationActive, verifyRunningStack, verifySearxngSearch, waitForResumedStackReadiness, withStackLock,
} from "./local-n8n-stack-installer.js";
import {
  assertExclusive, backupRoot, checkPath, digest, docker, exists, fingerprint, inspect,
  listBackups, ownedLabels, publish, readBackup, readPrivate, requireEvidence, syncDirectory, validDigest,
  composeService, imageBinding, runtimeFingerprint, volumeIdentity, workingLabels,
} from "./local-n8n-stack-storage.js";

const MARKER = ".managed-by-relmio.json";
const COMPOSE = "docker-compose.yml";
const PHASES = ["checking", "downloading", "stopping", "backing-up", "verifying", "updating", "starting"];
const COMPANIONS = ["openai-oauth", "model", "supergrok-oauth", "claude-oauth", "ai-assistant"];
const reviews = new WeakMap();
const targetImage = localN8nPin(LOCAL_N8N_VERSION);
const json = value => `${JSON.stringify(value)}\n`;
const outcomeRequired = Object.freeze({ pending: true, outcome: "recovery-required", code: "RECOVERY_REQUIRED" });

class UpgradeError extends Error {
  constructor(code) { super("Relmio could not complete the local n8n upgrade operation."); this.code = code; }
}

async function safe(options, operation, fallback = "ATTESTATION_FAILED") {
  try {
    if ((options.target !== undefined && options.target !== LOCAL_N8N_STACK_TARGET) ||
        ["dockerHost", "n8nContainerId", "n8nContainerName", "installRoot", "plan"].some(key => Object.hasOwn(options, key))) {
      throw new UpgradeError("UNSUPPORTED_STACK");
    }
    const { fileSystem = fs, runProcess = runLocalProcess, platform = process.platform, now = Date.now,
      lockDownPath = lockDownLocalPath, env = process.env, processIdentity, readinessNow = () => performance.now(), wait = delay } = options;
    const installRoot = await resolveLocalN8nStackInstallRoot({ ...options, fileSystem, platform, env });
    const local = dirname(installRoot);
    const ctx = { fileSystem, runProcess, platform, now, lockDownPath, env, processIdentity, readinessNow, wait,
      installRoot, local, cwd: local, journal: join(local, "n8n-stack-upgrade.json"), result: join(local, "n8n-stack-upgrade-result.json") };
    if (operation === readStatus && !await exists(fileSystem, dirname(local))) return { pending: false, backups: [] };
    await checkPath(ctx, dirname(local));
    const { rootMarkerPath } = await validateManagedLocalRootOwnership(ctx);
    await checkPath(ctx, rootMarkerPath, "file");
    if (operation === readStatus && !await exists(fileSystem, local)) return { pending: false, backups: [] };
    await checkPath(ctx, local);
    return await operation(ctx);
  } catch (error) {
    if (error instanceof UpgradeError) throw new UpgradeError(error.code);
    if (error?.code === "UPGRADE_PENDING") throw new UpgradeError("UPGRADE_PENDING");
    if (error?.message === "Another local n8n stack operation is already running.") throw new UpgradeError("BUSY");
    throw new UpgradeError(fallback);
  }
}

function confirm(options) {
  if (options.confirmed !== true) throw new UpgradeError("CONFIRMATION_REQUIRED");
}

async function noCompanionInstall(ctx) {
  for (const name of COMPANIONS) {
    if (await exists(ctx.fileSystem, join(dirname(dirname(ctx.local)), `.relmio-local-n8n-${name}.lock`))) {
      throw new UpgradeError("BUSY");
    }
  }
}

function sourceSpec(raw, marker, compose) {
  if (marker.upgrade) {
    requireEvidence(renderStackCompose(marker, marker.upgrade) === compose);
    return marker.upgrade;
  }
  const sourceSchema = marker.schemaVersion;
  const inspector = validateStackInspector(raw.ngrokInspectorPort, sourceSchema, marker.publicAccess, marker.n8nPort);
  const version = sourceSchema === 1 ? "2.36.8" : "2.42.5";
  for (const template of STACK_TEMPLATES[sourceSchema]) {
    const spec = { template, inspector, sourceSchema, version };
    if (renderStackCompose(marker, spec) === compose) return spec;
  }
  throw new UpgradeError("UNSUPPORTED_STACK");
}

async function configuration(ctx, spec) {
  const { marker, installRoot } = ctx;
  const env = await readPrivate(ctx, join(installRoot, ".env"));
  const raw = spec.template === "0.10";
  const get = name => {
    const line = env.split("\n").find(row => row.startsWith(`${name}=`));
    const value = line?.slice(name.length + 1);
    return raw ? value : value?.slice(1, -1).replace(/\\([\\"$])/gu, "$1");
  };
  const key = get("N8N_ENCRYPTION_KEY");
  const secrets = {};
  let policy;
  if (marker.publicAccess === "ngrok") {
    const config = await readPrivate(ctx, join(installRoot, "ngrok.yml"), true);
    requireEvidence(config === (spec.inspector ? createNgrokConfig().replace("127.0.0.1", "0.0.0.0") : createNgrokConfig()));
    policy = await readPrivate(ctx, join(installRoot, ".runtime", "traffic-policy.yml"));
    const [username, password] = JSON.parse(policy.trim().split("\n").at(-1).trim().slice(2)).split(":");
    requireEvidence(policy === createNgrokTrafficPolicy({ username, password }));
    Object.assign(secrets, { ngrokAuthtoken: get("NGROK_AUTHTOKEN"), basicAuthUsername: username, basicAuthPassword: password });
  }
  if (marker.assistantMode === "sandbox-with-searxng") {
    requireEvidence(await readPrivate(ctx, join(installRoot, ".runtime", "searxng-settings.yml"), true) === createSearxngSettings());
  }
  let expected = createLocalN8nStackEnv({ installation: marker, secrets, runtimeSecrets: {
    n8nEncryptionKey: key, sandboxApiKey: get("SANDBOX_API_KEYS"), runnerApiKey: get("SANDBOX_API_RUNNER_API_KEY"),
    runnerRegistrationToken: get("SANDBOX_API_RUNNER_REGISTRATION_TOKEN"), searxngSecret: get("SEARXNG_SECRET"),
  } });
  if (spec.inspector) expected = expected.replace("\nGENERIC_TIMEZONE=", `\nNGROK_INSPECTOR_PORT="${spec.inspector}"\nGENERIC_TIMEZONE=`);
  if (raw) expected = expected.replace(/^([A-Z0-9_]+)="(.*)"$/gmu, "$1=$2");
  requireEvidence(env === expected);
  // Compose also interpolates secrets used only by the unchanged companions.
  // Only the n8n service's effective environment is part of the switch.
  return { key, filesHash: fingerprint([key, get("NGROK_DOMAIN"), get("GENERIC_TIMEZONE"), get("SANDBOX_API_KEYS")]) };
}

async function stackContext(ctx, marker) {
  requireEvidence(await resolveAttestedDockerHost(ctx) === marker.dockerHost);
  await checkPath(ctx, ctx.installRoot);
  await checkPath(ctx, join(ctx.installRoot, ".runtime"));
  return { ...ctx, marker, cwd: ctx.installRoot };
}

async function networkIdentity(ctx, spec) {
  const { marker } = ctx;
  const ids = {};
  const assistant = marker.assistantMode !== "disabled";
  for (const key of assistant ? ["edge", "assistant-shared", "assistant-internal"] : ["edge"]) {
    const name = `${marker.projectName}_${key}`;
    const net = await inspect(ctx, "network", name);
    requireEvidence(net.Name === name && validDigest(net.Id) && net.Driver === "bridge" && ownedLabels(marker, net.Labels) &&
      net.Internal === (key !== "edge" && spec.template === "0.10"));
    ids[name] = net.Id;
  }
  return { ids, tls: assistant ? await volumeIdentity(ctx, null, true) : null };
}

async function attestContainer(ctx, spec, binding, id) {
  const name = `${ctx.marker.projectName}-n8n-1`;
  const c = await inspect(ctx, "container", name);
  const pin = localN8nPin(spec.version);
  const volume = stackDataVolume(ctx.marker, spec.operationId ?? null);
  const mounts = c.Mounts;
  const host = c.HostConfig;
  const ports = host.PortBindings?.["5678/tcp"];
  const labels = c.Config.Labels;
  const envKeys = c.Config.Env.filter(s => s.startsWith("N8N_ENCRYPTION_KEY="));
  requireEvidence(validDigest(c.Id) && (!id || c.Id === id) && c.Name === `/${name}` && ownedLabels(ctx.marker, labels) &&
    labels["com.docker.compose.service"] === "n8n" && c.Image === binding.image && runtimeFingerprint(c.Config) === binding.runtime &&
    [pin, pin.slice(10), pin.replace(`:${spec.version}@`, "@"), pin.slice(10).replace(`:${spec.version}@`, "@")].includes(c.Config.Image) &&
    envKeys.length === 1 && digest(envKeys[0].slice("N8N_ENCRYPTION_KEY=".length)) === binding.keyHash &&
    host.ReadonlyRootfs === true && host.Privileged === false && host.CapDrop?.includes("ALL") && !host.CapAdd?.length &&
    host.SecurityOpt?.length === 1 && ["no-new-privileges:true", "no-new-privileges=true", "no-new-privileges"].includes(host.SecurityOpt[0]) &&
    Object.keys(host.PortBindings).length === 1 && ports?.length === 1 && ports[0].HostIp === "127.0.0.1" &&
    ports[0].HostPort === String(ctx.marker.n8nPort) && mounts.length === 1 && mounts[0].Type === "volume" &&
    mounts[0].Name === volume && mounts[0].RW === true && mounts[0].Destination === "/home/node/.n8n");
  const networks = c.NetworkSettings.Networks;
  const expected = Object.entries(binding.network.ids).filter(([name]) => !name.endsWith("_assistant-internal"));
  requireEvidence(Object.keys(networks).length === expected.length && expected.every(([name, networkId]) =>
    networks[name] && (networks[name].NetworkID === networkId || (!c.State.Running && networks[name].NetworkID === ""))));
  requireEvidence(await volumeIdentity(ctx, spec.operationId ?? null, false, c) === binding.volume);
  await assertExclusive(ctx, volume, c.Id);
  return c;
}

async function probe(ctx, id, spec, keyHash, checkSpace = true) {
  const p = JSON.parse(await docker(ctx, ["exec", "-i", id, "node", "-"], STACK_PROBE));
  requireEvidence(p.version === spec.version && p.keyHash === keyHash && Number.isSafeInteger(p.bytes) && p.bytes > 0 && Number.isSafeInteger(p.freeBytes));
  if (checkSpace && p.freeBytes < p.bytes * 2 + 1024 ** 3) throw new UpgradeError("INSUFFICIENT_SPACE");
  return { bytes: p.bytes, freeBytes: p.freeBytes };
}

async function preflight(base, pending = false) {
  if (!pending) await assertNoStackUpgrade(base);
  await noCompanionInstall(base);
  await checkPath(base, base.installRoot);
  const raw = await readPrivate(base, join(base.installRoot, MARKER));
  const parsed = JSON.parse(raw);
  const marker = validateLocalN8nStackMarker(parsed);
  const ctx = await stackContext(base, marker);
  const compose = await readPrivate(ctx, join(ctx.cwd, COMPOSE));
  const spec = sourceSpec(parsed, marker, compose);
  if (spec.version.localeCompare(LOCAL_N8N_VERSION, "en", { numeric: true }) >= 0) throw new UpgradeError("UNSUPPORTED_STACK");
  const { key, filesHash } = await configuration(ctx, spec);
  await attestOwnedResources(ctx);
  await checkRetainedBackups(ctx, { upgrading: pending });
  const binding = { raw, spec, filesHash, keyHash: digest(key), ...await imageBinding(ctx, spec),
    network: await networkIdentity(ctx, spec), volume: await volumeIdentity(ctx, spec.operationId ?? null) };
  const c = await attestContainer(ctx, spec, binding);
  requireEvidence(c.State.Running === true && c.State.Status === "running" && c.State.Health?.Status === "healthy");
  binding.id = c.Id;
  await verifyRunningStack({ ...ctx, spec });
  const sizes = await probe(ctx, c.Id, spec, binding.keyHash);
  return { ctx, binding, sizes, key, compose };
}

export async function reviewLocalN8nStackUpgrade(options = {}) {
  return safe(options, async base => {
    const { ctx, binding, sizes } = await preflight(base);
    const result = Object.freeze({ fromVersion: binding.spec.version, toVersion: LOCAL_N8N_VERSION, ...sizes,
      publicAccess: ctx.marker.publicAccess,
      notice: "n8n will be offline for a few minutes. Running workflows will be interrupted. Schedules continue afterwards." });
    reviews.set(result, { binding: fingerprint(binding), expires: ctx.now() + 300000 });
    return result;
  });
}

function newSpec(j) {
  const { sourceSchema, template, inspector } = j.source.spec;
  return { sourceSchema, template, inspector, operationId: j.operationId, version: j.toVersion,
    activeFingerprint: j.working, backupOperationId: j.source.spec.operationId ?? null, backupFingerprint: j.source.volume };
}

function upgraded(ctx, j) {
  return { ...ctx, marker: validateLocalN8nStackMarker({ ...ctx.marker, schemaVersion: 4, upgrade: newSpec(j) }) };
}

function candidate(j) {
  return { ...j.source, image: j.targetImage, runtime: j.targetRuntime, volume: j.working, spec: newSpec(j) };
}

function validatedJournal(j) {
  requireEvidence(j.schemaVersion === 1 && validStackOperationId(j.operationId) && PHASES.includes(j.phase) &&
    Number.isSafeInteger(j.createdAt) && j.createdAt > 0 &&
    typeof j.toVersion === "string" && Object.hasOwn(LOCAL_N8N_PINS, j.toVersion) &&
    validDigest(j.source.id) && validDigest(j.source.volume) && validDigest(j.source.keyHash) && validDigest(j.source.filesHash) &&
    validDigest(j.source.runtime) && (j.restoredId === undefined || validDigest(j.restoredId)) &&
    (j.candidateId === undefined || validDigest(j.candidateId)) && (j.working === undefined || validDigest(j.working)) &&
    (j.outcome === undefined || ["updated", "restored"].includes(j.outcome)));
  const raw = JSON.parse(j.source.raw);
  const marker = validateLocalN8nStackMarker(raw);
  const spec = j.source.spec;
  requireEvidence(spec.operationId !== j.operationId && spec.version.localeCompare(j.toVersion, "en", { numeric: true }) < 0 &&
    fingerprint(sourceSpec(raw, marker, renderStackCompose(marker, spec))) === fingerprint(spec));
  if (j.verified) requireEvidence(validDigest(j.verified.digest) && Number.isSafeInteger(j.verified.bytes) &&
    j.verified.bytes > 0 && validDigest(j.working) && validDigest(j.targetRuntime) && j.targetImage !== j.source.image);
  return marker;
}

function summary(j) {
  validatedJournal(j);
  return { operationId: j.operationId, fromVersion: j.source.spec.version, toVersion: j.toVersion, phase: j.phase };
}

async function persist(ctx, j, step, phase = j.phase) {
  const changed = j.phase !== phase;
  Object.assign(j, { step, phase });
  validatedJournal(j);
  await publish(ctx, ctx.journal, json(j));
  if (changed) await ctx.onProgress?.(summary(j));
}

async function finish(ctx, j, outcome) {
  j.outcome = outcome;
  await persist(ctx, j, "finish");
  await ctx.fileSystem.rename(ctx.journal, ctx.result);
  await syncDirectory(ctx, ctx.local);
  return { ...summary(j), outcome, pending: false, backups: await listBackups(ctx) };
}

async function saveOriginal(ctx, j, key, compose) {
  const root = backupRoot(ctx.installRoot);
  const dir = join(root, j.operationId);
  for (const path of [root, dir]) {
    if (path !== root || !await exists(ctx.fileSystem, path)) {
      await ctx.fileSystem.mkdir(path, { mode: 0o700 });
      await ctx.lockDownPath(path, { platform: ctx.platform });
      await syncDirectory(ctx, dirname(path));
    }
    await checkPath(ctx, path);
  }
  await publish(ctx, join(dir, "previous.json"), json({ key, compose, marker: j.source.raw }));
}

async function verifyOriginal(ctx, j) {
  const root = backupRoot(ctx.installRoot);
  const dir = join(root, j.operationId);
  await checkPath(ctx, root);
  await checkPath(ctx, dir);
  const previous = JSON.parse(await readPrivate(ctx, join(dir, "previous.json")));
  requireEvidence(previous.marker === j.source.raw && digest(previous.key) === j.source.keyHash &&
    previous.compose === renderStackCompose(ctx.marker, j.source.spec));
  return dir;
}

async function checkBindings(ctx, j) {
  const { key, filesHash } = await configuration(ctx, j.source.spec);
  requireEvidence(filesHash === j.source.filesHash && digest(key) === j.source.keyHash &&
    await volumeIdentity(ctx, j.source.spec.operationId ?? null) === j.source.volume &&
    fingerprint(await networkIdentity(ctx, j.source.spec)) === fingerprint(j.source.network));
}

const helperArgs = ["run", "--rm", "-i", "--pull=never", "--network", "none", "--read-only", "--cap-drop", "ALL",
  "--security-opt", "no-new-privileges=true", "--entrypoint", "node"];

async function selectHelper(ctx) {
  const probeHelper = async image => {
    const result = await ctx.runProcess({ file: "docker", args: [...helperArgs, image, "-"],
      cwd: ctx.cwd, dockerHost: ctx.marker.dockerHost, input: HELPER_PROBE, timeoutMs: 30000 });
    return result.code === 0 && JSON.parse(result.stdout).sqlite === true;
  };
  if (await probeHelper(targetImage)) return targetImage;
  await docker(ctx, ["pull", NODE_24_IMAGE], undefined, LOCAL_N8N_STACK_COMPOSE_PULL_TIMEOUT_MS);
  requireEvidence(await probeHelper(NODE_24_IMAGE));
  return NODE_24_IMAGE;
}

function stoppedLifetime(c) {
  const { Status, Running, ExitCode, StartedAt, FinishedAt } = c.State;
  requireEvidence(Status === "exited" && Running === false && ExitCode === 0 &&
    Number.isFinite(Date.parse(StartedAt)) && Number.isFinite(Date.parse(FinishedAt)));
  return fingerprint([c.Id, StartedAt, FinishedAt]);
}

async function copy(ctx, j, helper) {
  const volume = stackDataVolume(ctx.marker, j.operationId);
  const original = stackDataVolume(ctx.marker);
  await persist(ctx, j, "create-volume", "backing-up");
  requireEvidence(!await docker(ctx, ["volume", "ls", "--quiet", "--filter", `name=^${volume}$`]));
  const labels = Object.entries(workingLabels(ctx.marker, j.operationId)).flatMap(([k, v]) => ["--label", `${k}=${v}`]);
  requireEvidence(await docker(ctx, ["volume", "create", ...labels, volume]) === volume);
  j.working = await volumeIdentity(ctx, j.operationId);
  await persist(ctx, j, "copy");
  await assertExclusive(ctx, volume);
  const stopped = await attestContainer(ctx, j.source.spec, j.source, j.source.id);
  requireEvidence(stoppedLifetime(stopped) === j.stopped);
  const result = JSON.parse(await docker(ctx, [...helperArgs, "--user", "0:0", "--cap-add", "CHOWN", "--cap-add", "DAC_OVERRIDE", "--cap-add", "FOWNER",
    "--mount", `type=volume,src=${original},dst=/source,readonly,volume-nocopy`,
    "--mount", `type=volume,src=${volume},dst=/copy,volume-nocopy`, helper, "-"], STACK_COPY, 600000));
  await persist(ctx, j, "verify", "verifying");
  requireEvidence(validDigest(result.digest) && Number.isSafeInteger(result.bytes) && result.bytes > 0 &&
    result.quickCheck === "ok" && result.keyHash === j.source.keyHash);
  await verifyOriginal(ctx, j);
  await checkBindings(ctx, j);
  await assertExclusive(ctx, volume);
  requireEvidence(await volumeIdentity(ctx, j.operationId) === j.working);
  j.verified = { digest: result.digest, bytes: result.bytes };
}

async function create(ctx, j, binding) {
  requireEvidence(j.verified && (await imageBinding(ctx, binding.spec)).image === binding.image);
  await checkBindings(ctx, j);
  await verifyOriginal(ctx, j);
  await assertExclusive(ctx, stackDataVolume(ctx.marker));
  await assertExclusive(ctx, stackDataVolume(ctx.marker, j.operationId));
  requireEvidence(await volumeIdentity(ctx, j.operationId) === j.working);
  await composeService(ctx, binding.spec, ["up", "--no-start", "--no-deps", "--no-build", "--no-recreate", "--pull", "never", "n8n"]);
  const c = await attestContainer(ctx, binding.spec, binding);
  requireEvidence(c.State.Status === "created" && !c.State.Running);
  return c.Id;
}

async function ready(ctx, binding, id) {
  await waitForResumedStackReadiness({ ...ctx, spec: binding.spec });
  const c = await attestContainer(ctx, binding.spec, binding, id);
  requireEvidence(c.State.Running && c.State.Status === "running" && c.State.Health?.Status === "healthy");
  await probe(ctx, id, binding.spec, binding.keyHash, false);
  await verifySearxngSearch(ctx);
}

// Called once n8n runs. Compose starts the attested companions in their dependency order.
async function startStoppedCompanions(ctx) {
  const services = getLocalN8nStackServiceNames(ctx.marker).filter(service => !["n8n", "relmio-sandbox-certs"].includes(service));
  let stopped = false;
  for (const service of services) {
    const name = `${ctx.marker.projectName}-${service}-1`;
    const c = await inspect(ctx, "container", name);
    requireEvidence(validDigest(c.Id) && c.Name === `/${name}` && ownedLabels(ctx.marker, c.Config.Labels) &&
      c.Config.Labels["com.docker.compose.service"] === service);
    if (!c.State.Running) {
      requireEvidence(["created", "exited"].includes(c.State.Status));
      stopped = true;
    }
  }
  if (stopped) await docker(ctx, composeArgs(ctx.marker, ["start", "n8n", ...services]), undefined, LOCAL_N8N_STACK_COMPOSE_UP_TIMEOUT_MS);
}

async function completeUpdated(ctx, j) {
  const dir = await verifyOriginal(ctx, j);
  await checkBindings(ctx, j);
  await assertExclusive(ctx, stackDataVolume(ctx.marker));
  const backup = { schemaVersion: 1, operationId: j.operationId, createdAt: j.createdAt, marker: JSON.parse(j.source.raw),
    volumeFingerprint: j.source.volume, keyHash: j.source.keyHash, version: j.source.spec.version, ...j.verified };
  await persist(ctx, j, "retain");
  await publish(ctx, join(dir, "backup.json"), json(backup));
  return finish(ctx, j, "updated");
}

async function apply(ctx, j, key, compose) {
  await persist(ctx, j, "prepare");
  await noCompanionInstall(ctx);
  await saveOriginal(ctx, j, key, compose);
  await persist(ctx, j, "pull", "downloading");
  // This exact digest may already be here. Ask the registry only when it is not.
  const target = await imageBinding(ctx, newSpec(j)).catch(async () => {
    await docker(ctx, ["pull", targetImage], undefined, LOCAL_N8N_STACK_COMPOSE_PULL_TIMEOUT_MS);
    return imageBinding(ctx, newSpec(j));
  });
  j.targetImage = target.image;
  j.targetRuntime = target.runtime;
  requireEvidence(j.targetImage !== j.source.image);
  await persist(ctx, j, "helper");
  const helper = await selectHelper(ctx);
  await composeService(ctx, newSpec(j), ["config", "--quiet"]);
  await persist(ctx, j, "pre-stop", "stopping");
  requireEvidence(fingerprint((await preflight(ctx, true)).binding) === fingerprint(j.source));
  await verifyOriginal(ctx, j);
  await persist(ctx, j, "stop-requested");
  await docker(ctx, ["stop", "--time", "180", j.source.id], undefined, 210000);
  j.stopped = stoppedLifetime(await attestContainer(ctx, j.source.spec, j.source, j.source.id));
  await persist(ctx, j, "stop-observed");
  await copy(ctx, j, helper);
  await persist(ctx, j, "remove-source", "updating");
  await verifyOriginal(ctx, j);
  await checkBindings(ctx, j);
  requireEvidence(await readPrivate(ctx, join(ctx.cwd, MARKER)) === j.source.raw && await readPrivate(ctx, join(ctx.cwd, COMPOSE)) === compose);
  const stopped = await attestContainer(ctx, j.source.spec, j.source, j.source.id);
  requireEvidence(stoppedLifetime(stopped) === j.stopped);
  await docker(ctx, ["rm", j.source.id]);
  await persist(ctx, j, "create-candidate");
  const next = candidate(j);
  j.candidateId = await create(ctx, j, next);
  await persist(ctx, j, "start-candidate", "starting");
  await verifyOriginal(ctx, j);
  await checkBindings(ctx, j);
  await assertExclusive(ctx, stackDataVolume(ctx.marker));
  await attestContainer(ctx, next.spec, next, j.candidateId);
  const original = stackDataVolume(ctx.marker);
  const inventory = JSON.parse(await docker(ctx, [...helperArgs, "--user", "0:0", "--cap-add", "DAC_OVERRIDE",
    "--mount", `type=volume,src=${original},dst=/source,readonly,volume-nocopy`, helper, "-"], STACK_INVENTORY, 600000));
  requireEvidence(inventory.digest === j.verified.digest && inventory.bytes === j.verified.bytes);
  await assertExclusive(ctx, original);
  await docker(ctx, ["start", j.candidateId]);
  const updated = upgraded(ctx, j);
  await ready(updated, next, j.candidateId);
  await checkBindings(ctx, j);
  requireEvidence(await readPrivate(ctx, join(ctx.cwd, MARKER)) === j.source.raw && await readPrivate(ctx, join(ctx.cwd, COMPOSE)) === compose);
  await persist(ctx, j, "compose");
  await publish(ctx, join(ctx.cwd, COMPOSE), renderStackCompose(ctx.marker, next.spec));
  await persist(ctx, j, "commit");
  // The marker is the commit point. Reconciliation never rolls back a committed database.
  await publish(ctx, join(ctx.cwd, MARKER), json(updated.marker));
  return completeUpdated(ctx, j);
}

async function settleFailedCopy(ctx, j) {
  const root = backupRoot(ctx.installRoot);
  if (!await exists(ctx.fileSystem, root)) return;
  await checkPath(ctx, root);
  const dir = join(root, j.operationId);
  if (!await exists(ctx.fileSystem, dir)) return;
  await checkPath(ctx, dir);
  const volume = stackDataVolume(ctx.marker, j.operationId);
  if (j.working || (j.step === "create-volume" &&
      await docker(ctx, ["volume", "ls", "--quiet", "--filter", `name=^${volume}$`]) === volume)) {
    await verifyOriginal(ctx, j);
    const actual = await volumeIdentity(ctx, j.operationId);
    requireEvidence(!j.working || actual === j.working);
    await assertExclusive(ctx, volume);
    j.working = actual;
    await persist(ctx, j, "retain-failed");
    const record = { schemaVersion: 1, operationId: j.operationId, createdAt: j.createdAt, marker: JSON.parse(j.source.raw),
      volumeFingerprint: actual, keyHash: j.source.keyHash, version: j.toVersion, failed: true, bytes: null, ...j.verified };
    await publish(ctx, join(dir, "backup.json"), json(record));
    return;
  }
  await persist(ctx, j, "discard-preparation");
  const path = join(dir, "previous.json");
  if (await exists(ctx.fileSystem, path)) {
    await verifyOriginal(ctx, j);
    await ctx.fileSystem.unlink(path);
  }
  await ctx.fileSystem.rmdir(dir);
  await syncDirectory(ctx, root);
}

async function reconcile(base) {
  const j = JSON.parse(await readPrivate(base, base.journal));
  const ctx = await stackContext(base, validatedJournal(j));
  const report = phase => ctx.onProgress?.({ ...summary(j), phase });
  await report("checking");
  const raw = await readPrivate(ctx, join(ctx.cwd, MARKER));
  const compose = await readPrivate(ctx, join(ctx.cwd, COMPOSE));
  const previous = renderStackCompose(ctx.marker, j.source.spec);
  const next = j.verified && candidate(j);
  const staged = next && renderStackCompose(ctx.marker, next.spec);
  requireEvidence(compose === previous || compose === staged);
  await checkBindings(ctx, j);
  if (raw !== j.source.raw) {
    requireEvidence(next && compose === staged && validDigest(j.candidateId));
    const updated = upgraded(ctx, j);
    requireEvidence(raw === json(updated.marker));
    await verifyOriginal(ctx, j);
    const c = await attestContainer(updated, next.spec, next, j.candidateId);
    await report("starting");
    if (!c.State.Running) {
      requireEvidence(["exited", "created"].includes(c.State.Status));
      await docker(updated, ["start", c.Id]);
    }
    await startStoppedCompanions(updated);
    await ready(updated, next, j.candidateId);
    return completeUpdated(ctx, j);
  }
  await noCompanionInstall(ctx);
  requireEvidence(j.outcome !== "updated" && (await imageBinding(ctx, j.source.spec)).image === j.source.image);
  const name = `${ctx.marker.projectName}-n8n-1`;
  const id = await docker(ctx, ["ps", "--all", "--no-trunc", "--quiet", "--filter", `name=^/${name}$`]);
  let sourceId = id;
  if (id) {
    requireEvidence(validDigest(id));
    const current = await inspect(ctx, "container", name);
    if (current.Image !== j.source.image) {
      // Docker can finish a create that timed out long after rollback began, so the step does not matter.
      // The attestation below ties the container to this operation's own copy.
      requireEvidence(next && (!j.candidateId || id === j.candidateId));
      await verifyOriginal(ctx, j);
      await assertExclusive(ctx, stackDataVolume(ctx.marker));
      const c = await attestContainer(ctx, next.spec, next, id);
      if (!j.candidateId) {
        requireEvidence(c.State.Status === "created" && !c.State.Running);
        j.candidateId = id;
        await persist(ctx, j, "create-candidate");
      }
      await report("updating");
      if (c.State.Running) {
        await persist(ctx, j, "stop-candidate");
        await docker(ctx, ["stop", "--time", "180", id], undefined, 210000);
      }
      const stopped = await attestContainer(ctx, next.spec, next, id);
      requireEvidence(!stopped.State.Running && ["exited", "created"].includes(stopped.State.Status));
      await persist(ctx, j, "remove-candidate");
      await docker(ctx, ["rm", id]);
      sourceId = null;
    } else if (id !== j.source.id && id !== j.restoredId) {
      requireEvidence(!j.restoredId && j.step === "restore-source");
      const c = await attestContainer(ctx, j.source.spec, j.source, id);
      requireEvidence(c.State.Status === "created" && !c.State.Running);
      j.restoredId = id;
      await persist(ctx, j, "restored-container");
    }
  }
  if (compose !== previous) {
    await persist(ctx, j, "restore-compose");
    await publish(ctx, join(ctx.cwd, COMPOSE), previous);
  }
  if (!sourceId) {
    requireEvidence(next);
    await report("updating");
    await persist(ctx, j, "restore-source");
    sourceId = await create(ctx, j, j.source);
    j.restoredId = sourceId;
    await persist(ctx, j, "restored-container");
  }
  let source = await attestContainer(ctx, j.source.spec, j.source, sourceId);
  if (j.step === "stop-requested" && source.State.Running) {
    // A healthy response is not proof that a submitted Docker stop has finished.
    requireEvidence(sourceId === j.source.id);
    await verifyOriginal(ctx, j);
    await docker(ctx, ["stop", "--time", "180", sourceId], undefined, 210000);
    source = await attestContainer(ctx, j.source.spec, j.source, sourceId);
    requireEvidence(!source.State.Running && source.State.Status === "exited");
  }
  await report("starting");
  if (!source.State.Running) {
    requireEvidence(["exited", "created"].includes(source.State.Status));
    if (!j.working && j.step === "create-volume") {
      const name = stackDataVolume(ctx.marker, j.operationId);
      if (await docker(ctx, ["volume", "ls", "--quiet", "--filter", `name=^${name}$`]) === name) {
        j.working = await volumeIdentity(ctx, j.operationId);
      }
    }
    if (j.working) await assertExclusive(ctx, stackDataVolume(ctx.marker, j.operationId));
    await persist(ctx, j, "restart-source");
    await docker(ctx, ["start", sourceId]);
  }
  await startStoppedCompanions(ctx);
  await ready(ctx, j.source, sourceId);
  await settleFailedCopy(ctx, j);
  return finish(ctx, j, "restored");
}

async function liveResult(base, j) {
  if (!await exists(base.fileSystem, base.installRoot)) return { stackState: "removed" };
  try {
    await checkPath(base, base.installRoot);
    const raw = await readPrivate(base, join(base.installRoot, MARKER));
    const parsed = JSON.parse(raw);
    const ctx = await stackContext(base, validateLocalN8nStackMarker(parsed));
    const spec = sourceSpec(parsed, ctx.marker, await readPrivate(ctx, join(ctx.cwd, COMPOSE)));
    const { key } = await configuration(ctx, spec);
    const binding = { ...await imageBinding(ctx, spec), keyHash: digest(key),
      network: await networkIdentity(ctx, spec), volume: await volumeIdentity(ctx, spec.operationId ?? null) };
    const c = await attestContainer(ctx, spec, binding);
    if (!c.State.Running && ["created", "exited"].includes(c.State.Status)) return { stackState: "stopped" };
    requireEvidence(c.State.Running && c.State.Status === "running" && c.State.Health?.Status === "healthy");
    await verifyRunningStack({ ...ctx, spec });
    await probe(ctx, c.Id, spec, binding.keyHash, false);
    const matches = j.outcome === "updated" ? raw === json(upgraded({ marker: validatedJournal(j) }, j).marker) &&
        c.Id === j.candidateId
      : raw === j.source.raw && c.Id === (j.restoredId ?? j.source.id);
    return { stackState: "running", ...(matches ? { outcome: j.outcome } : {}) };
  } catch { return { stackState: "unverified" }; }
}

async function readStatus(ctx) {
  const backups = await listBackups(ctx);
  const pending = await exists(ctx.fileSystem, ctx.journal);
  if (!pending && !await exists(ctx.fileSystem, ctx.result)) return { pending, backups };
  try {
    const j = JSON.parse(await readPrivate(ctx, pending ? ctx.journal : ctx.result));
    return { ...summary(j), pending, backups: backups.filter(b => !pending || b.operationId !== j.operationId),
      ...(pending ? await stackOperationActive(ctx) ? {} : outcomeRequired : await liveResult(ctx, j)) };
  } catch {
    return { ...(pending ? outcomeRequired : { pending, stackState: "unverified" }), backups };
  }
}

export async function getLocalN8nStackUpgradeStatus(options = {}) {
  return safe(options, readStatus);
}

// For `relmio doctor`, which runs nothing inside a container. It reads only the record of an unfinished
// update and rejects one it cannot read. The status above also checks the live result of a finished one.
export async function getUnfinishedLocalN8nStackUpgrade(options = {}) {
  return safe(options, async ctx => {
    if (!await exists(ctx.fileSystem, ctx.journal)) return { pending: false };
    const j = JSON.parse(await readPrivate(ctx, ctx.journal));
    return { ...summary(j), pending: true, ...(await stackOperationActive(ctx) ? {} : outcomeRequired) };
  });
}

export async function upgradeLocalN8nStack(options = {}) {
  confirm(options);
  const plan = reviews.get(options.review);
  reviews.delete(options.review);
  if (!plan) throw new UpgradeError("REVIEW_REQUIRED");
  return safe(options, base => withStackLock(base, async () => {
    await options.onProgress?.({ phase: "checking" });
    const { ctx, binding, key, compose } = await preflight(base).catch(error => {
      if (error instanceof UpgradeError || error?.code === "UPGRADE_PENDING") throw error;
      throw new UpgradeError("ATTESTATION_FAILED");
    });
    if (ctx.now() >= plan.expires || fingerprint(binding) !== plan.binding) throw new UpgradeError("REVIEW_REQUIRED");
    const operationId = (options.randomBytes ?? randomBytes)(16).toString("hex");
    requireEvidence(validStackOperationId(operationId));
    const j = { schemaVersion: 1, operationId, source: binding, toVersion: LOCAL_N8N_VERSION, createdAt: ctx.now(), phase: "checking" };
    try { return await apply({ ...ctx, onProgress: options.onProgress }, j, key, compose); }
    catch {
      if (!await exists(ctx.fileSystem, ctx.journal)) {
        throw new UpgradeError(j.step === "prepare" ? "UPGRADE_UNCHANGED" : "UPGRADE_FAILED");
      }
      try {
        const result = await reconcile(base);
        return result.outcome === "updated" ? result : { ...result, code: "UPGRADE_FAILED" };
      } catch { return { ...summary(j), ...outcomeRequired }; }
    }
  }), "UPGRADE_FAILED");
}

export async function recoverLocalN8nStackUpgrade(options = {}) {
  confirm(options);
  return safe(options, ctx => withStackLock(ctx, async () => {
    if (!await exists(ctx.fileSystem, ctx.journal)) return readStatus(ctx);
    try { return await reconcile({ ...ctx, onProgress: options.onProgress }); }
    catch { return outcomeRequired; }
  }), "RECOVERY_REQUIRED");
}

export async function deleteLocalN8nStackBackup(options = {}) {
  confirm(options);
  const id = options.operationId;
  if (!validStackOperationId(id)) throw new UpgradeError("BACKUP_REFUSED");
  return safe(options, base => withStackLock(base, async () => {
    await assertNoStackUpgrade(base);
    const { marker, record, dir, summary } = await readBackup(base, id);
    const ctx = { ...base, marker };
    requireEvidence(await resolveAttestedDockerHost(ctx) === marker.dockerHost);
    if (await exists(ctx.fileSystem, ctx.installRoot)) {
      await checkPath(ctx, ctx.installRoot);
      const active = validateLocalN8nStackMarker(JSON.parse(await readPrivate(ctx, join(ctx.installRoot, MARKER))));
      requireEvidence(stackDataVolume(active) !== summary.volume);
    }
    const previousPath = join(dir, "previous.json");
    const recordPath = join(dir, "backup.json");
    const hasKey = await exists(ctx.fileSystem, previousPath);
    if (hasKey) {
      const previous = JSON.parse(await readPrivate(ctx, previousPath));
      requireEvidence(digest(previous.key) === record.keyHash && fingerprint(JSON.parse(previous.marker)) === fingerprint(record.marker));
    }
    const lookup = ["volume", "ls", "--quiet", "--filter", `name=^${summary.volume}$`];
    const name = await docker(ctx, lookup);
    if (name) {
      requireEvidence(hasKey && name === summary.volume);
      const volumeId = record.failed ? id : marker.upgrade?.operationId ?? null;
      requireEvidence(await volumeIdentity(ctx, volumeId) === record.volumeFingerprint);
      await assertExclusive(ctx, summary.volume);
      if (record.deleting !== true) await publish(ctx, recordPath, json({ ...record, deleting: true }));
      await docker(ctx, ["volume", "rm", summary.volume]);
      requireEvidence(await docker(ctx, lookup) === "");
    } else requireEvidence(record.deleting === true);
    if (hasKey) await ctx.fileSystem.unlink(previousPath);
    await ctx.fileSystem.unlink(recordPath);
    await ctx.fileSystem.rmdir(dir);
    await syncDirectory(ctx, backupRoot(ctx.installRoot));
    return { operationId: id, deleted: true };
  }), "BACKUP_REFUSED");
}
