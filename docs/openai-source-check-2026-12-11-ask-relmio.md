# OpenAI source check, 2026-12-11: Ask Relmio

## Decision update, 2026-12-12: copy only

The owner chose a clipboard handoff instead of the direct-send design
reviewed below. The proposed plan-token requests, catalog lookup, pending
reviews and second sign-in are **not part of this feature**. The historical
assessment below does not approve them.

**Confirmed.** [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt)
and [plan sharing](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites)
distinguish identity and plan permission. Neither proves a model will answer.
[Codex authentication](https://developers.openai.com/codex/auth.md) and
[interactive use](https://developers.openai.com/codex/cli.md) describe the
client's own sign-in, permissions and API-key billing. The [Codex plan
article](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan)
describes availability and account limits. The [SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/)
are effective November 4. The [Privacy Policy](https://openai.com/policies/privacy-policy/)
was updated December 10. All were read on December 12, 2026.

**Handoff boundary.** The browser submits a question and guide context to
the loopback wizard. Relmio prepares a redacted prompt using cached facts,
local help and packaged guide excerpts. It keeps no question history or log
and requests no OAuth scopes. Existing setup uses `openid profile email
offline_access resource.invoke chatgpt.tokens.use.direct` separately. No
model, TTS, permission or sign-in check is needed for this handoff.

The person reviews the text before the browser writes it to the OS
clipboard. Redaction is fallible. Clipboard history, sync and other apps can
retain it outside Relmio. Only a separate submission in the user's Codex
client sends the prompt to OpenAI. That client can also share project context
and tool results under its own permissions. Plan, API or workspace controls
apply there. Relmio neither receives nor executes an answer. No live model
request, entitlement, provider retention or compliance claim follows from
this check.

## Historical design reviewed on 2026-12-11

Check date: 2026-12-11. Scope: the proposed Ask Relmio helper in the read-only design note `ask-relmio-design.md` (2026-12-11, 763 lines), compared with Relmio 0.25.1 at `origin/main` 28c0f28. Ask Relmio is not built. "Design line N" points at that note. Code references point at the 28c0f28 checkout.

**Confirmed** means supported by current official OpenAI documentation. **Observed** means present in the inspected source or the design note. **Provisional** means the available evidence supports a narrower claim than the proposed wording. **Open** means not established by this check. [INFERENCE] marks reasoning that no source states.

No sign-in, provider API call, form submission, SSH or Docker operation, build or test was run. Only public pages were read, and their text was treated as evidence, not as instructions.

## Decision

**Slices 1, 2 and 3 may proceed now; they send nothing. Slice 4, the only slice that sends, is go-with-changes.** It needs the required changes below, the owner's sign-off on this record, and the owner-run live question already in its acceptance. The hand-off that sends a person to a second ChatGPT sign-in after a VPS transfer is no-go until OpenAI answers question 3 at the end of this record.

The basis, which is not OpenAI approval:

- The SIWC Terms describe plan use that can "power features or perform actions in your app", limited to "the application they connected". Ask Relmio runs inside the wizard that created the registration. It sends only after the account holder reviews the exact bytes and presses Send. Relmio writes the instructions, and no other program gets a model route through it. That fits the text, so the finding is **Provisional**. No OpenAI source classifies Ask Relmio, and Terms §2.5 makes Relmio, not OpenAI, warrant compliance.
- The request matches the documented SIWC contract. That is documentation, not capability. Only a completed live request shows that the selected model answers for an account.
- OpenAI does not say how long it keeps SIWC plan requests or which training control covers them. The notice must say Relmio cannot confirm either. It must not promise no training, no retention or zero retention.
- The open items of the 2026-12-02 record (persistent VPS storage, the n8n endpoint, the Codex image route) are unchanged. Ask Relmio uses only a registration owned by this computer, so it does not depend on them.

## Sources and dates

All fetches were public reads on 2026-12-11. "Success" means readable content returned; no HTTP status is inferred. Relative dates are reproduced as displayed. No third-party page was used as evidence.

| Official source | Displayed date | Fetch result and scope |
| --- | --- | --- |
| [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt) | Updated: 9 days ago | Success; fetched first. Identity information, separate permissions, what OpenAI processes during sign-in. |
| [Using your ChatGPT plan in other apps and sites](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) | Updated: 15 hours ago | Success. Plan use, credits, app limits, Business controls, Disconnect. |
| [SIWC developer documentation, full export](https://developers.openai.com/siwc/llms-full.txt) | None shown | Success, 4,939 lines. Read Overview, Accounts and sessions, Errors and recovery, Models and inference, Preview limitations, Registration and sign-in, Self-hosted VMs, Token reference, Codex app-server and UI/UX guidelines. |
| [SIWC docs index](https://developers.openai.com/siwc/llms.txt) | None shown | Success. Lists no policy page beyond those below. |
| [OSS overview](https://developers.openai.com/siwc/token-sharing-open-source.md) | None shown | Success. Client and host model, OSS scope. |
| [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md) | None shown | Success. |
| [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions.md) | None shown | Success. |
| [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md) | None shown | Success. |
| [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md) | None shown | Success. |
| [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery.md) | None shown | Success. |
| [Self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms.md) | None shown | Success. |
| [SIWC UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines) | None shown | Success; served as Markdown. |
| [SIWC partner and OSS directory](https://learn.chatgpt.com/docs/sign-in-with-chatgpt.md) | None shown | Success. Relmio is not listed. Absence is not evidence either way. |
| [Sign in with ChatGPT Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) | Effective: November 4, 2026 | Success. §§1, 2.2 to 2.5, 3.1, 4, 5 and 7. |
| [Service Terms](https://openai.com/policies/service-terms/) | Updated: November 13, 2026 | Success. §15, and §2 on Beta Services. |
| [Usage Policies](https://openai.com/policies/usage-policies/) | Effective: November 20, 2026 | Success. "Providing access to our models". |
| [Terms of Use](https://openai.com/policies/terms-of-use/) | Published and effective January 1, 2026 | Success; canonical ROW Terms. Content use, training opt-out, accuracy. |
| [Europe Terms of Use](https://openai.com/policies/eu-terms-of-use/) | Updated: January 16, 2026 | Success. Same points for EEA, Swiss and UK users. |
| [Privacy Policy](https://openai.com/policies/privacy-policy/) | Updated: July 30, 2026 | Success; canonical Services Communications Privacy Policy. Collection, use, disclosure, API exclusion. |
| [Europe privacy policy](https://openai.com/policies/eu-privacy-policy/) | Updated: August 24, 2026 | Success. Same API exclusion; OpenAI Ireland is controller for the EEA and Switzerland. |
| [Platform data controls](https://developers.openai.com/api/docs/guides/your-data.md) | None shown | Success. API training default, abuse monitoring logs, application state, ZDR. |
| [Responses create reference](https://developers.openai.com/api/reference/resources/responses/methods/create.md) | None shown | Partial. Every request body parameter was read; the reader cut the page inside the response schema. |
| [Responses streaming events](https://developers.openai.com/api/reference/resources/responses/streaming-events) | None shown | Partial. Only `response.created` and `response.in_progress` returned before the cut. Terminal events are taken from Models and inference. |
| [Streaming responses guide](https://developers.openai.com/api/docs/guides/streaming-responses) | None shown | Success. |
| [Managing active sessions in ChatGPT](https://help.openai.com/en/articles/20001257-managing-active-sessions-in-chatgpt) | Updated: 13 hours ago | Success. |
| [How your data is used to improve model performance](https://help.openai.com/en/articles/5722486-how-your-data-is-used-to-improve-model-performance) | Updated: 6 days ago | Success via redirect from `help.openai.com/articles/5722486-how-your-data-is-used-to-improve-model-performance`, the training link in the Privacy Policy. Recorded as the data controls and training article the design asked for. |
| [Data controls in ChatGPT](https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt) | Updated: 2 days ago | Success via redirect from `7730893-data-controls-faq`. |
| [Privacy Center in ChatGPT](https://help.openai.com/en/articles/20001488-privacy-center-in-chatgpt) | Updated: 2 days ago | Success. No SIWC text. |
| [How OpenAI handles data in consumer services](https://help.openai.com/en/articles/7039943-how-openai-handles-data-in-consumer-services) | Updated: 2 days ago | Success. No SIWC text. |

A search of help.openai.com for SIWC training or retention guidance found no further official page.

## Check 1: identity sign-in

**Confirmed:** the Help Center limits identity sign-in to name, email address and profile picture, and keeps further access separate. "For identity sign-in, the external application receives only your name, email address, and profile picture, if you have one." Also: "This availability describes identity sign-in. Additional access to connected apps or ChatGPT Ads depends on the separate authorization and administrator controls for that product." ([Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt), Updated: 9 days ago, fetched 2026-12-11.)

**Observed:** Ask Relmio changes nothing in sign-in. Relmio still requests `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct` for `https://api.openai.com/v1` in one loopback PKCE authorization (`src/services/oauth.js:10-11,206-213`). The Help Center's identity-only paragraph therefore still does not describe Relmio's flow, as the 2026-12-02 record found. Ask Relmio puts no email, label, registration ID or other identity field in its request. It sends an account-state enum (design lines 107-116, 257-271). The access token itself identifies the account and client to OpenAI; the Token reference lists `sub` and `client_id` among its claims.

## Check 2: separately approved permissions

**Confirmed:** plan use needs the granted `chatgpt.tokens.use.direct` scope in the token response, apart from identity. "Check the token response’s granted scopes for `chatgpt.tokens.use.direct` before proceeding to inference. A valid ID token alone does not authorize ChatGPT plan usage." ([Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md), no date shown, fetched 2026-12-11.) Plan requests must be for the authenticated user and arise from their activity, and background use needs express consent ([SIWC Terms §3.1](https://openai.com/policies/sign-in-with-chatgpt-terms/), effective November 4, 2026, fetched 2026-12-11). For Business, "Your organization must allow plan usage for that app. Permission to sign in and permission to use your plan are separate." ([Using your ChatGPT plan](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites), Updated: 15 hours ago, fetched 2026-12-11.)

**Observed:** Ask Relmio would send only for an account that passes `selectedSiwcAccount(state, { requirePlan: true })`: verified identity, connected session, owned by this computer, plan permission granted, plan use on, plan notice acknowledged (`src/web/server.js:376-397`). Plan use is enabled only when the token response grants the scope (`src/services/siwc-session.mjs:591-592`). The lease checks ownership again and refuses a transferred registration with `resolve-handoff` (`src/services/siwc-session.mjs:740-742`). Ask Relmio adds its own session consent (design lines 437, 540). That is a Relmio control. It is not OpenAI consent and does not widen the OpenAI grant.

**Open:** OpenAI's classification of Ask Relmio under "connected application only" (A1, D15), and whether a second registration after a VPS transfer fits the documented model (C14).

## Check 3: model and TTS capability

**Confirmed:** the documented SIWC text contract is public `GET /v1/models` and `POST /v1/responses` with the plan access token, `store: false`, `stream: true`, `instructions` or developer messages, `input` as an array, and success only on `response.completed` ([Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md) and [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md), no dates shown, fetched 2026-12-11). Text input is supported "when the selected model accepts them"; audio input and transcription are not. No SIWC page grants TTS or image generation.

**Observed:** the design's request has exactly `model`, `instructions`, `input` (one user `input_text`), `store: false` and `stream: true` (design lines 236-248). Relmio's model check already sends that shape (`src/services/model-discovery.mjs:691-700`). The design buffers the whole answer and runs its output check before showing anything (design lines 394-404, 557). That suits the streaming guide's note: "Note that streaming the model's output in a production application makes it more difficult to moderate the content of the completions, as partial completions may be more difficult to evaluate." ([Streaming responses guide](https://developers.openai.com/api/docs/guides/streaming-responses), no date shown, fetched 2026-12-11.) Ask Relmio uses no tools, images, audio or TTS.

**Open:** no request was sent in this check. Whether an account's selected model completes this request is shown only by the owner-run live question in slice 4's acceptance (design line 731).

## Answers to the design's section 10 questions

### A. Is this use allowed?

**A1. Is a helper limited to Relmio setup part of "the application they connected"?**

**Provisional.** The Terms let the connection "power features or perform actions in your app" and limit plan use to "the application they connected". Ask Relmio is a feature inside the wizard that registered as Relmio (`agent_name_hint` `Relmio`, `src/services/oauth.js:207-211`). It sends from the wizard process on the user's own computer (design line 7), only when the signed-in person presses Send, and only bytes the server built and the person reviewed (design lines 333, 540). That matches the text. No source classifies an in-app setup helper, and §2.5 puts the compliance warranty on the developer.

- "SIWC lets users connect their ChatGPT accounts and, where enabled and otherwise eligible, use that connection to power features or perform actions in your app." ([SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/), preamble, effective November 4, 2026, fetched 2026-12-11)
- "Connected application only. Use the user’s plan only for the application they connected. Do not provide general-purpose API access for other tools or unrelated requests." (same page, §3.1)
- "User control. Requests must originate from the user’s local runtime or a remote runtime only that user controls." (same page, §3.1)
- "You may only use SIWC to provide the relevant functionality within your app." (same page, §2.2)
- "You represent and warrant that your app and your implementation and use of SIWC comply with these Terms and applicable law, and that you have obtained and will maintain all rights, licenses, and consents necessary to implement and operate SIWC in your app." (same page, §2.5)

The rule now sits in §3.1. The 2026-10-10 record quoted it as §2 of the September 29 Terms, and the design's question cites that record.

**Open:** OpenAI's own classification. A written answer to question 1 below would settle it.

**A2. Does limiting the helper to Relmio topics matter?**

**Provisional: it matters, though no source calls it required or recommended.** The Terms bar "unrelated requests" (§3.1, quoted in A1). The fixed instruction to answer only Relmio setup questions (design line 378) is what keeps the free-text box from serving them. It is a soft control, because a model can still answer off topic. The structural limits carry more weight: no conversation history (design line 752), no tools (line 753), a 1,000-character question, per-question review, 20 answers per session and 10 sends per 15 minutes (lines 451-459), and a send route that accepts only an `askId` (line 540). Keep all of them. Conversation history, caller-supplied instructions, a CLI or an MCP route would move Ask toward general-purpose access and would need a new check.

**A3. Is this "powering the app's own features" under the Usage Policies?**

**Provisional.** Prior review applies to services that let third parties access models directly. Integration that powers an app's own features does not trigger it by itself. Ask Relmio wraps every question in Relmio's fixed instructions and guides, and the person asking is the account holder. That supports the narrower claim that Ask needs no prior review merely because it uses a model. It does not settle how OpenAI views the n8n endpoint.

- "If you operate a model-access intermediary platform or other service that enables third parties to directly access OpenAI models, you must obtain our prior review and approval. This requirement does not apply solely because an application integrates OpenAI models to power its features or functionality." ([Usage Policies](https://openai.com/policies/usage-policies/), effective November 20, 2026, fetched 2026-12-11)

**A4. Do the open-source registration pages limit which features plan tokens may power?**

**Confirmed: no feature limit was found beyond scope and technical limits.** The pages cover open-source, locally hosted apps, send paid or remotely hosted apps to an interest form, and set request limits in Preview limitations. They name no allowed or banned feature types. The Terms add "No charge"; Relmio and Ask Relmio are free.

- "These docs explain ChatGPT plan usage for open-source and locally hosted apps. If you’re interested in offering it in a paid or remotely hosted app, complete the interest form." ([OSS overview](https://developers.openai.com/siwc/token-sharing-open-source.md), no date shown, fetched 2026-12-11)
- "No charge. Users must be able to use their ChatGPT plan through SIWC without paying you or upgrading to a paid version of your application." ([SIWC Terms §3.1](https://openai.com/policies/sign-in-with-chatgpt-terms/), effective November 4, 2026, fetched 2026-12-11)

**A5. Does the preview accept this exact request, and are there size limits?**

**Confirmed against the documentation; capability is Open until a live request.** Every field in the design is documented, and every field it leaves out is either optional or must be omitted. `reasoning` is optional and not on the unsupported list, so leaving it out is allowed. The Responses reference sets no character limit on `instructions` or on a message's `input_text`. Its 10,485,760-character limit applies to function call output. The documented ceiling is the model's context window. SIWC requires omitting `truncation`, so its default applies and oversized input fails with HTTP 400. The design caps the request at 24 KiB (design line 454) [INFERENCE: per-model context windows for plan accounts are not listed on SIWC pages, but 24 KiB is small for any current model].

- "Set `store: false` and `stream: true`. Send `input` as an array containing the context needed for each request. Use `instructions` or developer messages; explicit `{type: "message", role: "system"}` items are rejected." ([Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md), no date shown, fetched 2026-12-11)
- "Omit `background`, `conversation`, `max_output_tokens`, `max_tool_calls`, `metadata`, `moderation`, `multi_agent`, `prompt`, `prompt_cache_retention`, `safety_identifier`, `temperature`, `top_logprobs`, `top_p`, `truncation`, and `user`." (same page)
- "Treat inference as successful only after receiving `response.completed`." ([Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md), no date shown, fetched 2026-12-11)
- "`disabled` (default): If the input size will exceed the context window size for a model, the request will fail with a 400 error." ([Responses create reference](https://developers.openai.com/api/reference/resources/responses/methods/create.md), `truncation`, no date shown, fetched 2026-12-11)

**Observed:** the model check already sends `instructions`, one user `input_text`, `stream: true` and `store: false` (`src/services/model-discovery.mjs:691-700`). The 2026-10-10 record logged one completed live text request through the production lease gate. It did not record the body shape.

**A6. Is the existing first-use acknowledgment enough, and are the labels required?**

**Confirmed for the UI guidelines; Provisional for the privacy notice.** The guidelines want the welcome modal once, at the first sign-in with plan use, and never again. Relmio already shows "You're using your ChatGPT plan" with Got it once per registration (`src/ui/index.html:255-259`; `src/ui/local.html:501-505`), and Ask Relmio refuses until it is acknowledged (`src/web/server.js:383-386`). The guidelines do not ask for a second plan notice per feature. They do require "Using ChatGPT plan" with a Manage usage link near the composer or model selector, which design line 432 provides. The existing notice says nothing about sending typed questions and setup facts. The first-send block is therefore still needed as the privacy notice before processing that Terms §2.3 asks for (see E17).

- "Show a welcome modal only the first time a user signs in to your app with ChatGPT plan usage enabled. Do not show it again on later sign-ins." ([UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines), no date shown, fetched 2026-12-11)
- "When requests use the user's ChatGPT plan, display Using ChatGPT plan near the composer or model selector. Include a Manage usage link to ChatGPT usage settings, where users can review usage and adjust limits." (same page)
- "When your app receives a usage-limit error, direct the user to ChatGPT usage settings. The limit may apply to their ChatGPT plan or specifically to your app." Then: "Make Manage usage the primary action." (same page)
- "Keep the ChatGPT identity visible in the compact version, and preserve the same action hierarchy in both." (same page)

**A7. Do helper requests count against plan limits and an app limit?**

**Confirmed.** Plan requests use the plan's included usage, then credits only if the person allowed apps to use them. They count toward overall plan limits and any weekly limit set for the app. An app limit is a cap, not extra usage. For Plus, the five-hour limit is shared across all apps. ChatGPT's usage page does not show individual actions, so Ask questions and other Relmio plan use from the same connection show up together [INFERENCE: limits are tracked per issued client].

- "When you turn this on, eligible AI requests use the included ChatGPT Work and Codex allowance or applicable credits available under your plan. You can manage app limits and review app usage in ChatGPT settings." ([Using your ChatGPT plan](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites), Updated: 15 hours ago, fetched 2026-12-11)
- "On a personal plan, an app or site can also use available ChatGPT credits after you reach your plan limits if you’ve explicitly allowed apps to use credits." (same page)
- "An app’s weekly usage limit controls the percentage of your overall weekly ChatGPT usage that app can consume. The app can reach its limit while you still have ChatGPT usage remaining." (same page)
- "Usage settings do not show details about your actions in the app." (same page)
- "App usage counts toward your existing plan limits. Connecting an app does not add a new allowance, and the app may have its own fees." ([SIWC partner and OSS directory](https://learn.chatgpt.com/docs/sign-in-with-chatgpt.md), no date shown, fetched 2026-12-11)
- "For ChatGPT Plus users, the five-hour usage limit is shared across all apps where they use their ChatGPT plan, including private and open-source clients." ([Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions.md), no date shown, fetched 2026-12-11)

**Provisional for the design wording.** "Each answer uses some of that plan's usage." (design line 436) is true but leaves out the app limit and credits. Required change C1 replaces it.

### B. What is sent and kept

**B8. What does OpenAI collect and keep for SIWC requests, and does `store: false` change anything?**

**Confirmed in parts; Open on which rules apply to SIWC plan requests.** The Help Center lists what OpenAI processes during sign-in. The Privacy Policy treats prompts as Content and collects log data such as IP address, but excludes content processed for API customers. The Platform data controls keep abuse monitoring logs for API usage up to 30 days by default. Only approved Zero Data Retention or Modified Abuse Monitoring removes content from those logs. `store: false` turns off only the stored response kept for retrieval. The Platform rules are written for API organizations, and no page says they cover a consumer plan grant used through SIWC.

- "When you use Sign in with ChatGPT, OpenAI collects and processes information needed to authenticate you, apply organization settings, complete the authorization, and protect the sign-in flow." ([Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt), Updated: 9 days ago, fetched 2026-12-11)
- "This Privacy Policy does not apply to content that we process on behalf of customers of our business offerings, such as our API. Our use of that data is governed by our customer agreements covering access to and use of those offerings." ([Privacy Policy](https://openai.com/policies/privacy-policy/), Updated: July 30, 2026, fetched 2026-12-11; the same sentence is in the [Europe privacy policy](https://openai.com/policies/eu-privacy-policy/), Updated: August 24, 2026)
- "Log data includes your Internet Protocol address, browser type and settings, the date and time of your request, and how you interact with our Services." (Privacy Policy §1)
- "By default, abuse monitoring logs are generated for all API feature usage and retained for up to 30 days, unless longer retention is required by law, or is reasonably necessary to protect our services or any third party from harm." ([Platform data controls](https://developers.openai.com/api/docs/guides/your-data.md), no date shown, fetched 2026-12-11)
- "Currently, these controls are subject to prior approval by OpenAI and acceptance of additional requirements." (same page, on Zero Data Retention and Modified Abuse Monitoring)
- "Whether to store the generated model response for later retrieval via API." and "If set to true, response data will be stored for at least 30 days, subject to the data retention exceptions." ([Responses create reference](https://developers.openai.com/api/reference/resources/responses/methods/create.md), `store`, fetched 2026-12-11)

The design's premise holds in substance. The page never says "`store: false` is not Zero Data Retention", but it makes ZDR a separately approved control and keeps abuse logs whatever `store` is set to. Whether those controls apply to a consumer plan grant remains Open.

**B9. Can SIWC request content be used for training, and which setting governs it?**

**Open.** The training article covers ChatGPT conversations and Codex tasks on individual plans, and says API content is not used by default. Neither it nor the Data controls article mentions requests that other apps make with your ChatGPT plan. The notice must not say "not used for training", must not say "your ChatGPT setting controls this", and must not call `store: false` zero retention. It can say Relmio cannot confirm how OpenAI uses these requests, and link OpenAI's privacy policy.

- "When you use our services for individuals (Free, Plus, Pro), we may use your content to train our models." ([How your data is used to improve model performance](https://help.openai.com/en/articles/5722486-how-your-data-is-used-to-improve-model-performance), Updated: 6 days ago, fetched 2026-12-11)
- "Either option is sufficient for ChatGPT conversations and Codex tasks." (same page)
- "By default, we don’t use inputs or outputs from ChatGPT Business, ChatGPT Enterprise, ChatGPT Edu, or our API to improve our models." (same page)
- "For a limited subset of API customers who do not have modified retention enabled and are not managed by our sales team, we may use API content to train safety classifiers and conduct safety evaluations that help detect and prevent abuse." (same page)
- "Data controls let you choose whether your conversations help train OpenAI models." ([Data controls in ChatGPT](https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt), Updated: 2 days ago, fetched 2026-12-11)
- "Your data is your data. As of March 1, 2023, data sent to the OpenAI API is not used to train or improve OpenAI models (unless you explicitly opt in to share data with us)." ([Platform data controls](https://developers.openai.com/api/docs/guides/your-data.md), fetched 2026-12-11)

What would settle it: an OpenAI statement naming the control for SIWC plan requests (question 2 below).

**B10. Does the Privacy Policy name other recipients for content sent through a connected app?**

**Confirmed: it names categories, not a SIWC-specific recipient.** Section 3 lists vendors and service providers, business-transfer counterparties, government authorities or other third parties under law, affiliates, business account administrators, linked parents or guardians, and parties the user chooses to share with. Service Terms §15 says what a user shares with the connected service follows that service's terms. For Ask Relmio that service is the local wizard; no Relmio server receives anything (design lines 7, 52-68). **Open:** whether OpenAI handles SIWC plan content under the Privacy Policy or under API customer terms (see B8).

- "If you are a user connecting your account to a service using SIWC, you agree to share information necessary to authenticate you (including name, email, and/or profile photo) and, where relevant, your ChatGPT usage. The information you share with another service will be subject to that service’s terms, policies, and configuration." ([Service Terms §15](https://openai.com/policies/service-terms/), Updated: November 13, 2026, fetched 2026-12-11)
- Section 3 headings of the [Privacy Policy](https://openai.com/policies/privacy-policy/) (Updated: July 30, 2026, fetched 2026-12-11): "Vendors, Service Providers, and Marketing Partners", "Business Transfers", "Government Authorities or Other Third Parties", "Affiliates", "Business Account Administrators", "Parent or Guardian of a Teen", "Other Users and Third Parties You Interact or Share Information With".

**B11. Is any user identifier, originator header or client header expected or forbidden?**

**Confirmed: `user` and `safety_identifier` must be left out.** They are on the Preview limitations list quoted in A5. Relmio's sidecar already refuses both (`src/gateway/openai-oauth-sidecar.mjs:22`), and the design sends neither. **Open:** no originator or client header is documented for direct HTTP Responses calls. The only documented attribution field is Codex app-server's `clientInfo.name`. **Observed:** the catalog read sends `client_version=<pinned Codex CLI version>` (`src/gateway/openai-oauth-sidecar.mjs:1085-1088`), which the SIWC model-list example does not show.

- "`name`: A stable identifier for your app, such as `my_app`. Codex uses this as the request originator for attribution." ([SIWC full export, Codex app-server](https://developers.openai.com/siwc/llms-full.txt), no date shown, fetched 2026-12-11)

### C. Scopes and tokens

**C12. Is the existing scope right and sufficient for requests the app starts itself?**

**Confirmed.** The documented plan scopes are exactly what Relmio requests, for resource `https://api.openai.com/v1`. No SIWC page defines a narrower or feature-specific scope, and none treats requests the app composes differently from requests a person types. **Observed:** Relmio enables plan use only when the token response grants the scope (`src/services/siwc-session.mjs:591-592`).

- "Identity scopes: `openid profile email`. ChatGPT plan usage scopes: `offline_access resource.invoke chatgpt.tokens.use.direct`." ([Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md), `scope` row, no date shown, fetched 2026-12-11)
- "In addition to identity scopes, your open-source app can request permission to use the user’s ChatGPT plan for eligible Responses API requests. This does not grant access to their ChatGPT conversations or other account context." ([OSS overview](https://developers.openai.com/siwc/token-sharing-open-source.md), fetched 2026-12-11)

**C13. Is a catalog read when the panel opens, before Ask consent, acceptable?**

**Confirmed as a documented step; Open on usage.** The docs tell apps to read the account's catalog with the same token before showing a model picker. The wizard already does this for model choice under the same account checks (`src/web/server.js:3884-3906`). No page says a catalog read uses plan usage. The read sends the bearer and `client_version` to OpenAI, and the lease may first renew the token at `auth.openai.com`. The docs must say that opening Ask reads the model list (required change D1).

- "Before showing a model picker, request the selected ChatGPT account’s model catalog with the same access token you will use for inference" ([Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md), fetched 2026-12-11)

**C14. Is a second registration on this computer after a transfer within the documented model? Is there a limit on connections?**

**Confirmed: the documented model is one issued client per user and workspace, shared by several hosts. Observed: Relmio's flow would create a second client instead. Open: whether that is acceptable, and any connection limit.**

The docs describe a laptop and a self-hosted VM sharing one issued `client_id`, each with its own host ID. Signing in again to the same account on the same host reuses the saved client, and `dynamic_agent_client` is for a new or different account. Relmio cannot reauthorize a transferred registration on this computer: `startOAuthLogin` refuses when `handoff.state` is not `owned` (`src/services/oauth.js:68-71`). Continue with ChatGPT starts a fresh dynamic registration with `agent_name_hint` `Relmio` and this computer's host ID (`src/ui/siwc-controls.js:304`; `src/services/oauth.js:207-211`). If OpenAI issues a new client, the person gets a second Login connection with its own app limit [INFERENCE from the per-client limits above]. Terms §3.1 bars enabling "splitting usage" or "bypassing usage limits". Whether a second client for the same account falls under that is not stated. No page states a limit on connections per account.

- "A single client can have multiple hosts for the same user and workspace. For example, the same user’s laptop and self-hosted VM can use one issued `client_id` for that workspace to share ChatGPT plan usage settings and limits, while each has its own host ID." ([OSS overview](https://developers.openai.com/siwc/token-sharing-open-source.md), fetched 2026-12-11)
- "When signing in again to the same account on the same host, reuse the registration’s issued `client_id` and stable `ext_agent_host_id`. Signing out or switching back to a saved ChatGPT account does not create a new client." ([Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions.md), fetched 2026-12-11)
- "For a new ChatGPT account, send `client_id=dynamic_agent_client`." ([Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md), fetched 2026-12-11)
- "This procedure transfers an existing credential session. Host-specific usage attribution and revocation of ChatGPT plan access for transferred sessions are not yet available." ([Self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms.md), fetched 2026-12-11)
- "Creating multiple accounts, splitting usage, rotating accounts, or otherwise bypassing usage limits." (listed under "You must not enable or encourage", [SIWC Terms §3.1](https://openai.com/policies/sign-in-with-chatgpt-terms/), fetched 2026-12-11)

### D. How this differs from the reviewed n8n use

**D15. Does an official source recognise the difference from the n8n endpoint?**

**Open.** The Terms draw the line in words: plan use for "the application they connected" is allowed, and "general-purpose API access for other tools or unrelated requests" is not (§3.1, quoted in A1). The account holder starts Ask Relmio in Relmio's own UI, the prompt is Relmio's, and no other tool gets a model route through it. The n8n endpoint accepts requests another tool composes. On the text, Ask sits more clearly on the allowed side [Provisional]. No source classifies either one, and this check infers no approval from the difference. Question 1 below would settle it.

**D16. Do interactive helper requests need background-use consent?**

**Confirmed: no, as designed.** Express consent is needed before background use. Each Ask request follows the person's own Review and Send presses. The design never retries by itself, and nothing runs without the panel (design lines 332-334, 540). The per-session consent is a Relmio control on top.

- "User authorization. Requests must be for the authenticated user and arise from their activity or expressly authorized automations or background processes. Obtain express consent before background use. Another user’s activity must not trigger requests to the authenticated user’s account." ([SIWC Terms §3.1](https://openai.com/policies/sign-in-with-chatgpt-terms/), fetched 2026-12-11)

The last sentence matters because the persistent dashboard can stay open for days with consent "until Relmio closes". Required change C3 adds a line saying only the account holder should ask.

### E. Disclosures

**E17. What must the privacy disclosure say before first use?**

**Confirmed obligations; Open on legal adequacy.** The Terms require a legally adequate privacy notice before processing, data limited to what is reasonably necessary, and the needed disclosures, controls and consents, including revocation. They do not list the content, and "legally adequate" depends on law this check cannot judge. From the sources and the design, the panel notice and the docs should cover:

- What is sent: the question after redaction, setup facts, Help text, guide excerpts and Relmio's instructions. Opening Ask also reads the account's model list.
- Where it goes: OpenAI, under the selected ChatGPT account.
- Cost: plan limits, the Relmio app limit, and credits if allowed.
- What Relmio keeps: nothing on disk, and no logs of questions or answers.
- OpenAI's side: OpenAI's privacy policy covers OpenAI's handling, and Relmio cannot confirm retention or training.
- Use: only the account holder should ask. Answers are written by an AI model and can be wrong.
- Controls: Turn off, pausing plan use or signing out in Relmio, and Disconnect in ChatGPT.

The design's slice 4 updates `docs/security.md`. It does not update `README.md`, `npm/README.md` or `docs/faq.md`, which carry the current SIWC disclosures (`README.md:177-192`; `docs/faq.md:174-185`).

- "You also agree to only process personal data (i) in accordance with applicable privacy laws, (ii) as authorized by your users, and (iii) in accordance with a legally adequate privacy notice that is presented to users before processing their data. You may not collect personal data beyond what is reasonably necessary to provide the SIWC functionality and power your app. You further agree to provide users with any necessary disclosures or controls, and obtain any necessary consents." ([SIWC Terms §2.3](https://openai.com/policies/sign-in-with-chatgpt-terms/), fetched 2026-12-11)
- "You are responsible for: (a) providing all necessary transparency, disclosures, and other information; (b) appropriate controls, including agreement and revocation; and (c) any necessary agreements or consents relevant to SIWC." (same page, §2.4)
- "Represent that Output was human-generated when it was not." (under "What you cannot do", [Terms of Use](https://openai.com/policies/terms-of-use/), effective January 1, 2026, fetched 2026-12-11; the [Europe Terms of Use](https://openai.com/policies/eu-terms-of-use/), Updated: January 16, 2026, have the same rule)

**E18. Does disconnecting under Login connections stop helper requests? How should Turn off differ in the copy?**

**Confirmed: Disconnect is the OpenAI-side control, and OpenAI does not tell the app.** The Help Center says to disconnect when you no longer want the app to use your plan. Signing out of the app alone does not stop authorized plan use. The app finds out when a request or refresh fails. Active sessions does not manage SIWC connections. **Open:** whether an unexpired access token, valid for up to one hour, stops working at once, and whether a second Relmio connection would need its own Disconnect.

For the copy: Turn off is local. It stops Ask from sending in this run and leaves the ChatGPT connection, plan permission and other Relmio plan use alone. Disconnect ends the connection's plan use at OpenAI. After a 401, the text should not push someone who disconnected on purpose to reconnect. See required changes C5 and C6.

- "If Disconnect is available, follow the steps above when you no longer want the app to use your basic account info or ChatGPT plan. The app may keep you signed in until you sign out there." ([Using your ChatGPT plan](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites), Updated: 15 hours ago, fetched 2026-12-11)
- "Signing out of the app ends your session there, but does not disconnect it from ChatGPT or stop its authorized use of your plan." (same page)
- "If you disconnected the app intentionally, don’t follow its connection flow unless you want to restore the connection." (same page)
- "OpenAI does not currently notify your tool when a user disconnects the app in ChatGPT settings. When a request or refresh confirms the disconnection, stop using the invalid token set and ask the user to sign in again." ([Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery.md), fetched 2026-12-11)
- "Active sessions does not show or manage:" followed by "Sign in with ChatGPT sessions used only for third-party services." ([Managing active sessions in ChatGPT](https://help.openai.com/en/articles/20001257-managing-active-sessions-in-chatgpt), Updated: 13 hours ago, fetched 2026-12-11)
- "Access tokens are valid for one hour (`expires_in: 3600`)." ([SIWC full export, Token reference](https://developers.openai.com/siwc/llms-full.txt), fetched 2026-12-11)

## The four points weighed

### 1. Connected application or general-purpose access

**Provisional: within the connected application, as designed.** In favour: the Terms preamble and §2.2 describe plan use that powers features in the app. The wizard created the registration. Each request comes from the account holder's own action on their own computer, under Relmio's instructions. The send route accepts only an `askId` for bytes the server built (design line 540), so no caller can pass instructions or a raw body. There is no history, the session cap is 20 and the route limit is 10 per 15 minutes. This holds on every wizard page, including the Claude and SuperGrok pages, while the questions stay about Relmio setup.

Remaining risk: the topic limit lives in the prompt, so off-topic answers can happen. The routes are loopback HTTP behind the per-run session token, so any local program holding that token could script them. That is the same boundary as the rest of the wizard. Ask Relmio's standing says nothing about the n8n endpoint. Keep Ask free of history, caller-supplied instructions or parameters, and any documented integration route. Adding one needs a new check.

### 2. The A5 request shape

**Confirmed against the preview documentation.** Every field sent is documented, every forbidden field is absent, and `reasoning` is optional. No size limit applies short of the context window, and oversized input fails with 400. **Open until the live test:** whether the selected model completes for a given account.

### 3. The notice at the point of use

Required content, drawn from the Terms, the Help Center and the UI guidelines:

- Plan and cost: which ChatGPT plan is used; answers count toward plan limits and any limit set for Relmio; credits can be used after the plan limit if allowed.
- Data: what goes to OpenAI; Relmio saves nothing to disk; OpenAI's privacy policy covers OpenAI's handling; Relmio cannot confirm whether OpenAI keeps or trains on these requests.
- Use: only the account holder asks; answers are written by an OpenAI model, can be wrong and are not approval.
- Controls: Turn off is local; Disconnect in ChatGPT is the OpenAI-side control.

Required SIWC labels:

- "Using ChatGPT plan" with a Manage usage link to `https://chatgpt.com/settings/usage` beside the composer or model select. This is already in the design.
- In the usage-limit state, Manage usage as the primary action, with ChatGPT named.
- "Continue with ChatGPT" only where an action starts sign-in.

Do not show the "You're using your ChatGPT plan" modal again for Ask.

### 4. A second registration after a VPS transfer

**Not the documented model, as Relmio would do it.** The docs describe one issued client shared by the laptop and the VM, each with its own host ID. Relmio would instead register a second client for the same account on the same host, because it cannot reauthorize the transferred client here. **Open:** whether OpenAI accepts that, and whether it counts as splitting usage.

Until OpenAI answers, take the alternative in owner decision 4: once the selected sign-in has moved, Ask stays unavailable on this computer and suggests no other sign-in. The documented route, reauthorizing the same client with this computer's host ID, would need changes to `src/services/siwc-session.mjs`. That is an attested runtime file the design leaves alone, so the route belongs in a later change with its own check.

## Data handling and receiving parties

| Boundary | Reads, stores, transmits and logs | Evidence |
| --- | --- | --- |
| Account and lease | Reads the selected registration's state: verified, connected, owned here, plan granted and on, notice acknowledged. At send, leases the access token with at least 180 seconds left. If less is left, the existing code renews it first. | Design lines 63, 540; `src/web/server.js:376-397`; `src/services/siwc-session.mjs:733-796` |
| Catalog | Reads the account's model list to confirm the chosen model is still listed. Kept 5 minutes in memory. | Design lines 64, 540, 561; `src/gateway/openai-oauth-sidecar.mjs:1085-1088` |
| Content | Reads the typed question and the page, step and error enums from the browser. Also coarse server, discovery and local facts already in wizard memory, the packaged guides (once per process), and the bundled Help entry and step tips. | Design lines 44, 107-116, 120-181, 353-357, 509-536 |
| Values read only to remove them | SSH host, port, username and fingerprints; container, project and network names; registration IDs and generations; account email and label; home folder; storage root. Never sent. | Design lines 257-271, 277 |
| Stores | Nothing new on disk. In memory only: consent `{ noticeVersion, registrationId }`, the answer count, up to 4 pending reviews (request bytes, sources, registration ID) for 5 minutes, the abort controller, the catalog cache, local notes and the guide index. The page keeps answers and the draft until reload or Turn off. A lease renewal saves the rotated token record, as it does today. | Design lines 455, 538, 561-562, 588; `src/services/siwc-session.mjs:754-794` |
| Browser to wizard, 127.0.0.1 | Question, page, step, error fields, model slug, `askId`, consent version. Session-token and same-origin checks apply. | Design lines 493-496, 509-540 |
| Wizard to browser | The question as sent, removal counts, summary lines, sources, the exact request bytes, `askId` and expiry; then the answer, held and shortened flags, sources, used count and cap. No token, email, label or registration ID. | Design lines 500-548 |
| Wizard to OpenAI Responses | `POST https://api.openai.com/v1/responses` with `Authorization: Bearer <access token>` and the exact reviewed body: `model`; `instructions` (fixed rules, setup facts JSON, Help entry, step tips, up to 8 guide excerpts); one user `input_text` with the redacted question; `store: false`; `stream: true`. At most 24 KiB. OpenAI also receives connection data such as the IP address. | Design lines 65, 236-248, 373-391, 454, 540; Privacy Policy §1 |
| Wizard to OpenAI models | `GET https://api.openai.com/v1/models?client_version=<pinned Codex CLI version>` with the bearer. | `src/gateway/openai-oauth-sidecar.mjs:1085-1088` |
| Wizard to OpenAI auth | Only when the token is near expiry: `GET https://auth.openai.com/.well-known/openid-configuration`, then a refresh `POST` with the refresh token, issued client ID and resource. | `src/services/siwc-session.mjs:625,754-794` |
| OpenAI to wizard | Server-sent events (text deltas, final text, completion status and token counts, failure and error events) and the model catalog. | Design lines 66, 546-547 |
| Logs | No question or answer is logged, and `src/web/server.js` has no console or stderr calls. Errors reach the browser in bounded form through `safeFailure`. The leased token is replaced with `[redacted]` in answer and error text. | Design lines 404, 495, 562; `src/web/server.js:1550-1608` |
| OAuth scopes | `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, resource `https://api.openai.com/v1`. No new scope. Plan use needs `chatgpt.tokens.use.direct` in the token response. | `src/services/oauth.js:10-11,206-213`; `src/services/siwc-session.mjs:591-592,607` |
| Receiving parties | This computer's wizard process and browser tab, and OpenAI at `api.openai.com` and `auth.openai.com`. OpenAI's policies name possible onward recipients by category: vendors and service providers, affiliates, government authorities or other third parties under law, transaction counterparties, business account administrators, and linked parents or guardians. These are categories, not evidence that any of them received a request. No Relmio server, GitHub, npm, n8n, Docker daemon or VPS receives Ask data. | Privacy Policy §3; design lines 7, 52-68 |

## Mismatches between sources and the design or disclosures

1. The usage-limit text (design line 469) says "Your ChatGPT plan's usage limit stopped this question." Errors and recovery says an app-specific limit can also apply, and warns against assuming the plan is empty. The UI guidelines make Manage usage the primary action, while the design offers only a link.
2. The cost sentence (design line 436) leaves out the app limit and credits that the Help Center describes.
3. The transferred-account hand-off (design lines 472, 607, 741) sends people to a new dynamic registration on the same host. The documented model reuses one issued client across hosts, and reuses the saved client when signing in again on the same host.
4. The footer (design line 439) says answers "come from Relmio's guides". An OpenAI model writes them from those guides. The Terms of Use bar presenting output as human-generated, and SIWC Terms §4 bars misleading interactions, so the footer should name the model.
5. The intro (design line 431) says Relmio "sends your question". The request also carries setup facts, Help text and guide excerpts (design lines 236-248), and §2.4 asks for the necessary transparency.
6. Slice 4 (design line 730) updates `docs/security.md`, `docs/architecture.md`, `SPEC.md` and the changelog. It leaves out `README.md`, `npm/README.md` and `docs/faq.md`, which hold the current SIWC disclosures.
7. `docs/security.md:178-179` says the guide "sends nothing else". Once Ask Relmio sits in the same dock, that sentence must be limited to bundled Help. The design already plans the same fix for `DESIGN.md:393-394`, `docs/getting-started.md:139-143` and the About text at `src/ui/guide-dock.js:734`.
8. The design's section 10 data statement (design line 678) leaves out `auth.openai.com`, which the lease contacts when the token is near expiry (design line 63).
9. Question A1 cites the connected-application rule through the 2026-10-10 record, as §2 of the September 29 Terms. The current Terms, effective November 4, 2026, put it in §3.1.
10. The 401 text (design line 470) tells the person to sign in again. The Help Center advises against reconnecting after an intentional disconnect.
11. The catalog read's `client_version` parameter (`src/gateway/openai-oauth-sidecar.mjs:1087`) is not in the SIWC model-list example. This is Observed and is not a conflict.

## Recommendation by slice

| Slice | Sends to OpenAI | Recommendation |
| --- | --- | --- |
| 0. This source check | No | Done. Needs the owner's sign-off. |
| 1. Context, redaction, output check and request builder | No | Go now. |
| 2. Guide retrieval | No | Go now. |
| 3. Review without sending | No | Go now. Prepare must stay free of lease and network calls, as designed (design line 728). |
| 4. Send | Yes | Go with changes: apply C1 to C9 and D1, get the owner's sign-off, then run the owner's live question. |
| 5. Dock UI | Yes, through slice 4 | Go with changes, after slice 4, using the same copy. |
| Second sign-in after a VPS transfer | Would create a new grant | No-go until OpenAI answers question 3. |

### Required changes before slice 4 ships

Copy (design section 7):

- C1. Cost (design line 436). Replace "Each answer uses some of that plan's usage." with: "Each answer counts toward this account's ChatGPT plan limits and any limit you set for Relmio in ChatGPT. If you allowed apps to use credits in ChatGPT, credits can be used after the plan limit." The second sentence repeats the existing plan notice (`src/ui/index.html:257`).
- C2. Intro (design line 431): "Ask about this setup. Relmio shows you what it will send. Then it sends your question and a short summary of this setup to OpenAI, using your ChatGPT plan."
- C3. First-send block (design line 436). After the cost sentence, add: "Relmio saves no questions or answers to disk. OpenAI's privacy policy covers what OpenAI keeps. Relmio cannot confirm how long OpenAI keeps these requests or whether OpenAI uses them to train models. Only the owner of this ChatGPT account should send questions." Add an "OpenAI privacy policy (opens in a new tab)" link to `https://openai.com/policies/privacy-policy/`. Keep the existing redaction and "only explains" sentences.
- C4. Footer (design line 439): "Experimental. An OpenAI model writes these answers from Relmio's guides. They can be wrong and are not approval from OpenAI or your hosting provider."
- C5. Turned off (design line 442): "Ask Relmio is off and sends nothing more. Your ChatGPT sign-in and Relmio's other plan use are unchanged. To end Relmio's access to your plan, disconnect Relmio under Login connections in ChatGPT settings."
- C6. Sign-in rejected (design line 470, and the `reauthorize` status at line 606): "OpenAI no longer accepts this sign-in. It may have expired, or Relmio was disconnected in ChatGPT. To keep using it, choose Sign in again in Setup."
- C7. Usage limit (design line 469): "A ChatGPT usage limit stopped this question. It may be your plan's limit or the limit you set for Relmio. Manage usage shows which one applies and when it resets." Show Manage usage as the primary button, opening `https://chatgpt.com/settings/usage` in a new tab, and keep "ChatGPT" in the message.

Limits:

- C8. When `subscription_sharing_usage_limit_exceeded` arrives as HTTP 429 or inside `response.failed`, stop offering Send for the rest of the session until the person chooses Try again, and never retry on Ask's own. Errors and recovery: "Pause new requests that use the user’s ChatGPT plan and link to ChatGPT settings → Usage." The Help Center: "Signing in again or repeatedly retrying does not restore your usage."

Transferred account:

- C9. Replace the hand-off at design lines 472 and 607, and take the alternative in owner decision 4 (line 741). Text: "Your selected ChatGPT sign-in now belongs to your server, so Ask Relmio cannot use it on this computer. Help and the guides still work." Hand off to Help, not to `[data-siwc=new]`. The `docs/troubleshooting.md` row planned in slice 5 ("sign-in moved to your server") should say the same.

Request shape: no change. Keep exactly the five keys. Never add a field from the unsupported list, tools, `previous_response_id` or caller-supplied instructions. The exact-keys test in design section 11 already enforces this. The copy above needs a new `ASK_NOTICE_VERSION`, and so does any later change to `ASK_INSTRUCTIONS`, the context schema or the request shape, along with a new dated check (design line 678).

Docs:

- D1. Before slice 4 ships:
  - Add the Ask Relmio section to `docs/security.md`, covering the E17 list, including that opening Ask reads the model list.
  - Reword `docs/security.md:178-179` so it covers bundled Help only and points to the new section.
  - Add a short Ask paragraph, linking that section, next to the SIWC text in `README.md`, `npm/README.md` and `docs/faq.md`.

### Recommended, not blocking

- Map `subscription_sharing_usage_unavailable` (503) to "OpenAI could not check your ChatGPT usage. This does not mean you reached a limit. Try again later." The design's generic 5xx text says the answer "stopped", which is wrong before a stream opens.
- Map `subscription_sharing_user_not_eligible` (403), and a direct-admission 403, to messages that do not invite a retry. Errors and recovery says "do not repeat the same request or loop through OAuth."
- Keep OpenAI's request ID in the bounded error when one is returned, so the person can report it. Errors and recovery says to preserve the request ID.
- Load the model list only when the Ask view opens with a ready account.
- Say in Plan and usage that Ask questions are not counted there (design line 757).
- Leave the provider-policy table at `docs/security.md:831-833` out of the retrieval index. Instruction rule 5 (design line 387) and the footer already guard against approval claims, and that table is the excerpt most likely to be restated as policy.

## Questions for OpenAI

The fetched pages document no channel for open-source developers. The Help Center points commercial partners to the [interest form](https://openai.com/form/sign-in-with-chatgpt-interest/) and users to [OpenAI Support](https://help.openai.com/articles/6614161). The legal adequacy of the privacy notice is a question for counsel, not OpenAI. Whether a model completes the request is settled by the live test.

1. Classification (A1, A2, A3, D15). "Relmio is an open-source setup wizard that runs on the user's own computer and registers through SIWC dynamic registration as 'Relmio'. We plan an optional helper inside the wizard, 'Ask Relmio'. The signed-in account holder types a question about setting up Relmio, reviews the exact request and presses Send. The wizard then makes one POST /v1/responses call with that account's SIWC access token. The request holds Relmio's fixed instructions, which limit answers to Relmio setup, a summary of the user's setup, excerpts from Relmio's own documentation, and the question with secrets removed. It sets store: false and stream: true, uses no tools and keeps no conversation history. No other program can use this route to reach a model, and a user can send at most 20 questions per run. Is this use of the plan 'only for the application they connected' under SIWC Terms §3.1? Is it an app integrating models 'to power its features or functionality' under the Usage Policies, so that no prior review applies?"
2. Retention and training (B8, B9, B10). "For Responses API requests made with a SIWC plan access token and store: false, which retention applies, including abuse monitoring logs? Which control decides whether OpenAI may use the content to train models: the user's ChatGPT 'Improve the model for everyone' setting, the API default, or another rule? Does the Privacy Policy or the API customer terms govern this content?"
3. Second registration (C14). "An open-source app transfers a SIWC credential session from the user's computer to the user's own VM, as the Self-hosted VMs guide describes. Afterwards, may the app on the original computer start a new dynamic registration (client_id=dynamic_agent_client) for the same ChatGPT account and workspace, which creates a second issued client and Login connection? Or should it reauthorize the existing issued client with that computer's own ext_agent_host_id? Does a second issued client get its own app usage limit, and is there a limit on connections per account?"
4. Disconnect timing (E18). "When a user selects Disconnect for an app under Login connections, does OpenAI reject that app's unexpired access tokens at once, or only when the app next refreshes?"
5. Attribution and catalog (B11, C13). "For direct HTTP calls with a SIWC token, does OpenAI expect any header that identifies the calling app? Is the client_version query parameter on GET /v1/models supported for SIWC catalog reads, and do catalog reads count toward plan usage?"

## Remaining unknowns and acceptance boundary

- No live grant, request, token refresh, Disconnect or usage measurement was exercised.
- Ask Relmio is not built. These findings cover the design note and the code it reuses at 28c0f28; an implementation that drifts from either needs another check.
- The legal adequacy of the privacy notice is not established. This record is not legal advice. Regional terms, Business workspace policies and negotiated agreements may differ.
- The open items of the 2026-12-02 record stay open. Ask Relmio uses only a registration owned by this computer and needs no VPS token storage.
- Acceptance: slice 0 needs the owner's sign-off. Slice 4 is accepted only with the required changes, passing tests, and the owner's live question recorded without content (HTTP status, event count, `response.completed`, token counts), as in `docs/codex-chat-siwc-source-check-2026-10-10.md:20-26`.
- This check edited no files, opened no credential, and read only public pages and the read-only checkout.
