import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { wizardApiError } from "../src/ui/session.js";
import { findingError, recommendedContainer, sameSshIdentity, topFinding } from "../src/ui/ssh-form.js";

const source = await readFile(new URL("../src/ui/supergrok-vps.js", import.meta.url), "utf8");
const slice = (from, to) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return source.slice(start, end);
};
const script = [
  slice("function showClientKey(", "\nlet sshIdentityDecision"),
  slice("async function api(", "\nfunction selectedBoundary"),
  slice("function showReceipt(", "\nfunction syncConnectionControls"),
  slice('element("apply-button").addEventListener', '\nelement("models-button").addEventListener'),
].join("\n");
const identity = { host: "grok.example", port: 22, fingerprint: `SHA256:${"a".repeat(43)}`, username: "root", authentication: "password",
  privilege: "root", loginUid: 0, effectiveUid: 0, scope: "vps", generation: 1 };
const installed = { state: "healthy", installId: "a".repeat(32), clientKey: "b".repeat(64), credentialShownOnce: true };

// The SSH guard clears the live controls and drops its identity when the server changes.
function rejectIdentity(page) {
  page.element("client-key").textContent = "";
  page.element("settings-panel").hidden = true;
  page.identity = null;
  throw new Error("The authenticated VPS changed. Disconnect and reconnect before discovering, reviewing or applying this action.");
}

// Runs the page's Apply handler against one apply response.
function page({ result, action = "install", after = async () => {}, refreshStatus = async () => {} }) {
  const nodes = new Map();
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, { id, value: "", textContent: "", checked: true, hidden: true, addEventListener(_name, handler) { this.click = handler; } });
    return nodes.get(id);
  };
  const state = { plan: { action, containerName: "n8n", networkName: "n8n_default", planId: "reviewed" }, loginGeneration: 0, status: null };
  const view = { element, state, identity, calls: [], errors: [], refreshes: 0, message: "" };
  runInNewContext(script, {
    token: "fixture", element, state, wizardApiError, sameSshIdentity, currentView: "settings-panel",
    showInstallSuccess(mark) { view.success = mark.id; },
    fetch: async path => { view.calls.push(path); return { ok: true, status: 200, json: async () => result }; },
    sshSession: { before: async () => {}, after: (path, value) => after(view, path, value), adoptedIdentity: () => view.identity },
    showError(error) { view.errors.push(error.message); },
    invalidateReview() { state.plan = null; },
    refreshStatus() { view.refreshes++; return refreshStatus(view); },
    stopLoginPolling() {}, scheduleLoginPoll() {},
    setMessage(text) { view.message = text; },
    perform(_label, work) { view.running = work().catch(error => { view.errors.push(error.message); }); },
  });
  view.apply = async () => { element("apply-button").click(); await view.running; };
  return view;
}

test("SuperGrok keeps a new key in only the live field after confirming the same installation", async () => {
  const view = page({ result: installed, refreshStatus: async ({ element, state }) => {
    state.status = { installId: installed.installId };
    element("settings-panel").hidden = false;
  } });
  await view.apply();
  assert.equal(view.element("key-receipt").hidden, false);
  assert.equal(view.element("key-receipt-value").textContent, "");
  assert.equal(view.element("key-receipt-destination").textContent, "Issued for root@grok.example:22, SuperGrok companion for n8n n8n on network n8n_default.");
  assert.equal(view.element("key-receipt-lock").hidden, true);
  assert.equal(view.element("client-key").textContent, installed.clientKey);
  assert.deepEqual(view.errors, []);
});

test("a failed identity check right after install keeps the bearer in the receipt only", async () => {
  const view = page({ result: installed, after: async (current, path) => { if (path === "/api/vps/supergrok/apply") rejectIdentity(current); } });
  await view.apply();
  assert.equal(view.element("key-receipt-value").textContent, installed.clientKey, "the successful response is not discarded");
  assert.equal(view.element("key-receipt").hidden, false);
  assert.equal(view.element("client-key").textContent, "");
  assert.equal(view.element("settings-panel").hidden, true);
  assert.equal(view.refreshes, 0, "no further remote read on the changed connection");
  assert.match(view.errors[0], /authenticated VPS changed/u);
});

test("an identity change during the status refresh never writes the old bearer into the live field", async () => {
  const view = page({ result: installed, refreshStatus: rejectIdentity });
  await view.apply();
  assert.equal(view.element("key-receipt-value").textContent, installed.clientKey);
  assert.equal(view.element("client-key").textContent, "", "the field the guard cleared stays empty");
  assert.equal(view.element("settings-panel").hidden, true);
  assert.match(view.errors[0], /authenticated VPS changed/u);

  // A refresh that answers for another verified server leaves the live field alone too.
  const other = page({ result: installed, refreshStatus: async (current) => {
    current.state.status = { installId: installed.installId };
    current.identity = { ...identity, host: "other.example", generation: 2 };
  } });
  await other.apply();
  assert.equal(other.element("key-receipt-value").textContent, installed.clientKey);
  assert.equal(other.element("client-key").textContent, "");
});

test("a first status after install that reports another installation keeps the bearer in the receipt only", async () => {
  const view = page({ result: installed, refreshStatus: async ({ state }) => {
    state.status = { installId: "c".repeat(32) };
  } });
  view.element("client-key").textContent = "earlier-bearer";
  await view.apply();
  assert.equal(view.element("client-key").textContent, "", "neither bearer is offered as the current one");
  assert.equal(view.element("key-receipt-value").textContent, installed.clientKey);
  assert.equal(view.element("key-receipt").hidden, false);
});

test("a kept operation lock shows its note with the bearer, and removal clears the receipt", async () => {
  const view = page({ result: { ...installed, operationLockRetained: true } });
  await view.apply();
  assert.equal(view.element("key-receipt-value").textContent, installed.clientKey);
  assert.equal(view.element("key-receipt-lock").hidden, false);

  const removal = page({ result: { state: "absent", removed: true }, action: "remove" });
  removal.element("key-receipt").hidden = false;
  removal.element("key-receipt-value").textContent = installed.clientKey;
  await removal.apply();
  assert.equal(removal.element("key-receipt").hidden, true);
  assert.equal(removal.element("key-receipt-value").textContent, "");
});

test("only a healthy verified install requests the Ready success moment", async () => {
  for (const [action, result, status, expected] of [
    ["install", installed, installed, "install-success"],
    ["sign-in", installed, installed, undefined],
    ["install", { ...installed, operationLockRetained: true }, installed, undefined],
    ["install", { ...installed, sshIdentityUnverified: true }, installed, undefined],
    ["install", installed, { ...installed, state: "partial" }, undefined],
    ["install", installed, { ...installed, installId: "another" }, undefined],
  ]) {
    const view = page({ action, result, refreshStatus: async view => { view.state.status = status; } });
    await view.apply();
    assert.deepEqual(view.errors, []);
    assert.equal(view.success, expected, action);
  }
});

const settle = () => new Promise(resolve => setImmediate(resolve));

// The whole page on a fake document, connected and past discovery.
async function wholePage(replies = {}) {
  const nodes = new Map();
  const timers = [];
  const calls = [];
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, {
      id, value: "", textContent: "", checked: false, hidden: false, disabled: false, isConnected: true, dataset: {}, handlers: {}, attributes: new Map(),
      classList: { toggle() {} }, addEventListener(name, fn) { this.handlers[name] = fn; },
      setAttribute(name, value) { this.attributes.set(name, value); }, getAttribute(name) { return this.attributes.get(name) ?? null; },
      removeAttribute(name) { this.attributes.delete(name); }, toggleAttribute() {}, contains: () => false, closest: () => null,
      querySelector() { return this; }, focus() {}, scrollIntoView() {}, getClientRects: () => [{}],
      getBoundingClientRect: () => ({ top: 100, bottom: 130 }),
      replaceChildren(...children) { this.value = children[0]?.value ?? ""; },
    });
    return nodes.get(id);
  };
  const answers = {
    "/api/discover": { containers: [{ name: "n8n", image: "n8nio/n8n" }] },
    "/api/networks": { networks: ["n8n_default"], recommended: "n8n_default" },
    "/api/vps/supergrok/status": installed, ...replies,
  };
  const actions = ["install", "sign-in", "cancel-sign-in", "remove"].map(action => Object.assign(element(action), { dataset: { action } }));
  element("login-state").textContent = "Sign in with Grok, then save these values.";
  runInNewContext(source.replace(/^import .*;\r?\n/gmu, ""), {
    readWizardSession: () => "fixture", initWizardTopbar() {}, wizardApiError, sameSshIdentity, findingError, recommendedContainer, topFinding,
    renderConnectRecipe() {}, flashCopied() {}, showInstallSuccess() {}, whenVisible: run => run(), clearConnectFindings() {}, showConnectFindings: () => null,
    renderNextStep() {}, bindHostingReadiness() {}, bindFingerprintHelper() {}, supportsServerHosting: () => true, clearFieldError() {}, markRejectedField: text => text,
    bindSshAuthentication: () => ({ sync() {}, request: () => ({}) }),
    createCredentialSshGuard: () => ({ before: async () => {}, after: async () => {}, adoptCurrent: async () => {}, refreshHostReport() {}, adoptedIdentity: () => identity }),
    MutationObserver: class { observe() {} }, getComputedStyle: () => ({}), innerHeight: 720,
    window: { setInterval: () => 1, clearInterval() {}, clearTimeout() {}, setTimeout(run) { timers.push(run); return timers.length; },
      addEventListener(name, fn) { element("window").handlers[name] = fn; } },
    document: { body: { dataset: {} }, getElementById: element, addEventListener() {}, createElement: () => ({}),
      querySelector: () => element("topbar"), querySelectorAll: selector => selector === "[data-action]" ? actions : [] },
    fetch: async (path, { body }) => { calls.push(path + body); const answer = answers[path] ?? {}; return { ok: true, status: 200, json: async () => answer }; },
  });
  await settle();
  const apply = async (action, result) => {
    answers["/api/vps/supergrok/plan"] = { action, containerName: element("container").value, networkName: element("network").value,
      operationLockPath: "/docker/n8n-openai-oauth/.supergrok-operation.lock",
      temporaryBuildStatePath: ["install", "sign-in", "sign-out"].includes(action) ? "/docker/n8n-openai-oauth/.supergrok-operation.lock/buildx" : null };
    answers["/api/vps/supergrok/apply"] = result;
    element(action).handlers.click(); await settle();
    element("confirm-action").checked = true;
    element("apply-button").handlers.click(); await settle();
  };
  const poll = async () => { timers.pop()(); await settle(); };
  return { element, answers, calls, apply, poll };
}

test("SuperGrok drops a typed Relmio key with the server, n8n, network or key it was typed for", async () => {
  const { element, apply, calls } = await wholePage();
  for (const [action, run] of Object.entries({
    server: () => element("host").handlers.input(),
    container: () => element("container").handlers.change(),
    network: () => element("network").handlers.change(),
    pagehide: () => element("window").handlers.pagehide(),
    "new key": () => apply("install", installed),
    disconnect: () => element("disconnect-button").handlers.click(),
  })) {
    element("saved-client-key").value = "typed-for-the-old-server";
    await run(); await settle();
    assert.equal(element("saved-client-key").value, "", action);
  }
  assert.equal(calls.some(call => call.includes("typed-for")), false);
});

test("SuperGrok's key card shows its value whenever the settings with the key are off screen", async () => {
  const { element, apply } = await wholePage();
  await apply("install", installed);
  const card = () => [element("key-receipt-value").textContent, element("copy-receipt").hidden];
  assert.equal(element("client-key").textContent, installed.clientKey);
  assert.deepEqual(card(), ["", true], "the settings show the key");
  element("settings-back").handlers.click();
  assert.deepEqual(card(), [installed.clientKey, false]);
  element("selection-continue").handlers.click();
  assert.deepEqual(card(), ["", true]);
});

test("SuperGrok stops asking for the Grok page once that sign-in is off screen", async () => {
  for (const [action, end] of Object.entries({
    cancel: ({ apply }) => apply("cancel-sign-in", { state: "cancelled", installId: installed.installId }),
    container: ({ element }) => element("container").handlers.change(),
    network: ({ element }) => element("network").handlers.change(),
    server: ({ element }) => element("host").handlers.input(),
  })) {
    const page = await wholePage({ "/api/vps/supergrok/login-status": { state: "pending", userCode: "ABCD-EFGH", verificationUrl: "https://accounts.x.ai/device" } });
    await page.apply("sign-in", { state: "pending", installId: installed.installId });
    await page.poll();
    assert.match(page.element("login-state").textContent, /official Grok page/u);
    await end(page); await settle();
    assert.equal(page.element("login-panel").hidden, true, action);
    assert.equal(page.element("login-state").textContent, "Sign in with Grok, then save these values.", action);
  }
});
