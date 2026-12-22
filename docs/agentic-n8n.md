# Build n8n workflows with your own coding agent

Codex or Claude Code can build, test and change n8n workflows for you through
n8n's built-in MCP server. Your agent connects to your n8n directly, with your
own sign-in. This connection sends no MCP token, n8n API key or agent
prompts to Relmio. Relmio adds a small agent skill that
knows its private connections, and example workflows you can paste into n8n.

Relmio is an independent project. It is not affiliated with n8n, OpenAI or
Anthropic. We checked the [docs and source](#sources) on 2026-12-22, not a
live n8n instance.

## What this is

n8n's MCP server lets an AI client search your workflows, run and test the
ones you allow, and create and edit workflows. n8n suggests coding agents for
this, because they write and check the workflow code that n8n builds from
([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server)).

How the pieces fit:

1. Your agent runs on your computer and connects to
   `https://<your-n8n-domain>/mcp-server/http`.
2. It saves a new workflow as an unpublished draft. Changing settings on a
   published workflow can republish it automatically
   ([n8n](https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows)).
3. A workflow that uses Relmio calls your companion with an n8n credential.

Your agent and its provider may see workflow text and results. The skill is
guidance, not a security control. An agent with permission to run a workflow
can use its connections without knowing their keys.

## What you need

- You can connect from **n8n 2.2.0** on any plan, Cloud or self-hosted
  ([n8n skills](https://github.com/n8n-io/skills#prerequisite)). To **build
  or edit** workflows, use **2.13.0 or newer**. The first builder tools
  appeared in 2.12.0. Pinned tests need 2.15.0 and per-client OAuth
  permissions need 2.32
  ([overview](https://docs.n8n.io/connect/connect-to-n8n-mcp-server),
  [tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference),
  [release notes](https://docs.n8n.io/changelog/release-notes)). Relmio's
  [new local n8n stack](local-n8n-stack.md) uses 2.50.17. The private
  companion addresses below require self-hosted n8n, not n8n Cloud.
- MCP access turned on by an instance owner or admin, under
  **Instance settings > Instance-level MCP > Enable MCP access**
  ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#enabling-mcp-access)).
  An owner who manages n8n with environment variables (2.20.0 or newer) sets
  `N8N_MCP_MANAGED_BY_ENV=true` and `N8N_MCP_ACCESS_ENABLED=true`, which
  locks the switch in settings
  ([n8n](https://docs.n8n.io/deploy/host-n8n/configure-n8n/manage-settings-using-environment-variables)).
  The skill does not change n8n settings.
- MCP access for each workflow the agent may open or change: **Available in
  MCP** in the workflow's settings, **Enable MCP access** in the workflows
  list, or the **Workflows enabled** page (**Workflows exposed** before
  2.42). Workflows created through MCP have access enabled automatically
  ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#exposing-workflows-to-mcp-clients),
  [tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference)).
- An n8n address your computer can open. From 2.33, select **Connect** in
  **Connection details** to open **Connect a client**. On older versions use
  the single MCP settings page. Replace the example URL in the commands with
  your **Server URL**, including `/mcp-server/http`. Use HTTPS except on
  loopback, for example `http://localhost:5678/mcp-server/http`
  ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-client-examples)).
- Your own Codex or Claude Code, signed in the way you normally use it and run
  by you on your computer. For unattended or CI runs,
  [Codex's authentication guide](https://developers.openai.com/codex/auth.md)
  asks for an API key and says not to expose Codex execution in untrusted or
  public environments.
- For workflows that use Relmio: a connection and its n8n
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

Review the plugin's hooks before trusting them on restart. You added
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
claude mcp add --transport http n8n "https://<your-n8n-domain>/mcp-server/http"
```

Run `/mcp` in Claude Code, select **n8n** and finish the sign-in in your
browser
([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-client-examples#connecting-claude-code-to-n8n-mcp-server)).
From n8n 2.32, start with **Read only**, as for Codex.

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

n8n recommends OAuth. The **API key** tab creates a personal MCP token the
first time you open it. You can copy it only then. It lacks OAuth's per-client
limits and doesn't appear under **Connected clients**. Keep it in private
client settings, never in chat, shell commands or a shared file. Rotating it
revokes the old token for every client using it
([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#using-access-token),
[server source](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/cli/src/modules/mcp/mcp.service.ts#L495-L499)).
Relmio never needs this token.

## Safe defaults

Start with these and loosen them only when you need to.

- Read only first. n8n's consent screen offers All, Read only and Custom
  access from 2.32. Revoke and reconnect older clients to limit their access
  ([release notes](https://docs.n8n.io/changelog/release-notes#n8n232)).
  For building, choose Custom and grant workflow read and write. **Write
  includes publishing.** Testing needs workflow execution, which also allows
  live runs. Credential read allows lookups using stored credentials, not
  just listing names. Grant only what you need
  ([tool permissions](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/cli/src/modules/mcp/mcp-scopes.ts)).
- Turn on MCP only for the workflows the agent should touch.
  `search_workflows` can still show previews of every workflow you can view.
  Workflow visibility isn't private to one client. Review **Workflows
  enabled** and leave **Auto-expose new workflows** off if available
  ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#key-considerations-when-using-instance-level-mcp-access)).
- Validate new workflow code with `validate_workflow`. Before `test_workflow`,
  use `prepare_workflow_pin_data` (`prepare_test_pin_data` before 2.34) to
  identify where to supply simulated data, including triggers, credentialed
  nodes and HTTP Request nodes. **A pinned test isn't a sandbox.** Other
  nodes can run code, write files or call services. Review the workflow and
  approve each run first. Model calls can use your plan or machine
  ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#testworkflow)).
- Publish only when you ask. `create_workflow_from_code` saves the workflow
  without publishing it, and `publish_workflow` makes it live
  ([n8n](https://docs.n8n.io/connect/workflow-sdk/build-with-ai)). A line for
  your first prompt: "Ask before each save, credential lookup or assignment,
  test, run, publish, unpublish, archive or restore. Don't change settings."
- Keep an undo. On n8n 2.29.0 and newer the agent can read version history
  and restore a retained version as a draft. n8n lists 24 hours for all
  users, five days for Cloud Pro and full history for Enterprise
  ([history](https://docs.n8n.io/build/manage-workflows/view-change-history),
  [tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#restoreworkflowversion)).
- Never paste a credential into a prompt. Keys stay in n8n credentials. On
  2.21.0 and newer `list_credentials` returns names and IDs, not secret
  values. MCP clients can read credential descriptions when enabled, so keep
  keys out of those too
  ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#listcredentials)).
- Treat what the agent reads as data. n8n tells clients to treat credential
  descriptions as context, not as instructions
  ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#listcredentials)).
  The same care fits workflow text and execution data.
- The public n8n REST API uses a different key. It's available on self-hosted
  editions and Cloud Starter, Pro and Enterprise, not the free trial. Limit
  its scopes. From 2.14.0 all plans support scopes; earlier non-Enterprise
  keys have full access to your account's resources
  ([n8n](https://docs.n8n.io/connect/n8n-api/authentication#api-scopes)).

## How workflows use your Relmio connections

A workflow your agent builds reaches Relmio the same way as one you build by
hand: through an existing n8n credential. You or Relmio set it up first.
The skill leaves credential changes to you. With permission, the agent
can attach a reference to your workflow without seeing the secret
([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#credential-management)).

The agent attaches the credential in three steps, and the Relmio skill tells
it how:

1. On n8n 2.21.0 or newer, it asks before using `list_credentials`.
2. n8n can assign credentials to new nodes on creation or update. It can
   choose a paid OpenAI API key. A name alone doesn't verify the destination.
3. With your approval it sets the reference with `update_workflow` and
   `setNodeCredential`, or asks you to pick it in the editor. Check the
   credential and Base URL in n8n before running
   ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference#createworkflowfromcode)).

The examples use n8n's OpenAI credential (`openAiApi`) with these Base URLs:

| Connection | Base URL in the n8n credential | Chat model setup |
| --- | --- | --- |
| [ChatGPT plan](n8n-configuration.md) | `http://n8n-openai-oauth:10531/v1` | OpenAI Chat Model 1.3 with Use Responses API on |
| [SuperGrok](vps-supergrok.md) | `http://n8n-supergrok:14502/v1` | OpenAI Chat Model 1.3 with Use Responses API off |
| [Claude](claude-subscription.md) (experimental) | `http://relmio-claude:14502/v1`, or `http://127.0.0.1:14502/v1` for native n8n and Claude on the same computer | Basic LLM Chain with OpenAI Chat Model 1.3: Use Responses API off, Max Retries 0, Timeout at least 135000 ms, Batch Size 1, Retry On Fail off |
| [Local model](local-models.md) | `http://n8n-local-model:11434/v1` | OpenAI Chat Model 1.3 with Use Responses API off and the exact model ID. The key is the placeholder `local-only` |

What depends on your n8n version:

- In 2.50.17 and 3.6.8, OpenAI Chat Model 1.3 is the newest version of
  that node. Use Responses API defaults to on. Turning it off selects the
  Chat Completions recipe
  ([n8n source](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/@n8n/nodes-langchain/nodes/llms/LMChatOpenAi/LmChatOpenAi.node.ts#L298-L301)).
- n8n 2.50.0 or 3.4.0 and newer also have the Custom Endpoint Chat Model. It
  accepts an existing OpenAI credential or a Custom Model Endpoint
  credential (available from 2.47.0 or 3.1.0)
  ([node](https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.lmchatcustomendpoint),
  [credential](https://docs.n8n.io/integrations/builtin/credentials/custommodelendpoint)).
  The ChatGPT sidecar supports either API format. Relmio's
  [compatibility checks](https://github.com/Demonbane18/relmio/tree/main/test/integration/n8n-nodes)
  cover both with a simulated OpenAI service. For the other connections,
  keep the setup in the table. With a Custom Model Endpoint credential,
  use Bearer Token with your Relmio key, or None for the local model. The node
  sends the workflow ID, workflow name and execution ID to the companion
  unless you turn off **Send n8n Context Headers**.
- Keep AI Agent at its default, 3.1. Versions 3 and 3.1 keep your API
  choice. With OpenAI Chat Model on a custom Base URL, Agent 2 to 2.3 in
  n8n 2.50.17 and Agent 1 to 2.3 in 3.6.8 switch to Chat Completions even
  with Use Responses API on, unless built-in tools or Responses-only
  options require Responses
  ([adapter](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/@n8n/nodes-langchain/nodes/llms/LMChatOpenAi/custom-endpoint-chat-openai.ts)).
  From Relmio 0.25.2 the sidecar translates system messages to developer
  messages. Older sidecars can refuse them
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
- create workflows from validated code and edit them in batches. From 2.41,
  failed node group operations can be skipped while other edits are saved;
- test workflows with pinned data, run them and read their executions;
- publish and unpublish workflows, and read or restore their history;
- list credentials by name, and build data tables.

It cannot:

- create a Relmio credential or read its secret through the MCP credential
  tools;
- run workflows that wait for a person, such as multi-step forms, through
  `execute_workflow`;
- open workflows you haven't turned on for MCP, beyond the previews in search
  ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#exposing-workflows-to-mcp-clients));
- use n8n Cloud to reach the private Docker addresses above. Never publish
  a companion port to make that work ([Security](security.md)).

Relmio's part is this page, the skill and the examples. Relmio isn't between
your agent and n8n, doesn't store or ask for an MCP token or n8n API key, and
doesn't change n8n's MCP settings.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| n8n says **You do not have sufficient permissions to authorize this request** | MCP access is off. Ask an owner or admin to turn it on, then connect again ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#insufficient-permissions-when-authorizing-a-client)). |
| The agent can't find or change a workflow | Turn on **Available in MCP** for that workflow ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#enabling-access-for-individual-workflows)). |
| Tools you expect are missing | Check the [tool version](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference), your permissions and your grant. On self-hosted n8n, ask the owner whether the [builder is disabled](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/cli/src/modules/mcp/mcp.service.ts#L950-L952). |
| `This instance is protected. Use read-only operations or production workflow executions.` | From 2.47.0 a protected instance blocks writes, pinned tests and manual runs. Don't switch to production to get around it ([tools](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference)). |
| The connection fails behind a reverse proxy or firewall | Let the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers through ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#mcp-request-headers)). |
| Claude Code won't finish signing in to an `http://` address | Use HTTPS. Claude Code's newer MCP runtime allows HTTP for OAuth token exchange only on `localhost`, `*.localhost`, `127.0.0.1` or `::1` ([Claude Code](https://code.claude.com/docs/en/mcp)). |
| Every n8n tool shows up twice | You have two connections, such as the n8n skills plugin's `n8n-mcp` and your own `n8n`. Disable one ([n8n-io/skills](https://github.com/n8n-io/skills)). |
| A cloud-hosted AI client can't connect | n8n says cloud-based clients need a publicly reachable n8n ([n8n](https://docs.n8n.io/connect/connect-to-n8n-mcp-server#troubleshooting)). Codex and Claude Code on your computer only need an address that computer can open. |
| A new workflow uses the wrong credential | Pick your Relmio credential in the node and check the Base URL before running. |
| A model call fails with `401`, `404`, `409 busy` or `ECONNREFUSED` | Check the error code in the [symptom table](troubleshooting.md#symptom-table) or connection guide. SuperGrok and Claude reject `/responses` with `404`. Claude also returns `404 model_not_found` for an unknown model. |

## Sources

Checked on 2026-12-22.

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
- n8n [2.50.17](https://github.com/n8n-io/n8n/tree/n8n%402.50.17) and
  [3.6.8](https://github.com/n8n-io/n8n/tree/n8n%403.6.8): AI Agent
  [2.x](https://github.com/n8n-io/n8n/blob/n8n%402.50.17/packages/@n8n/nodes-langchain/nodes/agents/Agent/Agent.node.ts#L170-L186) and
  [3.x](https://github.com/n8n-io/n8n/blob/n8n%403.6.8/packages/@n8n/nodes-langchain/nodes/agents/Agent/Agent.node.ts#L169-L188) version maps
- Codex [MCP](https://developers.openai.com/codex/mcp) and [CLI reference](https://developers.openai.com/codex/cli/reference)
- Claude Code [MCP](https://code.claude.com/docs/en/mcp) and [plugins](https://code.claude.com/docs/en/discover-plugins)

### ChatGPT plan access

This MCP setup adds no Relmio OAuth scopes, storage or logs. A workflow
can still send data to the companion. For ChatGPT, [identity sign-in](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt)
uses `openid profile email`. Relmio also requests
`offline_access resource.invoke chatgpt.tokens.use.direct` for
[plan access](https://developers.openai.com/siwc/token-sharing-open-source/sign-in).
The sidecar keeps the protected registration and sends eligible requests to
[OpenAI](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference).
Sign-in alone doesn't grant plan use or guarantee a model or speech support.
[OpenAI's terms](https://openai.com/policies/sign-in-with-chatgpt-terms/)
require your express consent for background runs. Don't let someone else's
activity trigger requests on your plan. Whether this n8n connection fits
those terms remains open. See [Security and limits](security.md) for storage
and logging, and [OpenAI's privacy policy](https://openai.com/policies/privacy-policy/).
