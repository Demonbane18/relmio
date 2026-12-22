import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { HOSTING_PROVIDERS } from "../src/domain/hosting-providers.js";
import { bindWizardNavigation, wizardApiError } from "../src/ui/session.js";
import { connectView, findingError, recommendedContainer, sameSshIdentity, topFinding } from "../src/ui/ssh-form.js";
import { formatLocalDateTime } from "../src/ui/time.js";

const source = await readFile(new URL("../src/ui/claude-vps.js", import.meta.url), "utf8");
const fields = ["officialBinaryReviewed", "effectivePolicyReviewed", "nativeAuthAndBillingReviewed", "policyChangesControlled"];
const candidate = { version: "2.1.352", arch: "amd64", platform: "linux-x64", executableSha256: "a".repeat(64) };
const installation = { installId: "a".repeat(32), network: "n8n_default", arch: "amd64", models: ["claude-sonnet-5-5"], expiresAt: "2026-11-11T12:00:00Z", approvalExpired: false, container: "running", endpoint: "http://relmio-claude:14502/v1" };
const status = { state: "installed", candidate, installation, loginCommand: "ssh -t root@fixture.example sh /docker/n8n-openai-oauth/claude/login.sh" };
const settle = () => new Promise(resolve => setImmediate(resolve));
const sshIdentity = { host: "fixture.example", port: 22, fingerprint: `SHA256:${"a".repeat(43)}`, username: "root", authentication: "password",
  privilege: "root", loginUid: 0, effectiveUid: 0, scope: "vps", generation: 1 };

function fixture({ after = async () => {}, adoptCurrent = async () => { throw new Error("Connect to the VPS first."); }, initialReply } = {}) {
  let identity = sshIdentity;
  const nodes = new Map();
  const calls = [];
  const guideErrors = [];
  // The DOM helpers record what the page asked them to show; the pure ones are real.
  const shown = { nextSteps: [], findings: [], cleared: 0, bound: [] };
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, {
      id, value: "", textContent: "", checked: false, hidden: false, disabled: false, isConnected: true,
      dataset: {}, handlers: {}, attributes: new Map(), children: [],
      classList: { toggle(name, on) { this[name] = on; } },
      addEventListener(name, fn) { this.handlers[name] = fn; },
      setAttribute(name, value) { this.attributes.set(name, value); },
      getAttribute(name) { return this.attributes.get(name) ?? null; },
      removeAttribute(name) { this.attributes.delete(name); }, toggleAttribute() {},
      querySelector() { return this; }, querySelectorAll() { return models; },
      focus() { context.document.activeElement = this; }, scrollIntoView() {}, closest() { return null; },
      getBoundingClientRect() { return { top: 100, bottom: 130 }; }, getClientRects() { return this.hidden ? [] : [{}]; },
      replaceChildren(...children) { this.children = children; if (["container", "network"].includes(this.id)) this.value = children[0]?.value ?? ""; }, append(...children) { this.children.push(...children); },
    });
    return nodes.get(id);
  };
  const reviews = fields.map(field => { const input = element(field); input.dataset.review = field; return input; });
  const models = [element("sonnet")]; models[0].value = "claude-sonnet-5-5"; models[0].checked = true;
  const actions = ["install", "replace", "renew", "sign-out", "remove"].map(action => { const button = element(action); button.dataset.action = action; return button; });
  element("container").value = "n8n"; element("network").value = "n8n_default";
  let reply = initialReply ?? (path => {
    if (path === "/api/vps/claude/status") return status;
    if (path === "/api/vps/claude/auth-status") return { loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" };
    if (path === "/api/vps/claude/models") return { models: ["claude-sonnet-5-5"] };
    return {};
  });
  const context = {
    readWizardSession: () => "fixture-token", initWizardTopbar() {}, wizardApiError, formatLocalDateTime, sameSshIdentity,
    renderConnectRecipe() {},
    flashCopied(button) { button.copied = true; },
    showInstallSuccess(mark) { shown.success = mark.id; shown.successes = (shown.successes ?? 0) + 1; },
    relmioGuide: { error(error) { guideErrors.push(error); }, clearError() {} },
    createCredentialSshGuard: config => ({ before: async () => {}, after: async (...args) => after(config, ...args), adoptCurrent, refreshHostReport() {}, adoptedIdentity: () => identity }),
    bindSshAuthentication: () => ({ sync() {}, request: expectedFingerprint => ({ expectedFingerprint }) }), clearFieldError() {}, markRejectedField: text => text,
    findingError, recommendedContainer, topFinding,
    renderNextStep: (slot, item) => shown.nextSteps.push([slot.id, item]),
    showConnectFindings: options => {
      shown.findings.push(options);
      return connectView([...(options.discovery?.findings ?? []), ...(options.networks?.findings ?? [])], options.flow).fail;
    },
    clearConnectFindings: () => { shown.cleared++; },
    bindHostingReadiness: options => shown.bound.push(["hosting", options.flow]),
    supportsServerHosting: () => true,
    bindFingerprintHelper: options => shown.bound.push(["fingerprint", options.valueId]),
    document: { body: { dataset: {} }, getElementById: element,
      querySelector: selector => selector.startsWith("[data-review=") ? reviews.find(input => selector.includes(input.dataset.review)) : element("topbar"),
      querySelectorAll: selector => selector === "[data-review]" ? reviews : selector.startsWith('[name="claude-model"]') ? models.filter(input => !selector.endsWith(":checked") || input.checked) : selector === "[data-action]" ? actions : selector === "[data-runtime-help]" ? [element("runtime-help")] : [],
      createElement: tag => element(`${tag}-${nodes.size}`), addEventListener() {},
    },
    window: { setInterval: () => 1, clearInterval() {}, addEventListener(name, fn) { element("window").handlers[name] = fn; } }, innerHeight: 720,
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async (path, options) => {
      const body = options.body ? JSON.parse(options.body) : undefined;
      calls.push({ path, method: options.method, body });
      // A reply with httpStatus is a failed response.
      const { httpStatus = 200, ...value } = reply(path, body);
      return { ok: httpStatus < 400, status: httpStatus, json: async () => value };
    },
  };
  const ui = runInNewContext(`${source.replace(/^import .*;\r?\n/gmu, "")}\n({ state, beginAction, prepareReview, renderStatus, refreshStatus, syncConnectionControls, perform });`, context);
  return { ui, element, reviews, models, actions, calls, guideErrors, shown, document: context.document, setReply(fn) { reply = fn; }, setIdentity(value) { identity = value; } };
}

function plan(action) {
  return { planId: "fixture-plan", plan: { action, installDirectory: "/docker/n8n-openai-oauth/claude", endpoint: installation.endpoint, network: installation.network,
    ...candidate, models: installation.models, expiresAt: installation.expiresAt, keepsClaudeLogin: action !== "install", existingN8nChanges: [], restarts: 0, publishedPorts: [], operationLockPath: "/docker/n8n-openai-oauth/.claude-operation.lock" } };
}

test("VPS replacement warning supersedes renewal and keeps sign-out and removal available", async () => {
  const f = fixture(); await settle();
  for (const container of ["running", "restarting"]) {
    f.ui.renderStatus({ ...status, installation: { ...installation, container, approvalExpired: true, securityRebuild: ["claude-code"] } });
    assert.match(f.element("installation-state").textContent, /replace.*security/i);
    assert.equal(f.element("installation-state").classList["rm-callout--warning"], true);
    assert.equal(f.element("login-command").textContent, "");
    assert.equal(f.element("settings-panel").hidden, false);
    assert.match(f.element("login-state").textContent, /replace.*security/i);
    assert.equal(f.element("companion-management").open, true);
    assert.deepEqual(f.actions.filter(button => !button.hidden).map(button => button.dataset.action), ["replace", "sign-out", "remove"]);
  }
  f.ui.renderStatus(status);
  assert.equal(f.element("login-command").textContent, status.loginCommand);
  assert.equal(f.element("companion-management").open, false);
  assert.equal(f.element("renew").hidden, false);
  assert.equal(f.element("login-state").dataset.tone, undefined);
});

test("Claude owner review defaults unchecked and final consent gates exact action payloads", async () => {
  const f = fixture(); await settle();
  f.ui.renderStatus(status);
  for (const action of ["install", "replace", "renew"]) {
    f.ui.beginAction(action);
    assert.equal(f.reviews.every(input => !input.checked), true);
    f.reviews.forEach(input => { input.checked = input.dataset.review !== "effectivePolicyReviewed"; });
    f.element("approval-panel").handlers.change();
    assert.equal(f.element("prepare-button").disabled, true);
    await assert.rejects(() => f.ui.prepareReview(action));
    assert.equal(f.calls.length, 0);
    f.element("effectivePolicyReviewed").checked = true;
    f.ui.syncConnectionControls();
    assert.equal(f.element("prepare-button").disabled, false);
    f.setReply(() => plan(action));
    await f.ui.prepareReview(action);
    const request = f.calls.pop();
    assert.equal(request.path, "/api/vps/claude/plan");
    assert.deepEqual(request.body, action === "renew" ? { action, review: Object.fromEntries(fields.map(key => [key, true])) }
      : { action, containerName: "n8n", networkName: "n8n_default", models: ["claude-sonnet-5-5"], review: Object.fromEntries(fields.map(key => [key, true])) });
    assert.equal(f.element("confirm-action").checked, false);
    assert.equal(f.element("apply-button").disabled, true);
    f.element("apply-button").handlers.click(); await settle();
    assert.equal(f.calls.length, 0);
  }
  for (const action of ["sign-out", "remove"]) {
    f.setReply(() => plan(action)); await f.ui.prepareReview(action);
    assert.deepEqual(f.calls.pop().body, { action });
  }
});

test("Claude applies only plan id and final consent, keeps one-time key through status refresh", async () => {
  const f = fixture(); await settle();
  f.ui.state.plan = plan("install"); f.element("confirm-action").checked = true;
  f.setReply(path => path.endsWith("/apply") ? { state: "installed", installId: installation.installId, clientKey: "one-time-fixture-key" } : status);
  f.element("apply-button").handlers.click(); await settle();
  assert.deepEqual(f.calls[0], { path: "/api/vps/claude/apply", method: "POST", body: { planId: "fixture-plan", confirmed: true } });
  assert.equal(f.calls[1].method, "GET");
  assert.equal(f.element("client-key").textContent, "one-time-fixture-key");
  assert.equal(f.element("login-command").textContent, status.loginCommand);
  assert.equal(f.ui.state.plan, null);
  assert.equal(f.shown.success, "install-success");
  assert.equal(f.shown.successes, 1);
  await f.ui.refreshStatus();
  assert.equal(f.element("client-key").textContent, "one-time-fixture-key");
  assert.equal(f.shown.successes, 1, "status refresh is not another install arrival");
  f.ui.renderStatus({ state: "absent", candidate, installation: null, loginCommand: status.loginCommand });
  assert.equal(f.element("client-key").textContent, "");
});

test("Claude rejects an altered write boundary and keeps invalid/manual status honest", async () => {
  const f = fixture(); await settle();
  f.reviews.forEach(input => { input.checked = true; });
  f.setReply(() => ({ ...plan("install"), plan: { ...plan("install").plan, publishedPorts: [14502] } }));
  await assert.rejects(() => f.ui.prepareReview("install"), /safety boundary/u);
  assert.equal(f.ui.state.plan, null);
  f.ui.renderStatus({ state: "invalid" });
  assert.equal(f.actions.every(button => button.hidden), true);
  f.ui.renderStatus({ state: "manual", candidate });
  assert.deepEqual(f.actions.filter(button => !button.hidden).map(button => button.dataset.action), ["replace"]);
});

test("Claude sign-in requires claude.ai and model checks send only the separate key", async () => {
  const f = fixture(); await settle();
  f.setReply(() => ({ loggedIn: true, authMethod: "api_key", subscriptionType: "<img src=x>" }));
  f.element("auth-button").handlers.click(); await settle();
  assert.match(f.element("login-state").textContent, /not ready/u);
  f.setReply(() => ({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "<img src=x>" }));
  f.element("auth-button").handlers.click(); await settle();
  assert.match(f.element("login-state").textContent, /<img src=x>/u);
  f.element("client-key").textContent = "separate-key";
  f.setReply(() => ({ models: ["<script>not markup</script>"] }));
  f.element("models-button").handlers.click(); await settle();
  assert.deepEqual(f.calls.at(-1).body, { clientKey: "separate-key" });
  assert.match(f.element("models-result").textContent, /<script>not markup<\/script>/u);
});

test("Claude routes preserve wizard sessions and hosting offers no credential artifact", async () => {
  const chooser = await readFile("src/ui/app.js", "utf8");
  const bindings = chooser.split("\n").filter(line => line.startsWith("bindWizardNavigation") && line.includes('"/claude-vps"')).join("\n");
  const links = [];
  runInNewContext(bindings, { token: "session", element: id => id, bindWizardNavigation: (...args) => links.push(args) });
  assert.deepEqual(links, [["vps-claude-start", "/claude-vps", "session"], ["vps-claude-manage", "/claude-vps", "session"]]);
  const hosting = await readFile("src/ui/hosting.js", "utf8");
  const routes = runInNewContext(`${hosting.slice(hosting.indexOf("const MANAGED_ROUTES"), hosting.indexOf("const KIND_LABELS"))}; MANAGED_ROUTES`);
  for (const provider of HOSTING_PROVIDERS) {
    const managed = ["managed-vm", "local"].includes(provider.kind);
    assert.equal(provider.components.claude.mode, managed ? "managed" : "unavailable");
    if (managed) assert.equal(routes[provider.kind].claude, provider.kind === "local" ? "/local" : "/claude-vps");
    else assert.match(provider.components.claude.note, /do not copy a Claude login into an artifact/u);
  }
});

test("Claude accepts private bootstrap transfer and same-tab navigation without URL credentials", async () => {
  const sessionToken = "C".repeat(43);
  const calls = [];
  const browserWindow = {
    name: `relmio-v1.${"A".repeat(43)}.${"B".repeat(43)}`,
    location: { pathname: "/claude-vps", hash: "", search: "", reload() { calls.push("reload"); } },
    history: {
      replaceState(state) { this.state = state; },
      pushState(state, _title, route) { this.state = state; calls.push(route); },
    },
  };
  runInNewContext(await readFile("src/ui/session-bootstrap.js", "utf8"), {
    window: browserWindow,
    fetch: async (_path, options) => {
      assert.equal(JSON.parse(options.body).route, "/claude-vps");
      return { ok: true, json: async () => ({ sessionToken }) };
    },
  });
  await browserWindow.__relmioWizardSessionReady;
  assert.equal(browserWindow.name, "");
  assert.equal(browserWindow.history.state.relmioWizardSession, sessionToken);
  let click;
  const link = { setAttribute(name, value) { this[name] = value; }, addEventListener(_name, handler) { click = handler; } };
  bindWizardNavigation(link, "/claude-vps", sessionToken, browserWindow);
  assert.equal(link.href, "/claude-vps");
  click({ button: 0, preventDefault() {} });
  assert.deepEqual(calls, ["/claude-vps", "reload"]);
  assert.equal(browserWindow.history.state.relmioWizardSession, sessionToken);
});

test("an installed companion remains manageable when n8n discovery is empty", async () => {
  const f = fixture({ adoptCurrent: async () => {}, initialReply: path => {
    if (path === "/api/discover") return { containers: [] };
    if (path === "/api/vps/claude/status") return status;
    return {};
  } });
  await settle();
  assert.deepEqual(f.calls.map(call => call.path), ["/api/discover", "/api/vps/claude/status"]);
  assert.equal(f.element("settings-panel").hidden, false);
  assert.equal(f.element("ssh-panel").hidden, true);
  assert.equal(f.element("container").value, "");
  assert.equal(f.element("network").value, "");
  assert.deepEqual(f.actions.filter(button => !button.hidden).map(button => button.dataset.action), ["renew", "sign-out", "remove"]);
  for (const action of ["renew", "sign-out", "remove"]) {
    f.reviews.forEach(input => { input.checked = true; });
    f.setReply(() => plan(action));
    await f.ui.prepareReview(action);
    assert.equal(f.calls.at(-1).body.action, action);
    assert.equal(f.element("review-panel").hidden, false);
  }
});

test("a coded discovery finding becomes the page error with its next step, and the companion stays manageable", async () => {
  const stopped = { code: "n8n_stopped", level: "fail", flows: [], text: "An n8n container exists on this server but is stopped.",
    next: { kind: "owner", command: "docker start n8n-old", text: "Start it the way you normally do, then check again." } };
  const f = fixture({ adoptCurrent: async () => {}, initialReply: path => {
    if (path === "/api/discover") return { containers: [], candidates: [{ name: "n8n-old", image: "n8nio/n8n:2.40.7", state: "exited", reason: "stopped" }], findings: [stopped] };
    if (path === "/api/vps/claude/status") return status;
    return {};
  } });
  await settle();
  assert.deepEqual(f.shown.bound, [["hosting", "claude"], ["fingerprint", "fingerprint"]]);
  assert.deepEqual(f.calls.map(call => call.path), ["/api/discover", "/api/vps/claude/status"]);
  assert.equal(f.element("error-message").hidden, false);
  assert.equal(f.element("error-message").textContent, stopped.text);
  assert.equal(f.guideErrors.at(-1).code, "n8n_stopped", "Help opens the entry for this code");
  assert.deepEqual(f.shown.nextSteps.at(-1), ["error-next", stopped], "the next step and its command sit under the error");
  assert.deepEqual(f.actions.filter(button => !button.hidden).map(button => button.dataset.action), ["renew", "sign-out", "remove"]);
});

test("the n8n step picks Relmio's container and shows the network findings for the Claude setup", async () => {
  const auto = { code: "n8n_main_auto_selected", level: "info", flows: [], text: "Relmio picked n8n-main.", next: { kind: "auto" } };
  const bridge = { code: "n8n_network_default_bridge", level: "fail", flows: [], text: "n8n is only on Docker's default bridge." };
  const replies = {
    "/api/discover": { containers: [{ name: "n8n-worker", image: "n8nio/n8n" }, { name: "n8n-main", image: "n8nio/n8n", recommended: true }], findings: [auto] },
    "/api/networks": { networks: ["n8n_default"], recommended: "n8n_default", findings: [bridge] },
    "/api/vps/claude/status": { state: "absent", candidate },
  };
  const f = fixture({ adoptCurrent: async () => {}, initialReply: path => replies[path] ?? {} });
  f.element("container").value = "";
  await settle();
  assert.equal(f.element("container").value, "n8n-main");
  assert.equal(f.calls.find(call => call.path === "/api/networks").body.containerName, "n8n-main");
  const options = f.shown.findings.at(-1);
  assert.deepEqual([options.flow, options.network, options.discovery, options.networks], ["claude", "n8n_default", replies["/api/discover"], replies["/api/networks"]]);
  assert.equal(f.guideErrors.at(-1).code, "n8n_network_default_bridge");
  assert.equal(f.element("error-message").textContent, bridge.text);
  // A new choice of network clears the old findings before they are shown again.
  const cleared = f.shown.cleared;
  f.element("network").handlers.change(); await settle();
  assert.ok(f.shown.cleared > cleared);
  assert.equal(f.shown.findings.at(-1).network, "n8n_default");
});

test("Refresh status looks for n8n again and keeps the chosen n8n while it still runs", async () => {
  let containers = [];
  const replies = {
    "/api/networks": { networks: ["n8n_default"], recommended: "n8n_default" },
    "/api/vps/claude/status": { state: "absent", candidate },
  };
  const f = fixture({ adoptCurrent: async () => {}, initialReply: path => path === "/api/discover" ? { containers } : replies[path] ?? {} });
  await settle();
  assert.deepEqual(f.calls.map(call => call.path), ["/api/discover", "/api/vps/claude/status"]);
  assert.equal(f.element("container").value, "");
  // n8n starts after the page loaded. Refresh finds it without a reload, a new sign-in or a write.
  containers = [{ name: "n8n", image: "n8nio/n8n" }];
  f.calls.length = 0;
  f.element("refresh-button").handlers.click(); await settle();
  assert.deepEqual(f.calls.map(call => call.path), ["/api/discover", "/api/networks", "/api/vps/claude/status"]);
  assert.equal(f.element("container").value, "n8n");
  assert.equal(f.element("network").value, "n8n_default");
  assert.equal(f.actions.find(button => button.dataset.action === "install").hidden, false);
  // Another n8n listed first does not replace the chosen one.
  containers = [{ name: "other", image: "n8nio/n8n" }, { name: "n8n", image: "n8nio/n8n" }];
  f.calls.length = 0;
  f.element("refresh-button").handlers.click(); await settle();
  assert.equal(f.element("container").value, "n8n");
  assert.equal(f.calls.find(call => call.path === "/api/networks").body.containerName, "n8n");
});

test("a failed post-apply identity check keeps the one-time key in its receipt, out of the live controls", async () => {
  const f = fixture({ after: async (config, path) => {
    if (path === "/api/vps/claude/apply") {
      config.onMismatch();
      throw new Error("The SSH session could not be inspected.");
    }
  } });
  await settle();
  f.ui.state.plan = plan("install"); f.element("confirm-action").checked = true;
  f.setReply(() => ({ state: "installed", installId: installation.installId, clientKey: "one-time-fixture-key" }));
  f.element("apply-button").handlers.click();
  await settle();
  assert.equal(f.element("key-receipt").hidden, false);
  assert.equal(f.element("key-receipt-value").textContent, "one-time-fixture-key");
  assert.match(f.element("key-receipt-destination").textContent, /root@fixture\.example:22, companion relmio-claude on network n8n_default/u);
  assert.equal(f.element("key-receipt-lock").hidden, true);
  assert.equal(f.element("client-key").textContent, "", "the changed server's controls never get the old key");
  assert.equal(f.element("settings-panel").hidden, true);
  assert.equal(f.element("error-message").hidden, false);
  assert.deepEqual(f.calls.map(call => call.path), ["/api/vps/claude/apply"]);
  assert.equal(f.ui.state.plan, null);
});

test("a failed Claude call hands status, code and the unknown-outcome flag to error help", async () => {
  const f = fixture(); await settle();
  f.setReply(() => ({ httpStatus: 504, error: "The remote command timed out.", code: "vps_step_start", remoteOutcomeUnknown: true, recovery: "fix-request" }));
  f.element("auth-button").handlers.click(); await settle();
  const failure = f.guideErrors.at(-1);
  assert.equal(failure.message, "The remote command timed out.");
  assert.equal(failure.status, 504);
  assert.equal(failure.code, "vps_step_start");
  assert.equal(failure.remoteOutcomeUnknown, true);
  assert.equal(failure.recovery, undefined, "ChatGPT sign-in recovery advice is not carried over");
  assert.equal(f.element("error-message").textContent, "The remote command timed out.");
});

test("Claude approval dates are local times inside <time> that keeps the exact instant", async () => {
  const f = fixture(); await settle();
  f.ui.renderStatus(status);
  const [label, time] = f.element("approval-expiry").children;
  assert.equal(label, "Approval expires: ");
  assert.equal(time.getAttribute("datetime"), installation.expiresAt);
  assert.equal(time.textContent, formatLocalDateTime(installation.expiresAt));
  assert.notEqual(time.textContent, installation.expiresAt);
  f.reviews.forEach(input => { input.checked = true; });
  f.setReply(() => plan("renew"));
  await f.ui.prepareReview("renew");
  assert.equal(f.element("review-expiry").children[0].getAttribute("datetime"), installation.expiresAt);
  f.setReply(() => ({ ...plan("sign-out"), plan: { ...plan("sign-out").plan, expiresAt: undefined } }));
  await f.ui.prepareReview("sign-out");
  assert.deepEqual(f.element("review-expiry").children, ["Not renewed by this action"]);
});

test("a companion that is not running shows a toned warning in the step and recovery in the rail", async () => {
  const f = fixture(); await settle();
  for (const container of ["restarting", "unhealthy", "stopped", "missing"]) {
    f.ui.renderStatus({ ...status, installation: { ...installation, container } });
    assert.equal(f.element("selection-panel").hidden, false, container);
    assert.equal(f.element("settings-panel").hidden, true, container);
    assert.equal(f.element("installation-state").classList["rm-callout--warning"], true, container);
    assert.equal(f.element("installation-state").classList["rm-callout--neutral"], false, container);
    assert.equal(f.element("login-state").dataset.tone, "warning", container);
    assert.equal(f.element("runtime-help").hidden, false, container);
    assert.equal(f.element("login-state").dataset.guideState, "unchecked", container);
    assert.ok(f.actions.some(button => button.dataset.action === "replace" && !button.hidden), container);
    assert.equal(f.element("installation-state").dataset.guideState, "not-running", container);
    assert.equal(f.element("selection-replace").classList["rm-button--primary"], false, "Continue is the one primary action once a companion is installed");
  }
  // Expired approval remains visible without diagnosing why the runtime stopped.
  f.ui.renderStatus({ ...status, installation: { ...installation, container: "restarting", approvalExpired: true } });
  assert.equal(f.element("settings-panel").hidden, false, "renewal lives with the companion's settings");
  assert.match(f.element("login-state").textContent, /approval also expired.*Renew approval/u);
  assert.equal(f.element("login-state").dataset.guideState, "unchecked");
  assert.equal(f.element("installation-state").dataset.guideState, "expired");
  assert.equal(f.element("approval-expiry").dataset.guideState, "expired");
  // A missing network must not turn runtime trouble into a replacement promise.
  f.element("network").value = "";
  f.ui.renderStatus({ ...status, installation: { ...installation, container: "restarting" } });
  assert.equal(f.element("installation-state").classList["rm-callout--warning"], true);
  assert.equal(f.element("runtime-help").hidden, false);
  f.element("network").value = "n8n_default";
  f.ui.renderStatus(status);
  assert.equal(f.element("settings-panel").hidden, false);
  assert.equal(f.element("installation-state").classList["rm-callout--warning"], false);
  assert.equal(f.element("login-state").dataset.tone, undefined);
  assert.equal(f.element("runtime-help").hidden, true);
  assert.equal(f.element("installation-state").dataset.guideState, undefined);
  assert.equal(f.element("approval-expiry").dataset.guideState, undefined);
  // Without an installed companion the review is the only primary action.
  f.ui.renderStatus({ state: "manual", candidate });
  assert.equal(f.element("selection-replace").classList["rm-button--primary"], true);
});

test("the guide can read the sign-in state and a just-issued key", async () => {
  const f = fixture(); await settle();
  f.setReply(() => ({ loggedIn: false }));
  f.element("auth-button").handlers.click(); await settle();
  assert.equal(f.element("login-state").dataset.guideState, "waiting");
  f.setReply(() => ({ loggedIn: true, authMethod: "claude.ai" }));
  f.element("auth-button").handlers.click(); await settle();
  assert.equal(f.element("login-state").dataset.guideState, "ready");
  assert.equal(f.element("copy-key").dataset.guideState, undefined);

  f.ui.state.plan = plan("replace"); f.element("confirm-action").checked = true;
  f.setReply(path => path.endsWith("/apply") ? { state: "installed", installId: installation.installId, clientKey: "one-time-fixture-key" }
    : { ...status, installation: { ...installation, container: "unhealthy" } });
  f.element("apply-button").handlers.click(); await settle();
  assert.equal(f.element("copy-key").dataset.guideState, "fresh");
  assert.equal(f.element("login-state").dataset.guideState, "unchecked");
  assert.equal(f.element("settings-panel").hidden, false, "a key shown once stays in view even when the companion is not ready");

  f.element("saved-client-key").handlers.input();
  assert.equal(f.element("copy-key").dataset.guideState, undefined, "a typed key is a saved key");
});

test("keyboard focus returns to the control that started an operation unless an error took it", async () => {
  const f = fixture(); await settle();
  const refresh = f.element("refresh-button");
  const run = async (work) => {
    f.document.activeElement = refresh;
    await f.ui.perform("Working", async () => {
      // The browser drops focus from a control once it is disabled.
      f.document.activeElement = f.document.body;
      await work?.();
    });
    return f.document.activeElement;
  };
  assert.equal(await run(), refresh);
  assert.equal(await run(async () => { throw new Error("Refused"); }), f.element("error-message"));
  refresh.hidden = true;
  assert.equal(await run(), f.document.body, "a control that is no longer shown is left alone");
});

test("a keyboard operation hands focus to the progress card and back", async () => {
  const f = fixture(); await settle();
  const refresh = f.element("refresh-button");
  const query = f.document.querySelectorAll;
  f.document.querySelectorAll = selector => selector.startsWith("button,") ? [refresh] : query(selector);
  f.document.activeElement = refresh;
  let release;
  const running = f.ui.perform("Working", () => new Promise(resolve => { release = resolve; }));
  assert.equal(refresh.disabled, true);
  assert.equal(f.document.activeElement, f.element("operation-progress"), "the disabled control hands focus to the progress card");
  release(); await running;
  assert.equal(refresh.disabled, false);
  assert.equal(f.document.activeElement, refresh);
  // Startup work started without keyboard focus on a control leaves focus alone.
  f.document.activeElement = f.document.body;
  await f.ui.perform("Working", async () => {});
  assert.equal(f.document.activeElement, f.document.body);
});

test("a kept operation lock still shows the one-time key, with its note in the receipt", async () => {
  const f = fixture(); await settle();
  f.ui.state.plan = plan("install"); f.element("confirm-action").checked = true;
  f.setReply(path => path.endsWith("/apply")
    ? { state: "installed", installId: installation.installId, clientKey: "one-time-fixture-key", credentialShownOnce: true, operationLockRetained: true } : status);
  f.element("apply-button").handlers.click(); await settle();
  assert.equal(f.element("client-key").textContent, "one-time-fixture-key");
  assert.equal(f.element("settings-panel").hidden, false);
  assert.equal(f.element("key-receipt-value").textContent, "");
  assert.equal(f.element("key-receipt-lock").hidden, false);
  assert.match(f.element("status-message").textContent, /Save the one-time key now/u);
});

test("Refresh status keeps a just-issued key for the same installation and server", async () => {
  const installId = "a".repeat(32);
  const replies = {
    "/api/discover": { containers: [{ name: "n8n", image: "n8nio/n8n" }] },
    "/api/networks": { networks: ["n8n_default"], recommended: "n8n_default" },
    "/api/vps/claude/status": { ...status, installation: { ...installation, installId } },
    "/api/vps/claude/apply": { state: "installed", installId, clientKey: "one-time-fixture-key", credentialShownOnce: true },
  };
  const f = fixture({ adoptCurrent: async () => {}, initialReply: path => replies[path] ?? {} });
  await settle();
  f.ui.state.plan = plan("replace"); f.element("confirm-action").checked = true;
  f.element("apply-button").handlers.click(); await settle();
  assert.equal(f.element("client-key").textContent, "one-time-fixture-key");
  f.element("refresh-button").handlers.click(); await settle();
  assert.ok(f.calls.some(call => call.path === "/api/discover"));
  assert.equal(f.element("client-key").textContent, "one-time-fixture-key", "rediscovering the same companion keeps the key");
  assert.equal(f.element("copy-key").dataset.guideState, "fresh");
  assert.equal(f.element("settings-panel").hidden, false);
  assert.equal(f.element("key-receipt-value").textContent, "");

  // Another verified server: its controls stay empty, and the receipt still names where the key belongs.
  f.setIdentity({ ...sshIdentity, host: "other.example", fingerprint: `SHA256:${"b".repeat(43)}`, generation: 2 });
  f.element("refresh-button").handlers.click(); await settle();
  assert.equal(f.element("client-key").textContent, "");
  assert.equal(f.element("key-receipt-value").textContent, "one-time-fixture-key");
  assert.match(f.element("key-receipt-destination").textContent, /root@fixture\.example:22/u);

  // Choosing another network is a boundary change, and removal ends the key.
  f.element("network").handlers.change(); await settle();
  assert.equal(f.element("key-receipt").hidden, true);
  assert.equal(f.element("key-receipt-value").textContent, "");
  f.setIdentity(sshIdentity);
  f.ui.state.plan = plan("install"); f.element("confirm-action").checked = true;
  f.element("apply-button").handlers.click(); await settle();
  assert.equal(f.element("key-receipt").hidden, false);
  f.setReply(path => path.endsWith("/apply") ? { state: "absent" } : replies[path] ?? {});
  f.ui.state.plan = plan("remove"); f.element("confirm-action").checked = true;
  f.element("apply-button").handlers.click(); await settle();
  assert.equal(f.element("key-receipt").hidden, true);
});

test("a typed Relmio key never outlives the server, n8n or network it was typed for", async () => {
  const replies = {
    "/api/networks": { networks: ["n8n_default"], recommended: "n8n_default" },
    "/api/vps/claude/status": status,
    "/api/vps/claude/apply": { state: "installed", installId: installation.installId, clientKey: "one-time-fixture-key" },
  };
  const f = fixture({ initialReply: path => replies[path] ?? {} }); await settle();
  for (const [action, run] of Object.entries({
    server: () => f.element("host").handlers.input(),
    container: () => f.element("container").handlers.change(),
    network: () => f.element("network").handlers.change(),
    disconnect: () => f.element("disconnect-button").handlers.click(),
    pagehide: () => f.element("window").handlers.pagehide(),
    "new key": () => {
      f.ui.state.plan = plan("replace"); f.element("confirm-action").checked = true;
      f.element("apply-button").handlers.click();
    },
  })) {
    f.element("saved-client-key").value = "typed-for-the-old-server";
    run(); await settle();
    assert.equal(f.element("saved-client-key").value, "", action);
  }
  assert.equal(f.calls.some(({ body }) => JSON.stringify(body ?? {}).includes("typed-for")), false);
});

test("the one-time key card shows its value whenever the settings with the key are off screen", async () => {
  const f = fixture(); await settle();
  f.ui.state.plan = plan("install"); f.element("confirm-action").checked = true;
  f.setReply(path => path.endsWith("/apply") ? { state: "installed", installId: installation.installId, clientKey: "one-time-fixture-key" } : status);
  f.element("apply-button").handlers.click(); await settle();
  const card = () => [f.element("key-receipt-value").textContent, f.element("copy-receipt").hidden];
  assert.deepEqual(card(), ["", true], "the settings show the key");
  f.element("settings-back").handlers.click();
  assert.deepEqual(card(), ["one-time-fixture-key", false]);
  f.element("selection-continue").handlers.click();
  assert.deepEqual(card(), ["", true]);
});

test("after a replacement on the same server and network, the old key stays in the receipt only", async () => {
  const replies = {
    "/api/discover": { containers: [{ name: "n8n", image: "n8nio/n8n" }] },
    "/api/networks": { networks: ["n8n_default"], recommended: "n8n_default" },
    "/api/vps/claude/status": { ...status, installation: { ...installation, installId: "a".repeat(32) } },
    "/api/vps/claude/apply": { state: "installed", installId: "a".repeat(32), clientKey: "one-time-fixture-key", credentialShownOnce: true },
  };
  const f = fixture({ adoptCurrent: async () => {}, initialReply: path => replies[path] ?? {} });
  await settle();
  f.ui.state.plan = plan("install"); f.element("confirm-action").checked = true;
  f.element("apply-button").handlers.click(); await settle();
  assert.equal(f.element("client-key").textContent, "one-time-fixture-key");
  // Another wizard replaced the companion: same server, same network, new installation.
  replies["/api/vps/claude/status"] = { ...status, installation: { ...installation, installId: "b".repeat(32) } };
  f.element("refresh-button").handlers.click(); await settle();
  assert.equal(f.element("client-key").textContent, "", "the old key is not shown as the current one");
  assert.equal(f.element("copy-key").dataset.guideState, undefined);
  assert.equal(f.element("key-receipt").hidden, false);
  assert.equal(f.element("key-receipt-value").textContent, "one-time-fixture-key");
  // A status without an install ID never restores a key either.
  replies["/api/vps/claude/status"] = { ...status, installation: { ...installation, installId: undefined } };
  f.element("refresh-button").handlers.click(); await settle();
  assert.equal(f.element("client-key").textContent, "");
});

test("a first status after apply that reports another installation keeps the key in the receipt only", async () => {
  const f = fixture(); await settle();
  // A key from an earlier confirmed install is in the live field.
  f.ui.state.plan = plan("install"); f.element("confirm-action").checked = true;
  f.setReply(path => path.endsWith("/apply") ? { state: "installed", installId: "c".repeat(32), clientKey: "earlier-key" }
    : { ...status, installation: { ...installation, installId: "c".repeat(32) } });
  f.element("apply-button").handlers.click(); await settle();
  assert.equal(f.element("client-key").textContent, "earlier-key");
  // Replace returns installation A, but the very next status already reports replacement B.
  f.ui.state.plan = plan("replace"); f.element("confirm-action").checked = true;
  f.setReply(path => path.endsWith("/apply") ? { state: "installed", installId: "a".repeat(32), clientKey: "one-time-fixture-key" }
    : { ...status, installation: { ...installation, installId: "b".repeat(32) } });
  f.element("apply-button").handlers.click(); await settle();
  assert.equal(f.calls.at(-1).path, "/api/vps/claude/status");
  assert.equal(f.element("client-key").textContent, "", "neither key is offered as the current one");
  assert.equal(f.element("copy-key").dataset.guideState, undefined);
  assert.equal(f.element("key-receipt").hidden, false);
  assert.equal(f.element("key-receipt-value").textContent, "one-time-fixture-key");
});

test("Back after a submitted apply does not claim that nothing changed", async () => {
  const f = fixture(); await settle();
  f.ui.renderStatus(status);
  const review = async () => {
    f.setReply(() => plan("remove"));
    await f.ui.prepareReview("remove");
  };
  await review();
  f.element("cancel-review").handlers.click();
  assert.equal(f.element("status-message").textContent, "No companion action was applied.");
  await review();
  f.element("confirm-action").checked = true;
  f.ui.syncConnectionControls();
  f.setReply(() => ({ httpStatus: 504, error: "The remote command timed out.", remoteOutcomeUnknown: true }));
  f.element("apply-button").handlers.click(); await settle();
  assert.equal(f.element("error-message").hidden, false);
  f.element("cancel-review").handlers.click();
  assert.equal(f.element("status-message").textContent, "Back to the companion. Check its status before another action.");
  // A fresh review has nothing applied yet.
  await review();
  f.element("cancel-review").handlers.click();
  assert.equal(f.element("status-message").textContent, "No companion action was applied.");
});

test("the final review names the n8n only for actions that bind one", async () => {
  const f = fixture(); await settle();
  f.ui.renderStatus(status);
  f.reviews.forEach(input => { input.checked = true; });
  for (const action of ["install", "replace", "renew", "sign-out", "remove"]) {
    f.setReply(() => plan(action));
    await f.ui.prepareReview(action);
    const deploys = ["install", "replace"].includes(action);
    assert.equal(f.element("review-boundary-label").textContent, deploys ? "n8n / network" : "Installed companion / network", action);
    assert.equal(f.element("review-boundary").textContent, `${deploys ? "n8n" : "relmio-claude"} / n8n_default`, action);
  }
});


test("a used server identity confirmation is put away after connecting, even when discovery then fails", async () => {
  const f = fixture(); await settle();
  const fingerprint = `SHA256:${"a".repeat(43)}`;
  const confirm = () => {
    f.ui.state.fingerprint = fingerprint;
    f.element("fingerprint-box").hidden = false;
    f.element("trust-host").checked = true;
  };
  const submit = async () => { f.element("ssh-form").handlers.submit({ preventDefault() {} }); await settle(); };
  confirm();
  f.setReply(path => path === "/api/discover" ? { httpStatus: 502, error: "Docker did not answer on the server." } : {});
  f.calls.length = 0;
  await submit();
  assert.deepEqual(f.calls.map(call => call.path), ["/api/ssh/connect", "/api/discover"]);
  assert.equal(f.calls[0].body.expectedFingerprint, fingerprint);
  assert.equal(f.element("error-message").hidden, false);
  assert.equal(f.element("fingerprint-box").hidden, true);
  assert.equal(f.element("trust-host").checked, false);
  assert.equal(f.ui.state.fingerprint, null);
  assert.equal(f.element("connect-button").disabled, true);
  // Another attempt needs a fresh identity check first.
  await submit();
  assert.equal(f.calls.filter(call => call.path === "/api/ssh/connect").length, 1);
  // A refused sign-in keeps the confirmation, so the person can correct the password.
  confirm();
  f.setReply(() => ({ httpStatus: 400, error: "SSH sign-in was refused." }));
  await submit();
  assert.equal(f.element("fingerprint-box").hidden, false);
  assert.equal(f.element("trust-host").checked, true);
});
