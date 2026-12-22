# n8n example workflows

Each file is a small n8n workflow for one Relmio connection: a Manual Trigger,
a Basic LLM Chain with a short fixed prompt, and an OpenAI Chat Model set up
the way that connection needs. Use them to check that n8n reaches your
companion before you build anything bigger.

| File | Connection | Chat model settings |
| --- | --- | --- |
| `chatgpt-plan.json` | ChatGPT plan sidecar | Use Responses API on |
| `supergrok.json` | SuperGrok | Use Responses API off |
| `claude.json` | Claude (experimental) | Use Responses API off, Max Retries 0, Timeout 135000 ms, Batch Size 1 |
| `local-model.json` | Local model | Use Responses API off, model typed by ID |

The files hold no keys, credential IDs or addresses. The Base URL and key stay
in your n8n credential.

## Import one

1. Open the file and copy all of its text.
2. In n8n, open a new workflow, click the canvas and paste with Ctrl+V or
   Cmd+V. To load a file instead, use **Import > From file** in 2.50.17 or
   **Import JSON** in 3.6.8
   ([n8n](https://docs.n8n.io/build/manage-workflows/export-and-import)).
3. Open **OpenAI Chat Model**. Check the credential and its Base URL before
   choosing a model or running. A paid OpenAI key can send the prompt to
   OpenAI's API and bill that account. Choose your Relmio credential if
   the selection is missing or wrong.
4. Pick a model. For the local model, type the exact model ID you installed.
5. Select **Execute workflow**. The Basic LLM Chain should answer with one
   short sentence.

Each file uses the name Relmio imports on its own local stacks, such as
`Relmio ChatGPT plan`, with a null ID. On paste, n8n keeps that reference
and selects a credential if exactly one available OpenAI credential matches
the name. An unknown non-null ID gets removed. Without a reference, n8n can
pick the most recently updated eligible credential
([import](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/frontend/editor-ui/src/app/composables/useCanvasOperations.ts#L3044-L3058),
[name matching](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/frontend/editor-ui/src/app/composables/useNodeHelpers.ts#L842-L895),
[automatic selection](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/frontend/editor-ui/src/features/credentials/credentials.utils.ts#L46-L72)).

## Before you run them

- Set up the connection in self-hosted n8n first. Create the credential
  only if Relmio didn't import it: [ChatGPT plan](../../docs/n8n-configuration.md),
  [SuperGrok](../../docs/vps-supergrok.md),
  [Claude](../../docs/claude-subscription.md) or
  [local model](../../docs/local-models.md).
- Claude is experimental. Read its guide before you use it.
- A local model can be slow on its first run while the model loads.

## Versions

On 2026-12-22 we checked
[Manual Trigger 1](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/nodes-base/nodes/ManualTrigger/ManualTrigger.node.ts#L16),
[Basic LLM Chain 1.9](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/@n8n/nodes-langchain/nodes/chains/ChainLLM/ChainLlm.node.ts#L34)
and [OpenAI Chat Model 1.3](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/@n8n/nodes-langchain/nodes/llms/LMChatOpenAi/LmChatOpenAi.node.ts#L131)
in the [2.50.17](https://github.com/n8n-io/n8n/tree/n8n%402.50.17) and
[3.6.8](https://github.com/n8n-io/n8n/tree/n8n%403.6.8) source, not on a live instance.
To build workflows with a coding agent instead, see
[Build n8n workflows with your own coding agent](../../docs/agentic-n8n.md).
