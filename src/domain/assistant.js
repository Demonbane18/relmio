import {
  INSTALL_ROOT,
  MANAGED_MARKER_PATH,
  SHARED_ROOT_COMMAND,
  SHARED_ROOT_MARKER_CONTENT,
  SHARED_ROOT_MARKER_PATH,
  SIDECAR_MARKER_CONTENT,
} from "./safety.js";
import { validateDockerName } from "./validation.js";

export const ASSISTANT_ROOT = INSTALL_ROOT + "/assistant-sandbox";
const MARKER_FILE = ".managed-by-relmio-ai-assistant";
export const ASSISTANT_MARKER_PATH = ASSISTANT_ROOT + "/" + MARKER_FILE;
export { SHARED_ROOT_MARKER_PATH as ASSISTANT_ROOT_MARKER_PATH };

const ASSISTANT_MARKER_VERSION = 2;
const LEGACY_ASSISTANT_MARKER_VERSION = 1;
const INSTALL_ID_PATTERN = /^[a-f0-9]{32}$/u;
const PROJECT_NAME_PATTERN = /^relmio-ai-[a-f0-9]{32}$/u;
const SANDBOX_ALIAS_PATTERN = /^relmio-ai-sandbox-[a-f0-9]{32}$/u;
const SEARXNG_ALIAS_PATTERN = /^relmio-ai-searxng-[a-f0-9]{32}$/u;
const MAX_MARKER_BYTES = 512;

const MANAGED_LABEL = "io.relmio.ai-assistant.managed";
const INSTALL_ID_LABEL = "io.relmio.ai-assistant.install-id";
const EXPECTED_MANAGED_LABEL_VALUE = "true";
const SANDBOX_SERVICE_NAMES = Object.freeze([
  "relmio-sandbox-certs",
  "relmio-sandbox-api",
  "relmio-sandbox-runner-1",
]);
const SEARXNG_SERVICE_NAME = "relmio-searxng";

const ROOT_PRECHECK =
  "if [ -e " + INSTALL_ROOT + " ]; then " +
  "if [ -L " + INSTALL_ROOT + " ] || [ ! -d " + INSTALL_ROOT + " ] || " +
  "[ -L " + SHARED_ROOT_MARKER_PATH + " ] || [ -L " + MANAGED_MARKER_PATH + " ]; then exit 43; " +
  "elif [ -e " + SHARED_ROOT_MARKER_PATH + " ]; then " +
  "if [ ! -f " + SHARED_ROOT_MARKER_PATH + " ] || [ \"$(cat " + SHARED_ROOT_MARKER_PATH + ")\" != \"" +
  SHARED_ROOT_MARKER_CONTENT.trim() + "\" ]; then exit 42; fi; " +
  "elif [ -f " + MANAGED_MARKER_PATH + " ] && [ \"$(cat " +
  MANAGED_MARKER_PATH + ")\" = \"" + SIDECAR_MARKER_CONTENT.trim() +
  "\" ]; then :; else exit 42; fi; fi";

// New installs must be able to bootstrap the shared marker before the lock.
export const ASSISTANT_ABSENT_COMMAND = `[ ! -L ${ASSISTANT_ROOT} ] && [ ! -e ${ASSISTANT_ROOT} ]`;

export const ASSISTANT_PRECHECK_COMMAND =
  ROOT_PRECHECK + "; if [ -L " + ASSISTANT_ROOT + " ]; then exit 43; " +
  "elif [ -e " + ASSISTANT_ROOT + " ]; then " +
  "if [ ! -d " + ASSISTANT_ROOT + " ]; then exit 42; " +
  "elif [ -L " + ASSISTANT_MARKER_PATH + " ] || [ -L " +
  ASSISTANT_ROOT + "/docker-compose.yml ] || [ -L " +
  ASSISTANT_ROOT + "/searxng-settings.yml ] || [ -L " +
  ASSISTANT_ROOT + "/.env ]; then exit 43; " +
  "elif [ ! -f " + ASSISTANT_MARKER_PATH + " ]; then exit 42; " +
  `elif [ "$(stat -c %u:%h:%a ${ASSISTANT_MARKER_PATH})" != 0:1:600 ] || ` +
  `[ "$(stat -c %s ${ASSISTANT_MARKER_PATH})" -gt ${MAX_MARKER_BYTES} ]; then exit 43; ` +
  "else printf '%s\\n' managed; cat " + ASSISTANT_MARKER_PATH +
  "; fi; else printf '%s\\n' new; fi";

// Only generated regular files belong to a transaction. No glob or recursive
// removal, and no secret leaves the host, including on a failed rotation.
const inFolder = `cd ${ASSISTANT_ROOT} && `;
const fileGuard = (file, mode) => {
  const path = `${ASSISTANT_ROOT}/${file}`;
  return `[ ! -L ${path} ] && [ -f ${path} ] && [ "$(stat -c %u:%h:%a ${path})" = 0:1:${mode} ]`;
};
const composeFile = "docker-compose.yml";
const searchFile = "searxng-settings.yml";
const recovery = ".previous";

export function createAssistantFileCommands({ previousInstallation, installation, rotateKey }) {
  validateAssistantInstallation(installation);
  if (!previousInstallation) {
    const files = [composeFile, MARKER_FILE, ".env"];
    if (installation.includeSearxng) files.push(searchFile);
    return { remove: `${inFolder}rm -f -- ${files.join(" ")} && rmdir ${ASSISTANT_ROOT}` };
  }
  validateAssistantInstallation(previousInstallation);
  const files = [MARKER_FILE, composeFile];
  if (previousInstallation.includeSearxng) files.push(searchFile);
  if (rotateKey) files.push(".env");
  const checks = [
    `[ "$(stat -c %u:%a ${ASSISTANT_ROOT})" = 0:700 ]`,
    `[ ! -e ${ASSISTANT_ROOT}/${recovery} ] && [ ! -L ${ASSISTANT_ROOT}/${recovery} ]`,
    fileGuard(MARKER_FILE, 600), fileGuard(composeFile, 644), fileGuard(".env", 600),
    previousInstallation.includeSearxng ? fileGuard(searchFile, 644) : `[ ! -e ${ASSISTANT_ROOT}/${searchFile} ]`,
    // Reject missing, extra or malformed entries before using the file with Compose.
    `awk -F= 'BEGIN { split("SANDBOX_API_KEYS SANDBOX_API_RUNNER_REGISTRATION_TOKEN SANDBOX_API_RUNNER_API_KEY SEARXNG_SECRET", keys, " ") }
      NF != 2 || $1 != keys[NR] || length($2) != 43 || $2 !~ /^[A-Za-z0-9_-]+$/ { bad=1 }
      END { exit (bad || NR != 4) }' ${ASSISTANT_ROOT}/.env`,
  ];
  const saved = files.map(file => `${recovery}/${file}`);
  return {
    check: checks.join(" && "),
    backup: `${inFolder}mkdir -m 0700 ${recovery} && cp -p -- ${files.join(" ")} ${recovery}/`,
    ...(rotateKey ? {
      // stdin contains only the new key. Do not put it in argv, stdout or a shell variable.
      rotate: `${inFolder}umask 077 && awk 'NR==1 { if (length($0)!=43 || $0 !~ /^[A-Za-z0-9_-]+$/) exit 1; key=$0; next }
        FNR==1 { print "SANDBOX_API_KEYS=" key; next } { print } END { if (NR!=5) exit 1 }' - .env > ${recovery}/new.env && mv -f ${recovery}/new.env .env`,
    } : {}),
    restore: inFolder + files.map(file =>
      `cp -p -- ${recovery}/${file} ${recovery}/restore && mv -f ${recovery}/restore ${file}`,
    ).join(" && ") + (!previousInstallation.includeSearxng && installation.includeSearxng ? ` && rm -f -- ${searchFile}` : ""),
    discard: `${inFolder}rm -f -- ${saved.join(" ")} ${recovery}/new.env ${recovery}/restore && rmdir ${recovery}`,
  };
}

function createInstallHex(randomBytes) {
  const value = randomBytes(16);
  if (!Buffer.isBuffer(value) || value.length !== 16) {
    throw new TypeError("A cryptographic AI Assistant install generator is required.");
  }
  return value.toString("hex");
}

function objectHasExactKeys(value, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length &&
    actual.every((key, index) => key === expected[index]);
}

export function validateAssistantInstallation(value) {
  const legacyKeys = [
    "version",
    "installId",
    "projectName",
    "sandboxAlias",
    "searxngAlias",
  ];
  if (
    value?.version === LEGACY_ASSISTANT_MARKER_VERSION &&
    objectHasExactKeys(value, legacyKeys)
  ) {
    return validateAssistantInstallation({
      ...value,
      version: ASSISTANT_MARKER_VERSION,
      includeSearxng: true,
    });
  }
  const requiredKeys = [...legacyKeys, "includeSearxng"];
  if (
    !objectHasExactKeys(value, requiredKeys) ||
    value.version !== ASSISTANT_MARKER_VERSION ||
    typeof value.installId !== "string" ||
    !INSTALL_ID_PATTERN.test(value.installId) ||
    typeof value.projectName !== "string" ||
    !PROJECT_NAME_PATTERN.test(value.projectName) ||
    typeof value.sandboxAlias !== "string" ||
    !SANDBOX_ALIAS_PATTERN.test(value.sandboxAlias) ||
    typeof value.searxngAlias !== "string" ||
    !SEARXNG_ALIAS_PATTERN.test(value.searxngAlias) ||
    typeof value.includeSearxng !== "boolean" ||
    value.sandboxAlias === value.searxngAlias ||
    value.sandboxAlias.endsWith(value.installId) ||
    value.searxngAlias.endsWith(value.installId) ||
    value.sandboxAlias.slice(-32) === value.searxngAlias.slice(-32)
  ) {
    throw new TypeError("The AI Assistant installation marker is invalid.");
  }
  return {
    version: ASSISTANT_MARKER_VERSION,
    installId: value.installId,
    projectName: value.projectName,
    sandboxAlias: value.sandboxAlias,
    searxngAlias: value.searxngAlias,
    includeSearxng: value.includeSearxng,
  };
}

export function validateAssistantSearxngSelection(includeSearxng) {
  if (typeof includeSearxng !== "boolean") {
    throw new TypeError("Choose whether to include optional SearXNG web search.");
  }
  return includeSearxng;
}

export function createAssistantInstallation({ randomBytes, includeSearxng }) {
  if (typeof randomBytes !== "function") {
    throw new TypeError("A cryptographic AI Assistant install generator is required.");
  }
  const selectedSearxng = validateAssistantSearxngSelection(includeSearxng);
  const installId = createInstallHex(randomBytes);
  const projectSuffix = createInstallHex(randomBytes);
  const sandboxSuffix = createInstallHex(randomBytes);
  const searxngSuffix = createInstallHex(randomBytes);
  return validateAssistantInstallation({
    version: ASSISTANT_MARKER_VERSION,
    installId,
    projectName: "relmio-ai-" + projectSuffix,
    sandboxAlias: "relmio-ai-sandbox-" + sandboxSuffix,
    searxngAlias: "relmio-ai-searxng-" + searxngSuffix,
    includeSearxng: selectedSearxng,
  });
}

export function serializeAssistantMarker(installation) {
  return JSON.stringify(validateAssistantInstallation(installation)) + "\n";
}

export function parseAssistantMarker(contents) {
  if (
    typeof contents !== "string" ||
    contents.length === 0 ||
    Buffer.byteLength(contents, "utf8") > MAX_MARKER_BYTES
  ) {
    throw new TypeError("The AI Assistant installation marker is invalid.");
  }
  try {
    return validateAssistantInstallation(JSON.parse(contents));
  } catch {
    throw new TypeError("The AI Assistant installation marker is invalid.");
  }
}

export function parseAssistantPrecheck(output) {
  if (typeof output !== "string" || output.length === 0) {
    throw new TypeError("The VPS AI Assistant install-directory check returned an invalid state.");
  }
  if (output === "new\n") return { state: "new", installation: null };
  if (!output.startsWith("managed\n")) {
    throw new TypeError("The VPS AI Assistant install-directory check returned an invalid state.");
  }
  return {
    state: "managed",
    installation: parseAssistantMarker(output.slice("managed\n".length)),
  };
}

function composePrefix(installation) {
  const safeInstallation = validateAssistantInstallation(installation);
  return "docker compose --project-name " + safeInstallation.projectName +
    " --file " + ASSISTANT_ROOT + "/docker-compose.yml";
}

export function getAssistantServiceNames(installation) {
  const safeInstallation = validateAssistantInstallation(installation);
  return safeInstallation.includeSearxng
    ? [...SANDBOX_SERVICE_NAMES, SEARXNG_SERVICE_NAME]
    : [...SANDBOX_SERVICE_NAMES];
}

export function getAssistantContainerNames(installation) {
  const safeInstallation = validateAssistantInstallation(installation);
  const prefix = "relmio-ai-" + safeInstallation.installId.slice(0, 16) + "-";
  return {
    certs: prefix + "certs",
    api: prefix + "api",
    runner: prefix + "runner",
    ...(safeInstallation.includeSearxng ? { searxng: prefix + "search" } : {}),
  };
}

function validateAssistantStartupScope(installation, startupScope) {
  if (startupScope === "all") return getAssistantServiceNames(installation);
  if (startupScope === "update") return getAssistantServiceNames(installation).slice(1);
  if (startupScope === "searxng" && installation.includeSearxng) {
    return [SEARXNG_SERVICE_NAME];
  }
  throw new TypeError("The AI Assistant startup scope is invalid.");
}

export function createAssistantDeploymentCommands({ installation, startupScope = "all" }) {
  const safeInstallation = validateAssistantInstallation(installation);
  const prefix = composePrefix(safeInstallation);
  const publicPaths = [ASSISTANT_ROOT + "/docker-compose.yml"];
  if (safeInstallation.includeSearxng) {
    publicPaths.push(ASSISTANT_ROOT + "/searxng-settings.yml");
  }
  const startupServices = validateAssistantStartupScope(safeInstallation, startupScope);
  return [
    // The guard every installer runs first: /docker and the shared folder are root's own, and the
    // shared folder is created or set to mode 0700.
    SHARED_ROOT_COMMAND,
    // Creates the Assistant folder for root only, then proves it is root's 0700 folder and not a link.
    "[ ! -L " + ASSISTANT_ROOT + " ] && if [ ! -e " + ASSISTANT_ROOT + " ]; then mkdir -m 0700 " +
      ASSISTANT_ROOT + "; fi && [ -d " + ASSISTANT_ROOT + " ] && [ \"$(stat -c %u:%a " +
      ASSISTANT_ROOT + ")\" = 0:700 ]",
    "chmod 600 " + SHARED_ROOT_MARKER_PATH + " " + ASSISTANT_MARKER_PATH +
      (startupScope === "all" ? " " + ASSISTANT_ROOT + "/.env" : ""),
    "chmod 644 " + publicPaths.join(" "),
    "test \"$(stat -c '%a' " + SHARED_ROOT_MARKER_PATH + ")\" = 600 && " +
      "test \"$(stat -c '%a' " + ASSISTANT_MARKER_PATH + ")\" = 600 && " +
      "test \"$(stat -c '%a' " + ASSISTANT_ROOT + "/.env)\" = 600",
    publicPaths.map(
      (path) => "test \"$(stat -c '%a' " + path + ")\" = 644",
    ).join(" && "),
    prefix + " config --quiet",
    // Never rerun the certificate bootstrap against an existing TLS volume.
    prefix + " up -d --wait --wait-timeout 90 " + (startupScope === "update" ? "--no-deps " : "") + startupServices.join(" "),
  ];
}

export function createAssistantVerificationCommands({ installation, cleanupScope = "project" }) {
  const safeInstallation = validateAssistantInstallation(installation);
  const services = getAssistantServiceNames(safeInstallation).filter(
    (service) => service !== "relmio-sandbox-certs",
  );
  if (!["project", "searxng", "none"].includes(cleanupScope)) {
    throw new TypeError("The AI Assistant cleanup scope is invalid.");
  }
  if (cleanupScope === "searxng" && !safeInstallation.includeSearxng) {
    throw new TypeError("The AI Assistant cleanup scope is invalid.");
  }
  const prefix = composePrefix(safeInstallation);
  return {
    health: prefix +
      " exec -T relmio-sandbox-api wget -qO- http://127.0.0.1:8080/healthz",
    runningServices: prefix + " ps --status running --services",
    publicationState: prefix + " ps --format json " + services.join(" "),
    ...(cleanupScope === "searxng" ? { cleanup: prefix + " rm -sf " + SEARXNG_SERVICE_NAME } : {}),
    ...(cleanupScope === "project" ? { cleanup: prefix + " down --volumes" } : {}),
  };
}

export function getAssistantManagedResourceNames(installation) {
  const safeInstallation = validateAssistantInstallation(installation);
  return {
    containers: Object.values(getAssistantContainerNames(safeInstallation)),
    network: safeInstallation.projectName + "-internal",
    volume: safeInstallation.projectName + "-sandbox-tls",
  };
}

function createAttestationCommand(resource, installation) {
  const safeInstallation = validateAssistantInstallation(installation);
  const filter = "--filter \"label=com.docker.compose.project=" +
    safeInstallation.projectName + "\"";
  if (resource === "containers") {
    return "docker container ls -a " + filter +
      " --format '{{.Label \"" + INSTALL_ID_LABEL + "\"}}|{{.Label \"" +
      MANAGED_LABEL + "\"}}'";
  }
  if (resource === "networks") {
    return "docker network ls " + filter +
      " --format '{{.Label \"" + INSTALL_ID_LABEL + "\"}}|{{.Label \"" +
      MANAGED_LABEL + "\"}}'";
  }
  return "docker volume ls " + filter +
    " --format '{{.Label \"" + INSTALL_ID_LABEL + "\"}}|{{.Label \"" +
    MANAGED_LABEL + "\"}}'";
}

export function createAssistantOwnershipAttestationCommands({ installation }) {
  return {
    containers: createAttestationCommand("containers", installation),
    networks: createAttestationCommand("networks", installation),
    volumes: createAttestationCommand("volumes", installation),
  };
}

function createExactResourceCommand(kind, names) {
  const nameField = kind === "containers" ? ".Names" : ".Name";
  const format = " --format '{{" + nameField + "}}|{{.Label \"" + INSTALL_ID_LABEL +
    "\"}}|{{.Label \"" + MANAGED_LABEL + "\"}}'";
  if (kind === "containers") {
    return names.containers.map(
      (name) => "docker container ls -a --filter \"name=" + name + "\"" + format,
    ).join(" && ");
  }
  if (kind === "network") {
    return "docker network ls --filter \"name=" + names.network + "\"" + format;
  }
  return "docker volume ls --filter \"name=" + names.volume + "\"" + format;
}

export function createAssistantExactResourceAttestationCommands({ installation }) {
  const names = getAssistantManagedResourceNames(installation);
  return {
    containers: createExactResourceCommand("containers", names),
    network: createExactResourceCommand("network", names),
    volume: createExactResourceCommand("volume", names),
  };
}

export function assistantUpdateMode(previous, includeSearxng, rotateKey) {
  validateAssistantSearxngSelection(includeSearxng);
  if (typeof rotateKey !== "boolean") throw new TypeError("Choose whether to replace the sandbox key.");
  if (!previous) return "install";
  if (previous.includeSearxng && !includeSearxng) {
    throw new Error("This Assistant already has web search. Select SearXNG to keep it and review again. This wizard cannot disable it.");
  }
  if (rotateKey) return "rotate-key";
  return !previous.includeSearxng && includeSearxng ? "enable-searxng" : "update";
}

const DOCKER_ID = /^[a-f0-9]{64}$/u;

export function createAssistantNetworkCollisionCommand({ networkName }) {
  return `docker network inspect ${validateDockerName(networkName)} --format '{{.Name}}|{{.Id}}{{range $id, $c := .Containers}}{{"\\n"}}{{$id}}|{{$c.Name}}{{end}}'`;
}

export function parseAssistantNetwork(output, networkName) {
  const invalid = () => new Error("The selected network membership could not be verified. Review a fresh Assistant plan.");
  if (typeof output !== "string" || output.length > 64 * 1024) throw invalid();
  const [network, ...members] = output.replace(/\n$/u, "").split("\n");
  const [name, networkId, extra] = network.split("|");
  if (name !== networkName || !DOCKER_ID.test(networkId) || extra !== undefined || !members.length) throw invalid();
  const containers = new Map();
  for (const member of members) {
    const [id, container, unexpected] = member.split("|");
    if (!DOCKER_ID.test(id) || !container || unexpected !== undefined || containers.has(id)) throw invalid();
    containers.set(id, container);
  }
  return { networkId, containers };
}

export function createAssistantAliasCommand(networkName, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !DOCKER_ID.test(id))) {
    throw new TypeError("The selected network container IDs are invalid.");
  }
  return `docker container inspect --format '{{.Id}}|{{index .Config.Labels "${INSTALL_ID_LABEL}"}}|{{with index .NetworkSettings.Networks "${validateDockerName(networkName)}"}}{{join .Aliases ","}}{{end}}' ${ids.join(" ")}`;
}

export function getAssistantLabels(installation) {
  const safeInstallation = validateAssistantInstallation(installation);
  return {
    [MANAGED_LABEL]: EXPECTED_MANAGED_LABEL_VALUE,
    [INSTALL_ID_LABEL]: safeInstallation.installId,
  };
}

export function assertAssistantOnlyCommands({
  commands,
  installation,
  networkName,
  startupScope = "all",
  cleanupScope = "project",
  containerIds,
  previousInstallation,
  rotateKey,
}) {
  if (!Array.isArray(commands) || commands.length === 0) {
    throw new TypeError("An AI Assistant command list is required.");
  }
  const allowed = new Set([
    ASSISTANT_PRECHECK_COMMAND,
    ASSISTANT_ABSENT_COMMAND,
    createAssistantNetworkCollisionCommand({ networkName, installation }),
    ...(containerIds ? [createAssistantAliasCommand(networkName, containerIds)] : []),
    ...Object.values(createAssistantFileCommands({ previousInstallation, installation, rotateKey })),
    ...Object.values(createAssistantOwnershipAttestationCommands({ installation })),
    ...Object.values(createAssistantExactResourceAttestationCommands({ installation })),
    ...createAssistantDeploymentCommands({ installation, startupScope }),
    ...Object.values(createAssistantVerificationCommands({ installation, cleanupScope })),
  ]);
  for (const command of commands) {
    if (typeof command !== "string" || !allowed.has(command)) {
      throw new Error(
        "Command rejected: only the managed AI Assistant companion may be changed; n8n must remain untouched.",
      );
    }
  }
  return commands;
}
