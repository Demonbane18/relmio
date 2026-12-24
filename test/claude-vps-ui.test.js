import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { HOSTING_PROVIDERS } from "../src/domain/hosting-providers.js";
import { bindWizardNavigation } from "../src/ui/session.js";
import { formatLocalDateTime } from "../src/ui/time.js";
import { failure, openRoute, sshIdentity } from "./helpers/route-page.js";

const checks = ["officialBinaryReviewed", "effectivePolicyReviewed", "nativeAuthAndBillingReviewed", "policyChangesControlled"];
const candidate = { version: "2.1.352", arch: "amd64", platform: "linux-x64", executableSha256: "a".repeat(64) };
const installation = { installId: "a".repeat(32), network: "n8n_default", arch: "amd64", models: ["claude-sonnet-5-5"], expiresAt: "2026-11-11T12:00:00Z", approvalExpired: false, container: "running", endpoint: "http://relmio-claude:14502/v1" };
const status = { state: "installed", candidate, installation, loginCommand: "ssh -t root@203.0.113.10 sh /docker/n8n-openai-oauth/claude/login.sh" };
const absent = { state: "absent", candidate };
const issued = { state: "installed", installId: installation.installId, clientKey: "one-time-fixture-key" };
const signedIn = { loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" };
const running = (changes) => ({ ...status, installation: { ...installation, ...changes } });

const STATUS = "GET /api/vps/claude/status";
const AUTH = "POST /api/vps/claude/auth-status";
const PLAN = "POST /api/vps/claude/plan";
const APPLY = "POST /api/vps/claude/apply";
const DISCOVER = "POST /api/discover";
const NETWORKS = "POST /api/networks";

const plan = (action, changes = {}) => ({ planId: "fixture-plan", plan: { action, installDirectory: "/docker/n8n-openai-oauth/claude", endpoint: installation.endpoint,
  network: installation.network, ...candidate, models: installation.models, expiresAt: installation.expiresAt, keepsClaudeLogin: action !== "install",
  existingN8nChanges: [], restarts: 0, publishedPorts: [], operationLockPath: "/docker/n8n-openai-oauth/.claude-operation.lock", ...changes } });

// The page on a verified server with one n8n and Claude installed, but not signed in.
async function open(api = {}, options = {}) {
  const f = await openRoute("claude-vps", { ...options, api: {
    [STATUS]: status, [AUTH]: { loggedIn: false }, [PLAN]: ({ action }) => plan(action), [APPLY]: issued, ...api,
  } });
  return Object.assign(f, {
    async approve() {
      for (const box of f.document.querySelectorAll("[data-review]")) await f.press(box);
      await f.press("#prepare-button");
    },
    // Everything a person does for one action, up to the final screen.
    async review(action) {
      if (action === "install") await f.press("#selection-continue");
      else await f.manage(`[data-action=${action}]`);
      if (f.panel() === "approval-panel") await f.approve();
    },
    async run(action) {
      await f.review(action);
      if (f.shows("#confirm-row")) await f.press("#confirm-action");
      await f.press("#apply-button");
    },
    receipt: () => [f.said("key-receipt-value"), f.shows("#copy-receipt"), f.shows("#key-receipt")],
  });
}
// The first install on this server, with the server's answer afterwards.
async function install(api = {}) {
  const f = await open({ [STATUS]: absent, ...api });
  f.routes[APPLY] = (body) => {
    f.routes[STATUS] = api[STATUS] ?? status;
    return api[APPLY] instanceof Function ? api[APPLY](body) : api[APPLY] ?? issued;
  };
  await f.run("install");
  return f;
}

test("the page starts at n8n on a verified server and shows one step at a time", async () => {
  const f = await open({ [STATUS]: absent, [NETWORKS]: { networks: ["n8n_default"], recommended: "n8n_default", probe: { schema: 1, n8n: { version: "2.4.1" } } } });
  assert.deepEqual(f.asked(), ["/api/discover", "/api/networks", "/api/vps/claude/status"]);
  assert.equal(f.panel(), "selection-panel");
  assert.equal(f.said("n8n-version"), "n8n 2.4.1");
  assert.equal(f.said("n8n-place"), "n8n on 203.0.113.10");
  assert.equal(f.focused(), "selection-title", "a new step hands focus to its title");
  assert.deepEqual(f.document.querySelectorAll("[data-stage-marker]").map((node) => node.dataset.state ?? node.getAttribute("aria-current")),
    ["done", "done", "step", null, null]);
  await f.press("#selection-continue");
  assert.equal(f.panel(), "approval-panel");
  // Without a connection it asks for the server and reads nothing.
  const fresh = await open({}, { connected: false });
  assert.equal(fresh.panel(), "ssh-panel");
  assert.deepEqual(fresh.asked(), []);
});

test("several main n8n are asked about once, and the choice is kept", async () => {
  const containers = ["n8n-one", "n8n-two"].map((name, index) => ({ name, image: "n8nio/n8n", roleHint: "main", recommended: index === 0 }));
  const f = await open({ [DISCOVER]: { containers }, [STATUS]: absent });
  assert.equal(f.panel(), "choice-panel");
  assert.deepEqual(f.asked(), ["/api/discover"], "nothing is read before the choice");
  await f.press(f.el("n8n-tiles").children[1]);
  assert.equal(f.last("/api/networks").containerName, "n8n-two");
  assert.equal(f.said("n8n-place"), "n8n-two on 203.0.113.10");
  await f.again();
  assert.equal(f.panel(), "selection-panel", "a new check does not ask again");
  assert.equal(f.el("container").value, "n8n-two");
});

test("a security update supersedes renewal and keeps sign-out and removal available", async () => {
  for (const container of ["running", "restarting"]) {
    const f = await open({ [STATUS]: running({ container, approvalExpired: true, securityRebuild: ["claude-code"] }) });
    assert.match(f.title(), /security update/u);
    assert.equal(f.el("route-state").dataset.tone, "warning");
    assert.equal(f.said("login-command"), "", "an outdated program gets no new sign-in");
    assert.deepEqual(f.managed().sort(), ["remove", "replace", "sign-out"]);
    await f.press("#state-action");
    await f.approve();
    assert.equal(f.last("/api/vps/claude/plan").action, "replace");
  }
  const f = await open();
  assert.equal(f.said("login-command"), status.loginCommand);
  assert.ok(f.managed().includes("renew"));
});

test("the four checks start unticked, and only the final press sends exact action payloads", async () => {
  for (const action of ["install", "replace", "renew", "sign-out", "remove"]) {
    const f = await open({ [STATUS]: action === "install" ? absent : status });
    const deploys = ["install", "replace"].includes(action);
    const asks = ["install", "replace", "remove"].includes(action);
    if (deploys || action === "renew") {
      if (action === "install") await f.press("#selection-continue");
      else await f.manage(`[data-action=${action}]`);
      const boxes = f.document.querySelectorAll("[data-review]");
      assert.deepEqual(boxes.map((box) => [box.dataset.review, box.checked]), checks.map((name) => [name, false]));
      for (const box of boxes) {
        assert.equal(f.el("prepare-button").disabled, true);
        await f.press(box);
      }
      assert.equal(f.count("/api/vps/claude/plan"), 0);
      await f.press("#prepare-button");
    } else await f.review(action);
    const review = Object.fromEntries(checks.map((name) => [name, true]));
    assert.deepEqual(f.last("/api/vps/claude/plan"), {
      action, ...(deploys ? { containerName: "n8n", networkName: "n8n_default", models: [action === "install" ? "claude-sonnet-5-6" : "claude-sonnet-5-5"], review }
        : action === "renew" ? { review } : {}),
    });
    assert.equal(f.panel(), "review-panel");
    assert.equal(f.said("review-server"), "root@203.0.113.10", "the final screen names the server");
    assert.equal(f.shows("#review-notice"), !["sign-out", "remove"].includes(action));
    // Background plan use, a new key and deleting the sign-in are agreed to on their own.
    assert.equal(f.shows("#confirm-row"), asks, action);
    assert.equal(f.el("confirm-action").checked, false);
    assert.equal(f.el("apply-button").disabled, asks, action);
    assert.equal(f.count("/api/vps/claude/apply"), 0, "nothing is sent before the final press");
  }
});

test("the checks name the Claude Code release they stand for", async () => {
  const release = { ...candidate, executableSha256: `01234567${"c".repeat(48)}89abcdef` };
  for (const action of ["install", "renew"]) {
    const f = await open({ [STATUS]: action === "install" ? { state: "absent", candidate: release } : { ...status, candidate: release } });
    if (action === "install") await f.press("#selection-continue");
    else await f.manage("[data-action=renew]");
    assert.match(f.text(), /I checked that Claude Code 2\.1\.352 is the official version\./u);
    assert.match(f.text(), /Checksum 01234567…89abcdef\./u);
    assert.equal(f.text().includes(release.executableSha256), false);
    const guide = f.button("How do I check these?");
    assert.deepEqual([guide.href, guide.target, guide.rel], ["https://relmio.jpfusin.tech/docs/claude-subscription", "_blank", "noopener noreferrer"]);
    await f.press("#approval-panel summary");
    assert.ok(f.text().includes(release.executableSha256), "Details shows the full checksum");
  }
});

test("Claude applies only plan id and final consent, then asks for the sign-in with the key still on screen", async () => {
  const f = await install();
  assert.deepEqual(f.sent("/api/vps/claude/apply"), [{ planId: "fixture-plan", confirmed: true }]);
  assert.equal(f.panel(), "sign-in-panel");
  assert.equal(f.said("login-command"), status.loginCommand);
  assert.deepEqual(f.receipt(), ["one-time-fixture-key", true, true]);
  // Signed in: the n8n steps show the key themselves.
  f.routes[AUTH] = signedIn;
  await f.press("#auth-button");
  assert.equal(f.panel(), "settings-panel");
  assert.equal(f.said("client-key"), "one-time-fixture-key");
  assert.equal(f.shows("#key-receipt"), false);
  assert.equal(f.shows("#install-success"), true);
});

test("Claude rejects an altered write boundary and keeps invalid and earlier setups honest", async () => {
  const f = await open({ [STATUS]: absent, [PLAN]: plan("install", { publishedPorts: [14502] }) });
  await f.review("install");
  assert.match(f.said("error-text"), /safety boundary/u);
  assert.equal(f.panel(), "approval-panel");

  const invalid = await open({ [STATUS]: { state: "invalid" } });
  assert.deepEqual(invalid.managed(), []);
  assert.equal(invalid.shows("#manage-button"), false);
  assert.equal(invalid.el("route-state").dataset.tone, "danger");
  assert.equal(invalid.said("state-action"), "Check again", "an unknown setup is only looked at again");

  const manual = await open({ [STATUS]: { state: "manual", candidate } });
  assert.deepEqual(manual.managed(), ["replace"]);
  await manual.press("#state-action");
  await manual.approve();
  assert.equal(manual.last("/api/vps/claude/plan").action, "replace");
});

test("Claude sign-in requires claude.ai and model checks send only the separate key", async () => {
  const f = await open({ [AUTH]: { loggedIn: true, authMethod: "api_key" }, "POST /api/vps/claude/models": { models: ["<script>not markup</script>"] } });
  await f.press("#auth-button");
  assert.equal(f.panel(), "sign-in-panel");
  assert.match(f.said("login-state"), /Not signed in yet/u);
  f.routes[AUTH] = { ...signedIn, subscriptionType: "<img src=x>" };
  await f.press("#auth-button");
  assert.equal(f.title(), "Relmio is working");
  assert.match(f.said("sign-in-value"), /<img src=x>/u, "the plan name is shown as text");
  await f.manage("[data-panel=settings-panel]");
  await f.press("#settings-panel summary");
  await f.type("saved-client-key", "separate-key");
  await f.press("#models-button");
  assert.deepEqual(f.last("/api/vps/claude/models"), { clientKey: "separate-key" });
  assert.equal(f.el("saved-client-key").value, "");
  assert.match(f.said("models-result"), /<script>not markup<\/script>/u);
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

const stopped = { code: "n8n_stopped", level: "fail", flows: [], text: "n8n is on this server, but it is stopped.",
  next: { kind: "owner", command: "docker start n8n-old", text: "Start it the way you normally do, then check again." } };

test("an installed companion stays manageable when no n8n runs, with the reason as the page error", async () => {
  const f = await open({ [DISCOVER]: { containers: [], findings: [stopped] }, [AUTH]: signedIn });
  assert.deepEqual(f.asked(), ["/api/discover", "/api/vps/claude/status", "/api/vps/claude/auth-status"]);
  assert.equal(f.said("error-text"), stopped.text);
  assert.match(f.said("error-next"), /docker start n8n-old/u);
  assert.equal(f.guideErrors.at(-1).code, "n8n_stopped", "Help opens the entry for this code");
  assert.equal(f.title(), "Relmio is working");
  assert.deepEqual(f.managed().sort(), ["remove", "renew", "sign-out"], "a new key needs an n8n network");
  for (const action of ["renew", "sign-out", "remove"]) {
    await f.review(action);
    assert.equal(f.last("/api/vps/claude/plan").action, action);
    await f.press("#cancel-review");
    if (action === "renew") await f.press("#cancel-approval");
  }
});

test("a finding that stops a new setup is the answer on screen, with its next step and a way out", async () => {
  const f = await open({ [DISCOVER]: { containers: [], findings: [stopped] }, [STATUS]: absent });
  assert.equal(f.panel(), "state-panel");
  assert.equal(f.el("route-state").dataset.tone, "danger");
  assert.equal(f.said("state-text"), stopped.text);
  assert.match(f.said("state-next"), /docker start n8n-old/u);
  assert.equal(f.shows("#error-message"), false, "the answer is not repeated as a page error");
  assert.equal(f.guideErrors.at(-1).code, "n8n_stopped");
  // n8n was started meanwhile.
  f.routes[DISCOVER] = { containers: [{ name: "n8n", image: "n8nio/n8n" }] };
  await f.press("#state-action");
  assert.equal(f.panel(), "selection-panel");
  f.routes[DISCOVER] = { containers: [], findings: [stopped] };
  await f.again();
  await f.press("Use another server");
  assert.equal(f.panel(), "ssh-panel");
  assert.equal(f.count("/api/disconnect"), 1);
});

test("Relmio picks its own n8n and shows a network problem with the other choices one press away", async () => {
  const bridge = { code: "n8n_network_default_bridge", level: "fail", flows: [], text: "n8n is only on Docker's default bridge." };
  const f = await open({
    [DISCOVER]: { containers: [{ name: "n8n-worker", image: "n8nio/n8n" }, { name: "n8n-main", image: "n8nio/n8n", recommended: true }] },
    [NETWORKS]: { networks: ["bridge", "other"], recommended: "bridge", findings: [bridge] }, [STATUS]: absent,
  });
  assert.equal(f.last("/api/networks").containerName, "n8n-main");
  assert.equal(f.said("state-text"), bridge.text);
  assert.equal(f.guideErrors.at(-1).code, "n8n_network_default_bridge");
  await f.press("#state-other");
  assert.equal(f.panel(), "selection-panel");
  assert.equal(f.focused(), "container");
  f.routes[NETWORKS] = { networks: ["bridge", "other"], recommended: "other" };
  await f.type("container", "n8n-worker");
  assert.equal(f.last("/api/networks").containerName, "n8n-worker");
  assert.equal(f.el("network").value, "other");
  assert.equal(f.panel(), "selection-panel");
});

test("Check again looks for n8n and keeps the chosen n8n while it still runs", async () => {
  const f = await open({ [DISCOVER]: { containers: [] }, [STATUS]: absent });
  assert.equal(f.panel(), "state-panel");
  // n8n starts after the page loaded. Check again finds it without a reload, a new sign-in or a write.
  f.routes[DISCOVER] = { containers: [{ name: "n8n", image: "n8nio/n8n" }] };
  f.asked();
  await f.again();
  assert.deepEqual(f.asked(), ["/api/discover", "/api/networks", "/api/vps/claude/status"]);
  assert.equal(f.panel(), "selection-panel");
  // Another n8n listed first does not replace the chosen one.
  f.routes[DISCOVER] = { containers: [{ name: "other", image: "n8nio/n8n" }, { name: "n8n", image: "n8nio/n8n" }] };
  await f.again();
  assert.equal(f.el("container").value, "n8n");
  assert.equal(f.last("/api/networks").containerName, "n8n");
});

test("a server that changed right after an install keeps the one-time key in its receipt, out of the live controls", async () => {
  const f = await open({ [STATUS]: absent });
  f.routes[APPLY] = () => {
    f.server.identity = { ...sshIdentity, generation: 2 };
    return issued;
  };
  await f.review("install");
  await f.press("#confirm-action");
  f.asked();
  await f.press("#apply-button");
  assert.deepEqual(f.asked(), ["/api/vps/claude/apply"], "no further read on the changed connection");
  assert.equal(f.panel(), "ssh-panel");
  assert.deepEqual(f.receipt(), ["one-time-fixture-key", true, true]);
  assert.match(f.said("key-receipt-place"), /root@203\.0\.113\.10:22, network n8n_default/u);
  assert.equal(f.shows("#key-receipt-lock"), false);
  assert.match(f.said("error-text"), /^It is done\. .*authenticated VPS changed/u);
});

test("a failed Claude call hands status, code and the unknown-outcome flag to error help", async () => {
  const f = await open();
  f.routes[AUTH] = failure("The remote command timed out.", { status: 504, code: "vps_step_start", remoteOutcomeUnknown: true, recovery: "fix-request" });
  await f.press("#auth-button");
  const { message, status: code, ...rest } = f.guideErrors.at(-1);
  assert.deepEqual([message, code, rest.code, rest.remoteOutcomeUnknown], ["The remote command timed out.", 504, "vps_step_start", true]);
  assert.equal(rest.recovery, undefined, "ChatGPT sign-in recovery advice is not carried over");
  assert.equal(f.said("error-text"), "The remote command timed out.");
  assert.equal(f.focused(), "error-message");
});

test("Claude approval dates are local times inside <time> that keeps the exact instant", async () => {
  const f = await open();
  const time = f.el("approval-expiry").querySelector("time");
  assert.equal(time.getAttribute("datetime"), installation.expiresAt);
  assert.equal(time.textContent, formatLocalDateTime(installation.expiresAt));
  assert.notEqual(time.textContent, installation.expiresAt);
  await f.review("renew");
  assert.equal(f.el("review-expiry").querySelector("time").getAttribute("datetime"), installation.expiresAt);
});

test("a companion that is not running is a warning with its recovery note, not a promise that a new key helps", async () => {
  for (const container of ["restarting", "unhealthy", "stopped", "missing"]) {
    const f = await open({ [STATUS]: running({ container }) });
    assert.equal(f.panel(), "state-panel", container);
    assert.equal(f.el("route-state").dataset.tone, "warning", container);
    assert.equal(f.el("route-state").dataset.guideState, "not-running", container);
    assert.equal(f.said("state-action"), "Check again", container);
    await f.press("How do I fix this?");
    assert.equal(f.shows("account-lock recovery guide"), true, container);
    assert.ok(f.managed().includes("replace"), container);
  }
  // Expired approval remains visible without diagnosing why the runtime stopped.
  const both = await open({ [STATUS]: running({ container: "restarting", approvalExpired: true }) });
  assert.match(both.said("state-text"), /approval has ended too/u);
  assert.equal(both.el("route-state").dataset.guideState, "expired");
  // An expired approval alone leads to the renewal.
  const expired = await open({ [STATUS]: running({ approvalExpired: true }) });
  assert.equal(expired.el("approval-expiry").dataset.guideState, "expired");
  await expired.press("#state-action");
  await expired.approve();
  assert.equal(expired.last("/api/vps/claude/plan").action, "renew");
  const fine = await open();
  assert.equal(fine.el("approval-expiry").dataset.guideState, undefined);
  assert.equal(fine.shows("How do I fix this?"), false);
});

test("a key issued just now is marked for the guide until another key is typed", async () => {
  const f = await open({ [AUTH]: signedIn });
  assert.equal(f.document.querySelector("[data-guide-state=fresh]"), null);
  await f.run("replace");
  assert.equal(f.panel(), "settings-panel", "a key issued just now goes into n8n next");
  assert.equal(f.el("copy-key").dataset.guideState, "fresh");
  await f.press("#settings-panel summary");
  await f.type("saved-client-key", "typed");
  assert.equal(f.el("copy-key").dataset.guideState, undefined, "a typed key is a saved key");
});

test("a kept operation lock still shows the one-time key, with its note in the receipt", async () => {
  const f = await install({ [AUTH]: signedIn, [APPLY]: { ...issued, operationLockRetained: true } });
  assert.equal(f.panel(), "settings-panel");
  assert.equal(f.said("client-key"), "one-time-fixture-key");
  assert.deepEqual(f.receipt(), ["", false, true], "the steps show the key, the receipt only the note");
  assert.equal(f.shows("#key-receipt-lock"), true);
  assert.equal(f.shows("#install-success"), false);
  assert.match(f.said("status-message"), /Save the one-time key now/u);
});

test("a just-issued key stays with the same installation and server, and with nothing else", async () => {
  const f = await open({ [AUTH]: signedIn });
  await f.run("replace");
  assert.equal(f.said("client-key"), "one-time-fixture-key");
  await f.again();
  assert.equal(f.said("client-key"), "one-time-fixture-key", "finding the same setup again keeps the key");
  assert.equal(f.panel(), "settings-panel");

  // Another wizard replaced the setup on the same server and network.
  f.routes[STATUS] = running({ installId: "b".repeat(32) });
  await f.again();
  assert.equal(f.el("client-key") === null, true, "the old key is not shown as the current one");
  assert.deepEqual(f.receipt(), ["one-time-fixture-key", true, true]);
  // A status without an install ID never restores a key either.
  f.routes[STATUS] = running({ installId: undefined });
  await f.again();
  assert.equal(f.el("client-key") === null, true);

  // Another server: the form comes back, and the receipt still names where the key belongs.
  f.server.identity = { ...sshIdentity, host: "203.0.113.20", fingerprint: `SHA256:${"b".repeat(43)}`, generation: 2 };
  await f.again();
  assert.equal(f.panel(), "ssh-panel");
  assert.deepEqual(f.receipt(), ["one-time-fixture-key", true, true]);
  assert.match(f.said("key-receipt-place"), /root@203\.0\.113\.10:22/u);

  // The same when an action that issues no key is answered by a replaced setup.
  const renewed = await open({ [AUTH]: signedIn });
  await renewed.run("replace");
  renewed.routes[APPLY] = { state: "installed" };
  renewed.routes[STATUS] = running({ installId: "b".repeat(32) });
  await renewed.run("renew");
  assert.equal(renewed.el("client-key") === null, true);
  assert.deepEqual(renewed.receipt(), ["one-time-fixture-key", true, true]);

  // Choosing another network is a boundary change, and removal ends the key.
  const other = await open({ [AUTH]: signedIn, [NETWORKS]: { networks: ["n8n_default", "proxy"], recommended: "n8n_default" } });
  await other.run("replace");
  await other.change("network", "proxy");
  assert.deepEqual(other.receipt(), ["", false, false]);
  const removed = await open({ [AUTH]: signedIn });
  await removed.run("replace");
  removed.routes[APPLY] = { state: "absent" };
  removed.routes[STATUS] = absent;
  await removed.run("remove");
  assert.equal(removed.shows("#key-receipt"), false);
  assert.equal(removed.title(), "Claude is removed");
});

test("an install whose check fails afterwards keeps its key, says that it is done and can be checked again", async () => {
  const f = await open({ [STATUS]: absent });
  f.routes[APPLY] = () => { f.routes[STATUS] = failure("The remote command timed out.", { status: 504 }); return issued; };
  await f.run("install");
  assert.equal(f.said("state-text"), "It is done. The remote command timed out.");
  assert.deepEqual(f.receipt(), ["one-time-fixture-key", true, true]);
  assert.doesNotMatch(f.text(), /Nothing changed|only looked/u);
  Object.assign(f.routes, { [STATUS]: status, [AUTH]: signedIn });
  await f.press("#state-action");
  assert.equal(f.panel(), "settings-panel");
  assert.equal(f.said("client-key"), "one-time-fixture-key");
});

test("a finished removal without a running n8n offers a new look instead of an install", async () => {
  const f = await open({ [DISCOVER]: { containers: [] }, [AUTH]: signedIn, [APPLY]: { state: "absent" } });
  await f.run("remove");
  assert.equal(f.title(), "Claude is removed");
  assert.equal(f.said("state-action"), "Check again");
});

test("a first status after apply that reports another installation keeps the key in the receipt only", async () => {
  const f = await open({ [AUTH]: signedIn, [APPLY]: { ...issued, clientKey: "earlier-key" } });
  await f.run("replace");
  assert.equal(f.said("client-key"), "earlier-key");
  // Replace returns installation A, but the very next status already reports replacement B.
  f.routes[APPLY] = issued;
  f.routes[STATUS] = running({ installId: "b".repeat(32) });
  await f.run("replace");
  assert.equal(f.el("client-key") === null, true, "neither key is offered as the current one");
  assert.deepEqual(f.receipt(), ["one-time-fixture-key", true, true]);
});

test("a typed Relmio key never outlives the server, n8n or network it was typed for", async () => {
  const more = { [AUTH]: signedIn, [NETWORKS]: { networks: ["n8n_default", "proxy"], recommended: "n8n_default" },
    [DISCOVER]: { containers: [{ name: "n8n", image: "n8nio/n8n", recommended: true }, { name: "other", image: "n8nio/n8n" }] } };
  for (const [reason, leave] of Object.entries({
    container: (f) => f.change("container", "other"),
    network: (f) => f.change("network", "proxy"),
    disconnect: (f) => f.disconnect(),
    "new key": (f) => f.run("replace"),
    pagehide: (f) => f.leave(),
  })) {
    const f = await open(more);
    await f.manage("[data-panel=settings-panel]");
    await f.press("#settings-panel summary");
    await f.type("saved-client-key", "typed-for-the-old-server");
    await leave(f);
    assert.equal(f.el("saved-client-key").value, "", reason);
    assert.equal(JSON.stringify(f.requests).includes("typed-for"), false, reason);
  }
});

test("the one-time key card shows its value whenever the n8n steps are off screen", async () => {
  const f = await install({ [AUTH]: signedIn });
  assert.deepEqual(f.receipt(), ["", false, false], "the steps show the key");
  await f.press("Manage");
  assert.deepEqual(f.receipt(), ["one-time-fixture-key", true, true]);
  await f.press("#copy-receipt");
  assert.deepEqual(f.clipboard, ["one-time-fixture-key"]);
  await f.manage("[data-panel=settings-panel]");
  assert.deepEqual(f.receipt(), ["", false, false]);
  f.leave();
  assert.equal(f.document.documentElement.textContent.includes("one-time-fixture-key"), false, "leaving the page ends the key");
});

test("nothing says that nothing changed once an action was sent, also not to a screen reader", async () => {
  const f = await open({ [AUTH]: signedIn });
  await f.review("remove");
  await f.press("#cancel-review");
  assert.equal(f.panel(), "manage-panel");
  assert.equal(f.said("status-message"), "Nothing was changed.");
  f.routes[APPLY] = failure("The remote command timed out.", { status: 504, remoteOutcomeUnknown: true });
  await f.run("remove");
  assert.equal(f.shows("#error-message"), true);
  assert.equal(f.el("apply-button").disabled, true, "a sent plan cannot be sent again");
  assert.doesNotMatch(f.said("status-message"), /nothing/iu);
  // The setup that is still there can be removed with a new plan.
  assert.equal(f.title(), "Relmio is working");
  await f.review("remove");
  assert.equal(f.shows("#error-message"), false);
  await f.press("#cancel-review");
  assert.equal(f.said("status-message"), "Nothing was changed.");
});

test("the final review names the n8n only for actions that bind one", async () => {
  for (const action of ["install", "replace", "renew", "sign-out", "remove"]) {
    const f = await open({ [STATUS]: action === "install" ? absent : status });
    await f.review(action);
    const deploys = ["install", "replace"].includes(action);
    assert.equal(f.said("review-boundary-label"), deploys ? "n8n / network" : "Installed companion / network", action);
    assert.equal(f.said("review-boundary"), `${deploys ? "n8n" : "relmio-claude"} / n8n_default`, action);
  }
});

test("a used server identity confirmation is put away after connecting, even when the look for n8n then fails", async () => {
  const f = await open({ [DISCOVER]: failure("Docker did not answer on the server.", { status: 502 }) }, { connected: false });
  await f.type("host", "203.0.113.10");
  await f.press("#scan-button");
  assert.equal(f.shows("#fingerprint-box"), true);
  assert.equal(f.el("trust-host").checked, false, "the page never confirms the server itself");
  assert.equal(f.el("connect-button").disabled, true);
  await f.press("#trust-host");
  await f.type("password", "wrong-fixture-password");
  // A refused sign-in keeps the confirmation, so the person can correct the password.
  const connect = f.routes["POST /api/ssh/connect"];
  f.routes["POST /api/ssh/connect"] = failure("SSH sign-in was refused.");
  await f.press("#connect-button");
  assert.equal(f.said("error-text"), "SSH sign-in was refused.");
  assert.equal(f.el("trust-host").checked, true);
  assert.equal(f.panel(), "ssh-panel");
  f.routes["POST /api/ssh/connect"] = connect;
  await f.type("password", "fixture-password");
  await f.press("#connect-button");
  assert.equal(f.last("/api/ssh/connect").expectedFingerprint, sshIdentity.fingerprint);
  assert.equal(f.said("state-text"), "Docker did not answer on the server.");
  assert.equal(f.el("trust-host").checked, false);
  assert.equal(f.el("fingerprint-box").hidden, true);
  assert.equal(f.said("fingerprint"), "");
  assert.equal(f.el("password").value, "");
  assert.equal(f.el("connect-button").disabled, true);
});
