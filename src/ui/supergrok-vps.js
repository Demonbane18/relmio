import { bindFingerprintHelper, bindHostingReadiness, bindSshAuthentication, bindSshStages, clearConnectFindings, clearFieldError, createCredentialSshGuard, findingError, recommendedContainer, sameSshIdentity, showConnectFindings, supportsServerHosting, topFinding } from "./ssh-form.js";
import { lostSession, readWizardSession, relmioEnded, showInstallSuccess, whenVisible, wizardApiError } from "./session.js";
import { ANOTHER_SERVER, arrive, askWhichN8n, clearReceipt, createRoute, done, setMessage, showFoundN8n, showPanel, showReceipt, syncReceipt } from "./route.js";
import { initWizardTopbar } from "./topbar.js";
import { renderConnectRecipe } from "./n8n-recipe.js";

const token = readWizardSession();
const element = (id) => document.getElementById(id);
const state = {
  busy: false,
  fingerprint: null,
  plan: null,
  requestGeneration: 0,
  loginGeneration: 0,
  pollTimer: null,
  // What the last failed check of a sign-in said, and the attempt that was on when the server was lost.
  checkFailure: null,
  lostLogin: null,
  status: null,
  // Whether Grok is signed in: true, false, or null while Relmio cannot tell.
  signedIn: null,
  // The account action that runs on the server: sign-in or sign-out.
  accountAction: "sign-in",
  discovery: null,
  networks: null,
};
const { clearError, perform, send, showError, showProblem, showState } = createRoute({ state, token, onSettled: () => syncConnectionControls(),
  stillChanging: () => Boolean(state.status?.credentialActionRunning) });
// The recipe takes both out of the page while there is no key to show.
const clientKey = element("client-key");
const copyKey = element("copy-key");
function renderReadyRecipe() {
  renderConnectRecipe(element("n8n-settings"), {
    version: state.networks?.probe?.n8n?.version, companion: "supergrok",
    key: clientKey, keyButton: copyKey, model: element("recipe-model"),
    more: element("recipe-more"), announce: setMessage });
}
function showClientKey(value) {
  clientKey.textContent = value;
  // A typed key was for the companion shown until now, so it never reaches the next one.
  element("saved-client-key").value = "";
  syncReceipt();
}
let sshIdentityDecision = 0;
const hostReport = () => ({ flow: "supergrok", container: element("container").value, network: element("network").value });
const sshSession = createCredentialSshGuard({ token, hostReport, onIdentityDecision() { sshIdentityDecision++; }, onMismatch() {
  state.lostLogin = state.loginGeneration;
  invalidateBoundaryState();
  element("container").replaceChildren();
  element("network").replaceChildren();
  resetHost();
  showPanel("ssh-panel");
} });

// What the final screen says for each action. The press under the named server confirms it.
// `consent` is asked on its own, for background plan use and deleting the sign-in. Signing in
// and cancelling it have no screen here: their own screen names the server.
const ACTIONS = {
  install: { title: "Ready to install", button: "Install", working: "Installing Relmio", summary: "Install a fresh private SuperGrok companion.",
    effect: "Adds one small program here.",
    signIn: ["Your Grok sign-in", "Stored on this server. Anyone with admin access or a backup can read it."],
    consent: ["My n8n workflows may use my SuperGrok plan", "Also in the background. Only for my own work, never for other people's."] },
  "sign-out": { title: "Sign out of Grok?", button: "Sign out", working: "Signing out", summary: "Sign out only this companion's Grok session.",
    effect: "Only Relmio's Grok sign-in here ends.", signIn: ["You can sign in again", "Until then, n8n can't use Grok."] },
  remove: { title: "Remove Grok here?", button: "Remove", working: "Removing Relmio's Grok setup", summary: "Remove this companion and its Grok session volume.",
    effect: "Relmio's Grok program and files are deleted.", signIn: ["Your saved Grok sign-in is deleted", "You can't undo this."],
    consent: ["Delete the sign-in and files", "Other Relmio setups and your n8n data stay."] },
  "sign-in": { working: "Starting the Grok sign-in" },
  "cancel-sign-in": { working: "Cancelling the sign-in" },
};

async function readProjectMeta() {
  if (!token) throw lostSession();
  const response = await fetch("/api/local/project-meta", {
    headers: { "X-Setup-Token": token }, credentials: "omit", mode: "same-origin", redirect: "error", cache: "no-store",
  });
  if (!response.ok) throw new Error("Relmio project details are unavailable.");
  return response.json();
}

async function api(path, body = {}) {
  if (!token) throw lostSession();
  await sshSession.before(path);
  let response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Setup-Token": token },
      body: JSON.stringify(body),
    });
  } catch {
    throw relmioEnded();
  }
  const result = await response.json().catch(() => null);
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("The wizard returned an unreadable response. Start a fresh setup link.");
  }
  if (!response.ok) throw wizardApiError(result, response.status, "The operation could not be completed.");
  try {
    await sshSession.after(path, result);
  } catch (error) {
    // A completed apply keeps its one-time result. The guard has already cleared the live controls.
    if (path !== "/api/vps/supergrok/apply") throw error;
    showError(done(error));
    return { ...result, sshIdentityUnverified: true };
  }
  return result;
}

function selectedBoundary() {
  return { containerName: element("container").value, networkName: element("network").value };
}

function boundaryKey(boundary = selectedBoundary()) {
  return `${boundary.containerName}\u0000${boundary.networkName}`;
}

// The page's own line, before a sign-in replaces it.
const signInPrompt = element("login-state").textContent;
function stopLoginPolling({ clearVisible = false } = {}) {
  state.loginGeneration += 1;
  window.clearTimeout(state.pollTimer);
  state.pollTimer = null;
  if (clearVisible) {
    element("login-panel").hidden = true;
    element("login-state").textContent = signInPrompt;
    element("device-code").textContent = "";
    element("device-link").hidden = true;
    element("device-link").removeAttribute("href");
  }
}

function scheduleLoginPoll(installId, generation, delay = 2_000) {
  window.clearTimeout(state.pollTimer);
  state.pollTimer = null;
  if (
    generation !== state.loginGeneration ||
    state.status?.installId !== installId
  ) return;
  state.pollTimer = window.setTimeout(() => {
    state.pollTimer = null;
    // A hidden tab waits and checks once when it is shown again.
    whenVisible(() => void pollLogin(installId, generation));
  }, delay);
}

function invalidateReview() {
  state.plan = null;
  element("confirm-action").checked = false;
  element("apply-button").disabled = true;
}

function invalidateBoundaryState() {
  state.requestGeneration += 1;
  invalidateReview();
  stopLoginPolling({ clearVisible: true });
  state.status = null;
  showSignedIn(null);
  showClientKey("");
  element("models-result").textContent = "";
  clearConnectFindings();
}

// The final press needs a reviewed plan and, where the action asks for one, its own consent.
function approved() {
  return Boolean(state.plan) && (!ACTIONS[state.plan.action].consent || element("confirm-action").checked);
}

function syncConnectionControls() {
  const trusted = Boolean(state.fingerprint && element("trust-host").checked);
  sshAuthentication.sync({ trusted });
  element("scan-button").disabled = !supportsServerHosting();
  element("connect-button").disabled = !trusted || !supportsServerHosting();
  element("selection-continue").disabled = !element("network").value;
  element("apply-button").disabled = !approved();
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
  if (state.status?.installId !== next.installId) {
    showClientKey("");
    element("models-result").textContent = "";
  }
  state.status = next;
  for (const button of document.querySelectorAll("[data-action]")) {
    const action = button.dataset.action;
    button.hidden = next.credentialActionRunning
      ? action !== "cancel-sign-in"
      : action === "cancel-sign-in" || (action === "remove" ? next.state === "absent" : next.state !== "healthy");
  }
  const identity = sshSession.adoptedIdentity();
  for (const id of ["manage-server", "sign-in-server"]) element(id).textContent = `${identity.username}@${identity.host}`;
  renderReadyRecipe();
  showStatus();
}

// The view that fits this server: go on with the n8n Relmio found, sign in, connect n8n, or see that it runs.
function showStatus() {
  const { state: found, credentialActionRunning, removed } = state.status;
  if (removed) return showState({ tone: "success", icon: "check", title: "Grok is removed", text: "Your n8n is unchanged.",
    action: "Install again", run: () => void start("install"), manage: false });
  if (found === "absent") return showPanel("selection-panel");
  if (credentialActionRunning && state.accountAction === "sign-out") return showState({ icon: "clock", title: "Signing out of Grok",
    text: "This takes up to a minute.", action: "Check again", run: checkAgain, manage: false });
  if (credentialActionRunning) return showPanel("sign-in-panel");
  if (found !== "healthy") return showState({ tone: "warning", icon: "wrench", title: "An earlier setup did not finish",
    text: "Remove it, then install again.", action: "Remove", run: () => void start("remove"), manage: false, other: ANOTHER_SERVER });
  if (state.signedIn === false) return showPanel("sign-in-panel");
  // A key issued just now goes into n8n next.
  if (clientKey.textContent) return showPanel("settings-panel");
  return showState({ tone: "success", icon: "check", title: state.signedIn ? "Relmio is working" : "Relmio is running",
    text: state.signedIn ? "n8n uses your Grok plan." : "If Grok stops answering in n8n, sign in again under Manage." });
}

async function refreshStatus() {
  invalidateReview();
  sshSession.refreshHostReport();
  const boundary = selectedBoundary();
  if (!boundary.networkName) return;
  const requestGeneration = ++state.requestGeneration;
  const next = await api("/api/vps/supergrok/status", boundary);
  if (requestGeneration !== state.requestGeneration || boundaryKey(boundary) !== boundaryKey()) return;
  if (next.state === "healthy" && !next.credentialActionRunning && state.signedIn === null) {
    // The server remembers only the last account action. None at all means nobody has signed in yet.
    const login = await api("/api/vps/supergrok/login-status", { installId: next.installId });
    if (requestGeneration !== state.requestGeneration) return;
    if (login.state === "idle") showSignedIn(false);
  }
  renderStatus(next);
  // A sign-in that waits on the server is picked up again, also after a reload.
  if (next.credentialActionRunning && !state.pollTimer) scheduleLoginPoll(next.installId, ++state.loginGeneration, 0);
  setMessage("Server checked.");
}

async function loadNetworks() {
  invalidateBoundaryState();
  state.networks = null;
  const containerName = element("container").value;
  const requestGeneration = ++state.requestGeneration;
  const result = await api("/api/networks", { containerName });
  if (requestGeneration !== state.requestGeneration || containerName !== element("container").value) return;
  state.networks = result;
  selectOptions(element("network"), result.networks.map((name) => [name, name]));
  if (result.networks.includes(result.recommended)) element("network").value = result.recommended;
  await refreshWithFindings();
}

// What the server check found for the chosen n8n and network: why Relmio picked
// them and the top warning sit in Details. A finding that stops this setup is thrown.
async function refreshWithFindings() {
  const failure = state.networks && showConnectFindings({ discovery: state.discovery, networks: state.networks,
    network: element("network").value, flow: "supergrok", token, announce: setMessage });
  showFoundN8n({ version: state.networks?.probe?.n8n?.version, container: element("container").value, host: sshSession.adoptedIdentity().host });
  await refreshStatus();
  if (failure) throw findingError(failure);
}

async function discover() {
  const previous = element("container").value;
  invalidateBoundaryState();
  state.networks = null;
  const requestGeneration = ++state.requestGeneration;
  const result = await api("/api/discover");
  if (requestGeneration !== state.requestGeneration) return;
  state.discovery = result;
  if (!Array.isArray(result.containers) || result.containers.length === 0) {
    // A finding names a stopped n8n, a custom image or what runs instead, with its next step.
    const finding = topFinding(result.findings, "supergrok");
    if (finding) throw findingError(finding);
    // An older server says what it looked for when it has that sentence.
    throw new Error(typeof result.noneFoundMessage === "string" && result.noneFoundMessage.length <= 240
      ? result.noneFoundMessage : "No running n8n was found on this server.");
  }
  selectOptions(element("container"), result.containers.map((item) => [item.name, `${item.name} · ${item.image}`]));
  if (askWhichN8n(result.containers, previous, chooseN8n)) return;
  // A new check keeps the chosen n8n while it is still running; otherwise Relmio's pick comes first.
  element("container").value = result.containers.some((item) => item.name === previous) ? previous : recommendedContainer(result.containers);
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
  clearReceipt();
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

async function prepareReview(action) {
  invalidateReview();
  const boundary = selectedBoundary();
  const reviewed = await api("/api/vps/supergrok/plan", { ...boundary, action });
  if (reviewed.action !== action || reviewed.containerName !== boundary.containerName || reviewed.networkName !== boundary.networkName ||
    reviewed.operationLockPath !== "/docker/n8n-openai-oauth/.supergrok-operation.lock" ||
    reviewed.temporaryBuildStatePath !== (["install", "sign-in", "sign-out"].includes(action) ? "/docker/n8n-openai-oauth/.supergrok-operation.lock/buildx" : null)) {
    throw new Error("The reviewed SuperGrok build boundary is invalid. Review a fresh plan.");
  }
  if (boundaryKey(boundary) !== boundaryKey()) return;
  state.plan = reviewed;
}

function showReview() {
  const reviewed = state.plan;
  if (!reviewed) return;
  const copy = ACTIONS[reviewed.action];
  const identity = sshSession.adoptedIdentity();
  element("review-title").textContent = copy.title;
  element("review-server").textContent = `${identity.username}@${identity.host}`;
  element("review-effect").textContent = copy.effect;
  [element("review-sign-in").textContent, element("review-sign-in-note").textContent] = copy.signIn;
  element("review-badge").hidden = element("review-notice").hidden = reviewed.action !== "install";
  element("confirm-row").hidden = !copy.consent;
  [element("confirm-text").textContent, element("confirm-hint").textContent] = copy.consent ?? ["", ""];
  element("review-summary").textContent = `${copy.summary} ${reviewed.action === "remove" ? "Its saved OAuth session will be deleted. Other companions and n8n data stay." : "No existing provider credentials will be copied."} Serializes with ${reviewed.operationLockPath}.`;
  if (reviewed.temporaryBuildStatePath) {
    element("review-summary").textContent += ` After you confirm, builds use a temporary root-only folder at ${reviewed.temporaryBuildStatePath}. If cleanup is uncertain, that folder and its lock may remain for you to inspect. Registry credentials are not copied or printed. Cleanup does not change n8n or model caches.`;
  }
  element("review-container").textContent = reviewed.containerName;
  element("review-network").textContent = reviewed.networkName;
  element("apply-button").textContent = copy.button;
  element("apply-button").classList.toggle("rm-button--danger", reviewed.action === "remove");
  element("apply-button").classList.toggle("rm-button--primary", reviewed.action !== "remove");
  showPanel("review-panel");
}

function showSignedIn(signedIn) {
  state.signedIn = signedIn;
  element("sign-in-value").textContent = signedIn === null ? "Not checked" : signedIn ? "Signed in" : "Not signed in";
}

// The sign-in's own words: the code to enter, or why there is none.
function showLogin(result) {
  element("login-state").textContent = result.state === "pending"
    ? result.userCode ? "Open Grok and enter this code. Then come back." : "Getting your code."
    : result.state === "expired"
      ? "That code has expired. Sign in again to get a new one."
      : result.state === "cancelled"
        ? "The sign-in was cancelled. Start again when you are ready."
        : "The Grok sign-in did not work. Try again.";
  element("login-panel").hidden = !result.userCode;
  element("device-code").textContent = result.userCode || "";
  element("device-link").hidden = !result.verificationUrl;
  if (result.verificationUrl) element("device-link").href = result.verificationUrl;
}

async function pollLogin(installId, generation) {
  if (generation !== state.loginGeneration) return;
  // A running step goes first.
  if (state.busy) return scheduleLoginPoll(installId, generation, 500);
  let result;
  try { result = await api("/api/vps/supergrok/login-status", { installId }); }
  catch (error) {
    if (state.busy) return scheduleLoginPoll(installId, generation, 500);
    if (generation !== state.loginGeneration && generation !== state.lostLogin) return;
    // The code may still work, so checking goes on. The same reason again does not take the focus.
    if (element("error-text").textContent !== error.message) showError(error);
    state.checkFailure = error.message;
    return scheduleLoginPoll(installId, generation);
  }
  if (generation !== state.loginGeneration || state.status?.installId !== installId) return;
  if (state.busy) return scheduleLoginPoll(installId, generation, 500);
  if (state.checkFailure && element("error-text").textContent === state.checkFailure) clearError();
  state.checkFailure = null;
  const complete = result.state === "complete";
  if (complete) stopLoginPolling({ clearVisible: true });
  else showLogin(result);
  if (result.state === "pending") return scheduleLoginPoll(installId, generation);
  showSignedIn(complete && state.accountAction !== "sign-out");
  await perform("Checking your sign-in", () => look(refreshStatus), { icon: "user" });
}

for (const id of ["host", "port"]) element(id).addEventListener("input", () => {
  clearFieldError(element(id), "error-text");
  clearError();
  resetHost();
  clearReceipt();
});
for (const id of ["username", "password"]) element(id).addEventListener("input", () => {
  clearFieldError(element(id), "error-text");
  clearError();
});
element("ssh-form").addEventListener("invalid", (event) => {
  const label = { host: "Hostname", port: "Port", username: "Username", password: "Password" }[event.target.id];
  if (!label) return;
  event.preventDefault();
  showError(new Error(`${label} is invalid.`));
}, true);

element("scan-button").addEventListener("click", () => {
  if (!supportsServerHosting()) return;
  clearError();
  for (const id of ["host", "port"]) {
    if (!element(id).checkValidity()) {
      showError(new Error(id === "host" ? "Hostname is invalid." : "Port is invalid."));
      return;
    }
  }
  void perform("Checking your server", async () => {
    resetHost();
    const result = await api("/api/ssh/fingerprint", { host: element("host").value, port: element("port").value });
    for (const id of ["host", "port"]) clearFieldError(element(id), "error-text");
    state.fingerprint = result.fingerprint;
    element("fingerprint").textContent = state.fingerprint;
    element("fingerprint-box").hidden = false;
    arrive(element("fingerprint-title"));
  }, { icon: "server" });
});

element("trust-host").addEventListener("change", () => {
  if (!element("trust-host").checked) element("password").value = "";
  syncConnectionControls();
});

element("ssh-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!supportsServerHosting() || !state.fingerprint || !element("trust-host").checked) return;
  void perform("Connecting to your server", async () => {
    await api("/api/ssh/connect", sshAuthentication.request(state.fingerprint));
    // The confirmed identity has been used. Another attempt starts with a fresh check.
    resetHost();
    for (const id of ["username", "password"]) clearFieldError(element(id), "error-text");
    await look(discover);
  }, { icon: "server" });
});

element("container").addEventListener("change", () => chooseN8n(element("container").value));
element("network").addEventListener("change", () => {
  clearReceipt();
  invalidateBoundaryState();
  void perform("Checking your n8n", () => look(refreshWithFindings), { icon: "workflow" });
});
for (const button of document.querySelectorAll("[data-check]")) button.addEventListener("click", () => void checkAgain());
element("selection-continue").addEventListener("click", () => {
  if (state.status?.state === "absent") void start("install");
  else if (state.status) showStatus();
  else void checkAgain();
});

// The reviewed plan comes first either way. Signing in and cancelling it start with this one press.
function start(action) {
  const { working, title } = ACTIONS[action];
  return perform(title ? "Checking your server" : working, async () => {
    await prepareReview(action);
    if (title) showReview();
    else if (state.plan) await applyReviewed();
  }, { icon: title ? "server" : "orbit", change: !title });
}
for (const button of document.querySelectorAll("[data-action]")) {
  button.addEventListener("click", () => void start(button.dataset.action));
}

element("confirm-action").addEventListener("change", syncConnectionControls);
element("cancel-review").addEventListener("click", () => {
  // Without a plan the action was sent already, so only a new look can say what is there.
  if (!state.plan) return void checkAgain();
  invalidateReview();
  if (state.status.state === "healthy") showPanel("manage-panel");
  else showStatus();
  setMessage("Nothing was changed.");
});

element("apply-button").addEventListener("click", () => {
  if (!approved()) return;
  void perform(ACTIONS[state.plan.action].working, applyReviewed, { icon: "download", note: "This can take a few minutes. Keep this page open.", change: true });
});
async function applyReviewed() {
  const reviewed = state.plan;
  invalidateReview();
  if (["sign-in", "sign-out"].includes(reviewed.action)) state.accountAction = reviewed.action;
  // The reviewed destination, kept with any bearer this action issues.
  const identity = sshSession.adoptedIdentity();
  const result = await send(() => api("/api/vps/supergrok/apply", { ...reviewed, confirmed: true }),
    // After a failed change, unless this server can no longer be confirmed.
    async () => { if (sshSession.adoptedIdentity()) await look(refreshStatus); });
  if (result.clientKey) {
    showReceipt(result.clientKey, `For ${identity.username}@${identity.host}:${identity.port}, network ${reviewed.networkName}.`, result.operationLockRetained === true);
    // The live field waits for a status that confirms this installation and server.
    showClientKey("");
    // A fresh install starts signed out.
    showSignedIn(false);
  }
  if (result.removed) clearReceipt();
  if (result.sshIdentityUnverified) {
    setMessage(result.clientKey
      ? "It is done. Save the one-time Relmio key, then connect again to check the server."
      : "It is done. Connect again to check the server.");
    return;
  }
  // The answer to a removal is the new status. After anything else the server says what is there.
  if (result.removed) renderStatus({ state: "absent", removed: true });
  else await look(() => refreshStatus().catch((error) => { throw done(error); }));
  // The live field gets the bearer only once a status confirms the same installation on the same verified server.
  if (result.clientKey && typeof result.installId === "string" && state.status?.installId === result.installId &&
    sameSshIdentity(identity, sshSession.adoptedIdentity())) {
    showClientKey(result.clientKey);
    renderReadyRecipe();
    if (reviewed.action === "install" && state.status.state === "healthy" && !result.operationLockRetained) {
      showInstallSuccess(element("install-success"));
    }
  }
  if (result.state === "pending") {
    stopLoginPolling();
    showLogin({ state: "pending" });
    const generation = ++state.loginGeneration;
    scheduleLoginPoll(result.installId, generation, 1_500);
  }
  if (result.state === "cancelled" || result.removed) stopLoginPolling({ clearVisible: true });
  // A new key carries the note about a kept lock. Any other change says it here.
  if (result.operationLockRetained === true && !result.clientKey) throw done(new Error(element("key-receipt-lock").textContent));
  setMessage(result.operationLockRetained === true
    ? "Grok was installed. Save the one-time Relmio key now and read the note under it."
    : "It is done. Your n8n is unchanged.");
}

element("manage-back").addEventListener("click", () => showStatus());
element("models-button").addEventListener("click", () => {
  void perform("Checking models", async () => {
    const saved = element("saved-client-key");
    const key = saved.value || clientKey.textContent;
    saved.value = "";
    const result = await api("/api/vps/supergrok/models", { installId: state.status?.installId, clientKey: key });
    if (result.status === 200) showSignedIn(true);
    else if (result.code === "login_required") showSignedIn(false);
    element("models-result").textContent = result.status === 200
      ? `Available models: ${result.models.join(", ")}`
      : result.code === "login_required"
        ? "Grok is not signed in. Sign in again under Manage."
        : "The model check did not work. Check your Grok account, then try again.";
    setMessage("Model check finished.");
  }, { icon: "list-checks" });
});

element("disconnect-button").addEventListener("click", () => {
  void perform("Disconnecting", async () => {
    await api("/api/disconnect");
    resetHost();
    clearReceipt();
    showPanel("ssh-panel");
    setMessage("Disconnected. What is installed stays on that server.");
  }, { icon: "server" });
});

window.addEventListener("pagehide", () => {
  stopLoginPolling();
  clearReceipt();
  showClientKey("");
});

renderReadyRecipe();
initWizardTopbar({ session: token, isBusy: () => state.busy, loadProjectMeta: readProjectMeta });
bindHostingReadiness({ flow: "supergrok", token, announce: setMessage, onChange: syncConnectionControls });
bindFingerprintHelper({ valueId: "fingerprint", announce: setMessage });
bindSshStages({ formId: "ssh-form", scanId: "scan-button", trustId: "trust-host", connectId: "connect-button" });

const sshAuthentication = bindSshAuthentication({ token, trustId: "trust-host", onChange: invalidateBoundaryState, onError: showError, shouldApplyConnectionStatus: () => sshIdentityDecision === 0 });

if (!token) {
  showError(lostSession());
} else {
  void perform("Checking the connection", async () => {
    try {
      await sshSession.adoptCurrent();
    } catch (error) {
      if (error.message !== "Connect to the VPS first.") throw error;
      showPanel("ssh-panel");
      setMessage("Connect your server to begin. You sign in to Grok later.");
      return;
    }
    await look(discover);
  }, { icon: "server" });
}
