import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

import {
  bindWizardNavigation,
  flashCopied,
  lostSession,
  readWizardSession,
  relmioEnded,
  takeWizardIntent,
  wizardApiError,
} from "../src/ui/session.js";
import { formatAuthUpdatedAt } from "../src/ui/time.js";
import { siwcErrorFromResponse } from "../src/ui/siwc-controls.js";
import { SESSION, failure, makeEvent } from "./helpers/page-dom.js";
import { siwcAccount, siwcInstallResult } from "./helpers/siwc-wizard.js";
import { ATTEMPT_ID, FINGERPRINT, container, destination, installedAccount, newAccount, openVps, owned, stopped } from "./helpers/vps-page.js";

test("credential timestamps are formatted in the user's local date and time", () => {
  assert.equal(
    formatAuthUpdatedAt("2026-07-28T01:11:01.000Z", {
      locale: "en-US",
      timeZone: "Asia/Manila",
    }),
    "Jul 28, 2026, 9:11:01 AM",
  );
  assert.equal(formatAuthUpdatedAt("not-a-date"), null);
});

test("a wizard API failure keeps what error help reads and nothing else", () => {
  const error = wizardApiError({
    error: "The remote command timed out.", status: 418, code: "vps_step_start", param: "host",
    remoteOutcomeUnknown: true, retryBlocked: true, recovery: "fix-request", upstream: { body: "raw" }, accessToken: "must-not-leak",
  }, 504, "The operation failed.");
  assert.equal(error.message, "The remote command timed out.");
  assert.equal(error.status, 504);
  assert.deepEqual({ ...error }, { status: 504, code: "vps_step_start", param: "host", remoteOutcomeUnknown: true, retryBlocked: true });

  const plain = wizardApiError({ error: 5, code: "x".repeat(129), param: "", remoteOutcomeUnknown: "true", retryBlocked: 1 }, 400, "The operation failed.");
  assert.equal(plain.message, "The operation failed.");
  assert.deepEqual({ ...plain }, { status: 400 });
  assert.notEqual(wizardApiError(null, 502).message, "");

  // The ChatGPT sign-in error keeps the same two flags beside its recovery advice.
  const siwc = siwcErrorFromResponse({ error: "Timed out", remoteOutcomeUnknown: true, retryBlocked: true }, 504);
  assert.equal(siwc.remoteOutcomeUnknown, true);
  assert.equal(siwc.retryBlocked, true);
  assert.equal("remoteOutcomeUnknown" in siwcErrorFromResponse({ error: "Timed out", remoteOutcomeUnknown: "yes" }, 504), false);
});

test("copy feedback marks the button for a moment and a second copy restarts it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const attributes = new Set();
  const button = {
    toggleAttribute(name, on) { if (on) attributes.add(name); else attributes.delete(name); },
    removeAttribute(name) { attributes.delete(name); },
  };
  flashCopied(button);
  assert.equal(attributes.has("data-copied"), true);
  t.mock.timers.tick(1_000);
  flashCopied(button);
  t.mock.timers.tick(1_000);
  assert.equal(attributes.has("data-copied"), true, "the second copy restarts the timer");
  t.mock.timers.tick(800);
  assert.equal(attributes.has("data-copied"), false);
});

test("SIWC request recovery is allowlisted and never returns a provider redirect or credential", () => {
  const error = siwcErrorFromResponse({ error: "Plan request blocked", status: 429,
    recovery: "manage-usage", code: "subscription_sharing_usage_limit_exceeded",
    redirectUrl: "https://untrusted.example", accessToken: "must-not-leak" }, 429);
  assert.equal(error.recovery, "manage-usage");
  assert.equal(error.code, "subscription_sharing_usage_limit_exceeded");
  assert.equal(error.redirectUrl, undefined);
  assert.equal(error.accessToken, undefined);
});

test("wizard session rejects query capabilities and reads only clean-entry history state", () => {
  const sessionToken = "A".repeat(43);
  const replacements = [];
  const browserWindow = {
    history: {
      state: { relmioWizardSession: "B".repeat(43), unrelated: true },
      replaceState(nextState, title, pathname) {
        this.state = nextState;
        replacements.push({ nextState, title, pathname });
      },
    },
    location: {
      hash: "#dashboard-overview",
      pathname: "/local",
      search: `?session=${sessionToken}`,
    },
  };

  assert.equal(readWizardSession(browserWindow), "B".repeat(43));
  assert.deepEqual(browserWindow.history.state, {
    relmioWizardSession: "B".repeat(43),
  });
  assert.deepEqual(JSON.parse(JSON.stringify(replacements.at(-1))), {
    nextState: { relmioWizardSession: "B".repeat(43) },
    title: "",
    pathname: "/local#dashboard-overview",
  });
});

test("wizard session rejects malformed query capabilities and sanitizes history state", () => {
  const sessionToken = "C".repeat(43);

  for (const search of [
    `?session=${sessionToken}&extra=1`,
    `?extra=1&session=${sessionToken}`,
    `?session=${sessionToken.slice(0, 42)}`,
    `?session=${sessionToken}%20`,
    `?session=${"!".repeat(43)}`,
  ]) {
    const browserWindow = {
      history: {
        state: null,
        replaceState(nextState, title, pathname) {
          this.state = nextState;
          assert.equal(title, "");
          assert.equal(pathname, "/assistant");
        },
      },
      location: { hash: "", pathname: "/assistant", search },
    };

    assert.equal(readWizardSession(browserWindow), null, search);
    assert.equal(browserWindow.history.state, null, search);
  }

  const browserWindow = {
    history: {
      state: { relmioWizardSession: sessionToken, unrelated: true },
      replaceState(nextState) {
        this.state = nextState;
      },
    },
    location: { hash: "", pathname: "/", search: "" },
  };
  assert.equal(readWizardSession(browserWindow), sessionToken);
  assert.deepEqual(browserWindow.history.state, {
    relmioWizardSession: sessionToken,
  });

  browserWindow.history.state = { relmioWizardSession: 42 };
  assert.equal(readWizardSession(browserWindow), null);
  assert.equal(browserWindow.history.state, null);
});

test("a wizard link can ask the next page for one view, once, and only by a short name", () => {
  const sessionToken = "I".repeat(43);
  const pushes = [];
  const browserWindow = {
    history: {
      state: null,
      pushState(state, _title, path) { this.state = state; pushes.push([state, path]); },
      replaceState(state) { this.state = state; },
    },
    scrollY: 540, scrollTo(_x, y) { this.scrollY = y; },
    location: { pathname: "/local", hash: "", reload() {} },
  };
  let click;
  const link = { dataset: { wizardIntent: "local-n8n-stack" }, setAttribute() {}, addEventListener(_name, handler) { click = handler; } };
  bindWizardNavigation(link, "/local", sessionToken, browserWindow);
  click({ button: 0, preventDefault() {} });
  assert.equal(browserWindow.scrollY, 0);
  assert.deepEqual(pushes.at(-1), [{ relmioWizardSession: sessionToken, relmioWizardIntent: "local-n8n-stack" }, "/local"]);
  // The next page reads it once; its history entry keeps only the session, so a reload repeats nothing.
  assert.equal(readWizardSession(browserWindow), sessionToken);
  assert.deepEqual(browserWindow.history.state, { relmioWizardSession: sessionToken });
  assert.equal(takeWizardIntent(), "local-n8n-stack");
  assert.equal(takeWizardIntent(), null);
  readWizardSession(browserWindow);
  assert.equal(takeWizardIntent(), null);
  // Anything but a short name never travels, and never arrives.
  link.dataset.wizardIntent = "../hosting?debug=1";
  click({ button: 0, preventDefault() {} });
  assert.deepEqual(pushes.at(-1)[0], { relmioWizardSession: sessionToken });
  browserWindow.history.state = { relmioWizardSession: sessionToken, relmioWizardIntent: "<b>choose</b>" };
  readWizardSession(browserWindow);
  assert.equal(takeWizardIntent(), null);
  // Without a session there is no intent either.
  browserWindow.history.state = { relmioWizardIntent: "choose" };
  assert.equal(readWizardSession(browserWindow), null);
  assert.equal(takeWizardIntent(), null);
});

test("fragment navigation preserves the session across reload and back-forward entries", () => {
  const sessionToken = "H".repeat(43);
  const listeners = new Map();
  const browserWindow = {
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    history: {
      state: { relmioWizardSession: sessionToken },
      replaceState(nextState, title, path) {
        this.state = nextState;
        this.lastReplacement = { nextState, title, path };
      },
    },
    location: { hash: "", pathname: "/local", search: "" },
  };

  assert.equal(readWizardSession(browserWindow), sessionToken);
  assert.equal(typeof listeners.get("hashchange"), "function");

  browserWindow.location.hash = "#dashboard-activity";
  browserWindow.history.state = null;
  listeners.get("hashchange")();
  assert.deepEqual(browserWindow.history.state, {
    relmioWizardSession: sessionToken,
  });
  assert.equal(
    readWizardSession({
      history: browserWindow.history,
      location: browserWindow.location,
    }),
    sessionToken,
  );

  browserWindow.location.hash = "";
  browserWindow.history.state = null;
  listeners.get("hashchange")();
  assert.deepEqual(browserWindow.history.lastReplacement, {
    nextState: { relmioWizardSession: sessionToken },
    title: "",
    path: "/local",
  });
});

test("browser transfer bootstrap clears window.name before exchange and stores only the returned session", async () => {
  const script = await readFile("src/ui/session-bootstrap.js", "utf8");
  const transferId = "T".repeat(43);
  const secret = "S".repeat(43);
  const sessionToken = "W".repeat(43);
  const calls = [];
  const replacements = [];
  let resolveTransfer;
  const browserWindow = {
    name: `relmio-v1.${transferId}.${secret}`,
    location: { hash: "", pathname: "/local", search: "" },
    history: {
      replaceState(nextState, title, path) {
        replacements.push({ nextState, title, path });
      },
    },
  };
  browserWindow.window = browserWindow;
  const context = vm.createContext({
    window: browserWindow,
    fetch: (...args) => {
      assert.equal(browserWindow.name, "");
      calls.push(args);
      return new Promise((resolve) => { resolveTransfer = resolve; });
    },
    JSON,
    Promise,
  });

  vm.runInContext(script, context);
  assert.equal(browserWindow.name, "");
  assert.equal(calls.length, 1);
  browserWindow.location.hash = "#dashboard";
  browserWindow.history.state = null;
  resolveTransfer({
    ok: true,
    async json() { return { sessionToken }; },
  });
  await browserWindow.__relmioWizardSessionReady;
  assert.equal(calls[0][0], "/__relmio/browser/transfer");
  assert.deepEqual(JSON.parse(calls[0][1].body), {
    route: "/local",
    transferId,
    secret,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(replacements.at(-1))), {
    nextState: { relmioWizardSession: sessionToken },
    title: "",
    path: "/local#dashboard",
  });
});

test("browser transfer bootstrap clears malformed window.name without making a request", async () => {
  const script = await readFile("src/ui/session-bootstrap.js", "utf8");
  for (const name of ["", "other", `relmio-v1.${"A".repeat(43)}.short`]) {
    let requests = 0;
    const browserWindow = {
      name,
      location: { hash: "", pathname: "/local", search: "" },
      history: { replaceState() {} },
    };
    browserWindow.window = browserWindow;
    vm.runInContext(script, vm.createContext({
      window: browserWindow,
      fetch: async () => { requests += 1; },
      JSON,
      Promise,
    }));
    assert.equal(browserWindow.name, "");
    await browserWindow.__relmioWizardSessionReady;
    assert.equal(requests, 0);
  }
});

test("history restores the matching wizard document and never resumes a cached credential screen", () => {
  const listeners = new Map();
  let reloads = 0;
  const browserWindow = {
    addEventListener(type, listener) { listeners.set(type, listener); },
    history: {
      state: { relmioWizardSession: "H".repeat(43) },
      replaceState(state) { this.state = state; },
    },
    location: { pathname: "/supergrok-vps", hash: "", reload() { reloads++; } },
  };
  readWizardSession(browserWindow);
  listeners.get("popstate")();
  listeners.get("pageshow")({ persisted: false });
  assert.equal(reloads, 0);
  browserWindow.location.pathname = "/";
  listeners.get("popstate")();
  assert.equal(reloads, 1);
  listeners.get("pageshow")({ persisted: true });
  assert.equal(reloads, 2);
  assert.deepEqual(browserWindow.history.state, { relmioWizardSession: "H".repeat(43) });
});

test("wizard navigation keeps the capability in same-tab history and all link URLs token-free", () => {
  const sessionToken = "D".repeat(43);
  const listeners = new Map();
  const attributes = new Map();
  const link = {
    target: "",
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    setAttribute(name, value) {
      attributes.set(name, value);
    },
  };
  const pushed = [];
  let reloads = 0;
  const browserWindow = {
    history: {
      pushState(nextState, title, pathname) {
        pushed.push({ nextState, title, pathname });
      },
    },
    location: {
      reload() {
        reloads += 1;
      },
    },
  };

  bindWizardNavigation(link, "/local", sessionToken, browserWindow);
  assert.equal(link.getAttribute("href"), "/local");
  assert.doesNotMatch(link.getAttribute("href"), /session|[?]/u);

  let prevented = false;
  listeners.get("click")({
    altKey: false,
    button: 0,
    ctrlKey: false,
    defaultPrevented: false,
    metaKey: false,
    preventDefault() {
      prevented = true;
    },
    shiftKey: false,
  });
  assert.equal(prevented, true);
  assert.deepEqual(pushed, [{
    nextState: { relmioWizardSession: sessionToken },
    title: "",
    pathname: "/local",
  }]);
  assert.equal(reloads, 1);

  for (const override of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ]) {
    prevented = false;
    listeners.get("click")({
      altKey: false,
      button: 0,
      ctrlKey: false,
      defaultPrevented: false,
      metaKey: false,
      preventDefault() {
        prevented = true;
      },
      shiftKey: false,
      ...override,
    });
    assert.equal(prevented, false);
  }
  link.target = "_blank";
  listeners.get("click")({
    altKey: false,
    button: 0,
    ctrlKey: false,
    defaultPrevented: false,
    metaKey: false,
    preventDefault() {
      prevented = true;
    },
    shiftKey: false,
  });
  assert.equal(pushed.length, 1);
  assert.equal(reloads, 1);
});

test("private wizard capability stays out of URLs and persistent browser storage", async () => {
  for (const path of ["src/ui/app.js", "src/ui/assistant.js", "src/ui/session.js"]) {
    const script = await readFile(path, "utf8");
    assert.doesNotMatch(script, /[?]session=/u);
    assert.doesNotMatch(
      script,
      /\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|document\.cookie/u,
    );
  }
});

test("copy success survives the browser clearing event.currentTarget", async () => {
  const app = await readFile("src/ui/app.js", "utf8");
  const functionStart = app.indexOf("function createCopyClickHandler(");
  const functionEnd = app.indexOf("const handleCopyClick", functionStart);

  assert.notEqual(functionStart, -1);
  assert.notEqual(functionEnd, -1);

  const functionSource = app.slice(functionStart, functionEnd).trimEnd();
  const createCopyClickHandler = vm.runInNewContext(
    `${functionSource}; createCopyClickHandler`,
  );
  const button = { dataset: { copyLabel: "Base URL" } };
  const event = { currentTarget: button };
  const calls = [];
  const handler = createCopyClickHandler({
    copyValueFor(copyButton) {
      assert.equal(copyButton, button);
      return "http://n8n-openai-oauth:10531/v1";
    },
    clearError() {
      calls.push("clear-error");
    },
    async copyText(value) {
      calls.push(["copy", value]);
      await Promise.resolve();
    },
    flashCopied(copyButton) {
      calls.push(["flash", copyButton]);
    },
    setMessage(message) {
      calls.push(["message", message]);
    },
    showError(error) {
      calls.push(["error", error.message]);
    },
  });

  const completion = handler(event);
  event.currentTarget = null;
  await completion;

  assert.deepEqual(calls.slice(0, 3), [
    "clear-error",
    ["copy", "http://n8n-openai-oauth:10531/v1"],
    ["flash", button],
  ]);
  assert.equal(calls[3]?.[0], "message");
});

// Everything below runs the real page against a fake server and presses what a person presses.

// Where the page went last, and the view it asked the next page to open.
const opened = (page) => [page.visits.at(-1) ?? null, page.window.history.state.relmioWizardIntent ?? null];
const KEY = siwcInstallResult().clientCredential;
const STATUS = "/api/siwc/vps/status";
const MANAGE = "/api/siwc/vps/manage";
const target = { containerName: "n8n", networkName: "n8n_default" };
const installedId = installedAccount.registrationId;
// A question that a test answers later.
const later = () => Promise.withResolvers();
const busy = (page) => page.document.body.dataset.operationBusy === "true";

test("each pair of answers opens its own setup and asks nothing else", async () => {
  for (const [where, ai, expected] of [
    ["server", "supergrok", ["/supergrok-vps", null]],
    ["server", "local-model", ["/local-model-vps", null]],
    ["computer", "chatgpt", ["/local", "n8n-openai-oauth"]],
    ["computer", "supergrok", ["/local", "n8n-supergrok-oauth"]],
    ["computer", "local-model", ["/local", "n8n-local-model"]],
    ["none", null, ["/local", "local-n8n-stack"]],
  ]) {
    const page = await openVps();
    await page.press(`#question-where [data-where=${where}]`);
    if (ai) await page.press(`#question-ai [data-ai=${ai}]`);
    assert.deepEqual(opened(page), expected, `${where} + ${ai}`);
    assert.equal(page.window.history.state.relmioWizardSession, SESSION, "the session goes along in history, never in a link");
  }
  const page = await openVps();
  await page.press("#question-where [data-where=server]");
  await page.press("#question-ai [data-ai=chatgpt]");
  assert.deepEqual([page.view(), page.focused(), page.visits.length], ["server", "vps-title", 0]);
});

test("Claude asks for an API key or a plan, with its notice in view", async () => {
  for (const [where, expected] of [["server", ["/claude-vps", null]], ["computer", ["/local", "n8n-claude-oauth"]]]) {
    const page = await openVps();
    await page.press(`#question-where [data-where=${where}]`);
    await page.press("#question-ai [data-ai=claude]");
    const key = page.el("claude-key-route");
    assert.match(key.href, /^https:\/\/relmio\.jpfusin\.tech\/docs\/claude-subscription#/u);
    assert.deepEqual([key.target, key.rel], ["_blank", "noopener noreferrer"]);
    assert.match(page.text(), /Unofficial\. Anthropic's rules may forbid this, and it may stop working/u);
    assert.ok(page.document.querySelectorAll("a").some((link) => link.checkVisibility() && link.href.endsWith("#policy-risk")), "the risk is one press away");
    await page.press("Details");
    assert.match(page.text(), /Not affiliated with or endorsed by Anthropic/u);
    await page.press("#vps-claude-start");
    assert.deepEqual(opened(page), expected, where);
  }
});

test("All setups keeps every setup one press away", async () => {
  const setups = {
    "[data-where=server][data-ai=chatgpt]": "server", "[data-where=server][data-ai=claude]": "claude",
    "#vps-supergrok-start": "/supergrok-vps", "#vps-local-model-start": "/local-model-vps",
    "[href='/assistant']": "/assistant", "#hosting-options-link": "/hosting",
    "[data-where=computer][data-ai=chatgpt]": "/local n8n-openai-oauth", "[data-where=computer][data-ai=claude]": "claude",
    "[data-where=computer][data-ai=supergrok]": "/local n8n-supergrok-oauth", "[data-where=computer][data-ai=local-model]": "/local n8n-local-model",
    "[data-where=none]": "/local local-n8n-stack", "#local-endpoint-link": "/local choose", "#saved-accounts-button": "account",
  };
  for (const [control, expected] of Object.entries(setups)) {
    const page = await openVps();
    await page.press("#all-setups-button");
    assert.equal(page.el("setup-all").querySelectorAll("a, button").length, Object.keys(setups).length);
    await page.press(page.el("setup-all").querySelector(control.replace("[href='/assistant']", '[href="/assistant"]')));
    assert.equal(page.visits.length ? opened(page).filter(Boolean).join(" ") : page.view(), expected, control);
  }
});

test("a ChatGPT account saved here is paused or signed out without a server, and Back returns to the list", async () => {
  const page = await openVps();
  await page.press("#all-setups-button");
  await page.press("#saved-accounts-button");
  assert.deepEqual([page.view(), page.step(), page.focused()], ["account", "1", "signin-title"]);
  assert.ok(page.document.querySelectorAll("[data-step-target]").every((step) => step.disabled), "no later step counts as done");
  await page.press("More");
  await page.press('[data-siwc="pause"]');
  assert.deepEqual(page.sent("/api/siwc/plan"), [{ registrationId: siwcAccount.registrationId, enabled: false, expectedGeneration: siwcAccount.generation }]);
  await page.press('[data-siwc="logout"]');
  assert.deepEqual([page.count("/api/siwc/logout"), page.main()], [1, "Sign in again"]);
  await page.press("#back-button");
  assert.equal(page.view(), "all");

  // Signing in there only saves the account. The person goes on, and Back leads the same way back.
  const empty = await openVps({ accounts: [] });
  await empty.press("#all-setups-button");
  await empty.press("#saved-accounts-button");
  await empty.go();
  assert.equal(empty.count("/api/oauth/login"), 1);
  assert.deepEqual([empty.view(), empty.step(), empty.main(), empty.focused()], ["account", "1", "Continue", "signin-title"]);
  await empty.go();
  assert.deepEqual([empty.view(), empty.focused(), empty.error()], ["server", "vps-title", ""]);
  for (const view of ["account", "all", "where"]) {
    await empty.press("#back-button");
    assert.equal(empty.view(), view);
  }

  // With an open connection, what that server needs comes before any plan.
  await empty.reach();
  await empty.press('[data-step-target="1"]');
  await empty.press("#back-button");
  await empty.press("#all-setups-button");
  await empty.press("#saved-accounts-button");
  await empty.go();
  assert.deepEqual([empty.view(), empty.count("/api/plan")], ["found", 0]);
});

test("another page can open the AI question or the server check, and nothing else", async () => {
  for (const [intent, view] of [["server", "ai"], ["server-chatgpt", "server"], ["choose", "where"], [null, "where"]]) {
    assert.equal((await openVps({ intent })).view(), view, intent);
  }
});

test("Back returns to the screen before, and going back drops the approval", async () => {
  const page = await openVps();
  assert.equal(page.shows("#back-button"), false);
  await page.press("#question-where [data-where=server]");
  await page.press("#question-ai [data-ai=claude]");
  for (const view of ["ai", "where"]) {
    await page.press("#back-button");
    assert.equal(page.view(), view);
  }
  await page.review();
  assert.equal(page.focused(), "review-title");
  await page.press("#background-consent");
  page.el("install-images-consent").checked = true;
  assert.equal(page.el("install-button").disabled, false);
  await page.press("#back-button");
  assert.deepEqual([page.view(), page.focused()], ["account", "signin-title"]);
  assert.equal(page.el("install-button").disabled, true);
  await page.go();
  assert.equal(page.view(), "review");
  assert.deepEqual(["background-consent", "install-images-consent"].map((id) => page.el(id).checked), [false, false]);
  assert.equal(page.el("install-button").disabled, true);
  assert.equal(page.count("/api/plan"), 2, "every approval gets a fresh plan");

  // The step track opens earlier steps only.
  const track = () => page.document.querySelectorAll("[data-step-target]").map((step) => !step.disabled);
  assert.deepEqual(track(), [true, true, true, false, false]);
  await page.press('[data-step-target="3"]');
  assert.deepEqual([page.view(), page.focused()], ["found", "n8n-title"]);
  await page.press("#back-button");
  assert.equal(page.view(), "server");
  await page.press("#back-button");
  assert.equal(page.view(), "ai");
  assert.deepEqual(track(), [false, false, false, false, false]);
});

test("every default screen stays short, with one main button and no technical names", async () => {
  // This setup's own names and codes, and the names of n8n's nodes and fields, do not count.
  const count = (page, node) => page.text(node).replace(/OpenAI Chat Model|AI Agent|Basic LLM Chain/gu, "").split(/\s+/u).filter(Boolean).length;
  const check = (page, budget) => {
    const main = page.el("main-content");
    const own = ["#setup-progress-label", "#fingerprint-value", "#review-place", "#review-account", "#n8n-place", "#manage-server-value",
      "#manage-account-value", "#credential-title code", "#credential-title dl"].flatMap((selector) => main.querySelectorAll(selector));
    const words = count(page, main) - own.reduce((sum, node) => sum + count(page, node), 0);
    assert.ok(words <= budget, `${page.view()} has ${words} words:\n${page.text()}`);
    assert.ok((page.main() ?? "").split(" ").length <= 3, page.main());
    assert.ok(page.title().split(" ").length <= 6, page.title());
    assert.doesNotMatch(page.text(),
      /\b(?:sidecar|companion|container|registration|SIWC|attest\w*|owned|staged|runtime|endpoint|bridge|Compose|UID|SSH|loopback)\b/iu);
  };
  const page = await openVps();
  check(page, 50);
  await page.press("#all-setups-button");
  check(page, 50);
  await page.press("#back-button");
  await page.press("#question-where [data-where=server]");
  check(page, 50);
  await page.press("#question-ai [data-ai=claude]");
  check(page, 50);
  await page.press("#back-button");
  await page.press("#question-ai [data-ai=chatgpt]");
  check(page, 50);
  await page.identify();
  check(page, 50);
  await page.press("#fingerprint-confirm");
  check(page, 50);
  await page.type("password", "fixture-password-for-this-server");
  await page.go();
  check(page, 70);
  await page.go();
  check(page, 70);
  await page.go();
  check(page, 70);
  await page.press("#background-consent");
  await page.go();
  check(page, 70);
  // The line about the new key comes on top of the approval's own words.
  check(await resumedReview(), 80);

  for (const installed of [owned(), owned({}, { runtimeUpdateAvailable: true }), owned({ session: "reauthorize" }), owned({ planEnabled: false }),
    stopped, { state: "legacy" }, { state: "staged" }, { state: "updating", registrationId: installedId }]) {
    const other = await openVps({ installed });
    await other.reach();
    check(other, 70);
    await other.press("Manage");
    check(other, 70);
  }
  const signIn = await openVps({ accounts: [] });
  await signIn.reach();
  await signIn.go();
  check(signIn, 50);
});

test("the server form checks the address and who the server is before it takes a password", async () => {
  const page = await openVps();
  await page.press("#question-where [data-where=server]");
  await page.press("#question-ai [data-ai=chatgpt]");
  await page.go();
  assert.deepEqual([page.count("/api/ssh/fingerprint"), page.focused()], [0, "host"]);
  assert.equal(page.el("host").getAttribute("aria-invalid"), "true");
  await page.type("host", "new.example");
  await page.press("More options");
  await page.type("port", "0");
  page.el("server-options").open = false;
  await page.go();
  assert.deepEqual([page.count("/api/ssh/fingerprint"), page.focused()], [0, "port"], "the closed options open for a wrong port");
  await page.type("port", "2222");
  assert.equal(page.el("port").getAttribute("aria-invalid"), null);
  assert.equal(page.el("port").getAttribute("aria-describedby"), "port-hint");
  await page.go();
  assert.deepEqual(page.sent("/api/ssh/fingerprint"), [{ host: "new.example", port: "2222" }]);
  assert.equal(page.focused(), "fingerprint-title", "the question is read before its checkbox");
  assert.equal(page.el("fingerprint-value").textContent, FINGERPRINT);
  const signIn = ["password", "username", "ssh-authentication", "connect-button"].map(page.el);
  assert.ok(signIn.every((control) => control.disabled));
  assert.equal(page.shows("#password"), false);
  await page.press("#fingerprint-confirm");
  assert.ok(signIn.every((control) => !control.disabled));
  assert.deepEqual([page.shows("#password"), page.focused()], [true, "fingerprint-confirm"], "the tick keeps the focus");
  await page.type("password", "typed-too-early");
  await page.press("#fingerprint-confirm");
  assert.ok(signIn.every((control) => control.disabled), "taking the confirmation back locks the sign-in again");
  assert.equal(page.el("password").value, "");
});

test("a typed password is gone once the person leaves the server form", async () => {
  for (const way of ["#back-button", '[data-step-target="1"]']) {
    const page = await openVps();
    await page.press("#question-where [data-where=server]");
    await page.press("#question-ai [data-ai=chatgpt]");
    await page.identify();
    await page.press("#fingerprint-confirm");
    await page.type("password", "typed-but-never-sent");
    await page.press(way);
    assert.deepEqual([page.step(), page.el("password").value, page.count("/api/ssh/connect")], ["1", "", 0], way);
  }
});

test("a field the server rejects is marked, and its mark goes once the person edits it", async () => {
  let refusal = "Hostname is invalid.";
  const page = await openVps({ api: { "POST /api/ssh/fingerprint": () => { throw failure(refusal); } } });
  const field = (id) => [page.el(id).getAttribute("aria-invalid"), page.el(id).getAttribute("aria-describedby")];
  await page.press("#question-where [data-where=server]");
  await page.press("#question-ai [data-ai=chatgpt]");
  await page.identify("bad.example");
  assert.deepEqual(field("host"), ["true", "host-hint global-error-text"]);
  assert.deepEqual([page.error(), page.focused()], ["Server address is invalid.", "global-error"]);
  refusal = "Port is invalid.";
  await page.identify("good.example");
  assert.deepEqual(field("host"), [null, "host-hint"]);
  assert.deepEqual(field("port"), ["true", "port-hint global-error-text"]);
  assert.equal(page.shows("#port"), true, "the marked field is not left in closed options");
  await page.press("#dismiss-error");
  assert.deepEqual([page.error(), page.focused()], ["", "vps-title"]);
});

test("a failed look keeps the connection, so trying again asks for no password", async (t) => {
  for (const path of ["/api/discover", "/api/networks"]) {
    await t.test(path, async () => {
      const page = await openVps();
      const answer = page.routes[`POST ${path}`];
      page.routes[`POST ${path}`] = () => { throw failure("Docker did not answer.", { status: 502 }); };
      await page.reach();
      assert.equal(page.view(), "installed");
      assert.match(page.text(), /Docker did not answer/u);
      page.routes[`POST ${path}`] = answer;
      await page.press("#back-button");
      const password = page.el("password");
      assert.deepEqual([password.value, password.disabled, password.required], ["", true, false]);
      assert.equal(page.shows("#ssh-disconnect"), true);
      await page.go();
      assert.equal(page.view(), "found");
      assert.equal(page.count("/api/ssh/connect"), 1);
      assert.equal(page.count("/api/ssh/fingerprint"), 1);
    });
  }
});

test("changed connection details need a new identity check before another sign-in", async (t) => {
  for (const [field, value] of [["host", "other.example"], ["port", "2222"]]) {
    await t.test(field, async () => {
      const page = await openVps();
      await page.press("#question-where [data-where=server]");
      await page.press("#question-ai [data-ai=chatgpt]");
      const unconnected = page.title();
      await page.connect();
      await page.press("#back-button");
      assert.notEqual(page.title(), unconnected);
      await page.press("More options");
      await page.type(field, value);
      const connect = page.el("connect-button");
      assert.deepEqual([connect.disabled, page.shows(connect), page.el("fingerprint-confirm").checked], [true, false, false]);
      // Even a forced submit signs in nowhere.
      connect.disabled = false;
      connect.click();
      await page.settle();
      assert.match(page.error(), /confirm that this is your server/u);
      assert.equal(page.count("/api/ssh/connect"), 1);
      await page.go();
      assert.equal(page.count("/api/ssh/fingerprint"), 2);
      assert.deepEqual([page.shows("#fingerprint-value"), page.title()], [true, unconnected], "another server's code is never shown as the connected one");
      await page.press("#fingerprint-confirm");
      await page.type("password", "fixture-password-for-the-new-place");
      await page.go();
      assert.equal(String(page.last("/api/ssh/connect")[field]), value);
      assert.equal(page.el("password").value, "");
      assert.equal(page.view(), "found");
    });
  }
});

test("Disconnect ends the server connection and starts the page again", async () => {
  const page = await openVps();
  await page.reach();
  await page.press("#back-button");
  await page.press("#ssh-disconnect");
  assert.deepEqual(page.sent("/api/disconnect"), [{}]);
  assert.deepEqual(page.visits, ["/"]);
});

test("a Disconnect that fails says why in sight and can be pressed again", async () => {
  const page = await openVps({ api: { "POST /api/disconnect": () => { throw failure("Another change is still running.", { status: 409 }); } } });
  await page.reach();
  await page.press("#back-button");
  await page.press("#ssh-disconnect");
  assert.deepEqual([page.error(), page.shows("#global-error"), page.visits], ["Another change is still running.", true, []]);
  assert.equal(page.el("ssh-disconnect").disabled, false);
});

test("an open server connection skips the server form", async () => {
  const page = await openVps();
  await page.reach();
  page.requests.length = 0;
  await page.press('[data-step-target="1"]');
  await page.press("#question-ai [data-ai=chatgpt]");
  assert.equal(page.view(), "found");
  assert.deepEqual([page.count("/api/ssh/fingerprint"), page.count("/api/ssh/connect")], [0, 0]);
});

test("step 3 finds the one n8n and its network by itself, and asks only between several", async () => {
  const worker = container("n8n-worker", { roleHint: "worker" });
  const one = await openVps({ containers: [worker, container("n8n", { recommended: true })] });
  await one.reach();
  assert.equal(one.view(), "found");
  assert.match(one.text(), /n8n on 203\.0\.113\.10/u);
  assert.deepEqual(one.sent(STATUS), [target]);

  const several = await openVps({ containers: [container("n8n", { recommended: true }), container("shop-n8n-1", { composeProject: "shop" })] });
  await several.reach();
  assert.equal(several.view(), "pick");
  assert.deepEqual([several.count("/api/networks"), several.count(STATUS)], [0, 0], "nothing is read before the person picks");
  await several.press(several.el("n8n-tiles").children[1]);
  assert.equal(several.view(), "found");
  assert.deepEqual(several.sent(STATUS), [{ ...target, containerName: "shop-n8n-1" }]);
});

test("another n8n or network is read again, and a failed read leaves no old answer behind", async () => {
  const page = await openVps({ containers: [container("n8n", { recommended: true }), container("n8n-worker", { roleHint: "worker" })],
    installed: ({ networkName }) => networkName === "proxy" ? owned() : { state: "absent" } });
  await page.reach();
  await page.press("#n8n-change");
  await page.type("network-select", "proxy");
  assert.equal(page.main(), "Add another AI", "an answer covers one network only");
  assert.deepEqual(page.last(STATUS), { ...target, networkName: "proxy" });
  await page.press("Manage");
  await page.press("#manage-server > summary");
  await page.press("Change n8n");
  assert.equal(page.focused(), "container-select");
  page.routes["POST /api/networks"] = () => { throw failure("The networks could not be read.", { status: 502 }); };
  await page.type("container-select", "n8n-worker");
  assert.match(page.text(), /The networks could not be read/u);
  assert.equal(page.main(), "Check again");
  assert.equal(page.el("network-select").value, "");
  assert.equal(page.shows("#manage-button"), false);
  await page.press("#change-n8n-button");
  assert.equal(page.shows("#container-select"), true);
});

test("step 3 leads with what the installed connection needs, whatever account is on this computer", async () => {
  for (const [name, installed, action] of [
    ["nothing installed", { state: "absent" }, "Continue"],
    ["an older setup", { state: "legacy" }, "Continue"],
    ["running and current", owned(), "Add another AI"],
    ["an update is ready", owned({}, { runtimeUpdateAvailable: true }), "Update"],
    ["running, but its version could not be compared", owned({}, { runtimeUpdateAvailable: undefined }), "Add another AI"],
    ["the sign-in ended, with an update ready", owned({ session: "reauthorize" }, { runtimeUpdateAvailable: true }), "Refresh sign-in"],
    ["plan use was withdrawn", owned({ planPermission: "not-granted", planEnabled: false }), "Refresh sign-in"],
    ["paused", owned({ planEnabled: false }), "Start"],
    ["stopped", stopped, "Look it up"],
    ["rebuilt by someone else, and its sign-in ended", owned({ session: "reauthorize" }, { runtimeUpdateAvailable: true, rebuilt: true }), "Update"],
    ["rebuilt by someone else, and stopped", { ...stopped, rebuilt: true }, "Update"],
    ["an update did not finish", { state: "updating", registrationId: installedId }, "Finish update"],
    ["an install did not finish", { state: "staged" }, "Repair"],
    ["a migration did not finish", { state: "partial" }, "Repair"],
    ["a transfer did not finish", owned({ ownership: "handoff-pending" }), "Repair"],
  ]) {
    for (const accounts of [[siwcAccount], []]) {
      const page = await openVps({ installed, accounts });
      await page.reach();
      assert.equal(page.main(), action, name);
      assert.equal(page.el("review-button").disabled, action === "Start", `${name}: only starting again needs an approval first`);
      assert.equal(page.shows("#manage-button"), installed.state !== "absent", name);
    }
  }
});

test("a refused look says why, and stops only a setup that has no account yet", async () => {
  const refused = failure("The owned sidecar container changed.", { status: 409 });
  const ready = await openVps({ installed: refused });
  await ready.reach();
  assert.deepEqual([ready.view(), ready.error()], ["found", ""]);
  assert.ok(ready.text().includes(refused.message));
  assert.equal(ready.shows("#manage-button"), true, "what is there stays manageable");
  await ready.go();
  assert.equal(ready.view(), "account", "the server still refuses a second install");

  const empty = await openVps({ installed: refused, accounts: [] });
  await empty.reach();
  await empty.go();
  assert.deepEqual([empty.view(), empty.focused()], ["found", "global-error"]);
  assert.ok(empty.error().includes(refused.message));
  empty.server.installed = { state: "absent" };
  await empty.go();
  assert.deepEqual([empty.view(), empty.main()], ["account", "Continue with ChatGPT"]);
  assert.equal(empty.count("/api/plan"), 0);
});

test("an answer older than the server keeps it is read again before it is used", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const page = await openVps({ installed: owned({}, { runtimeUpdateAvailable: true }) });
  await page.reach();
  now += 5 * 60_000;
  page.server.installed = owned({ session: "reauthorize" });
  await page.go();
  assert.equal(page.count(STATUS), 2);
  assert.deepEqual([page.main(), page.dialog.open], ["Refresh sign-in", false], "the newer answer shows first");
  assert.equal(page.count("/api/siwc/vps/runtime-update/review"), 0);
});

test("a second install that the server refuses shows what is already there", async () => {
  const refuse = () => { throw failure("A ChatGPT plan sidecar is already installed and running here.",
    { status: 409, code: "vps_sidecar_owned", recovery: "review-again" }); };
  const page = await openVps({ api: { "POST /api/plan": refuse } });
  await page.reach();
  await page.go();
  page.server.installed = owned({}, { runtimeUpdateAvailable: true });
  await page.go();
  assert.deepEqual([page.main(), page.error()], ["Update", ""]);

  const unread = await openVps({ api: { "POST /api/plan": refuse } });
  await unread.reach();
  await unread.go();
  unread.server.installed = failure("Docker did not answer.", { status: 502 });
  await unread.go();
  assert.match(unread.error(), /already installed/u, "without a new read the refusal and its help stay");
  assert.equal(unread.shows("#manage-button"), true);
});

test("an update names the server and waits for its own confirmation", async () => {
  const apply = "/api/siwc/vps/runtime-update/apply";
  const page = await openVps({ installed: owned({}, { runtimeUpdateAvailable: true }), accounts: [] });
  const rebuild = page.routes[`POST ${apply}`];
  let working;
  page.routes[`POST ${apply}`] = (body) => { working = page.text(); return rebuild(body); };
  await page.reach();
  await page.go();
  assert.equal(page.dialog.open, true);
  assert.match(page.text(page.dialog), /root@203\.0\.113\.10[^]*can't use ChatGPT/u, "the pause is known before the press");
  await page.cancel();
  assert.deepEqual([page.count(apply), page.main()], [0, "Update"]);
  await page.go();
  await page.confirm();
  assert.match(working, /can't use ChatGPT/u);
  assert.deepEqual(page.sent(apply), [{ reviewId: "update_review_1", confirmed: true }]);
  assert.equal(page.main(), "Add another AI");
  assert.equal(page.count("/api/disconnect"), 0, "the server stays connected");

  page.server.installed = owned({}, { runtimeUpdateAvailable: undefined });
  page.routes["POST /api/siwc/vps/runtime-update/review"] = { rebuildRequired: false, changedFiles: [] };
  await page.press("Manage");
  await page.press("#vps-owner-update > summary");
  await page.press("#vps-owner-update-review");
  assert.deepEqual([page.dialog.open, page.count(apply)], [false, 1], "nothing to rebuild, nothing to approve");
});

test("a connection that someone else rebuilt offers no new sign-in before its update, running or stopped", async () => {
  for (const installed of [owned({ session: "reauthorize" }, { runtimeUpdateAvailable: true, rebuilt: true }), { ...stopped, rebuilt: true }]) {
    const page = await openVps({ installed, accounts: [] });
    await page.reach();
    await page.press("Manage");
    assert.deepEqual([page.shows("#vps-owner-refresh"), page.shows("#vps-owner-update")], [false, true], installed.state);
    await page.press("#back-button");
    await page.go();
    await page.confirm();
    assert.equal(page.count("/api/siwc/vps/runtime-update/apply"), 1, installed.state);
    assert.equal(page.main(), "Add another AI", installed.state);
  }
});

test("a paused connection that someone else rebuilt is updated before it is looked up or started", async () => {
  for (const paused of ["here", "before"]) {
    const page = await openVps({ installed: paused === "here" ? owned({}, { rebuilt: true }) : { ...stopped, rebuilt: true }, accounts: [] });
    page.server.stoppedAccount = { ...installedAccount, planEnabled: false };
    await page.reach();
    if (paused === "here") {
      await accountAction(page, "#vps-owner-disable");
      await page.confirm();
    } else {
      await page.press("Manage");
      await page.press("#vps-siwc-owner > summary");
      assert.match(page.text(), /The sidecar is stopped\. Update Relmio first\./u);
    }
    assert.equal(page.shows("#vps-owner-inspect"), false, paused);
    await page.press("#back-button");
    assert.equal(page.main(), "Update", paused);
    await page.go();
    await page.confirm();
    // The server forgot what it knew about the stopped one, so the page asks to look it up again.
    assert.deepEqual([page.error(), page.main()], ["", "Look it up"], paused);
    await page.go();
    await page.confirm();
    assert.equal(page.main(), "Start", paused);
  }
});

test("a change that fails on the server closes the connection and says why", async () => {
  const page = await openVps({ installed: owned({}, { runtimeUpdateAvailable: true }),
    api: { "POST /api/siwc/vps/runtime-update/apply": () => { throw failure("The rebuild did not finish.", { status: 502 }); } } });
  await page.reach();
  await page.go();
  await page.confirm();
  assert.equal(page.count("/api/disconnect"), 1);
  assert.deepEqual([page.view(), page.focused()], ["server", "global-error"]);
  assert.match(page.error(), /rebuild did not finish/u);
  assert.equal(page.el("password").disabled, true);
});

test("an ended sign-in is renewed in place, without a new app or an account on this computer", async () => {
  const refresh = "/api/siwc/vps/refresh";
  const page = await openVps({ installed: owned({ session: "reauthorize" }), accounts: [] });
  await page.reach();
  await page.go();
  const text = page.text(page.dialog);
  assert.ok(text.includes(installedAccount.email) && text.includes("root@203.0.113.10"), "the dialog names the account and the server");
  assert.equal(page.count(refresh), 0);
  await page.confirm();
  assert.deepEqual(page.sent(refresh), [{ ...target, registrationId: installedId, launchMode: "system-browser", confirmed: true }]);
  assert.equal(page.count("/api/oauth/login"), 0);
  assert.deepEqual([page.dialog.open, page.main()], [false, "Add another AI"]);
});

test("a renewal that was only looked at asks the server nothing and says nothing", async () => {
  const page = await openVps({ installed: owned({ session: "reauthorize" }) });
  await page.reach();
  const said = () => [page.view(), ...["global-message", "vps-owner-status"].map((id) => page.el(id).textContent)];
  for (const open of [() => page.go(), () => accountAction(page, "#vps-owner-refresh")]) {
    await open();
    const before = said();
    page.requests.length = 0;
    await page.cancel();
    assert.deepEqual([page.dialog.open, page.requests, said()], [false, [], before]);
  }
});

test("a renewed sign-in whose result can't be read is not called unchanged", async () => {
  const page = await openVps({ installed: owned({ session: "reauthorize" }) });
  await page.reach();
  await page.go();
  const renew = page.routes["POST /api/siwc/vps/refresh"];
  page.routes["POST /api/siwc/vps/refresh"] = (body) => {
    page.routes[`POST ${STATUS}`] = () => { throw failure("Docker did not answer.", { status: 502 }); };
    return renew(body);
  };
  await page.confirm();
  assert.match(page.text(), /Docker did not answer/u);
  assert.equal(page.shows("#n8n-unchanged"), false);
});

test("a refused renewal stays in its dialog; a lost server goes back to the server form with the reason", async (t) => {
  for (const lost of [false, true]) {
    await t.test(lost ? "lost" : "refused", async () => {
      const page = await openVps({ installed: owned({ session: "reauthorize" }) });
      page.routes["POST /api/siwc/vps/refresh"] = () => {
        if (lost) page.server.connected = null;
        throw failure("The new sign-in was not saved.", { status: 502 });
      };
      await page.reach();
      await page.go();
      await page.confirm();
      assert.equal(page.dialog.open, true);
      assert.match(page.text(page.dialog), /was not saved/u);
      await page.cancel();
      assert.equal(page.view(), lost ? "server" : "installed");
      assert.equal(page.error() !== "", lost);
      if (!lost) assert.equal(page.main(), "Refresh sign-in", "it can be tried again");
    });
  }
});

// Opens the account row in Manage and presses one of its buttons.
async function accountAction(page, button) {
  if (page.view() !== "manage") await page.press("Manage");
  if (!page.shows(button)) await page.press("#vps-siwc-owner > summary");
  await page.press(button);
}

test("Pause, Sign out and Switch account name the server and account and wait for a second press", async () => {
  for (const [button, action, view] of [["#vps-owner-disable", "disable-plan", "manage"], ["#vps-owner-logout", "sign-out", "manage"],
    ["#refresh-vps-chatgpt", "sign-out", "account"]]) {
    const page = await openVps({ installed: owned() });
    await page.reach();
    await accountAction(page, button);
    const text = page.text(page.dialog);
    assert.ok(text.includes("root@203.0.113.10") && text.includes(installedAccount.email), button);
    await page.cancel();
    assert.equal(page.count(MANAGE), 0);
    await accountAction(page, button);
    await page.confirm();
    assert.deepEqual(page.sent(MANAGE), [{ ...target, registrationId: installedId, expectedGeneration: installedAccount.generation,
      action, confirmed: true }]);
    assert.equal(page.view(), view);
    assert.equal(page.count("/api/disconnect"), 0, "the server stays connected");
  }
});

test("Switch account waits until a sign-out that OpenAI did not confirm was read", async () => {
  for (const answer of [{ revocation: "unconfirmed" }, { imagesRevocation: "unconfirmed" }, { imagesRevocation: "unknown" }, { imagesRevocation: "unavailable" }]) {
    const signedOut = async (button) => {
      const page = await openVps({ installed: owned() });
      const manage = page.routes[`POST ${MANAGE}`];
      page.routes[`POST ${MANAGE}`] = (body) => ({ ...manage(body), ...answer });
      await page.reach();
      await accountAction(page, button);
      await page.confirm();
      return page;
    };
    const name = JSON.stringify(answer);
    const warning = (await signedOut("#vps-owner-logout")).el("vps-owner-status").textContent;
    const page = await signedOut("#refresh-vps-chatgpt");
    assert.equal(page.view(), "manage", name);
    assert.ok(page.text().includes(warning), `${name}: the same warning as after Sign out is on the screen`);
    await page.press("#refresh-vps-chatgpt");
    assert.deepEqual([page.view(), page.dialog.open, page.count(MANAGE)], ["account", false, 1], `${name}: the second press goes on`);
  }
});

test("Sign out says what happened to the image sign-in too", async () => {
  const texts = new Set();
  for (const imagesRevocation of ["not-applicable", "confirmed", "unconfirmed", "unknown", "unavailable"]) {
    const page = await openVps({ installed: owned() });
    const manage = page.routes[`POST ${MANAGE}`];
    page.routes[`POST ${MANAGE}`] = (body) => ({ ...manage(body), imagesRevocation });
    await page.reach();
    await accountAction(page, "#vps-owner-logout");
    await page.confirm();
    texts.add(page.el("vps-owner-status").textContent);
  }
  assert.equal(texts.size, 5);
});

test("a paused connection starts again only with background use approved", async () => {
  const page = await openVps({ installed: owned({ planEnabled: false }), accounts: [] });
  await page.reach();
  assert.equal(page.el("review-button").disabled, true);
  await page.press("#vps-owner-background-confirm");
  await page.go();
  assert.deepEqual(page.sent(MANAGE), [{ ...target, registrationId: installedId, expectedGeneration: installedAccount.generation,
    action: "enable-plan", confirmed: true, backgroundConsent: true }]);
  assert.equal(page.main(), "Add another AI");
});

test("a stopped connection is looked up once after a confirmation, then says what it needs", async () => {
  const inspect = "/api/siwc/vps/inspect-stopped";
  for (const [account, accounts, action] of [
    [{}, [], "Start"],
    [{ session: "reauthorize" }, [siwcAccount], "Refresh sign-in"],
    [{ session: "signed-out", planEnabled: false }, [siwcAccount], "Continue"],
    [{ session: "signed-out", planEnabled: false }, [], "Refresh sign-in"],
  ]) {
    const page = await openVps({ installed: stopped, accounts });
    page.server.stoppedAccount = { ...installedAccount, ...account };
    await page.reach();
    await page.go();
    assert.match(page.text(page.dialog), /root@203\.0\.113\.10/u);
    await page.cancel();
    assert.equal(page.count(inspect), 0);
    await page.go();
    await page.confirm();
    assert.deepEqual(page.sent(inspect), [{ ...target, registrationId: installedId, confirmed: true }]);
    assert.equal(page.main(), action, `${account.session} with ${accounts.length} accounts here`);
  }
});

test("a look-up counts only for the same server, n8n, network and account, for a few minutes", async (t) => {
  const elsewhere = (ids) => ({ ...stopped, destination: { ...destination, ...ids } });
  for (const [name, { host = "203.0.113.10", installed = stopped, minutes = 1, action = "disable-plan" }, expected] of [
    ["the same place", {}, "Start"],
    ["another server", { host: "other.example" }, "Look it up"],
    ["another n8n", { installed: elsewhere({ n8nContainerId: "c".repeat(64) }) }, "Look it up"],
    ["another network", { installed: elsewhere({ networkId: "c".repeat(64) }) }, "Look it up"],
    ["another account", { installed: { ...stopped, registrationId: "other_registration_3" } }, "Look it up"],
    ["five minutes later", { minutes: 5 }, "Look it up"],
    ["ten minutes after a sign-out", { action: "sign-out", minutes: 10 }, "Continue"],
    ["fifteen minutes after a sign-out", { action: "sign-out", minutes: 15 }, "Look it up"],
  ]) {
    await t.test(name, async (subtest) => {
      let now = Date.now();
      subtest.mock.method(Date, "now", () => now);
      const page = await openVps({ installed: owned() });
      await page.reach();
      await accountAction(page, action === "sign-out" ? "#vps-owner-logout" : "#vps-owner-disable");
      await page.confirm();
      await page.press("#back-button");
      await page.press("#back-button");
      page.server.installed = installed;
      now += minutes * 60_000;
      await page.connect(host);
      assert.equal(page.main(), expected);
      await page.go().catch(() => {});
      assert.equal(page.count("/api/plan"), 0);
    });
  }
});

test("a signed-out connection moves to another account over the same server connection", async () => {
  const page = await openVps({ installed: owned() });
  await page.reach();
  await accountAction(page, "#refresh-vps-chatgpt");
  await page.confirm();
  assert.equal(page.view(), "account");
  assert.equal(page.count("/api/oauth/login"), 0, "a saved account can be chosen before a new one is added");
  page.server.plan = { replacementRequired: true, oldSessionSignedOut: true, oldHistoryRetained: true, requiresReplacementConsent: true };
  await page.go();
  assert.equal(page.view(), "review");
  assert.equal(page.shows("#vps-replacement-row"), true);
  await page.press("#background-consent");
  assert.equal(page.el("install-button").disabled, true, "the replacement has its own approval");
  assert.equal(page.count("/api/ssh/connect"), 1);
});

test("Manage has a row per topic and shows only what the installed connection can do", async () => {
  const rows = (page) => page.el("manage-rows").children.filter((row) => row.checkVisibility()).map((row) => row.id);
  const running = await openVps({ installed: owned() });
  await running.reach();
  await running.press("Manage");
  assert.deepEqual(rows(running), ["vps-siwc-owner", "vps-owner-update", "manage-usage", "vps-owner-images", "vps-owner-models",
    "manage-repair", "manage-server"]);
  assert.equal(running.main(), null, "nothing here leads the setup on");
  await running.press("#manage-repair > summary");
  await running.press("#manage-server > summary");
  assert.equal(running.el("manage-repair").open, false, "one row is open at a time");
  await running.press("#back-button");
  assert.equal(running.view(), "installed");

  const idle = await openVps({ installed: stopped });
  await idle.reach();
  await idle.press("Manage");
  assert.deepEqual(rows(idle), ["vps-siwc-owner", "manage-repair", "manage-server"]);

  const repair = await openVps({ installed: { state: "staged" } });
  await repair.reach();
  await repair.go();
  assert.deepEqual([repair.view(), repair.el("manage-repair").open], ["manage", true]);
  assert.equal(repair.main(), "Finish the install", "the recovery controls are ready to use");
  assert.equal(repair.focused(), repair.document.activeElement.id);
  assert.equal(repair.document.activeElement.parentElement.id, "manage-repair");
});

test("the account screen has one main button for what the account needs", async () => {
  for (const [name, account, main] of [
    ["ready", {}, "Continue"],
    ["signed out", { session: "signed-out" }, "Sign in again"],
    ["ended", { session: "reauthorize" }, "Sign in again"],
    ["no plan permission", { planPermission: "not-granted", planEnabled: false }, "Allow ChatGPT plan use"],
    ["paused", { planEnabled: false }, "Use ChatGPT plan"],
    ["unfinished setup", { ownership: "handoff-pending" }, "Repair"],
    ["used by another connection", { ownership: "transferred" }, "Sign in here too"],
    ["from another computer", { hostReady: false }, "Use another ChatGPT account"],
  ]) {
    const page = await openVps({ accounts: [{ ...siwcAccount, ...account }] });
    await page.reach();
    await page.go();
    assert.deepEqual([page.view(), page.main()], ["account", main], name);
    assert.equal(page.count("/api/plan"), 0);
  }
  const unchosen = await openVps({ accounts: [siwcAccount, newAccount], selected: null });
  await unchosen.reach();
  await unchosen.go();
  await unchosen.go();
  assert.equal(unchosen.focused(), "vps-siwc-account", "Continue leads to the open choice");
  await unchosen.type("vps-siwc-account", newAccount.registrationId);
  await unchosen.go();
  assert.equal(unchosen.view(), "review");
  assert.ok(unchosen.text().includes(newAccount.email));
});

test("a new plan is used only after its notice was read", async () => {
  const page = await openVps({ accounts: [{ ...siwcAccount, needsPlanWelcome: true }] });
  await page.reach();
  await page.go();
  const notice = page.document.querySelector('[data-siwc="welcome"]');
  assert.equal(notice.open, true);
  assert.equal(page.main(), "Got it");
  notice.close();
  await page.settle();
  assert.equal(page.main(), "Review plan notice", "closing is not reading");
  await page.go();
  await page.go();
  assert.deepEqual([notice.open, page.count("/api/siwc/ack"), page.main()], [false, 1, "Continue"]);
  assert.equal(page.count("/api/plan"), 0);
});

// The account screen without an account, with the tabs this page opens.
async function signInPage({ tab = "open", ...options } = {}) {
  const page = await openVps({ accounts: [], ...options });
  const tabs = [];
  page.window.open = (...args) => {
    const opened = { args, closed: false, opener: {}, close() { this.closed = true; }, location: { replace(url) { opened.url = url; } } };
    tabs.push(opened);
    if (tab === "throws") throw new Error("Popup blocked.");
    return tab === "blocked" ? null : opened;
  };
  await page.reach();
  await page.go();
  assert.equal(page.main(), "Continue with ChatGPT");
  page.requests.length = 0;
  return { page, tabs };
}

function assertSignInIdle(page) {
  assert.equal(busy(page), false);
  assert.equal(page.shows("#operation-progress"), false);
  assert.equal(page.el("setup-steps").getAttribute("aria-busy"), "false");
  assert.deepEqual([page.view(), page.main()], ["account", "Continue with ChatGPT"]);
  assert.equal(page.document.querySelector('[data-siwc="new"]').disabled, false);
  assert.notEqual(page.document.activeElement, page.document.body, "the focus is not lost");
}

test("sign-in reserves its tab during the press, opens the exact attempt there and goes on by itself", async () => {
  const { page, tabs } = await signInPage();
  const start = page.routes["POST /api/oauth/login"];
  let atStart;
  page.routes["POST /api/oauth/login"] = (body) => {
    atStart = { url: tabs[0].url, opener: tabs[0].opener, stop: page.shows("#stop-login-button") };
    return start(body);
  };
  await page.go();
  assert.deepEqual(tabs.map(({ args }) => args), [["about:blank", "_blank"]]);
  assert.deepEqual(atStart, { url: undefined, opener: null, stop: false }, "the opener is cut before anything is sent");
  assert.deepEqual(page.sent("/api/oauth/login"), [{ purpose: "sign-in", launchMode: "same-browser" }]);
  assert.deepEqual([tabs[0].url, tabs[0].closed], [`/__relmio/oauth/launch/${ATTEMPT_ID}`, false]);
  assert.equal(page.view(), "review");
  assert.ok(page.text().includes(newAccount.email));
});

test("a blocked tab falls back to the system browser once", async (t) => {
  for (const tab of ["blocked", "throws"]) {
    await t.test(tab, async () => {
      const { page, tabs } = await signInPage({ tab });
      await page.go();
      assert.equal(tabs.length, 1);
      assert.deepEqual(page.sent("/api/oauth/login"), [{ purpose: "sign-in", launchMode: "system-browser" }]);
      assert.equal(page.view(), "review");
    });
  }
});

test("a tab that closes before ChatGPT opens stops exactly the attempt it was for", async () => {
  const { page, tabs } = await signInPage();
  page.routes["POST /api/oauth/login"] = () => {
    tabs[0].closed = true;
    return { launchMode: "same-browser", attemptId: ATTEMPT_ID };
  };
  await page.go();
  assert.deepEqual(page.sent("/api/oauth/cancel"), [{ attemptId: ATTEMPT_ID }]);
  assert.equal(page.count("/api/oauth/status"), 0);
  assert.match(page.error(), /sign-in tab is unavailable/u);
  assertSignInIdle(page);
});

test("a running sign-in takes one press, can be stopped, and leaves the rest of the page locked", async (t) => {
  const { page, tabs } = await signInPage();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  page.routes["POST /api/oauth/login"] = () => {
    page.server.oauth = { status: "pending", attemptId: ATTEMPT_ID };
    return { launchMode: "same-browser", attemptId: ATTEMPT_ID };
  };
  const button = page.document.querySelector('[data-siwc="new"]');
  await page.go();
  button.click();
  await page.settle();
  assert.deepEqual([page.count("/api/oauth/login"), tabs.length], [1, 1]);
  assert.equal(page.el("setup-steps").getAttribute("aria-busy"), "true");
  assert.equal(page.el("back-button").disabled, true);
  assert.equal(page.el("stop-login-button").disabled, false);
  await page.press("#stop-login-button");
  assert.deepEqual(page.sent("/api/oauth/cancel"), [{ attemptId: ATTEMPT_ID }]);
  t.mock.timers.tick(250);
  await page.settle();
  assertSignInIdle(page);
  assert.equal(page.error(), "", "stopping on purpose is not a failure");
  assert.notEqual(page.el("global-message").textContent, "");
});

test("a sign-in that cannot be stopped safely blocks the next one and says why", async () => {
  const { page } = await signInPage();
  const status = later();
  page.routes["GET /api/oauth/status"] = () => status.promise;
  page.routes["POST /api/oauth/cancel"] = () => { throw failure("Restart Relmio before you sign in again.", { status: 409, retryBlocked: true }); };
  await page.go();
  await page.press("#stop-login-button");
  status.resolve({ status: "cancelled", attemptId: ATTEMPT_ID });
  await page.settle();
  assert.match(page.error(), /Restart Relmio/u);
  await page.press("#dismiss-error");
  await page.go();
  assert.match(page.error(), /Restart Relmio/u);
  assert.equal(page.count("/api/oauth/login"), 1);
});

test("a failed start or a lost answer gives the account screen back", async (t) => {
  for (const [name, path] of [["start", "POST /api/oauth/login"], ["wait", "GET /api/oauth/status"]]) {
    await t.test(name, async () => {
      const { page, tabs } = await signInPage();
      page.routes[path] = () => { throw failure(`The ${name} failed.`, { status: 502 }); };
      await page.go();
      assert.equal(page.error(), `The ${name} failed.`);
      assert.equal(tabs[0].closed, name === "start", "only an unused tab is closed");
      assertSignInIdle(page);
    });
  }
});

test("sign-in waits as long as the server does", async (t) => {
  const { page } = await signInPage();
  t.mock.method(globalThis, "setTimeout", (resume) => setImmediate(resume));
  let polls = 0;
  page.routes["GET /api/oauth/status"] = () => ++polls <= 400 ? { status: "pending", attemptId: ATTEMPT_ID }
    : { status: "error", error: "ChatGPT sign-in expired. Start again.", attemptId: ATTEMPT_ID };
  await page.go();
  while (busy(page)) await page.settle();
  assert.equal(polls, 401);
  assert.match(page.error(), /ChatGPT sign-in expired/u);
  assertSignInIdle(page);
});

test("a sign-in that was still open before a reload goes on without a new attempt", async () => {
  const status = later();
  const answers = [{ status: "pending", attemptId: ATTEMPT_ID }, status.promise];
  const page = await openVps({ api: { "GET /api/oauth/status": () => answers.shift() } });
  assert.deepEqual([page.view(), page.shows("#stop-login-button")], ["account", true]);
  status.resolve({ status: "success", attemptId: ATTEMPT_ID });
  await page.settle();
  assert.equal(page.count("/api/oauth/login"), 0);
  assert.equal(page.view(), "server", "the server comes next");
});

test("a page without its session, or whose Relmio has ended, says so in sight and opens the matching help", async (t) => {
  const helped = [];
  globalThis.relmioGuide = { error: ({ status }) => helped.push(status), clearError() {} };
  t.after(() => { delete globalThis.relmioGuide; });
  const reported = (page) => [page.error(), page.shows("#global-error"), page.focused()];
  const lost = await openVps({ session: null });
  assert.deepEqual(reported(lost), [lostSession().message, true, "global-error"]);
  await lost.press("#question-where [data-where=server]");
  await lost.press("#question-ai [data-ai=chatgpt]");
  assert.deepEqual([...reported(lost), lost.requests], [lostSession().message, true, "global-error", []], "it comes back where the page needs Relmio");

  const end = () => { globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); }; };
  // The look for an open connection has its own request beside those of the page.
  const looking = await openVps();
  await looking.press("#question-where [data-where=server]");
  end();
  await looking.press("#question-ai [data-ai=chatgpt]");
  assert.deepEqual(reported(looking), [relmioEnded().message, true, "global-error"]);
  const asking = await openVps();
  await asking.press("#question-where [data-where=server]");
  await asking.press("#question-ai [data-ai=chatgpt]");
  end();
  await asking.identify();
  assert.deepEqual(reported(asking), [relmioEnded().message, true, "global-error"]);
  assert.deepEqual(helped, [401, 401, 401, 401]);
});

test("a failed start of the page leaves the first question usable", async () => {
  const page = await openVps({ api: { "GET /api/oauth/status": () => { throw failure("Startup status unavailable", { status: 500 }); } } });
  assert.deepEqual([page.view(), page.error()], ["where", "Startup status unavailable"]);
  await page.reach();
  assert.equal(page.view(), "found");
});

// The approval of a setup that stopped partway, reached through Repair.
async function resumedReview() {
  const page = await openVps({ installed: { state: "staged" } });
  page.routes["POST /api/siwc/vps/recovery/review"] = ({ containerName, networkName }) => ({
    ...page.routes["POST /api/plan"]({ containerName, networkName }), resumeRequired: true, staging: { installId: "c".repeat(32), stage: "build" } });
  await page.reach();
  await page.go();
  await page.go();
  assert.equal(page.view(), "review");
  return page;
}

test("only an install that goes on with an earlier one warns that the old key stops working", async () => {
  const fresh = await openVps();
  await fresh.review();
  assert.equal(fresh.shows("#review-new-key"), false);
  assert.equal((await resumedReview()).shows("#review-new-key"), true);
});

test("the promise beside the steps is gone while an approved change runs, and only then", async (t) => {
  const refresh = "/api/siwc/vps/refresh";
  const apply = "/api/siwc/vps/runtime-update/apply";
  const promised = (page) => page.shows("#approval-note");
  for (const [name, installed, path, approve] of [
    ["install", { state: "absent" }, "/api/install", async (page) => { await page.go(); await page.go(); await page.press("#background-consent"); await page.go(); }],
    ["update", owned({}, { runtimeUpdateAvailable: true }), apply, async (page) => { await page.go(); await page.confirm(); }],
    ["pause", owned(), MANAGE, async (page) => { await accountAction(page, "#vps-owner-disable"); await page.confirm(); }],
    ["new sign-in", owned({ session: "reauthorize" }), refresh, async (page) => { await page.go(); await page.confirm(); }],
  ]) {
    for (const fails of [false, true]) {
      await t.test(`${name}${fails ? " that fails" : ""}`, async () => {
        const looking = later();
        const change = later();
        const page = await openVps({ installed });
        const { [`POST ${path}`]: answer, "POST /api/discover": discover } = page.routes;
        page.routes["POST /api/discover"] = async () => { await looking.promise; return discover(); };
        page.routes[`POST ${path}`] = async (body) => {
          await change.promise;
          if (fails) throw failure("The change did not finish.", { status: 502 });
          return answer(body);
        };
        await page.reach();
        assert.deepEqual([busy(page), promised(page)], [true, true], "a look changes nothing");
        looking.resolve();
        await page.settle();
        await approve(page);
        assert.deepEqual([page.count(path), promised(page)], [1, false]);
        change.resolve();
        await page.settle();
        if (page.dialog.open) await page.cancel();
        assert.equal(promised(page), page.step() !== "5");
      });
    }
  }
  await t.test("new sign-in, as long as ChatGPT is open", async () => {
    const page = await openVps({ installed: owned({ session: "reauthorize" }) });
    const signedIn = later();
    const answers = [{ status: "idle" }, signedIn.promise];
    page.routes["GET /api/oauth/status"] = () => answers.shift();
    await page.reach();
    await page.go();
    await page.confirm();
    assert.deepEqual([page.count(refresh), promised(page)], [1, false]);
    page.server.installed = owned();
    signedIn.resolve({ status: "success", attemptId: ATTEMPT_ID });
    await page.settle();
    assert.deepEqual([page.dialog.open, promised(page)], [false, true]);
  });
});

test("the approval names the server and the account, and warns about the stored sign-in and backups", async () => {
  const page = await openVps();
  await page.review();
  const text = page.text();
  assert.ok(text.includes("root@203.0.113.10") && text.includes(siwcAccount.email));
  assert.match(text, /sign-in is stored on this server/u);
  assert.match(text, /Back up your n8n workflows first/u);
  assert.equal(page.shows("#vps-migration-row") || page.shows("#vps-replacement-row"), false);
  await page.press("Details");
  const details = page.text();
  for (const fact of [FINGERPRINT, "n8n_default", "aaaaaaaaaaaa", "bbbbbbbbbbbb", "n8n-openai-oauth", siwcAccount.registrationId.slice(-8),
    "/docker/n8n-openai-oauth/.openai-oauth-operation.lock/buildx"]) assert.ok(details.includes(fact), fact);
  await page.press("Images (optional)");
  assert.match(page.text(), /start Codex sign-in for images on root@203\.0\.113\.10/u);
});

test("a plan for another account, place or build folder never reaches the approval", async (t) => {
  for (const [name, plan] of Object.entries({
    "another build folder": { temporaryBuildStatePath: "/root/.docker/buildx" },
    "another account": { account: newAccount },
    "no exact n8n": { n8nContainerId: "short" },
    "no exact network": { networkId: "short" },
    "a migration without its promise": { migrationRequired: true, requiresMigrationConsent: true },
    "a replacement of a live account": { replacementRequired: true, oldHistoryRetained: true, requiresReplacementConsent: true },
    "no plan reference": { planId: "" },
    "a broken plan reference": { planId: "bad\nplan" },
  })) {
    await t.test(name, async () => {
      const page = await openVps();
      page.server.plan = plan;
      await page.review();
      assert.equal(page.view(), "account");
      assert.notEqual(page.error(), "");
      assert.equal(page.el("install-button").disabled, true);
    });
  }
});

test("Install sends the approved plan once, with every approval it needs", async () => {
  for (const [plan, row, extra] of [
    [{ planId: "opaque plan/with-symbols:+=" }, null, {}],
    [{ migrationRequired: true, legacyResourcesPreserved: true, requiresMigrationConsent: true }, "vps-migration", { migrationConsent: true }],
    [{ replacementRequired: true, oldSessionSignedOut: true, oldHistoryRetained: true, requiresReplacementConsent: true },
      "vps-replacement", { replacementConsent: true }],
  ]) {
    const page = await openVps();
    page.server.plan = plan;
    await page.review();
    const install = page.el("install-button");
    assert.equal(install.disabled, true);
    if (row) await page.press(`#${row}-consent`);
    assert.equal(install.disabled, true, "background use is always approved");
    await page.press("#background-consent");
    assert.equal(install.disabled, false);
    if (row) {
      await page.press(`#${row}-consent`);
      assert.equal(install.disabled, true, row);
      await page.press(`#${row}-consent`);
    }
    await page.go();
    assert.deepEqual(page.sent("/api/install"), [{ ...target, confirmed: true, planId: plan.planId ?? "plan_fixture_1",
      backgroundConsent: true, imagesConsent: false, ...extra }]);
    assert.equal(page.view(), "done");
  }
});

test("a server that changed after the approval gets no installation request", async () => {
  const page = await openVps();
  await page.review();
  await page.press("#background-consent");
  page.server.connected = { ...page.server.connected, generation: 9 };
  await page.go();
  assert.equal(page.count("/api/install"), 0);
  assert.deepEqual([page.view(), page.focused()], ["server", "global-error"]);
  assert.match(page.error(), /authenticated VPS changed/u);
  assert.match(page.el("global-message").textContent, /No installation request was sent/u);
  assert.equal(page.el("background-consent").checked, false);
});

test("a failed install drops the approval and connects again before anything else", async () => {
  const page = await openVps();
  page.routes["POST /api/install"] = () => {
    page.server.connected = null;
    throw failure("The build did not finish.", { status: 502 });
  };
  await page.review();
  await page.press("#background-consent");
  await page.go();
  assert.deepEqual([page.view(), page.focused()], ["server", "global-error"]);
  assert.match(page.error(), /build did not finish/u);
  assert.deepEqual([page.el("install-button").disabled, page.el("background-consent").checked], [true, false]);
  assert.equal(page.shows("#ssh-disconnect"), false, "the server already ended the connection");
  assert.equal(page.el("connect-button").disabled, true);
  await page.go();
  assert.equal(page.count("/api/ssh/fingerprint"), 2);
});

test("Done shows the key in one place, once, and cannot be left backwards", async () => {
  const page = await openVps();
  await page.review();
  await page.press("#background-consent");
  await page.go();
  assert.equal(page.focused(), "done-title");
  assert.equal(page.text().split(KEY).length - 1, 1);
  assert.equal(page.el("result-key").textContent, KEY);
  assert.equal(JSON.stringify(page.window.history.state).includes(KEY), false);
  assert.equal(page.shows("#back-button"), false);
  assert.ok(page.document.querySelectorAll("[data-step-target]").every((step) => step.disabled));
  assert.equal(page.shows("#install-success"), true);
  await page.go();
  assert.deepEqual(page.clipboard, [KEY]);
  await page.press("#result-more > summary");
  await page.press("HTTP Request node");
  await page.press("#copy-http-recipe");
  assert.match(page.clipboard[1], /"model": "listed-model"/u);
  assert.equal(page.clipboard[1].includes(KEY), false, "the recipe asks for the key instead of repeating it");
  await page.press("#setup-another-vps");
  assert.deepEqual(opened(page), ["/", "server"]);
});

test("a setup that needs a check still shows its key, but gives nothing to send a request with", async (t) => {
  for (const [name, result] of Object.entries({
    "the last step failed": { finalizationFailure: { error: "Final journal write failed", recovery: "review-again" } },
    "it may not be running": { runtimeState: "unknown", hostPublication: "unknown", readiness: "unverified" },
  })) {
    await t.test(name, async () => {
      const page = await openVps();
      page.server.result = result;
      await page.review();
      await page.press("#background-consent");
      await page.go();
      assert.ok(page.text().includes(KEY), "the key shows only once, also now");
      assert.equal(page.el("sidecar-ready-content").hasAttribute("data-key-held"), true, "the styles and the guide read this mark");
      assert.match(page.text(), /Do not use it in n8n yet/u);
      assert.equal(page.el("result-plan-badge").hidden, true);
      assert.ok(["result-model-picker", "copy-http-recipe"].every((id) => page.el(id).disabled));
      assert.equal(page.shows("#install-success"), false);
      await page.press("#setup-another-vps");
      assert.deepEqual(opened(page), ["/", "server-chatgpt"], "the way on is a check of this server");
    });
  }
});

const imageLogin = { state: "pending", targetId: "image_target_1", pending: { attemptId: "image_attempt_1", userCode: "ABCD-1234",
  verificationUrl: "https://auth.openai.com/codex/device", expiresAt: "2099-01-01T00:00:00.000Z" } };

async function imagesDone(t, api) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = await openVps({ api });
  page.server.result = { images: imageLogin };
  await page.review();
  await page.press("Details");
  await page.press("Images (optional)");
  await page.press("#install-images-consent");
  await page.press("#background-consent");
  await page.go();
  assert.equal(page.last("/api/install").imagesConsent, true);
  await page.press("#result-images-pending > summary");
  return { page, wait: async (ms = 5_000) => { t.mock.timers.tick(ms); await page.settle(); } };
}

test("Done shows the image code, checks it while the tab is in view and keeps the key", async (t) => {
  const status = "/api/siwc/vps/images/login-status";
  let answer = imageLogin;
  const { page, wait } = await imagesDone(t, { [`POST ${status}`]: () => answer });
  assert.ok(page.text().includes("ABCD-1234"));
  assert.equal(page.el("result-images-link").href, imageLogin.pending.verificationUrl);
  await wait(4_999);
  assert.equal(page.count(status), 0);
  await wait(1);
  assert.deepEqual(page.sent(status), [{ targetId: "image_target_1", attemptId: "image_attempt_1" }]);
  page.document.hidden = true;
  await wait(60_000);
  assert.equal(page.count(status), 1, "a hidden tab sends nothing");
  answer = { state: "signed-in", account: { email: "images@example.test", planType: "plus" } };
  page.document.hidden = false;
  for (let shown = 0; shown < 2; shown += 1) page.document.call({ type: "visibilitychange" });
  await page.settle();
  assert.equal(page.count(status), 2, "one check when the tab comes back");
  assert.match(page.text(), /complete for images@example\.test \(plus\).*gpt-image-2.*not been tested/u);
  assert.equal(page.shows("#result-images-pending"), false);
  assert.equal(page.count("/api/disconnect"), 1, "the server connection was kept only for this");
  assert.equal(page.view(), "done");
  assert.ok(page.text().includes(KEY));
});

test("the image sign-in on Done is cancelled only after a question, and a failed check keeps the key", async (t) => {
  await t.test("cancel", async (subtest) => {
    const { page } = await imagesDone(subtest, { "POST /api/siwc/vps/images/action": { state: "off" } });
    page.window.confirm = () => false;
    await page.press("#result-images-cancel");
    assert.equal(page.count("/api/siwc/vps/images/action"), 0);
    page.window.confirm = () => true;
    await page.press("#result-images-cancel");
    assert.deepEqual(page.sent("/api/siwc/vps/images/action"), [{ targetId: "image_target_1", action: "login-cancel", confirmed: true,
      attemptId: "image_attempt_1" }]);
    assert.match(page.text(), /Image generation is off/u);
    assert.ok(page.view() === "done" && page.text().includes(KEY));
  });
  await t.test("failed check", async (subtest) => {
    const { page, wait } = await imagesDone(subtest, { "POST /api/siwc/vps/images/login-status": () => { throw failure("No answer.", { status: 502 }); } });
    await wait();
    assert.equal(page.shows("#result-images-pending"), false);
    assert.match(page.text(), /could not be checked/u);
    assert.equal(page.count("/api/disconnect"), 1);
    assert.ok(page.view() === "done" && page.text().includes(KEY));
  });
  await t.test("leaving the page", async (subtest) => {
    const { page } = await imagesDone(subtest, {});
    page.window.call({ type: "pagehide" });
    assert.deepEqual(page.requests.at(-1), { path: "/api/disconnect", method: "POST", body: {}, keepalive: true });
  });
});

test("a saved image token is deleted only with its own approval, naming the exact sign-out", async () => {
  const revocationId = "ba374bfe-d045-4747-976b-e8142175c0b4";
  const page = await openVps({ installed: owned(), api: {
    "POST /api/siwc/vps/images/status": { state: "reauthorize", revocation: "unconfirmed", revocationId, targetId: "image_target_1" },
    "POST /api/siwc/vps/images/action": { state: "off", revocation: "confirmed" },
  } });
  await page.reach();
  await page.press("Manage");
  await page.press("#vps-owner-images > summary");
  assert.equal(page.shows("#vps-owner-images-off"), false, "no new sign-in while the old one is open");
  assert.equal(page.el("vps-owner-images-forget").disabled, true);
  await page.press("#vps-owner-images-forget-confirm");
  await page.press("#vps-owner-images-forget");
  assert.deepEqual(page.sent("/api/siwc/vps/images/action"), [{ targetId: "image_target_1", action: "forget-revocation", confirmed: true, revocationId }]);
});

test("images and model checks change only after their own approval, for the named server", async () => {
  const images = "/api/siwc/vps/images";
  const models = "/api/siwc/vps/models";
  const listed = (checksEnabled) => ({ state: "available", checksEnabled, clientVersion: "0.160.0", catalogCheckedAt: "2026-12-23T10:00:00.000Z",
    models: [{ id: "gpt-6-sol", display_name: "GPT-6 Sol", state: "unchecked", listed: true }] });
  for (const [row, confirm, button, status, change, body, answer] of [
    ["images", "images-confirm", "images-start", { state: "off", targetId: "image_target_1" }, `${images}/action`,
      { targetId: "image_target_1", action: "login-start", confirmed: true }, imageLogin],
    ["images", "images-signout-confirm", "images-signout", { state: "signed-in", targetId: "image_target_1" }, `${images}/action`,
      { targetId: "image_target_1", action: "sign-out", confirmed: true }, { state: "off", revocation: "confirmed" }],
    ["models", "models-confirm", "models-on", listed(false), `${models}/checks`, { enabled: true, confirmed: true }, listed(true)],
    ["models", "models-off-confirm", "models-off", listed(true), `${models}/checks`, { enabled: false, confirmed: true }, listed(false)],
  ]) {
    const page = await openVps({ installed: owned(), api: { [`POST ${row === "images" ? images : models}/status`]: status, [`POST ${change}`]: answer } });
    await page.reach();
    await page.press("Manage");
    await page.press(`#vps-owner-${row} > summary`);
    assert.equal(page.el(`vps-owner-${button}`).disabled, true, button);
    if (["images-start", "models-on"].includes(button)) assert.match(page.text(), /I (?:understand|approve).* on root@203\.0\.113\.10/u);
    await page.press(`#vps-owner-${confirm}`);
    assert.equal(page.count(change), 0);
    await page.press(`#vps-owner-${button}`);
    assert.deepEqual(page.sent(change), [body]);
    if (button === "images-start") assert.ok(page.text().includes("ABCD-1234"));
  }
});

test("a preview reads no installed connection and offers no live sign-in", async () => {
  const page = await openVps({ api: { "GET /api/siwc/accounts": { accounts: [], pendingRegistrations: [], selectedRegistrationId: null,
    previewMode: true, previewFixture: "signed-out" } } });
  await page.reach();
  assert.equal(page.count(STATUS), 0);
  await page.go();
  assert.equal(page.view(), "account");
  assert.equal(page.document.querySelector('[data-siwc="new"]').disabled, true);
});

test("a running action locks the step, shows its time and gives everything back", async (t) => {
  const answer = later();
  const page = await openVps({ api: { "POST /api/ssh/fingerprint": () => answer.promise } });
  await page.press("#question-where [data-where=server]");
  await page.press("#question-ai [data-ai=chatgpt]");
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
  await page.identify();
  const [progress, steps, host, back, message] = ["operation-progress", "setup-steps", "host", "back-button", "global-message"].map(page.el);
  const link = page.document.querySelector("header a");
  assert.deepEqual([page.focused(), page.shows(host)], ["operation-progress", false]);
  assert.equal(steps.getAttribute("aria-busy"), "true");
  for (let around = progress; around; around = around.parentElement) {
    assert.equal(around.getAttribute("aria-busy"), null, "the live status is not part of the busy step");
  }
  assert.equal(message.getAttribute("aria-live"), "off");
  assert.deepEqual([host.disabled, host.readOnly, back.disabled], [true, true, true]);
  assert.deepEqual([link.getAttribute("aria-disabled"), link.getAttribute("tabindex")], ["true", "-1"]);
  const summary = page.el("server-options").querySelector("summary");
  for (const [type, key, passes] of [["keydown", "Tab", true], ["keydown", "Enter", false], ["click", "", false], ["pointerdown", "", false],
    ["input", "", false], ["submit", "", false]]) {
    assert.equal(summary.dispatchEvent(makeEvent(type, { key })), passes, `${type} ${key}`);
  }
  const drawn = page.document.createElement("button");
  steps.append(drawn);
  await page.settle();
  assert.equal(drawn.disabled, true, "a control that is drawn meanwhile is locked too");
  t.mock.timers.tick(65_000);
  const elapsed = page.el("operation-progress-elapsed");
  assert.deepEqual([elapsed.textContent, elapsed.getAttribute("datetime")], ["01:05", "PT65S"]);

  answer.resolve({ fingerprint: FINGERPRINT });
  await page.settle();
  assert.deepEqual([steps.getAttribute("aria-busy"), page.shows(progress), message.getAttribute("aria-live")], ["false", false, "polite"]);
  assert.deepEqual([host.disabled, host.readOnly, back.disabled, drawn.disabled], [false, false, false, false]);
  assert.deepEqual([link.getAttribute("aria-disabled"), link.getAttribute("tabindex")], [null, null]);
  assert.equal(page.el("password").disabled, true, "what was off before stays off");
  assert.equal(page.focused(), "fingerprint-title");
});

test("an answer leaves the focus in the guide when the person moved there meanwhile", async () => {
  for (const failed of [false, true]) {
    const answer = later();
    const page = await openVps({ api: { "POST /api/ssh/fingerprint": () => answer.promise } });
    const guide = page.document.createElement("div");
    const tip = page.document.createElement("button");
    guide.className = "rm-guide-layer";
    guide.append(tip);
    page.document.body.append(guide);
    await page.press("#question-where [data-where=server]");
    await page.press("#question-ai [data-ai=chatgpt]");
    await page.identify();
    tip.focus();
    if (failed) answer.reject(failure("No answer.", { status: 502 }));
    else answer.resolve({ fingerprint: FINGERPRINT });
    await page.settle();
    assert.equal(page.error(), failed ? "No answer." : "");
    assert.equal(page.document.activeElement, tip);
  }
});

test("hosting without a server sign-in shows other ways and connects nowhere", async () => {
  const page = await openVps();
  await page.press("#question-where [data-where=server]");
  await page.press("#question-ai [data-ai=chatgpt]");
  await page.type("host", "server.example");
  await page.press("More options");
  await page.type("hosting-provider", "other");
  assert.equal(page.shows("#hosting-alternative"), true);
  assert.deepEqual(["hosting-guide-link", "hosting-local-link"].map((id) => page.el(id).href), ["/hosting", "/local"]);
  for (const button of ["fingerprint-button", "connect-button"].map(page.el)) {
    assert.equal(button.disabled, true);
    // Even a forced press reaches no server.
    button.disabled = false;
    button.click();
  }
  await page.settle();
  assert.deepEqual([page.count("/api/ssh/fingerprint"), page.count("/api/ssh/connect")], [0, 0]);
  assert.equal(page.el("host").value, "server.example");
  await page.type("hosting-provider", "generic");
  assert.equal(page.shows("#hosting-alternative"), false);
  assert.equal(page.el("fingerprint-button").disabled, false);
});

test("a changed address clears the identity check, with what was pasted to compare", async () => {
  const page = await openVps();
  await page.press("#question-where [data-where=server]");
  await page.press("#question-ai [data-ai=chatgpt]");
  await page.identify();
  await page.press("Where do I see it?");
  await page.type("fingerprint-trusted", FINGERPRINT);
  const [confirm, compared] = ["fingerprint-confirm", "fingerprint-compare-status"].map(page.el);
  assert.deepEqual([compared.dataset.tone, confirm.checked], ["success", false], "a match never confirms by itself");
  await page.press(confirm);
  await page.type("host", "other.example");
  assert.deepEqual([confirm.checked, compared.hidden, page.el("fingerprint-box").hidden], [false, true, true]);
  assert.deepEqual(["fingerprint-value", "fingerprint-trusted"].map((id) => page.el(id).textContent + page.el(id).value), ["", ""]);
  assert.equal(page.el("connect-button").disabled, true);
});

test("a server that changes under the same names never reaches the approval", async () => {
  for (const during of [false, true]) {
    const page = await openVps();
    await page.reach();
    await page.go();
    const plan = page.routes["POST /api/plan"];
    const swap = () => {
      page.server.connected = { ...page.server.connected, host: "other.example", fingerprint: `SHA256:${"b".repeat(43)}`, generation: 2 };
    };
    if (during) page.routes["POST /api/plan"] = (body) => { swap(); return plan(body); };
    else swap();
    await page.go();
    assert.equal(page.count("/api/plan"), during ? 1 : 0);
    assert.deepEqual([page.view(), page.focused()], ["server", "global-error"]);
    assert.match(page.error(), /authenticated VPS changed/u);
    assert.equal(page.el("install-button").disabled, true);
  }
});

test("error help reads the status, code and unknown outcome of a failed request", async (t) => {
  const seen = [];
  globalThis.relmioGuide = { error: (error) => seen.push(error), clearError() {} };
  t.after(() => { delete globalThis.relmioGuide; });
  const page = await openVps({ api: { "POST /api/ssh/connect": () => { throw failure("The remote command timed out.",
    { status: 504, code: "vps_step_start", remoteOutcomeUnknown: true }); } } });
  await page.reach();
  assert.equal(page.view(), "server");
  const { message, status, code, remoteOutcomeUnknown } = seen.at(-1);
  assert.deepEqual({ message, status, code, remoteOutcomeUnknown },
    { message: "The remote command timed out.", status: 504, code: "vps_step_start", remoteOutcomeUnknown: true });
});

test("a finished install keeps its key when the server cannot be verified again", async (t) => {
  const lose = (page) => { page.routes["GET /api/ssh/connection"] = () => { throw failure("SSH identity unavailable", { status: 502 }); }; };
  const check = async (page, wait) => {
    assert.ok(page.view() === "done" && page.text().includes(KEY));
    assert.ok(page.el("result-account").textContent.includes(siwcAccount.label));
    assert.match(page.text(), /could not verify the server again.*reconnect/u);
    assert.equal(page.shows("#result-images-pending"), false);
    await wait(60_000);
    assert.deepEqual([page.count("/api/siwc/vps/images/login-status"), page.count("/api/siwc/vps/images/action")], [0, 0]);
  };
  await t.test("right after the install", async (subtest) => {
    subtest.mock.timers.enable({ apis: ["setTimeout"] });
    const page = await openVps();
    page.server.result = { images: imageLogin };
    const install = page.routes["POST /api/install"];
    page.routes["POST /api/install"] = (body) => { lose(page); return install(body); };
    await page.review();
    await page.press("#background-consent");
    await page.go();
    await check(page, async (ms) => { subtest.mock.timers.tick(ms); await page.settle(); });
  });
  await t.test("at the next image check", async (subtest) => {
    const { page, wait } = await imagesDone(subtest, {});
    lose(page);
    await wait();
    await check(page, wait);
  });
  await t.test("on cancel", async (subtest) => {
    const { page, wait } = await imagesDone(subtest, {});
    lose(page);
    await page.press("#result-images-cancel");
    await check(page, wait);
  });
});
