import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { bindFigureDisclosures, FIGURE_NAMES, renderFigures } from "../src/ui/figures.js";
import { startWizardServer } from "../src/web/server.js";

const sessionToken = "test-session-token-that-is-long-enough-123456";
const figuresDirectory = new URL("../src/ui/figures/", import.meta.url);
const drawings = FIGURE_NAMES.flatMap((name) => [`${name}.svg`, `${name}-narrow.svg`]);

test("every shared figure has a wide and a narrow drawing, and the loader knows each one", async () => {
  assert.deepEqual((await readdir(figuresDirectory)).sort(), [...drawings].sort());
});

test("figure drawings can be inlined under the wizard's strict policy and viewed on their own", async () => {
  for (const file of drawings) {
    const svg = await readFile(new URL(file, figuresDirectory), "utf8");
    const root = svg.match(/^<svg\b[^>]*>/u)?.[0] ?? "";
    assert.match(root, /\sxmlns="http:\/\/www\.w3\.org\/2000\/svg"/u, file);
    assert.match(root, /\saria-hidden="true"/u, file);
    const variant = file.endsWith("-narrow.svg") ? "narrow" : "wide";
    assert.match(root, new RegExp(`\\sclass="rm-fig rm-fig--${variant}"`, "u"), file);
    // GitHub and the npm package show the file as an image, so it declares its size.
    const [, width, height] = root.match(/\sviewBox="0 0 (\d+) (\d+)"/u) ?? [];
    assert.ok(width && height, `${file} has a viewBox`);
    assert.match(root, new RegExp(`\\swidth="${width}" height="${height}"`, "u"), file);
    // No scripts, inline styles, handlers or outside resources; no ids that would
    // repeat when a page shows both drawings or a figure twice.
    assert.doesNotMatch(
      svg,
      /<(?:script|style|foreignObject|image|use|a)\b|\sstyle=|\son[a-z]+=|\sid=|\s(?:href|src)=|url\(/iu,
      file,
    );
    assert.ok((svg.match(/<text\b/gu) ?? []).length >= 3, `${file} keeps its labels as text`);
  }
});

test("the wizard serves the figure loader and every drawing unchanged", async (t) => {
  const wizard = await startWizardServer({ sessionToken });
  t.after(() => wizard.close());
  const loader = await fetch(`${wizard.origin}/figures.js`);
  assert.equal(loader.status, 200);
  assert.equal(loader.headers.get("content-type"), "text/javascript; charset=utf-8");
  for (const file of drawings) {
    const response = await fetch(`${wizard.origin}/figures/${file}`);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get("content-type"), "image/svg+xml; charset=utf-8", file);
    assert.equal(await response.text(), await readFile(new URL(file, figuresDirectory), "utf8"), file);
  }
});

test("renderFigures fills known slots with both drawings and leaves failed or unknown slots empty", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.DOMParser;
    delete globalThis.document;
  });
  const requested = [];
  globalThis.fetch = async (url) => {
    requested.push(url);
    if (url === "/figures/fingerprint-narrow.svg") return new Response("", { status: 404 });
    return new Response(url === "/figures/key-once.svg" ? "<svg" : `<svg data-file="${url}"/>`);
  };
  globalThis.DOMParser = class {
    parseFromString(text, type) {
      assert.equal(type, "image/svg+xml");
      // A malformed file parses to an error document, not an SVG root.
      return text.endsWith("/>")
        ? { documentElement: { namespaceURI: "http://www.w3.org/2000/svg", localName: "svg", text } }
        : { documentElement: { namespaceURI: "http://www.w3.org/1999/xhtml", localName: "parsererror" } };
    }
  };
  globalThis.document = {
    importNode(node, deep) {
      assert.equal(deep, true);
      return { imported: node.text };
    },
  };
  const slot = (figure) => ({ dataset: { figure }, children: null, replaceChildren(...nodes) { this.children = nodes; } });
  const slots = { connect: slot("connect"), unknown: slot("not-a-figure"), missing: slot("fingerprint"), malformed: slot("key-once") };

  await renderFigures({
    querySelectorAll(selector) {
      assert.equal(selector, "[data-figure]");
      return Object.values(slots);
    },
  });

  assert.deepEqual(slots.connect.children, [
    { imported: '<svg data-file="/figures/connect.svg"/>' },
    { imported: '<svg data-file="/figures/connect-narrow.svg"/>' },
  ]);
  for (const name of ["unknown", "missing", "malformed"]) {
    assert.equal(slots[name].children, null, `${name} slot stays empty`);
  }
  assert.ok(requested.every((url) => /^\/figures\/[a-z-]+\.svg$/u.test(url) && !url.includes("not-a-figure")));
});

test("each disclosure loads its named pair once, including rapid reopening and failure", async t => {
  const previous = { fetch: globalThis.fetch, DOMParser: globalThis.DOMParser, document: globalThis.document };
  t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } });
  const requested = [];
  globalThis.fetch = async path => { requested.push(path); return { ok: !path.includes("docker-network"), text: async () => path }; };
  globalThis.DOMParser = class { parseFromString(text) { return { documentElement: { namespaceURI: "http://www.w3.org/2000/svg", localName: "svg", text } }; } };
  globalThis.document = { importNode: node => node };
  const fixtures = FIGURE_NAMES.map(name => {
    const figure = { removed: false, remove() { this.removed = true; } };
    const details = { open: false, addEventListener(_event, fn) { this.toggle = fn; }, querySelectorAll: () => [slot] };
    const slot = { dataset: { figure: name }, children: [], replaceChildren(...nodes) { this.children = nodes; },
      closest: selector => selector === "details" ? details : figure };
    return { slot, figure, details };
  });
  const root = { querySelectorAll: () => fixtures.map(({ slot }) => slot) };
  bindFigureDisclosures(root);
  bindFigureDisclosures(root);
  assert.deepEqual(requested, [], "closed disclosures fetch nothing");
  for (const { details } of fixtures) {
    details.open = true; details.toggle();
    details.open = false; details.toggle();
    details.open = true; details.toggle();
  }
  await new Promise(resolve => setImmediate(resolve));
  for (const { slot, figure, details } of fixtures) {
    const name = slot.dataset.figure;
    assert.equal(requested.filter(path => path === `/figures/${name}.svg`).length, 1);
    assert.equal(requested.filter(path => path === `/figures/${name}-narrow.svg`).length, 1);
    assert.equal(slot.children.length, name === "docker-network" ? 0 : 2);
    assert.equal(figure.removed, name === "docker-network", "failure removes the entire empty figure");
    details.toggle();
  }
  assert.equal(requested.length, FIGURE_NAMES.length * 2);
});

test("each server review and network choice has a labelled shared figure", async () => {
  for (const file of ["index", "assistant", "claude-vps", "supergrok-vps", "local-model-vps"]) {
    const html = await readFile(new URL(`../src/ui/${file}.html`, import.meta.url), "utf8");
    for (const name of ["connect", "docker-network"]) {
      assert.match(html, new RegExp(`role="img" aria-label="[^"]+" data-figure="${name}"`, "u"), file);
      assert.equal((html.match(new RegExp(`data-figure="${name}"`, "gu")) ?? []).length, 1, file);
    }
  }
});
