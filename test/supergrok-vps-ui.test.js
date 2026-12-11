import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { wizardApiError } from "../src/ui/session.js";
import { sameSshIdentity } from "../src/ui/ssh-form.js";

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
    token: "fixture", element, state, wizardApiError, sameSshIdentity,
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
