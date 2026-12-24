import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import * as fs from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";

import {
  acquireLocalEndpointChangeLock, activateLocalClientCredentialRotation, attestLocalGrokBuildInstallation,
  getLocalDockerStatus, getManagedLocalEndpointStatus, installLocalEndpoint,
  inspectStoppedLocalSiwcInstallation, manageLocalSiwcInstallation,
  readLocalSiwcConnection, renewLocalSiwcSignIn, updateLocalSiwcRuntime,
  prepareLocalClientCredentialRotation, resolveLocalInstallRoot,
  reviewLocalCodexLegacyMigration, reviewLocalCodexSiwcReplacement,
  reviewLocalSiwcResume, reconcileLocalSiwcHandoff,
} from "../src/services/local-installer.js";
import { GROK_BUILD_CLI_VERSION, NODE_24_IMAGE } from "../src/domain/local-endpoints.js";
import { runGrokBuildLogin } from "../src/services/grok-login.js";
import { runSiwcHandoffCli } from "../src/services/siwc-handoff.mjs";
import { CODEX_CLI_VERSION } from "../src/gateway/openai-oauth-sidecar.mjs";
import {
  commitAuthorization, getAccessToken, listRegistrations, setPlanEnabled, readRegistration,
} from "../src/services/siwc-session.mjs";
import { failLocalAcceptPreparation, withTestLocalSecurity } from "./helpers/local-security.js";
import { signInAgain } from "./helpers/siwc-sign-in.js";
import { acquireLocalIntegrationLifecycleLock } from "../src/services/local-integration-lifecycle-lock.js";
import { RELEASE_SHA256, oneByteEdit, releaseFiles } from "./fixtures/local-companions-releases.mjs";

const DOCKER_HOST = process.platform === "win32"
  ? "npipe:////./pipe/dockerDesktopLinuxEngine" : "unix:///var/run/docker.sock";
const installId = "d".repeat(32);
const CONTAINER_ID = "c".repeat(64);
const IMAGE_ID = `sha256:${"7".repeat(64)}`;
const UPDATED_IMAGE_ID = `sha256:${"5".repeat(64)}`;
const registrationId = "registration_codex_test";

async function fixture(t, target = "codex-chat") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-codex-siwc-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const homeDirectory = join(root, "user");
  await (await import("node:fs/promises")).mkdir(homeDirectory);
  const registration = { storageRoot: join(root, "source"), registrationId };
  const destinationRoot = join(root, "destination");
  const connected = await commitAuthorization({
    ...registration, clientId: "oaiapp_codex_fixture", runtimeId: "wizard",
    identity: { issuer: "https://auth.openai.com", subject: randomUUID() },
    tokens: {
      access_token: "fake-codex-access", refresh_token: "fake-codex-refresh",
      token_type: "Bearer", expires_in: 3600,
      scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct",
    },
  });
  const enabled = await setPlanEnabled(registration, {
    enabled: true, expectedGeneration: connected.generation,
  });
  const authBinding = {
    registrationId, clientId: "oaiapp_codex_fixture", generation: enabled.generation,
    ownerHostId: enabled.ownerHostId, ownerRuntimeId: enabled.ownerRuntimeId,
  };
  const plan = { target, port: target === "codex-chat" ? 14501 : 14500, authBinding };
  return { homeDirectory, registration, destinationRoot, authBinding, plan };
}

const fakeRevocationProvider = async url => {
  if (url.endsWith("/.well-known/openid-configuration")) {
    return Response.json({
      issuer: "https://auth.openai.com",
      authorization_endpoint: "https://auth.openai.com/api/accounts/authorize",
      token_endpoint: "https://auth.openai.com/api/accounts/oauth/token",
      jwks_uri: "https://auth.openai.com/.well-known/jwks.json",
      revocation_endpoint: "https://auth.openai.com/api/accounts/oauth/revoke",
    });
  }
  if (url.endsWith("/api/accounts/oauth/revoke")) return new Response(null, { status: 200 });
  if (url === `https://api.openai.com/v1/models?client_version=${CODEX_CLI_VERSION}`) return Response.json({
    models: [{ slug: "selected-model", display_name: "Selected model", visibility: "list" }],
  });
  throw new Error("Unexpected provider request in local fixture.");
};

// What Docker makes of the Codex files in an install folder. COPY keeps a file's owner and private mode unless
// the Dockerfile changes them, and Node.js 24.24 does not start when it cannot read package.json.
async function buildCodexImage(installRoot) {
  const dockerfile = await readFile(join(installRoot, "Dockerfile"), "utf8");
  return {
    starts: /^COPY --chown=node:node package\.json /mu.test(dockerfile) || ((await stat(join(installRoot, "package.json"))).mode & 0o004) !== 0,
    storeMode: /chmod 0700 \/home\/node\/\.relmio-siwc\b/u.test(dockerfile) ? 0o700 : 0o755,
  };
}

function fakeDocker({
  target, destinationRoot, failAccept = false, failStart = false, foreignResource = false,
  contextHost = DOCKER_HOST, projectInstallId = installId,
  selectedRegistrationId = registrationId, containerId = CONTAINER_ID, loseAcceptAck = false,
  imageMissing = false, tagMissing = false,
} = {}) {
  const calls = [];
  const grok = target === "xai-grok-build";
  const service = grok ? "grok-build" : target === "codex-chat" ? "codex-chat" : "codex";
  const projectName = `relmio-${target}-${projectInstallId}`;
  const ownTag = target === "codex-chatgpt" ? `${projectName}-codex` : `${projectName}:local`;
  const port = grok ? 14502 : target === "codex-chat" ? 14501 : 14500;
  const containerPort = target === "codex-chatgpt" ? 4500 : port;
  const volumes = grok ? ["grok-home"] : ["codex-state", "siwc-store", "codex-workspace"];
  // The tag Compose gives the service image; native Codex has no `image:` key. Replacement tests
  // route several projects through one runner, so any install of this target matches.
  const serviceImage = grok ? /^relmio-grok-build-[a-f0-9]{32}:local$/u
    : target === "codex-chat" ? /^relmio-codex-chat-[a-f0-9]{32}:local$/u : /^relmio-codex-chatgpt-[a-f0-9]{32}-codex$/u;
  let imageBuilt = false;
  let volumesReady = false;
  let installed = false;
  let running = false;
  let neverStarted = false;
  let builtImage = IMAGE_ID;
  let codexImage = { starts: true, storeMode: 0o700 };
  let containerImage = projectInstallId === installId ? IMAGE_ID : `sha256:${"6".repeat(64)}`;
  const tags = new Map([[ownTag, IMAGE_ID]]);
  const labels = resource => [
    `com.docker.compose.project=${projectName}`,
    "io.relmio.managed=true", `io.relmio.target=${target}`,
    `io.relmio.install=${projectInstallId}`,
    ...(resource ? [`com.docker.compose.${resource}=default`] : []),
  ].join(",");
  const networkId = projectInstallId === installId ? "8".repeat(64) : "9".repeat(64);
  const cli = async (command, spec) => {
    let stdout = "";
    await runSiwcHandoffCli({
      command, storageRoot: destinationRoot, runtimeId: projectInstallId,
      registrationId: spec.args.includes("exec") ? selectedRegistrationId :
        spec.args.find(arg => arg.startsWith("RELMIO_REGISTRATION_ID="))?.split("=")[1],
      input: Readable.from(spec.input ? [spec.input] : []),
      output: { write(value) { stdout += value; } },
      sessionDeps: { fetchImpl: fakeRevocationProvider },
    });
    return { code: 0, stdout };
  };
  const runner = async spec => {
    calls.push(spec);
    const args = spec.args;
    const joined = args.join(" ");
    const ok = stdout => ({ code: 0, stdout, stderr: "" });
    if (args[0] === "image" && args[1] === "tag") { tags.set(args[3], args[2]); return ok(""); }
    if (args[0] === "image" && args[1] === "rm") return tags.delete(args[2]) ? ok("") : { code: 1, stdout: "", stderr: "No such image" };
    if (args[0] === "image" && args[1] === "inspect") {
      const image = args.at(-1);
      if (!imageMissing && image === `sha256:${"7".repeat(64)}` && !args.includes("{{.Id}}")) {
        return ok(JSON.stringify({ Id: image, Labels: {
          "com.docker.compose.project": projectName, "com.docker.compose.service": service,
        } }));
      }
      return !imageMissing && (image === `sha256:${"7".repeat(64)}` ||
        (serviceImage.test(image) && !(tagMissing && image === ownTag)))
        ? ok(`${tags.get(image) ?? IMAGE_ID}\n`) : { code: 1, stdout: "", stderr: "No such image" };
    }
    if (joined === "context inspect --format {{json .Endpoints.docker.Host}}") return ok(`${JSON.stringify(contextHost)}\n`);
    if (joined === "context show") return ok("desktop-linux\n");
    if (args[0] === "network" && args[1] === "inspect" &&
        args.at(-1) === `${projectName}_default`) {
      return ok(JSON.stringify({ Id: networkId, Name: `${projectName}_default` }));
    }
    if (args[0] === "volume" && args[1] === "inspect") return ok(JSON.stringify({
      Name: args.at(-1), CreatedAt: "2026-10-04T00:00:00Z", Driver: "local",
      Mountpoint: `/var/lib/docker/volumes/${args.at(-1)}/_data`,
    }));
    if (args[0] === "container" && args[1] === "inspect" &&
        [containerId, `${projectName}-${service}-1`].includes(args.at(-1))) {
      return ok(JSON.stringify({
        Id: containerId, Name: `/${projectName}-${service}-1`,
        Image: containerImage,
        State: { Running: running, Paused: false },
        Config: { Image: ownTag, Labels: {
          "com.docker.compose.project": projectName,
          "com.docker.compose.service": service,
          "io.relmio.managed": "true",
          "io.relmio.target": target,
          "io.relmio.install": projectInstallId,
        } },
        NetworkSettings: { Networks: { [`${projectName}_default`]: { NetworkID: networkId } } },
        Mounts: volumes.map((name, index) => ({
          Type: "volume", Name: `${projectName}_${name}`,
          Destination: ["/home/node/.codex", "/home/node/.relmio-siwc", "/workspace"][index],
        })),
      }));
    }
    if (args.includes(projectName) && joined.includes("config --format json")) {
      return ok(JSON.stringify({
        services: { [service]: {
          build: { context: ".", dockerfile: "Dockerfile" },
          environment: {
            RELMIO_REGISTRATION_ID: selectedRegistrationId,
            RELMIO_RUNTIME_ID: projectInstallId,
            N8N_OPENAI_OAUTH_HOME: "/home/node/.relmio-siwc",
          },
          volumes: volumes.map((name, index) => ({
            source: name,
            target: ["/home/node/.codex", "/home/node/.relmio-siwc", "/workspace"][index],
          })),
          ports: [{ published: String(port), host_ip: "127.0.0.1", target: containerPort }],
        } },
        networks: { default: { name: `${projectName}_default` } },
        volumes: Object.fromEntries(volumes.map(name => [name, { name: `${projectName}_${name}` }])),
      }));
    }
    if (["ps", "network", "volume"].includes(args[0]) && args.includes("--filter") &&
        args.some(value => value === `label=com.docker.compose.project=${projectName}`)) {
      if (args[0] === "ps") return ok(installed ? `${JSON.stringify({
        ID: containerId, Names: `${projectName}-${service}-1`, Labels: `${labels()},com.docker.compose.service=${service}`,
      })}\n` : "");
      if (args[0] === "network") return ok(volumesReady ? `${JSON.stringify({
        Name: `${projectName}_default`, Labels: labels("network"),
      })}\n` : "");
      return ok(volumesReady ? volumes.map(name => JSON.stringify({
        Name: `${projectName}_${name}`,
        Labels: `${labels()},com.docker.compose.volume=${name}`,
      })).join("\n") + "\n" : "");
    }
    if (joined.includes("ps --all -q") || joined.includes("ps -q")) return ok(installed ? `${containerId}\n` : "");
    if (joined.includes("ps --status running --services")) return ok(running ? `${service}\n` : "");
    if (joined.includes("ps --all --format json") || joined.includes("ps --format json")) {
      return ok(installed ? JSON.stringify({ Name: `${projectName}-${service}-1`, Service: service,
        State: running ? "running" : neverStarted ? "created" : "exited", Health: neverStarted ? "" : "healthy",
        Publishers: running ? [{ URL: "127.0.0.1", PublishedPort: port, TargetPort: containerPort, Protocol: "tcp" }] : [] }) : "");
    }
    if (args.includes("/app/services/siwc-handoff.mjs")) {
      if (!codexImage.starts) return { code: 1, stdout: "", stderr: "Error: EACCES: permission denied, open '/app/package.json'" };
      // A volume takes the mode of the image's folder for as long as it is empty. Windows has no such modes.
      if (process.platform !== "win32") {
        await mkdir(destinationRoot, { recursive: true });
        if (!(await readdir(destinationRoot)).length) await chmod(destinationRoot, codexImage.storeMode);
      }
      const command = args.at(-1);
      if (command === "accept" && failAccept) throw new Error("Docker response ambiguous");
      if (command === "account" && args.includes("exec") && !running) return { code: 1, stdout: "" };
      if (command === "host") volumesReady = true;
      const result = await cli(command, spec);
      if (command === "accept" && loseAcceptAck) throw new Error("Lost acknowledgment after commit");
      return result;
    }
    if (grok && args.at(-1) === "--version") return ok(`grok ${GROK_BUILD_CLI_VERSION} (abcdef0)\n`);
    if (joined.includes(`build ${service}`)) {
      assert.equal(spec.timeoutMs, 600_000, "a first build can take minutes");
      if (!grok) codexImage = await buildCodexImage(spec.cwd);
      imageBuilt = true; tags.set(ownTag, builtImage);
      return ok("");
    }
    if (joined.includes(`rm --force ${service}`)) {
      assert.equal(running, false, "Compose removes only a stopped container");
      installed = false;
      return ok("");
    }
    if (joined.includes("up --no-start")) {
      installed = true; neverStarted = true; containerImage = tags.get(ownTag);
      return ok("");
    }
    if (joined.includes("up -d --wait")) {
      if (failStart || !codexImage.starts) return { code: 1, stdout: "", stderr: "start failed" };
      // Codex creates its volumes with the host helper first; Grok gets its network and volume here.
      installed = true; running = true; volumesReady = true; neverStarted = false;
      if (projectInstallId === installId) containerImage = tags.get(ownTag);
      return ok("");
    }
    if (joined.includes(`stop --timeout 30 ${service}`)) { running = false; return ok(""); }
    if (foreignResource) return { code: 1, stdout: "", stderr: "foreign resource" };
    return ok("");
  };
  runner.calls = calls;
  runner.setBuiltImage = value => { builtImage = value; };
  runner.docker = () => ({ container: installed ? containerImage : null, running, tags: Object.fromEntries(tags) });
  runner.isBuilt = () => imageBuilt;
  runner.setFailStart = value => { failStart = value; };
  runner.setRegistrationId = value => { selectedRegistrationId = value; };
  runner.setFailAccept = value => { failAccept = value; };
  runner.setImageMissing = value => { imageMissing = value; };
  runner.setTagMissing = value => { tagMissing = value; };
  return runner;
}

async function legacyFixture(homeDirectory, target = "codex-chat") {
  const oldInstallId = "e".repeat(32);
  const oldProject = `relmio-${target}-${oldInstallId}`;
  const installRoot = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
  const root = join(homeDirectory, ".relmio");
  await mkdir(installRoot, { recursive: true, mode: 0o700 });
  await writeFile(join(root, ".managed-by-relmio-root.json"),
    `${JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" })}\n`, { mode: 0o600 });
  const marker = {
    schemaVersion: 2, target, port: target === "codex-chat" ? 14501 : 14500,
    dockerHost: DOCKER_HOST, installId: oldInstallId, projectName: oldProject,
  };
  for (const [filename, contents] of Object.entries({
    ".managed-by-relmio.json": `${JSON.stringify(marker)}\n`,
    "docker-compose.yml": "services:\n  codex-chat:\n    image: legacy-owned\n",
    "Dockerfile": "FROM node:22-bookworm-slim\n",
    ".dockerignore": "**\n!Dockerfile\n",
    "config.toml": "forced_login_method = \"chatgpt\"\n",
    "requirements.toml": "allowed_login_methods = [\"chatgpt\"]\n",
    "gateway.mjs": "export const legacy = true;\n",
  })) await writeFile(join(installRoot, filename), contents, { mode: 0o600 });
  return { oldInstallId, oldProject, installRoot };
}

function fakeLegacyDocker({ target, destinationRoot, oldInstallId, oldProject, failAccept = false }) {
  const fresh = fakeDocker({ target, destinationRoot, failAccept });
  const calls = [];
  const oldService = target === "codex-chat" ? "codex-chat" : "codex";
  const oldContainerId = "f".repeat(64);
  const oldNetworkId = "8".repeat(64);
  const oldVolumes = ["codex-home", "codex-workspace"];
  let oldImageId = `sha256:${"7".repeat(64)}`;
  let oldRunning = true;
  const labels = resource => [
    `com.docker.compose.project=${oldProject}`,
    "io.relmio.managed=true", `io.relmio.target=${target}`,
    `io.relmio.install=${oldInstallId}`,
    ...(resource ? [`com.docker.compose.${resource}=${resource === "network" ? "default" : resource}`] : []),
  ].join(",");
  const ok = stdout => ({ code: 0, stdout, stderr: "" });
  const runner = async spec => {
    calls.push(spec);
    const args = spec.args;
    const joined = args.join(" ");
    if (args[0] === "network" && args[1] === "inspect" &&
        args.at(-1) === `${oldProject}_default`) {
      return ok(JSON.stringify({ Id: oldNetworkId, Name: `${oldProject}_default` }));
    }
    if (args[0] === "container" && args[1] === "inspect" && args.at(-1) === oldContainerId) {
      return ok(JSON.stringify({
        Id: oldContainerId, Image: oldImageId,
        Config: { Labels: {
          "com.docker.compose.project": oldProject,
          "com.docker.compose.service": oldService,
          "io.relmio.managed": "true",
          "io.relmio.target": target,
          "io.relmio.install": oldInstallId,
        } },
        State: { Running: oldRunning, Paused: false },
        NetworkSettings: { Networks: { [`${oldProject}_default`]: { NetworkID: oldNetworkId } } },
        Mounts: oldVolumes.map((name, index) => ({
          Type: "volume", Name: `${oldProject}_${name}`,
          Destination: index === 0 ? "/home/node/.codex" : "/workspace",
        })),
      }));
    }
    if (["ps", "network", "volume"].includes(args[0]) &&
        args.includes(`label=com.docker.compose.project=${oldProject}`)) {
      if (args[0] === "ps") return ok(`${JSON.stringify({
        Names: `${oldProject}-${oldService}-1`,
        Labels: `${labels()},com.docker.compose.service=${oldService}`,
      })}\n`);
      if (args[0] === "network") return ok(`${JSON.stringify({
        Name: `${oldProject}_default`, Labels: labels("network"),
      })}\n`);
      return ok(oldVolumes.map(name => JSON.stringify({
        Name: `${oldProject}_${name}`,
        Labels: `${labels()},com.docker.compose.volume=${name}`,
      })).join("\n") + "\n");
    }
    if (args.includes(oldProject)) {
      if (joined.includes("config --format json")) return ok(JSON.stringify({
        services: { [oldService]: {
          volumes: oldVolumes.map((name, index) => ({
            source: name, target: index === 0 ? "/home/node/.codex" : "/workspace",
          })),
          ports: [{ published: target === "codex-chat" ? "14501" : "14500",
            host_ip: "127.0.0.1", target: target === "codex-chat" ? 14501 : 4500 }],
        } },
        networks: { default: { name: `${oldProject}_default` } },
        volumes: Object.fromEntries(oldVolumes.map(name => [name, { name: `${oldProject}_${name}` }])),
      }));
      if (joined.includes(`ps --all -q ${oldService}`)) return ok(`${oldContainerId}\n`);
      if (joined.includes(`stop --timeout 30 ${oldService}`)) {
        oldRunning = false;
        return ok("");
      }
    }
    return fresh(spec);
  };
  runner.calls = calls;
  runner.oldVolumeNames = oldVolumes.map(name => `${oldProject}_${name}`);
  runner.isOldRunning = () => oldRunning;
  runner.setOldImageId = value => { oldImageId = value; };
  return runner;
}

function deps(homeDirectory, runProcess, extra = {}) {
  return withTestLocalSecurity({
    env: {}, homeDirectory, runProcess,
    randomBytes: () => Buffer.alloc(32, 0xdd),
    isPortAvailable: async () => true,
    fetchImpl: async () => ({ ok: true }),
    verifyCodexCapability: async () => {},
    ...extra,
  });
}

test("standalone SuperGrok rotation revokes the old bearer and restores both files on failure", async t => {
  const homeDirectory = await realpath(await mkdtemp(join(tmpdir(), "relmio-grok-rotate-")));
  t.after(() => rm(homeDirectory, { recursive: true, force: true }));
  const target = "xai-grok-build";
  const root = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
  const compose = join(root, "docker-compose.yml");
  const marker = join(root, ".managed-by-relmio.json");
  const docker = fakeDocker({ target });
  let activeVerifier;
  let failRecreate = false;
  let attemptedMarkerVerifier;
  const runProcess = async spec => {
    if (spec.args.includes("--force-recreate") && failRecreate) {
      failRecreate = false;
      attemptedMarkerVerifier = JSON.parse(await readFile(marker, "utf8")).tokenSha256;
      return { code: 1, stdout: "", stderr: "recreate failed" };
    }
    const result = await docker(spec);
    if (spec.args.includes("up") && result.code === 0) {
      activeVerifier = (await readFile(compose, "utf8")).match(/RELMIO_GATEWAY_TOKEN_SHA256: ([a-f0-9]{64})/u)?.[1];
    }
    return result;
  };
  const fetchImpl = async (url, options) => {
    if (url.endsWith("/health")) return new Response(null, { status: 200 });
    assert.equal(new URL(url).pathname, "/auth/verify");
    const verifier = createHash("sha256").update(options.headers.Authorization.slice("Bearer ".length)).digest("hex");
    return new Response(null, { status: verifier === activeVerifier ? 200 : 401 });
  };
  const verify = async key => (await fetchImpl("http://127.0.0.1:14502/auth/verify", {
    headers: { Authorization: `Bearer ${key}` },
  })).status;
  const dependencies = deps(homeDirectory, runProcess, { fetchImpl });
  const installed = await installLocalEndpoint({ plan: { target, port: 14502 }, confirmed: true }, dependencies);
  assert.equal(await verify(installed.clientCredential), 200);

  const stage = byte => prepareLocalClientCredentialRotation({ target }, {
    ...dependencies, randomBytes: () => Buffer.alloc(32, byte),
  });
  const rotated = await stage(0xee);
  const stale = await stage(0xab);
  await activateLocalClientCredentialRotation(rotated, dependencies);
  assert.equal(await verify(installed.clientCredential), 401);
  assert.equal(await verify(rotated.clientCredential), 200);
  const previousCompose = await readFile(compose, "utf8");
  const previousMarker = await readFile(marker, "utf8");
  assert.equal(JSON.parse(previousMarker).tokenSha256, rotated.tokenSha256);

  const assertNoStaleWrites = async (pending, deps, root, dockerCalls) => {
    const composePath = join(root, "docker-compose.yml");
    const markerPath = join(root, ".managed-by-relmio.json");
    const files = [composePath, markerPath];
    const before = await Promise.all(files.map(path => readFile(path, "utf8")));
    const callsBefore = dockerCalls.length;
    let writes = 0;
    await assert.rejects(() => activateLocalClientCredentialRotation(pending, {
      ...deps,
      fileSystem: { ...fs, async writeFile(path, ...args) {
        if (files.some(file => path === file || path.startsWith(`${file}.tmp-`))) writes += 1;
        return fs.writeFile(path, ...args);
      } },
    }), { statusCode: 409 });
    assert.equal(writes, 0);
    assert.equal(dockerCalls.slice(callsBefore).some(({ args }) => args.includes("--force-recreate")), false);
    assert.deepEqual(await Promise.all(files.map(path => readFile(path, "utf8"))), before);
  };
  await assertNoStaleWrites(stale, dependencies, root, docker.calls);

  // A separately installed project with the same bearer still has a different identity.
  const replacementHome = await realpath(await mkdtemp(join(tmpdir(), "relmio-grok-replacement-")));
  t.after(() => rm(replacementHome, { recursive: true, force: true }));
  const replacementDocker = fakeDocker({ target, projectInstallId: "11".repeat(16) });
  const replacementRoot = await resolveLocalInstallRoot({ target, homeDirectory: replacementHome, env: {} });
  let randomCalls = 0;
  const replacementDeps = deps(replacementHome, replacementDocker, {
    randomBytes: () => Buffer.alloc(32, randomCalls++ === 0 ? 0x11 : 0xee),
  });
  const replacement = await installLocalEndpoint({ plan: { target, port: 14502 }, confirmed: true }, replacementDeps);
  assert.equal(replacement.clientCredential, rotated.clientCredential);
  await assertNoStaleWrites(await stage(0xbc), replacementDeps, replacementRoot, replacementDocker.calls);

  const rejected = await stage(0xff);
  failRecreate = true;
  await assert.rejects(() => activateLocalClientCredentialRotation(rejected, dependencies));
  assert.equal(attemptedMarkerVerifier, rejected.tokenSha256);
  assert.equal(await readFile(compose, "utf8"), previousCompose);
  assert.equal(await readFile(marker, "utf8"), previousMarker);
  assert.equal(await verify(rotated.clientCredential), 200);
  assert.equal(await verify(rejected.clientCredential), 401);
});

// The files every listed release generated, written over a fresh install with the same identity and key.
const RELEASES = Object.keys(RELEASE_SHA256);
async function useReleaseFiles(root, target, release) {
  for (const [name, text] of Object.entries(releaseFiles(release)[target])) {
    await writeFile(join(root, name), text, { mode: 0o600 });
  }
}
async function grokFromRelease(t, release) {
  const homeDirectory = await realpath(await mkdtemp(join(tmpdir(), "relmio-grok-upgrade-")));
  t.after(() => rm(homeDirectory, { recursive: true, force: true }));
  const root = await resolveLocalInstallRoot({ target: "xai-grok-build", homeDirectory, env: {} });
  const dependencies = deps(homeDirectory, fakeDocker({ target: "xai-grok-build" }));
  await installLocalEndpoint({ plan: { target: "xai-grok-build", port: 14502 }, confirmed: true }, dependencies);
  await useReleaseFiles(root, "xai-grok-build", release);
  return { root, dependencies, signIn: () => attestLocalGrokBuildInstallation({ installDirectory: root }, dependencies) };
}

test("managed file comparison rejects excessive size before reading its contents", async t => {
  const { root, dependencies } = await grokFromRelease(t, "0.22.2");
  const path = join(root, "Dockerfile");
  let opens = 0;
  const fileSystem = { ...fs,
    async lstat(candidate, options) {
      const result = await fs.lstat(candidate, options);
      if (candidate === path) result.size = 512 * 1024 + 1;
      return result;
    },
    async open(candidate, ...args) {
      if (candidate === path) opens++;
      return fs.open(candidate, ...args);
    },
  };
  await assert.rejects(() => attestLocalGrokBuildInstallation({ installDirectory: root },
    { ...dependencies, fileSystem }));
  assert.equal(opens, 0);
});

test("missing-tag Codex recovery pauses, inspects and signs out without building old files", async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t, target);
    const runner = fakeDocker({ target, destinationRoot });
    const dependencies = deps(homeDirectory, runner);
    const installed = await installLocalEndpoint({ plan, registration, confirmed: true }, dependencies);
    runner.setTagMissing(true);
    const before = runner.calls.length;
    const paused = await manageLocalSiwcInstallation({ target, registrationId, action: "disable-plan",
      expectedGeneration: installed.account.generation, confirmed: true }, dependencies);
    assert.equal(paused.account.planEnabled, false);
    const inspected = await inspectStoppedLocalSiwcInstallation({ target, registrationId, confirmed: true }, dependencies);
    const beforeResume = runner.calls.length;
    await assert.rejects(() => manageLocalSiwcInstallation({ target, registrationId, action: "enable-plan",
      expectedGeneration: inspected.account.generation, confirmed: true }, dependencies), { code: "local_image_missing" });
    assert.deepEqual(changing(runner.calls.slice(beforeResume)), []);
    const unchanged = await inspectStoppedLocalSiwcInstallation({ target, registrationId, confirmed: true }, dependencies);
    assert.equal(unchanged.account.generation, inspected.account.generation);
    assert.equal(unchanged.account.planEnabled, false);
    const signedOut = await manageLocalSiwcInstallation({ target, registrationId, action: "sign-out",
      expectedGeneration: inspected.account.generation, confirmed: true }, dependencies);
    assert.equal(signedOut.account.session, "signed-out");
    assert.equal(signedOut.revocation, "confirmed");
    assert.equal(runner.calls.slice(before).some(({ args }) => args.includes("build") || args.includes("pull") || args.includes("up")), false);
  }
});

test("Grok Build endpoints from earlier releases keep sign-in and key rotation after an upgrade", async t => {
  const target = "xai-grok-build";
  for (const release of RELEASES) {
    const { root, dependencies, signIn } = await grokFromRelease(t, release);
    assert.equal((await signIn()).installDirectory, root, release);
    const staged = await prepareLocalClientCredentialRotation({ target }, {
      ...dependencies, randomBytes: () => Buffer.alloc(32, 0xee),
    });
    await activateLocalClientCredentialRotation(staged, dependencies);
    const compose = await readFile(join(root, "docker-compose.yml"), "utf8");
    assert.ok(compose.includes(`RELMIO_GATEWAY_VERSION: ${release}\n`), release);
    assert.ok(compose.includes(`RELMIO_GATEWAY_TOKEN_SHA256: ${staged.tokenSha256}\n`), release);
    assert.equal((await signIn()).installDirectory, root, release);
  }
});

test("Grok Build sign-in and key rotation still refuse edited files and markers", async t => {
  const target = "xai-grok-build";
  const { root, dependencies, signIn } = await grokFromRelease(t, "0.22.2");
  const edit = async (name, change) => {
    const path = join(root, name);
    const original = await readFile(path, "utf8");
    assert.notEqual(change(original), original, name);
    await writeFile(path, change(original));
    await assert.rejects(signIn, /changed|could not be attested|invalid/u, name);
    await assert.rejects(() => prepareLocalClientCredentialRotation({ target }, dependencies),
      /changed|could not be attested|invalid/u, name);
    await writeFile(path, original);
  };
  for (const name of ["Dockerfile", ".dockerignore", "docker-compose.yml", "gateway.js", "chat.js", "session.js"]) {
    await edit(name, oneByteEdit);
  }
  // A version no release wrote, and a marker whose schema or key hash was edited.
  await edit("docker-compose.yml", text => text.replace("RELMIO_GATEWAY_VERSION: 0.22.2\n", "RELMIO_GATEWAY_VERSION: 0.22.9\n"));
  await edit(".managed-by-relmio.json", text => text.replace('"schemaVersion":2', '"schemaVersion":3'));
  await edit(".managed-by-relmio.json", text => text.replace(/"tokenSha256":"[a-f0-9]{64}"/u, `"tokenSha256":"${"e".repeat(64)}"`));
  assert.equal((await signIn()).installDirectory, root);
});

test("Codex endpoints from earlier releases keep status, key rotation and account actions after an upgrade", async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t, target);
    const dependencies = deps(homeDirectory, fakeDocker({ target, destinationRoot }));
    await installLocalEndpoint({ plan, registration, confirmed: true }, dependencies);
    const root = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
    const currentCompose = await readFile(join(root, "docker-compose.yml"), "utf8");
    const manage = (action, expectedGeneration) => manageLocalSiwcInstallation({
      target, registrationId, action, expectedGeneration, confirmed: true,
    }, dependencies);
    let generation;
    for (const release of RELEASES) {
      const label = `${target} from ${release}`;
      await useReleaseFiles(root, target, release);
      const status = await getManagedLocalEndpointStatus({ target }, dependencies);
      assert.equal(status.state, "healthy", label);
      if (releaseFiles(release)[target]["docker-compose.yml"] !== currentCompose) {
        assert.deepEqual(status.snapshot.securityRebuild, ["node-base", "codex-ws"], label);
      }
      const staged = await prepareLocalClientCredentialRotation({ target }, {
        ...dependencies, randomBytes: () => Buffer.alloc(32, 0xee),
      });
      await activateLocalClientCredentialRotation(staged, dependencies);
      assert.ok((await readFile(join(root, "docker-compose.yml"), "utf8")).includes(`RELMIO_PACKAGE_VERSION: "${release}"\n`), label);
      await manage("disable-plan", (await getManagedLocalEndpointStatus({ target }, dependencies)).snapshot.auth.account.generation);
      const stopped = await inspectStoppedLocalSiwcInstallation({ target, registrationId, confirmed: true }, dependencies);
      // Pausing works on such a runtime, but it does not start again until it is replaced.
      if (status.snapshot.securityRebuild) {
        await assert.rejects(() => manage("enable-plan", stopped.account.generation),
          { code: "local_security_rebuild_required" }, label);
        await writeFile(join(root, "docker-compose.yml"), currentCompose, { mode: 0o600 });
      }
      generation = (await manage("enable-plan", stopped.account.generation)).account.generation;
    }
    // Sign-out ends the account's session, so it runs once, on the oldest release's file.
    await useReleaseFiles(root, target, RELEASES[0]);
    assert.equal((await manage("sign-out", generation)).account.session, "signed-out", target);
  }
});

// Docker calls that could build or pull an image, or stop a running endpoint.
const changing = calls => calls.filter(({ args }) =>
  ["build", "pull", "run", "up", "stop"].some(word => args.includes(word)));
const imageMissing = { code: "local_image_missing" };

test("maintenance never builds or pulls: without its image a SuperGrok endpoint refuses sign-in and key rotation", async t => {
  const target = "xai-grok-build";
  const homeDirectory = await realpath(await mkdtemp(join(tmpdir(), "relmio-grok-image-")));
  t.after(() => rm(homeDirectory, { recursive: true, force: true }));
  const runner = fakeDocker({ target });
  const dependencies = deps(homeDirectory, runner);
  await installLocalEndpoint({ plan: { target, port: 14502 }, confirmed: true }, dependencies);
  const root = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
  await useReleaseFiles(root, target, "0.22.2");
  const staged = await prepareLocalClientCredentialRotation({ target }, {
    ...dependencies, randomBytes: () => Buffer.alloc(32, 0xee),
  });
  const managedFiles = () => Promise.all(["docker-compose.yml", ".managed-by-relmio.json"]
    .map(name => readFile(join(root, name), "utf8")));
  const files = await managedFiles();

  runner.setImageMissing(true);
  const before = runner.calls.length;
  let spawned = false;
  await assert.rejects(() => runGrokBuildLogin({
    action: "logout", installDirectory: root, environment: {},
    resolveInstallRoot: async () => root, acquireLock: async () => async () => {},
    attestInstallation: request => attestLocalGrokBuildInstallation(request, dependencies),
    spawnProcess() { spawned = true; },
  }), imageMissing);
  await assert.rejects(() => prepareLocalClientCredentialRotation({ target }, dependencies), imageMissing);
  await assert.rejects(() => activateLocalClientCredentialRotation(staged, dependencies), imageMissing);
  assert.equal(spawned, false);
  assert.deepEqual(changing(runner.calls.slice(before)), []);
  assert.deepEqual(await managedFiles(), files);

  // With the image present, rotation recreates the service from it alone.
  runner.setImageMissing(false);
  const from = runner.calls.length;
  await activateLocalClientCredentialRotation(staged, dependencies);
  const started = changing(runner.calls.slice(from)).map(({ args }) => args.join(" "));
  assert.equal(started.length, 1);
  assert.match(started[0], / up .*--no-build --pull never /u);
});

test("maintenance never builds or pulls: without its image a Codex endpoint refuses its account actions", async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t, target);
    const runner = fakeDocker({ target, destinationRoot });
    const dependencies = deps(homeDirectory, runner);
    await installLocalEndpoint({ plan, registration, confirmed: true }, dependencies);
    const root = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
    const manage = (action, expectedGeneration) => manageLocalSiwcInstallation({
      target, registrationId, action, expectedGeneration, confirmed: true,
    }, dependencies);
    const inspect = () => inspectStoppedLocalSiwcInstallation({ target, registrationId, confirmed: true }, dependencies);

    // This version's install refuses too.
    await manage("disable-plan", (await getManagedLocalEndpointStatus({ target }, dependencies)).snapshot.auth.account.generation);
    const stopped = await inspect();
    runner.setImageMissing(true);
    let before = runner.calls.length;
    await assert.rejects(() => manage("enable-plan", stopped.account.generation), imageMissing, target);
    await assert.rejects(inspect, imageMissing, target);
    assert.deepEqual(changing(runner.calls.slice(before)), [], target);
    runner.setImageMissing(false);
    before = runner.calls.length;
    const { account } = await manage("enable-plan", stopped.account.generation);
    const started = runner.calls.slice(before).filter(({ args }) => args.includes("up")).map(({ args }) => args.join(" "));
    assert.equal(started.length, 1, target);
    assert.match(started[0], / up .*--no-build --pull never /u, target);

    // An install an earlier release generated: nothing stops, starts or builds without the image.
    await useReleaseFiles(root, target, "0.22.2");
    const staged = await prepareLocalClientCredentialRotation({ target }, {
      ...dependencies, randomBytes: () => Buffer.alloc(32, 0xee),
    });
    runner.setImageMissing(true);
    before = runner.calls.length;
    await assert.rejects(() => prepareLocalClientCredentialRotation({ target }, dependencies), imageMissing, target);
    await assert.rejects(() => activateLocalClientCredentialRotation(staged, dependencies), imageMissing, target);
    for (const action of ["sign-out", "disable-plan"]) {
      await assert.rejects(() => manage(action, account.generation), imageMissing, `${target} ${action}`);
    }
    assert.deepEqual(changing(runner.calls.slice(before)), [], target);
    runner.setImageMissing(false);
    assert.equal((await manage("sign-out", account.generation)).account.session, "signed-out", target);
  }
});

test("maintenance never builds or pulls: without its image a frozen Codex handoff is not reconciled", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot, failAccept: true });
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner)));
  runner.setImageMissing(true);
  const before = runner.calls.length;
  await assert.rejects(() => reconcileLocalSiwcHandoff({ target: plan.target, registration, confirmed: true },
    deps(homeDirectory, runner)), imageMissing);
  assert.deepEqual(changing(runner.calls.slice(before)), []);
  runner.setImageMissing(false);
  assert.equal((await reconcileLocalSiwcHandoff({ target: plan.target, registration, confirmed: true },
    deps(homeDirectory, runner))).outcome, "not-accepted");
});

// What an earlier release left: its Compose file and a Dockerfile on the floating Node.js base it used.
async function useEarlierCodexRuntime(root, target, release) {
  await useReleaseFiles(root, target, release);
  const path = join(root, "Dockerfile");
  await writeFile(path, (await readFile(path, "utf8")).replace(NODE_24_IMAGE, "node:24-bookworm-slim"), { mode: 0o600 });
}

// The Node.js base of 0.25.2 to 0.26.2, and SHA-256 of the Codex Dockerfiles that they wrote on it.
const EARLIER_NODE_24_IMAGE = "node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202"; // until 2026-12-23
const PATCHED_DOCKERFILES = {
  "codex-chatgpt": { "0.25.2": "7f933c94d64ca8872ac489951debe7c658d9ff68f3df2a5a61b4409078421bb2",
    "0.26.2": "cdd8622ee3d442dcc15cf206d7e429243a4e3aa9a9fefe5fdb3f73aba7f8b100" },
  "codex-chat": { "0.25.2": "697523d018f362fd792a6f1eda160d300b7e4e15154627fb2a8623d21920a530",
    "0.26.2": "a68f62ccc77bd74cd474c3fb6cafe77636f2a08249f60dc89dd1cbc4ddf52eec" },
};
// That release's Dockerfile, from the current one in the install folder.
async function patchedDockerfile(root, target, release) {
  const text = (await readFile(join(root, "Dockerfile"), "utf8"))
    .replace(NODE_24_IMAGE, EARLIER_NODE_24_IMAGE)
    .replace("COPY --chown=node:node package.json ", "COPY package.json ")
    .replace(" \\\n    && chmod 0700 /home/node/.relmio-siwc", "")
    .replace("@openai/codex@0.179.0 ", `@openai/codex@${release === "0.25.2" ? "0.160.0" : "0.179.0"} `);
  assert.equal(createHash("sha256").update(text).digest("hex"), PATCHED_DOCKERFILES[target][release],
    `this must stay the text that ${release} wrote, which hasPatchedCodexBase has to recognize`);
  return text;
}

test("a Codex endpoint from 0.25.2 or 0.26.2 is offered an update, misses no security fix and keeps its controls", {
  skip: NODE_24_IMAGE !== EARLIER_NODE_24_IMAGE && "it needs a security rebuild since the Node.js base changed, as the test for an earlier release shows",
}, async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) for (const release of ["0.25.2", "0.26.2"]) {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t, target);
    const runner = fakeDocker({ target, destinationRoot });
    const dependencies = deps(homeDirectory, runner);
    await installLocalEndpoint({ plan, registration, confirmed: true }, dependencies);
    const root = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
    const dockerfile = join(root, "Dockerfile");
    const prior = await patchedDockerfile(root, target, release);
    await writeFile(dockerfile, prior);
    const compose = join(root, "docker-compose.yml");
    await writeFile(compose, (await readFile(compose, "utf8")).replace(/RELMIO_PACKAGE_VERSION: ".+"/u, `RELMIO_PACKAGE_VERSION: "${release}"`));
    const before = runner.calls.length;
    const status = await getManagedLocalEndpointStatus({ target }, dependencies);
    assert.equal(status.state, "healthy");
    assert.deepEqual([status.snapshot.securityRebuild, status.snapshot.runtimeUpdateAvailable], [undefined, true], `${target} ${release}`);
    const staged = await prepareLocalClientCredentialRotation({ target }, dependencies);
    await activateLocalClientCredentialRotation(staged, dependencies);
    const manage = (action, expectedGeneration) => manageLocalSiwcInstallation({
      target, registrationId, action, expectedGeneration, confirmed: true,
    }, dependencies);
    const paused = await manage("disable-plan", status.snapshot.auth.account.generation);
    assert.equal(paused.account.planEnabled, false);
    const resumed = await manage("enable-plan", paused.account.generation);
    assert.equal(resumed.account.planEnabled, true);
    assert.equal((await manage("sign-out", resumed.account.generation)).account.session, "signed-out");
    assert.equal(await readFile(dockerfile, "utf8"), prior);
    assert.equal(runner.calls.slice(before).some(({ args }) => args.includes("build") || args.includes("pull")), false);
  }
});

test("a Codex install that an earlier release could not finish keeps the account here and is completed by this one", {
  skip: process.platform === "win32" ? "POSIX file modes" : false,
}, async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) for (const release of ["0.25.2", "0.26.2"]) {
    await t.test(`${target} ${release}`, async t => {
      const { homeDirectory, registration, destinationRoot, plan } = await fixture(t, target);
      const runner = fakeDocker({ target, destinationRoot });
      const dependencies = deps(homeDirectory, runner);
      const earlier = async spec => {
        if (spec.args.includes("build")) await writeFile(join(spec.cwd, "Dockerfile"), await patchedDockerfile(spec.cwd, target, release));
        return runner(spec);
      };
      const before = await readRegistration(registration);
      await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, { ...dependencies, runProcess: earlier }));
      assert.equal((await getManagedLocalEndpointStatus({ target }, dependencies)).state, "staged");
      assert.deepEqual(await readRegistration(registration), before);

      const resume = await reviewLocalSiwcResume({ target, registration }, dependencies);
      const result = await installLocalEndpoint({ plan: resume.plan, registration, resume, confirmed: true }, dependencies);
      assert.equal(result.runtimeState, "running");
      const status = await getManagedLocalEndpointStatus({ target }, dependencies);
      assert.deepEqual([status.state, status.snapshot.runtimeUpdateAvailable], ["healthy", undefined]);
    });
  }
});

test("a Codex runtime an earlier release built needs a security rebuild and is not resumed", async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t, target);
    const runner = fakeDocker({ target, destinationRoot });
    const dependencies = deps(homeDirectory, runner);
    await installLocalEndpoint({ plan, registration, confirmed: true }, dependencies);
    const root = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
    const current = await Promise.all(["docker-compose.yml", "Dockerfile"].map(name => readFile(join(root, name), "utf8")));
    const status = () => getManagedLocalEndpointStatus({ target }, dependencies);
    const manage = (action, expectedGeneration) => manageLocalSiwcInstallation({
      target, registrationId, action, expectedGeneration, confirmed: true,
    }, dependencies);
    const inspect = () => inspectStoppedLocalSiwcInstallation({ target, registrationId, confirmed: true }, dependencies);

    const fresh = await status();
    assert.equal(Object.hasOwn(fresh.snapshot, "securityRebuild"), false, target);
    await manage("disable-plan", fresh.snapshot.auth.account.generation);
    let generation = (await manage("enable-plan", (await inspect()).account.generation)).account.generation;

    // A checkout can still share its version and Compose bytes with the latest published release.
    for (const [release, reasons] of [["0.22.2", ["node-base", "codex-ws"]], ["0.25.1", ["node-base", "codex-ws"]], ["0.26.2", ["node-base"]]]) {
      const label = `${target} from ${release}`;
      await useEarlierCodexRuntime(root, target, release);
      const owned = await status();
      assert.equal(owned.state, "healthy", label);
      assert.deepEqual(owned.snapshot.securityRebuild, reasons, label);
      await manage("disable-plan", owned.snapshot.auth.account.generation);
      const stopped = await inspect();
      const before = runner.calls.length;
      await assert.rejects(() => manage("enable-plan", stopped.account.generation),
        { code: "local_security_rebuild_required" }, label);
      assert.deepEqual(changing(runner.calls.slice(before)), [], label);
      assert.equal((await status()).state, "stopped", label);
      for (const [index, name] of ["docker-compose.yml", "Dockerfile"].entries()) {
        await writeFile(join(root, name), current[index], { mode: 0o600 });
      }
      generation = (await manage("enable-plan", stopped.account.generation)).account.generation;
    }
    // Sign-out still works on such a runtime.
    await useEarlierCodexRuntime(root, target, "0.22.2");
    assert.equal((await manage("sign-out", generation)).account.session, "signed-out", target);
  }
});

const renewedTokens = {
  access_token: "fake-renewed-access", refresh_token: "fake-renewed-refresh", token_type: "Bearer", expires_in: 3600,
  scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct",
};

async function installedCodex(t, target) {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t, target);
  const runner = fakeDocker({ target, destinationRoot });
  // The fake container runs the real renewal program against its own SIWC storage.
  const docker = async spec => {
    if (!spec.args.includes("--input-type=module")) return runner(spec);
    runner.calls.push(spec);
    const { status: code, stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "-e", spec.args.at(-1)
      .replace("/app/services/siwc-session.mjs", new URL("../src/services/siwc-session.mjs", import.meta.url).href)], {
      input: spec.input, encoding: "utf8",
      env: { ...process.env, N8N_OPENAI_OAUTH_HOME: destinationRoot, RELMIO_RUNTIME_ID: installId, RELMIO_REGISTRATION_ID: registrationId },
    });
    return { code, stdout, stderr };
  };
  const dependencies = deps(homeDirectory, docker);
  await installLocalEndpoint({ plan, registration, confirmed: true }, dependencies);
  const root = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
  const record = () => readRegistration({ storageRoot: destinationRoot, registrationId });
  return {
    root, runner, docker, dependencies, record, destinationRoot,
    status: () => getManagedLocalEndpointStatus({ target }, dependencies),
    manage: async action => manageLocalSiwcInstallation({ target, registrationId, action, confirmed: true,
      expectedGeneration: (await record()).generation }, dependencies),
    read: request => readLocalSiwcConnection({ target, registrationId, ...request }, dependencies),
    renew: request => renewLocalSiwcSignIn({ target, tokens: renewedTokens, confirmed: true, ...request }, dependencies),
    update: (runProcess = docker) => updateLocalSiwcRuntime({ target, registrationId, confirmed: true }, { ...dependencies, runProcess }),
  };
}

test("a Codex endpoint takes over a repeated sign-in, running or stopped, with the same app and owner", async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) {
    const { runner, record, status, manage, read, renew } = await installedCodex(t, target);
    const before = await record();
    let from = runner.calls.length;
    const connection = await read();
    assert.deepEqual(connection, { registrationId, clientId: "oaiapp_codex_fixture", issuer: before.identity.issuer,
      subject: before.identity.subject, hostId: before.owner.hostId, generation: before.generation });
    const { account } = await renew({ connection, identity: before.identity });
    assert.equal(account.generation, (await record()).generation);
    assert.deepEqual(changing(runner.calls.slice(from)), [], "a running endpoint is not restarted");
    assert.equal(JSON.stringify(runner.calls.slice(from).map(({ args }) => args)).includes("fake-renewed"), false);

    await manage("disable-plan");
    from = runner.calls.length;
    await renew({ connection: await read(), identity: before.identity });
    const calls = runner.calls.slice(from).map(({ args }) => args);
    assert.ok(calls.findIndex(args => args.includes("run")) < calls.findIndex(args => args.includes("up")));
    assert.equal((await status()).snapshot.auth.configured, true);
    const after = await record();
    assert.deepEqual([after.clientId, after.owner, after.session.refreshToken],
      [before.clientId, before.owner, renewedTokens.refresh_token]);

    from = runner.calls.length;
    await assert.rejects(() => read({ registrationId: "registration_other" }), /not installed/u);
    await assert.rejects(() => read({ target: "xai-grok-build" }), /Codex/u);
    await assert.rejects(() => renew({ connection: { ...connection, registrationId: "registration_other" }, identity: before.identity }),
      /not installed/u);
    assert.equal(runner.calls.length, from, "nothing reached Docker");
    // The first connection's generation is outdated, and the refusal never repeats what was sent.
    await assert.rejects(() => renew({ connection, identity: before.identity }),
      error => !/fake-renewed/u.test(`${error.stack}${error.cause}`));
  }
});

test("an earlier Codex endpoint is updated in place, running or stopped, and keeps its key", async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) {
    for (const running of [true, false]) {
      const label = `${target} ${running ? "running" : "stopped"}`;
      const { root, runner, record, destinationRoot, status, manage, update } = await installedCodex(t, target);
      const service = target === "codex-chat" ? "codex-chat" : "codex";
      const image = target === "codex-chat" ? `relmio-codex-chat-${installId}:local` : `relmio-codex-chatgpt-${installId}-codex`;
      const names = ["docker-compose.yml", "Dockerfile", ".managed-by-relmio.json"];
      const files = () => Promise.all(names.map(name => readFile(join(root, name), "utf8")));
      const current = await files();
      await useEarlierCodexRuntime(root, target, "0.22.2");
      // An expired sign-in does not matter.
      await assert.rejects(() => getAccessToken({ storageRoot: destinationRoot, registrationId },
        { runtimeId: installId, minValidityMs: 3_600_000 }, { fetchImpl: async url => url.endsWith("/oauth/token")
          ? Response.json({ error: "invalid_grant" }, { status: 400 }) : fakeRevocationProvider(url) }));
      if (!running) {
        await manage("disable-plan");
        await assert.rejects(() => manage("enable-plan"),
          { code: "local_security_rebuild_required", message: /Update this connection/u }, label);
      }
      const outdated = await status();
      assert.deepEqual([outdated.state, outdated.snapshot.runtimeUpdateAvailable], [running ? "healthy" : "stopped", true], label);
      const before = await record();
      runner.setBuiltImage(UPDATED_IMAGE_ID);

      // A failed build changes nothing.
      const installed = await files();
      const from = runner.calls.length;
      await assert.rejects(() => update(async spec => spec.args.includes("build")
        ? { code: 1, stdout: "", stderr: "" } : runner(spec)), /could not be built/u, label);
      assert.deepEqual(await files(), installed, label);
      assert.deepEqual(runner.docker(), { container: IMAGE_ID, running, tags: { [image]: IMAGE_ID } }, label);
      assert.deepEqual(changing(runner.calls.slice(from)).filter(({ args }) => !args.includes("run")), [], label);

      const result = await update();
      assert.deepEqual([result.runtimeState, result.keyChanged, result.account.session],
        [running ? "running" : "stopped", false, "reauthorize"], label);
      assert.deepEqual(await files(), current, `${label}: the same key, port and account, and this release's version`);
      assert.deepEqual(runner.docker(), { container: UPDATED_IMAGE_ID, running, tags: { [image]: UPDATED_IMAGE_ID } }, label);
      assert.ok(runner.calls.some(({ args }) => args.includes("build") && args.at(-1) === service), label);
      const updated = await status();
      assert.equal(updated.state, running ? "healthy" : "stopped", label);
      assert.equal(updated.snapshot.securityRebuild, undefined, label);
      assert.equal(updated.snapshot.runtimeUpdateAvailable, undefined, label);
      assert.deepEqual(await record(), before, label);
      const again = runner.calls.length;
      await update();
      assert.equal(runner.calls.slice(again).some(({ args }) => args.includes("build")), false, `${label}: nothing left to update`);
    }
  }
});

test("a Codex update that does not start is undone, and an interrupted one blocks a new key until it is finished", async t => {
  const target = "codex-chatgpt";
  const { root, runner, docker, dependencies, status, manage, update } = await installedCodex(t, target);
  await useEarlierCodexRuntime(root, target, "0.25.1");
  runner.setBuiltImage(UPDATED_IMAGE_ID);
  const image = `relmio-codex-chatgpt-${installId}-codex`;
  const compose = () => readFile(join(root, "docker-compose.yml"), "utf8");
  const earlier = await compose();
  const notStarting = async spec => spec.args.includes("up") && runner.docker().tags[image] === UPDATED_IMAGE_ID
    ? { code: 1, stdout: "", stderr: "" } : docker(spec);
  await assert.rejects(() => update(notStarting), error =>
    /put the previous version back/u.test(error.message) && !error.remoteOutcomeUnknown);
  assert.equal(await compose(), earlier);
  assert.deepEqual(runner.docker(), { container: IMAGE_ID, running: true, tags: { [image]: IMAGE_ID } });
  assert.equal((await status()).state, "healthy");

  // Docker stops answering after the old container is gone.
  let gone = false;
  await assert.rejects(() => update(async spec => {
    if (gone) throw new Error("Docker is not running");
    const result = await docker(spec);
    gone = spec.args.includes("rm") && spec.args.includes("compose");
    return result;
  }), { remoteOutcomeUnknown: true });
  assert.equal(runner.docker().container, null);
  const interrupted = await status();
  assert.deepEqual([interrupted.state, interrupted.snapshot.runtimeUpdateAvailable], ["partial", true]);
  await assert.rejects(() => prepareLocalClientCredentialRotation({ target }, dependencies), /did not finish/u);
  await assert.rejects(() => manage("enable-plan"), { code: "local_security_rebuild_required" });
  assert.equal((await update()).runtimeState, "running");
  assert.deepEqual(runner.docker(), { container: UPDATED_IMAGE_ID, running: true, tags: { [image]: UPDATED_IMAGE_ID } });
  assert.equal((await status()).snapshot.runtimeUpdateAvailable, undefined);
  await prepareLocalClientCredentialRotation({ target }, dependencies);
});

test("a pause or sign-out during an unfinished Codex update also counts for the update", async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) for (const action of ["disable-plan", "sign-out"]) {
    const { root, runner, docker, status, manage, update } = await installedCodex(t, target);
    await useEarlierCodexRuntime(root, target, "0.25.1");
    runner.setBuiltImage(UPDATED_IMAGE_ID);
    let gone = false;
    await assert.rejects(() => update(async spec => {
      gone ||= spec.args.includes("build");
      if (gone) throw new Error("Docker is not running");
      return docker(spec);
    }), { remoteOutcomeUnknown: true });
    assert.equal(runner.docker().running, true, "the old endpoint still runs");
    assert.equal((await manage(action)).runtimeStopped, true);
    assert.equal((await update()).runtimeState, "stopped", `${target} ${action}`);
    assert.deepEqual([runner.docker().container, runner.docker().running], [UPDATED_IMAGE_ID, false]);
    const updated = await status();
    assert.deepEqual([updated.state, updated.snapshot.runtimeUpdateAvailable], ["stopped", undefined]);
  }
});

test("a Codex runtime with current Compose and Node still needs replacement for an old ws lock", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const target = plan.target;
  const dependencies = deps(homeDirectory, fakeDocker({ target, destinationRoot }));
  await installLocalEndpoint({ plan, registration, confirmed: true }, dependencies);
  const path = join(await resolveLocalInstallRoot({ target, homeDirectory, env: {} }), "package-lock.json");
  const lock = JSON.parse(await readFile(path, "utf8"));
  lock.packages["node_modules/ws"].version = "8.23.1";
  await writeFile(path, JSON.stringify(lock));
  const status = await getManagedLocalEndpointStatus({ target }, dependencies);
  assert.deepEqual(status.snapshot.securityRebuild, ["codex-ws"]);
});

test("a SuperGrok runtime an earlier release built needs a security rebuild", async t => {
  const target = "xai-grok-build";
  const homeDirectory = await realpath(await mkdtemp(join(tmpdir(), "relmio-grok-rebuild-")));
  t.after(() => rm(homeDirectory, { recursive: true, force: true }));
  const dependencies = deps(homeDirectory, fakeDocker({ target }));
  await installLocalEndpoint({ plan: { target, port: 14502 }, confirmed: true }, dependencies);
  const fresh = await getManagedLocalEndpointStatus({ target }, dependencies);
  assert.equal(fresh.state, "healthy");
  assert.equal(Object.hasOwn(fresh.snapshot, "securityRebuild"), false);
  for (const release of ["0.22.2", "0.25.1"]) {
    await useReleaseFiles(await resolveLocalInstallRoot({ target, homeDirectory, env: {} }), target, release);
    const owned = await getManagedLocalEndpointStatus({ target }, dependencies);
    assert.equal(owned.state, "healthy", release);
    assert.deepEqual(owned.snapshot.securityRebuild, ["node-base"], release);
  }
  // A reinstall that fails to build leaves the old container running with its old key, so the
  // warning, sign-in and key rotation must still match that container.
  const root = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
  const files = async () => Object.fromEntries(await Promise.all([
    "Dockerfile", "docker-compose.yml", ".managed-by-relmio.json",
  ].map(async name => [name, await readFile(join(root, name), "utf8")])));
  const before = await files();
  const docker = dependencies.runProcess;
  await assert.rejects(() => installLocalEndpoint({ plan: { target, port: 14502 }, confirmed: true }, {
    ...dependencies, randomBytes: () => Buffer.alloc(32, 0xab),
    runProcess: async spec => spec.args.includes("build") ? { code: 1, stdout: "", stderr: "build failed" } : docker(spec),
  }));
  assert.deepEqual(await files(), before);
  // The same holds when the reinstall cannot write its last file, or cannot read one it would replace.
  let markerWrites = 0;
  await assert.rejects(() => installLocalEndpoint({ plan: { target, port: 14502 }, confirmed: true }, {
    ...dependencies, randomBytes: () => Buffer.alloc(32, 0xab),
    fileSystem: { ...fs, rename: async (from, to) => {
      if (to === join(root, ".managed-by-relmio.json") && ++markerWrites === 1) throw new Error("disk full");
      return fs.rename(from, to);
    } },
  }), /could not write its local managed files/u);
  assert.equal(markerWrites, 2);
  assert.deepEqual(await files(), before);
  let dockerfileReplaced = false;
  const readFailure = new Error("read failed");
  await assert.rejects(() => installLocalEndpoint({ plan: { target, port: 14502 }, confirmed: true }, {
    ...dependencies, randomBytes: () => Buffer.alloc(32, 0xab),
    fileSystem: { ...fs,
      rename: async (from, to) => {
        dockerfileReplaced ||= to === join(root, "Dockerfile");
        return fs.rename(from, to);
      },
      open: async (path, ...rest) => {
        if (dockerfileReplaced && path === join(root, "docker-compose.yml")) throw readFailure;
        return fs.open(path, ...rest);
      },
    },
  }), error => error.cause === readFailure);
  assert.equal(dockerfileReplaced, true);
  assert.deepEqual(await files(), before);
  assert.deepEqual((await getManagedLocalEndpointStatus({ target }, dependencies)).snapshot.securityRebuild, ["node-base"]);
  await prepareLocalClientCredentialRotation({ target }, dependencies);
});

test("an interrupted Codex install from an earlier release still resumes or reconciles after an upgrade", async t => {
  {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const runner = fakeDocker({ target: plan.target, destinationRoot, failStart: true });
    await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
    await useReleaseFiles(await resolveLocalInstallRoot({ target: plan.target, homeDirectory, env: {} }), plan.target, "0.22.2");
    runner.setFailStart(false);
    const resume = await reviewLocalSiwcResume({ target: plan.target, registration }, deps(homeDirectory, runner));
    const result = await installLocalEndpoint({ plan: resume.plan, registration, resume, confirmed: true },
      deps(homeDirectory, runner, { randomBytes: () => Buffer.alloc(32, 0xee) }));
    assert.equal(result.runtimeState, "running");
  }
  {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const runner = fakeDocker({ target: plan.target, destinationRoot, loseAcceptAck: true });
    await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner)),
      error => error.remoteOutcomeUnknown === true);
    await useReleaseFiles(await resolveLocalInstallRoot({ target: plan.target, homeDirectory, env: {} }), plan.target, "0.22.2");
    const result = await reconcileLocalSiwcHandoff({ target: plan.target, registration, confirmed: true }, deps(homeDirectory, runner));
    assert.equal(result.outcome, "finished");
  }
});

test("Codex status and account actions still refuse an edited Compose file or marker", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const target = plan.target;
  const dependencies = deps(homeDirectory, fakeDocker({ target, destinationRoot }));
  await installLocalEndpoint({ plan, registration, confirmed: true }, dependencies);
  const root = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
  await useReleaseFiles(root, target, "0.22.2");
  const generation = (await getManagedLocalEndpointStatus({ target }, dependencies)).snapshot.auth.account.generation;
  const edit = async (name, change) => {
    const path = join(root, name);
    const original = await readFile(path, "utf8");
    assert.notEqual(change(original), original, name);
    await writeFile(path, change(original));
    assert.equal((await getManagedLocalEndpointStatus({ target }, dependencies)).state, "unavailable", name);
    await assert.rejects(() => reviewLocalCodexSiwcReplacement({ target }, dependencies));
    await assert.rejects(() => prepareLocalClientCredentialRotation({ target }, dependencies), /changed|invalid|attested|not installed/u, name);
    await assert.rejects(() => manageLocalSiwcInstallation({ target, registrationId, action: "disable-plan",
      expectedGeneration: generation, confirmed: true }, dependencies), /changed|invalid|attested|not installed/u, name);
    await assert.rejects(() => inspectStoppedLocalSiwcInstallation({ target, registrationId, confirmed: true }, dependencies),
      /changed|invalid|attested|not installed/u, name);
    await writeFile(path, original);
  };
  await edit("docker-compose.yml", oneByteEdit);
  await edit("docker-compose.yml", text => text.replace('RELMIO_PACKAGE_VERSION: "0.22.2"\n', 'RELMIO_PACKAGE_VERSION: "0.22.9"\n'));
  await edit(".managed-by-relmio.json", text => text.replace('"schemaVersion":3', '"schemaVersion":4'));
  await edit(".managed-by-relmio.json", text => text.replace(`"registrationId":"${registrationId}"`, '"registrationId":"registration_codex_other"'));
  assert.equal((await reviewLocalCodexSiwcReplacement({ target }, dependencies)).registrationId, registrationId);
  assert.equal((await getManagedLocalEndpointStatus({ target }, dependencies)).state, "healthy");
});
test("Codex endpoints transfer only the selected verified session into fresh protected volumes", async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) {
    const fixtureT = await fixture(t, target);
    const { homeDirectory, registration, destinationRoot, plan } = fixtureT;
    const runner = fakeDocker({ target, destinationRoot });
    const result = await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
    assert.equal(result.target, target);
    assert.equal(result.account.registrationId, registrationId);
    assert.equal(result.account.ownerRuntimeId, installId);
    assert.equal(result.account.ownership, "owned");
    assert.equal(result.credentialShownOnce, true);
    if (target === "codex-chatgpt") {
      assert.equal(result.readiness, "verified");
      assert.deepEqual(result.models, ["selected-model"]);
    } else {
      assert.equal(result.readiness, "unverified");
      assert.deepEqual(result.models, []);
      assert.equal(typeof result.catalogFailure.error, "string");
    }
    const source = (await listRegistrations({ storageRoot: registration.storageRoot }))[0];
    assert.equal(source.ownership, "transferred");
    await assert.rejects(() => getAccessToken(registration, { runtimeId: "wizard" }));
    const installRoot = await resolveLocalInstallRoot({ target, homeDirectory, env: {} });
    const compose = await readFile(join(installRoot, "docker-compose.yml"), "utf8");
    assert.match(compose, /siwc-store:\/home\/node\/\.relmio-siwc/);
    assert.match(compose, /codex-state:\/home\/node\/\.codex/);
    assert.doesNotMatch(compose, /codex-home|fake-codex-refresh/);
    const status = await getManagedLocalEndpointStatus({ target }, deps(homeDirectory, runner));
    assert.equal(status.snapshot.auth.account.registrationId, registrationId);
    assert.equal(status.snapshot.auth.configured, true);
    assert.equal(runner.calls.some(call => call.args.includes("account/login/start")), false);
  }
});

test("wrong binding or stale account fails before Docker writes", async t => {
  const { homeDirectory, registration, destinationRoot, plan, authBinding } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  for (const changed of [
    { ...authBinding, clientId: "oaiapp_other" },
    { ...authBinding, generation: randomUUID() },
    { ...authBinding, ownerHostId: `urn:uuid:${randomUUID()}` },
  ]) await assert.rejects(() => installLocalEndpoint({
    plan: { ...plan, authBinding: changed }, registration, confirmed: true,
  }, deps(homeDirectory, runner)));
  assert.equal(runner.calls.length, 0);
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: false }, deps(homeDirectory, runner)));
  assert.equal(runner.calls.length, 0);
});

for (const fault of ["image", "file", "ACL", "checkpoint"]) {
  test(`Codex accept ${fault} failure leaves the source owned and ready to resume`, async t => {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const runner = fakeDocker({ target: plan.target, destinationRoot, contextHost: "npipe:////./pipe/dockerDesktopLinuxEngine" });
    const dependencies = deps(homeDirectory, runner, failLocalAcceptPreparation(runner, fault));
    await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, dependencies),
      error => !error.remoteOutcomeUnknown && (fault !== "image" || error.code === "local_image_missing"));
    assert.equal((await readRegistration(registration)).handoff.state, "owned");
    assert.equal(runner.calls.some(({ args }) => args.at(-1) === "accept"), false);
    assert.equal((await getManagedLocalEndpointStatus({ target: plan.target }, dependencies)).staging.stage, "prepared");
    if (fault === "image") {
      runner.setImageMissing(false);
      const retry = deps(homeDirectory, runner, { platform: "win32" });
      const resume = await reviewLocalSiwcResume({ target: plan.target, registration }, retry);
      const installed = await installLocalEndpoint({ plan: resume.plan, registration, resume, confirmed: true }, retry);
      assert.equal(installed.account.ownerRuntimeId, installId);
      assert.equal(runner.calls.filter(({ args }) => args.at(-1) === "accept").length, 1);
    }
  });
}

test("ambiguous destination acceptance leaves source frozen and does not start Codex", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot, failAccept: true });
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner)),
    { remoteOutcomeUnknown: true });
  assert.equal(runner.calls.filter(({ args }) => args.at(-1) === "accept").length, 1);
  assert.equal((await readRegistration(registration)).handoff.exported, true);
  const [source] = await listRegistrations({ storageRoot: registration.storageRoot });
  assert.equal(source.ownership, "handoff-pending");
  await assert.rejects(() => getAccessToken(registration, { runtimeId: "wizard" }));
  assert.equal(runner.calls.some(call => call.args.includes("up") && call.args.includes("codex-chat")), false);
});

test("installed Codex disable-plan stops exact service before mutation and stopped inspection needs confirmation", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
  const current = await getManagedLocalEndpointStatus({ target: plan.target }, deps(homeDirectory, runner));
  await assert.rejects(() => manageLocalSiwcInstallation({
    target: plan.target, registrationId, action: "disable-plan",
    expectedGeneration: randomUUID(), confirmed: true,
  }, deps(homeDirectory, runner)));
  const result = await manageLocalSiwcInstallation({
    target: plan.target, registrationId, action: "disable-plan",
    expectedGeneration: current.snapshot.auth.account.generation, confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(result.account.planEnabled, false);
  assert.equal(result.runtimeStopped, true);
  const stopped = await getManagedLocalEndpointStatus({ target: plan.target }, deps(homeDirectory, runner));
  assert.equal(stopped.state, "stopped");
  assert.equal(stopped.snapshot.auth.configured, false);
  await assert.rejects(() => inspectStoppedLocalSiwcInstallation({
    target: plan.target, registrationId, confirmed: false,
  }, deps(homeDirectory, runner)));
  const inspected = await inspectStoppedLocalSiwcInstallation({
    target: plan.target, registrationId, confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(inspected.account.generation, result.account.generation);
  const enabled = await manageLocalSiwcInstallation({
    target: plan.target, registrationId, action: "enable-plan",
    expectedGeneration: inspected.account.generation, confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(enabled.account.planEnabled, true);
  assert.equal(enabled.runtimeStopped, false);
  assert.equal((await getManagedLocalEndpointStatus({ target: plan.target },
    deps(homeDirectory, runner))).snapshot.auth.configured, true);
});

test("existing Codex installation is never silently overwritten", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
  const before = runner.calls.length;
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner)));
  assert.equal(runner.calls.length, before);
});

test("local project lifecycle lock serializes separate endpoint operations", async t => {
  const { homeDirectory } = await fixture(t);
  const first = await acquireLocalEndpointChangeLock({ target: "codex-chat" }, deps(homeDirectory, async () => ({ code: 0, stdout: "" })));
  try {
    await assert.rejects(() => acquireLocalEndpointChangeLock({ target: "codex-chat" }, deps(homeDirectory, async () => ({ code: 0, stdout: "" }))));
  } finally { await first(); }
});

test("Windows generated-asset ACL drift blocks runtime inspection", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({
    target: plan.target, destinationRoot,
    contextHost: "npipe:////./pipe/dockerDesktopLinuxEngine",
  });
  const permitted = deps(homeDirectory, runner, {
    platform: "win32", lockDownPath: async () => {},
  });
  await installLocalEndpoint({ plan, registration, confirmed: true }, permitted);
  const before = runner.calls.length;
  const restricted = deps(homeDirectory, runner, {
    platform: "win32",
    lockDownPath: async (path, options) => {
      if (path.endsWith("siwc-session.mjs") && options.verifyOnly) {
        throw new Error("Inherited ACL entry grants another user access");
      }
    },
  });
  const status = await getManagedLocalEndpointStatus({ target: plan.target }, restricted);
  assert.equal(status.state, "unavailable");
  assert.equal(runner.calls.slice(before).some(call =>
    call.args.includes("exec") || call.args.includes("run") || call.args.includes("up")), false);
});

for (const module of ["codex-images.mjs", "model-discovery.mjs"]) {
  test(`Windows status verifies ${module} when present and accepts installs made before it`, async t => {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const runner = fakeDocker({
      target: plan.target, destinationRoot,
      contextHost: "npipe:////./pipe/dockerDesktopLinuxEngine",
    });
    const permitted = deps(homeDirectory, runner, { platform: "win32", lockDownPath: async () => {} });
    await installLocalEndpoint({ plan, registration, confirmed: true }, permitted);
    const baseline = await getManagedLocalEndpointStatus({ target: plan.target }, permitted);
    assert.notEqual(baseline.state, "unavailable");
    let optionalModule;
    const restricted = deps(homeDirectory, runner, {
      platform: "win32",
      lockDownPath: async (path, options) => {
        if (path.endsWith(module) && options.verifyOnly) {
          optionalModule = path;
          throw new Error("Inherited ACL entry grants another user access");
        }
      },
    });
    assert.equal((await getManagedLocalEndpointStatus({ target: plan.target }, restricted)).state, "unavailable");
    await rm(optionalModule);
    assert.equal((await getManagedLocalEndpointStatus({ target: plan.target }, restricted)).state, baseline.state);
  });
}

test("legacy Codex marker requires fresh SIWC sign-in without reading old credentials", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
  const installRoot = await resolveLocalInstallRoot({ target: plan.target, homeDirectory, env: {} });
  const markerPath = join(installRoot, ".managed-by-relmio.json");
  const marker = JSON.parse(await readFile(markerPath, "utf8"));
  marker.schemaVersion = 2;
  await writeFile(markerPath, `${JSON.stringify(marker)}\n`, { mode: 0o600 });
  const before = runner.calls.length;
  const status = await getManagedLocalEndpointStatus({ target: plan.target }, deps(homeDirectory, runner));
  assert.equal(status.state, "legacy");
  assert.equal(status.snapshot.migrationRequired, true);
  assert.equal(status.snapshot.auth.configured, false);
  assert.equal(status.snapshot.canRotateCredential, false);
  assert.equal(runner.calls.slice(before).some(call => call.args.includes("/app/services/siwc-handoff.mjs")), false);
});

test("reviewed Codex capability rotation rejects a stale destination generation before write", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
  const prepared = await prepareLocalClientCredentialRotation(
    { target: plan.target }, deps(homeDirectory, runner),
  );
  assert.equal(prepared.registrationId, registrationId);
  assert.equal(typeof prepared.expectedGeneration, "string");
  const installRoot = await resolveLocalInstallRoot({ target: plan.target, homeDirectory, env: {} });
  const original = await readFile(join(installRoot, "docker-compose.yml"), "utf8");
  await assert.rejects(() => activateLocalClientCredentialRotation({
    target: plan.target, clientCredential: prepared.clientCredential,
    tokenSha256: prepared.tokenSha256, registrationId,
    expectedGeneration: randomUUID(),
  }, deps(homeDirectory, runner)), /review|changed/i);
  assert.equal(await readFile(join(installRoot, "docker-compose.yml"), "utf8"), original);
});

test("a Codex key rotation that cannot prepare its account check never stops the endpoint", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
  const prepared = await prepareLocalClientCredentialRotation({ target: plan.target }, deps(homeDirectory, runner));
  const compose = join(await resolveLocalInstallRoot({ target: plan.target, homeDirectory, env: {} }), "docker-compose.yml");
  const original = await readFile(compose, "utf8");
  const rotation = {
    target: plan.target, clientCredential: prepared.clientCredential, tokenSha256: prepared.tokenSha256,
    registrationId, expectedGeneration: prepared.expectedGeneration,
  };
  await assert.rejects(() => activateLocalClientCredentialRotation(rotation, deps(homeDirectory, runner, {
    fileSystem: { ...fs, writeFile: async (path, ...rest) => {
      if (path.endsWith("compose.json")) throw new Error("temporary files are unavailable");
      return fs.writeFile(path, ...rest);
    } },
  })), /temporary files are unavailable/u);
  assert.equal(runner.calls.some(({ args }) => args.includes("stop")), false);
  assert.equal(await readFile(compose, "utf8"), original);
  assert.equal((await activateLocalClientCredentialRotation(rotation, deps(homeDirectory, runner))).deploymentMode, "updated");
  assert.equal(runner.calls.some(({ args }) => args.includes("stop")), true);
});

test("reviewed Codex migration stops only old writer and retains old volumes offline", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const { oldInstallId, oldProject, installRoot } = await legacyFixture(homeDirectory, plan.target);
  const runner = fakeLegacyDocker({
    target: plan.target, destinationRoot, oldInstallId, oldProject,
  });
  const legacyBinding = await reviewLocalCodexLegacyMigration(
    { target: plan.target }, deps(homeDirectory, runner),
  );
  assert.equal(legacyBinding.running, true);
  assert.equal(legacyBinding.containerId, "f".repeat(64));
  assert.equal(legacyBinding.imageId, `sha256:${"7".repeat(64)}`);
  assert.deepEqual(legacyBinding.volumeNames, runner.oldVolumeNames);
  const result = await installLocalEndpoint({
    plan, registration, confirmed: true, migrationConsent: true, legacyBinding,
  }, deps(homeDirectory, runner));
  assert.equal(result.deploymentMode, "migrated");
  assert.equal(result.migratedLegacy, true);
  assert.equal(result.legacyRetained, true);
  assert.equal(result.account.ownerRuntimeId, installId);
  assert.equal(runner.isOldRunning(), false);
  assert.equal(runner.calls.filter(call => call.args.includes("stop")).length, 1);
  assert.equal(runner.calls.some(call => call.args.includes("rm") || call.args.includes("down")), false);
  const oldArchive = join(installRoot, "legacy", oldInstallId);
  const archived = JSON.parse(await readFile(join(oldArchive, "migration.json"), "utf8"));
  assert.equal(archived.state, "transferred");
  assert.equal(JSON.parse(await readFile(join(oldArchive, ".managed-by-relmio.json"), "utf8")).installId, oldInstallId);
  assert.deepEqual(runner.oldVolumeNames, legacyBinding.volumeNames);
  const source = (await listRegistrations({ storageRoot: registration.storageRoot }))[0];
  assert.equal(source.ownership, "transferred");
});

test("legacy migration requires separate consent and exact image/volume binding before stopping", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const { oldInstallId, oldProject, installRoot } = await legacyFixture(homeDirectory, plan.target);
  const runner = fakeLegacyDocker({
    target: plan.target, destinationRoot, oldInstallId, oldProject,
  });
  const legacyBinding = await reviewLocalCodexLegacyMigration(
    { target: plan.target }, deps(homeDirectory, runner),
  );
  const before = runner.calls.length;
  await assert.rejects(() => installLocalEndpoint({
    plan, registration, confirmed: true, migrationConsent: false, legacyBinding,
  }, deps(homeDirectory, runner)));
  assert.equal(runner.calls.length, before);
  runner.setOldImageId(`sha256:${"9".repeat(64)}`);
  await assert.rejects(() => installLocalEndpoint({
    plan, registration, confirmed: true, migrationConsent: true, legacyBinding,
  }, deps(homeDirectory, runner)), /changed/i);
  assert.equal(runner.isOldRunning(), true);
  assert.equal(JSON.parse(await readFile(join(installRoot, ".managed-by-relmio.json"), "utf8")).schemaVersion, 2);
});

test("ambiguous migration handoff leaves old Codex writer stopped and protected source frozen", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const { oldInstallId, oldProject, installRoot } = await legacyFixture(homeDirectory, plan.target);
  const runner = fakeLegacyDocker({
    target: plan.target, destinationRoot, oldInstallId, oldProject, failAccept: true,
  });
  const legacyBinding = await reviewLocalCodexLegacyMigration(
    { target: plan.target }, deps(homeDirectory, runner),
  );
  await assert.rejects(() => installLocalEndpoint({
    plan, registration, confirmed: true, migrationConsent: true, legacyBinding,
  }, deps(homeDirectory, runner)), /unresolved/);
  assert.equal(runner.isOldRunning(), false);
  const journal = JSON.parse(await readFile(join(installRoot, "legacy", oldInstallId, "migration.json"), "utf8"));
  assert.equal(journal.state, "stopped");
  const [source] = await listRegistrations({ storageRoot: registration.storageRoot });
  assert.equal(source.ownership, "handoff-pending");
  await assert.rejects(() => getAccessToken(registration, { runtimeId: "wizard" }));
  const status = await getManagedLocalEndpointStatus({ target: plan.target }, deps(homeDirectory, runner));
  assert.equal(status.state, "staged");
  assert.equal(status.staging.stage, "handoff-pending");
  assert.equal(status.staging.registrationId, registrationId);
});

test("missing-tag Codex recovery permits reviewed replacement and retains signed-out old history offline", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const oldRunner = fakeDocker({ target: plan.target, destinationRoot });
  await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, oldRunner));
  const current = await getManagedLocalEndpointStatus({ target: plan.target }, deps(homeDirectory, oldRunner));
  oldRunner.setTagMissing(true);
  const signedOut = await manageLocalSiwcInstallation({
    target: plan.target, registrationId,
    action: "sign-out", expectedGeneration: current.snapshot.auth.account.generation,
    confirmed: true,
  }, deps(homeDirectory, oldRunner));
  assert.equal(signedOut.account.session, "signed-out");
  const nextId = "registration_codex_next";
  const next = { storageRoot: registration.storageRoot, registrationId: nextId };
  const connected = await commitAuthorization({
    ...next, clientId: "oaiapp_codex_next", runtimeId: "wizard",
    identity: { issuer: "https://auth.openai.com", subject: randomUUID() },
    tokens: {
      access_token: "next-fake-access", refresh_token: "next-fake-refresh",
      token_type: "Bearer", expires_in: 3600,
      scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct",
    },
  });
  const enabled = await setPlanEnabled(next, {
    enabled: true, expectedGeneration: connected.generation,
  });
  const nextPlan = {
    ...plan,
    authBinding: {
      registrationId: nextId, clientId: "oaiapp_codex_next",
      generation: enabled.generation,
      ownerHostId: enabled.ownerHostId, ownerRuntimeId: enabled.ownerRuntimeId,
    },
  };
  const newInstallId = "e".repeat(32);
  const newRoot = `${destinationRoot}-next`;
  const newRunner = fakeDocker({
    target: plan.target, destinationRoot: newRoot,
    projectInstallId: newInstallId, selectedRegistrationId: nextId,
    containerId: "a".repeat(64),
  });
  const oldProject = `relmio-${plan.target}-${installId}`;
  const newProject = `relmio-${plan.target}-${newInstallId}`;
  const calls = [];
  const runner = async spec => {
    calls.push(spec);
    const args = spec.args;
    if (args.includes(oldProject) || args.includes(`label=com.docker.compose.project=${oldProject}`) ||
        args.at(-1) === CONTAINER_ID ||
        args.at(-1) === `${oldProject}_default`) return oldRunner(spec);
    if (args.includes(newProject) || args.includes(`label=com.docker.compose.project=${newProject}`) ||
        args.at(-1) === "a".repeat(64) ||
        args.at(-1) === `${newProject}_default`) return newRunner(spec);
    return oldRunner(spec);
  };
  runner.calls = calls;
  const reviewed = await reviewLocalCodexSiwcReplacement({ target: plan.target }, deps(homeDirectory, runner));
  const existingBinding = { ...reviewed, expectedGeneration: signedOut.account.generation };
  await assert.rejects(() => installLocalEndpoint({
    plan: nextPlan, registration: next, confirmed: true,
    replacementConsent: false, existingBinding,
  }, deps(homeDirectory, runner, { randomBytes: () => Buffer.alloc(32, 0xee) })));
  const checkpointPath = join(homeDirectory, `.relmio-local-${plan.target}.siwc-staging.json`);
  const finished = await readFile(checkpointPath, "utf8");
  await assert.rejects(() => installLocalEndpoint({
    plan: nextPlan, registration: next, confirmed: true, replacementConsent: true,
    existingBinding: { ...existingBinding, expectedGeneration: randomUUID() },
  }, deps(homeDirectory, runner, { randomBytes: () => Buffer.alloc(32, 0xee) })), /exact old SIWC account/u);
  assert.equal(await readFile(checkpointPath, "utf8"), finished);
  const installed = await installLocalEndpoint({
    plan: nextPlan, registration: next, confirmed: true,
    replacementConsent: true, existingBinding,
  }, deps(homeDirectory, runner, { randomBytes: () => Buffer.alloc(32, 0xee) }));
  assert.equal(installed.deploymentMode, "replaced");
  assert.equal(installed.replacedAccount, true);
  assert.equal(installed.oldHistoryRetained, true);
  assert.equal(installed.account.ownerRuntimeId, newInstallId);
  assert.equal((await listRegistrations({ storageRoot: destinationRoot }))[0].session, "signed-out");
  assert.equal((await listRegistrations({ storageRoot: newRoot }))[0].ownership, "owned");
  assert.equal(calls.some(call => call.args.includes("down") || call.args.includes("rm")), false);
});

test("post-receipt Codex start failure returns local bearer with stopped owner warning", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot, failStart: true });
  const result = await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
  assert.equal(result.deploymentMode, "partial");
  assert.equal(result.runtimeState, "stopped");
  assert.equal(result.readiness, "unverified");
  assert.equal(result.runtimeFailure.recovery, "resolve-handoff");
  assert.equal(typeof result.clientCredential, "string");
  assert.equal(result.account.ownership, "owned");
  assert.equal((await listRegistrations({ storageRoot: registration.storageRoot }))[0].ownership, "transferred");
});

test("lost Codex acceptance acknowledgment reconciles durable receipt after destination changes", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot, loseAcceptAck: true });
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner)),
    error => error.remoteOutcomeUnknown === true);
  const [destination] = await listRegistrations({ storageRoot: destinationRoot });
  await setPlanEnabled({ storageRoot: destinationRoot, registrationId }, {
    enabled: false, expectedGeneration: destination.generation,
  });
  const result = await reconcileLocalSiwcHandoff({ target: plan.target, registration, confirmed: true }, deps(homeDirectory, runner));
  assert.equal(result.outcome, "finished");
  assert.equal(result.account.ownership, "transferred");
  assert.deepEqual((await readRegistration(registration)).session, {});
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
  assert.equal((await reconcileLocalSiwcHandoff({ target: plan.target, registration, confirmed: true },
    deps(homeDirectory, runner))).outcome, "finished");
});

test("Codex receipt absence and transport uncertainty never thaw the sender", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot, failAccept: true });
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner)));
  assert.equal((await reconcileLocalSiwcHandoff({ target: plan.target, registration, confirmed: true },
    deps(homeDirectory, runner))).outcome, "not-accepted");
  const failed = async spec => {
    if (spec.args.at(-1) === "receipt") return { code: 1, stdout: "", stderr: "secret" };
    return runner(spec);
  };
  await assert.rejects(() => reconcileLocalSiwcHandoff({ target: plan.target, registration, confirmed: true },
    deps(homeDirectory, failed)), error => error.remoteOutcomeUnknown === true && !error.message.includes("secret"));
  assert.equal((await listRegistrations({ storageRoot: registration.storageRoot }))[0].ownership, "handoff-pending");
  await assert.rejects(() => getAccessToken(registration, { runtimeId: "wizard" }));
});

test("Codex staging precedes directory writes and reviewed resume retains one project", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  const fileSystem = { ...fs, mkdir: async (path, options) => {
    if (path.endsWith(join("local", plan.target))) {
      const staged = JSON.parse(await readFile(join(homeDirectory, `.relmio-local-${plan.target}.siwc-staging.json`), "utf8"));
      assert.equal(staged.registrationId, registrationId);
      assert.equal(staged.installId, installId);
      throw new Error("Interrupted before endpoint directory");
    }
    return fs.mkdir(path, options);
  } };
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true },
    deps(homeDirectory, runner, { fileSystem })));
  const status = await getManagedLocalEndpointStatus({ target: plan.target }, deps(homeDirectory, runner));
  assert.equal(status.state, "staged");
  const resume = await reviewLocalSiwcResume({ target: plan.target, registration }, deps(homeDirectory, runner));
  const installed = await installLocalEndpoint({ plan: resume.plan, registration, resume, confirmed: true },
    deps(homeDirectory, runner, { randomBytes: () => Buffer.alloc(32, 0xee) }));
  assert.equal(installed.account.ownerRuntimeId, installId);
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
  assert.equal(runner.calls.some(call => call.args.includes("down")), false);
});

test("Codex interrupted build and file drift reject stale resume before another write", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  const failed = async spec => spec.args.includes("build")
    ? { code: 1, stdout: "" } : runner(spec);
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, failed)));
  const resume = await reviewLocalSiwcResume({ target: plan.target, registration }, deps(homeDirectory, runner));
  const installRoot = await resolveLocalInstallRoot({ target: plan.target, homeDirectory, env: {} });
  await writeFile(join(installRoot, "Dockerfile"), "changed", { mode: 0o600 });
  const before = runner.calls.length;
  await assert.rejects(() => installLocalEndpoint({ plan: resume.plan, registration, resume, confirmed: true }, deps(homeDirectory, runner)));
  assert.equal(runner.calls.slice(before).some(call => call.args.includes("build") || call.args.includes("up")), false);
  const fresh = await reviewLocalSiwcResume({ target: plan.target, registration }, deps(homeDirectory, runner));
  assert.equal((await installLocalEndpoint({ plan: fresh.plan, registration, resume: fresh, confirmed: true },
    deps(homeDirectory, runner))).account.ownerRuntimeId, installId);
});

test("Codex migrated key survives journal and operation-lock release failure", async t => {
  for (const failure of ["journal", "lock"]) {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const legacy = await legacyFixture(homeDirectory, plan.target);
    const runner = fakeLegacyDocker({ target: plan.target, destinationRoot, ...legacy });
    const legacyBinding = await reviewLocalCodexLegacyMigration({ target: plan.target }, deps(homeDirectory, runner));
    const fileSystem = { ...fs,
      writeFile: async (path, contents, options) => {
        if (failure === "journal" && path.includes("migration.json.tmp-") &&
            JSON.parse(contents.toString()).state === "transferred") throw new Error("secret journal failure");
        return fs.writeFile(path, contents, options);
      },
      rename: async (from, to) => {
        if (failure === "lock" && from.endsWith(`.relmio-local-${plan.target}.lock`)) throw new Error("lock cleanup failed");
        return fs.rename(from, to);
      },
    };
    const result = await installLocalEndpoint({ plan, registration, confirmed: true, migrationConsent: true, legacyBinding },
      deps(homeDirectory, runner, { fileSystem }));
    assert.equal(result.deploymentMode, "partial");
    assert.equal(result.credentialShownOnce, true);
    assert.equal(typeof result.clientCredential, "string");
    assert.equal(result.finalizationFailure.recovery, "review-again");
    assert.equal(result.account.ownership, "owned");
    assert.equal((await listRegistrations({ storageRoot: registration.storageRoot }))[0].ownership, "transferred");
    assert.equal(JSON.stringify(result).includes("secret journal"), false);
  }
});

test("Codex post-transfer resume rotates bearer without another acceptance", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot, failStart: true });
  const partial = await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
  runner.setFailStart(false);
  const resume = await reviewLocalSiwcResume({ target: plan.target, registration }, deps(homeDirectory, runner));
  const result = await installLocalEndpoint({ plan: resume.plan, registration, resume, confirmed: true },
    deps(homeDirectory, runner, { randomBytes: () => Buffer.alloc(32, 0xee) }));
  assert.notEqual(result.clientCredential, partial.clientCredential);
  assert.equal(result.account.ownerRuntimeId, installId);
  assert.equal(result.runtimeState, "running");
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
});

test("a Codex resume that fails before its new key counts reports the error, not a key", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot, failStart: true });
  await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
  runner.setFailStart(false);
  const resumed = async extra => {
    const resume = await reviewLocalSiwcResume({ target: plan.target, registration }, deps(homeDirectory, runner));
    return installLocalEndpoint({ plan: resume.plan, registration, resume, confirmed: true }, deps(homeDirectory, runner, extra));
  };
  await assert.rejects(resumed({ collectAssets: async () => { throw new Error("The package files are unreadable."); } }), /unreadable/u);
  assert.equal((await resumed()).runtimeState, "running");
});

test("a Codex start that failed is finished after its account signed in here again, without a second transfer", async t => {
  for (const target of ["codex-chat", "codex-chatgpt"]) await t.test(target, async t => {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t, target);
    const runner = fakeDocker({ target, destinationRoot, failStart: true });
    const install = request => installLocalEndpoint({ registration, confirmed: true, ...request }, deps(homeDirectory, runner));
    assert.equal((await install({ plan })).runtimeState, "stopped");
    assert.equal((await readRegistration(registration)).handoff.state, "transferred");
    runner.setFailStart(false);

    await signInAgain(registration, renewedTokens);
    const here = await readRegistration(registration);
    assert.equal(here.handoff.state, "owned");
    const resume = await reviewLocalSiwcResume({ target, registration }, deps(homeDirectory, runner));
    assert.equal((await install({ plan: resume.plan, resume })).runtimeState, "running");
    assert.equal((await getManagedLocalEndpointStatus({ target }, deps(homeDirectory, runner))).state, "healthy");
    assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
    assert.deepEqual(await readRegistration(registration), here, "this computer keeps its own sign-in");
  });
});

test("an account that moved to another Codex connection before is still transferred when an interrupted one resumes", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const other = { ...plan, target: "codex-chatgpt", port: 14500 };
  await installLocalEndpoint({ plan: other, registration, confirmed: true },
    deps(homeDirectory, fakeDocker({ target: other.target, destinationRoot: `${destinationRoot}-other` })));
  const authBinding = await signInAgain(registration, renewedTokens);

  // This connection is interrupted once its host ID is recorded, before it receives anything.
  const { target } = plan;
  const runner = fakeDocker({ target, destinationRoot });
  const accepted = () => runner.calls.filter(call => call.args.at(-1) === "accept").length;
  await assert.rejects(installLocalEndpoint({ plan: { ...plan, authBinding }, registration, confirmed: true }, deps(homeDirectory, async spec => {
    const result = await runner(spec);
    if (spec.args.at(-1) === "host") runner.setImageMissing(true);
    return result;
  })), { code: "local_image_missing" });
  assert.equal(accepted(), 0);
  runner.setImageMissing(false);

  const resume = await reviewLocalSiwcResume({ target, registration }, deps(homeDirectory, runner));
  assert.equal(resume.stage, "prepared");
  const result = await installLocalEndpoint({ plan: resume.plan, registration, resume, confirmed: true }, deps(homeDirectory, runner));
  assert.deepEqual([result.runtimeState, accepted()], ["running", 1]);
  assert.equal((await readRegistration(registration)).handoff.state, "transferred");
});

test("Codex interrupted legacy build completes reviewed resume with old writer offline", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const legacy = await legacyFixture(homeDirectory, plan.target);
  const runner = fakeLegacyDocker({ target: plan.target, destinationRoot, ...legacy });
  const legacyBinding = await reviewLocalCodexLegacyMigration({ target: plan.target }, deps(homeDirectory, runner));
  const failed = async spec => spec.args.includes("build") ? { code: 1, stdout: "" } : runner(spec);
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true, migrationConsent: true, legacyBinding },
    deps(homeDirectory, failed)));
  const resume = await reviewLocalSiwcResume({ target: plan.target, registration }, deps(homeDirectory, runner));
  assert.equal(resume.migration, "legacy");
  const result = await installLocalEndpoint({ plan: resume.plan, registration, resume, confirmed: true }, deps(homeDirectory, runner));
  assert.equal(result.deploymentMode, "migrated");
  assert.equal(runner.isOldRunning(), false);
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
});

test("Codex unaccepted frozen transfer can resume with independent fresh registration", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot, failAccept: true });
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner)));
  await reconcileLocalSiwcHandoff({ target: plan.target, registration, confirmed: true }, deps(homeDirectory, runner));
  const next = { ...registration, registrationId: "registration_codex_resume" };
  const connected = await commitAuthorization({ ...next, clientId: "oaiapp_resume", runtimeId: "wizard",
    identity: { issuer: "https://auth.openai.com", subject: randomUUID() },
    tokens: { access_token: "fresh-access", refresh_token: "fresh-refresh", token_type: "Bearer",
      expires_in: 3600, scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct" } });
  await setPlanEnabled(next, { enabled: true, expectedGeneration: connected.generation });
  const resume = await reviewLocalSiwcResume({ target: plan.target, registration: next }, deps(homeDirectory, runner));
  assert.equal(resume.registrationId, next.registrationId);
  runner.setRegistrationId(next.registrationId);
  runner.setFailAccept(false);
  const result = await installLocalEndpoint({ plan: resume.plan, registration: next, resume, confirmed: true }, deps(homeDirectory, runner));
  assert.equal(result.account.registrationId, next.registrationId);
  assert.equal((await readRegistration(registration)).handoff.state, "handoff-pending");
  assert.equal((await readRegistration(next)).handoff.state, "transferred");
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 2);
});

test("Codex post-receipt checkpoint failure preserves committed client key", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  const fileSystem = { ...fs, writeFile: async (path, contents, options) => {
    if (path.includes(".siwc-staging.json.tmp-") && JSON.parse(contents.toString()).stage === "transferred") {
      throw new Error("Checkpoint unavailable");
    }
    return fs.writeFile(path, contents, options);
  } };
  const result = await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner, { fileSystem }));
  assert.equal(typeof result.clientCredential, "string");
  assert.equal(result.credentialShownOnce, true);
  assert.equal(result.deploymentMode, "partial");
  assert.equal(result.finalizationFailure.recovery, "resolve-handoff");
  assert.deepEqual((await readRegistration(registration)).session, {});
});

test("Codex enable verification failure confirms exact service stop or reports unknown", async t => {
  for (const fault of ["malformed", "nonzero", "liveness", "lost-stop"]) {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const runner = fakeDocker({ target: plan.target, destinationRoot });
    const installed = await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
    const disabled = await manageLocalSiwcInstallation({ target: plan.target, registrationId, action: "disable-plan",
      expectedGeneration: installed.account.generation, confirmed: true }, deps(homeDirectory, runner));
    let started = false;
    let failureStop = false;
    const failed = async spec => {
      if (spec.args.includes("up")) { started = true; return runner(spec); }
      if (started && spec.args.includes("stop")) failureStop = true;
      if (started && spec.args.includes("--format") && spec.args.includes("ps")) {
        return fault === "nonzero" ? { code: 1, stdout: "" } : { code: 0, stdout: "malformed" };
      }
      if (started && !failureStop && fault === "liveness" && spec.args.includes("--status")) return { code: 1, stdout: "" };
      if (started && fault === "lost-stop" && spec.args.includes("stop")) throw new Error("Lost stop acknowledgment");
      return runner(spec);
    };
    await assert.rejects(() => manageLocalSiwcInstallation({ target: plan.target, registrationId, action: "enable-plan",
      expectedGeneration: disabled.account.generation, confirmed: true }, deps(homeDirectory, failed)),
    error => error.runtimeStopped === (fault !== "lost-stop") && error.remoteOutcomeUnknown === (fault === "lost-stop"));
  }
});

test("Codex staged resume reviews current generation without rebinding stable source identity", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  const failed = async spec => spec.args.includes("build") ? { code: 1, stdout: "" } : runner(spec);
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, failed)));
  const disabled = await setPlanEnabled(registration, { enabled: false, expectedGeneration: plan.authBinding.generation });
  const enabled = await setPlanEnabled(registration, { enabled: true, expectedGeneration: disabled.generation });
  const resume = await reviewLocalSiwcResume({ target: plan.target, registration }, deps(homeDirectory, runner));
  assert.equal(resume.plan.authBinding.generation, enabled.generation);
  await assert.rejects(() => reviewLocalSiwcResume({ target: plan.target }, deps(homeDirectory, runner)));
  for (const field of ["registrationId", "clientId", "ownerHostId", "ownerRuntimeId"]) {
    assert.equal(resume.plan.authBinding[field], plan.authBinding[field]);
  }
  const installRoot = await resolveLocalInstallRoot({ target: plan.target, homeDirectory, env: {} });
  await writeFile(join(installRoot, "retained-user-data.txt"), "keep", { mode: 0o600 });
  const reviewed = await reviewLocalSiwcResume({ target: plan.target, registration }, deps(homeDirectory, runner));
  const installed = await installLocalEndpoint({ plan: reviewed.plan, registration, resume: reviewed, confirmed: true }, deps(homeDirectory, runner));
  assert.equal(installed.account.ownerRuntimeId, installId);
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
  assert.equal(runner.calls.some(call => call.args.includes("down") || call.args.includes("rm")), false);
  assert.equal(await readFile(join(installRoot, "retained-user-data.txt"), "utf8"), "keep");
  const checkpoint = JSON.parse(await readFile(join(homeDirectory, `.relmio-local-${plan.target}.siwc-staging.json`), "utf8"));
  assert.equal(checkpoint.plan.authBinding.generation, enabled.generation);
});

test("shared lifecycle lock preserves incomplete claims when reclamation is disabled and types contention", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-lock-policy-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  await mkdir(lockPath, { mode: 0o700 });
  const earlier = new Date(Date.now() - 120_000);
  await fs.utimes(lockPath, earlier, earlier);
  const options = {
    fileSystem: fs, lockPath, platform: process.platform,
    getProcessIdentity: async () => ({ state: "active", startIdentity: "current-process" }),
    lockDownPath: async () => {},
  };
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...options, reclaimIncomplete: false }),
    error => error.code === "RELMIO_LOCK_BUSY");
  assert.deepEqual(await fs.readdir(lockPath), []);
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...options, reclaimIncomplete: "false" }), TypeError);
  const release = await acquireLocalIntegrationLifecycleLock(options);
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...options, reclaimIncomplete: false }),
    error => error.code === "RELMIO_LOCK_BUSY" && Object.keys(error).includes("code"));
  await release();
});

test("shared lifecycle lock never probes or reclaims a foreign PID namespace", async t => {
  for (const ownerState of ["dead", "reused"]) {
    const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-pid-namespace-")));
    t.after(() => rm(root, { recursive: true, force: true }));
    const lockPath = join(root, "operation.lock");
    const common = { fileSystem: fs, lockPath, platform: process.platform, lockDownPath: async () => {}, reclaimIncomplete: false };
    const release = await acquireLocalIntegrationLifecycleLock({ ...common,
      getPidNamespaceIdentity: async () => "namespace:foreign",
      getProcessIdentity: async () => ({ state: "active", startIdentity: "foreign-start" }),
    });
    const ownerPath = join(lockPath, ".owner.json");
    const before = await readFile(ownerPath, "utf8");
    assert.equal(JSON.parse(before).processNamespaceIdentity, "namespace:foreign");
    let probes = 0;
    await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...common,
      getPidNamespaceIdentity: async () => "namespace:local",
      getProcessIdentity: async () => {
        if (++probes === 1) return { state: "active", startIdentity: "local-start" };
        return ownerState === "dead" ? { state: "dead" } : { state: "active", startIdentity: "reused-start" };
      },
    }), error => error.code !== "RELMIO_LOCK_BUSY");
    assert.equal(probes, 1, "only the acquiring process may be probed before namespace comparison");
    assert.equal(await readFile(ownerPath, "utf8"), before);
    await release();
  }
});

test("shared lifecycle lock reclaims a reused PID only within the attested namespace", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-same-namespace-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const common = { fileSystem: fs, lockPath, platform: process.platform,
    lockDownPath: async () => {}, reclaimIncomplete: false,
    getPidNamespaceIdentity: async () => "namespace:shared" };
  await acquireLocalIntegrationLifecycleLock({ ...common,
    getProcessIdentity: async () => ({ state: "active", startIdentity: "old-start" }) });
  const release = await acquireLocalIntegrationLifecycleLock({ ...common,
    getProcessIdentity: async () => ({ state: "active", startIdentity: "new-start" }) });
  const owner = JSON.parse(await readFile(join(lockPath, ".owner.json"), "utf8"));
  assert.equal(owner.processStartIdentity, "new-start");
  assert.equal(owner.processNamespaceIdentity, "namespace:shared");
  await release();
});

test("shared lifecycle lock preserves legacy or malformed namespace claims and rejects unknown local namespace", async t => {
  for (const legacy of [true, false]) {
    const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-unbound-namespace-")));
    t.after(() => rm(root, { recursive: true, force: true }));
    const lockPath = join(root, "operation.lock");
    await mkdir(lockPath, { mode: 0o700 });
    const ownerPath = join(lockPath, ".owner.json");
    const contents = legacy ? JSON.stringify({
      schemaVersion: 2, pid: process.pid, processStartIdentity: "old-start",
      token: randomUUID(), publishedAtMs: Date.now() - 120_000,
    }) : "{";
    await writeFile(ownerPath, contents, { mode: 0o600 });
    const earlier = new Date(Date.now() - 120_000);
    await fs.utimes(ownerPath, earlier, earlier);
    await assert.rejects(() => acquireLocalIntegrationLifecycleLock({
      fileSystem: fs, lockPath, platform: process.platform, lockDownPath: async () => {},
      getPidNamespaceIdentity: async () => "namespace:local",
      getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }),
    }));
    assert.equal(await readFile(ownerPath, "utf8"), contents);
  }
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-unknown-self-namespace-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({
    fileSystem: fs, lockPath, platform: process.platform, lockDownPath: async () => {},
    getPidNamespaceIdentity: async () => null,
    getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }),
  }));
  await assert.rejects(() => fs.lstat(lockPath), error => error.code === "ENOENT");
});

test("shared lifecycle arbitration also refuses a foreign namespace", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-arbitration-namespace-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const common = { fileSystem: fs, platform: process.platform, lockDownPath: async () => {}, reclaimIncomplete: false };
  const releaseOwner = await acquireLocalIntegrationLifecycleLock({ ...common, lockPath,
    getPidNamespaceIdentity: async () => "namespace:local",
    getProcessIdentity: async () => ({ state: "active", startIdentity: "old-start" }) });
  const releaseArbitration = await acquireLocalIntegrationLifecycleLock({ ...common, lockPath: join(lockPath, ".reclaim"),
    getPidNamespaceIdentity: async () => "namespace:foreign",
    getProcessIdentity: async () => ({ state: "active", startIdentity: "foreign-start" }) });
  const before = await readFile(join(lockPath, ".owner.json"), "utf8");
  let probes = 0;
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...common, lockPath,
    getPidNamespaceIdentity: async () => "namespace:local",
    getProcessIdentity: async () => { probes++; return { state: "active", startIdentity: "new-start" }; },
  }));
  assert.equal(probes, 2, "foreign arbitration PID must not be probed");
  assert.equal(await readFile(join(lockPath, ".owner.json"), "utf8"), before);
  await releaseArbitration();
  await releaseOwner();
});

test("foreign namespace lease recovery is opt-in and uses boot-bound monotonic age", async t => {
  const boot = "11111111-1111-4111-8111-111111111111";
  for (const [age, leaseMs, outcome] of [
    [600_001, undefined, "ambiguous"],
    [599_999, 600_000, "busy"],
    [600_000, 600_000, "busy"],
    [600_001, 600_000, "reclaimed"],
    [-1, 600_000, "ambiguous"],
  ]) {
    const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-lease-age-")));
    t.after(() => rm(root, { recursive: true, force: true }));
    const lockPath = join(root, "operation.lock");
    const acquiredAt = 1_000_000;
    const common = { fileSystem: fs, lockPath, platform: process.platform,
      lockDownPath: async () => {}, reclaimIncomplete: false,
      getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }) };
    const releaseOwner = await acquireLocalIntegrationLifecycleLock({ ...common,
      getPidNamespaceIdentity: async () => `linux:${boot}:pid:42`, leaseNow: () => acquiredAt });
    const before = await readFile(join(lockPath, ".owner.json"), "utf8");
    const candidate = { ...common, getPidNamespaceIdentity: async () => `linux:${boot}:pid:43`,
      leaseNow: () => acquiredAt + age, now: () => Date.now() + 86_400_000,
      ...(leaseMs === undefined ? {} : { leaseMs }) };
    if (outcome === "reclaimed") {
      const release = await acquireLocalIntegrationLifecycleLock(candidate);
      const owner = JSON.parse(await readFile(join(lockPath, ".owner.json"), "utf8"));
      assert.equal(owner.acquiredAt, acquiredAt + age);
      assert.equal(owner.processNamespaceIdentity, `linux:${boot}:pid:43`);
      await assert.rejects(() => releaseOwner());
      await release();
    } else {
      await assert.rejects(() => acquireLocalIntegrationLifecycleLock(candidate),
        error => outcome === "busy" ? error.code === "RELMIO_LOCK_BUSY" : error.code !== "RELMIO_LOCK_BUSY");
      assert.equal(await readFile(join(lockPath, ".owner.json"), "utf8"), before);
      await releaseOwner();
    }
  }
});

test("only a leased caller can recover a 0.25.2 owner from a previous boot after a reset monotonic counter", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-lease-upgrade-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const ownerPath = join(lockPath, ".owner.json");
  await mkdir(lockPath, { mode: 0o700 });
  const previousBoot = "11111111-1111-4111-8111-111111111111";
  const publishedAtMs = 1_700_000_000_000;
  const record = JSON.stringify({
    schemaVersion: 3, pid: 703, processStartIdentity: `linux:${previousBoot}:42`,
    processNamespaceIdentity: `linux:${previousBoot}:pid:42`, acquiredAt: 1_000_000_000,
    token: randomUUID(), publishedAtMs,
  });
  await writeFile(ownerPath, record, { mode: 0o600 });
  let probes = 0;
  const options = { fileSystem: fs, lockPath, lockDownPath: async () => {}, reclaimIncomplete: false,
    now: () => publishedAtMs + 86_400_000, leaseNow: () => 100,
    getPidNamespaceIdentity: async () => "linux:22222222-2222-4222-8222-222222222222:pid:43",
    getProcessIdentity: async () => { probes++; return { state: "active", startIdentity: "current-start" }; } };
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock(options), { code: "RELMIO_LOCK_UNVERIFIED" });
  assert.equal(await readFile(ownerPath, "utf8"), record);
  const release = await acquireLocalIntegrationLifecycleLock({ ...options, leaseMs: 600_000 });
  assert.equal(probes, 1, "a previous boot's PID must not be probed");
  assert.equal(JSON.parse(await readFile(ownerPath, "utf8")).acquiredAt, 100);
  await release();
});

test("opt-in lease recovery reclaims only this machine's old boot despite a reset monotonic counter",
  { skip: process.platform === "win32" && "Linux owner-mode checks require POSIX permissions" }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-lease-reboot-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const beforeBoot = "11111111-1111-4111-8111-111111111111";
  const afterBoot = "22222222-2222-4222-8222-222222222222";
  const machineFs = id => ({ ...fs, readFile: (path, ...args) =>
    path === "/etc/machine-id" ? Promise.resolve(id) : readFile(path, ...args) });
  const common = { fileSystem: machineFs("a".repeat(32)), lockPath, platform: "linux", lockDownPath: async () => {},
    reclaimIncomplete: false, getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }) };
  await acquireLocalIntegrationLifecycleLock({ ...common,
    getPidNamespaceIdentity: async () => `linux:${beforeBoot}:pid:42`, leaseNow: () => 1_000_000_000 });
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...common, leaseMs: 600_000, fileSystem: machineFs("b".repeat(32)),
    getPidNamespaceIdentity: async () => `linux:${afterBoot}:pid:43`, leaseNow: () => 100 }));
  let probes = 0;
  const release = await acquireLocalIntegrationLifecycleLock({ ...common, leaseMs: 600_000,
    getPidNamespaceIdentity: async () => `linux:${afterBoot}:pid:43`, leaseNow: () => 100,
    getProcessIdentity: async () => { probes++; return { state: "active", startIdentity: "current-start" }; } });
  assert.equal(probes, 1, "a prior-boot PID cannot be meaningfully probed");
  const owner = JSON.parse(await readFile(join(lockPath, ".owner.json"), "utf8"));
  assert.equal(owner.acquiredAt, 100);
  assert.equal(owner.processNamespaceIdentity, `linux:${afterBoot}:pid:43`);
  await release();
});

test("foreign lease recovery preserves missing clock or boot proof and rechecks changed claims atomically", async t => {
  const boot = "11111111-1111-4111-8111-111111111111";
  for (const missing of ["acquiredAt", "malformed-clock", "boot"]) {
    const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-unproved-lease-")));
    t.after(() => rm(root, { recursive: true, force: true }));
    const lockPath = join(root, "operation.lock");
    const common = { fileSystem: fs, lockPath, platform: process.platform, lockDownPath: async () => {},
      reclaimIncomplete: false, getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }) };
    await acquireLocalIntegrationLifecycleLock({ ...common,
      getPidNamespaceIdentity: async () => `linux:${boot}:pid:42`, leaseNow: () => 1_000_000 });
    const path = join(lockPath, ".owner.json");
    const owner = JSON.parse(await readFile(path, "utf8"));
    if (missing === "acquiredAt") delete owner.acquiredAt;
    if (missing === "malformed-clock") owner.acquiredAt = "not-a-clock";
    await writeFile(path, JSON.stringify(owner), { mode: 0o600 });
    const before = await readFile(path, "utf8");
    await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...common, leaseMs: 600_000,
      getPidNamespaceIdentity: async () => missing === "boot" ? "namespace:unknown" : `linux:${boot}:pid:43`,
      leaseNow: () => 1_600_001 }));
    assert.equal(await readFile(path, "utf8"), before);
  }
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-lease-recheck-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const ownerPath = join(lockPath, ".owner.json");
  const common = { fileSystem: fs, lockPath, platform: process.platform, lockDownPath: async () => {},
    reclaimIncomplete: false, getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }) };
  await acquireLocalIntegrationLifecycleLock({ ...common,
    getPidNamespaceIdentity: async () => `linux:${boot}:pid:42`, leaseNow: () => 1_000_000 });
  let renewed;
  let outerDetaches = 0;
  const fileSystem = { ...fs,
    mkdir: async (path, options) => {
      if (path === join(lockPath, ".reclaim")) {
        const owner = JSON.parse(await readFile(ownerPath, "utf8"));
        renewed = JSON.stringify({ ...owner, acquiredAt: 1_600_001, token: randomUUID() });
        await writeFile(ownerPath, renewed, { mode: 0o600 });
      }
      return fs.mkdir(path, options);
    },
    rename: async (from, to) => { if (from === lockPath) outerDetaches++; return fs.rename(from, to); },
  };
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...common, fileSystem, leaseMs: 600_000,
    getPidNamespaceIdentity: async () => `linux:${boot}:pid:43`, leaseNow: () => 1_600_001 }),
    error => error.code === "RELMIO_LOCK_CHANGED");
  assert.equal(outerDetaches, 0);
  assert.equal(await readFile(ownerPath, "utf8"), renewed);
});

test("lifecycle lock types inspection races and self-identity failures without accepting unsafe data", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-lock-race-code-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const common = { fileSystem: fs, lockPath, platform: process.platform,
    lockDownPath: async () => {}, getPidNamespaceIdentity: async () => "namespace:shared",
    getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }) };
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...common,
    getProcessIdentity: async () => ({ state: "ambiguous" }) }),
    error => error.code === "RELMIO_LOCK_IDENTITY_UNAVAILABLE");
  const release = await acquireLocalIntegrationLifecycleLock(common);
  const fileSystem = { ...fs, readFile: async (path, encoding) => {
    if (path === join(lockPath, ".owner.json")) throw Object.assign(new Error("released concurrently"), { code: "ENOENT" });
    return fs.readFile(path, encoding);
  } };
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...common, fileSystem }),
    error => error.code === "RELMIO_LOCK_CHANGED");
  await release();
  for (const leaseMs of [0, -1, "600000", false, 1.5, Infinity]) {
    await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...common, leaseMs }), TypeError);
  }
});

test("atomic lock publication ignores an interrupted private temp record", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-atomic-crash-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const options = { fileSystem: fs, lockPath, atomicPublication: true,
    lockDownPath: async () => {}, getPidNamespaceIdentity: async () => "namespace:shared",
    getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }) };
  const interrupted = { ...fs, open: async (path, ...args) => {
    const handle = await fs.open(path, ...args);
    return new Proxy(handle, { get(target, property) {
      if (property === "sync" && path.includes(".publication-")) return async () => { throw new Error("crash before publication"); };
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    } });
  } };
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...options, fileSystem: interrupted }),
    error => error.code === "RELMIO_LOCK_UNAVAILABLE");
  await assert.rejects(() => fs.lstat(lockPath), error => error.code === "ENOENT");
  assert.equal((await fs.readdir(root)).some(name => name.includes(".publication-")), true);
  const release = await acquireLocalIntegrationLifecycleLock(options);
  assert.equal((await fs.lstat(lockPath)).isFile(), true);
  assert.equal(typeof release.acquiredAt, "number");
  await release();
});

test("concurrent atomic lock acquirers publish exactly one owner and release only their exact record", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-atomic-race-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const options = { fileSystem: fs, lockPath, atomicPublication: true,
    lockDownPath: async () => {}, getPidNamespaceIdentity: async () => "namespace:shared",
    getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }) };
  const results = await Promise.allSettled(Array.from({ length: 4 }, () => acquireLocalIntegrationLifecycleLock(options)));
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const release = results.find(result => result.status === "fulfilled").value;
  const owner = JSON.parse(await readFile(lockPath, "utf8"));
  const changed = JSON.stringify({ ...owner, token: randomUUID() });
  await writeFile(lockPath, changed, { mode: 0o600 });
  await assert.rejects(() => release());
  assert.equal(await readFile(lockPath, "utf8"), changed);
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock(options),
    error => error.code === "RELMIO_LOCK_BUSY");
  assert.equal(await readFile(lockPath, "utf8"), changed);
});

test("atomic lock refuses malformed files and existing empty directories without replacing them", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-atomic-corrupt-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const options = { fileSystem: fs, atomicPublication: true,
    lockDownPath: async () => {}, getPidNamespaceIdentity: async () => "namespace:shared",
    getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }) };
  const malformed = join(root, "malformed.lock");
  await writeFile(malformed, "{", { mode: 0o600 });
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...options, lockPath: malformed }));
  assert.equal(await readFile(malformed, "utf8"), "{");
  const empty = join(root, "empty.lock");
  await mkdir(empty, { mode: 0o700 });
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({ ...options, lockPath: empty }));
  assert.equal((await fs.lstat(empty)).isDirectory(), true);
  assert.deepEqual(await fs.readdir(empty), []);
});

test("atomic lock applies Windows temp ACL before exclusive link and never falls back when unsupported", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-atomic-unavailable-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const secured = new Set();
  let nonAtomicWrites = 0;
  const fileSystem = { ...fs,
    link: async source => {
      assert.equal(secured.has(source), true);
      throw Object.assign(new Error("filesystem does not support hard links"), { code: "ENOTSUP" });
    },
    writeFile: async () => { nonAtomicWrites++; throw new Error("non-atomic fallback"); },
  };
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock({
    fileSystem, lockPath, atomicPublication: true, platform: "win32",
    lockDownPath: async (path, options) => { if (options.kind === "file" && !options.verifyOnly) secured.add(path); },
    getPidNamespaceIdentity: async () => "win32:host",
    getProcessIdentity: async () => ({ state: "active", startIdentity: "current-start" }),
  }), error => error.code === "RELMIO_LOCK_UNAVAILABLE");
  assert.equal(nonAtomicWrites, 0);
  await assert.rejects(() => fs.lstat(lockPath), error => error.code === "ENOENT");
});

test("Codex receipt absence is not recorded while an acceptance helper may still be running", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot, failAccept: true });
  await assert.rejects(() => installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner)));
  const checkpointPath = join(homeDirectory, `.relmio-local-${plan.target}.siwc-staging.json`);
  const before = await readFile(checkpointPath, "utf8");
  const uncertain = async spec => {
    if (spec.args.includes("label=com.docker.compose.oneoff=True")) {
      return { code: 0, stdout: JSON.stringify({ ID: "f".repeat(64), Names: "owned-accept-helper" }) };
    }
    return runner(spec);
  };
  await assert.rejects(() => reconcileLocalSiwcHandoff({ target: plan.target, registration, confirmed: true },
    deps(homeDirectory, uncertain)), error => error.remoteOutcomeUnknown === true);
  assert.equal(await readFile(checkpointPath, "utf8"), before);
  assert.equal((await readRegistration(registration)).handoff.state, "handoff-pending");
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
});

test("atomic release waits through live guard contention and leaves the next acquisition usable", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-release-guard-wait-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const guardPath = `${lockPath}.publication-lock`;
  const guardPid = process.pid + 17;
  let unblock;
  const guardProbed = new Promise(resolve => { unblock = resolve; });
  const options = { fileSystem: fs, lockPath, atomicPublication: true, releaseWaitMs: 500,
    lockDownPath: async () => {}, getPidNamespaceIdentity: async () => "namespace:shared",
    getProcessIdentity: async pid => {
      if (pid === guardPid) { unblock(); return { state: "active", startIdentity: "guard-start" }; }
      return { state: "active", startIdentity: "owner-start" };
    } };
  const release = await acquireLocalIntegrationLifecycleLock(options);
  const owner = JSON.parse(await readFile(lockPath, "utf8"));
  await writeFile(guardPath, JSON.stringify({ ...owner, pid: guardPid,
    processStartIdentity: "guard-start", token: randomUUID() }), { mode: 0o600 });
  const completion = release();
  await guardProbed;
  assert.equal((await fs.lstat(lockPath)).isFile(), true);
  await fs.unlink(guardPath);
  await completion;
  await assert.rejects(() => fs.lstat(lockPath), error => error.code === "ENOENT");
  const next = await acquireLocalIntegrationLifecycleLock(options);
  await next();
});

test("failed atomic release recovers only its exact inactive claim in the same process", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-release-self-recovery-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, "operation.lock");
  const guardPath = `${lockPath}.publication-lock`;
  const guardPid = process.pid + 17;
  const options = { fileSystem: fs, lockPath, atomicPublication: true, releaseWaitMs: 10,
    lockDownPath: async () => {}, getPidNamespaceIdentity: async () => "namespace:shared",
    getProcessIdentity: async pid => ({ state: "active", startIdentity: pid === guardPid ? "guard-start" : "owner-start" }) };
  const release = await acquireLocalIntegrationLifecycleLock(options);
  const owner = JSON.parse(await readFile(lockPath, "utf8"));
  await writeFile(guardPath, JSON.stringify({ ...owner, pid: guardPid,
    processStartIdentity: "guard-start", token: randomUUID() }), { mode: 0o600 });
  await assert.rejects(() => release(), error => error.code === "RELMIO_LOCK_BUSY");
  assert.equal(JSON.parse(await readFile(lockPath, "utf8")).token, owner.token);
  await fs.unlink(guardPath);
  const next = await acquireLocalIntegrationLifecycleLock(options);
  const successor = await readFile(lockPath, "utf8");
  assert.notEqual(JSON.parse(successor).token, owner.token);
  await release();
  assert.equal(await readFile(lockPath, "utf8"), successor);
  await next();
});

test("Docker status marks local Claude unavailable on Windows and only there", async () => {
  const docker = async (host, { args }) => args[0] === "context" && args[1] === "inspect" ? { code: 0, stdout: JSON.stringify(host), stderr: "" }
    : args[0] === "context" ? { code: 0, stdout: "desktop-linux\n", stderr: "" }
    : args[0] === "version" ? { code: 0, stdout: "29.7.2\n", stderr: "" } : { code: 0, stdout: "2.39.1\n", stderr: "" };
  const down = async () => ({ code: 1, stdout: "", stderr: "" });
  const windows = await getLocalDockerStatus({ env: {}, platform: "win32", runProcess: spec => docker("npipe:////./pipe/dockerDesktopLinuxEngine", spec) });
  assert.equal(windows.dockerAvailable, true);
  assert.equal(windows.claudeUnsupportedPlatform, true);
  assert.deepEqual(await getLocalDockerStatus({ env: {}, platform: "win32", runProcess: down }), { dockerAvailable: false, claudeUnsupportedPlatform: true });
  const linux = await getLocalDockerStatus({ env: {}, platform: "linux", runProcess: spec => docker("unix:///var/run/docker.sock", spec) });
  assert.equal(linux.dockerAvailable, true);
  assert.equal(Object.hasOwn(linux, "claudeUnsupportedPlatform"), false);
  assert.deepEqual(await getLocalDockerStatus({ env: {}, platform: "darwin", runProcess: down }), { dockerAvailable: false });
});

test("Docker status distinguishes exposed, private and unknown loopback bindings", async () => {
  for (const [version, info, exposed] of [
    ["27.5.1", "linux|Ubuntu 24.04 LTS", true],
    ["27.5.1+dfsg1", "linux|Debian GNU/Linux 12 (bookworm)", true],
    ["28.0.0-rc.1", "linux|Ubuntu 24.04 LTS", true],
    ["28.0.0", "linux|Ubuntu 24.04 LTS", false],
    ["27.5.1", "linux|Docker Desktop", false],
    ["27.5.1", "windows|Windows Server 2022", false],
    ["unknown", "linux|Ubuntu 24.04 LTS", null],
    ["unknown", "linux|Docker Desktop", false],
    ["unknown", "windows|Windows Server 2022", false],
    ["unknown", "linux|Podman", false],
    ["unknown", null, null],
    ["27.5.1", null, null],
    ["27.5.1", "linux|", null],
  ]) {
    const status = await getLocalDockerStatus({
      env: {}, platform: "linux",
      async runProcess({ args }) {
        if (args[0] === "info" && info === null) return { code: 1, stdout: "" };
        return { code: 0, stdout: {
          context: JSON.stringify("unix:///var/run/docker.sock"),
          version, compose: "2.39.1", info,
        }[args[0]] };
      },
    });
    assert.equal(status.dockerAvailable, true);
    assert.equal(status.loopbackExposure, exposed, `${version} (${info})`);
  }
});

test("Docker status marks a known wrong Windows context, not a failed context read", async () => {
  for (const code of [0, 1]) {
    const status = await getLocalDockerStatus({
      env: {}, platform: "win32",
      async runProcess({ args }) {
        assert.equal(args[0], "context");
        return args[1] === "inspect"
          ? { code: 0, stdout: JSON.stringify("npipe:////./pipe/dockerDesktopLinuxEngine") }
          : { code, stdout: "default\n" };
      },
    });
    assert.equal(status.dockerAvailable, false);
    assert.equal(status.dockerContextUnsupported === true, code === 0);
  }
});

test("Docker readiness and ownership checks run their independent read-only calls together", async t => {
  // Reports how many Docker calls were in flight at once. Every call yields before it answers.
  const peakDuring = async (runner, operation) => {
    let active = 0; let peak = 0;
    await operation(async spec => {
      active += 1; peak = Math.max(peak, active);
      try { await new Promise(resolve => setImmediate(resolve)); return await runner(spec); } finally { active -= 1; }
    });
    return peak;
  };
  const versions = async ({ args }) => ({ code: 0, stderr: "",
    stdout: args[0] === "context" ? JSON.stringify("unix:///var/run/docker.sock") : args[0] === "version" ? "29.7.2\n" : "2.39.1\n" });
  assert.equal(await peakDuring(versions, async runProcess => {
    assert.equal((await getLocalDockerStatus({ env: {}, platform: "linux", runProcess })).dockerAvailable, true);
  }), 2);
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker({ target: plan.target, destinationRoot });
  await installLocalEndpoint({ plan, registration, confirmed: true }, deps(homeDirectory, runner));
  assert.equal(await peakDuring(runner, async runProcess => {
    assert.equal((await getManagedLocalEndpointStatus({ target: plan.target }, deps(homeDirectory, runProcess))).managed, true);
  }), 3);
});
