import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { CONNECT_CODES, FINDING_LEVELS, NEXT_KINDS, NO_REMOTE_WRITES, connectError, finding } from "../src/domain/connect-codes.js";
import { GUIDE_ERRORS } from "../src/ui/guide/errors.js";
import { safeErrorMessage } from "../src/web/server.js";

const sentences = (text) => (text.match(/[.?](?=\s|$)/gu) ?? []).length;

test("every code is one sentence the server sends unchanged, with or without the no-writes notice", () => {
  for (const [code, entry] of Object.entries(CONNECT_CODES)) {
    assert.match(code, /^[a-z0-9_]{1,48}$/u);
    assert.ok(FINDING_LEVELS.includes(entry.level), code);
    assert.equal(sentences(entry.say), 1, `${code} says one sentence`);
    for (const message of [entry.say, `${entry.say} ${NO_REMOTE_WRITES}`]) {
      assert.ok(message.length <= 240, `${code} is ${message.length} characters`);
      assert.equal(safeErrorMessage(new Error(message)), message, code);
    }
    assert.doesNotMatch(JSON.stringify(entry), /[!\u2013\u2014]/u, `${code} keeps the brand voice`);
  }
});

test("every next step is one of the closed kinds, and links stay inside Relmio or on vendor docs", () => {
  for (const [code, { next }] of Object.entries(CONNECT_CODES)) {
    assert.ok(NEXT_KINDS.includes(next.kind), code);
    assert.ok(typeof next.text === "string" && next.text.trim(), code);
    assert.deepEqual(Object.keys(next).filter((key) => !["kind", "text", "command", "href", "link"].includes(key)), [], code);
    if (["route", "bundle"].includes(next.kind)) assert.match(next.href, /^\/[a-z-]*$/u, code);
    else assert.equal(next.href, undefined, code);
    if (next.link !== undefined) assert.match(next.link, /^https:\/\/docs\.(?:docker\.com|n8n\.io)\//u, code);
    if (next.command !== undefined) assert.equal(next.kind, "owner", `${code}: only the owner runs a command`);
  }
});

test("every code has its Help entry, titled from the table, and a troubleshooting row", async () => {
  const troubleshooting = await readFile(new URL("../docs/troubleshooting.md", import.meta.url), "utf8");
  for (const [code, entry] of Object.entries(CONNECT_CODES)) {
    const help = GUIDE_ERRORS.codes[code];
    assert.ok(help, `codes.${code} is missing`);
    assert.equal(help.title, entry.help, `codes.${code} title`);
    assert.equal(sentences(help.say), 1, `codes.${code} says one sentence`);
    assert.ok(help.steps.length >= 1 && help.steps.length <= 3, `codes.${code} has one to three steps`);
    assert.ok(troubleshooting.includes(`\`${code}\``), `${code} needs a troubleshooting row`);
  }
});

test("a finding carries the table's level and step, and may only add validated names", () => {
  assert.deepEqual(finding("n8n_stopped", { text: "The n8n container n8n-old exists on this server but is stopped.", next: { command: "docker start n8n-old" } }), {
    code: "n8n_stopped", level: "fail", flows: [],
    text: "The n8n container n8n-old exists on this server but is stopped.",
    next: { kind: "owner", command: "docker start n8n-old", text: CONNECT_CODES.n8n_stopped.next.text },
  });
  assert.deepEqual(finding("n8n_agent_reroute", { flows: ["chatgpt"] }).flows, ["chatgpt"]);
  assert.throws(() => finding("not_a_code"), TypeError);
  const error = connectError("vps_prereq_sudo", { noRemoteWrites: true });
  assert.equal(error.code, "vps_prereq_sudo");
  assert.equal(error.message, `${CONNECT_CODES.vps_prereq_sudo.say} ${NO_REMOTE_WRITES}`);
  assert.equal(connectError("ssh_scan_failed").message, CONNECT_CODES.ssh_scan_failed.say);
  assert.throws(() => connectError("__proto__"), TypeError);
});
