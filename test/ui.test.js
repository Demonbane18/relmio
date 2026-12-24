import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

import {
  bindWizardNavigation,
  flashCopied,
  readWizardSession,
  takeWizardIntent,
  whenVisible,
  wizardApiError,
} from "../src/ui/session.js";
import { formatAuthUpdatedAt } from "../src/ui/time.js";
import { bindSshAuthentication, clearFieldError, createCredentialSshGuard, markRejectedField, sameSshIdentity } from "../src/ui/ssh-form.js";
import { siwcAccount, siwcInstallResult } from "./helpers/siwc-wizard.js";
import { accountUiState, createSiwcControls, createSiwcRefresh, normalizeSiwcAccount, prepareSiwcBrowser, siwcErrorFromResponse, siwcErrorText, waitForSignIn } from "../src/ui/siwc-controls.js";
import { startIsolatedWizard } from "./helpers/siwc-wizard.js";
import { verifiedSshFixture } from "./helpers/ssh-session.js";

const rootIdentity = {
  host: "new.example", port: 22, username: "root",
  fingerprint: `SHA256:${"a".repeat(43)}`, authentication: "agent",
  privilege: "root", loginUid: 0, effectiveUid: 0, scope: "vps", generation: 1,
};

// A document stand-in for whenVisible: set hidden, then show() fires visibilitychange.
function fakePage() {
  const listeners = new Set();
  return {
    hidden: false,
    addEventListener(_type, listener) { listeners.add(listener); },
    removeEventListener(_type, listener) { listeners.delete(listener); },
    show() { this.hidden = false; for (const listener of [...listeners]) listener(); },
  };
}

test("credential timestamps are formatted in the user's local date and time", () => {
  assert.equal(
    formatAuthUpdatedAt("2026-07-28T01:11:01.000Z", {
      locale: "en-US",
      timeZone: "Asia/Manila",
    }),
    "Jul 28, 2026, 9:11:01 AM",
  );
  assert.equal(formatAuthUpdatedAt("not-a-date"), null);
});

test("a wizard API failure keeps what error help reads and nothing else", () => {
  const error = wizardApiError({
    error: "The remote command timed out.", status: 418, code: "vps_step_start", param: "host",
    remoteOutcomeUnknown: true, retryBlocked: true, recovery: "fix-request", upstream: { body: "raw" }, accessToken: "must-not-leak",
  }, 504, "The operation failed.");
  assert.equal(error.message, "The remote command timed out.");
  assert.equal(error.status, 504);
  assert.deepEqual({ ...error }, { status: 504, code: "vps_step_start", param: "host", remoteOutcomeUnknown: true, retryBlocked: true });

  const plain = wizardApiError({ error: 5, code: "x".repeat(129), param: "", remoteOutcomeUnknown: "true", retryBlocked: 1 }, 400, "The operation failed.");
  assert.equal(plain.message, "The operation failed.");
  assert.deepEqual({ ...plain }, { status: 400 });
  assert.notEqual(wizardApiError(null, 502).message, "");

  // The ChatGPT sign-in error keeps the same two flags beside its recovery advice.
  const siwc = siwcErrorFromResponse({ error: "Timed out", remoteOutcomeUnknown: true, retryBlocked: true }, 504);
  assert.equal(siwc.remoteOutcomeUnknown, true);
  assert.equal(siwc.retryBlocked, true);
  assert.equal("remoteOutcomeUnknown" in siwcErrorFromResponse({ error: "Timed out", remoteOutcomeUnknown: "yes" }, 504), false);
});

test("copy feedback marks the button for a moment and a second copy restarts it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const attributes = new Set();
  const button = {
    toggleAttribute(name, on) { if (on) attributes.add(name); else attributes.delete(name); },
    removeAttribute(name) { attributes.delete(name); },
  };
  flashCopied(button);
  assert.equal(attributes.has("data-copied"), true);
  t.mock.timers.tick(1_000);
  flashCopied(button);
  t.mock.timers.tick(1_000);
  assert.equal(attributes.has("data-copied"), true, "the second copy restarts the timer");
  t.mock.timers.tick(800);
  assert.equal(attributes.has("data-copied"), false);
});


test("Responses API completion reminder stays until the user dismisses it", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const dismissStart = script.indexOf("function dismissToast(toast)");
  const dismissEnd = script.indexOf("\nfunction resetFingerprint", dismissStart);
  const listenerStart = script.indexOf('for (const button of document.querySelectorAll("[data-dismiss-toast]")');
  const listenerEnd = script.indexOf('\nfor (const button of document.querySelectorAll(".back-button")', listenerStart);
  assert.ok(dismissStart >= 0 && dismissEnd > dismissStart, "missing toast dismissal helper");
  assert.ok(listenerStart >= 0 && listenerEnd > listenerStart, "missing dismissible notice binding");

  const listeners = new Map();
  const notice = { hidden: false };
  const dismissButton = {
    dataset: { dismissToast: "responses-api-notice" },
    addEventListener(_event, handler) {
      listeners.set("dismiss", handler);
    },
  };
  vm.runInNewContext(`${script.slice(dismissStart, dismissEnd)}\n${script.slice(listenerStart, listenerEnd)}`, {
    document: {
      querySelectorAll(selector) {
        if (selector === "[data-dismiss-toast]") return [dismissButton];
        return [];
      },
    },
    element(id) {
      assert.equal(id, "responses-api-notice");
      return notice;
    },
    handleCopyClick() {},
  }, { filename: "responses-api-notice.vm.js", timeout: 1_000 });

  assert.equal(notice.hidden, false);
  listeners.get("dismiss")({ currentTarget: dismissButton });
  assert.equal(notice.hidden, true);
});

test("the status line stays until a new message replaces it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const script = await readFile("src/ui/app.js", "utf8");
  const slice = (from, to) => {
    const start = script.indexOf(from);
    const end = script.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `missing ${from}`);
    return script.slice(start, end);
  };
  const messageToast = { hidden: true };
  const message = { textContent: "" };
  vm.runInNewContext([
    slice("function dismissToast(toast)", "\nfunction setCredentialInputsEnabled"),
    slice("function setMessage(text)", "\nfunction showError("),
    'setMessage("Reconnect, then press Review replacement.");',
  ].join("\n"), { messageToast, message, toastTimers: new WeakMap(), window: { setTimeout, clearTimeout } });
  t.mock.timers.tick(60_000);
  assert.equal(messageToast.hidden, false, "the instruction is still on screen after the old six-second mark");
  assert.equal(message.textContent, "Reconnect, then press Review replacement.");
});

test("VPS disconnect clears only browser connection state after an exact server acknowledgement", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("async function disconnectVpsSession()");
  const end = script.indexOf(
    '\nelement("disconnect-vps-button")',
    start,
  );
  assert.ok(start >= 0 && end > start, "missing VPS disconnect boundary");
  const source = script.slice(start, end);
  const calls = [];
  const state = {
    discovery: { containers: [{}] },
    networks: { networks: ["n8n_default"] },
  };
  const elements = new Map([
    ["container-select", { replaceChildren: () => calls.push(["clear", "container-select"]) }],
    ["network-select", { replaceChildren: () => calls.push(["clear", "network-select"]) }],
    ["detected-vps-integration-management", { hidden: false }],
  ]);
  let response = { disconnected: true };
  const disconnectVpsSession = vm.runInNewContext(
    `${source}; disconnectVpsSession;`,
    {
      async api(path, options) {
        calls.push(["api", path, options]);
        return response;
      },
      element(id) {
        return elements.get(id);
      },
      invalidateReviewedPlan() {
        calls.push(["invalidate-plan"]);
      },
      resetFingerprint() {
        calls.push(["reset-fingerprint"]);
      },
      state,
    },
    { filename: "vps-disconnect.vm.js", timeout: 1_000 },
  );

  await disconnectVpsSession();
  assert.equal(calls[0][0], "api");
  assert.equal(calls[0][1], "/api/disconnect");
  assert.equal(
    JSON.stringify(calls[0][2]),
    JSON.stringify({ method: "POST", body: {} }),
  );
  assert.equal(state.discovery, null);
  assert.equal(state.networks, null);
  assert.equal(elements.get("detected-vps-integration-management").hidden, true);
  assert.ok(calls.some(([name]) => name === "invalidate-plan"));
  assert.ok(calls.some(([name]) => name === "reset-fingerprint"));

  calls.length = 0;
  state.discovery = { containers: [{}] };
  state.networks = { networks: ["n8n_default"] };
  response = { disconnected: true, unexpected: "field" };
  await assert.rejects(disconnectVpsSession(), /unexpected disconnect response/u);
  assert.equal(state.discovery.containers.length, 1);
  assert.equal(state.networks.networks.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "api");
  assert.equal(calls[0][1], "/api/disconnect");
  assert.equal(
    JSON.stringify(calls[0][2]),
    JSON.stringify({ method: "POST", body: {} }),
  );
});

test("failed VPS install invalidates approval and returns to connection", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf('element("install-button").addEventListener');
  const end = script.indexOf('\nfor (const input of document.querySelectorAll', start);
  assert.ok(start >= 0 && end > start, "missing VPS install handler");

  const calls = [];
  const handlers = new Map();
  const state = {
    planId: "reviewed-plan",
    reviewedIdentity: rootIdentity,
    installAttempted: false,
  };
  const elements = new Map([
    ["install-button", { disabled: false, addEventListener: (_, handler) => handlers.set("install", handler) }],
    ["install-confirm", { checked: true }],
    ["background-consent", { checked: true }],
    ["install-images-consent", { checked: false }],
    ["container-select", { value: "n8n" }],
    ["network-select", { value: "n8n_default" }],
    ["manage-vps-searxng", { checked: false }],
  ]);
  const context = {
    state,
    sshSession: { adoptedIdentity: () => rootIdentity },
    sameSshIdentity,
    element: (id) => elements.get(id),
    isAssistantIntegration: () => false,
    clearError: () => calls.push(["clear-error"]),
    invalidateReviewedPlan() {
      calls.push(["invalidate-plan"]);
      state.planId = null;
      state.reviewedIdentity = null;
      elements.get("install-confirm").checked = false;
      elements.get("install-button").disabled = true;
    },
    setMessage: (message) => calls.push(["message", message]),
    showError: (error) => calls.push(["error", error.message]),
    showStep: (step) => calls.push(["step", step]),
    runOperation: async (_button, _label, work) => work(),
    api: async (path) => {
      calls.push(["api", path]);
      throw new Error("model verification failed");
    },
    renderImageModelsForN8n(models) {
      calls.push(["image-models", models]);
    },
  };
  vm.runInNewContext(script.slice(start, end), context, {
    filename: "vps-install-failure.vm.js",
    timeout: 1_000,
  });

  await handlers.get("install")({ currentTarget: elements.get("install-button") });

  assert.ok(calls.some(([name, value]) => name === "api" && value === "/api/install"));
  assert.ok(calls.some(([name, value]) => name === "step" && value === 2));
  assert.ok(calls.some(([name, value]) => name === "error" && value === "model verification failed"));
  assert.equal(state.planId, null);
  assert.equal(elements.get("install-confirm").checked, false);
  assert.equal(elements.get("install-button").disabled, true);
});

test("a VPS finalization failure holds the one-time key and drops the plan badge", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf('element("install-button").addEventListener');
  const end = script.indexOf('\nfor (const input of document.querySelectorAll', start);
  assert.ok(start >= 0 && end > start, "missing VPS install handler");
  const run = async (result, imagesConsent = false) => {
    const handlers = new Map();
    const requests = [];
    const messages = [];
    const nodes = new Map([
      ["install-button", { disabled: false, addEventListener: (_, handler) => handlers.set("install", handler) }],
      ["install-confirm", { checked: true }],
      ["background-consent", { checked: true }],
      ["install-images-consent", { checked: imagesConsent }],
    ]);
    const element = (id) => {
      if (!nodes.has(id)) nodes.set(id, { hidden: false, disabled: false, textContent: "", className: "", value: "",
        attributes: new Set(), toggleAttribute(name, on) { if (on) this.attributes.add(name); else this.attributes.delete(name); } });
      return nodes.get(id);
    };
    const state = { planId: "reviewed-plan", reviewedIdentity: rootIdentity, catalogLabels: new Map() };
    vm.runInNewContext(script.slice(start, end), {
      state, element, sameSshIdentity, normalizeSiwcAccount, siwcErrorFromResponse, siwcErrorText,
      sshSession: { adoptedIdentity: () => rootIdentity },
      isAssistantIntegration: () => false, clearError() {}, invalidateReviewedPlan() {}, showError() {}, showStep() {},
      renderVpsInstallImages() {}, renderReadyRecipe() {},
      setMessage: (message) => messages.push(message), fillSelect() {}, renderHttpRequestBody() {},
      runOperation: async (_button, _label, work) => work(),
      api: async (_path, options) => {
        requests.push(options.body);
        return { ...siwcInstallResult(), ...result };
      },
    });
    await handlers.get("install")({ currentTarget: element("install-button") });
    return { element, messages, requests };
  };
  const ready = await run({});
  const optedIn = await run({ imagesFailure: { message: "Image sign-in did not start." } }, true);
  assert.equal(ready.requests[0].imagesConsent, false);
  assert.equal(optedIn.requests[0].imagesConsent, true);
  assert.equal(optedIn.element("result-key").textContent, "k".repeat(43));
  const held = await run({ finalizationFailure: { error: "Final journal write failed", recovery: "review-again" } });
  assert.equal(ready.element("result-plan-badge").hidden, false);
  assert.equal(held.element("result-plan-badge").hidden, true);
  assert.equal(ready.element("sidecar-ready-content").attributes.has("data-key-held"), false);
  assert.equal(held.element("sidecar-ready-content").attributes.has("data-key-held"), true,
    "the guide's n8n setup tips read this mark");
  assert.equal(ready.element("result-model-picker").disabled, false);
  assert.equal(ready.element("copy-http-recipe").disabled, false);
  assert.equal(held.element("result-model-picker").disabled, true);
  assert.equal(held.element("copy-http-recipe").disabled, true);
  const unknown = await run({ runtimeState: "unknown", hostPublication: "unknown", readiness: "unverified" });
  assert.equal(unknown.element("result-plan-badge").hidden, true);
  assert.equal(unknown.element("result-model-picker").disabled, true, "an unverified runtime keeps request tools off");
  assert.equal(unknown.element("copy-http-recipe").disabled, true);
  assert.equal(unknown.element("credential-title").textContent, held.element("credential-title").textContent);
  assert.notEqual(held.element("done-detail").textContent, ready.element("done-detail").textContent);
  assert.notEqual(held.messages.at(-1), ready.messages.at(-1));
  assert.notEqual(held.element("result-readiness").className, ready.element("result-readiness").className,
    "the readiness line is styled as a warning only when the key is held");
});

test("VPS Ready shows image code, polls to completion, and keeps one-time key visible", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("function stopVpsOwnerImagesPolling()");
  const end = script.indexOf("const VPS_MODEL_BADGES", start);
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, { hidden: false, checked: false, disabled: false,
      textContent: "", addEventListener() {}, removeAttribute(name) { delete this[name]; } });
    return nodes.get(id);
  };
  const state = { vpsImagesGeneration: 0, vpsImagesTimer: null, vpsOwner: null,
    vpsImagesSurface: "owner", operationBusy: false };
  const calls = [];
  const timers = [];
  let onPagehide;
  let pollFails = false;
  let consent = false;
  const page = fakePage();
  const context = {
    state, element, token: "fixture", sshSession: { adoptedIdentity: () => rootIdentity },
    window: { confirm: () => consent, setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; },
      clearTimeout() {}, addEventListener(event, handler) { if (event === "pagehide") onPagehide = handler; } },
    fetch: async (path, options) => { calls.push(["fetch", path, options]); return { ok: true }; },
    api: async (path, options) => {
      calls.push([path, options]);
      if (pollFails && path === "/api/siwc/vps/images/login-status") throw new Error("poll unavailable");
      if (path === "/api/siwc/vps/images/login-status") return { state: "signed-in",
        account: { email: "images@example.test", accountIdSuffix: "abc123", planType: "plus" } };
      if (path === "/api/siwc/vps/images/action") return { state: "off" };
      return { disconnected: true };
    },
    runOperation: async (_button, _label, work) => work(),
    clearError() {}, showError(error) { calls.push(["error", error.message]); }, setMessage() {},
    clearEndedVpsConnectionState() { calls.push(["clear"]); },
    showStep(step) { calls.push(["step", step]); },
    focusVisible() {},
    whenVisible: (tick) => whenVisible(tick, page),
  };
  const images = vm.runInNewContext(`${script.slice(start, end)}; ({ renderVpsInstallImages, pollVpsOwnerImages, changeVpsOwnerImages });`,
    context, { filename: "vps-ready-images.vm.js", timeout: 1_000 });
  element("result-key").textContent = "one-time-client-key";
  const pending = { state: "pending", targetId: "image-review-one", pending: { userCode: "ABCD-1234",
    attemptId: "bca71292-ef76-4098-8524-76955ef274c7",
    verificationUrl: "https://auth.openai.com/codex/device", expiresAt: "2026-10-08T12:15:00.000Z" } };
  images.renderVpsInstallImages({ images: { state: "pending", pending: { ...pending.pending, polling: false } } });
  assert.equal(timers.length, 0);
  images.renderVpsInstallImages({ images: pending });
  assert.equal(element("result-images").hidden, false);
  assert.equal(element("result-images-pending").hidden, false);
  assert.equal(element("result-images-code").textContent, "ABCD-1234");
  assert.equal(element("result-images-link").href, pending.pending.verificationUrl);
  assert.equal(timers.at(-1).delay, 5_000);
  // A hidden tab sends no status request. It checks once when it is shown again.
  const statusReads = () => calls.filter(([path]) => path === "/api/siwc/vps/images/login-status").length;
  page.hidden = true;
  timers.at(-1).fn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(statusReads(), 0);
  page.show();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(statusReads(), 1);
  page.show();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(statusReads(), 1, "one tick per return to the tab");
  assert.equal(calls.find(([path]) => path === "/api/siwc/vps/images/login-status")[1].body.attemptId, pending.pending.attemptId);
  assert.equal(calls.find(([path]) => path === "/api/siwc/vps/images/login-status")[1].body.targetId, pending.targetId);
  assert.equal(element("result-images-pending").hidden, true);
  assert.match(element("result-images-status").textContent, /Codex image sign-in complete for images@example\.test \(plus\).*gpt-image-2.*not been tested/u);
  assert.equal(element("result-key").textContent, "one-time-client-key");
  assert.equal(calls.some(([path, step]) => path === "step" && step === 2), false);
  assert.ok(calls.some(([path]) => path === "/api/disconnect"));

  images.renderVpsInstallImages({ images: pending });
  await images.changeVpsOwnerImages("login-cancel", element("result-images-cancel"));
  assert.ok(!calls.some(([path]) => path === "/api/siwc/vps/images/action"));
  consent = true;
  await images.changeVpsOwnerImages("login-cancel", element("result-images-cancel"));
  const cancel = calls.find(([path]) => path === "/api/siwc/vps/images/action")[1].body;
  assert.equal(cancel.confirmed, true);
  assert.equal(cancel.attemptId, pending.pending.attemptId);
  assert.equal(cancel.targetId, pending.targetId);
  assert.match(element("result-images-status").textContent, /Sidecar installed\. Image generation is off/u);
  assert.equal(element("result-images-pending").hidden, true);
  assert.equal(element("result-key").textContent, "one-time-client-key");
  assert.equal(calls.some(([path, step]) => path === "step" && step === 2), false);
  images.renderVpsInstallImages({ imagesFailure: { message: "Sidecar installed. Image sign-in did not start. You can try again under Manage the installed ChatGPT session." } });
  assert.equal(element("result-images-pending").hidden, true);
  assert.match(element("result-images-status").textContent, /Manage the installed ChatGPT session/u);
  images.renderVpsInstallImages({ images: pending });
  pollFails = true;
  const beforeFailure = calls.filter(([path]) => path === "/api/disconnect").length;
  await images.pollVpsOwnerImages(state.vpsImagesGeneration);
  assert.equal(element("result-images-pending").hidden, true);
  assert.equal(element("result-images-status").textContent,
    "Sidecar installed. Image sign-in status could not be checked. Check image generation before trying again.");
  assert.equal(calls.filter(([path]) => path === "/api/disconnect").length, beforeFailure + 1);
  assert.equal(element("result-key").textContent, "one-time-client-key");

  state.step = 5;
  images.renderVpsInstallImages({ images: pending });
  onPagehide();
  assert.ok(calls.some(([name, path, options]) => name === "fetch" && path === "/api/disconnect" &&
    options.keepalive === true && options.headers["X-Setup-Token"] === "fixture"));
  state.vpsOwner = {};
  const revocationId = "ba374bfe-d045-4747-976b-e8142175c0b4";
  context.renderVpsOwnerImages({ state: "reauthorize", revocation: "unconfirmed", revocationId });
  assert.equal(element("vps-owner-images-off").hidden, true);
  assert.equal(element("vps-owner-images-forget-row").hidden, false);
  const forget = () => images.changeVpsOwnerImages("forget-revocation", element("vps-owner-images-forget"), "vps-owner-images-forget-confirm");
  await forget();
  assert.ok(!calls.some(([, options]) => options?.body?.action === "forget-revocation"));
  element("vps-owner-images-forget-confirm").checked = true;
  await forget();
  assert.equal(calls.find(([, options]) => options?.body?.action === "forget-revocation")[1].body.revocationId, revocationId);
});

test("SIWC request recovery is allowlisted and never returns a provider redirect or credential", () => {
  const error = siwcErrorFromResponse({ error: "Plan request blocked", status: 429,
    recovery: "manage-usage", code: "subscription_sharing_usage_limit_exceeded",
    redirectUrl: "https://untrusted.example", accessToken: "must-not-leak" }, 429);
  assert.equal(error.recovery, "manage-usage");
  assert.equal(error.code, "subscription_sharing_usage_limit_exceeded");
  assert.equal(error.redirectUrl, undefined);
  assert.equal(error.accessToken, undefined);
});
test("VPS API preserves safe SIWC error recovery without following arbitrary URLs", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("async function api(");
  const end = script.indexOf("\nfunction resetVpsOwner", start);
  let result = { error: "Request failed", recovery: "reauthorize", redirectUrl: "https://untrusted.example" };
  const api = vm.runInNewContext(`${script.slice(start, end)}; api`, {
    token: "fixture", siwcErrorFromResponse,
    sshSession: { async before() {}, async after() {} },
    fetch: async () => ({ ok: false, status: 401, async json() { return result; } }),
  });
  await assert.rejects(api("/api/install", { method: "POST", body: {} }),
    (error) => error.recovery === "reauthorize" && error.redirectUrl === undefined);
  result = { error: "Request failed", recovery: "https://untrusted.example" };
  await assert.rejects(api("/api/install", { method: "POST", body: {} }),
    (error) => error.recovery === "none" && error.redirectUrl === undefined);
});

test("failed Docker network refresh stays on selection and invalidates approval", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf('element("container-select").addEventListener');
  const end = script.indexOf('\nelement("review-button")', start);
  assert.ok(start >= 0 && end > start, "missing container network handler");

  const calls = [];
  const handlers = new Map();
  const state = { planId: "old-plan", networks: { networks: ["old"] }, n8nVersion: "2.50.9" };
  let cleared = 0;
  const elements = new Map([
    ["container-select", { value: "n8n", addEventListener: (_, handler) => handlers.set("networks", handler) }],
    ["install-confirm", { checked: true }],
    ["install-button", { disabled: false }],
  ]);
  const context = {
    state,
    element: (id) => elements.get(id),
    resetVpsOwner() {},
    clearConnectFindings() { cleared++; },
    clearError: () => calls.push(["clear-error"]),
    invalidateReviewedPlan() {
      calls.push(["invalidate-plan"]);
      state.planId = null;
      elements.get("install-confirm").checked = false;
      elements.get("install-button").disabled = true;
    },
    runOperation: async (_select, _label, work) => work(),
    loadNetworks: async () => {
      throw new Error("network refresh failed");
    },
    renderNetworks: () => assert.fail("failed refresh must not render networks"),
    setMessage: (message) => calls.push(["message", message]),
    showError: (error) => calls.push(["error", error.message]),
    showStep: (step) => calls.push(["step", step]),
  };
  vm.runInNewContext(script.slice(start, end), context, {
    filename: "vps-network-failure.vm.js",
    timeout: 1_000,
  });

  await handlers.get("networks")({ currentTarget: elements.get("container-select") });

  assert.equal(calls.some(([name]) => name === "step"), false);
  assert.ok(calls.some(([name, value]) => name === "error" && value === "network refresh failed"));
  assert.equal(cleared, 1, "the previous container's suggestion, warnings and guide facts go");
  assert.equal(state.networks, null, "a later network change cannot show them again");
  assert.equal(state.n8nVersion, undefined);
  assert.equal(state.planId, null);
  assert.equal(elements.get("install-confirm").checked, false);
  assert.equal(elements.get("install-button").disabled, true);
});

test("VPS integration review keeps summary fields and shows the stored sign-in warning for the sidecar", async () => {
  const [script, html] = await Promise.all([
    readFile("src/ui/app.js", "utf8"), readFile("src/ui/index.html", "utf8"),
  ]);
  const functionStart = script.indexOf("function replaceReviewItems(");
  const functionEnd = script.indexOf("const ASSISTANT_SANDBOX_IMAGE", functionStart);
  const stepStart = script.indexOf("const STEP_LABELS =");
  const stepEnd = script.indexOf('\ndocument.querySelector(".rm-skip-link")', stepStart);
  const planStart = script.indexOf("async function reviewPlan(");
  const planEnd = script.indexOf('\nelement("network-select").addEventListener', planStart);
  assert.ok(functionStart >= 0 && functionEnd > functionStart);
  assert.ok(stepStart >= 0 && stepEnd > stepStart && planStart >= 0 && planEnd > planStart);

  const panelStart = html.search(/<section\b[^>]*\sdata-step="4"/u);
  const panelEnd = html.search(/<section\b[^>]*\sdata-step="5"/u);
  assert.ok(panelStart >= 0 && panelEnd > panelStart, "missing install review step");
  const elements = new Map();
  const fakeElement = () => ({
    children: [], dataset: {}, textContent: "",
    classList: { toggle() {} },
    replaceChildren(...children) { this.children = children; },
  });
  // Keep the real markup's parent links and boolean attributes in the injected DOM.
  const stack = [];
  const voidTags = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
  let panel;
  for (const [token, closing, tag, rawAttrs] of html.slice(panelStart, panelEnd).matchAll(
    /<!--[\s\S]*?-->|<(\/?)([a-z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/giu,
  )) {
    if (!tag) continue;
    if (closing) {
      stack.pop();
      continue;
    }
    const attrs = new Map();
    for (const [, name, double, single, bare] of rawAttrs.matchAll(
      /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu,
    )) attrs.set(name, double ?? single ?? bare ?? "");
    const node = { ...fakeElement(), tag, parentElement: stack.at(-1), hidden: attrs.has("hidden") };
    if (attrs.has("id")) elements.set(attrs.get("id"), node);
    if (attrs.get("data-step") === "4") {
      panel = node;
      panel.dataset.step = attrs.get("data-step");
      panel.querySelector = () => elements.get("review-title");
    }
    if (!voidTags.has(tag) && !token.endsWith("/>")) stack.push(node);
  }
  const warning = elements.get("review-signin-storage");
  assert.ok(panel && warning, "missing review panel or stored sign-in warning");
  const assertWarningVisible = () => {
    for (let node = warning; node; node = node.parentElement) {
      assert.equal(node.hidden, false, `<${node.tag}> hides the stored sign-in warning`);
      assert.notEqual(node.tag, "details", "stored sign-in warning sits inside a disclosure");
      if (node === panel) return;
    }
    assert.fail("stored sign-in warning is outside the review panel");
  };

  const document = {
    body: { dataset: {} },
    querySelectorAll: (selector) => selector === "[data-step]" ? [panel] : [],
    createElement: fakeElement,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, fakeElement());
      return elements.get(id);
    },
  };
  const plan = {
    planId: "reviewed-plan",
    endpointHostname: "n8n-openai-oauth",
    operationLockPath: "/docker/n8n-openai-oauth/.openai-oauth-operation.lock",
    temporaryBuildStatePath: "/docker/n8n-openai-oauth/.openai-oauth-operation.lock/buildx",
    networkName: "n8n_default",
    account: siwcAccount, containerName: "fixture-n8n", n8nContainerId: "a".repeat(64), networkId: "b".repeat(64),
  };
  const state = { integrationKind: "sidecar" };
  const review = vm.runInNewContext(
    `const element = (id) => document.getElementById(id);
     ${script.slice(functionStart, functionEnd)}
     ${script.slice(stepStart, stepEnd)}
     ${script.slice(planStart, planEnd)}
     ({ reviewPlan, renderIntegrationReview });`,
    { document, state, normalizeSiwcAccount, sameSshIdentity,
      siwc: { selected: () => siwcAccount, catalog: async () => [{ slug: "fixture-model" }] },
      sshSession: { adoptedIdentity: () => rootIdentity },
      api: async () => plan, runOperation: (_button, _label, work) => work(),
      validatePlanId: (id) => id, SIDECAR_REFUSALS: new Set(),
      clearError() {}, invalidateReviewedPlan() {}, focusVisible() {}, dismissToast() {}, messageToast: {},
      showError(error) { throw error; },
    },
  );

  await review.reviewPlan();
  assertWarningVisible();
  state.integrationKind = "assistant";
  review.renderIntegrationReview({ includeSearxng: true, networkName: "n8n_default",
    networkId: plan.networkId, current: "Installed on n8n_default", key: "Keep the saved key" });
  assert.equal(elements.get("review-intro").textContent, "Installed on n8n_default");
  assert.equal(warning.hidden, true, "the Assistant companion stores no ChatGPT sign-in");
  state.integrationKind = "sidecar";
  await review.reviewPlan();
  assertWarningVisible();

  assert.equal(elements.get("review-network").textContent, "n8n_default");
  assert.equal(elements.get("review-endpoint").textContent, "n8n-openai-oauth");
  assert.match(
    elements.get("review-will-list").children.map((item) => item.textContent).join(" "),
    /\/docker\/n8n-openai-oauth/u,
  );
  assert.throws(() => review.renderIntegrationReview({
    endpointHostname: "n8n-openai-oauth",
    networkName: "unexpected-network",
    operationLockPath: "/docker/n8n-openai-oauth/.openai-oauth-operation.lock",
    temporaryBuildStatePath: "/root/.docker/buildx",
  }), /build boundary/u);
  assert.equal(elements.get("review-network").textContent, "n8n_default");

  warning.parentElement = { tag: "div", hidden: true, parentElement: warning.parentElement };
  assert.throws(assertWarningVisible, { code: "ERR_ASSERTION", actual: true, expected: false });
});

test("review recipient follows the adopted guard identity and refuses missing or changed identity", async t => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("function replaceReviewItems(");
  const end = script.indexOf("const ASSISTANT_SANDBOX_IMAGE", start);
  const confirmStart = script.indexOf("function updateInstallApproval(");
  const confirmEnd = script.indexOf("function clearEndedVpsConnectionState", confirmStart);
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      textContent: "", children: [], dataset: {}, hidden: true,
      checked: false, disabled: true,
      replaceChildren(...children) { this.children = children; },
      addEventListener(_event, handler) { this.handler = handler; },
    });
    return elements.get(id);
  };
  const previousDocument = globalThis.document;
  const previousFetch = globalThis.fetch;
  const document = { getElementById: element, createElement: () => ({ textContent: "" }) };
  globalThis.document = document;
  let current = rootIdentity;
  globalThis.fetch = async () => ({ ok: true, json: async () => current });
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = previousFetch;
  });
  const state = { integrationKind: "sidecar", planId: "reviewed", reviewedIdentity: null };
  const invalidateReviewedPlan = () => {
    state.planId = null;
    state.reviewedIdentity = null;
    element("install-confirm").checked = false;
    element("install-button").disabled = true;
  };
  const guard = createCredentialSshGuard({ token: "fixture", onMismatch: invalidateReviewedPlan });
  const review = vm.runInNewContext(`
    const element = id => document.getElementById(id);
    ${script.slice(start, end)}
    ${script.slice(confirmStart, confirmEnd)}
    ({ renderIntegrationReview });`,
    { document, state, normalizeSiwcAccount, siwc: { selected: () => siwcAccount },
      sshSession: guard, sameSshIdentity, invalidateReviewedPlan },
  );
  const plan = {
    endpointHostname: "n8n-openai-oauth", networkName: "n8n_default",
    operationLockPath: "/docker/n8n-openai-oauth/.openai-oauth-operation.lock",
    temporaryBuildStatePath: "/docker/n8n-openai-oauth/.openai-oauth-operation.lock/buildx",
    account: siwcAccount, containerName: "fixture-n8n", n8nContainerId: "a".repeat(64), networkId: "b".repeat(64),
  };
  assert.throws(() => review.renderIntegrationReview(plan), /verified administrative SSH identity/u);
  await guard.after("/api/ssh/connect", { identity: rootIdentity });
  element("ssh-session").textContent = "No authenticated VPS session.";
  review.renderIntegrationReview(plan);
  state.planId = "reviewed";
  assert.match(element("install-confirm-copy").textContent, /root@new\.example:22/u);
  assert.doesNotMatch(element("install-confirm-copy").textContent, /No authenticated VPS session/u);
  assert.equal(element("install-images-row").hidden, false);
  assert.match(element("install-images-confirm-label").textContent, /images on root@new\.example:22/u);
  element("install-images-consent").checked = true;
  assert.equal(state.planId, "reviewed");
  element("install-confirm").checked = true;
  element("background-consent").checked = true;
  element("install-confirm").handler({ currentTarget: element("install-confirm") });
  assert.equal(element("install-button").disabled, false);
  review.renderIntegrationReview(plan);
  assert.equal(element("install-images-consent").checked, false);
  current = { ...rootIdentity, host: "replacement.example", generation: 2 };
  await assert.rejects(() => guard.before("/api/plan"), /authenticated VPS changed/u);
  assert.equal(state.planId, null);
  assert.equal(element("install-confirm").checked, false);
  assert.throws(() => review.renderIntegrationReview(plan), /verified administrative SSH identity/u);
  await guard.after("/api/ssh/connect", { identity: current });
  await guard.after("/api/install", { images: { state: "pending" } });
  assert.equal(guard.adoptedIdentity()?.host, current.host);
  await guard.adoptCurrent();
  await guard.after("/api/disconnect", {});
  assert.throws(() => review.renderIntegrationReview(plan), /verified administrative SSH identity/u);
});

test("earlier-step navigation clears plan approval and focuses visible destination", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("const STEP_LABELS");
  const end = script.indexOf("async function api(", start);
  const elements = new Map();
  const focused = [];
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      textContent: "", hidden: false, checked: false, disabled: false,
      focus() { focused.push(id); }, scrollIntoView() {},
      setAttribute() {}, removeAttribute() {},
      classList: { toggle() {} },
    });
    return elements.get(id);
  };
  const panels = [1, 2, 3, 4, 5].map(step => ({
    dataset: { step: String(step) }, hidden: step !== 4, scrollTop: 50,
    querySelector: () => element(`heading-${step}`),
  }));
  const markers = [1, 2, 3, 4, 5].map(step => ({
    dataset: { stepMarker: String(step) },
    classList: { toggle() {} }, setAttribute() {}, removeAttribute() {},
  }));
  const buttons = [1, 2, 3, 4, 5].map(step => ({ dataset: { stepTarget: String(step) }, disabled: true }));
  const document = {
    body: { dataset: {} },
    getElementById: element,
    querySelectorAll: selector => selector === "[data-step]" ? panels : selector === "[data-step-marker]" ? markers : buttons,
    querySelector: () => null,
  };
  const state = { step: 4, operationBusy: false, planId: "reviewed", installAttempted: false };
  const wizard = vm.runInNewContext(`
    const element = id => document.getElementById(id);
    function focusVisible(target) { target.focus({ preventScroll: true }); target.scrollIntoView(); }
    ${script.slice(start, end)}
    ({ showStep, goToEarlierStep });`, {
    document, state, dismissToast() {}, clearError() {},
    invalidateReviewedPlan() {
      state.planId = null;
      element("install-confirm").checked = false;
      element("install-button").disabled = true;
    },
    setMessage() {},
  });
  element("install-confirm").checked = true;
  wizard.goToEarlierStep(3);
  assert.equal(state.step, 3);
  assert.equal(state.planId, null);
  assert.equal(element("install-confirm").checked, false);
  assert.equal(element("install-button").disabled, true);
  assert.equal(panels[2].hidden, false);
  assert.equal(panels[3].hidden, true);
  assert.equal(focused.at(-1), "heading-3");
  assert.equal(buttons[1].disabled, false);
  state.operationBusy = true;
  wizard.goToEarlierStep(1);
  assert.equal(state.step, 3);
  state.operationBusy = false;
  wizard.showStep(5);
  wizard.goToEarlierStep(1);
  assert.equal(state.step, 5);
  assert.equal(buttons.every(button => button.disabled), true);
});

test("route selection exposes ChatGPT setup and restores chooser focus", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("function focusVisible(");
  const end = script.indexOf("function dismissToast(", start);
  const focused = [];
  const nodes = new Map();
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, {
      hidden: id === "chatgpt-setup", attributes: new Map(),
      setAttribute(name, value) { this.attributes.set(name, value); },
      addEventListener(name, listener) { this[name] = listener; },
      // A card inside a closed disclosure cannot take focus.
      closest(selector) { return selector === "details" && id === "openai-vps-route" ? other : null; },
      focus() { if (this.closest("details")?.open !== false) focused.push(id); }, scrollIntoView() {},
    });
    return nodes.get(id);
  };
  // A resumed sign-in opens this view with no answers, so the card is still under the closed All setups.
  let other = { open: false };
  const state = { step: 1, operationBusy: false };
  const welcomeChecks = [];
  vm.runInNewContext(script.slice(start, end), {
    element, state, clearError() {}, showStep() {},
    siwc: { showWelcome() { welcomeChecks.push(element("chatgpt-setup").hidden); } },
  });
  element("openai-vps-route").click();
  assert.equal(element("setup-choices").hidden, true);
  assert.equal(element("chatgpt-setup").hidden, false);
  assert.equal(element("openai-vps-route").attributes.get("aria-expanded"), "true");
  assert.equal(focused.at(-1), "signin-title");
  assert.deepEqual(welcomeChecks, [false], "a due plan welcome is checked only once the setup view is visible");
  element("change-setup-button").click();
  assert.equal(element("setup-choices").hidden, false);
  assert.equal(element("chatgpt-setup").hidden, true);
  assert.equal(element("openai-vps-route").attributes.get("aria-expanded"), "false");
  assert.equal(focused.at(-1), "openai-vps-route");
  assert.equal(other.open, true);
  // A matched card sits outside the disclosure.
  other = null;
  element("openai-vps-route").click();
  element("change-setup-button").click();
  assert.equal(focused.at(-1), "openai-vps-route");
  state.operationBusy = true;
  element("openai-vps-route").click();
  assert.equal(element("chatgpt-setup").hidden, true);
});

test("Check the server works in every ChatGPT account state and leads once the account needs nothing more", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("const planReady =");
  const end = script.indexOf("async function refreshAuthStatus(", start);
  assert.ok(start >= 0 && end > start);
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, { textContent: "", hidden: true, disabled: true,
      classList: { toggle(_name, on) { this.on = on; } } });
    return nodes.get(id);
  };
  let usageLimited = false;
  let preview = false;
  const render = vm.runInNewContext(`${script.slice(start, end)}; renderAuthStatus`, {
    element, accountUiState, siwc: { isPreview: () => preview, isUsageLimited: () => usageLimited },
  });
  const next = element("signin-next");
  const title = (account) => { render(account); return element("auth-title").textContent; };
  const readyTitle = title(siwcAccount);
  assert.equal(next.disabled, false);
  assert.equal(next.classList.on, true);

  const signedOutTitle = title(null);
  for (const [name, account, leads] of [
    ["no account", null, false],
    ["signed out", { ...siwcAccount, session: "signed-out" }, false],
    ["expired", { ...siwcAccount, session: "reauthorize" }, false],
    ["no plan permission", { ...siwcAccount, planPermission: "not-granted", planEnabled: false }, false],
    ["paused", { ...siwcAccount, planEnabled: false }, false],
    ["unread plan notice", { ...siwcAccount, needsPlanWelcome: true }, false],
    ["unfinished transfer", { ...siwcAccount, ownership: "handoff-pending" }, false],
    ["used by an installation", { ...siwcAccount, ownership: "transferred" }, true],
  ]) {
    assert.notEqual(title(account), readyTitle, `${name} is not reported as plan ready`);
    assert.equal(next.disabled, false, `an installed server can be checked with ${name}`);
    assert.equal(next.classList.on, leads, name);
  }
  assert.notEqual(title({ ...siwcAccount, needsPlanWelcome: true }), signedOutTitle, "an unconfirmed plan is not reported as signed out");
  assert.match(element("auth-detail").textContent, /choose Got it/u);

  usageLimited = true;
  assert.notEqual(title(siwcAccount), readyTitle, "a usage limit is not reported as plan ready");
  assert.equal(next.disabled, false);
  assert.equal(next.classList.on, false);

  usageLimited = false;
  preview = true;
  render(null);
  assert.equal(next.disabled, true, "a preview without an account has no server to check");
});

test("fingerprint check validates address and port before unlocking authentication", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf('element("fingerprint-button").addEventListener');
  const end = script.indexOf('element("host").addEventListener("input"', start);
  const nodes = new Map();
  const focus = [];
  const document = { activeElement: null };
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, {
      value: "", checked: false, disabled: true, hidden: true, attributes: new Map([["aria-describedby", `${id}-hint`]]),
      valid: true, addEventListener(name, handler) { this[name] = handler; },
      checkValidity() { return this.valid; },
      reportValidity() { this.reported = true; },
      getAttribute(name) { return this.attributes.get(name) ?? null; },
      setAttribute(name, value) { this.attributes.set(name, value); },
      removeAttribute(name) { this.attributes.delete(name); },
      focus() { focus.push(id); document.activeElement = this; }, scrollIntoView() {},
    });
    return nodes.get(id);
  };
  const calls = [];
  const state = { fingerprint: null, operationBusy: false, operationOwner: 0 };
  const context = {
    document, element, state, clearError() {}, invalidateReviewedPlan() {}, clearFieldError, clearConnectFindings() {},
    supportsServerHosting: () => true,
    runOperation: async (button, _label, work) => {
      state.operationOwner++;
      document.activeElement = element("operation-progress");
      try { return await work(); }
      finally { document.activeElement = button; }
    },
    api: async (path, options) => {
      calls.push([path, options.body]);
      return { fingerprint: rootIdentity.fingerprint };
    },
    focusVisible: input => { input.focus(); input.scrollIntoView(); },
    setCredentialInputsEnabled: enabled => {
      element("username").disabled = !enabled;
      element("ssh-authentication").disabled = !enabled;
    },
    sshAuthentication: { sync({ trusted }) { element("password").disabled = !trusted; } },
    setMessage() {}, showError(error) { throw error; },
  };
  const resetStart = script.indexOf("function resetFingerprint()");
  const resetEnd = script.indexOf("\nfunction handleVpsConnectionInput", resetStart);
  vm.runInNewContext(`${script.slice(resetStart, resetEnd)}\n${script.slice(start, end)}`, context);
  element("host").value = "new.example";
  element("port").value = "0";
  element("port").valid = false;
  await element("fingerprint-button").click({ currentTarget: element("fingerprint-button") });
  assert.equal(calls.length, 0);
  assert.equal(element("port").reported, true);
  assert.equal(focus.at(-1), "port");
  assert.equal(element("port").getAttribute("aria-invalid"), "true");
  element("port").value = "22";
  element("port").valid = true;
  await element("fingerprint-button").click({ currentTarget: element("fingerprint-button") });
  assert.equal(calls[0][0], "/api/ssh/fingerprint");
  assert.equal(element("port").getAttribute("aria-invalid"), null);
  assert.equal(element("port").getAttribute("aria-describedby"), "port-hint");
  assert.equal(element("fingerprint-box").hidden, false);
  assert.equal(focus.at(-1), "fingerprint-confirm");
  assert.equal(element("username").disabled, true);
  element("fingerprint-confirm").checked = true;
  element("fingerprint-confirm").change({ currentTarget: element("fingerprint-confirm") });
  assert.equal(element("username").disabled, false);
  assert.equal(element("ssh-authentication").disabled, false);
  element("fingerprint-confirm").checked = false;
  element("fingerprint-confirm").change({ currentTarget: element("fingerprint-confirm") });
  assert.equal(element("username").disabled, true);
});

test("wizard errors and completed cancellation move focus to visible recovery controls", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const errorStart = script.indexOf("function showError(");
  const errorEnd = script.indexOf("function clearError(", errorStart);
  const stopStart = script.indexOf("function setOAuthStopControlVisible(");
  const stopEnd = script.indexOf("function blockOAuthRetry(", stopStart);
  const focused = [];
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: id === "operation-progress", disabled: false, dataset: {},
      textContent: "Stop ChatGPT sign-in",
      setAttribute() {},
      removeAttribute() {},
      focus() { focused.push(id); }, scrollIntoView() {},
    });
    return elements.get(id);
  };
  const state = { oauthCancellationMessage: "Sign-in stopped", operationBusy: false, oauthRetryBlocked: false };
  const document = { activeElement: null };
  const ui = vm.runInNewContext(`
    function focusVisible(target) { target.focus({ preventScroll: true }); target.scrollIntoView(); }
    ${script.slice(errorStart, errorEnd)}
    ${script.slice(stopStart, stopEnd)}
    ({ showError, setOAuthStopControlVisible, finishOAuthCancellation });`, {
    element, state, document, markRejectedField, showErrorNext() {},
    errorMessage: element("global-error-text"), errorBox: element("global-error"),
    setMessage: text => { element("global-message-text").textContent = text; },
  });
  ui.showError(new Error("connection failed"));
  assert.equal(element("global-error").hidden, false);
  assert.equal(focused.at(-1), "global-error");
  element("global-error").hidden = true;
  document.activeElement = element("stop-login-button");
  element("operation-progress").hidden = false;
  ui.setOAuthStopControlVisible(false);
  assert.equal(focused.at(-1), "operation-progress");
  element("operation-progress").hidden = true;
  ui.finishOAuthCancellation();
  assert.equal(element("global-message-text").textContent, "Sign-in stopped");
  assert.equal(focused.at(-1), "login-button");
  state.oauthCancellationMessage = "Stopped again";
  state.oauthRetryBlocked = true;
  ui.finishOAuthCancellation();
  assert.equal(focused.at(-1), "login-button");
});

test("server-rejected connection fields are marked invalid until the person edits them", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const errorStart = script.indexOf("function showError(");
  const errorEnd = script.indexOf("function clearError(", errorStart);
  const inputStart = script.indexOf('for (const id of ["host", "port", "username"])');
  const inputEnd = script.indexOf('element("password").addEventListener("input"', inputStart);
  assert.ok(errorStart >= 0 && errorEnd > errorStart && inputStart >= 0 && inputEnd > inputStart);
  const nodes = new Map();
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, {
      hidden: true, textContent: "", listeners: new Map(),
      attributes: new Map([["aria-describedby", `${id}-hint`]]),
      label: { host: "Server address", port: "Connection port" }[id],
      closest() { return this.label ? { querySelector: () => ({ textContent: this.label }) } : null; },
      getAttribute(name) { return this.attributes.get(name) ?? null; },
      setAttribute(name, value) { this.attributes.set(name, value); },
      removeAttribute(name) { this.attributes.delete(name); },
      addEventListener(name, listener) { this.listeners.set(name, listener); },
      focus() {}, scrollIntoView() {},
    });
    return nodes.get(id);
  };
  const ui = vm.runInNewContext(`
    function focusVisible(target) { target.focus({ preventScroll: true }); target.scrollIntoView(); }
    ${script.slice(errorStart, errorEnd)}
    ${script.slice(inputStart, inputEnd)}
    ({ showError });`, {
    element, markRejectedField, clearFieldError, showErrorNext() {},
    errorMessage: element("global-error-text"), errorBox: element("global-error"),
  });
  const described = id => element(id).getAttribute("aria-describedby");

  ui.showError(new Error("Connection refused."));
  assert.equal(element("host").getAttribute("aria-invalid"), null);
  ui.showError(new Error("Hostname is invalid."));
  assert.equal(element("host").getAttribute("aria-invalid"), "true");
  assert.equal(described("host"), "host-hint global-error-text");
  assert.equal(element("global-error-text").textContent, "Server address is invalid.");
  ui.showError(new Error("Port is invalid."));
  assert.equal(element("port").getAttribute("aria-invalid"), "true");
  assert.equal(element("global-error-text").textContent, "Connection port is invalid.");
  element("host").listeners.get("input")();
  assert.equal(element("host").getAttribute("aria-invalid"), null);
  assert.equal(described("host"), "host-hint");
  assert.equal(element("port").getAttribute("aria-invalid"), "true");
});

test("a running setup operation marks the step panel busy and leaves the progress rail free", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("const OPERATION_INTERACTIVE_SELECTOR");
  const end = script.indexOf("\nfunction showStep(step)", start);
  assert.ok(start >= 0 && end > start);
  const nodes = new Map();
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, {
      id, hidden: id === "operation-progress", textContent: "", dataset: {},
      attributes: new Map(id === "setup-steps" ? [["aria-busy", "false"]] : []),
      children: [],
      setAttribute(name, value) { this.attributes.set(name, value); },
      getAttribute(name) { return this.attributes.get(name) ?? null; },
      removeAttribute(name) { this.attributes.delete(name); },
      focus() {},
      querySelectorAll() { return []; },
    });
    return nodes.get(id);
  };
  const progress = element("operation-progress");
  const steps = element("setup-steps");
  const main = element("main-content");
  progress.parent = element("setup-rail");
  steps.parent = main;
  const state = { operationBusy: false, operationOwner: 0, step: 2, fingerprint: null };
  const ui = vm.runInNewContext(`
    ${script.slice(start, end)}
    ({ startOperation, stopOperation });`, {
    element, state, document: {
      body: { dataset: {} },
      activeElement: element("review-button"),
      querySelectorAll: () => [],
      addEventListener() {},
    },
    focusVisible() {},
    sshAuthentication: { sync() {} },
    setCredentialInputsEnabled() {},
    updateStepNavigation() {},
    MutationObserver: class { observe() {} disconnect() {} },
    window: { setInterval() { return 1; }, clearInterval() {} },
  });
  assert.equal(ui.startOperation(element("review-button"), "Preparing plan…"), true);
  assert.equal(steps.getAttribute("aria-busy"), "true");
  assert.equal(main.getAttribute("aria-busy"), null);
  assert.equal(progress.getAttribute("aria-busy"), null);
  assert.equal(progress.parent.getAttribute("aria-busy"), null);
  ui.stopOperation(element("review-button"), state.operationOwner);
  assert.equal(steps.getAttribute("aria-busy"), "false");
  assert.equal(main.getAttribute("aria-busy"), null);
});

test("VPS Assistant result validation executes before any result DOM mutation", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const functionStart = script.indexOf("const ASSISTANT_SANDBOX_IMAGE");
  const functionEnd = script.indexOf("async function loadNetworks", functionStart);
  assert.ok(functionStart >= 0 && functionEnd > functionStart);

  const elements = new Map(
    [
      "assistant-result-sandbox-url",
      "assistant-result-searxng-row",
      "assistant-result-searxng-url",
      "assistant-result-settings",
      "assistant-result-key-note",
    ].map((id) => [id, { hidden: false, textContent: "unchanged" }]),
  );
  const assistantUi = vm.runInNewContext(
    `const element = (id) => document.getElementById(id);
     ${script.slice(functionStart, functionEnd)}
     ({ validateAssistantInstallResult, renderAssistantResult });`,
    {
      document: {
        getElementById(id) {
          return elements.get(id) ?? null;
        },
      },
    },
  );
  const sandboxUrl = `http://relmio-ai-sandbox-${"a".repeat(32)}:8080`;
  const searxngUrl = `http://relmio-ai-searxng-${"b".repeat(32)}:8080`;
  const sandboxImage =
    "ghcr.io/n8n-io/n8n-sandbox-service-sandbox:1.1.0@sha256:16f62fb90a4ce61ef74925f62ea76bb11eb2a5598888b7c0651100c7944ed2d8";
  const sandboxApiKey = "A".repeat(43);
  const settingsFor = ({ key, searchUrl } = {}) => ({
    N8N_INSTANCE_AI_SANDBOX_ENABLED: "true",
    N8N_INSTANCE_AI_SANDBOX_PROVIDER: "n8n-sandbox",
    N8N_INSTANCE_AI_SANDBOX_IMAGE: sandboxImage,
    N8N_SANDBOX_SERVICE_URL: sandboxUrl,
    ...(key ? { N8N_SANDBOX_SERVICE_API_KEY: key } : {}),
    ...(searchUrl ? { N8N_INSTANCE_AI_SEARXNG_URL: searchUrl } : {}),
  });

  const installed = assistantUi.renderAssistantResult({
    deploymentMode: "installed",
    includeSearxng: true,
    n8nSettings: settingsFor({ key: sandboxApiKey, searchUrl: searxngUrl }),
    sandboxUrl,
    searxngUrl,
  });
  assert.equal(installed.includeSearxng, true);
  assert.equal(elements.get("assistant-result-searxng-row").hidden, false);
  assert.equal([...elements.values()].filter(el => el.textContent.includes(sandboxApiKey)).length, 1);
  assert.ok(elements.get("assistant-result-settings").textContent.includes(`N8N_SANDBOX_SERVICE_API_KEY=${sandboxApiKey}`));

  assistantUi.renderAssistantResult({
    deploymentMode: "updated",
    includeSearxng: false,
    n8nSettings: settingsFor(),
    sandboxUrl,
  });
  assert.equal(elements.get("assistant-result-searxng-row").hidden, true);
  assert.ok([...elements.values()].every(el => !el.textContent.includes(sandboxApiKey)));

  const beforeInvalid = [...elements].map(([id, value]) => [
    id,
    { hidden: value.hidden, textContent: value.textContent },
  ]);
  assert.throws(
    () =>
      assistantUi.renderAssistantResult({
        deploymentMode: "updated",
        includeSearxng: false,
        n8nSettings: { ...settingsFor(), UNREVIEWED_SETTING: "unsafe" },
        sandboxUrl,
      }),
    /invalid n8n settings/u,
  );
  assert.deepEqual(
    [...elements].map(([id, value]) => [
      id,
      { hidden: value.hidden, textContent: value.textContent },
    ]),
    beforeInvalid,
  );
  assert.throws(
    () =>
      assistantUi.validateAssistantInstallResult({
        deploymentMode: "installed",
        includeSearxng: false,
        n8nSettings: settingsFor({ key: "short" }),
        sandboxUrl,
      }),
    /invalid Assistant result/u,
  );
  assert.throws(
    () =>
      assistantUi.validateAssistantInstallResult({
        deploymentMode: "updated",
        includeSearxng: false,
        n8nSettings: settingsFor(),
        sandboxUrl: "https://example.test/sandbox",
      }),
    /invalid Code Sandbox URL/u,
  );
});

test("wizard session rejects query capabilities and reads only clean-entry history state", () => {
  const sessionToken = "A".repeat(43);
  const replacements = [];
  const browserWindow = {
    history: {
      state: { relmioWizardSession: "B".repeat(43), unrelated: true },
      replaceState(nextState, title, pathname) {
        this.state = nextState;
        replacements.push({ nextState, title, pathname });
      },
    },
    location: {
      hash: "#dashboard-overview",
      pathname: "/local",
      search: `?session=${sessionToken}`,
    },
  };

  assert.equal(readWizardSession(browserWindow), "B".repeat(43));
  assert.deepEqual(browserWindow.history.state, {
    relmioWizardSession: "B".repeat(43),
  });
  assert.deepEqual(JSON.parse(JSON.stringify(replacements.at(-1))), {
    nextState: { relmioWizardSession: "B".repeat(43) },
    title: "",
    pathname: "/local#dashboard-overview",
  });
});

test("wizard session rejects malformed query capabilities and sanitizes history state", () => {
  const sessionToken = "C".repeat(43);

  for (const search of [
    `?session=${sessionToken}&extra=1`,
    `?extra=1&session=${sessionToken}`,
    `?session=${sessionToken.slice(0, 42)}`,
    `?session=${sessionToken}%20`,
    `?session=${"!".repeat(43)}`,
  ]) {
    const browserWindow = {
      history: {
        state: null,
        replaceState(nextState, title, pathname) {
          this.state = nextState;
          assert.equal(title, "");
          assert.equal(pathname, "/assistant");
        },
      },
      location: { hash: "", pathname: "/assistant", search },
    };

    assert.equal(readWizardSession(browserWindow), null, search);
    assert.equal(browserWindow.history.state, null, search);
  }

  const browserWindow = {
    history: {
      state: { relmioWizardSession: sessionToken, unrelated: true },
      replaceState(nextState) {
        this.state = nextState;
      },
    },
    location: { hash: "", pathname: "/", search: "" },
  };
  assert.equal(readWizardSession(browserWindow), sessionToken);
  assert.deepEqual(browserWindow.history.state, {
    relmioWizardSession: sessionToken,
  });

  browserWindow.history.state = { relmioWizardSession: 42 };
  assert.equal(readWizardSession(browserWindow), null);
  assert.equal(browserWindow.history.state, null);
});

test("a wizard link can ask the next page for one view, once, and only by a short name", () => {
  const sessionToken = "I".repeat(43);
  const pushes = [];
  const browserWindow = {
    history: {
      state: null,
      pushState(state, _title, path) { this.state = state; pushes.push([state, path]); },
      replaceState(state) { this.state = state; },
    },
    scrollY: 540, scrollTo(_x, y) { this.scrollY = y; },
    location: { pathname: "/local", hash: "", reload() {} },
  };
  let click;
  const link = { dataset: { wizardIntent: "local-n8n-stack" }, setAttribute() {}, addEventListener(_name, handler) { click = handler; } };
  bindWizardNavigation(link, "/local", sessionToken, browserWindow);
  click({ button: 0, preventDefault() {} });
  assert.equal(browserWindow.scrollY, 0);
  assert.deepEqual(pushes.at(-1), [{ relmioWizardSession: sessionToken, relmioWizardIntent: "local-n8n-stack" }, "/local"]);
  // The next page reads it once; its history entry keeps only the session, so a reload repeats nothing.
  assert.equal(readWizardSession(browserWindow), sessionToken);
  assert.deepEqual(browserWindow.history.state, { relmioWizardSession: sessionToken });
  assert.equal(takeWizardIntent(), "local-n8n-stack");
  assert.equal(takeWizardIntent(), null);
  readWizardSession(browserWindow);
  assert.equal(takeWizardIntent(), null);
  // Anything but a short name never travels, and never arrives.
  link.dataset.wizardIntent = "../hosting?debug=1";
  click({ button: 0, preventDefault() {} });
  assert.deepEqual(pushes.at(-1)[0], { relmioWizardSession: sessionToken });
  browserWindow.history.state = { relmioWizardSession: sessionToken, relmioWizardIntent: "<b>choose</b>" };
  readWizardSession(browserWindow);
  assert.equal(takeWizardIntent(), null);
  // Without a session there is no intent either.
  browserWindow.history.state = { relmioWizardIntent: "choose" };
  assert.equal(readWizardSession(browserWindow), null);
  assert.equal(takeWizardIntent(), null);
});

test("fragment navigation preserves the session across reload and back-forward entries", () => {
  const sessionToken = "H".repeat(43);
  const listeners = new Map();
  const browserWindow = {
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    history: {
      state: { relmioWizardSession: sessionToken },
      replaceState(nextState, title, path) {
        this.state = nextState;
        this.lastReplacement = { nextState, title, path };
      },
    },
    location: { hash: "", pathname: "/local", search: "" },
  };

  assert.equal(readWizardSession(browserWindow), sessionToken);
  assert.equal(typeof listeners.get("hashchange"), "function");

  browserWindow.location.hash = "#dashboard-activity";
  browserWindow.history.state = null;
  listeners.get("hashchange")();
  assert.deepEqual(browserWindow.history.state, {
    relmioWizardSession: sessionToken,
  });
  assert.equal(
    readWizardSession({
      history: browserWindow.history,
      location: browserWindow.location,
    }),
    sessionToken,
  );

  browserWindow.location.hash = "";
  browserWindow.history.state = null;
  listeners.get("hashchange")();
  assert.deepEqual(browserWindow.history.lastReplacement, {
    nextState: { relmioWizardSession: sessionToken },
    title: "",
    path: "/local",
  });
});

test("browser transfer bootstrap clears window.name before exchange and stores only the returned session", async () => {
  const script = await readFile("src/ui/session-bootstrap.js", "utf8");
  const transferId = "T".repeat(43);
  const secret = "S".repeat(43);
  const sessionToken = "W".repeat(43);
  const calls = [];
  const replacements = [];
  let resolveTransfer;
  const browserWindow = {
    name: `relmio-v1.${transferId}.${secret}`,
    location: { hash: "", pathname: "/local", search: "" },
    history: {
      replaceState(nextState, title, path) {
        replacements.push({ nextState, title, path });
      },
    },
  };
  browserWindow.window = browserWindow;
  const context = vm.createContext({
    window: browserWindow,
    fetch: (...args) => {
      assert.equal(browserWindow.name, "");
      calls.push(args);
      return new Promise((resolve) => { resolveTransfer = resolve; });
    },
    JSON,
    Promise,
  });

  vm.runInContext(script, context);
  assert.equal(browserWindow.name, "");
  assert.equal(calls.length, 1);
  browserWindow.location.hash = "#dashboard";
  browserWindow.history.state = null;
  resolveTransfer({
    ok: true,
    async json() { return { sessionToken }; },
  });
  await browserWindow.__relmioWizardSessionReady;
  assert.equal(calls[0][0], "/__relmio/browser/transfer");
  assert.deepEqual(JSON.parse(calls[0][1].body), {
    route: "/local",
    transferId,
    secret,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(replacements.at(-1))), {
    nextState: { relmioWizardSession: sessionToken },
    title: "",
    path: "/local#dashboard",
  });
});

test("browser transfer bootstrap clears malformed window.name without making a request", async () => {
  const script = await readFile("src/ui/session-bootstrap.js", "utf8");
  for (const name of ["", "other", `relmio-v1.${"A".repeat(43)}.short`]) {
    let requests = 0;
    const browserWindow = {
      name,
      location: { hash: "", pathname: "/local", search: "" },
      history: { replaceState() {} },
    };
    browserWindow.window = browserWindow;
    vm.runInContext(script, vm.createContext({
      window: browserWindow,
      fetch: async () => { requests += 1; },
      JSON,
      Promise,
    }));
    assert.equal(browserWindow.name, "");
    await browserWindow.__relmioWizardSessionReady;
    assert.equal(requests, 0);
  }
});

test("history restores the matching wizard document and never resumes a cached credential screen", () => {
  const listeners = new Map();
  let reloads = 0;
  const browserWindow = {
    addEventListener(type, listener) { listeners.set(type, listener); },
    history: {
      state: { relmioWizardSession: "H".repeat(43) },
      replaceState(state) { this.state = state; },
    },
    location: { pathname: "/supergrok-vps", hash: "", reload() { reloads++; } },
  };
  readWizardSession(browserWindow);
  listeners.get("popstate")();
  listeners.get("pageshow")({ persisted: false });
  assert.equal(reloads, 0);
  browserWindow.location.pathname = "/";
  listeners.get("popstate")();
  assert.equal(reloads, 1);
  listeners.get("pageshow")({ persisted: true });
  assert.equal(reloads, 2);
  assert.deepEqual(browserWindow.history.state, { relmioWizardSession: "H".repeat(43) });
});

test("wizard navigation keeps the capability in same-tab history and all link URLs token-free", () => {
  const sessionToken = "D".repeat(43);
  const listeners = new Map();
  const attributes = new Map();
  const link = {
    target: "",
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    setAttribute(name, value) {
      attributes.set(name, value);
    },
  };
  const pushed = [];
  let reloads = 0;
  const browserWindow = {
    history: {
      pushState(nextState, title, pathname) {
        pushed.push({ nextState, title, pathname });
      },
    },
    location: {
      reload() {
        reloads += 1;
      },
    },
  };

  bindWizardNavigation(link, "/local", sessionToken, browserWindow);
  assert.equal(link.getAttribute("href"), "/local");
  assert.doesNotMatch(link.getAttribute("href"), /session|[?]/u);

  let prevented = false;
  listeners.get("click")({
    altKey: false,
    button: 0,
    ctrlKey: false,
    defaultPrevented: false,
    metaKey: false,
    preventDefault() {
      prevented = true;
    },
    shiftKey: false,
  });
  assert.equal(prevented, true);
  assert.deepEqual(pushed, [{
    nextState: { relmioWizardSession: sessionToken },
    title: "",
    pathname: "/local",
  }]);
  assert.equal(reloads, 1);

  for (const override of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ]) {
    prevented = false;
    listeners.get("click")({
      altKey: false,
      button: 0,
      ctrlKey: false,
      defaultPrevented: false,
      metaKey: false,
      preventDefault() {
        prevented = true;
      },
      shiftKey: false,
      ...override,
    });
    assert.equal(prevented, false);
  }
  link.target = "_blank";
  listeners.get("click")({
    altKey: false,
    button: 0,
    ctrlKey: false,
    defaultPrevented: false,
    metaKey: false,
    preventDefault() {
      prevented = true;
    },
    shiftKey: false,
  });
  assert.equal(pushed.length, 1);
  assert.equal(reloads, 1);
});

test("private wizard capability stays out of URLs and persistent browser storage", async () => {
  for (const path of ["src/ui/app.js", "src/ui/assistant.js", "src/ui/session.js"]) {
    const script = await readFile(path, "utf8");
    assert.doesNotMatch(script, /[?]session=/u);
    assert.doesNotMatch(
      script,
      /\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|document\.cookie/u,
    );
  }
});


test("VPS reload rehydrates and completes the server-owned pending OAuth attempt", async () => {
  const app = await readFile("src/ui/app.js", "utf8");
  const start = app.indexOf("async function recoverPendingOAuthAttempt()");
  const end = app.indexOf("\nasync function initializeVpsWizard()", start);
  assert.ok(start >= 0 && end > start, "missing OAuth reload recovery boundary");
  const source = app.slice(start, end);
  const calls = [];
  const state = {
    oauthAttemptId: null,
    oauthCancellationMessage: "",
    oauthLoginGeneration: 4,
    oauthLoginWindow: null,
    oauthRetryBlocked: false,
  };
  const loginLink = {
    hidden: false,
    removeAttribute(name) {
      calls.push(["remove-attribute", name]);
    },
  };
  const context = {
    state,
    siwc: { async authorized() { calls.push(["authorized"]); return siwcAccount; } },
    async api(path) {
      calls.push(["api", path]);
      if (path === "/api/oauth/status") {
        return { attemptId: "a1b2c3d4-1234", status: "pending" };
      }
      throw new Error(`Unexpected path: ${path}`);
    },
    blockOAuthRetry() {
      calls.push(["block-retry"]);
    },
    selectChatGptSetup() {},
    finishOAuthCancellation() {},
    element(id) {
      assert.equal(id, "login-link");
      return loginLink;
    },
    renderAuthStatus(status, options) {
      calls.push(["render-auth", status.registrationId, options.fresh]);
    },
    async runOperation(trigger, label, work, options) {
      calls.push(["operation", trigger, label, options.allowedSelector]);
      return work();
    },
    setMessage(message) {
      calls.push(["message", message]);
    },
    setOAuthStopControlVisible(visible) {
      calls.push(["stop-visible", visible]);
    },
    updateOperationLabel(label) {
      calls.push(["operation-label", label]);
    },
    showError(error) {
      calls.push(["error", error.message]);
    },
    validateOAuthAttemptId(value) {
      calls.push(["validate-attempt", value]);
      return value;
    },
    async waitForSignIn(_api, attemptId) {
      calls.push(["wait", attemptId]);
    },
    OPERATION_ALLOWED_SELECTOR: "#login-link, #stop-login-button",
  };
  const recoverPendingOAuthAttempt = vm.runInNewContext(
    `${source}; recoverPendingOAuthAttempt`,
    context,
    { filename: "vps-oauth-reload-recovery.vm.js", timeout: 1_000 },
  );

  assert.equal(await recoverPendingOAuthAttempt(), true);
  assert.equal(state.oauthLoginGeneration, 5);
  assert.equal(state.oauthAttemptId, null);
  assert.equal(loginLink.hidden, true);
  assert.deepEqual(
    calls.filter(([name]) => !["operation", "message", "operation-label"].includes(name)),
    [
      ["api", "/api/oauth/status"],
      ["validate-attempt", "a1b2c3d4-1234"],
      ["remove-attribute", "href"],
      ["stop-visible", true],
      ["wait", "a1b2c3d4-1234"],
      ["authorized"],
      ["render-auth", siwcAccount.registrationId, true],
      ["stop-visible", false],
    ],
  );
  assert.doesNotMatch(
    JSON.stringify(state),
    /authorizationUrl|credential|password/iu,
  );
});

test("the route finder shows the setup for each pair of answers and keeps every setup one press away", async () => {
  const html = await readFile("src/ui/index.html", "utf8");
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("const FINDER_SERVER_ROUTES");
  const end = script.indexOf("\nfunction focusVisible(", start);
  assert.ok(start >= 0 && end > start);
  const cards = [...html.slice(html.indexOf('id="setup-other-routes"'), html.indexOf('id="hosting-options-link"'))
    .matchAll(/<div class="setup-route">\s*<(?:a|button) id="([^"]+)"/gu)].map(([, id]) => id);
  assert.deepEqual(cards, ["openai-vps-route", "vps-supergrok-start", "claude-key-route", "vps-claude-start",
    "vps-local-model-start", "local-endpoint-link"]);
  // The Claude companion's notice lives in its route block, which moves as one piece.
  const claudeBlock = html.slice(html.indexOf('id="vps-claude-start"'), html.indexOf('<div class="setup-route">', html.indexOf('id="vps-claude-start"')));
  assert.match(claudeBlock, /Not affiliated with or endorsed by Anthropic/u);

  const list = id => ({ id, children: [], cloneNode: () => list(id), replaceWith(node) { nodes.set(id, node); }, append(...items) {
    for (const item of items) {
      item.parent?.children.splice(item.parent.children.indexOf(item), 1);
      item.parent = this;
      this.children.push(item);
    }
  } });
  const other = list("setup-other-routes");
  const match = list("setup-match-routes");
  const blocks = cards.map(card => ({ card, parent: null }));
  other.append(...blocks);
  const nodes = new Map([["setup-other-routes", other], ["setup-match-routes", match], ["setup-match", { hidden: true }],
    ["setup-other-summary", { textContent: "All setups" }],
    ...blocks.map(block => [block.card, { closest: selector => (selector === ".setup-route" ? block : null) }])]);
  const answers = {};
  const messages = [];
  const localEndpointLink = { dataset: { wizardIntent: "choose" } };
  const render = vm.runInNewContext(`${script.slice(start, end)}; renderRouteFinder;`, {
    element: id => nodes.get(id),
    localEndpointLink,
    setMessage: text => messages.push(text),
    document: {
      querySelector(selector) {
        const name = /name="(finder-[a-z0-9]+)"/u.exec(selector)?.[1];
        return answers[name] ? { value: answers[name] } : null;
      },
      querySelectorAll: () => [],
    },
  });
  const shown = () => nodes.get("setup-match-routes").children.map(block => block.card);
  const expected = {
    server: { chatgpt: ["openai-vps-route"], claude: ["claude-key-route", "vps-claude-start"],
      supergrok: ["vps-supergrok-start"], "local-model": ["vps-local-model-start"] },
    computer: { chatgpt: ["local-endpoint-link"], claude: ["claude-key-route", "local-endpoint-link"],
      supergrok: ["local-endpoint-link"], "local-model": ["local-endpoint-link"] },
  };
  expected.none = expected.computer;
  // The This computer card asks the local page for its chooser, on the setup the answers point at.
  const intents = {
    server: { chatgpt: "choose", claude: "choose", supergrok: "choose", "local-model": "choose" },
    computer: { chatgpt: "n8n-openai-oauth", claude: "n8n-claude-oauth", supergrok: "n8n-supergrok-oauth", "local-model": "n8n-local-model" },
    none: { chatgpt: "local-n8n-stack", claude: "local-n8n-stack", supergrok: "local-n8n-stack", "local-model": "local-n8n-stack" },
  };
  assert.match(html, /<a id="local-endpoint-link"[^>]*data-wizard-intent="choose"/u, "before any answer, the card opens the chooser");
  for (const [where, byAi] of Object.entries(expected)) {
    for (const [ai, ids] of Object.entries(byAi)) {
      Object.assign(answers, { "finder-n8n": where, "finder-ai": ai });
      render();
      assert.deepEqual(shown(), ids, `${where} + ${ai}`);
      assert.equal(nodes.get("setup-match").hidden, false);
      assert.equal(nodes.get("setup-other-summary").textContent, "Other setups");
      assert.equal(localEndpointLink.dataset.wizardIntent, intents[where][ai], `${where} + ${ai}`);
      // Every setup stays reachable exactly once: the match first, the rest under Other setups.
      assert.deepEqual([...shown(), ...other.children.map(block => block.card)].sort(), [...cards].sort(), `${where} + ${ai}`);
      assert.deepEqual(other.children.map(block => block.card), cards.filter(card => !ids.includes(card)), "Other setups keeps its order");
    }
  }
  // One answer is not enough to pick a setup, so every card goes back under All setups.
  delete answers["finder-ai"];
  render();
  assert.deepEqual(shown(), []);
  assert.deepEqual(other.children.map(block => block.card), cards);
  assert.equal(nodes.get("setup-match").hidden, true);
  assert.equal(nodes.get("setup-other-summary").textContent, "All setups");
  assert.ok(messages.includes("Matches your answers: Claude with your own API key or Claude on my server."), messages.join("\n"));
});

test("ordinary OAuth startup failure leaves route choices available", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("async function recoverPendingOAuthAttempt()");
  const end = script.indexOf("async function initializeVpsWizard()", start);
  const routeStart = script.indexOf("function focusVisible(");
  const routeEnd = script.indexOf('element("openai-vps-route").addEventListener', routeStart);
  const nodes = new Map([
    ["setup-choices", { hidden: false }],
    ["chatgpt-setup", { hidden: true }],
    ["openai-vps-route", { setAttribute() {} }],
  ]);
  const state = { step: 1, oauthLoginGeneration: 0, oauthCancellationMessage: "" };
  const errors = [];
  const recover = vm.runInNewContext(`
    ${script.slice(routeStart, routeEnd)}
    ${script.slice(start, end)}
    recoverPendingOAuthAttempt;`, {
    state, element: id => nodes.get(id),
    async runOperation(_trigger, _label, work) { return work(); },
    async api() { throw new Error("Startup status unavailable"); },
    showError(error) { errors.push(error.message); },
    finishOAuthCancellation() {},
    OPERATION_ALLOWED_SELECTOR: "#login-link, #stop-login-button",
  });
  assert.equal(await recover(), true);
  assert.deepEqual(errors, ["Startup status unavailable"]);
  assert.equal(nodes.get("setup-choices").hidden, false);
  assert.equal(nodes.get("chatgpt-setup").hidden, true);
});

test("copy success survives the browser clearing event.currentTarget", async () => {
  const app = await readFile("src/ui/app.js", "utf8");
  const functionStart = app.indexOf("function createCopyClickHandler(");
  const functionEnd = app.indexOf("const handleCopyClick", functionStart);

  assert.notEqual(functionStart, -1);
  assert.notEqual(functionEnd, -1);

  const functionSource = app.slice(functionStart, functionEnd).trimEnd();
  const createCopyClickHandler = vm.runInNewContext(
    `${functionSource}; createCopyClickHandler`,
  );
  const button = { dataset: { copyLabel: "Base URL" } };
  const event = { currentTarget: button };
  const calls = [];
  const handler = createCopyClickHandler({
    copyValueFor(copyButton) {
      assert.equal(copyButton, button);
      return "http://n8n-openai-oauth:10531/v1";
    },
    clearError() {
      calls.push("clear-error");
    },
    async copyText(value) {
      calls.push(["copy", value]);
      await Promise.resolve();
    },
    flashCopied(copyButton) {
      calls.push(["flash", copyButton]);
    },
    setMessage(message) {
      calls.push(["message", message]);
    },
    showError(error) {
      calls.push(["error", error.message]);
    },
  });

  const completion = handler(event);
  event.currentTarget = null;
  await completion;

  assert.deepEqual(calls.slice(0, 3), [
    "clear-error",
    ["copy", "http://n8n-openai-oauth:10531/v1"],
    ["flash", button],
  ]);
  assert.equal(calls[3]?.[0], "message");
});

test("OpenAI VPS continuation reuses a verified connection before requesting SSH", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("async function continueWithOpenAiVps()");
  const end = script.indexOf('\nelement("signin-next").addEventListener', start);
  assert.ok(start >= 0 && end > start);
  const calls = [];
  let discovery = { discovery: { containers: [{ name: "n8n" }] }, networks: { networks: ["private"] } };
  const continuation = vm.runInNewContext(
    `${script.slice(start, end)}; continueWithOpenAiVps;`,
    {
      sshSession: { async adoptCurrent() {} },
      clearError() {
        calls.push("clear-error");
      },
      discover: async () => {
        calls.push("discover");
        if (discovery instanceof Error) throw discovery;
        return discovery;
      },
      element(id) {
        assert.equal(id, "signin-next");
        return { id };
      },
      renderDiscovery(result) {
        calls.push(["render", result]);
      },
      async runOperation(trigger, label, work, options) {
        calls.push(["operation", trigger.id, label, options.progressNote]);
        return work();
      },
      setMessage(message) {
        calls.push(["message", message]);
      },
      showError(error) {
        calls.push(["error", error.message]);
      },
      showStep(step) {
        calls.push(["step", step]);
      },
    },
    { filename: "openai-vps-continuation.vm.js", timeout: 1_000 },
  );

  await continuation();
  assert.equal(calls.filter(([name]) => name === "operation").length, 1);
  assert.ok(calls.some(([name]) => name === "render"));
  assert.equal(calls.some(([name]) => name === "step"), false);

  calls.length = 0;
  discovery = new Error("Connect to the VPS first.");
  await continuation();
  assert.ok(calls.some(([name, step]) => name === "step" && step === 2));
  assert.equal(calls.some(([name]) => name === "error"), false);

  calls.length = 0;
  discovery = new Error("Docker inspection failed.");
  await continuation();
  assert.ok(calls.some(([name, message]) => name === "error" && message === "Docker inspection failed."));
  assert.ok(calls.some(([name, message]) => name === "message" && /reconnect only if needed/u.test(message)));
});

test("SuperGrok device polling defers while another VPS read is active", async () => {
  const script = await readFile("src/ui/supergrok-vps.js", "utf8");
  const start = script.indexOf("function scheduleLoginPoll");
  const end = script.indexOf('\nfor (const id of ["host", "port"])');
  assert.ok(start >= 0 && end > start);

  const timers = new Map();
  let nextTimer = 1;
  let apiCalls = 0;
  let loginState = "pending";
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, { hidden: true, textContent: "", href: "" });
    return nodes.get(id);
  };
  const state = {
    busy: true,
    loginGeneration: 1,
    pollTimer: null,
    status: { installId: "fixture-install" },
  };
  const window = {
    clearTimeout(id) {
      timers.delete(id);
    },
    setTimeout(callback, delay) {
      const id = nextTimer++;
      timers.set(id, { callback, delay });
      return id;
    },
  };
  const page = fakePage();
  const context = {
    api: async () => {
      apiCalls += 1;
      return {
        state: loginState,
        userCode: loginState === "pending" ? "TEST-CODE" : undefined,
        verificationUrl: loginState === "pending" ? "https://accounts.x.ai/device" : undefined,
      };
    },
    element,
    perform: async (_label, work) => work(),
    refreshStatus: async () => {},
    setMessage() {},
    state,
    window,
    whenVisible: (tick) => whenVisible(tick, page),
  };
  vm.runInNewContext(
    `${script.slice(start, end)}\nglobalThis.pollLogin = pollLogin;`,
    context,
    { filename: "supergrok-login-poll.vm.js" },
  );
  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };

  await context.pollLogin("fixture-install", 1);
  assert.equal(apiCalls, 0);
  const deferredTimer = state.pollTimer;
  assert.equal(timers.get(deferredTimer)?.delay, 500);

  state.busy = false;
  timers.get(deferredTimer).callback();
  await flush();
  assert.equal(apiCalls, 1);
  assert.equal(timers.get(state.pollTimer)?.delay, 2_000);

  // A hidden tab sends no request. It checks once when it is shown again.
  page.hidden = true;
  timers.get(state.pollTimer).callback();
  await flush();
  assert.equal(apiCalls, 1);
  page.show();
  await flush();
  assert.equal(apiCalls, 2);
  page.show();
  await flush();
  assert.equal(apiCalls, 2, "one tick per return to the tab");

  state.busy = true;
  await context.pollLogin("fixture-install", state.loginGeneration);
  const cancelledTimer = state.pollTimer;
  state.loginGeneration += 1;
  timers.get(cancelledTimer).callback();
  await flush();
  assert.equal(apiCalls, 2);

  state.busy = false;
  loginState = "expired";
  await context.pollLogin("fixture-install", state.loginGeneration);
});

async function connectedDiscoveryHarness(t, failurePhase) {
  const sessionToken = "ui-discovery-test-token-123456789012345678";
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, {
      value: "", textContent: "", hidden: false, disabled: false, checked: false, required: false,
      dataset: {}, handlers: new Map(), attributes: new Map(),
      addEventListener(event, handler) { this.handlers.set(event, handler); },
      setAttribute(name, value) { this.attributes.set(name, value); },
      getAttribute(name) { return this.attributes.get(name) ?? null; },
      removeAttribute(name) { this.attributes.delete(name); },
      replaceChildren() {}, focus() {},
    });
    return nodes.get(id);
  };
  let connects = 0;
  let discovers = 0;
  let networks = 0;
  const wizard = await startIsolatedWizard({ sessionToken, services: {
    async scanHostFingerprint() { return rootIdentity.fingerprint; },
    async connectVerified(request) { connects++; return verifiedSshFixture(request); },
    async discoverN8n() {
      discovers++;
      if (failurePhase === "discover" && discovers === 1) throw new Error("Read-only Docker discovery failed.");
      return { containers: [{ id: "a".repeat(64), name: "fixture-n8n", image: "n8nio/n8n", state: "running" }] };
    },
    async discoverNetworks() {
      networks++;
      if (failurePhase === "networks" && networks === 1) throw new Error("Read-only Docker network discovery failed.");
      return { networks: ["fixture-network"], recommended: "fixture-network" };
    },
  } });
  const previous = { document: globalThis.document, fetch: globalThis.fetch };
  const requests = [];
  const transport = async (path, options = {}) => {
    requests.push(path);
    return previous.fetch(new URL(path, wizard.origin), { ...options, headers: {
      ...options.headers, "X-Setup-Token": sessionToken, Origin: wizard.origin,
    } });
  };
  globalThis.document = { getElementById: element };
  globalThis.fetch = transport;
  t.after(async () => {
    if (previous.document === undefined) delete globalThis.document;
    else globalThis.document = previous.document;
    globalThis.fetch = previous.fetch;
    await wizard.close();
  });
  const state = { operationBusy: false, vpsReconnectRequired: false, fingerprint: null };
  const errors = [];
  const guard = createCredentialSshGuard({ token: sessionToken, onMismatch() { state.fingerprint = null; } });
  const script = await readFile("src/ui/app.js", "utf8");
  const sections = [
    script.slice(script.indexOf("function resetFingerprint()"), script.indexOf("\nfunction setMessage(")),
    script.slice(script.indexOf("async function api("), script.indexOf("\nfunction resetVpsOwner")),
    script.slice(script.indexOf("async function loadNetworks("), script.indexOf("\nfunction renderNetworks")),
    script.slice(script.indexOf("async function discover()"), script.indexOf("\nfunction renderDiscovery")),
    script.slice(script.indexOf('element("vps-form").addEventListener("submit"'), script.indexOf("\nasync function disconnectVpsSession")),
  ];
  const controls = vm.runInNewContext(`${sections.join("\n")}\n({api, handleVpsDestinationInput, handleVpsConnectionInput});`, {
    state, element, token: sessionToken, sshSession: guard, siwcErrorFromResponse, fetch: transport,
    supportsServerHosting: () => true,
    clearError() { element("error").textContent = ""; },
    invalidateReviewedPlan() {}, clearFieldError, clearConnectFindings() {},
    setMessage() {}, showError(error) { errors.push(error); element("error").textContent = error.message; },
    setCredentialInputsEnabled(enabled) {
      element("username").disabled = element("ssh-authentication").disabled = !enabled;
    },
    renderDiscovery(result) { state.discovery = result.discovery; state.step = 3; },
    async runOperation(_button, _label, action) { return action(); },
    sshAuthentication: { request(expectedFingerprint) {
      const useAgent = element("ssh-authentication").value === "agent";
      const body = { host: element("host").value, port: Number(element("port").value),
        username: element("username").value, useAgent, privilege: "root", expectedFingerprint,
        ...(useAgent ? {} : { password: element("password").value }) };
      element("password").value = "";
      return body;
    } },
  });
  element("host").value = rootIdentity.host;
  element("port").value = "22";
  element("username").value = "root";
  element("ssh-authentication").value = "password";
  element("connect-button").textContent = "Connect";
  const checked = await controls.api("/api/ssh/fingerprint", { method: "POST",
    body: { host: element("host").value, port: 22 } });
  state.fingerprint = checked.fingerprint;
  element("fingerprint-confirm").checked = true;
  element("password").value = "fixture-password-for-approved-connection";
  element("password").required = true;
  return { ...controls, state, errors, element, guard, requests, connects: () => connects,
    submit: () => element("vps-form").handlers.get("submit")({ preventDefault() {} }) };
}

test("discovery failure after SSH connect retries only discovery without another password or authentication", async (t) => {
  for (const phase of ["discover", "networks"]) {
    await t.test(phase, async (subtest) => {
      const harness = await connectedDiscoveryHarness(subtest, phase);
      const originalLabel = harness.element("connect-button").textContent;
      await harness.submit();
      assert.equal(harness.connects(), 1);
      assert.equal(harness.errors.length, 1);
      assert.equal(harness.guard.adoptedIdentity().host, rootIdentity.host);
      assert.equal(harness.element("ssh-disconnect").hidden, false);
      assert.equal(harness.element("password").value, "");
      assert.equal(harness.element("password").required, false);
      assert.equal(harness.element("password").disabled, true);
      assert.equal(harness.element("connect-button").disabled, false);
      assert.notEqual(harness.element("connect-button").textContent, originalLabel);
      assert.equal(harness.element("error").textContent, harness.errors[0].message);
      await harness.submit();
      assert.equal(harness.connects(), 1);
      assert.equal(harness.requests.filter((path) => path === "/api/ssh/connect").length, 1);
      assert.equal(harness.state.step, 3);
      assert.equal(harness.errors.length, 1);
    });
  }
});

test("changing a connected host or authentication details requires a fresh confirmed identity check", async (t) => {
  const harness = await connectedDiscoveryHarness(t, "discover");
  await harness.submit();
  harness.element("host").value = "replacement.example";
  harness.handleVpsDestinationInput();
  assert.equal(harness.element("connect-button").disabled, true);
  assert.equal(harness.element("fingerprint-confirm").checked, false);
  await harness.submit();
  assert.equal(harness.connects(), 1);
  const scan = await harness.api("/api/ssh/fingerprint", { method: "POST",
    body: { host: "replacement.example", port: 22 } });
  harness.state.fingerprint = scan.fingerprint;
  harness.element("fingerprint-confirm").checked = true;
  harness.element("password").value = "fixture-new-password-after-identity-check";
  await harness.submit();
  assert.equal(harness.connects(), 2);
  assert.equal(harness.guard.adoptedIdentity().host, "replacement.example");
  assert.equal(harness.element("password").value, "");
  harness.element("ssh-authentication").value = "agent";
  harness.handleVpsConnectionInput();
  await harness.submit();
  assert.equal(harness.connects(), 2);
  assert.equal(harness.element("fingerprint-confirm").checked, false);
  assert.equal(harness.element("password").value, "");
});

test("connected port, username and authentication edits invalidate the prior identity confirmation", async (t) => {
  for (const [field, value] of [["port", "2222"], ["username", "operator"], ["ssh-authentication", "agent"]]) {
    await t.test(field, async (subtest) => {
      const harness = await connectedDiscoveryHarness(subtest, "discover");
      await harness.submit();
      let interrupted = false;
      Object.defineProperty(harness.element(field), "disabled", {
        configurable: true, get() { return false; },
        set(value) { if (value) interrupted = true; },
      });
      harness.element(field).value = value;
      if (field === "port") harness.handleVpsDestinationInput();
      else harness.handleVpsConnectionInput();
      assert.equal(interrupted, false);
      assert.equal(harness.element("fingerprint-confirm").checked, false);
      assert.equal(harness.element("connect-button").disabled, true);
      await harness.submit();
      assert.equal(harness.connects(), 1);
      assert.equal(harness.requests.filter((path) => path === "/api/ssh/connect").length, 1);
      assert.equal(harness.element("password").value, "");
    });
  }
});

const installedId = "installed_registration_1";
const installedAccount = { ...siwcAccount, registrationId: installedId, ownerRuntimeId: "vps_n8n" };
const freshAccount = { ...siwcAccount, registrationId: "fresh_registration_2" };

// Runs step 3's router and the install review together, with the owner panel stubbed.
async function sidecarRouter({ owner = null, selected = siwcAccount, checks = [], plan = null } = {}) {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("const SIDECAR_ACTIONS");
  const end = script.indexOf("\nfunction sameVpsOwnerTarget(", start);
  const planStart = script.indexOf("async function reviewPlan(");
  const planEnd = script.indexOf('\nelement("network-select").addEventListener', planStart);
  const readyStart = script.indexOf("const planReady =");
  const readyEnd = script.indexOf("\nfunction renderAuthStatus(", readyStart);
  assert.ok(start >= 0 && end > start && planStart >= 0 && planEnd > planStart && readyStart >= 0 && readyEnd > readyStart,
    "missing step 3 sidecar router");
  const calls = [];
  const nodes = new Map();
  const state = { vpsOwner: owner, catalogLabels: new Map() };
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, {
      id, hidden: false, open: false, value: "",
      closest(selector) { return selector === "[hidden]" && this.hidden ? this : null; },
      querySelector(selector) { return element(`${id} ${selector}`); },
      click() {
        calls.push(["click", id]);
        if (id === "vps-owner-update-review") context.vpsOwnerUpdateReviewing = Promise.resolve();
      },
    });
    return nodes.get(id);
  };
  const context = {
    state, element, accountUiState, vpsOwnerUpdateReviewing: Promise.resolve(),
    siwc: { selected: () => selected, catalog: async () => [{ slug: "gpt-x", display_name: "GPT X" }] },
    siwcRefresh: { async open({ body }) { calls.push(["refresh", body.registrationId]); return false; } },
    sshSession: { adoptedIdentity: () => rootIdentity },
    isAssistantIntegration: () => false,
    clearError() {}, invalidateReviewedPlan() {}, dismissToast() {}, messageToast: {},
    setMessage(text) { calls.push(["message", text]); },
    selectChatGptSetup() { calls.push(["sign-in"]); },
    focusVisible(node) { calls.push(["focus", node.id]); },
    showError(error) { calls.push(["error", error.code ?? error.message]); },
    showStep(step) { calls.push(["step", step]); },
    validatePlanId: (value) => value,
    renderIntegrationReview() {},
    runOperation: async (_button, _label, work) => work(),
    // Each read takes the next result: an owner object, or false for a refused read.
    async checkVpsOwner(_button, { quiet = false } = {}) {
      calls.push(["check", quiet]);
      const next = checks.shift() ?? false;
      if (next) state.vpsOwner = { ...next, checkedAt: Date.now() };
      return Boolean(next);
    },
    async api(path) {
      calls.push(["api", path]);
      if (plan) throw plan;
      return { planId: "reviewed-plan" };
    },
  };
  const router = vm.runInNewContext(`${script.slice(readyStart, readyEnd)}\n${script.slice(start, end)}\n${script.slice(planStart, planEnd)}
    ({ SIDECAR_ACTIONS, sidecarRoute, reviewNextStep });`, context);
  return { ...router, calls, element, state, next: () => router.reviewNextStep({ id: "review-button" }) };
}

const ownedOwner = (extra = {}) => ({ state: "owned", registrationId: installedId, account: installedAccount,
  checkedAt: Date.now(), ...extra });

test("step 3's main button is labelled by the installed sidecar it leads to", async () => {
  const { SIDECAR_ACTIONS, sidecarRoute } = await sidecarRouter();
  const label = (owner, selected = siwcAccount) => SIDECAR_ACTIONS[sidecarRoute(owner, selected)];
  // Nothing installed: a legacy bridge keeps the reviewed migration. Both need a usable account here.
  for (const owner of [null, { state: "absent" }, { state: "legacy" }]) {
    assert.equal(label(owner), "Review the exact plan");
    for (const selected of [null, { ...siwcAccount, session: "signed-out" }, { ...siwcAccount, planEnabled: false },
      { ...siwcAccount, needsPlanWelcome: true }, { ...siwcAccount, ownership: "transferred" }]) {
      assert.equal(label(owner, selected), "Sign in with ChatGPT");
    }
  }
  const expired = { ...installedAccount, session: "reauthorize" };
  const signedOut = { ...installedAccount, session: "signed-out", planEnabled: false };
  const inspected = (account) => ({ state: "stopped", registrationId: installedId, reviewedStopped: true, account });
  // An installed sidecar never waits for an account on this computer.
  for (const selected of [siwcAccount, null]) {
    assert.equal(label(ownedOwner({ runtimeUpdateAvailable: true }), selected), "Review sidecar update");
    assert.equal(label(ownedOwner(), selected), "Review sidecar update", "an older answer without the update check is reviewed");
    assert.equal(label(ownedOwner({ runtimeUpdateAvailable: false }), selected), "Open installed sidecar");
    assert.equal(label(ownedOwner({ account: expired, runtimeUpdateAvailable: true }), selected), "Refresh ChatGPT sign-in");
    assert.equal(label(ownedOwner({ account: expired, runtimeUpdateAvailable: true, rebuilt: true }), selected), "Review sidecar update",
      "a new sign-in goes to Relmio's own build");
    assert.equal(label({ state: "updating", registrationId: installedId }, selected), "Finish sidecar update");
    assert.equal(label({ state: "staged" }, selected), "Open recovery");
    assert.equal(label({ state: "partial" }, selected), "Open recovery");
    assert.equal(label({ state: "stopped", registrationId: installedId }, selected), "Open installed sidecar");
    assert.equal(label(inspected(installedAccount), selected), "Open installed sidecar");
    assert.equal(label(inspected(expired), selected), "Refresh ChatGPT sign-in");
    assert.equal(label({ ...inspected(expired), rebuilt: true }, selected), "Review sidecar update", "also when it is stopped");
  }
  assert.equal(label(inspected(signedOut)), "Review replacement");
  for (const selected of [null, { ...siwcAccount, ownership: "transferred" }]) {
    assert.equal(label(inspected(signedOut), selected), "Refresh ChatGPT sign-in", "without another usable account the same one signs in again");
  }
  // The installed account can be signed in here as well, for another connection. The server refuses it as its own replacement.
  assert.equal(label(inspected(signedOut), { ...installedAccount, ownerRuntimeId: "wizard" }), "Refresh ChatGPT sign-in");
});

test("step 3 routes an owned sidecar to its update review instead of a refused install", async () => {
  const owned = await sidecarRouter({ owner: ownedOwner() });
  await owned.next();
  assert.equal(owned.element("vps-siwc-owner").open, true);
  assert.deepEqual(owned.calls, [["click", "vps-owner-update-review"]], "a fresh check is reused and no plan is requested");

  const stale = await sidecarRouter({ owner: ownedOwner({ checkedAt: 0 }), checks: [ownedOwner()] });
  await stale.next();
  assert.deepEqual(stale.calls, [["check", false], ["click", "vps-owner-update-review"]]);

  const finishing = await sidecarRouter({ checks: [{ state: "updating", registrationId: installedId }] });
  await finishing.next();
  assert.deepEqual(finishing.calls, [["check", true], ["click", "vps-owner-update-review"]]);

  const fresh = await sidecarRouter({ checks: [{ state: "absent" }] });
  await fresh.next();
  assert.deepEqual(fresh.calls, [["check", true], ["api", "/api/plan"], ["step", 4]], "a new install keeps the plan review");

  const unread = await sidecarRouter();
  await unread.next();
  assert.deepEqual(unread.calls, [["check", true], ["api", "/api/plan"], ["step", 4]], "a refused read falls back to the guarded plan");
});

test("step 3 asks for a ChatGPT sign-in only after the server says nothing is installed", async () => {
  const fresh = await sidecarRouter({ selected: null, checks: [{ state: "absent" }] });
  await fresh.next();
  assert.deepEqual(fresh.calls.map(([name]) => name), ["check", "sign-in", "message"], "no plan and no disconnect");

  // A lost connection or a refused read says nothing about what is installed there.
  const unread = await sidecarRouter({ selected: null });
  await unread.next();
  assert.deepEqual(unread.calls, [["check", false]], "the read shows its error and step 3 stays");
});

test("a vps_sidecar_owned refusal reads the owner and continues to the update review", async () => {
  const refusal = Object.assign(new Error("A ChatGPT plan sidecar is already installed and running here."),
    { code: "vps_sidecar_owned", recovery: "review-again" });
  const routed = await sidecarRouter({ checks: [false, ownedOwner()], plan: refusal });
  await routed.next();
  assert.deepEqual(routed.calls, [["check", true], ["api", "/api/plan"], ["check", true],
    ["click", "vps-owner-update-review"]]);

  const unreadable = await sidecarRouter({ plan: refusal });
  await unreadable.next();
  assert.deepEqual(unreadable.calls.at(-1), ["error", "vps_sidecar_owned"], "without an owner read the refusal and its help stay");

  const contradicted = await sidecarRouter({ checks: [false, { state: "absent" }], plan: refusal });
  contradicted.element("detected-vps-integration-management").hidden = true;
  await contradicted.next();
  assert.deepEqual(contradicted.calls.at(-1), ["error", "vps_sidecar_owned"]);
  assert.equal(contradicted.element("detected-vps-integration-management").hidden, false, "the refusal names controls that are on screen");
});

// Step 3's owner check with the real status rendering, on its own.
async function ownerCheckPage(reply) {
  const script = await readFile("src/ui/app.js", "utf8");
  const between = (from, to) => {
    const start = script.indexOf(from);
    const end = script.indexOf(to, start);
    assert.ok(start >= 0 && end > start, from);
    return script.slice(start, end);
  };
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, { id, hidden: true, checked: false, value: "", textContent: "",
      querySelector: (selector) => element(`${id} ${selector}`),
      addEventListener(name, handler) { this[name] = handler; } });
    return nodes.get(id);
  };
  const errors = [];
  const reads = [];
  const microtasks = [];
  const state = { vpsOwner: null, integrationKind: "sidecar", vpsRecoveryRequested: false, step: 1 };
  const page = vm.runInNewContext([
    between("function showError(", "\nfunction clearError()"),
    between("function showVpsRecovery()", "\nconst siwc = "),
    between("function queueVpsOwnerCheck()", '\nelement("login-button")'),
    between("element(\"vps-siwc\").querySelector('[data-siwc=\"recover\"]')", "\nfunction renderAuthStatus("),
    between("function renderVpsOwner(", "\nfunction renderVpsOwnerUpdate("),
    between("async function checkVpsOwner(", "\n// Read-only. The route allows"),
    between('element("network-select").addEventListener("change"', "\nfunction updateInstallApproval"),
    between('element("signin-next").addEventListener', '\nelement("fingerprint-button")'),
    "({ resetVpsOwner, checkVpsOwner, renderVpsOwner, showError });",
  ].join("\n"), {
    state, element, normalizeSiwcAccount, siwcErrorText, queueMicrotask: (task) => microtasks.push(task),
    isAssistantIntegration: () => state.integrationKind === "assistant", sshSession: { adoptedIdentity: () => rootIdentity, refreshHostReport() {} },
    currentSidecarRoute: () => "plan", recentOwnerReview: () => false, sameVpsOwnerTarget: () => false,
    renderVpsOwnerUpdate() {}, renderIntegrationManagement() {}, renderVpsOwnerImages() {}, renderVpsOwnerModels() {},
    invalidateReviewedPlan() {}, showNetworkFindings() {}, clearError() {}, setMessage() {}, continueWithOpenAiVps() {},
    showStep(step) { state.step = step; }, markRejectedField: (text) => { errors.push(text); return text; },
    errorMessage: {}, errorBox: {}, showErrorNext() {}, focusVisible() {},
    runOperation: async (_button, _label, work) => work(),
    async api(path) { reads.push(path); return reply(); },
  });
  return { ...page, element, errors, reads, state, microtasks, section: element("detected-vps-integration-management"), pending: element("vps-owner-pending") };
}

test("the installed ChatGPT controls hide only after an absent answer nobody asked recovery for", async () => {
  const destination = { n8nContainerId: "a".repeat(64), networkId: "b".repeat(64) };
  const absent = { state: "absent", destination };
  const quiet = { quiet: true };
  let reply = () => absent;
  const page = await ownerCheckPage(() => reply());

  page.resetVpsOwner();
  await page.checkVpsOwner(null, quiet);
  assert.equal(page.section.hidden, true, "a first install keeps one quiet line");

  // A managed install whose container changed: the read is refused, so nobody knows that nothing is installed.
  reply = () => { throw new Error("The owned sidecar container changed."); };
  page.resetVpsOwner();
  await page.checkVpsOwner(null, quiet);
  assert.equal(page.section.hidden, false);
  assert.equal(page.pending.hidden, false);
  assert.match(page.pending.textContent, /The owned sidecar container changed\./u);
  assert.deepEqual(page.errors, [], "a quiet read raises no page error");

  // Recover or manage an installation keeps its promise after an absent answer, until a normal setup starts.
  reply = () => absent;
  page.element('vps-siwc [data-siwc="recover"]').click();
  assert.equal(page.state.step, 2);
  page.resetVpsOwner();
  await page.checkVpsOwner(null, quiet);
  assert.equal(page.section.hidden, false);
  assert.match(page.pending.textContent, /No earlier Relmio install was found/u);
  page.element("signin-next").click();
  page.resetVpsOwner();
  await page.checkVpsOwner(null, quiet);
  assert.equal(page.section.hidden, true);

  // An unresolved transfer's help names the recovery panel.
  page.showError(Object.assign(new Error("The transfer is unresolved."), { recovery: "resolve-handoff" }));
  await page.checkVpsOwner(null, quiet);
  assert.equal(page.section.hidden, false);
  page.element("signin-next").click();

  // An absent answer covers one network. Another network is read again.
  page.reads.length = 0;
  page.element("network-select").change();
  for (const task of page.microtasks.splice(0)) task();
  await new Promise(setImmediate);
  assert.deepEqual(page.reads, ["/api/siwc/vps/status"]);
});

test("step 3 opens recovery, the installed owner or its sign-in refresh instead of a plan", async () => {
  const staged = await sidecarRouter({ owner: { state: "staged", checkedAt: Date.now() } });
  await staged.next();
  assert.equal(staged.element("vps-siwc-recovery details").open, true);
  assert.deepEqual(staged.calls, [["focus", "vps-siwc-recovery details summary"]]);

  const stopped = await sidecarRouter({ owner: { state: "stopped", registrationId: installedId, checkedAt: Date.now() } });
  await stopped.next();
  assert.deepEqual(stopped.calls, [["focus", "vps-owner-inspect-confirm"]]);

  const current = await sidecarRouter({ owner: ownedOwner({ runtimeUpdateAvailable: false }) });
  current.element("vps-owner-inspect-confirm").hidden = true;
  await current.next();
  assert.equal(current.element("vps-siwc-owner").open, true);
  assert.deepEqual(current.calls, [["focus", "vps-owner-confirm"]], "an up-to-date sidecar opens its account controls");

  const expiredSignIn = await sidecarRouter({ owner: ownedOwner({ account: { ...installedAccount, session: "reauthorize" } }) });
  await expiredSignIn.next();
  assert.deepEqual(expiredSignIn.calls, [["refresh", installedId], ["check", true]],
    "a dead installed sign-in is renewed in place, and the server's own answer counts afterwards");

  const signedOut = { state: "stopped", registrationId: installedId, reviewedStopped: true, reviewedAt: Date.now(),
    checkedAt: Date.now(), account: { ...installedAccount, session: "signed-out", planEnabled: false } };
  const replace = await sidecarRouter({ selected: freshAccount, owner: signedOut });
  await replace.next();
  assert.deepEqual(replace.calls, [["api", "/api/plan"], ["step", 4]]);
  const same = await sidecarRouter({ selected: null, owner: signedOut });
  await same.next();
  assert.deepEqual(same.calls, [["refresh", installedId], ["check", true]]);

  const expired = await sidecarRouter({ selected: freshAccount, checks: [{ state: "stopped", registrationId: installedId }],
    owner: { ...signedOut, reviewedAt: Date.now() - 15 * 60_000 } });
  await expired.next();
  assert.deepEqual(expired.calls, [["check", false], ["focus", "vps-owner-inspect-confirm"]],
    "an expired sign-out review is inspected again before replacement");
});

// Runs the page's own navigation, sign-in, SSH guard, destination checks and review handlers, connected
// to a server. `server` is what the page's next request finds; `server.refuse` fails one request.
async function vpsOwnerPage(t, { installed = installedAccount, selected = siwcAccount, ...options } = {}) {
  const script = (await readFile("src/ui/app.js", "utf8")).replace(/^import .*;$/gmu, "");
  const nodes = new Map();
  const node = () => ({
    value: "", hidden: false, disabled: false, checked: false, textContent: "", dataset: {}, children: [],
    listeners: new Map(), classList: { toggle() {} },
    addEventListener(type, handler) { this.listeners.set(type, handler); },
    fire(type) { return this.listeners.get(type)({ currentTarget: this, preventDefault() {} }); },
    click() { return this.fire("click"); },
    checkValidity: () => true, focus() { document.activeElement = this; }, scrollIntoView() {},
    closest(selector) { return selector === "[hidden]" && this.hidden ? this : null; },
    querySelector: selector => element(selector), setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    showModal() { this.open = true; }, close() { this.open = false; this.fire("close"); },
    add() {}, append(...items) {
      this.children.push(...items);
      for (const item of items) if (item.selected) this.value = item.value;
    },
    replaceChildren(...items) { this.children = items; this.value = ""; },
  });
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, node());
    return nodes.get(id);
  };
  element("back").dataset.back = "1";
  const document = { body: node(), getElementById: element, createElement: node, addEventListener() {},
    querySelector: () => null, querySelectorAll: selector => selector === ".back-button" ? [element("back")] : [] };
  let generation = 0;
  const server = { installed, selected, stopped: false, updateAvailable: true, connected: null, changed: null,
    refuse: null, signIn: "idle", now: Date.now(), ...options };
  const requests = [];
  const destination = { n8nContainerId: "a".repeat(64), networkId: "b".repeat(64) };
  const reply = (path, body) => {
    const { changed, refuse } = server;
    if (refuse?.path === path) {
      server.refuse = null;
      if (refuse.detached) server.connected = null;
      throw Object.assign(new Error(refuse.error), { refused: true });
    }
    if (path.startsWith("/api/ssh/host-report")) return {};
    switch (path) {
      case "/api/ssh/capabilities": return { agent: { status: "configured" } };
      case "/api/ssh/connection": return server.connected ?? { connected: false };
      case "/api/ssh/fingerprint": return { fingerprint: rootIdentity.fingerprint };
      case "/api/ssh/connect":
        server.connected = { ...rootIdentity, generation: ++generation, host: body.host };
        return { connected: true, identity: server.connected };
      case "/api/discover": return { containers: ["default", "chosen", "other"].map(name => ({ name, image: "n8nio/n8n" })) };
      case "/api/networks": return { networks: ["default", "private", "other"], recommended: "default" };
      case "/api/siwc/vps/status":
        if (body.containerName === "default" || !server.installed) return { state: "absent", destination };
        if (server.removed) return { state: "updating", destination,
          staging: { installId: "installed_fixture", registrationId: installedId, stage: "missing" } };
        if (!server.stopped) return { state: "owned", account: server.installed, registrationId: installedId,
          runtimeUpdateAvailable: server.updateAvailable, destination, ...(server.rebuilt && { rebuilt: true }) };
        return { state: "stopped", ...(server.rebuilt && { rebuilt: true }), registrationId: changed === "registration" ? "other_registration" : installedId,
          destination: { ...destination, ...(["n8nContainerId", "networkId"].includes(changed) ? { [changed]: "c".repeat(64) } : {}) } };
      case "/api/siwc/vps/images/status": return { state: "off" };
      case "/api/siwc/vps/models/status": return { state: "unavailable" };
      case "/api/siwc/vps/inspect-stopped":
        server.installed = { ...server.installed, generation: "inspected_generation" };
        return { account: server.installed };
      case "/api/siwc/vps/manage":
        server.installed = { ...server.installed, generation: `${body.action}_generation`,
          session: body.action === "sign-out" ? "signed-out" : "connected",
          planEnabled: body.action === "enable-plan" };
        server.stopped = !server.installed.planEnabled;
        return { account: server.installed, runtimeStopped: server.stopped, revocation: "confirmed" };
      case "/api/siwc/vps/refresh":
        server.installed = { ...server.installed, session: "connected", planEnabled: true };
        server.stopped = false;
        server.signIn = "success";
        return { launchMode: body.launchMode, attemptId: VPS_OAUTH_ATTEMPT_ID };
      case "/api/siwc/vps/runtime-update/review": return { reviewId: "reviewed-update", rebuildRequired: true,
        changedFiles: ["server.mjs"], imageId: "image", containerId: "container" };
      case "/api/siwc/vps/runtime-update/apply":
        server.updateAvailable = server.rebuilt = server.removed = false;
        server.stopped = server.installed.session === "signed-out" || !server.installed.planEnabled;
        return { account: server.installed, runtimeState: server.stopped ? "stopped" : "running" };
      case "/api/disconnect": server.connected = null; return { disconnected: true };
      case "/api/oauth/login":
        server.selected = freshAccount;
        server.signIn = "success";
        server.now += (changed === "expired" ? 15 : 10) * 60_000;
        return { launchMode: "system-browser", attemptId: VPS_OAUTH_ATTEMPT_ID };
      case "/api/oauth/status": return { status: server.signIn, attemptId: VPS_OAUTH_ATTEMPT_ID };
      case "/api/siwc/accounts": return { accounts: server.selected ? [server.selected] : [], pendingRegistrations: [],
        selectedRegistrationId: server.selected?.registrationId ?? null };
      case "/api/siwc/models": return { account: server.selected, models: [{ slug: "listed-model" }] };
      case "/api/plan": return { ...body, ...destination, account: server.selected, planId: "replacement",
        replacementRequired: true, oldSessionSignedOut: true, oldHistoryRetained: true, requiresReplacementConsent: true,
        operationLockPath: "/docker/n8n-openai-oauth/.openai-oauth-operation.lock",
        temporaryBuildStatePath: "/docker/n8n-openai-oauth/.openai-oauth-operation.lock/buildx" };
      default: throw new Error(`Unexpected request: ${path}`);
    }
  };
  const fetch = async (path, { body } = {}) => {
    const input = body && JSON.parse(body);
    requests.push({ path, input });
    try {
      const result = reply(path, input);
      return { ok: true, status: 200, json: async () => result };
    } catch (error) {
      if (!error.refused) throw error;
      return { ok: false, status: 409, json: async () => ({ error: error.message }) };
    }
  };
  const previous = { document: globalThis.document, fetch: globalThis.fetch, Option: globalThis.Option };
  Object.assign(globalThis, { document, fetch, Option: class {} });
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  });
  vm.runInNewContext(`${script}\nasync function renderVpsUsage() {}`, {
    document, fetch, queueMicrotask, Date: class extends Date { static now() { return server.now; } },
    window: { addEventListener() {}, setInterval() {}, clearInterval() {}, clearTimeout() {} },
    readWizardSession: () => "fixture", bindWizardNavigation() {}, initWizardTopbar() {}, createSiwcRecovery() {},
    renderConnectRecipe() {}, bindHostingReadiness() {}, bindFingerprintHelper() {}, supportsServerHosting: () => true, showConnectFindings: () => null, clearConnectFindings() {}, renderNextStep() {},
    flashCopied, bindSshAuthentication, createCredentialSshGuard, clearFieldError, markRejectedField, sameSshIdentity,
    createSiwcControls, createSiwcRefresh, accountUiState, normalizeSiwcAccount, prepareSiwcBrowser, siwcErrorFromResponse, siwcErrorText, waitForSignIn,
  });
  const errorText = () => element("global-error-text").textContent;
  const [start, cancel] = element("siwc-refresh").children.at(-1).children;
  // The refresh dialog's own controls, next to the page's elements.
  const dialog = { root: element("siwc-refresh"), start, cancel };
  // Handlers that start a task with void finish in microtasks with this transport.
  const press = async (control, type = "click") => {
    await control.fire(type);
    await new Promise(setImmediate);
  };
  const fire = async (id, type, value) => {
    const control = typeof id === "string" ? element(id) : id;
    assert.equal(control.disabled, false, id);
    if (value === true) control.checked = true;
    else if (value) control.value = value;
    await press(control, type);
    assert.equal(errorText(), "");
  };
  const choose = async (container = "chosen", network = "private") => {
    assert.equal(element("container-select").value, "default");
    await fire("container-select", "change", container);
    assert.equal(element("network-select").value, "default");
    await fire("network-select", "change", network);
    await fire("manage-vps-integration");
  };
  // Verifies the server's identity, signs in and finds n8n.
  const reach = async (host = rootIdentity.host) => {
    assert.equal(document.body.dataset.currentStep, "2");
    element("host").value = host;
    element("port").value = "22";
    await fire("fingerprint-button");
    await fire("fingerprint-confirm", "change", true);
    element("username").value = "root";
    await fire("ssh-authentication", "change", "agent");
    await fire("vps-form", "submit");
  };
  const connect = async (host, container, network) => {
    await reach(host);
    await choose(container, network);
  };
  await new Promise(setImmediate);
  await fire("openai-vps-route");
  await fire("signin-next");
  await connect();
  return { element, fire, press, choose, reach, connect, dialog, server, requests, errorText,
    step: () => document.body.dataset.currentStep, focused: () => document.activeElement,
    sent: path => requests.filter(request => request.path === path) };
}

// Pauses or signs out the installed account, disconnects, and returns to a server that `changed` meanwhile.
async function stoppedVpsOwnerPage(t, { changed, pause = false } = {}) {
  const page = await vpsOwnerPage(t);
  const { fire, server } = page;
  await fire("vps-owner-confirm", "change", true);
  await fire(pause ? "vps-owner-disable" : "vps-owner-logout");
  assert.equal(server.installed.planEnabled, false);
  assert.equal(server.installed.session, pause ? "connected" : "signed-out");
  await fire("disconnect-vps-button");
  server.changed = changed;
  if (pause) {
    server.now += (changed === "expired" ? 4 : 3) * 60_000;
  } else {
    await fire("back");
    assert.equal(page.step(), "1");
    await fire('[data-siwc="new"]');
    assert.equal(server.selected, freshAccount);
    await fire("signin-next");
  }
  await page.connect(changed === "server" ? "another.example" : rootIdentity.host,
    changed === "container" ? "other" : "chosen", changed === "network" ? "other" : "private");
  return page;
}

for (const action of ["enable-plan", "sign-out"]) {
  test(`VPS pause allows ${action} after reconnect to the same non-default n8n and network`, async t => {
    const { element, fire, requests } = await stoppedVpsOwnerPage(t, { pause: true });
    assert.equal(element("vps-owner-inspect").hidden, true);
    assert.equal(element("vps-owner-actions").hidden, false);
    assert.equal(element("vps-owner-replace").hidden, true);
    assert.equal(element("vps-owner-update").hidden, true);
    await fire("vps-owner-confirm", "change", true);
    assert.equal(element("vps-owner-enable").disabled, true, "resume needs background consent");
    if (action === "enable-plan") await fire("vps-owner-background-confirm", "change", true);
    await fire(action === "enable-plan" ? "vps-owner-enable" : "vps-owner-logout");
    assert.deepEqual(requests.filter(r => r.path === "/api/siwc/vps/manage").at(-1).input, {
      containerName: "chosen", networkName: "private", action, confirmed: true, registrationId: installedId,
      expectedGeneration: "disable-plan_generation", ...(action === "enable-plan" ? { backgroundConsent: true } : {}),
    });
  });
}

test("an expired VPS pause can be inspected once and managed on the same connection", async t => {
  const { fire, element, requests } = await stoppedVpsOwnerPage(t, { pause: true, changed: "expired" });
  assert.equal(element("vps-owner-inspect").hidden, false);
  element("vps-owner-inspect-confirm").checked = true;
  await fire("vps-owner-inspect");
  assert.equal(element("vps-owner-inspect").hidden, true);
  assert.equal(element("vps-owner-enable").hidden, false);
  assert.equal(element("vps-owner-logout").hidden, false);
  await fire("vps-owner-confirm", "change", true);
  await fire("vps-owner-logout");
  assert.deepEqual(requests.filter(r => r.path === "/api/siwc/vps/manage").at(-1).input, {
    containerName: "chosen", networkName: "private", action: "sign-out", confirmed: true,
    registrationId: installedId, expectedGeneration: "inspected_generation",
  });
});

test("VPS replacement survives Back, fresh sign-in and reconnect to the same non-default n8n and network", async t => {
  const { element, fire, requests, step } = await stoppedVpsOwnerPage(t);
  assert.equal(element("vps-owner-replace").hidden, false);
  assert.equal(element("vps-owner-actions").hidden, true);
  assert.equal(element("vps-owner-update").hidden, true);
  for (const id of ["vps-owner-enable", "vps-owner-disable", "vps-owner-logout"]) {
    assert.equal(element(id).disabled, true);
  }
  await fire("review-button");
  assert.deepEqual(requests.find(r => r.path === "/api/plan")?.input, { containerName: "chosen", networkName: "private" });
  assert.equal(step(), "4");
  assert.equal(element("vps-replacement-row").hidden, false);
  assert.equal(element("install-button").disabled, true);
});

for (const pause of [false, true]) {
  test(`VPS ${pause ? "pause" : "replacement"} requires another inspection for a changed destination, registration or expired review`, async t => {
    for (const changed of ["server", "container", "network", "n8nContainerId", "networkId", "registration", "expired"]) {
      await t.test(changed, async subtest => {
        const { element, fire, requests, focused } = await stoppedVpsOwnerPage(subtest, { changed, pause });
        assert.equal(element("vps-owner-replace").hidden, true);
        assert.equal(element("vps-owner-actions").hidden, true);
        await fire("review-button");
        assert.equal(focused(), element("vps-owner-inspect-confirm"));
        assert.equal(requests.some(r => r.path === "/api/plan"), false);
      });
    }
  });
}

const confirm = async ({ fire }, id) => fire(id, "change", true);
const VPS_MANAGE = "/api/siwc/vps/manage";
// Every change on step 3: its last click, the request it sends, and where the main button leads after it.
const VPS_CHANGES = {
  "a sign-in refresh": { path: "/api/siwc/vps/refresh", next: "Review sidecar update",
    server: { installed: { ...installedAccount, session: "reauthorize" } },
    async run(page) { await page.fire("vps-owner-refresh"); await page.press(page.dialog.start); } },
  "a sidecar update": { path: "/api/siwc/vps/runtime-update/apply", next: "Open installed sidecar",
    async run(page) {
      await page.fire("review-button");
      await confirm(page, "vps-owner-update-confirm");
      await page.press(page.element("vps-owner-update-apply"));
    } },
  "a pause": { path: VPS_MANAGE, next: "Open installed sidecar",
    async run(page) { await confirm(page, "vps-owner-confirm"); await page.press(page.element("vps-owner-disable")); } },
  "a sign-out": { path: VPS_MANAGE, next: "Review replacement",
    async run(page) { await confirm(page, "vps-owner-confirm"); await page.press(page.element("vps-owner-logout")); } },
  "a stopped owner inspection": { path: "/api/siwc/vps/inspect-stopped", next: "Open installed sidecar", server: { stopped: true },
    async run(page) {
      page.element("vps-owner-inspect-confirm").checked = true;
      await page.press(page.element("vps-owner-inspect"));
    } },
};

test("a confirmed change on the server keeps the connection and reads the installed owner again", async t => {
  for (const [name, { path, next, server, run }] of Object.entries(VPS_CHANGES)) {
    await t.test(name, async subtest => {
      const page = await vpsOwnerPage(subtest, server);
      await run(page);
      assert.equal(page.errorText(), "");
      assert.equal(page.sent(path).length, 1);
      const after = page.requests.slice(page.requests.findIndex(request => request.path === path));
      assert.ok(after.some(request => request.path === "/api/siwc/vps/status"), "the server's own answer is shown");
      assert.deepEqual(page.sent("/api/disconnect"), []);
      assert.equal(page.step(), "3");
      assert.equal(page.element("review-button").textContent, next);
    });
  }
});

test("a failed change on the server ends the connection and returns to its identity check", async t => {
  for (const [name, { path, server, run }] of Object.entries(VPS_CHANGES)) {
    if (path === "/api/siwc/vps/refresh") continue; // Its dialog keeps the error; see below.
    await t.test(name, async subtest => {
      const page = await vpsOwnerPage(subtest, { ...server, refuse: { path, error: "The server did not confirm this change." } });
      await run(page);
      assert.match(page.errorText(), /did not confirm this change/u);
      assert.equal(page.sent("/api/disconnect").length, 1);
      assert.equal(page.step(), "2");
    });
  }
});

test("step 3 renews an expired installed sign-in in place, without any account on this computer", async t => {
  const page = await vpsOwnerPage(t, { selected: null, installed: { ...installedAccount, email: "owner@example.test", session: "reauthorize" } });
  assert.equal(page.element("review-button").textContent, "Refresh ChatGPT sign-in");
  await page.fire("review-button");
  assert.equal(page.dialog.root.open, true);
  const text = page.dialog.root.children.map(child => child.textContent).join(" ");
  assert.ok(text.includes("owner@example.test") && text.includes("root@new.example:22"), "the dialog names the account and the server");
  assert.deepEqual(page.sent("/api/siwc/vps/refresh"), []);
  await page.fire(page.dialog.start);
  assert.deepEqual(page.sent("/api/siwc/vps/refresh").map(({ input }) => input), [{ containerName: "chosen", networkName: "private",
    registrationId: installedId, launchMode: "system-browser", confirmed: true }]);
  assert.deepEqual(page.sent("/api/oauth/login"), [], "no new app and no account is added here");
  assert.equal(page.dialog.root.open, false);
  assert.equal(page.element("review-button").textContent, "Review sidecar update");
});

test("an expired sidecar that was rebuilt outside Relmio is updated first and signs in again after that", async t => {
  for (const stopped of [false, true]) await t.test(stopped ? "stopped" : "running", async t => {
    const page = await vpsOwnerPage(t, { installed: { ...installedAccount, session: "reauthorize" }, rebuilt: true, stopped });
    assert.equal(page.element("review-button").textContent, "Review sidecar update");
    assert.doesNotMatch(page.element("vps-owner-status").textContent, /Press Refresh/u);
    assert.match(page.element("vps-owner-pending").textContent, /rebuilt outside Relmio/u);
    assert.equal(page.element("vps-owner-refresh-row").hidden, true);
    await VPS_CHANGES["a sidecar update"].run(page);
    assert.equal(page.element("review-button").textContent, "Refresh ChatGPT sign-in");
    assert.match(page.element("vps-owner-status").textContent, /Press Refresh/u);
    await page.fire("review-button");
    await page.fire(page.dialog.start);
    const order = page.requests.map(({ path }) => path);
    assert.ok(order.indexOf("/api/siwc/vps/runtime-update/apply") < order.indexOf("/api/siwc/vps/refresh"));
    assert.equal(page.sent("/api/siwc/vps/refresh").length, 1);
    assert.equal(page.element("review-button").textContent, "Open installed sidecar", "nothing is left to do");
  });
});

test("a paused sidecar that was rebuilt outside Relmio is updated before it is looked up or started", async t => {
  for (const paused of ["here", "before"]) await t.test(paused, async t => {
    const page = await vpsOwnerPage(t, paused === "here" ? { rebuilt: true }
      : { installed: { ...installedAccount, planEnabled: false }, rebuilt: true, stopped: true });
    if (paused === "here") await VPS_CHANGES["a pause"].run(page);
    assert.equal(page.element("review-button").textContent, "Review sidecar update");
    assert.deepEqual(["vps-owner-inspect-row", "vps-owner-enable"].map(id => page.element(id).hidden), [true, true]);
    await VPS_CHANGES["a sidecar update"].run(page);
    assert.equal(page.errorText(), "");
    // The server forgot what it knew about the stopped one, so the page asks to look it up again.
    assert.deepEqual(["vps-owner-inspect-row", "vps-owner-enable"].map(id => page.element(id).hidden), [false, true]);
    await VPS_CHANGES["a stopped owner inspection"].run(page);
    assert.equal(page.element("vps-owner-enable").hidden, false);
  });
});

test("a sidecar whose container was removed is built again from its update review, also when it was signed out", async t => {
  const signedOut = { ...installedAccount, session: "signed-out", planEnabled: false };
  for (const installed of [installedAccount, signedOut]) await t.test(installed.session, async t => {
    const page = await vpsOwnerPage(t, { installed, removed: true });
    assert.match(page.element("vps-owner-pending").textContent, /container was removed/u);
    assert.doesNotMatch(page.element("vps-owner-update-status").textContent, /interrupted/u, "no update was started");
    assert.equal(page.element("vps-owner-refresh-row").hidden, true, "there is no sidecar to sign in yet");
    await VPS_CHANGES["a sidecar update"].run(page);
    assert.equal(page.sent("/api/siwc/vps/runtime-update/review")[0].input.registrationId, installedId);
    assert.deepEqual(page.sent("/api/disconnect"), []);
    assert.doesNotMatch(page.element("vps-owner-pending").textContent, /removed/u);
    assert.equal(page.element("review-button").textContent, "Open installed sidecar");
    if (installed !== signedOut) return;
    await VPS_CHANGES["a stopped owner inspection"].run(page);
    assert.equal(page.element("review-button").textContent, "Review replacement");
    assert.equal(page.element("vps-owner-refresh-row").hidden, false, "or the same account signs in again");
  });
});

test("a failed refresh stays in its dialog; the page leaves step 3 only when the server connection ended", async t => {
  for (const detached of [false, true]) {
    await t.test(detached ? "outcome unknown" : "refused", async subtest => {
      const page = await vpsOwnerPage(subtest, { installed: { ...installedAccount, session: "reauthorize" },
        refuse: { path: "/api/siwc/vps/refresh", error: "The new sign-in was not saved.", detached } });
      await page.fire("vps-owner-refresh");
      await page.fire(page.dialog.start);
      assert.equal(page.dialog.root.open, true);
      assert.ok(page.dialog.root.children.some(child => /was not saved/u.test(child.textContent)));
      await page.fire(page.dialog.cancel);
      assert.deepEqual(page.sent("/api/disconnect"), []);
      assert.equal(page.step(), detached ? "2" : "3");
      if (!detached) assert.equal(page.element("review-button").textContent, "Refresh ChatGPT sign-in", "it can be tried again");
    });
  }
});

test("the installed account of one server is never offered on the next one", async t => {
  const page = await vpsOwnerPage(t, { installed: { ...installedAccount, session: "reauthorize" } });
  assert.equal(page.element("vps-owner-refresh-row").hidden, false);
  await page.fire("disconnect-vps-button");
  page.server.refuse = { path: "/api/siwc/vps/status", error: "The installed owner could not be read." };
  await page.reach("another.example");
  assert.equal(page.element("vps-owner-refresh-row").hidden, true);
  assert.match(page.element("vps-owner-pending").textContent, /could not be read/u);
  await page.fire("review-button");
  assert.notEqual(page.dialog.root.open, true);
  assert.deepEqual(page.sent("/api/siwc/vps/refresh"), []);
});

test("a new setup without a ChatGPT account signs in while the server stays connected", async t => {
  const page = await vpsOwnerPage(t, { selected: null, installed: null });
  assert.equal(page.element("review-button").textContent, "Sign in with ChatGPT");
  await page.fire("review-button");
  assert.equal(page.step(), "1");
  assert.equal(page.element("chatgpt-setup").hidden, false);
  assert.deepEqual([...page.sent("/api/plan"), ...page.sent("/api/disconnect")], []);
  await page.fire('[data-siwc="new"]');
  await page.fire("signin-next");
  assert.equal(page.step(), "3");
  await page.choose();
  await page.fire("review-button");
  assert.equal(page.step(), "4");
  assert.equal(page.sent("/api/ssh/connect").length, 1, "the server was verified once");
});

test("a signed-out sidecar moves to another account on the same connection", async t => {
  const page = await vpsOwnerPage(t);
  await VPS_CHANGES["a sign-out"].run(page);
  await page.fire("refresh-vps-chatgpt");
  assert.equal(page.step(), "1");
  assert.deepEqual(page.sent("/api/oauth/login"), [], "a saved account can be chosen before a new one is added");
  await page.fire('[data-siwc="new"]');
  await page.fire("signin-next");
  await page.choose();
  await page.fire("review-button");
  assert.equal(page.step(), "4");
  assert.equal(page.element("vps-replacement-row").hidden, false);
  assert.equal(page.sent("/api/ssh/connect").length, 1);
});

test("a signed-out sidecar whose account is also signed in here signs in again, and only another account replaces it", async t => {
  const page = await vpsOwnerPage(t, { selected: { ...installedAccount, ownerRuntimeId: "wizard" } });
  await VPS_CHANGES["a sign-out"].run(page);
  assert.equal(page.element("review-button").textContent, "Refresh ChatGPT sign-in");
  await page.fire("vps-owner-replace");
  assert.equal(page.step(), "1", "another account is chosen first");
  assert.deepEqual(page.sent("/api/plan"), []);
});

test("the owner panel offers a sign-in refresh wherever a new sign-in helps, and resuming where it is enough", async () => {
  const page = await ownerCheckPage();
  const destination = { n8nContainerId: "a".repeat(64), networkId: "b".repeat(64) };
  const neverAllowed = { planPermission: "not-granted", planEnabled: false };
  for (const [name, state, account, refresh, enable] of [
    ["working", "owned", {}, true, false],
    ["expired", "owned", { session: "reauthorize" }, true, false],
    ["plan use never allowed", "owned", neverAllowed, true, false],
    ["paused", "owned", { planEnabled: false }, false, true],
    ["unfinished transfer", "owned", { ownership: "handoff-pending" }, false, false],
    ["stopped, not inspected", "stopped", null, false, false],
    ["stopped with plan use on", "stopped", {}, true, true],
    ["stopped and paused", "stopped", { planEnabled: false }, false, true],
    ["stopped and expired", "stopped", { session: "reauthorize" }, true, false],
    ["stopped, plan use never allowed", "stopped", neverAllowed, true, false],
    ["signed out", "stopped", { session: "signed-out", planEnabled: false }, true, false],
  ]) {
    page.renderVpsOwner({ state, registrationId: installedId, destination, ...(account && { account: { ...installedAccount, ...account } }) },
      { reviewedStopped: state === "stopped" && account !== null });
    assert.equal(page.element("vps-owner-refresh-row").hidden, !refresh, `${name}: refresh`);
    assert.equal(page.element("vps-owner-enable").hidden, !enable, `${name}: resume`);
  }
});

test("step 3 says in one line which account is installed and whether it needs anything", async () => {
  const page = await ownerCheckPage();
  const destination = { n8nContainerId: "a".repeat(64), networkId: "b".repeat(64) };
  const lines = [{ runtimeUpdateAvailable: true }, { runtimeUpdateAvailable: false },
    { runtimeUpdateAvailable: true, account: { ...installedAccount, session: "reauthorize" } }].map(status => {
    page.renderVpsOwner({ state: "owned", registrationId: installedId, account: installedAccount, destination, ...status });
    assert.equal(page.pending.hidden, false);
    return page.pending.textContent;
  });
  assert.ok(lines.every(line => line.includes(installedAccount.email)));
  assert.match(lines[0], /update is available/u);
  assert.match(lines[1], /up to date/u);
  assert.match(lines[2], /fresh ChatGPT sign-in/u);
  assert.doesNotMatch(lines[2], /up to date|update is available/u, "the sign-in comes first");
});

const VPS_OAUTH_ATTEMPT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const OTHER_VPS_OAUTH_ATTEMPT_ID = "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee";

// Execute the actual operation lifecycle and OAuth controls with fake browser/API boundaries.
async function vpsSignInHarness({ popupMode = "open", respond } = {}) {
  const script = await readFile("src/ui/app.js", "utf8");
  const extract = (startMarker, endMarker) => {
    const start = script.indexOf(startMarker);
    const end = script.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `missing VPS sign-in source: ${startMarker}`);
    return script.slice(start, end);
  };
  const sections = [
    extract("const OPERATION_INTERACTIVE_SELECTOR", "\nasync function runActiveOperationTask("),
    extract("function validateOAuthAttemptId(", "\nasync function recoverPendingOAuthAttempt("),
    extract('element("login-button").addEventListener("click"', '\nelement("stop-login-button")'),
  ];
  const nodes = new Map();
  const controlTypes = { "login-button": "BUTTON", "stop-login-button": "BUTTON",
    "back-button": "BUTTON", host: "INPUT", "network-select": "SELECT", "login-link": "A" };
  const element = (id) => {
    if (!nodes.has(id)) {
      const tagName = controlTypes[id] ?? "DIV";
      const node = { id, tagName, dataset: {}, attributes: new Map(), textContent: "",
        hidden: ["stop-login-button", "operation-progress", "global-error"].includes(id),
        addEventListener(_event, handler) { this.handler = handler; },
        getAttribute(name) { return this.attributes.get(name) ?? null; },
        setAttribute(name, value) { this.attributes.set(name, String(value)); },
        removeAttribute(name) { this.attributes.delete(name); },
        closest(selector) {
          if (selector === "[hidden]") return this.hidden ? this : null;
          return selector.split(",").some(part => part.trim() === `#${id}`) ? this : null;
        },
        contains(candidate) { return candidate === this; },
        focus() { document.activeElement = this; },
      };
      if (["BUTTON", "INPUT", "SELECT"].includes(tagName)) {
        node.disabled = ["stop-login-button", "network-select"].includes(id);
      }
      if (tagName === "INPUT") node.readOnly = false;
      nodes.set(id, node);
    }
    return nodes.get(id);
  };
  const controls = Object.keys(controlTypes).map(element);
  const document = { activeElement: element("login-button"), body: { dataset: {} },
    querySelectorAll: () => controls };
  element("login-button").textContent = "Continue with ChatGPT";
  element("login-button").setAttribute("aria-busy", "false");
  element("stop-login-button").textContent = "Stop ChatGPT sign-in";
  element("login-link").setAttribute("href", "/old-sign-in-link");
  element("setup-steps").setAttribute("aria-busy", "false");
  element("global-message").setAttribute("aria-live", "polite");
  const state = { operationBusy: false, operationOwner: 0, operationProgressTimer: null,
    step: 1, fingerprint: null, oauthRetryBlocked: false, oauthLoginGeneration: 0,
    oauthAttemptId: null, oauthLoginWindow: null, oauthCancellationMessage: "",
    loginIntent: { purpose: "sign-in" } };
  const harness = { state, element, document, calls: [], errors: [], opened: [],
    navigated: [], closedPopups: [], rendered: [], authorizedIntents: [], accountLoads: 0,
    planInvalidations: 0, timers: new Set() };
  const browserWindow = {
    open(...args) {
      harness.opened.push(args);
      if (popupMode === "throws") throw new Error("Popup blocked.");
      if (popupMode === "blocked") return null;
      const popup = { closed: false, opener: {},
        close() { this.closed = true; harness.closedPopups.push(this); },
        location: { replace(value) { harness.navigated.push(value); } } };
      harness.popup = popup;
      return popup;
    },
    setInterval() { const timer = {}; harness.timers.add(timer); return timer; },
    clearInterval(timer) { harness.timers.delete(timer); },
  };
  vm.runInNewContext(sections.join("\n"), {
    state, element, document, window: browserWindow, prepareSiwcBrowser, waitForSignIn,
    errorBox: element("global-error"),
    invalidateReviewedPlan() { harness.planInvalidations += 1; },
    clearError() { element("global-error").hidden = true; },
    selectChatGptSetup() {}, focusVisible(target) { target.focus(); },
    updateStepNavigation() {}, sshAuthentication: { sync() {} }, setCredentialInputsEnabled() {},
    renderAuthStatus(status, options) { harness.rendered.push({ status, options }); },
    async api(path, options = {}) {
      const stop = element("stop-login-button");
      const call = { path, method: options.method ?? "GET", body: options.body ?? null,
        attemptId: state.oauthAttemptId, operationBusy: state.operationBusy,
        stopVisible: !stop.hidden, stopDisabled: stop.disabled,
        opener: harness.popup?.opener, navigated: harness.navigated.at(-1) };
      harness.calls.push(call);
      if (respond) return respond(call, harness);
      if (path === "/api/oauth/login") return { launchMode: "same-browser", attemptId: VPS_OAUTH_ATTEMPT_ID };
      if (path === "/api/oauth/status") return { status: "success", attemptId: VPS_OAUTH_ATTEMPT_ID };
      throw new Error(`unexpected ${call.method} ${path}`);
    },
    siwc: {
      async authorized(value) { harness.authorizedIntents.push(value); return siwcAccount; },
      async load() { harness.accountLoads += 1; return siwcAccount; },
    },
    setMessage() {},
    showError(error) {
      harness.errors.push(error);
      element("global-error").hidden = false;
    },
  }, { filename: "vps-sign-in-ui.vm.js", timeout: 1_000 });
  harness.signIn = () => element("login-button").handler({ currentTarget: element("login-button") });
  return harness;
}

function assertVpsSignInIdle(harness) {
  const { state, element, document } = harness;
  assert.equal(state.operationBusy, false);
  assert.equal(state.oauthAttemptId, null);
  assert.equal(state.oauthLoginWindow, null);
  assert.equal(element("login-button").disabled, false);
  assert.equal(element("login-button").textContent, "Continue with ChatGPT");
  assert.equal(element("login-button").getAttribute("aria-busy"), "false");
  assert.equal(element("login-button").getAttribute("aria-disabled"), null);
  assert.equal(element("back-button").disabled, false);
  assert.equal(element("host").readOnly, false);
  assert.equal(element("network-select").disabled, true, "a previously disabled control stays disabled");
  assert.equal(element("stop-login-button").hidden, true);
  assert.equal(element("stop-login-button").disabled, true);
  assert.equal(element("stop-login-button").getAttribute("aria-busy"), "false");
  assert.equal(element("stop-login-button").textContent, "Stop ChatGPT sign-in");
  assert.equal(element("login-link").hidden, true);
  assert.equal(element("login-link").getAttribute("href"), null);
  assert.equal(element("operation-progress").hidden, true);
  assert.equal(element("setup-steps").getAttribute("aria-busy"), "false");
  assert.equal(element("global-message").getAttribute("aria-live"), "polite");
  assert.equal(document.body.dataset.operationBusy, "false");
  assert.equal(harness.timers.size, 0);
}

test("VPS sign-in reserves an isolated tab and navigates its exact same-browser attempt", async () => {
  const harness = await vpsSignInHarness();
  const pending = harness.signIn();
  assert.deepEqual(harness.opened, [["about:blank", "_blank"]], "the tab is reserved during the click");
  assert.equal(harness.popup.opener, null, "the wizard opener is severed before the API request");
  const start = harness.calls[0];
  assert.equal(start.path, "/api/oauth/login");
  assert.equal(start.method, "POST");
  assert.deepEqual({ ...start.body }, { purpose: "sign-in", launchMode: "same-browser" });
  assert.equal(start.opener, null);
  assert.equal(start.navigated, undefined, "the reserved tab waits for the returned attempt");
  await pending;
  const launchPath = `/__relmio/oauth/launch/${VPS_OAUTH_ATTEMPT_ID}`;
  assert.deepEqual(harness.navigated, [launchPath]);
  const poll = harness.calls.find(call => call.path === "/api/oauth/status");
  assert.equal(poll.navigated, launchPath, "navigation precedes polling");
  assert.equal(poll.attemptId, VPS_OAUTH_ATTEMPT_ID);
  assert.equal(poll.stopVisible, true);
  assert.equal(poll.stopDisabled, false);
  assert.equal(poll.operationBusy, true);
  assert.equal(harness.popup.closed, false, "a launched tab is not closed as an unused reservation");
  assert.equal(harness.errors.length, 0);
  assert.equal(harness.rendered.length, 1);
  assertVpsSignInIdle(harness);
});

test("VPS sign-in cancels the exact new attempt when its reserved tab closes before launch", async () => {
  const harness = await vpsSignInHarness({ respond(call, ui) {
    if (call.path === "/api/oauth/login") {
      ui.popup.closed = true;
      ui.state.oauthAttemptId = OTHER_VPS_OAUTH_ATTEMPT_ID;
      return { launchMode: "same-browser", attemptId: VPS_OAUTH_ATTEMPT_ID };
    }
    if (call.path === "/api/oauth/cancel") return { status: "cancelled", attemptId: VPS_OAUTH_ATTEMPT_ID };
    throw new Error(`unexpected ${call.path}`);
  } });
  await harness.signIn();
  assert.deepEqual(harness.calls.map(call => call.path), ["/api/oauth/login", "/api/oauth/cancel"],
    "the new attempt is cancelled before any status poll");
  const cancel = harness.calls[1];
  assert.equal(cancel.method, "POST");
  assert.deepEqual({ ...cancel.body }, { attemptId: VPS_OAUTH_ATTEMPT_ID });
  assert.equal(cancel.attemptId, OTHER_VPS_OAUTH_ATTEMPT_ID, "cancellation does not use mutable attempt state");
  assert.equal(cancel.stopVisible, false);
  assert.deepEqual(harness.navigated, []);
  assert.equal(harness.closedPopups.includes(harness.popup), true);
  assert.equal(harness.authorizedIntents.length, 0);
  assert.equal(harness.accountLoads, 1);
  assert.equal(harness.errors.length, 1);
  assert.match(harness.errors[0].message, /sign-in tab is unavailable/u);
  assertVpsSignInIdle(harness);
});

test("VPS sign-in requests one system-browser fallback when popup reservation is blocked", async (t) => {
  for (const popupMode of ["blocked", "throws"]) {
    await t.test(popupMode, async () => {
      const harness = await vpsSignInHarness({ popupMode, respond(call) {
        if (call.path === "/api/oauth/login") return { launchMode: "system-browser", attemptId: VPS_OAUTH_ATTEMPT_ID };
        if (call.path === "/api/oauth/status") return { status: "success", attemptId: VPS_OAUTH_ATTEMPT_ID };
        throw new Error(`unexpected ${call.path}`);
      } });
      await harness.signIn();
      const starts = harness.calls.filter(call => call.path === "/api/oauth/login");
      assert.equal(harness.opened.length, 1);
      assert.equal(starts.length, 1);
      assert.deepEqual({ ...starts[0].body }, { purpose: "sign-in", launchMode: "system-browser" });
      assert.equal(harness.calls.some(call => call.path === "/api/oauth/cancel"), false);
      assert.deepEqual(harness.navigated, []);
      assert.equal(harness.authorizedIntents.length, 1);
      assert.equal(harness.errors.length, 0);
      assertVpsSignInIdle(harness);
    });
  }
});

test("VPS sign-in ignores rapid repeated clicks during startup and pending status", { timeout: 1_000 }, async () => {
  const login = Promise.withResolvers();
  const status = Promise.withResolvers();
  const polling = Promise.withResolvers();
  const harness = await vpsSignInHarness({ respond(call) {
    if (call.path === "/api/oauth/login") return login.promise;
    if (call.path === "/api/oauth/status") { polling.resolve(); return status.promise; }
    throw new Error(`unexpected ${call.path}`);
  } });
  const first = harness.signIn();
  try {
    await harness.signIn();
    assert.equal(harness.state.operationBusy, true);
    assert.equal(harness.element("login-button").disabled, true);
    assert.equal(harness.element("host").readOnly, true);
    assert.equal(harness.element("stop-login-button").hidden, true);
    login.resolve({ launchMode: "same-browser", attemptId: VPS_OAUTH_ATTEMPT_ID });
    await polling.promise;
    harness.document.activeElement = harness.element("stop-login-button");
    await harness.signIn();
    assert.equal(harness.element("stop-login-button").hidden, false);
    assert.equal(harness.element("stop-login-button").disabled, false);
    assert.equal(harness.state.oauthLoginGeneration, 1);
    assert.equal(harness.planInvalidations, 1);
    assert.equal(harness.opened.length, 1);
    assert.equal(harness.calls.filter(call => call.path === "/api/oauth/login").length, 1);
    assert.equal(harness.calls.filter(call => call.path === "/api/oauth/status").length, 1);
  } finally {
    login.resolve({ launchMode: "same-browser", attemptId: VPS_OAUTH_ATTEMPT_ID });
    status.resolve({ status: "success", attemptId: VPS_OAUTH_ATTEMPT_ID });
    await first;
  }
  assert.equal(harness.errors.length, 0);
  assert.equal(harness.authorizedIntents.length, 1);
  assert.equal(harness.document.activeElement, harness.element("login-button"));
  assertVpsSignInIdle(harness);
});

test("VPS sign-in restores controls after startup and polling failures", async (t) => {
  for (const phase of ["startup", "polling"]) {
    await t.test(phase, async () => {
      const harness = await vpsSignInHarness({ respond(call, ui) {
        if (call.path === "/api/oauth/login" && phase !== "startup") {
          return { launchMode: "same-browser", attemptId: VPS_OAUTH_ATTEMPT_ID };
        }
        if (call.path === "/api/oauth/status") {
          assert.equal(call.stopVisible, true);
          assert.equal(call.stopDisabled, false);
          ui.document.activeElement = ui.element("stop-login-button");
        }
        throw new Error(`${phase} failed`);
      } });
      await harness.signIn();
      assert.equal(harness.errors.length, 1);
      assert.equal(harness.errors[0].message, `${phase} failed`);
      assert.equal(harness.authorizedIntents.length, 0);
      assert.equal(harness.accountLoads, 1);
      assert.equal(harness.popup.closed, phase === "startup", "only an unused reserved tab is closed");
      assert.equal(harness.document.activeElement, harness.element("login-button"));
      assertVpsSignInIdle(harness);
    });
  }
});

test("VPS sign-in keeps waiting past the old page limit until the server ends the attempt", async (t) => {
  t.mock.method(globalThis, "setTimeout", (resume) => setImmediate(resume));
  let polls = 0;
  const harness = await vpsSignInHarness({ respond(call) {
    if (call.path === "/api/oauth/login") return { launchMode: "same-browser", attemptId: VPS_OAUTH_ATTEMPT_ID };
    if (call.path !== "/api/oauth/status") throw new Error(`unexpected ${call.path}`);
    polls += 1;
    return polls <= 400 ? { status: "pending", attemptId: VPS_OAUTH_ATTEMPT_ID }
      : { status: "error", error: "ChatGPT sign-in expired. Start again.", attemptId: VPS_OAUTH_ATTEMPT_ID };
  } });
  await harness.signIn();
  assert.equal(polls, 401, "the page polled past its old 330-poll limit");
  assert.equal(harness.errors.length, 1);
  assert.match(harness.errors[0].message, /ChatGPT sign-in expired/u, "the server's expiry ends the wait");
  assert.equal(harness.authorizedIntents.length, 0);
  assertVpsSignInIdle(harness);
});

test("VPS sign-out reports the image sign-out result beside the session change", async () => {
  const script = await readFile("src/ui/app.js", "utf8");
  const start = script.indexOf("function imagesRevocationText(");
  const end = script.indexOf("\nfor (const [id, action] of [", start);
  assert.ok(start >= 0 && end > start, "missing VPS owner actions");
  const signOut = async (imagesRevocation) => {
    const nodes = new Map();
    const element = (id) => {
      if (!nodes.has(id)) nodes.set(id, { checked: true, textContent: "" });
      return nodes.get(id);
    };
    const messages = [];
    const context = {
      state: { vpsOwner: { account: siwcAccount, containerName: "relmio", networkName: "n8n" } },
      element, clearError() {}, showError(error) { throw error; }, renderVpsOwner() {}, checkVpsOwner: async () => true,
      setMessage: (text) => messages.push(text),
      runOperation: async (_button, _label, work) => work(),
      api: async () => ({ account: siwcAccount, runtimeStopped: true, revocation: "confirmed", imagesRevocation }),
    };
    vm.runInNewContext(script.slice(start, end), context);
    await context.manageVpsOwner("sign-out", {});
    assert.equal(element("vps-owner-status").textContent, messages.at(-1));
    return messages.at(-1);
  };
  const plain = await signOut(undefined);
  assert.equal(await signOut("not-applicable"), plain, "no image add-on, nothing to report");
  const expectations = {
    confirmed: { says: /OpenAI confirmed its revocation/u, warns: false },
    unconfirmed: { says: /OpenAI did not confirm its revocation/u, warns: false },
    unknown: { says: /could not confirm the image sign-out/u, warns: true },
    unavailable: { says: /image sign-out helper was unavailable/u, warns: true },
  };
  for (const [result, { says, warns }] of Object.entries(expectations)) {
    const text = await signOut(result);
    assert.ok(text.startsWith(plain) && text.length > plain.length, `${result}: the image result follows the session result`);
    assert.match(text, says, result);
    // Only a confirmed result may claim revocation; uncertain results must warn.
    assert.equal(/OpenAI confirmed its revocation/u.test(text), result === "confirmed", result);
    assert.equal(/may still be active/u.test(text), warns, result);
  }
});
