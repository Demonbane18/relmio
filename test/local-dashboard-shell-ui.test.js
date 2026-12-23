import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { siwcAccount } from "./helpers/siwc-wizard.js";
import { normalizeSiwcAccount } from "../src/ui/siwc-controls.js";
async function loadScript() {
  return readFile("src/ui/local.js", "utf8");
}

function normalizeProvider(script) {
  const start = script.indexOf("function dashboardContractError()");
  const end = script.indexOf("function normalizeDashboardService(", start);
  assert.ok(start >= 0 && end > start);
  return runInNewContext(`${script.slice(start, end)}\nnormalizeDashboardProvider;`, {
    hasExactKeys(value, keys) {
      return Boolean(value) && typeof value === "object" && !Array.isArray(value) &&
        Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
    },
  });
}


test("provider snapshot validation rejects profile fields and non-runtime OAuth readiness", async () => {
  const script = await loadScript();
  const normalize = normalizeProvider(script);
  const definition = { target: "xai-grok-build", label: "SuperGrok", authentication: "provider-oauth", readiness: "runtime-owned" };
  const good = { target: "xai-grok-build", label: "SuperGrok", authentication: "provider-oauth", readiness: "runtime-owned" };
  assert.equal(JSON.stringify(normalize(good, definition)), JSON.stringify(definition));
  assert.throws(() => normalize({ ...good, profiles: [] }, definition), /unexpected dashboard/u);
  assert.throws(() => normalize({ ...good, readiness: "selected" }, definition), /unexpected dashboard/u);
});


function sourceBetween(script, startMarker, endMarker) {
  const start = script.indexOf(startMarker);
  const end = script.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `missing ${startMarker}`);
  return script.slice(start, end);
}

function oauthOnlySnapshot() {
  const services = [
    ["codex-chatgpt", "Codex (ChatGPT plan)", "endpoint"],
    ["codex-chat", "Codex Chat adapter", "endpoint"],
    ["xai-grok-build", "SuperGrok", "endpoint"],
    ["local-n8n-stack", "Local n8n stack", "n8n-stack"],
    ["n8n-openai-oauth", "ChatGPT plan sidecar", "n8n-oauth-bridge"],
    ["local-n8n-assistant", "AI Assistant tools", "n8n-assistant"],
    ["n8n-supergrok-oauth", "SuperGrok for n8n", "n8n-supergrok"],
    ["n8n-claude-oauth", "Claude for n8n", "n8n-claude"],
    ["n8n-local-model", "Local model for n8n", "n8n-local-model"],
  ].map(([target, label, kind]) => ({ target, label, kind, managed: false, state: "absent", snapshot: null, actions: ["setup"] }));
  return {
    schemaVersion: 1,
    generatedAt: "2026-09-05T00:00:00.000Z",
    docker: { available: true, version: "29.7.2", composeVersion: "2.39.1" },
    auth: { secretsRevealable: false },
    services,
    providers: [
      { target: "codex-chatgpt", label: "ChatGPT", authentication: "provider-oauth", readiness: "runtime-owned" },
      { target: "codex-chat", label: "ChatGPT", authentication: "provider-oauth", readiness: "runtime-owned" },
      { target: "xai-grok-build", label: "SuperGrok", authentication: "provider-oauth", readiness: "runtime-owned" },
      { target: "n8n-supergrok-oauth", label: "SuperGrok (n8n)", authentication: "provider-oauth", readiness: "runtime-owned" },
      { target: "n8n-claude-oauth", label: "Claude (n8n)", authentication: "provider-oauth", readiness: "runtime-owned" },
    ],
  };
}

function loadSnapshotNormalizer(script) {
  const constantsStart = script.indexOf("const DASHBOARD_STATES");
  const constantsEnd = script.indexOf("\nconst messageBox", constantsStart);
  const contractStart = script.indexOf("function dashboardContractError()");
  const contractEnd = script.indexOf("\nfunction dashboardStateLabel", contractStart);
  assert.ok(constantsStart >= 0 && constantsEnd > constantsStart && contractStart >= 0 && contractEnd > contractStart);
  return runInNewContext(`${script.slice(constantsStart, constantsEnd)}\nfunction hasExactKeys(value, keys) { return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)); }\n${script.slice(contractStart, contractEnd)}\nnormalizeDashboardSnapshot;`, { URL, normalizeSiwcAccount });
}

test("dashboard rejects unauthorized provider actions and unknown services", async () => {
  const script = await loadScript();
  const normalize = loadSnapshotNormalizer(script);
  const snapshot = oauthOnlySnapshot();
  const codex = snapshot.services[0];
  Object.assign(codex, {
    managed: true,
    state: "healthy",
    snapshot: { target: codex.target, endpoint: "ws://127.0.0.1:14500/",
      registrationId: siwcAccount.registrationId, migrationRequired: false,
      auth: { configured: true, disclosure: "rotate-only", account: siwcAccount }, canRotateCredential: true },
    actions: ["setup", "sign-out-chatgpt", "disable-chatgpt-plan", "rotate-local-capability"],
  });
  const grok = snapshot.services[2];
  Object.assign(grok, {
    managed: true,
    state: "healthy",
    snapshot: { target: grok.target, endpoint: "http://127.0.0.1:14502/", auth: { configured: true, disclosure: "rotate-only" }, canRotateCredential: true },
    actions: ["sign-in-grok-build", "sign-out-grok-build", "rotate-local-capability"],
  });
  const n8nGrok = snapshot.services[6];
  Object.assign(n8nGrok, {
    managed: true,
    state: "healthy",
    snapshot: { target: n8nGrok.target, endpoint: "http://n8n-supergrok:14502/v1", auth: { configured: true, disclosure: "one-time" }, canRemove: true },
    actions: ["sign-in-grok-build", "sign-out-grok-build", "remove-owned-supergrok"],
  });
  const normalized = normalize(snapshot);
  // The server refuses a second copy of an installed ChatGPT connection, so the page offers no Set up for it.
  assert.deepEqual(Array.from(normalized.services[0].actions), codex.actions.filter((action) => action !== "setup"));
  assert.deepEqual(Array.from(normalized.services[2].actions), grok.actions);
  assert.deepEqual(Array.from(normalized.services[6].actions), n8nGrok.actions);
  const partial = structuredClone(snapshot);
  Object.assign(partial.services[6], { state: "partial", actions: ["remove-owned-supergrok"] });
  assert.deepEqual(Array.from(normalize(partial).services[6].actions), ["remove-owned-supergrok"]);
  partial.services[6].actions.unshift("sign-in-grok-build");
  assert.throws(() => normalize(partial));
  const retiredField = structuredClone(snapshot);
  retiredField.providers[2].profiles = [];
  assert.throws(() => normalize(retiredField), /unexpected dashboard/u);
  const retiredTarget = structuredClone(snapshot);
  retiredTarget.services[0].target = "xai-inference";
  assert.throws(() => normalize(retiredTarget), /unexpected dashboard/u);
  const invalidAction = structuredClone(snapshot);
  invalidAction.services[2].actions[0] = "replace-api-key";
  assert.throws(() => normalize(invalidAction), /unexpected dashboard/u);
});

test("dashboard accepts a migrated bridge without offering removal", async () => {
  const normalize = loadSnapshotNormalizer(await loadScript());
  const snapshot = oauthOnlySnapshot();
  const bridge = snapshot.services[4];
  Object.assign(bridge, {
    managed: true, state: "healthy", actions: ["setup"],
    snapshot: {
      target: bridge.target, endpoint: "http://n8n-openai-oauth:10531/v1",
      auth: { configured: false, disclosure: "server-managed" },
      migrationRequired: false, registrationId: siwcAccount.registrationId,
      canRefreshCredential: false, canRemove: false, removalBlockedReason: "legacy-archive",
    },
  });
  const normalized = normalize(snapshot).services[4];
  assert.equal(normalized.snapshot.removalBlockedReason, "legacy-archive");
  assert.deepEqual(Array.from(normalized.actions), []);
  bridge.actions.push("remove");
  assert.throws(() => normalize(snapshot));
});

test("sidecar freshness survives dashboard validation without losing its recovery actions", async () => {
  const normalize = loadSnapshotNormalizer(await loadScript());
  const snapshot = oauthOnlySnapshot();
  const bridge = snapshot.services[4];
  Object.assign(bridge, {
    managed: true, state: "healthy", actions: ["setup"],
    snapshot: {
      target: bridge.target, endpoint: "http://n8n-openai-oauth:10531/v1",
      auth: { configured: false, disclosure: "server-managed" },
      migrationRequired: false, registrationId: siwcAccount.registrationId,
      canRefreshCredential: false, canRemove: false, removalBlockedReason: "legacy-archive",
      securityRebuild: ["node-base", "codex-ws"],
    },
  });
  const normalized = normalize(snapshot).services[4];
  assert.deepEqual(Array.from(normalized.snapshot.securityRebuild), ["node-base", "codex-ws"]);
  assert.deepEqual(Array.from(normalized.actions), ["update-chatgpt"]);
  bridge.snapshot.securityRebuild = ["untrusted-status-text"];
  assert.throws(() => normalize(snapshot));
  delete bridge.snapshot.securityRebuild;
  bridge.snapshot.runtimeUpdateAvailable = "yes";
  assert.throws(() => normalize(snapshot));
  snapshot.services[4] = oauthOnlySnapshot().services[4];
  Object.assign(snapshot.services[2], { managed: true, state: "healthy",
    actions: ["sign-in-grok-build", "sign-out-grok-build", "rotate-local-capability"],
    snapshot: { target: "xai-grok-build", endpoint: "http://127.0.0.1:14502/", canRotateCredential: true,
      auth: { configured: true, disclosure: "rotate-only" }, runtimeUpdateAvailable: true } });
  assert.throws(() => normalize(snapshot), "only a ChatGPT connection is updated in place");
});

// One installed ChatGPT connection as the server sends it, with the exact actions the server verified.
function chatgptService(target, serviceState, { account = {}, ...extra } = {}) {
  const snapshot = oauthOnlySnapshot();
  const service = snapshot.services.find((item) => item.target === target);
  const sidecar = target === "n8n-openai-oauth";
  const live = serviceState === "healthy" ? { ...siwcAccount, ...account } : null;
  Object.assign(service, { managed: true, state: serviceState, snapshot: {
    target, endpoint: { "codex-chatgpt": "ws://127.0.0.1:14500/", "codex-chat": "http://127.0.0.1:14501/" }[target]
      ?? "http://n8n-openai-oauth:10531/v1",
    registrationId: siwcAccount.registrationId, migrationRequired: false,
    auth: { configured: live?.session === "connected" && live.planEnabled, ...(live ? { account: live } : {}),
      disclosure: sidecar ? "server-managed" : "rotate-only" },
    ...(sidecar ? { canRefreshCredential: false, canRemove: true } : { canRotateCredential: true }), ...extra },
  actions: [...(serviceState === "stopped" ? ["inspect-stopped-chatgpt"] : []),
    ...(live ? ["setup", "sign-out-chatgpt", ...(live.planEnabled ? ["disable-chatgpt-plan"] : []),
      ...(sidecar ? [] : ["rotate-local-capability"])] : []), ...(sidecar ? ["remove"] : [])] });
  return snapshot;
}

// The real snapshot checks, row, detail card and action dispatch.
function chatgptCards(script, { saved = true } = {}) {
  const createElement = (tagName) => ({
    tagName, attributes: new Map(), children: [], dataset: {}, listeners: {}, disabled: false, hidden: false, text: "",
    get textContent() { return this.text + this.children.map((child) => typeof child === "string" ? child : child.textContent).join(""); },
    set textContent(value) { this.text = value; this.children = []; },
    get childElementCount() { return this.children.length; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.text = ""; this.children = children; },
    setAttribute(name, value) { this.attributes.set(name, value); },
    addEventListener(name, listener) { this.listeners[name] = listener; },
    focus() {},
  });
  const nodes = new Map();
  const element = (id) => nodes.get(id) ?? nodes.set(id, createElement("div")).get(id);
  const events = [];
  const state = { dashboardBusy: false, dashboardSnapshot: {} };
  const page = runInNewContext([
    sourceBetween(script, "const DASHBOARD_STATES", "\nconst messageBox"),
    sourceBetween(script, "function dashboardContractError()", "\nfunction isDashboardSnapshotStale"),
    sourceBetween(script, "function appendDashboardFact", "\nfunction dashboardComponentSummary"),
    sourceBetween(script, "async function runDashboardAction", "\nfunction renderDashboardCompactService"),
    sourceBetween(script, "const CHATGPT_REFRESHED", "\n// Shows what the connection confirmed"),
    "({ normalize: normalizeDashboardSnapshot, row: renderDashboardServiceRow, detail: renderDashboardServiceDetail });",
  ].join("\n"), {
    URL, normalizeSiwcAccount, element, state, document: { createElement, querySelectorAll: () => [] },
    hasExactKeys: (value, keys) => Boolean(value) && typeof value === "object" && !Array.isArray(value) &&
      Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)),
    isDashboardSnapshotStale: () => false, renderFooterForTarget() {}, dashboardToWizardTarget: (target) => target,
    siwcRefresh: { async open(request) { events.push({ open: request }); return saved; } },
    async enterDashboardView() { events.push("reload"); element("dashboard-service-detail-copy").textContent = "Reloaded"; },
    async enterSetupView(target, options) { events.push({ setup: target, options }); },
    showDashboardSiwcOwner: (service) => events.push({ panel: service.target }), renderDashboardFailure() {},
  });
  // What the row and the card of one connection show, and a press on one of the card's buttons.
  return { events, element, state, show(snapshot, target) {
    const service = page.normalize(snapshot).services.find((item) => item.target === target);
    const row = page.row(service, { selected: true, stale: false });
    page.detail(service);
    const buttons = element("dashboard-service-actions").children;
    return {
      row: row.children[0].children[1].children[1].textContent.split(" · ")[0],
      quick: row.children[1]?.children[0]?.textContent,
      copy: element("dashboard-service-detail-copy").textContent,
      actions: buttons.map((button) => button.textContent),
      press: async (label) => {
        buttons.find((button) => button.textContent === label).listeners.click();
        await new Promise((resolve) => setImmediate(resolve));
      },
    };
  } };
}

const CHATGPT_TARGETS = ["n8n-openai-oauth", "codex-chatgpt", "codex-chat"];
const REFRESH = "Refresh ChatGPT sign-in";
const UPDATE = "Update this connection";

test("a ChatGPT card leads with the refresh for a lost sign-in and with the update for an older runtime", async () => {
  const script = await loadScript();
  const update = { runtimeUpdateAvailable: true };
  const security = { ...update, securityRebuild: ["node-base", "codex-ws"] };
  const expired = { session: "reauthorize", planEnabled: false };
  for (const target of CHATGPT_TARGETS) {
    const cards = chatgptCards(script);
    const show = (...args) => cards.show(chatgptService(target, ...args), target);
    const connected = show("healthy");
    assert.equal(connected.row, "Healthy");
    assert.ok(![REFRESH, UPDATE, "Set up"].some((label) => connected.actions.includes(label)), target);

    for (const [serviceState, options, row, copy, lead] of [
      ["healthy", { account: expired }, "Sign-in needed", /^Needs a fresh ChatGPT sign-in\.$/u, [REFRESH]],
      ["healthy", { account: { session: "signed-out", planEnabled: false } }, "Sign-in needed", /^Signed out of ChatGPT\.$/u, [REFRESH]],
      ["healthy", update, "Update available", /^An update is ready\.$/u, [UPDATE]],
      ["healthy", security, "Security update needed", /^Misses Node\.js and ws security fixes\.$/u, [UPDATE]],
      // An expired sign-in does not block the update.
      ["healthy", { account: expired, ...security }, "Sign-in needed", /^Needs a fresh/u, [REFRESH, UPDATE]],
      ["stopped", security, "Stopped", /stopped/u, [UPDATE, "Inspect stopped owner"]],
      // An interrupted update can leave a connection Relmio cannot verify; updating it again finishes it.
      ["partial", update, "Needs recovery", /Update it/u, [UPDATE]],
    ]) {
      const card = show(serviceState, options);
      const where = `${target} ${serviceState} ${JSON.stringify(options)}`;
      assert.equal(card.row, row, where);
      assert.match(card.copy, copy, where);
      assert.deepEqual(card.actions.slice(0, lead.length), lead, where);
      assert.equal(card.quick, lead[0], where);
      assert.ok(!card.actions.includes("Set up"), where);
      assert.doesNotMatch(card.copy, /replace|sign out and/iu, "neither action goes through a replacement");
    }
  }
});

test("other providers keep their replacement steps for a runtime without security fixes", async () => {
  const snapshot = oauthOnlySnapshot();
  Object.assign(snapshot.services[6], { managed: true, state: "stopped", actions: ["remove-owned-supergrok"],
    snapshot: { target: "n8n-supergrok-oauth", endpoint: "http://n8n-supergrok:14502/v1", canRemove: true,
      auth: { configured: true, disclosure: "one-time" }, securityRebuild: ["node-base"] } });
  const card = chatgptCards(await loadScript()).show(snapshot, "n8n-supergrok-oauth");
  assert.equal(card.row, "Replace with this version");
  assert.match(card.copy, /Misses Node\.js security fixes\. Remove it, set it up again/u);
});

test("a card refresh signs in again on its own route, then reloads; a closed dialog changes nothing", async () => {
  const script = await loadScript();
  const { registrationId } = siwcAccount;
  for (const [target, path, body] of [
    ["n8n-openai-oauth", "/api/local/n8n/siwc/refresh", { registrationId }],
    ["codex-chatgpt", "/api/local/siwc/refresh", { registrationId, target: "codex-chatgpt" }],
    ["codex-chat", "/api/local/siwc/refresh", { registrationId, target: "codex-chat" }],
  ]) {
    const snapshot = chatgptService(target, "healthy", { account: { session: "reauthorize", planEnabled: false } });
    const cards = chatgptCards(script);
    await cards.show(snapshot, target).press(REFRESH);
    const { account, ...request } = JSON.parse(JSON.stringify(cards.events[0].open));
    assert.deepEqual(request, { path, body, place: "this computer", stopped: false });
    assert.equal(account.email, siwcAccount.email);
    assert.deepEqual(cards.events.slice(1), ["reload"]);
    assert.equal(cards.state.dashboardSelectedTarget, target, "the card shows the refreshed connection");
    for (const id of ["dashboard-service-detail-copy", "dashboard-copy-status"]) {
      assert.match(cards.element(id).textContent, /sign-in refreshed.*Relmio key is unchanged/u, id);
    }

    const closed = chatgptCards(script, { saved: false });
    await closed.show(snapshot, target).press(REFRESH);
    assert.equal(closed.events.length, 1, "nothing was saved, so nothing reloads");
    assert.doesNotMatch(closed.element("dashboard-service-detail-copy").textContent, /refreshed/u);
  }
});

test("the card's update opens the panel with its approval and sends nothing itself", async () => {
  const cards = chatgptCards(await loadScript());
  await cards.show(chatgptService("codex-chat", "partial", { runtimeUpdateAvailable: true }), "codex-chat").press(UPDATE);
  assert.deepEqual(JSON.parse(JSON.stringify(cards.events)),
    [{ setup: "codex-chat", options: { checkDocker: false } }, { panel: "codex-chat" }]);
});

test("local sign-in keeps watching the current attempt after the former poll cap", async () => {
  const source = sourceBetween(await loadScript(), "async function waitForN8nOAuth", "\nfunction invalidateLocalModelReview");
  let count = 0;
  const state = { n8nOAuthGeneration: 1 };
  const poll = runInNewContext(`${source}; waitForN8nOAuth`, {
    state, delay: async () => {},
    api: async () => ({ attemptId: "attempt", status: ++count > 300 ? "success" : "pending" }),
  });
  assert.equal(await poll("attempt", 1), true);
  assert.equal(await poll("attempt", 0), false);
  await assert.rejects(() => poll("another-attempt", 1));
});

const claudeSnapshot = (overrides = {}) => ({ target: "n8n-claude-oauth", endpoint: "http://relmio-claude:14502/v1",
  auth: { configured: true, disclosure: "one-time" }, canRemove: true, models: ["claude-sonnet-5-5"],
  expiresAt: "2026-11-17T03:02:51.040Z", approvalExpired: false, runtime: "running", ...overrides });

function withClaude(serviceState, overrides) {
  const snapshot = oauthOnlySnapshot();
  snapshot.services[7] = { ...snapshot.services[7], managed: true, state: serviceState,
    snapshot: claudeSnapshot(overrides), actions: ["manage-claude", "remove"] };
  return snapshot;
}

function snapshotRenderer(script) {
  // The real labels and status rules, so the Overview is checked against what rows show.
  const renderSource = [
    sourceBetween(script, "const DASHBOARD_STATES", "\nconst messageBox"),
    sourceBetween(script, "function dashboardStateLabel", "\nfunction dashboardServiceDescription"),
    sourceBetween(script, "function appendDashboardFact", "\nfunction dashboardComponentSummary"),
    sourceBetween(script, "function renderDashboardAction", "\nfunction createDashboardOpenN8nLink"),
    sourceBetween(script, "function renderDashboardSnapshot", "\nfunction renderDashboardFailure"),
  ].join("\n");
  const nodes = new Map();
  const location = { hash: "#dashboard-overview" };
  let view;
  const createElement = tagName => ({
    tagName, attributes: new Map(), children: [], dataset: {}, hidden: false, disabled: false, textContent: "",
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(name, value) { this.attributes.set(name, value); },
    focus() { this.focused = true; },
    get childElementCount() { return this.children.length; },
    get hash() { return this.href; },
    addEventListener(name, callback) { this[name] = callback; },
  });
  const element = id => nodes.get(id) ?? nodes.set(id, createElement("div")).get(id);
  const state = { dashboardBusy: true, dashboardFocusIdentity: null, dashboardSelectedTarget: null };
  const render = runInNewContext(`${renderSource}; renderDashboardSnapshot;`, {
    captureDashboardFocusIdentity() { return null; }, clearDashboardStaleTimer() {},
    dashboardStateNode(tone) { return { tone }; }, dashboardStatusDot() { return {}; },
    document: { body: { dataset: {} }, createElement }, element,
    renderFooterForTarget() {}, dashboardServiceDescription() { return ""; },
    localTime(iso) { return { tagName: "time", dateTime: iso }; }, isDashboardSnapshotStale() { return false; },
    renderDashboardCompactService() { return {}; }, renderDashboardSectionStatus() { return {}; },
    renderDashboardServiceRow(service, { selected }) { return { target: service.target, selected }; },
    window: { location }, syncDashboardNavigation(hash) { view = hash; },
    restoreDashboardFocus() {}, scheduleDashboardStaleExpiry() {}, state,
  });
  const truthFor = id => ({ label: element(id).textContent, status: element(id).dataset.state });
  return { element, render, state, truths: { get: truthFor }, location, view: () => view };
}

test("fresh inventory names what is installed and stale inventory preserves runtime truth", async () => {
  const { element, render, truths } = snapshotRenderer(await loadScript());
  render(oauthOnlySnapshot(), { stale: false });
  assert.equal(element("dashboard-installed").textContent, "No connections installed");
  assert.equal(element("dashboard-installed-names").textContent, "Connections");

  const snapshot = withClaude("healthy");
  snapshot.services[0] = { ...snapshot.services[0], managed: true, state: "healthy", snapshot: { target: "codex-chatgpt", endpoint: "ws://127.0.0.1:14500/", auth: { configured: true, disclosure: "rotate-only" }, canRotateCredential: true }, actions: ["sign-in-chatgpt", "sign-out-chatgpt", "rotate-local-capability"] };
  render(snapshot, { stale: false });
  assert.deepEqual(truths.get("dashboard-inventory-freshness"), { label: "Current", status: "healthy" });
  assert.equal(element("dashboard-installed").textContent, "2 connections installed");
  assert.equal(element("dashboard-installed-names").textContent, "Codex (ChatGPT plan), Claude for n8n");
  // Installed connections lead the list; the others keep their order.
  assert.deepEqual(element("dashboard-services").children.map(({ target }) => target).slice(0, 3),
    ["codex-chatgpt", "n8n-claude-oauth", "codex-chat"]);
  // The check time is a <time> with the exact instant, never the raw timestamp as text.
  assert.deepEqual(JSON.parse(JSON.stringify(element("dashboard-last-checked").children)),
    ["Checked ", { tagName: "time", dateTime: snapshot.generatedAt }]);

  render(snapshot, { stale: true });
  assert.deepEqual(truths.get("dashboard-runtime-health"), { label: "Healthy", status: "healthy" });
  assert.equal(element("dashboard-environment").children.at(-1).tone, "stale");
  assert.deepEqual(truths.get("dashboard-inventory-freshness"), { label: "Refresh needed", status: "stale" });
  assert.equal(element("dashboard-last-checked").children[0], "Last verified ");
  assert.equal(element("dashboard-refresh").attributes.get("aria-busy"), "false");
});

test("the Overview is healthy only when the Claude companion runs with a current approval", async () => {
  const { element, render, truths } = snapshotRenderer(await loadScript());
  const health = (snapshot) => { render(snapshot, { stale: false }); return truths.get("dashboard-runtime-health"); };
  assert.deepEqual(health(withClaude("healthy")), { label: "Healthy", status: "healthy" });
  // Docker reports "starting" for a minute after every install: calm, and still not healthy.
  assert.deepEqual(health(withClaude("partial", { runtime: "starting" })), { label: "Starting", status: "starting" });
  for (const runtime of ["restarting", "unhealthy", "stopped"]) {
    assert.deepEqual(health(withClaude("partial", { runtime })), { label: "Needs recovery", status: "partial" }, runtime);
  }
  assert.deepEqual(health(withClaude("partial", { approvalExpired: true })), { label: "Needs recovery", status: "partial" });
  // A healthy state never hides a lapsed approval or a companion that is not running.
  assert.deepEqual(health(withClaude("healthy", { approvalExpired: true })), { label: "Needs recovery", status: "partial" });
  assert.deepEqual(health(withClaude("healthy", { runtime: "restarting" })), { label: "Needs recovery", status: "partial" });
  health(withClaude("partial", { approvalExpired: true }));
  const link = element("dashboard-runtime-detail").children[1].children[0];
  assert.equal(link.href, "#dashboard-connections");
  assert.match(link.textContent, /Claude.*Approval expired/u);
  assert.equal(element("dashboard-environment").children.at(-1).tone, "healthy");
  const preview = { ...oauthOnlySnapshot(), previewMode: true,
    docker: { available: false, version: null, composeVersion: null } };
  health(preview);
  assert.equal(element("dashboard-environment").children.at(-1).tone, "unavailable");
  assert.equal(element("dashboard-runtime-detail").children.length, 1);
});

test("a running n8n that can be updated reads as an update, and never hides a service that needs recovery", async () => {
  const { element, render, truths, state } = snapshotRenderer(await loadScript());
  state.dashboardSelectedTarget = "xai-grok-build";
  const withUpdate = (snapshot) => ({ ...snapshot, services: snapshot.services.map((service) => (service.kind !== "n8n-stack" ? service
    : { ...service, managed: true, state: "healthy", actions: ["upgrade", "remove"], snapshot: { target: service.target, publicAccess: "none",
      localUrl: "http://localhost:5679", endpoints: { n8nLocal: "http://localhost:5679", ngrokPublic: null }, components: { n8n: true }, assistantMode: "disabled", n8nUpdateAvailable: true } })) });
  const health = (snapshot) => { render(snapshot, { stale: false }); return truths.get("dashboard-runtime-health"); };
  assert.deepEqual(health(withUpdate(oauthOnlySnapshot())), { label: "Update available", status: "partial" });
  assert.match(element("dashboard-runtime-detail").children[1].children[0].textContent, /n8n stack: Update available/u);
  assert.deepEqual(health(withUpdate(withClaude("partial", { runtime: "stopped" }))), { label: "Needs recovery", status: "partial" });
});

test("an Overview attention link selects its connection without re-enabling stale actions", async () => {
  const ui = snapshotRenderer(await loadScript());
  const snapshot = withClaude("partial", { approvalExpired: true });
  ui.state.dashboardSelectedTarget = "xai-grok-build";
  ui.render(snapshot, { stale: true });
  assert.equal(ui.element("dashboard-service-detail-title").textContent, "SuperGrok");
  const link = ui.element("dashboard-runtime-detail").children[1].children[0];
  link.click({ preventDefault() {} });
  assert.equal(ui.element("dashboard-service-detail-title").textContent, "Claude for n8n");
  const actions = ui.element("dashboard-service-actions").children;
  assert.deepEqual(actions.map(button => button.dataset.dashboardAction), ["manage-claude", "remove"]);
  assert.ok(actions.every(button => button.disabled === true));
  assert.equal(ui.element("dashboard-services").children.find(row => row.selected).target, "n8n-claude-oauth");
  assert.equal(ui.location.hash, "#dashboard-connections");
  assert.equal(ui.view(), "#dashboard-connections");
});

test("a refresh keeps its button focusable and a failed inventory takes focus", async () => {
  const script = await loadScript();
  const focused = [];
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, { attributes: new Map(), children: [], className: "", dataset: {}, disabled: false, hidden: false, focus() { focused.push(id); }, querySelector() { return { className: "dashboard-status-dot state-checking" }; }, replaceChildren(...children) { this.children = children; }, setAttribute(name, value) { this.attributes.set(name, value); }, textContent: "Checking" });
    return nodes.get(id);
  };
  const definitions = oauthOnlySnapshot().services.map(({ target, label, kind }) => ({ target, label, kind }));
  const rerendered = [];
  const state = { dashboardBusy: false, dashboardSnapshot: null };
  const link = sourceBetween(script, "const INCOMPLETE_LINK", "\nasync function api(");
  let session = "session";
  const [checking, fail] = runInNewContext(`${sourceBetween(script, "function renderDashboardChecking", "\nfunction renderDashboardSnapshot")}\n${sourceBetween(script, "function renderDashboardFailure", "\nasync function loadLocalDashboard")}; ${link} [renderDashboardChecking, renderDashboardFailure];`, { get token() { return session; }, captureDashboardFocusIdentity() { return null; }, clearDashboardStaleTimer() {}, DASHBOARD_SERVICE_DEFINITIONS: definitions, dashboardStatusDot() { return {}; }, document: { body: { dataset: {} }, createElement() { return { append() {}, textContent: "" }; }, querySelectorAll() { return []; } }, element, renderDashboardRelayPath() {}, renderDashboardTruth(id, label) { element(id).textContent = label; }, renderDashboardCompactService(service) { return { service, lastElementChild: { textContent: "" } }; }, renderDashboardSectionStatus() { return {}; }, renderDashboardServiceRow(service) { return { service }; }, renderDashboardSnapshot(snapshot, options) { rerendered.push(options); focused.push("row"); }, state });

  // A disabled button would drop keyboard focus to the page while the check runs.
  checking();
  assert.equal(element("dashboard-refresh").disabled, false);
  assert.equal(element("dashboard-refresh").attributes.get("aria-busy"), "true");
  assert.equal(state.dashboardBusy, true);
  assert.equal(element("dashboard-installed").textContent, "Checking");

  fail();
  assert.equal(element("dashboard-refresh").attributes.get("aria-busy"), "false");
  assert.equal(element("dashboard-services").children.length, definitions.length);
  assert.ok(element("dashboard-services").children.every(({ service }) => service.state === "unavailable" && service.actions.length === 0));
  assert.equal(element("dashboard-runtime-health").textContent, "Unavailable");
  assert.equal(element("dashboard-installed").textContent, "Unavailable");
  assert.equal(element("dashboard-inventory-freshness").textContent, "Unavailable");
  assert.equal(element("dashboard-error").hidden, false);
  assert.deepEqual(focused, ["dashboard-error"], "the blocking error takes focus");

  // A page opened without its private link names that cause and the way back.
  session = "";
  fail();
  assert.match(element("dashboard-error").textContent, /link is incomplete.*relmio open/u);
  session = "session";
  focused.length = 0;

  // With an earlier inventory the stale rerender restores row focus first; the error still ends with focus.
  state.dashboardSnapshot = oauthOnlySnapshot();
  fail();
  assert.equal(rerendered.at(-1).stale, true);
  assert.deepEqual(focused.slice(-2), ["row", "dashboard-error"]);
});

test("provider guidance dispatches without starting provider authentication", async () => {
  const script = await loadScript();
  const source = sourceBetween(script, "async function runDashboardAction", "\nfunction renderDashboardAction");
  const calls = [];
  const run = runInNewContext(`${source}; runDashboardAction;`, { dashboardToWizardTarget(target) { return target; }, async enterSetupView(target, options) { calls.push({ kind: "setup", target, options }); }, isDashboardSnapshotStale() { return false; }, showDashboardCodexSignInManagement() { calls.push({ kind: "codex" }); }, showDashboardProviderRuntimeGuidance(service, action) { calls.push({ kind: "guidance", target: service.target, action }); }, showDashboardRemovalReview() {}, showDashboardRotationReview() {}, showStoppedManagedLocalN8nStack() {}, state: { dashboardBusy: false, dashboardSnapshot: oauthOnlySnapshot() } });
  const grok = { target: "xai-grok-build", label: "SuperGrok", kind: "endpoint", actions: ["sign-in-grok-build", "sign-out-grok-build", "rotate-local-capability"] };
  await run(grok, "sign-in-grok-build");
  await run(grok, "sign-out-grok-build");
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    { kind: "setup", target: "xai-grok-build", options: { checkDocker: false } },
    { kind: "guidance", target: "xai-grok-build", action: "sign-in-grok-build" },
    { kind: "setup", target: "xai-grok-build", options: { checkDocker: false } },
    { kind: "guidance", target: "xai-grok-build", action: "sign-out-grok-build" },
  ]);
});

test("navigation clears one-time local values", async () => {
  const script = await loadScript();
  const source = sourceBetween(script, "function clearOneTimeSetupValues", "\nfunction resetPendingSetupState");
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, { value: "sensitive", textContent: "sensitive", replaceChildren() {}, removeAttribute() {}, hidden: false });
    return nodes.get(id);
  };
  const clear = runInNewContext(`${source}; clearOneTimeSetupValues;`, { element, state: {}, clearChatTesterState() {} });
  clear();
  for (const id of ["result-credential", "claude-client-key", "result-sandbox-key", "result-n8n-settings"]) assert.equal(element(id).textContent, "");
});

test("local OAuth endpoint planning emits only target and port", async () => {
  const script = await loadScript();
  const helpers = sourceBetween(script, "function isCodexChat(target)", "\nfunction assistantModeLabel");
  const handler = sourceBetween(script, 'element("target-form").addEventListener("submit"', "\nfor (const button of document.querySelectorAll(\"[data-stack-addon]\"))");
  const controls = new Map();
  const element = (id) => {
    if (!controls.has(id)) controls.set(id, { value: id === "local-port" ? "14502" : "", checked: false, disabled: false, addEventListener(name, listener) { this.listener = listener; } });
    return controls.get(id);
  };
  const requests = [];
  const state = { target: "xai-grok-build", operationBusy: false, planId: null, plan: null };
  runInNewContext(`${helpers}\n${handler}`, {
    siwc: { async catalog() { return [{ slug: "listed-model", display_name: "Listed model" }]; } },
    api: async (path, options) => {
      requests.push({ path, body: options.body });
      return { planId: "reviewed", plan: { target: options.body.target } };
    },
    clearError() {}, element, invalidatePlan() {}, renderPlan() {}, assistantAlreadyInstalled: () => false, setBusy() { return true; }, setMessage() {}, showError(error) { throw error; }, showStep() {}, state,
  });
  for (const target of ["codex-chatgpt", "codex-chat", "xai-grok-build"]) {
    state.target = target;
    await element("target-form").listener({ preventDefault() {} });
  }
  assert.deepEqual(JSON.parse(JSON.stringify(requests)), [
    { path: "/api/local/plan", body: { target: "codex-chatgpt", port: "14502" } },
    { path: "/api/local/plan", body: { target: "codex-chat", port: "14502" } },
    { path: "/api/local/plan", body: { target: "xai-grok-build", port: "14502" } },
  ]);
});

test("private n8n SuperGrok planning sends only the selected n8n identities", async () => {
  const script = await loadScript();
  const helpers = sourceBetween(script, "function isCodexChat(target)", "\nfunction assistantModeLabel");
  const handler = sourceBetween(script, 'element("target-form").addEventListener("submit"', "\nfor (const button of document.querySelectorAll(\"[data-stack-addon]\"))");
  const controls = new Map();
  const element = (id) => {
    if (!controls.has(id)) controls.set(id, { value: id === "n8n-container" ? "n8n-123" : id === "n8n-network" ? "network-456" : "", checked: false, disabled: false, addEventListener(name, listener) { this.listener = listener; } });
    return controls.get(id);
  };
  const requests = [];
  const state = { target: "n8n-supergrok-oauth", operationBusy: false, planId: null, plan: null, n8nOAuthExists: false };
  runInNewContext(`${helpers}\n${handler}`, {
    api: async (path, options) => {
      requests.push({ path, body: options.body });
      return { planId: "reviewed", plan: { target: options.body.target } };
    },
    clearError() {}, element, invalidatePlan() {}, renderPlan() {}, assistantAlreadyInstalled: () => false, setBusy() { return true; }, setMessage() {}, showError(error) { throw error; }, showStep() {}, state,
  });
  await element("target-form").listener({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(requests)), [{
    path: "/api/local/plan",
    body: { target: "n8n-supergrok-oauth", n8nContainerId: "n8n-123", dockerNetworkId: "network-456" },
  }]);
});

test("private n8n SuperGrok install validation rejects an unexpected endpoint before rendering a bearer", async () => {
  const script = await loadScript();
  const source = sourceBetween(script, "function renderInstallResult", "\nfunction setChatTesterStatus");
  const isN8nLocalModel = sourceBetween(script, "function isN8nLocalModel(target)", "\nfunction isN8nAssistant");
  const clearLocalModelPoll = sourceBetween(script, "function clearLocalModelPoll()", "\nfunction renderLocalModelStatus");
  const render = runInNewContext(`${isN8nLocalModel}\n${clearLocalModelPoll}\n${source}; renderInstallResult;`, {
    hasExactKeys(value, keys) { return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)); },
    isN8nSidecar() { return false; }, isN8nSuperGrok(target) { return target === "n8n-supergrok-oauth"; }, isN8nAssistant() { return false; }, isN8nStack() { return false; }, isSafeDockerDisplayName(value) { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/u.test(value); },
    state: { localModelPollTimer: null, localModelGeneration: 0 }, window: { clearTimeout() {} }, element() { throw new Error("invalid result must not render"); },
  });
  assert.throws(() => render({
    target: "n8n-supergrok-oauth", endpoint: "http://unexpected:14502/v1", baseUrl: "http://unexpected:14502/v1", protocol: "openai-chat-completions", networkName: "private", n8nContainerName: "n8n", hostPublication: "none", clientCredential: "a".repeat(32), credentialShownOnce: true, deploymentMode: "installed", models: ["grok-build"],
  }), /unexpected response/u);
});

test("stale private n8n SuperGrok inventory refuses removal review", async () => {
  const script = await loadScript();
  const actionSource = sourceBetween(script, "async function runDashboardAction", "\nfunction renderDashboardAction");
  const calls = [];
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, { hidden: true, textContent: "", focus() {} });
    return nodes.get(id);
  };
  const run = runInNewContext(`${actionSource}; runDashboardAction;`, {
    dashboardToWizardTarget(target) { return target; }, async enterSetupView() { calls.push("setup"); }, isDashboardSnapshotStale() { return true; }, renderDashboardSnapshot() { calls.push("render-stale"); }, showDashboardCodexSignInManagement() {}, showDashboardProviderRuntimeGuidance() {}, showDashboardRemovalReview() { calls.push("remove"); }, showDashboardRotationReview() {}, showStoppedManagedLocalN8nStack() {}, state: { dashboardBusy: false, dashboardSnapshot: { generatedAt: "old" } }, element,
  });
  await run({ target: "n8n-supergrok-oauth", actions: ["remove-owned-supergrok"] }, "remove-owned-supergrok");
  assert.deepEqual(calls, ["render-stale"]);
  assert.match(element("dashboard-error").textContent, /expired/u);
});

test("guidance and management views clear completion chrome and ordinary setup restores it", async () => {
  const script = await loadScript();
  const stepSource = sourceBetween(script, "function showStep(step,", "\nasync function api");
  const guidanceSource = sourceBetween(
    script,
    "function showDashboardProviderRuntimeGuidance",
    "\nfunction showDashboardRemovalReview",
  );
  const nodes = new Map();
  const makeNode = (dataset = {}) => {
    const attributes = new Map();
    const classes = new Set();
    return {
      attributes,
      classList: {
        contains: (name) => classes.has(name),
        toggle(name, active) { active ? classes.add(name) : classes.delete(name); },
      },
      dataset,
      focus() {},
      hidden: false,
      querySelector() { return { focus() {} }; },
      removeAttribute(name) { attributes.delete(name); },
      setAttribute(name, value) { attributes.set(name, value); },
      textContent: "",
    };
  };
  for (const id of ["setup-progress", "done-step-caption", "success-mark", "done-title", "done-detail", "page-title", "installed-siwc-plan-badge"]) {
    nodes.set(id, makeNode());
  }
  const panels = [1, 2, 3, 4].map((step) => makeNode({ step: String(step) }));
  const markers = [1, 2, 3, 4].map((step) => makeNode({ stepMarker: String(step) }));
  const state = {};
  const [showStep, showGuidance] = runInNewContext(
    `${stepSource}\n${guidanceSource}\n[showStep, showDashboardProviderRuntimeGuidance];`,
    {
      dashboardProviderForTarget(target) {
        return target.startsWith("codex")
          ? { label: "ChatGPT" }
          : { label: "SuperGrok" };
      },
      document: {
        body: { dataset: {} },
        querySelectorAll(selector) {
          return selector === "[data-step]" ? panels : markers;
        },
      },
      element(id) { return nodes.get(id); },
      preferredScrollBehavior() { return "auto"; },
      focusSetupHeading(heading) { heading.focus(); },
      resetDashboardActionReview() {},
      setMessage() {},
      state,
      window: { scrollTo() {} },
    },
  );

  for (const [target, action] of [
    ["xai-grok-build", "sign-in-grok-build"],
    ["xai-grok-build", "sign-out-grok-build"],
    ["n8n-supergrok-oauth", "sign-out-grok-build"],
  ]) {
    showGuidance({ target }, action);
    assert.equal(nodes.get("setup-progress").hidden, true);
    assert.equal(nodes.get("done-step-caption").hidden, true);
    assert.equal(nodes.get("success-mark").hidden, true);
    assert.ok(markers.every((marker) => !marker.dataset.state));
    assert.ok(markers.every((marker) => !marker.attributes.has("aria-current")));
  }
  assert.throws(() => showGuidance({ target: "codex-chat" }, "sign-out-chatgpt"));

  showStep(1);
  assert.equal(nodes.get("setup-progress").hidden, false);
  assert.equal(nodes.get("done-step-caption").hidden, false);
  assert.equal(nodes.get("page-title").textContent, "Add a local connection");
  assert.equal(markers[0].attributes.get("aria-current"), "step");
  // Recovery and failure views on the Ready panel keep the steps but show no success mark.
  showStep(4);
  assert.ok(markers.slice(0, 3).every((marker) => marker.dataset.state === "done"));
  assert.equal(markers[3].attributes.get("aria-current"), "step");
  assert.equal(nodes.get("success-mark").hidden, true);
  // Only an install that just finished shows it.
  showStep(4, { installed: true });
  assert.equal(nodes.get("success-mark").hidden, false);

  // A management entry is not a finished install: no stepper, caption or success mark.
  state.managing = true;
  showStep(4);
  assert.equal(nodes.get("page-title").textContent, "Manage a connection");
  assert.equal(nodes.get("setup-progress").hidden, true);
  assert.equal(nodes.get("done-step-caption").hidden, true);
  assert.equal(nodes.get("success-mark").hidden, true);
  assert.ok(markers.every((marker) => !marker.dataset.state && !marker.attributes.has("aria-current")));
  // Leaving the Ready panel starts a setup again.
  showStep(1);
  assert.equal(state.managing, false);
  assert.equal(nodes.get("page-title").textContent, "Add a local connection");
  assert.equal(nodes.get("setup-progress").hidden, false);
});

test("provider rows name each local runtime while preserving neutral provider readiness", async () => {
  const script = await loadScript();
  const definitionsStart = script.indexOf("const DASHBOARD_SERVICE_DEFINITIONS");
  const definitionsEnd = script.indexOf("\nconst DASHBOARD_PROVIDER_DEFINITIONS", definitionsStart);
  const renderer = sourceBetween(script, "function renderDashboardProvider", "\nfunction renderDashboardTruth");
  assert.ok(definitionsStart >= 0 && definitionsEnd > definitionsStart);
  const document = {
    createElement() {
      return {
        children: [],
        append(...children) { this.children.push(...children); },
        textContent: "",
      };
    },
  };
  const { definitions, render } = runInNewContext(
    `${script.slice(definitionsStart, definitionsEnd)}\n${renderer}\n({ definitions: DASHBOARD_SERVICE_DEFINITIONS, render: renderDashboardProvider });`,
    {
      dashboardProviderReadiness() { return "Provider-managed · not inspected"; },
      dashboardProviderState() { return "absent"; },
      dashboardStateNode() { return document.createElement("span"); },
      dashboardStatusDot() { return document.createElement("span"); },
      document,
    },
  );
  const providers = [
    { target: "codex-chatgpt", label: "ChatGPT" },
    { target: "codex-chat", label: "ChatGPT" },
    { target: "xai-grok-build", label: "SuperGrok" },
  ];
  const rows = providers.map(render);
  const titles = rows.map((row) => row.children[1].children[0].textContent);
  const details = rows.map((row) => row.children[1].children[1].textContent);

  assert.deepEqual(titles, Array.from(definitions).slice(0, 3).map(({ label }) => label));
  assert.equal(new Set(titles).size, 3);
  assert.deepEqual(details, [
    "Provider: ChatGPT · Provider-managed · not inspected",
    "Provider: ChatGPT · Provider-managed · not inspected",
    "Provider: SuperGrok · Provider-managed · not inspected",
  ]);
});
