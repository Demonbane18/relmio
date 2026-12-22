import assert from "node:assert/strict";
import test from "node:test";

import {
  createImageVersionsCommand,
  createInspectContainerImagesCommand,
  createInspectNetworkDetailsCommand,
  createInstanceProbeCommand,
  discoverN8n,
  discoverNetworks,
} from "../src/services/discovery.js";
import { fakeDockerHost } from "./helpers/fake-docker.js";

const imageId = `sha256:${"a".repeat(64)}`;
const n8n = (fields = {}) => ({ id: "a1b2c3d4e5f6", name: "n8n-n8n-1", image: "docker.n8n.io/n8nio/n8n", imageId, networks: ["n8n_default"], ...fields });
const WRITE_VERBS = /\b(?:stop|restart|rm|exec|run|start|kill|update|create|connect|prune|pull|build|up|down)\b/u;
// Reads that only build a command string: every one validates before anything runs.
const HOSTILE_NAMES = ["n8n; docker stop n8n", "$(id)", "n8n`id`", "n'8n", "n\"8n", "n8n x", "--help", "", "../n8n"];

test("discovery reads Docker three times, each with a 20 second deadline and no write", async () => {
  const remote = fakeDockerHost({ containers: [
    { id: "0f1e2d3c4b5a", name: "n8n-traefik-1", image: "traefik:v3.1" },
    n8n(),
    { id: "b2c3d4e5f6a7", name: "worker-1", image: "ghcr.io/example/worker:latest" },
  ] });

  const result = await discoverN8n(remote);

  assert.equal(result.dockerVersion, "28.3.2");
  assert.equal(result.composeVersion, "2.38.2");
  assert.deepEqual(result.containers, [{
    id: "a1b2c3d4e5f6", image: "docker.n8n.io/n8nio/n8n", name: "n8n-n8n-1", state: "running",
    composeProject: null, n8nSandboxPresent: false, roleHint: "main", manager: "run", recommended: true,
  }]);
  assert.equal(Object.hasOwn(result, "noneFoundMessage"), false);
  assert.deepEqual(result.reverseProxy, { present: true, kinds: ["traefik"] });
  assert.equal(remote.calls.length, 3);
  assert.ok(remote.calls.every(({ options }) => options?.timeoutMs === 20_000));
  assert.ok(remote.commands.every((command) => !WRITE_VERBS.test(command.replace(/--format '.*'/u, ""))));
  // The listing reads labels by name, never Docker's whole row with every label, command and mount.
  assert.ok(remote.commands.every((command) => !command.includes("{{json .}}")));
});

test("200 newer stopped containers cannot crowd out the running main, workers or proxy", async () => {
  const history = Array.from({ length: 200 }, (_, index) => ({
    id: index.toString(16).padStart(12, "0"), name: `old-${index}`, state: "exited", image: "postgres:17",
  }));
  const remote = fakeDockerHost({ containers: [
    ...history,
    n8n({ id: "b2c3d4e5f6a7", name: "worker", project: "n8n", service: "n8n-worker" }),
    n8n({ project: "n8n", service: "n8n" }),
    { id: "c3d4e5f6a7b8", name: "proxy", image: "traefik:v3" },
    { id: "d4e5f6a7b8c9", name: "sandbox", state: "exited", image: "n8nio/sandbox", project: "n8n", service: "sandbox-api" },
  ] });
  remote.host = { dockerVersion: "28.3.2" };
  const result = await discoverN8n(remote);
  assert.deepEqual(result.containers.map(({ name, recommended, n8nSandboxPresent }) => [name, recommended, n8nSandboxPresent]),
    [["worker", false, true], ["n8n-n8n-1", true, true]]);
  assert.deepEqual(result.reverseProxy.kinds, ["traefik"]);
  assert.deepEqual(result.findings.map(({ code }) => code), ["n8n_main_auto_selected"]);
  assert.equal(remote.calls.length, 3);
});

test("a container Docker lists by image ID is resolved with one inspect, and stopped ones are capped at 16", async () => {
  const moved = "a1b2c3d4e5f6";
  const foreign = "0f1e2d3c4b5a";
  const gone = "9a8b7c6d5e4f";
  const inspect = createInspectContainerImagesCommand([moved, foreign, gone]);
  assert.equal(inspect, `docker container inspect --format '{{.Id}}|{{.Config.Image}}' ${moved} ${foreign} ${gone}`);
  // Docker exits non-zero because one container went away; the others still print.
  const remote = fakeDockerHost({ containers: [
    { id: moved, name: "n8n-n8n-1", image: "3f8a1b2c9d0e", configImage: "docker.n8n.io/n8nio/n8n:1.98.2" },
    { id: foreign, name: "worker-1", image: `sha256:${"7".repeat(64)}`, configImage: "ghcr.io/example/worker:latest" },
    { id: "b2c3d4e5f6a7", name: "n8n-second-1", image: "n8nio/n8n:1.99.0" },
  ] });
  const listed = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    const result = await listed(command, options);
    // The third container is listed, then gone before the inspect.
    return command.startsWith("docker ps") ? { ...result, stdout: `${result.stdout}${JSON.stringify([gone, "running", "5e4d3c2b1a09", "n8n-old-1", "", "", "", "", ""])}\n` } : result;
  };
  const result = await discoverN8n(remote);
  assert.deepEqual(result.containers.map(({ id, image, name }) => ({ id, image, name })), [
    { id: moved, image: "docker.n8n.io/n8nio/n8n:1.98.2", name: "n8n-n8n-1" },
    { id: "b2c3d4e5f6a7", image: "n8nio/n8n:1.99.0", name: "n8n-second-1" },
  ]);
  assert.deepEqual(remote.commands.filter((command) => command.includes("{{.Config.Image}}")), [inspect]);
  for (const ids of [[], ["n8n; docker stop n8n"], ["a1b2c3d4e5f6", "--help"], "a1b2c3d4e5f6"]) {
    assert.throws(() => createInspectContainerImagesCommand(ids), /invalid/iu);
  }

  // Every running row listed by image ID resolves. No stopped rows are needed on success.
  const running = Array.from({ length: 40 }, (_, index) => ({ id: index.toString(16).padStart(12, "0"), name: `n8n-${index}`, image: "f".repeat(12), configImage: "n8nio/n8n" }));
  const stopped = Array.from({ length: 20 }, (_, index) => ({ id: (index + 100).toString(16).padStart(12, "0"), name: `old-${index}`, image: "e".repeat(12), configImage: "n8nio/n8n", state: "exited" }));
  const large = fakeDockerHost({ containers: [...running, ...stopped] });
  const many = await discoverN8n(large);
  assert.deepEqual(many.containers.map((container) => container.id), running.map((container) => container.id));
  assert.deepEqual(large.commands.filter((command) => command.includes("{{.Config.Image}}")),
    [createInspectContainerImagesCommand(running.map(({ id }) => id))]);

  const archived = fakeDockerHost({ containers: stopped });
  const inactive = await discoverN8n(archived);
  assert.deepEqual(archived.commands.filter((command) => command.includes("{{.Config.Image}}")),
    [createInspectContainerImagesCommand(stopped.slice(0, 16).map(({ id }) => id))]);
  assert.deepEqual(inactive.containers, []);
  assert.deepEqual(inactive.candidates.map(({ name }) => name), stopped.slice(0, 5).map(({ name }) => name));
});

test("the first usable container name is taken and one odd name does not hide the rest", async () => {
  const result = await discoverN8n(fakeDockerHost({ containers: [
    { id: "a1b2c3d4e5f6", names: "n8n-main,legacy-alias", name: "n8n-main", image: "n8nio/n8n" },
    { id: "b2c3d4e5f6a7", names: "linked/alias,n8n-linked", name: "n8n-linked", image: "n8nio/n8n" },
    { id: "c3d4e5f6a7b8", names: "parent/child", name: "parent-child", image: "n8nio/n8n" },
    { id: "d4e5f6a7b8c9", names: "n8n-last", name: "n8n-last", image: "n8nio/n8n" },
  ] }));
  assert.deepEqual(result.containers.map((container) => container.name), ["n8n-main", "n8n-linked", "n8n-last"]);
});

test("each n8n container reports its Compose project and whether that project runs n8n's sandbox", async () => {
  const result = await discoverN8n(fakeDockerHost({ containers: [
    { id: "a1b2c3d4e5f6", name: "n8n-n8n-1", image: "docker.n8n.io/n8nio/n8n", project: "n8n", service: "n8n" },
    // n8n's own sandbox service in the same project; it counts even when stopped.
    { id: "e5f6a7b8c9d0", name: "n8n-sandbox-api-1", image: "n8nio/sandbox", project: "n8n", service: "sandbox-api", state: "exited" },
    { id: "b2c3d4e5f6a7", name: "solo-n8n-1", image: "n8nio/n8n", project: "solo", service: "n8n" },
    // A sandbox-api service in another project says nothing about `solo`.
    { id: "f6a7b8c9d0e1", name: "other-sandbox-1", image: "n8nio/sandbox", project: "other", service: "sandbox-api" },
    { id: "c3d4e5f6a7b8", name: "plain-n8n", image: "n8nio/n8n" },
    // Label text that is not a Compose project name is ignored.
    { id: "d4e5f6a7b8c9", name: "odd-n8n-1", image: "n8nio/n8n", project: "Odd Project; id", service: "sandbox-api" },
  ] }));
  assert.deepEqual(result.containers.map(({ name, composeProject, n8nSandboxPresent, manager }) => ({ name, composeProject, n8nSandboxPresent, manager })), [
    { name: "n8n-n8n-1", composeProject: "n8n", n8nSandboxPresent: true, manager: "compose" },
    { name: "solo-n8n-1", composeProject: "solo", n8nSandboxPresent: false, manager: "compose" },
    { name: "plain-n8n", composeProject: null, n8nSandboxPresent: false, manager: "run" },
    { name: "odd-n8n-1", composeProject: null, n8nSandboxPresent: false, manager: "run" },
  ]);
});

test("an optional sandbox lookup cannot hide running n8n or erase an observed sandbox", async () => {
  const main = n8n({ project: "app" });
  const known = n8n({ id: "b2c3d4e5f6a7", name: "other", project: "known" });
  const sandbox = { id: "d4e5f6a7b8c9", name: "sandbox", image: "n8nio/sandbox", project: "known", service: "sandbox-api" };
  const history = Array.from({ length: 201 }, (_, index) => ({
    ...sandbox, id: index.toString(16).padStart(12, "0"), name: `old-${index}`, state: "exited",
  }));
  for (const failure of [undefined, "timeout", { code: 1, stdout: "" }, { code: 0, stdout: "bad data" }]) {
    const remote = fakeDockerHost({ containers: [main, known, sandbox, ...history], fail: { "docker ps --all": failure } });
    const { containers } = await discoverN8n(remote);
    assert.deepEqual(containers.map(container => container.n8nSandboxPresent), [null, true]);
    const result = await discoverNetworks(remote, main.name, { group: [containers[0]] });
    assert.equal(result.probe.deployment.sandboxPresent, null);
  }
});

test("finding no n8n keeps the old sentence, explains it with a code and asks once where n8n may be", async () => {
  const remote = fakeDockerHost({ containers: [{ id: "a1b2c3d4e5f6", name: "postgres", image: "postgres:17" }] });
  const result = await discoverN8n(remote);

  assert.deepEqual(result.containers, []);
  assert.match(result.noneFoundMessage, /n8nio\/n8n/u);
  assert.ok(result.noneFoundMessage.length <= 240);
  assert.deepEqual(result.findings.map(({ code, level }) => [code, level]), [["n8n_not_found", "fail"]]);
  assert.equal(remote.calls.length, 5, "a stopped list and a hint read join discovery");
  assert.ok(remote.commands.at(-1).startsWith("[ -x /snap/bin/docker ]"));
});

test("two empty Docker lists mean not found; stopped and custom images explain an empty selection", async () => {
  const empty = await discoverN8n(fakeDockerHost());
  assert.deepEqual(empty.containers, []);
  assert.deepEqual(empty.candidates, []);
  assert.deepEqual(empty.findings.map(({ code }) => code), ["n8n_not_found"]);

  const mixed = await discoverN8n(fakeDockerHost({ containers: [
    n8n({ name: "custom", image: "acme/n8n-ffmpeg" }),
    n8n({ id: "b2c3d4e5f6a7", name: "offline", state: "paused" }),
  ] }));
  assert.deepEqual(mixed.containers, []);
  assert.deepEqual(mixed.candidates.map(({ name, reason }) => [name, reason]), [["offline", "not-running"], ["custom", "derived-image"]]);
  assert.deepEqual(mixed.findings.map(({ code }) => code), ["n8n_not_running", "n8n_derived_image"]);
});

test("a compact running inventory finds renamed n8n after 200 unrelated containers", async () => {
  const containers = Array.from({ length: 205 }, (_, index) => ({
    id: index.toString(16).padStart(12, "0"), name: `pg-${index}`, image: "postgres:17",
  }));
  containers.push(n8n({ name: "workflows", project: "automation", service: "editor" }));
  const result = await discoverN8n(fakeDockerHost({ containers }));
  assert.deepEqual(result.containers.map(item => [item.name, item.composeProject]), [["workflows", "automation"]]);
});

test("all of a selected n8n's networks remain available beyond 32", async () => {
  const names = [...Array.from({ length: 40 }, (_, index) => `private-${index}`), "proxy"];
  const result = await discoverNetworks(fakeDockerHost({ containers: [n8n({ networks: names })] }), "n8n-n8n-1");
  assert.deepEqual(result.networks, names);
  assert.equal(result.recommended, "proxy");
  assert.equal(result.support.proxy.supported, true);
});

test("paused n8n does not get a start command", async () => {
  const result = await discoverN8n(fakeDockerHost({ containers: [n8n({ state: "paused" })] }));
  assert.equal(result.candidates[0].state, "paused");
  assert.equal(result.findings[0].next.command, undefined);
  assert.equal(result.findings[0].code, "n8n_not_running");
});

test("missing or malformed network details cannot outrank a verified network", async () => {
  for (const bad of ["", '"proxy"|"bridge"|"false"|""|false|false', '"proxy"|"overlay"|false|""|null|null',
    '"proxy"|null|true|""|false|false', '"proxy"|"bridge"|false|{}|false|false']) {
    const remote = fakeDockerHost({ containers: [n8n({ networks: ["proxy", "app"] })],
      fail: { "docker network inspect": { code: 0, stdout: `${bad}\n"app"|"bridge"|false|""|false|false` } } });
    const result = await discoverNetworks(remote, "n8n-n8n-1");
    assert.equal(result.support.proxy.supported, null);
    assert.equal(result.recommended, "app");
  }
});

test("incomplete running or stopped inventories cannot attest that n8n is absent", async () => {
  for (const state of ["running", "exited"]) {
    const containers = Array.from({ length: 200 }, (_, index) => ({
      id: index.toString(16).padStart(12, "0"), name: `pg-${index}`, image: "postgres:17", state,
    }));
    const complete = await discoverN8n(fakeDockerHost({ containers }));
    assert.deepEqual(complete.findings.map(({ code }) => code), ["n8n_not_found"]);
    const overflow = state === "running" ? Array.from({ length: 2048 }, (_, index) => ({
      id: index.toString(16).padStart(12, "0"), name: `pg-${index}`, image: "pg", state,
    })) : containers;
    await assert.rejects(() => discoverN8n(fakeDockerHost({ containers: [...overflow, n8n({ state })] })),
      { code: "vps_docker_read_failed" });

    const prefix = state === "running" ? "docker ps --filter status=running" : "docker ps --all";
    const row = JSON.stringify(["a1b2c3d4e5f6", state, "postgres:17", "db", "", "", "", "", ""]);
    const oversized = JSON.stringify(["a1b2c3d4e5f6", state, "postgres:17", "db", "", "", "é".repeat(131072), "", ""]);
    for (const stdout of [`${row}\n{broken`, oversized, "x".repeat(256 * 1024 + 1), `${row}${" ".repeat(256 * 1024)}`]) {
      const remote = fakeDockerHost({ fail: { [prefix]: { code: 0, stdout } } });
      await assert.rejects(() => discoverN8n(remote), { code: "vps_docker_read_failed" });
    }
  }
  for (const failure of ["timeout", { code: 1, stdout: "" }]) {
    await assert.rejects(() => discoverN8n(fakeDockerHost({ fail: { "docker ps --all": failure } })),
      { code: "vps_docker_read_failed" });
  }
});

test("a stopped list cannot offer a running container, and a missing image lookup cannot rule out n8n", async () => {
  const row = JSON.stringify(["a1b2c3d4e5f6", "running", "n8nio/n8n", "wrong-list", "", "", "", "", ""]);
  await assert.rejects(() => discoverN8n(fakeDockerHost({ fail: { "docker ps --all": { code: 0, stdout: row } } })),
    { code: "vps_docker_read_failed" });
  await assert.rejects(() => discoverN8n(fakeDockerHost({
    containers: [n8n({ image: "f".repeat(12) })], fail: { "docker container inspect": { code: 1, stdout: "" } },
  })), { code: "vps_docker_read_failed" });
});

test("Docker that fails, times out or prints nothing usable is reported as one read failure, never an unknown outcome", async () => {
  const listing = "docker ps ";
  for (const failure of [{ code: 1, stdout: "private-daemon-error" }, "timeout", { code: 0, stdout: "{not-json}\nprivate-row\n" }]) {
    const remote = fakeDockerHost({ containers: [n8n()], fail: { [listing]: failure } });
    await assert.rejects(() => discoverN8n(remote), (error) => {
      assert.equal(error.code, "vps_docker_read_failed");
      assert.notEqual(error.remoteOutcomeUnknown, true);
      assert.doesNotMatch(error.message, /private-|outcome/u);
      return true;
    });
  }
  await assert.rejects(() => discoverN8n(fakeDockerHost({ fail: { "docker version": "timeout" } })), (error) => error.code === "vps_docker_read_failed");
});

test("the instance probe takes validated container names only, at most 16", () => {
  for (const name of HOSTILE_NAMES) {
    assert.throws(() => createInstanceProbeCommand(["n8n-n8n-1", name]), /invalid/iu, JSON.stringify(name));
    assert.throws(() => createInspectNetworkDetailsCommand([name]), /invalid/iu, JSON.stringify(name));
  }
  assert.throws(() => createInstanceProbeCommand([]), /invalid/iu);
  assert.throws(() => createInstanceProbeCommand(Array.from({ length: 17 }, (_, index) => `n8n-${index}`)), /invalid/iu);
  for (const ids of [[], ["sha256:abc"], [`sha256:${"a".repeat(64)}; id`], Array.from({ length: 9 }, () => imageId), imageId]) {
    assert.throws(() => createImageVersionsCommand(ids), /invalid/iu);
  }
});

test("the instance formatter omits private data before SSH returns its stdout", async () => {
  const host = fakeDockerHost({ containers: [n8n({
    cmd: ["worker", "private-argument"],
    env: ["EXECUTIONS_MODE=queue", "N8N_ENABLED_MODULES_FILE=/private/modules", "N8N_SSRF_ALLOWED_IP_RANGES=private-ranges",
      "N8N_ENCRYPTION_KEY=private-value", "N8N_DISABLED_MODULES=one=two"],
  })] });
  const command = createInstanceProbeCommand(["n8n-n8n-1"]);
  const { stdout } = await host.exec(command);
  assert.doesNotMatch(stdout, /private|N8N_ENCRYPTION_KEY/u);
  assert.match(stdout, /^env EXECUTIONS_MODE "queue"$/mu);
  assert.match(stdout, /^env N8N_DISABLED_MODULES "one=two"$/mu);
  assert.match(stdout, /^file N8N_ENABLED_MODULES_FILE$/mu);
  assert.match(stdout, /^set N8N_SSRF_ALLOWED_IP_RANGES$/mu);
  // Positive control: an extra print must reach the wire even with unchanged allowlists.
  const unsafe = command.replace("' n8n-n8n-1", "{{range .Config.Env}}{{println .}}{{end}}' n8n-n8n-1");
  assert.match((await host.exec(unsafe)).stdout, /private-value/u);
});

test("discoverNetworks reads the instance in three commands and prefers proxy", async () => {
  const remote = fakeDockerHost({
    containers: [n8n({ networks: ["n8n_default", "proxy"], env: ["N8N_ENABLED_MODULES=core, instance-ai, queue"] })],
    versions: { [imageId]: "2.40.7" },
  });
  const result = await discoverNetworks(remote, "n8n-n8n-1");

  assert.deepEqual(result.networks, ["n8n_default", "proxy"]);
  assert.equal(result.recommended, "proxy");
  assert.deepEqual(result.instanceAi, { status: "enabled" });
  assert.deepEqual(result.support, {
    n8n_default: { supported: true, reason: null, message: null },
    proxy: { supported: true, reason: null, message: null },
  });
  assert.equal(result.probe.n8n.line, "2-legacy");
  assert.equal(remote.calls.length, 3);
  assert.ok(remote.calls.every(({ options }) => options?.timeoutMs === 20_000));
  assert.ok(remote.commands.every((command) => /^docker (?:container inspect|network inspect|image inspect) /u.test(command)));
  for (const name of HOSTILE_NAMES) await assert.rejects(() => discoverNetworks(remote, name), /invalid/iu);
  assert.equal(remote.calls.length, 3, "a refused name runs nothing");
});

test("networks that cannot carry a Relmio container are marked and never recommended over one that can", async () => {
  const networks = (names, details = {}, fail) => discoverNetworks(fakeDockerHost({
    containers: [n8n({ name: "n8n", networks: names })], networks: details,
    ...(fail ? { fail: { "docker network inspect": fail } } : {}),
  }), "n8n");

  const mixed = await networks(["bridge", "backend", "n8n_default", "swarm_net", "ingress", "attachable", "unknown"], {
    backend: { internal: true }, swarm_net: { driver: "overlay", attachable: false },
    ingress: { driver: "overlay", attachable: true, ingress: true }, attachable: { driver: "overlay", attachable: true },
    unknown: { driver: "overlay", attachable: null, ingress: null },
  });
  assert.deepEqual(Object.fromEntries(Object.entries(mixed.support).map(([name, entry]) => [name, entry.reason])),
    { bridge: "default-bridge", backend: "internal", n8n_default: null, swarm_net: "swarm-only", ingress: "swarm-only", attachable: null, unknown: "unverified" });
  assert.equal(mixed.recommended, "n8n_default");
  for (const entry of Object.values(mixed.support)) {
    assert.equal(entry.supported, entry.reason === "unverified" ? null : entry.reason === null);
    assert.equal(typeof entry.message, entry.supported ? "object" : "string");
  }

  // proxy is preferred only while it can be used.
  assert.equal((await networks(["proxy", "edge"], { proxy: { internal: true } })).recommended, "edge");
  // With nothing usable the first network is still offered, marked.
  const hostOnly = await networks(["host"]);
  assert.equal(hostOnly.recommended, "host");
  assert.equal(hostOnly.support.host.reason, "host");

  // A failed or unreadable inspect leaves networks unverified, except Docker's predefined names.
  for (const failure of [{ code: 1, stdout: "private-daemon-error" }, { code: 0, stdout: "not|the|expected|shape\n{broken" }, "timeout"]) {
    const unknown = await networks(["bridge", "none", "backend"], {}, failure);
    assert.deepEqual(Object.fromEntries(Object.entries(unknown.support).map(([name, entry]) => [name, entry.reason])),
      { bridge: "default-bridge", none: "none", backend: "unverified" });
    assert.equal(unknown.recommended, "backend");
    assert.ok(unknown.findings.some(item => item.code === "n8n_network_unverified"));
    assert.equal(JSON.stringify(unknown).includes("private-daemon-error"), false);
  }

  const empty = await networks([]);
  assert.deepEqual([empty.networks, empty.recommended, empty.support], [[], null, {}]);
});

test("a second record cannot replace the selected n8n during an inspection", async () => {
  const main = n8n();
  const { stdout } = await fakeDockerHost({ containers: [main] }).exec(createInstanceProbeCommand([main.name]));
  const remote = fakeDockerHost({ fail: { "docker container inspect": { code: 0, stdout: stdout + stdout } } });
  await assert.rejects(() => discoverNetworks(remote, main.name), { code: "vps_docker_read_failed" });
});

test("duplicate network rows remain unverified in either order, without losing other networks", async () => {
  const normal = '"proxy"|"bridge"|false|""|false|false';
  const internal = '"proxy"|"bridge"|true|""|false|false';
  for (const rows of [[internal, normal], [normal, internal], [normal, normal, normal]]) {
    const stdout = [...rows, '"app"|"bridge"|false|""|false|false'].join("\n");
    const remote = fakeDockerHost({ containers: [n8n({ networks: ["proxy", "app"] })],
      fail: { "docker network inspect": { code: 0, stdout } } });
    const result = await discoverNetworks(remote, "n8n-n8n-1");
    assert.equal(result.support.proxy.supported, null);
    assert.equal(result.recommended, "app");
  }
});

test("only a missing selected container, not a failed or unreadable inspect, proves removal", async () => {
  for (const failure of [
    { code: 1, stdout: "", stderr: "Cannot connect to the Docker daemon" },
    { code: 1, stdout: "", stderr: "Error: No such container: peer" },
    { code: 0, stdout: "malformed" },
  ]) {
    const remote = fakeDockerHost({ fail: { "docker container inspect": failure } });
    await assert.rejects(() => discoverNetworks(remote, "main"), { code: "vps_docker_read_failed" });
  }
  const missing = { code: 1, stdout: "", stderr: "Error response from daemon: No such container: main\n" };
  await assert.rejects(() => discoverNetworks(fakeDockerHost({ fail: { "docker container inspect": missing } }), "main"),
    { code: "vps_selection_stale" });
});

for (const [kind, changes] of [
  ["missing", null],
  ["stopped", { running: false }],
  ["paused", { running: true, state: "paused" }],
  ["restarting", { running: true, state: "restarting" }],
  ["replaced", { id: "c3d4e5f6a7b8" }],
  ["oversized", { env: ["N8N_ENABLED_MODULES=" + "x".repeat(70 * 1024)] }],
]) {
  test(`${kind} peers cannot override the selected record or count toward worker coverage`, async () => {
    const main = n8n({ name: "main", project: "app", networks: ["app", "proxy"], env: ["EXECUTIONS_MODE=queue"] });
    const worker = n8n({ id: "b2c3d4e5f6a7", name: "worker", project: "app", service: "worker",
      cmd: ["worker"], networks: ["app"], env: ["N8N_SSRF_PROTECTION_ENABLED=true"] });
    const remote = fakeDockerHost({ containers: [main, worker], versions: { [imageId]: "2.40.7" } });
    const { containers: group } = await discoverN8n(remote);
    if (changes) Object.assign(worker, changes);
    else worker.name = "gone";
    const result = await discoverNetworks(remote, main.name, { group });
    assert.equal(result.instanceAi.status, "enabled");
    assert.equal(result.recommended, "proxy");
    assert.equal(result.probe.ssrf.protection, "unknown");
    assert.equal(result.probe.ssrf.relmioHostsAllowed, null);
    assert.ok(result.findings.some(item => item.code === "n8n_ssrf_unverified"));
    assert.equal(result.probe.topology.workers.found, 0);
    assert.deepEqual(result.probe.topology.sharedNetworks, []);
    assert.ok(result.findings.some(item => item.code === "n8n_queue_unverified"));
    assert.ok(!result.findings.some(item => item.code === "n8n_queue_workers_elsewhere"));
  });
}

test("a selection that is gone, stopped or replaced since discovery is stale", async () => {
  const group = [{ id: "a1b2c3d4e5f6", name: "n8n-n8n-1", composeProject: null }];
  const stale = (containers) => assert.rejects(() => discoverNetworks(fakeDockerHost({ containers }), "n8n-n8n-1", { group }),
    (error) => error.code === "vps_selection_stale");
  await stale([]);
  await stale([n8n({ running: false })]);
  for (const state of ["paused", "restarting"]) await stale([n8n({ running: true, state })]);
  await stale([n8n({ id: "0f0f0f0f0f0f" })]);
  assert.equal((await discoverNetworks(fakeDockerHost({ containers: [n8n()] }), "n8n-n8n-1", { group })).networks[0], "n8n_default");
});

function assistant({ env = [], version, image = imageId } = {}) {
  return discoverNetworks(fakeDockerHost({
    containers: [n8n({ name: "n8n", networks: [], imageId: image, env })],
    versions: version === undefined ? {} : { [imageId]: version },
  }), "n8n");
}

test("Assistant discovery relies on the selected image's own version", async () => {
  assert.deepEqual((await assistant({ version: "2.34.0" })).instanceAi, { status: "missing" });
  assert.deepEqual((await assistant({ version: "2.35.0" })).instanceAi, { status: "enabled" });
  assert.deepEqual((await assistant({ image: "n8nio/n8n:latest", version: "2.50.0" })).instanceAi, { status: "unknown" });
});

test("Assistant discovery refuses to attest file-backed module settings without reading them", async () => {
  for (const file of ["N8N_DISABLED_MODULES_FILE", "N8N_ENABLED_MODULES_FILE"]) {
    const result = await assistant({ version: "2.50.0", env: ["N8N_ENABLED_MODULES=instance-ai", `${file}=/run/secrets/private-modules`] });
    assert.deepEqual(result.instanceAi, { status: "unknown" }, file);
    assert.equal(JSON.stringify(result).includes("private-modules"), false);
  }
});

test("Assistant discovery reports only module availability on older, stock and explicitly disabled n8n", async () => {
  for (const [version, env, status] of [
    ["2.34.0", [], "missing"],
    ["2.50.0", [], "enabled"],
    ["2.50.0", ["N8N_ENABLED_MODULES=other-module"], "enabled"],
    ["2.50.0", ["N8N_DISABLED_MODULES=core, instance-ai"], "disabled"],
    ["2.50.0", ["N8N_ENABLED_MODULES=instance-ai", "N8N_DISABLED_MODULES=instance-ai"], "disabled"],
    ["2.35.0-rc.1", [], "missing"],
    ["unreadable-version", [], "missing"],
    ["unreadable-version", ["N8N_ENABLED_MODULES=other-module"], "configured"],
    [undefined, [], "missing"],
  ]) {
    assert.deepEqual((await assistant({ version, env })).instanceAi, { status }, `${version} ${env}`);
  }
});

test("Assistant discovery matches comma-delimited entries without returning raw settings", async () => {
  assert.deepEqual((await assistant({ env: ["N8N_ENABLED_MODULES=community-nodes,  instance-ai  , queue"] })).instanceAi, { status: "enabled" });
  for (const modules of ["core instance-ai", "community-nodes, instance-ai queue", "instance-ai-preview, queue", "queue, instance-ai-extra"]) {
    assert.deepEqual((await assistant({ env: [`N8N_ENABLED_MODULES=${modules}`] })).instanceAi, { status: "configured" });
  }
  const result = await assistant({ env: ["N8N_ENABLED_MODULES=instance-ai, unexpected-secret-value"] });
  assert.deepEqual(result.instanceAi, { status: "enabled" });
  assert.equal(JSON.stringify(result).includes("unexpected-secret-value"), false);
  // A setting given twice cannot be attested; the Assistant stays refused and other flows go on.
  const twice = await assistant({ version: "2.50.0", env: ["N8N_ENABLED_MODULES=instance-ai", "N8N_ENABLED_MODULES=queue"] });
  assert.deepEqual(twice.instanceAi, { status: "unknown" });
});
