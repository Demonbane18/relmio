import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import * as fs from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";

import {
  createLocalN8nSidecarPlan, normalizeLocalN8nSidecarPlan,
  createLocalN8nSidecarComposeFile,
} from "../src/domain/local-n8n-sidecar.js";
import {
  changeLocalN8nCodexImages, discoverLocalN8nSidecarTargets, getLocalN8nCodexImagesStatus,
  getLocalN8nSidecarStatus, getLocalN8nSidecarUsage, installLocalN8nSidecar,
  inspectStoppedLocalN8nSiwcInstallation, manageLocalN8nSiwcInstallation, removeLocalN8nSidecar,
  readLocalN8nSiwcConnection, renewLocalN8nSiwcSignIn, updateLocalN8nSiwcRuntime,
  resolveLocalN8nSidecarInstallRoot, reviewLocalN8nLegacyMigration,
  reviewLocalN8nSiwcReplacement, reviewLocalN8nSiwcResume, reconcileLocalN8nSiwcHandoff,
} from "../src/services/local-n8n-sidecar-installer.js";
import { CODEX_CLI_VERSION, createModelDiscovery, runModelDiscoveryCli } from "../src/services/model-discovery.mjs";
import { runSiwcHandoffCli } from "../src/services/siwc-handoff.mjs";
import {
  commitAuthorization, getAccessToken, listRegistrations, setPlanEnabled, readRegistration,
} from "../src/services/siwc-session.mjs";
import { failLocalAcceptPreparation, withTestLocalSecurity } from "./helpers/local-security.js";
import { signInAgain } from "./helpers/siwc-sign-in.js";
import { RELEASE_SHA256, oneByteEdit, releaseFiles } from "./fixtures/local-companions-releases.mjs";

const DOCKER_HOST = process.platform === "win32"
  ? "npipe:////./pipe/dockerDesktopLinuxEngine" : "unix:///var/run/docker.sock";
const N8N_ID = "a".repeat(64);
const NETWORK_ID = "b".repeat(64);
const SIDECAR_ID = "c".repeat(64);
const installId = "d".repeat(32);
const projectName = `relmio-n8n-openai-oauth-${installId}`;
const IMAGE_ID = `sha256:${"7".repeat(64)}`;
const UPDATED_IMAGE_ID = `sha256:${"5".repeat(64)}`;
const registrationId = "registration_local_n8n";
const consent = {
  acceptedAt: "2026-10-04T00:00:00.000Z",
  noticeVersion: "siwc-local-2026-10-04",
};

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-n8n-siwc-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const homeDirectory = join(root, "user");
  await (await import("node:fs/promises")).mkdir(homeDirectory);
  const registration = { storageRoot: join(root, "source"), registrationId };
  const destinationRoot = join(root, "destination");
  const connected = await commitAuthorization({
    ...registration, clientId: "oaiapp_local_n8n", runtimeId: "wizard",
    identity: { issuer: "https://auth.openai.com", subject: randomUUID() },
    tokens: {
      access_token: "fake-local-access", refresh_token: "fake-local-refresh",
      token_type: "Bearer", expires_in: 3600,
      scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct",
    },
  });
  const enabled = await setPlanEnabled(registration, {
    enabled: true, expectedGeneration: connected.generation,
  });
  const authBinding = {
    registrationId, clientId: "oaiapp_local_n8n", generation: enabled.generation,
    ownerHostId: enabled.ownerHostId, ownerRuntimeId: enabled.ownerRuntimeId,
  };
  const plan = createLocalN8nSidecarPlan({
    dockerHost: DOCKER_HOST, n8nContainerId: N8N_ID,
    n8nContainerName: "relmio-test-n8n", dockerNetworkId: NETWORK_ID,
    networkName: "relmio-test-assistant-shared", authBinding,
  });
  return { homeDirectory, registration, destinationRoot, authBinding, plan };
}

test("discovery resolves image IDs without full inspection of unrelated containers and keeps bridge-only n8n", async () => {
  const unrelated = "d".repeat(12);
  const missing = "e".repeat(12);
  const removed = "f".repeat(12);
  const image = "docker.n8n.io/n8nio/n8n:2.35.0";
  const digest = `sha256:${"7".repeat(64)}`;
  const ok = stdout => ({ code: 0, stdout });
  let failedPhase;
  const discover = () => discoverLocalN8nSidecarTargets({
    env: {},
    async runProcess({ args }) {
      if (args[0] === "context") return ok(args[1] === "show" ? "desktop-linux" : JSON.stringify(DOCKER_HOST));
      if (args[0] === "version") return ok("29.7.2");
      if (args[0] === "compose") return ok("2.39.1");
      if (args[0] === "ps") {
        return ok([
          { ID: N8N_ID.slice(0, 12), Image: digest },
          { ID: unrelated, Image: digest },
          { ID: missing, Image: digest },
          { ID: removed, Image: image },
        ].map(entry => JSON.stringify(entry)).join("\n"));
      }
      assert.deepEqual(args.slice(0, 2), ["container", "inspect"]);
      const phase = args[3].includes(".Config.Image") ? "image" : "container";
      if (phase === failedPhase) return { code: 1, stdout: "", stderr: "Cannot connect to the Docker daemon" };
      if (phase === "image") {
        return { code: 1, stdout: `${N8N_ID}|${image}\n${unrelated.padEnd(64, "d")}|postgres:17\n`,
          stderr: `Error: No such object: ${missing}\n` };
      }
      if (args.at(-1) === removed) return { code: 1, stdout: "", stderr: `Error: No such container: ${removed}\n` };
      assert.equal(args.at(-1), N8N_ID.slice(0, 12));
      return ok(JSON.stringify({
        Id: N8N_ID, Name: "/n8n", Config: { Image: image }, State: { Running: true },
        NetworkSettings: { Networks: { bridge: {} } },
      }));
    },
  });
  assert.deepEqual((await discover()).containers, [{
    containerId: N8N_ID, containerName: "n8n", image, networks: [],
    rejectedNetworks: [{ name: "bridge", reason: "default-bridge" }], n8nVersion: null,
  }]);
  for (failedPhase of ["image", "container"]) await assert.rejects(discover);
});

test("explicit official n8n gets discovery capacity ahead of unknown image IDs", async () => {
  const image = "n8nio/n8n:2.35.0";
  const digest = `sha256:${"7".repeat(64)}`;
  const listed = Array.from({ length: 100 }, (_, index) => ({
    ID: index.toString(16).padStart(12, "d"),
    Image: digest,
  }));
  listed.push({ ID: N8N_ID.slice(0, 12), Image: image });
  const ok = stdout => ({ code: 0, stdout });
  const discovery = await discoverLocalN8nSidecarTargets({
    env: {},
    async runProcess({ args }) {
      if (args[0] === "context") return ok(args[1] === "show" ? "desktop-linux" : JSON.stringify(DOCKER_HOST));
      if (args[0] === "version") return ok("29.7.2");
      if (args[0] === "compose") return ok("2.39.1");
      if (args[0] === "ps") return ok(listed.map(entry => JSON.stringify(entry)).join("\n"));
      if (args[3].includes(".Config.Image")) {
        assert.equal(args.slice(4).length, 99);
        return ok(args.slice(4).map(id => `${id.padEnd(64, "d")}|postgres:17`).join("\n"));
      }
      assert.equal(args.at(-1), N8N_ID.slice(0, 12));
      return ok(JSON.stringify({
        Id: N8N_ID, Name: "/n8n", Config: { Image: image }, State: { Running: true },
        NetworkSettings: { Networks: { bridge: {} } },
      }));
    },
  });
  assert.deepEqual(discovery.containers, [{ containerId: N8N_ID, containerName: "n8n", image, networks: [],
    rejectedNetworks: [{ name: "bridge", reason: "default-bridge" }], n8nVersion: null }]);
});

test("local discovery says why each network was left out and keeps eligible networks unchanged", async () => {
  const image = "docker.n8n.io/n8nio/n8n:2.42.5";
  const networkId = name => createHashLike(name);
  const createHashLike = name => name.padEnd(64, "0").replace(/[^a-f0-9]/gu, "a").slice(0, 64);
  const records = {
    shared: { Driver: "bridge", Scope: "local", Internal: false },
    swarm: { Driver: "overlay", Scope: "swarm", Internal: false },
    backend: { Driver: "bridge", Scope: "local", Internal: true },
  };
  const ok = stdout => ({ code: 0, stdout });
  const run = ({ running = true, listed, version = "2.42.5" } = {}) => discoverLocalN8nSidecarTargets({
    env: {},
    async runProcess({ args }) {
      if (args[0] === "context") return ok(args[1] === "show" ? "desktop-linux" : JSON.stringify(DOCKER_HOST));
      if (args[0] === "version") return ok("29.7.2");
      if (args[0] === "compose") return ok("2.39.1");
      if (args[0] === "ps" && args.includes("--all")) return ok(listed.map(entry => JSON.stringify(entry)).join("\n"));
      if (args[0] === "ps") return ok([{ ID: N8N_ID.slice(0, 12), Image: image, Names: "n8n" }, ...(listed ?? []).filter(entry => entry.State === "running")].map(entry => JSON.stringify(entry)).join("\n"));
      if (args[0] === "network") {
        const name = args.at(-1);
        return ok(JSON.stringify({ Id: networkId(name), Name: name, ...records[name], Containers: { [N8N_ID]: {} }, Labels: {} }));
      }
      return ok(JSON.stringify({
        Id: N8N_ID, Name: "/n8n", Config: { Image: image, Labels: { "org.opencontainers.image.version": version } },
        State: { Running: running }, NetworkSettings: { Networks: { bridge: {}, shared: {}, swarm: {}, backend: {} } },
      }));
    },
  });
  const [container] = (await run()).containers;
  assert.deepEqual(container.networks, [{ dockerNetworkId: networkId("shared"), networkName: "shared", disposable: false }]);
  assert.deepEqual(container.rejectedNetworks, [
    { name: "bridge", reason: "default-bridge" }, { name: "swarm", reason: "not-local-bridge" }, { name: "backend", reason: "internal" },
  ]);
  assert.equal(container.n8nVersion, "2.42.5");
  // The version is optional: a label longer than any real version is ignored and the container stays listed.
  const [overlong] = (await run({ version: `2.42.5-${"a".repeat(60)}` })).containers;
  assert.equal(overlong.n8nVersion, null);
  assert.deepEqual(overlong.networks, container.networks);
  // With no running n8n, stopped official n8n and lookalikes explain the empty list.
  const empty = await run({ running: false, listed: [
    { ID: "a".repeat(12), Image: "n8nio/n8n:2.40.7", Names: "n8n-old", State: "exited" },
    { ID: "b".repeat(12), Image: "ghcr.io/acme/n8n-ffmpeg:1", Names: "n8n-ffmpeg", State: "running" },
  ] });
  assert.deepEqual(empty.containers, []);
  assert.deepEqual(empty.candidates, [
    { name: "n8n-old", image: "n8nio/n8n:2.40.7", state: "exited", reason: "stopped" },
    { name: "n8n-ffmpeg", image: "ghcr.io/acme/n8n-ffmpeg:1", state: "running", reason: "derived-image" },
  ]);
});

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
  throw new Error("Unexpected provider request in local fixture.");
};

function fakeDocker(destinationRoot, {
  rejectAccept = false, networkDrift = false, contextHost = DOCKER_HOST,
  catalogFailed = false, failStart = false, publishedHostPort = false,
  projectInstallId = installId, selectedRegistrationId = registrationId,
  containerId = SIDECAR_ID, loseAcceptAck = false, imageMissing = false, tagMissing = false,
} = {}) {
  const calls = [];
  let imageBuilt = false;
  let volumeReady = false;
  let volumeName = "siwc-store";
  let installed = false;
  let running = false;
  let maintenanceFault = null;
  let n8nStopped = false;
  let networkMissing = false;
  let neverStarted = false;
  let builtImage = IMAGE_ID;
  let containerImage = IMAGE_ID;
  const projectName = `relmio-n8n-openai-oauth-${projectInstallId}`;
  const localImage = `${projectName}:local`;
  const tags = new Map([[localImage, IMAGE_ID]]);
  const labels = {
    "com.docker.compose.project": projectName,
    "io.relmio.managed": "true",
    "io.relmio.target": "n8n-openai-oauth",
    "io.relmio.install": projectInstallId,
  };
  const n8n = {
    Id: N8N_ID, Name: "/relmio-test-n8n",
    Config: { Image: "docker.n8n.io/n8nio/n8n:2.36.8", Labels: {} },
    State: { Running: true, Paused: false },
    NetworkSettings: { Networks: { "relmio-test-assistant-shared": {
      NetworkID: NETWORK_ID, Aliases: ["n8n", "relmio-test-n8n"],
    } } },
  };
  const sidecar = () => ({
    Id: containerId, Image: containerImage,
    Name: `/${projectName}-openai-oauth-1`,
    Config: { Image: `${projectName}:local`, Labels: { ...labels,
      "com.docker.compose.service": "openai-oauth" } },
    State: { Running: running, Paused: false, Health: { Status: "healthy" } },
    NetworkSettings: {
      Networks: { "relmio-test-assistant-shared": {
        NetworkID: neverStarted || !running && (networkDrift || networkMissing) ? "" : NETWORK_ID, Aliases: ["n8n-openai-oauth"],
      } },
      Ports: { "10531/tcp": null },
    },
    Mounts: [{ Type: "volume", Name: `${projectName}_${volumeName}`,
      Destination: volumeName === "siwc-store" ? "/home/node/.relmio-siwc" : "/home/node/.codex", RW: true }],
  });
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
    if (args.includes("run") && args.includes("/app/services/siwc-handoff.mjs")) {
      const path = args[args.indexOf("--file") + 1];
      const model = JSON.parse(await readFile(path, "utf8"));
      const service = model.services["openai-oauth"];
      assert.equal(service.build, undefined);
      assert.equal(service.pull_policy, "never");
      assert.equal(service.image, tagMissing ? containerImage : tags.get(localImage));
      assert.equal(service.user, "node");
      assert.equal(service.read_only, true);
      assert.equal(service.mem_limit, "512m");
      assert.equal(service.cpus, 1);
      assert.deepEqual(service.cap_drop, ["ALL"]);
      assert.deepEqual(service.volumes, [{ type: "volume", source: "siwc-store", target: "/home/node/.relmio-siwc" }]);
      assert.equal(model.volumes["siwc-store"].name, `${projectName}_siwc-store`);
      if (service.network_mode === "none") {
        assert.equal(args.at(-1), "account");
        assert.equal(service.networks, undefined);
      } else {
        assert.deepEqual(model.networks["n8n-shared"], { external: true, name: "relmio-test-assistant-shared" });
      }
      assert.deepEqual(Object.keys(model.services), ["openai-oauth"]);
      assert.deepEqual(service.environment, {
        N8N_OPENAI_OAUTH_HOME: "/home/node/.relmio-siwc", RELMIO_RUNTIME_ID: projectInstallId,
      });
      assert.doesNotMatch(JSON.stringify(model), /private-sentinel|fake-local-refresh|registration_local_n8n/u);
    }
    if (joined === "context inspect --format {{json .Endpoints.docker.Host}}") return ok(`${JSON.stringify(contextHost)}\n`);
    if (joined === "context show") return ok("desktop-linux\n");
    if (args[0] === "container" && args[1] === "inspect") {
      if (args.at(-1) === N8N_ID && n8n.Id !== N8N_ID) return { code: 1, stdout: "", stderr: "old n8n container is gone" };
      if (args.at(-1) === n8n.Id && n8nStopped) return ok(JSON.stringify({ ...n8n, State: { Running: false } }));
      const inspected = args.at(-1) === n8n.Id ? n8n : sidecar();
      if (args.at(-1) === `${projectName}-openai-oauth-1` && maintenanceFault === "foreign-reference") {
        inspected.Config.Image = "foreign:local";
      }
      return ok(JSON.stringify(inspected));
    }
    if (args[0] === "network" && args[1] === "inspect") {
      if (maintenanceFault === "network-error") return { code: 1, stdout: "", stderr: "Cannot connect to Docker" };
      if (networkMissing) return { code: 1, stdout: "", stderr: "Error response from daemon: network relmio-test-assistant-shared not found" };
      return ok(JSON.stringify({ Id: networkDrift ? "9".repeat(64) : NETWORK_ID,
        Name: "relmio-test-assistant-shared", Driver: "bridge", Scope: "local", Internal: false,
        Containers: { ...(n8nStopped ? {} : { [n8n.Id]: { Name: n8n.Name.slice(1) } }),
          ...(running ? { [containerId]: { Name: `${projectName}-openai-oauth-1` } } : {}) } }));
    }
    if (args[0] === "ps" && args.includes(`label=com.docker.compose.project=${projectName}`)) {
      return ok(installed ? `${JSON.stringify({ ID: containerId })}\n` : "");
    }
    if (args[0] === "volume" && args[1] === "ls") {
      return ok(volumeReady ? `${JSON.stringify({ Name: `${projectName}_${volumeName}` })}\n` : "");
    }
    if (args[0] === "volume" && args[1] === "inspect") return ok(JSON.stringify(
      args.includes("{{json .Labels}}") ? labels : {
        Name: `${projectName}_${volumeName}`, Driver: "local", CreatedAt: "2026-10-04T00:00:00Z",
        Mountpoint: `/var/lib/docker/volumes/${projectName}_${volumeName}/_data`, Options: null, Labels: labels,
      }));
    if (args[0] === "image" && args[1] === "ls") {
      return ok(imageBuilt && !imageMissing && !tagMissing ? `${JSON.stringify({ Repository: projectName, Tag: "local" })}\n` : "");
    }
    if (args[0] === "image" && args[1] === "tag") { tags.set(args[3], args[2]); return ok(""); }
    if (args[0] === "image" && args[1] === "rm") return tags.delete(args[2]) ? ok("") : { code: 1, stdout: "", stderr: "No such image" };
    if (args[0] === "image" && args[1] === "inspect") {
      if (imageMissing || (tagMissing && args.at(-1) !== containerImage)) return { code: 1, stdout: "" };
      if (args.includes("{{.Id}}")) return ok(tags.get(args.at(-1)) ?? IMAGE_ID);
      if (args.at(-1).startsWith("sha256:")) return ok(JSON.stringify({
        Id: maintenanceFault === "foreign-digest" ? `sha256:${"8".repeat(64)}` : args.at(-1),
        Labels: maintenanceFault === "foreign-image" ? { ...labels, "io.relmio.install": "e".repeat(32) } : labels,
      }));
      return ok(JSON.stringify(labels));
    }
    if (joined.includes("ps --all -q openai-oauth") || joined.includes("ps -q openai-oauth")) {
      return ok(installed ? `${containerId}\n` : "");
    }
    if (joined.includes("ps --status running --services")) return ok(running ? "openai-oauth\n" : "");
    if (joined.includes("ps --format json openai-oauth") || joined.includes("ps --all --format json openai-oauth")) {
      return ok(JSON.stringify({ Name: `${projectName}-openai-oauth-1`, Service: "openai-oauth",
        State: running ? "running" : neverStarted ? "created" : "exited", Health: neverStarted ? "" : "healthy",
        Publishers: [{ URL: publishedHostPort ? "0.0.0.0" : "",
          PublishedPort: publishedHostPort ? 10531 : 0 }] }));
    }
    if (joined.includes("config --format json")) return ok(JSON.stringify({
      services: { "openai-oauth": { image: `${projectName}:local`,
        build: { context: ".", dockerfile: "Dockerfile" }, user: "node",
        networks: { "n8n-shared": null }, read_only: true, init: true,
        cap_drop: ["ALL"], security_opt: ["no-new-privileges:true"],
        tmpfs: ["/tmp:size=16m,mode=1777", "/home/node/.local:uid=1000,gid=1000,mode=0700"],
        pids_limit: 128, mem_limit: "512m", cpus: 1, volumes: [
        { type: "volume", source: volumeName, target: "/home/node/.relmio-siwc" },
      ], environment: { UNRELATED: "private-sentinel" } },
      ...(args[args.indexOf("--profile") + 1] === "relmio-credential-seed" ? {
        "credential-seed": { image: `${projectName}:local`, profiles: ["relmio-credential-seed"],
          volumes: [{ type: "volume", source: maintenanceFault === "foreign-seed" ? "unowned" : volumeName,
            target: "/run/relmio-auth" }] },
      } : {}) },
      volumes: { [volumeName]: { name: `${projectName}_${volumeName}` } },
      networks: { "n8n-shared": { external: true, name: "relmio-test-assistant-shared" } },
    }));
    if (args.includes("/app/services/siwc-handoff.mjs")) {
      const command = args.at(-1);
      if (command === "accept" && rejectAccept) throw new Error("Docker outcome unknown");
      if (command === "account" && !running && args.includes("exec")) return { code: 1, stdout: "", stderr: "" };
      const result = await cli(command, spec);
      if (command === "accept" && loseAcceptAck) throw new Error("Lost acknowledgment after commit");
      return result;
    }
    if (args.includes("-e") && args.includes("run")) {
      const contents = await readFile(args[args.indexOf("--file") + 1], "utf8");
      assert.equal(contents.includes(spec.input), false);
      const model = JSON.parse(contents);
      assert.equal(model.volumes, undefined);
      assert.equal(model.services["openai-oauth"].volumes, undefined);
      assert.equal(model.services["openai-oauth"].environment, undefined);
      assert.deepEqual(model.networks["n8n-shared"], { name: "relmio-test-assistant-shared", external: true });
      const compose = await readFile(join(spec.cwd, "docker-compose.yml"), "utf8");
      const hash = compose.match(/RELMIO_GATEWAY_TOKEN_SHA256: "([a-f0-9]{64})"/u)?.[1];
      assert.equal(createHash("sha256").update(spec.input).digest("hex"), hash);
      return catalogFailed
        ? { code: 1, stdout: JSON.stringify({ error: { code: "request_interrupted" } }), stderr: "" }
        : ok(JSON.stringify({ data: [{ id: "selected-model" }] }));
    }
    if (joined.includes("build openai-oauth")) {
      assert.equal(spec.timeoutMs, 600_000, "a build can take minutes");
      imageBuilt = true; tags.set(localImage, builtImage);
      return ok("");
    }
    if (joined.includes("rm --force openai-oauth")) {
      assert.equal(running, false, "Compose removes only a stopped container");
      installed = false;
      return ok("");
    }
    if (joined.includes("up --no-start")) {
      installed = true; neverStarted = true; containerImage = tags.get(localImage);
      return ok("");
    }
    if (joined.includes("run --rm --no-deps -T credential-seed")) { volumeReady = true; return ok(""); }
    if (joined.includes("up -d --wait")) {
      if (failStart) return { code: 1, stdout: "", stderr: "start failed" };
      installed = true; running = true; neverStarted = false; containerImage = tags.get(localImage);
      return ok("");
    }
    if (joined.includes("stop --timeout 30 openai-oauth")) { running = false; return ok(""); }
    return ok("");
  };
  runner.calls = calls;
  runner.setVolumeName = name => { volumeName = name; };
  runner.setBuiltImage = value => { builtImage = value; };
  runner.docker = () => ({ container: installed ? containerImage : null, running, tags: Object.fromEntries(tags) });
  runner.isRunning = () => running;
  runner.setFailStart = value => { failStart = value; };
  runner.setRegistrationId = value => { selectedRegistrationId = value; };
  runner.setRejectAccept = value => { rejectAccept = value; };
  runner.setImageMissing = value => { imageMissing = value; };
  runner.setTagMissing = value => { tagMissing = value; };
  runner.setMaintenanceFault = value => { maintenanceFault = value; };
  runner.recreateN8n = () => { n8n.Id = "9".repeat(64); n8n.Name = "/recreated-n8n"; };
  runner.setN8nStopped = () => { n8nStopped = true; };
  runner.changeNetwork = () => { networkDrift = true; };
  runner.loseNetwork = () => { networkMissing = true; };
  runner.claimAlias = () => { n8n.NetworkSettings.Networks["relmio-test-assistant-shared"].Aliases.push("n8n-openai-oauth"); };
  return runner;
}

async function legacyFixture(homeDirectory) {
  const oldInstallId = "e".repeat(32);
  const oldProject = `relmio-n8n-openai-oauth-${oldInstallId}`;
  const installRoot = await resolveLocalN8nSidecarInstallRoot({ homeDirectory, env: {} });
  const root = join(homeDirectory, ".relmio");
  await mkdir(installRoot, { recursive: true, mode: 0o700 });
  await writeFile(join(root, ".managed-by-relmio-root.json"),
    `${JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" })}\n`, { mode: 0o600 });
  const marker = {
    schemaVersion: 1, kind: "relmio-local-n8n-sidecar", target: "n8n-openai-oauth",
    installId: oldInstallId, projectName: oldProject, dockerHost: DOCKER_HOST,
    n8nContainerId: N8N_ID, n8nContainerName: "relmio-test-n8n",
    dockerNetworkId: NETWORK_ID, networkName: "relmio-test-assistant-shared",
  };
  for (const [filename, contents] of Object.entries({
    ".managed-by-relmio.json": `${JSON.stringify(marker)}\n`,
    "docker-compose.yml": "services:\n  openai-oauth:\n    image: legacy-owned\n",
    "Dockerfile": "FROM node:22-bookworm-slim\n",
    ".dockerignore": "**\n!Dockerfile\n",
    "openai-oauth-sidecar.mjs": "export const legacy = true;\n",
  })) await writeFile(join(installRoot, filename), contents, { mode: 0o600 });
  return { oldInstallId, oldProject, installRoot };
}

function fakeLegacyDocker(destinationRoot, { oldInstallId, oldProject, rejectAccept = false } = {}) {
  const fresh = fakeDocker(destinationRoot, { rejectAccept });
  const calls = [];
  const oldContainerId = "f".repeat(64);
  const oldVolumeName = `${oldProject}_oauth-auth`;
  let oldImageId = `sha256:${"7".repeat(64)}`;
  let oldRunning = true;
  let credentialMount = { Type: "volume", Name: oldVolumeName, Destination: "/home/node/.codex", RW: true };
  let createdAt = "2026-10-04T00:00:00Z";
  let composeSource = "oauth-auth";
  const labels = {
    "com.docker.compose.project": oldProject,
    "com.docker.compose.service": "openai-oauth",
    "io.relmio.managed": "true",
    "io.relmio.target": "n8n-openai-oauth",
    "io.relmio.install": oldInstallId,
  };
  const ok = stdout => ({ code: 0, stdout, stderr: "" });
  const runner = async spec => {
    calls.push(spec);
    const args = spec.args;
    const joined = args.join(" ");
    if (args[0] === "network" && args[1] === "inspect") {
      return ok(JSON.stringify({
        Id: NETWORK_ID, Name: "relmio-test-assistant-shared",
        Driver: "bridge", Scope: "local", Internal: false,
        Containers: {
          [N8N_ID]: { Name: "relmio-test-n8n" },
          ...(oldRunning ? { [oldContainerId]: { Name: `${oldProject}-openai-oauth-1` } } : {}),
        },
      }));
    }
    if (args[0] === "container" && args[1] === "inspect" && args.at(-1) === oldContainerId) {
      return ok(JSON.stringify({
        Id: oldContainerId, Image: oldImageId,
        Name: `/${oldProject}-openai-oauth-1`,
        Config: { Image: `${oldProject}:local`, Labels: labels },
        State: { Running: oldRunning, Paused: false, Health: { Status: "healthy" } },
        NetworkSettings: { Networks: { "relmio-test-assistant-shared": {
          NetworkID: NETWORK_ID, Aliases: ["n8n-openai-oauth"],
        } }, Ports: { "10531/tcp": null } },
        Mounts: [credentialMount],
      }));
    }
    if (args[0] === "ps" && args.includes(`label=com.docker.compose.project=${oldProject}`)) {
      return ok(`${JSON.stringify({ ID: oldContainerId })}\n`);
    }
    if (args[0] === "volume" && args.includes(`label=com.docker.compose.project=${oldProject}`)) {
      return ok(`${JSON.stringify({ Name: oldVolumeName })}\n`);
    }
    if (args[0] === "volume" && args[1] === "inspect" && args.at(-1) === oldVolumeName) {
      return ok(JSON.stringify(args.includes("{{json .Labels}}") ? labels : {
        Name: oldVolumeName, Driver: "local", CreatedAt: createdAt,
        Mountpoint: `/var/lib/docker/volumes/${oldVolumeName}/_data`, Options: null, Labels: labels,
      }));
    }
    if (args[0] === "image" && args[1] === "ls" &&
        args.some(value => value === `reference=${oldProject}:local`)) {
      return ok(`${JSON.stringify({ Repository: oldProject, Tag: "local" })}\n`);
    }
    if (args[0] === "image" && args[1] === "inspect" &&
        args.at(-1) === `${oldProject}:local`) return ok(JSON.stringify(labels));
    if (args.includes(oldProject)) {
      if (joined.includes("config --format json")) return ok(JSON.stringify({
        services: { "openai-oauth": { image: `${oldProject}:local`,
          volumes: [{ type: "volume", source: composeSource, target: "/home/node/.codex" }] } },
        volumes: { "oauth-auth": { name: oldVolumeName } },
      }));
      if (joined.includes("ps --all -q openai-oauth")) return ok(`${oldContainerId}\n`);
      if (joined.includes("stop --timeout 30 openai-oauth")) {
        oldRunning = false;
        return ok("");
      }
    }
    return fresh(spec);
  };
  runner.calls = calls;
  runner.oldVolumeName = oldVolumeName;
  runner.isOldRunning = () => oldRunning;
  runner.setOldImageId = value => { oldImageId = value; };
  runner.setOldMount = value => { credentialMount = value; };
  runner.setVolumeCreatedAt = value => { createdAt = value; };
  runner.setComposeSource = value => { composeSource = value; };
  return runner;
}

function deps(homeDirectory, runner) {
  return withTestLocalSecurity({
    env: {}, homeDirectory, runProcess: runner,
    randomBytes: () => Buffer.alloc(32, 0xdd),
  });
}

test("review binds selected account and exact n8n/container network identity", async t => {
  const { plan, authBinding, homeDirectory } = await fixture(t);
  assert.deepEqual(normalizeLocalN8nSidecarPlan(plan), plan);
  for (const invalid of [
    { ...plan, authBinding: { ...authBinding, generation: randomUUID() } },
    { ...plan, networkName: "other-network" },
    { ...plan, n8nContainerId: "e".repeat(64) },
  ]) await assert.rejects(() => installLocalN8nSidecar({
    plan: invalid, registration: { storageRoot: join(homeDirectory, "missing"), registrationId },
    backgroundConsent: consent, confirmed: false,
  }, deps(homeDirectory, fakeDocker(join(homeDirectory, "target")))));
  assert.throws(() => normalizeLocalN8nSidecarPlan({ ...plan, authBinding: { ...authBinding, clientId: "x\ny" } }));
});

test("private n8n install transfers one session, returns one bearer and never touches n8n", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  const result = await installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(result.account.registrationId, registrationId);
  assert.equal(result.account.ownerRuntimeId, installId);
  assert.equal(result.credentialShownOnce, true);
  assert.deepEqual(result.models, ["selected-model"]);
  const status = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
  assert.equal(status.snapshot.auth.configured, true);
  assert.equal(status.snapshot.auth.account.registrationId, registrationId);
  const source = (await listRegistrations({ storageRoot: registration.storageRoot }))[0];
  assert.equal(source.ownership, "transferred");
  await assert.rejects(() => getAccessToken(registration, { runtimeId: "wizard" }));
  const transfer = runner.calls.find(call => call.args.includes("/app/services/siwc-handoff.mjs") && call.args.at(-1) === "accept");
  assert.ok(Buffer.from(transfer.input).includes(Buffer.from("fake-local-refresh")));
  assert.equal(transfer.args.some(value => value.includes("fake-local-refresh")), false);
  assert.equal(runner.calls.some(call => call.args.includes("n8n") && call.args.includes("restart")), false);
  const installRoot = await resolveLocalN8nSidecarInstallRoot({ homeDirectory, env: {} });
  const compose = await readFile(join(installRoot, "docker-compose.yml"), "utf8");
  assert.equal(compose.includes("10531:10531"), false);
  assert.equal(compose.includes("fake-local-refresh"), false);
  assert.equal(compose, createLocalN8nSidecarComposeFile({ installId,
    networkName: plan.networkName, registrationId, tokenSha256: createHash("sha256").update(result.clientCredential).digest("hex") }));
});

for (const fault of ["image", "file", "ACL", "checkpoint"]) {
  test(`local n8n accept ${fault} failure leaves the source owned and ready to resume`, async t => {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const contextHost = "npipe:////./pipe/dockerDesktopLinuxEngine";
    const runner = fakeDocker(destinationRoot, { contextHost });
    const dependencies = { ...deps(homeDirectory, runner), ...failLocalAcceptPreparation(runner, fault) };
    await assert.rejects(() => installLocalN8nSidecar({
      plan: { ...plan, dockerHost: contextHost }, registration, backgroundConsent: consent, confirmed: true,
    }, dependencies), error => !error.remoteOutcomeUnknown && (fault !== "image" || error.code === "local_image_missing"));
    assert.equal((await readRegistration(registration)).handoff.state, "owned");
    assert.equal(runner.calls.some(({ args }) => args.at(-1) === "accept"), false);
    assert.equal((await getLocalN8nSidecarStatus(dependencies)).staging.stage, "prepared");
    if (fault === "image") {
      runner.setImageMissing(false);
      const retry = { ...deps(homeDirectory, runner), platform: "win32" };
      const resume = await reviewLocalN8nSiwcResume({ registration }, retry);
      const installed = await installLocalN8nSidecar({
        plan: resume.plan, registration, resume, backgroundConsent: consent, confirmed: true,
      }, retry);
      assert.equal(installed.account.ownerRuntimeId, installId);
      assert.equal(runner.calls.filter(({ args }) => args.at(-1) === "accept").length, 1);
    }
  });
}

test("ambiguous Docker acceptance leaves source frozen without credential rollback", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { rejectAccept: true });
  await assert.rejects(() => installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
  }, deps(homeDirectory, runner)), { remoteOutcomeUnknown: true });
  assert.equal(runner.calls.filter(({ args }) => args.at(-1) === "accept").length, 1);
  assert.equal((await readRegistration(registration)).handoff.exported, true);
  const [source] = await listRegistrations({ storageRoot: registration.storageRoot });
  assert.equal(source.ownership, "handoff-pending");
  await assert.rejects(() => getAccessToken(registration, { runtimeId: "wizard" }));
  assert.equal(runner.calls.some(call => call.args.includes("up") && call.args.includes("openai-oauth")), false);
});

test("wrong selected account or Docker network fails before protected transfer", async t => {
  const { homeDirectory, registration, destinationRoot, plan, authBinding } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { networkDrift: true });
  await assert.rejects(() => installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
  }, deps(homeDirectory, runner)), /network|identity/i);
  assert.equal(runner.calls.some(call => call.args.includes("/app/services/siwc-handoff.mjs") && call.args.at(-1) === "accept"), false);
  const wrong = { ...plan, authBinding: { ...authBinding, clientId: "oaiapp_other" } };
  await assert.rejects(() => installLocalN8nSidecar({
    plan: wrong, registration, backgroundConsent: consent, confirmed: true,
  }, deps(homeDirectory, fakeDocker(destinationRoot))));
});

test("stopped owner inspection and disable require separate confirmations", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
  const status = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
  await assert.rejects(() => manageLocalN8nSiwcInstallation({
    registrationId, action: "disable-plan", expectedGeneration: status.snapshot.auth.account.generation,
    confirmed: false,
  }, deps(homeDirectory, runner)));
  const result = await manageLocalN8nSiwcInstallation({
    registrationId, action: "disable-plan", expectedGeneration: status.snapshot.auth.account.generation,
    confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(result.runtimeStopped, true);
  assert.equal(result.account.planEnabled, false);
  const stopped = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
  assert.equal(stopped.state, "stopped");
  assert.equal(stopped.snapshot.auth.configured, false);
  await assert.rejects(() => inspectStoppedLocalN8nSiwcInstallation({
    registrationId, confirmed: false,
  }, deps(homeDirectory, runner)));
  const inspected = await inspectStoppedLocalN8nSiwcInstallation({
    registrationId, confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(inspected.account.generation, result.account.generation);
  await assert.rejects(() => manageLocalN8nSiwcInstallation({
    registrationId, action: "enable-plan",
    expectedGeneration: inspected.account.generation, confirmed: true,
  }, deps(homeDirectory, runner)), /consent/i);
  const enabled = await manageLocalN8nSiwcInstallation({
    registrationId, action: "enable-plan",
    expectedGeneration: inspected.account.generation,
    backgroundConsent: true, confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(enabled.account.planEnabled, true);
  assert.equal(enabled.runtimeStopped, false);
  assert.equal((await getLocalN8nSidecarStatus(deps(homeDirectory, runner))).snapshot.auth.configured, true);
});

test("local usage reads only the running owned sidecar's counts, with its read-only command", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  assert.equal(await getLocalN8nSidecarUsage(deps(homeDirectory, runner)), undefined, "nothing is installed");
  await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
  runner.recreateN8n();
  const reads = [];
  // The fake container runs the real usage command against its own SIWC storage.
  const container = async spec => {
    if (!spec.args.includes("/app/services/model-discovery.mjs")) return runner(spec);
    reads.push(spec);
    const output = { text: "", write(chunk) { this.text += chunk; } };
    const code = await runModelDiscoveryCli({ command: spec.args.at(-1), output,
      env: { N8N_OPENAI_OAUTH_HOME: destinationRoot, RELMIO_REGISTRATION_ID: registrationId, RELMIO_RUNTIME_ID: installId } });
    return { code, stdout: output.text, stderr: "" };
  };
  assert.equal(await getLocalN8nSidecarUsage(deps(homeDirectory, container)), null, "nothing is recorded yet");
  assert.deepEqual(reads.at(-1).args, ["compose", "--project-name", projectName, "--file", "docker-compose.yml",
    "exec", "-T", "openai-oauth", "node", "/app/services/model-discovery.mjs", "usage"]);

  await t.test("the counts the running sidecar wrote come back as its usage command prints them", {
    skip: process.platform === "win32" && "the request count store exists only in the Linux sidecar container; NTFS has no POSIX modes",
  }, async () => {
    const discovery = createModelDiscovery({ storageRoot: destinationRoot, registrationId, pinnedClientVersion: CODEX_CLI_VERSION,
      getLease: async () => ({ accessToken: "fake-unused-access-token" }) });
    discovery.recordActivity({ model: "selected-model", accepted: true, outcome: "completed",
      usage: { input_tokens: 3, output_tokens: 4 } });
    await discovery.close();
    const record = await getLocalN8nSidecarUsage(deps(homeDirectory, container));
    assert.equal(record.registrationId, registrationId);
    assert.deepEqual(Object.values(record.days).map(day => day["selected-model"].total), [7]);
  });
  // A record as a running sidecar prints it; the read checks only that it belongs to this registration.
  const record = { schemaVersion: 1, registrationId, startedAt: "2026-10-07T12:00:00.000Z", updatedAt: "2026-10-07T12:00:00.000Z",
    days: { "2026-10-07": { "selected-model": { requests: 1, completed: 1, failed: 0, incomplete: 0, input: 3, cached: 0, output: 4,
      reasoning: 0, total: 7 } } }, lastUsageEvent: null };
  const printing = async spec => spec.args.includes("/app/services/model-discovery.mjs")
    ? { code: 0, stdout: JSON.stringify(record), stderr: "" } : runner(spec);
  assert.deepEqual(await getLocalN8nSidecarUsage(deps(homeDirectory, printing)), record, "the running owner's record is returned as printed");
  for (const [result, expected] of [
    [{ code: 1, stdout: JSON.stringify({ error: "invalid_command", message: "Unknown command." }), stderr: "" }, null],
    [{ code: 1, stdout: "", stderr: "Error: Cannot find module '/app/services/model-discovery.mjs'\n" }, null],
    [{ code: 1, stdout: "", stderr: "Error response from daemon: container is not running\n" }, undefined],
  ]) {
    const older = async spec => spec.args.includes("/app/services/model-discovery.mjs") ? result : runner(spec);
    assert.equal(await getLocalN8nSidecarUsage(deps(homeDirectory, older)), expected, JSON.stringify(result));
  }

  // A project volume this install does not own blocks the read, as it blocks status.
  const unread = reads.length;
  const foreign = async spec => spec.args[0] === "volume" && spec.args.includes("{{json .Labels}}")
    ? { code: 0, stdout: JSON.stringify({ "com.docker.compose.project": projectName }), stderr: "" }
    : container(spec);
  assert.equal(await getLocalN8nSidecarUsage(deps(homeDirectory, foreign)), undefined);
  assert.equal(reads.length, unread);

  const status = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
  await manageLocalN8nSiwcInstallation({ registrationId, action: "disable-plan",
    expectedGeneration: status.snapshot.auth.account.generation, confirmed: true }, deps(homeDirectory, runner));
  const before = reads.length;
  assert.equal(await getLocalN8nSidecarUsage(deps(homeDirectory, container)), undefined, "a stopped sidecar is not read");
  assert.equal(reads.length, before);
});

const IMAGES_CLI = "/app/services/codex-images.mjs";
const cliLine = (value, code = 0) => ({ code, stdout: `${JSON.stringify(value)}\n`, stderr: "" });

// The fake container answers the image CLI itself and logs it in the shared call order.
function withImagesCli(runner, respond, calls = runner.calls) {
  return async spec => {
    if (!spec.args.includes(IMAGES_CLI)) return runner(spec);
    calls.push(spec);
    return respond(spec);
  };
}

test("local image sign-in runs one fixed CLI command in the owned running sidecar, under the operation lock", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
  const installRoot = await resolveLocalN8nSidecarInstallRoot({ homeDirectory, env: {} });
  runner.recreateN8n();
  const lockPath = join(dirname(dirname(dirname(installRoot))), ".relmio-local-n8n-openai-oauth.lock");
  const lockHeld = [];
  let respond = () => cliLine({ state: "off" });
  const images = withImagesCli(runner, async spec => {
    lockHeld.push(await lstat(lockPath).then(() => true, () => false));
    return respond(spec);
  });
  const imageCalls = () => runner.calls.filter(call => call.args.includes(IMAGES_CLI));
  const status = () => getLocalN8nCodexImagesStatus({ registrationId }, deps(homeDirectory, images));
  const attemptId = "6624d8e2-774b-4714-ada4-f3ce9a152730";
  const change = input => changeLocalN8nCodexImages({ registrationId, expectedContainerId: SIDECAR_ID, attemptId, ...input },
    deps(homeDirectory, images));

  assert.deepEqual(await status(), { state: "off", containerId: SIDECAR_ID });
  assert.equal(JSON.parse(imageCalls().at(-1).input).registrationId, registrationId);
  assert.deepEqual(imageCalls().at(-1).args, ["compose", "--project-name", projectName, "--file", "docker-compose.yml",
    "exec", "-T", "openai-oauth", "node", IMAGES_CLI, "v2", "status"]);
  assert.deepEqual(lockHeld, [true], "the CLI runs while the local sidecar operation lock is held");
  await assert.rejects(() => lstat(lockPath), "the lock is released afterwards");

  respond = () => cliLine({ error: "invalid_command" }, 1);
  assert.equal((await status()).state, "unavailable");
  const pending = { attemptId, userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/codex/device",
    expiresAt: "2026-10-07T12:15:00.000Z" };
  respond = () => cliLine({ state: "pending", pending, accessToken: "must-not-leak", deviceAuthId: "must-not-leak" });
  const started = await change({ action: "login-start", confirmed: true });
  assert.deepEqual(started, { state: "pending", pending, containerId: SIDECAR_ID });
  assert.equal(JSON.parse(imageCalls().at(-1).input).registrationId, registrationId);
  for (const action of ["login-poll", "login-cancel", "sign-out"]) {
    await change({ action, confirmed: true });
    assert.deepEqual(imageCalls().at(-1).args.slice(5), ["exec", "-T", "openai-oauth", "node", IMAGES_CLI, "v2", action]);
    assert.equal(JSON.parse(imageCalls().at(-1).input).registrationId, registrationId);
    if (action !== "sign-out") assert.equal(JSON.parse(imageCalls().at(-1).input).attemptId, attemptId);
  }

  const before = imageCalls().length;
  for (const [input, pattern] of [
    [{ action: "login-start", confirmed: false }, /Confirm/u],
    [{ action: "login-cancel", confirmed: false }, /Confirm/u],
    [{ action: "login-cancel", confirmed: true, attemptId: undefined }, /invalid/u],
    [{ action: "sign-out" }, /Confirm/u],
    [{ action: "status", confirmed: true }, /invalid/u],
    [{ action: "sign-out; docker rm -f n8n", confirmed: true }, /invalid/u],
    [{ action: "login-poll", expectedContainerId: "not-a-container" }, /invalid/u],
    [{ action: "login-poll", expectedContainerId: "e".repeat(64) }, /changed/u],
  ]) await assert.rejects(() => change(input), pattern, JSON.stringify(input));
  await assert.rejects(() => getLocalN8nCodexImagesStatus({ registrationId: "registration_other" },
    deps(homeDirectory, images)));

  // A sidecar container or project volume this install does not own blocks every image command.
  const foreignContainer = async spec => {
    const result = await images(spec);
    if (spec.args[0] !== "container" || spec.args.at(-1) !== SIDECAR_ID) return result;
    const inspected = JSON.parse(result.stdout);
    inspected.Config.Labels["io.relmio.install"] = "e".repeat(32);
    return { ...result, stdout: JSON.stringify(inspected) };
  };
  const foreignVolume = async spec => spec.args[0] === "volume" && spec.args.includes("{{json .Labels}}")
    ? cliLine({ "com.docker.compose.project": projectName }) : images(spec);
  for (const foreign of [foreignContainer, foreignVolume]) {
    await assert.rejects(() => getLocalN8nCodexImagesStatus({ registrationId }, deps(homeDirectory, foreign)));
  }
  await assert.rejects(() => changeLocalN8nCodexImages({ registrationId, action: "login-poll", attemptId,
    expectedContainerId: SIDECAR_ID }, deps(homeDirectory, foreignContainer)));
  assert.equal(imageCalls().length, before, "nothing rejected reaches the container");

  // Results pass the shared validator: unknown states fail, CLI text stays inside, and a sidecar
  // without the image module reads as unavailable only for status.
  respond = () => cliLine({ state: "on" });
  await assert.rejects(status, /invalid attestation/u);
  respond = () => cliLine({ error: "images_device_login_disabled", message: "must-not-leak" }, 1);
  await assert.rejects(() => change({ action: "login-start", confirmed: true }),
    error => error.code === "images_device_login_disabled" && !error.message.includes("must-not-leak"));
  respond = () => ({ code: 1, stdout: "", stderr: `Error: Cannot find module '${IMAGES_CLI}'\n` });
  assert.deepEqual(await status(), { state: "unavailable", containerId: SIDECAR_ID });
  await assert.rejects(() => change({ action: "login-poll" }), /failed/u);

  const current = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
  await manageLocalN8nSiwcInstallation({ registrationId, action: "disable-plan",
    expectedGeneration: current.snapshot.auth.account.generation, confirmed: true }, deps(homeDirectory, runner));
  const stoppedCalls = imageCalls().length;
  await assert.rejects(status, /not running/u);
  assert.equal(imageCalls().length, stoppedCalls, "a stopped sidecar is not started for an image command");
});

for (const [outcome, cli, expected] of [
  ["confirmed", () => cliLine({ state: "off", revocation: "confirmed" }), "confirmed"],
  ["failed", () => ({ code: 1, stdout: "", stderr: "Error: Cannot find module\n" }), "unknown"],
]) {
  test(`local SIWC sign-out signs out of images in the running sidecar first (${outcome})`, async t => {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const runner = fakeDocker(destinationRoot);
    await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
    const current = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
    const start = runner.calls.length;
    const container = withImagesCli(runner, ({ input }) => {
      assert.equal(JSON.parse(input).registrationId, registrationId);
      assert.equal(runner.isRunning(), true, "the image sign-out runs before the sidecar stops");
      return cli();
    });
    const result = await manageLocalN8nSiwcInstallation({ registrationId, action: "sign-out",
      expectedGeneration: current.snapshot.auth.account.generation, confirmed: true }, deps(homeDirectory, container));
    const calls = runner.calls.slice(start).map(call => call.args.join(" "));
    const images = calls.findIndex(call => call.endsWith(`exec -T openai-oauth node ${IMAGES_CLI} sign-out`));
    const stop = calls.findIndex(call => call.includes("stop --timeout 30 openai-oauth"));
    const signOut = calls.findIndex(call => call.endsWith("/app/services/siwc-handoff.mjs sign-out"));
    assert.ok(images >= 0 && images < stop && stop < signOut, calls.join("\n"));
    assert.equal(result.imagesRevocation, expected);
    assert.equal(result.revocation, "confirmed", "an image sign-out outcome never blocks the account sign-out");
    assert.equal(result.account.session, "signed-out");
  });
}

test("removing the local sidecar signs out of images before deleting its volume, and keeps it when that fails", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
  const current = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
  await manageLocalN8nSiwcInstallation({ registrationId, action: "sign-out",
    expectedGeneration: current.snapshot.auth.account.generation, confirmed: true }, deps(homeDirectory, runner));
  const start = runner.calls.length;
  let down = false;
  const removing = withImagesCli(async spec => {
    const joined = spec.args.join(" ");
    if (joined.includes("down --volumes")) { runner.calls.push(spec); down = true; return cliLine(""); }
    if (down && (joined.includes("ps -q openai-oauth") || (["container", "volume"].includes(spec.args[0]) && spec.args[1] === "ls"))) {
      return { code: 0, stdout: "", stderr: "" };
    }
    return runner(spec);
  }, ({ input }) => {
    assert.equal(JSON.parse(input).registrationId, registrationId);
    assert.equal(down, false, "the image sign-out runs before the volume is deleted");
    return imagesResult;
  }, runner.calls);
  let imagesResult = cliLine({ error: "images_unavailable", message: "Codex image sign-in is busy." }, 1);
  await assert.rejects(() => removeLocalN8nSidecar({ confirmed: true }, deps(homeDirectory, removing)), /kept/u);
  assert.equal(down, false, "a failed image sign-out keeps the volume for a retry");
  imagesResult = cliLine({ state: "off", revocation: "unconfirmed" });
  const result = await removeLocalN8nSidecar({ confirmed: true }, deps(homeDirectory, removing));
  assert.deepEqual(result, { removed: true, target: "n8n-openai-oauth", imagesRevocation: "unconfirmed" });
  const calls = runner.calls.slice(start).map(call => call.args.join(" "));
  const images = calls.findIndex(call => call.endsWith(
    `run --rm --no-deps -T --env RELMIO_REGISTRATION_ID=${registrationId} --entrypoint node openai-oauth ${IMAGES_CLI} sign-out`));
  assert.ok(images >= 0 && images < calls.findIndex(call => call.includes("down --volumes")), calls.join("\n"));
});

test("Windows sidecar asset ACL drift blocks status before inspecting the runtime", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const contextHost = "npipe:////./pipe/dockerDesktopLinuxEngine";
  const runner = fakeDocker(destinationRoot, { contextHost });
  const selectedPlan = { ...plan, dockerHost: contextHost };
  await installLocalN8nSidecar({
    plan: selectedPlan, registration, backgroundConsent: consent, confirmed: true,
  }, withTestLocalSecurity({
    ...deps(homeDirectory, runner), platform: "win32", lockDownPath: async () => {},
  }));
  const before = runner.calls.length;
  const status = await getLocalN8nSidecarStatus(withTestLocalSecurity({
    ...deps(homeDirectory, runner),
    platform: "win32",
    lockDownPath: async (path, options) => {
      if (path.endsWith("siwc-session.mjs") && options.verifyOnly) {
        throw new Error("Inherited ACL entry grants another user access");
      }
    },
  }));
  assert.equal(status.state, "unavailable");
  assert.equal(runner.calls.slice(before).some(call =>
    call.args.includes("exec") || call.args.includes("run") || call.args.includes("up")), false);
});

for (const module of ["codex-images.mjs", "model-discovery.mjs"]) {
  test(`Windows sidecar status verifies ${module} when present and accepts installs made before it`, async t => {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const contextHost = "npipe:////./pipe/dockerDesktopLinuxEngine";
    const runner = fakeDocker(destinationRoot, { contextHost });
    const permitted = () => withTestLocalSecurity({
      ...deps(homeDirectory, runner), platform: "win32", lockDownPath: async () => {},
    });
    await installLocalN8nSidecar({
      plan: { ...plan, dockerHost: contextHost }, registration, backgroundConsent: consent, confirmed: true,
    }, permitted());
    const baseline = await getLocalN8nSidecarStatus(permitted());
    assert.notEqual(baseline.state, "unavailable");
    let optionalModule;
    const restricted = () => withTestLocalSecurity({
      ...deps(homeDirectory, runner),
      platform: "win32",
      lockDownPath: async (path, options) => {
        if (path.endsWith(module) && options.verifyOnly) {
          optionalModule = path;
          throw new Error("Inherited ACL entry grants another user access");
        }
      },
    });
    assert.equal((await getLocalN8nSidecarStatus(restricted())).state, "unavailable");
    await rm(optionalModule);
    assert.equal((await getLocalN8nSidecarStatus(restricted())).state, baseline.state);
  });
}

test("legacy local n8n marker is shown as migration-required without importing its credential", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  await installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
  }, deps(homeDirectory, runner));
  const installRoot = await resolveLocalN8nSidecarInstallRoot({ homeDirectory, env: {} });
  const markerPath = join(installRoot, ".managed-by-relmio.json");
  const marker = JSON.parse(await readFile(markerPath, "utf8"));
  marker.schemaVersion = 1;
  await writeFile(markerPath, `${JSON.stringify(marker)}\n`, { mode: 0o600 });
  runner.setVolumeName("oauth-auth");
  const before = runner.calls.length;
  const status = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
  assert.equal(status.state, "legacy");
  assert.equal(status.snapshot.migrationRequired, true);
  assert.equal(status.snapshot.auth.configured, false);
  assert.equal(Object.hasOwn(status.snapshot.auth, "account"), false);
  assert.equal(runner.calls.slice(before).some(call => call.args.includes("/app/services/siwc-handoff.mjs")), false);
});

test("confirmed installed-owner sign-out revokes at the destination and clears only its tokens", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  await installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
  }, deps(homeDirectory, runner));
  const current = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
  const result = await manageLocalN8nSiwcInstallation({
    registrationId, action: "sign-out",
    expectedGeneration: current.snapshot.auth.account.generation,
    confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(result.revocation, "confirmed");
  assert.equal(result.account.session, "signed-out");
  assert.equal(result.runtimeStopped, true);
  await assert.rejects(() => getAccessToken({
    storageRoot: destinationRoot, registrationId,
  }, { runtimeId: installId }));
  const transferred = (await listRegistrations({ storageRoot: registration.storageRoot }))[0];
  assert.equal(transferred.ownership, "transferred");
});

// The bridge Compose file has no release-specific line, so every listed release wrote these exact bytes.
async function bridgeFromRelease(t, release) {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
  const installRoot = await resolveLocalN8nSidecarInstallRoot({ homeDirectory, env: {} });
  await writeFile(join(installRoot, "docker-compose.yml"), releaseFiles(release)["n8n-openai-oauth"]["docker-compose.yml"]);
  let down = false;
  const removing = withImagesCli(async spec => {
    const joined = spec.args.join(" ");
    if (joined.includes("down --volumes")) { runner.calls.push(spec); down = true; return cliLine(""); }
    if (down && (joined.includes("ps -q openai-oauth") || (["container", "volume"].includes(spec.args[0]) && spec.args[1] === "ls"))) {
      return { code: 0, stdout: "", stderr: "" };
    }
    return runner(spec);
  }, () => cliLine({ state: "off", revocation: "unconfirmed" }), runner.calls);
  const removalNetworks = {};
  const duringRemoval = async spec => {
    if (spec.args.includes("run")) {
      const model = JSON.parse(await readFile(spec.args[spec.args.indexOf("--file") + 1], "utf8"));
      const service = model.services["openai-oauth"];
      assert.equal(service.ports, undefined);
      assert.equal(service.image, `sha256:${"7".repeat(64)}`);
      assert.equal(service.build, undefined);
      assert.equal(service.pull_policy, "never");
      if (service.network_mode) {
        assert.equal(service.networks, undefined);
        assert.equal(model.networks, undefined);
      }
      removalNetworks[spec.args.at(-1)] = service.network_mode ?? model.networks["n8n-shared"].name;
    }
    return removing(spec);
  };
  return {
    installRoot, runner, homeDirectory, registration, removalNetworks,
    reviewReplacement: () => reviewLocalN8nSiwcReplacement({ plan }, deps(homeDirectory, runner)),
    status: () => getLocalN8nSidecarStatus(deps(homeDirectory, runner)),
    manage: (action, expectedGeneration) => manageLocalN8nSiwcInstallation({
      registrationId, action, expectedGeneration, confirmed: true, backgroundConsent: true,
    }, deps(homeDirectory, runner)),
    inspectStopped: () => inspectStoppedLocalN8nSiwcInstallation({ registrationId, confirmed: true }, deps(homeDirectory, runner)),
    remove: () => removeLocalN8nSidecar({ confirmed: true }, deps(homeDirectory, duringRemoval)),
  };
}

test("ChatGPT stays manageable after Compose recreates n8n", async t => {
  const { runner, status, manage, inspectStopped, reviewReplacement, remove } = await bridgeFromRelease(t, "0.22.2");
  const before = await status();
  runner.recreateN8n();
  const current = await status();
  assert.deepEqual(current.snapshot, before.snapshot);
  assert.equal(current.state, "healthy");
  await assert.rejects(reviewReplacement);
  const paused = await manage("disable-plan", current.snapshot.auth.account.generation);
  assert.equal((await inspectStopped()).account.planEnabled, false);
  const resumed = await manage("enable-plan", paused.account.generation);
  assert.equal(resumed.account.planEnabled, true);
  assert.equal((await manage("sign-out", resumed.account.generation)).account.session, "signed-out");
  assert.equal((await remove()).removed, true);
});

test("ChatGPT can sign out and remove a paused bridge while n8n is stopped", async t => {
  const { runner, status, manage, inspectStopped, remove } = await bridgeFromRelease(t, "0.25.1");
  runner.setN8nStopped();
  const current = await status();
  assert.equal(current.state, "healthy");
  await manage("disable-plan", current.snapshot.auth.account.generation);
  assert.equal((await status()).state, "stopped");
  const { account } = await inspectStopped();
  assert.equal((await manage("sign-out", account.generation)).account.session, "signed-out");
  assert.equal((await remove()).removed, true);
});

for (const fault of ["changeNetwork", "loseNetwork", "claimAlias"]) {
  test(`ChatGPT keeps signed-out removal without joining a replacement network: ${fault}`, async t => {
    const { runner, status, manage, remove, removalNetworks } = await bridgeFromRelease(t, "0.25.1");
    await manage("sign-out", (await status()).snapshot.auth.account.generation);
    runner[fault]();
    const current = await status();
    assert.equal(current.state, "partial");
    assert.equal(current.snapshot.canRemove, true);
    assert.equal((await remove()).removed, true);
    assert.deepEqual(removalNetworks, {
      account: "none", "sign-out": fault === "claimAlias" ? "relmio-test-assistant-shared" : "bridge",
    });
  });
}

test("ChatGPT keeps the signed-out volume when Docker cannot confirm the revocation network", async t => {
  const { runner, status, manage, remove, removalNetworks } = await bridgeFromRelease(t, "0.25.1");
  await manage("sign-out", (await status()).snapshot.auth.account.generation);
  runner.setMaintenanceFault("network-error");
  await assert.rejects(remove);
  assert.deepEqual(removalNetworks, { account: "none" });
  assert.equal(runner.calls.some(({ args }) => args.includes("down")), false);
  runner.setMaintenanceFault(null);
  assert.equal((await remove()).removed, true);
  assert.equal(removalNetworks["sign-out"], "relmio-test-assistant-shared");
});

for (const fault of ["changeNetwork", "claimAlias"]) {
  test(`ChatGPT refuses plan and image actions but still checks sign-out before removal: ${fault}`, async t => {
    const { runner, homeDirectory, status, manage, remove, removalNetworks } = await bridgeFromRelease(t, "0.25.1");
    const { generation } = (await status()).snapshot.auth.account;
    runner[fault]();
    assert.equal((await status()).state, "partial");
    await assert.rejects(() => manage("sign-out", generation));
    await assert.rejects(() => manage("enable-plan", generation));
    assert.equal(runner.isRunning(), true);
    const before = runner.calls.length;
    assert.equal(await getLocalN8nSidecarUsage(deps(homeDirectory, runner)), undefined);
    await assert.rejects(() => getLocalN8nCodexImagesStatus({ registrationId }, deps(homeDirectory, runner)));
    assert.equal(runner.calls.slice(before).some(({ args }) => args.includes("exec") || args.includes("run")), false);
    await assert.rejects(remove);
    assert.deepEqual(removalNetworks, { account: "none" });
    assert.equal(runner.isRunning(), true);
  });
}

test("sidecar freshness compares the installed ws version against the security floor independently of Node", async t => {
  const { installRoot, runner, status, manage } = await bridgeFromRelease(t, "0.25.1");
  const path = join(installRoot, "package-lock.json");
  const lock = JSON.parse(await readFile(path, "utf8"));
  for (const version of ["8.23.4", "8.23.10", "8.24.0", "9.0.0", "invalid", null]) {
    lock.packages["node_modules/ws"].version = version;
    await writeFile(path, JSON.stringify(lock));
    assert.equal((await status()).snapshot.securityRebuild, undefined, version);
  }
  for (const version of ["7.99.0", "8.9.0", "8.22.0", "8.23.1", "8.23.2", "8.23.3"]) {
    lock.packages["node_modules/ws"].version = version;
    await writeFile(path, JSON.stringify(lock));
    assert.deepEqual((await status()).snapshot.securityRebuild, ["codex-ws"], version);
  }
  const paused = await manage("disable-plan", (await status()).snapshot.auth.account.generation);
  const before = runner.calls.length;
  await assert.rejects(() => manage("enable-plan", paused.account.generation), { code: "local_security_rebuild_required" });
  assert.equal(runner.calls.length, before);
});

test("sidecar freshness warns about old Node and ws and refuses resume before Docker changes", async t => {
  const { installRoot, runner, status, manage, remove } = await bridgeFromRelease(t, "0.22.2");
  const current = await status();
  assert.equal(current.snapshot.securityRebuild, undefined);
  const dockerfile = await readFile(join(installRoot, "Dockerfile"), "utf8");
  const lock = JSON.parse(await readFile(join(installRoot, "package-lock.json"), "utf8"));
  await writeFile(join(installRoot, "Dockerfile"), dockerfile.replace(/^FROM .+$/mu, "FROM node:24-bookworm-slim"));
  lock.packages["node_modules/ws"].version = "8.22.0";
  await writeFile(join(installRoot, "package-lock.json"), JSON.stringify(lock));
  const old = await status();
  assert.equal(old.state, "healthy");
  assert.deepEqual(old.snapshot.securityRebuild, ["node-base", "codex-ws"]);
  const paused = await manage("disable-plan", old.snapshot.auth.account.generation);
  const before = runner.calls.length;
  await assert.rejects(() => manage("enable-plan", paused.account.generation), { code: "local_security_rebuild_required" });
  assert.equal(runner.calls.length, before);
  assert.equal((await manage("sign-out", paused.account.generation)).account.session, "signed-out");
  assert.equal((await remove()).removed, true);
});

const SESSION_MODULE = new URL("../src/services/siwc-session.mjs", import.meta.url).href;
const renewedTokens = {
  access_token: "fake-renewed-access", refresh_token: "fake-renewed-refresh", token_type: "Bearer", expires_in: 3600,
  scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct",
};

// The fake container runs the real renewal program against its own SIWC storage.
async function runRenewal(spec, storageRoot) {
  const child = spawn(process.execPath, ["--input-type=module", "-e",
    spec.args.at(-1).replace("/app/services/siwc-session.mjs", SESSION_MODULE)], {
    env: { ...process.env, N8N_OPENAI_OAUTH_HOME: storageRoot, RELMIO_RUNTIME_ID: installId, RELMIO_REGISTRATION_ID: registrationId },
  });
  child.stdin.end(spec.input);
  const [stdout, stderr, code] = await Promise.all([
    Array.fromAsync(child.stdout), Array.fromAsync(child.stderr), new Promise(done => child.once("close", done))]);
  return { code, stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString() };
}

async function installedBridge(t) {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
  const installRoot = await resolveLocalN8nSidecarInstallRoot({ homeDirectory, env: {} });
  const renewals = [];
  const docker = async spec => {
    if (!spec.args.includes("--input-type=module")) return runner(spec);
    runner.calls.push(spec);
    renewals.push(spec);
    return runRenewal(spec, destinationRoot);
  };
  const call = (operation, request, extra = {}) => operation({ registrationId, ...request }, { ...deps(homeDirectory, docker), ...extra });
  const manage = async action => call(manageLocalN8nSiwcInstallation, { action, confirmed: true,
    expectedGeneration: (await readRegistration({ storageRoot: destinationRoot, registrationId })).generation });
  return {
    homeDirectory, destinationRoot, installRoot, runner, docker, renewals,
    status: () => getLocalN8nSidecarStatus(deps(homeDirectory, docker)),
    record: () => readRegistration({ storageRoot: destinationRoot, registrationId }),
    manage,
    pause: () => manage("disable-plan"),
    read: request => call(readLocalN8nSiwcConnection, request),
    renew: (request, extra) => call(renewLocalN8nSiwcSignIn, { confirmed: true, tokens: renewedTokens, ...request }, extra),
    update: (request, extra) => call(updateLocalN8nSiwcRuntime, { confirmed: true, ...request }, extra),
  };
}
const dockerChanges = calls => calls.map(({ args }) => args[0] === "compose" ? args.slice(5) : args)
  .filter(args => ["stop", "rm", "up", "build", "down"].includes(args[0]) || args[0] === "image" && ["tag", "rm"].includes(args[1]))
  .map(args => args.join(" "));

test("a running sidecar takes over a repeated sign-in without a restart, a new app or a new key", async t => {
  const { installRoot, runner, record, renewals, read, renew } = await installedBridge(t);
  const before = await record();
  const files = await readFile(join(installRoot, "docker-compose.yml"), "utf8");
  const from = runner.calls.length;
  const connection = await read();
  assert.deepEqual(connection, { registrationId, clientId: "oaiapp_local_n8n", issuer: before.identity.issuer,
    subject: before.identity.subject, hostId: before.owner.hostId, generation: before.generation });
  const { account } = await renew({ connection, identity: before.identity });
  const after = await record();
  assert.equal(account.generation, after.generation);
  assert.equal(after.session.refreshToken, renewedTokens.refresh_token);
  assert.deepEqual([after.clientId, after.owner, after.planEnabled], [before.clientId, before.owner, true]);
  assert.deepEqual(renewals.map(({ args }) => args.slice(5, 9)), Array(2).fill(["exec", "-T", "openai-oauth", "node"]));
  assert.deepEqual(dockerChanges(runner.calls.slice(from)), []);
  assert.equal(await readFile(join(installRoot, "docker-compose.yml"), "utf8"), files);
  assert.equal(JSON.stringify(runner.calls.slice(from).map(({ args }) => args)).includes("fake-renewed"), false);
});

test("a stopped sidecar takes over a repeated sign-in and is started afterwards", async t => {
  const { runner, record, status, pause, renewals, read, renew } = await installedBridge(t);
  await pause();
  const connection = await read();
  assert.equal(runner.isRunning(), false, "reading does not start it");
  const from = runner.calls.length;
  const { account } = await renew({ connection, identity: (await record()).identity });
  assert.equal(account.planEnabled, true);
  assert.equal(renewals.every(({ args }) => args.includes("run")), true);
  const calls = runner.calls.slice(from).map(({ args }) => args);
  assert.ok(calls.findIndex(args => args.includes("--input-type=module")) < calls.findIndex(args => args.includes("up")));
  assert.deepEqual(dockerChanges(runner.calls.slice(from)),
    ["up -d --wait --wait-timeout 90 --no-build --pull never --no-deps openai-oauth"]);
  assert.equal((await status()).snapshot.auth.configured, true);
});

test("a sign-in renewal is refused for another account, an unconfirmed request or an outdated stopped sidecar", async t => {
  const { installRoot, runner, record, pause, read, renew } = await installedBridge(t);
  const { identity } = await record();
  const connection = await read();
  let from = runner.calls.length;
  await assert.rejects(() => read({ registrationId: "registration_other" }), /not installed/u);
  await assert.rejects(() => renew({ identity, connection: { ...connection, registrationId: "registration_other" } }), /not installed/u);
  await assert.rejects(() => renew({ connection, identity: { ...identity, subject: "someone-else" } }), /different account/u);
  await assert.rejects(() => renew({ connection, identity, confirmed: false }), /Confirm/u);
  assert.equal(runner.calls.length, from, "nothing reached Docker");

  // A changed generation is refused by the sidecar, and its answer never repeats what was sent.
  const stale = { ...connection, generation: randomUUID() };
  await assert.rejects(() => renew({ connection: stale, identity }), error => !/fake-renewed/u.test(`${error.stack}${error.cause}`));
  assert.equal((await record()).session.refreshToken, "fake-local-refresh");

  await pause();
  const dockerfile = join(installRoot, "Dockerfile");
  await writeFile(dockerfile, (await readFile(dockerfile, "utf8")).replace(/^FROM .+$/mu, "FROM node:24-bookworm-slim"));
  from = runner.calls.length;
  await assert.rejects(read, { code: "local_security_rebuild_required", message: /Update this connection/u });
  assert.equal(runner.calls.slice(from).some(({ args }) => args.includes("run") || args.includes("up")), false);
});

const JOURNAL = ".runtime-update.json";
async function runtimeFiles(root) {
  const files = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) files[join(entry.parentPath, entry.name).slice(root.length + 1)] = await readFile(join(entry.parentPath, entry.name), "utf8");
  }
  return files;
}

// What an earlier release left: one older file, and one that release did not have yet.
async function outdatedBridge(t) {
  const bridge = await installedBridge(t);
  const current = await runtimeFiles(bridge.installRoot);
  await writeFile(join(bridge.installRoot, "services", "siwc-handoff.mjs"), "// an earlier release\n", { mode: 0o600 });
  await rm(join(bridge.installRoot, "services", "model-discovery.mjs"));
  bridge.runner.setBuiltImage(UPDATED_IMAGE_ID);
  return { ...bridge, current, outdated: await runtimeFiles(bridge.installRoot) };
}
const updatedDocker = running => ({ container: UPDATED_IMAGE_ID, running, tags: { [`${projectName}:local`]: UPDATED_IMAGE_ID } });
const previousDocker = running => ({ container: IMAGE_ID, running, tags: { [`${projectName}:local`]: IMAGE_ID } });

test("an outdated sidecar is offered an update and rebuilt in place, running or stopped", async t => {
  for (const running of [true, false]) {
    const { installRoot, runner, status, pause, update, record, current } = await outdatedBridge(t);
    if (!running) await pause();
    assert.equal((await status()).snapshot.runtimeUpdateAvailable, true);
    await assert.rejects(() => update({ confirmed: false }), /Confirm/u);
    await assert.rejects(() => update({ registrationId: "registration_other" }), /not installed/u);
    const before = await record();
    const from = runner.calls.length;
    const result = await update();
    assert.deepEqual([result.runtimeState, result.keyChanged, result.account.generation],
      [running ? "running" : "stopped", false, before.generation]);
    const changes = dockerChanges(runner.calls.slice(from));
    assert.deepEqual(changes, [
      `image tag ${IMAGE_ID} ${projectName}:previous`, "build openai-oauth", "stop --timeout 30 openai-oauth", "rm --force openai-oauth",
      `up ${running ? "-d --wait --wait-timeout 90" : "--no-start"} --no-build --pull never --no-deps openai-oauth`,
      `image rm ${projectName}:previous`,
    ]);
    assert.deepEqual(await runtimeFiles(installRoot), current, "this release's files, the same Compose file and marker, no journal");
    assert.deepEqual(runner.docker(), updatedDocker(running));
    const updated = await status();
    assert.equal(updated.state, running ? "healthy" : "stopped");
    assert.equal(Object.hasOwn(updated.snapshot, "runtimeUpdateAvailable"), false);
    assert.deepEqual(await record(), before, "the update leaves the sign-in alone");

    const again = runner.calls.length;
    assert.equal((await update()).runtimeState, running ? "running" : "stopped");
    assert.deepEqual(dockerChanges(runner.calls.slice(again)), [], "nothing left to update");
  }
});

test("an expired sign-in does not block an update", async t => {
  const { destinationRoot, runner, status, update, record } = await outdatedBridge(t);
  await assert.rejects(() => getAccessToken({ storageRoot: destinationRoot, registrationId },
    { runtimeId: installId, minValidityMs: 3_600_000 }, { fetchImpl: async url => url.endsWith("/oauth/token")
      ? Response.json({ error: "invalid_grant" }, { status: 400 }) : fakeRevocationProvider(url) }));
  assert.equal((await record()).session.reauthorize, true);
  assert.equal((await status()).snapshot.auth.account.session, "reauthorize");
  const { account } = await update();
  assert.equal(account.session, "reauthorize");
  assert.deepEqual(runner.docker(), updatedDocker(true));
});

test("a failed update puts the previous sidecar back, and reports an unknown outcome only when that fails too", async t => {
  for (const running of [true, false]) {
    for (const step of ["build", "up"]) {
      const { installRoot, homeDirectory, runner, status, pause, docker, outdated, update } = await outdatedBridge(t);
      if (!running) await pause();
      const failing = async spec => {
        if (!spec.args.includes(step)) return docker(spec);
        // The new image never starts; the previous one still does.
        if (step === "up" && runner.docker().tags[`${projectName}:local`] === IMAGE_ID) return docker(spec);
        runner.calls.push(spec);
        return { code: 1, stdout: "", stderr: "must-not-leak" };
      };
      const from = runner.calls.length;
      await assert.rejects(() => update({}, deps(homeDirectory, failing)), error =>
        !error.message.includes("must-not-leak") && !error.remoteOutcomeUnknown &&
        (step === "build" ? /could not be built/u : /put the previous version back/u).test(error.message));
      assert.deepEqual(await runtimeFiles(installRoot), outdated, `${step}: the old files are back, and no journal`);
      assert.deepEqual(runner.docker(), previousDocker(running), step);
      if (step === "build") {
        assert.equal(dockerChanges(runner.calls.slice(from)).some(change => /^(?:stop|rm|up)/u.test(change)), false,
          "a failed build leaves the container alone");
      }
      const after = await status();
      assert.equal(after.state, running ? "healthy" : "stopped", step);
      assert.equal(after.snapshot.runtimeUpdateAvailable, true, step);
      await update();
      assert.deepEqual(runner.docker(), updatedDocker(running), `${step}: a later update succeeds`);
    }
  }
  const { homeDirectory, runner, status, docker, update } = await outdatedBridge(t);
  await assert.rejects(() => update({}, deps(homeDirectory, async spec =>
    spec.args.includes("up") ? { code: 1, stdout: "", stderr: "" } : docker(spec))), { remoteOutcomeUnknown: true });
  assert.equal((await status()).snapshot.runtimeUpdateAvailable, true, "it stays on offer");
  await update();
  assert.deepEqual(runner.docker(), updatedDocker(true));
});

test("an update interrupted at any step is offered again, and the next one finishes or undoes it", async t => {
  const steps = {
    "keeping the old image": spec => spec.args.includes("tag"),
    "writing the journal": (_, path) => path?.endsWith(JOURNAL),
    "writing the first file": (_, path) => path?.endsWith("Dockerfile"),
    "writing a later file": (_, path) => path?.endsWith("siwc-session.mjs"),
    building: spec => spec.args.includes("build"),
    stopping: spec => spec.args.includes("stop"),
    removing: spec => spec.args.includes("rm") && spec.args.includes("compose"),
    starting: spec => spec.args.includes("up"),
    checking: spec => spec.args.includes("exec"),
    "removing the journal": (_, path, removed) => removed && path.endsWith(JOURNAL),
  };
  const none = { args: [] };
  await Promise.all(Object.entries(steps).flatMap(([step, stopsAt]) =>
    [["before", "finish"], ["after", "undo"]].map(async ([when, next]) => {
      const { installRoot, homeDirectory, runner, status, docker, outdated, current, update } = await outdatedBridge(t);
      const label = `${when} ${step}`;
      // From here on nothing more reaches Docker or the install folder, as if Relmio was killed.
      let dead = false;
      const killed = async (hit, run) => {
        if (dead) throw new Error("killed");
        if (!hit) return run();
        if (when === "after") await run();
        dead = true;
        throw new Error("killed");
      };
      const inside = path => path.startsWith(installRoot);
      await assert.rejects(() => update({}, { ...deps(homeDirectory, spec => killed(stopsAt(spec), () => docker(spec))),
        fileSystem: { ...fs,
          rename: (from, to) => inside(to) ? killed(stopsAt(none, to), () => fs.rename(from, to)) : fs.rename(from, to),
          rm: (path, options) => inside(path) ? killed(stopsAt(none, path, true), () => fs.rm(path, options)) : fs.rm(path, options),
        } }), label);
      const finished = when === "after" && step === "removing the journal";
      const interrupted = await status();
      assert.equal(interrupted.snapshot.runtimeUpdateAvailable, finished ? undefined : true, label);
      if (when === "before" && step === "starting") {
        assert.equal(runner.docker().container, null, "no container is left at this step");
      }

      if (next === "finish") {
        const result = await update();
        assert.equal(result.runtimeState, "running", label);
      } else if (!finished) {
        await assert.rejects(() => update({}, deps(homeDirectory, async spec =>
          spec.args.includes("build") ? { code: 1, stdout: "", stderr: "" } : docker(spec))), /could not be built/u, label);
        assert.deepEqual(await runtimeFiles(installRoot), outdated, `${label}: the files of the old version`);
        assert.deepEqual(runner.docker(), previousDocker(true), `${label}: its image and container`);
        assert.equal((await status()).state, "healthy", label);
        await update();
      }
      const files = await runtimeFiles(installRoot);
      assert.deepEqual(Object.keys(files), Object.keys(current), `${label}: no journal or temporary file is left`);
      assert.deepEqual(files, current, label);
      assert.equal(runner.docker().container, UPDATED_IMAGE_ID, label);
      const updated = await status();
      assert.deepEqual([updated.state, updated.snapshot.runtimeUpdateAvailable], ["healthy", undefined], label);
    })));
});

test("a power cut during an update leaves no empty file: each one is on disk before it takes its name", async t => {
  const { installRoot, update } = await outdatedBridge(t);
  const flushed = new Set();
  const replaced = [];
  await update({}, { fileSystem: { ...fs,
    writeFile: (path, data, options) => {
      if (options?.flush) flushed.add(path);
      return fs.writeFile(path, data, options);
    },
    rename: (from, to) => {
      if (to.startsWith(installRoot)) replaced.push({ name: to.slice(installRoot.length + 1), flushed: flushed.has(from) });
      return fs.rename(from, to);
    },
  } });
  assert.deepEqual(replaced.filter(file => !file.flushed), []);
  assert.ok(replaced.some(({ name }) => name === JOURNAL) && replaced.length > 1);
});

test("a pause or sign-out during an unfinished update also counts for the update, finished or undone", async t => {
  for (const action of ["disable-plan", "sign-out"]) for (const next of ["finished", "undone"]) {
    const { installRoot, homeDirectory, runner, docker, manage, outdated, update } = await outdatedBridge(t);
    let gone = false;
    await assert.rejects(() => update({}, deps(homeDirectory, async spec => {
      gone ||= spec.args.includes("build");
      if (gone) throw new Error("Docker is not running");
      return docker(spec);
    })), { remoteOutcomeUnknown: true });
    assert.equal(runner.docker().running, true, "the old sidecar still runs");
    assert.equal((await manage(action)).runtimeStopped, true);
    if (next === "undone") {
      await assert.rejects(() => update({}, deps(homeDirectory, async spec =>
        spec.args.includes("build") ? { code: 1, stdout: "", stderr: "" } : docker(spec))), /could not be built/u);
      assert.deepEqual(await runtimeFiles(installRoot), outdated);
      assert.deepEqual(runner.docker(), previousDocker(false), action);
    }
    assert.equal((await update()).runtimeState, "stopped", `${action}, ${next}`);
    assert.deepEqual(runner.docker(), updatedDocker(false));
  }

  const { installRoot, manage } = await installedBridge(t);
  const files = await runtimeFiles(installRoot);
  await manage("disable-plan");
  assert.deepEqual(await runtimeFiles(installRoot), files, "without an unfinished update nothing is written");
});

test("plan use waits for an update that did not finish, and a replaced installation ignores its record", async t => {
  const { installRoot, homeDirectory, runner, docker, status, pause, record, update } = await outdatedBridge(t);
  await pause();
  await assert.rejects(() => update({}, deps(homeDirectory, async spec => {
    if (spec.args.includes("build") || spec.args[0] === "image" && spec.args[1] === "tag" && spec.args[3].endsWith(":local")) throw new Error("killed");
    return docker(spec);
  })), { remoteOutcomeUnknown: true });
  const from = runner.calls.length;
  await assert.rejects(async () => manageLocalN8nSiwcInstallation({ registrationId, action: "enable-plan", confirmed: true,
    backgroundConsent: true, expectedGeneration: (await record()).generation }, deps(homeDirectory, docker)),
  { code: "local_security_rebuild_required", message: /did not finish/u });
  assert.equal(runner.calls.length, from);
  const path = join(installRoot, JOURNAL);
  const journal = JSON.parse(await readFile(path, "utf8"));
  for (const change of [{ imageId: "latest" }, { files: { "../outside": null } }, { running: "yes" }]) {
    await writeFile(path, JSON.stringify({ ...journal, ...change }));
    await assert.rejects(() => update(), /record of an unfinished update is invalid/u);
  }
  await writeFile(path, JSON.stringify({ ...journal, installId: "e".repeat(32) }));
  const { runtimeState } = await update();
  assert.equal(runtimeState, "stopped");
  assert.equal(Object.hasOwn((await status()).snapshot, "runtimeUpdateAvailable"), false);
});

test("sidecar reconciliation checks the receipt with an image-only helper", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { rejectAccept: true });
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true },
    deps(homeDirectory, runner)));
  const before = runner.calls.length;
  assert.equal((await reconcileLocalN8nSiwcHandoff({ registration, confirmed: true },
    deps(homeDirectory, runner))).outcome, "not-accepted");
  assert.ok(runner.calls.slice(before).some(({ args }) => args.includes("run") && args.at(-1) === "receipt"));
});

test("sidecar reconciliation refuses a truly missing image without thawing the source", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { rejectAccept: true });
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true },
    deps(homeDirectory, runner)));
  runner.setImageMissing(true);
  const before = runner.calls.length;
  await assert.rejects(() => reconcileLocalN8nSiwcHandoff({ registration, confirmed: true },
    deps(homeDirectory, runner)), { code: "local_image_missing" });
  assert.equal(runner.calls.slice(before).some(({ args }) => args.includes("run") || args.includes("build") || args.includes("up")), false);
  assert.equal((await listRegistrations({ storageRoot: registration.storageRoot }))[0].ownership, "handoff-pending");
});

test("sidecar removal uses the stopped container's retained image for both helpers when the tag vanishes", async t => {
  const { runner, status, manage, remove } = await bridgeFromRelease(t, "0.22.2");
  const current = await status();
  await manage("sign-out", current.snapshot.auth.account.generation);
  runner.setTagMissing(true);
  const before = runner.calls.length;
  assert.equal((await remove()).removed, true);
  const calls = runner.calls.slice(before);
  assert.ok(calls.some(({ args }) => args[0] === "image" && args.at(-1) === `${projectName}:local`));
  assert.ok(calls.some(({ args }) => args[0] === "container" && args.at(-1) === `${projectName}-openai-oauth-1`));
  assert.ok(calls.some(({ args }) => args[0] === "image" && args.at(-1) === `sha256:${"7".repeat(64)}`));
  const oneoffs = calls.filter(({ args }) => args.includes("run"));
  assert.ok(oneoffs.some(({ args }) => args.at(-1) === "account"));
  assert.ok(oneoffs.some(({ args }) => args.includes(IMAGES_CLI)));
  assert.equal(oneoffs.every(({ args }) => args[args.indexOf("--file") + 1] !== "docker-compose.yml"), true);
});

test("sidecar removal with no retained image keeps its protected volumes and files", async t => {
  const { installRoot, runner, status, manage, remove } = await bridgeFromRelease(t, "0.22.2");
  await manage("sign-out", (await status()).snapshot.auth.account.generation);
  runner.setImageMissing(true);
  const before = runner.calls.length;
  await assert.rejects(remove, { code: "local_image_missing" });
  assert.equal(runner.calls.slice(before).some(({ args }) =>
    args.includes("run") || args.includes("build") || args.includes("down") || args.includes("rm")), false);
  assert.equal((await lstat(join(installRoot, ".managed-by-relmio.json"))).isFile(), true);
});

test("sidecar removal refuses a foreign retained image before mounting or deleting credentials", async t => {
  const { runner, status, manage, remove } = await bridgeFromRelease(t, "0.22.2");
  await manage("sign-out", (await status()).snapshot.auth.account.generation);
  runner.setTagMissing(true);
  for (const fault of ["foreign-reference", "foreign-image", "foreign-digest"]) {
    runner.setMaintenanceFault(fault);
    const before = runner.calls.length;
    await assert.rejects(remove, { code: "local_image_missing" });
    assert.equal(runner.calls.slice(before).some(({ args }) =>
      args.includes("run") || args.includes("down") || args.includes("rm")), false);
  }
});

test("sidecar resume never builds or pulls and missing-tag recovery still permits sign-out", async t => {
  const { runner, status, manage, inspectStopped } = await bridgeFromRelease(t, "0.22.2");
  const initial = await status();
  const paused = await manage("disable-plan", initial.snapshot.auth.account.generation);
  const before = runner.calls.length;
  const resumed = await manage("enable-plan", paused.account.generation);
  assert.equal(resumed.account.planEnabled, true);
  const starts = runner.calls.slice(before).filter(({ args }) => args.includes("up"));
  assert.equal(starts.length, 1);
  assert.ok(starts[0].args.includes("--no-build"));
  assert.equal(starts[0].args[starts[0].args.indexOf("--pull") + 1], "never");
  runner.setTagMissing(true);
  const stopped = await manage("disable-plan", resumed.account.generation);
  assert.equal((await inspectStopped()).account.generation, stopped.account.generation);
  const beforeResume = runner.calls.length;
  await assert.rejects(() => manage("enable-plan", stopped.account.generation), { code: "local_image_missing" });
  assert.equal(runner.calls.slice(beforeResume).some(({ args }) =>
    ["run", "build", "pull", "stop", "up"].some(command => args.includes(command))), false);
  const unchanged = (await inspectStopped()).account;
  assert.equal(unchanged.generation, stopped.account.generation);
  assert.equal(unchanged.planEnabled, false);
  assert.equal((await manage("sign-out", stopped.account.generation)).account.session, "signed-out");
});

test("ChatGPT bridges from earlier releases keep status, sign-out and removal after an upgrade", async t => {
  const releases = Object.keys(RELEASE_SHA256);
  // One run covers them all: every listed release wrote the same bridge Compose file.
  assert.equal(new Set(releases.map(release => RELEASE_SHA256[release]["n8n-openai-oauth/docker-compose.yml"])).size, 1);
  const { status, manage, remove } = await bridgeFromRelease(t, releases[0]);
  const current = await status();
  assert.equal(current.state, "healthy");
  assert.equal((await manage("sign-out", current.snapshot.auth.account.generation)).account.session, "signed-out");
  assert.equal((await remove()).removed, true);
});

test("ChatGPT bridge status, account actions and removal still refuse an edited Compose file or marker", async t => {
  const { installRoot, status, manage, inspectStopped, reviewReplacement, remove } = await bridgeFromRelease(t, "0.22.2");
  const generation = (await status()).snapshot.auth.account.generation;
  const edit = async (name, change) => {
    const path = join(installRoot, name);
    const original = await readFile(path, "utf8");
    assert.notEqual(change(original), original, name);
    await writeFile(path, change(original));
    assert.equal((await status()).state, "unavailable", name);
    await assert.rejects(reviewReplacement);
    await assert.rejects(() => manage("disable-plan", generation), /changed|invalid/u, name);
    await assert.rejects(inspectStopped, /changed|invalid/u, name);
    await assert.rejects(remove, /changed|invalid/u, name);
    await writeFile(path, original);
  };
  await edit("docker-compose.yml", oneByteEdit);
  await edit(".managed-by-relmio.json", text => text.replace(/"tokenSha256":"[a-f0-9]{64}"/u, `"tokenSha256":"${"e".repeat(64)}"`));
  await edit(".managed-by-relmio.json", text => text.replace('"schemaVersion":2', '"schemaVersion":3'));
  assert.equal((await status()).state, "healthy");
});

test("reviewed local n8n migration stops only the old sidecar and keeps its OAuth volume offline", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const { oldInstallId, oldProject, installRoot } = await legacyFixture(homeDirectory);
  const runner = fakeLegacyDocker(destinationRoot, { oldInstallId, oldProject });
  const legacyBinding = await reviewLocalN8nLegacyMigration({ plan }, deps(homeDirectory, runner));
  assert.equal(legacyBinding.running, true);
  assert.equal(legacyBinding.containerId, "f".repeat(64));
  assert.equal(legacyBinding.volumeName, `${oldProject}_oauth-auth`);
  const result = await installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
    migrationConsent: true, legacyBinding,
  }, deps(homeDirectory, runner));
  assert.equal(result.deploymentMode, "migrated");
  assert.equal(result.legacyRetained, true);
  assert.equal(result.account.ownerRuntimeId, installId);
  assert.equal(runner.isOldRunning(), false);
  assert.equal(runner.calls.filter(call => call.args.includes("stop")).length, 1);
  assert.equal(runner.calls.some(call => call.args.includes("n8n") && call.args.includes("restart")), false);
  assert.equal(runner.calls.some(call => call.args.includes("down") || call.args.includes("rm")), false);
  const archive = join(installRoot, "legacy", oldInstallId);
  assert.equal(JSON.parse(await readFile(join(archive, "migration.json"), "utf8")).state, "transferred");
  assert.equal(JSON.parse(await readFile(join(archive, ".managed-by-relmio.json"), "utf8")).installId, oldInstallId);
  const compose = await readFile(join(installRoot, "docker-compose.yml"), "utf8");
  assert.equal(compose.includes("siwc-store:/home/node/.relmio-siwc"), true);
  assert.equal(compose.includes(oldProject), false);
  const status = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
  assert.equal(status.state, "healthy");
  assert.equal(status.snapshot.canRemove, false);
  assert.equal(status.snapshot.removalBlockedReason, "legacy-archive");
});

test("legacy n8n migration rejects stale image/consent before stopping the old writer", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const { oldInstallId, oldProject, installRoot } = await legacyFixture(homeDirectory);
  const runner = fakeLegacyDocker(destinationRoot, { oldInstallId, oldProject });
  const legacyBinding = await reviewLocalN8nLegacyMigration({ plan }, deps(homeDirectory, runner));
  const before = runner.calls.length;
  await assert.rejects(() => installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
    migrationConsent: false, legacyBinding,
  }, deps(homeDirectory, runner)));
  assert.equal(runner.calls.length, before);
  runner.setOldImageId(`sha256:${"9".repeat(64)}`);
  await assert.rejects(() => installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
    migrationConsent: true, legacyBinding,
  }, deps(homeDirectory, runner)), /changed/i);
  assert.equal(runner.isOldRunning(), true);
  assert.equal(JSON.parse(await readFile(join(installRoot, ".managed-by-relmio.json"), "utf8")).schemaVersion, 1);
});

test("unknown local n8n migration receipt leaves old volume offline and sender frozen", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const { oldInstallId, oldProject, installRoot } = await legacyFixture(homeDirectory);
  const runner = fakeLegacyDocker(destinationRoot, { oldInstallId, oldProject, rejectAccept: true });
  const legacyBinding = await reviewLocalN8nLegacyMigration({ plan }, deps(homeDirectory, runner));
  await assert.rejects(() => installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
    migrationConsent: true, legacyBinding,
  }, deps(homeDirectory, runner)), /unresolved/i);
  assert.equal(runner.isOldRunning(), false);
  assert.equal(JSON.parse(await readFile(join(installRoot, "legacy", oldInstallId, "migration.json"), "utf8")).state, "stopped");
  assert.equal((await listRegistrations({ storageRoot: registration.storageRoot }))[0].ownership, "handoff-pending");
  const status = await getLocalN8nSidecarStatus(deps(homeDirectory, runner));
  assert.equal(status.state, "staged");
  assert.equal(status.staging.stage, "handoff-pending");
  assert.equal(status.staging.registrationId, registrationId);
});

test("local n8n consent binds the reviewed local notice before any Docker operation", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  await assert.rejects(() => installLocalN8nSidecar({
    plan, registration, backgroundConsent: {
      ...consent, noticeVersion: "siwc-vps-2026-10-04",
    }, confirmed: true,
  }, deps(homeDirectory, runner)));
  assert.equal(runner.calls.length, 0);
});

test("n8n SIWC replacement reviews the inactive seed profile and rejects a different seed volume", async t => {
  const { runner, reviewReplacement } = await bridgeFromRelease(t, "0.22.2");
  const before = runner.calls.length;
  assert.equal((await reviewReplacement()).volumeName, `${projectName}_siwc-store`);
  runner.setMaintenanceFault("foreign-seed");
  await assert.rejects(reviewReplacement);
  assert.equal(runner.calls.slice(before).some(({ args }) =>
    ["run", "build", "stop", "up"].some(command => args.includes(command))), false);
});

test("reviewed n8n account replacement keeps old signed-out volume offline", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const oldRunner = fakeDocker(destinationRoot);
  await installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
  }, deps(homeDirectory, oldRunner));
  const current = await getLocalN8nSidecarStatus(deps(homeDirectory, oldRunner));
  const signedOut = await manageLocalN8nSiwcInstallation({
    registrationId, action: "sign-out",
    expectedGeneration: current.snapshot.auth.account.generation, confirmed: true,
  }, deps(homeDirectory, oldRunner));
  assert.equal(signedOut.account.session, "signed-out");
  const nextId = "registration_n8n_next";
  const next = { storageRoot: registration.storageRoot, registrationId: nextId };
  const connected = await commitAuthorization({
    ...next, clientId: "oaiapp_n8n_next", runtimeId: "wizard",
    identity: { issuer: "https://auth.openai.com", subject: randomUUID() },
    tokens: {
      access_token: "next-n8n-access", refresh_token: "next-n8n-refresh",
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
      registrationId: nextId, clientId: "oaiapp_n8n_next",
      generation: enabled.generation,
      ownerHostId: enabled.ownerHostId, ownerRuntimeId: enabled.ownerRuntimeId,
    },
  };
  const newInstallId = "e".repeat(32);
  const newRoot = `${destinationRoot}-next`;
  const newRunner = fakeDocker(newRoot, {
    projectInstallId: newInstallId,
    selectedRegistrationId: nextId,
    containerId: "9".repeat(64),
  });
  const oldProject = `relmio-n8n-openai-oauth-${installId}`;
  const newProject = `relmio-n8n-openai-oauth-${newInstallId}`;
  const calls = [];
  const runner = async spec => {
    calls.push(spec);
    const args = spec.args;
    if (args[0] === "network" && args[1] === "inspect") {
      return newRunner.isRunning() ? newRunner(spec) : oldRunner(spec);
    }
    if (args.some(value => value.includes(oldProject)) ||
        args.at(-1) === SIDECAR_ID) return oldRunner(spec);
    if (args.some(value => value.includes(newProject)) ||
        args.at(-1) === "9".repeat(64)) return newRunner(spec);
    return oldRunner(spec);
  };
  runner.calls = calls;
  const reviewed = await reviewLocalN8nSiwcReplacement({
    plan: nextPlan,
  }, deps(homeDirectory, runner));
  const existingBinding = { ...reviewed, expectedGeneration: signedOut.account.generation };
  await assert.rejects(() => installLocalN8nSidecar({
    plan: nextPlan, registration: next, backgroundConsent: consent, confirmed: true,
    replacementConsent: false, existingBinding,
  }, deps(homeDirectory, runner)));
  const checkpointPath = join(homeDirectory, ".relmio-local-n8n-openai-oauth.siwc-staging.json");
  const finished = await readFile(checkpointPath, "utf8");
  await assert.rejects(() => installLocalN8nSidecar({
    plan: nextPlan, registration: next, backgroundConsent: consent, confirmed: true, replacementConsent: true,
    existingBinding: { ...existingBinding, expectedGeneration: randomUUID() },
  }, withTestLocalSecurity({
    ...deps(homeDirectory, runner), randomBytes: () => Buffer.alloc(32, 0xee),
  })), /exact old SIWC account/u);
  assert.equal(await readFile(checkpointPath, "utf8"), finished);
  const result = await installLocalN8nSidecar({
    plan: nextPlan, registration: next, backgroundConsent: consent, confirmed: true,
    replacementConsent: true, existingBinding,
  }, withTestLocalSecurity({
    ...deps(homeDirectory, runner), randomBytes: () => Buffer.alloc(32, 0xee),
  }));
  assert.equal(result.deploymentMode, "replaced");
  assert.equal(result.replacedAccount, true);
  assert.equal(result.account.ownerRuntimeId, newInstallId);
  assert.equal((await listRegistrations({ storageRoot: destinationRoot }))[0].session, "signed-out");
  assert.equal((await listRegistrations({ storageRoot: newRoot }))[0].ownership, "owned");
  assert.equal(calls.some(call => call.args.includes("down") || call.args.includes("rm")), false);
});

test("local n8n catalog outage keeps the installed account and one-time bearer recoverable", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { catalogFailed: true });
  const installed = await installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(installed.readiness, "unverified");
  assert.deepEqual(installed.models, []);
  assert.equal(installed.catalogFailure.recovery, "retry-later");
  assert.equal(installed.account.ownership, "owned");
  assert.equal(installed.credentialShownOnce, true);
});

test("local n8n install rejects missing final confirmation without starting Docker", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  await assert.rejects(() => installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: false,
  }, deps(homeDirectory, runner)));
  assert.equal(runner.calls.length, 0);
});

test("post-receipt local n8n start failure returns one-time key without claiming runtime readiness", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { failStart: true });
  const result = await installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(result.deploymentMode, "partial");
  assert.equal(result.runtimeState, "stopped");
  assert.equal(result.readiness, "unverified");
  assert.equal(result.runtimeFailure.recovery, "resolve-handoff");
  assert.equal(typeof result.clientCredential, "string");
  assert.equal(result.account.ownership, "owned");
  assert.equal((await listRegistrations({ storageRoot: registration.storageRoot }))[0].ownership, "transferred");
});

test("unexpected local n8n host publication stops only its service and preserves one-time key", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { publishedHostPort: true });
  const result = await installLocalN8nSidecar({
    plan, registration, backgroundConsent: consent, confirmed: true,
  }, deps(homeDirectory, runner));
  assert.equal(result.deploymentMode, "partial");
  assert.equal(result.runtimeState, "stopped");
  assert.match(result.runtimeFailure.error, /host port/i);
  assert.equal(result.hostPublication, "none");
  assert.equal(typeof result.clientCredential, "string");
  assert.equal(runner.calls.some(call => call.args.includes("stop") &&
    call.args.includes("openai-oauth")), true);
  assert.equal(runner.calls.some(call => call.args.includes("stop") &&
    call.args.includes("n8n")), false);
});

test("generated credential initializer obeys root plus CHOWN-only ownership model", {
  skip: process.platform === "win32" && "the initializer runs only under the Linux container's /bin/sh",
}, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-seed-model-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const compose = createLocalN8nSidecarComposeFile({ installId, networkName: "owned-network", registrationId,
    tokenSha256: "a".repeat(64) });
  const seed = compose.split("\n  credential-seed:\n")[1].split("\nnetworks:\n")[0];
  const values = field => seed.match(new RegExp(`^    ${field}:\\n((?:      - .*\\n)+)`, "m"))?.[1]
    .trim().split("\n").map(value => value.trim().slice(2));
  assert.equal(seed.match(/^    user: "(.*)"$/m)[1], "0:0");
  assert.deepEqual(values("cap_drop"), ["ALL"]);
  assert.deepEqual(values("cap_add"), ["CHOWN"]);
  assert.deepEqual(values("volumes"), ["siwc-store:/run/relmio-auth"]);
  assert.equal(seed.match(/^    network_mode: (.*)$/m)[1], "none");
  const yamlShell = seed.split("      - |\n")[1].split("    volumes:\n")[0]
    .split("\n").map(line => line.slice(8)).join("\n");
  // Compose substitutes $name and ${name} before the container runs; only $$ reaches the shell as $.
  assert.doesNotMatch(yamlShell.replaceAll("$$", ""), /\$/u, "every shell $ must be written as $$");
  const shell = yamlShell.replaceAll("$$", "$");
  const model = join(root, "owner");
  const calls = join(root, "calls");
  const functions = `
stat() { [ "$*" = "-c %u:%g:%a /run/relmio-auth" ] || exit 10; cat "$MODEL"; }
chmod() {
  [ "$*" = "0700 /run/relmio-auth" ] || exit 11
  IFS=: read -r uid gid mode < "$MODEL"
  [ "$uid" = "0" ] || exit 12
  printf 'chmod\\n' >> "$CALLS"
  printf '0:0:700\\n' > "$MODEL"
}
chown() {
  [ "$*" = "1000:1000 /run/relmio-auth" ] || exit 13
  printf 'chown\\n' >> "$CALLS"
  printf '%s\\n' "$CHOWN_RESULT" > "$MODEL"
}
`;
  for (const [initial, chownResult, succeeds, order] of [
    ["0:0:755", "1000:1000:700", true, "chmod\nchown\n"],
    ["0:0:700", "1000:1000:700", true, "chmod\nchown\n"],
    ["1000:1000:700", "1000:1000:700", true, ""],
    ["1000:1000:755", "1000:1000:700", false, ""],
    ["2000:2000:700", "1000:1000:700", false, ""],
    ["0:0:755", "0:0:700", false, "chmod\nchown\n"],
  ]) {
    await writeFile(model, `${initial}\n`);
    await writeFile(calls, "");
    const result = spawnSync("/bin/sh", ["-c", `${functions}\n${shell}`], {
      env: { PATH: process.env.PATH, MODEL: model, CALLS: calls, CHOWN_RESULT: chownResult },
      encoding: "utf8",
    });
    assert.equal(result.status === 0, succeeds, `${initial}: ${result.stderr}`);
    assert.equal(await readFile(calls, "utf8"), order);
    if (succeeds) assert.equal((await readFile(model, "utf8")).trim(), "1000:1000:700");
  }
});

test("every file the image copies is readable by the node user that runs it", {
  skip: process.platform === "win32" && "POSIX modes decide readability inside the Linux image",
}, async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true },
    deps(homeDirectory, fakeDocker(destinationRoot)));
  const installRoot = await resolveLocalN8nSidecarInstallRoot({ homeDirectory, env: {} });
  const dockerfile = await readFile(join(installRoot, "Dockerfile"), "utf8");
  assert.match(dockerfile, /^USER node$/mu);
  const copies = [...dockerfile.matchAll(/^COPY (.+)$/gmu)].map(([, rest]) => rest.trim().split(/\s+/u));
  assert.ok(copies.length > 0);
  // Docker keeps host modes. --chown=node:node makes node the owner, so owner bits apply; otherwise
  // the files stay root's and node needs the "other" bits. Directories also need search (x).
  const check = async (path, chownNode) => {
    const metadata = await stat(path);
    const shift = chownNode ? 6 : 0;
    const need = metadata.isDirectory() ? 0o5 : 0o4;
    assert.equal(((metadata.mode >> shift) & need), need,
      `${path} (mode ${(metadata.mode & 0o777).toString(8)}) must be readable by node`);
    if (metadata.isDirectory()) {
      for (const child of await readdir(path)) await check(join(path, child), chownNode);
    }
  };
  for (const parts of copies) {
    const chownNode = parts.includes("--chown=node:node");
    for (const source of parts.filter(part => !part.startsWith("--")).slice(0, -1)) {
      await check(join(installRoot, source), chownNode);
    }
  }
});

test("local n8n lost acceptance acknowledgment reconciles original receipt after owner generation changes", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { loseAcceptAck: true });
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true },
    deps(homeDirectory, runner)), error => error.remoteOutcomeUnknown === true);
  const [before] = await listRegistrations({ storageRoot: destinationRoot });
  await setPlanEnabled({ storageRoot: destinationRoot, registrationId }, { enabled: false, expectedGeneration: before.generation });
  const reconciled = await reconcileLocalN8nSiwcHandoff({ registration, confirmed: true }, deps(homeDirectory, runner));
  assert.equal(reconciled.outcome, "finished");
  assert.equal(reconciled.account.ownership, "transferred");
  assert.deepEqual((await readRegistration(registration)).session, {});
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
  assert.equal((await reconcileLocalN8nSiwcHandoff({ registration, confirmed: true }, deps(homeDirectory, runner))).outcome, "finished");
});

test("local n8n receipt absence or transport failure keeps sender frozen", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { rejectAccept: true });
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner)));
  assert.equal((await reconcileLocalN8nSiwcHandoff({ registration, confirmed: true }, deps(homeDirectory, runner))).outcome, "not-accepted");
  const failed = async spec => spec.args.at(-1) === "receipt" ? { code: 1, stdout: "secret" } : runner(spec);
  await assert.rejects(() => reconcileLocalN8nSiwcHandoff({ registration, confirmed: true }, deps(homeDirectory, failed)),
    error => error.remoteOutcomeUnknown === true && !error.message.includes("secret"));
  assert.equal((await listRegistrations({ storageRoot: registration.storageRoot }))[0].ownership, "handoff-pending");
});

test("local n8n staging precedes directory creation and reviewed retry retains destination identity", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  const fileSystem = { ...fs, mkdir: async (path, options) => {
    if (path.endsWith(join("local", "n8n-openai-oauth"))) {
      const staged = JSON.parse(await readFile(join(homeDirectory, ".relmio-local-n8n-openai-oauth.siwc-staging.json"), "utf8"));
      assert.equal(staged.installId, installId);
      throw new Error("Interrupted before managed directory");
    }
    return fs.mkdir(path, options);
  } };
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true },
    { ...deps(homeDirectory, runner), fileSystem }));
  assert.equal((await getLocalN8nSidecarStatus(deps(homeDirectory, runner))).state, "staged");
  const resume = await reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner));
  const result = await installLocalN8nSidecar({ plan: resume.plan, registration, resume, backgroundConsent: consent, confirmed: true },
    { ...deps(homeDirectory, runner), randomBytes: () => Buffer.alloc(32, 0xee) });
  assert.equal(result.account.ownerRuntimeId, installId);
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
});

test("local n8n build interruption resumes without deleting or creating a second writer", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const legacy = await legacyFixture(homeDirectory);
  const runner = fakeLegacyDocker(destinationRoot, legacy);
  const legacyBinding = await reviewLocalN8nLegacyMigration({ plan }, deps(homeDirectory, runner));
  const failed = async spec => spec.args.includes("build") ? { code: 1, stdout: "" } : runner(spec);
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true,
    migrationConsent: true, legacyBinding }, deps(homeDirectory, failed)));
  assert.equal(runner.isOldRunning(), false);
  const resume = await reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner));
  const result = await installLocalN8nSidecar({ plan: resume.plan, registration, resume, backgroundConsent: consent, confirmed: true },
    deps(homeDirectory, runner));
  assert.equal(result.deploymentMode, "migrated");
  assert.equal(runner.isOldRunning(), false);
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
  assert.equal(runner.calls.some(call => call.args.includes("down") || call.args.includes("rm")), false);
});

test("local n8n migration rejects mount, effective mapping and recreated volume before stopping", async t => {
  for (const change of ["mount-name", "mount-type", "mount-path", "compose", "volume"]) {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const legacy = await legacyFixture(homeDirectory);
    const runner = fakeLegacyDocker(destinationRoot, legacy);
    const legacyBinding = await reviewLocalN8nLegacyMigration({ plan }, deps(homeDirectory, runner));
    if (change.startsWith("mount")) runner.setOldMount({
      Type: change === "mount-type" ? "bind" : "volume",
      Name: change === "mount-name" ? `${legacy.oldProject}_other` : runner.oldVolumeName,
      Destination: change === "mount-path" ? "/other" : "/home/node/.codex", RW: true,
    });
    if (change === "compose") runner.setComposeSource("other");
    if (change === "volume") runner.setVolumeCreatedAt("2026-10-05T00:00:00Z");
    await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true,
      migrationConsent: true, legacyBinding }, deps(homeDirectory, runner)));
    assert.equal(runner.isOldRunning(), true);
    assert.equal(runner.calls.some(call => call.args.includes("stop") || call.args.includes("build")), false);
  }
});

test("local n8n rechecks credential volume after draining legacy writer", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const legacy = await legacyFixture(homeDirectory);
  const runner = fakeLegacyDocker(destinationRoot, legacy);
  const legacyBinding = await reviewLocalN8nLegacyMigration({ plan }, deps(homeDirectory, runner));
  const changed = async spec => {
    const result = await runner(spec);
    if (spec.args.includes("stop")) runner.setVolumeCreatedAt("2026-10-05T00:00:00Z");
    return result;
  };
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true,
    migrationConsent: true, legacyBinding }, deps(homeDirectory, changed)));
  assert.equal(runner.isOldRunning(), false);
  assert.equal(runner.calls.some(call => call.args.includes("build") || call.args.at(-1) === "accept"), false);
});

test("local n8n keeps one-time key through journal and lifecycle lock finalization failures", async t => {
  for (const failure of ["journal", "lock"]) {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const legacy = await legacyFixture(homeDirectory);
    const runner = fakeLegacyDocker(destinationRoot, legacy);
    const legacyBinding = await reviewLocalN8nLegacyMigration({ plan }, deps(homeDirectory, runner));
    const fileSystem = { ...fs,
      writeFile: async (path, contents, options) => {
        if (failure === "journal" && path.includes("migration.json.tmp-") &&
            JSON.parse(contents.toString()).state === "transferred") throw new Error("secret journal failure");
        return fs.writeFile(path, contents, options);
      },
      rename: async (from, to) => {
        if (failure === "lock" && from.endsWith(".relmio-local-n8n-openai-oauth.lock")) throw new Error("lock cleanup failed");
        return fs.rename(from, to);
      },
    };
    const result = await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true,
      migrationConsent: true, legacyBinding }, { ...deps(homeDirectory, runner), fileSystem });
    assert.equal(result.deploymentMode, "partial");
    assert.equal(result.credentialShownOnce, true);
    assert.equal(typeof result.clientCredential, "string");
    assert.equal(result.finalizationFailure.recovery, "review-again");
    assert.equal(result.account.ownership, "owned");
    assert.equal(JSON.stringify(result).includes("secret journal"), false);
  }
});

test("local n8n unknown stop retains unknown publication and one-time key", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { failStart: true });
  const failed = async spec => {
    if (spec.args.includes("stop") || spec.args.includes("--status")) throw new Error("Docker transport lost");
    return runner(spec);
  };
  const result = await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, failed));
  assert.equal(result.hostPublication, "unknown");
  assert.equal(result.runtimeState, "unknown");
  assert.equal(result.credentialShownOnce, true);
  assert.equal(typeof result.clientCredential, "string");
});

test("local n8n enable liveness and publication errors stop attested runtime or report unknown", async t => {
  for (const fault of ["malformed", "nonzero", "liveness", "lost-stop"]) {
    const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
    const runner = fakeDocker(destinationRoot);
    const installed = await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
    const disabled = await manageLocalN8nSiwcInstallation({ registrationId, action: "disable-plan",
      expectedGeneration: installed.account.generation, confirmed: true }, deps(homeDirectory, runner));
    let started = false;
    const failed = async spec => {
      if (spec.args.includes("up")) { started = true; return runner(spec); }
      if (started && spec.args.includes("--format") && spec.args.includes("ps")) {
        return fault === "nonzero" ? { code: 1, stdout: "" } : { code: 0, stdout: "malformed" };
      }
      if (started && fault === "liveness" && spec.args.includes("--status")) return { code: 1, stdout: "" };
      if (started && fault === "lost-stop" && spec.args.includes("stop")) throw new Error("Lost stop acknowledgment");
      return runner(spec);
    };
    await assert.rejects(() => manageLocalN8nSiwcInstallation({ registrationId, action: "enable-plan",
      expectedGeneration: disabled.account.generation, backgroundConsent: true, confirmed: true }, deps(homeDirectory, failed)),
    error => error.runtimeStopped === (fault !== "lost-stop") && error.remoteOutcomeUnknown === (fault === "lost-stop"));
    assert.equal(runner.isRunning(), fault === "lost-stop");
    assert.equal(runner.calls.some(call => call.args.includes("stop") && call.args.includes("n8n")), false);
  }
});

test("local n8n not-accepted checkpoint resumes with fresh independent sign-in", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { rejectAccept: true });
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner)));
  await reconcileLocalN8nSiwcHandoff({ registration, confirmed: true }, deps(homeDirectory, runner));
  const next = { ...registration, registrationId: "registration_n8n_resume" };
  const connected = await commitAuthorization({ ...next, clientId: "oaiapp_resume", runtimeId: "wizard",
    identity: { issuer: "https://auth.openai.com", subject: randomUUID() },
    tokens: { access_token: "fresh-access", refresh_token: "fresh-refresh", token_type: "Bearer",
      expires_in: 3600, scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct" } });
  await setPlanEnabled(next, { enabled: true, expectedGeneration: connected.generation });
  const resume = await reviewLocalN8nSiwcResume({ registration: next }, deps(homeDirectory, runner));
  assert.equal(resume.registrationId, next.registrationId);
  runner.setRegistrationId(next.registrationId);
  runner.setRejectAccept(false);
  const result = await installLocalN8nSidecar({ plan: resume.plan, registration: next, resume,
    backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
  assert.equal(result.account.registrationId, next.registrationId);
  assert.equal((await readRegistration(registration)).handoff.state, "handoff-pending");
  assert.equal((await readRegistration(next)).handoff.state, "transferred");
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 2);
});

test("local n8n post-transfer resume rotates bearer without another export", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { failStart: true });
  const partial = await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
  runner.setFailStart(false);
  const resume = await reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner));
  const result = await installLocalN8nSidecar({ plan: resume.plan, registration, resume,
    backgroundConsent: consent, confirmed: true }, { ...deps(homeDirectory, runner), randomBytes: () => Buffer.alloc(32, 0xee) });
  assert.notEqual(result.clientCredential, partial.clientCredential);
  assert.equal(result.account.ownerRuntimeId, installId);
  assert.equal(result.runtimeState, "running");
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
});

test("a local n8n resume that fails before its new key counts reports the error, not a key", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { failStart: true });
  await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
  runner.setFailStart(false);
  const resumed = async extra => {
    const resume = await reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner));
    return installLocalN8nSidecar({ plan: resume.plan, registration, resume, backgroundConsent: consent, confirmed: true },
      { ...deps(homeDirectory, runner), ...extra });
  };
  await assert.rejects(resumed({ collectAssets: async () => { throw new Error("The package files are unreadable."); } }), /unreadable/u);
  assert.equal((await resumed()).runtimeState, "running");
});

test("a local n8n start that failed is finished after its account signed in here again, without a second transfer", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { failStart: true });
  const install = request => installLocalN8nSidecar({ registration, backgroundConsent: consent, confirmed: true, ...request },
    deps(homeDirectory, runner));
  assert.equal((await install({ plan })).runtimeState, "stopped");
  assert.equal((await readRegistration(registration)).handoff.state, "transferred");
  runner.setFailStart(false);

  await signInAgain(registration, renewedTokens);
  const here = await readRegistration(registration);
  assert.equal(here.handoff.state, "owned");
  const resume = await reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner));
  assert.equal((await install({ plan: resume.plan, resume })).runtimeState, "running");
  assert.equal((await getLocalN8nSidecarStatus(deps(homeDirectory, runner))).state, "healthy");
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
  assert.deepEqual(await readRegistration(registration), here, "this computer keeps its own sign-in");
});

test("an account that moved to another n8n before is still transferred when an interrupted local installation resumes", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const install = (request, home, docker) => installLocalN8nSidecar({ registration, backgroundConsent: consent, confirmed: true, ...request },
    deps(home, docker));
  const elsewhere = join(dirname(homeDirectory), "elsewhere");
  await mkdir(elsewhere);
  await install({ plan }, elsewhere, fakeDocker(`${destinationRoot}-elsewhere`));
  const authBinding = await signInAgain(registration, renewedTokens);

  // This installation is interrupted once its host ID is recorded, before it receives anything.
  const runner = fakeDocker(destinationRoot);
  const accepted = () => runner.calls.filter(call => call.args.at(-1) === "accept").length;
  await assert.rejects(install({ plan: { ...plan, authBinding } }, homeDirectory, async spec => {
    const result = await runner(spec);
    if (spec.args.at(-1) === "host") runner.setImageMissing(true);
    return result;
  }), { code: "local_image_missing" });
  assert.equal(accepted(), 0);
  runner.setImageMissing(false);

  const resume = await reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner));
  assert.equal(resume.stage, "prepared");
  const result = await install({ plan: resume.plan, resume }, homeDirectory, runner);
  assert.deepEqual([result.runtimeState, accepted()], ["running", 1]);
  assert.equal((await readRegistration(registration)).handoff.state, "transferred");
});

test("local n8n post-receipt checkpoint failure keeps committed key", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  const fileSystem = { ...fs, writeFile: async (path, contents, options) => {
    if (path.includes(".siwc-staging.json.tmp-") && JSON.parse(contents.toString()).stage === "transferred") {
      throw new Error("Checkpoint unavailable");
    }
    return fs.writeFile(path, contents, options);
  } };
  const result = await installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true },
    { ...deps(homeDirectory, runner), fileSystem });
  assert.equal(typeof result.clientCredential, "string");
  assert.equal(result.credentialShownOnce, true);
  assert.equal(result.deploymentMode, "partial");
  assert.equal(result.finalizationFailure.recovery, "resolve-handoff");
  assert.deepEqual((await readRegistration(registration)).session, {});
});

test("local n8n resume rejects changed file or reviewed container identity before writes", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  const failed = async spec => spec.args.includes("build") ? { code: 1, stdout: "" } : runner(spec);
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, failed)));
  const resume = await reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner));
  const installRoot = await resolveLocalN8nSidecarInstallRoot({ homeDirectory, env: {} });
  await writeFile(join(installRoot, "Dockerfile"), "changed", { mode: 0o600 });
  const before = runner.calls.length;
  await assert.rejects(() => installLocalN8nSidecar({ plan: resume.plan, registration, resume,
    backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner)));
  assert.equal(runner.calls.slice(before).some(call => call.args.includes("build") || call.args.includes("up")), false);
  const fresh = await reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner));
  const drift = async spec => {
    if (spec.args[0] === "container" && spec.args.at(-1) === N8N_ID) {
      const result = await runner(spec);
      return { ...result, stdout: JSON.stringify({ ...JSON.parse(result.stdout), Id: "e".repeat(64) }) };
    }
    return runner(spec);
  };
  await assert.rejects(() => installLocalN8nSidecar({ plan: fresh.plan, registration, resume: fresh,
    backgroundConsent: consent, confirmed: true }, deps(homeDirectory, drift)));
});

test("local n8n staged resume binds refreshed generation and retains the exact account", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot);
  const failed = async spec => spec.args.includes("build") ? { code: 1, stdout: "" } : runner(spec);
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, failed)));
  const disabled = await setPlanEnabled(registration, { enabled: false, expectedGeneration: plan.authBinding.generation });
  const enabled = await setPlanEnabled(registration, { enabled: true, expectedGeneration: disabled.generation });
  const resume = await reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner));
  await assert.rejects(() => reviewLocalN8nSiwcResume({}, deps(homeDirectory, runner)));
  assert.equal(resume.plan.authBinding.generation, enabled.generation);
  for (const field of ["registrationId", "clientId", "ownerHostId", "ownerRuntimeId"]) {
    assert.equal(resume.plan.authBinding[field], plan.authBinding[field]);
  }
  const installRoot = await resolveLocalN8nSidecarInstallRoot({ homeDirectory, env: {} });
  await writeFile(join(installRoot, "retained-user-data.txt"), "keep", { mode: 0o600 });
  const reviewed = await reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner));
  const installed = await installLocalN8nSidecar({ plan: reviewed.plan, registration, resume: reviewed,
    backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner));
  assert.equal(installed.account.ownerRuntimeId, installId);
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
  assert.equal(runner.calls.some(call => call.args.includes("down") || call.args.includes("rm")), false);
  assert.equal(await readFile(join(installRoot, "retained-user-data.txt"), "utf8"), "keep");
  const checkpoint = JSON.parse(await readFile(join(homeDirectory, ".relmio-local-n8n-openai-oauth.siwc-staging.json"), "utf8"));
  assert.equal(checkpoint.plan.authBinding.generation, enabled.generation);
});

test("lost n8n acceptance reconciles after n8n recreation and resumes with a fresh reviewed container", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { loseAcceptAck: true });
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner)));
  runner.recreateN8n();
  const before = runner.calls.length;
  const result = await reconcileLocalN8nSiwcHandoff({ registration, confirmed: true }, deps(homeDirectory, runner));
  assert.equal(result.outcome, "finished");
  assert.equal(runner.calls.slice(before).some(call => call.args[0] === "container" && call.args.at(-1) === N8N_ID), false);
  await assert.rejects(() => reviewLocalN8nSiwcResume({ registration }, deps(homeDirectory, runner)));
  const current = await readRegistration(registration);
  const freshPlan = { ...plan, n8nContainerId: "9".repeat(64), n8nContainerName: "recreated-n8n",
    authBinding: { ...plan.authBinding, generation: current.generation } };
  const resume = await reviewLocalN8nSiwcResume({ registration, plan: freshPlan }, deps(homeDirectory, runner));
  assert.equal(resume.plan.n8nContainerId, freshPlan.n8nContainerId);
  assert.equal(resume.plan.authBinding.generation, plan.authBinding.generation);
  const installed = await installLocalN8nSidecar({ plan: resume.plan, registration, resume,
    backgroundConsent: consent, confirmed: true }, { ...deps(homeDirectory, runner), randomBytes: () => Buffer.alloc(32, 0xee) });
  assert.equal(installed.runtimeState, "running");
  assert.equal(installed.account.ownerRuntimeId, installId);
  const checkpoint = JSON.parse(await readFile(join(homeDirectory, ".relmio-local-n8n-openai-oauth.siwc-staging.json"), "utf8"));
  assert.equal(checkpoint.plan.n8nContainerId, freshPlan.n8nContainerId);
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
  assert.equal(runner.calls.some(call => call.args.includes("restart") && call.args.includes("n8n")), false);
});

test("n8n receipt absence remains uncertain while a one-off acceptance helper exists", async t => {
  const { homeDirectory, registration, destinationRoot, plan } = await fixture(t);
  const runner = fakeDocker(destinationRoot, { rejectAccept: true });
  await assert.rejects(() => installLocalN8nSidecar({ plan, registration, backgroundConsent: consent, confirmed: true }, deps(homeDirectory, runner)));
  const checkpointPath = join(homeDirectory, ".relmio-local-n8n-openai-oauth.siwc-staging.json");
  const before = await readFile(checkpointPath, "utf8");
  const uncertain = async spec => {
    if (spec.args.includes("label=com.docker.compose.oneoff=True")) {
      return { code: 0, stdout: JSON.stringify({ ID: "f".repeat(64), Names: "owned-accept-helper" }) };
    }
    return runner(spec);
  };
  await assert.rejects(() => reconcileLocalN8nSiwcHandoff({ registration, confirmed: true },
    deps(homeDirectory, uncertain)), error => error.remoteOutcomeUnknown === true);
  assert.equal(await readFile(checkpointPath, "utf8"), before);
  assert.equal((await readRegistration(registration)).handoff.state, "handoff-pending");
  assert.equal(runner.calls.filter(call => call.args.at(-1) === "accept").length, 1);
});
