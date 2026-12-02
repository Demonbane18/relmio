import { validateDockerName } from "../domain/validation.js";
import { describeVpsNetworkSupport } from "../domain/vps-network.js";

const DOCKER_VERSION_COMMAND =
  "docker version --format '{{.Server.Version}}'";
const COMPOSE_VERSION_COMMAND = "docker compose version --short";
const RUNNING_CONTAINERS_COMMAND =
  "docker ps --filter status=running --format '{{json .}}'";
// Static and read-only. Docker prints each container's two Compose labels by
// name, so nothing is parsed out of its comma-joined label column.
const COMPOSE_LABELS_COMMAND =
  "docker ps --all --format '{{.ID}}|{{.Label \"com.docker.compose.project\"}}|{{.Label \"com.docker.compose.service\"}}'";
// The service name in n8n's own Compose file for its sandbox stack.
const N8N_SANDBOX_SERVICE = "sandbox-api";
const DEFAULT_BRIDGE_OPTION = "com.docker.network.bridge.default_bridge";
const CONTAINER_ID = /^[a-f0-9]{12,64}$/u;
const IMAGE_ID = /^(?:sha256:)?[a-f0-9]{12,64}$/u;
const IMMUTABLE_IMAGE_ID = /^sha256:[a-f0-9]{64}$/u;
const IMAGE_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,254}$/u;
const COMPOSE_PROJECT = /^[a-z0-9][a-z0-9_-]{0,127}$/u;
const NONE_FOUND_MESSAGE =
  "No running container from the official n8n image (n8nio/n8n) was found. Relmio looks at running Docker containers only. Start n8n in Docker on this server, then check again.";

function isOfficialN8nImage(image) {
  return /(?:^|\/)n8nio\/n8n(?:[:@]|$)/.test(image);
}

async function runReadOnly(remote, command, label) {
  const result = await remote.exec(command);
  if (result.code !== 0) {
    throw new Error(`${label} failed. Check Docker access on the VPS.`);
  }
  return result.stdout.trim();
}

function firstDockerName(names) {
  if (typeof names !== "string") return null;
  for (const name of names.split(",")) {
    try { return validateDockerName(name); } catch { /* try the next name */ }
  }
  return null;
}

function runningContainers(output) {
  if (typeof output !== "string" || output.trim() === "") {
    return [];
  }
  try {
    return output
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .filter(
        (container) =>
          container.State === "running" && typeof container.Image === "string",
      );
  } catch {
    throw new Error(
      "The installer could not understand Docker's container list.",
    );
  }
}

// After an image tag moves, Docker lists a container that still runs the old
// image by image ID. `images` maps such a container's ID to the image name it
// was created from. `compose` holds the Compose labels read by name.
export function parseDockerPsOutput(output, { images, compose } = {}) {
  return runningContainers(output).flatMap((container) => {
    const id = String(container.ID);
    const image = IMAGE_ID.test(container.Image) ? images?.get(id) : container.Image;
    const name = typeof image === "string" && isOfficialN8nImage(image)
      ? firstDockerName(container.Names) : null;
    if (name === null) return [];
    const composeProject = compose?.projects.get(id) ?? null;
    return [{
      id,
      image,
      name,
      state: container.State,
      composeProject,
      n8nSandboxPresent: composeProject !== null && compose.sandboxProjects.has(composeProject),
    }];
  });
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

export function parseComposeLabelsOutput(output) {
  const projects = new Map();
  const sandboxProjects = new Set();
  for (const line of typeof output === "string" ? output.split("\n") : []) {
    const parts = line.trim().split("|");
    if (parts.length !== 3 || !CONTAINER_ID.test(parts[0]) || !COMPOSE_PROJECT.test(parts[1])) continue;
    projects.set(parts[0], parts[1]);
    if (parts[2] === N8N_SANDBOX_SERVICE) sandboxProjects.add(parts[1]);
  }
  return { projects, sandboxProjects };
}

export async function discoverN8n(remote) {
  const dockerVersion = await runReadOnly(
    remote,
    DOCKER_VERSION_COMMAND,
    "Docker check",
  );
  const composeVersion = await runReadOnly(
    remote,
    COMPOSE_VERSION_COMMAND,
    "Docker Compose check",
  );
  const containerOutput = await runReadOnly(
    remote,
    RUNNING_CONTAINERS_COMMAND,
    "n8n discovery",
  );
  const compose = parseComposeLabelsOutput(await runReadOnly(
    remote,
    COMPOSE_LABELS_COMMAND,
    "n8n discovery",
  ));
  const imageIdContainers = runningContainers(containerOutput)
    .filter((container) => IMAGE_ID.test(container.Image) && CONTAINER_ID.test(String(container.ID)))
    .map((container) => String(container.ID));
  // One inspect, only for containers listed by image ID. A container that went
  // away in between makes Docker exit non-zero; the rest still resolve.
  const images = imageIdContainers.length === 0
    ? new Map()
    : parseContainerImagesOutput(
      (await remote.exec(createInspectContainerImagesCommand(imageIdContainers))).stdout,
      imageIdContainers,
    );
  const containers = parseDockerPsOutput(containerOutput, { images, compose });

  return {
    dockerVersion,
    composeVersion,
    containers,
    ...(containers.length === 0 ? { noneFoundMessage: NONE_FOUND_MESSAGE } : {}),
  };
}

export function createInspectNetworksCommand(containerName) {
  const safeName = validateDockerName(containerName);
  return `docker inspect ${safeName} --format '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}'`;
}

export function createInspectNetworkDetailsCommand(networkNames) {
  if (!Array.isArray(networkNames) || networkNames.length === 0) {
    throw new TypeError("Docker network names are invalid.");
  }
  return `docker network inspect --format '{{json .Name}}|{{json .Driver}}|{{json .Internal}}|{{json (index .Options "${DEFAULT_BRIDGE_OPTION}")}}|{{json .Attachable}}|{{json .Ingress}}' ${networkNames.map(validateDockerName).join(" ")}`;
}

// Marks networks on which a Relmio container certainly cannot work. Docker's
// predefined networks are known by name alone; other checks need the inspect.
// A failed or unreadable inspect leaves a network unmarked instead of refused.
export function parseNetworkSupportOutput(output, networkNames) {
  const records = new Map(networkNames.map((name) => [name, { Name: name }]));
  for (const line of typeof output === "string" ? output.split("\n") : []) {
    const parts = line.trim().split("|");
    if (parts.length !== 6) continue;
    try {
      const [name, driver, internal, defaultBridge, attachable, ingress] = parts.map((part) => JSON.parse(part));
      if (records.has(name)) {
        records.set(name, {
          Name: name, Driver: driver, Internal: internal, Attachable: attachable, Ingress: ingress,
          Options: { [DEFAULT_BRIDGE_OPTION]: defaultBridge },
        });
      }
    } catch { /* this network keeps its name-only record */ }
  }
  return Object.fromEntries(networkNames.map((name) =>
    [name, describeVpsNetworkSupport(records.get(name), { outbound: true })]));
}

export function createInspectN8nEnabledModulesCommand(containerName) {
  const safeName = validateDockerName(containerName);
  return `docker container inspect ${safeName} --format 'image|{{println (json .Image)}}{{range .Config.Env}}{{$parts := split . "="}}{{$key := index $parts 0}}{{if eq $key "N8N_ENABLED_MODULES"}}configured|{{println (json (join (slice $parts 1) "="))}}{{else if eq $key "N8N_DISABLED_MODULES"}}disabled|{{println (json (join (slice $parts 1) "="))}}{{else if eq $key "N8N_ENABLED_MODULES_FILE" "N8N_DISABLED_MODULES_FILE"}}{{println "file-backed"}}{{end}}{{end}}'`;
}

function parseN8nModuleSettings(output) {
  const unverified = () => new Error("The n8n AI Assistant prerequisite could not be verified.");
  if (typeof output !== "string" || output.length > 4 * 1024) throw unverified();
  const settings = new Map();
  try {
    for (const line of output.trim().split("\n").filter(Boolean)) {
      if (line === "file-backed") return null;
      const separator = line.indexOf("|");
      const key = line.slice(0, separator);
      if (!["configured", "disabled", "image"].includes(key) || settings.has(key)) throw unverified();
      const value = JSON.parse(line.slice(separator + 1));
      if (typeof value !== "string") throw unverified();
      settings.set(key, value);
    }
    return settings;
  } catch {
    throw unverified();
  }
}

async function discoverN8nInstanceAi(remote, containerName) {
  const settings = parseN8nModuleSettings(await runReadOnly(remote,
    createInspectN8nEnabledModulesCommand(containerName), "n8n AI Assistant prerequisite discovery"));
  const imageId = settings?.get("image");
  if (!IMMUTABLE_IMAGE_ID.test(imageId)) return { status: "unknown" };
  const hasInstanceAi = key => settings.get(key)?.split(",").some(entry => entry.trim() === "instance-ai");
  if (hasInstanceAi("disabled")) return { status: "disabled" };
  if (hasInstanceAi("configured")) return { status: "enabled" };

  // Only the image identified by the container's digest can establish a default.
  // A container label can override the image label, and tags can be moved.
  const image = await remote.exec(`docker image inspect ${imageId} --format '{{json (index .Config.Labels "org.opencontainers.image.version")}}'`);
  // The stable release 2.35.0 added instance-ai to the default modules.
  const version = image.code === 0 && /^"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[a-z\d-]+(?:\.[a-z\d-]+)*)?(?:\+[a-z\d-]+(?:\.[a-z\d-]+)*)?"$/iu.exec(image.stdout.trim());
  if (version) {
    const [, major, minor, patch, preRelease] = version;
    if (+major > 2 || (+major === 2 && (+minor > 35 || (+minor === 35 && (+patch > 0 || !preRelease))))) {
      return { status: "enabled" };
    }
  }
  return { status: settings.has("configured") ? "configured" : "missing" };
}

export async function discoverNetworks(remote, containerName) {
  const command = createInspectNetworksCommand(containerName);
  const [output, instanceAi] = await Promise.all([
    runReadOnly(remote, command, "Docker network discovery"),
    discoverN8nInstanceAi(remote, containerName),
  ]);
  const networks = [
    ...new Set(
      output
        .split("\n")
        .map((name) => name.trim())
        .filter(Boolean)
        .map(validateDockerName),
    ),
  ];
  const details = networks.length === 0
    ? { code: 1 }
    : await remote.exec(createInspectNetworkDetailsCommand(networks));
  const support = parseNetworkSupportOutput(details.code === 0 ? details.stdout : "", networks);
  const usable = networks.filter((name) => support[name].supported);
  const preferred = usable.length > 0 ? usable : networks;

  return {
    networks,
    recommended: preferred.includes("proxy") ? "proxy" : (preferred[0] ?? null),
    instanceAi,
    support,
  };
}
