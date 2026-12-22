# Claude companion: official-source check

Checked 2026-12-11 for Relmio 0.25.1 (commit `28c0f28`). Anthropic's rules
for using a Claude plan through other software moved after the
[2026-11-04 wizard source check](claude-wizard-source-check-2026-11-04.md).
This is now the current Claude record; the 2026-11-04 one is historical. The
companion's code, its routes and the wizard's options are unchanged, and the
same change updates disclosures and documentation only.

This record is not Anthropic approval, legal advice or a compliance
determination. Owner-only use, notices and review answers do not make the
route authorized.

## Scope and method

- Anthropic, Claude Code and n8n pages were fetched on 2026-12-11. Archived
  copies and dated PDF copies were compared to find what changed after
  2026-11-04. The Usage Policy line and the sign-in help article's sentences on
  usage-credit billing and prohibited third-party tools, quoted under
  [What changed](#what-changed-since-2026-11-04), were re-read on the live
  pages the same day.
- Relmio's Claude code was read at commit `28c0f28`:
  `src/gateway/claude-chat.js`, `src/claude/*.js` and
  `src/services/vps-claude.js`, plus the companion templates, the wizard
  server's filters and the local installer where they carry Claude data. Line
  numbers refer to that commit. A diff against the 0.24.0 release (`364b465`),
  which the previous record covered, shows what changed since.
- No sign-in, provider call, inference, Docker, SSH, build or deployment was
  run for this record. Code observations describe the source, not runtime
  behavior.
- OpenAI flows are outside this change. OpenAI sources were not fetched again
  for this record. The
  [2026-12-02 OpenAI source check](openai-source-check-2026-12-02.md) stays
  the current OpenAI comparison.

Labels follow the earlier checks. **Confirmed:** a primary source states it.
**Observed:** seen in Relmio's source, official source code or an archived copy
of an official page. **Open:** no source found resolves it. **[INFERENCE]:**
reasoning from the sources, not a statement in them.

## Sources and dates

"Not shown" means the fetched page displayed no published or updated date.

### Anthropic and Claude Code

| Source | Displayed date | Relevant finding |
| --- | --- | --- |
| [Usage Policy](https://www.anthropic.com/legal/aup) | Not shown on the live page. Dated copies effective [Nov 12, 2026](https://assets.claude.com/88cf16e8b7d203be16d2c726bcd28a6ec7c7f5c8.pdf) and [Dec 8, 2026](https://assets.claude.com/2cfdf64a3d6099f2319bb70fab9daf6992f8795d.pdf). The [previous version](https://web.archive.org/web/20260914162056/https://www.anthropic.com/legal/aup) shows "Effective September 15, 2025". | New line on services that route requests through consumer subscriptions, in force since 2026-11-12 and kept on 2026-12-08. The previous version had no such line. |
| [Usage Policy update announcement](https://www.anthropic.com/news/2026-usage-policy-update) | Published 2026-10-08, modified 2026-10-14 | "The updated policy takes effect on November 12." It does not mention the subscription line. |
| [Cryptanalysis safeguards changelog](https://claude.com/changelog/cyber-safeguards-cryptanalysis) | 2026-12-08 | The 2026-12-08 policy version is a cryptanalysis update that keeps the subscription line. |
| [Log in to your Claude account](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) | Not shown. Archived [2026-10-31](https://web.archive.org/web/20261031210649/https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) and [2026-11-08](https://web.archive.org/web/20261108054500/https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) | Third-party tool passages were online by 2026-10-31 and missed by the previous record. Linked-billing wording was added between 2026-11-08 and 2026-12-11. |
| [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) | Not shown. Same text as the [2026-11-03 archive](https://web.archive.org/web/20261103124617/https://code.claude.com/docs/en/legal-and-compliance) | Unchanged. |
| [Agent SDK quickstart](https://code.claude.com/docs/en/agent-sdk/quickstart) and [overview](https://code.claude.com/docs/en/agent-sdk/overview) | Not shown. Same note in the [2026-11-04 archive](https://web.archive.org/web/20261104000000/https://code.claude.com/docs/en/agent-sdk/quickstart) | Unchanged "Unless previously approved" note. |
| [Use the Claude Agent SDK with your Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) | Updates dated 2026-10-07 and 2026-06-15 | Unchanged billing facts. |
| [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) | Dated [copy](https://assets.claude.com/399b2834d66aef85393d3c0ebe02a68c58dd59a3.pdf) effective Oct 8, 2025 | Unchanged. |
| [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) | Dated [copy](https://assets.claude.com/cbc0cee5a5580ef30c81ccf745ef439aa7c47921.pdf) effective Jun 17, 2025 | Unchanged. |
| [Linked billing](https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing), [Linked Billing Terms](https://www.anthropic.com/legal/linked-billing-terms), [platform release notes](https://platform.claude.com/docs/en/release-notes/overview) | Release-notes entry 2026-11-17; others not shown | Beta since 2026-11-17. Subscription plans cannot be linked. |
| [Monthly API credits for Max, Ultra and Team plans](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans) | Not shown | Credit amounts and limits for the API key route. |
| [Claude for Open Source](https://claude.com/contact-sales/claude-for-oss) and its [terms](https://www.anthropic.com/claude-for-oss-terms) | Not shown | A personal plan for maintainers, not permission for a product. |
| [Headless mode](https://code.claude.com/docs/en/headless) | Not shown. The bare-mode note is also in the [2026-11-03 capture](https://web.archive.org/web/20261104000000/https://code.claude.com/docs/en/headless) | `claude -p` is the Agent SDK through the CLI. `--bare` is to become the default for `-p`. |
| [LLM gateway](https://code.claude.com/docs/en/llm-gateway), section "Subscriptions and gateways" | Not shown | Gateways on the subscription path "must forward `Authorization`". |
| [Claude Code changelog](https://code.claude.com/docs/en/changelog) | 2.1.317 on 2026-11-03, 2.1.318 on 2026-11-04, 2.1.328 on 2026-11-19, 2.1.341 on 2026-12-09 | Relmio's 2.1.317 pin lags 2.1.341. |
| [Model configuration](https://code.claude.com/docs/en/model-config) | Not shown | Default models and Fable billing in `-p`. |
| [Claude Fable models on your plan](https://support.claude.com/en/articles/15424964-claude-fable-models-on-your-plan) | Not shown | Fable 5.2 needs Claude Code 2.1.321. |
| [Pricing](https://claude.com/pricing) | Not shown | Free plans have no Claude Code. |

### n8n

| Source | Displayed date | Relevant finding |
| --- | --- | --- |
| [Anthropic credentials](https://docs.n8n.io/integrations/builtin/credentials/anthropic), with the credential source at [n8n@2.44.6](https://github.com/n8n-io/n8n/blob/n8n%402.44.6/packages/@n8n/nodes-langchain/credentials/AnthropicApi.credentials.ts) and the Anthropic Chat Model source at [n8n@2.46.4](https://github.com/n8n-io/n8n/blob/n8n%402.46.4/packages/@n8n/nodes-langchain/nodes/llms/LMChatAnthropic/LmChatAnthropic.node.ts) | Not shown | The built-in credential takes an API key. The node calls Anthropic directly. |
| [Tools Agent](https://docs.n8n.io/integrations/builtin/cluster-nodes/root-nodes/n8n-nodes-langchain.agent/tools-agent) | Not shown | The AI Agent needs a tool-calling model. |
| [Chat Hub](https://docs.n8n.io/build/ways-of-building-workflows/chat-hub) and its [provider list](https://github.com/n8n-io/n8n/blob/master/packages/@n8n/api-types/src/chat-hub.ts) | Not shown | Admins set providers, including Anthropic, in Instance settings > Chat. |
| [Set up n8n Assistant](https://docs.n8n.io/deploy/host-n8n/configure-n8n/set-up-n8n-assistant) and its [configuration notes](https://github.com/n8n-io/n8n/blob/master/packages/@n8n/instance-ai/docs/configuration.md) | Not shown | Needs a model provider API key. `N8N_INSTANCE_AI_MODEL` takes `provider/model`. |
| [Connect to n8n's MCP server](https://docs.n8n.io/build/ways-of-building-workflows/connect-to-n8n-mcp-server) and [MCP client examples](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-client-examples) | Not shown | Documents the `claude mcp add` command for Claude Code. |
| [Release notes](https://docs.n8n.io/release-notes) | Entries dated 2026-10-27 to 2026-12-08 | n8n 3.0 on 2026-10-27 through 3.6 on 2026-12-08. |

## What changed since 2026-11-04

### Usage Policy

**Confirmed:** the Usage Policy version announced on 2026-10-08 took effect on
2026-11-12. Among the uses it prohibits:

> "Resell, proxy, or otherwise provide access to Claude through unauthorized
> means, including services that route requests through consumer
> subscriptions or misrepresent the product or client being used"

The same version widens the sign-in bypass line: "Intentionally bypass or
interfere with capabilities, restrictions, or guardrails established within
our products, including by circumvention of the account sign-up or log-in
process ... without prior authorization from Anthropic". It also says:
"Agentic use cases must comply with the Usage Policy. Users are responsible for
ensuring that agents they build or deploy, including actions those agents take
through tools, browsers, or connected systems, comply with this Usage Policy."

The version effective 2026-12-08 keeps both lines. The version in force on
2026-11-04, effective September 15, 2025, had neither; its bypass line covered
only "instructing the model to produce harmful outputs". The announcement does
not mention the subscription line.

**Observed:** no Relmio record before this one cites the Usage Policy. The
2026-11-04 wizard check's Anthropic source table has no Usage Policy entry.

### Sign-in help article

**Confirmed:** these passages appear in the 2026-10-31 archive, so they were
online before the previous record, which did not cite them:

> "The preferred way to access Anthropic services using third-party software,
> tools, or services (“third-party tools”), including open-source projects, is
> through API key authentication through Claude Console or a supported cloud
> provider, or through linked billing in apps that offer it. Anthropic may at
> its discretion allow paid subscribers who have enabled usage credits to use
> certain third-party tools to access Anthropic services included in paid
> subscription plans, but reserves the right to draw use of such third-party
> tools from usage credits rather than subscription limits."

> "Use of third-party tools that misrepresent their identity to Anthropic's
> servers, attempt to route third-party traffic against subscription limits,
> or otherwise violate applicable terms or policies is prohibited and such use
> may be enforced against."

The article also says plans support "ordinary use of native Anthropic
applications". The words "or through linked billing in apps that offer it"
were added between 2026-11-08 and 2026-12-11; the rest of its subscription
section is unchanged.

**[INFERENCE]:** "third-party traffic" can mean traffic from third-party tools
or traffic from third parties. The article does not say which.

### Linked billing

**Confirmed:** linked billing launched in beta on 2026-11-17. "Claude
subscription plans (Pro, Max, Ultra, Team, and Enterprise) can't be linked".
Its terms say the customer may not "(a) operate a gateway, router, proxy, or
similar service that relays access to the Services without materially
transforming Inputs or Outputs; (b) access, power, or operate Claude Code,
Claude.ai, Claude for Work, or any other application, client, agent, or
interface Anthropic makes available". Monthly API credits from Max, Ultra and
Team plans cannot pay linked usage.

**[INFERENCE]:** linked billing does not fit the companion.

### Claude Code

**Confirmed:** Claude Code moved from 2.1.317 (2026-11-03) to 2.1.341
(2026-12-09). Version 2.1.318 adds `credential_expires_at` to `claude -p` JSON
results and `loginExpiresAt` to `auth status`. Version 2.1.321 is the minimum
for Fable 5.2. Version 2.1.328 adds `CLAUDE_CODE_DISABLE_DEFERRED_TOOL_RESUME`.
The 2.1.341 entry reads: "Changed `claude -p` to stop before continuing another
account's or API key's session (rolling out)".

**Observed:** Relmio still pins 2.1.317 (`src/claude/launcher.js:11`;
`src/templates/claude-companion/Dockerfile:6-9`).

### n8n

**Confirmed:** n8n 3.0 shipped on 2026-10-27 with breaking changes, and 3.6
shipped on 2026-12-08. The 2.x line continues (2.50.3 on 2026-11-27).

**Observed:** Relmio's Claude verification records cover n8n 2.44.6 and 2.46.4
only.

**Open:** the companion is untested with n8n 3.x.

## What stayed the same

**Confirmed** by comparison with archived copies and dated PDFs:

- [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
  has the same text as the 2026-11-03 archive. It still says OAuth
  authentication "is designed to support ordinary use of Claude Code and other
  native Anthropic applications". It says developers building products
  "should use API key authentication through Claude Console or a supported
  cloud provider" and "Anthropic does not permit third-party developers to
  offer Claude.ai login into their own applications, or to route requests
  through Free, Pro, Max, or Ultra plan credentials on behalf of their users."
  It also says "developers may not collect, store, or intermediate Claude.ai
  credentials or session tokens", "The Claude Code binary must not be
  modified." and "Anthropic reserves the right to take measures to enforce
  these restrictions and may do so without prior notice."
- The [Agent SDK quickstart](https://code.claude.com/docs/en/agent-sdk/quickstart)
  still says: "Unless previously approved, Anthropic does not allow third party
  developers to offer claude.ai login or rate limits for their products,
  including agents built on the Claude Agent SDK."
- The [Agent SDK plan article](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
  (latest update 2026-10-07) still says "when you're signed in with your Claude
  plan, the Claude Agent SDK and `claude -p` still draw from your subscription
  limits." That is a billing fact, not permission.
- The [Consumer Terms](https://www.anthropic.com/legal/consumer-terms)
  (effective Oct 8, 2025) still say "You also may not make your Account
  available to anyone else." They also forbid, "Except when you are accessing
  our Services via an Anthropic API Key or where we otherwise explicitly permit
  it, to access the Services through automated or non-human means, whether
  through a bot, script, or otherwise."
- The [Commercial Terms](https://www.anthropic.com/legal/commercial-terms)
  (effective Jun 17, 2025) are unchanged.
- The [headless page](https://code.claude.com/docs/en/headless) still says
  "`--bare` is the recommended mode for scripted and SDK calls that don't need
  hooks, and will become the default for `-p` in a future release." and "In
  bare mode, Claude Code never reads OAuth credentials or the system keychain."

## What Relmio reads, stores, transmits and logs

This inventory describes source code at commit `28c0f28`, not packet capture.
"Since 0.24.0" compares with the release the previous record covered.

| Boundary | Reads, stores, transmits or logs | Receivers and evidence | Since 0.24.0 |
| --- | --- | --- | --- |
| Prompt inference | Reads the bearer, model and text messages. Refuses tools, a forced tool choice, parallel tool calls, non-text formats and tool rows (`src/gateway/claude-chat.js:190-266`). Joins the messages into one prompt and writes one `client_composed` stream-json message to Claude Code's standard input (`:262-263`, `:776-780`). Starts a fresh `claude -p` with fixed arguments: no tools, an empty MCP configuration, one turn and no saved session (`:680-686`). Returns validated text and token usage. Counts native stderr against a limit and never logs or returns it (`:761-765`). One request runs at a time (`:859`). | n8n or the calling app, the companion's memory, the official Claude Code process and Anthropic. Docker-network HTTP is unencrypted. | Unchanged. |
| Native environment | Passes only a fixed environment: the home folder, a dedicated `CLAUDE_CONFIG_DIR` and flags that turn off nonessential traffic, refusal fallback, fast mode, marketplace auto-install and IDE auto-connect (`claude-chat.js:689-705`). No inherited API key or base URL reaches Claude Code. | Official Claude Code; Anthropic and the telemetry processors Anthropic documents. The flags are requests to Claude Code, not measured egress. | Unchanged. |
| Native output checks | Tool, subagent, hook, command, permission-denial and deferred-tool signals end the request (`:385-395`, `:417-436`, `:560-609`). `system/init` must report no tools, MCP servers or skills and `apiKeySource: "none"` (`:598-609`). A `rate_limit_event` with status `rejected` or code `credits_required` returns `provider_quota` (`:618-624`). `/health` reports `providerReadiness: "not-probed"`, and `/v1/models` lists the configured IDs without contacting Anthropic (`:846-855`). | The caller receives a fixed error code. | Unchanged. |
| Relmio access key | Generates a random key. The bundle's `.env` holds only its SHA256 (`src/claude/companion.js:88-103`). The adapter compares SHA256 values in constant time and never gives the key to Claude Code (`claude-chat.js:121-126`). The VPS install result carries the plaintext once (`src/services/vps-claude.js:411`). The model check sends the key on standard input to a probe inside the container, which returns only model IDs (`vps-claude.js:72-73`, `:488-500`). Native setup writes `n8n-api-key.txt` and `key.sha256` with owner-only modes (`src/claude/local.js:125-130`). | Browser, clipboard if copied, local Relmio, the companion and n8n's credential store once the key is entered or imported. | Unchanged. |
| Owner review and approval | Records four owner answers and an approval of 7 days minus 1 hour in `launch.json` (`companion.js:66-82`). The launcher refuses to start Claude Code after expiry or when the runtime, binary or directories change (`launcher.js:147-169`, `:331-351`). The answers record the owner's judgment; Relmio does not check policy, sign-in or billing. | Local or VPS file system, Docker, host administrators and backups. | Unchanged. |
| Launcher files and logs | Reads `launch.json` and the executable bytes and checks the pinned SHA256 (`launcher.js:172-199`). Creates private directories and `.relmio-claude.lock`, which holds its process ID and start time (`:207-239`). Logs the listener origin (`:366`) or a fixed refusal code (`:378`). | Owner terminal or Docker log collector, host administrators and backups. | Changed in 0.25.0: `account_locked` adds a fixed recovery hint with no paths (`:26-34`). No new data. |
| Sign-in | The owner runs Claude Code's own `auth login` in a terminal. Locally, `relmio claude companion login` inherits the terminal and stops after 15 minutes (`src/services/claude-login.js:17-52`). On a VPS, `login.sh` runs over the owner's SSH session (`vps-claude.js:241-244`; `src/templates/claude-companion/login.sh:5-10`). Relmio has no sign-in form, paste-code field or OAuth client. | Owner terminal and browser, SSH and Docker transport, official Claude Code and Anthropic's sign-in service. | Changed in 0.25.0: `login.sh` formats the three status fields with Node inside the companion instead of `python3` on the host (`login.sh:13-14`). The full status output passes through a host pipe into that process; only three fields print. |
| Credential custody | Claude Code keeps its login under `CLAUDE_CONFIG_DIR=/data/account/config` in the Docker volume `relmio-claude_claude-account` (`companion.js:76-79`; `vps-claude.js:26`; `compose.yml:17-18,33-34`). The container runs as UID 10001 with a read-only root and no capabilities, and the template declares no published port or Docker socket (`compose.yml:11-23`). | Official Claude Code, Docker storage, host administrators and backups. Anthropic receives sign-in and refresh traffic. | Unchanged. |
| Sign-in status | Runs `claude auth status --json` in the companion. The raw output reaches Relmio's local server, over SSH for a VPS, and is reduced to `loggedIn`, `authMethod` and `subscriptionType` (`companion.js:118-131`; `vps-claude.js:295-302`; `src/services/local-n8n-claude-installer.js:397-405`). The server checks those fields again before the browser sees them (`src/web/server.js:2864-2871`, `:5399-5407`). The VPS command sets `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`; the local status command does not (`vps-claude.js:87-90`; `local-n8n-claude-installer.js:25`). | Official Claude Code, Docker, SSH transport and the local Relmio process. The browser gets three fields. | Unchanged. |
| VPS writes and status | After host-key confirmation, a direct-root session and a separate final confirmation, writes only `/docker/n8n-openai-oauth/claude` and its operation lock (`vps-claude.js:19-46`, `:374-421`, `:456-479`). Renewal rewrites only `launch.json` and restarts only the companion (`:423-436`). | Selected VPS, Docker, host administrators and backups. | Changed in 0.25.0: renewal, sign-out and removal set an existing shared folder to mode 0700 (`:81-84`). Changed in 0.25.1: install refuses unsupported networks (`:283`); after an unknown remote outcome, a failed install keeps its error and the operation lock instead of rolling back (`:412-420`); status returns the installation's random ID so the page can match a saved one-time key (`:257`; `server.js:2812-2814`). |
| Local credential import | For a Relmio-created n8n stack, sends the key and private base URL to `n8n import:credentials` over standard input and records the credential ID, name and time in `.runtime/credentials.json` (`server.js:5154-5176`; `src/services/local-n8n-stack-credentials.js:83-97`). | Selected local n8n, Docker, n8n storage and administrators, and backups. | Unchanged. |
| Sign-out and removal | Sign-out runs Claude Code's `auth logout` (`vps-claude.js:438-446`; `local-n8n-claude-installer.js:482-484`). VPS removal deletes the container, the login volume and the bundle (`vps-claude.js:448-454`). | Same as credential custody. Removal does not delete backups or provider-side data. | Changed in 0.25.0: local removal keeps the login volume when the owner ticks **Keep my Claude sign-in for a reinstall** (`local-n8n-claude-installer.js:469-517`). |
| Build downloads | Fetches the Node base image, Debian packages and the official Claude Code binary from `downloads.claude.ai`, checked against its SHA256 (`Dockerfile:3-24`). | Container registry, Debian mirrors and Anthropic's download host. | Unchanged. |
| Wizard help links | The Claude notices link to the hosted guide. Opening a link sends ordinary browser request data to that site. | Relmio's website host. | Changed with this record: the notices also link to the guide's **Policy risk** section. |

**Observed:** the comment at `vps-claude.js:4` still says only three status
fields leave the VPS. The full status output crosses SSH to the local Relmio
process before filtering, as finding 3 of the previous record noted. The
browser-side guarantee holds.

## Three separate checks

Sign-in, plan permission and model capability stay separate questions. A
working sign-in answers none of the other two.

### Sign-in

**Confirmed:** the legal and compliance page says "sign-in to a Claude account
must complete through Anthropic's own flow." It also says: "Nor does it prevent
an end user from signing in to the unmodified Claude Code binary with their own
Claude subscription, including where a platform hosts Claude Code as described
under Can customers offer Claude Code in their products? above."

**Observed, unchanged in substance:** the owner signs in through Claude Code's
own `auth login` in a terminal, locally or over SSH. Relmio reads only the
filtered status. It defines no Anthropic OAuth client or scope list. The
0.25.0 change to `login.sh` moved status formatting into the companion; it did
not change what reaches the terminal.

**Open:** Claude Code chooses the actual OAuth grant and scopes. The scopes
seen on 2026-11-04 were not observed again. A successful sign-in is not
permission.

### Plan permission

**Confirmed:** since 2026-11-12 the Usage Policy prohibits providing access to
Claude "through unauthorized means, including services that route requests
through consumer subscriptions". The sign-in help article says third-party
tools should prefer API keys, that Anthropic "reserves the right to draw use of
such third-party tools from usage credits rather than subscription limits", and
that tools which "attempt to route third-party traffic against subscription
limits" are prohibited. The Agent SDK note and the legal and compliance
restrictions are unchanged.

**Confirmed:** Claude for Open Source gives a maintainer "6 months of Claude
Ultra on us", with "Individual Use Only" and "Account Sharing Prohibited"
terms. Linked billing excludes every subscription plan. The legal and
compliance page names one contact route: "For questions about permitted
authentication methods for your use case, please contact sales."

**Open:** no public consent path was found for using a subscription inside a
third-party tool. The contact route's requirements are not published, and the
help article's discretionary allowance for "certain third-party tools" has no
published list or criteria.

**Observed:** installation and renewal still require four owner answers
(`vps-claude.js:92-97`; `companion.js:66-82`). The VPS review question reads "I
reviewed the effective Claude policy and confirm this personal use is
permitted." (`src/ui/claude-vps.html:171`). It records the owner's judgment, not
a resolved finding.

**Open:** no public source says whether an owner-only, self-hosted adapter that
runs unmodified Claude Code for the owner's own n8n is authorized. Relmio has no
approval.

### Model capability and billing

**Confirmed:** Opus 5.5 is the default on every paid plan: "Pro, Max, Ultra,
Team, Enterprise, and Anthropic API: defaults to Opus 5.5". Free plans have no
Claude Code. In `-p`, "When a Fable request there would bill to usage credits,
Claude Code bills it without asking". n8n's Tools Agent "implements LangChain's
tool calling interface" and "passes the parser to the model as a formatting
tool". n8n Assistant setup requires "A model provider: An API key for
Anthropic, OpenAI, or OpenRouter".

**Observed, unchanged:** the adapter is text only. It refuses tool requests,
runs Claude Code with tools and MCP servers off for one turn, fails closed on
tool activity, refuses Fable IDs and lists models without a provider call
(`claude-chat.js:105-108`, `:190-266`, `:680-686`, `:846-855`;
`launcher.js:42-49`).

**[INFERENCE]:** a text-only adapter fits none of n8n's agent surfaces: the AI
Agent with tools, Chat Hub agents with tools or the n8n Assistant. When `--bare`
becomes the default for `-p`, subscription use of `-p` will need an opt-out
that may not exist.

**Open:** model access on a given account, actual charges and remaining
allowance need target-specific evidence.

## Findings

1. **Confirmed:** the Usage Policy line on services that route requests through
   consumer subscriptions has been in force since 2026-11-12 and was kept on
   2026-12-08. **[INFERENCE]:** it raises the risk of every subscription-backed
   n8n route, including the companion.
2. **Confirmed:** the sign-in help article's third-party tool passages were
   online by 2026-10-31 and were missing from the previous record.
3. **Open:** no public consent path was found. A direct written request to
   Anthropic is the only route found.
4. **Observed:** the companion's data handling is unchanged since 0.24.0 apart
   from the 0.25.0 and 0.25.1 items in the table above. None of them adds a
   credential read, a relay or a new data recipient.
5. **Observed:** before this record, Relmio's disclosures named only the Agent
   SDK quickstart restriction. They now also state the Usage Policy line, the
   unresolved status, possible usage-credit billing and enforcement without
   prior notice, and they point to this record.
6. **Confirmed:** the API key route needs no Relmio code. n8n's built-in
   Anthropic credential and Anthropic Chat Model support tool calling and
   streaming, and the same key works for Chat Hub and the n8n Assistant. The
   guide now recommends it.
7. **Confirmed:** n8n documents connecting Claude Code to its MCP server with
   `claude mcp add --transport http n8n https://<your-n8n-domain>/mcp-server/http`.
   In that direction the owner runs Claude Code interactively, and Relmio is
   not in the path. The guide now describes it.
8. **Observed:** the VPS review question asks the owner to confirm that personal
   use is permitted. Public sources cannot support that confirmation today.
9. **Observed:** the CLI disclaimer (`src/claude/command.js:12-20`) does not
   carry the Usage Policy fact. `src/claude/` was outside this change.
10. **Confirmed:** the 2.1.317 pin lags Claude Code 2.1.341, and n8n has moved to
    3.x. **Open:** both are untested with the companion.

## What must not be built

Relmio must not build any of the following. The AGENTS.md boundaries stay
unchanged.

1. **Token handling:** anything that reads, copies, stores, refreshes, relays or
   exports Claude.ai OAuth tokens or `claude setup-token` tokens, including an
   `ANTHROPIC_BASE_URL` relay between Claude Code and Anthropic. The legal and
   compliance page says "developers may not collect, store, or intermediate
   Claude.ai credentials or session tokens", and the LLM gateway page says
   gateways on that path "must forward `Authorization`".
2. **Relmio-run sign-in:** a Relmio sign-in form, browser paste-code capture or
   OAuth client for Claude accounts. "sign-in to a Claude account must complete
   through Anthropic's own flow"; "Anthropic does not permit third-party
   developers to offer Claude.ai login into their own applications".
3. **Shared plans:** any hosted, shared or multi-user setup that spends one
   person's plan on other people's requests, including n8n workflows that answer
   customers or the public. The legal and compliance page ("on behalf of their
   users"), the Consumer Terms ("may not make your Account available to anyone
   else") and the Usage Policy line.
4. **Identity changes:** entrypoint overrides, user-agent changes or anything
   else that misstates the client. The Usage Policy ("misrepresent the product
   or client being used") and the sign-in help article ("misrepresent their
   identity to Anthropic's servers").
5. **Quota workarounds:** account pooling or rotation, automatic account or
   model switching to get around limits, or request weighting. The Usage
   Policy's multiple-accounts line, "Coordinate malicious activity across
   multiple accounts, or create multiple accounts, to avoid detection,
   circumvent product guardrails, ...", and the legal and compliance page
   ("ordinary, individual usage").
6. **Binary changes:** a modified or patched Claude Code binary, or disabled
   sign-in methods. "The Claude Code binary must not be modified."
7. **Unapproved subscription routes:** subscription-backed tool calling or a
   subscription-backed Anthropic Messages-compatible endpoint, unless Anthropic
   approves in writing. The Agent SDK note and the Usage Policy line.
8. **Fabrication:** invented thinking signatures or invented tool results.
   **[INFERENCE]**
9. **Fable through `-p`:** it bills usage credits without consent. The model
   configuration page: "When a Fable request there would bill to usage credits,
   Claude Code bills it without asking".
10. **Naming:** product or feature names that use "Claude Code" or "Anthropic",
    or that suggest endorsement. The legal and compliance page: "you can't use
    the Claude Code or Anthropic names or logos as part of your own product,
    feature, or company name, in your own logo, or in a way that suggests
    Anthropic built, endorses, or is partnered with your product."
11. **Linked billing as a front:** linked billing for a gateway or for Claude
    Code. Linked Billing Terms 4.1.

**Observed:** the 0.25.1 code does none of items 1, 2, 4, 5, 6, 7, 8, 9 and 11.
It refuses tools and tool rows (`claude-chat.js:203-205`, `:240-243`), passes no
base URL or provider key to Claude Code (`:689-705`), checks the binary's SHA256
(`launcher.js:195-198`; `Dockerfile:22`), refuses Fable
(`launcher.js:42-49`) and never retries or starts a second child
(`claude-chat.js:629`). **[INFERENCE]:** item 3 depends on how the owner uses
the companion; the code cannot tell whose request an n8n workflow sends. The
labels "Claude for n8n" and "Claude on my server" bear on item 10; see
[Unknowns](#unknowns).

## Unknowns

- **No public ruling.** Nothing public says whether an owner-only, self-hosted
  adapter is "authorized", or which meaning of "third-party traffic" applies.
- **Enforcement** can come "without prior notice". The account risk falls on
  each user, not on Relmio. **[INFERENCE]**
- **Usage-credit billing.** How Anthropic would detect third-party use of
  unmodified `claude -p` is unknown. With usage credits off, such requests may
  fail instead. **[INFERENCE]**
- **`--bare` default.** When `--bare` becomes the default for `-p` is unknown.
- **Commercial Terms for the distributor.** The legal and compliance page says
  "preinstalling or running Claude Code in your products or services (e.g. in
  hosted sandboxes or other agent infrastructure) requires agreeing to our
  Commercial Terms of Service". Whether that binds Relmio as the distributor of
  the companion is unknown. **[INFERENCE]**
- **Brand risk.** The card labels "Claude for n8n" and "Claude on my server" may
  read as implied affiliation under the naming passage above. Low to medium.
  **[INFERENCE]**
- **Claude for Open Source.** Its terms let Anthropic weigh "whether the
  Applicant has previously violated Anthropic's applicable Terms of Service,
  Usage Policy". Shipping subscription-proxy features could count against the
  owner. **[INFERENCE]**
- **Version drift.** Claude Code 2.1.341 changes how `claude -p` continues
  sessions across accounts (rolling out). n8n 3.x is untested with the
  companion.
- **Carried over:** the native OAuth grant and scopes, model access per account,
  extra-usage settings, deployed telemetry destinations, n8n execution history
  and provider retention, as listed in the previous record.

## Open owner decisions

1. **The wizard's Claude offering:** keep, demote or remove it. The options
   found are to freeze the companion (no tools, no Messages-compatible endpoint,
   no new surfaces); to list the Claude cards below the API key path; or to
   drop the wizard offering and keep only the CLI for the owner. This change
   keeps the offering, its order and its behavior as they are.
2. **Ask Anthropic in writing:** use the contact route on the legal and
   compliance page to ask whether an owner-only, self-hosted adapter running
   unmodified Claude Code for the owner's own n8n is authorized, with the exact
   design and disclosures attached. Also ask whether Relmio must accept the
   Commercial Terms because its companion runs Claude Code.
3. **The VPS review question** that asks the owner to confirm personal use is
   permitted (`src/ui/claude-vps.html:171`), and the CLI disclaimer
   (`src/claude/command.js:12-20`), were left unchanged by this change.

## Disclosure changes with this record

- `docs/claude-subscription.md`: the banner adds the Usage Policy line, the
  unresolved status, possible usage-credit billing and enforcement without
  prior notice. New sections: **Policy risk**, **Recommended: your own
  Anthropic API key in n8n** and **Let Claude Code build n8n workflows**. The
  old "Use an Anthropic API key instead" section is folded into the new
  recommendation.
- `docs/claude-native-prompt.md`, `docs/security.md`, `docs/faq.md`,
  `docs/hosting-compatibility.md`, `docs/getting-started.md`, `README.md` and
  `npm/README.md`: the same facts, pointers to the API key route, and this
  record as the current check.
- Wizard notices (`src/ui/index.html`, `src/ui/local.html`,
  `src/ui/claude-vps.html`, `src/ui/hosting.html`) and the website's home page
  notice: one added sentence with a link to **Policy risk**. Each screen still
  shows one notice.

## Conclusion

The companion still keeps sign-in in the official Claude Code, leaves the login
under Claude Code's custody and adds no relay. Those facts do not answer the
Usage Policy line in force since 2026-11-12. Whether the companion is authorized
is open, so it stays experimental and owner-only, and the guide now recommends
the owner's own Anthropic API key in n8n.

## Addendum, 2026-12-22

The December 22 public-source review found these changes and clarifications.
Undated pages below showed no revision date. Authorization remains unresolved.

- [Login help](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account)
  (December 16) warns about third-party tools: “Users are responsible for any
  usage credit charges incurred this way.” The [SDK article](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
  (October 30) still describes subscription limits for signed-in `claude -p`.
  The [identity beta](https://support.claude.com/en/articles/19079089)
  (December 16) is separate: “The app can't use Claude for you, use your plan,
  or bill you through Claude.”
- The [plan guide](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-max-or-ultra-plan)
  (December 18) includes Ultra. Relmio's recorded tests used Max.
  [Monthly API credits](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans)
  (December 18) are shared across the organization. New subscribers wait
  seven days. “If your organization is invoiced through Anthropic sales,
  usage beyond the credits is billed as usual.” The subscription exclusion
  quoted under Linked billing comes from [billing help](https://support.claude.com/en/articles/18467110)
  (November 24), not verbatim from the [developer guide](https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing).
- The [headless guide](https://code.claude.com/docs/en/headless) now says
  bare mode “doesn't use your claude.ai login, your Console login, or the
  `CLAUDE_CODE_OAUTH_TOKEN` variable.” The default change for `-p` is still
  planned. The [model table](https://code.claude.com/docs/en/model-config#default-model-setting)
  lists Opus 5.6 for the paid plans above except Enterprise, still on 5.5.
  These defaults do not establish compatibility with Relmio's pinned CLI.
