import assert from "node:assert/strict";
import test from "node:test";

import {
  INSTANCE_ENV_KEYS, classifyContainers, describeDiscovery, imageLookupIds, n8nRelease, parseContainerFacts,
  parseHints, parseImageVersions, parseInstanceProbe, summarizeInstance,
} from "../src/domain/n8n-probe.js";

const row = (id, name, image, { state = "running", project = "", service = "", workingDir = "", swarm = "", coolify = "" } = {}) =>
  JSON.stringify([id, state, image, name, project, service, workingDir, swarm, coolify]);
const discover = (lines, { images = new Map(), hints = [] } = {}) => {
  const { rows, readable } = parseContainerFacts(lines.join("\n"));
  assert.equal(readable, true);
  const classified = classifyContainers(rows, images);
  return { ...classified, ...describeDiscovery({ ...classified, hints }) };
};
const SECRETS = ["N8N_ENCRYPTION_KEY=private-encryption-key", "DB_POSTGRESDB_PASSWORD=private-db-password",
  "N8N_API_KEY=private-api-key", "N8N_RUNNERS_AUTH_TOKEN=private-runner-token"];
// One record the way the instance probe template prints it, for a container
// whose environment holds `env`. Keys outside the allowlist print nothing.
function probeRecord({ id = "a".repeat(64), name = "n8n", image = `sha256:${"b".repeat(64)}`, running = true, networks = ["n8n_default"], cmd = [], env = [] } = {}) {
  const lines = [`c ${id}`, `name ${JSON.stringify(`/${name}`)}`, `image ${JSON.stringify(image)}`, `status ${running ? "running" : "exited"}`,
    ...networks.map((network) => `net ${JSON.stringify(network)}`), ...cmd.map((token) => `cmd ${token}`)];
  for (const entry of env) {
    const [key, ...rest] = entry.split("=");
    if (INSTANCE_ENV_KEYS.values.includes(key)) lines.push(`env ${key} ${JSON.stringify(rest.join("="))}`);
    else if (INSTANCE_ENV_KEYS.files.includes(key)) lines.push(`file ${key}`);
    else if (INSTANCE_ENV_KEYS.presence.includes(key)) lines.push(`set ${key}`);
  }
  return [...lines, "end"].join("\n");
}
const record = (fields) => parseInstanceProbe(probeRecord(fields))[0];
const supported = (names) => Object.fromEntries(names.map((name) => [name, { supported: true, reason: null, message: null }]));

test("version lines and capabilities follow n8n's release boundaries", () => {
  for (const [version, line] of [
    ["1.120.4", "1"], ["2.0.0", "2-legacy"], ["2.49.9", "2-legacy"], ["2.50.0-rc.1", "2-legacy"], ["2.50.0", "2.50"],
    ["2.50.9", "2.50"], ["3.0.0", "3-early"], ["3.3.9", "3-early"], ["3.4.0", "3"], ["3.5.6", "3"],
    ["4.0.0", "unknown"], ["0.9.0", "unknown"], ["latest", "unknown"], [null, "unknown"],
  ]) assert.equal(n8nRelease(version).line, line, String(version));
  const capability = (version, name) => n8nRelease(version).capabilities[name];
  for (const [version, expected] of [["2.46.9", false], ["2.47.0", true], ["3.0.9", false], ["3.1.0", true], ["1.120.4", false]]) {
    assert.equal(capability(version, "customEndpointCredential"), expected, version);
  }
  for (const [version, expected] of [["2.49.9", false], ["2.50.0", true], ["3.3.9", false], ["3.4.0", true]]) {
    assert.equal(capability(version, "customEndpointChatModel"), expected, version);
  }
  for (const [version, expected] of [["2.42.9", "no"], ["2.43.0", "possible"], ["2.49.9", "possible"], ["2.50.0", "yes"], ["3.0.0", "yes"]]) {
    assert.equal(capability(version, "agentReroute"), expected, version);
  }
  assert.equal(capability("2.11.9", "ssrfSetting"), false);
  assert.equal(capability("2.12.0", "ssrfSetting"), true);
  assert.deepEqual(n8nRelease("nope"), { version: null, line: "unknown", source: "image-label", prerelease: null, capabilities: {
    customEndpointCredential: "unknown", customEndpointChatModel: "unknown", agentReroute: "unknown", ssrfSetting: "unknown",
  } });
  const id = `sha256:${"c".repeat(64)}`;
  const long = `2.50.9-${"a".repeat(300)}`;
  assert.deepEqual([...parseImageVersions(`${JSON.stringify(id)}|"2.50.9"\n${JSON.stringify(id.replace("c", "d"))}|"not-a-version"\n"x"|"2.1.0"\n${JSON.stringify(id.replace("c", "e"))}|${JSON.stringify(long)}\n`)],
    [[id, "2.50.9"]]);
});

test("container facts keep validated names and enums, and never a path or label text", () => {
  const facts = parseContainerFacts([
    row("a1b2c3d4e5f6", "n8n", "n8nio/n8n", { project: "n8n", workingDir: "/docker/n8n/", service: "n8n" }),
    "{broken", JSON.stringify(["x", "running", "n8nio/n8n", "n8n", "", "", "", "", ""]),
    JSON.stringify(["b2c3d4e5f6a7", "sleeping", "n8nio/n8n", "n8n-2", "", "", "", "", ""]),
    JSON.stringify(["c3d4e5f6a7b8", "running", "n8nio/n8n", "n8n-3", "", "", "", ""]),
    row("d4e5f6a7b8c9", "n8n-4", "n8nio/n8n", { workingDir: "/var/lib/../../etc", project: "Bad Project" }),
  ].join("\n"));
  assert.deepEqual(facts.rows.map(({ name, project, directory }) => ({ name, project, directory })), [
    { name: "n8n", project: "n8n", directory: "hostinger" },
    { name: "n8n-4", project: null, directory: null },
  ]);
  assert.equal(JSON.stringify(facts).includes("/docker/n8n"), false);
  assert.equal(facts.readable, false, "valid rows survive but malformed neighbors prevent a complete read");
  assert.equal(parseContainerFacts("{only-broken}\n").readable, false);
  assert.deepEqual(parseContainerFacts(""), { rows: [], readable: true });
  // Running rows listed by image ID all resolve; stopped ones are capped.
  const rows = parseContainerFacts([
    row("000000000001", "a", "f".repeat(12)), row("000000000002", "b", "f".repeat(12), { state: "exited" }),
    row("000000000003", "c", "n8nio/n8n"),
  ].join("\n")).rows;
  assert.deepEqual(imageLookupIds(rows), ["000000000001", "000000000002"]);
});

test("the container inventory budget counts UTF-8 bytes before trimming", () => {
  const json = row("a1b2c3d4e5f6", "db", "postgres:17", { workingDir: "é".repeat(100000) });
  const exact = json + " ".repeat(256 * 1024 - Buffer.byteLength(json));
  assert.equal(parseContainerFacts(exact).readable, true);
  assert.deepEqual(parseContainerFacts(`${exact}\n`), { rows: [], readable: false, overflow: true });
});

test("host shapes give their candidates, platform and findings", () => {
  const stopped = discover([row("a1b2c3d4e5f6", "n8n-old", "n8nio/n8n:2.40.7", { state: "exited" })]);
  assert.deepEqual(stopped.containers, []);
  assert.deepEqual(stopped.candidates, [{ name: "n8n-old", image: "n8nio/n8n:2.40.7", state: "exited", reason: "stopped" }]);
  assert.deepEqual(stopped.findings.map(({ code, next }) => [code, next.kind, next.command]), [["n8n_stopped", "owner", "docker start n8n-old"]]);
  assert.equal(stopped.nothingRunning, true);
  for (const [state, advice] of [["paused", /resume/iu], ["restarting", /wait/iu], ["removing", /finish/iu], ["dead", /recover/iu]]) {
    const [issue] = discover([row("a1b2c3d4e5f6", "n8n", "n8nio/n8n:2.40.7", { state })]).findings;
    assert.equal(issue.code, "n8n_not_running");
    assert.match(issue.next.text, advice);
    assert.equal(issue.next.command, undefined);
  }

  const derived = discover([
    row("a1b2c3d4e5f6", "n8n-ffmpeg", "ghcr.io/acme/n8n-ffmpeg:1"),
    row("b2c3d4e5f6a7", "runner", "n8nio/runners:1.2.0"),
    row("c3d4e5f6a7b8", "n8n-openai-oauth-openai-oauth-1", "n8n-openai-oauth-openai-oauth", { project: "n8n-openai-oauth" }),
    row("d4e5f6a7b8c9", "relmio-claude", "relmio-claude:2.1.317"),
    row("e5f6a7b8c9d0", "pg", "postgres:17"),
  ]);
  assert.deepEqual(derived.candidates, [{ name: "n8n-ffmpeg", image: "ghcr.io/acme/n8n-ffmpeg:1", state: "running", reason: "derived-image" }]);
  assert.deepEqual(derived.findings.map(({ code, level }) => [code, level]), [["n8n_derived_image", "warn"]]);
  assert.equal(derived.nothingRunning, false);

  const hostinger = discover([
    row("a1b2c3d4e5f6", "n8n-n8n-1", "n8nio/n8n:2.50.9", { project: "n8n", service: "n8n", workingDir: "/docker/n8n" }),
    row("b2c3d4e5f6a7", "n8n-n8n-worker-1", "n8nio/n8n:2.50.9", { project: "n8n", service: "n8n-worker", workingDir: "/docker/n8n" }),
    row("c3d4e5f6a7b8", "n8n-traefik-1", "traefik:v3.1", { project: "n8n", service: "traefik", workingDir: "/docker/n8n" }),
  ]);
  assert.equal(hostinger.platform.id, "hostinger-n8n-template");
  assert.deepEqual(hostinger.platform.signals, ["compose-dir", "worker-service", "traefik"]);
  assert.deepEqual(hostinger.containers.map(({ name, roleHint, recommended }) => [name, roleHint, recommended]),
    [["n8n-n8n-1", "main", true], ["n8n-n8n-worker-1", "worker", false]]);
  assert.deepEqual(hostinger.findings.map(({ code, next }) => [code, next.kind]), [["n8n_main_auto_selected", "auto"]]);

  const coolify = discover([
    row("a1b2c3d4e5f6", "n8n-x1", "docker.n8n.io/n8nio/n8n", { project: "x1", coolify: "true" }),
    row("b2c3d4e5f6a7", "coolify", "ghcr.io/coollabsio/coolify:4.0.0"),
  ]);
  assert.equal(coolify.platform.id, "coolify");
  assert.deepEqual(coolify.findings.map(({ code }) => code), ["n8n_panel_managed"]);

  const casaos = discover([row("a1b2c3d4e5f6", "n8n", "n8nio/n8n:2.22.3", { project: "n8n", workingDir: "/var/lib/casaos/apps/n8n" })]);
  assert.equal(casaos.platform.id, "casaos");
  assert.equal(JSON.stringify(casaos).includes("/var/lib/casaos"), false);

  const plain = discover([row("a1b2c3d4e5f6", "n8n", "n8nio/n8n")]);
  assert.equal(plain.platform.id, "plain-docker-run");
  assert.deepEqual(plain.findings, []);

  // When Docker has nothing at all, the hint read names where n8n may run instead.
  assert.deepEqual(discover([], { hints: ["kubernetes", "n8n-process"] }).findings.map(({ code, next }) => [code, next.kind, next.href]),
    [["n8n_other_runtime", "bundle", "/hosting"]]);
  assert.equal(discover([], { hints: ["n8n-process"] }).findings[0].code, "n8n_native");
  assert.equal(discover([], { hints: ["casaos"] }).platform.id, "casaos");
  assert.equal(discover([]).findings[0].code, "n8n_not_found");
});

test("a panel on the same server is not evidence that it manages this n8n", () => {
  const panel = row("b2c3d4e5f6a7", "coolify", "ghcr.io/coollabsio/coolify:4");
  const plain = discover([row("a1b2c3d4e5f6", "n8n", "n8nio/n8n"), panel,
    row("d4e5f6a7b8c9", "n8n_server_1", "n8nio/n8n"), row("e5f6a7b8c9d0", "n8n_app_proxy_1", "proxy")]);
  assert.equal(plain.platform.id, "plain-docker-run");
  assert.ok(plain.platform.signals.includes("coolify"));
  assert.deepEqual(plain.findings, []);
  const stack = discover([row("a1b2c3d4e5f6", "n8n", "n8nio/n8n", { workingDir: "/data/compose/23" }), panel]);
  assert.equal(stack.platform.id, "portainer");
  assert.equal(stack.findings[0].code, "n8n_panel_managed");
});

test("hints are fixed words from a short allowlist", () => {
  assert.deepEqual(parseHints("hint podman\nhint podman\nhint kubernetes\nhint private-path /etc\nhint $(id)\nnoise\nhint n8n-process\n"),
    ["podman", "kubernetes", "n8n-process"]);
  assert.deepEqual(parseHints(`hint podman\n${"x".repeat(1100)}`), []);
});

test("the instance probe parser rejects any line the template never prints", () => {
  assert.equal(record({ env: ["EXECUTIONS_MODE=queue"] }).unknown, false);
  for (const line of ["env N8N_ENCRYPTION_KEY \"private-encryption-key\"", "file N8N_ENCRYPTION_KEY_FILE", "set DB_PASSWORD",
    "cmd sh -c private", "label \"x\"", "env EXECUTIONS_MODE private", "net \"bad name\""]) {
    const parsed = parseInstanceProbe(probeRecord().replace("\nend", `\n${line}\nend`))[0];
    assert.equal(parsed.unknown, true, line);
    assert.equal([...parsed.env.values()].some((value) => value.includes("private")), false, line);
  }
  assert.equal(parseInstanceProbe(probeRecord().replace("\nend", ""))[0].unknown, true, "a record needs its end line");
  // The 64 KiB record budget bounds network names too.
  const flood = Array.from({ length: 9000 }, (_, index) => `net "n${index}"`).join("\n");
  const oversized = parseInstanceProbe(`${probeRecord().replace("\nend", `\n${flood}\nend`)}\n${probeRecord({ id: "f".repeat(64), name: "late" })}`);
  assert.deepEqual(oversized.map(({ name, unknown }) => [name, unknown]), [["n8n", true]], "a record past the limit is never read");
  assert.ok(oversized[0].networks.length < 9000);
});

test("a probe cannot end with extra text or contradict its own status or image", () => {
  for (const line of ["end unexpected", "end ", `image "sha256:${"a".repeat(64)}"\nend`, "status paused\nend"]) {
    const wire = probeRecord().replace(/\nend$/u, `\n${line}`);
    assert.equal(parseInstanceProbe(wire)[0].unknown, true, line);
  }
});

test("a service name alone cannot confirm a worker or a shared network", () => {
  const main = record({ env: ["EXECUTIONS_MODE=queue"], networks: ["proxy", "app"] });
  const peer = record({ name: "worker", networks: ["app"] });
  const discovered = new Map([["worker", { id: peer.id, roleHint: "worker" }]]);
  const summary = summarizeInstance({ selected: main, peers: [peer], discovered, support: supported(main.networks) });
  assert.equal(summary.probe.topology.workers.found, 0);
  assert.deepEqual(summary.probe.topology.sharedNetworks, []);
  assert.ok(summary.findings.some(item => item.code === "n8n_queue_unverified"));
  assert.equal(summary.recommended, "proxy");
});

test("the instance probe accepts exactly 64 KiB, never a complete line past the UTF-8 boundary", () => {
  const multibyte = probeRecord({ env: INSTANCE_ENV_KEYS.values.map(key => `${key}=${"界".repeat(3500)}`) });
  const prefix = multibyte.replace("\nend", "\n");
  const exact = prefix + "\n".repeat(64 * 1024 - Buffer.byteLength(prefix) - 3) + "end";
  assert.equal(parseInstanceProbe(exact)[0].unknown, false);
  assert.equal(parseInstanceProbe(`\n${exact}`)[0].unknown, true);
});

test("secret-looking environment values never leave the probe", () => {
  const selected = record({ name: "n8n-main", env: [...SECRETS, "EXECUTIONS_MODE=queue", "N8N_SSRF_PROTECTION_ENABLED=true",
    "N8N_SSRF_ALLOWED_HOSTNAMES=private-host.example,n8n-openai-oauth", "N8N_SSRF_ALLOWED_IP_RANGES=10.0.0.0/8"] });
  const worker = record({ id: "f".repeat(64), name: "n8n-worker", cmd: ["worker"], env: [...SECRETS, "EXECUTIONS_MODE=queue",
    "N8N_SSRF_PROTECTION_ENABLED=true", "N8N_SSRF_ALLOWED_HOSTNAMES=private-host.example,n8n-openai-oauth"] });
  assert.equal([...selected.env.keys()].some((key) => !INSTANCE_ENV_KEYS.values.includes(key)), false);
  const summary = summarizeInstance({ selected, peers: [worker], support: supported(["n8n_default"]), version: "2.50.9" });
  const text = JSON.stringify(summary);
  for (const secret of ["private-encryption-key", "private-db-password", "private-api-key", "private-runner-token", "private-host", "10.0.0.0"]) {
    assert.equal(text.includes(secret), false, secret);
  }
  assert.equal(summary.probe.ssrf.ipRangesSet, true);
  assert.equal(summary.probe.ssrf.allowedHostnameCount, 2);
});

test("queue workers decide the recommended network and say why", () => {
  const main = record({ name: "n8n-n8n-1", networks: ["n8n_default", "proxy"], env: ["EXECUTIONS_MODE=queue"] });
  const worker = (name, networks) => record({ id: "f".repeat(64), name, networks, cmd: ["worker"], env: ["EXECUTIONS_MODE=queue"] });
  const discovered = new Map([["n8n-n8n-1", { name: "n8n-n8n-1", composeProject: "n8n", roleHint: "main" }]]);
  const split = summarizeInstance({ selected: main, peers: [worker("w1", ["n8n_default"]), worker("w2", ["n8n_default"])],
    discovered, support: supported(["n8n_default", "proxy"]), version: "2.40.7" });
  assert.equal(split.recommended, "n8n_default");
  assert.deepEqual(split.probe.topology, { mode: "queue", selectedRole: "main", workers: { found: 2, offRecommendedNetwork: [] }, sharedNetworks: ["n8n_default"] });
  assert.deepEqual(split.findings.map(({ code, next }) => [code, next.kind]), [["n8n_queue_worker_off_network", "auto"]]);

  const apart = summarizeInstance({ selected: main, peers: [worker("w1", ["other"])], discovered, support: supported(["n8n_default", "proxy"]), version: "2.40.7" });
  assert.equal(apart.recommended, "proxy");
  assert.deepEqual(apart.probe.topology.workers.offRecommendedNetwork, ["w1"]);
  assert.deepEqual(apart.findings.map(({ code, next }) => [code, next.kind]), [["n8n_queue_worker_off_network", "owner"]]);

  const elsewhere = summarizeInstance({ selected: main, discovered, support: supported(["n8n_default", "proxy"]), version: "2.40.7" });
  assert.deepEqual(elsewhere.findings.map(({ code }) => code), ["n8n_queue_workers_elsewhere", "n8n_network_auto_selected"]);
  // Without a Compose project only other workers join the group; another main n8n is a separate install.
  const single = summarizeInstance({ selected: record({ name: "solo" }), peers: [record({ id: "e".repeat(64), name: "other" })],
    support: supported(["n8n_default"]), version: "2.40.7" });
  assert.deepEqual([single.probe.topology.mode, single.probe.topology.workers.found, single.findings], ["regular", 0, []]);
  const asWorker = summarizeInstance({ selected: record({ cmd: ["worker"], env: ["EXECUTIONS_MODE=queue"] }), support: supported(["n8n_default"]), version: "2.40.7" });
  assert.deepEqual(asWorker.findings.map(({ code }) => code), ["n8n_selected_is_worker"]);
});

test("an unread worker keeps observed filtering on but cannot confirm a deployment-wide allow list", () => {
  const selected = record({ env: ["EXECUTIONS_MODE=queue", "N8N_SSRF_PROTECTION_ENABLED=true",
    "N8N_SSRF_ALLOWED_HOSTNAMES=n8n-openai-oauth"] });
  const { probe, findings } = summarizeInstance({ selected, peers: [undefined], version: "2.40.7", support: supported(selected.networks) });
  assert.equal(probe.ssrf.protection, "on");
  assert.equal(probe.ssrf.allowedHostnameCount, null);
  assert.equal(probe.ssrf.wildcard, null);
  assert.equal(probe.ssrf.relmioHostsAllowed, null);
  assert.ok(findings.some(item => item.code === "n8n_ssrf_unverified"));
  assert.ok(!findings.some(item => item.code === "n8n_ssrf_blocks_relmio"));
});

test("address filtering is checked per companion and anything unreadable stays a warning", () => {
  const ssrf = (env, version = "2.40.7") => summarizeInstance({ selected: record({ env }), support: supported(["n8n_default"]), version });
  const off = ssrf([]);
  assert.deepEqual([off.probe.ssrf.protection, off.findings], ["off", []]);
  const blocks = ssrf(["N8N_SSRF_PROTECTION_ENABLED=TRUE", "N8N_SSRF_ALLOWED_HOSTNAMES=N8N-OpenAI-OAuth, relmio-claude"]);
  assert.deepEqual(blocks.probe.ssrf.relmioHostsAllowed,
    { "n8n-openai-oauth": true, "n8n-supergrok": false, "relmio-claude": true, "n8n-local-model": false });
  assert.deepEqual(blocks.findings.map(({ code, flows, next }) => [code, flows, next.command]), [
    ["n8n_ssrf_blocks_relmio", ["supergrok"], "N8N_SSRF_ALLOWED_HOSTNAMES=n8n-supergrok"],
    ["n8n_ssrf_blocks_relmio", ["local-model"], "N8N_SSRF_ALLOWED_HOSTNAMES=n8n-local-model"],
  ]);
  for (const env of [
    ["N8N_SSRF_PROTECTION_ENABLED=true", "N8N_SSRF_ALLOWED_HOSTNAMES=*.internal"],
    ["N8N_SSRF_PROTECTION_ENABLED=true", "N8N_SSRF_ALLOWED_IP_RANGES=172.16.0.0/12"],
    ["N8N_SSRF_PROTECTION_ENABLED=true", "N8N_SSRF_ALLOWED_HOSTNAMES_FILE=/run/secrets/hosts"],
    ["N8N_SSRF_PROTECTION_ENABLED=true", "N8N_SSRF_ALLOWED_HOSTNAMES=bad host"],
    ["N8N_SSRF_PROTECTION_ENABLED_FILE=/run/secrets/ssrf"],
    ["N8N_SSRF_PROTECTION_ENABLED=maybe"],
  ]) {
    const result = ssrf(env);
    assert.deepEqual(result.findings.map(({ code, level }) => [code, level]), [["n8n_ssrf_unverified", "warn"]], env.join(" "));
    assert.equal(JSON.stringify(result).includes("/run/secrets"), false);
  }
  // n8n before 2.12 has no such setting.
  assert.equal(ssrf(["N8N_SSRF_PROTECTION_ENABLED=true"], "2.11.0").probe.ssrf.protection, "off");
});

test("modules and versions turn into flags, never raw settings", () => {
  const instance = (env, version) => summarizeInstance({ selected: record({ env }), support: supported(["n8n_default"]), version });
  assert.deepEqual(instance([], "2.50.9").probe.modules, { "instance-ai": "on", agents: "unknown", mcp: "unknown", "chat-hub": "on" });
  assert.deepEqual(instance([], "3.5.6").probe.modules, { "instance-ai": "on", agents: "unknown", mcp: "unknown", "chat-hub": "off" });
  const explicit = instance(["N8N_DISABLED_MODULES=agents,mcp", "N8N_ENABLED_MODULES=chat-hub"], "3.5.6");
  assert.deepEqual(explicit.probe.modules, { "instance-ai": "on", agents: "off", mcp: "off", "chat-hub": "on" });
  assert.deepEqual(explicit.findings.find(({ code }) => code === "n8n_agents_module_off")?.flows, ["assistant"]);
  assert.deepEqual(instance(["N8N_CONFIG_FILES=/private/config.json"], "3.5.6").probe.modules,
    { "instance-ai": "unknown", agents: "unknown", mcp: "unknown", "chat-hub": "unknown" });
  for (const [env, expected] of [[[], "default"], [["N8N_UNVERIFIED_PACKAGES_ENABLED=true"], true],
    [["N8N_UNVERIFIED_PACKAGES_ENABLED=False"], false], [["N8N_UNVERIFIED_PACKAGES_ENABLED=1"], "unknown"]]) {
    assert.equal(instance(env, "3.5.6").probe.communityPackages.unverifiedAllowed, expected);
  }
  const codes = (version) => instance([], version).findings.map(({ code }) => code);
  assert.deepEqual(codes("2.40.7"), []);
  for (const version of ["2.45.0", "2.50.17", "3.5.6", "3.6.8", "3.7.4", "3.7.5"]) assert.deepEqual(codes(version), ["n8n_agent_reroute"], version);
  for (const version of ["2.51.0", "3.4.9", "3.8.0", "4.0.0"]) assert.ok(codes(version).includes("n8n_version_untested"), version);
  assert.deepEqual(codes("2.35.9"), ["n8n_version_untested"]);
  assert.deepEqual(codes(null), ["n8n_version_unknown"]);
});
