import { connectError } from "../domain/connect-codes.js";
import {
  IMMUTABLE_IMAGE_ID, INSTANCE_ENV_KEYS, MAX_COMPACT_ROWS, MAX_FACT_ROWS, N8N_SANDBOX_SERVICE, NON_RUNNING_STATES, PROBE_SCHEMA,
  classifyContainers, describeDiscovery, imageLookupIds, parseContainerFacts, parseHints, parseImageVersions,
  parseInstanceProbe, summarizeInstance,
} from "../domain/n8n-probe.js";
import { validateDockerName } from "../domain/validation.js";
import { describeVpsNetworkSupport } from "../domain/vps-network.js";

// Every read below is static or takes validated names and IDs only, and has
// its own deadline instead of the 45-minute default for remote commands.
const READ = Object.freeze({ timeoutMs: 20_000 });
const DOCKER_VERSION_COMMAND =
  "docker version --format '{{.Server.Version}}'";
const COMPOSE_VERSION_COMMAND = "docker compose version --short";
// --last includes all states, so filter before the limit and ask for one
// overflow row. Only the five named labels may leave Docker.
const CORE_FIELDS = '{{json .ID}},{{json .State}},{{json .Image}},{{json .Names}},{{json (.Label "com.docker.compose.project")}},{{json (.Label "com.docker.compose.service")}}';
const HOST_FIELDS = '{{json (.Label "com.docker.compose.project.working_dir")}},{{json (.Label "com.docker.swarm.service.name")}},{{json (.Label "coolify.managed")}}';
const FACTS_FORMAT = `--last ${MAX_FACT_ROWS + 1} --format '[${CORE_FIELDS},${HOST_FIELDS}]'`;
const RUNNING_FACTS = `docker ps --filter status=running ${FACTS_FORMAT}`;
const COMPACT_RUNNING = `docker ps --filter status=running --last ${MAX_COMPACT_ROWS + 1} --format '[${CORE_FIELDS}]'`;
const NON_RUNNING = `docker ps --all ${NON_RUNNING_STATES.map((state) => `--filter status=${state}`).join(" ")}`;
const STOPPED_FACTS = `${NON_RUNNING} ${FACTS_FORMAT}`;
const STOPPED_SANDBOXES = `${NON_RUNNING} --filter label=com.docker.compose.service=${N8N_SANDBOX_SERVICE} ${FACTS_FORMAT}`;
// When no official or custom-image n8n is running, check host tools, sockets,
// services, processes and directories. Only fixed hints go back over SSH.
const NOTHING_FOUND_HINTS = [
  "[ -x /snap/bin/docker ] && echo hint snap-docker",
  "command -v podman >/dev/null 2>&1 && echo hint podman",
  "{ command -v kubectl || command -v k3s || command -v microk8s || [ -x /snap/bin/microk8s ]; } >/dev/null 2>&1 && echo hint kubernetes",
  "ls /run/user/*/docker.sock >/dev/null 2>&1 && echo hint rootless-docker",
  "{ systemctl is-active --quiet n8n 2>/dev/null || pgrep -f '/[n]8n( |$)' >/dev/null 2>&1; } && echo hint n8n-process",
  "[ -d /etc/casaos ] && echo hint casaos",
  "[ -d /home/umbrel/umbrel ] && echo hint umbrel",
  "true",
].join("; ");
const DEFAULT_BRIDGE_OPTION = "com.docker.network.bridge.default_bridge";
const CONTAINER_ID = /^[a-f0-9]{12,64}$/u;
const IMAGE_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,254}$/u;
const MAX_PROBE_NAMES = 16;
const MAX_VERSION_IMAGES = 8;
const NONE_FOUND_MESSAGE =
  "No running container from the official n8n image (n8nio/n8n) was found. Check the container's state in Docker, then check again.";

// A read that times out wrote nothing, so it reports Docker's silence rather
// than an unknown remote outcome.
async function readOnly(remote, command) {
  try {
    return await remote.exec(command, READ);
  } catch (error) {
    if (error?.timedOut === true || error?.remoteOutcomeUnknown === true) throw connectError("vps_docker_read_failed");
    throw error;
  }
}

async function runReadOnly(remote, command) {
  const result = await readOnly(remote, command);
  if (result.code !== 0 || typeof result.stdout !== "string") throw connectError("vps_docker_read_failed");
  return result.stdout;
}

// Facts that only add detail: a failed read leaves them unknown.
async function optionalRead(remote, command) {
  try { return await runReadOnly(remote, command); }
  catch { return null; }
}

export function createInspectContainerImagesCommand(containerIds) {
  if (!Array.isArray(containerIds) || containerIds.length === 0 ||
      containerIds.some((id) => typeof id !== "string" || !CONTAINER_ID.test(id))) {
    throw new TypeError("Docker container IDs are invalid.");
  }
  return `docker container inspect --format '{{.Id}}|{{.Config.Image}}' ${containerIds.join(" ")}`;
}

export function parseContainerImagesOutput(output, containerIds) {
  const images = new Map();
  for (const line of typeof output === "string" ? output.split("\n") : []) {
    const [fullId, image, ...rest] = line.trim().split("|");
    if (rest.length > 0 || !CONTAINER_ID.test(fullId ?? "") || !IMAGE_REFERENCE.test(image ?? "")) continue;
    const id = containerIds.find((candidate) => fullId.startsWith(candidate));
    if (id !== undefined) images.set(id, image);
  }
  return images;
}

async function readInventory(remote, command, prior) {
  const runningOnly = command === RUNNING_FACTS;
  const sandboxOnly = command === STOPPED_SANDBOXES;
  const read = sandboxOnly ? optionalRead : runReadOnly;
  let facts = parseContainerFacts(await read(remote, command));
  // Keep arbitrary container names and image tags discoverable. Drop only
  // optional hosting labels on the second, still byte-bounded list.
  if (runningOnly && facts.overflow) {
    facts = parseContainerFacts(await runReadOnly(remote, COMPACT_RUNNING), { compact: true });
  }
  const { rows, readable } = facts;
  if ((!runningOnly && !readable) || rows.some(row => (row.state === "running") !== runningOnly ||
      (sandboxOnly && row.service !== N8N_SANDBOX_SERVICE))) {
    if (!sandboxOnly) throw connectError("vps_docker_read_failed");
    for (const container of prior.containers) {
      if (container.composeProject && !container.n8nSandboxPresent) container.n8nSandboxPresent = null;
    }
    return prior;
  }
  if (prior && !rows.length) return prior;

  // A container can disappear between the list and inspect. Keep the other
  // matches, but an unresolved image cannot establish that n8n is absent.
  const lookups = sandboxOnly ? [] : imageLookupIds(rows);
  const images = lookups.length === 0 ? undefined
    : parseContainerImagesOutput((await readOnly(remote, createInspectContainerImagesCommand(lookups))).stdout, lookups);
  const classified = classifyContainers(prior ? prior.resolved.concat(rows) : rows, images);
  if (!classified.containers.length && (!readable ||
      (!classified.candidates.length && classified.resolved.some((row) => row.image === null)))) {
    throw connectError("vps_docker_read_failed");
  }
  if (runningOnly) classified.incomplete = !readable || classified.resolved.some((row) => row.image === null);
  return classified;
}

export async function discoverN8n(remote) {
  // The verified SSH connection already checked the Engine version. Read it
  // directly when that check did not yield a usable version.
  const dockerVersion = remote.host?.dockerVersion ?? (await runReadOnly(remote, DOCKER_VERSION_COMMAND)).trim();
  const composeVersion = (await runReadOnly(remote, COMPOSE_VERSION_COMMAND)).trim();
  let classified = await readInventory(remote, RUNNING_FACTS);
  // A running row that could not be read or identified may be a worker, so later worker checks stay unverified.
  const { incomplete } = classified;
  if (!classified.containers.length) {
    classified = await readInventory(remote, STOPPED_FACTS, classified);
  } else if (classified.containers.some((item) => item.composeProject && !item.n8nSandboxPresent)) {
    // A stopped sandbox in this project still warrants the Assistant warning.
    classified = await readInventory(remote, STOPPED_SANDBOXES, classified);
  }
  const hints = classified.nothingRunning
    ? parseHints(await optionalRead(remote, NOTHING_FOUND_HINTS))
    : [];
  const { platform, reverseProxy, findings } = describeDiscovery({ ...classified, hints });
  const { containers, candidates } = classified;
  return {
    probeSchema: PROBE_SCHEMA,
    dockerVersion,
    composeVersion,
    containers,
    candidates,
    platform,
    reverseProxy,
    hints,
    findings,
    ...(incomplete ? { incomplete } : {}),
    ...(containers.length === 0 ? { noneFoundMessage: NONE_FOUND_MESSAGE } : {}),
  };
}

// The instance probe prints, per container, its ID, name, image ID, running
// state, network names, only the literal worker/webhook/start command words,
// and allowlisted environment entries: values for a few settings, names only
// for file-backed ones, and presence only for IP ranges. Docker reads every
// other entry inside its own process and prints nothing for it.
const keys = (list) => list.map((key) => `"${key}"`).join(" ");
const INSTANCE_PROBE_TEMPLATE =
  "{{println \"c\" .Id}}{{println \"name\" (json .Name)}}{{println \"image\" (json .Image)}}{{println \"status\" .State.Status}}" +
  "{{range $name, $_ := .NetworkSettings.Networks}}{{println \"net\" (json $name)}}{{end}}" +
  "{{range .Config.Cmd}}{{if eq . \"worker\" \"webhook\" \"start\"}}{{println \"cmd\" .}}{{end}}{{end}}" +
  "{{range .Config.Env}}{{$parts := split . \"=\"}}{{$key := index $parts 0}}" +
  `{{if eq $key ${keys(INSTANCE_ENV_KEYS.values)}}}{{println "env" $key (json (join (slice $parts 1) "="))}}` +
  `{{else if eq $key ${keys(INSTANCE_ENV_KEYS.files)}}}{{println "file" $key}}` +
  `{{else if eq $key ${keys(INSTANCE_ENV_KEYS.presence)}}}{{println "set" $key}}{{end}}{{end}}` +
  "{{println \"end\"}}";

export function createInstanceProbeCommand(containerNames) {
  if (!Array.isArray(containerNames) || containerNames.length === 0 || containerNames.length > MAX_PROBE_NAMES) {
    throw new TypeError("Docker container names are invalid.");
  }
  return `docker container inspect --format '${INSTANCE_PROBE_TEMPLATE}' ${containerNames.map(validateDockerName).join(" ")}`;
}

export function createInspectNetworkDetailsCommand(networkNames) {
  if (!Array.isArray(networkNames) || networkNames.length === 0) {
    throw new TypeError("Docker network names are invalid.");
  }
  return `docker network inspect --format '{{json .Name}}|{{json .Driver}}|{{json .Internal}}|{{json (index .Options "${DEFAULT_BRIDGE_OPTION}")}}|{{json .Attachable}}|{{json .Ingress}}' ${networkNames.map(validateDockerName).join(" ")}`;
}

export function createImageVersionsCommand(imageIds) {
  if (!Array.isArray(imageIds) || imageIds.length === 0 || imageIds.length > MAX_VERSION_IMAGES ||
      imageIds.some((id) => typeof id !== "string" || !IMMUTABLE_IMAGE_ID.test(id))) {
    throw new TypeError("Docker image IDs are invalid.");
  }
  return `docker image inspect --format '{{json .Id}}|{{json (index .Config.Labels "org.opencontainers.image.version")}}' ${imageIds.join(" ")}`;
}

// Docker's predefined networks are known by name alone; other checks need the
// inspect. A name-only record is unverified, not evidence of compatibility.
function parseNetworkRecords(output, networkNames) {
  const records = new Map(networkNames.map((name) => [name, { Name: name }]));
  const seen = new Set();
  for (const line of typeof output === "string" ? output.split("\n") : []) {
    if (!line) continue;
    const parts = line.trim().split("|");
    try {
      const name = JSON.parse(parts[0]);
      if (!records.has(name)) continue;
      if (seen.has(name)) {
        records.set(name, { Name: name });
        continue;
      }
      seen.add(name);
      if (parts.length !== 6) continue;
      const [, driver, internal, defaultBridge, attachable, ingress] = parts.map((part, index) => index ? JSON.parse(part) : name);
      if (typeof driver !== "string" || !driver.trim() || typeof internal !== "boolean" ||
          ![null, "", "true", "false"].includes(defaultBridge) ||
          (driver === "overlay" && (typeof attachable !== "boolean" || typeof ingress !== "boolean"))) continue;
      records.set(name, {
        Name: name, Driver: driver, Internal: internal, Attachable: attachable, Ingress: ingress,
        Options: { [DEFAULT_BRIDGE_OPTION]: defaultBridge },
      });
    } catch { /* this network keeps its name-only record */ }
  }
  return records;
}

// `group` is the discovered n8n containers of the selected one's Compose
// project, or every container without a project; the probe reads them in the
// same command, at most 16 names. `incomplete` says discovery could not identify a running row.
export async function discoverNetworks(remote, containerName, { group = [], incomplete = false } = {}) {
  const selectedName = validateDockerName(containerName);
  const discovered = new Map();
  for (const container of Array.isArray(group) ? group : []) {
    try { discovered.set(validateDockerName(container?.name), container); } catch { /* not a usable name */ }
  }
  const peerNames = [...discovered.keys()].filter((name) => name !== selectedName);
  const result = await readOnly(remote, createInstanceProbeCommand([selectedName, ...peerNames.slice(0, MAX_PROBE_NAMES - 1)]));
  const records = new Map(parseInstanceProbe(result.stdout).filter((record) => record.name !== null)
    .map((record) => [record.name, record]));
  const selected = records.get(selectedName);
  const expectedId = discovered.get(selectedName)?.id;
  if (!selected) {
    const missing = result.code !== 0 && result.stderr?.split("\n").some(line =>
      /^(?:Error(?: response from daemon)?: )?No such (?:object|container): (.+)$/u.exec(line.trim())?.[1] === selectedName);
    throw connectError(missing ? "vps_selection_stale" : "vps_docker_read_failed");
  }
  if (selected.unknown) throw connectError("vps_docker_read_failed");
  if (!selected.running || (CONTAINER_ID.test(expectedId ?? "") && !selected.id.startsWith(expectedId))) {
    throw connectError("vps_selection_stale");
  }
  const { networks } = selected;
  const [details, images] = await Promise.all([
    networks.length === 0 ? null : optionalRead(remote, createInspectNetworkDetailsCommand(networks)),
    selected.imageId === null ? null : optionalRead(remote, createImageVersionsCommand([selected.imageId])),
  ]);
  const networkRecords = parseNetworkRecords(details, networks);
  const support = Object.fromEntries(networks.map((name) =>
    [name, describeVpsNetworkSupport(networkRecords.get(name), { outbound: true })]));
  const version = images === null ? null : parseImageVersions(images).get(selected.imageId) ?? null;
  const summary = summarizeInstance({
    selected,
    peers: peerNames.map((name) => records.get(name)),
    discovered,
    support,
    overlays: new Set(networks.filter((name) => networkRecords.get(name).Driver === "overlay")),
    version,
    inventoryIncomplete: incomplete,
  });
  return {
    networks,
    recommended: summary.recommended,
    instanceAi: summary.instanceAi,
    support,
    probe: summary.probe,
    findings: summary.findings,
  };
}
