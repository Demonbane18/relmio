import { isAbsolute, normalize } from "node:path";
import {
  runLocalProcess,
  validateLocalDockerHost,
} from "../infrastructure/local-process.js";
import { validateSiwcRegistrationId } from "../domain/safety.js";
import { SIWC_RENEWAL_PROGRAM } from "../domain/siwc-renewal.js";
import { inspectLocalServiceImage, withLocalMaintenanceCompose } from "./local-maintenance.js";

const SERVICES = Object.freeze({ "codex-chatgpt": "codex", "codex-chat": "codex-chat" });
const COMMANDS = new Set(["host", "accept", "receipt", "account", "account-live", "renewal", "renewal-live", "models",
  "sign-out", "disable-plan", "enable-plan"]);

function validateInput(input) {
  if (!Buffer.isBuffer(input) || input.length === 0 || input.length > 128 * 1024) {
    throw new TypeError("The protected SIWC operation input is invalid.");
  }
  return input;
}

/** Run the installed, registration-scoped SIWC session manager in an owned Codex image. */
export async function runCodexSiwcCommand({
  target, installRoot, dockerHost, projectName, command, input, registrationId,
  runProcess = runLocalProcess, fileSystem, platform, lockDownPath, requireTag = false,
  // Runs once the one-off helper is ready, so a failed preparation has no effect on the service.
  beforeRun = async () => {},
}) {
  const service = SERVICES[target];
  if (!service || !COMMANDS.has(command) ||
      typeof installRoot !== "string" || !isAbsolute(installRoot) ||
      normalize(installRoot) !== installRoot ||
      typeof projectName !== "string" ||
      !new RegExp(`^relmio-${target}-[a-f0-9]{32}$`, "u").test(projectName)) {
    throw new TypeError("The installed Codex SIWC operation is invalid.");
  }
  validateLocalDockerHost(dockerHost);
  const live = command.endsWith("-live") || command === "models";
  const program = command.startsWith("renewal")
    ? ["--input-type=module", "-e", SIWC_RENEWAL_PROGRAM]
    : ["/app/services/siwc-handoff.mjs", command === "account-live" ? "account" : command];
  if (!live && command !== "host") validateSiwcRegistrationId(registrationId);
  const deferred = command === "accept" && typeof input === "function";
  if (input !== undefined && !deferred) validateInput(input);
  if (command === "receipt" && (!Buffer.isBuffer(input) || input.length > 8192)) {
    throw new TypeError("The handoff receipt request is invalid.");
  }
  const installation = { target, projectName, installRoot, dockerHost };
  const execute = async args => runProcess({
    file: "docker", args, cwd: installRoot, dockerHost,
    ...(input === undefined ? {} : { input: deferred ? validateInput(await input()) : input }),
  });
  const result = live
    ? await execute([
        "compose", "--project-name", projectName, "--file", "docker-compose.yml",
        "exec", "-T", service, "node", ...program,
      ])
    : await withLocalMaintenanceCompose({
        ...installation, command, fileSystem, platform, lockDownPath,
        imageId: await inspectLocalServiceImage({ ...installation, runProcess,
          recoverFromContainer: !requireTag && command !== "enable-plan" }),
      }, async args => {
        await beforeRun();
        return execute([
          ...args, "run", "--rm", "--no-deps", "-T",
          ...(command === "host" ? [] : ["--env", `RELMIO_REGISTRATION_ID=${registrationId}`]),
          "--entrypoint", "node", service, ...program,
        ]);
      });
  if (result.code !== 0 || typeof result.stdout !== "string" ||
      Buffer.byteLength(result.stdout) > (command === "models" ? 64 * 1024 : 4096)) {
    throw Object.assign(new Error("The installed Codex SIWC operation could not be attested."),
      ["accept", "receipt"].includes(command) ? { remoteOutcomeUnknown: true } : {});
  }
  try { return JSON.parse(result.stdout); }
  catch { throw Object.assign(new Error("The installed Codex SIWC operation returned invalid attestation."),
    ["accept", "receipt"].includes(command) ? { remoteOutcomeUnknown: true } : {}); }
}
