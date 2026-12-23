import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { siwcAccount, siwcInstallResult } from "./helpers/siwc-wizard.js";
import { accountUiState, createSiwcRefresh, normalizeSiwcAccount, siwcErrorFromResponse, siwcErrorText } from "../src/ui/siwc-controls.js";

async function harness() {
  const source = await readFile(new URL("../src/ui/local.js", import.meta.url), "utf8");
  const start = source.indexOf("function renderInstalledSiwcModels(");
  const end = source.indexOf("\nfunction renderInstallResult", start);
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, { children: [], textContent: "", hidden: false,
      replaceChildren(...children) { this.children = children; }, append(child) { this.children.push(child); } });
    return nodes.get(id);
  };
  const render = runInNewContext(`${source.slice(start, end)}; renderInstalledSiwcModels`, {
    element, state: { catalogLabels: new Map() }, document: { createElement: () => ({}) },
    accountUiState, siwcErrorFromResponse, siwcErrorText,
  });
  return { element, render };
}

test("installed model choices clear stale catalog entries and retain only current account models", async () => {
  const { element, render } = await harness();
  render(["listed-model-a", "listed-model-b"], siwcAccount);
  assert.equal(element("installed-siwc-model").children.length, 2);
  const listed = element("installed-siwc-model-status").textContent;
  assert.ok(listed);
  render([], siwcAccount, { readiness: "unverified", runtimeState: "running",
    catalogFailure: { error: "Catalog unavailable", status: 503, recovery: "retry-later" } });
  assert.equal(element("installed-siwc-model").children.length, 0);
  assert.equal(element("installed-siwc-model").disabled, true);
  assert.equal(element("installed-siwc-usage-recovery").hidden, true);
  const unavailable = element("installed-siwc-model-status").textContent;
  assert.ok(unavailable && unavailable !== listed);
  const problem = "Catalog unavailable <untrusted>";
  render([], siwcAccount, { readiness: "unverified", runtimeState: "running",
    catalogFailure: { error: problem, status: 429, recovery: "manage-usage" } });
  assert.equal(element("installed-siwc-model").children.length, 0);
  assert.equal(element("installed-siwc-model").disabled, true);
  const failed = element("installed-siwc-model-status").textContent;
  assert.ok(failed && failed !== listed && failed !== unavailable);
  assert.equal(element("installed-siwc-model-diagnostic").textContent, problem);
  assert.equal(element("installed-siwc-usage-recovery").hidden, false);
  render([], siwcAccount);
  assert.notEqual(element("installed-siwc-model-status").textContent, failed);
  assert.equal(element("installed-siwc-model-diagnostic").textContent, "");
  assert.equal(element("installed-siwc-usage-recovery").hidden, true);
  render(["listed-model-b"], siwcAccount);
  assert.equal(element("installed-siwc-model-status").textContent, listed);
  assert.equal(element("installed-siwc-model").disabled, false);
});

test("post-transfer finalization failure keeps recovery visible and disables plan-use controls", async () => {
  const { element, render } = await harness();
  render(["listed-model"], siwcAccount, { readiness: "unverified", runtimeState: "running",
    finalizationFailure: { error: "Final journal write failed", recovery: "review-again" } });
  assert.equal(element("installed-siwc-models").hidden, false);
  assert.equal(element("installed-siwc-model").disabled, true);
  assert.equal(element("installed-siwc-plan-badge").hidden, true);
  assert.ok(element("installed-siwc-model-status").textContent.length > 0);
});

test("a local finalization failure holds the one-time key instead of telling the person to use it", async () => {
  const source = await readFile(new URL("../src/ui/local.js", import.meta.url), "utf8");
  const start = source.indexOf("function renderInstalledSiwcModels(");
  const end = source.indexOf("\nfunction setChatTesterStatus", start);
  const run = (result) => {
    const nodes = new Map();
    const element = (id) => {
      if (!nodes.has(id)) nodes.set(id, { children: [], attributes: new Map(), textContent: "", hidden: false, disabled: false, open: true,
        replaceChildren(...children) { this.children = children; }, append(child) { this.children.push(child); },
        prepend(...children) { this.children.unshift(...children); },
        querySelector(selector) { return id === "result-credential-row" && selector === "dd" ? element("result-credential-value") : null; },
        toggleAttribute(name, on) { if (on) this.attributes.set(name, ""); else this.attributes.delete(name); } });
      return nodes.get(id);
    };
    const state = { catalogLabels: new Map(), chatTester: {} };
    const render = runInNewContext(`${source.slice(start, end)}; renderInstallResult`, {
      element, state, document: { createElement: () => ({}) },
      accountUiState, normalizeSiwcAccount, siwcErrorFromResponse, siwcErrorText,
      isN8nLocalModel: () => false, isN8nSidecar: (target) => target === "n8n-openai-oauth",
      isN8nSuperGrok: () => false, isN8nAssistant: () => false, isN8nStack: () => false,
      isGrokBuild: () => false, isCodexChat: () => false, clearLocalModelPoll() {},
      renderInstalledSiwcOwner() {},
      renderReadyRecipe(companion) { assert.equal(companion, "chatgpt"); },
      appendPolicyNotice(container, heading, detail) { container.heading = heading; container.detail = detail; },
    });
    render({ ...siwcInstallResult(), target: "n8n-openai-oauth", endpoint: "http://n8n-openai-oauth:10531/v1",
      networkName: "n8n_default", ...result });
    return { element, state };
  };
  const ready = run({});
  const held = run({ finalizationFailure: { error: "Final journal write failed", recovery: "review-again" } });
  assert.notEqual(held.element("done-detail").textContent, ready.element("done-detail").textContent);
  assert.notEqual(held.element("client-warning").heading, ready.element("client-warning").heading);
  assert.notEqual(held.element("client-warning").detail, ready.element("client-warning").detail);
  assert.equal(held.element("installed-siwc-plan-badge").hidden, true);
  assert.equal(held.element("installed-siwc-model").disabled, true);
  assert.equal(held.state.installedSiwcModelLocked, true);
  assert.equal(ready.element("installed-siwc-model").disabled, false);
  assert.equal(ready.state.installedSiwcModelLocked, false);
  assert.equal(ready.element("local-siwc-owner").open, false, "session changes start collapsed on the Ready step");
  assert.equal(held.element("result-credential-value").children[0], held.element("result-credential"));
  assert.equal(held.element("ready-n8n-recipe").attributes.has("data-key-held"), true);
  assert.equal(ready.element("ready-n8n-recipe").attributes.has("data-key-held"), false);
  assert.ok(ready.element("ready-install-notes").children.includes(ready.element("client-warning")),
    "healthy installation facts can sit in the optional details");
  assert.ok(held.element("ready-safety-list").children.includes(held.element("client-warning")),
    "a held-key warning stays beside the key");
});

test("the Ready plan badge clears after pausing, changing companion and leaving Ready", async () => {
  const source = await readFile(new URL("../src/ui/local.js", import.meta.url), "utf8");
  const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
  const nodes = new Map();
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, { hidden: true, checked: false, textContent: "", children: [],
      attributes: new Set(), toggleAttribute(name, on) { if (on) this.attributes.add(name); else this.attributes.delete(name); },
      replaceChildren(...children) { this.children = children; }, append(child) { this.children.push(child); } });
    return nodes.get(id);
  };
  const state = { catalogLabels: new Map(), installedOwner: { target: "n8n-openai-oauth", account: siwcAccount } };
  const ui = runInNewContext([
    between("function renderInstalledSiwcModels(", "\nfunction renderN8nCredentialStatus"),
    between("async function manageInstalledSiwc(", "\nfor (const [id, action]"),
    between("function renderClaudeManagement(", "\n// Manage and Ready"),
    between("function showStep(step,", "\nasync function api"),
    "({ renderInstalledSiwcModels, manageInstalledSiwc, renderClaudeManagement, showStep });",
  ].join("\n"), {
    state, element, accountUiState, normalizeSiwcAccount, siwcErrorFromResponse, siwcErrorText,
    document: { body: { dataset: {} }, createElement: () => ({}), querySelectorAll: () => [] },
    window: { scrollTo() {} }, preferredScrollBehavior: () => "auto",
    api: async (_path, { body }) => ({ account: { ...siwcAccount, planEnabled: false,
      session: body.action === "sign-out" ? "signed-out" : "connected" }, runtimeStopped: true }),
    setBusy: () => true, clearError() {}, clearChatTesterState() {}, renderInstalledSiwcOwner() {},
    imagesRevocationText: () => "", setMessage() {}, showError(error) { throw error; },
    normalizeN8nClaudeDashboardSnapshot() {}, renderClaudeStatus() {}, renderReadyRecipe() {},
    setClaudeAuthStatus() {}, updateClaudeKeepLogin() {}, showClaudeView() {},
  });
  const ready = () => {
    ui.renderInstalledSiwcModels(["gpt-5.4"], siwcAccount);
    ui.showStep(4);
    assert.equal(element("installed-siwc-plan-badge").hidden, false);
  };
  ready();
  element("ready-n8n-recipe").hidden = false;
  element("local-siwc-owner-confirm").checked = true;
  await ui.manageInstalledSiwc("disable-plan", {});
  assert.equal(element("installed-siwc-plan-badge").hidden, true, "paused plan is not shown as in use");
  assert.equal(element("ready-n8n-recipe").hidden, true, "management without a key has no recipe");
  ready();
  element("ready-n8n-recipe").hidden = false;
  element("result-credential").textContent = "one-time-key";
  await ui.manageInstalledSiwc("sign-out", {});
  assert.equal(element("installed-siwc-plan-badge").hidden, true);
  assert.equal(element("ready-n8n-recipe").hidden, false, "the key remains visible after sign-out");
  assert.equal(element("ready-n8n-recipe").attributes.has("data-key-held"), true);
  assert.equal(element("result-credential").textContent, "one-time-key");
  ready();
  ui.renderClaudeManagement({ models: ["claude-sonnet-5-5"] });
  assert.equal(element("installed-siwc-plan-badge").hidden, true, "Claude management has no ChatGPT badge");
  ready();
  ui.showStep(1);
  assert.equal(element("installed-siwc-plan-badge").hidden, true, "leaving Ready clears the badge itself");
});

// The installed account panel with its real handlers and refresh dialog. `answer` replies to each request.
async function ownerPanel(t, { target = "n8n-openai-oauth", state: serviceState = "healthy", reviewedStopped = false,
  account = {}, ...snapshot }, answer) {
  const source = await readFile(new URL("../src/ui/local.js", import.meta.url), "utf8");
  const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const calls = [];
  const errors = [];
  const messages = [];
  const page = { calls, errors, messages, focused: null };
  const make = () => {
    const listeners = {};
    return { listeners, hidden: false, checked: false, disabled: false, textContent: "", children: [],
      append(...children) { this.children.push(...children); },
      setAttribute() {}, removeAttribute() {}, toggleAttribute() {},
      addEventListener(name, listener) { listeners[name] = listener; }, focus() { page.focused = this; },
      showModal() { this.open = true; }, close() { this.open = false; listeners.close(); } };
  };
  const nodes = new Map();
  const element = (id) => nodes.get(id) ?? nodes.set(id, make()).get(id);
  const api = async (path, { body } = {}) => {
    calls.push({ path, ...(body ? { body: JSON.parse(JSON.stringify(body)) } : {}) });
    const reply = answer(path);
    if (reply instanceof Error) throw reply;
    return reply;
  };
  globalThis.document = { createElement: make };
  t.after(() => { delete globalThis.document; });
  const dialog = element("siwc-refresh");
  const ui = runInNewContext([
    between("function renderInstalledSiwcOwner(", "\nfunction showDashboardRotationReview"),
    between("function updateInstalledOwnerApproval()", '\nelement("local-siwc-replace").addEventListener'),
    "({ renderInstalledSiwcOwner, showDashboardSiwcOwner });",
  ].join("\n"), {
    state: {}, element, api, accountUiState, normalizeSiwcAccount, siwcRefresh: createSiwcRefresh({ root: dialog, api }),
    isCodexChat: (value) => value === "codex-chat", imagesRevocationText: () => "", renderInstalledImages() {},
    resetDashboardActionReview() {}, clearChatTesterState() {}, showStep() {}, clearError() {}, setBusy: () => true,
    showError: (error) => errors.push(error.message), setMessage: (text) => messages.push(text),
  });
  const press = (button) => { button.listeners.click({ currentTarget: button }); return settle(); };
  ui[reviewedStopped ? "renderInstalledSiwcOwner" : "showDashboardSiwcOwner"]({
    target, state: serviceState, reviewedStopped, label: "ChatGPT", snapshot: { endpoint: "http://127.0.0.1:14501/",
      registrationId: siwcAccount.registrationId, migrationRequired: false, ...snapshot,
      auth: { configured: true, ...(account ? { account: { ...siwcAccount, ...account } } : {}) } } });
  return Object.assign(page, { element, press: (name) => press(element(`local-siwc-${name}`)),
    // The dialog's own first button, and Escape or Cancel.
    signIn: () => press(dialog.children.at(-1).children[0]),
    cancel: () => { dialog.close(); return settle(); },
    asks: () => dialog.children.map((child) => child.textContent).join(" "),
    approve: (id) => { const box = element(id); box.checked = true; box.listeners.change?.({ currentTarget: box }); },
    status: () => element("local-siwc-owner-status").textContent,
    offered: () => ["update", "inspect", "refresh", "enable", "disable", "logout", "replace"]
      .filter((name) => !element(`local-siwc-${name}`).hidden) });
}

// Each target, its routes, and what a Codex request adds to the sidecar's body.
const INSTALLED_CHATGPT = [
  ["n8n-openai-oauth", "/api/local/n8n/siwc", {}],
  ["codex-chatgpt", "/api/local/siwc", { target: "codex-chatgpt" }],
  ["codex-chat", "/api/local/siwc", { target: "codex-chat" }],
];
const EXPIRED = { session: "reauthorize", planEnabled: false };
const SIGNED_OUT = { state: "stopped", reviewedStopped: true, account: { session: "signed-out", planEnabled: false } };

test("the installed ChatGPT panel offers only the actions its state needs", async (t) => {
  const update = { runtimeUpdateAvailable: true };
  for (const [service, offered, status] of [
    [{}, ["refresh", "disable", "logout"], /Using ChatGPT plan\.$/u],
    [{ account: EXPIRED }, ["refresh", "logout"], /Needs a fresh ChatGPT sign-in\.$/u],
    [SIGNED_OUT, ["refresh", "replace"], /Signed out\.$/u],
    // Plan use that was never allowed needs a new sign-in; a paused plan only needs its own button.
    [{ account: { planPermission: "not-granted", planEnabled: false } }, ["refresh", "logout"], /./u],
    [{ state: "stopped", reviewedStopped: true, account: { planEnabled: false } }, ["enable", "logout"], /Plan use paused\.$/u],
    [{ state: "stopped", reviewedStopped: true }, ["refresh", "enable", "disable", "logout"], /Using ChatGPT plan\.$/u],
    [{ state: "stopped", account: null }, ["inspect"], /is stopped/u],
    [update, ["update", "refresh", "disable", "logout"], /Using ChatGPT plan\.$/u],
    [{ account: EXPIRED, ...update }, ["update", "refresh", "logout"], /Needs a fresh ChatGPT sign-in\.$/u],
    [{ state: "stopped", account: null, ...update }, ["update", "inspect"], /is stopped/u],
    // An interrupted update leaves a connection that only another update can finish.
    [{ state: "partial", account: null, ...update }, ["update"], /Update it/u],
  ]) {
    const page = await ownerPanel(t, service);
    assert.deepEqual(page.offered(), offered, JSON.stringify(service));
    assert.match(page.status(), status, JSON.stringify(service));
  }
});

test("a panel refresh keeps the one-time key and continues with the renewed session", async (t) => {
  const attemptId = "0b8f3f5e-6f0a-4c55-9d0e-2f1f5f6f7a01";
  const renewed = { ...siwcAccount, generation: "5d0f3f5e-6f0a-4c55-9d0e-2f1f5f6f7a02" };
  for (const [target, prefix, extra] of INSTALLED_CHATGPT) {
    const page = await ownerPanel(t, { target, ...SIGNED_OUT, runtimeUpdateAvailable: true }, (path) =>
      path.endsWith("/refresh") ? { attemptId, launchMode: "system-browser" }
        : path === "/api/oauth/status" ? { attemptId, status: "success", account: renewed }
          : { account: { ...renewed, planEnabled: false }, runtimeStopped: true });
    page.element("result-credential").textContent = "one-time-key";
    page.element("done-detail").textContent = "Signed out of ChatGPT. The service is stopped.";
    const shown = [];
    page.element("ready-n8n-recipe").removeAttribute = (name) => shown.push(name);
    await page.press("refresh");
    assert.deepEqual(page.calls, [], "the dialog asks before anything is sent");
    await page.signIn();
    assert.deepEqual(page.calls.find(({ path }) => path !== "/api/oauth/status"), { path: `${prefix}/refresh`, body: {
      registrationId: siwcAccount.registrationId, ...extra, launchMode: "system-browser", confirmed: true } });
    for (const text of [page.status(), page.messages.at(-1), page.element("done-detail").textContent]) {
      assert.match(text, /sign-in refreshed.*Relmio key is unchanged/u);
    }
    assert.equal(page.element("result-credential").textContent, "one-time-key");
    assert.deepEqual(shown, ["data-key-held"], "the n8n steps beside the key are usable again");
    assert.deepEqual(page.offered(), ["update", "refresh", "disable", "logout"], "it runs again and its update is still due");

    // Pause names the session the refresh saved, and does not lose the update either.
    page.approve("local-siwc-owner-confirm");
    await page.press("disable");
    assert.equal(page.calls.at(-1).path, `${prefix}/manage`);
    assert.equal(page.calls.at(-1).body.expectedGeneration, renewed.generation);
    assert.deepEqual(page.offered(), ["update", "enable", "logout"]);
    assert.deepEqual(page.errors, []);
  }
});

test("closing the refresh dialog leaves the installed connection as it was", async (t) => {
  const asked = [];
  for (const service of [{ account: EXPIRED }, SIGNED_OUT]) {
    const page = await ownerPanel(t, service);
    const before = page.status();
    await page.press("refresh");
    asked.push(page.asks());
    await page.cancel();
    assert.deepEqual([page.calls, page.messages, page.errors], [[], [], []]);
    assert.equal(page.status(), before);
  }
  assert.notEqual(asked[0], asked[1], "the dialog says when a refresh starts a stopped connection");
});

test("an update runs only after its approval and keeps the one-time key", async (t) => {
  for (const [target, prefix, extra] of INSTALLED_CHATGPT) {
    const page = await ownerPanel(t, { target, runtimeUpdateAvailable: true, securityRebuild: ["node-base"] },
      () => ({ account: siwcAccount, runtimeState: "running", keyChanged: false }));
    page.element("result-credential").textContent = "one-time-key";
    const start = page.element("local-siwc-update-start");
    assert.equal(start.disabled, true);
    await page.press("update-start");
    assert.deepEqual([page.calls.length, page.errors.length], [0, 1], "nothing is sent without the approval");
    page.approve("local-siwc-update-confirm");
    assert.equal(start.disabled, false);
    await page.press("update-start");
    assert.deepEqual(page.calls, [{ path: `${prefix}/update`,
      body: { registrationId: siwcAccount.registrationId, confirmed: true, ...extra } }]);
    assert.match(page.status(), /Connection updated.*Relmio key is unchanged\.$/u);
    assert.equal(page.element("result-credential").textContent, "one-time-key");
    assert.deepEqual(page.offered(), ["refresh", "disable", "logout"], "the update is no longer due");
  }
});

test("an update of a connection without a usable sign-in leads to the refresh", async (t) => {
  for (const [service, runtimeState, offered] of [
    [{ account: EXPIRED }, "running", ["refresh", "logout"]],
    [{ state: "stopped", account: null }, "stopped", ["inspect", "refresh"]],
    [{ state: "partial", account: null }, "running", ["refresh", "logout"]],
  ]) {
    const page = await ownerPanel(t, { ...service, runtimeUpdateAvailable: true },
      () => ({ account: { ...siwcAccount, ...EXPIRED }, runtimeState, keyChanged: false }));
    page.approve("local-siwc-update-confirm");
    await page.press("update-start");
    assert.match(page.status(), /Connection updated.*Refresh the ChatGPT sign-in next/u);
    assert.deepEqual(page.offered(), offered);
    assert.equal(page.focused, page.element("local-siwc-refresh"));
  }
});

test("an update that failed or was not confirmed is reported and stays offered", async (t) => {
  const done = { account: siwcAccount, runtimeState: "running", keyChanged: false };
  for (const reply of [new Error("Docker did not answer."), { ...done, keyChanged: true }, { ...done, runtimeState: "unknown" },
    { ...done, account: { ...siwcAccount, registrationId: "fixture_registration_2" } }]) {
    const page = await ownerPanel(t, { runtimeUpdateAvailable: true }, () => reply);
    page.approve("local-siwc-update-confirm");
    await page.press("update-start");
    assert.equal(page.errors.length, 1);
    assert.deepEqual(page.messages, []);
    assert.ok(page.offered().includes("update"));
  }
});

test("inspecting a stopped connection keeps its update and offers the refresh", async (t) => {
  const page = await ownerPanel(t, { state: "stopped", account: null, runtimeUpdateAvailable: true },
    () => ({ account: { ...siwcAccount, session: "signed-out", planEnabled: false } }));
  page.approve("local-siwc-inspect-confirm");
  await page.press("inspect");
  assert.deepEqual(page.offered(), ["update", "refresh", "replace"]);
});

test("both Codex target footers use the same SIWC boundary without changing SuperGrok guidance", async () => {
  const source = await readFile(new URL("../src/ui/local.js", import.meta.url), "utf8");
  const predicates = source.slice(source.indexOf("function isCodexChat("), source.indexOf("\nfunction assistantModeLabel"));
  const footer = source.slice(source.indexOf("function renderFooterForTarget("), source.indexOf("\nfunction renderTarget("));
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, { lastElementChild: { textContent: "" } });
    return nodes.get(id);
  };
  const render = runInNewContext(`${predicates}\n${footer}; renderFooterForTarget`, { element });
  render("codex-chat");
  const chat = element("local-footer-provider").lastElementChild.textContent;
  render("codex-chatgpt");
  assert.equal(element("local-footer-provider").lastElementChild.textContent, chat);
  render("xai-grok-build");
  assert.notEqual(element("local-footer-provider").lastElementChild.textContent, chat);
});
