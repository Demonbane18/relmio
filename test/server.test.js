import { verifiedSshFixture } from "./helpers/ssh-session.js";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

import { ASSISTANT_COMPANION_IMAGES } from "../src/domain/assistant-templates.js";
import { describeVpsNetworkSupport } from "../src/domain/vps-network.js";
import { CONNECT_CODES } from "../src/domain/connect-codes.js";
import { discoverN8n, discoverNetworks } from "../src/services/discovery.js";
import { fakeDockerHost } from "./helpers/fake-docker.js";
import { createVerificationCommands } from "../src/domain/safety.js";
import { getVpsSiwcInstallationStatus, reviewVpsSiwcTarget } from "../src/services/installer.js";
import { getAuthStatus, listAuthRegistrations, startOAuthLogin } from "../src/services/oauth.js";
import {
  acceptAuthHandoff, acknowledgePlanUse, commitAuthorization, ensureSiwcHost, finishAuthHandoff, getAccessToken,
  getSelectedRegistration, prepareAuthHandoff, readAuthHandoff, readRegistration, selectRegistration,
} from "../src/services/siwc-session.mjs";
import { startIsolatedWizard as startWizardServer, siwcAccount, siwcInstallResult } from "./helpers/siwc-wizard.js";

const sessionToken = "test-session-token-that-is-long-enough-123456";
const exampleHost = "vps.example.test";
const fixturePassword = "x".repeat(32);

function createAssistantInstallResult({
  includeSearxng = true,
  sandboxApiKey = "s".repeat(43),
  deploymentMode = "installed",
} = {}) {
  const sandboxUrl = `http://relmio-ai-sandbox-${"c".repeat(32)}:8080`;
  const searxngUrl = `http://relmio-ai-searxng-${"d".repeat(32)}:8080`;
  return {
    sandboxUrl,
    sandboxApiKey,
    includeSearxng,
    ...(includeSearxng ? { searxngUrl } : {}),
    n8nSettings: {
      N8N_INSTANCE_AI_SANDBOX_ENABLED: "true",
      N8N_INSTANCE_AI_SANDBOX_PROVIDER: "n8n-sandbox",
      N8N_INSTANCE_AI_SANDBOX_IMAGE: ASSISTANT_COMPANION_IMAGES.sandbox,
      N8N_SANDBOX_SERVICE_URL: sandboxUrl,
      ...(sandboxApiKey === null
        ? {}
        : { N8N_SANDBOX_SERVICE_API_KEY: sandboxApiKey }),
      ...(includeSearxng
        ? { N8N_INSTANCE_AI_SEARXNG_URL: searxngUrl }
        : {}),
    },
    webSearch: includeSearxng ? "enabled" : "disabled",
    modelProvider: "OpenAI",
    modelRecommendation: "preserve-current-supported-selection",
    deploymentMode,
    privateRunnerToken: "must-not-leak",
  };
}

function createServices() {
  const remote = {
    closed: false,
    close() {
      this.closed = true;
    },
  };

  return {
    remote,
    services: {
      async getAuthStatus() { return { ...siwcAccount, exists: true }; },
      async startOAuthLogin() {
        return {
          launchMode: "system-browser",
          completion: Promise.resolve(siwcAccount),
          cancel() {},
        };
      },
      async scanHostFingerprint() {
        return "SHA256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      },
      async connectVerified(request) {
        return verifiedSshFixture(request, remote);
      },
      async discoverN8n() {
        return {
          dockerVersion: "28.3.2",
          composeVersion: "2.38.2",
          containers: [
            {
              id: "abc",
              image: "docker.n8n.io/n8nio/n8n",
              name: "n8n-n8n-1",
              state: "running",
            },
          ],
        };
      },
      async discoverNetworks() {
        return {
          networks: ["proxy"],
          recommended: "proxy",
          instanceAi: { status: "enabled" },
          support: { proxy: { supported: true } },
        };
      },
      async installSidecar() {
        return siwcInstallResult();
      },
    },
  };
}

async function api(origin, path, options = {}) {
  return await fetch(`${origin}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Setup-Token": sessionToken,
      ...(options.headers ?? {}),
    },
  });
}

function rawRequestStatus(url, options) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(url, options, response => {
      response.resume();
      resolve(response.statusCode);
    });
    request.once("error", reject);
    request.end();
  });
}

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function prepareVpsNetwork(
  origin,
  { assistantPlan = false, assistantIncludeSearxng = true, sidecarPlan = false } = {},
) {
  const originHeader = { Origin: origin };
  const fingerprintResponse = await api(origin, "/api/ssh/fingerprint", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({ host: exampleHost, port: 22 }),
  });
  const { fingerprint } = await fingerprintResponse.json();
  await api(origin, "/api/ssh/connect", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({
      host: exampleHost,
      port: 22,
      username: "root",
      useAgent: false, privilege: "root",
      password: fixturePassword,
      expectedFingerprint: fingerprint,
    }),
  });
  await api(origin, "/api/discover", {
    method: "POST",
    headers: originHeader,
    body: "{}",
  });
  await api(origin, "/api/networks", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({ containerName: "n8n-n8n-1" }),
  });
  const planBody = JSON.stringify({
    containerName: "n8n-n8n-1",
    networkName: "proxy",
    includeSearxng: assistantIncludeSearxng,
  });
  let sidecarPlanId;
  let assistantPlanId;
  if (sidecarPlan) {
    const response = await api(origin, "/api/plan", {
      method: "POST",
      headers: originHeader,
      body: planBody,
    });
    sidecarPlanId = (await response.json()).planId;
  }
  if (assistantPlan) {
    const response = await api(origin, "/api/assistant/plan", {
      method: "POST",
      headers: originHeader,
      body: planBody,
    });
    assistantPlanId = (await response.json()).planId;
  }
  return { originHeader, planBody, sidecarPlanId, assistantPlanId };
}

function createVpsInstallBody(
  setup,
  { assistant = false, includeSearxng = true, ...overrides } = {},
) {
  return JSON.stringify({
    containerName: "n8n-n8n-1",
    networkName: "proxy",
    ...(assistant ? { includeSearxng } : {}),
    confirmed: true,
    ...(!assistant ? { backgroundConsent: true, imagesConsent: false } : {}),
    planId: assistant ? setup.assistantPlanId : setup.sidecarPlanId,
    ...overrides,
  });
}

test("wizard server binds to loopback and protects API responses", async (t) => {
  const { services } = createServices();
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: {
      "/": "<!doctype html><title>Setup</title>",
      "/app.js": "",
      "/styles.css": "",
    },
  });
  t.after(() => wizard.close());

  assert.match(wizard.origin, /^http:\/\/127\.0\.0\.1:\d+$/);

  const unauthorized = await fetch(`${wizard.origin}/api/siwc/accounts`);
  assert.equal(unauthorized.status, 401);

  const status = await api(wizard.origin, "/api/siwc/accounts");
  assert.equal(status.status, 200);
  const accounts = await status.json();
  assert.equal(accounts.accounts[0].registrationId, siwcAccount.registrationId);
  assert.equal(accounts.selectedRegistrationId, siwcAccount.registrationId);
  assert.match(
    status.headers.get("content-security-policy"),
    /default-src 'self'/,
  );
  assert.equal(status.headers.get("x-content-type-options"), "nosniff");
});

test("unknown browser pages offer recovery without changing API 404 responses", async (t) => {
  const { services } = createServices();
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());

  const missing = await fetch(`${wizard.origin}/missing-page`, {
    headers: { Accept: "text/html,application/xhtml+xml" },
  });
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get("content-type") ?? "", /^text\/html/u);
  assert.equal(missing.headers.get("cache-control"), "no-store");
  assert.match(missing.headers.get("content-security-policy") ?? "", /default-src 'self'/u);
  const html = await missing.text();
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.match(html, /<title>Page not found \| Relmio<\/title>/u);
  assert.match(html, /<main id="main-content"/u);
  assert.match(html, /<link rel="stylesheet" href="\/relmio-ui.css">/u);
  // A plain link to "/" would drop the private session (it lives in history state),
  // so the page explains how to get back instead of linking.
  assert.doesNotMatch(html, /<a\b/u);
  assert.doesNotMatch(html, new RegExp(sessionToken, "u"));

  for (const [path, options] of [
    ["/api/missing-page", { method: "POST", headers: { Accept: "text/html", Origin: wizard.origin } }],
    ["/missing-page", { headers: { Accept: "application/json" } }],
    ["/missing-page", { method: "POST", headers: { Accept: "text/html" } }],
  ]) {
    const response = await fetch(`${wizard.origin}${path}`, {
      ...options,
      headers: {
        ...options.headers,
        ...(path.startsWith("/api/") ? { "X-Setup-Token": sessionToken } : {}),
      },
    });
    assert.equal(response.status, 404);
    assert.match(response.headers.get("content-type") ?? "", /^application\/json/u);
    assert.deepEqual(await response.json(), { error: "Not found." });
  }
});

test("wizard serves shared UI assets and accessible chat and progress markup", async (t) => {
  const { services } = createServices();
  const wizard = await startWizardServer({
    sessionToken,
    services,
  });
  t.after(() => wizard.close());

  const response = await fetch(`${wizard.origin}/theme.js`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/javascript/u);

  const font = await fetch(`${wizard.origin}/fonts/geist-latin.woff2`);
  assert.equal(font.status, 200);
  assert.equal(font.headers.get("content-type"), "font/woff2");
  assert.equal(Buffer.from(await font.arrayBuffer()).subarray(0, 4).toString("latin1"), "wOF2");

  const kit = await fetch(`${wizard.origin}/relmio-ui.css`);
  assert.equal(kit.status, 200);
  assert.match(kit.headers.get("content-type") ?? "", /^text\/css/u);

  for (const page of ["/", "/local", "/assistant", "/supergrok-vps", "/claude-vps", "/local-model-vps", "/hosting"]) {
    const pageResponse = await fetch(`${wizard.origin}${page}`);
    assert.equal(pageResponse.status, 200, page);
    const html = await pageResponse.text();
    assert.notEqual(html, "", page);
    assert.doesNotMatch(html, /__RELMIO_PACKAGE_VERSION__/u, `${page} keeps the version placeholder`);
    if (["/", "/local", "/assistant"].includes(page)) {
      const progress = html.match(/<[^>]+\bid="operation-progress"[^>]*>/u)?.[0] ?? "";
      assert.deepEqual(
        Object.fromEntries([...progress.matchAll(/\b(role|aria-live|aria-atomic)="([^"]*)"/gu)]
          .map(([, name, value]) => [name, value])),
        { role: "status", "aria-live": "polite", "aria-atomic": "false" },
        page,
      );
      const bars = [...html.matchAll(/<[^>]+\brole="progressbar"[^>]*>/gu)];
      assert.equal(bars.length, page === "/local" ? 2 : 1, page);
      for (const [bar] of bars) assert.doesNotMatch(bar, /\baria-value(?:now|min|max)=/u, page);
    }
    if (page === "/local") {
      for (const [id, attributes] of [
        ["chat-tester-status", { role: "status", "aria-live": "polite", "aria-atomic": "true" }],
        ["chat-tester-transcript", { role: "log", "aria-relevant": "additions" }],
      ]) {
        const control = html.match(new RegExp(`<[^>]+\\bid="${id}"[^>]*>`, "u"))?.[0] ?? "";
        for (const [name, value] of Object.entries(attributes)) {
          assert.match(control, new RegExp(`\\b${name}="${value}"`, "u"), id);
        }
      }
      const stop = html.match(/<[^>]+\bid="chat-tester-stop"[^>]*>/u)?.[0] ?? "";
      assert.match(stop, /\baria-label="[^"]+"/u);
    }
  }

  const relmioIcon = await fetch(`${wizard.origin}/relmio-icon-96.png`);
  assert.equal(relmioIcon.status, 200);
  assert.equal(relmioIcon.headers.get("content-type"), "image/png");
  assert.deepEqual(
    Buffer.from(await relmioIcon.arrayBuffer()),
    await readFile(new URL("../src/ui/relmio-icon-96.png", import.meta.url)),
  );

  const roundedRelmioIcon = await fetch(`${wizard.origin}/relmio-icon-rounded.svg`);
  assert.equal(roundedRelmioIcon.status, 200);
  assert.match(
    roundedRelmioIcon.headers.get("content-type") ?? "",
    /^image\/svg\+xml/u,
  );
});

test("wizard server rejects cross-origin writes", async (t) => {
  const { services } = createServices();
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const response = await api(wizard.origin, "/api/ssh/fingerprint", {
    method: "POST",
    headers: { Origin: "https://evil.example" },
    body: JSON.stringify({ host: exampleHost, port: 22 }),
  });

  assert.equal(response.status, 403);
});

test("wizard reports official system-browser OAuth launch and completion", async (t) => {
  const { services } = createServices();
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const loginResponse = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  assert.equal(login.launchMode, "system-browser");
  assert.equal(Object.hasOwn(login, "authorizationUrl"), false);
  assert.match(login.attemptId, /^[0-9a-f-]+$/u);

  await new Promise((resolve) => setImmediate(resolve));
  const statusResponse = await api(wizard.origin, "/api/oauth/status");
  const status = await statusResponse.json();
  assert.equal(status.status, "success");
  assert.match(status.attemptId, /^[0-9a-f-]+$/u);
});

test("same-browser OAuth launch is a one-use exact OpenAI redirect with no URL in API JSON", async (t) => {
  const { services } = createServices();
  const completion = deferred();
  const authorization = new URL("https://auth.openai.com/api/accounts/authorize");
  for (const [key, value] of Object.entries({ client_id: "dynamic_agent_client", agent_name_hint: "Relmio",
    ext_agent_host_id: "urn:uuid:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", response_type: "code",
    redirect_uri: "http://127.0.0.1:1455/auth/callback", resource: "https://api.openai.com/v1",
    scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
    state: "a".repeat(43), nonce: "b".repeat(43), code_challenge_method: "S256", code_challenge: "c".repeat(43),
  })) authorization.searchParams.set(key, value);
  let launches = 0;
  services.startOAuthLogin = async request => {
    assert.equal(request.launchMode, "same-browser");
    let available = true;
    return { launchMode: "same-browser", completion: completion.promise,
      cancel() { available = false; },
      consumeBrowserAuthorization() { launches++; const value = available ? authorization.href : null; available = false; return value; },
    };
  };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const loginResponse = await api(wizard.origin, "/api/oauth/login", { method: "POST",
    headers: { Origin: wizard.origin }, body: JSON.stringify({ purpose: "sign-in", launchMode: "same-browser" }) });
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  assert.deepEqual(Object.keys(login).sort(), ["attemptId", "launchMode"]);
  const path = `/__relmio/oauth/launch/${login.attemptId}`;
  for (const options of [
    { method: "POST" }, { headers: { Origin: "https://evil.example" } },
    { headers: { "Sec-Fetch-Site": "cross-site" } }, { headers: { Host: "localhost:1455" } },
  // Node fetch ignores an overridden Host. Send real raw headers so this tests
  // the production Host guard instead of accepting a falsely forged fixture.
  ]) assert.equal(await rawRequestStatus(wizard.origin + path, options), 404,
    `rejected launch headers: ${JSON.stringify(options)}`);
  assert.equal((await fetch(wizard.origin + path + "?session=ignored", { redirect: "manual" })).status, 404);
  assert.equal((await fetch(wizard.origin + path + "extra", { redirect: "manual" })).status, 404);
  assert.equal(launches, 0);
  const launched = await fetch(wizard.origin + path, { redirect: "manual", headers: { "Sec-Fetch-Site": "same-origin" } });
  assert.equal(launched.status, 302);
  assert.equal(launched.headers.get("location"), authorization.href);
  assert.equal(launched.headers.get("cache-control"), "no-store");
  assert.equal(launched.headers.get("referrer-policy"), "no-referrer");
  assert.equal((await fetch(wizard.origin + path, { redirect: "manual" })).status, 404);
  assert.equal(launches, 2);
});

test("same-browser handoff never redirects to an arbitrary helper URL", async (t) => {
  const { services } = createServices();
  services.startOAuthLogin = async () => ({ launchMode: "same-browser", completion: new Promise(() => {}),
    cancel() {}, consumeBrowserAuthorization() { return "https://evil.example/?secret=fixture"; } });
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const login = await (await api(wizard.origin, "/api/oauth/login", { method: "POST", headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in", launchMode: "same-browser" }) })).json();
  const response = await fetch(`${wizard.origin}/__relmio/oauth/launch/${login.attemptId}`, { redirect: "manual" });
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("location"), null);
});

test("wizard rejects and cancels an invalid OAuth helper contract", async (t) => {
  const { services } = createServices();
  let cancelled = 0;
  services.startOAuthLogin = async () => ({
    launchMode: "popup",
    completion: Promise.resolve(siwcAccount),
    async cancel() {
      cancelled += 1;
    },
  });
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const response = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /invalid result/u);
  assert.equal(cancelled, 1);
});

test("wizard replaces OAuth attempts without waiting forever for superseded completion", async (t) => {
  const { services } = createServices();
  let starts = 0;
  let cancelled = 0;
  services.startOAuthLogin = async () => {
    starts += 1;
    return {
      launchMode: "system-browser",
      completion:
        starts === 1 ? new Promise(() => {}) : Promise.resolve(siwcAccount),
      async cancel() {
        cancelled += 1;
      },
    };
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const first = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  const firstBody = await first.json();
  const second = await Promise.race([
    api(wizard.origin, "/api/oauth/login", {
      method: "POST",
      headers: { Origin: wizard.origin },
      body: JSON.stringify({ purpose: "sign-in" }),
    }),
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error("replacement waited for old completion")), 50);
    }),
  ]);
  const secondBody = await second.json();

  assert.equal(starts, 2);
  assert.equal(cancelled, 1);
  assert.equal(typeof firstBody.attemptId, "string");
  assert.equal(typeof secondBody.attemptId, "string");
  assert.notEqual(firstBody.attemptId, secondBody.attemptId);
});

test("wizard retires a cancelled OAuth attempt when replacement startup is retry-blocked", async (t) => {
  const { services } = createServices();
  let starts = 0;
  services.startOAuthLogin = async () => {
    starts += 1;
    if (starts === 2) {
      throw Object.assign(
        new Error("The ChatGPT sign-in result could not be confirmed."),
        { retryBlocked: true },
      );
    }
    return {
      launchMode: "system-browser",
      completion: new Promise(() => {}),
      cancel() {},
    };
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const first = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  await first.json();
  const replacement = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });

  assert.equal(replacement.status, 400);
  assert.equal((await replacement.json()).retryBlocked, true);

  const status = await api(wizard.origin, "/api/oauth/status");
  assert.deepEqual(await status.json(), {
    status: "error",
    error: "The ChatGPT sign-in result could not be confirmed.",
    retryBlocked: true,
  });

  const retry = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(retry.status, 409);
  assert.equal(starts, 2);
});

test("wizard retires a cancelled OAuth attempt when replacement startup fails normally", async (t) => {
  const { services } = createServices();
  let starts = 0;
  services.startOAuthLogin = () => {
    starts += 1;
    if (starts === 2) {
      throw new Error("The ChatGPT sign-in could not be started.");
    }
    return {
      launchMode: "system-browser",
      completion: new Promise(() => {}),
      cancel() {},
    };
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const first = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  await first.json();
  const replacement = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(replacement.status, 400);

  const status = await api(wizard.origin, "/api/oauth/status");
  assert.deepEqual(await status.json(), {
    status: "error",
    error: "The ChatGPT sign-in could not be started.",
  });
  assert.equal(starts, 2);
});

test("wizard retires a manually cancelled OAuth attempt before a failed replacement starts", async (t) => {
  const { services } = createServices();
  let starts = 0;
  services.startOAuthLogin = () => {
    starts += 1;
    if (starts === 2) {
      throw new Error("The ChatGPT sign-in could not be started.");
    }
    return {
      launchMode: "system-browser",
      completion: new Promise(() => {}),
      cancel() {},
    };
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const first = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  const { attemptId } = await first.json();
  const cancelled = await api(wizard.origin, "/api/oauth/cancel", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ attemptId }),
  });
  assert.equal(cancelled.status, 200);

  const replacement = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(replacement.status, 400);

  const status = await api(wizard.origin, "/api/oauth/status");
  assert.deepEqual(await status.json(), {
    status: "error",
    error: "The ChatGPT sign-in could not be started.",
  });
  assert.equal(starts, 2);
});

test("wizard blocks retry after a manually cancelled OAuth attempt's replacement fails safely", async (t) => {
  const { services } = createServices();
  let starts = 0;
  services.startOAuthLogin = () => {
    starts += 1;
    if (starts === 2) {
      throw Object.assign(
        new Error("The ChatGPT sign-in result could not be confirmed."),
        { retryBlocked: true },
      );
    }
    return {
      launchMode: "system-browser",
      completion: new Promise(() => {}),
      cancel() {},
    };
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const first = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  const { attemptId } = await first.json();
  const cancelled = await api(wizard.origin, "/api/oauth/cancel", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ attemptId }),
  });
  assert.equal(cancelled.status, 200);

  const replacement = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(replacement.status, 400);
  assert.equal((await replacement.json()).retryBlocked, true);

  const status = await api(wizard.origin, "/api/oauth/status");
  assert.deepEqual(await status.json(), {
    status: "error",
    error: "The ChatGPT sign-in result could not be confirmed.",
    retryBlocked: true,
  });

  const retry = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(retry.status, 409);
  assert.equal(starts, 2);
});

test("wizard rejects a concurrent OAuth login while the first helper is starting", { timeout: 30_000 }, async (t) => {
  const { services } = createServices();
  let starts = 0;
  let releaseStart;
  const started = new Promise((resolvePromise) => {
    releaseStart = resolvePromise;
  });
  let markStartEntered;
  const startEntered = new Promise((resolvePromise) => {
    markStartEntered = resolvePromise;
  });
  const attempt = {
    launchMode: "system-browser",
    completion: new Promise(() => {}),
    cancel() {},
  };
  services.startOAuthLogin = async () => {
    starts += 1;
    markStartEntered();
    await started;
    return attempt;
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => {
    releaseStart();
    return wizard.close();
  });

  const first = api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  try {
    await startEntered;
    const second = await api(wizard.origin, "/api/oauth/login", {
      method: "POST",
      headers: { Origin: wizard.origin },
      body: JSON.stringify({ purpose: "sign-in" }),
      signal: t.signal,
    });

    assert.equal(second.status, 409);
    assert.equal(starts, 1);
  } finally {
    releaseStart();
  }
  assert.equal((await first).status, 200);
});

test("wizard close waits for an OAuth helper that is still starting and cancels it", async () => {
  const { services } = createServices();
  let releaseStart;
  const started = new Promise((resolvePromise) => {
    releaseStart = resolvePromise;
  });
  let markStartEntered;
  const startEntered = new Promise((resolvePromise) => {
    markStartEntered = resolvePromise;
  });
  let cancelled = 0;
  services.startOAuthLogin = async () => {
    markStartEntered();
    await started;
    return {
      launchMode: "system-browser",
      completion: new Promise(() => {}),
      cancel() {
        cancelled += 1;
      },
    };
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });

  const loginRequest = api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  await startEntered;

  let closed = false;
  const close = wizard.close().then(() => {
    closed = true;
  });
  await new Promise((resolvePromise) => setImmediate(resolvePromise));
  assert.equal(closed, false);

  releaseStart();
  assert.equal((await loginRequest).status, 409);
  await close;
  assert.equal(cancelled, 1);
});

test("wizard cancels only the current OAuth attempt through its protected same-origin action", async (t) => {
  const { services } = createServices();
  const stopped = Promise.withResolvers();
  let cancelled = 0;
  services.startOAuthLogin = async () => ({
    launchMode: "system-browser",
    completion: stopped.promise,
    // As the real helper does, the sign-in ends before its cancel returns.
    async cancel() {
      cancelled += 1;
      stopped.reject(Object.assign(new Error("ChatGPT sign-in was cancelled."), { cancelled: true }));
      await new Promise((resolve) => setImmediate(resolve));
    },
  });
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const login = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  const { attemptId } = await login.json();
  const cancelledResponse = await api(wizard.origin, "/api/oauth/cancel", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ attemptId }),
  });

  assert.equal(cancelledResponse.status, 200);
  assert.deepEqual(await cancelledResponse.json(), {
    status: "cancelled",
    attemptId,
  });
  assert.equal(cancelled, 1);

  const staleResponse = await api(wizard.origin, "/api/oauth/cancel", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ attemptId: "not-the-current-attempt" }),
  });
  assert.equal(staleResponse.status, 409);
  assert.equal(cancelled, 1);
});

test("wizard blocks another OAuth start when cancellation cannot confirm termination", async (t) => {
  const { services } = createServices();
  let starts = 0;
  services.startOAuthLogin = async () => {
    starts += 1;
    return {
      launchMode: "system-browser",
      completion: new Promise(() => {}),
      async cancel() {
        throw new Error("unconfirmed helper termination");
      },
    };
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const login = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  const { attemptId } = await login.json();
  const cancelled = await api(wizard.origin, "/api/oauth/cancel", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ attemptId }),
  });

  assert.equal(cancelled.status, 409);
  assert.equal((await cancelled.json()).retryBlocked, true);

  const status = await api(wizard.origin, "/api/oauth/status");
  assert.partialDeepStrictEqual(await status.json(), { status: "error", attemptId, retryBlocked: true });

  const retry = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(retry.status, 409);
  assert.equal((await retry.json()).retryBlocked, true);
  assert.equal(starts, 1);
});

test("wizard blocks another OAuth start after an unconfirmed startup cleanup", async (t) => {
  const { services } = createServices();
  let starts = 0;
  services.startOAuthLogin = async () => {
    starts += 1;
    throw Object.assign(
      new Error(
        "OpenAI OAuth login needs http://localhost:1455/auth/callback, but port 1455 is already in use. Stop the process using that port and try again.",
      ),
      { retryBlocked: true },
    );
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const first = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(first.status, 400);
  assert.equal((await first.json()).retryBlocked, true);

  const status = await api(wizard.origin, "/api/oauth/status");
  assert.deepEqual(await status.json(), {
    status: "error",
    error:
      "OpenAI OAuth login needs http://localhost:1455/auth/callback, but port 1455 is already in use. Stop the process using that port and try again.",
    retryBlocked: true,
  });

  const retry = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(retry.status, 409);
  assert.equal((await retry.json()).retryBlocked, true);
  assert.equal(starts, 1);
});

test("wizard close is bounded when OAuth startup never settles and cancels a late helper", async () => {
  const { services } = createServices();
  let releaseStart;
  const startup = new Promise((resolvePromise) => {
    releaseStart = resolvePromise;
  });
  let markStartEntered;
  const startEntered = new Promise((resolvePromise) => {
    markStartEntered = resolvePromise;
  });
  let cancelled = 0;
  services.startOAuthLogin = async () => {
    markStartEntered();
    return await startup;
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    oauthShutdownWaitMs: 0,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });

  const loginRequest = api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  await startEntered;

  const lateAttempt = {
    launchMode: "system-browser",
    completion: new Promise(() => {}),
    cancel() {
      cancelled += 1;
    },
  };
  const close = wizard.close();
  try {
    await Promise.race([
      close,
      new Promise((_, rejectPromise) => {
        setTimeout(
          () => rejectPromise(new Error("wizard close waited for OAuth startup")),
          50,
        );
      }),
    ]);
  } finally {
    releaseStart(lateAttempt);
    await close;
  }
  const loginResponse = await loginRequest;
  assert.equal(loginResponse.status, 409);
  await new Promise((resolvePromise) => setImmediate(resolvePromise));
  assert.equal(cancelled, 1);
});

test("wizard persists a retry-blocked completion failure and refuses another helper", async (t) => {
  const { services } = createServices();
  let starts = 0;
  let rejectCompletion;
  const completion = new Promise((_, rejectPromise) => {
    rejectCompletion = rejectPromise;
  });
  services.startOAuthLogin = async () => {
    starts += 1;
    return {
      launchMode: "system-browser",
      completion,
      cancel() {},
    };
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);

  const loginResponse = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: setup.originHeader,
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  const { attemptId } = await loginResponse.json();
  rejectCompletion(
    Object.assign(
      new Error("The ChatGPT sign-in result could not be confirmed."),
      { retryBlocked: true },
    ),
  );
  await new Promise((resolvePromise) => setImmediate(resolvePromise));

  const status = await api(wizard.origin, "/api/oauth/status");
  assert.partialDeepStrictEqual(await status.json(), { status: "error", attemptId, retryBlocked: true });

  const retry = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(retry.status, 409);
  assert.equal((await retry.json()).retryBlocked, true);
  assert.equal(starts, 1);

  const blockedPlan = await api(wizard.origin, "/api/plan", {
    method: "POST",
    headers: setup.originHeader,
    body: setup.planBody,
  });
  assert.equal(blockedPlan.status, 409);
  assert.equal((await blockedPlan.json()).retryBlocked, true);
});

test("wizard close waits for cancellation of a pending OAuth attempt", async () => {
  const { services } = createServices();
  let releaseCancel;
  const cancellation = new Promise((resolve) => {
    releaseCancel = resolve;
  });
  services.startOAuthLogin = async () => ({
    launchMode: "system-browser",
    completion: new Promise(() => {}),
    cancel() {
      return cancellation;
    },
  });
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });

  let closed = false;
  const close = wizard.close().then(() => {
    closed = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, false);
  releaseCancel();
  await close;
  assert.equal(closed, true);
});

test("OAuth completion queued before shutdown cannot commit server state after closing starts", async () => {
  const { services } = createServices();
  const completion = deferred();
  let cancelCalls = 0;
  services.startOAuthLogin = async () => ({
    launchMode: "system-browser",
    completion: completion.promise,
    async cancel() {
      cancelCalls += 1;
    },
  });
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });

  completion.resolve(siwcAccount);
  await wizard.close();
  assert.equal(cancelCalls, 1);
});

test("preview mode identifies itself and refuses to start live OAuth", async (t) => {
  const { services } = createServices();
  let loginStarted = false;
  services.startOAuthLogin = async () => {
    loginStarted = true;
    throw new Error("The live OAuth service must not run in preview mode.");
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    previewMode: true,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const statusResponse = await api(wizard.origin, "/api/siwc/accounts");
  const previewStatus = await statusResponse.json();
  assert.equal(previewStatus.accounts[0].registrationId, siwcAccount.registrationId);
  assert.equal(previewStatus.previewMode, true);

  const loginResponse = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(loginResponse.status, 403);
  assert.equal((await loginResponse.json()).status, 403);
  assert.equal(loginStarted, false);

  const cancelResponse = await api(wizard.origin, "/api/oauth/cancel", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: JSON.stringify({ attemptId: "preview-attempt" }),
  });
  assert.equal(cancelResponse.status, 403);
  assert.equal(loginStarted, false);
});

test("wizard flow validates discovered selections and never echoes a password", async (t) => {
  const { services, remote } = createServices();
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const originHeader = { Origin: wizard.origin };
  const fingerprintResponse = await api(
    wizard.origin,
    "/api/ssh/fingerprint",
    {
      method: "POST",
      headers: originHeader,
      body: JSON.stringify({ host: exampleHost, port: 22 }),
    },
  );
  const { fingerprint } = await fingerprintResponse.json();

  const connectResponse = await api(wizard.origin, "/api/ssh/connect", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({
      host: exampleHost,
      port: 22,
      username: "root",
      useAgent: false, privilege: "root",
      password: fixturePassword,
      expectedFingerprint: fingerprint,
    }),
  });
  assert.equal(connectResponse.status, 200);
  assert.equal((await connectResponse.text()).includes(fixturePassword), false);

  const discovered = await api(wizard.origin, "/api/discover", {
    method: "POST",
    headers: originHeader,
    body: "{}",
  });
  assert.equal(discovered.status, 200);

  const networks = await api(wizard.origin, "/api/networks", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({ containerName: "n8n-n8n-1" }),
  });
  assert.deepEqual((await networks.json()).networks, ["proxy"]);

  const plan = await api(wizard.origin, "/api/plan", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({
      containerName: "n8n-n8n-1",
      networkName: "proxy",
    }),
  });
  const reviewedPlan = await plan.json();
  assert.equal(reviewedPlan.endpointHostname, "n8n-openai-oauth");

  const install = await api(wizard.origin, "/api/install", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({
      containerName: "n8n-n8n-1",
      networkName: "proxy",
      confirmed: true,
      backgroundConsent: true,
      planId: reviewedPlan.planId,
      imagesConsent: false,
    }),
  });
  assert.equal(install.status, 200);
  assert.equal(
    (await install.json()).baseUrl,
    "http://n8n-openai-oauth:10531/v1",
  );
  assert.equal(remote.closed, true);
});

test("VPS install leaves images off without opt-in and disconnects SSH", async (t) => {
  const { services, remote } = createServices();
  let imageCalls = 0;
  services.getVpsCodexImagesStatus = async () => { imageCalls++; throw new Error("images were read without consent"); };
  services.changeVpsCodexImages = async () => { imageCalls++; throw new Error("images were started without consent"); };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
  const response = await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup) });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.images, undefined);
  assert.equal(result.imagesFailure, undefined);
  assert.equal(imageCalls, 0);
  assert.equal(remote.closed, true);
});

test("VPS install opt-in starts image sign-in on reviewed target and keeps SSH for polling", async (t) => {
  const { services, remote } = createServices();
  const calls = [];
  services.getVpsCodexImagesStatus = async (input) => {
    calls.push(["status", input]);
    return { ...imagesSecrets, state: "off" };
  };
  services.changeVpsCodexImages = async (input) => {
    calls.push([input.action, input]);
    return { ...imagesSecrets, state: input.action === "login-start" ? "pending" : "signed-in",
      ...(input.action === "login-start" ? { pending: imagesPending } : { account: imagesAccount }) };
  };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
  const installed = await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup, { imagesConsent: true }) });
  assert.equal(installed.status, 200);
  const result = await installed.json();
  assert.equal(result.clientCredential, "k".repeat(43));
  assert.ok(result.images.targetId);
  assert.deepEqual(result.images, { state: "pending", targetId: result.images.targetId, pending: {
    userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/codex/device",
    expiresAt: imagesPending.expiresAt, attemptId: imagesPending.attemptId } });
  assert.equal(calls[0][1].reviewedTarget.host, exampleHost);
  assert.equal(calls[0][1].reviewedTarget.n8nContainerId, "a".repeat(64));
  assert.equal(calls[1][1].remote, remote);
  assert.equal(calls[1][1].registrationId, siwcAccount.registrationId);
  assert.equal(calls[1][1].expectedContainerId, imagesContainerId);
  assert.equal(calls[1][1].confirmed, true);
  assert.equal(remote.closed, false);
  const poll = await api(wizard.origin, "/api/siwc/vps/images/login-status", {
    method: "POST", headers: setup.originHeader, body: JSON.stringify({ targetId: result.images.targetId, attemptId: imagesPending.attemptId }) });
  assert.equal(poll.status, 200);
  assert.equal((await poll.json()).state, "signed-in");
  assert.equal(calls[2][0], "login-poll");
  assert.equal(remote.closed, true);
});

test("VPS installation cannot replace or adopt a different pending image sign-in", async t => {
  const { services, remote } = createServices();
  let changes = 0;
  services.getVpsCodexImagesStatus = async () => ({ ...imagesSecrets, state: "pending", pending: imagesPending });
  services.changeVpsCodexImages = async () => { changes++; return { ...imagesSecrets, state: "pending", pending: imagesPending }; };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
  const installed = await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup, { imagesConsent: true }) });
  const result = await installed.json();
  assert.equal(changes, 0);
  assert.equal(remote.closed, true);
  assert.equal(result.images, undefined);
  assert.equal(result.clientCredential, "k".repeat(43));
});

test("VPS image polling failure releases the kept install connection", async (t) => {
  const { services, remote } = createServices();
  services.getVpsCodexImagesStatus = async () => ({ ...imagesSecrets, state: "off" });
  services.changeVpsCodexImages = async ({ action }) => {
    if (action === "login-poll") throw new Error("refresh_token=must-not-leak");
    return { ...imagesSecrets, state: "pending", pending: imagesPending };
  };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
  const installed = await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup, { imagesConsent: true }) });
  assert.equal(installed.status, 200);
  const { images } = await installed.json();
  assert.equal(remote.closed, false);
  const poll = await api(wizard.origin, "/api/siwc/vps/images/login-status", {
    method: "POST", headers: setup.originHeader, body: JSON.stringify({ targetId: images.targetId, attemptId: imagesPending.attemptId }) });
  assert.equal(poll.ok, false);
  assert.equal((await poll.text()).includes("must-not-leak"), false);
  assert.equal(remote.closed, true);
});

test("VPS install retains one-time key when optional image sign-in fails", async (t) => {
  const { services, remote } = createServices();
  services.getVpsCodexImagesStatus = async () => { throw new Error("refresh_token=must-not-leak"); };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
  const response = await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup, { imagesConsent: true }) });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.equal(text.includes("must-not-leak"), false);
  const result = JSON.parse(text);
  assert.equal(result.clientCredential, "k".repeat(43));
  assert.equal(typeof result.imagesFailure.message, "string");
  assert.equal(remote.closed, true);
});

test("VPS image start failure and unverified runtime leave install successful without a pending SSH session", async (t) => {
  for (const unverified of [false, true]) {
    await t.test(unverified ? "runtime unverified" : "image start throws", async (subtest) => {
      const { services, remote } = createServices();
      const calls = [];
      services.getVpsCodexImagesStatus = async () => {
        calls.push("status");
        return { ...imagesSecrets, state: "off" };
      };
      services.changeVpsCodexImages = async () => {
        calls.push("start");
        throw new Error("refresh_token=must-not-leak");
      };
      if (unverified) services.installSidecar = async () => siwcInstallResult({
        deploymentMode: "partial", readiness: "unverified",
        finalizationFailure: { error: "Finalization incomplete.", recovery: "resolve-handoff" },
      });
      const wizard = await startWizardServer({ sessionToken, services });
      subtest.after(() => wizard.close());
      const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
      const response = await api(wizard.origin, "/api/install", { method: "POST",
        headers: setup.originHeader, body: createVpsInstallBody(setup, { imagesConsent: true }) });
      assert.equal(response.status, 200);
      const text = await response.text();
      assert.equal(text.includes("must-not-leak"), false);
      const result = JSON.parse(text);
      assert.equal(result.clientCredential, "k".repeat(43));
      assert.equal(result.imagesFailure.message, "Sidecar installed. Image sign-in did not start. You can try again under Manage the installed ChatGPT session.");
      assert.deepEqual(calls, unverified ? [] : ["status", "start"]);
      assert.equal(remote.closed, true);
    });
  }
});

test("VPS image install opt-in requires an explicit boolean without consuming the review", async (t) => {
  const { services } = createServices();
  let installs = 0;
  services.installSidecar = async () => { installs++; return siwcInstallResult(); };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
  for (const value of [undefined, null, "true", 1]) {
    const body = JSON.parse(createVpsInstallBody(setup));
    if (value === undefined) delete body.imagesConsent;
    else body.imagesConsent = value;
    const rejected = await api(wizard.origin, "/api/install", {
      method: "POST", headers: setup.originHeader, body: JSON.stringify(body) });
    assert.equal(rejected.status, 400);
  }
  assert.equal(installs, 0);
  const accepted = await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup) });
  assert.equal(accepted.status, 200);
  assert.equal(installs, 1);
});

test("VPS install plans are single-use and one shared lock excludes assistant and sidecar mutations", async (t) => {
  const cases = [
    { first: "assistant", second: "assistant" },
    { first: "assistant", second: "sidecar" },
    { first: "sidecar", second: "assistant" },
  ];
  for (const scenario of cases) {
    await t.test(`${scenario.first} excludes concurrent ${scenario.second}`, async (subtest) => {
      const { services, remote } = createServices();
      const firstInstall = deferred();
      const firstStarted = deferred();
      let assistantCalls = 0;
      let sidecarCalls = 0;
      const sidecarResult = siwcInstallResult();
      const assistantResult = createAssistantInstallResult();
      services.installAssistant = async () => {
        assistantCalls += 1;
        if (scenario.first === "assistant" && assistantCalls === 1) {
          firstStarted.resolve();
          return await firstInstall.promise;
        }
        return assistantResult;
      };
      services.installSidecar = async () => {
        sidecarCalls += 1;
        if (scenario.first === "sidecar" && sidecarCalls === 1) {
          firstStarted.resolve();
          return await firstInstall.promise;
        }
        return sidecarResult;
      };
      const wizard = await startWizardServer({
        sessionToken,
        services,
        uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
      });
      subtest.after(() => wizard.close());
      const setup = await prepareVpsNetwork(wizard.origin, {
        assistantPlan: true,
        sidecarPlan: true,
      });
      const firstPath = scenario.first === "assistant" ? "/api/assistant/install" : "/api/install";
      const secondPath = scenario.second === "assistant" ? "/api/assistant/install" : "/api/install";
      const firstRequest = api(wizard.origin, firstPath, {
        method: "POST",
        headers: setup.originHeader,
        body: createVpsInstallBody(setup, {
          assistant: scenario.first === "assistant",
        }),
      });
      try {
        await firstStarted.promise;
        const concurrent = await api(wizard.origin, secondPath, {
          method: "POST",
          headers: setup.originHeader,
          body: createVpsInstallBody(setup, {
            assistant: scenario.second === "assistant",
          }),
        });
        assert.equal(concurrent.status, 409);
        assert.equal(remote.closed, false);
        firstInstall.resolve(scenario.first === "assistant" ? assistantResult : sidecarResult);
        assert.equal((await firstRequest).status, 200);
        assert.equal(remote.closed, true);
        assert.equal(
          scenario.second === "assistant" ? assistantCalls : sidecarCalls,
          scenario.first === scenario.second ? 1 : 0,
        );
        assert.ok(setup.planBody.length > 0);
      } finally {
        firstInstall.resolve(scenario.first === "assistant" ? assistantResult : sidecarResult);
        await firstRequest;
      }
    });
  }
});

test("opaque VPS plan ids isolate identical tabs and preserve only the current reviewed plan", async (t) => {
  for (const assistant of [false, true]) {
    await t.test(assistant ? "assistant" : "sidecar", async (subtest) => {
      const { services } = createServices();
      let installs = 0;
      services.installAssistant = async () => {
        installs += 1;
        return createAssistantInstallResult();
      };
      services.installSidecar = async () => {
        installs += 1;
        return siwcInstallResult();
      };
      const wizard = await startWizardServer({
        sessionToken,
        services,
        uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
      });
      subtest.after(() => wizard.close());
      const setup = await prepareVpsNetwork(wizard.origin);
      const planPath = assistant ? "/api/assistant/plan" : "/api/plan";
      const firstPlanResponse = await api(wizard.origin, planPath, {
        method: "POST",
        headers: setup.originHeader,
        body: setup.planBody,
      });
      const firstPlan = await firstPlanResponse.json();
      const currentPlanResponse = await api(wizard.origin, planPath, {
        method: "POST",
        headers: setup.originHeader,
        body: setup.planBody,
      });
      const currentPlan = await currentPlanResponse.json();
      assert.match(firstPlan.planId, /^[0-9a-f-]+$/u);
      assert.match(currentPlan.planId, /^[0-9a-f-]+$/u);
      assert.notEqual(firstPlan.planId, currentPlan.planId);
      assert.doesNotMatch(
        JSON.stringify(currentPlan),
        /private|auth\.json|2026-07-28T01:11/iu,
      );

      const staleSetup = {
        ...setup,
        ...(assistant
          ? { assistantPlanId: firstPlan.planId }
          : { sidecarPlanId: firstPlan.planId }),
      };
      const stale = await api(
        wizard.origin,
        assistant ? "/api/assistant/install" : "/api/install",
        {
          method: "POST",
          headers: setup.originHeader,
          body: createVpsInstallBody(staleSetup, { assistant }),
        },
      );
      assert.equal(stale.status, 400);
      assert.match((await stale.json()).error, /fresh.*plan/i);
      assert.equal(installs, 0);

      const currentSetup = {
        ...setup,
        ...(assistant
          ? { assistantPlanId: currentPlan.planId }
          : { sidecarPlanId: currentPlan.planId }),
      };
      const installed = await api(
        wizard.origin,
        assistant ? "/api/assistant/install" : "/api/install",
        {
          method: "POST",
          headers: setup.originHeader,
          body: createVpsInstallBody(currentSetup, { assistant }),
        },
      );
      assert.equal(installed.status, 200);
      assert.equal(installs, 1);

      const consumed = await api(
        wizard.origin,
        assistant ? "/api/assistant/install" : "/api/install",
        {
          method: "POST",
          headers: setup.originHeader,
          body: createVpsInstallBody(currentSetup, { assistant }),
        },
      );
      assert.equal(consumed.status, 400);
      assert.equal(installs, 1);
      await prepareVpsNetwork(wizard.origin);
      const reusedAfterReconnect = await api(
        wizard.origin,
        assistant ? "/api/assistant/install" : "/api/install",
        {
          method: "POST",
          headers: setup.originHeader,
          body: createVpsInstallBody(currentSetup, { assistant }),
        },
      );
      assert.equal(reusedAfterReconnect.status, 400);
      assert.equal(installs, 1);
    });
  }
});

test("pending and committing OAuth work excludes multi-tab VPS plans and mutations", async (t) => {
  const { services } = createServices();
  const oauthCompletion = deferred();
  let assistantCalls = 0;
  let sidecarCalls = 0;
  services.getAuthStatus = async () => ({ ...siwcAccount, exists: true });
  services.startOAuthLogin = async () => ({
    launchMode: "system-browser",
    completion: oauthCompletion.promise,
    async cancel() {},
  });
  services.installAssistant = async () => {
    assistantCalls += 1;
    return createAssistantInstallResult();
  };
  services.installSidecar = async () => {
    sidecarCalls += 1;
    return siwcInstallResult();
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, {
    assistantPlan: true,
    sidecarPlan: true,
  });

  const login = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: setup.originHeader,
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(login.status, 200);

  // Model the credential as already promoted while the OAuth completion still
  // owns its commit-settlement window.
  const conflicts = await Promise.all([
    api(wizard.origin, "/api/plan", {
      method: "POST",
      headers: setup.originHeader,
      body: setup.planBody,
    }),
    api(wizard.origin, "/api/assistant/plan", {
      method: "POST",
      headers: setup.originHeader,
      body: setup.planBody,
    }),
    api(wizard.origin, "/api/install", {
      method: "POST",
      headers: setup.originHeader,
      body: createVpsInstallBody(setup),
    }),
    api(wizard.origin, "/api/assistant/install", {
      method: "POST",
      headers: setup.originHeader,
      body: createVpsInstallBody(setup, { assistant: true }),
    }),
  ]);

  for (const conflict of conflicts) {
    assert.equal(conflict.status, 409);
    const payload = await conflict.json();
    assert.match(payload.error, /ChatGPT sign-in.*progress/i);
    assert.doesNotMatch(
      JSON.stringify(payload),
      /private|auth\.json|refresh[_-]?token|2026-07-28T01:11/iu,
    );
  }
  assert.equal(assistantCalls, 0);
  assert.equal(sidecarCalls, 0);

  oauthCompletion.resolve(siwcAccount);
  await new Promise((resolve) => setImmediate(resolve));
});

test("an active VPS mutation excludes OAuth start and releases ownership after failure", async (t) => {
  const { services } = createServices();
  const installStarted = deferred();
  let rejectInstall;
  const installCompletion = new Promise((_, reject) => {
    rejectInstall = reject;
  });
  let oauthStarts = 0;
  services.installSidecar = async () => {
    installStarted.resolve();
    return await installCompletion;
  };
  services.startOAuthLogin = async () => {
    oauthStarts += 1;
    return {
      launchMode: "system-browser",
      completion: Promise.resolve(siwcAccount),
      async cancel() {},
    };
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
  const installRequest = api(wizard.origin, "/api/install", {
    method: "POST",
    headers: setup.originHeader,
    body: JSON.stringify({
      containerName: "n8n-n8n-1",
      networkName: "proxy",
      confirmed: true,
      backgroundConsent: true,
      imagesConsent: false,
      planId: setup.sidecarPlanId,
    }),
  });

  await installStarted.promise;
  const conflict = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: setup.originHeader,
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(conflict.status, 409);
  const conflictPayload = await conflict.json();
  assert.match(conflictPayload.error, /VPS.*progress/i);
  assert.doesNotMatch(JSON.stringify(conflictPayload), /private|auth\.json|token/iu);
  assert.equal(oauthStarts, 0);

  rejectInstall(
    new Error(
      "fixture install failed with refresh_token=must-not-leak at /private/path/auth.json",
    ),
  );
  const failedInstall = await installRequest;
  assert.equal(failedInstall.status, 400);
  assert.doesNotMatch(
    JSON.stringify(await failedInstall.json()),
    /must-not-leak|private|auth\.json/iu,
  );

  const login = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: setup.originHeader,
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(login.status, 200);
  assert.equal(oauthStarts, 1);
});

test("wizard shutdown waits for an active VPS mutation and its HTTP request to settle", async () => {
  const { services } = createServices();
  const installStarted = deferred();
  const installReady = deferred();
  const statusStarted = deferred();
  const statusReady = deferred();
  services.installSidecar = async () => {
    installStarted.resolve();
    return await installReady.promise;
  };
  services.getLocalDockerStatus = async () => {
    statusStarted.resolve();
    return await statusReady.promise;
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    oauthShutdownWaitMs: 1,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  let installRequest;
  let statusRequest;
  let closing;
  try {
    const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
    installRequest = api(wizard.origin, "/api/install", {
      method: "POST",
      headers: setup.originHeader,
      body: createVpsInstallBody(setup),
    });
    await installStarted.promise;

    statusRequest = api(wizard.origin, "/api/local/docker/status");
    await statusStarted.promise;

    let closeSettled = false;
    closing = wizard.close().then(() => {
      closeSettled = true;
    });
    // Let the mutation finish during close's first await. A late snapshot
    // would now miss it and take the unsafe bounded HTTP-close branch.
    installReady.resolve(siwcInstallResult());
    assert.equal((await installRequest).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(closeSettled, false);

    statusReady.resolve({ dockerAvailable: false });
    assert.equal((await statusRequest).status, 200);
    await closing;
    assert.equal(closeSettled, true);
  } finally {
    installReady.resolve(siwcInstallResult());
    statusReady.resolve({ dockerAvailable: false });
    await installRequest?.catch(() => {});
    await statusRequest?.catch(() => {});
    if (closing) await closing;
    else await wizard.close();
  }
});

test("OAuth refresh invalidates a previously reviewed VPS credential plan", async (t) => {
  const { services } = createServices();
  const oauthCompletion = deferred();
  let installs = 0;
  services.getAuthStatus = async () => ({ ...siwcAccount, exists: true });
  services.startOAuthLogin = async () => ({
    launchMode: "system-browser",
    completion: oauthCompletion.promise,
    async cancel() {},
  });
  services.installSidecar = async () => {
    installs += 1;
    throw new Error("A stale credential plan must not reach installation.");
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });

  await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: setup.originHeader,
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  oauthCompletion.resolve(siwcAccount);
  await new Promise((resolve) => setImmediate(resolve));

  const stale = await api(wizard.origin, "/api/install", {
    method: "POST",
    headers: setup.originHeader,
    body: JSON.stringify({
      containerName: "n8n-n8n-1",
      networkName: "proxy",
      confirmed: true,
      imagesConsent: false,
      backgroundConsent: true,
      planId: setup.sidecarPlanId,
    }),
  });
  assert.equal(stale.status, 400);
  const payload = await stale.json();
  assert.match(payload.error, /fresh.*sidecar plan/i);
  assert.doesNotMatch(
    JSON.stringify(payload),
    /private|auth\.json|2026-07-28T01:11/iu,
  );
  assert.equal(installs, 0);
});

test("VPS install consumes its plan when the SIWC generation changes during the final read", async (t) => {
  const { services } = createServices();
  const readStarted = deferred();
  const finishRead = deferred();
  let generation = siwcAccount.generation;
  let reads = 0;
  let installs = 0;
  services.readRegistration = async () => {
    reads++;
    if (reads > 1) { readStarted.resolve(); await finishRead.promise; }
    return { clientId: "fixture-client", generation };
  };
  services.installSidecar = async () => { installs++; throw new Error("must not install"); };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
  const request = api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup) });
  await readStarted.promise;
  generation = "changed_generation_2";
  finishRead.resolve();
  assert.equal((await request).status, 409);
  assert.equal(installs, 0);
  await prepareVpsNetwork(wizard.origin);
  const replay = await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup) });
  assert.equal(replay.status, 400);
  assert.equal(reads, 2);
});

test("safe OAuth cancellation releases the VPS credential gate", async (t) => {
  const { services } = createServices();
  let cancellations = 0;
  services.startOAuthLogin = async () => ({
    launchMode: "system-browser",
    completion: new Promise(() => {}),
    async cancel() {
      cancellations += 1;
    },
  });
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);
  const login = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: setup.originHeader,
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  const { attemptId } = await login.json();

  const blockedPlan = await api(wizard.origin, "/api/plan", {
    method: "POST",
    headers: setup.originHeader,
    body: setup.planBody,
  });
  assert.equal(blockedPlan.status, 409);

  const cancelled = await api(wizard.origin, "/api/oauth/cancel", {
    method: "POST",
    headers: setup.originHeader,
    body: JSON.stringify({ attemptId }),
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancellations, 1);

  const plan = await api(wizard.origin, "/api/plan", {
    method: "POST",
    headers: setup.originHeader,
    body: setup.planBody,
  });
  assert.equal(plan.status, 200);
});

test("VPS install failures consume the plan, release the shared lock, and preserve cleanup uncertainty safely", async (t) => {
  const { services } = createServices();
  let installAttempts = 0;
  services.installAssistant = async () => {
    installAttempts += 1;
    if (installAttempts === 1) {
      throw Object.assign(
        new Error("Automatic cleanup could not be confirmed at /docker/n8n-openai-oauth/assistant-sandbox with secret token"),
        {
          safeMessage: "Automatic cleanup could not be confirmed. Do not use the AI Assistant companion until an administrator confirms its removal.",
        },
      );
    }
    return createAssistantInstallResult();
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  let setup = await prepareVpsNetwork(wizard.origin, { assistantPlan: true });
  const failed = await api(wizard.origin, "/api/assistant/install", {
    method: "POST",
    headers: setup.originHeader,
    body: createVpsInstallBody(setup, { assistant: true }),
  });
  assert.equal(failed.status, 400);
  const failure = await failed.json();
  assert.match(failure.error, /cleanup.*not.*confirmed.*do not use/i);
  assert.doesNotMatch(JSON.stringify(failure), /\/docker|secret|credential|token/i);

  setup = await prepareVpsNetwork(wizard.origin);
  const stalePlan = await api(wizard.origin, "/api/assistant/install", {
    method: "POST",
    headers: setup.originHeader,
    body: createVpsInstallBody(setup, { assistant: true }),
  });
  assert.equal(stalePlan.status, 400);
  assert.match((await stalePlan.json()).error, /fresh.*plan/i);

  const retriedPlan = await api(wizard.origin, "/api/assistant/plan", {
    method: "POST",
    headers: setup.originHeader,
    body: setup.planBody,
  });
  setup.assistantPlanId = (await retriedPlan.json()).planId;
  const retried = await api(wizard.origin, "/api/assistant/install", {
    method: "POST",
    headers: setup.originHeader,
    body: createVpsInstallBody(setup, { assistant: true }),
  });
  assert.equal(retried.status, 200);
  assert.equal(installAttempts, 2);
});

test("VPS API preserves safe request-limit diagnostics and closes its connection", async (t) => {
  const { remote, services } = createServices();
  services.installSidecar = async () => {
    throw Object.assign(new Error("Plan requests paused."), { statusCode: 429, phase: "request",
      code: "subscription_sharing_usage_limit_exceeded", recovery: "manage-usage", requestId: "req_fixture",
      upstream: { status: 429, body: { error: { code: "subscription_sharing_usage_limit_exceeded",
        message: "Plan requests paused.", privateToken: "must-not-leak" } } } });
  };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
  const response = await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup) });
  assert.equal(response.status, 429);
  const text = await response.text();
  const result = JSON.parse(text);
  assert.equal(result.recovery, "manage-usage");
  assert.equal(result.requestId, "req_fixture");
  assert.equal(result.code, "subscription_sharing_usage_limit_exceeded");
  assert.equal(text.includes("must-not-leak"), false);
  assert.equal(remote.closed, true);
});

test("a throwing SSH close cannot mask an install failure or preserve either reviewed plan", async (t) => {
  const { remote, services } = createServices();
  let closeCalls = 0;
  let installCalls = 0;
  remote.close = () => {
    closeCalls += 1;
    throw new Error("close failed with refresh_token=must-not-leak");
  };
  services.installSidecar = async () => {
    installCalls += 1;
    throw Object.assign(
      new Error("remote install failed at /private/path with token"),
      { safeMessage: "The sidecar installation could not be completed safely." },
    );
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const reviewed = await prepareVpsNetwork(wizard.origin, {
    assistantPlan: true,
    sidecarPlan: true,
  });

  const failed = await api(wizard.origin, "/api/install", {
    method: "POST",
    headers: reviewed.originHeader,
    body: createVpsInstallBody(reviewed),
  });
  assert.equal(failed.status, 400);
  const failure = await failed.json();
  assert.equal(
    failure.error,
    "The sidecar installation could not be completed safely.",
  );
  assert.doesNotMatch(
    JSON.stringify(failure),
    /must-not-leak|refresh_token|private|token/iu,
  );
  assert.equal(installCalls, 1);
  assert.equal(closeCalls, 1);

  const reconnected = await prepareVpsNetwork(wizard.origin);
  for (const assistant of [false, true]) {
    const staleSetup = {
      ...reconnected,
      assistantPlanId: reviewed.assistantPlanId,
      sidecarPlanId: reviewed.sidecarPlanId,
    };
    const stale = await api(
      wizard.origin,
      assistant ? "/api/assistant/install" : "/api/install",
      {
        method: "POST",
        headers: reconnected.originHeader,
        body: createVpsInstallBody(staleSetup, { assistant }),
      },
    );
    assert.equal(stale.status, 400);
    assert.match((await stale.json()).error, /fresh.*plan/i);
  }
});

test("recovery actions are allowlisted and confined to the VPS OpenAI install endpoint", async (t) => {
  const { services } = createServices();
  let recoveryAction = "https://untrusted.example/sign-in";
  services.installSidecar = async () => {
    throw Object.assign(new Error("Model check failed."), { recoveryAction });
  };
  services.installAssistant = async () => {
    throw Object.assign(new Error("Companion check failed."), { recoveryAction });
  };
  const wizard = await startWizardServer({
    sessionToken, services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  let setup = await prepareVpsNetwork(wizard.origin, { sidecarPlan: true });
  const unknown = await api(wizard.origin, "/api/install", {
    method: "POST", headers: setup.originHeader, body: createVpsInstallBody(setup),
  });
  assert.equal(unknown.status, 400);
  assert.equal("recoveryAction" in await unknown.json(), false);

  recoveryAction = "refresh-chatgpt-sign-in";
  setup = await prepareVpsNetwork(wizard.origin, { assistantPlan: true });
  const unrelated = await api(wizard.origin, "/api/assistant/install", {
    method: "POST", headers: setup.originHeader,
    body: createVpsInstallBody(setup, { assistant: true }),
  });
  assert.equal(unrelated.status, 400);
  assert.equal("recoveryAction" in await unrelated.json(), false);
});

test("assistant web-search selection is an explicit boolean bound to its reviewed plan", async (t) => {
  const { services } = createServices();
  const installs = [];
  services.installAssistant = async (input) => {
    installs.push(input);
    return createAssistantInstallResult({ includeSearxng: false });
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const { originHeader } = await prepareVpsNetwork(wizard.origin);
  const base = { containerName: "n8n-n8n-1", networkName: "proxy" };
  for (const includeSearxng of [undefined, "false", 0, null]) {
    const response = await api(wizard.origin, "/api/assistant/plan", {
      method: "POST",
      headers: originHeader,
      body: JSON.stringify({ ...base, ...(includeSearxng === undefined ? {} : { includeSearxng }) }),
    });
    assert.equal(response.status, 400);
  }
  const reviewed = await api(wizard.origin, "/api/assistant/plan", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({ ...base, includeSearxng: false }),
  });
  assert.equal(reviewed.status, 200);
  const reviewedPayload = await reviewed.json();
  assert.equal(reviewedPayload.includeSearxng, false);
  for (const includeSearxng of [undefined, "false", 0, null]) {
    const response = await api(wizard.origin, "/api/assistant/install", {
      method: "POST",
      headers: originHeader,
      body: JSON.stringify({
        ...base,
        ...(includeSearxng === undefined ? {} : { includeSearxng }),
        confirmed: true,
        planId: reviewedPayload.planId,
      }),
    });
    assert.equal(response.status, 400);
  }
  assert.equal(installs.length, 0);
  const mismatched = await api(wizard.origin, "/api/assistant/install", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({
      ...base,
      includeSearxng: true,
      confirmed: true,
      planId: reviewedPayload.planId,
    }),
  });
  assert.equal(mismatched.status, 400);
  assert.equal(installs.length, 0);

  const refreshed = await api(wizard.origin, "/api/assistant/plan", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({ ...base, includeSearxng: false }),
  });
  assert.equal(refreshed.status, 200);
  const refreshedPayload = await refreshed.json();
  const installed = await api(wizard.origin, "/api/assistant/install", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({
      ...base,
      includeSearxng: false,
      confirmed: true,
      planId: refreshedPayload.planId,
    }),
  });
  assert.equal(installed.status, 200);
  assert.equal(installs.length, 1);
  assert.equal(installs[0].includeSearxng, false);
});

test("assistant install responses expose only exact companion settings", async (t) => {
  const cases = [
    {
      name: "valid install strips internal fields",
      build() {
        return createAssistantInstallResult();
      },
      expectedStatus: 200,
    },
    {
      name: "managed update omits an intentionally unavailable key",
      managed: true,
      build() {
        return createAssistantInstallResult({
          sandboxApiKey: null,
          deploymentMode: "updated",
        });
      },
      expectedStatus: 200,
    },
    {
      name: "missing settings object",
      build() {
        const result = createAssistantInstallResult();
        delete result.n8nSettings;
        return result;
      },
      expectedStatus: 502,
    },
    {
      name: "malicious extra prerequisite setting",
      build() {
        const result = createAssistantInstallResult();
        result.n8nSettings.N8N_ENABLED_MODULES = "instance-ai";
        return result;
      },
      expectedStatus: 502,
    },
    {
      name: "mismatched sandbox URL",
      build() {
        const result = createAssistantInstallResult();
        result.n8nSettings.N8N_SANDBOX_SERVICE_URL =
          `http://relmio-ai-sandbox-${"e".repeat(32)}:8080`;
        return result;
      },
      expectedStatus: 502,
    },
    {
      name: "mismatched sandbox API key",
      build() {
        const result = createAssistantInstallResult();
        result.n8nSettings.N8N_SANDBOX_SERVICE_API_KEY = "x".repeat(43);
        return result;
      },
      expectedStatus: 502,
    },
    {
      name: "mismatched sandbox image",
      build() {
        const result = createAssistantInstallResult();
        result.n8nSettings.N8N_INSTANCE_AI_SANDBOX_IMAGE = "malicious:latest";
        return result;
      },
      expectedStatus: 502,
    },
  ];

  for (const scenario of cases) {
    await t.test(scenario.name, async (subtest) => {
      const { services } = createServices();
      if (scenario.managed) services.reviewAssistant = async ({ networkName, includeSearxng, rotateKey }) => ({
        networkName, includeSearxng, rotateKey, updateMode: "update", networkId: "b".repeat(64),
        previousInstallation: { installId: "e".repeat(32), includeSearxng, sandboxAlias: `relmio-ai-sandbox-${"c".repeat(32)}`,
          searxngAlias: `relmio-ai-searxng-${"d".repeat(32)}`, projectName: `relmio-ai-${"f".repeat(32)}` },
      });
      services.installAssistant = async () => scenario.build();
      const wizard = await startWizardServer({
        sessionToken,
        services,
        uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
      });
      subtest.after(() => wizard.close());
      const setup = await prepareVpsNetwork(wizard.origin, {
        assistantPlan: true,
      });
      const response = await api(wizard.origin, "/api/assistant/install", {
        method: "POST",
        headers: setup.originHeader,
        body: createVpsInstallBody(setup, { assistant: true }),
      });
      assert.equal(response.status, scenario.expectedStatus);
      const responseText = await response.text();
      assert.doesNotMatch(responseText, /must-not-leak|privateRunnerToken/u);
      if (scenario.expectedStatus !== 200) return;

      const result = JSON.parse(responseText);
      assert.deepEqual(Object.keys(result).sort(), [
        "deploymentMode",
        "includeSearxng",
        "n8nSettings",
        "sandboxUrl",
        "searxngUrl",
      ]);
      assert.equal("N8N_ENABLED_MODULES" in result.n8nSettings, false);
      assert.equal(
        "N8N_SANDBOX_SERVICE_API_KEY" in result.n8nSettings,
        !scenario.managed,
      );
      assert.equal(
        result.n8nSettings.N8N_SANDBOX_SERVICE_URL,
        result.sandboxUrl,
      );
      assert.equal(
        result.n8nSettings.N8N_INSTANCE_AI_SEARXNG_URL,
        result.searxngUrl,
      );
      assert.equal(
        result.n8nSettings.N8N_INSTANCE_AI_SANDBOX_IMAGE,
        ASSISTANT_COMPANION_IMAGES.sandbox,
      );
    });
  }
});

test("assistant plan requires a fresh enabled instance-ai prerequisite", async (t) => {
  const { services } = createServices();
  let prerequisiteStatus = "enabled";
  services.discoverNetworks = async () => ({
    networks: ["proxy"],
    recommended: "proxy",
    instanceAi: { status: prerequisiteStatus },
    support: { proxy: { supported: true } },
  });
  const installs = [];
  services.installAssistant = async (input) => {
    installs.push(input);
    return createAssistantInstallResult({ includeSearxng: false });
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const { originHeader } = await prepareVpsNetwork(wizard.origin);
  const body = {
    containerName: "n8n-n8n-1",
    networkName: "proxy",
    includeSearxng: false,
  };

  const enabledPlan = await api(wizard.origin, "/api/assistant/plan", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify(body),
  });
  assert.equal(enabledPlan.status, 200);
  const enabledPlanId = (await enabledPlan.json()).planId;
  prerequisiteStatus = "configured";
  await api(wizard.origin, "/api/networks", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({ containerName: body.containerName }),
  });
  const staleInstall = await api(wizard.origin, "/api/assistant/install", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({ ...body, confirmed: true, planId: enabledPlanId }),
  });
  assert.equal(staleInstall.status, 400);
  assert.equal(installs.length, 0);

  for (const status of ["missing", "configured", "disabled", "unknown"]) {
    prerequisiteStatus = status;
    await api(wizard.origin, "/api/networks", {
      method: "POST",
      headers: originHeader,
      body: JSON.stringify({ containerName: body.containerName }),
    });
    const response = await api(wizard.origin, "/api/assistant/plan", {
      method: "POST",
      headers: originHeader,
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400);
    const result = await response.json();
    if (status === "disabled") {
      assert.match(result.error, /N8N_DISABLED_MODULES/i);
      assert.doesNotMatch(result.error, /N8N_ENABLED_MODULES/i);
    }
    assert.doesNotMatch(JSON.stringify(result), /secret|configured\|/i);
  }

  prerequisiteStatus = "enabled";
  await api(wizard.origin, "/api/networks", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({ containerName: body.containerName }),
  });
  const plan = await api(wizard.origin, "/api/assistant/plan", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify(body),
  });
  assert.equal(plan.status, 200);
  const planPayload = await plan.json();
  assert.deepEqual(planPayload.instanceAi, { status: "enabled" });
  const install = await api(wizard.origin, "/api/assistant/install", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({
      ...body,
      confirmed: true,
      planId: planPayload.planId,
    }),
  });
  assert.equal(install.status, 200);
  assert.equal(installs.length, 1);
});

test("assistant installation rechecks live network and prerequisite state after plan review", async (t) => {
  const cases = [
    {
      label: "selected network disappears",
      live: { networks: ["other-network"], recommended: "other-network", instanceAi: { status: "enabled" } },
      expected: /Docker network.*found|network.*changed/i,
    },
    {
      label: "instance-ai availability is no longer confirmed",
      live: { networks: ["proxy"], recommended: "proxy", instanceAi: { status: "configured" } },
      code: "n8n_assistant_module_unverified",
    },
    {
      label: "instance-ai is explicitly disabled after review",
      live: { networks: ["proxy"], recommended: "proxy", instanceAi: { status: "disabled" } },
      code: "n8n_assistant_module_disabled",
    },
    {
      label: "instance-ai cannot be verified from live settings",
      live: { networks: ["proxy"], recommended: "proxy", instanceAi: { status: "unknown" } },
      code: "n8n_assistant_module_unverified",
    },
  ];

  for (const scenario of cases) {
    await t.test(scenario.label, async (subtest) => {
      const { services } = createServices();
      let discoveryCalls = 0;
      let installCalls = 0;
      services.discoverNetworks = async () => {
        discoveryCalls += 1;
        return discoveryCalls === 1
          ? { networks: ["proxy"], recommended: "proxy", instanceAi: { status: "enabled" } }
          : scenario.live;
      };
      services.installAssistant = async () => {
        installCalls += 1;
        return { sandboxUrl: "http://sandbox:8080", includeSearxng: true };
      };
      const wizard = await startWizardServer({
        sessionToken,
        services,
        uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
      });
      subtest.after(() => wizard.close());

      const setup = await prepareVpsNetwork(wizard.origin, {
        assistantPlan: true,
      });
      const response = await api(wizard.origin, "/api/assistant/install", {
        method: "POST",
        headers: setup.originHeader,
        body: createVpsInstallBody(setup, { assistant: true }),
      });

      assert.equal(response.status, 400);
      const failure = await response.json();
      if (scenario.code) {
        assert.equal(failure.code, scenario.code);
        if (scenario.code.endsWith("disabled")) assert.match(failure.error, /N8N_DISABLED_MODULES/u);
      } else assert.match(failure.error, scenario.expected);
      assert.equal(discoveryCalls, 2);
      assert.equal(installCalls, 0);
    });
  }
});

test("shutdown rejects pending VPS lifecycle work and closes a stale SSH connection before it can commit", async () => {
  const { services } = createServices();
  const connectStarted = deferred();
  const candidateReady = deferred();
  const staleConnection = {
    closeCalls: 0,
    close() {
      this.closeCalls += 1;
    },
  };
  services.connectVerified = async (request) => {
    connectStarted.resolve();
    return verifiedSshFixture(request, await candidateReady.promise);
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  let closePromise;
  try {
    const originHeader = { Origin: wizard.origin };
    const fingerprint = await api(wizard.origin, "/api/ssh/fingerprint", {
      method: "POST",
      headers: originHeader,
      body: JSON.stringify({ host: exampleHost, port: 22 }),
    });
    const { fingerprint: expectedFingerprint } = await fingerprint.json();
    const pendingConnect = api(wizard.origin, "/api/ssh/connect", {
      method: "POST",
      headers: originHeader,
      body: JSON.stringify({
        host: exampleHost,
        port: 22,
        username: "root",
        useAgent: false, privilege: "root",
        password: fixturePassword,
        expectedFingerprint,
      }),
    });
    await connectStarted.promise;
    closePromise = wizard.close();
    candidateReady.resolve(staleConnection);
    const response = await pendingConnect;
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /closing/i);
    await closePromise;
    assert.equal(staleConnection.closeCalls, 1);
  } finally {
    candidateReady.resolve(staleConnection);
    if (closePromise) await closePromise;
    else await wizard.close();
  }
});

test("pending VPS discovery invalidates an assistant plan before it can mutate the connection", async () => {
  const { services, remote } = createServices();
  const originalDiscover = services.discoverN8n;
  const discoveryStarted = deferred();
  const discoveryReady = deferred();
  let discoverCalls = 0;
  let installCalls = 0;
  services.discoverN8n = async (connection) => {
    discoverCalls += 1;
    if (discoverCalls === 1) return await originalDiscover(connection);
    discoveryStarted.resolve();
    return await discoveryReady.promise;
  };
  services.installAssistant = async () => {
    installCalls += 1;
    return createAssistantInstallResult();
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  try {
    const setup = await prepareVpsNetwork(wizard.origin, {
      assistantPlan: true,
    });
    const pendingDiscovery = api(wizard.origin, "/api/discover", {
      method: "POST",
      headers: setup.originHeader,
      body: "{}",
    });
    await discoveryStarted.promise;
    const staleInstall = await api(wizard.origin, "/api/assistant/install", {
      method: "POST",
      headers: setup.originHeader,
      body: createVpsInstallBody(setup, { assistant: true }),
    });
    assert.equal(staleInstall.status, 400);
    assert.match((await staleInstall.json()).error, /fresh.*plan/i);
    assert.equal(installCalls, 0);
    discoveryReady.resolve({ containers: [] });
    const discovery = await pendingDiscovery;
    assert.equal(discovery.status, 200);
    assert.equal(remote.closed, false);
  } finally {
    discoveryReady.resolve({ containers: [] });
    await wizard.close();
  }
});

for (const outcome of ["success", "failure"]) {
  test(`a second container cannot supersede another network refresh (${outcome})`, async t => {
    const { services } = createServices();
    const inventory = services.discoverN8n;
    services.discoverN8n = async () => {
      const result = await inventory();
      result.containers.push({ ...result.containers[0], id: "def", name: "other" });
      return result;
    };
    const started = deferred();
    const release = deferred();
    const read = services.discoverNetworks;
    let pending = false;
    services.discoverNetworks = async (_, name) => {
      if (pending && name !== "other") {
        started.resolve();
        await release.promise;
        if (outcome === "failure") throw Object.assign(new Error("Inspection failed."), { code: "vps_docker_read_failed" });
      }
      return read();
    };
    const wizard = await startWizardServer({ sessionToken, services, uiFiles: { "/": "fixture" } });
    t.after(() => { release.resolve(); return wizard.close(); });
    const setup = await prepareVpsNetwork(wizard.origin);
    const post = (path, body) => api(wizard.origin, path, { method: "POST", headers: setup.originHeader, body: JSON.stringify(body) });
    const review = containerName => post("/api/assistant/plan", { containerName, networkName: "proxy", includeSearxng: false });
    const first = "n8n-n8n-1";
    pending = true;
    const refresh = post("/api/networks", { containerName: first });
    await started.promise;
    assert.equal((await post("/api/networks", { containerName: "other" })).status, 200);
    const during = await review(first);
    release.resolve();
    const result = await refresh;
    assert.equal((await review(first)).status, outcome === "success" ? 200 : 400);
    assert.equal((await review("other")).status, 200);
    assert.equal(during.status, 400);
    assert.equal(result.status, outcome === "success" ? 200 : 400);
  });
}

test("inventory refresh revokes all previous selections and owns pending container checks", async t => {
  const { services } = createServices();
  const started = deferred();
  const inventory = deferred();
  const original = services.discoverN8n;
  let hold = false;
  services.discoverN8n = async () => {
    if (hold) { started.resolve(); await inventory.promise; }
    return original();
  };
  const wizard = await startWizardServer({ sessionToken, services, uiFiles: { "/": "fixture" } });
  t.after(() => { inventory.resolve(); return wizard.close(); });
  const post = (path, body = "{}") => api(wizard.origin, path, { method: "POST", headers: { Origin: wizard.origin }, body });
  const setup = await prepareVpsNetwork(wizard.origin);
  hold = true;
  const pending = post("/api/discover");
  await started.promise;
  const review = await post("/api/assistant/plan", setup.planBody);
  const refresh = await post("/api/networks", JSON.stringify({ containerName: "n8n-n8n-1" }));
  inventory.resolve();
  assert.equal((await pending).status, 200);
  assert.equal(refresh.status, 400);
  assert.equal(review.status, 400);
});

test("failed network refresh evicts Assistant eligibility only for the current discovery", async t => {
  const { services } = createServices();
  const started = deferred();
  const release = deferred();
  let failure;
  for (const name of ["discoverN8n", "discoverNetworks"]) {
    const read = services[name];
    services[name] = async () => {
      if (!failure) return read();
      const code = failure;
      started.resolve();
      await release.promise;
      throw Object.assign(new Error("Inspection failed."), { code });
    };
  }
  const wizard = await startWizardServer({ sessionToken, services, uiFiles: { "/": "fixture" } });
  t.after(() => { release.resolve(); return wizard.close(); });
  const setup = await prepareVpsNetwork(wizard.origin);
  const post = (path, body) => api(wizard.origin, path, { method: "POST", headers: setup.originHeader, body });
  const refresh = () => post("/api/networks", JSON.stringify({ containerName: "n8n-n8n-1" }));
  const discover = () => post("/api/discover", "{}");
  const review = () => post("/api/assistant/plan", setup.planBody);
  failure = "vps_selection_stale";
  const late = refresh();
  await started.promise;
  failure = null;
  assert.equal((await refresh()).status, 200);
  release.resolve();
  assert.ok(!(await late).ok);
  assert.equal((await review()).status, 200);
  for (const [request, code] of [[refresh, "vps_selection_stale"], [refresh, "vps_docker_read_failed"], [discover, "vps_docker_read_failed"]]) {
    failure = code;
    const response = await request();
    assert.equal((await response.json()).code, code);
    const refused = await review();
    assert.equal(refused.status, 400);
    assert.equal((await refused.json()).code, "vps_selection_stale");
    failure = null;
    if (request === discover) assert.equal((await discover()).status, 200);
    assert.equal((await refresh()).status, 200);
    assert.equal((await review()).status, 200);
  }
});

test("pending VPS discovery invalidates an assistant plan for containers and networks", async (t) => {
  for (const kind of ["containers", "networks"]) {
    await t.test(kind, async (subtest) => {
      const { services } = createServices();
      const requestStarted = deferred();
      const staleResultReady = deferred();
      const originalDiscoverN8n = services.discoverN8n;
      const originalDiscoverNetworks = services.discoverNetworks;
      let discoverN8nCalls = 0;
      let discoverNetworkCalls = 0;
      services.discoverN8n = async (connection) => {
        discoverN8nCalls += 1;
        if (kind === "containers" && discoverN8nCalls === 2) {
          requestStarted.resolve();
          return await staleResultReady.promise;
        }
        return await originalDiscoverN8n(connection);
      };
      services.discoverNetworks = async (connection, containerName) => {
        discoverNetworkCalls += 1;
        if (kind === "networks" && discoverNetworkCalls === 2) {
          requestStarted.resolve();
          return await staleResultReady.promise;
        }
        return await originalDiscoverNetworks(connection, containerName);
      };
      let installCalls = 0;
      services.installAssistant = async () => {
        installCalls += 1;
        return createAssistantInstallResult();
      };
      const wizard = await startWizardServer({
        sessionToken,
        services,
        uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
      });
      subtest.after(async () => {
        staleResultReady.resolve(
          kind === "containers"
            ? { containers: [] }
            : {
                networks: ["stale-network"],
                recommended: "stale-network",
                instanceAi: { status: "missing" },
              },
        );
        await wizard.close();
      });
      const setup = await prepareVpsNetwork(wizard.origin, {
        assistantPlan: true,
      });
      const pendingDiscovery = api(
        wizard.origin,
        kind === "containers" ? "/api/discover" : "/api/networks",
        {
          method: "POST",
          headers: setup.originHeader,
          body:
            kind === "containers"
              ? "{}"
              : JSON.stringify({ containerName: "n8n-n8n-1" }),
        },
      );
      await requestStarted.promise;

      const install = await api(wizard.origin, "/api/assistant/install", {
        method: "POST",
        headers: setup.originHeader,
        body: createVpsInstallBody(setup, { assistant: true }),
      });
      assert.equal(install.status, 400);
      assert.match((await install.json()).error, /fresh.*plan/i);
      assert.equal(installCalls, 0);

      staleResultReady.resolve(
        kind === "containers"
          ? { containers: [] }
          : {
              networks: ["stale-network"],
              recommended: "stale-network",
              instanceAi: { status: "missing" },
            },
      );
      assert.equal((await pendingDiscovery).status, 200);
    });
  }
});

test("disconnect and reconnect invalidate discovery work from the previous VPS session", async (t) => {
  for (const action of ["disconnect", "reconnect"]) {
    await t.test(action, async (subtest) => {
      const { services } = createServices();
      const originalDiscover = services.discoverN8n;
      const staleDiscoveryStarted = deferred();
      const staleDiscoveryReady = deferred();
      let discoverCalls = 0;
      let connectionCalls = 0;
      const connections = [
        { close() {} },
        { close() {} },
      ];
      services.connectVerified = async (request) => {
        const connection = connections[connectionCalls];
        connectionCalls += 1;
        return verifiedSshFixture(request, connection);
      };
      services.discoverN8n = async (connection) => {
        discoverCalls += 1;
        if (discoverCalls === 2) {
          staleDiscoveryStarted.resolve();
          return await staleDiscoveryReady.promise;
        }
        return await originalDiscover(connection);
      };
      const wizard = await startWizardServer({
        sessionToken,
        services,
        uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
      });
      subtest.after(() => wizard.close());
      const setup = await prepareVpsNetwork(wizard.origin);
      const pendingDiscovery = api(wizard.origin, "/api/discover", {
        method: "POST",
        headers: setup.originHeader,
        body: "{}",
      });
      await staleDiscoveryStarted.promise;

      if (action === "disconnect") {
        const disconnected = await api(wizard.origin, "/api/disconnect", {
          method: "POST",
          headers: setup.originHeader,
          body: "{}",
        });
        assert.equal(disconnected.status, 200);
      } else {
        const fingerprintResponse = await api(
          wizard.origin,
          "/api/ssh/fingerprint",
          {
            method: "POST",
            headers: setup.originHeader,
            body: JSON.stringify({ host: exampleHost, port: 22 }),
          },
        );
        const { fingerprint } = await fingerprintResponse.json();
        const reconnected = await api(wizard.origin, "/api/ssh/connect", {
          method: "POST",
          headers: setup.originHeader,
          body: JSON.stringify({
            host: exampleHost,
            port: 22,
            username: "root",
            useAgent: false, privilege: "root",
            password: fixturePassword,
            expectedFingerprint: fingerprint,
          }),
        });
        assert.equal(reconnected.status, 200);
      }

      staleDiscoveryReady.resolve({ containers: [] });
      const stale = await pendingDiscovery;
      assert.equal(stale.status, 409);
      assert.match((await stale.json()).error, /VPS session changed/i);
    });
  }
});

test("disconnect detaches state before a throwing SSH close and rejects late discovery", async (t) => {
  const { remote, services } = createServices();
  const originalDiscover = services.discoverN8n;
  const staleDiscoveryStarted = deferred();
  const staleDiscoveryReady = deferred();
  let closeCalls = 0;
  let discoverCalls = 0;
  remote.close = () => {
    closeCalls += 1;
    throw new Error("close failed at /private/path with token");
  };
  services.discoverN8n = async (connection) => {
    discoverCalls += 1;
    if (discoverCalls === 2) {
      staleDiscoveryStarted.resolve();
      return await staleDiscoveryReady.promise;
    }
    return await originalDiscover(connection);
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const reviewed = await prepareVpsNetwork(wizard.origin, {
    assistantPlan: true,
    sidecarPlan: true,
  });
  const pendingDiscovery = api(wizard.origin, "/api/discover", {
    method: "POST",
    headers: reviewed.originHeader,
    body: "{}",
  });
  await staleDiscoveryStarted.promise;

  const disconnected = await api(wizard.origin, "/api/disconnect", {
    method: "POST",
    headers: reviewed.originHeader,
    body: "{}",
  });
  assert.equal(disconnected.status, 200);
  assert.deepEqual(await disconnected.json(), { disconnected: true });
  assert.equal(closeCalls, 1);

  staleDiscoveryReady.resolve({ containers: [] });
  const staleDiscovery = await pendingDiscovery;
  assert.equal(staleDiscovery.status, 409);
  const stalePayload = await staleDiscovery.json();
  assert.match(stalePayload.error, /VPS session changed/i);
  assert.doesNotMatch(
    JSON.stringify(stalePayload),
    /private|token|close failed/iu,
  );

  const reconnected = await prepareVpsNetwork(wizard.origin);
  for (const assistant of [false, true]) {
    const staleSetup = {
      ...reconnected,
      assistantPlanId: reviewed.assistantPlanId,
      sidecarPlanId: reviewed.sidecarPlanId,
    };
    const stale = await api(
      wizard.origin,
      assistant ? "/api/assistant/install" : "/api/install",
      {
        method: "POST",
        headers: reconnected.originHeader,
        body: createVpsInstallBody(staleSetup, { assistant }),
      },
    );
    assert.equal(stale.status, 400);
    assert.match((await stale.json()).error, /fresh.*plan/i);
  }
});

test("terminal OAuth retry-blocked state still permits an explicit authenticated VPS disconnect", async (t) => {
  const { remote, services } = createServices();
  let closeCalls = 0;
  remote.close = () => {
    closeCalls += 1;
  };
  services.startOAuthLogin = async () => {
    throw Object.assign(
      new Error("The ChatGPT sign-in result could not be confirmed."),
      { retryBlocked: true },
    );
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);

  const login = await api(wizard.origin, "/api/oauth/login", {
    method: "POST",
    headers: setup.originHeader,
    body: JSON.stringify({ purpose: "sign-in" }),
  });
  assert.equal(login.status, 400);
  assert.equal((await login.json()).retryBlocked, true);

  const disconnected = await api(wizard.origin, "/api/disconnect", {
    method: "POST",
    headers: setup.originHeader,
    body: "{}",
  });
  assert.equal(disconnected.status, 200);
  assert.deepEqual(await disconnected.json(), { disconnected: true });
  assert.equal(closeCalls, 1);
});

test("an idle VPS SSH connection expires and cannot be reused", async (t) => {
  const { remote, services } = createServices();
  let closeCalls = 0;
  let resolveClosed;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  remote.close = () => {
    closeCalls += 1;
    resolveClosed();
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    vpsConnectionIdleMs: 20,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  await prepareVpsNetwork(wizard.origin);

  await Promise.race([
    closed,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error("idle VPS connection did not expire")), 500);
    }),
  ]);
  assert.equal(closeCalls, 1);

  const discovery = await api(wizard.origin, "/api/discover", {
    method: "POST",
    headers: { Origin: wizard.origin },
    body: "{}",
  });
  assert.equal(discovery.status, 400);
  assert.equal((await discovery.json()).status, 400);
});

test("VPS SSH idle expiry waits for an active remote operation", async (t) => {
  const { remote, services } = createServices();
  const originalDiscover = services.discoverN8n;
  const discoveryStarted = deferred();
  const discoveryReady = deferred();
  let discoveryCalls = 0;
  let closeCalls = 0;
  let resolveClosed;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  remote.close = () => {
    closeCalls += 1;
    resolveClosed();
  };
  services.discoverN8n = async (connection) => {
    discoveryCalls += 1;
    if (discoveryCalls === 2) {
      discoveryStarted.resolve();
      await discoveryReady.promise;
    }
    return await originalDiscover(connection);
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    vpsConnectionIdleMs: 20,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);

  const discovery = api(wizard.origin, "/api/discover", {
    method: "POST",
    headers: setup.originHeader,
    body: "{}",
  });
  await discoveryStarted.promise;
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(closeCalls, 0);

  discoveryReady.resolve();
  assert.equal((await discovery).status, 200);
  await Promise.race([
    closed,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error("released VPS connection did not expire")), 500);
    }),
  ]);
  assert.equal(closeCalls, 1);
});

test("concurrent SSH connects fail fast without replacing or leaking the winning connection", async () => {
  const { services } = createServices();
  const firstConnectStarted = deferred();
  const firstCandidateReady = deferred();
  let connectCalls = 0;
  const firstCandidate = {
    closeCalls: 0,
    close() {
      this.closeCalls += 1;
    },
  };
  const losingCandidate = {
    closeCalls: 0,
    close() {
      this.closeCalls += 1;
    },
  };
  services.connectVerified = async (request) => {
    connectCalls += 1;
    if (connectCalls === 1) {
      firstConnectStarted.resolve();
      await firstCandidateReady.promise;
      return verifiedSshFixture(request, firstCandidate);
    }
    return verifiedSshFixture(request, losingCandidate);
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  let firstConnect;
  try {
    const originHeader = { Origin: wizard.origin };
    const fingerprintResponse = await api(
      wizard.origin,
      "/api/ssh/fingerprint",
      {
        method: "POST",
        headers: originHeader,
        body: JSON.stringify({ host: exampleHost, port: 22 }),
      },
    );
    const { fingerprint } = await fingerprintResponse.json();
    const connectBody = JSON.stringify({
      host: exampleHost,
      port: 22,
      username: "root",
      useAgent: false, privilege: "root",
      password: fixturePassword,
      expectedFingerprint: fingerprint,
    });
    firstConnect = api(wizard.origin, "/api/ssh/connect", {
      method: "POST",
      headers: originHeader,
      body: connectBody,
    });
    await firstConnectStarted.promise;

    const concurrent = await api(wizard.origin, "/api/ssh/connect", {
      method: "POST",
      headers: originHeader,
      body: connectBody,
    });
    assert.equal(concurrent.status, 409);
    const conflict = await concurrent.json();
    assert.match(conflict.error, /VPS connection.*progress/i);
    assert.doesNotMatch(JSON.stringify(conflict), /password|private|token/iu);
    assert.equal(connectCalls, 1);
    assert.equal(losingCandidate.closeCalls, 0);

    firstCandidateReady.resolve();
    assert.equal((await firstConnect).status, 200);
  } finally {
    firstCandidateReady.resolve();
    await firstConnect?.catch(() => {});
    await wizard.close();
  }
  assert.equal(firstCandidate.closeCalls, 1);
  assert.equal(losingCandidate.closeCalls, 0);
});

test("the last-started fingerprint scan deterministically owns host identity state", async () => {
  const { services } = createServices();
  const firstStarted = deferred();
  const secondStarted = deferred();
  const firstReady = deferred();
  const secondReady = deferred();
  let scanCalls = 0;
  const firstFingerprint = `SHA256:${"a".repeat(43)}`;
  const secondFingerprint = `SHA256:${"b".repeat(43)}`;
  services.scanHostFingerprint = async () => {
    scanCalls += 1;
    if (scanCalls === 1) {
      firstStarted.resolve();
      await firstReady.promise;
      return firstFingerprint;
    }
    secondStarted.resolve();
    await secondReady.promise;
    return secondFingerprint;
  };
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  try {
    const originHeader = { Origin: wizard.origin };
    const firstScan = api(wizard.origin, "/api/ssh/fingerprint", {
      method: "POST",
      headers: originHeader,
      body: JSON.stringify({ host: exampleHost, port: 22 }),
    });
    await firstStarted.promise;
    const secondScan = api(wizard.origin, "/api/ssh/fingerprint", {
      method: "POST",
      headers: originHeader,
      body: JSON.stringify({ host: exampleHost, port: 22 }),
    });
    await secondStarted.promise;

    secondReady.resolve();
    const secondResponse = await secondScan;
    assert.equal(secondResponse.status, 200);
    assert.deepEqual(await secondResponse.json(), {
      fingerprint: secondFingerprint,
    });

    firstReady.resolve();
    const staleFirstResponse = await firstScan;
    assert.equal(staleFirstResponse.status, 409);
    assert.match((await staleFirstResponse.json()).error, /identity scan changed/i);

    const connected = await api(wizard.origin, "/api/ssh/connect", {
      method: "POST",
      headers: originHeader,
      body: JSON.stringify({
        host: exampleHost,
        port: 22,
        username: "root",
        useAgent: false, privilege: "root",
        password: fixturePassword,
        expectedFingerprint: secondFingerprint,
      }),
    });
    assert.equal(connected.status, 200);
  } finally {
    firstReady.resolve();
    secondReady.resolve();
    await wizard.close();
  }
});

test("wizard binds SSH authentication to the server fingerprint it scanned", async (t) => {
  const { services } = createServices();
  const wizard = await startWizardServer({
    sessionToken,
    services,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" },
  });
  t.after(() => wizard.close());

  const originHeader = { Origin: wizard.origin };
  await api(wizard.origin, "/api/ssh/fingerprint", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({ host: exampleHost, port: 22 }),
  });

  const response = await api(wizard.origin, "/api/ssh/connect", {
    method: "POST",
    headers: originHeader,
    body: JSON.stringify({
      host: "changed-vps.example.test",
      port: 22,
      username: "root",
      useAgent: false, privilege: "root",
      password: fixturePassword,
      expectedFingerprint:
        "SHA256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    }),
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /identity|fingerprint/i);
});

test("SSH rejects an oversized password without connecting or dropping the current connection", async t => {
  const { services, remote } = createServices();
  const connectVerified = services.connectVerified;
  const lengths = [];
  services.connectVerified = request => {
    lengths.push(request.password.length);
    return connectVerified(request);
  };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const post = (path, body) => api(wizard.origin, path, {
    method: "POST", headers: { Origin: wizard.origin }, body: JSON.stringify(body),
  });
  const host = { host: exampleHost, port: 22 };
  const { fingerprint } = await (await post("/api/ssh/fingerprint", host)).json();
  const request = { ...host, username: "root", useAgent: false, privilege: "root", expectedFingerprint: fingerprint };
  const accepted = await post("/api/ssh/connect", { ...request, password: "x".repeat(1024) });
  assert.equal(accepted.status, 200);
  assert.equal((await post("/api/ssh/fingerprint", host)).status, 200);

  const password = "x".repeat(1025);
  const rejected = await post("/api/ssh/connect", { ...request, password });
  assert.equal(rejected.status, 400);
  const { error } = await rejected.json();
  assert.ok(error.includes("1,024") && error.startsWith("Password is invalid."));
  assert.equal(error.includes(password), false);
  assert.deepEqual(lengths, [1024]);
  assert.equal(remote.closed, false);
});

test("VPS plans bind immutable destination IDs and installers receive only the exact reviewed target", async (t) => {
  const { services } = createServices();
  const destination = { n8nContainerId: "a".repeat(64), networkId: "b".repeat(64) };
  let reviewed;
  services.reviewVpsSiwcTarget = async () => destination;
  services.getVpsSiwcInstallationStatus = async ({ reviewedTarget }) => {
    reviewed = reviewedTarget;
    return { state: "absent" };
  };
  services.installSidecar = async ({ reviewedTarget }) => {
    assert.equal(reviewedTarget, reviewed);
    assert.equal(reviewedTarget.n8nContainerId, destination.n8nContainerId);
    assert.equal(reviewedTarget.networkId, destination.networkId);
    return siwcInstallResult();
  };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);
  const response = await api(wizard.origin, "/api/plan", { method: "POST",
    headers: setup.originHeader, body: setup.planBody });
  assert.equal(response.status, 200);
  const plan = await response.json();
  assert.equal(plan.n8nContainerId, destination.n8nContainerId);
  assert.equal(plan.networkId, destination.networkId);
  setup.sidecarPlanId = plan.planId;
  const install = await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup) });
  assert.equal(install.status, 200);
});

test("a VPS pause permits sign-out after reconnect and only that signed-out target survives fresh sign-in", async t => {
  const { services } = createServices();
  const target = { containerName: "n8n-n8n-1", networkName: "proxy" };
  const destination = { n8nContainerId: "a".repeat(64), networkId: "b".repeat(64) };
  let account = { ...siwcAccount, registrationId: "installed_owner", ownerRuntimeId: "vps_n8n" };
  const binding = { registrationId: account.registrationId, running: false };
  services.reviewVpsSiwcTarget = async () => destination;
  services.getVpsSiwcInstallationStatus = async () => account.planEnabled
    ? { state: "owned", registrationId: account.registrationId, account }
    : { state: "stopped", registrationId: account.registrationId };
  services.manageVpsSiwcInstallation = async ({ action }) => {
    account = { ...account, generation: `${action}_generation`, planEnabled: false,
      session: action === "sign-out" ? "signed-out" : "connected" };
    return { account, runtimeStopped: true, revocation: "not-applicable" };
  };
  services.reviewVpsSiwcReplacement = async () => binding;
  services.listAuthRegistrations = async () => [siwcAccount];
  services.getSelectedRegistration = async () => siwcAccount.registrationId;
  services.signOut = async () => ({ revocation: "not-applicable",
    account: { ...siwcAccount, session: "signed-out", planEnabled: false } });
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const post = (path, body) => api(wizard.origin, path, {
    method: "POST", headers: { Origin: wizard.origin }, body: JSON.stringify(body),
  });
  const change = action => post("/api/siwc/vps/manage", { ...target, registrationId: account.registrationId,
    expectedGeneration: account.generation, action, confirmed: true });
  await prepareVpsNetwork(wizard.origin);
  assert.equal((await post("/api/siwc/vps/status", target)).status, 200);
  assert.equal((await change("disable-plan")).status, 200);
  await prepareVpsNetwork(wizard.origin);
  assert.equal((await post("/api/plan", target)).status, 409, "pause is not sign-out");
  assert.equal((await post("/api/siwc/vps/status", target)).status, 200);
  assert.equal((await change("sign-out")).status, 200);
  // Signing out of another saved account on this computer does not touch the stopped VPS owner.
  assert.equal((await post("/api/siwc/logout", { registrationId: siwcAccount.registrationId,
    expectedGeneration: siwcAccount.generation })).status, 200);
  const later = Date.now() + 10 * 60_000;
  t.mock.method(Date, "now", () => later);
  assert.equal((await post("/api/oauth/login", { purpose: "sign-in" })).status, 200);
  assert.equal((await (await api(wizard.origin, "/api/oauth/status")).json()).status, "success");
  await prepareVpsNetwork(wizard.origin);
  const response = await post("/api/plan", target);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).requiresReplacementConsent, true);
  binding.registrationId = "different_owner";
  assert.equal((await post("/api/plan", target)).status, 409);
  binding.registrationId = account.registrationId;
  binding.running = true;
  assert.equal((await post("/api/plan", target)).status, 409);
  binding.running = false;
  destination.networkId = "c".repeat(64);
  assert.equal((await post("/api/plan", target)).status, 409);
});

test("an account that a server had before is refused as its replacement in the review, and still works here and for other servers", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "relmio-known-server-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const storageRoot = join(root, "here");
  const servers = { known: join(root, "known"), other: join(root, "other") };
  // Every sign-in here is the same ChatGPT account. A new one is another Relmio app in ChatGPT.
  const signIn = async (name, fields) => {
    const { registrationId } = await commitAuthorization({ storageRoot, clientId: `oaiapp_${name}`, runtimeId: "local",
      identity: { issuer: "https://auth.openai.com", subject: "same-owner", email: "owner@example.test" },
      tokens: { access_token: `must-not-leak-${name}`, refresh_token: `must-not-leak-refresh-${name}`, token_type: "Bearer", expires_in: 3600,
        scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct" }, ...fields });
    return { storageRoot, registrationId };
  };
  // This account moved to the server, was replaced there since, and is signed in here again.
  const returning = await signIn("returning");
  const target = await ensureSiwcHost({ storageRoot: servers.known, runtimeId: "vps_n8n" });
  const { generation } = await readRegistration(returning);
  const { handoffId } = await prepareAuthHandoff(returning, { expectedGeneration: generation, target,
    backgroundConsent: { acceptedAt: "2026-10-04T00:00:00.000Z", noticeVersion: "siwc-vps-2026-10-04" } });
  const { receipt } = await acceptAuthHandoff({ storageRoot: servers.known, runtimeId: "vps_n8n", expectedTarget: target,
    expectedRegistrationId: returning.registrationId, contents: await readAuthHandoff(returning, { handoffId, expectedGeneration: generation }) });
  await finishAuthHandoff(returning, { handoffId, receipt });
  await signIn("returning", { registrationId: returning.registrationId, expectedGeneration: (await readRegistration(returning)).generation });
  await selectRegistration(returning);
  await acknowledgePlanUse(returning, { expectedGeneration: (await readRegistration(returning)).generation });
  const before = await readRegistration(returning);

  let installs = 0;
  const { remote, services } = createServices();
  const owner = { ...siwcAccount, registrationId: "installed_owner", session: "signed-out", planEnabled: false,
    ownerRuntimeId: "vps_n8n", ownerHostId: target.hostId };
  Object.assign(services, { listAuthRegistrations, getSelectedRegistration, getAuthStatus, readRegistration, selectRegistration,
    async getVpsSiwcInstallationStatus() { return { state: "stopped", registrationId: owner.registrationId }; },
    async inspectStoppedVpsSiwcInstallation() { return { account: owner }; },
    async reviewVpsSiwcReplacement() { return { registrationId: owner.registrationId, running: false }; },
    async installSidecar() { installs++; return siwcInstallResult(); } });
  const wizard = await startWizardServer({ sessionToken, services, storageRoot });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);
  const post = async (path, body) => {
    const response = await api(wizard.origin, path, { method: "POST", headers: setup.originHeader, body: JSON.stringify(body) });
    const text = await response.text();
    assert.equal(text.includes("must-not-leak"), false, path);
    return { status: response.status, body: JSON.parse(text) };
  };
  const review = async () => {
    assert.equal((await post("/api/siwc/vps/status", ownerTarget)).status, 200);
    assert.equal((await post("/api/siwc/vps/inspect-stopped", { ...ownerTarget, registrationId: owner.registrationId, confirmed: true })).status, 200);
    return post("/api/plan", ownerTarget);
  };
  const refused = await review();
  assert.deepEqual([refused.status, refused.body.code], [400, "siwc_destination_known"]);
  assert.match(refused.body.error, /Use another ChatGPT account/u, "the way out reaches the owner");
  assert.equal(refused.body.planId, undefined);
  assert.deepEqual([installs, remote.closed], [0, false]);
  assert.deepEqual(await readRegistration(returning), before);
  assert.equal((await getAccessToken(returning, { runtimeId: "local" })).accessToken, "must-not-leak-returning");

  owner.ownerHostId = (await ensureSiwcHost({ storageRoot: servers.other, runtimeId: "vps_n8n" })).hostId;
  assert.equal((await review()).body.replacementRequired, true, "another server takes it");

  owner.ownerHostId = target.hostId;
  const added = await signIn("added");
  await selectRegistration(added);
  await acknowledgePlanUse(added, { expectedGeneration: (await readRegistration(added)).generation });
  assert.equal((await review()).body.replacementRequired, true, "the same ChatGPT account, signed in as a new one");
});

test("stopped VPS owner review cannot authorize a recreated n8n container or network", async (t) => {
  for (const changed of ["n8nContainerId", "networkId"]) {
    await t.test(changed, async (subtest) => {
      const { services } = createServices();
      let destination = { n8nContainerId: "a".repeat(64), networkId: "b".repeat(64) };
      let changes = 0;
      const account = { ...siwcAccount, session: "signed-out", planEnabled: false };
      services.reviewVpsSiwcTarget = async () => destination;
      services.getVpsSiwcInstallationStatus = async () => ({ state: "stopped", registrationId: account.registrationId });
      services.inspectStoppedVpsSiwcInstallation = async () => ({ account });
      services.manageVpsSiwcInstallation = async () => { changes++; throw new Error("must not manage"); };
      const wizard = await startWizardServer({ sessionToken, services });
      subtest.after(() => wizard.close());
      let setup = await prepareVpsNetwork(wizard.origin);
      const target = { containerName: "n8n-n8n-1", networkName: "proxy" };
      assert.equal((await api(wizard.origin, "/api/siwc/vps/status", {
        method: "POST", headers: setup.originHeader, body: JSON.stringify(target) })).status, 200);
      assert.equal((await api(wizard.origin, "/api/siwc/vps/inspect-stopped", {
        method: "POST", headers: setup.originHeader,
        body: JSON.stringify({ ...target, registrationId: account.registrationId, confirmed: true }) })).status, 200);
      destination = { ...destination, [changed]: "c".repeat(64) };
      setup = await prepareVpsNetwork(wizard.origin);
      assert.equal((await api(wizard.origin, "/api/siwc/vps/status", {
        method: "POST", headers: setup.originHeader, body: JSON.stringify(target) })).status, 200);
      const manage = await api(wizard.origin, "/api/siwc/vps/manage", {
        method: "POST", headers: setup.originHeader, body: JSON.stringify({ ...target,
          registrationId: account.registrationId, expectedGeneration: account.generation,
          action: "sign-out", confirmed: true }) });
      assert.equal(manage.status, 409);
      assert.equal(changes, 0);
    });
  }
});

test("VPS owner sign-out reports an unavailable image helper separately from ChatGPT revocation", async t => {
  const { services } = createServices();
  const account = { ...siwcAccount, ownership: "owned" };
  services.reviewVpsSiwcTarget = async () => ({ n8nContainerId: "a".repeat(64), networkId: "b".repeat(64) });
  services.getVpsSiwcInstallationStatus = async () => ({ state: "owned", registrationId: account.registrationId, account });
  services.manageVpsSiwcInstallation = async () => ({
    account: { ...account, session: "signed-out", planEnabled: false },
    revocation: "confirmed", imagesRevocation: "unavailable", runtimeStopped: true,
  });
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const { originHeader } = await prepareVpsNetwork(wizard.origin);
  const post = (path, body) => api(wizard.origin, path, {
    method: "POST", headers: originHeader, body: JSON.stringify(body),
  });
  const target = { containerName: "n8n-n8n-1", networkName: "proxy" };
  assert.equal((await post("/api/siwc/vps/status", target)).status, 200);
  const response = await post("/api/siwc/vps/manage", {
    ...target, registrationId: account.registrationId, expectedGeneration: account.generation,
    action: "sign-out", confirmed: true,
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.revocation, "confirmed");
  assert.equal(result.imagesRevocation, "unavailable");
});

test("VPS pending transfer reconciliation is confirmed, single-use and result-backed", async (t) => {
  const { services } = createServices();
  let account = { ...siwcAccount, ownership: "handoff-pending" };
  let calls = 0;
  services.listAuthRegistrations = async () => [account];
  services.reconcileVpsSiwcHandoff = async ({ reviewedTarget, registration, confirmed }) => {
    assert.equal(reviewedTarget.n8nContainerId, "a".repeat(64));
    assert.equal(reviewedTarget.networkId, "b".repeat(64));
    assert.equal(registration.registrationId, account.registrationId);
    assert.equal(confirmed, true);
    calls++;
    account = { ...account, ownership: "transferred", session: "signed-out", planEnabled: false };
    return { outcome: "finished", account, receipt: "must-not-leak" };
  };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);
  const review = await api(wizard.origin, "/api/siwc/vps/recovery/review", {
    method: "POST", headers: setup.originHeader, body: JSON.stringify({
      containerName: "n8n-n8n-1", networkName: "proxy", registrationId: account.registrationId, action: "reconcile",
    }) });
  assert.equal(review.status, 200);
  const body = await review.json();
  assert.equal(calls, 0);
  assert.equal((await api(wizard.origin, "/api/siwc/vps/recovery/reconcile", {
    method: "POST", headers: setup.originHeader, body: JSON.stringify({
      reviewId: body.reviewId, confirmed: false,
    }) })).status, 409);
  const response = await api(wizard.origin, "/api/siwc/vps/recovery/reconcile", {
    method: "POST", headers: setup.originHeader, body: JSON.stringify({ reviewId: body.reviewId, confirmed: true }) });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.equal(JSON.parse(text).outcome, "finished");
  assert.equal(text.includes("must-not-leak"), false);
  assert.equal(calls, 1);
  await prepareVpsNetwork(wizard.origin);
  assert.equal((await api(wizard.origin, "/api/siwc/vps/recovery/reconcile", {
    method: "POST", headers: setup.originHeader, body: JSON.stringify({ reviewId: body.reviewId, confirmed: true }) })).status, 409);
});

const ownerTarget = Object.freeze({ containerName: "n8n-n8n-1", networkName: "proxy" });
const vpsAccount = Object.freeze({ ...siwcAccount, ownerRuntimeId: "vps_n8n" });
const updateReview = Object.freeze({ registrationId: vpsAccount.registrationId, stage: "complete", continuing: false,
  containerId: "d".repeat(64), imageId: `sha256:${"e".repeat(64)}`, changedFiles: ["Dockerfile"], rebuildRequired: true });

test("a confirmed VPS account change, inspection or update keeps the server connection; a failed one closes it", async (t) => {
  const paused = { ...vpsAccount, planEnabled: false, generation: "paused_generation" };
  const change = { ...ownerTarget, registrationId: vpsAccount.registrationId, confirmed: true };
  const steps = {
    manage: { service: "manageVpsSiwcInstallation", result: { account: paused, runtimeStopped: true, revocation: "not-applicable" },
      unconfirmed: { account: paused, runtimeStopped: false, revocation: "not-applicable" },
      run: (post) => post("/api/siwc/vps/manage", { ...change, action: "disable-plan", expectedGeneration: vpsAccount.generation }) },
    inspect: { service: "inspectStoppedVpsSiwcInstallation", result: { account: paused }, unconfirmed: {}, stopped: true,
      run: (post) => post("/api/siwc/vps/inspect-stopped", change) },
    update: { service: "updateVpsSiwcRuntime",
      result: { registrationId: vpsAccount.registrationId, account: vpsAccount, runtimeState: "running", keyChanged: false },
      unconfirmed: { registrationId: vpsAccount.registrationId, account: vpsAccount, runtimeState: "running", keyChanged: true },
      run: async (post) => {
        const { reviewId } = await (await post("/api/siwc/vps/runtime-update/review", { ...ownerTarget, registrationId: vpsAccount.registrationId })).json();
        return post("/api/siwc/vps/runtime-update/apply", { reviewId, confirmed: true });
      } },
  };
  for (const [name, { service, result, unconfirmed, stopped = false, run }] of Object.entries(steps)) {
    for (const [outcome, answer] of Object.entries({ confirmed: async () => result, unconfirmed: async () => unconfirmed,
      failed: async () => { throw new Error("The server refused this change."); } })) {
      await t.test(`${name}: ${outcome}`, async (subtest) => {
        const { remote, services } = createServices();
        services.getVpsSiwcInstallationStatus = async () => ({ registrationId: vpsAccount.registrationId,
          ...(stopped ? { state: "stopped" } : { state: "owned", account: vpsAccount }) });
        services.reviewVpsSiwcRuntimeUpdate = async () => updateReview;
        services[service] = answer;
        const wizard = await startWizardServer({ sessionToken, services });
        subtest.after(() => wizard.close());
        const { originHeader } = await prepareVpsNetwork(wizard.origin);
        const post = (path, body) => api(wizard.origin, path, { method: "POST", headers: originHeader, body: JSON.stringify(body) });
        assert.equal((await post("/api/siwc/vps/status", ownerTarget)).status, 200);
        const kept = outcome === "confirmed";
        assert.equal((await run(post)).ok, kept);
        assert.equal(remote.closed, !kept);
        // The next step reads the owner again. It needs a new connection only after a failure.
        assert.equal((await post("/api/siwc/vps/status", ownerTarget)).status, kept ? 200 : 400);
      });
    }
  }
});

const installedConnection = Object.freeze({ registrationId: vpsAccount.registrationId, clientId: "oaiapp_installed",
  issuer: "https://auth.openai.com", subject: "must-not-leak-subject", email: vpsAccount.email,
  hostId: vpsAccount.ownerHostId, generation: vpsAccount.generation });
const newSignIn = Object.freeze({ identity: { issuer: installedConnection.issuer, subject: installedConnection.subject },
  tokens: { access_token: "must-not-leak-access", refresh_token: "must-not-leak-refresh" } });

// A connected wizard with an installed account. Each start of a browser sign-in waits in `signIns`,
// and `finish` is the moment ChatGPT sends the owner back. Every response is checked for secrets.
async function startRefreshWizard(t, services = {}, options = {}) {
  const fixture = createServices();
  const signIns = [], reads = [], renewals = [];
  Object.assign(fixture.services, {
    async getVpsSiwcInstallationStatus() {
      return { state: "owned", registrationId: vpsAccount.registrationId, account: vpsAccount, runtimeUpdateAvailable: true };
    },
    async readVpsSiwcConnection(input) { reads.push(input); return installedConnection; },
    async renewVpsSiwcSignIn(input) {
      renewals.push(input);
      return { account: { ...vpsAccount, generation: "renewed_generation", refreshToken: "must-not-leak-refresh" } };
    },
    async startOAuthLogin(request) {
      const completion = Promise.withResolvers();
      completion.promise.catch(() => {});
      signIns.push({ request, finish: () => request.installed.save(newSignIn).then(completion.resolve, completion.reject) });
      return { launchMode: request.launchMode, completion: completion.promise, consumeBrowserAuthorization() {},
        async cancel() { completion.reject(new Error("ChatGPT sign-in was cancelled.")); } };
    },
    ...services,
  });
  const wizard = await startWizardServer({ sessionToken, services: fixture.services, ...options });
  t.after(() => wizard.close());
  const send = async (path, body) => {
    const response = await api(wizard.origin, path, body === undefined ? {}
      : { method: "POST", headers: { Origin: wizard.origin }, body: JSON.stringify(body) });
    const text = await response.text();
    assert.equal(text.includes("must-not-leak"), false, path);
    return { status: response.status, body: JSON.parse(text) };
  };
  await prepareVpsNetwork(wizard.origin);
  return { remote: fixture.remote, wizard, signIns, reads, renewals, send,
    refresh: (fields) => send("/api/siwc/vps/refresh",
      { ...ownerTarget, registrationId: vpsAccount.registrationId, launchMode: "system-browser", confirmed: true, ...fields }),
    async signInResult() {
      for (let tries = 0; ; tries++) {
        const { body } = await send("/api/oauth/status");
        if (body.status !== "pending" || tries === 400) return body;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    } };
}

test("a VPS sign-in refresh needs the exact confirmed request for a discovered target", async (t) => {
  const { wizard, reads, signIns, remote, refresh, send } = await startRefreshWizard(t);
  for (const fields of [{ confirmed: false }, { confirmed: "true" }, { confirmed: undefined }, { launchMode: "popup" }, { launchMode: undefined },
    { registrationId: "../auth" }, { registrationId: undefined }, { containerName: "other-n8n" }, { networkName: "other-network" },
    { expectedGeneration: vpsAccount.generation }]) {
    assert.equal((await refresh(fields)).status, 400, JSON.stringify(fields));
  }
  assert.equal((await api(wizard.origin, "/api/siwc/vps/refresh", { method: "POST", headers: { Origin: "https://evil.example" }, body: "{}" })).status, 403);
  assert.deepEqual([reads, signIns], [[], []]);
  assert.equal(remote.closed, false);
  await send("/api/disconnect", {});
  assert.equal((await refresh()).status, 400, "no server connection");
  assert.deepEqual([reads, signIns], [[], []]);
});

test("a VPS sign-in refresh shuts out every other server action and sign-in until it is cancelled", async (t) => {
  let others = 0;
  const other = async () => { others++; throw new Error("must not run during a refresh"); };
  const { remote, reads, signIns, renewals, refresh, send } = await startRefreshWizard(t, {
    manageVpsSiwcInstallation: other, reviewVpsSiwcRuntimeUpdate: other, selectRegistration: other, installSidecar: other,
  }, { vpsConnectionIdleMs: 200 });
  const started = await refresh({ launchMode: "same-browser" });
  assert.equal(started.status, 200);
  assert.deepEqual(Object.keys(started.body).sort(), ["attemptId", "launchMode"]);
  assert.deepEqual([signIns[0].request.launchMode, signIns[0].request.purpose, signIns[0].request.installed.connection],
    ["same-browser", "sign-in", installedConnection]);
  const account = { registrationId: vpsAccount.registrationId };
  for (const [path, body] of [
    ["/api/siwc/vps/refresh", { ...ownerTarget, ...account, launchMode: "system-browser", confirmed: true }],
    ["/api/siwc/vps/status", ownerTarget], ["/api/siwc/vps/inspect-stopped", { ...ownerTarget, ...account, confirmed: true }],
    ["/api/siwc/vps/manage", { ...ownerTarget, ...account, expectedGeneration: vpsAccount.generation, action: "sign-out", confirmed: true }],
    ["/api/siwc/vps/runtime-update/review", { ...ownerTarget, ...account }], ["/api/plan", ownerTarget],
    ["/api/discover", {}], ["/api/networks", { containerName: ownerTarget.containerName }], ["/api/disconnect", {}],
    ["/api/ssh/fingerprint", { host: exampleHost, port: 22 }],
    ["/api/oauth/login", { purpose: "sign-in" }], ["/api/siwc/select", account],
  ]) assert.equal((await send(path, body)).status, 409, path);
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(remote.closed, false, "the owner may take longer in ChatGPT than an idle connection lasts");

  const cancelled = await send("/api/oauth/cancel", { attemptId: started.body.attemptId });
  assert.deepEqual([cancelled.status, cancelled.body.status], [200, "cancelled"]);
  assert.equal((await send("/api/siwc/vps/status", ownerTarget)).status, 200);
  assert.equal((await refresh()).status, 200);
  assert.deepEqual([others, reads.length, signIns.length, renewals.length, remote.closed], [0, 2, 2, 0, false]);
});

test("of two refreshes that start together, the later one is refused and the open sign-in stays", async (t) => {
  for (const slow of ["this computer", "the server"]) await t.test(`${slow} answers late`, async (subtest) => {
    const entered = Promise.withResolvers(), ended = Promise.withResolvers();
    const late = async () => { entered.resolve(); await ended.promise; return installedConnection; };
    const prompt = async () => installedConnection;
    const local = slow === "this computer";
    const { signIns, send, refresh } = await startRefreshWizard(subtest, {
      readLocalN8nSiwcConnection: local ? late : prompt, readVpsSiwcConnection: local ? prompt : late,
    });
    const refreshLocal = () => send("/api/local/n8n/siwc/refresh",
      { registrationId: vpsAccount.registrationId, launchMode: "system-browser", confirmed: true });
    const waiting = local ? refreshLocal() : refresh();
    await entered.promise;
    const started = local ? await refresh() : await refreshLocal();
    assert.equal(started.status, 200);
    ended.resolve();
    assert.equal((await waiting).status, 409);
    assert.equal(signIns.length, 1);
    const { body } = await send("/api/oauth/status");
    assert.deepEqual([body.status, body.attemptId], ["pending", started.body.attemptId]);
  });
});

test("a finished VPS sign-in refresh keeps the server connection, and an update can follow after a new status check", async (t) => {
  let updates = 0;
  const { remote, signIns, renewals, refresh, send, signInResult } = await startRefreshWizard(t, {
    async reviewVpsSiwcRuntimeUpdate() { return updateReview; },
    async updateVpsSiwcRuntime() {
      updates++;
      return { registrationId: vpsAccount.registrationId, account: vpsAccount, runtimeState: "running", keyChanged: false };
    },
  });
  const review = () => send("/api/siwc/vps/runtime-update/review", { ...ownerTarget, registrationId: vpsAccount.registrationId });
  assert.equal((await send("/api/siwc/vps/status", ownerTarget)).status, 200);
  const earlier = (await review()).body.reviewId;
  await refresh();
  await signIns[0].finish();
  const result = await signInResult();
  assert.deepEqual([result.status, result.account.registrationId, result.account.generation],
    ["success", vpsAccount.registrationId, "renewed_generation"]);
  assert.equal(renewals.length, 1);
  const { remote: usedConnection, reviewedTarget, ...renewal } = renewals[0];
  assert.equal(usedConnection, remote);
  assert.deepEqual(renewal, { networkName: "proxy", connection: installedConnection, ...newSignIn, confirmed: true });
  assert.partialDeepStrictEqual(reviewedTarget, { ...ownerTarget, host: exampleHost, n8nContainerId: "a".repeat(64), networkId: "b".repeat(64) });
  assert.equal(remote.closed, false);

  // What was reviewed before the refresh no longer counts.
  assert.equal((await send("/api/siwc/vps/runtime-update/apply", { reviewId: earlier, confirmed: true })).status, 409);
  assert.equal((await review()).status, 409);
  assert.equal((await send("/api/siwc/vps/status", ownerTarget)).status, 200);
  const { reviewId } = (await review()).body;
  assert.equal((await send("/api/siwc/vps/runtime-update/apply", { reviewId, confirmed: true })).status, 200);
  assert.equal(updates, 1);
});

test("a failed VPS sign-in refresh tells why and closes the connection only when the server's outcome is unknown", async (t) => {
  for (const unknown of [false, true]) await t.test(unknown ? "outcome unknown" : "refused", async (subtest) => {
    let failure = Object.assign(new Error("The installed ChatGPT connection changed. Check it again."),
      { recovery: "review-again", remoteOutcomeUnknown: unknown });
    const { remote, signIns, refresh, send, signInResult } = await startRefreshWizard(subtest, {
      async renewVpsSiwcSignIn() { if (failure) throw failure; return { account: vpsAccount }; },
    });
    await refresh();
    await signIns[0].finish();
    const result = await signInResult();
    assert.partialDeepStrictEqual(result, { status: "error", recovery: "review-again",
      error: "The installed ChatGPT connection changed. Check it again." });
    assert.equal(result.remoteOutcomeUnknown === true, unknown);
    assert.equal(remote.closed, unknown);
    assert.equal((await send("/api/siwc/vps/status", ownerTarget)).status, unknown ? 400 : 200);
    if (unknown) return;

    // ChatGPT skips its consent page for a returning owner, so the next try must ask for it.
    failure = Object.assign(new Error("ChatGPT did not allow plan use."), { code: "access_denied", recovery: "enable-plan" });
    await refresh();
    await signIns[1].finish();
    assert.equal((await signInResult()).recovery, "enable-plan");
    failure = null;
    await refresh();
    await signIns[2].finish();
    assert.equal((await signInResult()).status, "success");
    await refresh();
    assert.deepEqual(signIns.map(({ request }) => request.purpose), ["sign-in", "sign-in", "enable-plan", "sign-in"]);
    assert.equal(remote.closed, false);
  });
});

test("a VPS sign-in refresh that cannot start leaves the server connection free for the next action", async (t) => {
  for (const service of ["reviewVpsSiwcTarget", "readVpsSiwcConnection", "startOAuthLogin"]) await t.test(service, async (subtest) => {
    const refused = async () => { throw new Error("This step was refused."); };
    const { remote, renewals, refresh, send } = await startRefreshWizard(subtest, { [service]: refused });
    const result = await refresh();
    assert.deepEqual([result.status, result.body.error], [400, "This step was refused."]);
    assert.equal((await send("/api/discover", {})).status, 200);
    assert.equal(remote.closed, false);
    assert.deepEqual(renewals, []);
  });
});

test("closing the wizard waits for a running VPS sign-in save and starts no new one", async (t) => {
  const entered = deferred(), saved = deferred();
  let saves = 0;
  const running = await startRefreshWizard(t, {
    async renewVpsSiwcSignIn() { saves++; entered.resolve(); await saved.promise; return { account: vpsAccount }; },
  });
  await running.refresh();
  void running.signIns[0].finish();
  await entered.promise;
  let closed = false;
  const closing = running.wizard.close().then(() => { closed = true; });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual([closed, running.remote.closed], [false, false]);
  saved.resolve();
  await closing;
  assert.equal(running.remote.closed, true);
  assert.equal(saves, 1);

  const waiting = await startRefreshWizard(t);
  await waiting.refresh();
  await waiting.wizard.close();
  await waiting.signIns[0].finish();
  assert.deepEqual(waiting.renewals, []);
});

test("the real sign-in names another ChatGPT account, hands over verified tokens and cannot be stopped once they are being saved", async (t) => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const keys = [{ ...await exportJWK(publicKey), kid: "test-key", alg: "RS256", use: "sig" }];
  const { issuer, clientId } = installedConnection;
  let authorization, subject = "must-not-leak-another-subject";
  const scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
  const provider = {
    async openAuthorization(value) {
      authorization = new URL(value).searchParams;
      const callback = new URL(authorization.get("redirect_uri"));
      callback.search = String(new URLSearchParams({ code: "one-use-code", state: authorization.get("state") }));
      void fetch(callback).then((response) => response.text());
      return true;
    },
    async fetchImpl(url) {
      if (url === `${issuer}/.well-known/openid-configuration`) return Response.json({ issuer, jwks_uri: `${issuer}/.well-known/jwks.json`,
        authorization_endpoint: `${issuer}/api/accounts/authorize`, token_endpoint: `${issuer}/api/accounts/oauth/token` });
      if (url === `${issuer}/.well-known/jwks.json`) return Response.json({ keys });
      return Response.json({ ...newSignIn.tokens, token_type: "Bearer", expires_in: 3600, scope,
        id_token: await new SignJWT({ nonce: authorization.get("nonce") }).setProtectedHeader({ alg: "RS256", kid: "test-key" })
          .setIssuer(issuer).setAudience(clientId).setSubject(subject).setIssuedAt().setExpirationTime("5m").sign(privateKey) });
    },
  };
  const renewals = [], entered = deferred(), saved = deferred();
  const { refresh, send, signInResult } = await startRefreshWizard(t, {
    startOAuthLogin: (request) => startOAuthLogin(request, provider),
    async renewVpsSiwcSignIn(input) {
      renewals.push(input);
      entered.resolve();
      await saved.promise;
      return { account: vpsAccount };
    },
  });
  assert.equal((await refresh()).status, 200);
  assert.partialDeepStrictEqual(await signInResult(), { status: "error", code: "siwc_account_mismatch" });
  assert.deepEqual(renewals, []);
  subject = installedConnection.subject;
  const { attemptId } = (await refresh()).body;
  assert.deepEqual([authorization.get("client_id"), authorization.get("ext_agent_host_id"), authorization.get("login_hint")],
    [clientId, installedConnection.hostId, installedConnection.email]);
  await entered.promise;
  const stopping = send("/api/oauth/cancel", { attemptId });
  await new Promise((resolve) => setTimeout(resolve, 25));
  saved.resolve();
  assert.deepEqual((await stopping).body, { status: "success", attemptId });
  assert.equal((await signInResult()).status, "success");
  assert.deepEqual([renewals.length, renewals[0].identity.subject, renewals[0].tokens.refresh_token],
    [1, installedConnection.subject, newSignIn.tokens.refresh_token]);
});

test("an account that moved to a server can be chosen and signed in here again; an unfinished transfer cannot", async (t) => {
  const { services } = createServices();
  const starts = [], selections = [];
  let account = { ...siwcAccount, ownership: "handoff-pending", session: "signed-out", planEnabled: false, planPermission: "not-granted" };
  services.listAuthRegistrations = async () => [account];
  services.selectRegistration = async ({ registrationId }) => { selections.push(registrationId); };
  services.startOAuthLogin = async (request) => {
    starts.push(request);
    return { launchMode: "system-browser", completion: Promise.resolve(siwcAccount), async cancel() {} };
  };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const post = async (path, body) => (await api(wizard.origin, path, {
    method: "POST", headers: { Origin: wizard.origin }, body: JSON.stringify(body) })).status;
  const { registrationId } = account;
  const signIn = () => post("/api/oauth/login", { purpose: "sign-in", registrationId });
  const choose = () => post("/api/siwc/select", { registrationId });
  assert.deepEqual([await signIn(), await choose()], [400, 400]);
  assert.deepEqual([starts, selections], [[], []]);

  account = { ...account, ownership: "transferred" };
  assert.equal(await choose(), 200);
  // It has no session here, so there is nothing to pause, confirm or sign out.
  for (const [path, body] of [["plan", { enabled: true }], ["ack", {}], ["logout", {}]]) {
    assert.equal(await post(`/api/siwc/${path}`, { registrationId, expectedGeneration: account.generation, ...body }), 400, path);
  }
  assert.equal(await signIn(), 200);
  assert.deepEqual(starts.map((request) => request.registrationId), [registrationId]);
  assert.equal((await (await api(wizard.origin, "/api/oauth/status")).json()).status, "success");
  assert.deepEqual(selections, [registrationId, registrationId]);
});

test("VPS sidecar runtime update is reviewed, confirmed, single-use and expiring; only a failure detaches", async (t) => {
  const { remote, services } = createServices();
  const account = { ...siwcAccount, ownerRuntimeId: "vps_n8n" };
  const target = { containerName: "n8n-n8n-1", networkName: "proxy" };
  const review = Object.freeze({ installId: "must_not_leak_install", registrationId: account.registrationId,
    stage: "complete", continuing: false, checkpointSha256: "c".repeat(64), containerId: "d".repeat(64),
    imageId: `sha256:${"e".repeat(64)}`, changedFiles: ["Dockerfile", "src/server.js"], rebuildRequired: true,
    operationLockIdentity: "must-not-leak" });
  let nextReview = { ...review, rebuildRequired: false, changedFiles: [] };
  let failNext = false;
  let nextStatus = {};
  const updates = [];
  services.getVpsSiwcInstallationStatus = async () => ({ state: "owned", registrationId: account.registrationId,
    account, runtimeUpdateAvailable: true, imageSourceSha256: "must-not-leak", ...nextStatus });
  services.reviewVpsSiwcRuntimeUpdate = async ({ reviewedTarget, registrationId }) => {
    assert.equal(reviewedTarget.n8nContainerId, "a".repeat(64));
    assert.equal(registrationId, account.registrationId);
    return nextReview;
  };
  services.updateVpsSiwcRuntime = async (input) => {
    updates.push(input);
    if (failNext) {
      throw Object.assign(new Error("compose up failed must-not-leak"), { recovery: "review-again",
        safeMessage: "The updated sidecar did not start. Review the update again.",
        runtimeState: "stopped", hostPublication: "none" });
    }
    return { registrationId: account.registrationId, imageId: `sha256:${"f".repeat(64)}`,
      containerId: "9".repeat(64), account, runtimeState: "running", keyChanged: false,
      clientCredential: "must-not-leak" };
  };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  let setup;
  const post = (path, body) => api(wizard.origin, path, { method: "POST", headers: setup.originHeader,
    body: JSON.stringify(body) });
  const leaks = (text) => text.includes("must-not-leak") || text.includes("must_not_leak");
  const checkStatus = async () => {
    const response = await post("/api/siwc/vps/status", target);
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.equal(JSON.parse(text).runtimeUpdateAvailable, true);
    assert.equal(leaks(text), false);
  };
  const reviewUpdate = async () => {
    const response = await post("/api/siwc/vps/runtime-update/review",
      { ...target, registrationId: account.registrationId });
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.equal(leaks(text), false);
    return JSON.parse(text);
  };

  setup = await prepareVpsNetwork(wizard.origin);
  assert.equal((await post("/api/siwc/vps/runtime-update/apply",
    { reviewId: "00000000-0000-4000-8000-000000000000", confirmed: true })).status, 409);
  for (nextStatus of [{ rebuilt: true }, { state: "stopped", account: undefined, rebuilt: true }, {}]) {
    assert.equal((await (await post("/api/siwc/vps/status", target)).json()).rebuilt, nextStatus.rebuilt);
  }
  await checkStatus();
  assert.deepEqual(await reviewUpdate(), { rebuildRequired: false });
  nextReview = review;
  const declined = await reviewUpdate();
  assert.deepEqual({ ...declined, reviewId: undefined }, { reviewId: undefined, stage: "complete",
    continuing: false, changedFiles: ["Dockerfile", "src/server.js"], rebuildRequired: true,
    imageId: `sha256:${"e".repeat(12)}`, containerId: "d".repeat(12) });
  assert.equal((await post("/api/siwc/vps/runtime-update/apply",
    { reviewId: declined.reviewId, confirmed: false })).status, 409);
  assert.equal(updates.length, 0);
  assert.equal(remote.closed, false);

  const approved = await reviewUpdate();
  const applied = await post("/api/siwc/vps/runtime-update/apply", { reviewId: approved.reviewId, confirmed: true });
  assert.equal(applied.status, 200);
  const appliedText = await applied.text();
  assert.equal(leaks(appliedText), false);
  const result = JSON.parse(appliedText);
  assert.equal(result.account.registrationId, account.registrationId);
  assert.equal(result.runtimeState, "running");
  assert.equal(result.keyChanged, false);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].review, review);
  assert.equal(updates[0].confirmed, true);
  assert.equal(updates[0].registrationId, account.registrationId);
  assert.equal(updates[0].reviewedTarget.networkId, "b".repeat(64));
  assert.equal(remote.closed, false);

  await checkStatus();
  assert.equal((await post("/api/siwc/vps/runtime-update/apply",
    { reviewId: approved.reviewId, confirmed: true })).status, 409);
  assert.equal(updates.length, 1);

  const failing = await reviewUpdate();
  failNext = true;
  const failed = await post("/api/siwc/vps/runtime-update/apply", { reviewId: failing.reviewId, confirmed: true });
  assert.equal(failed.ok, false);
  const failedText = await failed.text();
  assert.equal(leaks(failedText), false);
  assert.equal(JSON.parse(failedText).recovery, "review-again");
  assert.equal(updates.length, 2);
  assert.equal(remote.closed, true);

  setup = await prepareVpsNetwork(wizard.origin);
  await checkStatus();
  const expiring = await reviewUpdate();
  const later = Date.now() + 6 * 60_000;
  t.mock.method(Date, "now", () => later);
  await checkStatus();
  assert.equal((await post("/api/siwc/vps/runtime-update/apply",
    { reviewId: expiring.reviewId, confirmed: true })).status, 409);
  assert.equal(updates.length, 2);
});

test("a sidecar whose container was removed is confirmed only when it runs, or stays stopped because it is signed out or paused", async (t) => {
  const { services } = createServices();
  const target = { containerName: "n8n-n8n-1", networkName: "proxy" };
  const { registrationId } = siwcAccount;
  const staging = { installId: "fixture_install_1", registrationId, stage: "missing" };
  let result;
  services.getVpsSiwcInstallationStatus = async () => ({ state: "updating", staging });
  services.reviewVpsSiwcRuntimeUpdate = async () => ({ registrationId, stage: "complete", continuing: false, missing: true,
    containerId: "d".repeat(64), imageId: `sha256:${"e".repeat(64)}`, changedFiles: [], rebuildRequired: true });
  services.updateVpsSiwcRuntime = async () => result;
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  // Plan use also turns off when the sign-in ended or ChatGPT withdrew its permission, and that sidecar was running.
  for (const [runtimeState, session, planEnabled, status, planPermission = "granted"] of [
    ["running", "connected", true, 200], ["stopped", "connected", true, 502],
    ["stopped", "connected", false, 200], ["running", "connected", false, 502], ["running", "connected", false, 200, "not-granted"],
    ["stopped", "signed-out", false, 200], ["running", "signed-out", false, 502],
    ["running", "reauthorize", false, 200], ["stopped", "reauthorize", false, 502]]) {
    const { originHeader } = await prepareVpsNetwork(wizard.origin);
    const post = async (path, body) => {
      const response = await api(wizard.origin, path, { method: "POST", headers: originHeader, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    const { body: installed } = await post("/api/siwc/vps/status", target);
    assert.deepEqual([installed.state, installed.staging], ["updating", staging]);
    const { body: review } = await post("/api/siwc/vps/runtime-update/review", { ...target, registrationId });
    result = { registrationId, runtimeState, keyChanged: false,
      account: { ...siwcAccount, ownerRuntimeId: "vps_n8n", session, planEnabled, planPermission } };
    const applied = await post("/api/siwc/vps/runtime-update/apply", { reviewId: review.reviewId, confirmed: true });
    assert.deepEqual([applied.status, applied.body.runtimeState], [status, status === 200 ? runtimeState : undefined],
      `${runtimeState}, ${session}, plan use ${planEnabled ? "on" : "off"}, ${planPermission}`);
    const { host } = await (await api(wizard.origin, "/api/ssh/connection")).json();
    assert.equal(host, status === 200 ? exampleHost : undefined, "an unconfirmed result ends the server connection");
  }
});

test("VPS resume keeps reviewed checkpoint and transferred source binding and delivers finalization key once", async (t) => {
  const { services } = createServices();
  const account = { ...siwcAccount, ownership: "transferred", session: "signed-out", planEnabled: false };
  const resume = { installId: "fixture_install_1", registrationId: account.registrationId,
    stage: "transferred", deploymentMode: "installed", checkpointSha256: "a".repeat(64), operationLockIdentity: "22:33" };
  let calls = 0;
  services.listAuthRegistrations = async () => [account];
  services.reviewVpsSiwcResume = async () => resume;
  services.installSidecar = async ({ resume: binding, authBinding }) => {
    assert.equal(binding, resume);
    assert.equal(authBinding.generation, account.generation);
    calls++;
    return siwcInstallResult({ readiness: "unverified", deploymentMode: "partial",
      finalizationFailure: { error: "Final journal write failed.", recovery: "resolve-handoff" } });
  };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);
  const response = await api(wizard.origin, "/api/siwc/vps/recovery/review", {
    method: "POST", headers: setup.originHeader, body: JSON.stringify({
      containerName: "n8n-n8n-1", networkName: "proxy", registrationId: account.registrationId, action: "resume",
    }) });
  assert.equal(response.status, 200);
  const plan = await response.json();
  assert.equal(plan.staging.installId, resume.installId);
  assert.equal(plan.resumeRequired, true);
  setup.sidecarPlanId = plan.planId;
  assert.equal(calls, 0);
  const install = await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup) });
  assert.equal(install.status, 200);
  const result = await install.json();
  assert.equal(result.clientCredential, "k".repeat(43));
  assert.equal(result.finalizationFailure.recovery, "resolve-handoff");
  await prepareVpsNetwork(wizard.origin);
  assert.equal((await api(wizard.origin, "/api/install", { method: "POST",
    headers: setup.originHeader, body: createVpsInstallBody(setup) })).status, 400);
  assert.equal(calls, 1);
});

test("reviewed VPS migration and replacement resumes deliver their one-time key once", async (t) => {
  for (const deploymentMode of ["migrated", "replaced"]) {
    await t.test(deploymentMode, async (subtest) => {
      const { services } = createServices();
      const account = { ...siwcAccount, ownership: "transferred", session: "signed-out", planEnabled: false };
      const resume = { installId: "fixture_install_1", registrationId: account.registrationId,
        stage: "transferred", deploymentMode, checkpointSha256: "a".repeat(64) };
      let installs = 0;
      services.listAuthRegistrations = async () => [account];
      services.reviewVpsSiwcResume = async () => resume;
      services.installSidecar = async (input) => {
        installs++;
        assert.equal(input.resume, resume);
        return siwcInstallResult({ deploymentMode,
          ...(deploymentMode === "migrated"
            ? { migratedLegacy: true, legacyRetained: true }
            : { replacedAccount: true, oldHistoryRetained: true }) });
      };
      const wizard = await startWizardServer({ sessionToken, services });
      subtest.after(() => wizard.close());
      const setup = await prepareVpsNetwork(wizard.origin);
      const reviewed = await api(wizard.origin, "/api/siwc/vps/recovery/review", {
        method: "POST", headers: setup.originHeader, body: JSON.stringify({
          containerName: "n8n-n8n-1", networkName: "proxy",
          registrationId: account.registrationId, action: "resume",
        }) });
      assert.equal(reviewed.status, 200);
      setup.sidecarPlanId = (await reviewed.json()).planId;
      const installed = await api(wizard.origin, "/api/install", {
        method: "POST", headers: setup.originHeader, body: createVpsInstallBody(setup) });
      assert.equal(installed.status, 200);
      const result = await installed.json();
      assert.equal(result.deploymentMode, deploymentMode);
      assert.equal(result.clientCredential, "k".repeat(43));
      assert.equal(result.credentialShownOnce, true);
      await prepareVpsNetwork(wizard.origin);
      const replay = await api(wizard.origin, "/api/install", {
        method: "POST", headers: setup.originHeader, body: createVpsInstallBody(setup) });
      assert.equal(replay.status, 400);
      assert.equal((await replay.json()).clientCredential, undefined);
      assert.equal(installs, 1);
    });
  }
});

test("VPS resume mode cannot substitute unreviewed migration or replacement metadata", async (t) => {
  for (const scenario of [
    { reviewed: "installed", returned: "migrated", metadata: { migratedLegacy: true, legacyRetained: true } },
    { reviewed: "installed", returned: "replaced", metadata: { replacedAccount: true } },
    { reviewed: "migrated", returned: "migrated", metadata: { migratedLegacy: true, legacyRetained: false } },
    { reviewed: "replaced", returned: "replaced", metadata: { replacedAccount: false } },
  ]) {
    await t.test(`${scenario.reviewed}/${scenario.returned}/${JSON.stringify(scenario.metadata)}`, async (subtest) => {
      const { services } = createServices();
      const account = { ...siwcAccount, ownership: "transferred", session: "signed-out", planEnabled: false };
      services.listAuthRegistrations = async () => [account];
      services.reviewVpsSiwcResume = async () => ({
        installId: "fixture_install_1", registrationId: account.registrationId,
        stage: "transferred", deploymentMode: scenario.reviewed, checkpointSha256: "a".repeat(64),
      });
      services.installSidecar = async () => siwcInstallResult({
        deploymentMode: scenario.returned, ...scenario.metadata,
      });
      const wizard = await startWizardServer({ sessionToken, services });
      subtest.after(() => wizard.close());
      const setup = await prepareVpsNetwork(wizard.origin);
      const reviewed = await api(wizard.origin, "/api/siwc/vps/recovery/review", {
        method: "POST", headers: setup.originHeader, body: JSON.stringify({
          containerName: "n8n-n8n-1", networkName: "proxy",
          registrationId: account.registrationId, action: "resume",
        }) });
      assert.equal(reviewed.status, 200);
      setup.sidecarPlanId = (await reviewed.json()).planId;
      const result = await api(wizard.origin, "/api/install", {
        method: "POST", headers: setup.originHeader, body: createVpsInstallBody(setup) });
      assert.equal(result.status, 502);
      assert.equal((await result.json()).clientCredential, undefined);
    });
  }
});

test("read-only discovery failures retain the verified connection for retry without another SSH authentication", async (t) => {
  for (const phase of ["discover", "networks"]) {
    await t.test(phase, async (subtest) => {
      const { services } = createServices();
      let connects = 0;
      let discovers = 0;
      let networks = 0;
      services.connectVerified = async (request) => { connects++; return verifiedSshFixture(request); };
      services.discoverN8n = async () => {
        discovers++;
        if (phase === "discover" && discovers === 1) throw new Error("Read-only discovery failed.");
        return { containers: [{ id: "a".repeat(64), name: "fixture-n8n", image: "n8nio/n8n", state: "running" }] };
      };
      services.discoverNetworks = async () => {
        networks++;
        if (phase === "networks" && networks === 1) throw new Error("Read-only network discovery failed.");
        return { networks: ["fixture-network"] };
      };
      const wizard = await startWizardServer({ sessionToken, services });
      subtest.after(() => wizard.close());
      const headers = { Origin: wizard.origin };
      const fingerprint = await (await api(wizard.origin, "/api/ssh/fingerprint", {
        method: "POST", headers, body: JSON.stringify({ host: exampleHost, port: 22 }),
      })).json();
      assert.equal((await api(wizard.origin, "/api/ssh/connect", { method: "POST", headers,
        body: JSON.stringify({ host: exampleHost, port: 22, username: "root", useAgent: false,
          privilege: "root", password: fixturePassword, expectedFingerprint: fingerprint.fingerprint }),
      })).status, 200);
      const identity = await (await api(wizard.origin, "/api/ssh/connection")).json();
      const first = await api(wizard.origin, "/api/discover", { method: "POST", headers, body: "{}" });
      if (phase === "discover") assert.equal(first.status, 400);
      else {
        assert.equal(first.status, 200);
        assert.equal((await api(wizard.origin, "/api/networks", { method: "POST", headers,
          body: JSON.stringify({ containerName: "fixture-n8n" }),
        })).status, 400);
      }
      assert.deepEqual(await (await api(wizard.origin, "/api/ssh/connection")).json(), identity);
      assert.equal((await api(wizard.origin, "/api/discover", { method: "POST", headers, body: "{}" })).status, 200);
      assert.equal((await api(wizard.origin, "/api/networks", { method: "POST", headers,
        body: JSON.stringify({ containerName: "fixture-n8n" }),
      })).status, 200);
      assert.equal(connects, 1);
    });
  }
});

test("a changed host cannot authenticate with a consumed scan and must obtain a new identity check", async (t) => {
  const { services } = createServices();
  let connects = 0;
  services.connectVerified = async (request) => { connects++; return verifiedSshFixture(request); };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const headers = { Origin: wizard.origin };
  const original = await (await api(wizard.origin, "/api/ssh/fingerprint", { method: "POST", headers,
    body: JSON.stringify({ host: exampleHost, port: 22 }),
  })).json();
  const request = { host: exampleHost, port: 22, username: "root", useAgent: false, privilege: "root",
    password: fixturePassword, expectedFingerprint: original.fingerprint };
  assert.equal((await api(wizard.origin, "/api/ssh/connect", {
    method: "POST", headers, body: JSON.stringify(request),
  })).status, 200);
  request.host = "replacement.example";
  const rejected = await api(wizard.origin, "/api/ssh/connect", {
    method: "POST", headers, body: JSON.stringify(request),
  });
  assert.equal(rejected.status, 400);
  const failure = await rejected.json();
  assert.equal(failure.code, "ssh_identity_review_required");
  assert.equal(failure.recovery, "review-again");
  assert.equal(connects, 1);
  assert.equal((await (await api(wizard.origin, "/api/ssh/connection")).json()).host, exampleHost);
  const fresh = await (await api(wizard.origin, "/api/ssh/fingerprint", { method: "POST", headers,
    body: JSON.stringify({ host: request.host, port: 22 }),
  })).json();
  request.expectedFingerprint = fresh.fingerprint;
  assert.equal((await api(wizard.origin, "/api/ssh/connect", {
    method: "POST", headers, body: JSON.stringify(request),
  })).status, 200);
  assert.equal(connects, 2);
  assert.equal((await (await api(wizard.origin, "/api/ssh/connection")).json()).host, request.host);
});

const imagesContainerId = "c".repeat(64);
const imagesTarget = Object.freeze({ containerName: "n8n-n8n-1", networkName: "proxy" });
const imagesPending = Object.freeze({ userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/codex/device",
  attemptId: "d7151425-002a-47e6-a20d-7603836faa96",
  expiresAt: "2026-10-06T12:15:00.000Z", deviceAuthId: "must-not-leak-device" });
const imagesAccount = Object.freeze({ email: "images@example.test", planType: "plus", accountIdSuffix: "abc123",
  accountId: "must-not-leak-account", accessToken: "must-not-leak-access" });
const imagesSecrets = Object.freeze({ accessToken: "must-not-leak-access", refreshToken: "must-not-leak-refresh",
  containerId: imagesContainerId });
const modelsView = Object.freeze({ state: "available", checksEnabled: false, clientVersion: "0.160.1",
  catalogCheckedAt: "2026-10-06T12:00:00.000Z", models: [
    { id: "gpt-6-sol", display_name: "GPT-6 Sol", state: "verified", listed: true, checkedAt: "2026-10-06T11:58:00.000Z" },
    { id: "gpt-6.1-sol", display_name: "GPT-6.1 Sol", state: "failed", listed: false, checkedAt: "2026-10-06T11:59:00.000Z" },
    { id: "gpt-6-luna", display_name: "GPT-6 Luna", state: "unchecked", listed: true },
  ] });
const modelsCatalogDown = Object.freeze({ state: "available", checksEnabled: true, clientVersion: "0.160.1",
  catalogCheckedAt: null, catalogError: "catalog_unavailable", models: [] });
const modelsRun = Object.freeze({ checked: 3, verified: 1, failed: 1, stoppedReason: "usage_limit" });
const modelsResult = (overrides = {}) => ({ ...imagesSecrets, ...modelsView,
  models: modelsView.models.map((model) => ({ ...model, accessToken: "must-not-leak-model" })), ...overrides });

async function startOwnerAddonWizard(t, services) {
  const fixture = createServices();
  const account = { ...siwcAccount, ownerRuntimeId: "vps_n8n" };
  fixture.services.getVpsSiwcInstallationStatus = async () => ({ state: "owned", registrationId: account.registrationId,
    account, runtimeUpdateAvailable: false });
  Object.assign(fixture.services, services);
  const wizard = await startWizardServer({ sessionToken, services: fixture.services });
  t.after(() => wizard.close());
  let setup;
  const post = (path, body) => api(wizard.origin, path, { method: "POST", headers: setup.originHeader,
    body: typeof body === "string" ? body : JSON.stringify(body) });
  const connect = async () => { setup = await prepareVpsNetwork(wizard.origin); };
  const reviewOwner = async () => {
    assert.equal((await post("/api/siwc/vps/status", imagesTarget)).status, 200);
  };
  const checkImages = () => post("/api/siwc/vps/images/status",
    { ...imagesTarget, registrationId: siwcAccount.registrationId });
  const checkModels = () => post("/api/siwc/vps/models/status",
    { ...imagesTarget, registrationId: siwcAccount.registrationId });
  await connect();
  return { remote: fixture.remote, wizard, post, connect, reviewOwner, checkImages, checkModels };
}

test("VPS image status needs the reviewed owner and returns only validated add-on fields", async (t) => {
  const calls = [];
  let next;
  const images = await startOwnerAddonWizard(t, {
    async getVpsCodexImagesStatus(input) { calls.push(input); return next; },
    async changeVpsCodexImages() { throw new Error("must not change"); },
  });
  assert.equal((await images.checkImages()).status, 409);
  assert.equal(calls.length, 0);

  await images.reviewOwner();
  next = { ...imagesSecrets, state: "signed-in", account: imagesAccount, pending: imagesPending };
  const signedIn = await images.checkImages();
  assert.equal(signedIn.status, 200);
  const signedInText = await signedIn.text();
  assert.equal(signedInText.includes("must-not-leak"), false);
  const { targetId, ...signedInView } = JSON.parse(signedInText);
  assert.ok(targetId);
  assert.deepEqual(signedInView, { state: "signed-in", account: { email: "images@example.test", planType: "plus" } });
  assert.equal(calls[0].registrationId, siwcAccount.registrationId);
  assert.equal(calls[0].networkName, "proxy");
  assert.equal(calls[0].reviewedTarget.n8nContainerId, "a".repeat(64));

  next = { ...imagesSecrets, state: "pending", pending: imagesPending };
  const pending = await images.checkImages();
  assert.equal(pending.status, 200);
  const pendingText = await pending.text();
  assert.equal(pendingText.includes("must-not-leak"), false);
  const { targetId: pendingId, ...pendingView } = JSON.parse(pendingText);
  assert.notEqual(pendingId, targetId);
  assert.deepEqual(pendingView, { state: "pending", pending: { userCode: "ABCD-1234",
    attemptId: imagesPending.attemptId, polling: false,
    verificationUrl: "https://auth.openai.com/codex/device", expiresAt: "2026-10-06T12:15:00.000Z" } });

  for (const invalid of [
    { state: "pending", pending: { ...imagesPending, userCode: "abcd-1234" } },
    { state: "pending", pending: { ...imagesPending, verificationUrl: "https://auth.openai.com/codex/device?next=https://example.test" } },
    { state: "pending", pending: { ...imagesPending, verificationUrl: "http://auth.openai.com/codex/device" } },
    { state: "pending", pending: { ...imagesPending, attemptId: "must-not-leak-device" } },
    { state: "signed-in", account: { ...imagesAccount, email: "must-not-leak-account" } },
    { state: "on" },
  ]) {
    next = { ...imagesSecrets, ...invalid };
    const response = await images.checkImages();
    assert.equal(response.status, 502, JSON.stringify(invalid));
    assert.equal((await response.text()).includes("must-not-leak"), false);
  }
  // A rejected status leaves no target an image action could use.
  assert.equal((await images.post("/api/siwc/vps/images/action", { action: "login-start", confirmed: true, targetId: pendingId })).status, 409);
});

test("VPS image approvals from another tab never follow the latest reviewed registration", async t => {
  const mutations = [];
  const images = await startOwnerAddonWizard(t, {
    async getVpsCodexImagesStatus() { return { ...imagesSecrets, state: "off" }; },
    async changeVpsCodexImages(input) { mutations.push(input); return { ...imagesSecrets, state: "off" }; },
  });
  await images.reviewOwner();
  const first = await (await images.checkImages()).json();
  const other = await (await images.post("/api/siwc/vps/images/status", { ...imagesTarget, registrationId: "another_registration" })).json();
  for (const action of ["login-start", "sign-out"]) {
    const stale = await images.post("/api/siwc/vps/images/action", { action, confirmed: true, targetId: first.targetId });
    assert.equal(stale.status, 409);
  }
  assert.equal(mutations.length, 0);
  assert.notEqual(first.targetId, other.targetId);
  assert.equal((await images.post("/api/siwc/vps/images/action",
    { action: "login-start", confirmed: true, targetId: other.targetId })).status, 200);
  assert.equal(mutations[0].registrationId, "another_registration");
});

test("VPS image cancellation refuses false consent, stale tabs and a status-only poll", async t => {
  let changes = 0;
  const images = await startOwnerAddonWizard(t, {
    async getVpsCodexImagesStatus() { return { ...imagesSecrets, state: "pending", pending: imagesPending }; },
    async changeVpsCodexImages(input) {
      changes++;
      assert.equal(input.attemptId, imagesPending.attemptId);
      return { ...imagesSecrets, state: "off" };
    },
  });
  await images.reviewOwner();
  const { targetId } = await (await images.checkImages()).json();
  const cancel = (confirmed, attemptId) => images.post("/api/siwc/vps/images/action", { action: "login-cancel", confirmed, attemptId, targetId });
  assert.equal((await images.post("/api/siwc/vps/images/action", { action: "sign-out", confirmed: true, targetId })).status, 409);
  assert.equal((await cancel(false)).status, 400);
  assert.equal((await cancel(false, imagesPending.attemptId)).status, 400);
  assert.equal((await cancel(true, "2a0f1499-c9c0-45ca-bfd3-80f9683bd229")).status, 409);
  assert.equal((await images.post("/api/siwc/vps/images/login-status", { targetId, attemptId: imagesPending.attemptId })).status, 409);
  assert.equal(changes, 0);
  assert.equal((await cancel(true, imagesPending.attemptId)).status, 200);
  assert.equal(changes, 1);
});

test("VPS image actions need confirmation and a live target; a finished sign-in poll detaches SSH", async (t) => {
  const changes = [];
  const polls = [{ state: "pending", pending: imagesPending }, { state: "signed-in", account: imagesAccount }];
  const images = await startOwnerAddonWizard(t, {
    async getVpsCodexImagesStatus() { return { ...imagesSecrets, state: "off" }; },
    async changeVpsCodexImages(input) {
      changes.push(input);
      const result = input.action === "login-start" ? { state: "pending", pending: imagesPending }
        : input.action === "login-poll" ? polls.shift() : { state: "off" };
      return { ...imagesSecrets, ...result };
    },
  });
  let targetId = "unreviewed";
  const act = (body) => images.post("/api/siwc/vps/images/action", { targetId, ...body });
  const poll = () => images.post("/api/siwc/vps/images/login-status", { targetId, attemptId: imagesPending.attemptId });

  assert.equal((await act({ action: "login-start", confirmed: true })).status, 409);
  await images.reviewOwner();
  targetId = (await (await images.checkImages()).json()).targetId;
  for (const body of [{ action: "login-start", confirmed: false }, { action: "login-start" },
    { action: "login-poll", confirmed: true }, { action: "sign-out", confirmed: "true" }]) {
    assert.equal((await act(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await poll()).status, 409);
  assert.equal(changes.length, 0);

  const started = await act({ action: "login-start", confirmed: true });
  assert.equal(started.status, 200);
  assert.equal((await started.json()).pending.userCode, "ABCD-1234");
  assert.deepEqual({ ...changes[0], remote: undefined, reviewedTarget: undefined }, {
    remote: undefined, reviewedTarget: undefined, networkName: "proxy", registrationId: siwcAccount.registrationId,
    action: "login-start", expectedContainerId: imagesContainerId, confirmed: true });
  assert.equal(changes[0].reviewedTarget.n8nContainerId, "a".repeat(64));
  assert.equal(images.remote.closed, false);

  const stillPending = await poll();
  assert.equal(stillPending.status, 200);
  assert.equal((await stillPending.json()).state, "pending");
  assert.equal(changes[1].action, "login-poll");
  assert.equal(changes[1].expectedContainerId, imagesContainerId);
  assert.equal(images.remote.closed, false);

  const finished = await poll();
  assert.equal(finished.status, 200);
  const finishedText = await finished.text();
  assert.equal(finishedText.includes("must-not-leak"), false);
  assert.equal(JSON.parse(finishedText).state, "signed-in");
  assert.equal(images.remote.closed, true);
  assert.equal((await poll()).ok, false);
  assert.equal(changes.length, 3);

  images.remote.closed = false;
  await images.connect();
  await images.reviewOwner();
  targetId = (await (await images.checkImages()).json()).targetId;
  const cancel = () => act({ action: "login-cancel", confirmed: true, attemptId: imagesPending.attemptId });
  assert.equal((await cancel()).status, 409);
  assert.equal((await act({ action: "login-start", confirmed: true })).status, 200);
  assert.deepEqual(await (await cancel()).json(), { state: "off" });
  assert.equal(changes[4].action, "login-cancel");
  assert.equal(images.remote.closed, true);
  assert.equal((await cancel()).ok, false);
  assert.equal(changes.length, 5);
});

test("VPS retry credential deletion needs explicit consent and the reviewed retry record", async t => {
  const revocationId = "ca210570-4f3e-43bf-af43-3416957636b7";
  const changes = [];
  const images = await startOwnerAddonWizard(t, {
    async getVpsCodexImagesStatus() {
      return { ...imagesSecrets, state: "reauthorize", revocation: "unconfirmed", revocationId, account: imagesAccount };
    },
    async changeVpsCodexImages(input) {
      changes.push(input);
      return { ...imagesSecrets, state: "off", revocation: "unconfirmed" };
    },
  });
  await images.reviewOwner();
  const view = await (await images.checkImages()).json();
  assert.deepEqual(view, { state: "reauthorize", revocation: "unconfirmed", revocationId, targetId: view.targetId });
  const forget = (confirmed, id) => images.post("/api/siwc/vps/images/action",
    { action: "forget-revocation", confirmed, revocationId: id, targetId: view.targetId });
  assert.equal((await forget(false, revocationId)).status, 400);
  assert.equal((await forget(true, imagesPending.attemptId)).status, 409);
  assert.equal(changes.length, 0);
  const result = await forget(true, revocationId);
  assert.deepEqual(await result.json(), { state: "off", revocation: "unconfirmed" });
  assert.equal(changes[0].revocationId, revocationId);
  assert.equal(images.remote.closed, true);
});

test("VPS image sign-out is confirmed, always detaches SSH and needs a target from this connection", async (t) => {
  const changes = [];
  let failSignOut = false;
  const images = await startOwnerAddonWizard(t, {
    async getVpsCodexImagesStatus() { return { ...imagesSecrets, state: "signed-in", account: imagesAccount }; },
    async changeVpsCodexImages(input) {
      changes.push(input);
      if (failSignOut) throw new Error("The Codex image sign-in step failed.");
      return { ...imagesSecrets, state: "off", revocation: "unconfirmed" };
    },
  });
  let targetId;
  const signOut = (confirmed) => images.post("/api/siwc/vps/images/action", { action: "sign-out", confirmed, targetId });

  await images.reviewOwner();
  targetId = (await (await images.checkImages()).json()).targetId;
  assert.equal((await images.post("/api/siwc/vps/images/login-status", { targetId, attemptId: imagesPending.attemptId })).status, 409);
  assert.equal((await signOut(false)).status, 400);
  assert.equal((await images.post("/api/disconnect", {})).status, 200);
  images.remote.closed = false;
  await images.connect();
  assert.equal((await signOut(true)).status, 409);
  assert.equal(changes.length, 0);

  await images.reviewOwner();
  targetId = (await (await images.checkImages()).json()).targetId;
  const signedOut = await signOut(true);
  assert.equal(signedOut.status, 200);
  const text = await signedOut.text();
  assert.equal(text.includes("must-not-leak"), false);
  assert.deepEqual(JSON.parse(text), { state: "off", revocation: "unconfirmed" });
  assert.equal(changes[0].confirmed, true);
  assert.equal(images.remote.closed, true);

  images.remote.closed = false;
  await images.connect();
  await images.reviewOwner();
  targetId = (await (await images.checkImages()).json()).targetId;
  failSignOut = true;
  assert.equal((await signOut(true)).ok, false);
  assert.equal(changes.length, 2);
  assert.equal(images.remote.closed, true);
});

test("VPS model status needs the reviewed owner and returns only the validated catalog view", async (t) => {
  const calls = [];
  let next = modelsResult();
  const models = await startOwnerAddonWizard(t, {
    async getVpsModelDiscovery(input) { calls.push(input); return next; },
    async changeVpsModelChecks() { throw new Error("must not change"); },
  });
  const turnOn = () => models.post("/api/siwc/vps/models/checks", { enabled: true, confirmed: true });
  assert.equal((await models.checkModels()).status, 409);
  assert.equal(calls.length, 0);

  await models.reviewOwner();
  const listed = await models.checkModels();
  assert.equal(listed.status, 200);
  const listedText = await listed.text();
  assert.equal(listedText.includes("must-not-leak"), false);
  assert.deepEqual(JSON.parse(listedText), modelsView);
  assert.equal(calls[0].registrationId, siwcAccount.registrationId);
  assert.equal(calls[0].networkName, "proxy");
  assert.equal(calls[0].reviewedTarget.n8nContainerId, "a".repeat(64));

  next = { ...imagesSecrets, state: "unavailable" };
  const older = await models.checkModels();
  assert.equal(older.status, 200);
  assert.deepEqual(await older.json(), { state: "unavailable" });
  // An older sidecar cannot change model checks, so its status leaves no target.
  assert.equal((await turnOn()).status, 409);
});

test("VPS model status rejects anything outside the validated catalog view and drops its target", async (t) => {
  const model = modelsView.models[0];
  // Status checks share a 10-per-15-minute limit, so each group of cases gets its own wizard.
  for (const group of [[
    { state: "on" },
    { checksEnabled: "false" },
    { clientVersion: "0.161.0-alpha.1" },
    { catalogCheckedAt: "yesterday" },
    { catalogCheckedAt: undefined },
    { catalogError: "must-not-leak" },
    { lastRun: { ...modelsRun, checked: 65 } },
    { lastRun: { ...modelsRun, verified: "1" } },
    { lastRun: { ...modelsRun, stoppedReason: "must-not-leak" } },
  ], [
    { models: Array.from({ length: 65 }, (_, index) => ({ ...model, id: `model-${index}` })) },
    { models: [{ ...model, listed: "true" }] },
    { models: [{ ...model, id: "../must-not-leak" }] },
    { models: [{ ...model, display_name: "x".repeat(257) }] },
    { models: [{ ...model, state: "ready" }] },
    { models: [{ ...model, checkedAt: "must-not-leak" }] },
  ]]) {
    const busyRun = { ...modelsRun, stoppedReason: "lease_unavailable" };
    let next = modelsResult({ lastRun: busyRun });
    const models = await startOwnerAddonWizard(t, { async getVpsModelDiscovery() { return next; } });
    await models.reviewOwner();
    const accepted = await models.checkModels();
    assert.equal(accepted.status, 200);
    assert.deepEqual((await accepted.json()).lastRun, busyRun);
    for (const invalid of group) {
      next = modelsResult(invalid);
      const response = await models.checkModels();
      assert.equal(response.status, 502, JSON.stringify(invalid).slice(0, 80));
      assert.equal((await response.text()).includes("must-not-leak"), false);
    }
    assert.equal((await models.post("/api/siwc/vps/models/checks", { enabled: true, confirmed: true })).status, 409);
  }
});

test("a VPS catalog failure still returns a status whose stored target can turn model checks off", async (t) => {
  const changes = [];
  const noCatalog = { state: "available", checksEnabled: false, clientVersion: "0.160.1", catalogCheckedAt: null, models: [] };
  const models = await startOwnerAddonWizard(t, {
    async getVpsModelDiscovery() { return { ...imagesSecrets, ...modelsCatalogDown }; },
    async changeVpsModelChecks(input) { changes.push(input); return { ...imagesSecrets, ...noCatalog }; },
  });
  await models.reviewOwner();
  const status = await models.checkModels();
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), modelsCatalogDown);
  const off = await models.post("/api/siwc/vps/models/checks", { enabled: false, confirmed: true });
  assert.equal(off.status, 200);
  assert.deepEqual(await off.json(), noCatalog);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].enabled, false);
});

test("VPS model checks need confirmation, a live stored target and a confirmed result", async (t) => {
  const changes = [];
  let applied = true;
  const models = await startOwnerAddonWizard(t, {
    async getVpsCodexImagesStatus() { return { ...imagesSecrets, state: "off" }; },
    async getVpsModelDiscovery() { return modelsResult(); },
    async changeVpsModelChecks(input) {
      changes.push(input);
      return modelsResult({ checksEnabled: applied ? input.enabled : !input.enabled,
        ...(input.enabled ? { lastRun: { ...modelsRun, message: "must-not-leak-run" } } : {}) });
    },
  });
  const change = (body) => models.post("/api/siwc/vps/models/checks", body);

  assert.equal((await change({ enabled: true, confirmed: true })).status, 409);
  await models.reviewOwner();
  assert.equal((await models.checkImages()).status, 200);
  assert.equal((await models.checkModels()).status, 200);
  for (const body of [{ enabled: true, confirmed: false }, { enabled: true }, { enabled: "true", confirmed: true },
    { enabled: true, confirmed: "true" }]) {
    assert.equal((await change(body)).status, 400, JSON.stringify(body));
  }
  assert.equal(changes.length, 0);

  const on = await change({ enabled: true, confirmed: true });
  assert.equal(on.status, 200);
  const onText = await on.text();
  assert.equal(onText.includes("must-not-leak"), false);
  assert.deepEqual(JSON.parse(onText), { ...modelsView, checksEnabled: true, lastRun: modelsRun });
  assert.deepEqual({ ...changes[0], remote: undefined, reviewedTarget: undefined }, {
    remote: undefined, reviewedTarget: undefined, networkName: "proxy", registrationId: siwcAccount.registrationId,
    enabled: true, expectedContainerId: imagesContainerId, confirmed: true });
  assert.equal(changes[0].reviewedTarget.n8nContainerId, "a".repeat(64));
  // The change is a remote write under the mutation lock, so other reviewed targets need a fresh check.
  assert.equal((await models.post("/api/siwc/vps/images/action", { action: "login-start", confirmed: true, targetId: "expired" })).status, 409);

  // A confirmed change keeps a fresh target; one the sidecar did not apply fails and drops it.
  assert.equal((await change({ enabled: false, confirmed: true })).status, 200);
  assert.equal(changes[1].enabled, false);
  applied = false;
  assert.equal((await change({ enabled: true, confirmed: true })).status, 502);
  assert.equal((await change({ enabled: true, confirmed: true })).status, 409);
  assert.equal(changes.length, 3);

  // A disconnect drops a live target from the old connection.
  applied = true;
  await models.reviewOwner();
  assert.equal((await models.checkModels()).status, 200);
  assert.equal((await models.post("/api/disconnect", {})).status, 200);
  models.remote.closed = false;
  await models.connect();
  await models.reviewOwner();
  assert.equal((await change({ enabled: true, confirmed: true })).status, 409);
  assert.equal((await models.checkModels()).status, 200);
  const later = Date.now() + 21 * 60_000;
  t.mock.method(Date, "now", () => later);
  assert.equal((await change({ enabled: true, confirmed: true })).status, 409);
  assert.equal(changes.length, 3);
});

// Yesterday, so the record stays inside the view's 30 days even if the test crosses midnight.
const usageDay = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const usageRow = Object.freeze({ requests: 3, completed: 2, failed: 1, incomplete: 0, input: 40, cached: 10, output: 20,
  reasoning: 5, total: 60 });
const usageRecord = Object.freeze({ schemaVersion: 1, registrationId: siwcAccount.registrationId,
  startedAt: `${usageDay}T08:00:00.000Z`, updatedAt: `${usageDay}T08:00:30.000Z`, days: { [usageDay]: { "gpt-6-sol": usageRow } },
  lastUsageEvent: { at: `${usageDay}T08:00:10.000Z`, code: "subscription_sharing_usage_limit_exceeded" } });
const usageOk = Object.freeze({ state: "ok", since: usageRecord.startedAt, updatedAt: usageRecord.updatedAt, totals: usageRow,
  activeDays: 1, peakDay: { date: usageDay, total: 60 }, days: [{ date: usageDay, requests: 3, total: 60 }],
  models: [{ id: "gpt-6-sol", requests: 3, total: 60, input: 40, cached: 10, output: 20, reasoning: 5 }],
  lastUsageEvent: { ...usageRecord.lastUsageEvent, recovery: "manage-usage" } });
const usageBlank = (state) => ({ state, since: null, updatedAt: null,
  totals: { requests: 0, completed: 0, failed: 0, incomplete: 0, input: 0, cached: 0, output: 0, reasoning: 0, total: 0 },
  activeDays: 0, peakDay: null, days: [], models: [], lastUsageEvent: null });

test("VPS usage status needs the reviewed owner and returns only the bounded usage view", async (t) => {
  const calls = [];
  let next = usageRecord;
  const owner = await startOwnerAddonWizard(t, { async getVpsUsageStatus(input) { calls.push(input); return next; } });
  const checkUsage = (body = { ...imagesTarget, registrationId: siwcAccount.registrationId }) =>
    owner.post("/api/siwc/vps/usage/status", body);
  assert.equal((await checkUsage()).status, 409);
  assert.equal(calls.length, 0);

  await owner.reviewOwner();
  const ok = await checkUsage();
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), usageOk);
  assert.equal(calls[0].registrationId, siwcAccount.registrationId);
  assert.equal(calls[0].networkName, "proxy");
  assert.equal(calls[0].reviewedTarget.n8nContainerId, "a".repeat(64));
  for (const [record, expected] of [
    [null, usageBlank("empty")],
    [undefined, usageBlank("unavailable")],
    [{ ...usageRecord, registrationId: "registration_other" }, usageBlank("unavailable")],
    [{ ...usageRecord, requestId: "must-not-leak" }, usageBlank("unavailable")],
  ]) {
    next = record;
    const response = await checkUsage();
    const text = await response.text();
    assert.equal(response.status, 200);
    assert.equal(text.includes("must-not-leak"), false);
    assert.deepEqual(JSON.parse(text), expected);
  }
  for (const body of [{ ...imagesTarget }, { ...imagesTarget, registrationId: siwcAccount.registrationId, extra: true },
    { ...imagesTarget, registrationId: "../auth" }]) {
    assert.equal((await checkUsage(body)).status, 400, JSON.stringify(body));
  }
  next = usageRecord;
  assert.equal((await checkUsage()).status, 200);
  // Usage checks share a 10-per-15-minute limit.
  assert.equal((await checkUsage()).status, 429);
  assert.equal(calls.length, 6);
});

test("local usage status is read-only and bounded, and sanitized preview never reads the sidecar", async (t) => {
  let next = usageRecord;
  let calls = 0;
  const services = { async getLocalN8nSidecarUsage() { calls += 1; return next; } };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const read = async (origin = wizard.origin) => (await api(origin, "/api/local/usage/status")).json();
  assert.deepEqual(await read(), usageOk);
  for (const [record, expected] of [[null, usageBlank("empty")], [undefined, usageBlank("unavailable")],
    [{ ...usageRecord, days: [] }, usageBlank("unavailable")]]) {
    next = record;
    assert.deepEqual(await read(), expected);
  }
  assert.equal((await fetch(`${wizard.origin}/api/local/usage/status`)).status, 401);
  assert.equal(calls, 4);
  const preview = await startWizardServer({ sessionToken, services, previewMode: true,
    uiFiles: { "/": "", "/app.js": "", "/styles.css": "" } });
  t.after(() => preview.close());
  assert.deepEqual(await read(preview.origin), usageBlank("empty"));
  assert.equal(calls, 4);
});

test("the result chat recipe never offers an image model", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf('element("install-button").addEventListener');
  const end = script.indexOf("\nfor (const input of document.querySelectorAll", start);
  assert.ok(start >= 0 && end > start, "missing VPS install handler");
  const install = async (models) => {
    const handlers = new Map();
    const shown = {};
    const nodes = new Map([
      ["install-button", { addEventListener: (_, handler) => handlers.set("install", handler) }],
      ["install-confirm", { checked: true }],
      ["background-consent", { checked: true }],
    ]);
    const element = (id) => {
      if (!nodes.has(id)) nodes.set(id, { hidden: false, disabled: false, textContent: "", className: "", value: "", toggleAttribute() {} });
      return nodes.get(id);
    };
    vm.runInNewContext(script.slice(start, end), {
      state: { planId: "reviewed-plan", reviewedIdentity: {}, catalogLabels: new Map() }, element,
      sshSession: { adoptedIdentity: () => ({}) }, sameSshIdentity: () => true,
      normalizeSiwcAccount: (account) => account, isAssistantIntegration: () => false,
      clearError() {}, invalidateReviewedPlan() {}, showError() {}, showStep() {}, setMessage() {},
      fillSelect(_select, items, selected) { shown.options = items.map((item) => item.value); shown.selected = selected; },
      renderHttpRequestBody(model) { shown.body = model; },
      runOperation: async (_button, _label, work) => work(),
      api: async () => siwcInstallResult({ models }),
    });
    await handlers.get("install")({ currentTarget: element("install-button") });
    return { ...shown, element };
  };

  const mixed = await install(["gpt-image-2", "gpt-6-sol", "gpt-image-2.5-flare", "gpt-6-luna"]);
  assert.deepEqual(mixed.options, ["gpt-6-sol", "gpt-6-luna"]);
  assert.equal(mixed.selected, "gpt-6-sol");
  assert.equal(mixed.body, "gpt-6-sol");
  assert.equal(mixed.element("result-model").textContent, "gpt-6-sol");
  assert.equal(mixed.element("copy-http-recipe").disabled, false);
  const imagesOnly = await install(["gpt-image-2"]);
  assert.deepEqual(imagesOnly.options, []);
  assert.equal(imagesOnly.body, "");
  assert.equal(imagesOnly.element("result-model-picker").disabled, true);
  assert.equal(imagesOnly.element("copy-http-recipe").disabled, true);
});

test("VPS model rows render as text, copy the exact ID and keep only turning checks off without a catalog", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("const VPS_MODEL_BADGES");
  const end = script.indexOf("\nfunction updateVpsOwnerApproval", start);
  assert.ok(start >= 0 && end > start, "missing VPS model rendering");
  const createNode = (tag) => ({
    tag, hidden: false, checked: false, disabled: false, textContent: "", className: "", children: [], listeners: {},
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    setAttribute() {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    set innerHTML(_) { throw new Error("model text must not be parsed as HTML"); },
  });
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, createNode(id));
    return nodes.get(id);
  };
  const copied = [];
  const requests = [];
  const errors = [];
  const context = {
    element, state: { vpsOwner: {} }, OPERATION_DEFAULT_NOTE: "",
    sshSession: { adoptedIdentity: () => null },
    document: { createElement: createNode, getSelection: () => ({ selectAllChildren() {} }) },
    copyText: async (value) => { copied.push(value); }, flashCopied() {}, focusVisible() {}, clearError() {},
    showError(error) { errors.push(error.message); },
    runOperation: async (_button, _label, work) => work(),
    api: async (path, { body }) => {
      requests.push([path, JSON.stringify(body)]);
      return { ...modelsCatalogDown, checksEnabled: body.enabled };
    },
  };
  vm.runInNewContext(`${script.slice(start, end)}\nthis.render = renderVpsOwnerModels;`, context);
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const badges = (row) => row.children[1].children.filter((child) => child.tag === "span")
    .map((child) => child.textContent).join("|");

  const label = "<img src=x onerror=alert(1)>";
  context.render({ ...modelsView, models: [{ id: "gpt-6-sol", display_name: label, state: "unchecked", listed: true },
    { id: "gpt-6-luna", display_name: "GPT-6 Luna", state: "unchecked", listed: false }] });
  const rows = element("vps-owner-models-list").children;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].children[0].textContent, label);
  assert.equal(rows[0].children[1].children.find((child) => child.tag === "code").textContent, "gpt-6-sol");
  assert.notEqual(badges(rows[0]), badges(rows[1]), "rows show whether n8n lists the model");
  rows[0].children[1].children.find((child) => child.tag === "button").listeners.click();
  await flush();
  assert.deepEqual(copied, ["gpt-6-sol"]);

  context.render(modelsCatalogDown);
  assert.equal(element("vps-owner-models-checks-on").hidden, false, "turning checks off stays offered");
  assert.equal(element("vps-owner-models-checks-off").hidden, true, "turning checks on needs the catalog");
  const offConfirm = element("vps-owner-models-off-confirm");
  offConfirm.checked = true;
  offConfirm.listeners.change({ currentTarget: offConfirm });
  assert.equal(element("vps-owner-models-off").disabled, false);
  element("vps-owner-models-off").listeners.click({ currentTarget: element("vps-owner-models-off") });
  await flush();
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, [["/api/siwc/vps/models/checks", JSON.stringify({ enabled: false, confirmed: true })]]);
  assert.equal(element("vps-owner-models-checks-on").hidden, true);
  assert.equal(element("vps-owner-models-checks-off").hidden, true);

  const reasons = [undefined, "usage_limit", "reauthorize", "probe_rejected", "checks_off", "time_limit", "lease_unavailable"];
  const statuses = new Set(reasons.map((stoppedReason) => {
    context.render({ ...modelsView, checksEnabled: true, lastRun: { ...modelsRun, stoppedReason } });
    return element("vps-owner-models-status").textContent;
  }));
  assert.equal(statuses.size, reasons.length, "each stop reason explains itself");
});

test("local-model-only SSH sessions cannot reach VPS image, model or sign-in refresh routes", async (t) => {
  let calls = 0;
  const { services } = createServices();
  services.getVpsCodexImagesStatus = async () => { calls++; return { state: "off", containerId: imagesContainerId }; };
  services.changeVpsCodexImages = async () => { calls++; return { state: "off", containerId: imagesContainerId }; };
  services.getVpsModelDiscovery = async () => { calls++; return modelsResult(); };
  services.changeVpsModelChecks = async () => { calls++; return modelsResult(); };
  services.getVpsUsageStatus = async () => { calls++; return usageRecord; };
  services.readVpsSiwcConnection = async () => { calls++; return installedConnection; };
  const wizard = await startWizardServer({ sessionToken, services });
  t.after(() => wizard.close());
  const headers = { Origin: wizard.origin };
  const { fingerprint } = await (await api(wizard.origin, "/api/ssh/fingerprint", { method: "POST", headers,
    body: JSON.stringify({ host: exampleHost, port: 22 }) })).json();
  assert.equal((await api(wizard.origin, "/api/ssh/connect", { method: "POST", headers, body: JSON.stringify({
    host: exampleHost, port: 22, username: "ubuntu", useAgent: false, privilege: "sudo-n",
    password: fixturePassword, expectedFingerprint: fingerprint,
  }) })).status, 200);
  for (const path of ["/api/siwc/vps/images/status", "/api/siwc/vps/images/action", "/api/siwc/vps/images/login-status",
    "/api/siwc/vps/models/status", "/api/siwc/vps/models/checks", "/api/siwc/vps/usage/status", "/api/siwc/vps/refresh"]) {
    const response = await api(wizard.origin, path, { method: "POST", headers, body: "not-json:must-not-be-parsed" });
    assert.equal(response.status, 403, path);
    assert.match((await response.json()).error, /local-model-only/u);
  }
  assert.equal(calls, 0);
});

test("bridge plan refuses an unsupported network while status still permits recovery", async t => {
  const { services, remote } = createServices();
  const commands = [];
  const verification = createVerificationCommands();
  let internal = true;
  remote.exec = async command => {
    commands.push(command);
    if (command === "docker network inspect --format '{{json .}}' proxy") {
      return { code: 0, stdout: JSON.stringify({ Id: "b".repeat(64), Name: "proxy", Driver: "bridge", Internal: internal }) };
    }
    if (command === "docker inspect --format '{{json .}}' n8n-n8n-1") return {
      code: 0, stdout: JSON.stringify({ Id: "a".repeat(64), Name: "/n8n-n8n-1",
        State: { Running: true }, NetworkSettings: { Networks: { proxy: { NetworkID: "b".repeat(64) } } } }),
    };
    if (command === verification.staging) return { code: 0, stdout: "null" };
    if (command === verification.legacyStatus) return { code: 0, stdout: "absent" };
    throw new Error("Unexpected remote call");
  };
  services.reviewVpsSiwcTarget = reviewVpsSiwcTarget;
  services.getVpsSiwcInstallationStatus = getVpsSiwcInstallationStatus;
  const wizard = await startWizardServer({ sessionToken, services, uiFiles: { "/": "fixture" } });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);
  const post = path => api(wizard.origin, path, { method: "POST", headers: setup.originHeader,
    body: JSON.stringify({ containerName: "n8n-n8n-1", networkName: "proxy" }) });
  const refused = await post("/api/plan");
  assert.equal(refused.status, 400);
  const failure = await refused.json();
  assert.equal(failure.code, "vps_network_unsupported");
  assert.equal(failure.error, describeVpsNetworkSupport({ Internal: true }).message);
  commands.length = 0;
  assert.equal((await post("/api/siwc/vps/status")).status, 200);
  // One target inspection pair, one staging read and one state read. Before: 6 commands.
  assert.equal(commands.length, 4);
  assert.equal(new Set(commands).size, commands.length);
  internal = false;
  commands.length = 0;
  assert.equal((await post("/api/plan")).status, 200);
  assert.equal(commands.length, 4);
});

test("Assistant plan warns only for the selected n8n sandbox without refusing", async t => {
  const { services } = createServices();
  const discover = services.discoverN8n;
  let present;
  services.discoverN8n = async () => {
    const result = await discover();
    result.containers[0].n8nSandboxPresent = present;
    result.containers.push({ name: "another-n8n", image: "n8nio/n8n", id: "def", state: "running", n8nSandboxPresent: true });
    return result;
  };
  const wizard = await startWizardServer({ sessionToken, services, uiFiles: { "/": "fixture" } });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);
  const post = (path, body = {}) => api(wizard.origin, path, { method: "POST", headers: setup.originHeader, body: JSON.stringify(body) });
  for (const value of [undefined, false, true, null]) {
    present = value;
    await post("/api/discover");
    await post("/api/networks", { containerName: "n8n-n8n-1" });
    const response = await post("/api/assistant/plan", { containerName: "n8n-n8n-1", networkName: "proxy", includeSearxng: false });
    assert.equal(response.status, 200);
    const plan = await response.json();
    assert.equal(plan.warnings.length, value === true || value === null ? 1 : 0);
    if (value === true) assert.match(plan.warnings[0], /already runs its own sandbox.*second privileged runner/u);
    assert.equal(plan.privilegedRunner, true);
  }
});

test("the Assistant review warns when n8n's agents module is off and refuses module settings it cannot read, in the code table's words", async t => {
  // The real discovery and probe read a stand-in Docker; only the module settings change.
  const imageId = `sha256:${"a".repeat(64)}`;
  const n8n = { id: "a1b2c3d4e5f6", name: "n8n-n8n-1", image: "docker.n8n.io/n8nio/n8n:2.50.9", imageId, project: "n8n", service: "n8n",
    networks: ["proxy"], env: [] };
  const remote = Object.assign(fakeDockerHost({ containers: [n8n], versions: { [imageId]: "2.50.9" } }), { close() {} });
  const { services } = createServices();
  Object.assign(services, { connectVerified: async request => verifiedSshFixture(request, remote), discoverN8n, discoverNetworks });
  const wizard = await startWizardServer({ sessionToken, services, uiFiles: { "/": "fixture" } });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);
  const post = (path, body) => api(wizard.origin, path, { method: "POST", headers: setup.originHeader, body: JSON.stringify(body) });
  const agentsOff = CONNECT_CODES.n8n_agents_module_off;
  for (const [setting, env, status, outcome] of [
    ["on", ["N8N_ENABLED_MODULES=agents"], "enabled", []],
    ["off", ["N8N_DISABLED_MODULES=agents"], "enabled", [`${agentsOff.say} ${agentsOff.next.text}`]],
    ["not set", [], "enabled", []],
    ["read from a file", ["N8N_DISABLED_MODULES_FILE=/run/secrets/private-modules"], "unknown", "n8n_assistant_module_unverified"],
    ["given twice", ["N8N_DISABLED_MODULES=agents", "N8N_DISABLED_MODULES=mcp"], "unknown", "n8n_assistant_module_unverified"],
    ["off along with the Assistant module", ["N8N_DISABLED_MODULES=agents,instance-ai"], "disabled", "n8n_assistant_module_disabled"],
  ]) {
    n8n.env = env;
    const probed = await post("/api/networks", { containerName: "n8n-n8n-1" });
    assert.equal(probed.status, 200, `${setting}: the network check still answers`);
    const networks = await probed.json();
    assert.deepEqual([networks.recommended, networks.instanceAi], ["proxy", { status }], setting);
    assert.equal(networks.findings.some(({ code }) => code === "n8n_agents_module_off"), setting.startsWith("off"), setting);
    const reviewed = await post("/api/assistant/plan", { containerName: "n8n-n8n-1", networkName: "proxy", includeSearxng: false });
    const plan = await reviewed.json();
    if (Array.isArray(outcome)) {
      assert.equal(reviewed.status, 200, setting);
      assert.deepEqual([plan.instanceAi, plan.warnings], [{ status: "enabled" }, outcome], setting);
      assert.ok(plan.warnings.every(warning => warning.length <= 240), `${setting}: the page shows every warning`);
    } else {
      assert.equal(reviewed.status, 400, setting);
      assert.deepEqual([plan.code, plan.error], [outcome, CONNECT_CODES[outcome].say], setting);
    }
    assert.doesNotMatch(JSON.stringify([networks, plan]), /\/run\/secrets|private-/u, setting);
  }
});

test("a running container that discovery could not identify leaves the worker and address checks unverified", async t => {
  const n8n = { image: "docker.n8n.io/n8nio/n8n:2.50.9", project: "n8n", networks: ["proxy"] };
  const main = { ...n8n, id: "a1b2c3d4e5f6", name: "n8n-n8n-1", service: "n8n", env: [] };
  const worker = { ...n8n, id: "b1c2d3e4f5a6", name: "n8n-worker-1", service: "n8n-worker", cmd: ["worker"],
    env: ["N8N_SSRF_PROTECTION_ENABLED=true"] };
  // Docker accepts names longer than Relmio reads, so this worker's row is dropped from the list.
  const longName = { ...worker, name: "w".repeat(129) };
  // Docker lists an image ID once its tag moved, and Relmio then looks up the image name.
  const moved = { ...worker, image: "9f8e7d6c5b4a", configImage: n8n.image };
  const lookupFails = { "docker container inspect --format '{{.Id}}|{{.Config.Image}}'": { code: 1, stdout: "" } };
  for (const [containers, fail, protection, unverified] of [
    [[main], {}, "off", false],
    [[main, longName], {}, "unknown", true],
    [[main, moved], {}, "on", false],
    [[main, moved], lookupFails, "unknown", true],
  ]) {
    const remote = Object.assign(fakeDockerHost({ containers, fail }), { close() {} });
    const { services } = createServices();
    Object.assign(services, { connectVerified: async request => verifiedSshFixture(request, remote), discoverN8n, discoverNetworks });
    const wizard = await startWizardServer({ sessionToken, services, uiFiles: { "/": "fixture" } });
    t.after(() => wizard.close());
    const setup = await prepareVpsNetwork(wizard.origin);
    const networks = await (await api(wizard.origin, "/api/networks", {
      method: "POST", headers: setup.originHeader, body: JSON.stringify({ containerName: "n8n-n8n-1" }),
    })).json();
    assert.equal(networks.probe.ssrf.protection, protection);
    assert.equal(networks.findings.some(({ code }) => code === "n8n_queue_unverified"), unverified);
  }
});

for (const recovered of [false, true]) {
  test(`Assistant writes only after unknown discovery details are verified live (recovered: ${recovered})`, async t => {
    const source = {
      containers: [{ id: "a".repeat(12), name: "n8n-n8n-1", image: "n8nio/n8n", networks: ["proxy"],
        env: ["N8N_ENABLED_MODULES=instance-ai"] }],
      fail: { "docker network inspect": "timeout" },
    };
    const remote = Object.assign(fakeDockerHost(source), { close() {} });
    const { services } = createServices();
    let writes = 0;
    Object.assign(services, {
      connectVerified: async request => verifiedSshFixture(request, remote), discoverN8n, discoverNetworks,
      installAssistant: async () => { writes++; return createAssistantInstallResult(); },
    });
    const wizard = await startWizardServer({ sessionToken, services, uiFiles: { "/": "fixture" } });
    t.after(() => wizard.close());
    const setup = await prepareVpsNetwork(wizard.origin, { assistantPlan: true });
    assert.ok(setup.assistantPlanId);
    const report = await (await api(wizard.origin, "/api/ssh/host-report?container=n8n-n8n-1&network=proxy")).json();
    if (recovered) source.fail = {};
    const response = await api(wizard.origin, "/api/assistant/install", {
      method: "POST", headers: setup.originHeader, body: createVpsInstallBody(setup, { assistant: true }),
    });
    assert.equal(writes, recovered ? 1 : 0);
    assert.equal(response.status, recovered ? 200 : 400);
    if (!recovered) assert.equal((await response.json()).code, "vps_docker_read_failed");
    assert.equal(report.rows.find(row => row.id === "network").level, "warn");
  });
}

test("Assistant checks network support at review and again before install, with outbound needed only for SearXNG", async t => {
  const { services } = createServices();
  let network = { Name: "proxy", Driver: "bridge", Internal: false };
  let installed = 0;
  services.discoverNetworks = async () => ({ networks: ["proxy"], recommended: "proxy", instanceAi: { status: "enabled" },
    support: { proxy: describeVpsNetworkSupport(network) } });
  services.installAssistant = async ({ includeSearxng }) => {
    installed++;
    return createAssistantInstallResult({ includeSearxng });
  };
  const wizard = await startWizardServer({ sessionToken, services, uiFiles: { "/": "fixture" } });
  t.after(() => wizard.close());
  const setup = await prepareVpsNetwork(wizard.origin);
  const post = (path, body) => api(wizard.origin, path, { method: "POST", headers: setup.originHeader, body: JSON.stringify(body) });
  const selection = { containerName: "n8n-n8n-1", networkName: "proxy", includeSearxng: false };
  const plan = () => post("/api/assistant/plan", selection);
  for (const unsupported of [{ Driver: "host" }, { Driver: "null" }, { Options: { "com.docker.network.bridge.default_bridge": "true" } }]) {
    network = { Name: "proxy", ...unsupported };
    await post("/api/networks", { containerName: selection.containerName });
    const refused = await plan();
    assert.equal(refused.status, 400);
    assert.equal((await refused.json()).code, "vps_network_unsupported");
  }
  network = { Name: "proxy", Driver: "bridge", Internal: true };
  await post("/api/networks", { containerName: selection.containerName });
  assert.equal((await plan()).status, 200);
  const refused = await post("/api/assistant/plan", { ...selection, includeSearxng: true });
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).code, "vps_network_unsupported");
  network = { Name: "proxy", Driver: "overlay", Internal: false };
  await post("/api/networks", { containerName: selection.containerName });
  const approved = await plan();
  assert.equal(approved.status, 200);
  const { planId } = await approved.json();
  network = { Name: "proxy", Driver: "host" };
  const changed = await post("/api/assistant/install", { ...selection, planId, confirmed: true });
  assert.equal(changed.status, 400);
  assert.equal((await changed.json()).code, "vps_network_unsupported");
  assert.equal(installed, 0);
});
