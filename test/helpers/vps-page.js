import { openPage } from "./page-dom.js";
import { siwcAccount, siwcInstallResult } from "./siwc-wizard.js";

// The server setup page against a fake wizard API that keeps one server: its connection, its n8n, what
// Relmio installed there, and the ChatGPT accounts on this computer. Tests change `page.server` between
// presses to move that server on.

export const FINGERPRINT = `SHA256:${"a".repeat(43)}`;
export const ATTEMPT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
export const destination = Object.freeze({ n8nContainerId: "a".repeat(64), networkId: "b".repeat(64) });
export const installedAccount = Object.freeze({ ...siwcAccount, registrationId: "installed_registration_1",
  label: "Installed", email: "owner@example.test", ownerRuntimeId: "vps_n8n" });
export const newAccount = Object.freeze({ ...siwcAccount, registrationId: "fresh_registration_2", email: "new@example.test" });

export const container = (name, more = {}) => ({ id: "a".repeat(64), name, image: "n8nio/n8n:2.50.9", state: "running", roleHint: "main", ...more });
export const owned = (account = {}, more = {}) => ({ state: "owned", registrationId: installedAccount.registrationId,
  account: { ...installedAccount, ...account }, runtimeUpdateAvailable: false, ...more });
export const stopped = Object.freeze({ state: "stopped", registrationId: installedAccount.registrationId });

export async function openVps({ accounts = [siwcAccount], selected = accounts[0]?.registrationId ?? null, pending = [],
  installed = { state: "absent" }, containers = [container("n8n", { recommended: true })], networks = ["n8n_default", "proxy"],
  api = {}, intent = null, session } = {}) {
  const server = {
    accounts, selected, pending, installed, containers, networks,
    // What the ChatGPT tab signs in to, and what a stopped connection turns out to hold.
    signsIn: newAccount, stoppedAccount: { ...installedAccount }, oauth: { status: "idle" },
    connected: null, generation: 0, plan: {}, result: {},
  };
  const account = () => server.accounts.find(({ registrationId }) => registrationId === server.selected);
  // Every change gives an account a new generation.
  const change = (changes) => {
    server.accounts = server.accounts.map((item) => item === account() ? { ...item, ...changes, generation: `changed_generation_${++server.generation}` } : item);
    return {};
  };
  const signIn = ({ launchMode }, finish) => {
    server.oauth = { status: "success", attemptId: ATTEMPT_ID };
    server.finish = finish;
    return { launchMode, attemptId: ATTEMPT_ID };
  };
  const page = await openPage({
    html: "index.html", script: "app.js", path: "/", intent, session,
    // The styles hide the step while an action runs, what the server form's other stages ask, and the
    // promise beside the steps once nothing is left to approve.
    covered(node, { body }) {
      const stage = () => node.closest("form").dataset.sshStage;
      if (node.id === "setup-steps") return body.dataset.operationBusy === "true";
      if (node.id === "host-hint") return stage() !== "address";
      if (["fingerprint-hint", "fingerprint-help"].includes(node.id)) return stage() === "login";
      if (node.classList.contains("setup-rail-note")) return body.dataset.currentStep === "5";
      return node.getAttribute("data-ssh-part") === "login" && stage() !== "login";
    },
    api: {
      "GET /api/ssh/capabilities": { agent: { status: "configured", transport: "unix" } },
      "GET /api/ssh/connection": () => server.connected ?? { connected: false },
      "GET /api/ssh/host-report": {},
      "POST /api/ssh/fingerprint": { fingerprint: FINGERPRINT },
      "POST /api/ssh/connect": ({ host, port, username, useAgent, expectedFingerprint }) => {
        server.connected = { host, port, username, fingerprint: expectedFingerprint, authentication: useAgent ? "agent" : "password",
          privilege: "root", loginUid: 0, effectiveUid: 0, scope: "vps", generation: ++server.generation };
        return { connected: true, identity: server.connected };
      },
      "POST /api/disconnect": () => { server.connected = null; return { disconnected: true }; },
      "POST /api/discover": () => ({ containers: server.containers }),
      "POST /api/networks": () => ({ networks: server.networks, recommended: server.networks[0] }),
      "POST /api/siwc/vps/status": async (body) => {
        const status = await (typeof server.installed === "function" ? server.installed(body) : server.installed);
        if (status instanceof Error) throw status;
        return { destination, ...status };
      },
      "POST /api/siwc/vps/images/status": { state: "off", targetId: "image_target_1" },
      "POST /api/siwc/vps/models/status": { state: "unavailable" },
      "POST /api/siwc/vps/inspect-stopped": () => ({ account: server.stoppedAccount }),
      "POST /api/siwc/vps/manage": ({ action }) => {
        const running = action === "enable-plan";
        const next = { ...(server.installed.account ?? server.stoppedAccount), planEnabled: running,
          session: action === "sign-out" ? "signed-out" : "connected", generation: `${action}_generation` };
        server.stoppedAccount = next;
        server.installed = running ? owned(next) : { ...stopped, rebuilt: server.installed.rebuilt };
        return { account: next, runtimeStopped: !running, revocation: action === "sign-out" ? "confirmed" : "not-applicable" };
      },
      "POST /api/siwc/vps/refresh": (body) => signIn(body, () => { server.installed = owned(); }),
      "POST /api/siwc/vps/runtime-update/review": { reviewId: "update_review_1", rebuildRequired: true, changedFiles: ["server.js"],
        imageId: "image_1", containerId: "container_1" },
      // As on the server, one that was paused or signed out stays stopped.
      "POST /api/siwc/vps/runtime-update/apply": () => {
        const known = server.installed.account ?? server.stoppedAccount;
        const runs = known.planEnabled && known.session !== "signed-out";
        server.installed = runs ? owned() : stopped;
        return { account: runs ? installedAccount : known, runtimeState: runs ? "running" : "stopped" };
      },
      "GET /api/siwc/accounts": () => ({ accounts: server.accounts, pendingRegistrations: server.pending, selectedRegistrationId: server.selected }),
      "GET /api/siwc/models": () => ({ account: account(), models: [{ slug: "listed-model", display_name: "Listed model" }] }),
      "POST /api/siwc/select": ({ registrationId }) => { server.selected = registrationId; return {}; },
      "POST /api/siwc/plan": ({ enabled }) => change({ planEnabled: enabled }),
      "POST /api/siwc/logout": () => {
        change({ session: "signed-out", planEnabled: false });
        return { revocation: "confirmed" };
      },
      "POST /api/siwc/ack": () => change({ needsPlanWelcome: false }),
      "GET /api/oauth/status": () => {
        if (server.oauth.status === "success") server.finish?.();
        return server.oauth;
      },
      "POST /api/oauth/login": (body) => signIn(body, () => {
        const { signsIn } = server;
        server.accounts = [...server.accounts.filter(({ registrationId }) => registrationId !== signsIn.registrationId), signsIn];
        server.selected = signsIn.registrationId;
      }),
      "POST /api/oauth/cancel": ({ attemptId }) => {
        server.oauth = { status: "cancelled", attemptId };
        return server.oauth;
      },
      "POST /api/plan": (body) => ({ ...body, ...destination, planId: "plan_fixture_1", account: account(), endpointHostname: "n8n-openai-oauth",
        operationLockPath: "/docker/n8n-openai-oauth/.openai-oauth-operation.lock",
        temporaryBuildStatePath: "/docker/n8n-openai-oauth/.openai-oauth-operation.lock/buildx", ...server.plan }),
      "POST /api/install": () => {
        if (!["pending"].includes(server.result.images?.state)) server.connected = null;
        return siwcInstallResult(server.result);
      },
      ...api,
    },
  });
  const dialog = page.el("siwc-refresh");
  const current = () => page.document.querySelector("[data-view]:not([hidden])");
  // The one button that leads on, as a person sees it.
  const lead = () => {
    const leads = page.document.querySelectorAll("#setup-steps .rm-button--primary").filter((button) => button.checkVisibility());
    if (leads.length > 1) throw new Error(`Several main buttons: ${leads.map((button) => button.textContent).join(", ")}`);
    return leads[0] ?? null;
  };
  return Object.assign(page, {
    server, dialog,
    view: () => current().dataset.view,
    step: () => page.document.body.dataset.currentStep,
    title: () => current().querySelector("h2").textContent,
    focused: () => page.document.activeElement.id,
    error: () => page.el("global-error").hidden ? "" : page.el("global-error-text").textContent,
    main: () => lead()?.textContent.trim() ?? null,
    go: () => page.press(lead()),
    // The two buttons of the dialog that asks before a change.
    confirm: () => page.press(dialog.querySelector(".rm-button--primary")),
    cancel: () => page.press(dialog.querySelectorAll("button").at(-1)),
    async identify(host = "203.0.113.10") {
      await page.type("host", host);
      await page.go();
    },
    async connect(host) {
      await page.identify(host);
      await page.press("#fingerprint-confirm");
      await page.type("password", "fixture-password-for-this-server");
      await page.go();
    },
    // From the first question to what Relmio found on the server.
    async reach(host) {
      await page.press("[data-where=server]");
      await page.press("[data-ai=chatgpt]");
      await page.connect(host);
    },
    // On to the approval, with an account that is ready.
    async review() {
      await page.reach();
      await page.go();
      await page.go();
    },
  });
}
