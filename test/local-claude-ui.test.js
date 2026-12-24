import assert from "node:assert/strict";
import test from "node:test";

import { formatLocalDateTime } from "../src/ui/time.js";
import { CLAUDE_RELEASE, dashboard, failure, installed, installResult, KEY, n8nFound, openLocal, planFor } from "./helpers/local-page.js";

const TARGET = "n8n-claude-oauth";
const EXPIRES = "2099-01-07T10:00:00.000Z";
const REVIEW = ["officialBinaryReviewed", "effectivePolicyReviewed", "nativeAuthAndBillingReviewed", "policyChangesControlled"];
const ALL = Object.fromEntries(REVIEW.map((key) => [key, true]));
const STATUS = "/api/local/claude/status";
const snapshot = (changes) => installed.claude(changes)[TARGET].snapshot;
const status = (state, changes) => ({ target: TARGET, managed: ["healthy", "partial"].includes(state), state, snapshot: ["healthy", "partial"].includes(state) ? snapshot(changes) : null });
const setup = async (answer = installResult.claude()) => {
  const page = await openLocal({ intent: TARGET, api: { "GET /api/local/n8n/discover": { containers: [n8nFound()] }, "POST /api/local/plan": (body) => planFor(body), "POST /api/local/install": answer } });
  assert.equal(page.title(), "Check four things yourself");
  return page;
};
const tickAll = async (page, kind) => { for (const key of REVIEW) await page.press(`[data-claude-${kind}=${key}]`); };
// From the four checks to the press on Install.
const install = async (page) => {
  await page.press("Continue");
  await page.press("#local-background-consent");
  await page.press("Install");
};
const manage = async (services, api) => {
  const page = await openLocal({ api: { "GET /api/local/dashboard": dashboard(services), ...api } });
  await page.press("Manage Claude");
  return page;
};
const openRow = (page, id) => page.press(page.el(id).querySelector("summary"));

test("a date is short and local, and a bad one is nothing", () => {
  assert.equal(formatLocalDateTime(EXPIRES), new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(EXPIRES)));
  for (const value of ["not-a-date", "", null, undefined, Number.NaN]) assert.equal(formatLocalDateTime(value), "");
});

test("Claude is installed only with all four checks, which a new plan asks again", async () => {
  const page = await setup();
  assert.match(page.text(), /Unofficial\. Anthropic's rules may forbid this/u);
  assert.match(page.text(), /I checked that Claude Code 2\.0\.31 is the official version\.\s+Checksum 99999999…99999999\./u, "the first check names what to compare");
  assert.equal(page.text().includes(CLAUDE_RELEASE.executableSha256), false);
  assert.equal(page.button("How do I check these?").href, "https://relmio.jpfusin.tech/docs/claude-subscription");
  for (const key of REVIEW) {
    assert.equal(page.el("claude-review-continue").disabled, true, `${key} is still open`);
    await page.press(`[data-claude-review=${key}]`);
  }
  await page.press("Continue");
  assert.equal(page.title(), "Ready to install");
  assert.match(page.text(), /Anthropic's rules may forbid this/u, "the notice stays beside the button");
  assert.equal(page.count("/api/local/install"), 0);

  await page.press("Back");
  await page.press("[data-claude-review=officialBinaryReviewed]");
  assert.equal(page.el("claude-review-continue").disabled, true);
  assert.equal(page.el("install-button").disabled, true, "a check that was taken back also closes Install");
  await page.press("[data-claude-review=officialBinaryReviewed]");
  await page.press("Continue");
  await page.press("Change n8n");
  await page.press("Continue");
  assert.equal(page.view(), "claude-review");
  assert.ok(REVIEW.every((key) => !page.find(`[data-claude-review=${key}]`).checked));
  await tickAll(page, "review");
  await page.press("Details");
  assert.ok(page.text().includes(CLAUDE_RELEASE.executableSha256), "the full checksum is one press away");
  await install(page);
  assert.deepEqual(page.sent("/api/local/install"), [{ planId: "plan_1", confirmed: true, review: ALL }]);
});

test("a new Claude shows its key once, then the sign-in that only the person can do", async () => {
  const page = await setup();
  await tickAll(page, "review");
  await install(page);
  assert.equal(page.title(), "Now connect n8n");
  assert.equal(page.el("claude-copy-key").dataset.guideState, "fresh");
  assert.equal(page.document.documentElement.textContent.split(KEY).length, 2, "one element holds the key");
  await page.press("Copy key");
  assert.deepEqual(page.clipboard, [KEY]);
  assert.ok(page.text(page.el("done-sign-in")).includes("relmio claude companion login"));
  await page.press("Details");
  const expiry = page.el("install-result-list").querySelector("time");
  assert.deepEqual([expiry.dateTime, expiry.textContent], [EXPIRES, formatLocalDateTime(EXPIRES)]);
  assert.match(page.el("ready-install-notes").textContent, /does not prove Claude model access/u);
  page.routes["GET /api/local/dashboard"] = dashboard(installed.claude());
  await page.press("Home");
  assert.equal(page.el("claude-copy-key").dataset.guideState, "none");
  assert.equal(page.document.documentElement.textContent.includes(KEY), false);

  for (const change of [{ hostPublication: "127.0.0.1" }, { credentialShownOnce: false }, { endpoint: "http://elsewhere:14502/v1" }, { models: ["claude-fable-5"] }, { token: "secret" }]) {
    const refused = await setup(installResult.claude(change));
    await tickAll(refused, "review");
    await install(refused);
    assert.notEqual(refused.view(), "done-view");
    assert.equal(refused.document.documentElement.textContent.includes(KEY), false);
  }
});

test("Manage names how Claude runs, and gives advice when it does not", async () => {
  for (const [runtime, guide, help] of [["running", "running", false], ["starting", "starting", false], ["restarting", "not-running", true], ["unhealthy", "not-running", true], ["stopped", "stopped", true]]) {
    const page = await manage(installed.claude({ state: runtime === "running" ? "healthy" : "partial", runtime }));
    await openRow(page, "claude-sign-in");
    assert.equal(page.el("claude-runtime-status").dataset.guideState, guide);
    assert.equal(page.shows("#claude-runtime-help"), help, runtime);
    const time = page.el("claude-approval-status").querySelector("time");
    assert.deepEqual([time.dateTime, time.textContent], [EXPIRES, formatLocalDateTime(EXPIRES)]);
  }
  const old = await manage(installed.claude({ securityRebuild: ["claude-code"], approvalExpired: true }));
  assert.equal(old.el("claude-approval").hidden, true, "renewing would keep the old one in use");
  await openRow(old, "claude-sign-in");
  assert.equal(old.shows("#claude-login-command"), false);
  assert.ok(old.button("Sign out"), "signing out stays possible");
});

test("a starting Claude is read again every 30 seconds, seven times at most, and never from a hidden tab", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const next = async (page) => { t.mock.timers.tick(30_000); await page.settle(); };
  const starting = (answer) => manage(installed.claude({ state: "partial", runtime: "starting" }), { [`GET ${STATUS}`]: answer });
  const shown = (page) => page.el("claude-runtime-status").textContent;

  let answer = status("partial", { runtime: "starting" });
  const page = await starting(() => answer);
  await next(page);
  assert.equal(page.count(STATUS), 1);
  page.document.hidden = true;
  await next(page);
  assert.equal(page.count(STATUS), 1);
  page.document.hidden = false;
  page.document.call({ type: "visibilitychange" });
  t.mock.timers.tick(0);
  await page.settle();
  assert.equal(page.count(STATUS), 2, "one read when the tab shows again");
  answer = status("healthy", { runtime: "running" });
  await next(page);
  assert.equal(shown(page), "Running");
  await next(page);
  assert.equal(page.count(STATUS), 3, "a settled state is not read again");

  const never = await starting(() => status("partial", { runtime: "starting" }));
  for (let read = 0; read < 9; read += 1) await next(never);
  assert.equal(never.count(STATUS), 7);
  assert.match(shown(never), /Not confirmed/u);

  for (const [read, text] of [[status("absent"), /Not found/u], [status("unavailable"), /Could not be checked/u], [failure("Lost"), /Starting/u], [{ ...status("healthy"), token: "secret" }, /Starting/u]]) {
    const other = await starting(() => { if (read instanceof Error) throw read; return read; });
    await next(other);
    assert.match(shown(other), text);
  }

  const left = await starting(() => status("partial", { runtime: "starting" }));
  await left.press("Back");
  await next(left);
  assert.equal(left.count(STATUS), 0);
});

test("the sign-in check trusts only a claude.ai login and claims no model access", async () => {
  for (const [answer, guide, text] of [
    [{ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" }, "ready", /Signed in with claude\.ai \(max\)\. This does not prove model access/u],
    [{ loggedIn: true, authMethod: "api_key", subscriptionType: null }, "waiting", /Not signed in with claude\.ai/u],
    [{ loggedIn: false, authMethod: null, subscriptionType: null }, "waiting", /Run the command in your terminal/u],
    [{ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max", email: "x@example.com" }, "unchecked", /not been checked/u],
    [{ loggedIn: "true", authMethod: "claude.ai", subscriptionType: null }, "unchecked", /not been checked/u],
  ]) {
    const page = await manage(installed.claude(), { "POST /api/local/claude/auth-status": answer });
    await openRow(page, "claude-sign-in");
    assert.equal(page.el("claude-auth-status").dataset.guideState, "unchecked");
    await page.press("Check sign-in");
    assert.equal(page.el("claude-auth-status").dataset.guideState, guide);
    assert.match(page.el("claude-auth-status").textContent, text);
    assert.equal(page.shows("#global-error"), guide === "unchecked");
    assert.equal(page.el("manage-status").textContent, { ready: "Running and signed in", waiting: "Running, but not signed in" }[guide] ?? "Running, sign-in not checked",
      "the line under the title says the same");
  }
});

test("the checks are renewed only with all four answers", async () => {
  const later = "2099-02-01T10:00:00.000Z";
  const page = await manage(installed.claude({ approvalExpired: true }), { "POST /api/local/claude/renew": { target: TARGET, changed: true, expiresAt: later } });
  await openRow(page, "claude-approval");
  assert.match(page.text(page.row("Your checks")), /I checked that Claude Code 2\.0\.31 is the official version\.\s+Checksum 99999999…99999999\./u);
  assert.ok(page.button("How do I check these?"));
  for (const key of REVIEW) {
    assert.equal(page.el("claude-renew").disabled, true);
    await page.press(`[data-claude-renew=${key}]`);
  }
  await page.press("#claude-renew");
  assert.deepEqual(page.sent("/api/local/claude/renew"), [{ confirmed: true, review: ALL }]);
  assert.equal(page.el("claude-approval-status").querySelector("time").dateTime, later);
  assert.equal(page.el("claude-runtime-status").dataset.guideState, "starting", "renewing restarts it");
  assert.equal(page.el("claude-renew").disabled, true);
  assert.ok(REVIEW.every((key) => !page.find(`[data-claude-renew=${key}]`).checked));
  await page.openRow("Details");
  assert.ok(page.text(page.row("Details")).includes(CLAUDE_RELEASE.executableSha256));

  // An approval from an earlier Relmio does not name its release. Nothing is made up then.
  const unnamed = installed.claude({ approvalExpired: true });
  for (const name of Object.keys(CLAUDE_RELEASE)) delete unnamed[TARGET].snapshot[name];
  const older = await manage(unnamed);
  await openRow(older, "claude-approval");
  assert.match(older.text(older.row("Your checks")), /I checked that Claude Code is the official version\./u);
  assert.doesNotMatch(older.text(older.row("Your checks")), /Checksum|undefined/u);
});

test("signing out of Claude asks first and names this computer", async () => {
  const page = await manage(installed.claude(), { "POST /api/local/claude/sign-out": { target: TARGET, changed: true } });
  await openRow(page, "claude-sign-in");
  await page.press("Sign out");
  assert.ok(page.text(page.el("siwc-refresh")).includes("This computer"));
  await page.press("Cancel");
  assert.equal(page.count("/api/local/claude/sign-out"), 0);
  await page.press("Sign out");
  await page.press(page.el("siwc-refresh").querySelector(".rm-button--primary"));
  assert.deepEqual(page.sent("/api/local/claude/sign-out"), [{ confirmed: true }]);
  assert.match(page.text(), /signed out/u);
});

test("removing Claude keeps its sign-in only when asked, and a changed choice needs a new tick", async () => {
  for (const [keep, loginKept, text] of [[false, false, /sign-in is deleted/u], [true, true, /is kept for the next setup/u], [true, false, /could not keep the Claude sign-in/u]]) {
    const page = await manage(installed.claude(), { "POST /api/local/claude/remove": { target: TARGET, removed: true, loginKept } });
    await openRow(page, "manage-removal");
    assert.match(page.el("claude-remove-confirm-copy").textContent, /and my Claude sign-in in it for good/u);
    await page.press("#claude-remove-confirm");
    if (keep) {
      await page.press("#claude-keep-login");
      assert.deepEqual([page.el("claude-remove-confirm").checked, page.el("claude-remove").disabled], [false, true]);
      assert.match(page.el("claude-remove-confirm-copy").textContent, /keep my Claude sign-in/u);
      await page.press("#claude-remove-confirm");
    }
    await page.press("#claude-remove");
    assert.deepEqual(page.sent("/api/local/claude/remove"), [{ confirmed: true, ...(keep ? { keepLogin: true } : {}) }]);
    assert.equal(page.title(), "Claude is removed");
    assert.match(page.text(), text);
  }
});

test("the model check clears the typed key and accepts only allowed Claude models", async () => {
  for (const [models, valid] of [[["claude-sonnet-5-6"], true], [["claude-fable-5"], false], [["claude-sonnet-5-6", "claude-sonnet-5-6"], false], [["gpt-6"], false]]) {
    const page = await manage(installed.claude(), { "POST /api/local/claude/models": { models } });
    await openRow(page, "claude-models-row");
    await page.type("claude-probe-key", KEY);
    await page.press("Check models");
    assert.deepEqual(page.sent("/api/local/claude/models"), [{ clientKey: KEY }]);
    assert.equal(page.el("claude-probe-key").value, "");
    assert.equal(page.shows("#global-error"), !valid);
    if (valid) assert.match(page.el("claude-model-check-note").textContent, /claude-sonnet-5-6\. No Claude prompt was sent/u);
  }
});
