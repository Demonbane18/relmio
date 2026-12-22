import assert from "node:assert/strict";
import test from "node:test";
import { getLocalDashboardStatus } from "../src/services/local-dashboard.js";
import { startIsolatedWizard } from "./helpers/siwc-wizard.js";

const dockerHost = "unix:///var/run/docker.sock";
const projectName = `relmio-local-n8n-${"a".repeat(32)}`;
const containerName = `${projectName}-n8n-1`;
const networkName = `${projectName}_edge`;
const containerId = "a".repeat(64);
const networkId = "b".repeat(64);
const sessionToken = "local-stack-server-regression-session-token";

async function startWizard(t, services) {
  const wizard = await startIsolatedWizard({ sessionToken, services: {
    async acquireLocalEndpointChangeLock() { return async () => {}; },
    async getLocalN8nStackStatus() { return { managed: false, state: "absent" }; },
    ...services,
  } });
  t.after(() => wizard.close());
  return wizard;
}

async function request(wizard, url, body) {
  const response = await fetch(`${wizard.origin}${url}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-Setup-Token": sessionToken,
      ...(body === undefined ? {} : { Origin: wizard.origin }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test("dashboard preserves only a positive n8n update flag without changing resume or removal", async t => {
  const absent = async () => ({ managed: false, state: "absent" });
  const snapshot = {
    target: "local-n8n-stack", publicAccess: "none", localUrl: "http://localhost:5679",
    ngrokPublicUrl: null, n8nContainerName: containerName, networkName, assistantMode: "disabled",
    endpoints: { n8nLocal: "http://localhost:5679", ngrokPublic: null },
    components: { n8n: true, ngrok: false, codeSandbox: false, searxng: false },
    canResume: true, canRemove: true, n8nUpdateAvailable: true,
  };
  const wizard = await startWizard(t, {
    getLocalN8nStackStatus: async () => ({ managed: true, state: "stopped", snapshot }),
    getLocalDashboardStatus: ({ inspectLocalN8nStack }) => getLocalDashboardStatus({
      getDockerStatus: async () => ({ dockerAvailable: true, dockerVersion: "28.0", composeVersion: "2.27" }),
      inspectLocalN8nStack, inspectLocalEndpoint: absent, inspectLocalN8nSidecar: absent,
      inspectLocalN8nAssistant: absent, inspectLocalN8nSuperGrok: absent, inspectLocalN8nClaude: absent,
      inspectLocalN8nModel: async () => ({ status: "absent" }),
    }),
  });
  const dashboardStack = async () => {
    const response = await request(wizard, "/api/local/dashboard");
    assert.equal(response.status, 200);
    return response.body.services.find(service => service.target === snapshot.target);
  };
  const stack = await dashboardStack();
  assert.equal(stack.snapshot.n8nUpdateAvailable, true);
  assert.deepEqual(stack.actions, ["resume", "remove"]);
  snapshot.n8nUpdateAvailable = "untrusted Docker text";
  assert.equal((await dashboardStack()).snapshot.n8nUpdateAvailable, undefined);
});

const upgradePath = "/api/local/n8n/stack/upgrade/";
const review = Object.freeze({ fromVersion: "2.42.5", toVersion: "2.50.17", bytes: 200, freeBytes: 5000000000,
  publicAccess: "ngrok", unsafe: "secret-value" });
const operationId = "d".repeat(32);
const backup = { operationId, location: `~/.relmio/local/n8n-backups/${operationId}`, volume: `${projectName}_n8n-data`,
  version: "2.42.5", bytes: 200, ageMs: 5000, key: "secret-value" };

test("upgrade requires a current review, runs independently of the tab and sanitizes every result", async t => {
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  let applied;
  let status = { pending: false, backups: [] };
  const wizard = await startWizard(t, {
    reviewLocalN8nStackUpgrade: async () => review,
    getLocalN8nStackUpgradeStatus: async () => status,
    upgradeLocalN8nStack: async args => {
      applied = args;
      args.onProgress({ phase: "backing-up", operationId, privateKey: "secret-value" });
      started.resolve();
      await gate.promise;
      status = { pending: false, outcome: "updated", operationId, phase: "starting", backups: [backup], privateKey: "secret-value" };
      return status;
    },
  });
  t.after(gate.resolve);
  const action = (name, body) => request(wizard, upgradePath + name, body);
  assert.equal((await action("plan", { path: "/tmp" })).status, 400);
  const stale = await action("plan", {});
  assert.equal(stale.status, 200);
  assert.doesNotMatch(JSON.stringify(stale.body), /secret-value/u);
  assert.equal(stale.body.fromVersion, review.fromVersion);
  await request(wizard, "/api/local/discard", {});
  assert.equal((await action("apply", { reviewId: stale.body.reviewId, confirmed: true })).status, 409);
  const { reviewId } = (await action("plan", {})).body;
  assert.equal((await action("apply", { reviewId, confirmed: false })).status, 400);
  assert.equal((await action("apply", { reviewId, confirmed: true, image: "fake" })).status, 400);
  assert.equal((await action("apply", { reviewId, confirmed: true })).status, 202);
  await started.promise;
  assert.equal(applied.review, review);
  assert.equal(applied.confirmed, true);
  assert.equal((await action("apply", { reviewId, confirmed: true })).status, 409);
  assert.equal((await request(wizard, "/api/local/n8n/stack/remove", { confirmed: true })).status, 409);
  assert.equal((await request(wizard, "/api/local/discard", {})).status, 200);
  const running = await action("status");
  assert.equal(running.body.phase, "backing-up");
  assert.doesNotMatch(JSON.stringify(running.body), /secret-value/u);
  gate.resolve();
  const done = await action("status");
  assert.equal(done.body.outcome, "updated");
  assert.equal(done.body.backups[0].operationId, operationId);
  assert.doesNotMatch(JSON.stringify(done.body), /secret-value/u);
  assert.equal((await action("apply", { reviewId, confirmed: true })).status, 409);
});

test("an attempt that fails before it starts is not hidden behind an older result", async t => {
  const wizard = await startWizard(t, {
    reviewLocalN8nStackUpgrade: async () => review,
    upgradeLocalN8nStack: async () => { throw Object.assign(new Error("secret-value"), { code: "INSUFFICIENT_SPACE" }); },
    getLocalN8nStackUpgradeStatus: async () => ({ pending: false, outcome: "restored", stackState: "running", operationId,
      fromVersion: "2.42.5", toVersion: "2.50.17", phase: "starting", backups: [backup] }),
  });
  const { reviewId } = (await request(wizard, upgradePath + "plan", {})).body;
  assert.equal((await request(wizard, upgradePath + "apply", { reviewId, confirmed: true })).status, 202);
  const { body } = await request(wizard, upgradePath + "status");
  assert.equal(body.outcome, undefined);
  assert.equal(body.stackState, undefined);
  assert.equal(body.code, "INSUFFICIENT_SPACE");
  assert.match(body.error, /Nothing was changed/u);
  assert.equal(body.backups.length, 1);
  assert.doesNotMatch(JSON.stringify(body), /secret-value/u);
});

test("a failed attempt never hides an update that another Relmio window finished later", async t => {
  const saved = (pending, id, outcome) => ({ pending, phase: "starting", operationId: id, fromVersion: "2.42.5", toVersion: "2.50.17",
    backups: [], ...(pending ? {} : { outcome, stackState: "running" }) });
  const newer = "f".repeat(32);
  for (const [first, hidden] of [[saved(false, operationId, "restored"), true], [{ pending: false, backups: [] }, true], [saved(true, newer), false]]) {
    let status = first;
    const wizard = await startWizard(t, {
      reviewLocalN8nStackUpgrade: async () => review,
      upgradeLocalN8nStack: async () => { throw Object.assign(new Error("busy"), { code: "BUSY" }); },
      getLocalN8nStackUpgradeStatus: async () => status,
    });
    const read = async () => (await request(wizard, upgradePath + "status")).body;
    const { reviewId } = (await request(wizard, upgradePath + "plan", {})).body;
    assert.equal((await request(wizard, upgradePath + "apply", { reviewId, confirmed: true })).status, 202);
    if (hidden) assert.deepEqual([(await read()).code, (await read()).outcome], ["BUSY", undefined]);
    status = saved(false, newer, "updated");
    const { code, outcome } = await read();
    assert.deepEqual([code, outcome], [undefined, "updated"]);
  }
});

test("lock release warnings preserve the completed result and failed copies are labeled separately", async t => {
  const failedCopy = { ...backup, failed: true, bytes: null, volume: `relmio-n8n-data-${"a".repeat(32)}-${operationId}` };
  const result = { pending: false, outcome: "restored", operationId, backups: [failedCopy] };
  const wizard = await startWizard(t, {
    reviewLocalN8nStackUpgrade: async () => review,
    upgradeLocalN8nStack: async () => ({ ...result, code: "LOCAL_N8N_LIFECYCLE_LOCK_RELEASE" }),
    getLocalN8nStackUpgradeStatus: async () => result,
  });
  const { reviewId } = (await request(wizard, upgradePath + "plan", {})).body;
  assert.equal((await request(wizard, upgradePath + "apply", { reviewId, confirmed: true })).status, 202);
  const status = await request(wizard, upgradePath + "status");
  assert.equal(status.body.outcome, "restored");
  assert.equal(status.body.code, "LOCAL_N8N_LIFECYCLE_LOCK_RELEASE");
  assert.equal(status.body.backups[0].failed, true);
  assert.doesNotMatch(JSON.stringify(status.body), /secret-value/u);
});

test("recovery and backup deletion allow a dashboard reload without cancelling the operation", async t => {
  const recovery = Promise.withResolvers();
  const deletion = Promise.withResolvers();
  const deletionStarted = Promise.withResolvers();
  let pending = true;
  t.after(() => { recovery.resolve(); deletion.resolve(); });
  const wizard = await startWizard(t, {
    getLocalN8nStackUpgradeStatus: async () => ({ pending, toVersion: "2.42.5", backups: [] }),
    recoverLocalN8nStackUpgrade: async () => {
      await recovery.promise;
      pending = false;
      return { pending, toVersion: "2.42.5", backups: [] };
    },
    deleteLocalN8nStackBackup: async () => {
      deletionStarted.resolve();
      await deletion.promise;
      return { operationId, deleted: true };
    },
  });
  const action = (name, body) => request(wizard, upgradePath + name, body);
  assert.equal((await action("recover", { confirmed: true })).status, 202);
  assert.equal((await action("status")).body.recovering, true);
  assert.equal((await request(wizard, "/api/local/discard", {})).status, 200);
  recovery.resolve();
  assert.equal((await action("status")).body.toVersion, "2.42.5");
  const deleting = action("delete-backup", { operationId, confirmed: true });
  await deletionStarted.promise;
  assert.equal((await request(wizard, "/api/local/discard", {})).status, 200);
  deletion.resolve();
  assert.equal((await deleting).status, 200);
});

test("preview rejects every upgrade operation before a live service can run", async t => {
  const wizard = await startIsolatedWizard({ sessionToken, previewMode: true });
  t.after(() => wizard.close());
  for (const name of ["plan", "apply", "recover", "delete-backup", "status"]) {
    const result = await request(wizard, upgradePath + name, name === "status" ? undefined : {});
    assert.equal(result.status, 403);
  }
});

test("upgrade routes require session, origin, exact confirmations and redact unexpected service failures", async t => {
  const calls = [];
  const wizard = await startWizard(t, {
    reviewLocalN8nStackUpgrade: async () => { throw Object.assign(new Error("secret-value"), { code: "INSUFFICIENT_SPACE" }); },
    getLocalN8nStackUpgradeStatus: async () => ({ pending: true, outcome: "recovery-required", backups: [] }),
    recoverLocalN8nStackUpgrade: async input => { calls.push(input); return { pending: false, outcome: "restored", backups: [] }; },
    deleteLocalN8nStackBackup: async input => { calls.push(input); return { operationId, deleted: true, unsafe: "secret-value" }; },
  });
  const action = (name, body) => request(wizard, upgradePath + name, body);
  assert.equal((await fetch(wizard.origin + upgradePath + "status")).status, 401);
  const cross = await fetch(wizard.origin + upgradePath + "recover", { method: "POST",
    headers: { "X-Setup-Token": sessionToken, Origin: "https://untrusted.test" } });
  assert.equal(cross.status, 403);
  const denied = await action("plan", {});
  assert.equal(denied.body.code, "INSUFFICIENT_SPACE");
  assert.match(denied.body.error ?? denied.body.message, /Nothing was changed/u);
  assert.doesNotMatch(JSON.stringify(denied.body), /secret-value/u);
  for (const invalid of [{}, { confirmed: false }, { confirmed: true, path: "bad" }]) {
    assert.equal((await action("recover", invalid)).status, 400);
    assert.equal((await action("delete-backup", invalid)).status, 400);
  }
  assert.equal((await action("delete-backup", { operationId: "../other", confirmed: true })).status, 400);
  assert.deepEqual(calls, []);
  assert.equal((await action("recover", { confirmed: true })).status, 202);
  assert.deepEqual((await action("delete-backup", { operationId, confirmed: true })).body, { operationId, deleted: true });
  assert.equal(calls[0].confirmed, true);
  assert.deepEqual(calls[1], { operationId, confirmed: true });
});

test("dashboard gives only recovery for interrupted updates and only offers updates to healthy stacks", async t => {
  const absent = async () => ({ managed: false, state: "absent" });
  let upgrade = { pending: false, backups: [] };
  const snapshot = { target: "local-n8n-stack", publicAccess: "none", localUrl: "http://localhost:5679",
    ngrokPublicUrl: null, n8nContainerName: containerName, networkName, assistantMode: "disabled",
    endpoints: { n8nLocal: "http://localhost:5679", ngrokPublic: null },
    components: { n8n: true, ngrok: false, codeSandbox: false, searxng: false },
    canResume: false, canRemove: true, n8nUpdateAvailable: true };
  const wizard = await startWizard(t, {
    getLocalN8nStackUpgradeStatus: async () => upgrade,
    getLocalN8nStackStatus: async () => ({ managed: true, state: "healthy", snapshot }),
    getLocalDashboardStatus: inspectors => getLocalDashboardStatus({
      ...inspectors, getDockerStatus: async () => ({ dockerAvailable: true, dockerVersion: "28.0", composeVersion: "2.27" }),
      inspectLocalEndpoint: absent, inspectLocalN8nSidecar: absent, inspectLocalN8nAssistant: absent, inspectLocalN8nSuperGrok: absent,
      inspectLocalN8nClaude: absent, inspectLocalN8nModel: async () => ({ status: "absent" }),
    }),
  });
  const stack = async () => (await request(wizard, "/api/local/dashboard")).body.services.find(item => item.target === snapshot.target);
  assert.deepEqual((await stack()).actions, ["upgrade", "remove"]);
  upgrade = { pending: true, phase: "starting", backups: [] };
  assert.deepEqual((await stack()).actions, ["upgrade-status"]);
  upgrade.outcome = "recovery-required";
  assert.deepEqual((await stack()).actions, ["recover-upgrade"]);
  assert.equal((await stack()).snapshot, null);
});

test("private stack plan rejects ngrok fields and installs without public confirmation", async t => {
  let installed;
  const wizard = await startWizard(t, {
    async getLocalDockerStatus() { return { dockerAvailable: true, dockerHost }; },
    async installLocalN8nStack(input) {
      installed = input;
      return { target: "local-n8n-stack", publicAccess: "none", localUrl: "http://localhost:5679",
        ngrokPublicUrl: null, n8nContainerName: containerName, networkName, projectName,
        containerServices: ["n8n"], networks: ["edge"], assistantSettings: null,
        assistantMode: "disabled", hostPublication: "n8n http://127.0.0.1:5679",
        deploymentMode: "new-disposable-stack" };
    },
  });
  const body = { target: "local-n8n-stack", publicAccess: "none", n8nPort: 5679,
    timezone: "Asia/Manila", assistantMode: "disabled" };
  const rejected = await request(wizard, "/api/local/plan", { ...body, ngrokHostname: "example.ngrok.app" });
  assert.equal(rejected.status, 400);
  const plan = await request(wizard, "/api/local/plan", body);
  assert.equal(plan.status, 200);
  assert.equal(plan.body.plan.publicAccess, "none");
  assert.equal(plan.body.plan.ngrokPublicUrl, null);
  const bad = await request(wizard, "/api/local/install", { planId: plan.body.planId, confirmed: true,
    basicAuthPassword: "secret-value" });
  assert.equal(bad.status, 400);
  const result = await request(wizard, "/api/local/install", { planId: plan.body.planId, confirmed: true });
  assert.equal(result.status, 200);
  assert.equal(result.body.publicAccess, "none");
  assert.equal(result.body.networkName, networkName);
  assert.equal(Object.hasOwn(installed, "publicExposureConfirmation"), false);
  assert.deepEqual(installed.secrets, {});
});

test("discovery matches managed container ID and network; import failures leave SuperGrok key available", async t => {
  let input;
  const marker = { projectName, dockerHost, assistantMode: "disabled" };
  const wizard = await startWizard(t, {
    async discoverLocalN8nSidecarTargets() { return { dockerAvailable: true, dockerHost, containers: [
      { containerId, containerName, image: "docker.io/n8nio/n8n:2.42.5",
        networks: [{ dockerNetworkId: networkId, networkName, disposable: false }] },
      { containerId: "c".repeat(64), containerName, image: "docker.io/n8nio/n8n:2.42.5",
        networks: [{ dockerNetworkId: networkId, networkName, disposable: false }] },
    ] }; },
    async getManagedLocalN8nStackTarget() { return { marker, containerId }; },
    async importLocalStackN8nCredential(value) { input = value; return { state: "failed", name: "Relmio SuperGrok" }; },
    async installLocalN8nSuperGrok({ plan }) { return { target: "n8n-supergrok-oauth",
      endpoint: "http://n8n-supergrok:14502/v1", baseUrl: "http://n8n-supergrok:14502/v1",
      protocol: "openai-chat-completions", networkName: plan.networkName,
      n8nContainerName: plan.n8nContainerName, hostPublication: "none",
      clientKey: "S".repeat(43), credentialShownOnce: true, deploymentMode: "installed" }; },
  });
  const discovery = await request(wizard, "/api/local/n8n/discover");
  assert.equal(discovery.status, 200);
  assert.equal(discovery.body.containers[0].managedStack, true);
  assert.equal(discovery.body.containers[0].recommendedNetwork, networkName);
  assert.equal(discovery.body.containers[1].managedStack, false);
  const plan = await request(wizard, "/api/local/plan", {
    target: "n8n-supergrok-oauth", n8nContainerId: containerId, dockerNetworkId: networkId,
  });
  assert.equal(plan.status, 200);
  const installed = await request(wizard, "/api/local/install", { planId: plan.body.planId, confirmed: true });
  assert.equal(installed.status, 200);
  assert.deepEqual(installed.body.n8nCredential, { state: "failed", name: "Relmio SuperGrok" });
  assert.equal(installed.body.clientCredential, "S".repeat(43));
  assert.equal(input.credential.apiKey, "S".repeat(43));
  assert.equal(JSON.stringify(installed.body.n8nCredential).includes(input.credential.apiKey), false);
});

test("Assistant plan refuses managed n8n already configured at stack setup", async t => {
  const wizard = await startWizard(t, {
    async discoverLocalN8nSidecarTargets() { return { dockerAvailable: true, dockerHost, containers: [
      { containerId, containerName, image: "docker.io/n8nio/n8n:2.42.5",
        networks: [{ dockerNetworkId: networkId, networkName, disposable: false }] },
    ] }; },
    async getManagedLocalN8nStackTarget() { return { marker: { projectName, dockerHost, assistantMode: "sandbox" }, containerId }; },
  });
  const response = await request(wizard, "/api/local/plan", {
    target: "n8n-ai-assistant", n8nContainerId: containerId,
    dockerNetworkId: networkId, includeSearxng: false,
  });
  assert.equal(response.body.error, "This n8n already has Assistant tools from its setup.");
  assert.equal(response.status, 409);
});
