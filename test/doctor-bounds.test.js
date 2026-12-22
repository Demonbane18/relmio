import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import test from "node:test";

import { buildClaudeCompanionBundle } from "../src/claude/companion.js";
import { createAssistantInstallation } from "../src/domain/assistant.js";
import { createAssistantEnv } from "../src/domain/assistant-templates.js";
import { createLocalN8nAssistantPlan } from "../src/domain/local-n8n-assistant.js";
import {
  createLocalN8nModelAcquisitionDockerfile, createLocalN8nModelComposeFile,
  createLocalN8nModelDockerignore, createLocalN8nModelPlan,
} from "../src/domain/local-n8n-model.js";
import { createLocalN8nStackInstallation, createLocalN8nStackPlan } from "../src/domain/local-n8n-stack.js";
import { createCodexComposeFile, createCodexChatComposeFile } from "../src/domain/local-endpoints.js";
import { createLocalN8nSidecarComposeFile } from "../src/domain/local-n8n-sidecar.js";
import {
  createLocalN8nSuperGrokComposeFile, createLocalN8nSuperGrokDockerfile, createLocalN8nSuperGrokDockerignore,
} from "../src/domain/local-n8n-supergrok.js";
import { runDoctor } from "../src/services/doctor.js";
import { getLocalDashboardStatus } from "../src/services/local-dashboard.js";
import { getManagedLocalEndpointStatus } from "../src/services/local-installer.js";
import { getLocalN8nAssistantStatus } from "../src/services/local-n8n-assistant-installer.js";
import { getLocalN8nModelStatus } from "../src/services/local-n8n-model-installer.js";
import { getLocalN8nSidecarStatus } from "../src/services/local-n8n-sidecar-installer.js";
import { withTestLocalSecurity } from "./helpers/local-security.js";

// Keep this independent of the new helper so the tests also run on the old commit.
const MAX_BYTES = 512 * 1024;
const DOCKER_HOST = "unix:///var/run/docker.sock";
const MARKER = ".managed-by-relmio.json";
const ROOT_MARKER = join("..", "..", ".managed-by-relmio-root.json");
const DIRECTORIES = { "local-n8n-stack": "n8n-stack", "local-n8n-assistant": "n8n-ai-assistant" };
const SELECTION = {
  n8nContainerId: "c".repeat(64), n8nContainerName: "fixture-n8n",
  dockerNetworkId: "d".repeat(64), networkName: "fixture-shared",
};
const CANARY = "private-fixture".padEnd(43, "A");
// Let Windows use its own permissions model without consulting the host's ACLs.
const windowsInspectors = process.platform === "win32" ? {
  inspectLocalEndpoint: (request, options) => getManagedLocalEndpointStatus(request, withTestLocalSecurity(options)),
  inspectLocalN8nAssistant: (options) => getLocalN8nAssistantStatus(withTestLocalSecurity(options)),
  inspectLocalN8nModel: (options) => getLocalN8nModelStatus(withTestLocalSecurity(options)),
  inspectLocalN8nSidecar: (options) => getLocalN8nSidecarStatus(withTestLocalSecurity(options)),
} : {};
const GROK_FILES = ["Dockerfile", ".dockerignore", "docker-compose.yml", "gateway.js", "chat.js", "session.js"];
const TARGET_FILES = [
  ["codex-chatgpt", ["docker-compose.yml"]],
  ["codex-chat", ["docker-compose.yml"]],
  ["n8n-openai-oauth", ["docker-compose.yml"]],
  ["n8n-supergrok-oauth", GROK_FILES],
];
const TARGETS = [...TARGET_FILES.map(([target]) => target), "xai-grok-build", "local-n8n-stack",
  "local-n8n-assistant", "n8n-local-model", "n8n-claude-oauth"];
const sha = (text) => createHash("sha256").update(text).digest("hex");
const samePath = (left, right) => relative(left, right) === "";

async function fixture(t, target, { staged = false } = {}) {
  const homeDirectory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "relmio-doctor-bounds-")));
  t.after(() => fs.rm(homeDirectory, { recursive: true, force: true }));
  const relmioHome = join(homeDirectory, ".relmio");
  const root = join(relmioHome, "local", DIRECTORIES[target] ?? target);
  const platform = staged || target === "n8n-local-model" ? process.platform : "linux";
  const dockerHost = platform === "win32" ? "npipe:////./pipe/dockerDesktopLinuxEngine" : DOCKER_HOST;
  const installId = "a".repeat(32);
  const registrationId = "registration_fixture";
  const tokenSha256 = "e".repeat(64);
  const { networkName } = SELECTION;
  let marker = { schemaVersion: 1, target, installId, projectName: `relmio-${target}-${installId}`, dockerHost };
  let files = {};
  let byte = 0;
  const randomBytes = (size) => Buffer.alloc(size, ++byte);
  if (target === "local-n8n-stack") {
    const plan = createLocalN8nStackPlan({ dockerHost, publicAccess: "none", n8nPort: 5678, timezone: "UTC", assistantMode: "disabled" });
    marker = createLocalN8nStackInstallation({ plan, randomBytes }).marker;
  } else if (target === "local-n8n-assistant") {
    const plan = createLocalN8nAssistantPlan({ ...SELECTION, dockerHost, includeSearxng: false });
    marker = { schemaVersion: 1, target: plan.target, kind: "relmio-local-n8n-assistant", plan,
      installation: createAssistantInstallation({ randomBytes, includeSearxng: false }) };
    files[".env"] = createAssistantEnv({
      sandboxApiKey: CANARY, runnerRegistrationToken: "B".repeat(43),
      runnerApiKey: "C".repeat(43), searxngSecret: "D".repeat(43),
    }, plan);
  } else if (target === "n8n-local-model") {
    const modelId = "qwen3:0.6b";
    const hostResources = { memoryBytes: 8 * 1024 ** 3, cpus: 4, diskAvailableBytes: 50 * 1024 ** 3 };
    const plan = createLocalN8nModelPlan({ ...SELECTION, dockerHost, modelId, hostResources });
    files = {
      "compose.yaml": createLocalN8nModelComposeFile({ installId, networkName, modelId, hostResources }),
      "Dockerfile.acquisition": createLocalN8nModelAcquisitionDockerfile({ installId }),
      ".dockerignore": createLocalN8nModelDockerignore(),
      "acquisition.mjs": "export const acquisition = 1;\n", "catalog.mjs": "export const catalog = 1;\n",
    };
    Object.assign(marker, SELECTION, {
      kind: "relmio-local-n8n-model", modelId, hostResources, approvedModelDigest: plan.approvedModelDigest,
      memoryBytes: plan.memoryBytes, cpus: plan.cpus, contextTokens: plan.contextTokens, runtimeImage: plan.runtimeImage,
      runtimeImageId: null, helperImageId: null, operationId: null, operationName: null, operationExpectedDigest: null,
      fileHashes: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha(text)])),
    });
  } else if (target === "n8n-claude-oauth") {
    const options = { network: networkName, arch: "arm64", models: ["claude-sonnet-5-5"] };
    const bundle = await buildClaudeCompanionBundle({ ...options, key: CANARY, now: () => Date.UTC(2026, 10, 1) });
    files = Object.fromEntries(bundle.files.map(({ path, contents }) => [path, contents]));
    Object.assign(marker, SELECTION, options, {
      kind: "relmio-claude-companion", tokenSha256: bundle.keySha256, imageId: null,
      launchConfig: bundle.launchConfig, expiresAt: bundle.expiresAt,
      files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha(text)])),
    });
  } else if (target === "xai-grok-build") {
    Object.assign(marker, { schemaVersion: 2, port: 14502, tokenSha256 });
  } else if (target.startsWith("codex-")) {
    marker.schemaVersion = 3;
    Object.assign(marker, {
      port: target === "codex-chat" ? 14501 : 14500, registrationId, clientId: "client_fixture",
      ownerHostId: "urn:uuid:22222222-2222-4222-8222-222222222222",
      authBinding: {
        registrationId, clientId: "client_fixture", generation: "33333333-3333-4333-8333-333333333333",
        ownerHostId: "urn:uuid:11111111-1111-4111-8111-111111111111", ownerRuntimeId: installId,
      },
    });
    const generate = target === "codex-chat" ? createCodexChatComposeFile : createCodexComposeFile;
    files = { "docker-compose.yml": generate({ port: marker.port, installId, registrationId, tokenSha256 }) };
  } else {
    Object.assign(marker, {
      kind: target === "n8n-openai-oauth" ? "relmio-local-n8n-sidecar" : "relmio-local-n8n-supergrok",
      ...SELECTION, tokenSha256,
    });
    if (target === "n8n-openai-oauth") {
      Object.assign(marker, {
        schemaVersion: 2,
        registrationId, clientId: "client_fixture", ownerHostId: "urn:uuid:22222222-2222-4222-8222-222222222222",
      });
      files = { "docker-compose.yml": createLocalN8nSidecarComposeFile({ installId, registrationId, tokenSha256, networkName }) };
    } else {
      files = {
        Dockerfile: createLocalN8nSuperGrokDockerfile({ installId }),
        ".dockerignore": createLocalN8nSuperGrokDockerignore(),
        "docker-compose.yml": createLocalN8nSuperGrokComposeFile({ installId, tokenSha256, networkName }),
        "gateway.js": "export const gateway = 1;\n", "chat.js": "export const chat = 1;\n",
        "session.js": "export const session = 1;\n",
      };
      Object.assign(marker, {
        configSha256: sha(GROK_FILES.slice(0, 3).map((name) => files[name]).join("\n")),
        sourceSha256: sha(GROK_FILES.slice(3).map((name) => files[name]).join("\n")),
        imageId: `sha256:${"b".repeat(64)}`,
      });
    }
  }
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  await fs.writeFile(join(root, ROOT_MARKER), JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" }));
  for (const [name, text] of Object.entries({ ...files, [MARKER]: `${JSON.stringify(marker)}\n` })) {
    if (dirname(name) !== ".") await fs.mkdir(dirname(join(root, name)), { recursive: true, mode: 0o700 });
    await fs.writeFile(join(root, name), text, { mode: 0o600 });
  }
  return { target, root, homeDirectory, relmioHome, files, marker, platform, dockerHost };
}

async function inspect(f, name, mode, maxBytes = MAX_BYTES) {
  const selected = join(f.root, name);
  const seen = { lstats: 0, opens: 0, closes: 0, stats: 0, reads: [], unbounded: [], rechecks: 0, escaped: [], commands: [] };
  const checkPath = (path) => {
    const fromHome = relative(f.homeDirectory, path);
    if (fromHome === ".." || fromHome.startsWith(`..${sep}`) || isAbsolute(fromHome)) {
      seen.escaped.push(path);
      throw new Error("The diagnostic left its isolated home.");
    }
  };
  const oversized = (entry) => {
    entry.size = typeof entry.size === "bigint" ? BigInt(maxBytes + 1) : maxBytes + 1;
    return entry;
  };
  const fileSystem = {
    async realpath(path) { checkPath(path); return fs.realpath(path); },
    async lstat(path, options) {
      checkPath(path);
      const entry = await fs.lstat(path, options);
      if (samePath(path, selected)) {
        seen.lstats += 1;
        if (mode === "before" || (mode === "recheck" && seen.rechecks > 0)) oversized(entry);
      }
      return entry;
    },
    async readFile(path) {
      checkPath(path);
      seen.unbounded.push(path);
      throw new Error("Inventory attempted an unbounded read.");
    },
    async readdir(path) {
      checkPath(path);
      if (samePath(path, f.root)) seen.rechecks += 1;
      return fs.readdir(path);
    },
    async open(path, flags) {
      checkPath(path);
      const handle = await fs.open(path, flags);
      if (!samePath(path, selected)) return handle;
      seen.opens += 1;
      let readStarted = false;
      return {
        async stat(options) {
          seen.stats += 1;
          const entry = await handle.stat(options);
          return mode === "open" || (mode === "during" && readStarted) ? oversized(entry) : entry;
        },
        async read(buffer, offset, length, position) {
          if (!readStarted && mode === "grow") await fs.appendFile(path, "\n");
          readStarted = true;
          seen.reads.push({ allocation: buffer.length, length });
          return handle.read(buffer, offset, length, position);
        },
        async close() { seen.closes += 1; await handle.close(); },
      };
    },
  };
  let services;
  const report = await runDoctor({
    relmioVersion: "0.25.1", nodeVersion: "24.24.0", nodePatched: true,
    // The filesystem uses native paths. Docker and platform checks are injected, never executed.
    env: { RELMIO_HOME: f.relmioHome }, homeDirectory: f.homeDirectory, platform: f.platform, fileSystem,
    getDockerStatus: async () => ({ dockerAvailable: true, dockerHost: f.dockerHost }),
    getDashboardStatus: async (options) => {
      const result = await getLocalDashboardStatus({ ...options, ...windowsInspectors });
      services = result.services;
      return result;
    },
    runProcess: async ({ args }) => {
      seen.commands.push(args);
      const ok = (data) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
      if (args[0] === "context") return ok(f.dockerHost);
      if (args[0] === "version") return { code: 0, stdout: "28.3.3", stderr: "" };
      if (args[0] === "compose" && args[1] === "version") return { code: 0, stdout: "2.39.1", stderr: "" };
      const { n8nContainerId, n8nContainerName, dockerNetworkId, networkName } = SELECTION;
      const image = "docker.n8n.io/n8nio/n8n:2.36.8";
      if (args[0] === "ps" && args.includes("status=running")) return ok({ ID: n8nContainerId, Image: image });
      if (args[0] === "container" && args.at(-1) === n8nContainerId) return ok({
        Id: n8nContainerId, Name: `/${n8nContainerName}`, Config: { Image: image },
        State: { Running: true }, NetworkSettings: { Networks: { [networkName]: {} } },
      });
      if (args[0] === "network" && args.at(-1) === networkName) return ok({
        Id: dockerNetworkId, Name: networkName, Driver: "bridge", Scope: "local", Internal: false,
        Labels: {}, Containers: { [n8nContainerId]: { Name: n8nContainerName } },
      });
      if (args[0] === "ps" || (args[0] === "compose" && args.includes("ps")) ||
          (["container", "volume", "network"].includes(args[0]) && args[1] === "ls")) {
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 1, stdout: "", stderr: "no fixture container" };
    },
  });
  assert.deepEqual(seen.escaped, []);
  assert.deepEqual(seen.unbounded, [], "inventory must not read the entire pathname");
  assert.equal(seen.commands.some((args) => args.includes("exec") || args.includes("run")), false);
  assert.equal(JSON.stringify({ report, services }).includes(CANARY), false);
  return { report, services, service: services.find((entry) => entry.target === f.target), seen };
}

async function checkBounds(t, f, name, maxBytes = MAX_BYTES) {
  for (const mode of ["before", "open", "during"]) {
    await t.test(mode, async () => {
      const { service, services, report, seen } = await inspect(f, name, mode, maxBytes);
      assert.ok(seen.lstats > 0, "the selected managed file reached its metadata boundary");
      const affected = name === ROOT_MARKER ? services : [service];
      for (const entry of affected) {
        assert.equal(entry.state, "unavailable", entry.target);
        assert.equal(entry.ownedMismatch, undefined);
        assert.equal(report.findings.some(({ code, target }) => code.startsWith("install_") && target === entry.target), false);
      }
      // The check for an unfinished n8n update reads the shared root marker too. A Windows host cannot
      // play its Linux owner check, which needs getuid, so there it stops before the marker.
      const updateCheck = name === ROOT_MARKER && typeof process.getuid === "function" ? 1 : 0;
      assert.equal(seen.opens, mode === "before" ? 0 : affected.length + updateCheck);
      assert.equal(seen.closes, seen.opens);
      assert.equal(seen.stats, seen.opens * (mode === "open" ? 1 : 2));
      assert.equal(seen.reads.length > 0, mode === "during");
      assert.ok(seen.reads.every(({ allocation, length }) => allocation <= maxBytes && length <= maxBytes));
    });
  }
}

for (const [target, names] of TARGET_FILES) {
  for (const name of names) {
    test(`${target} bounds ${name} before opening, on the handle, and during reading`, async (t) => {
      await checkBounds(t, await fixture(t, target), name);
    });
  }
}

test("security rebuild checks bound Dockerfiles and dependency locks on the opened descriptor", async (t) => {
  for (const target of ["codex-chatgpt", "n8n-openai-oauth", "xai-grok-build"]) {
    const f = await fixture(t, target);
    for (const name of target === "xai-grok-build" ? ["Dockerfile"] : ["Dockerfile", "package-lock.json"]) {
      await t.test(`${target} ${name}`, async () => {
        await fs.writeFile(join(f.root, name), CANARY);
        const { seen } = await inspect(f, name, "open");
        assert.equal(seen.opens, 1);
        assert.equal(seen.closes, 1);
        assert.deepEqual(seen.reads, [], "the opened file exceeds the cap");
      });
    }
  }
});

test("all inventory inspectors bound the shared root marker", async (t) => {
  const f = await fixture(t, "local-n8n-stack");
  for (const target of TARGETS) {
    await fs.mkdir(join(f.relmioHome, "local", DIRECTORIES[target] ?? target), { recursive: true, mode: 0o700 });
  }
  await checkBounds(t, f, ROOT_MARKER, 1024);
});

for (const target of TARGETS) {
  test(`${target} bounds its install marker`, async (t) => {
    const f = await fixture(t, target);
    await checkBounds(t, f, MARKER, 16 * 1024);
    if (target === "n8n-local-model" || target === "n8n-supergrok-oauth") {
      const { seen, service } = await inspect(f, MARKER, "recheck", 16 * 1024);
      assert.equal(seen.rechecks, 1);
      assert.equal(seen.opens, target === "n8n-local-model" ? 1 : 2);
      assert.equal(seen.closes, seen.opens);
      assert.equal(service.state, "unavailable");
      assert.equal(service.ownedMismatch, undefined);
    }
  });
}

for (const target of ["local-n8n-assistant", "n8n-local-model", "n8n-claude-oauth"]) {
  test(`${target} bounds its private and generated files`, async (t) => {
    const f = await fixture(t, target);
    for (const name of Object.keys(f.files)) {
      if (name === "launch.json") continue; // Status inspects metadata only for the mounted approval.
      await t.test(name, (subtest) => checkBounds(subtest, f, name, target === "local-n8n-assistant" ? 1024 : 1024 ** 2));
    }
    const { service, seen } = await inspect(f, target === "n8n-local-model" ? "catalog.mjs" : ".env");
    assert.equal(service.state, "partial", "valid files without running containers remain recoverable");
    assert.equal(seen.closes, 1);
  });
}

for (const [target, name] of [["n8n-local-model", "catalog.mjs"], ["n8n-claude-oauth", "login.sh"]]) {
  test(`${target} accepts a matching 1 MiB file and rejects different bytes`, async (t) => {
    const f = await fixture(t, target);
    const bytes = Buffer.alloc(1024 ** 2, 0x61);
    // These two bytes decode to the same UTF-8 replacement character. Claude hashes the original buffer.
    if (target === "n8n-claude-oauth") bytes[0] = 0xff;
    (f.marker.files ?? f.marker.fileHashes)[name] = sha(bytes);
    await fs.writeFile(join(f.root, MARKER), `${JSON.stringify(f.marker)}\n`);
    await fs.writeFile(join(f.root, name), bytes);
    assert.equal((await inspect(f, name)).service.state, "partial");
    bytes[0] = target === "n8n-claude-oauth" ? 0xfe : 0x62;
    await fs.writeFile(join(f.root, name), bytes);
    assert.equal((await inspect(f, name)).service.state, "unavailable");
  });
}

for (const target of ["codex-chatgpt", "n8n-openai-oauth"]) {
  test(`${target} bounds its legacy migration journal`, async (t) => {
    const f = await fixture(t, target);
    const installId = "b".repeat(32);
    const name = join("legacy", installId, "migration.json");
    await fs.mkdir(dirname(join(f.root, name)), { recursive: true });
    await fs.writeFile(join(f.root, MARKER), JSON.stringify({ ...f.marker, legacyInstallId: installId }));
    const record = { schemaVersion: 1, state: "prepared", reviewedLegacy: { installId } };
    await fs.writeFile(join(f.root, name), JSON.stringify(record).padEnd(4096));
    assert.equal((await inspect(f, name)).service.snapshot.migrationState, "prepared");
    await checkBounds(t, f, name, 4096);
  });

  test(`${target} bounds the SIWC checkpoint and every staged file`, async (t) => {
    const f = await fixture(t, target, { staged: true });
    const checkpoint = join("..", "..", "..", `.relmio-local-${target}.siwc-staging.json`);
    const name = join("services", "staged.mjs");
    const { installId, registrationId } = f.marker;
    const record = { schemaVersion: 1, target, installId, registrationId, stage: "prepared",
      plan: { authBinding: { registrationId } } };
    await fs.writeFile(join(f.root, checkpoint), JSON.stringify(record).padEnd(32 * 1024), { mode: 0o600 });
    await fs.mkdir(join(f.root, "services"), { mode: 0o700 });
    await fs.writeFile(join(f.root, name), Buffer.alloc(2 * 1024 ** 2), { mode: 0o600 });
    assert.equal((await inspect(f, name)).service.state, "staged");
    await t.test("checkpoint", (subtest) => checkBounds(subtest, f, checkpoint, 32 * 1024));
    await t.test("nested file", (subtest) => checkBounds(subtest, f, name, 2 * 1024 ** 2));
    const { service, seen } = await inspect(f, name, "grow");
    assert.equal(service.state, "unavailable");
    assert.equal(seen.closes, 1);
    assert.ok(seen.reads.length > 0 && seen.reads.every(({ allocation }) => allocation <= 2 * 1024 ** 2));
    const oversized = await inspect(f, name);
    assert.equal(oversized.service.state, "unavailable");
    assert.equal(oversized.seen.opens, 0);
  });
}

test("SuperGrok also bounds the repeated generated-file attestation", async (t) => {
  const f = await fixture(t, "n8n-supergrok-oauth");
  const { report, service, seen } = await inspect(f, "gateway.js", "recheck");
  assert.equal(seen.rechecks, 1, "the intact first pass reached the directory-content check");
  assert.deepEqual(seen.unbounded, []);
  assert.equal(seen.opens, 1, "the second pass refuses the file before opening");
  assert.equal(seen.closes, 1);
  assert.equal(service.state, "unavailable");
  assert.equal(service.ownedMismatch, undefined);
  assert.equal(report.findings.some((entry) => entry.code.startsWith("install_")), false);
});

test("doctor recognizes older Codex files and still reports the version on a changed owned file", async (t) => {
  for (const target of ["codex-chatgpt", "codex-chat"]) {
    await t.test(target, async () => {
      const f = await fixture(t, target);
      const older = f.files["docker-compose.yml"].replace(/RELMIO_PACKAGE_VERSION: "[^"]+"/u, 'RELMIO_PACKAGE_VERSION: "0.24.0"');
      await fs.writeFile(join(f.root, "docker-compose.yml"), older);
      const accepted = await inspect(f, "docker-compose.yml");
      assert.equal(accepted.service.state, "partial", "known files but no containers");
      assert.ok(accepted.report.findings.some(entry => entry.code === "install_older_version" && entry.installedVersion === "0.24.0"));
      await fs.appendFile(join(f.root, "docker-compose.yml"), "\n");
      const { report, service, seen } = await inspect(f, "docker-compose.yml");
      assert.equal(service.state, "unavailable");
      assert.equal(service.ownedMismatch, true);
      assert.deepEqual(
        report.findings.filter((entry) => entry.code === "install_older_version").map(({ target, installedVersion }) => [target, installedVersion]),
        [[target, "0.24.0"]],
      );
      assert.equal(seen.opens, 2, "inventory and doctor both reached the checked file");
      assert.equal(seen.closes, 2);
      assert.deepEqual(seen.unbounded, []);
    });
  }
});

test("Codex rejects a growing marker even when both sizes fit, and accepts a stable marker at the cap", async (t) => {
  const f = await fixture(t, "codex-chat");
  const path = join(f.root, MARKER);
  const legacy = JSON.stringify({ ...f.marker, schemaVersion: 2 });
  await fs.writeFile(path, legacy);
  const growing = await inspect(f, MARKER, "grow");
  assert.equal(growing.seen.closes, 1);
  assert.equal(growing.service.state, "unavailable");
  await fs.writeFile(path, legacy.padEnd(16 * 1024));
  assert.equal((await inspect(f, MARKER)).service.state, "legacy");
  await fs.appendFile(path, "\n");
  const oversized = await inspect(f, MARKER);
  assert.equal(oversized.service.state, "unavailable");
  assert.equal(oversized.seen.opens, 0);
});

test("an unowned Codex directory is skipped even when it contains an older version", async (t) => {
  const f = await fixture(t, "codex-chatgpt");
  await fs.writeFile(join(f.root, ".managed-by-relmio.json"), "{}\n");
  await fs.writeFile(join(f.root, "docker-compose.yml"), 'RELMIO_PACKAGE_VERSION: "0.24.0"\n');
  const { report, service, seen } = await inspect(f, ".managed-by-relmio.json");
  assert.deepEqual(seen.unbounded, []);
  assert.equal(seen.opens, 1);
  assert.equal(seen.closes, 1);
  assert.ok(seen.reads.length > 0, "inventory reached and rejected the ownership marker");
  assert.equal(service.state, "unavailable");
  assert.equal(service.ownedMismatch, undefined);
  assert.equal(report.findings.some((entry) => entry.code.startsWith("install_")), false);
});

test("a changed SuperGrok ownership marker never enables a version read", async (t) => {
  const f = await fixture(t, "n8n-supergrok-oauth");
  const markerPath = join(f.root, ".managed-by-relmio.json");
  await fs.appendFile(markerPath, "\n");
  const { report, service, seen } = await inspect(f, "docker-compose.yml");
  assert.equal(seen.opens, 1, "inventory read the generated file before rejecting the changed marker");
  assert.equal(seen.closes, 1);
  assert.equal(service.state, "unavailable");
  assert.equal(service.ownedMismatch, undefined);
  assert.equal(report.findings.some((entry) => entry.code.startsWith("install_")), false);
});
