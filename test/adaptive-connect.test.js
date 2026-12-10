// Host shapes from the adaptive connect design, run through the real connect,
// discovery and probe code over fake SSH and Docker. Each shape checks the
// code a page would lead with, its next-step kind, what Relmio recommends,
// the n8n version line and how many SSH commands the path took.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { CONNECT_CODES } from "../src/domain/connect-codes.js";
import { connectVerified, formatSha256Fingerprint } from "../src/infrastructure/ssh.js";
import { ADMIN_PROBE, LOGIN_PROBE, SUDO_PROBE, administrativeCommand } from "../src/infrastructure/ssh-administration.js";
import { discoverN8n, discoverNetworks } from "../src/services/discovery.js";
import { fakeDockerHost } from "./helpers/fake-docker.js";

const imageId = `sha256:${"a".repeat(64)}`;
const versions = { [imageId]: "2.50.9" };
// The page leads with the first failure, else the first warning, for its flow.
const lead = (findings, flow = "chatgpt") => {
  const shown = findings.filter((item) => item.flows.length === 0 || item.flows.includes(flow));
  return shown.find((item) => item.level === "fail") ?? shown.find((item) => item.level === "warn") ?? shown[0] ?? null;
};

// Discovery, then the probe of the recommended container with its discovered group.
async function check(host) {
  const remote = fakeDockerHost(host);
  const discovery = await discoverN8n(remote);
  const discoverCommands = remote.calls.length;
  const container = discovery.containers.find((item) => item.recommended) ?? null;
  if (!container) return { discovery, discoverCommands, networks: null, probeCommands: 0 };
  const group = discovery.containers.filter((item) => item.composeProject === container.composeProject);
  const networks = await discoverNetworks(remote, container.name, { group });
  return { discovery, discoverCommands, container, networks, probeCommands: remote.calls.length - discoverCommands };
}

const hostingerHost = ({ mainNetworks = ["n8n_default"], workerNetworks = ["n8n_default"] } = {}) => ({
  containers: [
    { id: "a1b2c3d4e5f6", name: "n8n-n8n-1", image: "docker.n8n.io/n8nio/n8n:2.50.9", imageId, project: "n8n", service: "n8n",
      workingDir: "/docker/n8n", networks: mainNetworks,
      env: ["EXECUTIONS_MODE=queue", "N8N_ENCRYPTION_KEY=private-encryption-key", "DB_POSTGRESDB_PASSWORD=private-db-password"] },
    ...[1, 2, 3].map((index) => ({
      id: `b${index}c3d4e5f6a7`, name: `n8n-n8n-worker-${index}`, image: "docker.n8n.io/n8nio/n8n:2.50.9", imageId, project: "n8n",
      service: "n8n-worker", workingDir: "/docker/n8n", networks: workerNetworks, cmd: ["worker"], env: ["EXECUTIONS_MODE=queue"],
    })),
    { id: "c3d4e5f6a7b8", name: "n8n-traefik-1", image: "traefik:v3.1", project: "n8n", service: "traefik", workingDir: "/docker/n8n" },
    { id: "d4e5f6a7b8c9", name: "n8n-postgres-1", image: "postgres:16", project: "n8n", service: "postgres", workingDir: "/docker/n8n" },
  ],
  versions,
});

test("Hostinger queue template: the main n8n and its shared network are picked, in six commands", async () => {
  const result = await check(hostingerHost());
  assert.equal(result.container.name, "n8n-n8n-1");
  assert.equal(result.discovery.platform.id, "hostinger-n8n-template");
  assert.deepEqual(result.discovery.reverseProxy.kinds, ["traefik"]);
  assert.deepEqual([lead(result.discovery.findings).code, lead(result.discovery.findings).next.kind], ["n8n_main_auto_selected", "auto"]);
  assert.equal(result.networks.recommended, "n8n_default");
  assert.equal(result.networks.probe.n8n.line, "2.50");
  assert.deepEqual(result.networks.probe.topology.workers, { found: 3, offRecommendedNetwork: [] });
  assert.equal(lead(result.networks.findings).code, "n8n_agent_reroute");
  assert.equal(lead(result.networks.findings, "supergrok").code, "n8n_version_untested");
  assert.deepEqual([result.discoverCommands, result.probeCommands], [3, 3]);
  assert.ok(result.discoverCommands + result.probeCommands <= 7);
  assert.equal(JSON.stringify(result).match(/private-|\/docker\/n8n/u), null, "no secret value or path reaches a response");
});

test("Hostinger queue template split across networks: the network every worker shares is recommended", async () => {
  const result = await check(hostingerHost({ mainNetworks: ["n8n_default", "proxy"] }));
  assert.equal(result.networks.recommended, "n8n_default");
  const first = lead(result.networks.findings);
  assert.deepEqual([first.code, first.next.kind], ["n8n_queue_worker_off_network", "auto"]);
  assert.match(first.text, /not on proxy/u);
});

test("plain docker run on the default bridge gives the owner the two commands to run", async () => {
  const result = await check({ containers: [{ id: "a1b2c3d4e5f6", name: "n8n", image: "n8nio/n8n:2.40.7", imageId, networks: ["bridge"] }], versions: { [imageId]: "2.40.7" } });
  assert.equal(result.discovery.platform.id, "plain-docker-run");
  assert.equal(result.networks.recommended, "bridge");
  assert.equal(result.networks.probe.n8n.line, "2-legacy");
  const first = lead(result.networks.findings);
  assert.deepEqual([first.code, first.level, first.next.kind, first.next.command],
    ["n8n_network_default_bridge", "fail", "owner", "docker network create relmio-n8n && docker network connect relmio-n8n n8n"]);
  assert.deepEqual([result.discoverCommands, result.probeCommands], [3, 3]);
});

test("CasaOS: the panel is named and its default bridge is explained", async () => {
  const result = await check({ containers: [{ id: "a1b2c3d4e5f6", name: "n8n", image: "n8nio/n8n:2.22.3", imageId, project: "n8n",
    workingDir: "/var/lib/casaos/apps/n8n", networks: ["bridge"] }], versions: { [imageId]: "2.22.3" } });
  assert.equal(result.discovery.platform.id, "casaos");
  assert.deepEqual([lead(result.discovery.findings).code, lead(result.discovery.findings).next.kind], ["n8n_panel_managed", "warn"]);
  assert.equal(lead(result.networks.findings).code, "n8n_network_default_bridge");
  assert.equal(result.networks.probe.n8n.line, "2-legacy");
});

test("Coolify: a panel warning, and the resource network is recommended", async () => {
  const result = await check({ containers: [
    { id: "a1b2c3d4e5f6", name: "n8n-x1", image: "docker.n8n.io/n8nio/n8n:3.5.6", imageId, project: "x1", coolify: "true", networks: ["x1"] },
    { id: "b2c3d4e5f6a7", name: "coolify", image: "ghcr.io/coollabsio/coolify:4.0.0", networks: ["coolify"] },
  ], versions: { [imageId]: "3.5.6" } });
  assert.equal(result.discovery.platform.id, "coolify");
  assert.equal(lead(result.discovery.findings).code, "n8n_panel_managed");
  assert.equal(result.networks.recommended, "x1");
  assert.equal(result.networks.probe.n8n.line, "3");
  assert.equal(result.networks.probe.modules["chat-hub"], "off");
});

test("a stopped n8n: nothing is selectable, and the owner gets a start command", async () => {
  const result = await check({ containers: [{ id: "a1b2c3d4e5f6", name: "n8n-old", image: "n8nio/n8n:2.40.7", state: "exited" }] });
  assert.equal(result.container, undefined);
  const first = lead(result.discovery.findings);
  assert.deepEqual([first.code, first.next.kind, first.next.command], ["n8n_stopped", "owner", "docker start n8n-old"]);
  assert.deepEqual(result.discovery.candidates, [{ name: "n8n-old", image: "n8nio/n8n:2.40.7", state: "exited", reason: "stopped" }]);
  assert.equal(result.discoverCommands, 4, "the hint read joins discovery when nothing runs");
});

test("a derived image is explained, not selected, and needs no hint read", async () => {
  const result = await check({ containers: [{ id: "a1b2c3d4e5f6", name: "n8n-ffmpeg", image: "ghcr.io/acme/n8n-ffmpeg:1" }] });
  assert.deepEqual(result.discovery.containers, []);
  assert.deepEqual([lead(result.discovery.findings).code, lead(result.discovery.findings).next.kind], ["n8n_derived_image", "warn"]);
  assert.equal(result.discoverCommands, 3);
});

test("native n8n beside a working Docker is named from the hint read", async () => {
  const result = await check({ containers: [], hints: ["n8n-process"] });
  assert.deepEqual([lead(result.discovery.findings).code, result.discovery.platform.id], ["n8n_native", "native-n8n"]);
  assert.equal(result.discoverCommands, 4);
});

// Connect-time shapes: the fake wire answers the login and admin probes, and
// the raw sudo check when it is asked.
class Wire extends EventEmitter {
  constructor({ uid = 0, admin = { code: 0, stdout: "" }, sudo } = {}) {
    super();
    Object.assign(this, { uid, admin, sudo, commands: [] });
  }
  connect(config) { queueMicrotask(() => (config.hostVerifier("ab".repeat(32)) ? this.emit("ready") : this.emit("error", new Error("x")))); }
  exec(command, callback) {
    this.commands.push(command);
    const result = command === LOGIN_PROBE ? { code: 0, stdout: `${this.uid}\n` }
      : ["root", "sudo-n"].some((mode) => command === administrativeCommand(ADMIN_PROBE, mode)) ? this.admin
        : command === SUDO_PROBE && this.sudo ? this.sudo : assert.fail(`Unexpected command: ${command}`);
    const channel = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), write: () => true, destroy() {} });
    channel.end = () => queueMicrotask(() => { channel.emit("data", Buffer.from(result.stdout)); channel.emit("close", result.code); });
    callback(null, channel);
  }
  end() {}
}
const request = { host: "fixture.example", port: 22, username: "root", password: "fixture-only", useAgent: false, privilege: "root",
  expectedFingerprint: formatSha256Fingerprint("ab".repeat(32)) };
async function refused(wire, changes = {}) {
  try { await connectVerified({ ...request, ...changes }, { createClient: () => wire }); } catch (error) {
    return { code: error.code, kind: CONNECT_CODES[error.code]?.next.kind, commands: wire.commands.length, message: error.message };
  }
  return assert.fail("Expected the connection to be refused.");
}

test("connect-time shapes: snap Docker, native n8n, no /docker and non-root each get their own code", async () => {
  for (const [exit, code, kind] of [[80, "vps_prereq_docker_snap", "owner"], [85, "n8n_native", "owner"], [83, "vps_prereq_docker_dir_missing", "owner"]]) {
    const result = await refused(new Wire({ admin: { code: exit, stdout: "" } }));
    assert.deepEqual([result.code, result.kind, result.commands], [code, kind, 2], code);
    assert.ok(result.message.length <= 240);
  }
  assert.equal(CONNECT_CODES.vps_prereq_docker_dir_missing.next.command, "sudo install -d -o root -g root -m 0755 /docker");
  const notRoot = await refused(new Wire({ uid: 1000 }));
  assert.deepEqual([notRoot.code, notRoot.kind, notRoot.commands], ["ssh_not_root", "route", 1]);
  const noSudo = await refused(new Wire({ uid: 1000, admin: { code: 1, stdout: "" }, sudo: { code: 1, stdout: "" } }), { username: "ubuntu", privilege: "sudo-n" });
  assert.deepEqual([noSudo.code, noSudo.kind, noSudo.commands], ["vps_prereq_sudo", "route", 3]);
  assert.equal(CONNECT_CODES.vps_prereq_sudo.next.href, "/local");
});
