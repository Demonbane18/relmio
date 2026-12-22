// Turns facts Relmio already holds (the connection probe and the cached n8n
// discovery) into short rows for the VPS pages. Nothing here contacts the
// server. A pass row repeats what Docker reported and proves nothing about a
// later build; a fail row marks a flow that certainly cannot work.
import { CONNECT_CODES } from "./connect-codes.js";
import { PROXY_KINDS, RELMIO_HOSTNAMES, bounded } from "./n8n-probe.js";

export const VPS_FLOWS = Object.freeze(["chatgpt", "assistant", "supergrok", "claude", "local-model"]);

const ROOT_ONLY_FLOWS = ["chatgpt", "assistant", "supergrok", "claude"];
// Pinned artifacts exist for x86_64 and arm64 only.
const PINNED_CPU_FLOWS = ["supergrok", "claude", "local-model"];
const UNPINNED_CPU_FLOWS = ["chatgpt", "assistant"];
const BUILD_FLOWS = ["chatgpt", "supergrok", "claude", "local-model"];
const BIND_MOUNT_FLOWS = ["chatgpt", "assistant", "claude"];
const OUTBOUND_FLOWS = ["chatgpt", "supergrok", "claude", "local-model"];
// Oldest versions seen in Relmio's tests and live checks. Older ones only warn.
const TESTED_DOCKER_MAJOR = 28;
const TESTED_COMPOSE = [2, 38];
const SMALL_MEMORY_BYTES = 2 * 1024 ** 3;

// A warn or fail row may carry the code of its finding, so the page can show
// that code's next step.
const row = (id, level, text, flows = [], code = null) => ({ id, level, text, flows, ...(code ? { code } : {}) });
const plainImage = image => (typeof image === "string" && /^[\x21-\x7e]{1,80}$/u.test(image) ? ` (${image})` : "");
const PLATFORM_NAMES = new Map([
  ["hostinger-n8n-template", "the Hostinger n8n template"], ["n8n-official-compose", "n8n's own Docker Compose setup"],
  ["digitalocean-1click", "the DigitalOcean n8n 1-Click app"], ["coolify", "Coolify"], ["dokploy", "Dokploy"],
  ["easypanel", "EasyPanel"], ["caprover", "CapRover"], ["portainer", "a Portainer stack"], ["casaos", "CasaOS"],
  ["umbrel", "Umbrel"], ["plain-docker-run", "a container started with docker run"],
  ["compose-other", "a Docker Compose project"], ["swarm-other", "a Docker Swarm service"],
  ["rootless-docker", "rootless Docker"], ["podman", "Podman"], ["kubernetes", "Kubernetes"], ["native-n8n", "n8n outside Docker"],
]);
const SEMVER = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/u;
const numbers = version => version.split(".").map(part => Number.parseInt(part, 10));
const olderThan = (version, [major, minor]) => {
  const [first, second = 0] = numbers(version);
  return first < major || (first === major && second < minor);
};

function loginRow({ username, loginUid, authentication, privilege }) {
  const signedIn = `Signed in as ${username} (UID ${loginUid}) with ${authentication === "agent" ? "the local SSH agent" : "a password"}`;
  return privilege === "root"
    ? row("login", "pass", `${signedIn}.`)
    : row("login", "fail", `${signedIn}; commands run through sudo -n. Only the self-hosted model setup accepts this session.`, ROOT_ONLY_FLOWS);
}

function osRow({ os, kernel }) {
  if (os === null) return row("os", "warn", "Docker did not report the operating system. Relmio is tested on Ubuntu 24.04.");
  const system = kernel === null ? os : `${os}, kernel ${kernel}`;
  return /^Ubuntu 24\.04(?:\.\d+)?(?: LTS)?$/u.test(os)
    ? row("os", "pass", `${system}.`)
    : row("os", "warn", `${system}. Relmio is untested on this system; it is tested on Ubuntu 24.04.`);
}

function cpuRows({ arch }) {
  if (arch === null) return [];
  if (arch === "x86_64" || arch === "amd64") return [row("cpu", "pass", "x86_64 CPU.")];
  if (arch === "aarch64" || arch === "arm64") return [row("cpu", "warn", "arm64 CPU (aarch64). Relmio is untested on arm64 servers.")];
  return [
    row("cpu", "fail", `${arch} CPU. Grok, Claude and the self-hosted model run only on x86_64 or arm64.`, PINNED_CPU_FLOWS),
    row("cpu-untested", "warn", `${arch} CPU. The ChatGPT bridge and the Assistant are untested on it and may not build or start.`, UNPINNED_CPU_FLOWS),
  ];
}

function versionRows({ dockerVersion, composeVersion, buildxVersion }) {
  const rows = [];
  if (dockerVersion !== null) {
    rows.push(numbers(dockerVersion)[0] < TESTED_DOCKER_MAJOR
      ? row("docker", "warn", `Docker Engine ${dockerVersion}. Relmio is untested on Docker Engine older than ${TESTED_DOCKER_MAJOR}.`)
      : row("docker", "pass", `Docker Engine ${dockerVersion}.`));
  }
  if (composeVersion !== null) {
    rows.push(olderThan(composeVersion, TESTED_COMPOSE)
      ? row("compose", "warn", `Docker Compose ${composeVersion}. Relmio is untested on Compose older than ${TESTED_COMPOSE.join(".")}.`)
      : row("compose", "pass", `Docker Compose ${composeVersion}.`));
  }
  if (typeof buildxVersion === "string") rows.push(row("buildx", "pass", `Buildx ${buildxVersion}.`));
  else if (buildxVersion === null) {
    rows.push(row("buildx", "warn", "Docker did not report a usable Buildx plugin. Compose can still build images. If a build fails, check the Buildx installation.", BUILD_FLOWS));
  }
  return rows;
}

function resourceRows({ memoryBytes, cpus }) {
  const parts = [
    ...(cpus === null ? [] : [`${cpus} ${cpus === 1 ? "CPU" : "CPUs"}`]),
    ...(memoryBytes === null ? [] : [`${(memoryBytes / 1024 ** 3).toFixed(1)} GB memory`]),
  ];
  if (parts.length === 0) return [];
  const small = (cpus !== null && cpus < 2) || (memoryBytes !== null && memoryBytes < SMALL_MEMORY_BYTES);
  return [small
    ? row("resources", "warn", `${parts.join(", ")}. This is a small server: image builds and first starts may be slow or fail.`)
    : row("resources", "pass", `${parts.join(", ")}.`)];
}

function securityRows({ security }) {
  if (security === null) return [];
  return [
    row("security", "pass", security.length === 0
      ? "Docker reported no security options."
      : `Docker security options: ${security.slice(0, 6).join(", ")}${security.length > 6 ? ", and more" : ""}.`),
    ...(security.includes("selinux") ? [row("security-selinux", "warn",
      "Docker runs with SELinux. The ChatGPT bridge, the Assistant's web search and Claude each mount a server folder, and SELinux may block that.", BIND_MOUNT_FLOWS)] : []),
    ...(security.includes("userns") ? [row("security-userns", "warn",
      "Docker remaps container users (userns-remap). File owners inside Relmio's containers will not match the server's, so setup may fail.")] : []),
  ];
}

function n8nRows(discovery, containerName) {
  if (!Array.isArray(discovery?.containers)) return [];
  const { containers } = discovery;
  if (containers.length === 0) {
    // A stopped or custom-image n8n explains the empty list better than the general sentence.
    const candidate = Array.isArray(discovery.candidates) ? discovery.candidates[0] : undefined;
    if (candidate?.reason === "not-running") {
      return [row("n8n", "warn", CONNECT_CODES.n8n_not_running.say, [], "n8n_not_running")];
    }
    if (candidate?.reason === "stopped" && typeof candidate.name === "string") {
      return [row("n8n", "warn", bounded("n8n_stopped",
        `The n8n container ${candidate.name}${plainImage(candidate.image)} is stopped. Start it, then check again.`), [], "n8n_stopped")];
    }
    if (candidate?.reason === "derived-image" && typeof candidate.name === "string") {
      return [row("n8n", "warn", bounded("n8n_derived_image",
        `${candidate.name}${plainImage(candidate.image)} looks like n8n but does not use the official n8n image.`), [], "n8n_derived_image")];
    }
    return [row("n8n", "warn", typeof discovery.noneFoundMessage === "string" && discovery.noneFoundMessage.length <= 240
      ? discovery.noneFoundMessage : "No running n8n container was found on this server.")];
  }
  const shown = containers.find(container => container.name === containerName) ??
    (containers.length === 1 ? containers[0] : null);
  if (!shown) return [row("n8n", "pass", `Found ${containers.length} running n8n containers.`)];
  // The image name is Docker's own text: show it only when it is short and plain.
  return [row("n8n", "pass", `Found n8n container ${shown.name}${plainImage(shown.image)}.`)];
}

// Guidance only: the hosting shape and a reverse proxy never refuse anything.
function hostingRows(discovery) {
  const rows = [];
  const platform = discovery?.platform?.id;
  if (PLATFORM_NAMES.has(platform)) rows.push(row("platform", "pass", discovery.platform.signals?.includes("hint")
    ? `Relmio found signs of ${PLATFORM_NAMES.get(platform)} on this server.`
    : `n8n here looks like ${PLATFORM_NAMES.get(platform)}.`));
  const kinds = Array.isArray(discovery?.reverseProxy?.kinds) ? discovery.reverseProxy.kinds.filter(kind => PROXY_KINDS.includes(kind)) : [];
  if (kinds.length > 0) rows.push(row("proxy", "pass", `A reverse proxy runs on this server: ${kinds.join(", ")}.`));
  return rows;
}

const hasFinding = (networks, code) => Array.isArray(networks?.findings) && networks.findings.some(item => item?.code === code);

// Facts the instance probe read from Docker for the selected n8n. Unknown
// facts give no row, or a warning that names what could not be read.
function probeRows(networks, networkName) {
  const probe = networks?.probe;
  if (probe?.schema !== 1) return [];
  const rows = [];
  const version = probe.n8n?.version;
  if (typeof version !== "string" || !SEMVER.test(version)) {
    rows.push(row("n8n-version", "warn", "Relmio could not read this n8n's version.", [], "n8n_version_unknown"));
  } else if (hasFinding(networks, "n8n_version_untested")) {
    rows.push(row("n8n-version", "warn", `n8n reports version ${version}. Relmio is tested with n8n 2.36 to 2.42.`, [], "n8n_version_untested"));
  } else rows.push(row("n8n-version", "pass", `n8n reports version ${version}.`));

  const topology = probe.topology;
  if (topology?.selectedRole === "worker" || hasFinding(networks, "n8n_selected_is_worker")) {
    const { say, next } = CONNECT_CODES.n8n_selected_is_worker;
    rows.push(row("selected-worker", "warn", `${say} ${next.text}`, [], "n8n_selected_is_worker"));
  }
  const found = Number.isSafeInteger(topology?.workers?.found) ? topology.workers.found : 0;
  const shared = Array.isArray(topology?.sharedNetworks) ? topology.sharedNetworks : [];
  if (hasFinding(networks, "n8n_queue_unverified")) {
    rows.push(row("queue", "warn", CONNECT_CODES.n8n_queue_unverified.say, [], "n8n_queue_unverified"));
  } else if (topology?.mode === "queue" && found > 0 && networkName !== null && !shared.includes(networkName)) {
    rows.push(row("queue", "warn", `Some n8n workers are not on ${networkName}, so workflows that run on them may not reach Relmio.`, [], "n8n_queue_worker_off_network"));
  } else if (topology?.mode === "queue" && found > 0) {
    rows.push(row("queue", "pass", `Relmio found ${found} ${found === 1 ? "worker" : "workers"} for this n8n${networkName === null ? "" : " on the selected network"}.`));
  } else if (hasFinding(networks, "n8n_queue_workers_elsewhere")) {
    rows.push(row("queue", "warn", CONNECT_CODES.n8n_queue_workers_elsewhere.say, [], "n8n_queue_workers_elsewhere"));
  }

  const ssrf = probe.ssrf;
  const allowed = ssrf?.relmioHostsAllowed;
  const blocked = allowed && typeof allowed === "object"
    ? Object.entries(RELMIO_HOSTNAMES).filter(([, name]) => allowed[name] === false) : [];
  if (hasFinding(networks, "n8n_ssrf_unverified")) {
    rows.push(row("ssrf", "warn", "This n8n may block private addresses, and Relmio could not read its allow list.", Object.keys(RELMIO_HOSTNAMES), "n8n_ssrf_unverified"));
  } else if (ssrf?.protection === "on" && blocked.length > 0) {
    rows.push(row("ssrf", "warn", `This n8n blocks private addresses, and its allow list lacks ${blocked.map(([, name]) => name).join(", ")}.`,
      blocked.map(([flow]) => flow), "n8n_ssrf_blocks_relmio"));
  } else if (ssrf?.protection === "on") {
    rows.push(row("ssrf", "pass", "This n8n blocks private addresses, and its allow list includes the Relmio hostnames."));
  } else if (ssrf?.protection === "off") rows.push(row("ssrf", "pass", "This n8n does not block private addresses."));

  const modules = probe.modules ?? {};
  const states = [["MCP server", modules.mcp], ["Chat Hub", modules["chat-hub"]]]
    .filter(([, state]) => state === "on" || state === "off").map(([name, state]) => `${name} ${state}`);
  const packages = probe.communityPackages?.unverifiedAllowed;
  if (packages === true || packages === false) states.push(`unverified community packages ${packages ? "allowed" : "blocked"}`);
  if (states.length > 0) rows.push(row("modules", "pass", `n8n settings: ${states.join(", ")}.`));
  if (modules.agents === "off") {
    rows.push(row("agents", "warn", "The agents module is turned off. The n8n Assistant needs it.", ["assistant"], "n8n_agents_module_off"));
  }
  return rows;
}

function networkRows(networks, networkName) {
  if (networkName === null || !Array.isArray(networks?.networks) || !networks.networks.includes(networkName)) return [];
  const support = networks.support?.[networkName];
  if (support?.supported === null) return [row("network", "warn", support.message, [], "n8n_network_unverified")];
  if (support?.supported === false && typeof support.message === "string") {
    return support.reason === "internal"
      ? [
        row("network", "fail", support.message, OUTBOUND_FLOWS),
        row("network-search", "warn", "Docker marks this network as internal. The Assistant's optional web search needs a network with outbound access.", ["assistant"]),
      ]
      : [row("network", "fail", support.message)];
  }
  const count = networks.networks.length;
  return [row("network", "pass", count > 1
    ? `n8n is on ${count} Docker networks; ${networkName} is selected.`
    : `Network ${networkName} is selected.`)];
}

export function buildVpsHostReport({ identity, host = null, discovery = null, networks, containerName = null, networkName = null }) {
  return {
    host,
    rows: [
      loginRow(identity),
      ...(host === null ? [] : [osRow(host), ...cpuRows(host), ...versionRows(host), ...resourceRows(host), ...securityRows(host)]),
      ...n8nRows(discovery, containerName),
      ...hostingRows(discovery),
      ...networkRows(networks, networkName),
      ...probeRows(networks, networkName),
    ],
  };
}
