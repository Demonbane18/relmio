// n8n's AI Assistant reaches the sidecar through the AI SDK, not through a node, so it runs here without Docker.
// The first test copies n8n 2.40.7 (ai 7.0.74, @ai-sdk/openai 4.0.20): instance-ai-verification.service.ts:139-144
// (model check) and stream-sink.ts:238-261 (chat turn, with the thinking options from apply-agent-thinking.ts:44-47).
// The next two copy n8n 2.50.9 and 3.5.6 (ai 7.0.150, @ai-sdk/openai 4.0.104, @ai-sdk/openai-compatible 3.0.77; the same
// files at both tags): the same model check, and the chat turn at stream-sink.ts:329-343.
import assert from "node:assert/strict";
import test from "node:test";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText, jsonSchema, stepCountIs, streamText, tool } from "ai";
import * as ai7150 from "ai-7.0.150";
import * as ai7185 from "ai-7.0.185";
import { createOpenAI as createOpenAI4126 } from "ai-sdk-openai-4.0.126";
import { createOpenAICompatible as createCompatible3097 } from "ai-sdk-openai-compatible-3.0.97";
import { createOpenAI as createOpenAI4104 } from "ai-sdk-openai-4.0.104";
import { ANSWER, CATALOG_MODEL, createMockUpstream, MODEL, startSidecar, TEST_KEY, TOOL_RESULT, upstreamProblems } from "./harness.mjs";

const INSTRUCTIONS = "You are the n8n Assistant.";
const calculatorTool = (sdk) => sdk.tool({
  description: "Evaluate an arithmetic expression",
  inputSchema: sdk.jsonSchema({ type: "object", properties: { input: { type: "string" } }, required: ["input"], additionalProperties: false }),
  execute: async ({ input }) => (input === "6*7" ? TOOL_RESULT : "unexpected input"),
});

async function withSidecar(t) {
  const upstream = createMockUpstream();
  const sidecar = await startSidecar({ fetchImpl: upstream.fetchImpl });
  t.after(() => sidecar.close());
  return { upstream, paths: sidecar.paths, baseURL: `http://127.0.0.1:${sidecar.port}/v1` };
}

test("the n8n AI Assistant model check and a two-step tool turn work through the sidecar", async (t) => {
  const { upstream, baseURL } = await withSidecar(t);
  const openai = createOpenAI({ baseURL, apiKey: TEST_KEY });

  const check = await generateText({ model: openai(MODEL), prompt: "Reply with OK.", maxOutputTokens: 16, abortSignal: AbortSignal.timeout(30_000) });
  assert.equal(check.text, ANSWER);
  assert.equal("max_output_tokens" in upstream.requests[0].body, false);

  const turn = streamText({
    model: openai(MODEL), instructions: INSTRUCTIONS, messages: [{ role: "user", content: "What is 6 times 7?" }],
    allowSystemInMessages: true, include: { rawChunks: true }, tools: { calculator: calculatorTool({ tool, jsonSchema }) },
    providerOptions: { openai: { reasoningEffort: "high", reasoningSummary: null } }, stopWhen: stepCountIs(2),
  });
  assert.equal(await turn.text, ANSWER);

  const [first, second] = upstream.requests.slice(1).map(({ body }) => body);
  assert.equal(upstream.requests.length, 3);
  assert.equal(first.input[0].tools[0].name, "calculator");
  assert.ok(first.include.includes("reasoning.encrypted_content"));
  // The SDK replays step 1 as item references; under store:false the sidecar must send the full items instead.
  assert.equal(second.input.some((item) => item.type === "item_reference"), false);
  assert.ok(second.input.some((item) => item.type === "reasoning" && item.encrypted_content === "encrypted_2"));
  const call = second.input.find((item) => item.type === "function_call");
  const output = second.input.find((item) => item.type === "function_call_output");
  assert.equal(output.call_id, call.call_id);
  assert.ok(JSON.stringify(output.output).includes(TOOL_RESULT));
});

// From n8n 2.43.2 the Assistant's "Self-hosted or OpenAI-compatible endpoint" option is built as a `custom/` model
// (instance-ai-settings.service.ts:1448-1464): the AI SDK's OpenAI-compatible provider on Chat Completions
// (model-factory.ts:203-232, 505-509). It sends the instructions as a system message.
test("the n8n 2.50.9 and 3.5.6 Assistant's self-hosted model check and tool turn work over Chat Completions", async (t) => {
  const { upstream, baseURL } = await withSidecar(t);
  const custom = createOpenAICompatible({ name: "custom", baseURL, apiKey: TEST_KEY });

  const check = await ai7150.generateText({ model: custom(CATALOG_MODEL), prompt: "Reply with OK.", maxOutputTokens: 16, abortSignal: AbortSignal.timeout(30_000) });
  assert.equal(check.text, ANSWER);

  const turn = ai7150.streamText({
    model: custom(CATALOG_MODEL), instructions: INSTRUCTIONS, messages: [{ role: "user", content: "What is 6 times 7?" }],
    allowSystemInMessages: true, include: { rawChunks: true }, tools: { calculator: calculatorTool(ai7150) }, stopWhen: stepCountIs(2),
  });
  assert.equal(await turn.text, ANSWER);
  assert.deepEqual(upstreamProblems(upstream.requests.slice(1), { model: CATALOG_MODEL, tool: "calculator" }), []);
  for (const { body } of upstream.requests.slice(1)) assert.deepEqual(body.input.find((item) => item.content === INSTRUCTIONS), { role: "developer", content: INSTRUCTIONS });
});

// N8N_INSTANCE_AI_MODEL=openai/<id> with N8N_INSTANCE_AI_MODEL_URL tries Responses first, with store:false and the
// requested reasoning (model-factory.ts:473-502, 274-338; apply-agent-thinking.ts picks medium for GPT-6).
test("the n8n 2.50.9 and 3.5.6 Assistant's openai/ model on a custom URL keeps working over Responses", async (t) => {
  const { upstream, baseURL } = await withSidecar(t);
  const openai = createOpenAI4104({ baseURL, apiKey: TEST_KEY });
  const turn = ai7150.streamText({
    model: openai(CATALOG_MODEL), instructions: INSTRUCTIONS, messages: [{ role: "user", content: "What is 6 times 7?" }],
    allowSystemInMessages: true, include: { rawChunks: true }, tools: { calculator: calculatorTool(ai7150) },
    providerOptions: { openai: { store: false, reasoningEffort: "medium", forceReasoning: true } }, stopWhen: stepCountIs(2),
  });
  assert.equal(await turn.text, ANSWER);
  assert.deepEqual(upstreamProblems(upstream.requests, { model: CATALOG_MODEL, tool: "calculator" }), []);
  assert.deepEqual(upstream.requests[0].body.input[1], { role: "developer", content: INSTRUCTIONS });
});

// n8n 3.6.8, 3.7.4 and 3.7.5: instance-ai-verification.service.ts and runtime/model/model-factory.ts. Simulate
// Automatic's missing-route fallback and reuse the selected adapter for the streamed tool turn.
for (const chatOnly of [false, true]) {
  const route = chatOnly ? "/v1/chat/completions" : "/v1/responses";
  test(`n8n 3.6.8, 3.7.4 and 3.7.5 Assistant verifies a custom URL and calls a tool over ${route}${chatOnly ? " after a Responses 404" : ""}`, async t => {
    const { upstream, paths, baseURL } = await withSidecar(t);
    const attempts = [];
    const options = {
      baseURL, apiKey: TEST_KEY,
      fetch(url, init) {
        const path = new URL(url).pathname;
        const body = JSON.parse(init.body);
        attempts.push(path);
        assert.equal(body.max_tokens ?? body.max_output_tokens ?? body.max_completion_tokens, undefined);
        if (path === "/v1/responses") {
          assert.equal(body.store, false);
          assert.ok(!body.input.some(item => item.type === "item_reference"));
          if (chatOnly) return new Response("Not Found", { status: 404 });
        }
        return fetch(url, init);
      },
    };
    let model = createOpenAI4126(options)(CATALOG_MODEL);
    let openai = { store: false };
    const verify = () => ai7185.generateText({
      model, prompt: "Reply with OK.", abortSignal: AbortSignal.timeout(30_000), providerOptions: { openai },
    });
    const check = await verify().catch(error => {
      if (error.statusCode !== 404 || !chatOnly) throw error;
      model = createCompatible3097({ ...options, name: "openai", includeUsage: true, supportsStructuredOutputs: true })(CATALOG_MODEL);
      openai = {};
      return verify();
    });
    assert.equal(check.text, ANSWER);
    const turn = ai7185.streamText({
      model, instructions: INSTRUCTIONS, messages: [{ role: "user", content: "What is 6 times 7?" }],
      allowSystemInMessages: true, include: { rawChunks: true }, tools: { calculator: calculatorTool(ai7185) },
      providerOptions: { openai: { ...openai, reasoningEffort: "medium", ...(!chatOnly && { forceReasoning: true }) } },
      stopWhen: ai7185.stepCountIs(2),
    });
    assert.equal(await turn.text, ANSWER);
    assert.deepEqual(attempts, [...(chatOnly ? ["/v1/responses"] : []), route, route, route]);
    assert.deepEqual(paths, [route, route, route]);
    assert.deepEqual(upstreamProblems(upstream.requests.slice(1), { model: CATALOG_MODEL, tool: "calculator", systemMessage: INSTRUCTIONS }), []);
  });
}
