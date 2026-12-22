import assert from "node:assert/strict";
import test from "node:test";

import {
  PROVIDER_PROFILES,
  PROVIDER_TARGET_BINDINGS,
  getProviderProfile,
  getProviderTargetBinding,
  getRuntimeProviderProfile,
  privateBaseUrl,
} from "../src/domain/provider-lifecycle.js";
import { createComposeFile } from "../src/domain/templates.js";
import {
  createCodexChatComposeFile, createCodexComposeFile, createGrokBuildComposeFile, createLocalDeploymentPlan,
} from "../src/domain/local-endpoints.js";
import { createLocalN8nSidecarComposeFile, createLocalN8nSidecarPlan } from "../src/domain/local-n8n-sidecar.js";
import { createLocalN8nSuperGrokComposeFile, createLocalN8nSuperGrokPlan } from "../src/domain/local-n8n-supergrok.js";
import { createLocalN8nClaudePlan } from "../src/domain/local-n8n-claude.js";
import { createLocalN8nModelComposeFile, createLocalN8nModelPlan } from "../src/domain/local-n8n-model.js";
import { createLocalN8nAssistantPlan } from "../src/domain/local-n8n-assistant.js";
import { createAssistantInstallation } from "../src/domain/assistant.js";
import { createAssistantComposeFile } from "../src/domain/assistant-templates.js";
import { buildClaudeCompanionBundle } from "../src/claude/companion.js";

const INSTALL_ID = "d".repeat(32);
const TOKEN = "e".repeat(64);
const N8N = {
  dockerHost: "unix:///var/run/docker.sock", n8nContainerId: "a".repeat(64), n8nContainerName: "n8n",
  dockerNetworkId: "b".repeat(64), networkName: "n8n-net",
};
const AUTH_BINDING = {
  registrationId: "registration_fixture", clientId: "app_fixture", generation: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b",
  ownerHostId: "urn:uuid:6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4c", ownerRuntimeId: "local",
};
const MODEL_RESOURCES = { memoryBytes: 32 * 1024 ** 3, cpus: 8, diskAvailableBytes: 500 * 1024 ** 3 };
const SOURCES = new Set(["documented", "implemented", "observed"]);

test("every shipped connection has one complete record bound to a runtime profile", () => {
  assert.deepEqual(Object.keys(PROVIDER_TARGET_BINDINGS).sort(), [
    "codex-chat", "codex-chatgpt", "n8n-ai-assistant", "n8n-claude-oauth", "n8n-local-model",
    "n8n-openai-oauth", "n8n-supergrok-oauth", "xai-grok-build",
  ]);
  for (const [target, binding] of Object.entries(PROVIDER_TARGET_BINDINGS)) {
    assert.equal(getRuntimeProviderProfile(binding.profileId).availability, "implemented", target);
    assert.ok(binding.hosts.length > 0 && binding.hosts.every((host) => ["local", "vps"].includes(host)), target);
    assert.ok(["none", "loopback"].includes(binding.publish), target);
    // Loopback connections are reached on 127.0.0.1; n8n companions only by private Docker name.
    assert.equal(binding.address.host === "127.0.0.1", binding.publish === "loopback", target);
    assert.ok(Number.isInteger(binding.address.port) && binding.address.port > 0, target);
    assert.ok(binding.wireProtocols.length > 0, target);
    for (const field of ["label", "models", "signIn", "clientKey", "custody"]) {
      assert.equal(typeof binding[field], "string", `${target} ${field}`);
    }
    assert.equal(Object.isFrozen(binding.address), true, target);
  }
  assert.equal(privateBaseUrl("n8n-openai-oauth"), "http://n8n-openai-oauth:10531/v1");
  assert.equal(privateBaseUrl("n8n-supergrok-oauth"), "http://n8n-supergrok:14502/v1");
  assert.equal(privateBaseUrl("n8n-claude-oauth"), "http://relmio-claude:14502/v1");
  assert.equal(privateBaseUrl("n8n-local-model"), "http://n8n-local-model:11434/v1");
  for (const target of ["codex-chatgpt", "codex-chat", "xai-grok-build", "n8n-ai-assistant"]) {
    assert.throws(() => privateBaseUrl(target), /no private base URL/u, target);
  }
  assert.throws(() => getProviderTargetBinding("n8n-image-add-on"), /target is invalid/u);
});

test("capability facts are true, false or unknown, and only known facts name a source", () => {
  for (const profile of Object.values(PROVIDER_PROFILES)) {
    const facts = Object.entries(profile.capabilities);
    assert.equal(facts.length, 8, profile.id);
    for (const [name, { value, source }] of facts) {
      assert.ok([true, false, null].includes(value), `${profile.id} ${name}`);
      assert.equal(source === null, value === null, `${profile.id} ${name}`);
      if (value !== null) assert.ok(SOURCES.has(source), `${profile.id} ${name}`);
    }
  }
  const { capabilities: claude } = getProviderProfile("anthropic-claude");
  assert.deepEqual(claude.clientToolCalls, { value: false, source: "implemented" });
  assert.deepEqual(getProviderProfile("local-model").capabilities.clientToolCalls, { value: null, source: null });
  assert.equal(Object.values(getProviderProfile("google-gemini").capabilities).every(({ value }) => value === null), true);
});

test("guidance-only and reserved providers are refused at runtime with the plain reason", () => {
  for (const [profileId, availability, reason] of [
    ["anthropic-api-key", "guidance-only", /Anthropic credential/u],
    ["google-gemini-api-key", "guidance-only", /Google's terms do not allow a Google plan sign-in/u],
    ["google-gemini", "reserved", /offers no Google plan sign-in/u],
  ]) {
    const profile = getProviderProfile(profileId);
    assert.equal(profile.availability, availability);
    assert.equal(profile.adapter, null);
    assert.throws(() => getRuntimeProviderProfile(profileId), (error) =>
      error instanceof TypeError && /has no Relmio runtime/u.test(error.message) && reason.test(error.message));
  }
  const bound = new Set(Object.values(PROVIDER_TARGET_BINDINGS).map(({ profileId }) => profileId));
  assert.equal([...bound].some((id) => PROVIDER_PROFILES[id].availability !== "implemented"), false);
  const gemini = getProviderProfile("google-gemini-api-key").n8n;
  assert.equal(gemini.openAiCompatible.baseUrl, "https://generativelanguage.googleapis.com/v1beta/openai");
  assert.deepEqual(gemini.openAiCompatible.n8nLines, ["2.50", "3"]);
  for (const retired of ["openai-platform", "xai-inference", "openai-api"]) {
    assert.throws(() => getProviderProfile(retired), /profile is invalid/u);
  }
});

// The generators still spell these facts out; the registry must match what they write.
test("registry addresses, ports, health paths and publication match the generated files", async () => {
  const at = (target) => PROVIDER_TARGET_BINDINGS[target];
  const noPorts = (text, target) => assert.doesNotMatch(text, /^\s+ports:/mu, target);

  const sidecar = at("n8n-openai-oauth");
  for (const compose of [
    createComposeFile({ networkName: "n8n-net", registrationId: "registration_fixture", runtimeId: "vps_n8n", tokenSha256: TOKEN }),
    createLocalN8nSidecarComposeFile({ installId: INSTALL_ID, networkName: "n8n-net", registrationId: "registration_fixture", tokenSha256: TOKEN }),
  ]) {
    assert.match(compose, new RegExp(`aliases:\\n\\s+- ${sidecar.address.host}\\n`, "u"));
    assert.match(compose, new RegExp(`expose:\\n\\s+- "${sidecar.address.port}"\\n`, "u"));
    assert.ok(compose.includes(`http://127.0.0.1:${sidecar.address.port}${sidecar.healthPath}`));
    noPorts(compose, "n8n-openai-oauth");
  }

  const superGrok = at("n8n-supergrok-oauth");
  const superGrokCompose = createLocalN8nSuperGrokComposeFile({ installId: INSTALL_ID, networkName: "n8n-net", tokenSha256: TOKEN });
  assert.match(superGrokCompose, new RegExp(`aliases:\\n\\s+- ${superGrok.address.host}\\n`, "u"));
  assert.ok(superGrokCompose.includes(`RELMIO_GATEWAY_PRIVATE_HOST: "${superGrok.address.host}:${superGrok.address.port}"`));
  assert.ok(superGrokCompose.includes(`http://127.0.0.1:${superGrok.address.port}${superGrok.healthPath}`));
  noPorts(superGrokCompose, "n8n-supergrok-oauth");

  const claude = at("n8n-claude-oauth");
  const bundle = await buildClaudeCompanionBundle({
    network: "n8n-net", arch: "arm64", models: ["claude-haiku-5-5"], now: () => Date.parse("2026-12-01T00:00:00Z"), key: "k".repeat(43),
  });
  const file = (path) => bundle.files.find((entry) => entry.path === path).contents;
  assert.ok(file("compose.yml").includes(`aliases: [${claude.address.host}]`));
  assert.ok(file("Dockerfile").includes(`connect(${claude.address.port},'127.0.0.1')`));
  assert.deepEqual([bundle.launchConfig.companionHost, bundle.launchConfig.port], [claude.address.host, claude.address.port]);
  noPorts(file("compose.yml"), "n8n-claude-oauth");

  const model = at("n8n-local-model");
  const modelCompose = createLocalN8nModelComposeFile({ installId: INSTALL_ID, networkName: "n8n-net", modelId: "qwen3:0.6b", hostResources: MODEL_RESOURCES });
  assert.match(modelCompose, new RegExp(`aliases:\\n\\s+- ${model.address.host}\\n`, "u"));
  assert.ok(modelCompose.includes(`OLLAMA_HOST: "0.0.0.0:${model.address.port}"`));
  noPorts(modelCompose, "n8n-local-model");

  const sandbox = at("n8n-ai-assistant");
  let byte = 0;
  const installation = createAssistantInstallation({ randomBytes: (size) => Buffer.alloc(size, ++byte), includeSearxng: false });
  const assistantCompose = createAssistantComposeFile({ networkName: "n8n-net", installation });
  assert.ok(installation.sandboxAlias.startsWith(sandbox.address.host.split("<")[0]));
  assert.match(assistantCompose, new RegExp(`aliases:\\n\\s+- ${installation.sandboxAlias}\\n`, "u"));
  assert.ok(assistantCompose.includes(`http://localhost:${sandbox.address.port}${sandbox.healthPath}`));
  noPorts(assistantCompose, "n8n-ai-assistant");

  for (const [target, compose] of [
    ["codex-chatgpt", createCodexComposeFile({ port: 14500, tokenSha256: TOKEN, installId: INSTALL_ID, registrationId: "registration_fixture" })],
    ["codex-chat", createCodexChatComposeFile({ port: 14501, tokenSha256: TOKEN, installId: INSTALL_ID, registrationId: "registration_fixture" })],
    ["xai-grok-build", createGrokBuildComposeFile({ port: 24502, tokenSha256: TOKEN, installId: INSTALL_ID })],
  ]) {
    const { address, healthPath } = at(target);
    assert.match(compose, new RegExp(`ports:\\n\\s+- "${address.host}:\\d+:${address.port}"\\n`, "u"), target);
    assert.ok(compose.includes(`http://127.0.0.1:${address.port}${healthPath}`), target);
  }
});

test("plans report the registry's label, protocol, upstream auth and address", () => {
  const sidecar = createLocalN8nSidecarPlan({ ...N8N, authBinding: AUTH_BINDING });
  assert.deepEqual([sidecar.endpoint, sidecar.protocol, sidecar.upstreamAuth],
    [privateBaseUrl("n8n-openai-oauth"), "openai-v1", "chatgpt-oauth"]);
  for (const [target, plan] of [
    ["n8n-supergrok-oauth", createLocalN8nSuperGrokPlan(N8N)],
    ["n8n-claude-oauth", createLocalN8nClaudePlan({ ...N8N, arch: "amd64" })],
    ["n8n-local-model", createLocalN8nModelPlan({ ...N8N, modelId: "qwen3:0.6b", hostResources: MODEL_RESOURCES })],
  ]) {
    const binding = PROVIDER_TARGET_BINDINGS[target];
    assert.deepEqual([plan.label, plan.protocol, plan.upstreamAuth, plan.endpoint],
      [binding.label, binding.protocol, binding.upstreamAuth, privateBaseUrl(target)], target);
  }
  assert.equal(createLocalN8nModelPlan({ ...N8N, modelId: "qwen3:0.6b", hostResources: MODEL_RESOURCES }).apiKeyPlaceholder,
    PROVIDER_TARGET_BINDINGS["n8n-local-model"].apiKeyPlaceholder);
  assert.equal(createLocalN8nAssistantPlan({ ...N8N, includeSearxng: false }).protocol,
    PROVIDER_TARGET_BINDINGS["n8n-ai-assistant"].protocol);
  const codex = createLocalDeploymentPlan({ target: "codex-chatgpt", port: 14500, authBinding: AUTH_BINDING });
  assert.deepEqual([codex.label, codex.protocol], ["Codex with ChatGPT", "codex-app-server-json-rpc"]);
});
