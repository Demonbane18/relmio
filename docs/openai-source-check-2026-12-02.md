# OpenAI source check, 2026-12-02

Check date: 2026-12-02. Scope: Relmio 0.25.1, audit-wave-3 changes SOA-1, ARA-4, UXJ-2, SWS-1 and SSE-1. Line references identify the in-progress `relmio-audit-improvements` worktree, not a released build.

**Confirmed** means supported by current official OpenAI documentation. **Observed** means present in the inspected source. **Provisional** means the available evidence supports a narrower claim than the proposed wording. **Open** means not established by this check.

## Follow-up, 2026-12-12: local maintenance

Rechecked [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt),
[registration](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md),
[token handling](https://developers.openai.com/siwc/token-sharing-open-source/token-reference.md),
[model use](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md),
[SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) and
[privacy](https://openai.com/policies/privacy-policy/).

Ownership of an earlier installation permits limited local maintenance.
It does not renew OAuth permission or establish model or TTS access.
Resuming ChatGPT plan use requires a current runtime and existing grant.
n8n background use requires separate confirmation. Removing local credentials
does not prove that OpenAI revoked a session.

Local Docker receives the inspected image ID and minimal helper configuration.
The private temporary file contains installation, network and mount details,
not the installed environment, bearer, verifier or OAuth tokens. Cleanup can
fail or be interrupted. Account helpers can receive a registration ID and use
a protected volume. Handoff data goes through standard input. See
[maintenance](maintenance.md#update-the-runtime). No new provider, scope,
history or usage log is introduced. The registration still uses `openid
profile email offline_access resource.invoke chatgpt.tokens.use.direct` for
identity and separate plan consent. OpenAI receives authentication and
revocation requests. Permission for persistent VPS storage, intermediary use
and the separate image route remains unresolved.

## Decision

**Do not mark all five changes accepted as inspected.** The stopped-sidecar image sign-out and server-owned sign-in deadline are present. The VPS guide now explains the host-process risk, and hosted cleanup is scoped to the current site. Three owner-facing claims still need attention:

- An unclassified image-helper failure is presented as proof of an old sidecar, and an unknown result is presented as proof that revocation did not happen.
- The held-key result warns against configuring n8n, but the guide’s finish text still instructs the owner to configure n8n and run a workflow.
- The website says logging out of other ChatGPT sessions ends the retired hosted grant. OpenAI expressly excludes third-party and Codex CLI sessions from its Active sessions controls.

These are separate from the provider-permission questions. None of the five fixes establishes OpenAI approval of persistent VPS credentials, a general-purpose n8n endpoint, or the Codex image route.

## Follow-up, 2026-12-12: local diagnostics

Rechecked [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt),
[plan registration](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md),
[models](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md),
[SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) and
[privacy](https://openai.com/policies/privacy-policy/). A signed-in identity
does not grant plan use. A plan grant does not verify any model or TTS support.

`relmio doctor` reads local version, installation and Docker metadata. It
limits reads of managed files, including markers, environment files, staging
records and migration journals. It skips live account checks and requests no
OAuth scope. Only fixed findings and recommended actions go to the terminal.
It keeps no report or log and contacts no provider. Dashboard account checks
are separate. Local file checks cannot guarantee atomic path traversal or
prevent every Windows file replacement race.

The provider registry and n8n instructions contain no credentials. The
existing sign-in and plan scopes, token custody, inference recipients and
usage logging described below stay unchanged. These checks do not settle
permission for remote credential storage, an intermediary or the image route.

December 22, 2026: Rechecked the five sources above against the local
diagnostics. Doctor now reports security and update notices from the local
inventory, including checks of managed Dockerfiles and dependency locks.
It reads model download status locally. It requests no OAuth scopes, sends
nothing to OpenAI or any other provider and saves no report. The terminal
receives finding codes, versions, connection labels, known rebuild reasons
and advice. This check cannot establish model or TTS access or resolve the
permission questions above.

## Sources and dates

All fetches were public-document reads on the check date. “Success” means readable content returned; no HTTP status is inferred. Relative update dates are reproduced as displayed. No third-party page was used as evidence of OpenAI permission.

**Discovery follow-up, 2026-12-12.** Rechecked [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt),
[registration](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md),
[model use](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md),
[SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) and
[privacy](https://openai.com/policies/privacy-policy/). After verified SSH
connection, running-first discovery reads bounded Docker metadata, including
container and image identifiers and selected labels. The wizard uses these
in memory for selection and guidance. No additional provider receives this
inventory. The check stores no report, logs no raw response and requests no
OAuth scopes. Existing authentication, token storage and usage logging stay
unchanged. A running n8n establishes neither identity, permission for plan
use nor model or TTS availability. Remote credential storage and intermediary
permission remain open questions.

| Official source | Displayed date | Fetch result and scope |
| --- | --- | --- |
| [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt) | Updated: last month | Success; fetched first. Identity information, separate delegated permissions, and information OpenAI processes during authorization. |
| [Using your ChatGPT plan in other apps and sites](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) | Updated: 19 days ago | Success via [article redirect](https://help.openai.com/articles/20001542). Distinguishes sign-in, optional plan use, credit settings, app disconnection and deletion of data already received. |
| [SIWC developer documentation, official full export](https://developers.openai.com/siwc/llms-full.txt) | No revision date shown | Success. Read *Accounts and sessions*, *Registration and sign-in*, *Self-hosted VMs*, *Models and inference* and *Preview limitations*. Covers requested versus granted scopes, revocation, transfer, terminal inference events and unsupported tools. |
| [SIWC partner and OSS directory](https://learn.chatgpt.com/docs/sign-in-with-chatgpt.md) | No revision date shown | Success. Relmio was not named in the returned lists. Listing another app, including Hermes or Vercel, does not approve Relmio. Absence is not itself proof that OSS dynamic registration is unavailable. |
| [Managing active sessions in ChatGPT](https://help.openai.com/en/articles/20001257-managing-active-sessions-in-chatgpt) | Updated: 20 hours ago | Success. Active sessions does not show or manage third-party sessions, connected apps, third-party-only SIWC sessions or Codex CLI sessions. |
| [Codex authentication](https://developers.openai.com/codex/auth); [official authentication guide, Markdown](https://learn.chatgpt.com/docs/auth.md) | No revision date shown | First URL timed out; Markdown succeeded. Documents Codex device login, client credential storage, and API-key guidance for programmatic CLI use. Guidance for Codex itself does not authorize another app to use its client identity. |
| [Using Codex with your ChatGPT plan](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) | Updated: 16 hours ago | Success. Codex surfaces, workspace controls, usage and training settings. Access to Codex does not establish access to Relmio’s image route. |
| [Codex image generation](https://developers.openai.com/codex/image-generation.md); [Codex pricing](https://learn.chatgpt.com/docs/pricing.md) | No revision dates shown | Both succeeded. The built-in Codex image feature uses general Codex limits, averages 3–5 times the usage of comparable non-image turns, and is unavailable on Free. These statements describe the documented Codex feature. |
| [Images in ChatGPT](https://help.openai.com/en/articles/11084440-images-in-chatgpt) | Updated: 2 days ago | Success via [article redirect](https://help.openai.com/articles/11084440). ChatGPT’s own image feature has different availability, including Free in supported regions. |
| [Platform image generation](https://developers.openai.com/api/docs/guides/image-generation); [Markdown](https://developers.openai.com/api/docs/guides/image-generation.md) | No revision date shown | HTML reader returned no content; Markdown succeeded. Documents public Images and Responses APIs, not the Codex backend used by Relmio. |
| [Text to speech](https://developers.openai.com/api/docs/guides/text-to-speech.md) | No revision date shown | Success. Separate Speech/Realtime workflows; not a capability granted by this sign-in. |
| [Sign in with ChatGPT Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) | Effective November 4, 2026 | Success. §§1, 2.2–2.4 and 3.1 cover application identity, storage, privacy notice, consent, revocation, user control and connected-application use. |
| [Service Terms](https://openai.com/policies/service-terms/) | Updated November 13, 2026 | Success. §15 incorporates the SIWC Terms. This supersedes the November 10 revision cited in the previous record. |
| [Usage Policies](https://openai.com/policies/usage-policies/) | Effective November 20, 2026 | Success. Prior review and approval for a service enabling third parties to access models directly is **in force**. Merely using a model to power an app’s own features does not trigger that requirement. |
| [Terms of Use](https://openai.com/policies/terms-of-use/); [Europe Terms of Use](https://openai.com/policies/eu-terms-of-use/) | ROW published/effective January 1, 2026; Europe updated January 16, 2026 | Both succeeded. Individual account use, credential sharing and service restrictions; applicable terms depend on the user, not simply the VPS location. |
| [OpenAI Services Agreement](https://openai.com/policies/services-agreement/) | Updated December 1, 2025; effective January 1, 2026 | Success. Covers specified business/developer services; not automatically the agreement for a personal ChatGPT plan. |
| [Privacy Policy](https://openai.com/policies/privacy-policy/); [Europe privacy policy](https://openai.com/policies/eu-privacy-policy/) | Updated July 30 and August 24, 2026, respectively | Both succeeded. Account, content, technical and usage data; conditional recipients and retention. Business content processed under customer agreements is distinguished. |
| [OpenAI Platform data controls](https://developers.openai.com/api/docs/guides/your-data.md) | No revision date shown | Success. `store:false` is not Zero Data Retention. API-organization controls cannot be assumed for a consumer plan grant. |

## Check 1: identity sign-in

**Confirmed:** the Help Center’s identity-only description covers name, email and optional profile picture. Identity sign-in alone does not share conversations, memory, files, tokens or billing data with the external app.

**Observed:** Relmio’s text flow does more than identity-only sign-in. It requests `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct` for `https://api.openai.com/v1`. It uses a loopback Authorization Code flow with S256 PKCE, one-use state, nonce, and an issued client ID. It verifies the ID token’s signature, issuer, audience, expiry, nonce and returning subject. Its normalized identity is issuer, subject and optional email; it also retains the ID token when issued. It does not import the owner’s personal Codex credential file for text. `src/services/oauth.js:10-12,54-78,103-178,198-223`; `src/services/siwc-session.mjs:544-601,634-663`.

The OSS registration guide, not the identity-only paragraph, explains receipt of OAuth credentials for this flow. Relmio retains an ID token but does not send the recommended `id_token_hint` on returning authorization; the guide describes the resulting account-selector behavior. This is separate from validating the new identity.

## Check 2: separately approved permissions

**Confirmed:** requesting the plan scope is not receiving it. Identity can succeed without plan sharing. Plan use depends on the granted scope, account/workspace controls and applicable limits. Background use requires express consent; another person’s activity must not consume the owner’s plan. Signing out locally, revoking a renewable session, disconnecting an app in ChatGPT, and deleting provider-held data are different operations.

**Observed:** Relmio reads `chatgpt.tokens.use.direct` from the **token response**, not from the requested scopes or callback. A new verified grant can enable text use; a paused registration remains paused. Token leasing checks the owning runtime, local enablement and grant. The first-use acknowledgment, VPS background-workflow consent, final transfer confirmation and optional image consent are distinct controls. None substitutes for OpenAI consent. `src/services/siwc-session.mjs:544-619,733-757`; `src/services/installer.js:473-485`; `src/ui/index.html:605-618,878-896`; `README.md:333-350`.

**Open:** SIWC Terms §1 requires persistent Authentication Tokens to be local and user-controlled, not in a remote or managed environment. The official VM guide describes protected SSH transfer to a self-hosted VM; §3.1 allows requests from a remote runtime only the user controls. Neither the transfer guide nor a restrictive file mode settles permission for persistent VPS storage. Likewise, a private Docker network and a Relmio bearer do not prove whose activity triggered an n8n request or that the request belongs to the connected application.

**Current-release wording:** where `README.md:176-195`, `npm/README.md:174-193`, `docs/faq.md:148-183` and `docs/security.md:819-839` describe the November 20 rule as future-effective or say broadly that no approval is needed, replace that current guidance with:

> OpenAI documents dynamic registration for local open-source apps without a partner-issued client ID or client secret. Its Usage Policies, effective November 20, 2026, require prior review and approval for services that give third parties direct access to OpenAI models. An app does not need that review merely because it uses models for its own features. This check does not establish how OpenAI classifies Relmio’s n8n endpoint or that OpenAI approved it. Service Terms §15, updated November 13, 2026, incorporates the Sign in with ChatGPT Terms.

Keep the November 11 record unchanged as historical evidence.

## Check 3: model, image and TTS capability

**Confirmed:** the SIWC text guide specifies public `/v1/models` and `/v1/responses`, `store:false`, `stream:true`, and a terminal `response.completed` event for a successful request. A catalog result, healthy container, stream prefix or valid credential is insufficient. The SIWC preview lists image **generation** as unsupported; support for an image **input** is a different capability.

**Observed:** the sidecar sends eligible text requests to public Responses. Images use a second renewable session under a fixed Codex client ID, not the SIWC text token. Relmio’s image helper sends no explicit OAuth scope list and does not retain a returned granted-scope set. It does not verify that the image account matches the text account. Generation and edits use `chatgpt.com/backend-api/codex/images/...`; the sidecar checks for returned image data. No TTS route exists in this handler. `src/services/codex-images.mjs:12-25,302-330,379-446`; `src/gateway/openai-oauth-sidecar.mjs:12-27,920-972,992-1011,1032-1079`; `src/ui/index.html:605-615`.

**Provisional:** the Codex image and pricing guides support the 3–5× average and Free-plan restriction **for built-in Codex images**. They do not document third-party use of this backend or establish its billing behavior for a particular account. For `src/ui/index.html:479,610`, `docs/faq.md:108-109` and the matching VPS image note, use:

> OpenAI says built-in Codex image generation is unavailable on Free and uses included limits about 3–5 times faster, on average, than comparable turns without images. It can draw on credits after included limits are reached. OpenAI does not document availability or charges for Relmio’s image route.

## Findings by changed flow

### (a) SOA-1: sign-out with a stopped VPS sidecar

**Observed:** after confirmation, target and generation checks, and verification that the owned sidecar is stopped, Relmio invokes the image sign-out helper in a disposable Compose container using the same mounted store. It runs the image step **before** the separate SIWC sign-out. It does not start n8n or resume the sidecar. The API returns `revocation` for text and `imagesRevocation` for images. Pausing plan use does not run either sign-out. `src/domain/safety.js:122-140`; `src/services/installer.js:1404-1485,1521-1537`; `src/web/server.js:6080-6134`; `docs/vps-and-n8n.md:486-498`.

| Image result | What the code establishes |
| --- | --- |
| `confirmed` | The image revoke request returned HTTP success for the stored token and its refresh state was known good. This is not proof that all Codex sessions ended. |
| `unconfirmed` | The helper completed local cleanup but could not confirm provider revocation, including after an uncertain rotation or unreadable session. |
| `not-applicable` | The helper found no saved renewable image session to revoke. Pending local sign-in data can still have been cleared. |
| `unavailable` | A pre-add-on sidecar without the helper takes this path. **The parser also returns it for any nonzero exit without a recognized structured error.** It does not attest the sidecar’s age. |
| `unknown` | No trustworthy image result was obtained. The source does not establish whether the helper ran, cleared files, or reached OpenAI. A transport error explicitly marked `remoteOutcomeUnknown` is rethrown; there may be no completed combined result at all. |

Evidence: `src/services/codex-images.mjs:458-487`; `src/domain/codex-images.js:11-30`; `src/services/installer.js:1461-1473`; `src/ui/app.js:2627-2635`. The stopped-owner fixture itself uses a generic nonzero exit and empty output for `unavailable`: `test/installer.test.js:433-458`. The test was read, not run.

**Required wording:** replace the VPS `unknown` message with **“Relmio could not confirm the image sign-out. The saved image sign-in or its OpenAI authorization may still be active.”** Replace the same absolute wording at `src/ui/local.js:2674-2681`. For `unavailable`, use **“The image sign-out helper was unavailable. Older sidecars do not include it. Image revocation was not confirmed.”** If `unavailable` is intended to *mean exclusively* “built before the add-on,” the classifier must distinguish a missing helper from other unclassified failures; copy alone cannot establish that contract.

### (b) ARA-4: wait for the server’s sign-in result

**Observed:** both pages poll the local `/api/oauth/status` endpoint, initially at 250 ms and then at one second. Neither loop declares expiry after a fixed number of polls. Success, server error, cancellation, replacement, retry blocking or a failed status request can end the wait; the local view also drops a superseded UI generation. The OAuth service sets the default and maximum attempt deadline to 600 seconds and cancels an unfinished attempt. This is **Relmio’s text sign-in deadline**, not an OpenAI token lifetime or the separate 15-minute image device-code window. Browser scheduling and server cleanup can delay display of the result. `src/ui/app.js:394-418`; `src/ui/local.js:3726-3747`; `src/services/oauth.js:54-58,93-102,130-139,198-223`; `src/web/server.js:3774-3792,4101-4134`; `src/services/codex-images.mjs:22-25`.

No wording change needed for the pollers. If a time is shown, use **“Finish ChatGPT sign-in within 10 minutes. Relmio’s server ends an unfinished attempt; you can also choose Stop.”** Polling reads local status; it does not repeatedly submit consent or send model requests to OpenAI.

### (c) UXJ-2: held one-time key on the VPS result step

**Observed, partial:** `holdKey` is true after a finalization failure **or** when runtime state is not `running`. The main result tells the owner to save the one-time **Relmio** key, hides the plan badge, and disables the model picker and HTTP recipe. A failed catalog check alone is a different condition. `src/ui/app.js:1883-1923,1928-1956`.

The guide excludes held results from the credential, Responses and test tip selectors. Its finish text still says **“Sidecar installed. Save the credential in n8n, then run a short test workflow.”** Its next steps still say to paste the key and run a workflow. Model/recipe tips also target controls without the held-state selector; Help filters on visibility, not whether a control is disabled. `src/ui/guide/content-vps.js:528-548,572-605,625-634`; `src/ui/guide-dock.js:274-279,651-673,710-724,780-792`.

**Required held-state replacement**, in Help, the finish panel and its next steps:

> **Save the key; setup needs review.** Save the one-time Relmio key somewhere private. Do not enter it in n8n or send a test request yet. Read the result above, resolve any finalization warning, and verify that the installed sidecar is running before using the key.

Do not show the normal paste/configure/test steps or award “n8n connected” as evidence of a connection in this state. Copying the key for safekeeping is appropriate; it is not a provider token or a capability check.

### (d) SWS-1: retired hosted sign-in cleanup

**Observed:** the button now says **“Remove saved sign-in from this site.”** The handler removes the current tab’s `openai-oauth:pending-login` session-storage entry and requests deletion of the current origin’s `openai-oauth` IndexedDB database. It does not open or decrypt the saved record, call OpenAI, or enumerate other sites. It distinguishes success from blocked/unavailable storage. Other tabs can block deletion. The old Vercel hostname redirects to the canonical site; the redirect does not give the new origin access to old storage. `web/app/components/SavedSignInCleanup.tsx:5-55`; `web/app/page.tsx:123-142`; `web/vercel.json:6-28`; `docs/security.md:26-37`.

The homepage says “another Relmio address”; the security guide explicitly names previews. Use **“This clears the saved sign-in for this site only. If you signed in at `relmio.vercel.app` or a preview address, clear that address’s site data in your browser settings too.”**

**Required provider correction:** replace **“To end it there, sign out of your other sessions in ChatGPT”** at `web/app/page.tsx:139-142` with:

> This does not revoke access at OpenAI. If the connection appears under ChatGPT **Settings → Security and login → Login connections**, use **Disconnect** if available. The former demo used a Codex sign-in; logging out of other ChatGPT sessions does not confirm that grant was revoked. If you cannot identify the connection, contact OpenAI Support.

The retired hosted grant is not established to be a SIWC Login connection. Do not promise it will appear there. The current hosted `/api/chat` returns `410 Gone`, `Cache-Control: no-store`, without reading the request or contacting a provider: `web/app/api/chat/route.ts:1-16`.

### (e) SSE-1: who can read VPS sign-ins

**Observed:** the VPS and security guides now distinguish the root-owned `0700` parent from the credential store mounted inside the running container. The nested directory is `0700`, owned by `1000:1000`; credential files use owner-only permissions. The docs warn that, on Linux without Docker user-namespace remapping, an unconfined host process running as `1000:1000` can read the running container’s ChatGPT and Codex image sign-ins through `/proc/<pid>/root`. Root, Docker administrators and readable backups remain trust boundaries. `src/domain/safety.js:86-101`; `src/domain/templates.js:9-19,35-55,99-108`; `src/services/siwc-session.mjs:77-93,137-161`; `src/services/codex-images.mjs:89-150`; `docs/vps-and-n8n.md:39-57,422-430`; `docs/security.md:620-629`.

**Keep the distinction in the new docs:** “do not reuse either UID or GID 1000” is conservative deployment advice. It is not a claim that GID membership alone grants read permission to `0600` files. The actual host’s ID mapping, process-access controls and confinement were not inspected.

The image-consent screens still name only root/Docker users or backups (`src/ui/index.html:480,611`). Suggested replacement for both:

> This VPS stores renewable sign-ins. Root, Docker administrators and anyone with a readable backup can access them. On Linux without user-namespace remapping, an unconfined host process running as `1000:1000` can also read them while the sidecar runs. Do not share this VPS with untrusted users or services using those IDs.

## Data handling and receiving parties

| Boundary | Reads, stores, transmits and logs |
| --- | --- |
| Browser, local wizard and OpenAI authentication | The local wizard reads the selected registration and holds temporary state, nonce and PKCE verifier in memory. The browser sends OpenAI the client ID, initial app name, host ID, resource, six requested scopes, loopback redirect, state, nonce and challenge. The browser returns the code/state and applicable issued-client fields to the local callback. The wizard sends the code and verifier to OpenAI’s token endpoint and reads OpenAI discovery/JWKS. Password entry belongs to OpenAI’s sign-in page. Status polls return attempt ID, state, bounded failure details or a filtered account view; not the access, refresh or ID token. `src/services/oauth.js:10-34,54-78,103-178,198-223`; `src/services/siwc-session.mjs:623-663`; `src/web/server.js:3774-3792`; `src/services/local-dashboard.js:138-165`. |
| Text-session storage and transfer | The owning OS account stores `registrations/<id>.json` under `N8N_OPENAI_OAUTH_HOME` or `~/.n8n-openai-oauth`. It contains account/client/host/runtime mapping, tokens as issued, actual scopes, expiry, plan state, consent and ownership. After confirmed VPS transfer, the selected renewable record crosses SSH **stdin** to the reviewed VPS and Docker helper. The destination persists it under `/docker/n8n-openai-oauth/siwc`, mounted at `/home/node/.relmio-siwc`. The sender freezes before export and clears its tokens only after a matching receipt. Recipients are the local wizard/OS, selected SSH server, owning container and filesystem; potential readers are listed under SSE-1. `src/services/siwc-session.mjs:59-93,544-601,904-938,997-1058`; `src/services/installer.js:742-796`; `src/domain/templates.js:35-45`. |
| Image authorization and storage | The owner enters a user code at OpenAI. The sidecar exchanges the device ID/code and then authorization code/verifier with `auth.openai.com`. It reads token claims and stores a separate access/refresh pair, client and account IDs, optional email/plan, expiry and refresh state in `codex-images/session.json`; pending device ID, user code and timing go in `pending.json`. The image ID token is decoded but not saved as an ID token. The wizard receives the user code, verification URL, expiry, state, optional email/plan and last six account-ID characters, not the internal device ID or provider tokens. Image scopes are **unknown**. `src/services/codex-images.mjs:12-25,74-150,199-208,302-373,379-446`; `src/web/server.js:915-940`. |
| VPS sign-out | The local browser sends target, registration, expected generation, requested action and confirmation to the wizard. SSH carries commands and bounded results. **Provider refresh tokens stay at the owning runtime for revocation:** the image helper sends its token, type hint and fixed client ID to OpenAI’s Codex revoke endpoint; the SIWC helper separately sends its token, hint and issued client ID to the discovered OpenAI revocation endpoint. Image cleanup removes session, pending and recognized temporary records. SIWC clears token fields, disables plan use and background consent, and retains the identity/client mapping. The browser gets filtered account state and separate result enums. No prompt, image, model probe or token export is needed for these revocations. `src/services/codex-images.mjs:261-269,458-487`; `src/services/siwc-session.mjs:862-900`; `src/services/installer.js:1440-1485,1521-1537`; `src/web/server.js:6080-6134`. |
| One-time Relmio key | Relmio generates a separate random client bearer. Compose stores its SHA-256 verifier, not the plaintext or an OpenAI token. A catalog probe can receive the bearer via SSH stdin. The wizard returns the key to the owner’s browser; copying it puts it on the OS clipboard. On this VPS flow the owner, not the installer, puts it into n8n. “Held” changes instructions and controls; it does not erase or cryptographically disable the bearer. `src/services/installer.js:562-565,823-845,865-876`; `src/domain/templates.js:36-44`; `src/ui/app.js:225-253,1883-1923`; `src/ui/index.html:700-716,883-886`. |
| Actual model or image use | A separately initiated request goes from n8n/admitted private client to the sidecar. Text sends the selected SIWC bearer, model, messages/input, instructions and supported tool descriptions/results to `api.openai.com/v1/responses`; output returns to the caller. Images send the separate Codex bearer, full account ID, prompt, edit images if supplied, options, Relmio originator/user agent, turn ID and applicable residency/FedRAMP headers to the Codex backend. Image bytes return to n8n as base64. n8n receives results, **not provider tokens**; its execution history, tools and downstream workflow destinations depend on owner configuration. `src/gateway/openai-oauth-sidecar.mjs:12-38,920-972,992-1011,1032-1079`; `docs/security.md:45-51,639-648`. |
| Hosted website and ancillary recipients | The cleanup operation itself has no network recipient and does not log the old credential. Loading the site still reaches its host, Vercel, with ordinary HTTP metadata. The site’s repository chip separately requests same-origin project metadata; the site backend requests public GitHub/npm metadata. The local wizard’s star-count lookup can contact GitHub and fall back to Relmio’s website; model discovery can request public Codex version metadata from npm. None of those metadata requests carries the saved sign-in, prompt or provider token in the inspected code. `web/app/components/SavedSignInCleanup.tsx:21-49`; `web/app/components/ui/RepositoryChip.tsx:25-40`; `web/app/api/project-meta/route.ts:24-34`; `src/services/project-meta.js:7-35`; `src/services/model-discovery.mjs:26,522-538`. |
| Logs, cache and onward access | OAuth token-endpoint failures are reduced to bounded error fields. SSH captures helper stdout/stderr in process memory; the image parser does not forward raw stderr or the remote error message. The image CLI emits status/result JSON, including the user-facing code while pending; do not treat captured CLI output as universally non-sensitive. Guide progress stores tip/badge IDs in tab session storage. Text accounting stores per-registration request/model/token aggregates and recognized errors; optional probes have their own `model-checks` records. A bounded in-memory replay cache can retain assistant text and encrypted reasoning for up to six hours. These are distinct from request logs. `src/services/oauth.js:17-34`; `src/infrastructure/ssh.js:287-311`; `src/domain/codex-images.js:1-30`; `src/services/codex-images.mjs:199-208,514-535`; `src/ui/guide-dock.js:487-514`; `src/services/model-discovery.mjs:555-570,691-708,831-899`; `src/gateway/openai-oauth-sidecar.mjs:19-21,349-405,1046-1079`. |

**Logging disclosure correction:** `docs/security.md:650-654` describes all image errors as fixed text with image data removed. Some non-success responses forward bounded provider fields; the redaction list contains the two known bearers and prompt, not arbitrary image bytes or every possible echo. `src/gateway/openai-oauth-sidecar.mjs:44-67,939-961`. Replace with: **“The image sign-in helper uses fixed error messages. For some image request failures, the sidecar returns bounded OpenAI error fields after redacting the known bearer tokens and prompt. Treat errors and n8n execution logs as potentially sensitive.”**

**Confirmed provider boundary:** OpenAI describes collection of account and authorization details, requested/approved permissions, outcome, IP/device/session details and security signals; inference adds the submitted content. Depending on service, region and circumstances, its policies identify vendors, affiliates, business administrators, legal/safety recipients, transaction counterparties and other parties the user chooses to share with. Those are possible recipient categories, not evidence that each received a particular request. Neither `store:false`, local cleanup nor provider acknowledgment promises deletion of previous content, logs or backups.

## Remaining unknowns and acceptance boundary

- No live account grant, image scope, account match, model response, image output, token rotation, revocation, or effect on other Codex sessions was verified.
- OpenAI’s classification of Relmio’s VPS storage, n8n endpoint and separate Codex image integration remains open. No partner approval, intermediary approval or legal sufficiency of the pre-processing privacy notice was established.
- Actual host ID mappings, confinement, backups, browser profiles, old preview origins, infrastructure logs, OpenAI retention/training settings and workflow recipients were not inspected. Cleanup on one origin, browser profile or device says nothing about the others.
- The worktree was changing during inspection. Findings identify the cited source, not final release contents or deployed behavior. No files were edited; no credentials were opened; no sign-in, provider API call, form submission, SSH/Docker operation, browser run, test or build was performed.

## Resolution in the 0.25.1 candidate, 2026-12-02

Every required wording change above was applied before the candidate was
committed. The open questions under "Remaining unknowns" are unchanged.

- (a) SOA-1: `src/ui/app.js` and `src/ui/local.js` use the required `unknown`
  text, and `src/ui/app.js` uses the required `unavailable` text.
  `docs/vps-and-n8n.md` says `unavailable` confirms neither the sidecar's age
  nor revocation. After code review, the stopped-sidecar VPS sign-out reports
  `unavailable` only for the missing image-helper module (node exit 1 naming
  `/app/services/codex-images.mjs`); a Docker start failure or any other
  unrecognized nonzero result reports `unknown` (`src/services/installer.js`).
  The shared parser is unchanged for its other callers.
- (b) ARA-4: no wording change was needed.
- (c) UXJ-2: while the key is held, Help, the finish panel and its next steps
  show the required held-state text (`src/ui/guide/content-vps.js`). The model
  and recipe tips are hidden, and the guide neither finishes nor awards "n8n
  connected" (`src/ui/guide-dock.js`).
- (d) SWS-1: `web/app/page.tsx` uses the required cleanup-scope sentence and the
  provider correction that points to Login connections, Disconnect and OpenAI
  Support.
- (e) SSE-1: both image consent screens in `src/ui/index.html` carry the
  required `1000:1000` sentence.
- Current-release wording: `README.md`, `npm/README.md`, `docs/faq.md` and
  `docs/security.md` describe the November 20, 2026 Usage Policies rule as in
  force, using the required paragraph. The image cost text in
  `src/ui/index.html`, `docs/faq.md` and `docs/vps-and-n8n.md` follows the
  provisional wording, and the unsupported cost claim was removed from
  `docs/local-endpoints.md` and `docs/n8n-configuration.md`.
  `docs/security.md` carries the corrected image-error disclosure.