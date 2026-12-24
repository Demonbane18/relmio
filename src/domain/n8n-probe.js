// Pure readers for what Docker reports about n8n on a server. They parse the
// output of discovery's fixed commands, keep only validated names and closed
// values, and turn those facts into findings. Nothing here runs a command, and
// no environment value, label text or path leaves this module.
import { CONNECT_CODES, containerAdvice, finding } from "./connect-codes.js";
import { validateDockerName } from "./validation.js";

export const PROBE_SCHEMA = 1;
export const IMMUTABLE_IMAGE_ID = /^sha256:[a-f0-9]{64}$/u;
const CONTAINER_ID = /^[a-f0-9]{12,64}$/u;
const FULL_CONTAINER_ID = /^[a-f0-9]{64}$/u;
const IMAGE_ID = /^(?:sha256:)?[a-f0-9]{12,64}$/u;
const IMAGE_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,254}$/u;
const COMPOSE_PROJECT = /^[a-z0-9][a-z0-9_-]{0,127}$/u;
const LABEL_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u;
const WORKING_DIR = /^\/[A-Za-z0-9_./ -]{0,254}$/u;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[a-z\d-]+(?:\.[a-z\d-]+)*)?(?:\+[a-z\d-]+(?:\.[a-z\d-]+)*)?$/iu;
const MAX_VERSION_LENGTH = 64;
const HOSTNAME_ENTRY = /^(?:\*\.)?[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/u;
const MODULE_NAME = /^[a-z][a-z0-9-]{0,31}$/u;
export const NON_RUNNING_STATES = Object.freeze(["created", "restarting", "removing", "paused", "exited", "dead"]);
const DOCKER_STATES = new Set(["running", ...NON_RUNNING_STATES]);
export const MAX_FACT_ROWS = 200;
export const MAX_COMPACT_ROWS = 2048;
const MAX_FACT_BYTES = 256 * 1024;
const MAX_PROBE_BYTES = 64 * 1024;
const MAX_ENV_VALUE = 4096;
const MAX_CANDIDATES = 5;
const MAX_STOPPED_IMAGE_LOOKUPS = 16;
const MAX_TEXT = 240;
export const N8N_SANDBOX_SERVICE = "sandbox-api";

// The hostname n8n calls for each companion, by flow.
export const RELMIO_HOSTNAMES = Object.freeze({
  chatgpt: "n8n-openai-oauth", supergrok: "n8n-supergrok", claude: "relmio-claude", "local-model": "n8n-local-model",
});
const MODEL_FLOWS = Object.keys(RELMIO_HOSTNAMES);

// The only environment variables the instance probe may print. Values are read
// for VALUE keys; FILE keys and PRESENCE keys print their name only.
const VALUE_KEYS = ["EXECUTIONS_MODE", "N8N_ENABLED_MODULES", "N8N_DISABLED_MODULES",
  "N8N_SSRF_PROTECTION_ENABLED", "N8N_SSRF_ALLOWED_HOSTNAMES", "N8N_UNVERIFIED_PACKAGES_ENABLED"];
export const INSTANCE_ENV_KEYS = Object.freeze({
  values: Object.freeze(VALUE_KEYS),
  files: Object.freeze([...VALUE_KEYS.map((key) => `${key}_FILE`), "N8N_CONFIG_FILES"]),
  presence: Object.freeze(["N8N_SSRF_ALLOWED_IP_RANGES"]),
});

const PANEL_IMAGES = [
  ["coolify", /(?:^|\/)coollabsio\/coolify(?:[:@]|$)/u],
  ["dokploy", /(?:^|\/)dokploy\/dokploy(?:[:@]|$)/u],
  ["easypanel", /(?:^|\/)easypanel\/easypanel(?:[:@]|$)/u],
  ["caprover", /(?:^|\/)caprover\/caprover(?:[:@]|$)/u],
];
const PANELS = new Set(["coolify", "caprover", "portainer", "casaos", "umbrel"]);
export const PROXY_KINDS = Object.freeze(["traefik", "caddy", "nginx", "nginx-proxy", "nginx-proxy-manager", "haproxy", "swag", "cloudflared"]);
const HINTS = new Set(["snap-docker", "podman", "kubernetes", "rootless-docker", "n8n-process", "casaos", "umbrel"]);
const OTHER_RUNTIMES = [
  ["kubernetes", "Kubernetes", { kind: "bundle", href: "/hosting", text: "Open Hosting options to prepare files for Kubernetes." }],
  ["podman", "Podman"],
  ["rootless-docker", "rootless Docker"],
  ["snap-docker", "Docker from a snap package"],
];
const N8N_LIKE = /(?:^|[/_-])n8n(?:[:@_-]|$)/u;
const RUNNERS_IMAGE = /(?:^|\/)n8nio\/runners(?:[:@]|$)/u;
const RELMIO_OWNED = /^(?:n8n-openai-oauth|n8n-supergrok|n8n-local-model|relmio-)/u;

export function isOfficialN8nImage(image) {
  return typeof image === "string" && /(?:^|\/)n8nio\/n8n(?:[:@]|$)/u.test(image);
}

export function firstDockerName(names) {
  if (typeof names !== "string") return null;
  for (const name of names.split(",")) {
    try { return validateDockerName(name); } catch { /* try the next name */ }
  }
  return null;
}

// Text that names a container stays inside the browser limit, or falls back
// to the code's own sentence.
export const bounded = (code, text) => (text.length <= MAX_TEXT ? text : CONNECT_CODES[code].say);
const shortImage = (image) => (/^[\x21-\x7e]{1,80}$/u.test(image) ? ` (${image})` : "");

// A Compose working directory only selects one of these names. The path
// itself is dropped here.
function composeDirectory(value) {
  if (!WORKING_DIR.test(value) || value.split("/").includes("..")) return null;
  const path = value.replace(/\/+$/u, "");
  if (path === "/docker/n8n") return "hostinger";
  if (path === "/opt/n8n-docker-caddy") return "digitalocean";
  if (/^\/data\/compose\/\d+(?:\/|$)/u.test(path)) return "portainer";
  if (path.startsWith("/var/lib/casaos/apps/")) return "casaos";
  return null;
}

// Keep usable rows beside an odd name, but never mistake a partial list for
// proof that n8n is absent. Count the raw bytes, including line endings.
export function parseContainerFacts(output, { compact = false } = {}) {
  const rows = [];
  const limit = compact ? MAX_COMPACT_ROWS : MAX_FACT_ROWS;
  if (typeof output !== "string") return { rows, readable: false };
  if (output.length > MAX_FACT_BYTES || Buffer.byteLength(output) > MAX_FACT_BYTES) {
    return { rows, readable: false, overflow: true };
  }
  const text = output.trim();
  if (!text) return { rows, readable: true };
  const lines = text.split("\n", limit + 1);
  if (lines.length > limit) return { rows, readable: false, overflow: true };
  for (const line of lines) {
    let fields;
    try { fields = JSON.parse(line); } catch { continue; }
    if (!Array.isArray(fields) || fields.length !== (compact ? 6 : 9) || fields.some((field) => typeof field !== "string")) continue;
    const [id, state, image, names, project, service, workingDir = "", swarmService = "", coolify] = fields;
    const name = firstDockerName(names);
    if (!CONTAINER_ID.test(id) || !DOCKER_STATES.has(state) || name === null ||
        !(IMAGE_ID.test(image) || IMAGE_REFERENCE.test(image))) continue;
    rows.push({
      id, state, image, name,
      project: COMPOSE_PROJECT.test(project) ? project : null,
      service: LABEL_NAME.test(service) ? service : null,
      directory: composeDirectory(workingDir),
      swarmService: LABEL_NAME.test(swarmService) ? swarmService : null,
      coolify: coolify === "true",
    });
  }
  return { rows, readable: rows.length === lines.length };
}

// Containers listed by image ID need one inspect to name their image: every
// running one, and up to 16 stopped ones.
export function imageLookupIds(rows) {
  const listed = rows.filter((row) => IMAGE_ID.test(row.image));
  return [
    ...listed.filter((row) => row.state === "running"),
    ...listed.filter((row) => row.state !== "running").slice(0, MAX_STOPPED_IMAGE_LOOKUPS),
  ].map((row) => row.id);
}

const roleHint = (service) => (/worker/u.test(service ?? "") ? "worker" : /webhook/u.test(service ?? "") ? "webhook" : "main");

// An image whose own name says n8n, from outside the official repository, and
// not one of Relmio's companions. Local discovery passes its stricter official
// check as `official`.
export function isN8nLookalike({ image, name, project = null }, official = isOfficialN8nImage) {
  if (typeof image !== "string") return false;
  const base = image.split("/").at(-1);
  return !official(image) && !RUNNERS_IMAGE.test(image) && N8N_LIKE.test(base) &&
    ![name ?? "", project ?? "", base].some((value) => RELMIO_OWNED.test(value));
}

// Running containers from the official image are selectable. Stopped ones and
// lookalikes are candidates that explain an empty list; they are never selectable.
export function classifyContainers(rows, images = new Map()) {
  const resolved = rows.map((row) => ({ ...row, image: IMAGE_ID.test(row.image) ? images.get(row.id) ?? null : row.image }));
  const sandboxProjects = new Set(resolved.filter((row) => row.project && row.service === N8N_SANDBOX_SERVICE).map((row) => row.project));
  const official = resolved.filter((row) => isOfficialN8nImage(row.image));
  const derived = resolved.filter((row) => row.state === "running" && row.image !== null && isN8nLookalike(row));
  const containers = official.filter((row) => row.state === "running").map((row) => ({
    id: row.id, image: row.image, name: row.name, state: row.state,
    composeProject: row.project,
    n8nSandboxPresent: row.project !== null && sandboxProjects.has(row.project),
    roleHint: roleHint(row.service),
    manager: row.project ? "compose" : row.swarmService ? "swarm" : "run",
    recommended: false,
  }));
  const pick = containers.find((container) => container.roleHint === "main") ?? containers[0];
  if (pick) pick.recommended = true;
  const candidates = [
    ...official.filter(row => row.state !== "running").map(({ name, image, state }) =>
      ({ name, image, state, reason: state === "exited" ? "stopped" : "not-running" })),
    ...derived.map((row) => ({ name: row.name, image: row.image, state: row.state, reason: "derived-image" })),
  ].slice(0, MAX_CANDIDATES);
  return { resolved, sandboxProjects, containers, candidates, nothingRunning: containers.length === 0 && derived.length === 0 };
}

export function parseHints(output) {
  if (typeof output !== "string" || output.length > 1024) return [];
  return [...new Set(output.split("\n")
    .map((line) => /^hint ([a-z0-9-]{1,24})$/u.exec(line.trim())?.[1])
    .filter((hint) => hint !== undefined && HINTS.has(hint)))];
}

function detectPlatform({ resolved, sandboxProjects, subject, hints }) {
  const rule = (id, signal) => ({ id, signals: signal ? [signal] : [] });
  if (subject?.directory === "hostinger") return rule("hostinger-n8n-template", "compose-dir");
  if (subject?.project && sandboxProjects.has(subject.project)) return rule("n8n-official-compose", "sandbox-service");
  if (subject?.directory === "digitalocean") return rule("digitalocean-1click", "compose-dir");
  if (subject?.coolify) return rule("coolify", "coolify-label");
  if (subject?.swarmService?.startsWith("srv-captain--")) return rule("caprover", "swarm-service");
  if (subject?.directory === "portainer") return rule("portainer", "compose-dir");
  if (subject?.directory === "casaos") return rule("casaos", "compose-dir");
  if (subject?.name === "n8n_server_1" && resolved.some(row => row.name === "n8n_app_proxy_1")) return rule("umbrel", "container-names");
  if (subject) {
    return subject.project ? rule("compose-other", "compose-project")
      : subject.swarmService ? rule("swarm-other", "swarm-service") : rule("plain-docker-run", "no-compose");
  }
  if (hints.includes("casaos")) return rule("casaos", "hint");
  if (hints.includes("umbrel")) return rule("umbrel", "hint");
  for (const [hint, id] of [["kubernetes", "kubernetes"], ["podman", "podman"], ["rootless-docker", "rootless-docker"], ["n8n-process", "native-n8n"]]) {
    if (hints.includes(hint)) return rule(id, "hint");
  }
  return rule("unknown");
}

function detectReverseProxy(resolved) {
  const kinds = new Set(resolved.filter((row) => row.state === "running" && row.image !== null)
    .map((row) => row.image.split("/").at(-1).split(/[:@]/u)[0]));
  const found = PROXY_KINDS.filter((kind) => kinds.has(kind));
  return { present: found.length > 0, kinds: found };
}

function discoveryFindings({ containers, candidates, hints, platform }) {
  const findings = [];
  if (containers.length > 0) {
    const mains = containers.filter((container) => container.roleHint === "main");
    if (mains.length === 1 && containers.length > 1) {
      findings.push(finding("n8n_main_auto_selected", {
        text: bounded("n8n_main_auto_selected", `Docker service names suggest ${mains[0].name} is the main n8n container.`),
      }));
    }
    if (PANELS.has(platform.id)) findings.push(finding("n8n_panel_managed"));
    return findings;
  }
  const stopped = candidates.find(candidate => candidate.reason !== "derived-image");
  if (stopped?.reason === "not-running") {
    findings.push(finding("n8n_not_running", {
      text: bounded("n8n_not_running", `Docker reports ${stopped.name} as ${stopped.state}.`),
      next: { text: containerAdvice(stopped.state) },
    }));
  } else if (stopped) {
    findings.push(finding("n8n_stopped", {
      text: bounded("n8n_stopped", `The n8n container ${stopped.name} exists on this server but is stopped.`),
      next: { command: `docker start ${stopped.name}` },
    }));
  }
  for (const derived of candidates.filter((candidate) => candidate.reason === "derived-image")) {
    findings.push(finding("n8n_derived_image", {
      text: bounded("n8n_derived_image", `${derived.name}${shortImage(derived.image)} looks like n8n but does not use the official n8n image.`),
    }));
  }
  if (findings.length > 0) return findings;
  const other = OTHER_RUNTIMES.find(([hint]) => hints.includes(hint));
  if (other) {
    const [, label, next] = other;
    findings.push(finding("n8n_other_runtime", { text: `Relmio found signs of ${label} on this server but could not confirm where n8n runs.`, next }));
  } else {
    findings.push(finding(hints.includes("n8n-process") ? "n8n_native" : "n8n_not_found"));
  }
  return findings;
}

// Host-level facts for the discover response, from the classified rows and the
// optional hint read.
export function describeDiscovery({ resolved, sandboxProjects, containers, candidates, hints = [] }) {
  const pick = containers.find((container) => container.recommended) ?? candidates[0];
  const subject = pick ? resolved.find((row) => row.name === pick.name) ?? null : null;
  const platform = detectPlatform({ resolved, sandboxProjects, subject, hints });
  // A panel image says what runs on the host, not who manages the selected n8n.
  for (const [id, image] of PANEL_IMAGES) {
    if (resolved.some(row => row.state === "running" && image.test(row.image))) platform.signals.push(id);
  }
  const reverseProxy = detectReverseProxy(resolved);
  if (containers.some((container) => container.roleHint === "worker")) platform.signals.push("worker-service");
  platform.signals.push(...reverseProxy.kinds);
  return { platform, reverseProxy, findings: discoveryFindings({ containers, candidates, hints, platform }) };
}

function readProbeLine(record, prefix, rest) {
  if (prefix === "status") {
    if (record.running !== null || !DOCKER_STATES.has(rest)) return false;
    record.running = rest === "running";
    return true;
  }
  if (prefix === "cmd") {
    if (!["worker", "webhook", "start"].includes(rest)) return false;
    record.commands.add(rest);
    return true;
  }
  if (prefix === "file" || prefix === "set") {
    if (!(prefix === "file" ? INSTANCE_ENV_KEYS.files : INSTANCE_ENV_KEYS.presence).includes(rest)) return false;
    (prefix === "file" ? record.files : record.present).add(rest);
    return true;
  }
  if (prefix === "env") {
    const space = rest.indexOf(" ");
    const key = space < 0 ? "" : rest.slice(0, space);
    // A key outside the allowlist is never stored, echoed or explained.
    if (!VALUE_KEYS.includes(key)) return false;
    const value = JSON.parse(rest.slice(space + 1));
    if (typeof value !== "string") return false;
    if (value.length > MAX_ENV_VALUE || record.env.has(key)) record.unreadable.add(key);
    record.env.set(key, value);
    return true;
  }
  if (!["name", "image", "net"].includes(prefix)) return false;
  const value = JSON.parse(rest);
  if (typeof value !== "string") return false;
  if (prefix === "image") {
    if (record.imageId !== undefined) return false;
    record.imageId = IMMUTABLE_IMAGE_ID.test(value) ? value : null;
  } else if (prefix === "name") {
    if (record.name !== null) return false;
    record.name = validateDockerName(value.replace(/^\//u, ""));
  } else record.networks.add(validateDockerName(value));
  return true;
}

// Keep complete records before the byte limit. A cut line cannot finish a
// record, even if its prefix happens to spell "end".
export function parseInstanceProbe(output) {
  if (typeof output !== "string") return [];
  if (output.length > MAX_PROBE_BYTES || Buffer.byteLength(output) > MAX_PROBE_BYTES) {
    const bytes = Buffer.from(output.slice(0, MAX_PROBE_BYTES)).subarray(0, MAX_PROBE_BYTES);
    output = bytes.toString("utf8", 0, bytes.lastIndexOf(10) + 1);
  }
  const records = [];
  let record = null;
  for (const line of output.split("\n")) {
    if (line === "") continue;
    const space = line.indexOf(" ");
    const prefix = space < 0 ? line : line.slice(0, space);
    const rest = space < 0 ? "" : line.slice(space + 1);
    if (prefix === "c") {
      record = {
        id: FULL_CONTAINER_ID.test(rest) ? rest : null, name: null, running: null,
        networks: new Set(), commands: new Set(), env: new Map(), unreadable: new Set(), files: new Set(), present: new Set(),
        complete: false, unknown: !FULL_CONTAINER_ID.test(rest),
      };
      records.push(record);
    } else if (record === null || record.complete) {
      if (record !== null) record.unknown = true;
    } else if (line === "end") {
      record.complete = true;
    } else {
      let understood = false;
      try { understood = readProbeLine(record, prefix, rest); } catch { /* unknown below */ }
      if (!understood) record.unknown = true;
    }
  }
  const seen = new Map();
  for (const item of records) {
    if (!item.complete || !item.name || item.running === null || item.imageId === undefined) item.unknown = true;
    const previous = seen.get(item.name);
    if (previous) {
      previous.unknown = true;
      item.unknown = true;
    } else seen.set(item.name, item);
    item.networks = [...item.networks];
  }
  return records;
}

// `"sha256:…"|"2.50.9"` per image. Only a full version from the image's own
// label counts; a container label can override it and tags can move. A label
// longer than any real version is ignored, so it cannot stretch a row or message.
export function parseImageVersions(output) {
  const versions = new Map();
  for (const line of typeof output === "string" ? output.split("\n") : []) {
    const parts = line.trim().split("|");
    if (parts.length !== 2) continue;
    try {
      const [id, version] = parts.map((part) => JSON.parse(part));
      if (IMMUTABLE_IMAGE_ID.test(id) && typeof version === "string" && version.length <= MAX_VERSION_LENGTH && SEMVER.test(version)) versions.set(id, version);
    } catch { /* this image has no version */ }
  }
  return versions;
}

function semver(version) {
  const match = typeof version === "string" ? SEMVER.exec(version) : null;
  return match && { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease: match[4] !== undefined };
}

// A prerelease sorts just below its release, so 2.50.0-rc.1 is not yet 2.50.
function atLeast(version, [major, minor, patch]) {
  const order = version.major - major || version.minor - minor || version.patch - patch;
  return order > 0 || (order === 0 && !version.prerelease);
}

const UNKNOWN_CAPABILITIES = Object.freeze({
  customEndpointCredential: "unknown", customEndpointChatModel: "unknown", agentReroute: "unknown", ssrfSetting: "unknown",
});

export function n8nRelease(version) {
  const parsed = semver(version);
  const line = !parsed ? "unknown"
    : parsed.major === 1 ? "1"
      : parsed.major === 2 ? (atLeast(parsed, [2, 50, 0]) ? "2.50" : "2-legacy")
        : parsed.major === 3 ? (atLeast(parsed, [3, 4, 0]) ? "3" : "3-early") : "unknown";
  const base = { version: parsed ? version : null, line, source: "image-label", prerelease: parsed ? parsed.prerelease : null };
  if (line === "unknown") return { ...base, capabilities: { ...UNKNOWN_CAPABILITIES } };
  const two = parsed.major === 2;
  const three = parsed.major === 3;
  return { ...base, capabilities: {
    customEndpointCredential: two ? atLeast(parsed, [2, 47, 0]) : three && atLeast(parsed, [3, 1, 0]),
    customEndpointChatModel: two ? atLeast(parsed, [2, 50, 0]) : three && atLeast(parsed, [3, 4, 0]),
    agentReroute: three || atLeast(parsed, [2, 50, 0]) ? "yes" : atLeast(parsed, [2, 43, 0]) ? "possible" : "no",
    ssrfSetting: atLeast(parsed, [2, 12, 0]),
  } };
}

// Relmio's recorded tests cover n8n 2.36.8, 2.40.7, 2.42.5, 2.46.4, 2.50.9, 2.50.17, 3.5.6, 3.6.8, 3.7.4 and 3.7.5
// (test/integration/n8n-nodes/README.md, docs/roadmap.md and docs/claude-subscription.md).
export const TESTED_N8N = "2.36 to 2.50 and 3.5 to 3.7";
function testedVersion(version) {
  const parsed = semver(version);
  return Boolean(parsed) && !parsed.prerelease &&
    [[[2, 36, 0], [2, 51, 0]], [[3, 5, 0], [3, 8, 0]]].some(([from, below]) => atLeast(parsed, from) && !atLeast(parsed, below));
}

const fromFile = (record, key) => record.files.has(`${key}_FILE`) || record.files.has("N8N_CONFIG_FILES") || record.unreadable.has(key);
const flag = (value) => (/^true$/iu.test(value.trim()) ? true : /^false$/iu.test(value.trim()) ? false : null);

// Same meaning as before the probe existed: only the two module settings files
// make the answer unknown, and only the image's own version sets a default.
function instanceAiStatus(record, version) {
  if (record.files.has("N8N_ENABLED_MODULES_FILE") || record.files.has("N8N_DISABLED_MODULES_FILE") ||
      record.unreadable.has("N8N_ENABLED_MODULES") || record.unreadable.has("N8N_DISABLED_MODULES") ||
      record.imageId === null) return "unknown";
  const lists = (key) => record.env.get(key)?.split(",").some((entry) => entry.trim() === "instance-ai");
  if (lists("N8N_DISABLED_MODULES")) return "disabled";
  if (lists("N8N_ENABLED_MODULES")) return "enabled";
  const parsed = semver(version);
  if (parsed && atLeast(parsed, [2, 35, 0])) return "enabled";
  return record.env.has("N8N_ENABLED_MODULES") ? "configured" : "missing";
}

function moduleList(record, key) {
  if (fromFile(record, key)) return null;
  const entries = (record.env.get(key) ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  return entries.length <= 32 && entries.every((entry) => MODULE_NAME.test(entry)) ? entries : null;
}

function moduleStates(record, version) {
  const parsed = semver(version);
  const enabled = moduleList(record, "N8N_ENABLED_MODULES");
  const disabled = moduleList(record, "N8N_DISABLED_MODULES");
  const defaults = {
    "instance-ai": parsed ? (atLeast(parsed, [2, 35, 0]) ? "on" : "off") : "unknown",
    agents: "unknown",
    mcp: "unknown",
    "chat-hub": !parsed ? "unknown" : parsed.major >= 3 ? "off" : parsed.major === 2 ? "on" : "unknown",
  };
  return Object.fromEntries(Object.entries(defaults).map(([name, fallback]) => [name,
    enabled === null || disabled === null ? "unknown"
      : disabled.includes(name) ? "off" : enabled.includes(name) ? "on" : fallback]));
}

function executionMode(record) {
  if (fromFile(record, "EXECUTIONS_MODE")) return "unknown";
  if (!record.env.has("EXECUTIONS_MODE")) return "regular";
  const value = record.env.get("EXECUTIONS_MODE").trim().toLowerCase();
  return value === "queue" ? "queue" : value === "regular" ? "regular" : "unknown";
}

function protectionOf(record) {
  if (fromFile(record, "N8N_SSRF_PROTECTION_ENABLED")) return "unknown";
  if (!record.env.has("N8N_SSRF_PROTECTION_ENABLED")) return "off";
  const value = flag(record.env.get("N8N_SSRF_PROTECTION_ENABLED"));
  return value === true ? "on" : value === false ? "off" : "unknown";
}

// The allow list is reduced to a count, a wildcard flag and per-companion
// answers. The raw list is never returned.
function allowListOf(record) {
  if (fromFile(record, "N8N_SSRF_ALLOWED_HOSTNAMES")) return null;
  const entries = (record.env.get("N8N_SSRF_ALLOWED_HOSTNAMES") ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  if (entries.length > 64 || entries.some((entry) => entry.length > 253 || !HOSTNAME_ENTRY.test(entry))) return null;
  const normalized = [...new Set(entries.map((entry) => entry.toLowerCase()))].sort();
  return { entries: new Set(normalized), count: normalized.length, wildcard: normalized.some((entry) => entry.startsWith("*.")), key: normalized.join(",") };
}

function unverifiedPackages(record) {
  if (fromFile(record, "N8N_UNVERIFIED_PACKAGES_ENABLED")) return "unknown";
  if (!record.env.has("N8N_UNVERIFIED_PACKAGES_ENABLED")) return "default";
  return flag(record.env.get("N8N_UNVERIFIED_PACKAGES_ENABLED")) ?? "unknown";
}

function noUsableNetwork(networks, support, containerName) {
  const reasons = new Set(networks.map((network) => support[network]?.reason));
  const only = networks.length > 0 && reasons.size === 1 ? [...reasons][0] : null;
  if (only === "default-bridge") {
    return finding("n8n_network_default_bridge", {
      next: { command: `docker network create relmio-n8n && docker network connect relmio-n8n ${containerName}` },
    });
  }
  if (only === "host") return finding("n8n_network_host");
  if (only === "internal") return finding("n8n_network_internal_only", { flows: MODEL_FLOWS });
  if (only === "swarm-only") return finding("n8n_network_swarm_only");
  return finding("n8n_no_usable_network");
}

const list = (names) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// Instance facts for the selected n8n and the containers that share its
// deployment: its Compose project, or with no project, other n8n workers.
// `support` and `overlays` describe the selected container's networks.
export function summarizeInstance({
  selected, peers = [], discovered = new Map(), support = {}, overlays = new Set(), version = null, inventoryIncomplete = false,
}) {
  const hint = (record) => discovered.get(record.name)?.roleHint;
  const role = (record) => (record.unknown ? "unknown"
    : record.commands.has("worker") ? "worker" : record.commands.has("webhook") ? "webhook"
      : record.commands.has("start") || !["worker", "webhook"].includes(hint(record)) ? "main" : "unknown");
  const own = discovered.get(selected.name);
  // Peers include a slot for each discovered name, even beyond the inspect cap.
  const live = peers.filter(peer => {
    if (peer?.running !== true || peer.unknown) return false;
    const expected = discovered.get(peer.name);
    return !expected || (CONTAINER_ID.test(expected.id) && peer.id.startsWith(expected.id));
  });
  const incomplete = inventoryIncomplete || live.length !== peers.length || live.some(peer => role(peer) === "unknown");
  const members = live.filter(peer => own?.composeProject || role(peer) !== "main");
  const workers = members.filter((peer) => role(peer) === "worker");
  const considered = [selected, ...members];
  const selectedRole = role(selected);

  const networks = selected.networks;
  const usable = networks.filter(network => support[network]?.supported === true);
  const unverified = networks.filter(network => support[network]?.supported === null);
  const observed = workers.length ? networks.filter(network => workers.every(worker => worker.networks.includes(network))) : [];
  const shared = observed.filter(network => support[network]?.supported === true);
  const pool = shared.length ? shared : usable.length ? usable : unverified.length ? unverified : networks;
  const recommended = pool.includes("proxy") ? "proxy" : pool[0] ?? null;
  const offRecommendedNetwork = recommended === null ? []
    : workers.filter((worker) => !worker.networks.includes(recommended)).map((worker) => worker.name);

  const modes = considered.map(executionMode);
  const mode = modes.includes("queue") ? "queue" : modes.includes("unknown") ? "unknown" : "regular";
  const release = n8nRelease(version);
  const protections = release.capabilities.ssrfSetting === false ? [] : considered.map(protectionOf);
  const protection = protections.includes("on") ? "on"
    : incomplete || protections.includes("unknown") ? "unknown" : "off";
  const lists = incomplete ? null : considered.map(allowListOf);
  const allowList = lists?.every(item => item !== null && item.key === lists[0].key) ? lists[0] : null;
  const ipRangesSet = considered.some((record) => record.present.has("N8N_SSRF_ALLOWED_IP_RANGES"));
  const modules = moduleStates(selected, version);

  const probe = {
    schema: PROBE_SCHEMA,
    n8n: release,
    topology: {
      mode, selectedRole,
      workers: { found: workers.length, offRecommendedNetwork },
      sharedNetworks: incomplete ? [] : observed,
    },
    ssrf: {
      protection,
      allowedHostnameCount: allowList?.count ?? null,
      wildcard: allowList?.wildcard ?? null,
      ipRangesSet: incomplete && !ipRangesSet ? null : ipRangesSet,
      relmioHostsAllowed: allowList && Object.fromEntries(Object.values(RELMIO_HOSTNAMES).map((name) => [name, allowList.entries.has(name)])),
    },
    modules,
    communityPackages: { unverifiedAllowed: unverifiedPackages(selected) },
    deployment: {
      manager: own?.manager ?? (own?.composeProject ? "compose" : "run"),
      sandboxPresent: own?.n8nSandboxPresent ?? null,
    },
  };

  const findings = [];
  if (usable.length === 0) {
    findings.push(unverified.length ? finding("n8n_network_unverified") : noUsableNetwork(networks, support, selected.name));
  }
  if (workers.length > 0 && usable.length > 0) {
    const missing = usable.filter((network) => !shared.includes(network));
    if (shared.length === 0) {
      findings.push(finding("n8n_queue_worker_off_network", {
        text: bounded("n8n_queue_worker_off_network", `Some n8n workers are not on ${recommended}, so workflows that run on them may not reach Relmio.`),
      }));
    } else if (missing.length > 0) {
      findings.push(finding("n8n_queue_worker_off_network", {
        text: bounded("n8n_queue_worker_off_network", `Some n8n workers are not on ${list(missing)}, so Relmio picked ${recommended}, which the workers it checked share.`),
        next: { kind: "auto", text: "You can still choose another network." },
      }));
    }
  }
  if (selectedRole === "worker" || (selectedRole === "unknown" && own?.roleHint === "worker")) {
    findings.push(finding("n8n_selected_is_worker"));
  }
  if (incomplete || selectedRole === "unknown") findings.push(finding("n8n_queue_unverified"));
  else if (mode === "queue" && workers.length === 0 && selectedRole !== "worker") findings.push(finding("n8n_queue_workers_elsewhere"));
  if (protection === "unknown" || (protection === "on" && (allowList === null || allowList.wildcard || ipRangesSet))) {
    findings.push(finding("n8n_ssrf_unverified", { flows: MODEL_FLOWS }));
  } else if (protection === "on") {
    for (const [flow, name] of Object.entries(RELMIO_HOSTNAMES)) {
      if (allowList.entries.has(name)) continue;
      findings.push(finding("n8n_ssrf_blocks_relmio", {
        flows: [flow],
        text: `This n8n blocks private addresses and ${name} is not on its allow list.`,
        next: { command: `N8N_SSRF_ALLOWED_HOSTNAMES=${name}` },
      }));
    }
  }
  if (recommended !== null && overlays.has(recommended) && support[recommended]?.supported === true) {
    findings.push(finding("n8n_network_shared_overlay"));
  }
  if (modules.agents === "off") findings.push(finding("n8n_agents_module_off", { flows: ["assistant"] }));
  if (["yes", "possible"].includes(release.capabilities.agentReroute)) findings.push(finding("n8n_agent_reroute", { flows: ["chatgpt"] }));
  if (release.version === null) findings.push(finding("n8n_version_unknown"));
  else if (!testedVersion(release.version)) {
    findings.push(finding("n8n_version_untested", { text: `Relmio is tested with n8n ${TESTED_N8N}. This n8n reports ${release.version}.` }));
  }
  if (networks.length > 1 && recommended !== null && support[recommended]?.supported === true &&
      !findings.some((item) => item.code === "n8n_queue_worker_off_network")) {
    findings.push(finding("n8n_network_auto_selected", {
      text: bounded("n8n_network_auto_selected", `Relmio suggested ${recommended} from the networks Docker lists for this n8n. Internet access was not tested.`),
    }));
  }
  return { recommended, instanceAi: { status: instanceAiStatus(selected, version) }, probe, findings };
}
