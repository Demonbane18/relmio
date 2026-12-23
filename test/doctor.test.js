import { constants as fileConstants } from "node:fs";
import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import test from "node:test";

import { cliMode, runCli } from "../src/cli.js";
import { createCodexComposeFile } from "../src/domain/local-endpoints.js";
import { modelRuntimeNotice, PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE } from "../src/local-model/runtime.js";
import { buildDoctorReport, formatDoctorReport, inspectPublications } from "../src/domain/doctor.js";
import { runDoctor } from "../src/services/doctor.js";

const HOME = resolve("/fixture/home");
const RELMIO_HOME = join(HOME, ".relmio");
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

function samePath(left, right) {
  return relative(resolve(left), resolve(right)) === "";
}

function contained(root, candidate) {
  const fromRoot = relative(resolve(root), resolve(candidate));
  return fromRoot === "" || (fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot));
}

function pathKey(value) {
  const resolved = resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

// Docker and files are fakes. Only reads exist on them: any write or other command fails the test.
async function doctor({ docker = DOCKER, states = {}, snapshots = {}, updates = {}, ports = "", assistantPorts = "", files = {}, nodePatched = true } = {}) {
  const commands = [];
  const openedPaths = [];
  const runProcess = async (spec) => {
    commands.push(spec.args);
    assert.equal(spec.file, "docker");
    assert.equal(spec.args[0], "ps", "the doctor ran a Docker command that is not a read");
    return { code: 0, stdout: spec.args.includes("label=io.relmio.managed=true") ? ports : assistantPorts, stderr: "" };
  };
  const stored = new Map(Object.entries(files).map(([name, text]) => [pathKey(name), text]));
  const fileSystem = {
    async realpath(path) { return resolve(path); },
    async lstat(path) {
      const text = stored.get(pathKey(path));
      if (text !== undefined) {
        return {
          isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false,
          size: Buffer.byteLength(text), dev: 1, ino: 1,
        };
      }
      if ([...stored.keys()].some((name) => contained(path, name))) {
        return { isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false, size: 0, dev: 1, ino: 2 };
      }
      throw missing();
    },
    async readFile(path) {
      const text = stored.get(pathKey(path));
      if (text === undefined) throw missing();
      return text;
    },
    async open(path) {
      openedPaths.push(path);
      const text = stored.get(pathKey(path));
      if (text === undefined) throw missing();
      const stat = {
        isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false,
        size: Buffer.byteLength(text), dev: 1, ino: 1,
      };
      return {
        async stat() { return stat; },
        async read(buffer, offset, length) {
          const bytes = Buffer.from(text);
          const count = Math.min(length, bytes.length);
          bytes.copy(buffer, offset, 0, count);
          return { bytesRead: count };
        },
        async close() {},
      };
    },
  };
  const services = DEFINITIONS.map(([target, label]) => ({
    target, label, managed: Boolean(states[target]), state: states[target] ?? "absent", actions: [],
    snapshot: states[target] ? { ...snapshots[target], auth: { account: { label: SECRET, email: `owner+${SECRET}@example.com` } } } : null,
    ...(updates[target] ? { update: updates[target], snapshot: null } : {}),
  }));
  const report = await runDoctor({
    relmioVersion: "0.25.1", nodeVersion: "24.24.0", nodePatched,
    env: { RELMIO_HOME }, homeDirectory: HOME, platform: "linux", fileSystem, runProcess,
    getDockerStatus: async () => docker,
    getDashboardStatus: async ({ getDockerStatus, onPublicationPlan }) => {
      assert.equal(await getDockerStatus(), docker, "the inventory reuses the doctor's Docker check");
      if (states["codex-chatgpt"] === "healthy") {
        onPublicationPlan("codex-chatgpt", { service: "codex", hostPort: 14500, targetPort: 4500 });
      }
      if (states["xai-grok-build"] === "healthy") {
        onPublicationPlan("xai-grok-build", { service: "grok-build", hostPort: 14502, targetPort: 14502 });
      }
      onPublicationPlan?.("codex-chat", { service: "codex-chat", hostPort: 14501, targetPort: 14501 });
      onPublicationPlan?.("local-n8n-stack", { service: "n8n", hostPort: 5678, targetPort: 5678 });
      return { schemaVersion: 1, docker: {}, services, providers: [] };
    },
  });
  return { report, commands, openedPaths };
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
  assert.match(finding(report, "node_runtime_unpatched").next, /26\.15\.1/u);
});

test("with Docker and nothing installed the doctor runs only its two container reads", async () => {
  const { report, commands } = await doctor();
  assert.deepEqual(codes(report), ["node_runtime_ok", "docker_ok", "connections_none"]);
  assert.equal(commands.length, 2);
  assert.ok(commands.every(args => args[0] === "ps"));
});

test("known and uncertain Docker loopback exposure affect only endpoints and the one-click stack", async () => {
  const loopback = ["codex-chatgpt", "codex-chat", "xai-grok-build", "local-n8n-stack"];
  const states = Object.fromEntries(DEFINITIONS.map(([target]) => [target, "healthy"]));
  for (const [loopbackExposure, code] of [[true, "loopback_exposure"], [null, "loopback_exposure_unknown"], [false, null]]) {
    const { report } = await doctor({
      states, docker: { ...DOCKER, loopbackExposure },
      ports: [
        "codex-chatgpt|codex|127.0.0.1:14500->4500/tcp",
        "codex-chat|codex-chat|127.0.0.1:14501->14501/tcp",
        "xai-grok-build|grok-build|127.0.0.1:14502->14502/tcp",
        "local-n8n-stack|n8n|127.0.0.1:5678->5678/tcp",
      ].join("\n"),
    });
    assert.deepEqual(report.findings.filter(entry => entry.level === "warn").map(entry => [entry.target, entry.code]),
      code ? loopback.map(target => [target, code]) : []);
    assert.deepEqual(report.findings.filter(entry => entry.code === "connection_healthy").map(entry => entry.target),
      Object.keys(states).filter(target => !code || !loopback.includes(target)));
  }
});

test("an interrupted install without a port plan leaves a loopback binding unchecked, not unsafe", async () => {
  const target = "codex-chatgpt";
  const states = { [target]: "staged" };
  const ports = "codex-chatgpt|codex|127.0.0.1:24500->4500/tcp";
  const { report } = await doctor({ states, ports, docker: { ...DOCKER, loopbackExposure: true } });
  assert.equal(finding(report, "published_ports_unchecked")?.level, "warn");
  assert.equal(finding(report, "published_port_unexpected"), undefined);
  assert.equal(finding(report, "loopback_exposure")?.target, target);
  for (const address of ["0.0.0.0", "[::1]"]) {
    const result = await doctor({ states, ports: ports.replace("127.0.0.1", address) });
    assert.equal(finding(result.report, "published_port_unexpected")?.target, target);
  }
});

test("no observed loopback publication means no Docker exposure warning, even with an install marker", async () => {
  const states = { "codex-chatgpt": "staged", "codex-chat": "stopped", "xai-grok-build": "unavailable", "local-n8n-stack": "partial" };
  for (const loopbackExposure of [true, null]) {
    const { report } = await doctor({
      states, docker: { ...DOCKER, loopbackExposure },
      ports: "local-n8n-stack|ngrok|4040/tcp\nxai-grok-build|grok-build|0.0.0.0:14502->14502/tcp",
    });
    assert.equal(codes(report).some(code => code.startsWith("loopback_exposure")), false);
    assert.equal(finding(report, "published_port_unexpected")?.target, "xai-grok-build");
  }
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

test("security rebuilds survive missing version metadata and coexist with stopped and older installs", async () => {
  const { report } = await doctor({
    states: { "n8n-openai-oauth": "healthy", "codex-chat": "stopped", "xai-grok-build": "healthy" },
    snapshots: {
      "n8n-openai-oauth": { securityRebuild: ["codex-ws"] },
      "codex-chat": { securityRebuild: ["node-base", "codex-ws"] },
      "xai-grok-build": { securityRebuild: ["node-base"] },
    },
    files: { [`${RELMIO_HOME}/local/codex-chat/docker-compose.yml`]: compose("RELMIO_PACKAGE_VERSION", "0.24.0") },
  });
  assert.deepEqual(report.findings.filter(({ code }) => code === "security_rebuild_required")
    .map(({ target, level, securityRebuild }) => [target, level, securityRebuild]), [
    ["codex-chat", "warn", ["node-base", "codex-ws"]],
    ["xai-grok-build", "warn", ["node-base"]],
    ["n8n-openai-oauth", "warn", ["codex-ws"]],
  ]);
  // A ChatGPT connection is updated in place; the others are still replaced.
  assert.deepEqual(report.findings.filter(({ code }) => code === "security_rebuild_required")
    .map(({ next }) => /update this connection/u.test(next)), [true, false, true]);
  assert.equal(finding(report, "connection_stopped").target, "codex-chat");
  assert.equal(finding(report, "install_older_version").target, "codex-chat");
  assert.equal(finding(report, "connection_healthy"), undefined);
  assert.doesNotMatch(formatDoctorReport(report), /ZZZZZZZZ/u);
});

test("the model must be ready before a running Ollama container counts as healthy", async () => {
  const target = "n8n-local-model";
  for (const [state, code] of [["missing", "model_missing"], ["failed", "model_failed"],
    ["downloading", "model_downloading"], ["ready", "connection_healthy"]]) {
    const { report } = await doctor({ states: { [target]: "healthy" }, snapshots: { [target]: { model: { state } } } });
    assert.deepEqual(report.findings.filter(entry => entry.target === target).map(entry => [entry.code, entry.level]),
      [[code, state === "ready" ? "ok" : "warn"]]);
  }
});

test("outdated Ollama and withdrawn downloads override healthy and never suggest a blocked retry", async () => {
  const target = "n8n-local-model";
  for (const [state, modelState, withdrawn] of [["healthy", "ready", false], ["healthy", "failed", true], ["partial", "partial", true]]) {
    const snapshot = { model: { state: modelState }, ...modelRuntimeNotice(PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE, withdrawn) };
    const { report } = await doctor({ states: { [target]: state }, snapshots: { [target]: snapshot } });
    assert.equal(finding(report, "model_runtime_outdated").level, "warn");
    assert.equal(Boolean(finding(report, "model_download_unavailable")), withdrawn);
    assert.equal(finding(report, "connection_healthy"), undefined);
    if (modelState === "failed") assert.equal(finding(report, "model_failed").target, target);
    if (withdrawn) assert.doesNotMatch(formatDoctorReport(report), /retry/iu);
  }
});

test("one-click n8n update notices survive both running and stopped stack states", async () => {
  const target = "local-n8n-stack";
  for (const state of ["healthy", "stopped"]) {
    const { report } = await doctor({ states: { [target]: state }, snapshots: { [target]: { n8nUpdateAvailable: true } } });
    assert.equal(finding(report, "n8n_update_available").level, "warn");
    assert.equal(finding(report, "connection_healthy"), undefined);
    assert.equal(Boolean(finding(report, "connection_stopped")), state === "stopped");
  }
});

test("an n8n update that is running or was interrupted is named instead of a vague setup problem", async () => {
  const target = "local-n8n-stack";
  for (const [update, code, next] of [["running", "n8n_update_running", /Wait/u], ["recovery-required", "n8n_update_interrupted", /Recover update/u]]) {
    const { report } = await doctor({ states: { [target]: "partial" }, updates: { [target]: update } });
    assert.equal(finding(report, code).level, "warn", update);
    assert.match(finding(report, code).next, next);
    assert.equal(finding(report, "connection_partial"), undefined, update);
  }
  // Kept backups after a finished update are not a problem to report.
  const { report } = await doctor({ states: { [target]: "partial" }, updates: { [target]: "history" } });
  assert.ok(finding(report, "connection_partial"));
});

test("unexpected publications require containment and the correct boundary, not dashboard removal", async () => {
  const targets = DEFINITIONS.map(([target]) => target);
  const { report } = await doctor({
    states: Object.fromEntries(targets.map(target => [target, "healthy"])),
    snapshots: { "n8n-local-model": { model: { state: "failed" }, ...modelRuntimeNotice(PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE, true) } },
    ports: targets.filter(target => target !== "local-n8n-assistant").map(target => `${target}|app|0.0.0.0:12345->12345/tcp`).join("\n"),
    assistantPorts: "local-n8n-assistant|sandbox|0.0.0.0:12345->12345/tcp",
  });
  for (const target of targets) {
    const entries = report.findings.filter(entry => entry.target === target);
    const failure = entries.find(entry => entry.code === "published_port_unexpected");
    assert.equal(failure?.level, "fail", target);
    assert.equal(entries.some(entry => entry.level === "ok"), false, target);
    for (const entry of entries) assert.doesNotMatch(entry.next, /remove|reinstall|retry/iu, target);
    if (["codex-chatgpt", "codex-chat", "xai-grok-build", "local-n8n-stack"].includes(target)) {
      assert.match(failure.next, /127\.0\.0\.1/u, target);
    } else {
      assert.doesNotMatch(failure.next, /127\.0\.0\.1/u, target);
    }
  }
});

test("one unreadable Docker list does not hide a port exposed in the other list", async () => {
  const { report } = await doctor({ ports: "codex-chat|codex-chat|0.0.0.0:14501->14501/tcp", assistantPorts: "unreadable" });
  assert.equal(finding(report, "published_port_unexpected")?.target, "codex-chat");
  assert.equal(finding(report, "published_ports_unchecked")?.level, "warn");
  assert.equal(finding(report, "connections_none"), undefined);
});

test("a companion publishing a host port fails; loopback endpoints and exposed-only ports pass", async () => {
  const { report } = await doctor({
    states: { "n8n-local-model": "unavailable", "codex-chat": "healthy" },
    ports: [
      "n8n-local-model|local-model|0.0.0.0:11434->11434/tcp",
      "codex-chat|codex-chat|127.0.0.1:14501->14501/tcp",
      "xai-grok-build|grok-build|0.0.0.0:24502->14502/tcp, [::]:24502->14502/tcp",
      "local-n8n-stack|n8n|127.0.0.1:5678->5678/tcp",
      "n8n-openai-oauth|openai-oauth|10531/tcp",
      "|unmanaged|0.0.0.0:9000->9000/tcp",
      "openai-api|retired|0.0.0.0:8000->8000/tcp",
    ].join("\n"),
  });
  const failures = report.findings.filter(({ level }) => level === "fail");
  assert.deepEqual(failures.map(({ code, target }) => [code, target]),
    [["published_port_unexpected", "n8n-local-model"], ["published_port_unexpected", "xai-grok-build"]]);
  assert.equal(failures[0].message, "Local model for n8n publishes a port on this computer that Relmio never opens for it.");
});

test("an install written by an older or newer Relmio is named with its version", async () => {
  const { report } = await doctor({
    states: { "codex-chat": "stopped", "n8n-supergrok-oauth": "healthy", "xai-grok-build": "healthy" },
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
    ["readable", `n8n-openai-oauth|openai-oauth|${SECRET}\n${SECRET}|app|0.0.0.0:1->1/tcp\nn8n-local-model|local-model|0.0.0.0:11434->11434/tcp`],
    ["unreadable", `n8n-local-model|local-model|${SECRET}->11434/tcp`],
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
    assert.deepEqual(calls, [{
      relmioVersion: "0.25.1", nodeVersion: "24.22.1", nodePatched: false,
      env: process.env, platform: process.platform,
    }]);
    const printed = read(output.join("\n"));
    if (typeof printed === "object") {
      assert.equal(printed.schema, 1);
      assert.deepEqual(printed.findings.map(({ code }) => code),
        ["node_runtime_unpatched", "docker_ok", "connection_stopped", "published_port_unexpected"]);
    } else {
      assert.match(printed, /^FAIL {2}Local model for n8n publishes a port/mu);
      assert.ok(printed.includes(finding(report, "published_port_unexpected").next));
    }
  }
});

test("published ports that cannot be read make the check report itself as not done", () => {
  for (const output of ["no separator here", "n8n-local-model|local-model|0.0.0.0:abc->1/tcp", "n8n-local-model|local-model|token->1/tcp"]) {
    assert.throws(() => inspectPublications(output), TypeError, output);
  }
  assert.deepEqual(inspectPublications("codex-chatgpt|codex|:::14500->4500/tcp").unexpected, ["codex-chatgpt"]);
  assert.deepEqual(inspectPublications("local-n8n-assistant|sandbox|0.0.0.0:8080->8080/tcp").unexpected, ["local-n8n-assistant"]);
});

test("only the planned service and exact IPv4 loopback TCP publication pass", () => {
  const target = "codex-chatgpt";
  const plans = new Map([[target, { service: "codex", hostPort: 24500, targetPort: 4500 }]]);
  const valid = "codex-chatgpt|codex|127.0.0.1:24500->4500/tcp";
  assert.deepEqual(inspectPublications(valid, plans), { unexpected: [], loopback: [target], unchecked: false });
  for (const row of [
    valid.replace("24500", "14500"), valid.replace("4500/tcp", "14501/tcp"),
    valid.replace("tcp", "udp"), valid.replace("127.0.0.1", "[::1]"),
    valid.replace("|codex|", "|other|"), `${valid}, 127.0.0.1:24501->4500/tcp`, `${valid}\n${valid}`,
  ]) assert.deepEqual(inspectPublications(row, plans).unexpected, [target], row);
});

test("only older ngrok stacks can publish the inspector on an additional IPv4 loopback port", () => {
  const target = "local-n8n-stack";
  const plan = { service: "n8n", hostPort: 8123, targetPort: 5678, legacyInspector: true };
  const plans = new Map([[target, plan]]);
  const n8n = "local-n8n-stack|n8n|127.0.0.1:8123->5678/tcp";
  const inspector = "local-n8n-stack|ngrok|127.0.0.1:14040->4040/tcp";
  assert.deepEqual(inspectPublications(`${n8n}\n${inspector}`, plans).unexpected, []);
  assert.deepEqual(inspectPublications(`${n8n}\nlocal-n8n-stack|ngrok|4040/tcp`, plans).unexpected, []);
  for (const row of [n8n.replace("8123", "5678"), inspector.replace("ngrok", "sandbox"),
    inspector.replace("127.0.0.1", "0.0.0.0"), inspector.replace("14040", "65536"),
    inspector.replace("4040/tcp", "4041/tcp"), inspector.replace("tcp", "udp"), `${inspector}\n${inspector}`]) {
    assert.deepEqual(inspectPublications(row, plans).unexpected, [target], row);
  }
  plan.legacyInspector = false;
  assert.deepEqual(inspectPublications(inspector, plans).unexpected, [target]);
});

const FOREIGN = "0.1.0-sk-leaked";

test("damaged versions are unknown without exposing arbitrary suffixes in text or JSON", async () => {
  for (const version of [FOREIGN, "0.26.0-rc.secret", "1.2.3+private", "2.3.4-experimental.1-secret", "01.2.3"]) {
    const { report } = await doctor({
      states: { "codex-chat": "healthy" },
      files: { [`${RELMIO_HOME}/local/codex-chat/docker-compose.yml`]: compose("RELMIO_PACKAGE_VERSION", version) },
    });
    assert.equal(finding(report, "install_version_unknown")?.target, "codex-chat");
    for (const text of [JSON.stringify(report), formatDoctorReport(report)]) assert.ok(!text.includes(version));
  }
});

function fileStat(size, { symlink = false, regular = true, ino = 1 } = {}) {
  return {
    isFile: () => regular && !symlink, isDirectory: () => false, isSymbolicLink: () => symlink,
    size, dev: 1, ino,
  };
}

function directoryStat({ symlink = false, ino = 2 } = {}) {
  return {
    isFile: () => false, isDirectory: () => !symlink, isSymbolicLink: () => symlink,
    size: 0, dev: 1, ino,
  };
}

// Inventory is a fake; the filesystem models each change at its read boundary.
async function versionRefusal({ kind, raced = false, ancestor = 2, fallback = false }) {
  const target = "codex-chat";
  const root = join(RELMIO_HOME, "local", target);
  const composePath = join(root, "docker-compose.yml");
  const ancestors = [RELMIO_HOME, join(RELMIO_HOME, "local"), root];
  const foreign = `${compose("RELMIO_PACKAGE_VERSION", kind === "short" ? "0.18.0-experimental.4" : FOREIGN)}${"x".repeat(kind === "large" ? 70_000 : 0)}`;
  const bytes = Buffer.from(foreign);
  const reads = [];
  const lstats = [];
  const opens = [];
  let ancestorLooks = 0;
  let stats = 0;
  let closed = 0;
  let wouldBlock = false;
  const fileSystem = {
    async realpath(path) { return resolve(path); },
    async lstat(path) {
      lstats.push(path);
      if (samePath(path, ancestors[ancestor])) {
        ancestorLooks += 1;
        if (kind === "folder" || (kind === "ancestor" && ancestorLooks > 1)) return directoryStat({ symlink: true, ino: 9 });
        if (kind === "directory-swap" && ancestorLooks > 1) return directoryStat({ ino: 9 });
        return directoryStat();
      }
      if (samePath(path, composePath)) {
        if (kind === "file" && !raced) return fileStat(bytes.length, { symlink: true });
        if (kind === "fifo" && !raced) return fileStat(0, { regular: false });
        return fileStat(kind === "large" && raced ? 32 : bytes.length);
      }
      if (ancestors.some((directory) => samePath(path, directory))) return directoryStat();
      throw missing();
    },
    async readFile(path) {
      reads.push({ path, unbounded: true });
      return foreign;
    },
    async open(path, flags) {
      opens.push({ path, flags });
      const nofollow = !fallback && fileConstants.O_NOFOLLOW && (flags & fileConstants.O_NOFOLLOW) !== 0;
      if (kind === "file" && raced && nofollow) throw Object.assign(new Error("symlink"), { code: "ELOOP" });
      if (kind === "fifo" && raced && fileConstants.O_NONBLOCK && !(flags & fileConstants.O_NONBLOCK)) {
        wouldBlock = true;
        throw new Error("A blocking open would wait for a FIFO writer.");
      }
      return {
        async stat() {
          stats += 1;
          if (kind === "fifo") return fileStat(0, { regular: false });
          if (kind === "file" && raced) return fileStat(bytes.length, { ino: 9 });
          if (kind === "grow" && stats > 1) return fileStat(bytes.length + 1);
          if (kind === "shrink" && stats > 1) return fileStat(bytes.length - 1);
          return fileStat(bytes.length);
        },
        async read(buffer, offset, length, position) {
          reads.push({ path, length, position, allocated: buffer.length });
          const count = Math.min(length, bytes.length - position, kind === "short" ? 7 : Infinity);
          bytes.copy(buffer, offset, position, position + count);
          return { bytesRead: count };
        },
        async close() { closed += 1; },
      };
    },
  };
  const services = DEFINITIONS.map(([serviceTarget, label]) => ({
    target: serviceTarget, label, managed: serviceTarget === target, state: serviceTarget === target ? "healthy" : "absent",
    actions: [], snapshot: null,
  }));
  const report = await runDoctor({
    relmioVersion: "0.25.1", nodeVersion: "24.24.0", nodePatched: true,
    env: { RELMIO_HOME }, homeDirectory: HOME, platform: "linux", fileSystem,
    runProcess: async () => ({ code: 0, stdout: "", stderr: "" }),
    getDockerStatus: async () => DOCKER,
    getDashboardStatus: async () => ({ schemaVersion: 1, docker: {}, services, providers: [] }),
  });
  return { report, reads, lstats, opens, ancestorLooks, root, composePath, stats, closed, wouldBlock };
}

function foreignUnused(report) {
  const output = JSON.stringify(report);
  assert.equal(output.includes(FOREIGN), false);
  assert.equal(output.includes("sk-leaked"), false);
  assert.equal(output.includes("xxxx"), false);
  assert.equal(report.findings.some(({ code }) => code.startsWith("install_")), false);
}

test("a symlinked connection folder is rejected before opening its compose file", async () => {
  const result = await versionRefusal({ kind: "folder" });
  foreignUnused(result.report);
  assert.equal(result.lstats.some((path) => samePath(path, result.root)), true);
  assert.equal(result.opens.length, 0);
  assert.equal(result.reads.length, 0);
});

test("symlinked compose files are rejected, including the Windows no-follow fallback", async () => {
  for (const options of [{ raced: false }, { raced: true }, { raced: true, fallback: true }]) {
    const result = await versionRefusal({ kind: "file", ...options });
    foreignUnused(result.report);
    assert.equal(result.lstats.some((path) => samePath(path, result.composePath)), true);
    assert.equal(result.opens.length, options.raced ? 1 : 0);
    if (options.fallback) {
      assert.equal(result.stats, 1, "the followed leaf reached descriptor identity validation");
      assert.equal(result.closed, 1);
    }
    assert.equal(result.reads.length, 0);
  }
});

test("oversized compose files are rejected both before and after opening", async () => {
  for (const raced of [false, true]) {
    const result = await versionRefusal({ kind: "large", raced });
    foreignUnused(result.report);
    assert.equal(result.lstats.some((path) => samePath(path, result.composePath)), true);
    assert.equal(result.opens.length, raced ? 1 : 0);
    assert.equal(result.stats, raced ? 1 : 0);
    assert.equal(result.closed, raced ? 1 : 0);
    assert.equal(result.reads.length, 0);
  }
});

test("a compose file growing or shrinking during the capped read is rejected", async () => {
  for (const kind of ["grow", "shrink"]) {
    const result = await versionRefusal({ kind });
    foreignUnused(result.report);
    assert.equal(result.opens.length, 1);
    assert.equal(result.reads.length, 1);
    assert.equal(result.stats, 2);
    assert.equal(result.closed, 1);
    assert.ok(result.reads[0].allocated <= 64 * 1024);
    assert.ok(result.reads[0].length <= 64 * 1024);
  }
});

test("an unavailable connection is not opened for a version read", async () => {
  const { report, commands, openedPaths } = await doctor({
    states: { "codex-chat": "unavailable" },
    files: { [`${RELMIO_HOME}/local/codex-chat/docker-compose.yml`]: compose("RELMIO_PACKAGE_VERSION", "0.24.0") },
  });
  assert.equal(report.findings.some(({ code }) => code.startsWith("install_")), false);
  assert.equal(JSON.stringify(report).includes("0.24.0"), false);
  assert.equal(commands.some((args) => args.includes("exec")), false);
  assert.deepEqual(openedPaths, []);
});

const MUTATING = new Set([
  "build", "commit", "cp", "create", "down", "exec", "export", "import", "kill", "load",
  "login", "logout", "pause", "pull", "rename", "restart", "rm", "run", "save", "start",
  "stop", "tag", "unpause", "up",
]);

test("doctor inventory creates nothing and runs nothing inside a container", async (t) => {
  const homeDirectory = await realpath(await mkdtemp(join(tmpdir(), "relmio-doctor-")));
  t.after(() => rm(homeDirectory, { recursive: true, force: true }));
  const relmioHome = join(homeDirectory, ".relmio");
  const installRoot = join(relmioHome, "local", "codex-chatgpt");
  const installId = "a".repeat(32);
  const registrationId = "registration_fixture";
  const projectName = `relmio-codex-chatgpt-${installId}`;
  const dockerHost = "unix:///var/run/docker.sock";
  await mkdir(installRoot, { recursive: true });
  await writeFile(join(relmioHome, ".managed-by-relmio-root.json"), `${JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" })}\n`);
  await writeFile(join(installRoot, ".managed-by-relmio.json"), `${JSON.stringify({
    schemaVersion: 3, target: "codex-chatgpt", port: 14500, dockerHost, installId, projectName,
    registrationId, clientId: "client_fixture",
    ownerHostId: "urn:uuid:22222222-2222-4222-8222-222222222222",
    authBinding: {
      registrationId, clientId: "client_fixture",
      generation: "33333333-3333-4333-8333-333333333333",
      ownerHostId: "urn:uuid:11111111-1111-4111-8111-111111111111",
      ownerRuntimeId: installId,
    },
  })}\n`);
  await writeFile(join(installRoot, "docker-compose.yml"), createCodexComposeFile({
    port: 14500, tokenSha256: "e".repeat(64), installId, registrationId,
  }));
  const commands = [];
  const writes = [];
  const paths = [];
  const seen = (path) => {
    paths.push(path);
    assert.equal(contained(homeDirectory, path), true, path);
  };
  const refuseWrite = async (path) => {
    writes.push(path);
    throw new Error("doctor changed a file");
  };
  const fileSystem = {
    lstat: (path, options) => { seen(path); return lstat(path, options); },
    realpath: (path) => { seen(path); return realpath(path); },
    readFile: (path, encoding) => { seen(path); return readFile(path, encoding); },
    readdir: (path) => { seen(path); return readdir(path); },
    open: async (path, flags) => {
      seen(path);
      if (typeof flags === "string" && /[wa+]/u.test(flags)) return refuseWrite(path);
      if (typeof flags === "number" && (flags & (fileConstants.O_WRONLY | fileConstants.O_RDWR))) return refuseWrite(path);
      return open(path, flags);
    },
    mkdir: refuseWrite,
    writeFile: refuseWrite,
    rm: refuseWrite,
    rename: refuseWrite,
    link: refuseWrite,
    symlink: refuseWrite,
    unlink: refuseWrite,
    chmod: refuseWrite,
  };
  const labels = (extra) => [
    `com.docker.compose.project=${projectName}`, "io.relmio.managed=true",
    "io.relmio.target=codex-chatgpt", `io.relmio.install=${installId}`, extra,
  ].join(",");
  const runProcess = async (spec) => {
    commands.push(spec.args);
    assert.equal(spec.file, "docker");
    assert.equal(spec.args.some((arg) => MUTATING.has(arg)), false, spec.args.join(" "));
    const command = spec.args.join(" ");
    if (command.startsWith("context inspect")) return { code: 0, stdout: `${JSON.stringify(dockerHost)}\n`, stderr: "" };
    if (command.startsWith("ps --all --filter")) {
      return { code: 0, stdout: `${JSON.stringify({ Names: `${projectName}-codex-1`, Labels: labels("com.docker.compose.service=codex") })}\n`, stderr: "" };
    }
    if (command.startsWith("network ls")) {
      return { code: 0, stdout: `${JSON.stringify({ Name: `${projectName}_default`, Labels: labels("com.docker.compose.network=default") })}\n`, stderr: "" };
    }
    if (command.startsWith("volume ls")) {
      const volumes = ["codex-state", "siwc-store", "codex-workspace"].map((name) => JSON.stringify({
        Name: `${projectName}_${name}`, Labels: labels(`com.docker.compose.volume=${name}`),
      }));
      return { code: 0, stdout: `${volumes.join("\n")}\n`, stderr: "" };
    }
    if (command.includes("ps --all --format json codex")) {
      return { code: 0, stdout: JSON.stringify({
        Name: `${projectName}-codex-1`, Service: "codex", State: "running", Health: "healthy",
        Publishers: [{ URL: "127.0.0.1", PublishedPort: 14500, TargetPort: 4500, Protocol: "tcp" }],
      }), stderr: "" };
    }
    if (command.startsWith("ps --filter")) {
      const stdout = command.includes("io.relmio.managed=true") ? "codex-chatgpt|codex|127.0.0.1:14500->4500/tcp" : "";
      return { code: 0, stdout, stderr: "" };
    }
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  const report = await runDoctor({
    relmioVersion: "0.25.1", nodeVersion: "24.24.0", nodePatched: true,
    env: { RELMIO_HOME: relmioHome }, homeDirectory, platform: "linux", fileSystem, runProcess,
  });
  assert.equal(writes.length, 0);
  assert.equal(paths.some((path) => contained(homedir(), path) && !contained(homeDirectory, path)), false);
  assert.equal(paths.some((path) => contained(installRoot, path)), true);
  assert.equal(commands.some((args) => args.includes("exec")), false);
  assert.ok(commands.some((args) => args.includes("codex") && args.includes("ps")), commands.map((args) => args.join(" ")).join("\n"));
  assert.equal(JSON.stringify(report).includes(registrationId), false);
  assert.equal(JSON.stringify(report).includes("client_fixture"), false);
  assert.deepEqual(finding(report, "security_rebuild_required").securityRebuild, ["node-base"]);
  assert.equal(finding(report, "published_port_unexpected"), undefined);
  assert.equal(finding(report, "published_ports_unchecked"), undefined);
  assert.equal(finding(report, "connection_healthy"), undefined);
});

test("ancestor symlinks and directory replacements after the first check are rejected before reading", async () => {
  for (const kind of ["ancestor", "directory-swap"]) {
    for (const ancestor of [0, 1, 2]) {
      const result = await versionRefusal({ kind, ancestor });
      foreignUnused(result.report);
      assert.equal(result.opens.length, 1);
      assert.equal(result.stats, 1, "the opened leaf has the same identity as its lstat");
      assert.equal(result.ancestorLooks, 2, "the changed ancestor reached the second traversal");
      assert.equal(result.reads.length, 0);
      assert.equal(result.closed, 1);
    }
  }
});

test("a FIFO is rejected before reading and a swapped FIFO cannot wait for a writer where nonblocking open exists", async () => {
  for (const raced of [false, true]) {
    const result = await versionRefusal({ kind: "fifo", raced });
    foreignUnused(result.report);
    assert.equal(result.lstats.some((path) => samePath(path, result.composePath)), true);
    assert.equal(result.wouldBlock, false);
    assert.equal(result.opens.length, raced ? 1 : 0);
    assert.equal(result.stats, raced ? 1 : 0);
    assert.equal(result.closed, raced ? 1 : 0);
    assert.equal(result.reads.length, 0);
  }
});

test("short regular-file reads still recover the complete installed version", async () => {
  const result = await versionRefusal({ kind: "short" });
  assert.equal(finding(result.report, "install_older_version")?.installedVersion, "0.18.0-experimental.4");
  assert.ok(result.reads.length > 1);
  assert.equal(result.closed, 1);
  assert.ok(result.reads.every(({ length, allocated }) => length <= 64 * 1024 && allocated <= 64 * 1024));
});
