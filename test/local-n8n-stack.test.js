import assert from "node:assert/strict";
import test from "node:test";
import * as nodeFileSystem from "node:fs/promises";
import { mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";

import {
  LOCAL_N8N_STACK_TARGET,
  localN8nPin,
  createLocalN8nStackInstallation,
  createLocalN8nStackPlan,
  getLocalN8nStackServiceNames,
  normalizeLocalN8nStackPlan,
  validateLocalN8nStackMarker,
} from "../src/domain/local-n8n-stack.js";
import {
  createLocalN8nStackEnv,
  createLocalN8nStackComposeFile,
  createNgrokConfig,
  createNgrokTrafficPolicy,
  LOCAL_N8N_STACK_IMAGES,
  LOCAL_N8N_STACK_HEALTHY_SERVICES,
  validateLocalN8nStackSecrets,
} from "../src/templates/local-n8n-stack/index.js";
import { lockDownLocalPath } from "../src/infrastructure/local-process.js";
import {
  LOCAL_N8N_LIFECYCLE_LOCK_RELEASE_ERROR_CODE,
  LOCAL_N8N_MANAGED_PARTIAL_STACK_ERROR_CODE,
  LOCAL_N8N_STACK_NGROK_SETUP_REJECTED_FAILURE_KIND,
  LOCAL_N8N_STACK_DOCKER_ENGINE_RESOURCES_FAILURE_KIND,
  LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE,
  LOCAL_N8N_STACK_COMPOSE_PULL_TIMEOUT_MS,
  LOCAL_N8N_STACK_COMPOSE_UP_TIMEOUT_MS,
  LOCAL_N8N_STACK_COMPOSE_WAIT_TIMEOUT_SECONDS,
  getLocalN8nStackStatus as getLocalN8nStackStatusService,
  installLocalN8nStack as installLocalN8nStackService,
  removeLocalN8nStack as removeLocalN8nStackService,
  resolveLocalN8nStackInstallRoot,
  resumeLocalN8nStack as resumeLocalN8nStackService,
} from "../src/services/local-n8n-stack-installer.js";
import { runDoctor } from "../src/services/doctor.js";
import { getLocalDashboardStatus } from "../src/services/local-dashboard.js";
import { withTestLocalSecurity } from "./helpers/local-security.js";
import {
  LEGACY_STACK_COMPOSE,
  LEGACY_STACK_ENV,
  LEGACY_STACK_INSPECTOR_PORT,
  LEGACY_STACK_N8N_PORT,
  LEGACY_STACK_NGROK_CONFIG,
  LEGACY_STACK_TRAFFIC_POLICY,
  legacyStackMarker,
} from "./fixtures/local-n8n-stack-v0.24.0.mjs";

const installLocalN8nStack = (dependencies) =>
  installLocalN8nStackService(withTestLocalSecurity(dependencies));
const getLocalN8nStackStatus = (dependencies) =>
  getLocalN8nStackStatusService(withTestLocalSecurity(dependencies));
const removeLocalN8nStack = (dependencies) =>
  removeLocalN8nStackService(withTestLocalSecurity(dependencies));
const resumeLocalN8nStack = (dependencies) =>
  resumeLocalN8nStackService(withTestLocalSecurity(dependencies));

const DOCKER_HOST = process.platform === "win32"
  ? "npipe:////./pipe/dockerDesktopLinuxEngine"
  : "unix:///var/run/docker.sock";
const DOCKER_CONTEXT = process.platform === "win32" ? "desktop-linux" : "default";
const WINDOWS_DOCKER_HOST = "npipe:////./pipe/dockerDesktopLinuxEngine";
const OWNERSHIP_LABEL_KEYS = [
  "com.docker.compose.project",
  "io.relmio.managed",
  "io.relmio.target",
  "io.relmio.install",
  "io.relmio.project",
];

function plan(overrides = {}) {
  return createLocalN8nStackPlan({
    dockerHost: DOCKER_HOST,
    publicAccess: "ngrok",
    ngrokHostname: "relmio-demo.ngrok.app",
    n8nPort: 5678,
    timezone: "Asia/Manila",
    assistantMode: "disabled",
    ...overrides,
  });
}

test("local n8n plan accepts only public choices and rejects unsafe bindings", () => {
  const value = plan();
  assert.equal(value.target, LOCAL_N8N_STACK_TARGET);
  assert.equal(value.localUrl, "http://localhost:5678");
  assert.equal(value.ngrokPublicUrl, "https://relmio-demo.ngrok.app");
  assert.equal(value.hostPublication, "loopback-only");
  assert.deepEqual(normalizeLocalN8nStackPlan(value), value);

  for (const override of [
    { ngrokHostname: "https://relmio-demo.ngrok.app" },
    { ngrokHostname: "127.0.0.1" },
    { ngrokHostname: "relmio-demo.local" },
    { n8nPort: 10531 },
    { timezone: "not/a-timezone" },
    { assistantMode: "anything" },
    { dockerHost: "tcp://remote.example:2376" },
  ]) {
    assert.throws(() => plan(override));
  }
});

test("local n8n plans use canonical IANA time zones", () => {
  const kyiv = Intl.DateTimeFormat("en-US", { timeZone: "Europe/Kyiv" }).resolvedOptions().timeZone;
  for (const [timezone, expected] of [
    ["Europe/Kyiv", kyiv],
    ["Us/Eastern", "America/New_York"],
    ["US/Eastern", "America/New_York"],
    ["Etc/UTC", "UTC"],
    ["utc", "UTC"],
  ]) {
    const value = plan({ timezone });
    assert.equal(value.timezone, expected);
    assert.equal(normalizeLocalN8nStackPlan(value).timezone, expected);
    const installation = createLocalN8nStackInstallation({ plan: value, randomBytes: length => Buffer.alloc(length, 1) });
    assert.equal(installation.marker.timezone, expected);
  }
  for (const timezone of ["+01:00", " Europe/Kyiv", "Europe\\Kyiv", "Europe/Not_a_zone"]) {
    assert.throws(() => plan({ timezone }), TypeError);
  }
});

test("install markers retain the time zone spelling written with their original files", () => {
  const installation = createLocalN8nStackInstallation({ plan: plan(), randomBytes: length => Buffer.alloc(length, 1) });
  const marker = { ...installation.marker, timezone: "Europe/Kyiv" };
  assert.equal(validateLocalN8nStackMarker(marker).timezone, "Europe/Kyiv");
});

test("install identity is collision resistant and carries a strict ownership marker", () => {
  let byte = 0;
  const installation = createLocalN8nStackInstallation({
    plan: plan({ assistantMode: "sandbox-with-searxng" }),
    randomBytes(length) {
      return Buffer.alloc(length, ++byte);
    },
  });
  assert.match(installation.installId, /^[a-f0-9]{32}$/);
  assert.match(installation.projectName, /^relmio-local-n8n-[a-f0-9]{32}$/);
  assert.equal(installation.projectName.slice(-32), installation.installId);
  assert.equal(installation.marker.kind, "relmio-local-n8n-stack");
  assert.equal(installation.marker.assistantMode, "sandbox-with-searxng");
  assert.throws(() => createLocalN8nStackInstallation({
    plan: plan(),
    randomBytes: () => Buffer.alloc(1),
  }));
});

test("generated compose publishes only n8n on loopback, keeps the ngrok agent API in its container and isolates assistants from edge", () => {
  const installation = createLocalN8nStackInstallation({
    plan: plan({ assistantMode: "sandbox-with-searxng" }),
    randomBytes: (() => {
      let byte = 6;
      return (length) => Buffer.alloc(length, ++byte);
    })(),
  });
  const compose = createLocalN8nStackComposeFile({ installation });
  assert.match(compose, /127\.0\.0\.1:5678:5678/);
  const ngrokService = compose.split(/^  ngrok:\n/mu)[1].split(/^ {0,2}\S/mu)[0];
  assert.doesNotMatch(ngrokService, /^\s+ports:/mu);
  assert.match(ngrokService, /"--inspect=false"\]/u);
  assert.match(ngrokService, /^      NGROK_OPTIONAL_TELEMETRY: "false"$/mu);
  assert.match(ngrokService, /"http:\/\/127\.0\.0\.1:4040\/api\/tunnels"/u);
  assert.match(createNgrokConfig(), /^  web_addr: 127\.0\.0\.1:4040$/mu);
  assert.doesNotMatch(createNgrokConfig(), /0\.0\.0\.0/u);
  assert.match(compose, /http:\/\/n8n:5678/);
  assert.match(compose, /ngrok:\n[\s\S]*networks:\n      - edge/);
  assert.match(compose, /relmio-sandbox-api:[\s\S]*?networks: \[assistant-internal, assistant-shared\]/);
  assert.match(compose, /relmio-sandbox-runner-1:[\s\S]*?networks: \[assistant-internal\]/);
  assert.match(compose, /relmio-searxng:[\s\S]*?networks: \[assistant-shared\]/);
  assert.doesNotMatch(compose, /assistant-(?:shared|internal):\n\s+internal: true/u);
  assert.doesNotMatch(compose, /10531/);
  assert.match(compose, /io\.relmio\.target: "local-n8n-stack"/);
  assert.match(compose, /N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS: "true"/);
  assert.match(compose, /--traffic-policy-file=\/run\/secrets\/ngrok-traffic-policy\.yml/u);
  assert.match(compose, /ngrok-traffic-policy:\n    file: \.\/\.runtime\/traffic-policy\.yml/u);
  assert.doesNotMatch(compose, /\.runtime\/traffic-policy\.yml:\/etc\/ngrok/u);
  for (const service of ["n8n", "ngrok", "relmio-sandbox-api", "relmio-sandbox-runner-1", "relmio-searxng"]) {
    assert.match(compose, new RegExp(`${service}:[\\s\\S]*?restart: unless-stopped`));
  }
  assert.match(compose, /relmio-sandbox-certs:\n[\s\S]*?restart: "no"/u);
  assert.match(compose, /N8N_WEBHOOK_URL: https:\/\/\$\{NGROK_DOMAIN\}\//u);
});
test("generated SearXNG compose uses block-style secret interpolation", () => {
  const installation = createLocalN8nStackInstallation({
    plan: plan({ assistantMode: "sandbox-with-searxng" }),
    randomBytes: (length) => Buffer.alloc(length, 9),
  });
  const compose = createLocalN8nStackComposeFile({ installation });
  assert.match(compose, /relmio-searxng:\r?\n(?:.*\r?\n)*?    environment:\r?\n      SEARXNG_SECRET: \$\{SEARXNG_SECRET\}/);
  assert.doesNotMatch(compose, /environment:\s*\{[^}]*\$\{/u);
});

test("compose validation failure is reported and managed files are removed", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner();
  const failingRunner = async (spec) => {
    if (spec.args.join(" ").includes("config --quiet")) {
      return {
        code: 1,
        stdout: "",
        stderr: "failed to parse docker-compose.yml: go-yaml load error in parser",
      };
    }
    return runner(spec);
  };

  await assert.rejects(
    () => installLocalN8nStack({
      plan: plan({ assistantMode: "sandbox-with-searxng" }),
      secrets: {
        ngrokAuthtoken: "ngrok-private-token",
        basicAuthUsername: "operator",
        basicAuthPassword: "long-private-password",
      },
      publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
      homeDirectory,
      runProcess: failingRunner,
    }),
    (error) => {
      assert.match(error.message, /Local n8n Compose validation failed\./u);
      assert.equal(error.message.includes("go-yaml"), false);
      assert.equal(error.message.includes("docker-compose.yml"), false);
      return true;
    },
  );
  await assert.rejects(() => stat(join(homeDirectory, ".relmio", "local", "n8n-stack")));
});

test("compose validation retains only a bounded safe single-line detail", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner();
  const safeDetail = "services.relmio-searxng.environment must be a mapping";
  const failingRunner = async (spec) =>
    spec.args.join(" ").includes("config --quiet")
      ? { code: 1, stdout: "", stderr: safeDetail }
      : runner(spec);

  await assert.rejects(
    () => installLocalN8nStack({
      plan: plan({ assistantMode: "sandbox-with-searxng" }),
      secrets: {
        ngrokAuthtoken: "ngrok-private-token",
        basicAuthUsername: "operator",
        basicAuthPassword: "long-private-password",
      },
      publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
      homeDirectory,
      runProcess: failingRunner,
    }),
    (error) => {
      assert.equal(
        error.message,
        `Local n8n Compose validation failed: ${safeDetail}`,
      );
      return true;
    },
  );
});

test("compose validation fails closed for multiline, path, token, secret-like, and malformed detail", async (t) => {
  const unsafeDetails = [
    "services.n8n.environment must be a mapping\nsecond diagnostic",
    "failed to read /Users/operator/.relmio/local/n8n-stack/.env",
    String.raw`failed to read C:\Users\operator\.relmio\.env`,
    "failed to read ./managed/config.yml",
    "authentication failed with Bearer private-token",
    "SEARXNG_SECRET=private-value is invalid",
    "validation rejected arbitrary-private-value",
    "invalid\u0000diagnostic",
    "x".repeat(241),
  ];

  for (const detail of unsafeDetails) {
    await t.test(JSON.stringify(detail.slice(0, 40)), async (subtest) => {
      const homeDirectory = await testHome(subtest);
      const { runner } = createStackRunner();
      const failingRunner = async (spec) =>
        spec.args.join(" ").includes("config --quiet")
          ? { code: 1, stdout: "", stderr: detail }
          : runner(spec);
      let captured;

      await assert.rejects(async () => {
        try {
          await installLocalN8nStack({
            plan: plan({ assistantMode: "sandbox-with-searxng" }),
            secrets: {
              ngrokAuthtoken: "ngrok-private-token",
              basicAuthUsername: "operator",
              basicAuthPassword: "long-private-password",
            },
            publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
            homeDirectory,
            runProcess: failingRunner,
          });
        } catch (error) {
          captured = error;
          throw error;
        }
      });
      assert.equal(captured.message, "Local n8n Compose validation failed.");
      assert.equal(captured.message.includes(detail), false);
    });
  }
});


test("every local n8n production image is pinned by immutable digest", () => {
  for (const image of Object.values(LOCAL_N8N_STACK_IMAGES)) {
    assert.match(image, /@sha256:[a-f0-9]{64}$/u);
  }
  const installation = createLocalN8nStackInstallation({
    plan: plan(), randomBytes: (length) => Buffer.alloc(length, 9),
  });
  const compose = createLocalN8nStackComposeFile({ installation });
  assert.equal(compose.match(/^  n8n:\n    image: (.+)$/mu)?.[1],
    "docker.io/n8nio/n8n:2.50.17@sha256:8848c925e55a12bbaef741ed0b78d05d3423da9738a5202a7e9e971142f997eb");
  assert.equal(compose.match(/^  ngrok:\n    image: (.+)$/mu)?.[1],
    "docker.io/ngrok/ngrok:3.39.17-alpine-43aad0a@sha256:1b0b5f85e2e51e032888706fc1fd414c71366fa8ca238c2c749d1dcd7a10083e");
});

test("generated Compose healthchecks stay coupled to the installer readiness contract", () => {
  const installation = createLocalN8nStackInstallation({
    plan: plan({ assistantMode: "sandbox-with-searxng" }),
    randomBytes: (length) => Buffer.alloc(length, 9),
  });
  const compose = createLocalN8nStackComposeFile({ installation });
  const expectedHealthyServices = ["n8n", "ngrok", "relmio-sandbox-api"];

  assert.deepEqual(
    [...LOCAL_N8N_STACK_HEALTHY_SERVICES].sort(),
    [...expectedHealthyServices].sort(),
    "the readiness contract must retain the independently reviewed service set",
  );

  for (const service of expectedHealthyServices) {
    const serviceBlock = compose.match(
      new RegExp(`^  ${service}:\\n[\\s\\S]*?(?=^  [^ \\n][^\\n]*:\\n|^volumes:)`, "mu"),
    )?.[0];
    assert.equal(typeof serviceBlock, "string", `${service} must be generated`);
    assert.match(serviceBlock, /^    healthcheck:\n/m, `${service} must define a healthcheck`);
    assert.match(serviceBlock, /^      test: \[/m, `${service} healthcheck must have a test`);
  }

  const disabledCompose = createLocalN8nStackComposeFile({
    installation: createLocalN8nStackInstallation({
      plan: plan(),
      randomBytes: (length) => Buffer.alloc(length, 10),
    }),
  });
  assert.doesNotMatch(disabledCompose, /^  relmio-sandbox-api:/mu);
  assert.doesNotMatch(disabledCompose, /^  relmio-sandbox-api:[\\s\\S]*?healthcheck:/mu);
});

function expandComposeDoubleQuotedValue(value) {
  let expanded = "";
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character !== "\\") {
      expanded += character;
      continue;
    }

    const escaped = value[index + 1];
    const replacements = {
      "\\": "\\",
      "\"": "\"",
      "$": "$",
      a: "\x07",
      b: "\b",
      f: "\f",
      n: "\n",
      r: "\r",
      t: "\t",
      v: "\v",
    };
    if (Object.hasOwn(replacements, escaped)) {
      expanded += replacements[escaped];
      index += 1;
    } else {
      expanded += character;
    }
  }
  return expanded;
}

function parseComposeQuotedLiteral(literal) {
  const quote = literal[0];
  assert.ok(quote === "'" || quote === "\"");
  let previousCharacterIsEscape = false;
  let value = "";

  for (let index = 1; index < literal.length; index += 1) {
    const character = literal[index];
    if (character !== quote) {
      if (!previousCharacterIsEscape && character === "\\") {
        previousCharacterIsEscape = true;
        continue;
      }
      if (previousCharacterIsEscape) {
        previousCharacterIsEscape = false;
        value += "\\";
      }
      value += character;
      continue;
    }
    if (previousCharacterIsEscape) {
      previousCharacterIsEscape = false;
      value += character;
      continue;
    }

    assert.equal(literal.slice(index + 1), "");
    return quote === "'" ? value : expandComposeDoubleQuotedValue(value);
  }

  assert.fail("Compose quoted value was not terminated.");
}

function parseComposeQuotedEnvironment(content) {
  return Object.fromEntries(
    content.trimEnd().split("\n").map((line) => {
      const delimiter = line.indexOf("=");
      const name = line.slice(0, delimiter);
      const literal = line.slice(delimiter + 1);
      return [name, parseComposeQuotedLiteral(literal)];
    }),
  );
}

test("local n8n dotenv values round-trip Compose quoting edge combinations", () => {
  const installation = createLocalN8nStackInstallation({
    plan: plan({ assistantMode: "sandbox-with-searxng" }),
    randomBytes: (length) => Buffer.alloc(length, 0x19),
  });
  const runtimeSecrets = {
    n8nEncryptionKey: "a".repeat(64),
    sandboxApiKey: "b".repeat(43),
    runnerRegistrationToken: "c".repeat(43),
    runnerApiKey: "d".repeat(43),
    searxngSecret: "e".repeat(43),
  };

  for (const ngrokAuthtoken of [
    "ngrok-$UNBRACED",
    "ngrok-${BRACED}",
    "ngrok-'apostrophe",
    "ngrok-\\backslash",
    "ngrok-\\'backslash-before-apostrophe",
    "ngrok-\\\\'two-backslashes-before-apostrophe",
    "ngrok-\\\\\\'three-backslashes-before-apostrophe",
    'ngrok-"double-quote',
    'ngrok-\\$\'"${MIXED}',
  ]) {
    const environment = createLocalN8nStackEnv({
      installation,
      secrets: {
        ngrokAuthtoken,
        basicAuthUsername: "operator",
        basicAuthPassword: "long-private-password",
      },
      runtimeSecrets,
    });

    assert.deepEqual(parseComposeQuotedEnvironment(environment), {
      NGROK_AUTHTOKEN: ngrokAuthtoken,
      N8N_ENCRYPTION_KEY: runtimeSecrets.n8nEncryptionKey,
      NGROK_DOMAIN: installation.marker.ngrokHostname,
      N8N_LOCAL_PORT: String(installation.marker.n8nPort),
      GENERIC_TIMEZONE: installation.marker.timezone,
      SANDBOX_API_KEYS: runtimeSecrets.sandboxApiKey,
      SANDBOX_API_RUNNER_REGISTRATION_TOKEN:
        runtimeSecrets.runnerRegistrationToken,
      SANDBOX_API_RUNNER_API_KEY: runtimeSecrets.runnerApiKey,
      SEARXNG_SECRET: runtimeSecrets.searxngSecret,
    });
  }
});

test("traffic policy requires basic authentication without disclosing it in errors", () => {
  const policy = createNgrokTrafficPolicy({
    username: "operator",
    password: "very-secret-password",
  });
  assert.match(policy, /basic-auth/);
  assert.match(policy, /operator:very-secret-password/);
  const invalidPassword = "secret:colon-value";
  let errorMessage = "";
  assert.throws(
    () => {
      try {
        createNgrokTrafficPolicy({ username: "operator", password: invalidPassword });
      } catch (error) {
        errorMessage = error.message;
        throw error;
      }
    },
    /Basic Auth password must be 12–512 characters with no colon or line breaks\./,
  );
  assert.equal(errorMessage.includes(invalidPassword), false);
});

test("ngrok authtoken validation rejects pasted commands and whitespace without disclosing the value", async (t) => {
  for (const invalidAuthtoken of [
    " ngrok-private-token",
    "ngrok-private-token ",
    "ngrok private token",
    "ngrok config add-authtoken ngrok-private-token",
  ]) {
    let errorMessage = "";
    assert.throws(
      () => {
        try {
          validateLocalN8nStackSecrets({
            ngrokAuthtoken: invalidAuthtoken,
            basicAuthUsername: "operator",
            basicAuthPassword: "long-private-password",
          });
        } catch (error) {
          errorMessage = error.message;
          throw error;
        }
      },
      /Paste only the token value, not an ngrok command\./u,
    );
    assert.equal(errorMessage.includes(invalidAuthtoken), false);
  }

  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner();
  await assert.rejects(() => installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok config add-authtoken ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
  }), /Paste only the token value, not an ngrok command\./u);
  assert.equal(calls.length, 0);
  await assert.rejects(() => stat(join(homeDirectory, ".relmio", "local", "n8n-stack")));
});

async function testHome(t) {
  const value = await realpath(await mkdtemp(join(tmpdir(), "relmio-local-stack-")));
  t.after(() => rm(value, { recursive: true, force: true }));
  return value;
}

const TEST_PROCESS_START_IDENTITY = "relmio-test-process-start";
const STALE_LOCK_PID = 424_242;
const RECLAIM_LOCK_PID = 424_243;

function testProcessIdentity({ staleState = "dead" } = {}) {
  return async (pid) => {
    if (pid === process.pid) {
      return { state: "active", startIdentity: TEST_PROCESS_START_IDENTITY };
    }
    if (pid === STALE_LOCK_PID) {
      return staleState === "active"
        ? { state: "active", startIdentity: "reused-process-start" }
        : { state: staleState };
    }
    return { state: "ambiguous" };
  };
}

async function writeLifecycleLock(homeDirectory, {
  owner = {
    schemaVersion: 2,
    pid: STALE_LOCK_PID,
    processStartIdentity: "original-process-start",
    token: "11111111-1111-4111-8111-111111111111",
    publishedAtMs: Date.now() - 60_000,
  },
  modifiedAtMs = Date.now(),
} = {}) {
  const relmioRoot = join(homeDirectory, ".relmio");
  const localRoot = join(relmioRoot, "local");
  const lockPath = join(localRoot, "n8n-stack.lock");
  await mkdir(localRoot, { recursive: true, mode: 0o700 });
  await nodeFileSystem.writeFile(
    join(relmioRoot, ".managed-by-relmio-root.json"),
    `${JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" })}\n`,
    { mode: 0o600 },
  );
  await mkdir(lockPath, { mode: 0o700 });
  if (owner !== null) {
    const ownerPath = join(lockPath, ".owner.json");
    const contents = typeof owner === "string" ? owner : `${JSON.stringify(owner)}\n`;
    await nodeFileSystem.writeFile(ownerPath, contents, { mode: 0o600 });
    await nodeFileSystem.utimes(ownerPath, modifiedAtMs / 1000, modifiedAtMs / 1000);
    if (process.platform === "win32") {
      await lockDownLocalPath(lockPath, { platform: "win32" });
      await lockDownLocalPath(ownerPath, { platform: "win32", kind: "file" });
    }
  } else {
    await nodeFileSystem.utimes(lockPath, modifiedAtMs / 1000, modifiedAtMs / 1000);
    if (process.platform === "win32") {
      await lockDownLocalPath(lockPath, { platform: "win32" });
    }
  }
  return lockPath;
}

async function writeLifecycleReclaim(lockPath, {
  owner = {
    schemaVersion: 2,
    pid: RECLAIM_LOCK_PID,
    processStartIdentity: "reclaim-process-start",
    token: "33333333-3333-4333-8333-333333333333",
    publishedAtMs: Date.now() - 60_000,
  },
  modifiedAtMs = Date.now(),
} = {}) {
  const reclaimPath = join(lockPath, ".reclaim");
  await mkdir(reclaimPath, { mode: 0o700 });
  if (owner !== null) {
    const ownerPath = join(reclaimPath, ".owner.json");
    const contents = typeof owner === "string" ? owner : `${JSON.stringify(owner)}\n`;
    await nodeFileSystem.writeFile(ownerPath, contents, { mode: 0o600 });
    await nodeFileSystem.utimes(ownerPath, modifiedAtMs / 1000, modifiedAtMs / 1000);
    if (process.platform === "win32") {
      await lockDownLocalPath(reclaimPath, { platform: "win32" });
      await lockDownLocalPath(ownerPath, { platform: "win32", kind: "file" });
    }
  } else {
    await nodeFileSystem.utimes(reclaimPath, modifiedAtMs / 1000, modifiedAtMs / 1000);
    if (process.platform === "win32") {
      await lockDownLocalPath(reclaimPath, { platform: "win32" });
    }
  }
  return reclaimPath;
}

async function writeManagedStackMarker(homeDirectory, overrides = {}) {
  const installation = createLocalN8nStackInstallation({
    plan: plan(overrides),
    randomBytes: (length) => Buffer.alloc(length, 0x2a),
  });
  const installRoot = join(homeDirectory, ".relmio", "local", "n8n-stack");
  await mkdir(installRoot, { recursive: true, mode: 0o700 });
  await nodeFileSystem.writeFile(
    join(homeDirectory, ".relmio", ".managed-by-relmio-root.json"),
    `${JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" })}\n`,
    { mode: 0o600 },
  );
  await nodeFileSystem.writeFile(
    join(installRoot, ".managed-by-relmio.json"),
    `${JSON.stringify(installation.marker)}\n`,
    { mode: 0o600 },
  );
  await mkdir(join(installRoot, ".runtime"), { mode: 0o700 });
  await nodeFileSystem.writeFile(join(installRoot, ".env"), "N8N_ENCRYPTION_KEY=test-fixture\n", { mode: 0o600 });
  await nodeFileSystem.writeFile(join(installRoot, "docker-compose.yml"), "services: {}\n", { mode: 0o600 });
  await nodeFileSystem.writeFile(join(installRoot, "ngrok.yml"), "version: 3\n", { mode: 0o644 });
  await nodeFileSystem.writeFile(join(installRoot, ".runtime", "traffic-policy.yml"), "on_http_request: []\n", { mode: 0o600 });
  if (installation.marker.assistantMode === "sandbox-with-searxng") {
    await nodeFileSystem.writeFile(
      join(installRoot, ".runtime", "searxng-settings.yml"),
      "use_default_settings: true\n",
      { mode: 0o600 },
    );
  }
  return { installRoot, marker: installation.marker };
}

async function writeLegacyStack(homeDirectory) {
  const installRoot = join(homeDirectory, ".relmio", "local", "n8n-stack");
  await mkdir(join(installRoot, ".runtime"), { recursive: true, mode: 0o700 });
  const files = [
    [join(homeDirectory, ".relmio", ".managed-by-relmio-root.json"),
      `${JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" })}\n`, 0o600],
    [join(installRoot, ".managed-by-relmio.json"), `${JSON.stringify(legacyStackMarker(DOCKER_HOST))}\n`, 0o600],
    [join(installRoot, ".env"), LEGACY_STACK_ENV, 0o600],
    [join(installRoot, "docker-compose.yml"), LEGACY_STACK_COMPOSE, 0o600],
    [join(installRoot, "ngrok.yml"), LEGACY_STACK_NGROK_CONFIG, 0o644],
    [join(installRoot, ".runtime", "traffic-policy.yml"), LEGACY_STACK_TRAFFIC_POLICY, 0o600],
  ];
  for (const [path, contents, mode] of files) await nodeFileSystem.writeFile(path, contents, { mode });
  return { installRoot, files };
}

function createStatusFileSystem() {
  const mutations = [];
  const fileSystem = { ...nodeFileSystem };
  for (const method of [
    "appendFile",
    "chmod",
    "mkdir",
    "rename",
    "rm",
    "rmdir",
    "truncate",
    "unlink",
    "writeFile",
  ]) {
    fileSystem[method] = async (...args) => {
      mutations.push({ method, args });
      throw new Error(`Unexpected status mutation through ${method}.`);
    };
  }
  return { fileSystem, mutations };
}

function assertStatusProcessCallsAreReadOnly(calls) {
  for (const call of calls) {
    assert.equal(call.file, "docker");
    assert.ok(
      call.args.join(" ") ===
        "context inspect --format {{json .Endpoints.docker.Host}}" ||
      call.args.join(" ") === "context show" ||
      (call.args[0] === "compose" && call.args.includes("ps")) ||
      (call.args[0] === "ps" && call.args[1] === "--all") ||
      (["network", "volume"].includes(call.args[0]) && ["ls", "inspect"].includes(call.args[1])),
    );
  }
}

function assertOwnershipFormatsUseExplicitLabels(calls) {
  const ownershipCalls = calls.filter((call) =>
    (call.args[0] === "ps" && call.args[1] === "--all") ||
    (["network", "volume"].includes(call.args[0]) && call.args[1] === "ls"),
  );
  assert.notEqual(ownershipCalls.length, 0);
  for (const call of ownershipCalls) {
    const format = call.args.at(call.args.indexOf("--format") + 1);
    assert.equal(typeof format, "string");
    assert.doesNotMatch(format, /\.Labels|\{\{json \.\}\}/u);
    for (const label of OWNERSHIP_LABEL_KEYS) {
      assert.equal(format.includes(`.Label "${label}"`), true);
    }
  }
}

function createStackRunner({
  malformedPublisher = false,
  assistantMode = "disabled",
  publicAccess = "ngrok",
  assistantPublishers = [],
  assistantPublishersByService = {},
  contextHost = DOCKER_HOST,
  contextName = DOCKER_CONTEXT,
  ngrokExitedDuringStartup = false,
  partialUpFailure = false,
  partialResources = false,
  foreignProjectResource = false,
  downFailure = false,
  resourcesRemainAfterDown = false,
  resourcesRemainAfterDownAttempts = 0,
  initialResources = false,
  emptyComposeDependsOnLabel = false,
  malformedComposeLabel = null,
  ambiguousOwnershipMetadata = null,
  resourceInspectionFailure = false,
  resourceInspectionFailureAfterDown = false,
  initialServiceStates = {},
  assistantEgressNetworkInternal = false,
  serviceHealth = {},
  searxngSearchResult = {
    code: 0,
    stdout: JSON.stringify({ results: [] }),
    stderr: "",
  },
  startFailure = false,
  startWaitSupported = true,
  pullFailureOutput = null,
  startupFailureOutput = null,
  attachedContainers = [],
  n8nPublishedPort = 5678,
  n8nImage = LOCAL_N8N_STACK_IMAGES.n8n,
  ngrokImage = LOCAL_N8N_STACK_IMAGES.ngrok,
  // The pinned ngrok image declares port 4040; Docker lists it unbound when nothing publishes it.
  ngrokPublishers = [{ URL: "", PublishedPort: 0, TargetPort: 4040, Protocol: "tcp" }],
} = {}) {
  const calls = [];
  let up = false;
  let resourcesExist = initialResources;
  let downAttempts = 0;
  let containerGeneration = 0;
  const services = [
    "n8n",
    ...(publicAccess === "ngrok" ? ["ngrok"] : []),
    ...(assistantMode === "disabled"
      ? []
      : ["relmio-sandbox-certs", "relmio-sandbox-api", "relmio-sandbox-runner-1"]),
    ...(assistantMode === "sandbox-with-searxng" ? ["relmio-searxng"] : []),
  ];
  const runningServices = services.filter(
    (service) => service !== "relmio-sandbox-certs" && !(ngrokExitedDuringStartup && service === "ngrok"),
  );
  const resourceSnapshot = () => resourcesExist ? services.map((service, index) => ({
    Service: service,
    ID: (containerGeneration * services.length + index + 1).toString(16).padStart(64, "0"),
    Mounts: service === "n8n"
      ? [{ Type: "volume", Source: "owned-n8n-data", Destination: "/home/node/.n8n" }]
      : service.startsWith("relmio-sandbox-")
        ? [{ Type: "volume", Source: "owned-sandbox-tls", Destination: "/certs" }]
        : [],
  })) : [];
  const serviceState = (service) => {
    if (Object.hasOwn(initialServiceStates, service)) return initialServiceStates[service];
    if (!up) return "exited";
    if (service === "relmio-sandbox-certs") return "exited";
    if (ngrokExitedDuringStartup && service === "ngrok") return "exited";
    return "running";
  };
  const runner = async (spec) => {
    calls.push(spec);
    const joined = spec.args.join(" ");
    if (joined === "context inspect --format {{json .Endpoints.docker.Host}}") {
      return { code: 0, stdout: JSON.stringify(contextHost), stderr: "" };
    }
    if (joined === "context show") {
      return { code: 0, stdout: `${contextName}\n`, stderr: "" };
    }
    if (joined.includes("config --quiet")) return { code: 0, stdout: "", stderr: "" };
    if (joined.endsWith(" pull") && pullFailureOutput) return pullFailureOutput;
    if (joined.includes("up -d --wait")) {
      up = true;
      resourcesExist = true;
      containerGeneration += 1;
      return partialUpFailure || ngrokExitedDuringStartup
        ? startupFailureOutput ?? {
            code: 1,
            stdout: "n8n Healthy\nngrok Exited (1)\n",
            stderr: "dependency failed to start: ngrok exited (1)",
          }
        : { code: 0, stdout: "", stderr: "" };
    }
    if (joined.includes(" start ")) {
      if (!startWaitSupported && spec.args.includes("--wait")) {
        return { code: 1, stdout: "", stderr: "unknown flag: --wait" };
      }
      if (startFailure) return { code: 1, stdout: "", stderr: "start failed" };
      up = true;
      return { code: 0, stdout: "", stderr: "" };
    }
    if (joined.includes("down --volumes --remove-orphans")) {
      up = false;
      downAttempts += 1;
      if (!resourcesRemainAfterDown && downAttempts > resourcesRemainAfterDownAttempts) {
        resourcesExist = false;
      }
      return downFailure
        ? { code: 1, stdout: "", stderr: "compose reported cleanup failure" }
        : { code: 0, stdout: "", stderr: "" };
    }
    if (joined.includes("ps --status running --services")) {
      const currentRunningServices = runningServices.filter(
        (service) => serviceState(service) === "running",
      );
      return {
        code: 0,
        stdout: currentRunningServices.length > 0 ? `${currentRunningServices.join("\n")}\n` : "",
        stderr: "",
      };
    }
    if (
      joined.includes("exec -T relmio-sandbox-api wget -qO-") &&
      joined.includes("http://relmio-searxng:8080/search?q=relmio&format=json")
    ) {
      return searxngSearchResult;
    }
    if (joined.includes("ps --all --format json") || joined.includes("ps --format json")) {
      const service = spec.args.at(-1);
      if (!resourcesExist) return { code: 0, stdout: "", stderr: "" };
      const state = serviceState(service);
      return {
        code: 0,
        stdout: JSON.stringify({
          ...resourceSnapshot().find((row) => row.Service === service),
          Service: service,
          Image: service === "n8n" ? n8nImage : service === "ngrok" ? ngrokImage : undefined,
          State: state,
          Health: Object.hasOwn(serviceHealth, service)
            ? serviceHealth[service]
            : state === "running" ? "healthy" : "",
          Publishers: service === "n8n"
            ? [{ URL: "127.0.0.1", PublishedPort: n8nPublishedPort, TargetPort: 5678, Protocol: "tcp" }]
            : service !== "ngrok"
              ? assistantPublishersByService[service] ?? assistantPublishers
              : malformedPublisher
                ? [{ URL: "0.0.0.0", PublishedPort: 4040, TargetPort: 4040, Protocol: "tcp" }]
                : ngrokPublishers,
        }),
        stderr: "",
      };
    }
    if (spec.args[0] === "network" && spec.args[1] === "inspect" &&
        spec.args.includes("{{json .}}")) {
      const name = spec.args.at(-1);
      const project = name.split("_")[0];
      const installId = project.slice(-32);
      const labels = {
        "com.docker.compose.project": project,
        "io.relmio.managed": "true",
        "io.relmio.target": LOCAL_N8N_STACK_TARGET,
        "io.relmio.install": installId,
        "io.relmio.project": project,
      };
      return { code: 0, stdout: JSON.stringify({ Name: name, Labels: labels,
        Containers: Object.fromEntries(attachedContainers.map(item => [item.id, { Name: item.name }])) }), stderr: "" };
    }
    if (spec.args[0] === "image" && spec.args[1] === "inspect") {
      return { code: 0, stdout: JSON.stringify({ Id: `sha256:${"1".repeat(64)}` }) };
    }
    if (spec.args[1] === "inspect" && /(?:-n8n-1|_n8n-data)$/u.test(spec.args.at(-1))) {
      const projectName = spec.args.at(-1).replace(/(?:-n8n-1|_n8n-data)$/u, "");
      const name = `${projectName}_n8n-data`;
      const mount = `/var/lib/docker/volumes/${name}/_data`;
      const labels = { "io.relmio.target": LOCAL_N8N_STACK_TARGET, "io.relmio.managed": "true",
        "io.relmio.install": projectName.slice(-32), "io.relmio.project": projectName, "com.docker.compose.project": projectName };
      return { code: 0, stdout: JSON.stringify(spec.args[0] === "volume"
        ? { Name: name, Mountpoint: mount, CreatedAt: "2026-01-02T00:00:00Z", Scope: "local", Driver: "local",
          Labels: { ...labels, "com.docker.compose.volume": "n8n-data" } }
        : { Id: resourceSnapshot()[0].ID, Name: `/${projectName}-n8n-1`, Image: `sha256:${"1".repeat(64)}`,
          Config: { Image: n8nImage, Labels: { ...labels, "com.docker.compose.service": "n8n" } }, HostConfig: {},
          Mounts: [{ Name: name, Source: mount, Destination: "/home/node/.n8n", RW: true, Type: "volume" }] }) };
    }
    if (spec.args[0] === "container" && spec.args[1] === "inspect") {
      const item = attachedContainers.find(candidate => candidate.id === spec.args.at(-1));
      return item
        ? { code: 0, stdout: JSON.stringify({ Id: item.id, Name: `/${item.name}`,
            Config: { Labels: { "io.relmio.target": item.target } } }), stderr: "" }
        : { code: 1, stdout: "", stderr: "" };
    }
    if (spec.args[0] === "network" && spec.args[1] === "inspect") {
      return {
        code: 0,
        stdout: assistantEgressNetworkInternal ? "true\n" : "false\n",
        stderr: "",
      };
    }
    const project = spec.args.find((value) => value.startsWith("label=com.docker.compose.project="))?.split("=").at(-1);
    const installId = project?.slice(-32);
    const availableLabels = {
      "com.docker.compose.project": project,
      ...(emptyComposeDependsOnLabel ? { "com.docker.compose.depends_on": "" } : {}),
      ...(ambiguousOwnershipMetadata === "embedded-comma-pseudo"
        ? { "com.example.note": "untrusted,io.relmio.managed=true" }
        : {
            "io.relmio.managed": ambiguousOwnershipMetadata === "duplicate-expected"
              ? "false,io.relmio.managed=true"
              : "true",
          }),
      "io.relmio.target": LOCAL_N8N_STACK_TARGET,
      "io.relmio.install": installId,
      "io.relmio.project": project,
    };
    const labels = [
      ...Object.entries(availableLabels).map(([key, value]) => `${key}=${value}`),
      ...(malformedComposeLabel === null ? [] : [malformedComposeLabel]),
    ].join(",");
    const explicitLabels = Object.fromEntries(
      OWNERSHIP_LABEL_KEYS.map((key) => [key, availableLabels[key] ?? ""]),
    );
    const explicitOwnershipFormat = spec.args.find(
      (value) => typeof value === "string" && value.includes('.Label "io.relmio.managed"'),
    );
    const ownershipRow = (Name, Labels = explicitLabels) => explicitOwnershipFormat
      ? { Name, Labels }
      : { Name, Labels: labels };
    if (spec.args[0] === "ps" && project) {
      if (resourceInspectionFailure || (resourceInspectionFailureAfterDown && downAttempts > 0)) {
        return { code: 1, stdout: "", stderr: "post-cleanup inspection unavailable" };
      }
      if (!resourcesExist) return { code: 0, stdout: "", stderr: "" };
      const listedServices = partialResources ? ["n8n"] : services;
      const rows = listedServices.map((service) => JSON.stringify(
        ownershipRow(`${project}-${service}-1`),
      ));
      if (foreignProjectResource) {
        rows.push(JSON.stringify({
          ...ownershipRow(`${project}-foreign-1`, {
            ...explicitLabels,
            "io.relmio.install": "f".repeat(32),
          }),
          ...(explicitOwnershipFormat ? {} : {
            Labels: `com.docker.compose.project=${project},io.relmio.managed=true,io.relmio.target=${LOCAL_N8N_STACK_TARGET},io.relmio.install=${"f".repeat(32)},io.relmio.project=${project},com.docker.compose.service=foreign`,
          }),
        }));
      }
      return {
        code: 0,
        stdout: rows.join("\n"),
        stderr: "",
      };
    }
    if ((spec.args[0] === "volume" || spec.args[0] === "network") && project) {
      if (!resourcesExist) return { code: 0, stdout: "", stderr: "" };
      const names = spec.args[0] === "volume"
        ? [`${project}_n8n-data`, ...(assistantMode === "disabled" ? [] : [`${project}_sandbox-tls`])]
        : [`${project}_edge`, ...(assistantMode === "disabled" ? [] : [`${project}_assistant-shared`, `${project}_assistant-internal`])];
      return {
        code: 0,
        stdout: (partialResources ? [] : names).map((Name) => JSON.stringify(ownershipRow(Name))).join("\n"),
        stderr: "",
      };
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  return { calls, runner, resourceSnapshot };
}

test("managed local n8n status is safely negative when the install root is absent", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner();
  const { fileSystem, mutations } = createStatusFileSystem();

  assert.deepEqual(await getLocalN8nStackStatus({
    homeDirectory,
    runProcess: runner,
    fileSystem,
  }), { managed: false, state: "absent" });
  assert.deepEqual(calls, []);
  assert.deepEqual(mutations, []);
});

test("managed local n8n status fails closed when the configured root is invalid", async () => {
  const { calls, runner } = createStackRunner();
  const { fileSystem, mutations } = createStatusFileSystem();

  assert.deepEqual(await getLocalN8nStackStatus({
    env: { RELMIO_HOME: "relative/.relmio" },
    homeDirectory: "/Users/fixture",
    runProcess: runner,
    fileSystem,
  }), { managed: false, state: "unavailable" });
  assert.deepEqual(calls, []);
  assert.deepEqual(mutations, []);
});

test("restart status confirms valid root ownership and an owned resource subset without mutations", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const { calls, runner } = createStackRunner({
    initialResources: true,
    partialResources: true,
    emptyComposeDependsOnLabel: true,
  });
  const { fileSystem, mutations } = createStatusFileSystem();

  assert.deepEqual(await getLocalN8nStackStatus({
    homeDirectory,
    runProcess: runner,
    fileSystem,
  }), { managed: true, state: "partial" });
  assertStatusProcessCallsAreReadOnly(calls);
  assertOwnershipFormatsUseExplicitLabels(calls);
  assert.deepEqual(mutations, []);
});

test("restart status requires a valid managed-root ownership marker", async (t) => {
  for (const rootMarkerState of ["absent", "corrupt"]) {
    await t.test(rootMarkerState, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      await writeManagedStackMarker(homeDirectory);
      const rootMarkerPath = join(homeDirectory, ".relmio", ".managed-by-relmio-root.json");
      if (rootMarkerState === "absent") await rm(rootMarkerPath);
      else await nodeFileSystem.writeFile(rootMarkerPath, "{\"schemaVersion\":1,\"kind\":\"foreign-root\"}\n");
      const { calls, runner } = createStackRunner({ initialResources: true });
      const { fileSystem, mutations } = createStatusFileSystem();

      assert.deepEqual(await getLocalN8nStackStatus({
        homeDirectory,
        runProcess: runner,
        fileSystem,
      }), { managed: false, state: "unavailable" });
      assert.deepEqual(calls, []);
      assert.deepEqual(mutations, []);
    });
  }
});

test("restart status rejects a symbolic-link managed-root marker", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const rootMarkerPath = join(homeDirectory, ".relmio", ".managed-by-relmio-root.json");
  const { calls, runner } = createStackRunner({ initialResources: true });
  const { fileSystem: readOnlyFileSystem, mutations } = createStatusFileSystem();
  const fileSystem = {
    ...readOnlyFileSystem,
    async lstat(path) {
      if (path === rootMarkerPath) {
        return {
          isFile: () => true,
          isSymbolicLink: () => true,
        };
      }
      return readOnlyFileSystem.lstat(path);
    },
  };

  assert.deepEqual(await getLocalN8nStackStatus({
    homeDirectory,
    runProcess: runner,
    fileSystem,
  }), { managed: false, state: "unavailable" });
  assert.deepEqual(calls, []);
  assert.deepEqual(mutations, []);
});

test("restart status rejects an unsafe managed root without mutating it", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const relmioRoot = join(homeDirectory, ".relmio");
  const { calls, runner } = createStackRunner({ initialResources: true });
  const { fileSystem: readOnlyFileSystem, mutations } = createStatusFileSystem();
  const fileSystem = {
    ...readOnlyFileSystem,
    async lstat(path) {
      if (path === relmioRoot) {
        return {
          isDirectory: () => false,
          isSymbolicLink: () => false,
        };
      }
      return readOnlyFileSystem.lstat(path);
    },
  };

  assert.deepEqual(await getLocalN8nStackStatus({
    homeDirectory,
    runProcess: runner,
    fileSystem,
  }), { managed: false, state: "unavailable" });
  assert.deepEqual(calls, []);
  assert.deepEqual(mutations, []);
});

test("restart status keeps stale exact-marker files recoverable with a valid root and zero resources", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const { calls, runner } = createStackRunner();
  const { fileSystem, mutations } = createStatusFileSystem();

  assert.deepEqual(await getLocalN8nStackStatus({
    homeDirectory,
    runProcess: runner,
    fileSystem,
  }), { managed: true, state: "partial" });
  assertStatusProcessCallsAreReadOnly(calls);
  assert.deepEqual(mutations, []);
});

test("managed local n8n status fails closed for unmanaged markers and foreign resources", async (t) => {
  const unmanagedHome = await testHome(t);
  const { installRoot, marker } = await writeManagedStackMarker(unmanagedHome);
  await nodeFileSystem.writeFile(
    join(installRoot, ".managed-by-relmio.json"),
    `${JSON.stringify({ ...marker, foreign: true })}\n`,
  );
  const unmanagedRunner = createStackRunner({ initialResources: true });
  assert.deepEqual(await getLocalN8nStackStatus({
    homeDirectory: unmanagedHome,
    runProcess: unmanagedRunner.runner,
  }), { managed: false, state: "unavailable" });
  assert.deepEqual(unmanagedRunner.calls, []);

  const foreignHome = await testHome(t);
  await writeManagedStackMarker(foreignHome);
  const foreignRunner = createStackRunner({
    initialResources: true,
    foreignProjectResource: true,
  });
  assert.deepEqual(await getLocalN8nStackStatus({
    homeDirectory: foreignHome,
    runProcess: foreignRunner.runner,
  }), { managed: false, state: "unavailable" });
  assertStatusProcessCallsAreReadOnly(foreignRunner.calls);
});

test("managed local n8n status fails closed when resource attestation is unavailable", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const { calls, runner } = createStackRunner({
    initialResources: true,
    resourceInspectionFailure: true,
  });

  assert.deepEqual(await getLocalN8nStackStatus({
    homeDirectory,
    runProcess: runner,
  }), { managed: false, state: "unavailable" });
  assertStatusProcessCallsAreReadOnly(calls);
});

test("managed local n8n status isolates ownership from unrelated malformed aggregate labels", async (t) => {
  for (const malformedComposeLabel of ["=missing-key", "missing-equals"]) {
    await t.test(malformedComposeLabel, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      await writeManagedStackMarker(homeDirectory);
      const { calls, runner } = createStackRunner({
        initialResources: true,
        malformedComposeLabel,
      });

      assert.deepEqual(await getLocalN8nStackStatus({
        homeDirectory,
        runProcess: runner,
      }), { managed: true, state: "stopped" });
      assertStatusProcessCallsAreReadOnly(calls);
      assertOwnershipFormatsUseExplicitLabels(calls);
    });
  }
});

const AMBIGUOUS_OWNERSHIP_METADATA_CASES = [
  "duplicate-expected",
  "embedded-comma-pseudo",
];

test("status fails closed for duplicate and comma-injected ownership label metadata", async (t) => {
  for (const ambiguousOwnershipMetadata of AMBIGUOUS_OWNERSHIP_METADATA_CASES) {
    await t.test(ambiguousOwnershipMetadata, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      await writeManagedStackMarker(homeDirectory);
      const { calls, runner } = createStackRunner({
        initialResources: true,
        ambiguousOwnershipMetadata,
      });

      assert.deepEqual(await getLocalN8nStackStatus({
        homeDirectory,
        runProcess: runner,
      }), { managed: false, state: "unavailable" });
      assertStatusProcessCallsAreReadOnly(calls);
      assertOwnershipFormatsUseExplicitLabels(calls);
    });
  }
});

test("install refuses duplicate and comma-injected ownership metadata without cleanup", async (t) => {
  for (const ambiguousOwnershipMetadata of AMBIGUOUS_OWNERSHIP_METADATA_CASES) {
    await t.test(ambiguousOwnershipMetadata, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      const { calls, runner } = createStackRunner({ ambiguousOwnershipMetadata });

      await assert.rejects(() => installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
      }), /ownership could not be safely confirmed/u);
      assert.equal(
        calls.some((call) => call.args.join(" ").includes("down --volumes --remove-orphans")),
        false,
      );
      assertOwnershipFormatsUseExplicitLabels(calls);
      await stat(join(homeDirectory, ".relmio", "local", "n8n-stack", ".managed-by-relmio.json"));
    });
  }
});

test("removal refuses duplicate and comma-injected ownership metadata without Docker writes", async (t) => {
  for (const ambiguousOwnershipMetadata of AMBIGUOUS_OWNERSHIP_METADATA_CASES) {
    await t.test(ambiguousOwnershipMetadata, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      await writeManagedStackMarker(homeDirectory);
      const { calls, runner } = createStackRunner({
        initialResources: true,
        ambiguousOwnershipMetadata,
      });

      await assert.rejects(() => removeLocalN8nStack({
        homeDirectory,
        runProcess: runner,
        confirmation: "REMOVE_LOCAL_N8N_STACK",
      }), /ownership could not be safely confirmed/u);
      assert.equal(
        calls.some((call) => call.args.join(" ").includes("down --volumes --remove-orphans")),
        false,
      );
      assertOwnershipFormatsUseExplicitLabels(calls);
      await stat(join(homeDirectory, ".relmio", "local", "n8n-stack", ".managed-by-relmio.json"));
    });
  }
});

test("managed local n8n status fails closed when the current Docker host or context differs", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const { calls, runner } = createStackRunner({
    initialResources: true,
    contextHost: process.platform === "win32"
      ? DOCKER_HOST
      : "unix:///run/user/1000/docker.sock",
    contextName: process.platform === "win32" ? "default" : DOCKER_CONTEXT,
  });

  assert.deepEqual(await getLocalN8nStackStatus({
    homeDirectory,
    runProcess: runner,
  }), { managed: false, state: "unavailable" });
  assertStatusProcessCallsAreReadOnly(calls);
  assert.equal(calls.some((entry) => ["ps", "network", "volume"].includes(entry.args[0])), false);
});

test("managed local n8n status distinguishes exact healthy, exact stopped, partial, and unavailable states", async (t) => {
  const cases = [
    {
      name: "healthy exact stack",
      runner: () => createStackRunner({
        initialResources: true,
        initialServiceStates: { n8n: "running", ngrok: "running" },
      }),
      expected: { managed: true, state: "healthy" },
    },
    {
      name: "stopped exact stack",
      runner: () => createStackRunner({ initialResources: true }),
      expected: { managed: true, state: "stopped" },
    },
    {
      name: "mixed runtime state",
      runner: () => createStackRunner({
        initialResources: true,
        initialServiceStates: { n8n: "running", ngrok: "exited" },
      }),
      expected: { managed: true, state: "partial" },
    },
    {
      name: "unavailable ownership metadata",
      runner: () => createStackRunner({
        initialResources: true,
        ambiguousOwnershipMetadata: "duplicate-expected",
      }),
      expected: { managed: false, state: "unavailable" },
    },
  ];

  for (const scenario of cases) {
    await t.test(scenario.name, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      await writeManagedStackMarker(homeDirectory);
      const { calls, runner } = scenario.runner();
      const { fileSystem, mutations } = createStatusFileSystem();
      assert.deepEqual(await getLocalN8nStackStatus({
        homeDirectory,
        runProcess: runner,
        fileSystem,
      }), scenario.expected);
      assertStatusProcessCallsAreReadOnly(calls);
      assert.deepEqual(mutations, []);
    });
  }
});

test("exact owned status exposes a sanitized dashboard snapshot without changing coarse enumeration", async (t) => {
  const homeDirectory = await testHome(t);
  const { marker } = await writeManagedStackMarker(homeDirectory, {
    assistantMode: "sandbox-with-searxng",
  });
  const { runner } = createStackRunner({
    assistantMode: "sandbox-with-searxng",
    initialResources: true,
  });

  const result = await getLocalN8nStackStatus({ homeDirectory, runProcess: runner });
  assert.deepEqual(
    { managed: result.managed, state: result.state },
    { managed: true, state: "stopped" },
  );
  assert.deepEqual(Object.keys(result), ["managed", "state"]);
  assert.deepEqual(result.snapshot, {
    target: "local-n8n-stack",
    publicAccess: "ngrok",
    localUrl: "http://localhost:5678",
    ngrokPublicUrl: "https://relmio-demo.ngrok.app",
    n8nContainerName: `${marker.projectName}-n8n-1`,
    networkName: `${marker.projectName}_edge`,
    assistantMode: "sandbox-with-searxng",
    endpoints: {
      n8nLocal: "http://localhost:5678",
      ngrokPublic: "https://relmio-demo.ngrok.app",
    },
    components: {
      n8n: true,
      ngrok: true,
      codeSandbox: true,
      searxng: true,
    },
    canResume: true,
    canRemove: true,
  });
  const serialized = JSON.stringify(result.snapshot);
  assert.doesNotMatch(serialized, /projectName|dockerHost|managedPath|\.relmio|secret|token|error/iu);
});

test("owned status warns only for older n8n images and never exposes Docker image text", async t => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  for (const [n8nImage, warn] of [
    ["n8nio/n8n:2.50.9", true],
    ["docker.io/n8nio/n8n:2.42.5", true],
    ["n8nio/n8n@sha256:cfe2704ff858395503d42548206c2c99ea351a205e941063a9d9b77b0f404478", true],
    [LOCAL_N8N_STACK_IMAGES.n8n, false],
    ["n8nio/n8n:2.50.18", false],
    ["n8nio/n8n:3.0.0", false],
    ["other/n8nio/n8n:2.42.5", false],
    ["n8nio/n8n:2.42.5\nsecret", false],
    [null, false],
  ]) {
    const { runner } = createStackRunner({ initialResources: true, n8nImage });
    const status = await getLocalN8nStackStatus({ homeDirectory, runProcess: runner });
    assert.equal(status.state, "stopped");
    assert.equal(status.snapshot.canResume, true);
    assert.equal(status.snapshot.n8nUpdateAvailable, warn ? true : undefined);
    assert.doesNotMatch(JSON.stringify(status.snapshot), /n8nio|sha256|secret/u);
  }
});

test("status omits dashboard snapshots until exact ownership attestation succeeds", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const { runner } = createStackRunner({
    initialResources: true,
    partialResources: true,
  });

  const result = await getLocalN8nStackStatus({ homeDirectory, runProcess: runner });
  assert.deepEqual(result, { managed: true, state: "partial" });
  assert.equal(result.snapshot, undefined);
});

test("resume starts only an exact owner-attested stopped stack", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory, { assistantMode: "sandbox" });
  const { calls, runner } = createStackRunner({
    assistantMode: "sandbox",
    initialResources: true,
  });

  const result = await resumeLocalN8nStack({
    confirmed: true,
    homeDirectory,
    runProcess: runner,
  });

  assert.partialDeepStrictEqual(result, {
    target: "local-n8n-stack",
    resumed: true,
    deploymentMode: "resumed-owned-disposable-stack",
    publicAccess: "ngrok",
    localUrl: "http://localhost:5678",
    assistantMode: "sandbox",
  });
  const start = calls.find((call) => call.args.includes("start"));
  assert.ok(start);
  assert.deepEqual(start.args.slice(start.args.indexOf("start"), -4), ["start"]);
  assert.equal(start.timeoutMs, LOCAL_N8N_STACK_COMPOSE_UP_TIMEOUT_MS);
  assert.deepEqual(start.args.slice(-4), [
    "n8n",
    "ngrok",
    "relmio-sandbox-api",
    "relmio-sandbox-runner-1",
  ]);
  assert.equal(calls.some((call) => call.args.includes("up")), false);
  assert.equal(calls.some((call) => call.args.includes("down")), false);
  assert.equal(calls.some((call) => call.args.includes("--volumes")), false);
  assert.equal(calls.some((call) => call.args.includes("relmio-sandbox-certs") && call.args.includes("start")), false);
  assert.equal(calls.filter((call) =>
    call.args[0] === "network" && call.args[1] === "inspect" &&
    call.args.includes("{{json .Internal}}")
  ).length, 4);
});

test("resume supports Compose v2.27 without start wait flags", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const { calls, runner } = createStackRunner({
    initialResources: true,
    startWaitSupported: false,
  });
  const result = await resumeLocalN8nStack({
    confirmed: true, homeDirectory, runProcess: runner,
  });
  assert.equal(result.resumed, true);
  const start = calls.find((call) => call.args.includes("start"));
  assert.deepEqual(start.args.slice(start.args.indexOf("start")), ["start", "n8n", "ngrok"]);
  assert.equal(calls.some((call) => call.args.includes("up") || call.args.includes("down")), false);
});

test("resume waits for existing n8n health before runtime verification", async (t) => {
  for (const startWaitSupported of [false, true]) {
    await t.test(startWaitSupported ? "modern Compose" : "Compose v2.27", async (subtest) => {
      const homeDirectory = await testHome(subtest);
      const { installRoot } = await writeManagedStackMarker(homeDirectory, {
        assistantMode: "sandbox-with-searxng",
      });
      const preservedPaths = [
        ".managed-by-relmio.json", "docker-compose.yml", ".env", "ngrok.yml",
        ".runtime/traffic-policy.yml", ".runtime/searxng-settings.yml",
      ];
      const filesBefore = await Promise.all(preservedPaths.map((name) => nodeFileSystem.readFile(join(installRoot, name))));
      const serviceHealth = { n8n: "starting", "relmio-sandbox-api": "starting" };
      const initialServiceStates = { "relmio-sandbox-runner-1": "exited" };
      const { calls, runner, resourceSnapshot } = createStackRunner({
        initialResources: true, assistantMode: "sandbox-with-searxng", serviceHealth, startWaitSupported,
        initialServiceStates,
      });
      const resourcesBefore = resourceSnapshot();
      const waits = [];
      let readinessClock = 0;
      const result = await resumeLocalN8nStack({
        confirmed: true, homeDirectory, runProcess: runner,
        readinessNow: () => readinessClock,
        async wait(milliseconds) {
          waits.push(milliseconds);
          readinessClock += milliseconds;
          serviceHealth.n8n = "healthy";
          initialServiceStates["relmio-sandbox-runner-1"] = "running";
          if (waits.length === 2) serviceHealth["relmio-sandbox-api"] = "healthy";
        },
      });
      assert.equal(result.resumed, true);
      assert.deepEqual(waits, [1000, 1000]);
      const start = calls.find((call) => call.args.includes("start"));
      assert.deepEqual(start.args.slice(start.args.indexOf("start")), [
        "start", "n8n", "ngrok", "relmio-sandbox-api", "relmio-sandbox-runner-1", "relmio-searxng",
      ]);
      assert.equal(calls.filter((call) => call.args.includes("start")).length, 1);
      assert.equal(calls.some((call) => call.args.some((arg) => ["up", "down", "restart", "stop", "rm", "build", "pull"].includes(arg))), false);
      assert.deepEqual(resourceSnapshot(), resourcesBefore, "owned fixture container IDs and mounts are unchanged");
      assert.deepEqual(await Promise.all(preservedPaths.map((name) => nodeFileSystem.readFile(join(installRoot, name)))), filesBefore);
      const readinessCalls = calls.slice(calls.indexOf(start) + 1);
      assert.ok(readinessCalls.every((call) => call.timeoutMs > 0 && call.timeoutMs <= 180_000));
      assert.equal(readinessCalls.at(-1).timeoutMs, 178_000);
    });
  }
});

test("resume retries failed or empty service-state reads until ready or the deadline", async (t) => {
  for (const failure of ["throw", "exit", "empty", "malformed"]) {
    for (const persistent of [false, true]) {
      await t.test(`${failure}: ${persistent ? "deadline" : "recovery"}`, async (subtest) => {
        const homeDirectory = await testHome(subtest);
        const { installRoot } = await writeManagedStackMarker(homeDirectory);
        const paths = [".managed-by-relmio.json", "docker-compose.yml", ".env"];
        const before = await Promise.all(paths.map((name) => nodeFileSystem.readFile(join(installRoot, name))));
        const { calls, runner, resourceSnapshot } = createStackRunner({ initialResources: true });
        const resourcesBefore = resourceSnapshot();
        let started = false;
        let reads = 0;
        let readinessClock = 0;
        const pending = resumeLocalN8nStack({
          confirmed: true, homeDirectory,
          readinessNow: () => readinessClock,
          async wait(milliseconds) { readinessClock += milliseconds; },
          async runProcess(spec) {
            const result = await runner(spec);
            if (spec.args.includes("start")) started = true;
            if (started && spec.args[0] === "compose" && spec.args.includes("--all") &&
                spec.args.at(-1) === "n8n" && (++reads <= 2 || persistent)) {
              if (failure === "throw") throw new Error("temporary inspection failure");
              return { ...result, code: failure === "exit" ? 1 : 0,
                stdout: failure === "malformed" ? "invalid json" : "" };
            }
            return result;
          },
        });
        if (persistent) {
          await assert.rejects(pending, /resumed local n8n stack did not become ready in time/u);
          assert.equal(readinessClock, LOCAL_N8N_STACK_COMPOSE_WAIT_TIMEOUT_SECONDS * 1000);
        } else {
          assert.equal((await pending).resumed, true);
          assert.equal(readinessClock, 2000);
        }
        assert.equal(calls.filter((call) => call.args.includes("start")).length, 1);
        assert.equal(calls.some((call) => call.args.some((arg) => ["up", "down", "restart", "stop", "rm"].includes(arg))), false);
        assert.deepEqual(resourceSnapshot(), resourcesBefore);
        assert.deepEqual(await Promise.all(paths.map((name) => nodeFileSystem.readFile(join(installRoot, name)))), before);
      });
    }
  }
});

test("resume readiness deadline preserves resources and files on modern and older Compose", async (t) => {
  for (const startWaitSupported of [false, true]) {
    await t.test(startWaitSupported ? "modern Compose" : "Compose v2.27", async (subtest) => {
      const homeDirectory = await testHome(subtest);
      const { installRoot } = await writeManagedStackMarker(homeDirectory);
      const preservedPaths = [".managed-by-relmio.json", "docker-compose.yml", ".env"];
      const filesBefore = await Promise.all(preservedPaths.map((name) => nodeFileSystem.readFile(join(installRoot, name))));
      const { calls, runner, resourceSnapshot } = createStackRunner({
        initialResources: true, startWaitSupported, serviceHealth: { n8n: "starting" },
      });
      const resourcesBefore = resourceSnapshot();
      let readinessClock = 0;
      let waitCount = 0;
      await assert.rejects(() => resumeLocalN8nStack({
        confirmed: true, homeDirectory, runProcess: runner,
        readinessNow: () => readinessClock,
        async wait(milliseconds) {
          assert.equal(milliseconds, 1000);
          readinessClock += milliseconds;
          waitCount += 1;
        },
      }), /resumed local n8n stack did not become ready in time/u);
      assert.equal(readinessClock, LOCAL_N8N_STACK_COMPOSE_WAIT_TIMEOUT_SECONDS * 1000);
      assert.equal(waitCount, LOCAL_N8N_STACK_COMPOSE_WAIT_TIMEOUT_SECONDS);
      assert.equal(calls.filter((call) => call.args.includes("start")).length, 1);
      assert.equal(calls.some((call) => call.args.some((arg) => ["up", "down", "restart", "stop", "rm", "build", "pull"].includes(arg))), false);
      assert.equal(calls.at(-1).timeoutMs, 1000);
      assert.deepEqual(resourceSnapshot(), resourcesBefore);
      assert.deepEqual(await Promise.all(preservedPaths.map((name) => nodeFileSystem.readFile(join(installRoot, name)))), filesBefore);
    });
  }
});

test("resume readiness command latency reduces the remaining wait and command budget", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const { calls, runner } = createStackRunner({
    initialResources: true, serviceHealth: { n8n: "starting" }, startWaitSupported: false,
  });
  let readinessClock = 0;
  let started = false;
  const waits = [];
  await assert.rejects(() => resumeLocalN8nStack({
    confirmed: true, homeDirectory,
    readinessNow: () => readinessClock,
    async wait(milliseconds) {
      waits.push(milliseconds);
      readinessClock += milliseconds;
    },
    async runProcess(spec) {
      const result = await runner(spec);
      if (spec.args.includes("start")) started = true;
      if (started && spec.args[0] === "compose" && spec.args.includes("--all")) {
        if (spec.args.at(-1) === "n8n") {
          assert.equal(spec.timeoutMs, 180_000);
          readinessClock += 179_500;
        } else {
          assert.equal(spec.timeoutMs, 500);
          readinessClock += 300;
        }
      }
      return result;
    },
  }), /resumed local n8n stack did not become ready in time/u);
  assert.deepEqual(waits, [200]);
  assert.equal(readinessClock, 180_000);
  assert.equal(calls.at(-1).timeoutMs, 500);
  assert.equal(calls.filter((call) => call.args.includes("start")).length, 1);
});

test("resume rejects healthy inspection output that arrives at the readiness deadline", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const { calls, runner, resourceSnapshot } = createStackRunner({ initialResources: true });
  const resourcesBefore = resourceSnapshot();
  let readinessClock = 0;
  let started = false;
  await assert.rejects(() => resumeLocalN8nStack({
    confirmed: true, homeDirectory,
    readinessNow: () => readinessClock,
    async wait() { assert.fail("Late healthy output must fail before sleeping"); },
    async runProcess(spec) {
      const result = await runner(spec);
      if (spec.args.includes("start")) started = true;
      if (started && spec.args[0] === "compose" && spec.args.includes("--all")) readinessClock += spec.timeoutMs;
      return result;
    },
  }), /resumed local n8n stack did not become ready in time/u);
  assert.equal(readinessClock, 180_000);
  assert.equal(calls.at(-1).args.at(-1), "n8n");
  assert.deepEqual(resourceSnapshot(), resourcesBefore);
  assert.equal(calls.some((call) => call.args.includes("up") || call.args.includes("down")), false);
});

test("resume retains final host publication verification after readiness", async (t) => {
  const homeDirectory = await testHome(t);
  const { installRoot } = await writeManagedStackMarker(homeDirectory);
  const { calls, runner, resourceSnapshot } = createStackRunner({
    initialResources: true, malformedPublisher: true,
  });
  const resourcesBefore = resourceSnapshot();
  await assert.rejects(() => resumeLocalN8nStack({
    confirmed: true, homeDirectory, runProcess: runner,
    async wait() { assert.fail("Ready services must reach final publication verification immediately"); },
  }), /ngrok/u);
  assert.deepEqual(resourceSnapshot(), resourcesBefore);
  assert.equal(calls.some((call) => call.args.includes("up") || call.args.includes("down")), false);
  assert.equal((await stat(join(installRoot, "docker-compose.yml"))).isFile(), true);
});

test("resume bounds final runtime verification by the same readiness deadline", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory);
  const { calls, runner } = createStackRunner({ initialResources: true });
  let readinessClock = 0;
  let started = false;
  await assert.rejects(() => resumeLocalN8nStack({
    confirmed: true, homeDirectory,
    readinessNow: () => readinessClock,
    async wait() { assert.fail("Ready services must reach final verification immediately"); },
    async runProcess(spec) {
      const result = await runner(spec);
      if (spec.args.includes("start")) started = true;
      if (started && spec.args.includes("--status")) readinessClock += spec.timeoutMs;
      return result;
    },
  }), /resumed local n8n stack did not become ready in time/u);
  assert.equal(readinessClock, 180_000);
  assert.equal(calls.at(-1).args.includes("--status"), true);
  assert.equal(calls.filter((call) => call.args.includes("start")).length, 1);
  assert.equal(calls.some((call) => call.args.includes("up") || call.args.includes("down")), false);
});

test("resume re-attests exact ownership after delayed readiness", async (t) => {
  const homeDirectory = await testHome(t);
  const { installRoot } = await writeManagedStackMarker(homeDirectory);
  const serviceHealth = { n8n: "starting" };
  const { calls, runner, resourceSnapshot } = createStackRunner({ initialResources: true, serviceHealth });
  const { runner: foreignRunner } = createStackRunner({ initialResources: true, foreignProjectResource: true });
  const resourcesBefore = resourceSnapshot();
  let readinessClock = 0;
  let ownershipChanged = false;
  await assert.rejects(() => resumeLocalN8nStack({
    confirmed: true, homeDirectory,
    readinessNow: () => readinessClock,
    async wait(milliseconds) {
      readinessClock += milliseconds;
      serviceHealth.n8n = "healthy";
      ownershipChanged = true;
    },
    async runProcess(spec) {
      const result = await runner(spec);
      return ownershipChanged && spec.args[0] === "ps" ? foreignRunner(spec) : result;
    },
  }), /ownership/u);
  assert.equal(readinessClock, 1000);
  assert.deepEqual(resourceSnapshot(), resourcesBefore);
  assert.equal(calls.filter((call) => call.args.includes("start")).length, 1);
  assert.equal(calls.some((call) => call.args.includes("up") || call.args.includes("down")), false);
  assert.equal((await stat(join(installRoot, ".managed-by-relmio.json"))).isFile(), true);
});

test("resume readiness failure preserves existing owned resources and configuration", async (t) => {
  const homeDirectory = await testHome(t);
  const { installRoot } = await writeManagedStackMarker(homeDirectory);
  const { calls, runner } = createStackRunner({ initialResources: true, startFailure: true });
  await assert.rejects(() => resumeLocalN8nStack({
    confirmed: true, homeDirectory, runProcess: runner,
  }), /Local n8n stack resume/u);
  assert.equal(calls.filter((call) => call.args.includes("start")).length, 1);
  assert.equal(calls.some((call) => call.args.includes("up") || call.args.includes("down")), false);
  for (const name of [".managed-by-relmio.json", "docker-compose.yml", ".env"]) {
    assert.equal((await stat(join(installRoot, name))).isFile(), true);
  }
});

test("Windows resume fails closed on managed-path ACL drift before Compose start", async (t) => {
  const homeDirectory = await testHome(t);
  const { installRoot } = await writeManagedStackMarker(homeDirectory, {
    assistantMode: "sandbox-with-searxng",
    dockerHost: WINDOWS_DOCKER_HOST,
  });
  const { calls, runner } = createStackRunner({
    assistantMode: "sandbox-with-searxng",
    contextHost: WINDOWS_DOCKER_HOST,
    contextName: "desktop-linux",
    initialResources: true,
  });
  const lockCallsAfterAttestation = [];
  let stoppedStackAttested = false;
  const attestingRunner = async (spec) => {
    const result = await runner(spec);
    if (
      spec.args[0] === "compose" &&
      spec.args.includes("--all") &&
      spec.args.at(-1) === "ngrok"
    ) {
      stoppedStackAttested = true;
    }
    return result;
  };
  const searxngSettingsPath = join(
    installRoot,
    ".runtime",
    "searxng-settings.yml",
  );

  await assert.rejects(() => resumeLocalN8nStack({
    confirmed: true,
    homeDirectory,
    platform: "win32",
    runProcess: attestingRunner,
    async lockDownPath(path, options) {
      if (!stoppedStackAttested) return;
      lockCallsAfterAttestation.push({ path, options });
      if (path === searxngSettingsPath) {
        throw new Error(
          "Windows could not apply and verify owner-only protection for local Relmio files.",
        );
      }
    },
  }), /owner-only protection/u);

  assertStatusProcessCallsAreReadOnly(calls);
  assert.ok(lockCallsAfterAttestation.length > 0);
  assert.ok(lockCallsAfterAttestation.every(
    (call) => call.options.verifyOnly === true,
  ));
  for (const path of [
    join(homeDirectory, ".relmio"),
    join(homeDirectory, ".relmio", "local"),
    installRoot,
    join(installRoot, ".runtime"),
    join(homeDirectory, ".relmio", ".managed-by-relmio-root.json"),
    join(installRoot, ".managed-by-relmio.json"),
    join(installRoot, ".env"),
    join(installRoot, "docker-compose.yml"),
    join(installRoot, "ngrok.yml"),
    join(installRoot, ".runtime", "traffic-policy.yml"),
    searxngSettingsPath,
  ]) {
    assert.ok(lockCallsAfterAttestation.some((call) => call.path === path));
  }
});

test("Windows removal re-verifies every managed stack path before Compose mutation", async (t) => {
  const homeDirectory = await testHome(t);
  const { installRoot } = await writeManagedStackMarker(homeDirectory, {
    assistantMode: "sandbox-with-searxng",
    dockerHost: WINDOWS_DOCKER_HOST,
  });
  const { calls, runner } = createStackRunner({
    assistantMode: "sandbox-with-searxng",
    contextHost: WINDOWS_DOCKER_HOST,
    contextName: "desktop-linux",
    initialResources: true,
  });
  const expectedPaths = [
    join(homeDirectory, ".relmio"),
    join(homeDirectory, ".relmio", "local"),
    installRoot,
    join(installRoot, ".runtime"),
    join(homeDirectory, ".relmio", ".managed-by-relmio-root.json"),
    join(installRoot, ".managed-by-relmio.json"),
    join(installRoot, ".env"),
    join(installRoot, "docker-compose.yml"),
    join(installRoot, "ngrok.yml"),
    join(installRoot, ".runtime", "traffic-policy.yml"),
    join(installRoot, ".runtime", "searxng-settings.yml"),
  ];
  const verificationCalls = [];

  await assert.rejects(() => removeLocalN8nStack({
    confirmation: "REMOVE_LOCAL_N8N_STACK",
    homeDirectory,
    platform: "win32",
    runProcess: runner,
    async lockDownPath(path, options) {
      if (expectedPaths.includes(path)) verificationCalls.push({ path, options });
      if (
        path === join(installRoot, ".runtime", "searxng-settings.yml") &&
        options.verifyOnly === true
      ) {
        throw new Error("synthetic owner-only ACL verification failure");
      }
    },
  }), /owner-only ACL verification failure/u);

  assertStatusProcessCallsAreReadOnly(calls);
  assert.equal(calls.some((call) => call.args.includes("down")), false);
  assert.deepEqual(
    verificationCalls.slice(-expectedPaths.length).map((call) => call.path),
    expectedPaths,
  );
  assert.ok(
    verificationCalls.slice(-expectedPaths.length)
      .every((call) => call.options.verifyOnly === true),
  );
  for (const path of expectedPaths.slice(4)) {
    assert.equal((await stat(path)).isFile(), true);
  }
});

test("resume refuses partial or unavailable stacks without starting containers", async (t) => {
  const cases = [
    {
      name: "partial resource set",
      runner: () => createStackRunner({ initialResources: true, partialResources: true }),
    },
    {
      name: "ambiguous ownership metadata",
      runner: () => createStackRunner({
        initialResources: true,
        ambiguousOwnershipMetadata: "duplicate-expected",
      }),
    },
    {
      name: "Assistant network unexpectedly internal",
      planOverrides: { assistantMode: "sandbox" },
      runner: () => createStackRunner({
        assistantMode: "sandbox",
        initialResources: true,
        assistantEgressNetworkInternal: true,
      }),
    },
  ];
  for (const scenario of cases) {
    await t.test(scenario.name, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      await writeManagedStackMarker(homeDirectory, scenario.planOverrides);
      const { calls, runner } = scenario.runner();
      await assert.rejects(() => resumeLocalN8nStack({
        confirmed: true,
        homeDirectory,
        runProcess: runner,
      }), /can resume only|ownership-attested stopped/u);
      assert.equal(calls.some((call) => call.args.includes("start")), false);
      assert.equal(calls.some((call) => call.args.includes("up")), false);
      assert.equal(calls.some((call) => call.args.includes("down")), false);
    });
  }
});

test("ready verification rejects internal Assistant egress networks without changing unrelated resources", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({
    assistantMode: "sandbox",
    assistantEgressNetworkInternal: true,
  });
  let captured;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan({ assistantMode: "sandbox" }),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
      });
    } catch (error) {
      captured = error;
      throw error;
    }
  }, /Assistant services did not pass runtime or network isolation verification/u);
  assert.equal(captured.code, LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE);
  assert.equal(
    captured.failureKind,
    "assistant-verification",
  );
  assert.doesNotMatch(captured.message, /authtoken|reserved ngrok hostname/u);
  const inspections = calls.filter((call) =>
    call.args[0] === "network" && call.args[1] === "inspect",
  );
  assert.equal(inspections.length, 1);
  assert.ok(inspections.every((call) => call.args.includes("{{json .Internal}}")));
  assert.match(inspections[0].args.at(-1), /_assistant-shared$/u);
  assert.equal(calls.some((call) => call.args.includes("docker.sock")), false);
});

test("a safely cleaned n8n health failure remains an n8n failure and releases the lifecycle lock", async (t) => {
  const homeDirectory = await testHome(t);
  const failed = createStackRunner({ serviceHealth: { n8n: "unhealthy" } });
  let captured;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: failed.runner,
      });
    } catch (error) {
      captured = error;
      throw error;
    }
  }, /n8n service did not pass health verification/u);
  assert.equal(captured.code, LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE);
  assert.equal(
    captured.failureKind,
    "n8n-verification",
  );
  assert.doesNotMatch(captured.message, /authtoken|reserved ngrok hostname/u);
  assert.equal(
    failed.calls.filter((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")).length,
    1,
  );

  const retry = createStackRunner();
  const result = await installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "replacement-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "replacement-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: retry.runner,
  });
  assert.equal(result.target, LOCAL_N8N_STACK_TARGET);
});

test("install and cleanup attestation accept realistic Compose labels with empty values", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({ emptyComposeDependsOnLabel: true });
  await installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
  });
  const removed = await removeLocalN8nStack({
    homeDirectory,
    runProcess: runner,
    confirmation: "REMOVE_LOCAL_N8N_STACK",
  });
  assert.equal(removed.removed, true);
  assert.equal(calls.some((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")), true);
  assertOwnershipFormatsUseExplicitLabels(calls);
});

test("installer creates only the new owned project and returns a redacted result", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner();
  const result = await installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
    randomBytes: (() => { let value = 10; return (length) => Buffer.alloc(length, ++value); })(),
  });
  assert.equal(result.target, LOCAL_N8N_STACK_TARGET);
  assert.equal(result.localUrl, "http://localhost:5678");
  assert.equal(result.ngrokPublicUrl, "https://relmio-demo.ngrok.app");
  assert.equal(JSON.stringify(result).includes("private"), false);
  assert.equal(calls.some((entry) => entry.args.join(" ").includes("container inspect")), false);
  assert.equal(calls.some((entry) => /\b(restart|recreate|exec)\b/u.test(entry.args.join(" "))), false);
  const pullCall = calls.find((entry) => entry.args.includes("pull") && entry.args.includes("compose"));
  const upCall = calls.find((entry) => entry.args.includes("up") && entry.args.includes("--wait"));
  assert.equal(pullCall?.timeoutMs, LOCAL_N8N_STACK_COMPOSE_PULL_TIMEOUT_MS);
  assert.equal(upCall?.timeoutMs, LOCAL_N8N_STACK_COMPOSE_UP_TIMEOUT_MS);
  assert.deepEqual(
    upCall?.args.slice(upCall.args.indexOf("up")),
    ["up", "-d", "--wait", "--wait-timeout", String(LOCAL_N8N_STACK_COMPOSE_WAIT_TIMEOUT_SECONDS)],
  );
  assert.equal(LOCAL_N8N_STACK_COMPOSE_WAIT_TIMEOUT_SECONDS >= 180, true);
  const installRoot = join(homeDirectory, ".relmio", "local", "n8n-stack");
  if (process.platform !== "win32") {
    assert.equal((await stat(installRoot)).mode & 0o777, 0o700);
    assert.equal((await stat(join(installRoot, ".env"))).mode & 0o777, 0o600);
    assert.equal((await stat(join(installRoot, ".managed-by-relmio.json"))).mode & 0o777, 0o600);
    assert.equal((await stat(join(installRoot, "docker-compose.yml"))).mode & 0o777, 0o600);
    assert.equal((await stat(join(installRoot, "ngrok.yml"))).mode & 0o777, 0o644);
    assert.equal((await stat(join(installRoot, ".runtime", "traffic-policy.yml"))).mode & 0o777, 0o600);
  }
  const removed = await removeLocalN8nStack({
    homeDirectory,
    runProcess: runner,
    confirmation: "REMOVE_LOCAL_N8N_STACK",
  });
  assert.deepEqual(removed, {
    target: LOCAL_N8N_STACK_TARGET,
    removed: true,
    deploymentMode: "removed-owned-disposable-stack",
  });
  await assert.rejects(() => stat(installRoot));
});

test("malformed host publication fails closed, rolls back only an attested project, and removal needs confirmation", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({ malformedPublisher: true });
  await assert.rejects(() => installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
  }));
  assert.equal(calls.some((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")), true);
  await assert.rejects(() => removeLocalN8nStack({
    homeDirectory,
    runProcess: runner,
    confirmation: "wrong",
  }));
});

test("Assistant services may declare ports but must not bind any on the host", async (t) => {
  for (const publishers of [
    [],
    [{ URL: "", PublishedPort: 0, TargetPort: 8080, Protocol: "tcp" }],
    [
      { URL: "", PublishedPort: 0, TargetPort: 8080, Protocol: "tcp" },
      { URL: "", PublishedPort: 0, TargetPort: 9090, Protocol: "tcp" },
    ],
    // The Code Sandbox runner's Docker-in-Docker image declares 2375 and 2376 (captured live, 2026-10-09).
    [
      { URL: "", PublishedPort: 0, TargetPort: 2375, Protocol: "tcp" },
      { URL: "", PublishedPort: 0, TargetPort: 2376, Protocol: "tcp" },
      { URL: "", PublishedPort: 0, TargetPort: 8080, Protocol: "tcp" },
    ],
  ]) {
    const homeDirectory = await testHome(t);
    const { calls, runner } = createStackRunner({
      assistantMode: "sandbox-with-searxng",
      assistantPublishers: publishers,
    });
    const result = await installLocalN8nStack({
      plan: plan({ assistantMode: "sandbox-with-searxng" }),
      secrets: {
        ngrokAuthtoken: "ngrok-private-token",
        basicAuthUsername: "operator",
        basicAuthPassword: "long-private-password",
      },
      publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
      homeDirectory,
      runProcess: runner,
    });
    assert.equal(result.assistantMode, "sandbox-with-searxng");
    const searchProbes = calls.filter((entry) =>
      entry.args.join(" ").includes(
        "exec -T relmio-sandbox-api wget -qO- http://relmio-searxng:8080/search?q=relmio&format=json",
      ),
    );
    assert.equal(searchProbes.length, 1);
    assert.equal(
      searchProbes[0].args.some((value) => /(?:localhost|127\.0\.0\.1):\d+\/search/u.test(value)),
      false,
    );
    assert.equal(
      calls.some((entry) => entry.args.includes("relmio-searxng") && entry.args.includes("ports")),
      false,
    );
    if (process.platform !== "win32") {
      assert.equal(
        (await stat(join(homeDirectory, ".relmio", "local", "n8n-stack", ".runtime", "searxng-settings.yml"))).mode & 0o777,
        0o644,
      );
    }
  }

  for (const publishers of [
    [{ URL: "127.0.0.1", PublishedPort: 19090, TargetPort: 9090, Protocol: "tcp" }],
    [{ URL: "0.0.0.0", PublishedPort: 2375, TargetPort: 2375, Protocol: "tcp" }],
    [{ URL: "", PublishedPort: 18080, TargetPort: 8080, Protocol: "tcp" }],
    [{ URL: "", PublishedPort: 0, TargetPort: 0, Protocol: "tcp" }],
  ]) {
    const homeDirectory = await testHome(t);
    const { calls, runner } = createStackRunner({
      assistantMode: "sandbox",
      assistantPublishers: publishers,
    });
    await assert.rejects(() => installLocalN8nStack({
      plan: plan({ assistantMode: "sandbox" }),
      secrets: {
        ngrokAuthtoken: "ngrok-private-token",
        basicAuthUsername: "operator",
        basicAuthPassword: "long-private-password",
      },
      publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
      homeDirectory,
      runProcess: runner,
    }));
    assert.equal(calls.some((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")), true);
  }
});

test("stack unit operations use the injected Windows ACL adapter", async (t) => {
  const homeDirectory = join(await testHome(t), "First Last");
  await mkdir(homeDirectory, { mode: 0o700 });
  const installRoot = await resolveLocalN8nStackInstallRoot({
    homeDirectory,
    platform: "win32",
  });
  const { calls, runner } = createStackRunner({
    assistantMode: "sandbox-with-searxng",
    contextHost: WINDOWS_DOCKER_HOST,
    contextName: "desktop-linux",
  });
  const lockCalls = [];

  await installLocalN8nStack({
    plan: plan({
      assistantMode: "sandbox-with-searxng",
      dockerHost: WINDOWS_DOCKER_HOST,
    }),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    platform: "win32",
    runProcess: runner,
    async lockDownPath(path, options) {
      lockCalls.push({ path, options });
    },
  });

  const composeCall = calls.find(call => call.args[0] === "compose" && call.args.includes("config"));
  assert.ok(composeCall);
  assert.equal(composeCall.cwd, installRoot);
  assert.equal(composeCall.dockerHost, WINDOWS_DOCKER_HOST);
  assert.equal(composeCall.args[composeCall.args.indexOf("--env-file") + 1], ".env");
  assert.equal(composeCall.args[composeCall.args.indexOf("--file") + 1], "docker-compose.yml");
  assert.equal(composeCall.args.some(argument => argument.includes(homeDirectory)), false);
  assert.equal(Object.hasOwn(composeCall, "shell"), false);
  for (const path of [
    join(homeDirectory, ".relmio"),
    join(homeDirectory, ".relmio", "local"),
    installRoot,
    join(installRoot, ".runtime"),
  ]) {
    assert.ok(lockCalls.some((call) => call.path === path && call.options.verifyOnly !== true));
  }
  const lifecyclePath = join(homeDirectory, ".relmio", "local", "n8n-stack.lock");
  const ownerPath = join(lifecyclePath, ".owner.json");
  assert.ok(lockCalls.some((call) => call.path === lifecyclePath && call.options.verifyOnly === true));
  assert.ok(lockCalls.some((call) =>
    call.path === ownerPath && call.options.kind === "file" && call.options.verifyOnly === true,
  ));
  assert.ok(lockCalls.some((call) =>
    call.path.startsWith(`${ownerPath}.tmp-`) &&
    call.options.kind === "file" &&
    call.options.verifyOnly !== true,
  ));
  for (const path of [
    join(homeDirectory, ".relmio", ".managed-by-relmio-root.json"),
    join(installRoot, ".managed-by-relmio.json"),
    join(installRoot, ".env"),
    join(installRoot, "docker-compose.yml"),
    join(installRoot, "ngrok.yml"),
    join(installRoot, ".runtime", "traffic-policy.yml"),
    join(installRoot, ".runtime", "searxng-settings.yml"),
  ]) {
    assert.ok(lockCalls.some((call) =>
      call.path === path &&
      call.options.platform === "win32" &&
      call.options.kind === "file" &&
      call.options.verifyOnly === true,
    ));
    assert.ok(lockCalls.some((call) =>
      call.path.startsWith(`${path}.tmp-`) &&
      call.options.platform === "win32" &&
      call.options.kind === "file" &&
      call.options.verifyOnly !== true,
    ));
  }
});

test("Windows managed-file ACL verification fails before Compose validation or creation", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({
    contextHost: WINDOWS_DOCKER_HOST,
    contextName: "desktop-linux",
  });

  await assert.rejects(() => installLocalN8nStack({
    plan: plan({ dockerHost: WINDOWS_DOCKER_HOST }),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    platform: "win32",
    runProcess: runner,
    async lockDownPath(path, options) {
      if (path.endsWith(".env") && options.verifyOnly === true) {
        throw new Error("synthetic owner-only ACL verification failure");
      }
    },
  }), /owner-only ACL verification failure/u);

  assert.equal(calls.some((call) => call.args[0] === "compose"), false);
  await assert.rejects(() => stat(join(homeDirectory, ".relmio", "local", "n8n-stack")));
});

test("Windows status verifies ACLs without ever normalizing them", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory, {
    assistantMode: "sandbox-with-searxng",
    dockerHost: WINDOWS_DOCKER_HOST,
  });
  const { runner } = createStackRunner({
    assistantMode: "sandbox-with-searxng",
    contextHost: WINDOWS_DOCKER_HOST,
    contextName: "desktop-linux",
    initialResources: true,
  });
  const lockCalls = [];

  const status = await getLocalN8nStackStatus({
    homeDirectory,
    platform: "win32",
    runProcess: runner,
    async lockDownPath(path, options) {
      lockCalls.push({ path, options });
    },
  });

  assert.equal(status.managed, true);
  assert.ok(lockCalls.length > 0);
  assert.ok(lockCalls.every((call) => call.options.verifyOnly === true));
  assert.ok(lockCalls.filter((call) => call.options.kind === "file").every(
    (call) => call.options.verifyEffectiveOwnerOnly === true,
  ));
  assert.ok(lockCalls.some((call) =>
    call.path.endsWith(".managed-by-relmio.json") && call.options.kind === "file",
  ));
  for (const suffix of [
    ".env",
    "docker-compose.yml",
    "ngrok.yml",
    join(".runtime", "traffic-policy.yml"),
    join(".runtime", "searxng-settings.yml"),
  ]) {
    assert.ok(lockCalls.some((call) =>
      call.path.endsWith(suffix) && call.options.kind === "file",
    ));
  }
});

test("Windows stack status omits the optional SearXNG ACL check when the marker disables it", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory, { dockerHost: WINDOWS_DOCKER_HOST });
  const { runner } = createStackRunner({
    contextHost: WINDOWS_DOCKER_HOST,
    contextName: "desktop-linux",
    initialResources: true,
  });
  const lockCalls = [];

  await getLocalN8nStackStatus({
    homeDirectory,
    platform: "win32",
    runProcess: runner,
    async lockDownPath(path, options) {
      lockCalls.push({ path, options });
    },
  });

  assert.ok(lockCalls.some((call) =>
    call.path.endsWith("ngrok.yml") && call.options.kind === "file",
  ));
  assert.equal(
    lockCalls.some((call) => call.path.endsWith("searxng-settings.yml")),
    false,
  );
});

test("managed SearXNG status stays structural and never issues a functional search probe", async (t) => {
  const homeDirectory = await testHome(t);
  await writeManagedStackMarker(homeDirectory, {
    assistantMode: "sandbox-with-searxng",
  });
  const { calls, runner } = createStackRunner({
    assistantMode: "sandbox-with-searxng",
    initialResources: true,
    initialServiceStates: {
      n8n: "running",
      ngrok: "running",
      "relmio-sandbox-certs": "exited",
      "relmio-sandbox-api": "running",
      "relmio-sandbox-runner-1": "running",
      "relmio-searxng": "running",
    },
    searxngSearchResult: {
      code: 1,
      stdout: "",
      stderr: "transient search failure",
    },
  });
  const { fileSystem, mutations } = createStatusFileSystem();

  assert.deepEqual(await getLocalN8nStackStatus({
    homeDirectory,
    runProcess: runner,
    fileSystem,
  }), { managed: true, state: "healthy" });
  assertStatusProcessCallsAreReadOnly(calls);
  assert.equal(calls.some((entry) => entry.args.includes("exec")), false);
  assert.equal(
    calls.some((entry) => entry.args.join(" ").includes("format=json")),
    false,
  );
  assert.deepEqual(mutations, []);
});

test("SearXNG success requires a JSON search results array and failures clean up without ngrok guidance", async (t) => {
  const cases = [
    {
      name: "probe command failure",
      result: {
        code: 1,
        stdout: "",
        stderr: "wget failed in C:\\private\\stack with ngrok-private-token",
      },
    },
    {
      name: "non-JSON response",
      result: { code: 0, stdout: "<html>not json</html>", stderr: "" },
    },
    {
      name: "missing results array",
      result: { code: 0, stdout: JSON.stringify({ answers: [] }), stderr: "" },
    },
  ];

  for (const scenario of cases) {
    await t.test(scenario.name, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      const { calls, runner } = createStackRunner({
        assistantMode: "sandbox-with-searxng",
        searxngSearchResult: scenario.result,
      });
      let captured;
      await assert.rejects(async () => {
        try {
          await installLocalN8nStack({
            plan: plan({ assistantMode: "sandbox-with-searxng" }),
            secrets: {
              ngrokAuthtoken: "ngrok-private-token",
              basicAuthUsername: "operator",
              basicAuthPassword: "long-private-password",
            },
            publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
            homeDirectory,
            runProcess: runner,
          });
        } catch (error) {
          captured = error;
          throw error;
        }
      }, /SearXNG service did not return a valid JSON search result/u);
      assert.equal(captured.code, LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE);
      assert.equal(
        captured.failureKind,
        "searxng-search-verification",
      );
      assert.doesNotMatch(
        captured.message,
        /ngrok-private-token|C:\\private|<html>|authtoken|reserved ngrok hostname/u,
      );
      assert.equal(
        calls.filter((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")).length,
        1,
      );
      await assert.rejects(() =>
        stat(join(homeDirectory, ".relmio", "local", "n8n-stack")),
      );
    });
  }
});

test("SearXNG host publication fails before the functional search probe", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({
    assistantMode: "sandbox-with-searxng",
    assistantPublishersByService: {
      "relmio-searxng": [{
        URL: "127.0.0.1",
        PublishedPort: 18080,
        TargetPort: 8080,
        Protocol: "tcp",
      }],
    },
  });
  let captured;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan({ assistantMode: "sandbox-with-searxng" }),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
      });
    } catch (error) {
      captured = error;
      throw error;
    }
  }, /Assistant services did not pass runtime or network isolation verification/u);
  assert.equal(captured.code, LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE);
  assert.equal(captured.failureKind, "assistant-verification");
  assert.equal(
    calls.some((entry) => entry.args.join(" ").includes("format=json")),
    false,
  );
  assert.equal(
    calls.filter((entry) =>
      entry.args.join(" ").includes("down --volumes --remove-orphans")
    ).length,
    1,
  );
});

test("project-wide ownership attestation exposes foreign project resources and refuses cleanup", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({ foreignProjectResource: true });
  let errorCode;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
      });
    } catch (error) {
      errorCode = error.code;
      throw error;
    }
  });
  const ownershipCalls = calls.filter((entry) => entry.args[0] === "ps" && entry.args.includes("--all"));
  assert.equal(ownershipCalls.length > 0, true);
  assert.equal(ownershipCalls.every((entry) => !entry.args.some((value) => value.startsWith("label=io.relmio.install="))), true);
  assert.equal(calls.some((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")), false);
  await stat(join(homeDirectory, ".relmio", "local", "n8n-stack"));
  await assert.rejects(() => removeLocalN8nStack({
    homeDirectory,
    runProcess: runner,
    confirmation: "REMOVE_LOCAL_N8N_STACK",
  }));
  assert.equal(calls.some((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")), false);
  assert.equal(errorCode, undefined);
});

test("a non-ngrok Compose failure is safely rolled back without credential-rejection guidance", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({
    partialUpFailure: true,
    partialResources: true,
    emptyComposeDependsOnLabel: true,
    startupFailureOutput: {
      code: 1,
      stdout: "pull access denied for private.registry.invalid/n8n",
      stderr: "image pull failed in C:\\private\\stack with ngrok-private-token",
    },
  });
  let errorMessage = "";
  let errorCode;
  let failureKind;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
      });
    } catch (error) {
      errorMessage = error.message;
      errorCode = error.code;
      failureKind = error.failureKind;
      throw error;
    }
  }, /could not download a required n8n, ngrok, Code Sandbox, or SearXNG image/u);
  assert.equal(errorCode, LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE);
  assert.equal(
    failureKind,
    "stack-image-pull",
  );
  assert.equal(errorMessage.length <= 240, true);
  assert.equal(
    errorMessage.includes("reserved ngrok hostname"),
    false,
  );
  assert.doesNotMatch(
    errorMessage,
    /private\.registry\.invalid|C:\\private|ngrok-private-token|pull access denied/u,
  );
  assert.match(errorMessage, /could not download a required n8n, ngrok, Code Sandbox, or SearXNG image/u);
  assert.equal(
    calls.filter((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")).length,
    1,
  );
  await assert.rejects(() => stat(join(homeDirectory, ".relmio", "local", "n8n-stack")));
  assert.doesNotMatch(errorMessage, /ownership could not be safely confirmed|rollback could not be confirmed/u);
  assertOwnershipFormatsUseExplicitLabels(calls);
});

test("a Compose wait-timeout is cleaned as a retryable first-start delay", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({
    partialUpFailure: true,
    startupFailureOutput: {
      code: 1,
      stdout: "n8n Starting\nngrok Waiting",
      stderr: "service n8n didn't become healthy: wait-timeout reached",
    },
  });
  let captured;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
      });
    } catch (error) {
      captured = error;
      throw error;
    }
  }, /did not become ready in time/u);
  assert.equal(captured.code, LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE);
  assert.equal(captured.failureKind, "stack-startup-wait");
  assert.doesNotMatch(captured.message, /ngrok-private-token|wait-timeout reached/u);
  assert.equal(
    calls.filter((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")).length,
    1,
  );
});

test("pull-phase transport and registry failures retain image-pull recovery guidance", async (t) => {
  const cases = [
    "net/http: TLS handshake timeout",
    "toomanyrequests: rate limit exceeded",
    "unexpected EOF",
  ];

  for (const output of cases) {
    await t.test(output, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      const { calls, runner } = createStackRunner({
        pullFailureOutput: { code: 1, stdout: "", stderr: output },
      });
      let captured;
      await assert.rejects(async () => {
        try {
          await installLocalN8nStack({
            plan: plan(),
            secrets: {
              ngrokAuthtoken: "ngrok-private-token",
              basicAuthUsername: "operator",
              basicAuthPassword: "long-private-password",
            },
            publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
            homeDirectory,
            runProcess: runner,
          });
        } catch (error) {
          captured = error;
          throw error;
        }
      });
      assert.equal(captured.failureKind, "stack-image-pull");
      assert.match(captured.message, /could not download a required/u);
      assert.doesNotMatch(captured.message, /TLS|rate limit|unexpected EOF/iu);
      assert.equal(calls.some((call) => call.args.includes("up")), false);
    });
  }
});

test("start-phase unhealthy containers retain startup-wait recovery guidance", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner({
    partialUpFailure: true,
    startupFailureOutput: {
      code: 1,
      stdout: "",
      stderr: "dependency failed to start: container relmio-local-n8n-n8n-1 is unhealthy",
    },
  });
  let captured;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
      });
    } catch (error) {
      captured = error;
      throw error;
    }
  });
  assert.equal(captured.failureKind, "stack-startup-wait");
  assert.match(captured.message, /did not become ready in time/u);
  assert.doesNotMatch(captured.message, /unhealthy|relmio-local-n8n/u);
});

test("phase-specific signatures do not weaken generic Compose failure classification", async (t) => {
  for (const scenario of [
    {
      name: "generic pull failure",
      options: { pullFailureOutput: { code: 1, stdout: "", stderr: "daemon rejected request" } },
    },
    {
      name: "generic start failure",
      options: {
        partialUpFailure: true,
        startupFailureOutput: { code: 1, stdout: "", stderr: "daemon rejected request" },
      },
    },
  ]) {
    await t.test(scenario.name, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      const { runner } = createStackRunner(scenario.options);
      let captured;
      await assert.rejects(async () => {
        try {
          await installLocalN8nStack({
            plan: plan(),
            secrets: {
              ngrokAuthtoken: "ngrok-private-token",
              basicAuthUsername: "operator",
              basicAuthPassword: "long-private-password",
            },
            publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
            homeDirectory,
            runProcess: runner,
          });
        } catch (error) {
          captured = error;
          throw error;
        }
      });
      assert.equal(captured.failureKind, "stack-creation");
    });
  }
});

test("a non-allowlisted ngrok runtime code stays a generic cleaned startup failure", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({
    partialUpFailure: true,
    startupFailureOutput: {
      code: 1,
      stdout: "",
      stderr: "ngrok session limit reached: ERR_NGROK_108",
    },
  });
  let captured;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
      });
    } catch (error) {
      captured = error;
      throw error;
    }
  }, /Docker could not create the new n8n stack/u);
  assert.equal(captured.code, LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE);
  assert.equal(captured.failureKind, "stack-creation");
  assert.doesNotMatch(
    captured.message,
    /account, endpoint, or credential setup|reserved hostname|authtoken|ERR_NGROK_108/u,
  );
  assert.equal(
    calls.filter((entry) =>
      entry.args.join(" ").includes("down --volumes --remove-orphans")
    ).length,
    1,
  );
});

test("a Windows WSL CreateVm resource failure is classified instead of a generic compose error", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({
    partialUpFailure: true,
    startupFailureOutput: {
      code: 1,
      stdout: "Insufficient system resources exist to complete the requested service. Error code: Wsl/Service/CreateInstance/CreateVm/HCS/0x800705aa",
      stderr: "running wslexec: C:\\users\\operator\\appdata\\local\\docker\\wsl\\disk\\docker_data.vhdx",
    },
  });
  let captured;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
      });
    } catch (error) {
      captured = error;
      throw error;
    }
  }, /WSL engine/u);
  assert.equal(captured.code, LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE);
  assert.equal(
    captured.failureKind,
    LOCAL_N8N_STACK_DOCKER_ENGINE_RESOURCES_FAILURE_KIND,
  );
  assert.match(captured.message, /not have enough free memory/u);
  assert.match(captured.message, /wsl --shutdown/u);
  assert.equal(captured.message.length <= 240, true);
  assert.doesNotMatch(
    captured.message,
    /operator|appdata|docker_data|0x800705aa|CreateVm/iu,
  );
  assert.equal(
    calls.filter((entry) =>
      entry.args.join(" ").includes("down --volumes --remove-orphans")
    ).length,
    1,
  );
  await assert.rejects(() => stat(join(homeDirectory, ".relmio", "local", "n8n-stack")));
});

test("an explicit ngrok account rejection is cleaned once and retains ngrok retry guidance", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({
    ngrokExitedDuringStartup: true,
    downFailure: true,
    startupFailureOutput: {
      code: 1,
      stdout: "n8n Healthy\nngrok Exited (1)\n",
      stderr: "ngrok rejected the token: ERR_NGROK_107 ngrok-private-token",
    },
  });
  let errorMessage = "";
  let errorCode;
  let failureKind;
  await assert.rejects(
    async () => {
      try {
        await installLocalN8nStack({
          plan: plan(),
          secrets: {
            ngrokAuthtoken: "ngrok-private-token",
            basicAuthUsername: "operator",
            basicAuthPassword: "long-private-password",
          },
          publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
          homeDirectory,
          runProcess: runner,
        });
      } catch (error) {
        errorMessage = error.message;
        errorCode = error.code;
        failureKind = error.failureKind;
        throw error;
      }
    },
    /ngrok stack did not start/u,
  );
  const cleanupCalls = calls.filter((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans"));
  const ownershipCalls = calls.filter((entry) => entry.args[0] === "ps" && entry.args.includes("--all"));
  assert.equal(cleanupCalls.length, 1);
  assert.equal(ownershipCalls.length, 2);
  assert.equal(errorCode, LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE);
  assert.equal(
    failureKind,
    LOCAL_N8N_STACK_NGROK_SETUP_REJECTED_FAILURE_KIND,
  );
  assert.equal(errorMessage.length <= 240, true);
  assert.match(errorMessage, /account, endpoint, or credential setup/u);
  assert.match(errorMessage, /reserved hostname, active agent authtoken, and Basic Auth/u);
  assert.doesNotMatch(errorMessage, /could not be confirmed|ngrok-private-token/u);
  await assert.rejects(() => stat(join(homeDirectory, ".relmio", "local", "n8n-stack")));
});

test("a failed startup preserves one still-owned partial stack with safe recovery guidance", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({
    ngrokExitedDuringStartup: true,
    downFailure: true,
    resourcesRemainAfterDownAttempts: 1,
    emptyComposeDependsOnLabel: true,
    startupFailureOutput: {
      code: 1,
      stdout: "",
      stderr: "ngrok rejected the token: ERR_NGROK_107 ngrok-private-token",
    },
  });
  let errorMessage = "";
  let errorCode;
  await assert.rejects(
    async () => {
      try {
        await installLocalN8nStack({
          plan: plan(),
          secrets: {
            ngrokAuthtoken: "ngrok-private-token",
            basicAuthUsername: "operator",
            basicAuthPassword: "long-private-password",
          },
          publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
          homeDirectory,
          runProcess: runner,
        });
      } catch (error) {
        errorMessage = error.message;
        errorCode = error.code;
        throw error;
      }
    },
    /Relmio-managed partial stack remains[\s\S]*Inspect or remove it through Relmio before retrying/u,
  );
  const cleanupCalls = calls.filter((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans"));
  assert.equal(cleanupCalls.length, 1);
  assert.equal(errorCode, LOCAL_N8N_MANAGED_PARTIAL_STACK_ERROR_CODE);
  assert.doesNotMatch(errorMessage, /https?:\/\/|ngrok-private-token/u);
  assert.doesNotMatch(errorMessage, /ownership could not be safely confirmed|rollback could not be confirmed/u);
  assertOwnershipFormatsUseExplicitLabels(calls);
  await stat(join(homeDirectory, ".relmio", "local", "n8n-stack", ".managed-by-relmio.json"));
  const removed = await removeLocalN8nStack({
    homeDirectory,
    runProcess: runner,
    confirmation: "REMOVE_LOCAL_N8N_STACK",
  });
  assert.equal(removed.removed, true);
  assert.equal(calls.filter((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")).length, 2);
  await assert.rejects(() => stat(join(homeDirectory, ".relmio", "local", "n8n-stack")));
});

test("an unconfirmed post-cleanup state does not claim that owned resources remain", async (t) => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({
    ngrokExitedDuringStartup: true,
    resourceInspectionFailureAfterDown: true,
  });
  let errorCode;
  await assert.rejects(
    async () => {
      try {
        await installLocalN8nStack({
          plan: plan(),
          secrets: {
            ngrokAuthtoken: "ngrok-private-token",
            basicAuthUsername: "operator",
            basicAuthPassword: "long-private-password",
          },
          publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
          homeDirectory,
          runProcess: runner,
        });
      } catch (error) {
        errorCode = error.code;
        throw error;
      }
    },
    /final resource state could not be confirmed/u,
  );
  assert.equal(errorCode, undefined);
  assert.equal(
    calls.filter((entry) => entry.args.join(" ").includes("down --volumes --remove-orphans")).length,
    1,
  );
  await stat(join(homeDirectory, ".relmio", "local", "n8n-stack", ".managed-by-relmio.json"));
});

test("removal preserves ownership evidence when Docker resources remain after Compose down", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner({ resourcesRemainAfterDown: true });
  await installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
  });
  let errorCode;
  await assert.rejects(async () => {
    try {
      await removeLocalN8nStack({
        homeDirectory,
        runProcess: runner,
        confirmation: "REMOVE_LOCAL_N8N_STACK",
      });
    } catch (error) {
      errorCode = error.code;
      throw error;
    }
  });
  assert.equal(errorCode, LOCAL_N8N_MANAGED_PARTIAL_STACK_ERROR_CODE);
  await stat(join(homeDirectory, ".relmio", "local", "n8n-stack", ".managed-by-relmio.json"));
});

test("managed-file creation failures leave the install retryable", async (t) => {
  for (const failAt of [1, 2, 3, 4, 5, 6, 7]) {
    const homeDirectory = await testHome(t);
    const { runner } = createStackRunner();
    let writes = 0;
    const fileSystem = {
      ...nodeFileSystem,
      async writeFile(...args) {
        writes += 1;
        if (writes === failAt) throw Object.assign(new Error("injected write failure"), { code: "EIO" });
        return nodeFileSystem.writeFile(...args);
      },
    };
    await assert.rejects(() => installLocalN8nStack({
      plan: plan(),
      secrets: {
        ngrokAuthtoken: "ngrok-private-token",
        basicAuthUsername: "operator",
        basicAuthPassword: "long-private-password",
      },
      publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
      homeDirectory,
      runProcess: runner,
      fileSystem,
    }));
    await assert.rejects(() => stat(join(homeDirectory, ".relmio", "local", "n8n-stack")));
    await installLocalN8nStack({
      plan: plan(),
      secrets: {
        ngrokAuthtoken: "ngrok-private-token",
        basicAuthUsername: "operator",
        basicAuthPassword: "long-private-password",
      },
      publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
      homeDirectory,
      runProcess: runner,
    });
  }
});

test("an install-directory chmod failure leaves the install retryable", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner();
  const installRoot = join(homeDirectory, ".relmio", "local", "n8n-stack");
  let failed = false;
  const fileSystem = {
    ...nodeFileSystem,
    async chmod(path, mode) {
      if (!failed && path === installRoot) {
        failed = true;
        throw Object.assign(new Error("injected chmod failure"), { code: "EIO" });
      }
      return nodeFileSystem.chmod(path, mode);
    },
  };
  await assert.rejects(() => installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
    fileSystem,
  }));
  await assert.rejects(() => stat(installRoot));
  await installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
  });
});

test("stale published lifecycle locks recover after process death or PID reuse", async (t) => {
  for (const staleState of ["dead", "active"]) {
    await t.test(staleState, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      const lockPath = await writeLifecycleLock(homeDirectory);
      const { runner } = createStackRunner();
      const result = await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
        processIdentity: testProcessIdentity({ staleState }),
      });
      assert.equal(result.kind, "local-n8n-stack");
      await assert.rejects(() => stat(lockPath));
    });
  }
});

test("fresh or ambiguous lifecycle claims fail closed without Compose mutation", async (t) => {
  for (const fixture of ["active", "ambiguous", "fresh-incomplete"]) {
    await t.test(fixture, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      if (fixture === "fresh-incomplete") {
        await writeLifecycleLock(homeDirectory, { owner: null });
      } else {
        await writeLifecycleLock(homeDirectory, {
          owner: {
            schemaVersion: 2,
            pid: STALE_LOCK_PID,
            processStartIdentity: fixture === "active"
              ? "reused-process-start"
              : "original-process-start",
            token: "22222222-2222-4222-8222-222222222222",
            publishedAtMs: Date.now(),
          },
        });
      }
      const { calls, runner } = createStackRunner();
      await assert.rejects(() => installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
        processIdentity: testProcessIdentity({
          staleState: fixture === "ambiguous" ? "ambiguous" : "active",
        }),
      }), /already running|could not verify/u);
      assert.equal(calls.some((call) => call.args[0] === "compose"), false);
    });
  }
});

test("old missing and malformed lifecycle publications recover after the bounded grace", async (t) => {
  for (const owner of [null, "{truncated"]) {
    await t.test(owner === null ? "missing" : "malformed", async (subtest) => {
      const homeDirectory = await testHome(subtest);
      const old = Date.now() - 60_000;
      await writeLifecycleLock(homeDirectory, { owner, modifiedAtMs: old });
      const { runner } = createStackRunner();
      const result = await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
        processIdentity: testProcessIdentity(),
      });
      assert.equal(result.kind, "local-n8n-stack");
    });
  }
});

test("nested reclaim claims recover only when stale and block when fresh, active, or ambiguous", async (t) => {
  const stalePrimaryOwner = {
    schemaVersion: 2,
    pid: STALE_LOCK_PID,
    processStartIdentity: "original-process-start",
    token: "11111111-1111-4111-8111-111111111111",
    publishedAtMs: Date.now() - 60_000,
  };
  const cases = [
    {
      name: "stale published reclaim",
      reclaim: {},
      identity: async (pid) => {
        if (pid === process.pid) return { state: "active", startIdentity: TEST_PROCESS_START_IDENTITY };
        if ([STALE_LOCK_PID, RECLAIM_LOCK_PID].includes(pid)) return { state: "dead" };
        return { state: "ambiguous" };
      },
      succeeds: true,
    },
    {
      name: "old malformed reclaim",
      reclaim: { owner: "{truncated", modifiedAtMs: Date.now() - 60_000 },
      identity: testProcessIdentity(),
      succeeds: true,
    },
    {
      name: "fresh incomplete reclaim",
      reclaim: { owner: null },
      identity: testProcessIdentity(),
      succeeds: false,
    },
    {
      name: "active reclaim",
      reclaim: {},
      identity: async (pid) => {
        if (pid === process.pid) return { state: "active", startIdentity: TEST_PROCESS_START_IDENTITY };
        if (pid === STALE_LOCK_PID) return { state: "dead" };
        if (pid === RECLAIM_LOCK_PID) return { state: "active", startIdentity: "reclaim-process-start" };
        return { state: "ambiguous" };
      },
      succeeds: false,
    },
    {
      name: "ambiguous reclaim",
      reclaim: {},
      identity: async (pid) => {
        if (pid === process.pid) return { state: "active", startIdentity: TEST_PROCESS_START_IDENTITY };
        if (pid === STALE_LOCK_PID) return { state: "dead" };
        return { state: "ambiguous" };
      },
      succeeds: false,
    },
  ];
  for (const scenario of cases) {
    await t.test(scenario.name, async (subtest) => {
      const homeDirectory = await testHome(subtest);
      const lockPath = await writeLifecycleLock(homeDirectory, { owner: stalePrimaryOwner });
      const reclaimPath = await writeLifecycleReclaim(lockPath, scenario.reclaim);
      const { calls, runner } = createStackRunner();
      const operation = installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
        processIdentity: scenario.identity,
      });
      if (scenario.succeeds) {
        assert.equal((await operation).kind, "local-n8n-stack");
        await assert.rejects(() => stat(lockPath));
      } else {
        await assert.rejects(operation, /already running|could not verify/u);
        await stat(lockPath);
        await stat(reclaimPath);
        assert.equal(calls.some((call) => call.args[0] === "compose"), false);
      }
    });
  }
});

test("a paused stale inspector cannot detach a successor's active lifecycle lock", async (t) => {
  const homeDirectory = await testHome(t);
  const lockPath = await writeLifecycleLock(homeDirectory);
  let reportInitialInspection;
  const initialInspection = new Promise((resolve) => { reportInitialInspection = resolve; });
  let resumeInitialInspector;
  const resumeInspection = new Promise((resolve) => { resumeInitialInspector = resolve; });
  const firstIdentity = async (pid) => {
    if (pid === process.pid) return { state: "active", startIdentity: TEST_PROCESS_START_IDENTITY };
    if (pid === STALE_LOCK_PID) {
      reportInitialInspection();
      await resumeInspection;
      return { state: "dead" };
    }
    return { state: "ambiguous" };
  };

  const firstRunner = createStackRunner().runner;
  const firstOperation = installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: firstRunner,
    processIdentity: firstIdentity,
  });
  await initialInspection;

  let reportSuccessorLock;
  const successorLockPublished = new Promise((resolve) => { reportSuccessorLock = resolve; });
  let resumeSuccessor;
  const resumeSuccessorOperation = new Promise((resolve) => { resumeSuccessor = resolve; });
  const { runner: successorBaseRunner } = createStackRunner();
  let successorPaused = false;
  const successorRunner = async (spec) => {
    if (!successorPaused && spec.args.join(" ").includes("config --quiet")) {
      successorPaused = true;
      reportSuccessorLock();
      await resumeSuccessorOperation;
    }
    return successorBaseRunner(spec);
  };
  const successorOperation = installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: successorRunner,
    processIdentity: testProcessIdentity(),
  });
  await successorLockPublished;
  const successorOwnerBefore = await nodeFileSystem.readFile(join(lockPath, ".owner.json"), "utf8");

  resumeInitialInspector();
  await assert.rejects(firstOperation, /refuses to reclaim a replaced|already running/u);
  assert.equal(
    await nodeFileSystem.readFile(join(lockPath, ".owner.json"), "utf8"),
    successorOwnerBefore,
  );

  await assert.rejects(() => installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: successorBaseRunner,
    processIdentity: testProcessIdentity(),
  }), /already running/u);

  resumeSuccessor();
  assert.equal((await successorOperation).kind, "local-n8n-stack");
});

function releaseFailingFileSystem() {
  let failed = false;
  return {
    ...nodeFileSystem,
    async rmdir(path, ...args) {
      if (!failed && String(path).includes("n8n-stack.lock.quarantine-")) {
        failed = true;
        throw Object.assign(new Error("injected release failure"), { code: "EIO" });
      }
      return nodeFileSystem.rmdir(path, ...args);
    },
  };
}

test("a completed stack action reports lock-release recovery explicitly", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner();
  let errorCode;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
        fileSystem: releaseFailingFileSystem(),
        processIdentity: testProcessIdentity(),
      });
    } catch (error) {
      errorCode = error.code;
      throw error;
    }
  }, /completed, but Relmio could not release its operation lock/u);
  assert.equal(errorCode, LOCAL_N8N_LIFECYCLE_LOCK_RELEASE_ERROR_CODE);
  await stat(join(homeDirectory, ".relmio", "local", "n8n-stack", ".managed-by-relmio.json"));
  const localRoot = join(homeDirectory, ".relmio", "local");
  const lockPath = join(localRoot, "n8n-stack.lock");
  const restoredOwner = JSON.parse(await nodeFileSystem.readFile(join(lockPath, ".owner.json"), "utf8"));
  assert.equal(restoredOwner.pid, process.pid);
  assert.equal(restoredOwner.processStartIdentity, TEST_PROCESS_START_IDENTITY);
  assert.deepEqual((await nodeFileSystem.readdir(localRoot)).filter((entry) =>
    entry.startsWith("n8n-stack.lock.quarantine-"),
  ), []);
});

test("successful owned removal with a release failure restores its canonical claim and remains reclaimable", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner();
  await installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
  });

  let removalError;
  await assert.rejects(async () => {
    try {
      await removeLocalN8nStack({
        homeDirectory,
        runProcess: runner,
        confirmation: "REMOVE_LOCAL_N8N_STACK",
        fileSystem: releaseFailingFileSystem(),
        processIdentity: testProcessIdentity(),
      });
    } catch (error) {
      removalError = error;
      throw error;
    }
  }, /completed, but Relmio could not release its operation lock/u);
  assert.equal(removalError.code, LOCAL_N8N_LIFECYCLE_LOCK_RELEASE_ERROR_CODE);
  await assert.rejects(() => stat(join(homeDirectory, ".relmio", "local", "n8n-stack")));
  const lockPath = join(homeDirectory, ".relmio", "local", "n8n-stack.lock");
  const restoredOwner = JSON.parse(await nodeFileSystem.readFile(join(lockPath, ".owner.json"), "utf8"));
  assert.equal(restoredOwner.pid, process.pid);
  assert.deepEqual((await nodeFileSystem.readdir(join(homeDirectory, ".relmio", "local"))).filter((entry) =>
    entry.startsWith("n8n-stack.lock.quarantine-"),
  ), []);

  let identityCalls = 0;
  const reclaimed = await installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
    processIdentity: async () => {
      identityCalls += 1;
      return identityCalls === 1
        ? { state: "active", startIdentity: TEST_PROCESS_START_IDENTITY }
        : { state: "dead" };
    },
  });
  assert.equal(reclaimed.kind, "local-n8n-stack");
  await assert.rejects(() => stat(lockPath));
});

test("a lock-release failure preserves the authoritative partial-stack recovery code", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner({
    ngrokExitedDuringStartup: true,
    resourcesRemainAfterDownAttempts: 1,
  });
  let captured;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
        fileSystem: releaseFailingFileSystem(),
        processIdentity: testProcessIdentity(),
      });
    } catch (error) {
      captured = error;
      throw error;
    }
  }, /Relmio-managed partial stack remains/u);
  assert.equal(captured.code, LOCAL_N8N_MANAGED_PARTIAL_STACK_ERROR_CODE);
  assert.match(captured.cause?.message ?? "", /operation lock/u);
});

test("a lock-release failure preserves a safely cleaned non-ngrok startup classification", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner({
    partialUpFailure: true,
    startupFailureOutput: {
      code: 1,
      stdout: "",
      stderr: "image pull failed with no ngrok rejection code",
    },
  });
  let captured;
  await assert.rejects(async () => {
    try {
      await installLocalN8nStack({
        plan: plan(),
        secrets: {
          ngrokAuthtoken: "ngrok-private-token",
          basicAuthUsername: "operator",
          basicAuthPassword: "long-private-password",
        },
        publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
        homeDirectory,
        runProcess: runner,
        fileSystem: releaseFailingFileSystem(),
        processIdentity: testProcessIdentity(),
      });
    } catch (error) {
      captured = error;
      throw error;
    }
  }, /Docker could not create the new n8n stack/u);
  assert.equal(captured.code, LOCAL_N8N_STACK_RETRYABLE_STARTUP_ERROR_CODE);
  assert.equal(captured.failureKind, "stack-creation");
  assert.match(captured.cause?.message ?? "", /operation lock/u);
});

test("installation identity failure releases its lifecycle lock for retry", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner();
  await assert.rejects(() => installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
    randomBytes: () => Buffer.alloc(1),
  }));
  await assert.rejects(() => stat(join(homeDirectory, ".relmio", "local", "n8n-stack.lock")));
  await installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
  });
});

test("an older operation cannot remove a replacement lifecycle lock", async (t) => {
  const homeDirectory = await testHome(t);
  const lockPath = join(homeDirectory, ".relmio", "local", "n8n-stack.lock");
  const { runner: baseRunner } = createStackRunner();
  let replaced = false;
  const runner = async (spec) => {
    const result = await baseRunner(spec);
    if (!replaced && spec.args.join(" ").includes("up -d --wait")) {
      replaced = true;
      await rm(lockPath, { recursive: true, force: false });
      await mkdir(lockPath, { mode: 0o700 });
      await nodeFileSystem.writeFile(join(lockPath, ".owner.json"), `${JSON.stringify({ token: "replacement" })}\n`, { mode: 0o600 });
    }
    return result;
  };
  await assert.rejects(() => installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
  }));
  await stat(join(lockPath, ".owner.json"));
});

test("an active lifecycle lock blocks destructive stack removal", async (t) => {
  const homeDirectory = await testHome(t);
  const { runner } = createStackRunner();
  await installLocalN8nStack({
    plan: plan(),
    secrets: {
      ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator",
      basicAuthPassword: "long-private-password",
    },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK",
    homeDirectory,
    runProcess: runner,
  });
  await mkdir(join(homeDirectory, ".relmio", "local", "n8n-stack.lock"), { mode: 0o700 });
  await assert.rejects(() => removeLocalN8nStack({
    homeDirectory,
    runProcess: runner,
    confirmation: "REMOVE_LOCAL_N8N_STACK",
  }));
  await stat(join(homeDirectory, ".relmio", "local", "n8n-stack", ".managed-by-relmio.json"));
});

test("private stack omits ngrok and uses localhost webhooks", () => {
  const privatePlan = plan({ publicAccess: "none", ngrokHostname: null });
  const installation = createLocalN8nStackInstallation({
    plan: privatePlan, randomBytes: length => Buffer.alloc(length, 11),
  });
  assert.equal(installation.marker.schemaVersion, 3);
  assert.equal(installation.marker.publicAccess, "none");
  assert.equal(privatePlan.ngrokPublicUrl, null);
  assert.throws(() => plan({ publicAccess: "none" }), /ngrok settings/u);
  assert.throws(() => validateLocalN8nStackSecrets({ ngrokAuthtoken: "private-token" }, "none"));
  const compose = createLocalN8nStackComposeFile({ installation });
  const env = createLocalN8nStackEnv({ installation, secrets: {},
    runtimeSecrets: { n8nEncryptionKey: "a".repeat(64) } });
  assert.doesNotMatch(compose, /^  ngrok:|^secrets:|NGROK_|N8N_PROXY_HOPS|4040|traffic-policy|ngrok\.yml/mu);
  assert.doesNotMatch(env, /NGROK_|ngrok/u);
  assert.match(compose, /N8N_HOST: localhost/u);
  assert.match(compose, /N8N_PROTOCOL: http/u);
  assert.match(compose, /N8N_EDITOR_BASE_URL: http:\/\/localhost:5678\//u);
  assert.match(compose, /N8N_WEBHOOK_URL: http:\/\/localhost:5678\//u);
  assert.match(compose, /N8N_SECURE_COOKIE: "false"/u);
  assert.deepEqual(getLocalN8nStackServiceNames(installation), ["n8n"]);
});

test("schema one stack markers keep ngrok mode without rewrite", () => {
  const installation = createLocalN8nStackInstallation({
    plan: plan(), randomBytes: length => Buffer.alloc(length, 14),
  });
  const { publicAccess: unused, ...legacy } = installation.marker;
  Object.assign(legacy, { schemaVersion: 1, ngrokInspectorPort: 4040 });
  const validated = validateLocalN8nStackMarker(legacy);
  assert.equal(validated.publicAccess, "ngrok");
  assert.ok(getLocalN8nStackServiceNames(validated).includes("ngrok"));
});

test("stack removal refuses attached add-ons and unknown containers before down", async t => {
  const homeDirectory = await testHome(t);
  const { runner: setup } = createStackRunner();
  await installLocalN8nStack({
    plan: plan(), secrets: { ngrokAuthtoken: "ngrok-private-token",
      basicAuthUsername: "operator", basicAuthPassword: "long-private-password" },
    publicExposureConfirmation: "EXPOSE_LOCAL_N8N_VIA_NGROK", homeDirectory, runProcess: setup,
  });
  const { runner, calls } = createStackRunner({
    initialResources: true,
    attachedContainers: [
      { id: "a".repeat(64), name: "relmio-sidecar-1", target: "n8n-openai-oauth" },
      { id: "b".repeat(64), name: "my-app", target: "other" },
      { id: "c".repeat(64), name: "relmio-model-1", target: "n8n-local-model" },
      { id: "d".repeat(64), name: "relmio-supergrok-1", target: "n8n-supergrok-oauth" },
      { id: "e".repeat(64), name: "relmio-assistant-1", target: "n8n-ai-assistant" },
      { id: "f".repeat(64), name: "relmio-claude", target: "n8n-claude-oauth" },
    ],
  });
  await assert.rejects(() => removeLocalN8nStack({
    homeDirectory, runProcess: runner, confirmation: "REMOVE_LOCAL_N8N_STACK",
  }), /Remove the add-ons connected to this n8n first: Assistant tools, ChatGPT plan sidecar, Claude, SuperGrok, local model, my-app\./u);
  assert.equal(calls.some(call => call.args.includes("down")), false);
});

test("Windows home with spaces remains one resolved Docker working directory", async () => {
  const home = String.raw`C:\Users\First Last`;
  const root = await resolveLocalN8nStackInstallRoot({
    homeDirectory: home, platform: "win32", env: {},
    fileSystem: { realpath: async path => path },
  });
  assert.equal(root, win32.join(home, ".relmio", "local", "n8n-stack"));
  assert.equal(root.includes("First Last"), true);
});

test("private installation stays healthy without ngrok and writes no public credentials", async t => {
  const homeDirectory = await testHome(t);
  const { calls, runner } = createStackRunner({ publicAccess: "none" });
  const result = await installLocalN8nStack({
    plan: plan({ publicAccess: "none", ngrokHostname: null }),
    secrets: {}, homeDirectory, runProcess: runner,
  });
  assert.equal(result.publicAccess, "none");
  assert.deepEqual(result.containerServices, ["n8n"]);
  assert.equal(result.ngrokPublicUrl, null);
  const root = join(homeDirectory, ".relmio", "local", "n8n-stack");
  await assert.rejects(() => stat(join(root, "ngrok.yml")), { code: "ENOENT" });
  await assert.rejects(() => stat(join(root, ".runtime", "traffic-policy.yml")), { code: "ENOENT" });
  assert.doesNotMatch(await nodeFileSystem.readFile(join(root, ".env"), "utf8"), /NGROK_/u);
  const status = await getLocalN8nStackStatus({ homeDirectory, runProcess: runner });
  assert.deepEqual({ managed: status.managed, state: status.state }, { managed: true, state: "healthy" });
  assert.equal(status.snapshot.components.ngrok, false);
  assert.equal(status.snapshot.endpoints.ngrokPublic, null);
  assert.equal(calls.some(call => call.args.includes("ngrok")), false);
  assert.equal((await removeLocalN8nStack({
    homeDirectory, runProcess: runner, confirmation: "REMOVE_LOCAL_N8N_STACK",
  })).removed, true);
});

test("legacy schema-one stack remains resumable and removable without marker migration", async t => {
  const homeDirectory = await testHome(t);
  const { installRoot, marker } = await writeManagedStackMarker(homeDirectory);
  const { publicAccess: unused, ...legacy } = marker;
  Object.assign(legacy, { schemaVersion: 1, ngrokInspectorPort: 4040 });
  const markerPath = join(installRoot, ".managed-by-relmio.json");
  await nodeFileSystem.writeFile(markerPath, `${JSON.stringify(legacy)}\n`, { mode: 0o600 });
  const { runner } = createStackRunner({
    initialResources: true,
    n8nImage: localN8nPin("2.36.8"),
    ngrokPublishers: [{ URL: "127.0.0.1", PublishedPort: 4040, TargetPort: 4040, Protocol: "tcp" }],
  });
  const stopped = await getLocalN8nStackStatus({ homeDirectory, runProcess: runner });
  assert.equal(stopped.snapshot.publicAccess, "ngrok");
  assert.equal((await resumeLocalN8nStack({ homeDirectory, runProcess: runner, confirmed: true })).resumed, true);
  assert.equal(JSON.parse(await nodeFileSystem.readFile(markerPath, "utf8")).schemaVersion, 1);
  assert.equal((await removeLocalN8nStack({
    homeDirectory, runProcess: runner, confirmation: "REMOVE_LOCAL_N8N_STACK",
  })).removed, true);
});

const LEGACY_RUNTIME = {
  initialResources: true,
  n8nImage: LEGACY_STACK_COMPOSE.match(/^    image: (.+)$/mu)[1],
  ngrokImage: LEGACY_STACK_COMPOSE.match(/^  ngrok:\n    image: (.+)$/mu)[1],
  n8nPublishedPort: LEGACY_STACK_N8N_PORT,
  ngrokPublishers: [{ URL: "127.0.0.1", PublishedPort: LEGACY_STACK_INSPECTOR_PORT, TargetPort: 4040, Protocol: "tcp" }],
};

test("doctor checks the published inspector against the owned stack generation", async t => {
  for (const legacy of [false, true]) {
    const homeDirectory = await testHome(t);
    if (legacy) await writeLegacyStack(homeDirectory);
    else await writeManagedStackMarker(homeDirectory, { n8nPort: LEGACY_STACK_N8N_PORT });
    const { runner } = createStackRunner({
      ...LEGACY_RUNTIME, initialServiceStates: { n8n: "running", ngrok: "running" },
    });
    const report = await runDoctor({
      relmioVersion: "0.26.0", nodeVersion: process.versions.node, nodePatched: true, homeDirectory, env: {},
      getDockerStatus: async () => ({ dockerAvailable: true, dockerHost: DOCKER_HOST }),
      getDashboardStatus: options => getLocalDashboardStatus({ ...options, inspectLocalN8nStack: getLocalN8nStackStatus }),
      runProcess: spec => {
        if (spec.args[0] !== "ps" || spec.args[1] !== "--filter") return runner(spec);
        const stdout = spec.args.includes("label=io.relmio.managed=true") ? [
          `local-n8n-stack|n8n|127.0.0.1:${LEGACY_STACK_N8N_PORT}->5678/tcp`,
          `local-n8n-stack|ngrok|127.0.0.1:${LEGACY_STACK_INSPECTOR_PORT}->4040/tcp`,
        ].join("\n") : "";
        return { code: 0, stdout };
      },
    });
    const codes = report.findings.map(finding => finding.code);
    assert.ok(codes.includes("n8n_update_available"));
    assert.ok(!codes.includes("published_ports_unchecked"));
    assert.equal(codes.includes("published_port_unexpected"), !legacy);
  }
});

test("a stack with the prior ngrok agent and no published inspector resumes and removes without an upgrade", async t => {
  const homeDirectory = await testHome(t);
  const { installRoot, marker } = await writeManagedStackMarker(homeDirectory);
  const path = join(installRoot, "docker-compose.yml");
  const prior = createLocalN8nStackComposeFile({ installation: marker })
    .replace(LOCAL_N8N_STACK_IMAGES.ngrok, LEGACY_RUNTIME.ngrokImage)
    .replace('      NGROK_OPTIONAL_TELEMETRY: "false"\n', "");
  await nodeFileSystem.writeFile(path, prior);
  const { calls, runner: runProcess } = createStackRunner({ initialResources: true, ngrokImage: LEGACY_RUNTIME.ngrokImage });
  assert.equal((await getLocalN8nStackStatus({ homeDirectory, runProcess })).snapshot.canResume, true);
  assert.equal((await resumeLocalN8nStack({ homeDirectory, runProcess, confirmed: true })).resumed, true);
  assert.equal((await getLocalN8nStackStatus({ homeDirectory, runProcess })).state, "healthy");
  assert.equal(await nodeFileSystem.readFile(path, "utf8"), prior);
  assert.equal((await removeLocalN8nStack({ homeDirectory, runProcess, confirmation: "REMOVE_LOCAL_N8N_STACK" })).removed, true);
  assert.equal(calls.some(({ args }) => args.includes("pull") || args.includes("up")), false);
});

test("a running 0.24.0 stack with its published inspector stays healthy and removable", async t => {
  const homeDirectory = await testHome(t);
  const { installRoot } = await writeLegacyStack(homeDirectory);
  const { calls, runner } = createStackRunner({
    ...LEGACY_RUNTIME, initialServiceStates: { n8n: "running", ngrok: "running" },
  });
  const { fileSystem, mutations } = createStatusFileSystem();
  const status = await getLocalN8nStackStatus({ homeDirectory, runProcess: runner, fileSystem });
  assert.deepEqual({ managed: status.managed, state: status.state }, { managed: true, state: "healthy" });
  assert.deepEqual(status.snapshot.endpoints, {
    n8nLocal: `http://localhost:${LEGACY_STACK_N8N_PORT}`,
    ngrokPublic: "https://relmio-legacy.ngrok.app",
  });
  assert.equal(status.snapshot.canRemove, true);
  assert.equal(status.snapshot.n8nUpdateAvailable, true);
  assert.doesNotMatch(JSON.stringify(status.snapshot), new RegExp(`inspector|${LEGACY_STACK_INSPECTOR_PORT}`, "iu"));
  assertStatusProcessCallsAreReadOnly(calls);
  assert.deepEqual(mutations, []);

  assert.deepEqual(await removeLocalN8nStack({
    homeDirectory, runProcess: runner, confirmation: "REMOVE_LOCAL_N8N_STACK",
  }), { target: LOCAL_N8N_STACK_TARGET, removed: true, deploymentMode: "removed-owned-disposable-stack" });
  assert.equal(calls.some(call => call.args.join(" ").includes("down --volumes --remove-orphans")), true);
  await assert.rejects(() => stat(installRoot), { code: "ENOENT" });
});

test("a stopped 0.24.0 stack resumes on its own files without a rewrite", async t => {
  const homeDirectory = await testHome(t);
  const { files } = await writeLegacyStack(homeDirectory);
  const { calls, runner } = createStackRunner(LEGACY_RUNTIME);
  const stopped = await getLocalN8nStackStatus({ homeDirectory, runProcess: runner });
  assert.deepEqual({ state: stopped.state, canResume: stopped.snapshot.canResume }, { state: "stopped", canResume: true });
  assert.equal(stopped.snapshot.n8nUpdateAvailable, true);
  const result = await resumeLocalN8nStack({ homeDirectory, runProcess: runner, confirmed: true });
  assert.equal(result.resumed, true);
  assert.equal(result.hostPublication, `n8n http://127.0.0.1:${LEGACY_STACK_N8N_PORT}`);
  assert.equal(calls.some(call => call.args.includes("up") || call.args.includes("down")), false);
  for (const [path, contents] of files) assert.equal(await nodeFileSystem.readFile(path, "utf8"), contents);
  const healthy = await getLocalN8nStackStatus({ homeDirectory, runProcess: runner });
  assert.equal(healthy.state, "healthy");
  assert.equal(healthy.snapshot.n8nUpdateAvailable, true);
});

test("the old inspector publication is tolerated only for 0.24.0 markers and only on loopback", async t => {
  const legacyPublication = LEGACY_RUNTIME.ngrokPublishers;
  for (const { name, legacy, ngrokPublishers, expected } of [
    { name: "0.24.0 stack after its inspector publication was removed", legacy: true,
      ngrokPublishers: [{ URL: "", PublishedPort: 0, TargetPort: 4040, Protocol: "tcp" }], expected: "healthy" },
    { name: "0.24.0 stack with the inspector on all interfaces", legacy: true,
      ngrokPublishers: [{ ...legacyPublication[0], URL: "0.0.0.0" }], expected: "partial" },
    { name: "new stack with a published inspector", legacy: false, ngrokPublishers: legacyPublication, expected: "partial" },
  ]) {
    await t.test(name, async subtest => {
      const homeDirectory = await testHome(subtest);
      if (legacy) await writeLegacyStack(homeDirectory);
      else await writeManagedStackMarker(homeDirectory, { n8nPort: LEGACY_STACK_N8N_PORT });
      const { runner } = createStackRunner({
        ...LEGACY_RUNTIME, ngrokPublishers, initialServiceStates: { n8n: "running", ngrok: "running" },
      });
      const status = await getLocalN8nStackStatus({ homeDirectory, runProcess: runner });
      assert.equal(status.state, expected);
    });
  }
});

test("0.24.0 markers keep their retired inspector port without using it", () => {
  const legacy = validateLocalN8nStackMarker(legacyStackMarker(DOCKER_HOST));
  assert.equal(legacy.schemaVersion, 2);
  assert.equal(Object.hasOwn(legacy, "ngrokInspectorPort"), false);
  assert.deepEqual(validateLocalN8nStackMarker(legacy), legacy);
  const { marker } = createLocalN8nStackInstallation({ plan: plan(), randomBytes: length => Buffer.alloc(length, 15) });
  assert.equal(marker.schemaVersion, 3);
  assert.equal(Object.hasOwn(marker, "ngrokInspectorPort"), false);
  assert.throws(() => validateLocalN8nStackMarker({ ...marker, ngrokInspectorPort: LEGACY_STACK_INSPECTOR_PORT }));
  assert.throws(() => normalizeLocalN8nStackPlan({ ...plan(), ngrokInspectorPort: LEGACY_STACK_INSPECTOR_PORT }));
});
