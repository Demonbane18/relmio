# OpenAI source check, 2026-12-22

Scope: published Relmio 0.25.1 (`28c0f28`) and the 0.25.2 candidate. This
record applies the December 22 public-source review to the flows in this
patch. It compares documentation, code and existing tests. The source review
used no credentials and made no live sign-in, inference, SSH or Docker checks.

## Decision

Keep identity, permission to spend the plan and individual request support
separate. The sources do not establish OpenAI approval, Terms compliance or
permission to operate a general-purpose gateway. The fixes below describe the
candidate, not a live provider test.

## Sources and dates

Public pages retrieved December 22, 2026. Dates below are as displayed, not
inferred publication dates. The canonical sign-in URL initially returned 403.
The [official redirect](https://help.openai.com/articles/20001410) returned
the full article.

| Source | Displayed date |
| --- | --- |
| [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt) | Updated 20 days ago |
| [Using your plan in other apps](https://help.openai.com/articles/20001542) | Updated 3 days ago |
| [Managing active sessions](https://help.openai.com/articles/20001257) | Updated 10 days ago |
| [Codex with ChatGPT](https://help.openai.com/articles/11369540), [usage limits](https://help.openai.com/articles/20001516) | Both updated 18 hours ago |
| [Bringing Chat and Work together](https://help.openai.com/articles/20001733) | Updated 4 days ago |
| [Model release notes](https://help.openai.com/articles/9624314) | Updated 9 days ago; December 11 and November 23 entries |
| [Images in ChatGPT](https://help.openai.com/articles/11084440) | Updated 2 days ago |
| [Training data use](https://help.openai.com/articles/5722486), [data controls](https://help.openai.com/articles/7730893) | Both updated 1 hour ago |
| [Sign in with ChatGPT (SIWC) cookbook](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt) | September 28, 2026 |
| [SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) | Effective November 4, 2026 |
| [Service Terms](https://openai.com/policies/service-terms/) | Updated December 14, 2026 |
| [Usage Policies](https://openai.com/policies/usage-policies/) | Effective December 17, 2026 |
| [Terms of Use](https://openai.com/policies/terms-of-use/), [Europe Terms](https://openai.com/policies/eu-terms-of-use/) | January 1 and January 16, 2026, respectively |
| [Services Agreement](https://openai.com/policies/services-agreement/) | Updated December 1, 2025; effective January 1, 2026 |
| [Privacy Policy](https://openai.com/policies/privacy-policy/), [Europe privacy policy](https://openai.com/policies/eu-privacy-policy/) | Updated December 10 and August 24, 2026, respectively |
| [Codex changelog](https://developers.openai.com/codex/changelog) | October 1, November 20, December 11, 15 and 17, 2026 entries |
| [API changelog](https://developers.openai.com/api/docs/changelog.md), [deprecations](https://developers.openai.com/api/docs/deprecations.md) | Individual dates below; no overall revision date |

No page revision date appeared on these technical sources:

- SIWC: [index](https://developers.openai.com/siwc/llms.txt), [full export](https://developers.openai.com/siwc/llms-full.txt), [quickstart](https://developers.openai.com/siwc/quickstart.md), [registration](https://developers.openai.com/siwc/request-client-id.md), [open-source flow](https://developers.openai.com/siwc/token-sharing-open-source.md), [sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md), [sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions.md), [tokens](https://developers.openai.com/siwc/token-sharing-open-source/token-reference.md), [VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms.md), [inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md), [preview limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md), [recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery.md), [App Server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server.md), [UI](https://developers.openai.com/siwc/ui-ux-guidelines.md), [security notifications](https://developers.openai.com/siwc/account-security-notification.md), [partner directory](https://learn.chatgpt.com/docs/sign-in-with-chatgpt.md).
- Codex: [authentication](https://developers.openai.com/codex/auth.md), [CLI](https://developers.openai.com/codex/cli.md), [CLI reference](https://developers.openai.com/codex/cli/reference), [models](https://developers.openai.com/codex/models.md), [App Server](https://developers.openai.com/codex/app-server.md), [configuration](https://developers.openai.com/codex/config-advanced.md), [images](https://developers.openai.com/codex/image-generation.md), [pricing](https://developers.openai.com/codex/pricing.md), [gateway catalog](https://learn.chatgpt.com/docs/enterprise/roll-out-a-gateway.md), [gateway compatibility](https://learn.chatgpt.com/docs/enterprise/gateway-compatibility.md).
- Platform: [authentication](https://developers.openai.com/api/reference/overview.md), [models](https://developers.openai.com/api/docs/models.md), [all models](https://developers.openai.com/api/docs/models/all.md), [model listing](https://developers.openai.com/api/reference/resources/models/methods/list.md), [GPT-5.6 Sol](https://developers.openai.com/api/docs/models/gpt-5.6-sol.md), [GPT-6 Astra](https://developers.openai.com/api/docs/models/gpt-6-astra.md), [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra.md), [GPT-Image-2](https://developers.openai.com/api/docs/models/gpt-image-2.md), [Responses](https://developers.openai.com/api/reference/resources/responses/methods/create.md), [streaming events](https://developers.openai.com/api/reference/resources/responses/streaming-events.md), [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create.md), [video](https://developers.openai.com/api/docs/guides/tools-video-understanding.md), [images](https://developers.openai.com/api/docs/guides/image-generation.md), [speech](https://developers.openai.com/api/docs/guides/text-to-speech.md), [rate limits](https://developers.openai.com/api/docs/guides/rate-limits.md), [data controls](https://developers.openai.com/api/docs/guides/your-data.md).

## What changed since December 11

- The identity article appears unchanged. The plan article now refers to the
  plan's included allowance and describes Business seats, workspace sharing
  and credit controls more explicitly.
- Service Terms §15 still incorporates the SIWC Terms. The December 17 Usage
  Policies added a cryptography restriction. The requirement for prior review
  and approval of services giving third parties direct model access dates to
  November 20. An app using models for its own features does not need review
  for that reason alone. The December 10 Privacy Policy was already noted in
  the December 12 follow-up.
- The API added GPT-6.3 Astra, audio input and video understanding December 11,
  GPT-Live-1.2 December 18 and GPT-6.2 Cyber for approved organizations
  December 21. These additions do not expand the SIWC preview. Codex 0.177.3
  added GPT-6.3 Astra to its bundled catalog December 11. Version 0.178.0
  changed eligible defaults December 15; 0.179.0 followed December 17.
- No material change was found in SIWC scopes, token lifetimes, preview limits,
  VM transfer instructions or SIWC Terms. Undated pages limit comparison.

## Check 1: identity sign-in

Identity sign-in can share name, email and an optional profile picture. It
alone does not release conversations, memory, files, tokens or billing details.
Relmio uses the combined open-source flow. `src/services/oauth.js` requests a
dynamic client with a host ID, loopback callback, fresh state, nonce and S256
PKCE. `src/services/siwc-session.mjs` verifies the issued client and subject.
Matching emails do not merge registrations. Relmio omits the returning
`id_token_hint`, so OpenAI can show an extra account selector.

Added December 23, 2026: a returning sign-in now sends the saved email as
`login_hint`. See the
[2026-12-23 record](openai-source-check-2026-12-23.md#what-the-sources-say-about-a-refresh).

## Check 2: separately approved permissions

Relmio requests `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`
for `https://api.openai.com/v1`. An ID token alone cannot authorize inference.
Relmio checks the returned plan grant and owning runtime. Background workflows
need separate consent. OpenAI describes one-hour access tokens and a new
30-day refresh token after each successful rotation. Relmio serializes refresh
and reports when it cannot confirm revocation.

Plus shares a five-hour allowance across apps. Pro has no five-hour allowance.
Weekly and app limits still apply. Personal credit use requires eligible
credits, opt-in and a 100% app limit. That limit alone does not opt in.
Business usage depends on seats, workspace caps and admin and credit permissions.
Automatic purchases can cost money. Platform API rate tiers are separate.

VPS sign-in replacement creates a new registration instead of reauthorizing
the existing VM client. Email comparison cannot distinguish workspaces and
grant settings do not carry over. SIWC Terms §1 restricts persistent remote
storage, while the VM guide describes protected transfer. Section 3.1 limits
use to the connected application and the user's own activity or authorized
automation on a runtime only they control. It excludes general-purpose access,
other users' requests and limit circumvention. These sources do not settle
whether persistent VPS storage or this n8n endpoint is permitted.

Added December 23, 2026: a refresh no longer creates a new registration. It
reuses the installed connection's client ID and host ID. Only a switch to
another account still uses the replacement. See the
[2026-12-23 record](openai-source-check-2026-12-23.md).

## Check 3: model, image and TTS capability

- `src/services/model-discovery.mjs` reads the account catalog in provider
  order. The n8n sidecar asks as the newest stable npm Codex release, never
  below 0.160.0. Local clients and the pre-install picker use the pin. OpenAI
  documents `client_version` for compatible gateways, not the public SIWC
  catalog's model-by-version mapping. The pin meets GPT-6.1 Terra's 0.159.0
  floor. No higher general minimum was found. A listing proves no entitlement.
- `src/gateway/openai-oauth-sidecar.mjs` sends supported text requests to
  `/v1/responses` with `store:false` and `stream:true`. Unlike 0.25.1, the
  candidate converts supported system messages to developer messages. The
  Chat Completions reference says developer messages replace system messages
  on current reasoning models. SIWC still excludes audio, video and hosted
  tool search. Relmio has no `/v1/audio/speech` route.
- Images use a separate Codex device client, not SIWC. The Free exclusion,
  average 3 to 5 times faster use of included limits and possible eligible
  credit spending describe built-in Codex images only. Relmio accepts only
  `gpt-image-2`. Its November 10 Platform deprecation and February 10, 2027
  scheduled shutdown do not establish a date or replacement for this backend.

## Data handling and receiving parties

For unchanged rows see [December 11](openai-source-check-2026-12-11.md#data-handling-and-receiving-parties)
and [December 2](openai-source-check-2026-12-02.md#data-handling-and-receiving-parties).

| Boundary | What Relmio reads, stores, transmits and logs |
| --- | --- |
| Browser and wizard | OpenAI receives the authorization fields and scopes above, then the code and verifier. The wizard reads discovery metadata and signing keys. It stores host, client, verified subject, the optional email claim, ID, access and refresh tokens, grants, expiry and consent in protected `registrations/<id>.json` under `N8N_OPENAI_OAUTH_HOME` or `~/.n8n-openai-oauth`. The browser gets filtered account details. |
| Transfer | The sender freezes the registration and sends it via confirmed SSH or local Docker stdin. It clears its tokens only after a matching receipt. The runtime stores them in `/docker/n8n-openai-oauth/siwc` or `siwc-store` and refreshes or revokes through `auth.openai.com`. Host and Docker administrators and readable backups are trust boundaries. |
| n8n | The sidecar receives a separate Relmio bearer. OpenAI gets the plan bearer, model, prompts, supported history, files, images, tools and results. Optional checks send small test requests. n8n receives output, not OAuth credentials. Execution history and further workflow recipients depend on configuration. |
| Replay and logs | Encrypted reasoning and assistant text stay in memory, at most 4,096 items or 32 MiB, and are replayed for up to six hours. An idle process can hold expired items until its next completed response. `model-checks` stores consent, results and catalog version. `activity` stores daily model counts, token totals and recognized errors, not prompts or replies. Startup errors use fixed stderr text. Callers can receive bounded, redacted errors. |
| Local Codex | A trusted client supplies a separate bearer. The child gets `ACCESS_TOKEN` and calls public Responses. Child stderr is suppressed. Docker can keep runtime logs. `siwc-store` holds thread bindings. Codex may save thread history in `codex-state` even after the tester forgets its key and transcript. |
| Images | `src/services/codex-images.mjs` stores temporary device details in `codex-images/pending.json` and separate tokens, account ID, optional email/plan, expiry and rotation state in `session.json`. OpenAI receives sign-in, refresh and revoke requests. `chatgpt.com/backend-api/codex/images/{generations,edits}` receives the bearer, account ID, prompt and any edit images. n8n gets base64 output. |
| Other recipients | Hosted chat returns 410. GitHub, Relmio's site and npm can receive metadata requests. npm sees the sidecar host's IP for version checks. Installers and builds also contact nodejs.org and Docker Hub. The reviewed metadata calls contained no OpenAI token or prompt. |

OpenAI describes account, content, usage and technical data and possible
disclosures to service providers, affiliates, business administrators and
legal or safety recipients. `store:false` does not establish zero retention
or exclusion from training.

## Findings and statements corrected

Numbers follow the December 22 review. Correcting a notice does not change
how retries, catalog errors or thread bindings work.

| Finding | Status | Effect |
| --- | --- | --- |
| 1. Unsupported input items | Fixed in 0.25.2 | Reject unsupported media and tool history locally, including replayed items. A function's own parameter schema may still name those types. |
| 2. Stream error events | Fixed in 0.25.2 | Handle explicit upstream errors once instead of reporting a second interruption. The event's `status` field carries the HTTP status OpenAI documents for each code; the response itself stays 200 once streaming has started. |
| 3. Model-check pause | Open and not changed in 0.25.2 | An interrupted or unanswered background run pauses checks for an hour in sidecar memory. Enabling checks runs separately. A restart or initial unanswered check can allow an immediate retry. |
| 4. Plan-limit back-off | Open and not changed in 0.25.2 | A workflow limit does not block later requests or checks. A probe run can continue after HTTP 503 even when usage is unavailable. No evidence establishes billing beyond a limit. |
| 5. Catalog errors | Open and not changed in 0.25.2 | Except on 401, a cached list can mask denials for up to an hour. Without it, 503 can mean denial, invalid response or transport failure. |
| 6. Missing export | Fixed in 0.25.2 | Both Bash examples export the credential before Codex reads it through `--remote-auth-token-env`, then unset it. |
| 7. Thread bindings | Open and not changed in 0.25.2 | A resume or turn can select another listed model. A later implicit resume still checks the original binding and may fail if that model leaves the catalog. Provider and configuration overrides remain blocked. |
| 9. Tester history wording | Fixed in 0.25.2 | Forgetting clears the browser transcript and wizard key, not Codex's own Docker history. |
| 10. Thread registry | Open and not changed in 0.25.2 | The binding record reaches capacity at 128 KiB or 1,024 entries, whichever comes first. Reconnecting does not free space. |
| 11. Citations and limits | Fixed in 0.25.2 | Correct policy dates, §3.1, version filtering and image cost scope. Each list, including each namespace or `additional_tools` list, allows 128 tools. Chat Completions allows 32 calls per message or response. |

## Website and guide figures, December 22

The [sign-in article](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt),
[plan controls](https://help.openai.com/articles/20001542), SIWC sign-in,
VM, inference and preview guides, SIWC Terms and Privacy Policy listed above
were checked again for the site refresh. The home page distinguishes sign-in,
plan permission and background approval. None guarantees model access.
The setup figure describes where the companion keeps the sign-in, not where
the user signs in. The site adds no provider calls, permissions or credential
storage. The scopes and data flows above still apply. The VM guide and SIWC
Terms do not resolve whether OpenAI permits this use.

## Remaining unknowns and acceptance boundary

Actual account catalogs, CLI 0.179.0 compatibility, live inference, logout
notifications, SIWC training and retention, exact local thread contents and
downstream recipients were not verified. The image flow requests no explicit
scope list and saves no granted-scope set. Its permissions, client reuse,
account match, availability and charges remain unknown. OpenAI's classification
of Relmio, approval, persistent VPS permission and legal sufficiency of the
notices remain unresolved.

## Resolution

An independent source review compared the merged 0.25.2 candidate with
OpenAI's current documents on December 22, 2026. Its wording and error-status
findings are fixed in this release.

- **Identity sign-in.** Unchanged. Relmio verifies the issued client and
  subject and keeps an optional email claim. It does not establish that the
  email is verified. Matching emails do not merge registrations.
- **Permissions.** The scopes are unchanged: `openid profile email
  offline_access resource.invoke chatgpt.tokens.use.direct`. Plan use needs the
  returned direct grant, and n8n background use needs separate consent. After
  a sign-out, the wizard keeps the reviewed old connection for up to 15 minutes
  so a fresh sign-in can replace it. That does not extend permission to manage
  a connection.
- **Transfer.** Local setup prepares the installed image and its temporary
  Compose file before it freezes the source. The registration moves through
  Docker stdin or confirmed SSH, and only a matching receipt clears the source
  tokens. Account helpers on this computer neither build nor pull an image, and
  Docker does not log them.
- **Text requests.** Supported system messages reach OpenAI as developer
  messages, with `store:false` and `stream:true`. After
  `subscription_sharing_invalid_user`, Relmio still suggests signing in again
  at once, while OpenAI asks to diagnose the failure first.
- **Images and speech.** Images still use a separate Codex sign-in. When a
  stopped sidecar is removed and its Docker network is gone, the revocation
  request leaves through Docker's default bridge. No new provider receives
  data, and Relmio has no speech route.

Live access, image permissions and charges, provider retention and training,
downstream workflow recipients, OpenAI approval and Terms compliance remain
unverified.

## Addendum: 0.26.0 repairs

Checked December 22, 2026. No material change was found in the relevant
guidance. [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt)
now says 21 days ago instead of 20. [Codex](https://help.openai.com/articles/11369540)
and [usage limits](https://help.openai.com/articles/20001516) say yesterday
instead of 18 hours ago. [Active sessions](https://help.openai.com/articles/20001257)
still says 10 days ago. The [SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/),
[Terms of Use](https://openai.com/policies/terms-of-use/) and
[Privacy Policy](https://openai.com/policies/privacy-policy/) keep their
recorded dates.

- **Read and stored.** Relmio reads the registration record before it keeps an
  older image session, and binds new sessions and pending codes to one
  registration. Checking the status only reads. Cancelling needs confirmation.
- **Failed revocation.** The image helper keeps the refresh token and retry
  details with no automatic deletion date. A retry sends the token to OpenAI.
  HTTP 200 clears it, but an earlier unrecorded token rotation can leave the
  revocation unconfirmed.
- **Unchanged.** No new recipient, scope or credential logging.
- **Official guidance.** [Codex authentication](https://developers.openai.com/codex/auth.md)
  describes clearing the CLI's own credentials. ChatGPT's Active sessions does
  not manage Codex CLI sessions, and
  [SIWC revocation](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions.md)
  describes a different connection. The guides and wizard now say so and point
  to OpenAI Support when no retry remains.

Registration binding does not verify that both accounts match, and an identity
sign-in does not grant image access. [Codex pricing](https://developers.openai.com/codex/pricing.md)
does not settle whether this route is available or what it costs. Remote
recovery after the token is deleted, token lifetime, client reuse and Terms
compliance remain unresolved.

## Addendum: 0.26.0 version updates

Checked December 22, 2026, against the move to Codex CLI 0.179.0, Claude Code
2.1.352 and ngrok 3.39.17. No relevant policy or guidance change was found
since the review above. The
[sign-in article](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt)
now says it was updated 21 days ago. The other displayed dates moved by hours
or match the [source table](#sources-and-dates).

**Identity.** Identity verification, OAuth scopes and token storage did not
change.

**Plan permission.** The
[App Server protocol](https://developers.openai.com/codex/app-server.md) shows
`account: null, requiresOpenaiAuth: false` as a valid reply. Relmio gives that
fixed reply to a native client that asks for account state without a refresh,
and does not look up the account for it. This does not mean offline or free:
[OpenAI receives the requests](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server.md)
and they use the selected user's separately authorized plan or eligible
credits. The [SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/)
and [Usage Policies](https://openai.com/policies/usage-policies/) still
restrict general-purpose and third-party access. No approval is established.

**Capability.** New local endpoints pin Codex CLI 0.179.0 instead of 0.160.0.
The sidecar still reads npm release metadata, saves that version and a
timestamp, and sends OpenAI the newer of that version and the pin when it asks
for the model list. OpenAI's
[gateway guide](https://learn.chatgpt.com/docs/enterprise/roll-out-a-gateway.md)
describes CLI compatibility, not model filtering for plan access. No ban on
pinned clients was found. A listed model proves neither access nor speech
support.

**Data.** Codex includes Relmio's name and package version in its User-Agent.
The [Codex changelog](https://developers.openai.com/codex/changelog) adds
installation ID headers, originator metadata, tool history and analytics.
Relmio's generated settings turn off analytics, Statsig and feedback uploads,
and the relay also refuses the feedback methods. Relmio adds no log and no new
recipient.

**Unknown.** The headers and history the installed CLI really sends, its
telemetry traffic and the models an account gets were not observed.

## Addendum: complete 0.26.0 change set

Checked December 22, 2026, comparing `v0.25.2` with the 0.26.0 candidate. This
was a source and code review, with no sign-in and no provider call. Fetched
again: the [sign-in article](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt),
[plan use](https://help.openai.com/articles/20001542),
[sessions](https://help.openai.com/articles/20001257),
[the Codex plan article](https://help.openai.com/articles/11369540),
[usage limits](https://help.openai.com/articles/20001516), the relevant parts of
the [SIWC developer docs](https://developers.openai.com/siwc/llms-full.txt), the
[SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/),
[Service Terms](https://openai.com/policies/service-terms/),
[Usage Policies](https://openai.com/policies/usage-policies/),
[Terms of Use](https://openai.com/policies/terms-of-use/),
[Europe Terms](https://openai.com/policies/eu-terms-of-use/),
[Services Agreement](https://openai.com/policies/services-agreement/),
[Privacy Policy](https://openai.com/policies/privacy-policy/),
[Europe privacy policy](https://openai.com/policies/eu-privacy-policy/), and the
Codex pages for [authentication](https://developers.openai.com/codex/auth.md),
[App Server](https://developers.openai.com/codex/app-server.md),
[images](https://developers.openai.com/codex/image-generation.md),
[pricing](https://developers.openai.com/codex/pricing.md),
[releases](https://developers.openai.com/codex/changelog) and
[gateways](https://learn.chatgpt.com/docs/enterprise/roll-out-a-gateway.md). The
API changelog and deprecation pages were only searched. The other pages in the
[source table](#sources-and-dates) were not fetched a second time that day. No
changed quote and no new limit was found.

**Identity.** Scopes, the OAuth request, identity storage and recipients did not
change.

**Plan permission.** Plan scopes and background consent did not change. The plan
article names Go, Plus, Pro and Business for commercial apps. That does not show
that an account is eligible for Relmio. The n8n recipes, example workflows and
agent skill add no OpenAI scope and no recipient. Running an example uses the
plan, and the page says so. The sidecar sets its own upstream headers, so n8n's
workflow ID headers do not reach OpenAI.

**Capability.** No speech route was added. The image sign-in is bound to one
ChatGPT connection. The API deprecation page plans the end of `gpt-image-2` for
February 10, 2027. It does not say what that means for the Codex image route.

**Data.** **Update n8n** copies n8n's data and its encryption key on this
computer, including any Relmio key saved in n8n. It copies no OpenAI sign-in.
The Help text for image sign-out promised a deletion that a failed revocation
does not do, and one error said "expired" for a sign-in that belongs to another
connection. Both now describe what happens.

**Unknown.** Whether workflows built with a coding agent stay within the SIWC
Terms' rule for connected applications, whether OpenAI permits this use or
tokens stored on a server, live model access, token lifetime and charges, and
what OpenAI keeps.

## Follow-up: website artwork, motion and logo

Checked December 22 for the website update after 0.26.0. Fetched again:
[Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt),
[plan use](https://help.openai.com/articles/20001542),
[active sessions](https://help.openai.com/articles/20001257), the
[SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/),
[Usage Policies](https://openai.com/policies/usage-policies/) and
[Privacy Policy](https://openai.com/policies/privacy-policy/). Read for the first
time here: OpenAI's [brand guidelines](https://openai.com/brand/), which show no
revision date. Nothing material changed since the record above.

**Flow.** Not affected. The update changes drawings, styles, one explanation and
the logo. The artwork is inline SVG, served by the site itself. It adds no OAuth
scope, credential, stored value, request, recipient or log. Hosted chat stays
off, and `/api/chat` still answers 410.

**Identity, permission and capability.** The home page now explains the route in
three steps: n8n uses a Relmio key, the companion keeps the sign-in and
publishes no host port, and the request goes on with the owner's own sign-in.
That describes the existing route in [architecture.md](architecture.md). It does
not say that OpenAI permits the use. The page still calls that unresolved and
still promises no model access.

**Website data.** Unchanged. Cloudflare hosts the site and receives ordinary
request data. The browser keeps the color theme choice. The server asks GitHub
and npm for the star count and version without visitor data. The site itself
logs nothing; what Cloudflare logs and keeps is unknown.

**Open.** The sources cannot confirm the state of Relmio's application for
hosted sign-in. Whether "Codex Chat Adapter" fits OpenAI's naming rules needs an
owner's review.

## Addendum: installer downloads, December 23

This change alters how the hosted installers download Relmio. It does not touch
sign-in, plan permission, model access or stored credentials, so no other
OpenAI document applies to it.

The [Sign in with ChatGPT article](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt)
was fetched again on December 23, 2026. It shows "Updated 21 days ago", the same
revision as in the [source table](#sources-and-dates).

**Identity, plan permission and capability.** Unchanged. The installers request
no scope and call no OpenAI service.

**Data.** The installers read the version of the installed Node.js, except on
Git Bash. They fetch Relmio and its dependencies from `registry.npmjs.org`, and
Node.js from `nodejs.org` when they find no patched version they can reuse, or
always on Git Bash. The script itself comes from `relmio.jpfusin.tech`. The
change adds no recipient and sends no new data. npm keeps its own debug log on
this computer, as before. A follow-up on the same day only allows more tries for
the Node.js download from `nodejs.org`.

**Unknown.** Nothing new. The points above remain open.
