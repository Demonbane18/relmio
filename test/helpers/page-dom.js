import { readFile } from "node:fs/promises";

// A small DOM for a wizard page: enough to run the page's real script on its real markup against a fake
// wizard API, so a test presses what a person presses and reads what the page shows. There is no layout.
// An element is visible when nothing around it is hidden, closed or, as the page says, covered.

const VOID = new Set(["area", "br", "col", "hr", "img", "input", "link", "meta"]);
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (text) => text.replace(/&(?:amp|lt|gt|quot|#39);/gu, (entity) => ENTITIES[entity]);
const camel = (name) => name.replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase());
const kebab = (name) => name.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);

class Events {
  #handlers = [];
  addEventListener(type, run, options) { this.#handlers.push({ type, run, capture: options === true || options?.capture === true, once: options?.once === true }); }
  removeEventListener(type, run) { this.#handlers = this.#handlers.filter((item) => item.type !== type || item.run !== run); }
  call(event, capture) {
    for (const item of [...this.#handlers]) {
      if (event.stopped || item.type !== event.type || (capture !== undefined && item.capture !== capture)) continue;
      if (item.once) this.#handlers = this.#handlers.filter((other) => other !== item);
      event.currentTarget = this;
      item.run.call(this, event);
    }
  }
}

export function makeEvent(type, init = {}) {
  return { type, bubbles: true, button: 0, isTrusted: true, defaultPrevented: false, stopped: false, ...init,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.held = true; },
    stopImmediatePropagation() { this.stopped = true; } };
}

function parseSelector(selector, scope = null) {
  return selector.split(/,(?![^(]*\))/u).map((part) => {
    const steps = [];
    let direct = false;
    for (const token of part.trim().match(/>|(?:\[[^\]]*\]|\([^)]*\)|[^\s>[(])+/gu)) {
      if (token === ">") { direct = true; continue; }
      const tests = [];
      for (const [, tag, id, name, attribute, operator, quoted, bare, pseudo, argument] of token.matchAll(
        /^([a-z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:(~?=)(?:"([^"]*)"|'[^']*'|([\w-]+)))?\]|:([\w-]+)(?:\(([^)]*)\))?/gu)) {
        const value = quoted ?? bare;
        if (tag) tests.push((node) => node.localName === tag);
        else if (id) tests.push((node) => node.id === id);
        else if (name) tests.push((node) => node.classList.contains(name));
        else if (attribute) tests.push((node) => node.hasAttribute(attribute) && (value === undefined ||
          (operator === "~=" ? node.getAttribute(attribute).split(/\s+/u).includes(value) : node.getAttribute(attribute) === value)));
        else if (pseudo === "not") { const inner = parseSelector(argument); tests.push((node) => !matches(node, inner)); }
        else if (pseudo === "is") { const inner = parseSelector(argument); tests.push((node) => matches(node, inner)); }
        else if (pseudo === "checked") tests.push((node) => node.checked === true);
        else if (pseudo === "scope") tests.push((node) => node === scope);
        else throw new Error(`Unsupported selector ${selector}`);
      }
      steps.push({ direct, tests });
      direct = false;
    }
    return steps;
  });
}

function matches(node, parsed) {
  return parsed.some((steps) => {
    const from = (current, index) => {
      if (!steps[index].tests.every((test) => test(current))) return false;
      if (index === 0) return true;
      for (let parent = current.parentElement; parent; parent = parent.parentElement) {
        if (from(parent, index - 1)) return true;
        if (steps[index].direct) return false;
      }
      return false;
    };
    return from(node, steps.length - 1);
  });
}

class Node extends Events {
  parentElement = null;
  get isConnected() { return this.ownerDocument.documentElement.contains(this); }
  remove() {
    const parent = this.parentElement;
    if (!parent) return;
    parent.childNodes.splice(parent.childNodes.indexOf(this), 1);
    this.parentElement = null;
    this.ownerDocument.mutated("childList", parent);
  }
  before(...nodes) { this.#beside(nodes, 0); }
  after(...nodes) { this.#beside(nodes, 1); }
  #beside(nodes, offset) {
    const parent = this.parentElement;
    for (const node of nodes) node.remove();
    parent.insert(parent.childNodes.indexOf(this) + offset, nodes);
  }
}

class Text extends Node {
  nodeType = 3;
  constructor(document, data) { super(); this.ownerDocument = document; this.data = data; }
  get textContent() { return this.data; }
}

class Element extends Node {
  nodeType = 1;
  childNodes = [];
  attrs = new Map();
  style = { setProperty() {} };
  #open = false;
  #selected = false;
  #value = null;
  #checked = null;
  validationMessage = "";
  constructor(document, localName) {
    super();
    this.ownerDocument = document;
    this.localName = localName;
    this.tagName = localName.toUpperCase();
    this.dataset = new Proxy({}, {
      get: (_, key) => this.getAttribute(`data-${kebab(key)}`) ?? undefined,
      set: (_, key, value) => { this.setAttribute(`data-${kebab(key)}`, value); return true; },
      deleteProperty: (_, key) => { this.removeAttribute(`data-${kebab(key)}`); return true; },
      has: (_, key) => this.hasAttribute(`data-${kebab(key)}`),
      ownKeys: () => [...this.attrs.keys()].filter((name) => name.startsWith("data-")).map((name) => camel(name.slice(5))),
      getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }),
    });
    const names = () => (this.getAttribute("class") ?? "").split(/\s+/u).filter(Boolean);
    this.classList = {
      contains: (name) => names().includes(name),
      add: (...added) => this.setAttribute("class", [...new Set([...names(), ...added])].join(" ")),
      remove: (...removed) => this.setAttribute("class", names().filter((name) => !removed.includes(name)).join(" ")),
      toggle: (name, on = !names().includes(name)) => { if (on) this.classList.add(name); else this.classList.remove(name); return on; },
    };
  }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  hasAttribute(name) { return this.attrs.has(name); }
  setAttribute(name, value) { this.attrs.set(name, String(value)); this.ownerDocument.mutated("attributes", this, name); }
  removeAttribute(name) { if (this.attrs.delete(name)) this.ownerDocument.mutated("attributes", this, name); }
  toggleAttribute(name, on = !this.hasAttribute(name)) { if (on) this.setAttribute(name, ""); else this.removeAttribute(name); }
  get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0] ?? null; }
  // Every element inside, in document order, until `visit` returns one.
  walk(visit) {
    for (const node of this.childNodes) {
      if (node.nodeType !== 1) continue;
      if (visit(node)) return node;
      const inner = node.walk(visit);
      if (inner) return inner;
    }
    return null;
  }
  insert(index, nodes) {
    const added = nodes.flat().map((node) => typeof node === "object" ? node : new Text(this.ownerDocument, String(node)));
    for (const node of added) { node.remove(); node.parentElement = this; }
    this.childNodes.splice(index, 0, ...added);
    if (this.localName === "select") for (const node of added) if (node.#selected) this.value = node.value;
    // A stylesheet that a module adds is there at once.
    for (const node of added) if (node.localName === "link") setImmediate(() => node.call(makeEvent("load", { target: node })));
    this.ownerDocument.mutated("childList", this, null, added);
  }
  append(...nodes) { for (const node of nodes) this.insert(this.childNodes.length - (node.parentElement === this ? 1 : 0), [node]); }
  prepend(...nodes) { for (const node of nodes) node.remove?.(); this.insert(0, nodes); }
  replaceChildren(...nodes) {
    for (const node of [...this.childNodes]) node.remove();
    this.#value = null;
    this.append(...nodes);
  }
  contains(node) { for (let current = node; current; current = current.parentElement) if (current === this) return true; return false; }
  get textContent() { return this.childNodes.map((node) => node.textContent).join(""); }
  set textContent(text) { this.replaceChildren(...(text === "" ? [] : [new Text(this.ownerDocument, String(text))])); }
  matches(selector) { return matches(this, parseSelector(selector)); }
  closest(selector) { const parsed = parseSelector(selector); for (let node = this; node; node = node.parentElement) if (matches(node, parsed)) return node; return null; }
  querySelectorAll(selector) {
    const parsed = parseSelector(selector, this);
    const found = [];
    this.walk((node) => { if (matches(node, parsed)) found.push(node); });
    return found;
  }
  querySelector(selector) { const parsed = parseSelector(selector, this); return this.walk((node) => matches(node, parsed)); }

  get options() { return this.querySelectorAll("option"); }
  add(option) { this.append(option); }
  get selected() { return this.parentElement ? this.parentElement.value === this.value : this.#selected; }
  set selected(on) { this.#selected = Boolean(on); }
  get selectedIndex() { return this.options.findIndex((option) => option.value === this.value); }
  get value() {
    if (this.localName === "select") {
      const values = this.options.map((option) => option.value);
      return this.#value === null ? values[0] ?? "" : values.includes(this.#value) ? this.#value : "";
    }
    if (this.localName === "option") return this.getAttribute("value") ?? this.textContent;
    return this.#value ?? this.getAttribute("value") ?? "";
  }
  set value(value) { if (this.localName === "option") this.setAttribute("value", value); else this.#value = String(value); }
  get checked() { return this.type === "checkbox" || this.type === "radio" ? this.#checked ?? this.hasAttribute("checked") : undefined; }
  set checked(on) { this.#checked = Boolean(on); }
  get disabled() { return ["button", "input", "select", "textarea", "option"].includes(this.localName) ? this.hasAttribute("disabled") : undefined; }
  set disabled(on) { this.toggleAttribute("disabled", Boolean(on)); }
  get readOnly() { return ["input", "textarea"].includes(this.localName) ? this.hasAttribute("readonly") : undefined; }
  set readOnly(on) { this.toggleAttribute("readonly", Boolean(on)); }
  get open() { return this.#open; }
  set open(on) {
    if (this.#open === Boolean(on)) return;
    this.#open = Boolean(on);
    if (this.localName !== "details") return;
    if (on && this.name) for (const other of this.ownerDocument.querySelectorAll(`details[name="${this.name}"]`)) if (other !== this) other.open = false;
    setImmediate(() => this.call(makeEvent("toggle", { bubbles: false, target: this })));
  }
  showModal() { this.#open = true; }
  close() {
    if (!this.#open) return;
    this.#open = false;
    setImmediate(() => this.call(makeEvent("close", { bubbles: false, target: this })));
  }

  // Shown on the screen: nothing around it is hidden, closed, or under the working view.
  checkVisibility() {
    for (let node = this, inner = null; node; inner = node, node = node.parentElement) {
      if (node.hasAttribute("hidden")) return false;
      if (inner && ["details", "dialog"].includes(node.localName) && !node.open && inner.localName !== "summary") return false;
      if (node.localName === "dialog" && !node.open) return false;
      if (this.ownerDocument.covered(node)) return false;
    }
    return this.isConnected;
  }
  getClientRects() { return this.checkVisibility() ? [{}] : []; }
  getBoundingClientRect() { return { top: 100, bottom: 130 }; }
  scrollIntoView() {}
  get tabIndex() { return Number(this.getAttribute("tabindex") ?? (["a", "button", "input", "select", "textarea", "summary"].includes(this.localName) ? 0 : -1)); }
  set tabIndex(value) { this.setAttribute("tabindex", value); }
  focus() {
    const focusable = this.hasAttribute("tabindex") || ["a", "button", "input", "select", "textarea", "summary"].includes(this.localName);
    if (focusable && !this.disabled && this.checkVisibility()) this.ownerDocument.focused = this;
  }
  select() {}
  setCustomValidity(message) { this.validationMessage = message; }
  checkValidity() { return this.disabled || !Object.values(this.validity).some(Boolean); }
  get validity() {
    const { value } = this;
    const number = this.type === "number" && value !== "";
    return { valueMissing: this.hasAttribute("required") && value === "", customError: this.validationMessage !== "",
      rangeUnderflow: number && this.hasAttribute("min") && Number(value) < Number(this.min),
      rangeOverflow: number && this.hasAttribute("max") && Number(value) > Number(this.max) };
  }
  reportValidity() {
    if (this.localName !== "form") return this.checkValidity();
    const invalid = this.querySelectorAll("input, select, textarea").filter((field) => !field.reportValidity());
    for (const field of invalid) field.dispatchEvent(makeEvent("invalid", { bubbles: false }));
    return invalid.length === 0;
  }

  dispatchEvent(event) {
    event.target = this;
    const path = [];
    for (let node = this; node; node = node.parentElement) path.push(node);
    path.push(this.ownerDocument);
    for (const node of [...path].reverse()) if (!event.stopped) node.call(event, true);
    for (const node of event.bubbles ? path : [this]) {
      if (event.stopped || event.held) break;
      node[`on${event.type}`]?.(event);
      node.call(event, false);
    }
    return !event.defaultPrevented;
  }
  click() {
    if (this.disabled) return;
    const box = this.type === "checkbox" ? this : this.localName === "label" ? this.querySelector("input[type=checkbox]") : null;
    if (box && !box.disabled) box.checked = !box.checked;
    const go = this.dispatchEvent(makeEvent("click"));
    if (box && go) for (const type of ["input", "change"]) box.dispatchEvent(makeEvent(type));
    if (go && this.localName === "summary") this.parentElement.open = !this.parentElement.open;
    if (go && this.localName === "button" && this.type === "submit") {
      const form = this.hasAttribute("form") ? this.ownerDocument.getElementById(this.getAttribute("form")) : this.closest("form");
      if (form?.reportValidity()) form.dispatchEvent(makeEvent("submit"));
    }
  }
}
for (const name of ["id", "name", "type", "target", "rel", "title", "min", "max", "download"]) {
  Object.defineProperty(Element.prototype, name, {
    get() { return this.getAttribute(name) ?? (name === "type" && this.localName === "button" ? "submit" : ""); },
    set(value) { this.setAttribute(name, value); },
  });
}
for (const [property, attribute] of [["className", "class"], ["href", "href"], ["src", "src"], ["dateTime", "datetime"]]) {
  Object.defineProperty(Element.prototype, property, {
    get() { return this.getAttribute(attribute) ?? ""; },
    set(value) { this.setAttribute(attribute, value); },
  });
}
Object.defineProperty(Element.prototype, "hidden", {
  get() { return this.hasAttribute("hidden"); },
  set(on) { this.toggleAttribute("hidden", Boolean(on)); },
});

class Document extends Events {
  covered = () => false;
  hidden = false;
  focused = null;
  observers = new Set();
  ownerDocument = this;
  constructor(html) {
    super();
    this.documentElement = new Element(this, "html");
    let parent = this.documentElement;
    for (const [, comment, close, open, attributes, text] of html.matchAll(/(<!--[\s\S]*?-->|<!doctype[^>]*>)|<\/([a-z0-9]+)>|<([a-z0-9]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gu)) {
      if (comment) continue;
      if (text !== undefined) { if (text.trim() || parent.localName === "pre") parent.childNodes.push(Object.assign(new Text(this, decode(text.replace(/\s+/gu, " "))), { parentElement: parent })); }
      else if (close) { if (close !== "html") parent = parent.parentElement; }
      else {
        const node = open === "html" ? this.documentElement : new Element(this, open);
        for (const [, name, value = ""] of attributes.matchAll(/([\w:-]+)(?:="([^"]*)")?/gu)) node.attrs.set(name, decode(value));
        if (open === "html") continue;
        node.parentElement = parent;
        parent.childNodes.push(node);
        if (!VOID.has(open)) parent = node;
      }
    }
  }
  get head() { return this.documentElement.children.find((node) => node.localName === "head"); }
  get body() { return this.documentElement.children.find((node) => node.localName === "body"); }
  get activeElement() { return this.focused?.checkVisibility() ? this.focused : this.body; }
  createElement(name) { return new Element(this, name); }
  getElementById(id) { return this.documentElement.walk((node) => node.attrs.get("id") === id); }
  querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  querySelector(selector) { return this.documentElement.querySelector(selector); }
  execCommand() { return false; }
  mutated(type, target, attributeName, addedNodes = []) {
    for (const observer of this.observers) observer.see({ type, target, attributeName, addedNodes });
  }
}


export const SESSION = "L".repeat(43);
export const failure = (message, details = {}) => Object.assign(new Error(message), details);
let instances = 0;

// Opens src/ui/<html> with src/ui/<script>. `api` maps "GET /path" to an answer or a function of the
// request body; an Error with a status becomes a failed answer. Every request is kept in `page.requests`.
export async function openPage({ html, script, path, api = {}, intent = null, hash = "", session = SESSION, clipboard = [], covered }) {
  const markup = await readFile(new URL(`../../src/ui/${html}`, import.meta.url), "utf8");
  const document = new Document(markup.replaceAll("__RELMIO_PACKAGE_VERSION__", "0.0.0"));
  if (covered) document.covered = (node) => covered(node, document);
  const requests = [];
  const routes = { "GET /api/local/project-meta": { stars: null }, ...api };
  // A page's own clocks never keep the test process open.
  const loose = (start) => (...args) => { const timer = start(...args); timer?.unref?.(); return timer; };
  const visits = [];
  const window = Object.assign(new Events(), {
    document, innerHeight: 720, scrollTo() {}, confirm: () => true, matchMedia: () => ({ matches: false }), open: () => null,
    // A timer without a delay is due by the time the page settles.
    setTimeout: loose((run, delay = 0) => delay > 0 ? globalThis.setTimeout(run, delay) : globalThis.setImmediate(run)),
    clearTimeout: (id) => globalThis.clearTimeout(id),
    setInterval: loose((...args) => globalThis.setInterval(...args)), clearInterval: (id) => globalThis.clearInterval(id),
    requestAnimationFrame: (run) => globalThis.setImmediate(run), crypto: globalThis.crypto,
    btoa: (text) => globalThis.btoa(text), location: { pathname: path, hash, reload() { visits.push(window.location.pathname); } },
    history: { state: session ? { relmioWizardSession: session, ...(intent ? { relmioWizardIntent: intent } : {}) } : null,
      replaceState(value, _, url) { this.state = value; if (typeof url === "string" && url.startsWith("#")) window.location.hash = url; },
      pushState(value, _, url) { this.state = value; if (url) window.location.pathname = url; } },
  });
  const globals = {
    document, window, history: window.history, location: window.location,
    navigator: { clipboard: { writeText: async (text) => { clipboard.push(text); } } },
    Option: function Option(text, value) { const option = document.createElement("option"); option.textContent = text; option.value = value; return option; },
    MutationObserver: class {
      constructor(run) { this.run = run; this.records = []; }
      observe(root, options) { (this.watched ??= []).push({ root, options }); document.observers.add(this); }
      disconnect() { document.observers.delete(this); this.watched = []; this.records = []; }
      takeRecords() { return this.records.splice(0); }
      see(record) {
        const seen = this.watched.some(({ root, options }) => (options.subtree ? root.contains(record.target) : root === record.target) &&
          options[record.type] && (record.type !== "attributes" || !options.attributeFilter || options.attributeFilter.includes(record.attributeName)));
        if (seen && this.records.push(record) === 1) queueMicrotask(() => { const records = this.takeRecords(); if (records.length) this.run(records); });
      }
    },
    fetch: async (url, { method = "GET", body, keepalive } = {}) => {
      const request = { path: url, method, body: body === undefined ? undefined : JSON.parse(body), ...(keepalive && { keepalive }) };
      requests.push(request);
      const key = `${method} ${url.split("?")[0]}`;
      if (!Object.hasOwn(routes, key)) throw new Error(`No fake answer for ${key}`);
      let answer = routes[key];
      try {
        if (typeof answer === "function") answer = await answer(request.body, request);
      } catch (error) { answer = error; }
      return answer instanceof Error
        ? { ok: false, status: answer.status ?? 400, json: async () => ({ ...answer, error: answer.message }) }
        : { ok: true, status: 200, json: async () => structuredClone(answer) };
    },
  };
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  instances += 1;
  await import(`../../src/ui/${script}?page=${instances}`);

  const page = {
    document, window, requests, routes, clipboard,
    // The wizard pages this one opened.
    visits,
    el: (id) => document.getElementById(id),
    // Lets every answer that needs no waiting arrive.
    async settle() { for (let turn = 0; turn < 12; turn += 1) await new Promise((resolve) => setImmediate(resolve)); },
    find(target) { return typeof target !== "string" ? target : /^[#.[]/u.test(target) ? document.querySelector(target) : page.button(target); },
    async press(target) {
      const node = page.find(target);
      if (!node?.checkVisibility()) throw new Error(`${target} is not on the screen:\n${page.text()}`);
      if (node.disabled) throw new Error(`${target} is off`);
      node.focus();
      node.click();
      await page.settle();
    },
    // A visible button, link or summary by the words a person reads or a screen reader says.
    button(label) {
      const said = (node) => [node.getAttribute("aria-label"), node.textContent.replace(/\s*\(opens in a new tab\)/u, "").trim()];
      return document.querySelectorAll("button, a, summary").find((node) => node.checkVisibility() && said(node).includes(label)) ?? null;
    },
    async type(id, value) {
      const field = page.el(id);
      if (!field.checkVisibility() || field.disabled) throw new Error(`${id} takes no input now:\n${page.text()}`);
      field.value = value;
      for (const type of ["input", "change"]) field.dispatchEvent(makeEvent(type));
      await page.settle();
    },
    shows: (target) => Boolean(page.find(target)?.checkVisibility()),
    // What the page's main part shows by default. Text only for screen readers is left out.
    text(root = document.getElementById("main-content")) {
      const read = (node) => node.nodeType === 3 ? node.data
        : !node.checkVisibility() || node.classList.contains("rm-visually-hidden") || ["option", "noscript"].includes(node.localName) ? ""
          : `${node.localName === "span" || node.localName === "a" || node.localName === "strong" ? "" : "\n"}${node.childNodes.map(read).join("")} `;
      return read(root).replace(/[ \t]+/gu, " ").replace(/\s*\n\s*/gu, "\n").trim();
    },
    sent: (url) => requests.filter((request) => request.path === url).map((request) => request.body),
    last: (url) => requests.findLast((request) => request.path === url)?.body,
    count: (url) => requests.filter((request) => request.path === url).length,
  };
  await page.settle();
  return page;
}
