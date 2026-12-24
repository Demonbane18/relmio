import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { showInstallSuccess } from "../src/ui/session.js";
import { ROUTES, modelStatus, openRoute, sshIdentity } from "./helpers/route-page.js";

const source = file => readFile(new URL(`../src/ui/${file}`, import.meta.url), "utf8");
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

test("model success waits for this page's install and matching model-ready status, then is consumed", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const STATUS = "POST /api/vps/local-model/status";
  const celebrates = page => !page.el("install-success").hidden;
  const earlier = await openRoute("local-model-vps", { api: { [STATUS]: modelStatus("model-ready") } });
  assert.equal(celebrates(earlier), false, "reload/old installation cannot celebrate");

  const install = async () => {
    const page = await openRoute("local-model-vps");
    await ROUTES["local-model-vps"].review(page);
    await page.press("#apply");
    assert.equal(celebrates(page), false, "a download is not ready yet");
    return page;
  };
  const page = await install();
  page.routes[STATUS] = modelStatus("model-ready", { installId: "b".repeat(32) });
  await page.again();
  assert.equal(celebrates(page), false, "another installation is not this one");
  page.routes[STATUS] = modelStatus("model-ready");
  await page.again();
  assert.equal(celebrates(page), true);
  page.el("install-success").hidden = true;
  await page.again();
  assert.equal(celebrates(page), false, "poll or revisit cannot replay");

  const moved = await install();
  await moved.disconnect();
  const other = { ...sshIdentity, host: "203.0.113.20", generation: 2 };
  moved.routes["POST /api/ssh/connect"] = () => { moved.server.identity = other; return { connected: true, identity: other }; };
  moved.routes[STATUS] = modelStatus("model-ready");
  await moved.type("host", other.host);
  await moved.press("#scan");
  await moved.press("#trust");
  await moved.type("password", "fixture-password");
  await moved.press("#connect");
  assert.equal(moved.title(), "Relmio is working");
  assert.equal(celebrates(moved), false, "another server cannot complete this install");
});

test("server Ready markers start hidden and only install result paths request success", async () => {
  for (const file of ["index", "assistant", "claude-vps", "supergrok-vps", "local-model-vps"]) {
    const html = await source(`${file}.html`);
    assert.match(html, /id="install-success"[^>]*aria-hidden="true"[^>]*hidden/u, file);
    const script = await source(file === "index" ? "app.js" : `${file}.js`);
    assert.equal((script.match(/showInstallSuccess\((?:element|el)\("install-success"\)\)/gu) ?? []).length, 1, file);
  }
  const root = await source("app.js");
  assert.match(root, /if \(verifiedCatalog && result\.runtimeState === "running" && !result\.finalizationFailure\) \{\s*showInstallSuccess/u);
  const model = await source("local-model-vps.js");
  assert.match(model, /if \(plan\.action === "install" && typeof result\.installId === "string"\)/u);
});

test("new motion uses shared durations, compositor properties and the reduced-motion reset", async () => {
  const kit = await source("relmio-ui.css");
  const css = `${kit}\n${await source("styles.css")}\n${await source("guide-dock.css")}`;
  for (const name of ["rm-step-heading-in", "local-success-in", "rm-mascot-hop"]) {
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
