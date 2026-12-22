import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { lockDownLocalPath } from "../src/infrastructure/local-process.js";
import { runDoctor } from "../src/services/doctor.js";
import { STACK_COPY } from "../src/templates/local-n8n-stack/backup.js";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getLocalN8nStackLabels, LOCAL_N8N_STACK_REMOVE_CONFIRMATION, LOCAL_N8N_VERSION, validateLocalN8nStackMarker } from "../src/domain/local-n8n-stack.js";
import { createLocalN8nStackComposeFile, LOCAL_N8N_STACK_IMAGES, renderStackCompose } from "../src/templates/local-n8n-stack/index.js";
import { getLocalN8nStackStatus, removeLocalN8nStack, resumeLocalN8nStack } from "../src/services/local-n8n-stack-installer.js";
import { reviewLocalN8nStackUpgrade as review, upgradeLocalN8nStack as upgrade, recoverLocalN8nStackUpgrade as recover,
  getLocalN8nStackUpgradeStatus as status, getUnfinishedLocalN8nStackUpgrade as unfinished,
  deleteLocalN8nStackBackup as retire } from "../src/services/local-n8n-stack-upgrade.js";
import { acquireLocalIntegrationLifecycleLock } from "../src/services/local-integration-lifecycle-lock.js";
import { withTestLocalSecurity } from "./helpers/local-security.js";
import * as legacy from "./fixtures/local-n8n-stack-v0.24.0.mjs";

const host = process.platform === "win32" ? "npipe:////./pipe/dockerDesktopLinuxEngine" : "unix:///var/run/docker.sock";
const key = "0".repeat(64);
const project = legacy.LEGACY_STACK_PROJECT;
const original = `${project}_n8n-data`;
const hash = value => createHash("sha256").update(value).digest("hex");
const markerFile = ".managed-by-relmio.json";
const target = LOCAL_N8N_STACK_IMAGES.n8n;
// SHA-256 of the public fixture rendered by each published tag's own template.
const releases = {
  "0.10.0": "5bb0c9ef5c70a9d08cb67706b50f0e835b199be913d42e4bc482e0f1eecda39e",
  "0.12.0": "3c9a98336fc7076fc72c48db7400df29af2162452a75dc7c4ed017328eff4add",
  "0.12.2": "3f8b368415732a25b5f8100f9d2d329a0fb82a6134f2c8840f49c27fd982611d",
  "0.21.0": "3f8b368415732a25b5f8100f9d2d329a0fb82a6134f2c8840f49c27fd982611d",
  "0.22.0": "4efd2a99a7217a86fae9ce96eb7ca1f72e02c69b87f07829170e3c35c93d9d8d",
  "0.25.1": "5a05275bde5b2915d2ad42fd3dc56c31969d11605890fbd6d2afafd79e91cacb",
};
function release(version) {
  const marker = legacy.legacyStackMarker(host);
  let compose = legacy.LEGACY_STACK_COMPOSE;
  let env = legacy.LEGACY_STACK_ENV;
  let ngrok = legacy.LEGACY_STACK_NGROK_CONFIG;
  if (version === "0.25.1") {
    marker.schemaVersion = 3;
    delete marker.ngrokInspectorPort;
    compose = compose.replace('    command: ["http"', '    # ngrok publishes no host port. Its agent API stays on loopback in this container for the health check, and --inspect=false keeps no copies of requests.\n    command: ["http"')
      .replace('traffic-policy.yml"]', 'traffic-policy.yml", "--inspect=false"]').replace('    ports:\n      - "127.0.0.1:4041:4040"\n', '');
    env = env.replace(/^NGROK_INSPECTOR_PORT=.*\n/mu, "");
    ngrok = ngrok.replace("0.0.0.0", "127.0.0.1");
  } else if (version !== "0.22.0") {
    marker.schemaVersion = 1;
    delete marker.publicAccess;
    compose = compose.replaceAll("unless-stopped", '"no"').replace(/2\.42\.5@sha256:\w+/u,
      "2.36.8@sha256:cfe2704ff858395503d42548206c2c99ea351a205e941063a9d9b77b0f404478");
    if (["0.10.0", "0.12.0"].includes(version)) compose = compose.replaceAll('"no-new-privileges:true"', 'no-new-privileges:true');
    if (version === "0.10.0") {
      compose = compose.replace(/    healthcheck:\n      test: \["CMD", "wget", "-q"[^]*?start_period: 10s\n/u, "");
      env = env.replaceAll('"', '');
    }
  }
  assert.equal(hash(compose), releases[version]);
  return { marker, compose, env, ngrok };
}

test("published Assistant and private templates retain network, certificate and SearXNG definitions", () => {
  for (const [template, sourceSchema, expected] of [
    ["0.10", 1, "b5a23609bd4b85b32caf1e6d6d92b23be85330edcbe3259a9e9fc68c96810d46"],
    ["0.12", 1, "bd7e419c7f2835df8959e52fdefafd830473550d924741b0c7d3db5751b718d6"],
    ["0.12.2", 1, "4dbfecbfd769d42b736a4852564bcf4d22633a7958710132faa5f0ec31f88ee5"],
    ["0.22", 2, "6775d7d1f4932bc268f49ea00afbf0371cae86143f2f3b6a22ca4f95069f039a"],
    ["0.25", 3, "6775d7d1f4932bc268f49ea00afbf0371cae86143f2f3b6a22ca4f95069f039a"],
  ]) {
    const marker = { ...legacy.legacyStackMarker(host), assistantMode: "sandbox-with-searxng", schemaVersion: sourceSchema };
    if (sourceSchema !== 1) Object.assign(marker, { publicAccess: "none", ngrokHostname: null, ngrokInspectorPort: null });
    if (sourceSchema === 3) delete marker.ngrokInspectorPort;
    const safe = validateLocalN8nStackMarker(marker);
    const spec = { template, inspector: marker.ngrokInspectorPort, version: sourceSchema === 1 ? "2.36.8" : "2.42.5" };
    const source = renderStackCompose(safe, spec);
    assert.equal(hash(source), expected, template);
    const next = renderStackCompose(safe, { ...spec, version: "2.50.17", operationId: "f".repeat(32) });
    assert.equal(next.slice(next.indexOf("\n\n"), next.indexOf("\nvolumes:")), source.slice(source.indexOf("\n\n"), source.indexOf("\nvolumes:")));
    assert.equal(next.slice(next.indexOf("  sandbox-tls:\n")), source.slice(source.indexOf("  sandbox-tls:\n")));
  }
});

test("an upgraded public stack keeps the ngrok agent its release installed", () => {
  const { marker, compose } = release("0.25.1");
  const safe = validateLocalN8nStackMarker(marker);
  const render = (template, version, operationId) => renderStackCompose(safe, { template, inspector: null, version, operationId });
  const ngrok = text => text.match(/\n {2}ngrok:\n[\s\S]*?(?=\n\S)/u)[0];
  const current = createLocalN8nStackComposeFile({ installation: safe });
  assert.equal(render("0.25", "2.42.5"), compose);
  assert.equal(render("0.26", LOCAL_N8N_VERSION), current);
  const upgraded = ngrok(render("0.25", LOCAL_N8N_VERSION, "f".repeat(32)));
  assert.equal(upgraded, ngrok(compose));
  assert.match(upgraded, /ngrok:3\.39\.11-/u);
  assert.match(ngrok(current), /ngrok:3\.39\.17-[\s\S]*NGROK_OPTIONAL_TELEMETRY: "false"/u);
});

test("the isolated copy verifies nested binary data, refuses links and catches broken SQLite", { skip: process.platform === "win32" }, async t => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "stack-copy-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  await fs.mkdir(join(source, "binaryData"), { recursive: true });
  await fs.writeFile(join(source, "binaryData", "data"), Buffer.from([0, 254, 1]), { mode: 0o600 });
  await fs.writeFile(join(source, "config"), JSON.stringify({ encryptionKey: key }));
  const db = new DatabaseSync(join(source, "database.sqlite"));
  db.exec("CREATE TABLE workflows (id INTEGER PRIMARY KEY)");
  db.close();
  const require = createRequire(import.meta.url);
  async function copy(name) {
    const dir = join(root, name);
    await fs.mkdir(dir);
    const script = STACK_COPY.replaceAll("'/source'", JSON.stringify(source)).replaceAll("'/copy'", JSON.stringify(dir));
    const fake = { exitCode: 0 };
    let result;
    runInNewContext(script, { Buffer, require, process: fake, console: { log: text => { result = JSON.parse(text); } } });
    return { result, code: fake.exitCode };
  }
  assert.equal((await copy("good")).result.quickCheck, "ok");
  assert.deepEqual(await fs.readFile(join(root, "good", "binaryData", "data")), Buffer.from([0, 254, 1]));
  assert.equal((await fs.stat(join(root, "good", "binaryData", "data"))).mode & 0o777, 0o600);
  await fs.writeFile(join(source, "database.sqlite"), "not SQLite");
  assert.equal((await copy("bad-db")).code, 1);
  await fs.symlink(join(source, "config"), join(source, "alias"));
  assert.equal((await copy("bad-link")).code, 1);
  await assert.rejects(() => fs.lstat(join(root, "bad-link", "alias")), { code: "ENOENT" });
});

async function fixture(t, version = "0.22.0") {
  const { marker, compose, env, ngrok } = release(version);
  const homeDirectory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "stack-upgrade-")));
  t.after(() => fs.rm(homeDirectory, { recursive: true, force: true }));
  const local = join(homeDirectory, ".relmio", "local");
  const root = join(local, "n8n-stack");
  await fs.mkdir(join(root, ".runtime"), { recursive: true, mode: 0o700 });
  for (const [file, data] of Object.entries({
    "../../.managed-by-relmio-root.json": JSON.stringify({ schemaVersion: 1, kind: "relmio-local-root" }),
    [markerFile]: JSON.stringify(marker) + "\n", "docker-compose.yml": compose, ".env": env,
    "ngrok.yml": ngrok, ".runtime/traffic-policy.yml": legacy.LEGACY_STACK_TRAFFIC_POLICY,
  })) await fs.writeFile(join(root, file), data, { mode: 0o600 });
  const labels = { ...getLocalN8nStackLabels(marker), "com.docker.compose.project": project };
  const source = compose.match(/image: (\S+)/u)[1];
  const name = `${project}-n8n-1`;
  const edge = `${project}_edge`;
  const network = { Name: edge, Id: "d".repeat(64), Driver: "bridge", Internal: false, Labels: labels,
    Containers: { ["9".repeat(64)]: { Name: "connected-companion" } } };
  const volume = (Name, Labels) => ({ Name, Labels, Driver: "local", Scope: "local", Options: null,
    Mountpoint: `/var/lib/docker/volumes/${Name}/_data`, CreatedAt: "2026-01-01T00:00:00Z" });
  const volumes = new Map([[original, volume(original, { ...labels, "com.docker.compose.volume": "n8n-data" })]]);
  const publication = { "5678/tcp": [{ HostIp: "127.0.0.1", HostPort: "5679" }] };
  const make = (image, data, id, state) => ({ Id: id.repeat(64), Name: `/${name}`, Image: `sha256:${hash(image)}`,
    Config: { Image: image, Labels: { ...labels, "com.docker.compose.service": "n8n" }, Env: [`N8N_ENCRYPTION_KEY=${key}`] },
    HostConfig: { PortBindings: publication, ReadonlyRootfs: true, Privileged: false, CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges:true"] },
    NetworkSettings: { Networks: { [edge]: { NetworkID: network.Id, Aliases: ["n8n"] } }, Ports: publication },
    Mounts: [{ Name: data, Source: volumes.get(data).Mountpoint, Destination: "/home/node/.n8n", Type: "volume", RW: true }],
    State: { Status: state, Running: state === "running", StartedAt: "2026-03-01T00:00:00Z",
      FinishedAt: "2026-03-02T00:00:00Z", ExitCode: 0, Health: { Status: "healthy" } } });
  const f = { root, local, source, compose, homeDirectory, volumes, network, calls: [], violations: [],
    current: make(source, original, "a", "running"), effects: [], freeBytes: 4_000_000_000 };
  const out = data => ({ code: 0, stdout: typeof data === "string" ? data : JSON.stringify(data), stderr: "" });
  const rows = items => out(items.map(item => JSON.stringify(item)).join("\n"));
  function setState(state) { Object.assign(f.current.State, { Running: state === "running", Status: state }); }
  f.setState = setState;
  async function docker({ args: a, input }) {
    f.calls.push(a);
    const [op, sub] = a;
    const last = a.at(-1);
    const c = f.current;
    if (op === "context") return out(sub === "show" ? "desktop-linux" : JSON.stringify(host));
    if (op === "ps") {
      const filter = a[a.indexOf("--filter") + 1];
      if (a.includes("label=io.relmio.upgrade")) return out("");
      if (filter.startsWith("volume=")) {
        const mounted = filter.slice(7);
        return out([...(c?.Mounts[0].Name === mounted ? [c.Id] : []), ...(f.otherMount === mounted ? ["e".repeat(64)] : [])].join("\n"));
      }
      if (a.includes("--quiet")) return out(c ? c.Id : "");
      return rows(f.removed ? [] : [...(c ? [{ Name: name, Labels: labels }] : []), { Name: `${project}-ngrok-1`, Labels: labels }]);
    }
    if (op === "network") return sub === "ls" ? rows(f.removed ? [] : [{ Name: edge, Labels: labels }]) : out(network);
    if (op === "volume") {
      if (sub === "ls" && a.includes("label=io.relmio.upgrade")) {
        return rows([...volumes.values()].filter(v => v.Labels["io.relmio.upgrade"]));
      }
      if (sub === "ls") return a.includes("--quiet") ? out([...volumes.keys()].filter(v => a.some(s => s.includes(v))).join("\n")) : rows(volumes.has(original) ? [{ Name: original, Labels: labels }] : []);
      if (sub === "inspect") return volumes.has(last) ? out(volumes.get(last)) : { code: 1, stderr: "missing" };
      if (sub === "create") {
        const tags = Object.fromEntries(a.flatMap((arg, i) => arg === "--label" ? [a[i + 1].split("=")] : []));
        volumes.set(last, volume(last, tags));
        f.working = last;
        return out(last);
      }
      if (sub === "rm") { volumes.delete(last); return out(last); }
    }
    if (op === "container" && sub === "ls" && a.includes("label=io.relmio.upgrade")) return out("");
    if (op === "container" && sub === "inspect" && last === `${project}-ngrok-1`) {
      return out({ Id: "f".repeat(64), Name: `/${last}`, Config: { Labels: { ...labels, "com.docker.compose.service": "ngrok" } },
        State: { Running: !f.companionStopped, Status: f.companionStopped ? "exited" : "running" } });
    }
    if (op === "container" && sub === "inspect") return c && [name, c.Id].includes(last) ? out(c) : { code: 1, stderr: "missing" };
    if (op === "image") return out({ Id: `sha256:${hash(last)}`, Config: { Env: [] }, RepoDigests: [`n8nio/n8n@${last.split("@")[1]}`] });
    if (op === "pull") return out("");
    if (op === "exec") {
      if (f.wallClock) f.wallClock += 300000;
      if (f.migrationFails && c.Config.Image === target) return { code: 1, stderr: key };
      return out({ bytes: 120, freeBytes: f.freeBytes, keyHash: hash(key), version: c.Config.Image.split(":")[1].split("@")[0] });
    }
    if (op === "run") {
      if (!a.includes("--read-only") || !a.includes("none") || !a.includes("ALL") || !a.includes(target)) f.violations.push("unsafe helper");
      if (a.includes("--mount")) {
        if (!a.some(arg => arg.includes("dst=/copy"))) {
          if (c?.State.Running || c?.Config.Image === source || !a.some(arg => arg.includes("dst=/source,readonly"))) f.violations.push("unprotected verification");
          return out({ digest: hash(f.extraWrite ? "other" : "copy"), bytes: 120 });
        }
        if (c.State.Running || !a.some(arg => arg.includes(`src=${c.Mounts[0].Name},dst=/source,readonly`))) f.violations.push("live source");
        if (f.corrupt) return { code: 1, stderr: key };
        return out({ bytes: 120, digest: hash("copy"), keyHash: hash(key), quickCheck: "ok" });
      }
      return out({ sqlite: true });
    }
    if (op === "stop" && c?.Id === last) { setState("exited"); return out(last); }
    if (op === "rm" && c?.Id === last && !c.State.Running) { f.current = null; return out(last); }
    if (op === "start" && c?.Id === last) { setState("running"); return out(last); }
    if (op === "compose") {
      if (a.includes("config")) return out(last === "json" ? { services: { n8n: { environment: { N8N_ENCRYPTION_KEY: key } } } } : "");
      if (a.includes("up")) {
        if (c || !["--no-start", "--no-deps", "--no-build", "--no-recreate", "never"].every(flag => a.includes(flag)) || last !== "n8n") f.violations.push("unsafe create");
        const image = input.match(/image: (\S+)/u)[1];
        const data = input.match(/n8n-data:\n    external: true\n    name: (\S+)/u)[1];
        if ((image === target) !== (data === f.working)) f.violations.push("wrong volume");
        f.current = make(image, data, image === target ? "b" : "c", "created");
        return out("");
      }
      if (a.includes("down")) {
        if (a.includes("--volumes")) f.violations.push("deleted backup");
        f.current = null; f.removed = true; return out("");
      }
      if (a.includes("start")) {
        f.startedInOrder = c.State.Running;
        setState("running"); f.companionStopped = false; return out("");
      }
      if (a.includes("--services")) return out(f.companionStopped ? "n8n" : "n8n\nngrok");
      const n8n = last === "n8n";
      return out({ Service: last, State: c.State.Status, Health: !n8n && version === "0.10.0" ? "" : "healthy",
        Image: n8n ? c.Config.Image : LOCAL_N8N_STACK_IMAGES.ngrok,
        Publishers: !n8n && marker.schemaVersion === 3 ? [] : [{ URL: "127.0.0.1", Protocol: "tcp", PublishedPort: n8n ? 5679 : f.inspector ?? 4041, TargetPort: n8n ? 5678 : 4040 }] });
    }
    throw new Error("Unexpected Docker command");
  }
  async function effect(label, action) {
    if (f.offline) throw new Error(key);
    f.effects.push(label);
    if (f.fault === f.effects.length && !f.after) { f.offline = true; throw new Error(key); }
    const value = await action();
    if (f.fault === f.effects.length && f.after) { f.offline = true; throw new Error(key); }
    return value;
  }
  const fileSystem = { ...fs, rename: (a, b) => b.includes(".lock") ? fs.rename(a, b) : effect("publish", () => fs.rename(a, b)) };
  const runProcess = spec => {
    const [op, sub] = spec.args;
    const mutation = ["pull", "run", "stop", "start", "rm"].includes(op) || (op === "volume" && sub === "create") || spec.args.includes("up");
    if (f.offline) throw new Error(key);
    return mutation ? effect(op, () => docker(spec)) : docker(spec);
  };
  f.deps = withTestLocalSecurity({ homeDirectory, fileSystem, runProcess, env: {}, now: () => 1_800_000_000_000 });
  f.apply = async options => upgrade({ ...f.deps, review: await review(f.deps), confirmed: true, ...options });
  return f;
}

for (const version of Object.keys(releases)) test(`upgrade exact ${version} on a shared network`, async t => {
  const f = await fixture(t, version);
  assert.equal((await getLocalN8nStackStatus(f.deps)).state, "healthy");
  const phases = [];
  const result = await f.apply({ onProgress: event => phases.push(event.phase) });
  assert.equal(result.outcome, "updated");
  assert.deepEqual(phases, ["checking", "downloading", "stopping", "backing-up", "verifying", "updating", "starting"]);
  assert.equal(f.current.Config.Image, target);
  assert.equal(f.current.Mounts[0].Name, f.working);
  assert.ok(f.volumes.has(original));
  assert.equal((await getLocalN8nStackStatus(f.deps)).state, "healthy");
  assert.equal((await status(f.deps)).backups[0].operationId, result.operationId);
  assert.equal(JSON.parse(await fs.readFile(join(f.root, markerFile))).schemaVersion, 4);
  assert.equal((await fs.readFile(join(f.root, "docker-compose.yml"), "utf8")).split("  ngrok:")[1].split("\nvolumes:")[0], f.compose.split("  ngrok:")[1].split("\nvolumes:")[0]);
  assert.deepEqual(f.violations, []);
  assert.doesNotMatch(JSON.stringify([result, f.calls]), /0{64}|legacy-fixture/u);
});

test("confirmation, original identity, stored key, free space and exclusive volume precede downtime", async t => {
  const f = await fixture(t);
  await assert.rejects(() => upgrade(f.deps), { code: "CONFIRMATION_REQUIRED" });
  await assert.rejects(() => review({ ...f.deps, target: "vps" }));
  for (const edit of [() => { f.current.Image = "foreign"; }, () => { f.otherMount = original; },
    () => { f.current.Config.Env = []; }, () => { f.current.Config.Env.push("DB_TYPE=postgresdb"); },
    () => { f.current.Config.Entrypoint = ["custom"]; }, () => { f.freeBytes = 2; }, () => { f.current.Mounts[0].Name = "foreign"; }]) {
    const old = structuredClone(f.current);
    edit();
    await assert.rejects(() => review(f.deps));
    f.current = old; f.otherMount = null; f.freeBytes = 4_000_000_000;
  }
  const plan = await review(f.deps);
  f.volumes.get(original).CreatedAt = "2026-02-01T00:00:00Z";
  await assert.rejects(() => upgrade({ ...f.deps, review: plan, confirmed: true }));
  await fs.appendFile(join(f.root, "docker-compose.yml"), "# changed");
  await assert.rejects(() => review(f.deps));
  assert.ok(!f.effects.includes("stop"));
});

test("legacy inspector and review cannot drift between inspection and confirmation", async t => {
  const f = await fixture(t);
  f.inspector = 4042;
  await assert.rejects(() => review(f.deps));
  f.inspector = 4041;
  f.wallClock = 1_800_000_000_000;
  const deps = { ...f.deps, now: () => f.wallClock };
  const plan = await review(deps);
  await assert.rejects(() => upgrade({ ...deps, review: plan, confirmed: true }), { code: "REVIEW_REQUIRED" });
  await assert.rejects(() => upgrade({ ...f.deps, review: plan, confirmed: true }), { code: "REVIEW_REQUIRED" });
  assert.ok(!f.effects.includes("stop"));
});

test("Windows checks directory and effective file ACLs using the appropriate modes", async t => {
  const f = await fixture(t);
  const checks = [];
  const result = await status({ ...f.deps, platform: "win32", lockDownPath: async (path, options) => {
    assert.equal(options.verifyOnly, true);
    assert.equal(Boolean(options.verifyEffectiveOwnerOnly), options.kind === "file");
    checks.push(path);
  } });
  assert.equal(result.pending, false);
  assert.ok(checks.includes(f.local));
});

test("unverified files or a foreign source abort before stopping", async t => {
  const f = await fixture(t);
  const deps = { ...f.deps, platform: "win32", lockDownPath: async (path, options) => {
    if (path.endsWith(markerFile) && options.verifyOnly) throw new Error(key);
  } };
  await assert.rejects(() => review(deps), { code: "ATTESTATION_FAILED" });
  f.current.Config.Labels["io.relmio.install"] = "f".repeat(32);
  await assert.rejects(() => review(f.deps), { code: "ATTESTATION_FAILED" });
  assert.deepEqual(f.effects, []);
});

test("failed verification restores original without replacing it, failed migration preserves both volumes", async t => {
  for (const failure of ["corrupt", "migrationFails"]) {
    const f = await fixture(t);
    f[failure] = true;
    const result = await f.apply();
    assert.equal(result.outcome, "restored");
    assert.equal(f.current.Mounts[0].Name, original);
    assert.equal(f.current.Config.Image, f.source);
    assert.equal(f.current.State.Running, true);
    assert.equal(f.volumes.size, 2);
    assert.equal(f.effects.includes("rm"), failure === "migrationFails");
    assert.deepEqual(f.violations, []);
    assert.ok(!JSON.stringify(result).includes(key));
  }
});

test("schema 4 resumes, removal retains backup and only a separate confirmed, unmounted operation deletes it", async t => {
  const f = await fixture(t);
  const { operationId } = await f.apply();
  f.setState("exited");
  assert.equal((await resumeLocalN8nStack({ ...f.deps, confirmed: true })).resumed, true);
  f.network.Containers = {};
  const removed = await removeLocalN8nStack({ ...f.deps, confirmation: LOCAL_N8N_STACK_REMOVE_CONFIRMATION });
  assert.equal(removed.backups[0].operationId, operationId);
  assert.deepEqual([...f.volumes.keys()], [original]);
  await assert.rejects(() => retire({ ...f.deps, operationId }));
  await assert.rejects(() => retire({ ...f.deps, operationId: "../", confirmed: true }));
  f.otherMount = original;
  await assert.rejects(() => retire({ ...f.deps, operationId, confirmed: true }));
  f.otherMount = null;
  assert.equal((await retire({ ...f.deps, operationId, confirmed: true })).deleted, true);
  assert.equal(f.volumes.size, 0);
  assert.deepEqual((await status(f.deps)).backups, []);
  assert.deepEqual(f.violations, []);
});

test("a later pin upgrades schema 4 and independently retains both prior volumes", async t => {
  const f = await fixture(t);
  const first = await f.apply();
  const firstWorking = f.working;
  const path = join(f.root, markerFile);
  const marker = JSON.parse(await fs.readFile(path));
  marker.upgrade.version = "2.42.5";
  await fs.writeFile(path, JSON.stringify(marker) + "\n");
  const file = join(f.root, "docker-compose.yml");
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace(target, f.source));
  f.current.Config.Image = f.source;
  f.current.Image = `sha256:${hash(f.source)}`;
  const second = await f.apply();
  assert.equal(second.outcome, "updated");
  assert.equal(second.backups.length, 2);
  assert.notEqual(f.working, firstWorking);
  await retire({ ...f.deps, operationId: first.operationId, confirmed: true });
  assert.ok(f.volumes.has(firstWorking));
  assert.equal((await getLocalN8nStackStatus(f.deps)).state, "healthy");
  assert.deepEqual(f.violations, []);
});

test("companion and stack operations exclude each other even after interruption", async t => {
  const f = await fixture(t);
  const lock = { ...f.deps, lockPath: join(f.homeDirectory, ".relmio-local-n8n-model.lock"),
    getPidNamespaceIdentity: async () => "synthetic:fixture" };
  const unlock = await acquireLocalIntegrationLifecycleLock(lock);
  await assert.rejects(() => review(f.deps), { code: "BUSY" });
  await unlock();
  await fs.writeFile(join(f.local, "n8n-stack-upgrade.json"), "{", { mode: 0o600 });
  await assert.rejects(() => acquireLocalIntegrationLifecycleLock(lock));
  await assert.rejects(() => resumeLocalN8nStack({ ...f.deps, confirmed: true }), { code: "UPGRADE_PENDING" });
  await assert.rejects(() => removeLocalN8nStack({ ...f.deps, confirmation: LOCAL_N8N_STACK_REMOVE_CONFIRMATION }), { code: "UPGRADE_PENDING" });
  assert.equal((await recover({ ...f.deps, confirmed: true })).outcome, "recovery-required");
  assert.deepEqual(f.calls, []);
});

test("a changed private backup, before stopping, leaves the original writer alone", async t => {
  const f = await fixture(t);
  const read = f.deps.fileSystem.readFile;
  f.deps.fileSystem.readFile = async (file, ...args) => file.endsWith("previous.json") ? "{}" : read(file, ...args);
  const result = await f.apply();
  assert.notEqual(result.outcome, "updated");
  assert.ok(!f.effects.includes("stop"));
  assert.equal(f.current.State.Running, true);
});

test("a swapped active volume blocks resume and removal", async t => {
  const f = await fixture(t);
  await f.apply();
  f.volumes.get(f.working).CreatedAt = "2026-11-30T00:00:00Z";
  f.setState("exited");
  await assert.rejects(() => resumeLocalN8nStack({ ...f.deps, confirmed: true }));
  await assert.rejects(() => removeLocalN8nStack({ ...f.deps, confirmation: LOCAL_N8N_STACK_REMOVE_CONFIRMATION }));
  assert.equal(f.current.State.Running, false);
  assert.equal(f.volumes.size, 2);
});

test("live progress stays distinct from an interrupted journal", async t => {
  const f = await fixture(t);
  const run = f.deps.runProcess;
  let during;
  f.deps.runProcess = async spec => {
    if (spec.args[0] === "stop") during = await status(f.deps);
    return run(spec);
  };
  const result = await f.apply();
  assert.equal(during.pending, true);
  assert.equal(during.phase, "stopping");
  assert.equal(during.outcome, undefined);
  assert.equal(during.operationId, result.operationId);
  assert.equal((await status(f.deps)).outcome, "updated");
});

test("an interrupted rollback preserves the working copy and can be recovered twice", async t => {
  const f = await fixture(t);
  const run = f.deps.runProcess;
  f.migrationFails = true;
  f.deps.runProcess = async spec => {
    if (spec.args[0] === "stop" && f.current.Config.Image === target) {
      f.offline = true;
      throw new Error(key);
    }
    return run(spec);
  };
  const result = await f.apply();
  assert.equal(result.outcome, "recovery-required");
  f.offline = false;
  f.deps.runProcess = run;
  await assert.rejects(() => retire({ ...f.deps, operationId: result.operationId, confirmed: true }), { code: "UPGRADE_PENDING" });
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await recover({ ...f.deps, confirmed: true })).outcome, "restored");
    assert.equal(f.current.Mounts[0].Name, original);
    assert.equal(f.volumes.size, 2);
  }
  assert.deepEqual(f.violations, []);
});

test("a modified schema 4 Compose file cannot direct a resume or removal", async t => {
  const f = await fixture(t);
  await f.apply();
  f.setState("exited");
  await fs.appendFile(join(f.root, "docker-compose.yml"), "# custom change");
  await assert.rejects(() => resumeLocalN8nStack({ ...f.deps, confirmed: true }));
  await assert.rejects(() => removeLocalN8nStack({ ...f.deps, confirmation: LOCAL_N8N_STACK_REMOVE_CONFIRMATION }));
  assert.equal(f.current.State.Running, false);
  assert.equal(f.volumes.size, 2);
});

test("restoring old managed files cannot turn a retained volume into a removal target", async t => {
  const f = await fixture(t);
  const path = join(f.root, markerFile);
  const raw = await fs.readFile(path);
  await f.apply();
  f.network.Containers = {};
  await fs.writeFile(path, raw);
  await fs.writeFile(join(f.root, "docker-compose.yml"), f.compose);
  await assert.rejects(() => removeLocalN8nStack({ ...f.deps, confirmation: LOCAL_N8N_STACK_REMOVE_CONFIRMATION }));
  assert.equal(f.calls.some(args => args.includes("down")), false);
  assert.ok(f.volumes.has(original));
});

test("resume rechecks the upgraded pin, runtime and volume root before starting anything", async t => {
  const f = await fixture(t);
  await f.apply();
  f.setState("exited");
  const expected = structuredClone(f.current);
  for (const drift of [
    () => { f.current.Image = `sha256:${hash(f.source)}`; },
    () => { f.current.Config.Env.push("DB_TYPE=postgresdb"); },
    () => { f.current.Mounts[0].Source += "/different"; },
  ]) {
    f.current = structuredClone(expected);
    drift();
    await assert.rejects(() => resumeLocalN8nStack({ ...f.deps, confirmed: true }));
    assert.equal(f.current.State.Running, false);
  }
});

test("a volume subpath or a mount outside the inspected volume root blocks review", async t => {
  const f = await fixture(t);
  f.current.HostConfig.Mounts = [{ Type: "volume", VolumeOptions: { Subpath: "other" } }];
  await assert.rejects(() => review(f.deps));
  delete f.current.HostConfig.Mounts;
  f.current.Mounts[0].Source += "/other";
  await assert.rejects(() => review(f.deps));
  assert.deepEqual(f.effects, []);
});

test("the check for an unfinished update names an interrupted one and runs nothing in a container", async t => {
  const f = await fixture(t);
  const run = f.deps.runProcess;
  const ask = async () => {
    f.calls.length = 0;
    const answer = await unfinished(f.deps);
    assert.equal(f.calls.some(args => args.includes("exec") || args.includes("run")), false);
    return answer;
  };
  assert.deepEqual(await ask(), { pending: false });
  f.deps.runProcess = async spec => {
    if (spec.args[0] === "stop") { f.offline = true; throw new Error("lost response"); }
    return run(spec);
  };
  assert.equal((await f.apply()).outcome, "recovery-required");
  f.offline = false;
  f.deps.runProcess = run;
  assert.equal((await ask()).outcome, "recovery-required");
  // The doctor finds it with this computer's real files and permission checks, without the test replacements.
  const journal = join(f.local, "n8n-stack-upgrade.json");
  const relmioRoot = join(f.homeDirectory, ".relmio");
  for (const path of [relmioRoot, f.local]) await lockDownLocalPath(path);
  for (const path of [join(relmioRoot, ".managed-by-relmio-root.json"), journal]) await lockDownLocalPath(path, { kind: "file" });
  const { findings } = await runDoctor({
    relmioVersion: "0.26.0", nodeVersion: "24.24.0", nodePatched: true, env: {}, homeDirectory: f.homeDirectory,
    getDockerStatus: async () => ({ dockerAvailable: false }),
  });
  assert.ok(findings.some(({ code }) => code === "n8n_update_interrupted"));
  // A record that cannot be read proves nothing, so the caller falls back to checking the stack itself.
  const record = await fs.readFile(journal, "utf8");
  await fs.writeFile(journal, "{");
  await assert.rejects(ask, { code: "ATTESTATION_FAILED" });
  await fs.writeFile(journal, record);
  assert.equal((await recover({ ...f.deps, confirmed: true })).outcome, "restored");
  assert.deepEqual(await ask(), { pending: false });
});

test("recovery settles an accepted stop even when Docker still reports healthy", async t => {
  const f = await fixture(t);
  const run = f.deps.runProcess;
  f.deps.runProcess = async spec => {
    if (spec.args[0] === "stop") { f.offline = true; throw new Error("lost response"); }
    return run(spec);
  };
  assert.equal((await f.apply()).outcome, "recovery-required");
  f.offline = false;
  f.deps.runProcess = run;
  assert.equal((await recover({ ...f.deps, confirmed: true })).outcome, "restored");
  assert.ok(f.effects.includes("stop") && f.effects.includes("start"));
  assert.equal(f.current.State.Running, true);
});

test("a restarted and stopped source invalidates a copy before switch", async t => {
  const f = await fixture(t);
  const result = await f.apply({ onProgress({ phase }) {
    if (phase === "updating") Object.assign(f.current.State, {
      StartedAt: "2026-04-01T00:00:00Z", FinishedAt: "2026-04-02T00:00:00Z",
    });
  } });
  assert.equal(result.outcome, "restored");
  assert.equal(f.current.Mounts[0].Name, original);
  assert.ok(!f.effects.includes("rm"));
});

test("only environment used by n8n binds an update review", async t => {
  const f = await fixture(t);
  const path = join(f.root, ".env");
  const plan = await review(f.deps);
  await fs.writeFile(path, legacy.LEGACY_STACK_ENV.replace("legacy-fixture-authtoken", "another-valid-token"));
  assert.equal((await upgrade({ ...f.deps, review: plan, confirmed: true })).outcome, "updated");
  const g = await fixture(t);
  const changed = await review(g.deps);
  await fs.writeFile(join(g.root, ".env"), legacy.LEGACY_STACK_ENV.replace(key, "1".repeat(64)));
  const run = g.deps.runProcess;
  g.deps.runProcess = spec => spec.args.includes("config") ? { code: 0, stdout: JSON.stringify({
    services: { n8n: { environment: { N8N_ENCRYPTION_KEY: "1".repeat(64) } } },
  }) } : run(spec);
  await assert.rejects(() => upgrade({ ...g.deps, review: changed, confirmed: true }));
  assert.ok(!g.effects.includes("stop"));
});

test("an image that is already here needs no registry", async t => {
  const f = await fixture(t);
  const run = f.deps.runProcess;
  f.deps.runProcess = spec => spec.args[0] === "pull" ? { code: 1 } : run(spec);
  assert.equal((await f.apply()).outcome, "updated");
});

test("a failed pull leaves no extra encryption key, failed migration copies can be retired", async t => {
  const f = await fixture(t);
  const run = f.deps.runProcess;
  f.deps.runProcess = spec => spec.args[0] === "pull" || (spec.args[0] === "image" && spec.args.at(-1) === target)
    ? { code: 1 } : run(spec);
  const stopped = await f.apply();
  assert.equal(stopped.outcome, "restored");
  assert.equal(stopped.phase, "downloading");
  assert.ok(!f.effects.includes("stop"));
  assert.deepEqual(await fs.readdir(join(f.local, "n8n-backups")), []);
  f.deps.runProcess = run;
  f.migrationFails = true;
  const failed = await f.apply();
  const item = (await status(f.deps)).backups[0];
  assert.equal(item.failed, true);
  assert.equal(item.volume, f.working);
  await retire({ ...f.deps, confirmed: true, operationId: failed.operationId });
  assert.deepEqual([...f.volumes.keys()], [original]);
});

test("a lock release failure does not erase a verified outcome", async t => {
  for (const outcome of ["updated", "restored"]) {
    const f = await fixture(t);
    f.migrationFails = outcome === "restored";
    f.deps.fileSystem.rmdir = async path => {
      if (path.includes("n8n-stack.lock.quarantine-")) throw new Error("lock release");
      await fs.rmdir(path);
    };
    const result = await f.apply();
    assert.equal(result.outcome, outcome);
    assert.equal(result.code, "LOCAL_N8N_LIFECYCLE_LOCK_RELEASE");
  }
});

test("restoring the entire pre-upgrade local folder never makes Docker backups removable", async t => {
  const f = await fixture(t);
  const path = join(f.root, markerFile);
  const raw = await fs.readFile(path);
  await f.apply();
  await fs.rename(join(f.local, "n8n-backups"), join(f.homeDirectory, "post-update-backups"));
  await fs.rename(join(f.local, "n8n-stack-upgrade-result.json"), join(f.homeDirectory, "post-update-result"));
  f.network.Containers = {};
  await fs.writeFile(path, raw);
  await fs.writeFile(join(f.root, "docker-compose.yml"), f.compose);
  f.setState("exited");
  const remove = () => removeLocalN8nStack({ ...f.deps, confirmation: LOCAL_N8N_STACK_REMOVE_CONFIRMATION });
  await assert.rejects(remove, /restore|files/iu);
  await assert.rejects(() => resumeLocalN8nStack({ ...f.deps, confirmed: true }));
  f.current = null;
  await assert.rejects(remove);
  assert.equal(f.calls.some(args => args.includes("down")), false);
  assert.deepEqual([...f.volumes.keys()], [original, f.working]);
  f.volumes.delete(f.working);
  await assert.rejects(remove);
  assert.equal(f.calls.some(args => args.includes("down")), false);
});

test("legacy resume and removal require the original image, mount and container labels", async t => {
  const f = await fixture(t);
  f.network.Containers = {};
  f.setState("exited");
  const expected = structuredClone(f.current);
  for (const edit of [() => { f.current.Image = `sha256:${hash(target)}`; },
    () => { f.current.Mounts[0].Name = "different"; },
    () => { f.current.Config.Labels["io.relmio.install"] = "3".repeat(32); }]) {
    f.current = structuredClone(expected);
    edit();
    await assert.rejects(() => resumeLocalN8nStack({ ...f.deps, confirmed: true }));
    await assert.rejects(() => removeLocalN8nStack({ ...f.deps, confirmation: LOCAL_N8N_STACK_REMOVE_CONFIRMATION }));
  }
  assert.equal(f.calls.some(args => args.includes("down") || args.includes("start")), false);
});

test("confirmed deletion resumes safely after Docker removed the backup but the key is still present", async t => {
  const f = await fixture(t);
  const { operationId } = await f.apply();
  const run = f.deps.runProcess;
  f.deps.runProcess = async spec => {
    const result = await run(spec);
    if (spec.args[0] === "volume" && spec.args[1] === "rm") throw new Error("lost reply");
    return result;
  };
  const remove = () => retire({ ...f.deps, operationId, confirmed: true });
  await assert.rejects(remove);
  assert.ok(!f.volumes.has(original));
  const dir = join(f.local, "n8n-backups", operationId);
  await fs.stat(join(dir, "previous.json"));
  assert.equal((await remove()).deleted, true);
  await assert.rejects(() => fs.stat(dir), { code: "ENOENT" });
  assert.equal(f.calls.filter(args => args[0] === "volume" && args[1] === "rm").length, 1);
});

test("a short-lived writer after the copy forces restoration before the candidate starts", async t => {
  const f = await fixture(t);
  const result = await f.apply({ onProgress({ phase }) { if (phase === "starting") f.extraWrite = true; } });
  assert.equal(result.outcome, "restored");
  assert.equal(f.current.Mounts[0].Name, original);
  assert.equal(f.calls.some(args => args[0] === "start" && args[1] === "b".repeat(64)), false);
  assert.deepEqual(f.violations, []);
});

test("recovery adopts its created source after losing the Docker reply", async t => {
  const f = await fixture(t);
  f.migrationFails = true;
  const run = f.deps.runProcess;
  let createCount = 0;
  f.deps.runProcess = async spec => {
    const result = await run(spec);
    if (spec.args.includes("up") && ++createCount === 2) {
      f.offline = true;
      throw new Error("Docker reply lost after creating the original service");
    }
    return result;
  };
  assert.equal((await f.apply()).outcome, "recovery-required");
  assert.equal(f.current.State.Status, "created");
  const restoredId = f.current.Id;
  f.offline = false;
  assert.equal((await recover({ ...f.deps, confirmed: true })).outcome, "restored");
  assert.equal(f.current.Id, restoredId);
  assert.equal(f.current.State.Running, true);
  assert.deepEqual(f.violations, []);
});

test("recovery starts stopped legacy services before and after the commit point", async t => {
  const baseline = await fixture(t, "0.10.0");
  await baseline.apply();
  for (const [fault, after, outcome] of [[3, false, "restored"], [baseline.effects.length - 1, false, "updated"]]) {
    const f = await fixture(t, "0.10.0");
    Object.assign(f, { fault, after });
    await f.apply();
    f.offline = false;
    f.setState("exited");
    f.companionStopped = true;
    const result = await recover({ ...f.deps, confirmed: true });
    assert.equal(result.outcome, outcome);
    assert.equal(f.current.State.Running, true);
    assert.equal(f.companionStopped, false);
    assert.equal(f.startedInOrder, true, "Compose starts the companions after the attested n8n runs");
  }
});

test("recovery removes a new container that Docker finished creating after the rollback began", async t => {
  const f = await fixture(t);
  const run = f.deps.runProcess;
  let late;
  let creates = 0;
  f.deps.runProcess = async spec => {
    if (spec.args.includes("up") && ++creates === 1) {
      // The create times out here. Docker finishes it during the next one.
      await run(spec);
      late = f.current;
      f.current = null;
      throw new Error("timed out");
    }
    if (spec.args.includes("up") && late) {
      f.current = late;
      late = null;
      throw new Error("name in use");
    }
    return run(spec);
  };
  assert.equal((await f.apply()).outcome, "recovery-required");
  assert.equal(f.current.Config.Image, target);
  const result = await recover({ ...f.deps, confirmed: true });
  assert.equal(result.outcome, "restored");
  assert.equal(f.current.Config.Image, f.source);
  assert.equal(f.current.Mounts[0].Name, original);
  assert.equal(f.current.State.Running, true);
  assert.deepEqual(f.violations, []);
});

test("doctor expects an ngrok inspector port only on upgraded stacks that were created with one", async t => {
  for (const [version, legacyInspector] of [["0.22.0", true], ["0.25.1", false]]) {
    const f = await fixture(t, version);
    assert.equal((await f.apply()).outcome, "updated");
    const plans = [];
    await getLocalN8nStackStatus({ ...f.deps, onPublicationPlan: (target, plan) => plans.push(plan) });
    assert.equal(plans.length, 1);
    assert.equal(plans[0].legacyInspector, legacyInspector, version);
  }
});

test("saved results do not report n8n ready after it stops or is removed", async t => {
  const f = await fixture(t);
  await f.apply();
  f.setState("exited");
  let result = await status(f.deps);
  assert.equal(result.outcome, undefined);
  assert.equal(result.stackState, "stopped");
  assert.equal(result.backups.length, 1);
  f.network.Containers = {};
  await removeLocalN8nStack({ ...f.deps, confirmation: LOCAL_N8N_STACK_REMOVE_CONFIRMATION });
  result = await status(f.deps);
  assert.equal(result.outcome, undefined);
  assert.equal(result.stackState, "removed");
  assert.equal(result.backups.length, 1);
});

test("a prior pinned upgrade can be recovered, and an unreadable finished result is not pending", async t => {
  const f = await fixture(t, "0.10.0");
  Object.assign(f, { fault: 3, after: false });
  assert.equal((await f.apply()).outcome, "recovery-required");
  f.offline = false;
  const journal = join(f.local, "n8n-stack-upgrade.json");
  const record = JSON.parse(await fs.readFile(journal, "utf8"));
  await fs.writeFile(journal, JSON.stringify({ ...record, toVersion: "2.42.5" }));
  assert.equal((await recover({ ...f.deps, confirmed: true })).outcome, "restored");
  assert.equal((await status(f.deps)).toVersion, "2.42.5");
  assert.equal((await status(f.deps)).outcome, "restored");
  await fs.writeFile(join(f.local, "n8n-stack-upgrade-result.json"), "unreadable");
  assert.equal((await status(f.deps)).pending, false);
});

test("power loss around every publication and Docker effect never starts the wrong writer", async t => {
  const baseline = await fixture(t);
  assert.equal((await baseline.apply()).outcome, "updated");
  for (const after of [false, true]) for (let fault = 1; fault <= baseline.effects.length; fault++) {
    const f = await fixture(t);
    Object.assign(f, { fault, after });
    const first = await f.apply().catch(error => ({ code: error.code, message: error.message }));
    assert.notEqual(first.outcome, "updated");
    assert.ok(!JSON.stringify(first).includes(key));
    f.offline = false;
    const state = await status(f.deps);
    const result = state.pending ? await recover({ ...f.deps, confirmed: true }) : state;
    assert.deepEqual(f.violations, []);
    assert.ok(f.volumes.has(original));
    assert.equal(result.pending, false, `fault ${fault}, after=${after}`);
    assert.equal(f.current.State.Running, true);
    assert.equal(f.current.Mounts[0].Name, result.outcome === "updated" ? f.working : original);
    assert.equal(f.current.Config.Image, result.outcome === "updated" ? target : f.source);
  }
});
