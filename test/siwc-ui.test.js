import assert from "node:assert/strict";
import test from "node:test";
import { accountUiState, createSiwcControls, createSiwcRecovery, createSiwcRefresh, normalizeSiwcAccount, siwcErrorFromResponse } from "../src/ui/siwc-controls.js";
import { siwcAccount } from "./helpers/siwc-wizard.js";

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = new Map(); this.attributes = {}; this.textContent = ""; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  focus() { this.focused = true; }
  get value() { return this.selectedValue ?? this.children[0]?.value ?? ""; }
  set value(value) { this.selectedValue = value; }
  get options() { return this.children; }
  get selectedIndex() { return Math.max(0, this.children.findIndex((item) => item.value === this.value)); }
  async fire(type) { await this.listeners.get(type)?.(); await new Promise(setImmediate); }
}

function recoveryHarness(t, api, options = {}) {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  const root = new Element("div");
  const errors = [];
  const results = [];
  const reviews = [];
  const recovery = createSiwcRecovery({ root, api, onError: (error) => errors.push(error),
    onReview: (result) => reviews.push(result), onResult: (result) => results.push(result), ...options });
  const body = root.children[0].children[1];
  return { recovery, errors, results, reviews, account: body.children[0].children[0],
    status: body.children[2], check: body.children[3], resume: body.children[4],
    confirmation: body.children[5].children[0], apply: body.children[6] };
}

test("account states distinguish identity, permission, ownership and credential expiry", () => {
  assert.equal(accountUiState(siwcAccount), "plan-active");
  assert.equal(accountUiState({ ...siwcAccount, planPermission: "not-granted" }), "identity-only");
  assert.equal(accountUiState({ ...siwcAccount, session: "reauthorize" }), "reauthorize");
  assert.equal(accountUiState({ ...siwcAccount, ownership: "handoff-pending", session: "signed-out" }), "handoff-pending");
  assert.equal(accountUiState({ ...siwcAccount, ownership: "transferred" }), "transferred");
  assert.equal(normalizeSiwcAccount({ ...siwcAccount, accessToken: "must-not-leak" }).accessToken, undefined);
  assert.throws(() => normalizeSiwcAccount({ ...siwcAccount, generation: "../outside" }));
  assert.equal(siwcErrorFromResponse({ error: "Usage paused", recovery: "manage-usage" }, 429).recovery, "manage-usage");
});

test("recovery UI requires reviewed account and checkbox, consumes confirmation and announces exact result", async (t) => {
  const calls = [];
  const account = { ...siwcAccount, ownership: "handoff-pending" };
  const harness = recoveryHarness(t, async (path, options) => {
    calls.push({ path, options });
    if (path === "/api/siwc/accounts") return { accounts: [account] };
    if (path.endsWith("/review")) return { reviewId: "review_fixture_1", account };
    return { outcome: "not-accepted", account };
  });
  await harness.recovery.load();
  assert.equal(harness.apply.disabled, true);
  await harness.check.fire("click");
  assert.equal(calls.length, 2);
  assert.equal(harness.apply.disabled, true);
  assert.equal(harness.confirmation.focused, true);
  harness.confirmation.checked = true;
  await harness.confirmation.fire("change");
  assert.equal(harness.apply.disabled, false);
  await harness.apply.fire("click");
  assert.deepEqual(calls[2].options.body, { reviewId: "review_fixture_1", confirmed: true });
  assert.equal(harness.results[0].outcome, "not-accepted");
  assert.equal(harness.apply.hidden, true);
  assert.equal(harness.status.focused, true);
  assert.equal(harness.status.attributes.role, "status");
  assert.equal(harness.status.attributes["aria-live"], "polite");
  assert.equal(harness.errors.length, 0);
  await harness.apply.fire("click");
  assert.equal(calls.length, 3);
});

test("resume UI hands reviewed plan to final install confirmation without executing recovery", async (t) => {
  const calls = [];
  const plan = { planId: "plan_fixture_1", plan: { resumeRequired: true } };
  const harness = recoveryHarness(t, async (path) => {
    calls.push(path);
    return path === "/api/siwc/accounts" ? { accounts: [siwcAccount] } : plan;
  });
  await harness.recovery.load();
  await harness.resume.fire("click");
  assert.deepEqual(harness.reviews, [plan]);
  assert.equal(calls.length, 2);
  assert.equal(harness.apply.hidden, true);
});

test("sanitized recovery fixtures disable writes while retaining status and labels", async (t) => {
  let calls = 0;
  const harness = recoveryHarness(t, async () => { calls++; return {
    accounts: [siwcAccount], previewMode: true, previewFixture: "staged",
  }; });
  await harness.recovery.load();
  assert.equal(harness.check.disabled, true);
  assert.equal(harness.resume.disabled, true);
  await harness.check.fire("click");
  assert.equal(calls, 1);
  assert.ok(harness.status.textContent.length > 0);
});

test("refreshing recovery accounts invalidates an earlier confirmation", async (t) => {
  const account = { ...siwcAccount, ownership: "handoff-pending" };
  const harness = recoveryHarness(t, async (path) => path === "/api/siwc/accounts"
    ? { accounts: [account] } : { reviewId: "review_fixture_1", account });
  await harness.recovery.load();
  await harness.check.fire("click");
  harness.confirmation.checked = true;
  await harness.confirmation.fire("change");
  assert.equal(harness.apply.disabled, false);
  await harness.recovery.load();
  assert.equal(harness.apply.hidden, true);
  assert.equal(harness.apply.disabled, true);
});

test("n8n recovery forwards selected immutable IDs only for a fresh resume review", async (t) => {
  const account = { ...siwcAccount, ownership: "handoff-pending" };
  const calls = [];
  const ids = { n8nContainerId: "c".repeat(64), dockerNetworkId: "b".repeat(64) };
  const harness = recoveryHarness(t, async (path, options) => {
    if (path === "/api/siwc/accounts") return { accounts: [account] };
    calls.push({ path, options });
    return options.body.action === "resume"
      ? { planId: "resume_plan_1", plan: { resumeRequired: true } }
      : { reviewId: "reconcile_review_1", account };
  }, {
    getTarget: ({ target, action }) => target === "n8n-openai-oauth" && action === "resume" ? ids : {},
  });
  await harness.recovery.load({ target: "n8n-openai-oauth" });
  await harness.resume.fire("click");
  assert.deepEqual(calls[0].options.body, {
    target: "n8n-openai-oauth", registrationId: account.registrationId, action: "resume", ...ids,
  });
  await harness.check.fire("click");
  assert.deepEqual(calls[1].options.body, {
    target: "n8n-openai-oauth", registrationId: account.registrationId, action: "reconcile",
  });
});

test("recovery account labels use plain ownership words, not internal state names", async (t) => {
  const harness = recoveryHarness(t, async () => ({ accounts: [siwcAccount,
    { ...siwcAccount, registrationId: "fixture_registration_2", ownership: "handoff-pending" },
    { ...siwcAccount, registrationId: "fixture_registration_3", ownership: "transferred" }] }));
  await harness.recovery.load();
  assert.equal(harness.account.children.length, 3);
  for (const option of harness.account.children) {
    assert.doesNotMatch(option.textContent, /\((owned|handoff-pending)\)/u);
  }
});

const browserGlobals = { document: globalThis.document, Option: globalThis.Option, MutationObserver: globalThis.MutationObserver };

function controlsHarness(t, { visible = true, oldBrowser = false, previewMode = false, previewFixture = null,
  accounts = [siwcAccount], pending = [], selectedId = accounts[0]?.registrationId } = {}) {
  const observers = [];
  const doc = { body: { dataset: {} }, activeElement: null, createElement: (tag) => new Element(tag) };
  globalThis.document = doc;
  globalThis.Option = class { constructor(textContent, value) { Object.assign(this, { textContent, value, disabled: false }); } };
  globalThis.MutationObserver = class { constructor(callback) { observers.push(callback); } observe() {} };
  t.after(() => {
    for (const [key, value] of Object.entries(browserGlobals)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  });
  const nodes = new Map();
  const control = (classes = new Set()) => ({
    hidden: false, disabled: false, open: false, tabIndex: 0, textContent: "", className: "", value: "", children: [], listeners: new Map(),
    classes, classList: { toggle: (name, on) => { classes[on ? "add" : "delete"](name); } },
    add(child) { this.children.push(child); },
    replaceChildren(...children) { this.children = children; },
    addEventListener(type, listener) { this.listeners.set(type, listener); },
    focus() { doc.activeElement = this; },
    checkVisibility() { return visible && !this.hidden; },
    showModal() { this.open = true; },
    close() { this.open = false; this.listeners.get("close")?.(); },
    async fire(type) { await this.listeners.get(type)?.({ currentTarget: this }); await new Promise(setImmediate); },
  });
  const field = (name) => {
    if (!nodes.has(name)) nodes.set(name, control());
    return nodes.get(name);
  };
  const root = {
    querySelector: (selector) => field(/data-siwc="([^"]+)"/u.exec(selector)[1]),
    contains: (node) => [...nodes.values()].includes(node),
    // Safari before 17.4 has no checkVisibility; layout boxes are the fallback.
    ...(oldBrowser ? { getClientRects: () => (visible ? [{}] : []) } : { checkVisibility: () => visible }),
  };
  const calls = [];
  let current = accounts;
  const api = async (path, options = {}) => {
    calls.push({ path, body: options.body });
    if (path === "/api/siwc/accounts") {
      return { accounts: current, pendingRegistrations: pending, selectedRegistrationId: selectedId ?? null,
        previewMode, previewFixture };
    }
    if (path === "/api/siwc/select") selectedId = options.body.registrationId;
    if (path === "/api/siwc/logout") {
      current = [{ ...current[0], session: "signed-out", generation: "fixture_generation_logout" }];
      return { revocation: "unconfirmed" };
    }
    if (path === "/api/siwc/ack") current = [{ ...current[0], needsPlanWelcome: false, generation: "fixture_generation_ack" }];
    if (path === "/api/siwc/plan") current = [{ ...current[0], planEnabled: options.body.enabled }];
    return {};
  };
  const logins = [];
  const controls = createSiwcControls({ root, api, onChange() {}, onLogin: (intent) => logins.push(intent),
    onError(error) { throw error; } });
  return {
    controls, field, calls, doc, logins,
    show() { visible = true; },
    releaseOperationLock() { doc.body.dataset.operationBusy = "false"; for (const callback of observers) callback(); },
  };
}

test("plan welcome opens without checkVisibility once the account controls are on screen", async (t) => {
  const harness = controlsHarness(t, { visible: false, oldBrowser: true, accounts: [{ ...siwcAccount, needsPlanWelcome: true }] });
  const dialog = harness.field("welcome");
  await harness.controls.load();
  assert.equal(dialog.open, false, "a hidden view never opens an invisible modal");
  harness.show();
  harness.controls.showWelcome();
  assert.equal(dialog.open, true);
  await harness.field("welcome-accept").fire("click");
  assert.equal(harness.calls.filter(({ path }) => path === "/api/siwc/ack").length, 1);
  assert.equal(dialog.open, false);
});

test("plan welcome waits for a visible view and an unlocked page, and Escape keeps it reopenable", async (t) => {
  const harness = controlsHarness(t, { visible: false, accounts: [{ ...siwcAccount, needsPlanWelcome: true }] });
  const dialog = harness.field("welcome");
  await harness.controls.load();
  assert.equal(dialog.open, false, "a hidden view never opens an invisible modal");
  assert.equal(harness.field("plan-badge").hidden, true, "an unconfirmed plan is not shown as in use");

  harness.show();
  harness.doc.body.dataset.operationBusy = "true";
  harness.controls.showWelcome();
  assert.equal(dialog.open, false, "an operation lock would disable the dialog's buttons");
  harness.releaseOperationLock();
  assert.equal(dialog.open, true);
  assert.equal(harness.doc.activeElement, harness.field("welcome-accept"));

  dialog.close();
  assert.equal(harness.calls.some(({ path }) => path === "/api/siwc/ack"), false, "Escape is not an acknowledgment");
  assert.equal(harness.field("welcome-open").hidden, false);
  assert.equal(harness.doc.activeElement, harness.field("state"));

  const reopen = harness.field("welcome-open");
  await reopen.fire("click");
  assert.equal(dialog.open, true);
  dialog.close();
  assert.equal(harness.doc.activeElement, reopen, "focus returns to the control that opened the notice");

  await reopen.fire("click");
  await harness.field("welcome-accept").fire("click");
  assert.equal(harness.calls.filter(({ path }) => path === "/api/siwc/ack").length, 1);
  assert.equal(dialog.open, false);
  assert.equal(harness.field("welcome-open").hidden, true);
  assert.equal(harness.field("plan-badge").hidden, false);
});

test("plan welcome wraps Tab in both directions without focusing hidden or disabled controls", async (t) => {
  const harness = controlsHarness(t, { accounts: [{ ...siwcAccount, needsPlanWelcome: true }] });
  const dialog = harness.field("welcome");
  const link = harness.field("welcome-link");
  const accept = harness.field("welcome-accept");
  const hidden = harness.field("welcome-hidden");
  hidden.hidden = true;
  const disabled = harness.field("welcome-disabled");
  disabled.disabled = true;
  const negative = harness.field("welcome-negative");
  negative.tabIndex = -1;
  dialog.querySelectorAll = () => [hidden, disabled, negative, link, accept];
  await harness.controls.load();
  let prevented = false;
  const key = (key, shiftKey = false) => {
    prevented = false;
    dialog.listeners.get("keydown")({ key, shiftKey, preventDefault() { prevented = true; } });
  };
  key("Tab");
  assert.equal(prevented, true);
  assert.equal(harness.doc.activeElement, link);
  key("Tab", true);
  assert.equal(prevented, true);
  assert.equal(harness.doc.activeElement, accept);
  key("Tab", true);
  assert.equal(prevented, false, "native navigation handles non-boundary controls");
  key("Escape");
  assert.equal(prevented, false, "native Escape cancellation is not intercepted");
  dialog.close();
  key("Tab");
  assert.equal(prevented, false, "a closed notice does not intercept keys");
});

test("account controls are drawn again after an operation lock restores older control states", async (t) => {
  const preview = controlsHarness(t, { previewMode: true });
  await preview.controls.load();
  for (const name of ["account", "new", "pause", "logout"]) assert.equal(preview.field(name).disabled, true);
  for (const name of ["account", "new", "pause", "logout"]) preview.field(name).disabled = false;
  preview.releaseOperationLock();
  for (const name of ["account", "new", "pause", "logout"]) assert.equal(preview.field(name).disabled, true, name);

  const empty = controlsHarness(t, { accounts: [] });
  await empty.controls.load();
  empty.field("account").disabled = false;
  empty.releaseOperationLock();
  assert.equal(empty.field("account").disabled, true, "an empty account picker stays disabled");
});

test("first granted sign-in shows one notice without a second enable action and keeps a plan off control", async (t) => {
  const harness = controlsHarness(t, { accounts: [{ ...siwcAccount, needsPlanWelcome: true }] });
  await harness.controls.authorized({ purpose: "sign-in" });
  assert.equal(harness.field("welcome").open, true);
  assert.equal(harness.calls.some(({ path }) => path === "/api/siwc/plan"), false);
  assert.equal(harness.field("pause").hidden, false);
  assert.equal(harness.field("usage").href, "https://chatgpt.com/settings/usage");
  await harness.field("welcome-accept").fire("click");
  await harness.controls.authorized({ purpose: "sign-in" });
  assert.equal(harness.field("welcome").open, false, "ordinary returning sign-in does not repeat the notice");
  await harness.field("pause").fire("click");
  const planWrites = harness.calls.filter(({ path }) => path === "/api/siwc/plan");
  assert.equal(planWrites.length, 1);
  assert.equal(planWrites[0].body.enabled, false);
  assert.equal(harness.field("resume").hidden, false);
  await harness.controls.authorized({ purpose: "sign-in" });
  assert.equal(harness.controls.selected().planEnabled, false, "routine sign-in does not undo Pause");
  assert.equal(harness.calls.filter(({ path }) => path === "/api/siwc/plan").length, 1);
});

test("a usage limit pauses plan controls and keeps Manage usage as the recovery", async (t) => {
  const limited = controlsHarness(t, { previewMode: true, previewFixture: "usage-limit" });
  await limited.controls.load();
  assert.equal(limited.controls.isUsageLimited(), true);
  assert.equal(limited.field("plan-badge").hidden, true);
  assert.equal(limited.field("pause").hidden, true);
  assert.equal(limited.field("usage").hidden, false);

  const connected = controlsHarness(t, { previewMode: true, previewFixture: "connected" });
  await connected.controls.load();
  assert.equal(connected.controls.isUsageLimited(), false);
  assert.equal(connected.field("plan-badge").hidden, false);
  assert.equal(connected.field("pause").hidden, false);
});

test("signing out moves focus to the account state once the button hides itself", async (t) => {
  const harness = controlsHarness(t);
  await harness.controls.load();
  const logout = harness.field("logout");
  logout.focus();
  await logout.fire("click");
  assert.equal(logout.hidden, true);
  assert.equal(harness.doc.activeElement, harness.field("state"));
  assert.equal(accountUiState(harness.controls.selected()), "signed-out");
  assert.ok(harness.field("status").textContent.length > 0);
});

const savedAccount = (extra) => ({ ...siwcAccount, registrationId: "fixture_registration_2", ...extra });

test("an account that an installation uses can be chosen and signed in here too", async (t) => {
  const installed = savedAccount({ ownership: "transferred" });
  const harness = controlsHarness(t, { accounts: [siwcAccount, installed,
    savedAccount({ registrationId: "fixture_registration_3", ownership: "handoff-pending" })] });
  await harness.controls.load();
  const picker = harness.field("account");
  assert.deepEqual(picker.children.filter((option) => option.disabled).map((option) => option.value),
    ["fixture_registration_3"], "only the unfinished transfer cannot be chosen");
  picker.value = installed.registrationId;
  await picker.fire("change");
  assert.deepEqual(harness.calls.find(({ path }) => path === "/api/siwc/select").body, { registrationId: installed.registrationId });
  assert.equal(harness.controls.selected().registrationId, installed.registrationId);
  for (const name of ["grant", "resume", "pause", "logout"]) {
    assert.equal(harness.field(name).hidden, true, `${name} belongs to the installation`);
  }
  assert.equal(harness.field("return").hidden, false);
  await harness.field("return").fire("click");
  assert.deepEqual(harness.logins, [{ purpose: "sign-in", registrationId: installed.registrationId }],
    "it keeps its own registration instead of adding another app in ChatGPT");
});

test("a saved or unfinished sign-in leads before adding another ChatGPT account", async (t) => {
  const pending = [{ registrationId: "fixture_pending_1", label: "Unfinished" }];
  const unusable = { ...siwcAccount, hostReady: false };
  for (const [name, options, lead] of [
    ["nothing saved", { accounts: [] }, ["new"]],
    ["an unfinished sign-in", { accounts: [], pending }, ["finish"]],
    ["saved, none chosen", { selectedId: null }, []],
    ["saved and unfinished, none chosen", { selectedId: null, pending }, []],
    ["signed out", { accounts: [{ ...siwcAccount, session: "signed-out" }], pending }, ["return"]],
    ["expired", { accounts: [{ ...siwcAccount, session: "reauthorize" }] }, ["return"]],
    ["no plan permission", { accounts: [{ ...siwcAccount, planPermission: "not-granted", planEnabled: false }] }, ["grant"]],
    ["paused", { accounts: [{ ...siwcAccount, planEnabled: false }] }, ["resume"]],
    ["in use", {}, []],
    ["used by an installation", { accounts: [savedAccount({ ownership: "transferred" })] }, []],
    ["unusable here", { accounts: [unusable] }, ["new"]],
    ["unusable here, another one saved", { accounts: [unusable, savedAccount()] }, []],
  ]) {
    const harness = controlsHarness(t, options);
    await harness.controls.load();
    assert.deepEqual(["new", "finish", "return", "grant", "resume"]
      .filter((field) => harness.field(field).classes.has("rm-button--primary")), lead, name);
    for (const field of lead) assert.equal(harness.field(field).disabled, false, name);
  }
  const unfinished = controlsHarness(t, { accounts: [], pending });
  await unfinished.controls.load();
  unfinished.field("pending").value = pending[0].registrationId;
  await unfinished.field("finish").fire("click");
  assert.deepEqual(unfinished.logins, [{ purpose: "sign-in", registrationId: pending[0].registrationId }]);
});

const ATTEMPT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const REFRESH = { path: "/api/siwc/vps/refresh", account: siwcAccount, place: "root@new.example:22",
  body: { containerName: "n8n", networkName: "private", registrationId: siwcAccount.registrationId } };

// The refresh dialog with fake tabs, timers and server. `answer` replies to each request.
function refreshHarness(t, answer) {
  const previous = { document: globalThis.document, window: globalThis.window };
  const tabs = [];
  globalThis.document = { activeElement: null, createElement: (tag) => new Element(tag) };
  globalThis.window = { open() {
    const tab = { closed: false, close() { this.closed = true; }, location: { replace: (url) => { tab.url = url; } } };
    tabs.push(tab);
    return tab;
  } };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => {
    t.mock.timers.reset();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  });
  const dialog = Object.assign(new Element("dialog"), { id: "siwc-refresh", open: false,
    showModal() { this.open = true; },
    close() { this.open = false; this.listeners.get("close")(); } });
  const calls = [];
  let earlier = null;
  const { open } = createSiwcRefresh({ root: dialog, api: async (path, { body } = {}) => {
    // A press first asks for a sign-in that still waits from before a reload. `calls` holds what follows.
    if (earlier && path === "/api/oauth/status") {
      const found = earlier;
      earlier = null;
      return found;
    }
    calls.push({ path, ...(body && { body }) });
    return answer(path, body);
  } });
  const [start, cancel] = dialog.children.at(-1).children;
  const settle = () => new Promise(setImmediate);
  return {
    dialog, tabs, calls, start, settle,
    // Opens the dialog and keeps what it resolves to in `result`.
    open(request = REFRESH) {
      const opened = { result: undefined };
      void open(request).then((value) => { opened.result = value; });
      return opened;
    },
    press: (waiting = { status: "idle" }) => {
      if (!start.disabled) earlier = waiting;
      start.listeners.get("click")();
      return settle();
    },
    // Cancel is a button; Escape closes the dialog natively.
    leave: { Cancel: () => cancel.fire("click"), Escape: () => { dialog.close(); return settle(); } },
    poll: () => { t.mock.timers.tick(1_000); return settle(); },
    text: () => dialog.children.map((child) => child.textContent).join(" "),
    status: () => dialog.children.find((child) => child.attributes.role === "status").textContent,
    sent: (path) => calls.filter((call) => call.path === path),
  };
}

test("the refresh dialog names account and server, sends the exact request and waits until it is saved", async (t) => {
  let status = "pending";
  const harness = refreshHarness(t, (path) => path === REFRESH.path
    ? { attemptId: ATTEMPT_ID, launchMode: "same-browser" } : { status, attemptId: ATTEMPT_ID });
  const opened = harness.open();
  assert.equal(harness.dialog.open, true);
  assert.ok(harness.text().includes(siwcAccount.email) && harness.text().includes(REFRESH.place));
  assert.match(harness.text(), /in the background/u, "n8n can use the plan with nobody present");
  await harness.settle();
  assert.deepEqual(harness.calls, [], "nothing is sent before the owner confirms");

  await harness.press();
  assert.deepEqual(harness.calls[0], { path: REFRESH.path,
    body: { ...REFRESH.body, launchMode: "same-browser", confirmed: true } });
  assert.equal(harness.tabs[0].url, `/__relmio/oauth/launch/${ATTEMPT_ID}`);
  await harness.poll();
  assert.equal(harness.dialog.open, true);
  assert.equal(opened.result, undefined, "a pending sign-in is not a refreshed one");

  status = "success";
  await harness.poll();
  assert.equal(opened.result, true);
  assert.equal(harness.dialog.open, false);
  assert.equal(harness.tabs[0].closed, false);
  assert.deepEqual(harness.sent("/api/oauth/cancel"), []);

  const plain = harness.text();
  harness.open({ ...REFRESH, stopped: true, account: { ...siwcAccount, email: undefined } });
  assert.ok(harness.text().includes(siwcAccount.label), "an account without an email is named by its label");
  assert.match(harness.text(), /starts the stopped connection/u);
  assert.doesNotMatch(plain, /starts the stopped connection/u);
  assert.match(harness.text(), /n8n workflows there can then use this ChatGPT plan/u);
  await harness.leave.Cancel();
  harness.open({ ...REFRESH, path: "/api/local/siwc/refresh", place: "this computer" });
  assert.match(harness.text(), /can then use this ChatGPT plan/u);
  assert.doesNotMatch(harness.text(), /n8n/u, "a Codex connection has no n8n workflows");
});

test("Cancel and Escape stop the exact sign-in attempt and report no refresh", async (t) => {
  for (const way of ["Cancel", "Escape"]) {
    await t.test(way, async (subtest) => {
      let status = "pending";
      const harness = refreshHarness(subtest, (path) => {
        if (path === REFRESH.path) return { attemptId: ATTEMPT_ID, launchMode: "same-browser" };
        if (path === "/api/oauth/cancel") status = "cancelled";
        return { status, attemptId: ATTEMPT_ID };
      });
      const unused = harness.open();
      await harness.leave[way]();
      assert.equal(unused.result, false);
      assert.deepEqual(harness.calls, [], "there was nothing to stop yet");

      const opened = harness.open();
      await harness.press();
      await harness.leave[way]();
      assert.equal(opened.result, false);
      await harness.poll();
      const count = harness.calls.length;
      await harness.poll();
      assert.equal(harness.calls.length, count, "a stopped sign-in is not polled any more");
      assert.deepEqual(harness.sent("/api/oauth/cancel").map(({ body }) => body), [{ attemptId: ATTEMPT_ID }]);
      assert.equal(harness.dialog.open, false);
    });
  }
});

test("a sign-in that was saved just before it was stopped counts as refreshed", async (t) => {
  for (const [name, cancel] of [
    ["the save ends during the cancel", () => ({ status: "success", attemptId: ATTEMPT_ID })],
    ["the cancel comes too late", () => { throw new Error("The ChatGPT sign-in attempt has already changed. Start again."); }],
  ]) await t.test(name, async (subtest) => {
    let status = "pending";
    const harness = refreshHarness(subtest, (path) => {
      if (path === REFRESH.path) return { attemptId: ATTEMPT_ID, launchMode: "same-browser" };
      if (path === "/api/oauth/cancel") { status = "success"; return cancel(); }
      return { status, attemptId: ATTEMPT_ID };
    });
    const opened = harness.open();
    await harness.press();
    await harness.leave.Cancel();
    await harness.settle();
    assert.equal(opened.result, true);
  });
});

test("a sign-in left over from before a page reload is stopped before the new one starts", async (t) => {
  const leftover = "7c1f3f5e-6f0a-4c55-9d0e-2f1f5f6f7a09";
  const cancelled = Promise.withResolvers();
  const harness = refreshHarness(t, (path) => path === REFRESH.path ? { attemptId: ATTEMPT_ID, launchMode: "same-browser" }
    : path === "/api/oauth/cancel" ? cancelled.promise : { status: "success", attemptId: ATTEMPT_ID });
  const opened = harness.open();
  await harness.press({ status: "pending", attemptId: leftover });
  assert.deepEqual(harness.calls, [{ path: "/api/oauth/cancel", body: { attemptId: leftover } }], "the new one waits for the end of the old one");
  cancelled.resolve({ status: "cancelled", attemptId: leftover });
  await harness.settle();
  assert.equal(harness.sent(REFRESH.path).length, 1);
  assert.equal(opened.result, true);
});

test("a refresh dialog that closes before its attempt was requested sends nothing", async (t) => {
  const checked = Promise.withResolvers();
  const harness = refreshHarness(t, () => { throw new Error("nothing must be sent"); });
  const opened = harness.open();
  await harness.press(checked.promise);
  await harness.leave.Escape();
  checked.resolve({ status: "idle" });
  await harness.settle();
  assert.deepEqual([opened.result, harness.calls, harness.tabs[0].closed], [false, [], true]);
});

test("an attempt that starts after the refresh dialog closed is stopped and never opens ChatGPT", async (t) => {
  const started = Promise.withResolvers();
  const harness = refreshHarness(t, (path) => path === REFRESH.path ? started.promise : { status: "cancelled", attemptId: ATTEMPT_ID });
  const opened = harness.open();
  await harness.press();
  await harness.leave.Escape();
  assert.equal(opened.result, false);
  const later = harness.open({ ...REFRESH, place: "root@other.example:22" });
  started.resolve({ attemptId: ATTEMPT_ID, launchMode: "same-browser" });
  await harness.settle();
  assert.deepEqual(harness.calls.slice(1), [{ path: "/api/oauth/cancel", body: { attemptId: ATTEMPT_ID } }]);
  assert.equal(harness.tabs[0].url, undefined);
  assert.equal(harness.tabs[0].closed, true);
  assert.equal(later.result, undefined, "the dialog opened since then stays open");
  assert.equal(harness.status(), "");
  assert.equal(harness.start.disabled, false);
});

test("a refresh error stays in the dialog and the owner can try again, one attempt at a time", async (t) => {
  const answers = [
    () => { throw Object.assign(new Error("Another change is running on this server."), { code: "busy" }); },
    () => ({ attemptId: ATTEMPT_ID, launchMode: "same-browser" }),
    () => ({ attemptId: ATTEMPT_ID, launchMode: "same-browser" }),
  ];
  const statuses = [
    { status: "error", error: "This is a different ChatGPT account.", code: "siwc_account_mismatch" }, { status: "success" }];
  const harness = refreshHarness(t, (path) => path === REFRESH.path ? answers.shift()()
    : path === "/api/oauth/cancel" ? {} : { ...statuses.shift(), attemptId: ATTEMPT_ID });
  const opened = harness.open();
  await harness.press();
  assert.match(harness.status(), /Another change is running.*busy/u);
  assert.equal(harness.tabs[0].closed, true, "the reserved tab does not stay open and empty");

  await harness.press();
  assert.match(harness.status(), /different ChatGPT account.*siwc_account_mismatch/u);
  assert.equal(harness.dialog.open, true);
  assert.equal(opened.result, undefined);
  assert.equal(harness.start.disabled, false);

  const pressed = [harness.press(), harness.press()];
  assert.equal(harness.start.disabled, true);
  await Promise.all(pressed);
  assert.equal(harness.sent(REFRESH.path).length, 3, "the second click of a pair sends nothing");
  assert.equal(harness.tabs.length, 3);
  assert.equal(opened.result, true);
});

test("a refresh the dialog can no longer follow is stopped, so it does not block the next try", async (t) => {
  for (const reason of ["a lost status answer", "a closed tab"]) {
    await t.test(reason, async (subtest) => {
      let failing = true;
      const harness = refreshHarness(subtest, (path) => {
        if (path === REFRESH.path) {
          if (failing && reason === "a closed tab") harness.tabs.at(-1).closed = true;
          return { attemptId: ATTEMPT_ID, launchMode: "same-browser" };
        }
        if (path === "/api/oauth/status" && failing) throw new Error("The local wizard server is not reachable.");
        return { status: path === "/api/oauth/cancel" ? "cancelled" : "success", attemptId: ATTEMPT_ID };
      });
      const opened = harness.open();
      await harness.press();
      assert.deepEqual(harness.sent("/api/oauth/cancel").map(({ body }) => body), [{ attemptId: ATTEMPT_ID }]);
      assert.equal(harness.dialog.open, true);
      assert.ok(harness.status().length > 0);
      failing = false;
      await harness.press();
      assert.equal(opened.result, true);
    });
  }
});
