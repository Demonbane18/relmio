import assert from "node:assert/strict";
import test from "node:test";

import { dashboard, failure, installed, n8nFound, newN8nResult, openLocal, planFor, relmioN8n } from "./helpers/local-page.js";

const INSTALL = "/api/local/install";

test("a new n8n stays private unless a link is asked for", async () => {
  const page = await openLocal({ intent: "local-n8n-stack", api: { "POST /api/local/plan": (body) => planFor(body), [`POST ${INSTALL}`]: newN8nResult() } });
  const { timezone, ...sent } = page.last("/api/local/plan");
  assert.deepEqual(sent, { target: "local-n8n-stack", publicAccess: "none", n8nPort: "5679", assistantMode: "disabled" });
  assert.ok(timezone);
  assert.equal(page.shows("#stack-publish-consent"), false);
  await page.press("Install");
  assert.deepEqual(page.sent(INSTALL), [{ planId: "plan_1", confirmed: true }], "a private n8n never asks for or sends a public secret");
  assert.equal(page.title(), "Your n8n is ready");
  const link = page.button("Open n8n");
  assert.deepEqual([link.href, link.target, link.rel], ["http://localhost:5679", "_blank", "noopener noreferrer"]);
});

test("an AI for a new n8n goes to that n8n, whatever else runs here", async () => {
  const page = await openLocal({ intent: "local-n8n-stack", api: { "POST /api/local/plan": (body) => planFor(body, { found: relmioN8n() }), [`POST ${INSTALL}`]: newN8nResult(),
    "GET /api/local/n8n/discover": { containers: [n8nFound(), relmioN8n()] } } });
  await page.press("Install");
  assert.ok(page.button("Add Assistant tools") === null, "tools for testing are not offered on top");
  await page.press("[data-stack-addon=n8n-supergrok-oauth]");
  assert.equal(page.last("/api/local/plan").n8nContainerId, relmioN8n().containerId);
  assert.equal(page.title(), "Ready to install");
  // The finished setup is forgotten by now, so Back leads to what else can be added.
  await page.press("Back");
  assert.equal(page.title(), "What should Relmio set up?");
  assert.equal(page.shows("[data-target=n8n-openai-oauth]"), true);
  assert.equal(page.shows("[data-target=local-n8n-stack]"), false);
});

test("a n8n that cannot be used is explained as text, never offered", async () => {
  const image = '<img src=x onerror="must-not-run">';
  const candidates = [{ name: "n8n-stopped", image: "n8nio/n8n:latest", reason: "stopped" }, { name: "n8n-custom", image, reason: "derived-image" },
    { name: "<script>", image: "n8n", reason: "stopped" }, { name: "invalid-reason", image: "n8n", reason: "running" }, { name: "invalid-image", image: null, reason: "derived-image" }];
  const page = await openLocal({ intent: "n8n-supergrok-oauth", api: { "GET /api/local/n8n/discover": { containers: [], candidates } } });
  const shown = page.text();
  assert.match(shown, /n8n-stopped is stopped/u);
  assert.ok(shown.includes(image), "the image name is text");
  assert.doesNotMatch(shown, /<script>|invalid-reason|invalid-image/u);
  assert.equal(page.document.querySelectorAll("#main-content img[onerror]").length, 0);
  assert.equal(page.count("/api/local/plan"), 0);

  for (const state of ["paused", "restarting", "removing", "dead"]) {
    const other = await openLocal({ intent: "n8n-supergrok-oauth", api: { "GET /api/local/n8n/discover": { containers: [], candidates: [{ name: "n8n", image: "n8nio/n8n", reason: "stopped", state }] } } });
    assert.ok(other.text().includes(state === "removing" ? "being removed" : state));
    assert.doesNotMatch(other.text(), /Start it/u, state);
  }

  const rejectedNetworks = [["bridge", "default-bridge"], ["host", "host"], ["<script>", "host"], ["bad", "made-up"]].map(([name, reason]) => ({ name, reason }));
  const alone = await openLocal({ intent: "n8n-supergrok-oauth", api: { "GET /api/local/n8n/discover": { containers: [n8nFound({ networks: [], rejectedNetworks })] } } });
  await alone.press("Details");
  assert.match(alone.text(), /default bridge/u);
  assert.match(alone.text(), /host network/u);
  assert.doesNotMatch(alone.text(), /made-up|<script>/u);
  assert.equal(alone.count("/api/local/plan"), 0);
});

test("the n8n from Relmio is picked on its own network, and tools it already has are not added twice", async () => {
  const own = relmioN8n();
  own.networks.unshift({ dockerNetworkId: "2".repeat(64), networkName: "assistant-shared" });
  for (const assistantMode of ["disabled", "sandbox"]) {
    const open = (intent) => openLocal({ intent, api: { "GET /api/local/dashboard": dashboard(installed.stack({ assistantMode, n8nContainerName: own.containerName })),
      "GET /api/local/n8n/discover": { containers: [n8nFound(), own] }, "POST /api/local/plan": (body) => planFor(body, { found: own }) } });
    const page = await open("n8n-supergrok-oauth");
    assert.equal(page.last("/api/local/plan").dockerNetworkId, own.networks[1].dockerNetworkId);
    assert.ok(page.text().includes("Your n8n from Relmio"));
    const tools = await open("n8n-ai-assistant");
    assert.equal(tools.title(), assistantMode === "disabled" ? "Ready to install" : "The tools are already there");
    assert.equal(tools.count("/api/local/plan"), assistantMode === "disabled" ? 1 : 0);
  }
});

const ID = "a".repeat(32);
const REVIEW = "12345678-0123-4567-8901-123456789012";
const UPDATE = "/api/local/n8n/stack/upgrade";
const backup = (changes) => ({ operationId: ID, volume: `relmio-local-n8n-${ID}_n8n-data`, location: `~/.relmio/local/n8n-backups/${ID}`, version: "2.42.5", bytes: 1_048_576, ageMs: 7_200_000, ...changes });
const updated = { pending: false, outcome: "updated", toVersion: "2.50.17", backups: [backup()] };
const outdated = dashboard(installed.stack({ n8nUpdateAvailable: true }));
const plan = { fromVersion: "2.42.5", toVersion: "2.50.17", publicAccess: "ngrok", bytes: 1_048_576, freeBytes: 4_294_967_296, reviewId: REVIEW };

test("an n8n update names what changes, runs after one press and shows how far it is", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let status = { pending: true, phase: "downloading", backups: [] };
  const page = await openLocal({ api: { "GET /api/local/dashboard": outdated, [`POST ${UPDATE}/plan`]: plan, [`POST ${UPDATE}/apply`]: () => status, [`GET ${UPDATE}/status`]: () => status } });
  const next = async (answer) => { status = answer; t.mock.timers.tick(2_000); await page.settle(); };
  await page.press("Update n8n");
  assert.equal(page.title(), "Update n8n now?");
  assert.match(page.text(), /n8n 2\.42\.5 becomes 2\.50\.17/u);
  assert.match(page.text(), /workflows are interrupted/u);
  assert.equal(page.shows("#stack-update-public"), true, "a public link is named before the press");
  assert.equal(page.count(`${UPDATE}/apply`), 0);
  await page.press("#stack-update-submit");
  assert.deepEqual(page.sent(`${UPDATE}/apply`), [{ reviewId: REVIEW, confirmed: true }]);
  assert.match(page.text(), /Downloading/u);
  assert.equal(page.shows("#stack-update-submit"), false);
  await next(failure("Network lost"));
  assert.match(page.text(), /Reconnecting/u);
  await next({ pending: true, phase: "verifying", backups: [] });
  assert.match(page.text(), /Verifying the backup/u);
  await next(updated);
  assert.equal(page.title(), "n8n is updated");
  assert.equal(page.document.activeElement.textContent, "n8n is updated");
  assert.equal(page.window.location.hash, "#dashboard-n8n-update", "a reload comes back to it");
});

test("a kept copy is deleted only after its own tick", async () => {
  let answer = updated;
  const page = await openLocal({ hash: "#dashboard-n8n-update", api: { "GET /api/local/dashboard": dashboard(installed.stack()), [`GET ${UPDATE}/status`]: () => answer,
    [`POST ${UPDATE}/delete-backup`]: () => { answer = { ...updated, backups: [] }; return { operationId: ID, deleted: true }; } } });
  await page.press("#stack-backup-delete");
  assert.match(page.text(), /cannot undo it/u);
  assert.equal(page.el("stack-update-submit").disabled, true);
  await page.press("#stack-update-confirm");
  await page.press("#stack-update-submit");
  assert.deepEqual(page.sent(`${UPDATE}/delete-backup`), [{ operationId: ID, confirmed: true }]);
  assert.equal(page.shows("#stack-backup"), false);
  assert.match(page.text(), /Backup deleted/u);

  // A copy from a failed update may hold newer work than n8n itself.
  answer = { pending: false, stackState: "stopped", backups: [backup({ failed: true, bytes: null, ageMs: 0 }), backup({ operationId: "b".repeat(32) })] };
  const failed = await openLocal({ hash: "#dashboard-n8n-update", api: { "GET /api/local/dashboard": dashboard(installed.stack()), [`GET ${UPDATE}/status`]: () => answer } });
  assert.equal(failed.title(), "Saved copies");
  assert.match(failed.text(), /may contain newer work/u);
  await failed.press("#stack-backup-delete");
  assert.match(failed.text(), /may contain newer work/u);
});

test("an update that broke off is seen at once and recovered without a new review", async () => {
  const unfinished = (update, action) => dashboard({ "local-n8n-stack": { managed: true, state: "partial", update, actions: [action] } });
  let answer = { pending: true, outcome: "recovery-required", backups: [] };
  const page = await openLocal({ api: { "GET /api/local/dashboard": unfinished("recovery-required", "recover-upgrade"), [`GET ${UPDATE}/status`]: () => answer,
    [`POST ${UPDATE}/recover`]: () => { answer = { pending: false, outcome: "restored", fromVersion: "2.42.5", phase: "starting", backups: [] }; return answer; } } });
  assert.equal(page.title(), "The update did not finish");
  assert.match(page.text(), /work.*may be missing/iu);
  assert.equal(page.shows("#stack-backup"), false);
  await page.press("Home");
  assert.match(page.text(page.document.querySelector("[data-connection]")), /The last update did not finish/u);
  await page.press("Recover");
  await page.press("#stack-update-submit");
  assert.deepEqual(page.sent(`${UPDATE}/recover`), [{ confirmed: true }]);
  assert.equal(page.title(), "Your previous n8n is back");

  const running = await openLocal({ api: { "GET /api/local/dashboard": unfinished("running", "upgrade-status"), [`GET ${UPDATE}/status`]: { pending: true, phase: "stopping", backups: [] } } });
  assert.equal(running.title(), "Updating n8n");
  await running.press("Home");
  assert.match(running.text(running.document.querySelector("[data-connection]")), /Updating now/u);
  assert.equal(running.button("Manage n8n"), null, "nothing else is offered while it runs");
});

test("a refused or failed update says what is true and where the data is", async () => {
  for (const [answer, title, text] of [
    [failure("Relmio could not verify this stack.", { status: 409, code: "ATTESTATION_FAILED" }), "Check the n8n update", /could not verify/u],
    [{ pending: false, code: "INSUFFICIENT_SPACE", error: "Free up Docker storage. Nothing was changed.", backups: [backup()] }, "n8n was not updated", /Nothing was changed/u],
    [{ pending: false, outcome: "restored", phase: "checking", fromVersion: "2.42.5", backups: [] }, "n8n was not updated", /Nothing was changed/u],
    [{ pending: true, outcome: "recovery-required", recoveryFailed: true }, "The update did not finish", /original data.*Docker.*n8n-backups/iu],
  ]) {
    const page = await openLocal({ hash: "#dashboard-n8n-update", api: { "GET /api/local/dashboard": dashboard(installed.stack()), [`GET ${UPDATE}/status`]: answer } });
    assert.equal(page.title(), title);
    assert.match(page.text(), text);
    assert.equal(page.shows("#stack-update-help"), Boolean(answer.recoveryFailed));
  }
});
