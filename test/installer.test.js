import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, mkdir, writeFile, readFile, link, symlink, lstat, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { promisify } from "node:util";
import { execFile } from "node:child_process";

import {
  INSTALL_ROOT, PRECHECK_COMMAND, SHARED_ROOT_COMMAND, SHARED_ROOT_MARKER_CONTENT, SHARED_ROOT_TIGHTEN_COMMAND,
  SIDECAR_MANAGED_CONTEXT_GUARD,
  SIWC_STAGING_PATH, SIWC_MIGRATION_PENDING_PATH, SIWC_MIGRATED_PATH,
  createVerificationCommands,
} from "../src/domain/safety.js";
import {
  changeVpsCodexImages, changeVpsModelChecks, getVpsCodexImagesStatus, getVpsModelDiscovery,
  getVpsSiwcInstallationStatus, getVpsUsageStatus, installSidecar,
  inspectStoppedVpsSiwcInstallation, manageVpsSiwcInstallation, readVpsSiwcConnection, renewVpsSiwcSignIn,
  reviewVpsSiwcReplacement, reviewVpsLegacyMigration, reviewVpsSiwcTarget,
  reviewVpsSiwcResume, reconcileVpsSiwcHandoff,
  reviewVpsSiwcRuntimeUpdate, updateVpsSiwcRuntime,
} from "../src/services/installer.js";
import { collectSiwcRuntimeAssets } from "../src/services/siwc-runtime-assets.js";
import { runSiwcHandoffCli } from "../src/services/siwc-handoff.mjs";
import { CODEX_IMAGES_CLIENT_ID, getCodexImagesLease, runCodexImagesCli } from "../src/services/codex-images.mjs";
import { CODEX_CLI_VERSION, createModelDiscovery, runModelDiscoveryCli } from "../src/services/model-discovery.mjs";
import {
  commitAuthorization, getAccessToken, listRegistrations, setPlanEnabled, readRegistration,
} from "../src/services/siwc-session.mjs";
import { signInAgain } from "./helpers/siwc-sign-in.js";

const registrationId = "registration_test_vps";
const runtimeId = "vps_n8n";
const backgroundConsent = {
  acceptedAt: "2026-10-04T00:00:00.000Z",
  noticeVersion: "siwc-vps-2026-10-04",
};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "relmio-vps-siwc-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const registration = { storageRoot: join(root, "source"), registrationId };
  const destinationRoot = join(root, "destination");
  const identity = { issuer: "https://auth.openai.com", subject: randomUUID(), email: "same@example.test" };
  const tokens = {
    access_token: "fake-access-value", refresh_token: "fake-refresh-value",
    token_type: "Bearer", expires_in: 3600,
    scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct",
  };
  const connected = await commitAuthorization({
    ...registration, clientId: "oaiapp_vps_fixture", identity, tokens, runtimeId: "wizard",
  });
  const enabled = await setPlanEnabled(registration, {
    enabled: true, expectedGeneration: connected.generation,
  });
  const authBinding = {
    registrationId, clientId: "oaiapp_vps_fixture", generation: enabled.generation,
    ownerHostId: enabled.ownerHostId, ownerRuntimeId: enabled.ownerRuntimeId,
  };
  return { registration, destinationRoot, authBinding };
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
  throw new Error("Unexpected provider request in VPS fixture.");
};

// The installed sidecar refreshes its own token, and ChatGPT answers with this permission.
async function refreshOnServer(destinationRoot, scope = "openid profile offline_access resource.invoke chatgpt.tokens.use.direct") {
  const installed = { storageRoot: destinationRoot, registrationId };
  const { session } = await readRegistration(installed);
  return getAccessToken(installed, { runtimeId, minValidityMs: 60_000 }, { now: () => session.expiresAt - 30_000,
    fetchImpl: async url => url.endsWith("/api/accounts/oauth/token")
      ? Response.json({ access_token: "rotated-fake-access", refresh_token: "rotated-fake-refresh",
          token_type: "Bearer", expires_in: 3600, scope })
      : fakeRevocationProvider(url) });
}

function effectiveService(selected, verifier = "a".repeat(64)) {
  return {
    image: "n8n-openai-oauth:local",
    environment: { N8N_OPENAI_OAUTH_HOME: "/home/node/.relmio-siwc",
      RELMIO_REGISTRATION_ID: selected, RELMIO_RUNTIME_ID: runtimeId,
      RELMIO_GATEWAY_TOKEN_SHA256: verifier },
    build: { context: INSTALL_ROOT, dockerfile: "Dockerfile" },
    volumes: [{ type: "bind", source: `${INSTALL_ROOT}/siwc`, target: "/home/node/.relmio-siwc" }],
    restart: "unless-stopped", init: true, read_only: true,
    cap_drop: ["ALL"], security_opt: ["no-new-privileges:true"],
    pids_limit: 128, mem_limit: 536870912, cpus: 1,
    tmpfs: ["/tmp:size=16m,mode=1777", "/home/node/.local:uid=1000,gid=1000,mode=0700"],
    networks: { "n8n-shared": { aliases: ["n8n-openai-oauth"] } }, expose: ["10531"],
    labels: { "io.n8n-openai-oauth.managed": "true" },
    healthcheck: {
      test: ["CMD", "node", "-e",
        'fetch("http://127.0.0.1:10531/health").then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))'],
      interval: "30s", timeout: "5s", retries: 3, start_period: "20s",
    },
  };
}

function fakeRemote({ destinationRoot, rejectAccept = false, managed = false, legacy = false,
  catalogFailed = false, failStart = false, publishedHostPort = false } = {}) {
  const verification = createVerificationCommands();
  const commands = [], uploads = [], files = new Map(), archives = new Map();
  const faults = { rejectAccept, catalogFailed, failStart, publishedHostPort };
  const identity = {
    host: "192.0.2.10", port: 22, fingerprint: "SHA256:fake-host-fingerprint",
    username: "root", authentication: "agent", privilege: "root", loginUid: 0, effectiveUid: 0,
  };
  let active = legacy, containerExists = legacy;
  let selected = registrationId, verifier = "a".repeat(64), newCompose = !legacy;
  let containerService = effectiveService(selected, verifier);
  let migrationState = legacy ? "legacy" : null;
  let locked = false, buildState = false, recoveryClaim = false;
  let delayedHandoff;
  let builds = 0, recreations = 0;
  let taggedImage = `sha256:${"7".repeat(64)}`, containerImage = taggedImage, containerId = "c".repeat(64);
  const currentNetwork = () => faults.networkId ?? "d".repeat(64);
  let containerNetwork = currentNetwork();
  const rebuild = () => { taggedImage = `sha256:${String(++builds).padStart(64, "8")}`; };
  // Relmio's own build. Docker's cache gives the same files the same image again.
  const build = () => {
    const sources = createHash("sha256");
    for (const [path, contents] of files) {
      if (![".yml", ".json.tmp"].some(end => path.endsWith(end)) && !path.includes("/.")) sources.update(path).update(contents);
    }
    taggedImage = `sha256:${sources.digest("hex")}`;
  };
  const recreate = () => {
    containerId = String(++recreations).padStart(64, "b");
    containerImage = taggedImage;
    containerNetwork = currentNetwork();
  };
  if (legacy) {
    files.set(`${INSTALL_ROOT}/Dockerfile`, Buffer.from("legacy image"));
    files.set(`${INSTALL_ROOT}/docker-compose.yml`, Buffer.from("legacy compose"));
    files.set(`${INSTALL_ROOT}/.managed-by-n8n-openai-oauth`, Buffer.from("Managed by n8n-openai-oauth-setup.\n"));
  }
  const cli = async (command, contents) => {
    let stdout = "";
    await runSiwcHandoffCli({
      command, storageRoot: destinationRoot, runtimeId, registrationId: selected,
      input: Readable.from(contents ? [Buffer.from(contents)] : []),
      output: { write(value) { stdout += value; } },
      sessionDeps: { fetchImpl: fakeRevocationProvider },
    });
    return { code: 0, stdout };
  };
  // The renewal command runs its own program here, against the destination's store.
  const renew = (command, input) => new Promise(resolve => {
    const program = command.slice(command.indexOf(" -e '") + 5, -1).replace("/app/services/siwc-session.mjs",
      new URL("../src/services/siwc-session.mjs", import.meta.url).href);
    const { stdin } = execFile(process.execPath, ["--input-type=module", "-e", program], { env: { ...process.env,
      N8N_OPENAI_OAUTH_HOME: destinationRoot, RELMIO_RUNTIME_ID: runtimeId, RELMIO_REGISTRATION_ID: selected } },
    (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
    stdin.end(input);
  });
  const hashes = map => [...map].map(([path, contents]) =>
    `${createHash("sha256").update(contents).digest("hex")}  ${path}\n`).join("");
  const remote = {
    identity, commands, uploads, files, faults,
    // What the owner or a Docker tool does on the server without Relmio.
    outside: { rebuild, recreate,
      // `docker compose down`, or a prune once the sidecar is stopped.
      remove({ image = false } = {}) {
        active = containerExists = false;
        if (image) taggedImage = null;
      } },
    async completeDelayedAcceptance() {
      if (!delayedHandoff) throw new Error("No delayed fixture acceptance exists.");
      const contents = delayedHandoff;
      delayedHandoff = undefined;
      const result = await cli("accept", contents);
      faults.activeOneOff = false;
      return result;
    },
    async upload() { throw new Error("Truncating upload is forbidden for SIWC."); },
    async publishManagedFile(path, contents, mode) {
      if (faults.guard) {
        const checked = await faults.guard();
        if (checked.code !== 0) throw new Error("Unsafe managed target.");
      }
      if (faults.failJournalStage && path === SIWC_STAGING_PATH &&
          JSON.parse(String(contents)).stage === faults.failJournalStage) {
        throw new Error("Journal publication failed.");
      }
      if (faults.failMigratedMarker && path === SIWC_MIGRATED_PATH) throw new Error("Marker publication failed.");
      if (faults.failUpload === path) {
        faults.failUpload = null;
        throw new Error("Confirmed publication failure.");
      }
      uploads.push({ path, contents, mode });
      files.set(path, Buffer.from(contents));
      if (path.endsWith("/.managed-by-n8n-openai-oauth")) managed = true;
      if (path === SIWC_MIGRATION_PENDING_PATH) migrationState = "partial";
      if (path === SIWC_MIGRATED_PATH) migrationState = "managed";
      if (path.endsWith("/docker-compose.yml")) {
        selected = String(contents).match(/RELMIO_REGISTRATION_ID: "([A-Za-z0-9_-]+)"/u)?.[1] ?? selected;
        verifier = String(contents).match(/RELMIO_GATEWAY_TOKEN_SHA256: "([a-f0-9]+)"/u)?.[1] ?? verifier;
        newCompose = true;
      }
      if (faults.loseUploadAck === path) {
        faults.loseUploadAck = null;
        throw Object.assign(new Error("Publication acknowledgment lost."), { remoteOutcomeUnknown: true });
      }
    },
    async exec(command, { input, timeoutMs } = {}) {
      commands.push({ command, input, timeoutMs });
      if (command === SIDECAR_MANAGED_CONTEXT_GUARD && faults.guard) return faults.guard();
      if (command === "docker network inspect --format '{{json .}}' proxy") return {
        code: 0, stdout: JSON.stringify({ Id: currentNetwork(), Name: "proxy" }),
      };
      if (command === "docker inspect --format '{{json .}}' n8n") return {
        code: 0, stdout: JSON.stringify({ Id: faults.n8nContainerId ?? "e".repeat(64), Name: "/n8n",
          State: { Running: true }, NetworkSettings: { Networks: {
            proxy: { NetworkID: currentNetwork() },
          } } }),
      };
      if (command === PRECHECK_COMMAND) return {
        code: legacy && migrationState !== "managed" ? 42 : 0,
        stdout: managed || legacy ? "managed" : "new",
      };
      if (command === verification.sharedRoot) return {
        code: 0, stdout: files.has(`${INSTALL_ROOT}/.managed-by-relmio-root`) ? "managed" : "absent",
      };
      if (command === verification.staging) return { code: 0, stdout: files.get(SIWC_STAGING_PATH)?.toString() ?? "null" };
      if (command === verification.stagedFiles) return {
        code: 0, stdout: hashes(new Map([...files].filter(([path]) =>
          ![SIWC_STAGING_PATH, SIWC_MIGRATION_PENDING_PATH, SIWC_MIGRATED_PATH,
            `${INSTALL_ROOT}/.managed-by-relmio-root`].includes(path)))),
      };
      if (command === verification.legacyArchiveFiles) return {
        code: 0, stdout: archives.size ? hashes(archives) : "absent",
      };
      if (command === verification.archiveLegacy) {
        for (const [path, contents] of files) {
          if (["Dockerfile", "docker-compose.yml", ".managed-by-n8n-openai-oauth"].includes(path.split("/").at(-1))) {
            archives.set(path.replace(`${INSTALL_ROOT}/`, `${INSTALL_ROOT}/legacy/`), Buffer.from(contents));
          }
        }
        return { code: 0, stdout: "" };
      }
      if (command === verification.host) return cli("host");
      if (command === verification.accept) {
        if (faults.delayAccept) {
          delayedHandoff = input;
          faults.activeOneOff = true;
          throw Object.assign(new Error("Acceptance channel deadline elapsed."),
            { remoteOutcomeUnknown: true, timedOut: true });
        }
        if (faults.silentAccept) {
          throw Object.assign(new Error("Command deadline elapsed."), { remoteOutcomeUnknown: true, timedOut: true });
        }
        if (faults.rejectAccept) throw Object.assign(new Error("SSH channel lost"), { remoteOutcomeUnknown: true });
        const accepted = await cli("accept", input);
        if (faults.loseAcceptAck) throw Object.assign(new Error("Receipt acknowledgment lost."), { remoteOutcomeUnknown: true });
        return accepted;
      }
      if (command === verification.receipt) {
        if (faults.silentReceipt) throw Object.assign(new Error("Receipt deadline elapsed."),
          { remoteOutcomeUnknown: true, timedOut: true });
        return cli("receipt", input);
      }
      if (command === verification.oneOffContainers) return {
        code: 0, stdout: faults.activeOneOff ? "a".repeat(64) : "",
      };
      if (command === verification.account || command === verification.accountLive) return cli("account");
      if (command.includes("/app/services/codex-images.mjs ")) {
        return faults.images?.(command, selected, input) ?? { code: 0, stdout: JSON.stringify({ state: "off" }) };
      }
      if (command.includes("/app/services/model-discovery.mjs ")) {
        return faults.models?.(command) ?? (command === verification.modelChecksOff
          ? { code: 0, stdout: JSON.stringify(modelView) }
          : { code: 1, stdout: "" });
      }
      if (command === verification.signOut) return cli("sign-out", input);
      if (command === verification.disablePlan) return cli("disable-plan", input);
      if (command === verification.enablePlan) return cli("enable-plan", input);
      if (command === verification.renewalLive && !active) return { code: 1, stdout: "", stderr: "service is not running" };
      if (command === verification.renewalLive || command === verification.renewal) return renew(command, input);
      if (command === verification.runningService) return { code: 0, stdout: active ? "openai-oauth\n" : "" };
      if (command === verification.publicationState) return faults.publicationFailure ?? {
        code: 0, stdout: JSON.stringify({ Publishers: faults.publishedHostPort
          ? [{ PublishedPort: 10531, URL: "0.0.0.0" }] : [] }),
      };
      if (command === verification.models) return faults.catalogFailed
        ? { code: 1, stdout: JSON.stringify({
            status: 503, error: { code: "subscription_sharing_usage_unavailable" },
            recovery: "retry-later", requestId: "req-test",
          }) } : { code: 0, stdout: JSON.stringify({ data: [{ id: "account-model" }] }) };
      if (command === verification.stop) {
        if (faults.unknownStop) throw Object.assign(new Error("Stop outcome lost."), { remoteOutcomeUnknown: true });
        active = false;
        if (faults.loseStopAck) throw Object.assign(new Error("Stop acknowledgment lost."), { remoteOutcomeUnknown: true });
        return { code: 0, stdout: "" };
      }
      if (command === verification.legacyStatus) return { code: 0, stdout: migrationState ?? (managed ? "managed" : "absent") };
      if (command === verification.ownerPresence) return { code: 0, stdout: containerExists ? containerId : "" };
      if (command === verification.ownerImage) return !(faults.imageId ?? taggedImage) ? { code: 1, stdout: "" } : { code: 0, stdout: JSON.stringify({
        Id: faults.imageId ?? taggedImage, Config: { User: "node", WorkingDir: "/app",
          Entrypoint: ["node", "/app/gateway/openai-oauth-sidecar.mjs"], Cmd: null, ...faults.imageConfig },
      }) };
      if (command === verification.ownerContainer) return {
        code: containerExists ? 0 : 1,
        stdout: JSON.stringify({
          Id: faults.ownerContainerId ?? containerId, Name: "/n8n-openai-oauth-openai-oauth-1",
          Image: faults.containerImageId ?? containerImage, State: { Running: active, Paused: false },
          Config: { Image: "n8n-openai-oauth:local", User: "node", WorkingDir: "/app",
            Entrypoint: ["node", "/app/gateway/openai-oauth-sidecar.mjs"], Cmd: null,
            Env: Object.entries(containerService.environment).map(([key, value]) => `${key}=${value}`),
            Labels: { "com.docker.compose.project": "n8n-openai-oauth",
              "com.docker.compose.service": "openai-oauth", "io.n8n-openai-oauth.managed": "true" } },
          HostConfig: { Privileged: false, ReadonlyRootfs: true, Init: true,
            CapDrop: ["ALL"], CapAdd: null, SecurityOpt: ["no-new-privileges:true"],
            RestartPolicy: { Name: "unless-stopped" }, PidsLimit: 128, Memory: 536870912,
            NanoCpus: 1000000000, Tmpfs: { "/tmp": "size=16m,mode=1777",
              "/home/node/.local": "uid=1000,gid=1000,mode=0700" },
            PortBindings: {}, Devices: [], Binds: [], PidMode: "", IpcMode: "private",
            ...faults.hostConfig },
          Mounts: [{ Type: "bind", RW: true, Source: legacy && containerExists && !active && migrationState === "partial"
              ? `${INSTALL_ROOT}/auth` : newCompose ? `${INSTALL_ROOT}/siwc` : `${INSTALL_ROOT}/auth`,
            Destination: legacy && containerExists && !active && migrationState === "partial"
              ? "/home/node/.codex" : newCompose ? "/home/node/.relmio-siwc" : "/home/node/.codex" }],
          NetworkSettings: { Networks: { proxy: { NetworkID: containerNetwork } }, Ports: { "10531/tcp": null } },
          ...faults.container,
        }),
      };
      if (command === verification.managementConfig) return { code: 0, stdout: JSON.stringify({
        services: { "openai-oauth": newCompose
          ? { ...effectiveService(selected, verifier), ...faults.service }
          : { environment: {}, build: { context: INSTALL_ROOT },
            volumes: [{ source: `${INSTALL_ROOT}/auth`, target: "/home/node/.codex" }] } },
        networks: { "n8n-shared": { name: "proxy", external: true } },
      }) };
      if (command === verification.legacyCredential) return { code: 0, stdout: "12:34:1000:600:512:1760000000\n" };
      if (command.includes("printf none")) return { code: buildState ? 73 : 0, stdout: locked ? "1:1" : "none" };
      if (command.includes("mkdir /docker/n8n-openai-oauth/.openai-oauth-operation.lock/recovery")) {
        if (!locked || recoveryClaim) return { code: 1, stdout: "" };
        recoveryClaim = true; return { code: 0, stdout: "1:2" };
      }
      if (command.includes("mkdir /docker/n8n-openai-oauth/.openai-oauth-operation.lock/buildx")) {
        buildState = true; return { code: 0, stdout: "1:3" };
      }
      if (command.includes("&& mkdir /docker/n8n-openai-oauth/.openai-oauth-operation.lock &&")) {
        if (locked) return { code: 1, stdout: "" };
        locked = true; return { code: 0, stdout: "1:1" };
      }
      if (command.includes("\nstate=")) { buildState = false; return { code: 0, stdout: "" }; }
      if (command.endsWith("rmdir /docker/n8n-openai-oauth/.openai-oauth-operation.lock/recovery")) {
        recoveryClaim = false; return { code: 0, stdout: "" };
      }
      if (command.endsWith("rmdir /docker/n8n-openai-oauth/.openai-oauth-operation.lock")) {
        if (faults.failRelease) return { code: 1, stdout: "" };
        locked = false; return { code: 0, stdout: "" };
      }
      if (command.includes("DOCKER_BUILDKIT=1")) {
        if (faults.buildTimeout) throw Object.assign(new Error("Build deadline elapsed."), { timedOut: true, remoteOutcomeUnknown: true });
        if (faults.buildFailed) return { code: 1, stdout: "" };
        build();
      }
      // Compose replaces a container for another image or configuration. Before 5.8 it otherwise starts the
      // stopped one as it is, and Docker refuses that once the network it last joined was replaced.
      if (command.includes(" up -d ")) {
        if (faults.failStart || !taggedImage) return { code: 1, stdout: "" };
        const service = effectiveService(selected, verifier);
        if (!containerExists || command.includes(" --force-recreate ") || containerImage !== taggedImage ||
            JSON.stringify(containerService) !== JSON.stringify(service)) recreate();
        else if (containerNetwork !== currentNetwork()) {
          return { code: 1, stdout: "", stderr: `Error response from daemon: network ${containerNetwork} not found` };
        }
        active = true; containerExists = true; legacy = false;
        containerService = service;
      }
      return { code: 0, stdout: "" };
    },
  };
  return { remote, reviewedTarget: { ...identity, networkName: "proxy", containerName: "n8n",
    n8nContainerId: "e".repeat(64), networkId: "d".repeat(64) } };
}

test("reviewed VPS transfer freezes source, attests destination and never puts credentials in build context", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  const result = await installSidecar({
    remote, networkName: "proxy", registration, authBinding,
    reviewedTarget, backgroundConsent, confirmed: true,
  });
  assert.equal(result.account.registrationId, registrationId);
  assert.equal(result.account.ownership, "owned");
  assert.equal(result.account.ownerRuntimeId, runtimeId);
  assert.equal(result.models[0], "account-model");
  assert.equal(result.credentialShownOnce, true);
  assert.equal(typeof result.clientCredential, "string");
  const source = (await listRegistrations({ storageRoot: registration.storageRoot }))[0];
  assert.equal(source.ownership, "transferred");
  await assert.rejects(() => getAccessToken(registration, { runtimeId: "wizard" }));
  assert.equal(remote.uploads.some(item => item.path.endsWith("auth.json")), false);
  assert.equal(remote.uploads.some(item => Buffer.from(item.contents).includes(Buffer.from("fake-refresh-value"))), false);
  assert.equal(remote.commands.some(item => item.command.includes("docker stop n8n")), false);
  assert.equal(remote.commands.some(item => item.command.includes("10531:10531")), false);
  const transfer = remote.commands.find(item => item.command === createVerificationCommands().accept);
  assert.ok(transfer.input.includes("fake-refresh-value"));
  assert.equal(transfer.command.includes("fake-refresh-value"), false);
});

test("wrong selected account or SSH target fails before remote writes", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  for (const invalid of [
    { authBinding: { ...authBinding, generation: randomUUID() } },
    { authBinding: { ...authBinding, clientId: "oaiapp_wrong" } },
    { registration: { ...registration, registrationId: "registration_wrong" } },
    { reviewedTarget: { ...reviewedTarget, fingerprint: "SHA256:wrong" } },
  ]) await assert.rejects(() => installSidecar({
    remote, networkName: "proxy", registration, authBinding,
    reviewedTarget, backgroundConsent, confirmed: true, ...invalid,
  }));
  assert.equal(remote.uploads.length, 0);
  assert.equal(remote.commands.length, 0);
});

test("unknown SSH acceptance leaves source frozen and forbids a second export", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, rejectAccept: true });
  await assert.rejects(() => installSidecar({
    remote, networkName: "proxy", registration, authBinding,
    reviewedTarget, backgroundConsent, confirmed: true,
  }), /unresolved/i);
  const [source] = await listRegistrations({ storageRoot: registration.storageRoot });
  assert.equal(source.ownership, "handoff-pending");
  await assert.rejects(() => getAccessToken(registration, { runtimeId: "wizard" }));
  await assert.rejects(() => installSidecar({
    remote, networkName: "proxy", registration, authBinding,
    reviewedTarget, backgroundConsent, confirmed: true,
  }));
});

test("installed owner status and confirmed sign-out operate on destination after stopping only its service", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  await installSidecar({ remote, networkName: "proxy", registration, authBinding,
    reviewedTarget, backgroundConsent, confirmed: true });
  const status = await getVpsSiwcInstallationStatus({ remote, networkName: "proxy", reviewedTarget });
  assert.equal(status.state, "owned");
  assert.equal(status.account.registrationId, registrationId);
  await assert.rejects(() => manageVpsSiwcInstallation({
    remote, networkName: "proxy", reviewedTarget, registrationId,
    action: "sign-out", expectedGeneration: randomUUID(), confirmed: true,
  }));
  const result = await manageVpsSiwcInstallation({
    remote, networkName: "proxy", reviewedTarget, registrationId,
    action: "disable-plan", expectedGeneration: status.account.generation, confirmed: true,
  });
  assert.equal(result.account.planEnabled, false);
  assert.equal(result.runtimeStopped, true);
  assert.equal(result.revocation, "not-applicable");
  const stopped = await getVpsSiwcInstallationStatus({ remote, networkName: "proxy", reviewedTarget });
  assert.equal(stopped.state, "stopped");
  const inspected = await inspectStoppedVpsSiwcInstallation({
    remote, networkName: "proxy", reviewedTarget, registrationId, confirmed: true,
  });
  assert.equal(inspected.account.registrationId, registrationId);
  await assert.rejects(() => manageVpsSiwcInstallation({
    remote, networkName: "proxy", reviewedTarget, registrationId,
    action: "enable-plan", expectedGeneration: inspected.account.generation,
    confirmed: true,
  }), /consent/i);
  const enabled = await manageVpsSiwcInstallation({
    remote, networkName: "proxy", reviewedTarget, registrationId,
    action: "enable-plan", expectedGeneration: inspected.account.generation,
    backgroundConsent: true, confirmed: true,
  });
  assert.equal(enabled.account.planEnabled, true);
  assert.equal(enabled.runtimeStopped, false);
});

test("signing out a stopped VPS owner runs image revocation without starting the sidecar", async t => {
  for (const [scenario, imagesRevocation, cliResult] of [
    ["module ran", "confirmed", { code: 0, stdout: '{"state":"off","revocation":"confirmed"}' }],
    ["module absent", "unavailable", { code: 1, stdout: "", stderr: "Error: Cannot find module '/app/services/codex-images.mjs'\n" }],
    ["Docker failed", "unknown", { code: 125, stdout: "", stderr: "Error response from daemon: container failed to start" }],
    ["other Node failure", "unknown", { code: 1, stdout: "", stderr: "Error: Cannot find package 'unexpected-dependency'" }],
  ]) {
    await t.test(scenario, async t => {
      const { registration, destinationRoot, authBinding } = await fixture(t);
      const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
      const args = { remote, networkName: "proxy", reviewedTarget, registrationId, confirmed: true };
      await installSidecar({ ...args, registration, authBinding, backgroundConsent });
      const status = await getVpsSiwcInstallationStatus(args);
      const paused = await manageVpsSiwcInstallation({
        ...args, action: "disable-plan", expectedGeneration: status.account.generation,
      });
      assert.equal(paused.runtimeStopped, true);
      const start = remote.commands.length;
      remote.faults.images = command =>
        command.includes(" run --rm --no-deps -T --entrypoint node openai-oauth ") ? cliResult : { code: 1, stdout: "" };
      const result = await manageVpsSiwcInstallation({
        ...args, action: "sign-out", expectedGeneration: paused.account.generation,
      });
      assert.equal(result.account.session, "signed-out");
      assert.equal(result.runtimeStopped, true);
      assert.equal(result.imagesRevocation, imagesRevocation);
      const commands = remote.commands.slice(start).map(item => item.command);
      const image = commands.findIndex(command => command.endsWith("/app/services/codex-images.mjs sign-out"));
      const stop = commands.indexOf(createVerificationCommands().stop);
      assert.ok(stop >= 0 && image > stop);
      assert.ok(commands.every(command => !command.includes(" up -d ")));
    });
  }
});

test("VPS consent rejects an unknown or local notice before any SSH command", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  for (const consent of [
    { ...backgroundConsent, noticeVersion: "siwc-local-2026-10-04" },
    { ...backgroundConsent, noticeVersion: "unknown-notice" },
    { ...backgroundConsent, acceptedAt: "tomorrow" },
  ]) {
    await assert.rejects(() => installSidecar({
      remote, networkName: "proxy", registration, authBinding,
      reviewedTarget, backgroundConsent: consent, confirmed: true,
    }));
  }
  assert.equal(remote.commands.length, 0);
  assert.equal(remote.uploads.length, 0);
});

test("reviewed VPS replacement preserves signed-out mapping and isolates failed image revocation for retry", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  await installSidecar({
    remote, networkName: "proxy", registration, authBinding,
    reviewedTarget, backgroundConsent, confirmed: true,
  });
  const oldStatus = await getVpsSiwcInstallationStatus({
    remote, networkName: "proxy", reviewedTarget,
  });
  const images = join(destinationRoot, "codex-images");
  const revocations = [];
  if (process.platform !== "win32") {
    await mkdir(images, { mode: 0o700 });
    const now = new Date().toISOString();
    await writeFile(join(images, "session.json"), JSON.stringify({
      schemaVersion: 1, clientId: CODEX_IMAGES_CLIENT_ID, accountId: "test-account", email: "same@example.test",
      accessToken: "old-image-access", refreshToken: "old-image-refresh", accessExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      obtainedAt: now, updatedAt: now, refreshState: "ok",
    }), { mode: 0o600 });
    remote.faults.images = async (command, selected, input) => {
      let stdout = "";
      const code = await runCodexImagesCli({
        command: command.split(" ").at(-1), storageRoot: destinationRoot, registrationId: selected, input: input ? [input] : [],
        output: { write: chunk => { stdout += chunk; } },
        deps: { fetchImpl: async (url, options) => {
          revocations.push([new URL(url).pathname, JSON.parse(options.body).token]);
          return new Response(null, { status: revocations.length === 1 ? 503 : 200 });
        } },
      });
      assert.ok(![destinationRoot, "old-image", "test-account"].some(secret => stdout.includes(secret)));
      return { code, stdout };
    };
    const current = { remote, networkName: "proxy", reviewedTarget, registrationId };
    assert.equal((await getVpsCodexImagesStatus(current)).state, "signed-in");
  }
  const signedOut = await manageVpsSiwcInstallation({
    remote, networkName: "proxy", reviewedTarget, registrationId,
    action: "sign-out", expectedGeneration: oldStatus.account.generation,
    confirmed: true,
  });
  assert.equal(signedOut.account.session, "signed-out");
  const reviewed = await reviewVpsSiwcReplacement({
    remote, networkName: "proxy", reviewedTarget,
  });
  const existingBinding = {
    ...reviewed,
    ownerHostId: signedOut.account.ownerHostId,
    expectedGeneration: signedOut.account.generation,
  };
  const fresh = { storageRoot: registration.storageRoot, registrationId: "registration_vps_next" };
  const connected = await commitAuthorization({
    ...fresh, clientId: "oaiapp_vps_next", runtimeId: "wizard",
    identity: { issuer: "https://auth.openai.com", subject: randomUUID() },
    tokens: {
      access_token: "second-fake-access", refresh_token: "second-fake-refresh",
      token_type: "Bearer", expires_in: 3600,
      scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct",
    },
  });
  const enabled = await setPlanEnabled(fresh, {
    enabled: true, expectedGeneration: connected.generation,
  });
  const nextBinding = {
    registrationId: fresh.registrationId, clientId: "oaiapp_vps_next",
    generation: enabled.generation,
    ownerHostId: enabled.ownerHostId, ownerRuntimeId: enabled.ownerRuntimeId,
  };
  await assert.rejects(() => installSidecar({
    remote, networkName: "proxy", registration: fresh, authBinding: nextBinding,
    reviewedTarget, backgroundConsent, confirmed: true,
    replacementConsent: false, existingBinding,
  }));
  const installed = await installSidecar({
    remote, networkName: "proxy", registration: fresh, authBinding: nextBinding,
    reviewedTarget, backgroundConsent, confirmed: true,
    replacementConsent: true, existingBinding,
  });
  assert.equal(installed.deploymentMode, "replaced");
  assert.equal(installed.account.registrationId, fresh.registrationId);
  assert.equal(installed.account.ownerHostId, signedOut.account.ownerHostId);
  const destinationAccounts = await listRegistrations({ storageRoot: destinationRoot });
  assert.equal(destinationAccounts.find(account => account.registrationId === registrationId).session, "signed-out");
  assert.equal(destinationAccounts.find(account => account.registrationId === fresh.registrationId).ownership, "owned");
  assert.equal(remote.uploads.some(item => item.path.endsWith("auth.json")), false);
  if (process.platform !== "win32") {
    assert.equal(signedOut.imagesRevocation, "unconfirmed");
    const replacement = { remote, networkName: "proxy", reviewedTarget, registrationId: fresh.registrationId };
    const after = await getVpsCodexImagesStatus(replacement);
    assert.equal(after.revocation, "unconfirmed");
    assert.equal(after.state, "reauthorize");
    assert.equal(after.account, undefined);
    await assert.rejects(getCodexImagesLease({ storageRoot: destinationRoot, registrationId: fresh.registrationId },
      { fetchImpl: async () => assert.fail("must not refresh") }), { code: "images_reauthorize" });
    const retry = await changeVpsCodexImages({ ...replacement, expectedContainerId: after.containerId,
      revocationId: after.revocationId, action: "sign-out", confirmed: true });
    assert.equal(retry.revocation, "confirmed");
    assert.deepEqual(revocations, [["/oauth/revoke", "old-image-refresh"], ["/oauth/revoke", "old-image-refresh"]]);
    assert.equal((await getVpsCodexImagesStatus(replacement)).state, "off");
  }
});

test("reviewed self-hosted VM migration preserves old credential file offline and transfers only fresh SIWC", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, legacy: true });
  const legacyBinding = await reviewVpsLegacyMigration({
    remote, networkName: "proxy", reviewedTarget,
  });
  assert.equal(legacyBinding.authIdentity, "12:34:1000:600:512:1760000000");
  assert.equal(legacyBinding.running, true);
  const installed = await installSidecar({
    remote, networkName: "proxy", registration, authBinding, reviewedTarget,
    backgroundConsent, confirmed: true, migrationConsent: true, legacyBinding,
  });
  assert.equal(installed.deploymentMode, "migrated");
  assert.equal(installed.migratedLegacy, true);
  assert.equal(installed.legacyRetained, true);
  assert.equal(installed.account.ownerRuntimeId, runtimeId);
  assert.equal((await getVpsSiwcInstallationStatus({
    remote, networkName: "proxy", reviewedTarget,
  })).state, "owned");
  const commands = remote.commands.map(entry => entry.command);
  const verification = createVerificationCommands();
  assert.ok(commands.indexOf(verification.archiveLegacy) < commands.indexOf(verification.stop));
  assert.ok(commands.indexOf(verification.stop) < commands.indexOf(verification.accept));
  assert.ok(remote.uploads.some(item => item.path === SIWC_MIGRATED_PATH));
  assert.equal(remote.uploads.some(item => item.path.endsWith("/auth/auth.json")), false);
  assert.equal(commands.some(command => /docker (?:restart|stop) n8n\b/u.test(command)), false);
});

test("unknown VM legacy transfer retains pending marker and frozen sender without reviving old bridge", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, legacy: true, rejectAccept: true });
  const legacyBinding = await reviewVpsLegacyMigration({
    remote, networkName: "proxy", reviewedTarget,
  });
  await assert.rejects(() => installSidecar({
    remote, networkName: "proxy", registration, authBinding, reviewedTarget,
    backgroundConsent, confirmed: true, migrationConsent: true, legacyBinding,
  }), /unresolved/i);
  assert.equal((await listRegistrations({ storageRoot: registration.storageRoot }))[0].ownership, "handoff-pending");
  assert.equal((await getVpsSiwcInstallationStatus({
    remote, networkName: "proxy", reviewedTarget,
  })).state, "staged");
  assert.equal(remote.uploads.some(item => item.path === SIWC_MIGRATED_PATH), false);
});

test("provider catalog failure after transfer returns the one-time local bearer with explicit unverified state", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, catalogFailed: true });
  const installed = await installSidecar({
    remote, networkName: "proxy", registration, authBinding,
    reviewedTarget, backgroundConsent, confirmed: true,
  });
  assert.equal(installed.account.ownership, "owned");
  assert.equal(installed.credentialShownOnce, true);
  assert.equal(installed.readiness, "unverified");
  assert.deepEqual(installed.models, []);
  assert.equal(installed.catalogFailure.code, "subscription_sharing_usage_unavailable");
  assert.equal(installed.catalogFailure.status, 503);
  assert.equal(installed.catalogFailure.requestId, "req-test");
  assert.equal((await listRegistrations({ storageRoot: registration.storageRoot }))[0].ownership, "transferred");
});

test("legacy VM migration requires separate confirmation and exact old image binding before writes", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, legacy: true });
  const reviewed = await reviewVpsLegacyMigration({
    remote, networkName: "proxy", reviewedTarget,
  });
  const before = remote.commands.length;
  await assert.rejects(() => installSidecar({
    remote, networkName: "proxy", registration, authBinding, reviewedTarget,
    backgroundConsent, confirmed: true, migrationConsent: false,
    legacyBinding: reviewed,
  }));
  assert.equal(remote.commands.length, before);
  await assert.rejects(() => installSidecar({
    remote, networkName: "proxy", registration, authBinding, reviewedTarget,
    backgroundConsent, confirmed: true, migrationConsent: true,
    legacyBinding: { ...reviewed, imageId: `sha256:${"9".repeat(64)}` },
  }), /changed/i);
  assert.equal(remote.uploads.length, 0);
  assert.equal(remote.commands.some(entry => entry.command === createVerificationCommands().stop), false);
});

test("VPS install refuses missing final confirmation before SSH mutation", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  await assert.rejects(() => installSidecar({
    remote, networkName: "proxy", registration, authBinding,
    reviewedTarget, backgroundConsent, confirmed: false,
  }));
  assert.equal(remote.commands.length, 0);
  assert.equal(remote.uploads.length, 0);
});

test("VM start failure after receipt preserves one-time key and pending migration state", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, legacy: true, failStart: true });
  const legacyBinding = await reviewVpsLegacyMigration({
    remote, networkName: "proxy", reviewedTarget,
  });
  const installed = await installSidecar({
    remote, networkName: "proxy", registration, authBinding, reviewedTarget,
    backgroundConsent, confirmed: true, migrationConsent: true, legacyBinding,
  });
  assert.equal(installed.deploymentMode, "partial");
  assert.equal(installed.migrationPending, true);
  assert.equal(installed.runtimeState, "stopped");
  assert.equal(installed.hostPublication, "none");
  assert.equal(installed.readiness, "unverified");
  assert.equal(installed.runtimeFailure.recovery, "resolve-handoff");
  assert.equal(installed.account.ownership, "owned");
  assert.equal(typeof installed.clientCredential, "string");
  assert.equal((await getVpsSiwcInstallationStatus({
    remote, networkName: "proxy", reviewedTarget,
  })).state, "staged");
});

test("unexpected VPS host publication stops only owned sidecar and warns without losing one-time key", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, publishedHostPort: true });
  const result = await installSidecar({
    remote, networkName: "proxy", registration, authBinding,
    reviewedTarget, backgroundConsent, confirmed: true,
  });
  assert.equal(result.deploymentMode, "partial");
  assert.equal(result.readiness, "unverified");
  assert.equal(result.runtimeState, "stopped");
  assert.equal(result.hostPublication, "none");
  assert.match(result.runtimeFailure.error, /host port/i);
  assert.equal(typeof result.clientCredential, "string");
  assert.equal(remote.commands.some(entry => entry.command === createVerificationCommands().stop), true);
  assert.equal(remote.commands.some(entry => /docker (?:stop|restart) n8n\b/u.test(entry.command)), false);
});

async function freshRegistration(storageRoot, id, identity = { issuer: "https://auth.openai.com", subject: randomUUID() }) {
  const registration = { storageRoot, registrationId: id };
  const connected = await commitAuthorization({ ...registration,
    clientId: `oaiapp_${id}`, runtimeId: "wizard", identity,
    tokens: { access_token: "new-fake-access", refresh_token: "new-fake-refresh",
      token_type: "Bearer", expires_in: 3600,
      scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct" },
  });
  const enabled = await setPlanEnabled(registration, { enabled: true, expectedGeneration: connected.generation });
  return { registration, authBinding: {
    registrationId: id, clientId: `oaiapp_${id}`, generation: enabled.generation,
    ownerHostId: enabled.ownerHostId, ownerRuntimeId: enabled.ownerRuntimeId,
  } };
}

test("reused n8n names with changed immutable IDs reject before deployment effects", async t => {
  for (const field of ["networkId", "n8nContainerId"]) {
    await t.test(field, async t => {
      const { registration, destinationRoot, authBinding } = await fixture(t);
      const { remote, reviewedTarget } = fakeRemote({ destinationRoot, legacy: true });
      const legacyBinding = await reviewVpsLegacyMigration({ remote, networkName: "proxy", reviewedTarget });
      remote.faults[field] = "f".repeat(64);
      const before = remote.commands.length;
      await assert.rejects(() => installSidecar({
        remote, networkName: "proxy", registration, authBinding, reviewedTarget,
        backgroundConsent, confirmed: true, migrationConsent: true, legacyBinding,
      }));
      assert.equal(remote.uploads.length, 0);
      assert.equal(remote.commands.slice(before).some(item => item.command.includes(" stop ") ||
        item.command.includes("DOCKER_BUILDKIT") || item.command === createVerificationCommands().accept), false);
    });
  }
});

test("destination IDs changed after build reject before freezing or exporting source", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    const result = await exec(command, options);
    if (command.includes("DOCKER_BUILDKIT=1")) remote.faults.networkId = "f".repeat(64);
    return result;
  };
  await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
    authBinding, reviewedTarget, backgroundConsent, confirmed: true }));
  assert.equal((await readRegistration(registration)).handoff.state, "owned");
  assert.equal(remote.commands.filter(item => item.command === createVerificationCommands().accept).length, 0);
});

test("lost accepted receipt reconciles after destination refresh and reviewed n8n recreation without another export", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget: originalTarget } = fakeRemote({ destinationRoot });
  let reviewedTarget = originalTarget;
  remote.faults.loseAcceptAck = true;
  await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
    authBinding, reviewedTarget, backgroundConsent, confirmed: true }), error => error.remoteOutcomeUnknown);
  await refreshOnServer(destinationRoot);
  remote.faults.n8nContainerId = "f".repeat(64);
  reviewedTarget = { ...remote.identity, networkName: "proxy", containerName: "n8n",
    ...await reviewVpsSiwcTarget({ remote, networkName: "proxy", containerName: "n8n" }) };
  assert.equal((await getVpsSiwcInstallationStatus({ remote, networkName: "proxy", reviewedTarget })).state, "staged");
  const recovered = await reconcileVpsSiwcHandoff({ remote, networkName: "proxy",
    reviewedTarget, registration, confirmed: true });
  assert.equal(recovered.outcome, "finished");
  assert.equal(recovered.account.ownership, "transferred");
  assert.deepEqual((await readRegistration(registration)).session, {});
  const resume = await reviewVpsSiwcResume({ remote, networkName: "proxy", reviewedTarget, registrationId });
  const source = await readRegistration(registration);
  const resumed = await installSidecar({ remote, networkName: "proxy", registration,
    authBinding: { ...authBinding, generation: source.generation }, reviewedTarget,
    backgroundConsent, resume, confirmed: true });
  assert.equal(resumed.runtimeState, "running");
  assert.equal(typeof resumed.clientCredential, "string");
  assert.equal(JSON.parse(remote.files.get(SIWC_STAGING_PATH)).reviewedTarget.n8nContainerId,
    reviewedTarget.n8nContainerId);
  assert.equal(remote.commands.filter(item => item.command === createVerificationCommands().accept).length, 1);
  assert.equal((await readRegistration({ storageRoot: destinationRoot, registrationId })).session.refreshToken,
    "rotated-fake-refresh");
});

test("unaccepted frozen handoff resumes only with independently authorized fresh registration", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, rejectAccept: true });
  await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
    authBinding, reviewedTarget, backgroundConsent, confirmed: true }));
  const reconciled = await reconcileVpsSiwcHandoff({ remote, networkName: "proxy",
    reviewedTarget, registration, confirmed: true });
  assert.equal(reconciled.outcome, "not-accepted");
  assert.equal(reconciled.account.ownership, "handoff-pending");
  const fresh = await freshRegistration(registration.storageRoot, "registration_fresh_recovery");
  const resume = await reviewVpsSiwcResume({ remote, networkName: "proxy", reviewedTarget,
    registrationId: fresh.registration.registrationId });
  assert.equal(resume.stagedRegistrationId, registrationId);
  remote.faults.rejectAccept = false;
  const result = await installSidecar({ remote, networkName: "proxy", ...fresh,
    reviewedTarget, backgroundConsent, resume, confirmed: true });
  assert.equal(result.account.registrationId, fresh.registration.registrationId);
  assert.equal((await readRegistration(registration)).handoff.state, "handoff-pending");
  assert.equal(remote.commands.filter(item => item.command === createVerificationCommands().accept).length, 2);
});

test("an interrupted replacement never takes the server's earlier sign-in back, but the same ChatGPT account returns as a new one", async t => {
  const { registration, destinationRoot, installed, remote, scope } = await installedOwner(t);
  const signedOut = await manageVpsSiwcInstallation({ ...scope, action: "sign-out",
    expectedGeneration: installed.account.generation, confirmed: true });
  const consent = { backgroundConsent, confirmed: true };
  const other = await freshRegistration(registration.storageRoot, "registration_vps_other");
  remote.faults.rejectAccept = true;
  await assert.rejects(installSidecar({ ...scope, ...other, ...consent, replacementConsent: true,
    existingBinding: { ...await reviewVpsSiwcReplacement(scope), ownerHostId: signedOut.account.ownerHostId,
      expectedGeneration: signedOut.account.generation } }), { remoteOutcomeUnknown: true });
  remote.faults.rejectAccept = false;
  assert.equal((await reconcileVpsSiwcHandoff({ ...scope, registration: other.registration, confirmed: true })).outcome, "not-accepted");

  // The account that this server had first is signed in here again.
  const authBinding = await signInAgain(registration, renewedTokens);
  const files = new Map(remote.files);
  await assert.rejects(installSidecar({ ...scope, registration, authBinding, ...consent, resume: await reviewVpsSiwcResume(scope) }),
    { code: "siwc_destination_known" });
  assert.deepEqual(remote.files, files, "nothing was written");
  assert.equal((await getAccessToken(registration, { runtimeId: "wizard" })).accessToken, renewedTokens.access_token);

  const { identity } = await readRegistration(registration);
  const added = await freshRegistration(registration.storageRoot, "registration_vps_added", identity);
  const resume = await reviewVpsSiwcResume({ ...scope, registrationId: added.registration.registrationId });
  const result = await installSidecar({ ...scope, ...added, ...consent, resume });
  assert.deepEqual([result.deploymentMode, result.runtimeState], ["replaced", "running"]);
  assert.deepEqual((await listRegistrations({ storageRoot: destinationRoot })).map(account => [account.registrationId, account.session]).sort(),
    [[registrationId, "signed-out"], ["registration_vps_added", "connected"]].sort());
});

test("a server whose first start failed is finished after its account signed in here again, without a second transfer", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, failStart: true });
  const scope = { remote, networkName: "proxy", reviewedTarget, registrationId };
  const install = { ...scope, registration, backgroundConsent, confirmed: true };
  assert.equal((await installSidecar({ ...install, authBinding })).runtimeState, "stopped");
  assert.equal((await readRegistration(registration)).handoff.state, "transferred");
  remote.faults.failStart = false;

  const again = await signInAgain(registration, renewedTokens);
  const here = await readRegistration(registration);
  assert.equal(here.handoff.state, "owned");
  const result = await installSidecar({ ...install, authBinding: again, resume: await reviewVpsSiwcResume(scope) });
  assert.equal(result.runtimeState, "running");
  assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "owned");
  assert.equal(remote.commands.filter(item => item.command === createVerificationCommands().accept).length, 1);
  assert.deepEqual(await readRegistration(registration), here, "this computer keeps its own sign-in");
});

test("an account that moved to another server before is still transferred when an interrupted installation resumes", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const install = { networkName: "proxy", registration, backgroundConsent, confirmed: true };
  await installSidecar({ ...install, ...fakeRemote({ destinationRoot: `${destinationRoot}-other` }), authBinding });
  const again = await signInAgain(registration, renewedTokens);

  // This server is interrupted once its host ID is recorded, before it receives anything.
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  const { accept, host } = createVerificationCommands();
  const accepted = () => remote.commands.filter(item => item.command === accept).length;
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    const result = await exec(command, options);
    if (command === host) remote.faults.networkId = "f".repeat(64);
    return result;
  };
  await assert.rejects(installSidecar({ ...install, remote, reviewedTarget, authBinding: again }), /network changed/u);
  assert.equal(typeof JSON.parse(remote.files.get(SIWC_STAGING_PATH)).destination.hostId, "string");
  assert.equal(accepted(), 0);
  remote.exec = exec;
  delete remote.faults.networkId;

  const resume = await reviewVpsSiwcResume({ remote, networkName: "proxy", reviewedTarget, registrationId });
  const result = await installSidecar({ ...install, remote, reviewedTarget, authBinding: again, resume });
  assert.deepEqual([result.runtimeState, accepted()], ["running", 1]);
  assert.equal((await readRegistration(registration)).handoff.state, "transferred");
});

// A reviewed installation: a fresh one, one that takes over a bridge from before 0.19.0, or one for another account.
async function reviewedInstallation(t, mode) {
  let { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, legacy: mode === "migration" });
  let consent = {};
  if (mode === "migration") consent = { migrationConsent: true,
    legacyBinding: await reviewVpsLegacyMigration({ remote, networkName: "proxy", reviewedTarget }) };
  if (mode === "replacement") {
    await installSidecar({ remote, networkName: "proxy", registration, authBinding,
      reviewedTarget, backgroundConsent, confirmed: true });
    const status = await getVpsSiwcInstallationStatus({ remote, networkName: "proxy", reviewedTarget });
    const signedOut = await manageVpsSiwcInstallation({ remote, networkName: "proxy", reviewedTarget,
      registrationId, action: "sign-out", expectedGeneration: status.account.generation, confirmed: true });
    const existing = await reviewVpsSiwcReplacement({ remote, networkName: "proxy", reviewedTarget });
    consent = { replacementConsent: true, existingBinding: { ...existing,
      ownerHostId: signedOut.account.ownerHostId, expectedGeneration: signedOut.account.generation } };
    ({ registration, authBinding } = await freshRegistration(registration.storageRoot, "registration_resume_replace"));
  }
  return { registration, destinationRoot, authBinding, remote, reviewedTarget, consent };
}

test("interrupted publication resumes with current generation and reviewed deployment mode without deleting data", async t => {
  for (const mode of ["fresh", "migration", "replacement"]) await t.test(mode, async t => {
    let { registration, destinationRoot, authBinding, remote, reviewedTarget, consent } = await reviewedInstallation(t, mode);
    remote.faults.loseUploadAck = `${INSTALL_ROOT}/package.json`;
    await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
      authBinding, reviewedTarget, backgroundConsent, confirmed: true, ...consent }),
    error => error.remoteOutcomeUnknown);
    const beforeFiles = new Map(remote.files);
    const status = await getVpsSiwcInstallationStatus({ remote, networkName: "proxy", reviewedTarget });
    assert.equal(status.state, "staged");
    assert.equal(status.staging.registrationId, registration.registrationId);
    const oldGeneration = authBinding.generation;
    const disabled = await setPlanEnabled(registration, { enabled: false, expectedGeneration: oldGeneration });
    const enabled = await setPlanEnabled(registration, { enabled: true, expectedGeneration: disabled.generation });
    assert.notEqual(enabled.generation, oldGeneration);
    authBinding = { ...authBinding, generation: enabled.generation };
    const resume = await reviewVpsSiwcResume({ remote, networkName: "proxy", reviewedTarget,
      registrationId: registration.registrationId });
    assert.equal(resume.operationLockIdentity, "1:1");
    const deploymentMode = mode === "fresh" ? "installed" : mode === "migration" ? "migrated" : "replaced";
    assert.equal(resume.deploymentMode, deploymentMode);
    await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
      authBinding, reviewedTarget, backgroundConsent,
      resume: { ...resume, deploymentMode: deploymentMode === "installed" ? "migrated" : "installed" },
      confirmed: true }));
    const result = await installSidecar({ remote, networkName: "proxy", registration,
      authBinding, reviewedTarget, backgroundConsent, resume, confirmed: true });
    assert.equal(result.runtimeState, "running");
    assert.equal(result.deploymentMode, deploymentMode);
    assert.equal((await readRegistration({ storageRoot: destinationRoot,
      registrationId: registration.registrationId })).acceptedHandoff.binding.generation, enabled.generation);
    for (const path of beforeFiles.keys()) assert.ok(remote.files.has(path));
    assert.equal(remote.commands.filter(item => item.command === createVerificationCommands().accept).length,
      mode === "replacement" ? 2 : 1);
  });
});

// The first start fails its check, which leaves its container stopped. The next try writes a new key, and `fault`
// ends it before Docker recreates that container.
async function newKeyForOldContainer(t, mode, fault) {
  const { registration, authBinding, remote, reviewedTarget, consent } = await reviewedInstallation(t, mode);
  const scope = { remote, networkName: "proxy", reviewedTarget, registrationId: registration.registrationId };
  const install = { ...scope, registration, backgroundConsent, confirmed: true };
  const resume = async () => installSidecar({ ...install, resume: await reviewVpsSiwcResume(scope),
    authBinding: { ...authBinding, generation: (await readRegistration(registration)).generation } });
  remote.faults.publishedHostPort = true;
  assert.equal((await installSidecar({ ...install, authBinding, ...consent })).runtimeState, "stopped");
  remote.faults.publishedHostPort = false;
  Object.assign(remote.faults, fault);
  assert.equal((await resume()).deploymentMode, "partial");
  for (const name of Object.keys(fault)) delete remote.faults[name];
  await assert.rejects(reviewVpsSiwcReplacement({ ...scope, allowStaged: true }), /container, image, storage or execution changed/u);
  return { remote, scope, resume };
}

test("a stopped sidecar that still has an earlier key is started with the new one by the next try, without a second transfer", async t => {
  const lost = { loseUploadAck: `${INSTALL_ROOT}/docker-compose.yml` }, refused = { failStart: true };
  for (const [mode, end, fault] of [["fresh", "connection lost", lost], ["fresh", "start refused", refused],
    ["migration", "start refused", refused], ["replacement", "start refused", refused]]) await t.test(`${mode}, ${end}`, async t => {
    const { remote, scope, resume } = await newKeyForOldContainer(t, mode, fault);
    assert.equal((await resume()).runtimeState, "running");
    assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "owned");
    // A replacement counts the transfer of the account before it too.
    assert.equal(remote.commands.filter(item => item.command === createVerificationCommands().accept).length,
      mode === "replacement" ? 2 : 1);
  });
});

test("a sidecar with an earlier key is left alone when it runs, or has another image, folder or project", async t => {
  const { remote, resume } = await newKeyForOldContainer(t, "fresh", { failStart: true });
  const verification = createVerificationCommands();
  const { State, Mounts: [mount], Config } = JSON.parse((await remote.exec(verification.ownerContainer)).stdout);
  const files = new Map(remote.files);
  const from = remote.commands.length;
  for (const [difference, fields] of Object.entries({
    running: { State: { ...State, Running: true } },
    "another image": { Image: `sha256:${"9".repeat(64)}` },
    "another folder": { Mounts: [{ ...mount, Source: "/srv/foreign" }] },
    "another project": { Config: { ...Config, Labels: { ...Config.Labels, "com.docker.compose.project": "foreign" } } },
  })) {
    remote.faults.container = fields;
    await assert.rejects(resume(), /staged previous writer changed or is not stopped/u, difference);
  }
  assert.deepEqual(remote.files, files);
  assert.equal(remote.commands.slice(from).some(({ command }) => command === verification.stop || command === verification.accept ||
    command.includes("DOCKER_BUILDKIT=1") || command.includes(" up -d ")), false);
  delete remote.faults.container;
  assert.equal((await resume()).runtimeState, "running", "the same sidecar, unchanged, is taken over");
});

test("post-transfer journal, migration marker and lock failures retain committed one-time key", async t => {
  for (const fault of ["journal", "marker", "lock", "migration-lock"]) await t.test(fault, async t => {
    const { registration, destinationRoot, authBinding } = await fixture(t);
    const migrating = fault === "marker" || fault === "migration-lock";
    const { remote, reviewedTarget } = fakeRemote({ destinationRoot, legacy: migrating });
    const consent = migrating ? { migrationConsent: true,
      legacyBinding: await reviewVpsLegacyMigration({ remote, networkName: "proxy", reviewedTarget }) } : {};
    if (fault === "journal") remote.faults.failJournalStage = "transferred";
    if (fault === "marker") remote.faults.failMigratedMarker = true;
    if (fault === "lock" || fault === "migration-lock") remote.faults.failRelease = true;
    const result = await installSidecar({ remote, networkName: "proxy", registration,
      authBinding, reviewedTarget, backgroundConsent, confirmed: true, ...consent });
    assert.equal(result.deploymentMode, "partial");
    assert.equal(result.credentialShownOnce, true);
    assert.equal(typeof result.clientCredential, "string");
    assert.equal(result.finalizationFailure.recovery, "resolve-handoff");
    assert.equal(result.readiness, "unverified");
    assert.deepEqual((await readRegistration(registration)).session, {});
    assert.equal(remote.files.get(`${INSTALL_ROOT}/docker-compose.yml`).includes(Buffer.from(result.clientCredential)), false);
    assert.equal(result.migratedLegacy, undefined);
    assert.equal(result.replacedAccount, undefined);
    if (fault === "migration-lock") assert.equal(result.migrationPending, true);
  });
});

test("a changed image, execution, name, mount or network rejects management before helper or stop", async t => {
  const { installed, remote, scope } = await installedOwner(t);
  const verification = createVerificationCommands();
  const proxy = { NetworkID: "d".repeat(64) };
  const disable = () => manageVpsSiwcInstallation({ ...scope, action: "disable-plan",
    expectedGeneration: installed.account.generation, confirmed: true });
  const before = remote.commands.length;
  for (const [change, faults] of Object.entries({
    "image user": { imageConfig: { User: "root" } },
    "image folder": { imageConfig: { WorkingDir: "/tmp" } },
    "image program": { imageConfig: { Entrypoint: ["node", "/tmp/foreign.mjs"] } },
    "image command": { imageConfig: { Cmd: ["id"] } },
    "Compose command": { service: { command: ["node", "/tmp/foreign.mjs"] } },
    "container setting": { hostConfig: { ReadonlyRootfs: false } },
    "container name": { container: { Name: "/someone-else" } },
    "container mount": { container: { Mounts: [{ Type: "bind", RW: true, Source: "/srv/foreign",
      Destination: "/home/node/.relmio-siwc" }] } },
    "other network": { container: { NetworkSettings: { Networks: { other: proxy } } } },
    "second network": { container: { NetworkSettings: { Networks: { proxy, other: proxy } } } },
    "published port": { container: { NetworkSettings: { Networks: { proxy }, Ports: { "10531/tcp": [{ HostPort: "10531" }] } } } },
  })) {
    Object.assign(remote.faults, faults);
    await assert.rejects(getVpsSiwcInstallationStatus(scope), change);
    await assert.rejects(disable(), change);
    for (const fault of Object.keys(faults)) delete remote.faults[fault];
  }
  assert.equal(remote.commands.slice(before).some(({ command }) => [verification.account, verification.accountLive,
    verification.stop, verification.disablePlan].includes(command)), false);
  assert.equal((await disable()).runtimeStopped, true);
});

test("enable verification errors stop exact service and classify lost stop outcomes", async t => {
  for (const mode of ["malformed", "nonzero", "lost-ack", "unknown-stop", "crashed"]) await t.test(mode, async t => {
    const { registration, destinationRoot, authBinding } = await fixture(t);
    const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
    const installed = await installSidecar({ remote, networkName: "proxy", registration,
      authBinding, reviewedTarget, backgroundConsent, confirmed: true });
    const disabled = await manageVpsSiwcInstallation({ remote, networkName: "proxy", reviewedTarget,
      registrationId, action: "disable-plan", expectedGeneration: installed.account.generation, confirmed: true });
    const exec = remote.exec.bind(remote);
    remote.exec = async (command, options) => {
      if (command === createVerificationCommands().publicationState) {
        if (mode === "crashed") remote.faults.container = { State: { Running: false, Paused: false } };
        else remote.faults.publicationFailure = mode === "nonzero" ? { code: 1, stdout: "" }
          : { code: 0, stdout: "not-json" };
        if (mode === "lost-ack") remote.faults.loseStopAck = true;
        if (mode === "unknown-stop") remote.faults.unknownStop = true;
      }
      return exec(command, options);
    };
    const before = remote.commands.length;
    await assert.rejects(() => manageVpsSiwcInstallation({ remote, networkName: "proxy", reviewedTarget,
      registrationId, action: "enable-plan", expectedGeneration: disabled.account.generation,
      backgroundConsent: true, confirmed: true }), error => {
      assert.equal(error.runtimeState, mode === "unknown-stop" ? "unknown" : "stopped");
      assert.equal(error.remoteOutcomeUnknown === true, mode === "unknown-stop");
      return true;
    });
    assert.equal(remote.commands.slice(before).filter(item => item.command === createVerificationCommands().stop).length, 2);
  });
});

test("silent acceptance and build deadlines preserve uncertainty without automatic acceptance replay", async t => {
  for (const fault of ["silentAccept", "buildTimeout"]) await t.test(fault, async t => {
    const { registration, destinationRoot, authBinding } = await fixture(t);
    const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
    remote.faults[fault] = true;
    await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
      authBinding, reviewedTarget, backgroundConsent, confirmed: true }), error => {
      assert.equal(error.remoteOutcomeUnknown, true);
      assert.equal(error.timedOut, true);
      assert.equal(error.operationLockRetained, true);
      return true;
    });
    const accepts = remote.commands.filter(item => item.command === createVerificationCommands().accept);
    assert.equal(accepts.length, fault === "silentAccept" ? 1 : 0);
    if (accepts.length) assert.equal(accepts[0].timeoutMs, 120_000);
    const builds = remote.commands.filter(item => item.command.includes("DOCKER_BUILDKIT=1"));
    assert.equal(builds[0].timeoutMs, 1_800_000);
    await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
      authBinding, reviewedTarget, backgroundConsent, confirmed: true }));
    assert.equal(remote.commands.filter(item => item.command === createVerificationCommands().accept).length, accepts.length);
  });
});

// The guard is the remote VPS /bin/sh script. Windows paths carry backslashes and drive
// letters that a POSIX shell cannot treat as the Linux paths the guard checks.
test("legacy and replacement child links reject without changing outside inode", {
  skip: process.platform === "win32" && "the guard is a remote Linux /bin/sh script over Linux paths",
}, async t => {
  for (const flow of ["legacy", "replacement"]) for (const target of ["compose-hardlink", "asset-symlink"]) {
    await t.test(`${flow}/${target}`, async t => {
      const { registration, destinationRoot, authBinding } = await fixture(t);
      const { remote, reviewedTarget } = fakeRemote({ destinationRoot, legacy: flow === "legacy" });
      let consent;
      if (flow === "legacy") {
        consent = { migrationConsent: true,
          legacyBinding: await reviewVpsLegacyMigration({ remote, networkName: "proxy", reviewedTarget }) };
      } else {
        await installSidecar({ remote, networkName: "proxy", registration, authBinding,
          reviewedTarget, backgroundConsent, confirmed: true });
        const status = await getVpsSiwcInstallationStatus({ remote, networkName: "proxy", reviewedTarget });
        const signedOut = await manageVpsSiwcInstallation({ remote, networkName: "proxy", reviewedTarget,
          registrationId, action: "sign-out", expectedGeneration: status.account.generation, confirmed: true });
        consent = { replacementConsent: true, existingBinding: {
          ...await reviewVpsSiwcReplacement({ remote, networkName: "proxy", reviewedTarget }),
          ownerHostId: signedOut.account.ownerHostId, expectedGeneration: signedOut.account.generation,
        } };
      }
      const scratch = await mkdtemp(join(tmpdir(), "relmio-vps-links-"));
      t.after(() => rm(scratch, { recursive: true, force: true }));
      const docker = join(scratch, "docker"), root = join(docker, "n8n-openai-oauth");
      await mkdir(root, { recursive: true, mode: 0o755 });
      const outside = join(scratch, "outside");
      await writeFile(outside, "must stay unchanged", { mode: 0o600 });
      if (target === "compose-hardlink") await link(outside, join(root, "docker-compose.yml"));
      else {
        await mkdir(join(scratch, "outside-assets"), { mode: 0o755 });
        await symlink(join(scratch, "outside-assets"), join(root, "services"));
      }
      const outsideMetadata = await lstat(outside);
      const guard = SIDECAR_MANAGED_CONTEXT_GUARD.replaceAll(INSTALL_ROOT, root)
        .replaceAll("/docker ", `${docker} `);
      // Simulate root ownership only; inode type, link count and mode are real.
      const stat = `stat() { '${process.execPath}' --input-type=module -e 'import {lstatSync} from "node:fs"; const s=lstatSync(process.argv[2]); const f=process.argv[1]; console.log(f==="%u"?"0":f==="%u:%h"?"0:"+s.nlink:f==="%a"?(s.mode&511).toString(8):"invalid")' "$2" "$3"; };`;
      remote.faults.guard = async () => {
        try { await promisify(execFile)("sh", ["-c", `${stat}${guard}`]); return { code: 0, stdout: "" }; }
        catch (error) { return { code: error.code, stdout: "" }; }
      };
      const before = remote.uploads.length;
      const fresh = flow === "replacement"
        ? await freshRegistration(registration.storageRoot, "registration_link_reject")
        : { registration, authBinding };
      await assert.rejects(() => installSidecar({ remote, networkName: "proxy", ...fresh,
        reviewedTarget, backgroundConsent, confirmed: true, ...consent }));
      assert.equal(remote.uploads.length, before);
      assert.equal(await readFile(outside, "utf8"), "must stay unchanged");
      const afterMetadata = await lstat(outside);
      for (const field of ["ino", "dev", "nlink", "size", "mode", "mtimeMs", "uid", "gid"]) {
        assert.equal(afterMetadata[field], outsideMetadata[field]);
      }
      assert.equal(remote.commands.slice(-4).some(item => item.command === createVerificationCommands().stop), false);
    });
  }
});

test("installed status and controls reject changed destination IDs without rebinding", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  const installed = await installSidecar({ remote, networkName: "proxy", registration,
    authBinding, reviewedTarget, backgroundConsent, confirmed: true });
  remote.faults.n8nContainerId = "f".repeat(64);
  const before = remote.commands.length;
  await assert.rejects(() => getVpsSiwcInstallationStatus({ remote, networkName: "proxy", reviewedTarget }));
  await assert.rejects(() => inspectStoppedVpsSiwcInstallation({ remote, networkName: "proxy",
    reviewedTarget, registrationId, confirmed: true }));
  await assert.rejects(() => manageVpsSiwcInstallation({ remote, networkName: "proxy", reviewedTarget,
    registrationId, action: "sign-out", expectedGeneration: installed.account.generation, confirmed: true }));
  assert.equal(remote.commands.slice(before).some(item => item.command === createVerificationCommands().account ||
    item.command === createVerificationCommands().stop ||
    item.command === createVerificationCommands().signOut), false);
});

test("same stopped owner is re-attested before account mutation", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  const installed = await installSidecar({ remote, networkName: "proxy", registration,
    authBinding, reviewedTarget, backgroundConsent, confirmed: true });
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    const result = await exec(command, options);
    if (command === createVerificationCommands().stop) remote.faults.ownerContainerId = "f".repeat(64);
    return result;
  };
  await assert.rejects(() => manageVpsSiwcInstallation({ remote, networkName: "proxy", reviewedTarget,
    registrationId, action: "sign-out", expectedGeneration: installed.account.generation, confirmed: true }));
  assert.equal(remote.commands.some(item => item.command === createVerificationCommands().signOut), false);
  assert.equal((await readRegistration({ storageRoot: destinationRoot, registrationId })).session.refreshToken,
    "fake-refresh-value");
});

test("receipt absence cannot declare not-accepted while a one-off container remains", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  remote.faults.delayAccept = true;
  await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
    authBinding, reviewedTarget, backgroundConsent, confirmed: true }),
  error => error.remoteOutcomeUnknown === true);
  const checkpoint = Buffer.from(remote.files.get(SIWC_STAGING_PATH));
  await assert.rejects(() => reconcileVpsSiwcHandoff({ remote, networkName: "proxy",
    reviewedTarget, registration, confirmed: true }), error => error.remoteOutcomeUnknown === true);
  assert.deepEqual(remote.files.get(SIWC_STAGING_PATH), checkpoint);
  assert.equal((await readRegistration(registration)).handoff.state, "handoff-pending");
  assert.equal(remote.commands.filter(item => item.command === createVerificationCommands().accept).length, 1);
});

test("late destination acceptance blocks fresh-registration resume before Compose rewrite or export", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  remote.faults.delayAccept = true;
  await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
    authBinding, reviewedTarget, backgroundConsent, confirmed: true }));
  // The empty observed container list permits a reviewed absence snapshot;
  // the deferred boundary completes acceptance after that snapshot.
  remote.faults.activeOneOff = false;
  const absent = await reconcileVpsSiwcHandoff({ remote, networkName: "proxy",
    reviewedTarget, registration, confirmed: true });
  assert.equal(absent.outcome, "not-accepted");
  const fresh = await freshRegistration(registration.storageRoot, "registration_late_acceptance");
  const resume = await reviewVpsSiwcResume({ remote, networkName: "proxy", reviewedTarget,
    registrationId: fresh.registration.registrationId });
  await remote.completeDelayedAcceptance();
  const compose = Buffer.from(remote.files.get(`${INSTALL_ROOT}/docker-compose.yml`));
  const before = remote.uploads.length;
  await assert.rejects(() => installSidecar({ remote, networkName: "proxy", ...fresh,
    reviewedTarget, backgroundConsent, resume, confirmed: true }));
  assert.deepEqual(remote.files.get(`${INSTALL_ROOT}/docker-compose.yml`), compose);
  assert.equal(remote.uploads.length, before);
  assert.equal((await readRegistration(fresh.registration)).handoff.state, "owned");
  assert.equal((await readRegistration(registration)).handoff.state, "handoff-pending");
  assert.equal(remote.commands.filter(item => item.command === createVerificationCommands().accept).length, 1);
  const recovered = await reconcileVpsSiwcHandoff({ remote, networkName: "proxy",
    reviewedTarget, registration, confirmed: true });
  assert.equal(recovered.outcome, "finished");
});

// A later visit reviews the server and n8n again.
const revisit = async ({ remote, ...scope }) => ({ ...scope, remote, reviewedTarget: { ...remote.identity,
  networkName: "proxy", containerName: "n8n",
  ...await reviewVpsSiwcTarget({ remote, networkName: "proxy", containerName: "n8n" }) } });

test("complete installed owner stays manageable after Docker, its owner or a new address changed what Relmio recorded", async t => {
  const id = "f".repeat(64);
  const rebuilt = true;
  for (const [change, apply, updateOffered = false] of [
    ["n8n recreated", ({ faults }) => { faults.n8nContainerId = id; }],
    ["n8n, its network and the sidecar recreated", ({ faults, outside }) => {
      Object.assign(faults, { n8nContainerId: id, networkId: id });
      outside.recreate();
    }],
    ["other SSH sign-in", ({ identity }) => Object.assign(identity, { authentication: "password", username: "ubuntu",
      privilege: "sudo-n", loginUid: 1000 })],
    ["other address", ({ identity }) => Object.assign(identity, { host: "vps.example.test", port: 2222 })],
    ["sidecar recreated", ({ outside }) => outside.recreate()],
    ["image rebuilt and started", ({ outside }) => { outside.rebuild(); outside.recreate(); }, rebuilt],
    ["image rebuilt, not started", ({ outside }) => outside.rebuild(), rebuilt],
    ["image rebuilt twice, started once", ({ outside }) => { outside.rebuild(); outside.recreate(); outside.rebuild(); }, rebuilt],
  ]) await t.test(change, async t => {
    const owner = await renewableOwner(t);
    apply(owner.remote);
    const scope = await revisit(owner.scope);
    const manage = async (action, fields) => manageVpsSiwcInstallation({ ...scope, action, confirmed: true,
      expectedGeneration: (await owner.record()).generation, ...fields });
    const status = async () => {
      const { state, runtimeUpdateAvailable, rebuilt } = await getVpsSiwcInstallationStatus(scope);
      return [state, runtimeUpdateAvailable, rebuilt];
    };
    const renew = async () => {
      await owner.renew({ connection: await readVpsSiwcConnection(scope), reviewedTarget: scope.reviewedTarget });
      assert.equal((await owner.record()).session.refreshToken, "fake-renewed-refresh");
    };
    const foreign = updateOffered || undefined;
    assert.deepEqual(await status(), ["owned", updateOffered, foreign]);
    if (!foreign) await renew();
    assert.equal((await manage("disable-plan")).runtimeStopped, true);
    assert.deepEqual(await status(), ["stopped", undefined, foreign]);
    if (updateOffered) {
      const compose = owner.remote.files.get(`${INSTALL_ROOT}/docker-compose.yml`);
      const review = await reviewVpsSiwcRuntimeUpdate(scope);
      assert.equal(review.rebuildRequired, true);
      await updateVpsSiwcRuntime({ ...scope, review, confirmed: true });
      assert.deepEqual(await status(), ["stopped", undefined, undefined], "Relmio's own build, still paused");
      assert.deepEqual(owner.remote.files.get(`${INSTALL_ROOT}/docker-compose.yml`), compose, "with the same key");
    }
    assert.equal((await manage("enable-plan", { backgroundConsent: true })).runtimeStopped, false);
    assert.deepEqual(await status(), ["owned", false, undefined]);
    assert.equal((await reviewVpsSiwcRuntimeUpdate(scope)).rebuildRequired, false);
    if (foreign) await renew();
    const signedOut = await manage("sign-out");
    assert.deepEqual([signedOut.account.session, signedOut.runtimeStopped], ["signed-out", true]);
  });
});

// Whoever rebuilt the image may be gone, but what they built still runs. It gets no credential that it does not hold yet.
test("a sidecar that was rebuilt outside Relmio gets no new sign-in and is not started before its update", async t => {
  const { renewal, renewalLive, imagesLoginStart, account: readAccount, startOwner } = createVerificationCommands();
  for (const [left, action, runtimeState] of [
    ["running", undefined, "running"], ["paused", "disable-plan", "stopped"], ["signed out", "sign-out", "stopped"],
  ]) await t.test(left, async t => {
    const { remote, scope, since, record, renew } = await renewableOwner(t);
    if (action) {
      await manageVpsSiwcInstallation({ ...scope, action, confirmed: true, expectedGeneration: (await record()).generation });
    }
    const connection = await readVpsSiwcConnection(scope);
    const before = await record();
    remote.outside.rebuild();
    remote.outside.recreate();
    const { containerId } = await reviewVpsSiwcReplacement(scope);
    const start = remote.commands.length;
    const updateFirst = { message: /rebuilt outside Relmio. Update it first/u };
    await assert.rejects(readVpsSiwcConnection(scope), updateFirst);
    await assert.rejects(renew({ connection }), updateFirst, "also when it was rebuilt during the sign-in");
    if (action) {
      await assert.rejects(inspectStoppedVpsSiwcInstallation({ ...scope, confirmed: true }), updateFirst);
      await assert.rejects(manageVpsSiwcInstallation({ ...scope, action: "enable-plan", backgroundConsent: true,
        confirmed: true, expectedGeneration: before.generation }), updateFirst);
    } else {
      await assert.rejects(changeVpsCodexImages({ ...scope, action: "login-start", expectedContainerId: containerId,
        confirmed: true }), updateFirst);
    }
    assert.deepEqual(since(start).filter(command =>
      [renewal, renewalLive, imagesLoginStart, readAccount, startOwner].includes(command)), []);
    assert.equal(remote.commands.slice(start).some(item => item.input), false, "no token was sent");
    assert.deepEqual(await record(), before);

    const updated = await updateVpsSiwcRuntime({ ...scope, review: await reviewVpsSiwcRuntimeUpdate(scope), confirmed: true });
    assert.deepEqual([updated.runtimeState, updated.keyChanged], [runtimeState, false], "as it was left");
    assert.deepEqual(await record(), before, "with the same sign-in");
    assert.equal((await renew()).account.session, "connected");
    const status = await getVpsSiwcInstallationStatus(scope);
    assert.deepEqual([status.state, status.runtimeUpdateAvailable, status.rebuilt], ["owned", false, undefined]);
  });
});

test("a stopped sidecar on Relmio's own build is still not updated, and a failed build for a rebuilt one can be finished", async t => {
  const { remote, scope, pause } = await renewableOwner(t);
  await pause();
  await assert.rejects(reviewVpsSiwcRuntimeUpdate(scope, changed), /Turn plan use back on/u);
  remote.outside.rebuild();
  const review = await reviewVpsSiwcRuntimeUpdate(scope);
  remote.faults.buildFailed = true;
  await assert.rejects(updateVpsSiwcRuntime({ ...scope, review, confirmed: true }));
  remote.faults.buildFailed = false;
  assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "updating");
  const again = await reviewVpsSiwcRuntimeUpdate(scope);
  assert.equal(again.continuing, true);
  assert.equal((await updateVpsSiwcRuntime({ ...scope, review: again, confirmed: true })).runtimeState, "stopped");
  const status = await getVpsSiwcInstallationStatus(scope);
  assert.deepEqual([status.state, status.rebuilt], ["stopped", undefined]);
});

test("a paused sidecar whose network was recreated can be inspected and starts on the current one", async t => {
  for (const start of ["plan use", "new sign-in"]) await t.test(start, async t => {
    const { remote, renew, pause, scope: installed } = await renewableOwner(t);
    await pause();
    Object.assign(remote.faults, { n8nContainerId: "f".repeat(64), networkId: "f".repeat(64) });
    const scope = await revisit(installed);
    assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "stopped");
    const { account } = await inspectStoppedVpsSiwcInstallation({ ...scope, confirmed: true });
    if (start === "new sign-in") {
      await renew({ connection: await readVpsSiwcConnection(scope), reviewedTarget: scope.reviewedTarget });
    } else await manageVpsSiwcInstallation({ ...scope, action: "enable-plan", backgroundConsent: true,
      expectedGeneration: account.generation, confirmed: true });
    const status = await getVpsSiwcInstallationStatus(scope);
    assert.deepEqual([status.state, status.runtimeUpdateAvailable, status.account.planEnabled], ["owned", false, true]);
  });
});

test("another server, and a running sidecar outside n8n's network, are refused for a complete installation", async t => {
  const { remote, scope: installed } = await installedOwner(t);
  remote.faults.networkId = "f".repeat(64);
  await assert.rejects(getVpsSiwcInstallationStatus(await revisit(installed)), /container, image, storage or execution changed/u);
  delete remote.faults.networkId;
  remote.identity.fingerprint = "SHA256:another-host-fingerprint";
  await assert.rejects(getVpsSiwcInstallationStatus(await revisit(installed)), /staging owner or reviewed destination changed/u);
});

test("an unfinished installation is resumed at another address and on a recreated network", async t => {
  for (const [stopped, fault] of Object.entries({
    "before the transfer": { loseUploadAck: `${INSTALL_ROOT}/package.json` },
    "after it, with a stopped sidecar": { publishedHostPort: true },
  })) await t.test(stopped, async t => {
    const { registration, destinationRoot, authBinding } = await fixture(t);
    const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
    const install = { registration, authBinding, backgroundConsent, confirmed: true };
    Object.assign(remote.faults, fault);
    const first = await installSidecar({ ...install, remote, networkName: "proxy", reviewedTarget }).catch(error => error);
    assert.ok(first.remoteOutcomeUnknown || first.runtimeState === "stopped");
    delete remote.faults.publishedHostPort;
    Object.assign(remote.identity, { host: "vps.example.test", port: 2222 });
    Object.assign(remote.faults, { n8nContainerId: "f".repeat(64), networkId: "f".repeat(64) });
    const scope = await revisit({ remote, networkName: "proxy", registrationId });
    assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "staged");
    const { generation } = await readRegistration(registration);
    const result = await installSidecar({ ...install, ...scope, authBinding: { ...authBinding, generation },
      resume: await reviewVpsSiwcResume(scope) });
    assert.equal(result.runtimeState, "running");
    assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "owned");
  });
});

test("an unfinished installation still needs the exact image and container it recorded", async t => {
  const { remote, scope } = await installedOwner(t);
  const recorded = JSON.parse(remote.files.get(SIWC_STAGING_PATH));
  remote.files.set(SIWC_STAGING_PATH, Buffer.from(JSON.stringify({ ...recorded, stage: "transferred" })));
  const review = () => reviewVpsSiwcReplacement({ ...scope, allowStaged: true });
  const other = `sha256:${"9".repeat(64)}`;
  for (const faults of [{ ownerContainerId: "f".repeat(64) }, { imageId: other }, { containerImageId: other },
    { imageId: other, containerImageId: other }]) {
    Object.assign(remote.faults, faults);
    await assert.rejects(review(), JSON.stringify(Object.keys(faults)));
    for (const fault of Object.keys(faults)) delete remote.faults[fault];
  }
  assert.deepEqual([(await review()).containerId, (await review()).imageId], [recorded.containerId, recorded.imageId]);
});

test("an account is replaced on a sidecar whose image was rebuilt outside Relmio", async t => {
  for (const started of [true, false]) await t.test(started ? "and started" : "but not started", async t => {
    const { registration, installed, remote, scope } = await installedOwner(t);
    remote.outside.rebuild();
    if (started) remote.outside.recreate();
    const signedOut = await manageVpsSiwcInstallation({ ...scope, action: "sign-out",
      expectedGeneration: installed.account.generation, confirmed: true });
    const next = await freshRegistration(registration.storageRoot, "registration_vps_next");
    const result = await installSidecar({ ...scope, ...next, backgroundConsent, confirmed: true, replacementConsent: true,
      existingBinding: { ...await reviewVpsSiwcReplacement(scope), ownerHostId: signedOut.account.ownerHostId,
        expectedGeneration: signedOut.account.generation } });
    assert.deepEqual([result.deploymentMode, result.runtimeState], ["replaced", "running"]);
    const status = await getVpsSiwcInstallationStatus(scope);
    assert.deepEqual([status.state, status.registrationId, status.runtimeUpdateAvailable],
      ["owned", "registration_vps_next", true]);
  });
});

test("an account is replaced on a server that was migrated from a bridge before 0.19.0", async t => {
  const { registration, installed, remote, scope } = await installedOwner(t);
  // The old bridge's program stays in the managed folder after its migration.
  const leftover = `${INSTALL_ROOT}/openai-oauth-sidecar.mjs`;
  remote.files.set(leftover, Buffer.from("// the old bridge\n"));
  const journal = JSON.parse(remote.files.get(SIWC_STAGING_PATH));
  journal.deploymentMode = "migrated";
  journal.previousFiles = { ...journal.previousFiles,
    [leftover]: createHash("sha256").update(remote.files.get(leftover)).digest("hex") };
  remote.files.set(SIWC_STAGING_PATH, Buffer.from(JSON.stringify(journal)));
  const signedOut = await manageVpsSiwcInstallation({ ...scope, action: "sign-out",
    expectedGeneration: installed.account.generation, confirmed: true });
  const next = await freshRegistration(registration.storageRoot, "registration_vps_next");
  const result = await installSidecar({ ...scope, ...next, backgroundConsent, confirmed: true, replacementConsent: true,
    existingBinding: { ...await reviewVpsSiwcReplacement(scope), ownerHostId: signedOut.account.ownerHostId,
      expectedGeneration: signedOut.account.generation } });
  assert.deepEqual([result.deploymentMode, result.runtimeState], ["replaced", "running"]);
  assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "owned");
  remote.files.set(leftover, Buffer.from("// changed since\n"));
  await assert.rejects(getVpsSiwcInstallationStatus(scope), /file changed/u);
});

const runtimeVariant = label => ({ async collectAssets() {
  const assets = await collectSiwcRuntimeAssets();
  const [first, ...rest] = assets.files;
  return { ...assets, files: [
    { ...first, contents: Buffer.concat([first.contents, Buffer.from(`\n// ${label}\n`)]) }, ...rest,
  ] };
} });
const changed = runtimeVariant("updated runtime");

async function installedOwner(t) {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  const installed = await installSidecar({ remote, networkName: "proxy", registration,
    authBinding, reviewedTarget, backgroundConsent, confirmed: true });
  return { registration, destinationRoot, authBinding, installed, remote,
    scope: { remote, networkName: "proxy", reviewedTarget, registrationId } };
}

test("reviewed runtime update rebuilds and recreates only the owned sidecar and keeps key and session", async t => {
  const { destinationRoot, installed, remote, scope } = await installedOwner(t);
  const verification = createVerificationCommands();
  assert.equal((await getVpsSiwcInstallationStatus(scope)).runtimeUpdateAvailable, false);
  assert.equal((await getVpsSiwcInstallationStatus(scope, changed)).runtimeUpdateAvailable, true);
  const review = await reviewVpsSiwcRuntimeUpdate(scope, changed);
  const [{ path: changedPath }] = (await collectSiwcRuntimeAssets()).files;
  assert.deepEqual(review.changedFiles, [changedPath]);
  assert.equal(review.rebuildRequired, true);
  assert.equal(review.continuing, false);
  const compose = Buffer.from(remote.files.get(`${INSTALL_ROOT}/docker-compose.yml`));
  const commandsBefore = remote.commands.length;
  const uploadsBefore = remote.uploads.length;
  const result = await updateVpsSiwcRuntime({ ...scope, review, confirmed: true }, changed);
  assert.equal(result.runtimeState, "running");
  assert.equal(result.keyChanged, false);
  assert.equal(result.account.registrationId, registrationId);
  assert.notEqual(result.imageId, review.imageId);
  assert.notEqual(result.containerId, review.containerId);
  assert.equal(JSON.stringify(result).includes(installed.clientCredential), false);
  assert.deepEqual(remote.files.get(`${INSTALL_ROOT}/docker-compose.yml`), compose);
  assert.deepEqual(remote.files.get(`${INSTALL_ROOT}/${changedPath}`), (await changed.collectAssets()).files[0].contents);
  assert.equal(remote.uploads.slice(uploadsBefore).some(item => item.path.endsWith("/docker-compose.yml") ||
    item.path.startsWith(`${INSTALL_ROOT}/siwc`)), false);
  const applied = remote.commands.slice(commandsBefore);
  const commands = applied.map(item => item.command);
  for (const forbidden of [verification.accept, verification.host, verification.receipt, verification.account]) {
    assert.equal(commands.includes(forbidden), false);
  }
  assert.equal(applied.some(item => item.input?.includes("fake-refresh-value")), false);
  assert.equal(commands.some(command => /docker (?:restart|stop|rm) n8n\b|10531:10531/u.test(command)), false);
  const stopAt = commands.indexOf(verification.stop);
  assert.ok(stopAt >= 0 && stopAt < commands.findIndex(command => command.includes(" up -d ")));
  const status = await getVpsSiwcInstallationStatus(scope, changed);
  assert.equal(status.state, "owned");
  assert.equal(status.runtimeUpdateAvailable, false);
  assert.equal((await readRegistration({ storageRoot: destinationRoot, registrationId })).session.refreshToken,
    "fake-refresh-value");
});

test("runtime update review of a current install needs no rebuild and its apply is refused", async t => {
  const { remote, scope } = await installedOwner(t);
  const review = await reviewVpsSiwcRuntimeUpdate(scope);
  assert.equal(review.rebuildRequired, false);
  assert.deepEqual(review.changedFiles, []);
  const commandsBefore = remote.commands.length;
  const uploadsBefore = remote.uploads.length;
  await assert.rejects(() => updateVpsSiwcRuntime({ ...scope, review, confirmed: true }));
  assert.equal(remote.commands.length, commandsBefore);
  assert.equal(remote.uploads.length, uploadsBefore);
});

test("runtime update refuses unconfirmed, stale, mismatched or stopped owners before any write", async t => {
  const { installed, remote, scope } = await installedOwner(t);
  const review = await reviewVpsSiwcRuntimeUpdate(scope, changed);
  await assert.rejects(() => reviewVpsSiwcRuntimeUpdate({ ...scope, registrationId: "registration_other" }, changed));
  const commandsBefore = remote.commands.length;
  const uploadsBefore = remote.uploads.length;
  for (const invalid of [{ confirmed: false }, { registrationId: "registration_other" },
    { review: { ...review, rebuildRequired: false } }]) {
    await assert.rejects(() => updateVpsSiwcRuntime({ ...scope, review, confirmed: true, ...invalid }, changed));
  }
  // This Relmio version's runtime files must be the ones reviewed.
  await assert.rejects(() => updateVpsSiwcRuntime({ ...scope, review, confirmed: true }));
  assert.equal(remote.commands.length, commandsBefore);
  await assert.rejects(() => updateVpsSiwcRuntime({ ...scope, confirmed: true,
    review: { ...review, checkpointSha256: "0".repeat(64) } }, changed));
  await manageVpsSiwcInstallation({ ...scope, action: "disable-plan",
    expectedGeneration: installed.account.generation, confirmed: true });
  await assert.rejects(() => reviewVpsSiwcRuntimeUpdate(scope, changed));
  await assert.rejects(() => updateVpsSiwcRuntime({ ...scope, review, confirmed: true }, changed));
  assert.equal(remote.uploads.length, uploadsBefore);
  assert.equal(remote.commands.slice(commandsBefore).some(item => item.command.includes("DOCKER_BUILDKIT=1") ||
    item.command.includes(" up -d ")), false);
});

test("interrupted runtime update start stays updating, refuses generic resume and finishes from a new review", async t => {
  const modes = { start: { failStart: true }, verification: { publishedHostPort: true },
    "unknown-stop": { publishedHostPort: true } };
  for (const [mode, faults] of Object.entries(modes)) await t.test(mode, async t => {
    const { registration, authBinding, remote, scope } = await installedOwner(t);
    const uncertain = mode === "unknown-stop";
    const review = await reviewVpsSiwcRuntimeUpdate(scope, changed);
    Object.assign(remote.faults, faults);
    const exec = remote.exec.bind(remote);
    // Only the stop of the started, unverified sidecar loses its outcome.
    if (uncertain) remote.exec = async (command, options) => {
      if (command === createVerificationCommands().publicationState) remote.faults.unknownStop = true;
      return exec(command, options);
    };
    await assert.rejects(() => updateVpsSiwcRuntime({ ...scope, review, confirmed: true }, changed), error => {
      assert.equal(error.recovery, "review-again");
      assert.equal(error.runtimeState, uncertain ? "unknown" : "stopped");
      assert.equal(error.hostPublication, uncertain ? "unknown" : "none");
      assert.equal(error.remoteOutcomeUnknown === true, uncertain);
      return true;
    });
    remote.exec = exec;
    for (const fault of [...Object.keys(faults), "unknownStop"]) remote.faults[fault] = false;
    const status = await getVpsSiwcInstallationStatus(scope);
    assert.equal(status.state, "updating");
    await assert.rejects(() => reviewVpsSiwcResume(scope));
    const uploadsBefore = remote.uploads.length;
    await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration, authBinding,
      reviewedTarget: scope.reviewedTarget, backgroundConsent, confirmed: true,
      resume: { ...status.staging, deploymentMode: "installed" } }));
    assert.equal(remote.uploads.length, uploadsBefore);
    const next = await reviewVpsSiwcRuntimeUpdate(scope, changed);
    assert.equal(next.continuing, true);
    assert.equal(next.rebuildRequired, true);
    assert.equal(next.operationLockIdentity !== undefined, uncertain);
    const result = await updateVpsSiwcRuntime({ ...scope, review: next, confirmed: true }, changed);
    assert.equal(result.runtimeState, "running");
    const finished = await getVpsSiwcInstallationStatus(scope, changed);
    assert.equal(finished.state, "owned");
    assert.equal(finished.runtimeUpdateAvailable, false);
  });
});

test("an interrupted runtime update is finished after n8n's network was replaced", async t => {
  const { remote, scope: installed } = await installedOwner(t);
  const review = await reviewVpsSiwcRuntimeUpdate(installed, changed);
  // The new container started, was not verified and is stopped again. n8n is recreated before the owner returns.
  remote.faults.publishedHostPort = true;
  await assert.rejects(updateVpsSiwcRuntime({ ...installed, review, confirmed: true }, changed), { runtimeState: "stopped" });
  delete remote.faults.publishedHostPort;
  Object.assign(remote.faults, { n8nContainerId: "f".repeat(64), networkId: "f".repeat(64) });
  const scope = await revisit(installed);
  const next = await reviewVpsSiwcRuntimeUpdate(scope, changed);
  assert.equal(next.continuing, true);
  await updateVpsSiwcRuntime({ ...scope, review: next, confirmed: true }, changed);
  const { state, runtimeUpdateAvailable } = await getVpsSiwcInstallationStatus(scope, changed);
  assert.deepEqual([state, runtimeUpdateAvailable], ["owned", false]);
});

test("runtime update interrupted before its built journal is finished by a rebuilding continuation", async t => {
  const { remote, scope } = await installedOwner(t);
  const verification = createVerificationCommands();
  const review = await reviewVpsSiwcRuntimeUpdate(scope, changed);
  remote.faults.failJournalStage = "built";
  const before = remote.commands.length;
  await assert.rejects(() => updateVpsSiwcRuntime({ ...scope, review, confirmed: true }, changed));
  const attempted = remote.commands.slice(before).map(item => item.command);
  assert.equal(attempted.filter(command => command.includes("DOCKER_BUILDKIT=1")).length, 1);
  assert.equal(attempted.some(command => command === verification.stop || command === verification.accountLive ||
    command.includes(" up -d ")), false);
  remote.faults.failJournalStage = undefined;
  const status = await getVpsSiwcInstallationStatus(scope);
  assert.equal(status.state, "updating");
  assert.equal(status.staging.stage, "context");
  const next = await reviewVpsSiwcRuntimeUpdate(scope, changed);
  assert.equal(next.continuing, true);
  assert.equal(next.containerId, review.containerId);
  const resumedAt = remote.commands.length;
  const result = await updateVpsSiwcRuntime({ ...scope, review: next, confirmed: true }, changed);
  const resumed = remote.commands.slice(resumedAt).map(item => item.command);
  assert.equal(resumed.filter(command => command.includes("DOCKER_BUILDKIT=1")).length, 1);
  assert.ok(resumed.includes(verification.stop));
  assert.equal(result.runtimeState, "running");
  assert.notEqual(result.containerId, review.containerId);
  assert.equal((await getVpsSiwcInstallationStatus(scope, changed)).runtimeUpdateAvailable, false);
});

test("non-transferred resume from built rebuilds changed runtime files and records the new image", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    const result = await exec(command, options);
    if (command.includes("DOCKER_BUILDKIT=1")) remote.faults.networkId = "f".repeat(64);
    return result;
  };
  await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
    authBinding, reviewedTarget, backgroundConsent, confirmed: true }));
  remote.exec = exec;
  delete remote.faults.networkId;
  const staged = JSON.parse(remote.files.get(SIWC_STAGING_PATH));
  assert.equal(staged.stage, "built");
  const resume = await reviewVpsSiwcResume({ remote, networkName: "proxy", reviewedTarget, registrationId });
  const commandsBefore = remote.commands.length;
  const uploadsBefore = remote.uploads.length;
  const result = await installSidecar({ remote, networkName: "proxy", registration, authBinding,
    reviewedTarget, backgroundConsent, resume, confirmed: true }, changed);
  assert.equal(result.runtimeState, "running");
  assert.equal(remote.commands.slice(commandsBefore).filter(item => item.command.includes("DOCKER_BUILDKIT=1")).length, 1);
  const uploads = remote.uploads.slice(uploadsBefore);
  const context = uploads.findIndex(item => item.path === SIWC_STAGING_PATH &&
    JSON.parse(String(item.contents)).stage === "context");
  assert.ok(context >= 0 && context < uploads.findIndex(item => item.path !== SIWC_STAGING_PATH));
  assert.equal(JSON.parse(String(uploads[context].contents)).imageId, undefined);
  const finished = JSON.parse(remote.files.get(SIWC_STAGING_PATH));
  assert.notEqual(finished.imageId, staged.imageId);
  assert.equal(finished.imageId, JSON.parse((await exec(createVerificationCommands().ownerImage)).stdout).Id);
  assert.notEqual(finished.imageSourceSha256, staged.imageSourceSha256);
  assert.equal((await getVpsSiwcInstallationStatus({ remote, networkName: "proxy", reviewedTarget },
    changed)).runtimeUpdateAvailable, false);
});

test("runtime update continuation keeps files left by an earlier interrupted attempt attestable", async t => {
  const { remote, scope } = await installedOwner(t);
  const first = runtimeVariant("first attempt"), second = runtimeVariant("second attempt");
  const [, laterAsset] = (await collectSiwcRuntimeAssets()).files;
  const review = await reviewVpsSiwcRuntimeUpdate(scope, first);
  // The first attempt publishes its changed asset, then stops at the next upload.
  remote.faults.failUpload = `${INSTALL_ROOT}/${laterAsset.path}`;
  await assert.rejects(() => updateVpsSiwcRuntime({ ...scope, review, confirmed: true }, first));
  const retry = await reviewVpsSiwcRuntimeUpdate(scope, second);
  assert.equal(retry.continuing, true);
  // The continuation stops before replacing the first attempt's asset.
  remote.faults.failUpload = `${INSTALL_ROOT}/Dockerfile`;
  await assert.rejects(() => updateVpsSiwcRuntime({ ...scope, review: retry, confirmed: true }, second));
  assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "updating");
  const last = await reviewVpsSiwcRuntimeUpdate(scope, second);
  const result = await updateVpsSiwcRuntime({ ...scope, review: last, confirmed: true }, second);
  assert.equal(result.runtimeState, "running");
  assert.equal((await getVpsSiwcInstallationStatus(scope, second)).runtimeUpdateAvailable, false);
});

test("confirmed runtime build failure keeps the running previous sidecar installed; an uncertain one stays updating", async t => {
  for (const mode of ["confirmed", "uncertain"]) await t.test(mode, async t => {
    const { installed, remote, scope } = await installedOwner(t);
    const review = await reviewVpsSiwcRuntimeUpdate(scope, changed);
    const fault = mode === "confirmed" ? "buildFailed" : "buildTimeout";
    remote.faults[fault] = true;
    await assert.rejects(() => updateVpsSiwcRuntime({ ...scope, review, confirmed: true }, changed), error => {
      assert.equal(error.remoteOutcomeUnknown === true, mode === "uncertain");
      if (mode === "confirmed") {
        assert.equal(error.recovery, "review-again");
        assert.equal(error.runtimeState, "running");
      }
      return true;
    });
    remote.faults[fault] = false;
    const status = await getVpsSiwcInstallationStatus(scope, changed);
    if (mode === "uncertain") {
      assert.equal(status.state, "updating");
      return;
    }
    assert.equal(status.state, "owned");
    assert.equal(status.runtimeUpdateAvailable, true);
    const owner = await reviewVpsSiwcReplacement(scope);
    assert.deepEqual([owner.containerId, owner.imageId, owner.running], [review.containerId, review.imageId, true]);
    const again = await reviewVpsSiwcRuntimeUpdate(scope, changed);
    assert.equal(again.continuing, false);
    assert.equal(again.rebuildRequired, true);
    const disabled = await manageVpsSiwcInstallation({ ...scope, action: "disable-plan",
      expectedGeneration: installed.account.generation, confirmed: true });
    assert.equal(disabled.runtimeStopped, true);
  });
});

test("a failed build keeps the running sidecar installed and the update offered, and only another builder's image is called rebuilt", async t => {
  const verification = createVerificationCommands();
  const rebuildOutside = ({ remote }) => { remote.outside.rebuild(); remote.outside.recreate(); };
  // Relmio builds its image, then loses the server before the old container stops.
  const interruptUpdate = async ({ remote, scope }, assets) => {
    const review = await reviewVpsSiwcRuntimeUpdate(scope, assets);
    const exec = remote.exec.bind(remote);
    remote.exec = async (command, options) => command === verification.ownerPresence
      ? { code: 1, stdout: "" } : exec(command, options);
    await assert.rejects(updateVpsSiwcRuntime({ ...scope, review, confirmed: true }, assets));
    remote.exec = exec;
    assert.equal((await getVpsSiwcInstallationStatus(scope)).staging.stage, "built");
  };
  for (const [last, prepare, rebuilt, assets] of [
    ["rebuilt outside Relmio and started", rebuildOutside, true],
    ["rebuilt outside Relmio, not started", ({ remote }) => remote.outside.rebuild(), true],
    ["rebuilt outside Relmio, then built by an interrupted Relmio update", async owner => {
      rebuildOutside(owner);
      await interruptUpdate(owner);
    }, true],
    ["built by an interrupted Relmio update", owner => interruptUpdate(owner, changed), undefined, changed],
    ["built by an interrupted update of Relmio 0.26.2, which did not record the image before it", async owner => {
      await interruptUpdate(owner, changed);
      const { previousImageId, ...journal } = JSON.parse(owner.remote.files.get(SIWC_STAGING_PATH));
      assert.equal(typeof previousImageId, "string");
      owner.remote.files.set(SIWC_STAGING_PATH, Buffer.from(JSON.stringify(journal)));
    }, undefined, changed],
  ]) await t.test(last, async t => {
    const owner = await installedOwner(t);
    const { remote, scope } = owner;
    await prepare(owner);
    const running = JSON.parse((await remote.exec(verification.ownerContainer)).stdout).Id;
    remote.faults.buildFailed = true;
    const review = await reviewVpsSiwcRuntimeUpdate(scope, assets);
    await assert.rejects(updateVpsSiwcRuntime({ ...scope, review, confirmed: true }, assets),
      { recovery: "review-again", runtimeState: "running" });
    remote.faults.buildFailed = false;
    const status = async () => {
      const { state, runtimeUpdateAvailable, rebuilt } = await getVpsSiwcInstallationStatus(scope, assets);
      return [state, runtimeUpdateAvailable, rebuilt];
    };
    assert.deepEqual(await status(), ["owned", true, rebuilt]);
    const again = await reviewVpsSiwcRuntimeUpdate(scope, assets);
    assert.deepEqual([again.continuing, again.rebuildRequired, again.containerId], [false, true, running]);
    await updateVpsSiwcRuntime({ ...scope, review: again, confirmed: true }, assets);
    assert.deepEqual(await status(), ["owned", false, undefined]);
    assert.equal(Object.hasOwn(JSON.parse(remote.files.get(SIWC_STAGING_PATH)), "previousImageId"), false);
  });
});

test("a sidecar whose container was removed is built and started again with the same key and sign-in", async t => {
  for (const [removed, options, assets] of [
    ["container", {}],
    ["container and image", { image: true }],
    ["container, with an update waiting", {}, changed],
  ]) await t.test(removed, async t => {
    const { remote, scope, record } = await renewableOwner(t);
    const before = await record();
    const compose = remote.files.get(`${INSTALL_ROOT}/docker-compose.yml`);
    remote.outside.remove(options);
    const { state, staging } = await getVpsSiwcInstallationStatus(scope, assets);
    assert.deepEqual([state, staging.registrationId, staging.stage], ["updating", registrationId, "missing"]);
    const review = await reviewVpsSiwcRuntimeUpdate(scope, assets);
    assert.deepEqual([review.missing, review.rebuildRequired, review.continuing, review.changedFiles.length],
      [true, true, false, assets ? 1 : 0]);
    const result = await updateVpsSiwcRuntime({ ...scope, review, confirmed: true }, assets);
    assert.deepEqual([result.runtimeState, result.keyChanged], ["running", false]);
    assert.deepEqual(remote.files.get(`${INSTALL_ROOT}/docker-compose.yml`), compose, "the same key");
    assert.deepEqual(await record(), before, "the same sign-in");
    const after = await getVpsSiwcInstallationStatus(scope, assets);
    assert.deepEqual([after.state, after.runtimeUpdateAvailable, after.rebuilt], ["owned", false, undefined]);
    assert.equal((await reviewVpsSiwcRuntimeUpdate(scope, assets)).rebuildRequired, false);
  });
});

// `docker system prune` removes stopped containers only, so these are the usual ones to go missing.
test("a removed sidecar comes back stopped, as it was left: paused until plan use is on again, or signed out for another account", async t => {
  for (const [action, session] of [["disable-plan", "connected"], ["sign-out", "signed-out"]]) await t.test(action, async t => {
    const { registration, installed, remote, scope } = await installedOwner(t);
    const { account } = await manageVpsSiwcInstallation({ ...scope, action, confirmed: true,
      expectedGeneration: installed.account.generation });
    remote.outside.remove();
    const update = async () => updateVpsSiwcRuntime({ ...scope, review: await reviewVpsSiwcRuntimeUpdate(scope), confirmed: true });
    remote.faults.unknownStop = true;
    await assert.rejects(update, { remoteOutcomeUnknown: true, runtimeState: "unknown" });
    remote.faults.unknownStop = false;
    const result = await update();
    assert.deepEqual([result.runtimeState, result.account.session, result.account.planEnabled, result.account.generation],
      ["stopped", session, false, account.generation]);
    assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "stopped");
    if (action === "disable-plan") {
      await manageVpsSiwcInstallation({ ...scope, action: "enable-plan", backgroundConsent: true, confirmed: true,
        expectedGeneration: account.generation });
      const status = await getVpsSiwcInstallationStatus(scope);
      assert.deepEqual([status.state, status.account.planEnabled, status.runtimeUpdateAvailable], ["owned", true, false]);
      return;
    }
    const other = await freshRegistration(registration.storageRoot, "registration_vps_other");
    const replaced = await installSidecar({ ...scope, ...other, backgroundConsent, confirmed: true, replacementConsent: true,
      existingBinding: { ...await reviewVpsSiwcReplacement(scope), ownerHostId: account.ownerHostId,
        expectedGeneration: account.generation } });
    assert.deepEqual([replaced.deploymentMode, replaced.runtimeState], ["replaced", "running"]);
  });
});

test("a sidecar whose plan use ChatGPT withdrew is not taken for a paused one: it runs after an update or a rebuild", async t => {
  for (const removed of [false, true]) await t.test(removed ? "container removed" : "container kept", async t => {
    const { destinationRoot, remote, scope } = await installedOwner(t);
    await assert.rejects(refreshOnServer(destinationRoot, "openid profile offline_access resource.invoke"), { recovery: "enable-plan" });
    if (removed) remote.outside.remove();
    const { runtimeState, account } = await updateVpsSiwcRuntime({ ...scope, confirmed: true,
      review: await reviewVpsSiwcRuntimeUpdate(scope, changed) }, changed);
    assert.deepEqual([runtimeState, account.session, account.planPermission, account.planEnabled],
      ["running", "connected", "not-granted", false]);
    assert.equal((await getVpsSiwcInstallationStatus(scope, changed)).state, "owned");
  });
});

test("a removed sidecar is not built again from changed files or settings, and nothing is written", async t => {
  for (const [change, apply, message] of [
    ["a runtime file", ({ files }) => files.set(`${INSTALL_ROOT}/services/siwc-session.mjs`, Buffer.from("// changed")), /SIWC file changed/u],
    ["the Compose file", ({ files }) => files.set(`${INSTALL_ROOT}/docker-compose.yml`, Buffer.from("services: {}")), /SIWC file changed/u],
    ["a deleted file", ({ files }) => files.delete(`${INSTALL_ROOT}/package.json`), /SIWC file is missing/u],
    ["the Compose settings in effect", ({ faults }) => { faults.service = { privileged: true }; }, /configuration changed/u],
  ]) await t.test(change, async t => {
    const { remote, scope } = await installedOwner(t);
    remote.outside.remove();
    const review = await reviewVpsSiwcRuntimeUpdate(scope);
    apply(remote);
    const files = new Map(remote.files);
    const from = remote.commands.length;
    await assert.rejects(updateVpsSiwcRuntime({ ...scope, review, confirmed: true }), message);
    if (/SIWC file/u.test(message.source)) await assert.rejects(reviewVpsSiwcRuntimeUpdate(scope), message);
    assert.deepEqual(remote.files, files);
    assert.equal(remote.commands.slice(from).some(({ command }) =>
      command.includes("DOCKER_BUILDKIT=1") || command.includes(" up -d ")), false);
  });
});

test("a removed sidecar that someone started again after the review is left alone", async t => {
  const { remote, scope } = await installedOwner(t);
  remote.outside.remove();
  const review = await reviewVpsSiwcRuntimeUpdate(scope);
  await remote.exec(createVerificationCommands().startOwner);
  const { containerId } = await reviewVpsSiwcReplacement(scope);
  const files = new Map(remote.files);
  await assert.rejects(updateVpsSiwcRuntime({ ...scope, review, confirmed: true }), /changed after review/u);
  assert.deepEqual(remote.files, files);
  assert.equal((await reviewVpsSiwcReplacement(scope)).containerId, containerId);
  const status = await getVpsSiwcInstallationStatus(scope);
  assert.deepEqual([status.state, status.runtimeUpdateAvailable], ["owned", false]);
});

test("a sidecar removed between the review and the approval of its update needs a new review", async t => {
  const { remote, scope } = await installedOwner(t);
  const review = await reviewVpsSiwcRuntimeUpdate(scope, changed);
  remote.outside.remove();
  const files = new Map(remote.files);
  await assert.rejects(updateVpsSiwcRuntime({ ...scope, review, confirmed: true }, changed));
  assert.deepEqual(remote.files, files);
  const next = await reviewVpsSiwcRuntimeUpdate(scope, changed);
  assert.equal(next.missing, true);
  assert.equal((await updateVpsSiwcRuntime({ ...scope, review: next, confirmed: true }, changed)).runtimeState, "running");
});

test("a removed sidecar stays on offer after a failed build or start, and the next attempt finishes it", async t => {
  for (const [fault, stage] of [["buildFailed", "context"], ["failStart", "built"]]) {
    for (const image of [false, true]) await t.test(`${fault}, image ${image ? "removed" : "kept"}`, async t => {
      const { remote, scope } = await installedOwner(t);
      remote.outside.remove({ image });
      const review = await reviewVpsSiwcRuntimeUpdate(scope);
      remote.faults[fault] = true;
      await assert.rejects(updateVpsSiwcRuntime({ ...scope, review, confirmed: true }), error => error.remoteOutcomeUnknown !== true);
      remote.faults[fault] = false;
      const failed = await getVpsSiwcInstallationStatus(scope);
      assert.deepEqual([failed.state, failed.staging.stage], ["updating", stage]);
      const next = await reviewVpsSiwcRuntimeUpdate(scope);
      assert.equal(next.continuing, true);
      assert.equal((await updateVpsSiwcRuntime({ ...scope, review: next, confirmed: true })).runtimeState, "running");
      const after = await getVpsSiwcInstallationStatus(scope);
      assert.deepEqual([after.state, after.runtimeUpdateAvailable], ["owned", false]);
    });
  }
});

test("a sidecar that is there but fails its check, or that Docker can't look up, is never taken for a removed one", async t => {
  const { remote, scope } = await installedOwner(t);
  const reads = [getVpsSiwcInstallationStatus, reviewVpsSiwcRuntimeUpdate];
  remote.faults.hostConfig = { Privileged: true };
  for (const read of reads) await assert.rejects(read(scope), /storage or execution changed/u);
  delete remote.faults.hostConfig;
  remote.outside.remove();
  const { ownerPresence } = createVerificationCommands();
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => command === ownerPresence ? { code: 1, stdout: "" } : exec(command, options);
  for (const read of reads) await assert.rejects(read(scope), /presence check failed/u);
});

test("fresh runtime update review refuses a held operation lock", async t => {
  const { remote, scope } = await installedOwner(t);
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => command.includes("printf none")
    ? { code: 0, stdout: "1:1" } : exec(command, options);
  await assert.rejects(() => reviewVpsSiwcRuntimeUpdate(scope, changed));
  remote.exec = exec;
  assert.equal((await reviewVpsSiwcRuntimeUpdate(scope, changed)).operationLockIdentity, undefined);
});

test("frozen handoff reconciliation refuses an interrupted runtime update record", async t => {
  const { registration, destinationRoot, authBinding } = await fixture(t);
  const { remote, reviewedTarget } = fakeRemote({ destinationRoot, rejectAccept: true });
  await assert.rejects(() => installSidecar({ remote, networkName: "proxy", registration,
    authBinding, reviewedTarget, backgroundConsent, confirmed: true }));
  const checkpoint = JSON.parse(remote.files.get(SIWC_STAGING_PATH));
  const updating = Buffer.from(`${JSON.stringify({ ...checkpoint,
    runtimeUpdate: { fromImageId: checkpoint.imageId, fromContainerId: "c".repeat(64) } })}\n`);
  remote.files.set(SIWC_STAGING_PATH, updating);
  await assert.rejects(() => reconcileVpsSiwcHandoff({ remote, networkName: "proxy",
    reviewedTarget, registration, confirmed: true }));
  assert.deepEqual(remote.files.get(SIWC_STAGING_PATH), updating);
  assert.equal((await readRegistration(registration)).handoff.state, "handoff-pending");
});

const imageRuns = remote => remote.commands.map(item => item.command)
  .filter(command => command.includes("/app/services/codex-images.mjs "));
const LOCK_ACQUIRE = "&& mkdir /docker/n8n-openai-oauth/.openai-oauth-operation.lock &&";
const LOCK_RELEASE = "rmdir /docker/n8n-openai-oauth/.openai-oauth-operation.lock";
const modelRuns = remote => remote.commands.map(item => item.command)
  .filter(command => command.includes("/app/services/model-discovery.mjs "));
const modelView = {
  checksEnabled: false, clientVersion: "0.160.1", catalogCheckedAt: "2026-10-06T12:00:00.000Z",
  models: [
    { id: "gpt-6.1-sol", display_name: "GPT-6.1 Sol", state: "unchecked", listed: true },
    { id: "gpt-6-luna", display_name: "GPT-6 Luna", state: "verified", listed: true, checkedAt: "2026-10-06T11:00:00.000Z" },
    { id: "gpt-6-sol", display_name: "gpt-6-sol", state: "failed", listed: false, checkedAt: "2026-10-06T11:30:00.000Z" },
  ],
};

test("Codex image status attests the running owner, keeps only known fields and reports an older sidecar", async t => {
  const { remote, scope } = await installedOwner(t);
  const verification = createVerificationCommands();
  const { containerId } = await reviewVpsSiwcReplacement(scope);
  remote.faults.images = command => command === verification.imagesStatus
    ? { code: 0, stdout: JSON.stringify({ state: "signed-in", account: { accountId: "test-account", planType: "plus",
      refreshToken: "fake-images-access", path: "/private/credential" }, accessToken: "fake-images-access" }) }
    : { code: 1, stdout: "" };
  const status = await getVpsCodexImagesStatus(scope);
  assert.deepEqual(status, { state: "signed-in", account: { planType: "plus" }, containerId });
  assert.equal(JSON.stringify(status).includes("fake-images-access"), false);
  remote.faults.images = () => ({ code: 1, stdout: "" });
  assert.deepEqual(await getVpsCodexImagesStatus(scope), { state: "unavailable", containerId });
  remote.faults.images = command => command.endsWith(" v2 status")
    ? { code: 1, stdout: JSON.stringify({ error: "invalid_command" }) }
    : assert.fail("the pre-binding status command changes the store");
  assert.deepEqual(await getVpsCodexImagesStatus(scope), { state: "unavailable", containerId });
  remote.faults.images = () => ({ code: 1, stdout: JSON.stringify({ error: "images_unavailable", message: "busy" }) });
  await assert.rejects(getVpsCodexImagesStatus(scope), { code: "images_unavailable" });
  for (const stdout of ["not json", JSON.stringify({ state: "unavailable" }), JSON.stringify({ error: "images_off" }),
    JSON.stringify({ state: "pending", pending: { userCode: "CODE-1234", attemptId: "untrusted" } }),
    JSON.stringify({ state: "signed-in", account: { email: "/private/credential" } })]) {
    remote.faults.images = () => ({ code: 0, stdout });
    await assert.rejects(getVpsCodexImagesStatus(scope));
  }
  remote.faults.images = () => ({ code: 0, stdout: JSON.stringify({ state: "off" }) });
  const runs = imageRuns(remote).length;
  await assert.rejects(getVpsCodexImagesStatus({ ...scope, registrationId: "registration_other" }));
  await assert.rejects(getVpsCodexImagesStatus({ ...scope, registrationId: "../auth" }));
  const { account } = await getVpsSiwcInstallationStatus(scope);
  await manageVpsSiwcInstallation({ ...scope, action: "disable-plan",
    expectedGeneration: account.generation, confirmed: true });
  await assert.rejects(getVpsCodexImagesStatus(scope));
  assert.equal(imageRuns(remote).length, runs);
});

test("a replaced service cannot answer image status for its predecessor", async t => {
  const { remote, scope } = await installedOwner(t);
  let reads = 0;
  remote.faults.images = async (command, selected, input) => {
    let stdout = "";
    const code = await runCodexImagesCli({ command: command.split(" ").at(-1), storageRoot: "/private/test",
      registrationId: "other_registration", input: input ? [input] : [], output: { write: chunk => { stdout += chunk; } },
      deps: { fileSystem: { lstat: async () => { reads++; throw Object.assign(new Error(), { code: "ENOENT" }); } } } });
    return { code, stdout };
  };
  await assert.rejects(getVpsCodexImagesStatus(scope), { code: "images_registration_changed" });
  assert.equal(reads, 0);
});

test("Codex image actions run only their fixed command while holding the OAuth operation lock", async t => {
  const { remote, scope } = await installedOwner(t);
  const verification = createVerificationCommands();
  const { containerId } = await reviewVpsSiwcReplacement(scope);
  const pending = { attemptId: randomUUID(), userCode: "ABCD-EFGH", verificationUrl: "https://auth.openai.com/codex/device",
    expiresAt: "2026-10-06T12:15:00.000Z" };
  const outputs = {
    [verification.imagesLoginStart]: { state: "pending", pending, deviceAuthId: "fake-device-auth" },
    [verification.imagesLoginPoll]: { state: "off", outcome: "declined" },
    [verification.imagesLoginCancel]: { state: "off" },
    [verification.imagesSignOut]: { state: "off", revocation: "confirmed" },
  };
  remote.faults.images = command => ({ code: 0, stdout: JSON.stringify(outputs[command]) });
  for (const [action, key, confirmed] of [["login-start", "imagesLoginStart", true],
    ["login-poll", "imagesLoginPoll"], ["login-cancel", "imagesLoginCancel", true], ["sign-out", "imagesSignOut", true]]) {
    const start = remote.commands.length;
    const result = await changeVpsCodexImages({ ...scope, action, expectedContainerId: containerId, confirmed, attemptId: pending.attemptId });
    const call = remote.commands.slice(start).find(item => item.command === verification[key]);
    assert.equal(JSON.parse(call.input).registrationId, scope.registrationId);
    if (["login-poll", "login-cancel"].includes(action)) {
      assert.equal(JSON.parse(call.input).attemptId, pending.attemptId);
    }
    const expected = { ...outputs[verification[key]], containerId };
    delete expected.deviceAuthId;
    assert.deepEqual(result, expected);
    const commands = remote.commands.slice(start).map(item => item.command);
    assert.deepEqual(commands.filter(command => command.includes("/app/services/codex-images.mjs ")), [verification[key]]);
    const acquired = commands.findIndex(command => command.includes(LOCK_ACQUIRE));
    const ran = commands.indexOf(verification[key]);
    const released = commands.findIndex(command => command.endsWith(LOCK_RELEASE));
    assert.ok(acquired >= 0 && acquired < ran && ran < released, action);
  }
});

test("a Codex image sign-in can be cancelled, and signed out, on a sidecar that was rebuilt outside Relmio", async t => {
  const { remote, scope } = await installedOwner(t);
  remote.outside.rebuild();
  remote.outside.recreate();
  const { containerId } = await getVpsCodexImagesStatus(scope);
  for (const action of ["login-poll", "login-cancel", "sign-out"]) {
    const result = await changeVpsCodexImages({ ...scope, action, expectedContainerId: containerId,
      confirmed: true, attemptId: randomUUID() });
    assert.equal(result.containerId, containerId, action);
  }
});

test("Codex image changes refuse missing confirmation, a changed sidecar or a held lock before running", async t => {
  const { remote, scope } = await installedOwner(t);
  const verification = createVerificationCommands();
  const { containerId } = await reviewVpsSiwcReplacement(scope);
  const change = fields => changeVpsCodexImages({ ...scope, expectedContainerId: containerId, confirmed: true, attemptId: randomUUID(), ...fields });
  const actions = ["login-start", "login-poll", "login-cancel", "sign-out"];
  const before = remote.commands.length;
  for (const fields of [
    { action: "login-start", confirmed: false }, { action: "sign-out", confirmed: "yes" },
    { action: "login-cancel", confirmed: false, attemptId: randomUUID() },
    { action: "login-cancel", confirmed: true, attemptId: undefined },
    { action: "login-poll", attemptId: "bad; id" },
    { action: "status" }, { action: "login-start; docker stop n8n" }, { action: "toString" },
    { action: "login-poll", expectedContainerId: "short" },
    { action: "login-poll", reviewedTarget: { ...scope.reviewedTarget, fingerprint: "SHA256:other" } },
  ]) await assert.rejects(change(fields));
  assert.equal(remote.commands.length, before);
  for (const action of actions) {
    await assert.rejects(change({ action, expectedContainerId: "f".repeat(64) }), action);
    await assert.rejects(change({ action, registrationId: "registration_other" }), action);
  }
  remote.faults.hostConfig = { ReadonlyRootfs: false };
  for (const action of ["login-start", "sign-out"]) await assert.rejects(change({ action }), action);
  delete remote.faults.hostConfig;
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    const result = await exec(command, options);
    return command === verification.ownerContainer ? { ...result, stdout: JSON.stringify({
      ...JSON.parse(result.stdout), State: { Running: false, Paused: false } }) } : result;
  };
  for (const action of actions) await assert.rejects(change({ action }), action);
  remote.exec = async (command, options) => command.includes(LOCK_ACQUIRE)
    ? { code: 1, stdout: "" } : exec(command, options);
  for (const action of actions) await assert.rejects(change({ action }), action);
  remote.exec = exec;
  assert.deepEqual(imageRuns(remote), []);
  assert.equal((await change({ action: "login-poll" })).state, "off");
  remote.faults.images = () => ({ code: 1, stdout: "Error: Cannot find module '/app/services/codex-images.mjs'" });
  await assert.rejects(change({ action: "login-poll" }));
  remote.faults.images = () => ({ code: 1, stdout: JSON.stringify({ error: "images_signed_in", message: "Already on." }) });
  await assert.rejects(change({ action: "login-start" }), { code: "images_signed_in" });
  const failure = async error => {
    remote.faults.images = () => ({ code: 1, stdout: JSON.stringify({ error, message: "remote text must not leak" }) });
    return change({ action: "login-start" }).then(() => assert.fail("login-start must fail"), caught => caught);
  };
  const disabled = await failure("images_device_login_disabled");
  const generic = await failure("images_unknown_step");
  assert.equal(disabled.code, "images_device_login_disabled");
  assert.notEqual(disabled.message, generic.message, "a disabled device code sign-in gets its own local explanation");
  assert.equal((await failure("__proto__")).message, generic.message);
  for (const error of [disabled, generic]) assert.equal(error.message.includes("remote text"), false);
});

test("SIWC sign-out disables model checks before stopping and signs out images after; pausing plan use keeps both", async t => {
  const verification = createVerificationCommands();
  for (const [imagesRevocation, images, models] of [
    ["confirmed", () => ({ code: 0, stdout: JSON.stringify({ state: "off", revocation: "confirmed" }) }),
      () => ({ code: 0, stdout: JSON.stringify(modelView) })],
    ["unavailable", () => ({ code: 1, stdout: "", stderr: "Error: Cannot find module '/app/services/codex-images.mjs'\n" }),
      () => ({ code: 1, stdout: "", stderr: "Error: Cannot find module '/app/services/model-discovery.mjs'\n" })],
    ["unknown", () => ({ code: 0, stdout: '{"state":"signed-in","revocation":"confirmed"}' }),
      () => ({ code: 0, stdout: JSON.stringify(modelView) })],
    ["unknown", () => { throw new Error("channel lost while printing private-images-output"); },
      () => ({ code: 0, stdout: JSON.stringify(modelView) })],
  ]) {
    const { remote, scope } = await installedOwner(t);
    Object.assign(remote.faults, { images, models });
    const { account } = await getVpsSiwcInstallationStatus(scope);
    const start = remote.commands.length;
    const result = await manageVpsSiwcInstallation({ ...scope, action: "sign-out",
      expectedGeneration: account.generation, confirmed: true });
    assert.equal(result.account.session, "signed-out");
    assert.equal(result.revocation, "confirmed");
    assert.equal(result.imagesRevocation, imagesRevocation);
    assert.equal(JSON.stringify(result).includes("private-"), false);
    const commands = remote.commands.slice(start).map(item => item.command);
    assert.deepEqual(commands.filter(command => command.includes("/app/services/codex-images.mjs ")), [verification.imagesSignOutStopped]);
    assert.deepEqual(commands.filter(command => command.includes("/app/services/model-discovery.mjs ")), [verification.modelChecksOff]);
    assert.ok(commands.indexOf(verification.stop) < commands.indexOf(verification.imagesSignOutStopped));
    assert.ok(commands.indexOf(verification.imagesSignOutStopped) < commands.indexOf(verification.signOut));
    assert.ok(commands.indexOf(verification.modelChecksOff) < commands.indexOf(verification.stop));
  }
  const { remote, scope } = await installedOwner(t);
  const { account } = await getVpsSiwcInstallationStatus(scope);
  const runs = imageRuns(remote).length + modelRuns(remote).length;
  const paused = await manageVpsSiwcInstallation({ ...scope, action: "disable-plan",
    expectedGeneration: account.generation, confirmed: true });
  assert.equal(paused.runtimeStopped, true);
  assert.equal(imageRuns(remote).length + modelRuns(remote).length, runs);
});

test("VPS sign-out stops before further writes when disabling model checks cannot be verified", async t => {
  const verification = createVerificationCommands();
  const timeout = Object.assign(new Error("Model check outcome unknown"), { remoteOutcomeUnknown: true, timedOut: true });
  for (const uncertain of [true, false]) {
    await t.test(uncertain ? "unknown write outcome" : "helper error is not a missing module", async t => {
      const { remote, scope } = await installedOwner(t);
      remote.faults.models = () => {
        if (uncertain) throw timeout;
        return { code: 1, stdout: "", stderr: "ERR_MODULE_NOT_FOUND: Cannot find package 'unexpected-dependency'" };
      };
      const { account } = await getVpsSiwcInstallationStatus(scope);
      const start = remote.commands.length;
      await assert.rejects(manageVpsSiwcInstallation({ ...scope, action: "sign-out",
        expectedGeneration: account.generation, confirmed: true }), error => {
        if (uncertain) {
          assert.equal(error, timeout);
          assert.equal(error.remoteOutcomeUnknown, true);
          assert.equal(error.operationLockRetained, true);
          assert.equal(error.timedOut, true);
        }
        assert.equal(error.message.includes("unexpected-dependency"), false);
        return true;
      });
      const commands = remote.commands.slice(start).map(item => item.command);
      assert.ok(commands.includes(verification.modelChecksOff));
      assert.ok(!commands.includes(verification.stop) && !commands.includes(verification.signOut));
      assert.ok(!commands.some(command => command.includes("/app/services/codex-images.mjs ")));
      assert.equal(commands.some(command => command.endsWith(LOCK_RELEASE)), !uncertain);
    });
  }
});

for (const modulePath of ["services/codex-images.mjs", "services/model-discovery.mjs"]) {
  test(`an installed sidecar without ${modulePath} stays manageable and its runtime update ships the module`, async t => {
    const { registration, destinationRoot, authBinding } = await fixture(t);
    const { remote, reviewedTarget } = fakeRemote({ destinationRoot });
    const older = { async collectAssets() {
      const assets = await collectSiwcRuntimeAssets();
      return { ...assets, files: assets.files.filter(file => file.path !== modulePath) };
    } };
    await installSidecar({ remote, networkName: "proxy", registration,
      authBinding, reviewedTarget, backgroundConsent, confirmed: true }, older);
    assert.equal(remote.files.has(`${INSTALL_ROOT}/${modulePath}`), false);
    const scope = { remote, networkName: "proxy", reviewedTarget, registrationId };
    assert.equal((await getVpsSiwcInstallationStatus(scope, older)).runtimeUpdateAvailable, false);
    assert.equal((await getVpsSiwcInstallationStatus(scope)).runtimeUpdateAvailable, true);
    const review = await reviewVpsSiwcRuntimeUpdate(scope);
    assert.ok(review.changedFiles.includes(modulePath));
    assert.equal(review.rebuildRequired, true);
    await updateVpsSiwcRuntime({ ...scope, review, confirmed: true });
    const shipped = (await collectSiwcRuntimeAssets()).files.find(file => file.path === modulePath);
    assert.deepEqual(remote.files.get(`${INSTALL_ROOT}/${modulePath}`), shipped.contents);
    assert.equal((await getVpsSiwcInstallationStatus(scope)).runtimeUpdateAvailable, false);
  });
}

test("model discovery status attests the running owner, keeps only known fields and reports an older sidecar", async t => {
  const { remote, scope } = await installedOwner(t);
  const verification = createVerificationCommands();
  const { containerId } = await reviewVpsSiwcReplacement(scope);
  const lastRun = { checked: 3, verified: 1, failed: 1, stoppedReason: "usage_limit" };
  remote.faults.models = command => command === verification.modelsDiscoveryStatus
    ? { code: 0, stdout: JSON.stringify({ ...modelView, accessToken: "fake-models-access",
      lastRun: { ...lastRun, message: "fake-models-access" },
      models: modelView.models.map(model => ({ ...model, upstream: "fake-models-access" })) }) }
    : { code: 1, stdout: "" };
  const status = await getVpsModelDiscovery(scope);
  assert.deepEqual(status, { state: "available", ...modelView, lastRun, containerId });
  assert.equal(JSON.stringify(status).includes("fake-models-access"), false);
  // The SSH deadline must outlast the CLI's own 60 s status deadline.
  assert.ok(remote.commands.findLast(item => item.command === verification.modelsDiscoveryStatus).timeoutMs > 60_000);
  const model = modelView.models[1];
  for (const view of [
    modelView,
    { checksEnabled: true, clientVersion: "0.160.0", catalogCheckedAt: null, catalogError: "catalog_unavailable", models: [] },
    { checksEnabled: false, clientVersion: "0.160.0", catalogCheckedAt: null, catalogError: "registration_unavailable", models: [] },
    { ...modelView, catalogCheckedAt: null, models: [], lastRun: { checked: 0, verified: 0, failed: 0 } },
    { ...modelView, lastRun: { checked: 1, verified: 0, failed: 0, stoppedReason: "lease_unavailable" } },
    { ...modelView, models: Array.from({ length: 64 }, (_, index) => ({ ...model, id: `model-${index}` })) },
  ]) {
    remote.faults.models = () => ({ code: 0, stdout: JSON.stringify({ ...view, padding: "x".repeat(100 * 1024) }) });
    assert.deepEqual(await getVpsModelDiscovery(scope), { state: "available", ...view, containerId });
  }
  for (const stdout of ["", "Error: Cannot find module '/app/services/model-discovery.mjs'",
    JSON.stringify(modelView), JSON.stringify({ error: "Not A Code", message: "remote text" })]) {
    remote.faults.models = () => ({ code: 1, stdout });
    assert.deepEqual(await getVpsModelDiscovery(scope), { state: "unavailable", containerId });
  }
  remote.faults.models = () => ({ code: 1, stdout: JSON.stringify({ error: "store_unsafe", message: "remote text" }) });
  await assert.rejects(getVpsModelDiscovery(scope),
    error => error.code === "store_unsafe" && !error.message.includes("remote text"));
  for (const output of [
    "not json", null, [], { state: "unavailable" }, { error: "store_busy" },
    { ...modelView, checksEnabled: "false" }, { ...modelView, clientVersion: "0.160.1; id" },
    { ...modelView, clientVersion: 160 }, { ...modelView, catalogCheckedAt: undefined },
    { ...modelView, catalogCheckedAt: "yesterday" }, { ...modelView, catalogError: "busy" },
    { ...modelView, catalogError: null }, { ...modelView, lastRun: null }, { ...modelView, lastRun: [] },
    { ...modelView, lastRun: { ...lastRun, checked: -1 } }, { ...modelView, lastRun: { ...lastRun, verified: 65 } },
    { ...modelView, lastRun: { ...lastRun, failed: 1.5 } }, { ...modelView, lastRun: { ...lastRun, checked: "3" } },
    { ...modelView, lastRun: { ...lastRun, failed: undefined } },
    { ...modelView, lastRun: { ...lastRun, stoppedReason: "network_error" } },
    { ...modelView, lastRun: { ...lastRun, stoppedReason: null } },
    { ...modelView, models: {} }, { ...modelView, models: [null] }, { ...modelView, models: [{ ...model, id: "../auth" }] },
    { ...modelView, models: [{ ...model, id: "gpt\nid" }] }, { ...modelView, models: [{ ...model, id: undefined }] },
    { ...modelView, models: [{ ...model, display_name: "x".repeat(257) }] },
    { ...modelView, models: [{ ...model, display_name: undefined }] },
    { ...modelView, models: [{ ...model, state: "ready" }] }, { ...modelView, models: [{ ...model, checkedAt: "soon" }] },
    { ...modelView, models: [{ ...model, listed: undefined }] }, { ...modelView, models: [{ ...model, listed: "true" }] },
    { ...modelView, models: Array.from({ length: 65 }, (_, index) => ({ ...model, id: `model-${index}` })) },
    { ...modelView, padding: "x".repeat(128 * 1024) },
  ]) {
    remote.faults.models = () => ({ code: 0, stdout: typeof output === "string" ? output : JSON.stringify(output) });
    await assert.rejects(getVpsModelDiscovery(scope), /invalid attestation/u, JSON.stringify(output)?.slice(0, 120));
  }
  remote.faults.models = () => ({ code: 0, stdout: JSON.stringify(modelView) });
  const runs = modelRuns(remote).length;
  await assert.rejects(getVpsModelDiscovery({ ...scope, registrationId: "registration_other" }));
  await assert.rejects(getVpsModelDiscovery({ ...scope, registrationId: "../auth" }));
  const { account } = await getVpsSiwcInstallationStatus(scope);
  await manageVpsSiwcInstallation({ ...scope, action: "disable-plan",
    expectedGeneration: account.generation, confirmed: true });
  await assert.rejects(getVpsModelDiscovery(scope));
  assert.equal(modelRuns(remote).length, runs);
});

test("usage status attests the running owner and runs only its read-only command; an older sidecar reads as empty", async t => {
  const { remote, scope, destinationRoot } = await installedOwner(t);
  const verification = createVerificationCommands();
  // The fake container runs the real usage command against its own SIWC storage.
  remote.faults.models = async command => {
    const output = { text: "", write(chunk) { this.text += chunk; } };
    const code = await runModelDiscoveryCli({ command: command.split(" ").at(-1), output,
      env: { N8N_OPENAI_OAUTH_HOME: destinationRoot, RELMIO_REGISTRATION_ID: registrationId, RELMIO_RUNTIME_ID: runtimeId } });
    return { code, stdout: output.text };
  };
  const start = remote.commands.length;
  assert.equal(await getVpsUsageStatus(scope), null, "nothing is recorded yet");
  const commands = remote.commands.slice(start).map(item => item.command);
  assert.deepEqual(commands.filter(command => command.includes("/app/services/model-discovery.mjs ")), [verification.usageStatus]);
  assert.equal(commands.some(command => command.includes(LOCK_ACQUIRE)), false, "a read takes no operation lock");

  await t.test("the counts the running sidecar wrote come back as its usage command prints them", {
    skip: process.platform === "win32" && "the request count store exists only in the Linux sidecar container; NTFS has no POSIX modes",
  }, async () => {
    const discovery = createModelDiscovery({ storageRoot: destinationRoot, registrationId, pinnedClientVersion: CODEX_CLI_VERSION,
      getLease: async () => ({ accessToken: "fake-unused-access-token" }) });
    discovery.recordActivity({ model: "account-model", accepted: true, outcome: "completed",
      usage: { input_tokens: 5, output_tokens: 2 } });
    await discovery.close();
    const stored = await getVpsUsageStatus(scope);
    assert.equal(stored.registrationId, registrationId);
    assert.deepEqual(Object.values(stored.days).map(day => day["account-model"].total), [7]);
  });
  // A record as a running sidecar prints it; the read checks only that it belongs to this registration.
  const record = { schemaVersion: 1, registrationId, startedAt: "2026-10-07T12:00:00.000Z", updatedAt: "2026-10-07T12:00:00.000Z",
    days: { "2026-10-07": { "account-model": { requests: 1, completed: 1, failed: 0, incomplete: 0, input: 5, cached: 0, output: 2,
      reasoning: 0, total: 7 } } }, lastUsageEvent: null };

  // Only an older sidecar reads as empty: no usage command, or no model module at all. Any other failed run is unavailable.
  for (const [result, expected] of [
    [{ code: 1, stdout: JSON.stringify({ error: "invalid_command", message: "Unknown command." }) }, null],
    [{ code: 1, stdout: "", stderr: "Error: Cannot find module '/app/services/model-discovery.mjs'\n" }, null],
    [{ code: 1, stdout: "", stderr: "Error response from daemon: container is restarting, wait until the container is running\n" }, undefined],
    [{ code: 1, stdout: "" }, undefined],
    [{ code: 1, stdout: JSON.stringify({ error: "store_unsafe", message: "remote text" }) }, undefined],
    [{ code: 0, stdout: JSON.stringify({ ...record, registrationId: "registration_other" }) }, undefined],
    [{ code: 0, stdout: "not json" }, undefined],
  ]) {
    remote.faults.models = () => result;
    assert.equal(await getVpsUsageStatus(scope), expected, JSON.stringify(result));
  }

  remote.faults.models = () => ({ code: 0, stdout: JSON.stringify(record) });
  assert.deepEqual(await getVpsUsageStatus(scope), record, "the running owner's record is returned as printed");
  const runs = modelRuns(remote).length;
  await assert.rejects(getVpsUsageStatus({ ...scope, registrationId: "registration_other" }));
  await assert.rejects(getVpsUsageStatus({ ...scope, registrationId: "../auth" }));
  const { account } = await getVpsSiwcInstallationStatus(scope);
  await manageVpsSiwcInstallation({ ...scope, action: "disable-plan",
    expectedGeneration: account.generation, confirmed: true });
  await assert.rejects(getVpsUsageStatus(scope), /not running/u);
  assert.equal(modelRuns(remote).length, runs);
});

test("model check changes run only their fixed command while holding the OAuth operation lock", async t => {
  const { remote, scope } = await installedOwner(t);
  const verification = createVerificationCommands();
  const { containerId } = await reviewVpsSiwcReplacement(scope);
  const outputs = {
    [verification.modelChecksOn]: { ...modelView, checksEnabled: true,
      lastRun: { checked: 2, verified: 1, failed: 1, stoppedReason: "time_limit" } },
    [verification.modelChecksOff]: modelView,
  };
  remote.faults.models = command => ({ code: 0, stdout: JSON.stringify(outputs[command]) });
  for (const [enabled, key] of [[true, "modelChecksOn"], [false, "modelChecksOff"]]) {
    const start = remote.commands.length;
    const result = await changeVpsModelChecks({ ...scope, enabled, expectedContainerId: containerId, confirmed: true });
    assert.deepEqual(result, { state: "available", ...outputs[verification[key]], containerId });
    const commands = remote.commands.slice(start).map(item => item.command);
    assert.deepEqual(commands.filter(command => command.includes("/app/services/model-discovery.mjs ")), [verification[key]]);
    const acquired = commands.findIndex(command => command.includes(LOCK_ACQUIRE));
    const ran = commands.indexOf(verification[key]);
    const released = commands.findIndex(command => command.endsWith(LOCK_RELEASE));
    assert.ok(acquired >= 0 && acquired < ran && ran < released, key);
    // An SSH timeout keeps the lock held, so checks-on must outlast the CLI's own 180 s deadline.
    const { timeoutMs } = remote.commands.slice(start).find(item => item.command === verification[key]);
    assert.ok(Number.isInteger(timeoutMs) && timeoutMs > (enabled ? 180_000 : 0), key);
  }
});

test("model check changes refuse missing confirmation, a changed sidecar or a held lock before running", async t => {
  const { remote, scope } = await installedOwner(t);
  const verification = createVerificationCommands();
  const { containerId } = await reviewVpsSiwcReplacement(scope);
  remote.faults.models = () => ({ code: 0, stdout: JSON.stringify(modelView) });
  const change = fields => changeVpsModelChecks({
    ...scope, enabled: true, expectedContainerId: containerId, confirmed: true, ...fields,
  });
  const before = remote.commands.length;
  for (const fields of [
    { confirmed: false }, { confirmed: "yes" }, { enabled: "true" }, { enabled: undefined },
    { expectedContainerId: "short" }, { registrationId: "../auth" },
    { reviewedTarget: { ...scope.reviewedTarget, fingerprint: "SHA256:other" } },
  ]) await assert.rejects(change(fields));
  assert.equal(remote.commands.length, before);
  for (const enabled of [true, false]) {
    await assert.rejects(change({ enabled, expectedContainerId: "f".repeat(64) }), /changed/u);
    await assert.rejects(change({ enabled, registrationId: "registration_other" }));
  }
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    const result = await exec(command, options);
    return command === verification.ownerContainer ? { ...result, stdout: JSON.stringify({
      ...JSON.parse(result.stdout), State: { Running: false, Paused: false } }) } : result;
  };
  for (const enabled of [true, false]) await assert.rejects(change({ enabled }));
  remote.exec = async (command, options) => command.includes(LOCK_ACQUIRE)
    ? { code: 1, stdout: "" } : exec(command, options);
  for (const enabled of [true, false]) await assert.rejects(change({ enabled }));
  remote.exec = exec;
  assert.deepEqual(modelRuns(remote), []);
  assert.equal((await change({ enabled: false })).state, "available");
  const failure = async stdout => {
    remote.faults.models = () => ({ code: 1, stdout });
    return change({}).then(() => assert.fail("the change must fail"), caught => caught);
  };
  const older = await failure("Error: Cannot find module '/app/services/model-discovery.mjs'");
  assert.equal(older.code, undefined);
  const generic = await failure(JSON.stringify({ error: "unknown_step", message: "remote text must not leak" }));
  assert.equal(generic.code, "unknown_step");
  const known = [];
  for (const code of ["invalid_command", "invalid_configuration", "store_unsafe", "store_busy", "discovery_failed"]) {
    const error = await failure(JSON.stringify({ error: code, message: "remote text must not leak" }));
    assert.equal(error.code, code);
    assert.notEqual(error.message, generic.message, `${code} gets its own local explanation`);
    known.push(error);
  }
  assert.equal((await failure(JSON.stringify({ error: "__proto__" }))).message, generic.message);
  for (const error of [older, generic, ...known]) assert.equal(error.message.includes("remote text"), false);
});

// What the owner status route sends: it attests the selected n8n target, then reads the status.
async function ownerStatusRequest(remote, scope) {
  const before = remote.commands.length;
  const attested = await reviewVpsSiwcTarget({ remote, networkName: "proxy", containerName: "n8n" });
  const status = await getVpsSiwcInstallationStatus({
    ...scope, reviewedTarget: { ...scope.reviewedTarget, ...attested }, targetAttested: true,
  });
  return { status, commands: remote.commands.slice(before).map(entry => entry.command) };
}

test("one owner status request reads the n8n target and the staging record once", async t => {
  const { remote, scope } = await installedOwner(t);
  const { status, commands } = await ownerStatusRequest(remote, scope);
  assert.equal(status.state, "owned");
  assert.equal(status.account.registrationId, registrationId);
  // Was 15: the n8n network and container were inspected three times and the staging record read twice.
  assert.equal(commands.length, 10);
  assert.equal(new Set(commands).size, commands.length);
  // A caller holding an earlier review still gets its own attestation of that target.
  const before = remote.commands.length;
  await getVpsSiwcInstallationStatus(scope);
  const later = remote.commands.slice(before).map(entry => entry.command);
  assert.equal(later.filter(command => command === "docker inspect --format '{{json .}}' n8n").length, 1);
  assert.equal(later.length, 10);
});

test("the single-read owner status still refuses what the repeated reads refused", async t => {
  const verification = createVerificationCommands();
  // An unsafe managed context is refused by the context guard.
  const unsafe = await installedOwner(t);
  unsafe.remote.faults.guard = () => ({ code: 43, stdout: "" });
  await assert.rejects(ownerStatusRequest(unsafe.remote, unsafe.scope), /Owned SIWC context check failed/u);

  // An edited managed file, a foreign container and a missing staging record are each refused.
  const edited = await installedOwner(t);
  edited.remote.files.set(`${INSTALL_ROOT}/Dockerfile`, Buffer.from("edited"));
  await assert.rejects(ownerStatusRequest(edited.remote, edited.scope), /staged SIWC file changed/u);

  const foreign = await installedOwner(t);
  const exec = foreign.remote.exec.bind(foreign.remote);
  foreign.remote.exec = async (command, options) => {
    const result = await exec(command, options);
    return command === verification.ownerContainer
      ? { ...result, stdout: JSON.stringify({ ...JSON.parse(result.stdout), Name: "/someone-else" }) } : result;
  };
  await assert.rejects(ownerStatusRequest(foreign.remote, foreign.scope), /owned VPS container, image, storage or execution changed/u);

  const unfinished = await installedOwner(t);
  unfinished.remote.files.delete(SIWC_STAGING_PATH);
  await assert.rejects(ownerStatusRequest(unfinished.remote, unfinished.scope), /not finalized/u);
});

// An install from an earlier release: the shared folder exists with mode 0755. The lock and
// shared-folder commands run in a real shell against that disposable folder; every other
// command stays with the fake remote. Only GNU stat's output and the root owner are simulated.
const modeStat = `const fs=require('node:fs'); const a=process.argv.slice(1); try { const s=fs.lstatSync(a.at(-1)); const v={d:s.dev,i:s.ino,u:0,h:s.nlink,a:(s.mode&4095).toString(8),s:s.size}; process.stdout.write(a[1].replace(/%([diuhas])/g,(_,k)=>v[k])+'\\n'); } catch { process.exitCode=1; }`;
const shellQuote = value => `'${value.replaceAll("'", "'\\''")}'`;
const setsSharedFolderMode = command => /\b(?:chmod|chown)\b/u.test(command) ||
  /\b(?:mkdir|install)\b[^;&|]*\s\/docker\/n8n-openai-oauth(?=[\s;&|)]|$)/u.test(command);

async function existingSharedFolder(t, remote) {
  const scratch = await mkdtemp(join(tmpdir(), "relmio-vps-folder-mode-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const docker = join(scratch, "docker"), root = join(docker, "n8n-openai-oauth");
  await mkdir(root, { recursive: true });
  await chmod(docker, 0o755);
  await chmod(root, 0o755);
  await writeFile(join(root, ".managed-by-relmio-root"), SHARED_ROOT_MARKER_CONTENT, { mode: 0o644 });
  const mounts = join(scratch, "mountinfo");
  await writeFile(mounts, "");
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    if (!command.includes("/.openai-oauth-operation.lock") && !command.startsWith(SHARED_ROOT_TIGHTEN_COMMAND)) {
      return exec(command, options);
    }
    remote.commands.push({ command });
    const script = `stat() { ${shellQuote(process.execPath)} -e ${shellQuote(modeStat)} -- "$@"; }\n` +
      command.replaceAll("/docker", docker).replaceAll("/proc/self/mountinfo", mounts);
    try { return { code: 0, stdout: (await promisify(execFile)("/bin/sh", ["-c", script])).stdout }; }
    catch (error) { return { code: typeof error.code === "number" ? error.code : 99, stdout: error.stdout ?? "" }; }
  };
  return { lock: join(root, ".openai-oauth-operation.lock"), mode: async () => (await lstat(root)).mode & 0o7777 };
}

test("image status, polling and confirmed cancellation leave an existing 0755 shared folder alone", {
  skip: process.platform === "win32" && "the lock is a remote Linux /bin/sh script over Linux paths",
}, async t => {
  const { remote, scope } = await installedOwner(t);
  const verification = createVerificationCommands();
  const { containerId } = await reviewVpsSiwcReplacement(scope);
  const pending = { attemptId: randomUUID(), userCode: "ABCD-EFGH", verificationUrl: "https://auth.openai.com/codex/device",
    expiresAt: "2026-10-06T12:15:00.000Z" };
  remote.faults.images = command => ({ code: 0, stdout: JSON.stringify(
    [verification.imagesLoginCancel, verification.imagesSignOut].includes(command) ? { state: "off" } : { state: "pending", pending }) });
  const folder = await existingSharedFolder(t, remote);
  const change = fields => changeVpsCodexImages({ ...scope, expectedContainerId: containerId, attemptId: pending.attemptId, ...fields });

  const start = remote.commands.length;
  assert.equal((await getVpsCodexImagesStatus(scope)).state, "pending");
  assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "owned");
  assert.equal((await change({ action: "login-poll", confirmed: false })).state, "pending");
  await assert.rejects(change({ action: "login-cancel", confirmed: false }));
  assert.equal((await change({ action: "login-cancel", confirmed: true })).state, "off");
  const unconfirmed = remote.commands.slice(start).map(item => item.command);
  assert.equal(unconfirmed.filter(command => command.includes(LOCK_ACQUIRE)).length, 2, "only poll and confirmed cancel took the lock");
  assert.deepEqual(unconfirmed.filter(setsSharedFolderMode), []);
  assert.equal(await folder.mode(), 0o755);
  await assert.rejects(lstat(folder.lock), { code: "ENOENT" });

  // A change the owner confirmed sets the folder to 0700, under the lock and before its own write.
  const confirmedStart = remote.commands.length;
  assert.equal((await change({ action: "login-start", confirmed: true })).state, "pending");
  const confirmed = remote.commands.slice(confirmedStart).map(item => item.command);
  assert.deepEqual(confirmed.filter(setsSharedFolderMode), [SHARED_ROOT_TIGHTEN_COMMAND]);
  const acquired = confirmed.findIndex(command => command.includes(LOCK_ACQUIRE));
  const tightened = confirmed.indexOf(SHARED_ROOT_TIGHTEN_COMMAND);
  assert.ok(acquired >= 0 && acquired < tightened && tightened < confirmed.indexOf(verification.imagesLoginStart));
  assert.equal(await folder.mode(), 0o700);
  await assert.rejects(lstat(folder.lock), { code: "ENOENT" });
});

test("only confirmed bridge changes set the shared folder mode, once, after their own checks", async t => {
  const verification = createVerificationCommands();
  const { remote, scope } = await installedOwner(t);
  const { containerId } = await reviewVpsSiwcReplacement(scope);
  remote.faults.images = () => ({ code: 0, stdout: JSON.stringify({ state: "off" }) });
  remote.faults.models = () => ({ code: 0, stdout: JSON.stringify(modelView) });
  const modeCommands = async operation => {
    const start = remote.commands.length;
    await operation();
    return remote.commands.slice(start).map(item => item.command).filter(setsSharedFolderMode);
  };
  const refused = operation => modeCommands(() => assert.rejects(operation));

  // Reads, reviews and the confirmed inspection of a stopped account never set it.
  for (const read of [
    () => getVpsSiwcInstallationStatus(scope), () => reviewVpsSiwcReplacement(scope),
    () => getVpsCodexImagesStatus(scope), () => getVpsModelDiscovery(scope), () => getVpsUsageStatus(scope),
    () => reviewVpsSiwcRuntimeUpdate(scope, changed),
    () => changeVpsCodexImages({ ...scope, action: "login-poll", expectedContainerId: containerId, attemptId: randomUUID() }),
    () => changeVpsCodexImages({ ...scope, action: "login-cancel", expectedContainerId: containerId, confirmed: true, attemptId: randomUUID() }),
  ]) assert.deepEqual(await modeCommands(read), []);

  // A confirmed request that fails its own re-attestation changes nothing.
  assert.deepEqual(await refused(changeVpsModelChecks({ ...scope, enabled: true, expectedContainerId: "f".repeat(64), confirmed: true })), []);
  assert.deepEqual(await refused(changeVpsCodexImages({ ...scope, action: "sign-out", expectedContainerId: "f".repeat(64), confirmed: true })), []);
  const { account } = await getVpsSiwcInstallationStatus(scope);
  assert.deepEqual(await refused(manageVpsSiwcInstallation({ ...scope, action: "sign-out",
    expectedGeneration: randomUUID(), confirmed: true })), []);
  const review = await reviewVpsSiwcRuntimeUpdate(scope, changed);
  assert.deepEqual(await refused(updateVpsSiwcRuntime({ ...scope, review: { ...review, containerId: "f".repeat(64) }, confirmed: true }, changed)), []);

  // Each confirmed change sets it exactly once.
  for (const change of [
    () => changeVpsModelChecks({ ...scope, enabled: false, expectedContainerId: containerId, confirmed: true }),
    () => changeVpsCodexImages({ ...scope, action: "login-start", expectedContainerId: containerId, confirmed: true }),
    () => changeVpsCodexImages({ ...scope, action: "sign-out", expectedContainerId: containerId, confirmed: true }),
    async () => updateVpsSiwcRuntime({ ...scope, review: await reviewVpsSiwcRuntimeUpdate(scope, changed), confirmed: true }, changed),
    () => manageVpsSiwcInstallation({ ...scope, action: "disable-plan", expectedGeneration: account.generation, confirmed: true }),
  ]) assert.deepEqual(await modeCommands(change), [SHARED_ROOT_TIGHTEN_COMMAND]);

  // The stopped account's confirmed inspection is a read under the lock.
  assert.deepEqual(await modeCommands(() => inspectStoppedVpsSiwcInstallation({ ...scope, confirmed: true })), []);
  assert.equal(remote.commands.some(item => item.command === verification.stop), true);

  // A fresh install creates or sets the folder with the install command, after its confirmation.
  const fresh = await fixture(t);
  const target = fakeRemote({ destinationRoot: fresh.destinationRoot });
  const install = fields => installSidecar({ remote: target.remote, networkName: "proxy", registration: fresh.registration,
    authBinding: fresh.authBinding, reviewedTarget: target.reviewedTarget, backgroundConsent, ...fields });
  await assert.rejects(install({ confirmed: false }));
  assert.deepEqual(target.remote.commands, []);
  await install({ confirmed: true });
  assert.deepEqual(target.remote.commands.map(item => item.command).filter(setsSharedFolderMode), [SHARED_ROOT_COMMAND]);
});

const renewedTokens = {
  access_token: "fake-renewed-access", refresh_token: "fake-renewed-refresh", token_type: "Bearer", expires_in: 3600,
  scope: "openid profile offline_access resource.invoke chatgpt.tokens.use.direct",
};
// Commands that change the server or a container. Every other command in these tests reads.
const changesServer = command => setsSharedFolderMode(command) || command.includes(".openai-oauth-operation.lock") ||
  / (?:up -d|stop -t|build|rm|restart) |DOCKER_BUILDKIT/u.test(command.replace(" run --rm ", " run "));

async function renewableOwner(t) {
  const owner = await installedOwner(t);
  const { remote, scope, destinationRoot } = owner;
  const since = start => remote.commands.slice(start).map(item => item.command);
  return {
    ...owner, since,
    record: () => readRegistration({ storageRoot: destinationRoot, registrationId }),
    renew: async ({ connection, ...fields } = {}) => {
      const { identity } = await readRegistration({ storageRoot: destinationRoot, registrationId });
      return renewVpsSiwcSignIn({ ...scope, connection: connection ?? await readVpsSiwcConnection(scope), identity,
        tokens: renewedTokens, confirmed: true, ...fields });
    },
    pause: async () => manageVpsSiwcInstallation({ ...scope, action: "disable-plan", confirmed: true,
      expectedGeneration: (await readRegistration({ storageRoot: destinationRoot, registrationId })).generation }),
  };
}

test("a running VPS sidecar takes over a repeated sign-in without a lock or restart, and keeps its app, owner and key", async t => {
  const { remote, scope, since, record, renew } = await renewableOwner(t);
  const { renewalLive } = createVerificationCommands();
  const before = await record();
  const { containerId } = await reviewVpsSiwcReplacement(scope);
  const files = new Map(remote.files);
  let start = remote.commands.length;
  const connection = await readVpsSiwcConnection(scope);
  assert.deepEqual(connection, { registrationId, clientId: before.clientId, ...before.identity,
    hostId: before.owner.hostId, generation: before.generation });
  assert.deepEqual(since(start).filter(changesServer), []);
  assert.deepEqual(await record(), before);

  start = remote.commands.length;
  const { account } = await renew({ connection });
  assert.deepEqual(since(start).filter(changesServer), [SHARED_ROOT_TIGHTEN_COMMAND]);
  assert.ok(since(start).indexOf(SHARED_ROOT_TIGHTEN_COMMAND) < since(start).indexOf(renewalLive));
  const carriers = remote.commands.slice(start).filter(item => item.input?.includes("fake-renewed"));
  assert.deepEqual(carriers.map(item => item.command), [renewalLive], "the tokens travel once, on standard input");
  assert.equal(JSON.stringify(since(start)).includes("fake-renewed"), false);
  assert.equal(JSON.stringify(account).includes("fake-renewed"), false);
  const after = await record();
  assert.equal(account.generation, after.generation);
  assert.deepEqual([after.clientId, after.owner, after.acceptedHandoff, after.planEnabled, after.session.refreshToken],
    [before.clientId, before.owner, before.acceptedHandoff, true, "fake-renewed-refresh"]);
  assert.deepEqual(remote.files, files);
  assert.equal((await reviewVpsSiwcReplacement(scope)).containerId, containerId);
});

test("a stopped VPS sidecar takes over a repeated sign-in under the operation lock and is started afterwards", async t => {
  const { remote, scope, since, record, renew, pause } = await renewableOwner(t);
  const { renewal, renewalLive, runningService } = createVerificationCommands();
  await pause();
  const { imageId } = await reviewVpsSiwcReplacement(scope);
  let start = remote.commands.length;
  const connection = await readVpsSiwcConnection(scope);
  assert.deepEqual(since(start).filter(changesServer), [], "reading does not start it");

  start = remote.commands.length;
  const { account } = await renew({ connection });
  assert.equal(account.planEnabled, true);
  const commands = since(start);
  assert.equal(commands.includes(renewalLive), false);
  const order = [commands.findIndex(command => command.includes(LOCK_ACQUIRE)), commands.indexOf(SHARED_ROOT_TIGHTEN_COMMAND),
    commands.indexOf(renewal), commands.findIndex(command => command.includes(" up -d ")), commands.indexOf(runningService),
    commands.findIndex(command => command.endsWith(LOCK_RELEASE))];
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(order[0] >= 0, String(order));
  assert.deepEqual(commands.filter(changesServer).filter(command => !command.includes(".openai-oauth-operation.lock")),
    [SHARED_ROOT_TIGHTEN_COMMAND, commands[order[3]]]);
  const status = await getVpsSiwcInstallationStatus(scope);
  assert.deepEqual([status.state, status.account.generation], ["owned", (await record()).generation]);
  assert.equal((await reviewVpsSiwcReplacement(scope)).imageId, imageId, "the same image, not a rebuilt one");
});

test("a sign-in renewal is refused before it is sent for another installation, account, permission or an unconfirmed request", async t => {
  const { remote, scope, since, record, renew, pause } = await renewableOwner(t);
  const { renewal, renewalLive } = createVerificationCommands();
  const before = await record();
  const connection = await readVpsSiwcConnection(scope);
  const other = { ...connection, registrationId: "registration_other" };
  let start = remote.commands.length;
  for (const [fields, reason] of [
    [{ confirmed: false }, /Confirm/u], [{ confirmed: "yes" }, /Confirm/u],
    [{ identity: { ...before.identity, subject: "someone-else" } }, /different account/u],
    [{ tokens: { ...renewedTokens, scope: "openid profile offline_access" } }, { code: "access_denied", recovery: "enable-plan" }],
    [{ reviewedTarget: { ...scope.reviewedTarget, fingerprint: "SHA256:other" } }, /identity differs/u],
  ]) await assert.rejects(renew({ connection, ...fields }), reason);
  await assert.rejects(readVpsSiwcConnection({ ...scope, registrationId: "../auth" }));
  assert.deepEqual(since(start), [], "nothing reached the server");

  const refused = async operation => {
    start = remote.commands.length;
    await assert.rejects(operation);
    assert.deepEqual(since(start).filter(command => command === renewal || command === renewalLive), []);
  };
  await refused(readVpsSiwcConnection({ ...scope, registrationId: "registration_other" }));
  await refused(renew({ connection: other }));
  for (const [fault, value] of Object.entries({ n8nContainerId: "f".repeat(64), networkId: "f".repeat(64),
    hostConfig: { ReadonlyRootfs: false }, service: { command: ["node", "/tmp/foreign.mjs"] } })) {
    remote.faults[fault] = value;
    await refused(readVpsSiwcConnection(scope));
    await refused(renew({ connection }));
    delete remote.faults[fault];
  }

  // The companion refuses an outdated generation itself, and that answer never repeats what was sent.
  await assert.rejects(renew({ connection: { ...connection, generation: randomUUID() } }),
    error => /did not confirm/u.test(error.message) && !/fake-renewed/u.test(`${error.stack}${error.cause}`));
  assert.deepEqual(await record(), before);

  await pause();
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => command.includes(LOCK_ACQUIRE) ? { code: 1, stdout: "" } : exec(command, options);
  const stopped = await readVpsSiwcConnection(scope);
  await refused(renew({ connection: stopped }));
});

test("a renewal that the sidecar does not confirm is never reported as saved, and a stopped sidecar stays stopped", async t => {
  const { remote, scope, since, renew, pause } = await renewableOwner(t);
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    const result = await exec(command, options);
    if (!options?.input?.includes("fake-renewed")) return result;
    const { account } = JSON.parse(result.stdout);
    return { ...result, stdout: JSON.stringify({ account: { ...account, planEnabled: false } }) };
  };
  await assert.rejects(renew(), /could not be confirmed/u);
  await pause();
  const start = remote.commands.length;
  await assert.rejects(renew(), /could not be confirmed/u);
  assert.equal(since(start).some(command => command.includes(" up -d ")), false);
  assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "stopped");
});

test("a connection lost while a running sidecar saves its sign-in leaves no lock, and the next refresh works", async t => {
  const { remote, scope, since, record, renew } = await renewableOwner(t);
  const { renewalLive } = createVerificationCommands();
  const exec = remote.exec.bind(remote);
  remote.exec = async (command, options) => {
    const result = await exec(command, options);
    if (command === renewalLive && options.input.includes("fake-renewed")) {
      throw Object.assign(new Error("SSH channel lost"), { remoteOutcomeUnknown: true });
    }
    return result;
  };
  const start = remote.commands.length;
  await assert.rejects(renew(), { remoteOutcomeUnknown: true });
  assert.deepEqual(since(start).filter(changesServer), [SHARED_ROOT_TIGHTEN_COMMAND]);
  assert.equal((await record()).session.refreshToken, "fake-renewed-refresh", "it was saved after all");
  remote.exec = exec;
  assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "owned");
  const { account } = await renew({ tokens: { ...renewedTokens, refresh_token: "fake-renewed-again" } });
  assert.equal(account.session, "connected");
  assert.equal((await record()).session.refreshToken, "fake-renewed-again");
});

test("a stopped sidecar that starts with a published port after its renewal is stopped again and keeps the new sign-in", async t => {
  for (const unknown of [false, true]) await t.test(unknown ? "the stop is not confirmed" : "the stop is confirmed", async t => {
    const { remote, scope, since, record, renew, pause } = await renewableOwner(t);
    await pause();
    Object.assign(remote.faults, { publishedHostPort: true, unknownStop: unknown });
    const start = remote.commands.length;
    await assert.rejects(renew(), error => {
      assert.deepEqual([error.runtimeState, error.remoteOutcomeUnknown === true], unknown ? ["unknown", true] : ["stopped", false]);
      return true;
    });
    assert.equal(since(start).some(command => command.endsWith(LOCK_RELEASE)), !unknown);
    assert.equal((await record()).session.refreshToken, "fake-renewed-refresh");
    if (!unknown) assert.equal((await getVpsSiwcInstallationStatus(scope)).state, "stopped");
  });
});
