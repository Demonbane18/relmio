import { createHostingArchive } from "./hosting-archive.js";
import { bindWizardNavigation, lostSession, readWizardSession, relmioEnded, wizardApiError } from "./session.js";
import { initWizardTopbar } from "./topbar.js";

const token = readWizardSession();
const el = (id) => document.getElementById(id);
// What Relmio can add, in the order the rows show it.
const COMPONENTS = Object.freeze({
  openai: ["message", "ChatGPT"], claude: ["sparkle", "Claude"], supergrok: ["orbit", "Grok"], model: ["cpu", "Local model"],
  assistant: ["wrench", "Assistant tools"], searxng: ["globe", "Web search"], endpoint: ["plug", "Your own AI service"],
});
const MANAGED_ROUTES = Object.freeze({
  "managed-vm": { model: "/local-model-vps", openai: "/", assistant: "/assistant", searxng: "/assistant", supergrok: "/supergrok-vps", claude: "/claude-vps" },
  local: { model: "/local", openai: "/local", assistant: "/local", searxng: "/local", supergrok: "/local", claude: "/local" },
});
const KIND_LABELS = Object.freeze({
  "managed-vm": "Linux VMs", local: "Local Docker",
  "manual-platform": "Container platforms", "external-only": "External services",
});
// Pages with several setups open on the chosen one.
const INTENTS = Object.freeze({
  "managed-vm": { openai: "server-chatgpt" },
  local: { model: "n8n-local-model", openai: "n8n-openai-oauth", assistant: "n8n-ai-assistant", searxng: "n8n-ai-assistant", supergrok: "n8n-supergrok-oauth", claude: "n8n-claude-oauth" },
});
const MODE_LABELS = Object.freeze({ managed: "Managed", manual: "Manual", external: "External", unavailable: "None" });
const MODE_TEXT = Object.freeze({ managed: "", manual: "You get files to upload yourself", external: "Needs another service" });
// An AI plan whose provider has not approved this use says so before it is chosen.
const NOTICES = Object.freeze({
  claude: "Unofficial. Anthropic's rules may forbid this, and it may stop working.",
  supergrok: "Unofficial. SpaceXSI (xAI) has not approved this use.",
});
const FILE_NAME = /^(?:[A-Za-z0-9][A-Za-z0-9._-]*|\.dockerignore)(?:\/(?:[A-Za-z0-9][A-Za-z0-9._-]*|\.dockerignore))*$/u;
const state = { providers: [], profiles: [], models: [], provider: null, profile: null, generation: 0, plan: null, archive: null, requestPending: false };

const VIEW_HEADINGS = Object.freeze({ choose: "choose-title", setup: "setup-title", details: "details-title", review: "review-title" });

function focusVisible(target) {
  target.focus({ preventScroll: true });
  const rect = target.getBoundingClientRect();
  if (rect.top < document.querySelector(".rm-topbar").getBoundingClientRect().bottom || rect.bottom > innerHeight) {
    target.scrollIntoView({ block: "start", behavior: "instant" });
  }
}

function showView(view) {
  for (const name of Object.keys(VIEW_HEADINGS)) el(`hosting-${name}`).hidden = name !== view;
  focusVisible(el(VIEW_HEADINGS[view]));
}

function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

// Takes a sentence or a failed request's error. The guide gets the error
// itself, so its help can use the status and code.
function error(failure) {
  const message = typeof failure === "string" ? failure : failure.message;
  el("hosting-error-text").textContent = message;
  el("hosting-error").hidden = false;
  el("hosting-error").focus();
  globalThis.relmioGuide?.error?.(typeof failure === "string" ? { message } : failure);
}

function clearError() {
  el("hosting-error-text").textContent = "";
  el("hosting-error").hidden = true;
  globalThis.relmioGuide?.clearError?.();
}

// A changed choice makes an earlier plan and a request that is still running void.
function invalidate() {
  state.generation++;
  state.plan = null;
  state.archive = null;
  state.requestPending = false;
  el("hosting-review-details").open = false;
  el("hosting-files").replaceChildren();
  el("hosting-generate").disabled = false;
  clearError();
}

function option(value, label) {
  const entry = node("option", label);
  entry.value = value;
  return entry;
}

function glyph(name, size = "") {
  const icon = node("span", undefined, `rm-icon rm-icon--${name}${size && ` rm-icon--${size}`}`);
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

const MODE_ORDER = Object.keys(MODE_LABELS);
const MODE_ICONS = Object.freeze({ managed: "check-circle", manual: "download", external: "external" });

function modeOf(provider, component) {
  return provider.components?.[component]?.mode ?? "unavailable";
}

// Compact cell: one icon per mode (shapes are explained by #hosting-legend),
// with the mode name as visually hidden text for screen readers.
function modeMark(mode) {
  const mark = node("span", undefined, "hosting-mark");
  mark.dataset.mode = mode;
  if (MODE_ICONS[mode]) mark.append(glyph(MODE_ICONS[mode], "sm"));
  mark.append(node("span", MODE_LABELS[mode] ?? mode, "rm-visually-hidden"));
  return mark;
}

function modeCell(modes) {
  const cell = node("td");
  cell.dataset.mode = modes.length === 1 ? modes[0] : "varies";
  if (modes.length > 1) cell.append(node("span", "Varies: ", "rm-visually-hidden"));
  modes.forEach((mode, index) => {
    if (index > 0) cell.append(node("span", " or ", "rm-visually-hidden"));
    cell.append(modeMark(mode));
  });
  return cell;
}

// One row per hosting type. A type whose hosts differ shows every mode it can have.
function renderMatrix() {
  const names = Object.values(COMPONENTS).map(([, label]) => {
    const heading = node("th", label);
    heading.scope = "col";
    return heading;
  });
  el("hosting-matrix-head").append(...names);
  el("hosting-matrix").replaceChildren(...Object.entries(KIND_LABELS).map(([kind, label]) => {
    const providers = state.providers.filter((provider) => provider.kind === kind);
    const row = node("tr");
    const heading = node("th", label);
    heading.scope = "row";
    if (providers.length > 1) {
      heading.append(" ", node("span", String(providers.length), "hosting-matrix__count"), node("span", " hosts", "rm-visually-hidden"));
    }
    row.append(heading, ...Object.keys(COMPONENTS).map((component) => {
      const found = new Set(providers.map((provider) => modeOf(provider, component)));
      return modeCell(MODE_ORDER.filter((mode) => found.has(mode)));
    }));
    return row;
  }));
}

function renderSources(target, sources) {
  const links = sources.filter((source) => {
    try { return new URL(source.url).protocol === "https:"; } catch { return false; }
  }).map((source) => {
    const link = node("a", source.label, "rm-link rm-link--standalone");
    link.href = source.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.append(glyph("external", "xs"), node("span", " (opens in a new tab)", "rm-visually-hidden"));
    return link;
  });
  target.replaceChildren(...links);
}

// One thing to set up: a link to its guided setup, a button to its files, or a plain line.
function setupRow(component) {
  const { provider } = state;
  const mode = modeOf(provider, component);
  const [icon, label] = COMPONENTS[component];
  const route = mode === "managed" && MANAGED_ROUTES[provider.kind]?.[component];
  const profile = mode === "manual" && state.profiles.find((item) => item.providerId === provider.id && item.component === component);
  const row = node(route ? "a" : profile ? "button" : "div", undefined, "route-row route-row__head");
  const tile = node("span", undefined, "rm-icon-tile");
  tile.setAttribute("aria-hidden", "true");
  tile.append(glyph(icon));
  const text = node("span", undefined, "rm-facts__text");
  text.append(node("strong", label), NOTICES[component] ?? MODE_TEXT[mode]);
  row.append(tile, text);
  if (route) {
    const intent = INTENTS[provider.kind][component];
    if (intent) row.dataset.wizardIntent = intent;
    bindWizardNavigation(row, route, token);
  }
  if (profile) {
    row.type = "button";
    row.addEventListener("click", () => openDetails(profile));
  }
  if (route || profile) row.append(glyph("chevron-right", "sm"));
  return row;
}

// Root signs in to every managed setup on a server except the local model. This only informs:
// nothing here changes a login, authentication or privilege choice.
const ROOT_NOTES = Object.freeze({
  "off-by-default": "This host turns root sign-in off by default. Without it, only the local model works.",
  "operator-chosen": "Root sign-in may be off here. Without it, only the local model works.",
});

function openProvider(provider) {
  invalidate();
  state.provider = provider;
  state.profile = null;
  const offered = Object.keys(COMPONENTS).filter((component) => modeOf(provider, component) !== "unavailable");
  const missing = Object.keys(COMPONENTS).filter((component) => provider.components?.[component]?.mode === "unavailable");
  el("setup-provider").textContent = provider.label;
  el("setup-experimental").hidden = provider.tested === true;
  el("setup-root-text").textContent = ROOT_NOTES[provider.rootLogin] ?? "";
  el("setup-root").hidden = !ROOT_NOTES[provider.rootLogin];
  el("setup-rows").replaceChildren(...offered.map(setupRow));
  el("setup-missing").textContent = missing.length ? `Not possible here: ${missing.map((component) => COMPONENTS[component][1]).join(", ")}.` : "";
  el("setup-notes").open = false;
  el("setup-hint").textContent = `${provider.sshHint} Catalog reviewed ${provider.reviewedOn}; runtime NOT-RUN.`;
  appendFacts(el("setup-capabilities"), [...offered, ...missing].map((component) => [COMPONENTS[component][1], provider.components[component].note]));
  el("setup-claude").hidden = !offered.includes("claude");
  renderSources(el("setup-sources"), provider.sources ?? []);
  showView("setup");
}

function openDetails(profile) {
  invalidate();
  state.profile = profile;
  const model = profile.component === "model";
  el("hosting-model-wrap").hidden = !model;
  el("hosting-model").disabled = !model;
  el("hosting-model").required = model;
  el("hosting-model").replaceChildren(option("", "Choose a model"), ...state.models.map(({ id, label, quantization }) => option(id, `${label} · ${quantization}`)));
  el("hosting-inputs").replaceChildren(...profile.fields.map(renderField));
  el("hosting-no-inputs").hidden = model || profile.fields.length > 0;
  showView("details");
}

function renderField(field, index) {
  const id = `hosting-input-${index}`;
  const wrapper = node("div", undefined, "rm-field");
  const label = node("label", field.label, "rm-field__label");
  label.htmlFor = id;
  const input = document.createElement(field.type === "select" ? "select" : "input");
  input.id = id;
  input.className = field.type === "select" ? "rm-select" : "rm-input";
  input.name = field.name;
  input.required = field.required === true;
  if (field.type === "select") {
    if (field.defaultValue === undefined) input.append(option("", field.required ? "Choose an option" : "Not specified"));
    for (const choice of field.options ?? []) input.append(option(choice.value, choice.label));
    if (field.defaultValue !== undefined) input.value = String(field.defaultValue);
  } else {
    input.type = field.type === "number" ? "number" : "text";
    input.autocomplete = "off";
    if (field.pattern) input.pattern = field.pattern;
    if (field.min !== undefined) input.min = String(field.min);
    if (field.max !== undefined) input.max = String(field.max);
    if (field.defaultValue !== undefined) input.value = String(field.defaultValue);
  }
  wrapper.append(label, input);
  if (field.description) {
    const hint = node("p", field.description, "rm-field__hint");
    hint.id = `${id}-hint`;
    input.setAttribute("aria-describedby", hint.id);
    wrapper.append(hint);
  }
  return wrapper;
}

function randomDeploymentId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function planInputs(profile) {
  const values = {};
  for (const field of profile.fields) {
    const input = [...el("hosting-inputs").querySelectorAll("[name]")].find((item) => item.name === field.name);
    if (!input) throw new Error("The selected input is no longer available.");
    const value = input.value.trim();
    if (value !== "") {
      const choice = field.type === "select"
        ? field.options?.find((entry) => String(entry.value) === value)
        : null;
      values[field.name] = field.type === "number" || typeof choice?.value === "number"
        ? Number(value) : value;
    }
  }
  return values;
}

function appendList(id, items) {
  el(id).replaceChildren(...items.map((item) => node("li", item)));
}

function appendFacts(target, entries) {
  target.replaceChildren(...entries.flatMap(([name, value]) => [node("dt", name), node("dd", value)]));
}

function validFile(file) {
  return file && typeof file.name === "string" && FILE_NAME.test(file.name) &&
    file.name.split("/").every((part) => part !== "." && part !== ".." && part.length > 0) &&
    typeof file.content === "string" && typeof file.mediaType === "string";
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = node("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function downloadFile(file) {
  if (!state.plan || !state.plan.files.includes(file)) return;
  downloadBlob(new Blob([file.content], { type: file.mediaType }), file.name.replaceAll("/", "__"));
}

function downloadBundle() {
  if (!state.plan) return;
  try {
    state.archive ??= createHostingArchive(state.plan.files);
    downloadBlob(new Blob([state.archive], { type: "application/zip" }), `${state.plan.resourceName}.zip`);
  } catch {
    error("The complete bundle could not be downloaded safely. Generate a new review.");
  }
}

function renderPlan(plan, request) {
  if (plan?.providerId !== request.providerId || plan.component !== request.component ||
    plan.kind !== "manual" || plan.verification !== "not-live-tested" ||
    plan.resourceName !== `relmio-${request.component}-${request.deploymentId}` ||
    !Array.isArray(plan.files) || plan.files.length === 0 || !plan.files.every(validFile) ||
    !plan.files.some((file) => file.name === "INSTRUCTIONS.md") ||
    !Array.isArray(plan.steps) || !Array.isArray(plan.requirements) ||
    !Array.isArray(plan.limitations) || !Array.isArray(plan.settings) ||
    !plan.connection || typeof plan.connection !== "object") {
    throw new Error("The returned review is incomplete.");
  }
  state.plan = plan;
  el("hosting-review-details").open = false;
  el("review-provider").textContent = state.provider.label;
  el("review-files").textContent = `${plan.files.length} files for ${COMPONENTS[plan.component][1]}. Not tested live.`;
  el("hosting-reviewed-on").textContent = `Catalog reviewed ${plan.reviewedOn}. Live deployment: NOT-RUN. Resource name: ${plan.resourceName}.`;
  appendList("hosting-requirements", plan.requirements);
  appendList("hosting-limitations", plan.limitations);
  appendList("hosting-steps", plan.steps);
  appendFacts(el("hosting-settings"), plan.settings.map((setting) => [setting.name, String(setting.value)]));
  el("hosting-connection").textContent = JSON.stringify(plan.connection, null, 2);
  renderSources(el("hosting-plan-sources"), plan.sources ?? []);
  const cards = plan.files.map((file) => {
    const card = node("article", undefined, "hosting-file");
    const header = node("div", undefined, "hosting-file__header");
    const button = node("button", `Download ${file.name}`, "rm-button rm-button--sm");
    button.type = "button";
    button.addEventListener("click", () => downloadFile(file));
    header.append(node("h4", file.name, "hosting-file__name"), button);
    card.append(header, node("pre", file.content, "hosting-code"));
    return card;
  });
  el("hosting-files").replaceChildren(...cards);
  showView("review");
}

for (const button of document.querySelectorAll("[data-provider]")) {
  button.addEventListener("click", () => openProvider(state.providers.find(({ id }) => id === button.dataset.provider)));
}
for (const button of document.querySelectorAll("[data-choose]")) {
  const select = document.querySelector(`[data-kind="${button.dataset.choose}"]`);
  button.addEventListener("click", () => openProvider(state.providers.find(({ id }) => id === select.value)));
}
el("hosting-model").addEventListener("change", invalidate);
el("hosting-inputs").addEventListener("input", invalidate);
el("hosting-inputs").addEventListener("change", invalidate);
el("setup-back").addEventListener("click", () => showView("choose"));
el("details-back").addEventListener("click", () => { invalidate(); showView("setup"); });
el("review-back").addEventListener("click", () => showView("details"));
el("hosting-download-bundle").addEventListener("click", downloadBundle);
el("hosting-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { profile } = state;
  if (!token || !profile || state.requestPending || !el("hosting-form").reportValidity()) return;
  invalidate();
  const generation = state.generation;
  const request = {
    providerId: profile.providerId,
    component: profile.component,
    deploymentId: randomDeploymentId(),
    ...(profile.component === "model" ? { modelId: el("hosting-model").value } : {}),
    inputs: planInputs(profile),
  };
  state.requestPending = true;
  el("hosting-generate").disabled = true;
  el("hosting-status").textContent = "Making your files on this computer. No server or provider is contacted.";
  try {
    const response = await fetch("/api/hosting/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Setup-Token": token },
      body: JSON.stringify(request),
    }).catch(() => { throw relmioEnded(); });
    const plan = await response.json().catch(() => null);
    if (!response.ok) {
      const rejected = "The provider plan was rejected. Check the selected fields and try again.";
      const failure = wizardApiError(plan, response.status, rejected);
      // This route answers 400 only for rejected fields; say what to do about it.
      if (response.status === 400) failure.message = rejected;
      throw failure;
    }
    if (generation !== state.generation) return;
    renderPlan(plan, request);
    el("hosting-status").textContent = "Your files are ready. No server or provider was contacted.";
  } catch (failure) {
    if (generation === state.generation) error(failure);
  } finally {
    if (generation === state.generation) {
      state.requestPending = false;
      el("hosting-generate").disabled = false;
    }
  }
});

async function loadCatalog() {
  try {
    if (!token) throw lostSession();
    const response = await fetch("/api/hosting/providers", { headers: { "X-Setup-Token": token } }).catch(() => { throw relmioEnded(); });
    const catalog = await response.json().catch(() => null);
    if (!response.ok) throw wizardApiError(catalog, response.status);
    if (!Array.isArray(catalog?.providers) || !Array.isArray(catalog.profiles) || !Array.isArray(catalog.models)) {
      throw new Error("The hosting catalog is unavailable.");
    }
    state.providers = catalog.providers;
    state.profiles = catalog.profiles;
    state.models = catalog.models;
    renderMatrix();
    // The tested products have rows of their own.
    for (const select of document.querySelectorAll("[data-kind]")) {
      select.replaceChildren(...state.providers.filter(({ kind, tested }) => kind === select.dataset.kind && !tested).map(({ id, label }) => option(id, label)));
    }
    for (const control of el("hosting-choose").querySelectorAll("button, select")) control.disabled = false;
    el("hosting-status").textContent = "Choose where n8n runs.";
  } catch (failure) {
    el("hosting-status").textContent = "Hosting options are unavailable.";
    // One plain sentence on screen; the guide still gets the status and code. A lost page or an
    // ended Relmio (401) already says so in one.
    if (failure.status !== 401) failure.message = "The hosting options could not be loaded. Reopen this page from Relmio.";
    error(failure);
  }
}

loadCatalog();

initWizardTopbar({
  session: token,
  isBusy: () => state.requestPending,
  loadProjectMeta: token
    ? async () => {
      const response = await fetch("/api/local/project-meta", { headers: { "X-Setup-Token": token } });
      if (!response.ok) throw new Error("Project details are unavailable.");
      return response.json();
    }
    : undefined,
});
