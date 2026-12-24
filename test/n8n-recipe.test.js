import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { connectInstructions, N8N_LINES } from "../src/domain/n8n-connect-instructions.js";
import { renderConnectRecipe, renderN8nRecipe } from "../src/ui/n8n-recipe.js";
import { startIsolatedWizard } from "./helpers/siwc-wizard.js";

// Only the DOM operations used by the renderer. Moving a value removes its old
// parent, so a second key element cannot hide behind the stand-in.
function page() {
  const nodes = [];
  const doc = { body: { dataset: {} }, createElement(tagName) {
    const node = { tagName, children: [], dataset: {}, attributes: new Map(), _text: "", ownerDocument: doc,
      classList: { add() {} },
      get textContent() { return this._text + this.children.map(child => child.textContent).join(""); },
      set textContent(text) { this._text = String(text); this.replaceChildren(); },
      set innerHTML(_value) { throw new Error("Never render a key as HTML."); },
      append(...items) { for (const item of items) { if (item.parent) item.parent.children = item.parent.children.filter(child => child !== item); item.parent = this; this.children.push(item); } },
      replaceChildren(...items) { for (const child of this.children) child.parent = null; this.children = []; this.append(...items); },
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      removeAttribute(name) { this.attributes.delete(name); },
      toggleAttribute(name, on) { if (on) this.attributes.set(name, ""); else this.attributes.delete(name); },
      querySelectorAll(selector) { return this.children.flatMap(child => [...(selector === "[data-figure]" && child.dataset.figure ? [child] : []), ...child.querySelectorAll(selector)]); },
      closest(selector) { return this.tagName === selector ? this : this.parent?.closest(selector) ?? null; },
      addEventListener(name, handler) { this[name] = handler; },
    };
    nodes.push(node);
    return node;
  } };
  const root = doc.createElement("section");
  const key = doc.createElement("code"); key.textContent = "<private-test-key>";
  const model = doc.createElement("code"); model.textContent = "model-from-page";
  return { doc, root, key, model, nodes };
}
const companions = ["chatgpt", "supergrok", "claude", "local-model"];
const find = (nodes, name) => nodes.find(node => (node.attributes.get("aria-label") ?? (node.tagName === "button" ? node.textContent : null)) === name);

test("every companion and version renders n8n's fields, notes and documented alternatives", () => {
  for (const companion of companions) for (const line of N8N_LINES) {
    const p = page();
    const instructions = connectInstructions({ companion, line });
    const before = JSON.stringify(instructions);
    renderN8nRecipe(p.root, instructions, { ...p, companion });
    const primary = p.root.children[0];
    assert.match(p.root.children[0].textContent, /In n8n/u);
    for (const recipe of [instructions.primary, instructions.alternative].filter(Boolean)) {
      assert.ok(p.root.textContent.includes(recipe.credential.n8nName));
      assert.ok(p.root.textContent.includes(recipe.node.n8nName));
      for (const field of [...recipe.credential.fields, ...recipe.node.settings]) {
        assert.ok(p.root.textContent.includes(field.label), `${companion}/${line}/${field.label}`);
        if (typeof field.value === "string" && field.value) assert.ok(p.root.textContent.includes(field.value));
      }
    }
    for (const note of instructions.notes) assert.ok(p.root.textContent.includes(note.text));
    const keyNote = instructions.primary.credential.fields.find(field => field.value?.ref === "key")?.note;
    if (keyNote) {
      assert.ok(p.nodes.some(node => node._text === keyNote), "the key's security note is rendered");
      const shownOnce = p.nodes.find(node => node._text.startsWith("Shown only once."));
      assert.equal(shownOnce?.closest("details"), null, "the page says so next to the key, outside optional help");
      assert.equal(p.key.closest("details"), null, "the only key stays visible");
    }
    const says = text => p.nodes.find(node => node.tagName === "p" && node._text.includes(text));
    assert.equal(says(companion === "local-model" ? "A run stays on your own machine" : "A run uses your")?.closest("details"), null,
      "what a run costs stays beside Copy, outside optional help");
    assert.ok(says("Running it sends the prompt to")?.closest("details"), "Details names who receives the prompt");
    assert.ok(primary.textContent.includes("OpenAI Chat Model"));
    assert.ok(!primary.textContent.includes("Custom Endpoint Chat Model"));
    const alternative = p.nodes.find(node => node.tagName === "details" && node.children[0]?._text.startsWith("Custom Endpoint Chat Model"));
    assert.equal(Boolean(alternative), Boolean(instructions.alternative));
    if (alternative) {
      assert.ok(!alternative.open);
      assert.equal(alternative.children[0].textContent, instructions.notes.find(note => note.code === "custom_endpoint_untested").text);
    }
    assert.equal(JSON.stringify(instructions), before, "the domain result never receives the key");
    assert.equal(p.nodes.filter(node => node._text.includes("<private-test-key>")).length, companion === "local-model" ? 0 : 1);
    assert.equal(p.nodes.some(node => [...node.attributes.values(), ...Object.values(node.dataset)].some(value => String(value).includes("<private-test-key>"))), false);
    const art = p.nodes.find(node => node.dataset.figure === "key-once");
    assert.equal(Boolean(art), companion !== "local-model");
    if (art) {
      assert.equal(art.attributes.get("role"), "img");
      assert.match(art.attributes.get("aria-label"), /appears once.*API Key/u);
      assert.ok(!art.closest("details").open);
      assert.equal(typeof art.closest("details").toggle, "function", "figure is bound, not an empty placeholder");
    }
  }
});

test("unknown version shows the main recipe and labelled alternative; untested primary is refused", () => {
  const p = page();
  renderConnectRecipe(p.root, { ...p, companion: "chatgpt" });
  assert.ok(p.root.textContent.includes("Relmio could not tell which n8n version this is, so both setups are shown."));
  assert.ok(p.root.textContent.includes(connectInstructions({ companion: "chatgpt" }).notes.find(note => note.code === "custom_endpoint_untested").text));
  const instructions = connectInstructions({ companion: "chatgpt", line: "3" });
  instructions.primary = instructions.alternative;
  assert.throws(() => renderN8nRecipe(p.root, instructions, p), /untested recipe/u);
});

test("the exact tested ChatGPT version puts Custom Endpoint first", () => {
  const p = page();
  renderConnectRecipe(p.root, { ...p, companion: "chatgpt", version: "2.50.17" });
  assert.match(p.root.children[0].textContent, /Custom Endpoint Chat Model/u);
  assert.ok(p.root.textContent.includes("OpenAI Chat Model"));
});

test("every note sits beside the recipe it is about", () => {
  const about = code => code.startsWith("custom_endpoint_") ? "custom-endpoint" : code === "n8n_agent_reroute" ? "openai-credential" : null;
  const targets = [...N8N_LINES.map(line => ({ line })),
    ...["2.40.7", "2.42.5", "2.46.4", "2.50.9", "2.50.17", "3.5.6"].map(version => ({ version }))];
  for (const companion of companions) for (const target of targets) {
    const p = page();
    const instructions = connectInstructions({ companion, ...target });
    renderN8nRecipe(p.root, instructions, { ...p, companion });
    const name = instructions.alternative?.node.n8nName;
    const alternative = p.nodes.findLast(node => node.tagName === "details" && name && node.textContent.includes(`Credentials > New > ${instructions.alternative.credential.n8nName}`) && !node.children[0]._text.startsWith("Details"));
    for (const { code, text } of instructions.notes) {
      const shown = p.nodes.filter(node => node._text === text);
      const label = `${companion}/${target.line ?? target.version}/${code}`;
      assert.equal(shown.length, 1, label);
      const inAlternative = Boolean(alternative) && (function within(node) { return node === alternative || Boolean(node.parent && within(node.parent)); })(shown[0]);
      assert.equal(inAlternative, about(code) !== null && about(code) !== instructions.primary.id, label);
    }
  }
});

test("an existing connection offers the saved key instead of copying an empty value", () => {
  for (const companion of ["chatgpt", "supergrok", "claude"]) {
    const p = page();
    p.key.textContent = "";
    const keyButton = p.doc.createElement("button");
    renderConnectRecipe(p.root, { ...p, keyButton, companion });
    assert.ok(keyButton.hidden, companion);
    assert.match(p.root.textContent, /saved Relmio key/u);
    assert.doesNotMatch(p.root.textContent, /Shown only once/u);
    p.key.textContent = "fresh";
    renderConnectRecipe(p.root, { ...p, keyButton, companion });
    assert.equal(keyButton.hidden, false);
    assert.match(p.root.textContent, /Shown only once/u);
  }
});

test("a page's own Details takes everything but the steps, also after a second render", () => {
  const p = page();
  const more = p.doc.createElement("div");
  for (const line of ["unknown", "3"]) {
    const instructions = connectInstructions({ companion: "chatgpt", line });
    renderN8nRecipe(p.root, instructions, { ...p, more, companion: "chatgpt" });
    // Only the warning that this n8n was never tested stays in sight, where the person tries it.
    const untested = instructions.notes.filter(({ code }) => code === "n8n_version_untested").map(({ text }) => text);
    assert.deepEqual(p.root.children.map(node => node.tagName), ["ol"]);
    assert.equal(untested.length, line === "3" ? 1 : 0);
    for (const text of untested) assert.ok(p.nodes.findLast(node => node.dataset.n8nStep === "try").textContent.includes(text));
    for (const { text } of instructions.notes) assert.equal(more.textContent.split(text).length, untested.includes(text) ? 1 : 2, text);
    assert.ok(more.textContent.includes("Download test workflow"));
    assert.ok(!more.textContent.includes("<private-test-key>"));
  }
});

test("copy reads the single key element; workflow copies the matching bundled file without any key", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const copied = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => copied.push(text) } });
  t.after(() => original ? Object.defineProperty(navigator, "clipboard", original) : delete navigator.clipboard);
  const files = { chatgpt: "chatgpt-plan.json", supergrok: "supergrok.json", claude: "claude.json", "local-model": "local-model.json" };
  let expectedPath;
  t.mock.method(globalThis, "fetch", async (path, options) => {
    assert.equal(path, expectedPath);
    assert.deepEqual(options, { credentials: "omit", mode: "same-origin", redirect: "error" });
    return { ok: true, text: () => readFile(new URL(`..${path}`, import.meta.url), "utf8") };
  });
  for (const companion of companions) {
    const p = page(); const notices = [];
    renderConnectRecipe(p.root, { ...p, companion, announce: text => notices.push(text) });
    if (companion !== "local-model") {
      p.key.textContent = "changed-in-own-element";
      const button = find(p.nodes, "Copy key");
      await button.onclick();
      assert.equal(copied.at(-1), p.key.textContent);
      assert.equal(button.attributes.has("data-copied"), true);
      assert.equal(notices.at(-1), "Relmio key copied.");
    }
    expectedPath = `/examples/n8n/${files[companion]}`;
    await p.nodes.find(node => node.dataset.n8nWorkflow === companion).onclick();
    assert.equal(copied.at(-1), await readFile(new URL(`..${expectedPath}`, import.meta.url), "utf8"));
    const download = p.nodes.find(node => node.tagName === "a" && node.download);
    assert.equal(download.download, files[companion]);
    assert.equal(download.href, expectedPath);
    assert.ok(Buffer.byteLength(copied.at(-1)) < 2000);
    assert.ok(!copied.at(-1).includes(p.key.textContent));
    assert.equal(JSON.parse(copied.at(-1)).nodes.length, 3);
    assert.equal(notices.at(-1), "Test workflow copied.");
  }
  const p = page(); const notices = [];
  renderConnectRecipe(p.root, { ...p, companion: "chatgpt", announce: text => notices.push(text) });
  expectedPath = "/examples/n8n/chatgpt-plan.json";
  const workflow = p.nodes.find(node => node.dataset.n8nWorkflow === "chatgpt");
  await workflow.onclick();
  assert.equal(workflow.attributes.has("data-copied"), true);
  navigator.clipboard.writeText = async () => { throw new Error("Denied with private content"); };
  await workflow.onclick();
  assert.equal(workflow.attributes.has("data-copied"), false);
  assert.equal(notices.at(-1), "Copy failed. Open Details to download it.");
  await find(p.nodes, "Copy key").onclick();
  assert.equal(notices.at(-1), "Copy failed. Select the Relmio key manually.");
  const fallback = p.nodes.find(node => node.download === "chatgpt-plan.json");
  assert.equal(fallback.closest("details").children[0].textContent, "Details");
  assert.equal(fallback.href, expectedPath);
});

test("an empty catalog still offers key copy but no model copy on either recipe", () => {
  const p = page();
  p.model.textContent = "";
  renderConnectRecipe(p.root, { ...p, companion: "chatgpt" });
  assert.ok(find(p.nodes, "Copy key"));
  assert.equal(find(p.nodes, "Copy Model"), undefined);
  p.model.textContent = "available-model";
  renderConnectRecipe(p.root, { ...p, companion: "chatgpt" });
  assert.ok(find(p.nodes, "Copy Model"));
});

test("changing a model keeps focus on the page's original picker", () => {
  const p = page();
  const picker = p.doc.createElement("select");
  let focuses = 0;
  picker.focus = () => { focuses++; p.doc.activeElement = picker; };
  p.doc.activeElement = picker;
  renderConnectRecipe(p.root, { ...p, companion: "chatgpt", modelPicker: picker });
  assert.equal(p.doc.activeElement, picker);
  assert.equal(focuses, 1);
  assert.ok(picker.parent);
});

test("the wizard serves the exact packaged workflows and browser modules with their MIME types", async t => {
  const wizard = await startIsolatedWizard({ sessionToken: randomBytes(32).toString("base64url") });
  t.after(() => wizard.close());
  for (const file of ["chatgpt-plan.json", "supergrok.json", "claude.json", "local-model.json"]) {
    const response = await fetch(new URL(`/examples/n8n/${file}`, wizard.origin));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(await response.text(), await readFile(new URL(`../examples/n8n/${file}`, import.meta.url), "utf8"));
  }
  for (const path of ["/n8n-recipe.js", "/domain/n8n-connect-instructions.js", "/domain/provider-lifecycle.js"]) {
    const response = await fetch(new URL(path, wizard.origin));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.ok((await response.text()).length > 0);
  }
});
