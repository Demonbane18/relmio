import assert from "node:assert/strict";
import test from "node:test";
import { createHostingDeploymentPlan, getHostingDeploymentProfiles } from "../src/domain/hosting-deployment.js";
import { HOSTING_PROVIDERS, connectReadiness } from "../src/domain/hosting-providers.js";
import { validateUsername } from "../src/domain/validation.js";
import { LOCAL_MODEL_CATALOG } from "../src/local-model/catalog.mjs";
import { failure, openPage } from "./helpers/page-dom.js";
import { openRoute } from "./helpers/route-page.js";

const vmProviders = HOSTING_PROVIDERS.filter(provider => provider.kind === "managed-vm");
const rootOff = vmProviders.filter(provider => provider.rootLogin !== "default");

// The hosting page with the real catalog and planner.
async function openHosting(api = {}, options = {}) {
  const guideErrors = [];
  globalThis.relmioGuide = { error: error => guideErrors.push(error), clearError() {} };
  const page = await openPage({ html: "hosting.html", script: "hosting.js", path: "/hosting", ...options, api: {
    "GET /api/hosting/providers": { providers: HOSTING_PROVIDERS, profiles: getHostingDeploymentProfiles(), models: LOCAL_MODEL_CATALOG },
    "POST /api/hosting/plan": createHostingDeploymentPlan, ...api,
  } });
  return Object.assign(page, {
    guideErrors,
    view: () => page.document.querySelector(".hosting-view:not([hidden])").id,
    said: id => page.el(id).textContent.trim(),
    rows: () => page.el("setup-rows").children,
    row: label => page.rows().find(row => row.querySelector("strong").textContent === label),
    // From the first question to what this product offers.
    async choose(id) {
      const { kind, tested } = HOSTING_PROVIDERS.find(provider => provider.id === id);
      if (tested) return page.press(`[data-provider=${id}]`);
      const select = page.document.querySelector(`[data-kind=${kind}]`);
      await page.press(select.closest("details").querySelector("summary"));
      select.value = id;
      await page.press(`[data-choose=${kind}]`);
    },
  });
}

test("every product shows what Relmio can add there, and each row leads on", async () => {
  const page = await openHosting();
  assert.equal(page.view(), "hosting-choose");
  const offered = page.document.querySelectorAll("[data-kind] option").map(option => option.value);
  assert.deepEqual([...offered, "hostinger", "local"].sort(), HOSTING_PROVIDERS.map(({ id }) => id).sort(), "every product can be chosen once");
  for (const provider of HOSTING_PROVIDERS) {
    await page.choose(provider.id);
    assert.equal(page.view(), "hosting-setup");
    assert.equal(page.document.activeElement.id, "setup-title");
    assert.equal(page.said("setup-provider"), provider.label);
    assert.equal(page.shows("#setup-experimental"), !provider.tested, provider.id);
    const components = Object.values(provider.components);
    const count = mode => components.filter(item => item.mode === mode).length;
    const rows = page.rows();
    assert.equal(rows.filter(row => row.localName === "a").length, count("managed"), `${provider.id}: a guided setup is a link`);
    assert.equal(rows.filter(row => row.localName === "button").length, count("manual"), `${provider.id}: files open their form`);
    assert.equal(rows.length, components.length - count("unavailable"), provider.id);
    // What each one means at this host stays one press away, also for what is not possible.
    const facts = page.el("setup-capabilities").textContent;
    for (const { note } of components) assert.ok(facts.includes(note), provider.id);
    await page.press("#setup-back");
    page.document.querySelectorAll(".hosting-view details").forEach(item => { item.open = false; });
  }
});

test("a guided setup opens in this wizard session, on the chosen setup", async () => {
  const page = await openHosting();
  await page.choose("hostinger");
  await page.press(page.row("ChatGPT"));
  assert.deepEqual(page.visits, ["/"]);
  assert.equal(page.window.history.state.relmioWizardIntent, "server-chatgpt");
  const local = await openHosting();
  await local.choose("local");
  await local.press(local.row("Claude"));
  assert.deepEqual(local.visits, ["/local"]);
  assert.equal(local.window.history.state.relmioWizardIntent, "n8n-claude-oauth");
  assert.match(local.row("Claude").textContent, /Unofficial/u);
});

test("a plan that its provider has not approved says so where it is chosen, on every host", async () => {
  const page = await openHosting();
  for (const provider of HOSTING_PROVIDERS) {
    await page.choose(provider.id);
    for (const [component, label, provided] of [["claude", "Claude", /Unofficial\. Anthropic/u], ["supergrok", "Grok", /Unofficial\. SpaceXSI \(xAI\) has not approved this use\./u]]) {
      if (provider.components[component].mode !== "unavailable") assert.match(page.row(label).textContent, provided, provider.id);
    }
    await page.press("#setup-back");
    page.document.querySelectorAll(".hosting-view details").forEach(item => { item.open = false; });
  }
});

test("the hosting page says in sight that its session is lost or that Relmio has ended", async () => {
  const lost = await openHosting({}, { session: null });
  assert.equal(lost.shows("#hosting-error"), true);
  assert.match(lost.said("hosting-error-text"), /lost its link to Relmio/u);
  assert.equal(lost.guideErrors.at(-1).status, 401);
  assert.deepEqual(lost.requests, []);

  const page = await openHosting();
  await page.choose("railway");
  await page.press(page.row("Local model"));
  await page.type("hosting-model", "qwen3:0.6b");
  const { fetch } = globalThis;
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  await page.press("#hosting-generate");
  assert.match(page.said("hosting-error-text"), /Relmio does not answer/u);
  assert.equal(page.guideErrors.at(-1).status, 401);
  assert.equal(page.view(), "hosting-details");
  assert.equal(page.el("hosting-model").value, "qwen3:0.6b", "what was typed stays");
  globalThis.fetch = fetch;
  await page.press("#hosting-generate");
  assert.equal(page.view(), "hosting-review");
});

test("the files are made from the typed details and stay for review", async () => {
  const page = await openHosting();
  await page.choose("railway");
  await page.press(page.row("Local model"));
  assert.equal(page.view(), "hosting-details");
  await page.type("hosting-model", "qwen3:0.6b");
  await page.type(page.document.querySelector("[name=memoryGB]").id, "16");
  await page.press("#hosting-generate");
  assert.equal(page.view(), "hosting-review");
  const [{ deploymentId, ...request }] = page.sent("/api/hosting/plan");
  assert.deepEqual(request, { providerId: "railway", component: "model", modelId: "qwen3:0.6b", inputs: { volumeGB: 20, memoryGB: 16 } });
  assert.match(deploymentId, /^[a-f0-9]{12}$/u);
  assert.match(page.said("review-files"), /files for Local model\. Not tested live\./u);
  assert.match(page.said("hosting-reviewed-on"), new RegExp(`relmio-model-${deploymentId}`, "u"));
  // Going back keeps the details, and a changed detail makes the plan void.
  await page.press("#review-back");
  assert.equal(page.el("hosting-model").value, "qwen3:0.6b");
  await page.type("hosting-model", "qwen3:1.7b");
  assert.equal(page.el("hosting-files").childElementCount, 0);
});

test("Back from the details keeps its view and focus when a pending plan arrives", async () => {
  let answer;
  const page = await openHosting({ "POST /api/hosting/plan": request => new Promise(resolve => { answer = () => resolve(createHostingDeploymentPlan(request)); }) });
  await page.choose("railway");
  await page.press(page.row("Local model"));
  await page.type("hosting-model", "qwen3:0.6b");
  await page.press("#hosting-generate");
  assert.equal(page.el("hosting-generate").disabled, true, "one plan at a time");
  await page.press("#details-back");
  answer();
  await page.settle();
  assert.equal(page.view(), "hosting-setup");
  assert.equal(page.document.activeElement.id, "setup-title");
  assert.equal(page.el("hosting-files").childElementCount, 0);
});

test("the catalog records each Linux VM's documented sign-in as guidance only", () => {
  assert.deepEqual(rootOff.map(provider => provider.id).sort(), ["aws", "azure-vm", "gce", "generic", "lightsail", "oci", "ovh"]);
  for (const provider of vmProviders) {
    assert.ok(["default", "off-by-default", "operator-chosen"].includes(provider.rootLogin), provider.id);
    assert.ok(Array.isArray(provider.defaultUsers) && Object.isFrozen(provider.defaultUsers), provider.id);
    for (const user of provider.defaultUsers) assert.equal(validateUsername(user), user);
    assert.equal(provider.defaultUsers.includes("root"), provider.rootLogin === "default", provider.id);
    assert.match(provider.reviewedOn, /^\d{4}-\d{2}-\d{2}$/u);
  }
  for (const provider of HOSTING_PROVIDERS.filter(item => item.kind !== "managed-vm")) {
    assert.equal(Object.hasOwn(provider, "rootLogin") || Object.hasOwn(provider, "defaultUsers"), false, provider.id);
  }
  // Providers that sign in by key only say how to load the key; password-first providers do not.
  const mentionsKeyLoading = id => HOSTING_PROVIDERS.find(provider => provider.id === id).sshHint.includes("ssh-add <key file>");
  for (const id of ["aws", "lightsail", "oci", "gce"]) assert.equal(mentionsKeyLoading(id), true, id);
  for (const id of ["hostinger", "contabo", "ovh"]) assert.equal(mentionsKeyLoading(id), false, id);
});

const READINESS_FLOWS = ["chatgpt", "assistant", "supergrok", "claude", "local-model"];
const WIZARD_ROUTES = ["/", "/assistant", "/local", "/supergrok-vps", "/claude-vps", "/local-model-vps", "/hosting"];
const readinessStates = (providerId, flow) =>
  Object.fromEntries(connectReadiness(providerId, flow).items.map(({ id, state }) => [id, state]));

test("the readiness card says what each setup needs from a host, and names the route that works when it cannot", () => {
  // Worked examples from the providers' own documentation.
  assert.deepEqual(readinessStates("hostinger", "chatgpt"),
    { reach: "check", account: "ok", auth: "ok", "docker-dir": "ok", docker: "check", n8n: "check" });
  assert.deepEqual(readinessStates("aws", "claude"),
    { reach: "check", account: "blocker", auth: "check", "docker-dir": "todo", docker: "check", n8n: "check" });
  assert.deepEqual(readinessStates("aws", "local-model"),
    { reach: "check", account: "check", auth: "check", "docker-dir": "todo", docker: "check", n8n: "check" });
  assert.deepEqual(readinessStates("generic", "supergrok"),
    { reach: "check", account: "check", auth: "ok", "docker-dir": "todo", docker: "check", n8n: "check" });
  assert.deepEqual(readinessStates("ovh", "assistant"),
    { reach: "check", account: "blocker", auth: "ok", "docker-dir": "todo", docker: "check", n8n: "check" });
  assert.deepEqual(readinessStates("scaleway", "chatgpt"),
    { reach: "check", account: "ok", auth: "check", "docker-dir": "todo", docker: "check", n8n: "check" });

  const hostinger = connectReadiness("hostinger", "chatgpt");
  assert.equal(hostinger.tested, true);
  assert.equal(hostinger.alternative, null);
  assert.equal(hostinger.items.some(item => "command" in item), false, "Hostinger's template already creates /docker");
  const generic = connectReadiness("generic", "chatgpt");
  assert.equal(generic.tested, false);
  assert.equal(generic.items.find(item => item.id === "docker-dir").command, "sudo install -d -o root -g root -m 0755 /docker");
  const aws = connectReadiness("aws", "chatgpt");
  assert.deepEqual([aws.alternative.kind, aws.alternative.href], ["route", "/local-model-vps"]);
  assert.match(aws.alternative.text, /this computer/u, "the blocker also mentions the setup on this computer");
  assert.match(aws.items.find(item => item.id === "account").text, /\(ubuntu, ec2-user, admin\)/u);

  // Every server host for every setup: the same six items in order, a blocker
  // only where a root-only setup meets a host whose default account is not root,
  // and then always a working route. The card never suggests turning on root.
  for (const provider of vmProviders) {
    for (const flow of READINESS_FLOWS) {
      const where = `${provider.id} ${flow}`;
      const view = connectReadiness(provider.id, flow);
      assert.deepEqual(view.items.map(item => item.id), ["reach", "account", "auth", "docker-dir", "docker", "n8n"], where);
      const blocked = flow !== "local-model" && provider.rootLogin === "off-by-default";
      assert.equal(view.items.some(item => item.state === "blocker"), blocked, where);
      assert.equal(view.alternative !== null, blocked, where);
      if (blocked) assert.ok(WIZARD_ROUTES.includes(view.alternative.href), where);
      assert.ok(view.summary.trim(), where);
      for (const item of view.items) {
        assert.ok(["ok", "check", "todo", "blocker"].includes(item.state), where);
        assert.doesNotMatch(item.text, /enable root|turn on root|PermitRootLogin/iu, where);
      }
    }
  }
  // Hosts without managed server SSH get no checklist, only the route that fits them.
  for (const provider of HOSTING_PROVIDERS.filter(item => item.kind !== "managed-vm")) {
    const view = connectReadiness(provider.id, "chatgpt");
    assert.deepEqual(view.items, [], provider.id);
    assert.deepEqual([view.alternative.kind, view.alternative.href],
      provider.kind === "local" ? ["route", "/local"] : ["bundle", "/hosting"], provider.id);
  }
  assert.throws(() => connectReadiness("hostinger", "codex-chat"), RangeError);
  assert.throws(() => connectReadiness("unknown-host", "chatgpt"), RangeError);
});

test("a host without root sign-in says so where the setups that need it are offered", async () => {
  const page = await openHosting();
  for (const provider of HOSTING_PROVIDERS) {
    await page.choose(provider.id);
    const warned = rootOff.includes(provider);
    assert.equal(page.shows("#setup-root"), warned, provider.id);
    if (warned) {
      // The model accepts a sudo session. It unlocks nothing else, so the note must not hint that it does.
      assert.match(page.said("setup-root-text"), /root sign-in.*only the local model works/iu, provider.id);
      assert.doesNotMatch(page.said("setup-root-text"), /sudo/iu);
      assert.equal(page.row("Local model").localName, "a", provider.id);
    }
    await page.press("#setup-back");
    page.document.querySelectorAll(".hosting-view details").forEach(item => { item.open = false; });
  }
});

test("choosing a provider on the server model page never changes the login, authentication or privilege", async () => {
  const page = await openRoute("local-model-vps", { connected: false });
  const chosen = { host: "my-server.example", port: "2222", username: "custom-admin", "ssh-authentication": "password", "ssh-privilege": "root" };
  for (const [id, value] of Object.entries(chosen)) page.el(id).value = value;
  await page.press("More options");
  for (const provider of vmProviders) {
    await page.type("hosting-provider", provider.id);
    assert.equal(page.said("hosting-hint"), provider.sshHint, provider.id);
    for (const [id, value] of Object.entries(chosen)) assert.equal(page.el(id).value, value, `${provider.id}: ${id}`);
  }
});

test("hosting plan failures keep server codes and safety flags for guide help", async () => {
  const page = await openHosting({ "POST /api/hosting/plan": failure("Review this destination again.", { status: 403, code: "review_required", param: "providerId",
    remoteOutcomeUnknown: true, retryBlocked: true, recovery: "reauthorize" }) });
  await page.choose("railway");
  await page.press(page.row("Local model"));
  await page.type("hosting-model", "qwen3:0.6b");
  await page.press("#hosting-generate");
  assert.equal(page.view(), "hosting-details");
  assert.equal(page.said("hosting-error-text"), "Review this destination again.");
  assert.equal(page.document.activeElement.id, "hosting-error");
  const [guideError] = page.guideErrors;
  assert.deepEqual(
    [guideError.code, guideError.status, guideError.param, guideError.remoteOutcomeUnknown, guideError.retryBlocked],
    ["review_required", 403, "providerId", true, true],
  );
  assert.equal(Object.hasOwn(guideError, "recovery"), false);
  // The next attempt starts without the old error.
  page.routes["POST /api/hosting/plan"] = createHostingDeploymentPlan;
  await page.press("#hosting-generate");
  assert.equal(page.view(), "hosting-review");
  assert.equal(page.shows("#hosting-error"), false);
});
