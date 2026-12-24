# OpenAI source check, 2026-12-23

Scope: refreshing the ChatGPT sign-in of an installed connection, on a server
or on this computer, with the app that connection already has in ChatGPT. The
change also updates ChatGPT connections on this computer in place and tries
failed connections to OpenAI again. This record compares OpenAI's public pages
with the code. It used no real account. The flow was tested against a stand-in
for OpenAI, not against OpenAI.

It adds to the [2026-12-22 record](openai-source-check-2026-12-22.md). Rows
that are not repeated here did not change.

## Decision

OpenAI documents this route: a later sign-in reuses the saved client ID, and
each host uses its own host ID. That replaces the earlier workaround, which
made a new registration for every refresh and so added another app in ChatGPT.
Identity sign-in, permission to use the plan and model capability remain
separate checks. This record does not establish OpenAI approval, Terms
compliance or permission to run a general-purpose gateway.

## Sources and dates

Retrieved December 23, 2026. Dates are as displayed.

| Source | Displayed date | Compared with December 22 |
| --- | --- | --- |
| [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt) | Updated 22 days ago | No change found |
| [Using your plan in other apps](https://help.openai.com/articles/20001542) | Updated 4 days ago | No change found |
| [Managing active sessions](https://help.openai.com/articles/20001257) | Updated 11 days ago | No change found |
| [SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/), [Service Terms](https://openai.com/policies/service-terms/) | Effective November 4; updated December 14, 2026 | No change found |
| [Usage Policies](https://openai.com/policies/usage-policies/), [Terms of Use](https://openai.com/policies/terms-of-use/), [Privacy Policy](https://openai.com/policies/privacy-policy/) | Effective December 17; effective January 1; updated December 10, 2026 | No change found |
| SIWC guides: [overview](https://developers.openai.com/siwc/token-sharing-open-source.md), [sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md), [accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions.md), [self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms.md), [tokens](https://developers.openai.com/siwc/token-sharing-open-source/token-reference.md), [errors](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery.md), [preview limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md), [UI guidelines](https://developers.openai.com/siwc/ui-ux-guidelines.md) | None shown | Quoted sentences unchanged; a full comparison is not possible without dates |

## What the sources say about a refresh

- **Client ID.** "Later sign-ins reuse the saved client ID" (overview). For a
  VM: "Use its own host ID for its next authorization" (self-hosted VMs). One
  client can serve several hosts for the same user and workspace, but "each
  host must have its own distinct host identifier" (overview). Relmio sends the
  installed connection's own client ID and host ID.
- **Hints.** A retained ID token may be sent as `id_token_hint` and "a saved
  email may also be sent as `login_hint`" (accounts and sessions). Relmio sends
  only the email, because the ID token stays with the installed connection.
- **Apps listed in ChatGPT.** Under **Settings > Security and login > Login
  connections > Sign in with ChatGPT**, select the app, then **Manage
  connection** and **Disconnect** (plan article). Entries used only for sign-in
  may not show it. A person can edit the app's name before approving it.
  Signing out in an app does not delete its registered client.

## Three separate checks

1. **Identity.** Relmio verifies the signature, issuer, audience, nonce and
   subject before it saves anything. The subject must be the installed
   account's, or Relmio refuses and changes nothing. It does not check
   `email_verified`, so it does not call an email verified.
2. **Permission.** The scopes are unchanged:
   `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`.
   A refresh is saved only if OpenAI grants the plan scope again. Background
   use needs express consent (SIWC Terms §3.1), so the final confirmation names
   the account, the place and the background use.
3. **Capability.** A refreshed sign-in proves no model, image or speech
   feature. SIWC still excludes audio input and transcription, and Relmio has
   no speech route.

## Data handling and receiving parties

| Step | What Relmio reads, stores, transmits and logs |
| --- | --- |
| Read the connection | A fixed program inside the installed connection returns its registration ID, client ID, issuer, subject, optional email, host ID and generation. It returns no token. |
| Sign in | OpenAI receives the client ID, host ID, the email as a hint, the scopes, then the code and verifier. The email can appear in the browser's history, because it is part of the sign-in address. |
| Save | This computer verifies the identity, then hands the new ID, access and refresh tokens to the installed connection: over the verified SSH connection to a server, or through local Docker on this computer. The tokens travel on standard input, not in a command line. The connection replaces its session in `/docker/n8n-openai-oauth/siwc` on the server, or in its own Docker volume (`siwc-store`) on this computer. The wizard keeps no copy. |
| Retry | Relmio repeats a request to OpenAI, up to five times, only when the connection was never opened, or when the request can be repeated safely. This covers a sign-in, a token refresh, the model list and a request from n8n. A token refresh or a request from n8n is repeated only if it was never sent. No further recipient is added. No OpenAI page covers repeating a code exchange that timed out. |
| Late return | After a sign-in that ran out of time, its address on `127.0.0.1` stays open for up to an hour and shows a page that leads back to Relmio. Relmio does not use, save or log what ChatGPT sends there. |
| Logs | Nothing is added. Failures use fixed texts without account details. |

Receiving parties: OpenAI, the browser, this computer, the server with its
administrators and readable backups. n8n receives no OpenAI token. Its Relmio
key does not change.

## Read again on December 24, 2026

The last two rows above changed on December 24, so the pages that apply to them
were fetched again: the
[Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt)
article (still shown as updated 22 days ago), the
[sign-in guide](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md)
and the
[errors guide](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery.md).

- **Late return.** The sign-in guide says to start the listener before the
  browser opens and to keep the attempt's values "until the callback completes".
  It does not say when to close the listener.
- **Retry.** The errors guide asks for "bounded backoff" after temporary
  failures. Relmio stops after five tries.
- Scopes, recipients, stored data and logs did not change.

## Open points

- No page says whether a sign-in on one host ends the session of another host
  that uses the same client ID.
- No page says what **Disconnect** does to a saved client ID. The replacement
  route stays available in case OpenAI rejects one.
- Relmio does not revoke the refresh token that a refresh replaces, nor new
  tokens that could not be saved. OpenAI documents a 30-day life for refresh
  tokens.
- SIWC Terms §1 requires persistent token storage to be "local and under the
  user's control, not in a remote or managed environment". §3.1 bars
  transferring tokens "except for token handling expressly permitted by these
  Terms". The accounts guide allows "protected local or self-hosted runtime
  storage" and the VM guide describes a transfer. A refresh sends tokens to the
  server just as an install does, so the open question from December 22
  remains.
- Whether an n8n endpoint counts as the "connected application" in §3.1 also
  remains open.
