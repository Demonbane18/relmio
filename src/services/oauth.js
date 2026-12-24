import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { openOpenAiAuthorization } from '../browser.js';
import {
  commitAuthorization, ensureSiwcHost, fetchSiwc, getSiwcDiscovery, listRegistrations,
  readPendingSiwcRegistration, readRegistration, readRegistrationView, readSiwcHost, readSiwcJson,
  reserveSiwcClient, signOut, validateSiwcClientId, validateSiwcRegistrationId, verifySiwcIdToken,
} from './siwc-session.mjs';

const RESOURCE = 'https://api.openai.com/v1';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const CALLBACK = '/auth/callback';
const randomValue = () => randomBytes(32).toString('base64url');
// The tab closes itself when Relmio's page opened it, which leads back there. The person closes any other tab.
const page = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
  '<title>Back to Relmio</title><style>:root{color-scheme:light dark}body{font:1.25rem/1.5 system-ui;margin:25vh auto;max-width:24rem;padding:0 1rem;text-align:center}</style>' +
  '<body><p>Go back to the Relmio tab. You can close this one.</p><script>close()</script></body></html>';
const PAGE_TYPE = 'text/html; charset=utf-8';
// ChatGPT can send the person back after the time is up. Until then the address answers with the page above.
const LATE_RETURN_MS = 60 * 60_000;
const failure = () => new Error('ChatGPT sign-in could not be verified. Start a fresh sign-in.');
const cancelled = () => Object.assign(new Error('ChatGPT sign-in was cancelled.'), { cancelled: true });
async function tokenExchangeFailure(response) {
  let body;
  try { body = await readSiwcJson(response); } catch { /* Never expose token endpoint bodies. */ }
  const source = body?.error;
  const code = typeof source === 'string' ? source : source?.code;
  const param = typeof source === 'object' ? source?.param : undefined;
  const safeCode = typeof code === 'string' && /^[A-Za-z0-9_:-]{1,128}$/u.test(code) ? code : undefined;
  const safeParam = typeof param === 'string' && /^[A-Za-z0-9_.\[\]-]{1,128}$/u.test(param) ? param : undefined;
  const requestId = response.headers?.get('x-request-id');
  return Object.assign(failure(), {
    safeOAuth: true, status: response.status,
    recovery: safeCode === 'invalid_client' ? 'fix-configuration'
      : safeCode === 'invalid_grant' ? 'reauthorize' : response.status >= 500 ? 'retry-later' : 'review-again',
    ...(safeCode ? { code: safeCode } : {}),
    ...(safeParam ? { param: safeParam } : {}),
    ...(requestId && /^[A-Za-z0-9_-]{1,128}$/u.test(requestId) ? { requestId } : {}),
  });
}

export async function listAuthRegistrations({ storageRoot } = {}, deps = {}) {
  return listRegistrations({ storageRoot }, deps);
}

export async function getAuthStatus({ storageRoot, registrationId, runtimeId = 'local' } = {}, deps = {}) {
  const empty = { exists: false, identity: 'unverified', session: 'signed-out',
    planPermission: 'not-granted', planEnabled: false, ownership: 'owned', needsPlanWelcome: false };
  if (!registrationId) return empty;
  validateSiwcRegistrationId(registrationId);
  const account = await readRegistrationView({ storageRoot, registrationId }, deps);
  if (!account) return { ...empty, registrationId };
  if (account.identity !== 'verified' || account.ownership !== 'owned' || account.session !== 'connected')
    return { ...account, exists: false };
  const host = await readSiwcHost({ storageRoot, runtimeId }, deps);
  return { ...account, exists: account.ownerHostId === host.hostId && account.ownerRuntimeId === runtimeId };
}

// Like any other action on an installation, a failed save reports its own fixed text to the owner.
async function saveInstalled(installed, result) {
  try { return await installed.save(result); }
  catch (error) { throw Object.assign(error, { safeOAuth: true }); }
}

// `installed` renews the sign-in of a companion that owns its connection on another host:
// { connection, save }. The browser and callback run here, with that companion's app ID and host ID.
// The new tokens go only to `save`, which hands them to the companion; nothing is stored here.
export async function startOAuthLogin({ storageRoot, registrationId, purpose = 'sign-in', runtimeId = 'local',
  launchMode = 'system-browser', installed } = {},
  { fetchImpl = fetch, createServerImpl = createServer, openAuthorization = openOpenAiAuthorization,
    now = Date.now, fileSystem, platform, lockDownPath, timeoutMs = 600000 } = {}) {
  if (!['sign-in', 'enable-plan'].includes(purpose) || !['system-browser', 'same-browser'].includes(launchMode) ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) throw new TypeError('Invalid SIWC sign-in request.');
  if (purpose === 'enable-plan' && !registrationId) throw new Error('Select a verified account before enabling plan use.');
  const deps = { fetchImpl, now, fileSystem, platform, lockDownPath };
  const original = installed ? { ...installed.connection, identity: installed.connection }
    : registrationId ? await readRegistration({ storageRoot, registrationId }, deps) : null;
  let pendingRegistration = registrationId && !original
    ? await readPendingSiwcRegistration({ storageRoot, registrationId }, deps) : null;
  if (registrationId && !original && !pendingRegistration) throw new Error('Unknown SIWC registration.');
  if (purpose === 'enable-plan' && !original) throw new Error('Select a verified account before enabling plan use.');
  const host = installed ? installed.connection : original || pendingRegistration
    ? await readSiwcHost({ storageRoot, runtimeId }, deps)
    : await ensureSiwcHost({ storageRoot, runtimeId }, deps);
  // A connection that moved to a server can sign in here again: OpenAI allows one app on several
  // hosts, each with its own host ID and session.
  if (!installed && (original || pendingRegistration) && ((original ?? pendingRegistration).owner.hostId !== host.hostId ||
      (original ?? pendingRegistration).owner.runtimeId !== runtimeId ||
      original && original.handoff.state === 'handoff-pending')) throw new Error('SIWC account belongs to another runtime.');
  const metadata = await getSiwcDiscovery(deps);
  const attemptId = randomUUID(), pendingId = registrationId ?? randomUUID();
  const state = randomValue(), nonce = randomValue(), verifier = randomValue();
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const abort = new AbortController();
  let server, timeout, redirectUri, deadline, resolveCompletion, rejectCompletion;
  let pending = true, accepting = true, inFlight, closePromise, cancelReason;
  const completion = new Promise((resolve, reject) => { resolveCompletion = resolve; rejectCompletion = reject; });
  completion.catch(() => {});
  const close = () => {
    if (closePromise) return closePromise;
    clearTimeout(timeout);
    closePromise = server?.listening ? new Promise(resolve => server.close(() => resolve())) : Promise.resolve();
    server?.closeIdleConnections?.();
    return closePromise;
  };
  const settle = (error, result) => {
    if (!pending) return;
    pending = false;
    accepting = false;
    clearTimeout(timeout);
    if (error) rejectCompletion(error);
    else resolveCompletion(result);
  };
  const cancel = async (reason = cancelled(), { answerLate = false } = {}) => {
    if (!pending) return;
    accepting = false;
    cancelReason = reason;
    abort.abort(reason);
    if (inFlight) await inFlight;
    if (pending) settle(reason);
    if (!answerLate || closePromise) return close();
    server.unref();
    setTimeout(close, LATE_RETURN_MS).unref();
  };
  const handler = async (request, response) => {
    if (request.method !== 'GET' || !request.url || request.url.length > 4096) {
      response.writeHead(404).end();
      return;
    }
    let url;
    try { url = new URL(request.url, 'http://127.0.0.1'); }
    catch { response.writeHead(400).end(); return; }
    if (url.pathname !== CALLBACK || url.hash || request.headers.host !== `127.0.0.1:${server.address()?.port}` ||
        !accepting) {
      response.writeHead(400, { 'cache-control': 'no-store', 'content-type': PAGE_TYPE }).end(page);
      return;
    }
    const suppliedStates = url.searchParams.getAll('state');
    const suppliedState = Buffer.from(suppliedStates.length === 1 ? suppliedStates[0] : '');
    const expectedState = Buffer.from(state);
    if (suppliedState.length !== expectedState.length || !timingSafeEqual(suppliedState, expectedState)) {
      response.writeHead(400, { 'cache-control': 'no-store', 'content-type': PAGE_TYPE }).end(page);
      return;
    }
    // State is consumed synchronously, before code exchange or any other await.
    accepting = false;
    inFlight = (async () => {
      try {
        const keys = [...url.searchParams.keys()];
        const code = url.searchParams.get('code');
        if (keys.some(key => !['state', 'code', 'client_id', 'scope', 'iss', 'error'].includes(key)) ||
            new Set(keys).size !== keys.length ||
            (url.searchParams.has('iss') && url.searchParams.get('iss') !== metadata.issuer) ||
            now() > deadline || abort.signal.aborted) throw failure();
        if (url.searchParams.has('error')) {
          if (url.searchParams.get('error') !== 'access_denied' || url.searchParams.has('code')) throw failure();
          throw Object.assign(new Error(purpose === 'enable-plan'
            ? 'ChatGPT plan use was declined.' : 'ChatGPT sign-in was declined.'), {
            safeOAuth: true, code: 'access_denied', recovery: purpose === 'enable-plan' ? 'enable-plan' : 'none',
          });
        }
        if (typeof code !== 'string' || !/^[!-~]{1,2048}$/u.test(code)) throw failure();
        const returnedClient = url.searchParams.get('client_id');
        const savedClient = original?.clientId ?? pendingRegistration?.clientId;
        if (!savedClient && !returnedClient || savedClient && returnedClient && returnedClient !== savedClient) throw failure();
        const clientId = validateSiwcClientId(savedClient ?? returnedClient);
        if (clientId === 'dynamic_agent_client') throw failure();
        if (!original && !pendingRegistration) pendingRegistration = await reserveSiwcClient({
          storageRoot, registrationId: pendingId, clientId, runtimeId,
        }, deps);
        if (abort.signal.aborted) throw failure();
        // ChatGPT has already approved the app here, so one lost connection must not lose the sign-in.
        // The code works once: if a first try did arrive, a repeat is refused and nothing is stored.
        const tokenResponse = await fetchSiwc(metadata.token_endpoint, {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'authorization_code', code,
            redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource: RESOURCE }),
        }, { timeoutMs: 10000, repeatable: true }, { ...deps, signal: abort.signal });
        if (!tokenResponse.ok) {
          const error = await tokenExchangeFailure(tokenResponse);
          if (!installed) error.registrationId = registrationId ?? pendingRegistration.registrationId;
          throw error;
        }
        const tokens = await readSiwcJson(tokenResponse);
        if (tokens?.client_id !== undefined && tokens.client_id !== clientId) throw failure();
        const payload = await verifySiwcIdToken(tokens?.id_token,
          { clientId, nonce, subject: original?.identity.subject, metadata }, deps);
        if (abort.signal.aborted) throw failure();
        const identity = { issuer: payload.iss, subject: payload.sub, ...(payload.email ? { email: payload.email } : {}) };
        const account = installed ? await saveInstalled(installed, { identity, tokens, signal: abort.signal }) : await commitAuthorization({ storageRoot,
          registrationId: original?.registrationId ?? pendingRegistration?.registrationId,
          expectedGeneration: original?.generation ?? pendingRegistration?.generation,
          clientId, identity, tokens, runtimeId, signal: abort.signal }, deps);
        // A companion that saved its sign-in keeps it; only a sign-in stored here is undone.
        if (abort.signal.aborted && !installed) {
          // A commit already in the OS rename is linearized before cancellation.
          // Clear it under the registration lock before reporting cancellation.
          try { await signOut({ storageRoot, registrationId: account.registrationId }, { runtimeId }, deps); }
          catch {
            throw Object.assign(new Error('ChatGPT sign-in cleanup is uncertain. Restart Relmio before retrying.'), { retryBlocked: true });
          }
          throw cancelled();
        }
        settle(null, account);
        response.writeHead(200, { 'content-type': PAGE_TYPE, 'cache-control': 'no-store',
          'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }).end(page);
      } catch (error) {
        settle(error?.retryBlocked || error?.safeOAuth ? error : abort.signal.aborted ? cancelReason ?? cancelled() : failure());
        if (!response.writableEnded) response.writeHead(400, { 'content-type': PAGE_TYPE,
          'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(page);
      } finally { await close(); }
    })();
    await inFlight;
  };
  server = createServerImpl((request, response) => { void handler(request, response).catch(() => {
    if (!response.writableEnded) response.writeHead(500, { 'cache-control': 'no-store' }).end();
  }); });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
    });
    const address = server.address();
    if (!address || typeof address === 'string' || address.address !== '127.0.0.1') throw failure();
    redirectUri = `http://127.0.0.1:${address.port}${CALLBACK}`;
    deadline = now() + timeoutMs;
    const authorization = new URL(metadata.authorization_endpoint);
    const params = {
      client_id: original?.clientId ?? pendingRegistration?.clientId ?? 'dynamic_agent_client',
      response_type: 'code', redirect_uri: redirectUri,
      scope: SCOPES, resource: RESOURCE, state, nonce, code_challenge_method: 'S256', code_challenge: challenge,
      ext_agent_host_id: host.hostId,
      ...(!original && !pendingRegistration ? { agent_name_hint: 'Relmio' } : {}),
      ...(original?.identity.email ? { login_hint: original.identity.email } : {}),
      ...(purpose === 'enable-plan' ? { prompt: 'consent' } : {}),
    };
    for (const [key, value] of Object.entries(params)) authorization.searchParams.set(key, value);
    timeout = setTimeout(() => { void cancel(new Error('ChatGPT sign-in expired. Start again.'), { answerLate: true }); }, timeoutMs);
    let browserAuthorization = launchMode === 'same-browser' ? authorization.href : null;
    if (launchMode === 'system-browser' && !await openAuthorization(authorization.href)) throw failure();
    return Object.freeze({ launchMode, attemptId, completion, cancel,
      ...(launchMode === 'same-browser' ? { consumeBrowserAuthorization() {
        const value = pending && accepting && now() <= deadline ? browserAuthorization : null;
        browserAuthorization = null;
        return value;
      } } : {}),
    });
  } catch {
    accepting = false;
    abort.abort();
    // Only system-browser mode hands the URL to the operating system; same-browser fails before any launch.
    const message = launchMode === 'system-browser'
      ? 'The ChatGPT sign-in browser could not start. Check the default browser, then try again.'
      : 'ChatGPT sign-in could not start. Return to Relmio and try again.';
    settle(new Error(message));
    await close();
    throw new Error(message);
  }
}
