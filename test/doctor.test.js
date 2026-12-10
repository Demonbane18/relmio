import assert from "node:assert/strict";
import test from "node:test";

import { cliMode, runCli } from "../src/cli.js";
import { buildDoctorReport, formatDoctorReport, unexpectedPublications } from "../src/domain/doctor.js";
import { runDoctor } from "../src/services/doctor.js";

const HOME = "/fixture/home";
const RELMIO_HOME = `${HOME}/.relmio`;
const SECRET = `sk-proj-${"Z".repeat(40)}`;
const DOCKER = { dockerAvailable: true, dockerVersion: "29.0.0", composeVersion: "2.40.0", dockerHost: "unix:///var/run/docker.sock" };
// The dashboard inventory's service list, every connection absent unless a state is given.
const DEFINITIONS = [
  ["codex-chatgpt", "Codex (ChatGPT plan)"], ["codex-chat", "Codex Chat adapter"], ["xai-grok-build", "SuperGrok"],
  ["local-n8n-stack", "Local n8n stack"], ["n8n-openai-oauth", "ChatGPT plan sidecar"],
  ["local-n8n-assistant", "AI Assistant tools"], ["n8n-supergrok-oauth", "SuperGrok for n8n"],
  ["n8n-claude-oauth", "Claude for n8n"], ["n8n-local-model", "Local model for n8n"],
];
const compose = (key, version) => `services:\n  app:\n    environment:\n      RELMIO_GATEWAY_TOKEN_SHA256: ${"f".repeat(64)}\n      ${key}: "${version}"\n      OPENAI_API_KEY: ${SECRET}\n`;

function missing() {
  return Object.assign(new Error("missing"), { code: "ENOENT" });
}

// Docker and files are fakes. Only reads exist on them: any write or other command fails the test.
async function doctor({ docker = DOCKER, states = {}, ports = "", files = {}, nodePatched = true } = {}) {
  const commands = [];
  const runProcess = async (spec) => {
    commands.push(spec.args);
    assert.equal(spec.file, "docker");
    assert.equal(spec.args[0], "ps", "the doctor ran a Docker command that is not a read");
    return { code: 0, stdout: spec.args.includes("label=io.relmio.managed=true") ? ports : "", stderr: "" };
  };
  // The doctor joins paths with the host's separator; the fixture keys use forward slashes.
  const key = (path) => path.replace(/^[A-Za-z]:/u, "").replaceAll("\\", "/");
  const fileSystem = {
    async realpath(path) { return path; },
    async lstat(path) {
      if (!Object.hasOwn(files, key(path))) throw missing();
      return { isFile: () => true, isSymbolicLink: () => false, size: files[key(path)].length };
    },
    async readFile(path) {
      if (!Object.hasOwn(files, key(path))) throw missing();
      return files[key(path)];
    },
  };
  const services = DEFINITIONS.map(([target, label]) => ({
    target, label, managed: Boolean(states[target]), state: states[target] ?? "absent", actions: [],
    snapshot: states[target] ? { auth: { account: { label: SECRET, email: `owner+${SECRET}@example.com` } } } : null,
  }));
  const report = await runDoctor({
    relmioVersion: "0.25.1", nodeVersion: "24.24.0", nodePatched,
    env: { RELMIO_HOME }, homeDirectory: HOME, platform: "linux", fileSystem, runProcess,
    getDockerStatus: async () => docker,
    getDashboardStatus: async ({ getDockerStatus }) => {
      assert.equal(await getDockerStatus(), docker, "the inventory reuses the doctor's Docker check");
      return { schemaVersion: 1, docker: {}, services, providers: [] };
    },
  });
  return { report, commands };
}

const codes = ({ findings }) => findings.map(({ code }) => code);
const finding = (report, code) => report.findings.find((entry) => entry.code === code);

test("doctor commands parse only doctor and doctor --json", () => {
  assert.equal(cliMode(["doctor"]), "doctor");
  assert.equal(cliMode(["doctor", "--json"]), "doctor-json");
  for (const args of [["doctor", "--xml"], ["doctor", "--json", "extra"], ["--json", "doctor"], ["doctor", "json"]]) {
    assert.throws(() => cliMode(args), /Unknown Relmio command/u, args.join(" "));
  }
});

test("without Docker the doctor reports it, checks no container and still finishes", async () => {
  const { report, commands } = await doctor({ docker: { dockerAvailable: false }, nodePatched: false });
  assert.deepEqual(codes(report), ["node_runtime_unpatched", "docker_unavailable", "connections_none"]);
  assert.deepEqual(commands, []);
  assert.equal(report.schema, 1);
  assert.match(finding(report, "node_runtime_unpatched").next, /24\.24\.0 or newer/u);
});

test("with Docker and nothing installed the doctor runs only its two container reads", async () => {
  const { report, commands } = await doctor();
  assert.deepEqual(codes(report), ["node_runtime_ok", "docker_ok", "connections_none"]);
  assert.deepEqual(commands, [
    ["ps", "--filter", "label=io.relmio.managed=true", "--format", '{{.Label "io.relmio.target"}}|{{.Ports}}'],
    ["ps", "--filter", "label=io.relmio.ai-assistant.managed=true", "--format", "local-n8n-assistant|{{.Ports}}"],
  ]);
});

test("a healthy connection is ok and a stopped one has a fixed next step", async () => {
  const { report } = await doctor({ states: { "n8n-local-model": "healthy", "n8n-openai-oauth": "stopped" } });
  assert.deepEqual(codes(report), ["node_runtime_ok", "docker_ok", "connection_stopped", "connection_healthy"]);
  assert.deepEqual(
    [finding(report, "connection_healthy").target, finding(report, "connection_healthy").level, finding(report, "connection_healthy").message],
    ["n8n-local-model", "ok", "Local model for n8n is running."],
  );
  const stopped = finding(report, "connection_stopped");
  assert.deepEqual([stopped.target, stopped.level, stopped.next], ["n8n-openai-oauth", "warn", "Run relmio open and check it under Connections."]);
});

test("a companion publishing a host port fails; loopback endpoints and exposed-only ports pass", async () => {
  const { report } = await doctor({
    states: { "n8n-local-model": "unavailable", "codex-chat": "healthy" },
    ports: [
      "n8n-local-model|0.0.0.0:11434->11434/tcp",
      "codex-chat|127.0.0.1:14501->14501/tcp",
      "xai-grok-build|0.0.0.0:24502->14502/tcp, [::]:24502->14502/tcp",
      "local-n8n-stack|127.0.0.1:5678->5678/tcp",
      "n8n-openai-oauth|10531/tcp",
      "|0.0.0.0:9000->9000/tcp",
      "openai-api|0.0.0.0:8000->8000/tcp",
    ].join("\n"),
  });
  const failures = report.findings.filter(({ level }) => level === "fail");
  assert.deepEqual(failures.map(({ code, target }) => [code, target]),
    [["published_port_unexpected", "n8n-local-model"], ["published_port_unexpected", "xai-grok-build"]]);
  assert.equal(failures[0].message, "Local model for n8n publishes a port on this computer that Relmio never opens for it.");
});

test("an install written by an older or newer Relmio is named with its version", async () => {
  const { report } = await doctor({
    states: { "codex-chat": "unavailable", "n8n-supergrok-oauth": "healthy", "xai-grok-build": "healthy" },
    files: {
      [`${RELMIO_HOME}/local/codex-chat/docker-compose.yml`]: compose("RELMIO_PACKAGE_VERSION", "0.24.0"),
      [`${RELMIO_HOME}/local/n8n-supergrok-oauth/docker-compose.yml`]: compose("RELMIO_GATEWAY_VERSION", "0.26.0-rc.1"),
      [`${RELMIO_HOME}/local/xai-grok-build/docker-compose.yml`]: compose("RELMIO_GATEWAY_VERSION", "0.25.1"),
    },
  });
  const older = finding(report, "install_older_version");
  assert.deepEqual([older.target, older.installedVersion, older.level], ["codex-chat", "0.24.0", "warn"]);
  assert.equal(older.message, "Codex Chat adapter was set up by Relmio 0.24.0, an older version.");
  assert.deepEqual([finding(report, "install_newer_version").target, finding(report, "install_newer_version").installedVersion],
    ["n8n-supergrok-oauth", "0.26.0-rc.1"]);
  assert.equal(report.findings.filter(({ code }) => code.startsWith("install_")).length, 2);
});

test("secret-shaped values in Docker output, files and the inventory reach neither output form", async (t) => {
  for (const [name, ports] of [
    ["readable", `n8n-openai-oauth|${SECRET}\n${SECRET}|0.0.0.0:1->1/tcp\nn8n-local-model|0.0.0.0:11434->11434/tcp`],
    ["unreadable", `n8n-local-model|${SECRET}->11434/tcp`],
  ]) {
    await t.test(name, async () => {
      const { report } = await doctor({
        states: { "n8n-openai-oauth": "healthy", "codex-chat": "healthy", "n8n-local-model": "healthy" },
        ports,
        files: { [`${RELMIO_HOME}/local/codex-chat/docker-compose.yml`]: compose("RELMIO_PACKAGE_VERSION", "0.24.0") },
      });
      const outputs = [JSON.stringify(report), formatDoctorReport(report)];
      for (const output of outputs) {
        assert.equal(output.includes("ZZZZZZZZ"), false, name);
        assert.equal(output.includes("f".repeat(64)), false, name);
        assert.equal(output.includes("unix:///"), false, name);
      }
      assert.ok(codes(report).includes(name === "readable" ? "published_port_unexpected" : "published_ports_unchecked"), name);
    });
  }
});

test("relmio doctor exits 0 after a check with problems and prints a versioned report", async () => {
  const report = buildDoctorReport({
    relmioVersion: "0.25.1", nodeVersion: "24.22.1", nodePatched: false, dockerAvailable: true,
    services: [{ target: "n8n-local-model", label: "Local model for n8n", state: "stopped" }],
    publications: ["n8n-local-model"],
  });
  for (const [argumentsList, read] of [[["doctor", "--json"], JSON.parse], [["doctor"], (text) => text]]) {
    const output = [];
    const calls = [];
    const exitCode = await runCli({
      argumentsList, nodeVersion: "24.22.1", log: (line) => output.push(line),
      readPackage: async () => JSON.stringify({ version: "0.25.1" }),
      runDoctor: async (options) => { calls.push(options); return report; },
    });
    assert.equal(exitCode, 0);
    assert.deepEqual(calls, [{ relmioVersion: "0.25.1", nodeVersion: "24.22.1", nodePatched: false }]);
    const printed = read(output.join("\n"));
    if (typeof printed === "object") {
      assert.equal(printed.schema, 1);
      assert.deepEqual(printed.findings.map(({ code }) => code),
        ["node_runtime_unpatched", "docker_ok", "connection_stopped", "published_port_unexpected"]);
    } else {
      assert.match(printed, /^FAIL {2}Local model for n8n publishes a port/mu);
      assert.match(printed, /^ {6}Next: Run relmio open and check it under Connections\.$/mu);
    }
  }
});

test("published ports that cannot be read make the check report itself as not done", () => {
  for (const output of ["no separator here", "n8n-local-model|0.0.0.0:abc->1/tcp", "n8n-local-model|token->1/tcp"]) {
    assert.throws(() => unexpectedPublications(output), TypeError, output);
  }
  assert.deepEqual(unexpectedPublications("codex-chatgpt|[::1]:14500->4500/tcp\ncodex-chatgpt|127.0.0.1:14500->4500/tcp"), []);
  assert.deepEqual(unexpectedPublications("codex-chatgpt|:::14500->4500/tcp"), ["codex-chatgpt"]);
  assert.deepEqual(unexpectedPublications("local-n8n-assistant|0.0.0.0:8080->8080/tcp"), ["local-n8n-assistant"]);
});
