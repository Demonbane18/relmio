import { CONNECT_CODES } from "../domain/connect-codes.js";
import { HOSTING_PROVIDERS } from "../domain/hosting-providers.js";

// A page without its session, or whose Relmio has ended, can only be closed. The guide's help for
// status 401 lists the ways to open a new one.
const endedPage = (message) => Object.assign(new Error(message), { status: 401 });
export const lostSession = () => endedPage("This page lost its link to Relmio. Close it, then open Relmio again.");
export const relmioEnded = () => endedPage("Relmio does not answer. Open it again and go on in the new page.");

const WIZARD_SESSION_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const WIZARD_ROUTES = new Set(["/", "/assistant", "/local", "/supergrok-vps", "/claude-vps", "/local-model-vps", "/hosting"]);
// A short name for the view a wizard link asks the next page to open first,
// such as "choose" or a setup id. The page checks it against its own choices.
const WIZARD_INTENT_PATTERN = /^[a-z0-9-]{1,48}$/u;
const fragmentSessionWindows = new WeakSet();
let wizardIntent = null;

const pendingBrowserTransfer = globalThis.__relmioWizardSessionReady;
if (pendingBrowserTransfer && typeof pendingBrowserTransfer.then === "function") {
  try { await pendingBrowserTransfer; } catch { /* The bootstrap fails closed. */ }
  try { delete globalThis.__relmioWizardSessionReady; } catch {
    globalThis.__relmioWizardSessionReady = null;
  }
}

function validWizardSession(value) {
  return typeof value === "string" && WIZARD_SESSION_PATTERN.test(value);
}

function cleanWizardLocation(location) {
  return `${location.pathname}${location.hash ?? ""}`;
}

function preserveFragmentSession(browserWindow, session) {
  if (
    !validWizardSession(session) ||
    !browserWindow ||
    (typeof browserWindow !== "object" && typeof browserWindow !== "function") ||
    typeof browserWindow.addEventListener !== "function" ||
    fragmentSessionWindows.has(browserWindow)
  ) return;

  fragmentSessionWindows.add(browserWindow);
  const documentPath = browserWindow.location.pathname;
  // Navigation carries the private capability through history before reloading.
  // Back/Forward can restore that same-document entry with the old route's DOM.
  browserWindow.addEventListener("popstate", () => {
    if (browserWindow.location.pathname !== documentPath) {
      browserWindow.location.reload();
    }
  });
  browserWindow.addEventListener("pageshow", (event) => {
    if (event.persisted) browserWindow.location.reload();
  });
  browserWindow.addEventListener("hashchange", () => {
    browserWindow.history.replaceState(
      { relmioWizardSession: session },
      "",
      cleanWizardLocation(browserWindow.location),
    );
  });
}

export function readWizardSession(browserWindow = window) {
  const { history, location } = browserWindow;
  const historySession = validWizardSession(
    history.state?.relmioWizardSession,
  )
    ? history.state.relmioWizardSession
    : null;
  const session = historySession;
  const cleanLocation = cleanWizardLocation(location);
  // The intent is read here once. The history state below keeps only the
  // session, so a reload or Back never repeats it.
  const intent = history.state?.relmioWizardIntent;
  wizardIntent = session && typeof intent === "string" && WIZARD_INTENT_PATTERN.test(intent) ? intent : null;

  history.replaceState(
    session ? { relmioWizardSession: session } : null,
    "",
    cleanLocation,
  );
  preserveFragmentSession(browserWindow, session);
  return session;
}

// The view the wizard link that opened this page asked for, given once.
export function takeWizardIntent() {
  const intent = wizardIntent;
  wizardIntent = null;
  return intent;
}

export function bindWizardNavigation(
  link,
  path,
  session,
  browserWindow = window,
) {
  if (!link?.setAttribute || !link?.addEventListener) {
    throw new TypeError("A wizard navigation link is required.");
  }
  if (!WIZARD_ROUTES.has(path)) {
    throw new TypeError("The wizard navigation route is invalid.");
  }

  link.setAttribute("href", path);
  link.addEventListener("click", (event) => {
    const target = link.getAttribute?.("target") || link.target;
    const modified =
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey;

    if (
      event.defaultPrevented ||
      modified ||
      (target && target.toLowerCase() !== "_self") ||
      !validWizardSession(session)
    ) {
      return;
    }

    event.preventDefault();
    // A link may name the view the next page should open first.
    const intent = link.dataset?.wizardIntent;
    browserWindow.history.pushState(
      { relmioWizardSession: session, ...(WIZARD_INTENT_PATTERN.test(intent ?? "") ? { relmioWizardIntent: intent } : {}) },
      "",
      path,
    );
    browserWindow.history.scrollRestoration = "manual";
    browserWindow.scrollTo?.(0, 0);
    browserWindow.location.reload();
  });
}

// The failure a wizard API reported, with the fields error help reads. `recovery`
// is left out on purpose: that table is ChatGPT sign-in advice.
export function wizardApiError(result, status, fallback = "The operation could not be completed.") {
  const error = new Error(typeof result?.error === "string" && result.error ? result.error : fallback);
  error.status = status;
  for (const key of ["code", "param"]) {
    if (typeof result?.[key] === "string" && result[key] && result[key].length <= 128) error[key] = result[key];
  }
  for (const flag of ["remoteOutcomeUnknown", "retryBlocked"]) {
    if (result?.[flag] === true) error[flag] = true;
  }
  return error;
}

const copiedTimers = new WeakMap();

// Copy feedback: marks the button with data-copied for a moment, and the kit
// shows a check. The accessible name never changes; the caller announces the
// copy through its polite status line.
export function flashCopied(button) {
  button.toggleAttribute("data-copy-feedback", true);
  button.toggleAttribute("data-copied", true);
  clearTimeout(copiedTimers.get(button));
  copiedTimers.set(button, setTimeout(() => button.removeAttribute("data-copied"), 1_800));
}

// Called only by a verified install result, never by a Ready/status renderer.
// CSS owns the motion; leaving early cancels it rather than replaying it later.
export function showInstallSuccess(mark) {
  mark.hidden = false;
  mark.classList.add("rm-install-success");
  const settled = () => {
    mark.classList.remove("rm-install-success");
    mark.removeEventListener("animationend", settled);
    mark.removeEventListener("animationcancel", settled);
  };
  mark.addEventListener("animationend", settled);
  mark.addEventListener("animationcancel", settled);
  globalThis.relmioGuide?.installed?.();
}

// Runs a poll tick now, or once when the tab is shown again if it is hidden,
// so a background tab sends no requests.
export function whenVisible(tick, page = document) {
  if (!page.hidden) {
    tick();
    return;
  }
  page.addEventListener("visibilitychange", function shown() {
    if (page.hidden) return;
    page.removeEventListener("visibilitychange", shown);
    tick();
  });
}

// Connect facts the setup guide and Help read from <body>, as closed lists. A
// value outside its list, or null, removes the attribute, so no name, host,
// version number or other free text ever reaches the guide.
const CONNECT_FACTS = Object.freeze({
  connect: ["guideConnect", new Set(Object.keys(CONNECT_CODES).filter((code) => /^[a-z0-9_]{1,48}$/u.test(code)))],
  n8nLine: ["guideN8nLine", new Set(["1", "2-legacy", "2.50", "3-early", "3", "unknown"])],
  recipe: ["guideRecipe", new Set(["openai-credential", "custom-endpoint"])],
  platform: ["guidePlatform", new Set(["hostinger-n8n-template", "n8n-official-compose", "digitalocean-1click", "coolify",
    "dokploy", "easypanel", "caprover", "portainer", "casaos", "umbrel", "plain-docker-run", "compose-other", "swarm-other",
    "rootless-docker", "podman", "kubernetes", "native-n8n", "unknown"])],
  queue: ["guideQueue", new Set(["single", "queue-ok", "queue-split", "queue-remote", "queue-unknown"])],
  hosting: ["guideHosting", new Set(HOSTING_PROVIDERS.map(({ id }) => id))],
});

export function publishConnectFacts(facts, body = globalThis.document?.body) {
  if (!body?.dataset || !facts || typeof facts !== "object") return;
  for (const [key, value] of Object.entries(facts)) {
    if (!Object.hasOwn(CONNECT_FACTS, key)) continue;
    const [attribute, values] = CONNECT_FACTS[key];
    if (typeof value === "string" && values.has(value)) body.dataset[attribute] = value;
    else delete body.dataset[attribute];
  }
}
