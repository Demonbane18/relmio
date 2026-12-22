import { randomBytes as cryptoRandomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import {
  ASSISTANT_ABSENT_COMMAND,
  ASSISTANT_MARKER_PATH,
  ASSISTANT_PRECHECK_COMMAND,
  ASSISTANT_ROOT,
  ASSISTANT_ROOT_MARKER_PATH,
  assertAssistantOnlyCommands,
  assistantUpdateMode,
  createAssistantAliasCommand,
  createAssistantFileCommands,
  createAssistantDeploymentCommands,
  createAssistantExactResourceAttestationCommands,
  createAssistantInstallation,
  createAssistantNetworkCollisionCommand,
  createAssistantOwnershipAttestationCommands,
  createAssistantVerificationCommands,
  getAssistantContainerNames,
  getAssistantManagedResourceNames,
  getAssistantServiceNames,
  parseAssistantPrecheck,
  parseAssistantNetwork,
  serializeAssistantMarker,
  validateAssistantSearxngSelection,
} from "../domain/assistant.js";
import { SHARED_ROOT_COMMAND, SHARED_ROOT_MARKER_CONTENT } from "../domain/safety.js";
import { VPS_OPERATION_LOCKS } from "../domain/vps-build-state.js";
import { withVpsOperationLock } from "./vps-operation-lock.js";
import {
  ASSISTANT_COMPANION_IMAGES,
  createAssistantComposeFile,
  createAssistantComposeGuard,
  createAssistantEnv,
  createAssistantSecret,
  createAssistantSecrets,
  createSearxngSettings,
} from "../domain/assistant-templates.js";

function createN8nSettings({ installation, secrets }) {
  const settings = {
    N8N_INSTANCE_AI_SANDBOX_ENABLED: "true",
    N8N_INSTANCE_AI_SANDBOX_PROVIDER: "n8n-sandbox",
    N8N_INSTANCE_AI_SANDBOX_IMAGE: ASSISTANT_COMPANION_IMAGES.sandbox,
    N8N_SANDBOX_SERVICE_URL: `http://${installation.sandboxAlias}:8080`,
    ...(secrets
      ? { N8N_SANDBOX_SERVICE_API_KEY: secrets.sandboxApiKey }
      : {}),
  };
  if (installation.includeSearxng) {
    settings.N8N_INSTANCE_AI_SEARXNG_URL =
      `http://${installation.searxngAlias}:8080`;
  }
  return settings;
}

function getExpectedRunningServices(installation) {
  return new Set(
    getAssistantServiceNames(installation).filter(
      (service) => service !== "relmio-sandbox-certs",
    ),
  );
}

function parseJsonLines(output, label) {
  if (typeof output !== "string" || output.trim() === "") {
    throw new Error(label + " could not be verified.");
  }
  try {
    const parsed = JSON.parse(output);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    try {
      return output.trim().split("\n").map((line) => JSON.parse(line));
    } catch {
      throw new Error(label + " could not be verified.");
    }
  }
}

function parseSandboxHealth(output) {
  const values = parseJsonLines(output, "The sandbox API health");
  if (values.length !== 1 || values[0]?.status !== "ok") {
    throw new Error("The sandbox API health could not be verified.");
  }
}

function verifyRunningServices(output, installation) {
  if (typeof output !== "string") {
    throw new Error("The companion service status could not be verified.");
  }
  const expectedRunningServices = getExpectedRunningServices(installation);
  const running = new Set(output.split("\n").map((value) => value.trim()).filter(Boolean));
  if (
    running.size !== expectedRunningServices.size ||
    [...expectedRunningServices].some((service) => !running.has(service))
  ) {
    throw new Error("The expected AI Assistant companion services are not running.");
  }
}

function hasPublishedHostPort(output, installation) {
  const services = parseJsonLines(output, "The published-port state");
  const expectedRunningServices = getExpectedRunningServices(installation);
  if (services.length !== expectedRunningServices.size) {
    throw new Error("The published-port state could not be verified.");
  }
  const seen = new Set();
  for (const service of services) {
    if (
      !service ||
      typeof service.Service !== "string" ||
      !expectedRunningServices.has(service.Service) ||
      seen.has(service.Service) ||
      (service.Publishers !== null && !Array.isArray(service.Publishers))
    ) {
      throw new Error("The published-port state could not be verified.");
    }
    seen.add(service.Service);
    for (const publisher of service.Publishers ?? []) {
      if (
        !publisher ||
        !Number.isInteger(publisher.PublishedPort) ||
        publisher.PublishedPort < 0 ||
        typeof publisher.URL !== "string"
      ) {
        throw new Error("The published-port state could not be verified.");
      }
      if (publisher.PublishedPort > 0 || publisher.URL.trim() !== "") {
        return true;
      }
    }
  }
  return false;
}

async function runOrThrow(remote, command, label, options) {
  const result = await remote.exec(command, options);
  if (result.code !== 0) {
    throw new Error(label + " failed. The existing n8n deployment was not changed.");
  }
  return result;
}

function attestOutput(output, installation, label) {
  if (typeof output !== "string" || output.length > 16 * 1024) {
    throw new Error("The AI Assistant " + label + " ownership could not be verified.");
  }
  let count = 0;
  for (const line of output.split("\n").map((value) => value.trim()).filter(Boolean)) {
    if (line !== installation.installId + "|true") {
      throw new Error("The AI Assistant " + label + " ownership could not be verified.");
    }
    count += 1;
  }
  return count;
}

function attestExactResourceOutput(
  output,
  installation,
  label,
  policy,
  { legacyOwnedContainerCount = 0 } = {},
) {
  if (typeof output !== "string" || output.length > 16 * 1024) {
    throw new Error("The AI Assistant exact " + label + " ownership could not be verified.");
  }
  const names = getAssistantManagedResourceNames(installation);
  const expectedNames = new Set(
    label === "containers" ? names.containers : [names[label]],
  );
  const seen = new Set();
  const enablingSearxng = policy === "enable-searxng";
  const searxngContainer = getAssistantContainerNames(installation).searxng;
  for (const line of output.split("\n").map((value) => value.trim()).filter(Boolean)) {
    const [name, installId, managed, ...extra] = line.split("|");
    if (
      extra.length > 0 ||
      !expectedNames.has(name) ||
      seen.has(name) ||
      typeof installId !== "string" ||
      typeof managed !== "string"
    ) {
      throw new Error("The AI Assistant exact " + label + " ownership could not be verified.");
    }
    seen.add(name);
    if (policy === "absent") {
      throw new Error("A predictable AI Assistant " + label + " resource name is already occupied.");
    }
    if (enablingSearxng && label === "containers" && name === searxngContainer) {
      throw new Error("The optional AI Assistant SearXNG container is already occupied.");
    }
    if (installId !== installation.installId || managed !== "true") {
      throw new Error("The AI Assistant exact " + label + " ownership could not be verified.");
    }
  }
  if (enablingSearxng || policy === "existing") {
    const requiredOwnedNames = label === "containers"
      ? names.containers.filter((name) => !enablingSearxng || name !== searxngContainer)
      : [names[label]];
    // Search can have the short name even when the original sandbox still has legacy names.
    if (label === "containers" && legacyOwnedContainerCount === requiredOwnedNames.length &&
        (seen.size === 0 || (seen.size === 1 && seen.has(searxngContainer)))) return;
    if (requiredOwnedNames.some((name) => !seen.has(name))) {
      throw new Error("The AI Assistant exact " + label + " ownership could not be verified.");
    }
  }
}

async function attestAssistantOwnership(remote, installation, { exactResourcePolicy = "owned" } = {}) {
  const commands = createAssistantOwnershipAttestationCommands({ installation });
  const ownershipCounts = {};
  for (const [label, command] of Object.entries(commands)) {
    const result = await remote.exec(command);
    if (result.code !== 0) {
      throw new Error("The AI Assistant " + label + " ownership could not be verified.");
    }
    ownershipCounts[label] = attestOutput(result.stdout, installation, label);
  }
  const exactCommands = createAssistantExactResourceAttestationCommands({ installation });
  for (const [label, command] of Object.entries(exactCommands)) {
    const result = await remote.exec(command);
    if (result.code !== 0) {
      throw new Error("The AI Assistant exact " + label + " ownership could not be verified.");
    }
    attestExactResourceOutput(result.stdout, installation, label, exactResourcePolicy, {
      legacyOwnedContainerCount: ownershipCounts.containers,
    });
  }
}

function parseNetworkAliases(output, installation, containers, previous) {
  if (typeof output !== "string" || output.length > 64 * 1024) {
    throw new Error("The selected network alias state could not be verified.");
  }
  const requestedAliases = new Set([
    installation.sandboxAlias,
    ...(installation.includeSearxng ? [installation.searxngAlias] : []),
  ]);
  const required = new Set(previous
    ? [previous.sandboxAlias, ...(previous.includeSearxng ? [previous.searxngAlias] : [])] : []);
  for (const line of output.split("\n").map((value) => value.trim()).filter(Boolean)) {
    const [containerId, installId, aliases, ...extra] = line.split("|");
    if (
      extra.length > 0 ||
      !containers.delete(containerId) ||
      typeof installId !== "string" ||
      typeof aliases !== "string"
    ) {
      throw new Error("The selected network alias state could not be verified.");
    }
    for (const alias of aliases.split(",")) {
      if (!requestedAliases.has(alias)) continue;
      if (installId !== installation.installId || !required.delete(alias)) {
        throw new Error("A requested AI Assistant network alias is already occupied.");
      }
    }
  }
  if (containers.size) throw new Error("The selected network alias state could not be verified.");
  if (required.size) {
    throw new Error("The existing Assistant is not on this network. Choose the network used by the running companion and review again.");
  }
}

async function inspectTarget({ remote, networkName, containerName, includeSearxng, rotateKey = false }, { review = false } = {}) {
  validateAssistantSearxngSelection(includeSearxng);
  const precheck = await remote.exec(ASSISTANT_PRECHECK_COMMAND);
  if (precheck.code === 42) {
    throw new Error("The AI Assistant directory or shared root already exists and is unmanaged. Nothing was overwritten.");
  }
  if (precheck.code === 43) {
    throw new Error("The AI Assistant directory or shared root is unsafe or symlinked. Nothing was overwritten.");
  }
  if (precheck.code !== 0) {
    throw new Error("The VPS AI Assistant install-directory check failed.");
  }

  const { installation: previousInstallation } = parseAssistantPrecheck(precheck.stdout);
  // An unchecked add-on cannot remove an installed service. Review the
  // effective selection, then require that exact selection at confirmation.
  if (review && previousInstallation?.includeSearxng) includeSearxng = true;
  const updateMode = assistantUpdateMode(previousInstallation, includeSearxng, rotateKey);
  const result = await runOrThrow(remote, createAssistantNetworkCollisionCommand({ networkName }), "Network alias state check");
  const { networkId, containers } = parseAssistantNetwork(result.stdout, networkName);
  let n8nContainerId;
  for (const [id, name] of containers) {
    if (name !== containerName) continue;
    if (n8nContainerId) throw new Error("The n8n network member is ambiguous. Review a fresh Assistant plan.");
    n8nContainerId = id;
  }
  if (!n8nContainerId) throw new Error("The n8n network changed. Review a fresh Assistant plan.");
  return {
    target: { networkName, containerName, networkId, n8nContainerId,
      previousInstallation, includeSearxng, rotateKey, updateMode },
    containers,
  };
}

function resourcePolicy({ previousInstallation, includeSearxng }) {
  if (!previousInstallation) return "absent";
  return !previousInstallation.includeSearxng && includeSearxng ? "enable-searxng" : "existing";
}

async function verifyTarget(remote, { target, containers }, installation) {
  const { previousInstallation, networkName } = target;
  const containerIds = [...containers.keys()];
  const command = createAssistantAliasCommand(networkName, containerIds);
  assertAssistantOnlyCommands({ commands: [command], installation, networkName, containerIds });
  const aliases = await runOrThrow(remote, command, "The network alias check");
  parseNetworkAliases(aliases.stdout, installation, containers, previousInstallation);
  await attestAssistantOwnership(remote, installation, { exactResourcePolicy: resourcePolicy(target) });
  if (previousInstallation) {
    const files = createAssistantFileCommands({ ...target, installation });
    if ((await remote.exec(files.check)).code !== 0) {
      throw new Error("An administrator must check the existing Assistant files and any .previous backup before you review again.");
    }
    await runOrThrow(remote, createAssistantComposeGuard({ installation: previousInstallation, networkName }),
      "The existing Assistant Compose file or network check");
  }
}

export async function reviewAssistant(input) {
  const snapshot = await inspectTarget(input, { review: true });
  const { previousInstallation, includeSearxng } = snapshot.target;
  if (previousInstallation) {
    await verifyTarget(input.remote, snapshot, { ...previousInstallation, includeSearxng });
  }
  return snapshot.target;
}

async function verifyCompanion(remote, installation, commands) {
  parseSandboxHealth((await runOrThrow(remote, commands.health, "Sandbox API health check")).stdout);
  const running = await runOrThrow(remote, commands.runningServices, "AI Assistant companion status check");
  verifyRunningServices(running.stdout, installation);
  const publication = await runOrThrow(remote, commands.publicationState, "The published-port safety check");
  if (hasPublishedHostPort(publication.stdout, installation)) {
    throw new Error("Safety check failed: the AI Assistant companion unexpectedly published a host port.");
  }
}

function reportFailure(error, message, cause) {
  if (cause?.remoteOutcomeUnknown) error.remoteOutcomeUnknown = true;
  if (cause?.timedOut) error.timedOut = true;
  error.message += " " + message;
  error.safeMessage = message;
  throw error;
}

async function recoverAssistant({ remote, target, installation, files, verification, started, error }) {
  const previous = target.previousInstallation;
  const addedSearch = resourcePolicy(target) === "enable-searxng";
  if (error.remoteOutcomeUnknown) {
    reportFailure(error, previous
      ? "Assistant update uncertain. The .previous backup remains. An administrator must check the files and services before retrying."
      : "Assistant setup uncertain. An administrator must inspect the files and services before retrying.");
  }
  if (started) {
    try {
      await attestAssistantOwnership(remote, installation);
    } catch (cause) {
      reportFailure(error, previous
        ? "Assistant ownership changed. No cleanup ran. An administrator must check the services and restore the files from .previous."
        : "Assistant ownership could not be confirmed. No cleanup ran. An administrator must inspect the new project.", cause);
    }
  }
  if (!previous) {
    try {
      if (started) await runOrThrow(remote, verification.cleanup, "Companion removal");
      await runOrThrow(remote, files.remove, "New companion file removal");
    } catch (cause) {
      reportFailure(error, "Automatic cleanup could not be confirmed. Do not use the companion until an administrator checks the new project and files.", cause);
    }
    error.message += " The new Assistant setup was removed.";
    throw error;
  }

  if (started && addedSearch) {
    try {
      await runOrThrow(remote, verification.cleanup, "SearXNG removal");
    } catch (cause) {
      reportFailure(error, "Automatic optional SearXNG cleanup could not be confirmed. An administrator must check the search service and restore the files from .previous.", cause);
    }
  }
  try {
    await runOrThrow(remote, files.restore, "Previous file restore");
  } catch (cause) {
    reportFailure(error, "Assistant files may be partly updated. An administrator must restore the files from .previous and check the companion before use.", cause);
  }
  try {
    await runOrThrow(remote, createAssistantComposeGuard({ installation: previous, networkName: target.networkName }),
      "Restored Assistant Compose file check");
  } catch (cause) {
    reportFailure(error, "The restored Assistant file failed verification. Relmio did not start it. An administrator must check .previous, the image versions and running services before use.", cause);
  }
  try {
    if (started && target.updateMode !== "enable-searxng") {
      const commands = createAssistantDeploymentCommands({ installation: previous, startupScope: "update" });
      await runOrThrow(remote, commands[6], "Previous Compose validation");
      await runOrThrow(remote, commands[7], "Previous companion startup");
    }
    await verifyCompanion(remote, previous, createAssistantVerificationCommands({ installation: previous, cleanupScope: "none" }));
  } catch (cause) {
    reportFailure(error, started && addedSearch
      ? "The optional SearXNG service was removed. Previous files restored. The existing sandbox remains unverified. Do not use it. An administrator must check the services and .previous."
      : "Previous files restored. Relmio could not verify the running companion. Keep .previous. An administrator must check the Assistant services before use.", cause);
  }
  try {
    await runOrThrow(remote, files.discard, "Backup removal");
  } catch (cause) {
    reportFailure(error, "The previous Assistant is running again. An administrator must check for leftover files in .previous before retrying.", cause);
  }
  reportFailure(error, "Update failed. Relmio restored the previous Assistant files and verified the running services. Keep the key saved in n8n.");
}

async function deployAssistant(remote, target, installation, randomBytes) {
  const { networkName, previousInstallation, updateMode, rotateKey } = target;
  const startupScope = updateMode === "enable-searxng" ? "searxng" : previousInstallation ? "update" : "all";
  const cleanupScope = resourcePolicy(target) === "enable-searxng" ? "searxng" : previousInstallation ? "none" : "project";
  const commands = createAssistantDeploymentCommands({ installation, startupScope });
  const verification = createAssistantVerificationCommands({ installation, cleanupScope });
  const files = createAssistantFileCommands({ ...target, installation });
  assertAssistantOnlyCommands({
    commands: [...commands, ...Object.values(verification), ...Object.values(files)],
    installation, networkName, startupScope, cleanupScope, previousInstallation, rotateKey,
  });
  const compose = createAssistantComposeFile({ networkName, installation });
  const secrets = !previousInstallation
    ? createAssistantSecrets({ randomBytes, includeSearxng: installation.includeSearxng })
    : rotateKey ? { sandboxApiKey: createAssistantSecret(randomBytes) } : null;

  await runOrThrow(remote, commands[1], "AI Assistant folder ownership check");
  if (previousInstallation) {
    try {
      await runOrThrow(remote, files.backup, "Assistant backup");
    } catch (error) {
      reportFailure(error, "Backup failed. The previous Assistant files are unchanged. An administrator must check .previous before retrying.");
    }
  }
  let started = false;
  try {
    if (!previousInstallation) {
      await remote.publishManagedFile(ASSISTANT_MARKER_PATH, serializeAssistantMarker(installation), 0o600);
      await remote.publishManagedFile(ASSISTANT_ROOT + "/.env", createAssistantEnv(secrets, installation), 0o600);
    } else if (rotateKey) {
      await runOrThrow(remote, files.rotate, "Sandbox key replacement", { input: secrets.sandboxApiKey + "\n" });
    }
    await remote.publishManagedFile(ASSISTANT_ROOT + "/docker-compose.yml", compose, 0o644);
    if (installation.includeSearxng) {
      await remote.publishManagedFile(ASSISTANT_ROOT + "/searxng-settings.yml", createSearxngSettings(), 0o644);
    }
    await runOrThrow(remote, commands[2], "AI Assistant private file permissions");
    await runOrThrow(remote, commands[3], "AI Assistant public file permissions");
    await runOrThrow(remote, commands[4], "AI Assistant private file mode verification");
    await runOrThrow(remote, commands[5], "AI Assistant public file mode verification");
    await runOrThrow(remote, commands[6], "AI Assistant Compose validation");
    await attestAssistantOwnership(remote, installation, { exactResourcePolicy: resourcePolicy(target) });
    started = true;
    await runOrThrow(remote, commands[7], "AI Assistant companion startup");
    await verifyCompanion(remote, installation, verification);
    if (resourcePolicy(target) === "enable-searxng") {
      await remote.publishManagedFile(ASSISTANT_MARKER_PATH, serializeAssistantMarker(installation), 0o600);
      await runOrThrow(remote, commands[4], "AI Assistant private file mode verification");
    }
  } catch (error) {
    await recoverAssistant({ remote, target, installation, files, verification, started, error });
  }
  let backupRetained = false;
  let remoteOutcomeUnknown = false;
  if (previousInstallation) {
    try {
      await runOrThrow(remote, files.discard, "Backup removal");
    } catch (error) {
      // A verified new key must still be delivered if housekeeping fails.
      backupRetained = true;
      remoteOutcomeUnknown = error.remoteOutcomeUnknown === true;
    }
  }
  const n8nSettings = createN8nSettings({ installation, secrets });
  return {
    sandboxUrl: n8nSettings.N8N_SANDBOX_SERVICE_URL,
    sandboxApiKey: secrets?.sandboxApiKey ?? null,
    includeSearxng: installation.includeSearxng,
    webSearch: installation.includeSearxng ? "enabled" : "disabled",
    ...(installation.includeSearxng
      ? { searxngUrl: n8nSettings.N8N_INSTANCE_AI_SEARXNG_URL }
      : {}),
    n8nSettings,
    modelProvider: "OpenAI",
    modelRecommendation: "preserve-current-supported-selection",
    deploymentMode: previousInstallation ? "updated" : "installed",
    credentialShownOnce: Boolean(secrets),
    ...(backupRetained ? { backupRetained: true } : {}),
    ...(remoteOutcomeUnknown ? { remoteOutcomeUnknown: true } : {}),
  };
}

export async function installAssistant(input) {
  const { remote, confirmed, reviewedTarget, includeSearxng, randomBytes = cryptoRandomBytes } = input;
  if (confirmed !== true) throw new Error("Confirm the AI Assistant companion deployment before installing.");
  validateAssistantSearxngSelection(includeSearxng);
  const recheck = async () => {
    const snapshot = await inspectTarget(input);
    if (!isDeepStrictEqual(snapshot.target, reviewedTarget)) {
      throw new Error("The Assistant installation, network or update choice changed. Review a fresh Assistant plan.");
    }
    return snapshot;
  };
  const snapshot = await recheck();
  const { previousInstallation } = snapshot.target;
  const installation = previousInstallation
    ? { ...previousInstallation, includeSearxng }
    : createAssistantInstallation({ randomBytes, includeSearxng });

  // The shared marker is required to take a VPS lock. On first install,
  // prove the destination is free before creating that shared boundary.
  if (!previousInstallation) await verifyTarget(remote, snapshot, installation);
  await runOrThrow(remote, SHARED_ROOT_COMMAND, "AI Assistant shared folder ownership check");
  if (!previousInstallation) {
    await runOrThrow(remote, ASSISTANT_ABSENT_COMMAND, "AI Assistant folder ownership check");
    await remote.publishManagedFile(ASSISTANT_ROOT_MARKER_PATH, SHARED_ROOT_MARKER_CONTENT, 0o600);
  }
  return withVpsOperationLock(remote, VPS_OPERATION_LOCKS.assistant, async () => {
    const current = await recheck();
    await verifyTarget(remote, current, installation);
    return deployAssistant(remote, current.target, installation, randomBytes);
  });
}
