import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { PREVIEW_FIXTURES, createPreviewServices } from "../scripts/preview.js";
import { ASK_GUIDES, ASK_LIMITS, ASK_NOTICE_VERSION, ASK_PAGES } from "../src/domain/ask-relmio.js";
import { createAskRelmioService } from "../src/services/ask-relmio.js";
import { lookupError } from "../src/ui/guide.js";
import { GUIDE_ERRORS } from "../src/ui/guide/errors.js";
import { startWizardServer } from "../src/web/server.js";
import { siwcAccount, startIsolatedWizard } from "./helpers/siwc-wizard.js";
import { verifiedSshFixture } from "./helpers/ssh-session.js";

const sessionToken = "ask-relmio-test-session-token-long-enough-1234";
const SENSITIVE = Object.freeze({
  host: "srv842113.hstgr.cloud", ip: "203.0.113.7", username: "deployops", container: "acme-n8n-prod",
  network: "acme_backend_net", project: "acmestack", password: "Sunny-2026!",
  fingerprint: "SHA256:AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCDEFG",
});
const READY_BODY = Object.freeze({ question: "Why does my network fail?", page: "vps", step: "n8n", error: null, model: "listed-model" });
const prepareBody = (overrides = {}) => ({ ...READY_BODY, ...overrides });

async function start(t, { services, ...options } = {}) {
  const wizard = await startIsolatedWizard({ sessionToken, ...options, services });
  t.after(() => wizard.close());
  return wizard;
}

async function call(wizard, path, { method = "GET", body, token = sessionToken, origin = wizard.origin } = {}) {
  const response = await fetch(`${wizard.origin}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token === null ? {} : { "X-Setup-Token": token }),
      ...(method === "GET" ? {} : { Origin: origin }),
    },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
}

const account = (overrides = {}) => ({ ...siwcAccount, ...overrides });
function withAccount(overrides, { hostReady = true } = {}) {
  const record = account(overrides);
  return {
    async listAuthRegistrations() { return [record]; },
    async getAuthStatus() { return { ...record, exists: hostReady }; },
  };
}

// The same selected registration in every state Ask Relmio tells apart.
const ACCOUNT_CASES = Object.freeze([
  ["ready", {}, {}, "ready", "none"],
  ["no-account", null, {}, "no-account", "none"],
  ["host not ready", {}, { hostReady: false }, "no-account", "none"],
  ["identity-only", { planPermission: "not-granted", planEnabled: false }, {}, "identity-only", "enable-plan"],
  ["plan-paused", { planEnabled: false }, {}, "plan-paused", "enable-plan"],
  ["notice-pending", { needsPlanWelcome: true }, {}, "notice-pending", "none"],
  ["reauthorize", { session: "reauthorize" }, {}, "reauthorize", "reauthorize"],
  ["signed-out", { session: "signed-out" }, {}, "reauthorize", "reauthorize"],
  ["transferred", { ownership: "transferred" }, {}, "transferred", "review-again"],
  ["transfer-pending", { ownership: "handoff-pending" }, {}, "transfer-pending", "none"],
]);

function accountServices(overrides, options) {
  return overrides === null
    ? { async listAuthRegistrations() { return []; }, async getAuthStatus() { return { exists: false }; } }
    : withAccount(overrides, options);
}

test("every Ask Relmio route needs the session token and, for POST, the wizard's origin", async (t) => {
  const wizard = await start(t);
  for (const [method, path] of [["GET", "/api/ask/status"], ["POST", "/api/ask/prepare"], ["POST", "/api/ask/reset"], ["POST", "/api/ask/send"]]) {
    const body = method === "POST" ? {} : undefined;
    assert.equal((await call(wizard, path, { method, body, token: null })).status, 401, `${method} ${path} without a token`);
    assert.equal((await call(wizard, path, { method, body, token: "wrong-token".repeat(5) })).status, 401, `${method} ${path} with a wrong token`);
  }
  for (const path of ["/api/ask/prepare", "/api/ask/reset"]) {
    const result = await call(wizard, path, { method: "POST", body: path.endsWith("reset") ? {} : prepareBody(), origin: "http://evil.example" });
    assert.equal(result.status, 403, `${path} from another origin`);
    assert.equal(wizard.origin === "http://evil.example", false);
  }
});

test("Ask Relmio routes accept only their method, and no send route exists", async (t) => {
  const wizard = await start(t);
  assert.equal((await call(wizard, "/api/ask/status", { method: "POST", body: {} })).status, 405);
  assert.equal((await call(wizard, "/api/ask/prepare")).status, 405);
  assert.equal((await call(wizard, "/api/ask/reset")).status, 405);
  assert.equal((await call(wizard, "/api/ask/prepare", { method: "PUT", body: prepareBody() })).status, 405);
  for (const [method, path] of [["POST", "/api/ask/send"], ["GET", "/api/ask/send"], ["POST", "/api/ask/consent"], ["GET", "/api/ask/"]]) {
    const result = await call(wizard, path, { method, body: method === "POST" ? { askId: "A".repeat(22) } : undefined });
    assert.equal(result.status, 404, `${method} ${path}`);
  }
});

test("prepare and reset refuse oversized bodies, bad JSON and keys the route does not define", async (t) => {
  const wizard = await start(t);
  const big = JSON.stringify(prepareBody({ question: "x".repeat(40_000) }));
  assert.equal((await call(wizard, "/api/ask/prepare", { method: "POST", body: big })).status, 413);
  assert.equal((await call(wizard, "/api/ask/reset", { method: "POST", body: JSON.stringify({ pad: "x".repeat(40_000) }) })).status, 413);
  assert.equal((await call(wizard, "/api/ask/prepare", { method: "POST", body: "{not json" })).status, 400);
  const refused = [
    { ...READY_BODY, extra: true }, { ...READY_BODY, error: { code: "x_code", unknown: 1 } }, { ...READY_BODY, error: [] },
    { ...READY_BODY, error: { code: 12 } }, { ...READY_BODY, error: { retryBlocked: "yes" } }, { ...READY_BODY, error: { status: "400" } },
    { ...READY_BODY, page: "admin" }, { ...READY_BODY, page: undefined }, { ...READY_BODY, step: "Bad Step" }, { ...READY_BODY, step: 3 },
    { ...READY_BODY, model: "bad model!" }, { ...READY_BODY, model: "" }, { ...READY_BODY, question: 5 }, null, [], "text",
  ];
  const { model, ...withoutModel } = READY_BODY;
  refused.push(withoutModel);
  for (const body of refused) {
    const result = await call(wizard, "/api/ask/prepare", { method: "POST", body: JSON.stringify(body) });
    assert.equal(result.status, 400, JSON.stringify(body));
  }
  for (const body of [{ extra: 1 }, { askId: "x" }, [], null]) {
    assert.equal((await call(wizard, "/api/ask/reset", { method: "POST", body: JSON.stringify(body) })).status, 400, JSON.stringify(body));
  }
});

for (const [name, overrides, options, reason, recovery] of ACCOUNT_CASES) {
  test(`status and prepare for a ${name} account`, async (t) => {
    const wizard = await start(t, { services: accountServices(overrides, options) });
    const status = await call(wizard, "/api/ask/status");
    assert.equal(status.status, 200);
    assert.equal(status.json.reason, reason);
    assert.equal(status.json.canReview, reason === "ready");
    for (const secret of [siwcAccount.email, siwcAccount.label, siwcAccount.registrationId, siwcAccount.generation, siwcAccount.ownerHostId]) {
      assert.equal(status.text.includes(secret), false, `status leaked ${secret}`);
    }
    const prepared = await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody() });
    if (reason === "ready") {
      assert.equal(prepared.status, 200);
    } else {
      assert.equal(prepared.status, 409);
      assert.equal(prepared.json.code, "ask_unavailable");
      assert.equal(prepared.json.recovery, recovery);
      assert.equal(Object.hasOwn(prepared.json, "askId"), false);
    }
  });
}

test("status reports a stable not-available answer for sending and nothing about the account", async (t) => {
  const wizard = await start(t);
  const { status, json } = await call(wizard, "/api/ask/status");
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(json).sort(), ["canReview", "canSend", "cap", "enabled", "inFlight", "noticeVersion", "reason", "sendReason", "used"]);
  assert.deepEqual(json, {
    reason: "ready", canReview: true, canSend: false, sendReason: "not-in-this-build", enabled: false,
    noticeVersion: ASK_NOTICE_VERSION, used: 0, cap: ASK_LIMITS.cap, inFlight: false,
  });
});

test("sanitized preview reviews a question with the model preview and still cannot send", async (t) => {
  const wizard = await start(t, { previewMode: true });
  const status = await call(wizard, "/api/ask/status");
  assert.deepEqual([status.json.reason, status.json.canReview, status.json.canSend], ["preview", true, false]);
  const prepared = await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody() });
  assert.equal(prepared.status, 200);
  assert.equal(prepared.json.model, "preview");
  assert.equal(JSON.parse(prepared.json.request).model, "preview");
});

// What `npm run preview` serves: the launcher's own fixtures and services.
for (const fixture of PREVIEW_FIXTURES) {
  test(`the preview launcher's ${fixture} fixture builds a review and sends nothing`, async (t) => {
    const storageRoot = await mkdtemp(join(tmpdir(), "ask-preview-"));
    t.after(() => rm(storageRoot, { recursive: true, force: true }));
    const wizard = await startWizardServer({ sessionToken, storageRoot, services: createPreviewServices(fixture),
      previewMode: true, previewFixture: fixture });
    t.after(() => wizard.close());
    const status = await call(wizard, "/api/ask/status");
    assert.deepEqual([status.json.reason, status.json.canReview, status.json.canSend, status.json.enabled], ["preview", true, false, false]);
    const prepared = await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody({ question: "Why does my network fail?" }) });
    assert.equal(prepared.status, 200);
    assert.equal(prepared.json.model, "preview");
    assert.equal(JSON.parse(prepared.json.request).model, "preview");
    for (const value of ["preview@example.test", "Preview account", "preview_registration_1"]) {
      assert.equal(prepared.text.includes(value) || status.text.includes(value), false, value);
    }
  });
}

test("a sign-in in progress pauses review and prepare", async (t) => {
  const services = { async startOAuthLogin() { return { launchMode: "system-browser", completion: new Promise(() => {}), cancel() {} }; } };
  const wizard = await start(t, { services });
  assert.equal((await call(wizard, "/api/ask/status")).json.reason, "ready");
  assert.equal((await call(wizard, "/api/oauth/login", { method: "POST", body: { purpose: "sign-in" } })).status, 200);
  const status = await call(wizard, "/api/ask/status");
  assert.deepEqual([status.json.reason, status.json.canReview], ["busy", false]);
  const prepared = await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody() });
  assert.deepEqual([prepared.status, prepared.json.code, prepared.json.recovery], [409, "ask_unavailable", "none"]);
});

function vpsServices() {
  return {
    async scanHostFingerprint() { return SENSITIVE.fingerprint; },
    async connectVerified(request) {
      return verifiedSshFixture(request, {
        close() {},
        host: { os: "Ubuntu 24.04.1 LTS", kernel: "6.8.0-117-generic", arch: "x86_64", dockerVersion: "28.3.1", composeVersion: "2.39.1",
          buildxVersion: "0.26.1", memoryBytes: 8 * 1024 ** 3, cpus: 2, security: ["apparmor", "seccomp"] },
      });
    },
    async discoverN8n() {
      return { dockerVersion: "28.3.1", composeVersion: "2.39.1", containers: [{
        id: "4f9c2a1b3d5e", image: "docker.n8n.io/n8nio/n8n:1.123.4", name: SENSITIVE.container, state: "running", composeProject: SENSITIVE.project,
      }] };
    },
    async discoverNetworks() {
      return {
        networks: [SENSITIVE.network, "bridge"], recommended: SENSITIVE.network, instanceAi: { status: "missing" },
        support: {
          [SENSITIVE.network]: { supported: true, reason: null, message: null },
          bridge: { supported: false, reason: "default-bridge", message: "The selected network is Docker's default bridge." },
        },
      };
    },
  };
}

async function connectVps(wizard) {
  const scan = await call(wizard, "/api/ssh/fingerprint", { method: "POST", body: { host: SENSITIVE.host, port: 2222 } });
  assert.equal(scan.status, 200);
  const connected = await call(wizard, "/api/ssh/connect", { method: "POST", body: {
    host: SENSITIVE.host, port: 2222, username: SENSITIVE.username, useAgent: false, privilege: "root",
    password: SENSITIVE.password, expectedFingerprint: scan.json.fingerprint,
  } });
  assert.equal(connected.status, 200);
  assert.equal((await call(wizard, "/api/discover", { method: "POST", body: {} })).status, 200);
  assert.equal((await call(wizard, "/api/networks", { method: "POST", body: { containerName: SENSITIVE.container } })).status, 200);
}

function embeddedContext(request) {
  const instructions = JSON.parse(request).instructions;
  const json = instructions.split("Setup facts from Relmio (JSON):\n")[1].split("\n\nHelp shown for the last error:")[0];
  return JSON.parse(json);
}

test("prepare redacts what the wizard knows and sends only coarse facts", async (t) => {
  const storageRoot = await mkdtemp(join(tmpdir(), "ask-storage-"));
  t.after(() => rm(storageRoot, { recursive: true, force: true }));
  const other = { registrationId: "other_registration_2", generation: "other-generation-0002", identity: "unverified" };
  const services = {
    ...vpsServices(),
    async listAuthRegistrations() { return [siwcAccount, other]; },
    listSiwcModels() { throw new Error("prepare must not read the model catalog"); },
  };
  const wizard = await start(t, { services, storageRoot });
  await connectVps(wizard);
  const question = `My VPS ${SENSITIVE.host} (${SENSITIVE.ip}) refuses SSH as ${SENSITIVE.username}. Container ${SENSITIVE.container} on ` +
    `${SENSITIVE.network}, project ${SENSITIVE.project}. Fingerprint ${SENSITIVE.fingerprint}. My password is ${SENSITIVE.password} ` +
    `Account ${siwcAccount.email} (${siwcAccount.label}), registrations ${siwcAccount.registrationId} and ${other.registrationId} ` +
    `(${other.generation}) in ${homedir()}/.n8n-openai-oauth and ${storageRoot}/registrations.`;
  const prepared = await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody({
    question, error: { code: "vps_network_unsupported", recovery: "fix-request", status: 400 },
  }) });
  assert.equal(prepared.status, 200);
  const { json } = prepared;
  const leaked = [...Object.values(SENSITIVE), siwcAccount.email, siwcAccount.label, siwcAccount.registrationId, siwcAccount.generation,
    other.registrationId, other.generation, homedir(), storageRoot].filter((value) => prepared.text.includes(value));
  assert.deepEqual(leaked, []);
  assert.deepEqual(json.removed.map((entry) => entry.kind), ["server-address", "ip-address", "username", "secret", "fingerprint",
    "path", "container", "network", "project", "email", "account", "id"]);
  assert.deepEqual(json.removed.filter((entry) => ["path", "id"].includes(entry.kind)), [{ kind: "path", count: 2 }, { kind: "id", count: 3 }]);
  assert.match(json.askId, /^[A-Za-z0-9_-]{22}$/u);
  assert.ok(Math.abs(Date.parse(json.expiresAt) - Date.now() - ASK_LIMITS.reviewMs) < 10_000);
  assert.equal(json.model, "listed-model");
  assert.equal(json.requestBytes, Buffer.byteLength(json.request));
  const body = JSON.parse(json.request);
  assert.deepEqual([body.store, body.stream, Object.keys(body)], [false, true, ["model", "instructions", "input", "store", "stream"]]);
  assert.equal(body.input[0].content[0].text, json.question);
  assert.ok(json.sources.length > 0 && json.sources.every((source, index) => source.n === index + 1 && source.doc && source.section));
  const context = embeddedContext(json.request);
  assert.deepEqual([context.page, context.step, context.account], ["vps", { id: "n8n", label: "Choose your n8n" }, "ready"]);
  assert.deepEqual(context.error, { code: "vps_network_unsupported", recovery: "fix-request", status: 400, flags: [] });
  assert.deepEqual([context.server.connected, context.server.rootLogin, context.server.authMethod, context.server.defaultPort],
    [true, true, "password", false]);
  assert.deepEqual(context.discovery, { n8nRunning: 1, n8n: [{ version: "1.123.4", instanceAi: "missing", networks: [
    { kind: "usable", recommended: true }, { kind: "default-bridge", recommended: false }] }] });
  assert.ok(body.instructions.includes("This Docker network cannot be used"), "Help for the last error is included");
});

test("prepare looks up the step and the Help entry from the bundled guide, and ignores what it does not know", async (t) => {
  const wizard = await start(t);
  const ask = async (overrides) => (await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody(overrides) })).json;
  const instructionsOf = (review) => JSON.parse(review.request).instructions;
  const known = await ask({ step: "n8n", error: { retryBlocked: true } });
  const knownContext = embeddedContext(known.request);
  assert.deepEqual([knownContext.step, knownContext.error.flags], [{ id: "n8n", label: "Choose your n8n" }, ["retryBlocked"]]);
  const flagHelp = lookupError(GUIDE_ERRORS, { retryBlocked: true });
  assert.ok(instructionsOf(known).includes(`Help shown for the last error:\n${flagHelp.title}\n${flagHelp.say}\n1. ${flagHelp.steps[0]}`));
  const { GUIDE } = await import("../src/ui/guide/content-vps.js");
  const [firstTip] = GUIDE.chapters.find((chapter) => chapter.id === "n8n").tips;
  assert.ok(instructionsOf(known).includes(`This step's tips:\n- ${firstTip.title}: ${firstTip.say}`));
  assert.equal(instructionsOf(known).includes(firstTip.target), false, "selectors stay out");
  const unknown = await ask({ step: "no-such-step", error: { code: "not_a_real_code", recovery: "none", status: 500 } });
  assert.equal(embeddedContext(unknown.request).step, null);
  assert.ok(instructionsOf(unknown).includes("This step's tips:\nNone."));
  const statusHelp = lookupError(GUIDE_ERRORS, { code: "not_a_real_code", recovery: "none", status: 500 });
  assert.ok(instructionsOf(unknown).includes(statusHelp.title), "the status entry applies when no code matches");
  const bare = await ask({ step: null, error: null });
  assert.ok(instructionsOf(bare).includes("Help shown for the last error:\nNone."));
  assert.equal(embeddedContext(bare.request).error, null);
});

test("prepare uses each page's own guide", async (t) => {
  const wizard = await start(t);
  for (const page of ASK_PAGES) {
    const { GUIDE } = await import(`../src/ui/guide/content-${page}.js`);
    const prepared = (await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody({ page, step: GUIDE.chapters[0].id }) })).json;
    const context = embeddedContext(prepared.request);
    assert.deepEqual([context.page, context.pageTitle, context.step.label], [page, GUIDE.title, GUIDE.chapters[0].label], page);
  }
});

test("prepare refuses a question that is empty, too long or too long after redaction", async (t) => {
  const wizard = await start(t);
  for (const question of ["", "   ", "x".repeat(2001), "a\u0000b", "1.2.3.4 ".repeat(200), "\u200b\u200d", "y".repeat(1001)]) {
    const result = await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody({ question }) });
    assert.deepEqual([result.status, result.json.code], [400, "ask_question_invalid"], JSON.stringify(question).slice(0, 30));
  }
});

test("local Docker and n8n views noted by their routes reach the review", async (t) => {
  const services = {
    async getLocalDockerStatus() { return { dockerAvailable: true, dockerVersion: "28.3.1", composeVersion: "2.39.1" }; },
    async getLocalN8nStackStatus() { return { managed: true, state: "healthy" }; },
    async getManagedLocalN8nStackTarget() { return null; },
    async discoverLocalN8nSidecarTargets() {
      return { dockerAvailable: true, dockerVersion: "28.3.1", composeVersion: "2.39.1", dockerHost: "unix:///var/run/docker.sock",
        containers: [{ containerId: "c".repeat(64), containerName: "acme-local-n8n", image: "n8nio/n8n", networks: [
          { dockerNetworkId: "d".repeat(64), networkName: "acme_local_net", disposable: false }] }] };
    },
  };
  const wizard = await start(t, { services });
  const before = await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody({ page: "local", step: "choose", question: "acme-local-n8n fails" }) });
  assert.deepEqual(embeddedContext(before.json.request).local, {
    platform: embeddedContext(before.json.request).local.platform, docker: null, dockerVersion: null, composeVersion: null,
    managedStack: null, n8nRunning: null, eligibleNetworks: null,
  });
  assert.equal((await call(wizard, "/api/local/docker/status")).status, 200);
  assert.equal((await call(wizard, "/api/local/n8n/discover")).status, 200);
  const after = await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody({
    page: "local", step: "choose", question: "acme-local-n8n on acme_local_net fails",
  }) });
  const context = embeddedContext(after.json.request);
  assert.deepEqual({ ...context.local, platform: undefined }, {
    platform: undefined, docker: "available", dockerVersion: "28.3.1", composeVersion: "2.39.1", managedStack: "healthy",
    n8nRunning: 1, eligibleNetworks: 1,
  });
  assert.equal(after.json.question, "[container] on [network] fails");
  assert.equal(after.text.includes("acme-local-n8n") || after.text.includes("acme_local_net"), false);
});

test("reset forgets the pending reviews and answers forgotten", async (t) => {
  const service = createAskRelmioService({ version: "0.25.1" });
  const wizard = await start(t, { services: { askRelmio: service } });
  for (let index = 0; index < 3; index += 1) await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody() });
  assert.equal(service.pending(), 3);
  assert.deepEqual(await call(wizard, "/api/ask/reset", { method: "POST", body: {} }).then((result) => [result.status, result.json]),
    [200, { forgotten: true }]);
  assert.equal(service.pending(), 0);
  const status = (await call(wizard, "/api/ask/status")).json;
  assert.deepEqual([status.used, status.enabled, status.inFlight], [0, false, false]);
});

test("review, status and reset open no connection beyond the wizard's own and take no token lease", async (t) => {
  const connects = [];
  const connect = net.Socket.prototype.connect;
  t.mock.method(net.Socket.prototype, "connect", function guardedConnect(...args) {
    // A connect call carries its options as an object or inside a normalized argument array.
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    connects.push(typeof options === "object" && options !== null
      ? `${options.host ?? options.path}:${options.port}` : `${args[1] ?? "localhost"}:${options}`);
    return connect.apply(this, args);
  });
  const leases = [];
  const services = {
    ...vpsServices(),
    async listSiwcModels() { leases.push("catalog"); throw new Error("a review must not read the model catalog"); },
    async startOAuthLogin() { leases.push("sign-in"); throw new Error("a review must not start a sign-in"); },
  };
  const service = createAskRelmioService({ version: "0.25.1" });
  const wizard = await start(t, { services: { ...services, askRelmio: service } });
  const outbound = [];
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.origin !== wizard.origin) { outbound.push(url.href); throw new Error("outbound fetch"); }
    return realFetch(input, init);
  });
  await connectVps(wizard);
  for (const question of ["Why does my network fail?", `connect to ${SENSITIVE.host} with sk-proj-AbCdEf0123456789xyzXYZ`]) {
    assert.equal((await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody({ question }) })).status, 200);
  }
  await service.prepare(prepareBody(), { account: account(), preview: false, busy: false });
  service.noteLocal({ docker: { dockerAvailable: true }, discovery: { dockerAvailable: true, containers: [] } });
  assert.equal((await call(wizard, "/api/ask/status")).status, 200);
  assert.equal((await call(wizard, "/api/ask/reset", { method: "POST", body: {} })).status, 200);
  assert.equal((await call(wizard, "/api/ask/send", { method: "POST", body: { askId: "A".repeat(22) } })).status, 404);
  assert.deepEqual(outbound, []);
  assert.deepEqual(leases, []);
  assert.ok(connects.length > 0 && connects.every((target) => target === `127.0.0.1:${new URL(wizard.origin).port}`), connects.join(", "));
});

// Service level: guide loading, expiry and the review bound.
async function guideFolder(t, { skip = [] } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "ask-guides-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const file of ASK_GUIDES) {
    if (!skip.includes(file)) await writeFile(join(directory, file), `# ${file}\n\n## Network help\n\nThe docker network must be shared with n8n.\n`);
  }
  return { directory, root: pathToFileURL(`${directory}/`) };
}

const facts = (overrides = {}) => ({ account: account(), preview: false, busy: false, ...overrides });

test("the guides are read once, on the first review, and read again after a failed load", async (t) => {
  const { directory, root } = await guideFolder(t, { skip: ["faq.md"] });
  const service = createAskRelmioService({ version: "0.25.1", guidesRoot: root });
  await assert.rejects(service.prepare(prepareBody(), facts()), { statusCode: 500 });
  await writeFile(join(directory, "faq.md"), "# FAQ\n\n## Network help\n\nA docker network question.\n");
  const first = await service.prepare(prepareBody({ question: "docker network help" }), facts());
  assert.ok(first.sources.length > 0);
  await rm(directory, { recursive: true, force: true });
  const second = await service.prepare(prepareBody({ question: "docker network help" }), facts());
  assert.deepEqual(second.sources, first.sources, "the index stays in memory");
});

test("a review lasts five minutes, at most four wait, and each ID is single and random", async (t) => {
  const { root } = await guideFolder(t);
  let time = 1_700_000_000_000;
  let counter = 0;
  const service = createAskRelmioService({ version: "0.25.1", guidesRoot: root, now: () => time,
    randomBytes: (size) => Buffer.alloc(size, ++counter) });
  const reviews = [];
  for (let index = 0; index < 6; index += 1) {
    const review = await service.prepare(prepareBody(), facts());
    reviews.push(review);
    assert.equal(review.expiresAt, new Date(time + ASK_LIMITS.reviewMs).toISOString());
    time += 1_000;
  }
  assert.equal(new Set(reviews.map((review) => review.askId)).size, 6);
  assert.equal(service.pending(), ASK_LIMITS.pending);
  const expiry = reviews.map((review) => Date.parse(review.expiresAt));
  time = expiry[4] - 1;
  assert.equal(service.pending(), 2, "only the two newest reviews are still inside five minutes");
  time = expiry[5];
  assert.equal(service.pending(), 0);
  const short = createAskRelmioService({ version: "0.25.1", guidesRoot: root, randomBytes: () => Buffer.alloc(8) });
  await assert.rejects(short.prepare(prepareBody(), facts()), /could not be prepared/u);
});

test("status maps preview and busy before the account, and never reports a send as possible", () => {
  const service = createAskRelmioService({ version: "0.25.1" });
  assert.equal(service.status({ account: account(), busy: true }).reason, "busy");
  assert.equal(service.status({ account: null, preview: true }).reason, "preview");
  assert.equal(service.status({ account: account({ needsPlanWelcome: true }) }).reason, "notice-pending");
  assert.equal(service.status().reason, "no-account");
  for (const view of [service.status(), service.status({ account: account() }), service.status({ preview: true })]) {
    assert.deepEqual([view.canSend, view.sendReason, view.enabled], [false, "not-in-this-build", false]);
  }
  assert.equal(Object.hasOwn(service, "send"), false);
});

test("noteLocal keeps only bounded safe fields and ignores previews and junk", async (t) => {
  const { root } = await guideFolder(t);
  const service = createAskRelmioService({ version: "0.25.1", guidesRoot: root, platform: "win32" });
  const localContext = async () => {
    const review = await service.prepare(prepareBody({ page: "local", step: null }), facts());
    return embeddedContext(review.request).local;
  };
  service.noteLocal({ docker: { dockerAvailable: true, dockerVersion: "28.3.1", composeVersion: "2.39.1", localN8nStackState: "partial", secret: "x" } });
  assert.deepEqual(await localContext(), { platform: "windows", docker: "available", dockerVersion: "28.3.1", composeVersion: "2.39.1",
    managedStack: "partial", n8nRunning: null, eligibleNetworks: null });
  service.noteLocal({ docker: { dockerAvailable: false, previewMode: true }, discovery: "junk" });
  service.noteLocal({ docker: null, discovery: null });
  service.noteLocal();
  assert.equal((await localContext()).docker, "available", "a preview view or junk does not replace real notes");
  service.noteLocal({ docker: { dockerAvailable: true, dockerVersion: `28.3.1${"x".repeat(200)}`, localN8nStackState: "unknown" } });
  const bounded = await localContext();
  assert.deepEqual([bounded.dockerVersion, bounded.managedStack], [null, null]);
});
