import { lostSession, readWizardSession, relmioEnded, showInstallSuccess, whenVisible, wizardApiError } from "./session.js";
import { ANOTHER_SERVER, arrive, askWhichN8n, createRoute, setMessage, showFoundN8n, showPanel } from "./route.js";
import { initWizardTopbar } from "./topbar.js";
import { bindFingerprintHelper, bindHostingReadiness, bindSshAuthentication, bindSshStages, clearConnectFindings, clearFieldError, clearHostReport, findingError, readSshIdentity, recommendedContainer, sameSshIdentity, setFieldError, showConnectFindings, showHostReport, supportsServerHosting, topFinding, validateSshIdentity } from "./ssh-form.js";
import { getHostingProvider } from "../domain/hosting-providers.js";
import { renderConnectRecipe } from "./n8n-recipe.js";
import { copyModelRuntimeNotice, isModelRuntimeForAction, modelRuntimeNotice } from "../local-model/runtime.js";

const token = readWizardSession();
const el = (id) => document.getElementById(id);
const GIB = 1024 ** 3;
// The approved models, small to large: the download in GB, the memory each may use in GiB, and the
// server memory from which docs/local-models.md suggests it. A plan measures the server again.
const MODELS = new Map([
  ["qwen3:0.6b", { label: "Qwen3 0.6B", download: 0.523, memory: 2, from: 3.75 }],
  ["qwen3:1.7b", { label: "Qwen3 1.7B", download: 1.359, memory: 3.5, from: 5.25 }],
  ["qwen3.5:2b", { label: "Qwen3.5 2B", download: 2.683, memory: 5, from: 7 }],
  ["qwen3.5:4b", { label: "Qwen3.5 4B", download: 3.324, memory: 7, from: 14 }],
  ["qwen3.5:9b", { label: "Qwen3.5 9B", download: 6.551, memory: 11, from: 28 }],
]);
const STATES = new Set(["absent", "unavailable", "partial", "runtime-ready", "downloading", "model-ready", "model-error"]);
const ENDPOINT = "http://n8n-local-model:11434/v1";
const state = { busy: false, fingerprint: null, connectedIdentity: null, generation: 0, plan: null, status: null, timer: null, manual: false, discovery: null, networks: null, memory: null };
let pendingInstallSuccess = null;
const { clearError, perform, send, showError, showProblem, showState } = createRoute({ state, token, onSettled() { syncTrust(); syncConfirm(); },
  stillChanging: () => state.status?.state === "downloading" });
function renderReadyRecipe() {
  renderConnectRecipe(el("n8n-settings"), {
    version: state.networks?.probe?.n8n?.version, companion: "local-model",
    model: el("selected-model"), more: el("recipe-more"), announce: setMessage });
}
const sshAuthentication = bindSshAuthentication({ token, trustId: "trust", onChange: invalidate, onError: showError, allowSudo: true });
function requireSupportedHosting() {
  if (!supportsServerHosting()) throw new Error("This product cannot use managed VPS SSH. Review its hosting options instead.");
}
function updateHosting() {
  let provider = null;
  try { provider = getHostingProvider(el("hosting-provider").value); } catch { /* Not a server product. */ }
  el("hosting-hint").textContent = provider?.sshHint ?? "This setup needs a Linux server you can sign in to over SSH.";
}

function invalidate() {
  state.generation++;
  state.plan = null;
  el("cache-confirm").checked = false;
  el("apply").disabled = true;
  clearTimeout(state.timer);
  state.timer = null;
}
function clearFingerprintReview() {
  clearConnectFindings();
  state.fingerprint = null;
  el("fingerprint").textContent = "";
  el("fingerprint-box").hidden = true;
  el("trust").checked = false;
  el("password").value = "";
}
function connectedIdentityMatches() {
  return state.connectedIdentity !== null &&
    el("host").value === state.connectedIdentity.host &&
    Number(el("port").value) === state.connectedIdentity.port &&
    el("username").value === state.connectedIdentity.username &&
    el("ssh-authentication").value === state.connectedIdentity.authentication &&
    el("ssh-privilege").value === state.connectedIdentity.privilege &&
    state.fingerprint === state.connectedIdentity.fingerprint &&
    el("trust").checked;
}
// The server can no longer be confirmed, so nothing read from it counts. Its form stays locked
// until the person disconnects.
function leaveServer() {
  invalidate();
  clearFingerprintReview();
  state.status = null;
  showPanel("ssh-panel");
}
function requireConnectedIdentity() {
  requireSupportedHosting();
  if (connectedIdentityMatches()) return state.connectedIdentity;
  leaveServer();
  throw new Error("The trusted VPS identity changed. Disconnect and reconnect before reviewing model actions.");
}
function adoptConnectedIdentity(identity) {
  validateSshIdentity(identity);
  state.connectedIdentity = { ...identity };
  el("host").value = identity.host;
  el("port").value = String(identity.port);
  el("username").value = identity.username;
  el("ssh-authentication").value = identity.authentication;
  el("ssh-privilege").value = identity.privilege;
  el("ssh-session").textContent = `Verified ${identity.username}@${identity.host}:${identity.port}, ${identity.authentication}, ${identity.privilege}, UID ${identity.loginUid} → ${identity.effectiveUid}; ${identity.scope}.`;
  el("manage-server").textContent = `${identity.username}@${identity.host}`;
  el("ssh-disconnect").hidden = false;
  state.fingerprint = identity.fingerprint;
  el("fingerprint").textContent = identity.fingerprint;
  el("fingerprint-box").hidden = false;
  el("trust").checked = true;
  syncTrust();
  void showHostReport(token, hostReport());
}

async function verifyConnectedIdentity() {
  const identity = requireConnectedIdentity();
  let authenticated;
  try { authenticated = await readSshIdentity(token, { allowModelOnly: true }); }
  catch (failure) {
    leaveServer();
    throw failure;
  }
  if (!sameSshIdentity(authenticated, identity)) {
    leaveServer();
    throw new Error("The authenticated VPS changed. Disconnect and reconnect before reviewing model actions.");
  }
  return identity;
}

function syncTrust() {
  const connected = state.connectedIdentity !== null;
  const eligible = supportsServerHosting();
  const trusted = Boolean(state.fingerprint && el("trust").checked);
  for (const id of ["host", "port", "trust"]) el(id).disabled = connected || !eligible;
  el("hosting-provider").disabled = connected;
  el("scan").disabled = connected || state.busy || !eligible;
  sshAuthentication.sync({ trusted: trusted && eligible, locked: connected || !eligible });
  el("connect").disabled = connected || !trusted || state.busy || !eligible;
}
// The final press needs a reviewed plan for this server. Deleting the model asks for its own consent.
function syncConfirm() {
  el("apply").disabled = !supportsServerHosting() || !connectedIdentityMatches() || !state.plan ||
    (state.plan.action === "remove" && !el("cache-confirm").checked) || state.busy;
}
function boundary() {
  return state.manual
    ? { containerName: el("manual-container").value, networkName: el("manual-network").value }
    : { containerName: el("container").value, networkName: el("network").value };
}
function hostReport() {
  const selected = boundary();
  return { flow: "local-model", container: selected.containerName, network: selected.networkName };
}
function current(key, generation) {
  const selected = boundary();
  return generation === state.generation && key === `${selected.containerName}\0${selected.networkName}`;
}
async function api(path, body) {
  if (!token) throw lostSession();
  const response = await fetch(path, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Setup-Token": token },
    body: JSON.stringify(body), credentials: "omit", redirect: "error",
  }).catch(() => { throw relmioEnded(); });
  const data = await response.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Unreadable wizard response. Reconnect and inspect again.");
  if (!response.ok) throw wizardApiError(data, response.status, "The operation failed.");
  return data;
}
function setOptions(select, values) {
  select.replaceChildren(...values.map(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    return option;
  }));
}

// The server's memory in GiB as Docker reported it at sign-in, or null.
async function readServerMemory() {
  try {
    const response = await fetch("/api/ssh/host-report", { headers: { "X-Setup-Token": token }, credentials: "omit", mode: "same-origin", redirect: "error", cache: "no-store" });
    const bytes = (await response.json())?.host?.memoryBytes;
    return response.ok && Number.isSafeInteger(bytes) && bytes > 0 ? bytes / GIB : null;
  } catch { return null; }
}
// Whether a model fits, by the plan's own rule: its memory next to what the system and n8n keep.
function fitsServer({ memory }) {
  return memory + Math.max(1.5, state.memory * 0.2) + 0.25 <= state.memory;
}
// Relmio picks the model that suits this server. The person can change it.
function suggestModel() {
  const known = state.memory !== null;
  setOptions(el("model"), [...MODELS].map(([id, model]) =>
    [id, `${model.label}, ${model.download.toFixed(1)} GB download${known && !fitsServer(model) ? ", needs more memory" : ""}`]));
  el("model").value = [...MODELS.keys()].findLast((id) => known && MODELS.get(id).from <= state.memory) ?? "qwen3:0.6b";
  showModel();
}
function showModel() {
  const model = MODELS.get(el("model").value);
  const fit = state.memory === null ? "The smallest downloads fastest."
    : fitsServer(model) ? `Fits this server's ${memorySize(state.memory * GIB)}.` : "Needs more memory than this server has.";
  el("model-name").textContent = model.label;
  el("model-fit").textContent = `${fit} ${model.download.toFixed(1)} GB download.`;
}

function validStatus(status) {
  if (!STATES.has(status?.state)) throw new Error("The model status is invalid. Reconnect and inspect again.");
  copyModelRuntimeNotice(status);
  if (!["absent", "unavailable"].includes(status.state)) {
    if (!MODELS.has(status.modelId) || (status.endpoint != null && status.endpoint !== ENDPOINT)) {
      throw new Error("The selected model identity changed. Reconnect and inspect again.");
    }
  }
  return status;
}
// Downloads and disk count in GB. Memory counts the way hosts sell it.
function formatBytes(bytes) {
  return Number.isSafeInteger(bytes) && bytes >= 0 ? `${(bytes / 1_000_000_000).toFixed(2)} GB` : "not yet known";
}
function memorySize(bytes) { return `${Number((bytes / GIB).toFixed(1))} GB`; }

const canRetry = ({ state: found, downloadUnavailable }) => !downloadUnavailable && ["runtime-ready", "model-error", "partial"].includes(found);
function renderStatus(status) {
  state.status = validStatus(status);
  if (status.state === "downloading") schedulePoll();
  else {
    clearTimeout(state.timer);
    state.timer = null;
  }
  el("review-retry").hidden = !canRetry(status);
  // The steps need a model that answered its check.
  el("manage-steps").hidden = status.state !== "model-ready";
  el("manage-model").textContent = MODELS.get(status.modelId)?.label ?? "";
  el("runtime-warning").textContent = status.runtimeWarning ?? "";
  if (status.state === "model-ready") {
    el("selected-model").textContent = status.modelId;
    renderReadyRecipe();
    if (pendingInstallSuccess && pendingInstallSuccess.installId === status.installId &&
      sameSshIdentity(pendingInstallSuccess.identity, state.connectedIdentity)) {
      pendingInstallSuccess = null;
      showPanel("settings-panel");
      showInstallSuccess(el("install-success"));
      return;
    }
  }
  showStatus();
}

// The view that fits this server: go on with the n8n Relmio found, wait for the download, or see how the model is.
function showStatus() {
  const { state: found, modelId, runtimeWarning, downloadUnavailable, removed } = state.status;
  const name = MODELS.get(modelId)?.label ?? "an earlier model";
  const remove = { action: "Remove", run: () => void start("remove") };
  // Installing again starts where another model can be chosen. That needs a running n8n.
  if (removed) return showState({ tone: "success", icon: "check", title: "The model is removed", text: "Your n8n is unchanged.", manage: false,
    ...(state.manual ? { action: "Check again", run: checkAgain } : { action: "Install again", run() { state.status = { state: "absent" }; showStatus(); } }) });
  if (found === "absent" && state.manual) return showPanel("manual-recovery");
  if (found === "absent" && state.memory !== null && !fitsServer(MODELS.get("qwen3:0.6b"))) return showState({ tone: "warning", icon: "cpu",
    title: "This server is too small", text: `A local model needs about 4 GB of memory. This server has ${memorySize(state.memory * GIB)}.`, manage: false, other: ANOTHER_SERVER });
  if (found === "absent") return showPanel("selection-panel");
  if (state.manual) return showState({ tone: "warning", icon: "cpu", title: `Found ${name}`, text: "n8n is not running here, so you can only remove it.", manage: false, ...remove });
  if (found === "unavailable") return showState({ tone: "danger", icon: "alert", title: "Relmio can't check the model",
    text: "Docker or the model's files could not be checked safely.", action: "Check again", run: checkAgain, manage: false, other: ANOTHER_SERVER });
  if (found === "downloading") return showPanel("download-panel");
  if (runtimeWarning) return showState({ tone: "warning", icon: "alert", title: "This model needs an update",
    text: downloadUnavailable ? "Its download is gone. Remove it, then set it up again." : "Its software has a known security issue. Remove it, then set it up again.", ...remove });
  if (found !== "model-ready") return showState({ tone: "warning", icon: "wrench", title: "The setup did not finish",
    text: "What was downloaded is kept.", action: "Try again", run: () => void start("retry") });
  return showState({ tone: "success", icon: "check", title: "Relmio is working", text: `${name} answers on your own server.` });
}
async function refreshStatus() {
  await verifyConnectedIdentity();
  invalidate();
  const selected = boundary();
  void showHostReport(token, hostReport());
  if (!selected.networkName) return;
  const generation = state.generation;
  const key = `${selected.containerName}\0${selected.networkName}`;
  const result = await api("/api/vps/local-model/status", selected);
  if (!current(key, generation)) return;
  renderStatus(result);
}
async function loadNetworks() {
  await verifyConnectedIdentity();
  invalidate();
  state.manual = false;
  clearConnectFindings();
  state.networks = null;
  state.status = null;
  const containerName = el("container").value;
  const generation = state.generation;
  const result = await api("/api/networks", { containerName });
  if (generation !== state.generation || containerName !== el("container").value || !Array.isArray(result.networks)) return;
  state.networks = result;
  setOptions(el("network"), result.networks.map((name) => [name, name]));
  if (result.networks.includes(result.recommended)) el("network").value = result.recommended;
  await refreshWithFindings();
}
// What the server check found for the chosen n8n and network: why Relmio picked
// them and the top warning sit in Details. A finding that stops this setup is thrown.
async function refreshWithFindings() {
  const failure = state.networks && showConnectFindings({ discovery: state.discovery, networks: state.networks,
    network: el("network").value, flow: "local-model", token, announce: setMessage });
  showFoundN8n({ version: state.networks?.probe?.n8n?.version, container: el("container").value, host: state.connectedIdentity.host });
  await refreshStatus();
  if (failure) throw findingError(failure);
}
async function discover() {
  await verifyConnectedIdentity();
  invalidate();
  state.manual = false;
  clearConnectFindings();
  state.networks = null;
  state.status = null;
  const generation = state.generation;
  state.memory = await readServerMemory();
  suggestModel();
  const result = await api("/api/discover", {});
  if (generation !== state.generation) return;
  if (!Array.isArray(result.containers)) throw new Error("The n8n discovery response is invalid.");
  state.discovery = result;
  if (result.containers.length === 0) {
    // A finding says what Relmio found instead of a running n8n, with its next step.
    const finding = topFinding(result.findings, "local-model");
    const failure = finding ? findingError(finding) : new Error(typeof result.noneFoundMessage === "string" && result.noneFoundMessage.length <= 240
      ? result.noneFoundMessage : "No running n8n was found on this server.");
    failure.withoutN8n = true;
    throw failure;
  }
  const previous = el("container").value;
  setOptions(el("container"), result.containers.map((container) => [container.name, container.name]));
  if (askWhichN8n(result.containers, previous, chooseN8n)) return;
  el("container").value = result.containers.some(({ name }) => name === previous) ? previous : recommendedContainer(result.containers);
  await loadNetworks();
}

// A look that stops this setup is the answer on screen. An installed model stays manageable, and a
// changed server goes back to the form, so there it is the page error. Only a status that this look
// read counts.
async function look(work) {
  const earlier = state.status;
  el("manual-offer").hidden = true;
  try { await work(); }
  catch (failure) {
    if (state.status === earlier) state.status = null;
    if (!connectedIdentityMatches() || (state.status && state.status.state !== "absent")) throw failure;
    showProblem(failure, checkAgain, Boolean(state.networks));
    // Without a running n8n, a model set up earlier can still be found by its names, to remove it.
    el("manual-offer").hidden = !failure.withoutN8n;
  }
}
const checkAgain = () => perform("Looking for n8n", () => look(discover), { icon: "workflow" });
function chooseN8n(name) {
  el("container").value = name;
  void perform("Checking your n8n", () => look(loadNetworks), { icon: "workflow" });
}

function validPlan(plan, action) {
  if (!plan || plan.action !== action || typeof plan.planId !== "string" ||
    plan.containerName !== boundary().containerName || plan.networkName !== boundary().networkName ||
    !MODELS.has(plan.modelId) || plan.endpoint !== ENDPOINT ||
    !isModelRuntimeForAction(plan.runtimeImage, action, plan.catalogRevision) ||
    !/^sha256:[a-f0-9]{64}$/u.test(plan.approvedModelDigest) ||
    !Number.isSafeInteger(plan.memoryBytes) || plan.memoryBytes <= 0 ||
    !Number.isFinite(plan.cpus) || plan.cpus <= 0 ||
    !Number.isSafeInteger(plan.contextTokens) || plan.contextTokens <= 0 ||
    !Number.isSafeInteger(plan.expectedDownloadBytes) || plan.expectedDownloadBytes <= 0 ||
    !Number.isSafeInteger(plan.requiredDiskBytes) || plan.requiredDiskBytes <= 0 ||
    !Number.isSafeInteger(plan.reservedMemoryBytes) || plan.reservedMemoryBytes <= 0 ||
    !Number.isSafeInteger(plan.hostResources?.memoryBytes) || plan.hostResources.memoryBytes <= 0 ||
    !Number.isFinite(plan.hostResources.cpus) || plan.hostResources.cpus <= 0 ||
    !Number.isSafeInteger(plan.hostResources.diskAvailableBytes) || plan.hostResources.diskAvailableBytes <= 0 ||
    plan.installDirectory !== "/docker/n8n-openai-oauth/local-model" ||
    plan.operationLockPath !== "/docker/n8n-openai-oauth/.local-model-operation.lock" ||
    plan.temporaryBuildStatePath !== (action === "remove" ? null : "/docker/n8n-openai-oauth/.local-model-operation.lock/buildx") ||
    (action === "install"
      ? !plan.sharedRootBootstrap ||
        Object.keys(plan.sharedRootBootstrap).sort().join(",") !== "directory,directoryMode,markerPath,mayCreateDirectory,mayCreateMarker" ||
        plan.sharedRootBootstrap.directory !== "/docker/n8n-openai-oauth" ||
        plan.sharedRootBootstrap.markerPath !== "/docker/n8n-openai-oauth/.managed-by-relmio-root" ||
        plan.sharedRootBootstrap.mayCreateDirectory !== true ||
        plan.sharedRootBootstrap.mayCreateMarker !== true ||
        plan.sharedRootBootstrap.directoryMode !== "0700"
      : plan.sharedRootBootstrap !== null) ||
    !Array.isArray(plan.publishedPorts) || plan.publishedPorts.length !== 0 ||
    !Array.isArray(plan.existingN8nChanges) || plan.existingN8nChanges.length !== 0 ||
    plan.existingN8nRestarts !== 0 ||
    (action === "remove" && plan.clearModelCache !== true)) {
    throw new Error("The reviewed model action is invalid. Inspect again.");
  }
  return plan;
}

// What the final screen says for each action. The press under the named server confirms it.
const ACTIONS = {
  install: { title: "Ready to install", button: "Install", working: "Installing your model", effect: "Relmio adds the model next to n8n.", icon: "download" },
  retry: { title: "Ready to try again", button: "Try again", working: "Trying again", effect: "Relmio finishes the setup. What was downloaded is kept.", icon: "download" },
  remove: { title: "Remove the model here?", button: "Remove", working: "Removing the model", effect: "The model and its files are deleted.", icon: "trash" },
};
async function review(action) {
  const identity = await verifyConnectedIdentity();
  invalidate();
  if (state.manual && action !== "remove") throw new Error("Recovery without running n8n can only remove attested owned files and cache.");
  const selected = boundary();
  const generation = state.generation;
  const key = `${selected.containerName}\0${selected.networkName}`;
  const body = { ...selected, action, ...(action === "install" ? { modelId: el("model").value } : {}), ...(action === "remove" ? { clearModelCache: true } : {}) };
  const plan = validPlan(await api("/api/vps/local-model/plan", body), action);
  await verifyConnectedIdentity();
  if (!current(key, generation)) return;
  state.plan = plan;
  const removing = action === "remove";
  const copy = ACTIONS[action];
  el("review-title").textContent = copy.title;
  el("review-server").textContent = `${identity.username}@${identity.host}`;
  el("review-effect").textContent = copy.effect;
  el("review-model").textContent = MODELS.get(plan.modelId).label;
  el("review-size").textContent = removing ? "Its download is deleted too. You can't undo this."
    : `${(plan.expectedDownloadBytes / 1_000_000_000).toFixed(1)} GB download. Uses up to ${memorySize(plan.memoryBytes)} of memory.`;
  el("review-access").hidden = removing;
  el("cache-confirm-row").hidden = !removing;
  // Every fact of the plan stays on the reviewed page, in Details.
  el("review-action").textContent = removing ? "Permanently remove the owned runtime and model cache" : action === "retry" ? "Retry the same selected model" : "Install runtime and download selected model";
  el("review-action").textContent += action === "install"
    ? `; may create ${plan.sharedRootBootstrap.directory} and ${plan.sharedRootBootstrap.markerPath}, and sets that folder to mode ${plan.sharedRootBootstrap.directoryMode} (root only).`
    : "; no shared-root creation.";
  const { runtimeWarning } = modelRuntimeNotice(plan.runtimeImage);
  if (runtimeWarning) el("review-action").textContent += ` ${runtimeWarning}`;
  el("review-details").textContent = action === "install" ? `Uses lock ${plan.operationLockPath}.` : `Serializes with ${plan.operationLockPath}.`;
  if (plan.temporaryBuildStatePath) {
    el("review-details").textContent += ` After you confirm, builds use a temporary root-only folder at ${plan.temporaryBuildStatePath}. If cleanup is uncertain, that folder and its lock may remain for you to inspect. Registry credentials are not copied or printed. Cleanup does not change n8n or the model cache.`;
  }
  el("review-details").textContent += ` Measured server: ${memorySize(plan.hostResources.memoryBytes)} memory, ${plan.hostResources.cpus} CPUs, ${formatBytes(plan.hostResources.diskAvailableBytes)} available disk; ${memorySize(plan.reservedMemoryBytes)} reserved for OS, n8n and helper. Approved manifest ${plan.approvedModelDigest}. Runtime: ${plan.runtimeImage}.`;
  el("review-boundary").textContent = `${identity.username}@${identity.host}:${identity.port} (${identity.authentication}; ${identity.privilege}; UID ${identity.loginUid} → ${identity.effectiveUid}; SSH ${identity.fingerprint}) · ${plan.containerName} / ${plan.networkName}`;
  el("review-budget").textContent = `${plan.modelId}: ${memorySize(plan.memoryBytes)} model memory; ${plan.cpus} CPUs; ${plan.contextTokens} context tokens.`;
  el("review-download").textContent = removing ? "Owned model cache and weights will be deleted" : `${formatBytes(plan.expectedDownloadBytes)} expected model layers; ${formatBytes(plan.requiredDiskBytes)} estimated free disk requirement`;
  el("apply").textContent = copy.button;
  el("apply").classList.toggle("rm-button--danger", removing);
  el("apply").classList.toggle("rm-button--primary", !removing);
  showPanel("review-panel");
}
const start = (action) => perform("Checking your server", () => review(action), { icon: "server" });
async function applyReview() {
  try { requireConnectedIdentity(); } catch (failure) { showError(failure); return; }
  const plan = state.plan;
  if (!plan || (plan.action === "remove" && !el("cache-confirm").checked)) return;
  const selected = boundary();
  if (selected.containerName !== plan.containerName || selected.networkName !== plan.networkName) { invalidate(); return; }
  const { working, icon } = ACTIONS[plan.action];
  const removed = plan.action === "remove";
  const approved = { ...selected, planId: plan.planId, action: plan.action, confirmed: true, ...(removed ? { clearModelCache: true } : {}) };
  await perform(working, async () => {
    await verifyConnectedIdentity();
    // A plan is good for one press, also when its action then fails.
    invalidate();
    const result = await send(() => api("/api/vps/local-model/apply", approved),
      // After a failed change, unless this server can no longer be confirmed.
      async () => { if (connectedIdentityMatches()) await look(refreshStatus); });
    if (plan.action === "install" && typeof result.installId === "string") {
      pendingInstallSuccess = { installId: result.installId, identity: state.connectedIdentity };
    }
    renderStatus(removed ? { ...result, removed } : result);
  }, { icon, note: "This can take a few minutes. Keep this page open.", change: true });
}

// The bar is determinate once both byte counts are known.
function showDownloadProgress({ state: phase, completedBytes, totalBytes }) {
  const known = Number.isSafeInteger(completedBytes) && Number.isSafeInteger(totalBytes) && completedBytes >= 0 && totalBytes > 0;
  const ratio = known ? Math.min(1, completedBytes / totalBytes) : 0;
  el("progress-text").textContent = phase === "verifying" ? "Testing the model." : known ? `${formatBytes(completedBytes)} of ${formatBytes(totalBytes)}` : "Starting the download.";
  const bar = el("progress-bar");
  bar.classList.toggle("rm-progress--indeterminate", !known);
  if (known) bar.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  else bar.removeAttribute("aria-valuenow");
  bar.firstElementChild.style.setProperty("--rm-progress", String(ratio));
}
function schedulePoll() {
  clearTimeout(state.timer);
  const generation = state.generation;
  const selected = boundary();
  const key = `${selected.containerName}\0${selected.networkName}`;
  // A hidden tab waits and checks once when it is shown again.
  state.timer = setTimeout(() => whenVisible(async () => {
    if (state.busy || !current(key, generation)) return;
    if (!connectedIdentityMatches()) {
      leaveServer();
      showError(new Error("The trusted VPS identity changed. Disconnect and reconnect before inspecting the model."));
      return;
    }
    try {
      const result = await api("/api/vps/local-model/operation-status", { ...selected, installId: state.status?.installId });
      if (!current(key, generation)) return;
      if (result?.installId !== state.status?.installId || !MODELS.has(result.modelId)) throw new Error("The operation identity changed.");
      if (result.state !== "downloading") {
        await refreshStatus();
        return;
      }
      const progress = result.operation;
      if (!progress || !["downloading", "verifying", "model-ready", "model-error", "partial"].includes(progress.state)) throw new Error("Operation progress is invalid.");
      showDownloadProgress(progress);
      schedulePoll();
    } catch (failure) { showError(failure); }
  }), 2500);
}

el("scan").addEventListener("click", () => {
  if (!supportsServerHosting()) return;
  for (const id of ["host", "port"]) {
    if (!el(id).checkValidity()) {
      showError(new Error(id === "host" ? "Hostname is invalid." : "Port is invalid."));
      return;
    }
  }
  void perform("Checking your server", async () => {
    if (state.connectedIdentity) throw new Error("Disconnect before scanning another VPS host.");
    requireSupportedHosting();
    invalidate(); clearFingerprintReview(); syncTrust();
    const result = await api("/api/ssh/fingerprint", { host: el("host").value, port: Number(el("port").value) });
    if (typeof result.fingerprint !== "string" || !result.fingerprint) throw new Error("Host fingerprint is unavailable.");
    for (const id of ["host", "port"]) clearFieldError(el(id), "error-text");
    state.fingerprint = result.fingerprint;
    el("fingerprint").textContent = result.fingerprint;
    el("fingerprint-box").hidden = false;
    arrive(el("fingerprint-title"));
  }, { icon: "server" });
});
el("trust").addEventListener("change", () => {
  if (!el("trust").checked) el("password").value = "";
  invalidate();
  syncTrust();
});
for (const id of ["host", "port"]) el(id).addEventListener("input", () => {
  clearFieldError(el(id), "error-text");
  clearError();
  invalidate();
  if (!state.connectedIdentity) clearFingerprintReview();
  syncTrust();
});
for (const id of ["username", "password"]) el(id).addEventListener("input", () => {
  clearFieldError(el(id), "error-text");
  clearError();
});
el("ssh-form").addEventListener("invalid", (event) => {
  const label = { host: "Hostname", port: "Port", username: "Username", password: "Password" }[event.target.id];
  if (!label) return;
  event.preventDefault();
  showError(new Error(`${label} is invalid.`));
}, true);
el("ssh-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!supportsServerHosting() || state.connectedIdentity || !state.fingerprint || !el("trust").checked) return;
  void perform("Connecting to your server", async () => {
    requireSupportedHosting();
    await api("/api/ssh/connect", sshAuthentication.request(state.fingerprint));
    for (const id of ["username", "password"]) clearFieldError(el(id), "error-text");
    adoptConnectedIdentity(await readSshIdentity(token, { allowModelOnly: true }));
    await look(discover);
  }, { icon: "server" });
});
el("hosting-provider").addEventListener("change", updateHosting);
el("container").addEventListener("change", () => chooseN8n(el("container").value));
el("network").addEventListener("change", () => { void perform("Checking your n8n", () => look(refreshWithFindings), { icon: "workflow" }); });
el("model").addEventListener("change", () => { invalidate(); showModel(); });
for (const button of document.querySelectorAll("[data-check]")) button.addEventListener("click", () => void checkAgain());
el("selection-continue").addEventListener("click", () => {
  if (state.status?.state === "absent") void start("install");
  else if (state.status) showStatus();
  else void checkAgain();
});
el("review-retry").addEventListener("click", () => void start("retry"));
el("review-remove").addEventListener("click", () => void start("remove"));
el("manage-back").addEventListener("click", () => showStatus());

el("inspect-owned").addEventListener("click", () => { void perform("Looking for the model", async () => {
  const name = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/u;
  const invalid = ["manual-container", "manual-network"].filter((id) => !name.test(el(id).value));
  if (invalid.length) {
    for (const id of invalid) setFieldError(el(id), "error-text");
    throw new Error("Enter the exact original Docker container and network names.");
  }
  for (const id of ["manual-container", "manual-network"]) clearFieldError(el(id), "error-text");
  state.manual = true;
  await refreshStatus();
  if (state.status?.state === "absent") throw new Error("Relmio found no model under these names.");
}, { icon: "cpu" }); });
for (const id of ["manual-container", "manual-network"]) el(id).addEventListener("input", () => {
  clearFieldError(el(id), "error-text");
  clearError();
  invalidate();
});

el("cache-confirm").addEventListener("change", syncConfirm);
el("cancel-review").addEventListener("click", () => {
  // Without a plan the action was sent already, so only a new look can say what is there.
  if (!state.plan) return void checkAgain();
  const { action } = state.plan;
  invalidate();
  if (action === "remove" && !state.manual) showPanel("manage-panel");
  else showStatus();
  if (state.status.state === "downloading") schedulePoll();
  setMessage("Nothing was changed.");
});
el("apply").addEventListener("click", () => { void applyReview(); });
el("disconnect-button").addEventListener("click", () => { void perform("Disconnecting", async () => {
  invalidate();
  await api("/api/disconnect", {});
  state.connectedIdentity = null;
  state.status = null;
  clearFingerprintReview();
  el("ssh-session").textContent = "No authenticated VPS session.";
  el("ssh-disconnect").hidden = true;
  clearHostReport();
  showPanel("ssh-panel");
  setMessage("Disconnected. What is installed stays on that server.");
}, { icon: "server" }); });
window.addEventListener("pagehide", () => { clearTimeout(state.timer); state.timer = null; });

// The shared binder lists the hosting products, starts on Hostinger KVM VPS, and shows what this
// setup needs from the chosen host. It never replaces a chosen host, login or permission.
bindHostingReadiness({ flow: "local-model", token, announce: setMessage, onChange() { invalidate(); syncTrust(); syncConfirm(); } });
updateHosting();
bindFingerprintHelper({ valueId: "fingerprint", announce: setMessage });
bindSshStages({ formId: "ssh-form", scanId: "scan", trustId: "trust", connectId: "connect" });
initWizardTopbar({
  session: token,
  isBusy: () => state.busy,
  loadProjectMeta: token ? async () => {
    const response = await fetch("/api/local/project-meta", { headers: { "X-Setup-Token": token }, credentials: "omit", mode: "same-origin", redirect: "error", cache: "no-store" });
    if (!response.ok) throw new Error("Relmio project details are unavailable.");
    return response.json();
  } : undefined,
});

if (!token) {
  showError(lostSession());
} else {
  void perform("Checking the connection", async () => {
    try {
      adoptConnectedIdentity(await readSshIdentity(token, { allowModelOnly: true }));
    } catch (failure) {
      if (failure?.message !== "Connect to the VPS first.") throw failure;
      showPanel("ssh-panel");
      setMessage("Connect your server to begin.");
      return;
    }
    await look(discover);
  }, { icon: "server" });
}
