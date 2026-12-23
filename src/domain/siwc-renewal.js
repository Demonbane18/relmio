// An installed companion keeps the app ID OpenAI issued to it. Renewing its sign-in repeats the
// sign-in with that ID, so ChatGPT lists no new app, the companion keeps its owner, and n8n keeps
// its Relmio key. OpenAI documents this for returning sign-ins and for self-hosted VMs.
//
// This program runs inside the installed companion and loads the session module it was built with.
// The four functions it calls have kept their contract since 0.19.0, so an old companion needs no
// update first. A running companion reads the saved session on every request and needs no restart.
// The fixed command quotes the program for a shell, so it must never contain a single quote.
export const SIWC_RENEWAL_PROGRAM = [
  'import{commitAuthorization,readRegistration,readSiwcHost,setPlanEnabled}from"/app/services/siwc-session.mjs";',
  "const{N8N_OPENAI_OAUTH_HOME:storageRoot,RELMIO_RUNTIME_ID:runtimeId,RELMIO_REGISTRATION_ID:registrationId}=process.env;",
  "try{",
  'let text="";process.stdin.setEncoding("utf8");',
  "for await(const chunk of process.stdin)if((text+=chunk).length>65536)throw 0;",
  "const{tokens,...request}=JSON.parse(text);",
  "const{hostId}=await readSiwcHost({storageRoot,runtimeId});",
  "const record=await readRegistration({storageRoot,registrationId});",
  'if(request.registrationId!==registrationId||record?.handoff.state!=="owned"||',
  "record.owner.hostId!==hostId||record.owner.runtimeId!==runtimeId)throw 0;",
  "let result;",
  "if(tokens){",
  "let account=await commitAuthorization({storageRoot,runtimeId,...request,tokens});",
  "if(!account.planEnabled)account=await setPlanEnabled({storageRoot,registrationId},{enabled:true,expectedGeneration:account.generation});",
  "result={account}}",
  "else result={connection:{registrationId,clientId:record.clientId,...record.identity,hostId,generation:record.generation}};",
  "process.stdout.write(JSON.stringify(result))}",
  // Nothing from stdin, which can hold tokens, reaches the output.
  'catch{process.stderr.write("The ChatGPT sign-in was not renewed.");process.exitCode=1}',
].join("");

const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const HOST_ID = new RegExp(`^urn:uuid:${UUID}$`, "iu");
const GENERATION = new RegExp(`^${UUID}$`, "iu");
const REGISTRATION_ID = /^[A-Za-z0-9_-]{8,64}$/u;
const text = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max;

// Identifiers only. The program never returns a token, and this copy drops any other field.
export function copySiwcConnection(value, registrationId) {
  const { clientId, issuer, subject, email, hostId, generation } = value ?? {};
  if (!REGISTRATION_ID.test(registrationId) || value?.registrationId !== registrationId ||
      !text(clientId, 256) || !/^[!-~]+$/u.test(clientId) || clientId === "dynamic_agent_client" ||
      !text(issuer, 256) || !text(subject, 512) || (email !== undefined && !text(email, 256)) ||
      !HOST_ID.test(hostId) || !GENERATION.test(generation)) {
    throw new Error("The installed ChatGPT connection could not be read.");
  }
  return Object.freeze({ registrationId, clientId, issuer, subject, hostId, generation,
    ...(email === undefined ? {} : { email }) });
}

export const siwcConnectionRequest = registrationId => JSON.stringify({ registrationId });

// The verified result of one repeated sign-in. The companion checks the owner, app ID, subject and
// generation again before it replaces the session.
export function siwcRenewalRequest({ connection, identity, tokens }) {
  if (identity?.issuer !== connection.issuer || identity.subject !== connection.subject) {
    throw new Error("ChatGPT signed in a different account than the installed companion uses.");
  }
  if (typeof tokens?.scope !== "string" || !tokens.scope.split(" ").includes(PLAN_SCOPE)) {
    throw Object.assign(new Error("ChatGPT did not allow plan use. Sign in again and allow it."),
      { code: "access_denied", recovery: "enable-plan" });
  }
  return JSON.stringify({ registrationId: connection.registrationId, clientId: connection.clientId,
    expectedGeneration: connection.generation, identity, tokens });
}

export function requireRenewedSiwcAccount(account, connection, runtimeId) {
  if (account?.registrationId !== connection.registrationId || account.ownerHostId !== connection.hostId ||
      account.ownerRuntimeId !== runtimeId || account.ownership !== "owned" ||
      account.session !== "connected" || account.planEnabled !== true) {
    throw new Error("The renewed ChatGPT sign-in could not be confirmed. Check the installed account.");
  }
  return account;
}
