import assert from "node:assert/strict";
import test from "node:test";
import { PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE, modelRuntimeNotice } from "../src/local-model/runtime.js";
import { ROUTES, failure, modelStatus, openRoute } from "./helpers/route-page.js";

const DISCOVER = "POST /api/discover";
const found = { containers: [{ name: "n8n", image: "n8nio/n8n" }] };
// An answer that waits until the test lets it arrive.
function held(answer) {
  let release;
  const arrived = new Promise((resolve) => { release = () => resolve(answer); });
  return { answer: () => arrived, release };
}

for (const [page, route] of Object.entries(ROUTES)) {
  test(`${page} locks every other control while a step runs and gives each back as it was`, async () => {
    const f = await openRoute(page);
    assert.equal(f.focused(), "selection-title", "a check nobody pressed leads to the first view's title");
    const controls = f.document.querySelectorAll("button, input, select, textarea, summary, a[href]");
    const locks = () => controls.map((control) => [control.disabled, control.getAttribute("tabindex")]);
    await f.press("#selection-panel summary");
    const before = locks();
    const steps = f.el("route-steps-content");
    const { answer, release } = held(found);
    f.routes[DISCOVER] = answer;
    f.asked();
    await f.press("#refresh-button");
    assert.equal(f.document.body.dataset.operationBusy, "true");
    assert.equal(steps.getAttribute("aria-busy"), "true");
    for (const live of ["operation-progress", "status-message"]) {
      assert.equal(f.el(live).closest("[aria-busy=true]"), null, `${live} is announced outside the busy step`);
    }
    assert.equal(f.said("operation-progress-label"), "Looking for n8n");
    assert.equal(f.focused(), "operation-progress", "the working panel holds the focus of its disabled button");
    assert.ok(controls.every((control) => control.disabled || control.getAttribute("tabindex") === "-1"));
    // Tab still moves on. Nothing else reaches a control, and a second step cannot start.
    const reaches = (node, type, more) => node.dispatchEvent({ type, bubbles: true, preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {}, stopImmediatePropagation() { this.stopped = true; }, ...more });
    const summary = f.document.querySelector("#selection-panel summary");
    assert.equal(reaches(summary, "keydown", { key: "Tab" }), true);
    assert.equal(reaches(summary, "keydown", { key: "Enter" }), false);
    for (const type of ["click", "pointerdown", "beforeinput", "input", "change", "submit"]) assert.equal(reaches(f.el("host"), type), false, type);
    assert.deepEqual(f.asked(), ["/api/discover"]);

    release();
    await f.settle();
    assert.equal(f.document.body.dataset.operationBusy, "false");
    assert.equal(steps.getAttribute("aria-busy"), "false");
    assert.equal(f.shows("#operation-progress"), false);
    assert.deepEqual(locks(), before, "a control that was off stays off");
    assert.equal(f.focused(), "refresh-button", "the focus returns to the control that started it");
  });

  test(`${page} gives the controls back after a failed step and leaves the focus on the error`, async () => {
    const f = await openRoute(page, { api: { [`POST ${route.plan}`]: failure("Docker did not answer.", { status: 502 }) } });
    await route.review(f);
    assert.equal(f.said("error-text"), "Docker did not answer.");
    assert.equal(f.focused(), "error-message");
    assert.equal(f.document.body.dataset.operationBusy, "false");
    // The next try clears the error, and its new view takes the focus of the button that is gone.
    f.routes[`POST ${route.plan}`] = route.api[`POST ${route.plan}`];
    await f.press(page === "claude-vps" ? "#prepare-button" : "#selection-continue");
    assert.equal(f.shows("#error-message"), false);
    assert.equal(f.focused(), "review-title");
    assert.equal(f.count(route.apply), 0);
  });
}

test("the elapsed time counts on without announcing the step again", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const f = await openRoute("supergrok-vps");
  const { answer, release } = held(found);
  f.routes[DISCOVER] = answer;
  await f.again();
  const said = [f.said("operation-progress-label"), f.el("operation-progress-bar").getAttribute("aria-valuetext")];
  t.mock.timers.tick(65_000);
  assert.equal(f.said("operation-progress-elapsed"), "01:05");
  assert.equal(f.el("operation-progress-elapsed").getAttribute("datetime"), "PT65S");
  assert.equal(f.el("operation-progress-elapsed").closest("[aria-live]").getAttribute("aria-live"), "off");
  assert.deepEqual([f.said("operation-progress-label"), f.el("operation-progress-bar").getAttribute("aria-valuetext")], said);
  release();
  await f.settle();
});

const STATUS = "POST /api/vps/local-model/status";
const OPERATION = "POST /api/vps/local-model/operation-status";
const APPLY = "POST /api/vps/local-model/apply";
const progress = (state, completedBytes = null, totalBytes = null) => modelStatus("downloading", { operation: { state, completedBytes, totalBytes } });

test("a model download shows its bytes, waits while the tab is hidden, and leads to the n8n steps", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await openRoute("local-model-vps");
  await ROUTES["local-model-vps"].review(f);
  await f.press("#apply");
  assert.equal(f.panel(), "download-panel");
  assert.equal(f.shows("#manage-steps"), false);
  const bar = f.el("progress-bar");
  const poll = async (answer) => {
    f.routes[OPERATION] = answer;
    t.mock.timers.tick(2_500);
    await f.settle();
  };
  f.document.hidden = true;
  await poll(progress("downloading", 250_000_000, 500_000_000));
  assert.equal(f.count("/api/vps/local-model/operation-status"), 0, "a hidden tab asks nothing");
  f.document.hidden = false;
  f.document.call({ type: "visibilitychange" });
  await f.settle();
  assert.equal(f.count("/api/vps/local-model/operation-status"), 1);
  assert.equal(f.said("progress-text"), "0.25 GB of 0.50 GB");
  assert.equal(bar.getAttribute("aria-valuenow"), "50");
  await poll(progress("downloading", 600_000_000, 500_000_000));
  assert.equal(bar.getAttribute("aria-valuenow"), "100");
  await poll(progress("downloading", 600_000_000));
  assert.equal(bar.hasAttribute("aria-valuenow"), false);
  assert.equal(bar.classList.contains("rm-progress--indeterminate"), true);
  await poll(progress("verifying", 500_000_000, 500_000_000));
  assert.equal(f.said("progress-text"), "Testing the model.");
  f.routes[STATUS] = modelStatus("model-ready");
  await poll(modelStatus("model-ready"));
  assert.equal(f.panel(), "settings-panel");
  assert.equal(f.said("selected-model"), "qwen3:0.6b");
  assert.equal(f.shows("#install-success"), true);
});

test("a download that changed under the page is an error, not progress", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await openRoute("local-model-vps", { api: { [STATUS]: modelStatus("downloading"), [OPERATION]: { ...progress("downloading", 1, 2), installId: "b".repeat(32) } } });
  t.mock.timers.tick(2_500);
  await f.settle();
  assert.match(f.said("error-text"), /operation identity changed/u);
  assert.equal(f.said("progress-text"), "Checking the download.");
});

test("each state of the model has one answer, and Manage offers only what works there", async () => {
  const outdated = modelRuntimeNotice(PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE);
  const withdrawn = modelRuntimeNotice(PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE, true);
  for (const [status, title, action, retry, steps] of [
    [modelStatus("model-ready"), /working/u, null, false, true],
    [modelStatus("model-ready", outdated), /needs an update/u, "Remove", false, true],
    [modelStatus("model-error", withdrawn), /needs an update/u, "Remove", false, false],
    ...["runtime-ready", "partial", "model-error"].map((state) => [modelStatus(state), /did not finish/u, "Try again", true, false]),
  ]) {
    const f = await openRoute("local-model-vps", { api: { [STATUS]: status } });
    assert.match(f.title(), title, status.state);
    assert.equal(f.shows("#state-action") ? f.said("state-action") : null, action, status.state);
    assert.equal(f.said("runtime-warning"), status.runtimeWarning ?? "", "the full notice stays in Details");
    await f.press("Manage");
    assert.deepEqual([!f.el("review-retry").hidden, f.shows("#manage-steps")], [retry, steps], status.state);
  }
  const unavailable = await openRoute("local-model-vps", { api: { [STATUS]: { state: "unavailable" } } });
  assert.match(unavailable.title(), /can't check/u);
  assert.equal(unavailable.shows("#manage-button"), false, "nothing changes on a server that could not be checked");
});

test("removing the model needs its own consent, which is sent with the reviewed plan", async () => {
  const f = await openRoute("local-model-vps", { api: { [STATUS]: modelStatus("model-ready") } });
  await f.manage("#review-remove");
  assert.equal(f.panel(), "review-panel");
  assert.equal(f.last("/api/vps/local-model/plan").clearModelCache, true);
  assert.equal(f.said("review-server"), "root@203.0.113.10");
  assert.equal(f.el("cache-confirm").checked, false);
  assert.equal(f.el("apply").disabled, true);
  await f.press("#cache-confirm");
  Object.assign(f.routes, { [APPLY]: { state: "absent" }, [STATUS]: { state: "absent" } });
  await f.press("#apply");
  assert.deepEqual(f.sent("/api/vps/local-model/apply"), [{ containerName: "n8n", networkName: "n8n_default", planId: "reviewed", action: "remove", confirmed: true, clearModelCache: true }]);
  assert.match(f.title(), /removed/u);
  await f.press("#state-action");
  assert.equal(f.panel(), "selection-panel");
  // An install has no such question: its one press under the named server confirms it.
  await f.press("#selection-continue");
  assert.equal(f.shows("#cache-confirm-row"), false);
  assert.equal(f.el("apply").disabled, false);
});

test("an altered model plan is refused before it can be confirmed", async () => {
  const { [`POST ${ROUTES["local-model-vps"].plan}`]: plan } = ROUTES["local-model-vps"].api;
  for (const change of [{ publishedPorts: [11434] }, { existingN8nRestarts: 1 }, { endpoint: "http://203.0.113.20/v1" }, { runtimeImage: "ollama/ollama:latest" }, { sharedRootBootstrap: null }]) {
    const f = await openRoute("local-model-vps", { api: { "POST /api/vps/local-model/plan": (body) => ({ ...plan(body), ...change }) } });
    await f.press("#selection-continue");
    assert.match(f.said("error-text"), /reviewed model action is invalid/u, Object.keys(change)[0]);
    assert.equal(f.panel(), "selection-panel");
    assert.equal(f.el("apply").disabled, true);
  }
});

test("Relmio suggests a model for the server's memory and says when there is not enough", async () => {
  for (const [memory, model] of [[3.8, "qwen3:0.6b"], [7.7, "qwen3.5:2b"], [15.6, "qwen3.5:4b"], [31, "qwen3.5:9b"], [null, "qwen3:0.6b"]]) {
    const f = await openRoute("local-model-vps", { api: { "GET /api/ssh/host-report": memory ? { host: { memoryBytes: Math.round(memory * 1024 ** 3) } } : {} } });
    assert.equal(f.el("model").value, model, `${memory} GB`);
    await f.press("#selection-continue");
    assert.equal(f.last("/api/vps/local-model/plan").modelId, model);
  }
  const small = await openRoute("local-model-vps", { api: { "GET /api/ssh/host-report": { host: { memoryBytes: 2 * 1024 ** 3 } } } });
  assert.match(small.title(), /too small/u);
  assert.equal(small.shows("#selection-continue"), false);
});

const ASSISTANT_PLAN = "POST /api/assistant/plan";
const assistantPlan = ROUTES.assistant.api[ASSISTANT_PLAN];

test("the Assistant's plan reference stays opaque and only its own approval installs it", async () => {
  const opaque = "opaque plan/with-symbols:+=";
  const f = await openRoute("assistant", { api: { [ASSISTANT_PLAN]: (body) => ({ ...assistantPlan(body), planId: opaque }) } });
  await f.press("#selection-continue");
  assert.equal(f.el("install-confirm").checked, false);
  assert.equal(f.el("install-button").disabled, true);
  await f.press("#install-confirm");
  await f.press("#install-button");
  assert.deepEqual(f.sent("/api/assistant/install"), [{ containerName: "n8n", networkName: "n8n_default", includeSearxng: false, rotateKey: false, planId: opaque, confirmed: true }]);
  for (const planId of ["", "bad\nplan"]) {
    const bad = await openRoute("assistant", { api: { [ASSISTANT_PLAN]: (body) => ({ ...assistantPlan(body), planId }) } });
    await bad.press("#selection-continue");
    assert.match(bad.said("error-text"), /unexpected plan reference/u);
    assert.equal(bad.panel(), "selection-panel");
  }
});

test("the Assistant's Back withdraws the approval, and a changed key choice needs a new plan", async () => {
  const f = await openRoute("assistant");
  await f.press("#selection-continue");
  await f.press("#install-confirm");
  await f.press("#cancel-review");
  assert.equal(f.panel(), "selection-panel");
  assert.equal(f.el("install-confirm").checked, false);
  assert.equal(f.el("install-button").disabled, true);
  await f.press("#selection-panel .rm-disclosure > summary");
  await f.press("#rotate-key");
  await f.press("#include-searxng");
  await f.press("#selection-continue");
  assert.equal(f.said("review-key"), "Replaced");
  assert.equal(f.shows("#review-search-row"), true);
  await f.press("#install-confirm");
  await f.press("#install-button");
  assert.equal(f.sent("/api/assistant/plan").length, 2);
  const { rotateKey, includeSearxng } = f.last("/api/assistant/install");
  assert.deepEqual([rotateKey, includeSearxng], [true, true]);
  assert.equal(f.panel(), "settings-panel");
  assert.equal(f.said("sandbox-api-key"), "one-time-sandbox-key");
  assert.equal(f.said("searxng-url"), "http://relmio-ai-searxng:8080");
  assert.equal(f.shows("#install-success"), true);
  f.leave();
  assert.equal(f.said("sandbox-api-key"), "", "leaving the page ends the key");
});

test("an update that keeps the sandbox key shows none, and a kept backup is said aloud", async () => {
  const f = await openRoute("assistant", { api: {
    [ASSISTANT_PLAN]: (body) => ({ ...assistantPlan(body), existingInstallId: "a".repeat(32) }),
    "POST /api/assistant/install": { sandboxUrl: "http://relmio-ai-sandbox:8080", deploymentMode: "updated", includeSearxng: false, n8nSettings: {}, backupRetained: true },
  } });
  await f.press("#selection-continue");
  assert.equal(f.said("install-button"), "Update");
  await f.press("#install-confirm");
  await f.press("#install-button");
  assert.equal(f.shows("#sandbox-key-step"), false);
  assert.match(f.said("sandbox-key-value"), /Keep the one/u);
  assert.match(f.said("error-text"), /\.previous backup/u);
});

test("the Assistant tools wait for n8n's own Assistant", async () => {
  for (const status of ["disabled", "unverified"]) {
    const f = await openRoute("assistant", { api: { "POST /api/networks": { networks: ["n8n_default"], recommended: "n8n_default", instanceAi: { status } } } });
    assert.equal(f.panel(), "state-panel", status);
    assert.equal(f.guideErrors.at(-1).code, `n8n_assistant_module_${status}`);
    await f.press("#state-panel .rm-disclosure > summary");
    assert.equal(f.shows("#module-help"), true);
    // Changing n8n cannot skip the module.
    await f.press("#state-other");
    assert.equal(f.el("selection-continue").disabled, true);
    assert.equal(f.count("/api/assistant/plan"), 0);
  }
});
