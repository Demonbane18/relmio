import assert from "node:assert/strict";
import test from "node:test";
import { INSTALLED, ROUTES, failure, modelStatus, openRoute, sshIdentity } from "./helpers/route-page.js";

const FIELDS = ["host", "port", "username", "password"];
const invalid = f => FIELDS.filter(id => f.el(id).getAttribute("aria-invalid") === "true");
const describedBy = (f, id) => (f.el(id).getAttribute("aria-describedby") ?? "").split(" ");
// The server form up to the password.
async function confirmServer(f, route) {
  await f.type("host", "203.0.113.10");
  await f.press(route.scan);
  await f.press(route.trust);
  await f.type("password", "fixture-password");
}

for (const [page, route] of Object.entries(ROUTES)) {
  test(`${page} marks the rejected sign-in field by its visible name and clears it when corrected`, async () => {
    const f = await openRoute(page, { connected: false });
    const rejects = async (path, message, press, id, name) => {
      f.routes[`POST ${path}`] = failure(message);
      await f.press(press);
      assert.deepEqual(invalid(f), [id]);
      assert.ok(describedBy(f, id).includes("error-text"));
      assert.equal(f.said("error-text"), `${name} is invalid.`);
      assert.equal(f.shows("#error-message"), true);
      assert.equal(f.focused(), "error-message");
      if (!f.shows(`#${id}`)) await f.press("More options");
      await f.type(id, f.el(id).value);
      assert.deepEqual(invalid(f), []);
      assert.equal(describedBy(f, id).includes("error-text"), false);
      assert.equal(f.shows("#error-message"), false);
    };
    await f.type("host", "203.0.113.10");
    await rejects("/api/ssh/fingerprint", "Hostname is invalid.", route.scan, "host", "Server address");
    assert.ok(describedBy(f, "host").includes("host-hint"), "the field keeps its own hint");
    await rejects("/api/ssh/fingerprint", "Port is invalid.", route.scan, "port", "Connection port");
    f.routes["POST /api/ssh/fingerprint"] = { fingerprint: sshIdentity.fingerprint };
    await confirmServer(f, route);
    await rejects("/api/ssh/connect", "Username is invalid.", route.connect, "username", "Sign-in name");
    await f.type("password", "fixture-password");
    await rejects("/api/ssh/connect", "Password is invalid.", route.connect, "password", "Server password");
    // Another failure marks nothing.
    await f.type("password", "fixture-password");
    f.routes["POST /api/ssh/connect"] = failure("The VPS is unreachable.");
    await f.press(route.connect);
    assert.deepEqual(invalid(f), []);
    assert.equal(f.said("error-text"), "The VPS is unreachable.");
  });

  test(`${page} reports an empty field itself before it asks the server`, async () => {
    const f = await openRoute(page, { connected: false });
    await f.press(route.scan);
    assert.deepEqual(invalid(f), ["host"]);
    assert.equal(f.said("error-text"), "Server address is invalid.");
    assert.deepEqual(f.asked(), []);
    await confirmServer(f, route);
    await f.type("password", "");
    await f.press(route.connect);
    assert.deepEqual(invalid(f), ["password"]);
    assert.deepEqual(f.asked(), ["/api/ssh/fingerprint"]);
    await f.type("password", "fixture-password");
    assert.deepEqual(invalid(f), []);
    assert.equal(f.shows("#error-message"), false);
  });

  test(`${page} leads with what the check found when no n8n runs, and picks Relmio's n8n otherwise`, async () => {
    const stopped = { code: "n8n_stopped", level: "fail", flows: [], text: "n8n is on this server, but it is stopped.",
      next: { kind: "owner", command: "docker start n8n-old", text: "Start it the way you normally do, then check again." } };
    const f = await openRoute(page, { api: { "POST /api/discover": { containers: [], candidates: [{ name: "n8n-old", image: "n8nio/n8n:2.40.7", state: "exited", reason: "stopped" }], findings: [stopped] } } });
    assert.equal(f.panel(), "state-panel");
    assert.equal(f.said("state-text"), stopped.text);
    assert.match(f.said("state-next"), /docker start n8n-old/u, "the next step comes from this finding");
    assert.equal(f.guideErrors.at(-1).code, "n8n_stopped");
    // Without a finding the server's own sentence shows, and no next step stays behind.
    f.routes["POST /api/discover"] = { containers: [], noneFoundMessage: "No running official n8n container was found." };
    await f.press("#state-action");
    assert.equal(f.said("state-text"), "No running official n8n container was found.");
    assert.equal(f.shows("#state-next"), false);
    f.routes["POST /api/discover"] = { containers: [{ name: "n8n-worker", image: "n8nio/n8n" }, { name: "n8n-main", image: "n8nio/n8n", recommended: true }] };
    await f.press("#state-action");
    assert.equal(f.last("/api/networks").containerName, "n8n-main");
    assert.equal(f.panel(), "selection-panel");
  });

  test(`${page} drops the previous n8n's findings when the new one's networks cannot be read`, async () => {
    const warning = { code: "n8n_queue_worker_off_network", level: "warn", flows: [], text: "A worker of this n8n is on another network." };
    const f = await openRoute(page, { api: {
      "POST /api/discover": { containers: [{ name: "n8n", image: "n8nio/n8n", recommended: true }, { name: "other", image: "n8nio/n8n" }] },
      "POST /api/networks": { networks: ["n8n_default"], recommended: "n8n_default", instanceAi: { status: "enabled" }, findings: [warning] },
    } });
    assert.match(f.said("connect-next"), /A worker of this n8n/u);
    f.routes["POST /api/networks"] = failure("The Docker networks could not be read.");
    await f.change(route.container, "other");
    assert.equal(f.said("state-text"), "The Docker networks could not be read.");
    assert.equal(f.said("connect-next"), "");
    assert.equal(f.said("state-other"), "Use another server", "an n8n that could not be read offers no choice of its network");
  });

  test(`${page} puts a used server confirmation away after connecting, even when the look for n8n then fails`, async () => {
    const f = await openRoute(page, { connected: false, api: { "POST /api/discover": failure("Docker did not answer on the server.", { status: 502 }) } });
    await confirmServer(f, route);
    // A refused sign-in keeps the confirmation, so the person can correct the password.
    const connect = f.routes["POST /api/ssh/connect"];
    f.routes["POST /api/ssh/connect"] = failure("SSH sign-in was refused.");
    await f.press(route.connect);
    assert.equal(f.find(route.trust).checked, true);
    assert.equal(f.el("password").value, "", "the password is sent once and not kept");
    f.routes["POST /api/ssh/connect"] = connect;
    await f.type("password", "fixture-password");
    await f.press(route.connect);
    assert.equal(f.last("/api/ssh/connect").expectedFingerprint, sshIdentity.fingerprint);
    assert.equal(f.said("state-text"), "Docker did not answer on the server.");
    assert.equal(f.find(route.connect).disabled, true);
    await f.press("Use another server");
    assert.equal(f.panel(), "ssh-panel");
    assert.equal(f.said(route.fingerprint), "");
    assert.equal(f.find(route.trust).checked, false);
    assert.equal(f.shows("#fingerprint-box"), false, "another attempt starts with a fresh check");
  });

  test(`${page} asks who the server is before it offers the tick`, async () => {
    const f = await openRoute(page, { connected: false });
    await f.type("host", "203.0.113.10");
    await f.press(route.scan);
    assert.equal(f.focused(), "fingerprint-title", "the question and the code come before the tick");
    assert.equal(f.find(route.trust).checked, false, "the page never confirms the server itself");
  });

  test(`${page} says in sight that its session is lost or that Relmio has ended`, async () => {
    const lost = await openRoute(page, { session: null });
    assert.equal(lost.shows("#error-message"), true);
    assert.match(lost.said("error-text"), /lost its link to Relmio/u);
    assert.equal(lost.guideErrors.at(-1).status, 401, "error help lists the ways to open a new page");
    await lost.type("host", "203.0.113.10");
    await lost.press(route.scan);
    assert.match(lost.said("error-text"), /lost its link to Relmio/u);
    assert.deepEqual(lost.asked(), []);

    const ended = await openRoute(page);
    ended.end();
    await ended.again();
    assert.equal(ended.shows("#error-message"), true);
    assert.match(ended.said("error-text"), /Relmio does not answer/u);
    assert.equal(ended.guideErrors.at(-1).status, 401);
    const first = await openRoute(page, { connected: false });
    first.end();
    await first.type("host", "203.0.113.10");
    await first.press(route.scan);
    assert.match(first.said("error-text"), /Relmio does not answer/u);
  });

  test(`${page} says in sight why Disconnect did not work, and lets it be tried again`, async () => {
    const f = await openRoute(page, { api: { "POST /api/disconnect": failure("The session could not be closed.") } });
    f.server.identity = { ...sshIdentity, generation: 2 };
    await f.again();
    assert.equal(f.panel(), "ssh-panel");
    await f.reach(f.el("ssh-disconnect"));
    assert.equal(f.said("error-text"), "The session could not be closed.");
    assert.equal(f.focused(), "error-message");
    assert.equal(f.el("ssh-disconnect").disabled, false);
  });

  test(`${page} does not promise that nothing changes while an approved change runs`, async () => {
    const f = await openRoute(page);
    let finish;
    f.routes[`POST ${route.apply}`] = (body) => new Promise((resolve) => {
      const answer = route.api[`POST ${route.apply}`];
      finish = () => resolve(typeof answer === "function" ? answer(body) : answer);
    });
    await route.review(f);
    assert.equal(f.shows("#approval-note"), true);
    if (route.consent) await f.press(route.consent);
    await f.press(route.install);
    assert.equal(f.shows("#approval-note"), false);
    finish();
    await f.settle();
    // A model is still on its way after the request. The others are done.
    assert.equal(f.shows("#approval-note"), page !== "local-model-vps");
  });
}

const CLAIM = /nothing (?:has )?changed|only looked/iu;
for (const [page, setup] of Object.entries(INSTALLED)) {
  const route = ROUTES[page];

  test(`${page}: a failed install says why, shows what is on the server now and can be tried again`, async () => {
    const f = await openRoute(page, { api: { [`POST ${route.apply}`]: failure("The build did not finish.", { status: 502 }) } });
    f.asked();
    await f.install();
    assert.equal(f.shows("#error-message"), true);
    assert.equal(f.said("error-text"), "The build did not finish.");
    assert.equal(f.focused(), "error-message");
    assert.equal(f.asked().at(-1), setup.statusPath.split(" ")[1], "the page looks at the server again");
    assert.equal(f.panel(), "selection-panel", "nothing is installed, so the setup can start again");
    assert.doesNotMatch(f.text(), CLAIM);
    f.routes[`POST ${route.apply}`] = route.api[`POST ${route.apply}`];
    await route.review(f);
    assert.equal(f.shows("#error-message"), false, "the old error does not follow to another view");
    assert.equal(f.panel(), "review-panel");
    if (route.consent) {
      assert.equal(f.find(route.consent).checked, false, "a new plan needs a new approval");
      await f.press(route.consent);
    }
    await f.press(route.install);
    assert.ok(f.asked().includes(route.apply), "the new approval is sent");
    assert.equal(f.shows("#error-message"), false);
  });

  test(`${page}: an install that worked although its answer was lost shows what is there, below the error`, async () => {
    const f = await openRoute(page);
    f.routes[`POST ${route.apply}`] = () => {
      f.routes[setup.statusPath] = setup.status;
      throw failure("The remote command timed out.", { status: 504, remoteOutcomeUnknown: true });
    };
    await f.install();
    assert.equal(f.said("error-text"), "The remote command timed out.");
    assert.equal(f.guideErrors.at(-1).remoteOutcomeUnknown, true, "error help stays with the change that failed");
    assert.notEqual(f.panel(), "review-panel");
    assert.equal(f.shows("Manage"), true, "the installed setup can be managed");
    assert.doesNotMatch(f.text(), CLAIM);
  });

  test(`${page}: a failed install on a server that does not answer keeps both reasons and a way on`, async () => {
    const f = await openRoute(page);
    f.routes[`POST ${route.apply}`] = () => {
      f.routes[setup.statusPath] = failure("The server did not answer.", { status: 504 });
      throw failure("The build did not finish.", { status: 502 });
    };
    await f.install();
    assert.equal(f.said("error-text"), "The build did not finish.");
    assert.equal(f.said("state-text"), "The server did not answer.");
    // The n8n it found earlier is one press away, without a word that nothing changed.
    await f.press("Change n8n");
    assert.doesNotMatch(f.text(), CLAIM);
    f.routes[setup.statusPath] = setup.status;
    await f.press("#selection-continue");
    assert.notEqual(f.panel(), "selection-panel", "Continue looks at the server again instead of doing nothing");
    assert.equal(f.shows("Manage"), true);
  });

  test(`${page}: a finished removal is said in sight and leads to a new install`, async () => {
    const f = await openRoute(page, { api: { [setup.statusPath]: setup.status } });
    await f.manage(setup.remove);
    await f.press(setup.consent);
    f.routes[`POST ${route.apply}`] = () => {
      f.routes[setup.statusPath] = route.api[setup.statusPath];
      return { state: "absent", removed: true };
    };
    await f.press(route.install);
    const removed = () => {
      assert.equal(f.title(), `${setup.name} is removed`);
      assert.equal(f.said("state-text"), "Your n8n is unchanged.");
      assert.equal(f.el("route-state").dataset.tone, "success");
      assert.equal(f.shows("#manage-button"), false);
      assert.doesNotMatch(f.text(), CLAIM);
    };
    removed();
    assert.equal(f.focused(), "state-title");
    await f.press("Install again");
    if (page === "claude-vps") {
      assert.equal(f.panel(), "approval-panel");
      await f.press("#cancel-approval");
      removed();
    } else if (page === "supergrok-vps") {
      assert.equal(f.panel(), "review-panel");
      await f.press("#cancel-review");
      removed();
    } else {
      assert.equal(f.panel(), "selection-panel", "another model can be chosen first");
    }
    await f.again();
    assert.equal(f.panel(), "selection-panel");
  });
}

test("a removal that left its lock on the server says so in sight", async () => {
  for (const page of ["claude-vps", "supergrok-vps"]) {
    const { name, statusPath, status, remove, consent } = INSTALLED[page];
    const { apply, install } = ROUTES[page];
    const f = await openRoute(page, { api: { [statusPath]: status, [`POST ${apply}`]: { state: "absent", removed: true, operationLockRetained: true } } });
    await f.manage(remove);
    await f.press(consent);
    await f.press(install);
    assert.equal(f.title(), `${name} is removed`);
    assert.equal(f.shows("#error-message"), true, page);
    assert.match(f.said("error-text"), /^It is done\. .*locked this setup/u, page);
  }
});

test("an answer that this server cannot change offers another server", async () => {
  for (const [page, api] of [
    ["claude-vps", { "GET /api/vps/claude/status": { state: "invalid" } }],
    ["supergrok-vps", { "POST /api/vps/supergrok/status": { ...INSTALLED["supergrok-vps"].status, state: "partial" } }],
    ["local-model-vps", { "POST /api/vps/local-model/status": { state: "unavailable" } }],
    ["local-model-vps", { "GET /api/ssh/host-report": { host: { memoryBytes: 2 * 1024 ** 3 } } }],
  ]) {
    const f = await openRoute(page, { api });
    assert.equal(f.panel(), "state-panel", page);
    await f.press("Use another server");
    assert.equal(f.count("/api/disconnect"), 1, page);
    assert.equal(f.panel(), "ssh-panel", page);
  }
});

test("the steps that turn n8n's Assistant on have their own name beside a server check without warnings", async () => {
  const f = await openRoute("assistant", { api: {
    "POST /api/networks": { networks: ["n8n_default"], recommended: "n8n_default", instanceAi: { status: "unverified" } },
    "GET /api/ssh/host-report": { host: {}, rows: [] },
  } });
  assert.equal(f.shows("Details · Server check: no warnings"), true);
  await f.press("How do I turn it on?");
  assert.match(f.text(), /N8N_DISABLED_MODULES/u);
});

test("a failed Assistant install says in sight why the server form is back", async () => {
  const f = await openRoute("assistant", { api: { "POST /api/assistant/install": failure("The sandbox did not start.", { status: 502 }) } });
  await f.install();
  assert.equal(f.panel(), "ssh-panel");
  assert.equal(f.said("error-text"), "The sandbox did not start. Connect again before you try once more.");
  assert.equal(f.focused(), "error-message");
  assert.equal(f.find("#install-confirm").checked, false, "another try needs a new approval");
});

test("the note about approvals comes back once the model has arrived", async () => {
  const f = await openRoute("local-model-vps");
  await f.install();
  await f.press("Manage");
  assert.equal(f.shows("#approval-note"), false, "the download goes on behind every view");
  f.routes["POST /api/vps/local-model/status"] = modelStatus("model-ready");
  await f.again();
  assert.equal(f.shows("#approval-note"), true);
});

test("a model set up earlier is found by its exact names, and rejected names are marked", async () => {
  const f = await openRoute("local-model-vps", { api: { "POST /api/discover": { containers: [] } } });
  await f.reach(f.document.querySelector("#manual-offer button"));
  assert.equal(f.panel(), "manual-recovery");
  const marked = () => ["manual-container", "manual-network"].filter(id => f.el(id).getAttribute("aria-invalid") === "true");
  await f.type("manual-container", "n8n;rm");
  await f.press("#inspect-owned");
  assert.deepEqual(marked(), ["manual-container", "manual-network"]);
  assert.ok(describedBy(f, "manual-container").includes("error-text"));
  assert.equal(f.count("/api/vps/local-model/status"), 0);
  await f.type("manual-container", "original-n8n");
  assert.deepEqual(marked(), ["manual-network"]);
  await f.type("manual-network", "original_network");
  await f.press("#inspect-owned");
  assert.deepEqual(marked(), []);
  assert.deepEqual(f.last("/api/vps/local-model/status"), { containerName: "original-n8n", networkName: "original_network" });
  assert.match(f.said("error-text"), /found no model/u);
});
