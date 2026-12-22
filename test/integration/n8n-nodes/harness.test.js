import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { LOCAL_N8N_STACK_IMAGES } from "../../../src/templates/local-n8n-stack/index.js";
import { ANSWER, checkExecution, createMockUpstream, MODEL, parseExecuteOutput, startSidecar, TEST_KEY, TOOL_ARGUMENTS, TOOL_RESULT, WORKFLOWS } from "./harness.mjs";
import { cleanupCommands, containerArgs, IMAGES, workflowsFor } from "./run.mjs";

const calculator = { type: "function", name: "Calculator", description: "Arithmetic", parameters: { type: "object", properties: { input: { type: "string" } } } };

async function withSidecar(t) {
  const upstream = createMockUpstream();
  const sidecar = await startSidecar({ fetchImpl: upstream.fetchImpl });
  t.after(() => sidecar.close());
  const post = (path, body) => fetch(`http://127.0.0.1:${sidecar.port}/v1${path}`, {
    method: "POST", headers: { authorization: `Bearer ${TEST_KEY}`, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { upstream, post, paths: sidecar.paths };
}

test("a Responses tool turn through the real sidecar rebuilds the mock's empty terminal output", async (t) => {
  const { upstream, post, paths } = await withSidecar(t);
  const fixture = JSON.parse(await readFile(new URL("n8n/workflows/agent-responses.json", import.meta.url), "utf8"));
  const prompt = fixture.nodes.find((node) => node.name === "AI Agent").parameters.options.systemMessage;
  const input = [{ role: "system", content: prompt }, { role: "user", content: "6 times 7?" }];
  const first = await post("/responses", { model: MODEL, input, tools: [calculator] });
  assert.equal(first.status, 200);
  const call = (await first.json()).output.find((item) => item.type === "function_call");
  assert.deepEqual([call.name, call.arguments], ["Calculator", TOOL_ARGUMENTS]);
  const sent = upstream.requests[0].body;
  assert.deepEqual([sent.store, sent.stream, sent.tools, sent.input[0].type, sent.input[0].tools[0].name], [false, true, undefined, "additional_tools", "Calculator"]);

  const second = await post("/responses", { model: MODEL, tools: [calculator],
    input: [...input, call, { type: "function_call_output", call_id: call.call_id, output: TOOL_RESULT }] });
  const message = (await second.json()).output.find((item) => item.type === "message");
  assert.equal(message.content[0].text, ANSWER);
  const spec = WORKFLOWS.find(({ id }) => id === fixture.id);
  const run = { data: { resultData: { runData: { "AI Agent": [{ data: { main: [[{ json: { output: message.content[0].text } }]] } }] } } } };
  assert.deepEqual(checkExecution(spec, run, upstream.requests, paths), []);
  assert.notDeepEqual(checkExecution(spec, run, upstream.requests, ["/v1/responses", "/v1/chat/completions"]), []);
  assert.deepEqual(paths, ["/v1/responses", "/v1/responses"]);
  const secondInput = upstream.requests[1].body.input;
  const developer = secondInput.find((item) => item.content === prompt);
  developer.role = "user";
  assert.notDeepEqual(checkExecution(spec, run, upstream.requests, paths), []);
  developer.role = "developer";
  developer.content = "Different instructions";
  assert.notDeepEqual(checkExecution(spec, run, upstream.requests, paths), []);
  secondInput.splice(secondInput.indexOf(developer), 1);
  assert.notDeepEqual(checkExecution(spec, run, upstream.requests, paths), []);
});

test("Chat Completions through the real sidecar gets the mock's answer and streamed tool call", async (t) => {
  const { upstream, post, paths } = await withSidecar(t);
  const plain = await post("/chat/completions", { model: MODEL, messages: [{ role: "user", content: "Hi" }] });
  assert.equal((await plain.json()).choices[0].message.content, ANSWER);
  const streamed = await post("/chat/completions", { model: MODEL, stream: true, messages: [{ role: "user", content: "6 times 7?" }],
    tools: [{ type: "function", function: { name: "Calculator", parameters: calculator.parameters } }] });
  const chunks = (await streamed.text()).split("\n").filter((line) => line.startsWith("data: {")).map((line) => JSON.parse(line.slice(6)));
  assert.equal(chunks.find((chunk) => chunk.choices[0]?.delta?.tool_calls?.[0]?.id)?.choices[0].delta.tool_calls[0].function.name, "Calculator");
  assert.equal(chunks.at(-1).choices[0].finish_reason, "tool_calls");
  assert.deepEqual(paths, ["/v1/chat/completions", "/v1/chat/completions"]);
  assert.deepEqual(upstream.requests.map(({ body }) => [body.store, body.stream]), [[false, true], [false, true]]);
});

test("checkExecution names every way a run can fail", () => {
  const paths = ["/v1/responses"];
  const spec = { outputs: { "AI Agent": (json) => json?.output }, tool: "Calculator", paths };
  const run = (output, error) => ({ data: { resultData: { error, runData: { "AI Agent": [{ data: { main: [[{ json: { output: "step" } }]] } }, { data: { main: [[{ json: { output } }]] } }] } } } });
  const offer = { model: MODEL, store: false, stream: true, input: [{ type: "additional_tools", role: "developer", tools: [calculator] }] };
  const answer = { model: MODEL, store: false, stream: true, input: [{ type: "function_call_output", call_id: "c", output: `{"response":"${TOOL_RESULT}"}` }] };
  const requests = [{ body: offer }, { body: answer }];
  assert.deepEqual(checkExecution(spec, run(ANSWER), requests, paths), []);
  for (const [actual, input, problem] of [
    [run("other"), requests, /AI Agent returned "other"/u],
    [run(ANSWER, { message: "Bad request" }), requests, /execution error: Bad request/u],
    [run(ANSWER), [], /saw no request/u],
    [run(ANSWER), [{ body: { ...offer, store: undefined } }, { body: answer }], /store is not false/u],
    [run(ANSWER), [{ body: { ...offer, model: "gpt-other" } }, { body: answer }], /model "gpt-other"/u],
    [run(ANSWER), [{ body: { ...offer, tools: [calculator] } }, { body: answer }], /outside additional_tools/u],
    [run(ANSWER), [{ body: offer }, { body: { ...answer, input: [...answer.input, { type: "item_reference", id: "rs_1" }] } }], /item_reference/u],
    [run(ANSWER), [{ body: { ...offer, input: [] } }, { body: answer }], /did not offer Calculator/u],
    [run(ANSWER), [{ body: offer }, { body: { ...answer, input: [] } }], /result 42/u],
    [run(ANSWER), [{ body: { ...offer, input: [...offer.input, { type: "message", role: "system", content: "x" }] } }, { body: answer }], /system message reached upstream/u],
  ]) assert.match(checkExecution(spec, actual, input, paths).join("\n"), problem);
});

test("parseExecuteOutput reads the run from n8n's JSON log lines and refuses output without one", () => {
  const run = { data: { resultData: { runData: {} } }, status: "success" };
  const lines = [JSON.stringify({ level: "info", message: "Initializing n8n process" }), "not json",
    JSON.stringify({ level: "info", message: JSON.stringify(run, null, 2) }), JSON.stringify({ level: "info", message: "{ not a run" })];
  assert.deepEqual(parseExecuteOutput(lines.join("\n")), run);
  assert.throws(() => parseExecuteOutput(lines.slice(0, 2).join("\n")), /no execution result/u);
});

test("each workflow file meets the n8n CLI's import and execute rules and has a check", async () => {
  // The rules are the same at n8n@2.40.7 and n8n@3.5.6.
  const dir = new URL("n8n/", import.meta.url);
  const credentials = new Set(JSON.parse(await readFile(new URL("credentials.json", dir), "utf8")).map(({ id }) => id));
  const ids = [];
  for (const folder of ["workflows", "workflows-2.50"]) {
    for (const file of (await readdir(new URL(`${folder}/`, dir))).filter((name) => name.endsWith(".json"))) {
      const workflow = JSON.parse(await readFile(new URL(`${folder}/${file}`, dir), "utf8"));
      const names = workflow.nodes.map((node) => node.name);
      ids.push(workflow.id);
      // isWorkflowIdValid (cli/src/utils.ts), findCliWorkflowStart, and workflow-structure-validation.ts.
      assert.ok(workflow.id.length > 0 && workflow.id.length <= 21, file);
      assert.equal(workflow.active, false, file);
      assert.ok(workflow.nodes.some((node) => node.type === "n8n-nodes-base.manualTrigger"), file);
      assert.equal(new Set(names).size, names.length, file);
      assert.equal(new Set(workflow.nodes.map((node) => node.id)).size, names.length, file);
      for (const node of workflow.nodes) {
        assert.ok(Array.isArray(node.position) && node.position.length === 2, `${file} ${node.name}`);
        for (const reference of Object.values(node.credentials ?? {})) assert.ok(credentials.has(reference.id), `${file} ${node.name}`);
      }
      for (const [source, outputs] of Object.entries(workflow.connections)) {
        assert.ok(names.includes(source), `${file} ${source}`);
        for (const target of Object.values(outputs).flat(2)) assert.ok(names.includes(target.node), `${file} ${target.node}`);
      }
      const spec = WORKFLOWS.find(({ id }) => id === workflow.id);
      assert.equal(spec?.folder, folder, file);
      for (const node of Object.keys(spec.outputs)) assert.ok(names.includes(node), `${file} ${node}`);
      const model = workflow.nodes.map((node) => node.parameters.model?.value ?? node.parameters.modelId?.value).find(Boolean);
      if (model) assert.equal(model, spec.model ?? MODEL, file);
      const agent = workflow.nodes.find((node) => node.name === "AI Agent");
      if (agent) assert.equal(spec.systemMessage, agent.parameters.options.systemMessage, file);
    }
  }
  assert.deepEqual(ids.sort(), WORKFLOWS.map(({ id }) => id).sort());
});

test("Docker commands stay on this run's own objects and publish no port", () => {
  const project = "relmio-n8n-nodes-0a1b2c3d";
  const [owner, legacy, shipped, earlier2, earlier3, stable3] = IMAGES;
  assert.match(owner, /^n8nio\/n8n:2\.40\.7@sha256:[a-f0-9]{64}$/u);
  assert.match(legacy, /^docker\.io\/n8nio\/n8n:2\.42\.5@sha256:[a-f0-9]{64}$/u);
  assert.equal(shipped, LOCAL_N8N_STACK_IMAGES.n8n);
  assert.match(earlier2, /^n8nio\/n8n:2\.50\.9@sha256:[a-f0-9]{64}$/u);
  assert.match(earlier3, /^n8nio\/n8n:3\.5\.6@sha256:[a-f0-9]{64}$/u);
  assert.equal(stable3, "n8nio/n8n:3.6.8@sha256:e58f2e66fe8f22ddc13445a3eb7bdbb9417e68fb24565fd680b1db87767ede04");
  // The Custom Endpoint Chat Model and the AI Agent 2.x reroute exist only from n8n 2.50.
  assert.deepEqual([owner, legacy].map((image) => workflowsFor(image).length), [6, 6]);
  for (const image of [shipped, earlier2, earlier3, stable3]) assert.deepEqual(workflowsFor(image), WORKFLOWS);
  for (const image of IMAGES) {
    const args = containerArgs(project, "172.18.0.1", "/work/test/integration/n8n-nodes/n8n", "key", image);
    assert.equal(args.some((arg) => arg === "--publish" || arg === "-p" || arg.startsWith("--publish=")), false);
    assert.ok(args.includes("n8n-openai-oauth:172.18.0.1"));
    assert.ok(args.includes(image));
    assert.equal(args.includes("N8N_ENV_FEAT_ENCRYPTION_KEY_ROTATION=false"), image === earlier3 || image === stable3);
  }
  assert.ok(cleanupCommands(project).every((command) => command.at(-1).startsWith(project)));
  for (const name of ["n8n", "relmio-n8n-nodes-", "relmio-n8n-nodes-0a1b2c3d;rm", "other-relmio-n8n-nodes-0a1b2c3d"]) {
    assert.throws(() => cleanupCommands(name), /outside this harness run/u);
    assert.throws(() => containerArgs(name, "172.18.0.1", "/work", "key", owner), /outside this harness run/u);
  }
  assert.throws(() => containerArgs(project, "host-gateway", "/work", "key", owner), /IPv4/u);
  assert.throws(() => containerArgs(project, "172.18.0.1", "/work,dst=/etc", "key", owner), /--mount/u);
  assert.throws(() => containerArgs(project, "172.18.0.1", "/work", "key", "n8nio/n8n:latest"), /pinned harness target/u);
});
