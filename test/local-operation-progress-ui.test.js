import assert from "node:assert/strict";
import test from "node:test";

import { chatgptAccount, installed, manageLocal } from "./helpers/local-page.js";
import { makeEvent } from "./helpers/page-dom.js";

test("while something runs only what is safe can be pressed, and everything comes back afterwards", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
  let answer;
  const page = await manageLocal(installed.chatgpt(), "ChatGPT", { "POST /api/local/n8n/siwc/manage": () => new Promise((resolve) => { answer = resolve; }) });
  const add = (parent, tag, attributes) => {
    const node = page.document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    parent.append(node);
    return node;
  };
  // What the guide adds: its own layer, and a Help link beside an error.
  const help = [add(add(page.document.body, "aside", { class: "rm-guide-layer" }), "button", {}), add(page.document.body, "a", { href: "#help", "data-guide-help": "" })];
  await page.openRow("ChatGPT account");
  await page.press("Pause plan use");
  await page.press("Pause");
  assert.equal(page.document.body.dataset.working, "true");
  assert.equal(page.focused(), "operation-title");
  assert.match(page.text(page.el("operation-progress")), /Pausing ChatGPT/u);
  // Only stopping, copying a key that is on the screen and the guide stay possible.
  const main = page.el("main-content");
  assert.deepEqual(main.querySelectorAll("button, input, select, textarea").filter((control) => !control.disabled && !control.closest("[data-operation-allow]")).map(({ id }) => id), []);
  assert.ok(main.querySelectorAll("a, summary").filter((item) => item.localName === "summary" || item.href).every((item) => item.tabIndex === -1));
  // A control that appears meanwhile is locked too.
  const late = add(page.el("dashboard-services"), "button", {});
  await page.settle();
  assert.equal(late.disabled, true);
  // Enter and a click on a link do nothing; Tab still moves.
  for (const [type, key, blocked] of [["click", undefined, true], ["keydown", "Enter", true], ["keydown", "Tab", false]]) {
    const event = makeEvent(type, { key });
    page.document.querySelector("#local-dashboard-nav a").dispatchEvent(event);
    assert.equal(event.defaultPrevented, blocked, key ?? type);
  }
  for (const node of help) {
    assert.equal(node.disabled || node.hasAttribute("tabindex"), false, "Help stays usable");
    const event = makeEvent("click");
    node.dispatchEvent(event);
    assert.equal(event.defaultPrevented, false);
  }
  page.document.querySelector("#dashboard-refresh").click();
  await page.settle();
  assert.equal(page.count("/api/local/dashboard"), 1);
  t.mock.timers.tick(61_000);
  assert.match(page.text(page.el("operation-progress")), /01:01/u);
  answer({ account: chatgptAccount({ planEnabled: false }), runtimeStopped: true });
  await page.settle();
  assert.equal(page.document.body.dataset.working, "false");
  assert.equal(late.disabled, false);
  assert.equal(page.title(), "ChatGPT is paused");
  assert.equal(page.focused(), "result-title");
});
