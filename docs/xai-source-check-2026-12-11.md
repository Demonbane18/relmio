# xAI source check, 2026-12-11

Check date: 2026-12-11 (Asia/Manila). Scope: the experimental SuperGrok route in Relmio 0.25.1, meaning **Grok on this computer** (`xai-grok-build`), **Grok for n8n** on this computer and **Grok on my server** (both `n8n-supergrok-oauth`). Line references identify the v0.25.1 source checked out read-only for this review.

**Confirmed** means a current official SpaceXSI (xAI) page states it. **Observed** means the inspected Relmio source or documentation shows it, or a fetched response showed it directly, such as a redirect or public registry metadata. **Provisional** means only a secondary source says it. **Open** means this check did not settle it. **[INFERENCE]** marks a conclusion drawn from the evidence that no source states.

This record is not approval of Relmio by SpaceXSI or xAI. It is not a terms compliance determination and not legal advice.

## Decision

Do not describe the SuperGrok route as approved by SpaceXSI, or as documented for third-party apps.

- Identity sign-in follows SpaceXSI's documented device-code flow and runs in the unmodified official Grok CLI. Relmio never sees the password or the OAuth exchange. It also cannot show which account signed in.
- Whether an unattended n8n workflow may use a consumer plan session created by the official CLI is **Open**. The Acceptable Use Policy prohibits access "through unauthorized automated or non-human means", the Terms forbid making an account "available to anyone else", and the Grok Build docs send scripts and CI to API keys. SpaceXSI also documents headless use "for scripts, bots" and has announced subscription sign-in for named open-source agents that run on a VPS. No source covers Relmio, n8n, or an app that sends the Grok CLI's session token to the CLI's proxy itself.
- The proxy call is shown in SpaceXSI's open-source Grok Build README. In the product pages read, the proxy appears only as a required network host, and the terms do not mention it. Four Relmio files call it "xAI's documented CLI chat proxy", which claims more than the sources support.
- Tool calling and model behavior through the proxy rest on Relmio's own September 2026 tests. The pages read document no tool calling, image input or size limits for this endpoint. Relmio pins CLI 1.0.13, which is on the line SpaceXSI now calls the legacy Grok CLI.
- Relmio's disclosures leave out the shared weekly usage pool and paid additional usage, the consumer data terms, token expiry, and a SpaceXSI non-affiliation statement. Replacement wording is under Mismatches.

The [Grok for Builders](https://grok.com/builders) page offers "a direct line to the team". The questions for that channel are kept outside this record.

## Names and hosts

**Confirmed:** the current terms name "SpaceX Super Intelligence LLC" ("SpaceXSI"). The developer documentation index describes itself as "Official SpaceXSI (xAI) developer documentation" ([llms.txt](https://docs.grok.com/llms.txt), no date shown).

**Observed:** the `x.ai/legal` pages fetched for this check redirected to `spacexsi.com/legal`, `docs.x.ai/build` pages were served from `docs.grok.com`, `x.ai/pricing` redirected to `grok.com/pricing`, and `grok.com/supergrok` redirected to `grok.com/subscription`. The October 12, 2026 version of the consumer terms named the company "SpaceXAI LLC". This record says "SpaceXSI (xAI)" and keeps Relmio's own "xAI" wording when quoting it.

## Sources and dates

All reads were public, on the check date, without signing in. "Success" means readable content returned. Pages behind sign-in were not read. No third-party page is used as evidence of SpaceXSI permission.

| Official source | Displayed date | Fetch result and scope |
| --- | --- | --- |
| [Terms of Service - Consumer](https://x.ai/legal/terms-of-service) | Last Updated: October 27, 2026 | Success. Credential sharing, Enterprise Terms for APIs, rate limitations, User Content and the training choice. Versions dated October 12, September 11 and September 1, 2026 were read for three clauses only. |
| [X-Subscription Consumer Terms of Service](https://spacexsi.com/legal/x-subscription-terms-of-service) | Last Updated: October 27, 2026 | Success. Same credential clause, §3 use restrictions, safety use of content after a training opt-out, third-party models provided by Anysphere. |
| [Bundled Subscription Terms of Service](https://spacexsi.com/legal/bundled-subscription-terms) | Last Updated: October 7, 2026 | Success. §10 account use by others; top-ups sold by Anysphere. |
| [Acceptable Use Policy](https://x.ai/legal/acceptable-use-policy) | Effective: August 14, 2026 | Success. Automated access, bots, rate limits, protective measures, transparency. |
| [Terms of Service - Enterprise](https://x.ai/legal/terms-of-service-enterprise) | Last Updated: October 27, 2026 (previous August 14, 2026) | Success. Business use of the API, Bundled Services and End Users, retention, Zero Data Retention. |
| [Privacy Policy](https://x.ai/legal/privacy-policy) | Last Updated: October 27, 2026 | Success. Data categories, recipients, retention, exclusions. |
| [Consumer FAQs](https://spacexsi.com/legal/faq) | May 12, 2025 | Success. Training control, Private Chat, deletion. |
| [Brand Guidelines](https://spacexsi.com/legal/brand-guidelines) | February 14, 2025 | Success. Use of the Grok marks. |
| [Legal index](https://spacexsi.com/legal) | No date shown | Success. Lists Grok for Startups Program Terms. No Grok for Builders terms are listed. |
| [Grok Build TUI overview](https://docs.x.ai/build/overview) | No date shown | Success as Markdown. Sign-in method by environment. |
| [Enterprise deployments](https://docs.x.ai/build/enterprise) | No date shown | Success as Markdown. Required hosts, authentication methods, `requirements.toml`, data lifecycle, ZDR. |
| [Headless & scripting](https://docs.x.ai/build/cli/headless-scripting) | No date shown | Success. Headless and ACP use with a cached login. |
| [CLI reference](https://docs.x.ai/build/cli/reference) | No date shown | Success. `login --device-auth`, `logout`. |
| [Permissions](https://docs.grok.com/build/features/permissions) and [MCP servers](https://docs.x.ai/build/features/mcp-servers) | No date shown | Success. Deny-rule tool filters; MCP configuration. |
| [The new Grok Build CLI](https://docs.grok.com/build/whats-new) | No date shown | Success. Version 2.x is the new CLI; the 1.x line is the legacy Grok CLI. |
| [Grok Build changelog](https://grok.com/product/build/changelog) | Feed lastBuildDate December 5, 2026; dated entries | The HTML view returned no items; the [RSS feed](https://grok.com/product/build/changelog/rss.xml) was read. |
| [Grok Build README, `xai-grok-shell`](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-shell/README.md) | No date shown; latest commit for the file on `main` is `97f190f` | Success. "Using auth.json for API Access" reads the same at commit `72a6125`, which the route decision cites. |
| [Introducing Grok Build](https://grok.com/news/grok-build-cli) | 25 May 2026 | Success. Headless and ACP use. |
| [Cursor is now Grok Build](https://grok.com/news/cursor-is-now-grok-build) | 30 Nov 2026 | Success. The TUI now runs Cursor's agent harness. |
| Subscription posts: [Hermes Agent](https://grok.com/news/grok-hermes), [OpenClaw](https://grok.com/news/grok-openclaw), [OpenCode](https://grok.com/news/grok-opencode), [Kilo Code](https://grok.com/news/grok-kilocode), [Warp](https://grok.com/news/grok-warp) | 15 May, 19 May, 21 May, 27 May and 15 Jun 2026 | Success. Named apps using a Grok subscription, including VPS device sign-in. |
| [Pricing](https://x.ai/pricing) | No date shown | Success for plan cards and comparison rows. FAQ answers, including "Is the Grok API included in my plan?", did not render without JavaScript. |
| The X Subscription docs: [overview](https://docs.grok.com/x-subscription/overview), [pricing](https://docs.grok.com/x-subscription/pricing), [usage limits](https://docs.grok.com/x-subscription/usage-limits), [sign-in](https://docs.grok.com/x-subscription/sign-in) | No date shown | Success. Weekly pool, Additional Usage, continuing SuperGrok plans, what sign-in does. |
| [Grok Build models & pricing](https://docs.grok.com/build/agents-window/models-and-pricing) | No date shown | Success. Pool coverage, included models, top-ups, Grok API billing. |
| [Grok API accounts FAQ](https://docs.grok.com/developers/faq/accounts) | No date shown | Success. Shared account, separate billing, session controls. |
| [Models](https://docs.grok.com/developers/models) and [Chat Completions (legacy)](https://docs.grok.com/developers/model-capabilities/legacy/chat-completions) | No date shown | Success. Public API models, image URL rules, Chat Completions deprecation. |
| [Grok for Builders](https://grok.com/builders) | No date shown | Success for the public page. The application form is behind sign-in and was not opened. |
| npm metadata for [`@xai-official/grok`](https://registry.npmjs.org/-/package/@xai-official/grok/dist-tags) and [version 1.0.13](https://registry.npmjs.org/@xai-official/grok/1.0.13) | No date shown | Observed: dist-tags `latest` 1.0.106 and `alpha` 1.0.110; 1.0.13 declares Apache-2.0. |

No SpaceXSI page dedicated to third-party clients of subscription sessions, or to automated subscription access, was found in the legal index or the docs index. Search results claimed that some third-party integrations reuse the Grok CLI's public client registration. The cited Hermes guide returned HTTP 404, so that claim is unverified and not used.

## What changed since the route decision of 2026-09-05

- New consumer terms took effect September 11, October 12 and October 27, 2026. The credential-sharing, Enterprise-Terms-for-APIs and rate-limitation clauses read the same in the September 1 version, which was in force on September 5, and in every later version. The versions were not compared in full.
- The Acceptable Use Policy is unchanged. It has been effective since August 14, 2026.
- SpaceXSI introduced The X Subscription on October 12, 2026 ([news index](https://grok.com/news)), with the X-Subscription Consumer Terms and the Bundled Subscription Terms (October 7). The plans are Free, Plus, Premium, Super and Ultra, and "Existing Grok Build, SuperGrok, and X Premium plans continue." On those plans Grok and Grok Build draw from one weekly pool, and usage beyond it is paid from prepaid credit.
- Grok Build 2.0.5 shipped on November 30, 2026: "Grok Build 2.0 unifies the Grok Build terminal interface with Cursor's upgraded agent harness". SpaceXSI calls the 1.x line "the legacy Grok CLI". Relmio pins 1.0.13, released August 28, 2026. npm still publishes 1.x (Observed: `latest` 1.0.106).
- Grok 4.7 is documented as an included Grok Build model and on the public API. Relmio's docs name only Grok 4.6 and 4.5.
- Grok for Builders opened. The owner records December 4, 2026; the page shows no date.
- Read for the first time in this record, with no date shown: the Enterprise deployments table that lists device-code login as best for "SSH sessions, containers, headless hosts" and API keys for "Scripts, CI/CD, headless automation", and the public API notice that Chat Completions is deprecated. SpaceXSI's May and June 2026 subscription posts predate the route decision but were not cited in it.
- The README section that shows calling the proxy with `grok login` credentials is unchanged. Its example still reads a legacy `https://accounts.x.ai/sign-in` key; Relmio's parser requires `https://auth.x.ai::<oidc_client_id>` (`src/supergrok/session.js:25`).

## Data handling and receiving parties

| Boundary | Reads, stores, transmits and logs |
| --- | --- |
| Sign-in on this computer | `relmio grok login` (with `--n8n` for the companion) requires an interactive terminal, attests the managed install and takes its lock. It runs `grok --no-auto-update login --device-auth` with `umask 077` under `timeout 900s` in a one-off `compose run --rm` container that mounts the session volume. Terminal I/O is inherited, so the sign-in link and code print in the owner's terminal and Relmio's code does not read them. If the container's termination cannot be confirmed, the lock is kept. `src/services/grok-login.js:28-38,47,95-104,111-142`. |
| Sign-in on a VPS | After review, confirmation and attestation, Relmio runs the same command detached as `<project>-credential-action`, without `--rm`. Status reads the container's last 60 log lines over SSH and returns one `https` link on `accounts.x.ai`, `auth.x.ai`, `grok.com`, `accounts.grok.com` or `x.ai` with its query removed, plus a code shaped `XXXX-XXXX`. Exit 124 means expired. Docker keeps that container and its log on the VPS until the next sign-in or sign-out, or removal. `src/services/vps-supergrok.js:235-277,280-317`. |
| Session storage | The CLI writes `auth.json` under `GROK_HOME=/home/node/.grok` in the `grok-home` volume (`<project>_grok-home` on a VPS). At first start Relmio writes only `.relmio-fresh-session.json` (schema, kind, install ID), mode `0600`, into an empty directory it sets to `0700`. `src/domain/local-endpoints.js:170-178`; `src/domain/local-n8n-supergrok.js:74-75`; `src/supergrok/session.js:32-50`; `src/supergrok/runtime.js:275-283`; `src/services/vps-supergrok.js:66`. |
| Reading the session | On each request the handler opens the marker and `auth.json` with `O_NOFOLLOW` and requires a regular file with one link, the runtime's UID, mode `0600` and at most 64 KiB. It parses the whole file and accepts exactly one entry keyed `https://auth.x.ai::<oidc_client_id>`, with `auth_mode` `oidc`, issuer `https://auth.x.ai` and an `expires_at` more than 60 seconds away. It returns only `key`, the access token. A refresh token in the file is parsed with the rest and not used [INFERENCE: the README says OIDC sessions store a `refresh_token`]. `src/supergrok/session.js:7-27,52-62`. |
| Inference | `POST https://cli-chat-proxy.grok.com/v1/chat/completions` with `Authorization: Bearer <key>`, `X-XAI-Token-Auth: xai-grok-cli`, `x-grok-client-version: 1.0.13`, `x-grok-client-mode: headless`, `x-grok-client-identifier: relmio`, `user-agent: relmio/<version> grok/1.0.13` and `x-grok-model-override: <model>`. The body carries the validated fields: model, messages in `system`, `developer`, `user`, `assistant` and `tool` roles, text and `image_url` parts, tools, tool choice, sampling and length fields. Redirects are refused and nothing is retried. For any model other than `grok-build`, the handler first calls `GET /v1/models` with the same token. One request runs at a time. Limits are 1 MiB in, 8 MiB out, 120 seconds per request and 15 seconds per catalog call. `src/supergrok/chat.js:4-18,20-60,81,83-89,108-114,156-212`. |
| Local Relmio key | For the n8n companions, 32 random bytes as 64 hex characters. Compose and the install marker hold only its SHA-256. The plaintext is returned once to the wizard and the owner's browser. On a VPS the owner pastes it into n8n; for an n8n that Relmio created locally, README says the wizard tries to import it (`README.md:500-502`; that code path was not inspected). The VPS model check passes it on stdin. `src/services/vps-supergrok.js:201-207,226,319-329`; `src/services/local-n8n-supergrok-installer.js:319-329,362`. |
| What the key protects | `/v1/models`, `/v1/chat/completions`, `/chat` and `/auth/verify` need it. `/health` does not, but answers only on loopback or the internal health host. Requests must carry an allowed `Host` and no `Origin`. The key lets any holder on the companion's network spend the owner's Grok usage and send content under the owner's account. It does not reveal the Grok login, and it does not identify which n8n user or workflow sent a request. `src/supergrok/chat.js:170-173`; `src/supergrok/runtime.js:14-18,41-62,233-236,285-305`. |
| Network exposure | The n8n companion publishes no host port and joins one existing Docker network with the alias `n8n-supergrok`; traffic on that network is plain HTTP. **Grok on this computer** publishes `127.0.0.1:<port>` only. `src/domain/local-n8n-supergrok.js:7-10,76-79,103-105`; `src/domain/local-endpoints.js:204`. |
| CLI policy file | The image writes a root-owned, mode `0444` `/etc/grok/requirements.toml` that locks always-approve off and denies `Bash`, `Edit`, `Read`, `Grep`, `MCPTool`, `WebFetch` and `WebSearch`. It does not set telemetry. The CLI runs only for sign-in and sign-out; inference does not start it, so the CLI's MCP support is not used. `src/domain/local-endpoints.js:8-24,158-178`. |
| Sign-out and removal | Sign-out runs `grok --no-auto-update logout` under `timeout 60s`. VPS removal deletes the companion container, the credential container, the `grok-home` volume and the managed files. Backups are outside Relmio's reach. `src/services/grok-login.js:30`; `src/services/vps-supergrok.js:257-271`. |
| Logs | The SuperGrok runtime source has no console logging, and error responses carry fixed codes only. CLI output goes to the owner's terminal locally, or to Docker's log on the VPS. n8n's execution history can keep prompts and replies, depending on n8n settings. `src/supergrok/chat.js:216-221`. |
| Image build | Downloads `node:22-bookworm-slim` and `@xai-official/grok@1.0.13` with its platform package, installed with `--ignore-scripts`. The Dockerfile unpacks the packaged binary unchanged and checks its version. Those registries see ordinary request metadata, not tokens. `src/domain/local-endpoints.js:140-178`. |

| Receiving party | What it receives | Evidence |
| --- | --- | --- |
| SpaceXSI sign-in (`auth.x.ai`, and the verification page in the owner's browser) | Device authorization, the owner's sign-in, tokens issued to the CLI, sign-out | Enterprise deployments; `grok-login.js:28-31`; `vps-supergrok.js:267-271` |
| SpaceXSI inference proxy (`cli-chat-proxy.grok.com`) | Access token, the headers above, messages, image URLs or data, tool definitions and results, model name, catalog calls | `chat.js:81,108-114,189-200` |
| SpaceXSI service providers and related companies | Categories listed in Privacy Policy §4; not evidence that any one request reached them | Privacy Policy |
| Hosts of remote image URLs | A fetch by SpaceXSI if a message links an image [INFERENCE from the public API rule that image URLs must be "publicly reachable"] | `chat.js:18,35`; Models page |
| The owner's n8n | Model output and tool calls; it keeps the Relmio key and execution history | `README.md:500-502`; `docs/vps-supergrok.md:20-22` |
| The owner's browser and clipboard | The one-time Relmio key; on a VPS, the sign-in link and code | `vps-supergrok.js:226,280-296` |
| VPS host: root, Docker administrators, backups, unconfined `1000:1000` processes | Session volume, install marker with the key's hash, credential-action log | `vps-supergrok.js:66,207,271`; `docs/security.md:623-629` |
| SSH channel to the VPS | Commands, bounded output including sign-in log lines, and the key on stdin for the model check | `vps-supergrok.js:311,326` |
| Other containers on the selected Docker network | Can reach the companion over HTTP; still need the key | `local-n8n-supergrok.js:76-79` |
| Docker Hub and the npm registry | Build-time download requests | `local-endpoints.js:158-165` |

**Confirmed provider boundary:** the Grok Build data lifecycle says "ZDR organizations route through a dedicated service identity that skips logging" and that "ZDR is enforced at the team level". The consumer terms say "you can select whether or not you want us to use your User Content to improve our products and services and train our models". The X-Subscription terms add: "Even if you opt out of having your User Content used for model training, we may still use your User Content for safety security and evaluation purposes". After a deletion request, the Privacy Policy deletes data within 30 days "unless it is necessary to retain the data for legal, compliance, or safety purposes". The policy also "does not apply if you access our Service through a third-party’s service". Whether a self-hosted Relmio runtime counts as a third party's service for that sentence is **Open**. Whether proxy requests appear in the account's history, follow the training setting, or are logged at the inference layer is **Open**.

## Check 1: identity sign-in

**Confirmed:** Grok Build's device-code login "follows RFC 8628" and is listed as refreshable and suited to "SSH sessions, containers, headless hosts". `auth.x.ai` is the "OAuth2/OIDC authentication" host ([Enterprise deployments](https://docs.x.ai/build/enterprise)). "Signing in only authenticates you. It does not link or combine accounts, switch your plan, or cancel a subscription." A Grok subscription is not needed to use Grok Build ([sign-in](https://docs.grok.com/x-subscription/sign-in)); Free includes "Limited Grok Build agent requests" ([pricing](https://x.ai/pricing)). The CLI reference describes `grok logout` as "Sign out and clear cached credentials". The accounts FAQ points users to accounts.x.ai to "clear your login sessions".

**Observed:** the unmodified official CLI performs the whole exchange. Relmio registers no OAuth client and validates no ID token. It reads only the access token and expiry from the CLI's file, and its status reports only `connected` true or false (`src/supergrok/session.js:21-27,63-66`). VPS status returns the sign-in state, link and code (`src/services/vps-supergrok.js:305-317`). Neither shows which Grok account signed in. The CLI runs only for `login --device-auth` and `logout`, and the handler never refreshes (`src/supergrok/session.js:30-31`; `src/supergrok/chat.js:187-188`). [INFERENCE] The saved token is therefore not refreshed between sign-ins, although SpaceXSI lists device-code sessions as refreshable. A connected status proves that an unexpired session file exists. It does not prove plan, entitlement, model access or permission.

**Open:** the scopes the CLI requests (the changelog says `grok login` added Grok Projects scopes in 0.2.102), whether the token is limited to the CLI client, whether `grok logout` also revokes the session at SpaceXSI, and whether CLI sessions appear on the account's session page.

## Check 2: plan and entitlement permission

The question is whether an unattended n8n workflow may use a consumer plan session that the official CLI created. In Relmio, inference does not pass through the CLI: the handler sends the CLI-created token to the proxy itself.

### Restrictions

**Confirmed, [Acceptable Use Policy](https://x.ai/legal/acceptable-use-policy) (Effective: August 14, 2026):**

- "Accessing the Services through unauthorized automated or non-human means, whether through a bot, script, or otherwise"
- Under "Detrimentally impacting the Service": "Modifying, copying, translating, leasing, selling, reselling, distributing, distilling, manipulating, using bots to access, reverse engineer, decompile, disassemble or otherwise seek to obtain the source code of our Service"
- "Introducing viruses or malware, spamming or DDoSing Services, or bypassing our systems or protective measures"
- "Disrupting, interfering with, or unauthorized access to the Service or its safety systems, including circumventing any rate limits or restrictions or protective measures and safety mitigations"
- "Misleading others or not being transparent regarding your use of AI, including by ... providing services that appear to originate from SpaceXSI, when they do not"

**Confirmed, credentials and account use:** "You may not share your account credentials or make your account available to anyone else, and are responsible for all activities that occur under your account" ([consumer terms](https://x.ai/legal/terms-of-service) and [X-Subscription terms](https://spacexsi.com/legal/x-subscription-terms-of-service), both October 27, 2026). "You may not allow others to use your account to access any Paid Service" ([Bundled Subscription Terms](https://spacexsi.com/legal/bundled-subscription-terms) §10, October 7, 2026). Under the X-Subscription terms, users may not "rent, lease, lend, or sell the Service".

**Confirmed, limits:** "At our sole discretion, we may implement rate limitations to accommodate system resources or usage needs" (consumer terms §4). Each paid seat has a weekly pool, and after it "any further first-party usage is Additional Usage, paid from additional usage credits bought with top-ups" ([usage limits](https://docs.grok.com/x-subscription/usage-limits)). The pool is "shared across everything on your subscription", including "the Grok Build TUI" ([models & pricing](https://docs.grok.com/build/agents-window/models-and-pricing)).

**Confirmed, API and automation guidance:** "Our Enterprise Terms of Service govern the use of our Services for developers and businesses, including SpaceXSI APIs and PromptIDE" (consumer terms). The Enterprise terms "are for enterprise (business) users of the SpaceXSI API and related SpaceXSI Services (including Grok) who are at least 18 years old", and a customer "may only provide End Users with access to the Services as part of a Bundled Service". The TUI overview maps "CI and scripts" to an API key. Enterprise deployments lists API keys as best for "Scripts, CI/CD, headless automation" and says "For CI/CD and headless automation, set the `XAI_API_KEY` environment variable". The README agrees: "For CI/CD, automation, or environments without browser access, use an API key".

### Uses SpaceXSI documents

**Confirmed:** "Use headless mode for scripts, bots, or other machine-friendly tasks" ([Headless & scripting](https://docs.x.ai/build/cli/headless-scripting)). Its ACP example "assumes `grok` is already authenticated locally, or `XAI_API_KEY` is set". The launch post (25 May 2026) says "Headless mode (`-p`) allows easily running agents inside scripts and automations" and offers ACP "to build your own bots and agent orchestration apps". The README says "If you've authenticated with `grok login`, you can use the stored credentials to call the CLI chat proxy directly via curl", and that the `xai-grok-cli` header "Tells the auth middleware to validate as a CLI session token". Its "Building with Grok" section says "Grok can be used as an OpenAI-compatible chat completion backend", with `grok -p` in its example.

**Confirmed, third-party subscription use:** SpaceXSI's posts let named open-source agents use a Grok subscription. Hermes Agent "runs persistently on any computer, sandbox, or VPS", and "Connecting Grok to your Hermes agent is available on every tier" (15 May 2026). For OpenClaw, "On a VPS or over SSH, use device-code" (19 May 2026). OpenCode and Kilo Code offer an "xAI Grok OAuth (Headless / Remote / VPS)" sign-in (21 and 27 May 2026). Each post says more integrations are coming. Relmio and n8n are not named, and the posts give no criteria for other apps.

### Side by side

The AUP bars "unauthorized" automated access, and the docs steer scripts and CI to API keys. SpaceXSI's own docs and posts describe scripts, bots and persistent VPS agents running on a subscription session. The sources do not say what makes automated access authorized, whether an app outside the named list may use a subscription, or whether a third-party app may send the CLI's own token to the CLI's proxy. This check does not pick between them.

### Relmio controls

**Observed:** one account per runtime, no account switching and no API-key fallback (`docs/local-endpoints.md:77-80`). 401 and 403 become `login_required`, 429 becomes `provider_quota`, and nothing is retried (`src/supergrok/chat.js:83-89,216-221`). One request runs at a time (`chat.js:182-183`). The provider token never reaches n8n or the browser. Requests identify `relmio` in a header and in the user agent (`chat.js:81`). Relmio also sends the CLI's version and headless-mode headers: its route decision records that "The first direct request returned HTTP 426" and that adding "the installed Grok 1.0.13 client-version header" resolved it (`docs/supergrok-oauth-route-decision.md:42-45`). n8n can run workflows on schedules and webhooks without the owner present, and anyone with workflow access in that n8n can use the stored key. The VPS card shows **Official sign-in** and **Experimental** badges, and all three cards ask for "a SuperGrok subscription" (`src/ui/index.html:163-165`; `src/ui/local.html:363-365,394-398`). No SpaceXSI-specific acknowledgment or terms warning was found in the inspected README, docs or wizard cards.

### Open

- Whether access with the CLI's session, from outside the CLI, is authorized automated access.
- Whether an n8n instance that runs while the owner is away, or that other people can use, makes the account "available to anyone else".
- Whether the CLI proxy counts as a "SpaceXSI API" governed by the Enterprise terms.
- Whether sending a fixed CLI version header after an HTTP 426 counts as bypassing a protective measure. [INFERENCE] A 426 response asks the client to upgrade.
- Whether Relmio may use "Grok" and "SuperGrok" in option names (Finding 9).

[INFERENCE] The documented pattern closest to Relmio's is the named subscription integrations. Relmio differs in that it reuses the Grok CLI's session and proxy rather than an integration SpaceXSI has announced.

## Check 3: model capability

**Confirmed:** the Grok Build pool "covers Grok 4.7, Grok 4.6, Grok 4.5, and Composer 2.5". On Plus, "Fast is off, effort is medium, and Grok 4.7 uses the 256k context window". The README says the proxy uses `x-grok-model-override` "(not the JSON body) to route to the correct backend", that "Most models behind the proxy only support streaming", and that `grok-build` supports both modes. On the public API, "Chat Completions is deprecated and delivers strictly worse performance than the Responses API", and image URLs "must use `https://`, be publicly reachable and download within 5 seconds". Usage beyond the weekly pool is billed at listed rates (Grok 4.7: $2 per million input tokens and $6 per million output tokens), and a "monthly additional usage limit" can cap it.

**Observed:** Relmio accepts up to 128 tools, `tool_choice`, `parallel_tool_calls`, `reasoning_effort` of `low`, `medium`, `high` or `xhigh`, sampling fields and `image_url` parts, and requires each tool result to match an earlier call (`src/supergrok/chat.js:17-60`). It allows `stream: false` for any model (`chat.js:201-212`). Relmio's record shows tool and result round trips on September 5 and 6, 2026, the second with explicit `grok-4.6`; a catalog that returned `grok-4.6` and `grok-4.5`; and a catalog entry reporting `api_backend: responses` for Grok 4.6 (`docs/supergrok-oauth-route-decision.md:46-50,139-160`).

**Open:** the pages read document no tool calling, image input, reasoning-effort values, rate limits or size limits for the proxy. A live test or an answer from SpaceXSI is needed to settle:

- whether a 1.0.13 session's catalog lists Grok 4.7 or Composer 2.5;
- whether non-streaming works for models other than `grok-build`;
- whether the proxy will keep Chat Completions;
- whether an exhausted pool returns 429 or charges prepaid credit.

Relmio's 1 MiB request limit caps inline images well below the public API's 25 MiB per image.

## Findings

1. "Documented" overstates the source. **Confirmed:** the direct proxy call appears in the open-source README. Enterprise deployments lists `cli-chat-proxy.grok.com` only as the TUI's "Inference proxy, settings" host, and no term mentions it. **Observed:** `README.md:679`, `npm/README.md:639`, `docs/local-endpoints.md:61` and `docs/security.md:59` say "xAI's documented CLI chat proxy".
2. The CLI pin is on the legacy line. **Confirmed:** SpaceXSI calls the 1.x line the legacy Grok CLI; 2.0.5 shipped November 30, 2026. **Observed:** Relmio pins 1.0.13 (`src/domain/local-endpoints.js:8`) and sends `x-grok-client-version: 1.0.13`; npm `latest` is 1.0.106. [INFERENCE] A minimum-version rule on the proxy would stop the companion.
3. Relmio sends CLI client headers. **Observed:** the version and headless-mode headers were added to get past HTTP 426, alongside a `relmio` identifier. **Open:** whether SpaceXSI accepts them from a caller other than the CLI.
4. Automation permission is unresolved (Check 2). Relmio's docs have no SpaceXSI warning comparable to the Claude warning at `README.md:238-257`.
5. The account can be reached through n8n. **Confirmed:** the terms forbid making the account available to anyone else. **Observed:** the companion serves any holder of the key on its network, and Relmio cannot tell which n8n user or workflow sent a request. No Relmio doc tells the owner to keep that n8n and its workflows to themselves.
6. Usage and charges are not disclosed. **Confirmed:** a weekly pool shared with Grok and other Grok Build use, then prepaid credit through top-ups or Auto Top-up, with an optional monthly cap. **Observed:** no Relmio file in scope mentions the pool or credit. `docs/local-endpoints.md:79-80` says failures never "fall back to API-key billing". That is accurate, but it does not cover credit charges.
7. Token expiry is not stated. **Confirmed:** the README says "`auth.json` tokens expire after 7 days. Run `grok login` to refresh." **Observed:** Relmio never refreshes and stops using a token 60 seconds before its saved expiry (`src/supergrok/session.js:26`). The docs say only that expiry needs a new sign-in. **Open:** the actual lifetime of device-code tokens.
8. Consumer data terms are not disclosed. See the provider boundary above. No Relmio file in scope says that n8n prompts sent this way fall under the owner's plan terms and training setting.
9. Brand and affiliation. **Confirmed:** the Brand Guidelines say not to "Use our Marks in any app title, domain name, or the name of any product or service not made or provided by us", or in any way that could "imply our endorsement, approval, or sponsorship". **Observed:** Relmio's options are named "Grok for n8n", "Grok on my server" and "Grok on this computer", the VPS card carries an **Official sign-in** badge, and the docs call the feature the "SuperGrok adapter". `README.md:729-730` states non-affiliation with OpenAI only, and `npm/README.md` has no legal section. **Open:** whether these names are acceptable referential use.
10. The signed-in account is not shown. **Observed:** status is a boolean (Check 1), so an owner with more than one Grok account cannot confirm in Relmio which one is connected.
11. Some requests make an extra proxy call. **Observed:** every request naming a model other than `grok-build` first fetches the catalog (`src/supergrok/chat.js:190-193`). [INFERENCE] That doubles proxy calls for those requests.
12. Telemetry is not pinned off. **Confirmed:** the README documents a `telemetry` feature switch (`GROK_TELEMETRY_ENABLED`) and says builds from the public source tree carry no telemetry defaults. **Observed:** Relmio's `requirements.toml` does not set it. **Open:** the official npm binary's default. The CLI runs only for sign-in and sign-out.
13. Third-party models may appear in the catalog. **Confirmed:** Grok Build 2.x lists third-party models by plan, billed from prepaid credit and provided by Anysphere (X-Subscription terms §1). **Observed:** Relmio passes through any visible catalog entry (`src/supergrok/chat.js:91-106`). **Open:** whether a 1.0.13 session's catalog can list them.
14. The policy file matches the documentation. **Confirmed:** the documented deny filters are `Bash`, `Edit`, `Read`, `Grep`, `MCPTool`, `WebFetch` and `WebSearch`, and the always-approve lock "is honored only from root-owned sources". **Observed:** Relmio writes exactly those denies and the lock to a root-owned `/etc/grok/requirements.toml` (`src/domain/local-endpoints.js:8-24,167-169`).
15. One claim outside the five files needs rewording. `docs/local-n8n-xai-spec.md:10-13` says the route has no "client-ID reuse". **Observed:** Relmio copies no client ID, but it sends a token issued to the Grok CLI's client and labels it `xai-grok-cli` (`src/supergrok/session.js:25`; `src/supergrok/chat.js:81`). Suggested wording: "No client ID is copied into Relmio; requests use the CLI's own session token."

## Mismatches and proposed wording

Each item gives the location and replacement text. Keep the 2026-09-05 route decision unchanged as a historical record.

### README.md

1. `README.md:32-36` (source-check links). Add after the Claude sentence:

   > The [2026-12-11 xAI source check](docs/xai-source-check-2026-12-11.md) covers the SuperGrok path. SpaceXSI (xAI) has not approved it, and whether its terms allow this use is unresolved.

2. `README.md:596-603`. Current: "uses official OAuth with your eligible subscription" and "The current account catalog listed `grok-4.6` and `grok-4.5`". SpaceXSI defines no eligible subscription for this route, the catalog statement dates from September 6, and the paragraph omits usage charges. Replace the paragraph with:

   > Relmio's experimental adapter for your Grok account (called **SuperGrok** in these docs) signs in through the official Grok CLI's device sign-in. Requests count against that account's plan. On The X Subscription, Grok and Grok Build share one weekly usage pool, and usage beyond it is paid from prepaid credit if you have credit or Auto Top-up; you can set a monthly cap in your Grok billing settings. Local apps and n8n use `/v1/chat/completions` and a separate local Relmio bearer. On September 6, 2026, one account's catalog listed `grok-4.6` and `grok-4.5`. SpaceXSI now also lists Grok 4.7 for Grok Build, so use the names your own catalog returns. A listed model is not proof that it supports tools. In September 2026, explicit `grok-4.6` passed the n8n Assistant node-catalog tool and a Calculator workflow (`317 × 29 = 9193`). `grok-build` is a legacy alias and does not say which model answers. Existing n8n is never reconfigured or restarted by this setup. No xAI API key is requested.

3. After that paragraph, add a warning modelled on the Claude warning at `README.md:238-257`:

   > [!WARNING]
   > Experimental; not affiliated with, endorsed by or approved by SpaceX Super Intelligence LLC (SpaceXSI, xAI). Use only your own Grok account for your own work. SpaceXSI's terms say you "may not share your account credentials or make your account available to anyone else", and its Acceptable Use Policy prohibits "Accessing the Services through unauthorized automated or non-human means, whether through a bot, script, or otherwise." SpaceXSI points scripts and CI to API keys, and it has announced subscription sign-in for some named open-source agents. None of its sources covers Relmio, n8n, or an app that reuses the Grok CLI's session, so whether this use is allowed is unresolved. Anyone who can run workflows in your n8n can use your Grok account through this connection. SpaceXSI may block this use at any time. See the [source check](docs/xai-source-check-2026-12-11.md).

4. `README.md:677-682`. Current: "The direct HTTP handler reads only that runtime's marked session to call xAI's documented CLI chat proxy." Replace the paragraph with:

   > The experimental SuperGrok adapter uses the pinned official Grok CLI (1.0.13) for device sign-in and sign-out in its own private volume. For each request, the HTTP handler reads the access token the CLI saved there and sends it to `cli-chat-proxy.grok.com`, the proxy the Grok CLI uses for inference. SpaceXSI's open-source Grok Build README shows this call for `grok login` credentials. Its product documentation and terms do not cover third-party apps making it. Relmio does not inspect another app's credentials, import tokens, replay browser cookies, accept an xAI API key or refresh tokens. The CLI is the only process that writes credentials.

5. `README.md:727-745` (Legal). Add after line 730:

   > Relmio is not affiliated with, endorsed by, or sponsored by SpaceX Super Intelligence LLC (SpaceXSI, xAI). Grok and SuperGrok are SpaceXSI marks; Relmio uses them only to name the account its adapter signs in to. You are responsible for following SpaceXSI's [Terms of Service](https://x.ai/legal/terms-of-service), [Acceptable Use Policy](https://x.ai/legal/acceptable-use-policy) and any plan terms that apply to your account.

### npm/README.md

1. `npm/README.md:29-43`: add the sentence from README item 1, linking `https://github.com/Demonbane18/relmio/blob/main/docs/xai-source-check-2026-12-11.md`.
2. `npm/README.md:571-578`: same replacement as README item 2, followed by the README item 3 warning with the GitHub link.
3. `npm/README.md:637-642`: same replacement as README item 4.
4. The file has no legal section. Add `## Legal` before `## Support` with the README item 5 paragraph.

### docs/local-endpoints.md

1. `docs/local-endpoints.md:59-64`: same replacement as README item 4.
2. `docs/local-endpoints.md:66-67`. Current: "Local apps use `/v1/chat/completions` with model `grok-build`", which conflicts with the README's advice to use catalog names. Replace with:

   > Local apps use `/v1/chat/completions` with a model name from the account catalog, or the legacy alias `grok-build`, and a separate Relmio client bearer.

3. `docs/local-endpoints.md:79-80`. Add after "fall back to API-key billing.":

   > Relmio cannot stop SpaceXSI from charging usage beyond your weekly pool to prepaid credit. Use the spending controls in your Grok billing settings.

4. `docs/local-endpoints.md:353-356` (SuperGrok OAuth for n8n). Add:

   > Anyone who can run workflows in the selected n8n can use your Grok account through this connection, including scheduled and webhook runs while you are away. SpaceXSI's terms do not allow making your account available to anyone else, so keep that n8n and its credentials to yourself. SpaceXSI has not approved this connection; see the [2026-12-11 xAI source check](xai-source-check-2026-12-11.md).

5. `docs/local-endpoints.md:616-618`. Current: "the current live account listed `grok-4.6` and `grok-4.5`". Replace that sentence and add the streaming note:

   > On September 6, 2026, one live account listed `grok-4.6` and `grok-4.5`; SpaceXSI now also lists Grok 4.7 for Grok Build. A listing is not per-model tool proof. SpaceXSI's Grok Build README says most models behind the proxy only support streaming, so send `stream: true` unless you have tested non-streaming with your model.

6. `docs/local-endpoints.md:629-632`. Current: "`relmio grok logout` explicitly signs this runtime out". Replace with:

   > `relmio grok logout` runs the official `grok logout`, which SpaceXSI describes as "Sign out and clear cached credentials." SpaceXSI does not say whether it also ends the session on its servers. To end other sessions, use the session controls at accounts.x.ai. It does not affect another application's account.

7. `docs/local-endpoints.md:637-638`. Current: "Expiry requires another explicit official sign-in." Replace with:

   > SpaceXSI's Grok Build README says `auth.json` tokens expire after 7 days. Relmio never refreshes them and stops using a token one minute before its saved expiry, so requests fail with `login_required` until you sign in again.

8. `docs/local-endpoints.md:640`. Current: "The generated image pins the executable for credential actions." Replace with:

   > The generated image pins Grok CLI 1.0.13, released August 28, 2026, for credential actions. Since November 30, 2026, SpaceXSI calls the 1.x line the legacy Grok CLI and ships Grok Build 2.x as the new CLI. Relmio has not tested 2.x.

### docs/vps-supergrok.md

1. `docs/vps-supergrok.md:3-6`. Add:

   > The companion signs in to your own Grok account with the official CLI and uses that account's plan for every n8n request. SpaceXSI (xAI) has not approved this use; see the [2026-12-11 xAI source check](xai-source-check-2026-12-11.md).

2. `docs/vps-supergrok.md:23-26` (step 5). Add:

   > Relmio does not show which Grok account signed in, so sign in with the account you mean to use.

3. `docs/vps-supergrok.md:98-99`. Current: "an eligible Grok account". Replace with:

   > a Grok account with Grok Build access. SpaceXSI does not document which plans its CLI proxy accepts for this use.

4. `docs/vps-supergrok.md:106-112`. Add after the first sentence:

   > Anyone who can run workflows in this n8n can use your Grok account through the companion, including scheduled and webhook runs. SpaceXSI's terms do not allow making your account available to anyone else, and its Acceptable Use Policy prohibits unauthorized automated access. Whether this companion fits those terms is unresolved. On The X Subscription, usage counts against your weekly pool and can draw prepaid credit after it.

### docs/security.md

1. `docs/security.md:57-62`: same replacement as README item 4.
2. Add a subsection after `docs/security.md:501`, at the end of Claude companion custody:

   > ### SuperGrok companion custody
   >
   > The experimental SuperGrok runtime (**Grok on this computer**, **Grok for n8n**, **Grok on my server**) runs the pinned official Grok CLI 1.0.13 for sign-in and sign-out, and Relmio's handler for requests.
   >
   > - **Session volume.** The CLI saves its login in `auth.json` in the `grok-home` Docker volume, mounted at `/home/node/.grok`. Relmio adds only `.relmio-fresh-session.json`, which holds a schema number and the install ID. Root, Docker administrators and anyone with a backup of the volume can read the login. On Linux without user-namespace remapping, so can an unconfined host process running as `1000:1000`.
   > - **What Relmio reads.** For each request the handler opens `auth.json` without following links, checks the owner-only mode and size, and uses only the access token and its expiry. The file can also hold a refresh token; Relmio parses it with the rest of the file and does not use it.
   > - **What leaves the machine.** Requests go to `cli-chat-proxy.grok.com` with the access token, the CLI's `xai-grok-cli` token type, the pinned CLI version and headless-mode headers, a `relmio` client identifier and a `relmio/<version> grok/1.0.13` user agent. The body carries the n8n messages, any image URLs or image data, tool definitions and tool results. Before a request that names a model other than `grok-build`, the handler also fetches the account catalog.
   > - **Sign-in output.** On this computer the CLI prints the sign-in link and code in your terminal. On a VPS, Relmio reads the last 60 lines of the sign-in container's log over SSH and shows only the link, without its query, and the code. Docker keeps that log on the VPS until the next sign-in or sign-out, or removal.
   > - **Relmio key.** An independent 32-byte bearer. Relmio stores only its SHA-256, and the plaintext appears once. It lets any holder on the companion's network spend your Grok usage and send content under your account. It does not reveal the Grok login.
   > - **Logs.** The handler writes no request logs, and error responses carry fixed codes. n8n's execution history may keep prompts and replies, depending on your n8n settings.
   > - **Provider side.** SpaceXSI receives sign-in, sign-out and inference traffic under the terms of your Grok plan. On consumer plans you choose whether your content trains its models, and SpaceXSI may still use content for safety and security after an opt-out. Zero data retention is a team or enterprise setting.

3. Add after `docs/security.md:857`, at the end of Policy evidence and scope:

   > ### xAI policy evidence
   >
   > The [2026-12-11 xAI source check](xai-source-check-2026-12-11.md) compares SpaceXSI's (xAI) sources with the SuperGrok runtime.
   >
   > | Recorded source finding | Scope |
   > | --- | --- |
   > | The Acceptable Use Policy, effective August 14, 2026, prohibits "Accessing the Services through unauthorized automated or non-human means, whether through a bot, script, or otherwise" and circumventing rate limits. | Whether a companion that reuses the Grok CLI's session for n8n counts as authorized is open. |
   > | The Terms of Service, last updated October 27, 2026, say you "may not share your account credentials or make your account available to anyone else". | Anyone who can run workflows in the selected n8n can use the account through the companion. |
   > | Grok Build lists device-code sign-in for "SSH sessions, containers, headless hosts" and API keys for "Scripts, CI/CD, headless automation". | Relmio uses device sign-in for an unattended companion and offers no API-key path. |
   > | The open-source Grok Build README shows calling `cli-chat-proxy.grok.com` with `grok login` credentials. | Product documentation and terms do not cover third-party apps doing this. No SpaceXSI approval is claimed. |
   >
   > These are source observations, not legal advice or a terms compliance determination.

### Outside the five files

- `src/ui/index.html:163-165` and `src/ui/local.html:363-365,394-398,460` ask for "a SuperGrok subscription", and the VPS card shows **Official sign-in**. SpaceXSI says Grok Build does not require a subscription, and SuperGrok is now one of several plans. Suggested card text: "You need a Grok account with Grok Build access." Rename the badge **Official CLI sign-in** and add "Not endorsed by SpaceXSI" to the detail text.
- `docs/local-n8n-xai-spec.md:10-13`: see Finding 15.

## Remaining unknowns and acceptance boundary

- No sign-in, model request, token expiry, logout or revocation was run for this check. No `auth.json` was opened, so the stored fields and scopes are known only from Relmio's parser and SpaceXSI's README.
- How SpaceXSI classifies this use under the AUP, the Terms and the Enterprise terms is open. So is permission for the option names.
- Sources conflict on the Grok API. The Builders page lists the Grok API under "Everything you need to build, under one account with one shared usage pool", and the pricing page shows "Grok API access" included from Plus. The Grok Build models page says "The Grok API is billed separately and doesn't draw from the pool", and the accounts FAQ says "the billing is separate for Grok and Grok API".
- It is open whether proxy requests draw from the pool at TUI rates, return 429 or charge credit when the pool runs out, appear in account history, follow the training setting, or are logged at the inference layer.
- It is open whether 1.0.13, its `auth.json` format, its headers and the proxy will keep working, and whether 2.x supports the same headless device sign-in in a container.
- No Grok for Builders terms were found, and the application form was not read.
- Secondary claims that third-party apps reuse the CLI's client registration are unverified.
- Wizard pages beyond the cited cards, other docs and deployed behavior were not reviewed in full. Line references identify the read-only v0.25.1 checkout.
- No files were edited. No credentials were opened. No sign-in, provider API call, form submission, SSH, Docker, browser run, test or build was performed. Public npm registry metadata and GitHub pages were read without credentials.

## Addendum, 2026-12-22

The [X-Subscription Terms](https://spacexsi.com/legal/x-subscription-terms-of-service)
updated December 21 now say in §4: “Subject to disclosures or user settings,
your User Content may be used to improve our products and services and train
our models or third-party models.” The [October 27 version](https://spacexsi.com/legal/x-subscription-terms-of-service/previous-2026-10-27)
explicitly offered a logged-in choice. The ordinary [Consumer Terms](https://spacexsi.com/legal/terms-of-service)
(October 27) still offer a choice. Safety, security and evaluation uses can
continue after an opt-out. The [Privacy Policy](https://spacexsi.com/legal/privacy-policy)
(December 11) describes Grok Bot attribution sharing with Anysphere. The
review found no evidence that this tracking applies to Relmio.

Section 1 of the December 21 terms describes transmission to third-party
model providers, including Anysphere. The [usage limits guide](https://docs.grok.com/x-subscription/usage-limits)
(no revision date shown) says these models “draw from your prepaid additional
usage credits from the first request, even when your weekly pool still has
room.” `src/supergrok/chat.js` keeps model IDs but labels every listing
`owned_by: xai`. The review did not establish whether this CLI lists such
models, how proxy traffic is billed or treated for training, or whether
SpaceXSI authorizes this use.
