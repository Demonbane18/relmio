import assert from "node:assert/strict";
import test from "node:test";

import { ATTEMPT, chatgpt, chatgptAccount, dashboard, failure, installed, installResult, KEY, modelStatus, n8nFound, newN8nResult,
  openLocal, planFor, relmioN8n } from "./helpers/local-page.js";

const CHATGPT = "n8n-openai-oauth";
const discovery = (...containers) => ({ "GET /api/local/n8n/discover": { containers } });
const plan = (changes) => ({ "POST /api/local/plan": (body) => planFor(body, changes) });
// A page on "Ready to install" for a ChatGPT setup beside one n8n.
const readyChatgpt = async ({ api = {}, changes, ...options } = {}) => {
  const page = await openLocal({ intent: CHATGPT, ...options, api: { ...chatgpt().routes, ...discovery(n8nFound()), ...plan(changes), ...api } });
  await page.press("Continue");
  assert.equal(page.title(), "Ready to install");
  return page;
};
const install = (page) => page.last("/api/local/install");

test("without Docker the page asks for it, looks again every five seconds and goes on by itself", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let docker = { dockerAvailable: false };
  const page = await openLocal({ intent: "local-n8n-stack", api: { "GET /api/local/dashboard": () => dashboard({}, { docker: docker.dockerAvailable }),
    "GET /api/local/docker/status": () => docker, ...plan() } });
  assert.equal(page.title(), "Start Docker first");
  const link = page.button("Get Docker");
  assert.deepEqual([link.href, link.target, link.rel], ["https://docs.docker.com/get-started/get-docker/", "_blank", "noopener noreferrer"]);
  assert.equal(page.shows("#setup-progress"), false);

  t.mock.timers.tick(5_000);
  await page.settle();
  const checks = page.count("/api/local/docker/status");
  assert.equal(page.title(), "Start Docker first");
  // A hidden tab waits until it shows again.
  page.document.hidden = true;
  t.mock.timers.tick(5_000);
  await page.settle();
  assert.equal(page.count("/api/local/docker/status"), checks);
  page.document.hidden = false;

  page.routes["GET /api/local/docker/status"] = failure("The wizard did not answer.", { status: 500 });
  t.mock.timers.tick(5_000);
  await page.settle();
  assert.equal(page.shows("#global-error"), false, "a check in the background does not interrupt");
  await page.press("Check again");
  assert.equal(page.el("global-error-text").textContent, "The wizard did not answer.");
  page.routes["GET /api/local/docker/status"] = () => docker;

  docker = { dockerAvailable: false, dockerContextUnsupported: true };
  page.document.call({ type: "visibilitychange" });
  await page.settle();
  assert.equal(page.title(), "Switch Docker's engine");
  assert.ok(page.text().includes("docker context use desktop-linux"));
  assert.equal(page.button("Get Docker"), null);

  // The setup picked on the start page is not lost on the way.
  docker = { dockerAvailable: true, loopbackExposure: false };
  t.mock.timers.tick(5_000);
  await page.settle();
  assert.equal(page.title(), "Ready to install n8n");
  assert.equal(page.last("/api/local/plan").target, "local-n8n-stack");
});

test("a person with only Docker gets n8n and ChatGPT with a handful of presses", async () => {
  const session = chatgpt([]);
  const page = await openLocal({ api: { ...session.routes, ...discovery(relmioN8n()), "POST /api/local/plan": (body) => planFor(body, { found: relmioN8n() }),
    "POST /api/local/install": ({ planId }) => page.last("/api/local/plan").target === CHATGPT
      ? installResult.chatgpt({ n8nCredential: { state: "created", name: "Relmio ChatGPT" } }) : newN8nResult({ planId: undefined }),
    "POST /api/oauth/login": () => { session.oauth = { status: "success", attemptId: ATTEMPT }; session.accounts = [chatgptAccount()]; return { attemptId: ATTEMPT, launchMode: "system-browser" }; } } });
  assert.equal(page.title(), "What should Relmio set up?");
  await page.press("[data-target=local-n8n-stack]");
  assert.equal(page.title(), "Ready to install n8n");
  assert.equal(page.shows("#install-experimental"), false);
  const { timezone, ...request } = page.last("/api/local/plan");
  assert.deepEqual(request, { target: "local-n8n-stack", publicAccess: "none", n8nPort: "5679", assistantMode: "disabled" });
  assert.equal(timezone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.equal(page.shows("#stack-publish-consent"), false);
  await page.press("Install");
  assert.deepEqual(install(page), { planId: "plan_1", confirmed: true });

  assert.equal(page.title(), "Your n8n is ready");
  assert.equal(page.button("Open n8n").href, "http://localhost:5679");
  await page.press("[data-stack-addon=n8n-openai-oauth]");
  await page.press("Continue with ChatGPT");
  // The new n8n is found by itself and goes by what it is, not by its technical name. Relmio gives it the key.
  const facts = page.text(page.el("install-facts"));
  assert.ok(facts.includes("Your n8n from Relmio"));
  assert.match(facts, /Your workflows stay as they are\s+Relmio adds its key to your n8n\. No restart/u);
  assert.equal(page.shows("#install-experimental"), true);
  assert.equal(page.last("/api/local/plan").n8nContainerId, relmioN8n().containerId);
  assert.equal(page.el("install-button").disabled, true, "background use of the plan is asked for");
  await page.press("#local-background-consent");
  await page.press("Install");
  assert.deepEqual(install(page), { planId: "plan_1", confirmed: true, backgroundConsent: true });
  assert.equal(page.title(), "ChatGPT is ready in n8n");
  assert.equal(page.button("Open n8n").href, "http://localhost:5679");
  assert.equal(page.text().includes(KEY), false, "the key n8n already has waits in Details");
  await page.press("Details");
  assert.ok(page.text().includes(KEY));
});

test("the start page's choice opens once, and only for something that is not here yet", async () => {
  const first = await openLocal({ intent: "n8n-supergrok-oauth", api: { ...discovery(n8nFound()), ...plan() } });
  assert.equal(first.title(), "Ready to install");
  await first.press("Home");
  assert.equal(first.title(), "What should Relmio set up?", "coming back does not repeat it");

  const here = await openLocal({ intent: CHATGPT, api: { "GET /api/local/dashboard": dashboard(installed.chatgpt()) } });
  assert.equal(here.title(), "On this computer");
  const chooser = await openLocal({ intent: "choose", api: { "GET /api/local/dashboard": dashboard(installed.chatgpt()) } });
  assert.equal(chooser.title(), "What should Relmio set up?");
  assert.equal(chooser.shows("[data-target=n8n-openai-oauth]"), false, "what is here already is not offered again");
  assert.equal(chooser.shows("[data-target=codex-chat]"), false, "the rest waits under More");
  const unknown = await openLocal({ intent: "xai-inference" });
  assert.equal(unknown.title(), "What should Relmio set up?");

  // With every main choice here, the page says so and opens what is left.
  const full = await openLocal({ intent: "choose", api: { "GET /api/local/dashboard": dashboard({ ...installed.stack(), ...installed.chatgpt(), ...installed.claude(), ...installed.grok(), ...installed.model() }) } });
  assert.equal(full.title(), "Everything is set up");
  assert.equal(full.shows("[data-target=codex-chat]"), true);
});

test("a setup from the start page that cannot begin says why on the page where it can be picked again", async () => {
  for (const [services, title] of [[{}, "What should Relmio set up?"], [installed.grok(), "On this computer"]]) {
    const page = await openLocal({ intent: "local-n8n-stack", api: { "GET /api/local/dashboard": dashboard(services), "POST /api/local/plan": failure("Docker did not answer.", { status: 503 }) } });
    assert.equal(page.title(), title);
    assert.equal(page.el("global-error-text").textContent, "Docker did not answer.");
    assert.equal(page.focused(), "global-error");
  }
});

test("one n8n is used without a question, several are asked for, and the choice stays changeable", async () => {
  const second = n8nFound({ containerId: "b".repeat(64), containerName: "n8n-test", networks: [
    { dockerNetworkId: "2".repeat(64), networkName: "n8n_edge" }, { dockerNetworkId: "3".repeat(64), networkName: "n8n_assistant-shared" }] });
  const page = await openLocal({ intent: "n8n-supergrok-oauth", api: { ...discovery(n8nFound(), second), "POST /api/local/plan": (body) => planFor(body, { found: second }) } });
  assert.equal(page.title(), "Which n8n?");
  await page.press(page.document.querySelectorAll("#n8n-choices button")[1]);
  assert.deepEqual(page.last("/api/local/plan"), { target: "n8n-supergrok-oauth", n8nContainerId: second.containerId, dockerNetworkId: "3".repeat(64) },
    "the private Assistant network leads one that also holds ngrok");
  await page.press("Change n8n");
  assert.equal(page.title(), "Which n8n?");
  await page.press("More options");
  await page.type("n8n-network", "2".repeat(64));
  await page.press("Continue");
  assert.equal(page.last("/api/local/plan").dockerNetworkId, "2".repeat(64));
  // The settings were a detour, so Back leads to the question before the plan.
  await page.press("Back");
  assert.equal(page.view(), "n8n-view");
  await page.press("Back");
  assert.equal(page.view(), "choose-view");
});

test("what stands in the way of a setup is one state with one button", async () => {
  const evil = "<img src=x onerror=alert(1)>";
  const none = await openLocal({ intent: "n8n-supergrok-oauth", api: { "GET /api/local/n8n/discover": { containers: [], candidates: [
    { name: "n8n-old", image: "n8nio/n8n:1.90.0", reason: "stopped", state: "exited" }, { name: "n8n-custom", image: `example/n8n:${evil}`, reason: "derived-image" }] } } });
  assert.equal(none.title(), "No n8n found");
  assert.match(none.el("n8n-discovery-detail").textContent, /n8n-old is stopped/u);
  assert.ok(none.el("n8n-discovery-detail").textContent.includes(evil), "names and images are text");
  assert.equal(none.el("n8n-discovery-detail").children.length, 0);
  assert.equal(none.el("n8n-choices").children.length, 0, "a stopped n8n is never a choice");
  assert.equal(none.count("/api/local/plan"), 0);

  const apart = await openLocal({ intent: "n8n-supergrok-oauth", api: discovery(n8nFound({ networks: [], rejectedNetworks: [{ name: "host", reason: "host" }, { name: "x", reason: "made-up" }] })) });
  assert.equal(apart.title(), "Relmio can't reach this n8n");
  assert.match(apart.el("n8n-discovery-detail").textContent, /^Not listed: host, the host network, which has no container names\.$/u);

  let started = false;
  const stopped = await openLocal({ intent: "n8n-supergrok-oauth", api: { "GET /api/local/dashboard": dashboard(installed.stack({ state: "stopped" })),
    "GET /api/local/docker/status": () => ({ dockerAvailable: true, localN8nStackState: started ? "healthy" : "stopped" }),
    "GET /api/local/n8n/discover": () => ({ containers: started ? [relmioN8n()] : [] }), "POST /api/local/plan": (body) => planFor(body, { found: relmioN8n() }),
    "POST /api/local/n8n/stack/resume": () => { started = true; return { target: "local-n8n-stack", resumed: true, deploymentMode: "resumed-owned-disposable-stack" }; } } });
  assert.equal(stopped.title(), "Your n8n is stopped");
  await stopped.press("Start n8n");
  assert.deepEqual(stopped.last("/api/local/n8n/stack/resume"), { confirmed: true });
  assert.equal(stopped.title(), "Ready to install", "the setup goes on by itself");

  for (const [state, title] of [["healthy", "n8n is already here"], ["partial", "Your n8n needs a repair"], ["unavailable", "Relmio can't check its n8n"]]) {
    const page = await openLocal({ intent: "local-n8n-stack", api: { "GET /api/local/docker/status": { dockerAvailable: true, localN8nStackState: state } } });
    assert.equal(page.title(), title);
    assert.equal(page.count("/api/local/plan"), 0, "Relmio never plans over an n8n it made or cannot read");
  }
  const tools = await openLocal({ intent: "n8n-ai-assistant", api: { "GET /api/local/dashboard": dashboard(installed.stack({ assistantMode: "sandbox", n8nContainerName: relmioN8n().containerName })),
    ...discovery(relmioN8n()) } });
  assert.equal(tools.title(), "The tools are already there");
});

test("a sign-in opens during the press, moves on by itself, and names what it needs", async () => {
  const session = chatgpt([]);
  const popup = { opener: "wizard", closed: false, close() { this.closed = true; }, location: { replace(url) { popup.url = url; } } };
  let launchMode = "same-browser";
  const page = await openLocal({ intent: CHATGPT, api: { ...session.routes, ...discovery(n8nFound()), ...plan(),
    "POST /api/oauth/login": () => { session.oauth = { status: "pending", attemptId: ATTEMPT }; return { attemptId: ATTEMPT, launchMode }; } } });
  page.window.open = () => popup;
  assert.equal(page.title(), "Sign in with ChatGPT");
  const signedIn = page.press("Continue with ChatGPT");
  await signedIn;
  assert.equal(popup.opener, null, "the new tab never gets the wizard's window");
  assert.equal(popup.url, `/__relmio/oauth/launch/${ATTEMPT}`);
  assert.deepEqual(page.last("/api/oauth/login"), { purpose: "sign-in", launchMode: "same-browser" });
  assert.equal(page.el("operation-title").textContent, "Waiting for ChatGPT");
  await page.press("#sign-in-continue").catch(() => {});
  assert.equal(page.count("/api/oauth/login"), 1);
  // Plan use has a notice that must be read before the setup goes on.
  session.accounts = [chatgptAccount({ needsPlanWelcome: true })];
  session.oauth = { status: "success", attemptId: ATTEMPT };
  await new Promise((resolve) => setTimeout(resolve, 300));
  await page.settle();
  assert.equal(page.view(), "sign-in-view");
  assert.equal(page.count("/api/local/plan"), 0);
  page.routes["POST /api/siwc/ack"] = () => { session.accounts = [chatgptAccount({ generation: "generation_2" })]; return {}; };
  await page.press("Got it");
  await page.settle();
  assert.equal(page.title(), "Ready to install");
  assert.ok(page.text(page.el("install-facts")).includes("john@example.com"));
});

test("a sign-in can be stopped, is never started twice, and never trusts another attempt", async () => {
  const session = chatgpt([]);
  const open = (api = {}) => openLocal({ intent: CHATGPT, api: { ...session.routes, ...discovery(n8nFound()), ...plan(),
    "POST /api/oauth/login": () => { session.oauth = { status: "pending", attemptId: ATTEMPT }; return { attemptId: ATTEMPT, launchMode: "system-browser" }; }, ...api } });
  const wait = () => new Promise((resolve) => setTimeout(resolve, 300));

  const page = await open();
  await page.press("Continue with ChatGPT");
  await page.press("Stop");
  await wait();
  await page.settle();
  assert.deepEqual(page.last("/api/oauth/cancel"), { attemptId: ATTEMPT });
  assert.equal(page.shows("#global-error"), false, "stopping is not an error");
  assert.equal(page.document.body.dataset.operationBusy, "false");

  // A sign-in that is open already is watched, not started again.
  session.oauth = { status: "pending", attemptId: ATTEMPT };
  const resumed = await open();
  await resumed.press("Continue with ChatGPT");
  assert.equal(resumed.count("/api/oauth/login"), 0);
  session.oauth = { status: "success", attemptId: "2c8d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" };
  await wait();
  await resumed.settle();
  assert.match(resumed.el("global-error-text").textContent, /replaced by a newer attempt/u);

  // A tab the person closed cancels exactly its own attempt.
  session.oauth = { status: "idle" };
  const closed = await open({ "POST /api/oauth/login": () => ({ attemptId: ATTEMPT, launchMode: "same-browser" }) });
  closed.window.open = () => ({ closed: true, close() {}, location: { replace() {} } });
  await closed.press("Continue with ChatGPT");
  assert.deepEqual(closed.last("/api/oauth/cancel"), { attemptId: ATTEMPT });

  session.oauth = { status: "error", retryBlocked: true, error: "Stop the helper first." };
  const blocked = await open();
  await blocked.press("Continue with ChatGPT");
  await blocked.press("Continue with ChatGPT");
  assert.equal(blocked.count("/api/oauth/login"), 0);
  assert.match(blocked.el("global-error-text").textContent, /restart Relmio/u);
});

test("each setup asks the server for exactly its own plan", async () => {
  const found = n8nFound();
  const n8n = { n8nContainerId: found.containerId, dockerNetworkId: found.networks[0].dockerNetworkId };
  for (const [target, request] of [
    ["codex-chatgpt", { port: "14500" }], ["codex-chat", { port: "14501" }], ["xai-grok-build", { port: "14502" }],
    ["n8n-supergrok-oauth", n8n], ["n8n-ai-assistant", { ...n8n, includeSearxng: false }], ["n8n-local-model", { ...n8n, modelId: "qwen3:0.6b" }],
    ["n8n-claude-oauth", { ...n8n, models: ["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6"] }],
  ]) {
    const page = await openLocal({ intent: target, api: { ...chatgpt().routes, ...discovery(found), ...plan() } });
    if (page.view() === "sign-in-view") await page.press("Continue");
    assert.deepEqual(page.last("/api/local/plan"), { target, ...request }, target);
    assert.equal(page.count("/api/local/install"), 0);
    // Every warning that belongs to the decision is in sight, not in Details.
    const shown = page.text();
    if (target.startsWith("codex")) assert.match(shown, target === "codex-chat" ? /Never put it in a web page/u : /like your ChatGPT password/u);
    if (target === "n8n-ai-assistant") assert.match(shown, /full control of this computer/u);
    if (target === "n8n-local-model") assert.match(shown, /no password/u);
    assert.equal(/Back up your n8n workflows first/u.test(shown), target.startsWith("n8n-") && target !== "n8n-claude-oauth", target);
  }
});

test("a plan works in the background only after its own tick, with its provider's rules in sight", async () => {
  const XAI = ["SpaceXSI (xAI) has not approved this use.", /\/docs\/security#xai-policy-evidence$/u];
  for (const [intent, name, notice, rules] of [
    [CHATGPT, "ChatGPT"], ["n8n-supergrok-oauth", "SuperGrok", ...XAI], ["xai-grok-build", null, ...XAI],
    ["n8n-claude-oauth", "Claude", "Anthropic's rules may forbid this", /\/docs\/claude-subscription#policy-risk$/u]]) {
    const page = await openLocal({ intent, api: { ...chatgpt().routes, ...discovery(n8nFound()), ...plan(), "POST /api/local/install": failure("Docker is busy.", { status: 503 }) } });
    if (page.view() === "claude-review") for (const box of page.document.querySelectorAll("[data-claude-review]")) await page.press(box);
    if (page.view() !== "install-panel") await page.press("Continue");
    assert.equal(page.title(), "Ready to install", intent);
    assert.equal(page.shows("#local-background-consent"), name !== null, intent);
    assert.equal(page.el("install-button").disabled, name !== null, `${intent} waits for the tick`);
    if (notice) {
      assert.ok(page.text().includes(notice), intent);
      const link = page.button("Read about the risk");
      assert.match(link.href, rules);
      assert.deepEqual([link.target, link.rel], ["_blank", "noopener noreferrer"]);
    }
    if (name) {
      assert.ok(page.text(page.el("local-background-consent-row")).includes(`My n8n workflows may use my ${name} plan`), "it names the plan that is used");
      await page.press("#local-background-consent");
    }
    await page.press("Install");
    // Only the ChatGPT route takes the answer. The others refuse a field they do not know.
    const { review, ...sent } = install(page);
    assert.deepEqual(sent, { planId: "plan_1", confirmed: true, ...(intent === CHATGPT ? { backgroundConsent: true } : {}) }, intent);
    assert.equal(Boolean(review), intent === "n8n-claude-oauth");
  }
});

test("Docker that may let other computers in is named at the install", async () => {
  for (const [loopbackExposure, shown] of [[true, /Other computers may reach it/u], [null, /can't tell if it stays private/u]]) {
    const page = await openLocal({ intent: "local-n8n-stack", api: { ...plan(), "GET /api/local/docker/status": { dockerAvailable: true, loopbackExposure } } });
    assert.match(page.text(), shown);
    assert.doesNotMatch(page.el("review-will").textContent, /this computer only/u);
  }
});

test("replacing or migrating a connection keeps its own tick, and a new plan starts without any", async () => {
  for (const [changes, box, name] of [
    [{ migrationRequired: true, legacyResourcesPreserved: true, requiresMigrationConsent: true }, "#local-migration-consent", "migrationConsent"],
    [{ replacementRequired: true, oldSessionSignedOut: true, oldHistoryRetained: true, requiresReplacementConsent: true }, "#local-replacement-consent", "replacementConsent"]]) {
    const page = await readyChatgpt({ changes, api: { "POST /api/local/install": installResult.chatgpt({ deploymentMode: "replaced" }) } });
    await page.press("#local-background-consent");
    assert.equal(page.el("install-button").disabled, true, name);
    await page.press(box);
    await page.press("Install");
    assert.deepEqual(install(page), { planId: "plan_1", confirmed: true, backgroundConsent: true, [name]: true });
  }
  const page = await readyChatgpt();
  await page.press("#local-background-consent");
  await page.press("Details");
  await page.press("#local-install-images-confirm");
  await page.press("Change n8n");
  await page.press("Continue");
  for (const id of ["local-background-consent", "local-install-images-confirm"]) assert.equal(page.el(id).checked, false, id);
  assert.equal(page.el("install-button").disabled, true);
});

test("an incomplete plan or an unusable account never reaches Install", async () => {
  for (const changes of [{ migrationRequired: true }, { replacementRequired: true, oldSessionSignedOut: false }, { account: chatgptAccount({ planEnabled: false }) }]) {
    const page = await openLocal({ intent: CHATGPT, api: { ...chatgpt().routes, ...discovery(n8nFound()), ...plan(changes) } });
    await page.press("Continue");
    assert.equal(page.view(), "sign-in-view");
    assert.equal(page.shows("#global-error"), true);
  }
});

test("the new key shows once: to copy, never in a second element, and gone after leaving", async () => {
  const page = await readyChatgpt({ api: { "POST /api/local/install": installResult.chatgpt() } });
  await page.press("#local-background-consent");
  await page.press("Install");
  assert.equal(page.title(), "Now connect n8n");
  const shown = page.text();
  assert.match(shown, /Shown only once/u);
  assert.equal(page.document.documentElement.textContent.split(KEY).length, 2, "one element holds the key");
  await page.press("Copy key");
  assert.deepEqual(page.clipboard, [KEY]);
  assert.equal(page.document.querySelector("#global-message").textContent.includes(KEY), false);
  await page.type("installed-siwc-model", "gpt-6-luna");
  assert.equal(page.el("recipe-model").textContent, "gpt-6-luna");
  page.routes["GET /api/local/dashboard"] = dashboard(installed.chatgpt());
  await page.press("Home");
  assert.equal(page.document.documentElement.textContent.includes(KEY), false);
  assert.equal(page.el("recipe-model").textContent, "");
});

test("the key of a finished setup is gone once the next one is chosen", async () => {
  for (const [intent, result] of [["n8n-supergrok-oauth", installResult.grok()], ["xai-grok-build", installResult.grokHere()], [CHATGPT, installResult.chatgpt()], ["n8n-claude-oauth", installResult.claude()]]) {
    const page = await openLocal({ intent, api: { ...chatgpt().routes, ...discovery(n8nFound()), ...plan(), "POST /api/local/install": result } });
    if (page.view() === "claude-review") for (const box of page.document.querySelectorAll("[data-claude-review]")) await page.press(box);
    if (page.view() !== "install-panel") await page.press("Continue");
    if (page.shows("#local-background-consent")) await page.press("#local-background-consent");
    await page.press("Install");
    assert.equal(page.document.documentElement.textContent.split(KEY).length, 2, intent);
    await page.press("Add another AI");
    assert.equal(page.document.documentElement.textContent.includes(KEY), false, `${intent}: no hidden view keeps it`);
    await page.press("[data-target=local-n8n-stack]");
    await page.press("Back");
    assert.equal(page.view(), "choose-view", "Back never leads to the emptied last step");
  }
});

test("a credential that Relmio added is named as text, and one it could not add is checked for first", async () => {
  const name = '<img src=x onerror="oops">';
  for (const [state, title, text] of [["created", "ChatGPT is ready in n8n", `pick "${name}"`], ["updated", "ChatGPT is ready in n8n", `pick "${name}"`], ["failed", "Now connect n8n", `may have "${name}" already`]]) {
    const page = await readyChatgpt({ api: { "POST /api/local/install": installResult.chatgpt({ n8nCredential: { state, name } }) } });
    await page.press("#local-background-consent");
    // A second press while it runs installs nothing twice.
    page.el("install-button").click();
    page.el("install-button").click();
    await page.settle();
    assert.equal(page.count("/api/local/install"), 1);
    assert.equal(page.title(), title);
    assert.ok(page.text().includes(text));
    assert.equal(page.text().includes(KEY), state === "failed", "the key waits in Details unless it is needed");
    assert.equal(page.document.documentElement.textContent.split(KEY).length, 2);
  }
  const page = await readyChatgpt({ api: { "POST /api/local/install": installResult.chatgpt({ n8nCredential: { state: "created", name, apiKey: KEY } }) } });
  await page.press("#local-background-consent");
  await page.press("Install");
  assert.equal(page.view(), "install-panel");
  assert.equal(page.document.documentElement.textContent.includes(KEY), false);
});

test("nothing secret reaches the console, the address or a failed copy", async (t) => {
  const logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"]) t.mock.method(console, level, (...args) => { logged.push(args.join(" ")); });
  const page = await readyChatgpt({ api: { "POST /api/local/install": installResult.chatgpt() } });
  globalThis.navigator.clipboard.writeText = async () => { throw new Error(`denied ${KEY}`); };
  await page.press("#local-background-consent");
  await page.press("Install");
  await page.press("Copy key");
  assert.equal(page.document.documentElement.textContent.split(KEY).length, 2, "a failed copy repeats nothing");
  assert.equal(JSON.stringify([page.window.location, page.window.history.state]).includes(KEY), false);
  assert.deepEqual(logged, []);
});

test("an install that did not finish holds its key back from use", async () => {
  for (const changes of [
    { finalizationFailure: { error: "Final journal write failed <b>now</b>", recovery: "review-again" }, readiness: "unverified" },
    { runtimeState: "unknown", readiness: "unverified", deploymentMode: "partial", hostPublication: "unknown", models: [] }]) {
    const page = await readyChatgpt({ api: { "POST /api/local/install": installResult.chatgpt(changes) } });
    await page.press("#local-background-consent");
    await page.press("Install");
    assert.equal(page.title(), "Save your key first");
    assert.match(page.text(), /Don't use the key until Home shows it as working/u);
    assert.equal(page.el("ready-n8n-recipe").hasAttribute("data-key-held"), true, "the stylesheet keeps only the key step");
    assert.equal(page.el("installed-siwc-model").disabled, true);
    assert.equal(page.shows("#installed-siwc-plan-badge"), false);
    assert.equal(page.shows("Add another AI"), false);
    assert.ok(page.el("done-home").classList.contains("rm-button--primary"));
  }
  const limited = await readyChatgpt({ api: { "POST /api/local/install": installResult.chatgpt({ readiness: "unverified", models: [],
    catalogFailure: { error: "Limit reached <img>", status: 429, recovery: "manage-usage" } }) } });
  await limited.press("#local-background-consent");
  await limited.press("Install");
  assert.ok(limited.el("client-warning-text").textContent.startsWith("Limit reached <img>"));
  assert.equal(limited.el("client-warning-text").querySelector("a").href, "https://chatgpt.com/settings/usage");
});

test("a result that is not what was approved shows no key", async () => {
  for (const [intent, result] of [
    ["n8n-supergrok-oauth", installResult.grok({ endpoint: "http://unexpected:14502/v1", baseUrl: "http://unexpected:14502/v1" })],
    ["n8n-supergrok-oauth", installResult.grok({ hostPublication: "0.0.0.0:14502" })],
    ["local-n8n-stack", newN8nResult({ localUrl: "https://evil.example/" })],
    ["xai-grok-build", { target: "xai-inference", clientCredential: KEY, endpoint: "http://127.0.0.1:14502/v1" }]]) {
    const page = await openLocal({ intent, api: { ...discovery(n8nFound()), ...plan(), "POST /api/local/install": result } });
    if (page.shows("#local-background-consent")) await page.press("#local-background-consent");
    await page.press("Install");
    assert.match(page.el("global-error-text").textContent, /unexpected response/u);
    assert.notEqual(page.view(), "done-view");
    assert.equal(page.document.documentElement.textContent.includes(KEY), false);
  }
});

test("a failed install says what to do and keeps every choice", async () => {
  const cases = [
    [failure("The local Docker process timed out."), "install-panel"],
    [failure("Local Claude Docker operation failed.", { status: 400, recovery: "fix-request" }), "install-panel"],
    [failure("The selected local endpoint port is already in use.", { status: 400, recovery: "fix-request" }), "settings-view"],
    [failure("The request was not accepted.", { status: 400, recovery: "fix-request", param: "port" }), "settings-view"],
  ];
  for (const [error, view] of cases) {
    const page = await openLocal({ intent: "xai-grok-build", api: { ...plan(), "POST /api/local/install": () => { throw error; } } });
    const help = [];
    globalThis.relmioGuide = { error: (shown) => help.push(shown), clearError() {} };
    await page.press("Install");
    delete globalThis.relmioGuide;
    assert.equal(page.view(), view, error.message);
    assert.ok(page.el("global-error-text").textContent.startsWith(error.message));
    assert.equal(help[0].errorCode, view === "install-panel" ? "install_unconfirmed" : undefined);
    if (view === "install-panel") {
      assert.equal(page.title(), "The install did not finish");
      assert.equal(page.shows("Install"), false, "the used plan cannot be sent again");
      assert.equal(page.el("install-facts").children.length, 0, "nothing is promised about a change that was sent");
      await page.press("Try again");
      assert.equal(page.title(), "Ready to install");
      assert.ok(page.text(page.el("install-facts")).includes("Grok on this computer"));
    } else if (/port/u.test(error.message)) {
      assert.equal(page.el("local-port").getAttribute("aria-invalid"), "true");
      await page.type("local-port", "14600");
      assert.equal(page.el("local-port").getAttribute("aria-invalid"), null);
      assert.equal(page.shows("#global-error"), false);
      await page.press("Continue");
      assert.equal(page.last("/api/local/plan").port, "14600");
    }
  }

  const account = await readyChatgpt({ api: { "POST /api/local/install": failure("Sign in again.", { status: 401, recovery: "reauthorize" }) } });
  await account.press("#local-background-consent");
  await account.press("Install");
  assert.equal(account.view(), "sign-in-view");

  const pending = await readyChatgpt({ api: { "POST /api/local/install": failure("The transfer is not confirmed.", { status: 409, recovery: "resolve-handoff" }) } });
  await pending.press("#local-background-consent");
  await pending.press("Install");
  assert.equal(pending.title(), "Finish an earlier setup");
  assert.match(pending.text(), /Don't sign in or install again/u);
  assert.equal(pending.el("local-siwc-recovery").querySelectorAll("select")[0].value, "registration_1");
});

test("Try again goes on with a setup that stopped partway, as Home does", async () => {
  const stopped = { ...installed.model({ model: { state: "missing", id: "qwen3:0.6b", digest: null } }), "n8n-openai-oauth": { managed: true, state: "staged",
    staging: { registrationId: "registration_1", installId: "a".repeat(32), stage: "build" }, actions: ["setup"] } };
  const setUp = {
    [CHATGPT]: (api) => readyChatgpt({ api }),
    "n8n-local-model": (api) => openLocal({ intent: "n8n-local-model", api: { ...discovery(n8nFound()), ...plan(), ...api } }),
  };
  for (const [target, title] of [[CHATGPT, "Finish an earlier setup"], ["n8n-local-model", "Download the model again?"]]) {
    let sent = false;
    const page = await setUp[target]({
      "GET /api/local/dashboard": () => dashboard(sent ? { [target]: stopped[target] } : {}),
      "POST /api/local/install": () => { sent = true; throw failure("Docker could not download what this setup needs.", { status: 503, recovery: "retry-later" }); },
      "POST /api/local/model/plan": ({ action }) => ({ reviewId: "0f0f0f0f-0000-4000-8000-000000000000", action, installId: "a".repeat(32), modelId: "qwen3:0.6b", endpoint: "http://n8n-local-model:11434/v1",
        modelDigest: null, networkName: "n8n_default", containerName: "relmio-local-model", resourceBudget: { contextTokens: 8192, memoryBytes: 2147483648, cpus: 2 }, removeModelData: false }),
    });
    if (page.shows("#local-background-consent")) await page.press("#local-background-consent");
    await page.press("Install");
    assert.equal(page.title(), "The install did not finish", target);
    const reviewed = page.requests.filter(({ path }) => path === "/api/local/plan").length;
    await page.press("Try again");
    assert.ok([page.title(), page.text(page.el("siwc-refresh"))].some((text) => text.includes(title)), `${target}: ${page.title()}`);
    assert.equal(page.requests.filter(({ path }) => path === "/api/local/plan").length, reviewed, "the server refuses a second plan");
  }
});

test("a second try that works leaves nothing of the first one's error", async () => {
  const { routes } = chatgpt();
  let answers = 0;
  const page = await openLocal({ intent: CHATGPT, api: { ...routes, ...discovery(n8nFound()), ...plan(),
    "GET /api/siwc/models": (...request) => {
      answers += 1;
      if (answers === 1) throw failure("Relmio could not reach OpenAI.", { status: 503, recovery: "retry-later" });
      return routes["GET /api/siwc/models"](...request);
    } } });
  await page.press("Continue");
  assert.match(page.el("global-error-text").textContent, /could not reach OpenAI/u);
  await page.press("Continue");
  assert.equal(page.title(), "Ready to install");
  assert.equal(page.shows("#global-error"), false);
});

test("a rejected setting is marked, explained and cleared by typing", async () => {
  const page = await openLocal({ intent: "xai-grok-build", api: plan() });
  await page.press("Change port");
  await page.type("local-port", "80");
  await page.press("Continue");
  const field = page.el("local-port");
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.ok(field.getAttribute("aria-describedby").split(" ").includes("global-error-text"));
  assert.equal(page.el("global-error-text").textContent, "Port: use 1024 to 65535.");
  assert.equal(page.focused(), "global-error");
  assert.equal(page.count("/api/local/plan"), 1);
  await page.type("local-port", "14600");
  assert.equal(field.getAttribute("aria-invalid"), null);
  assert.equal(page.shows("#global-error"), false);

  // A port that the server refuses is marked too, until another problem comes first.
  for (const [message, mark] of [["Local endpoint port must be between 1024 and 65535.", "true"], ["Docker is unavailable for local planning.", null]]) {
    page.routes["POST /api/local/plan"] = failure(message, { status: 400 });
    await page.press("Continue");
    assert.equal(field.getAttribute("aria-invalid"), mark);
    assert.equal(field.getAttribute("aria-describedby").split(" ").includes("global-error-text"), mark === "true");
  }

  // Of several rejected fields only the first is reported, and its section opens.
  const stack = await openLocal({ intent: "local-n8n-stack", api: plan() });
  await stack.press("Change how n8n runs");
  await stack.press("More options");
  await stack.press("#n8n-stack-public-access");
  await stack.type("n8n-stack-port", "80");
  await stack.press("More options");
  await stack.press("Continue");
  assert.deepEqual(stack.document.querySelectorAll("[aria-invalid=true]").map(({ id }) => id), ["ngrok-hostname"]);
  assert.equal(stack.shows("#ngrok-hostname"), true);
  await stack.type("ngrok-hostname", "workflow.example.ngrok.app");
  await stack.press("Continue");
  assert.deepEqual(stack.document.querySelectorAll("[aria-invalid=true]").map(({ id }) => id), ["n8n-stack-port"]);

  const claude = await openLocal({ intent: "n8n-claude-oauth", api: { ...discovery(n8nFound()), ...plan() } });
  await claude.press("Back");
  await claude.press("#choose-claude");
  await claude.press("#choose-claude-plan");
  assert.equal(claude.title(), "Check four things yourself");
});

test("a private model shows its download, then its settings, and never claims more than its test", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let status = modelStatus("downloading", { n8nCredential: undefined });
  delete status.n8nCredential;
  const page = await openLocal({ intent: "n8n-local-model", api: { ...discovery(n8nFound()), ...plan(), "POST /api/local/install": () => status, "GET /api/local/model/operation": () => status } });
  const step = () => page.document.querySelector("#setup-progress [aria-current=step]").textContent.trim();
  const bar = page.el("model-bar");
  assert.match(page.text(), /It has no password\s+Other apps on n8n's private network can use, change or delete this model\./u);
  await page.press("Install");
  assert.equal(page.title(), "Downloading your model");
  assert.equal(step(), "Install", "the install goes on until the model answered");
  assert.match(page.text(), /0\.21 GB of 0\.52 GB/u);
  assert.deepEqual([page.shows("#model-bar"), bar.getAttribute("role"), bar.getAttribute("aria-valuenow")], [true, "progressbar", "40"]);
  assert.equal(page.shows("#approval-note"), false, "the approved change still runs");
  assert.equal(page.shows("Add another AI"), false);
  const reads = page.count("/api/local/model/operation");
  page.document.hidden = true;
  t.mock.timers.tick(3_000);
  await page.settle();
  assert.equal(page.count("/api/local/model/operation"), reads, "a hidden tab asks for nothing");
  page.document.hidden = false;
  page.document.call({ type: "visibilitychange" });
  t.mock.timers.tick(0);
  await page.settle();
  assert.equal(page.count("/api/local/model/operation"), reads + 1, "it catches up once when it shows again");

  // While the model is tried nobody knows how long that takes.
  status = modelStatus("downloading", { progress: { status: "verifying", completed: 522653767, total: 522653767 } });
  t.mock.timers.tick(3_000);
  await page.settle();
  assert.equal(bar.getAttribute("aria-valuenow"), null);
  assert.equal(page.shows("#model-bar"), true);

  page.routes["GET /api/local/model/operation"] = failure("Docker did not answer.", { status: 503 });
  t.mock.timers.tick(3_000);
  await page.settle();
  assert.equal(page.title(), "Relmio lost sight of the model");
  assert.equal(page.shows("#model-bar"), false);
  assert.equal(page.shows("Download again"), false, "it may still be running");
  status = modelStatus("model-error");
  page.routes["GET /api/local/model/status"] = () => status;
  await page.press("Check again");
  assert.equal(page.title(), "The model did not load");
  assert.equal(page.focused(), "model-title");
  assert.equal(step(), "Install");
  assert.equal(page.shows("#approval-note"), true, "the change has ended");
  page.routes["POST /api/local/model/plan"] = ({ action }) => ({ reviewId: "0f0f0f0f-0000-4000-8000-000000000000", action, installId: "a".repeat(32), modelId: "qwen3:0.6b", endpoint: "http://n8n-local-model:11434/v1",
    modelDigest: null, networkName: "n8n_default", containerName: "relmio-local-model", resourceBudget: { contextTokens: 8192, memoryBytes: 2147483648, cpus: 2 }, removeModelData: false });
  page.routes["POST /api/local/model/apply"] = () => status;
  await page.press("Download again");
  assert.equal(page.count("/api/local/model/apply"), 0, "the dialog asks first");
  assert.ok(page.text(page.el("siwc-refresh")).includes("This computer"));
  status = modelStatus("model-ready");
  await page.press("Download");
  assert.deepEqual(page.last("/api/local/model/apply"), { reviewId: "0f0f0f0f-0000-4000-8000-000000000000", confirmed: true });
  assert.equal(page.title(), "Now connect n8n");
  assert.equal(step(), "Done");
  assert.equal(page.focused(), "done-title");
  assert.ok(page.text().includes("http://n8n-local-model:11434/v1"));
  assert.match(page.el("ready-install-notes").textContent, /does not prove every workflow/u);
});

test("Claude asks how it is used first, and only the plan on a supported computer goes on here", async () => {
  const page = await openLocal({ api: { "GET /api/local/docker/status": { dockerAvailable: true, claudeUnsupportedPlatform: true } } });
  await page.press("#choose-claude");
  assert.equal(page.title(), "How do you use Claude?");
  const key = page.el("claude-view").querySelector("a.rm-choice");
  assert.deepEqual([key.target, key.rel], ["_blank", "noopener noreferrer"]);
  assert.match(page.text(), /Unofficial\. Anthropic's rules may forbid this, and it may stop working\./u);
  assert.ok(page.button("Read about the risk"));
  assert.equal(page.el("choose-claude-plan").disabled, true);
  assert.match(page.text(), /Not on Windows/u);
});
