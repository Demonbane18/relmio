// `relmio doctor`: reads this computer's Relmio state and changes nothing. It asks the
// dashboard inventory for connection facts without live account reads, runs read-only
// Docker checks, and reads installed Compose versions from managed folders. It takes no
// lock and contacts no provider.
import * as defaultFileSystem from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { buildDoctorReport, inspectPublications, installedRelmioVersion } from "../domain/doctor.js";
import { runLocalProcess } from "../infrastructure/local-process.js";
import { getLocalDashboardStatus } from "./local-dashboard.js";
import { assertDirectoryMetadata, getLocalDockerStatus, resolveLocalInstallRoot } from "./local-installer.js";
import { readBoundedRegularFile, sameFileIdentity } from "./bounded-managed-file.js";
import { getLocalN8nStackStatus } from "./local-n8n-stack-installer.js";
import { getUnfinishedLocalN8nStackUpgrade } from "./local-n8n-stack-upgrade.js";
import { resolveLocalN8nSuperGrokInstallRoot } from "./local-n8n-supergrok-installer.js";

// The Compose service distinguishes n8n, ngrok and private add-ons in the same project.
const SERVICE_PORTS = '{{.Label "com.docker.compose.service"}}|{{.Ports}}';
const PUBLICATION_QUERIES = Object.freeze([
  ["ps", "--filter", "label=io.relmio.managed=true", "--format", `{{.Label "io.relmio.target"}}|${SERVICE_PORTS}`],
  ["ps", "--filter", "label=io.relmio.ai-assistant.managed=true", "--format", `local-n8n-assistant|${SERVICE_PORTS}`],
]);
// The connections whose Compose file records the Relmio version that wrote it.
const VERSIONED_INSTALLS = Object.freeze({
  "codex-chatgpt": resolveLocalInstallRoot,
  "codex-chat": resolveLocalInstallRoot,
  "xai-grok-build": resolveLocalInstallRoot,
  "n8n-supergrok-oauth": resolveLocalN8nSuperGrokInstallRoot,
});
const MAX_COMPOSE_BYTES = 64 * 1024;

async function readPublications({ runProcess, dockerHost, cwd, plans }) {
  // A failed Assistant check must not hide a published port on another connection, or vice versa.
  const checks = await Promise.allSettled(PUBLICATION_QUERIES.map(async (args) => {
    const result = await runProcess({ file: "docker", args, cwd, dockerHost, timeoutMs: 20_000, maxOutputBytes: 256 * 1024 });
    if (result?.code !== 0) throw new Error("Docker did not list its containers.");
    return inspectPublications(result.stdout, plans);
  }));
  return {
    publications: checks.flatMap(check => check.value?.unexpected ?? []),
    loopbackPublications: checks.flatMap(check => check.value?.loopback ?? []),
    publicationsUnchecked: checks.some(check => check.status === "rejected" || check.value.unchecked),
  };
}

async function checkedDirectory(fileSystem, directory) {
  const metadata = await fileSystem.lstat(directory, { bigint: true });
  assertDirectoryMetadata(metadata);
  return metadata;
}

// Check each managed ancestor again after opening and before reading. This
// rejects persistent swaps, not an attacker swapping and restoring paths
// between checks. Windows open limitations are in bounded-managed-file.js.
async function readInstalledVersion({ target, env, homeDirectory, fileSystem, platform }) {
  try {
    const root = await VERSIONED_INSTALLS[target]({ target, env, homeDirectory, fileSystem, platform });
    const relmioHome = resolve(root, "..", "..");
    const ancestors = [relmioHome, join(relmioHome, "local"), root];
    const before = [];
    for (const directory of ancestors) before.push(await checkedDirectory(fileSystem, directory));
    const text = await readBoundedRegularFile(fileSystem, join(root, "docker-compose.yml"), MAX_COMPOSE_BYTES, {
      afterOpen: async () => {
        for (let index = 0; index < ancestors.length; index += 1) {
          const again = await checkedDirectory(fileSystem, ancestors[index]);
          if (!sameFileIdentity(before[index], again)) throw new Error("The managed directory changed.");
        }
      },
    });
    return installedRelmioVersion(text);
  } catch {
    return undefined;
  }
}

export async function runDoctor({
  relmioVersion,
  nodeVersion,
  nodePatched,
  env = process.env,
  homeDirectory = homedir(),
  platform = process.platform,
  fileSystem = defaultFileSystem,
  runProcess = runLocalProcess,
  getDockerStatus = getLocalDockerStatus,
  getDashboardStatus = getLocalDashboardStatus,
} = {}) {
  let docker;
  try {
    docker = await getDockerStatus({ runProcess, cwd: homeDirectory, env, platform });
  } catch {
    docker = { dockerAvailable: false };
  }
  const dockerAvailable = docker?.dockerAvailable === true;
  const plans = new Map();
  const { services } = await getDashboardStatus({
    getDockerStatus: async () => docker,
    inspectLocalN8nStack: getLocalN8nStackStatus,
    // An unreadable update record must not hide the check of the stack itself.
    inspectStackUpgrade: (options) => getUnfinishedLocalN8nStackUpgrade(options).catch(() => undefined),
    env,
    homeDirectory,
    platform,
    fileSystem,
    runProcess,
    readLiveAccounts: false,
    onPublicationPlan: (target, plan) => plans.set(target, plan),
  });
  const ports = dockerAvailable
    ? await readPublications({ runProcess, dockerHost: docker.dockerHost, cwd: homeDirectory, plans })
    : {};
  const installedVersions = {};
  for (const { target, state, ownedMismatch } of services) {
    if (state === "absent" || !Object.hasOwn(VERSIONED_INSTALLS, target)) continue;
    if (state === "unavailable" && ownedMismatch !== true) continue;
    const version = await readInstalledVersion({ target, env, homeDirectory, fileSystem, platform });
    if (version !== undefined) installedVersions[target] = version;
  }
  return buildDoctorReport({
    relmioVersion, nodeVersion, nodePatched, dockerAvailable, loopbackExposure: docker?.loopbackExposure,
    services, ...ports, installedVersions,
  });
}
