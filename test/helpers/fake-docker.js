// A stand-in for the Docker CLI on a server. It answers only the read-only
// commands discovery sends, and renders each answer the way Docker renders that
// command's --format template, from a host description. The instance probe's
// environment allowlist is read from the command itself, so a template that
// printed more would make this fake print more too.
//
// host = {
//   dockerVersion?, composeVersion?, hints?: ["podman", ...], fail?: { [prefix]: result | "timeout" },
//   containers: [{ id, name, names?, image, configImage?, state?, project?, service?, workingDir?,
//     swarm?, coolify?, imageId?, running?, networks?: [], cmd?: [], env?: ["KEY=value"] }],
//   networks?: { [name]: { driver?, internal?, attachable?, ingress?, defaultBridge? } },
//   versions?: { [imageId]: "2.50.9" },
// }
const fullId = (id) => id.padEnd(64, "0");
const namesAfterFormat = (command) => command.slice(command.lastIndexOf("' ") + 2).split(" ").filter(Boolean);

function probeAllowlists(command) {
  const lists = [...command.matchAll(/eq \$key((?: "[A-Z0-9_]+")+)\}\}/gu)]
    .map(([, keys]) => [...keys.matchAll(/"([A-Z0-9_]+)"/gu)].map(([, key]) => key));
  if (lists.length !== 3) throw new Error("Unexpected instance probe template.");
  return { values: lists[0], files: lists[1], presence: lists[2] };
}

function renderRecord(container, allow) {
  const lines = [
    `c ${fullId(container.id)}`,
    `name ${JSON.stringify(`/${container.name}`)}`,
    `image ${JSON.stringify(container.imageId ?? `sha256:${"e".repeat(64)}`)}`,
    `running ${container.running ?? (container.state ?? "running") === "running"}`,
    ...(container.networks ?? []).map((network) => `net ${JSON.stringify(network)}`),
    ...(container.cmd ?? []).filter((token) => ["worker", "webhook", "start"].includes(token)).map((token) => `cmd ${token}`),
  ];
  for (const entry of container.env ?? []) {
    const [key, ...rest] = entry.split("=");
    if (allow.values.includes(key)) lines.push(`env ${key} ${JSON.stringify(rest.join("="))}`);
    else if (allow.files.includes(key)) lines.push(`file ${key}`);
    else if (allow.presence.includes(key)) lines.push(`set ${key}`);
  }
  lines.push("end");
  return lines.join("\n");
}

export function fakeDockerHost(host = {}) {
  const containers = host.containers ?? [];
  const calls = [];
  const answer = (command) => {
    const failure = Object.entries(host.fail ?? {}).find(([prefix]) => command.startsWith(prefix))?.[1];
    if (failure === "timeout") {
      throw Object.assign(new Error("The SSH command timed out. Its remote outcome is unknown."), { timedOut: true, remoteOutcomeUnknown: true });
    }
    if (failure) return failure;
    if (command === "docker version --format '{{.Server.Version}}'") return { code: 0, stdout: `${host.dockerVersion ?? "28.3.2"}\n` };
    if (command === "docker compose version --short") return { code: 0, stdout: `${host.composeVersion ?? "2.38.2"}\n` };
    if (command.startsWith("docker ps ") && command.includes("--format '[")) {
      const limit = Number(/--last (\d+)/u.exec(command)?.[1]);
      if (!Number.isInteger(limit) || limit < 1) throw new Error("Expected a bounded container list.");
      // --last includes all states unless filtered. Docker applies filters before the limit.
      const states = new Set([...command.matchAll(/--filter status=(\w+)/gu)].map((match) => match[1]));
      const service = /--filter label=com\.docker\.compose\.service=([\w-]+)/u.exec(command)?.[1];
      const listed = containers.filter((container) => (!states.size || states.has(container.state ?? "running")) &&
        (!service || container.service === service)).slice(0, limit);
      return { code: 0, stdout: listed.map((container) => JSON.stringify([
        container.id, container.state ?? "running", container.image, container.names ?? container.name,
        container.project ?? "", container.service ?? "", container.workingDir ?? "", container.swarm ?? "", container.coolify ?? "",
      ]) + "\n").join("") };
    }
    if (command.startsWith("docker container inspect --format '{{.Id}}|{{.Config.Image}}' ")) {
      const ids = namesAfterFormat(command);
      const found = ids.map((id) => containers.find((container) => container.id === id)).filter(Boolean);
      return { code: found.length === ids.length ? 0 : 1, stdout: found.map((container) => `${fullId(container.id)}|${container.configImage ?? container.image}\n`).join("") };
    }
    if (command.startsWith("[ -x /snap/bin/docker ]")) return { code: 0, stdout: (host.hints ?? []).map((hint) => `hint ${hint}\n`).join("") };
    if (command.startsWith("docker container inspect --format '{{println \"c\" .Id}}")) {
      const allow = probeAllowlists(command);
      const names = namesAfterFormat(command);
      const found = names.map((name) => containers.find((container) => container.name === name)).filter(Boolean);
      return { code: found.length === names.length ? 0 : 1, stdout: found.map((container) => `${renderRecord(container, allow)}\n`).join("") };
    }
    if (command.startsWith("docker network inspect --format ")) {
      return { code: 0, stdout: namesAfterFormat(command).map((name) => {
        const network = host.networks?.[name] ?? {};
        return [name, network.driver ?? (name === "host" ? "host" : name === "none" ? "null" : "bridge"), network.internal === true,
          network.defaultBridge ?? (name === "bridge" ? "true" : ""),
          network.attachable === undefined ? false : network.attachable, network.ingress === undefined ? false : network.ingress]
          .map((value) => JSON.stringify(value)).join("|");
      }).join("\n") };
    }
    if (command.startsWith("docker image inspect --format ")) {
      return { code: 0, stdout: namesAfterFormat(command).map((id) => `${JSON.stringify(id)}|${JSON.stringify(host.versions?.[id] ?? "")}\n`).join("") };
    }
    throw new Error(`Unexpected command: ${command}`);
  };
  return {
    calls,
    get commands() { return calls.map(({ command }) => command); },
    async exec(command, options) {
      calls.push({ command, options });
      return answer(command);
    },
  };
}
