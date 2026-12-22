import { verifiedSshFixture } from "./helpers/ssh-session.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";

import {
  ASSISTANT_MARKER_PATH,
  ASSISTANT_PRECHECK_COMMAND,
  ASSISTANT_ROOT,
  ASSISTANT_ROOT_MARKER_PATH,
  assertAssistantOnlyCommands,
  createAssistantDeploymentCommands,
  createAssistantExactResourceAttestationCommands,
  createAssistantInstallation,
  createAssistantNetworkCollisionCommand,
  createAssistantOwnershipAttestationCommands,
  createAssistantVerificationCommands,
  getAssistantManagedResourceNames,
  parseAssistantMarker,
  serializeAssistantMarker,
} from "../src/domain/assistant.js";
import {
  ASSISTANT_COMPANION_IMAGES,
  createAssistantComposeFile,
  createAssistantEnv,
  createAssistantSecrets,
  createSearxngSettings,
} from "../src/domain/assistant-templates.js";
import { SHARED_ROOT_COMMAND } from "../src/domain/safety.js";
import { installAssistant as applyAssistant } from "../src/services/assistant-installer.js";
import { startWizardServer } from "../src/web/server.js";

const sessionToken = "assistant-session-token-that-is-long-enough-123456";
const networkId = "a".repeat(64);
const n8nId = "b".repeat(64);
const sandboxId = "c".repeat(64);
const searchId = "d".repeat(64);

function installAssistant(input) {
  const { previousInstallation } = input.remote;
  const { includeSearxng, rotateKey = false, networkName } = input;
  return applyAssistant({
    containerName: "n8n",
    reviewedTarget: {
      networkName, containerName: "n8n", networkId, n8nContainerId: n8nId,
      previousInstallation, includeSearxng, rotateKey,
      updateMode: !previousInstallation ? "install" : rotateKey ? "rotate-key"
        : !previousInstallation.includeSearxng && includeSearxng ? "enable-searxng" : "update",
    },
    ...input,
  });
}

function sequenceRandomBytes() {
  let nextByte = 1;
  return (size) => {
    const value = Buffer.alloc(size, nextByte);
    nextByte += 1;
    return value;
  };
}

function createFakeRemote({
  precheckCode = 0,
  precheckState = "new\n",
  collisionState = "",
  networkState,
  collisionCode = 0,
  attestationStates = [],
  attestationCodes = [],
  exactAttestationStates = [],
  startResult = { code: 0, stdout: "", stderr: "" },
  healthResult = { code: 0, stdout: '{"status":"ok"}\n', stderr: "" },
  runningResult = {
    code: 0,
    stdout: "relmio-sandbox-api\nrelmio-sandbox-runner-1\nrelmio-searxng\n",
    stderr: "",
  },
  publicationResult = {
    code: 0,
    stdout: JSON.stringify([
      { Service: "relmio-sandbox-api", Publishers: [] },
      { Service: "relmio-sandbox-runner-1", Publishers: [] },
      { Service: "relmio-searxng", Publishers: [] },
    ]),
    stderr: "",
  },
  cleanupResult = { code: 0, stdout: "", stderr: "" },
  sharedFolderCode = 0,
  assistantFolderCode = 0,
} = {}) {
  const commands = [];
  const uploads = [];
  const events = [];
  const previousInstallation = precheckState.startsWith("managed\n")
    ? parseAssistantMarker(precheckState.slice(8)) : null;
  const members = [`${n8nId}|n8n`];
  const aliases = [`${n8nId}||`];
  if (previousInstallation) {
    members.push(`${sandboxId}|sandbox`);
    aliases.push(`${sandboxId}|${previousInstallation.installId}|${previousInstallation.sandboxAlias}`);
    if (previousInstallation.includeSearxng) {
      members.push(`${searchId}|search`);
      aliases.push(`${searchId}|${previousInstallation.installId}|${previousInstallation.searxngAlias}`);
    }
  }
  let attestationIndex = 0;
  let exactAttestationIndex = 0;
  return {
    commands,
    uploads,
    events,
    previousInstallation,
    networkState: networkState ?? `proxy|${networkId}\n${members.join("\n")}\n`,
    async exec(command, { input } = {}) {
      commands.push(command);
      events.push({ type: "command", value: command });
      if (command === ASSISTANT_PRECHECK_COMMAND) {
        return { code: precheckCode, stdout: precheckState, stderr: "" };
      }
      if (command === SHARED_ROOT_COMMAND) return { code: sharedFolderCode, stdout: "", stderr: "" };
      if (command.startsWith(`[ ! -L ${ASSISTANT_ROOT} ]`)) return { code: assistantFolderCode, stdout: "", stderr: "" };
      if (command.includes("mkdir /docker/n8n-openai-oauth/.assistant-operation.lock")) {
        return { code: 0, stdout: "1:23\n" };
      }
      if (input !== undefined) this.keyInput = input;
      if (command.includes("docker network inspect ")) {
        return { code: collisionCode, stdout: this.networkState, stderr: "" };
      }
      if (command.startsWith("docker container inspect ")) {
        return { code: 0, stdout: collisionState || aliases.join("\n") + "\n", stderr: "" };
      }
      if (
        (command.startsWith("docker container ls -a ") && command.includes("--filter \"name=")) ||
        (command.startsWith("docker network ls ") && command.includes("--filter \"name=")) ||
        (command.startsWith("docker volume ls ") && command.includes("--filter \"name="))
      ) {
        const stdout = exactAttestationStates[exactAttestationIndex] ??
          (previousInstallation ? exactOwnedResourceStates(previousInstallation)[exactAttestationIndex % 3] : "");
        exactAttestationIndex += 1;
        return { code: 0, stdout, stderr: "" };
      }
      if (command.includes("io.relmio.ai-assistant.install-id")) {
        const stdout = attestationStates[attestationIndex] ?? "";
        const code = attestationCodes[attestationIndex] ?? 0;
        attestationIndex += 1;
        return { code, stdout, stderr: "" };
      }
      if (command.includes(" up -d --wait --wait-timeout 90 ")) {
        if (startResult instanceof Error) throw startResult;
        return startResult;
      }
      if (command.includes(" exec -T relmio-sandbox-api ")) {
        if (healthResult instanceof Error) throw healthResult;
        return healthResult;
      }
      if (command.includes(" ps --status running --services")) {
        return runningResult;
      }
      if (command.includes(" ps --format json ")) {
        if (publicationResult instanceof Error) throw publicationResult;
        return publicationResult;
      }
      if (
        command.endsWith(" down --volumes") ||
        command.endsWith(" rm -sf relmio-searxng")
      ) {
        if (cleanupResult instanceof Error) throw cleanupResult;
        return cleanupResult;
      }
      return { code: 0, stdout: "", stderr: "" };
    },
    // The installer stages and renames each file. A plain SFTP write would follow a link.
    async publishManagedFile(path, contents, mode) {
      uploads.push({ path, contents: String(contents), mode });
      events.push({ type: "upload", value: path });
    },
    async upload() {
      throw new Error("The Assistant installer must not use a plain upload.");
    },
  };
}

function generatedInstallation() {
  return createAssistantInstallation({
    randomBytes: sequenceRandomBytes(),
    includeSearxng: true,
  });
}

function exactOwnedResourceStates(installation) {
  const names = getAssistantManagedResourceNames(installation);
  const labels = `${installation.installId}|true`;
  return [
    names.containers.map((name) => `${name}|${labels}`).join("\n") + "\n",
    `${names.network}|${labels}\n`,
    `${names.volume}|${labels}\n`,
  ];
}

test("AI Assistant deployment refuses any remote action without exact confirmation", async () => {
  const remote = createFakeRemote();

  await assert.rejects(
    () => installAssistant({ remote, networkName: "proxy", confirmed: "true", includeSearxng: true }),
    /confirm/i,
  );

  assert.deepEqual(remote.commands, []);
  assert.deepEqual(remote.uploads, []);
});

test("AI Assistant can claim only a missing shared root and rejects unmanaged or symlink-unsafe paths", async () => {
  const remote = createFakeRemote();
  await installAssistant({
    remote,
    networkName: "proxy",
    confirmed: true,
    includeSearxng: true,
    randomBytes: sequenceRandomBytes(),
  });
  assert.ok(remote.uploads.some((upload) => upload.path === ASSISTANT_ROOT_MARKER_PATH && upload.mode === 0o600));
  assert.ok(remote.commands.includes(SHARED_ROOT_COMMAND));
  assert.match(ASSISTANT_PRECHECK_COMMAND, /\[ ! -d \/docker\/n8n-openai-oauth \]/);
  assert.match(ASSISTANT_PRECHECK_COMMAND, /\.managed-by-relmio-root/);

  for (const precheckCode of [42, 43]) {
    const unsafeRemote = createFakeRemote({ precheckCode, precheckState: "" });
    await assert.rejects(
      () => installAssistant({ remote: unsafeRemote, networkName: "proxy", confirmed: true, includeSearxng: true }),
      /unmanaged|unsafe|symlink/i,
    );
    assert.deepEqual(unsafeRemote.uploads, []);
  }
});

test("AI Assistant writes nothing when the shared folder or its own folder fails the ownership guard", async () => {
  for (const [options, label] of [
    [{ sharedFolderCode: 1 }, /shared folder ownership check failed/u],
    [{ assistantFolderCode: 1 }, /AI Assistant folder ownership check failed/u],
  ]) {
    for (const precheckState of ["new\n", `managed\n${serializeAssistantMarker(generatedInstallation())}`]) {
      const remote = createFakeRemote({ ...options, precheckState });
      await assert.rejects(
        () => installAssistant({ remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
        label,
      );
      assert.deepEqual(remote.uploads, []);
      assert.ok(remote.commands.every((command) => !/^chmod | config --quiet$| up -d | down --volumes$/u.test(command)));
    }
  }
});

test("AI Assistant proves both folders before the first file and publishes every file with its reviewed mode", async () => {
  const remote = createFakeRemote();
  await installAssistant({ remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() });
  const firstUpload = remote.events.findIndex((event) => event.type === "upload");
  const guards = [SHARED_ROOT_COMMAND, remote.commands.find((command) => command.startsWith(`[ ! -L ${ASSISTANT_ROOT} ]`))];
  for (const guard of guards) {
    const at = remote.events.findIndex((event) => event.type === "command" && event.value === guard);
    assert.ok(at !== -1 && at < firstUpload);
  }
  assert.deepEqual(Object.fromEntries(remote.uploads.map((upload) => [upload.path.split("/").at(-1), upload.mode])), {
    ".managed-by-relmio-root": 0o600, ".managed-by-relmio-ai-assistant": 0o600, ".env": 0o600,
    "docker-compose.yml": 0o644, "searxng-settings.yml": 0o644,
  });
  assert.ok(remote.uploads.every((upload) => upload.path.startsWith("/docker/n8n-openai-oauth/")));
});

test("AI Assistant markers bind a random project and independent aliases with strict parsing", () => {
  const installation = generatedInstallation();
  const marker = serializeAssistantMarker(installation);
  assert.deepEqual(parseAssistantMarker(marker), installation);
  assert.match(installation.projectName, /^relmio-ai-[a-f0-9]{32}$/u);
  assert.notEqual(installation.sandboxAlias, installation.searxngAlias);
  assert.doesNotMatch(installation.sandboxAlias, new RegExp(`${installation.installId}$`, "u"));
  const legacyMarker = JSON.parse(marker);
  legacyMarker.version = 1;
  delete legacyMarker.includeSearxng;
  assert.deepEqual(parseAssistantMarker(JSON.stringify(legacyMarker)), installation);
  assert.throws(
    () => parseAssistantMarker(marker.replace("relmio-ai-", "foreign-project-")),
    /marker/i,
  );
  assert.throws(
    () => parseAssistantMarker('{"version":1,"installId":"bad"}'), /marker/i,
  );
});

test("AI Assistant uses compact explicit containers bound to its full installation identity", () => {
  const installation = generatedInstallation();
  const expectedContainers = [
    `relmio-ai-${installation.installId.slice(0, 16)}-certs`,
    `relmio-ai-${installation.installId.slice(0, 16)}-api`,
    `relmio-ai-${installation.installId.slice(0, 16)}-runner`,
    `relmio-ai-${installation.installId.slice(0, 16)}-search`,
  ];
  const names = getAssistantManagedResourceNames(installation);
  const compose = createAssistantComposeFile({ networkName: "proxy", installation });
  const exactCommands = createAssistantExactResourceAttestationCommands({ installation });

  assert.deepEqual(names.containers, expectedContainers);
  assert.equal(new Set(names.containers).size, 4);
  assert.ok(names.containers.every((name) => name.length <= 35));
  assert.ok(names.containers.every((name) => /^relmio-ai-[a-f0-9]{16}-(certs|api|runner|search)$/u.test(name)));
  for (const name of expectedContainers) {
    assert.match(compose, new RegExp(`container_name: ${name}`, "u"));
    assert.match(exactCommands.containers, new RegExp(name, "u"));
  }

  const disabledInstallation = { ...installation, includeSearxng: false };
  const disabledNames = getAssistantManagedResourceNames(disabledInstallation);
  const disabledCompose = createAssistantComposeFile({
    networkName: "proxy",
    installation: disabledInstallation,
  });
  assert.deepEqual(disabledNames.containers, expectedContainers.slice(0, 3));
  assert.doesNotMatch(disabledCompose, /container_name: relmio-ai-[a-f0-9]{16}-search/u);
});

test("AI Assistant Compose uses immutable pinned production images and rejects floating references", () => {
  const reviewedImages = {
    api: "ghcr.io/n8n-io/n8n-sandbox-service-api:1.1.1@sha256:21672029fee08495e2398cff7fc370ff60ce0e7c461610732bf2f5265cb75704",
    runner: "ghcr.io/n8n-io/n8n-sandbox-service-runner-dind:1.1.1@sha256:9de7a8aad7f0d2293716daff40206be60577a59a2c2dae641dd9a425c18bf6fd",
    sandbox: "ghcr.io/n8n-io/n8n-sandbox-service-sandbox:1.1.0@sha256:16f62fb90a4ce61ef74925f62ea76bb11eb2a5598888b7c0651100c7944ed2d8",
    searxng: "ghcr.io/searxng/searxng:2026.8.28-a30b2d474@sha256:addd2cf36efb4b9815a2820a522aef7cce4da0d1c0e4527f6675f5663332fc9b",
  };
  const installation = generatedInstallation();
  const compose = createAssistantComposeFile({ networkName: "proxy", installation });
  const disabledCompose = createAssistantComposeFile({
    networkName: "proxy",
    installation: { ...installation, includeSearxng: false },
  });
  const productionImageReferences = [
    ...[...compose.matchAll(/^\s*image:\s*(\S+)$/gmu)].map((match) => match[1]),
    compose.match(/SANDBOX_RUNNER_DOCKER_SANDBOX_IMAGE:\s*(\S+)/u)?.[1],
  ];

  assert.ok(productionImageReferences.every(Boolean));
  assert.deepEqual(
    [...new Set(productionImageReferences)].sort(),
    Object.values(reviewedImages).sort(),
  );
  for (const reference of productionImageReferences) {
    assert.match(reference, /:[a-z0-9][a-z0-9._-]*@sha256:[a-f0-9]{64}$/u);
    assert.doesNotMatch(reference, /:(?:latest|stable)(?:@|$)/u);
    assert.doesNotMatch(reference, /\$\{|\$\(/u);
  }
  for (const reference of Object.values(reviewedImages).slice(0, 3)) {
    assert.ok(disabledCompose.includes(reference));
  }
  assert.ok(!disabledCompose.includes(reviewedImages.searxng));
  assert.doesNotMatch(disabledCompose, /relmio-searxng/u);
});

test("AI Assistant reuses only the marker-bound project and aliases on a managed update", async () => {
  const installation = generatedInstallation();
  const remote = createFakeRemote({
    precheckState: `managed\n${serializeAssistantMarker(installation)}`,
  });
  const result = await installAssistant({
    remote,
    networkName: "proxy",
    confirmed: true,
    includeSearxng: true,
    randomBytes: sequenceRandomBytes(),
  });
  assert.equal(result.deploymentMode, "updated");
  assert.ok(result.sandboxApiKey === null);
  assert.equal("N8N_SANDBOX_SERVICE_API_KEY" in result.n8nSettings, false);
  assert.equal(remote.keyInput, undefined);
  assert.ok(remote.uploads.every(upload => !upload.path.endsWith("/.env")));
  assert.ok(remote.commands.every(command => !/cat [^;]*\.env|config --format/u.test(command)));
  assert.equal(result.sandboxUrl, `http://${installation.sandboxAlias}:8080`);
  assert.equal(result.searxngUrl, `http://${installation.searxngAlias}:8080`);
  assert.ok(remote.commands.some((command) => command.includes(installation.projectName)));
  const compose = remote.uploads.find((upload) => upload.path.endsWith("/docker-compose.yml"));
  for (const name of getAssistantManagedResourceNames(installation).containers) {
    assert.match(compose?.contents ?? "", new RegExp(`container_name: ${name}`, "u"));
  }
});

test("AI Assistant changes the saved sandbox key only for a reviewed rotation", async () => {
  const remote = createFakeRemote({ precheckState: `managed\n${serializeAssistantMarker(generatedInstallation())}` });
  const result = await installAssistant({
    remote, networkName: "proxy", includeSearxng: true, confirmed: true, rotateKey: true,
    randomBytes: sequenceRandomBytes(),
  });
  assert.ok(result.sandboxApiKey?.length === 43 && remote.keyInput === `${result.sandboxApiKey}\n`);
  assert.ok(result.sandboxApiKey === result.n8nSettings.N8N_SANDBOX_SERVICE_API_KEY);
  assert.ok(remote.commands.every(command => !command.includes(result.sandboxApiKey)));
  assert.ok(remote.uploads.every(upload => !upload.path.endsWith("/.env")));
});

// Run the file transaction in a disposable folder. Docker and SSH stay fake.
async function updateFixture(t, { restoreFails = false, loseLock = false, failAt = "start" } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "relmio-assistant-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const previous = generatedInstallation();
  const precheckState = `managed\n${serializeAssistantMarker(previous)}`;
  const remote = createFakeRemote({ precheckState });
  const env = createAssistantEnv(createAssistantSecrets({ randomBytes: sequenceRandomBytes(), includeSearxng: true }), { includeSearxng: true });
  const read = name => readFile(join(directory, name), "utf8");
  const oldFiles = {
    ".env": env,
    [basename(ASSISTANT_MARKER_PATH)]: serializeAssistantMarker(previous),
    "docker-compose.yml": createAssistantComposeFile({ networkName: "proxy", installation: previous })
      .replaceAll(/^    container_name: .+\n/gmu, ""),
    "searxng-settings.yml": "previous settings",
  };
  for (const [name, data] of Object.entries(oldFiles)) await writeFile(join(directory, name), data);
  remote.publishManagedFile = async (path, data) => {
    if (path === ASSISTANT_ROOT_MARKER_PATH) return;
    if (failAt === "upload" && path.endsWith("searxng-settings.yml")) throw new Error("Publication failed");
    await writeFile(join(directory, basename(path)), data);
  };
  const exec = remote.exec.bind(remote);
  const starts = [];
  remote.exec = async (command, options) => {
    const result = await exec(command, options);
    if (command.startsWith("digest=")) {
      const script = `command -v sha256sum >/dev/null || sha256sum() { shasum -a 256; }\n` +
        command.replaceAll(ASSISTANT_ROOT, ".");
      const { status, stdout } = spawnSync("/bin/sh", ["-c", script], { cwd: directory, encoding: "utf8" });
      assert.equal(stdout, "");
      return { code: status, stdout };
    }
    if (command.startsWith(`cd ${ASSISTANT_ROOT} && `)) {
      const script = command.slice(`cd ${ASSISTANT_ROOT} && `.length);
      assert.doesNotMatch(script, /\/docker\/|\bdocker |\/etc\//u);
      const { status, stdout } = spawnSync("/bin/sh", ["-c", script],
        { cwd: directory, input: options?.input, encoding: "utf8" });
      assert.equal(stdout, "");
      return { code: status, stdout };
    }
    if (command.includes(" up -d ")) {
      const oldKey = (await read(".env")) === env;
      starts.push({ oldKey, oldCompose: (await read("docker-compose.yml")) === oldFiles["docker-compose.yml"] });
      if (failAt === "start" && (starts.length === 1 || restoreFails)) return { code: 1 };
    }
    if (loseLock && command.includes("rmdir ") && command.includes(".assistant-operation.lock")) return { code: 1 };
    return result;
  };
  return { remote, starts, oldFiles, read, directory };
}

const changedRunner = compose => compose.replace(ASSISTANT_COMPANION_IMAGES.runner,
  ASSISTANT_COMPANION_IMAGES.runner.replace(/[a-f0-9]{64}$/u, "e".repeat(64)));

test("a changed runner digest blocks review and cannot be launched from a replaced backup", { skip: process.platform === "win32" }, async t => {
  const { remote, oldFiles, directory, starts } = await updateFixture(t);
  const request = await assistantWizard(t, remote);
  const path = join(directory, "docker-compose.yml");
  const changed = changedRunner(oldFiles["docker-compose.yml"]);
  await writeFile(path, changed);
  const plan = await request("/api/assistant/plan", selection);
  assert.equal(plan.status, 400);
  await writeFile(path, oldFiles["docker-compose.yml"]);
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    const result = await exec(command, options);
    if (command.includes(" up -d ")) await writeFile(join(directory, ".previous/docker-compose.yml"), changed);
    return result;
  };
  await assert.rejects(installAssistant({ remote, ...selection, confirmed: true }), error =>
    /administrator/i.test(error.safeMessage) && error.safeMessage.includes(".previous"));
  assert.equal(starts.length, 1);
});

test("failed Assistant updates restore the original files, key and running services without touching TLS", { skip: process.platform === "win32" }, async t => {
  for (const failAt of ["start", "upload"]) {
    const { remote, starts, oldFiles, read, directory } = await updateFixture(t, { failAt });
    await assert.rejects(installAssistant({ remote, ...selection, confirmed: true, rotateKey: true }),
      error => /restored/i.test(error.safeMessage));
    for (const [name, data] of Object.entries(oldFiles)) assert.ok((await read(name)) === data);
    assert.deepEqual((await readdir(directory)).sort(), Object.keys(oldFiles).sort());
    if (failAt === "start") {
      assert.deepEqual(starts, [{ oldKey: false, oldCompose: false }, { oldKey: true, oldCompose: true }]);
      assert.ok(remote.commands.some(command => command.includes(" exec -T relmio-sandbox-api ")));
    }
    assert.ok(!remote.commands.some(command => command.includes(" down ") || / up -d .*relmio-sandbox-certs/u.test(command)));
  }
});

test("a verified update keeps its unchanged-key receipt when lock release fails", async t => {
  const remote = createFakeRemote({ precheckState: `managed\n${serializeAssistantMarker(generatedInstallation())}` });
  const exec = remote.exec.bind(remote);
  remote.exec = async command => command.includes("rmdir /docker/n8n-openai-oauth/.assistant-operation.lock")
    ? { code: 1 } : exec(command);
  const request = await assistantWizard(t, remote);
  const { planId } = await (await request("/api/assistant/plan", selection)).json();
  const result = await (await request("/api/assistant/install", { ...selection, planId, confirmed: true })).json();
  assert.equal(result.operationLockRetained, true);
  assert.equal("sandboxApiKey" in result, false);
  assert.equal("N8N_SANDBOX_SERVICE_API_KEY" in result.n8nSettings, false);
});

test("a failed file restore leaves the old key in the recovery folder without launching mixed files", { skip: process.platform === "win32" }, async t => {
  const { remote, oldFiles, read, starts } = await updateFixture(t);
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => command.includes("cp -p -- .previous/")
    ? { code: 1 } : exec(command, options);
  await assert.rejects(installAssistant({ remote, ...selection, confirmed: true, rotateKey: true }), error =>
    error.safeMessage?.includes(".previous") && /administrator/i.test(error.safeMessage));
  assert.ok((await read(".previous/.env")) === oldFiles[".env"]);
  assert.equal(starts.length, 1);
  assert.ok(!remote.commands.some(command => command.includes(" down ")));
});

test("failed Assistant recovery leaves the previous files available and warns the operator", { skip: process.platform === "win32" }, async t => {
  const { remote, oldFiles, read } = await updateFixture(t, { restoreFails: true });
  const request = await assistantWizard(t, remote);
  const choices = { ...selection, rotateKey: true };
  const { planId } = await (await request("/api/assistant/plan", choices)).json();
  const response = await request("/api/assistant/install", { ...choices, planId, confirmed: true });
  assert.equal(response.status, 400);
  const { error } = await response.json();
  assert.match(error, /previous.*files.*running|files.*restored.*verify/i);
  assert.match(error, /administrator/i);
  assert.ok((await read(".previous/.env")) === oldFiles[".env"]);
  assert.ok(!remote.commands.some(command => command.includes(" down ")));
});

test("verified key rotation preserves its one-time receipt when lock release fails", { skip: process.platform === "win32" }, async t => {
  const { remote, oldFiles, read } = await updateFixture(t, { failAt: null, loseLock: true });
  const request = await assistantWizard(t, remote);
  const choices = { ...selection, rotateKey: true };
  const { planId, updateMode } = await (await request("/api/assistant/plan", choices)).json();
  assert.equal(updateMode, "rotate-key");
  const result = await (await request("/api/assistant/install", { ...choices, planId, confirmed: true })).json();
  assert.equal(result.operationLockRetained, true);
  const key = result.n8nSettings.N8N_SANDBOX_SERVICE_API_KEY;
  assert.ok(key?.length === 43);
  assert.equal(JSON.stringify(result).split(key).length - 1, 1);
  assert.ok((await read(".env")) === oldFiles[".env"].replace(/^SANDBOX_API_KEYS=.+/u, `SANDBOX_API_KEYS=${key}`));
});

test("AI Assistant enables SearXNG from a legacy named but marker-bound sandbox", async () => {
  const installation = createAssistantInstallation({
    randomBytes: sequenceRandomBytes(),
    includeSearxng: false,
  });
  const names = getAssistantManagedResourceNames(installation);
  const labels = `${installation.installId}|true\n`;
  const remote = createFakeRemote({
    precheckState: `managed\n${serializeAssistantMarker(installation)}`,
    attestationStates: [labels.repeat(3), labels, labels, labels.repeat(3), labels, labels],
    exactAttestationStates: [
      "",
      `${names.network}|${installation.installId}|true\n`,
      `${names.volume}|${installation.installId}|true\n`,
      "",
      `${names.network}|${installation.installId}|true\n`,
      `${names.volume}|${installation.installId}|true\n`,
    ],
  });

  const result = await installAssistant({
    remote,
    networkName: "proxy",
    confirmed: true,
    includeSearxng: true,
    randomBytes: sequenceRandomBytes(),
  });

  assert.equal(result.deploymentMode, "updated");
  assert.equal(result.includeSearxng, true);
  assert.ok(remote.commands.some((command) => / up -d --wait --wait-timeout 90 relmio-searxng$/u.test(command)));
});

test("AI Assistant rejects a colliding or foreign Compose project before writes and cleanup", async () => {
  const remote = createFakeRemote({ attestationStates: ["foreign-install|true\n"] });
  await assert.rejects(
    () => installAssistant({ remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /ownership/i,
  );
  assert.deepEqual(remote.uploads, []);

  const cleanupRemote = createFakeRemote({
    startResult: { code: 1, stdout: "", stderr: "" },
    attestationStates: [...Array(9).fill(""), "foreign-install|true\n"],
  });
  await assert.rejects(
    () => installAssistant({ remote: cleanupRemote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /ownership.*cleanup|cleanup.*ownership/i,
  );
  assert.equal(cleanupRemote.commands.filter((command) => command.endsWith(" down --volumes")).length, 0);
});

test("AI Assistant exact resource names reject foreign collisions and permit only attested managed updates", async () => {
  const installation = generatedInstallation();
  const names = getAssistantManagedResourceNames(installation);
  const exactCommands = createAssistantExactResourceAttestationCommands({ installation });
  assert.match(exactCommands.containers, new RegExp(names.containers[0]));
  assert.match(exactCommands.network, new RegExp(names.network));
  assert.match(exactCommands.volume, new RegExp(names.volume));

  const matchingNewResource = `${names.containers[0]}|${installation.installId}|true\n`;
  const newRemote = createFakeRemote({ exactAttestationStates: [matchingNewResource] });
  await assert.rejects(
    () => installAssistant({ remote: newRemote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /exact|resource|ownership/i,
  );
  assert.deepEqual(newRemote.uploads, []);

  const foreignManagedResource = `${names.network}|foreign-install|true\n`;
  const managedRemote = createFakeRemote({
    precheckState: `managed\n${serializeAssistantMarker(installation)}`,
    exactAttestationStates: ["", foreignManagedResource],
  });
  await assert.rejects(
    () => installAssistant({ remote: managedRemote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /exact|resource|ownership/i,
  );
  assert.deepEqual(managedRemote.uploads, []);

  const ownedStates = exactOwnedResourceStates(installation);
  const allowedManagedRemote = createFakeRemote({
    precheckState: `managed\n${serializeAssistantMarker(installation)}`,
    exactAttestationStates: [...ownedStates, ...ownedStates],
  });
  await installAssistant({
    remote: allowedManagedRemote,
    networkName: "proxy",
    confirmed: true,
    includeSearxng: true,
    randomBytes: sequenceRandomBytes(),
  });
  assert.ok(allowedManagedRemote.uploads.length > 0);

  const cleanupRemote = createFakeRemote({
    precheckState: `managed\n${serializeAssistantMarker(installation)}`,
    startResult: { code: 1, stdout: "", stderr: "" },
    exactAttestationStates: [
      ...ownedStates,
      ...ownedStates,
      `${names.containers[0]}|foreign-install|true\n`,
    ],
  });
  await assert.rejects(
    () => installAssistant({ remote: cleanupRemote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /ownership.*cleanup|cleanup.*ownership/i,
  );
  assert.equal(cleanupRemote.commands.filter((command) => command.endsWith(" down --volumes")).length, 0);
});

test("AI Assistant aborts before writes if either stable alias already belongs to a foreign network container", async () => {
  const installation = generatedInstallation();
  const remote = createFakeRemote({
    collisionState: `${n8nId}|foreign-install|${installation.sandboxAlias}\n`,
  });
  await assert.rejects(
    () => installAssistant({ remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /alias|collision/i,
  );
  assert.deepEqual(remote.uploads, []);
});

test("AI Assistant uses four independent local secrets and returns only the sandbox key after verification", async () => {
  const secrets = createAssistantSecrets({ randomBytes: sequenceRandomBytes(), includeSearxng: true });
  assert.equal(new Set(Object.values(secrets)).size, 4);
  assert.ok(Object.values(secrets).every((value) => value.length >= 43));

  const remote = createFakeRemote();
  const result = await installAssistant({
    remote,
    networkName: "proxy",
    confirmed: true,
    includeSearxng: true,
    randomBytes: sequenceRandomBytes(),
  });
  const envUpload = remote.uploads.find((upload) => upload.path.endsWith("/.env"));
  assert.equal(envUpload?.mode, 0o600);
  assert.match(envUpload?.contents ?? "", /SANDBOX_API_KEYS=/);
  assert.match(envUpload?.contents ?? "", /SANDBOX_API_RUNNER_REGISTRATION_TOKEN=/);
  assert.match(envUpload?.contents ?? "", /SANDBOX_API_RUNNER_API_KEY=/);
  assert.match(envUpload?.contents ?? "", /SEARXNG_SECRET=/);
  assert.deepEqual(Object.keys(result).sort(), [
    "credentialShownOnce",
    "deploymentMode",
    "includeSearxng",
    "modelProvider",
    "modelRecommendation",
    "n8nSettings",
    "sandboxApiKey",
    "sandboxUrl",
    "searxngUrl",
    "webSearch",
  ]);
  assert.deepEqual(result.n8nSettings, {
    N8N_INSTANCE_AI_SANDBOX_ENABLED: "true",
    N8N_INSTANCE_AI_SANDBOX_PROVIDER: "n8n-sandbox",
    N8N_INSTANCE_AI_SANDBOX_IMAGE: ASSISTANT_COMPANION_IMAGES.sandbox,
    N8N_SANDBOX_SERVICE_URL: result.sandboxUrl,
    N8N_SANDBOX_SERVICE_API_KEY: result.sandboxApiKey,
    N8N_INSTANCE_AI_SEARXNG_URL: result.searxngUrl,
  });
  assert.equal("N8N_ENABLED_MODULES" in result.n8nSettings, false);
  assert.doesNotMatch(JSON.stringify(result), /RUNNER|SEARXNG_SECRET/i);
});

test("AI Assistant makes SearXNG an explicit, marker-bound opt-in", async () => {
  const disabledInstallation = createAssistantInstallation({
    randomBytes: sequenceRandomBytes(),
    includeSearxng: false,
  });
  assert.equal(disabledInstallation.includeSearxng, false);
  assert.equal(parseAssistantMarker(serializeAssistantMarker(disabledInstallation)).includeSearxng, false);
  const markerWithoutSelection = JSON.parse(serializeAssistantMarker(disabledInstallation));
  delete markerWithoutSelection.includeSearxng;
  assert.throws(() => parseAssistantMarker(JSON.stringify(markerWithoutSelection)), /marker/i);

  const disabledRemote = createFakeRemote({
    runningResult: {
      code: 0,
      stdout: "relmio-sandbox-api\nrelmio-sandbox-runner-1\n",
      stderr: "",
    },
    publicationResult: {
      code: 0,
      stdout: JSON.stringify([
        { Service: "relmio-sandbox-api", Publishers: null },
        { Service: "relmio-sandbox-runner-1", Publishers: [{ PublishedPort: 0, URL: "" }] },
      ]),
      stderr: "",
    },
  });
  const disabledResult = await installAssistant({
    remote: disabledRemote,
    networkName: "proxy",
    confirmed: true,
    includeSearxng: false,
    randomBytes: sequenceRandomBytes(),
  });
  assert.equal(disabledResult.includeSearxng, false);
  assert.equal(disabledResult.webSearch, "disabled");
  assert.equal("searxngUrl" in disabledResult, false);
  assert.ok(disabledRemote.commands.every((command) => !command.includes("relmio-searxng")));
  assert.ok(disabledRemote.uploads.every((upload) => !upload.path.endsWith("searxng-settings.yml")));
  assert.doesNotMatch(
    disabledRemote.uploads.find((upload) => upload.path.endsWith("docker-compose.yml"))?.contents ?? "",
    /relmio-searxng|SEARXNG_SECRET/u,
  );
  assert.match(disabledRemote.uploads.find((upload) => upload.path.endsWith("/.env"))?.contents ?? "", /SEARXNG_SECRET=/);
  const disabledVerification = createAssistantVerificationCommands({
    installation: disabledInstallation,
  });
  assert.doesNotMatch(disabledVerification.publicationState, /relmio-sandbox-certs|relmio-searxng/u);

  for (const includeSearxng of [undefined, "true", 1, null]) {
    const remote = createFakeRemote();
    await assert.rejects(
      () => installAssistant({ remote, networkName: "proxy", confirmed: true, includeSearxng }),
      /SearXNG|boolean|web search/i,
    );
    assert.deepEqual(remote.commands, []);
    assert.deepEqual(remote.uploads, []);
  }
});

test("AI Assistant enables SearXNG only from a reviewed disabled marker and never silently disables it", async () => {
  const disabledInstallation = createAssistantInstallation({
    randomBytes: sequenceRandomBytes(),
    includeSearxng: false,
  });
  const currentNames = getAssistantManagedResourceNames(disabledInstallation);
  const currentLabels = `${disabledInstallation.installId}|true`;
  const disabledOwnedResources = [
    currentNames.containers.map((name) => `${name}|${currentLabels}`).join("\n") + "\n",
    `${currentNames.network}|${currentLabels}\n`,
    `${currentNames.volume}|${currentLabels}\n`,
  ];
  const enablingRemote = createFakeRemote({
    precheckState: `managed\n${serializeAssistantMarker(disabledInstallation)}`,
    exactAttestationStates: [...disabledOwnedResources, ...disabledOwnedResources],
  });
  const enabledResult = await installAssistant({
    remote: enablingRemote,
    networkName: "proxy",
    confirmed: true,
    includeSearxng: true,
    randomBytes: sequenceRandomBytes(),
  });
  assert.equal(enabledResult.includeSearxng, true);
  assert.ok(enabledResult.searxngUrl);
  assert.equal(enabledResult.sandboxApiKey, null);
  assert.ok(enablingRemote.uploads.every(upload => !upload.path.endsWith("/.env")));
  assert.equal(enablingRemote.keyInput, undefined);
  assert.deepEqual(enabledResult.n8nSettings, {
    N8N_INSTANCE_AI_SANDBOX_ENABLED: "true",
    N8N_INSTANCE_AI_SANDBOX_PROVIDER: "n8n-sandbox",
    N8N_INSTANCE_AI_SANDBOX_IMAGE: ASSISTANT_COMPANION_IMAGES.sandbox,
    N8N_SANDBOX_SERVICE_URL: enabledResult.sandboxUrl,
    N8N_INSTANCE_AI_SEARXNG_URL: enabledResult.searxngUrl,
  });
  assert.equal("N8N_SANDBOX_SERVICE_API_KEY" in enabledResult.n8nSettings, false);
  assert.equal("N8N_ENABLED_MODULES" in enabledResult.n8nSettings, false);
  const enabledVerification = createAssistantVerificationCommands({
    installation: { ...disabledInstallation, includeSearxng: true },
  });
  assert.match(enabledVerification.publicationState, /relmio-searxng/u);
  assert.doesNotMatch(enabledVerification.publicationState, /relmio-sandbox-certs/u);
  const enabledMarker = enablingRemote.uploads.find((upload) => upload.path === ASSISTANT_MARKER_PATH);
  assert.match(enabledMarker?.contents ?? "", /"includeSearxng":true/u);
  assert.ok(enablingRemote.commands.some((command) => / up -d --wait --wait-timeout 90 relmio-searxng$/u.test(command)));
  assert.ok(enablingRemote.commands.every((command) => !/ up -d --wait --wait-timeout 90 relmio-sandbox-api/u.test(command)));

  const enabledInstallation = { ...disabledInstallation, includeSearxng: true };
  const disableRemote = createFakeRemote({
    precheckState: `managed\n${serializeAssistantMarker(enabledInstallation)}`,
  });
  await assert.rejects(
    () => installAssistant({
      remote: disableRemote,
      networkName: "proxy",
      confirmed: true,
      includeSearxng: false,
      randomBytes: sequenceRandomBytes(),
    }),
    /disable|cleanup|SearXNG/i,
  );
  assert.equal(disableRemote.uploads.length, 0);
  assert.ok(disableRemote.commands.every((command) => !command.includes(" up -d ")));
});

test("SearXNG enablement rollback reports only the optional-service cleanup scope", async (t) => {
  const disabledInstallation = createAssistantInstallation({
    randomBytes: sequenceRandomBytes(),
    includeSearxng: false,
  });
  const names = getAssistantManagedResourceNames(disabledInstallation);
  const labels = `${disabledInstallation.installId}|true`;
  const ownedExistingResources = [
    names.containers.map((name) => `${name}|${labels}`).join("\n") + "\n",
    `${names.network}|${labels}\n`,
    `${names.volume}|${labels}\n`,
  ];
  const publishedPortState = {
    code: 0,
    stdout: JSON.stringify([
      { Service: "relmio-sandbox-api", Publishers: [] },
      { Service: "relmio-sandbox-runner-1", Publishers: [] },
      { Service: "relmio-searxng", Publishers: [{ PublishedPort: 8080, URL: "0.0.0.0" }] },
    ]),
    stderr: "",
  };
  const cases = [
    {
      label: "health failure",
      options: { healthResult: { code: 1, stdout: "", stderr: "" } },
      expected: /optional SearXNG service was removed.*existing sandbox remains.*do not use/i,
    },
    {
      label: "published-port failure",
      options: { publicationResult: publishedPortState },
      expected: /optional SearXNG service was removed.*existing sandbox remains.*do not use/i,
    },
    {
      label: "cleanup uncertainty",
      options: {
        healthResult: { code: 1, stdout: "", stderr: "" },
        cleanupResult: { code: 1, stdout: "", stderr: "" },
      },
      expected: /automatic optional SearXNG cleanup could not be confirmed/i,
      safeMessage: /automatic optional SearXNG cleanup could not be confirmed/i,
    },
  ];

  for (const scenario of cases) {
    await t.test(scenario.label, async () => {
      const remote = createFakeRemote({
        precheckState: `managed\n${serializeAssistantMarker(disabledInstallation)}`,
        exactAttestationStates: [
          ...ownedExistingResources,
          ...ownedExistingResources,
          ...ownedExistingResources,
        ],
        ...scenario.options,
      });
      await assert.rejects(
        () => installAssistant({
          remote,
          networkName: "proxy",
          confirmed: true,
          includeSearxng: true,
          randomBytes: sequenceRandomBytes(),
        }),
        (error) => {
          assert.match(error.message, scenario.expected);
          assert.doesNotMatch(error.message, /companion project was removed/i);
          if (scenario.safeMessage) {
            assert.match(error.safeMessage ?? "", scenario.safeMessage);
            assert.doesNotMatch(error.safeMessage ?? "", /\/docker\//i);
          }
          return true;
        },
      );
      assert.equal(
        remote.commands.filter((command) => command.endsWith(" rm -sf relmio-searxng")).length,
        1,
      );
      assert.equal(
        remote.commands.filter((command) => command.endsWith(" down --volumes")).length,
        0,
      );
    });
  }
});

test("AI Assistant rejects a random source that repeats secrets", () => {
  assert.throws(
    () => createAssistantSecrets({ randomBytes: (size) => Buffer.alloc(size, 7), includeSearxng: true }),
    /independent|secret/i,
  );
});

test("AI Assistant refuses an incomplete generated secret environment", () => {
  assert.throws(() => createAssistantEnv({}, { includeSearxng: true }), /invalid/i);
});

test("AI Assistant reasserts managed file modes after every upload", async () => {
  const remote = createFakeRemote();
  await installAssistant({ remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() });
  const modeCommand = remote.commands.find((command) => command.startsWith("chmod 600 "));
  assert.match(modeCommand ?? "", /\.managed-by-relmio-ai-assistant/);
  assert.match(modeCommand ?? "", /\.env/);
  assert.ok(remote.commands.some((command) => command.startsWith("chmod 644 ") && command.includes("docker-compose.yml") && command.includes("searxng-settings.yml")));
  assert.ok(remote.commands.some((command) => command.startsWith("test ") && command.includes("stat -c '%a'")));
  assert.ok(remote.events.findIndex((event) => event.type === "command" && event.value === modeCommand) > remote.events.findLastIndex((event) => event.type === "upload"));
});

test("AI Assistant allows only validated companion commands and labels its generated resources", () => {
  const installation = generatedInstallation();
  const commands = [
    ASSISTANT_PRECHECK_COMMAND,
    createAssistantNetworkCollisionCommand({ networkName: "proxy", installation }),
    ...Object.values(createAssistantOwnershipAttestationCommands({ installation })),
    ...createAssistantDeploymentCommands({ installation }),
    ...Object.values(createAssistantVerificationCommands({ installation })),
  ];
  assert.doesNotThrow(() => assertAssistantOnlyCommands({ commands, installation, networkName: "proxy" }));
  assert.ok(commands.every((command) => command.includes("/docker/n8n-openai-oauth") || command.includes(installation.projectName) || command.includes("docker network inspect proxy")));
  assert.match(ASSISTANT_PRECHECK_COMMAND, /\.managed-by-relmio-root/);
  assert.ok(commands.every((command) => !/\bn8n-n8n-\d+\b/i.test(command)));
  assert.throws(
    () => assertAssistantOnlyCommands({ commands: ["docker restart n8n-n8n-1"], installation, networkName: "proxy" }),
    /assistant|n8n/i,
  );

  const compose = createAssistantComposeFile({ networkName: "proxy", installation });
  assert.match(compose, new RegExp(`io\\.relmio\\.ai-assistant\\.install-id: "${installation.installId}"`));
  assert.match(compose, new RegExp(`name: ${installation.projectName}-internal`));
  assert.doesNotMatch(compose, /^\s*ports:/m);
  assert.doesNotMatch(compose, /internal: true/);
  assert.match(createSearxngSettings(), /- json/);
});

test("AI Assistant rejects every malformed network member before inspecting any containers", async () => {
  for (const id of ["abc123456789", "z".repeat(64), "--help", `${n8nId};echo`, `${n8nId} `]) {
    const remote = createFakeRemote({ networkState: `proxy|${networkId}\n${n8nId}|n8n\n${id}|another\n` });
    await assert.rejects(
      installAssistant({ remote, networkName: "proxy", confirmed: true, includeSearxng: true }),
      /network/i,
    );
    assert.ok(!remote.commands.some(command => /docker (?:container )?inspect /u.test(command)));
    assert.deepEqual(remote.uploads, []);
  }
});

test("AI Assistant Docker ownership and alias probes fail closed when their producers fail", async () => {
  const installation = generatedInstallation();
  const ownership = createAssistantOwnershipAttestationCommands({ installation });
  assert.ok(Object.values(ownership).every((command) => !/\|\s*xargs/u.test(command)));

  const ownershipFailure = createFakeRemote({ attestationCodes: [1] });
  await assert.rejects(
    () => installAssistant({ remote: ownershipFailure, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /ownership/i,
  );
  assert.deepEqual(ownershipFailure.uploads, []);

  const aliasFailure = createFakeRemote({ collisionCode: 1 });
  await assert.rejects(
    () => installAssistant({ remote: aliasFailure, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /alias state/i,
  );
  assert.deepEqual(aliasFailure.uploads, []);

  const cleanupOwnershipFailure = createFakeRemote({
    startResult: { code: 1, stdout: "", stderr: "" },
    attestationCodes: [...Array(9).fill(0), 1],
  });
  await assert.rejects(
    () => installAssistant({ remote: cleanupOwnershipFailure, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /ownership.*cleanup|cleanup.*ownership/i,
  );
  assert.equal(cleanupOwnershipFailure.commands.filter((command) => command.endsWith(" down --volumes")).length, 0);
});

test("AI Assistant accepts unbound Compose publishers and rejects malformed publisher shapes", async () => {
  const publicationFixtures = [
    JSON.stringify([
      { Service: "relmio-sandbox-api", Publishers: null },
      { Service: "relmio-sandbox-runner-1", Publishers: [{ PublishedPort: 0, URL: "" }] },
      { Service: "relmio-searxng", Publishers: null },
    ]),
    [
      { Service: "relmio-sandbox-api", Publishers: [{ PublishedPort: 0, URL: "" }] },
      { Service: "relmio-sandbox-runner-1", Publishers: null },
      { Service: "relmio-searxng", Publishers: [{ PublishedPort: 0, URL: "" }] },
    ].map((service) => JSON.stringify(service)).join("\n"),
  ];
  for (const stdout of publicationFixtures) {
    const remote = createFakeRemote({ publicationResult: { code: 0, stdout, stderr: "" } });
    await installAssistant({ remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() });
    assert.equal(remote.commands.filter((command) => command.endsWith(" down --volumes")).length, 0);
  }

  const malformed = createFakeRemote({
    publicationResult: {
      code: 0,
      stdout: JSON.stringify([
        { Service: "relmio-sandbox-api", Publishers: {} },
        { Service: "relmio-sandbox-runner-1", Publishers: [] },
        { Service: "relmio-searxng", Publishers: [] },
      ]),
      stderr: "",
    },
  });
  await assert.rejects(
    () => installAssistant({ remote: malformed, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /published-port/i,
  );
  assert.equal(malformed.commands.filter((command) => command.endsWith(" down --volumes")).length, 1);
});

test("AI Assistant makes one ownership-attested cleanup attempt for every post-start safety failure", async () => {
  const failures = [
    { startResult: { code: 1, stdout: "", stderr: "" }, label: "startup" },
    { healthResult: { code: 1, stdout: "", stderr: "" }, label: "health" },
    { runningResult: { code: 0, stdout: "relmio-sandbox-api\n", stderr: "" }, label: "running" },
    { publicationResult: { code: 0, stdout: "not-json", stderr: "" }, label: "malformed publication" },
    {
      publicationResult: {
        code: 0,
        stdout: JSON.stringify([
          { Service: "relmio-sandbox-api", Publishers: [{ PublishedPort: 8080, URL: "0.0.0.0" }] },
          { Service: "relmio-sandbox-runner-1", Publishers: [] },
          { Service: "relmio-searxng", Publishers: [] },
        ]),
        stderr: "",
      },
      label: "published port",
    },
  ];
  for (const failure of failures) {
    const remote = createFakeRemote(failure);
    await assert.rejects(
      () => installAssistant({ remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
      /companion|sandbox|published|running/i,
      failure.label,
    );
    assert.equal(remote.commands.filter((command) => command.endsWith(" down --volumes")).length, 1, failure.label);
  }

  const cleanupFailure = createFakeRemote({
    startResult: { code: 1, stdout: "", stderr: "" },
    cleanupResult: { code: 1, stdout: "", stderr: "" },
  });
  await assert.rejects(
    () => installAssistant({ remote: cleanupFailure, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes() }),
    /cleanup could not be confirmed/i,
  );
  assert.equal(cleanupFailure.commands.filter((command) => command.endsWith(" down --volumes")).length, 1);
});

test("AI Assistant does not remove the deployment after losing startup or health acknowledgement", async () => {
  for (const phase of ["startResult", "healthResult"]) {
    const error = Object.assign(new Error("Lost VPS acknowledgement"), { remoteOutcomeUnknown: true, timedOut: true });
    const remote = createFakeRemote({ [phase]: error });
    await assert.rejects(installAssistant({
      remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes(),
    }), failure => failure === error && failure.remoteOutcomeUnknown === true && failure.timedOut === true);
    assert.equal(remote.commands.some(command => command.endsWith(" down --volumes")), false);
  }
});

test("AI Assistant keeps the startup error if confirmed startup failure also fails cleanup", async () => {
  const error = Object.assign(new Error("Startup failed"), { code: "fixture_startup_failure" });
  const remote = createFakeRemote({ startResult: error, cleanupResult: { code: 1, stdout: "", stderr: "" } });
  await assert.rejects(installAssistant({
    remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes(),
  }), failure => {
    assert.equal(failure, error);
    assert.equal(failure.code, "fixture_startup_failure");
    assert.match(failure.safeMessage, /cleanup could not be confirmed/i);
    return true;
  });
  assert.equal(remote.commands.filter(command => command.endsWith(" down --volumes")).length, 1);
});

test("AI Assistant retains a cleanup timeout after startup exits nonzero", async () => {
  const cleanupError = Object.assign(new Error("Cleanup acknowledgement lost"), { remoteOutcomeUnknown: true, timedOut: true });
  const remote = createFakeRemote({ startResult: { code: 1, stdout: "", stderr: "" }, cleanupResult: cleanupError });
  await assert.rejects(installAssistant({
    remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes(),
  }), error => error !== cleanupError && error.remoteOutcomeUnknown === true && error.timedOut === true);
  assert.equal(remote.commands.filter(command => command.endsWith(" down --volumes")).length, 1);
});

test("AI Assistant retains the startup failure and re-attestation uncertainty without removing the companion", async () => {
  const startup = new Error("Startup failed");
  const recheck = Object.assign(new Error("Ownership recheck outcome unknown"), { remoteOutcomeUnknown: true, timedOut: true });
  const remote = createFakeRemote({ startResult: startup });
  const exec = remote.exec.bind(remote);
  let started = false;
  remote.exec = async command => {
    if (started && command.includes("io.relmio.ai-assistant.install-id")) throw recheck;
    if (command.includes(" up -d --wait --wait-timeout 90 ")) started = true;
    return exec(command);
  };
  await assert.rejects(installAssistant({
    remote, networkName: "proxy", confirmed: true, includeSearxng: true, randomBytes: sequenceRandomBytes(),
  }), error => error === startup && error.remoteOutcomeUnknown === true && error.timedOut === true);
  assert.ok(!remote.commands.some(command => command.endsWith(" down --volumes")));
});

async function assistantWizard(t, remote) {
  remote.close = () => {};
  const wizard = await startWizardServer({
    sessionToken,
    uiFiles: { "/assistant": "assistant", "/assistant.js": "", "/styles.css": "" },
    services: {
      async scanHostFingerprint() { return `SHA256:${"a".repeat(43)}`; },
      async connectVerified(request) { return verifiedSshFixture(request, remote); },
      async discoverN8n() {
        return { dockerVersion: "28", composeVersion: "2", containers: [{ name: "n8n", id: "1", image: "n8nio/n8n", state: "running" }] };
      },
      async discoverNetworks() {
        return { networks: ["proxy"], recommended: "proxy", instanceAi: { status: "enabled" }, support: { proxy: { supported: true } } };
      },
    },
  });
  t.after(() => wizard.close());
  const request = (path, body = {}) => fetch(`${wizard.origin}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Origin": wizard.origin, "X-Setup-Token": sessionToken },
    body: JSON.stringify(body),
  });
  await request("/api/ssh/fingerprint", { host: "vps.example.test", port: 22 });
  await request("/api/ssh/connect", { host: "vps.example.test", port: 22, username: "root", useAgent: false, privilege: "root", password: "x".repeat(32), expectedFingerprint: `SHA256:${"a".repeat(43)}` });
  await request("/api/discover");
  await request("/api/networks", { containerName: "n8n" });
  return request;
}

const selection = { containerName: "n8n", networkName: "proxy", includeSearxng: true };

test("Assistant review identifies the installed sandbox and binds key rotation to approval", async t => {
  const previous = generatedInstallation();
  const remote = createFakeRemote({ precheckState: `managed\n${serializeAssistantMarker(previous)}` });
  const request = await assistantWizard(t, remote);
  const review = await (await request("/api/assistant/plan", selection)).json();
  assert.equal(review.existingInstallId, previous.installId);
  assert.equal(review.existingIncludeSearxng, true);
  assert.equal(review.networkId, networkId);
  assert.equal(review.updateMode, "update");
  assert.equal(remote.uploads.length, 0);
  const body = { ...selection, planId: review.planId, confirmed: true };
  for (const rotateKey of [true, "false", 1, null]) {
    assert.equal((await request("/api/assistant/install", { ...body, rotateKey })).status, 400);
  }
  assert.equal((await request("/api/assistant/install", { ...body, updateMode: "rotate-key" })).status, 400);
  assert.equal(remote.uploads.length, 0);
  const result = await (await request("/api/assistant/install", body)).json();
  assert.equal("sandboxApiKey" in result, false);
  assert.equal("N8N_SANDBOX_SERVICE_API_KEY" in result.n8nSettings, false);
});

test("Assistant review keeps previously enabled search, but refuses to turn it off at apply", async t => {
  const remote = createFakeRemote({ precheckState: `managed\n${serializeAssistantMarker(generatedInstallation())}` });
  const request = await assistantWizard(t, remote);
  const unchecked = { ...selection, includeSearxng: false };
  const review = await (await request("/api/assistant/plan", unchecked)).json();
  assert.equal(review.includeSearxng, true);
  assert.equal(review.existingIncludeSearxng, true);
  assert.equal(review.updateMode, "update");
  const refused = await request("/api/assistant/install", { ...unchecked, confirmed: true, planId: review.planId });
  assert.equal(refused.status, 400);
  assert.equal(remote.uploads.length, 0);
});

test("Assistant cannot add search on a network without the existing sandbox", async t => {
  const previous = { ...generatedInstallation(), includeSearxng: false };
  const remote = createFakeRemote({ precheckState: `managed\n${serializeAssistantMarker(previous)}`,
    networkState: `proxy|${networkId}\n${n8nId}|n8n\n`, collisionState: `${n8nId}||\n` });
  const request = await assistantWizard(t, remote);
  assert.equal((await request("/api/assistant/plan", selection)).status, 400);
  assert.equal(remote.uploads.length, 0);
  assert.ok(!remote.commands.some(command => / up -d | down | rm -sf |^chmod /u.test(command)));
});

test("Assistant refuses to rely on edited Compose files for recovery", { skip: process.platform === "win32" }, async t => {
  const { remote, oldFiles, directory } = await updateFixture(t);
  const request = await assistantWizard(t, remote);
  await writeFile(join(directory, "docker-compose.yml"), oldFiles["docker-compose.yml"].replace("relmio-sandbox-api:", "unmanaged:"));
  assert.equal((await request("/api/assistant/plan", selection)).status, 400);
  assert.ok(!remote.commands.some(command => / up -d | down | rm -sf |^chmod /u.test(command)));
});

test("an unreviewed first install cannot overwrite a companion that appeared later", async t => {
  const remote = createFakeRemote();
  const request = await assistantWizard(t, remote);
  const review = await (await request("/api/assistant/plan", selection)).json();
  const exec = remote.exec.bind(remote);
  remote.exec = async command => command === ASSISTANT_PRECHECK_COMMAND
    ? { code: 0, stdout: `managed\n${serializeAssistantMarker(generatedInstallation())}` } : exec(command);
  const response = await request("/api/assistant/install", { ...selection, planId: review.planId, confirmed: true });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /review/i);
  assert.equal(remote.uploads.length, 0);
});

test("Assistant rechecks same-name replacements while holding the server lock", async t => {
  for (const change of ["installation", "network", "container", "search"]) {
    const previous = { ...generatedInstallation(), includeSearxng: false };
    const remote = createFakeRemote({ precheckState: `managed\n${serializeAssistantMarker(previous)}` });
    const request = await assistantWizard(t, remote);
    const review = await (await request("/api/assistant/plan", selection)).json();
    assert.equal(review.existingIncludeSearxng, false);
    assert.equal(review.updateMode, "enable-searxng");
    const exec = remote.exec.bind(remote);
    let locked = false;
    remote.exec = async command => {
      const result = await exec(command);
      if (command.includes("mkdir /docker/n8n-openai-oauth/.assistant-operation.lock")) locked = true;
      if (locked && command === ASSISTANT_PRECHECK_COMMAND && ["installation", "search"].includes(change)) {
        result.stdout = `managed\n${serializeAssistantMarker({ ...previous,
          ...(change === "search" ? { includeSearxng: true } : { installId: "e".repeat(32) }) })}`;
      }
      if (locked && command.includes("docker network inspect ")) {
        if (change === "network") result.stdout = result.stdout.replace(networkId, "f".repeat(64));
        if (change === "container") result.stdout = result.stdout.replace(n8nId, "f".repeat(64));
      }
      return result;
    };
    const refused = await request("/api/assistant/install", { ...selection, confirmed: true, planId: review.planId });
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /review/i);
    assert.equal(remote.uploads.length, 0);
    assert.ok(!remote.commands.some(command => / up -d | down | rm -sf /u.test(command)));
  }
});

test("assistant route requires a fresh discovered network plan before installation", async (t) => {
  const remote = createFakeRemote();
  const request = await assistantWizard(t, remote);
  const stale = await request("/api/assistant/install", { containerName: "n8n", networkName: "proxy", includeSearxng: true, confirmed: true });
  assert.equal(stale.status, 400);
  const plan = await request("/api/assistant/plan", { containerName: "n8n", networkName: "proxy", includeSearxng: true });
  assert.equal(plan.status, 200);
  const { planId, networkId: reviewedId, existingInstallId, updateMode } = await plan.json();
  assert.equal(reviewedId, networkId);
  assert.equal(existingInstallId, null);
  assert.equal(updateMode, "install");
  assert.equal(remote.uploads.length, 0);
  const installed = await request("/api/assistant/install", { ...selection, confirmed: true, planId });
  assert.equal(installed.status, 200);
  const result = await installed.json();
  const key = result.n8nSettings.N8N_SANDBOX_SERVICE_API_KEY;
  assert.ok(key?.length === 43);
  assert.equal(JSON.stringify(result).split(key).length - 1, 1);
  assert.equal(result.includeSearxng, true);
});
