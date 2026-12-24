import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { bindFingerprintHelper, bindHostingReadiness, bindSshAuthentication, clearConnectFindings, clearHostReport, compareFingerprint, createCredentialSshGuard, describeHostReport, groupFingerprint, readSshIdentity, renderHostReport, renderNextStep, sameSshIdentity, showConnectFindings, topFinding, validateSshIdentity } from "../src/ui/ssh-form.js";
import { wizardApiError } from "../src/ui/session.js";
import { accountUiState, normalizeSiwcAccount, siwcErrorFromResponse } from "../src/ui/siwc-controls.js";
import { siwcInstallResult } from "./helpers/siwc-wizard.js";
import { HOSTING_PROVIDERS, connectReadiness, getHostingProvider } from "../src/domain/hosting-providers.js";
import { buildVpsHostReport } from "../src/domain/vps-host-report.js";
import { CONNECT_CODES } from "../src/domain/connect-codes.js";

const tableText = code => `${CONNECT_CODES[code].say} ${CONNECT_CODES[code].next.text}`;

function browserFixture(t) {
  const previous = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch, MutationObserver: globalThis.MutationObserver };
  const nodes = new Map();
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, {
      value: "", checked: false, disabled: false, hidden: true, textContent: "", handlers: new Map(), attributes: new Map(),
      addEventListener(event, callback) { const list = this.handlers.get(event) ?? []; list.push(callback); this.handlers.set(event, list); },
      dispatch(event) { for (const callback of this.handlers.get(event) ?? []) callback({ currentTarget: this, preventDefault() {} }); },
      setAttribute(name, value) { this.attributes.set(name, value); }, getAttribute(name) { return this.attributes.get(name) ?? null; },
      removeAttribute(name) { this.attributes.delete(name); },
      checkValidity() { return Boolean(this.value); },
      focus() {},
      replaceChildren(...children) { this.children = children; if (!children.some(child => child.value === this.value)) this.value = children[0]?.value ?? ""; },
    });
    return nodes.get(id);
  };
  globalThis.document = { body: { dataset: {} }, getElementById: element, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}) };
  globalThis.window = { history: { state: null, replaceState() {} }, location: { pathname: "/local-model-vps", hash: "", reload() {} }, addEventListener() {} };
  globalThis.MutationObserver = class { observe() {} };
  t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } });
  element("host").value = "fixture.example";
  element("port").value = "22";
  element("username").value = "ubuntu";
  element("ssh-authentication").value = "password";
  element("ssh-privilege").value = "sudo-n";
  element("hosting-provider").value = "generic";
  return element;
}

// A small DOM for helpers that build nodes: every node keeps its children, so
// a test can read the rendered text and find links, code and buttons.
function domNode(tag = "div") {
  return {
    tag, className: "", textContent: "", hidden: false, open: false, value: "", dataset: {}, children: [],
    attributes: new Map(), handlers: new Map(),
    append(...items) { this.children.push(...items); }, prepend(...items) { this.children.unshift(...items); },
    replaceChildren(...items) { this.children = items; },
    setAttribute(name, value) { this.attributes.set(name, String(value)); }, getAttribute(name) { return this.attributes.get(name) ?? null; },
    addEventListener(name, handler) { this.handlers.set(name, handler); },
  };
}
const descendants = node => (node && typeof node === "object" ? [node, ...node.children.flatMap(descendants)] : []);
const textOf = node => descendants(node).map(item => item.textContent).join("");

function domFixture(t, ids = []) {
  const element = browserFixture(t);
  const nodes = new Map(ids.map(id => [id, domNode()]));
  const previousGetElementById = globalThis.document.getElementById;
  globalThis.document.getElementById = id => nodes.get(id) ?? previousGetElementById(id);
  globalThis.document.createElement = tag => domNode(tag);
  return { node: id => nodes.get(id), element };
}

const identity = { host: "fixture.example", port: 22, username: "ubuntu", fingerprint: `SHA256:${"a".repeat(43)}`, authentication: "agent", privilege: "sudo-n", loginUid: 1000, effectiveUid: 0, scope: "local-model-only", generation: 1 };

test("agent selection clears password and emits one exact auth discriminator", t => {
  const element = browserFixture(t);
  let invalidated = 0;
  const form = bindSshAuthentication({ token: null, trustId: "trust", allowSudo: true, onChange: () => invalidated++ });
  element("trust").checked = true;
  element("password").value = "must-clear";
  element("ssh-authentication").value = "agent";
  element("ssh-authentication").dispatch("change");
  assert.equal(element("password").value, "");
  assert.equal(element("password").disabled, true);
  assert.equal(element("password").required, false);
  assert.equal(invalidated, 1);
  assert.deepEqual(form.request(identity.fingerprint), { host: "fixture.example", port: 22, username: "ubuntu", useAgent: true, privilege: "sudo-n", expectedFingerprint: identity.fingerprint });
  element("ssh-authentication").value = "password";
  element("ssh-authentication").dispatch("change");
  assert.equal(element("password").disabled, false);
  element("password").value = "single-use";
  const request = form.request(identity.fingerprint);
  assert.equal(request.password, "single-use");
  assert.equal(request.useAgent, false);
  assert.equal(element("password").value, "");
});

test("credential-bearing pages cannot request sudo even if a privilege control is injected", t => {
  const element = browserFixture(t);
  const form = bindSshAuthentication({ token: null, trustId: "trust", onChange() {} });
  element("ssh-authentication").value = "agent";
  assert.equal(form.request(identity.fingerprint).privilege, "root");
});

test("administrative identity changes and connection generation invalidate reuse", () => {
  assert.equal(validateSshIdentity(identity), identity);
  for (const [key, value] of Object.entries({ username: "opc", authentication: "password", privilege: "root", loginUid: 0, scope: "vps", generation: 2, fingerprint: `SHA256:${"b".repeat(43)}` })) {
    assert.equal(sameSshIdentity(identity, { ...identity, [key]: value }), false, key);
  }
  for (const invalid of [{ ...identity, username: undefined }, { ...identity, effectiveUid: 1000 }, { ...identity, scope: "vps" }, { ...identity, generation: undefined }]) {
    assert.throws(() => validateSshIdentity(invalid), /administrative SSH identity/u);
  }
});

test("shared credential pages reject model-only reuse while model page accepts it", async t => {
  browserFixture(t);
  globalThis.fetch = async () => ({ ok: true, json: async () => identity });
  await assert.rejects(() => readSshIdentity("fixture-token"), /local-model-only/u);
  assert.equal(await readSshIdentity("fixture-token", { allowModelOnly: true }), identity);
});

test("an absent VPS session reads as the not-connected error that callers handle", async t => {
  browserFixture(t);
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ connected: false }) });
  for (const options of [{}, { allowModelOnly: true }]) {
    await assert.rejects(() => readSshIdentity("fixture-token", options), { message: "Connect to the VPS first." });
  }
});

test("unknown hosting product IDs cannot be treated as generic VM guidance", () => {
  assert.throws(() => getHostingProvider(""), RangeError);
  assert.throws(() => getHostingProvider("__proto__"), RangeError);
  assert.throws(() => getHostingProvider({ id: "generic" }), RangeError);
});

// A fingerprint as Relmio reads it, and lines as ssh-keygen -lf prints them in a host's console.
const scanned = `SHA256:${"Ab1+/".repeat(8)}xyz`;
const keygenLine = (fingerprint, type) => `256 ${fingerprint} root@fixture (${type})`;

test("the fingerprint helper compares what the host shows on this computer only", () => {
  const other = `SHA256:${"Q".repeat(43)}`;
  assert.equal(compareFingerprint(scanned, scanned), "match");
  // Spaces, line breaks and the groups Relmio shows do not change the value.
  assert.equal(compareFingerprint(`  \r\n${scanned}\r\n `, scanned), "match");
  assert.equal(compareFingerprint(groupFingerprint(scanned).join(" "), scanned), "match");
  assert.equal(compareFingerprint(scanned.slice("SHA256:".length), scanned), "match", "a bare value without SHA256:");
  // A server has one fingerprint per key type, and any line of a pasted list may match.
  const list = [keygenLine(other, "ED25519"), keygenLine(scanned, "RSA"), keygenLine(`SHA256:${"z".repeat(43)}`, "ECDSA")].join("\n");
  assert.equal(compareFingerprint(list, scanned), "match");
  assert.equal(compareFingerprint([keygenLine(other, "ED25519"), keygenLine(`SHA256:${"z".repeat(43)}`, "ECDSA")].join("\n"), scanned), "mismatch");
  assert.equal(compareFingerprint(other, scanned), "mismatch");
  assert.equal(compareFingerprint(`${scanned}x`, scanned), "unreadable", "a longer token is not this fingerprint");
  // Text over the limit is refused whole: clipping " "x1998 + value + "B" at 2048 would leave a match.
  const scannedBody = `SHA256:${"A".repeat(43)}`;
  assert.equal(compareFingerprint(`${" ".repeat(1998)}${scannedBody}B`, scannedBody), "toolong");
  assert.equal(compareFingerprint(`${" ".repeat(2048 - scannedBody.length)}${scannedBody}`, scannedBody), "match", "exactly at the limit");
  assert.equal(compareFingerprint(" ".repeat(2048), scannedBody), "empty");
  assert.equal(compareFingerprint(" ".repeat(2049), scannedBody), "toolong", "oversized whitespace is refused before trimming");
  // Text with no SHA256 fingerprint, and the older MD5 format ssh-keygen -E md5 prints.
  assert.equal(compareFingerprint("Permission denied (publickey).", scanned), "unreadable");
  const md5 = Array.from({ length: 16 }, (_, index) => (index * 17).toString(16).padStart(2, "0")).join(":");
  assert.equal(compareFingerprint(keygenLine(`MD5:${md5}`, "ED25519"), scanned), "md5");
  assert.equal(compareFingerprint(md5.toUpperCase(), scanned), "md5");
  assert.equal(compareFingerprint(" \n ", scanned), "empty");
  assert.equal(compareFingerprint(undefined, scanned), "empty");
  // Without a fingerprint read from the server, nothing can match.
  assert.equal(compareFingerprint(scanned, ""), "mismatch");
});

test("the fingerprint shows in groups that join back into the exact value", () => {
  const groups = groupFingerprint(scanned);
  assert.equal(groups[0], "SHA256:");
  assert.deepEqual(groups.slice(1).map(group => group.length), [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 3]);
  assert.equal(groups.join(""), scanned);
  // Anything that is not a SHA256 fingerprint stays as it is.
  assert.deepEqual(groupFingerprint("Not checked yet"), ["Not checked yet"]);
  assert.deepEqual(groupFingerprint(undefined), [""]);
});

test("the fingerprint helper never touches the confirmation and clears the paste for each new value", async t => {
  const element = browserFixture(t);
  const observers = [];
  globalThis.MutationObserver = class { constructor(callback) { observers.push(callback); } observe() {} takeRecords() { return []; } };
  globalThis.document.createElement = tag => ({ tag, attributes: new Map(), children: [],
    setAttribute(name, value) { this.attributes.set(name, value); }, append(...items) { this.children.push(...items); } });
  const fetched = [];
  globalThis.fetch = async path => { fetched.push(path); return { ok: false, status: 404 }; };
  const [value, input, status, confirm, help] = ["fingerprint", "fingerprint-trusted", "fingerprint-compare-status", "trust", "fingerprint-help"].map(element);
  status.dataset = {};
  status.append = function append(...items) { this.children.push(...items); };
  help.open = false;
  const slot = { dataset: { figure: "fingerprint" }, replaceChildren() {}, closest: selector => selector === "details" ? help : null };
  help.querySelectorAll = selector => selector === "[data-figure]" ? [slot] : [];
  globalThis.document.querySelectorAll = selector => selector === "[data-figure]" ? [slot] : [];
  bindFingerprintHelper({ valueId: "fingerprint" });
  const changed = text => { value.textContent = text; for (const callback of observers) callback(); };

  changed(scanned);
  assert.deepEqual(value.children.map(group => group.textContent), groupFingerprint(scanned));
  input.value = keygenLine(scanned, "ED25519");
  input.dispatch("input");
  assert.deepEqual([status.hidden, status.dataset.tone], [false, "success"]);
  assert.equal(confirm.checked, false, "a match never ticks the box");
  confirm.checked = true;
  input.value = `SHA256:${"Q".repeat(43)}`;
  input.dispatch("input");
  assert.deepEqual([status.hidden, status.dataset.tone], [false, "danger"]);
  assert.equal(confirm.checked, true, "a mismatch never clears the box either");
  // A new value from the server clears the paste and its result, and so does
  // a new scan that reads the same value again.
  changed(`SHA256:${"z".repeat(43)}`);
  assert.deepEqual([input.value, status.hidden], ["", true]);
  input.value = keygenLine(`SHA256:${"z".repeat(43)}`, "ED25519");
  input.dispatch("input");
  assert.equal(status.hidden, false);
  changed(`SHA256:${"z".repeat(43)}`);
  assert.deepEqual([input.value, status.hidden], ["", true]);
  // The figure loads once, the first time Where do I find it? opens.
  help.dispatch("toggle");
  assert.deepEqual(fetched, [], "closing or a toggle while closed loads nothing");
  help.open = true;
  help.dispatch("toggle");
  help.dispatch("toggle");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fetched.sort(), ["/figures/fingerprint-narrow.svg", "/figures/fingerprint.svg"]);
});

test("connection teardown and rejected model identities clear the fingerprint helper and trust", async t => {
  for (const route of ["chatgpt", "local-model"]) {
    await t.test(route, async t => {
      const element = browserFixture(t);
      const valueId = route === "chatgpt" ? "fingerprint-value" : "fingerprint";
      const trustId = route === "chatgpt" ? "fingerprint-confirm" : "trust";
      let observer;
      globalThis.MutationObserver = class {
        constructor(callback) { observer = callback; }
        observe() {}
        takeRecords() { return []; }
      };
      globalThis.document.createElement = tag => domNode(tag);
      const value = element(valueId);
      let shown = scanned;
      Object.defineProperty(value, "textContent", {
        get: () => shown,
        set(text) { shown = text; queueMicrotask(() => observer()); },
      });
      const status = element("fingerprint-compare-status");
      status.dataset = {};
      status.append = function (...items) { this.children.push(...items); };
      bindFingerprintHelper({ valueId });
      element("fingerprint-trusted").value = scanned;
      element("fingerprint-trusted").dispatch("input");
      element(trustId).checked = true;
      element("fingerprint-box").hidden = false;
      assert.equal(status.hidden, false);
      assert.equal(status.dataset.tone, "success");
      const state = { fingerprint: scanned, vpsImagesSurface: "ready" };
      let cleared = 0;
      const clearConnectFindings = () => { cleared++; };
      const script = await readFile(new URL(`../src/ui/${route === "chatgpt" ? "app" : "local-model-vps"}.js`, import.meta.url), "utf8");
      const between = (start, end) => script.slice(script.indexOf(start), script.indexOf(end, script.indexOf(start)));
      if (route === "chatgpt") {
        const teardown = runInNewContext([
          between("function clearVpsFingerprintReview()", "\nfunction handleVpsConnectionInput"),
          between("function clearEndedVpsConnectionState(", '\nelement("install-button").addEventListener'),
          between("async function endVpsOwnerImagesSession()", "\nasync function pollVpsOwnerImages"),
          "endVpsOwnerImagesSession;",
        ].join("\n"), { state, element, clearConnectFindings, setCredentialInputsEnabled() {}, resetVpsOwner() {},
          sshSession: { adoptedIdentity: () => rootSession }, api: async () => ({}), showStep() {} });
        await teardown();
      } else {
        Object.assign(state, { connectedIdentity: { ...identity, fingerprint: scanned }, generation: 0 });
        element("ssh-authentication").value = identity.authentication;
        const verify = runInNewContext(
          `${between("function invalidate()", "\nfunction syncTrust()")}\nverifyConnectedIdentity;`,
          { state, el: element, clearConnectFindings, clearTimeout() {}, requireSupportedHosting() {}, token: "fixture",
            readSshIdentity: async () => ({ ...identity, generation: 2 }), sameSshIdentity },
        );
        await assert.rejects(verify, /authenticated VPS changed/u);
      }
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(state.fingerprint, null);
      assert.ok(cleared > 0, "the ended connection's n8n findings and guide facts go with it");
      assert.equal(value.textContent, "");
      assert.equal(element(trustId).checked, false);
      assert.equal(element("fingerprint-box").hidden, true);
      assert.equal(element("fingerprint-trusted").value, "");
      assert.equal(status.hidden, true);
    });
  }
});

test("a next step shows the finding, its command with a copy button, a wizard route, an outside guide and Help", t => {
  domFixture(t);
  const slot = domNode();
  const stopped = { code: "n8n_stopped", level: "fail", flows: [], text: "An n8n container exists on this server but is stopped.",
    next: { kind: "owner", command: "docker start n8n-old", text: "Start it the way you normally do, then check again." } };
  renderNextStep(slot, stopped);
  assert.equal(slot.hidden, false);
  assert.equal(slot.children[0].textContent, `${stopped.text} ${stopped.next.text}`);
  const code = descendants(slot).find(node => node.tag === "code");
  assert.equal(code.textContent, "docker start n8n-old");
  const copy = descendants(slot).find(node => node.tag === "button");
  assert.equal(copy.getAttribute("aria-label"), "Copy command");
  assert.equal(typeof copy.handlers.get("click"), "function");

  // Under an error the sentence is already shown, so only the next step follows.
  renderNextStep(slot, stopped, { withText: false });
  assert.equal(slot.children[0].textContent, stopped.next.text);

  // Routes come from the wizard's own list; a route the server names elsewhere is ignored.
  renderNextStep(slot, { code: "ssh_not_root", next: { href: "https://example.invalid/" } }, { token: "a".repeat(43) });
  const route = descendants(slot).find(node => node.tag === "a");
  assert.equal(route.getAttribute("href"), "/local-model-vps");
  assert.equal(typeof route.handlers.get("click"), "function", "the link keeps the wizard session");

  // Outside guides come from the code table only, and open in a new tab.
  renderNextStep(slot, { code: "vps_prereq_docker_snap", next: { link: "https://example.invalid/" } });
  const guide = descendants(slot).find(node => node.tag === "a");
  assert.deepEqual([guide.href, guide.target, guide.rel], ["https://docs.docker.com/engine/install/", "_blank", "noopener noreferrer"]);
  assert.match(textOf(guide), /opens in a new tab/u);

  // Help opens the guide's help for this step.
  let helped = 0;
  globalThis.relmioGuide = { help() { helped++; } };
  t.after(() => { delete globalThis.relmioGuide; });
  renderNextStep(slot, { code: "n8n_derived_image" }, { help: true });
  assert.equal(slot.children[0].textContent, tableText("n8n_derived_image"), "a known code alone reads from the code table");
  descendants(slot).find(node => node.tag === "button").handlers.get("click")();
  assert.equal(helped, 1);

  // A server sentence that is not short falls back to the code table.
  renderNextStep(slot, { code: "n8n_not_found", text: "x".repeat(241) });
  assert.equal(slot.children[0].textContent, tableText("n8n_not_found"));
  // Nothing, or a code the table does not know, hides the slot.
  for (const item of [null, { code: "made_up" }, "NO_RUNNING_N8N"]) {
    renderNextStep(slot, item);
    assert.deepEqual([slot.hidden, slot.children.length], [true, 0], String(item?.code ?? item));
  }
});

test("the page leads with the first failure, else the first warning, for its own setup", () => {
  const findings = [
    { code: "n8n_main_auto_selected", level: "info", flows: [] },
    { code: "n8n_agent_reroute", level: "warn", flows: ["chatgpt"] },
    { code: "n8n_network_default_bridge", level: "fail", flows: ["claude"] },
    { code: "made_up_code", level: "fail", flows: [] },
  ];
  assert.equal(topFinding(findings, "claude").code, "n8n_network_default_bridge");
  assert.equal(topFinding(findings, "chatgpt").code, "n8n_agent_reroute");
  assert.equal(topFinding(findings, "supergrok"), null, "information and other setups' findings never lead");
  assert.equal(topFinding(undefined, "claude"), null);
});

test("the n8n step shows why Relmio picked, the top warning with its next step, and publishes the guide's facts", t => {
  const { node } = domFixture(t, ["connect-reason", "connect-next"]);
  const discovery = { platform: { id: "hostinger-n8n-template" }, findings: [
    { code: "n8n_main_auto_selected", level: "info", flows: [], text: "Relmio picked n8n-n8n-1 because the others are queue workers.", next: { kind: "auto" } }] };
  const networks = { probe: { schema: 1, n8n: { line: "2.50" }, topology: { mode: "queue", workers: { found: 3 }, sharedNetworks: ["n8n_default"] } },
    findings: [{ code: "n8n_queue_worker_off_network", level: "warn", flows: [], text: "Some n8n workers are not on proxy.", next: { kind: "owner" } }] };
  assert.equal(showConnectFindings({ discovery, networks, network: "proxy", flow: "chatgpt" }), null);
  assert.deepEqual([node("connect-reason").hidden, node("connect-reason").textContent], [false, discovery.findings[0].text]);
  assert.equal(node("connect-next").hidden, false);
  assert.match(node("connect-next").children[0].textContent, /^Some n8n workers are not on proxy\./u);
  assert.deepEqual({ ...globalThis.document.body.dataset }, { guideConnect: "n8n_queue_worker_off_network",
    guidePlatform: "hostinger-n8n-template", guideN8nLine: "2.50", guideQueue: "queue-split" });
  const suggested = { ...discovery, containers: [{ name: "worker" }, { name: "main", recommended: true, roleHint: "main" }] };
  showConnectFindings({ discovery: suggested, networks: { ...networks, recommended: "n8n_default" }, network: "proxy", flow: "chatgpt" });
  assert.match(node("connect-reason").textContent, /main.*n8n_default.*workers/u);
  const additional = { code: "n8n_version_untested", text: "No recorded test for this version." };
  showConnectFindings({ discovery, networks: { ...networks, findings: [...networks.findings, additional] }, network: "proxy", flow: "chatgpt" });
  assert.ok(textOf(node("connect-next")).includes(additional.text));
  // On a network every worker shares, the queue fact says so; a failure is returned for the page error.
  const failing = { ...networks, findings: [{ code: "n8n_network_default_bridge", level: "fail", flows: [] }] };
  assert.equal(showConnectFindings({ discovery, networks: failing, network: "n8n_default", flow: "chatgpt" }).code, "n8n_network_default_bridge");
  assert.equal(globalThis.document.body.dataset.guideQueue, "queue-ok");
  assert.equal(globalThis.document.body.dataset.guideConnect, "n8n_main_auto_selected", "with no warning, the automatic pick is the published code");
  clearConnectFindings();
  assert.deepEqual([node("connect-reason").hidden, node("connect-next").hidden], [true, true]);
  assert.deepEqual({ ...globalThis.document.body.dataset }, {});
});

test("the hosting select guides without touching the sign-in fields", t => {
  const { node, element } = domFixture(t, ["hosting-provider", "hosting-summary", "hosting-readiness"]);
  const body = domNode();
  node("hosting-readiness").querySelector = selector => (selector === ".rm-disclosure__body" ? body : null);
  const signIn = { username: "custom-admin", "ssh-authentication": "agent", "ssh-privilege": "sudo-n", password: "" };
  for (const [id, value] of Object.entries(signIn)) element(id).value = value;
  bindHostingReadiness({ flow: "chatgpt", token: "a".repeat(43) });
  const select = node("hosting-provider");
  assert.deepEqual(select.children.map(option => option.value), [...HOSTING_PROVIDERS.filter(provider => provider.kind === "managed-vm").map(provider => provider.id), "other"]);
  assert.equal(select.value, "hostinger", "the tested VPS route starts selected");
  // Nobody chose this product yet, so the line must also be true for another host.
  assert.match(node("hosting-summary").textContent, /tested with Relmio\..*other Linux servers are experimental\./iu);
  const items = () => descendants(body).filter(item => item.tag === "li");
  const choose = id => { select.value = id; select.handlers.get("change")(); };

  assert.equal(node("hosting-summary").textContent, connectReadiness("hostinger", "chatgpt").summary);
  assert.equal(items().length, 6);
  assert.equal(descendants(body).some(item => item.tag === "code"), false, "Hostinger's template creates /docker, so nothing is left to run");
  assert.equal(node("hosting-readiness").dataset.level, undefined);
  assert.equal(globalThis.document.body.dataset.guideHosting, "hostinger");

  choose("aws");
  assert.equal(node("hosting-readiness").dataset.level, "fail");
  assert.equal(descendants(body).find(item => item.tag === "code").textContent, "sudo install -d -o root -g root -m 0755 /docker");
  assert.ok(descendants(body).some(item => item.tag === "button" && item.getAttribute("aria-label") === "Copy command"));
  assert.equal(descendants(body).find(item => item.tag === "a").getAttribute("href"), "/local-model-vps");
  assert.equal(globalThis.document.body.dataset.guideHosting, "aws");

  choose("render");
  assert.equal(items().length, 0);
  assert.equal(descendants(body).find(item => item.tag === "a").getAttribute("href"), "/hosting");

  choose("not-a-host");
  assert.equal(node("hosting-readiness").hidden, true);
  assert.equal(globalThis.document.body.dataset.guideHosting, undefined);
  for (const [id, value] of Object.entries(signIn)) assert.equal(element(id).value, value, id);
});

for (const [page, flow, scan, form, sync, syncEnd] of [
  ["app", "chatgpt", "fingerprint-button", "vps-form", "syncVpsConnectAction", "// The status line"],
  ["claude-vps", "claude", "scan-button", "ssh-form", "syncConnectionControls", "function selectOptions"],
  ["supergrok-vps", "supergrok", "scan-button", "ssh-form", "syncConnectionControls", "function selectOptions"],
  ["assistant", "assistant", "fingerprint-button", "vps-form", "updateConnectState", "function renderFingerprint"],
  ["local-model-vps", "local-model", "scan", "ssh-form", "syncTrust", "function syncConfirm"],
]) {
  test(`${page}: other hosting shows alternatives and cannot check or connect`, async t => {
    const script = await readFile(new URL(`../src/ui/${page}.js`, import.meta.url), "utf8");
    const html = await readFile(new URL(`../src/ui/${page === "app" ? "index" : page}.html`, import.meta.url), "utf8");
    assert.ok(html.includes('id="hosting-alternative"'));
    assert.ok(html.includes('id="hosting-guide-link"'));
    if (page === "app") assert.ok(html.includes('id="hosting-local-link"'));
    const { node, element } = domFixture(t, ["hosting-provider", "hosting-summary", "hosting-readiness"]);
    const body = domNode();
    node("hosting-readiness").querySelector = () => body;
    const select = node("hosting-provider");
    const values = { host: "server.example", port: "2222", username: "my-admin", password: "keep-private", "ssh-authentication": "password", "ssh-privilege": "sudo-n" };
    for (const [id, value] of Object.entries(values)) element(id).value = value;
    for (const id of ["trust", "trust-host", "fingerprint-confirm", "privileged-confirm"]) element(id).checked = true;
    let operations = 0;
    const context = {
      document, element, el: element, state: { fingerprint: identity.fingerprint, plan: null, connectedIdentity: null },
      sshSession: { adoptedIdentity: () => null }, sshAuthentication: { sync() {} },
      selectedModels: () => [], ownerReview: () => ({}),
      supportedHosting: () => HOSTING_PROVIDERS.some(p => p.id === select.value && p.kind === "managed-vm"),
      supportsServerHosting: () => HOSTING_PROVIDERS.some(p => p.id === select.value && p.kind === "managed-vm"),
      clearError() {}, resetFingerprint() {}, invalidateReviewedPlan() {},
      perform: async () => { operations++; }, runOperation: async () => { operations++; },
      setMessage() {}, showError() {}, clearFieldError() {},
    };
    const syncSource = script.slice(script.indexOf(`function ${sync}(`), script.indexOf(syncEnd, script.indexOf(`function ${sync}(`)));
    runInNewContext(`${syncSource}\nglobalThis.update = ${sync};`, context);
    bindHostingReadiness({ flow, token: "a".repeat(43), onChange: context.update });
    assert.equal(select.children.at(-1).value, "other");
    select.value = "other";
    select.handlers.get("change")();
    context.update();
    assert.equal(element("hosting-alternative").hidden, false);
    assert.equal(element("hosting-guide-link").getAttribute("href"), "/hosting");
    if (page === "app") assert.equal(element("hosting-local-link").getAttribute("href"), "/local");
    assert.equal(element(scan).disabled, true);
    assert.equal(element(page === "local-model-vps" ? "connect" : "connect-button").disabled, true);
    // Even a submitted form or synthetic click must not reach an operation.
    const accessor = page === "local-model-vps" ? "el" : "element";
    for (const [id, event] of [[scan, "click"], [form, "submit"]]) {
      const start = script.indexOf(`${accessor}("${id}").addEventListener("${event}"`);
      const end = script.indexOf(`\n${accessor}(`, start + 1);
      runInNewContext(script.slice(start, end), context);
      element(id).dispatch(event);
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(operations, 0);
    for (const [id, value] of Object.entries(values)) assert.equal(element(id).value, value, id);
    select.value = "generic";
    select.handlers.get("change")();
    context.update();
    assert.equal(element("hosting-alternative").hidden, true);
    assert.equal(element(scan).disabled, false);
  });
}

test("model wizard preserves selected identity and blocks platform, SDK and unknown SSH", async t => {
  const element = browserFixture(t);
  globalThis.window.history.state = { relmioWizardSession: "a".repeat(43) };
  const calls = [];
  globalThis.fetch = async path => {
    calls.push(path);
    if (path === "/api/ssh/connection") return { ok: true, json: async () => ({ connected: false }) };
    if (path === "/api/ssh/capabilities") return { ok: true, json: async () => ({ agent: { status: "unavailable" } }) };
    if (path === "/api/ssh/fingerprint") return { ok: true, json: async () => ({ fingerprint: identity.fingerprint }) };
    throw new Error("Unexpected SSH operation");
  };
  await import("../src/ui/local-model-vps.js");
  await new Promise(resolve => setImmediate(resolve));
  element("host").value = "my-existing-host.example";
  element("port").value = "2222";
  element("username").value = "custom-admin";
  element("ssh-authentication").value = "password";
  element("ssh-privilege").value = "sudo-n";
  element("password").value = "single-use";
  for (const provider of ["generic", "hostinger", "ovh", "gce", "lightsail"]) {
    element("hosting-provider").value = provider;
    element("hosting-provider").dispatch("change");
    assert.equal(element("scan").disabled, false, provider);
  }
  element("scan").dispatch("click");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(path => path === "/api/ssh/fingerprint").length, 1);
  element("trust").checked = true;
  element("trust").dispatch("change");
  for (const provider of ["local", "render", "gke-autopilot", "cloudflare-containers", "n8n-cloud", "vercel-sandbox"]) {
    element("hosting-provider").value = provider;
    element("hosting-provider").dispatch("change");
    assert.equal(element("hosting-alternative").hidden, false, provider);
    assert.equal(element("scan").disabled, true, provider);
    assert.equal(element("connect").disabled, true, provider);
    assert.equal(element("apply").disabled, true, provider);
    for (const id of ["host", "port", "username", "ssh-authentication", "ssh-privilege", "password", "trust"]) {
      assert.equal(element(id).disabled, true, `${provider}: ${id}`);
    }
    element("scan").dispatch("click");
    element("ssh-form").dispatch("submit");
    await new Promise(resolve => setImmediate(resolve));
  }
  element("hosting-provider").value = "unrecognized-provider";
  element("hosting-provider").dispatch("change");
  assert.equal(element("scan").disabled, true);
  assert.equal(element("connect").disabled, true);
  assert.equal(element("hosting-alternative").hidden, false);
  element("scan").dispatch("click");
  element("ssh-form").dispatch("submit");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(path => path === "/api/ssh/fingerprint").length, 1);
  assert.equal(calls.filter(path => path === "/api/ssh/connect").length, 0);
  assert.equal(element("host").value, "my-existing-host.example");
  assert.equal(element("port").value, "2222");
  assert.equal(element("username").value, "custom-admin");
  assert.equal(element("ssh-authentication").value, "password");
  assert.equal(element("ssh-privilege").value, "sudo-n");
  assert.equal(element("password").value, "single-use");
  assert.equal(element("hosting-guide-link").getAttribute("href"), "/hosting");
  assert.equal(globalThis.document.body.dataset.operationBusy, "false");
});

for (const page of [
  { file: "app.js", end: "\nfunction resetVpsOwner", review: "/api/plan", apply: "/api/install" },
  { file: "assistant.js", end: "\nasync function loadNetworks", review: "/api/assistant/plan", apply: "/api/assistant/install" },
  { file: "supergrok-vps.js", end: "\nfunction selectedBoundary", review: "/api/vps/supergrok/plan", apply: "/api/vps/supergrok/apply", directBody: true },
  { file: "claude-vps.js", end: "\nfunction selectedBoundary", review: "/api/vps/claude/plan", apply: "/api/vps/claude/apply", directBody: true },
]) {
  test(`${page.file} rejects same-name target replacement before review/apply and during async review`, async t => {
    const element = browserFixture(t);
    const hostA = { ...identity, host: "a.example", username: "root", privilege: "root", loginUid: 0, scope: "vps" };
    const hostB = { ...hostA, host: "b.example", fingerprint: `SHA256:${"b".repeat(43)}`, generation: 2 };
    let current = hostA;
    let switchDuringReview = false;
    let rejected = 0;
    const calls = [];
    const fetch = async path => {
      if (path === "/api/ssh/connection") return { ok: true, json: async () => current };
      calls.push(path);
      if (path === "/api/ssh/connect") return { ok: true, json: async () => ({ connected: true, identity: current }) };
      if (path === page.review && switchDuringReview) current = hostB;
      return { ok: true, json: async () => ({ planId: "reviewed", containerName: "same-n8n", networkName: "same-network" }) };
    };
    globalThis.fetch = fetch;
    const sshSession = createCredentialSshGuard({ token: "fixture", onMismatch() { rejected++; } });
    const script = await readFile(`src/ui/${page.file}`, "utf8");
    const start = script.indexOf("async function api(");
    const end = script.indexOf(page.end, start);
    const api = runInNewContext(`${script.slice(start, end)}; api`, { token: "fixture", fetch, sshSession });
    const invoke = (path, body = {}) => api(path, page.directBody ? body : { method: "POST", body });
    const boundary = { containerName: "same-n8n", networkName: "same-network" };
    await invoke("/api/ssh/connect");
    await invoke("/api/discover");
    current = hostB;
    await assert.rejects(() => invoke(page.review, boundary), /authenticated VPS changed/u);
    assert.equal(calls.includes(page.review), false);
    await assert.rejects(() => invoke(page.apply, { ...boundary, planId: "old-plan", confirmed: true }), /authenticated VPS changed/u);
    assert.equal(calls.includes(page.apply), false);
    assert.equal(element("ssh-review-identity").textContent, "");
    assert.equal(rejected, 2);
    // Local OAuth does not require a remote identity, even after rejection.
    await invoke("/api/oauth/status");
    assert.equal(calls.at(-1), "/api/oauth/status");

    current = hostA;
    await invoke("/api/ssh/connect");
    switchDuringReview = true;
    await assert.rejects(() => invoke(page.review, boundary), /authenticated VPS changed/u);
    assert.equal(calls.filter(path => path === page.review).length, 1);
    assert.equal(element("ssh-review-identity").textContent, "");
    // A replacement is adopted only through a new explicit connection response.
    switchDuringReview = false;
    await invoke("/api/ssh/connect");
    const reviewed = await invoke(page.review, boundary);
    assert.equal(reviewed.planId, "reviewed");
    assert.match(element("ssh-review-identity").textContent, /root@b\.example/u);
  });
}

for (const failure of ["before install", "after install", "while polling", "while cancelling"]) {
  test(`VPS install with images handles an SSH identity failure ${failure}`, async t => {
    const element = browserFixture(t);
    const result = siwcInstallResult({ images: { state: "pending", pending: {
      userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/codex/device", expiresAt: "2026-10-08T12:15:00Z",
    } } });
    let unavailable = failure === "before install";
    const posts = [];
    globalThis.fetch = async (path, options) => {
      if (path === "/api/ssh/connection") {
        if (unavailable) throw new Error("SSH identity unavailable");
        return { ok: true, json: async () => rootSession };
      }
      if (path === "/api/ssh/host-report") return { ok: true, json: async () => null };
      posts.push([path, JSON.parse(options.body)]);
      unavailable = failure === "after install";
      return { ok: true, json: async () => result };
    };
    document.querySelector = () => null;
    element("install-success").classList = { toggle() {} };
    element("setup-other-routes").children = [];
    element("vps-siwc").querySelector = element;
    element("review-button").dataset = {};
    element("sidecar-ready-content").toggleAttribute = () => {};
    element("result-model-picker").append = () => {};
    const timers = new Set();
    const answers = [false, true];
    Object.assign(window, {
      setInterval() {}, clearInterval() {},
      setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); },
      confirm: () => answers.shift(),
    });

    // Run the page's guard, request helper and click handler together, without startup sign-in.
    const script = await readFile("src/ui/app.js", "utf8");
    const page = script.slice(script.indexOf("const token = readWizardSession()"), script.indexOf("initializeVpsWizard().catch"));
    const { state, sshSession, pollVpsOwnerImages, changeVpsOwnerImages } = runInNewContext(
      `${page}\n({ state, sshSession, pollVpsOwnerImages, changeVpsOwnerImages })`, {
        renderConnectRecipe() {}, bindHostingReadiness() {}, bindFingerprintHelper() {}, supportsServerHosting: () => true, showConnectFindings: () => null, clearConnectFindings() {}, renderNextStep() {},
        showInstallSuccess() {}, window, document, fetch, createCredentialSshGuard, sameSshIdentity, normalizeSiwcAccount, siwcErrorFromResponse,
        readWizardSession: () => "fixture", bindWizardNavigation() {}, initWizardTopbar() {}, flashCopied() {},
        bindSshAuthentication: () => ({ sync() {} }), markRejectedField: text => text,
        createSiwcControls: () => ({ selected: () => result.account }), createSiwcRecovery() {}, createSiwcRefresh() {}, accountUiState,
      });
    await sshSession.after("/api/ssh/connect", { identity: rootSession });
    Object.assign(state, { step: 4, planId: "reviewed", reviewedIdentity: rootSession });
    for (const id of ["install-confirm", "background-consent", "install-images-consent"]) element(id).checked = true;
    const button = element("install-button");
    await button.handlers.get("click")[0]({ currentTarget: button });

    if (failure === "before install") {
      assert.deepEqual(posts, []);
      assert.equal(state.step, 2);
      assert.match(element("global-message-text").textContent, /No installation request was sent/u);
      assert.equal(element("result-key").textContent, "");
      return;
    }
    unavailable = true;
    if (failure === "while polling") await pollVpsOwnerImages(state.vpsImagesGeneration);
    if (failure === "while cancelling") {
      const cancel = () => changeVpsOwnerImages("login-cancel", element("result-images-cancel"));
      await cancel();
      assert.equal(element("result-images-pending").hidden, false, "answering No keeps the pending code");
      await cancel();
      assert.deepEqual(answers, []);
    }
    assert.deepEqual(posts.map(([path]) => path), ["/api/install"]);
    assert.equal(posts[0][1].imagesConsent, true);
    assert.equal(state.step, 5, element("global-message-text").textContent);
    assert.equal(element("sidecar-ready-content").hidden, false);
    assert.equal(element("result-key").textContent, result.clientCredential);
    assert.ok(element("result-account").textContent.includes(result.account.label));
    assert.match(element("result-readiness").textContent, /model list was checked/u);
    assert.doesNotMatch(element("global-message-text").textContent, /No installation request was sent/u);
    assert.equal(element("result-images").hidden, false);
    assert.match(element("result-images-status").textContent, /SSH.*reconnect/iu);
    assert.equal(element("result-images-pending").hidden, true);
    assert.equal(timers.size, 0);
    assert.equal(sshSession.adoptedIdentity(), null);
  });
}

test("initial shared-session adoption happens once and preserves precise model-only guidance", async t => {
  const element = browserFixture(t);
  const rootA = { ...identity, host: "a.example", username: "root", privilege: "root", loginUid: 0, scope: "vps" };
  let current = rootA;
  globalThis.fetch = async () => ({ ok: true, json: async () => current });
  const guard = createCredentialSshGuard({ token: "fixture", onMismatch() {} });
  await guard.adoptCurrent();
  await guard.before("/api/discover");
  current = { ...rootA, host: "b.example", generation: 2 };
  await assert.rejects(() => guard.adoptCurrent(), /authenticated VPS changed/u);
  await assert.rejects(() => guard.adoptCurrent(), /authenticated VPS changed/u);
  await assert.rejects(() => guard.before("/api/plan"), /authenticated VPS changed/u);
  await guard.after("/api/ssh/connect", { identity: current });
  await guard.adoptCurrent();
  await guard.before("/api/plan");
  assert.match(element("ssh-review-identity").textContent, /root@b\.example/u);

  current = identity;
  const modelOnly = createCredentialSshGuard({ token: "fixture", onMismatch() {} });
  await assert.rejects(() => modelOnly.adoptCurrent(), /local-model-only/u);
  assert.match(element("ssh-session").textContent, /local-model-only/u);
  current = rootA;
  await assert.rejects(() => modelOnly.adoptCurrent(), /authenticated VPS changed/u);
});

test("late startup SSH probes cannot replace a newer connection decision", async t => {
  const element = browserFixture(t);
  const root = { ...identity, username: "root", privilege: "root", loginUid: 0, scope: "vps" };
  for (const startup of [
    { ok: true, json: async () => ({ connected: false }) },
    { ok: true, json: async () => ({ ...root, host: "former.example", generation: 1 }) },
  ]) {
    let release;
    globalThis.fetch = async path => path === "/api/ssh/connection"
      ? new Promise(resolve => { release = () => resolve(startup); })
      : { ok: true, json: async () => ({ agent: { status: "unavailable" } }) };
    let decision = 0;
    bindSshAuthentication({
      token: "fixture", trustId: "trust", onChange() {},
      shouldApplyConnectionStatus: () => decision === 0,
    });
    const guard = createCredentialSshGuard({
      token: "fixture", onMismatch() {}, onIdentityDecision() { decision++; },
    });
    await guard.after("/api/ssh/connect", { identity: { ...root, host: "new.example", generation: 2 } });
    release();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(element("ssh-session").textContent, /root@new\.example/u);
    assert.match(element("ssh-review-identity").textContent, /root@new\.example/u);
    assert.equal(guard.adoptedIdentity()?.host, "new.example");
    await guard.after("/api/disconnect", {});
    assert.equal(guard.adoptedIdentity(), null);
    element("ssh-session").textContent = "";
  }
});

test("the review shows the SSH host key once, in its own field when the page has one", async t => {
  const element = browserFixture(t);
  const root = { ...identity, username: "root", privilege: "root", loginUid: 0, scope: "vps" };
  const guard = createCredentialSshGuard({ token: "fixture", onMismatch() {} });
  await guard.after("/api/ssh/connect", { identity: root });
  assert.equal(element("ssh-review-fingerprint").textContent, root.fingerprint);
  assert.equal(element("ssh-review-identity").textContent.includes(root.fingerprint), false);
  assert.match(element("ssh-review-identity").textContent, /root@fixture\.example:22/u);
  assert.equal(element("ssh-session").textContent.includes(root.fingerprint), true);

  const byId = globalThis.document.getElementById;
  globalThis.document.getElementById = id => id === "ssh-review-fingerprint" ? null : byId(id);
  const other = createCredentialSshGuard({ token: "fixture", onMismatch() {} });
  await other.after("/api/ssh/connect", { identity: { ...root, generation: 2 } });
  assert.equal(element("ssh-review-identity").textContent.includes(root.fingerprint), true,
    "a review without a host-key field keeps the fingerprint on the server line");
  await other.after("/api/disconnect", {});
  assert.equal(element("ssh-review-identity").textContent, "");
});

test("guard-owned identity is unavailable after replacement and ended connection", async t => {
  const element = browserFixture(t);
  const root = { ...identity, username: "root", privilege: "root", loginUid: 0, scope: "vps" };
  let current = root;
  globalThis.fetch = async () => ({ ok: true, json: async () => current });
  const guard = createCredentialSshGuard({ token: "fixture", onMismatch() {} });
  assert.equal(guard.adoptedIdentity(), null);
  await guard.after("/api/ssh/connect", { identity: root });
  assert.equal(guard.adoptedIdentity()?.host, root.host);
  element("ssh-session").textContent = "No authenticated VPS session.";
  assert.equal(guard.adoptedIdentity()?.host, root.host);
  current = { ...root, host: "replacement.example", generation: 2 };
  await assert.rejects(() => guard.before("/api/plan"), /authenticated VPS changed/u);
  assert.equal(guard.adoptedIdentity(), null);
  await guard.after("/api/ssh/connect", { identity: current });
  await guard.after("/api/install", {});
  assert.equal(guard.adoptedIdentity(), null);
});

for (const page of [
  { file: "app.js", end: "\nfunction resetVpsOwner" },
  { file: "assistant.js", end: "\nasync function loadNetworks" },
  { file: "supergrok-vps.js", end: "\nfunction selectedBoundary", directBody: true },
  { file: "claude-vps.js", end: "\nfunction selectedBoundary", directBody: true },
  { file: "local-model-vps.js", end: '\nfor (const name of ["click"', directBody: true },
]) {
  test(`${page.file} keeps a failed call's status, code and unknown outcome for error help`, async () => {
    const script = await readFile(`src/ui/${page.file}`, "utf8");
    const start = script.indexOf("async function api(");
    const end = script.indexOf(page.end, start);
    assert.ok(start >= 0 && end > start);
    const api = runInNewContext(`${script.slice(start, end)}; api`, {
      token: "fixture", wizardApiError, siwcErrorFromResponse,
      sshSession: { async before() {}, async after() {}, async adoptCurrent() {} },
      fetch: async () => ({ ok: false, status: 504, json: async () => ({
        error: "The remote command timed out.", code: "vps_step_start", remoteOutcomeUnknown: true,
      }) }),
    });
    await assert.rejects(() => api("/api/discover", page.directBody ? {} : { method: "POST", body: {} }), (error) => {
      assert.equal(error.message, "The remote command timed out.");
      assert.equal(error.status, 504);
      assert.equal(error.code, "vps_step_start");
      assert.equal(error.remoteOutcomeUnknown, true);
      return true;
    });
  });
}

const hostFacts = { os: "Ubuntu 22.04.5 LTS", kernel: "5.15.0-140-generic", arch: "aarch64", dockerVersion: "29.5.2",
  composeVersion: "5.6.1", buildxVersion: null, memoryBytes: 8 * 1024 ** 3, cpus: 4, security: ["apparmor", "seccomp", "selinux"] };
const rootSession = { ...identity, username: "root", privilege: "root", loginUid: 0, scope: "vps" };

test("the host report is a one-line label and the warnings for this page's flow, problems first", () => {
  const report = buildVpsHostReport({ identity: rootSession, host: { ...hostFacts, arch: "riscv64" } });
  const grok = describeHostReport(report, "supergrok");
  assert.equal(grok.label, "Server check: CPU problem, 2 warnings");
  assert.equal(grok.facts, "Ubuntu 22.04.5 LTS, riscv64, Docker 29.5.2, Compose 5.6.1.");
  assert.deepEqual(grok.issues.map(({ level }) => level), ["fail", "warn", "warn"]);
  assert.match(grok.issues[0].text, /riscv64 CPU/u);
  // The ChatGPT bridge gets its own CPU warning and the SELinux warning, not Grok's refusal.
  const bridge = describeHostReport(report, "chatgpt");
  assert.equal(bridge.issues.some(({ level }) => level === "fail"), false);
  assert.doesNotMatch(bridge.label, /problem/u);
  assert.equal(bridge.issues.some(({ text }) => /SELinux/u.test(text)), true);
  assert.equal(grok.issues.some(({ text }) => /SELinux/u.test(text)), false);

  const clean = describeHostReport(buildVpsHostReport({ identity: rootSession,
    host: { ...hostFacts, os: "Ubuntu 24.04.4 LTS", arch: "x86_64", buildxVersion: "0.38.1", security: ["apparmor"] } }), "claude");
  assert.equal(clean.label, "Server check: no warnings");
  assert.deepEqual(clean.issues, []);

  // A sudo session fails the root-only pages. The closed row names every failed check once.
  const sudo = describeHostReport(buildVpsHostReport({ identity, host: { ...hostFacts, arch: "riscv64" } }), "claude");
  assert.match(sudo.label, /^Server check: Sign-in and CPU problems, \d warnings$/u);

  // A connection without facts still reports, and anything that is not a report is not shown.
  assert.equal(describeHostReport(buildVpsHostReport({ identity: rootSession }), "claude").facts, "Server facts are unavailable.");
  assert.equal(describeHostReport({ host: hostFacts }, "claude"), null);
  assert.equal(describeHostReport(null, "claude"), null);
  // Text that is not a short string never reaches the page, and an unknown check gets a plain name.
  const odd = describeHostReport({ host: { os: { toString: () => "x" }, arch: "x".repeat(81) },
    rows: [{ level: "warn", text: "x".repeat(241), flows: [] }, { level: "warn", text: 5, flows: [] }, { id: "__proto__", level: "fail", text: "Kept.", flows: "all" }] }, "claude");
  assert.equal(odd.label, "Server check: Server problem");
  assert.equal(odd.facts, "Server facts are unavailable.");
});

test("the SSH guard shows the host report closed, for its selection, and clears it when the session ends", async t => {
  browserFixture(t);
  const node = (extra = {}) => ({
    textContent: "", className: "", children: [], attributes: new Map(),
    append(...children) { this.children.push(...children); },
    prepend(child) { this.children.unshift(child); child.parent = this; },
    remove() { this.parent.children = this.parent.children.filter(item => item !== this); },
    setAttribute(name, value) { this.attributes.set(name, value); },
    ...extra,
  });
  // A row of its own starts hidden. A step's own disclosure starts visible with its summary and text.
  const box = (hidden, label, ...text) => {
    const summary = node({ textContent: label });
    const body = node();
    body.children.push(...text);
    return { hidden, open: false, summary, body, dataset: {}, querySelector: selector => selector === "summary" ? summary : body };
  };
  const own = box(true, "Server check");
  const shared = box(false, "About the server check", "static text");
  const boxes = [own, shared];
  globalThis.document.querySelectorAll = selector => selector === "[data-host-report]" ? boxes : [];
  globalThis.document.createElement = () => node();
  const reads = [];
  let report = buildVpsHostReport({ identity: rootSession, host: hostFacts });
  globalThis.fetch = async path => {
    if (path.startsWith("/api/ssh/host-report")) {
      reads.push(path);
      return { ok: true, json: async () => report };
    }
    return { ok: true, json: async () => rootSession };
  };
  const selection = { flow: "claude", container: "", network: "" };
  const guard = createCredentialSshGuard({ token: "fixture", onMismatch() {}, hostReport: () => selection });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  guard.refreshHostReport();
  assert.deepEqual(reads, [], "no report is read before a connection is verified");

  await guard.after("/api/ssh/connect", { identity: rootSession });
  await settle();
  assert.deepEqual(reads, ["/api/ssh/host-report"]);
  for (const item of boxes) {
    assert.equal(item.hidden, false);
    assert.equal(item.open, false, "the report never opens by itself");
    assert.equal(item.summary.textContent, "Server check: 4 warnings");
    assert.equal(item.dataset.level, "warn", "a warning-only report gets the warning tone");
    const region = item.body.children[0];
    assert.equal(region.attributes.get("role"), "region");
    const [facts, list, note] = region.children;
    assert.equal(facts.textContent, "Ubuntu 22.04.5 LTS, aarch64, Docker 29.5.2, Compose 5.6.1.");
    assert.equal(list.children.length, 4);
    assert.ok(list.children.every(entry => entry.textContent.startsWith("Warning: ")));
    assert.match(note.textContent, /only repeats what Docker reported/u);
  }
  assert.deepEqual(shared.body.children.slice(1), ["static text"], "the step's own text stays under the report");

  // A worker can have no selectable network. Its warning still belongs in the report.
  selection.container = "worker";
  const workerReport = buildVpsHostReport({ identity: rootSession, containerName: selection.container,
    networks: { networks: [], probe: { schema: 1, topology: { selectedRole: "worker" }, n8n: { version: "2.40.7" } } } });
  const fetched = globalThis.fetch;
  globalThis.fetch = async path => path === "/api/ssh/host-report?container=worker"
    ? { ok: true, json: async () => workerReport } : fetched(path);
  guard.refreshHostReport();
  await settle();
  const worker = workerReport.rows.find(row => row.code === "n8n_selected_is_worker");
  assert.ok(own.body.children[0].children.some(group => group.children.some(entry => entry.textContent.includes(worker.text))));
  globalThis.fetch = fetched;

  // The selected n8n and network are sent, so the server can add the network row.
  Object.assign(selection, { container: "n8n", network: "n8n_default" });
  report = buildVpsHostReport({ identity: rootSession, host: { ...hostFacts, os: "Ubuntu 24.04.4 LTS", arch: "x86_64", security: [] } });
  own.open = true;
  guard.refreshHostReport();
  await settle();
  assert.equal(reads.at(-1), "/api/ssh/host-report?container=n8n&network=n8n_default");
  assert.equal(own.summary.textContent, "Server check: 1 warning");
  assert.equal(own.open, true, "a report the person opened stays open when it changes");
  assert.equal(own.body.children.length, 1, "the earlier details are replaced");

  // From here each report read waits until the test answers it, so it can finish after the session ends.
  const held = [];
  globalThis.fetch = async path => path.startsWith("/api/ssh/host-report")
    ? new Promise(resolve => held.push(value => resolve({ ok: true, json: async () => value })))
    : { ok: true, json: async () => rootSession };
  const answer = async (index, value) => { held[index](value); await settle(); };
  const earlier = buildVpsHostReport({ identity: rootSession, host: hostFacts });
  guard.refreshHostReport();

  await guard.after("/api/disconnect", {});
  assert.equal(own.hidden, true);
  assert.equal(own.open, false);
  assert.equal(own.body.children.length, 0);
  assert.equal(shared.hidden, false);
  assert.equal(shared.summary.textContent, "About the server check");
  for (const item of boxes) assert.equal(item.dataset.level, undefined, "a cleared report drops its tone");
  assert.deepEqual(shared.body.children, ["static text"]);
  // The read started before the disconnect answers now and is not shown.
  await answer(0, earlier);
  assert.equal(own.hidden, true);
  assert.equal(own.body.children.length, 0);
  assert.equal(shared.summary.textContent, "About the server check");
  assert.deepEqual(shared.body.children, ["static text"]);

  // A read from an earlier session that answers last never replaces the next session's report.
  await guard.after("/api/ssh/connect", { identity: rootSession });
  await answer(1, report);
  guard.refreshHostReport();
  await guard.after("/api/disconnect", {});
  await guard.after("/api/ssh/connect", { identity: rootSession });
  await answer(3, report);
  await answer(2, earlier);
  assert.equal(own.hidden, false);
  assert.equal(own.summary.textContent, "Server check: 1 warning");
  assert.equal(own.body.children[0].children[0].textContent, "Ubuntu 24.04.4 LTS, x86_64, Docker 29.5.2, Compose 5.6.1.");

  // A report that cannot be read is simply not shown.
  globalThis.fetch = async path => path.startsWith("/api/ssh/host-report")
    ? { ok: false, status: 400, json: async () => ({ error: "The host report selection is invalid." }) }
    : { ok: true, json: async () => rootSession };
  guard.refreshHostReport();
  await settle();
  assert.equal(own.hidden, true);
  renderHostReport(report, "claude");
  assert.equal(own.hidden, false);
  // A failed check outranks its warnings; a report without issues passes.
  renderHostReport(buildVpsHostReport({ identity: rootSession, host: { ...hostFacts, arch: "riscv64" } }), "supergrok");
  assert.equal(own.dataset.level, "fail");
  renderHostReport(buildVpsHostReport({ identity: rootSession,
    host: { ...hostFacts, os: "Ubuntu 24.04.4 LTS", arch: "x86_64", buildxVersion: "0.38.1", security: ["apparmor"] } }), "claude");
  assert.equal(own.dataset.level, "pass");
  clearHostReport();
  assert.equal(own.hidden, true);
  assert.equal(own.dataset.level, undefined);
});
