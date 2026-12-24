import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  SIWC_RENEWAL_PROGRAM, copySiwcConnection, requireRenewedSiwcAccount, siwcConnectionRequest, siwcRenewalRequest,
} from "../src/domain/siwc-renewal.js";
import {
  acceptAuthHandoff, commitAuthorization, ensureSiwcHost, getAccessToken, prepareAuthHandoff, readAuthHandoff,
  readRegistration, setPlanEnabled,
} from "../src/services/siwc-session.mjs";

const registrationId = "registration_installed";
const runtimeId = "vps_n8n";
const clientId = "oaiapp_installed";
const identity = Object.freeze({ issuer: "https://auth.openai.com", subject: "installed-subject", email: "owner@example.test" });
const tokens = (name, scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct") => ({
  access_token: `private-access-${name}`, refresh_token: `private-refresh-${name}`, id_token: `private-identity-${name}`,
  scope, token_type: "Bearer", expires_in: 3600,
});
const REFUSED = { code: 1, stdout: "", stderr: "The ChatGPT sign-in was not renewed." };

// The program as the companion runs it. Only the path of its own session module differs here.
const program = SIWC_RENEWAL_PROGRAM.replace("/app/services/siwc-session.mjs",
  new URL("../src/services/siwc-session.mjs", import.meta.url).href);

async function temporaryStore(t) {
  const storageRoot = await mkdtemp(join(tmpdir(), "relmio-siwc-renewal-"));
  t.after(() => rm(storageRoot, { recursive: true, force: true }));
  return storageRoot;
}

function companion(storageRoot, environment = {}) {
  const registration = { storageRoot, registrationId };
  return {
    storageRoot, registration,
    record: () => readRegistration(registration),
    async run(input) {
      const child = spawn(process.execPath, ["--input-type=module", "-e", program], { env: { ...process.env,
        N8N_OPENAI_OAUTH_HOME: storageRoot, RELMIO_RUNTIME_ID: runtimeId, RELMIO_REGISTRATION_ID: registrationId, ...environment } });
      child.stdin.on("error", () => {}); // An oversized request is refused before it is read to its end.
      child.stdin.end(input);
      const [stdout, stderr, code] = await Promise.all([Array.fromAsync(child.stdout), Array.fromAsync(child.stderr),
        new Promise((resolve) => child.once("close", resolve))]);
      return { code, stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString() };
    },
  };
}

async function installedCompanion(t, environment) {
  const installed = companion(await temporaryStore(t), environment);
  await commitAuthorization({ ...installed.registration, runtimeId, clientId, identity, tokens: tokens("first") });
  return installed;
}

async function readConnection(installed) {
  const { stdout } = await installed.run(siwcConnectionRequest(registrationId));
  return copySiwcConnection(JSON.parse(stdout).connection, registrationId);
}

test("the installed companion names its own connection without any token and changes nothing", async (t) => {
  const installed = await installedCompanion(t);
  const before = await installed.record();
  const result = await installed.run(siwcConnectionRequest(registrationId));
  assert.deepEqual([result.code, result.stderr], [0, ""]);
  assert.doesNotMatch(result.stdout, /private-/u);
  assert.deepEqual(copySiwcConnection(JSON.parse(result.stdout).connection, registrationId),
    { registrationId, clientId, ...identity, hostId: before.owner.hostId, generation: before.generation });
  assert.deepEqual(await installed.record(), before);
});

test("a repeated sign-in replaces an ended, paused or working session in place and turns plan use on", async (t) => {
  for (const [name, prepare] of Object.entries({
    ended: async ({ registration }) => assert.rejects(getAccessToken(registration, { runtimeId, minValidityMs: 3_600_000 }, {
      fetchImpl: async (url) => url.endsWith("/openid-configuration")
        ? Response.json({ issuer: identity.issuer, authorization_endpoint: `${identity.issuer}/api/accounts/authorize`,
          token_endpoint: `${identity.issuer}/api/accounts/oauth/token`, jwks_uri: `${identity.issuer}/.well-known/jwks.json` })
        : Response.json({ error: "invalid_grant" }, { status: 400 }),
    }), { recovery: "reauthorize" }),
    paused: async ({ registration, record }) => setPlanEnabled(registration,
      { enabled: false, expectedGeneration: (await record()).generation }),
    working: async () => {},
  })) await t.test(name, async (t) => {
    const installed = await installedCompanion(t);
    await prepare(installed);
    const before = await installed.record();
    const connection = await readConnection(installed);
    const result = await installed.run(siwcRenewalRequest({ connection, identity, tokens: tokens("second") }));
    assert.deepEqual([result.code, result.stderr], [0, ""]);
    assert.doesNotMatch(result.stdout, /private-/u);
    const { account } = JSON.parse(result.stdout);
    assert.equal(requireRenewedSiwcAccount(account, connection, runtimeId), account);
    const after = await installed.record();
    assert.equal(account.generation, after.generation);
    assert.deepEqual([after.registrationId, after.clientId, after.owner, after.planEnabled],
      [registrationId, clientId, before.owner, true]);
    assert.equal(after.session.refreshToken, "private-refresh-second");
    assert.doesNotMatch(JSON.stringify(after), /-first/u);
    assert.equal((await getAccessToken(installed.registration, { runtimeId })).accessToken, "private-access-second");
  });
});

test("a request for another registration, app, account or generation is refused with one fixed sentence", async (t) => {
  const installed = await installedCompanion(t);
  const before = await installed.record();
  const request = JSON.parse(siwcRenewalRequest({ connection: await readConnection(installed), identity, tokens: tokens("second") }));
  const inputs = {
    "another registration": { ...request, registrationId: "registration_other" },
    "a read of another registration": { registrationId: "registration_other" },
    "an outdated generation": { ...request, expectedGeneration: randomUUID() },
    "no generation": { ...request, expectedGeneration: undefined },
    "another app": { ...request, clientId: "oaiapp_other" },
    "another account": { ...request, identity: { ...identity, subject: "other-subject" } },
    "unusable tokens": { ...request, tokens: { ...request.tokens, expires_in: "private-expiry" } },
    "a request larger than any sign-in": { ...request, padding: "x".repeat(65_536) },
  };
  for (const [name, input] of Object.entries(inputs)) {
    assert.deepEqual(await installed.run(JSON.stringify(input)), REFUSED, name);
  }
  assert.deepEqual(await installed.run(`${JSON.stringify(request)} private-trailer`), REFUSED, "not one JSON value");
  assert.deepEqual(await installed.record(), before);
});

test("a store that this companion does not own is refused, for reading and for renewing", async (t) => {
  const refused = async (installed, name) => {
    const { generation } = await installed.record();
    for (const input of [siwcConnectionRequest(registrationId),
      JSON.stringify({ registrationId, clientId, expectedGeneration: generation, identity, tokens: tokens("second") })]) {
      assert.deepEqual(await installed.run(input), REFUSED, name);
    }
    assert.equal((await installed.record()).generation, generation, name);
  };
  await refused(await installedCompanion(t, { RELMIO_RUNTIME_ID: "another-runtime" }), "another runtime");

  const copied = await installedCompanion(t);
  await writeFile(join(copied.storageRoot, "host.json"), JSON.stringify({ schemaVersion: 1, hostId: `urn:uuid:${randomUUID()}` }));
  await refused(copied, "a store copied from another host");

  // A connection on its way to another host cannot be renewed by the one that gives it away.
  const leaving = await installedCompanion(t);
  const { generation } = await leaving.record();
  const target = await ensureSiwcHost({ storageRoot: await temporaryStore(t), runtimeId });
  await prepareAuthHandoff(leaving.registration, { expectedGeneration: generation, target, backgroundConsent: false });
  await refused(leaving, "an unfinished transfer");

  const empty = companion(await temporaryStore(t));
  assert.deepEqual(await empty.run(siwcConnectionRequest(registrationId)), REFUSED);
  assert.deepEqual(await readdir(empty.storageRoot), [], "a refused read creates nothing");
});

test("a companion that received its connection keeps the transfer receipt after a renewal", async (t) => {
  const source = { storageRoot: await temporaryStore(t), registrationId };
  const { generation } = await commitAuthorization({ ...source, runtimeId: "local", clientId, identity, tokens: tokens("first") });
  const installed = companion(await temporaryStore(t));
  const target = await ensureSiwcHost({ storageRoot: installed.storageRoot, runtimeId });
  const { handoffId } = await prepareAuthHandoff(source, { expectedGeneration: generation, target, backgroundConsent: false });
  await acceptAuthHandoff({ storageRoot: installed.storageRoot, runtimeId, expectedTarget: target, expectedRegistrationId: registrationId,
    contents: await readAuthHandoff(source, { handoffId, expectedGeneration: generation }) });
  const { acceptedHandoff } = await installed.record();
  const connection = await readConnection(installed);
  assert.equal(connection.hostId, target.hostId, "the companion's own host, not the computer that installed it");
  assert.equal((await installed.run(siwcRenewalRequest({ connection, identity, tokens: tokens("second") }))).code, 0);
  assert.deepEqual((await installed.record()).acceptedHandoff, acceptedHandoff);
});

const connection = Object.freeze({ registrationId, clientId, ...identity,
  hostId: "urn:uuid:912eb843-21f6-4e5d-962c-a11390686d62", generation: "68f572d8-2b56-4ef2-a6c2-7791078a1161" });

test("only a complete connection of the selected registration is accepted, and only its identifiers", () => {
  assert.deepEqual(copySiwcConnection({ ...connection, session: tokens("leaked"), refreshToken: "private-refresh" }, registrationId), connection);
  const { email, ...withoutEmail } = connection;
  assert.ok(email);
  assert.deepEqual(copySiwcConnection(withoutEmail, registrationId), withoutEmail);
  for (const change of [
    { registrationId: "registration_other" }, { clientId: "dynamic_agent_client" }, { clientId: "oaiapp\nother" }, { clientId: "" },
    { issuer: undefined }, { subject: "" }, { subject: "x".repeat(513) }, { email: "" }, { email: "x".repeat(257) }, { email: null },
    { hostId: "912eb843-21f6-4e5d-962c-a11390686d62" }, { hostId: undefined }, { generation: "latest" }, { generation: undefined },
  ]) assert.throws(() => copySiwcConnection({ ...connection, ...change }, registrationId), /could not be read/u, JSON.stringify(change));
  for (const value of [undefined, null, "connection", []]) assert.throws(() => copySiwcConnection(value, registrationId), /could not be read/u);
  assert.throws(() => copySiwcConnection({ ...connection, registrationId: "../auth" }, "../auth"), /could not be read/u);
});

test("a sign-in of another account or without plan use is refused before anything is sent", () => {
  assert.deepEqual(JSON.parse(siwcRenewalRequest({ connection, identity, tokens: tokens("second") })),
    { registrationId, clientId, expectedGeneration: connection.generation, identity, tokens: tokens("second") });
  // ChatGPT can report a changed email for the same account.
  assert.ok(siwcRenewalRequest({ connection, identity: { ...identity, email: "renamed@example.test" }, tokens: tokens("second") }));
  for (const other of [{ ...identity, subject: "other-subject" }, { ...identity, issuer: "https://other.example" }, undefined]) {
    assert.throws(() => siwcRenewalRequest({ connection, identity: other, tokens: tokens("second") }), /different account/u);
  }
  for (const scope of [undefined, "", "openid profile email", "openid chatgpt.tokens.use.direct.extra"]) {
    assert.throws(() => siwcRenewalRequest({ connection, identity, tokens: { ...tokens("second"), scope } }),
      { code: "access_denied", recovery: "enable-plan" }, String(scope));
  }
});

test("a renewal counts only when the same companion reports a working sign-in with plan use", () => {
  const account = { registrationId, ownerHostId: connection.hostId, ownerRuntimeId: runtimeId, ownership: "owned",
    session: "connected", planEnabled: true };
  assert.equal(requireRenewedSiwcAccount(account, connection, runtimeId), account);
  for (const change of [{ registrationId: "registration_other" }, { ownerHostId: `urn:uuid:${randomUUID()}` }, { ownerRuntimeId: "local" },
    { ownership: "transferred" }, { session: "reauthorize" }, { planEnabled: false }]) {
    assert.throws(() => requireRenewedSiwcAccount({ ...account, ...change }, connection, runtimeId), /could not be confirmed/u, JSON.stringify(change));
  }
  assert.throws(() => requireRenewedSiwcAccount(undefined, connection, runtimeId), /could not be confirmed/u);
});
