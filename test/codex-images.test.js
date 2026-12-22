import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import { chmod, link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  CODEX_IMAGES_CLIENT_ID, CODEX_IMAGES_VERIFICATION_URL, cancelCodexImagesLogin, codexImagesStatus,
  getCodexImagesLease, pollCodexImagesLogin, runCodexImagesCli, signOutCodexImages, startCodexImagesLogin,
} from '../src/services/codex-images.mjs';

const T0 = Date.parse('2026-10-06T12:00:00.000Z');
const AUTH = 'https://api.openai.com/auth';
const registrationId = 'registration_images';
const ACCOUNT = 'acct-1234567890abcdef';
const iso = ms => new Date(ms).toISOString();
const jwt = payload => `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.private-signature`;
const ACCESS = jwt({ exp: (T0 + 3_600_000) / 1000, [AUTH]: { chatgpt_account_id: 'acct-from-access-zyxwvu' }, jti: 'a1' });
const ID_TOKEN = jwt({ email: 'user@example.com', [AUTH]: { chatgpt_account_id: ACCOUNT, chatgpt_plan_type: 'plus' } });
const SECRETS = ['private-device-auth-id', 'private-auth-code', 'private-code-verifier', 'private-refresh-1',
  'private-refresh-2', 'private-signature', ACCESS, ID_TOKEN];

async function root(t) {
  const storageRoot = await mkdtemp(join(tmpdir(), 'relmio-codex-images-'));
  t.after(() => rm(storageRoot, { recursive: true, force: true }));
  return storageRoot;
}
// Fake auth.openai.com: one handler per path; every request is recorded with its decoded body.
function harness(handlers = {}) {
  const clock = { t: T0 };
  const calls = [];
  const fetchImpl = async (url, options) => {
    const form = options.headers['content-type'] === 'application/x-www-form-urlencoded';
    const body = form ? Object.fromEntries(options.body) : JSON.parse(options.body);
    const path = new URL(url).pathname;
    calls.push({ path, body, form });
    assert.ok(handlers[path], `unexpected request to ${url}`);
    return handlers[path](body);
  };
  return { clock, calls, handlers, deps: { fetchImpl, now: () => clock.t, sleep: async () => {} } };
}
const json = (body, status = 200) => () => Response.json(body, { status });
const deviceCode = (extra = {}) => json({ device_auth_id: 'private-device-auth-id', user_code: 'ABCD-1234', ...extra });
const grant = json({ authorization_code: 'private-auth-code', code_challenge: 'challenge', code_verifier: 'private-code-verifier' });
const tokens = (extra = {}) => json({ id_token: ID_TOKEN, access_token: ACCESS, refresh_token: 'private-refresh-1', ...extra });
const storeDir = storageRoot => join(storageRoot, 'codex-images');
async function seedSession(storageRoot, overrides = {}) {
  await mkdir(storeDir(storageRoot), { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const session = {
    schemaVersion: 2, registrationId, clientId: CODEX_IMAGES_CLIENT_ID, accountId: ACCOUNT, email: 'user@example.com', planType: 'plus',
    accessToken: ACCESS, refreshToken: 'private-refresh-1', accessExpiresAt: iso(T0 + 3_600_000),
    obtainedAt: iso(T0 - 60_000), refreshState: 'ok', updatedAt: iso(T0 - 60_000), ...overrides,
  };
  await writeFile(join(storeDir(storageRoot), 'session.json'), JSON.stringify(session), { mode: 0o600 });
  return session;
}
const readSession = async storageRoot => JSON.parse(await readFile(join(storeDir(storageRoot), 'session.json'), 'utf8'));
const rejectsWith = (promise, code) => assert.rejects(promise, error => error.code === code);

// The image sign-in store exists only in the Linux sidecar container, and its owner-only mode
// checks cannot pass on NTFS. Windows runs the tests that need no store.
const containerStoreSkip = process.platform === 'win32' &&
  'the Codex images store exists only in the Linux sidecar container; NTFS has no POSIX modes';

test('device sign-in saves one images session and returns no secrets', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const { clock, calls, deps } = harness({
    '/api/accounts/deviceauth/usercode': deviceCode({ user_code: undefined, usercode: 'ABCD-1234', interval: '7' }),
    '/api/accounts/deviceauth/token': grant,
    '/oauth/token': tokens(),
  });
  const started = await startCodexImagesLogin({ storageRoot, registrationId }, deps);
  const { attemptId } = started.pending;
  assert.deepEqual(started, { state: 'pending', pending: { attemptId,
    userCode: 'ABCD-1234', verificationUrl: CODEX_IMAGES_VERIFICATION_URL, expiresAt: iso(T0 + 15 * 60_000) } });
  assert.deepEqual(calls[0], { path: '/api/accounts/deviceauth/usercode', body: { client_id: CODEX_IMAGES_CLIENT_ID }, form: false });

  clock.t = T0 + 6_999;
  assert.equal((await pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps)).state, 'pending');
  assert.equal(calls.length, 1, 'an early poll must not reach OpenAI');

  clock.t = T0 + 7_000;
  const signedIn = await pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps);
  assert.deepEqual(signedIn, { state: 'signed-in', account: { email: 'user@example.com', planType: 'plus' } });
  assert.deepEqual(calls.slice(1), [
    { path: '/api/accounts/deviceauth/token', body: { device_auth_id: 'private-device-auth-id', user_code: 'ABCD-1234' }, form: false },
    { path: '/oauth/token', form: true, body: {
      grant_type: 'authorization_code', client_id: CODEX_IMAGES_CLIENT_ID, code: 'private-auth-code',
      redirect_uri: 'https://auth.openai.com/deviceauth/callback', code_verifier: 'private-code-verifier' } },
  ]);

  assert.deepEqual(await readdir(storageRoot), ['codex-images']);
  assert.deepEqual(await readdir(storeDir(storageRoot)), ['session.json']);
  assert.equal((await stat(storeDir(storageRoot))).mode & 0o777, 0o700);
  assert.equal((await stat(join(storeDir(storageRoot), 'session.json'))).mode & 0o777, 0o600);
  const session = await readSession(storageRoot);
  assert.equal(JSON.stringify(session).includes(ID_TOKEN), false);
  assert.equal(session.accountId, ACCOUNT);
  assert.equal(session.registrationId, registrationId);
  assert.equal(session.refreshToken, 'private-refresh-1');
  assert.equal(session.accessExpiresAt, iso(T0 + 3_600_000));
  assert.equal(session.refreshState, 'ok');

  assert.deepEqual(await codexImagesStatus({ storageRoot, registrationId }, deps), signedIn);
  assert.deepEqual(await getCodexImagesLease({ storageRoot, registrationId }, deps), { accessToken: ACCESS, accountId: ACCOUNT, fedramp: false });
  await rejectsWith(startCodexImagesLogin({ storageRoot, registrationId }, deps), 'images_signed_in');
  assert.equal(calls.length, 3);
});

test('polling honours the 5 s floor and keeps the pending sign-in until it succeeds', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const { clock, calls, handlers, deps } = harness({ '/api/accounts/deviceauth/usercode': deviceCode({ interval: '2' }) });
  const { attemptId } = (await startCodexImagesLogin({ storageRoot, registrationId }, deps)).pending;
  clock.t = T0 + 4_999;
  await pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps);
  assert.equal(calls.length, 1);

  for (const [offset, status] of [[5_000, 403], [10_000, 404]]) {
    clock.t = T0 + offset;
    handlers['/api/accounts/deviceauth/token'] = json({}, status);
    assert.equal((await pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps)).state, 'pending');
    assert.equal((await pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps)).state, 'pending');
  }
  assert.equal(calls.length, 3, 'a repeated poll inside the interval must not reach OpenAI');

  clock.t = T0 + 15_000;
  handlers['/api/accounts/deviceauth/token'] = json({ error: 'server_error' }, 500);
  await rejectsWith(pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps), 'images_login_failed');
  assert.equal((await codexImagesStatus({ storageRoot, registrationId }, deps)).state, 'pending');

  clock.t = T0 + 20_000;
  handlers['/api/accounts/deviceauth/token'] = grant;
  handlers['/oauth/token'] = json({ error: 'invalid_grant' }, 400);
  await rejectsWith(pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps), 'images_login_failed');
  assert.equal((await codexImagesStatus({ storageRoot, registrationId }, deps)).state, 'pending', 'exchange failure keeps the pending sign-in');

  clock.t = T0 + 25_000;
  handlers['/oauth/token'] = tokens({ id_token: jwt({}) });
  const result = await pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps);
  assert.deepEqual(result, { state: 'signed-in', account: {} });
  assert.equal((await readSession(storageRoot)).accountId, 'acct-from-access-zyxwvu');
});

test('declined and expired sign-ins end in off and clear the pending code', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const { clock, calls, handlers, deps } = harness({
    '/api/accounts/deviceauth/usercode': deviceCode(),
    '/api/accounts/deviceauth/token': json({ error: 'authorization_declined', error_description: 'Denied' }, 401),
  });
  let { attemptId } = (await startCodexImagesLogin({ storageRoot, registrationId }, deps)).pending;
  clock.t = T0 + 5_000;
  assert.deepEqual(await pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps), { state: 'off', outcome: 'declined' });
  assert.deepEqual(await codexImagesStatus({ storageRoot, registrationId }, deps), { state: 'off' });

  clock.t = T0;
  attemptId = (await startCodexImagesLogin({ storageRoot, registrationId }, deps)).pending.attemptId;
  handlers['/api/accounts/deviceauth/token'] = json({ error: 'unauthorized' }, 401);
  clock.t = T0 + 5_000;
  await rejectsWith(pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps), 'images_login_failed');
  const polls = calls.length;
  clock.t = T0 + 15 * 60_000;
  assert.deepEqual(await pollCodexImagesLogin({ storageRoot, registrationId, attemptId }, deps), { state: 'off', outcome: 'expired' });
  assert.equal(calls.length, polls, 'an expired sign-in is not polled');

  clock.t = T0;
  await startCodexImagesLogin({ storageRoot, registrationId }, deps);
  clock.t = T0 + 15 * 60_000;
  assert.deepEqual(await codexImagesStatus({ storageRoot, registrationId }, deps), { state: 'off' });
  assert.deepEqual(await readdir(storeDir(storageRoot)), ['pending.json']);
});

test('only the exact approved image attempt can poll or cancel, even when a new code looks identical', { skip: containerStoreSkip }, async t => {
  const owner = { storageRoot: await root(t), registrationId };
  const { calls, clock, deps } = harness({ '/api/accounts/deviceauth/usercode': deviceCode() });
  const first = await startCodexImagesLogin(owner, deps);
  await assert.rejects(startCodexImagesLogin(owner, deps));
  assert.deepEqual(await codexImagesStatus(owner, deps), first);
  await cancelCodexImagesLogin({ ...owner, attemptId: first.pending.attemptId, confirmed: true }, deps);
  const second = await startCodexImagesLogin(owner, deps);
  const current = { ...owner, attemptId: second.pending.attemptId, confirmed: true };
  await assert.rejects(cancelCodexImagesLogin({ ...current, confirmed: false }, deps));
  assert.notEqual(first.pending.attemptId, current.attemptId);
  clock.t += 5000;
  for (const stale of [{ ...current, attemptId: first.pending.attemptId }, { ...current, registrationId: 'other_connection' }]) {
    await assert.rejects(cancelCodexImagesLogin(stale, deps));
    await assert.rejects(pollCodexImagesLogin(stale, deps));
  }
  assert.equal(calls.length, 2);
  assert.deepEqual(await codexImagesStatus({ ...owner, registrationId: 'other_connection' }, deps), { state: 'off' });
  assert.deepEqual(await codexImagesStatus(owner, deps), second);
  assert.deepEqual(await cancelCodexImagesLogin(current, deps), { state: 'off' });
  await assert.rejects(cancelCodexImagesLogin(current, deps));
  assert.deepEqual(await codexImagesStatus(owner, deps), { state: 'off' });
});

test('a 404 on the device code request means device code sign-in is off; other start failures stay generic', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const { handlers, deps } = harness({ '/api/accounts/deviceauth/usercode': json({ error: 'not_found' }, 404) });
  await rejectsWith(startCodexImagesLogin({ storageRoot, registrationId }, deps), 'images_device_login_disabled');
  for (const failure of [json({}, 500), json({}, 403), () => { throw new Error('offline'); }, json({ device_auth_id: 'private-device-auth-id' })]) {
    handlers['/api/accounts/deviceauth/usercode'] = failure;
    await rejectsWith(startCodexImagesLogin({ storageRoot, registrationId }, deps), 'images_login_failed');
  }
  assert.deepEqual(await codexImagesStatus({ storageRoot, registrationId }, deps), { state: 'off' });
});

test('another registration never sees or spends an image session, even after rotation', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const current = { storageRoot, registrationId };
  const other = { storageRoot, registrationId: 'registration_other' };
  const { clock, calls, deps } = harness({ '/oauth/token': tokens({ access_token: 'rotated', expires_in: 3600 }) });
  await seedSession(storageRoot);
  assert.equal((await codexImagesStatus(current, deps)).state, 'signed-in');
  assert.equal((await codexImagesStatus(other, deps)).state, 'reauthorize');
  assert.equal((await codexImagesStatus(other, deps)).account, undefined);
  await rejectsWith(getCodexImagesLease(other, deps), 'images_reauthorize');
  clock.t += 3_600_000;
  await rejectsWith(getCodexImagesLease(other, deps), 'images_reauthorize');
  assert.equal(calls.length, 0);
  assert.equal((await getCodexImagesLease(current, deps)).accessToken, 'rotated');
  await rejectsWith(getCodexImagesLease(other, deps), 'images_reauthorize');
  assert.equal(calls.length, 1);
});

test('a sole active registration keeps an older image session and binds it on first use, not status', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const scope = { storageRoot, registrationId };
  const { deps } = harness();
  await seedSession(storageRoot, { schemaVersion: 1, registrationId: undefined });
  await seedRegistration(storageRoot, registrationId);
  assert.equal((await codexImagesStatus(scope, deps)).state, 'signed-in');
  assert.equal((await readSession(storageRoot)).registrationId, undefined);
  await getCodexImagesLease(scope, deps);
  assert.equal((await readSession(storageRoot)).registrationId, registrationId);
});

async function seedRegistration(storageRoot, id, overrides = {}) {
  const directory = join(storageRoot, 'registrations');
  await mkdir(directory, { mode: 0o700, recursive: true });
  await writeFile(join(directory, `${id}.json`), JSON.stringify({
    schemaVersion: 1, registrationId: id, handoff: { state: 'owned' }, planEnabled: true,
    identity: { issuer: 'https://auth.openai.com', subject: 'test-subject', email: 'user@example.com' },
    session: { accessToken: 'test-text' }, ...overrides,
  }), { mode: 0o600 });
}

test('unbound images require sign-in after a switch even with matching email, or if ownership is unclear', { skip: containerStoreSkip }, async t => {
  for (const scenario of ['switch', 'missing', 'inactive', 'invalid identity', 'different email']) {
    const storageRoot = await root(t);
    const scope = { storageRoot, registrationId };
    const { calls, deps } = harness();
    await seedSession(storageRoot, { schemaVersion: 1, registrationId: undefined, accessExpiresAt: iso(T0) });
    if (scenario === 'switch') await seedRegistration(storageRoot, 'signed_out', { session: {}, planEnabled: false });
    if (scenario !== 'missing') await seedRegistration(storageRoot, registrationId,
      scenario === 'inactive' ? { session: {} } : scenario === 'invalid identity' ? { identity: null }
        : scenario === 'different email' ? { identity: { issuer: 'https://auth.openai.com', subject: 'test-subject', email: 'other@example.com' } } : {});
    const view = await codexImagesStatus(scope, deps);
    assert.equal(view.state, 'reauthorize', scenario);
    assert.equal(view.account, undefined);
    await rejectsWith(getCodexImagesLease(scope, deps), 'images_reauthorize');
    assert.equal(calls.length, 0);
  }
});

test('refresh persists in-flight first, then stores the rotated pair', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  await seedSession(storageRoot, { accessExpiresAt: iso(T0 + 5 * 60_000 + 1_000) });
  const rotated = jwt({ exp: (T0 + 7_200_000) / 1000, [AUTH]: { chatgpt_data_residency: 'eu', chatgpt_account_is_fedramp: true } });
  const { clock, calls, handlers, deps } = harness({
    '/oauth/token': async () => {
      assert.equal((await readSession(storageRoot)).refreshState, 'in-flight');
      assert.equal(JSON.parse(await readFile(join(storeDir(storageRoot), 'lock'), 'utf8')).pid, process.pid);
      return Response.json({ access_token: rotated, refresh_token: 'private-refresh-2' });
    },
  });
  assert.equal((await getCodexImagesLease({ storageRoot, registrationId }, deps)).accessToken, ACCESS);
  assert.equal(calls.length, 0, 'no refresh while more than 5 minutes remain');

  clock.t = T0 + 1_000;
  assert.deepEqual(await getCodexImagesLease({ storageRoot, registrationId }, deps),
    { accessToken: rotated, accountId: ACCOUNT, residency: 'eu', fedramp: true });
  assert.deepEqual(calls, [{ path: '/oauth/token', form: false,
    body: { client_id: CODEX_IMAGES_CLIENT_ID, grant_type: 'refresh_token', refresh_token: 'private-refresh-1' } }]);
  let session = await readSession(storageRoot);
  assert.equal(session.refreshToken, 'private-refresh-2');
  assert.equal(session.refreshState, 'ok');
  assert.equal(session.email, 'user@example.com');
  assert.equal(session.planType, 'plus');
  await getCodexImagesLease({ storageRoot, registrationId }, deps);
  assert.equal(calls.length, 1);

  clock.t = T0 + 7_200_000;
  handlers['/oauth/token'] = json({ access_token: jwt({ exp: (T0 + 9_000_000) / 1000 }) });
  await getCodexImagesLease({ storageRoot, registrationId }, deps);
  assert.equal(calls[1].body.refresh_token, 'private-refresh-2');
  session = await readSession(storageRoot);
  assert.equal(session.refreshToken, 'private-refresh-2', 'a response without a refresh token keeps the current one');
  assert.equal(await readdir(storeDir(storageRoot)).then(names => names.includes('lock')), false);
});

test('lease sends residency only from a valid claim', { skip: containerStoreSkip }, async t => {
  const cases = [
    [{ chatgpt_data_residency: 'EU!', chatgpt_compute_residency: 'us' }, 'us'],
    [{ chatgpt_data_residency: 'a-very-long-region-name' }, undefined],
    [{ chatgpt_account_is_fedramp: 'true' }, undefined],
  ];
  for (const [claims, residency] of cases) {
    const storageRoot = await root(t);
    const accessToken = jwt({ exp: (T0 + 3_600_000) / 1000, [AUTH]: claims });
    await seedSession(storageRoot, { accessToken });
    const lease = await getCodexImagesLease({ storageRoot, registrationId }, harness().deps);
    assert.equal(lease.residency, residency);
    assert.equal(lease.fedramp, false);
  }
});

test('refresh answers that need a new sign-in mark reauthorize and never retry the token', { skip: containerStoreSkip }, async t => {
  const cases = [
    [401, {}],
    [400, { error: { code: 'refresh_token_expired' } }],
    [401, { error: { code: 'refresh_token_reused' } }],
    [400, { error: { code: 'refresh_token_reused' } }],
    [400, { error: { code: 'refresh_token_invalidated' } }],
    [403, { code: 'refresh_token_reused' }],
    [400, { error: 'invalid_grant' }],
  ];
  for (const [status, body] of cases) {
    const storageRoot = await root(t);
    await seedSession(storageRoot, { accessExpiresAt: iso(T0 + 60_000) });
    const { calls, deps } = harness({ '/oauth/token': json(body, status) });
    await rejectsWith(getCodexImagesLease({ storageRoot, registrationId }, deps), 'images_reauthorize');
    const session = await readSession(storageRoot);
    assert.equal(session.refreshState, 'reauthorize', JSON.stringify(body));
    assert.equal(session.refreshToken, 'private-refresh-1');
    await rejectsWith(getCodexImagesLease({ storageRoot, registrationId }, deps), 'images_reauthorize');
    assert.equal(calls.length, 1);
    assert.equal((await codexImagesStatus({ storageRoot, registrationId }, deps)).state, 'reauthorize');
  }
});

test('a transport error or unreadable answer after sending never replays the refresh token', { skip: containerStoreSkip }, async t => {
  const cases = [
    () => { throw new Error('socket hang up private-refresh-1'); },
    () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); },
    () => new Response('{"access_token":', { status: 200 }),
    json({ access_token: 'not-a-jwt-without-expiry', refresh_token: 'private-refresh-2' }),
  ];
  for (const handler of cases) {
    const storageRoot = await root(t);
    await seedSession(storageRoot, { accessExpiresAt: iso(T0 + 60_000) });
    const { calls, deps } = harness({ '/oauth/token': handler });
    await assert.rejects(getCodexImagesLease({ storageRoot, registrationId }, deps), error =>
      error.code === 'images_reauthorize' && !SECRETS.some(secret => error.message.includes(secret)));
    assert.equal((await readSession(storageRoot)).refreshState, 'reauthorize');
    await rejectsWith(getCodexImagesLease({ storageRoot, registrationId }, deps), 'images_reauthorize');
    assert.equal(calls.length, 1);
  }
});

test('other refresh errors restore the session so a later lease can retry', { skip: containerStoreSkip }, async t => {
  for (const [status, body] of [[400, { error: 'invalid_request' }], [500, {}], [429, { error: { code: 'rate_limited' } }]]) {
    const storageRoot = await root(t);
    await seedSession(storageRoot, { accessExpiresAt: iso(T0 + 60_000) });
    const { calls, deps } = harness({ '/oauth/token': json(body, status) });
    await rejectsWith(getCodexImagesLease({ storageRoot, registrationId }, deps), 'images_unavailable');
    const session = await readSession(storageRoot);
    assert.equal(session.refreshState, 'ok');
    assert.equal(session.refreshToken, 'private-refresh-1');
    await rejectsWith(getCodexImagesLease({ storageRoot, registrationId }, deps), 'images_unavailable');
    assert.equal(calls.length, 2);
  }
});

test('a session left in-flight by a crash requires a new sign-in', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  await seedSession(storageRoot, { refreshState: 'in-flight' });
  const { calls, deps } = harness();
  await rejectsWith(getCodexImagesLease({ storageRoot, registrationId }, deps), 'images_reauthorize');
  assert.equal(calls.length, 0);
  assert.equal((await readSession(storageRoot)).refreshState, 'reauthorize');

  const other = await root(t);
  await seedSession(other, { refreshState: 'in-flight' });
  assert.equal((await codexImagesStatus({ storageRoot: other, registrationId }, deps)).state, 'reauthorize');
  await rejectsWith(getCodexImagesLease({ storageRoot: other, registrationId }, deps), 'images_reauthorize');
});

test('status observes an interrupted refresh and expired code without writing even a lock', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const { deps, clock } = harness({ '/api/accounts/deviceauth/usercode': deviceCode() });
  await startCodexImagesLogin({ storageRoot, registrationId }, deps);
  await seedSession(storageRoot, { refreshState: 'in-flight' });
  clock.t += 15 * 60_000;
  const writes = [];
  const fileSystem = { ...fs, async open(path, flags, ...args) {
    if (typeof flags === 'string' && flags !== 'r') writes.push('open');
    return fs.open(path, flags, ...args);
  }, async rm(...args) {
    writes.push('remove');
    return fs.rm(...args);
  } };
  assert.equal((await codexImagesStatus({ storageRoot, registrationId }, { ...deps, fileSystem })).state, 'reauthorize');
  assert.deepEqual(writes, []);
  assert.equal((await readSession(storageRoot)).refreshState, 'in-flight');
  assert.ok((await stat(join(storeDir(storageRoot), 'pending.json'))).isFile());
});
test('a suspended live refresh cannot lose its lock to sign-out after a clock jump', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  await seedSession(storageRoot, { accessExpiresAt: iso(T0) });
  const scope = { storageRoot, registrationId };
  const { clock, deps, calls, handlers } = harness({ '/oauth/revoke': json({}) });
  deps.getProcessIdentity = async () => ({ state: 'active', startIdentity: 'live' });
  let competing;
  handlers['/oauth/token'] = async () => {
    clock.t += 300_000;
    competing = await signOutCodexImages(scope, deps).catch(error => error.code);
    return Response.json({ access_token: 'renewed', expires_in: 3600, refresh_token: 'private-refresh-2' });
  };
  await getCodexImagesLease(scope, deps);
  assert.equal(competing, 'images_unavailable');
  assert.equal(calls.length, 1);
  assert.equal((await signOutCodexImages(scope, deps)).revocation, 'confirmed');
  assert.equal(calls[1].body.token, 'private-refresh-2');
});

test('a changed claim after writing a temp record prevents its publication', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const { deps } = harness({ '/api/accounts/deviceauth/usercode': deviceCode() });
  const fileSystem = { ...fs, async open(path, ...args) {
    const handle = await fs.open(path, ...args);
    if (path.endsWith('.tmp')) {
      const close = handle.close.bind(handle);
      handle.close = async () => {
        await close();
        await rm(join(storeDir(storageRoot), 'lock'));
      };
    }
    return handle;
  } };
  await rejectsWith(startCodexImagesLogin({ storageRoot, registrationId }, { ...deps, fileSystem }), 'images_unavailable');
  assert.equal((await codexImagesStatus({ storageRoot, registrationId }, deps)).state, 'off');
});

test('a refresh that lost its exact claim cannot republish after another sign-out', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const scope = { storageRoot, registrationId };
  await seedSession(storageRoot, { accessExpiresAt: iso(T0) });
  const { deps } = harness({ '/oauth/token': async () => {
    await rm(join(storeDir(storageRoot), 'lock'));
    await rm(join(storeDir(storageRoot), 'session.json'));
    return Response.json({ access_token: 'renewed', expires_in: 3600, refresh_token: 'private-refresh-2' });
  } });
  await rejectsWith(getCodexImagesLease(scope, deps), 'images_unavailable');
  assert.equal((await codexImagesStatus(scope, deps)).state, 'off');
});

test('image sign-out keeps the last credential on a transient read failure, including a retry', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const scope = { storageRoot, registrationId };
  await seedSession(storageRoot);
  const { deps, calls, handlers } = harness({ '/oauth/revoke': json({}, 503) });
  const path = join(storeDir(storageRoot), 'session.json');
  const fault = { ...deps, fileSystem: { ...fs, async open(file, ...args) {
    if (file === path) throw Object.assign(new Error('private-refresh-1 ' + path), { code: 'EIO' });
    return fs.open(file, ...args);
  } } };
  for (const expectedCalls of [0, 1]) {
    const before = await readFile(path);
    await assert.rejects(signOutCodexImages(scope, fault), error =>
      error.code === 'images_unavailable' && !error.message.includes(path) && !error.message.includes('private-refresh'));
    assert.ok(before.equals(await readFile(path)));
    assert.equal(calls.length, expectedCalls);
    if (expectedCalls === 0) assert.equal((await signOutCodexImages(scope, deps)).revocation, 'unconfirmed');
  }
  handlers['/oauth/revoke'] = json({});
  assert.equal((await signOutCodexImages(scope, deps)).revocation, 'confirmed');
});

test('wrong permissions or ownership refuse sign-out and keep the saved sign-in for a retry', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const scope = { storageRoot, registrationId };
  await seedSession(storageRoot);
  const { deps, calls } = harness({ '/oauth/revoke': json({}) });
  const path = join(storeDir(storageRoot), 'session.json');
  const foreignOwner = { ...deps, fileSystem: { ...fs, async lstat(file) {
    const found = await fs.lstat(file);
    if (file === path) found.uid += 1;
    return found;
  } } };
  const before = await readFile(path);
  const refused = async using => {
    await rejectsWith(signOutCodexImages(scope, using), 'images_unavailable');
    assert.ok(before.equals(await readFile(path)));
    assert.equal(calls.length, 0);
  };
  await chmod(path, 0o640);
  await refused(deps);
  await chmod(path, 0o600);
  await refused(foreignOwner);
  assert.equal((await signOutCodexImages(scope, deps)).revocation, 'confirmed');
});

test('a sign-in interrupted before its pending record was removed can be signed out at once', { skip: containerStoreSkip }, async t => {
  for (const spent of [false, true]) {
    const storageRoot = await root(t);
    const scope = { storageRoot, registrationId };
    const { clock, deps } = harness({
      '/api/accounts/deviceauth/usercode': deviceCode(),
      '/api/accounts/deviceauth/token': grant,
      '/oauth/token': body => body.grant_type === 'refresh_token' ? json({ error: 'invalid_grant' }, 400)() : tokens()(),
      '/oauth/revoke': json({}),
    });
    const { attemptId } = (await startCodexImagesLogin(scope, deps)).pending;
    const pendingPath = join(storeDir(storageRoot), 'pending.json');
    const interrupted = { ...deps, fileSystem: { ...fs, async rm(file, ...args) {
      if (file === pendingPath) throw Object.assign(new Error('interrupted'), { code: 'EIO' });
      return fs.rm(file, ...args);
    } } };
    clock.t = T0 + 5_000;
    await rejectsWith(pollCodexImagesLogin({ ...scope, attemptId }, interrupted), 'images_unavailable');
    assert.equal((await codexImagesStatus(scope, deps)).state, 'signed-in');
    if (spent) {
      // A refresh that ends the session must not bring the used code back.
      const session = await readSession(storageRoot);
      await seedSession(storageRoot, { ...session, accessExpiresAt: iso(T0) });
      await rejectsWith(getCodexImagesLease(scope, deps), 'images_reauthorize');
      assert.deepEqual(await codexImagesStatus(scope, deps), { state: 'reauthorize' });
    }
    // A failed refresh leaves the rotation outcome unknown.
    assert.deepEqual(await signOutCodexImages(scope, deps),
      { state: 'off', revocation: spent ? 'unconfirmed' : 'confirmed' });
    assert.deepEqual(await readdir(storeDir(storageRoot)), []);
  }
});

test('an old helper lock is never removed on the strength of its timestamp', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  await mkdir(storeDir(storageRoot), { mode: 0o700 });
  const lock = join(storeDir(storageRoot), 'lock');
  const held = JSON.stringify({ pid: 1, createdAt: iso(T0 - 119_000) });
  await writeFile(lock, held, { mode: 0o600 });
  const { deps } = harness();
  assert.deepEqual(await codexImagesStatus({ storageRoot, registrationId }, deps), { state: 'off' });
  await rejectsWith(signOutCodexImages({ storageRoot, registrationId }, deps), 'images_unavailable');
  assert.equal(await readFile(lock, 'utf8'), held, 'a live lock is left alone');


  await writeFile(lock, JSON.stringify({ pid: 1, createdAt: iso(T0 - 120_001) }), { mode: 0o600 });
  assert.deepEqual(await codexImagesStatus({ storageRoot, registrationId }, deps), { state: 'off' });
  await rejectsWith(signOutCodexImages({ storageRoot, registrationId }, deps), 'images_unavailable');
  assert.ok((await stat(lock)).isFile());
});

test('concurrent leases refresh the token once', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  await seedSession(storageRoot, { accessExpiresAt: iso(T0 + 60_000) });
  const rotated = jwt({ exp: (T0 + 7_200_000) / 1000 });
  let answer, reached;
  const gate = new Promise(done => { answer = done; });
  const refreshSent = new Promise(done => { reached = done; });
  const { calls, deps } = harness({ '/oauth/token': async () => {
    reached();
    await gate;
    return Response.json({ access_token: rotated, refresh_token: 'private-refresh-2' });
  } });
  const realWait = { ...deps, sleep: () => new Promise(done => setTimeout(done, 2)) };
  const first = getCodexImagesLease({ storageRoot, registrationId }, realWait);
  // A first lease that fails before its refresh fails the test here; polling for the refresh would never end.
  await Promise.race([refreshSent, first]);
  const second = getCodexImagesLease({ storageRoot, registrationId }, realWait);
  await new Promise(done => setTimeout(done, 20));
  answer();
  assert.deepEqual((await Promise.all([first, second])).map(lease => lease.accessToken), [rotated, rotated]);
  assert.equal(calls.length, 1);
});

test('storage refuses symlinks, hard links and loose permissions', { skip: containerStoreSkip }, async t => {
  const { deps } = harness({ '/oauth/revoke': json({}) });
  const cases = {
    'symlinked session': async (storageRoot, outside) => {
      await writeFile(outside, JSON.stringify(await seedSession(storageRoot)), { mode: 0o600 });
      await rm(join(storeDir(storageRoot), 'session.json'));
      await symlink(outside, join(storeDir(storageRoot), 'session.json'));
    },
    'hard-linked session': async (storageRoot, outside) => {
      await seedSession(storageRoot);
      await link(join(storeDir(storageRoot), 'session.json'), outside);
    },
    'group-readable session': async storageRoot => {
      await seedSession(storageRoot);
      await chmod(join(storeDir(storageRoot), 'session.json'), 0o640);
    },
    'open directory': async storageRoot => {
      await seedSession(storageRoot);
      await chmod(storeDir(storageRoot), 0o755);
    },
    'symlinked directory': async (storageRoot, outside) => {
      await mkdir(outside, { mode: 0o700 });
      await symlink(outside, storeDir(storageRoot));
    },
  };
  for (const [name, arrange] of Object.entries(cases)) {
    const storageRoot = await root(t);
    const outside = join(await root(t), 'outside');
    await arrange(storageRoot, outside);
    await rejectsWith(getCodexImagesLease({ storageRoot, registrationId }, deps), 'images_unavailable', name);
    await rejectsWith(codexImagesStatus({ storageRoot, registrationId }, deps), 'images_unavailable', name);
  }

  const storageRoot = await root(t);
  const outside = join(await root(t), 'outside');
  await cases['symlinked session'](storageRoot, outside);
  assert.deepEqual(await signOutCodexImages({ storageRoot, registrationId }, deps), { state: 'off', revocation: 'unconfirmed' });
  assert.equal((await readFile(outside, 'utf8')).includes('private-refresh-1'), true, 'sign-out never follows the link');
  assert.deepEqual(await readdir(storeDir(storageRoot)), []);
});

test('storage refuses a relative root', async () => {
  await rejectsWith(codexImagesStatus({ storageRoot: 'relative/root' }, harness().deps), 'images_unavailable');
});

test('sign-out leaves no usable session and keeps only the retry credential after a failed revoke', { skip: containerStoreSkip }, async t => {
  const cases = [
    [{}, () => { throw new Error('offline'); }, 'unconfirmed'],
    [{}, json({}, 500), 'unconfirmed'],
    [{}, json({}, 202), 'unconfirmed'],
    [{}, json({}), 'confirmed'],
    [{ refreshState: 'reauthorize' }, json({}), 'unconfirmed'],
  ];
  for (const [overrides, revoke, revocation] of cases) {
    const storageRoot = await root(t);
    await seedSession(storageRoot, overrides);
    const { calls, deps } = harness({ '/oauth/revoke': revoke });
    const result = await signOutCodexImages({ storageRoot, registrationId }, deps);
    assert.equal(result.state, 'off');
    assert.equal(result.revocation, revocation);
    assert.deepEqual(calls[0].body, { token: 'private-refresh-1', token_type_hint: 'refresh_token', client_id: CODEX_IMAGES_CLIENT_ID });
    const current = { storageRoot, registrationId };
    if (revocation === 'unconfirmed' && !overrides.refreshState) {
      const record = await readSession(storageRoot);
      assert.equal(record.accessToken, undefined);
      assert.equal(record.accountId, undefined);
      const status = await codexImagesStatus(current, deps);
      assert.equal(status.revocation, 'unconfirmed');
      assert.equal(status.revocationId, result.revocationId);
      await rejectsWith(getCodexImagesLease(current, deps), 'images_reauthorize');
      await rejectsWith(startCodexImagesLogin(current, deps), 'images_revocation_pending');
      assert.equal(calls.length, 1);
      assert.equal((await signOutCodexImages(current, { ...deps, fetchImpl: json({}) })).revocation, 'confirmed');
    }
    assert.deepEqual(await readdir(storeDir(storageRoot)), []);
    await rejectsWith(getCodexImagesLease(current, deps), 'images_off');
  }
  const storageRoot = await root(t);
  const { calls, deps } = harness({ '/api/accounts/deviceauth/usercode': deviceCode() });
  const { attemptId } = (await startCodexImagesLogin({ storageRoot, registrationId }, deps)).pending;
  await cancelCodexImagesLogin({ storageRoot, registrationId, attemptId, confirmed: true }, deps);
  assert.deepEqual(await signOutCodexImages({ storageRoot, registrationId }, deps), { state: 'off', revocation: 'not-applicable' });
  assert.equal(calls.length, 1);
  assert.deepEqual(await codexImagesStatus({ storageRoot, registrationId }, deps), { state: 'off' });
});

test('a failed revoke after an interrupted rotation remains unconfirmed even after a successful retry', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const scope = { storageRoot, registrationId };
  const { deps, handlers } = harness({ '/oauth/revoke': json({}, 503) });
  await seedSession(storageRoot, { refreshState: 'in-flight' });
  const { revocationId } = await signOutCodexImages(scope, deps);
  handlers['/oauth/revoke'] = json({});
  const result = await signOutCodexImages({ ...scope, revocationId }, deps);
  assert.equal(result.revocation, 'unconfirmed');
  assert.deepEqual(await codexImagesStatus(scope, deps), { state: 'off' });
});

test('only the reviewed retry credential can be deleted without another revocation request', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const { deps, calls } = harness({ '/oauth/revoke': json({}, 500) });
  const scope = { storageRoot, registrationId };
  const forget = async (revocationId, confirmed) => {
    let text = '';
    const code = await runCodexImagesCli({ command: 'forget-revocation', ...scope, deps,
      input: [JSON.stringify({ registrationId, revocationId, confirmed })], output: { write: chunk => { text += chunk; } } });
    for (const secret of [...SECRETS, ACCOUNT, storageRoot]) assert.ok(!text.includes(secret));
    return { code, result: JSON.parse(text) };
  };
  await seedSession(storageRoot);
  await signOutCodexImages(scope, deps);
  const view = await codexImagesStatus(scope, deps);
  assert.ok(view.revocationId);
  assert.equal((await forget(view.revocationId, false)).code, 1);
  assert.equal((await forget('bca71292-ef76-4098-8524-76955ef274c7', true)).code, 1);
  assert.deepEqual(await codexImagesStatus(scope, deps), view);
  assert.deepEqual(await forget(view.revocationId, true), { code: 0, result: { state: 'off', revocation: 'unconfirmed' } });
  assert.deepEqual(await codexImagesStatus(scope, deps), { state: 'off' });
  assert.equal(calls.length, 1);
  await seedSession(storageRoot);
  assert.equal((await forget(view.revocationId, true)).code, 1);
  assert.equal((await codexImagesStatus(scope, deps)).state, 'signed-in');
});

test('sign-out also removes leftover temp records but never follows links or touches other names', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const outside = await root(t);
  await seedSession(storageRoot);
  const store = storeDir(storageRoot);
  const temp = name => join(store, name);
  for (const name of ['session.json.0b6b3c2e-4a8f-4c55-9a2e-1f0f6f7f8a9b.tmp', 'pending.json.1c7c4d3f-5b9a-4d66-8b3f-2a1a7a8b9cad.tmp'])
    await writeFile(temp(name), 'private-refresh-2', { mode: 0o600 });
  await writeFile(temp('notes.json.tmp'), 'keep', { mode: 0o600 });
  await writeFile(join(outside, 'target'), 'outside');
  await symlink(join(outside, 'target'), temp('session.json.2d8d5e4a-6c0b-4e77-9c4a-3b2b8b9cadbe.tmp'));
  await mkdir(temp('pending.json.3e9e6f5b-7d1c-4f88-8d5b-4c3c9cadbecf.tmp'));
  const { deps } = harness({ '/oauth/revoke': json({}) });
  assert.deepEqual(await signOutCodexImages({ storageRoot, registrationId }, deps), { state: 'off', revocation: 'confirmed' });
  assert.deepEqual((await readdir(store)).sort(), ['notes.json.tmp', 'pending.json.3e9e6f5b-7d1c-4f88-8d5b-4c3c9cadbecf.tmp',
    'session.json.2d8d5e4a-6c0b-4e77-9c4a-3b2b8b9cadbe.tmp']);
  assert.equal(await readFile(join(outside, 'target'), 'utf8'), 'outside');
});

test('without a store every call except sign-in is off and creates nothing', async t => {
  const storageRoot = await root(t);
  const { calls, deps } = harness();
  for (const missing of [storageRoot, join(storageRoot, 'absent')]) {
    await rejectsWith(getCodexImagesLease({ storageRoot: missing }, deps), 'images_off');
    assert.deepEqual(await codexImagesStatus({ storageRoot: missing }, deps), { state: 'off' });
    await rejectsWith(pollCodexImagesLogin({ storageRoot: missing }, deps), 'images_attempt_changed');
    await rejectsWith(cancelCodexImagesLogin({ storageRoot: missing }, deps), 'images_attempt_changed');
    assert.deepEqual(await signOutCodexImages({ storageRoot: missing }, deps), { state: 'off', revocation: 'not-applicable' });
  }
  assert.deepEqual(await readdir(storageRoot), []);
  assert.equal(calls.length, 0);
});

test('every image CLI operation refuses a changed registration before inspecting its store', async t => {
  const storageRoot = await root(t);
  let reads = 0;
  const deps = { ...harness().deps, fileSystem: { ...fs, async lstat(path) {
    reads++;
    return fs.lstat(path);
  } } };
  for (const command of ['status', 'login-start', 'login-poll', 'login-cancel', 'sign-out', 'forget-revocation']) {
    for (const input of [[], [JSON.stringify({ registrationId: 'different_registration', confirmed: true })]]) {
      let text = '';
      const code = await runCodexImagesCli({ command, storageRoot, registrationId, deps, input,
        output: { write: chunk => { text += chunk; } } });
      assert.equal(code, 1, command);
      assert.equal(reads, 0);
      for (const secret of [storageRoot, registrationId, 'different_registration']) assert.ok(!text.includes(secret));
    }
  }
  assert.deepEqual(await readdir(storageRoot), []);
});

test('sign-out cannot discard a pending sign-in it never reviewed', { skip: containerStoreSkip }, async t => {
  const scope = { storageRoot: await root(t), registrationId };
  const { deps } = harness({ '/api/accounts/deviceauth/usercode': deviceCode() });
  const pending = await startCodexImagesLogin(scope, deps);
  await assert.rejects(signOutCodexImages(scope, deps));
  assert.deepEqual(await codexImagesStatus(scope, deps), pending);
});

test('the CLI answers off without a store and refuses an unknown command, one JSON line each', async t => {
  const storageRoot = await root(t);
  for (const [command, exitCode, result] of [
    ['status', 0, { state: 'off' }],
    ['refresh', 1, { error: 'invalid_command', message: 'Unknown Codex images command.' }],
  ]) {
    const output = { text: '', write(chunk) { this.text += chunk; } };
    assert.equal(await runCodexImagesCli({ command, storageRoot, registrationId, output, deps: harness().deps,
      input: [JSON.stringify({ registrationId })] }), exitCode);
    assert.equal(output.text, `${JSON.stringify(result)}\n`);
  }
});

test('the CLI prints one JSON line per command and never a secret', { skip: containerStoreSkip }, async t => {
  const storageRoot = await root(t);
  const { clock, handlers, deps } = harness({
    '/api/accounts/deviceauth/usercode': deviceCode(),
    '/api/accounts/deviceauth/token': grant,
    '/oauth/token': () => { throw new Error('connect failed for private-auth-code private-code-verifier'); },
    '/oauth/revoke': () => { throw new Error('revoke failed for private-refresh-1'); },
  });
  const run = async (command, selection) => {
    const output = { text: '', write(chunk) { this.text += chunk; } };
    const exitCode = await runCodexImagesCli({ command, storageRoot, registrationId, output, deps,
      input: [JSON.stringify({ registrationId, ...selection })] });
    assert.match(output.text, /^[^\n]+\n$/u);
    for (const secret of [...SECRETS, ACCOUNT, storageRoot, registrationId])
      assert.equal(output.text.includes(secret), false, `${command} printed a secret`);
    return { exitCode, result: JSON.parse(output.text) };
  };
  const { attemptId } = (await run('login-start')).result.pending;
  assert.equal((await run('login-cancel', { attemptId, confirmed: false })).exitCode, 1);
  clock.t = T0 + 5_000;
  const failed = await run('login-poll', { attemptId });
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.result.error, 'images_login_failed');
  assert.equal(typeof failed.result.message, 'string');
  clock.t = T0 + 10_000;
  handlers['/oauth/token'] = tokens();
  assert.deepEqual(await run('login-poll', { attemptId }), { exitCode: 0, result: { state: 'signed-in',
    account: { email: 'user@example.com', planType: 'plus' } } });
  assert.equal((await run('login-start')).exitCode, 1);
  const { revocationId } = (await run('sign-out')).result;
  assert.deepEqual(await run('status'), { exitCode: 0, result: { state: 'reauthorize', revocation: 'unconfirmed', revocationId } });

  const script = fileURLToPath(new URL('../src/services/codex-images.mjs', import.meta.url));
  const status = root => {
    const child = promisify(execFile)(process.execPath, [script, 'v2', 'status'],
      { env: { N8N_OPENAI_OAUTH_HOME: root, RELMIO_REGISTRATION_ID: registrationId } });
    child.child.stdin.end(JSON.stringify({ registrationId }));
    return child;
  };
  assert.deepEqual(JSON.parse((await status(storageRoot)).stdout), { state: 'reauthorize', revocation: 'unconfirmed', revocationId });
  await assert.rejects(status('relative'), error => error.code === 1 && JSON.parse(error.stdout).error === 'images_unavailable');
});
