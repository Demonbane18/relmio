# OpenAI source check, 2026-12-11

Check date: 2026-12-11 (UTC+08:00). The fetches ran at about 18:00 to 19:00 UTC on 2026-12-10 [INFERENCE from the branch reflog and file times]. Base: `origin/main` 28c0f28, Relmio 0.25.1.

Scope:

1. Branch `fix/n8n-3-compat` in `/private/tmp/relmio-n8n3-compat`. The ChatGPT plan sidecar sends caller system messages upstream as developer messages, and the docs describe n8n 2.50 and 3.x node and credential choices. The assignment called this an uncommitted diff. The branch reflog shows one commit on 28c0f28: 47ee263, "Accept system messages from n8n 2.50 and 3.x on the ChatGPT plan sidecar". Line references are the worktree as read on the check date.
2. PR #139, branch `fix/node-security-pins`, head d0bc3bf: patched Node.js floors and digest-pinned Node.js base images.
3. PR #138, branch `chore/oss-community-health`, head 6052936: community files.
4. Work that is not written yet. It is listed under "Pending changes not covered" and was not checked.

**Confirmed** means supported by current official OpenAI documentation. **Observed** means present in the inspected source. **Provisional** means the evidence supports a narrower claim, or comes from a source that is not OpenAI. **Open** means not established by this check. **[INFERENCE]** marks a conclusion that was reasoned, not observed.

No files were edited. No credentials were opened. No sign-in, provider API call, form submission, SSH or Docker operation, browser run, test or build was performed. External requests were public-document reads. This is an engineering comparison, not legal advice, OpenAI approval or proof of entitlement.

## Decision

- **Change 1 matches OpenAI's documentation.** The SIWC preview page asks for `instructions` or developer messages and rejects explicit system message items. The general API references describe both roles as developer-provided instructions. Scopes, token storage, token recipients and logging do not change. One thing does change: caller system prompts that the sidecar used to refuse now reach OpenAI as developer messages. The recipient is the same as for every other prompt.
- **Change 1 should not ship as written.** `docs/vps-and-n8n.md:640-642` still says the route rejects system messages. The generated website docs still carry the old text, so `npm run docs:check` in `web/` would fail. Two scripts marked "throwaway; delete" sit in `test/integration/n8n-nodes/`. Fix these first. Nothing in the code itself blocks it.
- **Change 2 can ship on this evidence.** It changes Node.js version floors and base image pins only. Nothing Relmio reads, stores, transmits or logs for an OpenAI flow changes. Scopes and receiving parties are unchanged.
- **Change 3 can ship on this evidence.** Community files only. No runtime change.
- **The pending work is not covered.** Each item needs its own dated check or addendum before release.
- **The open provider questions stay open:** persistent VPS token storage under SIWC Terms §1, the "connected application only" rule in §3.1, the Usage Policies rule for model-access intermediaries, and the separate Codex image route. Change 1 lets more n8n nodes and OpenAI-compatible clients complete requests through the same endpoint. That gives the §3.1 question a little more weight [INFERENCE]. The Help Center article, a working sign-in or a completed request is not Terms compliance, permission to use a Codex credential bridge, or proof that a model or TTS feature is available.

## Sources and dates

All pages were fetched on the check date. "Success" means readable public content came back; no HTTP status is inferred. Relative dates are copied as displayed.

| Source | Displayed date | Fetch result and scope |
| --- | --- | --- |
| [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt) | Updated: 9 days ago | Success; fetched first. Implied date in the next section. |
| [Using your ChatGPT plan in other apps and sites](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) | Updated: 15 hours ago (about 2026-12-10 UTC) | Success. Plan eligibility, app limits, credits, disconnection. |
| [SIWC index](https://developers.openai.com/siwc/llms.txt) | Not shown | Success. Lists Account security notification, ChatGPT plugin and mobile pages, which the 2026-11-11 and 2026-12-02 records did not cite. |
| [SIWC combined export](https://developers.openai.com/siwc/llms-full.txt) | Not shown | Success. Read Overview, Accounts and sessions, Codex app-server, Errors and recovery, Models and inference, Preview limitations, Registration and sign-in, Self-hosted VMs, Token reference, UI/UX guidelines and Account security notification. |
| [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md) | Not shown | Success, fetched directly. Same text as the export. |
| [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md) | Not shown | Success, fetched directly. |
| [SIWC partner directory](https://learn.chatgpt.com/docs/sign-in-with-chatgpt.md) | Not shown | Success. Relmio is not listed. Absence is not proof that dynamic OSS registration is unavailable. |
| [Create chat completion](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create.md) | Not shown | Success. Developer and system message definitions. |
| [Create a model response](https://developers.openai.com/api/reference/resources/responses/methods/create.md) | Not shown | Success. `EasyInputMessage` roles and `instructions`. |
| [Text generation guide](https://developers.openai.com/api/docs/guides/text.md) | Not shown | Success. Message roles and priority. |
| [Codex authentication](https://developers.openai.com/codex/auth.md), served from `learn.chatgpt.com/docs/auth.md` | Not shown | Success. Codex sign-in, credential storage, API keys for automation. |
| [Codex App Server](https://developers.openai.com/codex/app-server.md), served from `learn.chatgpt.com/docs/app-server.md` | Not shown | Success. Transports, `clientInfo`, thread persistence, auth modes. |
| [Using Codex with your ChatGPT plan](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) | Updated: 14 hours ago (about 2026-12-10 UTC) | Success. Codex access and data controls. Not used as permission for Relmio. |
| [Text to speech](https://developers.openai.com/api/docs/guides/text-to-speech.md) | Not shown | Success. Separate Speech API. |
| [Sign in with ChatGPT Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) | Effective: November 4, 2026 | Success. Same date as the 2026-12-02 record. |
| [Service Terms](https://openai.com/policies/service-terms/) | Updated: November 13, 2026 | Success. §15 still incorporates the SIWC Terms. Same date. |
| [Usage Policies](https://openai.com/policies/usage-policies/) | Effective: November 20, 2026 | Success. Same date. |
| [Terms of Use](https://openai.com/policies/terms-of-use/), canonical ROW Terms | Published and effective: January 1, 2026 | Success. Same date. |
| [Europe Terms of Use](https://openai.com/policies/eu-terms-of-use/) | Updated: January 16, 2026 | Success. Same date. |
| [Privacy Policy](https://openai.com/policies/privacy-policy/), canonical services and communications policy | Updated: July 30, 2026 | Success. Same date. Search listings show regional variants with later dates. The generic URL serves different versions by region, so only the returned version is relied on. |
| [Europe privacy policy](https://openai.com/policies/eu-privacy-policy/) | Updated: August 24, 2026 (search listing) | Not fetched. No change in this group touches its subject. |
| [Codex for Open Source Program Terms](https://developers.openai.com/codex/codex-for-oss-terms.md), served from `learn.chatgpt.com` | Not shown | Success. |
| [Codex for Open Source](https://developers.openai.com/community/codex-for-oss) | Not shown | Success. |
| [n8n: Custom Endpoint Chat Model](https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.lmchatcustomendpoint) | Not shown | Success. Not OpenAI. **Provisional** for n8n behavior only; never evidence of OpenAI permission. |

Not refetched, because no change in this group touches them: Codex image generation, Codex pricing, Images in ChatGPT, platform image generation, Managing active sessions, the OpenAI Services Agreement and Platform data controls. The 2026-12-02 record remains the latest reading of those pages.

## The Help Center article

**Implied date.** This fetch showed "Updated: 9 days ago". The assignment reports the same label on 2026-12-10 UTC. Read from late 2026-12-10 UTC, nine days points to 2026-12-01 UTC, which is 2026-12-02 in the UTC+08:00 dates these records use. The site's rounding is not documented, so allow a day either way. The 2026-12-02 record showed "Updated: last month". Both labels fit only if the revision came after that record's fetch on the same day [INFERENCE].

**Text.** The 2026-12-02 record summarized the article; it did not quote it. A word-level comparison is not possible. Each point it recorded is still present:

- "For identity sign-in, the external application receives only your name, email address, and profile picture, if you have one."
- "Sign in with ChatGPT does not independently share:" "Your ChatGPT conversations or memory." "Your files or tokens." "Your billing information or other ChatGPT account data."
- "An application can separately request delegated access to specific data and actions."
- The section "Privacy and data OpenAI collects" lists account information, details about the application and authorization, and technical and security information.

Sentences that the 2026-10-07 record quoted word for word are unchanged, including "You can complete identity sign-in without approving subscription sharing." and "Subscription sharing does not give the tool access to your ChatGPT conversations or memory."

No earlier record quotes the following, so this check cannot say whether they are new: "Initial participating partners include Airtable, GitLab, HubSpot, Notion, Supabase, and Vercel.", the HubSpot and ChatGPT Ads example, and "By default, Sign in with ChatGPT is enabled for organizations that have not set an explicit identity policy." None of them changes a finding below.

## Check 1: identity sign-in

**Confirmed:** identity sign-in releases name, email address and profile picture, and does not independently share conversations, memory, files, tokens or billing information.

**Observed:** unchanged by this group; `src/services/oauth.js` has no changed line. Relmio requests the identity and plan scopes together and keeps renewable tokens (`src/services/oauth.js:11,205-213`; `src/services/siwc-session.mjs:558-562`). The identity-only paragraph does not describe that full flow. The accounts page asks returning sign-ins to "Send a retained `id_token` as `id_token_hint`". Relmio retains the ID token but does not send the hint (`oauth.js:205-213`). That difference is pre-existing.

## Check 2: separately approved permissions

**Confirmed:** "A valid ID token alone does not authorize ChatGPT plan usage." The app must find `chatgpt.tokens.use.direct` in the token response's granted scopes.

**Observed:** unchanged by this group. Relmio reads granted scopes from the token response and checks them before each lease (`siwc-session.mjs:558-562,591-593,607,750-751`).

**Open, persistent VPS storage.** SIWC Terms §1 (Effective: November 4, 2026): "Any persistent storage of Authentication Tokens must be local and under the user’s control, not in a remote or managed environment." The accounts page says: "Keep access, refresh, and retained ID tokens in protected local or self-hosted runtime storage." No earlier record quotes that second sentence. The VM guide still says: "Host-specific usage attribution and revocation of ChatGPT plan access for transferred sessions are not yet available." These texts still do not settle persistent VPS storage.

**Open, connected application.** Terms §3.1: "Use the user’s plan only for the application they connected. Do not provide general-purpose API access for other tools or unrelated requests." Also: "Another user’s activity must not trigger requests to the authenticated user’s account." Change 1 lets more n8n nodes, and any OpenAI-compatible client that sends system messages, complete requests through the same bearer-protected endpoint. n8n describes the Custom Endpoint Chat Model as a node for "any endpoint that speaks the OpenAI API, such as an AI gateway". That is n8n's description, not OpenAI's classification.

**Open, Usage Policies** (Effective: November 20, 2026): "If you operate a model-access intermediary platform or other service that enables third parties to directly access OpenAI models, you must obtain our prior review and approval. This requirement does not apply solely because an application integrates OpenAI models to power its features or functionality." How OpenAI classifies the sidecar is not established. No approval is claimed.

## Check 3: model, image and TTS capability

**Confirmed:** the SIWC flow uses public `/v1/models` and `/v1/responses`. Preview limitations: "Set `store: false` and `stream: true`." The Codex app-server page: "Treat it as a catalog, not an entitlement check; a successfully completed inference turn verifies access to the selected model for that request." Change 1 follows the preview input rule; see (a).

**Observed:** the sidecar still forces `store:false` and `stream:true` (`src/gateway/openai-oauth-sidecar.mjs:1036`; Chat Completions at `:828`). The image add-on is untouched by this group. No TTS route exists; other paths return 404 (`:1010`). The TTS guide says the `tts-1`, `tts-1-hd` and `gpt-4o-mini-tts` models "are deprecated and will shut down on January 6, 2027".

**Open:** no inference, image or TTS request was made. Model names in OpenAI's examples (`gpt-6.1-sol`, `gpt-6.2-sol`, `gpt-6.2-astra`) are examples, not evidence of any account's access.

## Findings by changed flow

### (a) Change 1: system messages sent as developer messages

**Observed.** A new helper rewrites any item whose `role` is `system` and whose `type` is absent or `message` to `role: "developer"`. Other fields stay as sent (`src/gateway/openai-oauth-sidecar.mjs:149-152`).

- Chat Completions accepts `system` as a role (`:798`). A system message must be a string. Array content, `name` and `tool_calls` still fail with 400 (`:799-804`; `test/openai-oauth-sidecar.test.js:520-524`). It goes upstream as `{ role: "developer", content }` (`:805`).
- Responses passes each input array item through the helper after `item_reference` expansion (`:1028`). `checkInput` still refuses any system item that remains (`:161`).
- `instructions` passes through unchanged.
- The new test expects developer items upstream on both routes (`test/openai-oauth-sidecar.test.js:529-546`). Read, not run.
- On `origin/main`, both routes refused system messages with a 400 before any upstream call.

**Confirmed, SIWC.** [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md) (no date shown; fetched 2026-12-11): "Use `instructions` or developer messages; explicit `{type: "message", role: "system"}` items are rejected." The wording reported to this check is exact. The same page: "These limits apply to ChatGPT plan usage through Sign in with ChatGPT and `https://api.openai.com/v1`, both directly and through Codex app-server."

**Confirmed, Chat Completions.** [Create chat completion](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create.md) (no date shown; fetched 2026-12-11):

- Developer message: "Developer-provided instructions that the model should follow, regardless of messages sent by the user. With o1 models and newer, `developer` messages replace the previous `system` messages."
- System message: "Developer-provided instructions that the model should follow, regardless of messages sent by the user. With o1 models and newer, use `developer` messages for this purpose instead."

**Confirmed, Responses.** [Create a model response](https://developers.openai.com/api/reference/resources/responses/methods/create.md) (no date shown; fetched 2026-12-11):

- `EasyInputMessage`: "Instructions given with the `developer` or `system` role take precedence over instructions given with the `user` role."
- Role: "The role of the message input. One of `user`, `assistant`, `system`, or `developer`."
- `instructions`: "A system (or developer) message inserted into the model's context."

The [text generation guide](https://developers.openai.com/api/docs/guides/text.md) (no date shown; fetched 2026-12-11): "`developer` messages are instructions provided by the developer, prioritized ahead of user messages."

**Finding.** Sending a caller's system message as a developer message matches what OpenAI documents for SIWC plan use. It is one of the two forms the preview page names. It also matches the general API guidance, which calls both roles developer-provided instructions and names `developer` as the replacement on current models. The rewrite keeps the instruction at the developer level and does not raise it [INFERENCE]. Relmio calls only Responses upstream.

**Narrower than Relmio's wording.** The preview page names explicit `{type: "message", role: "system"}` items. It does not mention an untyped `{role: "system"}` item. Relmio's docs say "Sign in with ChatGPT rejects system-role input", which is broader than the page. The sidecar rewrites both forms, so no system item goes upstream either way.

**Open.** No live request tested whether a given account and model complete a request that carries developer messages.

### (b) n8n context headers

**Provisional (n8n documentation).** n8n says the Custom Endpoint Chat Model node "is available from n8n 2.50.0 and n8n 3.4.0". Its "Send n8n Context Headers" option is "On by default" and "Sends three headers so your gateway can attribute usage and cost": `x-n8n-workflow-id`, `x-n8n-workflow-name` and `x-n8n-execution-id`. "A header is only sent when it has a value."

**Observed.** The sidecar does not forward, log or store these headers.

- On every request it reads only `origin`, `host` and `authorization` (`openai-oauth-sidecar.mjs:1005-1008`; `validBearer` at `:104-109`). It reads `openai-platform` on the model list (`:987`) and `content-type` on image edits (`:940`).
- Text requests to OpenAI carry only `authorization` and `content-type` (`:1060-1063`). The catalog call carries only `authorization` (`:1091-1093`). Image calls carry a fixed header set (`:945-955`).
- The only log line is the startup failure (`:1159`). Request counting passes model, outcome, usage and error code (`:1050-1057`). The activity record "holds no prompts, outputs, request IDs, IP addresses, or headers" (`SPEC.md:261-262`).
- Per-request headers and credential "Gateway Headers" that an owner adds in n8n are treated the same way.

The sentence "The sidecar ignores them." (`docs/n8n-configuration.md:43`) is accurate.

### (c) Disclosure review for change 1

| File and line | Status | Replacement or note |
| --- | --- | --- |
| `docs/vps-and-n8n.md:640-642` | **Wrong.** Not updated. Still says the Chat Completions route "rejects ... system messages". | "It sends system messages upstream as developer messages and rejects a named `tool_choice`, tool namespaces and custom tools in streamed requests." |
| `web/app/docs/generated-content.ts` (n8n-configuration, faq, local-endpoints and vps-and-n8n entries); `web/app/docs/generated-sections.json:102,150` | **Stale.** The website still says system messages are rejected and lists only `user`, `assistant` or `developer` roles. `npm run docs:check` in `web/` would fail. | Run `npm run docs:generate` in `web/` after the doc fixes. |
| `SPEC.md:205-206`, `docs/n8n-configuration.md:197-199`, `CHANGELOG.md:13-14` | **Overstates.** "Sign in with ChatGPT rejects system-role input." OpenAI documents the rejection for explicit system message items. | "Sign in with ChatGPT accepts `instructions` or developer messages and rejects explicit system-role message items." |
| `README.md:439-441`, `npm/README.md:470-472`, `docs/faq.md:66-70`, `docs/local-endpoints.md:253-256`, `docs/local-endpoints-spec.md:100-102` | Accurate for Chat Completions. **Omits** that the Responses route also rewrites system items. | Add: "The Responses route also sends system message items upstream as developer messages." |
| `docs/troubleshooting.md:271` | Accurate cause. **Omits** the local recovery path. | Add to Fix: "On this computer, choose **Sign out and revoke**, then **Review replacement with a fresh account**, or remove the sidecar and set it up again. n8n needs the new Relmio key." |
| `CHANGELOG.md:15-17` | Ambiguous. "failed whenever it had a system message" reads as every model. | "so n8n's AI Agent failed with those model IDs whenever it had a system message" |
| `docs/n8n-configuration.md:36-38` | Ambiguous. "Before n8n 2.50:" suggests the OpenAI credential stops working later. Line 44 shows it still works on 3.x. | "On any n8n version: an OpenAI credential with **Base URL** ... used by the OpenAI Chat Model node." |
| `docs/n8n-configuration.md:41-43` | Accurate. | Optional: "The sidecar ignores them: it does not forward, log or store them." |
| `docs/n8n-configuration.md:57,317-322`; `SPEC.md:276` | Accurate. | None. |
| `src/gateway/openai-oauth-sidecar.mjs:149` comment | Same broad phrase. | Optional: match the replacement sentence above. |
| Current-record links: `README.md:26,198`; `npm/README.md:33,195`; `docs/faq.md:5,155`; `docs/security.md:823`; `docs/vps-and-n8n.md:23,645` | Name the 2026-12-02 record as current; `vps-and-n8n.md:645` names 2026-11-11. | Point them to this record once it is added. Keep earlier records as historical. Add "The dated check is `docs/openai-source-check-2026-12-11.md`." to the Unreleased entry. |
| `test/integration/n8n-nodes/dbg-headers.mjs`, `dbg-events.mjs` | Each starts with "[DEBUG-n8n3] throwaway; delete." `.gitignore` does not exclude them. | Delete before merge. |

### (d) Change 2: Node.js floors and pinned base images (PR #139)

**Observed** (head d0bc3bf matches the worktree branch; diff against 28c0f28 read from the pull request):

- `src/domain/local-endpoints.js`, `local-n8n-sidecar.js`, `templates.js`, `local-n8n-model.js`, `local-n8n-supergrok.js` and `src/templates/claude-companion/Dockerfile` replace floating `node:24-bookworm-slim` and `node:22-bookworm-slim` with tag and digest pins. That covers the VPS and local ChatGPT sidecars and both Codex images.
- `src/services/local-installer.js` and `local-n8n-supergrok-installer.js` also accept the exact Dockerfile 0.25.1 wrote for Grok images. `src/cli.js` prints a local stderr warning with the Node.js version; nothing is sent. Installers and CI workflows raise the Node.js floors.
- No changed line touches `oauth.js`, `siwc-session.mjs`, `openai-oauth-sidecar.mjs`, `codex-images.mjs`, `model-discovery.mjs`, the Codex gateways, `CODEX_CLI_VERSION`, Compose environment, volumes, mounts or ports.
- Scopes, token storage, token and content recipients and logging are unchanged. Base images still come from Docker Hub, now by digest. Installers still download Node.js from nodejs.org.
- `docs/maintenance.md` and `CHANGELOG.md` tell local ChatGPT sidecar, Codex and Codex Chat Adapter users to choose **Sign out and revoke**, then **Review replacement with a fresh account**, to get the new base. Those are existing flows; no new grant is requested. OpenAI says "Revoking this session does not delete the registered client." Optional addition to that row: "If Relmio cannot confirm revocation, disconnect the old connection in ChatGPT under Settings, Security and login."

### (e) Change 3: community files (PR #138)

**Observed** (head 6052936 matches the worktree branch): new `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue forms, a pull request template, `CONTRIBUTING.md` links and `package.json` keywords. No runtime file changes. The forms tell reporters to remove tokens, keys and addresses. `SECURITY.md` lists provider services, OpenAI included, as out of scope. No file claims OpenAI approval or program membership. The PR body mentions preparing for Codex for Open Source; the repository files do not.

### Delta evidence

This check had no shell. Files changed by change 1 were found by modification time: `src/gateway/openai-oauth-sidecar.mjs`, `test/openai-oauth-sidecar.test.js`, new files under `test/integration/n8n-nodes/`, `README.md`, `npm/README.md`, `SPEC.md`, `CHANGELOG.md`, `docs/n8n-configuration.md`, `docs/faq.md`, `docs/local-endpoints.md`, `docs/local-endpoints-spec.md` and `docs/troubleshooting.md`. The changed passages were compared with the same files in the PR #139 and PR #138 worktrees, which match `origin/main` for files those PRs do not touch. The sidecar grew from 1,156 to 1,160 lines and by about 0.5 KB, which fits the four-line helper and three edited lines. `CHANGELOG.md` grew by 23 lines, all under Unreleased. Uncommitted edits in the PR #139 and PR #138 worktrees were not checked.

## Data handling and receiving parties

Source paths, not captured traffic. No credential files were opened.

### OAuth scopes requested

| Flow | Scopes and parameters | Evidence |
| --- | --- | --- |
| SIWC text sign-in and enable-plan | `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`; resource `https://api.openai.com/v1`; S256 PKCE, state, nonce, `ext_agent_host_id`; `agent_name_hint: Relmio` on first registration only; `prompt=consent` for enable-plan | `src/services/oauth.js:10-12,205-213` |
| Local Codex App Server and Chat Adapter | No separate grant. They lease the selected SIWC registration's access token. | `src/gateway/codex-app-server.mjs:90`; `src/gateway/codex-chat.js:896` |
| Optional image add-on | Codex device flow with client ID `app_EMoamEEZ73f0CkXaXp7hrann`. No scope list is sent. Actual scopes are **Unknown**. | `src/services/codex-images.mjs:12-19` |

### ChatGPT plan sidecar, VPS and this computer

| Boundary | Reads / stores / transmits / logs | Receiving parties and evidence |
| --- | --- | --- |
| Sign-in and code exchange | The wizard holds state, nonce and the PKCE verifier in memory. The browser sends OpenAI the client ID, host ID, six scopes, resource, loopback redirect, state, nonce and challenge. The callback returns code, state and the issued client ID. The wizard exchanges code and verifier and checks discovery and JWKS. | Browser, local wizard, OpenAI authentication. `src/services/oauth.js:110-157,198-215`; `src/services/siwc-session.mjs:629-631` |
| Registration storage | `registrations/<id>.json` under `N8N_OPENAI_OAUTH_HOME` or `~/.n8n-openai-oauth`: verified identity, issued client ID, `urn:uuid:` host ID, access, refresh and ID tokens, granted scopes, expiry, plan, consent and ownership. Directories `0700`, files `0600`. VPS: `/docker/n8n-openai-oauth/siwc`, mounted at `/home/node/.relmio-siwc`. This computer: the `siwc-store` volume. | Owning OS account and filesystem; the selected VPS over confirmed SSH stdin; the sidecar container. `siwc-session.mjs:55,59-69,89,144,417`; `src/domain/templates.js:38,43`; `src/domain/local-n8n-sidecar.js:135,140` |
| Refresh and revocation | Refresh sends the refresh token, issued client ID and resource. Sign-out sends the refresh token, type hint and client ID to the discovered revocation endpoint, then clears local tokens. | OpenAI authentication. `siwc-session.mjs:771-772,876-883` |
| Text requests | n8n sends the Relmio bearer, model, messages or input, instructions and tool data. The sidecar checks the bearer's SHA-256, rewrites system items to developer items (new), forces `store:false` and `stream:true`, and sends the request with the SIWC bearer. n8n context headers are not forwarded. Output returns to n8n. | n8n or another client on the private network; OpenAI `api.openai.com/v1/responses`. `src/gateway/openai-oauth-sidecar.mjs:104-109,149-152,747-833,995-1083` |
| Catalog and model checks | The catalog call sends the SIWC bearer to `GET /v1/models?client_version=...`. Optional checks send `instructions: "Reply with OK."` with the input "OK" and store results in `model-checks/<id>.json`. The Codex version lookup carries no credential. | OpenAI; `registry.npmjs.org`; owning runtime storage. `openai-oauth-sidecar.mjs:1088-1093`; `src/services/model-discovery.mjs:26-28,555-558,697-700` |
| Replay cache | Memory only: reasoning items with `encrypted_content` and assistant text from completed Responses requests, up to 4,096 items, 32 MiB and six hours. | Sidecar memory; OpenAI when an `item_reference` is expanded. `openai-oauth-sidecar.mjs:19-21,364-395,1080`; `SPEC.md:235-248` |
| Request counts | `activity/<id>.json`: per day and model, outcome, token counts and the last usage error code. No prompts, outputs, request IDs, IP addresses or headers. | Owning runtime storage; the wizard on request. `openai-oauth-sidecar.mjs:1050-1057`; `model-discovery.mjs:831-899`; `SPEC.md:250-263` |
| Image add-on (unchanged) | Separate Codex device sign-in. Stores `codex-images/session.json` and `pending.json`. Sends the Codex bearer, account ID, prompt, edit images and fixed headers to the Codex backend. | OpenAI authentication; `chatgpt.com/backend-api/codex/images/...`; n8n receives base64 images. `src/services/codex-images.mjs:12-19,89,172,188`; `openai-oauth-sidecar.mjs:26-28,926-975` |
| Logs and errors | One fixed stderr line when startup fails. Error bodies are bounded and known bearers are redacted. Docker captures stdout and stderr only. | Host Docker logging. `openai-oauth-sidecar.mjs:44-69,1159` |
| Build and install | Image builds pull the Node.js base image and npm packages; PR #139 pins the base by digest. Installers download Node.js from nodejs.org. No credentials are involved. | Docker Hub, npm, nodejs.org. PR #139 diff. |

### Local Codex routes: App Server relay and Chat Adapter

The code of these routes is unchanged by this group except the base image pin. The 2026-12-02 record did not describe them.

| Boundary | Reads / stores / transmits / logs | Receiving parties and evidence |
| --- | --- | --- |
| Client access | App Server relay: WebSocket on `127.0.0.1:<port>`, Relmio bearer checked by SHA-256, Origin refused. It forwards JSON-RPC except a deny-list that includes account, auth, login and config-changing methods, and sets `clientInfo` to `Relmio`. Chat Adapter: `POST /chat` on `127.0.0.1:<port>` with the same bearer and Origin rules; read-only turn. | The trusted local client. `src/gateway/codex-app-server.mjs:28-32,70,176-181,225-234`; `src/gateway/codex-chat.js:184-195,824-827`; `src/domain/local-endpoints.js:444-534,536-624` |
| Token use | Leases the selected SIWC access token and passes it to the official `codex app-server` child as `ACCESS_TOKEN`. The child uses `base_url https://api.openai.com/v1`, `wire_api responses` and `requires_openai_auth=false`, with WebSockets off and zero retries. Variables matching `*TOKEN*` are kept out of tool shells. No Codex login. | The child process. `codex-app-server.mjs:10-24,90,121`; `codex-chat.js:334-344,896` |
| Upstream | The child sends prompts, thread history and tool items to Responses with the SIWC bearer. Relmio reads the account catalog with the same token. Codex analytics, feedback and web search are off; the sandbox has no network. | OpenAI `api.openai.com/v1`. `codex-app-server.mjs:94`; `codex-chat.js:899`; `local-endpoints.js:245-325` |
| Storage | `siwc-store` volume: the SIWC registration and the relay's thread bindings (thread ID, model, issuer, client ID, subject). `codex-state` volume: `CODEX_HOME`, where the official App Server keeps its own state. OpenAI's App Server page describes threads persisted as JSONL files, and the Chat Adapter resumes threads in a fresh child, so conversation content persists in that volume [INFERENCE; exact files not inspected]. `codex-workspace` volume. | Local Docker volumes; host administrators and Docker users. `siwc-session.mjs:797-860`; `codex-app-server.mjs:95,166`; `local-endpoints.js:444-534,536-624` |
| Logs | One line on startup failure. Child stderr is dropped. Docker `json-file` logs, 10 MB, three files. | Host Docker logging. `codex-app-server.mjs:207,286`; `codex-chat.js:670-677,1001`; `local-endpoints.js:490-494,580-584` |

**Observed, pre-existing:** `docs/security.md:394-396` says threads are stored in a protected binding. No doc says that conversation content stays in the `codex-state` volume. Suggested sentence, after confirming the location: "The official App Server keeps conversation history in this endpoint's `codex-state` Docker volume."

### Every receiving party

- OpenAI authentication (`auth.openai.com`), the OpenAI API (`api.openai.com/v1`), and the ChatGPT Codex backend for the image add-on only.
- The owner's browser, the local wizard, the OS account and filesystem, and the OS clipboard when the owner copies a key.
- The selected VPS: SSH server, Docker daemon, sidecar container, host administrators and backups.
- n8n and whatever destinations its workflows use, as the owner configures them.
- Trusted local clients of the Codex routes and the official Codex child process.
- `registry.npmjs.org`, Docker Hub, nodejs.org, GitHub and the Relmio website, for metadata, builds and installers. None receives a token or prompt in the inspected code.
- OpenAI's Privacy Policy names categories such as service providers, affiliates, business administrators and legal recipients. These are categories, not evidence that any of them received a given request.

### Differences from the 2026-12-02 record

- New: caller system messages reach OpenAI as developer messages. Before, the sidecar refused them locally.
- Sidecar line numbers moved by four after line 148. The 2026-12-02 record cited the in-progress audit worktree.
- The local Codex routes are described here for the first time in this series. Their code is unchanged by this group.
- No other data flow differs from that record.

## What changed in OpenAI's documents since 2026-12-02

- **Help Center SIWC article:** a revision dated about 2026-12-01 UTC. No change found in the points that matter for Relmio.
- **Plan article:** updated about 2026-12-10 UTC. It still says "Supported open-source tools remain available to all ChatGPT users." It still says "Signing out of the app ends your session there, but does not disconnect it from ChatGPT or stop its authorized use of your plan." Plan use in commercial apps is listed for Go, Plus, Pro and Business. No change affecting Relmio was identified; the 2026-12-02 record did not quote this page.
- **SIWC preview status:** unchanged. The page is still "Preview limitations". The Overview still says: "These docs explain ChatGPT plan usage for open-source and locally hosted apps. If you’re interested in offering it in a paid or remotely hosted app, complete the interest form." The unsupported-field list matches Relmio's (`openai-oauth-sidecar.mjs:22-24`).
- **Token sharing and redistribution:** SIWC Terms §3.1 reads as before, including the ban on "Pooling, transferring, reselling, gifting, or sharing ChatGPT plan usage or Authentication Tokens, except for token handling expressly permitted by these Terms." The VM guide is unchanged.
- **Account security notification:** an SIWC page that earlier records did not cite. It describes OIDC Back-Channel Logout, configured per OAuth app in OpenAI Platform, delivered to "a public HTTPS endpoint". Relmio's dynamic OSS clients have no Platform app and no public endpoint. Errors and recovery still says: "OpenAI does not currently notify your tool when a user disconnects the app in ChatGPT settings." Whether these notices apply to dynamic OSS clients is Open.
- **Host-ID format:** the Overview now marks an RFC 9278 JWK thumbprint URI as "Recommended when choosing a host-ID format". `urn:uuid:` is a "Supported alternative". Relmio uses `urn:uuid:` with UUIDv4 (`siwc-session.mjs:55,417`). No change needed.
- **Credential storage sentence:** "protected local or self-hosted runtime storage" (see Check 2). No earlier record quotes it.
- **Limits:** "Refresh tokens are valid for 30 days. Each successful refresh returns a replacement refresh token with a fresh 30-day lifetime. Successive replacements have no fixed limit while each token remains valid." The 30-day lifetime was already recorded on 2026-10-07. The Plus five-hour limit is still shared across apps and "does not apply for Pro users".
- **Model names:** SIWC examples use `gpt-6.1-sol` (curl) and `gpt-6.2-sol` (SDKs). Relmio reads the account catalog and hard-codes no text model.
- **Codex App Server page:** still says "App-server authentication has never been permitted for commercial or hosted services." It also says "Use `clientInfo.name` to identify your client for the OpenAI Compliance Logs Platform." Relmio's Codex routes use the SIWC `env_key` setup, block account and auth RPCs (`codex-app-server.mjs:176-181,225-227`) and send `clientInfo.name` `Relmio`. The SIWC page says "The name should match the `agent_name_hint`"; Relmio sends `Relmio` for both.
- **Terms, Service Terms, Usage Policies, Terms of Use and Privacy Policy:** same displayed dates as the 2026-12-02 record. SIWC Terms §4 requires compliance with "the applicable license" and links the SIWC devkit license. Relmio has no devkit dependency (`package.json`).
- **TTS:** unchanged; the January 6, 2027 shutdown was already recorded on 2026-11-11.

## Codex for Open Source and public statements

**Confirmed:** the Program Terms (no date shown) say benefits are "personal, limited, non-transferable, and have no cash value" and "may not be sold, assigned, sublicensed, exchanged, or shared". OpenAI may revoke a benefit if an applicant "provided false, misleading, or incomplete information". Nothing in the terms grants endorsement or publicity rights. SIWC Terms §5: "Do not imply OpenAI sponsorship or endorsement without OpenAI’s prior written permission."

**Observed:** `README.md:730-731` says "Relmio is an unofficial, community-maintained project. It is not affiliated with, endorsed by, or sponsored by OpenAI." `npm/README.md` has no such sentence, and no matching text was found in `web/app`. Adding the same sentence to the npm README is recommended. Any application or announcement should describe the plan and image routes as unapproved by OpenAI [INFERENCE].

## Pending changes not covered

- Read-only server discovery additions. Reported to involve no OpenAI flow. A later check must confirm that no new probe reads SIWC files or tokens and that nothing new leaves the host.
- Recognizing existing local installs after an upgrade, local Codex endpoints included. A later check must confirm no change to scopes, registration ownership, token storage, transfer or attestation, and no import of personal Codex credentials.
- Site and docs visuals. A later check must confirm that no image or label implies OpenAI endorsement.
- A guide for using n8n's own MCP server with the owner's own Codex or Claude Code. Relmio is reported to be outside that request path. A later check must confirm the guide does not route Codex through Relmio's SIWC token or image route. The Codex authentication page says: "Use API key authentication for programmatic Codex CLI workflows, such as CI/CD jobs. Don't expose Codex execution in untrusted or public environments."

## Remaining unknowns and acceptance boundary

- The full change 1 delta. The parent should attach `git show --stat 47ee263` and `git status` for the worktree, including whether the two debug scripts are in that commit. Uncommitted edits in the PR #139 and PR #138 worktrees were not checked.
- No live request with developer messages, no live n8n 2.50 or 3.x run, no image or TTS request. Relmio's own docs say the n8n shapes were checked with client libraries, not a live n8n.
- Whether OpenAI rejects an untyped `{role: "system"}` item. Not documented; the sidecar rewrites it either way.
- Whether account security notifications reach dynamic OSS clients.
- Persistent VPS storage, the connected-application rule, the Usage Policies classification, and the image route's scopes and permission. All Open.
- The official Codex binary's own files and logs inside `codex-state`. Token renewal on a long-lived App Server connection was not reviewed.
- Relative Help Center dates cannot fix an exact revision day, and earlier records paraphrased, so word-level change detection is limited.
- No files were edited, no credentials were opened, and no provider, SSH or Docker operation ran.

## Follow-up on the same day

The findings above describe the branch as it was read. These changes were made afterwards, in the same pull request:

- `docs/vps-and-n8n.md` now says the Chat Completions route sends system messages upstream as developer messages.
- `SPEC.md`, `docs/n8n-configuration.md`, `CHANGELOG.md` and the sidecar's code comment now use the narrower sentence: Sign in with ChatGPT accepts `instructions` or developer messages and rejects explicit system-role message items.
- README, the npm README, the FAQ and both local endpoint documents now say that the Responses route also sends system message items upstream as developer messages.
- The troubleshooting row for sidecars built by 0.25.1 or earlier gained the recovery steps for this computer.
- `docs/n8n-configuration.md` now reads "On any n8n version" for the OpenAI credential, and says the sidecar does not forward, log or store the n8n context headers.
- The current-record links point to this record, and the 2026-12-02 record is listed as historical.
- The generated website documents were regenerated.
- The two debug scripts were never committed. They are untracked files in one working copy and are not part of the pull request.

Not changed by this follow-up: the open provider questions listed under Decision, and the pending work listed above, which still needs its own dated check.

Line references in this record point at commit 47ee263, the branch as it was read. The follow-up changes moved some of those lines by one to three; the quoted text is unchanged. An independent boundary audit of the pull request on the same day found no safety boundary broken and asked for two wording corrections, which are applied: the AI Agent version range for n8n 2.50.9 in `docs/n8n-configuration.md`, and this note.

## Addendum: changes written after this record

Check date: 2026-12-11 (UTC+08:00). Base: `origin/main` 28c0f28, Relmio 0.25.1.

This addendum covers the four items listed under "Pending changes not covered", one pull request written since this record, and a recheck of PR #139. Findings earlier in this record stand unless this section says otherwise. The wizard page work on `feat/wizard-guided-setup` and the Ask Relmio groundwork are not covered here; each has its own record.

| Section | Pull request and branch | Head read | Compared with | Pending item |
| --- | --- | --- | --- | --- |
| (f) | #145 `feat/adaptive-connect` | c4afa94 | 28c0f28 | Read-only server discovery |
| (g) | #142 `fix/upgrade-attestation`, stacked on #139 | 44126de | `fix/node-security-pins` | Recognizing existing local installs |
| (h) | #146 `feat/site-refresh` | 9b9d203 | 28c0f28 | Site and docs visuals |
| (i) | #143 `feat/agentic-n8n` | d4706af | 28c0f28 | Guide for n8n's own MCP server |
| (j) | #148 `feat/provider-kit`, stacked on #139 | bc60650 | `fix/node-security-pins` | None; written after this record |
| (k) | #139 `fix/node-security-pins` | c82c3b8 | d0bc3bf, the head read above | Recheck |

**How it was read.** This check had no shell, so `git diff` and `git log` were not run. Each head comes from the worktree reflog and matches the local branch and the remote-tracking ref. The diffs were read from the public pull requests on GitHub, which compare the same heads with the bases above. Files were read in the worktrees at those heads; line references point there. Uncommitted edits in the worktrees were not checked.

The labels and limits are the record's. No files were edited. No credentials were opened. No sign-in, provider API call, form submission, SSH or Docker operation, browser run, test or build was performed. External requests were public-document and public pull request reads. Tests named below were read, not run; results are as the pull requests report them. This is an engineering comparison, not legal advice, OpenAI approval or proof of entitlement.

### Decision

- **#145 can ship on this evidence.** No new probe returns a sign-in file, a token, or any environment value other than six named n8n settings. New facts travel only over the existing SSH session to the wizard and on to the owner's browser. Nothing new reaches OpenAI or another service. One optional Help wording change is in (f).
- **#142 can ship on this evidence.** It accepts only files that a listed release generated, and it adopts or imports no credential. Release it together with #139. Without it, **Sign out and revoke**, the first rebuild option #139 gives for local Codex endpoints, refuses endpoints made by an earlier release.
- **#146 can ship on this evidence.** No figure or label uses an OpenAI mark or implies endorsement, and the ChatGPT route keeps its "unofficial, private and policy-uncertain" note. Two optional wording changes are in (h).
- **#143 can ship after two wording fixes.** The guide and skill keep Codex away from Relmio's SIWC token and image route. The skill's `images_off` row drops the caveat Relmio's docs give the image add-on, and the examples README misstates where a ChatGPT plan prompt goes. See (i).
- **#148 can ship on this evidence.** `relmio doctor` prints no token, key, account identifier or link, and a test covers secret-shaped input.
- **#139: this record's finding still holds.** One statement in (d) is out of date: the 0.25.1 Grok Dockerfile exception was removed. Release it together with #142.
- **The open provider questions stay open.** This group does not change them: persistent VPS storage under SIWC Terms §1, the connected-application rule in §3.1, the Usage Policies rule for model-access intermediaries, and the Codex image route. #143 documents a new way to build workflows that reach the same sidecar from n8n; it adds no route [INFERENCE]. The OpenAI sentence this record recommended for `npm/README.md` is still missing in all six worktrees read.

### Sources rechecked

All pages were fetched on 2026-12-11. The Help Center article was fetched first. "Not shown" means the page displays no date.

| Source | Displayed date | Result |
| --- | --- | --- |
| [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt) | Updated: 9 days ago | Success, fetched first. Same label as this record's fetch, and every sentence the record quotes is still present word for word. A later revision would show a shorter age, so none is indicated [INFERENCE]. |
| [SIWC index](https://developers.openai.com/siwc/llms.txt) | Not shown | Success. It also lists a Quickstart and "Request a client ID", which no earlier record names, so this check cannot say whether they are new. Neither bears on this group. |
| [Overview](https://developers.openai.com/siwc/token-sharing-open-source.md) | Not shown | Success. The open-source scope sentence and host-ID guidance read as this record quotes them. |
| [Token reference](https://developers.openai.com/siwc/token-sharing-open-source/token-reference.md) | Not shown | Success. Lifetimes unchanged: "Access tokens are valid for one hour (`expires_in: 3600`)." and "Refresh tokens are valid for 30 days." |
| [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions.md) | Not shown | Success. The storage sentence this record quotes is unchanged. |
| [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery.md) | Not shown | Success. Read for the new Help entries in (f). |
| [UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines.md) | Not shown | Success. Read for (h); no finding. |
| [Sign in with ChatGPT Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) | Effective: November 4, 2026 | Success. Same date. §1, §3.1 and §5 read as this record quotes them. |
| [OpenAI Design Guidelines](https://openai.com/brand/) | Not shown | Success. First cited here. Read for (h). |
| [Codex authentication](https://developers.openai.com/codex/auth.md), served from `learn.chatgpt.com/docs/auth.md` | Not shown | Success. The sentence this record quotes is unchanged. Read for (i). |
| [Codex MCP](https://developers.openai.com/codex/mcp.md), served from `learn.chatgpt.com/docs/extend/mcp.md?surface=cli` | Not shown | Success. First cited here. Read for (i). |

Not refetched, because no item touches them: the plan article, Preview limitations, Models and inference, Registration and sign-in, Self-hosted VMs, Codex App Server, Service Terms, Usage Policies, Terms of Use, the privacy policies, the TTS guide and the Codex for Open Source pages. The readings earlier in this record stand.

**What changed since this record's fetch.** No change that bears on Relmio was found. Sentences below that no earlier record quotes are marked; this check cannot say whether they are new.

Quotes this addendum relies on, all fetched 2026-12-11:

- Help Center (Updated: 9 days ago): "You can complete identity sign-in without approving subscription sharing." Its sign-in steps include: "Review and approve any additional permissions separately."
- SIWC Terms (Effective: November 4, 2026), §5: "Use OpenAI names, logos, and buttons only as authorized. Do not imply OpenAI sponsorship or endorsement without OpenAI’s prior written permission." §3.1: "**User authorization.** Requests must be for the authenticated user and arise from their activity or expressly authorized automations or background processes. Obtain express consent before background use."
- Design Guidelines (no date shown), first cited here. Under "Do": "Use the logo only when it directly relates to OpenAI services." Under "Don't": "Misrepresent your relationship with OpenAI, imply endorsement, or confuse users about sponsorship."
- Accounts and sessions (no date shown), not quoted before: "Keep tokens out of browser storage, source control, logs, analytics, and support transcripts." And: "Send an ID token as `id_token_hint` only to the OpenAI authorization endpoint, and redact authorization URLs containing that hint from logs and diagnostics."
- Errors and recovery (no date shown), not quoted before: "If the result contains a valid ID token without that permission, retain the sign-in but mark ChatGPT plan usage as disabled." For `subscription_sharing_usage_unavailable`: "Usage availability could not be checked. Preserve credentials and retry later with bounded backoff." For `subscription_sharing_user_unavailable`: "User/workspace information is temporarily unavailable. Preserve credentials and retry with bounded backoff." For an unusable refresh token: "Clear unusable tokens and repeat OAuth with the saved issued client ID."
- The same page, not quoted before: "Request consent with `force_reconsent=true` only after OpenAI confirms deployment for your integration; the existing OAuth `prompt=consent` mechanism remains supported before that rollout." Relmio sends `prompt=consent` for enable-plan (Data handling above, `src/services/oauth.js:10-12,205-213`). Nothing needs to change.
- Overview (no date shown), not quoted before: "In this dynamic-registration flow, each issued `client_id` is bound to the authenticated user and the workspace selected during registration."
- Codex authentication (no date shown): "The ChatGPT desktop app, Codex CLI, and IDE extension support both sign-in methods for local work." "Use API key authentication for programmatic Codex CLI workflows, such as CI/CD jobs. Don't expose Codex execution in untrusted or public environments." "Enable device code login in your ChatGPT security settings (personal account) or ChatGPT workspace permissions (workspace admin)."
- Codex MCP (no date shown), first cited here: "For a server that supports OAuth, run `codex mcp login <server-name>`." On the `auth` setting: "Use `oauth` (the default) for stored MCP OAuth credentials. Use `chatgpt` to use the current ChatGPT session for the trusted first-party ChatGPT origin, with stored OAuth as a fallback."

### The three checks for this group

- **Identity sign-in. Confirmed** as in Check 1. **Observed:** no item changes `src/services/oauth.js`, `src/services/siwc-session.mjs`, `src/gateway/openai-oauth-sidecar.mjs`, `src/services/codex-images.mjs`, `src/services/model-discovery.mjs` or the Codex gateways, per the pull request file lists. The requested scopes stay `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`.
- **Separately approved permissions. Observed:** no item changes how Relmio reads or checks granted scopes. #142 makes **Sign out and revoke**, **Pause plan use** and **Use ChatGPT plan** work again for local Codex endpoints from earlier releases; those flows are unchanged. **Open:** the §1, §3.1 and Usage Policies questions in Check 2.
- **Model, image and TTS capability. Observed:** no item adds a model, image or TTS route. #148 records capability facts with their source (`src/domain/provider-lifecycle.js:21-26,57-77`): ChatGPT plan tool calls are `observed` on one account, and image generation is `implemented` through the add-on. These are Relmio's facts, not OpenAI entitlements. **Open:** no inference, image or TTS request was made.

### Data handling for this group

Only what is new is listed. Everything else is as "Data handling and receiving parties" above describes.

| Item | Reads | Stores | Transmits | Logs | OAuth scopes | New receiving parties |
| --- | --- | --- | --- | --- | --- | --- |
| #145 | VPS Docker metadata only; see (f). On this computer, one optional `docker ps` when no n8n runs, and the version label from an inspect Relmio already made (`src/services/local-n8n-sidecar-installer.js:713-716,853-865`). No sign-in file, token or registration. | Wizard memory only (`src/web/server.js:5835`). | Command output over the existing SSH session to the wizard; a summary to the owner's browser (`src/services/discovery.js:95-106,205-212`; `src/web/server.js:2562-2591`). | No new log line. SSH failures map to codes from the library's `code` and `level` only (`src/infrastructure/ssh.js:51-61`). | Unchanged | None |
| #142 | The same installed files as before, compared against more releases (`src/services/local-installer.js:1591-1614,2067-2099`; `src/services/local-n8n-supergrok-installer.js:170-174`). | Nothing new | Nothing new | Nothing new | Unchanged | None |
| #146 | Figures from Relmio's own origin (`src/ui/figures.js:22-23`; `src/web/server.js:1718,1733-1742`). The site copies no documentation image (`web/app/docs/generated-content.ts:104-105`). | Nothing | Nothing | Nothing | Unchanged | None |
| #143 | No runtime change. The guide has the owner's Codex or Claude Code sign in to n8n's MCP server with n8n's own OAuth (`docs/agentic-n8n.md:66-69,100-107`). | The npm package gains `skills` and `examples` (`package.json:48-49`). | When run in n8n, the ChatGPT example sends one fixed prompt along the existing sidecar path (`examples/n8n/chatgpt-plan.json:12-35`). | Nothing new | Unchanged | None for Relmio |
| #148 | Two `docker ps` reads (`src/services/doctor.js:15-19`); the version line of four installed Compose files (`:20-26,42-52`); the dashboard's existing inventory (`:73-76`), which reads the Codex SIWC account view (`src/services/local-installer.js:1806-1815`). | Nothing | Report to the local terminal only (`src/cli.js:258-264`). | The report, with fixed codes and texts (`src/domain/doctor.js:10-34,96-133`). | Unchanged; registry values give the same addresses (`src/domain/provider-lifecycle.js:309-325`). | None |
| #139 | As in (d) | As in (d) | As in (d); the macOS and Linux installer now refuses download redirects | As in (d) | Unchanged | None |

### (f) #145: read-only server discovery and coded failures

**Observed, what the new probes read on a VPS.**

- One `docker container inspect` covers the selected n8n and at most 15 peers (`src/services/discovery.js:114-130`). Its template prints the container ID, name, image ID, running state, network names, and only the literal command words `worker`, `webhook` and `start`.
- From the environment it prints values for six keys: `EXECUTIONS_MODE`, `N8N_ENABLED_MODULES`, `N8N_DISABLED_MODULES`, `N8N_SSRF_PROTECTION_ENABLED`, `N8N_SSRF_ALLOWED_HOSTNAMES` and `N8N_UNVERIFIED_PACKAGES_ENABLED`. It prints only the names of their `_FILE` forms and of `N8N_CONFIG_FILES`, and only the presence of `N8N_SSRF_ALLOWED_IP_RANGES` (`src/domain/n8n-probe.js:39-45`; template at `discovery.js:119-122`). Docker applies that list inside its own process, so no other variable is printed. None of the six holds a sign-in file, token or key by its n8n meaning [INFERENCE].
- The parser refuses any line the template never prints and any key outside the list (`n8n-probe.js:272-287,305-331`). The allow list becomes a count, a wildcard flag and a yes or no per companion hostname (`:443-449`). Only that summary is returned (`:506-528`; `discovery.js:205-212`).
- Only running containers from the official n8n image can be selected or probed as peers (`n8n-probe.js:151-153`; `src/web/server.js:1557-1561`). Relmio's sidecar does not use that image, so the probe never inspects the sidecar or its `siwc` folder [INFERENCE from the image filter]. No new command reads a file, a Compose or `.env` file, or anything under `/docker/n8n-openai-oauth`.
- The container list prints ID, state, image, names and five labels read by name (`discovery.js:18-19`). When no n8n runs, one more read prints fixed hint words only (`:22-31`). New administrative probe branches run only after a check has failed and report through exit codes (`src/infrastructure/ssh-administration.js:52-71`).
- On this computer, the new values returned are container names, images, states and fixed reasons. The server checks them against closed lists before the page sees them (`src/services/local-n8n-sidecar-installer.js:702-716,834-865`; `src/web/server.js:2562-2591`).

**Observed, tests.**

- `test/n8n-probe.test.js:143-153` feeds lines the template never prints, such as `env N8N_ENCRYPTION_KEY "private-encryption-key"`, and checks that each is refused and its value dropped.
- `:155-168` gives two containers an encryption key, a database password, an n8n API key and a runner token, and checks that none reaches the summary.
- `test/adaptive-connect.test.js:42,66` runs discovery end to end and checks that no `private-` value or path reaches the response. `:195-215` checks the report rows.
- `test/discovery.test.js:125-134` checks that error messages carry no Docker output.
- The pull request says the test covers "any response, error or log". The tests cover responses, report rows and errors. No test checks a log, and the new modules contain no log call.

**Open.** The fake Docker reads the three lists from the command and renders them in JavaScript (`test/helpers/fake-docker.js:17-40`). So the tests prove Relmio's lists and parser, not Docker's own rendering. The pull request says the template was not run against a real container. An OpenAI API key in n8n's environment would stay unprinted by this design [INFERENCE]; that was not observed on real Docker.

**Help entries for OpenAI flows**, new in `src/ui/guide/errors.js`:

| Entry and line | Status | Note or replacement |
| --- | --- | --- |
| `subscription_sharing_usage_unavailable` (`:910-914`) and `subscription_sharing_user_unavailable` (`:915-919`) | **Confirmed.** "Try again later with the same account." matches the Errors page quotes above. | None. |
| `access_denied` (`:887-894`) | **Confirmed.** "A declined plan request leaves your existing sign-in as it was." matches "retain the sign-in". Code: `src/services/oauth.js:135-140`. | None. |
| `invalid_grant` (`:1006-1010`) | **Imprecise.** "OpenAI no longer accepts this sign-in, so Relmio cleared it." fits a failed refresh, where Relmio drops the tokens (`src/services/siwc-session.mjs:676-678,776-777`). The same code can come from the first code exchange (`oauth.js:28-29`), when nothing was stored. | Optional: "OpenAI did not accept this sign-in or its renewal, so Relmio cannot use it." |
| `images_login_failed` and `images_device_login_disabled` (`:960-969`) | **Confirmed** for Codex device code sign-in by the Codex authentication quote above. Whether that sign-in may serve Relmio's image route stays **Open**. | None. |

No new entry claims OpenAI approval or support.

**Finding.** No new probe reads a sign-in file or token, and the environment allowlist keeps every other value inside Docker. New facts reach only the wizard and the owner's browser.

### (g) #142: installs from earlier releases

**Observed.**

- `PREVIOUS_RELEASES` lists nine releases, 0.20.0 to 0.25.1, each with its version and Grok base image (`src/domain/local-endpoints.js:17-27`). `GENERATED_RELEASES` adds the current version first (`:46-48`). The generators gain only a `version` or `baseImage` parameter (`:207,467,559`).
- Local Codex and Codex Chat Adapter: the check reads `~/.relmio/local/<target>/docker-compose.yml` (install root from `src/services/local-installer.js:140-168`). It regenerates that file from the marker's port, install ID and registration ID and the file's own key verifier, once per listed release, and accepts only an exact match (`:1591-1614`). The marker check that sends native Codex logins to a fresh SIWC sign-in is unchanged (`:1592-1594`).
- The regenerated file still mounts `codex-state`, `siwc-store` and `codex-workspace`, and still sets `N8N_OPENAI_OAUTH_HOME: /home/node/.relmio-siwc` and the registration ID (`local-endpoints.js:486-495,576-585`).
- Grok Build and SuperGrok for n8n need Dockerfile and Compose file from the same listed release (`local-installer.js:2089-2097`; `src/services/local-n8n-supergrok-installer.js:170-174`). The Claude companion is checked against the Claude Code release it was built with (`src/services/local-n8n-claude-installer.js:18,122-135,487`). These are xAI and Anthropic flows.
- No changed line reads `~/.codex`, a SIWC registration or a token, and none grants, moves or imports a credential. A search of the two changed files on the Codex path, `local-installer.js` and `local-endpoints.js`, for `.codex/auth.json` and `codex login` found nothing.
- Tests change one byte, write version 0.22.9, which no release wrote, and edit the marker schema or registration ID. Every path still refuses them (`test/local-installer.test.js:455-476,531-556`; `test/local-n8n-supergrok-installer.test.js:202-231`).

**Finding.** Only the exact files a listed release generated for that install are accepted. Nothing adopts or imports a credential. Scopes, registration ownership, token storage, transfer and attestation of SIWC registrations are unchanged. On the local Codex path, the change only reads and compares each install folder's Compose file.

**Observed, release order.** At #139's head the Codex check compares with the current version only (`src/services/local-installer.js:1608-1611` in that worktree). `manageLocalSiwcInstallation` runs sign-out, pause and resume for a local Codex endpoint and calls that check first (`:3738-3784`). Once a release with #139 changes the version, **Sign out and revoke** refuses a Codex endpoint made earlier. That is the first rebuild option #139 gives (`docs/maintenance.md:192`; `CHANGELOG.md:33-35`). #142's description reports the same failure. Release the two together.

### (h) #146: website, install page and docs figures

**Observed.**

- The five figures contain no OpenAI logo, wordmark or button. They are original drawings with the Relmio doorway and mascot, and their labels are text. "ChatGPT" appears only in "ChatGPT, Claude or SuperGrok" under "Your AI plan" (`src/ui/figures/connect.svg:54-55`; `connect-narrow.svg:52-53`). The install page's three frames are drawings, not screenshots (`web/app/install/page.tsx:77-78`).
- The home page's ChatGPT route (`web/app/components/relay/HowItWorks.tsx:22-27`) says: "Use your ChatGPT plan in n8n. Sign in with ChatGPT on this computer, then allow plan use as a separate step. A private sidecar next to n8n keeps the sign-in." Its note: "This option is unofficial, private and policy-uncertain. It does not turn ChatGPT sign-in into a Platform API key." The note is the removed `SignalPlotter.tsx` note, word for word. The old "Unofficial n8n option" badge is gone; the note keeps the word.
- "Then allow plan use as a separate step" matches the wizard (`src/ui/guide/content-vps.js:119-120`) and the Help Center quotes above. Relmio still requests both scopes in one authorization (Check 1), so the plan approval can come in the same OpenAI consent flow [INFERENCE].
- The removed text said "Your ChatGPT/Codex sign-in stays in a private sidecar volume". The new text drops "Codex", which fits the current SIWC flow.
- The Codex routes keep "It is not an OpenAI-compatible Platform endpoint." and "Relmio does not make this a shared or public service." (`HowItWorks.tsx:77-78,86-87`).
- The hero (`web/app/page.tsx:84-86`) names the plans and claims no OpenAI support.

**Finding.** No image or label implies OpenAI sponsorship or endorsement under SIWC Terms §5 or the Design Guidelines, and no required notice was dropped.

**Optional wording.**

| File and line | Status | Replacement |
| --- | --- | --- |
| `web/app/components/relay/HowItWorks.tsx:143` and `docs/getting-started.md:30` | **Imprecise** for the ChatGPT route: "your AI plan signs in to the Relmio companion on your server". ChatGPT sign-in happens in the wizard on this computer, before the server is chosen (`docs/vps-and-n8n.md:90-91`). | Replace that clause with "the Relmio companion on your server keeps your AI plan's sign-in". Then run `npm run docs:generate` in `web/`. |
| `web/app/components/relay/HowItWorks.tsx:150-153` | The section says "Not affiliated with or endorsed by Anthropic." and has no OpenAI sentence, though the ChatGPT route comes first. The Terms do not require one [INFERENCE]. | Add before the Claude sentence: "Relmio is an unofficial, community-maintained project. It is not affiliated with, endorsed by, or sponsored by OpenAI." It is the README's sentence. |

### (i) #143: coding-agent guide, public skill and example workflows

**Observed.**

- The guide connects Codex to n8n's MCP server with `codex mcp add n8n --url ...` and `codex mcp login n8n`, and Claude Code with `claude mcp add` and `/mcp` (`docs/agentic-n8n.md:66-69,100-107`). The token involved is n8n's own; Relmio never sees it (`:3-7,257-259`).
- The guide says: "The agent never talks to a companion, and Relmio never talks to the agent." (`:29`). It lists "call a Relmio companion" among things an agent cannot do (`:254-255`). The skill says "You never call a companion yourself" (`skills/relmio-n8n/SKILL.md:11-12`) and forbids asking for, reading or storing keys and tokens (`:37-41`).
- No step points Codex at the ChatGPT sidecar, the Codex App Server or Chat Adapter, the image add-on, a SIWC registration or `~/.codex/auth.json`. The sidecar address appears only as the Base URL of an n8n credential (`examples/n8n/chatgpt-plan.json:23-35` and the guide and skill tables).
- The guide: "Relmio is an independent project. It is not affiliated with n8n, OpenAI or Anthropic." (`agentic-n8n.md:9-10`). The skill: "Relmio is an independent project and is not affiliated with n8n, OpenAI or Anthropic." (`SKILL.md:13-14`).
- Agents must ask before any run that may reach a model (`agentic-n8n.md:150-151`; `SKILL.md:32-33`). That fits the §3.1 consent sentence quoted above [INFERENCE].
- **Provisional:** the guide's Codex 0.142.0 requirement for n8n's skills comes from n8n's README, not OpenAI.

**Confirmed, Codex.** The Codex MCP page documents `codex mcp add <name> --url ...` and `codex mcp login`. By default Codex uses stored MCP OAuth credentials. It sends the ChatGPT session only with `auth = "chatgpt"`, and only to the trusted first-party ChatGPT origin. The guide sets no `auth`, so n8n gets its own OAuth token and never the owner's ChatGPT session [INFERENCE from the default].

**Compared with the Codex authentication page.** The page supports both sign-in methods for local work. It asks for an API key for programmatic workflows such as CI/CD, and says not to expose Codex execution in untrusted or public environments. The guide describes interactive use on the owner's computer, signed in "the way you normally use it" (`agentic-n8n.md:60`). It suggests no CI, schedule, unattended run or public exposure, and it tells the agent to treat workflow text and execution data as data (`:165-168`). **Finding:** consistent [INFERENCE]. The optional sentence below makes the boundary explicit.

**Finding, Codex route.** Neither the guide nor the skill routes Codex through Relmio's SIWC token or image route.

**Required wording fixes.**

1. `skills/relmio-n8n/SKILL.md:133`. **Drops a notice.** The row tells the agent "The user turns it on in Relmio." without the caveat Relmio's docs give the image add-on (`docs/faq.md:100-102`; `docs/n8n-configuration.md:244-247`). The skill is public, agents act on it, and the image route's permission is Open. Replacement row:

   ```text
   | `404 images_off` from the ChatGPT sidecar | The optional image add-on is off. It uses a separate Codex sign-in that OpenAI does not document for other apps, so it can stop working without notice. | Tell the user. Only the user decides whether to turn it on in Relmio. |
   ```

2. `examples/n8n/README.md:34-36`. **Misstates the ChatGPT route.** "a paid OpenAI API key would send the prompt to OpenAI instead of your companion" suggests the companion keeps prompts away from OpenAI. The ChatGPT plan sidecar sends them to OpenAI (Data handling above, "Text requests"). Replacement: "Check the credential every time. These nodes accept any OpenAI credential, and a paid OpenAI API key would send the prompt straight to the OpenAI API, billed to that key, instead of through your companion."

**Optional.** `docs/agentic-n8n.md:60`: "- Your own Codex or Claude Code, signed in the way you normally use it and run by you on your computer. For unattended or CI runs, Codex's authentication guide asks for an API key and says not to expose Codex execution in untrusted or public environments." Run `npm run docs:generate` in `web/` after editing the guide.

### (j) #148: provider registry, n8n instructions and `relmio doctor`

**Observed, registry and instructions.**

- OpenAI-related addresses and labels now come from the registry and give the same values as before, such as `http://n8n-openai-oauth:10531/v1` (`src/domain/provider-lifecycle.js:309-325`; `src/domain/local-n8n-sidecar.js:8-12`; `src/services/installer.js:696,829,867,874`). A golden test compares 54 generated files with digests taken at d0bc3bf (`test/fixtures/generated-files.mjs:1-5`).
- The custody summaries match this record. For the sidecar: "Your ChatGPT sign-in moves into the sidecar's private storage, with the image add-on's Codex sign-in if you turn it on. n8n uses a separate one-time Relmio key." (`provider-lifecycle.js:324`). The Codex endpoints say the same for their own runtime (`:223,239`).
- The guidance-only entries are an Anthropic API key and a Google Gemini API key, each kept in n8n's own credential, plus a reserved Google slot (`:146-203`). None is an OpenAI route or claims OpenAI approval. Asking the runtime for one fails with its stated reason (`:365-366`).
- The instruction module holds no secret. The key field is `{ ref: "key" }` for the page to fill (`src/domain/n8n-connect-instructions.js:55-59`). Its notes give n8n facts and Relmio's test coverage only (`:31-39`). The OpenAI credential recipe stays primary, and the Custom Endpoint recipe is marked untested.
- The pull request lists account pools, key rotation on rate limits, client impersonation, token import and cross-provider failover as rejected. That fits SIWC Terms §3.1 on rotating accounts and pooling tokens.
- Pre-existing and not shown to users: the `openai-codex` profile still says `custody: "provider-agent-runtime"` (`provider-lifecycle.js:44`). For the Codex endpoints the SIWC registration sits in Relmio's `siwc-store`, as the bindings say. Nothing reads the field now that the policy tables are deleted. Optional: change it to `"relmio-runtime"`.

**Observed, doctor.**

- Its own reads are two `docker ps` reads that print `<target>|<ports>` (`src/services/doctor.js:15-19`), and the version line of four Compose files under `~/.relmio/local/` (`:20-26,42-52`).
- It also calls the dashboard's existing inventory (`:73-76`). For a running Codex endpoint, that inventory runs `account-live` in the container and reads the SIWC account view, email included (`src/services/local-installer.js:1806-1815`). That read is not new. The doctor keeps only the target, the state and the service label. A label must match `^[A-Za-z0-9][A-Za-z0-9 ()-]{0,63}$`, which rules out `@`, `.`, `/` and `:` (`src/domain/doctor.js:35-38,100-104`).
- Messages and next steps are fixed text. Only a label, a version or a target is filled in (`:10-34,106-110`). No message contains a URL. Output goes to the local terminal (`src/cli.js:258-264`).
- `test/doctor.test.js:138-160` puts a value made of `sk-proj-` and 40 `Z` characters into Docker output, a Compose file's `OPENAI_API_KEY` line, and the inventory's account label and email (`:10,49`). It checks that neither output form contains that value, the key verifier or the Docker host. No test injects a sign-in link; the report has no field that could carry one.

**Confirmed.** This matches the Accounts and sessions quotes above on keeping tokens out of logs and support transcripts and on redacting authorization URLs.

**Observed, GitGuardian.** GitGuardian flagged a "Generic High Entropy Secret" in `test/fixtures/generated-files.mjs` at 493e4dd. The file holds SHA-256 digests of files generated from placeholder inputs (`:9-12,130-166`). No OpenAI credential is in it [INFERENCE from the content]. The owner can close the alert after a look.

**Finding.** No OpenAI flow changes. The doctor prints no token, key, account identifier or sign-in link.

### (k) #139 recheck

**Observed.**

- Commits after d0bc3bf: 06179df "Say what to do when revocation cannot be confirmed", 7b3761b "Tie each installer to one Node.js runtime and drop an exception that could not apply", 67ef06c "Name a relative PATH entry before testing the node file in install.ps1", and c82c3b8 "Reword an installer comment to what was observed".
- The pull request now changes 48 files. `oauth.js`, `siwc-session.mjs`, `openai-oauth-sidecar.mjs`, `codex-images.mjs`, `model-discovery.mjs`, the Codex gateways, `local-installer.js` and `local-n8n-supergrok-installer.js` are not among them.
- The installers now check only the `node` the shell runs, from an absolute PATH entry, run only the `npx` in its folder, and refuse download redirects (`CHANGELOG.md:13-26` in that worktree). They still fetch Node.js from nodejs.org. A search of `web/public/install.*` and both launchers found no OpenAI, ChatGPT, Codex or token reference.
- Both SuperGrok images get the pinned base through `createGrokBuildDockerfile` in `src/domain/local-endpoints.js`, so `local-n8n-supergrok.js` no longer changes.
- This record's optional sentence is in: "If Relmio cannot confirm revocation, disconnect the old connection in ChatGPT under Settings, Security and login." (`docs/maintenance.md:192`). `CHANGELOG.md:33-35` does not repeat it.

**Finding.** The conclusion for change 2 holds. Nothing Relmio reads, stores, transmits or logs for an OpenAI flow changes, and scopes and receiving parties are unchanged. One sentence in (d) is out of date: the exception that accepted the 0.25.1 Grok Dockerfile in `local-installer.js` and `local-n8n-supergrok-installer.js` was removed. Release with #142, as (g) explains.

### Seen in passing, not OpenAI questions

- Tested n8n versions disagree. #145 says 2.36 to 2.42 (`src/domain/n8n-probe.js:383-387`). #148's module says tests ran on 2.36.8 to 2.46.4 (`src/domain/n8n-connect-instructions.js:9`). The AI Agent reroute starts at 2.43 in #145's troubleshooting row (`docs/troubleshooting.md:364`) and at 2.49.0 and 3.2.2 in #143's guide (`docs/agentic-n8n.md:220-222`).
- Once #142 lands, #148's `connection_unavailable` row ("its files no longer match what this Relmio generates") and its `install_older_version` next step describe behavior #142 removes.
- Pre-existing, not changed by #146: `web/app/install/page.tsx:201-202` says the Codex guide "gives no fixed lifetime" for ChatGPT/Codex tokens. The SIWC Token reference gives one hour for access tokens and 30 days for refresh tokens.

### Remaining unknowns for this addendum

- Docker's real output for #145's instance-probe template, and SSH library error codes on real networks.
- Whether n8n's `test_workflow` calls the companion (#143). The guide and skill tell the agent to ask first.
- The other reads of the dashboard inventory that #148 reuses, beyond the Codex account view.
- Live behavior of every item. No test, build, sign-in or request ran here.
- Uncommitted edits in the worktrees.
- The open provider questions and the missing OpenAI sentence in `npm/README.md`, both carried from this record.

### Follow-up to the addendum

Applied on the same day, in #143: the skill's `images_off` row now carries the image add-on's caveat, the examples README says a paid OpenAI API key sends the prompt straight to the OpenAI API and bills that key, and the guide says it describes interactive use on the owner's computer and points to Codex's authentication guide for unattended runs.

Not applied here, because they are release decisions: shipping #139 and #142 in the same release. The wizard page work on `feat/wizard-guided-setup` is still not covered by any record.
