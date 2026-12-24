import { accountUiState, createSiwcControls, createSiwcRecovery, createSiwcRefresh, normalizeSiwcAccount, prepareSiwcBrowser, siwcErrorFromResponse, siwcErrorText } from "./siwc-controls.js";
import { bindWizardNavigation, flashCopied, readWizardSession, takeWizardIntent } from "./session.js";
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
// Docker reports "starting" for about a minute after every install, renewal or Docker
// restart, so it reads as a calm state. Only a companion that keeps stopping gets advice.
// A status read can find "absent" or "unavailable" instead of a runtime; "unconfirmed"
// follows the last check when the runtime has not settled.
const CLAUDE_RUNTIME_TEXT = Object.freeze({
  running: "Running.",
  starting: "Starting. The first check takes about a minute.",
  restarting: "Restarting. The companion keeps stopping.",
  unhealthy: "Unhealthy. The companion fails its health check.",
  stopped: "Stopped. The companion container is not running.",
  absent: "Not found. Relmio no longer finds the companion on this computer.",
  unavailable: "Unavailable. Relmio could not read the companion's status.",
  unconfirmed: "Unknown. Relmio could not confirm the companion's state. Check again with Refresh status on the dashboard.",
});
// The logs tell an account lock from other causes. Only removal or replacement
// that keeps the login also keeps the lock. Point to the documented recovery, not a reinstall.
const CLAUDE_NOT_RUNNING_ADVICE =
  "Check its logs with docker logs relmio-claude. If they show account_locked, follow the account-lock recovery guide in the docs only after everything that uses this Claude account has stopped.";
const claudeKeepsStopping = (runtime) => runtime === "restarting" || runtime === "unhealthy";

const BRIDGE_REMOVAL_BLOCKED =
  "This bridge keeps an offline legacy credential volume and migration archive. Relmio cannot remove it yet; nothing was deleted.";

const token = readWizardSession();
// The start page's This computer card asks for the chooser, or one of its setups.
const startIntent = takeWizardIntent();

const element = (id) => document.getElementById(id);

const state = {
  step: 1,
  target: "xai-grok-build",
  dockerAvailable: false,
  loopbackExposure: false,
  localN8nStackState: null,
  planId: null,
  plan: null,
  installedStack: null,
  stackAddonPrefill: null,
  installedTarget: null,
  installUnconfirmed: false,
  managing: false,
  operationBusy: false,
  operationButton: null,
  operationControlObserver: null,
  operationControlStates: [],
  operationLabel: "",
  operationProgressStartedAt: 0,
  operationProgressTimer: null,
  suppressTargetRefresh: false,
  n8nContainers: [],
  n8nCandidates: [],
  n8nDiscoveryLoaded: false,
  n8nOAuthExists: false,
  n8nOAuthGeneration: 0,
  n8nOAuthAttemptId: null,
  n8nOAuthRetryBlocked: false,
  n8nOAuthCancellationMessage: "",
  n8nOAuthIntent: { purpose: "sign-in" },
  installedOwner: null,
  installedSiwcModelLocked: false,
  catalogLabels: new Map(),
  assistantSearxngReviewId: null,
  assistantSearxngReview: null,
  localModelReview: null,
  localModelPollTimer: null,
  localModelGeneration: 0,
  localModelReady: false,
  dashboardSnapshot: null,
  dashboardSnapshotStale: true,
  dashboardSelectedTarget: null,
  dashboardBusy: false,
  dashboardGeneration: 0,
  stackUpdate: null,
  dashboardStaleTimer: null,
  dashboardFocusIdentity: null,
  dashboardUsage: null,
  installedUsage: null,
  installedImages: null,
  imagesGeneration: 0,
  imagesTimer: null,
  claudeStatusTimer: null,
  claudeStatusGeneration: 0,
  claudeStatusChecks: 0,
  installImagesReady: false,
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

const messageBox = element("global-message");
const messageText = element("global-message-text");
const errorBox = element("global-error");
const errorText = element("global-error-text");

bindWizardNavigation(element("back-to-vps"), "/", token);
bindWizardNavigation(element("setup-another-local"), "/local", token);
bindWizardNavigation(element("return-to-vps"), "/", token);
bindWizardNavigation(element("local-route-vps-openai"), "/", token);
bindWizardNavigation(element("local-route-vps-supergrok"), "/supergrok-vps", token);
bindWizardNavigation(element("local-route-vps-model"), "/local-model-vps", token);
bindWizardNavigation(element("dashboard-hosting-link"), "/hosting", token);
initWizardTopbar({
  session: token,
  isBusy: () => state.operationBusy,
  loadProjectMeta: () => api("/api/local/project-meta"),
});

// Step 1 has two stages so each fits one screen: choose a connection, then
// check its settings. The form, its fields and the review submit are shared.
function showSetupStage(stage, { focus = true } = {}) {
  const configure = stage === "configure";
  element("choose-stage").hidden = configure;
  element("configure-stage").hidden = !configure;
  element("back-to-vps").hidden = configure;
  element("choose-continue").hidden = configure;
  element("configure-back").hidden = !configure;
  element("review-button").hidden = !configure;
  element("choose-step-caption").textContent = configure
    ? "Step 1 of 4 · Settings"
    : "Step 1 of 4 · Choose";
  element("choose-title").textContent = configure
    ? "Check the settings"
    : "Choose what to set up";
  updateStackChoice(configure);
  if (focus) focusSetupHeading(element("choose-title"));
}

function updateStackChoice(configure) {
  const note = element("stack-choice-note");
  note.hidden = configure || state.target !== "local-n8n-stack";
  if (!note.hidden) note.textContent = state.loopbackExposure === true
    ? "Set up new n8n. Other computers may reach it. Update Docker to 28 or later."
    : state.loopbackExposure === null
      ? "Set up new n8n. Relmio could not confirm that Docker keeps it private."
      : "Set up new n8n. A public ngrok link is optional.";
}

function focusSetupHeading(heading) {
  if (!heading) return;
  heading.focus({ preventScroll: true });
  const bounds = heading.getBoundingClientRect();
  if (bounds.top < 56 || bounds.bottom > window.innerHeight) heading.scrollIntoView({ block: "start", behavior: "instant" });
}

element("choose-continue").addEventListener("click", () => {
  if (state.operationBusy) return;
  showSetupStage("configure");
  if (!element("local-siwc").hidden) siwc.load().catch(showError);
});

element("configure-back").addEventListener("click", () => {
  if (state.operationBusy) return;
  showSetupStage("choose");
});

element("local-route-current").addEventListener("click", () => {
  if (state.operationBusy) return;
  showSetupStage("choose", { focus: false });
  document.querySelector('input[name="target"]:checked')?.focus({
    preventScroll: true,
  });
});

function setMessage(text) {
  messageText.textContent = text;
  messageBox.hidden = false;
}

// The status line stays in the page as a live region. An empty one takes no room.
function clearMessage() {
  messageText.textContent = "";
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
    ? "Relmio could not build the local image. Check that Docker is running, has enough disk space, and can pull its base image."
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

function stackUsesNgrok() {
  return element("n8n-stack-public-access").checked;
}

function updateStackPublicAccess() {
  const enabled = isN8nStack(state.target) && stackUsesNgrok();
  for (const id of ["ngrok-hostname-field", "ngrok-checklist"]) {
    element(id).hidden = !enabled;
  }
  const hostname = element("ngrok-hostname");
  hostname.disabled = !enabled;
  hostname.required = enabled;
  if (!enabled) hostname.setCustomValidity("");
  element("boundary-title").textContent = enabled ? "This computer, plus a public link" : "This computer only";
  element("boundary-detail").textContent = enabled
    ? "n8n stays on this computer. The public ngrok link requires Basic Auth."
    : "n8n stays on this computer. No public URL is created.";
  invalidatePlan();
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

function resetBasicAuthPasswordVisibility() {
  const input = element("ngrok-basic-auth-password");
  const button = element("toggle-ngrok-basic-auth-password");
  input.type = "password";
  button.textContent = "Show password";
  button.setAttribute("aria-pressed", "false");
}

const OPERATION_INTERACTIVE_SELECTOR =
  'button, input, select, textarea, summary, a[href], [contenteditable]';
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

function readOperationAttribute(control, name) {
  if (typeof control.getAttribute === "function") {
    return control.getAttribute(name);
  }
  return control.attributes?.get?.(name) ?? null;
}

function restoreOperationAttribute(control, name, value) {
  if (value === null) {
    if (typeof control.removeAttribute === "function") {
      control.removeAttribute(name);
    } else {
      control.attributes?.delete?.(name);
    }
    return;
  }
  control.setAttribute?.(name, value);
}

function operationControlCandidates() {
  const scope = typeof document === "undefined"
    ? element("install-panel")
    : document;
  return Array.from(
    scope.querySelectorAll?.(OPERATION_INTERACTIVE_SELECTOR) ?? [],
  );
}

function isOperationAllowedControl(control) {
  return Boolean(control?.closest?.(".rm-guide-layer button, .rm-guide-layer select, .rm-guide-layer summary, [data-guide-help]") ||
    control?.closest?.(OPERATION_ALLOWED_SELECTOR));
}

function lockOperationControl(control) {
  if (!control || isOperationAllowedControl(control)) return;
  const existingSnapshot = state.operationControlStates.find(
    (snapshot) => snapshot.control === control,
  );
  if (existingSnapshot) {
    if (existingSnapshot.disabled !== null && control.disabled !== true) {
      control.disabled = true;
    }
    if (existingSnapshot.readOnly !== null && control.readOnly !== true) {
      control.readOnly = true;
    }
    if (readOperationAttribute(control, "aria-disabled") !== "true") {
      control.setAttribute?.("aria-disabled", "true");
    }
    if (
      existingSnapshot.disabled === null &&
      readOperationAttribute(control, "tabindex") !== "-1"
    ) {
      control.setAttribute?.("tabindex", "-1");
    }
    if (
      existingSnapshot.contentEditable !== null &&
      readOperationAttribute(control, "contenteditable") !== "false"
    ) {
      control.setAttribute?.("contenteditable", "false");
    }
    return;
  }
  const snapshot = {
    control,
    disabled: typeof control.disabled === "boolean" ? control.disabled : null,
    readOnly: typeof control.readOnly === "boolean" ? control.readOnly : null,
    ariaDisabled: readOperationAttribute(control, "aria-disabled"),
    tabIndex: readOperationAttribute(control, "tabindex"),
    contentEditable: readOperationAttribute(control, "contenteditable"),
  };
  state.operationControlStates.push(snapshot);
  if (snapshot.disabled !== null) control.disabled = true;
  if (snapshot.readOnly !== null) control.readOnly = true;
  control.setAttribute?.("aria-disabled", "true");
  if (snapshot.disabled === null) control.setAttribute?.("tabindex", "-1");
  if (snapshot.contentEditable !== null) {
    control.setAttribute?.("contenteditable", "false");
  }
}

function lockAddedOperationControls(node) {
  if (!node || node.nodeType !== 1) return;
  if (node.matches?.(OPERATION_INTERACTIVE_SELECTOR)) {
    lockOperationControl(node);
  }
  for (const control of node.querySelectorAll?.(OPERATION_INTERACTIVE_SELECTOR) ?? []) {
    lockOperationControl(control);
  }
}

function formatInstallElapsed(elapsedSeconds) {
  const minutes = String(Math.floor(elapsedSeconds / 60)).padStart(2, "0");
  const seconds = String(elapsedSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function updateOperationProgress() {
  const elapsedSeconds = Math.max(
    0,
    Math.floor((Date.now() - state.operationProgressStartedAt) / 1_000),
  );
  const label = state.operationLabel || "Working…";
  const labelElement = element("install-progress-phase");
  labelElement.textContent = label;
  element("install-progress-bar").setAttribute("aria-valuetext", label);
  const elapsedElement = element("install-elapsed");
  elapsedElement.textContent = formatInstallElapsed(elapsedSeconds);
  elapsedElement.dateTime = `PT${elapsedSeconds}S`;
}

function startOperation(button, label, {
  markMainBusy = true,
  progressNote = "Duration varies. Keep this page open until it finishes.",
  showProgress = true,
} = {}) {
  if (state.operationBusy) return false;
  state.operationBusy = true;
  state.operationButton = button ?? null;
  state.operationControlStates = [];
  state.operationLabel = label || "Working…";
  state.operationProgressStartedAt = Date.now();

  if (button) {
    if (!button.dataset.label) {
      button.dataset.label = button.textContent.trim();
    }
    button.setAttribute("aria-busy", "true");
    button.textContent = state.operationLabel;
  }
  for (const control of operationControlCandidates()) {
    lockOperationControl(control);
  }
  if (typeof document !== "undefined") {
    document.body.dataset.operationBusy = "true";
    if (markMainBusy) {
      element("main-content").setAttribute("aria-busy", "true");
    }
  }

  const progress = element("operation-progress");
  const compatibilityProgress = element("install-progress");
  if (showProgress) {
    element("install-progress-duration-note").textContent = progressNote;
    progress.hidden = false;
    compatibilityProgress.hidden = false;
    updateOperationProgress();
    compatibilityProgress.focus?.({ preventScroll: true });
  }

  if (
    typeof MutationObserver !== "undefined" &&
    typeof document !== "undefined" &&
    document.body
  ) {
    state.operationControlObserver = new MutationObserver((records) => {
      if (!state.operationBusy) return;
      for (const record of records) {
        if (record.type === "attributes") {
          lockAddedOperationControls(record.target);
        }
        for (const node of record.addedNodes ?? []) {
          lockAddedOperationControls(node);
        }
      }
    });
    state.operationControlObserver.observe(document.body, {
      attributeFilter: ["disabled", "readonly", "href", "contenteditable"],
      attributes: true,
      childList: true,
      subtree: true,
    });
  }
  if (showProgress) {
    state.operationProgressTimer = window.setInterval(
      updateOperationProgress,
      1_000,
    );
  }
  return true;
}

function stopOperation(button) {
  if (!state.operationBusy) return false;
  if (state.operationProgressTimer !== null) {
    window.clearInterval(state.operationProgressTimer);
  }
  state.operationProgressTimer = null;
  state.operationControlObserver?.disconnect?.();
  state.operationControlObserver = null;
  state.operationBusy = false;

  for (const snapshot of state.operationControlStates) {
    if (snapshot.disabled !== null) snapshot.control.disabled = snapshot.disabled;
    if (snapshot.readOnly !== null) snapshot.control.readOnly = snapshot.readOnly;
    restoreOperationAttribute(
      snapshot.control,
      "aria-disabled",
      snapshot.ariaDisabled,
    );
    restoreOperationAttribute(snapshot.control, "tabindex", snapshot.tabIndex);
    restoreOperationAttribute(
      snapshot.control,
      "contenteditable",
      snapshot.contentEditable,
    );
  }
  state.operationControlStates = [];
  if (typeof document !== "undefined") {
    document.body.dataset.operationBusy = "false";
    element("main-content").setAttribute("aria-busy", "false");
  }

  const progress = element("operation-progress");
  const activeButton = state.operationButton ?? button ?? null;
  const restoreButtonFocus =
    typeof document !== "undefined" &&
    Boolean(document.activeElement) &&
    (document.activeElement === progress ||
      progress.contains?.(document.activeElement));
  progress.hidden = true;
  element("install-progress").hidden = true;
  element("install-progress-phase").textContent = "No operation is running.";
  element("install-progress-bar").setAttribute(
    "aria-valuetext",
    "No operation is running.",
  );
  const elapsedElement = element("install-elapsed");
  elapsedElement.textContent = "00:00";
  elapsedElement.dateTime = "PT0S";

  if (activeButton) {
    activeButton.setAttribute("aria-busy", "false");
    activeButton.textContent = activeButton.dataset.label;
    if (restoreButtonFocus && !activeButton.disabled && !activeButton.hidden) {
      activeButton.focus?.({ preventScroll: true });
    }
  }
  if (state.claudeUnsupported !== undefined) {
    syncClaudeAvailability(state.claudeUnsupported);
    element("choose-continue").disabled = !state.target;
  }
  state.operationButton = null;
  state.operationLabel = "";
  state.operationProgressStartedAt = 0;
  return true;
}

function setBusy(button, busy, busyText) {
  return busy
    ? startOperation(button, busyText)
    : stopOperation(button);
}

function setButtonLabel(button, label) {
  button.textContent = label;
  button.dataset.label = label;
}

function startInstallProgress(button) {
  const panel = element("install-panel");
  if (!startOperation(button, "Installing locally…", {
    progressNote:
      "Docker may be downloading or building. Keep this page open until it finishes.",
  })) {
    return false;
  }
  panel.setAttribute("aria-busy", "true");
  return true;
}

function stopInstallProgress(button) {
  stopOperation(button);
  element("install-settings-button").disabled =
    !state.planId || !state.plan || !element("install-confirm").checked;
  // The operation lock snapshots controls before a successful install renders
  // its removal panel. Restore the private removal confirmation after that
  // snapshot so a ready sidecar can be removed only after a new confirmation.
  if (state.installedTarget === "n8n-supergrok-oauth") {
    element("remove-supergrok-confirm").checked = false;
    element("remove-supergrok-confirm").disabled = false;
    element("remove-supergrok-button").disabled = true;
  }
  // The same snapshot would re-enable the installed model select after a
  // finalization failure or an empty catalog.
  if (state.installedSiwcModelLocked) element("installed-siwc-model").disabled = true;
  element("install-panel").setAttribute("aria-busy", "false");
}

function blockOperationInteraction(event) {
  if (
    !state.operationBusy ||
    (event.type === "keydown" && event.key === "Tab") ||
    (event.type === "keydown" && event.key === "Escape" && event.target?.closest?.(".rm-guide-layer")) ||
    event.target?.closest?.("#operation-progress") ||
    isOperationAllowedControl(event.target)
  ) {
    return;
  }
  event.preventDefault?.();
  event.stopImmediatePropagation?.();
}

function preferredScrollBehavior() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";
}

if (typeof document !== "undefined") {
  for (const eventName of OPERATION_BLOCKED_EVENTS) {
    document.addEventListener(eventName, blockOperationInteraction, true);
  }
}

function showStep(step, { showSetupProgress = !(state.managing && step === 4), installed = false } = {}) {
  // Management views open on the Ready panel. Any other step starts or continues a setup.
  if (step !== 4) {
    state.managing = false;
    element("installed-siwc-plan-badge").hidden = true;
  }
  state.step = step;
  document.body.dataset.currentStep = String(step);
  element("page-title").textContent = state.managing ? "Manage a connection" : "Add a local connection";
  element("setup-progress").hidden = !showSetupProgress;
  element("done-step-caption").hidden = !showSetupProgress;
  // The success mark confirms an install that just finished, never a management or recovery view.
  element("success-mark").hidden = !installed ||
    (state.installedTarget === "n8n-local-model" && !state.localModelReady);

  for (const panel of document.querySelectorAll("[data-step]")) {
    const active = Number(panel.dataset.step) === step;
    panel.hidden = !active;
    if (active) {
      focusSetupHeading(panel.querySelector("h2"));
    }
  }

  for (const marker of document.querySelectorAll("[data-step-marker]")) {
    const markerStep = Number(marker.dataset.stepMarker);
    if (showSetupProgress && markerStep < step) {
      marker.dataset.state = "done";
    } else {
      delete marker.dataset.state;
    }
    if (showSetupProgress && markerStep === step) {
      marker.setAttribute("aria-current", "step");
    } else {
      marker.removeAttribute("aria-current");
    }
  }

  window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });
}

const INCOMPLETE_LINK = "This wizard link is incomplete. Close this tab. For a persistent install, run relmio open. For an NPX run, use npx --yes --ignore-scripts --maxsockets=1 relmio@latest open. For a hosted foreground launcher, return to the active terminal and press Enter to create a fresh private handoff.";

async function api(path, { method = "GET", body } = {}) {
  if (!token) throw new Error(INCOMPLETE_LINK);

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
    throw new Error(
      "The local Relmio wizard is not reachable. For a persistent install, run relmio status, then relmio open. For NPX, use npx --yes --ignore-scripts --maxsockets=1 relmio@latest status, then npx --yes --ignore-scripts --maxsockets=1 relmio@latest open. For a hosted foreground launcher, keep its terminal open and restart that launcher if needed.",
    );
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

const siwc = createSiwcControls({
  root: element("local-siwc"),
  api,
  onChange(account) {
    state.n8nOAuthExists = n8nOAuthReadiness(account).ready;
    invalidatePlan();
    state.catalogLabels.clear();
    element("installed-siwc-model").replaceChildren();
    element("installed-siwc-models").hidden = true;
    element("installed-siwc-plan-badge").hidden = true;
    void forgetChatTester({ announce: false });
    element("n8n-oauth-status").textContent = n8nOAuthReadiness(account).status;
    updateReviewAvailability();
  },
  onLogin(intent) {
    if (state.operationBusy) return;
    state.n8nOAuthIntent = intent;
    element("n8n-oauth-sign-in").click();
  },
  onError: showError,
});

const siwcRefresh = createSiwcRefresh({ root: element("siwc-refresh"), api });

const siwcRecovery = createSiwcRecovery({
  root: element("local-siwc-recovery"), api,
  getTarget({ target, action }) {
    if (target !== "n8n-openai-oauth" || action !== "resume") return {};
    const n8nContainerId = element("n8n-container").value;
    const dockerNetworkId = element("n8n-network").value;
    return n8nContainerId && dockerNetworkId ? { n8nContainerId, dockerNetworkId } : {};
  },
  onReview(result) {
    state.planId = result.planId;
    state.plan = result.plan;
    state.target = result.plan.target;
    renderPlan(result.plan);
    element("install-confirm").checked = false;
    updateLocalReviewApproval();
    showStep(2);
  },
  async onResult() { await siwc.load({ welcome: false }); },
  onError: showError,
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
  "xai-grok-build": "Set it up again. The Grok sign-in stays; clients need the new key.",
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
  assertDashboardKeys(snapshot, ["target", "endpoint", "auth", "canRemove", "models", "expiresAt", "approvalExpired", "runtime",
    ...(snapshot.securityRebuild !== undefined ? ["securityRebuild"] : [])]);
  assertDashboardKeys(snapshot.auth, ["configured", "disclosure"]);
  if (snapshot.target !== "n8n-claude-oauth" || snapshot.endpoint !== "http://relmio-claude:14502/v1" ||
      snapshot.auth.configured !== true || snapshot.auth.disclosure !== "one-time" || snapshot.canRemove !== true ||
      !Array.isArray(snapshot.models) || !snapshot.models.length || snapshot.models.length > 8 ||
      new Set(snapshot.models).size !== snapshot.models.length || snapshot.models.some(model =>
        typeof model !== "string" || model.length > 128 || !/^claude-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(model) || model.includes("fable")) ||
      typeof snapshot.expiresAt !== "string" || !Number.isFinite(Date.parse(snapshot.expiresAt)) ||
      new Date(snapshot.expiresAt).toISOString() !== snapshot.expiresAt ||
      typeof snapshot.approvalExpired !== "boolean" ||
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

// The page adds a ChatGPT connection's own two actions from the snapshot the server verified. Set up
// would only plan a second copy of an installed connection, which the server always refuses.
function installedChatgptActions(snapshot, actions) {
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
    actions: installedChatgptActions(snapshot, service.actions),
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

function dashboardStateLabel(serviceState) {
  return {
    checking: "Checking",
    healthy: "Healthy",
    starting: "Starting",
    stopped: "Stopped",
    staged: "Staged; review resume",
    partial: "Needs recovery",
    unavailable: "Unavailable",
    stale: "Stale",
    absent: "Not configured",
  }[serviceState] ?? "Unavailable";
}

// The dot, badge and word a service shows. The server reports a Claude companion that is
// not running, or whose approval lapsed, as "partial". The page names the real reason and
// never shows such a companion as healthy. "Starting" is a calm state: Docker reports it
// for about a minute after every install, renewal or Docker restart. A ChatGPT connection
// without a usable sign-in and an owned runtime that an earlier release built without later
// security fixes are never shown as healthy either.
function dashboardServiceStatus(service) {
  if (service.update === "running") return { tone: "starting", label: "Updating n8n" };
  const { auth, n8nUpdateAvailable, runtimeUpdateAvailable, runtimeWarning, securityRebuild } = service.snapshot ?? {};
  if (runtimeWarning) return { tone: "partial", label: "Security update needed" };
  if (auth?.account && auth.account.session !== "connected") return { tone: "partial", label: "Sign-in needed" };
  if (securityRebuild && !runtimeUpdateAvailable) return { tone: "partial", label: "Replace with this version" };
  if (service.state === "healthy" && (n8nUpdateAvailable || runtimeUpdateAvailable)) {
    return { tone: "partial", label: securityRebuild ? "Security update needed" : "Update available", update: true };
  }
  const claude = service.kind === "n8n-claude" ? service.snapshot : null;
  if (!claude || (service.state === "healthy" && claude.runtime === "running" && !claude.approvalExpired)) {
    return { tone: service.state, label: dashboardStateLabel(service.state) };
  }
  if (claude.runtime !== "running") {
    return {
      tone: claude.runtime === "starting" && !claude.approvalExpired ? "starting" : "partial",
      label: `${claude.runtime[0].toUpperCase()}${claude.runtime.slice(1)}`,
    };
  }
  return { tone: "partial", label: claude.approvalExpired ? "Approval expired" : dashboardStateLabel("partial") };
}

function dashboardBoundary(service) {
  if (service.kind === "endpoint") return "This computer only";
  if (service.kind === "n8n-stack") return service.snapshot?.publicAccess === "none" ? "This computer only" : "This computer and a public link";
  return "Docker network only";
}

function dashboardServiceDescription(service) {
  if (service.update === "running") return "An n8n update is in progress.";
  if (service.update === "recovery-required") return "The last n8n update was interrupted. Start Docker, then recover the update.";
  if (service.state === "absent") return "Choose a connection to install.";
  if (service.state === "unavailable") {
    return "Ownership could not be verified. No maintenance actions are available.";
  }
  if (service.kind === "n8n-claude" && service.snapshot && !service.snapshot.securityRebuild) {
    if (service.snapshot.runtime !== "running") {
      const runtime = service.snapshot.runtime;
      return claudeKeepsStopping(runtime) ? `${CLAUDE_RUNTIME_TEXT[runtime]} ${CLAUDE_NOT_RUNNING_ADVICE}` : CLAUDE_RUNTIME_TEXT[runtime];
    }
    if (service.snapshot.approvalExpired) return "The approval has expired. Renew it before use.";
  }
  if (service.snapshot?.runtimeWarning) return service.snapshot.runtimeWarning;
  const { auth, runtimeUpdateAvailable, securityRebuild } = service.snapshot ?? {};
  if (auth?.account && auth.account.session !== "connected") {
    return auth.account.session === "reauthorize" ? "Needs a fresh ChatGPT sign-in." : "Signed out of ChatGPT.";
  }
  const missing = securityRebuild
    ? `Misses ${securityRebuild.map(reason => SECURITY_REBUILD_TEXT[reason]).join(" and ")} security fixes.` : null;
  if (missing && !runtimeUpdateAvailable) return `${missing} ${SECURITY_REBUILD_STEPS[service.target]}`;
  if (runtimeUpdateAvailable && service.state === "healthy") return missing ?? "An update is ready.";
  // An interrupted update leaves a connection Relmio cannot verify. Updating it again finishes it.
  if (runtimeUpdateAvailable && service.state === "partial") {
    return "Relmio could not verify this connection. Update it before you use it.";
  }
  const update = service.kind === "n8n-stack" && service.snapshot?.n8nUpdateAvailable
    ? " A newer n8n with security fixes is ready to install." : "";
  if (service.state === "stopped") return `Owned service is present but stopped.${update}`;
  if (service.state === "partial") {
    if (service.snapshot === null) {
      return "Relmio found an incomplete install but could not confirm a safe recovery action.";
    }
    return `Owned resources need a recovery decision before setup can continue.${update}`;
  }
  if (service.kind === "n8n-local-model") {
    if (service.state === "healthy" && service.snapshot?.model.state === "ready") {
      return "Inference check passed. No provider account is involved. That does not prove every workflow.";
    }
    if (service.snapshot?.model.state === "downloading") {
      return "The model download is still running. Settings are not ready.";
    }
    return "The runtime is owned, but model inference is not verified. Review a retry if one is available.";
  }
  if (service.kind === "n8n-assistant") {
    return "Private Assistant tools are present. You still update n8n yourself.";
  }
  return `Owned service passed the latest local inventory check.${update}`;
}

function dashboardStateNode(serviceState, className = "dashboard-state-token", label = dashboardStateLabel(serviceState)) {
  const node = document.createElement("span");
  node.className = `rm-badge ${className} state-${serviceState}`;
  node.textContent = label;
  return node;
}

function dashboardStatusDot(serviceState) {
  const dot = document.createElement("span");
  dot.className = `rm-status__dot dashboard-status-dot state-${serviceState}`;
  dot.setAttribute("aria-hidden", "true");
  return dot;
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
  if (state.dashboardStaleTimer !== null) {
    window.clearTimeout(state.dashboardStaleTimer);
    state.dashboardStaleTimer = null;
  }
}

function scheduleDashboardStaleExpiry(snapshot) {
  clearDashboardStaleTimer();
  if (
    document.body.dataset.localView !== "dashboard" ||
    isDashboardSnapshotStale(snapshot)
  ) {
    return;
  }
  const expiresIn = Math.max(
    0,
    new Date(snapshot.generatedAt).getTime() +
      DASHBOARD_STALE_AFTER_MS -
      Date.now() +
      1,
  );
  state.dashboardStaleTimer = window.setTimeout(() => {
    state.dashboardStaleTimer = null;
    if (
      document.body.dataset.localView !== "dashboard" ||
      state.dashboardSnapshot !== snapshot
    ) {
      return;
    }
    if (isDashboardSnapshotStale(snapshot)) {
      renderDashboardSnapshot(snapshot, { stale: true });
    } else {
      scheduleDashboardStaleExpiry(snapshot);
    }
  }, expiresIn);
}

function captureDashboardFocusIdentity() {
  const active = document.activeElement;
  const service = active?.dataset?.dashboardService;
  if (!service) return null;
  return {
    service,
    action: active.dataset.dashboardAction ?? null,
    actionLocation: active.dataset.dashboardActionLocation ?? null,
    fact: active.dataset.dashboardFact ?? null,
  };
}

function restoreDashboardFocus(identity) {
  if (!identity) return;
  const controls = Array.from(
    document.querySelectorAll("[data-dashboard-service]"),
  );
  const exact = controls.find((control) => {
    if (control.dataset.dashboardService !== identity.service) return false;
    if (identity.fact !== null) {
      return control.dataset.dashboardFact === identity.fact;
    }
    if (identity.action === null) {
      return control.dataset.dashboardControl === "select";
    }
    return control.dataset.dashboardAction === identity.action &&
      control.dataset.dashboardActionLocation === identity.actionLocation;
  });
  const fallback = controls.find((control) =>
    control.dataset.dashboardService === identity.service &&
    control.dataset.dashboardControl === "select");
  const target = exact && !exact.disabled && !exact.hidden ? exact : fallback;
  if (target && !target.disabled && !target.hidden) {
    target.focus({ preventScroll: true });
  }
}

function appendDashboardFact(
  container,
  label,
  value,
  { copyLabel = null, service = null, fact = null } = {},
) {
  const row = document.createElement("div");
  const term = document.createElement("dt");
  const detail = document.createElement("dd");
  term.textContent = label;
  if (copyLabel) {
    detail.className = "dashboard-copyable-fact";
    const displayedValue = document.createElement("code");
    displayedValue.textContent = value;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "rm-icon-button rm-icon-button--outline rm-icon-button--sm dashboard-fact-copy";
    button.dataset.copyLabel = copyLabel;
    button.dataset.dashboardService = service;
    button.dataset.dashboardFact = fact;
    const icon = document.createElement("span");
    icon.className = "rm-icon rm-icon--copy rm-icon--sm";
    icon.setAttribute("aria-hidden", "true");
    button.append(icon);
    button.setAttribute("aria-label", `Copy ${copyLabel}`);
    button.setAttribute("title", `Copy ${copyLabel}`);
    button.addEventListener("click", async () => {
      const error = element("dashboard-error");
      const status = element("dashboard-copy-status");
      error.hidden = true;
      error.textContent = "";
      status.textContent = "";
      try {
        await copyText(displayedValue.textContent, button);
        flashCopied(button);
        status.textContent = `${copyLabel} copied.`;
      } catch {
        error.textContent = `Copy failed. Select the ${copyLabel} manually.`;
        error.hidden = false;
        error.focus();
      }
    });
    detail.append(displayedValue, button);
  } else if (Array.isArray(value)) {
    // Text with a <time> inside, such as an approval date.
    detail.append(...value);
  } else {
    detail.textContent = value;
  }
  row.append(term, detail);
  container.append(row);
}

function dashboardComponentSummary(components) {
  const labels = {
    n8n: "n8n",
    ngrok: "ngrok",
    codeSandbox: "Code Sandbox",
    searxng: "SearXNG",
  };
  return Object.entries(components)
    .filter(([, enabled]) => enabled)
    .map(([name]) => labels[name])
    .join(", ") || "None verified";
}

function dashboardToWizardTarget(target) {
  return target === "local-n8n-assistant" ? "n8n-ai-assistant" : target;
}

function resetDashboardActionReview() {
  invalidatePlan();
  element("installed-siwc-models").hidden = true;
  element("installed-siwc-plan-badge").hidden = true;
  element("install-result-list").hidden = true;
  element("one-time-note").hidden = true;
  element("credential-rotation-note").hidden = true;
  element("client-warning").hidden = true;
  element("codex-production-warning").hidden = true;
  element("chat-tester").hidden = true;
  element("n8n-sidecar-removal").hidden = true;
  element("n8n-supergrok-removal").hidden = true;
  element("n8n-claude-management").hidden = true;
  setClaudeOneTimeKey("");
  element("n8n-assistant-removal").hidden = true;
  element("n8n-local-model-management").hidden = true;
  invalidateLocalModelReview();
  element("n8n-stack-removal").hidden = true;
  element("n8n-stack-resume").hidden = true;
  element("n8n-stack-open").hidden = true;
  element("n8n-stack-addons").hidden = true;
  element("n8n-credential-status").hidden = true;
  element("n8n-stack-removal-disclosure").open = false;
  element("result-credential").textContent = "";
  element("result-sandbox-key").textContent = "";
  element("result-n8n-settings").textContent = "";
  renderInstalledImages(null, false);
}

function renderInstalledSiwcOwner({ target, state: serviceState, snapshot, reviewedStopped = false, listed = null }) {
  const ownerPanel = element("local-siwc-owner");
  const account = snapshot?.auth?.account ?? null;
  const registrationId = account?.registrationId ?? snapshot?.registrationId;
  state.installedTarget = target;
  // The snapshot keeps what a session change does not touch, such as an update that is still due.
  state.installedOwner = registrationId
    ? { target, registrationId, account, serviceState, reviewedStopped, snapshot } : null;
  ownerPanel.hidden = !state.installedOwner;
  const needsInspection = serviceState === "stopped" && Boolean(registrationId) && !reviewedStopped;
  element("local-siwc-inspect-row").hidden = !needsInspection;
  element("local-siwc-inspect").hidden = !needsInspection;
  element("local-siwc-inspect-confirm").checked = false;
  element("local-siwc-owner-confirm").checked = false;
  element("local-siwc-background-confirm").checked = false;
  element("local-siwc-update").hidden = !snapshot?.runtimeUpdateAvailable;
  element("local-siwc-update-confirm").checked = false;
  element("local-siwc-update-start").disabled = true;
  // A paused plan resumes with its own button. Any other known account can sign in again, first
  // when its sign-in or plan permission is gone and as a small extra while the plan works.
  const mode = accountUiState(account);
  const refresh = element("local-siwc-refresh");
  refresh.hidden = account?.ownership !== "owned" || serviceState === "partial" || mode === "plan-paused";
  refresh.className = mode === "plan-active" ? "rm-button rm-button--sm" : "rm-button";
  const mutable = account?.ownership === "owned" && account.session !== "signed-out" &&
    (serviceState === "healthy" || reviewedStopped);
  element("local-siwc-owner-actions").hidden = !mutable;
  // A stopped service with plan use on starts again through the same approved action.
  element("local-siwc-enable").hidden = !mutable || account.session !== "connected" ||
    account.planPermission !== "granted" || (serviceState === "healthy" && account.planEnabled);
  element("local-siwc-background-row").hidden =
    target !== "n8n-openai-oauth" || element("local-siwc-enable").hidden;
  element("local-siwc-disable").hidden = !mutable || !account.planEnabled;
  element("local-siwc-logout").hidden = !mutable;
  for (const id of ["local-siwc-enable", "local-siwc-disable", "local-siwc-logout"]) {
    element(id).disabled = true;
  }
  element("local-siwc-replace").hidden = !(account?.session === "signed-out" &&
    account.planEnabled === false && account.ownership === "owned" && reviewedStopped);
  element("local-siwc-owner-status").textContent = snapshot?.migrationRequired
    ? "Legacy sign-in is not a Relmio SIWC registration. Review a fresh migration; old volumes stay offline."
    : serviceState === "partial"
      ? snapshot?.runtimeUpdateAvailable
        ? "Relmio could not verify this connection. Update it before you use it."
        : "This installation owns the registration, but setup could not be verified. Do not send requests; inspect it manually."
      : account
        ? `${account.label}${account.email ? ` (${account.email})` : ""} · ${account.registrationId.slice(-8)}. ${account.session === "connected"
          ? account.planEnabled ? `Using ChatGPT plan.${snapshot.securityRebuild
            ? " Once paused, it cannot resume until you update it." : ""}`
            : "Plan use paused."
          : account.session === "reauthorize" ? "Needs a fresh ChatGPT sign-in." : "Signed out."}`
      : needsInspection
        ? "This owned service is stopped. Confirm the separate owner inspection before changing its session."
        : "The installed account could not be attested. No provider action is available.";
  const sidecar = target === "n8n-openai-oauth";
  element("local-siwc-images-signout-note").hidden = !sidecar || element("local-siwc-logout").hidden;
  element("local-siwc-images-pause-note").hidden = !sidecar || element("local-siwc-disable").hidden;
  // Replacing the panel also invalidates any usage read still in flight for the old session.
  const runningSidecar = sidecar && serviceState === "healthy";
  state.installedUsage = runningSidecar ? { account, listed } : null;
  element("installed-usage").hidden = !runningSidecar;
  element("installed-usage").open = false;
  clearUsageView("installed");
  if (sidecar && state.dashboardUsage) {
    state.dashboardUsage = null;
    clearUsageView("dashboard");
  }
  // Image generation needs the running sidecar this install owns; its status is read when opened.
  state.installImagesReady = false;
  renderInstalledImages(null, runningSidecar && account?.ownership === "owned");
  element("installed-images").open = false;
}

function clearUsageView(name) {
  element(`${name}-usage-view`).textContent = "";
  element(`${name}-usage-status`).textContent = "";
  const refresh = element(`${name}-usage-refresh`);
  refresh.disabled = false;
  refresh.removeAttribute("aria-busy");
}

// The installed account and its chat tester. A one-time key on the page stays.
function showInstalledService(service) {
  clearChatTesterState();
  renderInstalledSiwcOwner(service);
  element("local-siwc-owner").open = true;
  const testable = isCodexChat(service.target) && service.snapshot.auth?.configured === true;
  element("chat-tester").hidden = !testable;
  if (testable) {
    element("chat-tester-endpoint").value = service.snapshot.endpoint;
    element("chat-tester-status").textContent =
      "Secure your saved Relmio key. The tester reads the installed account's current model list before sending.";
  }
}

function showDashboardSiwcOwner(service) {
  if (!["codex-chatgpt", "codex-chat", "n8n-openai-oauth"].includes(service.target) ||
      !["healthy", "stopped", "partial"].includes(service.state) || !service.snapshot) {
    throw new Error("The installed ChatGPT service must be checked again.");
  }
  resetDashboardActionReview();
  showInstalledService(service);
  element("credential-rotation-note").hidden = service.state === "partial" ||
    !["codex-chatgpt", "codex-chat"].includes(service.target) ||
    service.snapshot.canRotateCredential !== true;
  element("done-title").textContent = `Manage ${service.label}`;
  element("done-detail").textContent = "Changes here affect only this Relmio companion.";
  showStep(4);
}

function showDashboardRotationReview(service) {
  resetDashboardActionReview();
  state.installedTarget = service.target;
  element("credential-rotation-note").hidden = false;
  element("rotate-credential-button").disabled = false;
  element("credential-rotation-note").open = true;
  element("done-title").textContent = `Rotate local capability for ${service.label}`;
  element("done-detail").textContent =
    "A replacement will be shown once, then activated and verified. The existing credential stays active until that sequence succeeds.";
  showStep(4);
  setMessage("Review the one-time local capability rotation before continuing.");
}

function showDashboardProviderRuntimeGuidance(service, action) {
  if (!["xai-grok-build", "n8n-supergrok-oauth"].includes(service.target)) {
    throw new Error("This provider guidance is not available for ChatGPT.");
  }
  resetDashboardActionReview();
  const signingOut = action === "sign-out-grok-build";
  const command = `relmio grok ${signingOut ? "logout" : "login"}${service.target === "n8n-supergrok-oauth" ? " --n8n" : ""}`;
  element("done-title").textContent = `Guidance only: ${signingOut ? "sign out of" : "sign in to"} SuperGrok`;
  element("done-detail").textContent = `Run ${command} in your terminal. Opening this guidance does not change the provider session.`;
  showStep(4, { showSetupProgress: false });
  setMessage("Guidance only: Relmio did not change the SuperGrok provider session.");
}

function showDashboardRemovalReview(service) {
  resetDashboardActionReview();
  const wizardTarget = dashboardToWizardTarget(service.target);
  state.installedTarget = wizardTarget;
  if (service.kind === "n8n-stack") {
    state.localN8nStackState = service.state;
    element("n8n-stack-removal").hidden = false;
    element("n8n-stack-removal-disclosure").open = true;
    element("remove-n8n-stack-confirm").checked = false;
    element("remove-n8n-stack-confirm").disabled = false;
    element("remove-n8n-stack-button").disabled = true;
    element("done-provider-context").textContent = "Local n8n · owned stack";
    element("done-title").textContent = "Review owned n8n stack removal";
  } else if (service.kind === "n8n-oauth-bridge") {
    element("n8n-sidecar-removal").hidden = false;
    element("remove-bridge-confirm").checked = false;
    element("remove-bridge-confirm").disabled = false;
    element("remove-bridge-button").disabled = true;
    element("done-title").textContent = "Review bridge removal";
  } else if (service.kind === "n8n-supergrok") {
    element("n8n-supergrok-removal").hidden = false;
    element("remove-supergrok-confirm").checked = false;
    element("remove-supergrok-confirm").disabled = false;
    element("remove-supergrok-button").disabled = true;
    element("done-title").textContent = "Review SuperGrok for n8n removal";
  } else if (service.kind === "n8n-local-model") {
    element("n8n-local-model-management").hidden = false;
    element("done-title").textContent = "Review owned local model removal";
    void refreshLocalModelStatus().catch(showError);
  } else {
    element("n8n-assistant-removal").hidden = false;
    element("remove-assistant-confirm").checked = false;
    element("remove-assistant-confirm").disabled = false;
    element("remove-assistant-button").disabled = true;
    element("done-title").textContent = "Review Assistant tools removal";
  }
  document.querySelector(".ready-optional:has(> .n8n-sidecar-removal:not([hidden]))")?.setAttribute("open", "");
  element("done-detail").textContent =
    "Nothing has changed. Read the exact ownership boundary and confirm separately only if you want to continue.";
  showStep(4);
  setMessage("No removal has started. Review the separate confirmation first.");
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

function updateScreen(title, status, action = null) {
  const view = state.stackUpdate;
  view.action = action;
  const heading = element("stack-update-title");
  const submit = element("stack-update-submit");
  const confirmation = action === "apply" || action === "delete-backup";
  element("stack-update-confirm").checked = false;
  element("stack-update-approval").hidden = !confirmation;
  element("stack-update-approval-label").textContent = action === "apply"
    ? "I approve backing up and updating this n8n stack."
    : "I understand this permanently deletes the selected copy and its saved encryption key.";
  element("stack-update-review").hidden = action !== "apply";
  element("stack-update-progress").hidden = action !== "progress";
  element("stack-backup").hidden = action !== "delete-backup";
  element("stack-backup-picker").hidden = true;
  element("stack-backup-delete").hidden = action === "delete-backup";
  submit.hidden = !confirmation && action !== "recover";
  submit.disabled = action !== "recover";
  submit.className = `rm-button rm-push rm-button--${action === "delete-backup" ? "danger" : "primary"}`;
  submit.textContent = action === "recover" ? "Recover update" : action === "apply" ? "Update n8n" : "Delete backup";
  element("stack-update-status").textContent = status;
  element("stack-update-help").hidden = true;
  element("stack-update-open").hidden = true;
  if (view.heading !== title) {
    view.heading = title;
    heading.textContent = title;
    heading.focus();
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
  if (result.outcome === "recovery-required") {
    const warning = "Work done in n8n since the update began may be missing afterwards.";
    const message = result.recoveryFailed
      ? "Recovery did not finish. Your original data is kept in Docker. Keep the Docker data volumes and the files in ~/.relmio/local/n8n-backups/."
      : "Start Docker, then recover this update. Keep both copies of your data.";
    updateScreen("Recovery needed", `${message} ${warning}`, "recover");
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
  state.n8nDiscoveryLoaded = false;
  state.n8nContainers = [];
  const updated = result.outcome === "updated";
  const restored = result.outcome === "restored";
  const untouched = restored && ["checking", "downloading"].includes(result.phase);
  const title = updated ? "n8n updated" : untouched ? "n8n was not updated" : restored ? "Previous version restored"
    : result.code ? "n8n was not updated" : result.backups?.length ? "Saved copies" : "n8n update status";
  const stackMessage = {
    removed: "The local stack is no longer installed.",
    stopped: "n8n is stopped.",
    running: "n8n is running, but it does not match the saved update.",
    unverified: "Relmio could not verify the current stack.",
  }[result.stackState];
  const message = updated ? `n8n ${result.toVersion} is ready. Check your workflows before relying on them.`
    : untouched ? `Nothing was changed. n8n ${result.fromVersion} is still running.`
    : restored ? `The update did not finish. n8n ${result.fromVersion} is running on your previous data.`
    : [result.error, stackMessage].filter(Boolean).join(" ") || "There is no pending update.";
  updateScreen(title, result.code === "LOCAL_N8N_LIFECYCLE_LOCK_RELEASE" ? `${message} ${result.error}` : message);
  if (result.code) globalThis.relmioGuide?.error?.({ code: result.code });
  // An update keeps n8n's local address, so the inventory read before it still names it.
  const stack = state.dashboardSnapshot?.services.find(service => service.kind === "n8n-stack");
  const open = (updated || restored) && stack ? createDashboardOpenN8nLink(stack) : null;
  if (open) {
    element("stack-update-open").replaceChildren(open);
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
      element("stack-update-version").textContent = `${result.fromVersion} to ${result.toVersion}`;
      element("stack-update-space").textContent = `${stackBytes(result.bytes)} of data · ${stackBytes(result.freeBytes)} free`;
      element("stack-update-public").hidden = result.publicAccess !== "ngrok";
      updateScreen("Update n8n", "n8n will be offline for a few minutes. Running workflows will be interrupted. Schedules continue afterwards.", "apply");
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
    updateScreen("Check the n8n update", error.message);
    globalThis.relmioGuide?.error?.(error);
  }
}

async function showStackUpdate(action) {
  clearDashboardStaleTimer();
  const view = {};
  state.stackUpdate = view;
  window.history.replaceState(window.history.state, "", "#dashboard-n8n-update");
  element("local-dashboard").hidden = true;
  element("stack-update").hidden = false;
  updateScreen("Checking n8n", "Reading the local stack and its backups.", "progress");
  if (action === "upgrade") return requestStackUpdate(view, "plan", {});
  return requestStackUpdate(view, "status");
}

element("stack-backup-select").addEventListener("change", selectStackBackup);
element("stack-backup-delete").addEventListener("click", () => {
  const view = state.stackUpdate;
  const item = view.backups.find(backup => backup.operationId === view.operationId);
  const warning = item.failed ? " This copy may contain newer work." : "";
  updateScreen("Delete backup?", `This removes the selected Docker volume, saved key and settings. You cannot undo it.${warning}`, "delete-backup");
});
element("stack-update-confirm").addEventListener("change", () => {
  element("stack-update-submit").disabled = !element("stack-update-confirm").checked;
});
element("stack-update-submit").addEventListener("click", async () => {
  const view = state.stackUpdate;
  const action = view?.action;
  if (!["apply", "delete-backup", "recover"].includes(action) ||
      (action !== "recover" && !element("stack-update-confirm").checked)) return;
  const body = { confirmed: true };
  if (action === "apply") body.reviewId = view.reviewId;
  if (action === "delete-backup") body.operationId = view.operationId;
  globalThis.relmioGuide?.clearError?.();
  updateScreen(action === "delete-backup" ? "Deleting backup" : action === "recover" ? "Recovering n8n" : "Updating n8n",
    "Checking the local stack. Leave Relmio and Docker running.", "progress");
  await requestStackUpdate(view, action, body);
});
element("stack-update-back").addEventListener("click", async () => {
  window.clearTimeout(state.stackUpdate?.timer);
  state.stackUpdate = null;
  globalThis.relmioGuide?.clearError?.();
  element("stack-update").hidden = true;
  element("local-dashboard").hidden = false;
  window.history.replaceState(window.history.state, "", "#dashboard-connections");
  state.dashboardSelectedTarget = "local-n8n-stack";
  syncDashboardNavigation("#dashboard-connections");
  await enterDashboardView().catch(renderDashboardFailure);
});

async function runDashboardAction(service, action) {
  if (state.dashboardBusy || !service.actions.includes(action)) return;
  if (
    !state.dashboardSnapshot ||
    isDashboardSnapshotStale(state.dashboardSnapshot)
  ) {
    if (state.dashboardSnapshot) {
      renderDashboardSnapshot(state.dashboardSnapshot, { stale: true });
    }
    const error = element("dashboard-error");
    error.textContent =
      "This inventory snapshot expired. Refresh status before using any action.";
    error.hidden = false;
    error.focus();
    return;
  }
  if (["upgrade", "upgrade-status", "recover-upgrade"].includes(action)) return showStackUpdate(action);
  const wizardTarget = dashboardToWizardTarget(service.target);
  if (action === "setup") {
    await enterSetupView(wizardTarget);
    if (service.state === "staged") {
      element("local-siwc-recovery").querySelector("details").open = true;
      await siwcRecovery.load({ target: service.target, registrationId: service.staging.registrationId });
    }
    return;
  }
  if (action === "refresh-chatgpt") {
    const { target, state: serviceState, snapshot } = service;
    if (!await openChatgptRefresh({ target, serviceState, account: snapshot.auth.account })) return;
    state.dashboardSelectedTarget = target;
    await enterDashboardView({ preserveFocus: true, preserveScroll: true }).catch(renderDashboardFailure);
    element("dashboard-service-detail-copy").textContent = CHATGPT_REFRESHED;
    element("dashboard-copy-status").textContent = CHATGPT_REFRESHED;
    return;
  }
  if (["update-chatgpt", "sign-out-chatgpt", "disable-chatgpt-plan", "inspect-stopped-chatgpt"].includes(action)) {
    await enterSetupView(wizardTarget, { checkDocker: false });
    showDashboardSiwcOwner(service);
    return;
  }
  if (["sign-in-grok-build", "sign-out-grok-build"].includes(action)) {
    await enterSetupView(wizardTarget, { checkDocker: false });
    showDashboardProviderRuntimeGuidance(service, action);
    return;
  }
  await enterSetupView(wizardTarget, { checkDocker: false });
  if (service.kind === "n8n-claude") {
    resetDashboardActionReview();
    state.installedTarget = service.target;
    renderClaudeManagement(service.snapshot);
    // "Review removal" shows only what removal needs, so the review fits one screen.
    const removing = action === "remove";
    if (removing) showClaudeView("removal");
    element("done-provider-context").textContent = "Claude · Experimental · private n8n companion";
    element("done-title").textContent = removing ? "Review Claude for n8n removal" : "Manage Claude for n8n";
    element("done-detail").textContent = removing
      ? "Nothing has changed. Choose whether to keep your Claude sign-in, then confirm separately."
      : service.snapshot.securityRebuild ? "Replace this companion to get the Claude Code security fix."
        : "Sign in in your terminal, check sign-in here, or review a separate approval change.";
    showStep(4);
    return;
  }
  if (action === "resume") {
    showStoppedManagedLocalN8nStack();
  } else if (action === "rotate-local-capability") {
    showDashboardRotationReview(service);
  } else if (action === "retry-model") {
    element("n8n-local-model-management").hidden = false;
    showStep(4);
    await refreshLocalModelStatus();
    await reviewLocalModelAction("retry");
  } else if (action === "remove" || action === "remove-owned-supergrok") {
    showDashboardRemovalReview(service);
  }
}

function renderDashboardAction(service, action, { compact = false, disabled = false } = {}) {
  if (!DASHBOARD_ACTION_SET.has(action) || !service.actions.includes(action)) return null;
  const labels = {
    setup: "Set up",
    resume: "Resume",
    upgrade: "Update n8n",
    "upgrade-status": service.update === "running" ? "View progress" : "Update and backups",
    "recover-upgrade": "Recover update",
    remove: compact ? "Remove" : "Review removal",
    "remove-owned-supergrok": compact ? "Remove" : "Review removal",
    "sign-out-chatgpt": "Manage ChatGPT sign-out",
    "disable-chatgpt-plan": "Pause ChatGPT plan",
    "inspect-stopped-chatgpt": "Inspect stopped owner",
    "refresh-chatgpt": "Refresh ChatGPT sign-in",
    "update-chatgpt": "Update this connection",
    "sign-in-grok-build": "Grok Build sign-in guidance",
    "sign-out-grok-build": "Grok Build sign-out guidance",
    "rotate-local-capability": compact ? "Rotate" : "Rotate local capability",
    "retry-model": "Review model retry",
    "manage-claude": "Manage Claude",
  };
  const button = document.createElement("button");
  button.type = "button";
  // Add connection is the view's one primary button. Setup, resume and sign-in
  // keep the standard 40 px size in the default style; the rest stay compact.
  button.className = ["setup", "resume", "sign-in-grok-build", "refresh-chatgpt"].includes(action)
    ? "rm-button"
    : "rm-button rm-button--sm";
  button.dataset.dashboardService = service.target;
  button.dataset.dashboardAction = action;
  button.dataset.dashboardActionLocation = compact ? "row" : "detail";
  button.textContent = labels[action];
  if (compact) {
    const accessibleLabels = {
      setup: `Set up ${service.label}`,
      resume: `Resume ${service.label}`,
      upgrade: "Update n8n",
      "upgrade-status": labels[action],
      "recover-upgrade": "Recover update",
      remove: `Remove ${service.label}`,
      "remove-owned-supergrok": `Remove ${service.label}`,
      "sign-out-chatgpt": `Manage ChatGPT sign-out for ${service.label}`,
      "disable-chatgpt-plan": `Pause ChatGPT plan for ${service.label}`,
      "inspect-stopped-chatgpt": `Inspect stopped ChatGPT owner for ${service.label}`,
      "refresh-chatgpt": `Refresh ChatGPT sign-in for ${service.label}`,
      "update-chatgpt": `Update this connection: ${service.label}`,
      "sign-in-grok-build": `Grok Build sign-in guidance for ${service.label}`,
      "sign-out-grok-build": `Grok Build sign-out guidance for ${service.label}`,
      "rotate-local-capability": `Rotate local capability for ${service.label}`,
      "retry-model": `Review model retry for ${service.label}`,
      "manage-claude": "Manage Claude for n8n",
    };
    button.setAttribute("aria-label", accessibleLabels[action]);
  }
  const actionDisabled = disabled || state.dashboardBusy;
  button.disabled = actionDisabled;
  if (actionDisabled) {
    button.title = state.dashboardBusy
      ? "Wait for the local inventory check to finish."
      : "Refresh the local inventory before using this action.";
  } else {
    button.addEventListener("click", () => {
      runDashboardAction(service, action).catch(() => {
        const error = element("dashboard-error");
        error.textContent = "Relmio could not open that reviewed action. Refresh status and try again.";
        error.hidden = false;
        error.focus();
      });
    });
  }
  return button;
}

function dashboardProviderForTarget(target, snapshot = state.dashboardSnapshot) {
  return snapshot?.providers?.find((provider) => provider.target === target) ?? null;
}

function dashboardProviderState(provider) {
  return provider ? "absent" : "absent";
}

function dashboardProviderReadiness(provider) {
  return provider ? "Provider-managed · not inspected" : "Not applicable";
}

function dashboardProviderAuthentication(provider) {
  return provider ? "Provider sign-in" : "Not applicable";
}

function renderDashboardRelayPath(service, provider = dashboardProviderForTarget(service.target)) {
  const relay = element("dashboard-relay");
  relay.replaceChildren();
  const status = dashboardServiceStatus(service);
  const nodes = [
    {
      label: service.kind === "n8n-local-model" ? "n8n setup" : "Local app",
      state: service.kind === "n8n-local-model" ? "stopped" : status.tone,
      detail: service.kind === "n8n-local-model"
        ? "Configure and test in n8n separately"
        : status.tone === "healthy" ? "Local capability configured" : status.label,
    },
    {
      label: "Relmio runtime",
      state: status.tone,
      // "Runtime reachable" is claimed only for a service the inventory found healthy.
      detail: status.tone === "healthy" ? "Runtime reachable" : status.label,
    },
    {
      label: service.kind === "n8n-local-model" ? "Model inference" : "Provider / integration",
      state: service.kind === "n8n-local-model"
        ? service.snapshot?.model.state === "ready" ? "healthy" : "stopped"
        : dashboardProviderState(provider),
      detail: service.kind === "n8n-local-model"
        ? service.snapshot?.model.state === "ready" ? "Verified private inference" : "Not verified"
        : dashboardProviderReadiness(provider),
    },
  ];
  // Services without a provider sign-in end at the runtime.
  if (!provider && service.kind !== "n8n-local-model") nodes.pop();
  relay.append(
    ...nodes.map((node) => {
      const item = document.createElement("li");
      const title = document.createElement("span");
      const detail = document.createElement("small");
      title.textContent = node.label;
      detail.textContent = node.detail;
      item.append(dashboardStatusDot(node.state), title, detail);
      return item;
    }),
  );
}

function renderDashboardProvider(provider) {
  const item = document.createElement("li");
  const providerState = dashboardProviderState(provider);
  const service = DASHBOARD_SERVICE_DEFINITIONS.find(
    ({ target }) => target === provider.target,
  );
  item.append(dashboardStatusDot(providerState));
  const copy = document.createElement("span");
  const title = document.createElement("strong");
  const detail = document.createElement("small");
  title.textContent = service?.label ?? provider.label;
  detail.textContent = `Provider: ${provider.label} · ${dashboardProviderReadiness(provider)}`;
  copy.append(title, detail);
  const badge = dashboardStateNode(providerState);
  badge.textContent = "Not inspected";
  item.append(copy, badge);
  return item;
}

function renderDashboardTruth(id, label, serviceState) {
  const truth = element(id);
  truth.textContent = label;
  truth.dataset.state = serviceState;
}

function renderDashboardServiceDetail(
  service,
  { stale = false, provider = dashboardProviderForTarget(service.target) } = {},
) {
  renderFooterForTarget(service.target);
  element("dashboard-service-detail-title").textContent = service.label;
  element("dashboard-service-detail-copy").textContent = dashboardServiceDescription(service);
  const facts = element("dashboard-service-facts");
  facts.replaceChildren();
  appendDashboardFact(facts, "Boundary", dashboardBoundary(service));
  appendDashboardFact(facts, "Ownership", service.managed ? "Relmio managed" : "Not attested");
  if (provider) {
    appendDashboardFact(facts, "Authentication", dashboardProviderAuthentication(provider));
  }
  if (service.snapshot?.endpoint) {
    appendDashboardFact(facts, "Endpoint", service.snapshot.endpoint, {
      copyLabel: `${service.label} endpoint`,
      service: service.target,
      fact: "endpoint",
    });
  }
  if (service.kind === "n8n-local-model" && service.snapshot) {
    appendDashboardFact(facts, "Model", service.snapshot.model.id);
    appendDashboardFact(facts, "Inference", service.snapshot.model.state === "ready" ? "Verified by generation" : service.snapshot.model.state);
    appendDashboardFact(facts, "Authentication", "None; placeholder ignored");
  }
  if (service.state === "staged") {
    appendDashboardFact(facts, "Installation", service.staging.installId.slice(0, 12));
    appendDashboardFact(facts, "Checkpoint", service.staging.stage);
  }
  if (service.kind === "n8n-stack" && service.snapshot) {
    appendDashboardFact(facts, "Local n8n", service.snapshot.endpoints.n8nLocal, {
      copyLabel: "local n8n URL",
      service: service.target,
      fact: "n8n-local",
    });
    if (service.snapshot.endpoints.ngrokPublic !== null) {
      appendDashboardFact(facts, "Public route", service.snapshot.endpoints.ngrokPublic, {
        copyLabel: "public n8n URL",
        service: service.target,
        fact: "n8n-public",
      });
    }
    appendDashboardFact(facts, "Components", dashboardComponentSummary(service.snapshot.components));
    appendDashboardFact(facts, "Assistant mode", assistantModeLabel(service.snapshot.assistantMode));
  }
  if (service.kind === "n8n-assistant" && service.snapshot) {
    appendDashboardFact(facts, "Components", dashboardComponentSummary(service.snapshot.components));
    appendDashboardFact(facts, "Sandbox credential", "Configured; shown only at creation");
  }
  if (service.kind === "endpoint" && service.snapshot) {
    appendDashboardFact(facts, "Credential", "Configured; rotate only");
  }
  if (service.kind === "n8n-oauth-bridge" && service.snapshot) {
    appendDashboardFact(facts, "Credential", "Server managed; never revealed here");
    if (service.snapshot.removalBlockedReason === "legacy-archive") {
      appendDashboardFact(facts, "Removal", BRIDGE_REMOVAL_BLOCKED);
    }
  }
  if (service.kind === "n8n-supergrok" && service.snapshot) {
    appendDashboardFact(facts, "Client bearer", "Configured; shown only at creation");
  }
  if (service.kind === "n8n-claude" && service.snapshot) {
    const { runtime, approvalExpired, expiresAt } = service.snapshot;
    appendDashboardFact(facts, "Runtime", `${runtime[0].toUpperCase()}${runtime.slice(1)}`);
    appendDashboardFact(facts, "Approval", approvalExpired
      ? ["Expired ", localTime(expiresAt), service.snapshot.securityRebuild ? "." : ". Renew before use."]
      : ["Expires ", localTime(expiresAt)]);
  }
  renderDashboardRelayPath(service, provider);
  const actions = element("dashboard-service-actions");
  actions.replaceChildren(
    ...service.actions
      .map((action) => renderDashboardAction(service, action, { disabled: stale }))
      .filter(Boolean),
  );
  if (actions.childElementCount === 0) {
    const note = document.createElement("p");
    note.textContent = stale
      ? "Actions are paused until a fresh inventory is available."
      : "No safe maintenance action is available for this state.";
    actions.append(note);
  }
}

function createDashboardOpenN8nLink(service) {
  if (service.kind !== "n8n-stack" || service.state !== "healthy" ||
      !isSafeLocalN8nUrl(service.snapshot?.localUrl)) return null;
  const open = document.createElement("a");
  open.className = "rm-link rm-link--standalone dashboard-open-n8n";
  open.href = service.snapshot.localUrl;
  open.target = "_blank";
  open.rel = "noopener noreferrer";
  const icon = document.createElement("span");
  icon.className = "rm-icon rm-icon--external rm-icon--xs";
  icon.setAttribute("aria-hidden", "true");
  const hint = document.createElement("span");
  hint.className = "rm-visually-hidden";
  hint.textContent = " (opens in a new tab)";
  open.append("Open n8n", icon, hint);
  return open;
}

function renderDashboardServiceRow(service, { selected, stale }) {
  const status = dashboardServiceStatus(service);
  const item = document.createElement("li");
  // Connections that are not installed take one line, so the whole list fits one screen.
  item.className = `dashboard-service-row${service.managed ? "" : " dashboard-service-row--compact"} rm-fade-in`;
  const select = document.createElement("button");
  select.type = "button";
  select.className = "dashboard-service-select";
  select.dataset.dashboardService = service.target;
  select.dataset.dashboardControl = "select";
  select.setAttribute("aria-pressed", String(selected));
  select.setAttribute("aria-controls", "dashboard-service-detail");
  select.append(dashboardStatusDot(status.tone));
  const copy = document.createElement("span");
  copy.className = "dashboard-service-copy";
  // An installed row names the service, its state and boundary. A Claude row shows its
  // approval instead. The selected connection card holds the longer description.
  const title = document.createElement("strong");
  title.textContent = service.label;
  const detail = document.createElement("small");
  if (service.kind === "n8n-claude" && service.snapshot) {
    const { approvalExpired, expiresAt } = service.snapshot;
    detail.append(
      ...(status.label === "Approval expired" ? [] : [`${status.label} · `]),
      ...(approvalExpired
        ? ["Approval expired ", localTime(expiresAt), service.snapshot.securityRebuild ? "." : ". Renew before use."]
        : ["Expires ", localTime(expiresAt)]),
    );
  } else {
    detail.textContent = service.managed
      ? `${status.label} · ${dashboardBoundary(service)}`
      : status.label;
  }
  copy.append(title, detail);
  select.append(copy);
  select.addEventListener("click", () => {
    state.dashboardSelectedTarget = service.target;
    for (const candidate of document.querySelectorAll(".dashboard-service-select")) {
      candidate.setAttribute("aria-pressed", String(candidate === select));
    }
    renderDashboardServiceDetail(service, { stale });
  });
  item.append(select);
  const rowActions = document.createElement("div");
  rowActions.className = "dashboard-service-row-actions";
  // A connection that is not installed has its Set up action in the selected connection
  // card, so its row stays one line and the whole list fits one screen.
  const primaryAction = service.managed ? service.actions.find((action) => action !== "remove") : undefined;
  const actionButton = primaryAction
    ? renderDashboardAction(service, primaryAction, { compact: true, disabled: stale })
    : null;
  if (actionButton) rowActions.append(actionButton);
  if (rowActions.childElementCount > 0) item.append(rowActions);
  const open = createDashboardOpenN8nLink(service);
  if (open) item.append(open);
  return item;
}

function renderDashboardCompactService(service) {
  const status = dashboardServiceStatus(service);
  const item = document.createElement("li");
  item.append(dashboardStatusDot(status.tone));
  const copy = document.createElement("span");
  const title = document.createElement("strong");
  const detail = document.createElement("small");
  title.textContent = service.label;
  detail.textContent = dashboardBoundary(service);
  copy.append(title, detail);
  if (service.snapshot?.n8nUpdateAvailable) {
    const update = document.createElement("small");
    update.textContent = "A newer n8n with security fixes is ready to install.";
    copy.append(update);
  }
  const open = createDashboardOpenN8nLink(service);
  if (open) copy.append(open);
  for (const action of service.actions ?? []) {
    if (!["upgrade", "upgrade-status", "recover-upgrade"].includes(action)) continue;
    const button = renderDashboardAction(service, action, { compact: true, disabled: state.dashboardSnapshotStale });
    if (button) copy.append(button);
  }
  item.append(copy, dashboardStateNode(status.tone, "dashboard-state-token", status.label));
  return item;
}

function renderDashboardSectionStatus(label, detail, serviceState) {
  const item = document.createElement("li");
  item.append(dashboardStatusDot(serviceState));
  const copy = document.createElement("span");
  const title = document.createElement("strong");
  const supporting = document.createElement("small");
  title.textContent = label;
  supporting.textContent = detail;
  copy.append(title, supporting);
  item.append(copy, dashboardStateNode(serviceState));
  return item;
}

function renderDashboardChecking() {
  clearDashboardStaleTimer();
  state.dashboardFocusIdentity = captureDashboardFocusIdentity();
  state.dashboardBusy = true;
  state.dashboardSnapshotStale = true;
  document.body.dataset.dashboardBusy = "true";
  // The refresh button keeps focus while the check runs; its handler ignores a second press.
  element("dashboard-refresh").setAttribute("aria-busy", "true");
  element("dashboard-services").setAttribute("aria-busy", "true");
  for (const control of document.querySelectorAll(
    "[data-dashboard-action], .dashboard-service-select",
  )) {
    control.disabled = true;
  }
  element("dashboard-environment").className = "dashboard-environment state-checking";
  const statusDot = element("dashboard-environment").querySelector(
    ".dashboard-status-dot",
  );
  if (statusDot) statusDot.className = "rm-status__dot dashboard-status-dot state-checking";
  element("dashboard-environment-title").textContent = "Checking Docker";
  element("dashboard-environment-detail").textContent =
    "Reading a non-secret inventory from this computer.";
  element("dashboard-environment-state").className =
    "rm-badge dashboard-state-token state-checking";
  element("dashboard-environment-state").textContent = "Checking";
  renderDashboardTruth("dashboard-runtime-health", "Checking", "checking");
  element("dashboard-runtime-detail").textContent = "Runtime health";
  element("dashboard-installed").textContent = "Checking";
  element("dashboard-installed-names").textContent = "Connections";
  renderDashboardTruth("dashboard-inventory-freshness", "Checking", "checking");
  element("dashboard-last-checked").textContent = "Checking now";
  // A new check replaces the last failure.
  element("dashboard-error").hidden = true;
  element("dashboard-error").textContent = "";
}

function renderDashboardSnapshot(snapshot, { stale = isDashboardSnapshotStale(snapshot) } = {}) {
  const focusIdentity =
    state.dashboardFocusIdentity ?? captureDashboardFocusIdentity();
  state.dashboardFocusIdentity = null;
  state.dashboardSnapshot = snapshot;
  state.dashboardSnapshotStale = stale;
  state.dashboardBusy = false;
  document.body.dataset.dashboardBusy = "false";
  document.body.dataset.dashboardStale = String(stale);
  element("dashboard-refresh").setAttribute("aria-busy", "false");
  element("dashboard-services").setAttribute("aria-busy", "false");
  const statuses = snapshot.services.map(service => ({ service, ...dashboardServiceStatus(service) }));
  const healthy = statuses.filter(({ tone }) => tone === "healthy").length;
  const needsAttention = statuses.filter(({ tone }) => ["stopped", "partial", "unavailable"].includes(tone));
  const attention = needsAttention.length;
  const absent = statuses.filter(({ tone }) => tone === "absent").length;
  const installed = snapshot.services.filter(({ managed }) => managed);
  const runtimeState = snapshot.previewMode === true || !snapshot.docker.available
      ? "unavailable"
      : attention > 0
        ? "partial"
        : statuses.some(({ tone }) => tone === "starting") ? "starting" : "healthy";
  // A stack that only waits for an update is still running, so nothing needs recovery.
  renderDashboardTruth(
    "dashboard-runtime-health",
    runtimeState === "healthy" ? "Healthy"
      : runtimeState === "partial" && needsAttention.every(({ update }) => update) ? "Update available" : dashboardStateLabel(runtimeState),
    runtimeState,
  );
  element("dashboard-runtime-detail").replaceChildren(
    "Runtime health",
    ...(runtimeState === "partial" ? needsAttention.map(({ service, label }) => {
      const row = document.createElement("div");
      const link = document.createElement("a");
      link.className = "rm-link rm-link--standalone";
      link.href = "#dashboard-connections";
      link.textContent = `${service.label}: ${label}`;
      link.addEventListener("click", event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        state.dashboardSelectedTarget = service.target;
        window.location.hash = link.hash;
        syncDashboardNavigation(link.hash);
        if (!state.dashboardBusy) {
          renderDashboardSnapshot(snapshot, { stale: state.dashboardSnapshotStale || isDashboardSnapshotStale(snapshot) });
        }
        element("dashboard-connections-title").focus({ preventScroll: true });
      });
      row.append(link);
      return row;
    }) : []),
  );
  // The Overview names what is installed and links to its list.
  element("dashboard-installed").textContent = installed.length === 0
    ? "No connections installed"
    : `${installed.length} ${installed.length === 1 ? "connection" : "connections"} installed`;
  element("dashboard-installed-names").textContent = installed.length === 0
    ? "Connections"
    : installed.map(({ label }) => label).join(", ");
  renderDashboardTruth(
    "dashboard-inventory-freshness",
    stale ? "Refresh needed" : "Current",
    stale ? "stale" : "healthy",
  );
  element("dashboard-last-checked").replaceChildren(
    stale ? "Last verified " : "Checked ",
    localTime(snapshot.generatedAt),
  );

  const environmentState = stale ? "stale"
    : snapshot.previewMode === true || !snapshot.docker.available ? "unavailable" : "healthy";
  const environment = element("dashboard-environment");
  environment.className = `dashboard-environment state-${environmentState}`;
  environment.replaceChildren(
    dashboardStatusDot(environmentState),
    (() => {
      const copy = document.createElement("div");
      const title = document.createElement("strong");
      const detail = document.createElement("p");
      title.id = "dashboard-environment-title";
      detail.id = "dashboard-environment-detail";
      title.textContent = snapshot.previewMode === true
          ? "Sanitized preview"
        : snapshot.docker.available
          ? stale ? "Docker was available at last verification" : "Docker is available"
          : stale ? "Docker was unavailable at last verification" : "Docker is unavailable";
      detail.textContent = stale
        ? "Showing the last verified snapshot. Maintenance actions are paused."
        : snapshot.previewMode === true
          ? "Live Docker discovery and maintenance are disabled in this preview."
        : snapshot.docker.available
          ? `Engine ${snapshot.docker.version}; Compose ${snapshot.docker.composeVersion}`
          : "Start Docker, then refresh. No setup or maintenance action has run.";
      copy.append(title, detail);
      return copy;
    })(),
    (() => {
      const status = dashboardStateNode(environmentState);
      status.id = "dashboard-environment-state";
      return status;
    })(),
  );

  const allAbsent = absent === snapshot.services.length;
  element("dashboard-empty").hidden = !allAbsent;
  element("dashboard-services").hidden = false;
  element("dashboard-service-detail").hidden = false;
  const selected = snapshot.services.find(
    ({ target }) => target === state.dashboardSelectedTarget,
  ) ?? snapshot.services.find(({ state: serviceState }) => serviceState !== "absent")
    ?? snapshot.services[0];
  state.dashboardSelectedTarget = selected.target;
  // Installed connections lead the list; the rest follow as compact rows.
  element("dashboard-services").replaceChildren(
    ...[...snapshot.services]
      .sort((first, second) => Number(second.managed) - Number(first.managed))
      .map((service) =>
        renderDashboardServiceRow(service, {
          selected: service.target === selected.target,
          stale,
        })),
  );
  renderDashboardServiceDetail(selected, {
    stale,
    provider: dashboardProviderForTarget(selected.target, snapshot),
  });

  const n8nServices = snapshot.services.filter(
    ({ kind, state: serviceState, update }) => kind !== "endpoint" && (serviceState !== "absent" || update),
  );
  element("dashboard-n8n-services").replaceChildren(
    ...(n8nServices.length > 0
      ? n8nServices.map(renderDashboardCompactService)
      : [renderDashboardSectionStatus(
          "No n8n services configured",
          "Start one from Connections.",
          "absent",
        )]),
  );
  const credentialList = element("dashboard-credential-list");
  credentialList.replaceChildren(
    ...snapshot.providers.map(renderDashboardProvider),
  );
  credentialList.hidden = snapshot.providers.length === 0;

  const activity = document.createElement("li");
  activity.append(dashboardStatusDot(stale ? "stale" : environmentState));
  const activityCopy = document.createElement("span");
  activityCopy.textContent = stale
    ? "Last verified inventory retained; actions paused"
    : `Inventory verified: ${healthy} healthy, ${attention} runtime checks need attention, ${absent} not configured`;
  const time = localTime(snapshot.generatedAt);
  activity.append(activityCopy, time);
  element("dashboard-activity-list").replaceChildren(activity);
  if (stale) clearDashboardStaleTimer();
  else scheduleDashboardStaleExpiry(snapshot);
  restoreDashboardFocus(focusIdentity);
}

function renderDashboardFailure() {
  state.dashboardBusy = false;
  state.dashboardSnapshotStale = true;
  document.body.dataset.dashboardBusy = "false";
  document.body.dataset.dashboardStale = "false";
  element("dashboard-refresh").setAttribute("aria-busy", "false");
  const error = element("dashboard-error");
  error.textContent = !token ? INCOMPLETE_LINK : state.dashboardSnapshot
    ? "Relmio could not refresh the local inventory. The last verified snapshot is marked stale and all maintenance actions are paused."
    : "Relmio could not safely read the local inventory. No dashboard actions are available.";
  error.hidden = false;
  if (state.dashboardSnapshot) {
    renderDashboardSnapshot(state.dashboardSnapshot, { stale: true });
    // A blocking error takes focus, after the stale rerender put focus back on its row.
    error.focus();
    return;
  }
  const unavailableServices = DASHBOARD_SERVICE_DEFINITIONS.map(
    ({ target, label, kind }) => ({
      target,
      label,
      kind,
      managed: false,
      state: "unavailable",
      snapshot: null,
      actions: [],
    }),
  );
  element("dashboard-services").setAttribute("aria-busy", "false");
  element("dashboard-services").hidden = false;
  element("dashboard-services").replaceChildren(
    ...unavailableServices.map((service) =>
      renderDashboardServiceRow(service, { selected: false, stale: true })),
  );
  element("dashboard-empty").hidden = true;
  element("dashboard-service-detail").hidden = false;
  element("dashboard-service-detail-title").textContent = "Inventory unavailable";
  element("dashboard-service-detail-copy").textContent =
    "Relmio will not infer ownership or expose maintenance controls from an unreadable response.";
  element("dashboard-service-facts").replaceChildren();
  renderDashboardRelayPath(unavailableServices[0], null);
  element("dashboard-service-actions").replaceChildren();
  renderDashboardTruth("dashboard-runtime-health", "Unavailable", "unavailable");
  element("dashboard-runtime-detail").textContent = "Runtime health";
  element("dashboard-installed").textContent = "Unavailable";
  element("dashboard-installed-names").textContent = "Connections";
  renderDashboardTruth("dashboard-inventory-freshness", "Unavailable", "unavailable");
  element("dashboard-last-checked").textContent = "Unavailable";
  const environment = element("dashboard-environment");
  environment.className = "dashboard-environment state-unavailable";
  const statusDot = environment.querySelector(".dashboard-status-dot");
  if (statusDot) statusDot.className = "rm-status__dot dashboard-status-dot state-unavailable";
  element("dashboard-environment-title").textContent = "Local inventory unavailable";
  element("dashboard-environment-detail").textContent = "Refresh when the local wizard and Docker are ready.";
  element("dashboard-environment-state").className =
    "rm-badge dashboard-state-token state-unavailable";
  element("dashboard-environment-state").textContent = "Unavailable";

  element("dashboard-n8n-services").replaceChildren(
    renderDashboardSectionStatus(
      "n8n inventory unavailable",
      "Refresh to verify managed n8n components.",
      "unavailable",
    ),
  );
  const credentialList = element("dashboard-credential-list");
  credentialList.replaceChildren(
    renderDashboardSectionStatus(
      "Credential status unavailable",
      "No stored credential can be viewed or changed from this state.",
      "unavailable",
    ),
  );
  credentialList.hidden = false;

  const activity = document.createElement("li");
  activity.append(dashboardStatusDot("unavailable"));
  const activityCopy = document.createElement("span");
  activityCopy.textContent = "Local inventory unavailable; no actions are available";
  activity.append(activityCopy);
  element("dashboard-activity-list").replaceChildren(activity);
  error.focus();
}

async function loadLocalDashboard() {
  // Opening setup or entering the dashboard again supersedes this check. Its answer is
  // dropped, so it can neither replace a newer view nor change the setup screen.
  const generation = state.dashboardGeneration;
  try {
    const snapshot = normalizeDashboardSnapshot(await api("/api/local/dashboard"));
    if (generation !== state.dashboardGeneration) return;
    renderDashboardSnapshot(snapshot);
    const stack = snapshot.services.find(service => service.kind === "n8n-stack");
    if (!snapshot.previewMode && (window.location?.hash === "#dashboard-n8n-update" ||
        (generation === 1 && ["running", "recovery-required"].includes(stack?.update)))) {
      await showStackUpdate("upgrade-status");
    }
  } catch {
    if (generation !== state.dashboardGeneration) return;
    renderDashboardFailure();
  }
  showDashboardUsage();
}

// Plan and usage for the installed n8n sidecar, on the dashboard and the installed view. The
// counts are read on demand, and the panel module loads on first use with its stylesheet to
// keep first paint light.
let usagePanel = null;

async function loadLocalUsage(name) {
  const panel = name === "dashboard" ? state.dashboardUsage : state.installedUsage;
  if (!panel) return;
  const run = (panel.run ?? 0) + 1;
  panel.run = run;
  const current = () => panel.run === run &&
    panel === (name === "dashboard" ? state.dashboardUsage : state.installedUsage);
  const refresh = element(`${name}-usage-refresh`);
  const parts = { status: element(`${name}-usage-status`), view: element(`${name}-usage-view`) };
  const info = { page: "local", account: panel.account, models: { listed: panel.listed } };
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

// Runs while the Plan and usage section is on screen: after each inventory check, on
// navigation to the section and on Refresh usage.
function showDashboardUsage() {
  if (element("local-dashboard").hidden || element("dashboard-usage").hidden) return;
  const service = state.dashboardSnapshot?.services.find(({ target }) => target === "n8n-openai-oauth");
  const healthy = service?.state === "healthy";
  element("dashboard-usage-refresh").hidden = !healthy;
  if (!healthy) {
    state.dashboardUsage = null;
    element("dashboard-usage-view").replaceChildren();
    element("dashboard-usage-status").textContent = !service
      ? "Plan and usage shows after the inventory check."
      : ["absent", "staged"].includes(service.state)
        ? "Plan and usage shows once n8n with ChatGPT sign-in is set up on this computer. Press Add connection to set it up."
        : "The ChatGPT plan sidecar is not running, so its counts can't be read. Check it under Connections.";
    return;
  }
  const account = service.snapshot?.auth?.account ?? null;
  const prior = state.dashboardUsage;
  state.dashboardUsage = { account, listed: null,
    view: prior?.account?.registrationId === account?.registrationId ? prior.view : null };
  void loadLocalUsage("dashboard");
}

function initializeLocalUsage() {
  window.addEventListener("hashchange", showDashboardUsage);
  element("dashboard-usage-refresh").addEventListener("click", showDashboardUsage);
  element("installed-usage").addEventListener("toggle", (event) => {
    if (event.currentTarget.open) void loadLocalUsage("installed");
  });
  element("installed-usage-refresh").addEventListener("click", () => {
    void loadLocalUsage("installed");
  });
}

// Image generation for the running installed n8n sidecar: the same opt-in Codex device sign-in
// as on a VPS. Status is read when the section opens; a pending sign-in is checked every 5 seconds.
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
  element("installed-images-install-instruction").hidden = !state.installImagesReady || !polling;
  element("installed-images-code-prompt").hidden = state.installImagesReady || !polling;
  element("installed-images-safety").hidden = state.installImagesReady && view === "pending";
  const link = element("installed-images-link");
  link.hidden = !polling;
  if (polling) link.href = CODEX_IMAGES_VERIFICATION_URL;
  else link.removeAttribute("href");
  element("installed-images-expiry").textContent = polling
    ? `${state.installImagesReady ? "Code" : "The code"} expires at ${new Date(images.pending.expiresAt).toLocaleTimeString()}. Relmio checks every 5 seconds.`
    : "";
  const who = account
    ? ` for ${account.email ?? "this account"}${account.planType ? ` (${account.planType})` : ""}`
    : "";
  if (blocked) {
    setImagesStatus(retry
      ? "Images are off. OpenAI did not confirm sign-out. Relmio keeps the refresh token only for a retry, with no automatic deletion date. Retry image sign-out before choosing Remove bridge."
      : "Images are off. The saved sign-in could not be matched to this connection. Revocation is unconfirmed. Sign out of images, then sign in again.");
    return;
  }
  if (view === "pending" && !polling) {
    setImagesStatus("Finish the sign-in where you started it, or cancel it here before starting again.");
    return;
  }
  setImagesStatus(state.installImagesReady
    ? view === "signed-in"
      ? `Codex image sign-in complete for ${account?.email ?? "this account"}. In n8n, choose gpt-image-2. Image generation has not been tested.`
      : view === "pending" ? "Sidecar installed. Image sign-in pending."
        : view === "reauthorize" || ["cancelled", "declined", "expired"].includes(images?.outcome)
          ? "Sidecar installed. Image generation is off. You can sign in for images later."
          : "Sidecar installed. Image sign-in status is unknown. Check image generation before trying again."
    : view === "signed-in" ? `Images on${who}.`
      : view === "pending" ? "Open the Codex sign-in page and enter the code below. Image generation turns on when you approve it."
        : view === "reauthorize" ? "Sign in again for images on this ChatGPT connection."
          : view === "unavailable"
            ? "Update the sidecar first: choose Update this connection."
            : images?.outcome === "declined" ? "The Codex sign-in was declined. Image generation is off."
              : images?.outcome === "expired" ? "The sign-in code expired before it was used. Image generation is off."
                : view === "off" ? "Image generation is off."
                  : "Open this section to check image generation.");
  if (polling) scheduleInstalledImagesPoll(state.imagesGeneration);
}

// After an install the block stays closed, so its summary repeats the status and says where the code is.
function setImagesStatus(text) {
  element("installed-images-status").textContent = text;
  const pending = state.installedImages?.state === "pending";
  element("installed-images-title").textContent = state.installImagesReady
    ? `Image generation: ${text}${pending ? " Open to see the code." : ""}`
    : "Image generation";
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
    setImagesStatus(state.installImagesReady
      ? "Sidecar installed. Image sign-in status could not be checked. Check image generation before trying again."
      : "The image sign-in status could not be checked. Press Check image generation to continue.");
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
  // A reset while the request ran (the block was hidden) makes this answer stale.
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
  if (action === "login-cancel" && state.installImagesReady) {
    setImagesStatus("Sidecar installed. Image generation is off. You can sign in for images later.");
  }
  if (action === "sign-out" && !result.revocationId) {
    const message = result.revocation === "unconfirmed"
      ? "OpenAI did not confirm the revocation. The image sign-in may remain valid at OpenAI. ChatGPT's Active sessions does not manage Codex CLI sessions. Contact OpenAI Support at help.openai.com."
      : "Signed out of images. The Codex image sign-in was removed from this computer's sidecar.";
    setImagesStatus(message);
    setMessage(message);
  }
}

function verifiedSiwcInstall(result) {
  return result.readiness === "verified" && result.runtimeState === "running" &&
    !result.finalizationFailure && result.deploymentMode !== "partial";
}

async function startInstallImages(result) {
  const panel = element("installed-images");
  state.installImagesReady = true;
  renderInstalledImages(null);
  // The block stays closed so Ready fits one screen; its summary carries the status.
  panel.open = false;
  const ready = verifiedSiwcInstall(result) && state.installedOwner?.account?.ownership === "owned";
  const later = "Sidecar installed. Image sign-in did not start. You can try again under the sidecar's Manage ChatGPT sign-out, then Image generation.";
  if (!ready) {
    element("installed-images-check").hidden = true;
    setImagesStatus(later);
    return;
  }
  setImagesStatus("Starting image sign-in…");
  const owner = state.installedOwner;
  const generation = state.imagesGeneration;
  try {
    const status = await api("/api/local/n8n/siwc/images/status", { method: "POST",
      body: { registrationId: owner.account.registrationId } });
    if (generation !== state.imagesGeneration || state.installedOwner !== owner) return;
    if (status.revocation === "unconfirmed" || status.state === "signed-in") return renderInstalledImages(status);
    if (status.state === "unavailable" || status.state === "pending") return setImagesStatus(later);
    const images = await api("/api/local/n8n/siwc/images/action", { method: "POST",
      body: { targetId: status.targetId, action: "login-start", confirmed: true } });
    if (generation !== state.imagesGeneration || state.installedOwner !== owner) return;
    if (!["pending", "signed-in"].includes(images.state)) throw new Error("Image sign-in did not start.");
    renderInstalledImages(images);
  } catch {
    if (generation !== state.imagesGeneration || state.installedOwner !== owner) return;
    renderInstalledImages(null);
    setImagesStatus(later);
  }
}

function initializeInstalledImages() {
  element("installed-images").addEventListener("toggle", (event) => {
    if (event.currentTarget.open && !state.installedImages && !state.installImagesReady) void checkInstalledImages();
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
}

// The image sign-out that sidecar sign-out and removal run first, before the account or volume goes.
function imagesRevocationText(revocation) {
  return revocation === "confirmed" ? " The image sign-in was signed out too, and OpenAI confirmed its revocation."
    : revocation === "unconfirmed" ? " The image sign-in may remain valid at OpenAI. ChatGPT's Active sessions does not manage Codex CLI sessions. If no retry remains, contact OpenAI Support at help.openai.com."
      : revocation === "unknown"
        ? " Relmio could not confirm the image sign-out. The saved image sign-in or its OpenAI authorization may still be active."
        : "";
}

function clearOneTimeSetupValues() {
  for (const id of [
    "result-endpoint",
    "result-n8n",
    "result-network",
    "result-publication",
    "result-deployment",
    "result-public-url",
    "result-assistant-mode",
    "result-credential",
    "claude-client-key",
    "result-sandbox-key",
    "result-searxng",
    "result-n8n-settings",
    "assistant-searxng-edit-sandbox",
    "assistant-searxng-edit-search",
    "assistant-searxng-edit-result",
    "assistant-searxng-edit-settings",
  ]) {
    element(id).textContent = "";
  }
  for (const id of [
    "ngrok-authtoken",
    "ngrok-basic-auth-username",
    "ngrok-basic-auth-password",
    "claude-probe-key",
  ]) {
    element(id).value = "";
  }
  element("chat-tester-model").replaceChildren();
  state.installedOwner = null;
  state.installedUsage = null;
  clearChatTesterState();
}

function resetPendingSetupState() {
  invalidatePlan();
  state.installedTarget = null;
  state.assistantSearxngReviewId = null;
  state.assistantSearxngReview = null;
  state.installUnconfirmed = false;
  clearOneTimeSetupValues();

  for (const id of [
    "local-migration-consent", "local-replacement-consent", "local-background-consent",
    "local-siwc-inspect-confirm", "local-siwc-owner-confirm", "local-siwc-background-confirm",
    "enable-assistant-searxng-confirm", "remove-bridge-confirm",
    "remove-supergrok-confirm", "remove-assistant-confirm",
    "remove-n8n-stack-confirm", "include-local-searxng",
    "claude-change-confirm", "claude-remove-confirm", "claude-keep-login",
  ]) {
    element(id).checked = false;
  }
  for (const id of [
    "enable-assistant-searxng-confirm", "remove-bridge-confirm",
    "remove-supergrok-confirm", "remove-assistant-confirm", "remove-n8n-stack-confirm",
  ]) {
    element(id).disabled = true;
  }
  for (const id of [
    "enable-assistant-searxng-button", "remove-bridge-button",
    "remove-supergrok-button", "remove-assistant-button", "remove-n8n-stack-button",
    "local-siwc-disable", "local-siwc-logout",
    "claude-renew", "claude-sign-out", "claude-remove",
  ]) {
    element(id).disabled = true;
  }
  for (const id of [
    "assistant-searxng-edit-review",
    "assistant-searxng-edit-settings",
    "installed-siwc-models",
    "installed-siwc-plan-badge",
    "install-result-list",
    "one-time-note",
    "credential-rotation-note",
    "client-warning",
    "codex-production-warning",
    "chat-tester",
    "local-siwc-owner",
    "local-siwc-update",
    "installed-usage",
    "n8n-sidecar-removal",
    "n8n-supergrok-removal",
    "n8n-claude-management",
    "n8n-assistant-removal",
    "n8n-stack-removal",
    "n8n-stack-resume",
  ]) {
    element(id).hidden = true;
  }
  setClaudeOneTimeKey("");
  for (const details of document.querySelectorAll(".ready-columns details[open]")) {
    details.open = false;
  }
  element("n8n-oauth-link").hidden = true;
  element("n8n-oauth-link").textContent = "Stop ChatGPT sign-in";
  element("local-siwc-owner-actions").hidden = true;
  element("local-siwc-inspect-row").hidden = true;
  element("local-siwc-inspect").hidden = true;
  renderInstalledImages(null, false);
  element("assistant-searxng-edit-status").textContent =
    "This is available only for a Relmio-owned Assistant installation without SearXNG.";
}

function focusVisibleSetupHeading() {
  if (document.body.dataset.localView !== "setup") return;
  const active = document.activeElement;
  if (
    active &&
    active !== document.body &&
    active.hidden !== true &&
    active.isConnected !== false
  ) {
    return;
  }
  focusSetupHeading(document.querySelector('[data-step]:not([hidden]) h2'));
}

async function enterSetupView(target = null, { checkDocker = true, stage = null } = {}) {
  // A dashboard check that is still running belongs to the view being left.
  state.dashboardGeneration += 1;
  clearDashboardStaleTimer();
  element("local-dashboard").hidden = true;
  element("local-setup").hidden = false;
  document.body.dataset.localView = "setup";
  // Management views skip the Docker check, so they show no Docker status. No entry keeps
  // the message of an earlier check.
  document.querySelector(".docker-status").hidden = !checkDocker;
  clearMessage();
  let refreshSelectedN8n = false;
  if (target) {
    const input = document.querySelector(`input[name="target"][value="${target}"]`);
    if (!input || input.disabled) throw new Error("The requested setup option is unavailable.");
    if (checkDocker && isN8nDockerTarget(target)) {
      state.stackAddonPrefill = null;
      state.n8nDiscoveryLoaded = false;
      element("n8n-container").value = "";
      element("n8n-network").value = "";
      updateN8nChoiceVisibility();
    }
    input.checked = true;
    state.suppressTargetRefresh = true;
    try {
      renderTarget();
      refreshSelectedN8n = checkDocker && isN8nDockerTarget(state.target);
    } finally {
      state.suppressTargetRefresh = false;
    }
  } else {
    // The dashboard's selected connection may have changed the rail notes; match the chosen card.
    renderFooterForTarget(state.target);
  }
  showSetupStage(stage ?? (target ? "configure" : "choose"), { focus: false });
  showStep(1);
  // A management entry opens the Ready panel next, as a management screen with no install progress.
  state.managing = !checkDocker;
  if (checkDocker) await initializeLocalWizard();
  if (refreshSelectedN8n && state.target === target) await refreshSelectedN8nContext();
  focusVisibleSetupHeading();
}

async function enterDashboardView({
  refresh = true,
  preserveFocus = false,
  preserveScroll = false,
} = {}) {
  // Each entry supersedes the one before it and its inventory check. On the dashboard, a
  // refresh shows its check from the press: Refresh turns busy and refuses a second press,
  // the actions pause and the inventory stops reading as current while the discard runs.
  // If the discard fails, the caller ends that check with renderDashboardFailure; an entry
  // that was superseded meanwhile leaves the newer view alone.
  const generation = ++state.dashboardGeneration;
  const onDashboard = document.body.dataset.localView === "dashboard";
  if (refresh && onDashboard) renderDashboardChecking();
  clearLocalModelPoll();
  element("n8n-local-model-management").hidden = true;
  clearDashboardStaleTimer();
  try {
    await api("/api/local/discard", { method: "POST", body: {} });
  } catch (error) {
    if (generation === state.dashboardGeneration) throw error;
  }
  // Setup opened, or the dashboard was entered again, while the discard ran.
  if (generation !== state.dashboardGeneration) return;
  resetPendingSetupState();
  element("local-setup").hidden = true;
  element("local-dashboard").hidden = false;
  document.body.dataset.localView = "dashboard";
  if (!preserveScroll) {
    window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });
  }
  if (!preserveFocus) {
    element("dashboard-title").focus?.({ preventScroll: true });
  }
  if (refresh) {
    // Coming from setup, the check starts now, so it restores no focus from before setup.
    if (!onDashboard) renderDashboardChecking();
    await loadLocalDashboard();
  } else if (state.dashboardSnapshot) {
    scheduleDashboardStaleExpiry(state.dashboardSnapshot);
  }
}

// The dashboard shows one section at a time so each fits one screen. The hash
// picks the section; unknown or empty hashes fall back to the overview.
function syncDashboardNavigation(hash = window.location.hash) {
  const links = Array.from(
    document.querySelectorAll("#local-dashboard-nav a"),
  );
  const requestedHash = links.some(
    (link) => link.getAttribute("href") === hash,
  )
    ? hash
    : "#dashboard-overview";
  for (const link of links) {
    const href = link.getAttribute("href");
    const current = href === requestedHash;
    if (current) {
      link.setAttribute("aria-current", "location");
    } else {
      link.removeAttribute("aria-current");
    }
    const section = document.getElementById(href.slice(1));
    if (section) section.hidden = !current;
  }
}

function initializeLocalDashboard() {
  element("dashboard-new-setup").addEventListener("click", () => {
    enterSetupView().catch(showError);
  });
  element("dashboard-empty-setup").addEventListener("click", () => {
    enterSetupView().catch(showError);
  });
  element("setup-back-to-dashboard").addEventListener("click", () => {
    enterDashboardView().catch(showError);
  });
  element("dashboard-refresh").addEventListener("click", () => {
    // The button stays focusable while a check runs, so a second press must not start another.
    if (state.dashboardBusy) return;
    enterDashboardView({
      preserveFocus: true,
      preserveScroll: true,
    }).catch(renderDashboardFailure);
  });
  for (const link of document.querySelectorAll("#local-dashboard-nav a, #dashboard-installed")) {
    link.addEventListener("click", () => {
      syncDashboardNavigation(link.getAttribute("href"));
    });
  }
  window.addEventListener("hashchange", () => syncDashboardNavigation());
  syncDashboardNavigation();
  enterDashboardView().then(() => openStartIntent(startIntent), renderDashboardFailure).catch(showError);
}

// From the start page: with nothing installed on this computer, the chooser
// opens at once, with the setup the answers pointed at selected. It stays on
// the chooser so that setup's notices are read before its settings. The
// intent is used once, only on a fresh inventory, and only when it names a
// setup the chooser offers.
function openStartIntent(intent) {
  const snapshot = state.dashboardSnapshot;
  if (!intent || document.body.dataset.localView !== "dashboard" || !snapshot || state.dashboardSnapshotStale ||
      snapshot.services.some(({ managed }) => managed)) return undefined;
  if (intent === "choose") return enterSetupView();
  const offered = [...document.querySelectorAll('input[name="target"]')]
    .some((input) => input.value === intent && !input.disabled);
  return offered ? enterSetupView(intent, { stage: "choose" }) : undefined;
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
  if (!token) {
    throw new Error(
      "This wizard link is incomplete. Close this tab. For a persistent install, run relmio open. For an NPX run, use npx --yes --ignore-scripts --maxsockets=1 relmio@latest open. For a hosted foreground launcher, return to the active terminal and press Enter to create a fresh private handoff.",
    );
  }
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
    throw new Error("The local Relmio wizard is not reachable. For a persistent install, run relmio status, then relmio open. For NPX, use npx --yes --ignore-scripts --maxsockets=1 relmio@latest status, then npx --yes --ignore-scripts --maxsockets=1 relmio@latest open. For a hosted foreground launcher, keep its terminal open and restart that launcher if needed.");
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

function selectedTarget() {
  return document.querySelector('input[name="target"]:checked')?.value;
}

function isCodexChat(target) {
  return target === "codex-chat";
}

function isGrokBuild(target) {
  return target === "xai-grok-build";
}

function isN8nSidecar(target) {
  return target === "n8n-openai-oauth";
}

function isN8nSuperGrok(target) {
  return target === "n8n-supergrok-oauth";
}

function isN8nClaude(target) { return target === "n8n-claude-oauth"; }

// Owner decision: local Claude is macOS/Linux only. The server reports Windows; the card and its stack add-on become unavailable.
function syncClaudeAvailability(unsupported) {
  state.claudeUnsupported = unsupported;
  element("claude-platform-note").hidden = !unsupported;
  element("claude-card-description").hidden = unsupported;
  element("claude-card-requirements").hidden = unsupported;
  const radio = document.querySelector('input[name="target"][value="n8n-claude-oauth"]');
  radio.disabled = unsupported;
  if (unsupported && radio.checked) {
    radio.checked = false;
    renderTarget();
    showSetupStage("choose", { focus: false });
    showError(new Error("Claude on this computer needs macOS or Linux. On Windows, choose another setup."));
  }
  for (const button of document.querySelectorAll('[data-stack-addon="n8n-claude-oauth"]')) button.disabled = unsupported;
}

function readClaudeModels() {
  const models = element("claude-models").value.split(",").map(value => value.trim());
  if (!models.length || models.length > 8 || new Set(models).size !== models.length ||
      models.some(model => model.length > 128 || !/^claude-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(model) || model.includes("fable"))) {
    throw new Error("Enter 1 to 8 unique Claude model IDs. Fable models are refused.");
  }
  return models;
}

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
// A key typed for a model check belongs to the companion shown before, so it goes too.
function setClaudeOneTimeKey(key) {
  element("claude-probe-key").value = "";
  element("claude-client-key").textContent = key;
  element("claude-one-time-key").hidden = !key;
  element("claude-copy-key").dataset.guideState = key ? "fresh" : "none";
}

function renderReadyRecipe(companion) {
  const claude = companion === "claude";
  const localModel = companion === "local-model";
  const root = element(claude ? "claude-n8n-recipe" : localModel ? "local-model-settings" : "ready-n8n-recipe");
  if (!claude) root.hidden = false;
  renderConnectRecipe(root, {
    companion,
    version: state.n8nContainers?.find(item => item.containerId === element("n8n-container").value)?.n8nVersion,
    key: element(claude ? "claude-client-key" : localModel ? "local-model-placeholder" : "result-credential"),
    keyButton: claude ? element("claude-copy-key") : undefined,
    model: element(claude ? "claude-recipe-model" : localModel ? "local-model-installed-id" : "recipe-model"),
    url: localModel ? element("local-model-url") : undefined,
    announce: setMessage,
  });
}

// The runtime line on the Claude card. Docker's runtimes read as they do on the dashboard.
function showClaudeRuntime(runtime) {
  const status = element("claude-runtime-status");
  status.dataset.tone = runtime === "running" ? "success" : runtime === "starting" ? "accent" : "warning";
  // The setup guide reads "not-running" for a companion that keeps stopping.
  status.dataset.guideState = claudeKeepsStopping(runtime) ? "not-running" : runtime;
  element("claude-runtime-text").textContent = CLAUDE_RUNTIME_TEXT[runtime];
  element("claude-runtime-help").hidden = !claudeKeepsStopping(runtime);
}

// The companion's runtime and approval.
function renderClaudeStatus({ runtime, approvalExpired, expiresAt, securityRebuild }) {
  showClaudeRuntime(runtime);
  const replace = Boolean(securityRebuild);
  for (const control of document.querySelectorAll("[data-claude-current]")) control.hidden = replace;
  element("claude-renew").hidden = replace;
  element("claude-approval-status").replaceChildren(...(replace
    ? ["Remove this companion and reinstall it. You can keep your Claude sign-in. Give n8n the new key."]
    : approvalExpired ? ["Approval expired ", localTime(expiresAt), ". Renew before use."]
      : ["Approval expires ", localTime(expiresAt), ". Sign-in and model access still need checking."]));
  watchClaudeStart(runtime);
}

// Docker's first health check runs a minute after the companion starts, and a companion
// that keeps failing turns unhealthy at its third failed check, about three minutes in.
// While the card says starting, Relmio reads the companion again every 30 seconds, at
// most 7 times. A settled runtime, a companion Relmio no longer finds, or leaving the
// card ends the reads. An unreadable status shows until a later read finds a runtime, and
// a failed read only uses up its check. If the last check ends before the runtime settles,
// the card says the state is unknown and points to Refresh status on the dashboard.
function watchClaudeStart(runtime) {
  window.clearTimeout(state.claudeStatusTimer);
  state.claudeStatusTimer = null;
  state.claudeStatusGeneration += 1;
  state.claudeStatusChecks = 7;
  if (runtime === "starting") scheduleClaudeStatusPoll();
}

function scheduleClaudeStatusPoll(delay = 30_000) {
  const generation = state.claudeStatusGeneration;
  const left = () => generation !== state.claudeStatusGeneration ||
    element("n8n-claude-management").hidden || element("claude-card").hidden;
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

function renderClaudeManagement(snapshot) {
  normalizeN8nClaudeDashboardSnapshot(snapshot);
  element("installed-siwc-plan-badge").hidden = true;
  element("n8n-claude-management").hidden = false;
  renderClaudeStatus(snapshot);
  element("claude-installed-models").textContent = `Approved models: ${snapshot.models.join(", ")}`;
  element("claude-recipe-model").textContent = snapshot.models[0] ?? "";
  renderReadyRecipe("claude");
  setClaudeAuthStatus("unchecked", "Sign-in has not been checked.");
  element("claude-change-confirm").checked = false;
  element("claude-keep-login").checked = false;
  for (const input of document.querySelectorAll("[data-claude-renew]")) input.checked = false;
  updateClaudeKeepLogin();
  showClaudeView("manage");
}

// Manage and Ready show the card and both disclosures, closed. The removal review shows only
// the removal section: what goes, what stays, the keep choice and the confirmation.
function showClaudeView(view) {
  const removal = view === "removal";
  element("claude-card").hidden = removal;
  element("claude-manage").hidden = removal;
  element("claude-manage").open = false;
  element("claude-removal").open = removal;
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
  // Docker's first health check runs about a minute after an install, so the companion begins as "starting".
  const snapshot = { target: result.target, endpoint: result.endpoint, auth: { configured: true, disclosure: "one-time" },
    canRemove: true, models: result.models, expiresAt: result.expiresAt, approvalExpired: false, runtime: "starting" };
  normalizeN8nClaudeDashboardSnapshot(snapshot);
  element("ready-n8n-recipe").hidden = true;
  resetDashboardActionReview();
  for (const id of ["installed-siwc-models", "installed-siwc-plan-badge", "local-siwc-owner", "installed-usage"]) element(id).hidden = true;
  state.installedTarget = result.target;
  renderClaudeManagement(snapshot);
  setClaudeOneTimeKey(result.clientCredential);
  renderReadyRecipe("claude");
  element("done-title").textContent = "Claude companion installed";
  element("done-detail").textContent = "Save the one-time key, then sign in in your own terminal. Installation does not prove Claude model access.";
  element("done-provider-context").textContent = "Claude · Experimental · private n8n companion";
  if (result.n8nCredential !== undefined) {
    if (!hasExactKeys(result.n8nCredential, ["state", "name"]) ||
        !["created", "updated", "failed"].includes(result.n8nCredential.state) ||
        result.n8nCredential.name !== "Relmio Claude") throw new Error("The Claude credential result is invalid.");
    element("n8n-credential-status").hidden = false;
    element("n8n-credential-status").textContent = result.n8nCredential.state === "failed"
      ? "Credential import was not confirmed. Check n8n, then use the one-time key for manual setup if needed."
      : 'Added to n8n as "Relmio Claude". Choose it in your OpenAI Chat Model.';
  }
  renderFooterForTarget(result.target);
}

function updateClaudeChangeApproval() {
  const installed = state.installedTarget === "n8n-claude-oauth";
  const confirmed = installed && element("claude-change-confirm").checked;
  element("claude-renew").disabled = !confirmed || !claudeReviewAccepted("renew");
  element("claude-sign-out").disabled = !confirmed;
  // Removal has its own confirmation, beside what it deletes and keeps.
  element("claude-remove").disabled = !installed || !element("claude-remove-confirm").checked;
}

// The removal confirmation names what is deleted, so changing the keep choice clears it.
function updateClaudeKeepLogin() {
  element("claude-remove-confirm").checked = false;
  element("claude-remove-confirm-copy").textContent = element("claude-keep-login").checked
    ? "I authorize Relmio to remove only its Claude companion and managed files and to keep the login volume. Leave n8n and its Docker network unchanged."
    : "I authorize Relmio to remove only its Claude companion, login volume and managed files. Leave n8n and its Docker network unchanged.";
  updateClaudeChangeApproval();
}

function isN8nLocalModel(target) {
  return target === "n8n-local-model";
}

function isN8nAssistant(target) {
  return target === "n8n-ai-assistant";
}

function isN8nStack(target) {
  return target === "local-n8n-stack";
}

function isN8nDockerTarget(target) {
  return isN8nSidecar(target) || isN8nSuperGrok(target) || isN8nClaude(target) || isN8nLocalModel(target) || isN8nAssistant(target);
}

function assistantModeLabel(mode) {
  return mode === "sandbox-with-searxng"
    ? "Code Sandbox + SearXNG"
    : mode === "sandbox"
      ? "Code Sandbox"
      : "Disabled";
}

function setSelectOptions(select, options, emptyLabel, promptLabel) {
  const currentValue = select.value;
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = options.length > 0 ? promptLabel : emptyLabel;
  placeholder.disabled = options.length > 0;
  const nodes = [placeholder, ...options.map(({ label, value }) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    return option;
  })];
  select.replaceChildren(...nodes);
  if (options.some(({ value }) => value === currentValue)) {
    select.value = currentValue;
  } else {
    select.value = "";
  }
  select.disabled = options.length === 0;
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

function selectedManagedStack() {
  const selected = state.n8nContainers.find(
    ({ containerId }) => containerId === element("n8n-container").value,
  );
  if (!selected?.managedStack) return null;
  const stack = state.installedStack ??
    state.dashboardSnapshot?.services.find(({ target }) => target === "local-n8n-stack")?.snapshot;
  return stack?.n8nContainerName === selected.containerName ? stack : null;
}

function assistantAlreadyInstalled() {
  const stack = selectedManagedStack();
  return isN8nAssistant(state.target) && stack && stack.assistantMode !== "disabled";
}

function updateN8nChoiceVisibility(skip = false) {
  element("n8n-container-field").hidden = skip;
  element("n8n-network-field").hidden = skip;
  element("n8n-change-choice").hidden = !skip;
}

function updateReviewAvailability() {
  const sidecar = isN8nSidecar(state.target);
  const stack = isN8nStack(state.target);
  const n8nTarget = isN8nDockerTarget(state.target);
  const n8nReady =
    (stack && state.localN8nStackState === null) || !n8nTarget ||
    ((!sidecar || state.n8nOAuthExists) &&
      element("n8n-container").value !== "" &&
      element("n8n-network").value !== "" &&
      !assistantAlreadyInstalled() &&
      (!isN8nLocalModel(state.target) || LOCAL_MODEL_IDS.has(element("local-model-id").value)));
  const chatGptTarget = sidecar || isCodexChat(state.target) || state.target === "codex-chatgpt";
  element("review-button").disabled =
    !state.dockerAvailable || !n8nReady || (chatGptTarget && !state.n8nOAuthExists);
}

function renderSidecarNetworkOptions() {
  const container = state.n8nContainers.find(
    ({ containerId }) => containerId === element("n8n-container").value,
  );
  const networks = container?.networks ?? [];
  const sortedNetworks = [...networks].sort(
    (left, right) =>
      networkPriority(left) - networkPriority(right) ||
      left.networkName.localeCompare(right.networkName),
  );
  setSelectOptions(
    element("n8n-network"),
    sortedNetworks.map((network) => ({
      label: networkOptionLabel(network, container),
      value: network.dockerNetworkId,
    })),
    "No shared Docker network found",
    "Choose a shared Docker network",
  );
  const selectedNetwork = networks.find(
    ({ dockerNetworkId }) => dockerNetworkId === element("n8n-network").value,
  );
  element("n8n-discovery-status").textContent = assistantAlreadyInstalled()
    ? "This n8n already has Assistant tools from its setup."
    : selectedNetwork && container.managedStack && selectedNetwork.networkName === container.recommendedNetwork
      ? "Relmio-managed n8n and its network selected. You can change either before review."
      : selectedNetwork && isNgrokEdgeNetwork(selectedNetwork.networkName)
        ? "This network also contains ngrok. No add-on host port is published."
    : selectedNetwork && isAssistantNetwork(selectedNetwork.networkName)
      ? "Recommended private Assistant network selected. Remove the bridge before tearing down a disposable test stack."
    : selectedNetwork?.disposable
      ? "This is a disposable test network. Remove the bridge before tearing the test stack down."
    : container
      ? networks.length > 0
        ? "Choose one shared Docker network. The private Assistant network is recommended when available."
        : "The selected running n8n container has no eligible shared Docker network."
      : "No running n8n container is selected.";
  renderN8nDiscoveryDetail(container);
  invalidatePlan();
  updateReviewAvailability();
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

// One quiet line under the n8n choice: the networks the selected n8n uses that
// were left out and why, or, when no n8n runs, the stopped or custom-image
// containers Relmio found instead. Names reach the page as text only.
function renderN8nDiscoveryDetail(container) {
  const rejected = container?.rejectedNetworks ?? [];
  const candidates = container || state.n8nContainers.length > 0 ? [] : state.n8nCandidates;
  const states = { paused: "paused", restarting: "restarting", removing: "being removed", dead: "marked dead", created: "not started" };
  const text = rejected.length > 0
    ? `Not listed: ${rejected.map(({ name, reason }) => `${name}, ${LOCAL_NETWORK_REASONS[reason]}`).join("; ")}.`
    : candidates.map(({ name, image, reason, state }) => reason === "stopped"
      ? `${name} is ${Object.hasOwn(states, state) ? states[state] : "stopped"}. ${containerAdvice(state)} Then press Refresh n8n discovery.`
      : `${name} uses a custom image, ${image}. Relmio lists containers from the official n8n image only.`).join(" ");
  element("n8n-discovery-detail").textContent = text;
  element("n8n-discovery-detail").hidden = text === "";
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

function preselectManagedN8n() {
  const selected = element("n8n-container");
  const preferred = state.stackAddonPrefill
    ? state.n8nContainers.find(({ managedStack, containerName }) =>
      managedStack && containerName === state.stackAddonPrefill.n8nContainerName)
    : state.n8nContainers.find(({ managedStack }) => managedStack);
  const preselected = !selected.value && preferred;
  if (preselected) selected.value = preferred.containerId;
  renderSidecarNetworkOptions();
  if (preferred?.containerId !== selected.value || element("n8n-network").value) return;
  const network = preferred.networks.find(({ networkName }) =>
    networkName === (state.stackAddonPrefill?.networkName ?? preferred.recommendedNetwork));
  if (network) {
    element("n8n-network").value = network.dockerNetworkId;
    renderSidecarNetworkOptions();
    if (preselected) updateN8nChoiceVisibility(true);
  }
}

async function refreshN8nDiscovery() {
  const status = element("n8n-discovery-status");
  status.textContent = "Discovering running n8n containers without changing Docker…";
  // The loading mark pulses briefly, then rests until the answer arrives.
  status.dataset.loading = "true";
  let result;
  try {
    result = await api("/api/local/n8n/discover");
  } finally {
    delete status.dataset.loading;
  }
  state.n8nContainers = validateN8nDiscovery(result);
  state.n8nCandidates = validateN8nCandidates(result);
  state.n8nDiscoveryLoaded = true;
  element("detected-local-integration-management").hidden =
    isN8nSuperGrok(state.target) || isN8nClaude(state.target) || isN8nLocalModel(state.target) || state.n8nContainers.length === 0;
  setSelectOptions(
    element("n8n-container"),
    state.n8nContainers.map((container) => ({
      label: `${container.containerName}, ${container.image}`,
      value: container.containerId,
    })),
    "No running n8n container found",
    "Choose a running n8n container",
  );
  preselectManagedN8n();
}

function selectN8nManagementTarget(target) {
  const targetInput = document.querySelector(
    `input[name="target"][value="${target}"]`,
  );
  if (!targetInput || targetInput.disabled) {
    throw new Error("The requested n8n management option is unavailable.");
  }
  targetInput.checked = true;
  renderTarget();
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

async function refreshN8nOAuthStatus({ announce = false } = {}) {
  const status = element("n8n-oauth-status");
  status.textContent = "Checking ChatGPT registrations…";
  const account = await siwc.load({ welcome: !element("local-siwc").hidden });
  const readiness = n8nOAuthReadiness(account);
  state.n8nOAuthExists = readiness.ready;
  status.textContent = readiness.status;
  if (announce) setMessage(readiness.message);
  updateReviewAvailability();
  return account;
}

// The account card above already shows plan use, a usage limit and identity-only
// sign-in, so the sidecar status line stays empty for those and names only the
// review gate otherwise. The full sentence is still announced on request.
function n8nOAuthReadiness(account) {
  const mode = accountUiState(account);
  const limited = siwc.isUsageLimited();
  const ready = mode === "plan-active" && account?.needsPlanWelcome !== true && !limited;
  const message = ready
    ? `Using ChatGPT plan: ${account.label} · ${account.registrationId.slice(-8)}.`
    : limited ? "ChatGPT usage limit reached. Manage usage before review."
      : mode === "identity-only"
        ? "Identity connected. Allow ChatGPT plan use separately before reviewing a sidecar."
        : "Select an owned account with ChatGPT plan use enabled before reviewing a sidecar.";
  return { ready, message, status: ready || limited || mode === "identity-only" ? "" : message };
}

async function refreshSelectedN8nContext(button = null) {
  const refreshDiscovery = !state.n8nDiscoveryLoaded;
  const refreshOAuth = isN8nSidecar(state.target);
  if (!refreshDiscovery && !refreshOAuth) return;
  const label = refreshOAuth
    ? "Checking local n8n and ChatGPT sign-in…"
    : "Checking local n8n…";
  const radio = document.activeElement?.name === "target" ? document.activeElement : null;
  if (!startOperation(button, label)) return;
  try {
    const checks = [
      ...(refreshDiscovery
        ? [{ kind: "discovery", promise: refreshN8nDiscovery() }]
        : []),
      ...(refreshOAuth
        ? [{ kind: "oauth", promise: refreshN8nOAuthStatus() }]
        : []),
    ];
    const results = await Promise.allSettled(
      checks.map(({ promise }) => promise),
    );
    const failures = results.flatMap((result, index) => {
      if (result.status !== "rejected") return [];
      if (checks[index].kind === "discovery") {
        state.n8nDiscoveryLoaded = false;
      }
      return [result.reason];
    });
    if (failures.length > 0) {
      showError(failures[0]);
    }
  } finally {
    stopOperation(button);
    if (radio?.checked && !radio.disabled &&
        (document.activeElement === document.body || document.activeElement === element("install-progress"))) {
      radio.focus({ preventScroll: true });
    }
    if (state.n8nDiscoveryLoaded) {
      element("n8n-container").disabled = state.n8nContainers.length === 0;
      renderSidecarNetworkOptions();
    }
    updateReviewAvailability();
  }
}

function validateOAuthAttemptId(value) {
  if (typeof value !== "string" || !/^[0-9a-f-]{8,128}$/iu.test(value)) {
    throw new Error("The wizard returned an unexpected sign-in attempt.");
  }
  return value;
}

const N8N_OAUTH_RETRY_BLOCKED_MESSAGE =
  "ChatGPT sign-in could not be stopped safely. Close the sign-in helper, then restart Relmio.";

function oauthRetryBlockedError(result) {
  const error = siwcErrorFromResponse(result, result.upstreamStatus ?? 409);
  error.oauthRetryBlocked = true;
  return error;
}

function setN8nOAuthStopVisible(visible) {
  const button = element("n8n-oauth-link");
  button.hidden = !visible;
  button.disabled = !visible;
  button.textContent = "Stop ChatGPT sign-in";
}

function blockN8nOAuthRetry() {
  state.n8nOAuthRetryBlocked = true;
  state.n8nOAuthAttemptId = null;
  setN8nOAuthStopVisible(false);
  element("n8n-oauth-sign-in").disabled = true;
  element("refresh-local-n8n-chatgpt").disabled = true;
  element("n8n-oauth-status").textContent = N8N_OAUTH_RETRY_BLOCKED_MESSAGE;
}

function disableN8nOAuthRetryControls() {
  element("n8n-oauth-sign-in").disabled = true;
  element("refresh-local-n8n-chatgpt").disabled = true;
}

async function waitForN8nOAuth(expectedAttemptId, generation) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await api("/api/oauth/status");
    if (state.n8nOAuthGeneration !== generation) return false;
    if (result.retryBlocked === true) throw oauthRetryBlockedError(result);
    if (result.attemptId !== expectedAttemptId) {
      throw new Error(
        "The ChatGPT sign-in was replaced by a newer attempt. Start again.",
      );
    }
    if (result.status === "success") return true;
    if (result.status === "error") {
      const error = siwcErrorFromResponse(result, result.upstreamStatus ?? 400);
      error.oauthRetryBlocked = result.retryBlocked === true;
      throw error;
    }
    if (result.status === "cancelled") {
      throw new Error("ChatGPT sign-in was stopped. Start again.");
    }
    await delay(attempt < 40 ? 250 : 1_000);
  }
}

function invalidateLocalModelReview() {
  state.localModelReview = null;
  element("local-model-action-review").hidden = true;
  element("local-model-action-confirm").checked = false;
  element("local-model-cache-confirm").checked = false;
  element("local-model-apply").disabled = true;
}

function invalidatePlan() {
  state.planId = null;
  state.plan = null;
  element("install-confirm").checked = false;
  element("local-migration-consent").checked = false;
  element("local-replacement-consent").checked = false;
  element("local-background-consent").checked = false;
  element("local-install-images-confirm").checked = false;
  element("local-install-images-disclosure").open = false;
  element("install-button").disabled = true;
  element("install-settings-button").disabled = true;
  invalidateLocalModelReview();
}

function showDetectedManagedLocalN8nStackRecovery() {
  invalidatePlan();
  state.localN8nStackState = "partial";
  state.installedTarget = "local-n8n-stack";
  element("install-result-list").hidden = true;
  element("one-time-note").hidden = true;
  element("credential-rotation-note").hidden = true;
  element("client-warning").hidden = true;
  element("codex-production-warning").hidden = true;
  element("chat-tester").hidden = true;
  element("n8n-sidecar-removal").hidden = true;
  element("n8n-assistant-removal").hidden = true;
  element("n8n-stack-resume").hidden = true;
  element("n8n-stack-removal").hidden = false;
  element("n8n-stack-removal-disclosure").open = true;
  element("n8n-stack-open").hidden = true;
  element("n8n-stack-addons").hidden = true;
  element("remove-n8n-stack-confirm").checked = false;
  element("remove-n8n-stack-confirm").disabled = false;
  element("remove-n8n-stack-button").disabled = true;
  element("remove-n8n-stack-status").textContent =
    "The detected Relmio-managed stack remains until this separate removal confirmation is checked.";
  element("done-title").textContent =
    "Managed local n8n stack needs recovery";
  element("done-detail").textContent =
    "Relmio confirmed that this owned stack is partial. Remove it below before creating a fresh local n8n stack.";
  showStep(4);
  setMessage(
    "Review and explicitly confirm removal of the detected Relmio-managed stack before starting another setup.",
  );
}

function showStoppedManagedLocalN8nStack() {
  invalidatePlan();
  state.localN8nStackState = "stopped";
  state.installedTarget = "local-n8n-stack";
  element("install-result-list").hidden = true;
  element("one-time-note").hidden = true;
  element("credential-rotation-note").hidden = true;
  element("client-warning").hidden = true;
  element("codex-production-warning").hidden = true;
  element("chat-tester").hidden = true;
  element("n8n-sidecar-removal").hidden = true;
  element("n8n-assistant-removal").hidden = true;
  element("n8n-stack-removal").hidden = true;
  element("n8n-stack-open").hidden = true;
  element("n8n-stack-addons").hidden = true;
  element("n8n-stack-resume").hidden = false;
  element("resume-n8n-stack-button").disabled = false;
  element("resume-n8n-stack-status").textContent =
    "The complete Relmio-owned stack is stopped. Resume starts its existing containers only.";
  element("done-title").textContent = "Managed local n8n stack is stopped";
  element("done-detail").textContent =
    "Resume the exact owned stack without creating, recreating, or removing Docker resources.";
  showStep(4);
  setMessage("A complete owned local n8n stack is stopped. Resume it safely or leave it stopped.");
}


function renderFooterForTarget(target) {
  const localModel = isN8nLocalModel(target);
  const chatGptBridge = isN8nSidecar(target);
  // Claude's experimental notice sits here once, so every Claude step shows it exactly once.
  const claude = isN8nClaude(target);
  element("local-footer-claude").hidden = !claude;
  element("local-footer-provider").hidden = localModel || chatGptBridge || claude;
  element("local-footer-provider").lastElementChild.textContent =
    (isCodexChat(target) || target === "codex-chatgpt")
    ? "ChatGPT sign-in starts in Relmio. Plan permission and first-use acknowledgment are separate; the installed runtime owns refresh after final approval."
    : "Provider sign-in stays in its runtime. A Relmio key is separate and is not a Platform API key.";
  element("local-footer-chatgpt").hidden = !chatGptBridge;
  element("local-footer-model").hidden = !localModel;
}

function renderTarget() {
  clearLocalModelPoll();
  element("n8n-local-model-management").hidden = true;
  state.target = selectedTarget();
  // Nothing is chosen on arrival, so Continue waits for a choice.
  element("choose-continue").disabled = !state.target;
  updateStackChoice(element("choose-stage").hidden);
  invalidatePlan();

  const grokBuild = isGrokBuild(state.target);
  const n8nSuperGrok = isN8nSuperGrok(state.target);
  const claude = isN8nClaude(state.target);
  element("claude-n8n-options").hidden = !claude;
  element("claude-models").disabled = !claude;
  const localModel = isN8nLocalModel(state.target);
  renderFooterForTarget(state.target);
  const codexChat = isCodexChat(state.target);
  const sidecar = isN8nSidecar(state.target);
  const assistant = isN8nAssistant(state.target);
  element("local-siwc").hidden = !(sidecar || codexChat || state.target === "codex-chatgpt");
  const stack = isN8nStack(state.target);
  const n8nTarget = isN8nDockerTarget(state.target);
  const advancedTarget = codexChat || state.target === "codex-chatgpt" || assistant || grokBuild;
  if (advancedTarget) element("more-connections-and-tools").open = true;
  const routeLabel = localModel
    ? "Local model for n8n"
    : claude ? "Claude for n8n"
    : n8nSuperGrok
    ? "Grok for n8n"
    : grokBuild
      ? "Grok on this computer"
      : sidecar
        ? "n8n with ChatGPT sign-in"
        : stack
          ? "New n8n"
          : assistant
            ? "Assistant tools"
            : "Codex on this computer";
  element("local-route-current-label").textContent = routeLabel;
  const endpointFields = element("endpoint-fields");
  const portInput = element("local-port");
  if (!n8nTarget) {
    portInput.value = grokBuild ? "14502" : codexChat ? "14501" : "14500";
    if (portInput.getAttribute("aria-invalid") === "true") clearError();
  }
  endpointFields.hidden = n8nTarget || stack;
  portInput.disabled = n8nTarget || stack;
  portInput.required = !n8nTarget && !stack;
  element("n8n-sidecar-fields").hidden = !n8nTarget;
  element("detected-local-integration-management").hidden =
    n8nSuperGrok || claude || localModel || state.n8nContainers.length === 0;
  element("n8n-stack-fields").hidden = !stack;
  element("n8n-stack-secrets").hidden = true;
  element("local-model-selector").hidden = !localModel;
  element("local-model-id").disabled = !localModel;
  for (const id of ["n8n-stack-port", "n8n-stack-timezone", "n8n-stack-assistant-mode"]) {
    element(id).disabled = !stack;
    element(id).required = stack;
  }
  element("n8n-stack-public-access").disabled = !stack;
  updateStackPublicAccess();
  for (const id of ["ngrok-authtoken", "ngrok-basic-auth-username", "ngrok-basic-auth-password"]) {
    element(id).disabled = true;
    element(id).required = false;
    element(id).value = "";
  }
  element("n8n-sidecar-oauth").hidden = !sidecar;
  element("n8n-sidecar-scope").hidden = !sidecar;
  element("supergrok-n8n-reminder").hidden = !n8nSuperGrok;
  element("n8n-assistant-options").hidden = !assistant;
  element("n8n-assistant-searxng-edit").hidden = !assistant;
  if (!stack) {
    element("boundary-title").textContent = n8nTarget ? "Docker network only" : "This computer only";
    element("boundary-detail").textContent = n8nTarget
      ? "No host port is published. Only the selected n8n Docker network can reach these services."
      : "The selected port is published on 127.0.0.1 only, not your network or the internet.";
  }
  // The ChatGPT account card and the rail safety note already state the sidecar's sign-in,
  // transfer and one-time key facts, so its guidance would only repeat them.
  element("target-guidance").hidden = sidecar;
  element("target-guidance-title").textContent = stack
    ? "Creates a separate n8n"
    : localModel ? "Runs a model with no sign-in"
    : claude ? "Sign in to Claude in your terminal"
    : n8nSuperGrok ? "Uses official Grok CLI sign-in"
    : assistant ? "Adds Assistant tools"
    : grokBuild ? "Uses official Grok CLI sign-in"
    : "Uses a separate Relmio SIWC sign-in";
  element("target-guidance-detail").textContent = stack
    ? "Existing n8n is not changed. Code Sandbox, if selected, uses a privileged host-root-equivalent runner. After setup, you can add ChatGPT plan, a local model and more to this n8n."
    : localModel ? "No host port. Other containers on the selected network can reach the model API, which has no login. Relmio checks memory and disk, then downloads into an owned cache. No cloud fallback."
    : claude ? "Adds only a private, text-only companion on the selected Docker network. After install, sign in in your own terminal. This browser never asks for a Claude login or paste code."
    : n8nSuperGrok ? "Adds only a private sidecar. Run relmio grok login --n8n after install. This browser does not ask for a provider token."
    : assistant ? "Code Sandbox is included. SearXNG is optional and off by default. The runner is privileged and host-root equivalent. For production, n8n recommends its sandbox service with Sysbox runners on infrastructure you control, or Daytona if a third party may process workflow data. The sandbox key is shown once. Set model credentials in n8n."
    : grokBuild ? "Private Chat Completions for local apps. Official Grok sign-in uses its own session. Clients use a separate Relmio key."
    : codexChat ? "Exposes POST /chat for a trusted local backend. The selected account's verified SIWC plan is used through public Responses; no browser CORS."
    : "Relays Codex App Server JSON-RPC over WebSocket for a trusted native client, using the selected SIWC plan and public Responses. Browsers cannot connect directly.";
  if ((codexChat || state.target === "codex-chatgpt") &&
      !element("configure-stage").hidden) siwc.load().catch(showError);
  if (n8nTarget && state.n8nDiscoveryLoaded && !state.suppressTargetRefresh) preselectManagedN8n();
  if (n8nTarget && !state.suppressTargetRefresh) refreshSelectedN8nContext().catch(showError);
  updateReviewAvailability();
}

function appendPolicyNotice(container, heading, detail) {
  const strong = document.createElement("strong");
  const paragraph = document.createElement("p");
  strong.textContent = heading;
  paragraph.textContent = detail;
  container.replaceChildren(strong, paragraph);
}

function replaceListItems(container, items) {
  container.replaceChildren(
    ...items.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }),
  );
}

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

function renderPlan(plan) {
  const grokBuild = isGrokBuild(plan.target);
  const n8nSuperGrok = isN8nSuperGrok(plan.target);
  const claude = isN8nClaude(plan.target);
  for (const id of ["review-claude-models-row", "review-claude-version-row", "review-claude-sha-row", "claude-review-settings"]) {
    element(id).hidden = !claude;
  }
  element("claude-review-continue").disabled = true;
  if (claude) {
    for (const input of document.querySelectorAll("[data-claude-review]")) input.checked = false;
    element("review-claude-models").textContent = plan.models.join(", ");
    for (const id of ["claude-review-version", "review-claude-version"]) element(id).textContent = `${plan.version} (${plan.arch})`;
    for (const id of ["claude-review-sha", "review-claude-sha"]) element(id).textContent = plan.executableSha256;
  }
  showReviewStage(claude ? "approval" : "plan", { focus: false });
  const localModel = isN8nLocalModel(plan.target);
  const codexChat = isCodexChat(plan.target);
  const sidecar = isN8nSidecar(plan.target);
  const assistant = isN8nAssistant(plan.target);
  const stack = isN8nStack(plan.target);
  const n8nTarget = isN8nDockerTarget(plan.target);
  const managedN8n = n8nTarget && selectedManagedStack()?.n8nContainerName === plan.n8nContainerName;
  const chatgpt = sidecar || codexChat || plan.target === "codex-chatgpt";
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
  element("review-siwc-account-row").hidden = !chatgpt;
  element("review-siwc-usage").hidden = !chatgpt;
  element("review-siwc-account").textContent = chatgpt
    ? `${account.label}${account.email ? ` (${account.email})` : ""} · ${account.registrationId.slice(-8)}`
    : "";
  element("local-migration-consent-row").hidden = !migrating;
  element("local-migration-consent").checked = false;
  element("local-replacement-consent-row").hidden = !replacing;
  element("local-replacement-consent").checked = false;
  element("local-install-images-row").hidden = !sidecar;
  element("local-install-images-disclosure").open = false;
  element("local-install-images-confirm").checked = false;
  element("review-provider-context").textContent = localModel
    ? "Local model · Chat Completions"
    : claude ? "Claude for n8n · Experimental · Chat Completions"
    : n8nSuperGrok
    ? "SuperGrok for n8n · Chat Completions"
    : sidecar
      ? "n8n with ChatGPT sign-in · Responses API on"
      : grokBuild
        ? "Grok on this computer · sign-in after install"
        : stack
          ? "New n8n · separate from existing n8n"
          : assistant
            ? "Assistant tools · you set the model in n8n"
            : "Codex on this computer";
  element("review-endpoint-label").textContent = stack ? "Local n8n URL" : assistant ? "Support services" : "Endpoint";
  element("review-endpoint").textContent = stack ? plan.localUrl : assistant ? (plan.includeSearxng ? "Code Sandbox + SearXNG" : "Code Sandbox only") : plan.endpoint;
  element("review-protocol").textContent = localModel ? "Chat Completions /v1 inside Docker" : stack ? plan.publicAccess === "ngrok" ? "New local n8n with ngrok Basic Auth" : "Private local n8n" : sidecar ? "OpenAI-compatible /v1 inside Docker" : n8nSuperGrok ? "Chat Completions /v1 inside Docker" : assistant ? "n8n Assistant companion services" : grokBuild ? "SuperGrok Chat Completions: /v1/chat/completions" : codexChat ? "Relmio POST /chat" : "Codex App Server JSON-RPC over WebSocket";
  element("review-auth").textContent = localModel ? "None. n8n's API key is an ignored placeholder." : stack ? plan.publicAccess === "ngrok" ? "ngrok token plus Basic Auth, entered only at install" : "Local n8n owner account" : sidecar ? "Verified Relmio SIWC registration; one-time Relmio key is separate" : n8nSuperGrok ? "Official Grok CLI sign-in; Relmio key shown once" : assistant ? "Model credential is set in n8n, not here" : grokBuild ? "Official Grok CLI sign-in" : "Verified Relmio SIWC registration, with separately granted ChatGPT plan use";
  if (claude) {
    element("review-protocol").textContent = "Text-only Chat Completions inside Docker";
    element("review-auth").textContent = "Official terminal sign-in; separate one-time Relmio key";
  }
  element("review-browser-row").hidden = n8nTarget || stack;
  element("review-browser").textContent = codexChat ? "No. Trusted local backends and development servers only" : "No. Trusted native local clients only";
  element("review-origins-row").hidden = true;
  for (const id of ["review-n8n-row", "review-network-row", "review-publication-row"]) element(id).hidden = !n8nTarget;
  element("review-n8n").textContent = n8nTarget ? plan.n8nContainerName : "";
  element("review-network").textContent = n8nTarget ? plan.networkName : "";
  element("review-publication").textContent = n8nTarget ? "None" : "";
  element("review-public-url-row").hidden = !stack || plan.publicAccess !== "ngrok";
  element("review-assistant-mode-row").hidden = !stack;
  element("review-public-url").textContent = stack ? plan.ngrokPublicUrl ?? "" : "";
  element("review-assistant-mode").textContent = stack ? assistantModeLabel(plan.assistantMode) : "";
  element("review-timezone-row").hidden = !stack;
  element("review-timezone").textContent = stack ? plan.timezone : "";
  const loopbackExposure = (stack || !n8nTarget) && (state.loopbackExposure === true || state.loopbackExposure === null);
  element("review-loopback-warning").hidden = !loopbackExposure;
  element("review-loopback-warning-known").hidden = state.loopbackExposure !== true;
  element("review-loopback-warning-unknown").hidden = state.loopbackExposure !== null;
  element("review-path").textContent = n8nSuperGrok
    ? "~/.relmio/local/n8n-supergrok-oauth"
    : plan.managedPath ?? "Managed by Relmio";
  for (const id of ["review-model-row", "review-model-budget-row", "review-model-disk-row", "review-model-host-row", "local-model-review-details"]) {
    element(id).hidden = !localModel;
  }
  if (localModel) {
    validateLocalModelPlan(plan);
    element("local-model-review-id").textContent = plan.modelId;
    element("local-model-review-budget").textContent = `${modelGigabytes(plan.memoryBytes)} memory, ${plan.cpus} CPUs`;
    element("local-model-review-disk").textContent = `${modelGigabytes(plan.expectedDownloadBytes)} download; needs ${modelGigabytes(plan.requiredDiskBytes)} free disk`;
    element("local-model-review-host").textContent = `${modelGigabytes(plan.hostResources.memoryBytes)} memory, ${plan.hostResources.cpus} CPUs, ${modelGigabytes(plan.hostResources.diskAvailableBytes)} free disk`;
    element("local-model-review-digest").textContent = plan.approvedModelDigest;
    element("local-model-review-context").textContent = `${plan.contextTokens} tokens`;
    element("local-model-review-reserve").textContent = `${modelGigabytes(plan.reservedMemoryBytes)} for the OS, n8n and helper`;
    element("local-model-review-runtime").textContent = plan.runtimeImage;
  }
  if (stack) {
    const publicLink = plan.publicAccess === "ngrok";
    for (const id of ["review-n8n-row", "review-network-row", "review-publication-row"]) element(id).hidden = true;
    const privateLabel = loopbackExposure ? "No public URL." : "Private to this computer. No public URL.";
    replaceListItems(element("review-will"), ["Create a new Relmio-owned n8n stack at the shown path.", `Bind n8n to ${plan.localUrl} on ${loopbackExposure ? "127.0.0.1" : "this computer only"}.`, ...(publicLink ? [`Open ${plan.ngrokPublicUrl} only through ngrok with required Basic Auth.`] : [privateLabel]), `Install the selected Assistant mode: ${assistantModeLabel(plan.assistantMode)}.`]);
    replaceListItems(element("review-will-not"), ["Find, edit, restart, stop, recreate, or reuse any existing n8n.", "Configure direct publication of the n8n port on your network or the internet.", ...(publicLink ? ["Show the ngrok token, Basic Auth password, or generated n8n encryption key."] : ["Create a public URL."]), "Add the ChatGPT bridge. Choose that later as a separate option."]);
    element("install-confirm-copy").textContent = publicLink
      ? "I reviewed this exact plan and authorize Relmio to create a new owned n8n stack and a public ngrok URL that requires Basic Auth. Existing n8n stays untouched."
      : "I reviewed this exact plan and authorize Relmio to create an n8n stack with no public URL. Existing n8n stays untouched.";
    appendPolicyNotice(element("review-policy"), publicLink ? "Public link needs Basic Auth" : privateLabel, `${publicLink ? "The ngrok token and Basic Auth are entered only after this review. " : ""}Code Sandbox, if selected, uses a privileged host-root-equivalent runner. For production, n8n recommends its sandbox service with Sysbox runners on infrastructure you control, or Daytona if a third party may process workflow data.`);
  } else if (sidecar) {
    replaceListItems(element("review-will"), [
      ...(migrating ? ["Stop only the exact old Relmio sidecar. Keep its old auth volume offline."] :
        replacing ? ["Replace only the signed-out owned sidecar. Keep its old account mapping and history offline."] : []),
      "Transfer one selected, independently authorized registration to a new user-controlled sidecar.",
      "Join the reviewed Docker network and expose port 10531 inside it only.",
      managedN8n ? "Try to add the OpenAI credential to the Relmio-created n8n. If that fails, show the one-time key for manual setup." : "Show a one-time Relmio key for you to enter in n8n.",
      "Let the sidecar keep daily request and token counts on this computer for 31 days, with no prompts or answers.",
    ]);
    replaceListItems(element("review-will-not"), [
      managedN8n ? "Rebuild, restart, stop, or recreate the selected n8n container." : "Edit, rebuild, restart, stop, or recreate the selected n8n container.",
      "Publish port 10531 on this computer or the internet.",
      "Import old Codex credentials or use a Platform API key.",
    ]);
    element("install-confirm-copy").textContent = `I approve this reviewed sidecar for ${account.label} on ${plan.networkName}. ${managedN8n ? "Relmio may add its credential to this n8n." : "n8n stays unchanged."} Background plan use needs separate consent.`;
    appendPolicyNotice(element("review-policy"), "Separate plan and Relmio key",
      managedN8n
        ? "The sidecar owns refresh. Relmio tries to save its Relmio key and base URL in this n8n's credential store. OpenAI tokens stay in the sidecar. Anyone allowed to use this credential can send requests through your sidecar. Use it only for your own approved workflows. Host administrators, Docker users and backups can access stored credentials."
        : migrating
          ? "The old bridge is stopped only after final approval. Its auth volume stays offline. Copy the new Relmio key into n8n yourself."
          : replacing
            ? "The old sidecar was signed out before this review. Its mapping stays offline; the new registration gets a separate token owner and Relmio key."
            : "The installed sidecar owns future refreshes. n8n uses the one-time Relmio key you enter yourself. A listed model does not prove a completed workflow.");
  } else if (localModel) {
    replaceListItems(element("review-will"), ["Start the pinned private model runtime on the selected n8n Docker network.", `Download ${plan.modelId} into its owned cache. The download can continue after you leave this page.`, "Check model identity and one bounded inference request before reporting ready. That check does not prove every workflow.", ...(managedN8n ? ["Add an OpenAI credential to the Relmio-created n8n."] : [])]);
    replaceListItems(element("review-will-not"), ["Read a ChatGPT credential or provider key. There is no cloud fallback.", managedN8n ? "Restart the selected n8n container or change its network." : "Change the selected n8n container or its network.", "Publish the model on a host port, tunnel, or your network."]);
    element("install-confirm-copy").textContent = `I reviewed the measured Docker limits and authorize install and download of ${plan.modelId} into the owned cache.${managedN8n ? " Relmio may add its credential to this n8n." : ""} Other containers on this network can reach the model API. It has no login.`;
    appendPolicyNotice(element("review-policy"), "Private network, no login on the model API", "Other containers on the selected network can reach the runtime management API. A failed download keeps the cache. Deleting it later needs a separate confirmation. CPU answers can be slow. This does not install Assistant tools.");
  } else if (claude) {
    replaceListItems(element("review-will"), ["Build only the pinned Claude companion and private login volume.", "Join the selected Docker network without publishing any host port.", "Write approval only after final confirmation; approval expires within 7 days.", ...(managedN8n ? ["Add its OpenAI credential to this Relmio-created n8n."] : ["Show the Relmio key once for manual n8n setup."])]);
    replaceListItems(element("review-will-not"), ["Restart, rebuild, stop or recreate n8n.", "Read, copy or transmit your Claude login or paste code.", "Enable tools, Responses API, AI Agent or n8n AI Assistant."]);
    element("install-confirm-copy").textContent = `I approve this exact Claude companion and the four review answers.${managedN8n ? " Relmio may add its credential to this n8n." : " n8n stays unchanged."}`;
    // The rail carries the experimental notice once; the plan keeps the n8n limits in its own notice.
    element("review-policy").replaceChildren();
  } else if (n8nSuperGrok) {
    replaceListItems(element("review-will"), ["Create the new SuperGrok sidecar and its private session volume.", "Join the selected Docker network.", "Expose port 14502 only inside that network.", "Check local health. Provider sign-in and model discovery stay separate.", ...(managedN8n ? ["Add an OpenAI credential to the Relmio-created n8n."] : [])]);
    replaceListItems(element("review-will-not"), [managedN8n ? "Restart the selected n8n container or change its network." : "Change the selected n8n container or its network.", "Publish port 14502 on this computer, your network, ngrok, or the internet.", "Ask for, show, or store a SuperGrok provider token in this browser.", "Install Code Sandbox or SearXNG."]);
    element("install-confirm-copy").textContent = `I reviewed this exact plan and authorize Relmio to start its SuperGrok sidecar. ${managedN8n ? "Relmio may add its credential to this n8n." : "n8n stays unchanged."} No host port is published.`;
    appendPolicyNotice(element("review-policy"), "Private SuperGrok sidecar", `${managedN8n ? "Relmio tries to add its credential to this n8n. If it fails, copy the one-time key yourself." : "Enter the one-time Relmio key in n8n yourself."} Use http://n8n-supergrok:14502/v1 with Chat Completions. Run relmio grok login --n8n separately, then pick a fresh model. For workflow nodes, turn Use Responses API off and choose From list. For Assistant, enter a discovered model name. For Chat, turn Use Responses API off in Settings > Chat > OpenAI.`);
  } else if (assistant) {
    replaceListItems(element("review-will"), ["Create the Code Sandbox API, certificate initializer, and privileged Docker-in-Docker runner. The runner is host-root equivalent.", plan.includeSearxng ? "Create SearXNG with JSON search on the selected private network." : "Leave web search off. No SearXNG service, settings file, or URL is created.", "Join only the sandbox API and optional SearXNG to the selected Docker network.", "Check health and that no host port is published. A health check does not prove an n8n workflow."]);
    replaceListItems(element("review-will-not"), ["Change the selected n8n container or its network.", "Publish sandbox, runner, or SearXNG ports on this computer, your network, ngrok, or the internet.", "Store a model-provider credential for n8n.", "Apply the returned n8n settings or restart n8n for you."]);
    element("install-confirm-copy").textContent = "I reviewed this exact plan and authorize Relmio to start Code Sandbox with a privileged Docker-in-Docker runner, which is host-root equivalent, and the SearXNG option I chose. This is for local testing. Relmio will not change n8n or publish a companion port. For production, n8n recommends its sandbox service with Sysbox runners on infrastructure you control, or Daytona if a third party may process workflow data.";
    appendPolicyNotice(element("review-policy"), "Privileged companion; you update n8n", `Relmio installs Code Sandbox ${plan.includeSearxng ? "and private SearXNG" : "without web search"}. Copy the one-time sandbox key and returned ${plan.includeSearxng ? "URLs" : "URL"} into n8n yourself. Any restart is yours. For production, n8n recommends its sandbox service with Sysbox runners on infrastructure you control, or Daytona if a third party may process workflow data.`);
  } else if (grokBuild) {
    replaceListItems(element("review-will"), ["Build one Docker image for this connection.", "Publish the selected port on 127.0.0.1 only.", "Make a separate one-time Relmio key.", "Keep provider sign-in in a private Docker volume."]);
    replaceListItems(element("review-will-not"), ["Configure direct publication on your network or the internet.", "Turn provider sign-in into an API key.", "Change or restart n8n.", "Reuse an existing server deployment."]);
    element("install-confirm-copy").textContent = "I reviewed this exact plan and authorize Relmio to write its managed local files and start this container.";
    appendPolicyNotice(element("review-policy"), "Experimental SuperGrok integration", "Official Grok sign-in uses a fresh private session. Relmio exposes Chat Completions for local apps. It does not take API keys, imported tokens, or switch accounts for you.");
  } else {
    replaceListItems(element("review-will"), [
      ...(migrating ? ["Stop only the attested old Relmio Codex service. Keep its old credential and workspace volumes offline."] :
        replacing ? ["Replace only the signed-out owned Codex service. Keep its old account mapping and history offline."] : []),
      "Transfer one selected SIWC registration to a new Codex runtime.",
      "Bind a separate one-time Relmio key to the selected local port.",
      "Keep the previous account's conversation history separate.",
    ]);
    replaceListItems(element("review-will-not"), [
      "Publish the endpoint outside 127.0.0.1.",
      "Read personal Codex credentials or silently reuse the old account.",
      "Change or restart n8n.",
    ]);
    element("install-confirm-copy").textContent = `I approve this reviewed ${plan.target === "codex-chat" ? "Codex Chat Adapter" : "Codex App Server"} for ${account.label}. I will update my trusted client with the new one-time key.`;
    appendPolicyNotice(element("review-policy"), codexChat ? "Experimental Chat Adapter" : "Experimental Codex App Server",
      migrating
        ? "Legacy Codex volumes remain offline after the attested service stops. A new SIWC runtime and client key are created only after separate migration approval."
        : replacing
          ? "The old signed-out Codex state stays offline. The new registration owns a separate project, history and one-time Relmio key."
          : "Relmio supplies its own verified SIWC token to the Codex app-server child using public Responses. The Relmio key is separate from OAuth.");
  }
  if (plan.resumeRequired) {
    element("review-provider-context").textContent = `Resume ${plan.staging.installId.slice(0, 12)} · ${plan.staging.stage}`;
    replaceListItems(element("review-will"), ["Resume only this ownership-attested installation without deleting its files.",
      "Keep one refresh owner. If transfer completed, rotate the one-time Relmio key."]);
  }
}

// Claude reviews in two stages so each fits one screen, as on /claude-vps: the four owner
// answers first, then the plan with its final confirmation. Every other plan has one stage.
function showReviewStage(stage, { focus = true } = {}) {
  const approval = stage === "approval";
  element("claude-review").hidden = !approval;
  element("review-plan").hidden = approval;
  element("review-approval").hidden = approval;
  element("install-settings-button").hidden = approval;
  element("claude-review-continue").hidden = !approval;
  element("review-step-caption").textContent = approval ? "Step 2 of 4 · Owner review" : "Step 2 of 4 · Review";
  element("review-title").textContent = approval ? "Review Claude use" : "Review the plan";
  element("review-detail").textContent = approval
    ? "Review all four items yourself. Nothing has changed yet."
    : "Nothing has changed yet. Check this plan, then confirm.";
  if (focus) element("review-title").focus({ preventScroll: true });
}

function prepareInstallPanel() {
  const grokBuild = isGrokBuild(state.plan.target);
  const n8nSuperGrok = isN8nSuperGrok(state.plan.target);
  const localModel = isN8nLocalModel(state.plan.target);
  const codexChat = isCodexChat(state.plan.target);
  const sidecar = isN8nSidecar(state.plan.target);
  const assistant = isN8nAssistant(state.plan.target);
  const stack = isN8nStack(state.plan.target);
  const n8nTarget = sidecar || n8nSuperGrok || isN8nClaude(state.plan.target) || localModel || assistant || stack;
  // A fresh reviewed plan ends the unconfirmed-install state.
  state.installUnconfirmed = false;
  element("install-review-again").hidden = true;
  element("install-button").hidden = false;
  element("codex-install-warning").hidden = n8nTarget;
  element("local-background-consent-row").hidden = !sidecar;
  element("local-background-consent").checked = false;
  element("install-button").disabled = sidecar;
  element("sidecar-install-note").hidden = !sidecar;
  element("assistant-install-note").hidden = !assistant;
  element("n8n-stack-install-note").hidden = !stack || state.plan.publicAccess !== "ngrok";
  const publicLink = stack && state.plan.publicAccess === "ngrok";
  element("n8n-stack-secrets").hidden = !publicLink;
  for (const id of ["ngrok-authtoken", "ngrok-basic-auth-username", "ngrok-basic-auth-password"]) {
    element(id).required = publicLink;
    element(id).disabled = !publicLink;
    element(id).value = "";
    element(id).setCustomValidity("");
  }
  for (const id of ["generate-ngrok-basic-auth-password", "toggle-ngrok-basic-auth-password"]) element(id).disabled = !publicLink;
  resetBasicAuthPasswordVisibility();
  element("codex-install-warning-title").textContent = grokBuild ? "Relmio key for this endpoint" : codexChat ? "Relmio key for a trusted backend" : "High-trust Relmio key";
  element("codex-install-warning-detail").textContent = grokBuild
    ? "Use the one-time key only with this Relmio endpoint on 127.0.0.1. It is not a Platform API key. The official Grok CLI sign-in stays in its private runtime."
    : codexChat
      ? "This key authorizes chat through your signed-in Codex container. Keep it in a trusted local backend. Do not put it in browser code."
      : "Anyone with this key can control Codex in its container, act through your ChatGPT sign-in, and may recover that container's ChatGPT session. Treat it like your ChatGPT password. Give it only to a trusted local app.";
  element("install-intro").textContent = stack
    ? publicLink ? "Enter the ngrok token and Basic Auth for the reviewed public link." : "Create the reviewed private n8n on this computer."
    : sidecar
      ? "Relmio checks the selected n8n and the account again. Approve this account's background workflow use, then install only the reviewed sidecar."
      : n8nSuperGrok ? "Relmio checks the selected n8n again, then installs only its private SuperGrok sidecar."
        : assistant ? "Relmio checks n8n again, then installs only its Code Sandbox services and the SearXNG option you chose."
          : grokBuild ? "Relmio installs the reviewed SuperGrok runtime. Official sign-in happens afterward."
            : "Relmio transfers the selected SIWC registration to this owned Codex runtime. The one-time Relmio key is separate from ChatGPT sign-in.";
  setButtonLabel(element("install-button"), stack ? "Create new local n8n" : sidecar ? "Install private n8n bridge" : n8nSuperGrok ? "Install SuperGrok for n8n" : assistant ? "Install n8n Assistant tools" : grokBuild ? "Install SuperGrok integration" : codexChat ? "Install Codex Chat Adapter" : "Install Codex App Server");
  if (localModel) {
    element("install-intro").textContent = "Relmio checks Docker again, starts only the private runtime, and downloads the model in the background. Return here for verified readiness.";
    setButtonLabel(element("install-button"), "Install private local model");
  }
  if (isN8nClaude(state.plan.target)) {
    element("install-intro").textContent = "Install only the reviewed private Claude companion. Sign in afterward in your own terminal.";
    setButtonLabel(element("install-button"), "Install Claude for n8n");
  }
}

const ASSISTANT_SANDBOX_IMAGE =
  "ghcr.io/n8n-io/n8n-sandbox-service-sandbox:1.1.0@sha256:16f62fb90a4ce61ef74925f62ea76bb11eb2a5598888b7c0651100c7944ed2d8";
const ASSISTANT_N8N_SETTINGS_NOTE =
  "Copy only the returned settings below into n8n, then restart n8n yourself. Keep n8n's module settings as they are if the Assistant module is available (n8n 2.35 and later load it by default). If instance-ai is listed in N8N_DISABLED_MODULES, remove it there and restart n8n yourself.";

function hasExactAssistantSettings(value, expectedSettings) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const expectedNames = Object.keys(expectedSettings);
  return (
    Object.keys(value).length === expectedNames.length &&
    expectedNames.every(
      (name) =>
        Object.hasOwn(value, name) && value[name] === expectedSettings[name],
    )
  );
}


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
  if (state.localModelPollTimer !== null) window.clearTimeout(state.localModelPollTimer);
  state.localModelPollTimer = null;
  state.localModelGeneration += 1;
}

function renderLocalModelStatus(status) {
  validateLocalModelStatus(status);
  element("ready-n8n-recipe").hidden = true;
  const ready = status.status === "model-ready";
  const active = status.status === "downloading";
  const owned = ["partial", "runtime-ready", "downloading", "model-ready", "model-error"].includes(status.status);
  element("n8n-local-model-management").hidden = false;
  element("local-model-settings").hidden = !ready;
  element("local-model-review-retry").hidden = status.downloadUnavailable || !["partial", "runtime-ready", "model-error"].includes(status.status);
  element("local-model-review-remove").hidden = !owned || active;
  const messages = {
    absent: "No managed private model is installed.",
    unavailable: "Ownership could not be verified. No model settings or removal action are available.",
    partial: "Installation is incomplete or ownership is ambiguous. No model settings are available; inspect the local Docker state.",
    "runtime-ready": "The private runtime is ready, but model inference is not verified. Review a retry to download the model.",
    downloading: "Model acquisition or verification is still running. Do not configure n8n yet.",
    "model-ready": `Verified private inference for ${status.modelId}. Configure n8n using this model ID.`,
    "model-error": "The model transfer or inference verification failed. Review a retry or cache-deleting removal.",
  };
  element("local-model-state").textContent = status.runtimeWarning ?? messages[status.status];
  state.localModelReady = ready;
  const completion = ready ? "Ready" : active
    ? status.progress?.status === "verifying" ? "Verifying inference" : "Downloading model"
    : status.status === "runtime-ready" ? "Model pending" : "Needs attention";
  element("done-step-caption").textContent = `Step 4 of 4 · ${completion}`;
  element("success-mark").hidden = !ready || element("done-step-caption").hidden;
  element("done-title").textContent = ready ? "Private local model is ready"
    : active ? "Private model acquisition in progress" : "Private model needs attention";
  const detail = status.downloadUnavailable ? "The original model files cannot be downloaded again." : messages[status.status];
  element("done-detail").textContent = ready
    ? "Model settings are ready for n8n. Other containers on this network can reach the model API. It has no login."
    : detail;
  if (state.step === 4 && state.installedTarget === "n8n-local-model") setMessage(detail);
  element("local-model-progress").hidden = !active;
  element("local-model-progress").textContent = active
    ? status.progress?.completed !== null && status.progress?.completed !== undefined && status.progress?.total
      ? `${status.progress.status}: ${modelGigabytes(status.progress.completed)} / ${modelGigabytes(status.progress.total)} transferred.`
      : `${status.progress?.status === "verifying" ? "Verifying inference" : "Downloading model"}; exact progress is not available yet.`
    : "";
  element("local-model-url").textContent = ready ? status.endpoint : "";
  element("local-model-installed-id").textContent = ready ? status.modelId : "";
  if (ready) renderReadyRecipe("local-model");
  if (active) scheduleLocalModelPoll();
  else clearLocalModelPoll();
}

function scheduleLocalModelPoll(delay = 3_000) {
  if (state.localModelPollTimer !== null) return;
  const generation = state.localModelGeneration;
  state.localModelPollTimer = window.setTimeout(async () => {
    state.localModelPollTimer = null;
    if (generation !== state.localModelGeneration || element("n8n-local-model-management").hidden) return;
    // A hidden tab skips the request; the page ticks once when it shows again.
    if (document.hidden) {
      scheduleLocalModelPoll();
      return;
    }
    try {
      const status = await api("/api/local/model/operation");
      if (generation !== state.localModelGeneration || element("n8n-local-model-management").hidden) return;
      renderLocalModelStatus(status);
    } catch (error) {
      if (generation !== state.localModelGeneration) return;
      element("local-model-settings").hidden = true;
      element("local-model-review-retry").hidden = true;
      element("local-model-review-remove").hidden = true;
      element("local-model-state").textContent = "Model status could not be verified. Refresh to inspect it again.";
      showError(error);
    }
  }, delay);
}

async function refreshLocalModelStatus() {
  clearLocalModelPoll();
  invalidateLocalModelReview();
  element("local-model-settings").hidden = true;
  const generation = state.localModelGeneration;
  const status = await api("/api/local/model/status");
  if (generation !== state.localModelGeneration) return;
  renderLocalModelStatus(status);
}

async function reviewLocalModelAction(action) {
  clearError();
  invalidateLocalModelReview();
  const generation = state.localModelGeneration;
  try {
    const review = await api("/api/local/model/plan", {
      method: "POST",
      body: action === "remove" ? { action, removeModelData: true } : { action },
    });
    if (generation !== state.localModelGeneration) return;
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
    state.localModelReview = review;
    // The review hides the Ready settings and the Refresh/Review buttons; move focus off them.
    const settingsFocused = Boolean(document.activeElement?.closest("#local-model-settings, #n8n-local-model-management > .actions"));
    element("local-model-action-review").hidden = false;
    element("local-model-action-title").textContent = action === "remove" ? "Remove owned model and delete cache" : "Retry model acquisition";
    element("local-model-action-detail").textContent = `${action === "remove" ? "Stop only the owned runtime and permanently delete its downloaded weights." : "Retry the download and inference check."} Model: ${review.modelId}. Selected n8n: ${review.containerName}. Network: ${review.networkName}. Runtime budget: ${modelGigabytes(review.resourceBudget.memoryBytes)} RAM, ${review.resourceBudget.cpus} CPUs, ${review.resourceBudget.contextTokens} context tokens. n8n stays unchanged.`;
    element("local-model-cache-confirm-row").hidden = action !== "remove";
    if (settingsFocused) element("local-model-action-title").focus();
    const apply = element("local-model-apply");
    setButtonLabel(apply, action === "remove" ? "Remove model and cached weights" : "Retry model download");
    apply.classList.toggle("rm-button--danger", action === "remove");
  } catch (error) {
    invalidateLocalModelReview();
    showError(error);
  }
}

function updateLocalModelActionConfirmation() {
  const review = state.localModelReview;
  element("local-model-apply").disabled = !review || !element("local-model-action-confirm").checked ||
    (review.action === "remove" && !element("local-model-cache-confirm").checked);
}

function renderInstalledSiwcModels(models, account, result = { readiness: "verified", runtimeState: "running" }) {
  const { readiness, catalogFailure, runtimeFailure, finalizationFailure, runtimeState } = result;
  const selector = element("installed-siwc-model");
  selector.replaceChildren();
  if (!Array.isArray(models)) throw new Error("The installed account model catalog is invalid.");
  for (const slug of models) {
    if (typeof slug !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u.test(slug)) {
      throw new Error("The installed account model catalog is invalid.");
    }
    const option = document.createElement("option");
    option.value = slug;
    option.textContent = state.catalogLabels.get(slug) ?? slug;
    selector.append(option);
  }
  const held = Boolean(finalizationFailure) || runtimeState !== "running";
  selector.disabled = models.length === 0 || held;
  state.installedSiwcModelLocked = selector.disabled;
  element("installed-siwc-models").hidden = false;
  element("installed-siwc-account").textContent =
    `${account.label}${account.email ? ` (${account.email})` : ""} · ${account.registrationId.slice(-8)}.`;
  element("installed-siwc-plan-badge").hidden = held || accountUiState(account) !== "plan-active";
  const failure = finalizationFailure ?? runtimeFailure ?? catalogFailure;
  const diagnostic = element("installed-siwc-model-diagnostic");
  diagnostic.textContent = failure ? siwcErrorText(siwcErrorFromResponse(failure, failure.status ?? 502)) : "";
  diagnostic.hidden = !failure;
  const status = element("installed-siwc-model-status");
  if (finalizationFailure) {
    status.textContent = "Finalization failed. Do not use the key yet.";
  } else if (runtimeState !== "running") {
    status.textContent = runtimeState === "stopped" ? "Service stopped. Do not send requests." : "Runtime unverified. Do not send requests.";
  } else if (readiness !== "verified") {
    status.textContent = failure?.recovery === "manage-usage"
      ? "Model check failed. Check your ChatGPT usage." : "Model check failed. Access is unverified.";
  } else {
    status.textContent = models.length ? "A listed model can still fail or hit a usage limit." : "No models listed. Access is unverified.";
  }
  element("installed-siwc-usage-recovery").hidden = failure?.recovery !== "manage-usage";
}

function renderN8nCredentialStatus(result) {
  const credential = result.n8nCredential;
  const status = element("n8n-credential-status");
  status.hidden = !credential;
  if (!credential) return;
  if (!["created", "updated", "failed"].includes(credential.state) ||
      typeof credential.name !== "string" || credential.name.length > 128) {
    throw new Error("The n8n credential result is invalid.");
  }
  const added = credential.state !== "failed";
  status.textContent = added
    ? `Added to n8n as "${credential.name}". In n8n, pick this credential in the OpenAI nodes.`
    : "Relmio could not confirm credential setup. Check n8n for the named credential before adding the key below manually.";
}

function renderInstallResult(result) {
  if (result?.target === "n8n-claude-oauth") { renderClaudeInstallResult(result); return; }
  if (isN8nLocalModel(result?.target)) {
    element("installed-siwc-models").hidden = true;
    element("installed-siwc-plan-badge").hidden = true;
    element("n8n-claude-management").hidden = true;
    renderLocalModelStatus(result);
    renderN8nCredentialStatus(result);
    state.installedTarget = result.target;
    element("n8n-stack-open").hidden = true;
    element("n8n-stack-addons").hidden = true;
    element("install-result-list").hidden = true;
    element("one-time-note").hidden = true;
    element("credential-rotation-note").hidden = true;
    element("client-warning").hidden = true;
    element("codex-production-warning").hidden = true;
    element("chat-tester").hidden = true;
    element("n8n-sidecar-removal").hidden = true;
    element("n8n-supergrok-removal").hidden = true;
    element("n8n-assistant-removal").hidden = true;
    element("n8n-stack-removal").hidden = true;
    element("n8n-stack-resume").hidden = true;
    renderFooterForTarget(result.target);
    element("done-provider-context").textContent = "Managed private model · n8n Chat Completions";
    return;
  }
  const sidecar = isN8nSidecar(result.target);
  const n8nSuperGrok = isN8nSuperGrok(result.target);
  const assistant = isN8nAssistant(result.target);
  const stack = isN8nStack(result.target);
  const n8nTarget = sidecar || n8nSuperGrok || assistant || stack;
  const endpoint = stack ? result.localUrl : result.endpoint;
  const endpointTargets = ["codex-chatgpt", "codex-chat", "xai-grok-build"];
  const assistantSettings = result?.n8nSettings;
  const expectedAssistantSettings = assistant
    ? {
        N8N_INSTANCE_AI_SANDBOX_ENABLED: "true",
        N8N_INSTANCE_AI_SANDBOX_PROVIDER: "n8n-sandbox",
        N8N_INSTANCE_AI_SANDBOX_IMAGE: ASSISTANT_SANDBOX_IMAGE,
        N8N_SANDBOX_SERVICE_URL: result.sandboxUrl,
        N8N_SANDBOX_SERVICE_API_KEY: result.sandboxApiKey,
        ...(result.includeSearxng
          ? { N8N_INSTANCE_AI_SEARXNG_URL: result.searxngUrl }
          : {}),
      }
    : null;
  const assistantResultValid =
    assistant &&
    result.protocol === "n8n-instance-ai-companion" &&
    result.endpoint === result.sandboxUrl &&
    /^http:\/\/relmio-ai-sandbox-[a-f0-9]{32}:8080$/u.test(
      result.sandboxUrl ?? "",
    ) &&
    /^[A-Za-z0-9_-]{43}$/u.test(result.sandboxApiKey ?? "") &&
    typeof result.includeSearxng === "boolean" &&
    (!result.includeSearxng ||
      /^http:\/\/relmio-ai-searxng-[a-f0-9]{32}:8080$/u.test(
        result.searxngUrl ?? "",
      )) &&
    (result.includeSearxng || !Object.hasOwn(result, "searxngUrl")) &&
    result.hostPublication === "none" &&
    result.privilegedRunner === true &&
    result.n8nConfigurationRequired === true &&
    result.credentialShownOnce === true &&
    result.deploymentMode === "installed" &&
    typeof result.networkName === "string" &&
    hasExactAssistantSettings(assistantSettings, expectedAssistantSettings);
  const n8nSuperGrokResultValid =
    n8nSuperGrok &&
    hasExactKeys(result, [
      "target",
      "endpoint",
      "baseUrl",
      "protocol",
      "networkName",
      "n8nContainerName",
      "hostPublication",
      "clientCredential",
      "credentialShownOnce",
      "deploymentMode",
      "models",
      ...(result.n8nCredential !== undefined ? ["n8nCredential"] : []),
    ]) &&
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
  if (
    (["codex-chatgpt", "codex-chat", "n8n-openai-oauth"].includes(result.target) &&
      !["verified", "unverified"].includes(result.readiness)) ||
    typeof endpoint !== "string" ||
    (!n8nTarget && typeof result.clientCredential !== "string") ||
    (!endpointTargets.includes(result.target) && !n8nTarget) ||
    (assistant && !assistantResultValid) ||
    (n8nSuperGrok && !n8nSuperGrokResultValid) ||
    (sidecar &&
      (result.endpoint !== "http://n8n-openai-oauth:10531/v1" ||
        (result.hostPublication !== "none" &&
          !(result.deploymentMode === "partial" && result.runtimeState === "unknown" &&
            result.hostPublication === "unknown")) ||
        typeof result.networkName !== "string" ||
        !["installed", "migrated", "replaced", "partial"].includes(result.deploymentMode) ||
        !/^[A-Za-z0-9_-]{32,256}$/u.test(result.clientCredential ?? "") ||
        result.credentialShownOnce !== true ||
        !Array.isArray(result.models) ||
        result.models.some((model) => typeof model !== "string" ||
          !/^[A-Za-z0-9_.:-]{1,128}$/u.test(model)) ||
        !result.account))
    || (stack &&
      (!isSafeLocalN8nUrl(result.localUrl) ||
        !["none", "ngrok"].includes(result.publicAccess) ||
        (result.publicAccess === "none" ? result.ngrokPublicUrl !== null
          : !/^https:\/\/[a-z0-9][a-z0-9.-]*\.[a-z0-9.-]+$/u.test(result.ngrokPublicUrl ?? "")) ||
        !isSafeDockerDisplayName(result.n8nContainerName) ||
        !isSafeDockerDisplayName(result.networkName) ||
        !/^relmio-local-n8n-[a-f0-9]{32}$/u.test(result.projectName ?? "") ||
        !Array.isArray(result.containerServices) ||
        !Array.isArray(result.networks) ||
        !["disabled", "sandbox", "sandbox-with-searxng"].includes(result.assistantMode) ||
        result.deploymentMode !== "new-disposable-stack"))
  ) {
    throw new Error("The local installer returned an unexpected response.");
  }
  element("n8n-claude-management").hidden = true;
  element("n8n-local-model-management").hidden = true;
  clearLocalModelPoll();

  returnKeyToReceipt();
  element("ready-install-details").open = !["n8n-openai-oauth", "n8n-supergrok-oauth"].includes(result?.target);
  const grokBuild = isGrokBuild(result.target);
  const codexChat = isCodexChat(result.target);
  element("done-provider-context").textContent = n8nSuperGrok
    ? "SuperGrok · local n8n companion · finish official sign-in before use"
    : sidecar
      ? "ChatGPT · private n8n companion"
      : grokBuild
        ? "SuperGrok · local endpoint · complete official sign-in before use"
        : stack
          ? "Local n8n · owned stack"
          : assistant
            ? "Local n8n Assistant tools · n8n configuration remains yours"
            : "ChatGPT/Codex · local endpoint";
  state.installedTarget = result.target;
  if (stack) {
    state.installedStack = result;
    state.n8nDiscoveryLoaded = false;
    element("n8n-stack-open").hidden = false;
    element("n8n-stack-open-link").href = result.localUrl;
    element("n8n-stack-addons").hidden = false;
    for (const button of document.querySelectorAll("[data-stack-addon]")) {
      button.hidden = button.dataset.stackAddon === "n8n-ai-assistant" && result.assistantMode !== "disabled";
    }
  } else {
    element("n8n-stack-open").hidden = true;
    element("n8n-stack-addons").hidden = true;
  }
  element("install-result-list").hidden = false;
  element("client-warning").hidden = false;
  element("n8n-sidecar-removal").hidden =
    !sidecar || result.legacyRetained === true || result.oldHistoryRetained === true;
  element("n8n-supergrok-removal").hidden = !n8nSuperGrok;
  element("n8n-assistant-removal").hidden = !assistant;
  element("n8n-stack-removal").hidden = !stack;
  if (stack) element("n8n-stack-removal-disclosure").open = false;
  element("n8n-stack-resume").hidden = true;
  element("remove-bridge-confirm").checked = false;
  element("remove-bridge-confirm").disabled = false;
  element("remove-bridge-button").disabled = true;
  element("remove-bridge-status").textContent =
    "The bridge remains installed until this separate confirmation is checked.";
  element("remove-supergrok-confirm").checked = false;
  element("remove-supergrok-confirm").disabled = !n8nSuperGrok;
  element("remove-supergrok-button").disabled = true;
  element("remove-supergrok-status").textContent =
    "The sidecar remains installed until this separate confirmation is checked.";
  element("remove-assistant-confirm").checked = false;
  element("remove-assistant-confirm").disabled = false;
  element("remove-assistant-button").disabled = true;
  element("remove-assistant-status").textContent =
    "The companion stack remains installed until this separate confirmation is checked.";
  element("remove-n8n-stack-confirm").checked = false;
  element("remove-n8n-stack-confirm").disabled = false;
  element("remove-n8n-stack-button").disabled = true;
  element("remove-n8n-stack-status").textContent =
    "The owned stack remains installed until this separate confirmation is checked.";
  element("result-endpoint-row").hidden = false;
  element("result-endpoint-label").textContent = stack
    ? "Local n8n URL"
    : assistant
    ? "Sandbox Service URL"
    : "Endpoint";
  element("result-endpoint").textContent = endpoint;
  element("one-time-note").hidden = stack;
  element("one-time-note-title").textContent = assistant
    ? "Copy this sandbox key now"
    : n8nSuperGrok
      ? "Copy this Relmio key now"
      : "Copy before leaving";
  element("one-time-note-detail").textContent = assistant
    ? "Relmio shows it only once. Save it before you leave."
    : n8nSuperGrok
      ? "Shown once. Relmio cannot recover it after you leave."
      : "Shown once. Relmio cannot recover it.";
  element("credential-rotation-note").hidden = n8nTarget;
  element("result-credential-row").hidden = n8nTarget && !sidecar && !n8nSuperGrok;
  element("result-credential-label").textContent = "Relmio key";
  element("result-credential").textContent = !n8nTarget || sidecar || n8nSuperGrok
    ? result.clientCredential : "";
  for (const id of [
    "result-n8n-row",
    "result-network-row",
    "result-publication-row",
    "result-deployment-row",
  ]) {
    element(id).hidden = !n8nTarget;
  }
  element("result-deployment-row").hidden = !n8nTarget || stack;
  element("result-n8n").textContent = n8nTarget
    ? result.n8nContainerName ?? state.plan?.n8nContainerName ?? "Selected n8n container"
    : "";
  element("result-network").textContent = n8nTarget ? result.networkName : "";
  element("result-publication").textContent = stack
    ? result.hostPublication
    : sidecar ? result.hostPublication : n8nTarget ? "None" : "";
  element("result-deployment").textContent = n8nTarget && !stack ? result.deploymentMode : "";
  element("result-public-url-row").hidden = !stack || result.publicAccess !== "ngrok";
  element("result-assistant-mode-row").hidden = !stack;
  element("result-public-url").textContent = stack ? result.ngrokPublicUrl ?? "" : "";
  element("result-assistant-mode").textContent = stack
    ? assistantModeLabel(result.assistantMode)
    : "";
  element("result-sandbox-key-row").hidden = !assistant;
  element("result-searxng-row").hidden = !assistant;
  element("copy-searxng-button").hidden =
    !assistant || result.includeSearxng !== true;
  element("result-n8n-settings-row").hidden = !assistant;
  element("result-sandbox-key").textContent = assistant
    ? result.sandboxApiKey
    : "";
  element("result-searxng").textContent = assistant
    ? result.includeSearxng
      ? result.searxngUrl
      : "Not installed"
    : "";
  element("result-n8n-settings").textContent = assistant
    ? Object.entries(assistantSettings)
      .map(([name, value]) => `${name}=${value}`)
      .join("\n")
    : "";
  element("codex-production-warning").hidden = grokBuild || n8nTarget;
  const siwcTarget = sidecar || result.target === "codex-chatgpt" || codexChat;
  const runtimeUncertain = siwcTarget && result.runtimeState !== "running";
  const holdKey = Boolean(result.finalizationFailure) || runtimeUncertain;
  element("chat-tester").hidden = n8nTarget || !codexChat || holdKey;
  if (codexChat && !state.chatTester.keyId) {
    element("chat-tester-endpoint").value = result.endpoint;
  }
  element("codex-production-warning-title").textContent = codexChat
    ? "Experimental Chat Adapter"
    : "Experimental WebSocket";
  element("codex-production-warning-detail").textContent = codexChat
    ? "It uses POST /chat, has no browser CORS, and is not OpenAI /v1."
    : "Not for production.";
  element("done-title").textContent = result.finalizationFailure
    ? "Installation needs finalization"
    : runtimeUncertain
    ? "Installation owns the account; runtime needs inspection"
    : siwcTarget && result.readiness !== "verified"
      ? "Installed; model check unverified"
      : stack ? "New local n8n is ready"
        : sidecar ? "Private n8n sidecar is installed"
          : n8nSuperGrok ? "SuperGrok for n8n is ready"
            : assistant ? "Assistant tools are ready"
              : grokBuild ? "SuperGrok endpoint is installed"
                : codexChat ? "Codex Chat Adapter is installed"
                  : "Codex App Server is installed";
  // A finalization failure or an unverified runtime holds the one-time key: save it, but
  // never tell the person to use it yet.
  element("done-detail").textContent = result.finalizationFailure
    ? "Save the one-time key now. Do not use it until finalization is resolved."
    : runtimeUncertain
      ? "Save the one-time key now. Do not use it until the installed service is inspected."
      : stack
        ? result.publicAccess === "ngrok" ? "Open n8n here. Check the public URL requires Basic Auth in a private window." : "This n8n runs only on this computer."
        : sidecar
          ? "The installed sidecar owns this ChatGPT session."
          : n8nSuperGrok
            ? "Run relmio grok login --n8n in a terminal before first use."
            : assistant ? "Relmio did not change or restart n8n."
              : grokBuild ? "Use the endpoint and one-time Relmio key. Finish the official Grok CLI sign-in before sending a request."
                : "The selected ChatGPT plan registration is owned by this Codex installation. Copy the one-time Relmio key into your trusted client.";
  const keyUse = sidecar ? "you enter the key in n8n" : "a client uses this key";
  appendPolicyNotice(
    element("client-warning"),
    holdKey
      ? "Do not use this key yet"
      : stack
        ? result.publicAccess === "ngrok" ? "Public link needs Basic Auth" : "Private to this computer"
        : sidecar
          ? "Turn Responses API on in n8n"
          : n8nSuperGrok
            ? "Selected n8n only"
            : assistant
              ? "You update n8n"
              : grokBuild
                ? "Trusted local apps"
                : codexChat
                  ? "Trusted local backends only"
                  : "Trusted local apps only",
    result.finalizationFailure
      ? `The installation owns the account, but finalization did not finish. Review the installed target again before ${keyUse}.`
      : runtimeUncertain
        ? `The installation owns the account, but its runtime${result.hostPublication === "unknown" ? " and host publication" : ""} could not be verified. Inspect the owned service before ${keyUse}.`
        : stack
          ? result.publicAccess === "ngrok"
            ? "Open the public URL in a private window first. It must stay blocked until Basic Auth succeeds. Export workflows before removing this stack."
            : "No public URL or ngrok service was created. Export workflows before removing this stack."
          : sidecar
            ? "No Code Sandbox or SearXNG is installed with this bridge."
            : n8nSuperGrok
              ? "No host port is published. Finish Grok sign-in before running a workflow. Sign out with relmio grok logout --n8n."
              : assistant
                ? `${ASSISTANT_N8N_SETTINGS_NOTE} ${result.includeSearxng ? "Code Sandbox and SearXNG were checked." : "Code Sandbox was checked. SearXNG was not installed."} No host port is published. The runner is privileged and host-root equivalent. For production, n8n recommends its sandbox service with Sysbox runners on infrastructure you control, or Daytona if a third party may process workflow data.`
                : grokBuild
                  ? "Use the one-time key only with this Relmio endpoint. Sign-in stays in its private runtime. This binds to 127.0.0.1. A private Docker connection for n8n is a separate reviewed setup."
                  : codexChat
                    ? "Use this key only as a Bearer token from a trusted local backend. It is not a Platform API key."
                    : "This key is not a Platform API key. Treat it like your ChatGPT password. The client can control the container and may recover its ChatGPT session. It must speak Codex App Server JSON-RPC over WebSocket.",
  );
  // Setup facts are secondary once healthy n8n settings are shown. Held-key
  // warnings stay beside the key, outside the installation disclosure.
  element((sidecar || n8nSuperGrok) && !holdKey
    ? "ready-install-notes" : "ready-safety-list").append(element("client-warning"));
  if (siwcTarget) {
    const account = normalizeSiwcAccount(result.account);
    renderInstalledSiwcModels(result.models, account, result);
    renderInstalledSiwcOwner({ target: result.target, state: holdKey ? "partial" : "healthy",
      listed: result.readiness === "verified" ? result.models.length : null,
      snapshot: { endpoint, registrationId: account.registrationId,
        migrationRequired: false, auth: { configured: !holdKey && account.planEnabled, account } } });
    // Session changes are a secondary task on the Ready step.
    element("local-siwc-owner").open = false;
  } else {
    element("installed-siwc-models").hidden = true;
    element("installed-siwc-plan-badge").hidden = true;
    element("local-siwc-owner").hidden = true;
    element("installed-usage").hidden = true;
  }
  renderN8nCredentialStatus(result);
  if (sidecar || n8nSuperGrok) {
    element("recipe-model").textContent = result.models[0] ?? "";
    renderReadyRecipe(sidecar ? "chatgpt" : "supergrok");
    element("ready-n8n-recipe").toggleAttribute("data-key-held", holdKey);
    element("result-endpoint-row").hidden = true;
    element("result-credential-row").hidden = true;
  }
}

// An n8n recipe borrows the page's one key element. This puts the key back into
// its own row, in an open disclosure, and hides the recipe that held it.
function returnKeyToReceipt() {
  element("result-credential-row").querySelector("dd").prepend(element("result-credential"));
  element("ready-install-details").open = true;
  element("ready-n8n-recipe").hidden = true;
}

function setChatTesterStatus(text) {
  element("chat-tester-status").textContent = text;
}

function chatTesterStatusMessage(phase) {
  if (phase === "Sending") return "Sending the message to the local adapter.";
  if (phase === "Connecting") return "Connecting to the local adapter.";
  if (phase === "Waiting") return "The local adapter is preparing a response.";
  if (phase === "Streaming") return "The local adapter is responding.";
  if (phase === "Complete") return "Response complete. Continue this conversation or forget the tester.";
  if (phase === "Stopping") return "Stopping the local adapter response.";
  if (phase === "Stopped") return "Response stopped. Text already received remains visible.";
  if (phase === "Failed") return "Response failed. Review the error and retry when ready.";
  return "Secure the local Relmio key to begin.";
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
      setChatTesterStatus("The tester is cleared. Secure a credential to begin again.");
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
      setChatTesterStatus("The browser tester was cleared. The Relmio key will expire shortly.");
    }
  }
}


const delay = (milliseconds) =>
  new Promise((resolve) => window.setTimeout(resolve, milliseconds));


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

element("target-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = element("review-button");
  if (setBusy(button, true, "Preparing plan…") === false) return;
  clearError();
  invalidatePlan();
  try {
    const sidecar = isN8nSidecar(state.target);
    const n8nSuperGrok = isN8nSuperGrok(state.target);
    const assistant = isN8nAssistant(state.target);
    const stack = isN8nStack(state.target);
    const n8nTarget = isN8nDockerTarget(state.target);
    if (
      n8nTarget &&
      ((sidecar && !state.n8nOAuthExists) ||
        element("n8n-container").value === "" ||
        element("n8n-network").value === "")
    ) {
      throw new Error(
        n8nSuperGrok || assistant || isN8nLocalModel(state.target)
          ? "Choose a running n8n container and shared Docker network."
          : "Choose a running n8n container and shared Docker network, then complete local ChatGPT sign-in.",
      );
    }
    if (assistantAlreadyInstalled()) {
      throw new Error("This n8n already has Assistant tools from its setup.");
    }
    if (sidecar || isCodexChat(state.target) || state.target === "codex-chatgpt") {
      const models = await siwc.catalog();
      if (!models.length) throw new Error("No models are listed for this selected ChatGPT account.");
      state.catalogLabels = new Map(models.map(({ slug, display_name }) => [slug, display_name]));
    }
    const result = await api("/api/local/plan", {
      method: "POST",
      body: stack
        ? {
            target: state.target,
            publicAccess: stackUsesNgrok() ? "ngrok" : "none",
            ...(stackUsesNgrok() ? { ngrokHostname: element("ngrok-hostname").value } : {}),
            n8nPort: element("n8n-stack-port").value,
            timezone: element("n8n-stack-timezone").value,
            assistantMode: element("n8n-stack-assistant-mode").value,
          }
        : n8nTarget
        ? {
            target: state.target,
            n8nContainerId: element("n8n-container").value,
            dockerNetworkId: element("n8n-network").value,
            ...(isN8nLocalModel(state.target) ? { modelId: element("local-model-id").value } : {}),
            ...(isN8nClaude(state.target) ? { models: readClaudeModels() } : {}),
            ...(assistant
              ? {
                  includeSearxng: element("include-local-searxng").checked,
                }
              : {}),
          }
        : {
            target: state.target,
            port: element("local-port").value,
          },
    });
    if (
      typeof result.planId !== "string" ||
      !result.plan ||
      typeof result.plan !== "object" ||
      Array.isArray(result.plan)
    ) {
      throw new Error("The local wizard returned an unexpected plan.");
    }
    state.planId = result.planId;
    state.plan = result.plan;
    renderPlan(result.plan);
    showStep(2);
    setMessage(
      isN8nLocalModel(state.target)
        ? "Review the model identity, measured Docker resources and private-network risks. Nothing has been written yet."
        : stack
          ? `Review the exact new owned n8n plan. ${stackUsesNgrok() ? "Nothing has been written or exposed yet." : "No public URL will be created."}`
          : n8nTarget
            ? "Review the exact Docker-network-only plan. Nothing has been written yet."
            : "Review the exact loopback plan. Nothing has been written yet.",
    );
  } catch (error) {
    showError(error);
  } finally {
    setBusy(button, false);
  }
});

for (const button of document.querySelectorAll("[data-stack-addon]")) {
  button.addEventListener("click", async () => {
    const stack = state.installedStack;
    if (!stack || state.operationBusy) return;
    if (button.dataset.stackAddon === "n8n-ai-assistant" && stack.assistantMode !== "disabled") return;
    clearError();
    element("result-credential").textContent = "";
    state.stackAddonPrefill = stack;
    state.n8nDiscoveryLoaded = false;
    state.suppressTargetRefresh = true;
    try {
      selectN8nManagementTarget(button.dataset.stackAddon);
    } finally {
      state.suppressTargetRefresh = false;
    }
    updateN8nChoiceVisibility();
    showStep(1);
    showSetupStage("configure");
    try {
      await refreshSelectedN8nContext();
      const selected = state.n8nContainers.find(({ containerId }) =>
        containerId === element("n8n-container").value);
      const network = selected?.networks.find(({ dockerNetworkId }) =>
        dockerNetworkId === element("n8n-network").value);
      const matches = state.n8nDiscoveryLoaded &&
        selected?.managedStack === true && selected.containerName === stack.n8nContainerName &&
        network?.networkName === stack.networkName;
      updateN8nChoiceVisibility(matches);
      if (!matches) showSetupStage("choose");
    } catch (error) {
      showSetupStage("choose");
      showError(error);
    }
  });
}

for (const input of document.querySelectorAll('input[name="target"]')) {
  input.addEventListener("change", () => {
    state.stackAddonPrefill = null;
    updateN8nChoiceVisibility();
    element("n8n-container").value = "";
    element("n8n-network").value = "";
    renderTarget();
  });
}

// The browser rejects step 1 fields (such as a port below 1024) before submit.
// Like the native bubble it replaces, the visible error reports the first
// rejected field and is linked to it; editing that field clears both. The
// short wording keeps the error within the rail at 1280 x 720.
let reportingRejectedField = false;
element("target-form").addEventListener("invalid", (event) => {
  event.preventDefault();
  if (reportingRejectedField) return;
  reportingRejectedField = true;
  window.setTimeout(() => {
    reportingRejectedField = false;
  });
  const field = event.target;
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

element("local-port").addEventListener("input", invalidatePlan);
element("include-local-searxng").addEventListener("change", invalidatePlan);
element("n8n-stack-public-access").addEventListener("change", updateStackPublicAccess);
for (const id of ["ngrok-hostname", "n8n-stack-port", "n8n-stack-timezone", "n8n-stack-assistant-mode"]) {
  element(id).addEventListener("input", invalidatePlan);
  element(id).addEventListener("change", invalidatePlan);
}
element("n8n-container").addEventListener("change", () => {
  element("n8n-network").value = "";
  renderSidecarNetworkOptions();
});
element("n8n-network").addEventListener("change", () => {
  renderSidecarNetworkOptions();
});
element("n8n-change-choice").addEventListener("click", () => {
  state.stackAddonPrefill = null;
  updateN8nChoiceVisibility();
  element("n8n-container").focus();
});

element("n8n-discovery-refresh").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (setBusy(button, true, "Refreshing n8n…") === false) return;
  clearError();
  try {
    await refreshN8nDiscovery();
    setMessage("Running n8n containers and their existing Docker networks were refreshed read-only.");
  } catch (error) {
    state.n8nDiscoveryLoaded = false;
    showError(error);
  } finally {
    setBusy(button, false);
    if (state.n8nDiscoveryLoaded) {
      element("n8n-container").disabled = state.n8nContainers.length === 0;
      renderSidecarNetworkOptions();
    }
  }
});

element("manage-local-sidecar").addEventListener("click", async (event) => {
  clearError();
  state.suppressTargetRefresh = true;
  try {
    selectN8nManagementTarget("n8n-openai-oauth");
  } finally {
    state.suppressTargetRefresh = false;
  }
  const refresh = refreshSelectedN8nContext(event.currentTarget);
  setMessage(
    "Choose bridge setup or an ownership-attested credential refresh. Detecting n8n alone does not prove a Relmio bridge exists.",
  );
  await refresh;
});

element("manage-local-assistant").addEventListener("click", async (event) => {
  clearError();
  state.suppressTargetRefresh = true;
  try {
    selectN8nManagementTarget("n8n-ai-assistant");
  } finally {
    state.suppressTargetRefresh = false;
  }
  const refresh = refreshSelectedN8nContext(event.currentTarget);
  setMessage(
    "Choose Assistant setup or review SearXNG for an ownership-attested existing Assistant. n8n configuration and restarts remain your action.",
  );
  await refresh;
});

element("refresh-local-n8n-chatgpt").addEventListener("click", () => {
  if (state.n8nOAuthRetryBlocked) return;
  clearError();
  state.suppressTargetRefresh = true;
  try {
    selectN8nManagementTarget("n8n-openai-oauth");
  } finally {
    state.suppressTargetRefresh = false;
  }
  state.n8nOAuthIntent = { purpose: "sign-in" };
  element("n8n-oauth-sign-in").click();
});

element("n8n-oauth-refresh").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (setBusy(button, true, "Refreshing sign-in…") === false) return;
  clearError();
  try {
    await refreshN8nOAuthStatus({ announce: true });
  } catch (error) {
    showError(error);
  } finally {
    setBusy(button, false);
    updateReviewAvailability();
  }
});

element("n8n-oauth-sign-in").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (state.n8nOAuthRetryBlocked) return;
  if (setBusy(button, true, "Waiting for ChatGPT…") === false) return;
  const signInBrowser = prepareSiwcBrowser(globalThis.window);
  const generation = state.n8nOAuthGeneration + 1;
  state.n8nOAuthGeneration = generation;
  state.n8nOAuthAttemptId = null;
  state.n8nOAuthExists = false;
  updateReviewAvailability();
  clearError();
  setN8nOAuthStopVisible(false);
  try {
    const existing = await api("/api/oauth/status");
    if (state.n8nOAuthGeneration !== generation) return;
    if (existing.retryBlocked === true) throw oauthRetryBlockedError(existing);
    let attemptId;
    let resumed = false;
    if (existing.status === "pending") {
      signInBrowser.closeUnused();
      attemptId = validateOAuthAttemptId(existing.attemptId);
      resumed = true;
      setMessage(
        "A ChatGPT sign-in is still in progress. Finish it on the existing sign-in page, or use Stop and try again.",
      );
    } else {
      setMessage("Relmio opens a fresh ChatGPT sign-in. No saved Codex credential is imported.");
      const result = await api("/api/oauth/login", {
        method: "POST",
        body: { ...state.n8nOAuthIntent, launchMode: signInBrowser.launchMode },
      });
      if (state.n8nOAuthGeneration !== generation) return;
      if (!["system-browser", "same-browser"].includes(result.launchMode)) {
        throw new Error(
          "The wizard returned an unexpected sign-in launch mode. Update Relmio and try again.",
        );
      }
      attemptId = validateOAuthAttemptId(result.attemptId);
      try { signInBrowser.launch(result); }
      catch (error) {
        await api("/api/oauth/cancel", { method: "POST", body: { attemptId } });
        throw error;
      }
      setMessage(
        "Finish sign-in in the new ChatGPT tab. If pop-ups are blocked, Relmio uses your default browser. Use Stop to cancel.",
      );
    }
    if (state.n8nOAuthGeneration !== generation) return;
    state.n8nOAuthAttemptId = attemptId;
    setN8nOAuthStopVisible(true);
    element("n8n-oauth-status").textContent = resumed
      ? "Waiting for the current ChatGPT sign-in to finish…"
      : "Waiting for the fresh ChatGPT sign-in to finish…";
    const completed = await waitForN8nOAuth(attemptId, generation);
    if (!completed || state.n8nOAuthGeneration !== generation) return;
    setN8nOAuthStopVisible(false);
    await siwc.authorized(state.n8nOAuthIntent);
    await refreshN8nOAuthStatus({ announce: true });
  } catch (error) {
    if (state.n8nOAuthGeneration === generation) {
      if (error.oauthRetryBlocked === true) blockN8nOAuthRetry();
      if (error.oauthRetryBlocked !== true) {
        element("n8n-oauth-status").textContent =
          "ChatGPT sign-in did not complete. Start a fresh sign-in or refresh status.";
      }
      await siwc.load({ welcome: false }).catch(() => {});
      showError(error);
    }
  } finally {
    signInBrowser.closeUnused();
    if (state.n8nOAuthGeneration === generation) {
      state.n8nOAuthAttemptId = null;
      setN8nOAuthStopVisible(false);
      setBusy(button, false);
      if (state.n8nOAuthRetryBlocked) disableN8nOAuthRetryControls();
      updateReviewAvailability();
    }
    if (state.n8nOAuthCancellationMessage) {
      const cancellationMessage = state.n8nOAuthCancellationMessage;
      state.n8nOAuthCancellationMessage = "";
      setMessage(cancellationMessage);
    }
  }
});

async function stopN8nOAuthSignIn(event) {
  event?.preventDefault?.();
  const link = element("n8n-oauth-link");
  const attemptId = state.n8nOAuthAttemptId;
  const generation = state.n8nOAuthGeneration;
  if (typeof attemptId !== "string" || state.n8nOAuthRetryBlocked) return;
  if (link.getAttribute?.("aria-busy") === "true") return;
  clearError();
  const previousLabel = link.textContent;
  link.setAttribute("aria-busy", "true");
  link.textContent = "Stopping sign-in…";
  try {
    const result = await api("/api/oauth/cancel", {
      method: "POST",
      body: { attemptId },
    });
    if (
      state.n8nOAuthGeneration !== generation ||
      result.attemptId !== attemptId ||
      result.status !== "cancelled"
    ) {
      return;
    }
    state.n8nOAuthGeneration += 1;
    state.n8nOAuthAttemptId = null;
    link.setAttribute("aria-busy", "false");
    setN8nOAuthStopVisible(false);
    state.n8nOAuthCancellationMessage =
      "ChatGPT sign-in stopped. You can start again.";
    setBusy(element("n8n-oauth-sign-in"), false);
  } catch (error) {
    if (state.n8nOAuthGeneration !== generation) return;
    if (error.oauthRetryBlocked === true) {
      state.n8nOAuthGeneration += 1;
      blockN8nOAuthRetry();
      setBusy(element("n8n-oauth-sign-in"), false);
      disableN8nOAuthRetryControls();
    }
    showError(error);
  } finally {
    if (state.n8nOAuthGeneration === generation) {
      link.setAttribute("aria-busy", "false");
      link.textContent = previousLabel;
    }
  }
}

element("n8n-oauth-link").addEventListener("click", (event) => {
  void stopN8nOAuthSignIn(event);
});


function updateInstalledOwnerApproval() {
  const owner = state.installedOwner;
  const accepted = element("local-siwc-owner-confirm").checked &&
    owner?.account?.ownership === "owned" &&
    (owner.serviceState === "healthy" || owner.reviewedStopped === true);
  element("local-siwc-enable").disabled = !accepted ||
    (owner?.target === "n8n-openai-oauth" && !element("local-siwc-background-confirm").checked);
  element("local-siwc-disable").disabled = !accepted;
  element("local-siwc-logout").disabled = !accepted;
}
element("local-siwc-owner-confirm").addEventListener("change", updateInstalledOwnerApproval);
element("local-siwc-background-confirm").addEventListener("change", updateInstalledOwnerApproval);

element("local-siwc-inspect").addEventListener("click", async (event) => {
  const owner = state.installedOwner;
  if (owner?.serviceState !== "stopped" || !element("local-siwc-inspect-confirm").checked) {
    showError(new Error("Confirm the stopped service inspection first."));
    return;
  }
  const button = event.currentTarget;
  if (setBusy(button, true, "Inspecting stopped owner…") === false) return;
  clearError();
  try {
    const sidecar = owner.target === "n8n-openai-oauth";
    const result = await api(sidecar
      ? "/api/local/n8n/siwc/inspect-stopped" : "/api/local/siwc/inspect-stopped", {
      method: "POST",
      body: { registrationId: owner.registrationId, confirmed: true,
        ...(sidecar ? {} : { target: owner.target }) },
    });
    const account = normalizeSiwcAccount(result.account);
    renderInstalledSiwcOwner({
      target: owner.target, state: "stopped", reviewedStopped: true,
      snapshot: { ...owner.snapshot, auth: { configured: false, account } },
    });
    setMessage("Stopped owner verified. Changing its session needs a separate confirmation.");
  } catch (error) {
    showError(error);
  } finally {
    setBusy(button, false);
  }
});

async function manageInstalledSiwc(action, button) {
  const owner = state.installedOwner;
  if (!owner?.account || !element("local-siwc-owner-confirm").checked ||
      (owner.target === "n8n-openai-oauth" && action === "enable-plan" &&
        !element("local-siwc-background-confirm").checked)) {
    showError(new Error("Confirm this installed account action before continuing."));
    return;
  }
  if (setBusy(button, true, "Checking installed owner…") === false) return;
  clearError();
  const sidecar = owner.target === "n8n-openai-oauth";
  const resume = action === "enable-plan";
  let result;
  let account;
  try {
    result = await api(sidecar ? "/api/local/n8n/siwc/manage" : "/api/local/siwc/manage", {
      method: "POST",
      body: { registrationId: owner.account.registrationId,
        expectedGeneration: owner.account.generation, action, confirmed: true,
        ...(sidecar ? { ...(resume ? { backgroundConsent: true } : {}) }
          : { target: owner.target }) },
    });
    if (state.installedOwner !== owner) return;
    account = normalizeSiwcAccount(result.account);
    if (account.registrationId !== owner.account.registrationId || result.runtimeStopped !== !resume ||
        (resume && accountUiState(account) !== "plan-active")) {
      throw new Error("The installed account change was not confirmed. Check the installation again.");
    }
  } catch (error) {
    showError(error);
    return;
  } finally {
    setBusy(button, false);
  }

  // Restore the old control snapshot before resetting approvals and any pending usage refresh.
  clearChatTesterState();
  element("success-mark").hidden = true;
  element("installed-siwc-models").hidden = true;
  element("installed-siwc-plan-badge").hidden = !resume;
  const hasKey = Boolean(element("result-credential").textContent);
  if (hasKey) {
    element("done-step-caption").hidden = true;
    element("done-detail").textContent = resume ? "Plan use resumed. The model list has not been checked again."
      : action === "sign-out" ? "Signed out of ChatGPT. The service is stopped." : "Plan use is paused. The service is stopped.";
  }
  if (sidecar) {
    // Management returns no new catalog. Keep only the one-time key and its safety note.
    const recipe = element("ready-n8n-recipe");
    if (hasKey) recipe.toggleAttribute("data-key-held", true);
    else recipe.hidden = true;
    element("n8n-credential-status").hidden = true;
    element("client-warning").hidden = true;
  }
  renderInstalledSiwcOwner({
    target: owner.target, state: resume ? "healthy" : "stopped", reviewedStopped: !resume,
    snapshot: { ...owner.snapshot, auth: { configured: resume, account } },
  });
  element("chat-tester").hidden = owner.target !== "codex-chat" || !resume;
  if (!element("chat-tester").hidden) {
    element("chat-tester-status").textContent = "Secure the saved Relmio key again before testing.";
  }
  const message = (result.revocation === "unconfirmed"
    ? "Local credentials were cleared, but provider revocation was not confirmed. Disconnect Relmio in ChatGPT settings."
    : action === "sign-out"
      ? "The installed session was signed out. Old Codex credentials remain separate."
      : action === "disable-plan"
        ? "Plan use paused at this installation. Its Relmio service is stopped."
        : "Plan use was enabled at this installation. Only its owned Relmio service was started.") +
    imagesRevocationText(result.imagesRevocation);
  element("local-siwc-owner-status").textContent = message;
  setMessage(message);
}
for (const [id, action] of [
  ["local-siwc-enable", "enable-plan"],
  ["local-siwc-disable", "disable-plan"],
  ["local-siwc-logout", "sign-out"],
]) {
  element(id).addEventListener("click", (event) => { void manageInstalledSiwc(action, event.currentTarget); });
}

const CHATGPT_REFRESHED = "ChatGPT sign-in refreshed. The Relmio key is unchanged.";

// The shared dialog signs in again with the app the connection already has in ChatGPT.
function openChatgptRefresh({ target, account, serviceState }) {
  const sidecar = target === "n8n-openai-oauth";
  return siwcRefresh.open({
    path: sidecar ? "/api/local/n8n/siwc/refresh" : "/api/local/siwc/refresh",
    body: { registrationId: account.registrationId, ...(sidecar ? {} : { target }) },
    account, place: "this computer", stopped: serviceState === "stopped",
  });
}

// Shows what the connection confirmed after a refresh or an update.
function showInstalledChange({ target, snapshot }, account, running, message) {
  const active = running && accountUiState(account) === "plan-active";
  showInstalledService({ target, state: running ? "healthy" : "stopped",
    snapshot: { ...snapshot, auth: { configured: active, account } } });
  // Beside a one-time key, an earlier sign-out still says that the service is stopped.
  if (element("result-credential").textContent) {
    element("installed-siwc-plan-badge").hidden = !active;
    element("done-detail").textContent = message;
    if (active) element("ready-n8n-recipe").removeAttribute("data-key-held");
  }
  element("local-siwc-owner-status").textContent = message;
  setMessage(message);
}

element("local-siwc-refresh").addEventListener("click", async () => {
  const owner = state.installedOwner;
  if (!owner?.account || !await openChatgptRefresh(owner)) return;
  clearError();
  try {
    // Pause and Sign out name the generation, which is new after a sign-in. A stopped service runs again.
    const { account } = await api("/api/oauth/status");
    if (state.installedOwner === owner) showInstalledChange(owner, normalizeSiwcAccount(account), true, CHATGPT_REFRESHED);
  } catch (error) {
    showError(error);
  }
});

element("local-siwc-update-confirm").addEventListener("change", (event) => {
  element("local-siwc-update-start").disabled = !event.currentTarget.checked;
});

async function updateInstalledConnection(button) {
  const owner = state.installedOwner;
  if (!owner || !element("local-siwc-update-confirm").checked) {
    showError(new Error("Approve this update first."));
    return;
  }
  if (setBusy(button, true, "Updating this connection…") === false) return;
  clearError();
  const sidecar = owner.target === "n8n-openai-oauth";
  let account;
  let running;
  try {
    const result = await api(sidecar ? "/api/local/n8n/siwc/update" : "/api/local/siwc/update", {
      method: "POST",
      body: { registrationId: owner.registrationId, confirmed: true, ...(sidecar ? {} : { target: owner.target }) },
    });
    if (state.installedOwner !== owner) return;
    account = normalizeSiwcAccount(result.account);
    running = result.runtimeState === "running";
    if (account.registrationId !== owner.registrationId || result.keyChanged !== false ||
        (!running && result.runtimeState !== "stopped")) {
      throw new Error("The update was not confirmed. Check this connection on the dashboard.");
    }
  } catch (error) {
    showError(error);
    return;
  } finally {
    setBusy(button, false);
  }
  const signedIn = account.session === "connected";
  showInstalledChange({ target: owner.target,
    snapshot: { ...owner.snapshot, runtimeUpdateAvailable: false, securityRebuild: undefined } }, account, running,
  `Connection updated. The Relmio key is unchanged.${signedIn ? "" : " Refresh the ChatGPT sign-in next."}`);
  element(signedIn ? "done-title" : "local-siwc-refresh").focus();
}
element("local-siwc-update-start").addEventListener("click", (event) => { void updateInstalledConnection(event.currentTarget); });

element("local-siwc-replace").addEventListener("click", async () => {
  const owner = state.installedOwner;
  if (!owner?.account || owner.account.session !== "signed-out" || owner.reviewedStopped !== true) return;
  for (const id of ["local-siwc-owner", "local-siwc-update"]) element(id).hidden = true;
  await enterSetupView(owner.target);
  setMessage("Choose or add the other ChatGPT account, then review the replacement. It gets a new Relmio key.");
});

element("review-assistant-searxng-edit").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (setBusy(button, true, "Reviewing owned Assistant…") === false) return;
  clearError();
  setMessage(
    "Reading the owned Assistant identity for a SearXNG-only review. Nothing is being changed.",
  );
  try {
    const review = validateAssistantSearxngReview(
      await api("/api/local/n8n/assistant/searxng/review", {
        method: "POST",
        body: { includeSearxng: true },
      }),
    );
    state.assistantSearxngReviewId = review.reviewId;
    state.assistantSearxngReview = review;
    element("assistant-searxng-edit-sandbox").textContent = review.sandboxUrl;
    element("assistant-searxng-edit-search").textContent = review.searxngUrl;
    element("assistant-searxng-edit-review").hidden = false;
    element("enable-assistant-searxng-confirm").checked = false;
    element("enable-assistant-searxng-confirm").disabled = false;
    element("enable-assistant-searxng-button").disabled = true;
    element("assistant-searxng-edit-result").textContent =
      "Review ready. Confirm the SearXNG-only change to continue.";
    element("assistant-searxng-edit-settings").hidden = true;
    element("assistant-searxng-edit-settings").textContent = "";
    element("assistant-searxng-edit-status").textContent =
      "Relmio verified a SearXNG-free owned Assistant installation. No Docker service or n8n setting has changed.";
    setMessage(
      "Review ready. SearXNG has not been enabled; confirm the separate change only if it is what you want.",
    );
  } catch (error) {
    state.assistantSearxngReviewId = null;
    state.assistantSearxngReview = null;
    element("assistant-searxng-edit-review").hidden = true;
    showError(error);
  } finally {
    setBusy(button, false);
  }
});

element("enable-assistant-searxng-confirm").addEventListener("change", (event) => {
  element("enable-assistant-searxng-button").disabled =
    !state.assistantSearxngReviewId || !event.currentTarget.checked;
});

element("enable-assistant-searxng-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const confirmation = element("enable-assistant-searxng-confirm");
  const reviewId = state.assistantSearxngReviewId;
  let applied = false;
  clearError();
  if (!reviewId || !confirmation.checked) {
    showError(new Error("Review and confirm SearXNG enablement first."));
    return;
  }
  if (setBusy(button, true, "Enabling SearXNG…") === false) return;
  setMessage(
    "Enabling only the ownership-verified SearXNG companion. The sandbox key and n8n remain unchanged.",
  );
  try {
    const result = validateAssistantSearxngEnablementResult(
      await api("/api/local/n8n/assistant/searxng/enable", {
        method: "POST",
        body: { reviewId, confirmed: true },
      }),
    );
    applied = true;
    state.assistantSearxngReviewId = null;
    state.assistantSearxngReview = null;
    confirmation.checked = false;
    confirmation.disabled = true;
    button.disabled = true;
    element("assistant-searxng-edit-result").textContent =
      "SearXNG is enabled on the owned Assistant tools. The sandbox API key was not rotated or shown.";
    element("assistant-searxng-edit-settings").textContent =
      `Apply only this operator-managed n8n setting yourself: N8N_INSTANCE_AI_SEARXNG_URL=${result.n8nSettings.N8N_INSTANCE_AI_SEARXNG_URL}`;
    element("assistant-searxng-edit-settings").hidden = false;
    element("assistant-searxng-edit-status").textContent =
      "SearXNG-only enablement completed. n8n configuration and any restart remain your action.";
    setMessage(
      "SearXNG was enabled only on the owned Assistant tools. Relmio did not rotate the sandbox key or change n8n.",
    );
  } catch (error) {
    showError(error);
  } finally {
    setBusy(button, false);
    if (applied) {
      confirmation.disabled = true;
      button.disabled = true;
    }
  }
});

function updateLocalReviewApproval() {
  const claude = isN8nClaude(state.plan?.target);
  // Claude's four owner answers open its plan stage; the plan's own confirmation still gates the install.
  element("claude-review-continue").disabled = !claude || !claudeReviewAccepted("review");
  element("install-settings-button").disabled = !element("install-confirm").checked ||
    (state.plan?.migrationRequired === true && !element("local-migration-consent").checked) ||
    (state.plan?.replacementRequired === true && !element("local-replacement-consent").checked) ||
    (claude && !claudeReviewAccepted("review"));
}
element("install-confirm").addEventListener("change", updateLocalReviewApproval);
element("local-migration-consent").addEventListener("change", updateLocalReviewApproval);
element("local-replacement-consent").addEventListener("change", updateLocalReviewApproval);
for (const input of document.querySelectorAll("[data-claude-review]")) input.addEventListener("change", updateLocalReviewApproval);
element("local-background-consent").addEventListener("change", () => {
  if (isN8nSidecar(state.plan?.target)) {
    element("install-button").disabled = !element("local-background-consent").checked;
  }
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
    const password = Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const input = element("ngrok-basic-auth-password");
    input.value = password;
    input.setCustomValidity("");
    input.focus();
    setMessage(
      "A strong Basic Auth password was generated in the password field. Show it and save it in your password manager before installing.",
    );
  } catch {
    showError(
      new Error("This browser could not securely generate a password. Create one with at least 12 characters and no colon or line break."),
    );
  }
});

element("toggle-ngrok-basic-auth-password").addEventListener("click", (event) => {
  const input = element("ngrok-basic-auth-password");
  const showing = input.type === "text";
  input.type = showing ? "password" : "text";
  event.currentTarget.textContent = showing ? "Show password" : "Hide password";
  event.currentTarget.setAttribute("aria-pressed", String(!showing));
  input.focus();
});

element("install-settings-button").addEventListener("click", () => {
  clearError();
  if (!state.planId || !state.plan || !element("install-confirm").checked ||
      (state.plan.migrationRequired && !element("local-migration-consent").checked) ||
      (state.plan.replacementRequired && !element("local-replacement-consent").checked)) {
    showError(new Error("Review and confirm the local plan first."));
    return;
  }
  if (isN8nClaude(state.plan.target) && !claudeReviewAccepted("review")) {
    showError(new Error("Confirm all four Claude review questions.")); return;
  }
  prepareInstallPanel();
  showStep(3);
  setMessage("The plan is confirmed. Installation has not started yet.");
});

element("install-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (state.operationBusy) return;
  const stack = isN8nStack(state.plan?.target);
  const publicLink = stack && state.plan.publicAccess === "ngrok";
  const stackSecretInputs = [
    element("ngrok-authtoken"),
    element("ngrok-basic-auth-username"),
    element("ngrok-basic-auth-password"),
  ];
  let retryStackCredentials = false;
  clearError();
  if (!state.planId || !state.plan || !element("install-confirm").checked ||
      (state.plan.migrationRequired && !element("local-migration-consent").checked) ||
      (state.plan.replacementRequired && !element("local-replacement-consent").checked)) {
    showStep(1);
    showError(new Error("Review and confirm a fresh local plan first."));
    return;
  }
  if (isN8nClaude(state.plan.target) && !claudeReviewAccepted("review")) {
    showError(new Error("Confirm all four Claude review questions.")); return;
  }
  if (isN8nSidecar(state.plan.target) && !element("local-background-consent").checked) {
    showError(new Error("Approve this account's n8n background use before installing the sidecar."));
    return;
  }
  if (publicLink && !validateLocalN8nStackCredentials()) {
    return;
  }
  const requestBody = {
    planId: state.planId,
    confirmed: element("install-confirm").checked,
    ...(isN8nClaude(state.plan.target) ? { review: readClaudeReview("review") } : {}),
    ...(isN8nSidecar(state.plan.target)
      ? { backgroundConsent: element("local-background-consent").checked } : {}),
    ...(state.plan.migrationRequired
      ? { migrationConsent: element("local-migration-consent").checked } : {}),
    ...(state.plan.replacementRequired
      ? { replacementConsent: element("local-replacement-consent").checked } : {}),
    ...(publicLink
      ? {
          ngrokAuthtoken: stackSecretInputs[0].value,
          basicAuthUsername: stackSecretInputs[1].value,
          basicAuthPassword: stackSecretInputs[2].value,
        }
      : {}),
  };
  for (const input of stackSecretInputs) input.value = "";
  const installImages = isN8nSidecar(state.plan.target) && element("local-install-images-confirm").checked;
  let installed = null;
  const installProgressStarted = startInstallProgress(button);
  if (!installProgressStarted) return;
  setMessage(
    isN8nLocalModel(state.plan.target)
      ? "Starting the private model runtime and detached acquisition…"
      : stack
      ? publicLink ? "Creating and verifying the new owned n8n stack and authenticated ngrok endpoint…" : "Creating and verifying the new private n8n stack…"
      : isN8nSidecar(state.plan.target)
      ? "Creating and verifying only the private Docker-network sidecar…"
      : isN8nSuperGrok(state.plan.target)
      ? "Creating and verifying only the private SuperGrok n8n sidecar…"
      : isN8nAssistant(state.plan.target)
        ? "Creating and verifying the private Code Sandbox and selected SearXNG option…"
      : isN8nClaude(state.plan.target)
        ? "Building and verifying only the private Claude companion on the Docker network, with no host port…"
      : "Building and verifying the loopback-only Docker container…",
  );
  try {
    const result = await api("/api/local/install", {
      method: "POST",
      body: requestBody,
    });
    renderInstallResult(result);
    state.planId = null;
    const chatgptTarget = ["n8n-openai-oauth", "codex-chatgpt", "codex-chat"].includes(result.target);
    showStep(4, { installed: !chatgptTarget || verifiedSiwcInstall(result) });
    setMessage(
      result.finalizationFailure
        ? "Save the one-time key now. Do not use it until the reported finalization issue is resolved."
        : chatgptTarget && result.runtimeState !== "running"
        ? "The destination owns this session, but the runtime outcome is uncertain. Save the one-time key and inspect the owned service manually."
        : chatgptTarget && result.readiness !== "verified"
          ? "The selected ChatGPT account was installed, but its model check did not complete. Save the one-time key before leaving."
          : result.target === "n8n-local-model"
            ? element("local-model-state").textContent
            : result.target === "local-n8n-stack"
              ? result.publicAccess === "ngrok" ? "New local n8n stack verified. The public ngrok URL requires Basic Auth." : "New private n8n verified on this computer."
              : result.target === "n8n-openai-oauth"
                ? ["created", "updated"].includes(result.n8nCredential?.state)
                  ? "Private sidecar installed and its credential added to n8n."
                  : "The private n8n sidecar owns this registration. Copy its one-time key into n8n if needed."
                : result.target === "n8n-supergrok-oauth"
                  ? ["created", "updated"].includes(result.n8nCredential?.state)
                    ? "Private SuperGrok sidecar installed and its credential added to n8n. Complete Grok sign-in separately."
                    : "Private SuperGrok sidecar verified. Copy its one-time key and complete Grok sign-in separately."
                  : result.target === "n8n-claude-oauth"
                    ? "Claude companion installed. Save the one-time key and sign in in your terminal before use."
                  : result.target === "n8n-ai-assistant"
                    ? "Code Sandbox companions verified. Copy the one-time n8n settings."
                    : result.target === "xai-grok-build"
                      ? "Grok Build integration verified. Complete its official sign-in separately."
                      : "The selected ChatGPT plan registration is owned by this Codex installation. Copy its one-time Relmio key.",
    );
    installed = result;
  } catch (error) {
    if (stack && error.managedPartialStack === true) {
      invalidatePlan();
      state.installedTarget = "local-n8n-stack";
      element("install-result-list").hidden = true;
      element("one-time-note").hidden = true;
      element("credential-rotation-note").hidden = true;
      element("client-warning").hidden = true;
      element("codex-production-warning").hidden = true;
      element("chat-tester").hidden = true;
      element("n8n-sidecar-removal").hidden = true;
      element("n8n-assistant-removal").hidden = true;
      element("n8n-stack-resume").hidden = true;
      element("n8n-stack-removal").hidden = false;
      element("n8n-stack-removal-disclosure").open = true;
      element("n8n-stack-open").hidden = true;
      element("n8n-stack-addons").hidden = true;
      element("remove-n8n-stack-confirm").checked = false;
      element("remove-n8n-stack-confirm").disabled = false;
      element("remove-n8n-stack-button").disabled = true;
      element("remove-n8n-stack-status").textContent =
        "The confirmed Relmio-owned partial stack remains until this separate removal confirmation is checked.";
      element("done-title").textContent = "Owned partial n8n stack needs removal";
      element("done-detail").textContent =
        "Startup did not complete. Relmio confirmed that its attested partial stack remains; remove it below before creating a fresh plan.";
      showStep(4);
      setMessage(
        "Review and explicitly confirm removal of the Relmio-owned partial stack before retrying setup.",
      );
      showError(error);
      return;
    }
    if (stack && error.retryablePlan === true) {
      retryStackCredentials = publicLink;
      showStep(3);
      setMessage(
        publicLink && error.retryableNgrokSetup === true
          ? "Credentials were cleared for safety. Check the ngrok account and endpoint setup, reserved hostname, active agent token, and Basic Auth, then re-enter all three credentials and retry this reviewed plan."
          : publicLink
            ? "Credentials were cleared for safety. Address the reported Docker or service verification failure, then re-enter all three credentials and retry this reviewed plan."
            : "The reviewed private plan is still available. Address the reported Docker or service verification failure, then retry.",
      );
      showError(error);
      return;
    }
    if (!stack && error.recovery === "resolve-handoff") {
      invalidatePlan();
      element("install-result-list").hidden = true;
      element("installed-siwc-models").hidden = true;
      element("installed-siwc-plan-badge").hidden = true;
      element("chat-tester").hidden = true;
      element("local-siwc-owner").hidden = true;
      element("done-title").textContent = "Installation outcome needs owner inspection";
      element("done-detail").textContent =
        "A token handoff may have started. Do not start another sign-in or replay installation until the owned runtime is inspected.";
      showStep(4);
      showError(error);
      return;
    }
    invalidatePlan();
    if (stack) {
      state.installedTarget = null;
      element("n8n-stack-removal").hidden = true;
      element("n8n-stack-resume").hidden = true;
    }
    if (namesRejectedField(error) || !["none", "fix-request", undefined].includes(error.recovery)) {
      // A named setting or a sign-in step is fixed on the settings stage.
      showStep(1);
      setMessage("The install was not confirmed. Your settings are kept. Fix what the error names, then review the plan again.");
    } else {
      // No setting explains this failure and the plan is used up. The person stays on this
      // step and reviews a fresh plan from the settings they already entered.
      error.errorCode = "install_unconfirmed";
      state.installUnconfirmed = true;
      element("install-button").hidden = true;
      element("local-background-consent-row").hidden = true;
      element("install-review-again").hidden = false;
      element("install-intro").textContent =
        "Your settings are kept and nothing in them needs fixing. Check Connections on the dashboard for a leftover connection, then review the plan again.";
      showStep(3);
      setMessage("The install was not confirmed. Your settings are kept.");
    }
    showError(error);
  } finally {
    if (publicLink) {
      requestBody.ngrokAuthtoken = undefined;
      requestBody.basicAuthUsername = undefined;
      requestBody.basicAuthPassword = undefined;
    }
    stopInstallProgress(button);
    for (const input of stackSecretInputs) {
      input.value = "";
      input.disabled = !retryStackCredentials;
      input.setCustomValidity("");
    }
    for (const id of ["generate-ngrok-basic-auth-password", "toggle-ngrok-basic-auth-password"]) {
      element(id).disabled = !retryStackCredentials;
    }
    resetBasicAuthPasswordVisibility();
    element("n8n-stack-secrets").hidden = !retryStackCredentials;
  }
  if (installed && installImages) await startInstallImages(installed);
});

element("remove-bridge-confirm").addEventListener("change", (event) => {
  element("remove-bridge-button").disabled = !event.currentTarget.checked;
});

element("local-model-id").addEventListener("change", () => {
  invalidatePlan();
  updateReviewAvailability();
});

element("local-model-refresh").addEventListener("click", async () => {
  clearError();
  try {
    await refreshLocalModelStatus();
  } catch (error) {
    element("local-model-settings").hidden = true;
    element("local-model-review-retry").hidden = true;
    element("local-model-review-remove").hidden = true;
    element("local-model-state").textContent = "Model status could not be verified.";
    showError(error);
  }
});
element("local-model-review-retry").addEventListener("click", () => reviewLocalModelAction("retry"));
element("local-model-review-remove").addEventListener("click", () => reviewLocalModelAction("remove"));
element("local-model-action-confirm").addEventListener("change", updateLocalModelActionConfirmation);
element("local-model-cache-confirm").addEventListener("change", updateLocalModelActionConfirmation);
element("local-model-cancel").addEventListener("click", () => {
  const opener = element(state.localModelReview?.action === "retry" ? "local-model-review-retry" : "local-model-review-remove");
  invalidateLocalModelReview();
  if (!opener.hidden) opener.focus();
});
element("local-model-apply").addEventListener("click", async (event) => {
  const review = state.localModelReview;
  if (!review || !element("local-model-action-confirm").checked ||
    (review.action === "remove" && !element("local-model-cache-confirm").checked)) return;
  if (setBusy(event.currentTarget, true, review.action === "remove" ? "Removing model…" : "Retrying download…") === false) return;
  clearError();
  invalidateLocalModelReview();
  try {
    const result = await api("/api/local/model/apply", {
      method: "POST",
      body: {
        reviewId: review.reviewId,
        confirmed: true,
        ...(review.action === "remove" ? { removeModelData: true } : {}),
      },
    });
    if (review.action === "remove") {
      if (!hasExactKeys(result, ["target", "removed", "cacheRetained"]) ||
        result.target !== "n8n-local-model" || result.removed !== true || result.cacheRetained !== false) {
        throw new Error("The model removal could not be verified.");
      }
    } else renderLocalModelStatus(result);
    await refreshLocalModelStatus();
  } catch (error) {
    element("local-model-settings").hidden = true;
    showError(error);
  } finally {
    setBusy(event.currentTarget, false);
  }
});

element("remove-bridge-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const confirmation = element("remove-bridge-confirm");
  clearError();
  if (
    state.installedTarget !== "n8n-openai-oauth" ||
    !confirmation.checked
  ) {
    showError(new Error("Confirm removal of this managed bridge first."));
    return;
  }

  let removed = false;
  if (setBusy(button, true, "Removing bridge…") === false) return;
  setMessage("Removing only Relmio-owned bridge resources. n8n and its external network remain untouched.");
  try {
    const result = await api("/api/local/n8n/remove", {
      method: "POST",
      body: { confirmed: true },
    });
    if (result.target !== "n8n-openai-oauth" || result.removed !== true) {
      throw new Error("The local wizard returned an unexpected removal response.");
    }
    removed = true;
    state.installedTarget = null;
    element("result-credential").textContent = "";
    confirmation.disabled = true;
    element("install-result-list").hidden = true;
    element("client-warning").hidden = true;
    element("done-title").textContent = "Private n8n bridge was removed";
    element("done-detail").textContent =
      "Relmio removed only its sidecar, private auth volume, and managed files. n8n and the external Docker network were left unchanged.";
    const images = imagesRevocationText(result.imagesRevocation);
    element("remove-bridge-status").textContent =
      `Bridge removed. The selected n8n container and external Docker network were not changed.${images}`;
    setMessage(`Private n8n bridge removed; n8n and its external Docker network remain unchanged.${images}`);
    renderInstalledImages(null, false);
  } catch (error) {
    showError(error);
  } finally {
    setBusy(button, false);
    if (removed) {
      confirmation.disabled = true;
      button.disabled = true;
    }
  }
});

element("remove-supergrok-confirm").addEventListener("change", (event) => {
  element("remove-supergrok-button").disabled = !event.currentTarget.checked;
});

element("remove-supergrok-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const confirmation = element("remove-supergrok-confirm");
  clearError();
  if (state.installedTarget !== "n8n-supergrok-oauth" || !confirmation.checked) {
    showError(new Error("Confirm removal of this managed SuperGrok sidecar first."));
    return;
  }
  let removed = false;
  if (setBusy(button, true, "Removing SuperGrok sidecar…") === false) return;
  setMessage("Removing only Relmio-owned SuperGrok sidecar resources. n8n and its external network remain untouched.");
  try {
    const result = await api("/api/local/supergrok/remove", {
      method: "POST",
      body: { confirmed: true },
    });
    if (!hasExactKeys(result, ["target", "removed"]) || result.target !== "n8n-supergrok-oauth" || result.removed !== true) {
      throw new Error("The local wizard returned an unexpected SuperGrok removal response.");
    }
    removed = true;
    state.installedTarget = null;
    element("result-credential").textContent = "";
    confirmation.disabled = true;
    element("install-result-list").hidden = true;
    element("one-time-note").hidden = true;
    element("client-warning").hidden = true;
    element("done-title").textContent = "SuperGrok for n8n was removed";
    element("done-detail").textContent = "Relmio removed only its SuperGrok sidecar, private session volume, and managed files. n8n and the external Docker network were left unchanged.";
    element("remove-supergrok-status").textContent = "SuperGrok sidecar removed. The selected n8n container and external Docker network were not changed.";
    setMessage("SuperGrok for n8n removed; n8n and its external Docker network remain unchanged.");
  } catch (error) {
    showError(error);
  } finally {
    setBusy(button, false);
    if (removed) button.disabled = true;
  }
});

element("remove-assistant-confirm").addEventListener("change", (event) => {
  element("remove-assistant-button").disabled = !event.currentTarget.checked;
});

element("remove-assistant-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const confirmation = element("remove-assistant-confirm");
  clearError();
  if (
    state.installedTarget !== "n8n-ai-assistant" ||
    !confirmation.checked
  ) {
    showError(new Error("Confirm removal of these managed Assistant tools first."));
    return;
  }

  let removed = false;
  if (setBusy(button, true, "Removing Assistant tools…") === false) return;
  setMessage(
    "Removing only Relmio-owned Code Sandbox and optional SearXNG resources. n8n and its external network remain untouched.",
  );
  try {
    const result = await api("/api/local/n8n/assistant/remove", {
      method: "POST",
      body: { confirmed: true },
    });
    if (result.target !== "n8n-ai-assistant" || result.removed !== true) {
      throw new Error("The local wizard returned an unexpected removal response.");
    }
    removed = true;
    state.installedTarget = null;
    element("result-sandbox-key").textContent = "";
    element("result-n8n-settings").textContent = "";
    confirmation.disabled = true;
    element("install-result-list").hidden = true;
    element("client-warning").hidden = true;
    element("done-title").textContent = "n8n Assistant tools were removed";
    element("done-detail").textContent =
      "Relmio removed only its Code Sandbox, optional SearXNG, private TLS volume, and managed files. n8n and the external Docker network were left unchanged.";
    element("remove-assistant-status").textContent =
      "Assistant tools removed. The selected n8n container and external Docker network were not changed.";
    setMessage(
      "Managed n8n Assistant tools removed; n8n and its external Docker network remain unchanged.",
    );
  } catch (error) {
    showError(error);
  } finally {
    setBusy(button, false);
    if (removed) {
      confirmation.disabled = true;
      button.disabled = true;
    }
  }
});

element("remove-n8n-stack-confirm").addEventListener("change", (event) => {
  element("remove-n8n-stack-button").disabled = !event.currentTarget.checked;
});

element("resume-n8n-stack-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  clearError();
  if (
    state.installedTarget !== "local-n8n-stack" ||
    state.localN8nStackState !== "stopped"
  ) {
    showError(new Error("Relmio can resume only the detected stopped owned n8n stack."));
    return;
  }
  let resumed = false;
  if (setBusy(button, true, "Resuming owned stack…") === false) return;
  setMessage("Starting only the existing ownership-attested stack containers…");
  try {
    const result = await api("/api/local/n8n/stack/resume", {
      method: "POST",
      body: { confirmed: true },
    });
    if (
      result.target !== "local-n8n-stack" ||
      result.resumed !== true ||
      result.deploymentMode !== "resumed-owned-disposable-stack"
    ) {
      throw new Error("The local wizard returned an unexpected stack-resume response.");
    }
    resumed = true;
    state.installedTarget = null;
    state.localN8nStackState = "healthy";
    element("n8n-stack-resume").hidden = true;
    element("done-title").textContent = "Managed local n8n stack resumed";
    element("done-detail").textContent =
      "Relmio started only the existing owned containers. No services were recreated, no volumes were removed, and no configuration was changed.";
    element("resume-n8n-stack-status").textContent =
      "Owned stack resumed. Local endpoint management and add-on choices are available again.";
    showStep(1);
    updateReviewAvailability();
    setMessage("The owned n8n stack is healthy again. You can continue with normal local endpoint management.");
  } catch (error) {
    showError(error);
  } finally {
    setBusy(button, false);
    if (resumed) {
      button.disabled = true;
      updateReviewAvailability();
    }
  }
});

element("remove-n8n-stack-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const confirmation = element("remove-n8n-stack-confirm");
  clearError();
  if (state.installedTarget !== "local-n8n-stack" || !confirmation.checked) {
    showError(new Error("Confirm removal of this owned n8n stack first."));
    return;
  }
  let removed = false;
  if (setBusy(button, true, "Removing owned stack…") === false) return;
  setMessage("Removing only Relmio-owned n8n stack resources. Existing n8n deployments remain untouched.");
  try {
    const result = await api("/api/local/n8n/stack/remove", {
      method: "POST",
      body: { confirmed: true },
    });
    if (result.target !== "local-n8n-stack" || result.removed !== true) {
      throw new Error("The local wizard returned an unexpected removal response.");
    }
    removed = true;
    state.installedTarget = null;
    state.localN8nStackState = null;
    state.installedStack = null;
    state.stackAddonPrefill = null;
    state.n8nDiscoveryLoaded = false;
    element("n8n-stack-open").hidden = true;
    element("n8n-stack-addons").hidden = true;
    confirmation.disabled = true;
    element("install-result-list").hidden = true;
    element("client-warning").hidden = true;
    element("done-title").textContent =
      "Relmio-managed local n8n stack was removed";
    element("done-detail").textContent = result.backups?.length
      ? "The stack was removed. Find kept copies in Connections under Local n8n stack, Update and backups. Keys stay in ~/.relmio/local/n8n-backups/."
      : "Relmio removed only its owned stack. Existing n8n deployments were not changed.";
    element("remove-n8n-stack-status").textContent =
      "Owned stack removed. Existing n8n deployments were not changed.";
    setMessage("Owned local n8n stack removed; existing n8n deployments remain untouched.");
  } catch (error) {
    showError(error);
  } finally {
    setBusy(button, false);
    if (removed) {
      confirmation.disabled = true;
      button.disabled = true;
    }
  }
});

element("rotate-credential-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  clearError();
  if (!state.installedTarget) {
    showError(new Error("Install a local endpoint before rotating its credential."));
    return;
  }

  if (setBusy(button, true, "Rotating credential…") === false) return;
  const row = element("result-credential-row");
  const key = element("result-credential");
  const copy = row.querySelector('[data-copy-target="result-credential"]');
  returnKeyToReceipt();
  setMessage("Generating a replacement Relmio key. The old one remains active until activation is verified.");
  try {
    if (isCodexChat(state.installedTarget)) {
      await forgetChatTester({ announce: false });
    }
    const staged = await api("/api/local/client-credential/rotate", {
      method: "POST",
      body: { target: state.installedTarget },
    });
    if (!/^[A-Za-z0-9_-]{32,256}$/u.test(staged.clientCredential ?? "") ||
        staged.credentialShownOnce !== true || staged.deploymentMode !== "staged") {
      throw new Error("The staged Relmio key could not be verified.");
    }
    const list = element("install-result-list");
    if (list.hidden) {
      // Dashboard actions share the install receipt, but only the key belongs here.
      for (const item of list.children) item.hidden = item !== row;
      list.hidden = false;
    }
    row.hidden = false;
    key.textContent = staged.clientCredential;
    element("result-credential-label").textContent = "One-time replacement Relmio key";
    element("one-time-note").hidden = false;
    element("one-time-note-title").textContent = "Save this Relmio key";
    element("one-time-note-detail").textContent =
      "It is not active until Relmio confirms activation. Do not use it in another client yet.";
    key.scrollIntoView({ block: "nearest", behavior: "instant" });
    await new Promise((resolvePromise) => window.requestAnimationFrame(resolvePromise));
    await new Promise((resolvePromise) => window.requestAnimationFrame(resolvePromise));
    if (key.textContent !== staged.clientCredential || !key.getClientRects().length ||
        !copy?.getClientRects().length) {
      key.textContent = "";
      row.hidden = true;
      element("one-time-note").hidden = true;
      clearMessage();
      showError(new Error("Relmio could not show the replacement. Your old key is still active. Return to the dashboard and try again."));
      return;
    }
    setMessage("Replacement credential received. Activating and verifying it now…");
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
    element("one-time-note-detail").textContent =
      "Activation was verified. Copy this one-time key into your trusted client; the previous key no longer works.";
    setMessage("Relmio key rotated. Your provider account was not changed.");
  } catch (error) {
    setMessage("The replacement Relmio key was not confirmed active. Keep the previous key until the installed service is checked.");
    showError(error);
    return;
  } finally {
    setBusy(button, false);
  }
  copy.focus();
});

element("chat-tester-secure-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = element("chat-tester-secure");
  const resetButton = element("chat-tester-reset");
  const endpointInput = element("chat-tester-endpoint");
  const clientCredentialInput = element("chat-tester-credential");
  if (!form.reportValidity()) {
    return;
  }

  if (setBusy(button, true, "Securing credential…") === false) return;
  clearChatTesterError();
  let clientCredential = clientCredentialInput.value;
  clientCredentialInput.value = "";
  let issuedKey;
  let secured = false;
  resetButton.disabled = true;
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
    state.catalogLabels = new Map(state.chatTester.models.map(({ slug, display_name }) => [slug, display_name]));
    renderInstalledSiwcModels(state.chatTester.models.map(({ slug }) => slug),
      normalizeSiwcAccount(catalog.account));
    element("chat-tester-secure-form").hidden = true;
    element("chat-tester-message-form").hidden = false;
    setChatTesterStatus("Temporary test session secured. Send a message before the key expires.");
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
    setChatTesterStatus("The credential was cleared. Secure it again to retry.");
  } finally {
    clientCredential = undefined;
    clientCredentialInput.value = "";
    resetButton.disabled = false;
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
      new Error("This test credential has expired or was forgotten. Secure it again."),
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
    startOperation(button, "Waiting for response…", {
      markMainBusy: false,
      showProgress: false,
    }) ===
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
    stopOperation(button);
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
  if (setBusy(button, true, "Forgetting tester…") === false) return;
  clearChatTesterError();
  try {
    await forgetChatTester();
  } finally {
    setBusy(button, false);
  }
});

element("installed-siwc-model").addEventListener("change", () => {
  if (state.installedTarget !== "n8n-openai-oauth") return;
  element("recipe-model").textContent = element("installed-siwc-model").value;
  renderReadyRecipe("chatgpt");
});

for (const button of document.querySelectorAll("[data-copy-target]")) {
  button.addEventListener("click", async (event) => {
    const copyButton = event.currentTarget;
    const value = element(copyButton.dataset.copyTarget).textContent;
    clearError();
    try {
      if (!value) {
        throw new Error("No displayed value is available to copy.");
      }
      await copyText(value, copyButton);
      flashCopied(copyButton);
      setMessage(`${copyButton.dataset.copyLabel} copied.`);
    } catch {
      showError(
        new Error(
          `Copy failed. Select the ${copyButton.dataset.copyLabel} manually.`,
        ),
      );
    }
  });
}

for (const button of document.querySelectorAll(".back-button")) {
  button.addEventListener("click", () => {
    if (state.operationBusy) return;
    clearError();
    if (isN8nStack(state.plan?.target)) {
      element("n8n-stack-secrets").hidden = true;
      for (const id of ["ngrok-authtoken", "ngrok-basic-auth-username", "ngrok-basic-auth-password"]) {
        element(id).value = "";
        element(id).disabled = true;
      }
    }
    // After an unconfirmed install the used plan is gone, so Back on Install returns to the kept settings.
    if (state.installUnconfirmed && state.step === 3) {
      showStep(1);
      setMessage("Your settings are kept. Change them if you want, then review the plan again.");
      return;
    }
    // Claude's plan stage goes back to its four owner answers before the settings.
    if (state.step === 2 && isN8nClaude(state.plan?.target) && element("claude-review").hidden) {
      showReviewStage("approval");
    } else {
      showStep(Number(button.dataset.back));
    }
    setMessage("No new local installation has started.");
  });
}

async function refreshDockerStatus() {
  clearError();
  const result = await api("/api/local/docker/status");
  state.dockerAvailable = result.dockerAvailable === true;
  state.loopbackExposure = result.loopbackExposure === null ? null : result.loopbackExposure === true;
  syncClaudeAvailability(result.claudeUnsupportedPlatform === true);
  updateStackChoice(element("choose-stage").hidden);
  const indicator = element("docker-indicator");
  const reviewButton = element("review-button");
  // Docker's install guide and Refresh status show only while Docker is missing.
  element("docker-status-actions").hidden = true;
  if (result.previewMode === true) {
    state.dockerAvailable = false;
    indicator.classList.remove("ready");
    element("docker-status-title").textContent = "Sanitized preview mode";
    element("docker-status-detail").textContent =
      "Local Docker discovery and installation are disabled in this preview.";
    reviewButton.disabled = true;
    setMessage("Preview mode shows the flow without accessing local Docker or credentials.");
    return;
  }
  if (result.unsupportedPlatform === true) {
    state.dockerAvailable = false;
    indicator.classList.remove("ready");
    element("docker-status-title").textContent =
      "Windows security check failed";
    element("docker-status-detail").textContent =
      "Relmio could not verify an owner-only NTFS ACL. Check Docker Desktop and Windows permissions, or use WSL2.";
    reviewButton.disabled = true;
    setMessage("No local Docker changes were made because the Windows security check failed.");
    return;
  }
  if (state.dockerAvailable) {
    indicator.classList.add("ready");
    state.localN8nStackState =
      ["healthy", "stopped", "partial", "unavailable"].includes(result.localN8nStackState)
        ? result.localN8nStackState
        : null;
    if (state.localN8nStackState === "partial") {
      element("docker-status-title").textContent =
        "Docker is ready. Partial managed stack needs recovery";
      element("docker-status-detail").textContent =
        "Relmio confirmed an owned partial local n8n stack. Only explicit removal recovery is available.";
      reviewButton.disabled = true;
      showDetectedManagedLocalN8nStackRecovery();
      return;
    }
    if (state.localN8nStackState === "stopped") {
      element("docker-status-title").textContent =
        "Docker is ready. Managed stack is stopped";
      element("docker-status-detail").textContent =
        "Relmio verified the complete owned stack. Resume starts its existing containers only.";
      reviewButton.disabled = true;
      showStoppedManagedLocalN8nStack();
      return;
    }
    if (state.localN8nStackState === "healthy") {
      element("docker-status-title").textContent = "Docker is ready. Managed stack is healthy";
      element("docker-status-detail").textContent =
        "The complete Relmio-owned n8n stack is healthy. Local endpoint and add-on choices remain available.";
      updateReviewAvailability();
      setMessage("Docker and the owned local n8n stack are ready. Choose the next local action.");
      return;
    }
    if (state.localN8nStackState === "unavailable") {
      element("docker-status-title").textContent = "Docker is ready. Managed stack status unavailable";
      element("docker-status-detail").textContent =
        "Relmio could not safely classify a prior managed stack. No automatic resume or removal control is available.";
      updateReviewAvailability();
      setMessage("Docker is ready, but Relmio could not verify a prior managed n8n stack. It will not guess or change it.");
      return;
    }
    element("docker-status-title").textContent = "Docker is ready";
    element("docker-status-detail").textContent =
      `Engine ${result.dockerVersion}; Compose ${result.composeVersion}`;
    updateReviewAvailability();
    setMessage("Docker is ready. Choose the credential path for your client.");
  } else {
    indicator.classList.remove("ready");
    element("docker-status-title").textContent = "Docker is not available";
    element("docker-status-detail").textContent =
      result.dockerContextUnsupported === true
        ? "Relmio needs Docker Desktop's Linux engine. Run docker context use desktop-linux, then press Refresh status."
        : "Start Docker Desktop or install Docker Engine with Compose, then press Refresh status.";
    element("docker-status-actions").hidden = false;
    reviewButton.disabled = true;
    setMessage("Docker is required before Relmio can create a local endpoint.");
  }
}

element("docker-refresh").addEventListener("click", () => { void initializeLocalWizard(); });

async function initializeLocalWizard() {
  if (!startOperation(null, "Checking local Docker…")) return;
  try {
    await refreshDockerStatus();
  } catch (error) {
    showError(error);
  } finally {
    stopOperation();
    if (
      !state.dockerAvailable ||
      state.localN8nStackState === "partial" ||
      state.localN8nStackState === "stopped"
    ) {
      element("review-button").disabled = true;
    } else {
      updateReviewAvailability();
    }
  }
}

const suggestedTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
if (suggestedTimeZone) element("n8n-stack-timezone").value = suggestedTimeZone;
renderTarget();
initializeLocalDashboard();
initializeLocalUsage();
initializeInstalledImages();

element("claude-models").addEventListener("input", invalidatePlan);
element("claude-change-confirm").addEventListener("change", updateClaudeChangeApproval);
element("claude-remove-confirm").addEventListener("change", updateClaudeChangeApproval);
element("claude-keep-login").addEventListener("change", updateClaudeKeepLogin);
for (const input of document.querySelectorAll("[data-claude-renew]")) input.addEventListener("change", updateClaudeChangeApproval);
element("claude-check-sign-in").addEventListener("click", async event => {
  const button = event.currentTarget;
  if (state.installedTarget !== "n8n-claude-oauth" || setBusy(button, true, "Checking Claude sign-in…") === false) return;
  clearError();
  try {
    const result = await api("/api/local/claude/auth-status", { method: "POST", body: {} });
    if (!hasExactKeys(result, ["loggedIn", "authMethod", "subscriptionType"]) ||
        typeof result.loggedIn !== "boolean" || ![result.authMethod, result.subscriptionType].every(value =>
          value === null || (typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/u.test(value)))) throw new Error("The Claude sign-in status is invalid.");
    const signedIn = result.loggedIn && result.authMethod === "claude.ai";
    setClaudeAuthStatus(signedIn ? "ready" : "waiting", signedIn
      ? `Claude sign-in confirmed (${result.subscriptionType ?? "subscription unknown"}). This does not prove model access.`
      : element("claude-renew").hidden ? "Not signed in with claude.ai. Replace this companion before signing in."
        : "Not signed in with claude.ai. Run the command in your terminal, then check again.");
  } catch (error) {
    setClaudeAuthStatus("unchecked", "Sign-in has not been checked.");
    showError(error);
  }
  finally { setBusy(button, false); }
});
for (const action of ["renew", "sign-out", "remove"]) {
  element(`claude-${action}`).addEventListener("click", async event => {
    const button = event.currentTarget;
    // Removal is confirmed in its own section; renewal and sign-out share the other confirmation.
    const confirmation = element(action === "remove" ? "claude-remove-confirm" : "claude-change-confirm");
    if (state.installedTarget !== "n8n-claude-oauth" || !confirmation.checked ||
        (action === "renew" && !claudeReviewAccepted("renew"))) return;
    // Removal deletes the Claude sign-in too, unless the person chose to keep it for a reinstall.
    const keepLogin = action === "remove" && element("claude-keep-login").checked;
    if (setBusy(button, true, "Changing only the Claude companion…") === false) return;
    clearError();
    try {
      const result = await api(`/api/local/claude/${action}`, { method: "POST",
        body: { confirmed: true, ...(action === "renew" ? { review: readClaudeReview("renew") } : {}),
          ...(keepLogin ? { keepLogin: true } : {}) } });
      if (!hasExactKeys(result, ["target", ...(action === "remove" ? ["removed", "loginKept"] : ["changed"]), ...(action === "renew" ? ["expiresAt"] : [])]) ||
          result.target !== "n8n-claude-oauth" || result[action === "remove" ? "removed" : "changed"] !== true ||
          (action === "remove" && typeof result.loginKept !== "boolean") ||
          (action === "renew" && (typeof result.expiresAt !== "string" || !Number.isFinite(Date.parse(result.expiresAt))))) throw new Error("The Claude action result is invalid.");
      if (action === "remove") {
        resetDashboardActionReview();
        state.installedTarget = null;
        element("done-title").textContent = "Claude for n8n removed";
        element("done-detail").textContent = result.loginKept
          ? "Relmio removed its Claude companion and managed files and kept your Claude sign-in for a reinstall. n8n and its network stayed unchanged."
          : keepLogin
            ? "Relmio removed its Claude companion and managed files, but could not keep the Claude sign-in. Sign in again after you add it. n8n and its network stayed unchanged."
            : "Only Relmio's Claude companion, login volume and managed files were removed. n8n and its network stayed unchanged.";
      } else {
        setClaudeAuthStatus("unchecked", action === "sign-out" ? "Claude signed out." : "Approval renewed. Check sign-in before use.");
        // Renewal restarts the companion, and Docker's first health check takes about a minute.
        if (action === "renew") renderClaudeStatus({ runtime: "starting", approvalExpired: false, expiresAt: result.expiresAt });
      }
      state.dashboardSnapshotStale = true;
      setMessage("Claude action completed. n8n was not restarted.");
    } catch (error) { showError(error); }
    finally {
      setBusy(button, false);
      element("claude-change-confirm").checked = false;
      element("claude-keep-login").checked = false;
      for (const input of document.querySelectorAll("[data-claude-renew]")) input.checked = false;
      updateClaudeKeepLogin();
    }
  });
}

element("claude-check-models").addEventListener("click", async event => {
  const button = event.currentTarget;
  if (state.installedTarget !== "n8n-claude-oauth") return;
  const clientKey = element("claude-probe-key").value;
  element("claude-probe-key").value = "";
  if (setBusy(button, true, "Checking Claude models…") === false) return;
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

element("claude-review-continue").addEventListener("click", () => {
  if (state.operationBusy || !claudeReviewAccepted("review")) return;
  clearError();
  showReviewStage("plan");
});

// After an unconfirmed install the used plan is gone. A fresh one comes from the kept settings.
element("install-review-again").addEventListener("click", () => {
  if (state.operationBusy) return;
  // A setting that blocks the review is fixed on the settings stage.
  if (element("review-button").disabled) showStep(1);
  else element("target-form").requestSubmit();
});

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
