import { validateLocalDockerHost } from "../infrastructure/local-process.js";
import { isIP } from "node:net";
import { validateHostname, validatePort } from "./validation.js";

export const LOCAL_N8N_STACK_TARGET = "local-n8n-stack";
export const LOCAL_N8N_VERSION = "2.50.17";

// Compose can report a pinned image without its tag. These are the two indexes
// shipped before 0.25.2. Version evidence never decides ownership or actions.
export const LOCAL_N8N_PINS = Object.freeze({
  "2.36.8": "cfe2704ff858395503d42548206c2c99ea351a205e941063a9d9b77b0f404478",
  "2.42.5": "f6dc0d15bc9620baf5ba1df834ef81ae4e969f778c09300e567217be88f04a96",
  "2.50.17": "8848c925e55a12bbaef741ed0b78d05d3423da9738a5202a7e9e971142f997eb",
});
const OLDER_N8N_INDEXES = new Set(Object.entries(LOCAL_N8N_PINS)
  .filter(([version]) => version !== LOCAL_N8N_VERSION).map(([, digest]) => digest));

export function localN8nPin(version) {
  if (typeof version !== "string" || !Object.hasOwn(LOCAL_N8N_PINS, version)) throw new TypeError("Unknown n8n version.");
  return `docker.io/n8nio/n8n:${version}@sha256:${LOCAL_N8N_PINS[version]}`;
}

export function isOlderLocalN8nImage(image) {
  if (typeof image !== "string") return false;
  const match = /^(?:docker\.io\/)?n8nio\/n8n(?::(\d{1,5}\.\d{1,5}\.\d{1,5}))?(?:@sha256:([a-f0-9]{64}))?$/u.exec(image);
  if (!match) return false;
  return match[1]
    ? match[1].localeCompare(LOCAL_N8N_VERSION, "en", { numeric: true }) < 0
    : OLDER_N8N_INDEXES.has(match[2]);
}

export const LOCAL_N8N_STACK_PUBLIC_CONFIRMATION =
  "EXPOSE_LOCAL_N8N_VIA_NGROK";
export const LOCAL_N8N_STACK_REMOVE_CONFIRMATION =
  "REMOVE_LOCAL_N8N_STACK";
export const LOCAL_N8N_STACK_MANAGED_PATH = "~/.relmio/local/n8n-stack";

export const LOCAL_N8N_ASSISTANT_MODES = Object.freeze([
  "disabled",
  "sandbox",
  "sandbox-with-searxng",
]);

const RESERVED_PORT = 10_531;
const RESERVED_HOST_SUFFIXES = new Set([
  "example",
  "internal",
  "invalid",
  "lan",
  "local",
  "localhost",
  "test",
]);
const INSTALL_ID_PATTERN = /^[a-f0-9]{32}$/u;
const PROJECT_NAME_PATTERN = /^relmio-local-n8n-[a-f0-9]{32}$/u;
const TIMEZONE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z][A-Za-z0-9_+-]*)*$/u;

function hasExactKeys(value, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length &&
    actual.every((key, index) => key === expected[index]);
}

export function validateNgrokHostname(value) {
  const hostname = validateHostname(value);
  if (
    hostname.includes(":") ||
    isIP(hostname) !== 0 ||
    hostname.split(".").length < 2 ||
    RESERVED_HOST_SUFFIXES.has(hostname.split(".").at(-1))
  ) {
    throw new TypeError("The reserved ngrok hostname is invalid.");
  }
  return hostname;
}

export function validateAssistantMode(value) {
  if (typeof value !== "string" || !LOCAL_N8N_ASSISTANT_MODES.includes(value)) {
    throw new TypeError(
      "Assistant mode must be disabled, sandbox, or sandbox-with-searxng.",
    );
  }
  return value;
}

export function validateTimezone(value) {
  if (typeof value !== "string" || value.length > 128 || !TIMEZONE_NAME_PATTERN.test(value)) {
    throw new TypeError("Timezone is invalid.");
  }
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value })
      .resolvedOptions().timeZone;
  } catch {
    throw new TypeError("Timezone is invalid.");
  }
}

export function createLocalN8nStackPlan({
  dockerHost,
  publicAccess,
  ngrokHostname,
  n8nPort,
  timezone,
  assistantMode,
}) {
  if (!["none", "ngrok"].includes(publicAccess)) {
    throw new TypeError("Select private access or ngrok public access.");
  }
  const localPort = validatePort(n8nPort);
  if (localPort === RESERVED_PORT) throw new TypeError("Local n8n cannot use port 10531.");
  if (publicAccess === "none" && ngrokHostname != null) {
    throw new TypeError("Private n8n cannot accept ngrok settings.");
  }
  const hostname = publicAccess === "ngrok" ? validateNgrokHostname(ngrokHostname) : null;
  const mode = validateAssistantMode(assistantMode);
  return Object.freeze({
    kind: "local-n8n-stack",
    target: LOCAL_N8N_STACK_TARGET,
    label: publicAccess === "ngrok" ? "Disposable self-hosted n8n + ngrok" : "Local n8n stack",
    dockerHost: validateLocalDockerHost(dockerHost),
    publicAccess,
    ngrokHostname: hostname,
    n8nPort: localPort,
    timezone: validateTimezone(timezone),
    assistantMode: mode,
    localUrl: `http://localhost:${localPort}`,
    ngrokPublicUrl: hostname === null ? null : `https://${hostname}`,
    n8nContainerName: null,
    networkName: null,
    hostPublication: "loopback-only",
    deploymentMode: "new-disposable-stack",
    managedPath: LOCAL_N8N_STACK_MANAGED_PATH,
  });
}

export function normalizeLocalN8nStackPlan(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("The local n8n stack plan is invalid.");
  }
  const normalized = createLocalN8nStackPlan(value);
  if (!hasExactKeys(value, Object.keys(normalized))) {
    throw new TypeError("The local n8n stack plan is invalid.");
  }
  for (const [name, expected] of Object.entries(normalized)) {
    if (value[name] !== expected) {
      throw new TypeError("The local n8n stack plan is invalid.");
    }
  }
  return normalized;
}

function createInstallId(randomBytes) {
  const value = randomBytes(16);
  if (!Buffer.isBuffer(value) || value.length !== 16) {
    throw new TypeError("A cryptographic local n8n installation generator is required.");
  }
  return value.toString("hex");
}

export const STACK_TEMPLATES = Object.freeze({ 1: ["0.10", "0.12", "0.12.2"], 2: ["0.22"], 3: ["0.25", "0.26"] });

export function validateStackInspector(value, schema, access, port) {
  if (access === "none" || schema === 3) {
    if (value != null) throw new TypeError("Unexpected ngrok inspector.");
    return null;
  }
  if (!Number.isInteger(value) || validatePort(value) === port || value === RESERVED_PORT) {
    throw new TypeError("Invalid ngrok inspector.");
  }
  return value;
}

export function validStackOperationId(value) {
  return typeof value === "string" && INSTALL_ID_PATTERN.test(value);
}

export function stackDataVolume(marker, operationId = marker.upgrade?.operationId) {
  if (operationId == null) return `${marker.projectName}_n8n-data`;
  if (!validStackOperationId(operationId)) throw new TypeError("Invalid n8n operation.");
  return `relmio-n8n-data-${marker.installId}-${operationId}`;
}

function validateUpgrade(value, plan) {
  if (!hasExactKeys(value, ["sourceSchema", "template", "inspector", "operationId", "version",
    "activeFingerprint", "backupOperationId", "backupFingerprint"]) ||
    ![1, 2, 3].includes(value.sourceSchema) || !STACK_TEMPLATES[value.sourceSchema].includes(value.template) ||
    (value.sourceSchema === 1 && plan.publicAccess !== "ngrok") ||
    !validStackOperationId(value.operationId) || value.operationId === value.backupOperationId ||
    (value.backupOperationId !== null && !validStackOperationId(value.backupOperationId)) ||
    ![value.activeFingerprint, value.backupFingerprint].every(id => typeof id === "string" && /^[a-f0-9]{64}$/u.test(id)) ||
    value.activeFingerprint === value.backupFingerprint) throw new TypeError("Invalid n8n upgrade marker.");
  localN8nPin(value.version);
  validateStackInspector(value.inspector, value.sourceSchema, plan.publicAccess, plan.n8nPort);
  return Object.freeze({ ...value });
}

export function validateLocalN8nStackMarker(value) {
  const version = value?.schemaVersion;
  const keys = [
    "schemaVersion", "kind", "target", "installId", "projectName",
    "dockerHost", "ngrokHostname", "n8nPort", "timezone", "assistantMode",
    ...([2, 3, 4].includes(version) || (version === 1 && Object.hasOwn(value, "publicAccess")) ? ["publicAccess"] : []),
    ...(version === 4 ? ["upgrade"] : []),
    // Relmio 0.24.0 and earlier stored the retired ngrok inspector port. It is accepted and ignored.
    ...([1, 2].includes(version) && Object.hasOwn(value, "ngrokInspectorPort") ? ["ngrokInspectorPort"] : []),
  ];
  if (
    !hasExactKeys(value, keys) ||
    ![1, 2, 3, 4].includes(version) ||
    ((version !== 1 && !["none", "ngrok"].includes(value.publicAccess)) || (version === 1 && Object.hasOwn(value, "publicAccess") && value.publicAccess !== "ngrok")) ||
    value.kind !== "relmio-local-n8n-stack" ||
    value.target !== LOCAL_N8N_STACK_TARGET ||
    typeof value.installId !== "string" ||
    !INSTALL_ID_PATTERN.test(value.installId) ||
    typeof value.projectName !== "string" ||
    !PROJECT_NAME_PATTERN.test(value.projectName) ||
    value.projectName.slice(-32) !== value.installId
  ) {
    throw new TypeError("The local n8n stack ownership marker is invalid.");
  }
  const plan = createLocalN8nStackPlan({
    dockerHost: value.dockerHost,
    publicAccess: version === 1 ? "ngrok" : value.publicAccess,
    ngrokHostname: value.ngrokHostname,
    n8nPort: value.n8nPort,
    timezone: value.timezone,
    assistantMode: value.assistantMode,
  });
  return Object.freeze({
    schemaVersion: version,
    ...(version === 4 ? { upgrade: validateUpgrade(value.upgrade, plan) } : {}),
    kind: "relmio-local-n8n-stack",
    target: LOCAL_N8N_STACK_TARGET,
    installId: value.installId,
    projectName: value.projectName,
    dockerHost: plan.dockerHost,
    publicAccess: plan.publicAccess,
    ngrokHostname: plan.ngrokHostname,
    n8nPort: plan.n8nPort,
    // Keep the installed spelling so ICU updates cannot break exact-file attestation.
    timezone: value.timezone,
    assistantMode: plan.assistantMode,
  });
}

export function createLocalN8nStackInstallation({ plan, randomBytes }) {
  const safePlan = normalizeLocalN8nStackPlan(plan);
  if (typeof randomBytes !== "function") {
    throw new TypeError("A cryptographic local n8n installation generator is required.");
  }
  const installId = createInstallId(randomBytes);
  const marker = validateLocalN8nStackMarker({
    schemaVersion: 3,
    kind: "relmio-local-n8n-stack",
    target: LOCAL_N8N_STACK_TARGET,
    installId,
    projectName: `relmio-local-n8n-${installId}`,
    dockerHost: safePlan.dockerHost,
    publicAccess: safePlan.publicAccess,
    ngrokHostname: safePlan.ngrokHostname,
    n8nPort: safePlan.n8nPort,
    timezone: safePlan.timezone,
    assistantMode: safePlan.assistantMode,
  });
  return Object.freeze({ ...marker, marker });
}

export function getLocalN8nStackLabels(installation) {
  const marker = validateLocalN8nStackMarker(installation?.marker ?? installation);
  return Object.freeze({
    "io.relmio.managed": "true",
    "io.relmio.target": LOCAL_N8N_STACK_TARGET,
    "io.relmio.install": marker.installId,
    "io.relmio.project": marker.projectName,
  });
}

export function getLocalN8nStackServiceNames(installation) {
  const marker = validateLocalN8nStackMarker(installation?.marker ?? installation);
  return Object.freeze([
    "n8n",
    ...(marker.publicAccess === "ngrok" ? ["ngrok"] : []),
    ...(marker.assistantMode === "disabled"
      ? []
      : ["relmio-sandbox-certs", "relmio-sandbox-api", "relmio-sandbox-runner-1"]),
    ...(marker.assistantMode === "sandbox-with-searxng" ? ["relmio-searxng"] : []),
  ]);
}
