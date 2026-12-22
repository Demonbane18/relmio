import assert from "node:assert/strict";
import { dirname, resolve, sep } from "node:path";
import { lstat, readFile } from "node:fs/promises";
import test from "node:test";
import { runCodexSiwcCommand } from "../src/services/codex-login.js";
import { noOpLocalPathLockDown } from "./helpers/local-security.js";

const options = {
  target: "codex-chatgpt",
  // Production passes resolved native roots; a POSIX literal is not normalized on Windows.
  installRoot: resolve("/private/relmio/local/codex-chatgpt"),
  dockerHost: "unix:///var/run/docker.sock",
  projectName: "relmio-codex-chatgpt-0123456789abcdef0123456789abcdef",
  registrationId: "registration_codex_test",
  lockDownPath: noOpLocalPathLockDown,
};

const imageId = `sha256:${"7".repeat(64)}`;
const serviceConfig = {
  build: { context: "/old-install", dockerfile: "Dockerfile" }, user: "node",
  environment: { N8N_OPENAI_OAUTH_HOME: "/home/node/.relmio-siwc", UNRELATED: "private-sentinel" },
  labels: { unrelated: "private-sentinel" }, env_file: ["private-sentinel"],
  command: ["private-sentinel"], ports: [{ target: 4500, published: "14500" }],
  volumes: [{ type: "volume", source: "siwc-store", target: "/home/node/.relmio-siwc" }],
  networks: { default: null }, init: true, read_only: true, cap_drop: ["ALL"],
  security_opt: ["no-new-privileges:true"], tmpfs: ["/tmp:size=64m,mode=1777,nodev,nosuid",
    "/run:size=16m,mode=0755,nodev,nosuid", "/home/node/.cache:uid=1000,gid=1000,mode=0700,nodev,nosuid"],
  pids_limit: 128, mem_limit: "2g", cpus: 2,
  // Compose 2.17 renders the generated `core: 0` as an invalid input mapping.
  ulimits: { core: {}, nofile: { soft: 1024, hard: 1024 } },
};
const composeConfig = {
  services: { codex: serviceConfig },
  secrets: { unrelated: { file: "private-sentinel" } }, configs: { unrelated: { content: "private-sentinel" } },
  volumes: { "siwc-store": { name: `${options.projectName}_siwc-store` } },
  networks: { default: { name: `${options.projectName}_default` } },
};
function metadata(spec) {
  if (spec.args[0] === "image") return { code: 0, stdout: imageId };
  if (spec.args.includes("config")) return { code: 0, stdout: JSON.stringify(composeConfig) };
  return null;
}

test("only a selected local Codex installation may run protected SIWC operations", async () => {
  let calls = 0;
  const runProcess = async () => { calls++; return { code: 0, stdout: "{}" }; };
  for (const invalid of [
    { target: "xai-grok-build" },
    { installRoot: "../codex-chatgpt" },
    { installRoot: `${options.installRoot}${sep}..${sep}other` },
    { dockerHost: "tcp://attacker.example:2375" },
    { projectName: "relmio-codex-chat-0123456789abcdef0123456789abcdef" },
    { projectName: "relmio-codex-chatgpt-0123456789abcdef0123456789abcdef; docker stop n8n" },
    { command: "account/login/start" },
    { command: "../../../bin/sh" },
  ]) await assert.rejects(() => runCodexSiwcCommand({ ...options, command: "host", ...invalid, runProcess }));
  assert.equal(calls, 0);
});

test("protected transfer travels via stdin, not the Docker command line or output", async () => {
  const contents = Buffer.from(JSON.stringify({ handoffId: "test-only", secret: "do-not-print" }));
  let captured;
  const result = await runCodexSiwcCommand({
    ...options, command: "accept", input: contents,
    runProcess: async spec => {
      if (metadata(spec)) return metadata(spec);
      captured = spec;
      const model = await readFile(spec.args[spec.args.indexOf("--file") + 1], "utf8");
      assert.doesNotMatch(model, /do-not-print|private-sentinel|registration_codex_test/u);
      return { code: 0, stdout: '{"handoffId":"test-only"}' };
    },
  });
  assert.equal(result.handoffId, "test-only");
  assert.strictEqual(captured.input, contents);
  assert.equal(captured.file, "docker");
  assert.equal(captured.args.some(arg => arg.includes("do-not-print")), false);
  assert.equal(captured.args.includes("account/login/start"), false);
  assert.equal(captured.args.includes("codex-home"), false);
  assert.equal(captured.args.includes("accept"), true);
});

test("read-only account inspection never creates a one-off Docker container", async () => {
  let args;
  await runCodexSiwcCommand({
    ...options, command: "account-live",
    runProcess: async spec => { args = spec.args; return { code: 0, stdout: '{"account":null}' }; },
  });
  assert.ok(args.includes("exec"));
  assert.equal(args.includes("run"), false);
});

test("failed installed-owner operations do not expose raw diagnostics", async () => {
  await assert.rejects(
    () => runCodexSiwcCommand({ ...options, command: "sign-out", input: Buffer.from("{}"),
      runProcess: async () => ({ code: 1, stdout: "access_token=secret", stderr: "refresh_token=secret" }) }),
    error => !/access_token|refresh_token|secret/u.test(error.message),
  );
  await assert.rejects(() => runCodexSiwcCommand({
    ...options, command: "accept", input: Buffer.alloc(128 * 1024 + 1),
    runProcess() { throw new Error("should not run"); },
  }));
});

test("accept validates selected registration before spawning and sends explicit CLI environment", async () => {
  let captured;
  const runProcess = async spec => {
    if (metadata(spec)) return metadata(spec);
    captured = spec; return { code: 0, stdout: "{}" };
  };
  for (const registrationId of [undefined, "../other", "a;docker stop n8n", ""]) {
    await assert.rejects(() => runCodexSiwcCommand({
      ...options, registrationId, command: "accept", input: Buffer.from("{}"), runProcess,
    }));
  }
  assert.equal(captured, undefined);
  await runCodexSiwcCommand({ ...options, command: "accept", input: Buffer.from("{}"), runProcess });
  assert.ok(captured.args.includes(`RELMIO_REGISTRATION_ID=${options.registrationId}`));
  assert.equal(captured.args.at(-1), "accept");
});

test("receipt CLI bounds identity request and reports lost attestation as unknown", async () => {
  let calls = 0;
  const runProcess = async spec => { calls++; return metadata(spec) ?? { code: 0, stdout: '{"receipt":null}' }; };
  await assert.rejects(() => runCodexSiwcCommand({ ...options, command: "receipt", input: Buffer.alloc(8193), runProcess }));
  assert.equal(calls, 0);
  assert.deepEqual(await runCodexSiwcCommand({ ...options, command: "receipt", input: Buffer.from("{}"), runProcess }), { receipt: null });
  await assert.rejects(() => runCodexSiwcCommand({ ...options, command: "receipt", input: Buffer.from("{}"),
    runProcess: async spec => metadata(spec) ?? ({ code: 0, stdout: "malformed", stderr: "secret" }) }),
    error => error.remoteOutcomeUnknown === true && !error.message.includes("secret"));
});

test("Codex host provisioning creates the three owned volumes before accepting the handoff", async () => {
  for (const target of ["codex-chatgpt", "codex-chat"]) {
    const projectName = `relmio-${target}-${options.projectName.slice(-32)}`;
    const service = target === "codex-chatgpt" ? "codex" : "codex-chat";
    await runCodexSiwcCommand({ ...options, target, projectName, command: "host", async runProcess(spec) {
      if (metadata(spec)) return metadata(spec);
      const config = JSON.parse(await readFile(spec.args[spec.args.indexOf("--file") + 1], "utf8"));
      const mounts = config.services[service].volumes;
      assert.deepEqual(Object.fromEntries(mounts.map(({ source, target }) => [source, target])), {
        "codex-state": "/home/node/.codex", "siwc-store": "/home/node/.relmio-siwc", "codex-workspace": "/workspace",
      });
      for (const { source } of mounts) {
        assert.equal(config.volumes[source].name, `${projectName}_${source}`);
        assert.equal(config.volumes[source].labels["io.relmio.install"], projectName.slice(-32));
      }
      return { code: 0, stdout: "{}" };
    } });
  }
});

test("Codex maintenance pins the tagged or retained image ID without building or pulling", async () => {
  for (const fault of ["tagged", "tag-vanished", "image-vanished"]) {
    for (const target of ["codex-chatgpt", "codex-chat"]) {
      const service = target === "codex-chatgpt" ? "codex" : "codex-chat";
      const original = { ...composeConfig, services: { [service]: serviceConfig } };
      const projectName = `relmio-${target}-${options.projectName.slice(-32)}`;
      let temporaryFile;
      let builds = 0;
      let pulls = 0;
      const tag = service === "codex" ? `${projectName}-codex` : `${projectName}:local`;
      const container = `${projectName}-${service}-1`;
      const labels = { "com.docker.compose.project": projectName, "com.docker.compose.service": service };
      const inspected = [];
      const runProcess = async spec => {
        if (spec.args[0] === "image" || spec.args[0] === "container") {
          const name = spec.args.at(-1);
          inspected.push(name);
          if (name === tag) return fault === "tag-vanished" ? { code: 1, stdout: "" } : { code: 0, stdout: imageId };
          if (name === container) return { code: 0, stdout: JSON.stringify({
            Name: `/${container}`, Image: imageId, Config: { Image: tag, Labels: {
              ...labels, "io.relmio.managed": "true", "io.relmio.target": target, "io.relmio.install": projectName.slice(-32),
            } },
          }) };
          assert.equal(name, imageId);
          return { code: 0, stdout: JSON.stringify({ Id: imageId, Labels: labels }) };
        }
        if (spec.args.includes("config")) return { code: 0, stdout: JSON.stringify(original) };
        assert.deepEqual(inspected, fault === "tag-vanished" ? [tag, container, imageId] : [tag]);
        const path = spec.args[spec.args.indexOf("--file") + 1];
        const config = path === "docker-compose.yml" ? original : JSON.parse(await readFile(path, "utf8"));
        const selected = config.services[service];
        if (selected.build) builds++;
        if (selected.pull_policy !== "never") pulls++;
        if (builds || pulls) return { code: 1, stdout: "" };
        temporaryFile = path;
        assert.doesNotMatch(JSON.stringify(config), /private-sentinel|registration_codex_test/u);
        assert.deepEqual(Object.keys(config.services), [service]);
        assert.equal(selected.image, imageId);
        assert.equal(selected.ports, undefined);
        assert.equal(selected.command, undefined);
        assert.deepEqual(selected.environment, {
          N8N_OPENAI_OAUTH_HOME: "/home/node/.relmio-siwc", RELMIO_RUNTIME_ID: projectName.slice(-32),
        });
        assert.ok(spec.args.includes(`RELMIO_REGISTRATION_ID=${options.registrationId}`));
        for (const key of ["user", "init", "read_only", "cap_drop", "security_opt", "tmpfs", "pids_limit", "mem_limit", "cpus", "networks"]) {
          assert.deepEqual(selected[key], serviceConfig[key], key);
        }
        assert.deepEqual(selected.ulimits, { core: 0, nofile: { soft: 1024, hard: 1024 } });
        assert.equal(config.networks.default.name, `${projectName}_default`);
        assert.deepEqual(selected.volumes, serviceConfig.volumes);
        assert.deepEqual(Object.keys(config.volumes), ["siwc-store"]);
        assert.equal(config.volumes["siwc-store"].name, `${projectName}_siwc-store`);
        assert.equal(config.volumes["siwc-store"].labels["io.relmio.install"], projectName.slice(-32));
        if (process.platform !== "win32") {
          assert.equal((await lstat(path)).mode & 0o077, 0);
          assert.equal((await lstat(dirname(path))).mode & 0o077, 0);
        }
        return fault === "image-vanished" ? { code: 1, stdout: "" } : { code: 0, stdout: '{"account":{"session":"signed-out"}}' };
      };
      const operation = () => runCodexSiwcCommand({ ...options, target,
        projectName, command: "sign-out",
        input: Buffer.from("{}"), runProcess });
      if (fault === "image-vanished") await assert.rejects(operation);
      else assert.equal((await operation()).account.session, "signed-out");
      assert.equal(builds, 0, `${target}: ${fault}`);
      assert.equal(pulls, 0, `${target}: ${fault}`);
      await assert.rejects(lstat(dirname(temporaryFile)), { code: "ENOENT" });
    }
  }
});

test("temporary cleanup cannot hide sign-out, its revocation warning or the operation error", async () => {
  for (const code of ["EBUSY", "EPERM", "EACCES"]) {
    const failure = new Error("operation failed");
    const result = { account: { session: "signed-out" }, revocation: "unconfirmed" };
    const signOut = fail => runCodexSiwcCommand({
      ...options, command: "sign-out",
      fileSystem: {
        async mkdtemp() { return resolve(options.installRoot, "temporary"); },
        async writeFile() {},
        async rm() { throw Object.assign(new Error(), { code }); },
      },
      async runProcess(spec) {
        if (metadata(spec)) return metadata(spec);
        if (fail) throw failure;
        return { code: 0, stdout: JSON.stringify(result) };
      },
    });
    assert.deepEqual(await signOut(false), result);
    await assert.rejects(() => signOut(true), error => error === failure);
  }
});

test("Windows maintenance refuses to write in an unprotected directory or run an unprotected file", async () => {
  for (const failure of ["directory", "file", null]) {
    const directory = resolve(options.installRoot, "temporary");
    let directoryPrivate = false;
    let filePrivate = false;
    let written = false;
    let cleaned = false;
    let ran = false;
    const operation = () => runCodexSiwcCommand({
      ...options, command: "account", platform: "win32",
      fileSystem: {
        async mkdtemp() { return directory; },
        async writeFile(path, contents, options) {
          assert.equal(directoryPrivate, true);
          assert.equal(dirname(path), directory);
          assert.equal(options.flag, "wx");
          assert.doesNotMatch(contents, /private-sentinel/u);
          written = true;
        },
        async rm(path) { assert.equal(path, directory); cleaned = true; },
      },
      async lockDownPath(path, { kind = "directory", platform }) {
        assert.equal(platform, "win32");
        if (failure === kind) throw Object.assign(new Error(), { code: "EACCES" });
        if (path === directory && kind === "directory") directoryPrivate = true;
        if (dirname(path) === directory && kind === "file" && written) filePrivate = true;
      },
      async runProcess(spec) {
        if (metadata(spec)) return metadata(spec);
        assert.equal(filePrivate, true);
        ran = true;
        return { code: 0, stdout: '{"account":null}' };
      },
    });
    if (failure) await assert.rejects(operation, { code: "EACCES" });
    else await operation();
    assert.equal(written, failure !== "directory");
    assert.equal(ran, !failure);
    assert.equal(cleaned, true);
  }
});

test("Codex missing-tag recovery accepts only the exact owned container image", async () => {
  for (const fault of [null, "foreign-owner", "foreign-reference", "missing-image", "invalid-id",
    "foreign-project", "foreign-service", "wrong-digest", "wrong-container-digest", "enable-plan"]) {
    let helpers = 0;
    const runProcess = async spec => {
      if (spec.args[0] === "image") {
        if (spec.args.at(-1) !== imageId || fault === "missing-image") return { code: 1, stdout: "" };
        if (spec.args.includes("{{.Id}}")) return { code: 0, stdout: imageId };
        return { code: 0, stdout: JSON.stringify({
          Id: fault === "wrong-digest" ? `sha256:${"8".repeat(64)}` : imageId,
          Labels: {
            "com.docker.compose.project": fault === "foreign-project" ? "foreign" : options.projectName,
            "com.docker.compose.service": fault === "foreign-service" ? "foreign" : "codex",
          },
        }) };
      }
      if (spec.args[0] === "container") return { code: 0, stdout: JSON.stringify({
        Name: `/${options.projectName}-codex-1`, Image: fault === "invalid-id" ? "mutable:tag" : imageId,
        Config: { Image: fault === "foreign-reference" ? "foreign:local" : `${options.projectName}-codex`, Labels: {
          "com.docker.compose.project": options.projectName, "com.docker.compose.service": "codex",
          "com.docker.compose.image": fault === "wrong-container-digest" ? `sha256:${"9".repeat(64)}` : imageId,
          "io.relmio.managed": "true", "io.relmio.target": "codex-chatgpt",
          "io.relmio.install": fault === "foreign-owner" ? "e".repeat(32) : options.projectName.slice(-32),
        } },
      }) };
      if (spec.args.includes("config")) return metadata(spec);
      helpers++;
      const config = JSON.parse(await readFile(spec.args[spec.args.indexOf("--file") + 1], "utf8"));
      assert.equal(config.services.codex.image, imageId);
      assert.equal(config.services.codex.build, undefined);
      return { code: 0, stdout: '{"account":{"session":"signed-out"}}' };
    };
    const operation = () => runCodexSiwcCommand({ ...options,
      command: fault === "enable-plan" ? "enable-plan" : "sign-out", input: Buffer.from("{}"), runProcess });
    if (fault) await assert.rejects(operation, { code: "local_image_missing" });
    else assert.equal((await operation()).account.session, "signed-out");
    assert.equal(helpers, fault ? 0 : 1);
  }
});

test("installed model catalog uses the active owner's PID namespace and never creates a helper", async () => {
  let captured;
  const result = await runCodexSiwcCommand({ ...options, command: "models",
    runProcess: async spec => {
      captured = spec;
      assert.equal(spec.args.includes("exec"), true);
      assert.equal(spec.args.includes("run"), false);
      return { code: 0, stdout: '{"models":[{"slug":"selected-model"}]}' };
    },
  });
  assert.equal(captured.args.at(-1), "models");
  assert.deepEqual(result.models, [{ slug: "selected-model" }]);
});
