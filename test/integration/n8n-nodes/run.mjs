// Runs n8n's real nodes in pinned n8n containers against the real Relmio sidecar and a mock upstream.
// Linux with Docker only (CI). Touches only the container, network and volume named after this run.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { LOCAL_N8N_STACK_IMAGES } from "../../../src/templates/local-n8n-stack/index.js";
import { checkExecution, createMockUpstream, parseExecuteOutput, startSidecar, WORKFLOWS } from "./harness.mjs";

// These images support the Custom Endpoint Chat Model and AI Agent 2.x Chat Completions reroute.
const NEWER_IMAGES = Object.freeze([
  LOCAL_N8N_STACK_IMAGES.n8n,
  "n8nio/n8n:2.50.9@sha256:04712e5f2308a6c102ac7ae8eaa733eafae2ef4270fc2333593da615ec4cc573",
  "n8nio/n8n:3.5.6@sha256:9a233a6b05e1265c17b6969e4e8514529981cb2b9711c8b8e3d5be2b6b44eb03",
  "n8nio/n8n:3.6.8@sha256:e58f2e66fe8f22ddc13445a3eb7bdbb9417e68fb24565fd680b1db87767ede04",
  "n8nio/n8n:3.7.4@sha256:4081c664e5529bf7c67ef82a95c843a3d2ab7e338f710e8ce6c69d4719e0105c",
]);
export const IMAGES = Object.freeze([
  // The owner's n8n version, pinned to Docker Hub's multi-arch index.
  "n8nio/n8n:2.40.7@sha256:ffeb52485f78b1b06c9a832205853cf75da72a07a514c9a27724df85979d6c34",
  // Existing local stacks keep their original n8n image.
  "docker.io/n8nio/n8n:2.42.5@sha256:f6dc0d15bc9620baf5ba1df834ef81ae4e969f778c09300e567217be88f04a96",
  ...NEWER_IMAGES,
]);
export const workflowsFor = (image) => WORKFLOWS.filter(({ folder }) => folder === "workflows" || NEWER_IMAGES.includes(image));
// The production hostname and port, so credentials and workflows match a real install. The sidecar only answers
// Host values on its private allowlist, which is why host.docker.internal is not used.
const SIDECAR_HOST = "n8n-openai-oauth";
const SIDECAR_PORT = 10531;
const PROJECT = /^relmio-n8n-nodes-[a-f0-9]{8}$/u;
const exec = promisify(execFile);

function assertProject(project) {
  if (!PROJECT.test(project)) throw new Error("Refusing to touch Docker objects outside this harness run.");
  return project;
}

export function containerArgs(project, gateway, harnessDir, encryptionKey, image) {
  assertProject(project);
  if (!isIPv4(gateway)) throw new Error("The Docker network gateway must be an IPv4 address.");
  if (/[,"\n]/u.test(harnessDir)) throw new Error("The harness path cannot be passed to docker --mount.");
  if (!IMAGES.includes(image)) throw new Error("The n8n image must be a pinned harness target.");
  return ["run", "--detach", "--name", project, "--label", `com.relmio.harness=${project}`, "--network", project,
    "--add-host", `${SIDECAR_HOST}:${gateway}`,
    "--mount", `type=volume,src=${project}-data,dst=/home/node/.n8n`,
    "--mount", `type=bind,src=${harnessDir},dst=/harness,readonly`,
    "--env", `N8N_ENCRYPTION_KEY=${encryptionKey}`, "--env", "N8N_LOG_FORMAT=json", "--env", "N8N_DIAGNOSTICS_ENABLED=false",
    "--env", "N8N_VERSION_NOTIFICATIONS_ENABLED=false", "--env", "N8N_COMMUNITY_PACKAGES_ENABLED=false",
    // n8n 3 encrypts new credentials with a data key that only a started server creates, so
    // `import:credentials` fails with "No active encryption key found". This documented switch makes
    // it use the instance key. Exercise the default pre-start import path on n8n 2.
    ...(image.startsWith("n8nio/n8n:3.") ? ["--env", "N8N_ENV_FEAT_ENCRYPTION_KEY_ROTATION=false"] : []),
    // No n8n server runs: each CLI command below is its own process, so they never share a database or task broker port.
    "--entrypoint", "node", image, "-e", "setInterval(() => {}, 1 << 30)"];
}

export function cleanupCommands(project) {
  assertProject(project);
  return [["rm", "--force", "--volumes", project], ["network", "rm", project], ["volume", "rm", "--force", `${project}-data`]];
}

const docker = (args, timeout = 180_000) => exec("docker", args, { timeout, maxBuffer: 64 * 1024 * 1024 });
const tail = (text = "") => text.slice(-4000);

async function runImage(image) {
  const project = `relmio-n8n-nodes-${randomBytes(4).toString("hex")}`;
  const upstream = createMockUpstream();
  const workflows = workflowsFor(image);
  const results = [];
  let sidecar;
  const cleanup = async () => {
    await sidecar?.close().catch(() => {});
    for (const args of cleanupCommands(project)) await docker(args, 60_000).catch(() => {});
  };
  const signals = ["SIGINT", "SIGTERM"];
  const onSignal = () => { void cleanup().finally(() => process.exit(130)); };
  for (const signal of signals) process.once(signal, onSignal);
  const n8n = (args) => docker(["exec", project, "n8n", ...args]);
  const started = Date.now();
  try {
    await docker(["pull", "--quiet", image], 600_000);
    await docker(["network", "create", "--label", `com.relmio.harness=${project}`, project]);
    await docker(["volume", "create", "--label", `com.relmio.harness=${project}`, `${project}-data`]);
    const { stdout } = await docker(["network", "inspect", "--format", "{{(index .IPAM.Config 0).Gateway}}", project]);
    const gateway = stdout.trim();
    await docker(containerArgs(project, gateway, fileURLToPath(new URL("n8n", import.meta.url)), randomBytes(24).toString("hex"), image));
    // Bound to this run's own bridge address, so only containers on the run's network can reach it.
    sidecar = await startSidecar({ fetchImpl: upstream.fetchImpl, host: gateway, port: SIDECAR_PORT });
    await n8n(["import:credentials", "--input=/harness/credentials.json"]);
    for (const folder of new Set(workflows.map((spec) => spec.folder))) await n8n(["import:workflow", "--separate", `--input=/harness/${folder}`]);
    for (const spec of workflows) {
      const before = upstream.requests.length;
      const beforePaths = sidecar.paths.length;
      const began = Date.now();
      let problems;
      try {
        const { stdout: output } = await n8n(["execute", `--id=${spec.id}`, "--rawOutput"]);
        problems = checkExecution(spec, parseExecuteOutput(output), upstream.requests.slice(before), sidecar.paths.slice(beforePaths));
      } catch (error) {
        problems = [`n8n execute failed: ${error.message.split("\n")[0]}`];
        process.stderr.write(`${spec.id} output:\n${tail(error.stdout)}\n${tail(error.stderr)}\n`);
      }
      results.push({ id: spec.id, problems, seconds: Math.round((Date.now() - began) / 1000), requests: upstream.requests.length - before });
    }
  } catch (error) {
    results.push({ id: "setup", problems: [error.message.split("\n")[0]], seconds: 0, requests: 0 });
    process.stderr.write(`${tail(error.stdout)}\n${tail(error.stderr)}\n`);
  } finally {
    await cleanup();
    for (const signal of signals) process.off(signal, onSignal);
  }
  const rows = results.map(({ id, problems, seconds, requests }) => `| ${id} | ${problems.length ? `fail: ${problems.join("; ")}` : "pass"} | ${seconds}s | ${requests} |`);
  const summary = [`## n8n node compatibility: \`${image}\` (${Math.round((Date.now() - started) / 1000)}s)`, "",
    "| Workflow | Result | Time | Upstream requests |", "| --- | --- | --- | --- |", ...rows, ""].join("\n");
  process.stdout.write(summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    // A failed summary write must not stop the next image from being tested.
    try { await appendFile(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`); }
    catch (error) { console.error(`Could not write the step summary: ${error.message}`); process.exitCode = 1; }
  }
  if (results.length !== workflows.length || results.some(({ problems }) => problems.length)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const image of IMAGES) await runImage(image);
}
