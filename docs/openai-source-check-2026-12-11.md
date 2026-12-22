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
- The sidecar wrote a fixed line for startup errors caught at `:1159`. At the revision checked, an asynchronous listener error could still make Node print a stack trace. Request counting passes model, outcome, usage and error code (`:1050-1057`). The activity record "holds no prompts, outputs, request IDs, IP addresses, or headers" (`SPEC.md:261-262`).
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
| Logs and errors | At the revision checked, an occupied port could produce a Node stack trace. The 2026-12-22 fix sends listener failures through the same fixed stderr line as other startup failures. Error bodies are bounded and known bearers are redacted. Docker captures stdout and stderr only. | Host Docker logging. `openai-oauth-sidecar.mjs:44-69,1159` |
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
| #145 | VPS Docker metadata and conditional host hints; see (f). On this computer, one optional `docker ps` when no n8n runs, and the version label from an inspect Relmio already made (`src/services/local-n8n-sidecar-installer.js:713-716,853-865`). No sign-in file, token or registration. | Wizard memory only (`src/web/server.js:5835`). | Command output over the existing SSH session to the wizard; a summary to the owner's browser (`src/services/discovery.js:95-106,205-212`; `src/web/server.js:2562-2591`). | No new log line. SSH failures map to local codes. | Unchanged | None |
| #142 | The same installed files as before, compared against more releases (`src/services/local-installer.js:1591-1614,2067-2099`; `src/services/local-n8n-supergrok-installer.js:170-174`). | Nothing new | Nothing new | Nothing new | Unchanged | None |
| #146 | Figures from Relmio's own origin (`src/ui/figures.js:22-23`; `src/web/server.js:1718,1733-1742`). The site copies no documentation image (`web/app/docs/generated-content.ts:104-105`). | Nothing | Nothing | Nothing | Unchanged | None |
| #143 | No runtime change. The guide has the owner's Codex or Claude Code sign in to n8n's MCP server with n8n's own OAuth (`docs/agentic-n8n.md:66-69,100-107`). | The npm package gains `skills` and `examples` (`package.json:48-49`). | When run in n8n, the ChatGPT example sends one fixed prompt along the existing sidecar path (`examples/n8n/chatgpt-plan.json:12-35`). | Nothing new | Unchanged | None for Relmio |
| #148 | Two `docker ps` reads (`src/services/doctor.js:15-19`); the version line of four installed Compose files (`:20-26,42-52`); the dashboard's existing inventory (`:73-76`), which reads the Codex SIWC account view (`src/services/local-installer.js:1806-1815`). | Nothing | Report to the local terminal only (`src/cli.js:258-264`). | The report, with fixed codes and texts (`src/domain/doctor.js:10-34,96-133`). | Unchanged; registry values give the same addresses (`src/domain/provider-lifecycle.js:309-325`). | None |
| #139 | As in (d) | As in (d) | As in (d); the macOS and Linux installer now refuses download redirects | As in (d) | Unchanged | None |

### (f) #145: read-only server discovery and coded failures

**Recheck, 2026-12-22.** Read [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt),
[registration](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md),
[models](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md),
[SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) and
[privacy](https://openai.com/policies/privacy-policy/). When neither an
official n8n nor a custom image that looks like it is running, discovery
also checks host tools, Docker sockets, an n8n service or process and
CasaOS or Umbrel directories. Only fixed hints come back over SSH. The
local wizard holds the results in memory and sends summaries to the
owner's browser. It does not log the raw results or SSH prompts. This
check requests no OAuth scopes and sends nothing to OpenAI or another
provider. It cannot verify ChatGPT identity, separate plan permission,
model or TTS access. The Terms require local, user-controlled persistent
token storage. This check does not establish permission for VPS storage
or use of the bridge.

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

## Addendum 2: guided setup in the wizard

Check date: 2026-12-11 (UTC+08:00). Snapshot: `daddf075b7f13fdc89eb7179c7e0eae787f3f6e1` in `/private/tmp/relmio-wizard-snap`. Line references below point to that snapshot unless another location is named.

Scope: the wizard changes represented by `wizard-ui-cumulative.diff`, comparing `d914160..daddf07`, and the affected disclosures, guides, release notes and test sources listed in `wizard-files.txt`. Other pull requests merged into this branch retain their earlier findings. Motion and figure placement being written after this snapshot are not covered.

No files were edited. The live wizard worktree was not read. No credentials were opened. No sign-in, provider API call, form submission, SSH or Docker operation, browser run, test or build was performed. External requests were public OpenAI document reads. Test assertions cited below were read, not run. This is an engineering comparison, not legal advice, OpenAI approval or proof of entitlement.

### Decision

**The wizard work can ship after the wording and notice-placement fixes below.** The new helpers do not introduce an OpenAI credential sink or a new inference route. They do introduce a shortcut that skips the local chooser's ChatGPT disclosures, a shared credential block without its own API-key distinction, and a workflow-copy action whose adjacent instructions omit the provider and plan cost of running it. The local Ready page also moves its plan-use badge and Manage usage link into a closed disclosure.

The earlier provider questions remain **Open**: persistent VPS token storage, the connected-application restriction, classification under the model-access-intermediary rule, and the separate Codex image route. This check does not resolve them.

### Sources rechecked

Every source below was fetched on 2026-12-11. The Help Center sign-in article was fetched first. All are official OpenAI sources. No n8n or hosting-provider page was fetched in this check; their product details below are **Provisional**, based on the repository and the earlier record.

| Source | Displayed date | Reading and comparison |
| --- | --- | --- |
| [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt) | Updated: 9 days ago | Same displayed age as the record and first addendum. The identity, separate-permission and subscription-sharing sentences quoted there remain present. |
| [Using your ChatGPT plan in other apps and sites](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) | Updated: 21 hours ago | The record saw 15 hours ago. The quoted open-source availability and disconnection sentences remain present. The increased age alone does not establish a new revision. |
| [SIWC index](https://developers.openai.com/siwc/llms.txt) | Not shown | Read to identify the applicable official pages. |
| [Overview](https://developers.openai.com/siwc/token-sharing-open-source.md) | Not shown | Optional plan usage, OSS scope and dynamic registration. No change found in the relevant statements previously quoted. |
| [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md) | Not shown | Requested scopes, verified identity, granted permission and protected credential records. |
| [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions.md) | Not shown | The storage and browser/log exclusion sentences quoted earlier remain present. |
| [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md) | Not shown | Account catalog, public Responses endpoint and completion requirement. |
| [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md) | Not shown | Still distinguishes supported text/model inputs from unsupported tools and audio/video routes. The system-message rule quoted in the record remains present. |
| [Self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms.md) | Not shown | Protected transfer and destination refresh ownership. The attribution/revocation limitation quoted earlier remains present. |
| [UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines.md) | Not shown | First-use notice, visible plan-use indication and Manage usage links. |
| [On your website](https://developers.openai.com/siwc/website.md) | Not shown | Read the button and scope guidance. This partner website identity flow is not substituted for Relmio's OSS plan-use flow. |
| [Sign in with ChatGPT Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) | Effective: November 4, 2026 | Same date. The storage, connected-application and branding restrictions quoted earlier remain present. |
| [Service Terms](https://openai.com/policies/service-terms/) | Updated: November 13, 2026 | Same date. Section 15 still applies the SIWC Terms. |
| [Usage Policies](https://openai.com/policies/usage-policies/) | Effective: November 20, 2026 | Same date. The model-access-intermediary approval requirement remains present. |
| [Terms of Use](https://openai.com/policies/terms-of-use/) | Published and effective: January 1, 2026 | Same date. Returned canonical URL: `https://openai.com/policies/row-terms-of-use/`. |
| [Privacy Policy](https://openai.com/policies/privacy-policy/) | Updated: December 10, 2026 | **Different from the July 30, 2026 date returned to the record.** Returned canonical URL: `https://openai.com/policies/services-communications-privacy-policy/`. The first addendum did not refetch this page. |

**What changed since the earlier fetches.** The privacy page now displays a later date. Therefore, a blanket statement that all policy dates are unchanged would be wrong. The earlier record did not preserve enough privacy text for a sentence-by-sentence comparison. Its regional-response warning also prevents attributing the difference to a particular deployment or revision time. The current policy describes collection of prompts, account data and technical data, recipient categories and retention. It does not establish this account's training settings, retention period or onward disclosures.

The plan article's age advanced from 15 to 21 hours. That is consistent with elapsed time [INFERENCE], not evidence of a substantive revision. No relevant change was found in the other sentences quoted by the record and addendum. This is a comparison of recorded statements, not a complete archived-body diff.

Codex image, Codex authentication and TTS pages were not refetched. The wizard delta does not change their authentication or request implementations or add a TTS capability. Their earlier findings remain in force.

### The three checks

#### Identity sign-in

**Confirmed.** The Help Center article, displayed “Updated: 9 days ago”, fetched 2026-12-11, says: “For identity sign-in, the external application receives only your name, email address, and profile picture, if you have one.” It also says: “You can complete identity sign-in without approving subscription sharing.”

**Observed.** Relmio's full flow is not identity-only. It requests `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, resource `https://api.openai.com/v1`, PKCE, state, nonce and a host ID (`src/services/oauth.js:10-12,205-213`). The wizard commits a verified issuer, subject and optional email with the issued client ID, tokens, granted scopes and ownership (`src/services/siwc-session.mjs:568-600`). The wizard changes do not alter those operations.

The route finder selects a setup. It does not sign in, grant permission or request a model (`src/ui/app.js:99-130`). The changed SIWC control code changes the primary-button class only (`src/ui/siwc-controls.js:207-210`). It does not change account validation or consent.

**Open.** Neither the Help Center article nor use of the recommended “Continue with ChatGPT” label establishes OpenAI approval of Relmio.

#### Separately approved permissions

**Confirmed.** Registration and sign-in, no date shown, fetched 2026-12-11: “A valid ID token alone does not authorize ChatGPT plan usage.” The Help Center article, displayed “Updated: 9 days ago”, fetched 2026-12-11: “Review and approve any additional permissions separately.”

**Observed.** Relmio still reads granted scopes from the token response, requires `chatgpt.tokens.use.direct` before a token lease, and distinguishes identity-only, paused and enabled plan states (`src/services/siwc-session.mjs:558-566,591-593,607,750-751`; `src/ui/siwc-controls.js:63-69`). The first-use acknowledgment and separate background-workflow approvals remain (`src/ui/index.html:287-293,897-900`; `src/ui/local.html:500-505,1061-1064`). Choosing “ChatGPT plan” in the finder is not recorded as either approval.

**Confirmed, unchanged restrictions.** SIWC Terms, effective November 4, 2026, fetched 2026-12-11:

- “Any persistent storage of Authentication Tokens must be local and under the user’s control, not in a remote or managed environment.”
- “Use the user’s plan only for the application they connected. Do not provide general-purpose API access for other tools or unrelated requests.”
- “Requests must be for the authenticated user and arise from their activity or expressly authorized automations or background processes. Obtain express consent before background use.”
- “SIWC does not grant extra usage or access to other OpenAI services.”

The Usage Policies, effective November 20, 2026, fetched 2026-12-11, say: “If you operate a model-access intermediary platform or other service that enables third parties to directly access OpenAI models, you must obtain our prior review and approval.”

**Open.** The VM/storage and n8n connected-application questions remain unresolved. The new copy button does not grant permission for an unrelated tool, another person's workflow or a shared service to use the account.

#### Model, image and TTS capability

**Confirmed.** Models and inference, no date shown, fetched 2026-12-11: “To perform inference on behalf of the user, send the OAuth access token as `Authorization: Bearer <ACCESS_TOKEN>` to `POST https://api.openai.com/v1/responses`.” It also says: “Treat inference as successful only after receiving `response.completed`.”

The plan Help Center article, displayed “Updated: 21 hours ago”, fetched 2026-12-11: “Some capabilities available in ChatGPT or through the OpenAI API may not be available when you use your ChatGPT plan in another app.”

**Observed.** The new recipe uses the page's existing model value and the existing private companion address. It does not add a provider model, test entitlement or make an inference request. The bundled ChatGPT workflow has an empty model selection, a Manual Trigger and one fixed text prompt (`src/ui/n8n-recipe.js:61-85,120-127,143-147`; `examples/n8n/chatgpt-plan.json:3-41`). The existing sidecar still uses the selected registration's token and public Responses, with `store:false` and `stream:true` (`src/gateway/openai-oauth-sidecar.mjs:1036,1042,1060-1063`).

**Open.** No model, image or TTS request ran here. A route match, hosting checklist, successful sign-in, model listing or copied workflow is not a completed inference test. The separate image add-on's permission question remains Open. Nothing here establishes TTS access.

### Data handling and receiving parties

**Observed.** The new guide facts, navigation intent, recipe inputs and static assets have no path that reads a SIWC token, registration-file contents or OpenAI account identifier. This does not mean the whole wizard has no account identifiers: its existing account picker intentionally receives sanitized labels, email and registration IDs. The shortcut can reach that existing account-status read sooner, as described below.

| Changed boundary | Reads | Stores | Transmits and receiving parties | Logs and evidence |
| --- | --- | --- | --- | --- |
| Route finder | The two radio answers and fixed route tables. | DOM selection and the local link's setup intent. | No request when an answer changes. An ordinary wizard navigation follows a click. | Status announces setup names, not account data. `src/ui/app.js:99-130`. |
| One-time page intent | A short setup name from the clicked link. Destination checks that it names an enabled offered target. | Temporarily in `history.state.relmioWizardIntent`, then a module variable. `readWizardSession` removes it from history; `takeWizardIntent` consumes it. No new Web Storage entry. Browser session-restoration behavior was not inspected. | Same-tab history navigation and a clean route reload. No intent in query parameters, provider requests or a new credential. The existing `relmioWizardSession` is Relmio's local wizard capability, not an OpenAI token. | No new log call. `src/ui/session.js:5-10,57-85,119-128`; `src/ui/local.js:2948-2962`. |
| Shortcut into local setup | Existing dashboard inventory's freshness and `managed` flags. | Existing local setup state. | An offered target calls the existing setup path. It can call `/api/local/docker/status`, `/api/local/n8n/discover` and `/api/siwc/accounts` on the loopback wizard. The last returns the existing sanitized account view to the existing SIWC controls. It does not start OAuth or inference. | No new account logging. `src/ui/local.js:2811-2853,2954-2962,3705-3752`; `src/ui/siwc-controls.js:245-273`; `src/web/server.js:3833-3861`. |
| `publishConnectFacts` | Only six named facts: connect code, coarse n8n version line, recipe, platform, queue state and hosting product. | Allowlisted strings on `<body>` data attributes. Unknown keys are ignored; invalid values clear the corresponding attribute. No credential, hostname, actual version string, account label or free-text finding is published. | DOM-local only. Existing guide preference requests still carry only `guide:on/off`. | No new log or analytics call. `src/ui/session.js:171-192`; `src/ui/ssh-form.js:480-505,618`; `src/ui/n8n-recipe.js:143-147`; `src/ui/guide.js:117-143`. |
| Hosting checklist and findings | Static provider guidance and existing discovery/network summaries. Local discovery now displays rejected network reasons and up to three stopped/custom-image candidates. | Page state and text nodes. | No provider-account lookup from choosing a host. Commands are copied, not executed. Optional links open Docker, n8n or Relmio documentation; no setup data is attached. | No new log call. `src/domain/hosting-providers.js:133-184`; `src/ui/ssh-form.js:368-505,601-654`; `src/ui/local.js:3477-3550`. |
| Fingerprint helper | Scanned host fingerprint and up to 2,048 characters pasted by the owner. | Browser field and helper state. A new scan clears the paste. | Comparison stays in the browser. Copy writes the fingerprint or public-key inspection command to the OS clipboard. Opening its help loads the existing same-origin figure assets. It never checks the trust box. | No new log call. `src/ui/ssh-form.js:508-585`; `src/ui/index.html:351-370`. |
| “In n8n” fields | Existing Relmio key element, model element and static recipe fields. | The same key element is moved into the primary recipe. The alternative refers to it instead of displaying a second secret. The pure instruction module receives only companion and version line. | A field copy writes that value to the OS clipboard. The owner later places the Relmio key in n8n's credential store. The renderer sends no key to OpenAI, documentation sites or an example file. | Copy status names the field, not its value; failures use fixed text. `src/ui/n8n-recipe.js:20-43,45-85,143-147`; `src/ui/app.js:53-60`; `src/ui/local.js:3145-3158`. |
| HTTP Request recipe | Fixed instructions, private URL and current model body. | No new storage. | The copied recipe now says to paste the key into the credential. Its Authorization example is `Bearer <Relmio key>`, not the actual key. | No new log. `src/ui/app.js:324-349`; `src/ui/index.html:820-826,856`. |
| “Copy test workflow” | One of four bundled JSON files selected by a closed companion-to-filename map. | Response text until copied; then OS clipboard. | Same-origin GET with `credentials:"omit"`, `mode:"same-origin"`, `redirect:"error"`. No setup-token header, request body, key interpolation, saved sign-in or selected model. Copying contacts neither n8n nor OpenAI. | No new log. `src/ui/n8n-recipe.js:4-6,120-127`. |
| New static routes | Fixed source files only: recipe JS/CSS, three domain modules and four example workflows. | Existing startup asset map. | The loopback wizard serves those bytes to the browser. No dynamic registration directory or account file is exposed. JSON gets `application/json; charset=utf-8`. | No new access-log call. `src/web/server.js:1717-1726,1770-1782,6994-7016`. `src/domain/provider-lifecycle.js:1-3` imports nothing and contains static definitions. |
| Later execution in n8n | The workflow's fixed prompt, the owner's selected model and n8n credential. | Existing n8n execution storage and existing sidecar accounting/cache behavior, not new wizard storage. | n8n sends the Relmio bearer to the private sidecar. The sidecar sends the prompt with its SIWC bearer to OpenAI. OpenAI's answer returns through the sidecar to n8n. | Existing request/token counts apply. `examples/n8n/chatgpt-plan.json:12-35`; `src/gateway/openai-oauth-sidecar.mjs:1005-1012,1042-1083`. |

The **Relmio key is an independent companion credential**. The VPS installer generates it with `randomBytes(32)` and stores its SHA-256 verifier in Compose (`src/services/installer.js:562-565`). It is not an OpenAI-issued API key or OAuth token.

OAuth scopes and protected token storage are unchanged. Registrations remain under `N8N_OPENAI_OAUTH_HOME` or `~/.n8n-openai-oauth`, in `registrations/<id>.json`, with owner-only files and directories (`src/services/siwc-session.mjs:59-69,87-89,138-145`). The VPS mounts `./siwc` at `/home/node/.relmio-siwc`; the local sidecar uses its `siwc-store` volume (`src/domain/templates.js:38-44`; `src/domain/local-n8n-sidecar.js:136-142`). OpenAI authentication receives the existing authorization and token-exchange data (`src/services/oauth.js:110-157,205-213`).

Thus, parties on the changed path are the owner's browser, loopback wizard, OS clipboard, selected n8n and companion runtime, and OpenAI when the owner later runs a ChatGPT workflow. Host administrators, Docker administrators and backups retain their existing access. Optional documentation links reach their named sites. Existing package/image downloads and project-metadata requests are unchanged. No new third-party telemetry recipient was found.

**Confirmed privacy boundary.** Accounts and sessions, no date shown, fetched 2026-12-11: “Keep tokens out of browser storage, source control, logs, analytics, and support transcripts.” The new helpers do not receive those tokens. Clipboard history, browser extensions, OS logging, n8n execution retention and OpenAI's account-specific processing remain outside the evidence gathered here. `store:false` is not a finding of zero retention or no training.

### First screens and pre-sign-in notices

The reported reduction from 212 to 82 visible words was not remeasured. The supplied measurement note attributes it to an earlier wizard commit (`/private/tmp/relmio-goal-notes/wizard-wave/measure.md:81`).

**Baseline limitation.** `origin/main` resolves to `28c0f289ef1b9ac84b4ea65c5022537e85362654` in the repository's packed refs. No shell tool was mounted, so the requested `git show origin/main:src/ui/index.html` command could not be run. The comparison used the supplied cumulative diff and the corresponding page in `/private/tmp/relmio-n8n3-compat`, whose branch starts at that main commit and whose recorded changes do not include the page. Its equality with the main blob is **[INFERENCE]**, not a claimed Git result. The supplied diff independently establishes the wizard changes described here.

| Notice | Before, in the baseline copy | Snapshot and when it is met |
| --- | --- | --- |
| ChatGPT route is Experimental; needs Docker n8n, root VPS access and a ChatGPT plan | `src/ui/index.html:152-155` in the baseline copy | Same words at `src/ui/index.html:177-180`. Initially inside All setups. Choosing server + ChatGPT moves the whole card, including its badge and detail, above Other setups before the route is opened. |
| Sign in on this computer; review before any write | Baseline `:157-159` | Same More details disclosure at `:182-184`, available before sign-in. |
| Separate registrations; no personal Codex import or Platform API key | Baseline `:212` | Still visible in the ChatGPT subview at `:249`, before Continue with ChatGPT. |
| Selected-registration transfer; destination owns refresh; local access stops; review server and background use | Baseline `:213` | Still visible at `:250`, before sign-in. |
| Identity is not plan permission; a catalog is not completed inference; limits, provider recipient and no hosted/Platform fallback | Baseline `:263-267` | Still in Connection and consent details at `:300-304`, available before sign-in. These were already disclosed behind a summary. |
| First-use plan/credits notice and later background approval | Baseline sign-in and Review controls | Still present at `:287-293,897-900`. The first-use notice follows the verified grant; it is not a substitute for a pre-sign-in disclosure. |

**Observed, VPS path.** Opening the matching ChatGPT card only reveals the sign-in subview (`src/ui/app.js:138-154`). The two questions do not launch authorization. No required VPS notice above was deleted by the supplied delta.

**Observed, new local shortcut gap.** “This computer” + “ChatGPT plan” sets intent `n8n-openai-oauth` (`src/ui/app.js:108-125`). On a fresh empty inventory, `openStartIntent` calls `enterSetupView(intent)` (`src/ui/local.js:2954-2962`). That function opens **configure**, not **choose**, whenever it receives a target (`:2811-2853`). Configure hides the entire chooser (`:169-172`).

Consequently, this forward path skips the Experimental card at `src/ui/local.html:353-358` and Connection details and limits at `:450-453`. Those details distinguish identity, permission, billing, token custody, owner-only workflows, model availability and the separate unsupported image sign-in. They can be recovered by choosing Change, but the new recommended path does not present them before Continue with ChatGPT at `:483`. The sidecar also hides the generic provider-key warning (`src/ui/local.js:3920-3925,4007-4009`). **Required fix:** keep the ChatGPT warning and connection details accessible in configure before sign-in, not only in the skipped chooser.

**Observed, Assistant page.** Its first-screen “ChatGPT sign-in is not an API key” notice moved to the final Model provider instructions (`src/ui/assistant.html:376`; supplied diff `:752-766`). The distinction remains explicit there. This page does not offer ChatGPT sign-in, so this is not a new SIWC authorization bypass. Restoring a short model-credential prerequisite before installation would avoid a late surprise.

### Route finder, credential labels and capability wording

**Observed.** The finder asks where n8n runs and which AI the owner wants (`src/ui/index.html:150-167`). Its labels do not claim OpenAI endorsement, included Platform API access or approved n8n usage. Matching a route is only a navigation decision. Identity-only and paused states still block continuation; ready status still says model access depends on the account (`src/ui/app.js:1069-1113`).

**Confirmed branding boundary.** SIWC Terms, effective November 4, 2026, fetched 2026-12-11: “Do not imply OpenAI sponsorship or endorsement without OpenAI’s prior written permission.” No such endorsement claim was found in the changed cards or release entries. “Tested with Relmio” in hosting readiness is a hosting label, not OpenAI approval or an account capability test (`src/domain/hosting-providers.js:177-180`).

**Observed, key distinction is not consistent at the point of use.**

- The shared renderer puts a secret under n8n's literal **API Key** field and names the copy control **Copy Relmio key**, but adds no explanation that it is not an OpenAI API key (`src/domain/n8n-connect-instructions.js:55-58`; `src/ui/n8n-recipe.js:45-85`).
- The VPS result says only “This key is not an OpenAI OAuth token.” (`src/ui/index.html:761`). That does not also say it is not a Platform API key.
- The local page has a generic Platform-key distinction in its markup, but hides that footer for the ChatGPT sidecar and Claude (`src/ui/local.html:1691`; `src/ui/local.js:3920-3925`). It cannot be counted as their visible Ready notice.
- The VPS and local ChatGPT key tips do retain “It is not an OpenAI API key.” (`src/ui/guide/content-vps.js:615`; `src/ui/guide/content-local.js:833`). Help is optional, so those tips do not replace a notice beside the field.
- The changed README recipe passages name the Relmio key without repeating its distinction from an OpenAI API key (`README.md:353-367,455-461`; `npm/README.md:388-400,485-491`). Their introductory statement about **ChatGPT sign-in** is true, but describes a different credential.
- The configuration guide is explicit: the key protects the companion and is neither ChatGPT sign-in nor an OpenAI Platform API key (`docs/n8n-configuration.md:60-63`). The FAQ and security guide retain the companion-only distinction (`docs/faq.md:31-36`; `docs/security.md:49-54`). The Claude guide says its key is neither an Anthropic nor OpenAI key (`docs/claude-subscription.md:183-186`).

**Provisional, n8n names.** **OpenAI**, **OpenAI Chat Model**, **Custom Model Endpoint**, **Bearer Token** and **Custom Endpoint Chat Model** match the repository's documented n8n recipes and earlier source check (`src/domain/n8n-connect-instructions.js:61-115`; `docs/n8n-configuration.md:34-56`). These are n8n component names. They do not describe the issuer of the Relmio key or grant an OpenAI Platform account.

**Observed, untested alternative.** The primary remains the OpenAI credential recipe. Custom Endpoint is a closed disclosure headed “Relmio has not tested the Custom Endpoint Chat Model on your n8n version yet.” Unknown versions also receive minimum-version guidance (`src/domain/n8n-connect-instructions.js:6-13,31-38,131-156`; `src/ui/n8n-recipe.js:107-117`). It is not presented as a live-tested or OpenAI-approved path. On the local page, no new call publishes `n8nLine`; its renderer therefore takes the unknown-version path. Do not claim this snapshot always detected the local n8n version.

The older-test sentence at `src/domain/n8n-connect-instructions.js:33` would be clearer as “Relmio has not live-tested this setup on your n8n version.” The merged n8n compatibility work has client-library checks for 2.50.9 and 3.5.6, but no live n8n run (`docs/n8n-configuration.md:55-56`). That distinction should not be erased in either direction.

### Copying and running the test workflow

**Observed.** Copying is local static-file retrieval plus a clipboard write. The JSON contains a fixed prompt, no credential secret, no selected model, and a null credential ID with the name `Relmio ChatGPT plan` (`examples/n8n/chatgpt-plan.json:18-35`). The copy code neither runs nor activates a workflow.

**Observed, missing adjacent disclosure.** The footer says: “Paste onto the n8n canvas, pick your Relmio credential and model, then run it once.” (`src/ui/n8n-recipe.js:136`). The VPS guide says the same without naming the provider or plan use (`src/ui/guide/content-vps.js:649`). The new README and configuration-guide passages repeat the run instruction (`README.md:365-366`; `npm/README.md:398-399`; `docs/n8n-configuration.md:73-77`).

Earlier notices do explain eligible plan use, and the VPS consent details name OpenAI as recipient. Therefore, it would be wrong to say the whole wizard gives no warning. But the new copy/run instruction does not distinguish **copying without a provider request** from **running a prompt through OpenAI using the plan**, where the owner is about to act. **Required fix:** say both beside this action and in its new guide text.

`docs/agentic-n8n.md:150-151` requires agents to ask before any run that may reach a model because it uses the owner's plan or machine. Copying JSON needs no such model-run approval. A later agent-run execution does. A manual Execute workflow click is the owner's action, so this finding does not ask for another consent dialog on Copy.

**Observed, plan-use visibility regression.** The local Ready page now puts **Using ChatGPT plan** and **Manage usage** inside closed `#installed-siwc-models`, while the new model field and workflow button sit outside it (`src/ui/local.html:1093,1200-1207`).

**Confirmed.** UI/UX guidelines, no date shown, fetched 2026-12-11: “When requests use the user's ChatGPT plan, display **Using ChatGPT plan** near the composer or model selector.” The next sentence requires a Manage usage link. Keep the existing state-dependent badge and link visible beside the Ready recipe. Do not show an active badge for a held key, stopped runtime or disabled plan (`src/ui/local.js:4565`).

### READMEs, guides and Unreleased

**Observed, retained disclosures.** Both READMEs retain separate identity/permission/capability checks, no personal Codex import, hosted chat remaining off, unresolved VPS storage and connected-application questions, and no Terms-compliance claim (`README.md:20-41,198-220`; `npm/README.md:17-49,204-227`). Both now contain the OpenAI non-affiliation sentence (`README.md:825-826`; `npm/README.md:771-772`). The first addendum's missing npm sentence is therefore resolved in this snapshot, although that addition came through other merged work.

The changed getting-started, VPS and n8n configuration sections preserve separate plan permission and background approval (`docs/getting-started.md:73-84,115-125`; `docs/vps-and-n8n.md:90-98,148-152`; `docs/n8n-configuration.md:12-24`). Hosting plans still forbid using ChatGPT/Codex session credentials for their separate relays (`docs/hosting-compatibility.md:116-128`). Local-model guidance still says it uses no provider sign-in and that `local-only` is ignored (`docs/local-models.md:3,151-172`). Claude and SuperGrok notices retain their own experimental and provider-permission limits. None supplies OpenAI permission for the ChatGPT route.

The generated section index contains the same new Ready-screen copy, including its missing run-cost sentence (`web/app/docs/generated-sections.json`, `n8n-configuration/follow-the-ready-screen`). Regenerate the website documents after correcting their Markdown sources. The generated files are not an independent source of provider evidence.

**Observed, release notes.** The wizard entries at `CHANGELOG.md:56-87` accurately describe routing, hosting guidance, manual fingerprint confirmation, findings, field copies, the untested alternative and secret-free workflow copying. They claim no new OpenAI model, plan permission or endorsement. One description is inaccurate: “opens the chooser directly” (`:74-75`) includes the target-bearing shortcut that actually opens **Check the settings**. The same description appears in `docs/getting-started.md:57-63` and `DESIGN.md:199-203`. Correct it, and keep the shorter-screen claim conditional on restoring the skipped safety notices.

### Required wording and notice fixes

These changes preserve the existing authentication and approval behavior.

1. **Make the local shortcut's ChatGPT notices available before sign-in.** At `src/ui/local.html:466-483`, place a visible warning before the SIWC actions and make the existing ChatGPT details from `:453` available in this configure view. Do not require returning to the skipped chooser. Suggested visible text:

   > Experimental ChatGPT plan connection. Sign-in, permission to use your plan and a completed model request are separate. Relmio is not affiliated with, endorsed by, or sponsored by OpenAI. Whether this n8n connection fits OpenAI's terms remains unresolved.

   Keep the details about the separate registration, no personal Codex import, Platform billing, destination custody, owner-only workflows, model limits and separate image sign-in. The first-use modal comes after authorization and does not replace this notice.

2. **Identify the Relmio key beside n8n's API Key field.** Add a note to the bearer branch of `src/domain/n8n-connect-instructions.js:55-58`; `src/ui/n8n-recipe.js:85` already renders field notes. Suggested text:

   > Relmio key. It authorizes this companion only. It is not an OpenAI Platform API key or a provider sign-in token. Keep it in n8n's credential store, not workflow JSON.

   Put it inside the key row so it remains visible when the rest of a held-key recipe is hidden. Keep the local model's separate ignored-placeholder note. At `src/ui/index.html:761`, retain the shown-once warning and explicitly include both distinctions: “Relmio key: shown once. It is not an OpenAI Platform API key or OAuth token.”

   Add the companion-only/API-key sentence to the new recipe paragraphs in `README.md:362-367`, `npm/README.md:395-400` and the key explanation in `docs/getting-started.md:26-28`. The Claude/Grok key tips at `src/ui/guide/content-local.js:592`, `content-claude-vps.js:290` and `content-supergrok-vps.js:226` should also say that n8n's OpenAI credential name does not make this an OpenAI API key. Their existing provider-specific login caveats stay.

3. **Disclose what running the copied workflow does.** Replace the ChatGPT variant of `src/ui/n8n-recipe.js:136` with:

   > Copying does not run a request. Paste into n8n and check your Relmio credential and model. Running this workflow sends its prompt through your sidecar to OpenAI and uses your ChatGPT plan. Your plan limits and any credits you have allowed apply.

   Keep this provider-specific; do not claim that Claude, Grok or a local-model workflow sends its prompt to OpenAI. At `src/ui/guide/content-vps.js:649`, retain the model caveat and add: “Running it sends the prompt to OpenAI through your sidecar and uses your ChatGPT plan.” Add that sentence, qualified “For the ChatGPT connection”, to `README.md:365-366`, `npm/README.md:398-399` and `docs/n8n-configuration.md:73-77`. Keep Copy unavailable while an installation holds the key for review.

4. **Keep plan use visible on local Ready.** Move the existing `#installed-siwc-plan-badge` at `src/ui/local.html:1202` out of the closed disclosure and beside `#ready-n8n-recipe` at `:1093`. Retain its exact **Using ChatGPT plan · Manage usage** wording, link and existing state checks at `src/ui/local.js:4565`. Keep the model-list limitation or current catalog failure visible where the model is offered, rather than requiring the owner to open Account and model selection.

5. **Describe the shortcut accurately.** Replace `CHANGELOG.md:74-75` with:

   > Set up on this computer opens the matching setup's settings when a fresh inventory finds no managed installation and that setup is available. Otherwise it opens the chooser without a default selection. The shortcut is used once.

   Use the same distinction in `docs/getting-started.md:57-63` and `DESIGN.md:199-203`. If the implementation instead returns to a preselected chooser, keep the chooser wording and ensure the notices are presented there before sign-in. Do not claim both behaviors.

Regenerate `web/app/docs/generated-content.ts` and `generated-sections.json` after the documentation edits. Parent verification should cover the direct local shortcut, the default local chooser, VPS pre-sign-in, Ready with Help off, and held-key states. Relevant existing test files are `test/ui.test.js`, `test/local-stack-addons-ui.test.js`, `test/guide-content.test.js`, `test/n8n-recipe.test.js` and `test/local-bridge-update-ui.test.js`. No result for those checks is claimed here.

### Earlier follow-up missing from this snapshot

This is not a new wizard finding, but it matters when accepting the combined candidate. The first addendum says its #143 follow-up was applied. `daddf07` still contains the earlier text:

- `examples/n8n/README.md:34-36` still says a paid OpenAI API key sends the prompt to OpenAI “instead of your companion”. Carry the already-required replacement: “Check the credential every time. These nodes accept any OpenAI credential, and a paid OpenAI API key would send the prompt straight to the OpenAI API, billed to that key, instead of through your companion.”
- `skills/relmio-n8n/SKILL.md:133` still tells the agent that the user turns images on, without the recorded caveat. Carry the already-required row: `| \`404 images_off\` from the ChatGPT sidecar | The optional image add-on is off. It uses a separate Codex sign-in that OpenAI does not document for other apps, so it can stop working without notice. | Tell the user. Only the user decides whether to turn it on in Relmio. |`
- The optional interactive-use clarification is also absent from `docs/agentic-n8n.md:60`. Its ask-before-model-run rule at `:150-151` is present.

Do not describe those earlier fixes as included in this snapshot. They can arrive through the updated #143 rather than another wizard edit.

### Remaining unknowns

- Exact `origin/main` blob comparison, as explained above. The parent can attach the requested `git show` evidence; the owner checkout's current file is not a substitute.
- Browser-rendered reachability, clipping and focus after the wording fixes. This check traced source state and did not open a browser.
- Live n8n behavior, account eligibility, model completion, clipboard behavior and provider-side processing.
- Persistent VPS token storage, connected-application scope, intermediary approval and the separate image route. All remain Open.
- Motion and figure-placement changes after `daddf07`, and any later edits to the inspected files.

**Verdict: can ship after the listed wording and notice-placement fixes, with the earlier required #143 corrections carried into the final candidate. No OpenAI approval or new capability is established.**

### Follow-up to addendum 2

Applied on the same day on `feat/wizard-guided-setup`, after the snapshot this addendum read:

1. The local shortcut no longer jumps to a setup's settings. It opens the chooser with the matched setup selected, so the ChatGPT card's Experimental notice and connection details are shown before Continue and before sign-in.
2. The API Key field of every Ready recipe now says: "Relmio key. It unlocks this companion only. It is not an OpenAI Platform API key or a provider sign-in token. Keep it in n8n's credential store, not in workflow JSON." The server result line says the key is not an OpenAI Platform API key or OAuth token. Both READMEs say the same beside the Ready passage.
3. Beside Copy test workflow the wizard says copying runs nothing, and names what running does per connection. For ChatGPT: the prompt goes through the sidecar to OpenAI and uses the ChatGPT plan, with plan limits and allowed credits applying. The VPS guide tip, both READMEs and the configuration guide say the same for the ChatGPT connection.
4. On the local Ready screen, Using ChatGPT plan and Manage usage sit beside the n8n fields, with their existing state checks.
5. `CHANGELOG.md`, `docs/getting-started.md` and `DESIGN.md` describe the shortcut as it now works.
6. The #143 corrections reached this branch by merging the updated `feat/agentic-n8n`.

Not changed: the optional wording at `src/domain/n8n-connect-instructions.js:33` and the Assistant page's model-credential prerequisite. The open provider questions stay open.

## Follow-up, 2026-12-12: instruction messages

Rechecked [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt),
[registration and grants](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md),
[inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md),
[preview limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md),
[SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) and
[privacy](https://openai.com/policies/privacy-policy/). The preview still
requires developer messages or `instructions` instead of explicit system items.

This narrows the behavior described in section (a). The Responses handler
checks the original system item before role conversion or reference expansion.
It accepts text and the `input_text` lists n8n clients use, with no additional
fields. Chat Completions accepts plain system text. Unsupported system shapes
fail locally before a credential lease or upstream request. Supported text
reaches OpenAI as developer instructions with the existing model and tool
context. The same sidecar returns output to n8n.

No change to scopes, registration storage, recipients, replay memory or
usage logs described above. Identity, permission to use a plan and successful
inference remain separate. No live provider acceptance, TTS entitlement or
resolution of the VM storage and intermediary questions is claimed.

## Follow-up, 2026-12-12: wizard results and account actions

Rechecked the sources above, [plan sharing](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites),
[Codex pricing](https://developers.openai.com/codex/pricing.md),
[image generation](https://developers.openai.com/api/docs/guides/image-generation.md)
and [speech](https://developers.openai.com/api/docs/guides/text-to-speech.md).
The SIWC Terms are effective November 4. The Privacy Policy was updated
December 10. OpenAI describes account, content, technical and usage data.
`store:false` does not mean no logging or retention.

The wizard shows the account's model-list limitation or error even when
details are closed. On this computer an unverified ChatGPT installation
gets no success mark. Pause and sign-out invalidate prior usage reads,
hide workflow instructions and retain the one-time key and safety note.
Resuming background use needs separate confirmation. The pricing comparison
for built-in Codex images does not establish add-on access or cost.

The sign-in scopes remain `openid profile email offline_access resource.invoke
chatgpt.tokens.use.direct` for `https://api.openai.com/v1`. OpenAI receives
authentication and consent requests. The registration owner retains identity,
tokens, expiry and grants. The browser receives account summaries. n8n uses
the companion key, not an OAuth token. When a workflow runs through the
ChatGPT sidecar, it sends instructions, input, tool data and the model choice
to OpenAI. Output returns to n8n and its configured destinations. The sidecar
keeps bounded replay items in memory and daily usage counts on disk. Docker
administrators and backups can access installed state.

Copying a test workflow runs nothing. Images and motion introduce no new
provider or telemetry.
Identity, plan permission and completed inference are separate checks.
The UI changes establish no model, image or speech entitlement. The open
issues above, including persistent VM storage and intermediary use, remain.
