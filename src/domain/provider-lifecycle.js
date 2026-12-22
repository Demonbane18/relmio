// The provider registry: one record per provider profile and one per shipped connection.
// Add or change a provider here first; installers, docs and the wizard read these facts.
// Browser pages may load this module, so it imports nothing.
//
// Plans and staged installs record a connection's `label`, `protocol` and `upstreamAuth`, and
// installs compare their generated files by exact contents. Changing one of those values, or an
// address, locks existing installs out unless they get a reviewed update path first.

function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }

  for (const nestedValue of Object.values(value)) {
    deepFreeze(nestedValue);
  }

  return Object.freeze(value);
}

// A capability is true, false or null for unknown. Known facts name their source:
// `documented` (provider or n8n documentation), `implemented` (Relmio's code) or `observed`
// (a recorded live run). Never turn an unknown into true or false.
const yes = (source) => ({ value: true, source });
const no = (source) => ({ value: false, source });
const UNKNOWN = { value: null, source: null };
const noModelApi = () => ({
  chatCompletions: no("implemented"), responses: no("implemented"), streaming: no("implemented"),
  clientToolCalls: no("implemented"), visionInput: no("implemented"), imageGeneration: no("implemented"),
  embeddings: no("implemented"), modelList: no("implemented"),
});
const allUnknown = () => ({
  chatCompletions: UNKNOWN, responses: UNKNOWN, streaming: UNKNOWN, clientToolCalls: UNKNOWN,
  visionInput: UNKNOWN, imageGeneration: UNKNOWN, embeddings: UNKNOWN, modelList: UNKNOWN,
});

export const PROVIDER_PROFILES = deepFreeze({
  "openai-codex": {
    id: "openai-codex",
    providerId: "openai",
    label: "OpenAI Codex",
    availability: "implemented",
    adapter: { kind: "agent", protocol: "codex-app-server-json-rpc" },
    authentication: { method: "provider-owned-oauth", custody: "provider-agent-runtime" },
    capabilities: {
      chatCompletions: no("implemented"),
      responses: no("implemented"),
      streaming: yes("implemented"),
      // The App Server runs its own inline tools; the Chat Adapter has none.
      clientToolCalls: UNKNOWN,
      visionInput: UNKNOWN,
      imageGeneration: no("implemented"),
      embeddings: no("implemented"),
      modelList: yes("implemented"),
    },
  },
  "openai-chatgpt": {
    id: "openai-chatgpt",
    providerId: "openai",
    label: "ChatGPT plan",
    availability: "implemented",
    adapter: { kind: "inference", protocol: "openai-responses" },
    authentication: { method: "provider-owned-oauth", custody: "relmio-runtime" },
    capabilities: {
      chatCompletions: yes("implemented"),
      responses: yes("implemented"),
      streaming: yes("implemented"),
      // A two-turn LangChain tool test passed on one account on 2026-10-05 (SPEC.md).
      clientToolCalls: yes("observed"),
      // Image input works only when the chosen model accepts it.
      visionInput: UNKNOWN,
      // The opt-in image add-on, with its own Codex sign-in.
      imageGeneration: yes("implemented"),
      embeddings: no("implemented"),
      modelList: yes("implemented"),
    },
  },
  "xai-grok-build": {
    id: "xai-grok-build",
    providerId: "xai",
    label: "SuperGrok",
    availability: "implemented",
    adapter: { kind: "inference", protocol: "openai-chat-completions" },
    authentication: { method: "provider-owned-oauth", custody: "provider-agent-runtime" },
    capabilities: {
      chatCompletions: yes("implemented"),
      responses: no("implemented"),
      streaming: yes("implemented"),
      // n8n 2.36.8 Instance AI ran a live tool round trip (docs/roadmap.md).
      clientToolCalls: yes("observed"),
      visionInput: UNKNOWN,
      imageGeneration: no("implemented"),
      embeddings: no("implemented"),
      modelList: yes("implemented"),
    },
  },
  // Text only through the official Claude Code CLI; the adapter refuses client tools.
  "anthropic-claude": {
    id: "anthropic-claude",
    providerId: "anthropic",
    label: "Claude",
    availability: "implemented",
    adapter: { kind: "inference", protocol: "openai-chat-completions" },
    authentication: { method: "provider-owned-oauth", custody: "provider-agent-runtime" },
    capabilities: {
      // A Basic LLM Chain prompt passed through the companion on 2026-11-05 (docs/claude-subscription.md).
      chatCompletions: yes("observed"),
      responses: no("implemented"),
      streaming: yes("implemented"),
      clientToolCalls: no("implemented"),
      visionInput: no("implemented"),
      imageGeneration: no("implemented"),
      embeddings: no("implemented"),
      modelList: yes("implemented"),
    },
  },
  "local-model": {
    id: "local-model",
    providerId: "local",
    label: "Local model",
    availability: "implemented",
    adapter: { kind: "inference", protocol: "openai-chat-completions" },
    authentication: { method: "none", custody: "none" },
    capabilities: {
      chatCompletions: yes("documented"),
      responses: UNKNOWN,
      streaming: UNKNOWN,
      clientToolCalls: UNKNOWN,
      visionInput: UNKNOWN,
      // Relmio's model catalog holds text models only.
      imageGeneration: no("implemented"),
      embeddings: UNKNOWN,
      modelList: yes("documented"),
    },
  },
  // n8n's own sandbox service behind the n8n Assistant. It serves no model API.
  "n8n-sandbox": {
    id: "n8n-sandbox",
    providerId: "n8n",
    label: "n8n sandbox service",
    availability: "implemented",
    adapter: { kind: "sandbox", protocol: "n8n-sandbox-service" },
    authentication: { method: "generated-key", custody: "relmio-generated" },
    capabilities: noModelApi(),
  },
  // Guidance only: the owner's API key goes into n8n's own credential and Relmio runs nothing.
  "anthropic-api-key": {
    id: "anthropic-api-key",
    providerId: "anthropic",
    label: "Claude with an Anthropic API key",
    availability: "guidance-only",
    unavailableReason: "Your own Anthropic API key goes into n8n's Anthropic credential, so Relmio runs nothing for this route and has no plan sign-in to offer for it.",
    adapter: null,
    authentication: { method: "api-key", custody: "n8n-credential" },
    n8n: { credential: "Anthropic", node: "Anthropic Chat Model" },
    capabilities: {
      ...allUnknown(),
      // n8n's Tools Agent lists the Anthropic Chat Model.
      clientToolCalls: yes("documented"),
    },
  },
  "google-gemini-api-key": {
    id: "google-gemini-api-key",
    providerId: "google",
    label: "Gemini with a Google API key",
    availability: "guidance-only",
    unavailableReason: "Your own Gemini API key goes into an n8n credential, so Relmio runs nothing for this route. Google's terms do not allow a Google plan sign-in to act as the model behind another tool, so Relmio offers none.",
    adapter: null,
    authentication: { method: "api-key", custody: "n8n-credential" },
    n8n: {
      credential: "Google Gemini(PaLM)",
      node: "Google Gemini Chat Model",
      // n8n's Custom Endpoint Chat Model exists on the n8n lines named here (n8n-connect-instructions.js).
      openAiCompatible: {
        credential: "Custom Model Endpoint",
        node: "Custom Endpoint Chat Model",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
        n8nLines: ["2.50", "3"],
      },
    },
    // Google's OpenAI compatibility page; that layer is still in beta.
    capabilities: {
      chatCompletions: yes("documented"),
      responses: UNKNOWN,
      streaming: yes("documented"),
      clientToolCalls: yes("documented"),
      visionInput: yes("documented"),
      imageGeneration: yes("documented"),
      embeddings: yes("documented"),
      modelList: yes("documented"),
    },
  },
  // Reserved slot. Building it needs a route Google allows.
  "google-gemini": {
    id: "google-gemini",
    providerId: "google",
    label: "Gemini with a Google plan sign-in",
    availability: "reserved",
    unavailableReason: "Google's Antigravity terms forbid using its sign-in as the model behind another tool or reusing its tokens outside Google's own runtime, so Relmio offers no Google plan sign-in.",
    adapter: null,
    authentication: null,
    capabilities: allUnknown(),
  },
});

// One record per shipped connection. `address` is the private host and the port the service
// listens on in its container; `publish: "loopback"` maps it to a 127.0.0.1 port chosen at setup.
export const PROVIDER_TARGET_BINDINGS = deepFreeze({
  "codex-chatgpt": {
    profileId: "openai-codex",
    label: "Codex with ChatGPT",
    protocol: "codex-app-server-json-rpc",
    upstreamAuth: "chatgpt-via-codex",
    hosts: ["local"],
    address: { host: "127.0.0.1", port: 4500 },
    basePath: null,
    publish: "loopback",
    healthPath: "/readyz",
    wireProtocols: ["codex-app-server-json-rpc"],
    models: "account-catalog",
    signIn: "chatgpt-in-wizard",
    clientKey: "relmio-one-time",
    custody: "Your ChatGPT sign-in moves into this runtime's private storage. Apps use a separate Relmio key.",
  },
  "codex-chat": {
    profileId: "openai-codex",
    label: "Codex Chat Adapter",
    protocol: "relmio-codex-chat-http",
    upstreamAuth: "chatgpt-via-codex",
    hosts: ["local"],
    address: { host: "127.0.0.1", port: 14501 },
    basePath: null,
    publish: "loopback",
    healthPath: "/health",
    wireProtocols: ["relmio-chat"],
    models: "account-catalog",
    signIn: "chatgpt-in-wizard",
    clientKey: "relmio-one-time",
    custody: "Your ChatGPT sign-in moves into this runtime's private storage. Apps use a separate Relmio key.",
  },
  "xai-grok-build": {
    profileId: "xai-grok-build",
    label: "SuperGrok",
    protocol: "relmio-grok-build-chat-http",
    upstreamAuth: "provider-owned-oauth",
    hosts: ["local"],
    address: { host: "127.0.0.1", port: 14502 },
    basePath: null,
    publish: "loopback",
    healthPath: "/health",
    wireProtocols: ["openai-chat-completions", "relmio-chat"],
    models: "provider-live",
    signIn: "grok-device-code",
    clientKey: "relmio-one-time",
    custody: "The official Grok CLI keeps its sign-in in a private Docker volume. Apps use a separate Relmio key.",
  },
  "n8n-supergrok-oauth": {
    profileId: "xai-grok-build",
    label: "SuperGrok for n8n",
    protocol: "openai-chat-completions",
    upstreamAuth: "provider-owned-oauth",
    hosts: ["local", "vps"],
    address: { host: "n8n-supergrok", port: 14502 },
    basePath: "/v1",
    publish: "none",
    healthPath: "/health",
    wireProtocols: ["openai-chat-completions"],
    models: "provider-live",
    signIn: "grok-device-code",
    clientKey: "relmio-one-time",
    custody: "The official Grok CLI keeps its sign-in in a private Docker volume. n8n uses a separate one-time Relmio key.",
  },
  "n8n-claude-oauth": {
    profileId: "anthropic-claude",
    label: "Claude for n8n",
    protocol: "openai-chat-completions",
    upstreamAuth: "provider-owned-oauth",
    hosts: ["local", "vps"],
    address: { host: "relmio-claude", port: 14502 },
    basePath: "/v1",
    publish: "none",
    // Needs the Relmio key, so Docker checks only that the port answers.
    healthPath: "/health",
    wireProtocols: ["openai-chat-completions"],
    models: "approved-list",
    signIn: "claude-code-terminal",
    clientKey: "relmio-one-time",
    custody: "Claude Code keeps its sign-in in the companion's Docker volume, and you sign in yourself in a terminal. n8n uses a separate one-time Relmio key.",
  },
  "n8n-local-model": {
    profileId: "local-model",
    label: "Local model for n8n",
    protocol: "openai-chat-completions",
    upstreamAuth: "none",
    hosts: ["local", "vps"],
    address: { host: "n8n-local-model", port: 11434 },
    basePath: "/v1",
    publish: "none",
    // Docker checks the model runtime with `ollama list`, not over HTTP.
    healthPath: null,
    wireProtocols: ["openai-chat-completions"],
    models: "local-catalog",
    signIn: "none",
    clientKey: "none",
    // n8n's credential needs some API key; the model ignores it.
    apiKeyPlaceholder: "local-only",
    custody: "No sign-in and no key. Any container on the selected Docker network can use the model.",
  },
  "n8n-openai-oauth": {
    profileId: "openai-chatgpt",
    label: "n8n with ChatGPT sign-in",
    protocol: "openai-v1",
    upstreamAuth: "chatgpt-oauth",
    hosts: ["local", "vps"],
    address: { host: "n8n-openai-oauth", port: 10531 },
    basePath: "/v1",
    publish: "none",
    healthPath: "/health",
    // Image routes too, while the opt-in image add-on is on.
    wireProtocols: ["openai-responses", "openai-chat-completions"],
    models: "account-catalog",
    signIn: "chatgpt-in-wizard",
    clientKey: "relmio-one-time",
    custody: "Your ChatGPT sign-in moves into the sidecar's private storage, with the image add-on's Codex sign-in if you turn it on. n8n uses a separate one-time Relmio key.",
  },
  "n8n-ai-assistant": {
    profileId: "n8n-sandbox",
    label: "n8n Code Sandbox",
    protocol: "n8n-instance-ai-companion",
    upstreamAuth: "none",
    hosts: ["local", "vps"],
    // Each install has its own alias, with optional SearXNG beside it.
    address: { host: "relmio-ai-sandbox-<install id>", port: 8080 },
    basePath: null,
    publish: "none",
    healthPath: "/healthz",
    wireProtocols: ["n8n-sandbox-service"],
    models: "n8n-credential",
    signIn: "none",
    clientKey: "relmio-one-time",
    custody: "Relmio generates a sandbox key for n8n. Your model credential stays in n8n.",
  },
});

function getClosedRecord(records, key, message) {
  if (
    typeof key !== "string" ||
    !Object.prototype.hasOwnProperty.call(records, key)
  ) {
    throw new TypeError(message);
  }
  return records[key];
}

export function getProviderProfile(profileId) {
  return getClosedRecord(
    PROVIDER_PROFILES,
    profileId,
    "Provider profile is invalid.",
  );
}

export function getRuntimeProviderProfile(profileId) {
  const profile = getProviderProfile(profileId);
  if (profile.availability !== "implemented") {
    throw new TypeError(`${profile.label} has no Relmio runtime. ${profile.unavailableReason}`);
  }
  return profile;
}

export function getProviderTargetBinding(targetId) {
  const binding = getClosedRecord(
    PROVIDER_TARGET_BINDINGS,
    targetId,
    "Provider target is invalid.",
  );
  getRuntimeProviderProfile(binding.profileId);
  return binding;
}

// The private URL a client puts in its base URL field, for connections that serve one.
export function privateBaseUrl(targetId) {
  const { address, basePath } = getProviderTargetBinding(targetId);
  if (basePath === null) throw new TypeError("This connection has no private base URL.");
  return `http://${address.host}:${address.port}${basePath}`;
}
