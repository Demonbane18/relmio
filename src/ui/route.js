// What the server setup pages share: one step panel at a time, one running step at a
// time, an approved change and what follows when it fails, the page error with its next
// step, the n8n Relmio found, the answer screen and the key that is shown once. Sign-in,
// plans and approvals stay in each page.
import { flashCopied } from "./session.js";
import { connectStep, markRejectedField, renderNextStep } from "./ssh-form.js";

const element = (id) => document.getElementById(id);
const GUIDE = ".rm-guide-layer, [data-guide-help]";

export function setMessage(text) { element("status-message").textContent = text; }

// "Nothing changes until you approve." is not true while an approved change runs, so it steps aside.
let changing = () => false;
function syncNote(approved = false) { element("approval-note").hidden = approved || changing(); }

// An error belongs to the view it came up in.
function clearError() {
  element("error-message").hidden = true;
  element("error-text").textContent = "";
  renderNextStep(element("error-next"), null);
  globalThis.relmioGuide?.clearError?.();
}

function focusVisible(target) {
  target.focus({ preventScroll: true });
  const rect = target.getBoundingClientRect();
  if (rect.top < document.querySelector(".rm-topbar").getBoundingClientRect().bottom || rect.bottom > innerHeight) {
    target.scrollIntoView({ block: "start", behavior: "instant" });
  }
}

// Hands focus to what comes next, such as a new view's title. While a step runs the panels are out
// of sight and take no focus, so it waits until the step ends.
let arrival = null;
export function arrive(target) {
  if (document.body.dataset.operationBusy === "true") arrival = target;
  else focusVisible(target);
}

// Shows one step panel, marks its step in the track and moves focus to its title.
export function showPanel(id) {
  const panel = element(id);
  const opened = panel.hidden;
  for (const item of document.querySelectorAll(".route-panel")) item.hidden = item !== panel;
  const stage = Number(panel.dataset.stage);
  for (const marker of document.querySelectorAll("[data-stage-marker]")) {
    const step = Number(marker.dataset.stageMarker);
    if (step < stage) marker.dataset.state = "done";
    else delete marker.dataset.state;
    if (step === stage) marker.setAttribute("aria-current", "step");
    else marker.removeAttribute("aria-current");
  }
  syncReceipt();
  // A running step puts both right itself when it ends.
  if (document.body.dataset.operationBusy !== "true") {
    if (opened) clearError();
    syncNote();
  }
  if (opened) arrive(panel.querySelector("h2"));
}

// The n8n Relmio found, as a fact. Its Change button opens the choices.
export function showFoundN8n({ version, container, host }) {
  element("n8n-version").textContent = version ? `n8n ${version}` : "n8n";
  element("n8n-place").textContent = `${container} on ${host}`;
}

// Several main n8n on one server: Relmio asks instead of guessing. The n8n already chosen stays.
export function askWhichN8n(containers, chosen, choose) {
  const mains = containers.filter(({ roleHint }) => roleHint === "main");
  if (mains.length < 2 || containers.some(({ name }) => name === chosen)) return false;
  const node = (tag, className, text = "") => Object.assign(document.createElement(tag), { className, textContent: text });
  element("n8n-tiles").replaceChildren(...mains.map(({ name, image }) => {
    const tile = Object.assign(node("button", "rm-choice rm-choice--tile"), { type: "button" });
    const icon = node("span", "rm-choice__icon");
    icon.setAttribute("aria-hidden", "true");
    icon.append(node("span", "rm-icon rm-icon--workflow"));
    tile.append(icon, node("span", "rm-choice__title", name), node("span", "rm-choice__text", image));
    tile.addEventListener("click", () => choose(name));
    return tile;
  }));
  showPanel("choice-panel");
  return true;
}

// A key issued just now is shown once. It stays on screen with the server it belongs to until
// the person moves to another server, removes Relmio or leaves the page. The n8n steps show the
// live key themselves, so there the receipt keeps only a note about a lock.
let issued = null;
export function showReceipt(key, place, lockRetained) {
  issued = { key, lockRetained };
  element("key-receipt-place").textContent = place;
  element("key-receipt-lock").hidden = !lockRetained;
  element("copy-receipt").dataset.guideState = "fresh";
  syncReceipt();
}
export function clearReceipt() {
  issued = null;
  syncReceipt();
}
export function syncReceipt() {
  const receipt = element("key-receipt");
  if (!receipt) return;
  const inSteps = !element("settings-panel").hidden && Boolean(element("client-key")?.textContent);
  element("key-receipt-value").textContent = inSteps ? "" : issued?.key ?? "";
  element("copy-receipt").hidden = inSteps;
  receipt.hidden = !issued || (inSteps && !issued.lockRetained);
}

// The way on from an answer that this server cannot change. The page's own button disconnects first.
export const ANOTHER_SERVER = Object.freeze({ label: "Use another server", run: () => element("disconnect-button").click() });

// A change that is done says so in sight, also when the check after it fails.
export const done = (error) => Object.assign(error, { message: `It is done. ${error.message}` });

// Wires the page: errors, running steps, answers and the shared buttons. `state.busy` is true while
// a step runs, and `onSettled` puts the page's own controls right afterwards. `stillChanging` says
// whether an approved change goes on after its step, such as a download.
export function createRoute({ state, token, onSettled, stillChanging = () => false }) {
  changing = stillChanging;
  function nextStep(id, error, help = false) {
    renderNextStep(element(id), error ? error.finding ?? error.code : null, { token, announce: setMessage, withText: false, help });
  }

  // What happened and what to do next. A rejected field inside closed options is brought into view.
  // An error that is shown already is not announced again.
  function showError(error) {
    const text = markRejectedField(error?.message ?? "The operation could not be completed.", element, "error-text");
    if (element("error-text").textContent !== text) element("error-text").textContent = text;
    for (const field of document.querySelectorAll("details:not([open]) [aria-invalid='true']")) field.closest("details").open = true;
    nextStep("error-next", error);
    element("error-message").hidden = false;
    element("error-message").focus();
    globalThis.relmioGuide?.error?.(error);
  }

  function showWork(label) {
    element("operation-progress-label").textContent = label;
    element("operation-progress-bar").setAttribute("aria-valuetext", label);
  }

  // Runs one step. The working panel stands in for the step panel and every other control is locked.
  // Afterwards keyboard focus goes to what comes next, back to the control that started the step, or
  // to the view's title when that control is gone. An error keeps the focus it took. `change` marks a
  // step that the person approved: from then on no view says that nothing changed.
  async function perform(label, work, { icon = "clock", note = "Keep this page open.", change = false } = {}) {
    if (state.busy) return;
    state.busy = true;
    const origin = document.activeElement;
    const progress = element("operation-progress");
    clearError();
    // The working panel announces the step. What the last one said is over.
    setMessage("");
    if (change) {
      syncNote(true);
      element("n8n-unchanged")?.remove();
    }
    document.body.dataset.operationBusy = "true";
    element("route-steps-content").setAttribute("aria-busy", "true");
    const controls = [...document.querySelectorAll("button, input, select, textarea, summary, a[href]")]
      .filter((control) => !control.closest(GUIDE))
      .map((control) => ({ control, disabled: typeof control.disabled === "boolean" ? control.disabled : null, tabIndex: control.getAttribute("tabindex") }));
    for (const { control, disabled } of controls) {
      if (disabled !== null) control.disabled = true;
      else control.setAttribute("tabindex", "-1");
    }
    element("operation-progress-icon").className = `rm-icon rm-icon--${icon}`;
    element("operation-progress-note").textContent = note;
    showWork(label);
    const started = Date.now();
    const tick = () => {
      const seconds = Math.floor((Date.now() - started) / 1_000);
      element("operation-progress-elapsed").textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
      element("operation-progress-elapsed").setAttribute("datetime", `PT${seconds}S`);
    };
    tick();
    const timer = window.setInterval(tick, 1_000);
    progress.hidden = false;
    // Disabling the focused control drops keyboard focus, so the working panel holds it meanwhile.
    if (controls.some(({ control, disabled }) => control === origin && disabled === false)) focusVisible(progress);
    try { await work(); }
    catch (error) { showError(error); }
    finally {
      window.clearInterval(timer);
      progress.hidden = true;
      for (const { control, disabled, tabIndex } of controls) {
        if (disabled !== null) control.disabled = disabled;
        else if (tabIndex === null) control.removeAttribute("tabindex");
        else control.setAttribute("tabindex", tabIndex);
      }
      state.busy = false;
      document.body.dataset.operationBusy = "false";
      element("route-steps-content").setAttribute("aria-busy", "false");
      syncNote();
      onSettled();
      const next = arrival;
      arrival = null;
      if ([document.body, origin, progress].includes(document.activeElement)) {
        if (next) focusVisible(next);
        else if (origin?.isConnected && !origin.disabled && origin.getClientRects().length) origin.focus({ preventScroll: true });
        else if (origin) focusVisible(document.querySelector(".route-panel:not([hidden]) h2"));
      }
    }
  }

  // Sends an approved change. One that fails may have changed something all the same, so the page shows
  // what `look` finds on the server now, below the reason. A look that fails too adds its own.
  async function send(change, look) {
    try { return await change(); }
    catch (error) {
      showError(error);
      showWork("Checking your server");
      try { await look(); }
      catch (second) { if (second.message !== error.message) error.message += ` ${second.message}`; }
      throw error;
    }
  }

  function setAction(button, label, run) {
    button.hidden = !label;
    button.textContent = label ?? "";
    button.onclick = run;
  }

  // One answer: its icon and tone, a title, a sentence and the one action that leads on. Without an
  // action the way on is another AI. `manage` offers the page's management rows, `other` a second way.
  function showState({ tone = "", icon, title, text, error = null, action = null, run = null, manage = true, other = null }) {
    const changed = element("state-title").textContent !== title;
    element("route-state").dataset.tone = tone;
    element("state-icon").className = `rm-icon rm-icon--${icon}`;
    element("state-title").textContent = title;
    element("state-text").textContent = text;
    nextStep("state-next", error, true);
    setAction(element("state-action"), action, run);
    setAction(element("state-other"), other?.label, other?.run);
    element("state-another").hidden = Boolean(action);
    element("manage-button")?.toggleAttribute("hidden", !manage);
    showPanel("state-panel");
    if (changed) arrive(element("state-title"));
  }

  // A look at n8n that did not work out is the answer on screen, with its next step and Help. When
  // Relmio has read this n8n's networks the person can pick another one, else only another server helps.
  function showProblem(error, again, choices) {
    showState({ tone: "danger", icon: "alert", title: connectStep(error.finding ?? error.code)?.title ?? "Relmio could not check n8n",
      text: error.message, error, action: "Check again", run: again, manage: false, other: choices
        ? { label: "Change n8n", run() { showPanel("selection-panel"); showChoices(document.querySelector("[data-change][aria-controls='n8n-choices']"), true); } }
        : ANOTHER_SERVER });
    globalThis.relmioGuide?.error?.(error);
  }

  for (const name of ["click", "pointerdown", "keydown", "beforeinput", "input", "change", "submit"]) {
    document.addEventListener(name, (event) => {
      if (!state.busy || event.target?.closest?.(GUIDE) || (name === "keydown" && event.key === "Tab")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
  for (const button of document.querySelectorAll("[data-panel]")) {
    button.addEventListener("click", () => showPanel(button.dataset.panel));
  }
  // A fact's Change button opens the choice Relmio made.
  function showChoices(button, open) {
    const choices = element(button.getAttribute("aria-controls"));
    choices.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) choices.querySelector("select, input").focus();
  }
  for (const button of document.querySelectorAll("[data-change]")) {
    button.addEventListener("click", () => showChoices(button, button.getAttribute("aria-expanded") !== "true"));
  }
  for (const button of document.querySelectorAll("[data-copy-from]")) {
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(element(button.dataset.copyFrom).textContent);
        flashCopied(button);
        setMessage("Copied.");
      } catch { showError(new Error("Copy failed. Select the text and copy it yourself.")); }
    });
  }
  return { clearError, perform, send, showError, showProblem, showState };
}
