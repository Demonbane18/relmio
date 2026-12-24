import assert from "node:assert/strict";
import test from "node:test";

import { chatgptAccount, installed, KEY, manageLocal, modelStatus, openLocal, dashboard } from "./helpers/local-page.js";

const N8N = "/api/local/n8n/siwc";
const CODEX = "/api/local/siwc";
const offered = (page, name) => page.row(name).querySelectorAll("button").filter((button) => button.checkVisibility()).map((button) => button.textContent.trim());
const sentAnything = (page) => page.requests.filter(({ method, path }) => method === "POST" && path !== "/api/local/discard");

test("one connection has one row per topic, one open at a time", async () => {
  const page = await manageLocal({ ...installed.chatgpt(), ...installed.stack() }, "ChatGPT");
  assert.equal(page.title(), "Manage ChatGPT");
  assert.equal(page.focused(), "manage-title");
  await page.openRow("Version");
  await page.openRow("Details");
  assert.deepEqual(page.document.querySelectorAll("#manage-rows > details").filter((item) => item.open).map((item) => item.id), ["manage-facts-row"]);
  assert.match(page.text(page.row("Details")), /http:\/\/n8n-openai-oauth:10531\/v1/u);
  await page.press("Copy address");
  assert.deepEqual(page.clipboard, ["http://n8n-openai-oauth:10531/v1"]);
  await page.press("Back");
  assert.equal(page.title(), "On this computer");
  assert.equal(page.focused(), "dashboard-title");
  assert.deepEqual(sentAnything(page), [], "looking at a connection changes nothing");
});

test("the account row offers only what the state of the connection allows", async () => {
  const REFRESH = "Refresh sign-in", PAUSE = "Pause plan use", OUT = "Sign out", USE = "Use ChatGPT plan";
  for (const [services, buttons] of [
    [installed.chatgpt(), [REFRESH, PAUSE, OUT]],
    [installed.chatgpt({ account: chatgptAccount({ planEnabled: false }) }), [USE, OUT]],
    [installed.chatgpt({ account: chatgptAccount({ session: "reauthorize", planEnabled: false }) }), [REFRESH, OUT]],
    [installed.chatgpt({ account: chatgptAccount({ session: "signed-out", planEnabled: false }) }), [REFRESH]],
    [installed.chatgpt({ state: "stopped", account: null }), ["Start"]],
    [installed.chatgpt({ state: "partial", account: null }), ["Repair"]],
  ]) {
    const page = await manageLocal(services, "ChatGPT");
    await page.openRow("ChatGPT account");
    assert.deepEqual(offered(page, "ChatGPT account"), buttons);
  }
});

test("pausing and signing out ask first and send only what identifies the connection", async () => {
  for (const [service, name, route, extra] of [[installed.chatgpt, "ChatGPT", N8N, {}], [installed.codexChat, "Codex Chat Adapter", CODEX, { target: "codex-chat" }]]) {
    for (const [press, action, title, answer] of [
      ["Pause plan use", "disable-plan", "is paused", { account: chatgptAccount({ planEnabled: false }), runtimeStopped: true }],
      ["Sign out", "sign-out", "Signed out of", { account: chatgptAccount({ session: "signed-out", planEnabled: false }), runtimeStopped: true, revocation: "unconfirmed", imagesRevocation: "confirmed" }],
    ]) {
      const page = await manageLocal(service(), name, { [`POST ${route}/manage`]: answer });
      await page.openRow("ChatGPT account");
      await page.press(press);
      assert.ok(page.text(page.el("siwc-refresh")).includes("This computer"));
      await page.press("Cancel");
      assert.equal(page.count(`${route}/manage`), 0);
      await page.press(press);
      await page.press(page.el("siwc-refresh").querySelectorAll("button").find((button) => button.classList.contains("rm-button--primary")));
      assert.deepEqual(page.sent(`${route}/manage`), [{ registrationId: "registration_1", expectedGeneration: "generation_1", action, confirmed: true, ...extra }]);
      assert.ok(page.title().includes(title));
      if (action === "sign-out") {
        assert.match(page.text(), /OpenAI did not confirm that it ended/u);
        assert.match(page.text(), /image sign-in was signed out too/u);
      }
    }
    // An answer for another account, or one that says it still runs, is not a success.
    for (const answer of [{ account: chatgptAccount({ registrationId: "registration_2" }), runtimeStopped: true }, { account: chatgptAccount(), runtimeStopped: false }]) {
      const page = await manageLocal(service(), name, { [`POST ${route}/manage`]: answer });
      await page.openRow("ChatGPT account");
      await page.press("Pause plan use");
      await page.press("Pause");
      assert.match(page.el("global-error-text").textContent, /not confirmed/u);
      assert.equal(page.title(), `Manage ${name}`);
    }
  }
});

test("a paused plan starts again only after background use was allowed, which an app here is not asked", async () => {
  const paused = chatgptAccount({ planEnabled: false });
  const page = await manageLocal(installed.chatgpt({ account: paused }), "ChatGPT", { [`POST ${N8N}/manage`]: { account: chatgptAccount(), runtimeStopped: false } });
  await page.openRow("ChatGPT account");
  await page.press("Use ChatGPT plan");
  assert.equal(page.el("stopped-start").disabled, true);
  await page.press("#local-siwc-background-confirm");
  await page.press("Start");
  assert.deepEqual(page.sent(`${N8N}/manage`), [{ registrationId: "registration_1", expectedGeneration: "generation_1", action: "enable-plan", confirmed: true, backgroundConsent: true }]);
  assert.match(page.text(), /running again/u);
  for (const answer of [{ account: chatgptAccount(), runtimeStopped: true }, { account: paused, runtimeStopped: false }, { account: chatgptAccount({ registrationId: "registration_2" }), runtimeStopped: false }]) {
    const unclear = await manageLocal(installed.chatgpt({ account: paused }), "ChatGPT", { [`POST ${N8N}/manage`]: answer });
    await unclear.openRow("ChatGPT account");
    await unclear.press("Use ChatGPT plan");
    await unclear.press("#local-siwc-background-confirm");
    await unclear.press("Start");
    assert.match(unclear.el("global-error-text").textContent, /not confirmed/u);
    assert.doesNotMatch(unclear.text(), /running again/u);
  }

  const chat = await manageLocal(installed.codexChat({ account: paused }), "Codex Chat Adapter", { [`POST ${CODEX}/manage`]: { account: chatgptAccount(), runtimeStopped: false } });
  await chat.openRow("ChatGPT account");
  await chat.press("Use ChatGPT plan");
  assert.equal(chat.shows("#local-siwc-background-confirm"), false);
  await chat.press("Start");
  assert.deepEqual(chat.last(`${CODEX}/manage`), { registrationId: "registration_1", expectedGeneration: "generation_1", action: "enable-plan", confirmed: true, target: "codex-chat" });
});

test("a connection is removed only after its own tick, and n8n stays", async () => {
  for (const [services, name, route, target, changes] of [
    [installed.chatgpt(), "ChatGPT", "/api/local/n8n/remove", "n8n-openai-oauth", { imagesRevocation: "unknown" }],
    [installed.grok(), "Grok", "/api/local/supergrok/remove", "n8n-supergrok-oauth"],
    [installed.assistant(), "Assistant tools", "/api/local/n8n/assistant/remove", "n8n-ai-assistant"],
    [installed.stack(), "n8n", "/api/local/n8n/stack/remove", "local-n8n-stack", { backups: [{}] }],
  ]) {
    const page = await manageLocal(services, name, { [`POST ${route}`]: { target, removed: true, ...changes } });
    await page.openRow("Remove");
    const remove = page.row("Remove").querySelectorAll("button").find((button) => button.checkVisibility());
    assert.equal(remove.disabled, true);
    if (target === "local-n8n-stack") assert.match(page.text(page.row("Remove")), /deletes your workflows and credentials/u);
    await page.press(page.row("Remove").querySelectorAll("input").find((box) => box.checkVisibility()));
    await page.press(remove);
    assert.deepEqual(page.sent(route), [{ confirmed: true }]);
    assert.equal(page.title(), `${name} is removed`);
    if (changes?.imagesRevocation) assert.match(page.text(), /could not confirm the image sign-out/u);
    if (changes?.backups) assert.match(page.text(), /Copies from earlier updates stay/u);
    // The tick never carries over to the next look.
    page.routes["GET /api/local/dashboard"] = dashboard(services);
    await page.press("Home");
    await page.press(`Manage ${name}`);
    assert.ok(page.row("Remove").querySelectorAll("input").every((box) => !box.checked));

    const unclear = await manageLocal(services, name, { [`POST ${route}`]: { target: "other", removed: true } });
    await unclear.openRow("Remove");
    await unclear.press(unclear.row("Remove").querySelectorAll("input").find((box) => box.checkVisibility()));
    await unclear.press(unclear.row("Remove").querySelectorAll("button").find((button) => button.checkVisibility()));
    assert.match(unclear.el("global-error-text").textContent, /unexpected removal response/u);
    assert.equal(unclear.title(), `Manage ${name}`);
  }
});

test("a connection whose old sign-in is kept offline cannot be removed from here", async () => {
  const page = await manageLocal(installed.chatgpt({ canRemove: false, removalBlockedReason: "legacy-archive", actions: ["setup", "sign-out-chatgpt", "disable-chatgpt-plan"] }), "ChatGPT");
  await page.openRow("Remove");
  assert.deepEqual(offered(page, "Remove"), []);
  assert.equal(page.row("Remove").querySelectorAll("input").some((box) => box.checkVisibility()), false);
  assert.match(page.text(page.row("Remove")), /offline/u);
});

test("n8n settings show the steps without a key", async () => {
  const page = await manageLocal(installed.chatgpt(), "ChatGPT");
  await page.openRow("n8n settings");
  const shown = page.text(page.row("n8n settings"));
  assert.ok(shown.includes("http://n8n-openai-oauth:10531/v1"));
  assert.match(shown, /saved Relmio key|Relmio key/u);
  assert.equal(page.document.querySelectorAll("#manage-n8n-recipe [data-n8n-step=key] code").length, 0);
});

const review = (action, changes = {}) => ({ reviewId: "0f0f0f0f-0000-4000-8000-000000000000", action, installId: "a".repeat(32), modelId: "qwen3:0.6b", endpoint: "http://n8n-local-model:11434/v1",
  modelDigest: null, networkName: "n8n_default", containerName: "relmio-local-model", resourceBudget: { contextTokens: 8192, memoryBytes: 2147483648, cpus: 2 }, removeModelData: action === "remove", ...changes });

test("the private model says how it is, and is removed after a review of the same model", async () => {
  const removed = { target: "n8n-local-model", removed: true, cacheRetained: false };
  for (const [change, answer, title] of [[{}, removed, "Local model is removed"], [{ removeModelData: false }, removed, "Manage Local model"], [{}, { ...removed, cacheRetained: true }, "Manage Local model"]]) {
    const page = await manageLocal(installed.model(), "Local model", { "GET /api/local/model/status": modelStatus("model-ready"),
      "POST /api/local/model/plan": ({ action }) => review(action, change), "POST /api/local/model/apply": answer });
    assert.match(page.el("local-model-state").textContent, /Working/u);
    await page.openRow("Remove");
    assert.equal(page.el("remove-model-button").disabled, true);
    await page.press("#remove-model-confirm");
    await page.press("#remove-model-button");
    assert.equal(page.title(), title);
    if (change.removeModelData === false) assert.equal(page.count("/api/local/model/apply"), 0);
    else assert.deepEqual(page.sent("/api/local/model/apply"), [{ reviewId: review("remove").reviewId, confirmed: true, removeModelData: true }]);
  }
});

const SEARCH = "/api/local/n8n/assistant/searxng";
const searxng = { sandboxUrl: `http://relmio-ai-sandbox-${"b".repeat(32)}:8080`, searxngUrl: `http://relmio-ai-searxng-${"c".repeat(32)}:8080`, n8nContainerName: "n8n-main-1", networkName: "n8n_default", hostPublication: "none", n8nConfigurationRequired: true };
const searchReview = { reviewId: "12345678-1234-4234-8234-123456789abc", target: "n8n-ai-assistant", includeSearxng: true, sandboxApiKeyRotated: false, ...searxng };

const searchOn = { target: "n8n-ai-assistant", endpoint: searxng.sandboxUrl, protocol: "n8n-instance-ai-companion", includeSearxng: true, privilegedRunner: true, n8nSettings: { N8N_INSTANCE_AI_SEARXNG_URL: searxng.searxngUrl },
  deploymentMode: "searxng-enabled", sandboxApiKeyRotated: false, ...searxng };

test("web search is reviewed, asked and turned on, and an answer with a secret is refused", async () => {
  const page = await manageLocal(installed.assistant(), "Assistant tools", { [`POST ${SEARCH}/review`]: searchReview, [`POST ${SEARCH}/enable`]: searchOn });
  await page.openRow("Web search");
  await page.press("Turn on");
  assert.ok(page.text(page.el("siwc-refresh")).includes("n8n-main-1"));
  await page.press("Cancel");
  assert.equal(page.count(`${SEARCH}/enable`), 0);
  await page.press("Turn on");
  await page.press(page.el("siwc-refresh").querySelector(".rm-button--primary"));
  assert.deepEqual(page.sent(`${SEARCH}/enable`), [{ reviewId: searchReview.reviewId, confirmed: true }]);
  assert.ok(page.text(page.row("Web search")).includes(`N8N_INSTANCE_AI_SEARXNG_URL=${searxng.searxngUrl}`));
  assert.equal(page.shows("#enable-assistant-searxng-button"), false);

  for (const [route, answer] of [[`${SEARCH}/review`, { ...searchReview, sandboxApiKey: KEY }], [`${SEARCH}/enable`, { ...searchOn, sandboxApiKey: KEY }], [`${SEARCH}/enable`, { ...searchOn, sandboxApiKeyRotated: true }]]) {
    const refused = await manageLocal(installed.assistant(), "Assistant tools", { [`POST ${SEARCH}/review`]: searchReview, [`POST ${SEARCH}/enable`]: searchOn, [`POST ${route}`]: answer });
    await refused.openRow("Web search");
    await refused.press("Turn on");
    if (route.endsWith("enable")) await refused.press(refused.el("siwc-refresh").querySelector(".rm-button--primary"));
    assert.match(refused.el("global-error-text").textContent, /unexpected Assistant/u);
    assert.equal(refused.document.documentElement.textContent.includes(KEY), false);
  }
});

test("a connection too old to be fixed here says how to replace it", async () => {
  for (const [services, name] of [[installed.grok({ securityRebuild: ["node-base"] }), "Grok"], [installed.claude({ securityRebuild: ["claude-code"] }), "Claude"]]) {
    const page = await openLocal({ api: { "GET /api/local/dashboard": dashboard(services) } });
    await page.press("Show steps");
    assert.equal(page.title(), `Manage ${name}`);
    assert.equal(page.row("Version").open, true);
    assert.match(page.text(page.row("Version")), /security fixes\..*(?:remove|set)/isu);
    assert.equal(page.row("n8n settings"), undefined, "its settings would keep the old one in use");
  }
});

// The adapter's answer as the wizard streams it.
const stream = (...events) => new Response(events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(""),
  { headers: { "content-type": "text/event-stream; charset=utf-8", "x-relmio-stream": "v1" } });

const TEST = "/api/local/chat-test";

async function tester(answers = [], api = {}) {
  const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
  const { kty, n, e } = await crypto.subtle.exportKey("jwk", publicKey);
  const page = await manageLocal(installed.codexChat(), "Codex Chat Adapter", { [`POST ${TEST}/key`]: { keyId: "key_1", expiresAt: "2099-01-01T00:00:00.000Z", algorithm: "RSA-OAEP-256", publicKeyJwk: { kty, n, e } },
    [`POST ${TEST}/models`]: { account: chatgptAccount(), models: [{ slug: "gpt-6-sol", display_name: "GPT-6 Sol" }] }, [`POST ${TEST}/reset`]: { reset: true }, ...api });
  const answer = globalThis.fetch;
  const messages = [];
  globalThis.fetch = (url, options) => {
    if (url !== `${TEST}/message`) return answer(url, options);
    messages.push(JSON.parse(options.body));
    return Promise.resolve(answers.shift());
  };
  const wait = async (done) => { for (let turn = 0; turn < 200 && !done(); turn += 1) await new Promise((resolve) => setTimeout(resolve, 5)); await page.settle(); };
  await page.openRow("Test");
  return { page, messages, privateKey, wait };
}

test("the chat test encrypts the key in the browser and forgets it from the field", async () => {
  const { page, messages, privateKey, wait } = await tester([
    stream(["start", {}], ["progress", { phase: "working" }], ["delta", { text: "Hello <b>there" }], ["terminal", { outcome: "completed", conversationId: "conversation_1" }]),
    stream(["error", { error: "Your plan limit is reached.", status: 429, recovery: "manage-usage", code: "usage_limit_reached" }]),
  ]);
  await page.type("chat-tester-credential", KEY);
  await page.press("Start the test");
  await wait(() => page.shows("#chat-tester-message-form") || page.shows("#chat-tester-error"));
  assert.equal(page.shows("#chat-tester-error"), false);
  assert.equal(page.el("chat-tester-credential").value, "");
  const { encryptedCredential, ...models } = page.last(`${TEST}/models`);
  assert.deepEqual(models, { endpointBaseUrl: "http://127.0.0.1:14501/", keyId: "key_1" });
  assert.equal(Buffer.from(await crypto.subtle.decrypt({ name: "RSA-OAEP" }, privateKey, Buffer.from(encryptedCredential, "base64"))).toString(), KEY);
  assert.equal(JSON.stringify(page.requests).includes(KEY), false, "the key itself is never sent");
  assert.equal(page.document.documentElement.textContent.includes(KEY), false);

  await page.type("chat-tester-input", "Say hello");
  await page.press("Send test message");
  await wait(() => page.el("chat-tester-transcript").getAttribute("aria-busy") === "false");
  assert.deepEqual(messages[0], { endpointBaseUrl: "http://127.0.0.1:14501/", keyId: "key_1", encryptedCredential, input: "Say hello", model: "gpt-6-sol" });
  assert.ok(page.text(page.el("chat-tester-transcript")).includes("Hello <b>there"), "an answer is text");
  await page.type("chat-tester-input", "Again");
  await page.press("Send test message");
  await wait(() => page.shows("#chat-tester-error"));
  assert.equal(messages[1].conversationId, "conversation_1");
  assert.equal(page.focused(), "chat-tester-error");
  assert.equal(page.button("Manage usage").href, "https://chatgpt.com/settings/usage");

  await page.press("Forget the test");
  assert.deepEqual(page.sent(`${TEST}/reset`), [{ keyId: "key_1" }]);
  assert.equal(page.el("chat-tester-transcript").childElementCount, 0);
});

test("a key test that fails clears the key everywhere", async () => {
  const { page, wait } = await tester([], { [`POST ${TEST}/models`]: { account: chatgptAccount({ registrationId: "registration_2" }), models: [{ slug: "gpt-6-sol", display_name: "GPT-6 Sol" }] } });
  await page.type("chat-tester-credential", KEY);
  await page.press("Start the test");
  await wait(() => page.shows("#chat-tester-error"));
  assert.deepEqual(page.sent(`${TEST}/reset`), [{ keyId: "key_1" }]);
  assert.equal(page.el("chat-tester-credential").value, "");
  assert.equal(page.shows("#chat-tester-message-form"), false);
});
