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
    "Run relmio open and follow the replacement steps for this connection under Connections."],
  n8n_update_available: ["warn", "{label} uses an older n8n image.",
    "Back up your data and encryption key before replacing the stack. Relmio cannot upgrade it in place."],
  model_runtime_outdated: ["warn", "{label} uses an older Ollama release with a known security issue.",
    "After any download finishes, remove the model and set it up again. Removal deletes the cache."],
  model_download_unavailable: ["warn", "The original Qwen3.5 download for {label} is no longer available.",
    "Use the current model in a fresh setup. Removing the old model deletes its cache."],
  model_missing: ["warn", "{label} has no model ready to use.", "Run relmio open and check the download under Connections."],
  model_failed: ["warn", "The download or inference check for {label} failed.", "Run relmio open and check the model under Connections."],
  model_downloading: ["warn", "{label} is still downloading.", "Wait for the download to finish, then run relmio doctor again."],
  published_port_unexpected: ["fail", "{label} publishes a port on this computer that Relmio never opens for it.", publicationAdvice],
  published_ports_unchecked: ["warn", "Relmio could not check all published ports.",
    "Run relmio doctor again. If this repeats, check that Docker works."],
  install_older_version: ["warn", "{label} was set up by Relmio {installedVersion}, an older version.",
    "Check Connections for a security warning before deciding whether to replace it."],
  install_newer_version: ["warn", "{label} was set up by Relmio {installedVersion}, a newer version.",
    "Manage it with that Relmio version or a newer one."],
});
const WARNING_STATES = new Set(["stopped", "partial", "staged", "legacy", "unavailable"]);
const VERSION = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?:-([0-9A-Za-z.-]{1,40}))?$/u;
const TARGET = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9 ()-]{0,63}$/u;
const LOOPBACK = new Set(["127.0.0.1", "[::1]", "::1"]);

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

// Lines of `<target>|<docker ps Ports column>`. Returns the targets that publish a port they
// must not; throws on anything it cannot read, so a caller reports the check as not done.
export function unexpectedPublications(output) {
  if (typeof output !== "string") throw new TypeError("Docker publication output is invalid.");
  const unexpected = new Set();
  for (const line of output.split("\n").map((entry) => entry.trim()).filter(Boolean)) {
    const separator = line.indexOf("|");
    if (separator < 0) throw new TypeError("Docker publication output is invalid.");
    const target = line.slice(0, separator);
    const ports = line.slice(separator + 1).trim();
    const allowed = target ? allowedPublication(target) : null;
    if (!target || !TARGET.test(target) || !allowed || !ports) continue;
    for (const entry of ports.split(",").map((value) => value.trim())) {
      if (!entry.includes("->")) continue;
      const host = entry.slice(0, entry.indexOf("->"));
      const address = host.slice(0, host.lastIndexOf(":"));
      if (!/^\d+(?:-\d+)?$/u.test(host.slice(host.lastIndexOf(":") + 1)) ||
          !/^(?:[\d.]+|\[[0-9a-f:]*\]|[0-9a-f:]*)$/iu.test(address)) {
        throw new TypeError("Docker publication output is invalid.");
      }
      if (allowed === "none" || !LOOPBACK.has(address)) unexpected.add(target);
    }
  }
  return [...unexpected];
}

// The Relmio version an installed Compose file records, or null.
export function installedRelmioVersion(compose) {
  const version = typeof compose === "string"
    ? /^ +RELMIO_(?:PACKAGE|GATEWAY)_VERSION: "?([^"\s]+)"?$/mu.exec(compose)?.[1]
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
  if (a[4] === b[4]) return 0;
  if (a[4] === undefined) return 1;
  if (b[4] === undefined) return -1;
  // ponytail: plain text order of pre-release tags, so rc.10 sorts before rc.9.
  return a[4] < b[4] ? -1 : 1;
}

export function buildDoctorReport({
  relmioVersion, nodeVersion, nodePatched, dockerAvailable, services, publications, publicationsUnchecked, installedVersions = {},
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
    const next = typeof advice === "function" ? advice(details.target)
      : exposed.has(details.target) ? "Secure the published port first." : advice;
    findings.push({ code, level, ...details, message: text, next });
  };

  add(nodePatched === true ? "node_runtime_ok" : "node_runtime_unpatched", {
    version: /^v?\d+\.\d+\.\d+$/u.test(nodeVersion ?? "") ? nodeVersion.replace(/^v/u, "") : "unknown",
  });
  add(dockerAvailable === true ? "docker_ok" : "docker_unavailable");
  const installed = services.filter(({ target, state }) => TARGET.test(target ?? "") && state !== "absent");
  if (installed.length === 0 && exposed.size === 0) add("connections_none");
  for (const { target, state, snapshot } of installed) {
    const details = { target, label: labelOf(target) };
    const before = findings.length;
    if (state !== "healthy") add(`connection_${WARNING_STATES.has(state) ? state : "unavailable"}`, details);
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
    if (!TARGET.test(target) || !VERSION.test(installedVersion ?? "")) continue;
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
