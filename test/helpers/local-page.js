import { LOCAL_MODEL_RUNTIME_IMAGE } from "../../src/local-model/runtime.js";
import { failure, openPage, SESSION } from "./page-dom.js";

export { failure, SESSION };

// Opens /local with its real script. Without other answers Docker runs and nothing is installed.
export async function openLocal({ api = {}, ...options } = {}) {
  const page = await openPage({
    html: "local.html", script: "local.js", path: "/local", ...options,
    covered: (node, document) => node.classList.contains("local-view") && document.body.dataset.working === "true",
    api: { "POST /api/local/discard": { discarded: true }, "GET /api/local/dashboard": dashboard(),
      "GET /api/local/docker/status": { dockerAvailable: true, dockerVersion: "28.1.1", composeVersion: "2.35.1", loopbackExposure: false }, ...api },
  });
  // A link inside the page changes the address after its own handlers.
  page.document.addEventListener("click", ({ target, defaultPrevented }) => {
    const href = target.closest("a[href]")?.href ?? "";
    if (defaultPrevented || !href.startsWith("#") || href === page.window.location.hash) return;
    page.window.location.hash = href;
    page.window.call({ type: "hashchange" });
  });
  const current = () => page.document.querySelector(".local-view:not([hidden])");
  return Object.assign(page, { view: () => current().id, title: () => current().querySelector("h2").textContent,
    // Names what has focus. A failed comparison of two elements would print the whole page.
    focused: () => page.document.activeElement.id || page.document.activeElement.getAttribute("aria-label"),
    // A topic of the connection that is managed, by its name.
    row: (name) => page.document.querySelectorAll("#manage-rows > details").find((item) => item.checkVisibility() && item.querySelector("strong").textContent === name),
    openRow: (name) => page.press(page.row(name).querySelector("summary")) });
}

// The manage view of an installed connection, opened from Home.
export async function manageLocal(services, name, api = {}) {
  const page = await openLocal({ api: { "GET /api/local/dashboard": dashboard(services), ...api } });
  await page.press(`Manage ${name}`);
  return page;
}

const SERVICES = [
  ["codex-chatgpt", "Codex (ChatGPT plan)", "endpoint"], ["codex-chat", "Codex Chat adapter", "endpoint"], ["xai-grok-build", "SuperGrok", "endpoint"],
  ["local-n8n-stack", "Local n8n stack", "n8n-stack"], ["n8n-openai-oauth", "ChatGPT plan sidecar", "n8n-oauth-bridge"],
  ["local-n8n-assistant", "AI Assistant tools", "n8n-assistant"], ["n8n-supergrok-oauth", "SuperGrok for n8n", "n8n-supergrok"],
  ["n8n-claude-oauth", "Claude for n8n", "n8n-claude"], ["n8n-local-model", "Local model for n8n", "n8n-local-model"],
];
const PROVIDERS = { "codex-chatgpt": "ChatGPT", "codex-chat": "ChatGPT", "xai-grok-build": "SuperGrok", "n8n-supergrok-oauth": "SuperGrok (n8n)", "n8n-claude-oauth": "Claude (n8n)" };

// What the wizard server says about this computer. `installed` maps a target to what differs from absent.
export function dashboard(installed = {}, { docker = true, preview = false, generatedAt = new Date().toISOString() } = {}) {
  return {
    schemaVersion: 1, generatedAt,
    docker: docker ? { available: true, version: "28.1.1", composeVersion: "2.35.1" } : { available: false, version: null, composeVersion: null },
    auth: { secretsRevealable: false },
    services: SERVICES.map(([target, label, kind]) => ({ target, label, kind, managed: false, state: "absent", snapshot: null, actions: ["setup"], ...installed[target] })),
    providers: Object.entries(PROVIDERS).map(([target, label]) => ({ target, label, authentication: "provider-oauth", readiness: "runtime-owned" })),
    ...(preview ? { previewMode: true } : {}),
  };
}

export function chatgptAccount(changes = {}) {
  return { registrationId: "registration_1", label: "John", email: "john@example.com", identity: "verified", session: "connected",
    planPermission: "granted", planEnabled: true, ownership: "owned", generation: "generation_1",
    ownerHostId: "urn:uuid:0f0f0f0f-0000-4000-8000-000000000000", ownerRuntimeId: "runtime_1", needsPlanWelcome: false, ...changes };
}

// The Claude Code release that a plan and an installed connection name.
export const CLAUDE_RELEASE = { version: "2.0.31", executableSha256: "9".repeat(64) };

// Installed connections as the server describes them.
export const installed = {
  chatgpt({ account = chatgptAccount(), state = "healthy", actions, ...snapshot } = {}) {
    const healthy = state === "healthy";
    const configured = Boolean(healthy && account?.ownership === "owned" && account.session === "connected" && account.planEnabled && account.planPermission === "granted");
    return { "n8n-openai-oauth": { managed: true, state,
      actions: actions ?? (healthy ? ["setup", ...(account.ownership === "owned" ? ["sign-out-chatgpt", ...(account.planEnabled ? ["disable-chatgpt-plan"] : [])] : []), "remove"]
        : state === "stopped" ? ["inspect-stopped-chatgpt", "remove"] : ["remove"]),
      snapshot: { target: "n8n-openai-oauth", endpoint: "http://n8n-openai-oauth:10531/v1", auth: { configured, disclosure: "server-managed", ...(account ? { account } : {}) },
        canRefreshCredential: false, canRemove: true, migrationRequired: false, registrationId: "registration_1", ...snapshot } } };
  },
  stack({ state = "healthy", update, actions, ...snapshot } = {}) {
    const healthy = state === "healthy";
    return { "local-n8n-stack": { managed: true, state, ...(update ? { update } : {}),
      actions: actions ?? [...(healthy && snapshot.n8nUpdateAvailable ? ["upgrade"] : []), ...(state === "stopped" ? ["resume"] : []), "remove"],
      snapshot: { target: "local-n8n-stack", assistantMode: "disabled", publicAccess: "none", localUrl: "http://localhost:5679", ngrokPublicUrl: null,
        n8nContainerName: "relmio-n8n-1", networkName: "relmio_edge", endpoints: { n8nLocal: "http://localhost:5679", ngrokPublic: null },
        components: { n8n: healthy, ngrok: false, codeSandbox: false, searxng: false }, canResume: state === "stopped", canRemove: true, ...snapshot } } };
  },
  claude({ state = "healthy", ...snapshot } = {}) {
    return { "n8n-claude-oauth": { managed: true, state, actions: ["manage-claude", "remove"],
      snapshot: { target: "n8n-claude-oauth", endpoint: "http://relmio-claude:14502/v1", auth: { configured: true, disclosure: "one-time" }, canRemove: true,
        models: ["claude-sonnet-5-6", "claude-opus-5-6"], expiresAt: "2099-01-07T10:00:00.000Z", approvalExpired: false, runtime: "running", ...CLAUDE_RELEASE, ...snapshot } } };
  },
  grok(snapshot = {}) {
    return { "n8n-supergrok-oauth": { managed: true, state: "healthy", actions: ["sign-in-grok-build", "sign-out-grok-build", "remove-owned-supergrok"],
      snapshot: { target: "n8n-supergrok-oauth", endpoint: "http://n8n-supergrok:14502/v1", auth: { configured: true, disclosure: "one-time" }, canRemove: true, ...snapshot } } };
  },
  // Grok for an app on this computer. The server never offers its setup again; that is up to the page.
  grokHere({ state = "healthy", ...snapshot } = {}) {
    return { "xai-grok-build": { managed: true, state, actions: state === "healthy" ? ["sign-in-grok-build", "sign-out-grok-build", "rotate-local-capability"] : [],
      snapshot: state === "partial" ? null : { target: "xai-grok-build", endpoint: "http://127.0.0.1:14502/", auth: { configured: true, disclosure: "rotate-only" }, canRotateCredential: true, ...snapshot } } };
  },
  model({ model = { state: "ready", id: "qwen3:0.6b", digest: "a".repeat(64) }, ...snapshot } = {}) {
    const canRetry = ["missing", "failed"].includes(model.state);
    return { "n8n-local-model": { managed: true, state: model.state === "ready" ? "healthy" : "partial",
      actions: [...(canRetry ? ["retry-model"] : []), ...(model.state === "downloading" ? [] : ["remove"])],
      snapshot: { target: "n8n-local-model", endpoint: "http://n8n-local-model:11434/v1", model, canRetry, canRemove: model.state !== "downloading", ...snapshot } } };
  },
  assistant({ searxng = false } = {}) {
    return { "local-n8n-assistant": { managed: true, state: "healthy", actions: ["remove"],
      snapshot: { target: "local-n8n-assistant", components: { codeSandbox: true, searxng }, auth: { sandboxConfigured: true, disclosure: "one-time" }, canRemove: true } } };
  },
  codexChat({ account = chatgptAccount(), state = "healthy", ...snapshot } = {}) {
    const healthy = state === "healthy";
    const configured = Boolean(healthy && account.session === "connected" && account.planEnabled);
    return { "codex-chat": { managed: true, state, actions: healthy ? ["setup", "sign-out-chatgpt", ...(account.planEnabled ? ["disable-chatgpt-plan"] : []), "rotate-local-capability"]
      : state === "stopped" ? ["inspect-stopped-chatgpt"] : [],
      snapshot: { target: "codex-chat", endpoint: "http://127.0.0.1:14501/", auth: { configured, disclosure: "rotate-only", ...(account ? { account } : {}) },
        canRotateCredential: true, migrationRequired: false, registrationId: "registration_1", ...snapshot } } };
  },
};

// An n8n that runs in Docker here, as discovery reports it.
export const n8nFound = (changes = {}) => ({ containerId: "c".repeat(64), containerName: "n8n-main-1", image: "docker.n8n.io/n8nio/n8n:2.4.1", n8nVersion: "2.4.1",
  networks: [{ dockerNetworkId: "d".repeat(64), networkName: "n8n_default" }], ...changes });

const PROJECT = `relmio-local-n8n-${"a".repeat(32)}`;
// The n8n that Relmio set up, on Home and in discovery.
export const relmioN8n = (changes = {}) => n8nFound({ containerId: "f".repeat(64), containerName: `${PROJECT}-n8n-1`, managedStack: true,
  recommendedNetwork: `${PROJECT}_edge`, networks: [{ dockerNetworkId: "1".repeat(64), networkName: `${PROJECT}_edge` }], ...changes });
export const newN8nResult = (changes = {}) => ({ target: "local-n8n-stack", localUrl: "http://localhost:5679", publicAccess: "none", ngrokPublicUrl: null,
  n8nContainerName: `${PROJECT}-n8n-1`, networkName: `${PROJECT}_edge`, projectName: PROJECT, containerServices: ["n8n"], networks: ["edge"],
  assistantMode: "disabled", hostPublication: "127.0.0.1", deploymentMode: "new-disposable-stack", ...changes });

const ENDPOINTS = { "codex-chatgpt": (port) => `ws://127.0.0.1:${port}`, "codex-chat": (port) => `http://127.0.0.1:${port}`, "xai-grok-build": (port) => `http://127.0.0.1:${port}/v1`,
  "n8n-openai-oauth": () => "http://n8n-openai-oauth:10531/v1", "n8n-supergrok-oauth": () => "http://n8n-supergrok:14502/v1",
  "n8n-claude-oauth": () => "http://relmio-claude:14502/v1", "n8n-local-model": () => "http://n8n-local-model:11434/v1" };

// The plan the server answers a request with.
export function planFor(body, { found = n8nFound(), ...changes } = {}) {
  const { target } = body;
  const n8n = body.n8nContainerId ? { n8nContainerName: found.containerName,
    networkName: found.networks.find((network) => network.dockerNetworkId === body.dockerNetworkId)?.networkName } : {};
  return { planId: "plan_1", plan: { target, endpoint: ENDPOINTS[target]?.(body.port), managedPath: `~/.relmio/local/${target}`, ...n8n,
    ...(body.port ? { port: Number(body.port) } : {}),
    ...(["n8n-openai-oauth", "codex-chat", "codex-chatgpt"].includes(target) ? { account: chatgptAccount() } : {}),
    ...(target === "local-n8n-stack" ? { localUrl: `http://localhost:${body.n8nPort}`, publicAccess: body.publicAccess,
      ngrokPublicUrl: body.ngrokHostname ? `https://${body.ngrokHostname}` : null, timezone: body.timezone, assistantMode: body.assistantMode } : {}),
    ...(target === "n8n-ai-assistant" ? { includeSearxng: body.includeSearxng } : {}),
    ...(target === "n8n-claude-oauth" ? { models: body.models, arch: "arm64", ...CLAUDE_RELEASE } : {}),
    ...(target === "n8n-local-model" ? { kind: target, label: "Local model for n8n", n8nContainerId: body.n8nContainerId, dockerNetworkId: body.dockerNetworkId, modelId: body.modelId,
      catalogRevision: "2026-12-22", runtimeImage: LOCAL_MODEL_RUNTIME_IMAGE, approvedModelDigest: `sha256:${"7".repeat(64)}`, contextTokens: 8192, memoryBytes: 2147483648, cpus: 2,
      expectedDownloadBytes: 522653767, requiredDiskBytes: 4e9, reservedMemoryBytes: 2e9, hostResources: { memoryBytes: 8e9, cpus: 8, diskAvailableBytes: 9e10 }, hostPublication: "none",
      authentication: "none", apiKeyPlaceholder: "local-only", responsesApi: false, cloudEnabled: false, experimental: true, disposableHarnessWarning: false } : {}),
    ...changes } };
}

export const KEY = "k".repeat(43);
const bridge = (target, changes) => ({ target, endpoint: ENDPOINTS[target](), networkName: "n8n_default", hostPublication: "none", clientCredential: KEY,
  credentialShownOnce: true, deploymentMode: "installed", ...changes });
// What an install answers with.
export const installResult = {
  chatgpt: (changes) => bridge("n8n-openai-oauth", { readiness: "verified", runtimeState: "running", models: ["gpt-6-sol", "gpt-6-luna"], account: chatgptAccount(), ...changes }),
  grok: (changes) => bridge("n8n-supergrok-oauth", { baseUrl: ENDPOINTS["n8n-supergrok-oauth"](), protocol: "openai-chat-completions", n8nContainerName: "n8n-main-1", models: ["grok-build"], ...changes }),
  claude: (changes) => bridge("n8n-claude-oauth", { baseUrl: ENDPOINTS["n8n-claude-oauth"](), protocol: "openai-chat-completions", n8nContainerName: "n8n-main-1",
    models: ["claude-sonnet-5-6"], expiresAt: "2099-01-07T10:00:00.000Z", ...changes }),
  grokHere: (changes) => ({ target: "xai-grok-build", endpoint: "http://127.0.0.1:14502/v1", clientCredential: KEY, ...changes }),
};

// The state of the private model, as the wizard server reports it.
export const modelStatus = (status, changes = {}) => ({ target: "n8n-local-model", managed: true, status, installId: "a".repeat(32), modelId: "qwen3:0.6b",
  modelDigest: status === "model-ready" ? "7".repeat(64) : null, endpoint: ENDPOINTS["n8n-local-model"](), networkName: "n8n_default", containerName: "relmio-local-model",
  resourceBudget: { contextTokens: 8192, memoryBytes: 2147483648, cpus: 2 }, operationId: null,
  progress: status === "downloading" ? { status, completed: 210e6, total: 522653767 } : null, reason: null, ...changes });

export const ATTEMPT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
// The ChatGPT accounts and sign-in of this computer. Change `chatgpt.accounts` to sign in, out or away.
export function chatgpt(accounts = [chatgptAccount()]) {
  const chatgpt = { accounts, oauth: { status: "idle" } };
  return Object.assign(chatgpt, { routes: {
    "GET /api/siwc/accounts": () => ({ accounts: chatgpt.accounts, pendingRegistrations: [], selectedRegistrationId: chatgpt.accounts[0]?.registrationId ?? null }),
    "GET /api/siwc/models": () => ({ account: chatgpt.accounts[0], models: [{ slug: "gpt-6-sol", display_name: "GPT-6 Sol" }, { slug: "gpt-6-luna", display_name: "GPT-6 Luna" }] }),
    "GET /api/oauth/status": () => chatgpt.oauth,
    "POST /api/oauth/cancel": () => { chatgpt.oauth = { status: "cancelled", attemptId: ATTEMPT }; return { cancelled: true }; },
  } });
}
