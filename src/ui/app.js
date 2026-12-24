import { accountUiState, confirmAction, createSiwcControls, createSiwcRecovery, normalizeSiwcAccount, prepareSiwcBrowser, refreshSignIn, siwcErrorFromResponse, siwcErrorText, waitForSignIn } from "./siwc-controls.js";
import { bindWizardNavigation, flashCopied, lostSession, readWizardSession, relmioEnded, showInstallSuccess, takeWizardIntent, whenVisible } from "./session.js";
import { bindFingerprintHelper, bindHostingReadiness, bindSshAuthentication, bindSshStages, clearConnectFindings, clearFieldError, connectStep, createCredentialSshGuard, findingError, markRejectedField, recommendedContainer, renderNextStep, sameSshIdentity, showConnectFindings, supportsServerHosting, topFinding } from "./ssh-form.js";
import { initWizardTopbar } from "./topbar.js";
import { renderConnectRecipe } from "./n8n-recipe.js";

const token = readWizardSession();

const state = {
  step: 1,
  view: "where",
  // The screen each step shows again, for Back and the step track.
  views: { 1: "where", 2: "server", 3: "found", 4: "account", 5: "done" },
  where: "server",
  fingerprint: null,
  discovery: null,
  networks: null,
  n8nVersion: undefined,
  n8nRoute: "new",
  n8nFailure: null,
  planId: null,
  reviewedIdentity: null,
  oauthAttemptId: null,
  oauthRetryError: null,
  oauthLoginGeneration: 0,
  oauthStopped: false,
  signedIn: false,
  operationBusy: false,
  operationAllowedSelector: null,
  operationButton: null,
  operationButtonAriaBusy: null,
  operationButtonLabel: "",
  operationControlObserver: null,
  operationControlStates: [],
  operationFocusControl: null,
  operationLabel: "",
  operationMessageLive: null,
  operationOwner: 0,
  operationProgressStartedAt: 0,
  operationProgressTimer: null,
  catalogLabels: new Map(),
  vpsOwner: null,
  vpsOwnerUnread: null,
  vpsStoppedOwnerReview: null,
  vpsImagesGeneration: 0,
  vpsImagesTimer: null,
  vpsImages: null,
  vpsImagesSurface: "owner",
  vpsModels: null,
  vpsUsage: null,
  vpsUsageError: null,
  planMigrationRequired: false,
  planReplacementRequired: false,
  planResumed: false,
  vpsReconnectRequired: false,
  vpsRecoveryRequested: false,
};

const element = (id) => document.getElementById(id);
function renderReadyRecipe() {
  renderConnectRecipe(element("credential-title"), {
    version: state.n8nVersion,
    companion: "chatgpt", key: element("result-key"), model: element("result-model"),
    url: element("result-url"), keyButton: element("copy-settings"), modelPicker: element("result-model-picker"),
    more: element("result-recipe-more"), announce: setMessage,
  });
}
const message = element("global-message");
const errorBox = element("global-error");
const errorMessage = element("global-error-text");
let sshIdentityDecision = 0;
const sshAuthentication = bindSshAuthentication({ token, trustId: "fingerprint-confirm", onChange: handleVpsConnectionInput, onError: showError, shouldApplyConnectionStatus: () => sshIdentityDecision === 0 });
const hostReport = () => ({
  flow: "chatgpt", container: element("container-select").value, network: element("network-select").value,
});
const sshSession = createCredentialSshGuard({ token, hostReport, onIdentityDecision() { sshIdentityDecision++; }, onMismatch() {
  invalidateReviewedPlan();
  clearEndedVpsConnectionState();
  if (state.step === 5) showVpsImagesIdentityWarning();
  else showStep(2);
} });
setCredentialInputsEnabled(false);

// Step 1: one question per screen. A press answers it and goes on; the All setups list gives both
// answers at once.
const SERVER_LINKS = Object.freeze({ supergrok: "vps-supergrok-start", "local-model": "vps-local-model-start" });
// This computer's page opens on the setup these answers point at.
const LOCAL_INTENTS = Object.freeze({
  chatgpt: "n8n-openai-oauth", claude: "n8n-claude-oauth", supergrok: "n8n-supergrok-oauth", "local-model": "n8n-local-model",
});

function openLocal(intent) {
  const link = element("local-endpoint-link");
  link.dataset.wizardIntent = intent;
  link.click();
}

function choose({ where, ai }) {
  if (state.operationBusy) return undefined;
  clearError();
  if (where === "none") return openLocal("local-n8n-stack");
  if (where) state.where = where;
  if (!ai) return showStep(1, "ai");
  if (ai === "claude") return showStep(1, "claude");
  if (state.where === "computer") return openLocal(LOCAL_INTENTS[ai]);
  return ai === "chatgpt" ? openServer() : element(SERVER_LINKS[ai]).click();
}

for (const button of document.querySelectorAll("[data-where], [data-ai]")) {
  button.addEventListener("click", () => { void choose(button.dataset); });
}
element("all-setups-button").addEventListener("click", () => {
  clearError();
  showStep(1, "all");
});
// The accounts saved here can be paused or signed out without a server.
element("saved-accounts-button").addEventListener("click", async () => {
  clearError();
  try { await loadAccounts(); }
  catch (error) { return showError(error); }
  openAccount(1);
});
// The plan tile serves both places. On this computer it opens the Claude setup there.
element("vps-claude-start").addEventListener("click", (event) => {
  if (state.where !== "computer") return;
  event.preventDefault();
  openLocal(LOCAL_INTENTS.claude);
});
bindWizardNavigation(element("vps-claude-start"), "/claude-vps", token);
bindWizardNavigation(element("vps-claude-manage"), "/claude-vps", token);
initWizardTopbar({
  session: token,
  isBusy: () => state.operationBusy,
  loadProjectMeta: () => api("/api/local/project-meta"),
});
bindHostingReadiness({ flow: "chatgpt", token, announce: setMessage, onChange: syncVpsConnectAction });
bindFingerprintHelper({ valueId: "fingerprint-value", announce: setMessage });
bindSshStages({ formId: "vps-form", scanId: "fingerprint-button", trustId: "fingerprint-confirm", connectId: "connect-button" });

function focusVisible(target) {
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: "start", behavior: "instant" });
}

function setCredentialInputsEnabled(enabled) {
  element("username").disabled = !enabled;
  element("ssh-authentication").disabled = !enabled;
}

function resetFingerprint() {
  invalidateReviewedPlan();
  clearVpsFingerprintReview();
  setCredentialInputsEnabled(false);
}

function clearVpsFingerprintReview() {
  clearConnectFindings();
  state.vpsReconnectRequired = true;
  state.fingerprint = null;
  element("fingerprint-box").hidden = true;
  // A new or abandoned scan also clears the helper's paste and result.
  element("fingerprint-value").textContent = "";
  element("fingerprint-confirm").checked = false;
  element("password").value = "";
  element("password").disabled = true;
  element("connect-button").disabled = true;
  element("connect-button").removeAttribute("data-retry");
  element("connect-button").textContent = "Connect";
  // The next identity to confirm is not the connected server's.
  element("vps-title").textContent = "Connect your server";
}

function handleVpsConnectionInput() {
  invalidateReviewedPlan();
  if (!sshSession.adoptedIdentity()) return;
  if (!state.vpsReconnectRequired) clearVpsFingerprintReview();
  setMessage("Connection details changed. Check the server again.");
}

function handleVpsDestinationInput() {
  resetFingerprint();
  if (sshSession.adoptedIdentity()) setMessage("Connection details changed. Check the server again.");
}

function vpsConnectionMatchesForm(identity) {
  return identity.host === element("host").value &&
    identity.port === Number(element("port").value) &&
    identity.username === element("username").value &&
    identity.authentication === element("ssh-authentication").value;
}

// An open connection needs no new sign-in: the same form then offers Continue and Disconnect.
function syncVpsConnectAction() {
  const identity = sshSession.adoptedIdentity();
  if (identity && !element("host").value) {
    // The connection is older than this page.
    element("host").value = identity.host;
    element("port").value = String(identity.port);
    element("username").value = identity.username;
    element("ssh-authentication").value = identity.authentication;
  }
  const retry = Boolean(identity && !state.vpsReconnectRequired && vpsConnectionMatchesForm(identity));
  const button = element("connect-button");
  if (retry) button.setAttribute("data-retry", "");
  else button.removeAttribute("data-retry");
  button.textContent = retry ? "Continue" : "Connect";
  element("vps-title").textContent = retry ? "Your server is connected" : "Connect your server";
  element("fingerprint-button").disabled = !supportsServerHosting();
  button.disabled = !supportsServerHosting() || (!retry && !(state.fingerprint && element("fingerprint-confirm").checked));
  if (retry && supportsServerHosting()) {
    element("password").value = "";
    element("password").disabled = true;
    element("password").required = false;
  }
}

// One status line for what no screen says by itself. A screen change clears it.
function setMessage(text) {
  if (message.textContent !== text) message.textContent = text;
}

function showError(error, { focus = true } = {}) {
  const text = markRejectedField(error.message ?? "Something went wrong.", element, "global-error-text");
  errorMessage.textContent = error.recovery && error.recovery !== "none" ? siwcErrorText(error) : text;
  // A rejected port or sign-in name sits in More options, so that opens with the error.
  if (["port", "username"].some((id) => element(id).getAttribute("aria-invalid") === "true")) element("server-options").open = true;
  element("global-error-recovery").hidden = error.recovery !== "manage-usage";
  // Help for an unresolved transfer names the Repair row, so Manage stays available.
  if (error.recovery === "resolve-handoff") {
    state.vpsRecoveryRequested = true;
    element("manage-button").hidden = false;
  }
  showErrorNext(error);
  errorBox.hidden = false;
  if (focus) focusVisible(errorBox);
  globalThis.relmioGuide?.error?.(error);
}

function clearError() {
  errorBox.hidden = true;
  errorMessage.textContent = "";
  element("global-error-recovery").hidden = true;
  showErrorNext(null);
  globalThis.relmioGuide?.clearError?.();
}

// What to do next for a coded server-check error, under the error itself.
function showErrorNext(error) {
  renderNextStep(element("global-error-next"), error ? error.finding ?? error.code : null,
    { token, announce: setMessage, withText: false });
}

function validatePlanId(value) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 512 ||
    /[\0\r\n]/u.test(value)
  ) {
    throw new Error("The wizard returned an unexpected plan reference.");
  }
  return value;
}

function invalidateReviewedPlan() {
  state.planId = null;
  state.reviewedIdentity = null;
  state.planMigrationRequired = false;
  state.planReplacementRequired = false;
  element("background-consent").checked = false;
  element("install-images-consent").checked = false;
  element("install-images-row").open = false;
  element("vps-migration-row").hidden = true;
  element("vps-replacement-row").hidden = true;
  element("vps-migration-consent").checked = false;
  element("vps-replacement-consent").checked = false;
  element("install-button").disabled = true;
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    return;
  } catch {
    // Fall back to copying a selection. Focus stays on the copy button.
  }
  const source = document.createElement("pre");
  source.textContent = value;
  source.setAttribute("aria-hidden", "true");
  source.style.position = "fixed";
  source.style.insetInlineStart = "-200vw";
  const selection = document.getSelection();
  const saved = selection.rangeCount ? selection.getRangeAt(0) : null;
  let copied = false;
  try {
    document.body.append(source);
    selection.selectAllChildren(source);
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    source.remove();
    selection.removeAllRanges();
    if (saved) selection.addRange(saved);
  }
  // The generic error avoids exposing copied configuration values.
  if (!copied) throw new Error("The browser refused clipboard access.");
}

function renderHttpRequestBody(model) {
  element("result-http-body").textContent = model
    ? JSON.stringify({
        model,
        messages: [{ role: "user", content: "What is a robot?" }],
      }, null, 2)
    : "";
}


function copyHttpRecipe() {
  return [
    "Method: POST",
    `URL: ${element("result-http-url").textContent}`,
    "Authentication: Generic Credential Type",
    "Generic Auth Type: Bearer Auth",
    "Credential: Relmio sidecar",
    "Bearer token: paste your Relmio key into the credential",
    `Authorization: ${element("result-http-auth").textContent}`,
    "Content-Type: application/json",
    "Send Headers: On",
    "Send Body: On",
    "Body Content Type: JSON",
    "Specify Body: Using JSON",
    "JSON body:",
    element("result-http-body").textContent,
  ].join("\n");
}

function copyValueFor(button) {
  if (button.dataset.copyTarget) {
    return element(button.dataset.copyTarget).textContent;
  }
  if (button.dataset.copyGroup === "http") {
    return copyHttpRecipe();
  }
  return "";
}

function createCopyClickHandler({
  copyValueFor,
  clearError,
  copyText,
  flashCopied,
  setMessage,
  showError,
}) {
  return async function handleCopyClick(event) {
    const button = event.currentTarget;
    const label = button.dataset.copyLabel;
    const value = copyValueFor(button);
    clearError();
    try {
      if (!value) {
        throw new Error("No displayed value is available to copy.");
      }
      await copyText(value);
      flashCopied(button);
      setMessage(`${label} copied.`);
    } catch {
      showError(new Error(`Copy failed. Select the ${label} manually.`));
    }
  };
}

const handleCopyClick = createCopyClickHandler({
  copyValueFor,
  clearError,
  copyText,
  flashCopied,
  setMessage,
  showError,
});

function validateOAuthAttemptId(value) {
  if (typeof value !== "string" || !/^[0-9a-f-]{8,128}$/iu.test(value)) {
    throw new Error(
      "The wizard returned an unexpected sign-in attempt. Start again.",
    );
  }
  return value;
}

function setOAuthStopControlVisible(visible) {
  const stopButton = element("stop-login-button");
  if (!visible && document.activeElement === stopButton) focusVisible(element("operation-progress"));
  stopButton.hidden = !visible;
  stopButton.disabled = !visible;
}

// Waits for the ChatGPT tab: a sign-in that starts now, or one that still ran before a reload.
// `begin` resolves to its attempt.
async function waitForChatGpt(intent, begin) {
  const generation = ++state.oauthLoginGeneration;
  const current = () => state.oauthLoginGeneration === generation;
  try {
    const account = await runOperation(null, "Waiting for ChatGPT", async () => {
      const attemptId = await begin();
      if (!current()) return undefined;
      state.oauthAttemptId = attemptId;
      setOAuthStopControlVisible(true);
      await waitForSignIn(api, attemptId);
      return current() ? siwc.authorized(intent) : undefined;
    }, {
      allowedSelector: OPERATION_ALLOWED_SELECTOR, icon: "message",
      progressNote: "Finish signing in on the ChatGPT tab. This page goes on by itself.",
    });
    if (!current()) return;
    renderAccount();
    if (!account) return;
    state.signedIn = true;
    continueWhenReady();
  } catch (error) {
    if (!current()) return;
    if (error.oauthRetryBlocked === true) state.oauthRetryError = error;
    await siwc.load({ welcome: false }).catch(() => {});
    renderAccount();
    showError(error);
  } finally {
    if (current()) {
      state.oauthAttemptId = null;
      setOAuthStopControlVisible(false);
    }
    if (state.oauthStopped) {
      state.oauthStopped = false;
      if (errorBox.hidden) setMessage("Sign-in stopped. You can start again.");
    }
  }
}

async function signIn(intent) {
  if (state.operationBusy) return;
  // A sign-in that could not be stopped safely blocks the next one until Relmio restarts.
  if (state.oauthRetryError) {
    showError(state.oauthRetryError);
    return;
  }
  clearError();
  invalidateReviewedPlan();
  // The tab is reserved during the press, before any request.
  const signInBrowser = prepareSiwcBrowser(globalThis.window);
  await waitForChatGpt(intent, async () => {
    const result = await api("/api/oauth/login", {
      method: "POST",
      body: { ...intent, launchMode: signInBrowser.launchMode },
    });
    if (!["system-browser", "same-browser"].includes(result.launchMode)) {
      throw new Error(
        "The wizard returned an unexpected sign-in launch mode. Update Relmio and try again.",
      );
    }
    const attemptId = validateOAuthAttemptId(result.attemptId);
    try { signInBrowser.launch(result); }
    catch (error) {
      await api("/api/oauth/cancel", { method: "POST", body: { attemptId } });
      throw error;
    }
    return attemptId;
  });
  signInBrowser.closeUnused();
}

element("stop-login-button").addEventListener("click", async (event) => {
  const stopButton = event.currentTarget;
  const attemptId = state.oauthAttemptId;
  const loginGeneration = state.oauthLoginGeneration;
  if (typeof attemptId !== "string") {
    return;
  }
  clearError();
  try {
    const result = await runActiveOperationTask(
      stopButton,
      "Stopping the sign-in",
      () => api("/api/oauth/cancel", {
        method: "POST",
        body: { attemptId },
      }),
    );
    if (!result) return;
    if (
      state.oauthLoginGeneration !== loginGeneration ||
      result.attemptId !== attemptId ||
      result.status !== "cancelled"
    ) {
      return;
    }
    state.oauthLoginGeneration += 1;
    state.oauthAttemptId = null;
    state.oauthStopped = true;
    setOAuthStopControlVisible(false);
    updateOperationLabel("Stopping the sign-in");
  } catch (error) {
    if (state.oauthLoginGeneration === loginGeneration) {
      if (error.oauthRetryBlocked === true) {
        state.oauthLoginGeneration += 1;
        state.oauthAttemptId = null;
        state.oauthRetryError = error;
        setOAuthStopControlVisible(false);
      }
      showError(error);
    }
  }
});

// Loads the saved accounts once. A failed load is tried again where the next step needs them.
let accountsLoaded = null;
function loadAccounts() {
  accountsLoaded ??= siwc.load({ welcome: false }).then(renderAccount, (error) => {
    accountsLoaded = null;
    throw error;
  });
  return accountsLoaded;
}

// The first question stays usable while this runs. A sign-in that was still open before a reload goes on.
async function initializeVpsWizard() {
  const intent = takeWizardIntent();
  if (intent === "server") void choose({ where: "server" });
  if (intent === "server-chatgpt") void choose({ where: "server", ai: "chatgpt" });
  await loadAccounts();
  if (state.operationBusy) return;
  const result = await api("/api/oauth/status");
  if (result.retryBlocked === true) {
    state.oauthRetryError = Object.assign(new Error(result.error ??
      "ChatGPT sign-in could not be stopped safely. Close the sign-in helper, then restart Relmio."), { retryBlocked: true });
    throw state.oauthRetryError;
  }
  if (result.status !== "pending" || state.operationBusy) return;
  const attemptId = validateOAuthAttemptId(result.attemptId);
  showStep(4, "account");
  await waitForChatGpt({ purpose: "sign-in" }, async () => attemptId);
}

const OPERATION_INTERACTIVE_SELECTOR =
  'button, input, select, textarea, summary, a[href], [contenteditable]';
const OPERATION_ALLOWED_SELECTOR = "#stop-login-button";
const OPERATION_BLOCKED_EVENTS = [
  "click",
  "pointerdown",
  "keydown",
  "beforeinput",
  "input",
  "change",
  "submit",
];
const OPERATION_DEFAULT_NOTE = "This can take a moment. Keep this page open.";

function readOperationAttribute(control, name) {
  return typeof control.getAttribute === "function"
    ? control.getAttribute(name)
    : control.attributes?.get?.(name) ?? null;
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

function isOperationAllowedControl(control) {
  return Boolean(
    control?.closest?.(".rm-guide-layer button, .rm-guide-layer select, .rm-guide-layer summary, [data-guide-help]") ||
    state.operationAllowedSelector &&
    control?.closest?.(state.operationAllowedSelector),
  );
}

function operationControlCandidates() {
  return Array.from(
    document.querySelectorAll?.(OPERATION_INTERACTIVE_SELECTOR) ?? [],
  );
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
  for (const control of node.querySelectorAll?.(
    OPERATION_INTERACTIVE_SELECTOR,
  ) ?? []) {
    lockOperationControl(control);
  }
}

function formatOperationElapsed(elapsedSeconds) {
  const minutes = String(Math.floor(elapsedSeconds / 60)).padStart(2, "0");
  const seconds = String(elapsedSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function updateOperationProgress() {
  const elapsedSeconds = Math.max(
    0,
    Math.floor((Date.now() - state.operationProgressStartedAt) / 1_000),
  );
  const elapsed = formatOperationElapsed(elapsedSeconds);
  const elapsedElement = element("operation-progress-elapsed");
  elapsedElement.textContent = elapsed;
  elapsedElement.setAttribute("datetime", `PT${elapsedSeconds}S`);
}

function updateOperationLabel(label) {
  state.operationLabel = label || "Working";
  element("operation-progress-label").textContent = state.operationLabel;
  element("operation-progress-bar").setAttribute(
    "aria-valuetext",
    state.operationLabel,
  );
  if (state.operationButton) {
    state.operationButton.textContent = state.operationLabel;
  }
  updateOperationProgress();
}

// The working screen takes the panel until the action ends. A button that only holds text carries the
// label too; one with an icon keeps its content.
function startOperation(
  trigger,
  label,
  {
    allowedSelector = null,
    icon = "server",
    progressNote = OPERATION_DEFAULT_NOTE,
  } = {},
) {
  if (state.operationBusy) return false;

  state.operationBusy = true;
  state.operationAllowedSelector = allowedSelector;
  state.operationOwner += 1;
  state.operationFocusControl =
    trigger ??
    (document.activeElement && document.activeElement !== document.body
      ? document.activeElement
      : element("main-content"));
  state.operationButton = trigger?.tagName === "BUTTON" && !trigger.childElementCount ? trigger : null;
  state.operationButtonLabel = state.operationButton?.textContent?.trim?.() ?? "";
  state.operationButtonAriaBusy = state.operationButton
    ? readOperationAttribute(state.operationButton, "aria-busy")
    : null;
  state.operationControlStates = [];
  state.operationLabel = label || "Working";
  state.operationProgressStartedAt = Date.now();

  if (state.operationButton) {
    state.operationButton.setAttribute("aria-busy", "true");
    state.operationButton.textContent = state.operationLabel;
  }
  for (const control of operationControlCandidates()) {
    lockOperationControl(control);
  }

  document.body.dataset.operationBusy = "true";
  element("setup-steps").setAttribute("aria-busy", "true");
  const messageRegion = element("global-message");
  state.operationMessageLive = readOperationAttribute(
    messageRegion,
    "aria-live",
  );
  messageRegion.setAttribute("aria-live", "off");

  element("operation-progress-note").textContent = progressNote;
  element("operation-progress-icon").className = `rm-icon rm-icon--${icon}`;
  const progress = element("operation-progress");
  progress.hidden = false;
  updateOperationLabel(state.operationLabel);
  focusVisible(progress);

  if (typeof MutationObserver !== "undefined" && document.body) {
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

  state.operationProgressTimer = window.setInterval(
    updateOperationProgress,
    1_000,
  );
  return true;
}

function stopOperation(trigger, expectedOwner) {
  if (
    !state.operationBusy ||
    (expectedOwner !== undefined && expectedOwner !== state.operationOwner)
  ) {
    return false;
  }

  if (state.operationProgressTimer !== null) {
    window.clearInterval(state.operationProgressTimer);
  }
  state.operationProgressTimer = null;
  state.operationControlObserver?.disconnect?.();
  state.operationControlObserver = null;
  state.operationBusy = false;

  for (const snapshot of state.operationControlStates) {
    if (snapshot.disabled !== null) {
      snapshot.control.disabled = snapshot.disabled;
    }
    if (snapshot.readOnly !== null) {
      snapshot.control.readOnly = snapshot.readOnly;
    }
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
  updateStepNavigation();
  const trusted = Boolean(state.step !== 5 && state.fingerprint && element("fingerprint-confirm").checked);
  sshAuthentication.sync({ trusted });
  setCredentialInputsEnabled(trusted);

  document.body.dataset.operationBusy = "false";
  element("setup-steps").setAttribute("aria-busy", "false");
  restoreOperationAttribute(
    element("global-message"),
    "aria-live",
    state.operationMessageLive,
  );

  const progress = element("operation-progress");
  // Focus that moved to the guide meanwhile stays there.
  const restoreFocus = progress.contains(document.activeElement);
  progress.hidden = true;
  element("operation-progress-label").textContent = "No operation is running.";
  const elapsedElement = element("operation-progress-elapsed");
  elapsedElement.textContent = "00:00";
  elapsedElement.setAttribute("datetime", "PT0S");
  element("operation-progress-bar").setAttribute(
    "aria-valuetext",
    "No operation is running.",
  );
  element("operation-progress-note").textContent = OPERATION_DEFAULT_NOTE;

  const activeButton = state.operationButton;
  if (activeButton) {
    restoreOperationAttribute(
      activeButton,
      "aria-busy",
      state.operationButtonAriaBusy,
    );
    activeButton.textContent = state.operationButtonLabel;
  }

  const focusControl = state.operationFocusControl ?? trigger ?? null;
  if (restoreFocus) {
    if (focusControl) focusVisible(focusControl);
    // A control that is off, gone or folded away by now takes no focus, so the title does.
    if (document.activeElement !== focusControl) focusTitle();
  }

  state.operationButton = null;
  state.operationAllowedSelector = null;
  state.operationButtonAriaBusy = null;
  state.operationButtonLabel = "";
  state.operationFocusControl = null;
  state.operationLabel = "";
  state.operationMessageLive = null;
  state.operationProgressStartedAt = 0;
  return true;
}

async function runOperation(trigger, label, work, options) {
  if (!startOperation(trigger, label, options)) return undefined;
  const operationOwner = state.operationOwner;
  try {
    return await work();
  } finally {
    stopOperation(trigger, operationOwner);
  }
}

async function runActiveOperationTask(button, label, work) {
  if (!state.operationBusy || !isOperationAllowedControl(button)) {
    return undefined;
  }
  const operationOwner = state.operationOwner;
  const previousLabel = state.operationLabel;
  const previousButtonLabel = button.textContent;
  const previousDisabled = button.disabled;
  const previousAriaBusy = readOperationAttribute(button, "aria-busy");
  updateOperationLabel(label);
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.textContent = label;
  try {
    return await work();
  } finally {
    button.disabled = previousDisabled;
    restoreOperationAttribute(button, "aria-busy", previousAriaBusy);
    button.textContent = previousButtonLabel;
    if (
      state.operationBusy &&
      state.operationOwner === operationOwner
    ) {
      updateOperationLabel(previousLabel);
    }
  }
}

function blockOperationInteraction(event) {
  if (
    !state.operationBusy ||
    // Tab and Shift+Tab still move focus; activation and input stay blocked.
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

for (const eventName of OPERATION_BLOCKED_EVENTS) {
  document.addEventListener(eventName, blockOperationInteraction, true);
}
// The current screen's title takes the focus when nothing else can.
function focusTitle() {
  const heading = document.querySelector?.("[data-step]:not([hidden]) h2");
  if (heading) focusVisible(heading);
}

const STEP_LABELS = ["Choose", "Server", "n8n", "Install", "Done"];

function updateStepNavigation() {
  element("setup-progress-label").textContent = `Step ${state.step} of 5 · ${STEP_LABELS[state.step - 1]}`;
  for (const button of document.querySelectorAll("[data-step-target]")) {
    const target = Number(button.dataset.stepTarget);
    button.disabled = state.operationBusy || state.step === 5 || !Number.isInteger(target) || target < 1 || target >= state.step;
  }
}

// Every step has one or more screens. A step without a named screen shows the one it had last.
function showStep(step, view = state.views[step]) {
  state.step = step;
  state.view = view;
  if (view !== "manage") state.views[step] = view;
  if (view !== "account") state.signedIn = false;
  document.body.dataset.currentStep = String(step);
  if (step !== 5) element("install-success").classList.toggle("rm-install-success", false);
  if (step === 2) syncVpsConnectAction();
  // A typed password does not wait in a hidden field.
  else element("password").value = "";
  setMessage("");
  let heading = null;
  for (const panel of document.querySelectorAll("[data-view]")) {
    const active = panel.dataset.view === view;
    panel.hidden = !active;
    if (active) heading = panel.querySelector("h2");
  }
  for (const actions of document.querySelectorAll("[data-actions]")) {
    actions.hidden = !actions.dataset.actions.split(" ").includes(view);
  }
  element("back-button").hidden = view === "where" || view === "done";
  for (const marker of document.querySelectorAll("[data-step-marker]")) {
    const markerStep = Number(marker.dataset.stepMarker);
    if (markerStep < step) marker.setAttribute("data-state", "done");
    else marker.removeAttribute("data-state");
    if (markerStep === step) marker.setAttribute("aria-current", "step");
    else marker.removeAttribute("aria-current");
  }
  updateStepNavigation();
  if (heading) focusVisible(heading);
}

document.querySelector(".rm-skip-link")?.addEventListener("click", (event) => {
  event.preventDefault();
  focusTitle();
});

function goToEarlierStep(target) {
  if (state.operationBusy || state.step === 5 || !Number.isInteger(target) || target < 1 || target >= state.step) return;
  clearError();
  invalidateReviewedPlan();
  if (target !== 3 || state.views[3] === "pick") showStep(target);
  // A sign-in that went on after a reload has no n8n to go back to.
  else if (!state.discovery) showStep(2);
  else showN8nResult();
}

const PREVIOUS_QUESTION = Object.freeze({ ai: "where", claude: "ai", all: "where", account: "all" });
function goBack() {
  if (state.operationBusy) return;
  if (state.step === 1) {
    clearError();
    showStep(1, PREVIOUS_QUESTION[state.view]);
  } else if (state.view === "manage") {
    clearError();
    showN8nResult();
  } else if (state.view === "review" && !state.planResumed) {
    clearError();
    invalidateReviewedPlan();
    showStep(4, "account");
  } else goToEarlierStep(state.step - 1);
}


// "Nothing changes until you approve." is not true while an approved change runs, so it steps aside.
let runningChanges = 0;
async function duringChange(change) {
  runningChanges += 1;
  element("approval-note").hidden = true;
  try { return await change(); }
  finally {
    runningChanges -= 1;
    element("approval-note").hidden = runningChanges > 0;
  }
}

// Every approved change to the server is sent as confirmed, and nothing else is.
function api(path, options = {}) {
  return options.body?.confirmed === true ? duringChange(() => send(path, options)) : send(path, options);
}

async function send(path, { method = "GET", body }) {
  if (!token) throw lostSession();
  if (path.startsWith("/api/siwc/vps/")) await sshSession.adoptCurrent();
  else await sshSession.before(path);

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
    throw new Error(
      "The wizard returned an unreadable response. Restart the setup command and try again.",
    );
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error(
      "The wizard returned an unexpected response. Restart the setup command and try again.",
    );
  }
  if (!response.ok) {
    const error = siwcErrorFromResponse(result, response.status);
    error.oauthRetryBlocked = result.retryBlocked === true;
    throw error;
  }
  try {
    if (path === "/api/siwc/vps/status") await sshSession.adoptCurrent();
    else await sshSession.after(path, result);
  } catch (error) {
    // Install, resume and replacement share this receipt. Only pending images need an SSH recheck.
    if (path !== "/api/install") throw error;
    return { ...result, sshIdentityUnverified: true };
  }
  return result;
}

const siwc = createSiwcControls({
  root: element("vps-siwc"),
  api,
  onChange() {
    invalidateReviewedPlan();
    state.catalogLabels.clear();
    // Another account here ends a paused connection's look-up on the server, but not a sign-out.
    if (state.vpsStoppedOwnerReview?.account.session !== "signed-out") state.vpsStoppedOwnerReview = null;
    if (state.vpsOwner) state.vpsOwner.checkedAt = 0;
    // The card draws itself after this call.
    window.setTimeout(() => { renderAccount(); continueWhenReady(); }, 0);
  },
  onLogin(intent) { void signIn(intent); },
  onError: showError,
});
const siwcPart = (name) => element("vps-siwc").querySelector(`[data-siwc="${name}"]`);
siwcPart("recover").addEventListener("click", () => { void openRepair(); });

const planReady = (account) => accountUiState(account) === "plan-active" && !account.needsPlanWelcome;

const ACCOUNT_TITLES = Object.freeze({
  new: "Sign in with ChatGPT",
  "signed-out": "Sign in to ChatGPT again",
  reauthorize: "Sign in to ChatGPT again",
  "identity-only": "Allow ChatGPT plan use",
  "plan-paused": "Use your ChatGPT plan?",
  "plan-active": "Use this ChatGPT account?",
  "handoff-pending": "Finish the earlier setup first",
  transferred: "Sign in with ChatGPT",
  "host-unavailable": "Use another ChatGPT account",
});

// The account screen's title and main button. The card shows its own button while the account needs
// something; otherwise the footer leads, also when no saved account is chosen or usable.
function renderAccount() {
  const account = siwc.selected();
  const mode = accountUiState(account);
  const limited = siwc.isUsageLimited();
  const picker = siwcPart("account");
  const saved = !siwcPart("account-row").hidden;
  const others = [...picker.options].some((option) => option.value && !option.disabled && option.value !== picker.value);
  element("signin-title").textContent = limited ? "ChatGPT usage limit reached"
    : mode === "plan-active" && account.needsPlanWelcome ? "Read the plan notice"
      : mode === "new" && saved ? "Which ChatGPT account?" : ACCOUNT_TITLES[mode];
  const action = planReady(account) && !limited ? "continue"
    : mode === "handoff-pending" ? "repair"
      : saved && ["new", "host-unavailable"].includes(mode) ? others ? "pick" : mode === "new" ? "sign-in" : null
        : null;
  const button = element("account-button");
  button.hidden = !action;
  button.dataset.action = action ?? "";
  button.textContent = action === "repair" ? "Repair" : action === "sign-in" ? "Sign in" : "Continue";
  // A usage limit makes Manage usage the main button, so it leaves More.
  siwcPart(limited ? "lead" : "more-actions").append(siwcPart("usage"));
}

element("account-button").addEventListener("click", (event) => {
  const { action } = event.currentTarget.dataset;
  if (action === "continue") void continueWithAccount();
  else if (action === "repair") void openRepair();
  else if (action === "sign-in") void signIn({ purpose: "sign-in" });
  else {
    const picker = siwcPart("account");
    picker.focus();
    picker.showPicker?.();
  }
});

// Step 4 opens it before an install, step 1 from the list of all setups.
function openAccount(step = 4) {
  renderAccount();
  showStep(step, "account");
  if (siwc.isPreview()) setMessage("Preview: sign-in and installation are off.");
  siwc.showWelcome();
}

// Before an install, a sign-in that is ready to use goes on by itself, also once its plan notice is read.
function continueWhenReady() {
  if (!state.signedIn || state.operationBusy || state.step !== 4 || state.view !== "account" ||
      !planReady(siwc.selected()) || siwc.isUsageLimited()) return;
  state.signedIn = false;
  void continueWithAccount();
}

// From the list of all setups, or after a reload during the sign-in, the server comes first.
function continueWithAccount() {
  return state.step === 4 && state.discovery ? reviewPlan() : openServer();
}

function fillSelect(select, items, selectedValue) {
  select.replaceChildren();
  for (const item of items) {
    const option = document.createElement("option");
    option.value = item.value;
    option.textContent = item.label;
    option.selected = item.value === selectedValue;
    select.append(option);
  }
}

function replaceReviewItems(id, items) {
  element(id).replaceChildren(
    ...items.map((item) => {
      const listItem = document.createElement("li");
      listItem.textContent = item;
      return listItem;
    }),
  );
}

// The server as a person signs in to it. The usual port goes without saying.
const serverName = (identity) => identity
  ? `${identity.username}@${identity.host}${identity.port === 22 ? "" : `:${identity.port}`}` : "this server";
const n8nTarget = () => ({ containerName: element("container-select").value, networkName: element("network-select").value });
const accountName = (account) => account.email ?? account.label;

function renderReview(plan) {
  const identity = sshSession.adoptedIdentity();
  if (!identity || !sameSshIdentity(identity, state.reviewedIdentity ?? identity)) {
    invalidateReviewedPlan();
    throw new Error("Relmio could not confirm the server again. Go back to Server, disconnect, then connect again.");
  }
  if (plan.operationLockPath !== "/docker/n8n-openai-oauth/.openai-oauth-operation.lock" ||
      plan.temporaryBuildStatePath !== "/docker/n8n-openai-oauth/.openai-oauth-operation.lock/buildx") {
    throw new Error("This plan would change more than Relmio may. Press Continue for a fresh plan.");
  }
  const account = normalizeSiwcAccount(plan.account);
  if ((!plan.resumeRequired && account.registrationId !== siwc.selected()?.registrationId) ||
      !/^[a-f0-9]{64}$/u.test(plan.n8nContainerId ?? "") ||
      !/^[a-f0-9]{64}$/u.test(plan.networkId ?? "") ||
      (plan.migrationRequired && (plan.legacyResourcesPreserved !== true ||
        plan.requiresMigrationConsent !== true)) ||
      (plan.replacementRequired && (plan.oldSessionSignedOut !== true ||
        plan.oldHistoryRetained !== true || plan.requiresReplacementConsent !== true)) ||
      (plan.migrationRequired && plan.replacementRequired)) {
    throw new Error("The ChatGPT account or the server changed. Press Continue for a fresh plan.");
  }
  state.planMigrationRequired = plan.migrationRequired === true;
  state.planReplacementRequired = plan.replacementRequired === true;
  state.planResumed = Boolean(plan.resumeRequired);
  element("review-new-key").hidden = !state.planResumed;
  element("vps-migration-row").hidden = !state.planMigrationRequired;
  element("vps-replacement-row").hidden = !state.planReplacementRequired;
  for (const id of ["background-consent", "vps-migration-consent", "vps-replacement-consent", "install-images-consent"]) {
    element(id).checked = false;
  }
  element("install-images-row").open = false;
  element("review-details").open = false;
  const recipient = serverName(identity);
  element("review-place").textContent = recipient;
  element("review-account").textContent = accountName(account);
  element("review-intro").textContent = plan.resumeRequired
    ? `Resume owned installation ${plan.staging.installId.slice(0, 12)} from ${plan.staging.stage}. Existing files stay in place; a completed transfer rotates the one-time key.`
    : "Only the reviewed Relmio sidecar changes. Nothing is written until you press Install.";
  element("review-registration").textContent =
    `${account.label}${account.email ? ` (${account.email})` : ""} · ${account.registrationId.slice(-8)}`;
  element("review-network").textContent = plan.networkName;
  element("review-destination").textContent =
    `${plan.containerName} (${plan.n8nContainerId.slice(0, 12)}) / ${plan.networkName} (${plan.networkId.slice(0, 12)})`;
  element("review-endpoint").textContent = plan.endpointHostname;
  replaceReviewItems("review-will-list", [
    state.planMigrationRequired
      ? "Stop only the attested old Relmio sidecar. Keep its old auth credential offline."
      : state.planReplacementRequired
        ? "Replace only the signed-out, ownership-attested sidecar. Retain its old mapping offline."
        : "Create or update only /docker/n8n-openai-oauth.",
    "Transfer the selected registration to this user-controlled installation.",
    "Build and start only the private sidecar.",
    "Keep 31 days of request and token counts here.",
  ]);
  replaceReviewItems("review-build-list", [
    `After you confirm, use a temporary root-only Buildx folder at ${plan.temporaryBuildStatePath}. If cleanup is uncertain, that folder and its lock may remain for you to inspect.`,
    "Build only managed runtime files. The selected registration is transferred separately, outside the build context. Cleanup does not change n8n or model caches.",
    "The sidecar keeps daily request and token counts on this server for 31 days, with no prompts or answers. Relmio reads them only when you press Refresh usage.",
  ]);
  element("install-images-confirm-label").textContent =
    `I understand. After installation, start Codex sign-in for images on ${recipient}.`;
  state.reviewedIdentity = identity;
}

function showReview(plan) {
  const planId = validatePlanId(plan.planId);
  renderReview(plan);
  state.planId = planId;
  element("install-button").disabled = true;
  showStep(4, "review");
}

// Step 3 finds everything by itself after the connection: n8n, its network and what Relmio installed
// there before. These functions only read.
async function discover() {
  const discovery = await api("/api/discover", {
    method: "POST",
    body: {},
  });
  if (discovery.containers.length === 0) {
    // A finding names a stopped n8n, a custom image or what runs instead, with its next step.
    const finding = topFinding(discovery.findings, "chatgpt");
    if (finding) throw findingError(finding);
    // An older server says what it looked for when it has that sentence.
    throw Object.assign(new Error(typeof discovery.noneFoundMessage === "string" && discovery.noneFoundMessage.length <= 240
      ? discovery.noneFoundMessage : "No running official n8n container was found."), { title: "No n8n found" });
  }
  return discovery;
}

// A preview has no installed connection to read.
async function readVpsOwner(target) {
  return siwc.isPreview() ? { state: "absent" } : api("/api/siwc/vps/status", { method: "POST", body: target });
}

// A refused read of the installed connection is an answer too, because it may hide one.
async function inspectN8n(containerName) {
  const networks = await api("/api/networks", { method: "POST", body: { containerName } });
  const networkName = networks.networks.includes(networks.recommended) ? networks.recommended : networks.networks[0];
  if (!networkName) return { networks };
  updateOperationLabel("Looking for an earlier setup");
  try {
    return { networks, owner: await readVpsOwner({ containerName, networkName }) };
  } catch (error) {
    if (error.sshIdentityUnverified) throw error;
    return { networks, unread: error.message };
  }
}

// `connect` opens or confirms the connection first. Its failure belongs to the server form; every
// later one is this step's answer.
async function lookForN8n(button, { label = "Looking for your n8n", connect } = {}) {
  clearError();
  invalidateReviewedPlan();
  let connected = !connect;
  let found;
  try {
    found = await runOperation(button, label, async () => {
      if (connect) {
        await connect();
        connected = true;
        updateOperationLabel("Looking for your n8n");
      }
      const discovery = await discover();
      // Only the person knows which of several main n8n they mean.
      const several = discovery.containers.filter((container) => container.roleHint === "main").length > 1;
      return { discovery, ...(several ? {} : await inspectN8n(recommendedContainer(discovery.containers))) };
    }, { progressNote: "Relmio only looks. Nothing changes on your server." });
  } catch (error) {
    if (error.code === "ssh_identity_review_required") resetFingerprint();
    if (!connected || error.sshIdentityUnverified) {
      showStep(2);
      if (error.message !== "Connect to the VPS first.") showError(error);
      return;
    }
    found = { failure: error };
  }
  if (found) renderDiscovery(found);
}

// An open connection skips the server form.
function openServer() {
  return lookForN8n(null, { label: "Checking your server", connect: () => sshSession.adoptCurrent() });
}

// What was read before belongs to another look, and maybe to another server, so it goes first.
function renderDiscovery({ discovery = null, failure = null, ...found }) {
  resetVpsOwner();
  clearConnectFindings();
  state.discovery = discovery;
  state.networks = null;
  state.n8nVersion = undefined;
  state.n8nFailure = failure;
  showN8nChoices(false);
  element("network-select").replaceChildren();
  fillSelect(element("container-select"), (discovery?.containers ?? []).map((container) => ({
    value: container.name,
    label: `${container.name} - ${container.image}`,
  })), recommendedContainer(discovery?.containers));
  if (found.networks) return renderN8n(found);
  if (failure) return showN8nResult();
  element("n8n-tiles").replaceChildren(...discovery.containers.map(n8nTile));
  return showStep(3, "pick");
}

function n8nTile({ name, composeProject, image }) {
  const tile = document.createElement("button");
  const icon = document.createElement("span");
  const mark = document.createElement("span");
  const title = document.createElement("span");
  const text = document.createElement("span");
  tile.type = "button";
  tile.className = "rm-choice rm-choice--tile";
  icon.className = "rm-choice__icon";
  icon.setAttribute("aria-hidden", "true");
  mark.className = "rm-icon rm-icon--workflow";
  icon.append(mark);
  title.className = "rm-choice__title";
  title.textContent = name;
  text.className = "rm-choice__text";
  text.textContent = composeProject ? `Project ${composeProject}` : image;
  tile.append(icon, title, text);
  tile.addEventListener("click", () => {
    element("container-select").value = name;
    void chooseN8n(tile);
  });
  return tile;
}

// Another n8n or network starts this step's look again from there.
async function chooseN8n(control) {
  clearError();
  invalidateReviewedPlan();
  resetVpsOwner();
  clearConnectFindings();
  // The networks and version belong to the n8n that was chosen before.
  state.networks = null;
  state.n8nVersion = undefined;
  element("network-select").replaceChildren();
  const { containerName } = n8nTarget();
  try {
    const found = await runOperation(control, "Checking this n8n", () => inspectN8n(containerName));
    if (found) renderN8n(found);
  } catch (error) {
    if (error.sshIdentityUnverified) return showError(error);
    state.n8nFailure = error;
    showN8nResult();
  }
}

function renderN8n({ networks, owner, unread = null }) {
  state.networks = networks;
  // Kept for the last step's recipe, which outlives the connection.
  state.n8nVersion = networks.probe?.n8n?.version;
  fillSelect(
    element("network-select"),
    networks.networks.map((network) => ({ value: network, label: network })),
    networks.recommended,
  );
  sshSession.refreshHostReport();
  showNetworkFindings();
  state.vpsOwnerUnread = unread;
  if (owner) acceptVpsOwner(owner);
  showN8nResult();
}

// The reason for an automatic pick and the top warning go into Details. A finding that stops this
// setup becomes the step's answer.
function showNetworkFindings() {
  const failure = showConnectFindings({ discovery: state.discovery, networks: state.networks, network: element("network-select").value,
    flow: "chatgpt", token, announce: setMessage });
  state.n8nFailure = failure ? findingError(failure) : null;
}

element("container-select").addEventListener("change", (event) => { void chooseN8n(event.currentTarget); });

element("network-select").addEventListener("change", async (event) => {
  clearError();
  invalidateReviewedPlan();
  resetVpsOwner();
  sshSession.refreshHostReport();
  showNetworkFindings();
  await checkVpsOwner(event.currentTarget, { quiet: true });
  showN8nResult();
});

function showN8nChoices(open) {
  element("n8n-choices").hidden = !open;
  element("n8n-change").setAttribute("aria-expanded", String(open));
}
element("n8n-change").addEventListener("click", () => showN8nChoices(element("n8n-choices").hidden));

// Change n8n on another screen opens the same two choices.
function changeN8n() {
  clearError();
  renderN8nFacts();
  showN8nChoices(true);
  element("review-button").textContent = "Continue";
  element("review-button").disabled = false;
  element("change-n8n-button").hidden = true;
  showStep(3, "found");
  focusVisible(element("container-select"));
}
element("change-n8n-button").addEventListener("click", changeN8n);
element("manage-change-n8n").addEventListener("click", changeN8n);

function renderN8nFacts() {
  element("n8n-version").textContent = state.n8nVersion ? `n8n ${state.n8nVersion}` : "n8n";
  element("n8n-place").textContent = [n8nTarget().containerName, sshSession.adoptedIdentity()?.host].filter(Boolean).join(" on ");
  element("n8n-unread").hidden = !state.vpsOwnerUnread;
  // After a change whose result could not be read, nobody knows that nothing changed.
  element("n8n-unchanged").hidden = Boolean(state.vpsOwnerUnread);
  element("vps-owner-pending").textContent = state.vpsOwnerUnread ?? "";
}

// The installed account can be signed in here as well, for another connection. The server refuses it
// as its own replacement.
const canReplace = (owner, selected) => planReady(selected) && selected.registrationId !== owner?.registrationId;

// What the installed connection needs next. Its screen has one main button for it.
function vpsRoute(owner, selected) {
  const account = owner?.account;
  switch (owner?.state) {
    case "owned":
      if (account?.ownership !== "owned") return "recover";
      // A new sign-in goes to Relmio's own build, so an image from elsewhere is replaced first.
      if (owner.rebuilt) return "update";
      if (account.session !== "connected" || account.planPermission !== "granted") return "refresh";
      if (owner.runtimeUpdateAvailable) return "update";
      return account.planEnabled ? "working" : "start";
    case "updating": return owner.stage === "missing" ? "repair" : "finish";
    case "staged":
    case "partial": return "recover";
    case "stopped":
      if (owner.rebuilt) return "update";
      if (!owner.reviewedStopped || !account) return "inspect";
      if (account.session === "connected" && account.planPermission === "granted") return "start";
      // Signed out: another account that is ready here takes over, otherwise the same one signs in again.
      return account.session === "signed-out" && canReplace(owner, selected) ? "replace" : "refresh";
    case "legacy": return "migrate";
    default: return "new";
  }
}

const N8N_SCREENS = Object.freeze({
  refresh: { tone: "warning", icon: "user", title: "Sign in to ChatGPT again", action: "Refresh sign-in",
    text: ({ account }) => `${account.session === "signed-out" ? "Relmio is signed out of ChatGPT on this server"
      : account.session === "connected" ? "ChatGPT no longer lets Relmio use your plan"
        : "Your ChatGPT sign-in on this server has ended"}, so n8n can't use it. Your key stays the same.` },
  update: { icon: "download", title: "A Relmio update is ready", action: "Update",
    text: ({ rebuilt }) => rebuilt ? "This Relmio was rebuilt by someone else. The update brings the original back. Your sign-in and key stay the same."
      : "About a minute. Your sign-in and key stay the same." },
  repair: { tone: "warning", icon: "wrench", title: "Relmio needs a repair", action: "Repair",
    text: () => "Its program was removed from this server. Your sign-in and key are still there." },
  finish: { tone: "warning", icon: "download", title: "An update did not finish", action: "Finish update",
    text: () => "About a minute. Your sign-in and key stay the same." },
  working: { tone: "success", icon: "check", title: "Relmio is working", action: "Add another AI",
    text: ({ account }) => `n8n uses ChatGPT as ${accountName(account)}.` },
  recover: { tone: "warning", icon: "wrench", title: "An earlier setup did not finish", action: "Repair",
    text: () => "Relmio can check what is there and finish it." },
  inspect: { tone: "warning", icon: "power", title: "Relmio is stopped", action: "Look it up",
    text: () => "First, look up which ChatGPT account it uses. Then you can start it again." },
  start: { tone: "warning", icon: "power", title: "Relmio is stopped", action: "Start",
    text: ({ account }) => `Start it again on ${serverName(sshSession.adoptedIdentity())} for ${accountName(account)}?` },
  replace: { icon: "user", title: "Relmio is signed out", action: "Continue",
    text: () => "You can go on with the ChatGPT account on this computer. n8n then needs a new key." },
  migrate: { icon: "package", title: "An older Relmio is here", action: "Continue",
    text: () => "Relmio can replace it with the new ChatGPT sign-in. n8n then needs a new key." },
});

// The one screen for what was found, with the one button that leads on. A lost connection has already
// moved the page to the server form, which then stays.
function showN8nResult() {
  if (!sshSession.adoptedIdentity()) return;
  const { vpsOwner: owner, n8nFailure: failure } = state;
  const route = failure ? "failed" : vpsRoute(owner, siwc.selected());
  state.n8nRoute = route;
  renderN8nFacts();
  element("change-n8n-button").hidden = !failure ||
    ((state.discovery?.containers.length ?? 0) < 2 && (state.networks?.networks.length ?? 0) < 2);
  element("manage-button").hidden = !state.vpsRecoveryRequested && !state.vpsOwnerUnread && vpsRoute(owner, null) === "new";
  element("vps-owner-background-row").hidden = route !== "start";
  element("vps-owner-background-confirm").checked = false;
  updateVpsOwnerApproval();
  const button = element("review-button");
  if (route === "new") {
    button.textContent = "Continue";
    // A choice under Change keeps its place while the answer stays the same.
    if (state.view !== "found" || element("n8n-choices").hidden) showStep(3, "found");
    return;
  }
  const step = failure ? connectStep(failure.finding ?? failure.code) : null;
  const screen = N8N_SCREENS[route] ?? { tone: "danger", icon: "alert", action: "Check again",
    title: step?.title ?? failure.title ?? "The check did not finish", text: () => step?.text ?? failure.message };
  showN8nChoices(false);
  button.textContent = screen.action;
  element("installed-state").dataset.tone = screen.tone ?? "";
  element("installed-icon").className = `rm-icon rm-icon--${screen.icon}`;
  element("installed-title").textContent = screen.title;
  element("installed-text").textContent = screen.text(owner);
  renderNextStep(element("installed-next"), failure ? failure.finding ?? failure.code : null,
    { token, announce: setMessage, withText: false });
  showStep(3, "installed");
  if (failure) globalThis.relmioGuide?.error?.(failure);
}

const SIDECAR_REFUSALS = new Set(["vps_sidecar_owned", "vps_sidecar_updating", "vps_sidecar_staged", "vps_sidecar_partial"]);
// Leave a minute for the server check. A replacement can include a ten-minute sign-in after sign-out.
const recentOwnerReview = (time, owner) =>
  time > Date.now() - (owner?.account?.session === "signed-out" ? 14 : 4) * 60_000;

function vpsOwnerFresh(owner = state.vpsOwner) {
  return Boolean(owner && recentOwnerReview(owner.checkedAt) &&
    (!owner.reviewedStopped || recentOwnerReview(owner.reviewedAt, owner)));
}

element("review-button").addEventListener("click", (event) => { void takeN8nAction(event.currentTarget); });

// Nothing here writes by itself; every write keeps its own confirmation.
async function takeN8nAction(button) {
  clearError();
  const route = state.n8nRoute;
  // Change n8n was opened from another answer, which Continue shows again.
  if (state.view === "found" && route !== "new") return showN8nResult();
  if (route === "failed") return lookForN8n(button);
  if (route === "working") return choose({ where: "server" });
  try { await loadAccounts(); }
  catch (error) { return showError(error); }
  if (!vpsOwnerFresh()) {
    // Without a ready account here, only the server tells a new setup from an installed one, so a
    // refused read stops here and says why. With one, the server still refuses a second install.
    const required = Boolean(state.vpsOwner) || !planReady(siwc.selected());
    if (!await checkVpsOwner(null, { quiet: !required }) && required) return renderN8nFacts();
    if (!sshSession.adoptedIdentity()) return undefined;
    // The server may have another answer by now. Show it instead of acting on the old one.
    if (vpsRoute(state.vpsOwner, siwc.selected()) !== route) return showN8nResult();
  }
  if (route === "refresh") return refreshVpsSignIn();
  if (["update", "finish", "repair"].includes(route)) return updateRelmio(button);
  if (route === "recover") return openManage("manage-repair");
  if (route === "inspect") return inspectStoppedOwner(button);
  if (route === "start") return manageVpsOwner("enable-plan", button);
  return openAccount();
}

async function reviewPlan() {
  clearError();
  invalidateReviewedPlan();
  try {
    const plan = await runOperation(null, "Preparing your setup", async () => {
      const models = await siwc.catalog();
      if (models.length === 0) throw new Error("No models are listed for this selected ChatGPT account.");
      state.catalogLabels = new Map(models.map(({ slug, display_name }) => [slug, display_name]));
      return api("/api/plan", { method: "POST", body: n8nTarget() });
    }, { icon: "list-checks", progressNote: "Relmio only looks. You approve the setup next." });
    if (plan) showReview(plan);
  } catch (error) {
    // A new install is refused where Relmio already runs. Its own screen follows, so the refusal is
    // never a dead end.
    if (SIDECAR_REFUSALS.has(error.code)) {
      state.vpsRecoveryRequested = true;
      const read = await checkVpsOwner(null, { quiet: true });
      showN8nResult();
      if (read && state.n8nRoute !== "new") return;
    }
    showError(error);
  }
}

function updateInstallApproval() {
  const sameServer = sameSshIdentity(state.reviewedIdentity, sshSession.adoptedIdentity());
  if (!sameServer && element("background-consent").checked) {
    invalidateReviewedPlan();
    showError(new Error("The server changed. Go back to Server and connect again for a fresh plan."));
    return;
  }
  element("install-button").disabled = !(sameServer && state.planId && element("background-consent").checked &&
    (!state.planMigrationRequired || element("vps-migration-consent").checked) &&
    (!state.planReplacementRequired || element("vps-replacement-consent").checked));
}

function clearEndedVpsConnectionState() {
  state.discovery = null;
  state.networks = null;
  clearVpsFingerprintReview();
  setCredentialInputsEnabled(false);
  element("container-select").replaceChildren();
  element("network-select").replaceChildren();
  element("ssh-disconnect").hidden = true;
  resetVpsOwner();
}

element("fingerprint-button").addEventListener("click", async (event) => {
  if (!supportsServerHosting()) return;
  const button = event.currentTarget;
  clearError();
  resetFingerprint();
  for (const id of ["host", "port"]) {
    const input = element(id);
    if (!input.checkValidity()) {
      input.setAttribute("aria-invalid", "true");
      // The port sits in More options, where a closed disclosure could not take focus.
      if (id === "port") element("server-options").open = true;
      focusVisible(input);
      input.reportValidity();
      return;
    }
  }
  const operationOwner = state.operationOwner + 1;
  try {
    const result = await runOperation(
      button,
      "Finding your server",
      () => api("/api/ssh/fingerprint", {
        method: "POST",
        body: {
          host: element("host").value,
          port: element("port").value,
        },
      }),
      { progressNote: "Relmio only asks who it is. No password is sent." },
    );
    if (!result || operationOwner !== state.operationOwner) return;
    for (const id of ["host", "port"]) clearFieldError(element(id), "global-error-text");
    state.fingerprint = result.fingerprint;
    element("fingerprint-value").textContent = result.fingerprint;
    element("fingerprint-box").hidden = false;
    element("fingerprint-confirm").checked = false;
    element("password").value = "";
    element("password").disabled = true;
    setCredentialInputsEnabled(false);
    element("connect-button").disabled = true;
    if (document.activeElement === button && !state.operationBusy) {
      focusVisible(element("fingerprint-title"));
    }
  } catch (error) {
    if (operationOwner === state.operationOwner) {
      showError(error, { focus: document.activeElement === button });
    }
  }
});

element("fingerprint-confirm").addEventListener("change", (event) => {
  invalidateReviewedPlan();
  const confirmed = event.currentTarget.checked;
  sshAuthentication.sync({ trusted: confirmed });
  setCredentialInputsEnabled(confirmed && Boolean(state.fingerprint));
  element("connect-button").disabled = !confirmed || !supportsServerHosting();
  if (!confirmed) element("password").value = "";
});

element("host").addEventListener("input", handleVpsDestinationInput);
element("port").addEventListener("input", handleVpsDestinationInput);
for (const id of ["host", "port", "username"]) {
  element(id).addEventListener("input", () => clearFieldError(element(id), "global-error-text"));
}
element("password").addEventListener("input", invalidateReviewedPlan);

element("vps-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = element("connect-button");
  if (state.operationBusy || !supportsServerHosting()) return;
  clearError();
  const identity = sshSession.adoptedIdentity();
  const retry = identity && !state.vpsReconnectRequired;
  if ((retry && !vpsConnectionMatchesForm(identity)) ||
      (!retry && (!state.fingerprint || !element("fingerprint-confirm").checked))) {
    resetFingerprint();
    showError(new Error("These details are new. Press Continue, then confirm that this is your server."));
    return;
  }
  try {
    await lookForN8n(button, retry ? {} : {
      label: "Connecting to your server",
      async connect() {
        await api("/api/ssh/connect", {
          method: "POST",
          body: sshAuthentication.request(state.fingerprint),
        });
        state.vpsReconnectRequired = false;
        state.fingerprint = null;
        element("fingerprint-box").hidden = true;
        element("fingerprint-value").textContent = "";
        element("fingerprint-confirm").checked = false;
        clearFieldError(element("username"), "global-error-text");
      },
    });
  } finally {
    element("password").value = "";
    syncVpsConnectAction();
  }
});

element("install-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  clearError();
  // The press below the named server is the final confirmation. These approvals stay separate.
  if (!state.planId || !element("background-consent").checked ||
      (state.planMigrationRequired && !element("vps-migration-consent").checked) ||
      (state.planReplacementRequired && !element("vps-replacement-consent").checked) ||
    !sameSshIdentity(state.reviewedIdentity, sshSession.adoptedIdentity())) {
    invalidateReviewedPlan();
    showError(new Error("Review and confirm a fresh plan first."));
    return;
  }
  try {
    const result = await runOperation(
      button,
      "Installing Relmio",
      () => api("/api/install", {
        method: "POST",
        body: {
          containerName: element("container-select").value,
          networkName: element("network-select").value,
          confirmed: true,
          planId: state.planId,
          backgroundConsent: element("background-consent").checked,
          imagesConsent: element("install-images-consent").checked,
          ...(state.planMigrationRequired ? { migrationConsent: element("vps-migration-consent").checked } : {}),
          ...(state.planReplacementRequired ? { replacementConsent: element("vps-replacement-consent").checked } : {}),
        },
      }),
      { icon: "download", progressNote: "Usually 1 to 3 minutes. Keep this page open." },
    );
    if (!result) return;
    const installedAccount = normalizeSiwcAccount(result.account);
    const verifiedCatalog = result.readiness === "verified";
    invalidateReviewedPlan();
    element("result-url").textContent = result.baseUrl;
    element("result-key").textContent = result.clientCredential;
    element("result-account").textContent =
      `Installed account: ${installedAccount.label} · ${installedAccount.registrationId.slice(-8)}.`;
    // A finalization failure or an unverified runtime holds the key: no plan badge, a warning
    // instead of the n8n steps, and the guide drops its n8n setup tips.
    const holdKey = Boolean(result.finalizationFailure) || result.runtimeState !== "running";
    element("sidecar-ready-content").toggleAttribute("data-key-held", holdKey);
    element("result-plan-badge").hidden = holdKey || !installedAccount.planEnabled;
    element("result-usage").hidden = holdKey;
    const failureDetails = result.finalizationFailure ?? result.runtimeFailure ?? result.catalogFailure;
    const failure = failureDetails
      ? siwcErrorFromResponse(failureDetails, failureDetails.status ?? 502) : null;
    const reason = failure ? ` ${siwcErrorText(failure)}` : "";
    element("result-readiness").textContent = result.finalizationFailure
      ? `The last step of the setup did not finish.${reason}`
      : result.runtimeState !== "running"
      ? `Relmio is installed but not running (${result.runtimeState}).${result.hostPublication === "unknown" ? " Relmio could not verify that it is closed to the internet." : ""} Do not send requests.${reason}`
      : verifiedCatalog ? "" : `Relmio is installed, but its model list could not be checked.${reason}`;
    element("result-warning").hidden = !holdKey && verifiedCatalog;
    element("result-readiness-usage").hidden = failure?.recovery !== "manage-usage";
    // Image models answer only on the images route, so the chat recipe never offers them.
    const chatModels = result.models.filter((slug) => !slug.includes("image"));
    fillSelect(element("result-model-picker"),
      chatModels.map((slug) => ({ value: slug, label: state.catalogLabels.get(slug) ?? slug })),
      chatModels[0]);
    const selectedModel = chatModels[0] ?? "";
    element("result-model").textContent = selectedModel;
    element("result-models").textContent = result.models.length ? result.models.join(", ") : "None listed";
    // Request tools stay off while the key is held, so nothing suggests sending a request.
    element("result-model-picker").disabled = chatModels.length === 0 || holdKey;
    element("copy-http-recipe").disabled = chatModels.length === 0 || holdKey;
    element("result-http-url").textContent =
      `${result.baseUrl.replace(/\/$/u, "")}/chat/completions`;
    renderHttpRequestBody(selectedModel);
    renderVpsInstallImages(result);
    renderReadyRecipe();
    element("done-title").textContent = holdKey ? "Save your Relmio key" : "Now connect n8n";
    element("done-detail").hidden = !holdKey;
    // A held key leads back to this server, where its own screen says what to do.
    const next = element("setup-another-vps");
    next.textContent = holdKey ? "Check the server" : "Add another AI";
    next.dataset.wizardIntent = holdKey ? "server-chatgpt" : "server";
    showStep(5);
    if (verifiedCatalog && result.runtimeState === "running" && !result.finalizationFailure) {
      showInstallSuccess(element("install-success"));
    }
  } catch (error) {
    invalidateReviewedPlan();
    // The server ends the connection with an install, whatever its result.
    state.vpsReconnectRequired = true;
    element("ssh-disconnect").hidden = true;
    showStep(2);
    setMessage(error.sshIdentityUnverified === true
      ? "No installation request was sent."
      : "The installation did not finish. Connect again, and Relmio checks what is there.");
    showError(error);
  }
});

for (const input of document.querySelectorAll("#background-consent, #vps-migration-consent, #vps-replacement-consent")) {
  input.addEventListener("change", updateInstallApproval);
}

element("result-model-picker").addEventListener("change", (event) => {
  const model = event.currentTarget.value;
  element("result-model").textContent = model;
  renderHttpRequestBody(model);
  renderReadyRecipe();
});

// The installed connection signs in again with the app it already has in ChatGPT and keeps its key.
async function refreshVpsSignIn() {
  if (state.operationBusy || !await freshVpsOwner()) return;
  const owner = state.vpsOwner;
  const identity = sshSession.adoptedIdentity();
  if (!owner?.account || !identity) return;
  // The dialog asks and then waits for ChatGPT, so the change lasts until it closes.
  const saved = await duringChange(() => refreshSignIn(element("siwc-refresh"), {
    api, path: "/api/siwc/vps/refresh",
    body: { containerName: owner.containerName, networkName: owner.networkName, registrationId: owner.registrationId },
    account: owner.account,
    place: serverName(identity),
    stopped: owner.state === "stopped",
  }));
  if (saved === null) return;
  // The server's own answer counts, also when a stop came too late.
  if (saved) resetVpsOwner();
  await settleVpsOwner(saved ? "Signed in again. Nothing changes in n8n." : "");
}

// The server keeps what it read about an owner for five minutes, so an older answer is read again.
async function freshVpsOwner() {
  clearError();
  return vpsOwnerFresh() || checkVpsOwner(null);
}

// After a change the server's own answer shows where the person started: the step's screen or the row.
async function settleVpsOwner(text, warning = false) {
  await checkVpsOwner(null, { quiet: true });
  if (state.view !== "manage") {
    showN8nResult();
    setMessage(text);
    return;
  }
  await readVpsSettings();
  if (text) element("vps-owner-status").textContent = text;
  if (warning) element("vps-owner-status").className = "rm-callout rm-callout--warning";
  focusVisible(element("vps-siwc-owner").querySelector("summary"));
}

// A failed or unconfirmed change closes the server connection; a confirmed one keeps it.
async function endVpsSession(error) {
  await api("/api/disconnect", { method: "POST", body: {} }).catch(() => {});
  clearEndedVpsConnectionState();
  showStep(2);
  showError(error);
}

function sameVpsOwnerTarget(left, right) {
  return Boolean(left && right && left.containerName === right.containerName &&
    left.networkName === right.networkName && left.n8nContainerId === right.n8nContainerId &&
    left.networkId === right.networkId && left.identity && right.identity &&
    ["host", "port", "fingerprint", "username", "authentication", "privilege",
      "loginUid", "effectiveUid"].every((key) => left.identity[key] === right.identity[key]));
}

function resetVpsOwner() {
  state.vpsOwner = null;
  state.vpsOwnerUnread = null;
  renderManage();
}

function renderVpsOwner(status, { reviewedStopped = false, reviewedAt = reviewedStopped ? Date.now() : 0 } = {}) {
  const account = status.account ? normalizeSiwcAccount(status.account) : null;
  state.vpsOwner = { ...n8nTarget(), ...status.destination, identity: sshSession.adoptedIdentity(), state: status.state,
    registrationId: status.registrationId ?? account?.registrationId ?? status.staging?.registrationId, account,
    stage: status.staging?.stage, runtimeUpdateAvailable: status.runtimeUpdateAvailable, rebuilt: status.rebuilt === true, reviewedStopped, reviewedAt, checkedAt: 0 };
  // Reconnecting checks the default n8n first. Keep the stopped owner separate
  // from the selection until fresh status matches the reviewed destination.
  if (reviewedStopped) {
    state.vpsStoppedOwnerReview = account?.ownership === "owned" ? state.vpsOwner : null;
  }
  renderManage();
}

// Takes a fresh status. A stopped connection that was looked up a moment ago keeps its account.
function acceptVpsOwner(result) {
  const prior = state.vpsStoppedOwnerReview;
  const fresh = prior && recentOwnerReview(prior.reviewedAt, prior);
  const sameTarget = fresh && sameVpsOwnerTarget(prior,
    { ...n8nTarget(), ...result.destination, identity: sshSession.adoptedIdentity() });
  if (sameTarget && result.state === "stopped" && result.registrationId === prior.registrationId) {
    renderVpsOwner({ ...result, account: prior.account }, { reviewedStopped: true, reviewedAt: prior.reviewedAt });
  } else {
    if (!fresh || sameTarget) state.vpsStoppedOwnerReview = null;
    renderVpsOwner(result);
  }
  state.vpsOwner.checkedAt = Date.now();
}

// Reads the installed connection again and resolves whether it was read. A quiet read keeps its
// reason for the n8n screen instead of raising an error, except when the server connection is gone.
async function checkVpsOwner(button, { quiet = false } = {}) {
  if (!quiet) clearError();
  state.vpsOwnerUnread = null;
  try {
    const result = await runOperation(button, "Looking for an earlier setup", () => readVpsOwner(n8nTarget()));
    if (!result) return false;
    acceptVpsOwner(result);
    return true;
  } catch (error) {
    state.vpsOwnerUnread = error.message;
    if (!quiet || error.sshIdentityUnverified) showError(error);
    return false;
  }
}

function vpsOwnerStatusText(owner) {
  const account = owner?.account;
  // One that was rebuilt elsewhere is updated before anything else.
  const next = (step) => owner?.rebuilt ? "Update Relmio first." : step;
  if (account) {
    return `${account.label}${account.email ? ` (${account.email})` : ""} · ${account.registrationId.slice(-8)}. ${
      account.session === "reauthorize" ? `Needs a fresh sign-in. ${next("Press Refresh sign-in.")}`
        : account.session === "signed-out" ? "Signed out."
          : account.planPermission !== "granted" ? `Plan use is not allowed yet. ${next("Press Refresh sign-in.")}`
            : account.planEnabled ? "Using ChatGPT plan." : `Plan use paused. ${next("Press Back to start it again.")}`}`;
  }
  return { stopped: `The sidecar is stopped. ${next("Look up its account before you change its session.")}`,
    legacy: "An older Relmio sidecar is here. A new setup replaces it. Its old credential stays offline.",
    updating: owner?.stage === "missing" ? "The sidecar's container was removed from this server." : "A sidecar update did not finish.",
    staged: "An earlier install stopped partway. Open Repair to resume it.",
    partial: "An earlier migration did not finish. Open Repair.",
    absent: "No attested installed ChatGPT account was found on this selected network." }[owner?.state] ??
    "Press Check installed account to read it.";
}

// Manage Relmio: a row per topic with its current value. Only a running connection has usage, images and models.
function renderManage() {
  const owner = state.vpsOwner;
  const account = owner?.account;
  const live = owner?.state === "owned" && account?.ownership === "owned";
  const manageable = live || (account?.ownership === "owned" && owner.reviewedStopped);
  const signedIn = manageable && account.session !== "signed-out";
  const updating = owner?.state === "updating";
  element("manage-account-value").textContent = !account ? "Not known yet"
    : account.session === "signed-out" ? "Signed out"
      : account.session === "reauthorize" ? "Needs a new sign-in" : `${accountName(account)}${account.planEnabled ? "" : ", paused"}`;
  element("vps-owner-status").textContent = vpsOwnerStatusText(owner);
  element("vps-owner-status").className = "";
  // A paused plan starts again without a new sign-in, on the step's own screen. A rebuilt one is updated first.
  element("vps-owner-refresh").hidden = !manageable || owner.rebuilt ||
    (account.session === "connected" && account.planPermission === "granted" && !account.planEnabled);
  element("vps-owner-inspect").hidden = !(owner?.state === "stopped" && !account && owner.registrationId) || owner.rebuilt;
  element("vps-owner-disable").hidden = !signedIn || !account.planEnabled;
  element("vps-owner-logout").hidden = !signedIn;
  element("refresh-vps-chatgpt").hidden = !manageable;
  element("vps-owner-update").hidden = !live && !updating && !owner?.rebuilt;
  const missing = updating && owner.stage === "missing";
  element("manage-version-value").textContent = missing ? "Removed" : updating ? "Update did not finish"
    : owner?.rebuilt ? "Rebuilt by someone else" : owner?.runtimeUpdateAvailable === true ? "Update ready" : owner?.runtimeUpdateAvailable === false ? "Up to date" : "Not compared yet";
  element("vps-owner-update-status").textContent = missing ? "Build and start the sidecar again. Its sign-in and Relmio key are still here."
    : updating ? `A sidecar update was interrupted at stage ${owner.stage ?? "unknown"}. Finish it now.`
    : owner?.rebuilt ? "This sidecar was rebuilt outside Relmio. Update it to get Relmio's own version back."
    : owner?.runtimeUpdateAvailable === true ? "A newer sidecar runtime is available."
      : owner?.runtimeUpdateAvailable === false ? "The sidecar runtime is current." : "Relmio can compare it with this version.";
  element("vps-owner-update-review").textContent = missing ? "Repair" : updating ? "Finish update"
    : owner?.runtimeUpdateAvailable === true ? "Update" : "Check for an update";
  element("vps-owner-update-summary").textContent = "";
  element("manage-usage").hidden = !live;
  element("manage-server-value").textContent = serverName(sshSession.adoptedIdentity());
  renderVpsOwnerImages(null, live);
  renderVpsOwnerModels(null, live);
}

element("manage-button").addEventListener("click", () => { void openManage(); });
// An opened row shows as much of itself as fits.
element("manage-rows").addEventListener("toggle", ({ target }) => {
  if (target.open) target.scrollIntoView({ block: "nearest" });
}, true);

async function openManage(rowId) {
  clearError();
  for (const row of element("manage-rows").children) row.open = row.id === rowId;
  showStep(3, "manage");
  if (state.vpsOwner && !vpsOwnerFresh()) await checkVpsOwner(null, { quiet: true });
  if (!state.vpsImages || !state.vpsModels) await readVpsSettings();
  if (rowId && state.view === "manage") focusVisible(element(rowId).querySelector("summary"));
}

// Images and models of the running connection. They need the owner that was read a moment ago.
async function readVpsSettings() {
  const owner = state.vpsOwner;
  if (element("vps-owner-images").hidden || !owner) return;
  const target = { containerName: owner.containerName, networkName: owner.networkName, registrationId: owner.registrationId };
  try {
    const images = await runOperation(null, "Reading the settings", () =>
      api("/api/siwc/vps/images/status", { method: "POST", body: target }));
    if (images && state.vpsOwner === owner) renderVpsOwnerImages(images);
    const models = await runOperation(null, "Reading the settings", () =>
      api("/api/siwc/vps/models/status", { method: "POST", body: target }));
    if (models && state.vpsOwner === owner) renderVpsOwnerModels(models);
  } catch (error) { showError(error); }
}

// The Repair row opens the shared recovery controls with it, which then list the accounts.
element("manage-repair").addEventListener("toggle", (event) => {
  element("vps-siwc-recovery").querySelector("details").open = event.currentTarget.open;
});

// Repair needs the server: without a connection its form comes first.
async function openRepair() {
  if (state.operationBusy) return;
  state.vpsRecoveryRequested = true;
  if (!state.discovery) {
    await openServer();
    if (state.step !== 3) return;
  }
  await openManage("manage-repair");
}

function stopVpsOwnerImagesPolling() {
  state.vpsImagesGeneration += 1;
  window.clearTimeout(state.vpsImagesTimer);
  state.vpsImagesTimer = null;
}

function showVpsImagesIdentityWarning() {
  element("result-images").hidden = false;
  element("result-images").className = "rm-callout rm-callout--warning";
  element("result-images-pending").hidden = true;
  element("result-images-status").textContent =
    "Relmio could not verify the server again. Save the key and reconnect before managing it.";
}

function renderVpsInstallImages(result) {
  if (result.sshIdentityUnverified) return showVpsImagesIdentityWarning();
  element("result-images").hidden = !result.images && !result.imagesFailure;
  if (result.images) {
    renderVpsOwnerImages(result.images, true, "ready");
  } else if (result.imagesFailure) {
    stopVpsOwnerImagesPolling();
    element("result-images-pending").hidden = true;
    element("result-images-status").textContent = result.imagesFailure.message;
  }
}

function renderVpsOwnerImages(images, visible = true, surface = "owner") {
  stopVpsOwnerImagesPolling();
  state.vpsImages = images;
  state.vpsImagesSurface = surface;
  const view = images?.state;
  const account = images?.account;
  const prefix = surface === "ready" ? "result-images" : "vps-owner-images";
  const polling = view === "pending" && images.pending.polling !== false;
  const retry = Boolean(images?.revocationId);
  const blocked = retry || (view === "reauthorize" && images.revocation === "unconfirmed");
  element(prefix).hidden = !visible;
  element(`${prefix}-pending`).hidden = view !== "pending";
  if (surface === "owner") {
    element("manage-images-value").textContent = !images ? "Not read yet" : view === "signed-in" ? "On"
      : view === "pending" ? "Sign-in open" : view === "reauthorize" ? "Needs a new sign-in"
        : view === "unavailable" ? "Needs an update" : "Off";
    element("vps-owner-images-off").hidden = blocked || (view !== "off" && view !== "reauthorize");
    element("vps-owner-images-on").hidden = !retry && view !== "signed-in" && view !== "reauthorize";
    element("vps-owner-images-code-prompt").hidden = !polling;
    element("vps-owner-images-forget-row").hidden = !retry;
    element("vps-owner-images-signout").textContent = retry ? "Retry image sign-out" : "Sign out of images";
    for (const id of ["vps-owner-images-confirm", "vps-owner-images-signout-confirm", "vps-owner-images-forget-confirm"]) element(id).checked = false;
    for (const id of ["vps-owner-images-start", "vps-owner-images-signout", "vps-owner-images-forget"]) element(id).disabled = true;
    element("vps-owner-images-confirm-label").textContent =
      `I understand. Sign in to Codex for images on ${serverName(sshSession.adoptedIdentity())}.`;
  }
  element(`${prefix}-code`).textContent = polling ? images.pending.userCode : "";
  const link = element(`${prefix}-link`);
  link.hidden = !polling;
  if (polling) link.href = images.pending.verificationUrl;
  else link.removeAttribute("href");
  element(`${prefix}-expiry`).textContent = polling
    ? `${surface === "ready" ? "Code" : "The code"} expires at ${new Date(images.pending.expiresAt).toLocaleTimeString()}. Relmio checks every 5 seconds.`
    : "";
  const who = account
    ? ` for ${account.email ?? "this account"}${account.planType ? ` (${account.planType})` : ""}`
    : "";
  if (blocked) {
    element(`${prefix}-status`).textContent =
      (surface === "ready" ? "Relmio is installed. Save your key, then connect again and open Manage. " : "") +
      (retry ? "Images are off. OpenAI did not confirm sign-out. The refresh token has no automatic deletion date. Retry image sign-out before choosing Delete retry token."
        : "Images are off. The saved sign-in could not be matched to this connection. Revocation is unconfirmed. Sign out of images, then sign in again.");
    return;
  }
  const status = view === "signed-in" ? `Images on${who}.`
    : view === "pending" ? (polling
      ? "Open the Codex sign-in page and enter the code below. Image generation turns on when you approve it."
      : "Finish the sign-in where you started it, or cancel it here before starting again.")
      : view === "reauthorize" ? "Sign in again for images on this ChatGPT connection."
        : view === "unavailable" ? "Update Relmio under Version before managing images. Older versions can use a previous account's image sign-in."
          : images?.outcome === "declined" ? "The Codex sign-in was declined. Image generation is off."
            : images?.outcome === "expired" ? "The sign-in code expired before it was used. Image generation is off."
              : view === "off" ? "Image generation is off."
                : "Press Check installed account to see image generation.";
  element(`${prefix}-status`).textContent = surface === "ready"
    ? view === "pending" ? "Relmio is installed. Image sign-in is open."
      : view === "signed-in"
        ? `Codex image sign-in complete for ${account?.email ?? "this account"}${account?.planType ? ` (${account.planType})` : ""}. In n8n, choose gpt-image-2. Image generation has not been tested.`
        : "Relmio is installed. Image generation is off. You can sign in for images later."
    : status;
  if (polling) scheduleVpsOwnerImagesPoll(state.vpsImagesGeneration);
}

function scheduleVpsOwnerImagesPoll(generation, delay = 5_000) {
  window.clearTimeout(state.vpsImagesTimer);
  // A hidden tab waits and checks once when it is shown again.
  state.vpsImagesTimer = generation === state.vpsImagesGeneration
    ? window.setTimeout(() => whenVisible(() => void pollVpsOwnerImages(generation)), delay)
    : null;
}

// The server ends the connection after a finished sign-in; the last step must keep the one-time key in view.
async function endVpsOwnerImagesSession(text = "") {
  if (!sshSession.adoptedIdentity()) return;
  const ready = state.vpsImagesSurface === "ready";
  await api("/api/disconnect", { method: "POST", body: {} }).catch(() => {});
  clearEndedVpsConnectionState();
  if (ready) return;
  showStep(2);
  setMessage(text);
}

async function pollVpsOwnerImages(generation) {
  if (generation !== state.vpsImagesGeneration) return;
  if (state.operationBusy) {
    scheduleVpsOwnerImagesPoll(generation, 500);
    return;
  }
  let result;
  try {
    result = await api("/api/siwc/vps/images/login-status", { method: "POST",
      body: { targetId: state.vpsImages.targetId, attemptId: state.vpsImages.pending.attemptId } });
  } catch (error) {
    if (generation !== state.vpsImagesGeneration) return;
    const ready = state.vpsImagesSurface === "ready";
    element(`${ready ? "result-images" : "vps-owner-images"}-status`).textContent = ready
      ? "Relmio is installed. The image sign-in could not be checked. Check image generation before trying again."
      : "The image sign-in status could not be checked. Press Check installed account to continue.";
    if (ready) {
      element("result-images-pending").hidden = true;
      await endVpsOwnerImagesSession();
    }
    showError(error, { focus: false });
    return;
  }
  if (generation !== state.vpsImagesGeneration) return;
  const surface = state.vpsImagesSurface;
  renderVpsOwnerImages(result, true, surface);
  if (result.state === "pending") return;
  await endVpsOwnerImagesSession(element(`${surface === "ready" ? "result-images" : "vps-owner-images"}-status`).textContent);
}

async function changeVpsOwnerImages(action, button, confirmId) {
  const ready = state.vpsImagesSurface === "ready";
  const owner = state.vpsOwner;
  if ((!ready && !owner) || (confirmId && !element(confirmId).checked)) {
    showError(new Error("Confirm this image sign-in change first."));
    return;
  }
  const { targetId, pending, revocationId } = state.vpsImages ?? {};
  if (action === "login-cancel" && (!pending || !window.confirm("Cancel this image sign-in on the server?"))) return;
  const body = { targetId, action, confirmed: true, ...(action === "login-cancel" && { attemptId: pending.attemptId }),
    ...(revocationId && { revocationId }) };
  clearError();
  let text = "";
  let failure = null;
  try {
    const result = await runOperation(button, action === "login-start" ? "Starting the image sign-in"
      : action === "forget-revocation" ? "Deleting the retry token"
      : action === "sign-out" ? "Signing out of images" : "Stopping the image sign-in", () =>
      api("/api/siwc/vps/images/action", { method: "POST", body }), { icon: "image" });
    if (!result || (ready ? state.vpsImagesSurface !== "ready" : state.vpsOwner !== owner)) return;
    renderVpsOwnerImages(result, true, ready ? "ready" : "owner");
    if (action === "login-start" && result.state === "pending") focusVisible(element("vps-owner-images-link"));
    text = action === "sign-out" || action === "forget-revocation"
      ? result.revocationId
        ? "Images are off. OpenAI did not confirm sign-out. Relmio keeps the refresh token only for a retry, with no automatic deletion date. Reconnect and retry before choosing Delete retry token."
        : result.revocation === "unconfirmed"
          ? "The saved token was removed. The image sign-in may remain valid at OpenAI. ChatGPT's Active sessions does not manage Codex CLI sessions. Contact OpenAI Support at help.openai.com."
          : "Signed out of images. The Codex image sign-in was removed from this server."
      : element("vps-owner-images-status").textContent;
  } catch (error) {
    if (!ready || !error.sshIdentityUnverified) failure = error;
  } finally {
    if (action !== "login-start") await endVpsOwnerImagesSession(text);
    if (failure) showError(failure);
  }
}

element("vps-owner-images-confirm").addEventListener("change", (event) => {
  element("vps-owner-images-start").disabled = !event.currentTarget.checked;
});
element("vps-owner-images-signout-confirm").addEventListener("change", (event) => {
  element("vps-owner-images-signout").disabled = !event.currentTarget.checked;
});
element("vps-owner-images-forget-confirm").addEventListener("change", (event) => {
  element("vps-owner-images-forget").disabled = !event.currentTarget.checked;
});
element("vps-owner-images-forget").addEventListener("click", (event) => {
  void changeVpsOwnerImages("forget-revocation", event.currentTarget, "vps-owner-images-forget-confirm");
});
element("vps-owner-images-start").addEventListener("click", (event) => {
  void changeVpsOwnerImages("login-start", event.currentTarget, "vps-owner-images-confirm");
});
element("vps-owner-images-cancel").addEventListener("click", (event) => {
  void changeVpsOwnerImages("login-cancel", event.currentTarget);
});
element("result-images-cancel").addEventListener("click", (event) => {
  void changeVpsOwnerImages("login-cancel", event.currentTarget);
});
element("vps-owner-images-signout").addEventListener("click", (event) => {
  void changeVpsOwnerImages("sign-out", event.currentTarget, "vps-owner-images-signout-confirm");
});
window.addEventListener("pagehide", () => {
  if (state.step !== 5 || state.vpsImagesSurface !== "ready" || state.vpsImages?.state !== "pending") return;
  void fetch("/api/disconnect", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Setup-Token": token },
    body: "{}", keepalive: true,
  }).catch(() => {});
});

const VPS_MODEL_BADGES = new Map([
  ["verified", ["Ready", "rm-badge rm-badge--success"]],
  ["failed", ["Not working", "rm-badge rm-badge--warning"]],
  ["unchecked", ["Not checked yet", "rm-badge"]],
]);
const VPS_MODEL_LISTED_BADGES = new Map([[true, ["In n8n", "rm-badge rm-badge--accent"]], [false, ["Not in n8n", "rm-badge"]]]);
const VPS_MODEL_STOP_REASONS = new Map([
  ["usage_limit", "Checks paused: plan usage isn't available right now."],
  ["reauthorize", "Checks paused: ChatGPT sign-in is needed."],
  ["probe_rejected", "Checks paused: OpenAI refused the test request."],
  ["checks_off", "Checks stopped because they were turned off."],
  ["time_limit", "Some models weren't checked in time. The sidecar keeps checking in the background."],
  ["lease_unavailable", "Checks paused: the ChatGPT session isn't available for plan use right now."],
]);

// Without a catalog only turning checks off stays offered; turning them on needs the catalog.
function vpsOwnerModelsControl(models) {
  return models?.state !== "available" ? null : models.checksEnabled ? "off" : models.catalogError ? null : "on";
}

function vpsOwnerModelsStatus(models) {
  if (!models) return "Press Check installed account to see models.";
  if (models.state !== "available") return "Update Relmio under Version first to show models.";
  const catalog = models.catalogError
    ? `OpenAI's model catalog is unavailable right now.${models.checksEnabled ? " You can still turn model checks off." : ""}`
    : models.catalogCheckedAt === null ? "Press Check installed account to refresh the model list."
      : models.models.length
        ? `Catalog read at ${new Date(models.catalogCheckedAt).toLocaleTimeString()} as Codex ${models.clientVersion}.`
        : "OpenAI's catalog lists no models for this account.";
  return [`Model checks are ${models.checksEnabled ? "on" : "off"}.`, catalog,
    VPS_MODEL_STOP_REASONS.get(models.lastRun?.stoppedReason)].filter(Boolean).join(" ");
}

function renderVpsOwnerModels(models, visible = true) {
  const available = models?.state === "available";
  const control = vpsOwnerModelsControl(models);
  const identity = sshSession.adoptedIdentity();
  element("vps-owner-models").hidden = !visible;
  element("manage-models-value").textContent = !models ? "Not read yet" : !available ? "Needs an update"
    : `${models.models.filter((model) => model.listed).length} in n8n`;
  element("vps-owner-models-view").hidden = !available;
  element("vps-owner-models-checks-off").hidden = control !== "on";
  element("vps-owner-models-checks-on").hidden = control !== "off";
  for (const id of ["vps-owner-models-confirm", "vps-owner-models-off-confirm"]) element(id).checked = false;
  for (const id of ["vps-owner-models-on", "vps-owner-models-off"]) element(id).disabled = true;
  element("vps-owner-models-confirm-label").textContent =
    `I approve model checks on ${identity ? serverName(identity) : "this server"}.`;
  element("vps-owner-models-list").replaceChildren(...(available ? models.models.map(vpsOwnerModelRow) : []));
  element("vps-owner-models-status").textContent = vpsOwnerModelsStatus(models);
  state.vpsModels = models;
  void renderVpsUsage();
}

// Usage in Manage: the checked account, the image add-on's plan type while it
// is signed in, the model checks and the request counts that Refresh usage reads. The panel
// module loads on first use with its stylesheet, so the first paint of this page stays light.
// The section shows only once both have loaded, so it never appears unstyled.
let usagePanel = null;

async function renderVpsUsage({ loading = false } = {}) {
  const owner = state.vpsOwner;
  const section = element("vps-usage");
  if (owner?.state !== "owned" || owner.account?.ownership !== "owned") {
    section.hidden = true;
    return;
  }
  usagePanel ??= import("./usage-panel.js");
  const { renderUsage } = await usagePanel;
  if (state.vpsOwner !== owner) return;
  section.hidden = false;
  const models = state.vpsModels?.state === "available" ? { listed: state.vpsModels.models.length,
    verified: state.vpsModels.models.filter((model) => model.state === "verified").length } : null;
  renderUsage({ status: element("vps-usage-status"), view: element("vps-usage-view") }, {
    page: "vps", account: owner.account, models, loading,
    imagePlan: state.vpsImages?.state === "signed-in" ? state.vpsImages.account?.planType ?? null : null,
    usage: state.vpsUsage?.registrationId === owner.registrationId ? state.vpsUsage.view : null,
    error: state.vpsUsageError?.owner === owner ? state.vpsUsageError.error : null,
  });
}

function vpsOwnerModelBadge([text, className]) {
  const badge = document.createElement("span");
  badge.className = className;
  badge.textContent = text;
  return badge;
}

function vpsOwnerModelRow(model) {
  const row = document.createElement("div");
  const label = document.createElement("dt");
  const detail = document.createElement("dd");
  const id = document.createElement("code");
  const copy = document.createElement("button");
  const icon = document.createElement("span");
  const name = document.createElement("span");
  label.textContent = model.display_name;
  detail.className = "rm-cluster";
  id.textContent = model.id;
  copy.type = "button";
  copy.className = "rm-button rm-button--sm copy-value";
  icon.className = "rm-icon rm-icon--copy rm-icon--sm";
  icon.setAttribute("aria-hidden", "true");
  // Each button names its model, so a list of Copy ID buttons stays distinguishable.
  name.className = "rm-visually-hidden";
  name.textContent = ` ${model.id}`;
  copy.append(icon, "Copy ID", name);
  copy.addEventListener("click", () => { void copyVpsOwnerModelId(model.id, copy, id); });
  detail.append(id, vpsOwnerModelBadge(VPS_MODEL_LISTED_BADGES.get(model.listed)),
    vpsOwnerModelBadge(VPS_MODEL_BADGES.get(model.state)), copy);
  row.append(label, detail);
  return row;
}

async function copyVpsOwnerModelId(modelId, button, code) {
  const status = element("vps-owner-models-status");
  try {
    await copyText(modelId);
    flashCopied(button);
    status.textContent = `Copied ${modelId}.`;
  } catch {
    document.getSelection().selectAllChildren(code);
    status.textContent = "Copy failed. The ID is selected, so you can copy it with your keyboard.";
  }
}

async function changeVpsOwnerModels(enabled, button, confirmId) {
  const owner = state.vpsOwner;
  if (!owner || !element(confirmId).checked) {
    showError(new Error("Confirm this model check change first."));
    return;
  }
  clearError();
  try {
    const result = await runOperation(button, enabled ? "Turning on model checks" : "Turning off model checks",
      () => api("/api/siwc/vps/models/checks", { method: "POST", body: { enabled, confirmed: true } }),
      { icon: "list-checks", progressNote: enabled
        ? "Relmio tests up to 12 models now, one at a time. This can take a few minutes."
        : OPERATION_DEFAULT_NOTE });
    if (!result || state.vpsOwner !== owner) return;
    renderVpsOwnerModels(result);
    const control = vpsOwnerModelsControl(result);
    focusVisible(element(control === "off" ? "vps-owner-models-off-confirm"
      : control === "on" ? "vps-owner-models-confirm" : "vps-owner-check"));
  } catch (error) { showError(error); }
}

for (const [enabled, buttonId, confirmId] of [
  [true, "vps-owner-models-on", "vps-owner-models-confirm"],
  [false, "vps-owner-models-off", "vps-owner-models-off-confirm"],
]) {
  element(confirmId).addEventListener("change", (event) => {
    element(buttonId).disabled = !event.currentTarget.checked;
  });
  element(buttonId).addEventListener("click", (event) => {
    void changeVpsOwnerModels(enabled, event.currentTarget, confirmId);
  });
}

// Starting Relmio again needs the background approval on its screen. Other main buttons need none.
function updateVpsOwnerApproval() {
  element("review-button").disabled = state.n8nRoute === "start" && !element("vps-owner-background-confirm").checked;
}
element("vps-owner-background-confirm").addEventListener("change", updateVpsOwnerApproval);

element("vps-owner-check").addEventListener("click", async (event) => {
  if (await checkVpsOwner(event.currentTarget)) await readVpsSettings();
});

// Read-only. The route allows 10 reads in 15 minutes and answers 409 once the owner check expires.
element("vps-usage-refresh").addEventListener("click", async (event) => {
  const owner = state.vpsOwner;
  if (!owner?.registrationId) return;
  state.vpsUsageError = null;
  void renderVpsUsage({ loading: true });
  try {
    const view = await runOperation(event.currentTarget, "Reading request counts", () =>
      api("/api/siwc/vps/usage/status", { method: "POST", body: { containerName: owner.containerName,
        networkName: owner.networkName, registrationId: owner.registrationId } }), { icon: "gauge" });
    if (view) state.vpsUsage = { registrationId: owner.registrationId, view };
  } catch (error) {
    state.vpsUsageError = { owner, error };
  }
  await renderVpsUsage();
});

element("vps-owner-inspect").addEventListener("click", (event) => { void inspectStoppedOwner(event.currentTarget); });

// A stopped connection cannot say whose account it has, so a one-off read on the server looks it up.
async function inspectStoppedOwner(button) {
  if (!await freshVpsOwner()) return;
  const owner = state.vpsOwner;
  const identity = sshSession.adoptedIdentity();
  if (!owner.registrationId || owner.state !== "stopped" || !identity) return showN8nResult();
  if (!await confirmAction(element("siwc-refresh"), {
    icon: "power", title: "Look up the stopped account?", facts: [["server", serverName(identity)]],
    text: "Relmio adds a temporary Docker helper for one short read, then removes it. n8n is not touched.", action: "Look it up",
  })) return;
  try {
    const result = await runOperation(button, "Looking up the account", () =>
      api("/api/siwc/vps/inspect-stopped", { method: "POST", body: {
        containerName: owner.containerName, networkName: owner.networkName,
        registrationId: owner.registrationId, confirmed: true,
      } }));
    if (!result) return;
    renderVpsOwner({ state: "stopped", registrationId: owner.registrationId,
      account: result.account, destination: { n8nContainerId: owner.n8nContainerId, networkId: owner.networkId } }, { reviewedStopped: true });
  } catch (error) {
    await endVpsSession(error);
    return;
  }
  await settleVpsOwner("");
}

// The image sign-out that VPS sign-out runs too, reported after the session result.
function imagesRevocationText(revocation) {
  return revocation === "confirmed" ? " The image sign-in was signed out too, and OpenAI confirmed its revocation."
    : revocation === "unconfirmed" ? " The image sign-in is off, but OpenAI did not confirm its revocation. Check the replacement and retry before deleting the token. If no retry remains, contact OpenAI Support."
      : revocation === "unknown"
        ? " Relmio could not confirm the image sign-out. The saved image sign-in or its OpenAI authorization may still be active."
        : revocation === "unavailable"
          ? " The image sign-out helper was unavailable. Older versions do not include it. Image revocation was not confirmed, so a saved image sign-in may still be active."
          : "";
}

const OWNER_CHANGES = Object.freeze({
  "disable-plan": { icon: "pause", title: "Pause ChatGPT plan use?", action: "Pause now",
    text: "Relmio stops until you start it again. n8n keeps running.", work: "Pausing plan use" },
  "sign-out": { icon: "log-out", title: "Sign out of ChatGPT here?", action: "Sign out",
    text: "Relmio stops, so n8n can't use ChatGPT. n8n keeps running. Relmio also tries to sign out images.", work: "Signing out" },
  switch: { icon: "user", title: "Use another ChatGPT account?", action: "Sign out",
    text: "Relmio signs out this account and stops. Then you choose the other one, and n8n needs a new key.", work: "Signing out" },
});

// Pause, Sign out and Switch account name the server and the account before anything changes.
async function confirmVpsOwnerChange(change, button) {
  if (!await freshVpsOwner()) return false;
  const { account } = state.vpsOwner;
  const identity = sshSession.adoptedIdentity();
  if (!account || !identity) return false;
  return await confirmAction(element("siwc-refresh"), { ...OWNER_CHANGES[change],
    facts: [["server", serverName(identity)], ["user", accountName(account)]] }) &&
    manageVpsOwner(change, button);
}

// Resolves to true once the change is done and left no warning that has to be read first.
async function manageVpsOwner(change, button) {
  const action = change === "switch" ? "sign-out" : change;
  const owner = state.vpsOwner;
  if (!owner?.account || owner.account.session === "signed-out" ||
      (action === "enable-plan" && !element("vps-owner-background-confirm").checked)) {
    showError(new Error("Confirm this installed account action and its background use."));
    return false;
  }
  clearError();
  let text;
  let doubtful;
  try {
    const result = await runOperation(button, OWNER_CHANGES[action]?.work ?? "Starting Relmio", () =>
      api("/api/siwc/vps/manage", { method: "POST", body: {
        containerName: owner.containerName, networkName: owner.networkName,
        registrationId: owner.account.registrationId,
        expectedGeneration: owner.account.generation,
        action, confirmed: true,
        ...(action === "enable-plan" ? { backgroundConsent: true } : {}),
      } }), { icon: OWNER_CHANGES[action]?.icon ?? "power" });
    if (!result) return false;
    state.vpsStoppedOwnerReview = null;
    renderVpsOwner({ state: result.runtimeStopped ? "stopped" : "owned",
      registrationId: result.account.registrationId, account: result.account,
      destination: { n8nContainerId: owner.n8nContainerId, networkId: owner.networkId } },
    { reviewedStopped: result.runtimeStopped === true });
    doubtful = [result.revocation, result.imagesRevocation].some((answer) => ["unconfirmed", "unknown", "unavailable"].includes(answer));
    text = (result.revocation === "unconfirmed"
      ? "The sign-in was removed here, but OpenAI did not confirm its revocation. Disconnect Relmio in ChatGPT settings."
      : action === "sign-out" ? "Signed out. The old sign-in stays separate."
        : action === "disable-plan" ? "Plan use paused. Only Relmio stopped."
          : "Relmio runs again. Nothing changes in n8n.") +
      imagesRevocationText(result.imagesRevocation) +
      (doubtful && change === "switch" ? " To go on, press Switch account again." : "");
  } catch (error) {
    await endVpsSession(error);
    return false;
  }
  await settleVpsOwner(text, doubtful);
  return !doubtful;
}
element("vps-owner-disable").addEventListener("click", (event) => { void confirmVpsOwnerChange("disable-plan", event.currentTarget); });
element("vps-owner-logout").addEventListener("click", (event) => { void confirmVpsOwnerChange("sign-out", event.currentTarget); });
element("vps-owner-refresh").addEventListener("click", () => { void refreshVpsSignIn(); });
// The other account takes over a signed-out connection through the reviewed replacement.
element("refresh-vps-chatgpt").addEventListener("click", async (event) => {
  const signedOut = state.vpsOwner?.account?.session === "signed-out";
  if (signedOut || await confirmVpsOwnerChange("switch", event.currentTarget)) openAccount();
});

element("vps-owner-update-review").addEventListener("click", (event) => { void updateRelmio(event.currentTarget); });

const UPDATE_EFFECT = "n8n keeps running, but can't use ChatGPT for about a minute.";

// Compares the installed version, asks once, then rebuilds and restarts only Relmio.
async function updateRelmio(button) {
  if (!await freshVpsOwner()) return;
  const owner = state.vpsOwner;
  const identity = sshSession.adoptedIdentity();
  if (!owner.registrationId || !(owner.rebuilt || ["owned", "updating"].includes(owner.state)) || !identity) return showN8nResult();
  let review;
  try {
    review = await runOperation(button, "Checking the update", () =>
      api("/api/siwc/vps/runtime-update/review", { method: "POST", body: {
        containerName: owner.containerName, networkName: owner.networkName,
        registrationId: owner.registrationId,
      } }), { icon: "download" });
  } catch (error) { return showError(error); }
  if (!review || state.vpsOwner !== owner) return;
  if (review.rebuildRequired === false) return settleVpsOwner("Relmio is up to date.");
  const count = review.changedFiles.length;
  element("vps-owner-update-summary").textContent =
    `Last check: ${count} runtime ${count === 1 ? "file changes" : "files change"}. Image ${review.imageId}, container ${review.containerId}.`;
  const repairing = owner.stage === "missing";
  if (!await confirmAction(element("siwc-refresh"), {
    icon: repairing ? "wrench" : "download", title: repairing ? "Repair Relmio?" : "Update Relmio?",
    facts: [["server", serverName(identity)], ["clock", "About a minute"]],
    text: `Your sign-in and Relmio key stay the same. ${UPDATE_EFFECT}`, action: repairing ? "Repair now" : "Update now",
  })) return;
  try {
    const result = await runOperation(button, repairing ? "Repairing Relmio" : "Updating Relmio", () =>
      api("/api/siwc/vps/runtime-update/apply", { method: "POST", body: {
        reviewId: review.reviewId, confirmed: true,
      } }), { icon: "download", progressNote: `${UPDATE_EFFECT} Keep this page open.` });
    if (!result) return;
    // One that was paused or signed out stays stopped. The server forgot its account, so it has to be looked up again.
    state.vpsStoppedOwnerReview = null;
    renderVpsOwner({ registrationId: result.account.registrationId,
      ...(result.runtimeState === "stopped" ? { state: "stopped" }
        : { state: "owned", account: result.account, runtimeUpdateAvailable: false }),
      destination: { n8nContainerId: owner.n8nContainerId, networkId: owner.networkId } });
  } catch (error) {
    await endVpsSession(error);
    return;
  }
  await settleVpsOwner(`Relmio is ${repairing ? "repaired" : "updated"}. Nothing changes in n8n.`);
}

createSiwcRecovery({
  root: element("vps-siwc-recovery"), api, vps: true,
  getTarget: n8nTarget,
  onReview: showReview,
  async onResult({ outcome }) {
    await siwc.load({ welcome: false });
    clearEndedVpsConnectionState();
    showStep(2);
    setMessage(outcome === "finished" ? "The earlier transfer is confirmed. Connect again to go on."
      : "The server did not take the earlier sign-in. Connect again and sign in once more.");
  },
  onError: showError,
});

for (const button of document.querySelectorAll(
  "[data-copy-target], [data-copy-group]",
)) {
  button.addEventListener("click", handleCopyClick);
}

element("dismiss-error").addEventListener("click", () => {
  clearError();
  focusTitle();
});

element("back-button").addEventListener("click", goBack);
for (const button of document.querySelectorAll("[data-step-target]")) {
  button.addEventListener("click", () => goToEarlierStep(Number(button.dataset.stepTarget)));
}
updateStepNavigation();

renderHttpRequestBody(element("result-model").textContent);
initializeVpsWizard().catch(showError);
