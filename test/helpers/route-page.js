import { LOCAL_MODEL_CATALOG_REVISION } from "../../src/local-model/catalog.mjs";
import { LOCAL_MODEL_RUNTIME_IMAGE } from "../../src/local-model/runtime.js";
import { failure, openPage } from "./page-dom.js";

export { failure };

export const sshIdentity = Object.freeze({ host: "203.0.113.10", port: 22, fingerprint: `SHA256:${"a".repeat(43)}`, username: "root",
  authentication: "password", privilege: "root", loginUid: 0, effectiveUid: 0, scope: "vps", generation: 1 });

const installId = "a".repeat(32);
const INSTALL_ROOT = "/docker/n8n-openai-oauth";
const GIB = 1024 ** 3;
export const modelStatus = (state, more = {}) => ({ state, installId, modelId: "qwen3:0.6b", endpoint: "http://n8n-local-model:11434/v1", ...more });

// What the pages have in common, for tests that run on each of them: the controls of their server form and
// final screen, their two write paths, and the server's answers up to an install on a server without Relmio.
export const ROUTES = Object.freeze({
  "claude-vps": {
    flow: "claude", scan: "#scan-button", trust: "#trust-host", fingerprint: "fingerprint", connect: "#connect-button", container: "container",
    plan: "/api/vps/claude/plan", consent: "#confirm-action", apply: "/api/vps/claude/apply", install: "#apply-button",
    api: {
      "GET /api/vps/claude/status": { state: "absent", candidate: { version: "2.1.352", platform: "linux-x64", executableSha256: "a".repeat(64) } },
      "POST /api/vps/claude/auth-status": { loggedIn: false },
      "POST /api/vps/claude/plan": ({ action, models = ["claude-sonnet-5-6"] }) => ({ planId: "reviewed", plan: { action, models, network: "n8n_default", version: "2.1.352", arch: "amd64",
        executableSha256: "a".repeat(64), installDirectory: `${INSTALL_ROOT}/claude`, endpoint: "http://relmio-claude:14502/v1",
        operationLockPath: `${INSTALL_ROOT}/.claude-operation.lock`, restarts: 0, existingN8nChanges: [], publishedPorts: [] } }),
      "POST /api/vps/claude/apply": { state: "installed", installId, clientKey: "one-time-fixture-key" },
    },
    async review(page) {
      await page.press("#selection-continue");
      for (const box of page.document.querySelectorAll("[data-review]")) await page.press(box);
      await page.press("#prepare-button");
    },
  },
  "supergrok-vps": {
    flow: "supergrok", scan: "#scan-button", trust: "#trust-host", fingerprint: "fingerprint", connect: "#connect-button", container: "container",
    plan: "/api/vps/supergrok/plan", consent: "#confirm-action", apply: "/api/vps/supergrok/apply", install: "#apply-button",
    api: {
      "POST /api/vps/supergrok/status": { state: "absent" }, "POST /api/vps/supergrok/login-status": { state: "idle" },
      "POST /api/vps/supergrok/plan": ({ action, containerName, networkName }) => ({ action, containerName, networkName, planId: "reviewed",
        operationLockPath: `${INSTALL_ROOT}/.supergrok-operation.lock`,
        temporaryBuildStatePath: ["install", "sign-in", "sign-out"].includes(action) ? `${INSTALL_ROOT}/.supergrok-operation.lock/buildx` : null }),
      "POST /api/vps/supergrok/apply": { state: "healthy", installId, clientKey: "b".repeat(64) },
    },
    review: (page) => page.press("#selection-continue"),
  },
  "local-model-vps": {
    flow: "local-model", scan: "#scan", trust: "#trust", fingerprint: "fingerprint", connect: "#connect", container: "container",
    plan: "/api/vps/local-model/plan", consent: null, apply: "/api/vps/local-model/apply", install: "#apply",
    api: {
      "POST /api/vps/local-model/status": { state: "absent" }, "POST /api/vps/local-model/apply": modelStatus("downloading"),
      "POST /api/vps/local-model/operation-status": modelStatus("downloading", { operation: { state: "downloading", completedBytes: null, totalBytes: null } }),
      "POST /api/vps/local-model/plan": ({ action, containerName, networkName, modelId = "qwen3:0.6b" }) => ({
        planId: "reviewed", action, containerName, networkName, modelId, endpoint: "http://n8n-local-model:11434/v1",
        runtimeImage: LOCAL_MODEL_RUNTIME_IMAGE, catalogRevision: LOCAL_MODEL_CATALOG_REVISION, approvedModelDigest: `sha256:${"a".repeat(64)}`,
        memoryBytes: 2 * GIB, cpus: 2, contextTokens: 4_096, expectedDownloadBytes: 523_000_000, requiredDiskBytes: 2_000_000_000, reservedMemoryBytes: 1.5 * GIB,
        hostResources: { memoryBytes: 8 * GIB, cpus: 4, diskAvailableBytes: 50_000_000_000 }, installDirectory: `${INSTALL_ROOT}/local-model`,
        operationLockPath: `${INSTALL_ROOT}/.local-model-operation.lock`,
        temporaryBuildStatePath: action === "remove" ? null : `${INSTALL_ROOT}/.local-model-operation.lock/buildx`,
        sharedRootBootstrap: action === "install" ? { directory: INSTALL_ROOT, markerPath: `${INSTALL_ROOT}/.managed-by-relmio-root`, mayCreateDirectory: true,
          mayCreateMarker: true, directoryMode: "0700" } : null,
        publishedPorts: [], existingN8nChanges: [], existingN8nRestarts: 0, clearModelCache: action === "remove",
      }),
    },
    review: (page) => page.press("#selection-continue"),
  },
  assistant: {
    flow: "assistant", scan: "#fingerprint-button", trust: "#fingerprint-confirm", fingerprint: "fingerprint-value", connect: "#connect-button", container: "container-select",
    plan: "/api/assistant/plan", consent: "#install-confirm", apply: "/api/assistant/install", install: "#install-button",
    api: {
      "POST /api/networks": { networks: ["n8n_default"], recommended: "n8n_default", instanceAi: { status: "enabled" } },
      "POST /api/assistant/plan": ({ includeSearxng, rotateKey }) => ({ planId: "reviewed", networkId: "b".repeat(64), includeSearxng,
        action: "Install the sandbox", current: "Nothing is installed.", key: rotateKey ? "Replaced" : "Made new", search: "Added" }),
      "POST /api/assistant/install": ({ includeSearxng }) => ({ sandboxUrl: "http://relmio-ai-sandbox:8080", deploymentMode: "installed", includeSearxng,
        searxngUrl: "http://relmio-ai-searxng:8080", n8nSettings: { N8N_SANDBOX_SERVICE_API_KEY: "one-time-sandbox-key" } }),
    },
    review: (page) => page.press("#selection-continue"),
  },
});

// The setups that stay on the server: what their page calls them, their status once installed, and the
// controls that remove them.
export const INSTALLED = Object.freeze({
  "claude-vps": { name: "Claude", statusPath: "GET /api/vps/claude/status", remove: "[data-action=remove]", consent: "#confirm-action",
    status: { state: "installed", candidate: { version: "2.1.352", platform: "linux-x64", executableSha256: "a".repeat(64) }, loginCommand: "ssh -t root@203.0.113.10 sh login.sh",
      installation: { installId, network: "n8n_default", models: ["claude-sonnet-5-6"], expiresAt: "2027-01-01T00:00:00.000Z", approvalExpired: false, container: "running" } } },
  "supergrok-vps": { name: "Grok", statusPath: "POST /api/vps/supergrok/status", remove: "[data-action=remove]", consent: "#confirm-action",
    status: { state: "healthy", installId } },
  "local-model-vps": { name: "The model", statusPath: "POST /api/vps/local-model/status", remove: "#review-remove", consent: "#cache-confirm",
    status: modelStatus("model-ready") },
});

let leave = () => {};

// Opens a server setup page (/claude-vps, /supergrok-vps, /local-model-vps, /assistant) with its real script.
// Without other answers the wizard is signed in to a server with one n8n. Tests change `page.server.identity`
// and `page.routes` between presses to move that server on. `session: null` opens it without its wizard session.
export async function openRoute(name, { connected = true, api = {}, session } = {}) {
  // A new page has fresh modules in a browser. Here they are shared, so the earlier page clears its key first.
  leave();
  const server = { identity: connected ? sshIdentity : null };
  const guideErrors = [];
  globalThis.relmioGuide = { error: (error) => guideErrors.push(error), clearError() {} };
  const page = await openPage({
    html: `${name}.html`, script: `${name}.js`, path: `/${name}`, ...(session !== undefined && { session }),
    // The styles hide the step while an action runs, and the sign-in fields until the server is confirmed.
    covered: (node, { body }) => (node.id === "route-steps-content" && body.dataset.operationBusy === "true") ||
      (node.getAttribute("data-ssh-part") === "login" && node.closest("form").dataset.sshStage !== "login"),
    api: {
      "GET /api/ssh/capabilities": { agent: { status: "configured", transport: "unix" } },
      "GET /api/ssh/connection": () => server.identity ?? { connected: false },
      "GET /api/ssh/host-report": {},
      "POST /api/ssh/fingerprint": { fingerprint: sshIdentity.fingerprint },
      "POST /api/ssh/connect": () => {
        server.identity = sshIdentity;
        return { connected: true, identity: sshIdentity };
      },
      "POST /api/disconnect": () => { server.identity = null; return { disconnected: true }; },
      "POST /api/discover": { containers: [{ name: "n8n", image: "n8nio/n8n" }] },
      "POST /api/networks": { networks: ["n8n_default"], recommended: "n8n_default" },
      ...ROUTES[name].api, ...api,
    },
  });
  leave = () => page.window.call({ type: "pagehide" });
  const current = () => page.document.querySelector(".route-panel:not([hidden])");
  // Opens what is folded around a control, then presses it.
  const reach = async (node) => {
    const folded = node.closest("details");
    if (folded && !folded.open) await page.press(folded.querySelector("summary"));
    await page.press(node);
  };
  return Object.assign(page, {
    server, guideErrors, leave, reach,
    said: (id) => page.el(id).textContent.trim(),
    // The one step on screen, the text of its title, and the control that has the focus.
    panel: () => current().id,
    title: () => current().querySelector("h2").textContent,
    focused: () => page.document.activeElement.id,
    // What the page asked the server since the last look, without the connection checks.
    asked() {
      const paths = page.requests.map((request) => request.path).filter((path) => path.startsWith("/api/") && !/^\/api\/(?:ssh\/(?:connection|capabilities|host-report)|local\/project-meta)/u.test(path));
      page.requests.length = 0;
      return paths;
    },
    // The install of this page, from the n8n it found to the final press.
    async install() {
      const { review, consent, install } = ROUTES[name];
      await review(page);
      if (consent) await page.press(consent);
      await page.press(install);
    },
    // Relmio has ended: no request gets an answer any more.
    end() { globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); }; },
    // A management row, from wherever Manage is offered.
    async manage(selector) {
      if (page.panel() !== "manage-panel") await page.press("Manage");
      await reach(current().querySelector(selector));
    },
    managed: () => page.document.querySelectorAll("#manage-panel [data-action]").filter((button) => !button.hidden).map((button) => button.dataset.action),
    async again() {
      if (!current().querySelector("[data-check]")) await page.press("Manage");
      await reach(current().querySelector("[data-check]"));
    },
    // Another n8n or network, behind the fact's Change button.
    async change(id, value) {
      if (page.panel() !== "selection-panel") await page.manage("[data-panel=selection-panel]");
      if (page.el("n8n-choices").hidden) await page.press("[aria-controls=n8n-choices]");
      await page.type(id, value);
    },
    async disconnect() {
      if (page.panel() !== "selection-panel") await page.manage("[data-panel=selection-panel]");
      if (page.el("n8n-choices").hidden) await page.press("[aria-controls=n8n-choices]");
      await page.press("#disconnect-button");
    },
  });
}
