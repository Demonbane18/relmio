// n8n 2.50.9, 3.5.6, 3.6.8, 3.7.4 and 3.7.5 reach an OpenAI-compatible endpoint through LangChain. These tests build the models the way the
// nodes do and run them through createToolCallingAgent and AgentExecutor, the agent the AI Agent wraps, against the
// production sidecar handler. Packages as locked in n8n's pnpm-lock.yaml at all four tags: @langchain/openai 1.4.4,
// @langchain/core 1.2.8, @langchain/classic 1.0.27, openai 6.46.0. n8n's patch to @langchain/openai only changes
// empty replies and DeepSeek reasoning, so it is not applied here.
// Sources at n8n@3.5.6, the same at n8n@2.50.9 unless noted:
// - OpenAI Chat Model 1.3, Use Responses API on by default: LmChatOpenAi.node.ts:838-907.
// - AI Agent 1 to 2.3 (2 to 2.3 on 2.50.9) swaps that model on a custom base URL for ChatOpenAICompletions:
//   custom-endpoint-chat-openai.ts:13-33, called at ToolsAgent/V2/execute.ts:292. AI Agent 3 and 3.1 keep the chosen API.
// - The agent prompt: ToolsAgent/common.ts:606-637. Streaming runs through streamEvents: V2/execute.ts:396-421,
//   V3/helpers/runAgent.ts. "Force Tool Call on First Iteration": createAgentSequence.ts:36-42.
// - Custom Endpoint Chat Model 1 (2.50.0 and 3.4.0): LmChatCustomEndpoint.node.ts:180-252; its fetch drops the SDK's
//   Authorization header and sends the credential's token and n8n's context headers (auth-fetch.ts:109-164,
//   headers.ts:87-113, context-headers.ts:19-35).
import assert from "node:assert/strict";
import test from "node:test";
import { AgentExecutor, createToolCallingAgent } from "@langchain/classic/agents";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import { tool } from "@langchain/core/tools";
import { ChatOpenAI, ChatOpenAICompletions } from "@langchain/openai";
import { z } from "zod";
import { ANSWER, CATALOG_MODEL, createMockUpstream, startSidecar, TEST_KEY, TOOL_RESULT, upstreamProblems } from "./harness.mjs";

const SYSTEM = "You are a helpful assistant. Use the calculator for arithmetic.";
const CONTEXT_HEADERS = { "x-n8n-workflow-id": "RelmioCustomEndpoint", "x-n8n-workflow-name": "Relmio harness%3A custom endpoint", "x-n8n-execution-id": "7" };
const calculator = tool(async ({ input }) => (input === "6*7" ? TOOL_RESULT : "unexpected input"),
  { name: "Calculator", description: "Arithmetic", schema: z.object({ input: z.string() }) });
const prompt = ChatPromptTemplate.fromMessages([["system", "{system_message}"], ["placeholder", "{chat_history}"], ["human", "{input}"], ["placeholder", "{agent_scratchpad}"]]);

// Records what the client sent; `headers` stands in for the Custom Endpoint fetch.
const clientFetch = (sent, headers) => async (input, init) => {
  const outgoing = new Headers(init?.headers);
  if (headers) {
    outgoing.delete("authorization");
    for (const [name, value] of Object.entries(headers)) outgoing.set(name, value);
  }
  sent.push({ path: new URL(String(input)).pathname, headers: outgoing, stream: JSON.parse(init.body).stream });
  return fetch(input, { ...init, headers: outgoing });
};

// LmChatOpenAi.node.ts:838-885 with the default options. Retries change no request, so they are off.
const openAiChatModel = (baseURL, fetch) => ({ apiKey: TEST_KEY, model: CATALOG_MODEL, configuration: { baseURL, fetch },
  modelKwargs: { prompt_cache_key: undefined, safety_identifier: undefined, service_tier: undefined, top_logprobs: undefined },
  maxRetries: 0, supportsStrictToolCalling: false, useResponsesApi: true });
const customEndpointModel = (baseURL, fetch) => ({ apiKey: "custom-model-endpoint", model: CATALOG_MODEL,
  configuration: { baseURL, fetch }, maxRetries: 0, supportsStrictToolCalling: false });

const MODELS = {
  "AI Agent 2.x with the OpenAI Chat Model, rerouted to Chat Completions":
    { path: "/v1/chat/completions", build: (...args) => new ChatOpenAICompletions(openAiChatModel(...args)) },
  "AI Agent 3.x with the OpenAI Chat Model's default Responses API":
    { path: "/v1/responses", build: (...args) => new ChatOpenAI(openAiChatModel(...args)) },
  "the Custom Endpoint Chat Model in Chat Completions format":
    { path: "/v1/chat/completions", headers: true, build: (...args) => new ChatOpenAICompletions(customEndpointModel(...args)) },
  "the Custom Endpoint Chat Model in Responses format":
    { path: "/v1/responses", headers: true, build: (...args) => new ChatOpenAI({ ...customEndpointModel(...args), useResponsesApi: true }) },
};

async function withSidecar(t) {
  const upstream = createMockUpstream();
  const sidecar = await startSidecar({ fetchImpl: upstream.fetchImpl });
  t.after(() => sidecar.close());
  return { upstream, baseURL: `http://127.0.0.1:${sidecar.port}/v1` };
}

// n8n streams through streamEvents when the Chat Trigger streams; the executor's end event carries the agent's output.
async function runAgent(executor, input, streaming) {
  if (!streaming) return (await executor.invoke(input)).output;
  let output;
  for await (const event of executor.streamEvents(input, { version: "v2" })) {
    if (event.event === "on_chain_end" && event.name === "AgentExecutor") output = event.data.output;
  }
  return output;
}

for (const [name, { path, headers, build }] of Object.entries(MODELS)) {
  for (const streaming of [false, true]) {
    test(`${name}: a catalog model id, a system prompt and one tool call pass (streaming ${streaming ? "on" : "off"})`, async (t) => {
      const { upstream, baseURL } = await withSidecar(t);
      const sent = [];
      const llm = build(baseURL, clientFetch(sent, headers && { ...CONTEXT_HEADERS, authorization: `Bearer ${TEST_KEY}` }));
      const agent = createToolCallingAgent({ llm, tools: [calculator], prompt, streamRunnable: false });
      const executor = AgentExecutor.fromAgentAndTools({ agent, tools: [calculator], maxIterations: 10 });
      const output = await runAgent(executor, { input: "What is 6 times 7? Use the calculator.", system_message: SYSTEM }, streaming);

      // The Responses client answers with text blocks, which n8n joins (ToolsAgent/common.ts:360-407).
      assert.equal(typeof output === "string" ? output : output.map((block) => block.text).join(""), ANSWER);
      assert.deepEqual(sent.map((request) => [request.path, request.stream]), [[path, streaming], [path, streaming]]);
      if (headers) assert.ok(sent.every((request) => request.headers.get("x-n8n-workflow-name") === CONTEXT_HEADERS["x-n8n-workflow-name"]));
      assert.deepEqual(upstreamProblems(upstream.requests, { model: CATALOG_MODEL, tool: "Calculator" }), []);
      // LangChain sends this id's system prompt with role "system"; it has to reach upstream as a developer message.
      assert.ok(upstream.requests.every(({ body }) => body.input.some((item) => item.role === "developer" && item.content === SYSTEM)));
    });
  }
}

// n8n's agents send no named tool_choice. The only one is AI Agent 3.x's forced first call, "any", which LangChain
// turns into "required" for Chat Completions and drops on Responses (@langchain/openai chat_models/responses.js:36-53).
test("AI Agent 3.x's forced first tool call sends no named tool_choice on either route", async (t) => {
  const { upstream, baseURL } = await withSidecar(t);
  for (const name of ["AI Agent 2.x with the OpenAI Chat Model, rerouted to Chat Completions", "AI Agent 3.x with the OpenAI Chat Model's default Responses API"]) {
    const llm = MODELS[name].build(baseURL, fetch).bindTools([calculator], { tool_choice: "any" });
    const reply = await llm.invoke([new SystemMessage(SYSTEM), new HumanMessage("What is 6 times 7?")]);
    assert.equal(reply.tool_calls[0].name, "Calculator");
  }
  assert.deepEqual(upstream.requests.map(({ body }) => body.tool_choice), ["required", undefined]);
});
