import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { isOpenAiAuthorizationUrl } from '../src/browser.js';
import { getAuthStatus, listAuthRegistrations, startOAuthLogin } from '../src/services/oauth.js';
import {
  acceptAuthHandoff, ensureSiwcHost, finishAuthHandoff, prepareAuthHandoff,
  readAuthHandoff, readAuthHandoffReceipt, readPendingAuthHandoff, readRegistration,
  selectRegistration, setPlanEnabled,
} from '../src/services/siwc-session.mjs';

const issuer = 'https://auth.openai.com';
const clientId = 'oaiapp_realm_test';
const discovery = { issuer, authorization_endpoint: `${issuer}/api/accounts/authorize`,
  token_endpoint: `${issuer}/api/accounts/oauth/token`, jwks_uri: `${issuer}/.well-known/jwks.json` };
const tokenFixture = scope => ({ access_token: 'opaque-secret-access', refresh_token: 'opaque-secret-refresh',
  expires_in: 3600, token_type: 'Bearer', scope });

async function fixture(t, { grant = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
  changeNonce = false, changeSubject = false, wrongAudience = false, audience, azp,
  wrongIssuer = false, badSignature = false, futureIssuedAt = false, wrongTokenClient = false,
  expired = false, returnedClient = clientId, tokenDelay, tokenError,
  callbackParams = [], callbackError, beforeCallback } = {}) {
  const storageRoot = await fs.mkdtemp(join(tmpdir(), 'relmio-siwc-oauth-'));
  t.after(() => fs.rm(storageRoot, { recursive: true, force: true }));
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'test-key', alg: 'RS256', use: 'sig' };
  let authorization, callbackResult, callbackUrl, issuedSubject = 'verified-subject';
  let currentTokenError = tokenError, currentReturnedClient = returnedClient, exchanges = 0;
  let currentCallbackError = callbackError;
  const fetchImpl = async (url, options = {}) => {
    if (url === `${issuer}/.well-known/openid-configuration`) return Response.json(discovery);
    if (url === discovery.jwks_uri) return Response.json({ keys: [jwk] });
    if (url === discovery.token_endpoint) {
      exchanges++;
      const form = options.body;
      assert.equal(form.get('grant_type'), 'authorization_code');
      assert.equal(form.get('client_id'), clientId);
      assert.equal(form.get('redirect_uri'), authorization.searchParams.get('redirect_uri'));
      assert.ok(form.get('code_verifier'));
      assert.equal(form.get('resource'), 'https://api.openai.com/v1');
      if (currentTokenError) return Response.json({ error: currentTokenError, error_description: 'opaque-secret-provider-body' },
        { status: 400, headers: { 'x-request-id': 'request_fixture' } });
      if (tokenDelay) await tokenDelay();
      const issuedAt = Math.floor(Date.now() / 1000);
      const signer = badSignature ? (await generateKeyPair('RS256')).privateKey : privateKey;
      const token = await new SignJWT({ nonce: changeNonce ? 'wrong-nonce' : authorization.searchParams.get('nonce'), email: 'person@example.test',
        ...(azp ? { azp } : {}) })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).setIssuer(wrongIssuer ? 'https://wrong.example' : issuer)
        .setAudience(wrongAudience ? 'another-client' : audience ?? clientId)
        .setSubject(changeSubject ? 'other-subject' : issuedSubject)
        .setIssuedAt(futureIssuedAt ? issuedAt + 3600 : issuedAt)
        .setExpirationTime(expired ? issuedAt - 60 : issuedAt + 7200)
        .sign(signer);
      return Response.json({ ...(grant.includes('chatgpt.tokens.use.direct') ? tokenFixture(grant) : { scope: grant }),
        ...(wrongTokenClient ? { client_id: 'another-issued-client' } : {}), id_token: token });
    }
    throw new Error('Unexpected provider request');
  };
  const openAuthorization = async value => {
    authorization = new URL(value);
    const url = new URL(authorization.searchParams.get('redirect_uri'));
    if (currentCallbackError) url.searchParams.set('error', currentCallbackError);
    else url.searchParams.set('code', 'one-use-code');
    url.searchParams.set('state', authorization.searchParams.get('state'));
    if (currentReturnedClient !== null) url.searchParams.set('client_id', currentReturnedClient);
    for (const [name, value] of callbackParams) url.searchParams.append(name, value);
    callbackUrl = url.href;
    if (beforeCallback) await beforeCallback(url, () => exchanges);
    callbackResult = fetch(url).then(response => response.text());
    return true;
  };
  return { storageRoot, fetchImpl, openAuthorization,
    setSubject(value) { issuedSubject = value; },
    setTokenError(value) { currentTokenError = value; },
    setReturnedClient(value) { currentReturnedClient = value; },
    setCallbackError(value) { currentCallbackError = value; },
    authorization: () => authorization, callbackUrl: () => callbackUrl,
    tokenExchanges: () => exchanges, callbackPage: () => callbackResult };
}

test('fresh loopback dynamic registration verifies signed identity and keeps tokens out of browser views', async t => {
  const f = await fixture(t);
  assert.deepEqual(await listAuthRegistrations({ storageRoot: f.storageRoot }), []);
  assert.equal((await getAuthStatus({ storageRoot: f.storageRoot })).session, 'signed-out');
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  assert.equal(attempt.launchMode, 'system-browser');
  assert.equal(Object.hasOwn(attempt, 'authorizationUrl'), false);
  const account = await attempt.completion;
  assert.equal(account.identity, 'verified');
  assert.equal(account.planPermission, 'granted');
  assert.equal(account.planEnabled, true);
  assert.equal(account.needsPlanWelcome, true);
  assert.equal(f.authorization().searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(f.authorization().searchParams.get('agent_name_hint'), 'Relmio');
  assert.match(f.authorization().searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/u);
  assert.equal(f.authorization().searchParams.get('scope'), 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct');
  assert.equal(f.authorization().searchParams.has('id_token_hint'), false);
  const privateRecord = await readRegistration({ storageRoot: f.storageRoot, registrationId: account.registrationId });
  assert.equal(privateRecord.clientId, clientId);
  assert.equal(privateRecord.session.refreshToken, 'opaque-secret-refresh');
  assert.equal(privateRecord.planAcknowledged, false);
  assert.equal(privateRecord.backgroundConsent, false);
  assert.equal(JSON.stringify(await listAuthRegistrations({ storageRoot: f.storageRoot })).includes('opaque-secret'), false);
  assert.equal((await f.callbackPage()).includes('opaque-secret'), false);
  assert.equal((await f.callbackPage()).includes('one-use-code'), false);
});

test('same-browser handoff is single-use and leaves system launch to the caller', async t => {
  const f = await fixture(t);
  let systemLaunches = 0;
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local',
    launchMode: 'same-browser' }, { ...f, openAuthorization: async () => { systemLaunches++; return true; } });
  t.after(() => attempt.cancel());
  assert.equal(attempt.launchMode, 'same-browser');
  assert.equal(systemLaunches, 0);
  assert.equal(Object.hasOwn(attempt, 'authorizationUrl'), false);
  const authorization = attempt.consumeBrowserAuthorization();
  assert.match(authorization, /^https:\/\/auth\.openai\.com\/api\/accounts\/authorize\?/u);
  assert.equal(attempt.consumeBrowserAuthorization(), null);
  await f.openAuthorization(authorization); // Synthetic provider callback, not a live grant.
  assert.equal((await attempt.completion).identity, 'verified');
});

test('cancelled same-browser handoff cannot launch or exchange a code', async t => {
  const f = await fixture(t);
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, launchMode: 'same-browser' }, f);
  await attempt.cancel();
  assert.equal(attempt.consumeBrowserAuthorization(), null);
  await assert.rejects(attempt.completion, /cancelled/u);
  assert.equal(f.tokenExchanges(), 0);
});

test('documented callback scope is ignored for plan permission and exact issuer is accepted', async t => {
  for (const variant of [
    { callbackScope: 'openid', grant: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', permission: 'granted' },
    { callbackScope: 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke',
      grant: 'openid profile email', permission: 'not-granted' },
  ]) {
    const f = await fixture(t, { grant: variant.grant, callbackParams: [['scope', variant.callbackScope], ['iss', issuer]] });
    const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
    const account = await attempt.completion;
    assert.equal(account.identity, 'verified');
    assert.equal(account.planPermission, variant.permission);
    assert.equal(f.tokenExchanges(), 1);
    assert.deepEqual((await readRegistration({ storageRoot: f.storageRoot, registrationId: account.registrationId })).session.scopes,
      variant.grant.split(' '));
    assert.equal((await f.callbackPage()).includes('opaque-secret'), false);
  }
});

test('ID token audience accepts OpenAI\'s one-element array and requires azp for several audiences', async t => {
  for (const variant of [
    { audience: [clientId], verified: true },
    { audience: [clientId, 'another-client'], azp: clientId, verified: true },
    { audience: [clientId, 'another-client'], verified: false },
    { audience: [clientId, 'another-client'], azp: 'another-client', verified: false },
    { audience: ['another-client'], verified: false },
  ]) {
    const f = await fixture(t, { audience: variant.audience, azp: variant.azp });
    const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
    if (variant.verified) {
      assert.equal((await attempt.completion).identity, 'verified');
    } else {
      await assert.rejects(attempt.completion, /could not be verified/u);
      assert.equal((await listAuthRegistrations({ storageRoot: f.storageRoot }))
        .some(account => account.identity === 'verified'), false);
    }
  }
});

test('callback issuer mismatch, unknown parameters and duplicate optional parameters fail before token exchange', async t => {
  for (const callbackParams of [
    [['iss', 'https://other.example']],
    [['iss', `${issuer}/`]],
    [['scope', 'openid'], ['scope', 'chatgpt.tokens.use.direct']],
    [['iss', issuer], ['iss', issuer]],
    [['unknown', 'opaque-secret-callback']],
  ]) {
    const f = await fixture(t, { callbackParams });
    const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
    await assert.rejects(attempt.completion);
    assert.equal(f.tokenExchanges(), 0);
    assert.deepEqual(await listAuthRegistrations({ storageRoot: f.storageRoot }), []);
    assert.equal((await f.callbackPage()).includes('opaque-secret'), false);
  }
});

test('valid-state access denial declines sign-in without exchanging a code or reserving a client', async t => {
  const f = await fixture(t, { callbackError: 'access_denied', returnedClient: null,
    callbackParams: [['scope', 'chatgpt.tokens.use.direct'], ['iss', issuer]] });
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  await assert.rejects(attempt.completion, error => {
    assert.equal(error.safeOAuth, true);
    assert.equal(error.code, 'access_denied');
    assert.equal(error.recovery, 'none');
    return true;
  });
  assert.equal(f.tokenExchanges(), 0);
  assert.deepEqual(await listAuthRegistrations({ storageRoot: f.storageRoot }), []);
  const completionPage = await f.callbackPage();
  assert.equal(completionPage.includes('opaque-secret'), false);
  assert.equal(completionPage.includes(f.authorization().searchParams.get('state')), false);
  const replay = new URL(f.callbackUrl());
  replay.searchParams.delete('error');
  replay.searchParams.set('code', 'one-use-code');
  replay.searchParams.set('client_id', clientId);
  await fetch(replay).then(response => assert.equal(response.status, 400), () => {});
  assert.equal(f.tokenExchanges(), 0);
  await attempt.cancel();
});

test('plan consent denial preserves the verified account and reports enable-plan recovery', async t => {
  const f = await fixture(t, { grant: 'openid profile email' });
  const firstAttempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  const account = await firstAttempt.completion;
  await f.callbackPage();
  const registration = { storageRoot: f.storageRoot, registrationId: account.registrationId };
  const before = await readRegistration(registration);
  f.setCallbackError('access_denied');
  const attempt = await startOAuthLogin({ ...registration, runtimeId: 'local', purpose: 'enable-plan' }, f);
  await assert.rejects(attempt.completion, error => {
    assert.equal(error.safeOAuth, true);
    assert.equal(error.code, 'access_denied');
    assert.equal(error.recovery, 'enable-plan');
    return true;
  });
  assert.equal(f.tokenExchanges(), 1);
  assert.deepEqual(await readRegistration(registration), before);
  assert.equal((await getAuthStatus(registration)).planPermission, 'not-granted');
  assert.equal((await f.callbackPage()).includes('opaque-secret'), false);
});

test('access denial with invalid issuer or unsupported error parameters stays a generic failure and makes no token request', async t => {
  for (const variant of [
    { callbackParams: [['iss', 'https://other.example']] },
    { callbackParams: [['error_description', 'opaque-secret-callback']] },
    { callbackError: 'unknown_error' },
  ]) {
    const f = await fixture(t, { callbackError: 'access_denied', ...variant });
    const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
    await assert.rejects(attempt.completion, error => {
      assert.equal(error.code, undefined);
      assert.equal(error.safeOAuth, undefined);
      return true;
    });
    assert.equal(f.tokenExchanges(), 0);
    assert.deepEqual(await listAuthRegistrations({ storageRoot: f.storageRoot }), []);
    assert.equal((await f.callbackPage()).includes('opaque-secret'), false);
  }
});

test('wrong-state loopback callbacks never consume the attempt before a correct one completes', async t => {
  const f = await fixture(t, { beforeCallback: async (callback, exchanges) => {
    for (const variant of ['wrong', 'wrong-denial', 'missing', 'duplicate']) {
      const invalid = new URL(callback);
      if (variant === 'missing') invalid.searchParams.delete('state');
      else if (variant === 'duplicate') invalid.searchParams.append('state', invalid.searchParams.get('state'));
      else invalid.searchParams.set('state', 'x'.repeat(43));
      if (variant === 'wrong-denial') {
        invalid.searchParams.delete('code');
        invalid.searchParams.set('error', 'access_denied');
      }
      const response = await fetch(invalid);
      assert.equal(response.status, 400);
      assert.equal((await response.text()).includes('one-use-code'), false);
      assert.equal(exchanges(), 0);
    }
  } });
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  const account = await attempt.completion;
  assert.equal(account.identity, 'verified');
  assert.equal(f.tokenExchanges(), 1);
  await f.callbackPage();
});

test('selected account status is coherent without reading unrelated registrations', async t => {
  const f = await fixture(t);
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  const account = await attempt.completion;
  await f.callbackPage();
  await fs.writeFile(join(f.storageRoot, 'registrations', 'another-registration-id.json'), '{"session":"malformed"}', { mode: 0o600 });
  const status = await getAuthStatus({ storageRoot: f.storageRoot, registrationId: account.registrationId });
  assert.equal(status.exists, true);
  assert.equal(status.generation, account.generation);
  assert.equal(status.session, account.session);
  assert.equal(status.identity, account.identity);
  assert.equal(JSON.stringify(status).includes('opaque-secret'), false);
});

test('state and signed OIDC signature, issuer, audience, nonce and time reject unverified identity', async t => {
  for (const variant of [{ changeNonce: true }, { returnedClient: null },
    { returnedClient: 'dynamic_agent_client' }, { wrongAudience: true }, { wrongIssuer: true },
    { badSignature: true }, { futureIssuedAt: true }, { wrongTokenClient: true }, { expired: true }]) {
    const f = await fixture(t, variant);
    const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
    await assert.rejects(attempt.completion);
    const views = await listAuthRegistrations({ storageRoot: f.storageRoot });
    assert.ok(views.every(view => view.identity === 'unverified' && view.session === 'signed-out'));
    if (variant.returnedClient === null || variant.returnedClient === 'dynamic_agent_client') assert.equal(views.length, 0);
    else assert.equal(views.length, 1);
    await f.callbackPage();
  }
});

test('identity-only grant persists but remains disabled for plan use; reconsent binds the subject', async t => {
  const f = await fixture(t, { grant: 'openid profile email' });
  const first = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  const account = await first.completion;
  assert.equal(account.planPermission, 'not-granted');
  assert.equal(account.session, 'connected');
  assert.equal((await getAuthStatus({ storageRoot: f.storageRoot, registrationId: account.registrationId })).exists, true);
  assert.equal((await readRegistration({ storageRoot: f.storageRoot, registrationId: account.registrationId })).session.accessToken, undefined);
  f.setSubject('another-workspace');
  const second = await startOAuthLogin({ storageRoot: f.storageRoot, registrationId: account.registrationId,
    runtimeId: 'local', purpose: 'enable-plan' }, f);
  assert.equal(f.authorization().searchParams.get('client_id'), clientId);
  assert.equal(f.authorization().searchParams.get('prompt'), 'consent');
  assert.equal(f.authorization().searchParams.has('agent_name_hint'), false);
  await assert.rejects(second.completion);
  assert.equal((await readRegistration({ storageRoot: f.storageRoot, registrationId: account.registrationId })).identity.subject, 'verified-subject');
});

test('reauthorization rejects a different callback client without replacing the verified session', async t => {
  const f = await fixture(t);
  const first = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  const original = await first.completion;
  await f.callbackPage();
  f.setReturnedClient('another-issued-client');
  const retry = await startOAuthLogin({ storageRoot: f.storageRoot,
    registrationId: original.registrationId, runtimeId: 'local' }, f);
  await assert.rejects(retry.completion);
  const saved = await readRegistration({ storageRoot: f.storageRoot, registrationId: original.registrationId });
  assert.equal(saved.generation, original.generation);
  assert.equal(saved.clientId, clientId);
  assert.equal(saved.session.accessToken, 'opaque-secret-access');
});

test('replayed callback state cannot trigger a second token exchange', async t => {
  let entered, release;
  const reached = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const f = await fixture(t, { tokenDelay: async () => { entered(); await gate; } });
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  await reached;
  const replay = await fetch(f.callbackUrl());
  assert.equal(replay.status, 400);
  release();
  const account = await attempt.completion;
  assert.equal(f.tokenExchanges(), 1);
  assert.equal((await readRegistration({ storageRoot: f.storageRoot, registrationId: account.registrationId })).generation,
    account.generation);
  await f.callbackPage();
});

test('cancellation invalidates an in-flight code exchange before credential commit', async t => {
  let entered, release;
  const reached = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const f = await fixture(t, { tokenDelay: async () => { entered(); await gate; } });
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  await reached;
  const stopping = attempt.cancel();
  release();
  await stopping;
  await assert.rejects(attempt.completion);
  const pending = await listAuthRegistrations({ storageRoot: f.storageRoot });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].identity, 'unverified');
  await f.callbackPage();
});

test('a lost connection or timeout does not lose a sign-in that ChatGPT already approved', async t => {
  const neverMade = () => new TypeError('fetch failed', { cause: Object.assign(new Error('connect ETIMEDOUT'), { syscall: 'connect', code: 'ETIMEDOUT' }) });
  const timedOut = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  const reset = () => new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { syscall: 'read', code: 'ECONNRESET' }) });
  for (const [name, failure, repeated] of [['never made', neverMade, true], ['timeout', timedOut, true], ['reset', reset, false]]) {
    await t.test(name, async t => {
      const f = await fixture(t);
      const forms = [];
      const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, { ...f,
        fetchImpl: async (url, options) => {
          if (url !== discovery.token_endpoint) return f.fetchImpl(url, options);
          forms.push(String(options.body));
          if (forms.length === 1) throw failure();
          return f.fetchImpl(url, options);
        } });
      if (repeated) assert.equal((await attempt.completion).identity, 'verified');
      else await assert.rejects(attempt.completion, /could not be verified/u);
      assert.equal(forms.length, repeated ? 2 : 1);
      assert.equal(new Set(forms).size, 1, 'the same code and verifier');
      await f.callbackPage();
    });
  }
});

test('ChatGPT can still send the person back after the time is up, and that return is not used', async t => {
  let url, exchanges;
  const f = await fixture(t, { beforeCallback: async (value, count) => { url = value; exchanges = count; throw new Error('not yet'); } });
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, { ...f, timeoutMs: 1000,
    openAuthorization: async value => { await f.openAuthorization(value).catch(() => {}); return true; } });
  await assert.rejects(attempt.completion, /expired/u);
  const late = await fetch(url);
  assert.equal(late.status, 400);
  assert.match(await late.text(), /Relmio/u);
  assert.equal(exchanges(), 0);
  assert.deepEqual(await listAuthRegistrations({ storageRoot: f.storageRoot }), []);
});

test('cancellation during atomic commit clears any committed tokens before it completes', async t => {
  let entered, release, held = false;
  const reached = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const f = await fixture(t);
  const fileSystem = {
    ...fs,
    async rename(source, destination) {
      if (!held && destination.includes(`${sep}registrations${sep}`) && destination.endsWith('.json') &&
          (await fs.readFile(source, 'utf8')).includes('opaque-secret-access')) {
        held = true;
        entered();
        await gate;
      }
      return fs.rename(source, destination);
    },
  };
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, { ...f, fileSystem });
  await reached;
  const stopping = attempt.cancel();
  release();
  await stopping;
  await assert.rejects(attempt.completion);
  const views = await listAuthRegistrations({ storageRoot: f.storageRoot });
  assert.equal(views.length, 1);
  assert.equal(views[0].session, 'signed-out');
  const stored = await readRegistration({ storageRoot: f.storageRoot, registrationId: views[0].registrationId });
  assert.equal(stored.session.accessToken, undefined);
  assert.equal(stored.session.refreshToken, undefined);
  await f.callbackPage();
});

test('token-exchange failures expose safe code and recovery without leaking the provider body', async t => {
  const f = await fixture(t, { tokenError: 'invalid_client' });
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  let pendingId;
  await assert.rejects(attempt.completion, error => {
    pendingId = error.registrationId;
    assert.equal(error.status, 400);
    assert.equal(error.code, 'invalid_client');
    assert.equal(error.recovery, 'fix-configuration');
    assert.equal(error.requestId, 'request_fixture');
    assert.equal(JSON.stringify(error).includes('opaque-secret-provider-body'), false);
    return true;
  });
  const pending = await listAuthRegistrations({ storageRoot: f.storageRoot });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].registrationId, pendingId);
  assert.equal(pending[0].identity, 'unverified');
  assert.equal((await f.callbackPage()).includes('opaque-secret-provider-body'), false);
});

test('invalid_grant after issued client registration retries with the saved client and fresh PKCE', async t => {
  const f = await fixture(t, { tokenError: 'invalid_grant' });
  const first = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  let registrationId;
  await assert.rejects(first.completion, error => {
    assert.equal(error.code, 'invalid_grant');
    registrationId = error.registrationId;
    return typeof registrationId === 'string';
  });
  await f.callbackPage();
  const initialState = f.authorization().searchParams.get('state');
  const initialChallenge = f.authorization().searchParams.get('code_challenge');
  const pending = await listAuthRegistrations({ storageRoot: f.storageRoot });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].registrationId, registrationId);
  assert.equal(pending[0].identity, 'unverified');
  assert.equal((await readRegistration({ storageRoot: f.storageRoot, registrationId })), null);
  assert.equal(JSON.stringify(pending).includes(clientId), false);
  assert.equal((await getAuthStatus({ storageRoot: f.storageRoot, registrationId })).exists, false);
  await assert.rejects(selectRegistration({ storageRoot: f.storageRoot, registrationId }));
  f.setTokenError(null);
  const retry = await startOAuthLogin({ storageRoot: f.storageRoot, registrationId, runtimeId: 'local' }, f);
  assert.equal(f.authorization().searchParams.get('client_id'), clientId);
  assert.equal(f.authorization().searchParams.has('agent_name_hint'), false);
  assert.notEqual(f.authorization().searchParams.get('state'), initialState);
  assert.notEqual(f.authorization().searchParams.get('code_challenge'), initialChallenge);
  const account = await retry.completion;
  assert.equal(account.registrationId, registrationId);
  assert.equal(account.identity, 'verified');
  assert.equal((await listAuthRegistrations({ storageRoot: f.storageRoot })).length, 1);
});

// Signs in here and starts to move that connection to another host. `finish` completes the move.
async function movedConnection(t, f) {
  const destinationRoot = await fs.mkdtemp(join(tmpdir(), 'relmio-siwc-oauth-destination-'));
  t.after(() => fs.rm(destinationRoot, { recursive: true, force: true }));
  const attempt = await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f);
  const first = await attempt.completion;
  await f.callbackPage();
  const source = { storageRoot: f.storageRoot, registrationId: first.registrationId };
  const enabled = await setPlanEnabled(source, { enabled: true, expectedGeneration: first.generation });
  const target = await ensureSiwcHost({ storageRoot: destinationRoot, runtimeId: 'local' });
  const prepared = await prepareAuthHandoff(source, {
    expectedGeneration: enabled.generation, target, backgroundConsent: false,
  });
  const pending = await readPendingAuthHandoff(source);
  const destination = { storageRoot: destinationRoot, registrationId: first.registrationId };
  return { source, destination, target, pending, async finish() {
    const contents = await readAuthHandoff(source, {
      handoffId: prepared.handoffId, expectedGeneration: enabled.generation,
    });
    const accepted = await acceptAuthHandoff({ storageRoot: destinationRoot, runtimeId: 'local',
      expectedRegistrationId: first.registrationId, expectedTarget: target, contents });
    await finishAuthHandoff(source, { handoffId: prepared.handoffId, receipt: accepted.receipt });
    return accepted;
  } };
}

test('a connection that moved to a server signs in here again with its own app; an unfinished move does not', async t => {
  const f = await fixture(t);
  const { source, destination, finish } = await movedConnection(t, f);
  let opened = 0;
  const signIn = () => startOAuthLogin({ ...source, runtimeId: 'local' },
    { ...f, openAuthorization: value => { opened++; return f.openAuthorization(value); } });
  await assert.rejects(signIn(), /another runtime/u);
  assert.equal(opened, 0);
  await finish();
  const onServer = await readRegistration(destination);
  const account = await (await signIn()).completion;
  await f.callbackPage();
  assert.deepEqual([account.registrationId, account.ownership, account.planEnabled], [source.registrationId, 'owned', true]);
  const { searchParams, href } = f.authorization();
  assert.equal(searchParams.get('client_id'), clientId);
  assert.equal(searchParams.get('ext_agent_host_id'), account.ownerHostId);
  assert.notEqual(account.ownerHostId, onServer.owner.hostId);
  assert.equal(searchParams.get('login_hint'), 'person@example.test');
  assert.equal(searchParams.has('agent_name_hint'), false);
  assert.equal(isOpenAiAuthorizationUrl(href), true, 'the browser helper opens it');
  assert.deepEqual(await readRegistration(destination), onServer, 'the server keeps its own sign-in');
});

const installedConnection = Object.freeze({ registrationId: 'installed-registration', clientId, issuer, subject: 'verified-subject',
  email: 'owner@example.test', hostId: 'urn:uuid:912eb843-21f6-4e5d-962c-a11390686d62', generation: '68f572d8-2b56-4ef2-a6c2-7791078a1161' });
const installedAccount = Object.freeze({ registrationId: installedConnection.registrationId, session: 'connected' });

// Starts the sign-in of a connection installed elsewhere. This computer has no store for it.
async function installedSignIn(f, { save = async () => installedAccount, connection = installedConnection, ...options } = {}, deps = {}) {
  const saves = [];
  const storageRoot = join(f.storageRoot, 'absent');
  const attempt = await startOAuthLogin({ storageRoot, registrationId: connection.registrationId, ...options,
    installed: { connection, save: async result => { saves.push(result); return save(result); } } }, { ...f, ...deps });
  return { attempt, saves, assertNothingStored: () => assert.rejects(fs.access(storageRoot), { code: 'ENOENT' }) };
}

test('an installed connection signs in again with its own app and host, and only it receives the tokens', async t => {
  const f = await fixture(t);
  const { attempt, saves, assertNothingStored } = await installedSignIn(f);
  assert.equal(await attempt.completion, installedAccount);
  const { searchParams, href } = f.authorization();
  assert.deepEqual(['client_id', 'ext_agent_host_id', 'login_hint', 'agent_name_hint', 'prompt'].map(name => searchParams.get(name)),
    [clientId, installedConnection.hostId, installedConnection.email, null, null]);
  assert.equal(isOpenAiAuthorizationUrl(href), true, 'the browser helper opens it');
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0].identity, { issuer, subject: 'verified-subject', email: 'person@example.test' });
  assert.equal(saves[0].tokens.refresh_token, 'opaque-secret-refresh');
  await assertNothingStored();
  assert.equal(JSON.stringify(attempt).includes('opaque-secret'), false);
  assert.equal((await f.callbackPage()).includes('opaque-secret'), false);

  const { email, ...withoutEmail } = installedConnection;
  assert.ok(email);
  await (await installedSignIn(f, { connection: withoutEmail, purpose: 'enable-plan' })).attempt.completion;
  assert.equal(f.authorization().searchParams.has('login_hint'), false);
  assert.equal(f.authorization().searchParams.get('prompt'), 'consent');
  assert.equal(isOpenAiAuthorizationUrl(f.authorization().href), true);
  await f.callbackPage();
});

test('a failed save on the installed connection keeps its own reason, and nothing is stored here', async t => {
  const f = await fixture(t);
  const failure = Object.assign(new Error('The installed connection changed. Check it again.'),
    { recovery: 'review-again', remoteOutcomeUnknown: true });
  const { attempt, assertNothingStored } = await installedSignIn(f, { save: async () => { throw failure; } });
  await assert.rejects(attempt.completion, error => error === failure && error.recovery === 'review-again' &&
    error.message === 'The installed connection changed. Check it again.');
  await assertNothingStored();
  await f.callbackPage();
});

test('another ChatGPT account is named as the reason and never replaces a sign-in, here or installed', async t => {
  const f = await fixture(t);
  const account = await (await startOAuthLogin({ storageRoot: f.storageRoot, runtimeId: 'local' }, f)).completion;
  await f.callbackPage();
  const registration = { storageRoot: f.storageRoot, registrationId: account.registrationId };
  const before = await readRegistration(registration);
  f.setSubject('another-workspace');
  const mismatch = { code: 'siwc_account_mismatch', safeOAuth: true };
  await assert.rejects((await startOAuthLogin({ ...registration, runtimeId: 'local' }, f)).completion, mismatch);
  await f.callbackPage();
  assert.deepEqual(await readRegistration(registration), before);
  const { attempt, saves } = await installedSignIn(f);
  await assert.rejects(attempt.completion, mismatch);
  assert.deepEqual(saves, []);
  await f.callbackPage();
});

test('a cancelled sign-in never reaches the installed connection, but one it already saves is kept', async t => {
  const gate = () => {
    const parts = {};
    parts.reached = new Promise(resolve => { parts.enter = resolve; });
    parts.open = new Promise(resolve => { parts.release = resolve; });
    return parts;
  };
  const waiting = await fixture(t);
  const before = await installedSignIn(waiting, { launchMode: 'same-browser' });
  await before.attempt.cancel();
  await assert.rejects(before.attempt.completion, /cancelled/u);
  assert.deepEqual([waiting.tokenExchanges(), before.saves], [0, []]);

  const exchange = gate();
  const exchanging = await fixture(t, { tokenDelay: async () => { exchange.enter(); await exchange.open; } });
  const during = await installedSignIn(exchanging);
  await exchange.reached;
  const stopping = during.attempt.cancel();
  exchange.release();
  await stopping;
  await assert.rejects(during.attempt.completion, /cancelled/u);
  assert.deepEqual(during.saves, []);
  await exchanging.callbackPage();

  const save = gate();
  const saving = await fixture(t);
  const after = await installedSignIn(saving, { save: async () => { save.enter(); await save.open; return installedAccount; } });
  await save.reached;
  let stopped = false;
  const tooLate = after.attempt.cancel().then(() => { stopped = true; });
  await new Promise(setImmediate);
  assert.equal(stopped, false, 'a stop waits for the running save');
  save.release();
  await tooLate;
  assert.equal(await after.attempt.completion, installedAccount);
  await saving.callbackPage();
});

test('a cancel reaches a save that still waits for its turn, which can then stop without storing anything', async t => {
  const f = await fixture(t);
  const waiting = Promise.withResolvers();
  const { attempt, assertNothingStored } = await installedSignIn(f, { save: ({ signal }) => new Promise((resolve, reject) => {
    waiting.resolve(signal);
    signal.addEventListener('abort', () => reject(signal.reason));
  }) });
  const signal = await waiting.promise;
  assert.equal(signal?.aborted, false);
  await attempt.cancel();
  assert.equal(signal.aborted, true);
  await assert.rejects(attempt.completion, { message: 'ChatGPT sign-in was cancelled.', cancelled: true });
  await assertNothingStored();
  await f.callbackPage();
});

test('verified loopback reauthorization preserves an accepted receipt without exposing recovery proofs or tokens in account status', async t => {
  const f = await fixture(t);
  const { source, destination, target, pending, finish } = await movedConnection(t, f);
  const accepted = await finish();
  const renewed = await startOAuthLogin({ ...destination, runtimeId: 'local' }, f);
  const account = await renewed.completion;
  await f.callbackPage();
  assert.equal(f.authorization().searchParams.get('client_id'), clientId);
  assert.deepEqual(await readAuthHandoffReceipt(destination, { runtimeId: 'local',
    handoffId: pending.handoffId, expectedTarget: target,
    expectedBinding: pending.binding, identity: pending.identity }), accepted);
  const status = await getAuthStatus({ ...destination, runtimeId: 'local' });
  assert.equal(status.exists, true);
  assert.equal(status.generation, account.generation);
  assert.equal((await getAuthStatus({ ...source, runtimeId: 'local' })).ownership, 'transferred');
  const serialized = JSON.stringify(status);
  assert.equal(serialized.includes('opaque-secret'), false);
  assert.equal(serialized.includes(accepted.receipt.proof), false);
  assert.equal(serialized.includes('acceptedHandoff'), false);
});
