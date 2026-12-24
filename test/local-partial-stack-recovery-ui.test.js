import assert from "node:assert/strict";
import test from "node:test";

import { dashboard, failure, installed, openLocal, planFor, relmioN8n } from "./helpers/local-page.js";

const INSTALL = "/api/local/install";

test("what a failed n8n left behind can be removed only when the server knows it as its own", async () => {
  for (const managedPartialStack of [true, "true", undefined]) {
    const page = await openLocal({ intent: "local-n8n-stack", api: { "POST /api/local/plan": (body) => planFor(body),
      [`POST ${INSTALL}`]: failure("n8n did not become ready.", { status: 500, managedPartialStack }),
      "POST /api/local/n8n/stack/remove": { target: "local-n8n-stack", removed: true } } });
    await page.press("Install");
    if (managedPartialStack !== true) {
      assert.equal(page.view(), "install-panel");
      assert.equal(page.shows("#remove-n8n-stack-confirm"), false);
      continue;
    }
    assert.equal(page.title(), "Manage n8n");
    assert.match(page.text(), /did not start\. Remove what is left/u);
    assert.equal(page.el("remove-n8n-stack-button").disabled, true);
    await page.press("#remove-n8n-stack-confirm");
    await page.press("#remove-n8n-stack-button");
    assert.deepEqual(page.sent("/api/local/n8n/stack/remove"), [{ confirmed: true }]);
    assert.equal(page.title(), "n8n is removed");
  }
});

test("a stopped n8n starts again before a setup goes on, and an unclear answer is not a success", async () => {
  const answer = { target: "local-n8n-stack", resumed: true, deploymentMode: "resumed-owned-disposable-stack" };
  const page = await openLocal({ api: { "GET /api/local/dashboard": dashboard(installed.stack({ state: "stopped" })), "POST /api/local/n8n/stack/resume": () => answer } });
  page.routes["GET /api/local/dashboard"] = dashboard(installed.stack());
  await page.press("Start");
  assert.deepEqual(page.sent("/api/local/n8n/stack/resume"), [{ confirmed: true }]);
  assert.match(page.text(), /n8n is running again/u);
  for (const change of [{ resumed: "true" }, { target: "other" }, { deploymentMode: "resumed" }]) {
    const unclear = await openLocal({ api: { "GET /api/local/dashboard": dashboard(installed.stack({ state: "stopped" })), "POST /api/local/n8n/stack/resume": { ...answer, ...change } } });
    await unclear.press("Start");
    assert.match(unclear.el("global-error-text").textContent, /unexpected answer/u);
    assert.doesNotMatch(unclear.text(), /running again/u);
  }
});

test("an n8n with a public link opens to the internet again only after a yes to its address", async () => {
  const address = "https://work.example.ngrok.app";
  const open = { publicAccess: "ngrok", ngrokPublicUrl: address, endpoints: { n8nLocal: "http://localhost:5679", ngrokPublic: address } };
  const RESUME = "/api/local/n8n/stack/resume";
  const start = { target: "local-n8n-stack", resumed: true, deploymentMode: "resumed-owned-disposable-stack" };
  const ask = async (page, press, asked) => {
    await page.press(press);
    assert.match(page.text(page.el("siwc-refresh")), asked);
    assert.equal(page.count(RESUME), 0, "nothing starts before the answer");
    await page.press("Cancel");
    assert.equal(page.count(RESUME), 0);
    assert.equal(page.shows("#global-error"), false);
    await page.press(press);
    await page.press(page.el("siwc-refresh").querySelector(".rm-button--primary"));
    assert.deepEqual(page.sent(RESUME), [{ confirmed: true }]);
  };
  const named = /This opens your n8n at https:\/\/work\.example\.ngrok\.app again\. Visitors need the name and password\./u;
  await ask(await openLocal({ api: { "GET /api/local/dashboard": dashboard(installed.stack({ state: "stopped", ...open })), [`POST ${RESUME}`]: start } }), "Start", named);

  // A setup that needs this n8n first asks the same, also when Relmio does not know whether it has a link.
  for (const [services, asked] of [[installed.stack({ state: "stopped", ...open }), named], [{ "local-n8n-stack": { state: "unavailable", actions: [] } }, /If your n8n has a public link, this opens it again\./u]]) {
    let started = false;
    const page = await openLocal({ intent: "n8n-supergrok-oauth", api: { "GET /api/local/dashboard": dashboard(services),
      "GET /api/local/docker/status": () => ({ dockerAvailable: true, localN8nStackState: started ? "healthy" : "stopped" }),
      "GET /api/local/n8n/discover": () => ({ containers: started ? [relmioN8n()] : [] }), "POST /api/local/plan": (body) => planFor(body, { found: relmioN8n() }),
      [`POST ${RESUME}`]: () => { started = true; return start; } } });
    assert.equal(page.title(), "Your n8n is stopped");
    await ask(page, "Start n8n", asked);
    assert.equal(page.title(), "Ready to install", "the setup goes on by itself");
  }
});
