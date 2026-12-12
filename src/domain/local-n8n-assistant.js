import { validateLocalDockerHost } from "../infrastructure/local-process.js";
import { validateAssistantSearxngSelection } from "./assistant.js";
import { validateDockerObjectId } from "./local-n8n-sidecar.js";
import { getProviderTargetBinding } from "./provider-lifecycle.js";
import { validateDockerName } from "./validation.js";

export const LOCAL_N8N_ASSISTANT_TARGET = "n8n-ai-assistant";
const BINDING = getProviderTargetBinding(LOCAL_N8N_ASSISTANT_TARGET);

export function createLocalN8nAssistantPlan({
  dockerHost,
  n8nContainerId,
  n8nContainerName,
  dockerNetworkId,
  networkName,
  includeSearxng,
}) {
  return {
    kind: "n8n-assistant",
    target: LOCAL_N8N_ASSISTANT_TARGET,
    // Installs record their plan, so this older label stays as it is.
    label: "n8n AI Assistant tools",
    protocol: BINDING.protocol,
    dockerHost: validateLocalDockerHost(dockerHost),
    n8nContainerId: validateDockerObjectId(
      n8nContainerId,
      "n8n container",
    ),
    n8nContainerName: validateDockerName(n8nContainerName),
    dockerNetworkId: validateDockerObjectId(
      dockerNetworkId,
      "Docker network",
    ),
    networkName: validateDockerName(networkName),
    includeSearxng: validateAssistantSearxngSelection(includeSearxng),
    codeSandbox: true,
    privilegedRunner: true,
    hostPublication: "none",
    managedPath: "~/.relmio/local/n8n-ai-assistant",
    n8nConfigurationRequired: true,
  };
}

export function normalizeLocalN8nAssistantPlan(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("The local n8n Assistant plan is invalid.");
  }
  const normalized = createLocalN8nAssistantPlan({
    dockerHost: value.dockerHost,
    n8nContainerId: value.n8nContainerId,
    n8nContainerName: value.n8nContainerName,
    dockerNetworkId: value.dockerNetworkId,
    networkName: value.networkName,
    includeSearxng: value.includeSearxng,
  });
  for (const [name, expected] of Object.entries(normalized)) {
    if (value[name] !== expected) {
      throw new TypeError("The local n8n Assistant plan is invalid.");
    }
  }
  return normalized;
}
