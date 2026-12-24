import { accountUiState, confirmAction, createSiwcControls, createSiwcRecovery, normalizeSiwcAccount, prepareSiwcBrowser, refreshSignIn, siwcErrorFromResponse, siwcErrorText, waitForSignIn } from "./siwc-controls.js";
import { bindWizardNavigation, flashCopied, lostSession, readWizardSession, relmioEnded, takeWizardIntent, whenVisible } from "./session.js";
import { clearFieldError, setFieldError } from "./ssh-form.js";
import {
  INITIAL_CHAT_TESTER_FEEDBACK,
  nextChatTesterFeedback,
} from "./chat-tester-feedback.js";
import { initWizardTopbar } from "./topbar.js";
import { createDeviceCodeControls } from "./device-code.js";
import { formatLocalDateTime } from "./time.js";
import { isModelRuntimeForAction, copyModelRuntimeNotice } from "../local-model/runtime.js";
import { renderConnectRecipe } from "./n8n-recipe.js";
import { containerAdvice } from "../domain/connect-codes.js";

const CLAUDE_REVIEW_KEYS = ["officialBinaryReviewed", "effectivePolicyReviewed", "nativeAuthAndBillingReviewed", "policyChangesControlled"];
// Docker reports "starting" for about a minute after every install, renewal or Docker restart, so it
// reads as a calm state. A status read can find "absent" or "unavailable" instead of a runtime;
// "unconfirmed" follows the last check when the runtime has not settled.
const CLAUDE_RUNTIME_TEXT = Object.freeze({
  running: "Running",
  starting: "Starting, about a minute",
  restarting: "Keeps stopping",
  unhealthy: "Not answering",
  stopped: "Stopped",
  absent: "Not found",
  unavailable: "Could not be checked",
  unconfirmed: "Not confirmed. Check again on Home.",
});
const claudeKeepsStopping = (runtime) => runtime === "restarting" || runtime === "unhealthy";
const CLAUDE_POLICY = "Experimental. Not affiliated with or endorsed by Anthropic. Uses the official Claude Code that you sign in to yourself; Relmio never sees your Claude login. Personal use only; Anthropic's terms apply and this may stop working. Since November 12, 2026, Anthropic's Usage Policy has prohibited providing access to Claude through unauthorized means, including services that route requests through consumer subscriptions.";

const BRIDGE_REMOVAL_BLOCKED =
  "This connection keeps an offline legacy credential volume and migration archive. Relmio cannot remove it yet; nothing was deleted.";

const token = readWizardSession();
// The start page can ask for the chooser, or for one of its setups. It counts once, on the first check that finds Docker.
let startIntent = takeWizardIntent();

const element = (id) => document.getElementById(id);

const state = {
  view: "dashboard-overview",
  // The setup views a person came through. Back returns to the last one.
  trail: [],
  target: null,
  preview: false,
  dockerAvailable: false,
  dockerTimer: null,
  dockerResume: null,
  loopbackExposure: false,
  localN8nStackState: null,
  claudeUnsupported: false,
  accountReady: false,
  // A sign-in that just finished moves on by itself, also after its plan notice was read.
  signedInNow: false,
  signIn: null,
  oauthRetryBlocked: false,
  planId: null,
  plan: null,
  installedStack: null,
  stackAddonPrefill: null,
  installedTarget: null,
  // What this page installed since the last check of Home, so it is not offered again.
  installedNow: new Set(),
  managed: null,
  operationBusy: false,
  operationButton: null,
  operationObserver: null,
  operationStartedAt: 0,
  operationTimer: null,
  lockedControls: new Map(),
  n8nContainers: [],
  n8nCandidates: [],
  n8nState: null,
  installedOwner: null,
  catalogLabels: new Map(),
  modelsLocked: false,
  modelCredential: null,
  localModelPollTimer: null,
  localModelGeneration: 0,
  dashboardSnapshot: null,
  dashboardSnapshotStale: true,
  dashboardBusy: false,
  dashboardGeneration: 0,
  dashboardStaleTimer: null,
  dashboardFocusIdentity: null,
  usage: null,
  dashboardNotice: "",
  stackUpdate: null,
  installedImages: null,
  imagesGeneration: 0,
  imagesTimer: null,
  claudeStatusTimer: null,
  claudeStatusGeneration: 0,
  claudeStatusChecks: 0,
  chatTester: {
    activeController: null,
    conversationId: null,
    encryptedCredential: null,
    endpointBaseUrl: null,
    expiresAt: null,
    generation: 0,
    models: [],
    keyId: null,
    feedback: { ...INITIAL_CHAT_TESTER_FEEDBACK },
  },
};

const DASHBOARD_STATES = Object.freeze([
  "checking", "healthy", "stopped", "staged", "partial", "legacy", "unavailable", "stale", "absent",
]);
const DASHBOARD_ACTIONS = Object.freeze([
  "setup", "resume", "remove", "sign-out-chatgpt", "disable-chatgpt-plan", "inspect-stopped-chatgpt",
  "refresh-chatgpt", "update-chatgpt",
  "sign-in-grok-build", "sign-out-grok-build", "remove-owned-supergrok",
  "rotate-local-capability", "retry-model",
  "upgrade", "upgrade-status", "recover-upgrade",
  "manage-claude",
]);
const DASHBOARD_SERVICE_DEFINITIONS = Object.freeze([
  Object.freeze({ target: "codex-chatgpt", label: "Codex (ChatGPT plan)", kind: "endpoint" }),
  Object.freeze({ target: "codex-chat", label: "Codex Chat adapter", kind: "endpoint" }),
  Object.freeze({ target: "xai-grok-build", label: "SuperGrok", kind: "endpoint" }),
  Object.freeze({ target: "local-n8n-stack", label: "Local n8n stack", kind: "n8n-stack" }),
  Object.freeze({ target: "n8n-openai-oauth", label: "ChatGPT plan sidecar", kind: "n8n-oauth-bridge" }),
  Object.freeze({ target: "local-n8n-assistant", label: "AI Assistant tools", kind: "n8n-assistant" }),
  Object.freeze({ target: "n8n-supergrok-oauth", label: "SuperGrok for n8n", kind: "n8n-supergrok" }),
  Object.freeze({ target: "n8n-claude-oauth", label: "Claude for n8n", kind: "n8n-claude" }),
  Object.freeze({ target: "n8n-local-model", label: "Local model for n8n", kind: "n8n-local-model" }),
]);
const DASHBOARD_PROVIDER_DEFINITIONS = Object.freeze([
  Object.freeze({ target: "codex-chatgpt", label: "ChatGPT", authentication: "provider-oauth", readiness: "runtime-owned" }),
  Object.freeze({ target: "codex-chat", label: "ChatGPT", authentication: "provider-oauth", readiness: "runtime-owned" }),
  Object.freeze({ target: "xai-grok-build", label: "SuperGrok", authentication: "provider-oauth", readiness: "runtime-owned" }),
  Object.freeze({ target: "n8n-supergrok-oauth", label: "SuperGrok (n8n)", authentication: "provider-oauth", readiness: "runtime-owned" }),
  Object.freeze({ target: "n8n-claude-oauth", label: "Claude (n8n)", authentication: "provider-oauth", readiness: "runtime-owned" }),
]);
const DASHBOARD_SERVICE_STATES = new Set(
  DASHBOARD_STATES.filter((value) => !["checking", "stale"].includes(value)),
);
const DASHBOARD_ACTION_SET = new Set(DASHBOARD_ACTIONS);
const DASHBOARD_ASSISTANT_MODES = new Set([
  "disabled",
  "sandbox",
  "sandbox-with-searxng",
]);
const DASHBOARD_STALE_AFTER_MS = 5 * 60 * 1_000;

// "Nothing changes until you approve." is not true from an approval until that change has ended. Most end
// with their answer; a model download and an n8n update go on after it.
const runningChanges = new Set();
function markChange(change, running) {
  if (running) runningChanges.add(change);
  else runningChanges.delete(change);
  element("approval-note").hidden = runningChanges.size > 0;
}

async function duringChange(change) {
  markChange(change, true);
  try { return await change(); }
  finally { markChange(change, false); }
}

// Every change that the person approved is sent as confirmed, and nothing else is.
function api(path, options = {}) {
  return options.body?.confirmed === true ? duringChange(() => send(path, options)) : send(path, options);
}

async function send(path, { method = "GET", body }) {
  if (!token) throw lostSession();

  let response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Setup-Token": token,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw relmioEnded();
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The local wizard returned an unreadable response.");
  }

  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("The local wizard returned an unexpected response.");
  }
  if (!response.ok) {
    const error = siwcErrorFromResponse(result, response.status);
    error.retryablePlan = result.retryablePlan === true;
    error.retryableNgrokSetup = result.retryableNgrokSetup === true;
    error.managedPartialStack = result.managedPartialStack === true;
    error.oauthRetryBlocked = result.retryBlocked === true;
    throw error;
  }
  return result;
}

const messageBox = element("global-message");
const errorBox = element("global-error");
const errorText = element("global-error-text");

bindWizardNavigation(element("docker-back"), "/", token);
bindWizardNavigation(element("back-to-vps"), "/", token);
bindWizardNavigation(element("local-route-vps-openai"), "/", token);
bindWizardNavigation(element("local-route-vps-supergrok"), "/supergrok-vps", token);
bindWizardNavigation(element("local-route-vps-model"), "/local-model-vps", token);
bindWizardNavigation(element("dashboard-hosting-link"), "/hosting", token);
initWizardTopbar({
  session: token,
  isBusy: () => state.operationBusy,
  loadProjectMeta: () => api("/api/local/project-meta"),
});
for (const text of document.querySelectorAll("[data-claude-policy]")) text.textContent = CLAUDE_POLICY;

// One view fills the panel. A view with data-step is part of a setup and shows the setup track; the
// others show the page's own navigation.
function showView(id, { focus = true } = {}) {
  const view = element(id);
  // Leaving the last step forgets its one-time key, wherever the person goes next.
  if (state.view === "done-view" && id !== state.view) clearDone();
  for (const panel of document.querySelectorAll(".local-view")) panel.hidden = panel !== view;
  state.view = id;
  const step = Number(view.dataset.step ?? 0);
  document.body.dataset.localView = step ? "setup" : "dashboard";
  document.body.dataset.currentStep = String(step);
  element("local-dashboard-nav").hidden = step > 0 || id === "docker-view";
  element("setup-progress").hidden = step === 0;
  element("setup-back-to-dashboard").hidden = step === 0 || step === 4 || id === "choose-view";
  const home = HOME_VIEWS.includes(id) ? id : "dashboard-overview";
  for (const link of document.querySelectorAll("#local-dashboard-nav a")) {
    if (link.getAttribute("href") === `#${home}`) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
  if (step) renderTrack(step);
  window.scrollTo({ top: 0, behavior: "instant" });
  if (focus) focusHeading(view);
}

// Setups that need no ChatGPT account have no Sign in step.
function renderTrack(step) {
  element("setup-sign-in-step").hidden = Boolean(state.target) && !usesChatgpt(state.target);
  const markers = [...document.querySelectorAll("[data-step-marker]")].filter((marker) => !marker.hidden);
  for (const marker of markers) {
    const number = Number(marker.dataset.stepMarker);
    if (number < step) marker.dataset.state = "done";
    else delete marker.dataset.state;
    if (number === step) marker.setAttribute("aria-current", "step");
    else marker.removeAttribute("aria-current");
  }
  const position = markers.findIndex((marker) => Number(marker.dataset.stepMarker) === step);
  element("setup-step-caption").textContent = `Step ${position + 1} of ${markers.length}`;
}

function focusHeading(view) {
  const heading = view.querySelector("h2");
  heading.focus({ preventScroll: true });
  const bounds = heading.getBoundingClientRect();
  if (bounds.top < 56 || bounds.bottom > window.innerHeight) heading.scrollIntoView({ block: "start", behavior: "instant" });
}

// The next view of a setup. Coming back to an earlier one forgets what followed it. A view that only
// reported a problem, and a finished setup, are not worth returning to.
function openStep(id) {
  const known = state.trail.indexOf(id);
  const { step } = element(state.view).dataset;
  if (known >= 0) state.trail.length = known;
  else if (state.view !== id && step && step !== "4" && (state.view !== "n8n-view" || state.n8nContainers.length > 1)) {
    state.trail.push(state.view);
  }
  showView(id);
}

for (const button of document.querySelectorAll("[data-back]")) {
  button.addEventListener("click", () => {
    if (state.operationBusy) return;
    clearError();
    if (state.view === "secrets-view") clearStackSecrets();
    let view;
    // A changed setting ends the plan, so its summary cannot come back.
    do view = state.trail.pop(); while (view === "install-panel" && !state.plan);
    if (view && view !== "choose-view") showView(view);
    else if (view || !state.dashboardSnapshot?.services.some(isInstalled)) openChooser();
    else void enterDashboardView();
  });
}

function setMessage(text) {
  messageBox.textContent = text;
}

// Rejected fields point at the visible error through aria-describedby and
// lose that link, and aria-invalid, whenever the error is cleared or replaced.
const LOCAL_PORT_REJECTION =
  /^(?:Port is invalid\.|Local endpoint port must|The selected local endpoint port)/u;

// True when a failure names a setting the person has to change.
function namesRejectedField(error) {
  return typeof error?.param === "string" || LOCAL_PORT_REJECTION.test(error?.message ?? "");
}

function clearFieldErrors() {
  for (const field of document.querySelectorAll('[aria-describedby~="global-error-text"]')) {
    clearFieldError(field, "global-error-text");
  }
}

function clearError() {
  errorText.textContent = "";
  element("local-image-build-troubleshooting").hidden = true;
  element("global-error-recovery").hidden = true;
  errorBox.hidden = true;
  clearFieldErrors();
  globalThis.relmioGuide?.clearError?.();
}

function showError(error, invalidFields = []) {
  const localImageBuildFailed = error?.message === "Local image build failed.";
  errorText.textContent = localImageBuildFailed
    ? "Relmio could not build its image. Check that Docker is running, has enough disk space, and can download."
    : error?.recovery && error.recovery !== "none" ? siwcErrorText(error)
      : error?.message ?? "Something went wrong.";
  element("global-error-recovery").hidden = error?.recovery !== "manage-usage";
  element("local-image-build-troubleshooting").hidden = !localImageBuildFailed;
  clearFieldErrors();
  const rejected = LOCAL_PORT_REJECTION.test(errorText.textContent)
    ? [element("local-port")]
    : invalidFields;
  for (const field of rejected) setFieldError(field, "global-error-text");
  errorBox.hidden = false;
  errorBox.focus();
  globalThis.relmioGuide?.error?.(error);
}

const OPERATION_INTERACTIVE_SELECTOR = "button, input, select, textarea, summary, a[href]";
const OPERATION_ALLOWED_SELECTOR =
  '[data-operation-allow="auth"], [data-operation-allow="copy"], [data-operation-allow="stop"]';
const OPERATION_BLOCKED_EVENTS = [
  "click",
  "pointerdown",
  "keydown",
  "beforeinput",
  "input",
  "change",
  "submit",
];

function isOperationAllowedControl(control) {
  return Boolean(control?.closest?.(".rm-guide-layer button, .rm-guide-layer select, .rm-guide-layer summary, [data-guide-help]") ||
    control?.closest?.(OPERATION_ALLOWED_SELECTOR));
}

// Turns a control off and remembers what it was. Links and disclosures have no disabled state, so they
// leave the tab order instead. An unchanged control is left alone: the observer below watches writes.
function lockOperationControl(control) {
  if (isOperationAllowedControl(control)) return;
  const native = typeof control.disabled === "boolean";
  if (!state.lockedControls.has(control)) {
    state.lockedControls.set(control, {
      disabled: native ? control.disabled : null,
      ariaDisabled: control.getAttribute("aria-disabled"),
      tabIndex: control.getAttribute("tabindex"),
    });
  }
  if (native && !control.disabled) control.disabled = true;
  if (control.getAttribute("aria-disabled") !== "true") control.setAttribute("aria-disabled", "true");
  if (!native && control.getAttribute("tabindex") !== "-1") control.setAttribute("tabindex", "-1");
}

function lockAddedOperationControls(node) {
  if (node.nodeType !== 1) return;
  if (node.matches(OPERATION_INTERACTIVE_SELECTOR)) lockOperationControl(node);
  for (const control of node.querySelectorAll(OPERATION_INTERACTIVE_SELECTOR)) lockOperationControl(control);
}

function unlockOperationControls() {
  for (const [control, before] of state.lockedControls) {
    if (before.disabled !== null) control.disabled = before.disabled;
    for (const [name, value] of [["aria-disabled", before.ariaDisabled], ["tabindex", before.tabIndex]]) {
      if (value === null) control.removeAttribute(name);
      else control.setAttribute(name, value);
    }
  }
  state.lockedControls.clear();
}

function blockOperationInteraction(event) {
  if (
    !state.operationBusy ||
    (event.type === "keydown" && event.key === "Tab") ||
    (event.type === "keydown" && event.key === "Escape" && event.target?.closest?.(".rm-guide-layer")) ||
    isOperationAllowedControl(event.target)
  ) {
    return;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
}
for (const eventName of OPERATION_BLOCKED_EVENTS) {
  document.addEventListener(eventName, blockOperationInteraction, true);
}

function updateOperationProgress() {
  const seconds = Math.max(0, Math.floor((Date.now() - state.operationStartedAt) / 1_000));
  const elapsed = element("operation-elapsed");
  elapsed.textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  elapsed.dateTime = `PT${seconds}S`;
}

// Locks the page while an action runs. A short one only makes its button busy; `working` shows the
// working view in place of the current one, for actions a person has to wait for.
function startOperation(button, label, { markMainBusy = true, working = null } = {}) {
  if (state.operationBusy) return false;
  state.operationBusy = true;
  state.operationStartedAt = Date.now();
  state.operationButton = null;
  if (button) {
    // The button's own label, with its icon, comes back afterwards.
    state.operationButton = { button, content: [...button.childNodes] };
    button.setAttribute("aria-busy", "true");
    if (label) button.replaceChildren(label);
  }
  for (const control of document.querySelectorAll(OPERATION_INTERACTIVE_SELECTOR)) lockOperationControl(control);
  document.body.dataset.operationBusy = "true";
  if (markMainBusy) element("main-content").setAttribute("aria-busy", "true");
  if (working) showWorking(working);
  state.operationObserver = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") lockAddedOperationControls(record.target);
      for (const node of record.addedNodes) lockAddedOperationControls(node);
    }
  });
  state.operationObserver.observe(document.body, {
    attributeFilter: ["disabled", "href"],
    attributes: true,
    childList: true,
    subtree: true,
  });
  return true;
}

// The working view covers the current one, so an action can choose the view that comes next.
function showWorking({ icon, title, text }) {
  element("operation-icon").className = `rm-icon rm-icon--${icon}`;
  element("operation-title").textContent = title;
  element("operation-text").textContent = text;
  element("operation-bar").setAttribute("aria-valuetext", title);
  if (state.operationTimer !== null) return;
  element("operation-progress").hidden = false;
  document.body.dataset.working = "true";
  updateOperationProgress();
  state.operationTimer = window.setInterval(updateOperationProgress, 1_000);
  element("operation-title").focus({ preventScroll: true });
}

function stopOperation() {
  if (!state.operationBusy) return;
  const worked = state.operationTimer !== null;
  const active = document.activeElement;
  const lostFocus = worked && (!active || active === document.body || element("operation-progress").contains(active));
  window.clearInterval(state.operationTimer);
  state.operationTimer = null;
  state.operationObserver.disconnect();
  state.operationObserver = null;
  state.operationBusy = false;
  unlockOperationControls();
  document.body.dataset.operationBusy = "false";
  document.body.dataset.working = "false";
  element("main-content").setAttribute("aria-busy", "false");
  element("operation-progress").hidden = true;

  const pressed = state.operationButton;
  state.operationButton = null;
  if (pressed) {
    pressed.button.setAttribute("aria-busy", "false");
    pressed.button.replaceChildren(...pressed.content);
  }
  // Every control is back to what it was before the action. These follow the page's own state instead.
  syncControls();
  if (!lostFocus) return;
  if (pressed && !pressed.button.disabled && pressed.button.getClientRects().length) pressed.button.focus({ preventScroll: true });
  else focusHeading(element(state.view));
}

function setBusy(button, busy, busyText) {
  return busy ? startOperation(button, busyText) : stopOperation();
}

const siwc = createSiwcControls({
  root: element("local-siwc"),
  api,
  onChange() {
    invalidatePlan();
    state.catalogLabels.clear();
    syncAccount();
    window.setTimeout(continueAfterSignIn);
  },
  onLogin(intent) { void signInToChatgpt(intent); },
  onError: showError,
});

// The card asks for a sign-in until one account may use its plan, then asks whether to use that one.
function syncAccount() {
  const account = siwc.selected();
  state.accountReady = accountUiState(account) === "plan-active" && account.needsPlanWelcome !== true && !siwc.isUsageLimited();
  element("local-siwc-title").textContent = state.accountReady ? "Use this ChatGPT account?" : "Sign in with ChatGPT";
  element("sign-in-continue").hidden = !state.accountReady;
  // Only a repair helps an account whose earlier setup did not finish, so it leads then.
  const repairs = accountUiState(account) === "handoff-pending";
  element("open-repair").classList.toggle("rm-button--primary", repairs);
  document.querySelector(`#local-siwc [data-siwc="${repairs ? "lead" : "more-actions"}"]`).append(element("open-repair"));
}

// A sign-in that just finished goes on by itself. With a new plan notice, that is once it was read.
function continueAfterSignIn() {
  if (!state.signedInNow || !state.accountReady || state.view !== "sign-in-view" || state.operationBusy) return;
  state.signedInNow = false;
  void reviewPlan();
}

function validateOAuthAttemptId(value) {
  if (typeof value !== "string" || !/^[0-9a-f-]{8,128}$/iu.test(value)) {
    throw new Error("The wizard returned an unexpected sign-in attempt.");
  }
  return value;
}

const OAUTH_RETRY_BLOCKED = "ChatGPT sign-in could not be stopped safely. Close the sign-in helper, then restart Relmio.";

async function signInToChatgpt(intent) {
  if (state.oauthRetryBlocked) {
    showError(new Error(OAUTH_RETRY_BLOCKED));
    return;
  }
  if (!startOperation(null, null, { working: { icon: "message", title: "Waiting for ChatGPT", text: "Finish signing in on the ChatGPT tab, then come back." } })) return;
  // The tab opens during the press, before any request.
  const browser = prepareSiwcBrowser(globalThis.window);
  const attempt = { id: null, stopped: false };
  state.signIn = attempt;
  state.signedInNow = false;
  clearError();
  try {
    const existing = await api("/api/oauth/status");
    if (existing.retryBlocked === true) throw Object.assign(siwcErrorFromResponse(existing, existing.upstreamStatus ?? 409), { oauthRetryBlocked: true });
    if (existing.status === "pending") {
      browser.closeUnused();
      attempt.id = validateOAuthAttemptId(existing.attemptId);
      element("operation-text").textContent = "A sign-in is already open. Finish it on that ChatGPT page, or press Stop.";
    } else {
      const result = await api("/api/oauth/login", { method: "POST", body: { ...intent, launchMode: browser.launchMode } });
      attempt.id = validateOAuthAttemptId(result.attemptId);
      try { browser.launch(result); }
      catch (error) {
        await api("/api/oauth/cancel", { method: "POST", body: { attemptId: attempt.id } });
        throw error;
      }
    }
    element("n8n-oauth-link").hidden = false;
    element("n8n-oauth-link").disabled = false;
    await waitForSignIn(api, attempt.id);
    await siwc.authorized(intent);
    state.signedInNow = true;
  } catch (error) {
    if (error.oauthRetryBlocked === true) state.oauthRetryBlocked = true;
    await siwc.load({ welcome: false }).catch(() => {});
    if (attempt.stopped && !state.oauthRetryBlocked) setMessage("ChatGPT sign-in stopped.");
    else showError(error);
  } finally {
    browser.closeUnused();
    state.signIn = null;
    element("n8n-oauth-link").hidden = true;
    syncAccount();
    stopOperation();
    continueAfterSignIn();
  }
}

element("n8n-oauth-link").addEventListener("click", async (event) => {
  const attempt = state.signIn;
  const button = event.currentTarget;
  if (!attempt?.id || attempt.stopped) return;
  attempt.stopped = true;
  button.disabled = true;
  try {
    // The wait above sees the cancelled attempt and ends.
    await api("/api/oauth/cancel", { method: "POST", body: { attemptId: attempt.id } });
  } catch (error) {
    attempt.stopped = false;
    button.disabled = false;
    showError(error);
  }
});

const siwcRecovery = createSiwcRecovery({
  root: element("local-siwc-recovery"), api,
  getTarget({ target, action }) {
    if (target !== "n8n-openai-oauth" || action !== "resume") return {};
    const n8nContainerId = element("n8n-container").value;
    const dockerNetworkId = element("n8n-network").value;
    return n8nContainerId && dockerNetworkId ? { n8nContainerId, dockerNetworkId } : {};
  },
  onReview(result) {
    state.target = result.plan.target;
    state.trail = [];
    acceptPlan(result);
    showView("install-panel");
  },
  async onResult() { await siwc.load({ welcome: false }); },
  onError: showError,
});

// An unfinished transfer or a staged installation. Its own review comes before any write.
async function openRepair({ target, registrationId } = {}) {
  clearError();
  element("repair-warning").hidden = true;
  showView("repair-view");
  try {
    // A paused n8n setup goes on beside the same n8n.
    if (target === "n8n-openai-oauth") await runSetup(discoverN8n);
    // Opening the section loads its list; the wanted account is picked after that.
    element("local-siwc-recovery").querySelector("details").open = true;
    await new Promise((resolve) => window.setTimeout(resolve));
    await siwcRecovery.load({ target, registrationId });
  } catch (error) {
    showError(error);
  }
}
element("open-repair").addEventListener("click", () => {
  void openRepair({ target: state.target, registrationId: siwc.selected()?.registrationId });
});

function dashboardContractError() {
  return new Error("The local wizard returned an unexpected dashboard response.");
}

function assertDashboardKeys(value, names) {
  if (!hasExactKeys(value, names)) throw dashboardContractError();
}

function normalizeDashboardVersion(value) {
  if (value === null) return null;
  if (typeof value !== "string" || !/^[A-Za-z0-9.+-]{1,64}$/u.test(value)) {
    throw dashboardContractError();
  }
  return value;
}

function readDashboardLoopbackPort(value) {
  const match = /^(?:http|ws):\/\/127\.0\.0\.1:(\d{1,5})(?:\/|$)/u.exec(value);
  const port = Number(match?.[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw dashboardContractError();
  }
  return port;
}

function normalizeDashboardEndpoint(value, target) {
  if (typeof value !== "string" || value.length > 256) {
    throw dashboardContractError();
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw dashboardContractError();
  }
  const expectedProtocol = target === "codex-chatgpt" ? "ws:" : "http:";
  const expectedPath = "/";
  const port = readDashboardLoopbackPort(value);
  if (
    parsed.protocol !== expectedProtocol ||
    parsed.hostname !== "127.0.0.1" ||
    parsed.pathname !== expectedPath ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535
  ) {
    throw dashboardContractError();
  }
  return value;
}

function normalizeDashboardPublicUrl(value) {
  if (typeof value !== "string" || value.length > 256) {
    throw dashboardContractError();
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw dashboardContractError();
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.port !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/u.test(parsed.hostname)
  ) {
    throw dashboardContractError();
  }
  return value;
}

function normalizeDashboardBooleans(value, names) {
  assertDashboardKeys(value, names);
  const normalized = {};
  for (const name of names) {
    if (typeof value[name] !== "boolean") throw dashboardContractError();
    normalized[name] = value[name];
  }
  return normalized;
}

function normalizeInstalledSiwc(snapshot, interruptedReplacement = false) {
  const legacy = snapshot.migrationRequired;
  if (typeof legacy !== "boolean" || typeof snapshot.auth?.configured !== "boolean") {
    throw dashboardContractError();
  }
  const account = snapshot.auth.account === undefined ? null : normalizeSiwcAccount(snapshot.auth.account);
  if (legacy ? (snapshot.registrationId !== undefined || account !== null || snapshot.auth.configured)
    : (typeof snapshot.registrationId !== "string" ||
      !/^[A-Za-z0-9_-]{8,128}$/u.test(snapshot.registrationId) ||
      (account && account.registrationId !== snapshot.registrationId) ||
      snapshot.auth.configured !== (account?.ownership === "owned" &&
        account?.session === "connected" && account?.planPermission === "granted" &&
        account?.planEnabled === true))) throw dashboardContractError();
  if (snapshot.migrationState !== undefined &&
      ((!legacy && !interruptedReplacement) || !["incomplete", "prepared", "stopped"].includes(snapshot.migrationState) ||
        snapshot.legacyResourcesPreserved !== true)) throw dashboardContractError();
  return {
    migrationRequired: legacy,
    ...(legacy ? {} : { registrationId: snapshot.registrationId }),
    ...(snapshot.migrationState ? { migrationState: snapshot.migrationState,
      legacyResourcesPreserved: true } : {}),
    auth: { configured: snapshot.auth.configured, ...(account ? { account } : {}) },
  };
}

// An owned runtime that an earlier Relmio built without later security fixes, and how to replace it.
// A ChatGPT connection is updated in place instead, so it has no steps here. docs/maintenance.md has
// the full steps. More than about 105 characters scroll the panel at 1024 x 768.
const SECURITY_REBUILD_TEXT = Object.freeze({ "node-base": "Node.js", "codex-ws": "ws", "claude-code": "Claude Code" });
const SECURITY_REBUILD_STEPS = Object.freeze({
  "xai-grok-build": "Press Set up again on Home. The sign-in stays; apps need the new key.",
  "n8n-supergrok-oauth": "Remove it, set it up again, sign in to Grok and give n8n the new key.",
  "n8n-claude-oauth": "Remove it, reinstall it and give n8n the new key.",
});

function normalizeSecurityRebuild(value) {
  if (value === undefined) return {};
  if (!Array.isArray(value) || value.length === 0 || new Set(value).size !== value.length ||
      !value.every(reason => Object.hasOwn(SECURITY_REBUILD_TEXT, reason))) throw dashboardContractError();
  return { securityRebuild: [...value] };
}

// A ChatGPT runtime that misses security fixes needs the update too, so its views check one flag.
function normalizeRuntimeUpdate(snapshot) {
  const security = normalizeSecurityRebuild(snapshot.securityRebuild);
  return { ...security, ...(security.securityRebuild || snapshot.runtimeUpdateAvailable
    ? { runtimeUpdateAvailable: true } : {}) };
}

function normalizeEndpointDashboardSnapshot(snapshot, definition) {
  const chatgpt = ["codex-chatgpt", "codex-chat"].includes(definition.target);
  assertDashboardKeys(snapshot, [...(chatgpt
    ? ["target", "endpoint", "auth", "canRotateCredential", "migrationRequired",
      ...(snapshot.runtimeUpdateAvailable === true ? ["runtimeUpdateAvailable"] : []),
      ...(snapshot.registrationId !== undefined ? ["registrationId"] : []),
      ...(snapshot.migrationState !== undefined ? ["migrationState", "legacyResourcesPreserved"] : [])]
    : ["target", "endpoint", "auth", "canRotateCredential"]),
  ...(snapshot.securityRebuild !== undefined ? ["securityRebuild"] : [])]);
  assertDashboardKeys(snapshot.auth, ["configured", "disclosure",
    ...(snapshot.auth.account !== undefined ? ["account"] : [])]);
  const siwc = chatgpt ? normalizeInstalledSiwc(snapshot) : null;
  if (snapshot.target !== definition.target ||
      snapshot.auth.disclosure !== "rotate-only" ||
      snapshot.canRotateCredential !== (chatgpt && snapshot.migrationRequired ? false : true) ||
      (!chatgpt && snapshot.auth.configured !== true)) throw dashboardContractError();
  return {
    target: definition.target,
    endpoint: normalizeDashboardEndpoint(snapshot.endpoint, definition.target),
    auth: { configured: snapshot.auth.configured, disclosure: "rotate-only",
      ...(siwc?.auth.account ? { account: siwc.auth.account } : {}) },
    ...(siwc ? { migrationRequired: siwc.migrationRequired,
      ...(siwc.registrationId ? { registrationId: siwc.registrationId } : {}),
      ...(siwc.migrationState ? { migrationState: siwc.migrationState,
        legacyResourcesPreserved: true } : {}) } : {}),
    canRotateCredential: snapshot.canRotateCredential,
    ...(chatgpt ? normalizeRuntimeUpdate(snapshot) : normalizeSecurityRebuild(snapshot.securityRebuild)),
  };
}

function isSafeLocalN8nUrl(value) {
  const match = /^http:\/\/localhost:([1-9][0-9]{0,4})$/u.exec(value);
  const port = Number(match?.[1]);
  return port >= 1024 && port <= 65_535;
}

function normalizeStackDashboardSnapshot(snapshot) {
  assertDashboardKeys(snapshot, [
    "target",
    "assistantMode",
    "endpoints",
    "components",
    "canResume",
    "canRemove",
    ...(snapshot.n8nUpdateAvailable === true ? ["n8nUpdateAvailable"] : []),
    ...(["publicAccess", "localUrl", "ngrokPublicUrl", "n8nContainerName", "networkName"]
      .filter((key) => Object.hasOwn(snapshot, key))),
  ]);
  assertDashboardKeys(snapshot.endpoints, [
    "n8nLocal",
    "ngrokPublic",
  ]);
  if (
    snapshot.target !== "local-n8n-stack" ||
    !DASHBOARD_ASSISTANT_MODES.has(snapshot.assistantMode) ||
    typeof snapshot.canResume !== "boolean" ||
    snapshot.canRemove !== true ||
    (snapshot.publicAccess !== undefined && !["none", "ngrok"].includes(snapshot.publicAccess)) ||
    (snapshot.localUrl !== undefined && !isSafeLocalN8nUrl(snapshot.localUrl)) ||
    (snapshot.n8nContainerName !== undefined && !isSafeDockerDisplayName(snapshot.n8nContainerName)) ||
    (snapshot.networkName !== undefined && !isSafeDockerDisplayName(snapshot.networkName)) ||
    (snapshot.ngrokPublicUrl !== undefined && snapshot.ngrokPublicUrl !== null &&
      normalizeDashboardPublicUrl(snapshot.ngrokPublicUrl) !== snapshot.ngrokPublicUrl) ||
    (snapshot.publicAccess === "none" &&
      (snapshot.ngrokPublicUrl !== null || snapshot.endpoints.ngrokPublic !== null)) ||
    (snapshot.publicAccess === "ngrok" &&
      (typeof snapshot.ngrokPublicUrl !== "string" || snapshot.endpoints.ngrokPublic === null))
  ) {
    throw dashboardContractError();
  }
  return {
    target: "local-n8n-stack",
    assistantMode: snapshot.assistantMode,
    publicAccess: snapshot.publicAccess ?? "ngrok",
    localUrl: snapshot.localUrl ?? snapshot.endpoints.n8nLocal.replace("127.0.0.1", "localhost").replace(/\/$/u, ""),
    ngrokPublicUrl: snapshot.ngrokPublicUrl ?? null,
    n8nContainerName: snapshot.n8nContainerName ?? null,
    networkName: snapshot.networkName ?? null,
    endpoints: {
      // Newer servers send the validated localhost URL in both fields; older ones send a 127.0.0.1 endpoint.
      n8nLocal: snapshot.localUrl !== undefined && snapshot.endpoints.n8nLocal === snapshot.localUrl
        ? snapshot.localUrl
        : normalizeDashboardEndpoint(snapshot.endpoints.n8nLocal, "codex-chat"),
      ngrokPublic: snapshot.endpoints.ngrokPublic === null ? null
        : normalizeDashboardPublicUrl(snapshot.endpoints.ngrokPublic),
    },
    components: normalizeDashboardBooleans(snapshot.components, [
      "n8n",
      "ngrok",
      "codeSandbox",
      "searxng",
    ]),
    ...(snapshot.n8nUpdateAvailable === true ? { n8nUpdateAvailable: true } : {}),
    canResume: snapshot.canResume,
    canRemove: true,
  };
}

function normalizeBridgeDashboardSnapshot(snapshot) {
  assertDashboardKeys(snapshot, ["target", "endpoint", "auth", "canRefreshCredential",
    "canRemove", "migrationRequired",
    ...(snapshot.securityRebuild !== undefined ? ["securityRebuild"] : []),
    ...(snapshot.runtimeUpdateAvailable === true ? ["runtimeUpdateAvailable"] : []),
    ...(snapshot.canRemove === false ? ["removalBlockedReason"] : []),
    ...(snapshot.registrationId !== undefined ? ["registrationId"] : []),
    ...(snapshot.migrationState !== undefined ? ["migrationState", "legacyResourcesPreserved"] : [])]);
  assertDashboardKeys(snapshot.auth, ["configured", "disclosure",
    ...(snapshot.auth.account !== undefined ? ["account"] : [])]);
  if (snapshot.target !== "n8n-openai-oauth" ||
      snapshot.endpoint !== "http://n8n-openai-oauth:10531/v1" ||
      snapshot.auth.disclosure !== "server-managed" ||
      snapshot.canRefreshCredential !== false ||
      typeof snapshot.canRemove !== "boolean" ||
      snapshot.removalBlockedReason !== (snapshot.canRemove ? undefined : "legacy-archive")) throw dashboardContractError();
  const siwc = normalizeInstalledSiwc(snapshot, !snapshot.canRemove &&
    snapshot.auth.configured === false && snapshot.auth.account === undefined);
  return {
    target: "n8n-openai-oauth", endpoint: snapshot.endpoint,
    auth: { configured: siwc.auth.configured, disclosure: "server-managed",
      ...(siwc.auth.account ? { account: siwc.auth.account } : {}) },
    ...(siwc.registrationId ? { registrationId: siwc.registrationId } : {}),
    migrationRequired: siwc.migrationRequired,
    ...(siwc.migrationState ? { migrationState: siwc.migrationState, legacyResourcesPreserved: true } : {}),
    canRefreshCredential: false, canRemove: snapshot.canRemove,
    ...normalizeRuntimeUpdate(snapshot),
    ...(!snapshot.canRemove ? { removalBlockedReason: "legacy-archive" } : {}),
  };
}

function normalizeAssistantDashboardSnapshot(snapshot) {
  assertDashboardKeys(snapshot, ["target", "components", "auth", "canRemove"]);
  assertDashboardKeys(snapshot.auth, ["sandboxConfigured", "disclosure"]);
  if (
    snapshot.target !== "local-n8n-assistant" ||
    snapshot.auth.sandboxConfigured !== true ||
    snapshot.auth.disclosure !== "one-time" ||
    snapshot.canRemove !== true
  ) {
    throw dashboardContractError();
  }
  return {
    target: "local-n8n-assistant",
    components: normalizeDashboardBooleans(snapshot.components, [
      "codeSandbox",
      "searxng",
    ]),
    auth: { sandboxConfigured: true, disclosure: "one-time" },
    canRemove: true,
  };
}

function normalizeN8nSuperGrokDashboardSnapshot(snapshot) {
  assertDashboardKeys(snapshot, ["target", "endpoint", "auth", "canRemove",
    ...(snapshot.securityRebuild !== undefined ? ["securityRebuild"] : [])]);
  assertDashboardKeys(snapshot.auth, ["configured", "disclosure"]);
  if (
    snapshot.target !== "n8n-supergrok-oauth" ||
    snapshot.endpoint !== "http://n8n-supergrok:14502/v1" ||
    snapshot.auth.configured !== true ||
    snapshot.auth.disclosure !== "one-time" ||
    snapshot.canRemove !== true
  ) {
    throw dashboardContractError();
  }
  return {
    target: "n8n-supergrok-oauth",
    endpoint: "http://n8n-supergrok:14502/v1",
    auth: { configured: true, disclosure: "one-time" },
    canRemove: true,
    ...normalizeSecurityRebuild(snapshot.securityRebuild),
  };
}

const LOCAL_MODEL_IDS = new Set(["qwen3:0.6b", "qwen3:1.7b", "qwen3.5:2b", "qwen3.5:4b", "qwen3.5:9b"]);

function normalizeLocalModelDashboardSnapshot(snapshot) {
  const notice = copyModelRuntimeNotice(snapshot);
  assertDashboardKeys(snapshot, ["target", "endpoint", "model", "canRetry", "canRemove", ...Object.keys(notice)]);
  assertDashboardKeys(snapshot.model, ["state", "id", "digest"]);
  if (snapshot.target !== "n8n-local-model" ||
    snapshot.endpoint !== "http://n8n-local-model:11434/v1" ||
    !["missing", "downloading", "ready", "failed", "partial"].includes(snapshot.model.state) ||
    !LOCAL_MODEL_IDS.has(snapshot.model.id) ||
    (snapshot.model.digest !== null && !/^[a-f0-9]{64}$/u.test(snapshot.model.digest)) ||
    snapshot.canRetry !== (!snapshot.downloadUnavailable && ["missing", "failed"].includes(snapshot.model.state)) ||
    snapshot.canRemove !== (snapshot.model.state !== "downloading") ||
    (snapshot.model.state === "ready" && snapshot.model.digest === null)) throw dashboardContractError();
  return {
    target: snapshot.target, endpoint: snapshot.endpoint,
    model: { state: snapshot.model.state, id: snapshot.model.id, digest: snapshot.model.digest },
    canRetry: snapshot.canRetry, canRemove: snapshot.canRemove,
    ...notice,
  };
}

function normalizeN8nClaudeDashboardSnapshot(snapshot) {
  // An older approval does not name the Claude Code release it is for.
  const release = snapshot.version === undefined ? [] : [snapshot.version, snapshot.executableSha256];
  assertDashboardKeys(snapshot, ["target", "endpoint", "auth", "canRemove", "models", "expiresAt", "approvalExpired", "runtime",
    ...(release.length ? ["version", "executableSha256"] : []),
    ...(snapshot.securityRebuild !== undefined ? ["securityRebuild"] : [])]);
  assertDashboardKeys(snapshot.auth, ["configured", "disclosure"]);
  if (snapshot.target !== "n8n-claude-oauth" || snapshot.endpoint !== "http://relmio-claude:14502/v1" ||
      snapshot.auth.configured !== true || snapshot.auth.disclosure !== "one-time" || snapshot.canRemove !== true ||
      !Array.isArray(snapshot.models) || !snapshot.models.length || snapshot.models.length > 8 ||
      new Set(snapshot.models).size !== snapshot.models.length || snapshot.models.some(model =>
        typeof model !== "string" || model.length > 128 || !/^claude-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(model) || model.includes("fable")) ||
      typeof snapshot.expiresAt !== "string" || !Number.isFinite(Date.parse(snapshot.expiresAt)) ||
      new Date(snapshot.expiresAt).toISOString() !== snapshot.expiresAt ||
      typeof snapshot.approvalExpired !== "boolean" || release.some(value => typeof value !== "string") ||
      (release.length && (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/u.test(release[0]) || !/^[a-f0-9]{64}$/u.test(release[1]))) ||
      !["running", "starting", "restarting", "unhealthy", "stopped"].includes(snapshot.runtime)) throw dashboardContractError();
  return { ...snapshot, models: [...snapshot.models], auth: { configured: true, disclosure: "one-time" },
    ...normalizeSecurityRebuild(snapshot.securityRebuild) };
}

function normalizeDashboardServiceSnapshot(snapshot, definition) {
  if (definition.kind === "endpoint") {
    return normalizeEndpointDashboardSnapshot(snapshot, definition);
  }
  if (definition.kind === "n8n-stack") {
    return normalizeStackDashboardSnapshot(snapshot);
  }
  if (definition.kind === "n8n-oauth-bridge") {
    return normalizeBridgeDashboardSnapshot(snapshot);
  }
  if (definition.kind === "n8n-supergrok") {
    return normalizeN8nSuperGrokDashboardSnapshot(snapshot);
  }
  if (definition.kind === "n8n-claude") return normalizeN8nClaudeDashboardSnapshot(snapshot);
  if (definition.kind === "n8n-local-model") {
    return normalizeLocalModelDashboardSnapshot(snapshot);
  }
  return normalizeAssistantDashboardSnapshot(snapshot);
}

function expectedDashboardActions(definition, serviceState, snapshot, provider) {
  if (serviceState === "absent" || serviceState === "staged") return ["setup"];
  if (serviceState === "unavailable") return [];
  if (snapshot === null) return [];
  const actions = [];
  if (definition.kind === "n8n-stack" && serviceState === "healthy" && snapshot.n8nUpdateAvailable) actions.push("upgrade");
  if (serviceState === "legacy") return snapshot.migrationRequired === true ? ["setup"] : [];
  if (serviceState === "partial" && snapshot.migrationState) return [];
  if (serviceState === "stopped" && snapshot.registrationId &&
      (["codex-chatgpt", "codex-chat"].includes(snapshot.target) ||
        definition.kind === "n8n-oauth-bridge")) actions.push("inspect-stopped-chatgpt");
  if (
    definition.kind === "n8n-stack" &&
    serviceState === "stopped" &&
    snapshot.canResume === true
  ) {
    actions.push("resume");
  }
  if (
    definition.kind === "endpoint" &&
    serviceState === "healthy" &&
    snapshot.canRotateCredential === true
  ) {
    if (["codex-chatgpt", "codex-chat"].includes(definition.target)) {
      actions.push("setup");
      if (snapshot.auth.account?.ownership === "owned") {
        actions.push("sign-out-chatgpt");
        if (snapshot.auth.account.planEnabled) actions.push("disable-chatgpt-plan");
      }
    } else if (definition.target === "xai-grok-build") {
      actions.push("sign-in-grok-build", "sign-out-grok-build");
    }
    actions.push("rotate-local-capability");
  }
  if (definition.kind === "n8n-oauth-bridge" && serviceState === "healthy") {
    actions.push("setup");
    if (snapshot.auth.account?.ownership === "owned") {
      actions.push("sign-out-chatgpt");
      if (snapshot.auth.account.planEnabled) actions.push("disable-chatgpt-plan");
    }
  }
  if (definition.kind === "n8n-local-model" && snapshot.canRetry === true) {
    actions.push("retry-model");
  }
  if (definition.kind === "n8n-claude") actions.push("manage-claude");
  if (definition.kind === "n8n-supergrok") {
    if (serviceState === "healthy") actions.push("sign-in-grok-build", "sign-out-grok-build");
    if (snapshot.canRemove === true) actions.push("remove-owned-supergrok");
  } else if (snapshot.canRemove === true) actions.push("remove");
  return actions;
}

// What the page adds to the server's actions, from the snapshot the server verified: a ChatGPT connection
// has two of its own, and Grok on this computer can be set up again. For any other installed connection
// Set up would only plan a second copy, which the server always refuses.
function installedActions(service, snapshot) {
  const { actions } = service;
  if (canSetUpAgain({ ...service, snapshot })) return ["setup", ...actions];
  if (!snapshot?.registrationId) return [...actions];
  const { account } = snapshot.auth;
  return [
    ...(account && account.session !== "connected" ? ["refresh-chatgpt"] : []),
    ...(snapshot.runtimeUpdateAvailable ? ["update-chatgpt"] : []),
    ...actions.filter((action) => action !== "setup"),
  ];
}

function normalizeDashboardProvider(value, definition) {
  assertDashboardKeys(value, ["target", "label", "authentication", "readiness"]);
  if (
    value.target !== definition.target ||
    value.label !== definition.label ||
    value.authentication !== "provider-oauth" ||
    value.readiness !== "runtime-owned"
  ) {
    throw dashboardContractError();
  }
  return { ...definition };
}

function normalizeDashboardService(service, definition, provider) {
  assertDashboardKeys(service, [
    "target",
    "label",
    "kind",
    "managed",
    "state",
    "snapshot",
    "actions",
    ...(service.state === "staged" ? ["staging"] : []),
    ...(service.update !== undefined ? ["update"] : []),
  ]);
  if (
    service.target !== definition.target ||
    service.label !== definition.label ||
    service.kind !== definition.kind ||
    typeof service.managed !== "boolean" ||
    !DASHBOARD_SERVICE_STATES.has(service.state) ||
    !Array.isArray(service.actions) ||
    service.actions.some((action) => !DASHBOARD_ACTION_SET.has(action)) ||
    new Set(service.actions).size !== service.actions.length
  ) {
    throw dashboardContractError();
  }
  if (["absent", "unavailable"].includes(service.state)) {
    if (service.managed !== false || service.snapshot !== null) {
      throw dashboardContractError();
    }
  } else if (
    service.managed !== true ||
    (service.snapshot === null && !["partial", "staged"].includes(service.state))
  ) {
    throw dashboardContractError();
  }
  if (service.state === "staged" &&
      (!["codex-chatgpt", "codex-chat", "n8n-openai-oauth"].includes(service.target) ||
        service.snapshot !== null || !/^[A-Za-z0-9_-]{8,128}$/u.test(service.staging?.installId ?? "") ||
        !/^[A-Za-z0-9_-]{8,128}$/u.test(service.staging?.registrationId ?? "") ||
        !/^[a-z][a-z0-9-]{0,63}$/u.test(service.staging?.stage ?? ""))) throw dashboardContractError();
  const snapshot = service.snapshot === null
    ? null
    : normalizeDashboardServiceSnapshot(service.snapshot, definition);
  const expectedActions = expectedDashboardActions(
    definition,
    service.state,
    snapshot,
    provider,
  );
  if (service.update !== undefined) {
    if (definition.kind !== "n8n-stack") throw dashboardContractError();
    if (service.update === "history") expectedActions.push("upgrade-status");
    else if (service.state === "partial" && !snapshot && ["running", "recovery-required"].includes(service.update)) {
      expectedActions.push(service.update === "running" ? "upgrade-status" : "recover-upgrade");
    } else throw dashboardContractError();
  }
  if (
    expectedActions.length !== service.actions.length ||
    expectedActions.some((action, index) => action !== service.actions[index])
  ) {
    throw dashboardContractError();
  }
  return {
    target: definition.target,
    label: definition.label,
    kind: definition.kind,
    managed: service.managed,
    state: service.state,
    snapshot,
    ...(service.state === "staged" ? { staging: service.staging } : {}),
    ...(service.update ? { update: service.update } : {}),
    actions: installedActions(service, snapshot),
  };
}

function normalizeDashboardSnapshot(value) {
  const topLevelNames = [
    "schemaVersion",
    "generatedAt",
    "docker",
    "auth",
    "services",
    "providers",
    ...(Object.hasOwn(value ?? {}, "previewMode") ? ["previewMode"] : []),
  ];
  assertDashboardKeys(value, topLevelNames);
  assertDashboardKeys(value.docker, ["available", "version", "composeVersion"]);
  assertDashboardKeys(value.auth, ["secretsRevealable"]);
  if (
    value.schemaVersion !== 1 ||
    (Object.hasOwn(value, "previewMode") && value.previewMode !== true) ||
    typeof value.generatedAt !== "string" ||
    value.generatedAt.length > 64 ||
    typeof value.docker.available !== "boolean" ||
    value.auth.secretsRevealable !== false ||
    !Array.isArray(value.services) ||
    value.services.length !== DASHBOARD_SERVICE_DEFINITIONS.length ||
    !Array.isArray(value.providers) ||
    value.providers.length !== DASHBOARD_PROVIDER_DEFINITIONS.length
  ) {
    throw dashboardContractError();
  }
  const providers = value.providers.map((provider, index) =>
    normalizeDashboardProvider(provider, DASHBOARD_PROVIDER_DEFINITIONS[index]));
  const providersByTarget = new Map(providers.map((provider) => [provider.target, provider]));
  const generatedAt = new Date(value.generatedAt);
  if (
    !Number.isFinite(generatedAt.getTime()) ||
    generatedAt.toISOString() !== value.generatedAt
  ) {
    throw dashboardContractError();
  }
  const version = normalizeDashboardVersion(value.docker.version);
  const composeVersion = normalizeDashboardVersion(value.docker.composeVersion);
  if (
    (value.docker.available && (!version || !composeVersion)) ||
    (!value.docker.available && (version !== null || composeVersion !== null))
  ) {
    throw dashboardContractError();
  }
  return {
    schemaVersion: 1,
    generatedAt: value.generatedAt,
    docker: {
      available: value.docker.available,
      version,
      composeVersion,
    },
    auth: { secretsRevealable: false },
    services: value.services.map((service, index) =>
      normalizeDashboardService(
        service,
        DASHBOARD_SERVICE_DEFINITIONS[index],
        providersByTarget.get(service.target),
      )),
    providers,
    ...(value.previewMode === true ? { previewMode: true } : {}),
  };
}

// The name and icon a person sees for each service. The server's own labels stay in the contract above.
const CONNECTIONS = Object.freeze({
  "local-n8n-stack": { name: "n8n", icon: "workflow" },
  "n8n-openai-oauth": { name: "ChatGPT", icon: "message" },
  "n8n-claude-oauth": { name: "Claude", icon: "sparkle" },
  "n8n-supergrok-oauth": { name: "Grok", icon: "orbit" },
  "n8n-local-model": { name: "Local model", icon: "cpu" },
  "local-n8n-assistant": { name: "Assistant tools", icon: "wrench" },
  "codex-chatgpt": { name: "Codex App Server", icon: "terminal" },
  "codex-chat": { name: "Codex Chat Adapter", icon: "terminal" },
  "xai-grok-build": { name: "Grok on this computer", icon: "orbit" },
});
const CONNECTION_ORDER = Object.keys(CONNECTIONS);

const HOME_VIEWS = Object.freeze(["dashboard-overview", "dashboard-usage", "dashboard-activity"]);
// An n8n that was removed after an update still has its saved copies here.
const isInstalled = (service) => service.state !== "absent" || Boolean(service.update);
// A second setup of Grok on this computer replaces the first one in place and keeps its sign-in. It is the
// only repair and the only update this connection has, so it stays on offer until that one works and is current.
const canSetUpAgain = ({ target, state: serviceState, snapshot }) => target === "xai-grok-build" && serviceState !== "absent" &&
  (serviceState !== "healthy" || Boolean(snapshot?.securityRebuild));
// Claude and Grok can run without a sign-in, and only a press on Check sign-in or a command can tell.
const RUNNING_UNCHECKED = Object.freeze({ tone: "accent", text: "Running, sign-in not checked" });

// What a row says in plain words, and the one thing a person can do about it. A row with `attention`
// comes first. The server reports a Claude connection that is not running, or whose checks expired, as
// "partial", so the real reason is named here. "Starting" is calm: Docker reports it for about a minute
// after every install. A connection without a usable sign-in, and one that an earlier release built
// without later security fixes, is never shown as working.
function connectionStatus(service) {
  const { kind, state: serviceState, snapshot, update } = service;
  const needs = (text, action, label, row) => ({ tone: "warning", text, action, label, row, attention: true });
  if (update === "running") return { tone: "accent", text: "Updating now", action: "upgrade-status", label: "View progress", attention: true };
  if (update === "recovery-required") return needs("The last update did not finish", "recover-upgrade", "Recover");
  if (serviceState === "absent") return { tone: "accent", text: "Removed. Its copies are still here.", action: "upgrade-status", label: "Show copies" };
  if (serviceState === "staged") return needs("Setup did not finish", "setup", "Finish setup");
  if (serviceState === "unavailable") return { tone: "danger", text: "Could not be checked", attention: true };
  if (serviceState === "legacy") return needs("Made by an older Relmio", "setup", "Set up again");
  const { approvalExpired, auth, model, n8nUpdateAvailable, runtime, runtimeUpdateAvailable, runtimeWarning, securityRebuild } = snapshot ?? {};
  if (runtimeWarning) return needs("Needs a security update", "manage", "Show steps", "n8n-local-model-management");
  if (auth?.account && auth.account.session !== "connected") return needs("Needs a new sign-in", "refresh-chatgpt", "Refresh sign-in");
  if (runtimeUpdateAvailable && (securityRebuild || serviceState !== "stopped")) {
    return needs(securityRebuild ? "A security update is ready" : "An update is ready", "update-chatgpt", "Update");
  }
  if (canSetUpAgain(service)) {
    return needs(securityRebuild ? "Too old, set it up again" : serviceState === "stopped" ? "Stopped" : "Setup did not finish", "setup", "Set up again");
  }
  if (securityRebuild) return needs("Too old, set it up again", "manage", "Show steps", "manage-version");
  const unfinished = needs("Setup did not finish", "manage", "Show steps", "manage-facts-row");
  if (kind === "n8n-claude" && snapshot) {
    if (approvalExpired) return needs("Your checks have expired", "manage-claude", "Renew", "claude-approval");
    if (runtime === "running") return serviceState === "healthy" ? RUNNING_UNCHECKED : unfinished;
    return runtime === "starting" ? { tone: "accent", text: CLAUDE_RUNTIME_TEXT.starting }
      : needs(CLAUDE_RUNTIME_TEXT[runtime], "manage", "Get help", "claude-sign-in");
  }
  if (kind === "n8n-local-model" && snapshot) {
    if (model.state === "ready") return { tone: "success", text: "Working" };
    if (model.state === "downloading") return { tone: "accent", text: "Downloading the model" };
    return snapshot.canRetry ? needs("The model did not load", "retry-model", "Download again") : unfinished;
  }
  if (serviceState === "stopped") {
    if (kind === "n8n-stack") return needs("Stopped", "resume", "Start");
    return needs("Stopped", "inspect-stopped-chatgpt", "Start");
  }
  if (serviceState !== "healthy") return unfinished;
  if (n8nUpdateAvailable) return needs("A newer n8n is ready", "upgrade", "Update n8n");
  if (auth?.account) return { tone: "success", text: `Working · ${auth.account.email ?? auth.account.label}` };
  return isGrok(service.target) ? RUNNING_UNCHECKED : { tone: "success", text: "Running" };
}

function node(tag, className = "", ...children) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  item.append(...children);
  return item;
}

function iconNode(name, size = "") {
  const icon = node("span", `rm-icon rm-icon--${name}${size ? ` rm-icon--${size}` : ""}`);
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

function iconTile(name, tone = null) {
  const tile = node("span", "rm-icon-tile", iconNode(name));
  tile.setAttribute("aria-hidden", "true");
  if (tone) tile.dataset.tone = tone;
  return tile;
}

function newTabLink(href, label, className) {
  const link = node("a", className, label, iconNode("external", "sm"), node("span", "rm-visually-hidden", " (opens in a new tab)"));
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

// A date for people: the short local form, with the exact instant kept in the datetime attribute.
function localTime(iso) {
  const time = document.createElement("time");
  time.dateTime = iso;
  time.textContent = formatLocalDateTime(iso);
  return time;
}

function isDashboardSnapshotStale(snapshot) {
  const age = Date.now() - new Date(snapshot.generatedAt).getTime();
  return age > DASHBOARD_STALE_AFTER_MS || age < -60_000;
}

function clearDashboardStaleTimer() {
  window.clearTimeout(state.dashboardStaleTimer);
  state.dashboardStaleTimer = null;
}

// The page acts only on a fresh check. After five minutes the actions rest until the next one.
function scheduleDashboardStaleExpiry(snapshot) {
  clearDashboardStaleTimer();
  const expiresIn = new Date(snapshot.generatedAt).getTime() + DASHBOARD_STALE_AFTER_MS - Date.now() + 1;
  state.dashboardStaleTimer = window.setTimeout(() => {
    if (state.view === "dashboard-overview" && state.dashboardSnapshot === snapshot) renderDashboardSnapshot(snapshot);
  }, Math.max(0, expiresIn));
}

// The control that had focus, so a new check can give it back.
function captureDashboardFocusIdentity() {
  const { dashboardService: service, dashboardAction: action } = document.activeElement?.dataset ?? {};
  return service ? { service, action } : null;
}

function restoreDashboardFocus(identity) {
  if (!identity) return;
  const controls = [...document.querySelectorAll("[data-dashboard-service]")]
    .filter((control) => control.dataset.dashboardService === identity.service && !control.disabled);
  (controls.find((control) => control.dataset.dashboardAction === identity.action) ?? controls.at(-1))?.focus({ preventScroll: true });
}

function dashboardToWizardTarget(target) {
  return target === "local-n8n-assistant" ? "n8n-ai-assistant" : target;
}

function openN8nUrl(service) {
  return service?.kind === "n8n-stack" && service.state === "healthy" && isSafeLocalN8nUrl(service.snapshot?.localUrl)
    ? service.snapshot.localUrl : null;
}

function renderConnectionRow(service, { stale, primary }) {
  const { name, icon } = CONNECTIONS[service.target];
  const status = connectionStatus(service);
  const actions = node("span", "rm-cluster");
  const url = openN8nUrl(service);
  const text = node("span", "", status.text);
  const allowed = status.action && (status.action === "manage" || service.actions.includes(status.action));
  if (allowed) {
    const button = node("button", `rm-button${primary ? " rm-button--primary" : ""}`, status.label);
    button.type = "button";
    button.dataset.dashboardService = service.target;
    button.dataset.dashboardAction = status.action;
    button.setAttribute("aria-label", `${status.label}: ${name}`);
    button.disabled = stale || state.dashboardBusy;
    button.addEventListener("click", () => { void runDashboardAction(service, status.action, status.row); });
    actions.append(button);
    if (url) text.append(" · ", newTabLink(url, "Open n8n", "rm-link"));
  } else if (url) actions.append(newTabLink(url, "Open n8n", "rm-button"));
  if (!["staged", "absent"].includes(service.state) && service.update !== "running") {
    const manage = node("button", "rm-icon-button", iconNode("settings"));
    manage.type = "button";
    manage.dataset.dashboardService = service.target;
    manage.dataset.dashboardAction = "manage";
    manage.setAttribute("aria-label", `Manage ${name}`);
    manage.title = `Manage ${name}`;
    manage.disabled = stale || state.dashboardBusy;
    manage.addEventListener("click", () => { void runDashboardAction(service, "manage"); });
    actions.append(manage);
  }
  const row = node("li", "local-home-row", iconTile(icon, status.tone === "accent" ? null : status.tone),
    node("span", "rm-facts__text", node("strong", "", name), text), actions);
  row.dataset.connection = service.target;
  return row;
}

function installedServices(snapshot = state.dashboardSnapshot) {
  return (snapshot?.services ?? []).filter(isInstalled).sort((left, right) =>
    Number(Boolean(connectionStatus(right).attention)) - Number(Boolean(connectionStatus(left).attention)) ||
    CONNECTION_ORDER.indexOf(left.target) - CONNECTION_ORDER.indexOf(right.target));
}

function setDockerStatus(tone, text) {
  element("dashboard-environment").dataset.tone = tone;
  element("dashboard-environment-title").textContent = text;
}

function renderDashboardChecking() {
  clearDashboardStaleTimer();
  state.dashboardFocusIdentity = captureDashboardFocusIdentity();
  state.dashboardBusy = true;
  state.dashboardSnapshotStale = true;
  // The button keeps focus while the check runs; its handler ignores a second press.
  element("dashboard-refresh").setAttribute("aria-busy", "true");
  element("dashboard-services").setAttribute("aria-busy", "true");
  for (const control of document.querySelectorAll("[data-dashboard-action]")) control.disabled = true;
  setDockerStatus("busy", "Checking Docker");
}

function renderDashboardSnapshot(snapshot, { stale = isDashboardSnapshotStale(snapshot) } = {}) {
  const focusIdentity = state.dashboardFocusIdentity ?? captureDashboardFocusIdentity();
  state.dashboardFocusIdentity = null;
  state.dashboardSnapshot = snapshot;
  state.dashboardSnapshotStale = stale;
  state.dashboardBusy = false;
  if (!stale) state.installedNow.clear();
  element("dashboard-refresh").setAttribute("aria-busy", "false");
  element("dashboard-services").setAttribute("aria-busy", "false");
  const services = installedServices(snapshot);
  const attention = services.filter((service) => connectionStatus(service).attention);
  // The first thing that needs a person has the main button. With nothing to fix, that is a new connection.
  const first = stale ? null : attention.find((service) => {
    const { action } = connectionStatus(service);
    return action && (action === "manage" || service.actions.includes(action));
  });
  element("dashboard-services").replaceChildren(...services.map((service) =>
    renderConnectionRow(service, { stale, primary: service === first })));
  // More than four take two columns on a desktop, so Home still fits one screen.
  element("dashboard-services").closest(".rm-stage").classList.toggle("rm-stage--wide", services.length > 4);
  markChange("model", services.some((service) => service.snapshot?.model?.state === "downloading"));
  markChange("n8n", services.some(({ update }) => update === "running"));
  element("dashboard-new-setup").classList.toggle("rm-button--primary", !first && !stale);
  element("dashboard-refresh").classList.toggle("rm-button--primary", stale);
  element("dashboard-refresh").classList.toggle("rm-button--ghost", !stale);
  element("dashboard-status").replaceChildren(...(stale
    ? ["Last checked ", localTime(snapshot.generatedAt), ". Check again before you change anything."]
    : [state.dashboardNotice]));
  const running = snapshot.docker.available;
  setDockerStatus(snapshot.previewMode ? "accent" : stale ? "warning" : running ? "success" : "danger",
    snapshot.previewMode ? "Preview" : `Docker ${stale ? "was" : "is"} ${running ? "running" : "not running"}`);
  const docker = running ? `Engine ${snapshot.docker.version}, Compose ${snapshot.docker.composeVersion}` : "Not running";
  element("dashboard-facts").replaceChildren(
    factRow("Docker", docker), factRow("Last check", localTime(snapshot.generatedAt)));
  element("dashboard-activity-list").replaceChildren(
    activityFact("clock", "Last check", localTime(snapshot.generatedAt)),
    activityFact("box", element("dashboard-environment-title").textContent, docker),
    ...services.map((service) => activityFact(CONNECTIONS[service.target].icon, CONNECTIONS[service.target].name,
      connectionStatus(service).text, connectionStatus(service).tone)));
  if (stale) clearDashboardStaleTimer();
  else scheduleDashboardStaleExpiry(snapshot);
  restoreDashboardFocus(focusIdentity);
}

function factRow(label, value) {
  return node("div", "", node("dt", "", label), node("dd", "", value));
}

function activityFact(icon, title, text, tone) {
  return node("li", "rm-facts__item", iconTile(icon, tone === "accent" ? null : tone),
    node("span", "rm-facts__text", node("strong", "", title), text));
}

function renderDashboardFailure(error) {
  state.dashboardBusy = false;
  element("dashboard-refresh").setAttribute("aria-busy", "false");
  if (state.dashboardSnapshot) renderDashboardSnapshot(state.dashboardSnapshot, { stale: true });
  else {
    element("dashboard-services").replaceChildren();
    element("dashboard-services").setAttribute("aria-busy", "false");
    element("dashboard-status").textContent = "";
    element("dashboard-refresh").classList.add("rm-button--primary");
    element("dashboard-refresh").classList.remove("rm-button--ghost");
    setDockerStatus("danger", "Not checked");
  }
  // A blocking error takes focus, after the rows were drawn again. Without its Relmio this page cannot go on.
  showError(error.status === 401 ? error : new Error("Relmio could not check this computer. Check again."));
}

async function loadLocalDashboard() {
  // Opening a setup or entering Home again supersedes this check. Its answer is dropped, so it can
  // neither replace a newer view nor change the setup.
  const generation = state.dashboardGeneration;
  try {
    const snapshot = normalizeDashboardSnapshot(await api("/api/local/dashboard"));
    if (generation !== state.dashboardGeneration) return;
    renderDashboardSnapshot(snapshot);
    showLoadedDashboard(snapshot, { first: generation === 1 });
  } catch (error) {
    if (generation !== state.dashboardGeneration) return;
    renderDashboardFailure(error);
  }
  showDashboardUsage();
}

// An update that is still running comes first, then Docker, then a setup the start page asked for, then
// the first setup. Otherwise Home stays.
function showLoadedDashboard(snapshot, { first }) {
  if (snapshot.previewMode !== true) {
    const stack = snapshot.services.find((service) => service.kind === "n8n-stack");
    if (window.location.hash === "#dashboard-n8n-update" || (first && ["running", "recovery-required"].includes(stack?.update))) {
      startIntent = null;
      void showStackUpdate("upgrade-status");
      return;
    }
    if (!snapshot.docker.available) {
      showDockerView(() => { void enterDashboardView(); });
      return;
    }
  }
  const intent = startIntent;
  startIntent = null;
  const wanted = snapshot.services.find(({ target }) => dashboardToWizardTarget(target) === intent);
  // A person who picked an AI on the start page goes straight to it, unless it is here already.
  if (wanted?.state === "absent") void startSetup(intent);
  else if (intent === "choose" || !snapshot.services.some(isInstalled)) {
    if (state.view === "dashboard-overview") openChooser();
  }
}

// Entering Home drops what a setup left behind, here and on the server, and checks everything again.
async function enterDashboardView({ view = "dashboard-overview", notice = "", preserveFocus = false } = {}) {
  const generation = ++state.dashboardGeneration;
  const onHome = HOME_VIEWS.includes(state.view);
  state.dashboardNotice = notice;
  clearLocalModelPoll();
  window.clearTimeout(state.stackUpdate?.timer);
  state.stackUpdate = null;
  if (onHome) renderDashboardChecking();
  try {
    await api("/api/local/discard", { method: "POST", body: {} });
  } catch (error) {
    // Home was entered again, or a setup opened, while the request ran.
    if (generation === state.dashboardGeneration) renderDashboardFailure(error);
    return;
  }
  if (generation !== state.dashboardGeneration) return;
  resetPendingSetupState();
  if (!onHome) {
    showView(view, { focus: !preserveFocus });
    renderDashboardChecking();
  }
  await loadLocalDashboard();
}

function runDashboardAction(service, action, row = null) {
  if (state.dashboardBusy || state.operationBusy) return undefined;
  if (isDashboardSnapshotStale(state.dashboardSnapshot)) {
    renderDashboardSnapshot(state.dashboardSnapshot);
    return undefined;
  }
  clearError();
  // What the last action reported is no news anymore.
  state.dashboardNotice = "";
  element("dashboard-status").replaceChildren();
  if (["upgrade", "upgrade-status", "recover-upgrade"].includes(action)) return showStackUpdate(action);
  if (action === "refresh-chatgpt") return refreshConnection(service);
  if (action === "update-chatgpt") return updateConnection(service);
  if (action === "inspect-stopped-chatgpt") return openStoppedConnection(service);
  if (action === "resume") return resumeN8n();
  if (action === "setup") {
    return service.state === "staged"
      ? openRepair({ target: service.target, registrationId: service.staging.registrationId })
      : startSetup(dashboardToWizardTarget(service.target));
  }
  openManage(service, row);
  return action === "retry-model" ? retryLocalModel() : undefined;
}

function openHomeView(hash) {
  const id = hash.slice(1);
  if (!HOME_VIEWS.includes(id) || state.operationBusy) return;
  if (!HOME_VIEWS.includes(state.view)) {
    // The navigation leaves a connection like its Back button does.
    clearError();
    void enterDashboardView({ view: id });
    return;
  }
  showView(id);
  showDashboardUsage();
}

for (const link of document.querySelectorAll("#local-dashboard-nav a")) {
  // A new address fires hashchange. The same one, as on a connection opened from Home, does not.
  link.addEventListener("click", () => {
    if (link.getAttribute("href") === window.location.hash) openHomeView(window.location.hash);
  });
}
window.addEventListener("hashchange", () => {
  if (document.body.dataset.localView === "dashboard") openHomeView(window.location.hash);
});
element("dashboard-refresh").addEventListener("click", () => {
  // The button stays focusable while a check runs, so a second press must not start another.
  if (state.dashboardBusy) return;
  clearError();
  void enterDashboardView({ preserveFocus: true });
});
element("dashboard-new-setup").addEventListener("click", () => openChooser());
for (const id of ["setup-back-to-dashboard", "done-home", "result-home", "manage-back", "stopped-back", "repair-back"]) {
  element(id).addEventListener("click", () => {
    if (state.operationBusy) return;
    clearError();
    void enterDashboardView();
  });
}

async function readDockerStatus() {
  const result = await api("/api/local/docker/status");
  state.preview = result.previewMode === true;
  state.dockerAvailable = result.dockerAvailable === true;
  state.loopbackExposure = result.loopbackExposure === null ? null : result.loopbackExposure === true;
  state.localN8nStackState = result.localN8nStackState ?? null;
  // Owner decision: local Claude is macOS/Linux only. The server reports Windows.
  state.claudeUnsupported = result.claudeUnsupportedPlatform === true;
  return result;
}

// Docker is missing: the page asks for it, looks again every five seconds and goes on by itself.
function showDockerView(resume, status = null) {
  state.dockerResume = resume;
  renderDockerView(status ?? {});
  showView("docker-view");
  scheduleDockerCheck(status ? 5_000 : 0);
}

function renderDockerView({ dockerContextUnsupported = false, unsupportedPlatform = false }) {
  const text = unsupportedPlatform
    ? "Relmio could not protect its files here. Check Docker Desktop and Windows permissions, or use WSL2."
    : dockerContextUnsupported ? "Relmio needs Docker Desktop's Linux engine. Run this command. This page continues by itself."
      : "Relmio runs in Docker Desktop, a free app. Open it, or install it. This page continues by itself.";
  const install = !unsupportedPlatform && !dockerContextUnsupported;
  // The same answer is not announced again at every check.
  if (element("docker-detail").textContent === text) return;
  element("docker-title").textContent = unsupportedPlatform ? "Windows security check failed"
    : dockerContextUnsupported ? "Switch Docker's engine" : "Start Docker first";
  element("docker-detail").textContent = text;
  element("docker-command").hidden = !dockerContextUnsupported;
  element("docker-install").hidden = !install;
  element("docker-refresh").classList.toggle("rm-button--primary", !install);
}

function scheduleDockerCheck(delay = 5_000) {
  window.clearTimeout(state.dockerTimer);
  state.dockerTimer = window.setTimeout(() => whenVisible(() => { void checkDockerAgain(); }), delay);
}

async function checkDockerAgain({ asked = false } = {}) {
  if (state.view !== "docker-view") return;
  let status = {};
  try {
    status = await readDockerStatus();
  } catch (error) {
    // The next check may get an answer. Only a person who pressed is told that there was none.
    if (asked) showError(error);
  }
  if (state.view !== "docker-view") return;
  if (state.dockerAvailable) {
    window.clearTimeout(state.dockerTimer);
    clearError();
    state.dockerResume();
    return;
  }
  renderDockerView(status);
  scheduleDockerCheck();
}
element("docker-refresh").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (button.getAttribute("aria-busy") === "true") return;
  button.setAttribute("aria-busy", "true");
  clearError();
  await checkDockerAgain({ asked: true });
  button.setAttribute("aria-busy", "false");
});

// The first question. What is here already is managed on Home, so only the rest is offered. With none of the
// main choices left, the others under More are what a person can still add.
function openChooser() {
  // A check of Home that is still running belongs to the view being left.
  state.dashboardGeneration += 1;
  clearDashboardStaleTimer();
  clearError();
  invalidatePlan();
  state.trail = [];
  state.target = null;
  state.stackAddonPrefill = null;
  const services = state.dashboardSnapshot?.services ?? [];
  const here = [...state.installedNow,
    ...services.filter((service) => service.state !== "absent" && !canSetUpAgain(service)).map(({ target }) => dashboardToWizardTarget(target))];
  for (const tile of document.querySelectorAll("#choose-view [data-target]")) tile.hidden = here.includes(tile.dataset.target);
  element("choose-claude").hidden = here.includes("n8n-claude-oauth");
  const left = [...element("choose-targets").children].some((tile) => !tile.hidden);
  element("choose-title").textContent = left ? "What should Relmio set up?" : "Everything is set up";
  element("choose-targets").hidden = !left;
  element("more-connections-and-tools").open = !left;
  const home = state.installedNow.size > 0 || services.some(isInstalled);
  element("back-to-vps").hidden = home;
  element("choose-back").hidden = !home;
  showView("choose-view");
}
element("choose-back").addEventListener("click", () => { void enterDashboardView(); });
for (const tile of document.querySelectorAll("[data-target]")) {
  tile.addEventListener("click", () => { void startSetup(tile.dataset.target); });
}

// An API key needs no Relmio, so Claude asks how it is used first.
async function openClaudeChoice() {
  clearError();
  await runSetup(async () => {
    if (await requireDocker(() => { void openClaudeChoice(); })) openStep("claude-view");
  });
}
element("choose-claude").addEventListener("click", () => { void openClaudeChoice(); });

const isCodexChat = (target) => target === "codex-chat";
const isGrokBuild = (target) => target === "xai-grok-build";
const isN8nSidecar = (target) => target === "n8n-openai-oauth";
const isN8nSuperGrok = (target) => target === "n8n-supergrok-oauth";
const isN8nClaude = (target) => target === "n8n-claude-oauth";
const isN8nLocalModel = (target) => target === "n8n-local-model";
const isN8nAssistant = (target) => target === "n8n-ai-assistant";
const isN8nStack = (target) => target === "local-n8n-stack";
const isGrok = (target) => isGrokBuild(target) || isN8nSuperGrok(target);
const isN8nDockerTarget = (target) => isN8nSidecar(target) || isN8nSuperGrok(target) || isN8nClaude(target) || isN8nLocalModel(target) || isN8nAssistant(target);
const usesChatgpt = (target) => isN8nSidecar(target) || isCodexChat(target) || target === "codex-chatgpt";

const CHECKING = { icon: "laptop", title: "Checking this computer", text: "Nothing changes yet." };

// Runs a part of a setup behind the working view and shows what stopped it.
async function runSetup(task) {
  if (!startOperation(null, null, { working: CHECKING })) return;
  clearError();
  try {
    await task();
  } catch (error) {
    showSetupProblem(error);
  } finally {
    stopOperation();
  }
}

// A failure that names a setting opens the settings, and an account problem opens the account.
function showSetupProblem(error) {
  const claudeModels = error.param === "claude-models";
  if (namesRejectedField(error) || isN8nLocalModel(state.target)) {
    if (claudeModels) element("more-options").open = true;
    openStep("settings-view");
  } else if (usesChatgpt(state.target) && ["reauthorize", "enable-plan", "manage-usage"].includes(error.recovery)) {
    openStep("sign-in-view");
  } else if (state.view === "dashboard-overview" && !state.dashboardSnapshot?.services.some(isInstalled)) {
    // The start page asked for this setup. Without anything on Home yet, the choice is where it goes on.
    openChooser();
  }
  showError(error, claudeModels ? [element("claude-models")] : []);
}

async function requireDocker(resume) {
  const status = await readDockerStatus();
  if (state.dockerAvailable || state.preview) return true;
  showDockerView(resume, status);
  return false;
}

// From a tile, a row on Home or the start page to the first question that only the person can answer.
async function startSetup(target) {
  if (state.operationBusy) return;
  state.dashboardGeneration += 1;
  clearDashboardStaleTimer();
  clearError();
  invalidatePlan();
  state.target = target;
  state.signedInNow = false;
  // Set up again keeps the port that apps here already use.
  const endpoint = state.dashboardSnapshot?.services.find((service) => service.target === target)?.snapshot?.endpoint;
  element("local-port").value = endpoint ? new URL(endpoint).port : isGrokBuild(target) ? "14502" : isCodexChat(target) ? "14501" : "14500";
  await runSetup(async () => {
    if (!await requireDocker(() => { void startSetup(target); })) return;
    if (isN8nStack(target) && state.localN8nStackState !== null) {
      showN8nState(state.localN8nStackState);
      return;
    }
    if (isN8nDockerTarget(target) && !state.preview && !await findN8n()) return;
    await continueSetup();
  });
}

async function continueSetup() {
  if (!usesChatgpt(state.target)) {
    await requestPlan();
    return;
  }
  openStep("sign-in-view");
  await siwc.load();
  syncAccount();
}

// Relmio picks the n8n by itself when it made one or when only one runs. It asks when it cannot tell.
async function findN8n() {
  showWorking({ ...CHECKING, icon: "workflow", title: "Looking for your n8n" });
  await discoverN8n();
  const container = selectedN8n();
  if (!container) {
    showN8nState(state.n8nContainers.length > 0 ? "choose"
      : ["stopped", "partial"].includes(state.localN8nStackState) ? state.localN8nStackState : "missing");
  } else if (assistantAlreadyInstalled()) showN8nState("assistant");
  else if (!element("n8n-network").value) showN8nState("network");
  else return true;
  return false;
}

const N8N_STATES = Object.freeze({
  choose: { icon: "workflow", title: "Which n8n?" },
  missing: { icon: "workflow", title: "No n8n found", text: "Relmio looks for n8n that runs in Docker on this computer.", label: "Set up n8n", run: () => startSetup("local-n8n-stack") },
  stopped: { icon: "power", tone: "warning", title: "Your n8n is stopped", text: "Relmio can start it and go on.", label: "Start n8n", run: () => resumeN8n() },
  partial: { icon: "wrench", tone: "warning", title: "Your n8n needs a repair", text: "An earlier setup of n8n did not finish.", label: "Show steps", run: () => enterDashboardView() },
  network: { icon: "network", tone: "warning", title: "Relmio can't reach this n8n", text: "It has no private network that Relmio can join.", label: "Set up n8n", run: () => startSetup("local-n8n-stack") },
  assistant: { icon: "check", tone: "success", title: "The tools are already there", text: "This n8n got its Assistant tools during setup.", label: "Home", run: () => enterDashboardView() },
  healthy: { icon: "check", tone: "success", title: "n8n is already here", text: "Relmio set it up before.", label: "Home", run: () => enterDashboardView() },
  unavailable: { icon: "alert", tone: "danger", title: "Relmio can't check its n8n", text: "An earlier n8n is here, but Relmio could not read it. It will not guess or change it.", label: "Home", run: () => enterDashboardView() },
});

function showN8nState(name) {
  const { icon, tone, title, text = "", label } = N8N_STATES[name];
  state.n8nState = name;
  const choose = name === "choose";
  const box = element("n8n-state");
  box.toggleAttribute("data-plain", choose);
  if (tone) box.dataset.tone = tone;
  else delete box.dataset.tone;
  element("n8n-icon").className = `rm-icon rm-icon--${icon}`;
  element("n8n-title").textContent = title;
  element("n8n-text").textContent = text;
  element("n8n-choices").replaceChildren(...(choose ? state.n8nContainers.map(n8nTile) : []));
  element("n8n-action").hidden = choose;
  element("n8n-action").textContent = label ?? "";
  element("n8n-discovery-refresh").hidden = !["choose", "missing", "network"].includes(name);
  openStep("n8n-view");
}

function n8nTile(container) {
  const { containerId, n8nVersion } = container;
  const icon = node("span", "rm-choice__icon", iconNode("workflow"));
  icon.setAttribute("aria-hidden", "true");
  const tile = node("button", "rm-choice rm-choice--tile", icon,
    node("span", "rm-choice__title", n8nName(container)), node("span", "rm-choice__text", n8nVersion ? `n8n ${n8nVersion}` : "Running"));
  tile.type = "button";
  tile.addEventListener("click", () => {
    element("n8n-container").value = containerId;
    element("n8n-network").value = "";
    renderSidecarNetworkOptions();
    if (assistantAlreadyInstalled()) showN8nState("assistant");
    else if (!element("n8n-network").value) showN8nState("network");
    else void runSetup(continueSetup);
  });
  return tile;
}
element("n8n-action").addEventListener("click", () => { void N8N_STATES[state.n8nState].run(); });
element("n8n-discovery-refresh").addEventListener("click", () => { void startSetup(state.target); });

function assistantModeLabel(mode) {
  return mode === "sandbox-with-searxng"
    ? "Code Sandbox + SearXNG"
    : mode === "sandbox"
      ? "Code Sandbox"
      : "Off";
}

function setSelectOptions(select, options, emptyLabel) {
  const currentValue = select.value;
  select.replaceChildren(...(options.length ? options : [{ label: emptyLabel, value: "" }]).map(({ label, value }) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    return option;
  }));
  select.value = options.some(({ value }) => value === currentValue) ? currentValue : "";
}

function isAssistantNetwork(networkName) {
  return (
    networkName === "assistant-shared" ||
    networkName.endsWith("_assistant-shared")
  );
}

function isNgrokEdgeNetwork(networkName) {
  return networkName === "edge" || networkName.endsWith("_edge");
}

function networkPriority(network) {
  if (isAssistantNetwork(network.networkName)) return 0;
  if (isNgrokEdgeNetwork(network.networkName)) return 2;
  return 1;
}

function networkOptionLabel(network, container) {
  const recommended = "Recommended, private Assistant network";
  // A Relmio-created n8n names its main network <project>_edge even without ngrok, and that is the
  // one to recommend; its Assistant network belongs to the stack's own Code Sandbox.
  if (container?.managedStack) {
    if (network.networkName === container.recommendedNetwork) return `${network.networkName}, recommended for this n8n`;
    if (isAssistantNetwork(network.networkName)) return `${network.networkName}, Code Sandbox network`;
  }
  if (isAssistantNetwork(network.networkName)) {
    return `${recommended}, ${network.networkName}`;
  }
  if (isNgrokEdgeNetwork(network.networkName)) {
    return `${network.networkName}, also contains ngrok`;
  }
  return network.disposable
    ? `${network.networkName}, disposable test network`
    : network.networkName;
}

// The n8n that Relmio made has a long technical name, so it goes by what it is.
const n8nName = ({ containerName, managedStack }) => managedStack ? "Your n8n from Relmio" : containerName;

const selectedN8n = () => state.n8nContainers.find(({ containerId }) => containerId === element("n8n-container").value) ?? null;

// Relmio's own n8n, as its install or the last check described it.
const relmioStack = () => state.installedStack ??
  state.dashboardSnapshot?.services.find(({ kind }) => kind === "n8n-stack")?.snapshot ?? null;

function selectedManagedStack() {
  const selected = selectedN8n();
  if (!selected?.managedStack) return null;
  const stack = relmioStack();
  return stack?.n8nContainerName === selected.containerName ? stack : null;
}

function assistantAlreadyInstalled() {
  const stack = selectedManagedStack();
  return Boolean(isN8nAssistant(state.target) && stack && stack.assistantMode !== "disabled");
}

// Lists the networks of the chosen n8n and picks the best one: the one Relmio recommends for its own
// n8n, else the private Assistant network, else any other before one that also holds ngrok.
function renderSidecarNetworkOptions() {
  const container = selectedN8n();
  const select = element("n8n-network");
  const networks = [...(container?.networks ?? [])].sort(
    (left, right) =>
      networkPriority(left) - networkPriority(right) ||
      left.networkName.localeCompare(right.networkName),
  );
  setSelectOptions(select, networks.map((network) => ({
    label: networkOptionLabel(network, container),
    value: network.dockerNetworkId,
  })), "No network found");
  if (!select.value && networks.length > 0) {
    const recommended = networks.find(({ networkName }) => networkName === (state.stackAddonPrefill?.networkName ?? container.recommendedNetwork));
    select.value = (recommended ?? networks[0]).dockerNetworkId;
  }
  renderN8nDiscoveryDetail(container);
  invalidatePlan();
  syncControls();
}

// Why local discovery left a network out, in words for this computer.
const LOCAL_NETWORK_REASONS = Object.freeze({
  "default-bridge": "Docker's default bridge, where containers cannot find each other by name",
  host: "the host network, which has no container names",
  none: "no network at all",
  internal: "an internal network with no internet access",
  "not-local-bridge": "not a local bridge network",
  unverified: "Relmio could not check it",
});

// The networks the selected n8n uses that were left out and why, or, when no n8n runs, the stopped or
// custom-image containers Relmio found instead. Names reach the page as text only.
function renderN8nDiscoveryDetail(container) {
  const rejected = container?.rejectedNetworks ?? [];
  const candidates = container || state.n8nContainers.length > 0 ? [] : state.n8nCandidates;
  const states = { paused: "paused", restarting: "restarting", removing: "being removed", dead: "marked dead", created: "not started" };
  const text = rejected.length > 0
    ? `Not listed: ${rejected.map(({ name, reason }) => `${name}, ${LOCAL_NETWORK_REASONS[reason]}`).join("; ")}.`
    : candidates.map(({ name, image, reason, state }) => reason === "stopped"
      ? `${name} is ${Object.hasOwn(states, state) ? states[state] : "stopped"}. ${containerAdvice(state)} Then press Check again.`
      : `${name} uses a custom image, ${image}. Relmio lists containers from the official n8n image only.`).join(" ");
  element("n8n-discovery-detail").textContent = text;
  element("n8n-discovery").hidden = text === "";
  // What was found instead helps more than a closed section.
  element("n8n-discovery").open = candidates.length > 0;
}

function validateN8nDiscovery(result) {
  if (!result || !Array.isArray(result.containers)) {
    throw new Error("The local wizard returned unexpected n8n discovery data.");
  }
  return result.containers.map((container) => {
    if (
      typeof container.containerId !== "string" ||
      typeof container.containerName !== "string" ||
      typeof container.image !== "string" ||
      !Array.isArray(container.networks) ||
      (container.managedStack !== undefined && typeof container.managedStack !== "boolean") ||
      (container.managedStack === true && typeof container.recommendedNetwork !== "string")
    ) {
      throw new Error("The local wizard returned unexpected n8n discovery data.");
    }
    return {
      containerId: container.containerId,
      containerName: container.containerName,
      image: container.image,
      managedStack: container.managedStack === true,
      recommendedNetwork: container.recommendedNetwork ?? null,
      n8nVersion: container.n8nVersion ?? null,
      networks: container.networks.map((network) => {
        if (
          typeof network.dockerNetworkId !== "string" ||
          typeof network.networkName !== "string"
        ) {
          throw new Error("The local wizard returned unexpected n8n discovery data.");
        }
        return {
          dockerNetworkId: network.dockerNetworkId,
          networkName: network.networkName,
          disposable: network.disposable === true,
        };
      }),
      // Explanations only: an older server sends none, and an entry outside the known reasons is left out.
      rejectedNetworks: (Array.isArray(container.rejectedNetworks) ? container.rejectedNetworks : [])
        .filter((network) => isSafeDockerDisplayName(network?.name) && Object.hasOwn(LOCAL_NETWORK_REASONS, network.reason ?? ""))
        .map(({ name, reason }) => ({ name, reason })),
    };
  });
}

// Stopped or custom-image n8n containers that explain an empty list. They are never selectable.
function validateN8nCandidates(result) {
  return (Array.isArray(result?.candidates) ? result.candidates : [])
    .filter((candidate) => isSafeDockerDisplayName(candidate?.name) && ["stopped", "derived-image"].includes(candidate.reason) &&
      typeof candidate.image === "string" && candidate.image.length > 0 && candidate.image.length <= 255)
    .slice(0, 3)
    .map(({ name, image, reason, state }) => ({ name, image, reason, state }));
}

function hasExactKeys(value, expectedNames) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === expectedNames.length &&
    expectedNames.every((name) => Object.hasOwn(value, name))
  );
}

function isSafeAssistantUrl(value, prefix) {
  return typeof value === "string" &&
    new RegExp(`^http://${prefix}-[a-f0-9]{32}:8080$`, "u").test(value);
}

function isSafeDockerDisplayName(value) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9_.-]*$/u.test(value);
}

// Reads the running n8n containers, without changing Docker, and picks the one this setup is for.
async function discoverN8n() {
  const result = await api("/api/local/n8n/discover");
  state.n8nContainers = validateN8nDiscovery(result);
  state.n8nCandidates = validateN8nCandidates(result);
  const select = element("n8n-container");
  setSelectOptions(select, state.n8nContainers.map((container) => ({
    label: container.n8nVersion ? `${n8nName(container)}, n8n ${container.n8nVersion}` : n8nName(container),
    value: container.containerId,
  })), "No running n8n found");
  const { stackAddonPrefill: made } = state;
  const managed = state.n8nContainers.find(({ managedStack, containerName }) => managedStack && (!made || containerName === made.n8nContainerName));
  const only = !made && state.n8nContainers.length === 1 ? state.n8nContainers[0] : null;
  if (made || !select.value) select.value = (managed ?? only)?.containerId ?? "";
  renderSidecarNetworkOptions();
}

function validateLocalN8nStackCredentials() {
  const ngrokAuthtoken = element("ngrok-authtoken");
  const basicAuthUsername = element("ngrok-basic-auth-username");
  const basicAuthPassword = element("ngrok-basic-auth-password");
  const validations = [
    {
      input: ngrokAuthtoken,
      valid:
        ngrokAuthtoken.value.length >= 8 &&
        ngrokAuthtoken.value.length <= 512 &&
        !/\s/u.test(ngrokAuthtoken.value) &&
        !/^ngrok(?:\.exe)?\s+config\s+add-authtoken\b/iu.test(
          ngrokAuthtoken.value,
        ),
      message: "Paste only the agent token value from ngrok’s “Your Authtoken” or “Authtokens” page (8–512 characters, no whitespace), not the ngrok config add-authtoken command or an ngrok API key.",
    },
    {
      input: basicAuthUsername,
      valid: /^[A-Za-z0-9_-]{1,64}$/u.test(basicAuthUsername.value),
      message: "Use 1–64 letters, numbers, hyphens, or underscores.",
    },
    {
      input: basicAuthPassword,
      valid:
        basicAuthPassword.value.length >= 12 &&
        basicAuthPassword.value.length <= 512 &&
        !/[\0\r\n:]/u.test(basicAuthPassword.value),
      message: "Use 12–512 characters without a colon or line break.",
    },
  ];
  let firstInvalidInput = null;
  for (const validation of validations) {
    validation.input.setCustomValidity(validation.valid ? "" : validation.message);
    if (!validation.valid && !firstInvalidInput) {
      firstInvalidInput = validation.input;
    }
  }
  if (firstInvalidInput) {
    firstInvalidInput.reportValidity();
    return false;
  }
  return true;
}

function clearStackSecrets() {
  for (const id of ["ngrok-authtoken", "ngrok-basic-auth-username", "ngrok-basic-auth-password"]) {
    element(id).value = "";
    element(id).setCustomValidity("");
  }
  element("ngrok-basic-auth-password").type = "password";
  element("toggle-ngrok-basic-auth-password").textContent = "Show";
  element("toggle-ngrok-basic-auth-password").setAttribute("aria-pressed", "false");
}

// The settings show only what the chosen setup has. A hidden field is off, so it neither blocks
// Continue nor needs a value.
function renderSettings() {
  const { target } = state;
  const n8n = isN8nDockerTarget(target);
  const stack = isN8nStack(target);
  const publicLink = stack && element("n8n-stack-public-access").checked;
  element("settings-title").textContent = stack ? "How should n8n run?"
    : isN8nLocalModel(target) ? "Which model and n8n?" : n8n ? "Which n8n?" : "Which port?";
  for (const [id, shown] of [
    ["n8n-container-field", n8n], ["n8n-network-field", n8n],
    ["local-model-selector", isN8nLocalModel(target)], ["assistant-search-field", isN8nAssistant(target)],
    ["endpoint-fields", !n8n && !stack], ["claude-n8n-options", isN8nClaude(target)],
    ["n8n-stack-timezone-field", stack], ["n8n-stack-fields", stack], ["ngrok-fields", publicLink],
  ]) {
    const field = element(id);
    field.hidden = !shown;
    for (const input of field.querySelectorAll("input, select")) input.disabled = !shown;
  }
  element("ngrok-hostname").disabled = !publicLink;
  if (!publicLink) element("ngrok-hostname").setCustomValidity("");
  element("more-options").hidden = !n8n && !stack;
  for (const id of ["n8n-container", "n8n-network"]) {
    element(id).disabled = !n8n || !element(id).value && state.n8nContainers.length === 0;
  }
  element("review-button").disabled = !state.dockerAvailable || (n8n &&
    (!element("n8n-container").value || !element("n8n-network").value || assistantAlreadyInstalled()));
}

// The page's own state decides these controls, after the lock let go or an answer changed.
function syncControls() {
  renderSettings();
  element("choose-claude-plan").disabled = state.claudeUnsupported;
  element("claude-platform-note").hidden = !state.claudeUnsupported;
  const publicLink = state.plan?.publicAccess === "ngrok";
  for (const id of ["ngrok-authtoken", "ngrok-basic-auth-username", "ngrok-basic-auth-password"]) element(id).disabled = !publicLink;
  element("installed-siwc-model").disabled = state.modelsLocked;
  updateInstallApproval();
  updateClaudeRenewal();
  for (const [confirm, button] of REMOVAL_CONTROLS) element(button).disabled = !element(confirm).checked;
}

function invalidatePlan() {
  state.planId = null;
  state.plan = null;
  for (const id of ["local-migration-consent", "local-replacement-consent", "local-background-consent",
    "stack-publish-consent", "local-install-images-confirm"]) element(id).checked = false;
  element("install-details").open = false;
  updateInstallApproval();
}

function readClaudeModels() {
  const models = element("claude-models").value.split(",").map(value => value.trim());
  if (!models.length || models.length > 8 || new Set(models).size !== models.length ||
      models.some(model => model.length > 128 || !/^claude-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(model) || model.includes("fable"))) {
    throw Object.assign(new Error("Enter 1 to 8 unique Claude model IDs. Fable models are refused."), { param: "claude-models" });
  }
  return models;
}

function planRequest() {
  const { target } = state;
  if (isN8nStack(target)) {
    const publicLink = element("n8n-stack-public-access").checked;
    return {
      target,
      publicAccess: publicLink ? "ngrok" : "none",
      ...(publicLink ? { ngrokHostname: element("ngrok-hostname").value } : {}),
      n8nPort: element("n8n-stack-port").value,
      timezone: element("n8n-stack-timezone").value,
      assistantMode: element("n8n-stack-assistant-mode").value,
    };
  }
  if (!isN8nDockerTarget(target)) return { target, port: element("local-port").value };
  return {
    target,
    n8nContainerId: element("n8n-container").value,
    dockerNetworkId: element("n8n-network").value,
    ...(isN8nLocalModel(target) ? { modelId: element("local-model-id").value } : {}),
    ...(isN8nClaude(target) ? { models: readClaudeModels() } : {}),
    ...(isN8nAssistant(target) ? { includeSearxng: element("include-local-searxng").checked } : {}),
  };
}

// Asks for the plan. It only reads. The person approves it on the next view.
async function requestPlan() {
  showWorking({ ...CHECKING, icon: "list-checks", title: "Preparing the install" });
  invalidatePlan();
  const request = planRequest();
  if (usesChatgpt(state.target)) {
    const models = await siwc.catalog();
    if (!models.length) throw new Error("No models are listed for this ChatGPT account. Use another account, or try again later.");
    state.catalogLabels = new Map(models.map(({ slug, display_name }) => [slug, display_name]));
  }
  const result = await api("/api/local/plan", { method: "POST", body: request });
  if (typeof result.planId !== "string" || !result.plan || typeof result.plan !== "object" || Array.isArray(result.plan)) {
    throw new Error("The local wizard returned an unexpected plan.");
  }
  acceptPlan(result);
  openStep(isN8nClaude(result.plan.target) ? "claude-review" : result.plan.publicAccess === "ngrok" ? "secrets-view" : "install-panel");
}

const reviewPlan = () => runSetup(requestPlan);

function acceptPlan({ planId, plan }) {
  invalidatePlan();
  renderPlan(plan);
  state.planId = planId;
  state.plan = plan;
  updateInstallApproval();
}

function replaceListItems(container, items) {
  container.replaceChildren(...items.map((text) => node("li", "", text)));
}

function fact({ icon, tone, title, text, change }) {
  const item = node("li", "rm-facts__item", iconTile(icon, tone), node("span", "rm-facts__text", node("strong", "", title), text));
  if (change) {
    const button = node("button", "rm-button rm-button--sm", "Change", node("span", "rm-visually-hidden", ` ${change}`));
    button.type = "button";
    button.addEventListener("click", () => { clearError(); openStep("settings-view"); });
    item.append(button);
  }
  return item;
}

// The plans that n8n uses while nobody is here, so the person allows that before the install.
const BACKGROUND_PLANS = Object.freeze({ "n8n-openai-oauth": "ChatGPT", "n8n-supergrok-oauth": "SuperGrok", "n8n-claude-oauth": "Claude" });

// What the person decides about, one line each. Everything else about the plan is in Details.
function installFacts(plan, { account, managedN8n, migrating, replacing, again }) {
  const { target } = plan;
  const n8n = { icon: "workflow", change: "n8n", ...(managedN8n ? { title: "Your n8n from Relmio", text: "" }
    : { title: plan.n8nContainerName, text: "Relmio adds one small program next to it." }) };
  // Relmio's own n8n also gets the connection. A private model has no key.
  const untouched = managedN8n ? { icon: "shield", tone: "success", title: "Your workflows stay as they are",
    text: `Relmio adds ${isN8nLocalModel(target) ? "the model" : "its key"} to your n8n. No restart, and nothing opens to the internet.` }
    : { icon: "shield", tone: "success", title: "Your n8n stays unchanged", text: "No restart, nothing opens to the internet." };
  const signedIn = account && { icon: "user", title: account.email ?? account.label,
    text: "Your ChatGPT sign-in is stored on this computer. Anyone with admin access or a backup can read it." };
  const local = { text: `At port ${plan.port}, for apps on this computer.`, change: "port" };
  if (isN8nStack(target)) return [
    plan.publicAccess === "ngrok"
      ? { icon: "globe", tone: "warning", title: plan.ngrokPublicUrl, text: "Your public link. It asks for a name and password.", change: "public link" }
      : { icon: "laptop", title: "Only on this computer", text: `Opens at ${plan.localUrl.replace("http://", "")}.`, change: "how n8n runs" },
    { icon: "clock", title: plan.timezone, text: "Time zone for your schedules.", change: "time zone" },
    ...(plan.assistantMode === "disabled" ? [] : [{ icon: "alert", tone: "warning", title: "Assistant tools, for testing only", text: "Their sandbox has full control of this computer." }]),
    { icon: "shield", tone: "success", title: "Everything else stays as it is", text: "Other n8n installs are not touched." },
  ];
  // Another n8n needs the new key of a replaced connection, so nothing is said to stay unchanged.
  if (isN8nSidecar(target)) return [n8n, signedIn, ...(!managedN8n && (migrating || replacing) ? [] : [untouched])];
  if (isN8nSuperGrok(target)) return [n8n,
    { icon: "terminal", title: "You sign in to Grok afterwards", text: "With one command in your terminal." }, untouched];
  if (isN8nClaude(target)) return [n8n,
    { icon: "message", title: "Text only", text: "Not for AI Agent nodes." }, untouched];
  if (isN8nLocalModel(target)) return [n8n,
    { icon: "cpu", title: plan.modelId, text: `${modelGigabytes(plan.expectedDownloadBytes)} to download. Uses up to ${modelGigabytes(plan.memoryBytes)} of memory.`, change: "model" },
    { icon: "alert", tone: "warning", title: "It has no password", text: "Other apps on n8n's private network can use, change or delete this model." }, untouched];
  if (isN8nAssistant(target)) return [n8n,
    { icon: "globe", title: plan.includeSearxng ? "Web search is on" : "Web search is off", text: "Private search for n8n's Assistant.", change: "web search" },
    { icon: "alert", tone: "warning", title: "For testing only", text: "The sandbox has full control of this computer." },
    { icon: "shield", tone: "success", title: "Your n8n stays unchanged", text: "You copy the settings into n8n yourself." }];
  if (isGrokBuild(target)) return [
    { icon: "orbit", title: "Grok on this computer", ...local },
    { icon: "terminal", title: "You sign in to Grok afterwards", text: "With one command in your terminal." },
    again ? { icon: "key", tone: "warning", title: "You get a new key", text: "The old one stops working." }
      : { icon: "key", title: "You get one key", text: "Use it only with this address." }];
  return [
    { icon: "terminal", title: CONNECTIONS[target].name, ...local }, signedIn,
    isCodexChat(target)
      ? { icon: "key", tone: "warning", title: "Keep the key in your own backend", text: "Never put it in a web page." }
      : { icon: "key", tone: "warning", title: "The key is like your ChatGPT password", text: "Give it only to an app you trust." }];
}

// A provider's rules stay in sight wherever its plan is installed, with the details one press away.
const policyNotice = (title, text, href) => ({ icon: "alert", tone: "warning", title,
  text: node("span", "", text, newTabLink(href, "Read about the risk", "rm-link rm-link--standalone")) });

// The full plan, for people who want to check every part of it.
function planDetails(plan, { account, managedN8n, migrating, replacing, again, loopbackExposure }) {
  const { target } = plan;
  if (isN8nStack(target)) {
    const publicLink = plan.publicAccess === "ngrok";
    const privateLabel = loopbackExposure ? "No public URL." : "Private to this computer. No public URL.";
    return {
      context: "New n8n · separate from existing n8n", endpointLabel: "Local n8n URL", endpoint: plan.localUrl,
      protocol: publicLink ? "New local n8n with ngrok Basic Auth" : "Private local n8n",
      auth: publicLink ? "ngrok token plus Basic Auth, entered only at install" : "Local n8n owner account",
      will: ["Create a new Relmio-owned n8n stack at the shown path.", `Bind n8n to ${plan.localUrl} on ${loopbackExposure ? "127.0.0.1" : "this computer only"}.`,
        publicLink ? `Open ${plan.ngrokPublicUrl} only through ngrok with required Basic Auth.` : privateLabel, `Install the selected Assistant mode: ${assistantModeLabel(plan.assistantMode)}.`],
      willNot: ["Find, edit, restart, stop, recreate, or reuse any existing n8n.", "Configure direct publication of the n8n port on your network or the internet.",
        publicLink ? "Show the ngrok token, Basic Auth password, or generated n8n encryption key." : "Create a public URL.", "Add the ChatGPT bridge. Choose that later as a separate option."],
      policy: "Code Sandbox, if selected, uses a privileged runner that can control this whole computer. For production, n8n recommends its sandbox service with Sysbox runners on infrastructure you control, or Daytona if a third party may process workflow data.",
    };
  }
  if (isN8nSidecar(target)) return {
    context: "n8n with ChatGPT sign-in · Responses API on", protocol: "OpenAI-compatible /v1 inside Docker",
    auth: "Verified Relmio SIWC registration; one-time Relmio key is separate",
    will: [
      ...(migrating ? ["Stop only the exact old Relmio sidecar. Keep its old auth volume offline."]
        : replacing ? ["Replace only the signed-out owned sidecar. Keep its old account mapping and history offline."] : []),
      "Transfer one selected, independently authorized registration to a new user-controlled sidecar.",
      "Join the reviewed Docker network and expose port 10531 inside it only.",
      managedN8n ? "Try to add the OpenAI credential to the Relmio-created n8n. If that fails, show the one-time key for manual setup." : "Show a one-time Relmio key for you to enter in n8n.",
      "Let the sidecar keep daily request and token counts on this computer for 31 days, with no prompts or answers.",
    ],
    willNot: [managedN8n ? "Rebuild, restart, stop, or recreate the selected n8n container." : "Edit, rebuild, restart, stop, or recreate the selected n8n container.",
      "Publish port 10531 on this computer or the internet.", "Import old Codex credentials or use a Platform API key."],
    policy: `${managedN8n
      ? "The sidecar owns refresh. Relmio tries to save its Relmio key and base URL in this n8n's credential store. OpenAI tokens stay in the sidecar. Anyone allowed to use this credential can send requests through your sidecar. Use it only for your own approved workflows. Host administrators, Docker users and backups can access stored credentials."
      : migrating ? "The old bridge is stopped only after final approval. Its auth volume stays offline. Copy the new Relmio key into n8n yourself."
        : replacing ? "The old sidecar was signed out before this review. Its mapping stays offline; the new registration gets a separate token owner and Relmio key."
          : "The installed sidecar owns future refreshes. n8n uses the one-time Relmio key you enter yourself. A listed model does not prove a completed workflow."} With the box about background use you authorize this selected ChatGPT account's plan for your own background workflows on this reviewed n8n. Other people's activity must not use your plan. An uncertain installation requires owner inspection before use.`,
  };
  if (isN8nLocalModel(target)) return {
    context: "Local model · Chat Completions", protocol: "Chat Completions /v1 inside Docker", auth: "None. n8n's API key is an ignored placeholder.",
    will: ["Start the pinned private model runtime on the selected n8n Docker network.", `Download ${plan.modelId} into its owned cache. The download can continue after you leave this page.`, "Check model identity and one bounded inference request before reporting ready. That check does not prove every workflow.", ...(managedN8n ? ["Add an OpenAI credential to the Relmio-created n8n."] : [])],
    willNot: ["Read a ChatGPT credential or provider key. There is no cloud fallback.", managedN8n ? "Restart the selected n8n container or change its network." : "Change the selected n8n container or its network.", "Publish the model on a host port, tunnel, or your network."],
    policy: "Other containers on the selected network can reach the model API and the runtime management API. They have no login. A failed download keeps the cache. Deleting it later needs a separate confirmation. CPU answers can be slow. This does not install Assistant tools.",
  };
  if (isN8nClaude(target)) return {
    context: "Claude for n8n · Experimental · Chat Completions", protocol: "Text-only Chat Completions inside Docker",
    auth: "Official terminal sign-in; separate one-time Relmio key",
    will: ["Build only the pinned Claude companion and private login volume.", "Join the selected Docker network without publishing any host port.", "Write approval only after final confirmation; approval expires within 7 days.", managedN8n ? "Add its OpenAI credential to this Relmio-created n8n." : "Show the Relmio key once for manual n8n setup."],
    willNot: ["Restart, rebuild, stop or recreate n8n.", "Read, copy or transmit your Claude login or paste code.", "Enable tools, Responses API, AI Agent or n8n AI Assistant."],
    policy: "",
  };
  if (isN8nSuperGrok(target)) return {
    context: "SuperGrok for n8n · Chat Completions", protocol: "Chat Completions /v1 inside Docker", auth: "Official Grok CLI sign-in; Relmio key shown once",
    will: ["Create the new SuperGrok sidecar and its private session volume.", "Join the selected Docker network.", "Expose port 14502 only inside that network.", "Check local health. Provider sign-in and model discovery stay separate.", ...(managedN8n ? ["Add an OpenAI credential to the Relmio-created n8n."] : [])],
    willNot: [managedN8n ? "Restart the selected n8n container or change its network." : "Change the selected n8n container or its network.", "Publish port 14502 on this computer, your network, ngrok, or the internet.", "Ask for, show, or store a SuperGrok provider token in this browser.", "Install Code Sandbox or SearXNG."],
    policy: `${managedN8n ? "Relmio tries to add its credential to this n8n. If it fails, copy the one-time key yourself." : "Enter the one-time Relmio key in n8n yourself."} Use http://n8n-supergrok:14502/v1 with Chat Completions. Run relmio grok login --n8n separately, then pick a fresh model. For workflow nodes, turn Use Responses API off and choose From list. For Assistant, enter a discovered model name. For Chat, turn Use Responses API off in Settings > Chat > OpenAI.`,
  };
  if (isN8nAssistant(target)) return {
    context: "Assistant tools · you set the model in n8n", endpointLabel: "Support services", endpoint: plan.includeSearxng ? "Code Sandbox + SearXNG" : "Code Sandbox only",
    protocol: "n8n Assistant companion services", auth: "Model credential is set in n8n, not here",
    will: ["Create the Code Sandbox API, certificate initializer, and privileged Docker-in-Docker runner. The runner can control this whole computer.", plan.includeSearxng ? "Create SearXNG with JSON search on the selected private network." : "Leave web search off. No SearXNG service, settings file, or URL is created.", "Join only the sandbox API and optional SearXNG to the selected Docker network.", "Check health and that no host port is published. A health check does not prove an n8n workflow."],
    willNot: ["Change the selected n8n container or its network.", "Publish sandbox, runner, or SearXNG ports on this computer, your network, ngrok, or the internet.", "Store a model-provider credential for n8n.", "Apply the returned n8n settings or restart n8n for you."],
    policy: `Relmio installs Code Sandbox ${plan.includeSearxng ? "and private SearXNG" : "without web search"}. Copy the one-time sandbox key and returned ${plan.includeSearxng ? "URLs" : "URL"} into n8n yourself. Any restart is yours. For production, n8n recommends its sandbox service with Sysbox runners on infrastructure you control, or Daytona if a third party may process workflow data.`,
  };
  if (isGrokBuild(target)) return {
    context: "Grok on this computer · sign-in after install", protocol: "SuperGrok Chat Completions: /v1/chat/completions", auth: "Official Grok CLI sign-in",
    will: [...(again ? ["Replace the Grok connection that is on this computer. Its sign-in volume stays."] : []),
      "Build one Docker image for this connection.", "Publish the selected port on 127.0.0.1 only.", "Make a separate one-time Relmio key.", "Keep provider sign-in in a private Docker volume."],
    willNot: ["Configure direct publication on your network or the internet.", "Turn provider sign-in into an API key.", "Change or restart n8n.", "Reuse an existing server deployment."],
    policy: "Official Grok sign-in uses a fresh private session. Relmio exposes Chat Completions for local apps. It does not take API keys, imported tokens, or switch accounts for you. Use the one-time key only with this Relmio endpoint on 127.0.0.1. It is not a Platform API key.",
  };
  const chat = isCodexChat(target);
  return {
    context: `${CONNECTIONS[target].name} · Experimental`, protocol: chat ? "Relmio POST /chat" : "Codex App Server JSON-RPC over WebSocket",
    auth: "Verified Relmio SIWC registration, with separately granted ChatGPT plan use",
    will: [
      ...(migrating ? ["Stop only the attested old Relmio Codex service. Keep its old credential and workspace volumes offline."]
        : replacing ? ["Replace only the signed-out owned Codex service. Keep its old account mapping and history offline."] : []),
      "Transfer one selected SIWC registration to a new Codex runtime.",
      "Bind a separate one-time Relmio key to the selected local port.",
      "Keep the previous account's conversation history separate.",
    ],
    willNot: ["Publish the endpoint outside 127.0.0.1.", "Read personal Codex credentials or silently reuse the old account.", "Change or restart n8n."],
    policy: `${chat
      ? "This key authorizes chat through your signed-in Codex container. Keep it in a trusted local backend. Do not put it in browser code."
      : "Anyone with this key can control Codex in its container, act through your ChatGPT sign-in, and may recover that container's ChatGPT session. Treat it like your ChatGPT password. Give it only to a trusted local app."} ${migrating
      ? "Legacy Codex volumes remain offline after the attested service stops. A new SIWC runtime and client key are created only after separate migration approval."
      : replacing ? "The old signed-out Codex state stays offline. The new registration owns a separate project, history and one-time Relmio key."
        : "Relmio supplies its own verified SIWC token to the Codex app-server child using public Responses. The Relmio key is separate from OAuth."}`,
  };
}

function renderPlan(plan) {
  const { target } = plan;
  const chatgpt = usesChatgpt(target);
  const claude = isN8nClaude(target);
  const localModel = isN8nLocalModel(target);
  const sidecar = isN8nSidecar(target);
  const stack = isN8nStack(target);
  const n8nTarget = isN8nDockerTarget(target);
  const account = chatgpt ? normalizeSiwcAccount(plan.account) : null;
  if (chatgpt && !plan.resumeRequired && (accountUiState(account) !== "plan-active" || account.needsPlanWelcome)) {
    throw new Error("The reviewed ChatGPT account no longer has an enabled plan. Review it again.");
  }
  const migrating = chatgpt && plan.migrationRequired === true;
  if (migrating && (plan.legacyResourcesPreserved !== true ||
      plan.requiresMigrationConsent !== true)) throw new Error("The legacy migration plan is incomplete.");
  const replacing = chatgpt && plan.replacementRequired === true;
  if (replacing && (migrating || plan.oldSessionSignedOut !== true ||
      plan.oldHistoryRetained !== true || plan.requiresReplacementConsent !== true)) {
    throw new Error("The account replacement plan is incomplete.");
  }
  if (localModel) validateLocalModelPlan(plan);
  const about = {
    account, migrating, replacing,
    again: Boolean(state.dashboardSnapshot?.services.some((service) => service.target === target && isInstalled(service))),
    managedN8n: n8nTarget && selectedManagedStack()?.n8nContainerName === plan.n8nContainerName,
    // Docker before 28 lets other computers on the network reach 127.0.0.1 ports. null: not known.
    loopbackExposure: (stack || !n8nTarget) && state.loopbackExposure !== false,
  };

  element("install-title").textContent = stack ? "Ready to install n8n" : "Ready to install";
  element("install-experimental").hidden = !(chatgpt || claude || isGrok(target));
  element("install-problem").hidden = true;
  element("install-review-again").hidden = true;
  element("install-button").hidden = false;
  element("install-facts").replaceChildren(...[...installFacts(plan, about),
    ...(claude ? [policyNotice("Unofficial", "Anthropic's rules may forbid this, and it may stop working. ", "https://relmio.jpfusin.tech/docs/claude-subscription#policy-risk")] : []),
    ...(isGrok(target) ? [policyNotice("SpaceXSI (xAI) has not approved this use.", "", "https://relmio.jpfusin.tech/docs/security#xai-policy-evidence")] : []),
    ...(about.loopbackExposure ? [{ icon: "alert", tone: "warning",
      title: state.loopbackExposure ? "Other computers may reach it" : "Relmio can't tell if it stays private",
      text: "Update Docker to version 28 or later." }] : []),
    ...(n8nTarget ? [{ icon: "alert", tone: "warning", title: "Back up your n8n workflows first.", text: "" }] : []),
  ].map(fact));
  element("local-migration-consent-row").hidden = !migrating;
  element("local-replacement-consent-row").hidden = !replacing;
  element("stack-publish-consent-row").hidden = plan.publicAccess !== "ngrok";
  element("local-background-consent-row").hidden = !BACKGROUND_PLANS[target];
  element("local-background-plan").textContent = BACKGROUND_PLANS[target] ?? "";

  const details = planDetails(plan, about);
  element("review-provider-context").textContent = plan.resumeRequired
    ? `Resume ${plan.staging.installId.slice(0, 12)} · ${plan.staging.stage}` : details.context;
  element("review-endpoint-label").textContent = details.endpointLabel ?? "Endpoint";
  element("review-endpoint").textContent = details.endpoint ?? plan.endpoint;
  element("review-protocol").textContent = details.protocol;
  element("review-auth").textContent = details.auth;
  replaceListItems(element("review-will"), plan.resumeRequired
    ? ["Resume only this ownership-attested installation without deleting its files.", "Keep one refresh owner. If transfer completed, rotate the one-time Relmio key."]
    : details.will);
  replaceListItems(element("review-will-not"), details.willNot);
  element("review-policy").textContent = details.policy;
  element("review-path").textContent = isN8nSuperGrok(target) ? "~/.relmio/local/n8n-supergrok-oauth" : plan.managedPath ?? "Managed by Relmio";
  for (const [id, shown] of [
    ["review-siwc-account-row", chatgpt], ["review-siwc-usage", chatgpt], ["review-browser-row", !n8nTarget && !stack],
    ["review-n8n-row", n8nTarget], ["review-network-row", n8nTarget], ["review-publication-row", n8nTarget],
    ["review-public-url-row", plan.publicAccess === "ngrok"], ["review-assistant-mode-row", stack], ["review-timezone-row", stack],
    ["review-claude-models-row", claude], ["review-claude-version-row", claude], ["review-claude-sha-row", claude], ["review-claude-settings", claude],
    ["review-model-row", localModel], ["review-model-budget-row", localModel], ["review-model-disk-row", localModel], ["review-model-host-row", localModel],
    ["local-model-review-digest-row", localModel], ["local-model-review-context-row", localModel], ["local-model-review-reserve-row", localModel], ["local-model-review-runtime-row", localModel],
    ["local-install-images-row", sidecar], ["review-loopback-warning", about.loopbackExposure],
  ]) element(id).hidden = !shown;
  element("install-details").querySelector("[data-claude-policy]").hidden = !claude;
  if (chatgpt) element("review-siwc-account").textContent = `${account.label}${account.email ? ` (${account.email})` : ""} · ${account.registrationId.slice(-8)}`;
  if (!n8nTarget && !stack) element("review-browser").textContent = isCodexChat(target) ? "No. Trusted local backends and development servers only" : "No. Trusted native local clients only";
  if (n8nTarget) {
    element("review-n8n").textContent = plan.n8nContainerName;
    element("review-network").textContent = plan.networkName;
  }
  if (stack) {
    element("review-public-url").textContent = plan.ngrokPublicUrl ?? "";
    element("review-assistant-mode").textContent = assistantModeLabel(plan.assistantMode);
    element("review-timezone").textContent = plan.timezone;
  }
  element("review-loopback-warning").textContent = state.loopbackExposure
    ? "Docker Engine before 28.0 lets other computers on your local network reach ports published on 127.0.0.1. Update Docker Engine to 28.0 or later."
    : "Relmio could not confirm whether this Docker engine keeps 127.0.0.1 ports private. Docker Engine before 28.0 on Linux lets other computers on your local network reach them.";
  if (claude) {
    for (const input of document.querySelectorAll("[data-claude-review]")) input.checked = false;
    element("claude-review-continue").disabled = true;
    element("review-claude-models").textContent = plan.models.join(", ");
    showClaudeRelease(plan);
    for (const id of ["claude-review-version", "review-claude-version"]) element(id).textContent = `${plan.version} (${plan.arch})`;
    for (const id of ["claude-review-sha", "review-claude-sha"]) element(id).textContent = plan.executableSha256;
  }
  if (localModel) {
    element("local-model-review-id").textContent = plan.modelId;
    element("local-model-review-budget").textContent = `${modelGigabytes(plan.memoryBytes)} memory, ${plan.cpus} CPUs`;
    element("local-model-review-disk").textContent = `${modelGigabytes(plan.expectedDownloadBytes)} download; needs ${modelGigabytes(plan.requiredDiskBytes)} free disk`;
    element("local-model-review-host").textContent = `${modelGigabytes(plan.hostResources.memoryBytes)} memory, ${plan.hostResources.cpus} CPUs, ${modelGigabytes(plan.hostResources.diskAvailableBytes)} free disk`;
    element("local-model-review-digest").textContent = plan.approvedModelDigest;
    element("local-model-review-context").textContent = `${plan.contextTokens} tokens`;
    element("local-model-review-reserve").textContent = `${modelGigabytes(plan.reservedMemoryBytes)} for the OS, n8n and helper`;
    element("local-model-review-runtime").textContent = plan.runtimeImage;
  }
}

function updateInstallApproval() {
  const { plan, planId } = state;
  const claude = isN8nClaude(plan?.target);
  element("claude-review-continue").disabled = !claude || !claudeReviewAccepted("review");
  element("install-button").disabled = !planId || !plan ||
    (Object.hasOwn(BACKGROUND_PLANS, plan.target) && !element("local-background-consent").checked) ||
    (plan.migrationRequired === true && !element("local-migration-consent").checked) ||
    (plan.replacementRequired === true && !element("local-replacement-consent").checked) ||
    (plan.publicAccess === "ngrok" && !element("stack-publish-consent").checked) ||
    (claude && !claudeReviewAccepted("review"));
}
for (const input of document.querySelectorAll('#install-panel .rm-check--boxed input, [data-claude-review]')) {
  input.addEventListener("change", updateInstallApproval);
}

element("sign-in-continue").addEventListener("click", () => { void reviewPlan(); });
element("claude-review-continue").addEventListener("click", () => {
  if (state.operationBusy || !claudeReviewAccepted("review")) return;
  clearError();
  openStep("install-panel");
});
element("secrets-continue").addEventListener("click", () => {
  if (state.operationBusy || !validateLocalN8nStackCredentials()) return;
  clearError();
  openStep("install-panel");
});
element("install-review-again").addEventListener("click", () => { void tryAgain(); });

// ChatGPT, Codex and a private model keep what an install had done before it failed, and the server takes no
// second plan for them. They go on there, as Home does. Everything else is reviewed again with the same choices.
async function tryAgain() {
  const { target } = state;
  let unfinished;
  await runSetup(async () => {
    const snapshot = normalizeDashboardSnapshot(await api("/api/local/dashboard"));
    unfinished = snapshot.services.find((service) => dashboardToWizardTarget(service.target) === target &&
      (service.state === "staged" || connectionStatus(service).action === "retry-model"));
    if (unfinished) state.dashboardSnapshot = snapshot;
    else await requestPlan();
  });
  if (!unfinished) return;
  const { action, row } = connectionStatus(unfinished);
  await runDashboardAction(unfinished, action, row);
}

element("target-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void reviewPlan();
});
// The browser rejects a field (such as a port below 1024) before submit. Like the native bubble it
// replaces, the visible error reports the first rejected field and is linked to it; editing that field
// clears both.
let reportingRejectedField = false;
element("target-form").addEventListener("invalid", (event) => {
  event.preventDefault();
  if (reportingRejectedField) return;
  reportingRejectedField = true;
  window.setTimeout(() => {
    reportingRejectedField = false;
  });
  const field = event.target;
  const section = field.closest("details");
  if (section) section.open = true;
  const label = field.closest(".rm-field")?.querySelector(".rm-field__label")?.textContent.trim() ?? "This field";
  const problem = field.validity.valueMissing
    ? "enter a value."
    : field.type === "number"
      ? `use ${field.min} to ${field.max}.`
      : field.validationMessage;
  showError(new Error(`${label}: ${problem}`), [field]);
}, true);
element("target-form").addEventListener("input", (event) => {
  if (event.target.getAttribute("aria-invalid") === "true") clearError();
});
element("target-form").addEventListener("change", (event) => {
  if (event.target === element("n8n-container")) element("n8n-network").value = "";
  if (["n8n-container", "n8n-network"].includes(event.target.id)) renderSidecarNetworkOptions();
  invalidatePlan();
  renderSettings();
});

for (const id of ["ngrok-authtoken", "ngrok-basic-auth-username", "ngrok-basic-auth-password"]) {
  element(id).addEventListener("input", (event) => {
    event.currentTarget.setCustomValidity("");
  });
}

element("generate-ngrok-basic-auth-password").addEventListener("click", () => {
  clearError();
  try {
    const bytes = new Uint8Array(24);
    globalThis.crypto.getRandomValues(bytes);
    const input = element("ngrok-basic-auth-password");
    input.value = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    input.setCustomValidity("");
    input.focus();
    setMessage("A strong password is in the field. Show it and save it in your password manager.");
  } catch {
    showError(
      new Error("This browser could not make a password. Type one with at least 12 characters and no colon or line break."),
    );
  }
});

element("toggle-ngrok-basic-auth-password").addEventListener("click", (event) => {
  const input = element("ngrok-basic-auth-password");
  const showing = input.type === "text";
  input.type = showing ? "password" : "text";
  event.currentTarget.textContent = showing ? "Show" : "Hide";
  event.currentTarget.setAttribute("aria-pressed", String(!showing));
  input.focus();
});

function modelGigabytes(bytes) {
  return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}

function validateLocalModelPlan(plan) {
  if (!hasExactKeys(plan, [
    "kind", "target", "label", "endpoint", "n8nContainerId", "n8nContainerName",
    "dockerNetworkId", "networkName", "modelId", "catalogRevision", "runtimeImage",
    "approvedModelDigest", "contextTokens",
    "memoryBytes", "cpus", "expectedDownloadBytes", "requiredDiskBytes",
    "reservedMemoryBytes", "hostResources", "managedPath", "hostPublication",
    "authentication", "apiKeyPlaceholder", "responsesApi", "cloudEnabled",
    "experimental", "disposableHarnessWarning",
  ]) ||
    plan.kind !== "n8n-local-model" || plan.target !== "n8n-local-model" ||
    plan.endpoint !== "http://n8n-local-model:11434/v1" ||
    !LOCAL_MODEL_IDS.has(plan.modelId) || !isModelRuntimeForAction(plan.runtimeImage, "install", plan.catalogRevision) ||
    !/^sha256:[a-f0-9]{64}$/u.test(plan.approvedModelDigest) ||
    plan.managedPath !== "~/.relmio/local/n8n-local-model" ||
    plan.hostPublication !== "none" || plan.authentication !== "none" ||
    plan.apiKeyPlaceholder !== "local-only" || plan.responsesApi !== false ||
    plan.cloudEnabled !== false || plan.experimental !== true ||
    typeof plan.disposableHarnessWarning !== "boolean" ||
    !isSafeDockerDisplayName(plan.networkName) ||
    !isSafeDockerDisplayName(plan.n8nContainerName) ||
    !Number.isSafeInteger(plan.contextTokens) || plan.contextTokens <= 0 ||
    !Number.isSafeInteger(plan.memoryBytes) || plan.memoryBytes <= 0 ||
    !Number.isFinite(plan.cpus) || plan.cpus <= 0 ||
    !Number.isSafeInteger(plan.expectedDownloadBytes) || plan.expectedDownloadBytes <= 0 ||
    !Number.isSafeInteger(plan.requiredDiskBytes) || plan.requiredDiskBytes <= 0 ||
    !Number.isSafeInteger(plan.reservedMemoryBytes) || plan.reservedMemoryBytes <= 0 ||
    !hasExactKeys(plan.hostResources, ["memoryBytes", "cpus", "diskAvailableBytes"]) ||
    !Number.isSafeInteger(plan.hostResources.memoryBytes) || plan.hostResources.memoryBytes <= 0 ||
    !Number.isFinite(plan.hostResources.cpus) || plan.hostResources.cpus <= 0 ||
    !Number.isSafeInteger(plan.hostResources.diskAvailableBytes) || plan.hostResources.diskAvailableBytes <= 0) {
    throw new Error("The reviewed local model plan is invalid. Inspect Docker again.");
  }
  return plan;
}

const INSTALLING = Object.freeze({
  "local-n8n-stack": "Installing n8n",
  "n8n-openai-oauth": "Connecting ChatGPT",
  "n8n-supergrok-oauth": "Connecting Grok",
  "n8n-claude-oauth": "Connecting Claude",
  "n8n-local-model": "Installing the model",
  "n8n-ai-assistant": "Installing the tools",
});

// The press on Install, below what it changes on this computer, is the final confirmation.
async function install() {
  const { plan, planId } = state;
  if (state.operationBusy || !plan || !planId || element("install-button").disabled) return;
  const publicLink = plan.publicAccess === "ngrok";
  if (publicLink && !validateLocalN8nStackCredentials()) {
    openStep("secrets-view");
    return;
  }
  const secrets = publicLink ? {
    ngrokAuthtoken: element("ngrok-authtoken").value,
    basicAuthUsername: element("ngrok-basic-auth-username").value,
    basicAuthPassword: element("ngrok-basic-auth-password").value,
  } : {};
  const body = {
    planId,
    confirmed: true,
    ...(isN8nClaude(plan.target) ? { review: readClaudeReview("review") } : {}),
    ...(isN8nSidecar(plan.target) ? { backgroundConsent: element("local-background-consent").checked } : {}),
    ...(plan.migrationRequired ? { migrationConsent: element("local-migration-consent").checked } : {}),
    ...(plan.replacementRequired ? { replacementConsent: element("local-replacement-consent").checked } : {}),
    ...secrets,
  };
  const images = isN8nSidecar(plan.target) && element("local-install-images-confirm").checked;
  if (!startOperation(null, null, { working: { icon: "download", title: INSTALLING[plan.target] ?? `Installing ${CONNECTIONS[plan.target].name}`,
    text: "Usually 1 to 3 minutes. Keep this page open." } })) return;
  // The secrets leave the page with the request, whatever happens to it.
  clearStackSecrets();
  clearError();
  element("install-panel").setAttribute("aria-busy", "true");
  let installed = null;
  try {
    const result = await api("/api/local/install", { method: "POST", body });
    renderInstallResult(result);
    invalidatePlan();
    state.trail = [];
    // A private model is installed only once its download has ended.
    showView(isN8nLocalModel(plan.target) && result.status !== "model-ready" ? "model-view" : "done-view");
    installed = result;
  } catch (error) {
    await showInstallProblem(plan, error);
  } finally {
    for (const name of Object.keys(secrets)) body[name] = undefined;
    element("install-panel").setAttribute("aria-busy", "false");
    stopOperation();
  }
  if (installed && images) await startInstallImages(installed);
}
element("install-button").addEventListener("click", () => { void install(); });

async function showInstallProblem(plan, error) {
  const stack = isN8nStack(plan.target);
  // An answer that was refused halfway leaves no key behind in the hidden result.
  clearDone();
  if (stack && error.managedPartialStack === true) {
    invalidatePlan();
    openManage({ target: plan.target, kind: "n8n-stack", state: "partial", snapshot: null, actions: [] }, "manage-removal");
    element("manage-status").textContent = "n8n did not start. Remove what is left, then set it up again.";
  } else if (stack && error.retryablePlan === true) {
    // The plan is still good. Only the secrets of a public link have to be typed again.
    if (plan.publicAccess === "ngrok") openStep("secrets-view");
    else error.retryablePlan = false;
  } else if (!stack && error.recovery === "resolve-handoff") {
    invalidatePlan();
    await openRepair({ target: plan.target, registrationId: plan.account?.registrationId });
    element("repair-warning").hidden = false;
  } else {
    invalidatePlan();
    if (namesRejectedField(error)) openStep("settings-view");
    else if (usesChatgpt(plan.target) && ["reauthorize", "enable-plan", "manage-usage"].includes(error.recovery)) {
      openStep("sign-in-view");
      await siwc.load({ welcome: false }).catch(() => {});
      syncAccount();
    } else {
      // Nothing the person chose explains this, and the plan is used up. A fresh one keeps every choice.
      if (["none", "fix-request", undefined].includes(error.recovery)) error.errorCode = "install_unconfirmed";
      element("install-title").textContent = "The install did not finish";
      element("install-experimental").hidden = true;
      element("install-problem").hidden = false;
      // What the plan promised to leave alone is not known anymore.
      element("install-facts").replaceChildren();
      for (const id of ["local-migration-consent-row", "local-replacement-consent-row", "stack-publish-consent-row", "local-background-consent-row"]) element(id).hidden = true;
      element("install-button").hidden = true;
      element("install-review-again").hidden = false;
    }
  }
  showError(error);
}

const ASSISTANT_SANDBOX_IMAGE =
  "ghcr.io/n8n-io/n8n-sandbox-service-sandbox:1.1.0@sha256:16f62fb90a4ce61ef74925f62ea76bb11eb2a5598888b7c0651100c7944ed2d8";
const ASSISTANT_N8N_SETTINGS_NOTE =
  "Copy only the returned settings into n8n, then restart n8n yourself. Keep n8n's module settings as they are if the Assistant module is available (n8n 2.35 and later load it by default). If instance-ai is listed in N8N_DISABLED_MODULES, remove it there and restart n8n yourself.";

function assistantSettings(result) {
  return {
    N8N_INSTANCE_AI_SANDBOX_ENABLED: "true",
    N8N_INSTANCE_AI_SANDBOX_PROVIDER: "n8n-sandbox",
    N8N_INSTANCE_AI_SANDBOX_IMAGE: ASSISTANT_SANDBOX_IMAGE,
    N8N_SANDBOX_SERVICE_URL: result.sandboxUrl,
    N8N_SANDBOX_SERVICE_API_KEY: result.sandboxApiKey,
    ...(result.includeSearxng ? { N8N_INSTANCE_AI_SEARXNG_URL: result.searxngUrl } : {}),
  };
}

function validAssistantResult(result) {
  const expected = assistantSettings(result);
  return result.protocol === "n8n-instance-ai-companion" &&
    result.endpoint === result.sandboxUrl &&
    isSafeAssistantUrl(result.sandboxUrl, "relmio-ai-sandbox") &&
    /^[A-Za-z0-9_-]{43}$/u.test(result.sandboxApiKey ?? "") &&
    typeof result.includeSearxng === "boolean" &&
    (result.includeSearxng ? isSafeAssistantUrl(result.searxngUrl, "relmio-ai-searxng") : !Object.hasOwn(result, "searxngUrl")) &&
    result.hostPublication === "none" &&
    result.privilegedRunner === true &&
    result.n8nConfigurationRequired === true &&
    result.credentialShownOnce === true &&
    result.deploymentMode === "installed" &&
    typeof result.networkName === "string" &&
    hasExactKeys(result.n8nSettings, Object.keys(expected)) &&
    Object.entries(expected).every(([name, value]) => result.n8nSettings[name] === value);
}

function validSuperGrokResult(result) {
  return hasExactKeys(result, ["target", "endpoint", "baseUrl", "protocol", "networkName", "n8nContainerName",
    "hostPublication", "clientCredential", "credentialShownOnce", "deploymentMode", "models",
    ...(result.n8nCredential !== undefined ? ["n8nCredential"] : [])]) &&
    result.endpoint === "http://n8n-supergrok:14502/v1" &&
    result.baseUrl === result.endpoint &&
    result.protocol === "openai-chat-completions" &&
    isSafeDockerDisplayName(result.networkName) &&
    isSafeDockerDisplayName(result.n8nContainerName) &&
    result.hostPublication === "none" &&
    /^[A-Za-z0-9_-]{32,256}$/u.test(result.clientCredential ?? "") &&
    result.credentialShownOnce === true &&
    result.deploymentMode === "installed" &&
    Array.isArray(result.models) &&
    result.models.length === 1 &&
    result.models[0] === "grok-build";
}

function validSidecarResult(result) {
  return result.endpoint === "http://n8n-openai-oauth:10531/v1" &&
    (result.hostPublication === "none" || (result.deploymentMode === "partial" && result.runtimeState === "unknown" &&
      result.hostPublication === "unknown")) &&
    typeof result.networkName === "string" &&
    ["installed", "migrated", "replaced", "partial"].includes(result.deploymentMode) &&
    /^[A-Za-z0-9_-]{32,256}$/u.test(result.clientCredential ?? "") &&
    result.credentialShownOnce === true &&
    Boolean(result.account);
}

function validStackResult(result) {
  return isSafeLocalN8nUrl(result.localUrl) &&
    ["none", "ngrok"].includes(result.publicAccess) &&
    (result.publicAccess === "none" ? result.ngrokPublicUrl === null
      : /^https:\/\/[a-z0-9][a-z0-9.-]*\.[a-z0-9.-]+$/u.test(result.ngrokPublicUrl ?? "")) &&
    isSafeDockerDisplayName(result.n8nContainerName) &&
    isSafeDockerDisplayName(result.networkName) &&
    /^relmio-local-n8n-[a-f0-9]{32}$/u.test(result.projectName ?? "") &&
    Array.isArray(result.containerServices) &&
    Array.isArray(result.networks) &&
    ["disabled", "sandbox", "sandbox-with-searxng"].includes(result.assistantMode) &&
    result.deploymentMode === "new-disposable-stack";
}

function validInstallResult(result) {
  const { target } = result;
  if (isN8nStack(target)) return validStackResult(result);
  if (isN8nAssistant(target)) return validAssistantResult(result);
  if (isN8nSuperGrok(target)) return validSuperGrokResult(result);
  if (usesChatgpt(target) && (!["verified", "unverified"].includes(result.readiness) || !Array.isArray(result.models) ||
      result.models.some((model) => typeof model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u.test(model)))) return false;
  if (isN8nSidecar(target)) return validSidecarResult(result);
  return (usesChatgpt(target) || isGrokBuild(target)) && typeof result.endpoint === "string" && typeof result.clientCredential === "string";
}

// True when Relmio added the credential to its own n8n, so the person only has to pick it there.
// What happened to the credential that Relmio adds to its own n8n. Any other n8n gets none.
function credentialInN8n({ n8nCredential }, name = null) {
  if (n8nCredential === undefined) return null;
  if (!hasExactKeys(n8nCredential, ["state", "name"]) || !["created", "updated", "failed"].includes(n8nCredential.state) ||
      typeof n8nCredential.name !== "string" || n8nCredential.name.length > 128 || (name && n8nCredential.name !== name)) {
    throw new Error("The n8n credential result is invalid.");
  }
  return n8nCredential;
}

// Every element that shows a key, a model or an address exists once. A recipe borrows them, and this
// puts them back, so an old value never stays behind in a closed view.
function clearDone() {
  clearLocalModelPoll();
  element("result-credential-row").querySelector("button").before(element("result-credential"));
  element("recipe-values").append(...["claude-client-key", "claude-copy-key", "recipe-model", "recipe-url", "recipe-placeholder", "installed-siwc-model"].map(element));
  for (const id of ["result-credential", "result-endpoint", "result-n8n-settings", "recipe-model", "recipe-url", "client-warning-text", "done-sign-in-command"]) element(id).textContent = "";
  setClaudeOneTimeKey("");
  element("installed-siwc-model").replaceChildren();
  state.modelsLocked = false;
  for (const id of ["ready-n8n-recipe", "manage-n8n-recipe", "done-recipe", "install-result-list", "ready-install-notes"]) element(id).replaceChildren();
  for (const id of ["done-sign-in", "ready-n8n-recipe", "result-steps", "client-warning", "n8n-stack-addons", "stack-assistant-addon",
    "installed-siwc-model-status", "installed-siwc-plan-badge", "n8n-stack-open-link"]) element(id).hidden = true;
  element("ready-n8n-recipe").removeAttribute("data-key-held");
  element("setup-another-local").hidden = false;
  element("done-home").className = "rm-button rm-button--ghost";
  element("ready-install-details").open = false;
  // The row of the manage view that a fresh install borrowed goes home.
  element("manage-version").after(element("installed-images"));
}

function showDoneState({ title, text = "", tone = "success", icon = "check", plain = false }) {
  const box = element("done-state");
  box.dataset.tone = tone;
  box.toggleAttribute("data-plain", plain);
  element("done-icon").className = `rm-icon rm-icon--${icon}`;
  element("done-title").textContent = title;
  element("done-detail").textContent = text;
  element("done-detail").hidden = !text;
}

function showDoneWarning(...content) {
  element("client-warning-text").replaceChildren(...content);
  element("client-warning").hidden = false;
}

// Returns the note for Details: the same command for a person who has no installed Relmio.
function showDoneSignIn(name, command) {
  element("done-sign-in-title").textContent = `Sign in to ${name} first`;
  element("done-sign-in-command").textContent = command;
  element("done-sign-in").hidden = false;
  return `If you use NPX instead of an installed Relmio command, sign in with: npx --yes --ignore-scripts --maxsockets=1 ${command.replace("relmio", "relmio@latest")}`;
}

function showResultSteps(...ids) {
  for (const row of element("result-steps").children) row.hidden = !ids.includes(row.id);
  element("result-steps").hidden = false;
}

function copyFact(label, value, name) {
  const code = node("code", "", value);
  const button = node("button", "rm-icon-button rm-icon-button--sm", iconNode("copy", "sm"));
  button.type = "button";
  button.setAttribute("aria-label", `Copy ${name}`);
  button.addEventListener("click", () => { void copyValue(value, button, name); });
  return node("div", "", node("dt", "", label), node("dd", "local-copy", code, button));
}

// The steps in n8n. The recipe borrows the one element that shows the key, so nothing copies the secret.
// Its notes and the other setup go into the page's one Details.
function renderReadyRecipe(companion, root = element("ready-n8n-recipe"), more = element("done-recipe")) {
  const claude = companion === "claude";
  const localModel = companion === "local-model";
  const key = element(claude ? "claude-client-key" : localModel ? "recipe-placeholder" : "result-credential");
  const model = element("recipe-model");
  // Without a new key or a known model the steps say so in words, and the elements stay where they are.
  const shown = Boolean(key.textContent);
  root.hidden = false;
  renderConnectRecipe(root, {
    companion,
    version: state.n8nContainers?.find(item => item.containerId === element("n8n-container").value)?.n8nVersion,
    key: shown ? key : undefined,
    keyButton: claude && shown ? element("claude-copy-key") : undefined,
    model: model.textContent ? model : undefined,
    modelPicker: companion === "chatgpt" && element("installed-siwc-model").children.length > 1 ? element("installed-siwc-model") : undefined,
    url: localModel ? element("recipe-url") : undefined,
    more,
    announce: setMessage,
  });
}

// With the credential already in n8n, the steps are only a fallback, so they wait in Details.
function showConnected({ companion, name, credential, text }) {
  if (!credential || credential.state === "failed") {
    showDoneState({ title: "Now connect n8n", plain: true });
    renderReadyRecipe(companion);
    // Relmio could not confirm what it did, so a second credential would only confuse.
    if (credential) showDoneWarning(`Look in n8n first. It may have "${credential.name}" already.`);
    return;
  }
  showDoneState({ title: `${name} is ready in n8n`, text: text ?? `In n8n, pick "${credential.name}" in the OpenAI node.` });
  const recipe = node("section", "local-fields");
  const more = node("div", "local-fields");
  element("done-recipe").replaceChildren(node("p", "", "Relmio added the key to n8n. If it is missing there, add it yourself:"), recipe, more);
  renderReadyRecipe(companion, recipe, more);
  showOpenN8n(state.installedStack?.localUrl ?? openN8nUrl(state.dashboardSnapshot?.services.find(({ kind }) => kind === "n8n-stack")));
}

function showOpenN8n(url) {
  const link = element("n8n-stack-open-link");
  link.hidden = !url;
  if (url) link.href = url;
}

function verifiedSiwcInstall(result) {
  return result.readiness === "verified" && result.runtimeState === "running" &&
    !result.finalizationFailure && result.deploymentMode !== "partial";
}

function renderInstallResult(result) {
  clearDone();
  resetManageView();
  const { target } = result;
  if (isN8nClaude(target)) renderClaudeInstallResult(result);
  else if (isN8nLocalModel(target)) {
    state.modelCredential = credentialInN8n(result);
    renderLocalModelStatus(result);
  } else {
    if (!validInstallResult(result)) throw new Error("The local installer returned an unexpected response.");
    renderConnectionResult(result);
  }
  state.installedTarget = target;
  state.installedNow.add(target);
}

function renderConnectionResult(result) {
  const { target } = result;
  const facts = element("install-result-list");
  const notes = [];
  if (isN8nDockerTarget(target)) {
    facts.append(factRow("n8n container", result.n8nContainerName ?? state.plan?.n8nContainerName ?? "Selected n8n container"),
      factRow("Docker network", result.networkName), factRow("Host publication", result.hostPublication === "unknown" ? "unknown" : "None"),
      factRow("Deployment mode", result.deploymentMode));
  }
  if (isN8nStack(target)) renderStackResult(result, facts, notes);
  else if (isN8nAssistant(target)) {
    showDoneState({ title: "Now set up n8n", plain: true });
    element("result-n8n-settings").textContent = Object.entries(assistantSettings(result)).map(([name, value]) => `${name}=${value}`).join("\n");
    showResultSteps("result-n8n-settings-row", "result-restart-row");
    facts.append(copyFact("Sandbox Service URL", result.sandboxUrl, "sandbox URL"));
    if (result.includeSearxng) facts.append(copyFact("SearXNG URL", result.searxngUrl, "SearXNG URL"));
    notes.push(ASSISTANT_N8N_SETTINGS_NOTE, result.includeSearxng ? "Code Sandbox and SearXNG were checked." : "Code Sandbox was checked. SearXNG was not installed.",
      "No host port is published. The sandbox can control this whole computer, because its runner is privileged. For production, n8n recommends its sandbox service with Sysbox runners on infrastructure you control, or Daytona if a third party may process workflow data.");
  } else if (isN8nSuperGrok(target)) {
    element("result-credential").textContent = result.clientCredential;
    element("recipe-model").textContent = result.models[0];
    showConnected({ companion: "supergrok", name: "Grok", credential: credentialInN8n(result),
      text: "One thing is left: sign in to Grok." });
    notes.push(showDoneSignIn("Grok", "relmio grok login --n8n"),
      "No host port is published. Finish Grok sign-in before running a workflow. Sign out with relmio grok logout --n8n.");
  } else if (isGrokBuild(target)) {
    element("result-credential").textContent = result.clientCredential;
    element("result-endpoint").textContent = result.endpoint;
    showDoneState({ title: "Now connect your app", plain: true });
    showResultSteps("result-credential-row", "result-endpoint-row");
    notes.push(showDoneSignIn("Grok", "relmio grok login"),
      "Use the one-time key only with this Relmio endpoint. Sign-in stays in its private runtime. This binds to 127.0.0.1. A private Docker connection for n8n is a separate reviewed setup.");
  } else renderChatgptResult(result, facts, notes);
  replaceListItems(element("ready-install-notes"), notes);
}

function renderStackResult(result, facts, notes) {
  const publicLink = result.publicAccess === "ngrok";
  state.installedStack = result;
  state.localN8nStackState = "healthy";
  showDoneState({ title: "Your n8n is ready", text: "Make your n8n login when it opens for the first time.", icon: "workflow" });
  showOpenN8n(result.localUrl);
  element("setup-another-local").hidden = true;
  element("n8n-stack-addons").hidden = false;
  element("stack-assistant-addon").hidden = result.assistantMode !== "disabled";
  facts.append(copyFact("Local n8n URL", result.localUrl, "local n8n URL"),
    ...(publicLink ? [copyFact("Public ngrok URL", result.ngrokPublicUrl, "public link")] : []),
    factRow("Assistant tools", assistantModeLabel(result.assistantMode)), factRow("n8n container", result.n8nContainerName),
    factRow("Docker network", result.networkName), factRow("Host publication", result.hostPublication));
  if (publicLink) {
    showDoneWarning("Test your public link in a private window. It must ask for the password first.");
    notes.push("Open the public URL in a private window first. It must stay blocked until Basic Auth succeeds.");
  } else notes.push("No public URL or ngrok service was created.");
  notes.push("Export workflows before removing this n8n.");
}

function renderChatgptResult(result, facts, notes) {
  const { target } = result;
  const sidecar = isN8nSidecar(target);
  const account = normalizeSiwcAccount(result.account);
  const uncertain = result.runtimeState !== "running";
  // An unfinished or unchecked install holds the key: save it, but never tell the person to use it yet.
  const held = Boolean(result.finalizationFailure) || uncertain;
  element("result-credential").textContent = result.clientCredential;
  element("recipe-model").textContent = result.models[0] ?? "";
  element("installed-siwc-model").replaceChildren(...result.models.map((slug) => {
    const option = document.createElement("option");
    option.value = slug;
    option.textContent = state.catalogLabels.get(slug) ?? slug;
    return option;
  }));
  state.modelsLocked = held || result.models.length === 0;
  state.installedOwner = { target, registrationId: account.registrationId, account, serviceState: held ? "partial" : "healthy",
    snapshot: { registrationId: account.registrationId, migrationRequired: false, auth: { configured: !held && account.planEnabled, account } } };
  facts.append(factRow("ChatGPT account", `${account.label}${account.email ? ` (${account.email})` : ""} · ${account.registrationId.slice(-8)}`),
    ...(result.models.length && !sidecar ? [factRow("Models", result.models.join(", "))] : []));

  if (held) {
    showDoneState({ title: "Save your key first", tone: "warning", icon: "alert",
      text: `${result.finalizationFailure ? "The setup did not finish." : "Relmio could not check the connection."} Don't use the key until Home shows it as working.` });
    if (sidecar) {
      element("ready-n8n-recipe").toggleAttribute("data-key-held", true);
      renderReadyRecipe("chatgpt", element("ready-n8n-recipe"), node("div"));
    } else showResultSteps("result-credential-row");
    element("done-home").className = "rm-button rm-button--primary rm-push";
    element("setup-another-local").hidden = true;
    notes.push(result.finalizationFailure
      ? "The installation owns the account, but finalization did not finish. Review the installed target again before you use the key."
      : `The installation owns the account, but its runtime${result.hostPublication === "unknown" ? " and host publication" : ""} could not be verified. Inspect the owned service before you use the key.`);
  } else if (sidecar) {
    showConnected({ companion: "chatgpt", name: "ChatGPT", credential: credentialInN8n(result) });
    notes.push("No Code Sandbox or SearXNG is installed with this connection.");
  } else {
    element("result-endpoint").textContent = result.endpoint;
    showDoneState({ title: "Now connect your app", plain: true });
    showResultSteps("result-credential-row", "result-endpoint-row");
    notes.push(isCodexChat(target)
      ? "Experimental Chat Adapter. It uses POST /chat, has no browser CORS, and is not OpenAI /v1. Use this key only as a Bearer token from a trusted local backend. It is not a Platform API key. To try it, open Manage on Home, then Test."
      : "Experimental WebSocket. Not for production. This key is not a Platform API key. Treat it like your ChatGPT password. The client can control the container and may recover its ChatGPT session. It must speak Codex App Server JSON-RPC over WebSocket.");
  }
  element("installed-siwc-plan-badge").hidden = held || accountUiState(account) !== "plan-active";
  const failure = result.finalizationFailure ?? result.runtimeFailure ?? result.catalogFailure;
  if (failure) {
    const error = siwcErrorFromResponse(failure, failure.status ?? 502);
    showDoneWarning(siwcErrorText(error), ...(error.recovery === "manage-usage"
      ? [" ", newTabLink("https://chatgpt.com/settings/usage", "Manage usage", "rm-link")] : []));
  } else if (!held && result.readiness !== "verified") showDoneWarning("Relmio could not check the models yet.");
  const status = element("installed-siwc-model-status");
  status.hidden = false;
  status.textContent = held ? "The models were not checked." : result.models.length
    ? "A listed model can still fail or hit a usage limit." : "No models listed. Access is unverified.";
}

element("installed-siwc-model").addEventListener("change", () => {
  element("recipe-model").textContent = element("installed-siwc-model").value;
});

element("setup-another-local").addEventListener("click", () => openChooser());
for (const button of document.querySelectorAll("[data-stack-addon]")) {
  button.addEventListener("click", () => {
    const { installedStack } = state;
    if (!installedStack || state.operationBusy) return;
    // The new n8n is the one to connect, whatever else runs here.
    state.stackAddonPrefill = installedStack;
    if (button.dataset.stackAddon === "n8n-claude-oauth") void openClaudeChoice();
    else void startSetup(button.dataset.stackAddon);
  });
}

// The wizard runs on 127.0.0.1, a secure context, so the Clipboard API is the
// normal path. The fallback briefly focuses a visually hidden (not
// aria-hidden) field, then returns focus to the copy button.
async function copyText(value, trigger) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Try the selection fallback below.
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.readOnly = true;
  textarea.className = "rm-visually-hidden";
  let copied = false;
  try {
    document.body.append(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    textarea.remove();
    trigger?.focus?.({ preventScroll: true });
  }
  // A generic message avoids repeating sensitive copied values.
  if (!copied) throw new Error("The browser refused clipboard access.");
}

async function copyValue(value, button, name) {
  clearError();
  try {
    if (!value) throw new Error("No displayed value is available to copy.");
    await copyText(value, button);
    flashCopied(button);
    setMessage(`${name} copied.`);
  } catch {
    showError(new Error(`Copy failed. Select the ${name} manually.`));
  }
}
for (const button of document.querySelectorAll("[data-copy-target]")) {
  button.addEventListener("click", () => {
    void copyValue(element(button.dataset.copyTarget).textContent, button, button.dataset.copyLabel);
  });
}

// A finished change: what happened, and Home as the next step.
function showResult({ title, text = "", tone = "success", icon = "check" }) {
  element("result-state").dataset.tone = tone;
  element("result-icon").className = `rm-icon rm-icon--${icon}`;
  element("result-title").textContent = title;
  element("result-text").textContent = text;
  showView("result-view");
}

function resetManageView() {
  state.managed = null;
  state.installedOwner = null;
  clearChatTesterState();
  for (const row of document.querySelectorAll("#manage-rows > details")) {
    row.hidden = true;
    row.open = false;
  }
  for (const block of document.querySelectorAll("[data-removal]")) block.hidden = true;
  for (const [confirm, button] of REMOVAL_CONTROLS) {
    element(confirm).checked = false;
    element(button).disabled = true;
  }
  element("claude-keep-login").checked = false;
  element("claude-probe-key").value = "";
  element("rotated-credential").textContent = "";
  element("rotated-credential-row").hidden = true;
  element("rotated-credential-note").textContent = "Make a new key if you lost it. The old key stops working once the new one works.";
  element("assistant-searxng-edit-status").textContent = "Starts only the SearXNG search service beside your Assistant tools. The sandbox key and n8n stay as they are.";
  element("assistant-searxng-edit-row").hidden = true;
  element("assistant-searxng-edit-settings").textContent = "";
  element("manage-removal-blocked").hidden = true;
  element("manage-status").textContent = "";
  renderInstalledImages(null, false);
}

// Everything about one connection: rows with a name and a current value, one open at a time.
function openManage(service, openRow = null) {
  const { target, kind, snapshot, state: serviceState, actions } = service;
  const wizardTarget = dashboardToWizardTarget(target);
  const status = connectionStatus(service);
  clearDone();
  resetManageView();
  clearDashboardStaleTimer();
  state.managed = service;
  state.installedTarget = wizardTarget;
  element("manage-title").textContent = `Manage ${CONNECTIONS[target].name}`;
  element("manage-status").textContent = status.text;
  element("manage-claude-notice").hidden = kind !== "n8n-claude";

  const row = (id, shown) => { element(id).hidden = !shown; };
  const healthy = serviceState === "healthy";
  const outdated = Boolean(snapshot?.securityRebuild) && !snapshot.runtimeUpdateAvailable;
  if (hasAccountRow(snapshot)) renderAccountRow(service);
  renderVersionRow(service);
  renderInstalledImages(null, kind === "n8n-oauth-bridge" && healthy && snapshot.auth.account?.ownership === "owned");
  if (kind === "n8n-claude" && snapshot) renderClaudeManagement(snapshot);
  if (kind === "n8n-local-model" && snapshot) {
    row("n8n-local-model-management", true);
    element("local-model-state").textContent = "Checking…";
    element("local-model-detail").textContent = "";
    element("local-model-review-retry").hidden = true;
    void refreshLocalModelStatus().catch(showLocalModelFailure);
  }
  row("grok-sign-in", isGrok(target) && Boolean(snapshot));
  if (isGrok(target)) {
    const suffix = isN8nSuperGrok(target) ? " --n8n" : "";
    element("grok-login-command").textContent = `relmio grok login${suffix}`;
    element("grok-logout-command").textContent = `relmio grok logout${suffix}`;
  }
  const recipe = { "n8n-openai-oauth": "chatgpt", "n8n-supergrok-oauth": "supergrok", "n8n-claude-oauth": "claude" }[target];
  if (recipe && snapshot && !outdated && serviceState !== "legacy") {
    element("recipe-model").textContent = snapshot.models?.[0] ?? "";
    renderManageRecipe(recipe);
  }
  row("credential-rotation-note", actions.includes("rotate-local-capability"));
  const testable = isCodexChat(target) && healthy && snapshot.auth.configured;
  row("chat-tester", testable);
  if (testable) {
    element("chat-tester-endpoint").value = snapshot.endpoint;
    state.installedOwner ??= { target, account: snapshot.auth.account };
  }
  row("n8n-assistant-searxng-edit", kind === "n8n-assistant" && Boolean(snapshot));
  if (kind === "n8n-assistant" && snapshot) {
    const on = snapshot.components.searxng;
    element("assistant-searxng-value").textContent = on ? "On" : "Off";
    element("enable-assistant-searxng-button").hidden = on;
  }
  renderFactsRow(service);
  renderRemovalRow(service);
  showView("manage-view");
  if (openRow && !element(openRow).hidden) {
    element(openRow).open = true;
    element(openRow).querySelector("summary").focus();
  }
}

function renderManageRecipe(companion) {
  const root = element("manage-n8n-recipe");
  const steps = node("div");
  const more = node("div", "local-fields");
  root.replaceChildren(steps, more);
  renderReadyRecipe(companion, steps, more);
  element("manage-n8n-settings").hidden = false;
}

const hasAccountRow = (snapshot) => Boolean(snapshot?.registrationId || snapshot?.migrationRequired || snapshot?.migrationState);

function renderAccountRow(service) {
  const { target, snapshot, state: serviceState } = service;
  const account = snapshot.auth?.account ?? null;
  const mode = accountUiState(account);
  const usable = account?.ownership === "owned" && serviceState === "healthy" && account.session !== "signed-out";
  state.installedOwner = snapshot.registrationId
    ? { target, registrationId: snapshot.registrationId, account, serviceState, snapshot } : null;
  element("local-siwc-owner").hidden = false;
  element("local-siwc-owner-value").textContent = account?.email ?? account?.label
    ?? (serviceState === "stopped" ? "Stopped" : "Not known");
  element("local-siwc-owner-status").textContent = snapshot.migrationRequired
    ? "This sign-in is from an older Relmio and is not a Relmio SIWC registration. Set it up again with a fresh sign-in; old volumes stay offline."
    : serviceState === "stopped" ? "This connection is stopped, for example because plan use was paused."
      : !account ? "Relmio could not verify the account of this installation. Do not send requests; check it with Repair."
        : `${account.label} · ${account.registrationId.slice(-8)}. ${{
          "plan-active": `Using ChatGPT plan.${snapshot.securityRebuild ? " Once paused, it cannot resume until you update it." : ""}`,
          "plan-paused": "Plan use is paused.", reauthorize: "The sign-in has ended.", "signed-out": "Signed out.",
          "identity-only": "Plan use is not allowed yet. Refresh the sign-in and allow it.",
        }[mode] ?? "This installation needs a check."}`;
  for (const [id, shown] of [
    ["local-siwc-inspect", serviceState === "stopped"],
    ["local-siwc-refresh", account?.ownership === "owned" && serviceState === "healthy" && mode !== "plan-paused"],
    ["local-siwc-enable", usable && mode === "plan-paused"],
    ["local-siwc-disable", usable && account.planEnabled],
    ["local-siwc-logout", usable],
    ["local-siwc-repair", serviceState === "partial" && !snapshot.runtimeUpdateAvailable],
    ["local-siwc-replace-note", usable],
  ]) element(id).hidden = !shown;
}

function renderVersionRow(service) {
  const { kind, snapshot, actions, target, update } = service;
  const { n8nUpdateAvailable, runtimeUpdateAvailable, securityRebuild } = snapshot ?? {};
  const missing = securityRebuild
    ? `Misses ${securityRebuild.map((reason) => SECURITY_REBUILD_TEXT[reason]).join(" and ")} security fixes.` : "";
  const stack = kind === "n8n-stack";
  const action = ["upgrade", "upgrade-status", "recover-upgrade"].find((name) => actions.includes(name));
  // Only a ChatGPT connection and n8n have updates here. The others say so once they are too old.
  element("manage-version").hidden = service.state === "legacy" ||
    !(action || securityRebuild || (snapshot && (stack || usesChatgpt(target))));
  element("manage-version-value").textContent = runtimeUpdateAvailable || n8nUpdateAvailable
    ? "Update ready" : securityRebuild ? "Too old" : stack && update ? "Saved copies" : "Up to date";
  element("manage-version-text").textContent = runtimeUpdateAvailable
    ? `${missing || "A new version is ready."} Your sign-in and key stay the same.`
    : securityRebuild ? `${missing} ${SECURITY_REBUILD_STEPS[target]}`
      : stack ? n8nUpdateAvailable ? "A newer n8n with security fixes is ready to install." : "Relmio offers an n8n update here when one is ready."
        : "This connection has the current Relmio version.";
  element("local-siwc-update-start").hidden = !actions.includes("update-chatgpt");
  element("stack-upgrade-open").hidden = !stack || !action;
  element("stack-upgrade-open").textContent = action === "upgrade" ? "Update n8n" : "Updates and copies";
}
element("stack-upgrade-open").addEventListener("click", () => {
  const { actions } = state.managed;
  void showStackUpdate(actions.includes("upgrade") ? "upgrade" : "upgrade-status");
});

function componentNames(components) {
  const labels = { n8n: "n8n", ngrok: "ngrok", codeSandbox: "Code Sandbox", searxng: "SearXNG" };
  return Object.keys(labels).filter((name) => components[name]).map((name) => labels[name]).join(", ") || "None verified";
}

function renderFactsRow(service) {
  const { target, kind, managed, snapshot, state: serviceState } = service;
  const boundary = kind === "endpoint" ? "This computer only"
    : kind === "n8n-stack" ? snapshot?.publicAccess === "ngrok" ? "This computer and a public link" : "This computer only"
      : "Docker network only";
  const address = kind === "n8n-stack" ? snapshot?.localUrl : snapshot?.endpoint;
  const facts = [
    ...(address ? [copyFact("Address", address, "address")] : []),
    ...(snapshot?.endpoints?.ngrokPublic ? [copyFact("Public link", snapshot.endpoints.ngrokPublic, "public link")] : []),
    factRow("State", serviceState), factRow("Boundary", boundary), factRow("Ownership", managed ? "Relmio managed" : "Not attested"),
  ];
  if (state.dashboardSnapshot?.providers.some((provider) => provider.target === target)) {
    facts.push(factRow("Sign-in", "Provider sign-in. Relmio does not inspect it."));
  }
  if (kind === "endpoint") facts.push(factRow("Credential", "Configured; rotate only"));
  if (kind === "n8n-oauth-bridge") facts.push(factRow("Credential", "Server managed; never revealed here"));
  if (["n8n-supergrok", "n8n-claude"].includes(kind)) facts.push(factRow("Relmio key", "Configured; shown only at creation"));
  if (kind === "n8n-assistant") facts.push(factRow("Sandbox credential", "Configured; shown only at creation"));
  if (kind === "n8n-local-model") facts.push(factRow("Sign-in", "None; placeholder ignored"));
  if (snapshot?.model) facts.push(factRow("Model", snapshot.model.id), factRow("Inference", snapshot.model.state === "ready" ? "Verified by generation" : snapshot.model.state));
  if (snapshot?.components) facts.push(factRow("Components", componentNames(snapshot.components)));
  if (snapshot?.assistantMode) facts.push(factRow("Assistant tools", assistantModeLabel(snapshot.assistantMode)));
  if (snapshot?.n8nContainerName) facts.push(factRow("n8n container", snapshot.n8nContainerName), factRow("Docker network", snapshot.networkName ?? "Not known"));
  if (snapshot?.version) facts.push(factRow("Claude Code", snapshot.version), factRow("SHA-256", node("code", "", snapshot.executableSha256)));
  element("manage-facts-row").hidden = false;
  element("manage-facts-value").textContent = address ?? "Private, inside Docker";
  element("manage-facts-text").textContent = serviceState === "unavailable"
    ? "Ownership could not be verified, so Relmio offers no maintenance here. Check that Docker runs, then check again on Home."
    : serviceState !== "partial" || snapshot?.runtimeUpdateAvailable ? "Passed the last check of this computer."
      // Only what this connection has is named: its Remove row, its Repair button or its setup.
      : isRemovable(service) ? "An earlier setup did not finish. Remove it here, then set it up again."
        : hasAccountRow(snapshot) ? "An earlier setup did not finish. Open ChatGPT account, then press Repair."
          : canSetUpAgain(service) ? "An earlier setup did not finish. Press Set up again on Home."
            : "Relmio found an incomplete install but could not confirm a safe recovery action.";
  element("manage-facts").replaceChildren(...facts);
  element("manage-facts-row").querySelector("[data-claude-policy]").hidden = kind !== "n8n-claude";
}

// Signing in again keeps the app the connection already has in ChatGPT. The dialog's button is the approval.
async function refreshConnection({ target, state: serviceState, snapshot }) {
  const { account } = snapshot.auth;
  const sidecar = isN8nSidecar(target);
  // The dialog asks and then waits for ChatGPT, so the change lasts until it closes.
  const saved = await duringChange(() => refreshSignIn(element("siwc-refresh"), {
    api, path: sidecar ? "/api/local/n8n/siwc/refresh" : "/api/local/siwc/refresh",
    body: { registrationId: account.registrationId, ...(sidecar ? {} : { target }) },
    account, place: "This computer", stopped: serviceState === "stopped",
  }));
  if (saved === null) return;
  // Something was sent, so only a new check says how the connection is now, also after a stop.
  await enterDashboardView({ notice: saved ? `${CONNECTIONS[target].name} is signed in again. Your key is unchanged.` : "" });
}

async function updateConnection({ target, snapshot }) {
  const { name } = CONNECTIONS[target];
  const sidecar = isN8nSidecar(target);
  const effect = sidecar ? "n8n keeps running, but can't use ChatGPT for a few minutes." : "Apps can't use it for a few minutes.";
  if (!await confirmAction(element("siwc-refresh"), {
    icon: "download", title: `Update ${name}?`, facts: [["laptop", "This computer"], ["clock", "A few minutes"]],
    text: `Your sign-in and Relmio key stay the same. ${effect}`, action: "Update now",
  })) return;
  if (!startOperation(null, null, { working: { icon: "download", title: `Updating ${name}`, text: `${effect} Keep this page open.` } })) return;
  clearError();
  let signedIn = false;
  try {
    const result = await api(sidecar ? "/api/local/n8n/siwc/update" : "/api/local/siwc/update", {
      method: "POST",
      body: { registrationId: snapshot.registrationId, confirmed: true, ...(sidecar ? {} : { target }) },
    });
    const account = normalizeSiwcAccount(result.account);
    if (account.registrationId !== snapshot.registrationId || result.keyChanged !== false ||
        !["running", "stopped"].includes(result.runtimeState)) {
      throw new Error("The update was not confirmed. Check this connection on Home.");
    }
    signedIn = account.session === "connected";
  } catch (error) {
    showError(error);
    return;
  } finally {
    stopOperation();
  }
  await enterDashboardView({ notice: `${name} is updated. Your key is unchanged.${signedIn ? "" : " Refresh the sign-in next."}` });
}

// A stopped connection keeps its account to itself, so Relmio reads it once before it offers a way on. The
// read runs a helper in Docker, so it is asked about first.
async function openStoppedConnection({ target, snapshot }) {
  if (!await confirmAction(element("siwc-refresh"), {
    icon: "power", title: "Look up the stopped account?", facts: [["laptop", "This computer"]],
    text: "Relmio adds a temporary Docker helper for one short read, then removes it. n8n is not touched.", action: "Look it up",
  })) return;
  if (!startOperation(null, null, { working: { ...CHECKING, text: "Relmio reads the account of the stopped connection. Nothing starts yet." } })) return;
  clearError();
  const sidecar = isN8nSidecar(target);
  try {
    const result = await api(sidecar ? "/api/local/n8n/siwc/inspect-stopped" : "/api/local/siwc/inspect-stopped", {
      method: "POST",
      body: { registrationId: snapshot.registrationId, confirmed: true, ...(sidecar ? {} : { target }) },
    });
    const account = normalizeSiwcAccount(result.account);
    const { name } = CONNECTIONS[target];
    const ready = ["plan-active", "plan-paused"].includes(accountUiState(account));
    state.installedOwner = { target, registrationId: account.registrationId, account, serviceState: "stopped",
      snapshot: { ...snapshot, auth: { configured: false, account } } };
    element("stopped-title").textContent = ready ? `Start ${name} again?` : `${name} needs a new sign-in`;
    element("stopped-text").textContent = `${account.email ?? account.label} on this computer. ${ready
      ? "Your key stays the same." : "It starts again after you sign in."}`;
    element("local-siwc-background-row").hidden = !ready || !sidecar;
    element("local-siwc-background-confirm").checked = false;
    element("local-siwc-replace").hidden = account.session !== "signed-out" || account.planEnabled || account.ownership !== "owned";
    element("stopped-start").dataset.action = ready ? "enable-plan" : "refresh";
    element("stopped-start").textContent = ready ? "Start" : "Refresh sign-in";
    showView("stopped-view");
  } catch (error) {
    showError(error);
  } finally {
    stopOperation();
    updateStoppedApproval();
  }
}

function updateStoppedApproval() {
  element("stopped-start").disabled = !element("local-siwc-background-row").hidden && !element("local-siwc-background-confirm").checked;
}
element("local-siwc-background-confirm").addEventListener("change", updateStoppedApproval);
element("stopped-start").addEventListener("click", (event) => {
  const owner = state.installedOwner;
  if (event.currentTarget.dataset.action === "refresh") void refreshConnection({ target: owner.target, state: "stopped", snapshot: owner.snapshot });
  else void changeInstalledAccount("enable-plan");
});
element("local-siwc-replace").addEventListener("click", () => { void startSetup(state.installedOwner.target); });

const ACCOUNT_CHANGES = Object.freeze({
  "enable-plan": { title: (name) => `Starting ${name}`, text: "About a minute. Keep this page open." },
  "disable-plan": { title: (name) => `Pausing ${name}`, text: "Relmio stops it safely. Keep this page open." },
  "sign-out": { title: (name) => `Signing out of ${name}`, text: "Relmio stops it safely. Keep this page open." },
});

async function changeInstalledAccount(action) {
  const { target, account } = state.installedOwner;
  const { name } = CONNECTIONS[target];
  const sidecar = isN8nSidecar(target);
  const resume = action === "enable-plan";
  if (resume && sidecar && !element("local-siwc-background-confirm").checked) return;
  if (!startOperation(null, null, { working: { icon: "message", title: ACCOUNT_CHANGES[action].title(name), text: ACCOUNT_CHANGES[action].text } })) return;
  clearError();
  let result;
  try {
    result = await api(sidecar ? "/api/local/n8n/siwc/manage" : "/api/local/siwc/manage", {
      method: "POST",
      body: { registrationId: account.registrationId, expectedGeneration: account.generation, action, confirmed: true,
        ...(sidecar ? resume ? { backgroundConsent: true } : {} : { target }) },
    });
    const changed = normalizeSiwcAccount(result.account);
    if (changed.registrationId !== account.registrationId || result.runtimeStopped !== !resume ||
        (resume && accountUiState(changed) !== "plan-active")) {
      throw new Error("The change was not confirmed. Check this connection on Home.");
    }
  } catch (error) {
    showError(error);
    return;
  } finally {
    stopOperation();
  }
  if (resume) {
    await enterDashboardView({ notice: `${name} is running again. Your key is unchanged.` });
    return;
  }
  const unconfirmed = result.revocation === "unconfirmed";
  showResult({
    title: action === "sign-out" ? `Signed out of ${name}` : `${name} is paused`,
    tone: unconfirmed ? "warning" : "success", icon: action === "sign-out" ? "log-out" : "pause",
    text: (unconfirmed
      ? "Relmio deleted its sign-in, but OpenAI did not confirm that it ended there. Disconnect Relmio in ChatGPT settings."
      : action === "sign-out" ? "n8n or your app can't use it until you sign in again." : "n8n or your app can't use it until you start it again.") +
      imagesRevocationText(result.imagesRevocation),
  });
}

element("local-siwc-inspect").addEventListener("click", () => { void openStoppedConnection(state.managed); });
element("local-siwc-refresh").addEventListener("click", () => { void refreshConnection(state.managed); });
element("local-siwc-update-start").addEventListener("click", () => { void updateConnection(state.managed); });
element("local-siwc-repair").addEventListener("click", () => {
  void openRepair({ target: state.managed.target, registrationId: state.managed.snapshot.registrationId });
});
// A paused plan starts again like a stopped one, with the same question about background use.
element("local-siwc-enable").addEventListener("click", () => {
  const { target } = state.installedOwner;
  element("stopped-title").textContent = `Use your ChatGPT plan again?`;
  element("stopped-text").textContent = `${CONNECTIONS[target].name} on this computer. Your key stays the same.`;
  element("local-siwc-background-row").hidden = !isN8nSidecar(target);
  element("local-siwc-background-confirm").checked = false;
  element("local-siwc-replace").hidden = true;
  element("stopped-start").dataset.action = "enable-plan";
  element("stopped-start").textContent = "Start";
  updateStoppedApproval();
  showView("stopped-view");
});
element("local-siwc-disable").addEventListener("click", async () => {
  const { name } = CONNECTIONS[state.installedOwner.target];
  if (await confirmAction(element("siwc-refresh"), { icon: "pause", title: `Pause ${name}?`, facts: [["laptop", "This computer"]],
    text: "It stops and can't use your ChatGPT plan until you start it again. An image sign-in stays.", action: "Pause" })) void changeInstalledAccount("disable-plan");
});
element("local-siwc-logout").addEventListener("click", async () => {
  const { name } = CONNECTIONS[state.installedOwner.target];
  if (await confirmAction(element("siwc-refresh"), { icon: "log-out", title: `Sign out of ${name}?`, facts: [["laptop", "This computer"]],
    text: "It stops, and OpenAI is asked to end the sign-in. An image sign-in ends first. If that fails, its token stays for a retry or until you remove the connection.", action: "Sign out" })) void changeInstalledAccount("sign-out");
});

async function resumeN8n() {
  // A public link opens again with n8n, so it is asked about first, also while Relmio can't tell if there is one.
  const stack = relmioStack();
  const address = stack?.ngrokPublicUrl ?? stack?.endpoints?.ngrokPublic;
  if (stack?.publicAccess !== "none" && !await confirmAction(element("siwc-refresh"), {
    icon: "globe", title: "Start n8n again?", facts: [["laptop", "This computer"]],
    text: address ? `This opens your n8n at ${address} again. Visitors need the name and password.`
      : "If your n8n has a public link, this opens it again. Visitors need the name and password.", action: "Start",
  })) return;
  const continueSetupFor = document.body.dataset.localView === "setup" ? state.target : null;
  if (!startOperation(null, null, { working: { icon: "play", title: "Starting n8n", text: "About a minute. Your data stays in place." } })) return;
  clearError();
  try {
    const result = await api("/api/local/n8n/stack/resume", { method: "POST", body: { confirmed: true } });
    if (
      result.target !== "local-n8n-stack" ||
      result.resumed !== true ||
      result.deploymentMode !== "resumed-owned-disposable-stack"
    ) {
      throw new Error("The local wizard returned an unexpected answer. Check n8n on Home.");
    }
    state.localN8nStackState = "healthy";
  } catch (error) {
    showError(error);
    return;
  } finally {
    stopOperation();
  }
  if (continueSetupFor) await startSetup(continueSetupFor);
  else await enterDashboardView({ notice: "n8n is running again." });
}

// Deleting always takes a tick and a press, on the row that says what goes and what stays.
const REMOVAL_CONTROLS = Object.freeze([
  ["remove-bridge-confirm", "remove-bridge-button"],
  ["remove-supergrok-confirm", "remove-supergrok-button"],
  ["claude-remove-confirm", "claude-remove"],
  ["remove-assistant-confirm", "remove-assistant-button"],
  ["remove-model-confirm", "remove-model-button"],
  ["remove-n8n-stack-confirm", "remove-n8n-stack-button"],
]);
for (const [confirm, button] of REMOVAL_CONTROLS) {
  element(confirm).addEventListener("change", (event) => { element(button).disabled = !event.currentTarget.checked; });
}

// A new n8n that did not start has no snapshot. The server checks again what it may remove.
const isRemovable = ({ kind, state: serviceState, actions }) => actions.includes("remove") || actions.includes("remove-owned-supergrok") ||
  (kind === "n8n-stack" && serviceState === "partial");

function renderRemovalRow(service) {
  const { target, kind, snapshot } = service;
  const removable = isRemovable(service);
  const blocked = snapshot?.removalBlockedReason === "legacy-archive";
  element("manage-removal").hidden = !removable && !blocked;
  element("manage-removal-value").textContent = blocked ? "Not possible yet" : kind === "n8n-stack" ? "Deletes your workflows" : "Your n8n stays";
  element("manage-removal-blocked").textContent = blocked ? BRIDGE_REMOVAL_BLOCKED : "";
  element("manage-removal-blocked").hidden = !blocked;
  if (removable && !blocked) document.querySelector(`[data-removal="${dashboardToWizardTarget(target)}"]`).hidden = false;
  updateClaudeKeepLogin();
}

async function removeConnection(target, request) {
  const { name } = CONNECTIONS[target === "n8n-ai-assistant" ? "local-n8n-assistant" : target];
  if (state.installedTarget !== target) return;
  if (!startOperation(null, null, { working: { icon: "trash", title: `Removing ${name}`, text: "Keep this page open." } })) return;
  clearError();
  let text;
  try {
    text = await request();
  } catch (error) {
    showError(error);
    return;
  } finally {
    stopOperation();
  }
  state.installedTarget = null;
  state.dashboardSnapshotStale = true;
  showResult({ title: `${name} is removed`, text, icon: "trash" });
}

async function removeWith(path, target) {
  const result = await api(path, { method: "POST", body: { confirmed: true } });
  if (result.target !== target || result.removed !== true) {
    throw new Error("The local wizard returned an unexpected removal response.");
  }
  return result;
}

const N8N_STAYS = "Your n8n and its data did not change.";
element("remove-bridge-button").addEventListener("click", () => {
  if (element("remove-bridge-confirm").checked) void removeConnection("n8n-openai-oauth", async () => {
    const result = await removeWith("/api/local/n8n/remove", "n8n-openai-oauth");
    return `${N8N_STAYS}${imagesRevocationText(result.imagesRevocation)}`;
  });
});
element("remove-supergrok-button").addEventListener("click", () => {
  if (element("remove-supergrok-confirm").checked) void removeConnection("n8n-supergrok-oauth", async () => {
    await removeWith("/api/local/supergrok/remove", "n8n-supergrok-oauth");
    return N8N_STAYS;
  });
});
element("remove-assistant-button").addEventListener("click", () => {
  if (element("remove-assistant-confirm").checked) void removeConnection("n8n-ai-assistant", async () => {
    await removeWith("/api/local/n8n/assistant/remove", "n8n-ai-assistant");
    return N8N_STAYS;
  });
});
element("remove-n8n-stack-button").addEventListener("click", () => {
  if (element("remove-n8n-stack-confirm").checked) void removeConnection("local-n8n-stack", async () => {
    const result = await removeWith("/api/local/n8n/stack/remove", "local-n8n-stack");
    state.localN8nStackState = null;
    state.installedStack = null;
    state.stackAddonPrefill = null;
    return result.backups?.length
      ? "Copies from earlier updates stay on this computer. Find them on Home under n8n. Their keys stay in ~/.relmio/local/n8n-backups/."
      : "Other n8n installs did not change.";
  });
});
element("remove-model-button").addEventListener("click", () => {
  if (element("remove-model-confirm").checked) void removeConnection("n8n-local-model", async () => {
    const review = await reviewLocalModelAction("remove");
    const result = await api("/api/local/model/apply", { method: "POST", body: { reviewId: review.reviewId, confirmed: true, removeModelData: true } });
    if (!hasExactKeys(result, ["target", "removed", "cacheRetained"]) || result.target !== "n8n-local-model" ||
        result.removed !== true || result.cacheRetained !== false) throw new Error("The model removal could not be verified.");
    return N8N_STAYS;
  });
});

element("rotate-credential-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const row = element("rotated-credential-row");
  const key = element("rotated-credential");
  const note = element("rotated-credential-note");
  const copy = row.querySelector("button");
  if (!startOperation(button, "Making a key…")) return;
  clearError();
  markChange("key", true);
  let active = false;
  try {
    if (isCodexChat(state.installedTarget)) await forgetChatTester({ announce: false });
    const staged = await api("/api/local/client-credential/rotate", {
      method: "POST",
      body: { target: state.installedTarget },
    });
    if (!/^[A-Za-z0-9_-]{32,256}$/u.test(staged.clientCredential ?? "") ||
        staged.credentialShownOnce !== true || staged.deploymentMode !== "staged") {
      throw new Error("The staged Relmio key could not be verified.");
    }
    key.textContent = staged.clientCredential;
    row.hidden = false;
    note.textContent = "Save this key. It works only after Relmio confirms it here.";
    key.scrollIntoView({ block: "nearest", behavior: "instant" });
    // The old key ends only once the new one is on the screen.
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
    if (key.textContent !== staged.clientCredential || !key.getClientRects().length || !copy.getClientRects().length) {
      key.textContent = "";
      row.hidden = true;
      throw new Error("Relmio could not show the new key, so your old key still works. Go back to Home and try again.");
    }
    const activated = await api("/api/local/client-credential/activate", {
      method: "POST",
      body: {
        rotationId: staged.rotationId,
        clientCredential: staged.clientCredential,
      },
    });
    if (activated.target !== staged.target || activated.deploymentMode !== "updated") {
      throw new Error("The replacement Relmio key was not confirmed active.");
    }
    note.textContent = "The new key works and the old one does not. It is shown only once, so copy it into your app now.";
    active = true;
  } catch (error) {
    if (!row.hidden) note.textContent = "Relmio could not confirm this key. Keep the old one until you checked the connection on Home.";
    showError(error);
  } finally {
    markChange("key", false);
    stopOperation();
  }
  if (active) copy.focus();
});

element("enable-assistant-searxng-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (!startOperation(button, "Checking…")) return;
  clearError();
  let review = null;
  try {
    review = validateAssistantSearxngReview(await api("/api/local/n8n/assistant/searxng/review", { method: "POST", body: { includeSearxng: true } }));
  } catch (error) {
    showError(error);
  } finally {
    stopOperation();
  }
  if (!review || !await confirmAction(element("siwc-refresh"), {
    icon: "globe", title: "Turn on web search?", facts: [["laptop", "This computer"], ["workflow", review.n8nContainerName]],
    text: "Relmio starts one more program beside your Assistant tools. n8n and your key stay as they are.", action: "Turn on",
  })) return;
  if (!startOperation(button, "Turning on…")) return;
  try {
    const result = validateAssistantSearxngEnablementResult(await api("/api/local/n8n/assistant/searxng/enable", {
      method: "POST", body: { reviewId: review.reviewId, confirmed: true },
    }));
    button.hidden = true;
    element("assistant-searxng-value").textContent = "On";
    element("assistant-searxng-edit-status").textContent = "Web search is on. Add this setting to n8n, then restart n8n yourself:";
    element("assistant-searxng-edit-settings").textContent = `N8N_INSTANCE_AI_SEARXNG_URL=${result.n8nSettings.N8N_INSTANCE_AI_SEARXNG_URL}`;
    element("assistant-searxng-edit-row").hidden = false;
  } catch (error) {
    showError(error);
  } finally {
    stopOperation();
  }
});

function validateAssistantSearxngReview(value) {
  const expectedNames = [
    "reviewId",
    "target",
    "includeSearxng",
    "sandboxApiKeyRotated",
    "sandboxUrl",
    "searxngUrl",
    "n8nContainerName",
    "networkName",
    "hostPublication",
    "n8nConfigurationRequired",
  ];
  if (
    !hasExactKeys(value, expectedNames) ||
    typeof value.reviewId !== "string" ||
    !/^[0-9a-f-]{36}$/iu.test(value.reviewId) ||
    value.target !== "n8n-ai-assistant" ||
    value.includeSearxng !== true ||
    value.sandboxApiKeyRotated !== false ||
    !isSafeAssistantUrl(value.sandboxUrl, "relmio-ai-sandbox") ||
    !isSafeAssistantUrl(value.searxngUrl, "relmio-ai-searxng") ||
    !isSafeDockerDisplayName(value.n8nContainerName) ||
    !isSafeDockerDisplayName(value.networkName) ||
    value.hostPublication !== "none" ||
    value.n8nConfigurationRequired !== true
  ) {
    throw new Error("The local wizard returned an unexpected Assistant edit review.");
  }
  return value;
}

function validateAssistantSearxngEnablementResult(value) {
  const expectedNames = [
    "target",
    "endpoint",
    "sandboxUrl",
    "searxngUrl",
    "protocol",
    "includeSearxng",
    "networkName",
    "n8nContainerName",
    "hostPublication",
    "privilegedRunner",
    "n8nConfigurationRequired",
    "n8nSettings",
    "deploymentMode",
    "sandboxApiKeyRotated",
  ];
  if (
    !hasExactKeys(value, expectedNames) ||
    value.target !== "n8n-ai-assistant" ||
    value.endpoint !== value.sandboxUrl ||
    !isSafeAssistantUrl(value.sandboxUrl, "relmio-ai-sandbox") ||
    !isSafeAssistantUrl(value.searxngUrl, "relmio-ai-searxng") ||
    value.protocol !== "n8n-instance-ai-companion" ||
    value.includeSearxng !== true ||
    !isSafeDockerDisplayName(value.networkName) ||
    !isSafeDockerDisplayName(value.n8nContainerName) ||
    value.hostPublication !== "none" ||
    value.privilegedRunner !== true ||
    value.n8nConfigurationRequired !== true ||
    value.deploymentMode !== "searxng-enabled" ||
    value.sandboxApiKeyRotated !== false ||
    !hasExactKeys(value.n8nSettings, ["N8N_INSTANCE_AI_SEARXNG_URL"]) ||
    value.n8nSettings.N8N_INSTANCE_AI_SEARXNG_URL !== value.searxngUrl
  ) {
    throw new Error("The local wizard returned an unexpected Assistant SearXNG response.");
  }
  return value;
}
const STACK_UPDATE_PHASES = {
  checking: "Checking your n8n stack",
  downloading: "Downloading the new n8n version",
  stopping: "Stopping n8n",
  "backing-up": "Copying your n8n data",
  verifying: "Verifying the backup and encryption key",
  updating: "Updating n8n on the copy",
  starting: "Starting n8n and checking the new version",
};

function stackBytes(bytes) {
  if (bytes === null) return "Size unknown";
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw dashboardContractError();
  const unit = Math.min(4, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
  return `${Number((bytes / 1024 ** unit).toFixed(1))} ${["B", "KiB", "MiB", "GiB", "TiB"][unit]}`;
}

function stackBackupLabel(item) {
  const [unit, duration] = item.ageMs >= 86400000 ? ["day", 86400000] :
    item.ageMs >= 3600000 ? ["hour", 3600000] : ["minute", 60000];
  const amount = Math.floor(item.ageMs / duration);
  const age = amount ? `${amount} ${unit}${amount === 1 ? "" : "s"} ago` : "just now";
  return `${item.failed ? "Failed update copy (may contain newer work)" : "n8n"} ${item.version} · ${stackBytes(item.bytes)} · ${age}`;
}

const STACK_UPDATE_LOOK = Object.freeze({
  apply: { icon: "download", label: "Update n8n" },
  "delete-backup": { icon: "trash", tone: "danger", label: "Delete" },
  recover: { icon: "wrench", tone: "warning", label: "Recover" },
  progress: { icon: "download" },
});

// The update view asks or answers one thing at a time. A press on its main button is the approval;
// only deleting a copy also needs a tick.
function updateScreen(title, status, action = null, { tone, icon } = {}) {
  const view = state.stackUpdate;
  const look = STACK_UPDATE_LOOK[action] ?? { icon: "info" };
  view.action = action;
  const box = element("stack-update-state");
  const color = tone ?? look.tone;
  if (color) box.dataset.tone = color;
  else delete box.dataset.tone;
  element("stack-update-icon").className = `rm-icon rm-icon--${icon ?? look.icon}`;
  element("stack-update-confirm").checked = false;
  element("stack-update-approval").hidden = action !== "delete-backup";
  element("stack-update-review").hidden = action !== "apply";
  element("stack-update-space-row").hidden = action !== "apply";
  element("stack-backup-volume-row").hidden = element("stack-backup-location-row").hidden = action !== "delete-backup";
  element("stack-update-details").hidden = !["apply", "delete-backup"].includes(action);
  element("stack-update-progress").hidden = action !== "progress";
  element("stack-backup").hidden = action !== "delete-backup";
  element("stack-backup-picker").hidden = true;
  element("stack-backup-delete").hidden = action === "delete-backup";
  const submit = element("stack-update-submit");
  submit.hidden = !look.label;
  submit.disabled = action === "delete-backup";
  submit.className = `rm-button rm-push rm-button--${action === "delete-backup" ? "danger" : "primary"}`;
  submit.textContent = look.label ?? "";
  element("stack-update-status").textContent = status;
  element("stack-update-help").hidden = true;
  element("stack-update-open").hidden = true;
  if (view.heading !== title) {
    view.heading = title;
    element("stack-update-title").textContent = title;
    focusHeading(element("stack-update"));
  }
}

function selectStackBackup() {
  const view = state.stackUpdate;
  const item = view.backups[Number(element("stack-backup-select").value)];
  view.operationId = item.operationId;
  element("stack-backup-title").textContent = item.failed ? "Failed update copy (may contain newer work)" : "Kept backup";
  element("stack-backup-detail").textContent = stackBackupLabel({ ...item, failed: false });
  element("stack-backup-location").textContent = item.location;
  element("stack-backup-volume").textContent = item.volume;
}

function showStackResult(result) {
  const view = state.stackUpdate;
  markChange("n8n", result.pending === true && result.outcome !== "recovery-required");
  if (result.outcome === "recovery-required") {
    const warning = "Work done in n8n since the update began may be missing afterwards.";
    const message = result.recoveryFailed
      ? "Recovery did not finish. Your original data is kept in Docker. Keep the Docker data volumes and the files in ~/.relmio/local/n8n-backups/."
      : "Start Docker, then recover this update. Keep both copies of your data.";
    updateScreen("The update did not finish", `${message} ${warning}`, "recover");
    element("stack-update-help").hidden = !result.recoveryFailed;
    globalThis.relmioGuide?.error?.({ code: "RECOVERY_REQUIRED" });
    return;
  }
  if (result.pending === true) {
    if (!Object.hasOwn(STACK_UPDATE_PHASES, result.phase)) throw dashboardContractError();
    const recoveryPhase = {
      checking: "Checking the saved update",
      updating: "Restoring the previous n8n version",
      starting: "Checking that n8n is ready",
    };
    const phase = (result.recovering && recoveryPhase[result.phase]) || STACK_UPDATE_PHASES[result.phase];
    updateScreen(result.recovering ? "Recovering n8n" : "Updating n8n",
      `${phase}. You can close this tab. Leave Relmio and Docker running.`, "progress");
    view.timer = window.setTimeout(() => requestStackUpdate(view, "status"), 2000);
    return;
  }
  state.installedStack = null;
  state.stackAddonPrefill = null;
  state.n8nContainers = [];
  const updated = result.outcome === "updated";
  const restored = result.outcome === "restored";
  const untouched = restored && ["checking", "downloading"].includes(result.phase);
  const title = updated ? "n8n is updated" : untouched ? "n8n was not updated" : restored ? "Your previous n8n is back"
    : result.code ? "n8n was not updated" : result.backups?.length ? "Saved copies" : "No update is running";
  const stackMessage = {
    removed: "This n8n is no longer installed.",
    stopped: "n8n is stopped.",
    running: "n8n is running, but it does not match the saved update.",
    unverified: "Relmio could not verify this n8n.",
  }[result.stackState];
  const message = updated ? `n8n ${result.toVersion} is ready. Check your workflows before relying on them.`
    : untouched ? `Nothing was changed. n8n ${result.fromVersion} is still running.`
    : restored ? `The update did not finish. n8n ${result.fromVersion} is running on your previous data.`
    : [result.error, stackMessage].filter(Boolean).join(" ") || "There is no pending update.";
  updateScreen(title, result.code === "LOCAL_N8N_LIFECYCLE_LOCK_RELEASE" ? `${message} ${result.error}` : message, null,
    updated ? { tone: "success", icon: "check" } : restored || result.code ? { tone: "warning", icon: "alert" } : { icon: "package" });
  if (result.code) globalThis.relmioGuide?.error?.({ code: result.code });
  // An update keeps n8n's local address, so the check read before it still names it.
  const url = updated || restored ? openN8nUrl(state.dashboardSnapshot?.services.find(({ kind }) => kind === "n8n-stack")) : null;
  if (url) {
    element("stack-update-open").replaceChildren(newTabLink(url, "Open n8n", "rm-button rm-button--primary"));
    element("stack-update-open").hidden = false;
  }
  if (!result.backups?.length) return;
  view.backups = result.backups;
  const select = element("stack-backup-select");
  select.replaceChildren(...view.backups.map((item, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `${index + 1}. ${stackBackupLabel(item)}`;
    return option;
  }));
  select.value = "0";
  selectStackBackup();
  element("stack-backup-picker").hidden = view.backups.length === 1;
  element("stack-backup").hidden = false;
}

const STACK_UPDATE_API = "/api/local/n8n/stack/upgrade/";

async function requestStackUpdate(view, action, body) {
  if (view !== state.stackUpdate) return;
  try {
    const result = await api(STACK_UPDATE_API + action, body ? { method: "POST", body } : {});
    if (view !== state.stackUpdate) return;
    if (action === "plan") {
      if (!/^[0-9a-f-]{36}$/u.test(result.reviewId) || !["none", "ngrok"].includes(result.publicAccess) ||
          ![result.fromVersion, result.toVersion].every(v => /^\d+\.\d+\.\d+$/u.test(v))) throw dashboardContractError();
      view.reviewId = result.reviewId;
      element("stack-update-version").textContent = `n8n ${result.fromVersion} becomes ${result.toVersion}.`;
      element("stack-update-space").textContent = `${stackBytes(result.bytes)} of data · ${stackBytes(result.freeBytes)} free`;
      element("stack-update-public").hidden = result.publicAccess !== "ngrok";
      updateScreen("Update n8n now?", "n8n stops for a few minutes, and running workflows are interrupted.", "apply");
    } else if (action === "delete-backup") {
      if (result.deleted !== true || result.operationId !== view.operationId) throw dashboardContractError();
      await requestStackUpdate(view, "status");
      if (view === state.stackUpdate && view.action === null) {
        const status = element("stack-update-status");
        status.textContent = `Backup deleted. ${status.textContent}`;
      }
    } else showStackResult(result);
  } catch (error) {
    if (view !== state.stackUpdate) return;
    if (["UPGRADE_PENDING", "BUSY"].includes(error.code) && action !== "status") return requestStackUpdate(view, "status");
    // A coded answer is final. A lost connection or a busy wizard is worth asking again.
    if (action === "status" && !error.code) {
      element("stack-update-status").textContent = "Reconnecting. The update may still be running.";
      view.timer = window.setTimeout(() => requestStackUpdate(view, "status"), 2000);
      return;
    }
    markChange("n8n", false);
    updateScreen("Check the n8n update", error.message, null, { tone: "warning", icon: "alert" });
    globalThis.relmioGuide?.error?.(error);
  }
}

async function showStackUpdate(action) {
  clearDashboardStaleTimer();
  const view = {};
  state.stackUpdate = view;
  // A reload during an update comes back to it.
  window.history.replaceState(window.history.state, "", "#dashboard-n8n-update");
  showView("stack-update", { focus: false });
  updateScreen("Checking n8n", "Relmio reads its state and its saved copies.", "progress");
  if (action === "upgrade") return requestStackUpdate(view, "plan", {});
  return requestStackUpdate(view, "status");
}

element("stack-backup-select").addEventListener("change", selectStackBackup);
element("stack-backup-delete").addEventListener("click", () => {
  const view = state.stackUpdate;
  const item = view.backups.find(backup => backup.operationId === view.operationId);
  updateScreen("Delete this copy?", `This removes its data, saved key and settings. You cannot undo it.${item.failed ? " It may contain newer work." : ""}`, "delete-backup");
});
element("stack-update-confirm").addEventListener("change", () => {
  element("stack-update-submit").disabled = !element("stack-update-confirm").checked;
});
element("stack-update-submit").addEventListener("click", async () => {
  const view = state.stackUpdate;
  const action = view?.action;
  if (!["apply", "delete-backup", "recover"].includes(action) ||
      (action === "delete-backup" && !element("stack-update-confirm").checked)) return;
  const body = { confirmed: true };
  if (action === "apply") body.reviewId = view.reviewId;
  if (action === "delete-backup") body.operationId = view.operationId;
  globalThis.relmioGuide?.clearError?.();
  updateScreen(action === "delete-backup" ? "Deleting the copy" : action === "recover" ? "Recovering n8n" : "Updating n8n",
    "Leave Relmio and Docker running.", "progress");
  await requestStackUpdate(view, action, body);
});
element("stack-update-back").addEventListener("click", () => {
  globalThis.relmioGuide?.clearError?.();
  window.history.replaceState(window.history.state, "", "#dashboard-overview");
  void enterDashboardView();
});

// Usage of the ChatGPT connection. The counts are read on demand, and the panel module loads on first
// use with its stylesheet to keep first paint light.
let usagePanel = null;

async function loadLocalUsage() {
  const panel = state.usage;
  const run = (panel.run ?? 0) + 1;
  panel.run = run;
  const current = () => panel === state.usage && panel.run === run;
  const refresh = element("dashboard-usage-refresh");
  const parts = { status: element("dashboard-usage-status"), view: element("dashboard-usage-view") };
  const info = { page: "local", account: panel.account, models: null };
  usagePanel ??= import("./usage-panel.js");
  const { renderUsage } = await usagePanel;
  if (!current()) return;
  renderUsage(parts, { ...info, usage: panel.view, loading: true });
  refresh.disabled = true;
  refresh.setAttribute("aria-busy", "true");
  let error = null;
  try {
    panel.view = await api("/api/local/usage/status");
  } catch (caught) {
    error = caught;
  }
  if (!current()) return;
  refresh.disabled = false;
  refresh.removeAttribute("aria-busy");
  renderUsage(parts, { ...info, usage: panel.view, error });
}

// Runs while the Usage view is on screen: after each check, on navigation to it and on Refresh usage.
function showDashboardUsage() {
  if (state.view !== "dashboard-usage") return;
  const service = state.dashboardSnapshot?.services.find(({ target }) => target === "n8n-openai-oauth");
  const healthy = service?.state === "healthy";
  element("dashboard-usage-refresh").hidden = !healthy;
  if (!healthy) {
    state.usage = null;
    element("dashboard-usage-view").replaceChildren();
    element("dashboard-usage-status").textContent = !service ? "Checking…"
      : ["absent", "staged"].includes(service.state)
        ? "Nothing to show yet. Relmio counts requests once n8n uses ChatGPT here."
        : "ChatGPT is not running, so Relmio can't read its counts. Start it on Home.";
    return;
  }
  const account = service.snapshot?.auth?.account ?? null;
  const prior = state.usage;
  state.usage = { account, view: prior?.account?.registrationId === account?.registrationId ? prior?.view ?? null : null };
  void loadLocalUsage();
}
element("dashboard-usage-refresh").addEventListener("click", showDashboardUsage);

// Image generation for the running ChatGPT connection: the same opt-in Codex device sign-in as on a
// server. Status is read when the row opens; a pending sign-in is checked every 5 seconds.
const CODEX_IMAGES_VERIFICATION_URL = "https://auth.openai.com/codex/device";
const installedImageCode = createDeviceCodeControls({
  code: element("installed-images-code"),
  button: element("installed-images-copy"),
  feedback: element("installed-images-copy-status"),
});

function stopInstalledImagesPolling() {
  state.imagesGeneration += 1;
  window.clearTimeout(state.imagesTimer);
  state.imagesTimer = null;
}

function renderInstalledImages(images, visible = true) {
  stopInstalledImagesPolling();
  state.installedImages = images;
  const view = images?.state;
  const account = images?.account;
  element("installed-images").hidden = !visible;
  element("installed-images-check").hidden = false;
  const polling = view === "pending" && images.pending.polling !== false;
  const retry = Boolean(images?.revocationId);
  const blocked = retry || (view === "reauthorize" && images.revocation === "unconfirmed");
  element("installed-images-off").hidden = blocked || (view !== "off" && view !== "reauthorize");
  element("installed-images-pending").hidden = view !== "pending";
  element("installed-images-on").hidden = !retry && view !== "signed-in" && view !== "reauthorize";
  element("installed-images-signout").textContent = retry ? "Retry image sign-out" : "Sign out of images";
  for (const id of ["installed-images-confirm", "installed-images-signout-confirm"]) element(id).checked = false;
  for (const id of ["installed-images-start", "installed-images-signout"]) element(id).disabled = true;
  installedImageCode.render(polling ? images.pending.userCode : "");
  element("installed-images-code-prompt").hidden = !polling;
  const link = element("installed-images-link");
  link.hidden = !polling;
  if (polling) link.href = CODEX_IMAGES_VERIFICATION_URL;
  else link.removeAttribute("href");
  element("installed-images-expiry").textContent = polling
    ? `The code expires at ${new Date(images.pending.expiresAt).toLocaleTimeString()}. Relmio checks every 5 seconds.`
    : "";
  if (blocked) {
    setImagesStatus("Off", retry
      ? "Images are off. OpenAI did not confirm sign-out. Relmio keeps the refresh token only for a retry, with no automatic deletion date. Retry image sign-out before you remove the connection."
      : "Images are off. The saved sign-in could not be matched to this connection. Revocation is unconfirmed. Sign out of images, then sign in again.");
  } else if (view === "pending") {
    setImagesStatus(polling ? "Open to see your code" : "Waiting for a sign-in", polling
      ? "Image generation turns on when you approve the sign-in."
      : "Finish the sign-in where you started it, or cancel it here before starting again.");
  } else if (view === "signed-in") {
    setImagesStatus("On", `Images are on for ${account?.email ?? "this account"}${account?.planType ? ` (${account.planType})` : ""}. In n8n, choose gpt-image-2. Image generation has not been tested.`);
  } else if (view === "reauthorize") setImagesStatus("Off", "Sign in again for images on this ChatGPT connection.");
  else if (view === "unavailable") setImagesStatus("Needs an update", "Update ChatGPT first. The button is under Version.");
  else if (view === "off") {
    setImagesStatus("Off", images.outcome === "declined" ? "The Codex sign-in was declined. Image generation is off."
      : images.outcome === "expired" ? "The sign-in code expired before it was used. Image generation is off."
        : "Image generation is off.");
  } else setImagesStatus("Not checked", "Open this section to check image generation.");
  if (polling) scheduleInstalledImagesPoll(state.imagesGeneration);
}

// The row's own line says it in a few words, also while it is closed.
function setImagesStatus(value, text) {
  element("installed-images-title").textContent = value;
  element("installed-images-status").textContent = text;
}

function scheduleInstalledImagesPoll(generation, delay = 5_000) {
  window.clearTimeout(state.imagesTimer);
  // The timer is cleared when it fires, so a set timer always means a tick is due.
  state.imagesTimer = generation === state.imagesGeneration
    ? window.setTimeout(() => { state.imagesTimer = null; void pollInstalledImages(generation); }, delay)
    : null;
}

async function pollInstalledImages(generation) {
  if (generation !== state.imagesGeneration) return;
  if (state.operationBusy) {
    scheduleInstalledImagesPoll(generation, 500);
    return;
  }
  // A hidden tab skips the request; the page ticks once when it shows again.
  if (document.hidden) {
    scheduleInstalledImagesPoll(generation);
    return;
  }
  let result;
  try {
    result = await api("/api/local/n8n/siwc/images/login-status", { method: "POST",
      body: { targetId: state.installedImages.targetId, attemptId: state.installedImages.pending.attemptId } });
  } catch {
    if (generation !== state.imagesGeneration) return;
    setImagesStatus("Not checked", "The image sign-in status could not be checked. Press Check image generation to continue.");
    return;
  }
  if (generation !== state.imagesGeneration) return;
  renderInstalledImages(result);
  if (result.state !== "pending") setMessage(element("installed-images-status").textContent);
}

// Results render after the operation ends, so its control restore cannot re-enable an
// unapproved button.
async function runInstalledImagesRequest(button, label, path, body) {
  const owner = state.installedOwner;
  if (setBusy(button, true, label) === false) return null;
  clearError();
  let result = null;
  try {
    result = await api(path, { method: "POST", body });
  } catch (error) {
    showError(error);
  } finally {
    setBusy(button, false);
  }
  return result && state.installedOwner === owner ? result : null;
}

async function checkInstalledImages() {
  const registrationId = state.installedOwner?.account?.registrationId;
  if (!registrationId || element("installed-images").hidden) return;
  const generation = state.imagesGeneration;
  const result = await runInstalledImagesRequest(element("installed-images-check"), "Checking image generation…",
    "/api/local/n8n/siwc/images/status", { registrationId });
  // A reset while the request ran (the row was hidden) makes this answer stale.
  if (result && generation === state.imagesGeneration) renderInstalledImages(result);
}

async function changeInstalledImages(action, button, confirmId) {
  if (confirmId && !element(confirmId).checked) {
    showError(new Error("Confirm this image sign-in change first."));
    return;
  }
  const { targetId, pending, revocationId } = state.installedImages ?? {};
  if (action === "login-cancel" && (!pending || !window.confirm("Cancel this image sign-in on this computer?"))) return;
  const result = await runInstalledImagesRequest(button, action === "login-start" ? "Starting image sign-in…"
    : action === "sign-out" ? "Signing out of images…" : "Cancelling image sign-in…",
  "/api/local/n8n/siwc/images/action", { targetId, action, confirmed: true,
    ...(action === "login-cancel" && { attemptId: pending.attemptId }), ...(revocationId && { revocationId }) });
  if (!result) return;
  renderInstalledImages(result);
  if (action === "login-start" && result.state === "pending") element("installed-images-link").focus();
  if (action === "login-cancel") element("installed-images-confirm").focus();
  if (action === "sign-out" && !result.revocationId) {
    const message = result.revocation === "unconfirmed"
      ? "OpenAI did not confirm the revocation. The image sign-in may remain valid at OpenAI. ChatGPT's Active sessions does not manage Codex CLI sessions. Contact OpenAI Support at help.openai.com."
      : "Signed out of images. The Codex image sign-in was removed from this computer.";
    setImagesStatus("Off", message);
    setMessage(message);
  }
}

// The person ticked images before the install, so their sign-in starts right after it.
async function startInstallImages(result) {
  element("done-extras").append(element("installed-images"));
  renderInstalledImages(null);
  const later = "ChatGPT is connected, but the image sign-in did not start. Try again on Home: Manage ChatGPT, then Images.";
  const owner = state.installedOwner;
  if (!verifiedSiwcInstall(result) || owner?.account?.ownership !== "owned") {
    element("installed-images-check").hidden = true;
    setImagesStatus("Not started", later);
    return;
  }
  setImagesStatus("Starting…", "Starting image sign-in…");
  const generation = state.imagesGeneration;
  const current = () => generation === state.imagesGeneration && state.installedOwner === owner;
  try {
    const status = await api("/api/local/n8n/siwc/images/status", { method: "POST",
      body: { registrationId: owner.account.registrationId } });
    if (!current()) return;
    if (status.revocation === "unconfirmed" || status.state === "signed-in") { renderInstalledImages(status); return; }
    if (status.state === "unavailable" || status.state === "pending") { setImagesStatus("Not started", later); return; }
    const images = await api("/api/local/n8n/siwc/images/action", { method: "POST",
      body: { targetId: status.targetId, action: "login-start", confirmed: true } });
    if (!current()) return;
    if (!["pending", "signed-in"].includes(images.state)) throw new Error("Image sign-in did not start.");
    renderInstalledImages(images);
  } catch {
    if (!current()) return;
    renderInstalledImages(null);
    setImagesStatus("Not started", later);
  }
}

element("installed-images").addEventListener("toggle", (event) => {
  if (event.currentTarget.open && !state.installedImages && state.view === "manage-view") void checkInstalledImages();
});
element("installed-images-check").addEventListener("click", () => { void checkInstalledImages(); });
element("installed-images-confirm").addEventListener("change", (event) => {
  element("installed-images-start").disabled = !event.currentTarget.checked;
});
element("installed-images-signout-confirm").addEventListener("change", (event) => {
  element("installed-images-signout").disabled = !event.currentTarget.checked;
});
element("installed-images-start").addEventListener("click", (event) => {
  void changeInstalledImages("login-start", event.currentTarget, "installed-images-confirm");
});
element("installed-images-cancel").addEventListener("click", (event) => {
  void changeInstalledImages("login-cancel", event.currentTarget);
});
element("installed-images-signout").addEventListener("click", (event) => {
  void changeInstalledImages("sign-out", event.currentTarget, "installed-images-signout-confirm");
});

// The image sign-out that a ChatGPT sign-out and removal run first, before the account or volume goes.
function imagesRevocationText(revocation) {
  return revocation === "confirmed" ? " The image sign-in was signed out too, and OpenAI confirmed its revocation."
    : revocation === "unconfirmed" ? " The image sign-in may remain valid at OpenAI. ChatGPT's Active sessions does not manage Codex CLI sessions. If no retry remains, contact OpenAI Support at help.openai.com."
      : revocation === "unknown"
        ? " Relmio could not confirm the image sign-out. The saved image sign-in or its OpenAI authorization may still be active."
        : "";
}

function parseRelmioStreamEvent(block) {
  const dataLines = [];
  let event;
  for (const line of block.split(/\r?\n/u)) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (!event || dataLines.length === 0) {
    throw new Error("The local wizard returned an unreadable stream.");
  }
  let data;
  try {
    data = JSON.parse(dataLines.join("\n"));
  } catch {
    throw new Error("The local wizard returned an unreadable stream.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("The local wizard returned an unexpected stream event.");
  }
  return { event, data };
}

async function streamChatTesterMessage(body, onEvent, { signal } = {}) {
  if (!token) throw lostSession();
  let response;
  try {
    response = await fetch("/api/local/chat-test/message", {
      method: "POST",
      headers: {
        Accept: "text/event-stream",
        "Content-Type": "application/json",
        "X-Setup-Token": token,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw relmioEnded();
  }
  if (
    !response.ok ||
    !response.body ||
    !/^text\/event-stream(?:\s*;|$)/iu.test(response.headers.get("content-type") ?? "") ||
    response.headers.get("x-relmio-stream") !== "v1"
  ) {
    throw new Error("The local wizard could not start a safe response stream.");
  }
  onEvent("accepted", {});

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let exhausted = false;
  let streamError;
  let terminal;
  const consume = (block) => {
    if (!block.trim() || block.trimStart().startsWith(":")) return;
    if (terminal) {
      throw new Error("The local wizard sent data after the terminal event.");
    }
    const item = parseRelmioStreamEvent(block);
    if (item.event === "start") return;
    if (item.event === "progress" || item.event === "delta") {
      onEvent(item.event, item.data);
      return;
    }
    if (item.event === "error") {
      streamError = siwcErrorFromResponse(item.data, item.data.status ?? 502);
      return;
    }
    if (item.event === "terminal") {
      terminal = item.data;
      return;
    }
    throw new Error("The local wizard returned an unexpected stream event.");
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        exhausted = true;
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/u);
      buffer = blocks.pop() ?? "";
      for (const block of blocks) consume(block);
    }
    buffer += decoder.decode();
    if (buffer.trim()) consume(buffer);
  } finally {
    if (!exhausted) {
      try {
        await reader.cancel();
      } catch {
        // The same-origin stream may already have closed after a parse failure.
      }
    }
    reader.releaseLock();
  }

  if (streamError) throw streamError;
  if (!terminal || terminal.outcome !== "completed" || typeof terminal.conversationId !== "string") {
    const reason = !terminal || terminal.outcome === "interrupted"
      ? "The response was interrupted. Text already received remains visible."
      : terminal.outcome === "incomplete"
        ? "The response was incomplete. Text already received remains visible."
        : "The adapter did not complete this response.";
    const error = new Error(reason);
    error.code = !terminal || terminal.outcome === "interrupted"
      ? "request_interrupted" : terminal.outcome === "incomplete" ? "response_incomplete" : "upstream_failed";
    error.recovery = "review-again";
    throw error;
  }
  return { conversationId: terminal.conversationId };
}

function setChatTesterStatus(text) {
  element("chat-tester-status").textContent = text;
}

function chatTesterStatusMessage(phase) {
  if (phase === "Sending") return "Sending the message to the local adapter.";
  if (phase === "Connecting") return "Connecting to the local adapter.";
  if (phase === "Waiting") return "The local adapter is preparing a response.";
  if (phase === "Streaming") return "The local adapter is responding.";
  if (phase === "Complete") return "Response complete. Go on with this conversation, or forget the test.";
  if (phase === "Stopping") return "Stopping the local adapter response.";
  if (phase === "Stopped") return "Response stopped. Text already received remains visible.";
  if (phase === "Failed") return "Response failed. Review the error and retry when ready.";
  return "Paste your Relmio key to begin.";
}

function clearChatTesterError() {
  element("chat-tester-error").textContent = "";
  element("chat-tester-error").hidden = true;
  element("chat-tester-usage").hidden = true;
}

function showChatTesterError(error) {
  const box = element("chat-tester-error");
  box.textContent = siwcErrorText(error);
  box.hidden = false;
  element("chat-tester-usage").hidden = error?.recovery !== "manage-usage";
  revealChatTesterError();
  box.focus({ preventScroll: true });
}

// Scrolls a shown error, then its Manage usage recovery, into the panel's
// visible area, so neither sits below the window or under the footer.
function revealChatTesterError() {
  const box = element("chat-tester-error");
  const usage = element("chat-tester-usage");
  if (box.hidden) return;
  box.scrollIntoView?.({ block: "nearest" });
  if (!usage.hidden) usage.scrollIntoView?.({ block: "nearest" });
}

function appendChatTesterTurn(kind, text) {
  const item = document.createElement("li");
  const heading = document.createElement("strong");
  const content = document.createElement("p");
  heading.textContent = kind === "user" ? "You" : "Local adapter";
  content.textContent = text;
  item.className = `chat-tester-turn chat-tester-turn-${kind}`;
  item.append(heading, content);
  element("chat-tester-transcript").append(item);
  return content;
}

function setChatTesterTurnState(content, status) {
  const item = content?.parentElement;
  if (!item) return;
  item.dataset.status = status;
  item.classList.toggle("chat-tester-turn-waiting", status === "waiting");
  item.classList.toggle(
    "chat-tester-turn-incomplete",
    ["incomplete", "stopped", "failed"].includes(status),
  );
  content.classList.toggle("chat-tester-stream-cursor", status === "streaming");
  if (status === "waiting") content.setAttribute("aria-hidden", "true");
  else content.removeAttribute("aria-hidden");
  const heading = item.querySelector("strong");
  if (heading) {
    heading.textContent = ["incomplete", "stopped", "failed"].includes(status)
      ? `Local adapter · ${status}`
      : "Local adapter";
  }
}

function updateChatTesterFeedback(event, assistantContent) {
  const previous = state.chatTester.feedback;
  const feedback = nextChatTesterFeedback(previous, event);
  state.chatTester.feedback = feedback;
  if (assistantContent) {
    setChatTesterTurnState(assistantContent, feedback.turnStatus);
  }
  if (feedback.phase !== previous.phase) {
    setChatTesterStatus(chatTesterStatusMessage(feedback.phase));
  }
  return feedback;
}

function clearChatTesterState() {
  state.chatTester.activeController?.abort();
  state.chatTester.activeController = null;
  state.chatTester.conversationId = null;
  state.chatTester.encryptedCredential = null;
  state.chatTester.endpointBaseUrl = null;
  state.chatTester.expiresAt = null;
  state.chatTester.keyId = null;
  state.chatTester.models = [];
  element("chat-tester-model").replaceChildren();
  state.chatTester.feedback = { ...INITIAL_CHAT_TESTER_FEEDBACK };
  state.chatTester.generation += 1;
  element("chat-tester-credential").value = "";
  element("chat-tester-endpoint").value = "";
  element("chat-tester-input").value = "";
  element("chat-tester-secure-form").hidden = false;
  element("chat-tester-message-form").hidden = true;
  element("chat-tester-send").hidden = false;
  element("chat-tester-stop").hidden = true;
  element("chat-tester-transcript").replaceChildren();
  clearChatTesterError();
}

function assertChatTesterKey(result) {
  if (
    !result ||
    typeof result !== "object" ||
    typeof result.keyId !== "string" ||
    typeof result.expiresAt !== "string" ||
    result.algorithm !== "RSA-OAEP-256" ||
    !result.publicKeyJwk ||
    result.publicKeyJwk.kty !== "RSA" ||
    typeof result.publicKeyJwk.n !== "string" ||
    typeof result.publicKeyJwk.e !== "string"
  ) {
    throw new Error("The local tester returned an unexpected encryption key.");
  }
  return result;
}

async function encryptChatTesterCredential(publicKeyJwk, clientCredential) {
  if (!window.crypto?.subtle) {
    throw new Error("This browser cannot create the required local test encryption key.");
  }
  const publicKey = await window.crypto.subtle.importKey(
    "jwk",
    publicKeyJwk,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"],
  );
  const encrypted = await window.crypto.subtle.encrypt(
    { name: "RSA-OAEP" },
    publicKey,
    new TextEncoder().encode(clientCredential),
  );
  const bytes = new Uint8Array(encrypted);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return window.btoa(binary);
}

async function forgetChatTester({ announce = true } = {}) {
  const keyId = state.chatTester.keyId;
  clearChatTesterState();
  if (!keyId) {
    if (announce) {
      setChatTesterStatus("The test is cleared. Paste your key to start again.");
    }
    return;
  }
  try {
    await api("/api/local/chat-test/reset", {
      method: "POST",
      body: { keyId },
    });
    if (announce) {
      setChatTesterStatus("The wizard forgot the key and this chat. Codex may keep the thread in this connection's Docker volume.");
    }
  } catch (error) {
    if (announce) {
      showChatTesterError(error);
      setChatTesterStatus("The test is cleared here. The wizard drops the key in a few minutes.");
    }
  }
}

element("chat-tester-secure-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = element("chat-tester-secure");
  const endpointInput = element("chat-tester-endpoint");
  const clientCredentialInput = element("chat-tester-credential");
  if (!form.reportValidity()) {
    return;
  }

  if (setBusy(button, true, "Starting…") === false) return;
  clearChatTesterError();
  let clientCredential = clientCredentialInput.value;
  clientCredentialInput.value = "";
  let issuedKey;
  let secured = false;
  setChatTesterStatus("Creating a short-lived local encryption key…");
  try {
    issuedKey = assertChatTesterKey(
      await api("/api/local/chat-test/key", { method: "POST", body: {} }),
    );
    const encryptedCredential = await encryptChatTesterCredential(
      issuedKey.publicKeyJwk,
      clientCredential,
    );
    clientCredential = undefined;
    state.chatTester.conversationId = null;
    state.chatTester.encryptedCredential = encryptedCredential;
    state.chatTester.endpointBaseUrl = endpointInput.value;
    state.chatTester.expiresAt = issuedKey.expiresAt;
    state.chatTester.keyId = issuedKey.keyId;
    const catalog = await api("/api/local/chat-test/models", {
      method: "POST",
      body: {
        endpointBaseUrl: state.chatTester.endpointBaseUrl,
        keyId: state.chatTester.keyId,
        encryptedCredential: state.chatTester.encryptedCredential,
      },
    });
    if (!Array.isArray(catalog.models) || !catalog.models.length ||
        catalog.account?.registrationId !== state.installedOwner?.account?.registrationId) {
      throw new Error("The installed ChatGPT account has no available model catalog for this test.");
    }
    state.chatTester.models = catalog.models.map((model) => {
      if (typeof model?.slug !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u.test(model.slug) ||
          typeof model.display_name !== "string" || model.display_name.length > 256) {
        throw new Error("The account model catalog could not be verified.");
      }
      return { slug: model.slug, display_name: model.display_name };
    });
    const modelSelect = element("chat-tester-model");
    modelSelect.replaceChildren(...state.chatTester.models.map(({ slug, display_name }) => {
      const option = document.createElement("option");
      option.value = slug;
      option.textContent = display_name;
      return option;
    }));
    element("chat-tester-secure-form").hidden = true;
    element("chat-tester-message-form").hidden = false;
    setChatTesterStatus("Ready. Send a message before the test key expires.");
    secured = true;
  } catch (error) {
    clientCredential = undefined;
    if (issuedKey?.keyId) {
      try {
        await api("/api/local/chat-test/reset", {
          method: "POST",
          body: { keyId: issuedKey.keyId },
        });
      } catch {
        // The only remaining server material is an expiring private key.
      }
    }
    clearChatTesterState();
    showChatTesterError(error);
    setChatTesterStatus("The key was cleared. Paste it again to retry.");
  } finally {
    clientCredential = undefined;
    clientCredentialInput.value = "";
    setBusy(button, false);
    if (secured) element("chat-tester-input").focus();
  }
});

element("chat-tester-message-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = element("chat-tester-send");
  const resetButton = element("chat-tester-reset");
  const input = element("chat-tester-input");
  if (!form.reportValidity()) {
    return;
  }
  if (
    !state.chatTester.keyId ||
    !state.chatTester.encryptedCredential ||
    !state.chatTester.endpointBaseUrl
  ) {
    showChatTesterError(
      new Error("This test has ended. Paste your key again."),
    );
    return;
  }

  const model = element("chat-tester-model").value;
  if (!state.chatTester.models.some((entry) => entry.slug === model)) {
    showChatTesterError(new Error("Choose a model from the installed account's current catalog."));
    return;
  }
  const controller = new AbortController();
  if (
    startOperation(button, "Waiting for response…", { markMainBusy: false }) ===
    false
  ) {
    return;
  }
  state.chatTester.activeController = controller;
  clearChatTesterError();
  const text = input.value;
  const generation = state.chatTester.generation;
  input.value = "";
  appendChatTesterTurn("user", text);
  const assistantContent = appendChatTesterTurn("assistant", "Preparing response");
  updateChatTesterFeedback({ type: "send" }, assistantContent);
  element("chat-tester-transcript").setAttribute("aria-busy", "true");
  button.hidden = true;
  element("chat-tester-stop").hidden = false;
  resetButton.disabled = true;
  try {
    const result = await streamChatTesterMessage(
      {
        endpointBaseUrl: state.chatTester.endpointBaseUrl,
        keyId: state.chatTester.keyId,
        encryptedCredential: state.chatTester.encryptedCredential,
        input: text,
        model,
        ...(state.chatTester.conversationId
          ? { conversationId: state.chatTester.conversationId }
          : {}),
      },
      (event, data) => {
        if (state.chatTester.generation !== generation) return;
        if (event === "accepted") {
          updateChatTesterFeedback({ type: "accepted" }, assistantContent);
        } else if (event === "progress") {
          updateChatTesterFeedback(
            { type: "progress", upstreamPhase: data.phase },
            assistantContent,
          );
        } else if (event === "delta" && typeof data.text === "string") {
          const hadText = state.chatTester.feedback.receivedText;
          const feedback = updateChatTesterFeedback(
            { type: "delta", text: data.text },
            assistantContent,
          );
          if (data.text.length === 0) return;
          if (!hadText) assistantContent.textContent = "";
          assistantContent.textContent += data.text;
          setChatTesterTurnState(assistantContent, feedback.turnStatus);
        }
      },
      { signal: controller.signal },
    );
    if (state.chatTester.generation !== generation) {
      return;
    }
    state.chatTester.conversationId = result.conversationId;
    if (!state.chatTester.feedback.receivedText) {
      throw new Error("The local adapter completed without a visible response.");
    }
    updateChatTesterFeedback({ type: "complete" }, assistantContent);
  } catch (error) {
    if (state.chatTester.generation === generation) {
      if (controller.signal.aborted) {
        if (!state.chatTester.feedback.receivedText) {
          assistantContent.textContent = "Stopped before output was returned.";
        }
        updateChatTesterFeedback({ type: "stopped" }, assistantContent);
      } else {
        if (!state.chatTester.feedback.receivedText) {
          assistantContent.textContent = "No response was returned.";
        }
        updateChatTesterFeedback({ type: "failed" }, assistantContent);
        showChatTesterError(error);
      }
    }
  } finally {
    if (state.chatTester.activeController === controller) {
      state.chatTester.activeController = null;
    }
    resetButton.disabled = false;
    element("chat-tester-stop").hidden = true;
    button.hidden = false;
    element("chat-tester-transcript").setAttribute("aria-busy", "false");
    stopOperation();
    // Restoring Send can move the error after it was scrolled into view.
    revealChatTesterError();
    // Send or Stop held focus and is now hidden; keep the person's place.
    if (!document.activeElement || document.activeElement === document.body) {
      input.focus();
    }
  }
});

element("chat-tester-stop").addEventListener("click", () => {
  const controller = state.chatTester.activeController;
  if (!controller || controller.signal.aborted) return;
  updateChatTesterFeedback({ type: "stopping" });
  controller.abort();
});

element("chat-tester-reset").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (setBusy(button, true, "Forgetting…") === false) return;
  clearChatTesterError();
  try {
    await forgetChatTester();
  } finally {
    setBusy(button, false);
  }
});

function readClaudeReview(kind) {
  return Object.fromEntries(CLAUDE_REVIEW_KEYS.map(key => [key,
    document.querySelector(`[data-claude-${kind}="${key}"]`)?.checked === true]));
}
function claudeReviewAccepted(kind) { return Object.values(readClaudeReview(kind)).every(value => value); }

// The Claude sign-in status and what the setup guide reads from it: unchecked, waiting or ready.
function setClaudeAuthStatus(guideState, text) {
  const status = element("claude-auth-status");
  status.dataset.guideState = guideState;
  status.textContent = text;
}

// The one-time key is on screen only right after an install. The guide reads data-guide-state.
function setClaudeOneTimeKey(key) {
  element("claude-client-key").textContent = key;
  element("claude-copy-key").dataset.guideState = key ? "fresh" : "none";
}

// The setup guide reads "not-running" for a companion that keeps stopping. Its logs tell an account lock
// from other causes, so the row points to the documented recovery and not to a reinstall.
function showClaudeRuntime(runtime) {
  const status = element("claude-runtime-status");
  status.dataset.guideState = claudeKeepsStopping(runtime) ? "not-running" : runtime;
  status.textContent = CLAUDE_RUNTIME_TEXT[runtime];
  element("claude-runtime-help").hidden = !claudeKeepsStopping(runtime) && runtime !== "stopped";
}

// What Docker and the approval say about the companion.
function renderClaudeStatus({ runtime, approvalExpired, expiresAt, securityRebuild }) {
  showClaudeRuntime(runtime);
  const replace = Boolean(securityRebuild);
  for (const part of document.querySelectorAll("[data-claude-current]")) part.hidden = replace;
  element("claude-approval").hidden = element("claude-models-row").hidden = replace;
  element("claude-approval-status").replaceChildren(approvalExpired ? "Expired " : "Good until ", localTime(expiresAt));
  watchClaudeStart(runtime);
}

// Docker's first health check runs a minute after the companion starts, and a companion
// that keeps failing turns unhealthy at its third failed check, about three minutes in.
// While the row says starting, Relmio reads the companion again every 30 seconds, at
// most 7 times. A settled runtime, a companion Relmio no longer finds, or leaving the
// view ends the reads. An unreadable status shows until a later read finds a runtime, and
// a failed read only uses up its check. If the last check ends before the runtime settles,
// the row says that it is not confirmed.
function watchClaudeStart(runtime) {
  window.clearTimeout(state.claudeStatusTimer);
  state.claudeStatusTimer = null;
  state.claudeStatusGeneration += 1;
  state.claudeStatusChecks = 7;
  if (runtime === "starting") scheduleClaudeStatusPoll();
}

function scheduleClaudeStatusPoll(delay = 30_000) {
  const generation = state.claudeStatusGeneration;
  const left = () => generation !== state.claudeStatusGeneration || element("claude-sign-in").hidden;
  state.claudeStatusTimer = window.setTimeout(async () => {
    state.claudeStatusTimer = null;
    if (left()) return;
    // A hidden tab or a running operation skips its turn; the page ticks once when the tab shows again.
    if (document.hidden || state.operationBusy) {
      scheduleClaudeStatusPoll();
      return;
    }
    state.claudeStatusChecks -= 1;
    let found = null;
    try {
      found = await readClaudeStatus();
    } catch {
      // A failed or unreadable read uses up this check; the next one may read the companion.
    }
    if (left()) return;
    const runtime = found?.runtime;
    if (runtime === "absent") showClaudeRuntime(runtime);
    else if (runtime && runtime !== "starting" && runtime !== "unavailable") renderClaudeStatus(found);
    else if (state.claudeStatusChecks > 0) {
      if (runtime) showClaudeRuntime(runtime);
      scheduleClaudeStatusPoll();
    } else showClaudeRuntime("unconfirmed");
  }, delay);
}

// One status read: the companion's snapshot, or { runtime: "absent" } or { runtime: "unavailable" }
// when the server finds no companion or cannot read it. Any other answer throws.
async function readClaudeStatus() {
  const result = await api("/api/local/claude/status");
  if (!hasExactKeys(result, ["target", "managed", "state", "snapshot"]) || result.target !== "n8n-claude-oauth" ||
      result.managed !== ["healthy", "partial"].includes(result.state)) throw dashboardContractError();
  if (result.managed) return normalizeN8nClaudeDashboardSnapshot(result.snapshot);
  if (!["absent", "unavailable"].includes(result.state) || result.snapshot !== null) throw dashboardContractError();
  return { runtime: result.state };
}

// The first check names the release it is about, in the setup and at a renewal. The full checksum is in Details.
function showClaudeRelease({ version, executableSha256: checksum }) {
  for (const text of document.querySelectorAll("[data-claude-binary]")) {
    text.textContent = `I checked that Claude Code ${version ? `${version} ` : ""}is the official version.`;
  }
  for (const hint of document.querySelectorAll("[data-claude-checksum]")) {
    hint.hidden = !checksum;
    hint.textContent = checksum ? `Checksum ${checksum.slice(0, 8)}…${checksum.slice(-8)}.` : "";
  }
}

function renderClaudeManagement(snapshot) {
  normalizeN8nClaudeDashboardSnapshot(snapshot);
  showClaudeRelease(snapshot);
  element("claude-sign-in").hidden = false;
  renderClaudeStatus(snapshot);
  element("claude-models-value").textContent = `${snapshot.models.length} allowed`;
  element("claude-installed-models").textContent = `Approved models: ${snapshot.models.join(", ")}`;
  setClaudeAuthStatus("unchecked", "Sign-in has not been checked.");
  for (const input of document.querySelectorAll("[data-claude-renew]")) input.checked = false;
  updateClaudeRenewal();
}

function renderClaudeInstallResult(result) {
  if (!hasExactKeys(result, ["target", "endpoint", "baseUrl", "protocol", "networkName", "n8nContainerName",
    "hostPublication", "clientCredential", "credentialShownOnce", "deploymentMode", "models", "expiresAt",
    ...(result.n8nCredential !== undefined ? ["n8nCredential"] : [])]) ||
      result.endpoint !== "http://relmio-claude:14502/v1" || result.baseUrl !== result.endpoint ||
      result.protocol !== "openai-chat-completions" || result.hostPublication !== "none" ||
      !isSafeDockerDisplayName(result.networkName) || !isSafeDockerDisplayName(result.n8nContainerName) ||
      !/^[A-Za-z0-9_-]{32,256}$/u.test(result.clientCredential ?? "") ||
      result.credentialShownOnce !== true || result.deploymentMode !== "installed") {
    throw new Error("The local Claude installer returned an unexpected response.");
  }
  normalizeN8nClaudeDashboardSnapshot({ target: result.target, endpoint: result.endpoint, auth: { configured: true, disclosure: "one-time" },
    canRemove: true, models: result.models, expiresAt: result.expiresAt, approvalExpired: false, runtime: "starting" });
  setClaudeOneTimeKey(result.clientCredential);
  element("recipe-model").textContent = result.models[0];
  showConnected({ companion: "claude", name: "Claude", credential: credentialInN8n(result, "Relmio Claude"),
    text: "One thing is left: sign in to Claude." });
  const npxSignIn = showDoneSignIn("Claude", "relmio claude companion login");
  element("install-result-list").append(factRow("n8n container", result.n8nContainerName), factRow("Docker network", result.networkName),
    factRow("Host publication", "None"), factRow("Models", result.models.join(", ")), factRow("Your checks", node("span", "", "Good until ", localTime(result.expiresAt))));
  replaceListItems(element("ready-install-notes"), [
    "It needs about a minute to start. Installation does not prove Claude model access. After you signed in, check it on Home: Manage Claude, then Claude sign-in.",
    npxSignIn,
    "Text only, one request at a time. Not AI Agent tools or the n8n AI Assistant.",
    CLAUDE_POLICY,
  ]);
}

function updateClaudeRenewal() {
  element("claude-renew").disabled = !claudeReviewAccepted("renew");
}
for (const input of document.querySelectorAll("[data-claude-renew]")) input.addEventListener("change", updateClaudeRenewal);

// The removal confirmation names what is deleted, so changing the keep choice clears it.
function updateClaudeKeepLogin() {
  element("claude-remove-confirm").checked = false;
  element("claude-remove").disabled = true;
  element("claude-remove-confirm-copy").textContent = element("claude-keep-login").checked
    ? "Delete this connection for good, but keep my Claude sign-in."
    : "Delete this connection and my Claude sign-in in it for good.";
}
element("claude-keep-login").addEventListener("change", updateClaudeKeepLogin);

element("claude-check-sign-in").addEventListener("click", async event => {
  const button = event.currentTarget;
  if (state.installedTarget !== "n8n-claude-oauth" || setBusy(button, true, "Checking…") === false) return;
  clearError();
  try {
    const result = await api("/api/local/claude/auth-status", { method: "POST", body: {} });
    if (!hasExactKeys(result, ["loggedIn", "authMethod", "subscriptionType"]) ||
        typeof result.loggedIn !== "boolean" || ![result.authMethod, result.subscriptionType].every(value =>
          value === null || (typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/u.test(value)))) throw new Error("The Claude sign-in status is invalid.");
    const signedIn = result.loggedIn && result.authMethod === "claude.ai";
    setClaudeAuthStatus(signedIn ? "ready" : "waiting", signedIn
      ? `Signed in with claude.ai (${result.subscriptionType ?? "subscription unknown"}). This does not prove model access.`
      : element("claude-approval").hidden ? "Not signed in with claude.ai. Remove Claude and set it up again before you sign in."
        : "Not signed in with claude.ai. Run the command in your terminal, then check again.");
    // The line under the title still said that the sign-in was not checked.
    if (element("claude-runtime-status").dataset.guideState === "running") {
      element("manage-status").textContent = signedIn ? "Running and signed in" : "Running, but not signed in";
    }
  } catch (error) {
    setClaudeAuthStatus("unchecked", "Sign-in has not been checked.");
    showError(error);
  }
  finally { setBusy(button, false); }
});

async function changeClaude(action, body = {}) {
  const result = await api(`/api/local/claude/${action}`, { method: "POST", body: { confirmed: true, ...body } });
  const changed = action === "remove" ? "removed" : "changed";
  if (!hasExactKeys(result, ["target", changed, ...(action === "remove" ? ["loginKept"] : action === "renew" ? ["expiresAt"] : [])]) ||
      result.target !== "n8n-claude-oauth" || result[changed] !== true ||
      (action === "remove" && typeof result.loginKept !== "boolean") ||
      (action === "renew" && (typeof result.expiresAt !== "string" || !Number.isFinite(Date.parse(result.expiresAt))))) throw new Error("The Claude action result is invalid.");
  return result;
}

element("claude-renew").addEventListener("click", async event => {
  const button = event.currentTarget;
  if (state.installedTarget !== "n8n-claude-oauth" || !claudeReviewAccepted("renew")) return;
  if (setBusy(button, true, "Renewing…") === false) return;
  clearError();
  try {
    const { expiresAt } = await changeClaude("renew", { review: readClaudeReview("renew") });
    for (const input of document.querySelectorAll("[data-claude-renew]")) input.checked = false;
    // Renewal restarts the companion, and Docker's first health check takes about a minute.
    renderClaudeStatus({ runtime: "starting", approvalExpired: false, expiresAt });
    setClaudeAuthStatus("unchecked", "Approval renewed. Check sign-in before use.");
    element("manage-status").textContent = "Your checks are renewed. Claude restarts now.";
    state.dashboardSnapshotStale = true;
  } catch (error) { showError(error); }
  finally { setBusy(button, false); }
});

element("claude-sign-out").addEventListener("click", async () => {
  if (state.installedTarget !== "n8n-claude-oauth" || !await confirmAction(element("siwc-refresh"), {
    icon: "log-out", title: "Sign out of Claude?", facts: [["laptop", "This computer"]],
    text: "n8n can't use Claude until you sign in again. Other Claude apps stay signed in.", action: "Sign out",
  })) return;
  const button = element("claude-sign-out");
  if (setBusy(button, true, "Signing out…") === false) return;
  clearError();
  try {
    await changeClaude("sign-out");
    setClaudeAuthStatus("unchecked", "Claude signed out.");
    element("manage-status").textContent = "Claude is signed out here.";
  } catch (error) { showError(error); }
  finally { setBusy(button, false); }
});

element("claude-remove").addEventListener("click", () => {
  // Removal deletes the Claude sign-in too, unless the person chose to keep it for a reinstall.
  const keepLogin = element("claude-keep-login").checked;
  if (element("claude-remove-confirm").checked) void removeConnection("n8n-claude-oauth", async () => {
    const { loginKept } = await changeClaude("remove", keepLogin ? { keepLogin: true } : {});
    return `${N8N_STAYS} ${loginKept ? "Your Claude sign-in is kept for the next setup."
      : keepLogin ? "Relmio could not keep the Claude sign-in. Sign in again after the next setup." : "Its Claude sign-in is deleted."}`;
  });
});

element("claude-check-models").addEventListener("click", async event => {
  const button = event.currentTarget;
  if (state.installedTarget !== "n8n-claude-oauth") return;
  const clientKey = element("claude-probe-key").value;
  element("claude-probe-key").value = "";
  if (setBusy(button, true, "Checking…") === false) return;
  clearError();
  try {
    const result = await api("/api/local/claude/models", { method: "POST", body: { clientKey } });
    if (!hasExactKeys(result, ["models"]) || !Array.isArray(result.models) || !result.models.length ||
        result.models.length > 8 || new Set(result.models).size !== result.models.length ||
        result.models.some(model => typeof model !== "string" || model.length > 128 ||
          !/^claude-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(model) || model.includes("fable"))) throw new Error("The Claude model list is invalid.");
    element("claude-model-check-note").textContent = `Companion lists: ${result.models.join(", ")}. No Claude prompt was sent; account access is not proved.`;
  } catch (error) { showError(error); }
  finally { setBusy(button, false); }
});

function validateLocalModelStatus(result) {
  if (!hasExactKeys(result, [
    "target", "managed", "status", "installId", "modelId", "modelDigest",
    "endpoint", "networkName", "containerName", "resourceBudget",
    "operationId", "progress", "reason",
    ...Object.keys(copyModelRuntimeNotice(result)),
    ...(result?.n8nCredential !== undefined ? ["n8nCredential"] : []),
  ]) || result.target !== "n8n-local-model" ||
    !["absent", "unavailable", "partial", "runtime-ready", "downloading", "model-ready", "model-error"].includes(result.status) ||
    result.managed !== !["absent", "unavailable"].includes(result.status)) {
    throw new Error("The private model status is invalid.");
  }
  if (["absent", "unavailable", "partial"].includes(result.status)) {
    if (result.installId !== null || result.modelId !== null || result.modelDigest !== null ||
      result.endpoint !== null || result.progress !== null) {
      throw new Error("An unverified model cannot be configured.");
    }
    return result;
  }
  if (!LOCAL_MODEL_IDS.has(result.modelId) ||
    result.endpoint !== "http://n8n-local-model:11434/v1" ||
    !isSafeDockerDisplayName(result.networkName) ||
    !isSafeDockerDisplayName(result.containerName) ||
    !/^[a-f0-9-]{16,64}$/iu.test(result.installId) ||
    (result.modelDigest !== null && !/^[a-f0-9]{64}$/u.test(result.modelDigest)) ||
    (result.status === "model-ready" && !result.modelDigest) ||
    !hasExactKeys(result.resourceBudget, ["contextTokens", "memoryBytes", "cpus"]) ||
    !Number.isSafeInteger(result.resourceBudget.contextTokens) || result.resourceBudget.contextTokens <= 0 ||
    !Number.isSafeInteger(result.resourceBudget.memoryBytes) || result.resourceBudget.memoryBytes <= 0 ||
    !Number.isFinite(result.resourceBudget.cpus) || result.resourceBudget.cpus <= 0 ||
    (result.operationId !== null && !/^[a-f0-9]{32}$/u.test(result.operationId))) {
    throw new Error("The installed model identity is invalid.");
  }
  if (result.progress !== null && (!hasExactKeys(result.progress, ["status", "completed", "total"]) ||
    !["downloading", "verifying", "model-ready", "model-error"].includes(result.progress.status) ||
    (result.progress.completed !== null && (!Number.isSafeInteger(result.progress.completed) || result.progress.completed < 0)) ||
    (result.progress.total !== null && (!Number.isSafeInteger(result.progress.total) || result.progress.total < 0)) ||
    (result.progress.completed !== null && result.progress.total !== null && result.progress.completed > result.progress.total))) {
    throw new Error("The model transfer status is invalid.");
  }
  return result;
}

function clearLocalModelPoll() {
  window.clearTimeout(state.localModelPollTimer);
  state.localModelPollTimer = null;
  state.localModelGeneration += 1;
}

// A fresh install shows the model as a step of its own, everything later is in its row of the manage view.
const installingModel = () => state.managed === null;

function localModelProgress({ progress }) {
  if (progress?.status === "verifying") return "Relmio tries the model now";
  return progress?.completed && progress.total
    ? `${modelGigabytes(progress.completed)} of ${modelGigabytes(progress.total)}` : "The download starts";
}

function renderLocalModelStatus(status) {
  validateLocalModelStatus(status);
  const ready = status.status === "model-ready";
  const active = status.status === "downloading";
  const retry = !status.downloadUnavailable && ["partial", "runtime-ready", "model-error"].includes(status.status);
  markChange("model", active);
  const messages = {
    absent: ["Not installed", "No managed private model is installed."],
    unavailable: ["Could not be checked", "Ownership could not be verified. No model settings or removal action are available."],
    partial: ["Setup did not finish", "Installation is incomplete or ownership is ambiguous. No model settings are available; inspect the local Docker state."],
    "runtime-ready": ["No model yet", "The private runtime is ready, but no model answered yet. Download it again."],
    downloading: ["Downloading", `${localModelProgress(status)}. You can leave this page. The download goes on.`],
    "model-ready": ["Working", `${status.modelId} answered a test. That does not prove every workflow. It has no password: other apps on n8n's private network can use, change or delete it.`],
    "model-error": ["Did not load", "The download or the test did not finish. The files that are here already stay."],
  };
  const [value, text] = messages[status.status];
  const detail = [status.runtimeWarning, status.downloadUnavailable ? "The original model files cannot be downloaded again." : text].filter(Boolean).join(" ");
  element("local-model-state").textContent = value;
  element("local-model-detail").textContent = detail;
  element("local-model-review-retry").hidden = !retry;
  element("recipe-model").textContent = ready ? status.modelId : "";
  element("recipe-url").textContent = ready ? status.endpoint : "";
  if (installingModel()) renderInstalledModel(status, { ready, active, retry, detail });
  else if (ready) renderManageRecipe("local-model");
  else element("manage-n8n-settings").hidden = true;
  if (active) scheduleLocalModelPoll();
  else clearLocalModelPoll();
}

// The setup stays on Install until the model answered. Then the last step says how to use it.
function renderInstalledModel(status, { ready, active, retry, detail }) {
  if (ready) {
    showConnected({ companion: "local-model", name: "The model", credential: state.modelCredential });
    replaceListItems(element("ready-install-notes"), [detail, "CPU answers can be slow. There is no cloud fallback."]);
    if (state.view === "model-view") showView("done-view");
  } else if (active) {
    showModelStep({ icon: "download", title: "Downloading your model", text: localModelProgress(status), progress: status.progress });
  } else showModelStep({ icon: "alert", tone: "warning", title: "The model did not load", text: detail, retry });
}

// `progress` is what the server knows about a download that runs, or null before its first byte.
function showModelStep({ icon, tone, title, text, progress, retry = false }) {
  const box = element("model-state");
  if (tone) box.dataset.tone = tone;
  else delete box.dataset.tone;
  element("model-icon").className = `rm-icon rm-icon--${icon}`;
  element("model-text").textContent = text;
  element("model-retry").hidden = !retry;
  const bar = element("model-bar");
  bar.hidden = element("model-note").hidden = progress === undefined;
  // The bar fills once both sizes are known. It only slides before that, and while the model is tried.
  const share = progress?.status === "downloading" && progress.total && progress.completed !== null ? progress.completed / progress.total : null;
  bar.classList.toggle("rm-progress--indeterminate", share === null);
  if (share === null) bar.removeAttribute("aria-valuenow");
  else bar.setAttribute("aria-valuenow", String(Math.round(share * 100)));
  bar.querySelector(".rm-progress__bar").style.setProperty("--rm-progress", String(share ?? 0));
  if (element("model-title").textContent === title) return;
  element("model-title").textContent = title;
  // A new state is read out, and the button that led to it may be gone.
  if (state.view === "model-view") focusHeading(element("model-view"));
}

function scheduleLocalModelPoll(delay = 3_000) {
  if (state.localModelPollTimer !== null) return;
  const generation = state.localModelGeneration;
  state.localModelPollTimer = window.setTimeout(async () => {
    state.localModelPollTimer = null;
    if (generation !== state.localModelGeneration) return;
    // A hidden tab skips the request; the page ticks once when it shows again.
    if (document.hidden) {
      scheduleLocalModelPoll();
      return;
    }
    try {
      const status = await api("/api/local/model/operation");
      if (generation === state.localModelGeneration) renderLocalModelStatus(status);
    } catch (error) {
      if (generation === state.localModelGeneration) showLocalModelFailure(error);
    }
  }, delay);
}

// A model Relmio cannot read has no settings and no repair until a later check finds it.
function showLocalModelFailure(error) {
  element("local-model-state").textContent = "Could not be checked";
  element("local-model-detail").textContent = "Model status could not be verified. Check again.";
  element("local-model-review-retry").hidden = true;
  element("manage-n8n-settings").hidden = true;
  if (installingModel()) showModelStep({ icon: "alert", tone: "warning", title: "Relmio lost sight of the model", text: "The download may still run. Check again." });
  showError(error);
}

async function refreshLocalModelStatus() {
  clearLocalModelPoll();
  const generation = state.localModelGeneration;
  const status = await api("/api/local/model/status");
  if (generation === state.localModelGeneration) renderLocalModelStatus(status);
}

async function reviewLocalModelAction(action) {
  const review = await api("/api/local/model/plan", {
    method: "POST",
    body: action === "remove" ? { action, removeModelData: true } : { action },
  });
  if (!hasExactKeys(review, [
    "reviewId", "action", "installId", "modelId", "endpoint", "modelDigest",
    "networkName", "containerName", "resourceBudget", "removeModelData",
  ]) || review.action !== action || !/^[a-f0-9-]{16,64}$/iu.test(review.reviewId) ||
    !LOCAL_MODEL_IDS.has(review.modelId) ||
    review.endpoint !== "http://n8n-local-model:11434/v1" ||
    review.removeModelData !== (action === "remove") ||
    !isSafeDockerDisplayName(review.networkName) ||
    !isSafeDockerDisplayName(review.containerName) ||
    !hasExactKeys(review.resourceBudget, ["contextTokens", "memoryBytes", "cpus"])) {
    throw new Error("The model action review is invalid.");
  }
  return review;
}

// A retry keeps what is already downloaded. The dialog names the model and this computer before it starts.
async function retryLocalModel(button = element("local-model-review-retry")) {
  clearError();
  let review = null;
  if (!startOperation(button, "Checking…")) return;
  try {
    review = await reviewLocalModelAction("retry");
  } catch (error) {
    showError(error);
  } finally {
    stopOperation();
  }
  if (!review || !await confirmAction(element("siwc-refresh"), {
    icon: "download", title: "Download the model again?", facts: [["laptop", "This computer"], ["cpu", review.modelId]],
    text: `It may use up to ${modelGigabytes(review.resourceBudget.memoryBytes)} of memory. Your n8n does not change.`, action: "Download",
  })) return;
  if (!startOperation(button, "Starting…")) return;
  try {
    renderLocalModelStatus(await api("/api/local/model/apply", { method: "POST", body: { reviewId: review.reviewId, confirmed: true } }));
  } catch (error) {
    showError(error);
  } finally {
    stopOperation();
  }
}
for (const id of ["local-model-review-retry", "model-retry"]) {
  element(id).addEventListener("click", (event) => { void retryLocalModel(event.currentTarget); });
}
for (const id of ["local-model-refresh", "model-check"]) {
  element(id).addEventListener("click", () => {
    clearError();
    void refreshLocalModelStatus().catch(showLocalModelFailure);
  });
}

// Everything a setup or a manage view left on the page: plans, consents, keys, secrets and open rows.
function resetPendingSetupState() {
  invalidatePlan();
  clearDone();
  resetManageView();
  clearStackSecrets();
  watchClaudeStart(null);
  state.installedTarget = null;
  state.trail = [];
  state.signedInNow = false;
  element("repair-warning").hidden = true;
  for (const input of document.querySelectorAll("[data-claude-review], [data-claude-renew]")) input.checked = false;
  siwcRecovery.clear();
}

const suggestedTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
if (suggestedTimeZone) element("n8n-stack-timezone").value = suggestedTimeZone;
syncControls();
openHomeView(window.location.hash);
void enterDashboardView({ preserveFocus: true });

// Hidden tabs skip their status requests. One tick runs when the tab shows again.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (state.imagesTimer !== null) scheduleInstalledImagesPoll(state.imagesGeneration, 0);
  if (state.localModelPollTimer !== null) {
    window.clearTimeout(state.localModelPollTimer);
    state.localModelPollTimer = null;
    scheduleLocalModelPoll(0);
  }
  if (state.claudeStatusTimer !== null) {
    window.clearTimeout(state.claudeStatusTimer);
    scheduleClaudeStatusPoll(0);
  }
});
