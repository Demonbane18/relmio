import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import test from "node:test";

import { createCodexComposeFile, createCodexChatComposeFile } from "../src/domain/local-endpoints.js";
import { createLocalN8nSidecarComposeFile } from "../src/domain/local-n8n-sidecar.js";
import {
  createLocalN8nSuperGrokComposeFile, createLocalN8nSuperGrokDockerfile, createLocalN8nSuperGrokDockerignore,
} from "../src/domain/local-n8n-supergrok.js";
import { runDoctor } from "../src/services/doctor.js";
import { getLocalDashboardStatus } from "../src/services/local-dashboard.js";

// Keep this independent of the new helper so the tests also run on the old commit.
const MAX_BYTES = 512 * 1024;
const DOCKER_HOST = "unix:///var/run/docker.sock";
const GROK_FILES = ["Dockerfile", ".dockerignore", "docker-compose.yml", "gateway.js", "chat.js", "session.js"];
const TARGET_FILES = [
  ["codex-chatgpt", ["docker-compose.yml"]],
  ["codex-chat", ["docker-compose.yml"]],
  ["n8n-openai-oauth", ["docker-compose.yml"]],
  ["n8n-supergrok-oauth", GROK_FILES],
];
const sha = (text) => createHash("sha256").update(text).digest("hex");
const samePath = (left, right) => relative(left, right) === "";

async function fixture(t, target) {
  const homeDirectory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "relmio-doctor-bounds-")));
  t.after(() => fs.rm(homeDirectory, { recursive: true, force: true }));
  const relmioHome = join(homeDirectory, ".relmio");
  const root = join(relmioHome, "local", target);
  const installId = "a".repeat(32);
  const registrationId = "registration_fixture";
  const tokenSha256 = "e".repeat(64);
  const networkName = "fixture-shared";
  const marker = {
    schemaVersion: target === "n8n-supergrok-oauth" ? 1 : target === "n8n-openai-oauth" ? 2 : 3,
    target, installId, projectName: `relmio-${target}-${installId}`, dockerHost: DOCKER_HOST,
  };
  let files;
  if (target.startsWith("codex-")) {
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
      n8nContainerId: "c".repeat(64), n8nContainerName: "fixture-n8n",
      dockerNetworkId: "d".repeat(64), networkName, tokenSha256,
    });
    if (target === "n8n-openai-oauth") {
      Object.assign(marker, {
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
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(join(relmioHome, ".managed-by-relmio-root.json"), JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" }));
  for (const [name, text] of Object.entries({ ...files, ".managed-by-relmio.json": `${JSON.stringify(marker)}\n` })) {
    await fs.writeFile(join(root, name), text);
  }
  return { target, root, homeDirectory, relmioHome, files };
}

async function inspect(f, name, mode) {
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
    entry.size = typeof entry.size === "bigint" ? BigInt(MAX_BYTES + 1) : MAX_BYTES + 1;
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
    async readFile(path, encoding) {
      checkPath(path);
      if (samePath(path, selected)) seen.unbounded.push(path);
      return fs.readFile(path, encoding);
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
          readStarted = true;
          seen.reads.push({ allocation: buffer.length, length });
          return handle.read(buffer, offset, length, position);
        },
        async close() { seen.closes += 1; await handle.close(); },
      };
    },
  };
  let service;
  const report = await runDoctor({
    relmioVersion: "0.25.1", nodeVersion: "24.24.0", nodePatched: true,
    // The filesystem uses native paths. Docker and platform checks are injected, never executed.
    env: { RELMIO_HOME: f.relmioHome }, homeDirectory: f.homeDirectory, platform: "linux", fileSystem,
    getDockerStatus: async () => ({ dockerAvailable: true, dockerHost: DOCKER_HOST }),
    getDashboardStatus: async (options) => {
      const result = await getLocalDashboardStatus(options);
      service = result.services.find((entry) => entry.target === f.target);
      return result;
    },
    runProcess: async ({ args }) => {
      seen.commands.push(args);
      if (args[0] === "context") return { code: 0, stdout: JSON.stringify(DOCKER_HOST), stderr: "" };
      if (args[0] === "ps" || (args[0] === "volume" && args[1] === "ls") || (args[0] === "network" && args[1] === "ls")) {
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 1, stdout: "", stderr: "no fixture container" };
    },
  });
  assert.deepEqual(seen.escaped, []);
  assert.equal(seen.commands.some((args) => args.includes("exec")), false);
  return { report, service, seen };
}

for (const [target, names] of TARGET_FILES) {
  for (const name of names) {
    test(`${target} bounds ${name} before opening, on the handle, and during reading`, async (t) => {
      const f = await fixture(t, target);
      for (const mode of ["before", "open", "during"]) {
        await t.test(mode, async () => {
          const { service, report, seen } = await inspect(f, name, mode);
          assert.ok(seen.lstats > 0, "the selected managed file reached its metadata boundary");
          assert.deepEqual(seen.unbounded, [], "inventory must not read the entire pathname");
          assert.equal(service.state, "unavailable");
          assert.equal(service.ownedMismatch, undefined);
          assert.equal(report.findings.some((entry) => entry.code.startsWith("install_") && entry.target === target), false);
          assert.equal(seen.opens, mode === "before" ? 0 : 1);
          assert.equal(seen.closes, seen.opens);
          assert.equal(seen.stats, mode === "before" ? 0 : mode === "open" ? 1 : 2);
          assert.equal(seen.reads.length > 0, mode === "during");
          assert.ok(seen.reads.every(({ allocation, length }) => allocation <= MAX_BYTES && length <= MAX_BYTES));
        });
      }
    });
  }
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

test("owned older Codex installs remain unavailable but doctor names their version", async (t) => {
  for (const target of ["codex-chatgpt", "codex-chat"]) {
    await t.test(target, async () => {
      const f = await fixture(t, target);
      const older = f.files["docker-compose.yml"].replace(/RELMIO_PACKAGE_VERSION: "[^"]+"/u, 'RELMIO_PACKAGE_VERSION: "0.24.0"');
      await fs.writeFile(join(f.root, "docker-compose.yml"), older);
      const { report, service, seen } = await inspect(f, "docker-compose.yml");
      assert.equal(service.state, "unavailable");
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

test("an unowned Codex directory is skipped even when it contains an older version", async (t) => {
  const f = await fixture(t, "codex-chatgpt");
  await fs.writeFile(join(f.root, ".managed-by-relmio.json"), "{}\n");
  await fs.writeFile(join(f.root, "docker-compose.yml"), 'RELMIO_PACKAGE_VERSION: "0.24.0"\n');
  const { report, service, seen } = await inspect(f, ".managed-by-relmio.json");
  assert.ok(seen.unbounded.length > 0, "inventory reached and rejected the ownership marker");
  assert.equal(service.state, "unavailable");
  assert.equal(service.ownedMismatch, undefined);
  assert.equal(report.findings.some((entry) => entry.code.startsWith("install_")), false);
  assert.equal(seen.opens, 0);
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
