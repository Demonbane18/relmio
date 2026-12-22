import { CONNECT_CODES, connectError } from "./connect-codes.js";

export const VPS_NETWORK_UNSUPPORTED = "vps_network_unsupported";

const DEFAULT_BRIDGE_OPTION = "com.docker.network.bridge.default_bridge";
const NEXT_STEP = "Attach n8n to a user-defined Docker network, then check again.";
const MESSAGES = Object.freeze({
  "default-bridge": `The selected network is Docker's default bridge. Containers on it cannot find each other by name, so n8n could not reach the Relmio container. ${NEXT_STEP}`,
  host: `The selected network is Docker's host network. It has no container names, so n8n could not reach the Relmio container. ${NEXT_STEP}`,
  none: `The selected network is Docker's none network, which carries no traffic. ${NEXT_STEP}`,
  internal: "Docker marks the selected network as internal. Choose a network with outbound access, then check again.",
  "swarm-only": "The selected network is a Docker Swarm overlay that is not attachable or is reserved for ingress. A standalone Relmio container cannot join it. Choose an attachable, non-ingress network that n8n already uses, or ask your administrator to provide one.",
});

// `network` is one parsed `docker network inspect` record. Docker reserves the
// names bridge, host and none for its predefined networks.
export function describeVpsNetworkSupport(network, { outbound = true } = {}) {
  const name = network?.Name;
  const driver = network?.Driver;
  const reason = name === "bridge" || network?.Options?.[DEFAULT_BRIDGE_OPTION] === "true" ? "default-bridge"
    : driver === "host" || name === "host" ? "host"
      : driver === "null" || name === "none" ? "none"
        : driver === "overlay" && (network.Attachable === false || network.Ingress === true) ? "swarm-only"
          : outbound && network?.Internal === true ? "internal" : null;
  if (reason === null && (typeof driver !== "string" || !driver.trim() ||
      typeof network.Internal !== "boolean" ||
      (driver === "overlay" && (network.Attachable !== true || network.Ingress !== false)))) {
    return Object.freeze({ supported: null, reason: "unverified", message: CONNECT_CODES.n8n_network_unverified.say });
  }
  return Object.freeze({ supported: reason === null, reason, message: reason === null ? null : MESSAGES[reason] });
}

export function assertVpsNetworkSupported(network, options) {
  const { supported, reason, message } = describeVpsNetworkSupport(network, options);
  if (supported === null) throw connectError("vps_docker_read_failed");
  if (!supported) throw Object.assign(new Error(message), { code: VPS_NETWORK_UNSUPPORTED, reason });
}
