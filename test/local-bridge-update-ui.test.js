import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { siwcAccount, siwcInstallResult } from "./helpers/siwc-wizard.js";
import { accountUiState, normalizeSiwcAccount, siwcErrorFromResponse, siwcErrorText } from "../src/ui/siwc-controls.js";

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
