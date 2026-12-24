import assert from "node:assert/strict";
import test from "node:test";

import { ATTEMPT, chatgpt, chatgptAccount, dashboard, installed, openLocal } from "./helpers/local-page.js";

const open = (services, api = {}) => openLocal({ api: { "GET /api/local/dashboard": dashboard(services), ...api } });
const EXPIRED = chatgptAccount({ session: "reauthorize", planEnabled: false });
const CONNECTIONS = [["n8n-openai-oauth", "/api/local/n8n/siwc", {}, installed.chatgpt], ["codex-chat", "/api/local/siwc", { target: "codex-chat" }, installed.codexChat]];

test("Refresh sign-in asks for this computer first and keeps the key", async () => {
  for (const [target, route, extra, service] of CONNECTIONS) {
    const session = chatgpt();
    const page = await open(service({ account: EXPIRED }), { ...session.routes, [`POST ${route}/refresh`]: () => { session.oauth = { status: "success", attemptId: ATTEMPT }; return { attemptId: ATTEMPT, launchMode: "system-browser" }; } });
    await page.press("Refresh sign-in");
    const asked = page.text(page.el("siwc-refresh"));
    for (const text of ["john@example.com", "This computer", "key stays the same"]) assert.ok(asked.includes(text), text);
    const before = page.requests.length;
    assert.equal(page.count(`${route}/refresh`), 0, "nothing is sent before the answer");
    await page.press("Cancel");
    assert.equal(page.requests.length, before, "a no sends nothing and checks nothing");
    assert.equal(page.el("dashboard-status").textContent, "");
    await page.press("Refresh sign-in");
    page.routes["GET /api/local/dashboard"] = () => dashboard(service());
    await page.press("Continue with ChatGPT");
    assert.deepEqual(page.last(`${route}/refresh`), { registrationId: "registration_1", ...extra, launchMode: "system-browser", confirmed: true });
    assert.match(page.text(), /signed in again\. Your key is unchanged/u);
    assert.match(page.text(page.document.querySelector(`[data-connection=${target}]`)), /Working/u);
  }
});

test("a new sign-in that was stopped halfway is looked at again before Home says how it is", async () => {
  const session = chatgpt();
  const page = await open(installed.chatgpt({ account: EXPIRED }), { ...session.routes, "POST /api/local/n8n/siwc/refresh": () => { session.oauth = { status: "pending", attemptId: ATTEMPT }; return { attemptId: ATTEMPT, launchMode: "system-browser" }; } });
  await page.press("Refresh sign-in");
  await page.press("Continue with ChatGPT");
  page.routes["GET /api/local/dashboard"] = () => dashboard(installed.chatgpt({ state: "stopped", account: null }));
  await page.press("Cancel");
  await page.settle();
  assert.match(page.text(page.document.querySelector("[data-connection=n8n-openai-oauth]")), /Stopped/u);
  assert.doesNotMatch(page.text(), /signed in again/u);
});

test("Update asks for this computer, sends one approved request and reports an answer it cannot trust", async () => {
  for (const [target, route, extra, service] of CONNECTIONS) {
    const answer = { account: chatgptAccount(), keyChanged: false, runtimeState: "running" };
    const page = await open(service({ runtimeUpdateAvailable: true }), { [`POST ${route}/update`]: () => answer });
    await page.press("Update");
    const asked = page.text(page.el("siwc-refresh"));
    assert.ok(asked.includes("This computer"));
    assert.ok(asked.includes(target === "codex-chat" ? "Apps can't use it for a few minutes." : "n8n keeps running, but can't use ChatGPT for a few minutes."), "it names what stops");
    await page.press("Cancel");
    assert.equal(page.count(`${route}/update`), 0);
    await page.press("Update");
    await page.press("Update now");
    assert.deepEqual(page.last(`${route}/update`), { registrationId: "registration_1", confirmed: true, ...extra });
    assert.match(page.text(), /is updated\. Your key is unchanged/u);
    for (const change of [{ keyChanged: true }, { runtimeState: "unknown" }, { account: chatgptAccount({ registrationId: "registration_2" }) }]) {
      Object.assign(answer, { keyChanged: false, runtimeState: "running", account: chatgptAccount() }, change);
      await page.press("Update");
      await page.press("Update now");
      assert.match(page.el("global-error-text").textContent, /not confirmed/u);
      assert.doesNotMatch(page.text(), /is updated/u);
    }
    Object.assign(answer, { runtimeState: "running", account: EXPIRED });
    await page.press("Update");
    await page.press("Update now");
    assert.match(page.text(), /Refresh the sign-in next/u);
  }
});

test("a stopped connection starts only after its account was read and background use was allowed", async () => {
  const paused = chatgptAccount({ planEnabled: false });
  const manage = [];
  const page = await open(installed.chatgpt({ state: "stopped", account: null }), { "POST /api/local/n8n/siwc/inspect-stopped": () => ({ account: paused }),
    "POST /api/local/n8n/siwc/manage": (body) => { manage.push(body); return { account: chatgptAccount({ generation: "generation_2" }), runtimeStopped: false }; } });
  await page.press("Start");
  assert.match(page.text(page.el("siwc-refresh")), /temporary Docker helper for one short read, then removes it\. n8n is not touched/u);
  await page.press("Cancel");
  assert.equal(page.count("/api/local/n8n/siwc/inspect-stopped"), 0, "the helper starts only after a yes");
  await page.press("Start");
  await page.press("Look it up");
  assert.deepEqual(page.sent("/api/local/n8n/siwc/inspect-stopped"), [{ registrationId: "registration_1", confirmed: true }]);
  assert.equal(page.title(), "Start ChatGPT again?");
  assert.ok(page.text().includes("john@example.com on this computer"));
  assert.equal(page.el("stopped-start").disabled, true);
  await page.press("#local-siwc-background-confirm");
  await page.press("Start");
  assert.deepEqual(manage, [{ registrationId: "registration_1", expectedGeneration: "generation_1", action: "enable-plan", confirmed: true, backgroundConsent: true }]);
  assert.match(page.text(), /running again\. Your key is unchanged/u);

  // A signed-out one needs a new sign-in, or may give way to another account.
  const out = await open(installed.chatgpt({ state: "stopped", account: null }), { "POST /api/local/n8n/siwc/inspect-stopped": { account: chatgptAccount({ session: "signed-out", planEnabled: false }) } });
  await out.press("Start");
  await out.press("Look it up");
  assert.equal(out.title(), "ChatGPT needs a new sign-in");
  assert.ok(out.button("Use another account"));
  await out.press("Refresh sign-in");
  assert.ok(out.text(out.el("siwc-refresh")).includes("Relmio starts again"));
});
