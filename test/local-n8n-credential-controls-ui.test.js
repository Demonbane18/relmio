import assert from "node:assert/strict";
import test from "node:test";

import { failure, newN8nResult, openLocal, planFor } from "./helpers/local-page.js";

const HOST = "work.example.ngrok.app";
const SECRETS = { "ngrok-authtoken": "valid-agent-token", "ngrok-basic-auth-username": "operator_01", "ngrok-basic-auth-password": "safe-password-123" };
const INSTALL = "/api/local/install";

// A new n8n on the page that asks for the secrets of its public link.
async function publicN8n(answer = newN8nResult({ publicAccess: "ngrok", ngrokPublicUrl: `https://${HOST}`, containerServices: ["n8n", "ngrok"] })) {
  const page = await openLocal({ intent: "local-n8n-stack", api: { "POST /api/local/plan": (body) => planFor(body), [`POST ${INSTALL}`]: answer } });
  await page.press("Change how n8n runs");
  await page.press("More options");
  await page.press("#n8n-stack-public-access");
  await page.type("ngrok-hostname", HOST);
  await page.press("Continue");
  return page;
}

const fill = async (page, values = SECRETS) => { for (const [id, value] of Object.entries(values)) await page.type(id, value); };
const empty = (page) => Object.keys(SECRETS).every((id) => page.el(id).value === "");

test("a public link needs its own secrets and its own tick, and each secret is sent once", async () => {
  const page = await publicN8n();
  assert.deepEqual([page.last("/api/local/plan").publicAccess, page.last("/api/local/plan").ngrokHostname], ["ngrok", HOST]);
  assert.equal(page.view(), "secrets-view");
  assert.equal(page.count(INSTALL), 0);
  for (const [change, id, reason] of [
    [{ "ngrok-authtoken": "" }, "ngrok-authtoken", /agent token/u],
    [{ "ngrok-authtoken": "ngrok config add-authtoken fake-agent-token" }, "ngrok-authtoken", /not the ngrok config add-authtoken command/u],
    [{ "ngrok-basic-auth-username": "operator name" }, "ngrok-basic-auth-username", /1–64 letters/u],
    [{ "ngrok-basic-auth-username": "a".repeat(65) }, "ngrok-basic-auth-username", /1–64 letters/u],
    [{ "ngrok-basic-auth-password": "short-pass" }, "ngrok-basic-auth-password", /12–512 characters/u],
    [{ "ngrok-basic-auth-password": "password-with:colon" }, "ngrok-basic-auth-password", /without a colon/u],
  ]) {
    await fill(page, { ...SECRETS, ...change });
    await page.press("Continue");
    assert.equal(page.view(), "secrets-view");
    for (const field of Object.keys(SECRETS)) {
      if (field === id) assert.match(page.el(field).validationMessage, reason);
      else assert.equal(page.el(field).validationMessage, "", `${field} is not blamed for ${id}`);
    }
  }
  await fill(page);
  await page.press("Continue");
  assert.equal(page.title(), "Ready to install n8n");
  assert.ok(page.text().includes(`https://${HOST}`), "the decision names the public address");
  assert.equal(page.el("install-button").disabled, true);
  await page.press("#stack-publish-consent");
  await page.press("Install");
  assert.deepEqual(page.sent(INSTALL), [{ planId: "plan_1", confirmed: true, ngrokAuthtoken: "valid-agent-token", basicAuthUsername: "operator_01", basicAuthPassword: "safe-password-123" }]);
  assert.ok(empty(page));
  assert.equal(Object.values(SECRETS).some((secret) => page.document.documentElement.textContent.includes(secret)), false);
});

test("a strong password can be made and shown, and leaving the page forgets it", async (t) => {
  const page = await publicN8n();
  await page.press("#generate-ngrok-basic-auth-password");
  const field = page.el("ngrok-basic-auth-password");
  assert.match(field.value, /^[0-9a-f]{48}$/u);
  assert.equal(page.document.activeElement, field);
  await page.press("#toggle-ngrok-basic-auth-password");
  assert.deepEqual([field.type, page.el("toggle-ngrok-basic-auth-password").getAttribute("aria-pressed")], ["text", "true"]);
  const made = field.value;
  t.mock.method(globalThis.crypto, "getRandomValues", () => { throw new Error("no randomness"); });
  await page.press("#generate-ngrok-basic-auth-password");
  assert.equal(field.value, made, "a password that could not be made replaces nothing");
  assert.match(page.el("global-error-text").textContent, /Type one with at least 12 characters/u);
  await page.press("Back");
  assert.ok(empty(page));
  assert.equal(field.type, "password");
});

test("a refused public start keeps the plan and asks for the secrets again, only when the server says so", async (t) => {
  for (const [details, view] of [[{ retryablePlan: true, retryableNgrokSetup: true }, "secrets-view"], [{ retryablePlan: "true" }, "install-panel"], [{}, "install-panel"]]) {
    const page = await publicN8n(failure("ngrok did not start.", { status: 400, ...details }));
    await fill(page);
    await page.press("Continue");
    await page.press("#stack-publish-consent");
    await page.press("Install");
    assert.equal(page.view(), view);
    assert.ok(empty(page), "no secret stays after a request");
    assert.equal(page.focused(), "global-error");
    if (view === "secrets-view") {
      const plans = page.count("/api/local/plan");
      await fill(page);
      await page.press("Continue");
      await page.press("Install");
      assert.equal(page.count("/api/local/plan"), plans, "the approved plan is used again");
      assert.equal(page.last(INSTALL).planId, "plan_1");
    }
  }
  const page = await openLocal({ intent: "local-n8n-stack", api: { "POST /api/local/plan": (body) => planFor(body),
    [`POST ${INSTALL}`]: failure("Docker is busy.", { status: 503, code: "local_docker_download_failed", retryablePlan: true }) } });
  const help = [];
  globalThis.relmioGuide = { error: (shown) => help.push(shown), clearError() {} };
  t.after(() => { delete globalThis.relmioGuide; });
  await page.press("Install");
  assert.equal(page.view(), "install-panel");
  assert.deepEqual([help.length, help[0].retryablePlan, help[0].code], [1, false, "local_docker_download_failed"], "its help is about the download, not about secrets");
  await page.press("Install");
  assert.equal(page.count(INSTALL), 2);
  assert.deepEqual(Object.keys(page.last(INSTALL)), ["planId", "confirmed"], "a private n8n is never asked for public secrets");
});
