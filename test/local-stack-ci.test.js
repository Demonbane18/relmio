import assert from "node:assert/strict";
import test from "node:test";
import { verifyLiveN8n } from "../scripts/local-stack-ci.mjs";

function stackApi(override = {}) {
  return async (url, options) => {
    const { pathname } = new URL(url);
    if (pathname === "/healthz/readiness") return Response.json({ status: override.readiness ?? "ok" });
    if (pathname === "/rest/owner/setup") {
      const { email } = JSON.parse(options.body);
      return Response.json({ data: { email, role: override.role ?? "global:owner" } }, {
        headers: override.noSession ? {} : { "set-cookie": "n8n-auth=ci-session; HttpOnly; Path=/" },
      });
    }
    if (options.headers.cookie !== "n8n-auth=ci-session") return new Response(null, { status: 401 });
    if (pathname === "/rest/settings") return Response.json({ data: {
      versionCli: override.version ?? "2.50.17",
      userManagement: { showSetupOnFirstLoad: override.setupPending ?? false },
    } });
    if (pathname === "/rest/assistant/settings") {
      return Response.json({ data: { sandboxEnabled: true, sandboxProvider: "n8n-sandbox" } });
    }
    if (pathname === "/rest/assistant/settings/verify/sandbox" && options.method === "POST") {
      const verification = override.verifications?.shift() ?? override.verification;
      return Response.json({ data: verification ?? { ok: true, startupMs: 1200 } });
    }
    return new Response(null, { status: 404 });
  };
}

test("live stack check requires readiness, the pinned server, a working owner session and successful sandbox execution", async () => {
  await verifyLiveN8n(stackApi());
  for (const failure of [
    { readiness: "starting" }, { role: "global:member" }, { noSession: true },
    { setupPending: true }, { version: "2.42.5" },
    { verification: { ok: false, failure: "provider_error" } }, { verification: { status: "ok" } },
  ]) {
    await assert.rejects(verifyLiveN8n(stackApi(failure), { sandboxReadyMs: 0 }));
  }
});

test("live stack check waits for the sandbox runner and reports n8n's reason when it never works", async () => {
  const starting = { ok: false, failure: "unreachable", error: "no runner is available" };
  await verifyLiveN8n(stackApi({ verifications: [starting, starting] }), { retryMs: 1 });
  await assert.rejects(verifyLiveN8n(stackApi({ verification: starting }), { sandboxReadyMs: 0 }), /no runner is available/u);
});
