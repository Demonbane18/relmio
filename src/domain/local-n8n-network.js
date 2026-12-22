import { validateDockerObjectId } from "./local-n8n-sidecar.js";
import { validateDockerName } from "./validation.js";

const MAX_NETWORK_MEMBERS = 100;

export function parseContainerName(value) {
  const normalized = typeof value === "string" && value.startsWith("/")
    ? value.slice(1)
    : value;
  return validateDockerName(normalized);
}

// Every local n8n companion shares this check. It stays apart from the installers so the Claude and
// Grok commands do not load the ChatGPT sidecar's OAuth library.
// Docker reports Compose aliases on the container, not necessarily on the network endpoint.
export async function attestLocalN8nAliases({ network, inspected, aliases, inspect, ownsAlias }) {
  const endpoints = network.Containers;
  if (!endpoints || typeof endpoints !== "object" || Array.isArray(endpoints)) {
    throw new Error("The selected n8n Docker network metadata is invalid.");
  }
  const connectedIds = Object.keys(endpoints);
  if (connectedIds.length > MAX_NETWORK_MEMBERS) {
    throw new Error("The selected n8n Docker network is too large to attest safely.");
  }
  for (const id of connectedIds) {
    validateDockerObjectId(id, "connected container");
    const item = inspected?.Id === id ? inspected : await inspect(id);
    if (item?.Id !== id) throw new Error("A Docker network member changed during inspection.");
    const endpoint = endpoints[id];
    const containerName = parseContainerName(item.Name);
    const endpointName = parseContainerName(endpoint?.Name);
    const memberAliases = item.NetworkSettings?.Networks?.[network.Name]?.Aliases;
    for (const alias of aliases) {
      if ((containerName === alias || endpointName === alias ||
          (Array.isArray(endpoint.Aliases) && endpoint.Aliases.includes(alias)) ||
          (Array.isArray(memberAliases) && memberAliases.includes(alias))) && !ownsAlias(item, alias)) {
        throw new Error("A private n8n Docker network alias has a collision. Nothing was changed.");
      }
    }
  }
}
