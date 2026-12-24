// Findings for `relmio doctor`. Pure: the service passes in what it read. A report holds fixed
// codes and texts plus validated names and version numbers, never file contents, Docker output,
// keys or sign-in links.
import { copySecurityRebuild } from "./local-endpoints.js";
import { PROVIDER_TARGET_BINDINGS } from "./provider-lifecycle.js";

export const DOCTOR_SCHEMA = 1;

// code: [level, message, next step]. Only known connection facts select the advice.
const FINDINGS = Object.freeze({
  node_runtime_ok: ["ok", "Node.js {version} meets Relmio's security requirements.", "No action needed."],
  node_runtime_unpatched: ["warn", "Node.js {version} is not a patched Node.js 24 or 26 release.",
    "Update to Node.js 24 (24.24.0 or newer) or Node.js 26 (26.15.1 or newer)."],
  docker_ok: ["ok", "Docker and Docker Compose answer.", "No action needed."],
  docker_unavailable: ["warn", "Docker or Docker Compose did not answer, so Relmio could not check its containers.",
    "Start Docker Desktop or Docker Engine, wait until docker info works, then run relmio doctor again."],
  connections_none: ["ok", "No Relmio connection is set up on this computer.", "Run relmio local to set one up."],
  connection_healthy: ["ok", "{label} is running.", "No action needed."],
  connection_stopped: ["warn", "{label} is stopped.", "Run relmio open and check it under Connections."],
  connection_partial: ["warn", "{label} is not fully set up or not healthy.", "Run relmio open and check it under Connections."],
  connection_staged: ["warn", "{label} has a setup that did not finish.", "Run relmio open and resume it under Connections."],
  connection_legacy: ["warn", "{label} uses an older setup that needs a fresh sign-in.",
    "Run relmio open and review its migration under Connections."],
  connection_unavailable: ["warn", "Relmio could not check {label}.",
    "Make sure Docker is running, then run relmio open and check Connections."],
  security_rebuild_required: ["warn", "{label} needs security fixes for {securityRebuild}.",
    target => CHATGPT_TARGETS.has(target)
      ? "Run relmio open and update this connection under Connections. Its sign-in and key stay the same."
      : "Run relmio open and follow the replacement steps for this connection under Connections."],
  n8n_update_available: ["warn", "{label} uses an older n8n image.",
    "Under Connections, choose Update n8n. Relmio keeps your current data as a backup."],
  n8n_update_running: ["warn", "{label} is being updated.", "Wait for the update to finish, then run relmio doctor again."],
  n8n_update_interrupted: ["warn", "An update of {label} did not finish.",
    "Run relmio open and choose Recover update. Keep the Docker data volumes until that is done."],
  model_runtime_outdated: ["warn", "{label} uses an older Ollama release with a known security issue.",
    "After any download finishes, remove the model and set it up again. Removal deletes the cache."],
  model_download_unavailable: ["warn", "The original Qwen3.5 download for {label} is no longer available.",
    "Use the current model in a fresh setup. Removing the old model deletes its cache."],
  model_missing: ["warn", "{label} has no model ready to use.", "Run relmio open and check the download under Connections."],
  model_failed: ["warn", "The download or inference check for {label} failed.", "Run relmio open and check the model under Connections."],
  model_downloading: ["warn", "{label} is still downloading.", "Wait for the download to finish, then run relmio doctor again."],
  loopback_exposure: ["warn", "Other computers on your local network may reach {label} even on 127.0.0.1.",
    "Update Docker Engine to 28.0 or later before relying on loopback privacy."],
  loopback_exposure_unknown: ["warn", "Relmio could not confirm that Docker keeps {label} private on 127.0.0.1.",
    "Check the Docker engine. On Linux, update Docker Engine to 28.0 or later."],
  published_port_unexpected: ["fail", "{label} publishes a port on this computer that Relmio never opens for it.", publicationAdvice],
  published_ports_unchecked: ["warn", "Relmio could not check all published ports.",
    "Check Docker and any unfinished setup under Connections, then run relmio doctor again."],
  install_version_unknown: ["warn", "The Relmio version that set up {label} is unknown.",
    "Check the installation under Connections. Do not edit its managed files."],
  install_older_version: ["warn", "{label} was set up by Relmio {installedVersion}, an older version.",
    "Check Connections for a security warning before deciding whether to replace it."],
  install_newer_version: ["warn", "{label} was set up by Relmio {installedVersion}, a newer version.",
    "Manage it with that Relmio version or a newer one."],
});
const CHATGPT_TARGETS = new Set(["codex-chatgpt", "codex-chat", "n8n-openai-oauth"]);
const WARNING_STATES = new Set(["stopped", "partial", "staged", "legacy", "unavailable"]);
const UNFINISHED_UPDATES = new Map([["running", "n8n_update_running"], ["recovery-required", "n8n_update_interrupted"]]);
// Compose files are untrusted. Only release numbers and numbered Relmio preview channels may be displayed.
const VERSION = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-(experimental|rc)\.(0|[1-9]\d{0,8}))?$/u;
const TARGET = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9 ()-]{0,63}$/u;
const MAPPING = /^(?:[\d.]+|\[[0-9a-f:]*\]|[0-9a-f:]*):\d+(?:-\d+)?->\d+(?:-\d+)?\/(?:tcp|udp|sctp)$/iu;

// Where a container with this ownership label may publish: nowhere, or only on loopback.
function allowedPublication(target) {
  if (target === "local-n8n-stack") return "loopback";
  if (target === "local-n8n-assistant") return PROVIDER_TARGET_BINDINGS["n8n-ai-assistant"].publish;
  return Object.hasOwn(PROVIDER_TARGET_BINDINGS, target) ? PROVIDER_TARGET_BINDINGS[target].publish : null;
}

function publicationAdvice(target) {
  const first = "Block access to the port now. Match the Docker project and labels to the installation before making changes.";
  if (target === "local-n8n-stack") return `${first} Only 127.0.0.1 is expected. Protect your data and encryption key before any recovery.`;
  if (allowedPublication(target) === "loopback") return `${first} Have the Docker owner restore this endpoint's 127.0.0.1 binding.`;
  if (target === "n8n-local-model") return `${first} Ask the Docker owner to close the model's host port. Relmio blocks removal while it is published.`;
  return `${first} Have the Docker owner close the companion's host port. Leave n8n unchanged.`;
}

// Lines of `<target>|<Compose service>|<docker ps Ports column>`. Only a verified
// marker can authorize a host binding. An image's exposed-only ports have no arrow.
export function inspectPublications(output, plans = new Map()) {
  if (typeof output !== "string") throw new TypeError("Docker publication output is invalid.");
  const unexpected = new Set();
  const loopback = new Set();
  const seen = new Set();
  let unchecked = false;
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    const [target, service, ports, extra] = line.trim().split("|");
    if (ports === undefined || extra !== undefined) throw new TypeError("Docker publication output is invalid.");
    const allowed = allowedPublication(target);
    if (!allowed || !ports) continue;
    const plan = plans.get(target);
    for (const value of ports.split(",")) {
      const entry = value.trim();
      if (!entry.includes("->")) continue;
      if (!MAPPING.test(entry)) throw new TypeError("Docker publication output is invalid.");
      const local = allowed === "loopback" && entry.startsWith("127.0.0.1:");
      if (local) loopback.add(target);
      const key = `${target}|${service}`;
      const binding = local && /^127\.0\.0\.1:([1-9]\d{0,4})->([1-9]\d{0,4})\/tcp$/u.exec(entry);
      if (!binding || Number(binding[1]) > 65535 || seen.has(key)) {
        unexpected.add(target);
        continue;
      }
      seen.add(key);
      // An interrupted install can start Compose before its marker is ready.
      // Without that marker we can reject forbidden bindings, but cannot verify the host port.
      const stack = target === "local-n8n-stack";
      const inspector = stack && service === "ngrok";
      if (!plan) {
        const targetPort = stack ? (inspector ? 4040 : 5678) : PROVIDER_TARGET_BINDINGS[target].address.port;
        if (Number(binding[2]) !== targetPort || (stack && !inspector && service !== "n8n")) unexpected.add(target);
        else unchecked = true;
        continue;
      }
      const expected = inspector
        ? plan.legacyInspector && Number(binding[2]) === 4040
        : service === plan.service && Number(binding[1]) === plan.hostPort && Number(binding[2]) === plan.targetPort;
      if (!expected) unexpected.add(target);
    }
  }
  return { unexpected: [...unexpected], loopback: [...loopback], unchecked };
}

// The Relmio version an installed Compose file records, or null.
export function installedRelmioVersion(compose) {
  const version = typeof compose === "string"
    ? /^ +RELMIO_(?:PACKAGE|GATEWAY)_VERSION: ("?)([^"\s]+)\1$/mu.exec(compose)?.[2]
    : undefined;
  return version && VERSION.test(version) ? version : null;
}

// Negative when `left` is older. A pre-release comes before its release.
function compareVersions(left, right) {
  const [a, b] = [VERSION.exec(left), VERSION.exec(right)];
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(a[index]) - Number(b[index]);
    if (difference !== 0) return difference;
  }
  if (a[4] === b[4]) return Number(a[5] ?? 0) - Number(b[5] ?? 0);
  if (a[4] === undefined) return 1;
  if (b[4] === undefined) return -1;
  return a[4] < b[4] ? -1 : 1;
}

export function buildDoctorReport({
  relmioVersion, nodeVersion, nodePatched, dockerAvailable, loopbackExposure,
  services, publications, loopbackPublications, publicationsUnchecked, installedVersions = {},
}) {
  if (!VERSION.test(relmioVersion ?? "")) throw new TypeError("The Relmio version is invalid.");
  const labels = new Map();
  for (const { target, label } of services) {
    if (TARGET.test(target ?? "") && LABEL.test(label ?? "")) labels.set(target, label);
  }
  const labelOf = (target) => labels.get(target) ?? PROVIDER_TARGET_BINDINGS[target]?.label ?? target;
  const findings = [];
  const exposed = new Set(dockerAvailable === true ? publications : []);
  const add = (code, details = {}) => {
    const [level, message, advice] = FINDINGS[code];
    const text = message.replace(/\{(\w+)\}/gu, (_, name) => name === "securityRebuild"
      ? details.securityRebuild.map(reason => reason === "node-base" ? "Node.js" : "ws").join(" and ")
      : details[name]);
    const next = exposed.has(details.target) && code !== "published_port_unexpected" ? "Secure the published port first."
      : typeof advice === "function" ? advice(details.target) : advice;
    findings.push({ code, level, ...details, message: text, next });
  };

  add(nodePatched === true ? "node_runtime_ok" : "node_runtime_unpatched", {
    version: /^v?\d+\.\d+\.\d+$/u.test(nodeVersion ?? "") ? nodeVersion.replace(/^v/u, "") : "unknown",
  });
  add(dockerAvailable === true ? "docker_ok" : "docker_unavailable");
  const installed = services.filter(({ target, state }) => TARGET.test(target ?? "") && state !== "absent");
  if (installed.length === 0 && exposed.size === 0 && !loopbackPublications?.length) add("connections_none");
  for (const { target, state, snapshot, update } of installed) {
    const details = { target, label: labelOf(target) };
    const before = findings.length;
    if (UNFINISHED_UPDATES.has(update)) add(UNFINISHED_UPDATES.get(update), details);
    else if (state !== "healthy") add(`connection_${WARNING_STATES.has(state) ? state : "unavailable"}`, details);
    if (dockerAvailable === true && loopbackPublications?.includes(target)) {
      if (loopbackExposure === true) add("loopback_exposure", details);
      if (loopbackExposure === null) add("loopback_exposure_unknown", details);
    }
    if (snapshot?.securityRebuild) {
      add("security_rebuild_required", { ...details, ...copySecurityRebuild(snapshot.securityRebuild) });
    }
    if (target === "local-n8n-stack" && snapshot?.n8nUpdateAvailable === true) add("n8n_update_available", details);
    if (target === "n8n-local-model") {
      if (snapshot?.runtimeWarning) add("model_runtime_outdated", details);
      if (snapshot?.downloadUnavailable === true) add("model_download_unavailable", details);
      const modelState = snapshot?.model?.state;
      if (["missing", "failed", "downloading"].includes(modelState)) add(`model_${modelState}`, details);
    }
    if (findings.length === before && !exposed.has(target)) add("connection_healthy", details);
  }
  for (const target of exposed) add("published_port_unexpected", { target, label: labelOf(target) });
  if (dockerAvailable === true && publicationsUnchecked) add("published_ports_unchecked");
  for (const [target, installedVersion] of Object.entries(installedVersions)) {
    if (!TARGET.test(target)) continue;
    if (typeof installedVersion !== "string" || !VERSION.test(installedVersion)) {
      add("install_version_unknown", { target, label: labelOf(target) });
      continue;
    }
    const order = compareVersions(installedVersion, relmioVersion);
    if (order !== 0) {
      add(order < 0 ? "install_older_version" : "install_newer_version", { target, label: labelOf(target), installedVersion });
    }
  }
  return { schema: DOCTOR_SCHEMA, relmioVersion, findings };
}

export function formatDoctorReport({ relmioVersion, findings }) {
  const lines = [`Relmio doctor for Relmio ${relmioVersion}. It only reads; nothing was changed.`];
  for (const { level, message, next } of findings) {
    lines.push(`${level.toUpperCase().padEnd(5)} ${message}`);
    if (level !== "ok") lines.push(`      Next: ${next}`);
  }
  return lines.join("\n");
}
