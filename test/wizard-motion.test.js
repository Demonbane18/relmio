import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { showInstallSuccess } from "../src/ui/session.js";
import { sameSshIdentity } from "../src/ui/ssh-form.js";

const source = file => readFile(new URL(`../src/ui/${file}`, import.meta.url), "utf8");
const between = (text, from, to) => {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return text.slice(start, end);
};

function mark() {
  const classes = new Set();
  const handlers = new Map();
  return { hidden: true, classes, handlers,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
    addEventListener: (name, fn) => handlers.set(name, fn),
    removeEventListener: name => handlers.delete(name),
  };
}

test("install success settles or cancels once and never replays on a later visit", t => {
  const previous = globalThis.relmioGuide;
  let hops = 0;
  globalThis.relmioGuide = { installed() { hops++; } };
  t.after(() => { if (previous === undefined) delete globalThis.relmioGuide; else globalThis.relmioGuide = previous; });
  for (const event of ["animationend", "animationcancel"]) {
    const node = mark();
    const before = hops;
    assert.equal(node.hidden, true, "fresh page/reload has no success moment");
    showInstallSuccess(node);
    assert.equal(node.hidden, false);
    assert.equal(node.classes.has("rm-install-success"), true);
    assert.equal(hops, before + 1);
    node.handlers.get(event)();
    assert.equal(node.classes.has("rm-install-success"), false);
    assert.equal(node.handlers.size, 0);
    node.hidden = true;
    node.hidden = false;
    assert.equal(node.classes.size, 0, "returning to Ready does not restart CSS");
    assert.equal(hops, before + 1);
    showInstallSuccess(node);
    assert.equal(node.classes.has("rm-install-success"), true, "a later verified install gets its own moment");
    assert.equal(hops, before + 2);
    node.handlers.get(event)();
  }
});

test("model success waits for this page's install and matching model-ready status, then is consumed", async () => {
  const script = await source("local-model-vps.js");
  const identity = { host: "fixture.example", port: 22, username: "root", fingerprint: `SHA256:${"a".repeat(43)}`, authentication: "password", privilege: "root", loginUid: 0, effectiveUid: 0, scope: "vps", generation: 1 };
  const nodes = new Map();
  const el = id => nodes.get(id) ?? nodes.set(id, { hidden: true, textContent: "" }).get(id);
  let successes = 0;
  const ui = runInNewContext(`let pendingInstallSuccess = null; ${between(script, "function renderStatus(", "async function refreshStatus(")}\n({ renderStatus, installed(value) { pendingInstallSuccess = value; } });`, {
    state: { connectedIdentity: identity }, el, sameSshIdentity, validStatus: value => value,
    renderReadyRecipe() {}, showInstallSuccess() { successes++; }, schedulePoll() {}, clearTimeout() {}, message() {},
  });
  const ready = { state: "model-ready", modelId: "qwen3.5:2b", installId: "fixture-install" };
  ui.renderStatus(ready);
  assert.equal(successes, 0, "reload/old installation cannot celebrate");
  ui.installed({ installId: ready.installId, identity });
  ui.renderStatus({ ...ready, state: "downloading" });
  ui.renderStatus({ ...ready, installId: "another-install" });
  assert.equal(successes, 0);
  ui.renderStatus(ready);
  assert.equal(successes, 1);
  ui.renderStatus(ready);
  assert.equal(successes, 1, "poll or revisit cannot replay");
  ui.installed({ installId: ready.installId, identity: { ...identity, host: "other.example" } });
  ui.renderStatus(ready);
  assert.equal(successes, 1, "another server cannot complete this install");
});

test("server Ready markers start hidden and only install result paths request success", async () => {
  for (const file of ["index", "assistant", "claude-vps", "supergrok-vps", "local-model-vps"]) {
    const html = await source(`${file}.html`);
    assert.match(html, /id="install-success"[^>]*aria-hidden="true"[^>]*hidden/u, file);
    const script = await source(file === "index" ? "app.js" : `${file}.js`);
    assert.equal((script.match(/showInstallSuccess\((?:element|el)\("install-success"\)\)/gu) ?? []).length, 1, file);
  }
  const root = await source("app.js");
  assert.match(root, /if \(assistant \|\| \(verifiedCatalog && result\.runtimeState === "running" && !result\.finalizationFailure\)\) \{\s*showInstallSuccess/u);
  const model = await source("local-model-vps.js");
  assert.match(model, /if \(plan\.action === "install" && typeof result\.installId === "string"\)/u);
});

test("new motion uses shared durations, compositor properties and the reduced-motion reset", async () => {
  const kit = await source("relmio-ui.css");
  const css = `${kit}\n${await source("styles.css")}\n${await source("guide-dock.css")}`;
  for (const name of ["rm-step-heading-in", "setup-match-in", "local-success-in", "rm-mascot-hop"]) {
    const frames = css.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`, "u"))?.[1];
    assert.ok(frames, name);
    const properties = [...frames.matchAll(/([a-z-]+)\s*:/gu)].map(match => match[1]);
    assert.ok(properties.every(property => ["transform", "opacity"].includes(property)), name);
    assert.equal((css.match(new RegExp(`@keyframes ${name} `, "gu")) ?? []).length, 1, "reuse keyframes");
  }
  assert.match(kit, /\.rm-fade-in-fast,\s*\[role="alert"\] \{\s*animation: rm-fade-in var\(--rm-duration-fast\)/u);
  assert.match(kit, /animation-duration: 0\.01ms !important/u);
  assert.match(kit, /animation-iteration-count: 1 !important/u);
});
