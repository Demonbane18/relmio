import assert from "node:assert/strict";
import test from "node:test";

import { chatgpt, chatgptAccount, dashboard, installed, installResult, manageLocal, n8nFound, openLocal, planFor } from "./helpers/local-page.js";

const open = (services, options = {}) => openLocal({ ...options, api: { "GET /api/local/dashboard": dashboard(services), ...options.api } });
const row = (page, target) => page.document.querySelector(`[data-connection=${target}]`);
const said = (page, target) => page.text(row(page, target)).replace(/\n/gu, " ");
const actions = (page) => page.document.querySelectorAll("[data-dashboard-action]").map((button) => `${button.dataset.dashboardService}:${button.dataset.dashboardAction}`);
const EXPIRED = chatgptAccount({ session: "reauthorize", planEnabled: false });

test("an older install that needs something is one row with one main button", async () => {
  const page = await open(installed.chatgpt({ runtimeUpdateAvailable: true, securityRebuild: ["node-base", "codex-ws"] }));
  assert.equal(page.title(), "On this computer");
  assert.equal(page.document.querySelectorAll("#dashboard-services > li").length, 1);
  assert.equal(said(page, "n8n-openai-oauth"), "ChatGPT A security update is ready Update");
  assert.deepEqual(page.document.querySelectorAll(".rm-button--primary").filter((button) => button.checkVisibility()).map((button) => button.textContent), ["Update"]);
});

test("each row says in plain words how it is and offers the one thing to do", async () => {
  const n8n = (options) => installed.stack(options);
  for (const [services, target, text, action] of [
    [n8n(), "local-n8n-stack", "n8n Running Open n8n", null],
    [n8n({ n8nUpdateAvailable: true }), "local-n8n-stack", "n8n A newer n8n is ready · Open n8n Update n8n", "upgrade"],
    [n8n({ state: "stopped" }), "local-n8n-stack", "n8n Stopped Start", "resume"],
    [{ "local-n8n-stack": { update: "history", actions: ["setup", "upgrade-status"] } }, "local-n8n-stack", "n8n Removed. Its copies are still here. Show copies", null],
    [installed.chatgpt(), "n8n-openai-oauth", "ChatGPT Working · john@example.com", null],
    [installed.chatgpt({ account: EXPIRED }), "n8n-openai-oauth", "ChatGPT Needs a new sign-in Refresh sign-in", "refresh-chatgpt"],
    // An expired sign-in comes before the update, which stays in Manage.
    [installed.chatgpt({ account: EXPIRED, runtimeUpdateAvailable: true }), "n8n-openai-oauth", "ChatGPT Needs a new sign-in Refresh sign-in", "refresh-chatgpt"],
    [installed.chatgpt({ state: "stopped", account: null }), "n8n-openai-oauth", "ChatGPT Stopped Start", "inspect-stopped-chatgpt"],
    [installed.chatgpt({ state: "partial", account: null, runtimeUpdateAvailable: true }), "n8n-openai-oauth", "ChatGPT An update is ready Update", "update-chatgpt"],
    // Claude and Grok can run without a sign-in, so only what is known is said.
    [installed.claude(), "n8n-claude-oauth", "Claude Running, sign-in not checked", null],
    [installed.grok(), "n8n-supergrok-oauth", "Grok Running, sign-in not checked", null],
    [installed.grokHere(), "xai-grok-build", "Grok on this computer Running, sign-in not checked", null],
    [installed.grokHere({ securityRebuild: ["node-base"] }), "xai-grok-build", "Grok on this computer Too old, set it up again Set up again", "setup"],
    [installed.grokHere({ state: "stopped" }), "xai-grok-build", "Grok on this computer Stopped Set up again", "setup"],
    [installed.grokHere({ state: "partial" }), "xai-grok-build", "Grok on this computer Setup did not finish Set up again", "setup"],
    [installed.claude({ state: "partial", runtime: "starting" }), "n8n-claude-oauth", "Claude Starting, about a minute", null],
    [installed.claude({ state: "partial", runtime: "restarting" }), "n8n-claude-oauth", "Claude Keeps stopping Get help", "manage"],
    // A state the server calls healthy never hides an approval that ended or a runtime that stopped.
    [installed.claude({ approvalExpired: true }), "n8n-claude-oauth", "Claude Your checks have expired Renew", "manage-claude"],
    [installed.claude({ runtime: "stopped" }), "n8n-claude-oauth", "Claude Stopped Get help", "manage"],
    [installed.claude({ securityRebuild: ["claude-code"], approvalExpired: true }), "n8n-claude-oauth", "Claude Too old, set it up again Show steps", "manage"],
    [installed.model(), "n8n-local-model", "Local model Working", null],
    [installed.model({ model: { state: "failed", id: "qwen3:0.6b", digest: null } }), "n8n-local-model", "Local model The model did not load Download again", "retry-model"],
  ]) {
    const page = await open(services);
    assert.equal(said(page, target), text);
    assert.deepEqual(page.document.querySelector("#dashboard-services .rm-button--primary")?.dataset.dashboardAction ?? null, action, text);
    // With nothing to fix, a new connection is the next thing to do.
    assert.equal(page.button("Add an AI").classList.contains("rm-button--primary"), action === null, text);
  }
});

test("what needs a person comes first, and only n8n that runs can be opened", async () => {
  const page = await open({ ...installed.stack(), ...installed.model(), ...installed.chatgpt({ account: EXPIRED }) });
  assert.deepEqual(page.document.querySelectorAll("[data-connection]").map((item) => item.dataset.connection), ["n8n-openai-oauth", "local-n8n-stack", "n8n-local-model"]);
  const link = page.button("Open n8n");
  assert.deepEqual([link.href, link.target, link.rel], ["http://localhost:5679", "_blank", "noopener noreferrer"]);
  assert.equal((await open(installed.stack({ state: "stopped" }))).button("Open n8n"), null);
});

test("more than four connections get the wide view, so they still fit one screen", async () => {
  const four = { ...installed.stack(), ...installed.model(), ...installed.chatgpt(), ...installed.claude() };
  const wide = (page) => page.el("dashboard-services").closest(".rm-stage").classList.contains("rm-stage--wide");
  const page = await open(four);
  assert.equal(wide(page), false);
  page.routes["GET /api/local/dashboard"] = dashboard({ ...four, ...installed.grok() });
  await page.press("Check again");
  assert.equal(wide(page), true);
});

test("Grok on this computer can be set up again until it works and is current", async () => {
  const outdated = installed.grokHere({ securityRebuild: ["node-base"], endpoint: "http://127.0.0.1:14600/" });
  for (const [services, offered] of [[installed.grokHere(), false], [outdated, true], [installed.grokHere({ state: "stopped" }), true], [installed.grokHere({ state: "partial" }), true]]) {
    const { state, snapshot } = services["xai-grok-build"];
    const page = await open(services, { api: { "POST /api/local/plan": (body) => planFor(body), "POST /api/local/install": installResult.grokHere() } });
    assert.equal(page.shows("Set up again"), offered, state);
    await page.press("Add an AI");
    await page.press("More");
    assert.equal(page.shows("[data-target=xai-grok-build]"), offered, state);
    await page.press("Back");
    assert.equal(page.title(), "On this computer", "its row is still there");
    if (!offered) continue;
    await page.press("Set up again");
    assert.equal(page.title(), "Ready to install");
    assert.deepEqual(page.last("/api/local/plan"), { target: "xai-grok-build", port: snapshot === outdated["xai-grok-build"].snapshot ? "14600" : "14502" }, "apps keep the address they use");
    assert.match(page.text(page.el("install-facts")), /You get a new key\s+The old one stops working/u);
    await page.press("Install");
    assert.equal(page.title(), "Now connect your app");
    await page.press("Add another AI");
    await page.press("More");
    assert.equal(page.shows("[data-target=xai-grok-build]"), false, "it works now");
  }
});

test("a setup that did not finish is sent only to a way out that is there", async () => {
  for (const [services, name, way] of [
    [installed.chatgpt({ state: "partial", account: null }), "ChatGPT", "Remove"],
    [installed.codexChat({ state: "partial", account: null }), "Codex Chat Adapter", "Repair"],
    [installed.grokHere({ state: "partial" }), "Grok on this computer", "Set up again"],
  ]) {
    const page = await manageLocal(services, name);
    await page.openRow("Details");
    const help = page.el("manage-facts-text").textContent;
    assert.equal(/\bRemove\b/u.test(help), Boolean(page.row("Remove")), `${name}: ${help}`);
    assert.ok(help.includes(way), `${name}: ${help}`);
    if (way === "Repair") await page.openRow("ChatGPT account");
    else if (way === "Set up again") await page.press("Back");
    assert.ok(way === "Remove" ? page.row("Remove") : page.shows(way), `${name} offers ${way}`);
  }
});

test("the three views keep their address and one current link", async () => {
  const page = await open(installed.chatgpt(), { hash: "#dashboard-activity" });
  const current = () => page.document.querySelectorAll("#local-dashboard-nav [aria-current]").map((link) => link.getAttribute("href"));
  assert.equal(page.title(), "Activity");
  assert.deepEqual(current(), ["#dashboard-activity"]);
  page.window.location.hash = "#dashboard-overview";
  page.window.call({ type: "hashchange" });
  assert.equal(page.title(), "On this computer");
  assert.deepEqual(current(), ["#dashboard-overview"]);
  page.window.location.hash = "#elsewhere";
  page.window.call({ type: "hashchange" });
  assert.equal(page.title(), "On this computer");
});

test("Usage reads the counts only while ChatGPT runs, and an older answer never replaces a newer one", async () => {
  const usage = (requests) => ({ state: "ok", since: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-23T12:00:30.000Z", activeDays: 1, peakDay: null, days: [], lastUsageEvent: null,
    totals: { requests, completed: requests, failed: 0, incomplete: 0, input: 0, cached: 0, output: 0, reasoning: 0, total: 5 }, models: [{ id: "gpt-6-sol", requests, total: 5 }] });
  for (const services of [{}, installed.chatgpt({ state: "stopped", account: null })]) {
    const page = await open(services, { hash: "#dashboard-usage" });
    assert.equal(page.count("/api/local/usage/status"), 0);
    assert.equal(page.shows("Refresh usage"), false);
  }
  const answers = [];
  const page = await open(installed.chatgpt(), { hash: "#dashboard-usage", api: { "GET /api/local/usage/status": () => new Promise((resolve) => answers.push(resolve)) } });
  await page.settle();
  await page.press("Home");
  await page.press("Usage");
  assert.equal(answers.length, 2);
  answers[1](usage(222));
  await page.settle();
  answers[0](usage(111));
  await page.settle();
  assert.match(page.text(), /Requests\s*222/u);
  assert.equal(page.text().includes("111"), false);
  assert.ok(page.button("Refresh usage"));
});

test("an earlier setup that did not finish is looked at before anything changes", async () => {
  const session = chatgpt([chatgptAccount({ ownership: "handoff-pending" })]);
  const staged = { "n8n-openai-oauth": { managed: true, state: "staged", staging: { registrationId: "registration_1", installId: "a".repeat(32), stage: "build" }, actions: ["setup"] } };
  const page = await open(staged, { api: { ...session.routes, "GET /api/local/n8n/discover": { containers: [n8nFound()] } } });
  await page.press("Finish setup");
  assert.equal(page.title(), "Finish an earlier setup");
  assert.ok(page.requests.every(({ method, path }) => method === "GET" || path === "/api/local/discard"));
  assert.equal(page.el("local-siwc-recovery").querySelectorAll("select")[0].value, "registration_1");
  assert.deepEqual(actions(page).filter((name) => name.endsWith(":manage")), []);
});
