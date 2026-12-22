// Builds the owner-only Claude companion bundle for one Docker host: the build context plus
// .env (network, platform and key hash) and launch.json (approval just under seven days).
// The builders are pure: the CLI, the VPS wizard and the local wizard decide where the files go.
// `relmio claude companion prepare` writes nothing, not even the output folder, until the owner
// confirms every review item; launch.json records those answers, Relmio does not check them.
import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { CANDIDATE_VERSION, MAX_QUALIFICATION_MS, MODEL_RULES, privateDirectory, validModels } from "./launcher.js";
import { getProviderTargetBinding, privateBaseUrl } from "../domain/provider-lifecycle.js";

const { address } = getProviderTargetBinding("n8n-claude-oauth");
export const CLAUDE_COMPANION = Object.freeze({
  alias: address.host, port: address.port, endpoint: privateBaseUrl("n8n-claude-oauth"), project: "relmio-claude",
});
const NETWORK = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u;
const KEY = /^[A-Za-z0-9_-]{43}$/u;
const SAFE_STATUS_VALUE = /^[A-Za-z0-9_.:-]{1,64}$/u;
const MAX_STATUS_BYTES = 64 * 1024;
// Official Linux checksums of every pinned Claude Code release, from
// https://downloads.claude.ai/claude-code-releases/<version>/manifest.json. New bundles use CANDIDATE_VERSION.
// Keep a release here when the pin moves on: companions built with it must stay removable.
const PINS = Object.freeze({
  "2.1.317": Object.freeze({
    amd64: "eb224419e344575faa4a1f39b290b649425a10cd5ee2ef1d003480cd9ae57eb0",
    arm64: "563a0d60ad0c223d9415768210997acb0f7134ea51dc3c238e88bc2e18ddeefa",
  }),
  "2.1.352": Object.freeze({
    amd64: "8bc94a846d365351c589c3e249b3c15de0f4fa7b17e32b903ad137d9cfdfa2fa",
    arm64: "c8cb45c2b0d99c8ff8c8d5c82bee3164a367da500de74635afb656278edf8588",
  }),
});
const PLATFORMS = Object.freeze({ amd64: "linux-x64", arm64: "linux-arm64" });
// The image pins one executable path; the launcher pins whichever binary the Dockerfile verified.
const executablePath = (version) => `/opt/claude/${version}/claude`;
const PACKAGE_JSON = '{\n  "name": "relmio-claude-companion",\n  "private": true,\n  "type": "module"\n}\n';
// Bundle path -> packaged source. The image copies app/ with these modes, so they must stay world-readable.
const SOURCES = Object.freeze([
  ["Dockerfile", "../templates/claude-companion/Dockerfile"],
  ["compose.yml", "../templates/claude-companion/compose.yml"],
  ["login.sh", "../templates/claude-companion/login.sh"],
  ["renew.sh", "../templates/claude-companion/renew.sh"],
  ["app/src/gateway/claude-chat.js", "../gateway/claude-chat.js"],
  ["app/src/claude/launcher.js", "./launcher.js"],
]);
const packaged = (path) => fileURLToPath(new URL(path, import.meta.url));
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// `uname -m` on a VPS or `docker info --format {{.Architecture}}` locally.
export function claudeArchFromMachine(text) {
  const machine = typeof text === "string" ? text.trim() : "";
  if (machine === "x86_64") return "amd64";
  if (machine === "aarch64" || machine === "arm64") return "arm64";
  throw new Error("This Docker host is not amd64 (x86_64) or arm64 (aarch64), so the Claude companion cannot run on it.");
}

// New bundles always use the current pin. Maintenance can look up an earlier, known release.
export function claudeCompanionPin(arch, version = CANDIDATE_VERSION) {
  if (typeof arch !== "string" || !Object.hasOwn(PLATFORMS, arch)) throw new Error("The architecture must be amd64 or arm64.");
  if (typeof version !== "string" || !Object.hasOwn(PINS, version)) throw new TypeError("The Claude Code release is invalid.");
  return { arch, platform: PLATFORMS[arch], executable: executablePath(version), executableSha256: PINS[version][arch], version };
}

// Read only the fixed fields Relmio emits, after the caller verifies both files against
// the installation marker. The renewable launch.json is not evidence of what was built.
export function claudeBuildPin(arch, dockerfile, compose) {
  const versions = dockerfile.match(/^ARG CLAUDE_VERSION=.*$/gmu);
  if (versions?.length !== 1) throw new TypeError("The Claude Dockerfile is invalid.");
  const pin = claudeCompanionPin(arch, versions[0].slice("ARG CLAUDE_VERSION=".length));
  const digests = dockerfile.match(/^ARG CLAUDE_SHA256_[A-Z0-9]+=.*$/gmu);
  const images = compose.match(/^\s*image:.*$/gmu);
  if (digests?.length !== 2 ||
      !digests.includes(`ARG CLAUDE_SHA256_AMD64=${PINS[pin.version].amd64}`) ||
      !digests.includes(`ARG CLAUDE_SHA256_ARM64=${PINS[pin.version].arm64}`) ||
      images?.length !== 1 || images[0].trim() !== `image: ${CLAUDE_COMPANION.project}:${pin.version}`) {
    throw new TypeError("The Claude companion build is invalid.");
  }
  return pin;
}

// The pinned binary the owner reviews before any bundle exists. Throws on any invalid input.
export function reviewClaudeCompanion({ network, arch, models }) {
  if (typeof network !== "string" || !NETWORK.test(network)) {
    throw new Error("The Docker network name must be 1 to 128 letters, digits, '.', '_' or '-', starting with a letter or digit.");
  }
  const pin = claudeCompanionPin(arch);
  if (!validModels(models)) throw new Error(MODEL_RULES);
  return { network, ...pin, models: [...models] };
}

function companionLaunchConfig(arch, models, time, version = CANDIDATE_VERSION) {
  if (!Number.isFinite(time)) throw new TypeError("The approval time is invalid.");
  const executable = executablePath(version);
  const executableSha256 = PINS[version][arch];
  return {
    schemaVersion: 2, accountRoot: "/data/account", executable, executableSha256, version,
    models: [...models], companionHost: CLAUDE_COMPANION.alias, port: CLAUDE_COMPANION.port,
    qualification: {
      reviewedBy: "owner", reviewedAt: new Date(time - 1000).toISOString(),
      expiresAt: new Date(time + MAX_QUALIFICATION_MS - 3600 * 1000).toISOString(),
      officialBinaryReviewed: true, effectivePolicyReviewed: true, nativeAuthAndBillingReviewed: true, policyChangesControlled: true,
      runtime: {
        executable, executableSha256, version, models: [...models], home: "/home/claude",
        configDir: "/data/account/config", cwd: "/data/account/empty",
      },
    },
  };
}

/**
 * Every bundle file with its contents and mode, paths relative to the bundle folder.
 * The access key is returned, never written into a file; .env holds only its hash.
 */
export async function buildClaudeCompanionBundle({ network, arch, models, now = Date.now, key = randomBytes(32).toString("base64url") }) {
  const review = reviewClaudeCompanion({ network, arch, models });
  if (typeof key !== "string" || !KEY.test(key)) throw new TypeError("The companion access key is invalid.");
  const keySha256 = sha256(key);
  const launchConfig = companionLaunchConfig(arch, review.models, now());
  const sources = await Promise.all(SOURCES.map(async ([path, source]) => ({
    path, contents: await readFile(packaged(source), "utf8"), mode: 0o644,
  })));
  const files = [
    ...sources,
    { path: "app/package.json", contents: PACKAGE_JSON, mode: 0o644 },
    { path: ".env", contents: `N8N_DOCKER_NETWORK=${network}\nRELMIO_PLATFORM=linux/${arch}\nRELMIO_CLAUDE_CHAT_TOKEN_SHA256=${keySha256}\n`, mode: 0o600 },
    { path: "launch.json", contents: `${JSON.stringify(launchConfig, null, 2)}\n`, mode: 0o600 },
  ];
  return { files, key, keySha256, launchConfig, expiresAt: launchConfig.qualification.expiresAt, review };
}

// A renewal changes only the two timestamps; anything else differing from the bundle's own config is refused.
// `version` is the pinned Claude Code release the config must approve.
export function renewClaudeLaunchConfig(config, now = Date.now, version = CANDIDATE_VERSION) {
  const pin = Object.hasOwn(PINS, version) ? PINS[version] : {};
  const arch = Object.keys(pin).find((name) => pin[name] === config?.executableSha256);
  if (!arch || !validModels(config.models)) throw new TypeError("launch.json is not a Claude companion approval.");
  const renewed = companionLaunchConfig(arch, config.models, now(), version);
  const scope = (value) => ({ ...value, qualification: { ...value.qualification, reviewedAt: null, expiresAt: null } });
  if (typeof config.qualification !== "object" || config.qualification === null || Array.isArray(config.qualification) ||
    !isDeepStrictEqual(scope(config), scope(renewed))) {
    throw new TypeError("launch.json is not a Claude companion approval.");
  }
  return renewed;
}

// Only these three fields ever leave `claude auth status --json`; email and organization never do.
export function parseClaudeAuthStatus(stdout) {
  let status = null;
  if (typeof stdout === "string" && Buffer.byteLength(stdout) <= MAX_STATUS_BYTES) {
    try { status = JSON.parse(stdout.trim()); } catch { /* Unreadable output counts as signed out. */ }
  }
  const field = (value) => (typeof value === "string" && SAFE_STATUS_VALUE.test(value) ? value : null);
  const object = status !== null && typeof status === "object" && !Array.isArray(status);
  return {
    loggedIn: object && status.loggedIn === true,
    authMethod: object ? field(status.authMethod) : null,
    subscriptionType: object ? field(status.subscriptionType) : null,
  };
}

// A missing folder is fine until it is created after confirmation.
async function assertEmptyOutput(out) {
  let metadata;
  try {
    metadata = await lstat(out);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  if (!privateDirectory(metadata)) throw new Error("The output folder must be a private folder you own (mode 0700).");
  if ((await readdir(out)).length) throw new Error("Output folder must be empty.");
}

// Exclusive create; the explicit chmod keeps the image's app files readable under a strict umask.
async function writeBundleFile(out, { path, contents, mode }) {
  const target = join(out, path);
  await mkdir(dirname(target), { recursive: true });
  const file = await open(target, "wx", mode);
  try {
    await file.chmod(mode);
    await file.writeFile(contents);
  } finally {
    await file.close();
  }
}

// `confirm` receives the review summary and resolves true only after the owner confirmed every item.
export async function prepareClaudeCompanion({ directory, network, arch = "amd64", models, confirm, now = Date.now }) {
  const review = reviewClaudeCompanion({ network, arch, models });
  const out = resolve(directory);
  await assertEmptyOutput(out);
  if (await confirm({ directory: out, ...review }) !== true) return null;
  const bundle = await buildClaudeCompanionBundle({ network, arch, models, now });
  await mkdir(out, { recursive: true, mode: 0o700 });
  await assertEmptyOutput(out);
  for (const file of bundle.files) await writeBundleFile(out, file);
  await writeBundleFile(out, { path: "n8n-api-key.txt", contents: `${bundle.key}\n`, mode: 0o600 });
  return { directory: out, network, arch, models, expiresAt: bundle.expiresAt };
}
