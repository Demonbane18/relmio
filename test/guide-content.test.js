import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { GUIDE_ERRORS } from "../src/ui/guide/errors.js";
import { CONNECT_CODES } from "../src/domain/connect-codes.js";
import { createSidecarHandler } from "../src/gateway/openai-oauth-sidecar.mjs";
import { readCodexImagesCliResult } from "../src/domain/codex-images.js";
import { currentTip, lookupError, tipDone, visitOutcome } from "../src/ui/guide.js";
import { publishConnectFacts, wizardApiError } from "../src/ui/session.js";
import { parseAdministrativeProbe, parseLoginUid } from "../src/infrastructure/ssh-administration.js";
import { connectVerified, formatSha256Fingerprint } from "../src/infrastructure/ssh.js";
import { requireSupportedVpsCpu, VPS_OPERATION_LOCKS, createVpsLockCommand, createVpsBuildStateCommand,
  cleanupVpsBuildStateCommand, releaseVpsLockCommand } from "../src/domain/vps-build-state.js";
import { assertVpsNetworkSupported } from "../src/domain/vps-network.js";
import { PRECHECK_COMMAND, SHARED_ROOT_COMMAND, SHARED_ROOT_TIGHTEN_COMMAND } from "../src/domain/safety.js";
import { withVpsOperationLock } from "../src/services/vps-operation-lock.js";
import { unverifiedLocalLock } from "../src/services/local-integration-lifecycle-lock.js";
import { installVpsSuperGrok, reviewVpsSuperGrok } from "../src/services/vps-supergrok.js";
import { installVpsLocalModel, reviewVpsLocalModel } from "../src/services/vps-local-model.js";
import { chatgpt, chatgptAccount, dashboard, installed, installResult, n8nFound, openLocal, planFor } from "./helpers/local-page.js";
import { openRoute } from "./helpers/route-page.js";
import { openVps } from "./helpers/vps-page.js";

const PAGES = {
  vps: "index.html",
  local: "local.html",
  assistant: "assistant.html",
  "supergrok-vps": "supergrok-vps.html",
  "claude-vps": "claude-vps.html",
  "local-model-vps": "local-model-vps.html",
  hosting: "hosting.html",
};
const ACTIONS = new Set(["type", "press", "choose", "check", "read", "wait"]);
const DONE = /^(filled|checked|clicked|changed|manual|(visible|hidden):(.+))$/u;
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const TAG = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/giu;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu;

// Builds a flat element list with parent links; enough for id/class/attribute/descendant selectors.
function parseHtml(html) {
  const root = { tag: "#root", attrs: new Map(), parent: null };
  const elements = [];
  let current = root;
  for (const [token, closing, rawTag, rawAttrs = ""] of html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/giu, "").matchAll(TAG)) {
    if (!rawTag) continue;
    const tag = rawTag.toLowerCase();
    if (closing) {
      let node = current;
      while (node !== root && node.tag !== tag) node = node.parent;
      if (node !== root) current = node.parent;
      continue;
    }
    const attrs = new Map();
    for (const [, name, double, single, bare] of rawAttrs.matchAll(ATTR)) attrs.set(name.toLowerCase(), double ?? single ?? bare ?? "");
    const element = { tag, attrs, parent: current };
    elements.push(element);
    if (!VOID.has(tag) && !token.endsWith("/>")) current = element;
  }
  return elements;
}

// Supports compound selectors (tag, #id, .class, [attr], [attr=value], :not([attr])) joined by
// descendant spaces. Anything else throws, so content stays within selectors this test can verify.
function parseCompound(text) {
  const parts = { tag: null, checks: [] };
  const pattern = /^([a-z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([\w-]+)))?\]|:not\(\[([\w-]+)\]\)/iuy;
  let index = 0;
  while (index < text.length) {
    pattern.lastIndex = index;
    const match = pattern.exec(text);
    if (!match || match[0] === "") throw new Error(`Unsupported selector: ${text}`);
    const [, tag, id, className, attr, double, single, bare, absent] = match;
    if (tag) {
      if (index !== 0) throw new Error(`Unsupported selector: ${text}`);
      parts.tag = tag.toLowerCase();
    } else if (id) parts.checks.push((element) => element.attrs.get("id") === id);
    else if (className) parts.checks.push((element) => (element.attrs.get("class") ?? "").split(/\s+/u).includes(className));
    else if (absent) parts.checks.push((element) => !element.attrs.has(absent));
    else {
      const value = double ?? single ?? bare;
      parts.checks.push((element) => element.attrs.has(attr) && (value === undefined || element.attrs.get(attr) === value));
    }
    index = pattern.lastIndex;
  }
  return (element) => (!parts.tag || element.tag === parts.tag) && parts.checks.every((check) => check(element));
}

function matches(elements, selector) {
  if (selector.includes(",")) return selector.split(",").some(part => matches(elements, part.trim()));
  // A tip outside the result panel can depend on a state elsewhere in the document.
  const unless = /^:root:not\(:has\(([^()]+)\)\)\s+(.+)$/u.exec(selector);
  if (unless) return !matches(elements, unless[1]) && matches(elements, unless[2]);
  const compounds = selector.trim().split(/\s+/u).map(parseCompound);
  const last = compounds.pop();
  return elements.some((element) => {
    if (!last(element)) return false;
    let ancestor = element.parent;
    for (let index = compounds.length - 1; index >= 0; index -= 1) {
      while (ancestor && !(ancestor.tag !== "#root" && compounds[index](ancestor))) ancestor = ancestor.parent;
      if (!ancestor) return false;
      ancestor = ancestor.parent;
    }
    return true;
  });
}

function strings(value, path = "") {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((item, index) => strings(item, `${path}[${index}]`));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, item]) => strings(item, `${path}.${key}`));
  return [];
}

const words = (text) => text.trim().split(/\s+/u).length;
const sentences = (text) => (text.match(/[.?](?=\s|$)/gu) ?? []).length;
const html = Object.fromEntries(await Promise.all(Object.entries(PAGES).map(async ([page, file]) =>
  [page, await readFile(new URL(`../src/ui/${file}`, import.meta.url), "utf8")])));
const pages = Object.fromEntries(Object.entries(html).map(([page, markup]) => [page, parseHtml(markup)]));
const guides = Object.fromEntries(await Promise.all(Object.keys(PAGES).map(async (page) =>
  [page, (await import(`../src/ui/guide/content-${page}.js`)).GUIDE])));

function assertSelector(page, selector, where, rendered = [pages[page]]) {
  assert.equal(typeof selector, "string", `${where} needs a selector`);
  assert.ok(rendered.some(elements => matches(elements, selector)), `${where}: "${selector}" matches nothing in ${PAGES[page]}`);
}

function assertEntry(entry, where) {
  assert.ok(entry.title?.trim() && words(entry.title) <= 8, `${where} title`);
  assert.ok(entry.say?.trim() && sentences(entry.say) >= 1 && sentences(entry.say) <= 3, `${where} say`);
  assert.ok(Array.isArray(entry.steps) && entry.steps.length > 0 && entry.steps.every((step) => step.trim()), `${where} steps`);
  for (const [page, selector] of Object.entries(entry.targets ?? {})) {
    assert.ok(Object.hasOwn(PAGES, page), `${where} targets unknown page ${page}`);
    assertSelector(page, selector, `${where}.targets.${page}`);
  }
}

// Each tip that reads a connect fact from <body> gets a copy of its page with
// that fact published by the pages' own publishConnectFacts, so a tip can only
// use a value a page can publish.
const FACT_ATTRIBUTES = { "data-guide-connect": "connect", "data-guide-n8n-line": "n8nLine", "data-guide-recipe": "recipe",
  "data-guide-platform": "platform", "data-guide-queue": "queue", "data-guide-hosting": "hosting" };
const FACT_EXAMPLES = { connect: "n8n_main_auto_selected", n8nLine: "unknown", recipe: "openai-credential", platform: "unknown",
  queue: "single", hosting: "hostinger" };
function factStates(page, guide) {
  return guide.chapters.flatMap((chapter) => chapter.tips).flatMap((tip) => {
    const facts = {};
    for (const [, name, value] of tip.target.matchAll(/body\[(data-guide-[a-z0-9-]+)(?:=([\w-]+))?\]/gu)) {
      assert.ok(FACT_ATTRIBUTES[name], `${page}/${tip.id} reads an unknown fact ${name}`);
      facts[FACT_ATTRIBUTES[name]] = value ?? FACT_EXAMPLES[FACT_ATTRIBUTES[name]];
    }
    if (!Object.keys(facts).length) return [];
    const copies = new Map(pages[page].map((node) => [node, { tag: node.tag, attrs: new Map(node.attrs), parent: null }]));
    for (const [node, copy] of copies) copy.parent = copies.get(node.parent) ?? node.parent;
    const elements = [...copies.values()];
    const body = elements.find((node) => node.tag === "body");
    const attribute = (key) => `data-${key.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)}`;
    publishConnectFacts(facts, { dataset: new Proxy({}, {
      set: (_, key, value) => { body.attrs.set(attribute(key), String(value)); return true; },
      deleteProperty: (_, key) => body.attrs.delete(attribute(key)) || true,
    }) });
    return [elements];
  });
}

for (const [page, guide] of Object.entries(guides)) {
  test(`${page} guide points only at elements in ${PAGES[page]}`, async () => {
    const live = { local: localGuideStates, vps: vpsGuideStates, "claude-vps": claudeGuideStates, "supergrok-vps": grokGuideStates }[page];
    const rendered = [pages[page], ...await live?.() ?? [], ...factStates(page, guide)];
    assert.equal(guide.page, page);
    assert.ok(guide.title.trim() && guide.intro.trim());
    const body = pages[page].find((element) => element.tag === "body");
    if (body.attrs.has("data-guide-page")) assert.equal(body.attrs.get("data-guide-page"), page);
    assert.ok(guide.chapters.length > 0);
    const chapterIds = new Set();
    const tipIds = new Set();
    for (const chapter of guide.chapters) {
      const where = `${page}/${chapter.id}`;
      assert.match(chapter.id, /^[a-z0-9-]+$/u, where);
      assert.ok(!chapterIds.has(chapter.id), `${where} repeats a chapter id`);
      chapterIds.add(chapter.id);
      assert.ok(words(chapter.label) >= 2 && words(chapter.label) <= 5, `${where} label needs 2 to 5 words`);
      assert.ok(chapter.badge?.trim(), `${where} badge`);
      assertSelector(page, chapter.panel, `${where} panel`, rendered);
      assert.ok(chapter.tips.length > 0, `${where} has no tips`);
      for (const tip of chapter.tips) {
        const tipWhere = `${where}/${tip.id}`;
        assert.match(tip.id, /^[a-z0-9-]+$/u, tipWhere);
        assert.ok(!tipIds.has(tip.id), `${tipWhere} repeats a tip id`);
        tipIds.add(tip.id);
        assertSelector(page, tip.target, `${tipWhere} target`, rendered);
        assert.ok(ACTIONS.has(tip.action), `${tipWhere} action`);
        assert.ok(tip.title.trim() && words(tip.title) <= 6, `${tipWhere} title needs at most 6 words`);
        assert.ok(sentences(tip.say) >= 1 && sentences(tip.say) <= 3, `${tipWhere} say needs 1 to 3 sentences`);
        for (const key of ["example", "find"]) {
          if (key in tip) assert.ok(typeof tip[key] === "string" && tip[key].trim(), `${tipWhere} ${key}`);
        }
        const done = DONE.exec(tip.done);
        assert.ok(done, `${tipWhere} done`);
        if (done[3]) assertSelector(page, done[3], `${tipWhere} done`, rendered);
      }
    }
    // At most one press installs; when it succeeds and the last chapter shows, the mascot hops once.
    const installs = guide.chapters.flatMap((chapter) => chapter.tips.filter((tip) => "installs" in tip));
    assert.ok(installs.length <= 1, `${page} marks more than one install press`);
    for (const tip of installs) assert.deepEqual([tip.installs, tip.action, tip.done], [true, "press", "clicked"], `${page}/${tip.id}`);
    assert.equal(installs.length, page === "local" ? 1 : 0, `${page}: server routes celebrate only a verified install result`);
    assert.ok(guide.finish.title.trim() && guide.finish.say.trim());
    assert.ok(guide.finish.next.length > 0 && guide.finish.next.every((step) => step.trim()));
    const { held } = guide.finish;
    if (held) {
      assertSelector(page, held.when, `${page} finish.held when`, rendered);
      assert.ok(held.title.trim() && held.say.trim() && held.next.length > 0 && held.next.every((step) => step.trim()));
    }
  });
}

// The codes the server and the local page set on a typed refusal: the
// connection probe's exit codes 70 to 79 and its other refusals, the sign-in
// refusals, the operation lock, the network check, the install steps, the
// unsupported CPU and the unconfirmed local install.
const TYPED_REFUSALS = [
  "vps_prereq_linux", "vps_prereq_uid", "vps_prereq_tools", "vps_prereq_docker_dir", "vps_prereq_docker_cli",
  "vps_prereq_docker_context", "vps_prereq_docker_engine", "vps_prereq_compose", "vps_prereq_builder_config",
  "vps_prereq_default_builder", "vps_prereq_rootless", "vps_prereq_probe",
  "ssh_root_login_disabled", "ssh_auth_refused", "ssh_not_root", "vps_operation_lock", "vps_network_unsupported",
  "vps_step_compose_config", "vps_step_build", "vps_step_start", "vps_step_image_check", "vps_host_unsupported_cpu",
  "install_unconfirmed", "RELMIO_LOCK_UNVERIFIED",
];
// The same rules hold for every connection and discovery outcome in the shared code table.
const ONE_SENTENCE_CODES = [...new Set([...TYPED_REFUSALS, ...Object.keys(CONNECT_CODES)])];
// Codes that reach the wizard from installers, sign-in and the companion endpoints.
const RUNTIME_CODES = [
  "access_denied", "siwc_lock_deadline", "owner_status_unavailable", "model_check_failed",
  "subscription_sharing_usage_unavailable", "subscription_sharing_user_unavailable",
  "invalid_command", "invalid_configuration", "store_unsafe", "store_busy", "discovery_failed",
  "images_off", "images_reauthorize", "images_unavailable", "images_login_failed", "images_device_login_disabled", "images_failed",
  "vps_sidecar_unknown", "LOCAL_N8N_LIFECYCLE_LOCK_RELEASE", "LOCAL_N8N_STACK_RETRYABLE_STARTUP", "invalid_client", "invalid_grant",
  "unauthorized", "forbidden", "host_rejected", "origin_rejected", "busy", "not_found", "body_too_large", "body_limit",
  "content_type_required", "content_type", "stream_required", "invalid_json", "invalid_request", "invalid_tool_history",
  "unknown_model", "model_not_found", "model_unavailable", "unsupported_parameter", "bad_request", "stopping", "timeout",
  "request_timeout", "stream_interrupted", "turn_interrupted", "upstream_failed", "invalid_upstream", "provider_error",
  "provider_quota", "login_required", "billing_required", "runtime_mismatch", "unexpected_tools", "cleanup_failed",
  "launch_config_invalid", "runtime_unqualified", "unsafe_runtime_path", "binary_pin_mismatch", "account_locked",
  "runtime_changed", "launch_cancelled", "launch_failed",
];

test("error help covers every recovery code and the codes pages branch on", async () => {
  const server = await readFile(new URL("../src/web/server.js", import.meta.url), "utf8");
  const set = /const SIWC_RECOVERY = new Set\(\[([^\]]+)\]\)/u.exec(server);
  assert.ok(set, "SIWC_RECOVERY not found in server.js");
  const recovery = [...set[1].matchAll(/"([^"]+)"/gu)].map(([, code]) => code);
  assert.ok(recovery.length >= 9);
  for (const code of recovery) assertEntry(GUIDE_ERRORS.recovery[code] ?? {}, `recovery.${code}`);
  for (const [code, entry] of Object.entries(GUIDE_ERRORS.recovery)) {
    assert.ok(recovery.includes(code), `recovery.${code} is not in SIWC_RECOVERY`);
    assertEntry(entry, `recovery.${code}`);
  }
  const required = [
    "ssh_identity_review_required", "subscription_sharing_usage_limit_exceeded",
    "retryBlocked", "remoteOutcomeUnknown", "managedPartialStack",
    "usage_limit", "reauthorize", "probe_rejected", "checks_off", "time_limit", "lease_unavailable",
    "catalog_unavailable", "registration_unavailable",
    // /api/plan refuses a second VPS install with vps_sidecar_<state>.
    "vps_sidecar_owned", "vps_sidecar_updating", "vps_sidecar_staged", "vps_sidecar_partial",
    ...TYPED_REFUSALS,
    ...RUNTIME_CODES,
  ];
  const acquisition = await readFile(new URL("../src/local-model/acquisition.mjs", import.meta.url), "utf8");
  const modelErrors = /const ERROR_CODES = new Set\(\[([^\]]+)\]\)/u.exec(acquisition);
  assert.ok(modelErrors, "ERROR_CODES not found in acquisition.mjs");
  required.push(...[...modelErrors[1].matchAll(/"([^"]+)"/gu)].map(([, code]) => code));
  for (const code of required) assert.ok(GUIDE_ERRORS.codes[code], `codes.${code} is missing`);
  for (const [code, entry] of Object.entries(GUIDE_ERRORS.codes)) assertEntry(entry, `codes.${code}`);
  for (const status of ["400", "401", "403", "404", "409", "429", "500", "502", "503"]) {
    assert.ok(GUIDE_ERRORS.status[status], `status.${status} is missing`);
  }
  for (const [status, entry] of Object.entries(GUIDE_ERRORS.status)) assertEntry(entry, `status.${status}`);
  assertEntry(GUIDE_ERRORS.fallback, "fallback");
});

test("every typed refusal has one entry: a title, one sentence and at most three steps", async () => {
  const troubleshooting = await readFile(new URL("../docs/troubleshooting.md", import.meta.url), "utf8");
  for (const code of ONE_SENTENCE_CODES) {
    const entry = GUIDE_ERRORS.codes[code];
    assert.ok(entry, `codes.${code} is missing`);
    assert.ok(entry.title?.trim(), `codes.${code} has a title`);
    assert.equal(sentences(entry.say), 1, `codes.${code} says one sentence`);
    assert.ok(entry.steps.length >= 1 && entry.steps.length <= 3, `codes.${code} has at most three steps`);
    assert.ok(troubleshooting.includes(`\`${code}\``), `codes.${code} needs a troubleshooting source row`);
  }

  // The facts the entries must carry.
  const steps = (code) => GUIDE_ERRORS.codes[code].steps.join(" ");
  assert.ok(steps("vps_prereq_docker_dir_missing").includes("sudo install -d -o root -g root -m 0755 /docker"));
  assert.match(GUIDE_ERRORS.codes.vps_prereq_docker_dir_missing.say, /does not create that folder/u);
  for (const code of ["ssh_root_login_disabled", "ssh_auth_refused", "ssh_not_root"]) {
    assert.match(steps(code), /ChatGPT, Assistant, SuperGrok and Claude setups need a direct root sign-in/u, code);
    assert.match(steps(code), /Only the Local model setup also accepts another account, with passwordless sudo -n/u, code);
    assert.match(steps(code), /Relmio never asks anyone to turn on root or password sign-in/u, code);
  }
  assert.match(steps("vps_operation_lock"), /Leave the lock files alone/u);
  assert.equal(GUIDE_ERRORS.codes.install_unconfirmed.targets.local, "#setup-back-to-dashboard");
  assert.equal(GUIDE_ERRORS.codes.ssh_identity_review_required.targets["claude-vps"], "#scan-button");
  assert.equal(GUIDE_ERRORS.codes.NO_RUNNING_N8N, undefined, "the code never reaches the guide");
});


test("Claude help points at the one-time key first and never nudges replacement or renewal", () => {
  const tips = (page) => guides[page].chapters.flatMap((chapter) => chapter.tips);
  const index = (page, id) => tips(page).findIndex((tip) => tip.id === id);
  // The key is shown once, so its tip comes before the terminal sign-in and only while a key was just issued.
  for (const [page, key, terminal] of [["claude-vps", "key", "command"], ["local", "claude-key", "claude-terminal"]]) {
    assert.ok(index(page, key) >= 0 && index(page, key) < index(page, terminal), `${page}: the key tip comes first`);
    assert.match(tips(page)[index(page, key)].target, /\[data-guide-state=fresh\]$/u, page);
  }
  const vps = Object.fromEntries(tips("claude-vps").map((tip) => [tip.id, tip]));
  for (const id of ["replace-key", "renew", "sign-out", "remove"]) assert.deepEqual([vps[id].action, vps[id].done], ["read", "manual"], id);
  assert.equal(vps["approval-expired"].target, "#approval-expiry[data-guide-state=expired]");
  assert.match(vps["approval-expired"].say, /Renew approval/u);
  assert.match(vps["approval-expired"].say, /renewal does not clear that lock/u);
  // Every step that can run an operation has its wait tip.
  for (const chapter of guides["claude-vps"].chapters) {
    assert.ok(chapter.tips.some((tip) => tip.action === "wait" && tip.target === "#operation-progress"), `claude-vps/${chapter.id} wait tip`);
  }
  // A retained login also retains its account lock; replacement is not lock recovery.
  const local = Object.fromEntries(tips("local").map((tip) => [tip.id, tip]));
  assert.match(local["claude-restarting"].target, /\[data-guide-state=not-running\]$/u);
  for (const tip of [vps["not-running"], local["claude-restarting"]]) {
    assert.match(tip.say, /account_locked/u);
    assert.match(tip.say, /every process or container using that account has stopped/u);
    assert.match(tip.find, /lock intact/u);
  }
  assert.match(vps["replace-key"].say, /does not clear an account lock/u);
  assert.match(local["claude-keep-login"].say, /does not repair a stranded lock/u);
  assert.equal(local["claude-check"].done, "visible:#claude-auth-status[data-guide-state=ready]");
});

test("guide copy follows the brand voice and uses documentation-safe values", () => {
  for (const [name, value] of [...Object.entries(guides), ["errors", GUIDE_ERRORS]]) {
    for (const [path, text] of strings(value)) {
      assert.doesNotMatch(text, /[!\u2013\u2014]|\p{Extended_Pictographic}/u, `${name}${path} has an exclamation mark, dash or emoji`);
      for (const [address] of text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/gu)) {
        assert.ok(address.startsWith("203.0.113.") || address === "127.0.0.1", `${name}${path} uses a real-looking address ${address}`);
      }
    }
  }
});

test("selector checks catch a renamed element", () => {
  assert.ok(matches(pages.vps, "#vps-form #host"));
  assert.ok(!matches(pages.vps, "#vps-form #hots"));
  assert.ok(matches(pages["supergrok-vps"], "#sign-in-panel [data-action=sign-in]"));
  assert.ok(!matches(pages["supergrok-vps"], "#ssh-panel [data-action=sign-in]"));
  assert.throws(() => matches(pages.vps, "#host:focus"), /Unsupported selector/u);
  assert.ok(matches(pages.vps, "#missing, #vps-form #host"));
  assert.ok(!matches(pages.vps, "#missing, #vps-form #hots"));
});

test("connect facts reach the guide only as values from their closed lists", () => {
  const body = { dataset: {} };
  publishConnectFacts({ connect: "n8n_queue_worker_off_network", n8nLine: "2.50", recipe: "openai-credential",
    platform: "coolify", queue: "queue-split", hosting: "hostinger" }, body);
  assert.deepEqual({ ...body.dataset }, { guideConnect: "n8n_queue_worker_off_network", guideN8nLine: "2.50",
    guideRecipe: "openai-credential", guidePlatform: "coolify", guideQueue: "queue-split", guideHosting: "hostinger" });
  // Names, hosts, versions, paths and other free text are dropped, and a dropped
  // value also clears the fact it would have replaced.
  publishConnectFacts({ connect: "n8n-n8n-1", n8nLine: "2.50.9", recipe: "<b>key</b>", platform: "/docker/n8n",
    queue: 3, hosting: "__proto__" }, body);
  assert.deepEqual({ ...body.dataset }, {});
  // Only the facts named change; null clears one, and unknown keys are ignored.
  publishConnectFacts({ queue: "single", hosting: "aws" }, body);
  publishConnectFacts({ queue: null, host: "203.0.113.10", toString: "x" }, body);
  assert.deepEqual({ ...body.dataset }, { guideHosting: "aws" });
  // Every code a page can publish has a Help entry.
  for (const code of Object.keys(CONNECT_CODES)) {
    const facts = { dataset: {} };
    publishConnectFacts({ connect: code }, facts);
    assert.equal(facts.dataset.guideConnect, code);
    assert.ok(GUIDE_ERRORS.codes[code], `${code} has a Help entry`);
  }
  for (const code of ["constructor", "hasOwnProperty", "NO_RUNNING_N8N"]) {
    publishConnectFacts({ connect: code }, body);
    assert.equal(body.dataset.guideConnect, undefined, code);
  }
});

const guideTip = (page, id) => guides[page].chapters.flatMap(chapter => chapter.tips).find(tip => tip.id === id);
// The VPS page as it renders when the install result holds the one-time key.
function heldVps() {
  const copies = new Map(pages.vps.map((node) => [node, { tag: node.tag, attrs: new Map(node.attrs), parent: null }]));
  for (const [node, copy] of copies) copy.parent = copies.get(node.parent) ?? node.parent;
  const held = [...copies.values()];
  held.find((node) => node.attrs.get("id") === "sidecar-ready-content").attrs.set("data-key-held", "");
  return held;
}

test("a held VPS key swaps the n8n setup tips and the finish for the review steps", () => {
  const ids = ["model", "http-recipe", "usage-limit", "key", "key-held", "credential", "responses", "test", "another"];
  const held = heldVps();
  const visit = (elements) => {
    // Every press and reading is done, as after copying the key.
    const probe = { shown: (selector) => matches(elements, selector), marked: () => true, filled: () => true, checked: () => true };
    const seen = ids.map((id) => guideTip("vps", id)).filter((tip) => probe.shown(tip.target));
    const current = currentTip(seen, probe);
    return { ids: seen.map((tip) => tip.id), current, ...visitOutcome(seen, (tip) => tipDone(tip, probe), { last: true, current }) };
  };
  assert.deepEqual(visit(pages.vps), { ids: ["model", "http-recipe", "usage-limit", "key", "credential", "responses", "test", "another"],
    current: -1, badge: true, finished: true });
  assert.deepEqual(visit(held), { ids: ["key", "key-held"], current: 1, badge: false, finished: false },
    "a held result stays on the review tip and never earns the n8n badge");
  const { when } = guides.vps.finish.held;
  assert.equal(matches(pages.vps, when), false);
  assert.equal(matches(held, when), true, "the finish panel's next steps switch to the review steps");
});

const expiresAt = "2026-11-17T03:02:51.040Z";
// What the guide sees on a live page. It offers a tip while its control is on screen and not done.
const guideProbe = ({ document }) => ({
  shown: (selector) => document.querySelectorAll(selector).some((node) => node.checkVisibility()), marked: () => false,
});
const offered = (live, page, id) => currentTip([guideTip(page, id)], guideProbe(live)) === 0;
const finished = (live, page, id) => tipDone(guideTip(page, id), guideProbe(live));
// A live page as the flat list the selector checks read.
function listed({ document }) {
  const list = [];
  const add = (node, parent) => {
    const item = { tag: node.localName, attrs: new Map(node.attrs), parent };
    list.push(item);
    for (const child of node.children) add(child, item);
  };
  add(document.documentElement, { tag: "#root", attrs: new Map(), parent: null });
  return list;
}

async function claudeGuideStates() {
  const rendered = [];
  const installation = { installId: "a".repeat(32), network: "n8n_default", container: "running", approvalExpired: false, expiresAt, models: ["claude-sonnet-5-5"] };
  const candidate = { version: "2.1.352", platform: "linux-x64", executableSha256: "a".repeat(64) };
  const open = (changes = {}, auth = { loggedIn: false }) => openRoute("claude-vps", { api: {
    "GET /api/vps/claude/status": { state: "installed", candidate, installation: { ...installation, ...changes }, loginCommand: "ssh -t root@203.0.113.10 sh login.sh" },
    "POST /api/vps/claude/auth-status": auth,
    "POST /api/vps/claude/plan": ({ action }) => ({ planId: "fixture-plan", plan: { ...candidate, action, installDirectory: "/docker/n8n-openai-oauth/claude", endpoint: "http://relmio-claude:14502/v1",
      operationLockPath: "/docker/n8n-openai-oauth/.claude-operation.lock", restarts: 0, existingN8nChanges: [], publishedPorts: [], network: "n8n_default", models: installation.models } }),
    "POST /api/vps/claude/apply": { installId: installation.installId, clientKey: "one-time-fixture-key" },
  } });
  // Management tips wait inside their closed rows, so each row opens in turn.
  const expectTips = (live, tips) => {
    const rows = live.panel() === "manage-panel" ? live.document.querySelectorAll("#manage-panel details") : [];
    for (const [id, expected] of Object.entries(tips)) {
      const found = rows.length ? rows.some((row) => { row.open = true; return offered(live, "claude-vps", id); }) : offered(live, "claude-vps", id);
      assert.equal(found, expected, id);
    }
    rendered.push(listed(live));
  };

  const outdated = await open({ securityRebuild: ["claude-code"], approvalExpired: true });
  expectTips(outdated, { command: false, "not-running": false });
  await outdated.press("Manage");
  expectTips(outdated, { "approval-expired": false, renew: false, "replace-key": true });

  for (const [container, approvalExpired] of [["stopped", false], ["restarting", false], ["unhealthy", false], ["stopped", true], ["running", true]]) {
    const trouble = await open({ container, approvalExpired });
    expectTips(trouble, { "not-running": !approvalExpired });
    await trouble.press("Manage");
    expectTips(trouble, { "approval-expired": approvalExpired, renew: true });
  }

  const live = await open();
  expectTips(live, { command: true, key: false });
  for (const auth of [{ loggedIn: false }, { loggedIn: true, authMethod: "api_key" }, { loggedIn: true, authMethod: "claude.ai" }]) {
    live.routes["POST /api/vps/claude/auth-status"] = auth;
    await live.press("#auth-button");
    assert.equal(finished(live, "claude-vps", "auth"), auth.authMethod === "claude.ai", "a sign-in check counts when the page confirms it");
  }
  // A key issued just now is copied first, on the screen that shows it.
  await live.manage("[data-action=replace]");
  for (const box of live.document.querySelectorAll("[data-review]")) await live.press(box);
  await live.press("#prepare-button");
  await live.press("#confirm-action");
  live.routes["POST /api/vps/claude/auth-status"] = { loggedIn: false };
  await live.press("#apply-button");
  expectTips(live, { key: true, "n8n-key": false });
  live.routes["POST /api/vps/claude/auth-status"] = { loggedIn: true, authMethod: "claude.ai" };
  await live.press("#auth-button");
  expectTips(live, { key: false, "n8n-key": true });
  live.leave();
  expectTips(live, { key: false, "n8n-key": false });
  return rendered;
}

async function grokGuideStates() {
  const healthy = { state: "healthy", installId: "a".repeat(32) };
  const live = await openRoute("supergrok-vps", { api: {
    "POST /api/vps/supergrok/status": { state: "absent" }, "POST /api/vps/supergrok/login-status": { state: "idle" },
    "POST /api/vps/supergrok/plan": (body) => ({ ...body, operationLockPath: "/docker/n8n-openai-oauth/.supergrok-operation.lock",
      temporaryBuildStatePath: "/docker/n8n-openai-oauth/.supergrok-operation.lock/buildx" }),
    "POST /api/vps/supergrok/apply": () => { live.routes["POST /api/vps/supergrok/status"] = healthy; return { ...healthy, clientKey: "b".repeat(64) }; },
  } });
  for (const control of ["#selection-continue", "#confirm-action", "#apply-button"]) await live.press(control);
  assert.equal(offered(live, "supergrok-vps", "key"), true);
  const rendered = [listed(live)];
  await live.manage("[data-panel=settings-panel]");
  assert.deepEqual(["key", "n8n-key"].map((id) => offered(live, "supergrok-vps", id)), [false, true]);
  rendered.push(listed(live));
  return rendered;
}

// /local in the states that render what its guide points at.
const localSetup = { "GET /api/local/n8n/discover": { containers: [n8nFound()] }, "POST /api/local/plan": (body) => planFor(body) };
async function localGuideStates() {
  const rendered = [];
  const expectTips = (live, tips) => {
    for (const [id, expected] of Object.entries(tips)) assert.equal(offered(live, "local", id), expected, id);
    rendered.push(listed(live));
  };
  const home = (services, api) => openLocal({ api: { "GET /api/local/dashboard": dashboard(services), ...api } });
  const ended = chatgptAccount({ session: "reauthorize", planEnabled: false });
  expectTips(await home({ ...installed.chatgpt({ account: ended }), ...installed.claude() }), { attention: true, "manage-open": true });
  for (const [accounts, again] of [[[], false], [[ended], true]]) {
    expectTips(await openLocal({ intent: "n8n-openai-oauth", api: { ...chatgpt(accounts).routes, ...localSetup } }), { "siwc-continue": !again, "sign-in-again": again });
  }
  for (const [runtime, stopping] of [["restarting", true], ["unhealthy", true], ["stopped", false], ["running", false]]) {
    const live = await home(installed.claude({ runtime }), { "POST /api/local/claude/auth-status": { loggedIn: false, authMethod: null, subscriptionType: null } });
    await live.press("Manage Claude");
    expectTips(live, { "claude-restarting": stopping });
    if (runtime !== "running") continue;
    await live.press(live.el("claude-check-sign-in").closest("details").querySelector("summary"));
    for (const [loggedIn, authMethod] of [[false, null], [true, "api_key"], [true, "claude.ai"]]) {
      live.routes["POST /api/local/claude/auth-status"] = { loggedIn, authMethod, subscriptionType: "max" };
      await live.press("#claude-check-sign-in");
      assert.equal(finished(live, "local", "claude-check"), authMethod === "claude.ai", "a sign-in check counts when the page confirms it");
    }
    rendered.push(listed(live));
  }

  const ready = await openLocal({ intent: "n8n-openai-oauth", api: { ...chatgpt().routes, ...localSetup, "POST /api/local/install": installResult.chatgpt() } });
  for (const control of ["Continue", "#local-background-consent", "Install"]) await ready.press(control);
  expectTips(ready, { credential: true, endpoint: true, "claude-key": false });
  const claude = await openLocal({ intent: "n8n-claude-oauth", api: { ...localSetup, "POST /api/local/install": installResult.claude() } });
  if (claude.shows("#choose-claude-plan")) await claude.press("#choose-claude-plan");
  for (const box of claude.document.querySelectorAll("[data-claude-review]")) await claude.press(box);
  await claude.press("#claude-review-continue");
  for (const box of claude.document.querySelectorAll("#install-panel input[type=checkbox]").filter((item) => item.checkVisibility())) await claude.press(box);
  await claude.press("Install");
  expectTips(claude, { "claude-key": true });
  return rendered;
}

// The server page once its install worked, so its n8n steps are there.
async function vpsGuideStates() {
  const live = await openVps();
  await live.review();
  await live.press("#background-consent");
  await live.go();
  assert.equal(live.view(), "done");
  return [listed(live), heldVps()];
}

async function unconfirmedInstall(failure = new Error("Synthetic Docker failure")) {
  const live = await openLocal({ intent: "xai-grok-build", api: { ...localSetup, "POST /api/local/install": () => { throw failure; } } });
  let shown;
  globalThis.relmioGuide = { error(error) { shown = error; }, clearError() {} };
  await live.press("Install");
  delete globalThis.relmioGuide;
  return shown;
}

function refusedSsh({ authentication = false, changePassword = false, keyboardOnly = false } = {}) {
  const client = new EventEmitter();
  client.end = () => {};
  client.connect = config => {
    assert.equal(config.hostVerifier("ab".repeat(32)), true);
    if (changePassword) client.emit("change password", "private-prompt", () => assert.fail("must not answer"));
    if (keyboardOnly) {
      config.authHandler(null);
      config.authHandler(["keyboard-interactive"]);
    }
    if (authentication || changePassword || keyboardOnly) {
      client.emit("error", Object.assign(new Error("synthetic refusal"), { level: "client-authentication" }));
    } else client.emit("ready");
  };
  client.exec = (_command, callback) => {
    const stream = new EventEmitter();
    stream.stderr = new EventEmitter();
    stream.destroy = () => {};
    stream.end = () => queueMicrotask(() => { stream.emit("data", Buffer.from("1000\n")); stream.emit("close", 0); });
    callback(null, stream);
  };
  return connectVerified({ host: "fixture.example", port: 22, username: "root", password: "fixture-only",
    useAgent: false, privilege: "root", expectedFingerprint: formatSha256Fingerprint("ab".repeat(32)) },
  { createClient: () => client });
}

// Only the install path up to its injected failure; unknown remote commands reject.
function failingInstallRemote(product, failure) {
  const model = product === "model";
  const root = `/docker/n8n-openai-oauth/${model ? "local-model" : "supergrok"}`;
  const lock = VPS_OPERATION_LOCKS[model ? "model" : "supergrok"];
  const containerId = "a".repeat(64), networkId = "b".repeat(64);
  const files = new Map();
  let marker, pending, built = false;
  const ok = (stdout = "") => ({ code: 0, stdout });
  const failed = { code: 7, stdout: "", stderr: "synthetic command failure" };
  return {
    async upload(path, text) {
      files.set(path.slice(root.length + 1), text);
      if (path.endsWith("/.managed-by-relmio.json")) marker = JSON.parse(text);
      if (path.endsWith("/.managed-by-relmio.json.next")) pending = JSON.parse(text);
    },
    async exec(command) {
      if ((failure === "config" && command.includes(" config --quiet")) ||
          (failure === "build" && command.includes(" build ")) ||
          (failure === "image-check" && built && command.startsWith("docker image inspect ")) ||
          (failure === "start" && command.includes(" up -d --wait "))) return failed;
      if (command === PRECHECK_COMMAND) return ok("managed");
      if (command === "[ -d /docker ] && [ ! -L /docker ] && stat -c %u:%a /docker") return ok("0:755");
      if (command.includes("printf absent")) return ok(marker ? JSON.stringify(marker) : "absent");
      if (command.includes("json .Id")) return ok(`${JSON.stringify(containerId)}|true|${JSON.stringify({ "fixture-net": { NetworkID: networkId } })}`);
      if (command.startsWith("docker network inspect ")) return ok(JSON.stringify({
        Id: networkId, Name: "fixture-net", Driver: "bridge", Scope: "local", Internal: false, Options: {}, Containers: {},
      }));
      if (command.startsWith("docker info ")) return ok(`${16 * 1024 ** 3}|4|"/var/lib/docker"`);
      if (command.startsWith("df -B1 ")) return ok(`Avail\n${50 * 1024 ** 3}\n`);
      if (command.startsWith("sed -n ")) return ok(`${8 * 1024 ** 2}\n`);
      if (/^docker (?:container|volume) inspect /u.test(command)) return failed;
      if (/^docker (?:ps -a|volume ls|image ls) --/u.test(command)) return ok();
      if (command.startsWith(SHARED_ROOT_COMMAND) || command === SHARED_ROOT_TIGHTEN_COMMAND) return ok();
      if (command === createVpsLockCommand(lock)) return ok("11:22");
      if (command === createVpsBuildStateCommand(lock, "11:22")) return ok("11:33");
      if (command === cleanupVpsBuildStateCommand(lock, "11:22", "11:33") ||
          command === releaseVpsLockCommand(lock, "11:22")) return ok();
      if (command.includes(`mv -T -- ${root}/.managed-by-relmio.json.next`)) {
        marker = pending;
        files.set(".managed-by-relmio.json", JSON.stringify(marker));
        files.delete(".managed-by-relmio.json.next");
        return ok();
      }
      if (command.includes(`stat -c '%d:%i' ${root}`)) return ok("22:33");
      if (command.includes(`sha256sum ${root}/.managed-by-relmio.json | cut`)) return ok(createHash("sha256").update(JSON.stringify(marker)).digest("hex"));
      if (command.includes(`find ${root} -mindepth 1`)) return ok([...files.keys()].join("\n"));
      if (command.startsWith(`[ ! -L ${root}/`) || command.endsWith(`umask 077 && mkdir ${root}`)) return ok();
      if (command.includes(" config --quiet")) return ok();
      if (command.includes(" BUILDX_CONFIG=") && command.includes(" build ")) { built = true; return ok(); }
      if (command.startsWith("docker image inspect ")) return built ? ok(JSON.stringify({
        Id: `sha256:${"c".repeat(64)}`, Config: { Labels: { "io.relmio.managed": "true",
          "io.relmio.install": marker.installId, "io.relmio.target": model ? "n8n-local-model" : "n8n-supergrok-oauth" } },
      })) : failed;
      throw new Error(`Unexpected fake remote command: ${command}`);
    },
  };
}

test("first sign-in challenges select their own Help instead of generic request advice", async () => {
  for (const [options, code] of [
    [{ changePassword: true }, "ssh_password_change_required"],
    [{ keyboardOnly: true }, "ssh_keyboard_interactive_required"],
  ]) {
    await assert.rejects(refusedSsh(options), error => {
      assert.equal(error.code, code);
      const shown = wizardApiError({ code: error.code, error: error.message }, 400);
      assert.equal(lookupError(GUIDE_ERRORS, shown), GUIDE_ERRORS.codes[code]);
      return true;
    });
  }
});

test("every code a page can receive opens its own Help, ahead of the recovery and HTTP status beside it", () => {
  for (const code of new Set([...ONE_SENTENCE_CODES, ...RUNTIME_CODES])) {
    for (const recovery of ["retry-later", "reauthorize", "fix-request"]) {
      const shown = wizardApiError({ code, error: "fixture", recovery }, 400);
      assert.equal(lookupError(GUIDE_ERRORS, shown), GUIDE_ERRORS.codes[code], `${code} beside ${recovery}`);
    }
  }
});

test("image failures route to image Help before generic ChatGPT recovery or HTTP status", async () => {
  const credential = "synthetic-local-client-credential";
  for (const [leaseError, expected, recovery] of [
    ["images_reauthorize", "images_reauthorize", "reauthorize"],
    ["unclassified", "images_unavailable", "retry-later"],
  ]) {
    const handler = createSidecarHandler({
      registration: { storageRoot: "unused", registrationId: "fixture" }, runtimeId: "fixture",
      tokenVerifier: createHash("sha256").update(credential).digest(), discovery: {},
      getImagesLease: async () => { throw Object.assign(new Error("fixture"), { code: leaseError }); },
      fetchImpl: () => assert.fail("no provider request"),
    });
    const response = await handler(new Request("http://local.test/v1/images/generations", {
      method: "POST", headers: { host: "n8n-openai-oauth:10531", authorization: `Bearer ${credential}` },
    }));
    const result = await response.json();
    assert.deepEqual([result.error.code, result.recovery], [expected, recovery]);
    const failure = { ...result.error, recovery: result.recovery, status: response.status };
    assert.equal(lookupError(GUIDE_ERRORS, failure), GUIDE_ERRORS.codes[expected]);
    assert.equal(lookupError(GUIDE_ERRORS, { ...failure, code: undefined }), GUIDE_ERRORS.recovery[recovery]);
  }
  assert.throws(() => readCodexImagesCliResult({ code: 1, stdout: '{"error":"images_device_login_disabled"}' }), error => {
    assert.equal(lookupError(GUIDE_ERRORS, error), GUIDE_ERRORS.codes.images_device_login_disabled);
    return true;
  });
});

test("typed refusals produced by real failures select their own guide entries", async t => {
  const producers = [
    ...TYPED_REFUSALS.slice(0, 10).map((code, index) => [code,
      () => parseAdministrativeProbe({ code: 70 + index, stdout: "" })]),
    ["vps_prereq_rootless", () => parseAdministrativeProbe({ code: 0,
      stdout: '0\nunix:///var/run/docker.sock\n/usr/bin/docker\ndefault\n{"OSType":"linux","ServerVersion":"28.0.1","SecurityOptions":["name=rootless"]}\n2.39.2\ndefault\n' })],
    ["vps_prereq_probe", () => parseAdministrativeProbe({ code: 99, stdout: "" })],
    ["ssh_root_login_disabled", () => parseLoginUid({ code: 1, stdout: 'Please login as the user "ubuntu" rather than the user "root".\n' })],
    ["ssh_auth_refused", () => refusedSsh({ authentication: true })],
    ["ssh_not_root", () => refusedSsh()],
    ["vps_operation_lock", () => withVpsOperationLock({ exec: async () => ({ code: 1, stdout: "" }) },
      VPS_OPERATION_LOCKS.supergrok, () => assert.fail("held lock must not run the operation"))],
    ["vps_network_unsupported", () => assertVpsNetworkSupported({ Name: "bridge", Driver: "bridge" })],
    ["vps_host_unsupported_cpu", () => requireSupportedVpsCpu({ arch: "riscv64" }, "SuperGrok")],
  ];
  for (const product of ["supergrok", "model"]) {
    for (const [failure, code] of [["config", "vps_step_compose_config"], ["build", "vps_step_build"],
      ["image-check", "vps_step_image_check"], ["start", "vps_step_start"]]) {
      producers.push([code, async () => {
        const remote = failingInstallRemote(product, failure);
        const model = product === "model";
        const review = model ? reviewVpsLocalModel : reviewVpsSuperGrok;
        const install = model ? installVpsLocalModel : installVpsSuperGrok;
        const plan = await review({ remote, containerName: "n8n-fixture", networkName: "fixture-net", action: "install",
          ...(model ? { modelId: "qwen3:0.6b" } : {}) });
        return install({ remote, plan, confirmed: true }, { entropy: size => Buffer.alloc(size, 0xcc),
          readAssets: async () => model ? { "catalog.mjs": "synthetic catalog", "acquisition.mjs": "synthetic acquisition" }
            : { "gateway.js": "synthetic gateway", "chat.js": "synthetic chat", "session.js": "synthetic session" } });
      }, product]);
    }
  }
  for (const [code, produce, product = ""] of producers) {
    await t.test(`${code} ${product}`.trim(), async () => {
      await assert.rejects(async () => produce(), error => {
        assert.equal(error.code, code);
        assert.equal(lookupError(GUIDE_ERRORS, error), GUIDE_ERRORS.codes[code]);
        return true;
      });
    });
  }
  await t.test("install_unconfirmed", async () => {
    const error = await unconfirmedInstall();
    assert.equal(error.errorCode, "install_unconfirmed");
    assert.equal(lookupError(GUIDE_ERRORS, error), GUIDE_ERRORS.codes.install_unconfirmed);
  });
  await t.test("a lock refusal takes precedence over generic install retry advice", async () => {
    const error = await unconfirmedInstall(unverifiedLocalLock("local n8n model operation lock"));
    assert.equal(error.errorCode, "install_unconfirmed");
    assert.equal(lookupError(GUIDE_ERRORS, error), GUIDE_ERRORS.codes.RELMIO_LOCK_UNVERIFIED);
  });
  assert.deepEqual(new Set([...producers.map(([code]) => code), "install_unconfirmed", "RELMIO_LOCK_UNVERIFIED"]), new Set(TYPED_REFUSALS));
});
