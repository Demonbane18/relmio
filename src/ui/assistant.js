import { lostSession, readWizardSession, relmioEnded, showInstallSuccess, wizardApiError } from "./session.js";
import { arrive, askWhichN8n, createRoute, setMessage, showFoundN8n, showPanel } from "./route.js";
import { bindFingerprintHelper, bindHostingReadiness, bindSshAuthentication, bindSshStages, clearConnectFindings, clearFieldError, createCredentialSshGuard, findingError, recommendedContainer, showConnectFindings, supportsServerHosting, topFinding } from "./ssh-form.js";
import { initWizardTopbar } from "./topbar.js";

const token = readWizardSession();
const element = (id) => document.getElementById(id);
const state = { busy: false, fingerprint: null, discovery: null, networks: null, plan: null };
const { clearError, perform, showError, showProblem } = createRoute({ state, token, onSettled: () => syncConnectionControls() });
let sshIdentityDecision = 0;
const sshAuthentication = bindSshAuthentication({ token, trustId: "fingerprint-confirm", onChange: invalidateReview, onError: showError, shouldApplyConnectionStatus: () => sshIdentityDecision === 0 });
const hostReport = () => ({ flow: "assistant", container: element("container-select").value, network: element("network-select").value });
const sshSession = createCredentialSshGuard({ token, hostReport, onIdentityDecision() { sshIdentityDecision++; }, onMismatch() {
  resetHost();
  element("container-select").replaceChildren();
  element("network-select").replaceChildren();
  showPanel("ssh-panel");
} });

function validatePlanId(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 512 || /[\0\r\n]/u.test(value)) {
    throw new Error("The wizard returned an unexpected plan reference.");
  }
  return value;
}

function invalidateReview() {
  state.plan = null;
  element("install-confirm").checked = false;
  element("install-button").disabled = true;
}

function resetHost() {
  clearConnectFindings();
  invalidateReview();
  state.networks = null;
  state.fingerprint = null;
  element("fingerprint-confirm").checked = false;
  element("fingerprint-box").hidden = true;
  element("fingerprint-value").textContent = "";
  element("password").value = "";
  syncConnectionControls();
}

function syncConnectionControls() {
  const trusted = Boolean(state.fingerprint && element("fingerprint-confirm").checked);
  sshAuthentication.sync({ trusted });
  element("fingerprint-button").disabled = !supportsServerHosting();
  element("connect-button").disabled = !trusted || !supportsServerHosting();
  element("selection-continue").disabled = state.networks?.instanceAi?.status !== "enabled";
  element("install-button").disabled = !state.plan || !element("install-confirm").checked;
}

function selectOptions(node, values) {
  node.replaceChildren(...values.map(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    return option;
  }));
}

async function api(path, { method = "GET", body } = {}) {
  if (!token) throw lostSession();
  await sshSession.before(path);
  const response = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", "X-Setup-Token": token },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => { throw relmioEnded(); });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The wizard returned an unreadable response. Start again.");
  }
  if (!response.ok) throw wizardApiError(result, response.status, "The request failed.");
  await sshSession.after(path, result);
  return result;
}

async function loadNetworks() {
  invalidateReview();
  clearConnectFindings();
  state.networks = null;
  element("rotate-key").checked = false;
  const result = await api("/api/networks", { method: "POST", body: { containerName: element("container-select").value } });
  state.networks = result;
  selectOptions(element("network-select"), result.networks.map((name) => [name, name]));
  if (result.networks.includes(result.recommended)) element("network-select").value = result.recommended;
  showFindings();
}

// What the server check found for the chosen n8n and network: why Relmio picked
// them and the top warning sit in Details. What stops this setup is thrown.
function showFindings() {
  sshSession.refreshHostReport();
  const failure = showConnectFindings({ discovery: state.discovery, networks: state.networks,
    network: element("network-select").value, flow: "assistant", token, announce: setMessage });
  showFoundN8n({ version: state.networks.probe?.n8n?.version, container: element("container-select").value, host: sshSession.adoptedIdentity().host });
  if (failure) throw findingError(failure);
  // These tools are for n8n's own Assistant, so without it there is nothing to add them to.
  const { status } = state.networks.instanceAi ?? {};
  if (status !== "enabled") throw findingError({ code: `n8n_assistant_module_${status === "disabled" ? "disabled" : "unverified"}` });
  showPanel("selection-panel");
}

async function discover() {
  const previous = element("container-select").value;
  invalidateReview();
  clearConnectFindings();
  state.networks = null;
  const discovery = await api("/api/discover", { method: "POST", body: {} });
  if (!Array.isArray(discovery.containers) || discovery.containers.length === 0) {
    // A finding names a stopped n8n, a custom image or what runs instead, with its next step.
    const finding = topFinding(discovery.findings, "assistant");
    if (finding) throw findingError(finding);
    // An older server says what it looked for when it has that sentence.
    throw new Error(typeof discovery.noneFoundMessage === "string" && discovery.noneFoundMessage.length <= 240
      ? discovery.noneFoundMessage : "No running n8n was found on this server.");
  }
  state.discovery = discovery;
  selectOptions(element("container-select"), discovery.containers.map(({ name, image }) => [name, `${name} · ${image}`]));
  if (askWhichN8n(discovery.containers, previous, chooseN8n)) return;
  element("container-select").value = discovery.containers.some(({ name }) => name === previous) ? previous : recommendedContainer(discovery.containers);
  await loadNetworks();
}

// A look that stops this setup is the answer on screen. A changed server goes back to the form,
// so there it is the page error.
async function look(work) {
  try { await work(); }
  catch (error) {
    if (!sshSession.adoptedIdentity()) throw error;
    element("module-help").hidden = !error.code?.startsWith("n8n_assistant_module");
    showProblem(error, checkAgain, Boolean(state.networks));
  }
}
const checkAgain = () => perform("Looking for n8n", () => look(discover), { icon: "workflow" });
function chooseN8n(name) {
  element("container-select").value = name;
  void perform("Checking your n8n", () => look(loadNetworks), { icon: "workflow" });
}

async function review() {
  invalidateReview();
  const choice = { containerName: element("container-select").value, networkName: element("network-select").value,
    includeSearxng: element("include-searxng").checked, rotateKey: element("rotate-key").checked };
  const plan = await api("/api/assistant/plan", { method: "POST", body: choice });
  const planId = validatePlanId(plan.planId);
  const identity = sshSession.adoptedIdentity();
  const updating = Boolean(plan.existingInstallId);
  element("include-searxng").checked = plan.includeSearxng;
  element("review-title").textContent = updating ? "Ready to update" : "Ready to install";
  element("review-server").textContent = `${identity.username}@${identity.host}`;
  element("review-effect").textContent = updating ? "Relmio updates the sandbox next to n8n." : "Relmio adds the sandbox next to n8n.";
  element("review-key").textContent = plan.key;
  element("review-search-row").hidden = !plan.includeSearxng;
  element("review-search").textContent = plan.search;
  element("review-current").textContent = plan.current;
  element("review-action").textContent = plan.action;
  element("review-network").textContent = `${choice.networkName} (${plan.networkId.slice(0, 12)})`;
  // Plain sentences from the server, such as an n8n that already runs its own sandbox.
  const warnings = (Array.isArray(plan.warnings) ? plan.warnings : [])
    .filter((text) => typeof text === "string" && text && text.length <= 240);
  element("plan-warnings-list").replaceChildren(...warnings.map((text) => Object.assign(document.createElement("li"), { textContent: text })));
  element("plan-warnings").hidden = warnings.length === 0;
  element("install-button").textContent = updating ? "Update" : "Install";
  state.plan = { ...choice, includeSearxng: plan.includeSearxng, planId };
  showPanel("review-panel");
}

async function install() {
  const reviewed = state.plan;
  let result;
  try {
    result = await api("/api/assistant/install", { method: "POST", body: { ...reviewed, confirmed: true } });
  } catch (error) {
    // The server ends the connection after every attempt, so another one starts with a fresh check.
    resetHost();
    showPanel("ssh-panel");
    if (error.status !== 401) error.message += " Connect again before you try once more.";
    throw error;
  }
  resetHost();
  const key = result.n8nSettings.N8N_SANDBOX_SERVICE_API_KEY;
  element("sandbox-url").textContent = result.sandboxUrl;
  element("sandbox-api-key").textContent = key ?? "";
  element("sandbox-key-step").hidden = key === undefined;
  element("ready-key-note").textContent = result.deploymentMode === "updated" ? "Shown only once. The old key no longer works." : "Shown only once. Save it in n8n now.";
  element("sandbox-key-value").textContent = key === undefined ? "Keep the one saved in n8n" : "Paste the sandbox key";
  const search = result.includeSearxng === true && typeof result.searxngUrl === "string";
  element("searxng-row").hidden = !search;
  element("searxng-url").textContent = search ? result.searxngUrl : "";
  element("searxng-note").textContent = search
    ? "SearXNG keeps its server secret private. There is no SearXNG key for you to enter."
    : "Web search is off, so no SearXNG service or settings file was installed. Its retained secret stays private.";
  showPanel("settings-panel");
  showInstallSuccess(element("install-success"));
  setMessage("The Assistant tools are ready. Your n8n is unchanged.");
  if (result.operationLockRetained || result.backupRetained) {
    throw new Error("Setup finished. Save any new key now. An administrator must check the Assistant lock and .previous backup before the next update.");
  }
}

for (const id of ["host", "port"]) element(id).addEventListener("input", () => {
  clearFieldError(element(id), "error-text");
  clearError();
  resetHost();
});
for (const id of ["username", "password"]) element(id).addEventListener("input", () => {
  clearFieldError(element(id), "error-text");
  clearError();
});
element("vps-form").addEventListener("invalid", (event) => {
  const label = { host: "Hostname", port: "Port", username: "Username", password: "Password" }[event.target.id];
  if (!label) return;
  event.preventDefault();
  showError(new Error(`${label} is invalid.`));
}, true);

element("fingerprint-button").addEventListener("click", () => {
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
    const result = await api("/api/ssh/fingerprint", { method: "POST", body: { host: element("host").value, port: element("port").value } });
    for (const id of ["host", "port"]) clearFieldError(element(id), "error-text");
    state.fingerprint = result.fingerprint;
    element("fingerprint-value").textContent = result.fingerprint;
    element("fingerprint-box").hidden = false;
    arrive(element("fingerprint-title"));
  }, { icon: "server" });
});
element("fingerprint-confirm").addEventListener("change", () => {
  if (!element("fingerprint-confirm").checked) element("password").value = "";
  syncConnectionControls();
});
element("vps-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!supportsServerHosting() || !state.fingerprint || !element("fingerprint-confirm").checked) return;
  void perform("Connecting to your server", async () => {
    await api("/api/ssh/connect", { method: "POST", body: sshAuthentication.request(state.fingerprint) });
    // The confirmed identity has been used. Another attempt starts with a fresh check.
    resetHost();
    for (const id of ["username", "password"]) clearFieldError(element(id), "error-text");
    await look(discover);
  }, { icon: "server" });
});

element("container-select").addEventListener("change", () => chooseN8n(element("container-select").value));
element("network-select").addEventListener("change", () => {
  invalidateReview();
  element("rotate-key").checked = false;
  void perform("Checking your n8n", () => look(async () => showFindings()), { icon: "workflow" });
});
for (const button of document.querySelectorAll("[data-check]")) button.addEventListener("click", () => void checkAgain());
for (const id of ["include-searxng", "rotate-key"]) element(id).addEventListener("change", invalidateReview);
element("selection-continue").addEventListener("click", () => void perform("Checking your server", review, { icon: "server" }));

element("install-confirm").addEventListener("change", syncConnectionControls);
element("cancel-review").addEventListener("click", () => {
  invalidateReview();
  showPanel("selection-panel");
  setMessage("Nothing was changed.");
});
element("install-button").addEventListener("click", () => {
  if (!state.plan || !element("install-confirm").checked) return;
  void perform("Setting up the Assistant tools", install, { icon: "download", note: "This can take several minutes. Keep this page open.", change: true });
});

element("disconnect-button").addEventListener("click", () => {
  void perform("Disconnecting", async () => {
    await api("/api/disconnect", { method: "POST", body: {} });
    resetHost();
    showPanel("ssh-panel");
    setMessage("Disconnected. What is installed stays on that server.");
  }, { icon: "server" });
});
window.addEventListener("pagehide", () => { element("sandbox-api-key").textContent = ""; });

initWizardTopbar({ session: token, isBusy: () => state.busy, loadProjectMeta: () => api("/api/local/project-meta") });
bindHostingReadiness({ flow: "assistant", token, announce: setMessage, onChange: syncConnectionControls });
bindFingerprintHelper({ announce: setMessage });
bindSshStages({ formId: "vps-form", scanId: "fingerprint-button", trustId: "fingerprint-confirm", connectId: "connect-button" });

if (!token) {
  showError(lostSession());
} else {
  void perform("Checking the connection", async () => {
    try {
      await sshSession.adoptCurrent();
    } catch (error) {
      if (error.message !== "Connect to the VPS first.") throw error;
      showPanel("ssh-panel");
      setMessage("Connect your server to begin.");
      return;
    }
    await look(discover);
  }, { icon: "server" });
}
