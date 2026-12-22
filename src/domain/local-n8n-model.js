import { isDeepStrictEqual } from "node:util";
import { validateLocalDockerHost } from "../infrastructure/local-process.js";
import { validateDockerName } from "./validation.js";
import { validateDockerObjectId } from "./local-n8n-sidecar.js";
import { NODE_24_IMAGE, validateInstallId } from "./local-endpoints.js";
import { getProviderTargetBinding, privateBaseUrl } from "./provider-lifecycle.js";
import { getLocalModelDefinition } from "../local-model/catalog.mjs";
// Keep this standalone helper asset byte-for-byte for interrupted 0.25.1 bootstraps.
import { getLocalModelDefinition as getPreviousModel } from "../local-model/catalog-2026-09-26.mjs";
import { LOCAL_MODEL_RUNTIME_IMAGE, PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE, modelRuntimeNotice } from "../local-model/runtime.js";

export { getLocalModelDefinition, LOCAL_MODEL_CATALOG } from "../local-model/catalog.mjs";
export const LOCAL_N8N_MODEL_TARGET = "n8n-local-model";
const BINDING = getProviderTargetBinding(LOCAL_N8N_MODEL_TARGET);
export const LOCAL_N8N_MODEL_HOSTNAME = BINDING.address.host;
export const LOCAL_N8N_MODEL_PORT = BINDING.address.port;
export const LOCAL_N8N_MODEL_ENDPOINT = privateBaseUrl(LOCAL_N8N_MODEL_TARGET);
export { LOCAL_MODEL_RUNTIME_IMAGE };
export const LOCAL_MODEL_HELPER_IMAGE = NODE_24_IMAGE;
const GIB = 1024 ** 3;

export function hasEnabledNoNewPrivileges(securityOptions) {
  if (!Array.isArray(securityOptions)) return false;
  let enabled = false;
  for (const option of securityOptions) {
    if (option === "no-new-privileges" || option === "no-new-privileges:true" || option === "no-new-privileges=true") {
      enabled = true;
    } else if (typeof option !== "string" || option.startsWith("no-new-privileges")) {
      return false;
    }
  }
  return enabled;
}

export function modelForRuntime(modelId, runtimeImage) {
  if (runtimeImage === PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE) return getPreviousModel(modelId);
  if (runtimeImage !== LOCAL_MODEL_RUNTIME_IMAGE) throw new TypeError("Unknown model runtime image.");
  return getLocalModelDefinition(modelId);
}

export function installedModelNotice(marker, needsDownload) {
  return modelRuntimeNotice(marker.runtimeImage,
    needsDownload && marker.approvedModelDigest !== getLocalModelDefinition(marker.modelId).manifestDigest);
}

function resourceBudget(model, value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== 3 ||
      !Number.isSafeInteger(value.memoryBytes) || value.memoryBytes <= 0 ||
      !Number.isSafeInteger(value.diskAvailableBytes) || value.diskAvailableBytes <= 0 ||
      !Number.isFinite(value.cpus) || value.cpus < 1 || value.cpus > 4096) {
    throw new TypeError("Measured Docker memory, CPUs and available disk are required.");
  }
  const hostResources = { memoryBytes: value.memoryBytes, cpus: value.cpus, diskAvailableBytes: value.diskAvailableBytes };
  const reservedMemoryBytes = Math.max(1.5 * GIB, Math.ceil(value.memoryBytes * 0.2)) + 256 * 1024 ** 2;
  const requiredDiskBytes = model.expectedDownloadBytes * 2 + 12 * GIB;
  if (model.memoryBytes + reservedMemoryBytes > value.memoryBytes) {
    throw new RangeError("Docker memory is insufficient after reserving OS, n8n and acquisition headroom. Choose a smaller model.");
  }
  if (requiredDiskBytes > value.diskAvailableBytes) {
    throw new RangeError("Docker disk is insufficient for the model, runtime image and download headroom.");
  }
  return {
    contextTokens: model.contextTokens, memoryBytes: model.memoryBytes,
    cpus: Math.max(0.5, Math.min(4, value.cpus * 0.75)),
    expectedDownloadBytes: model.expectedDownloadBytes, requiredDiskBytes,
    reservedMemoryBytes, hostResources,
  };
}

export function createLocalN8nModelPlan({ dockerHost, n8nContainerId, n8nContainerName, dockerNetworkId, networkName, modelId, hostResources }, runtimeImage = LOCAL_MODEL_RUNTIME_IMAGE) {
  const model = modelForRuntime(modelId, runtimeImage);
  return {
    kind: LOCAL_N8N_MODEL_TARGET, target: LOCAL_N8N_MODEL_TARGET,
    label: BINDING.label, endpoint: LOCAL_N8N_MODEL_ENDPOINT, baseUrl: LOCAL_N8N_MODEL_ENDPOINT,
    protocol: BINDING.protocol, upstreamAuth: BINDING.upstreamAuth,
    dockerHost: validateLocalDockerHost(dockerHost),
    n8nContainerId: validateDockerObjectId(n8nContainerId, "n8n container"),
    n8nContainerName: validateDockerName(n8nContainerName),
    dockerNetworkId: validateDockerObjectId(dockerNetworkId, "Docker network"),
    networkName: validateDockerName(networkName),
    managedPath: "~/.relmio/local/n8n-local-model", hostPublication: "none",
    modelId: model.id, catalogRevision: model.observedAt,
    approvedModelDigest: model.manifestDigest,
    runtimeImage, ...resourceBudget(model, hostResources),
    authentication: "none", apiKeyPlaceholder: BINDING.apiKeyPlaceholder, responsesApi: false,
    cloudEnabled: false, experimental: true,
  };
}

export function normalizeLocalN8nModelPlan(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("The private local model plan is invalid.");
  const normalized = createLocalN8nModelPlan(value);
  if (Object.keys(value).some(key => !Object.hasOwn(normalized, key) && key !== "disposableHarnessWarning") ||
      (Object.hasOwn(value, "disposableHarnessWarning") && typeof value.disposableHarnessWarning !== "boolean") ||
      Object.entries(normalized).some(([key, expected]) => !isDeepStrictEqual(value[key], expected))) {
    throw new TypeError("The private local model plan is invalid.");
  }
  return normalized;
}

export function createLocalN8nModelAcquisitionDockerfile({ installId }) {
  const id = validateInstallId(installId);
  return `FROM ${LOCAL_MODEL_HELPER_IMAGE}
LABEL io.relmio.managed="true" \\
      io.relmio.target="${LOCAL_N8N_MODEL_TARGET}" \\
      io.relmio.install="${id}"
WORKDIR /app
COPY --chown=node:node catalog.mjs acquisition.mjs /app/
USER node
ENTRYPOINT ["node", "/app/acquisition.mjs"]
`;
}

export function createLocalN8nModelDockerignore() {
  return "**\n!Dockerfile.acquisition\n!catalog.mjs\n!acquisition.mjs\n";
}

// VPS markers identify Compose by its hash. Local bootstrap retries compare the file itself.
// Before restart-with-Docker, the same Ollama pin was written with restart: "no".
export function identifyLocalModelRuntime(marker, matches) {
  const current = createLocalN8nModelComposeFile(marker);
  if (matches(current)) return LOCAL_MODEL_RUNTIME_IMAGE;
  const previous = current.replace(LOCAL_MODEL_RUNTIME_IMAGE, PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE);
  if (matches(previous) || matches(previous.replace("restart: unless-stopped", 'restart: "no"'))) {
    return PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE;
  }
  return null;
}

export function createLocalN8nModelComposeFile({ installId, networkName, modelId, hostResources }) {
  const id = validateInstallId(installId);
  const network = validateDockerName(networkName);
  const budget = resourceBudget(getLocalModelDefinition(modelId), hostResources);
  return `services:
  local-model:
    image: ${LOCAL_MODEL_RUNTIME_IMAGE}
    restart: unless-stopped
    init: true
    user: "0:0"
    environment:
      OLLAMA_HOST: "0.0.0.0:11434"
      OLLAMA_NO_CLOUD: "1"
      OLLAMA_NOPRUNE: "1"
      OLLAMA_MODELS: "/root/.ollama/models"
      OLLAMA_CONTEXT_LENGTH: "${budget.contextTokens}"
      OLLAMA_NUM_PARALLEL: "1"
      OLLAMA_MAX_LOADED_MODELS: "1"
      OLLAMA_MAX_QUEUE: "4"
      OLLAMA_KEEP_ALIVE: "1m"
      NVIDIA_VISIBLE_DEVICES: "void"
      CUDA_VISIBLE_DEVICES: "-1"
    volumes:
      - model-cache:/root/.ollama
    networks:
      n8n-shared:
        aliases:
          - ${LOCAL_N8N_MODEL_HOSTNAME}
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    read_only: true
    tmpfs:
      - /tmp:size=256m,mode=1777,nodev,nosuid
    pids_limit: 256
    mem_limit: ${budget.memoryBytes}
    memswap_limit: ${budget.memoryBytes}
    cpus: ${budget.cpus}
    healthcheck:
      test: ["CMD", "/bin/ollama", "list"]
      interval: 10s
      timeout: 5s
      retries: 9
      start_period: 20s
    logging:
      driver: json-file
      options:
        max-size: "1m"
        max-file: "1"
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "${LOCAL_N8N_MODEL_TARGET}"
      io.relmio.install: "${id}"
  acquisition:
    profiles: ["acquisition"]
    image: relmio-n8n-local-model-acquisition-${id}:local
    build:
      context: .
      dockerfile: Dockerfile.acquisition
    restart: "no"
    init: true
    user: "1000:1000"
    networks:
      - n8n-shared
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    read_only: true
    pids_limit: 64
    mem_limit: 268435456
    memswap_limit: 268435456
    cpus: 0.5
    logging:
      driver: json-file
      options:
        max-size: "1m"
        max-file: "1"
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "${LOCAL_N8N_MODEL_TARGET}"
      io.relmio.install: "${id}"
networks:
  n8n-shared:
    external: true
    name: ${JSON.stringify(network)}
volumes:
  model-cache:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "${LOCAL_N8N_MODEL_TARGET}"
      io.relmio.install: "${id}"
`;
}
