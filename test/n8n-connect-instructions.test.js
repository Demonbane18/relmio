import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { N8N_LINES, connectInstructions, n8nLine } from "../src/domain/n8n-connect-instructions.js";
import { privateBaseUrl } from "../src/domain/provider-lifecycle.js";

const COMPANIONS = {
  chatgpt: { target: "n8n-openai-oauth", apiFormat: "responses", key: "ref", parents: ["AI Agent", "Basic LLM Chain"] },
  supergrok: { target: "n8n-supergrok-oauth", apiFormat: "chat-completions", key: "ref", parents: ["AI Agent", "Basic LLM Chain"] },
  claude: { target: "n8n-claude-oauth", apiFormat: "chat-completions", key: "ref", parents: ["Basic LLM Chain"] },
  "local-model": { target: "n8n-local-model", apiFormat: "chat-completions", key: "local-only", parents: ["Basic LLM Chain"] },
};
const CUSTOM_ENDPOINT_LINES = ["2.50", "3", "unknown"];
const field = (fields, id) => fields.find((entry) => entry.id === id);
const setting = (recipe, id) => field(recipe.node.settings, id)?.value;

test("n8n versions map to their lines at each boundary, and anything else is unknown", () => {
  for (const [version, line] of [
    ["1.0.0", "1"], ["1.123.106", "1"],
    ["2.0.0", "2-legacy"], ["2.49.9", "2-legacy"], ["2.50.0-rc.1", "2-legacy"],
    ["2.50.0", "2.50"], ["2.50.9", "2.50"],
    ["3.0.0", "3-early"], ["3.3.9", "3-early"], ["3.4.0-beta.1", "3-early"],
    ["3.4.0", "3"], ["3.5.6", "3"], ["3.6.1+build.7", "3"], ["4.0.0", "3"],
  ]) {
    assert.equal(n8nLine(version), line, version);
  }
  for (const value of [undefined, null, "", "latest", "2.50", "v3.4.0", "3.4.0.1", " 3.4.0", "03.4.0", "0.9.0", 3.4, {}]) {
    assert.equal(n8nLine(value), "unknown", String(value));
  }
});

test("a version line alone gives documented instructions, not a claim that a specific version was tested", () => {
  for (const [companion, expected] of Object.entries(COMPANIONS)) {
    for (const line of N8N_LINES) {
      const label = `${companion} on ${line}`;
      const { schema, line: reported, primary, alternative } = connectInstructions({ companion, line });
      assert.deepEqual([schema, reported], [1, line], label);
      assert.deepEqual([primary.id, primary.evidence, primary.visual], ["openai-credential", "documented", "openai-credential"], label);
      assert.equal(primary.credential.n8nName, "OpenAI", label);
      assert.equal(field(primary.credential.fields, "url").value, privateBaseUrl(expected.target), label);
      const key = field(primary.credential.fields, "apiKey").value;
      assert.deepEqual(key, expected.key === "ref" ? { ref: "key" } : expected.key, label);
      assert.equal(primary.apiFormat, expected.apiFormat, label);
      assert.equal(primary.responsesToggle, expected.apiFormat === "responses" ? "on" : "off", label);
      assert.equal(setting(primary, "responsesApi"), expected.apiFormat === "responses" ? "On" : "Off", label);
      assert.deepEqual(setting(primary, "model"), { ref: "model" }, label);
      assert.deepEqual(primary.node.parents, expected.parents, label);

      if (!CUSTOM_ENDPOINT_LINES.includes(line)) {
        assert.equal(alternative, null, label);
        continue;
      }
      // Never primary until a recorded test qualifies it.
      assert.deepEqual([alternative.id, alternative.evidence, alternative.responsesToggle], ["custom-endpoint", "documented", "none"], label);
      assert.equal(alternative.credential.n8nName, "Custom Model Endpoint", label);
      assert.equal(alternative.node.n8nName, "Custom Endpoint Chat Model", label);
      assert.deepEqual(alternative.node.parents, expected.parents, label);
      assert.equal(field(alternative.credential.fields, "url").value, privateBaseUrl(expected.target), label);
      assert.equal(field(alternative.credential.fields, "authentication").value, expected.key === "ref" ? "Bearer Token" : "None", label);
      assert.deepEqual(field(alternative.credential.fields, "apiKey")?.value, expected.key === "ref" ? { ref: "key" } : undefined, label);
      assert.equal(setting(alternative, "apiFormat"), expected.apiFormat === "responses" ? "Responses" : "Chat Completions", label);
    }
  }
});

test("Claude stays a text-only Basic LLM Chain with its retry, timeout and batch limits", () => {
  for (const line of N8N_LINES) {
    const { primary, alternative, notes } = connectInstructions({ companion: "claude", line });
    for (const recipe of [primary, alternative].filter(Boolean)) {
      assert.deepEqual([setting(recipe, "maxRetries"), setting(recipe, "timeout"), setting(recipe, "batchSize")], ["0", "135000", "1"], line);
    }
    assert.ok(notes.some(({ code }) => code === "text_only"), line);
  }
  assert.equal(connectInstructions({ companion: "supergrok", line: "3" }).notes.some(({ code }) => code === "text_only"), false);
});

test("only recorded companion, node and n8n version combinations have test evidence", () => {
  for (const version of ["2.40.7", "2.42.5", "2.50.9", "2.50.17", "3.5.6", "3.6.8", "3.7.4", "3.7.5"]) {
    const { primary, alternative, notes } = connectInstructions({ companion: "chatgpt", version });
    assert.equal(primary.evidence, "tested", version);
    if (alternative) assert.equal(alternative.evidence, "tested", version);
    assert.ok(!notes.some(note => note.code.endsWith("_untested")), version);
  }
  for (const [companion, version] of [["chatgpt", "2.50.10"], ["chatgpt", "3.5.6-rc.1"],
    ["supergrok", "2.36.8"], ["claude", "2.44.6"], ["local-model", "2.50.17"]]) {
    const { primary, alternative, notes } = connectInstructions({ companion, version, line: n8nLine(version) });
    for (const recipe of [primary, alternative].filter(Boolean)) assert.equal(recipe.evidence, "documented", companion);
    assert.ok(notes.some(note => note.code === "n8n_version_untested"));
  }
  assert.equal(connectInstructions({ companion: "claude", version: "2.46.4" }).primary.evidence, "tested");
  assert.throws(() => connectInstructions({ companion: "chatgpt", version: "2.42.5", line: "3" }), TypeError);
});

test("notes say what is untested on each line", () => {
  const codes = (companion, line) => connectInstructions({ companion, line }).notes.map(({ code }) => code);
  assert.deepEqual(codes("supergrok", "2-legacy"), ["n8n_version_untested"]);
  assert.deepEqual(codes("supergrok", "1"), ["n8n_version_untested"]);
  assert.deepEqual(codes("supergrok", "3-early"), ["n8n_version_untested"]);
  assert.deepEqual(codes("supergrok", "3"), ["n8n_version_untested", "custom_endpoint_untested", "custom_endpoint_context_headers"]);
  assert.deepEqual(codes("chatgpt", "2.50"),
    ["n8n_version_untested", "n8n_agent_reroute", "custom_endpoint_untested", "custom_endpoint_context_headers"]);
  assert.deepEqual(codes("local-model", "unknown"),
    ["n8n_version_unknown", "tools_unknown", "custom_endpoint_version", "custom_endpoint_untested", "custom_endpoint_context_headers"]);
  for (const line of N8N_LINES) {
    for (const { text } of connectInstructions({ companion: "chatgpt", line }).notes) {
      assert.ok(typeof text === "string" && text.length > 0, line);
    }
  }
});

test("instructions refuse unknown companions and lines and never share state between calls", () => {
  for (const input of [undefined, {}, { companion: "gemini", line: "3" }, { companion: "chatgpt", line: "2.49" }, { companion: "toString", line: "3" }]) {
    assert.throws(() => connectInstructions(input), TypeError);
  }
  const first = connectInstructions({ companion: "claude", line: "3" });
  first.primary.node.parents.push("AI Agent");
  first.primary.node.settings[2].value = "5";
  const second = connectInstructions({ companion: "claude", line: "3" });
  assert.deepEqual(second.primary.node.parents, ["Basic LLM Chain"]);
  assert.equal(setting(second.primary, "maxRetries"), "0");
});

test("the instructions and everything they import load in a browser", async () => {
  const seen = new Set();
  const visit = async (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    const source = await readFile(url, "utf8");
    for (const [, specifier] of source.matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s+["']([^"']+)["']/gmu)) {
      assert.match(specifier, /^\.\.?\/[\w./-]+\.js$/u, `${url.pathname} imports ${specifier}`);
      await visit(new URL(specifier, url));
    }
    assert.doesNotMatch(source, /\bimport\s*\(|\brequire\s*\(|\bprocess\.|\bBuffer\b/u, url.pathname);
  };
  await visit(new URL("../src/domain/n8n-connect-instructions.js", import.meta.url));
});
