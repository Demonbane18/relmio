import assert from "node:assert/strict";
import test from "node:test";

import { chatgptAccount, dashboard, failure, installed, KEY, manageLocal, n8nFound, openLocal, planFor } from "./helpers/local-page.js";

const EXPIRED = chatgptAccount({ session: "reauthorize", planEnabled: false });

test("the page shows nothing from an inventory that breaks the contract", async () => {
  const good = () => dashboard({ ...installed.stack(), ...installed.chatgpt(), ...installed.claude(), ...installed.grok() });
  const service = (snapshot, target) => snapshot.services.find((item) => item.target === target);
  for (const [name, breakIt] of Object.entries({
    "an unknown service": (snapshot) => { snapshot.services[0].target = "xai-inference"; },
    "provider profiles": (snapshot) => { snapshot.providers[2].profiles = []; },
    "a provider state": (snapshot) => { snapshot.providers[2].readiness = "selected"; },
    "an unlisted action": (snapshot) => { service(snapshot, "n8n-supergrok-oauth").actions[0] = "replace-api-key"; },
    "removal of a protected archive": (snapshot) => { Object.assign(service(snapshot, "n8n-openai-oauth").snapshot, { canRemove: false, removalBlockedReason: "legacy-archive" }); },
    "a secret": (snapshot) => { service(snapshot, "n8n-claude-oauth").snapshot.clientCredential = "secret"; },
    "a Fable model": (snapshot) => { service(snapshot, "n8n-claude-oauth").snapshot.models = ["claude-fable-5"]; },
    "a raw approval date": (snapshot) => { service(snapshot, "n8n-claude-oauth").snapshot.expiresAt = "soon"; },
    "free text as a reason": (snapshot) => { service(snapshot, "n8n-openai-oauth").snapshot.securityRebuild = ["untrusted-status-text"]; },
    "a n8n address elsewhere": (snapshot) => { Object.assign(service(snapshot, "local-n8n-stack").snapshot, { localUrl: "http://evil.example" }); },
    "revealable secrets": (snapshot) => { snapshot.auth.secretsRevealable = true; },
    "a n8n address that differs": (snapshot) => { service(snapshot, "local-n8n-stack").snapshot.endpoints.n8nLocal = "http://localhost:6000"; },
    "the retired ngrok inspector": (snapshot) => { service(snapshot, "local-n8n-stack").snapshot.endpoints.ngrokInspector = "http://127.0.0.1:4041/"; },
    "an update that is not true or false": (snapshot) => { service(snapshot, "local-n8n-stack").snapshot.n8nUpdateAvailable = "yes"; },
  })) {
    const snapshot = good();
    breakIt(snapshot);
    const page = await openLocal({ api: { "GET /api/local/dashboard": snapshot } });
    assert.equal(page.document.querySelectorAll("[data-connection]").length, 0, name);
    assert.match(page.el("global-error-text").textContent, /could not check this computer\. Check again/u, name);
    assert.equal(page.focused(), "global-error", "a blocking error takes focus");
  }
  // Older servers name the n8n address another way.
  const older = good();
  const { snapshot: stack } = service(older, "local-n8n-stack");
  delete stack.localUrl;
  stack.endpoints.n8nLocal = "http://127.0.0.1:5679/";
  for (const snapshot of [good(), older]) {
    const page = await openLocal({ api: { "GET /api/local/dashboard": snapshot } });
    assert.equal(page.document.querySelectorAll("[data-connection]").length, 4);
    assert.equal(page.button("Open n8n").href, "http://localhost:5679");
  }
});

test("a page without its Relmio says so in sight, with help for a new one", async () => {
  const seen = [];
  globalThis.relmioGuide = { error: (error) => seen.push(error), clearError() {} };
  const linkless = await openLocal({ session: null });
  assert.equal(linkless.requests.length, 0, "without the private link nothing is asked");
  const page = await openLocal({ api: { "GET /api/local/dashboard": dashboard(installed.chatgpt()) } });
  const answer = page.routes["POST /api/local/discard"];
  delete page.routes["POST /api/local/discard"];
  await page.press("Check again");
  const silent = page.el("global-error-text").textContent;
  // A new Relmio at the same address does not know this page, and its own answer says that better.
  page.routes["POST /api/local/discard"] = failure("This page lost its link to Relmio. Close it, then open Relmio again.", { status: 401 });
  await page.press("Check again");
  delete globalThis.relmioGuide;
  assert.match(linkless.text(), /This page lost its link to Relmio/u, "the visible page says it");
  assert.match(silent, /Relmio does not answer/u);
  assert.match(page.el("global-error-text").textContent, /This page lost its link to Relmio/u);
  assert.deepEqual(seen.map(({ status }) => status), [401, 401, 401], "the help for a lost page has the steps");
  assert.ok(page.document.querySelectorAll("[data-dashboard-action]").every((button) => button.disabled), "the last known state stays, without actions");
  page.routes["POST /api/local/discard"] = answer;
  await page.press("Check again");
  assert.equal(page.shows("#global-error"), false);
});

test("the note about approval steps aside from an approval until that change has ended", async () => {
  const note = "#approval-note";
  const answers = [];
  const wait = () => new Promise((resolve) => answers.push(resolve));
  const page = await openLocal({ intent: "xai-grok-build", api: { "POST /api/local/plan": (body) => planFor(body), "POST /api/local/install": wait } });
  assert.equal(page.shows(note), true);
  await page.press("Install");
  assert.equal(page.shows(note), false);
  answers.pop()(Object.assign(new Error("Docker stopped."), { status: 500 }));
  await page.settle();
  assert.equal(page.title(), "The install did not finish");
  assert.equal(page.shows(note), true);

  // A new key has no question of its own: the press is the approval.
  const rotated = await rotation({ [`POST ${ROTATE}/activate`]: wait });
  assert.equal(rotated.shows(note), true);
  await rotated.press("Make a new key");
  assert.equal(rotated.shows(note), false);
  answers.pop()({ target: "codex-chat", deploymentMode: "updated" });
  await rotated.settle();
  assert.equal(rotated.shows(note), true);

  // What goes on after its answer keeps the note away on every view, also after a reload.
  const updating = { "local-n8n-stack": { managed: true, state: "partial", update: "running", actions: ["upgrade-status"] } };
  const running = await openLocal({ api: { "GET /api/local/dashboard": dashboard(updating), "GET /api/local/n8n/stack/upgrade/status": { pending: true, phase: "stopping", backups: [] } } });
  assert.deepEqual([running.view(), running.shows(note)], ["stack-update", false]);
  await running.press("Home");
  assert.deepEqual([running.view(), running.shows(note)], ["dashboard-overview", false]);
  running.routes["GET /api/local/dashboard"] = dashboard(installed.stack());
  await running.press("Check again");
  assert.equal(running.shows(note), true);
  const loading = await openLocal({ api: { "GET /api/local/dashboard": dashboard(installed.model({ model: { state: "downloading", id: "qwen3:0.6b", digest: null } })) } });
  assert.equal(loading.shows(note), false);
});

test("a check older than five minutes locks every action until the next one", async () => {
  const services = { ...installed.chatgpt({ account: EXPIRED }), ...installed.stack() };
  const page = await openLocal({ api: { "GET /api/local/dashboard": dashboard(services, { generatedAt: new Date(Date.now() - 6 * 60_000).toISOString() }) } });
  assert.ok(page.document.querySelectorAll("[data-dashboard-action]").every((button) => button.disabled));
  assert.match(page.text(), /Last checked[\s\S]*Check again before you change anything/u);
  assert.match(page.text(), /Docker was running/u);
  assert.ok(page.button("Check again").classList.contains("rm-button--primary"));
  page.routes["GET /api/local/dashboard"] = () => dashboard(services);
  await page.press("Check again");
  assert.ok(page.document.querySelectorAll("[data-dashboard-action]").every((button) => !button.disabled));
});

test("a fresh check rests its actions by itself once it gets old", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const page = await openLocal({ api: { "GET /api/local/dashboard": dashboard(installed.chatgpt()) } });
  assert.equal(page.button("Manage ChatGPT").disabled, false);
  t.mock.timers.tick(5 * 60_000 + 2);
  await page.settle();
  assert.equal(page.el("dashboard-services").querySelector("button").disabled, true);
});

test("Check again drops what a setup left, runs once, and keeps the person's place", async () => {
  const page = await openLocal({ api: { "GET /api/local/dashboard": dashboard(installed.chatgpt()) } });
  page.button("Manage ChatGPT").focus();
  const waiting = [];
  page.routes["POST /api/local/discard"] = () => new Promise((resolve) => waiting.push(resolve));
  const before = page.requests.length;
  page.el("dashboard-refresh").click();
  page.el("dashboard-refresh").click();
  await page.settle();
  assert.equal(page.requests.length, before + 1, "a second press starts nothing");
  assert.equal(page.el("dashboard-refresh").getAttribute("aria-busy"), "true");
  waiting.pop()({ discarded: true });
  await page.settle();
  assert.deepEqual(page.requests.slice(before).map(({ path }) => path), ["/api/local/discard", "/api/local/dashboard"]);
  assert.equal(page.el("dashboard-refresh").getAttribute("aria-busy"), "false");
  assert.equal(page.focused(), "Manage ChatGPT");

  page.routes["POST /api/local/discard"] = failure("The local Relmio wizard is not reachable.");
  await page.press("Check again");
  assert.equal(page.shows("#global-error"), true);
  assert.ok(page.document.querySelectorAll("[data-dashboard-action]").every((button) => button.disabled), "the last known state stays, without actions");
});

test("an answer that arrives after a setup opened changes nothing", async () => {
  const answers = [];
  const page = await openLocal({ api: { "GET /api/local/dashboard": () => new Promise((resolve) => answers.push(resolve)),
    "GET /api/local/n8n/discover": { containers: [n8nFound()] }, "POST /api/local/plan": (body) => planFor(body) } });
  await page.press("Add an AI");
  await page.press("[data-target=n8n-supergrok-oauth]");
  assert.equal(page.title(), "Ready to install");
  answers[0](dashboard(installed.chatgpt()));
  await page.settle();
  assert.equal(page.title(), "Ready to install");
});

const ROTATE = "/api/local/client-credential";
const staged = { target: "codex-chat", rotationId: "rotation_1", clientCredential: KEY, credentialShownOnce: true, deploymentMode: "staged" };

const rotation = async (api) => {
  const page = await manageLocal(installed.codexChat(), "Codex Chat Adapter", { [`POST ${ROTATE}/rotate`]: staged, [`POST ${ROTATE}/activate`]: { target: "codex-chat", deploymentMode: "updated" }, ...api });
  await page.openRow("Relmio key");
  return page;
};

test("a new key is on the screen before the old one stops", async () => {
  const seen = [];
  const page = await rotation({ [`POST ${ROTATE}/activate`]: () => {
    seen.push([page.shows("#rotated-credential"), page.el("rotated-credential").textContent === KEY, page.shows("Copy key")]);
    return { target: "codex-chat", deploymentMode: "updated" };
  } });
  await page.press("Make a new key");
  assert.deepEqual(seen, [[true, true, true]]);
  assert.deepEqual(page.sent(`${ROTATE}/activate`), [{ rotationId: "rotation_1", clientCredential: KEY }]);
  assert.match(page.text(), /new key works and the old one does not/u);
  assert.equal(page.document.activeElement.getAttribute("data-copy-target"), "rotated-credential");
  await page.press("Copy key");
  assert.deepEqual(page.clipboard, [KEY]);
  page.routes["GET /api/local/dashboard"] = dashboard(installed.codexChat());
  await page.press("Back");
  assert.equal(page.document.documentElement.textContent.includes(KEY), false, "leaving forgets the key");
});

test("the navigation leaves a connection like Back does, with one fresh check and nothing kept", async () => {
  for (const [link, title] of [["Home", "On this computer"], ["Usage", "Usage"], ["Activity", "Activity"]]) {
    const page = await rotation();
    await page.press("Make a new key");
    const before = page.requests.length;
    await page.press(link);
    assert.equal(page.title(), title);
    assert.equal(page.document.documentElement.textContent.includes(KEY), false);
    assert.deepEqual(page.requests.slice(before).map(({ path }) => path), ["/api/local/discard", "/api/local/dashboard"]);
  }
});

test("a key that was not shown or not confirmed never replaces the old one silently", async (t) => {
  const hidden = await rotation();
  t.mock.method(hidden.el("rotated-credential"), "getClientRects", () => []);
  await hidden.press("Make a new key");
  assert.equal(hidden.count(`${ROTATE}/activate`), 0);
  assert.match(hidden.el("global-error-text").textContent, /old key still works/u);
  assert.equal(hidden.document.documentElement.textContent.includes(KEY), false);

  for (const answer of [failure("Docker timed out.", { status: 500 }), { target: "codex-chat", deploymentMode: "staged" }]) {
    const page = await rotation({ [`POST ${ROTATE}/activate`]: answer });
    await page.press("Make a new key");
    assert.match(page.text(), /could not confirm this key\. Keep the old one/u);
    assert.equal(page.el("rotated-credential").textContent, KEY, "the shown key stays to be saved");
  }
  for (const change of [{ clientCredential: "short" }, { credentialShownOnce: false }, { deploymentMode: "updated" }]) {
    const page = await rotation({ [`POST ${ROTATE}/rotate`]: { ...staged, ...change } });
    await page.press("Make a new key");
    assert.equal(page.count(`${ROTATE}/activate`), 0);
    assert.equal(page.shows("#rotated-credential"), false);
  }
});
