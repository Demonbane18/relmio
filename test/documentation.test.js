import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { LOCAL_N8N_SUPERGROK_ENDPOINT } from "../src/domain/local-n8n-supergrok.js";


function assertOnlyDocumentationAddresses(contents) {
  const allowed = new Set(["0.0.0.0", "127.0.0.1", "192.0.2.10"]);
  const addresses = contents.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/gu) ?? [];

  for (const address of addresses) {
    assert.ok(
      allowed.has(address),
      "documentation contains a non-documentation IPv4 address",
    );
  }
}

test("public setup examples do not expose private host addresses", async () => {
  for (const path of [
    "docs/manual-install.md",
    "docs/local-dashboard.md",
    "docs/n8n-configuration.md",
  ]) {
    assertOnlyDocumentationAddresses(await readFile(path, "utf8"));
  }
});


test("local endpoint curl samples keep bearer credentials out of process arguments", async () => {
  const guides = await Promise.all(
    ["docs/local-endpoints.md", "docs/reference.md"].map((path) =>
      readFile(path, "utf8"),
    ),
  );

  for (const guide of guides) {
    assert.doesNotMatch(
      guide,
      /(?:--header|-H) "Authorization: Bearer \$RELMIO_[A-Z_]+"/u,
    );
  }
});

// Node types and versions checked in n8n 2.50.17 and 3.6.8 source (examples/n8n/README.md).
const exampleNodeVersions = new Map([
  ["n8n-nodes-base.manualTrigger", 1],
  ["@n8n/n8n-nodes-langchain.chainLlm", 1.9],
  ["@n8n/n8n-nodes-langchain.lmChatOpenAi", 1.3],
]);
const uuid = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu;
const secretShaped = /-----BEGIN|\bsk-[A-Za-z0-9_-]{20,}|\beyJ[A-Za-z0-9_-]{10,}\.|\b(?:gh[oprsu]_|github_pat_|npm_)[A-Za-z0-9_]{20,}|\bbearer\s+\S{8,}|[A-Za-z0-9+/=_-]{32,}/iu;

// The paste import needs `nodes` and `connections`; the rest follows n8n's workflow-structure-validation.ts and the
// node harness. Workflow-level ids, metadata and credential ids would bind a file to one n8n instance.
function exampleProblems(workflow, credentialName) {
  const problems = Object.keys(workflow).filter((key) => !["name", "nodes", "connections", "settings"].includes(key))
    .map((key) => `workflow field ${key}`);
  if (!Array.isArray(workflow.nodes) || !workflow.connections || typeof workflow.connections !== "object") {
    return [...problems, "missing nodes or connections"];
  }
  const names = workflow.nodes.map((node) => node.name);
  if (new Set(names).size !== names.length) problems.push("duplicate node name");
  if (new Set(workflow.nodes.map((node) => node.id)).size !== names.length) problems.push("duplicate node id");
  if (!workflow.nodes.some((node) => node.type === "n8n-nodes-base.manualTrigger")) problems.push("no Manual Trigger");
  for (const node of workflow.nodes) {
    for (const key of Object.keys(node)) {
      if (!["id", "name", "type", "typeVersion", "position", "parameters", "credentials"].includes(key)) problems.push(`${node.name} field ${key}`);
    }
    if (exampleNodeVersions.get(node.type) !== node.typeVersion) problems.push(`${node.name} type ${node.type} ${node.typeVersion}`);
    if (!Array.isArray(node.position) || node.position.length !== 2 || !node.position.every(Number.isFinite)) problems.push(`${node.name} position`);
    const expected = node.type === "@n8n/n8n-nodes-langchain.lmChatOpenAi"
      ? { openAiApi: { id: null, name: credentialName } } : undefined;
    if (!isDeepStrictEqual(node.credentials, expected)) problems.push(`${node.name} credential reference`);
    if (node.parameters?.options?.baseURL !== undefined) problems.push(`${node.name} overrides credential URL`);
  }
  for (const [source, outputs] of Object.entries(workflow.connections)) {
    if (!names.includes(source)) problems.push(`connection from unknown node ${source}`);
    for (const target of Object.values(outputs).flat(2)) {
      if (!names.includes(target?.node) || !Number.isInteger(target.index) || target.index < 0) problems.push(`connection to ${target?.node}`);
    }
  }
  const text = JSON.stringify(workflow);
  for (const url of text.match(/[a-z][a-z0-9+.-]*:\/\/[^\s"]*/giu) ?? []) {
    problems.push(`address ${url}`);
  }
  if (secretShaped.test(text.replace(uuid, ""))) problems.push("secret-shaped string");
  if (/"(?:api_?key|access_?token|token|password|secret|authorization)"\s*:/iu.test(text)) problems.push("secret field");
  return problems;
}

test("n8n examples match the companion credentials and API formats without secrets, credential IDs or URLs", async () => {
  const examples = {
    "chatgpt-plan.json": { name: "Relmio ChatGPT plan", responses: true },
    "claude.json": { name: "Relmio Claude", responses: false },
    "local-model.json": { name: "Relmio local model", responses: false },
    "supergrok.json": { name: "Relmio SuperGrok", responses: false },
  };
  const files = (await readdir("examples/n8n")).filter((name) => name.endsWith(".json")).sort();
  assert.deepEqual(files, Object.keys(examples));
  for (const file of files) {
    const workflow = JSON.parse(await readFile(`examples/n8n/${file}`, "utf8"));
    assert.deepEqual(exampleProblems(workflow, examples[file].name), [], file);
    const model = workflow.nodes.find((node) => node.type === "@n8n/n8n-nodes-langchain.lmChatOpenAi");
    assert.equal(model.parameters.responsesApiEnabled, examples[file].responses, file);
    if (file !== "claude.json") continue;
    // Every Claude retry or parallel item is a separate plan-backed run; a turn can take 120 seconds plus cleanup.
    const chain = workflow.nodes.find((node) => node.type === "@n8n/n8n-nodes-langchain.chainLlm");
    assert.equal(chain.parameters.batching?.batchSize, 1);
    assert.equal(model.parameters.options.maxRetries, 0);
    assert.ok(model.parameters.options.timeout >= 135_000);
  }
});

test("the n8n example check rejects instance ids, secrets, other addresses and broken structure", async () => {
  const workflow = JSON.parse(await readFile("examples/n8n/chatgpt-plan.json", "utf8"));
  const [trigger, chain, model] = workflow.nodes;
  // A missing reference lets n8n choose another OpenAI key. A node URL overrides the credential.
  for (const credentials of [undefined, {}, { openAiApi: { id: null, name: "Other account" } }]) {
    assert.ok(exampleProblems({ ...workflow, nodes: [trigger, chain, { ...model, credentials }] }, "Relmio ChatGPT plan")
      .includes("OpenAI Chat Model credential reference"));
  }
  const redirected = { ...model, parameters: { ...model.parameters, options: { baseURL: LOCAL_N8N_SUPERGROK_ENDPOINT } } };
  assert.deepEqual(exampleProblems({ ...workflow, nodes: [trigger, chain, redirected] }, "Relmio ChatGPT plan"),
    ["OpenAI Chat Model overrides credential URL", `address ${LOCAL_N8N_SUPERGROK_ENDPOINT}`]);
  const broken = {
    ...workflow,
    id: "Relmio1",
    meta: { instanceId: "0123" },
    nodes: [
      { ...trigger, webhookId: "hook" },
      { ...chain, typeVersion: 2 },
      { ...model, name: "Start", credentials: { openAiApi: { id: "7", name: "Relmio ChatGPT plan" } },
        parameters: { ...model.parameters, options: { baseURL: "https://gateway.example.com/v1" }, apiKey: "sk-proj-abcdefghijklmnopqrstuvwx" } },
    ],
  };
  const problems = exampleProblems(broken, "Relmio ChatGPT plan").join("\n");
  for (const expected of ["workflow field id", "workflow field meta", "Start field webhookId", "type @n8n/n8n-nodes-langchain.chainLlm 2",
    "duplicate node name", "credential reference", "address https://gateway.example.com/v1", "secret-shaped string", "secret field"]) {
    assert.ok(problems.includes(expected), expected);
  }
  assert.deepEqual(exampleProblems({ name: "x", nodes: [{ ...trigger, position: [0] }], connections: { Start: { main: [[{ node: "Gone", type: "main", index: 0 }]] } } }),
    ["Start position", "connection to Gone"]);
  assert.deepEqual(exampleProblems({ name: "x", nodes: [{ ...chain, parameters: { text: "token: 0123456789abcdefABCDEF0123456789xyz" } }], connections: {} }),
    ["no Manual Trigger", "secret-shaped string"]);
});

