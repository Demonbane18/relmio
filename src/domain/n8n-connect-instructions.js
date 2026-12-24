// How to enter each Relmio companion in n8n, by n8n version line. Pure and browser-safe:
// addresses, key kinds and protocols come from the provider registry, and no secret passes
// through here. A page fills `{ ref: "key" }` and `{ ref: "model" }` from its own fields.
import { getProviderTargetBinding, PROVIDER_PROFILES, privateBaseUrl } from "./provider-lifecycle.js";

export const N8N_LINES = Object.freeze(["1", "2-legacy", "2.50", "3-early", "3", "unknown"]);
// n8n 2.50.0 and 3.4.0 added the Custom Endpoint Chat Model.
const CUSTOM_ENDPOINT_LINES = new Set(["2.50", "3"]);
// Exact workflow checks only. The ChatGPT harness uses the real sidecar with a mock upstream
// (test/integration/n8n-nodes/README.md). Claude's Basic LLM Chain is in docs/claude-subscription.md.
// SuperGrok's Instance AI check and Ollama's inference probe do not test these node recipes.
const CHATGPT_CUSTOM_VERSIONS = ["2.50.9", "2.50.17", "3.5.6", "3.6.8", "3.7.4", "3.7.5"];
const TESTED_OPENAI_VERSIONS = {
  chatgpt: ["2.40.7", "2.42.5", ...CHATGPT_CUSTOM_VERSIONS],
  claude: ["2.46.4"],
};

// The API each recipe uses. Claude's adapter runs one request at a time, for up to 120 seconds.
const COMPANIONS = Object.freeze({
  chatgpt: { target: "n8n-openai-oauth", apiFormat: "responses", settings: [] },
  supergrok: { target: "n8n-supergrok-oauth", apiFormat: "chat-completions", settings: [] },
  claude: {
    target: "n8n-claude-oauth",
    apiFormat: "chat-completions",
    settings: [
      { id: "maxRetries", label: "Options > Max Retries", value: "0" },
      { id: "timeout", label: "Options > Timeout", value: "135000" },
      { id: "batchSize", label: "Basic LLM Chain > Batch Size", value: "1" },
    ],
  },
  "local-model": { target: "n8n-local-model", apiFormat: "chat-completions", settings: [] },
});

const NOTES = Object.freeze({
  n8n_version_unknown: "Relmio could not tell which n8n version this is, so both setups are shown.",
  n8n_version_untested: "Relmio has not tested your n8n version.",
  tools_unknown: "Tool support is unverified. Start with a simple prompt in a Basic LLM Chain.",
  n8n_agent_reroute: "On this n8n version, AI Agent nodes older than version 3 send Chat Completions to a custom address even with Use Responses API on. The sidecar answers both.",
  text_only: "Text only. Use a Basic LLM Chain, not AI Agent tools or the n8n Assistant.",
  custom_endpoint_version: "The Custom Endpoint Chat Model needs n8n 2.50.0 or newer on 2.x, or 3.4.0 or newer.",
  custom_endpoint_untested: "Custom Endpoint Chat Model: not tested with this setup",
  custom_endpoint_context_headers: "The Custom Endpoint Chat Model also sends the workflow ID, workflow name and execution ID to the endpoint.",
});

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;

// The line of an n8n version string such as "2.50.0". A pre-release comes before its release.
export function n8nLine(version) {
  const match = typeof version === "string" ? SEMVER.exec(version) : null;
  if (!match) return "unknown";
  const [major, minor, patch] = match.slice(1, 4).map(Number);
  const atLeast = (floor) => minor > floor || (minor === floor && (patch > 0 || !match[4]));
  if (major === 1) return "1";
  if (major === 2) return atLeast(50) ? "2.50" : "2-legacy";
  if (major === 3) return atLeast(4) ? "3" : "3-early";
  return major > 3 ? "3" : "unknown";
}

function keyField(binding) {
  return binding.clientKey === "relmio-one-time"
    ? { id: "apiKey", label: "API Key", value: { ref: "key" }, copy: true, note: "Relmio key. It unlocks this companion only. It is not an OpenAI Platform API key or a provider sign-in token. Keep it in n8n's credential store, not in workflow JSON." }
    : { id: "apiKey", label: "API Key", value: binding.apiKeyPlaceholder, copy: true, note: "n8n needs a value here. The model ignores it." };
}

function openAiCredentialRecipe({ apiFormat, settings }, { baseUrl, binding, parents, evidence }) {
  return {
    id: "openai-credential",
    evidence,
    credential: {
      n8nName: "OpenAI",
      fields: [
        { id: "url", label: "Base URL", value: baseUrl, copy: true },
        keyField(binding),
        // n8n fills these in like this by itself.
        { id: "organizationId", label: "Organization ID", value: "", copy: false, note: "Leave empty.", preset: true },
        { id: "customHeader", label: "Add Custom Header", value: "Off", copy: false, preset: true },
      ],
    },
    node: {
      n8nName: "OpenAI Chat Model",
      parents: [...parents],
      settings: [
        { id: "model", label: "Model", value: { ref: "model" } },
        { id: "responsesApi", label: "Use Responses API", value: apiFormat === "responses" ? "On" : "Off" },
        ...settings.map((setting) => ({ ...setting })),
      ],
    },
    apiFormat,
    responsesToggle: apiFormat === "responses" ? "on" : "off",
    visual: "openai-credential",
  };
}

function customEndpointRecipe({ apiFormat, settings }, { baseUrl, binding, parents, evidence }) {
  const bearer = binding.clientKey === "relmio-one-time";
  return {
    id: "custom-endpoint",
    evidence,
    credential: {
      n8nName: "Custom Model Endpoint",
      fields: [
        { id: "url", label: "Base URL", value: baseUrl, copy: true },
        { id: "authentication", label: "Authentication", value: bearer ? "Bearer Token" : "None", copy: false },
        ...(bearer ? [keyField(binding)] : []),
      ],
    },
    node: {
      n8nName: "Custom Endpoint Chat Model",
      parents: [...parents],
      settings: [
        { id: "model", label: "Model", value: { ref: "model" } },
        { id: "apiFormat", label: "API Format", value: apiFormat === "responses" ? "Responses" : "Chat Completions" },
        ...settings.map((setting) => ({ ...setting })),
      ],
    },
    apiFormat,
    responsesToggle: "none",
    visual: "custom-endpoint",
  };
}

export function connectInstructions({ companion, version, line = n8nLine(version) } = {}) {
  if (typeof companion !== "string" || !Object.hasOwn(COMPANIONS, companion)) {
    throw new TypeError("The companion is not one Relmio connects to n8n.");
  }
  if (!N8N_LINES.includes(line) || (version !== undefined && n8nLine(version) !== line)) {
    throw new TypeError("The n8n version line is invalid.");
  }
  const recipe = COMPANIONS[companion];
  const binding = getProviderTargetBinding(recipe.target);
  const tools = PROVIDER_PROFILES[binding.profileId].capabilities.clientToolCalls.value;
  const facts = {
    baseUrl: privateBaseUrl(recipe.target),
    binding,
    parents: tools === true ? ["AI Agent", "Basic LLM Chain"] : ["Basic LLM Chain"],
  };
  const tested = TESTED_OPENAI_VERSIONS[companion]?.includes(version);
  const qualified = companion === "chatgpt" && CHATGPT_CUSTOM_VERSIONS.includes(version);
  const custom = CUSTOM_ENDPOINT_LINES.has(line) || line === "unknown"
    ? customEndpointRecipe(recipe, { ...facts, evidence: qualified ? "tested" : "documented" })
    : null;
  const openAi = openAiCredentialRecipe(recipe, { ...facts, evidence: tested ? "tested" : "documented" });

  const codes = [];
  if (line === "unknown") codes.push("n8n_version_unknown");
  else if (!tested) codes.push("n8n_version_untested");
  if (recipe.apiFormat === "responses" && CUSTOM_ENDPOINT_LINES.has(line)) codes.push("n8n_agent_reroute");
  if (tools === false) codes.push("text_only");
  if (tools === null) codes.push("tools_unknown");
  if (custom) {
    if (line === "unknown") codes.push("custom_endpoint_version");
    if (!qualified) codes.push("custom_endpoint_untested");
    codes.push("custom_endpoint_context_headers");
  }
  return {
    schema: 1,
    line,
    primary: qualified ? custom : openAi,
    alternative: qualified ? openAi : custom,
    notes: codes.map((code) => ({ code, text: NOTES[code] })),
  };
}
