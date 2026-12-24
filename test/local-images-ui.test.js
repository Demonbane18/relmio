import assert from "node:assert/strict";
import test from "node:test";

import { chatgpt, chatgptAccount, failure, installed, installResult, KEY, manageLocal, n8nFound, openLocal, planFor } from "./helpers/local-page.js";

const IMAGES = "/api/local/n8n/siwc/images";
const IMAGE_ATTEMPT = "attempt_1";
const image = (state, changes = {}) => ({ state, targetId: "target_1", account: null, ...changes });
const pending = (changes = {}) => image("pending", { pending: { attemptId: IMAGE_ATTEMPT, userCode: "ABCD-12345", verificationUrl: "https://evil.example/device", expiresAt: "2099-01-01T00:00:00.000Z", polling: true, ...changes } });

test("images are asked about only for a running connection of its own, and start after their own tick", async () => {
  for (const [services, shown] of [[installed.chatgpt(), true], [installed.chatgpt({ state: "stopped", account: null }), false], [installed.chatgpt({ account: chatgptAccount({ ownership: "handoff-pending" }) }), false], [installed.codexChat(), false]]) {
    const page = await manageLocal(services, services["codex-chat"] ? "Codex Chat Adapter" : "ChatGPT");
    assert.equal(Boolean(page.row("Images")), shown);
    assert.equal(page.count(`${IMAGES}/status`), 0, "nothing is asked before the row is opened");
  }
  const page = await manageLocal(installed.chatgpt(), "ChatGPT", { [`POST ${IMAGES}/status`]: image("off"), [`POST ${IMAGES}/action`]: pending() });
  await page.openRow("Images");
  assert.deepEqual(page.sent(`${IMAGES}/status`), [{ registrationId: "registration_1" }]);
  assert.match(page.text(page.row("Images")), /isn't the official Sign in with ChatGPT/u);
  assert.equal(page.el("installed-images-start").disabled, true);
  await page.press("#installed-images-confirm");
  await page.press("Sign in for images");
  assert.deepEqual(page.sent(`${IMAGES}/action`), [{ targetId: "target_1", action: "login-start", confirmed: true }]);
  assert.equal(page.el("installed-images-code").textContent, "ABCD-12345");
  const link = page.el("installed-images-link");
  assert.deepEqual([link.href, link.target, link.rel], ["https://auth.openai.com/codex/device", "_blank", "noopener noreferrer"], "the address never comes from the answer");
  assert.equal(page.document.activeElement, link);
});

test("a pending image code is checked every five seconds, never from a hidden tab, and ends with the answer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let answer = pending();
  const page = await manageLocal(installed.chatgpt(), "ChatGPT", { [`POST ${IMAGES}/status`]: pending(), [`POST ${IMAGES}/login-status`]: () => answer });
  await page.openRow("Images");
  const tick = async () => { t.mock.timers.tick(5_000); await page.settle(); };
  await tick();
  assert.deepEqual(page.sent(`${IMAGES}/login-status`), [{ targetId: "target_1", attemptId: IMAGE_ATTEMPT }]);
  page.document.hidden = true;
  await tick();
  assert.equal(page.count(`${IMAGES}/login-status`), 1);
  page.document.hidden = false;
  page.document.call({ type: "visibilitychange" });
  t.mock.timers.tick(0);
  await page.settle();
  assert.equal(page.count(`${IMAGES}/login-status`), 2);
  answer = image("signed-in", { account: { email: "john@example.com", planType: "plus" } });
  await tick();
  assert.match(page.text(page.row("Images")), /Images are on for john@example\.com/u);
  assert.equal(page.el("installed-images-code").textContent, "");
  await tick();
  assert.equal(page.count(`${IMAGES}/login-status`), 3, "the checks stop");
  // Leaving the connection stops them as well.
  answer = pending();
  const left = await manageLocal(installed.chatgpt(), "ChatGPT", { [`POST ${IMAGES}/status`]: pending(), [`POST ${IMAGES}/login-status`]: () => answer });
  await left.openRow("Images");
  await left.press("Back");
  await tick();
  assert.equal(left.count(`${IMAGES}/login-status`), 0);
});

test("an image sign-in is cancelled or signed out only on purpose, and an unconfirmed end is said", async () => {
  const waiting = await manageLocal(installed.chatgpt(), "ChatGPT", { [`POST ${IMAGES}/status`]: pending({ polling: false, userCode: undefined }), [`POST ${IMAGES}/action`]: image("off") });
  await waiting.openRow("Images");
  assert.equal(waiting.shows("#installed-images-link"), false, "a sign-in from elsewhere shows no code");
  waiting.window.confirm = () => false;
  await waiting.press("Cancel image sign-in");
  assert.equal(waiting.count(`${IMAGES}/action`), 0);
  waiting.window.confirm = () => true;
  await waiting.press("Cancel image sign-in");
  assert.deepEqual(waiting.sent(`${IMAGES}/action`), [{ targetId: "target_1", action: "login-cancel", confirmed: true, attemptId: IMAGE_ATTEMPT }]);

  const answers = [image("off", { revocationId: "revocation_1", revocation: "unconfirmed" }), image("off", { revocation: "unconfirmed" })];
  const page = await manageLocal(installed.chatgpt(), "ChatGPT", { [`POST ${IMAGES}/status`]: image("signed-in"), [`POST ${IMAGES}/action`]: () => answers.shift() });
  await page.openRow("Images");
  assert.equal(page.el("installed-images-signout").disabled, true);
  await page.press("#installed-images-signout-confirm");
  await page.press("Sign out of images");
  assert.match(page.text(page.row("Images")), /did not confirm sign-out.*only for a retry/u);
  assert.equal(page.shows("#installed-images-start"), false, "no new sign-in before the old one ended");
  await page.press("#installed-images-signout-confirm");
  await page.press("Retry image sign-out");
  assert.equal(page.last(`${IMAGES}/action`).revocationId, "revocation_1");
  assert.match(page.text(page.row("Images")), /may remain valid at OpenAI/u);
});

test("an image answer that arrives after leaving is dropped", async () => {
  let answer;
  const page = await manageLocal({ ...installed.chatgpt(), ...installed.grok() }, "ChatGPT", { [`POST ${IMAGES}/status`]: () => new Promise((resolve) => { answer = resolve; }) });
  page.find(page.row("Images").querySelector("summary")).click();
  await page.settle();
  answer(pending());
  page.el("installed-images").open = false;
  await page.settle();
  await page.press("Back");
  await page.press("Manage Grok");
  assert.equal(page.document.documentElement.textContent.includes("ABCD-12345"), false);
});

// A finished ChatGPT setup, with images ticked before the install or not.
async function install(api, { images = true, result = {} } = {}) {
  const page = await openLocal({ intent: "n8n-openai-oauth", api: { ...chatgpt().routes, "GET /api/local/n8n/discover": { containers: [n8nFound()] }, "POST /api/local/plan": (body) => planFor(body),
    "POST /api/local/install": installResult.chatgpt(result), ...api } });
  await page.press("Continue");
  await page.press("#local-background-consent");
  if (images) {
    await page.press("Details");
    await page.press("#local-install-images-confirm");
  }
  await page.press("Install");
  assert.ok(page.text().includes(KEY), "the key stays in sight whatever the images do");
  return page;
}

test("images start right after an install that asked for them, and never on their own", async () => {
  const without = await install({}, { images: false });
  assert.equal(without.requests.some(({ path }) => path.startsWith(IMAGES)), false);
  assert.equal(without.shows("#installed-images"), false);

  const page = await install({ [`POST ${IMAGES}/status`]: image("off"), [`POST ${IMAGES}/action`]: pending() });
  assert.deepEqual(page.sent(`${IMAGES}/action`), [{ targetId: "target_1", action: "login-start", confirmed: true }]);
  await page.press(page.el("installed-images").querySelector("summary"));
  assert.equal(page.el("installed-images-code").textContent, "ABCD-12345");
  assert.equal(page.count(`${IMAGES}/status`), 1, "opening the row asks nothing twice");
  page.routes[`POST ${IMAGES}/action`] = image("off");
  await page.press("Cancel image sign-in");
  assert.deepEqual(page.last(`${IMAGES}/action`), { targetId: "target_1", action: "login-cancel", confirmed: true, attemptId: IMAGE_ATTEMPT });
  assert.equal(page.el("installed-images-code").textContent, "");
});

test("an image sign-in that cannot start says so beside the working connection", async () => {
  for (const [api, result, asked] of [
    [{ [`POST ${IMAGES}/status`]: failure("Docker timed out.", { status: 500 }) }, {}, 1],
    [{ [`POST ${IMAGES}/status`]: image("off"), [`POST ${IMAGES}/action`]: failure("Refused.", { status: 500 }) }, {}, 1],
    [{ [`POST ${IMAGES}/status`]: image("unavailable") }, {}, 1],
    // A connection that was not checked is never asked to start one.
    [{}, { readiness: "unverified" }, 0],
  ]) {
    const page = await install(api, { result });
    assert.equal(page.count(`${IMAGES}/status`), asked);
    assert.match(page.text(page.el("installed-images")), /Not started/u);
    assert.equal(page.shows("#global-error"), false);
  }
});

test("a pending image check tells a lost connection, a refusal and an expired code apart", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [answer, text] of [[failure("Lost"), /could not be checked/u], [image("off", { outcome: "declined" }), /was declined/u], [image("off", { outcome: "expired" }), /expired before it was used/u]]) {
    const page = await manageLocal(installed.chatgpt(), "ChatGPT", { [`POST ${IMAGES}/status`]: pending(), [`POST ${IMAGES}/login-status`]: answer });
    await page.openRow("Images");
    t.mock.timers.tick(5_000);
    await page.settle();
    assert.match(page.text(page.row("Images")), text);
  }
});
