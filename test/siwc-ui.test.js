import assert from "node:assert/strict";
import test from "node:test";
import { accountUiState, createSiwcControls, createSiwcRecovery, normalizeSiwcAccount, siwcErrorFromResponse } from "../src/ui/siwc-controls.js";
import { failure, makeEvent } from "./helpers/page-dom.js";
import { siwcAccount } from "./helpers/siwc-wizard.js";
import { ATTEMPT_ID, installedAccount, openVps, owned } from "./helpers/vps-page.js";

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = new Map(); this.attributes = {}; this.textContent = ""; }
  classes = new Set();
  classList = { toggle: (name, on) => { this.classes[on ? "add" : "delete"](name); } };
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
    status: body.children[2], check: body.children[3].children[0], resume: body.children[3].children[1],
    confirmation: body.children[4].children[0], apply: body.children[5] };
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

test("repair leads with the step this account needs, and only one button leads", async (t) => {
  for (const [ownership, first] of [["handoff-pending", "check"], ["transferred", "resume"], ["owned", "resume"]]) {
    const account = { ...siwcAccount, ownership };
    const harness = recoveryHarness(t, async (path) => path === "/api/siwc/accounts" ? { accounts: [account] } : { reviewId: "review_fixture_1", account });
    const leads = () => ["check", "resume"].filter((name) => harness[name].classes.has("rm-button--primary"));
    await harness.recovery.load();
    assert.deepEqual(leads(), [first], ownership);
    await harness.check.fire("click");
    assert.equal(harness.apply.hidden, false);
    assert.deepEqual(leads(), [], "the confirmation has the only main button");
  }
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
    append(child) { child.parentElement = this; },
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
    dialog.onkeydown({ key, shiftKey, preventDefault() { prevented = true; } });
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
    ["used by an installation", { accounts: [savedAccount({ ownership: "transferred" })] }, ["return"]],
    ["unusable here", { accounts: [unusable] }, ["new"]],
    ["unusable here, another one saved", { accounts: [unusable, savedAccount()] }, []],
  ]) {
    const harness = controlsHarness(t, options);
    await harness.controls.load();
    const actions = ["new", "finish", "return", "grant", "resume", "pause", "logout"];
    assert.deepEqual(actions.filter((field) => harness.field(field).classes.has("rm-button--primary")), lead, name);
    assert.deepEqual(actions.filter((field) => harness.field(field).parentElement === harness.field("lead")), lead,
      `${name}: every other action waits under More`);
    for (const field of lead) assert.deepEqual([harness.field(field).hidden, harness.field(field).disabled], [false, false], name);
  }
  const unfinished = controlsHarness(t, { accounts: [], pending });
  await unfinished.controls.load();
  unfinished.field("pending").value = pending[0].registrationId;
  await unfinished.field("finish").fire("click");
  assert.deepEqual(unfinished.logins, [{ purpose: "sign-in", registrationId: pending[0].registrationId }]);
});

// The dialog that renews the sign-in of an installed connection, on the server page.
const REFRESH = "/api/siwc/vps/refresh";
async function renewal(t, api = {}) {
  const page = await openVps({ installed: owned({ session: "reauthorize" }) });
  const tabs = [];
  page.window.open = () => {
    const tab = { closed: false, close() { this.closed = true; }, location: { replace: (url) => { tab.url = url; } } };
    tabs.push(tab);
    return tab;
  };
  await page.reach();
  await page.go();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  Object.assign(page.routes, api);
  return Object.assign(page, {
    tabs,
    status: () => page.dialog.querySelector("[role=status]").textContent,
    start: () => page.dialog.querySelector("button"),
    // Cancel is a button; Escape closes the dialog natively.
    leave: { Cancel: () => page.cancel(), Escape: async () => { page.dialog.close(); await page.settle(); } },
    poll: async () => { t.mock.timers.tick(1_000); await page.settle(); },
  });
}
const pendingAttempt = { launchMode: "same-browser", attemptId: ATTEMPT_ID };

test("the renewal dialog takes the focus on its question and keeps Tab inside", async (t) => {
  const page = await renewal(t);
  const [start, cancel] = page.dialog.querySelectorAll("button");
  assert.equal(page.document.activeElement.textContent, page.dialog.querySelector("h3").textContent, "a second Enter confirms nothing");
  assert.ok(page.text(page.dialog).includes(installedAccount.email));
  cancel.focus();
  assert.equal(cancel.dispatchEvent(makeEvent("keydown", { key: "Tab" })), false);
  assert.equal(page.document.activeElement, start);
  start.dispatchEvent(makeEvent("keydown", { key: "Tab", shiftKey: true }));
  assert.equal(page.document.activeElement, cancel);
});

test("a renewal waits until the server saved it, in the tab that its press opened", async (t) => {
  let status = "idle";
  const page = await renewal(t, { [`POST ${REFRESH}`]: () => { status = "pending"; return pendingAttempt; },
    "GET /api/oauth/status": () => ({ status, attemptId: ATTEMPT_ID }) });
  await page.confirm();
  assert.equal(page.last(REFRESH).launchMode, "same-browser");
  assert.equal(page.tabs[0].url, `/__relmio/oauth/launch/${ATTEMPT_ID}`);
  await page.poll();
  assert.equal(page.dialog.open, true, "a pending sign-in is not a renewed one");
  status = "success";
  page.server.installed = owned();
  await page.poll();
  assert.deepEqual([page.dialog.open, page.tabs[0].closed, page.count("/api/oauth/cancel")], [false, false, 0]);
  assert.equal(page.main(), "Add another AI");
});

test("Cancel and Escape stop the exact sign-in attempt and report no renewal", async (t) => {
  for (const way of ["Cancel", "Escape"]) {
    await t.test(way, async (subtest) => {
      const page = await renewal(subtest, { [`POST ${REFRESH}`]: () => {
        page.server.oauth = { status: "pending", attemptId: ATTEMPT_ID };
        return pendingAttempt;
      } });
      await page.leave[way]();
      assert.deepEqual([page.count(REFRESH), page.count("/api/oauth/cancel")], [0, 0], "there was nothing to stop yet");
      await page.go();
      await page.confirm();
      await page.leave[way]();
      await page.poll();
      const polls = page.count("/api/oauth/status");
      await page.poll();
      assert.equal(page.count("/api/oauth/status"), polls, "a stopped sign-in is not polled any more");
      assert.deepEqual(page.sent("/api/oauth/cancel"), [{ attemptId: ATTEMPT_ID }]);
      assert.deepEqual([page.dialog.open, page.main()], [false, "Refresh sign-in"]);
    });
  }
});

test("a sign-in that was saved just before it was stopped counts as renewed", async (t) => {
  for (const [name, cancel] of [
    ["the save ends during the cancel", () => ({ status: "success", attemptId: ATTEMPT_ID })],
    ["the cancel comes too late", () => failure("The ChatGPT sign-in attempt has already changed. Start again.", { status: 409 })],
  ]) await t.test(name, async (subtest) => {
    let status = "idle";
    const page = await renewal(subtest, { [`POST ${REFRESH}`]: () => { status = "pending"; return pendingAttempt; },
      "GET /api/oauth/status": () => ({ status, attemptId: ATTEMPT_ID }),
      "POST /api/oauth/cancel": () => { status = "success"; return cancel(); } });
    await page.confirm();
    page.server.installed = owned();
    await page.leave.Cancel();
    assert.equal(page.main(), "Add another AI");
    assert.match(page.document.body.textContent, /Signed in again\. Nothing changes in n8n/u);
  });
});

test("a sign-in left over from before a page reload is stopped before the new one starts", async (t) => {
  const leftover = "7c1f3f5e-6f0a-4c55-9d0e-2f1f5f6f7a09";
  const order = [];
  const cancelled = Promise.withResolvers();
  const page = await renewal(t, { [`POST ${REFRESH}`]: () => { order.push("start"); return pendingAttempt; },
    "GET /api/oauth/status": () => order.length ? { status: "success", attemptId: ATTEMPT_ID } : { status: "pending", attemptId: leftover },
    "POST /api/oauth/cancel": ({ attemptId }) => { order.push(attemptId); return cancelled.promise; } });
  await page.confirm();
  assert.deepEqual(order, [leftover], "the new one waits for the end of the old one");
  cancelled.resolve({ status: "cancelled", attemptId: leftover });
  await page.settle();
  assert.deepEqual([order, page.dialog.open], [[leftover, "start"], false]);
});

test("a dialog that closes before its attempt was requested sends nothing", async (t) => {
  const checked = Promise.withResolvers();
  const page = await renewal(t, { "GET /api/oauth/status": () => checked.promise });
  await page.confirm();
  await page.leave.Escape();
  checked.resolve({ status: "idle" });
  await page.settle();
  assert.deepEqual([page.count(REFRESH), page.count("/api/oauth/cancel"), page.tabs[0].closed], [0, 0, true]);
});

test("an attempt that starts after the dialog closed is stopped and never opens ChatGPT", async (t) => {
  const started = Promise.withResolvers();
  const page = await renewal(t, { [`POST ${REFRESH}`]: () => started.promise });
  await page.confirm();
  await page.leave.Escape();
  await page.go();
  started.resolve(pendingAttempt);
  await page.settle();
  assert.deepEqual(page.sent("/api/oauth/cancel"), [{ attemptId: ATTEMPT_ID }]);
  assert.deepEqual([page.tabs[0].url, page.tabs[0].closed], [undefined, true]);
  assert.deepEqual([page.dialog.open, page.status(), page.start().disabled], [true, "", false], "the question asked since then stays open");
});

test("a renewal error stays in the dialog, and a new try is one attempt", async (t) => {
  const answers = [failure("Another change is running on this server.", { status: 409, code: "busy" }), pendingAttempt, pendingAttempt];
  // Each try first asks for a sign-in left over from before a reload.
  const idle = { status: "idle" };
  const statuses = [idle, idle, { status: "error", error: "This is a different ChatGPT account.", code: "siwc_account_mismatch" }, idle, { status: "success" }];
  const page = await renewal(t, { [`POST ${REFRESH}`]: () => answers.shift(),
    "GET /api/oauth/status": () => ({ ...statuses.shift(), attemptId: ATTEMPT_ID }) });
  await page.confirm();
  assert.match(page.status(), /Another change is running.*busy/u);
  assert.equal(page.tabs[0].closed, true, "the reserved tab does not stay open and empty");
  await page.confirm();
  assert.match(page.status(), /different ChatGPT account.*siwc_account_mismatch/u);
  assert.deepEqual([page.dialog.open, page.start().disabled], [true, false]);
  page.start().click();
  page.start().click();
  await page.settle();
  assert.deepEqual([page.count(REFRESH), page.tabs.length, page.dialog.open], [3, 3, false], "the second press of a pair sends nothing");
});

test("a renewal that the dialog can no longer follow is stopped, so it does not block the next try", async (t) => {
  for (const reason of ["a lost status answer", "a closed tab"]) {
    await t.test(reason, async (subtest) => {
      let failing = true, started = false;
      const page = await renewal(subtest, {
        [`POST ${REFRESH}`]: () => {
          started = true;
          if (failing && reason === "a closed tab") page.tabs.at(-1).closed = true;
          return pendingAttempt;
        },
        "GET /api/oauth/status": () => {
          if (failing && started) throw failure("The local wizard server is not reachable.", { status: 502 });
          return { status: started ? "success" : "idle", attemptId: ATTEMPT_ID };
        },
      });
      await page.confirm();
      assert.deepEqual(page.sent("/api/oauth/cancel"), [{ attemptId: ATTEMPT_ID }]);
      assert.equal(page.dialog.open, true);
      assert.notEqual(page.status(), "");
      failing = false;
      await page.confirm();
      assert.equal(page.dialog.open, false);
    });
  }
});
