#!/usr/bin/env node
// CI checks for the one-click local n8n stack.
//   node scripts/local-stack-ci.mjs compose-config
//     Renders the stack files for private, Code Sandbox + SearXNG and ngrok setups and runs this
//     machine's `docker compose config` on them. Needs only the Docker CLI with Compose, so it also
//     runs on Windows runners, which cannot start Linux containers.
//   node scripts/local-stack-ci.mjs live
//     Linux only: installs the private stack with Code Sandbox through the real installer, checks
//     readiness, owner setup and sandbox execution, imports an add-on credential, then removes the stack.
//     Upgrades a separate private 0.25 stack from n8n 2.42.5, checks its owner, workflow, credential
//     and unchanged companion containers and networks, then removes the stack and retires the backup.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createAssistantSecrets } from "../src/domain/assistant-templates.js";
import {
  createLocalN8nStackInstallation,
  createLocalN8nStackPlan,
  LOCAL_N8N_STACK_REMOVE_CONFIRMATION,
  LOCAL_N8N_VERSION,
} from "../src/domain/local-n8n-stack.js";
import {
  getLocalN8nStackStatus,
  installLocalN8nStack,
  removeLocalN8nStack,
} from "../src/services/local-n8n-stack-installer.js";
import { importLocalStackN8nCredential, localStackCredentialId } from "../src/services/local-n8n-stack-credentials.js";
import {
  deleteLocalN8nStackBackup, reviewLocalN8nStackUpgrade, upgradeLocalN8nStack,
} from "../src/services/local-n8n-stack-upgrade.js";
import {
  createLocalN8nStackComposeFile,
  createLocalN8nStackEnv,
  createNgrokConfig,
  createNgrokTrafficPolicy,
  createSearxngSettings,
  renderStackCompose,
} from "../src/templates/local-n8n-stack/index.js";

const DOCKER_HOST = process.platform === "win32"
  ? "npipe:////./pipe/dockerDesktopLinuxEngine"
  : "unix:///var/run/docker.sock";

function docker(args, options = {}) {
  return execFileSync("docker", args, { encoding: "utf8", maxBuffer: 1 << 26, ...options });
}

async function composeConfig() {
  // `$` and `"` exercise the .env escaping that Compose must read back exactly.
  const ngrokAuthtoken = "ci$token_with$dollars\"and-quote";
  const cases = [
    { publicAccess: "none", assistantMode: "disabled" },
    { publicAccess: "none", assistantMode: "sandbox-with-searxng" },
    { publicAccess: "ngrok", assistantMode: "sandbox" },
  ];
  for (const setup of cases) {
    const ngrok = setup.publicAccess === "ngrok";
    const plan = createLocalN8nStackPlan({
      dockerHost: DOCKER_HOST, publicAccess: setup.publicAccess,
      ngrokHostname: ngrok ? "relmio-ci.ngrok-free.app" : null, n8nPort: 5679,
      timezone: "UTC", assistantMode: setup.assistantMode,
    });
    const installation = createLocalN8nStackInstallation({ plan, randomBytes });
    const secrets = ngrok
      ? { ngrokAuthtoken, basicAuthUsername: "relmio-ci", basicAuthPassword: "long-ci-password-$" }
      : undefined;
    const runtimeSecrets = {
      n8nEncryptionKey: randomBytes(32).toString("hex"),
      ...(setup.assistantMode === "disabled" ? {} : createAssistantSecrets({
        randomBytes, includeSearxng: setup.assistantMode === "sandbox-with-searxng",
      })),
    };
    const directory = await mkdtemp(join(tmpdir(), "relmio stack ci "));
    try {
      await mkdir(join(directory, ".runtime"));
      await writeFile(join(directory, ".env"), createLocalN8nStackEnv({ installation, secrets, runtimeSecrets }));
      await writeFile(join(directory, "docker-compose.yml"), createLocalN8nStackComposeFile({ installation }));
      if (ngrok) {
        await writeFile(join(directory, "ngrok.yml"), createNgrokConfig());
        await writeFile(join(directory, ".runtime", "traffic-policy.yml"),
          createNgrokTrafficPolicy({ username: secrets.basicAuthUsername, password: secrets.basicAuthPassword }));
      }
      if (setup.assistantMode === "sandbox-with-searxng") {
        await writeFile(join(directory, ".runtime", "searxng-settings.yml"), createSearxngSettings());
      }
      const config = JSON.parse(docker([
        "compose", "--project-name", installation.projectName, "--env-file", ".env",
        "--file", "docker-compose.yml", "config", "--format", "json",
      ], { cwd: directory }));
      const services = Object.keys(config.services).sort();
      if (Boolean(config.services.ngrok) !== ngrok) throw new Error(`ngrok service presence is wrong for ${setup.publicAccess}`);
      // `compose config` prints every `$` doubled so its output stays valid Compose; undo that before comparing.
      if (ngrok && config.services.ngrok.environment.NGROK_AUTHTOKEN.replaceAll("$$", "$") !== ngrokAuthtoken) {
        throw new Error("Compose did not read the escaped ngrok token back exactly.");
      }
      if (ngrok && config.services.ngrok.ports?.length) throw new Error("The ngrok agent API must not be published.");
      const n8nEnv = config.services.n8n.environment;
      if (!ngrok && (n8nEnv.N8N_HOST !== "localhost" || n8nEnv.N8N_SECURE_COOKIE !== "false")) {
        throw new Error("The private stack does not use the localhost n8n settings.");
      }
      const certs = config.services["relmio-sandbox-certs"];
      if (setup.assistantMode !== "disabled" && (certs?.entrypoint?.[0] !== "sh" || certs?.entrypoint?.[1] !== "-c")) {
        throw new Error("The Code Sandbox certificate job must override the image entrypoint.");
      }
      console.log(`compose config ok: ${setup.publicAccess} + ${setup.assistantMode} -> ${services.join(", ")}`);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

const LIVE_PORT = 5679;

const SANDBOX_READY_MS = 5 * 60_000;

function liveN8nRequest(fetchImpl) {
  const headers = { "content-type": "application/json", "browser-id": randomBytes(16).toString("hex") };
  const request = async (path, body, timeoutMs = 30_000) => {
    const response = await fetchImpl(`http://127.0.0.1:${LIVE_PORT}${path}`, {
      headers, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    if (response.status !== 200) throw new Error(`${path} returned HTTP ${response.status}.`);
    if (path === "/rest/owner/setup" || path === "/rest/login") {
      const cookie = response.headers.getSetCookie().find(value => value.startsWith("n8n-auth="));
      if (!cookie) throw new Error("n8n did not start an owner session.");
      headers.cookie = cookie.split(";", 1)[0];
    }
    try { return await response.json(); }
    catch { throw new Error(`${path} did not return JSON.`); }
  };

  return request;
}

export async function verifyLiveN8n(fetchImpl = fetch, { sandboxReadyMs = SANDBOX_READY_MS, retryMs = 5_000 } = {}) {
  const request = liveN8nRequest(fetchImpl);
  const readiness = await request("/healthz/readiness");
  if (readiness?.status !== "ok") throw new Error("n8n did not finish starting.");
  const email = "owner@example.test";
  const owner = await request("/rest/owner/setup", {
    email, firstName: "Relmio", lastName: "CI", password: `Ci9!${randomBytes(20).toString("hex")}`,
  });
  if (owner?.data?.email !== email || owner.data.role !== "global:owner") {
    throw new Error("n8n owner setup failed.");
  }
  const settings = await request("/rest/settings");
  if (settings?.data?.versionCli !== LOCAL_N8N_VERSION) throw new Error("Wrong n8n server version.");
  if (settings.data.userManagement?.showSetupOnFirstLoad !== false) {
    throw new Error("n8n still requires owner setup.");
  }
  const assistant = await request("/rest/assistant/settings");
  if (assistant?.data?.sandboxEnabled !== true || assistant.data.sandboxProvider !== "n8n-sandbox") {
    throw new Error("n8n Assistant does not have the local sandbox enabled.");
  }
  // n8n 2.50 starts a workspace, runs `printf ok`, checks its exit code and destroys it. A failed
  // command still returns HTTP 200, with n8n's own sanitized reason. The runner pulls its inner image
  // after the stack is healthy, so early attempts can fail until that is done.
  const deadline = Date.now() + sandboxReadyMs;
  for (;;) {
    const result = await request("/rest/assistant/settings/verify/sandbox", {}, Math.max(deadline - Date.now(), 1));
    if (result?.data?.ok === true) return;
    if (Date.now() + retryMs >= deadline) {
      const { failure, error } = result?.data ?? {};
      throw new Error(`n8n Assistant sandbox execution failed: ${JSON.stringify({ failure, error }).slice(0, 500)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
}

export async function verifyLiveUpgrade({ fetchImpl = fetch, preserved, credentialHash }) {
  const request = liveN8nRequest(fetchImpl);
  const { data: owner } = await request("/rest/login", preserved.login);
  const { data: settings } = await request("/rest/settings");
  if (owner?.email !== preserved.login.emailOrLdapLoginId || owner.role !== "global:owner" ||
      settings?.versionCli !== LOCAL_N8N_VERSION) throw new Error("The upgraded n8n owner or version did not match.");
  const { data: workflow } = await request(`/rest/workflows/${encodeURIComponent(preserved.workflow.id)}`);
  const { id, name, nodes, connections } = workflow ?? {};
  if (!isDeepStrictEqual({ id, name, nodes, connections }, preserved.workflow)) {
    throw new Error("The upgraded n8n workflow did not match.");
  }
  if (credentialHash(preserved.credentialId) !== preserved.credentialHash) {
    throw new Error("The upgraded n8n credential did not decrypt to the original data.");
  }
}

async function liveUpgrade() {
  const homeDirectory = await mkdtemp(join(tmpdir(), "relmio-upgrade-home-"));
  const root = join(homeDirectory, ".relmio");
  const directory = join(root, "local", "n8n-stack");
  const plan = createLocalN8nStackPlan({
    dockerHost: DOCKER_HOST, publicAccess: "none", ngrokHostname: null, n8nPort: LIVE_PORT,
    timezone: "UTC", assistantMode: "sandbox",
  });
  const installation = createLocalN8nStackInstallation({ plan, randomBytes });
  const { projectName, marker } = installation;
  const oldVersion = "2.42.5";
  const originalVolume = `${projectName}_n8n-data`;
  const n8n = `${projectName}-n8n-1`;
  const context = { homeDirectory };
  const compose = (...args) => docker(["compose", "--project-name", projectName, "--env-file", ".env",
    "--file", "docker-compose.yml", ...args], { cwd: directory, timeout: 10 * 60_000 });
  const rows = (args) => docker(args).trim().split("\n").filter(Boolean).sort();
  const inventory = () => ({
    containers: rows(["ps", "--all", "--no-trunc", "--format", "{{.Names}} {{.ID}} {{.State}}"])
      .filter(row => !row.startsWith(`${n8n} `)),
    networks: rows(["network", "ls", "--no-trunc", "--format", "{{.Name}} {{.ID}}"]),
  });
  const credentialHash = (id) => {
    try {
      const output = docker(["exec", n8n, "n8n", "export:credentials", `--id=${id}`, "--decrypted"],
        { stdio: ["ignore", "pipe", "pipe"] });
      const [record] = JSON.parse(output.match(/\[\s*\{[\s\S]*\}\s*\]/u)[0]);
      if (record.id !== id || typeof record.data?.apiKey !== "string") throw new Error();
      return createHash("sha256").update(JSON.stringify(record.data)).digest("hex");
    } catch { throw new Error("Could not verify the synthetic n8n credential."); }
  };
  try {
    for (const path of [root, join(root, "local"), directory, join(directory, ".runtime")]) {
      await mkdir(path, { mode: 0o700 });
    }
    for (const [path, contents] of [
      [join(root, ".managed-by-relmio-root.json"), JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" })],
      [join(directory, ".managed-by-relmio.json"), `${JSON.stringify(marker)}\n`],
      [join(directory, "docker-compose.yml"), renderStackCompose(marker,
        { template: "0.25", inspector: null, sourceSchema: 3, version: oldVersion })],
      [join(directory, ".env"), createLocalN8nStackEnv({ installation, runtimeSecrets: {
        n8nEncryptionKey: randomBytes(32).toString("hex"), ...createAssistantSecrets({ randomBytes, includeSearxng: false }),
      } })],
    ]) await writeFile(path, contents, { mode: 0o600 });
    compose("up", "-d", "--wait", "--wait-timeout", "360");
    const request = liveN8nRequest(fetch);
    const email = "owner@example.test";
    const password = `Ci9!${randomBytes(20).toString("hex")}`;
    await request("/rest/owner/setup", { email, password, firstName: "Relmio", lastName: "CI" });
    const { data: settings } = await request("/rest/settings");
    if (settings?.versionCli !== oldVersion) throw new Error("The upgrade fixture is not running n8n 2.42.5.");
    const { data: credential } = await request("/rest/credentials", {
      name: "Upgrade fixture", type: "openAiApi", data: { apiKey: randomBytes(20).toString("hex"), url: "http://example.invalid/v1" },
    });
    const node = (name, type, x) => ({ id: randomBytes(8).toString("hex"), name,
      type: `n8n-nodes-base.${type}`, typeVersion: 1, position: [x, 0], parameters: {} });
    const { data: created } = await request("/rest/workflows", {
      name: "Keep me", active: false, settings: {}, nodes: [node("Start", "manualTrigger", 0), node("Nothing", "noOp", 200)],
      connections: { Start: { main: [[{ node: "Nothing", type: "main", index: 0 }]] } },
    });
    const { data: { id, name, nodes, connections } } = await request(`/rest/workflows/${encodeURIComponent(created.id)}`);
    const preserved = { login: { emailOrLdapLoginId: email, password }, workflow: { id, name, nodes, connections },
      credentialId: credential.id, credentialHash: credentialHash(credential.id) };
    const before = inventory();
    const review = await reviewLocalN8nStackUpgrade(context);
    const result = await upgradeLocalN8nStack({ ...context, review, confirmed: true });
    if (result.outcome !== "updated") throw new Error("The legacy n8n stack did not upgrade.");
    await verifyLiveUpgrade({ preserved, credentialHash });
    if (!isDeepStrictEqual(before, inventory())) throw new Error("Other containers or networks changed during the upgrade.");
    await removeLocalN8nStack({ ...context, confirmation: LOCAL_N8N_STACK_REMOVE_CONFIRMATION });
    const volumes = () => rows(["volume", "ls", "--format", "{{.Name}}"]);
    if (!volumes().includes(originalVolume)) throw new Error("Stack removal did not preserve the original volume.");
    await deleteLocalN8nStackBackup({ ...context, operationId: result.operationId, confirmed: true });
    if (volumes().includes(originalVolume)) throw new Error("The original volume remained after backup deletion.");
    await rm(homeDirectory, { recursive: true, force: true });
    console.log(`upgrade ok: n8n ${oldVersion} to ${LOCAL_N8N_VERSION}; owner, workflow and credential kept; backup retired`);
  } catch {
    throw new Error(`Live upgrade check failed. Kept the fixture in ${homeDirectory} for inspection.`);
  }
}

async function readMarker(homeDirectory) {
  try {
    return JSON.parse(await readFile(join(homeDirectory, ".relmio", "local", "n8n-stack", ".managed-by-relmio.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function live() {
  if (process.platform !== "linux") throw new Error("The live stack check runs on Linux CI only.");
  const homeDirectory = await mkdtemp(join(tmpdir(), "relmio-stack-home-"));
  const plan = createLocalN8nStackPlan({
    dockerHost: DOCKER_HOST, publicAccess: "none", ngrokHostname: null, n8nPort: LIVE_PORT,
    timezone: "UTC", assistantMode: "sandbox",
  });
  let liveError = null;
  try {
    const result = await installLocalN8nStack({ plan, secrets: undefined, homeDirectory });
    console.log(`installed: ${result.localUrl}`);
    const status = await getLocalN8nStackStatus({ homeDirectory });
    if (status.state !== "healthy") throw new Error(`stack status is ${status.state}`);
    await verifyLiveN8n();
    console.log(`n8n ${LOCAL_N8N_VERSION} ready; owner setup and sandbox execution passed`);
    const marker = await readMarker(homeDirectory);
    const credential = await importLocalStackN8nCredential({
      marker, credential: { feature: "local-model", apiKey: "local-only" }, dockerHost: DOCKER_HOST, homeDirectory,
    });
    if (credential.state !== "created") throw new Error(`credential import ${credential.state}`);
    const again = await importLocalStackN8nCredential({
      marker, credential: { feature: "local-model", apiKey: "local-only" }, dockerHost: DOCKER_HOST, homeDirectory,
    });
    if (again.state !== "updated") throw new Error(`second import ${again.state}`);
    const id = localStackCredentialId(marker.installId, "local-model");
    const exported = docker(["exec", `${marker.projectName}-n8n-1`, "n8n", "export:credentials", `--id=${id}`]);
    if (!exported.includes(id) || !exported.includes("Relmio local model")) throw new Error("n8n does not list the imported credential.");
    console.log(`credential in n8n: ${id} Relmio local model`);
  } catch (error) {
    liveError = error;
  }
  // A marker left on disk means Docker resources may exist, even after a failed install.
  let cleanupError = null;
  try {
    const marker = await readMarker(homeDirectory);
    if (marker) {
      await removeLocalN8nStack({ confirmation: LOCAL_N8N_STACK_REMOVE_CONFIRMATION, homeDirectory });
      const left = docker(["ps", "--all", "--quiet", "--filter", "label=io.relmio.target=local-n8n-stack",
        "--filter", `label=com.docker.compose.project=${marker.projectName}`]).trim();
      if (left) throw new Error(`Stack ${marker.projectName} containers remained after removal.`);
      console.log("stack removed");
    }
    await rm(homeDirectory, { recursive: true, force: true });
  } catch (error) {
    cleanupError = error;
    console.error(`Kept ${homeDirectory} for inspection.`);
  }
  const errors = [liveError, cleanupError].filter(Boolean);
  if (errors.length) throw new AggregateError(errors, errors.map((error) => error.message).join(" | "));
}

if (import.meta.main) {
  const mode = process.argv[2];
  if (mode === "compose-config") await composeConfig();
  else if (mode === "live") {
    await live();
    await liveUpgrade();
  }
  else throw new Error("Usage: node scripts/local-stack-ci.mjs compose-config|live");
}
