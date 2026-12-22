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
import { buildVpsHostReport } from "../src/domain/vps-host-report.js";
import { GUIDE_ERRORS } from "../src/ui/guide/errors.js";
import { describeHostReport } from "../src/ui/ssh-form.js";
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
  // The verified connection carries the Engine version from the server check.
  remote.host = { dockerVersion: "28.3.2" };
  const discovery = await discoverN8n(remote);
  const discoverCommands = remote.calls.length;
  const container = discovery.containers.find((item) => item.recommended) ?? null;
  if (!container) return { discovery, discoverCommands, networks: null, probeCommands: 0 };
  const group = discovery.containers.filter((item) => item.composeProject === container.composeProject);
  const networks = await discoverNetworks(remote, container.name, { group, incomplete: discovery.incomplete });
  return { discovery, discoverCommands, container, networks, probeCommands: remote.calls.length - discoverCommands };
}

const hostingerHost = ({ mainNetworks = ["n8n_default"], workerNetworks = ["n8n_default"], env = [] } = {}) => ({
  containers: [
    { id: "a1b2c3d4e5f6", name: "n8n-n8n-1", image: "docker.n8n.io/n8nio/n8n:2.50.9", imageId, project: "n8n", service: "n8n",
      workingDir: "/docker/n8n", networks: mainNetworks,
      env: ["EXECUTIONS_MODE=queue", "N8N_ENCRYPTION_KEY=private-encryption-key", "DB_POSTGRESDB_PASSWORD=private-db-password", ...env] },
    ...[1, 2, 3].map((index) => ({
      id: `b${index}c3d4e5f6a7`, name: `n8n-n8n-worker-${index}`, image: "docker.n8n.io/n8nio/n8n:2.50.9", imageId, project: "n8n",
      service: "n8n-worker", workingDir: "/docker/n8n", networks: workerNetworks, cmd: ["worker"], env: ["EXECUTIONS_MODE=queue", ...env],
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
  assert.equal(lead(result.networks.findings, "supergrok"), null);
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
  assert.deepEqual([result.discoverCommands, result.probeCommands], [2, 3]);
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

// The Server check the server builds from this discovery and probe for one
// selected network, held to what the page needs: text it can show, a Help
// entry for every code, and info rows at the level the page hides.
const PROBE_ROWS = ["platform", "proxy", "n8n-version", "queue", "ssrf", "modules", "agents"];
// The page's top issue also says what to do next, from its code.
const withNext = (row) => `${row.text} ${CONNECT_CODES[row.code].next.text}`;
function serverCheck({ discovery, container, networks }, networkName = networks?.recommended ?? null) {
  const report = buildVpsHostReport({ identity: { username: "root", loginUid: 0, authentication: "password", privilege: "root" },
    discovery, networks: networks ?? undefined, containerName: container?.name ?? null, networkName });
  for (const row of report.rows) {
    assert.ok(row.text.length > 0 && row.text.length <= 240, `${row.id} is ${row.text.length} characters`);
    if (row.code !== undefined) {
      assert.equal(row.level, "warn", row.id);
      assert.ok(Object.hasOwn(CONNECT_CODES, row.code) && Object.hasOwn(GUIDE_ERRORS.codes, row.code), `${row.code} has a Help entry`);
    } else if (PROBE_ROWS.includes(row.id)) assert.equal(row.level, "pass", `${row.id} without a code is an info row`);
  }
  assert.equal(new Set(report.rows.map((row) => row.id)).size, report.rows.length);
  return {
    text: JSON.stringify(report.rows),
    rows: Object.fromEntries(report.rows.map((row) => [row.id, row])),
    shown: (flow) => describeHostReport(report, flow).issues.map(({ text }) => text),
  };
}

test("Server check shows a selected worker even alongside other warnings", async () => {
  const host = { ...hostingerHost(), versions: { [imageId]: "2.52.3" } };
  host.containers = [host.containers[1]];
  const { rows, shown } = serverCheck(await check(host));
  const warning = Object.values(rows).find(row => row.code === "n8n_selected_is_worker");
  assert.equal(warning?.level, "warn");
  assert.ok(shown("assistant").includes(warning.text));
});

test("an uninspected sixteenth worker prevents a complete queue report", async () => {
  const host = hostingerHost({ mainNetworks: ["n8n_default", "proxy"], workerNetworks: ["n8n_default", "proxy"] });
  for (let index = 4; index <= 16; index++) {
    host.containers.push({ ...host.containers[1], id: index.toString(16).padStart(12, "0"), name: `worker-${index}`,
      networks: index === 16 ? ["n8n_default"] : ["n8n_default", "proxy"] });
  }
  const result = await check(host);
  assert.equal(result.networks.probe.topology.workers.found, 15);
  const { rows, shown } = serverCheck(result);
  assert.equal(rows.queue.code, "n8n_queue_unverified");
  assert.deepEqual(result.networks.probe.topology.sharedNetworks, []);
  assert.equal(rows.ssrf.code, "n8n_ssrf_unverified");
  assert.ok(shown("chatgpt").includes(rows.ssrf.text));
  assert.equal(result.networks.probe.ssrf.protection, "unknown");
});

test("queue mode with no observed workers falls back to proxy without reporting a shared network", async () => {
  const host = hostingerHost({ mainNetworks: ["n8n_default", "proxy"] });
  host.containers = [host.containers[0]];
  host.fail = { "docker network inspect": "timeout" };
  const result = await check(host);
  assert.equal(result.networks.recommended, "proxy");
  assert.deepEqual(result.networks.probe.topology.sharedNetworks, []);
  assert.equal(serverCheck(result).rows.queue.code, "n8n_queue_workers_elsewhere");
});

test("Server check on the Hostinger queue template: hosting facts stay hidden, and each page sees only its own warnings", async () => {
  const host = { ...hostingerHost({ env: ["N8N_SSRF_PROTECTION_ENABLED=true", "N8N_SSRF_ALLOWED_HOSTNAMES=n8n-openai-oauth,hooks.private-allow.example",
    "N8N_DISABLED_MODULES=agents,mcp", "N8N_UNVERIFIED_PACKAGES_ENABLED=false"] }), versions: { [imageId]: "2.52.3" } };
  const { rows, shown, text } = serverCheck(await check(host));
  assert.equal(rows.queue.level, "pass");
  assert.match(rows.queue.text, /\b3 workers\b/u);
  assert.equal(rows.proxy.level, "pass");
  assert.match(rows.proxy.text, /\btraefik\b/u);
  assert.deepEqual(PROBE_ROWS.filter(id => id !== "queue" && id !== "proxy").map(id => rows[id]), [
    { id: "platform", level: "pass", text: "n8n here looks like the Hostinger n8n template.", flows: [] },
    { id: "n8n-version", level: "warn", text: "n8n reports version 2.52.3. Relmio is tested with n8n 2.36 to 2.50 and 3.5 to 3.7.", flows: [], code: "n8n_version_untested" },
    { id: "ssrf", level: "warn", text: "This n8n blocks private addresses, and its allow list lacks n8n-supergrok, relmio-claude, n8n-local-model.",
      flows: ["supergrok", "claude", "local-model"], code: "n8n_ssrf_blocks_relmio" },
    { id: "modules", level: "pass", text: "n8n settings: MCP server off, Chat Hub on, unverified community packages blocked.", flows: [] },
    { id: "agents", level: "warn", text: "The agents module is turned off. The n8n Assistant needs it.", flows: ["assistant"], code: "n8n_agents_module_off" },
  ]);
  const version = withNext(rows["n8n-version"]);
  assert.deepEqual(shown("chatgpt"), [version]);
  assert.deepEqual(shown("supergrok"), [version, rows.ssrf.text]);
  assert.deepEqual(shown("assistant"), [version, rows.agents.text]);
  // No path, environment value, allow-list entry or container ID reaches a row.
  for (const hidden of ["/docker/n8n", "private-", ...host.containers.map(({ id }) => id)]) assert.equal(text.includes(hidden), false, hidden);
});

test("Server check on a split queue: the queue row follows the network the owner selects", async () => {
  const result = await check(hostingerHost({ mainNetworks: ["n8n_default", "proxy"] }));
  const queue = serverCheck(result, "proxy").rows.queue;
  assert.deepEqual([queue.level, queue.flows, queue.code], ["warn", [], "n8n_queue_worker_off_network"]);
  assert.match(queue.text, /\bproxy\b/u);
  assert.equal(serverCheck(result, "n8n_default").rows.queue.level, "pass");
  assert.deepEqual(serverCheck(result).rows.ssrf, { id: "ssrf", level: "pass", text: "This n8n does not block private addresses.", flows: [] });
});

test("Server check warns about a worker off the chosen network even when the execution mode cannot be read", async () => {
  const host = hostingerHost({ mainNetworks: ["n8n_default", "proxy"] });
  for (const container of host.containers) if (container.env) container.env = ["EXECUTIONS_MODE_FILE=/run/secrets/private-mode"];
  const result = await check(host);
  assert.deepEqual([result.networks.probe.topology.mode, result.networks.probe.topology.workers.found], ["unknown", 3]);
  const queue = serverCheck(result, "proxy").rows.queue;
  assert.deepEqual([queue?.level, queue?.code], ["warn", "n8n_queue_worker_off_network"]);
  assert.notEqual(serverCheck(result, "n8n_default").rows.queue?.code, "n8n_queue_worker_off_network");
});

test("Server check with settings in a file and no version label: what could not be read warns, and the path never appears", async () => {
  const { rows, shown, text } = serverCheck(await check({ containers: [{ id: "a1b2c3d4e5f6", name: "n8n", image: "n8nio/n8n:2.40.7", imageId,
    networks: ["n8n_net"], env: ["N8N_CONFIG_FILES=/run/secrets/private-n8n-config"] }] }));
  assert.deepEqual(PROBE_ROWS.map((id) => rows[id]).filter(Boolean), [
    { id: "platform", level: "pass", text: "n8n here looks like a container started with docker run.", flows: [] },
    { id: "n8n-version", level: "warn", text: "Relmio could not read this n8n's version.", flows: [], code: "n8n_version_unknown" },
    { id: "ssrf", level: "warn", text: CONNECT_CODES.n8n_ssrf_unverified.say,
      flows: ["chatgpt", "supergrok", "claude", "local-model"], code: "n8n_ssrf_unverified" },
  ]);
  assert.deepEqual(shown("assistant"), [withNext(rows["n8n-version"])]);
  assert.equal(text.includes("/run/secrets"), false);
});

test("Server check for a lone queue-mode n8n on a tested version: workers elsewhere warn, a complete allow list passes", async () => {
  const { rows } = serverCheck(await check({ containers: [{ id: "a1b2c3d4e5f6", name: "n8n", image: "n8nio/n8n:2.40.7", imageId, networks: ["n8n_net"],
    env: ["EXECUTIONS_MODE=queue", "N8N_SSRF_PROTECTION_ENABLED=true", "N8N_SSRF_ALLOWED_HOSTNAMES=n8n-openai-oauth,n8n-supergrok,relmio-claude,n8n-local-model"] }],
  versions: { [imageId]: "2.40.7" } }));
  assert.deepEqual(["n8n-version", "queue", "ssrf", "modules", "agents"].map((id) => rows[id]), [
    { id: "n8n-version", level: "pass", text: "n8n reports version 2.40.7.", flows: [] },
    { id: "queue", level: "warn", text: CONNECT_CODES.n8n_queue_workers_elsewhere.say, flows: [], code: "n8n_queue_workers_elsewhere" },
    { id: "ssrf", level: "pass", text: "This n8n blocks private addresses, and its allow list includes the Relmio hostnames.", flows: [] },
    { id: "modules", level: "pass", text: "n8n settings: Chat Hub on.", flows: [] },
    undefined,
  ]);
});

test("Server check with nothing selectable names the stopped or custom-image container", async () => {
  const stopped = serverCheck(await check({ containers: [{ id: "a1b2c3d4e5f6", name: "n8n-old", image: "n8nio/n8n:2.40.7", state: "exited" }] }));
  assert.deepEqual(stopped.rows.n8n, { id: "n8n", level: "warn", flows: [], code: "n8n_stopped",
    text: "The n8n container n8n-old (n8nio/n8n:2.40.7) is stopped. Start it, then check again." });
  const derived = serverCheck(await check({ containers: [{ id: "a1b2c3d4e5f6", name: "n8n-ffmpeg", image: "ghcr.io/acme/n8n-ffmpeg:1" }] }));
  assert.deepEqual(derived.rows.n8n, { id: "n8n", level: "warn", flows: [], code: "n8n_derived_image",
    text: "n8n-ffmpeg (ghcr.io/acme/n8n-ffmpeg:1) looks like n8n but does not use the official n8n image." });
  for (const { text } of [stopped, derived]) assert.equal(text.includes("a1b2c3d4e5f6"), false);
});
