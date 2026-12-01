import assert from "node:assert/strict";
import test from "node:test";

import {
  createInspectContainerImagesCommand,
  createInspectN8nEnabledModulesCommand,
  createInspectNetworkDetailsCommand,
  createInspectNetworksCommand,
  discoverN8n,
  discoverNetworks,
  parseDockerPsOutput,
} from "../src/services/discovery.js";

const VERSION_COMMAND = "docker version --format '{{.Server.Version}}'";
const COMPOSE_COMMAND = "docker compose version --short";
const PS_COMMAND = "docker ps --filter status=running --format '{{json .}}'";
const LABELS_COMMAND = "docker ps --all --format '{{.ID}}|{{.Label \"com.docker.compose.project\"}}|{{.Label \"com.docker.compose.service\"}}'";
const row = (container) => JSON.stringify({ State: "running", ...container });
const n8nImageId = `sha256:${"a".repeat(64)}`;
const imageRow = `image|${JSON.stringify(n8nImageId)}\n`;

const dockerPsOutput = [
  row({ ID: "traefik-id", Image: "traefik", Names: "n8n-traefik-1" }),
  row({ ID: "n8n-id", Image: "docker.n8n.io/n8nio/n8n", Names: "n8n-n8n-1" }),
  row({ ID: "other-id", Image: "ghcr.io/example/worker:latest", Names: "worker-1" }),
].join("\n");

// A string is a successful command's output; an object sets the exit code too.
function createFakeRemote(outputs) {
  const commands = [];

  return {
    commands,
    async exec(command) {
      commands.push(command);
      if (!(command in outputs)) {
        throw new Error(`Unexpected command: ${command}`);
      }
      const output = outputs[command];
      return typeof output === "string"
        ? { stdout: output, stderr: "", code: 0 }
        : { stdout: "", stderr: "", code: 0, ...output };
    },
  };
}

const discover = (ps, { labels = "", ...more } = {}) => discoverN8n(createFakeRemote({
  [VERSION_COMMAND]: "28.3.2\n", [COMPOSE_COMMAND]: "2.38.2\n", [PS_COMMAND]: ps, [LABELS_COMMAND]: labels, ...more,
}));

test("parseDockerPsOutput finds only running official n8n images", () => {
  const containers = parseDockerPsOutput(dockerPsOutput);

  assert.deepEqual(containers, [
    {
      id: "n8n-id",
      image: "docker.n8n.io/n8nio/n8n",
      name: "n8n-n8n-1",
      state: "running",
      composeProject: null,
      n8nSandboxPresent: false,
    },
  ]);
});

test("discoverN8n uses read-only Docker commands", async () => {
  const remote = createFakeRemote({
    [VERSION_COMMAND]: "28.3.2\n",
    [COMPOSE_COMMAND]: "2.38.2\n",
    [PS_COMMAND]: dockerPsOutput,
    [LABELS_COMMAND]: "",
  });

  const result = await discoverN8n(remote);

  assert.equal(result.dockerVersion, "28.3.2");
  assert.equal(result.composeVersion, "2.38.2");
  assert.equal(result.containers[0].name, "n8n-n8n-1");
  assert.equal(Object.hasOwn(result, "noneFoundMessage"), false);
  assert.ok(remote.commands.every((command) => !/\b(stop|restart|rm|exec|run|start|kill|update)\b/.test(command)));
  // Nothing is listed by image ID here, so no container is inspected.
  assert.ok(remote.commands.every((command) => !/\binspect\b/u.test(command)));
});

test("a container Docker lists by image ID is resolved with one inspect of those containers only", async () => {
  const moved = "a1b2c3d4e5f6";
  const foreign = "0f1e2d3c4b5a";
  const gone = "9a8b7c6d5e4f";
  const ps = [
    row({ ID: moved, Image: "3f8a1b2c9d0e", Names: "n8n-n8n-1" }),
    row({ ID: foreign, Image: "sha256:" + "7".repeat(64), Names: "worker-1" }),
    row({ ID: gone, Image: "5e4d3c2b1a09", Names: "n8n-old-1" }),
    row({ ID: "b2c3d4e5f6a7", Image: "n8nio/n8n:1.99.0", Names: "n8n-second-1" }),
  ].join("\n");
  const inspect = createInspectContainerImagesCommand([moved, foreign, gone]);
  assert.equal(inspect, `docker container inspect --format '{{.Id}}|{{.Config.Image}}' ${moved} ${foreign} ${gone}`);
  const remote = createFakeRemote({
    [VERSION_COMMAND]: "28.3.2\n", [COMPOSE_COMMAND]: "2.38.2\n", [PS_COMMAND]: ps, [LABELS_COMMAND]: "",
    // Docker exits non-zero because one container went away; the others still print.
    [inspect]: { code: 1, stdout: `${moved}${"0".repeat(52)}|docker.n8n.io/n8nio/n8n:1.98.2\n${foreign}${"1".repeat(52)}|ghcr.io/example/worker:latest\n` },
  });

  const result = await discoverN8n(remote);

  assert.deepEqual(result.containers.map(({ id, image, name }) => ({ id, image, name })), [
    { id: moved, image: "docker.n8n.io/n8nio/n8n:1.98.2", name: "n8n-n8n-1" },
    { id: "b2c3d4e5f6a7", image: "n8nio/n8n:1.99.0", name: "n8n-second-1" },
  ]);
  assert.deepEqual(remote.commands.filter((command) => /\binspect\b/u.test(command)), [inspect]);
  for (const ids of [[], ["n8n; docker stop n8n"], ["a1b2c3d4e5f6", "--help"], "a1b2c3d4e5f6"]) {
    assert.throws(() => createInspectContainerImagesCommand(ids), /invalid/i);
  }
  // An inspect answer for another container, or with unexpected text, resolves nothing.
  const unresolved = await discover(row({ ID: moved, Image: "3f8a1b2c9d0e", Names: "n8n-n8n-1" }), {
    [createInspectContainerImagesCommand([moved])]: `${foreign}${"0".repeat(52)}|n8nio/n8n\n${moved}${"0".repeat(52)}|n8nio/n8n extra|field\n`,
  });
  assert.deepEqual(unresolved.containers, []);
});

test("the first usable container name is taken and one odd name does not hide the rest", async () => {
  const result = await discover([
    row({ ID: "a1b2c3d4e5f6", Image: "n8nio/n8n", Names: "n8n-main,legacy-alias" }),
    row({ ID: "b2c3d4e5f6a7", Image: "n8nio/n8n", Names: "linked/alias,n8n-linked" }),
    row({ ID: "c3d4e5f6a7b8", Image: "n8nio/n8n", Names: "parent/child" }),
    row({ ID: "d4e5f6a7b8c9", Image: "n8nio/n8n", Names: "n8n-last" }),
  ].join("\n"));

  assert.deepEqual(result.containers.map((container) => container.name), ["n8n-main", "n8n-linked", "n8n-last"]);
});

test("each n8n container reports its Compose project and whether that project runs n8n's sandbox", async () => {
  const result = await discover([
    row({ ID: "a1b2c3d4e5f6", Image: "docker.n8n.io/n8nio/n8n", Names: "n8n-n8n-1" }),
    row({ ID: "b2c3d4e5f6a7", Image: "n8nio/n8n", Names: "solo-n8n-1" }),
    row({ ID: "c3d4e5f6a7b8", Image: "n8nio/n8n", Names: "plain-n8n" }),
    row({ ID: "d4e5f6a7b8c9", Image: "n8nio/n8n", Names: "odd-n8n-1" }),
  ].join("\n"), { labels: [
    "a1b2c3d4e5f6|n8n|n8n",
    // n8n's own sandbox service in the same project; it counts even when stopped.
    "e5f6a7b8c9d0|n8n|sandbox-api",
    "b2c3d4e5f6a7|solo|n8n",
    // A sandbox-api service in another project says nothing about `solo`.
    "f6a7b8c9d0e1|other|sandbox-api",
    "c3d4e5f6a7b8||",
    // Label text that is not a Compose project name is ignored.
    "d4e5f6a7b8c9|Odd Project; id|sandbox-api",
    "not-an-id|n8n|sandbox-api|extra",
  ].join("\n") });

  assert.deepEqual(result.containers.map(({ name, composeProject, n8nSandboxPresent }) => ({ name, composeProject, n8nSandboxPresent })), [
    { name: "n8n-n8n-1", composeProject: "n8n", n8nSandboxPresent: true },
    { name: "solo-n8n-1", composeProject: "solo", n8nSandboxPresent: false },
    { name: "plain-n8n", composeProject: null, n8nSandboxPresent: false },
    { name: "odd-n8n-1", composeProject: null, n8nSandboxPresent: false },
  ]);
});

test("finding no n8n says what was looked for", async () => {
  const result = await discover(row({ ID: "a1b2c3d4e5f6", Image: "ghcr.io/example/custom-n8n", Names: "custom-n8n" }));

  assert.deepEqual(result.containers, []);
  assert.match(result.noneFoundMessage, /running/u);
  assert.match(result.noneFoundMessage, /n8nio\/n8n/u);
  assert.ok(result.noneFoundMessage.length <= 240);
});

test("discoverNetworks validates the container name and prefers proxy", async () => {
  const command = createInspectNetworksCommand("n8n-n8n-1");
  const enabledModulesCommand = createInspectN8nEnabledModulesCommand("n8n-n8n-1");
  const remote = createFakeRemote({
    [command]: "n8n_default\nproxy\n",
    [enabledModulesCommand]: `${imageRow}configured|"core, instance-ai, queue"\n`,
    [createInspectNetworkDetailsCommand(["n8n_default", "proxy"])]: '"n8n_default"|"bridge"|false|""|false|false\n"proxy"|"bridge"|false|""|false|false\n',
  });

  const result = await discoverNetworks(remote, "n8n-n8n-1");

  assert.deepEqual(result.networks, ["n8n_default", "proxy"]);
  assert.equal(result.recommended, "proxy");
  assert.deepEqual(result.instanceAi, { status: "enabled" });
  assert.deepEqual(result.support, {
    n8n_default: { supported: true, reason: null, message: null },
    proxy: { supported: true, reason: null, message: null },
  });
  assert.ok(remote.commands.every((command) => !/\bdocker exec\b/i.test(command)));
  assert.ok(remote.commands.some((command) => command.startsWith("docker inspect n8n-n8n-1 --format")));
  assert.ok(remote.commands.every((command) => !/json \.Config\.Env/i.test(command)));
  assert.ok(remote.commands.every((command) => /^docker (?:inspect|container inspect|network inspect) /u.test(command)));
  assert.throws(
    () => createInspectNetworksCommand("n8n-n8n-1; docker stop n8n"),
    /invalid/i,
  );
  for (const names of [[], ["proxy; docker stop n8n"], ["proxy", "--help"], "proxy"]) {
    assert.throws(() => createInspectNetworkDetailsCommand(names), /invalid/i);
  }
});

test("networks that cannot carry a Relmio container are marked and never recommended over one that can", async () => {
  const networks = async (names, details) => discoverNetworks(createFakeRemote({
    [createInspectNetworksCommand("n8n")]: `${names.join("\n")}\n`,
    [createInspectN8nEnabledModulesCommand("n8n")]: `${imageRow}disabled|"instance-ai"\n`,
    ...(names.length ? { [createInspectNetworkDetailsCommand(names)]: details } : {}),
  }), "n8n");

  const mixed = await networks(["bridge", "backend", "n8n_default", "swarm_net", "ingress", "attachable", "unknown"], [
    '"bridge"|"bridge"|false|"true"|false|false',
    '"backend"|"bridge"|true|""|false|false',
    '"n8n_default"|"bridge"|false|""|false|false',
    '"swarm_net"|"overlay"|false|""|false|false',
    '"ingress"|"overlay"|false|""|true|true',
    '"attachable"|"overlay"|false|""|true|false',
    '"unknown"|"overlay"|false|""|null|null',
  ].join("\n"));
  assert.deepEqual(Object.fromEntries(Object.entries(mixed.support).map(([name, entry]) => [name, entry.reason])),
    { bridge: "default-bridge", backend: "internal", n8n_default: null, swarm_net: "swarm-only", ingress: "swarm-only", attachable: null, unknown: null });
  assert.equal(mixed.recommended, "n8n_default");
  for (const entry of Object.values(mixed.support)) {
    assert.equal(entry.supported, entry.reason === null);
    assert.equal(typeof entry.message, entry.supported ? "object" : "string");
  }

  // proxy is preferred only while it can be used.
  const internalProxy = await networks(["proxy", "edge"], '"proxy"|"bridge"|true|""|false|false\n"edge"|"bridge"|false|""|false|false\n');
  assert.equal(internalProxy.recommended, "edge");
  // With nothing usable the first network is still offered, marked.
  const hostOnly = await networks(["host"], '"host"|"host"|false|""|false|false\n');
  assert.equal(hostOnly.recommended, "host");
  assert.equal(hostOnly.support.host.reason, "host");

  // A failed or unreadable inspect leaves networks unmarked, except Docker's predefined names.
  for (const details of [{ code: 1, stdout: "private-daemon-error" }, "not|the|expected|shape\n{broken", '"elsewhere"|"bridge"|true|""|false|false\n']) {
    const unknown = await networks(["bridge", "none", "backend"], details);
    assert.deepEqual(Object.fromEntries(Object.entries(unknown.support).map(([name, entry]) => [name, entry.reason])),
      { bridge: "default-bridge", none: "none", backend: null });
    assert.equal(unknown.recommended, "backend");
    assert.equal(JSON.stringify(unknown).includes("private-daemon-error"), false);
  }

  const empty = await networks([], "");
  assert.deepEqual([empty.networks, empty.recommended, empty.support], [[], null, {}]);
});

function discoverAssistant({ modules = "", containerVersion, imageVersion, imageId = n8nImageId, fileSetting } = {}) {
  const remote = { async exec(command) {
    if (command === createInspectNetworksCommand("n8n")) return { code: 0, stdout: "" };
    if (/^docker (?:container )?inspect n8n /u.test(command)) {
      const image = command.includes(".Config.Labels")
        ? `version|${JSON.stringify(containerVersion ?? "")}\n`
        : `image|${JSON.stringify(imageId)}\n`;
      const fileBacked = fileSetting && command.includes(fileSetting) ? "file-backed\n" : "";
      return { code: 0, stdout: image + modules + fileBacked };
    }
    if (command.startsWith(`docker image inspect ${n8nImageId} `)) {
      return imageVersion === undefined
        ? { code: 1, stderr: "private-daemon-error" }
        : { code: 0, stdout: JSON.stringify(imageVersion) };
    }
    assert.fail(`Unexpected Docker read: ${command}`);
  } };
  return discoverNetworks(remote, "n8n");
}

test("Assistant discovery relies on the selected image, not the container version label", async () => {
  const older = await discoverAssistant({ containerVersion: "2.50.0", imageVersion: "2.34.0" });
  assert.deepEqual(older.instanceAi, { status: "missing" });
  const stock = await discoverAssistant({ imageVersion: "2.35.0" });
  assert.deepEqual(stock.instanceAi, { status: "enabled" });
  const invalid = await discoverAssistant({ imageId: "n8nio/n8n:latest", imageVersion: "2.50.0" });
  assert.deepEqual(invalid.instanceAi, { status: "unknown" });
});

test("Assistant discovery refuses to attest file-backed module settings without reading them", async () => {
  for (const fileSetting of ["N8N_DISABLED_MODULES_FILE", "N8N_ENABLED_MODULES_FILE"]) {
    const result = await discoverAssistant({
      fileSetting, imageVersion: "2.50.0", modules: 'configured|"instance-ai"\n',
    });
    assert.deepEqual(result.instanceAi, { status: "unknown" }, fileSetting);
  }
});

test("Assistant discovery reports only module availability on older, stock and explicitly disabled n8n", async () => {
  for (const [imageVersion, modules, status] of [
    ["2.34.0", "", "missing"],
    ["2.50.0", "", "enabled"],
    ["2.50.0", 'configured|"other-module"\n', "enabled"],
    ["2.50.0", 'disabled|"core, instance-ai"\n', "disabled"],
    ["2.50.0", 'configured|"instance-ai"\ndisabled|"instance-ai"\n', "disabled"],
    ["2.35.0-rc.1", "", "missing"],
    ["unreadable-version", "", "missing"],
    ["unreadable-version", 'configured|"other-module"\n', "configured"],
    [undefined, "", "missing"],
  ]) {
    const result = await discoverAssistant({ imageVersion, modules });
    assert.deepEqual(result.instanceAi, { status });
  }
});

test("Assistant discovery matches comma-delimited entries without returning raw settings", async () => {
  const enabled = await discoverAssistant({ modules: 'configured|"community-nodes,  instance-ai  , queue"\n' });
  assert.deepEqual(enabled.instanceAi, { status: "enabled" });
  for (const modules of ["core instance-ai", "community-nodes, instance-ai queue", "instance-ai-preview, queue", "queue, instance-ai-extra"]) {
    const result = await discoverAssistant({ modules: `configured|${JSON.stringify(modules)}\n` });
    assert.deepEqual(result.instanceAi, { status: "configured" });
  }
  const result = await discoverAssistant({ modules: 'configured|"instance-ai, unexpected-secret-value"\n' });
  assert.deepEqual(result.instanceAi, { status: "enabled" });
  assert.equal(JSON.stringify(result).includes("unexpected-secret-value"), false);
  await assert.rejects(
    () => discoverAssistant({ modules: 'configured|"instance-ai"\nconfigured|"queue"\n' }),
    /could not be verified/i,
  );
});

test("discovery reports malformed Docker output without exposing raw data", () => {
  assert.throws(
    () => parseDockerPsOutput("{not-json}"),
    /could not understand Docker/i,
  );
});

test("image-ID discovery does not silently truncate the running container list", async () => {
  const ids = Array.from({ length: 40 }, (_, index) => index.toString(16).padStart(12, "0"));
  const ps = ids.map((id, index) => row({ ID: id, Image: "f".repeat(12), Names: `n8n-${index}` })).join("\n");
  const result = await discover(ps, {
    [createInspectContainerImagesCommand(ids)]: ids.map(id => `${id}${"0".repeat(52)}|n8nio/n8n`).join("\n"),
  });
  assert.equal(result.containers.length, ids.length);
  assert.deepEqual(result.containers.map(container => container.id), ids);
  assert.deepEqual(parseDockerPsOutput(row({ ID: ids[0], Image: "n8nio/n8n" })), []);
});
