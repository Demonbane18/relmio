import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { containerAdvice } from "../src/domain/connect-codes.js";
import { readWizardSession, takeWizardIntent } from "../src/ui/session.js";

const script = await readFile(new URL("../src/ui/local.js", import.meta.url), "utf8");

function source(start, end) {
  const from = script.indexOf(start);
  const to = script.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `missing ${start}`);
  return script.slice(from, to);
}

function nodes() {
  const entries = new Map();
  const element = (id) => {
    if (!entries.has(id)) entries.set(id, {
      value: "", checked: false, dataset: {}, disabled: false, hidden: false, open: false, textContent: "",
      handlers: {}, children: [], setCustomValidity() {}, replaceChildren(...items) { this.children = items; },
      querySelector(selector) { return id === "result-credential-row" && selector === "dd" ? element("result-credential-value") : null; },
      prepend(...items) { this.children.unshift(...items); },
      append(...items) { this.children.push(...items); },
      addEventListener(name, handler) { this.handlers[name] = handler; },
      set innerHTML(_) { throw new Error("Never use innerHTML for server text"); },
    });
    return entries.get(id);
  };
  return { element, entries };
}

const stack = {
  target: "local-n8n-stack", publicAccess: "none", localUrl: "http://localhost:5679",
  ngrokPublicUrl: null, projectName: `relmio-local-n8n-${"a".repeat(32)}`,
  n8nContainerName: "relmio-local-n8n-n8n-1", networkName: "relmio-local-n8n_edge",
  assistantMode: "disabled", containerServices: ["n8n"], networks: ["relmio-local-n8n_edge"],
  deploymentMode: "new-disposable-stack", hostPublication: "127.0.0.1:5679",
};

const predicates = {
  isN8nLocalModel: (target) => target === "n8n-local-model",
  isN8nSidecar: (target) => target === "n8n-openai-oauth",
  isN8nSuperGrok: (target) => target === "n8n-supergrok-oauth",
  isN8nClaude: (target) => target === "n8n-claude-oauth",
  isN8nAssistant: (target) => target === "n8n-ai-assistant",
  isN8nStack: (target) => target === "local-n8n-stack",
  isGrokBuild: () => false, isCodexChat: () => false,
};

function updatePage(responses) {
  const { element } = nodes();
  const events = [];
  const requests = [];
  const state = {};
  let poll;
  element("stack-update-title").focus = () => events.push(element("stack-update-title").textContent);
  const window = { history: { replaceState() {} }, setTimeout(callback) { poll = callback; }, clearTimeout() {} };
  const view = runInNewContext(`${source("const STACK_UPDATE_PHASES =", "\nasync function runDashboardAction")}; showStackUpdate`, {
    state, element, window, document: { createElement: () => ({}) },
    clearDashboardStaleTimer() {}, syncDashboardNavigation() {}, enterDashboardView() {},
    async api(path, options) {
      requests.push([path.split("/").at(-1), options?.body]);
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
    },
  });
  return { element, events, view, requests, poll: () => poll(),
    click: id => element(id).handlers.click(), change: id => element(id).handlers.change() };
}

test("n8n review is explicit, includes the public link warning and shows live phases and backup after a reload", async () => {
  const id = "a".repeat(32);
  const result = { pending: false, outcome: "updated", toVersion: "2.50.17", backups: [
    { operationId: id, volume: `relmio-local-n8n-${id}_n8n-data`, location: `~/.relmio/local/n8n-backups/${id}`,
      version: "2.42.5", bytes: 1048576, ageMs: 7200000 },
  ] };
  const page = updatePage([{ fromVersion: "2.42.5", toVersion: "2.50.17", publicAccess: "ngrok",
    bytes: 1048576, freeBytes: 4294967296, reviewId: "12345678-0123-4567-8901-123456789012" },
    { pending: true, phase: "downloading", backups: [] }, new Error("Network lost"),
    { pending: true, phase: "verifying", backups: [] }, result]);
  await page.view("upgrade");
  const field = page.element("stack-update-confirm");
  const button = page.element("stack-update-submit");
  assert.equal(button.disabled, true);
  assert.equal(field.checked, false);
  assert.equal(page.element("stack-update-public").hidden, false);
  assert.match(page.element("stack-update-version").textContent, /2\.42\.5.*2\.50\.17/u);
  assert.match(page.element("stack-update-space").textContent, /1 MiB.*4 GiB/u);
  await page.click("stack-update-submit");
  assert.equal(page.requests.length, 1);
  field.checked = true;
  page.change("stack-update-confirm");
  await page.click("stack-update-submit");
  assert.match(page.element("stack-update-status").textContent, /Downloading/u);
  await page.poll();
  assert.match(page.element("stack-update-status").textContent, /Reconnecting/u);
  await page.poll();
  assert.match(page.element("stack-update-status").textContent, /Verifying/u);
  await page.poll();
  assert.match(page.events.at(-1), /updated/u);
  assert.deepEqual(JSON.parse(JSON.stringify(page.requests[1])), ["apply", { reviewId: "12345678-0123-4567-8901-123456789012", confirmed: true }]);
  const reload = updatePage([result, { operationId: id, deleted: true }, { ...result, backups: [] }]);
  await reload.view("upgrade-status");
  assert.match(reload.element("stack-backup-detail").textContent, /1 MiB.*2 hours/u);
  assert.equal(reload.element("stack-backup-location").textContent, result.backups[0].location);
  await reload.click("stack-backup-delete");
  assert.equal(reload.element("stack-update-confirm").checked, false);
  await reload.click("stack-update-submit");
  assert.equal(reload.requests.length, 1);
  reload.element("stack-update-confirm").checked = true;
  reload.change("stack-update-confirm");
  await reload.click("stack-update-submit");
  assert.deepEqual(JSON.parse(JSON.stringify(reload.requests[1])), ["delete-backup", { operationId: id, confirmed: true }]);
  assert.equal(reload.element("stack-backup").hidden, true);
});

test("a refused status ends the progress screen, and a failed start says that nothing changed", async () => {
  const refused = updatePage([{ pending: true, phase: "starting", backups: [] },
    Object.assign(new Error("Relmio could not verify this stack."), { code: "ATTESTATION_FAILED" })]);
  await refused.view("upgrade-status");
  await refused.poll();
  assert.match(refused.events.at(-1), /Check the n8n update/u);
  assert.match(refused.element("stack-update-status").textContent, /could not verify/u);
  const failed = updatePage([{ pending: false, code: "INSUFFICIENT_SPACE", error: "Free up Docker storage. Nothing was changed.",
    backups: [{ operationId: "a".repeat(32), version: "2.42.5", bytes: 1048576, ageMs: 0 }] }]);
  await failed.view("upgrade-status");
  assert.equal(failed.element("stack-update-title").textContent, "n8n was not updated");
  assert.match(failed.element("stack-update-status").textContent, /Nothing was changed/u);
});

test("an interrupted update offers recovery without a new review or removal", async () => {
  const page = updatePage([{ pending: true, outcome: "recovery-required", backups: [] },
    { pending: false, outcome: "restored", fromVersion: "2.42.5", backups: [] }]);
  await page.view("recover-upgrade");
  assert.equal(page.element("stack-update-submit").textContent, "Recover update");
  assert.match(page.element("stack-update-status").textContent, /work.*may be missing/iu);
  assert.equal(page.element("stack-backup").hidden, true);
  await page.click("stack-update-submit");
  assert.deepEqual(JSON.parse(JSON.stringify(page.requests[1])), ["recover", { confirmed: true }]);
  assert.match(page.events.at(-1), /restored/u);
});

test("failed recovery explains where to find data, and failed copies warn about newer work before deletion", async () => {
  const backup = { operationId: "a".repeat(32), failed: true, version: "2.50.17", bytes: null, ageMs: 0 };
  const page = updatePage([
    { pending: true, outcome: "recovery-required" },
    { pending: true, recovering: true, phase: "checking" },
    { pending: true, outcome: "recovery-required", recoveryFailed: true },
    { pending: false, stackState: "stopped", backups: [backup] },
  ]);
  await page.view("recover-upgrade");
  await page.click("stack-update-submit");
  await page.poll();
  assert.match(page.element("stack-update-status").textContent, /original data.*Docker.*n8n-backups/iu);
  assert.equal(page.element("stack-update-help").hidden, false);
  await page.view("upgrade-status");
  assert.equal(page.element("stack-update-title").textContent, "Saved copies");
  assert.match(page.element("stack-update-status").textContent, /stopped/u);
  assert.match(page.element("stack-backup-title").textContent, /may contain newer work/u);
  await page.click("stack-backup-delete");
  assert.match(page.element("stack-update-status").textContent, /may contain newer work/u);
});

function planHarness(publicLink) {
  const { element } = nodes();
  element("n8n-stack-public-access").checked = publicLink;
  element("ngrok-hostname").value = "work.example.ngrok.app";
  element("n8n-stack-port").value = "5679";
  element("n8n-stack-timezone").value = "Asia/Manila";
  element("n8n-stack-assistant-mode").value = "disabled";
  const calls = [];
  const plan = { ...stack, publicAccess: publicLink ? "ngrok" : "none",
    ngrokPublicUrl: publicLink ? "https://work.example.ngrok.app" : null };
  const state = { target: "local-n8n-stack", dockerAvailable: true, n8nContainers: [] };
  runInNewContext(`${source('element("target-form").addEventListener("submit"', '\nfor (const button of document.querySelectorAll("[data-stack-addon]"))')}`, {
    state, element, ...predicates, stackUsesNgrok: () => element("n8n-stack-public-access").checked,
    assistantAlreadyInstalled: () => false, isN8nDockerTarget: () => false,
    setBusy: () => true, clearError() {}, invalidatePlan() {}, renderPlan() {}, showStep() {}, setMessage() {},
    showError(error) { throw error; },
    api: async (_path, request) => { calls.push(request.body); return { planId: "plan-1", plan }; },
  });
  return { element, calls, state };
}

test("stack plan defaults private and opt-in sends only the ngrok hostname", async () => {
  for (const publicLink of [false, true]) {
    const ui = planHarness(publicLink);
    await ui.element("target-form").handlers.submit({ preventDefault() {} });
    const body = ui.calls[0];
    assert.equal(body.publicAccess, publicLink ? "ngrok" : "none");
    assert.equal(Object.hasOwn(body, "ngrokHostname"), publicLink);
    assert.equal(Object.hasOwn(body, "ngrokInspectorPort"), false);
  }
});

test("ngrok fields are hidden and inert unless public access is checked", () => {
  const { element } = nodes();
  const state = { target: "local-n8n-stack" };
  const update = runInNewContext(`${source('function stackUsesNgrok()', '\nfunction validateLocalN8nStackCredentials()')}; updateStackPublicAccess`, {
    element, state, isN8nStack: predicates.isN8nStack, invalidatePlan() {},
  });
  update();
  for (const id of ["ngrok-hostname-field", "ngrok-checklist"]) {
    assert.equal(element(id).hidden, true);
  }
  assert.equal(element("ngrok-hostname").disabled, true);
  assert.equal(element("ngrok-hostname").required, false);
  element("n8n-stack-public-access").checked = true;
  update();
  assert.equal(element("ngrok-hostname-field").hidden, false);
  assert.equal(element("ngrok-hostname").required, true);
  assert.match(element("boundary-detail").textContent, /Basic Auth/u);
});

test("stack review omits exposure confirmation for private mode", () => {
  for (const publicLink of [false, true]) {
    const { element } = nodes();
    element("n8n-stack-timezone").value = "Us/Eastern";
    const plan = { ...stack, publicAccess: publicLink ? "ngrok" : "none",
      timezone: "America/New_York",
      ngrokPublicUrl: publicLink ? "https://work.example.ngrok.app" : null };
    const state = { loopbackExposure: false };
    const render = runInNewContext(`${source('function renderPlan(plan)', '\nfunction prepareInstallPanel')}; renderPlan`, {
      state,
      element, document: { createElement: () => ({ textContent: "" }) }, ...predicates,
      isN8nDockerTarget: () => false,
      isGrokBuild: target => target === "xai-grok-build",
      selectedManagedStack: () => null,
      normalizeSiwcAccount() {}, accountUiState() {}, validateLocalModelPlan() {},
      assistantModeLabel: () => "Disabled", modelGigabytes: String,
      replaceListItems(target, items) { target.children = items; },
      appendPolicyNotice(target, heading, detail) { target.heading = heading; target.detail = detail; },
    });
    render(plan);
    assert.equal(element("review-endpoint").textContent, stack.localUrl);
    assert.equal(element("review-public-url-row").hidden, !publicLink);
    assert.equal(element("review-timezone-row").hidden, false);
    assert.equal(element("review-timezone").textContent, "America/New_York");
    assert.equal(element("install-confirm-copy").textContent.includes("public ngrok URL"), publicLink);
    if (!publicLink) assert.ok(element("review-will").children.includes("Private to this computer. No public URL."));
    assert.equal(element("review-loopback-warning").hidden, true);
    state.loopbackExposure = true;
    render(plan);
    assert.equal(element("review-loopback-warning").hidden, false);
    render({ target: "xai-grok-build", endpoint: "http://127.0.0.1:14502" });
    assert.equal(element("review-loopback-warning").hidden, false);
    assert.equal(element("review-timezone-row").hidden, true);
    state.loopbackExposure = null;
    render(plan);
    assert.equal(element("review-loopback-warning").hidden, false);
    assert.equal(element("review-loopback-warning-known").hidden, true);
    assert.equal(element("review-loopback-warning-unknown").hidden, false);
    assert.doesNotMatch(element("review-will").children.join(" "), /computer only|Private to this computer/u);
  }
});

test("managed ChatGPT review shows credential access and token boundaries before approval", () => {
  const { element } = nodes();
  const render = runInNewContext(`${source('function renderPlan(plan)', '\nfunction prepareInstallPanel')}; renderPlan`, {
    state: { loopbackExposure: true },
    element, document: { createElement: () => ({ textContent: "" }) }, ...predicates,
    isN8nDockerTarget: () => true,
    selectedManagedStack: () => ({ n8nContainerName: stack.n8nContainerName }),
    normalizeSiwcAccount: (account) => account, accountUiState: () => "plan-active",
    assistantModeLabel: () => "Disabled", modelGigabytes: String,
    replaceListItems(target, items) { target.children = items; },
    appendPolicyNotice(target, heading, detail) { target.heading = heading; target.detail = detail; },
  });
  render({ target: "n8n-openai-oauth", endpoint: "http://n8n-openai-oauth:10531/v1",
    n8nContainerName: stack.n8nContainerName, networkName: stack.networkName,
    account: { label: "Test account", registrationId: "fixture-registration-1", needsPlanWelcome: false } });
  const notice = element("review-policy");
  assert.match(notice.detail, /OpenAI tokens stay in the sidecar/u);
  assert.match(notice.detail, /Anyone allowed to use this credential can send requests/u);
  assert.match(notice.detail, /own approved workflows/u);
  assert.match(notice.detail, /Docker users and backups/u);
  assert.equal(element("review-loopback-warning").hidden, true);
});

test("Ready opens local n8n and offers matching add-ons only", () => {
  for (const { assistantMode, publicAccess } of [
    { assistantMode: "disabled", publicAccess: "none" },
    { assistantMode: "sandbox", publicAccess: "none" },
    { assistantMode: "disabled", publicAccess: "ngrok" },
  ]) {
    const { element } = nodes();
    const buttons = ["n8n-openai-oauth", "n8n-local-model", "n8n-supergrok-oauth", "n8n-ai-assistant"]
      .map((stackAddon) => ({ dataset: { stackAddon }, hidden: false }));
    const state = { chatTester: {}, n8nDiscoveryLoaded: true };
    const render = runInNewContext(`${source('function isSafeLocalN8nUrl(value)', '\nfunction normalizeStackDashboardSnapshot')}\n${source('function renderInstallResult(result)', '\nfunction setChatTesterStatus')}; renderInstallResult`, {
      element, state, document: { querySelectorAll: () => buttons }, ...predicates,
      assistantModeLabel: (value) => value, isSafeDockerDisplayName: (value) => /^[A-Za-z0-9_.-]+$/u.test(value),
      clearLocalModelPoll() {}, appendPolicyNotice() {}, renderN8nCredentialStatus() {},
    });
    render({ ...stack, assistantMode, publicAccess,
      ngrokPublicUrl: publicAccess === "ngrok" ? "https://work.example.ngrok.app" : null });
    assert.equal(element("n8n-stack-open-link").href, stack.localUrl);
    assert.equal(element("n8n-stack-open").hidden, false);
    assert.equal(element("n8n-stack-addons").hidden, false);
    assert.deepEqual(buttons.map(({ hidden }) => hidden), [false, false, false, assistantMode !== "disabled"]);
    assert.equal(element("result-n8n").textContent, stack.n8nContainerName);
    assert.equal(element("result-credential-value").children[0], element("result-credential"));
    assert.equal(element("result-network").textContent, stack.networkName);
    assert.equal(element("result-deployment-row").hidden, true);
    assert.equal(element("done-detail").textContent, publicAccess === "none"
      ? "This n8n runs only on this computer."
      : "Open n8n here. Check the public URL requires Basic Auth in a private window.");
    assert.equal(element("result-public-url-row").hidden, publicAccess === "none");
    assert.equal(state.n8nDiscoveryLoaded, false);
  }
});

test("Ready add-on buttons preselect exact stack pair, then fall back when discovery differs", async () => {
  for (const matches of [true, false]) {
    const { element } = nodes();
    const stages = [];
    const buttons = ["n8n-openai-oauth", "n8n-local-model", "n8n-supergrok-oauth", "n8n-ai-assistant"]
      .map((stackAddon) => ({ dataset: { stackAddon }, handlers: {}, addEventListener(name, handler) { this.handlers[name] = handler; } }));
    const state = { installedStack: stack, n8nContainers: [], operationBusy: false };
    runInNewContext(source('\nfor (const button of document.querySelectorAll("[data-stack-addon]"))', '\nfor (const input of document.querySelectorAll(\'input[name="target"]\'))'), {
      state, element, document: { querySelectorAll: () => buttons },
      clearError() {}, selectN8nManagementTarget(target) { state.target = target; },
      showStep(step) { stages.push(step); }, showSetupStage(stage) { stages.push(stage); },
      updateN8nChoiceVisibility(skip) { stages.push(skip === true ? "skipped" : "shown"); },
      async refreshSelectedN8nContext() {
        state.n8nDiscoveryLoaded = true;
        state.n8nContainers = [{ containerId: "container-1", containerName: matches ? stack.n8nContainerName : "other-n8n", managedStack: matches,
          networks: [{ dockerNetworkId: "network-1", networkName: matches ? stack.networkName : "other_network" }] }];
        element("n8n-container").value = "container-1";
        element("n8n-network").value = "network-1";
      },
      showError(error) { throw error; },
    });
    for (const button of buttons) {
      await button.handlers.click();
      assert.equal(state.target, button.dataset.stackAddon);
      assert.equal(state.stackAddonPrefill.n8nContainerName, stack.n8nContainerName);
      assert.equal(state.stackAddonPrefill.networkName, stack.networkName);
      assert.equal(stages.at(-1), matches ? "skipped" : "choose");
    }
  }
});

test("managed discovery preselects its recommended network and blocks duplicate Assistant", async () => {
  const { element } = nodes();
  const managed = { containerId: "id-1", containerName: stack.n8nContainerName, image: "n8n:latest",
    managedStack: true, recommendedNetwork: stack.networkName,
    networks: [{ dockerNetworkId: "net-1", networkName: stack.networkName }] };
  const state = { target: "n8n-local-model", n8nContainers: [], stackAddonPrefill: null,
    installedStack: { ...stack, assistantMode: "sandbox" }, dockerAvailable: true };
  const fixture = source('function setSelectOptions(select, options, emptyLabel, promptLabel)', '\nfunction selectN8nManagementTarget(target)');
  const api = runInNewContext(`${fixture}\n${source('async function enterSetupView(', '\nasync function enterDashboardView')}; ({
    refreshN8nDiscovery, updateReviewAvailability, renderSidecarNetworkOptions, enterSetupView, updateN8nChoiceVisibility
  })`, {
    state, element, document: {
      body: { dataset: {} },
      createElement: () => ({ value: "", textContent: "" }),
      querySelector: (selector) => selector === ".docker-status" ? element("docker-status") : element("target-input"),
    },
    api: async () => ({ containers: [managed] }), invalidatePlan() {},
    isN8nSidecar: predicates.isN8nSidecar, isN8nStack: predicates.isN8nStack,
    isN8nSuperGrok: predicates.isN8nSuperGrok,
    isN8nClaude: predicates.isN8nClaude,
    isN8nDockerTarget: () => true, isN8nAssistant: predicates.isN8nAssistant, isCodexChat: () => false,
    isN8nLocalModel: predicates.isN8nLocalModel, isSafeDockerDisplayName: () => true,
    LOCAL_MODEL_IDS: new Set(["qwen3:0.6b"]),
    clearDashboardStaleTimer() {}, renderTarget() { state.target = element("target-input").value; },
    showSetupStage() {}, showStep() {}, clearMessage() {}, async initializeLocalWizard() {}, focusVisibleSetupHeading() {},
    async refreshSelectedN8nContext() { await api.refreshN8nDiscovery(); },
  });
  for (const target of ["n8n-openai-oauth", "n8n-local-model", "n8n-supergrok-oauth", "n8n-ai-assistant"]) {
    element("target-input").value = target;
    element("n8n-container").value = "previous-choice";
    element("n8n-network").value = "previous-network";
    await api.enterSetupView(target);
    assert.equal(element("n8n-container").value, managed.containerId);
    assert.equal(element("n8n-network").value, managed.networks[0].dockerNetworkId);
    assert.equal(element("n8n-container-field").hidden, true);
    assert.equal(element("n8n-network-field").hidden, true);
    assert.equal(element("n8n-change-choice").hidden, false);
  }
  api.updateN8nChoiceVisibility();
  await api.refreshN8nDiscovery();
  assert.equal(element("n8n-container-field").hidden, false, "refresh must preserve the expanded manual choice");
  assert.equal("loading" in element("n8n-discovery-status").dataset, false, "the loading mark ends with the answer");
  state.target = "n8n-ai-assistant";
  api.renderSidecarNetworkOptions();
  assert.equal(element("review-button").disabled, true);
  assert.equal(element("n8n-discovery-status").textContent, "This n8n already has Assistant tools from its setup.");
  state.target = "n8n-local-model";
  element("local-model-id").value = "qwen3:0.6b";
  api.updateReviewAvailability();
  assert.equal(element("review-button").disabled, false);
});

test("the start intent opens only offered setups on a fresh empty dashboard and is not replayed", async () => {
  const html = await readFile(new URL("../src/ui/local.html", import.meta.url), "utf8");
  const targets = [...html.matchAll(/<input\b[^>]*name="target"[^>]*value="([^"]+)"[^>]*>/gu)].map(match => ({ value: match[1], disabled: / disabled\b/u.test(match[0]) }));
  assert.ok(targets.length > 0);
  const { element } = nodes();
  const document = { body: { dataset: { localView: "dashboard" } }, querySelectorAll: selector => selector === 'input[name="target"]' ? targets : [] };
  const state = { dashboardSnapshot: { services: [{ managed: false }] }, dashboardSnapshotStale: false };
  const opened = [];
  const stages = [];
  const browserWindow = { location: { pathname: "/local", search: "", hash: "" }, addEventListener() {},
    history: { state: { relmioWizardSession: "a".repeat(43), relmioWizardIntent: "choose" },
      replaceState(value) { this.state = value; } } };
  readWizardSession(browserWindow);
  const api = runInNewContext(`${source('const startIntent =', '\nconst element =')}\n${source('function initializeLocalDashboard()', '\nfunction parseRelmioStreamEvent')}; ({initializeLocalDashboard, openStartIntent});`, {
    state, element, document, window: browserWindow, takeWizardIntent, syncDashboardNavigation() {},
    async enterDashboardView() { document.body.dataset.localView = "dashboard"; },
    async enterSetupView(target, options = {}) { opened.push(target ?? null); stages.push(options.stage ?? null); document.body.dataset.localView = "setup"; },
    showError(error) { throw error; }, renderDashboardFailure(error) { throw error; },
  });
  api.initializeLocalDashboard();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(opened, [null], "choose opens without a default");
  assert.equal(takeWizardIntent(), null);
  assert.equal(browserWindow.history.state.relmioWizardIntent, undefined);
  element("dashboard-refresh").handlers.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(opened, [null], "refresh does not replay the start intent");
  readWizardSession(browserWindow);
  assert.equal(takeWizardIntent(), null, "reload does not replay the intent");

  for (const target of targets.filter(input => !input.disabled)) {
    document.body.dataset.localView = "dashboard";
    await api.openStartIntent(target.value);
    assert.equal(opened.at(-1), target.value);
    // A matched setup is only preselected: its notices stay on screen before its settings.
    assert.equal(stages.at(-1), "choose");
  }
  const count = opened.length;
  const blocked = targets[0]; blocked.disabled = true;
  for (const intent of [blocked.value, "not-offered", null]) {
    document.body.dataset.localView = "dashboard";
    await api.openStartIntent(intent);
  }
  blocked.disabled = false;
  for (const overrides of [
    { dashboardSnapshot: null }, { dashboardSnapshotStale: true },
    { dashboardSnapshot: { services: [{ managed: true }] } },
  ]) {
    Object.assign(state, { dashboardSnapshot: { services: [{ managed: false }] }, dashboardSnapshotStale: false }, overrides);
    for (const intent of ["choose", blocked.value]) await api.openStartIntent(intent);
  }
  state.dashboardSnapshot = { services: [] };
  document.body.dataset.localView = "setup";
  await api.openStartIntent("choose");
  assert.equal(opened.length, count, "installed, stale, missing, unavailable and already-open views do not auto-open");
});

test("Continue reveals the focused settings heading and hides the stack choice notice", () => {
  const { element } = nodes();
  const seen = [];
  Object.assign(element("choose-title"), { focus() { seen.push("focused"); }, getBoundingClientRect: () => ({ top: -300, bottom: -240 }), scrollIntoView() { seen.push("visible"); } });
  const show = runInNewContext(source("function showSetupStage(", '\nelement("choose-continue")') + "; showSetupStage", { element, state: { target: "local-n8n-stack", loopbackExposure: true }, window: { innerHeight: 844 } });
  show("choose", { focus: false });
  assert.equal(element("stack-choice-note").hidden, false);
  assert.match(element("stack-choice-note").textContent, /new n8n.*Other computers/u);
  show("configure");
  assert.deepEqual(seen, ["focused", "visible"]);
  assert.equal(element("stack-choice-note").hidden, true);
});

test("discovery restores radio focus unless focus moved or discovery failed", async () => {
  for (const outcome of ["done", "moved", "error"]) {
    const { element } = nodes();
    const document = { body: {} };
    const radio = { name: "target", checked: true, focus() { document.activeElement = this; } };
    radio.focus();
    const other = {};
    const refresh = runInNewContext(source("async function refreshSelectedN8nContext(", "function validateOAuthAttemptId") + "; refreshSelectedN8nContext", {
      state: {}, element, document, isN8nSidecar: () => false, startOperation() { document.activeElement = element("install-progress"); return true; },
      async refreshN8nDiscovery() { if (outcome === "moved") document.activeElement = other; if (outcome === "error") throw Error("failed"); },
      showError() { document.activeElement = other; }, stopOperation() {}, updateReviewAvailability() {},
    });
    await refresh();
    assert.equal(document.activeElement, outcome === "done" ? radio : other);
  }
});

test("local discovery explains rejected networks and stopped or custom images as text, never choices", async () => {
  const { element } = nodes();
  const state = { target: "n8n-local-model", n8nContainers: [], n8nCandidates: [], dockerAvailable: true };
  const rejectedNetworks = [
    ["bridge", "default-bridge"], ["host", "host"], ["none", "none"], ["private", "internal"],
    ["overlay", "not-local-bridge"], ["unknown", "unverified"],
  ].map(([name, reason]) => ({ name, reason }));
  const running = { containerId: "id-1", containerName: "n8n-running", n8nVersion: "2.50.17", image: "n8nio/n8n:latest",
    networks: [{ dockerNetworkId: "net-1", networkName: "shared" }],
    rejectedNetworks: [...rejectedNetworks, { name: "bad", reason: "made-up" }, { name: "<script>", reason: "host" }] };
  let response = { containers: [running] };
  const api = runInNewContext(`${source('function setSelectOptions(', '\nfunction selectN8nManagementTarget')}\n${source('function isSafeDockerDisplayName(', '\nfunction validateAssistantSearxngReview')}; ({refreshN8nDiscovery, renderSidecarNetworkOptions, validateN8nCandidates});`, {
    state, element, containerAdvice, ...predicates, isN8nDockerTarget: () => true, isCodexChat: () => false,
    LOCAL_MODEL_IDS: new Set(["qwen3:0.6b"]), document: { createElement: () => ({}) },
    api: async path => { assert.equal(path, "/api/local/n8n/discover"); return response; }, invalidatePlan() {},
  });
  await api.refreshN8nDiscovery();
  element("n8n-container").value = "id-1";
  api.renderSidecarNetworkOptions();
  assert.equal(state.n8nContainers[0].n8nVersion, "2.50.17");
  assert.equal(state.n8nContainers[0].rejectedNetworks.length, 6);
  const detail = element("n8n-discovery-detail");
  assert.equal(detail.hidden, false);
  for (const words of [/default bridge/u, /host network/u, /no network/u, /no internet/u, /not a local bridge/u, /could not check/u]) assert.match(detail.textContent, words);
  assert.doesNotMatch(detail.textContent, /made-up|<script>/u);

  const image = '<img src=x onerror="must-not-run">';
  response = { containers: [], candidates: [
    { name: "n8n-stopped", image: "n8nio/n8n:latest", reason: "stopped" },
    { name: "n8n-custom", image, reason: "derived-image" },
    { name: "<script>", image: "n8n", reason: "stopped" },
    { name: "invalid-reason", image: "n8n", reason: "running" },
    { name: "invalid-image", image: null, reason: "derived-image" },
  ] };
  element("n8n-container").value = "";
  await api.refreshN8nDiscovery();
  assert.equal(state.n8nCandidates.length, 2);
  assert.equal(detail.hidden, false);
  assert.match(detail.textContent, /n8n-stopped is stopped.*Start it/u);
  assert.ok(detail.textContent.includes(image), "image text is displayed literally, without parsing HTML");
  assert.match(detail.textContent, /official n8n image only/u);
  assert.equal(element("n8n-container").children.some(option => /n8n-stopped|n8n-custom/u.test(option.textContent)), false);
  assert.equal(api.validateN8nCandidates({ candidates: Array(5).fill(response.candidates[0]) }).length, 3);
  assert.equal(api.validateN8nCandidates({}).length, 0);
  for (const state of ["paused", "restarting", "removing", "dead"]) {
    response.candidates = [{ name: "n8n", image: "n8nio/n8n", reason: "stopped", state }];
    await api.refreshN8nDiscovery();
    assert.ok(detail.textContent.includes(state === "removing" ? "removed" : state));
    assert.doesNotMatch(detail.textContent, /Start it/u);
  }
  response = { containers: [ { ...running, rejectedNetworks: [] } ], candidates: response.candidates };
  await api.refreshN8nDiscovery();
  assert.equal(detail.hidden, true, "candidates do not replace an available running n8n");
  assert.equal(detail.textContent, "");
});

test("Docker install and refresh appear only when unavailable and refresh runs the status check again", async () => {
  const html = await readFile(new URL("../src/ui/local.html", import.meta.url), "utf8");
  const actions = html.match(/<p id="docker-status-actions"[^>]*>([\s\S]*?)<\/p>/u)?.[1];
  assert.ok(actions?.includes('href="https://docs.docker.com/get-started/get-docker/"'));
  assert.ok(actions.includes('rel="noopener noreferrer"'));
  assert.ok(actions.includes('id="docker-refresh"'));
  const { element } = nodes();
  element("docker-indicator").classList = { add() {}, remove() {} };
  const state = {};
  let result = { dockerAvailable: false };
  let calls = 0;
  const api = runInNewContext(`${source('async function refreshDockerStatus()', '\nconst suggestedTimeZone')}; ({refreshDockerStatus});`, {
    state, element, clearError() {}, syncClaudeAvailability() {}, updateStackChoice() {}, updateReviewAvailability() {},
    setMessage() {}, startOperation: () => true, stopOperation() {}, showError(error) { throw error; },
    showDetectedManagedLocalN8nStackRecovery() {}, showStoppedManagedLocalN8nStack() {},
    async api(path) { assert.equal(path, "/api/local/docker/status"); calls++; return result; },
  });
  await api.refreshDockerStatus();
  assert.equal(element("docker-status-actions").hidden, false);
  assert.equal(element("review-button").disabled, true);
  result = { dockerAvailable: true };
  element("docker-refresh").handlers.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  assert.equal(element("docker-status-actions").hidden, true);
  for (const next of [
    { dockerAvailable: false, previewMode: true }, { dockerAvailable: false, unsupportedPlatform: true },
    ...["healthy", "stopped", "partial", "unavailable"].map(localN8nStackState => ({ dockerAvailable: true, localN8nStackState })),
  ]) {
    result = next;
    await api.refreshDockerStatus();
    assert.equal(element("docker-status-actions").hidden, true);
  }
  result = { dockerAvailable: false, dockerContextUnsupported: true };
  await api.refreshDockerStatus();
  assert.equal(element("docker-status-actions").hidden, false);
});

test("credential import status never creates a second copy of the key", () => {
  const status = { hidden: true, textContent: "" };
  const render = runInNewContext(`${source('function renderN8nCredentialStatus(result)', '\nfunction renderInstallResult')}; renderN8nCredentialStatus`, {
    element(id) { assert.equal(id, "n8n-credential-status"); return status; },
  });
  for (const state of ["created", "updated", "failed"]) {
    render({ target: "n8n-openai-oauth", clientCredential: "one-time-test-key",
      n8nCredential: { state, name: '<img src=x onerror="oops">' } });
    assert.equal(status.hidden, false);
    assert.ok(!status.textContent.includes("one-time-test-key"));
    if (state !== "failed") assert.match(status.textContent, /Added to n8n as "<img/u);
    else assert.match(status.textContent, /Check n8n/u);
  }
  render({ target: "n8n-local-model" });
  assert.equal(status.hidden, true);
});

test("healthy stack row opens validated local URL, never an unhealthy endpoint", () => {
  const normalize = runInNewContext(`${source('function isSafeLocalN8nUrl(value)', '\nfunction normalizeStackDashboardSnapshot')}\n${source('function normalizeStackDashboardSnapshot(snapshot)', '\nfunction normalizeBridgeDashboardSnapshot')}; normalizeStackDashboardSnapshot`, {
    assertDashboardKeys() {}, DASHBOARD_ASSISTANT_MODES: new Set(["disabled", "sandbox", "sandbox-with-searxng"]),
    dashboardContractError: () => new Error("Invalid dashboard response"),
    normalizeDashboardEndpoint: (value) => value, normalizeDashboardPublicUrl: (value) => value,
    normalizeDashboardBooleans: (value) => value, isSafeDockerDisplayName: (value) => typeof value === "string",
  });
  const snapshot = normalize({ target: "local-n8n-stack", assistantMode: "disabled", publicAccess: "none",
    localUrl: stack.localUrl, ngrokPublicUrl: null, n8nContainerName: stack.n8nContainerName,
    networkName: stack.networkName, endpoints: { n8nLocal: "http://127.0.0.1:5679/", ngrokPublic: null },
    components: { n8n: true, ngrok: false, codeSandbox: false, searxng: false },
    canResume: false, canRemove: true });
  assert.equal(snapshot.localUrl, stack.localUrl);
  assert.equal(snapshot.endpoints.ngrokPublic, null);
  assert.throws(() => normalize({ ...snapshot, localUrl: "https://outside.example/" }), /Invalid dashboard response/u);
  const createElement = (tagName) => ({
    tagName, children: [], dataset: {}, append(...items) { this.children.push(...items); },
    addEventListener() {}, setAttribute() {},
    get childElementCount() { return this.children.length; },
  });
  const views = runInNewContext(`${source('function dashboardServiceStatus(service)', '\nfunction dashboardBoundary')}\n${source('function createDashboardOpenN8nLink(', '\nfunction renderDashboardSectionStatus')}; ({ row: renderDashboardServiceRow, compact: renderDashboardCompactService })`, {
    document: { createElement }, state: {}, dashboardStatusDot: () => createElement("span"),
    dashboardStateNode: () => createElement("span"),
    dashboardStateLabel: () => "Healthy", dashboardBoundary: () => "Loopback only",
    isSafeLocalN8nUrl: (value) => value === stack.localUrl,
    renderDashboardAction: () => null, renderDashboardServiceDetail() {},
  });
  const service = { kind: "n8n-stack", target: "local-n8n-stack", state: "healthy",
    label: "Local n8n stack", actions: [], snapshot };
  const healthy = views.row(service, { selected: false, stale: false });
  const open = healthy.children.at(-1);
  assert.equal(open.tagName, "a");
  assert.equal(open.href, stack.localUrl);
  assert.equal(open.target, "_blank");
  assert.equal(open.rel, "noopener noreferrer");
  assert.equal(views.row({ ...service, state: "stopped" }, { selected: false, stale: false }).children.length, 1);
  const compact = views.compact(service);
  const compactLink = compact.children[1].children.at(-1);
  assert.equal(compactLink.href, stack.localUrl);
  assert.equal(compactLink.target, "_blank");
  assert.equal(compactLink.rel, "noopener noreferrer");
  assert.equal(views.compact({ ...service, state: "stopped" }).children[1].children.length, 2);
});

test("stack removal review replaces the previous Ready eyebrow", () => {
  const { element } = nodes();
  element("done-provider-context").textContent = "Managed private model · n8n Chat Completions";
  const state = { installedTarget: "n8n-local-model" };
  const review = runInNewContext(`${source('function showDashboardRemovalReview(', '\nasync function runDashboardAction')}; showDashboardRemovalReview`, {
    state, element, document: { querySelector: () => null },
    resetDashboardActionReview() {}, dashboardToWizardTarget: (target) => target,
    showStep() {}, setMessage() {},
  });
  review({ target: "local-n8n-stack", kind: "n8n-stack", state: "healthy" });
  assert.equal(element("done-provider-context").textContent, "Local n8n · owned stack");
  assert.equal(element("n8n-stack-removal").hidden, false);
  assert.equal(element("n8n-stack-removal-disclosure").open, true);
});

test("the private stack snapshot the server sends passes the page's real endpoint checks", () => {
  const normalize = runInNewContext(`${source("function assertDashboardKeys(value, names)", "\nfunction normalizeDashboardVersion")}
${source("function hasExactKeys(value, expectedNames)", "\nfunction isSafeAssistantUrl")}
${source("function readDashboardLoopbackPort(value)", "\nfunction normalizeDashboardBooleans")}
${source("function isSafeLocalN8nUrl(value)", "\nfunction normalizeBridgeDashboardSnapshot")}; normalizeStackDashboardSnapshot`, {
    URL, DASHBOARD_ASSISTANT_MODES: new Set(["disabled", "sandbox", "sandbox-with-searxng"]),
    dashboardContractError: () => new Error("Invalid dashboard response"),
    normalizeDashboardBooleans: (value) => value, isSafeDockerDisplayName: (value) => typeof value === "string",
  });
  // Shape captured from GET /api/local/dashboard for a private stack with Code Sandbox on 2026-10-09,
  // without the ngrok inspector URL that servers stopped sending after 0.24.0.
  const project = `relmio-local-n8n-${"6b5e5640b6ce8f62f40ba4393904bb2c"}`;
  const fromServer = { target: "local-n8n-stack", publicAccess: "none", localUrl: "http://localhost:5679",
    ngrokPublicUrl: null, n8nContainerName: `${project}-n8n-1`, networkName: `${project}_edge`, assistantMode: "sandbox",
    endpoints: { n8nLocal: "http://localhost:5679", ngrokPublic: null },
    components: { n8n: true, ngrok: false, codeSandbox: true, searxng: false }, canResume: false, canRemove: true };
  const snapshot = normalize(fromServer);
  assert.equal(snapshot.endpoints.n8nLocal, "http://localhost:5679");
  assert.equal(snapshot.localUrl, "http://localhost:5679");
  const older = normalize({ ...fromServer, n8nUpdateAvailable: true });
  const describe = runInNewContext(`${source("function dashboardServiceDescription(service)", "\nfunction dashboardStateNode")}; dashboardServiceDescription`);
  for (const state of ["healthy", "stopped", "partial"]) {
    const service = { kind: "n8n-stack", state, snapshot };
    const warning = describe({ ...service, snapshot: older });
    assert.ok(warning.startsWith(describe(service)));
    assert.notEqual(warning, describe(service));
  }
  assert.throws(() => normalize({ ...fromServer, n8nUpdateAvailable: "yes" }), /Invalid dashboard response/u);
  // A localhost endpoint that does not match the validated localUrl is still refused.
  assert.throws(() => normalize({ ...fromServer, endpoints: { ...fromServer.endpoints, n8nLocal: "http://localhost:6000" } }),
    /Invalid dashboard response/u);
  // The retired inspector URL is refused, so an old snapshot cannot bring it back.
  const publicStack = { ...fromServer, publicAccess: "ngrok", ngrokPublicUrl: "https://work.example.ngrok.app",
    endpoints: { ...fromServer.endpoints, ngrokPublic: "https://work.example.ngrok.app" },
    components: { ...fromServer.components, ngrok: true } };
  assert.equal(normalize(publicStack).endpoints.ngrokPublic, "https://work.example.ngrok.app");
  assert.throws(() => normalize({ ...publicStack, endpoints: { ...publicStack.endpoints, ngrokInspector: "http://127.0.0.1:4041/" } }),
    /Invalid dashboard response/u);
  // Older servers send a 127.0.0.1 endpoint and no localUrl.
  const legacy = { ...fromServer, endpoints: { ...fromServer.endpoints, n8nLocal: "http://127.0.0.1:5679/" } };
  delete legacy.localUrl;
  assert.equal(normalize(legacy).localUrl, "http://localhost:5679");
});

test("the Claude card, radio and stack add-on are unavailable only when the server reports Windows", () => {
  const { element } = nodes();
  const radio = { disabled: false, checked: true }; const addon = { disabled: false };
  const sync = runInNewContext(`${source("function syncClaudeAvailability(", "\nfunction readClaudeModels")}; syncClaudeAvailability`, {
    element, state: {}, renderTarget() {}, showSetupStage() {}, showError(error) { assert.match(error.message, /Windows/u); }, document: {
      querySelector(selector) { assert.equal(selector, 'input[name="target"][value="n8n-claude-oauth"]'); return radio; },
      querySelectorAll(selector) { assert.equal(selector, '[data-stack-addon="n8n-claude-oauth"]'); return [addon]; },
    },
  });
  sync(true);
  assert.equal(radio.checked, false);
  assert.equal(element("claude-card-description").hidden, true);
  assert.deepEqual([radio.disabled, addon.disabled, element("claude-platform-note").hidden], [true, true, false]);
  sync(false);
  assert.deepEqual([radio.disabled, addon.disabled, element("claude-platform-note").hidden], [false, false, true]);
  // An unavailable card cannot be reached through a stack add-on or dashboard link either.
  const select = runInNewContext(`${source("function selectN8nManagementTarget(target)", "\nfunction hasExactKeys(")}; selectN8nManagementTarget`, {
    document: { querySelector: () => ({ disabled: true, checked: false }) }, renderTarget() { assert.fail("an unavailable target must not render"); },
  });
  assert.throws(() => select("n8n-claude-oauth"), /unavailable/u);
});
