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
   Cmd+V. You can also use **Import from File** in the workflow menu
   ([n8n](https://docs.n8n.io/build/manage-workflows/export-and-import)).
3. Open the **OpenAI Chat Model** node and check its credential. n8n picks
   your credential when exactly one has the name in the file, such as
   `Relmio ChatGPT plan`
   ([n8n source](https://github.com/n8n-io/n8n/blob/n8n%403.5.6/packages/frontend/editor-ui/src/app/composables/useNodeHelpers.ts#L842-L895)).
   Relmio uses these names for the credentials it adds to an n8n stack it
   created. Otherwise, choose your Relmio credential yourself.
4. Pick a model. For the local model, type the exact model ID you installed.
5. Select **Execute workflow**. The Basic LLM Chain should answer with one
   short sentence.

Check the credential every time. These nodes accept any OpenAI credential,
and a paid OpenAI API key would send the prompt straight to the OpenAI API,
billed to that key, instead of through your companion. The files name a
credential on purpose: n8n gives a pasted node
without one your most recently updated credential of that type
([n8n source](https://github.com/n8n-io/n8n/blob/n8n%403.5.6/packages/frontend/editor-ui/src/features/credentials/credentials.utils.ts#L46-L72)).

## Before you run them

- Set up the connection with Relmio first, and create the n8n credential it
  shows: [ChatGPT plan](../../docs/n8n-configuration.md),
  [SuperGrok](../../docs/vps-supergrok.md),
  [Claude](../../docs/claude-subscription.md) or
  [local model](../../docs/local-models.md).
- Claude is experimental. Read its guide before you use it.
- A local model can be slow on its first run while the model loads.

## Versions

The node types and versions in these files (Manual Trigger 1, Basic LLM
Chain 1.9, OpenAI Chat Model 1.3) exist in the n8n source at 2.42.5, 3.5.6
and 3.6.1. They were checked in the source only, not run against a live n8n.
To build workflows with a coding agent instead, see
[Build n8n workflows with your own coding agent](../../docs/agentic-n8n.md).
