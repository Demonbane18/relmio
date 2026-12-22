import { bindFingerprintHelper, bindHostingReadiness, bindSshAuthentication, clearConnectFindings, clearFieldError, createCredentialSshGuard, findingError, markRejectedField, recommendedContainer, renderNextStep, sameSshIdentity, showConnectFindings, supportsServerHosting, topFinding } from "./ssh-form.js";
import { flashCopied, readWizardSession, showInstallSuccess, wizardApiError } from "./session.js";
import { formatLocalDateTime } from "./time.js";
import { initWizardTopbar } from "./topbar.js";
import { renderConnectRecipe } from "./n8n-recipe.js";

const token = readWizardSession();
const element = id => document.getElementById(id);
const state = { busy: false, fingerprint: null, status: null, plan: null, action: null, applied: false, receipt: null, generation: 0, discovery: null, networks: null };
function renderReadyRecipe() {
  renderConnectRecipe(element("n8n-settings"), {
    version: state.networks?.probe?.n8n?.version, companion: "claude",
    key: element("client-key"), keyButton: element("copy-key"), model: element("recipe-model"),
    announce: setMessage });
}
const actionLabels = {
  install: "Install Claude companion", replace: "Replace Claude companion and key",
  renew: "Renew Claude approval", "sign-out": "Sign out of Claude", remove: "Remove Claude companion",
};
const approvalActions = ["install", "replace", "renew"];
const replacementWarning = "Replace the companion for a Claude Code security fix. Keep your sign-in and give n8n the new key.";
// What Docker says about a companion that is not simply running.
const companionTrouble = {
  stopped: "is stopped", missing: "has no container",
  restarting: "keeps restarting", unhealthy: "is running but fails its health check",
};
const reviewFields = ["officialBinaryReviewed", "effectivePolicyReviewed", "nativeAuthAndBillingReviewed", "policyChangesControlled"];
const panels = ["ssh-panel", "selection-panel", "approval-panel", "review-panel", "settings-panel"];
let currentView = "ssh-panel";
let sshIdentityDecision = 0;
const hostReport = () => ({ flow: "claude", container: element("container").value, network: element("network").value });
const sshSession = createCredentialSshGuard({ token, hostReport, onIdentityDecision() { sshIdentityDecision++; }, onMismatch() {
  invalidateBoundaryState();
  element("container").replaceChildren();
  element("network").replaceChildren();
  resetHost();
  showView("ssh-panel");
} });

function setMessage(text) { element("status-message").textContent = text; }
// The sign-in line, and its state for the guide: unchecked, waiting or ready.
function showLoginState(text, guideState = "unchecked") {
  element("login-state").textContent = text;
  element("login-state").dataset.guideState = guideState;
  delete element("login-state").dataset.tone;
}
// The receipt leaves out its key only while the settings on screen show it.
function syncReceipt() {
  const shown = currentView === "settings-panel" && Boolean(element("client-key").textContent);
  element("key-receipt-value").textContent = shown ? "" : state.receipt?.key ?? "";
  element("copy-receipt").hidden = shown;
}
// The n8n key field. `fresh` marks a key that was issued just now and is shown once.
function showClientKey(value, fresh = false) {
  element("client-key").textContent = value;
  // A typed key was for the companion shown until now, so it never reaches the next one.
  element("saved-client-key").value = "";
  syncReceipt();
  if (fresh) element("copy-key").dataset.guideState = "fresh";
  else delete element("copy-key").dataset.guideState;
}
// The receipt keeps a just-issued key apart from the live controls, with the
// server and companion it was issued for. Refreshes and a changed SSH identity
// leave it; only a chosen boundary change, a removal or leaving the page clear it.
function showReceipt(key, identity, network, installId, lockRetained) {
  state.receipt = { key, identity, network, installId };
  element("key-receipt-value").textContent = key;
  element("client-key").textContent = "";
  element("copy-receipt").hidden = false;
  element("key-receipt-destination").textContent = `Issued for ${identity.username}@${identity.host}:${identity.port}, companion relmio-claude on network ${network}.`;
  element("key-receipt-lock").hidden = !lockRetained;
  element("key-receipt").hidden = false;
}
function clearReceipt() {
  state.receipt = null;
  element("key-receipt-value").textContent = "";
  element("key-receipt").hidden = true;
}
// A date for people, with the exact instant kept in the datetime attribute.
function dateNode(value) {
  const text = formatLocalDateTime(value);
  if (!text) return String(value ?? "");
  const time = document.createElement("time");
  time.setAttribute("datetime", value);
  time.textContent = text;
  return time;
}
function clearError() {
  element("error-message").hidden = true;
  element("error-message").textContent = "";
  showErrorNext(null);
  globalThis.relmioGuide?.clearError?.();
}
function showError(error) {
  const text = markRejectedField(error?.message ?? "The operation could not be completed.", element, "error-message");
  element("error-message").textContent = text;
  element("error-message").hidden = false;
  showErrorNext(error);
  element("error-message").focus();
  globalThis.relmioGuide?.error?.(error);
}
// What to do next for a coded server check or discovery error, under the error.
function showErrorNext(error) {
  renderNextStep(element("error-next"), error ? error.finding ?? error.code : null, { token, announce: setMessage, withText: false });
}
function showView(id) {
  const previous = currentView;
  currentView = id;
  syncReceipt();
  if (id !== "settings-panel") element("install-success").classList.toggle("rm-install-success", false);
  for (const panel of panels) {
    element(panel).hidden = panel !== id;
    element(panel).toggleAttribute("data-current", panel === id);
  }
  const stage = { "ssh-panel": 1, "selection-panel": 2, "approval-panel": 3, "review-panel": 3, "settings-panel": 4 }[id];
  document.body.dataset.stage = String(stage);
  for (const marker of document.querySelectorAll("[data-stage-marker]")) {
    const step = Number(marker.dataset.stageMarker);
    if (step < stage) marker.dataset.state = "done";
    else delete marker.dataset.state;
    if (step === stage) marker.setAttribute("aria-current", "step");
    else marker.removeAttribute("aria-current");
  }
  if (previous !== id) {
    const heading = element(id).querySelector("h2");
    heading.focus({ preventScroll: true });
    const rect = heading.getBoundingClientRect();
    if (rect.top < document.querySelector(".rm-topbar").getBoundingClientRect().bottom || rect.bottom > innerHeight) heading.scrollIntoView({ block: "start", behavior: "instant" });
  }
}

for (const name of ["click", "pointerdown", "keydown", "beforeinput", "input", "change", "submit"]) {
  document.addEventListener(name, event => {
    if (!state.busy || event.target?.closest?.(".rm-guide-layer, [data-guide-help]") || (name === "keydown" && event.key === "Tab")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

async function perform(label, work) {
  if (state.busy) return;
  state.busy = true;
  const origin = document.activeElement;
  clearError();
  setMessage(label);
  document.body.dataset.operationBusy = "true";
  element("route-steps-content").setAttribute("aria-busy", "true");
  const snapshots = [...document.querySelectorAll("button, input, select, textarea, summary, a[href]")]
    .filter(control => !control.closest(".rm-guide-layer, [data-guide-help]"))
    .map(control => ({ control, disabled: typeof control.disabled === "boolean" ? control.disabled : null, tabIndex: control.getAttribute("tabindex") }));
  for (const { control, disabled } of snapshots) {
    if (disabled !== null) control.disabled = true;
    else control.setAttribute("tabindex", "-1");
  }
  element("operation-progress-label").textContent = label;
  element("operation-progress-bar").setAttribute("aria-valuetext", label);
  element("operation-progress").hidden = false;
  // Disabling the focused control drops keyboard focus, so the progress card holds it during the work.
  if (snapshots.some(({ control, disabled }) => control === origin && disabled === false)) element("operation-progress").focus();
  const started = Date.now();
  const timer = window.setInterval(() => {
    const seconds = Math.floor((Date.now() - started) / 1000);
    element("operation-progress-elapsed").textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    element("operation-progress-elapsed").setAttribute("datetime", `PT${seconds}S`);
  }, 1000);
  try { await work(); }
  catch (error) { showError(error); }
  finally {
    window.clearInterval(timer);
    element("operation-progress").hidden = true;
    element("operation-progress-elapsed").textContent = "00:00";
    for (const { control, disabled, tabIndex } of snapshots) {
      if (disabled !== null) control.disabled = disabled;
      else if (tabIndex === null) control.removeAttribute("tabindex");
      else control.setAttribute("tabindex", tabIndex);
    }
    state.busy = false;
    document.body.dataset.operationBusy = "false";
    element("route-steps-content").setAttribute("aria-busy", "false");
    syncConnectionControls();
    // Keyboard focus returns to the control that started this, unless an error or a new view took it.
    if ([document.body, origin, element("operation-progress")].includes(document.activeElement) && origin?.isConnected && !origin.disabled && origin.getClientRects().length) {
      origin.focus({ preventScroll: true });
    }
  }
}

async function api(path, body = {}, method = "POST") {
  if (!token) throw new Error("This private wizard session is missing. Return to Relmio and open a fresh setup link.");
  await sshSession.before(path);
  let response;
  try {
    response = await fetch(path, {
      method, credentials: "omit", mode: "same-origin", redirect: "error", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Setup-Token": token },
      ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
    });
  } catch { throw new Error("The local wizard server is not reachable. Keep its terminal open, then reopen Relmio."); }
  const result = await response.json().catch(() => null);
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("The wizard returned an unreadable response. Start a fresh setup link.");
  if (!response.ok) throw wizardApiError(result, response.status, "The operation could not be completed.");
  try { await sshSession.after(path, result); }
  catch (error) {
    if (path !== "/api/vps/claude/apply") throw error;
    showError(error);
    return { ...result, sshIdentityUnverified: true };
  }
  return result;
}

function selectedBoundary() { return { containerName: element("container").value, networkName: element("network").value }; }
function selectedModels() { return [...document.querySelectorAll('[name="claude-model"]:checked')].map(input => input.value); }
function ownerReview() { return Object.fromEntries(reviewFields.map(field => [field, document.querySelector(`[data-review="${field}"]`).checked])); }
function invalidateReview() {
  state.plan = null;
  element("confirm-action").checked = false;
  element("apply-button").disabled = true;
}
function invalidateBoundaryState() {
  state.generation++;
  invalidateReview();
  state.status = null;
  state.action = null;
  showClientKey("");
  element("login-command").textContent = "";
  element("models-result").textContent = "";
  showLoginState("Sign-in has not been checked.");
  clearConnectFindings();
}
function syncConnectionControls() {
  const trusted = Boolean(state.fingerprint && element("trust-host").checked);
  sshAuthentication.sync({ trusted });
  element("scan-button").disabled = !supportsServerHosting();
  element("connect-button").disabled = !trusted || !supportsServerHosting();
  element("apply-button").disabled = !state.plan || !element("confirm-action").checked;
  element("prepare-button").disabled = selectedModels().length === 0 || !Object.values(ownerReview()).every(Boolean);
}
function selectOptions(node, values) {
  node.replaceChildren(...values.map(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    return option;
  }));
}
function renderStatus(next) {
  if (!["absent", "manual", "installed", "invalid"].includes(next.state)) throw new Error("Claude status is unreadable. Refresh status before continuing.");
  const previousRuntime = state.status?.installation?.container;
  const wasOutdated = state.status?.installation?.securityRebuild;
  state.status = next;
  const installed = next.state === "installed" && next.installation;
  const running = installed && installed.container === "running";
  const replace = Boolean(installed?.securityRebuild);
  const trouble = installed && !running ? `The Claude companion ${companionTrouble[installed.container] ?? "is not running"}.` : "";
  const expired = !replace && Boolean(trouble) && installed.approvalExpired === true;
  // A short warning stays in the step. The recovery steps sit in the rail notes ([data-runtime-help]).
  element("installation-state").textContent = replace ? replacementWarning : expired
    ? `${trouble} Its approval also expired. Review Renew approval under Manage companion and login storage.`
    : trouble || {
      absent: "No Claude companion is installed on this VPS.",
      manual: "A manual Claude companion was found. Replacement keeps its Claude login volume and creates a new Relmio key.",
      installed: "Claude companion found. Check its approval and sign-in before using it.",
      invalid: "This installation is unrecognized. Relmio will not change it. Inspect it with your server administrator.",
    }[next.state];
  element("installation-state").classList.toggle("rm-callout--warning", replace || Boolean(trouble));
  element("installation-state").classList.toggle("rm-callout--neutral", !replace && !trouble);
  // Runtime state and approval expiry are facts, not a diagnosis of a restart loop.
  if (trouble) element("installation-state").dataset.guideState = expired ? "expired" : "not-running";
  else delete element("installation-state").dataset.guideState;
  element("settings-title").textContent = replace ? "Replace the Claude companion" : "Sign in and connect n8n";
  if (replace || wasOutdated) element("companion-management").open = replace;
  for (const control of document.querySelectorAll("[data-claude-current]")) control.hidden = replace;
  element("login-command").textContent = installed && !replace ? next.loginCommand : "";
  if (installed) {
    element("approval-expiry").replaceChildren(`${installed.approvalExpired ? "Approval expired" : "Approval expires"}: `, dateNode(installed.expiresAt));
    // The live field shows the receipt key only once a status confirms the same installation on the
    // same verified server. A replacement has a new install ID, so its old key stays in the receipt.
    const confirmed = state.receipt !== null && typeof installed.installId === "string" && state.receipt.installId === installed.installId &&
      sameSshIdentity(state.receipt.identity, sshSession.adoptedIdentity());
    const fresh = element("copy-key").dataset.guideState === "fresh";
    if (confirmed && (fresh || !element("client-key").textContent)) showClientKey(state.receipt.key, true);
    else if (!confirmed && fresh) showClientKey("");
    if (replace || trouble) {
      showLoginState(replace ? `${trouble} ${replacementWarning}`.trim() : `${trouble}${expired ? " Its approval also expired. Review Renew approval." : ""}`);
      element("login-state").dataset.tone = "warning";
    } else if (wasOutdated || (previousRuntime && previousRuntime !== "running")) {
      showLoginState("Sign-in has not been checked.");
    }
  } else {
    showClientKey("");
    element("models-result").textContent = "";
  }
  if (!replace && installed?.approvalExpired === true) element("approval-expiry").dataset.guideState = "expired";
  else delete element("approval-expiry").dataset.guideState;
  element("recipe-model").textContent = installed?.models?.[0] ?? "";
  renderReadyRecipe();
  for (const link of document.querySelectorAll("[data-runtime-help]")) link.hidden = !trouble;
  element("selection-continue").hidden = !installed;
  for (const button of document.querySelectorAll("[data-action]")) {
    button.hidden = button.dataset.action === "install" ? next.state !== "absent" || !element("network").value
      : button.dataset.action === "replace" ? !["manual", "installed"].includes(next.state) || !element("network").value
        : !installed || (replace && button.dataset.action === "renew");
  }
  // One primary action per view: Continue once a companion is installed, the review otherwise.
  element("selection-replace").classList.toggle("rm-button--primary", !installed);
  // Keep a just-issued key in view. Other runtime trouble starts at inspection;
  // expired approval can be reviewed from the companion's settings.
  showView(installed && (replace || running || expired || element("copy-key").dataset.guideState === "fresh") ? "settings-panel" : "selection-panel");
}
async function refreshStatus() {
  invalidateReview();
  sshSession.refreshHostReport();
  const generation = ++state.generation;
  const next = await api("/api/vps/claude/status", {}, "GET");
  if (generation !== state.generation) return;
  renderStatus(next);
  setMessage("VPS status checked. Existing n8n is unchanged.");
}
async function loadNetworks() {
  invalidateBoundaryState();
  state.networks = null;
  const generation = ++state.generation;
  const result = await api("/api/networks", { containerName: element("container").value });
  if (generation !== state.generation) return;
  state.networks = result;
  selectOptions(element("network"), result.networks.map(name => [name, name]));
  if (result.networks.includes(result.recommended)) element("network").value = result.recommended;
  await refreshWithFindings();
}
// What the server check found for the chosen n8n and network: why Relmio picked
// them and the top warning sit under the choices. A finding that stops this
// setup becomes the page error, which also opens its Help.
async function refreshWithFindings() {
  const failure = state.networks && showConnectFindings({ discovery: state.discovery, networks: state.networks,
    network: element("network").value, flow: "claude", token, announce: setMessage });
  await refreshStatus();
  if (failure) showError(findingError(failure));
}
async function discover() {
  const previous = element("container").value;
  invalidateBoundaryState();
  state.networks = null;
  const generation = ++state.generation;
  const result = await api("/api/discover");
  if (generation !== state.generation) return;
  if (!Array.isArray(result.containers)) throw new Error("The n8n container response is unreadable.");
  state.discovery = result;
  if (result.containers.length === 0) {
    selectOptions(element("container"), []);
    selectOptions(element("network"), []);
    await refreshStatus();
    // A finding names a stopped n8n, a custom image or what runs instead, with
    // its next step. An installed companion stays manageable either way.
    const finding = topFinding(result.findings, "claude");
    if (finding) throw findingError(finding);
    const explanation = typeof result.noneFoundMessage === "string" && result.noneFoundMessage.length <= 240
      ? result.noneFoundMessage : "No running n8n container was found.";
    setMessage(`${explanation} You can still manage an installed Claude companion.`);
    return;
  }
  selectOptions(element("container"), result.containers.map(item => [item.name, `${item.name} · ${item.image}`]));
  // A refresh keeps the chosen n8n while it is still running; otherwise Relmio's pick comes first.
  element("container").value = result.containers.some(item => item.name === previous) ? previous : recommendedContainer(result.containers);
  showView("selection-panel");
  await loadNetworks();
}
function resetHost() {
  state.fingerprint = null;
  invalidateBoundaryState();
  element("trust-host").checked = false;
  element("fingerprint-box").hidden = true;
  element("fingerprint").textContent = "";
  element("password").value = "";
  syncConnectionControls();
}

function beginAction(action) {
  invalidateReview();
  state.action = action;
  if (!approvalActions.includes(action)) return perform("Preparing the review…", () => prepareReview(action));
  const candidate = state.status?.candidate;
  if (!candidate) { showError(new Error("Claude's binary pin is unavailable. Refresh status before reviewing.")); return; }
  element("candidate-version").textContent = `${candidate.version} · ${candidate.platform}`;
  element("candidate-sha").textContent = candidate.executableSha256;
  for (const input of document.querySelectorAll("[data-review]")) input.checked = false;
  const models = state.status?.installation?.models;
  if (models) {
    const group = element("model-choices").querySelector(".rm-cluster");
    for (const model of models) {
      if ([...group.querySelectorAll("input")].some(input => input.value === model)) continue;
      const label = document.createElement("label");
      label.className = "rm-check";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.name = "claude-model";
      input.value = model;
      const text = document.createElement("span");
      text.textContent = model;
      label.append(input, text);
      group.append(label);
    }
    for (const input of document.querySelectorAll('[name="claude-model"]')) input.checked = models.includes(input.value);
  }
  element("model-choices").disabled = action === "renew";
  syncConnectionControls();
  showView("approval-panel");
}
async function prepareReview(action) {
  invalidateReview();
  // Apply sets this once the reviewed action is sent, so Back cannot claim that nothing changed.
  state.applied = false;
  const boundary = selectedBoundary();
  const review = ownerReview();
  const models = selectedModels();
  const deploys = ["install", "replace"].includes(action);
  if (approvalActions.includes(action) && (!models.length || !Object.values(review).every(Boolean))) {
    throw new Error("Choose a model and complete all four checks, including Claude Code settings and the risk of losing access.");
  }
  const result = await api("/api/vps/claude/plan", {
    action,
    ...(deploys ? { ...boundary, models, review } : action === "renew" ? { review } : {}),
  });
  const plan = result.plan;
  if (!result.planId || plan?.action !== action || plan.installDirectory !== "/docker/n8n-openai-oauth/claude" ||
    plan.endpoint !== "http://relmio-claude:14502/v1" || plan.operationLockPath !== "/docker/n8n-openai-oauth/.claude-operation.lock" ||
    plan.restarts !== 0 || !Array.isArray(plan.existingN8nChanges) || plan.existingN8nChanges.length || !Array.isArray(plan.publishedPorts) || plan.publishedPorts.length) {
    throw new Error("The reviewed Claude safety boundary is invalid. Review a fresh plan.");
  }
  if (JSON.stringify(boundary) !== JSON.stringify(selectedBoundary())) return;
  state.plan = result;
  element("review-summary").textContent = `${actionLabels[action]}. ${action === "remove" ? "This deletes its saved Claude login, files and companion. Other companions and n8n data stay."
    : action === "sign-out" ? "This signs out only this companion's Claude session."
      : plan.keepsClaudeLogin ? "The saved Claude login volume is kept." : "Sign in yourself after installation."}`;
  // Only install and replace bind the selected n8n. Other actions touch the installed companion.
  element("review-boundary-label").textContent = deploys ? "n8n / network" : "Installed companion / network";
  element("review-boundary").textContent = `${deploys ? element("container").value : "relmio-claude"} / ${plan.network}`;
  element("review-models").textContent = plan.models.join(", ");
  element("review-version").textContent = `${plan.version} · ${plan.arch}`;
  element("review-sha").textContent = plan.executableSha256;
  element("review-expiry").replaceChildren(plan.expiresAt ? dateNode(plan.expiresAt) : "Not renewed by this action");
  element("apply-button").textContent = actionLabels[action];
  element("apply-button").classList.toggle("rm-button--danger", action === "remove");
  element("apply-button").classList.toggle("rm-button--primary", action !== "remove");
  showView("review-panel");
  setMessage("Review the exact plan and confirm when ready.");
}

for (const id of ["host", "port"]) element(id).addEventListener("input", () => {
  clearFieldError(element(id), "error-message"); clearError(); resetHost(); clearReceipt();
});
for (const id of ["username", "password"]) element(id).addEventListener("input", () => {
  clearFieldError(element(id), "error-message"); clearError();
});
element("ssh-form").addEventListener("invalid", event => {
  const label = { host: "Hostname", port: "Port", username: "Username", password: "Password" }[event.target.id];
  if (!label) return;
  event.preventDefault(); showError(new Error(`${label} is invalid.`));
}, true);
element("scan-button").addEventListener("click", () => {
  if (!supportsServerHosting()) return;
  for (const id of ["host", "port"]) if (!element(id).checkValidity()) {
    showError(new Error(id === "host" ? "Hostname is invalid." : "Port is invalid.")); return;
  }
  void perform("Checking VPS identity…", async () => {
    resetHost();
    const result = await api("/api/ssh/fingerprint", { host: element("host").value, port: element("port").value });
    state.fingerprint = result.fingerprint;
    element("fingerprint").textContent = result.fingerprint;
    element("fingerprint-box").hidden = false;
    setMessage("Compare the fingerprint before authenticating.");
  }).then(() => {
    // As on the main setup page, a finished check hands focus to the confirmation.
    if (state.fingerprint && document.activeElement === element("scan-button")) element("trust-host").focus();
  });
});
element("trust-host").addEventListener("change", () => {
  if (!element("trust-host").checked) element("password").value = "";
  syncConnectionControls();
});
element("ssh-form").addEventListener("submit", event => {
  event.preventDefault();
  if (!supportsServerHosting() || !state.fingerprint || !element("trust-host").checked) return;
  void perform("Connecting and finding n8n…", async () => {
    await api("/api/ssh/connect", sshAuthentication.request(state.fingerprint));
    // The confirmed identity has been used. Another attempt starts with a fresh check.
    resetHost();
    await discover();
  });
});
element("container").addEventListener("change", () => { clearReceipt(); void perform("Reading private networks…", loadNetworks); });
element("network").addEventListener("change", () => { clearReceipt(); invalidateBoundaryState(); void perform("Checking companion…", refreshWithFindings); });
element("refresh-button").addEventListener("click", () => void perform("Finding n8n and checking companion…", discover));
for (const button of document.querySelectorAll("[data-action]")) button.addEventListener("click", () => { if (!state.busy) void beginAction(button.dataset.action); });
element("approval-panel").addEventListener("change", () => { invalidateReview(); syncConnectionControls(); });
element("prepare-button").addEventListener("click", () => void perform("Preparing the review…", () => prepareReview(state.action)));
element("confirm-action").addEventListener("change", syncConnectionControls);
for (const id of ["cancel-review", "cancel-approval"]) element(id).addEventListener("click", () => {
  if (state.busy) return;
  invalidateReview();
  showView(state.status?.state === "installed" ? "settings-panel" : "selection-panel");
  setMessage(state.applied ? "Back to the companion. Check its status before another action." : "No companion action was applied.");
});
element("apply-button").addEventListener("click", () => {
  if (!state.plan || !element("confirm-action").checked) return;
  void perform("Applying the reviewed companion action…", async () => {
    const reviewed = state.plan;
    invalidateReview();
    state.applied = true;
    // The reviewed destination, kept with any key this action issues.
    const identity = sshSession.adoptedIdentity();
    const result = await api("/api/vps/claude/apply", { planId: reviewed.planId, confirmed: true });
    if (result.clientKey) {
      showReceipt(result.clientKey, identity, reviewed.plan.network, result.installId, result.operationLockRetained === true);
      // The live field waits for a status that confirms this installation and server.
      showClientKey("");
    } else if (reviewed.plan.action === "remove") clearReceipt();
    showLoginState("Sign-in has not been checked.");
    element("models-result").textContent = "";
    if (!result.sshIdentityUnverified) await refreshStatus();
    if (["install", "replace"].includes(reviewed.plan.action) && !result.sshIdentityUnverified &&
      !result.operationLockRetained && typeof result.installId === "string" &&
      state.status?.installation?.installId === result.installId && state.status.installation.container === "running" &&
      !state.status.installation.approvalExpired && sameSshIdentity(identity, sshSession.adoptedIdentity())) {
      showInstallSuccess(element("install-success"));
    }
    setMessage(result.operationLockRetained === true
      ? "Claude was installed. Save the one-time key now and read the note under it."
      : result.sshIdentityUnverified
        ? "The reviewed Claude action completed. Save the one-time key, then reconnect to verify VPS status."
        : "The reviewed Claude action completed. Existing n8n is unchanged.");
  });
});
element("auth-button").addEventListener("click", () => void perform("Checking Claude sign-in…", async () => {
  const result = await api("/api/vps/claude/auth-status");
  const signedIn = result.loggedIn === true && result.authMethod === "claude.ai";
  if (state.status?.installation?.securityRebuild) {
    showLoginState(`${signedIn ? "Signed in to a Claude plan." : "No Claude plan sign-in confirmed."} ${replacementWarning}`);
    element("login-state").dataset.tone = "warning";
    setMessage("Sign-in check finished.");
    return;
  }
  showLoginState(signedIn
    ? `Claude plan sign-in confirmed${result.subscriptionType ? ` (${result.subscriptionType})` : ""}. Check models next.`
    : "Claude plan sign-in is not ready. Complete sign-in in your own terminal, then check again.", signedIn ? "ready" : "waiting");
  setMessage("Sign-in check finished. Model availability is a separate check.");
}));
element("models-button").addEventListener("click", () => void perform("Checking approved models…", async () => {
  const saved = element("saved-client-key");
  const key = saved.value || element("client-key").textContent;
  saved.value = "";
  if (!key) throw new Error("Enter your saved Relmio key to check models.");
  const result = await api("/api/vps/claude/models", { clientKey: key });
  if (!Array.isArray(result.models)) throw new Error("The model response is unreadable. Check sign-in and approval before trying again.");
  element("models-result").textContent = `Listed models: ${result.models.join(", ")}. A listed model does not prove a workflow succeeds.`;
  setMessage("Model check finished.");
}));
for (const [id, source, message] of [["copy-receipt", "key-receipt-value", "Relmio key copied. Save it directly in n8n."], ["copy-login", "login-command", "Command copied. Run it in your own terminal."]]) {
  element(id).addEventListener("click", async () => {
    if (state.busy) return;
    const value = element(source).textContent;
    if (!value) return;
    try { await navigator.clipboard.writeText(value); flashCopied(element(id)); setMessage(message); }
    catch { showError(new Error("Clipboard access was refused. Select and copy the value manually.")); }
  });
}
element("disconnect-button").addEventListener("click", () => void perform("Disconnecting…", async () => {
  await api("/api/disconnect"); resetHost(); clearReceipt(); showView("ssh-panel");
  setMessage("Disconnected. Your installed companion remains on the VPS.");
}));
// A key typed in by hand is a saved key, not the one issued just now.
element("saved-client-key").addEventListener("input", () => { delete element("copy-key").dataset.guideState; });
window.addEventListener("pagehide", () => { showClientKey(""); clearReceipt(); });
element("settings-back").addEventListener("click", () => { if (!state.busy) showView("selection-panel"); });
element("selection-continue").addEventListener("click", () => { if (!state.busy && state.status?.state === "installed") showView("settings-panel"); });
renderReadyRecipe();
initWizardTopbar({ session: token, isBusy: () => state.busy, loadProjectMeta: () => api("/api/local/project-meta", {}, "GET") });
bindHostingReadiness({ flow: "claude", token, announce: setMessage, onChange: syncConnectionControls });
bindFingerprintHelper({ valueId: "fingerprint", announce: setMessage });
const sshAuthentication = bindSshAuthentication({ token, trustId: "trust-host", onChange: invalidateBoundaryState, shouldApplyConnectionStatus: () => sshIdentityDecision === 0 });
if (!token) setMessage("Open this page from the Relmio wizard to establish a private session.");
else void perform("Checking the VPS connection…", async () => {
  try { await sshSession.adoptCurrent(); await discover(); }
  catch (error) {
    if (error.message !== "Connect to the VPS first.") throw error;
    showView("ssh-panel"); setMessage("Connect to your VPS to begin. Claude sign-in happens later in your own terminal.");
  }
});
