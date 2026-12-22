// A stand-in for the Docker CLI on a server. It answers only the read-only
// commands discovery sends, and renders each answer the way Docker renders that
// command's --format template, from a host description. Only the instance
// probe evaluates the template; the other commands have fixed responses.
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

// Interpret the small Docker Go-template subset used by the instance check.
// Keep the values, conditions and print expressions in the real template.
// An unsupported expression must fail the test, never silently suppress output.
const functions = {
  println: (...args) => `${args.join(" ")}\n`,
  json: value => JSON.stringify(value),
  eq: (value, ...choices) => choices.includes(value),
  split: (value, delimiter) => value.split(delimiter),
  join: (values, delimiter) => values.join(delimiter),
  slice: (values, start) => values.slice(start),
  index: (values, index) => values[index],
};

function expression(text, scope) {
  const tokens = text.match(/"[^"]*"|[()]|[^\s()]+/gu);
  let position = 0;
  function call() {
    const name = tokens[position++];
    if (!Object.hasOwn(functions, name)) throw new Error(`Unsupported template function: ${name}`);
    const args = [];
    while (position < tokens.length && tokens[position] !== ")") {
      const token = tokens[position++];
      if (token === "(") {
        args.push(call());
        if (tokens[position++] !== ")") throw new Error("Unclosed template expression.");
      } else if (Object.hasOwn(scope, token)) args.push(scope[token]);
      else args.push(JSON.parse(token));
    }
    return functions[name](...args);
  }
  const result = call();
  if (position !== tokens.length) throw new Error("Unexpected template expression.");
  return result;
}

function probeFormatter(command) {
  const template = command.split("'")[1];
  const stack = [[]];
  for (const action of template.slice(2, -2).split("}}{{")) {
    if (action === "end") { stack.pop(); continue; }
    const node = { action };
    stack.at(-1).push(node);
    if (/^(?:range|if) /u.test(action)) stack.push(node.body = []);
  }
  if (stack.length !== 1) throw new Error("Unbalanced probe template.");

  function render(nodes, scope, active = true) {
    let output = "";
    for (const { action, body } of nodes) {
      if (action.startsWith("else if ")) {
        if (active) break;
        active = expression(action.slice(8), scope);
      } else if (active) {
        if (action.startsWith("range ")) {
          const [field, binding] = action.slice(6).split(" := ").reverse();
          for (const [key, value] of Object.entries(scope[field])) {
            const local = { ...scope, ".": value };
            if (binding) local[binding.split(",")[0]] = key;
            output += render(body, local);
          }
        } else if (action.startsWith("if ")) output += render(body, scope, expression(action.slice(3), scope));
        else if (action.startsWith("$")) {
          const [key, value] = action.split(" := ");
          scope[key] = expression(value, scope);
        } else output += expression(action, scope);
      }
    }
    return output;
  }

  return container => render(stack[0], {
    ".Id": fullId(container.id), ".Name": `/${container.name}`, ".Image": container.imageId ?? `sha256:${"e".repeat(64)}`,
    ".State.Status": container.state ?? (container.running === false ? "exited" : "running"),
    ".NetworkSettings.Networks": Object.fromEntries((container.networks ?? []).map(name => [name, {}])),
    ".Config.Cmd": container.cmd ?? [], ".Config.Env": container.env ?? [],
  });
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
        container.project ?? "", container.service ?? "",
        ...(command.includes("com.docker.compose.project.working_dir") ? [container.workingDir ?? "", container.swarm ?? "", container.coolify ?? ""] : []),
      ]) + "\n").join("") };
    }
    if (command.startsWith("docker container inspect --format '{{.Id}}|{{.Config.Image}}' ")) {
      const ids = namesAfterFormat(command);
      const found = ids.map((id) => containers.find((container) => container.id === id)).filter(Boolean);
      return { code: found.length === ids.length ? 0 : 1, stdout: found.map((container) => `${fullId(container.id)}|${container.configImage ?? container.image}\n`).join("") };
    }
    if (command.startsWith("[ -x /snap/bin/docker ]")) return { code: 0, stdout: (host.hints ?? []).map((hint) => `hint ${hint}\n`).join("") };
    if (command.startsWith("docker container inspect --format '{{println \"c\" .Id}}")) {
      const format = probeFormatter(command);
      const names = namesAfterFormat(command);
      const found = names.map((name) => containers.find((container) => container.name === name)).filter(Boolean);
      const missing = names.filter(name => !found.some(container => container.name === name));
      return { code: missing.length ? 1 : 0, stdout: found.map(format).join("\n"),
        stderr: missing.map(name => `Error: No such container: ${name}\n`).join("") };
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
