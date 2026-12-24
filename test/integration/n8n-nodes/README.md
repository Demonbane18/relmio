# n8n node compatibility harness

This harness checks that n8n's own nodes still work with the Relmio sidecar's wire format. It uses no ChatGPT account. A mock upstream stands in for OpenAI and answers the way the SIWC route does: streamed events with every item in `response.output_item.done` and an empty `output` list in `response.completed`. It records every request the sidecar sends.

The sidecar is the production handler from `src/gateway/openai-oauth-sidecar.mjs`. Only its account-facing parts are fakes: a token verifier for a fixed made-up key, a fake lease, a model list with the two test model ids, and the image add-on off.

It is not part of `npm test` because the full run needs Docker.

## Run it

```sh
npm ci --ignore-scripts --prefix test/integration/n8n-nodes
npm run test:n8n-nodes
```

`test:n8n-nodes` first runs the tests in this folder, which need no Docker, then `run.mjs`. On a machine without Docker, run the first part on its own:

```sh
node --test test/integration/n8n-nodes/*.test.js
```

`run.mjs` needs Linux and a running Docker daemon. It tests the owner's `n8nio/n8n:2.40.7` baseline, `n8nio/n8n:2.42.5` (still run by stacks from earlier releases), the image new local stacks use (`LOCAL_N8N_STACK_IMAGES.n8n`, 2.50.17), `n8nio/n8n:2.50.9`, `n8nio/n8n:3.5.6`, `n8nio/n8n:3.6.8` and `n8nio/n8n:3.7.5`, each pinned by digest. The workflows in `n8n/workflows-2.50` run only on 2.50 and 3.x. For each pinned image, it creates a private network, volume and container named `relmio-n8n-nodes-<random>`, and removes all three when the run ends, even after a failure or Ctrl-C. It reports results by image and digest. It never touches other containers or publishes a port.

## What it checks

| Check | Where | Pass condition |
| --- | --- | --- |
| HTTP Request node calling `/v1/responses` and `/v1/chat/completions` | `n8n/workflows/http-request.json` | Both nodes return the mock's answer. |
| AI Agent with the OpenAI Chat Model, Responses API on, one Calculator call | `n8n/workflows/agent-responses.json` | The agent returns the answer; the first upstream request offers `Calculator` in `additional_tools`; a later one carries the result `42`. |
| The same agent with Responses API off | `n8n/workflows/agent-chat.json` | As above, through `/v1/chat/completions`. |
| Basic LLM Chain with the OpenAI Chat Model | `n8n/workflows/basic-llm-chain.json` | The chain returns the answer. |
| OpenAI node, Message a model | `n8n/workflows/openai-message.json` | The node returns the answer. |
| n8n AI Assistant model check and a two-step tool turn | `assistant.test.js` | The AI SDK gets the answer. The second step reaches upstream with the full reasoning item instead of an `item_reference`. |
| AI Agent 3.1 with the OpenAI Chat Model, Responses API on, the catalog id `gpt-6-astra` and a system message | `n8n/workflows/agent-catalog.json` | As for the Responses agent above. LangChain sends this id's system message with role `system`. |
| AI Agent 2.2 with the OpenAI Chat Model, Responses API on (2.50 and 3.x) | `n8n/workflows-2.50/agent-v2-chat.json` | As above. n8n sends it to `/v1/chat/completions`. |
| AI Agent 3.1 with the Custom Endpoint Chat Model in Chat Completions and in Responses format (2.50 and 3.x) | `n8n/workflows-2.50/custom-endpoint-*.json` | As above, with the Custom Model Endpoint credential's Bearer token. |
| The LangChain clients of n8n 2.50.9, 3.5.6, 3.6.8, 3.7.4 and 3.7.5, streaming on and off | `langchain.test.js` | The agent gets the answer and the system prompt reaches upstream as a developer message. A separate `bindTools` call simulates a forced first tool call and checks that neither route sends a named `tool_choice`. |
| The n8n 2.50.9 and 3.5.6 Assistant: the self-hosted `custom/` model on Chat Completions and an `openai/` model on Responses | `assistant.test.js` | Both tool turns return the answer. The calculator result and developer instructions reach upstream. The self-hosted model check also returns the answer. |
| The n8n 3.6.8, 3.7.4 and 3.7.5 Assistant: a custom GPT endpoint on Automatic | `assistant.test.js` | Verify has no token limit. Responses carries full items with `store:false`. With a simulated 404 on Responses, Verify and the streamed tool turn use Chat Completions. Both routes return the answer. |

For each Docker workflow, the harness checks which routes n8n called before the sidecar translated the requests. Each AI Agent request must carry the fixture's exact system prompt upstream as a developer message.

The Docker workflows, LangChain agent runs and newer Assistant tool turns check the upstream model, `store:false` and `stream:true`. They also check that function tools stay inside `additional_tools` and no `item_reference` or system-role item reaches upstream.

The tests in this folder run without Docker. n8n's AI Assistant calls the model through the AI SDK, so the test makes the same calls with the same pinned packages: `ai@7.0.74` and `@ai-sdk/openai@4.0.20` for n8n 2.40.7, and `ai@7.0.150`, `@ai-sdk/openai@4.0.104` and `@ai-sdk/openai-compatible@3.0.77` for n8n 2.50.9 and 3.5.6 (installed as `ai-7.0.150` and `ai-sdk-openai-4.0.104`). The 3.6.8 tests, which also cover 3.7.4 and 3.7.5 because they lock the same versions, use `ai@7.0.185`, `@ai-sdk/openai@4.0.126` and `@ai-sdk/openai-compatible@3.0.97` under versioned aliases. They simulate [n8n's route choice](https://github.com/n8n-io/n8n/pull/45703), not the settings UI or the full fallback algorithm. The LangChain tests use `@langchain/openai@1.4.4`, `@langchain/core@1.2.8`, `@langchain/classic@1.0.27` and `openai@6.46.0`. Each version is the one resolved in n8n's `pnpm-lock.yaml` at that tag; n8n's patch to `@langchain/openai` changes only empty replies and DeepSeek reasoning and is not applied.

Every test here uses `zod@4.6.7`, as n8n 2.50.17, 3.7.4 and 3.7.5 do. The older versions ship `zod@3.25.76`, which has a [security advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5); the Docker runs still cover it inside n8n's own images. `uuid` is overridden to 13.0.1, as in n8n.

## How it reaches n8n

The workflows and the credential in `n8n/credentials.json` use the production address, `http://n8n-openai-oauth:10531/v1`. The container maps `n8n-openai-oauth` to the gateway address of the run's own Docker network with `--add-host`, and the sidecar listens on that address only. The sidecar accepts only Host values on its private allowlist, so `host.docker.internal` would be refused with 421.

No n8n server runs in the container. Each `n8n import:credentials`, `n8n import:workflow` and `n8n execute --id` call is its own process, so they never share the SQLite database or the task broker port. `N8N_LOG_FORMAT=json` lets `run.mjs` read the run from `n8n execute --rawOutput`.

n8n 3 encrypts new credentials with a data key that it creates when a server starts. Without a server, `n8n import:credentials` on 3.5.6 fails with `No active encryption key found`. The container therefore sets `N8N_ENV_FEAT_ENCRYPTION_KEY_ROTATION=false`, the switch n8n's source documents for the earlier format, so the import uses the instance key as n8n 2 does. Older images ignore the variable. A setup that imports credentials into a real n8n 3 without starting it first would hit the same error.

Most fixtures use the model id `gpt-5-relmio-harness`. LangChain 1.4.4, which n8n 2.40.7 to 3.7.5 use, sends the agent's system prompt with role `developer` only when the model id starts with `gpt-5` (except `gpt-5-chat`) or `o` and a digit, and role `system` otherwise. The `gpt-6-astra` fixtures and tests cover the second case: the sidecar sends a system message upstream as a developer message, because Sign in with ChatGPT accepts `instructions` or developer messages and rejects explicit system-role message items. The OpenAI node keeps its defaults, so it sends `store:true`; the check that every upstream request carries `store:false` proves the sidecar replaces it.

## Node types and versions

The fixtures use versions available in both target images. The n8n 2.42.5 lockfile resolves the same two AI SDK fixture dependencies.

Node sources from n8n tag `n8n@2.40.7`, commit [`09b3ce6`](https://github.com/n8n-io/n8n/tree/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6):

| Node | Type | Version | Source |
| --- | --- | --- | --- |
| Manual Trigger | `n8n-nodes-base.manualTrigger` | 1 | [ManualTrigger.node.ts](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/nodes-base/nodes/ManualTrigger/ManualTrigger.node.ts) |
| HTTP Request | `n8n-nodes-base.httpRequest` | 4.5, the default | [HttpRequest.node.ts](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/nodes-base/nodes/HttpRequest/HttpRequest.node.ts) |
| AI Agent | `@n8n/n8n-nodes-langchain.agent` | 3.1, the default | [Agent.node.ts](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/@n8n/nodes-langchain/nodes/agents/Agent/Agent.node.ts) |
| OpenAI Chat Model | `@n8n/n8n-nodes-langchain.lmChatOpenAi` | 1.3, the newest | [LmChatOpenAi.node.ts](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/@n8n/nodes-langchain/nodes/llms/LMChatOpenAi/LmChatOpenAi.node.ts) |
| Basic LLM Chain | `@n8n/n8n-nodes-langchain.chainLlm` | 1.9, the newest | [ChainLlm.node.ts](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/@n8n/nodes-langchain/nodes/chains/ChainLLM/ChainLlm.node.ts) |
| OpenAI, Message a model | `@n8n/n8n-nodes-langchain.openAi`, resource `text`, operation `response` | 2.3, the default | [OpenAi.node.ts](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/@n8n/nodes-langchain/nodes/vendors/OpenAi/OpenAi.node.ts), [text/index.ts](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/@n8n/nodes-langchain/nodes/vendors/OpenAi/v2/actions/text/index.ts) |
| Calculator | `@n8n/n8n-nodes-langchain.toolCalculator` | 1 | [ToolCalculator.node.ts](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/@n8n/nodes-langchain/nodes/tools/ToolCalculator/ToolCalculator.node.ts) |

The import and execute rules the tests check come from [`import/workflow.ts`](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/cli/src/commands/import/workflow.ts), [`import/credentials.ts`](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/cli/src/commands/import/credentials.ts), [`execute.ts`](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/cli/src/commands/execute.ts), [`utils.ts`](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/cli/src/utils.ts) and [`workflow-structure-validation.ts`](https://github.com/n8n-io/n8n/blob/09b3ce6f9889c889e13cf3747f6f6c68eebdeeb6/packages/workflow/src/workflow-structure-validation.ts).

## Updating n8n

The local stack image comes from `src/templates/local-n8n-stack/index.js`. The owner baseline is pinned separately in `run.mjs`. When updating either, recheck each node's type and version, the AI SDK versions in n8n's `pnpm-lock.yaml`, and the Assistant calls named at the top of `assistant.test.js`.
