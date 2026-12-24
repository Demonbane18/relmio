import assert from "node:assert/strict";
import test from "node:test";
import { failure, openRoute, sshIdentity } from "./helpers/route-page.js";

const absent = { state: "absent" };
const healthy = { state: "healthy", installId: "a".repeat(32) };
const issued = { ...healthy, clientKey: "b".repeat(64), credentialShownOnce: true };
const LOCK = "/docker/n8n-openai-oauth/.supergrok-operation.lock";
const code = { state: "pending", userCode: "ABCD-EFGH", verificationUrl: "https://accounts.x.ai/device" };

const STATUS = "POST /api/vps/supergrok/status";
const LOGIN = "POST /api/vps/supergrok/login-status";
const APPLY = "POST /api/vps/supergrok/apply";
const plan = ({ action, containerName, networkName }) => ({ action, containerName, networkName, planId: "reviewed", operationLockPath: LOCK,
  temporaryBuildStatePath: ["install", "sign-in", "sign-out"].includes(action) ? `${LOCK}/buildx` : null });

// The page on a verified server with one n8n and nothing installed.
async function open(api = {}, options = {}) {
  const f = await openRoute("supergrok-vps", { ...options, api: {
    [STATUS]: absent, [LOGIN]: { state: "idle" }, [APPLY]: issued, "POST /api/vps/supergrok/plan": plan, ...api,
  } });
  return Object.assign(f, {
    // The server answers an action and has this status afterwards.
    after(answer, status) { f.routes[APPLY] = () => { f.routes[STATUS] = status; return answer; }; },
    async confirm() {
      if (f.shows("#confirm-row")) await f.press("#confirm-action");
      await f.press("#apply-button");
    },
    async install(answer = issued, status = healthy) {
      await f.press("#selection-continue");
      f.after(answer, status);
      await f.confirm();
    },
    receipt: () => [f.said("key-receipt-value"), f.shows("#copy-receipt"), f.shows("#key-receipt")],
  });
}
// A sign-in that waits on the server, and the next answer about it.
const waiting = { ...healthy, credentialActionRunning: true };
async function poll(t, f, login, status = f.routes[STATUS]) {
  Object.assign(f.routes, { [LOGIN]: login, [STATUS]: status });
  t.mock.timers.tick(2_000);
  await f.settle();
}

test("an install needs its own consent and one press under the named server", async () => {
  const f = await open();
  assert.equal(f.panel(), "selection-panel");
  await f.press("#selection-continue");
  assert.equal(f.panel(), "review-panel");
  assert.equal(f.said("review-server"), "root@203.0.113.10");
  assert.equal(f.shows("#review-notice"), true);
  assert.match(f.said("review-summary"), /temporary root-only folder/u);
  assert.equal(f.el("confirm-action").checked, false);
  assert.equal(f.el("apply-button").disabled, true);
  f.after(issued, healthy);
  await f.confirm();
  assert.deepEqual(f.sent("/api/vps/supergrok/apply"), [{ action: "install", containerName: "n8n", networkName: "n8n_default",
    planId: "reviewed", operationLockPath: LOCK, temporaryBuildStatePath: `${LOCK}/buildx`, confirmed: true }]);
  // A fresh install is signed out, so the sign-in comes next with the key still on screen.
  assert.equal(f.panel(), "sign-in-panel");
  assert.equal(f.said("sign-in-server"), "root@203.0.113.10");
  assert.deepEqual(f.receipt(), [issued.clientKey, true, true]);
  assert.equal(f.said("key-receipt-place"), "For root@203.0.113.10:22, network n8n_default.");
});

test("an altered SuperGrok build boundary is refused before anything can be confirmed", async () => {
  const f = await open({ "POST /api/vps/supergrok/plan": (body) => ({ ...plan(body), operationLockPath: "/tmp/other" }) });
  await f.press("#selection-continue");
  assert.match(f.said("error-text"), /build boundary is invalid/u);
  assert.equal(f.panel(), "selection-panel");
  assert.equal(f.el("apply-button").disabled, true);
});

test("one press starts the Grok sign-in, and the code leads on to the n8n steps", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await open();
  await f.install();
  f.after({ state: "pending", installId: healthy.installId }, waiting);
  f.asked();
  await f.press("#sign-in-panel [data-action=sign-in]");
  assert.deepEqual(f.asked().slice(0, 2), ["/api/vps/supergrok/plan", "/api/vps/supergrok/apply"]);
  assert.deepEqual(f.document.querySelectorAll("#sign-in-panel [data-action]").filter((button) => !button.hidden).map((button) => button.dataset.action),
    ["cancel-sign-in"], "a waiting sign-in can only be cancelled");
  await poll(t, f, code);
  assert.equal(f.said("device-code"), "ABCD-EFGH");
  assert.equal(f.el("device-link").href, code.verificationUrl);
  assert.equal(f.shows("#device-link"), true);
  await poll(t, f, { state: "complete" }, healthy);
  assert.equal(f.panel(), "settings-panel");
  assert.equal(f.said("sign-in-value"), "Signed in");
  assert.equal(f.said("device-code"), "", "the used code leaves the page");
  assert.equal(f.said("client-key"), issued.clientKey);
  assert.deepEqual(f.receipt(), ["", false, false]);
  assert.equal(f.shows("#install-success"), true);
});

test("the sign-in request names the reviewed plan and its own confirmation", async () => {
  const f = await open({ [STATUS]: healthy });
  await f.press("#sign-in-panel [data-action=sign-in]");
  assert.deepEqual(f.last("/api/vps/supergrok/plan"), { action: "sign-in", containerName: "n8n", networkName: "n8n_default" });
  assert.deepEqual(f.last("/api/vps/supergrok/apply"), { ...plan({ action: "sign-in", containerName: "n8n", networkName: "n8n_default" }), confirmed: true });
});

test("a code that expires, a refused or a cancelled sign-in asks for a new one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [state, words] of [["expired", /expired/u], ["failed", /did not work/u], ["cancelled", /cancelled/u]]) {
    const f = await open({ [STATUS]: waiting, [LOGIN]: { state: "pending" } });
    assert.equal(f.panel(), "sign-in-panel", "a sign-in that waits on the server is picked up after a reload");
    await poll(t, f, code);
    await poll(t, f, { state }, healthy);
    assert.equal(f.panel(), "sign-in-panel", state);
    assert.match(f.said("login-state"), words);
    assert.equal(f.shows("#device-link"), false);
    assert.equal(f.shows("#sign-in-panel [data-action=sign-in]"), true);
  }
});

test("a failed sign-in check is said in sight once, and checking goes on while the code works", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lost = failure("The server did not answer in time.", { status: 504 });
  const f = await open({ [STATUS]: waiting, [LOGIN]: { state: "pending" } });
  await poll(t, f, code);
  await poll(t, f, lost);
  assert.equal(f.shows("#error-message"), true);
  assert.equal(f.said("error-text"), lost.message);
  assert.equal(f.focused(), "error-message");
  assert.equal(f.said("device-code"), "ABCD-EFGH", "the code still works");
  // The same failure again leaves the focus where the person put it.
  const cancel = f.find("#sign-in-panel [data-action=cancel-sign-in]");
  cancel.focus();
  await poll(t, f, lost);
  assert.equal(f.document.activeElement, cancel);
  // A check that works takes the error away, and the sign-in leads on.
  await poll(t, f, code);
  assert.equal(f.shows("#error-message"), false);
  await poll(t, f, { state: "complete" }, healthy);
  assert.equal(f.said("sign-in-value"), "Signed in");
});

test("a server connection that ends during the sign-in says why the page is back at its form", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await open({ [STATUS]: waiting, [LOGIN]: { state: "pending" } });
  await poll(t, f, code);
  assert.equal(f.shows("#approval-note"), false, "the sign-in still changes this server");
  f.server.identity = null;
  await poll(t, f, code);
  assert.equal(f.panel(), "ssh-panel");
  assert.equal(f.shows("#error-message"), true);
  assert.equal(f.said("error-text"), "Connect to the VPS first.");
  assert.equal(f.focused(), "error-message");
  assert.equal(f.shows("#approval-note"), true);
  f.asked();
  await poll(t, f, code);
  assert.deepEqual(f.asked(), [], "an attempt that ended is not checked again");
});

test("sign-in checks wait for a running step and for a hidden tab", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await open({ [STATUS]: waiting, [LOGIN]: { state: "pending" } });
  await poll(t, f, code);
  const checks = () => f.count("/api/vps/supergrok/login-status");
  let before = checks();
  f.document.hidden = true;
  await poll(t, f, code);
  assert.equal(checks(), before, "a hidden tab asks nothing");
  f.document.hidden = false;
  for (let shown = 0; shown < 2; shown += 1) f.document.call({ type: "visibilitychange" });
  await f.settle();
  assert.equal(checks(), before + 1, "one check when the tab comes back");
  let refuse;
  f.routes["POST /api/vps/supergrok/plan"] = () => new Promise((resolve, reject) => { refuse = () => reject(failure("No plan.")); });
  await f.press("#sign-in-panel [data-action=cancel-sign-in]");
  before = checks();
  await poll(t, f, code);
  assert.equal(checks(), before, "a running step goes first");
  refuse();
  await f.settle();
  assert.equal(f.said("error-text"), "No plan.");
  await poll(t, f, code);
  assert.equal(checks(), before + 1);
  assert.equal(f.said("error-text"), "No plan.", "a check that works does not take another step's error away");
  f.leave();
  await poll(t, f, code);
  assert.equal(checks(), before + 1, "leaving the page ends the checks");
});

test("signing out never counts as a sign-in", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await open({ [STATUS]: healthy, [LOGIN]: { state: "complete" } });
  // The server remembers only the last account action, so Relmio does not claim more.
  assert.equal(f.title(), "Relmio is running");
  assert.equal(f.said("sign-in-value"), "Not checked");
  await f.manage("[data-action=sign-out]");
  assert.equal(f.panel(), "review-panel");
  assert.equal(f.shows("#confirm-row"), false);
  assert.equal(f.count("/api/vps/supergrok/apply"), 0);
  f.after({ state: "pending", installId: healthy.installId }, waiting);
  await f.press("#apply-button");
  assert.match(f.title(), /Signing out/u);
  await poll(t, f, { state: "complete" }, healthy);
  assert.equal(f.said("sign-in-value"), "Not signed in");
  assert.equal(f.panel(), "sign-in-panel");
});

test("an unfinished install can only be removed, with its own consent", async () => {
  const f = await open({ [STATUS]: { ...healthy, state: "partial" } });
  assert.equal(f.el("route-state").dataset.tone, "warning");
  assert.equal(f.shows("#manage-button"), false);
  assert.deepEqual(f.managed(), ["remove"]);
  await f.press("#state-action");
  assert.equal(f.panel(), "review-panel");
  assert.equal(f.shows("#review-notice"), false);
  assert.equal(f.el("apply-button").disabled, true);
  f.after({ state: "absent", removed: true }, absent);
  await f.confirm();
  assert.equal(f.title(), "Grok is removed");
});

test("an install whose check fails afterwards keeps its key, says that it is done and can be checked again", async () => {
  const f = await open();
  await f.install(issued, failure("The remote command timed out.", { status: 504 }));
  assert.equal(f.said("state-text"), "It is done. The remote command timed out.");
  assert.deepEqual(f.receipt(), [issued.clientKey, true, true]);
  assert.doesNotMatch(f.text(), /Nothing changed|only looked/u);
  f.routes[STATUS] = healthy;
  await f.press("#state-action");
  assert.equal(f.panel(), "sign-in-panel");
  assert.deepEqual(f.receipt(), [issued.clientKey, true, true]);
});

test("a server that changed right after an install keeps the bearer in the receipt only", async () => {
  const f = await open();
  await f.press("#selection-continue");
  await f.press("#confirm-action");
  f.routes[APPLY] = () => {
    f.server.identity = { ...sshIdentity, generation: 2 };
    return issued;
  };
  f.asked();
  await f.press("#apply-button");
  assert.deepEqual(f.asked(), ["/api/vps/supergrok/apply"], "no further read on the changed connection");
  assert.deepEqual(f.receipt(), [issued.clientKey, true, true], "the successful response is not discarded");
  assert.equal(f.el("client-key") === null, true);
  assert.equal(f.panel(), "ssh-panel");
  assert.match(f.said("error-text"), /^It is done\. .*authenticated VPS changed/u);
});

test("the live key field needs a status for the same installation on the same server", async () => {
  // A first status that reports another installation.
  const other = await open();
  await other.install(issued, { ...healthy, installId: "c".repeat(32) });
  assert.equal(other.el("client-key") === null, true, "the bearer is not offered as the current one");
  assert.deepEqual(other.receipt(), [issued.clientKey, true, true]);

  // The server changes while its status is read.
  const moved = await open();
  await moved.press("#selection-continue");
  moved.routes[STATUS] = () => {
    moved.server.identity = { ...sshIdentity, host: "203.0.113.20", generation: 2 };
    return healthy;
  };
  await moved.confirm();
  assert.equal(moved.el("client-key") === null, true);
  assert.deepEqual(moved.receipt(), [issued.clientKey, true, true]);
  assert.equal(moved.panel(), "ssh-panel");
});

test("a kept operation lock shows its note with the bearer, and removal clears the receipt", async () => {
  const f = await open();
  await f.install({ ...issued, operationLockRetained: true });
  assert.deepEqual(f.receipt(), [issued.clientKey, true, true]);
  assert.equal(f.shows("#key-receipt-lock"), true);
  assert.equal(f.el("install-success").hidden, true, "a kept lock is not a clean install");
  await f.manage("[data-action=remove]");
  f.after({ state: "absent", removed: true }, absent);
  await f.confirm();
  assert.deepEqual(f.receipt(), ["", false, false]);
  assert.equal(f.el("client-key") === null, true);
});

test("SuperGrok drops a typed Relmio key with the server, n8n, network or key it was typed for", async () => {
  for (const [reason, leave] of Object.entries({
    container: (f) => f.change("container", "other"),
    network: (f) => f.change("network", "proxy"),
    disconnect: (f) => f.disconnect(),
    pagehide: (f) => f.leave(),
  })) {
    const f = await open({ [STATUS]: healthy, [LOGIN]: { state: "complete" },
      "POST /api/discover": { containers: [{ name: "n8n", image: "n8nio/n8n", recommended: true }, { name: "other", image: "n8nio/n8n" }] },
      "POST /api/networks": { networks: ["n8n_default", "proxy"], recommended: "n8n_default" } });
    await f.manage("[data-panel=settings-panel]");
    await f.press("#settings-panel summary");
    await f.type("saved-client-key", "typed-for-the-old-server");
    await leave(f);
    assert.equal(f.el("saved-client-key").value, "", reason);
    assert.equal(JSON.stringify(f.requests).includes("typed-for"), false, reason);
  }
});

test("SuperGrok's key card shows its value whenever the n8n steps are off screen", async () => {
  const f = await open();
  await f.install();
  assert.deepEqual(f.receipt(), [issued.clientKey, true, true]);
  await f.manage("[data-panel=settings-panel]");
  assert.deepEqual(f.receipt(), ["", false, false], "the steps show the key");
  await f.press("Manage");
  assert.deepEqual(f.receipt(), [issued.clientKey, true, true]);
  f.leave();
  assert.equal(f.document.documentElement.textContent.includes(issued.clientKey), false, "leaving the page ends the key");
});

test("SuperGrok stops asking for the Grok page once that sign-in is off screen", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const prompt = (await open({ [STATUS]: healthy })).said("login-state");
  for (const [reason, end] of Object.entries({
    cancel: async (f) => {
      f.after({ state: "cancelled", installId: healthy.installId }, healthy);
      await f.press("#sign-in-panel [data-action=cancel-sign-in]");
    },
    "another server": async (f) => { f.server.identity = null; await poll(t, f, code); },
  })) {
    const f = await open({ [STATUS]: waiting, [LOGIN]: { state: "pending" } });
    await poll(t, f, code);
    assert.match(f.said("login-state"), /enter this code/u);
    await end(f);
    assert.equal(f.shows("#login-panel"), false, reason);
    assert.equal(f.said("device-code"), "", reason);
    assert.equal(f.said("login-state"), prompt, `${reason} puts the page's own line back`);
  }
});

test("nothing says that nothing changed once an action was sent, also not to a screen reader", async () => {
  const f = await open();
  await f.press("#selection-continue");
  await f.press("#cancel-review");
  assert.equal(f.panel(), "selection-panel");
  assert.equal(f.said("status-message"), "Nothing was changed.");
  await f.press("#selection-continue");
  f.routes[APPLY] = failure("The remote command timed out.", { status: 504, remoteOutcomeUnknown: true });
  await f.confirm();
  assert.equal(f.guideErrors.at(-1).remoteOutcomeUnknown, true);
  assert.equal(f.el("apply-button").disabled, true, "a sent plan cannot be sent again");
  assert.doesNotMatch(f.said("status-message"), /nothing/iu);
});

test("the model check sends only the typed key and learns whether Grok is signed in", async () => {
  const f = await open({ [STATUS]: healthy, [LOGIN]: { state: "complete" }, "POST /api/vps/supergrok/models": { status: 200, models: ["<b>grok-build</b>"] } });
  await f.manage("[data-panel=settings-panel]");
  await f.press("#settings-panel summary");
  await f.type("saved-client-key", "separate-key");
  await f.press("#models-button");
  assert.deepEqual(f.last("/api/vps/supergrok/models"), { installId: healthy.installId, clientKey: "separate-key" });
  assert.equal(f.el("saved-client-key").value, "");
  assert.match(f.said("models-result"), /<b>grok-build<\/b>/u, "model names are shown as text");
  assert.equal(f.said("sign-in-value"), "Signed in");
  f.routes["POST /api/vps/supergrok/models"] = { status: 401, code: "login_required" };
  await f.press("#models-button");
  assert.equal(f.said("sign-in-value"), "Not signed in");
});
