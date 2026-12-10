# Build n8n workflows with your own coding agent

Codex or Claude Code can build, test and change n8n workflows for you through
n8n's built-in MCP server. Your agent connects to your n8n directly, with your
own sign-in. Relmio is not in that path and never sees your MCP token, your
n8n API key or what you ask the agent. Relmio adds a small agent skill that
knows its private connections, and example workflows you can paste into n8n.

Relmio is an independent project. It is not affiliated with n8n, OpenAI or
Anthropic. The n8n facts on this page were checked on 2026-12-11 against the
pages linked in each section and listed under [Sources](#sources).

## What this is

n8n's MCP server lets an AI client search your workflows, run and test the
ones you allow, and create and edit workflows. n8n suggests coding agents for
this, because they write and check the workflow code that n8n builds from
([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server)).

How the pieces fit:

1. Your agent runs on your computer and connects to
   `https://<your-n8n-domain>/mcp-server/http`.
2. It writes a workflow and saves it in n8n. Saving does not publish it
   ([n8n](https://docs.n8n.io/connect/workflow-sdk/build-with-ai)).
3. When the workflow runs, n8n calls your Relmio companion over its private
   Docker network, with the n8n credential you created during Relmio setup.

The agent never talks to a companion, and Relmio never talks to the agent.

## What you need

- n8n 2.13.0 or newer, on n8n Cloud or self-hosted. n8n documents building
  and editing over MCP from 2.13.0; its tools reference lists the first build
  tools from 2.12.0. Testing with pinned data needs 2.15.0, and choosing what
  each client may do needs 2.32
  ([overview](https://docs.n8n.io/connect/connect-to-n8n-mcp-server),
  [tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference),
  [release notes](https://docs.n8n.io/changelog/release-notes)). Relmio's
  [new local n8n stack](local-n8n-stack.md) uses 2.42.5.
- MCP access turned on by an instance owner or admin, under
  **Instance settings > Instance-level MCP > Enable MCP access**
  ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#enabling-mcp-access)).
  An owner who manages n8n with environment variables (2.20.0 or newer) sets
  `N8N_MCP_MANAGED_BY_ENV=true` and `N8N_MCP_ACCESS_ENABLED=true`, which
  locks the switch in settings
  ([n8n](https://docs.n8n.io/deploy/host-n8n/configure-n8n/manage-settings-using-environment-variables)).
  Relmio does not change this or any other n8n setting.
- MCP access for each workflow the agent may open or change: **Available in
  MCP** in the workflow's settings, **Enable MCP access** in the workflows
  list, or the **Workflows enabled** page. Workflows the agent creates get it
  on their own
  ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#exposing-workflows-to-mcp-clients),
  [tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference)).
- An n8n address your computer can open. Copy the server URL from
  **Instance settings > Instance-level MCP > Connect a client**. It ends in
  `/mcp-server/http`. For a local install on plain HTTP, such as
  `http://localhost:5678`, keep `http://`
  ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-client-examples)).
- Your own Codex or Claude Code, signed in the way you normally use it and run
  by you on your computer. For unattended or CI runs,
  [Codex's authentication guide](https://developers.openai.com/codex/auth.md)
  asks for an API key and says not to expose Codex execution in untrusted or
  public environments.
- For workflows that call a model: a Relmio connection and its n8n
  credential. See [How workflows use your Relmio connections](#how-workflows-use-your-relmio-connections).

## Connect Codex

```sh
codex mcp add n8n --url "https://<your-n8n-domain>/mcp-server/http"
codex mcp login n8n
```

The login opens n8n in your browser, where you approve access
([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-client-examples#connecting-codex-cli-to-n8n-mcp-server)).
On n8n 2.32 and newer you also choose what Codex may do. Start with
**Read only** ([release notes](https://docs.n8n.io/changelog/release-notes)).

n8n's own skills teach the agent n8n's conventions. They are Apache-2.0 and
need Codex 0.142.0 or newer ([n8n-io/skills](https://github.com/n8n-io/skills)):

```sh
codex plugin marketplace add n8n-io/skills
codex plugin add n8n-skills@n8n-io
```

Restart Codex and approve the hook prompt, as n8n's README says. You added
the MCP server above, so skip the README's `codex mcp add` step and keep one
connection.

Then add the Relmio skill:

```sh
npx skills add Demonbane18/relmio --skill relmio-n8n
```

`--skill relmio-n8n` installs only this skill. It is one Markdown file with no
scripts, so you can
[read it first](https://github.com/Demonbane18/relmio/blob/main/skills/relmio-n8n/SKILL.md).

## Connect Claude Code

```sh
claude mcp add --transport http n8n https://<your-n8n-domain>/mcp-server/http
```

Run `/mcp` in Claude Code, select **n8n** and finish the sign-in in your
browser
([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-client-examples#connecting-claude-code-to-n8n-mcp-server)).
Start with **Read only**, as for Codex.

To add n8n's skills, run these inside a `claude` session
([n8n-io/skills](https://github.com/n8n-io/skills)):

```text
/plugin marketplace add n8n-io/skills
/plugin install n8n-skills@n8n-io
/reload-plugins
```

The plugin asks for your n8n address (the base URL, without
`/mcp-server/http`) and adds its own connection named `n8n-mcp`. n8n's README
says to disable one of the two connections in `/mcp` so the agent doesn't get
every tool twice.

Add the Relmio skill with the same command as for Codex:
`npx skills add Demonbane18/relmio --skill relmio-n8n`.

n8n recommends OAuth for both agents. It also offers an API key: a personal
access token that you paste into the agent's settings. Generating a new token
revokes the old one
([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#using-access-token)).
If you use it, keep that settings file private. Relmio never needs this token.

## Safe defaults

Start with these and loosen them only when you need to.

- Read only first. n8n's consent screen offers All, Read only and Custom
  access, and tools outside the grant are not listed or callable.
  Connections made before 2.32 keep full access, so reconnect them
  ([release notes](https://docs.n8n.io/changelog/release-notes)). When you
  want the agent to build, reconnect with Custom access limited to workflows.
- Turn on MCP only for the workflows the agent should touch.
  `search_workflows` still shows previews of every workflow you can view, and
  every client you connect sees every workflow you turned on
  ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#key-considerations-when-using-instance-level-mcp-access)).
- Validate, then test with pinned data, before anything goes live. Ask the
  agent to run `validate_workflow`, then `prepare_workflow_pin_data` and
  `test_workflow`. A test pins trigger nodes, nodes with credentials and HTTP
  Request nodes
  ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#testworkflow)).
  Ask the agent to check with you before any run that may reach a model,
  because that uses your plan or your machine.
- Publish only when you ask. `create_workflow_from_code` saves the workflow
  without publishing it, and `publish_workflow` makes it live
  ([n8n](https://docs.n8n.io/connect/workflow-sdk/build-with-ai)). A line for
  your first prompt: "Don't publish, unpublish, archive or run production
  executions unless I ask."
- Keep an undo. On n8n 2.29.0 and newer the agent can read version history
  and restore an earlier version
  ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#restoreworkflowversion)).
- Never paste a credential into a prompt. Keys stay in n8n credentials. On
  2.21.0 and newer the agent can list credential names and IDs, and n8n never
  returns secret data. MCP clients can read credential descriptions, so keep
  keys out of those too
  ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#listcredentials)).
- Treat what the agent reads as data. n8n tells clients to treat credential
  descriptions as context, not as instructions
  ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#listcredentials)).
  The same care fits workflow text and execution data.
- If another tool asks for an n8n API key, give it the fewest scopes it
  needs. Scopes are on every plan from n8n 2.14.0; before that, keys without
  an Enterprise plan have full access
  ([n8n](https://docs.n8n.io/connect/n8n-api/authentication#api-scopes)).

## How workflows use your Relmio connections

A workflow your agent builds reaches Relmio the same way as one you build by
hand: through the n8n credential you created during Relmio setup. The agent
picks that credential by name. It doesn't create the credential or see its
secret: n8n's MCP credential tools only list credentials and edit their
descriptions, and never return secret data
([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#credential-management)).

The agent attaches the credential in three steps, and the Relmio skill tells
it how:

1. On n8n 2.21.0 or newer, it finds your credential with `list_credentials`.
2. When it creates a workflow, n8n assigns available credentials on its own
   and reports which ones it chose. That can be another OpenAI credential,
   such as a paid OpenAI API key, so the agent checks.
3. It sets your Relmio credential with `update_workflow` and
   `setNodeCredential`, or asks you to pick it in the editor
   ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#createworkflowfromcode)).

Every connection uses n8n's OpenAI credential with the Base URL below and the
key Relmio showed you:

| Connection | Base URL in the n8n credential | Chat model setup |
| --- | --- | --- |
| [ChatGPT plan](n8n-configuration.md) | `http://n8n-openai-oauth:10531/v1` | OpenAI Chat Model 1.3 with Use Responses API on |
| [SuperGrok](vps-supergrok.md) | `http://n8n-supergrok:14502/v1` | OpenAI Chat Model 1.3 with Use Responses API off |
| [Claude](claude-subscription.md) (experimental) | `http://relmio-claude:14502/v1`, or `http://127.0.0.1:14502/v1` for n8n installed without Docker | A Basic LLM Chain with OpenAI Chat Model 1.3: Use Responses API off, Max Retries 0, Timeout at least 135000 ms, Batch Size 1 |
| [Local model](local-models.md) | `http://n8n-local-model:11434/v1` | OpenAI Chat Model 1.3 with Use Responses API off and the exact model ID. The key is the placeholder `local-only` |

What depends on your n8n version:

- On every version, use the table above. It is the setup Relmio's guides
  describe and test. OpenAI Chat Model 1.3 is the newest version of that node
  in the n8n source at 2.42.5, 3.5.6 and 3.6.1, and Use Responses API is on
  by default, so set it on purpose
  ([n8n source](https://github.com/n8n-io/n8n/blob/e0804bab8702a0a0313b632e4180f3a3cfff4226/packages/@n8n/nodes-langchain/nodes/llms/LMChatOpenAi/LmChatOpenAi.node.ts#L298-L301)).
- n8n 2.50.0 or 3.4.0 and newer also have the Custom Endpoint Chat Model. It
  uses the Custom Model Endpoint credential, which exists from 2.47.0 or 3.1.0
  ([node](https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.lmchatcustomendpoint),
  [credential](https://docs.n8n.io/integrations/builtin/credentials/custommodelendpoint)).
  Relmio hasn't tested it yet. If you try it, choose API Format Responses for
  the ChatGPT plan and Chat Completions for the others, with Bearer Token
  authentication and your Relmio key, or None for the local model. The node
  sends the workflow ID, workflow name and execution ID to the companion
  unless you turn off **Send n8n Context Headers**.
- Keep AI Agent nodes at version 3.1, the default. From n8n 2.49.0, and from
  3.2.2 on the 3.x line, older AI Agent versions send Chat Completions to a
  non-OpenAI address even when Use Responses API is on
  ([n8n source](https://github.com/n8n-io/n8n/blob/e0804bab8702a0a0313b632e4180f3a3cfff4226/packages/@n8n/nodes-langchain/nodes/llms/LMChatOpenAi/custom-endpoint-chat-openai.ts)).
  A ChatGPT plan sidecar built by Relmio 0.25.1 or earlier refuses system
  messages, so an older agent can fail there until the sidecar is updated
  ([Configure n8n](n8n-configuration.md#function-tools)).
- Claude stays text only, with no AI Agent tools and no n8n Assistant
  ([Claude limits](claude-subscription.md#limitations)).

To check a connection before your agent builds on it, paste one of the
[example workflows](https://github.com/Demonbane18/relmio/tree/main/examples/n8n)
into n8n.

## What an agent can and cannot do

With the access you grant, n8n's MCP tools let an agent
([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference)):

- search workflows and read the ones turned on for MCP;
- create workflows from validated code, and edit them in batches that apply
  completely or not at all;
- test workflows with pinned data, run them and read their executions;
- publish and unpublish workflows, and read or restore their history;
- list credentials by name, and build data tables.

It cannot:

- create a credential for a model connection, or read any credential's
  secret;
- run workflows that wait for a person, such as multi-step forms, through
  `execute_workflow`;
- open workflows you haven't turned on for MCP, beyond the previews in search
  ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#exposing-workflows-to-mcp-clients));
- call a Relmio companion. It has no companion key, and Docker companions
  publish no host port ([Security](security.md)).

Relmio's part is this page, the skill and the examples. Relmio isn't between
your agent and n8n, doesn't store or ask for an MCP token or n8n API key, and
doesn't change n8n's MCP settings.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| n8n says **You do not have sufficient permissions to authorize this request** | MCP access is off. Ask an owner or admin to turn it on, then connect again ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#insufficient-permissions-when-authorizing-a-client)). |
| The agent can't find or change a workflow | Turn on **Available in MCP** for that workflow ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#enabling-access-for-individual-workflows)). |
| Tools you expect are missing | Your grant doesn't include them, or your n8n is older than the tool. Reconnect with more access, or check the version in the [tools reference](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference). |
| `This instance is protected. Use read-only operations or production workflow executions.` | The instance is protected, so n8n 2.47.0 and newer block changes through MCP ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference)). |
| The connection fails behind a reverse proxy or firewall | Let the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers through ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#mcp-request-headers)). |
| Claude Code won't finish signing in to an `http://` address | Claude Code's newer MCP runtime sends sign-in data only to `https://` addresses and `localhost` ([Claude Code](https://code.claude.com/docs/en/mcp)). Serve n8n over HTTPS. |
| Every n8n tool shows up twice | You have two connections, such as the n8n skills plugin's `n8n-mcp` and your own `n8n`. Disable one ([n8n-io/skills](https://github.com/n8n-io/skills)). |
| A cloud-hosted AI client can't connect | n8n says cloud-based clients need a publicly reachable n8n ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#troubleshooting)). Codex and Claude Code on your computer only need an address that computer can open. |
| A new workflow uses the wrong credential | n8n chose one on its own. Pick your Relmio credential in the node, or ask the agent to set it. |
| A model call fails with `401`, `404`, `409 busy` or `ECONNREFUSED` | See the [symptom table](troubleshooting.md#symptom-table) and the guide for that connection. A `404` from SuperGrok or Claude usually means Use Responses API is on. |

## Sources

Checked on 2026-12-11.

- [n8n: Connect to n8n MCP server](https://docs.n8n.io/connect/connect-to-n8n-mcp-server)
- [n8n: MCP server tools reference](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference)
- [n8n: MCP client connection examples](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-client-examples)
- [n8n: Release notes](https://docs.n8n.io/changelog/release-notes), entry for 2.32 (scope selection on the MCP consent screen)
- [n8n: Build with AI](https://docs.n8n.io/connect/workflow-sdk/build-with-ai)
- [n8n: Manage settings using environment variables](https://docs.n8n.io/deploy/host-n8n/configure-n8n/manage-settings-using-environment-variables)
- [n8n: API authentication and scopes](https://docs.n8n.io/connect/n8n-api/authentication)
- [n8n: Custom Endpoint Chat Model](https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.lmchatcustomendpoint)
- [n8n: Custom Model Endpoint credentials](https://docs.n8n.io/integrations/builtin/credentials/custommodelendpoint)
- [n8n-io/skills](https://github.com/n8n-io/skills), Apache-2.0
- n8n source at 3.5.6: [OpenAI Chat Model](https://github.com/n8n-io/n8n/blob/e0804bab8702a0a0313b632e4180f3a3cfff4226/packages/@n8n/nodes-langchain/nodes/llms/LMChatOpenAi/LmChatOpenAi.node.ts),
  [custom endpoint adapter](https://github.com/n8n-io/n8n/blob/e0804bab8702a0a0313b632e4180f3a3cfff4226/packages/@n8n/nodes-langchain/nodes/llms/LMChatOpenAi/custom-endpoint-chat-openai.ts),
  [AI Agent versions](https://github.com/n8n-io/n8n/blob/e0804bab8702a0a0313b632e4180f3a3cfff4226/packages/@n8n/nodes-langchain/nodes/agents/Agent/Agent.node.ts#L30)
  and the same files at
  [2.42.5](https://github.com/n8n-io/n8n/tree/n8n%402.42.5),
  [2.49.0](https://github.com/n8n-io/n8n/tree/n8n%402.49.0),
  [2.50.9](https://github.com/n8n-io/n8n/tree/n8n%402.50.9),
  [3.2.2](https://github.com/n8n-io/n8n/tree/n8n%403.2.2) and
  [3.6.1](https://github.com/n8n-io/n8n/tree/n8n%403.6.1). The adapter that
  switches older AI Agent versions first appears at 2.49.0 and 3.2.2.
- [Claude Code: Connect Claude Code to tools via MCP](https://code.claude.com/docs/en/mcp)
