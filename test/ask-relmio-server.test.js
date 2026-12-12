import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { PREVIEW_FIXTURES, createPreviewServices } from "../scripts/preview.js";
import { ASK_GUIDES } from "../src/domain/ask-relmio.js";
import { createAskRelmioService } from "../src/services/ask-relmio.js";
import { ERROR_FLAGS, GUIDE_PAGES, lookupError } from "../src/ui/guide.js";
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
const storageRoot = fileURLToPath(new URL("./private-wizard-store", import.meta.url));
const READY_BODY = Object.freeze({ question: "Why does my network fail?", page: "vps", step: "n8n", error: null });
const prepareBody = (overrides = {}) => ({ ...READY_BODY, ...overrides });

async function start(t, options = {}) {
  const wizard = await startIsolatedWizard({ sessionToken, storageRoot, uiFiles: {}, ...options });
  t.after(() => wizard.close());
  return wizard;
}

async function call(wizard, path, { method = "GET", body, token = sessionToken, origin = wizard.origin } = {}) {
  const response = await fetch(`${wizard.origin}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token === null ? {} : { "X-Setup-Token": token }),
      ...(method === "GET" || origin === null ? {} : { Origin: origin }),
    },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, cache: response.headers.get("cache-control"), text, json: text ? JSON.parse(text) : null };
}

const prepare = (wizard, overrides) => call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody(overrides) });

test("the loopback POST requires the setup token and the wizard's exact origin", async (t) => {
  const wizard = await start(t);
  assert.equal(new URL(wizard.origin).hostname, "127.0.0.1");
  for (const [method, path] of [["GET", "/api/ask/status"], ["POST", "/api/ask/prepare"], ["POST", "/api/ask/reset"], ["POST", "/api/ask/send"]]) {
    const body = method === "POST" ? READY_BODY : undefined;
    for (const token of [null, "wrong-token".repeat(5)]) {
      assert.equal((await call(wizard, path, { method, body, token })).status, 401, `${method} ${path}`);
    }
  }
  for (const origin of [null, "null", "http://evil.example", "http://127.0.0.1", wizard.origin.replace("127.0.0.1", "localhost")]) {
    assert.equal((await call(wizard, "/api/ask/prepare", { method: "POST", body: READY_BODY, origin })).status, 403, String(origin));
  }
  const result = await prepare(wizard);
  assert.equal(result.status, 200);
  assert.equal(result.cache, "no-store");
});

test("prepare is POST-only and there are no status, reset, consent or send routes", async (t) => {
  const wizard = await start(t);
  for (const method of ["GET", "PUT", "DELETE"]) {
    assert.equal((await call(wizard, "/api/ask/prepare", { method })).status, 405);
  }
  for (const route of ["status", "reset", "send", "consent", "history", "prepare/", ""]) {
    for (const method of ["GET", "POST"]) {
      const result = await call(wizard, `/api/ask/${route}`, { method, body: method === "POST" ? READY_BODY : undefined });
      assert.equal(result.status, 404, `${method} ${route}`);
    }
  }
});

test("prepare rejects malformed JSON, oversized bodies, missing or extra fields, invalid steps and non-guide errors", async (t) => {
  const wizard = await start(t);
  const post = (body) => call(wizard, "/api/ask/prepare", { method: "POST", body });
  assert.equal((await post(prepareBody({ question: "x".repeat(40_000) }))).status, 413);
  assert.equal((await post("{not json")).status, 400);
  const refused = [
    {}, null, [], "text", ...Object.keys(READY_BODY).map((key) => prepareBody({ [key]: undefined })),
    ...["extra", "model", "history", "account", "prompt", "askId", "__proto__"].map((key) => prepareBody({ [key]: "test" })),
    { "error,page": null, question: "Why?", step: null },
    ...["admin", "constructor", "__proto__", ["vps"], null].map((page) => prepareBody({ page })),
    ...["Bad Step", "no-such-step", "choose", "", 3, ["n8n"]].map((step) => prepareBody({ step })),
    prepareBody({ question: 5 }),
    ...[[], 3, "failure", { code: "x_code", unknown: 1 }, { message: "private" }, { code: 12 }, { marked: false },
      { marked: 1 }, { retryBlocked: "yes" }, { retryBlocked: false }, { status: "400" }, { status: 599.5 },
      { ["__proto__"]: true }, { constructor: true }, { code: "x".repeat(129) }, { param: "x".repeat(129) },
      { errorCode: [] }, { recovery: null }, { stoppedReason: {} }].map((error) => prepareBody({ error })),
  ];
  for (const body of refused) {
    const result = await post(JSON.stringify(body));
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.ok(!result.text.includes("Why does my network fail?") && !result.text.includes("no-such-step"));
  }
});

for (const [name, overrides] of [
  ["connected", {}], ["no account", null], ["host not ready", { exists: false }],
  ["identity only", { planPermission: "not-granted", planEnabled: false }], ["plan paused", { planEnabled: false }],
  ["notice pending", { needsPlanWelcome: true }], ["reauthorize", { session: "reauthorize" }],
  ["signed out", { session: "signed-out" }], ["transferred", { ownership: "transferred" }],
  ["transfer pending", { ownership: "handoff-pending" }],
]) {
  test(`a local prompt works with ${name} and contains no account information`, async (t) => {
    const account = overrides === null ? null : { ...siwcAccount, exists: true, ...overrides };
    const wizard = await start(t, { services: {
      async listAuthRegistrations() { return account ? [account] : []; },
      async getSelectedRegistration() { return account?.registrationId ?? null; },
      async getAuthStatus() { return account ?? { exists: false }; },
    } });
    const { status, json, text } = await prepare(wizard);
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(json).sort(), ["prompt", "removed"]);
    assert.ok(json.prompt.includes(READY_BODY.question));
    assert.deepEqual(json.removed, []);
    for (const secret of [siwcAccount.email, siwcAccount.label, siwcAccount.registrationId, siwcAccount.generation, siwcAccount.ownerHostId]) {
      assert.equal(text.includes(secret), false, name);
    }
    assert.doesNotMatch(json.prompt, /Your ChatGPT sign-in:|plan use paused|notice pending|transfer pending|signed out/iu);
  });
}

for (const fixture of PREVIEW_FIXTURES) {
  test(`the preview launcher's ${fixture} fixture offers help without claiming sample observations`, async (t) => {
    const wizard = await startWizardServer({ sessionToken, storageRoot, uiFiles: {}, services: createPreviewServices(fixture),
      previewMode: true, previewFixture: fixture });
    t.after(() => wizard.close());
    const result = await prepare(wizard);
    assert.equal(result.status, 200);
    assert.match(result.json.prompt, /preview/iu);
    assert.ok(result.json.prompt.includes(READY_BODY.question));
    assert.doesNotMatch(result.text, /preview@example\.test|Preview account|preview_registration_1|SSH connected/u);
  });
}

test("the wizard's normal sign-in can remain pending while a question is prepared", async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  const wizard = await start(t, { services: {
    async startOAuthLogin() { return { launchMode: "system-browser", completion: promise, cancel: resolve }; },
  } });
  const before = await prepare(wizard);
  const started = await call(wizard, "/api/oauth/login", { method: "POST", body: { purpose: "sign-in" } });
  assert.equal(started.status, 200);
  assert.equal(started.json.launchMode, "system-browser");
  const during = await prepare(wizard);
  assert.equal(during.status, 200);
  assert.deepEqual(during.json, before.json);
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

test("prepare uses cached VPS observations and removes private values without a registration lookup", async (t) => {
  const wizard = await start(t, { services: vpsServices() });
  await connectVps(wizard);
  const other = { registrationId: "other_registration_2", generation: "other-generation-0002" };
  const question = `My VPS ${SENSITIVE.host} (${SENSITIVE.ip}) refuses SSH as ${SENSITIVE.username}. Container ${SENSITIVE.container} on ` +
    `${SENSITIVE.network}, project ${SENSITIVE.project}. Fingerprint ${SENSITIVE.fingerprint}. My password is ${SENSITIVE.password} ` +
    `Account ${siwcAccount.email} (${siwcAccount.label}), registrations ${siwcAccount.registrationId} and ${other.registrationId} ` +
    `(${other.generation}) in /Users/jane/.n8n-openai-oauth and ${storageRoot}/registrations.`;
  const result = await prepare(wizard, { question, error: { code: "vps_network_unsupported", recovery: "fix-request", status: 400 } });
  assert.equal(result.status, 200);
  const { prompt, removed } = result.json;
  for (const value of [...Object.values(SENSITIVE), siwcAccount.email, siwcAccount.label, siwcAccount.registrationId, siwcAccount.generation,
    other.registrationId, other.generation, "/Users/jane", storageRoot]) {
    assert.equal(prompt.includes(value), false, value);
  }
  assert.deepEqual(removed.map((entry) => entry.kind), ["server-address", "ip-address", "username", "secret", "fingerprint",
    "path", "container", "network", "project", "email", "account", "id"]);
  assert.deepEqual(removed.filter((entry) => ["path", "id"].includes(entry.kind)), [{ kind: "path", count: 2 }, { kind: "id", count: 3 }]);
  assert.match(prompt, /SSH connected.*root.*password.*Ubuntu 24\.04.*Docker 28\.3\.1/u);
  assert.match(prompt, /1\.123\.4.*default bridge/u);
  assert.doesNotMatch(prompt, /usable network|recommended network|network is ready/iu);
  assert.ok(prompt.includes(GUIDE_ERRORS.codes.vps_network_unsupported.title));
  assert.match(prompt, /vps_network_unsupported/u);
});

test("a Hostinger SSH question gets short, relevant bundled guidance without commands or raw error fields", async (t) => {
  const wizard = await start(t);
  const result = await prepare(wizard, {
    step: "server", question: "How can I connect to my Hostinger VPS by SSH? It refused srv842113.hstgr.cloud.",
    error: { code: "ssh_auth_refused", param: "PRIVATE_FIELD", status: 403 },
  });
  assert.equal(result.status, 200);
  const { prompt, removed } = result.json;
  assert.ok(prompt.includes(GUIDE_ERRORS.codes.ssh_auth_refused.title));
  assert.ok(prompt.includes(GUIDE_ERRORS.codes.ssh_auth_refused.say));
  assert.match(prompt, /Hostinger KVM/u);
  assert.match(prompt, /SSH (?:username|agent|key)/iu);
  assert.doesNotMatch(prompt, /srv842113|PRIVATE_FIELD|#username|```|`(?:ssh |docker |sudo |npx )/u);
  assert.deepEqual(removed, [{ kind: "server-address", count: 1 }]);
});

test("guide error precedence controls the selected title and code boost; unrecognised fields never reach the prompt", async () => {
  const service = createAskRelmioService({ version: "0.25.1", readGuide: async (file) =>
    file === "faq.md" ? "# Help\n\n## First\nvps_network_unsupported\n\n## Second\nssh_auth_refused\n\n## Third\nprivate_canary" : "" });
  const ask = async (error) => (await service.prepare(prepareBody({ question: "Why?", step: null, error }))).prompt;
  const none = await ask(null);
  assert.ok(!none.includes(GUIDE_ERRORS.fallback.title));
  const fallback = await ask({});
  assert.ok(fallback.includes(GUIDE_ERRORS.fallback.title));
  for (const code of ["private_canary", "ssh:failed", "srv842113.hstgr.cloud", "Mixed_case", "[x]", "a", "A".repeat(128),
    "constructor", "toString", "__proto__"]) {
    assert.equal(await ask({ code, errorCode: "private_canary", stoppedReason: "private_canary", recovery: "private_canary" }), fallback);
  }
  for (const error of [
    { code: "unknown", recovery: "none", status: 500 }, { status: 399 }, { status: 600 }, { status: 400 },
    { marked: true, status: 400 }, { status: 400, param: "private_canary" },
    { recovery: "fix-request" }, { recovery: "fix-request", marked: true }, { recovery: "retry-later", status: 500 },
  ]) {
    const prompt = await ask(error);
    assert.ok(prompt.includes(lookupError(GUIDE_ERRORS, error).title), JSON.stringify(error));
    assert.ok(!prompt.includes("private_canary"));
  }
  for (const flag of ERROR_FLAGS) {
    const error = { [flag]: true, code: "vps_network_unsupported", recovery: "fix-request", marked: true, status: 500 };
    const prompt = await ask(error);
    assert.ok(prompt.includes(GUIDE_ERRORS.codes[flag].title), flag);
    assert.ok(!prompt.includes("vps_network_unsupported"), flag);
  }
  for (const error of [
    { code: "ssh_auth_refused", errorCode: "vps_network_unsupported" },
    { code: "unknown", errorCode: "ssh_auth_refused", stoppedReason: "vps_network_unsupported" },
    { code: "private_canary", errorCode: "toString", stoppedReason: "ssh_auth_refused" },
  ]) {
    const prompt = await ask(error);
    assert.ok(prompt.includes(GUIDE_ERRORS.codes.ssh_auth_refused.title));
    assert.ok(prompt.includes("ssh_auth_refused"));
    assert.doesNotMatch(prompt, /private_canary|vps_network_unsupported/u);
  }
});

test("prepare uses each page's packaged title and chapter label without copying selectors or hidden tips", async (t) => {
  const wizard = await start(t);
  for (const page of GUIDE_PAGES) {
    const { GUIDE } = await import(`../src/ui/guide/content-${page}.js`);
    const chapter = GUIDE.chapters[0];
    const result = await prepare(wizard, { page, step: chapter.id });
    assert.equal(result.status, 200, page);
    assert.ok(result.json.prompt.includes(GUIDE.title) && result.json.prompt.includes(chapter.label), page);
    assert.ok(!result.json.prompt.includes(chapter.panel), page);
    assert.ok(!result.json.prompt.includes(chapter.tips[0].target), page);
    const bare = await prepare(wizard, { page, step: null });
    assert.equal(bare.status, 200, page);
    assert.ok(!bare.json.prompt.includes(`Step: ${chapter.label}`));
  }
});

test("prepare refuses a question that is empty, too long or too long after redaction", async (t) => {
  const wizard = await start(t);
  for (const question of ["", "   ", "x".repeat(2001), "a\u0000b", "1.2.3.4 ".repeat(200), "\u200b\u200d", "y".repeat(1001)]) {
    const result = await call(wizard, "/api/ask/prepare", { method: "POST", body: prepareBody({ question }) });
    assert.deepEqual([result.status, result.json.code], [400, "ask_question_invalid"], JSON.stringify(question).slice(0, 30));
  }
});

test("only cached local Docker and n8n observations reach the prompt, with no claim of network eligibility", async (t) => {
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
  const local = { page: "local", step: "choose", question: "acme-local-n8n on acme_local_net fails" };
  const before = await prepare(wizard, local);
  assert.equal(before.status, 200);
  assert.doesNotMatch(before.json.prompt, /28\.3\.1|2\.39\.1|networks seen/u);
  assert.equal((await call(wizard, "/api/local/docker/status")).status, 200);
  assert.equal((await call(wizard, "/api/local/n8n/discover")).status, 200);
  const after = await prepare(wizard, local);
  assert.equal(after.status, 200);
  assert.match(after.json.prompt, /Docker 28\.3\.1.*Compose 2\.39\.1.*healthy.*containers: 1.*networks seen: 1/u);
  assert.match(after.json.prompt, /\[container\] on \[network\] fails/u);
  assert.doesNotMatch(after.text, /acme-local-n8n|acme_local_net|docker\.sock|network[s]? n8n can share/u);
  assert.deepEqual(after.json.removed, [{ kind: "container", count: 1 }, { kind: "network", count: 1 }]);
  assert.doesNotMatch((await prepare(wizard)).json.prompt, /Docker 28\.3\.1/u);
});

test("prepare reads only guide files, never accounts, usage, providers, processes or question history", async (t) => {
  const forbidden = [];
  const trap = (name) => () => { forbidden.push(name); throw new Error(`Unexpected ${name}`); };
  const services = Object.fromEntries([
    "listAuthRegistrations", "getSelectedRegistration", "readRegistration", "selectRegistration", "getAuthStatus", "startOAuthLogin",
    "listSiwcModels", "getVpsModelDiscovery", "getVpsUsageStatus", "getLocalN8nSidecarUsage", "getLocalDashboardStatus",
    "getLocalDockerStatus", "discoverLocalN8nSidecarTargets", "scanHostFingerprint", "connectVerified", "discoverN8n", "discoverNetworks",
  ].map((name) => [name, trap(name)]));
  const wizard = await start(t, { services });
  const target = new URL(wizard.origin);
  const connect = net.Socket.prototype.connect;
  t.mock.method(net.Socket.prototype, "connect", function guardedConnect(...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (options?.host !== target.hostname || String(options.port) !== target.port) return trap("outbound connection")();
    return connect.apply(this, args);
  });
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.origin !== wizard.origin) return trap("outbound fetch")();
    return realFetch(input, init);
  });
  const allowed = new Set(ASK_GUIDES.map((file) => new URL(`../docs/${file}`, import.meta.url).href));
  const read = fs.readFile;
  t.mock.method(fs, "readFile", (file, ...args) => {
    if (!allowed.has(file.href)) return trap("non-guide file")();
    return read(file, ...args);
  });
  for (const name of ["writeFile", "appendFile", "mkdir"]) t.mock.method(fs, name, trap(name));
  for (const name of ["spawn", "exec", "execFile", "fork", "spawnSync", "execSync", "execFileSync"]) {
    t.mock.method(childProcess, name, trap(name));
  }
  for (const name of ["log", "info", "warn", "error"]) t.mock.method(console, name, trap(name));
  syncBuiltinESMExports();
  try {
    const first = await prepare(wizard, { question: "first-question-canary: password=Sunny2026" });
    assert.equal(first.status, 200);
    assert.deepEqual(first.json.removed, [{ kind: "secret", count: 1 }]);
    const second = await prepare(wizard);
    assert.equal(second.status, 200);
    assert.doesNotMatch(second.text, /first-question-canary|Sunny2026/u);
    assert.deepEqual(second.json.removed, []);
    assert.equal((await call(wizard, "/api/ask/send", { method: "POST", body: first.json })).status, 404);
    assert.deepEqual(forbidden, []);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("only the offline guide index is reused, including after an initial read failure", async () => {
  let unavailable = true;
  let reads = 0;
  const service = createAskRelmioService({ version: "0.25.1", readGuide: async (file) => {
    reads++;
    if (file !== "faq.md") return "";
    if (unavailable) throw new Error("private read failure");
    return "# FAQ\n\n## Network help\n\nThe private Docker network must be shared with n8n.";
  } });
  assert.equal(reads, 0);
  await assert.rejects(service.prepare(prepareBody()), (error) => error.statusCode === 500 && !error.message.includes("private read failure"));
  unavailable = false;
  const first = await service.prepare(prepareBody({ question: "Why did the Docker network fail?" }));
  assert.match(first.prompt, /must be shared with n8n/u);
  const loaded = reads;
  unavailable = true;
  const second = await service.prepare(prepareBody({ question: "Which network?" }));
  assert.match(second.prompt, /must be shared with n8n/u);
  assert.doesNotMatch(second.prompt, /Why did the Docker network fail/u);
  assert.equal(reads, loaded);
});

test("noteLocal keeps bounded fields and ignores preview and malformed views", async () => {
  const service = createAskRelmioService({ version: "0.25.1", readGuide: async () => "", platform: "win32" });
  const local = async () => (await service.prepare(prepareBody({ page: "local", step: null }))).prompt;
  service.noteLocal({ docker: { dockerAvailable: true, dockerVersion: "28.3.1", composeVersion: "2.39.1", localN8nStackState: "partial", secret: "canary" } });
  const original = await local();
  assert.match(original, /Windows.*Docker 28\.3\.1.*Compose 2\.39\.1.*partial/u);
  assert.doesNotMatch(original, /canary|networks seen/u);
  service.noteLocal({ docker: { dockerAvailable: false, previewMode: true }, discovery: "junk" });
  service.noteLocal({ docker: null, discovery: null });
  service.noteLocal();
  assert.equal(await local(), original);
  service.noteLocal({ docker: { dockerAvailable: true, dockerVersion: `28.3.1${"x".repeat(200)}`, localN8nStackState: "unknown-canary" } });
  assert.doesNotMatch(await local(), /28\.3\.1|unknown-canary/u);
});
