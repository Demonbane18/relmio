import { bindFingerprintHelper, bindHostingReadiness, bindSshAuthentication, bindSshStages, clearConnectFindings, clearFieldError, createCredentialSshGuard, findingError, recommendedContainer, sameSshIdentity, showConnectFindings, supportsServerHosting, topFinding } from "./ssh-form.js";
import { lostSession, readWizardSession, relmioEnded, showInstallSuccess, wizardApiError } from "./session.js";
import { ANOTHER_SERVER, arrive, askWhichN8n, clearReceipt, createRoute, done, setMessage, showFoundN8n, showPanel, showReceipt, syncReceipt } from "./route.js";
import { formatLocalDateTime } from "./time.js";
import { initWizardTopbar } from "./topbar.js";
import { renderConnectRecipe } from "./n8n-recipe.js";

const token = readWizardSession();
const element = id => document.getElementById(id);
const state = { busy: false, fingerprint: null, status: null, signedIn: null, plan: null, action: null, receipt: null, generation: 0, discovery: null, networks: null };
const { clearError, perform, send, showError, showProblem, showState } = createRoute({ state, token, onSettled: () => syncConnectionControls() });
// The recipe takes both out of the page while there is no key to show.
const clientKey = element("client-key");
const copyKey = element("copy-key");
function renderReadyRecipe() {
  renderConnectRecipe(element("n8n-settings"), {
    version: state.networks?.probe?.n8n?.version, companion: "claude",
    key: clientKey, keyButton: copyKey, model: element("recipe-model"),
    more: element("recipe-more"), announce: setMessage });
}
// What the final screen says for each action. The press under the named server confirms it.
// `consent` is asked on its own, for background plan use, a new key and deleting the sign-in.
const BACKGROUND = "Also in the background. Only for my own work, never for other people's.";
const ACTIONS = {
  install: { title: "Ready to install", button: "Install", working: "Installing Relmio", summary: "Install Claude companion.",
    effect: "Adds one small program here.",
    signIn: ["Your Claude sign-in", "Stored on this server. Anyone with admin access or a backup can read it."],
    consent: ["My n8n workflows may use my Claude plan", BACKGROUND] },
  replace: { title: "Ready to replace", button: "Replace", working: "Replacing Relmio", summary: "Replace Claude companion and key.",
    effect: "Relmio rebuilds its program here.",
    signIn: ["Your sign-in stays", "n8n needs the new key."],
    consent: ["Make a new key", `The old one stops working. My n8n workflows may use my Claude plan. ${BACKGROUND}`] },
  renew: { title: "Ready to renew", button: "Renew", working: "Renewing your approval", summary: "Renew Claude approval.",
    effect: "Relmio restarts its program here.", signIn: ["Your sign-in and key stay", "Claude can answer for up to 7 more days."] },
  "sign-out": { title: "Sign out of Claude?", button: "Sign out", working: "Signing out", summary: "Sign out of Claude. This signs out only this companion's Claude session.",
    effect: "Only Relmio's Claude sign-in here ends.", signIn: ["You can sign in again", "Until then, n8n can't use Claude."] },
  remove: { title: "Remove Claude here?", button: "Remove", working: "Removing Relmio's Claude setup",
    summary: "Remove Claude companion. This deletes its saved Claude login, files and companion. Other companions and n8n data stay.",
    effect: "Relmio's Claude program and files are deleted.", signIn: ["Your saved Claude sign-in is deleted", "You can't undo this."],
    consent: ["Delete the sign-in and files", "Other Relmio setups and your n8n data stay."] },
};
const approvalActions = ["install", "replace", "renew"];
// What Docker says about a companion that is not simply running.
const companionTrouble = {
  stopped: "Relmio is stopped", missing: "Relmio's program is missing",
  restarting: "Relmio keeps restarting", unhealthy: "Relmio is not answering",
};
const reviewFields = ["officialBinaryReviewed", "effectivePolicyReviewed", "nativeAuthAndBillingReviewed", "policyChangesControlled"];
let sshIdentityDecision = 0;
const hostReport = () => ({ flow: "claude", container: element("container").value, network: element("network").value });
const sshSession = createCredentialSshGuard({ token, hostReport, onIdentityDecision() { sshIdentityDecision++; }, onMismatch() {
  invalidateBoundaryState();
  element("container").replaceChildren();
  element("network").replaceChildren();
  resetHost();
  showPanel("ssh-panel");
} });

// What Relmio knows about the Claude sign-in: true, false, or null while it was not checked.
// `asked` marks a check the person started, so only that one says that the sign-in is missing.
function showLoginState(signedIn, plan = "", asked = false) {
  state.signedIn = signedIn;
  element("login-state").textContent = signedIn ? `Signed in to your Claude plan${plan ? ` (${plan})` : ""}.`
    : signedIn === false && asked ? "Not signed in yet. Finish the steps above, then check again." : "";
  element("sign-in-value").textContent = signedIn === null ? "Not checked" : signedIn ? `Signed in${plan ? ` (${plan})` : ""}` : "Not signed in";
}
// The n8n key field. `fresh` marks a key that was issued just now and is shown once.
function showClientKey(value, fresh = false) {
  clientKey.textContent = value;
  // A typed key was for the companion shown until now, so it never reaches the next one.
  element("saved-client-key").value = "";
  syncReceipt();
  if (fresh) copyKey.dataset.guideState = "fresh";
  else delete copyKey.dataset.guideState;
}
function forgetReceipt() { state.receipt = null; clearReceipt(); }
// A date for people, with the exact instant kept in the datetime attribute.
function dateNode(value) {
  const text = formatLocalDateTime(value);
  if (!text) return String(value ?? "");
  const time = document.createElement("time");
  time.setAttribute("datetime", value);
  time.textContent = text;
  return time;
}

async function api(path, body = {}, method = "POST") {
  if (!token) throw lostSession();
  await sshSession.before(path);
  let response;
  try {
    response = await fetch(path, {
      method, credentials: "omit", redirect: "error", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Setup-Token": token },
      ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
    });
  } catch { throw relmioEnded(); }
  const result = await response.json().catch(() => null);
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("The wizard returned an unreadable response. Start a fresh setup link.");
  if (!response.ok) throw wizardApiError(result, response.status, "The operation could not be completed.");
  try { await sshSession.after(path, result); }
  catch (error) {
    if (path !== "/api/vps/claude/apply") throw error;
    showError(done(error));
    return { ...result, sshIdentityUnverified: true };
  }
  return result;
}

function selectedBoundary() { return { containerName: element("container").value, networkName: element("network").value }; }
function selectedModels() { return [...document.querySelectorAll('[name="claude-model"]:checked')].map(input => input.value); }
// claude-sonnet-5-6 reads as Claude Sonnet 5.6. Any other ID stays as it is.
function modelName(id) {
  return id.replace(/^claude-([a-z])([a-z]+)-(\d+)-(\d+)$/u, (_, first, rest, major, minor) => `Claude ${first.toUpperCase()}${rest} ${major}.${minor}`);
}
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
  showLoginState(null);
  clearConnectFindings();
}
function syncConnectionControls() {
  const trusted = Boolean(state.fingerprint && element("trust-host").checked);
  const models = selectedModels();
  sshAuthentication.sync({ trusted });
  element("scan-button").disabled = !supportsServerHosting();
  element("connect-button").disabled = !trusted || !supportsServerHosting();
  element("selection-continue").disabled = !element("network").value;
  element("model-names").textContent = models.map(modelName).join(", ") || "No model chosen";
  element("prepare-button").disabled = models.length === 0 || !Object.values(ownerReview()).every(Boolean);
  element("apply-button").disabled = !approved();
}
// The final press needs a reviewed plan and, where the action asks for one, its own consent.
function approved() {
  return Boolean(state.plan) && (!ACTIONS[state.plan.plan.action].consent || element("confirm-action").checked);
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
  if (!["absent", "manual", "installed", "invalid"].includes(next.state)) throw new Error("Relmio could not read the Claude status. Check again before you continue.");
  state.status = next;
  const installed = next.state === "installed" && next.installation;
  const replace = Boolean(installed?.securityRebuild);
  const trouble = Boolean(installed) && installed.container !== "running";
  for (const control of document.querySelectorAll("[data-claude-current]")) control.hidden = replace;
  element("login-command").textContent = installed && !replace ? next.loginCommand : "";
  if (installed) {
    element("approval-expiry").replaceChildren(...(installed.expiresAt ? [installed.approvalExpired ? "Ended " : "Until ", dateNode(installed.expiresAt)] : ["End date unknown"]));
    // The live field shows the receipt key only once a status confirms the same installation on the
    // same verified server. A replacement has a new install ID, so its old key stays in the receipt.
    const confirmed = state.receipt !== null && typeof installed.installId === "string" && state.receipt.installId === installed.installId &&
      sameSshIdentity(state.receipt.identity, sshSession.adoptedIdentity());
    const fresh = copyKey.dataset.guideState === "fresh";
    if (confirmed && (fresh || !clientKey.textContent)) showClientKey(state.receipt.key, true);
    else if (!confirmed && fresh) showClientKey("");
  } else {
    showClientKey("");
    element("models-result").textContent = "";
  }
  if (!replace && installed?.approvalExpired === true) element("approval-expiry").dataset.guideState = "expired";
  else delete element("approval-expiry").dataset.guideState;
  // Runtime state and approval expiry are facts, not a diagnosis of a restart loop.
  if (trouble && !replace) element("route-state").dataset.guideState = installed.approvalExpired ? "expired" : "not-running";
  else delete element("route-state").dataset.guideState;
  for (const help of document.querySelectorAll("[data-runtime-help]")) help.hidden = !trouble;
  element("recipe-model").textContent = installed?.models?.[0] ?? "";
  renderReadyRecipe();
  const identity = sshSession.adoptedIdentity();
  element("manage-server").textContent = `${identity.username}@${identity.host}`;
  for (const button of document.querySelectorAll("[data-action]")) {
    button.hidden = button.dataset.action === "replace" ? !["manual", "installed"].includes(next.state) || !element("network").value
      : !installed || (replace && button.dataset.action === "renew");
  }
  showStatus();
}
// The view that fits this server: go on with the n8n Relmio found, do the one thing Claude needs, or see that it works.
function showStatus() {
  const { state: found, installation, removed } = state.status;
  // An install or a new key needs a network that n8n uses.
  const begin = (label, action) => element("network").value ? { action: label, run: () => beginAction(action) } : { action: "Check again", run: checkAgain };
  if (removed) return showState({ tone: "success", icon: "check", title: "Claude is removed", text: "Your n8n is unchanged.", manage: false, ...begin("Install again", "install") });
  if (found === "absent") return showPanel("selection-panel");
  if (found === "invalid") return showState({ tone: "danger", icon: "alert", title: "Relmio can't manage this setup",
    text: "It does not match what Relmio installs, so nothing here will change. Ask your server's administrator.", action: "Check again", run: checkAgain, manage: false, other: ANOTHER_SERVER });
  if (found === "manual") return showState({ tone: "warning", icon: "wrench", title: "An earlier setup was found",
    text: "Claude was set up here with commands. Relmio can take over. Your sign-in stays, and n8n gets a new key.", manage: false, ...begin("Take over", "replace") });
  if (installation.securityRebuild) return showState({ tone: "warning", icon: "shield", title: "Claude needs a security update",
    text: "Your sign-in stays. n8n gets a new key.", ...begin("Update", "replace") });
  if (installation.container !== "running") return showState({ tone: "warning", icon: "power", title: companionTrouble[installation.container] ?? "Relmio is not running",
    text: installation.approvalExpired ? "Its approval has ended too. Follow the steps below first, then renew it under Manage." : "Follow the steps below before you change anything.",
    action: "Check again", run: checkAgain });
  if (installation.approvalExpired) return showState({ tone: "warning", icon: "clock", title: "Renew your approval",
    text: "Claude has stopped. You check its use again every 7 days.", action: "Renew", run: () => beginAction("renew") });
  if (state.signedIn === null) return showState({ icon: "user", title: "Relmio is running",
    text: "It has not checked your Claude sign-in yet.", action: "Check sign-in", run: checkSignIn });
  if (!state.signedIn) return showPanel("sign-in-panel");
  // A key issued just now goes into n8n next.
  if (copyKey.dataset.guideState === "fresh") return showPanel("settings-panel");
  return showState({ tone: "success", icon: "check", title: "Relmio is working", text: "n8n uses your Claude plan." });
}
// Reads only whether Claude is signed in, how, and the plan type.
async function readSignIn(asked = true) {
  const generation = state.generation;
  const result = await api("/api/vps/claude/auth-status");
  if (generation !== state.generation) return;
  showLoginState(result.loggedIn === true && result.authMethod === "claude.ai", result.subscriptionType, asked);
}
const checkSignIn = () => perform("Checking your sign-in", async () => { await readSignIn(); showStatus(); }, { icon: "user" });
async function refreshStatus() {
  invalidateReview();
  sshSession.refreshHostReport();
  const generation = ++state.generation;
  const next = await api("/api/vps/claude/status", {}, "GET");
  if (generation !== state.generation) return;
  showLoginState(null);
  renderStatus(next);
  const { installation } = next;
  if (next.state === "installed" && installation.container === "running" && !installation.approvalExpired && !installation.securityRebuild) {
    await readSignIn(false);
    showStatus();
  }
  setMessage("Server checked.");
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
// them and the top warning sit in Details. A finding that stops this setup is thrown.
async function refreshWithFindings() {
  const failure = state.networks && showConnectFindings({ discovery: state.discovery, networks: state.networks,
    network: element("network").value, flow: "claude", token, announce: setMessage });
  showFoundN8n({ version: state.networks?.probe?.n8n?.version, container: element("container").value, host: sshSession.adoptedIdentity().host });
  await refreshStatus();
  if (failure) throw findingError(failure);
}
async function discover() {
  const previous = element("container").value;
  invalidateBoundaryState();
  state.networks = null;
  const generation = ++state.generation;
  const result = await api("/api/discover");
  if (generation !== state.generation) return;
  if (!Array.isArray(result.containers)) throw new Error("Relmio could not read the list of n8n on this server.");
  state.discovery = result;
  selectOptions(element("container"), result.containers.map(item => [item.name, `${item.name} · ${item.image}`]));
  if (result.containers.length === 0) {
    selectOptions(element("network"), []);
    await refreshStatus();
    // A finding names a stopped n8n, a custom image or what runs instead, with its next step.
    const finding = topFinding(result.findings, "claude");
    throw finding ? findingError(finding) : new Error(typeof result.noneFoundMessage === "string" && result.noneFoundMessage.length <= 240
      ? result.noneFoundMessage : "No running n8n was found on this server.");
  }
  if (askWhichN8n(result.containers, previous, chooseN8n)) return;
  // A new check keeps the chosen n8n while it is still running; otherwise Relmio's pick comes first.
  element("container").value = result.containers.some(item => item.name === previous) ? previous : recommendedContainer(result.containers);
  await loadNetworks();
}
// A look that stops this setup is the answer on screen. An installed companion stays
// manageable, and a changed server goes back to the form, so there it is the page error.
// Only a status that this look read counts.
async function look(work) {
  const earlier = state.status;
  try { await work(); }
  catch (error) {
    if (state.status === earlier) state.status = null;
    if (!sshSession.adoptedIdentity() || (state.status && state.status.state !== "absent")) throw error;
    showProblem(error, checkAgain, Boolean(state.networks));
  }
}
const checkAgain = () => perform("Looking for n8n", () => look(discover), { icon: "workflow" });
function chooseN8n(name) {
  forgetReceipt();
  element("container").value = name;
  void perform("Checking your n8n", () => look(loadNetworks), { icon: "workflow" });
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
  if (!approvalActions.includes(action)) return perform("Checking your server", () => prepareReview(action), { icon: "server" });
  const candidate = state.status?.candidate;
  if (!candidate) { showError(new Error("Claude's version details are unavailable. Check again before you continue.")); return; }
  const { version, platform, executableSha256: sha } = candidate;
  element("candidate-release").textContent = version;
  element("candidate-checksum").textContent = `Checksum ${sha.slice(0, 8)}…${sha.slice(-8)}.`;
  element("candidate-version").textContent = `${version} · ${platform}`;
  element("candidate-sha").textContent = sha;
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
  // Renewing keeps the approved models.
  element("model-choices").disabled = action === "renew";
  element("model-change").hidden = action === "renew";
  if (action === "renew") element("model-choices").hidden = true;
  syncConnectionControls();
  showPanel("approval-panel");
}
async function prepareReview(action) {
  invalidateReview();
  const boundary = selectedBoundary();
  const review = ownerReview();
  const models = selectedModels();
  const deploys = ["install", "replace"].includes(action);
  if (approvalActions.includes(action) && (!models.length || !Object.values(review).every(Boolean))) {
    throw new Error("Choose a model and tick all four checks, including Claude Code settings and the risk of losing access.");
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
  const copy = ACTIONS[action];
  const identity = sshSession.adoptedIdentity();
  element("review-title").textContent = copy.title;
  element("review-server").textContent = `${identity.username}@${identity.host}`;
  element("review-effect").textContent = copy.effect;
  [element("review-sign-in").textContent, element("review-sign-in-note").textContent] = copy.signIn;
  element("review-badge").hidden = element("review-notice").hidden = !approvalActions.includes(action);
  element("confirm-row").hidden = !copy.consent;
  [element("confirm-text").textContent, element("confirm-hint").textContent] = copy.consent ?? ["", ""];
  element("review-summary").textContent = deploys
    ? `${copy.summary} ${plan.keepsClaudeLogin ? "The saved Claude login volume is kept." : "Sign in yourself after installation."}`
    : action === "renew" ? `${copy.summary} The saved Claude login volume is kept.` : copy.summary;
  // Only install and replace bind the selected n8n. Other actions touch the installed companion.
  element("review-boundary-label").textContent = deploys ? "n8n / network" : "Installed companion / network";
  element("review-boundary").textContent = `${deploys ? element("container").value : "relmio-claude"} / ${plan.network}`;
  element("review-models").textContent = plan.models.join(", ");
  element("review-version").textContent = `${plan.version} · ${plan.arch}`;
  element("review-sha").textContent = plan.executableSha256;
  element("review-expiry").replaceChildren(plan.expiresAt ? dateNode(plan.expiresAt) : "Not renewed by this action");
  element("apply-button").textContent = copy.button;
  element("apply-button").classList.toggle("rm-button--danger", action === "remove");
  element("apply-button").classList.toggle("rm-button--primary", action !== "remove");
  showPanel("review-panel");
}

for (const id of ["host", "port"]) element(id).addEventListener("input", () => {
  clearFieldError(element(id), "error-text"); clearError(); resetHost(); forgetReceipt();
});
for (const id of ["username", "password"]) element(id).addEventListener("input", () => {
  clearFieldError(element(id), "error-text"); clearError();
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
  void perform("Checking your server", async () => {
    resetHost();
    const result = await api("/api/ssh/fingerprint", { host: element("host").value, port: element("port").value });
    state.fingerprint = result.fingerprint;
    element("fingerprint").textContent = result.fingerprint;
    element("fingerprint-box").hidden = false;
    arrive(element("fingerprint-title"));
  }, { icon: "server" });
});
element("trust-host").addEventListener("change", () => {
  if (!element("trust-host").checked) element("password").value = "";
  syncConnectionControls();
});
element("ssh-form").addEventListener("submit", event => {
  event.preventDefault();
  if (!supportsServerHosting() || !state.fingerprint || !element("trust-host").checked) return;
  void perform("Connecting to your server", async () => {
    await api("/api/ssh/connect", sshAuthentication.request(state.fingerprint));
    // The confirmed identity has been used. Another attempt starts with a fresh check.
    resetHost();
    await look(discover);
  }, { icon: "server" });
});
element("container").addEventListener("change", () => chooseN8n(element("container").value));
element("network").addEventListener("change", () => {
  forgetReceipt(); invalidateBoundaryState();
  void perform("Checking your n8n", () => look(refreshWithFindings), { icon: "workflow" });
});
for (const button of document.querySelectorAll("[data-check]")) button.addEventListener("click", () => void checkAgain());
for (const button of document.querySelectorAll("[data-action]")) button.addEventListener("click", () => { if (!state.busy) void beginAction(button.dataset.action); });
element("selection-continue").addEventListener("click", () => {
  if (state.status?.state === "absent") void beginAction("install");
  else if (state.status) showStatus();
  else void checkAgain();
});
element("approval-panel").addEventListener("change", () => { invalidateReview(); syncConnectionControls(); });
element("prepare-button").addEventListener("click", () => void perform("Checking your server", () => prepareReview(state.action), { icon: "server" }));
element("confirm-action").addEventListener("change", syncConnectionControls);
element("cancel-approval").addEventListener("click", () => showStatus());
element("cancel-review").addEventListener("click", () => {
  // Without a plan the action was sent already, so only a new look can say what is there.
  if (!state.plan) return void checkAgain();
  invalidateReview();
  showPanel(approvalActions.includes(state.action) ? "approval-panel" : "manage-panel");
  setMessage("Nothing was changed.");
});
// After a failed change, unless this server can no longer be confirmed.
const lookAgain = async () => { if (sshSession.adoptedIdentity()) await look(refreshStatus); };
element("apply-button").addEventListener("click", () => {
  if (!approved()) return;
  const reviewed = state.plan;
  const removed = reviewed.plan.action === "remove";
  void perform(ACTIONS[reviewed.plan.action].working, async () => {
    invalidateReview();
    // The reviewed destination, kept with any key this action issues.
    const identity = sshSession.adoptedIdentity();
    const result = await send(() => api("/api/vps/claude/apply", { planId: reviewed.planId, confirmed: true }), lookAgain);
    if (result.clientKey) {
      state.receipt = { key: result.clientKey, identity, installId: result.installId };
      showReceipt(result.clientKey, `For ${identity.username}@${identity.host}:${identity.port}, network ${reviewed.plan.network}.`, result.operationLockRetained === true);
      // The live field waits for a status that confirms this installation and server.
      showClientKey("");
    } else if (removed) forgetReceipt();
    showLoginState(null);
    element("models-result").textContent = "";
    if (!result.sshIdentityUnverified) {
      // The answer to a removal is the new status. After anything else the server says what is there.
      if (removed) renderStatus({ state: "absent", candidate: state.status.candidate, removed });
      else await look(() => refreshStatus().catch((error) => { throw done(error); }));
    }
    if (["install", "replace"].includes(reviewed.plan.action) && !result.sshIdentityUnverified &&
      !result.operationLockRetained && typeof result.installId === "string" &&
      state.status?.installation?.installId === result.installId && state.status.installation.container === "running" &&
      !state.status.installation.approvalExpired && sameSshIdentity(identity, sshSession.adoptedIdentity())) {
      showInstallSuccess(element("install-success"));
    }
    // A new key carries the note about a kept lock. Any other change says it here.
    if (result.operationLockRetained === true && !result.clientKey) throw done(new Error(element("key-receipt-lock").textContent));
    setMessage(result.operationLockRetained === true
      ? "Claude was installed. Save the one-time key now and read the note under it."
      : result.sshIdentityUnverified
        ? "It is done. Save the one-time key, then connect again to check the server."
        : "It is done. Your n8n is unchanged.");
  }, { icon: "download", note: "This can take a few minutes. Keep this page open.", change: true });
});
element("auth-button").addEventListener("click", () => void checkSignIn());
element("manage-auth").addEventListener("click", () => void perform("Checking your sign-in", readSignIn, { icon: "user" }));
element("manage-back").addEventListener("click", () => showStatus());
element("models-button").addEventListener("click", () => void perform("Checking models", async () => {
  const saved = element("saved-client-key");
  const key = saved.value || clientKey.textContent;
  saved.value = "";
  if (!key) throw new Error("Enter your saved Relmio key to check models.");
  const result = await api("/api/vps/claude/models", { clientKey: key });
  if (!Array.isArray(result.models)) throw new Error("The model answer is unreadable. Check the sign-in and approval, then try again.");
  element("models-result").textContent = `Listed models: ${result.models.join(", ")}. A listed model does not prove a workflow succeeds.`;
  setMessage("Model check finished.");
}, { icon: "list-checks" }));
element("disconnect-button").addEventListener("click", () => void perform("Disconnecting", async () => {
  await api("/api/disconnect"); resetHost(); forgetReceipt(); showPanel("ssh-panel");
  setMessage("Disconnected. What is installed stays on that server.");
}, { icon: "server" }));
// A key typed in by hand is a saved key, not the one issued just now.
element("saved-client-key").addEventListener("input", () => { delete copyKey.dataset.guideState; });
window.addEventListener("pagehide", () => { showClientKey(""); forgetReceipt(); });
renderReadyRecipe();
initWizardTopbar({ session: token, isBusy: () => state.busy, loadProjectMeta: () => api("/api/local/project-meta", {}, "GET") });
bindHostingReadiness({ flow: "claude", token, announce: setMessage, onChange: syncConnectionControls });
bindFingerprintHelper({ valueId: "fingerprint", announce: setMessage });
bindSshStages({ formId: "ssh-form", scanId: "scan-button", trustId: "trust-host", connectId: "connect-button" });
const sshAuthentication = bindSshAuthentication({ token, trustId: "trust-host", onChange: invalidateBoundaryState, onError: showError, shouldApplyConnectionStatus: () => sshIdentityDecision === 0 });
if (!token) showError(lostSession());
else void perform("Checking the connection", async () => {
  try { await sshSession.adoptCurrent(); }
  catch (error) {
    if (error.message !== "Connect to the VPS first.") throw error;
    showPanel("ssh-panel"); setMessage("Connect your server to begin. You sign in to Claude later, in your own terminal.");
    return;
  }
  await look(discover);
}, { icon: "server" });
