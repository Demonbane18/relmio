// `relmio doctor`: reads this computer's Relmio state and changes nothing. It reuses the
// dashboard's read-only inventory, runs two `docker ps` reads and reads the version line of
// installed Compose files. It takes no lock and contacts no provider.
import * as defaultFileSystem from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { buildDoctorReport, installedRelmioVersion, unexpectedPublications } from "../domain/doctor.js";
import { runLocalProcess } from "../infrastructure/local-process.js";
import { getLocalDashboardStatus } from "./local-dashboard.js";
import { getLocalDockerStatus, resolveLocalInstallRoot } from "./local-installer.js";
import { getLocalN8nStackStatus } from "./local-n8n-stack-installer.js";
import { resolveLocalN8nSuperGrokInstallRoot } from "./local-n8n-supergrok-installer.js";

// Each line is `<ownership target>|<published ports>`; nothing else leaves Docker.
const PUBLICATION_QUERIES = Object.freeze([
  ["ps", "--filter", "label=io.relmio.managed=true", "--format", '{{.Label "io.relmio.target"}}|{{.Ports}}'],
  ["ps", "--filter", "label=io.relmio.ai-assistant.managed=true", "--format", "local-n8n-assistant|{{.Ports}}"],
]);
// The connections whose Compose file records the Relmio version that wrote it.
const VERSIONED_INSTALLS = Object.freeze({
  "codex-chatgpt": resolveLocalInstallRoot,
  "codex-chat": resolveLocalInstallRoot,
  "xai-grok-build": resolveLocalInstallRoot,
  "n8n-supergrok-oauth": resolveLocalN8nSuperGrokInstallRoot,
});
const MAX_COMPOSE_BYTES = 64 * 1024;

async function readPublications({ runProcess, dockerHost, cwd }) {
  try {
    const outputs = await Promise.all(PUBLICATION_QUERIES.map(async (args) => {
      const result = await runProcess({ file: "docker", args, cwd, dockerHost, timeoutMs: 20_000, maxOutputBytes: 256 * 1024 });
      if (result?.code !== 0 || typeof result.stdout !== "string") throw new Error("Docker did not list its containers.");
      return result.stdout;
    }));
    return unexpectedPublications(outputs.join("\n"));
  } catch {
    return null;
  }
}

async function readInstalledVersion({ target, env, homeDirectory, fileSystem, platform }) {
  try {
    const root = await VERSIONED_INSTALLS[target]({ target, env, homeDirectory, fileSystem, platform });
    const path = join(root, "docker-compose.yml");
    const metadata = await fileSystem.lstat(path);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > MAX_COMPOSE_BYTES) return null;
    return installedRelmioVersion(await fileSystem.readFile(path, "utf8"));
  } catch {
    return null;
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
  const { services } = await getDashboardStatus({
    getDockerStatus: async () => docker,
    inspectLocalN8nStack: getLocalN8nStackStatus,
  });
  const publications = dockerAvailable
    ? await readPublications({ runProcess, dockerHost: docker.dockerHost, cwd: homeDirectory })
    : [];
  const installedVersions = {};
  for (const { target, state } of services) {
    if (state === "absent" || !Object.hasOwn(VERSIONED_INSTALLS, target)) continue;
    const version = await readInstalledVersion({ target, env, homeDirectory, fileSystem, platform });
    if (version) installedVersions[target] = version;
  }
  return buildDoctorReport({ relmioVersion, nodeVersion, nodePatched, dockerAvailable, services, publications, installedVersions });
}
