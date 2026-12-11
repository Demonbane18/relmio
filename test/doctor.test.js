import { constants as fileConstants } from "node:fs";
import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { cliMode, runCli } from "../src/cli.js";
import { createCodexComposeFile } from "../src/domain/local-endpoints.js";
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
      const normalized = key(path);
      if (Object.hasOwn(files, normalized)) {
        return {
          isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false,
          size: Buffer.byteLength(files[normalized]), dev: 1, ino: 1,
        };
      }
      if (Object.keys(files).some((name) => name.startsWith(`${normalized}/`))) {
        return { isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false, size: 0, dev: 1, ino: 2 };
      }
      throw missing();
    },
    async readFile(path) {
      if (!Object.hasOwn(files, key(path))) throw missing();
      return files[key(path)];
    },
    async open(path) {
      const text = files[key(path)];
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

const FOREIGN = "0.1.0-sk-leaked";

function fileStat(size, { symlink = false, ino = 1 } = {}) {
  return {
    isFile: () => !symlink, isDirectory: () => false, isSymbolicLink: () => symlink,
    size, dev: 1, ino,
  };
}

function directoryStat({ symlink = false, ino = 2 } = {}) {
  return {
    isFile: () => false, isDirectory: () => !symlink, isSymbolicLink: () => symlink,
    size: 0, dev: 1, ino,
  };
}

function composeHandle(text, stat, { grow = false } = {}) {
  let checks = 0;
  const bytes = Buffer.from(text);
  return {
    async stat() {
      checks += 1;
      return grow && checks > 1 ? fileStat(bytes.length, { ino: 9 }) : stat;
    },
    async read(buffer, offset, length) {
      const count = Math.min(length, bytes.length);
      bytes.copy(buffer, offset, 0, count);
      return { bytesRead: grow ? bytes.length : count };
    },
    async close() {},
  };
}

// Inventory is still a fake. The filesystem is the boundary under test.
async function versionRefusal({ kind, raced = false }) {
  const target = "codex-chat";
  const root = `${RELMIO_HOME}/local/${target}`;
  const composePath = `${root}/docker-compose.yml`;
  const foreign = `${compose("RELMIO_PACKAGE_VERSION", FOREIGN)}${"x".repeat(kind === "large" ? 70_000 : 0)}`;
  const reads = [];
  const fileSystem = {
    async realpath(path) { return path; },
    async lstat(path) {
      const normalized = path.replaceAll("\\", "/");
      if (kind === "folder" && normalized === root) return directoryStat({ symlink: true, ino: 3 });
      if (normalized === composePath) {
        if (kind === "file" && !raced) return fileStat(foreign.length, { symlink: true, ino: 4 });
        if (kind === "large" && !raced) return fileStat(foreign.length, { ino: 4 });
        return fileStat(32, { ino: 1 });
      }
      if ([RELMIO_HOME, `${RELMIO_HOME}/local`, root].includes(normalized)) return directoryStat();
      throw missing();
    },
    async readFile(path) {
      reads.push(path);
      return foreign;
    },
    async open(path, flags) {
      reads.push(`open:${path}`);
      const nofollow = typeof flags === "number" && fileConstants.O_NOFOLLOW && (flags & fileConstants.O_NOFOLLOW) !== 0;
      if (kind === "file" && raced) {
        if (!nofollow) return composeHandle(foreign, fileStat(foreign.length, { ino: 9 }));
        throw Object.assign(new Error("symlink"), { code: "ELOOP" });
      }
      if (kind === "large" && raced) return composeHandle(foreign, fileStat(foreign.length, { ino: 9 }));
      if (kind === "swap") return composeHandle(foreign, fileStat(32, { ino: 1 }), { grow: true });
      return composeHandle(foreign, fileStat(foreign.length, { symlink: kind === "file", ino: 4 }));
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
  return { report, reads };
}

function foreignUnused(report) {
  const output = JSON.stringify(report);
  assert.equal(output.includes(FOREIGN), false);
  assert.equal(output.includes("sk-leaked"), false);
  assert.equal(output.includes("xxxx"), false);
  assert.equal(report.findings.some(({ code }) => code.startsWith("install_")), false);
}

test("a symlinked connection folder is unreadable and its contents are not used", async () => {
  const { report, reads } = await versionRefusal({ kind: "folder" });
  foreignUnused(report);
  assert.equal(reads.length, 0);
});

test("a symlinked compose file is unreadable and its contents are not used", async () => {
  for (const raced of [false, true]) {
    const { report, reads } = await versionRefusal({ kind: "file", raced });
    foreignUnused(report);
    assert.equal(reads.some((path) => String(path).includes("docker-compose.yml") && !String(path).startsWith("open:")), false, String(raced));
  }
});

test("a compose file over the byte limit is unreadable and its contents are not used", async () => {
  for (const raced of [false, true]) {
    const { report } = await versionRefusal({ kind: "large", raced });
    foreignUnused(report);
  }
});

test("a compose file swapped for a larger one after the check is unreadable", async () => {
  const { report } = await versionRefusal({ kind: "swap" });
  foreignUnused(report);
});

test("an unavailable connection is not opened for a version read", async () => {
  const { report, commands } = await doctor({
    states: { "codex-chat": "unavailable" },
    files: { [`${RELMIO_HOME}/local/codex-chat/docker-compose.yml`]: compose("RELMIO_PACKAGE_VERSION", "0.24.0") },
  });
  assert.equal(report.findings.some(({ code }) => code.startsWith("install_")), false);
  assert.equal(JSON.stringify(report).includes("0.24.0"), false);
  assert.equal(commands.some((args) => args.includes("exec")), false);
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
    assert.equal(path === homeDirectory || path.startsWith(`${homeDirectory}/`), true, path);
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
    if (command.startsWith("ps --filter")) return { code: 0, stdout: "", stderr: "" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  const report = await runDoctor({
    relmioVersion: "0.25.1", nodeVersion: "24.24.0", nodePatched: true,
    env: { RELMIO_HOME: relmioHome }, homeDirectory, platform: "linux", fileSystem, runProcess,
  });
  assert.equal(writes.length, 0);
  assert.equal(paths.some((path) => path === homedir() || path.startsWith(`${homedir()}/`)), false);
  assert.equal(commands.some((args) => args.includes("exec")), false);
  assert.ok(commands.some((args) => args.includes("codex") && args.includes("ps")), commands.map((args) => args.join(" ")).join("\n"));
  assert.equal(JSON.stringify(report).includes(registrationId), false);
  assert.equal(JSON.stringify(report).includes("client_fixture"), false);
  assert.equal(report.findings.some(({ target }) => target === "codex-chatgpt"), true);
});
