# Refresh, upgrade, rollback, and uninstall

Relmio installs ChatGPT plan connections through the local browser wizard.
The wizard owns SIWC registration, protected storage, model discovery, and the
reviewed local/VPS sidecar lifecycle. Do not use older instructions that copy
`auth.json` or run `openai-oauth` directly.

## Reauthorize a ChatGPT registration

Open the local wizard with `relmio open` or start it with:

```bash
npx --yes --ignore-scripts --maxsockets=1 relmio@latest
```

Select the intended saved registration and choose **Sign in again** or
**Allow ChatGPT plan use** as shown. Reauthorization uses the same issued client
and verified subject. A new registration remains separate even when it has the
same email. If sign-in succeeds without the ChatGPT plan scope, identity stays
connected but model access remains disabled.

This covers accounts saved on this computer. A connection that is already
installed keeps its own sign-in; see
[Refresh the sign-in of an installed connection](#refresh-the-sign-in-of-an-installed-connection).

If plan use was paused locally, re-enable it only if the selected registration
still has the provider grant. The first-use plan notice must be acknowledged
before model access. **Manage usage** opens ChatGPT's usage settings.

## Install or manage the n8n sidecar

The selected n8n container and Docker network must already exist. The wizard
reviews both, requires separate consent for background workflow use, and asks
for final confirmation before a sidecar write. It does not change n8n's
credentials, Compose configuration, image, or lifecycle.

Installation generates a bearer for the private Relmio sidecar, displays it
once, and stores only its SHA-256 verifier in Compose. Enter the bearer
manually in n8n. It authorizes the sidecar, not OpenAI. The sidecar publishes
no host port.

Local and VPS installs bind the selected registration to a destination host ID
and runtime. The review also binds the exact n8n container and network IDs;
the VPS installer checks them again before its first write and before the
transfer, and a changed ID requires a new review. After setup, status and
sign-out still work if Compose recreates n8n on the original Docker network.
On a VPS, the SSH host identity must match, but the login method can change.
On this computer, use the same Docker host. You can check usage, manage
image sign-in and pause or resume plan use while n8n is stopped. You can
remove a signed-out local bridge even if the network is gone.

The wizard initializes the destination before freezing the source for
transfer. For local Codex and the local ChatGPT sidecar, it also checks the
image and prepares the temporary Compose file and its permissions first.
If those steps fail, the original session stays active. Fix the problem,
then review and resume the staged install with the same account.

The destination becomes the sole refresh owner after it returns an attested
receipt. Only then does Relmio clear the source tokens. If transfer or
receipt is uncertain, leave the sender frozen and use the reviewed recovery
below. Do not restore an old token backup, repeat the handoff blindly, or
activate both copies.

### Resume or reconcile an interrupted install

If an install stops partway, status shows it as staged. Select the account,
choose the resume action, review the plan, and confirm it. Relmio continues
the same installation without deleting data or starting a second refresh
writer. A same-account resume uses the account's current state, so turning
plan use on or off or a token refresh does not block it. Resuming after the
session already moved replaces the one-time key.

If the destination accepted the session but the sender lost the
acknowledgment, the account stays handoff-pending. Choose the reconcile
action, review it, and confirm within five minutes. Relmio reads the
destination's identity-bound receipt and finishes the handoff. Without a
receipt the sender stays frozen and needs a fresh sign-in; old tokens are
never restored. A transport failure reports an unknown remote outcome. A
different account can take over only after a confirmed "not accepted"
result; Relmio refuses if the original receipt appears, and on a VPS while a
one-off sidecar helper container is still present.

If ownership moved but a later finishing step failed, the result is partial.
It still shows the one-time key once, with a warning not to use it until the
reported issue is resolved. Relmio never restarts an old writer
automatically.

The SIWC Terms' local/user-controlled token-storage language and OpenAI's
self-hosted VM guide do not resolve persistent remote VM storage. This guide
describes Relmio's implementation, not provider approval for a VPS.

## Migrate a local credential-copy installation

An older `auth.json` credential-copy bridge is not a SIWC registration and is
never imported into the new runtime. When the local wizard detects an owned
legacy target, its separate migration review requires a fresh SIWC sign-in,
separate migration consent, and final confirmation of the exact target.

Only after confirmation does Relmio stop the attested old service. Its old
credential and workspace volumes remain offline; the replacement uses a new
registration/runtime and a new local bearer. Old history and tokens are not
merged. If any migration or stop result is uncertain, the old writer stays
stopped, retained volumes are left for inspection, and Relmio does not
automatically resume, roll back, or delete them. Do not manually copy tokens or
remove the retained volumes.

This describes the local migration path only. VPS legacy migration has its own
reviewed state and is not provider-approved by these controls. The current
source check records the separate, unresolved VPS token-storage question.

## Refresh the sign-in of an installed connection

An installed connection renews its own ChatGPT sign-in. If OpenAI stops
accepting it, or Relmio cannot confirm that a renewal worked, you sign in once
more. For a sidecar on a server, follow
[Refresh the ChatGPT sign-in](vps-and-n8n.md#refresh-the-chatgpt-sign-in).

On this computer, Home says **Needs a new sign-in** for a running ChatGPT
sidecar, Codex endpoint or Codex Chat Adapter:

1. Press **Refresh sign-in** on its row. The same button is under **Manage**,
   **ChatGPT account**.
2. **Refresh your ChatGPT sign-in?** names the account. Press **Continue with
   ChatGPT**.
3. Sign in with the same ChatGPT account and choose the same workspace.

Relmio saves the new sign-in only in the installed connection. The connection
keeps its Relmio app in ChatGPT and its Relmio key, so n8n and your clients need
no change. A running connection keeps running.

A stopped or signed-out connection says **Stopped**. Press **Start** and confirm
that Relmio may look up its account, which starts a small helper container for a
moment. Relmio then offers **Refresh sign-in** if the connection needs one. The
connection starts again afterwards. If it also misses security fixes, Relmio
reports `local_security_rebuild_required`: [update the
connection](#update-a-chatgpt-connection-on-this-computer) first, then refresh.

If you sign in with another ChatGPT account, Relmio refuses with
`siwc_account_mismatch` and changes nothing. If only plan use is paused, press
**Start** instead.

## Sign out or disable plan use on an installed target

Open **Manage** for the connection, then **ChatGPT account**, on this computer
or on your server. Press **Pause plan use** or **Sign out** and confirm. Relmio
re-attests the owned installation and stops the exact service before changing
the selected registration. If the process cannot be confirmed stopped, the
account operation does not proceed.

To use a paused connection again, press **Start**. On this computer it is on the
row on Home. On a server it is on the screen **Relmio is stopped**, and the
wizard stays connected after a pause. Starting an n8n sidecar still requires
approval for background use. On this computer, start a paused connection before
you sign it out, and a connection that misses security fixes must be
[updated](#update-a-chatgpt-connection-on-this-computer) before plan use can
resume.

Sign-out attempts provider revocation and clears local access, refresh, and ID
tokens. The account mapping remains. The result distinguishes confirmed,
unconfirmed, and not-applicable revocation. A refresh-uncertain session remains
unconfirmed even if OpenAI returns HTTP 200, because the refresh-token family
may have rotated outside the known record. If unconfirmed, disconnect Relmio
in ChatGPT settings; local cleanup is not proof of remote revocation or
provider-side deletion.

## Replace the account on an installed target

Use this to move an installed connection to another ChatGPT account. You do not
need it to [renew a sign-in](#refresh-the-sign-in-of-an-installed-connection)
or to get a [newer version](#update-the-runtime).

1. Open **Manage**, then **ChatGPT account**. On this computer press **Sign
   out**. On a server press **Switch account**, which signs out too. Confirm it.
   Pausing plan use alone does not allow replacement. The connection is
   unavailable until the replacement finishes.
2. On this computer, press **Start** on the row on Home, then **Use another
   account**. On a server the sign-in screen opens by itself. Select the other
   saved account or add it, allow plan use and acknowledge the plan notice if
   asked.
3. **Ready to install** asks you to tick **Switch to this account**, or
   **Replace the signed-out account** on a server. Read it and press
   **Install**.
4. Copy the new one-time Relmio key into your n8n OpenAI credential, and into
   the Assistant's API key if you use it, or into your client. The old key no
   longer works.

Relmio keeps the sign-out review for 15 minutes so you can finish sign-in.
It checks that the same installation is still stopped before showing the
replacement plan. On a VPS, the server, container and network must be the same.
If the review expires, start again from the stopped connection.

An account you add gets its own Relmio app in ChatGPT, and usage settings from
the old app do not carry over. The FAQ explains
[how to remove an app you no longer use](faq.md#why-do-i-see-several-relmio-apps-in-chatgpt).
The replacement cannot use the old image sign-in; see
[Image sign-in after replacement](vps-and-n8n.md#image-sign-in-after-replacement).

The old registration mapping and any Codex history or credential volumes remain
preserved separately and offline; only the new registration is activated after
review. Relmio does not transfer or merge token/history state or combine
accounts by email. If replacement state is uncertain, inspect the stopped
target and retained data; Relmio does not restore the old account automatically.

## Recover a request or transfer

- Identity-only account: request the plan grant separately in ChatGPT.
- Usage-limit error: open **Manage usage**; do not rotate accounts or switch
  billing.
- **Model-inference 503 or interrupted stream:** keep the same registration
  and follow the shown retry-later action. A partial answer is not success.
- **Token discovery fails before refresh:** no refresh POST was sent, so the
  session is unchanged; retry later as shown.
- **OpenAI could not be reached for a refresh:** Relmio tries again while no
  connection was made. If none succeeds, nothing was sent and the saved sign-in
  is unchanged; retry later.
- **Refresh POST returns 503 `temporarily_unavailable`:** the pre-refresh
  session is restored and Relmio reports retry-later. This assumes OpenAI did
  not rotate the refresh token, which OpenAI does not document.
- **Refresh POST returns another error, or its network outcome is
  uncertain:** plan use is frozen before the POST. Protected token bytes may
  remain, but the old refresh token is never retried. Complete a fresh SIWC
  sign-in for the same registration before model use. For an installed
  connection, that is **Refresh sign-in**.
- **Refresh response cannot be verified:** replacement tokens remain frozen
  with no access lease until successful authentication. `invalid_grant` clears
  unusable tokens and requires reauthorization.
- **Unconfirmed revocation after refresh uncertainty:** a successful remote
  revoke response does not clear the uncertainty; disconnect Relmio in ChatGPT
  settings.
- Unsupported capability or parameter: correct the request; do not retry it
  unchanged or expect a fallback.
- Unresolved handoff: retain the frozen source and use the reviewed resume or
  reconcile action above.

## Update the runtime

Install a newer Relmio package to update the wizard. Existing sidecars are
separate deployments; use the offered ownership-attested maintenance action
and review its target and plan before confirming. A package upgrade alone does
not replace a running sidecar. Do not apply old Dockerfile or Compose snippets
from the former credential-copy guide to an existing installation.

For local endpoints, select the exact target and use the dashboard's reviewed
management action. ChatGPT connections are
[updated in place](#update-a-chatgpt-connection-on-this-computer). For VPS,
confirm the SSH host fingerprint before authentication, review the selected
server identity, and give a separate final confirmation for remote writes.
Never publish port `10531` or change the existing n8n service to recover the
sidecar. To rebuild an installed VPS ChatGPT sidecar from the current version,
follow
[Update the installed sidecar](vps-and-n8n.md#update-the-installed-sidecar).

### Update a ChatGPT connection on this computer

This works for the ChatGPT sidecar, the Codex endpoint and the Codex Chat
Adapter:

1. On Home, the row says **An update is ready** or **A security update is
   ready**. Press **Update**. For a stopped connection, open **Manage**, then
   **Version**, and press **Update** there.
2. The question names the connection. Press **Update now**. Keep the page open;
   it takes a few minutes.

Relmio builds an image from this version's files and restarts only that
companion. The sign-in, the Relmio key and n8n stay as they are. A stopped
companion is updated and stays stopped. An ended ChatGPT sign-in does not block
the update; refresh it afterwards.

If a step fails, Relmio tries to put the old version back and says whether that
worked. If it could not, or if the update was interrupted, for example because
Docker stopped, the row still offers it. Start Docker and press **Update** again to finish it. Until then, plan use cannot
resume and you cannot create a new Relmio key for a Codex endpoint.

### Companions after a Relmio upgrade

After you upgrade Relmio, you can keep managing companions that an earlier
version set up on this computer. Before Relmio acts on a companion, it checks
that the managed files are the ones Relmio generated. That check accepts the
exact files any release from 0.20.0 on generated, so status, sign-in,
sign-out, key rotation and removal keep working. A file that was edited after
setup still fails the check.

Passing that check does not make the companion's runtime current. Relmio
0.25.1 and earlier used an older Node.js base. Both Codex endpoints and the
local ChatGPT sidecar also included `ws` versions below 8.23.4, which lack
denial-of-service fixes. SuperGrok does not include `ws`.

Home says **A security update is ready** for an affected ChatGPT connection and
**Too old, set it up again** for other affected companions. Follow the steps in
[Node.js security floors and base
images](#nodejs-security-floors-and-base-images). Sign-out, key rotation and
removal stay available where supported while the runtime image is present.
Relmio never stops the companion on its own. Relmio does not resume plan use on
an affected Codex companion or local ChatGPT sidecar until it is updated.

Credential and account maintenance for both local Codex endpoints, both local
SuperGrok targets and the local ChatGPT sidecar cannot build or pull an image.
One-off helpers use a separate image-only Compose configuration bound to the
inspected `sha256:` image ID, with `pull_policy: never` and no `build` section.
The helper keeps the managed user and resource limits. It uses the managed
network except during local ChatGPT sidecar removal, as described below. Account
operations mount only the credential volume. Initial Codex setup also creates
the state and workspace volumes. The sidecar's model catalog check mounts no
volumes. A removed tag or a platform mismatch cannot make the helper build the
old files.
Live helpers use `compose exec`. Key rotation and plan resumption require the
normal service tag before stopping the service or changing the account. They
start services with `compose up --no-build --pull never`.

Before removing a local ChatGPT sidecar, Relmio runs an offline check to
confirm the account is signed out. For a stopped sidecar, the image
sign-out helper needs outbound access to OpenAI. It uses the original network
if its ID matches, or Docker's default bridge if that network was removed or
replaced. It publishes no ports. If Relmio cannot run image sign-out, it
keeps the volume.

Relmio writes `relmio-maintenance-*/compose.json` in the system temporary
directory for a one-off helper. It contains the image ID, service name,
ownership labels, network name or mode, required volume names and paths, security
settings and limits. ChatGPT account helpers also set the storage path and
runtime ID. Relmio does not copy the installed environment, keys, verifiers
or OAuth tokens into this file. The selected registration ID goes to the
helper as a command option when needed. Protected input goes through standard
input.

On macOS and Linux, Relmio creates the directory and file with owner-only
permissions. On Windows it restricts the directory's access control list (ACL)
before writing and checks the file's ACL before starting the helper. If the
filesystem cannot enforce those Windows permissions, the helper does not run.
These protections do not isolate the file from other processes running as you
or from administrators. Relmio tries to remove the temporary directory after
each operation and retries if it is busy. If cleanup fails, you still see the
operation's result, including any warning that revocation was not confirmed.
An abrupt shutdown can also leave the directory behind. After checking that
no helper is using it, you can remove that leftover temporary directory.
Leave the managed installation and Docker volumes in place.

These forms work with Compose 2.17.0. Docker's versioned references document
[`--file` and `--project-name`](https://github.com/docker/compose/blob/v2.17.0/docs/reference/compose.md),
[`config --format json`](https://github.com/docker/compose/blob/v2.17.0/docs/reference/compose_config.md),
[`run --rm --no-deps -T --entrypoint --env --name`](https://github.com/docker/compose/blob/v2.17.0/docs/reference/compose_run.md)
and [`up --no-build --pull never`](https://github.com/docker/compose/blob/v2.17.0/docs/reference/compose_up.md).
The 2.17.0 implementation
[skips services without a build definition](https://github.com/docker/compose/blob/v2.17.0/pkg/compose/build.go)
and [skips pulls with `pull_policy: never`](https://github.com/docker/compose/blob/v2.17.0/pkg/compose/pull.go).
Maintenance does not rely on the newer `compose run --pull` flag.

If a Codex or local ChatGPT sidecar tag is missing, Relmio can still inspect,
pause or sign out of the account using the retained image. It checks the
container's original image reference and ownership labels, then verifies the
image ID and the image's own labels. This recovery cannot resume plan use. If
the image is also gone, helpers stop with `local_image_missing`. They do not
repair it by building old files. For Codex, use the separately reviewed
[missing-image
recovery](local-endpoints.md#recover-a-schema-3-codex-installation-with-no-image).
Fresh setup, **Update** and reviewed replacement are separate operations that
build this release's generated runtime.

A Claude companion keeps the Claude Code release it was built with. The
dashboard and VPS page flag older companions that lack the security fix.
You can still check status, sign out of a running companion and remove it.
Before signing in, checking models or renewing approval, [replace the
companion](claude-subscription.md#update-an-older-claude-connection) and give
n8n the new key.

When you publish a release, add its version, the Grok base image it generates
and why its runtimes need a security rebuild, if they do, to
`PREVIOUS_RELEASES` in `src/domain/local-endpoints.js`. `npm test`
fails until every published release since 0.20.0 is listed. When the Claude
Code pin moves on, keep the earlier release in `PINS` in
`src/claude/companion.js`. Any other change to a generated Compose file or
Dockerfile, or to the Grok gateway sources, breaks this check for earlier
companions, so plan how they stay manageable before you make it.

### Node.js security floors and base images

Relmio follows the Node.js security releases. It accepts Node.js 24 (24.24.0 or
newer) and Node.js 26 (26.15.1 or newer), the newest security fix of each line.
The newest advisory they cover is
<https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability>.
The hosted
installers, both Start Wizard launchers, `engines.node` and the `relmio`
startup warning use the same rule. Other release lines, including end-of-life
25, line 22 and unreleased majors, are not reused. The installers check only
the `node` program the shell runs and run only the `npx` in its folder, so npm
and Relmio use the runtime that was checked. The curl and PowerShell installers
accept it only from an absolute PATH entry. Command Prompt takes the first
`node.exe` it finds, which can be in the current folder.

Generated Docker images pin an exact tag and its multi-arch index digest:
`node:24.24.0-bookworm-slim` for both ChatGPT sidecars, both Codex images, the
Claude companion and the local-model helper, and `node:22.24.0-bookworm-slim`
for both SuperGrok images. A running companion keeps the base it was built
with until it is rebuilt:

| Companion | How it gets the patched base |
| --- | --- |
| ChatGPT sidecar on a VPS | **Update** on the screen for your server. The sign-in and key stay. |
| ChatGPT sidecar, Codex or Codex Chat Adapter on this computer | **Update** on Home. The sign-in and key stay. |
| SuperGrok (**Grok on this computer**) | **Set up again** on Home. The Grok sign-in stays; clients need the new key. |
| SuperGrok for n8n on this computer or a VPS | Remove it and set it up again, then sign in to Grok and give n8n the new key. |
| Claude on a VPS | **Make a new key** under **Manage**, or **Update** when the page offers it. The Claude login stays; give n8n the new key. |
| Claude on this computer | Remove it with **Keep my Claude sign-in for a reinstall**, then set it up again. |
| Claude bundle made with `relmio claude companion prepare` | Prepare a new bundle and build it again. |
| Local model | The helper runs only while a model downloads. Remove the model and set it up again to rebuild it. A setup that stopped before the helper was built cannot go on after an update that changed its base; remove it and set it up again. An interrupted Qwen3.5 download from 0.25.1 or earlier cannot be retried, because Ollama withdrew those files; remove it and set it up again. |

The dashboard's security-rebuild warning covers the two local Codex endpoints,
the two local SuperGrok targets and the local ChatGPT sidecar. For Claude,
the dashboard and VPS page check the Claude Code version, not the Node base.
Ownership checks remain separate from that warning, as described in
[Companions after a Relmio upgrade](#companions-after-a-relmio-upgrade).
The other targets in the table do not carry this freshness fact; follow their
listed update steps even if their status has no warning.

### When Node.js publishes a security fix

Every day the **Node.js security** workflow looks for a new
[advisory](https://nodejs.org/en/blog/vulnerability) or security release. It
opens an issue for an announcement, and another one when the release is out.
`npm run node:check` gives the same answer here.

1. Read the advisory. Node.js often announces a fix some days before its
   release. Go on when the release is out.
2. Run `npm run node:update`. It takes the newest security releases of Node.js
   22, 24 and 26 from nodejs.org, the digests of the Docker images and the
   checksums of the Windows archives. Then it changes the installers, launchers,
   images, workflows, tests and guides. If something is missing, for example
   because Docker Hub does not have the image yet, it changes nothing and says so.
   When an advisory names a version that the command does not find, add it:
   `npm run node:update -- <version>`.
3. Run `npm run docs:generate` in `web` if the command asks for it, add a line to
   `CHANGELOG.md` and run `npm run check`. A test finds places that still name
   another Node.js version, except older ones in `test/`.
4. Publish a release. npm, the website's installers and the packages use the new
   versions from then on. Installed connections get their new base as the table
   above describes.
5. n8n's image has its own Node.js. When n8n has released the fix, raise
   `LOCAL_N8N_PINS` for **n8n on this computer**, and update your own n8n.

The command keeps records: `CHANGELOG.md`, files and lines with a date like
2026-12-09, and what earlier releases were built on. When the Node.js 24 image
gets a new base, it adds `node-base` to the rebuild reasons of every entry in
`PREVIOUS_RELEASES`. The release that ships it adds its own entry with the new
`NODE_22_IMAGE` and no `node-base` reason.

## Recheck OpenAI sources

For each implementation or documentation update, fetch current official
identity, SIWC plan-use, model/limitation/error, applicable Terms, and privacy
sources. Compare the exact code path with the sources. Record what Relmio
reads, stores, transmits, and logs; scopes; data recipients; and unresolved
retention or provider requirements. Keep identity, separately granted plan
permission, and model/host capability as separate checks.

The current review is
[openai-source-check-2026-12-22.md](openai-source-check-2026-12-22.md).
Earlier dated source checks are historical implementation records. None is
legal approval, and issue #97 assigns privacy/legal copy to the owner and
counsel.

### Codex CLI 0.179.0 check, 2026-12-22

New local Codex images use [0.179.0](https://github.com/openai/codex/releases/tag/rust-v0.179.0).
Existing 0.160.0 images keep their CLI. The Linux Node.js 26 job compares
the CLI's generated App Server methods, including experimental ones, against
`test/integration/codex-schema.test.js`. Review new methods before updating
that list. The remote client needs provider discovery but cannot change the
provider, refresh credentials or switch accounts.

The [identity article](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt),
[plan permissions](https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md),
[App Server guide](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server.md),
[model guide](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md),
[preview limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md),
[SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/),
[Usage Policies](https://openai.com/policies/usage-policies/) and
[Privacy Policy](https://openai.com/policies/privacy-policy/) were checked
again. The [December 22 review](openai-source-check-2026-12-22.md) describes
the unchanged scopes, recipients, storage and logs. Identity alone does not
grant plan use. The sources do not establish permission to run a gateway,
model access, speech support or provider retention.

OpenAI receives the CLI version in the Codex User-Agent. Relmio also sends
`client_version` to `/v1/models`. The new pin raises the minimum to 0.179.0.
OpenAI [documents this parameter for gateways](https://learn.chatgpt.com/docs/enterprise/roll-out-a-gateway.md),
not how it filters the SIWC list. Without signing in, `model/list` showed
12 bundled models instead of 8, adding `gpt-6.3-astra`, `gpt-6.2-sol`,
`gpt-6.2-astra` and `gpt-6.1-terra`. That is not an account catalog.
The native client and Chat Adapter completed turns against a local test
server. No live inference, Linux sandbox or Docker policy check was made.

## Updating or rolling back AI Assistant companion images

The AI Assistant companion has no automatic remote image upgrade. Relmio never
edits the existing n8n Compose file, image, or environment, and never directly
mutates n8n as part of a companion update or rollback.

Maintainers must treat the Sandbox Service API, privileged runner, and nested
sandbox image as one compatibility unit. Before changing
`ASSISTANT_COMPANION_IMAGES` in `src/domain/assistant-templates.js`:

1. Review the official [n8n Sandbox Service release notes and source](https://github.com/n8n-io/n8n-sandbox-service), its [API](https://github.com/n8n-io/n8n-sandbox-service/pkgs/container/n8n-sandbox-service-api), [runner](https://github.com/n8n-io/n8n-sandbox-service/pkgs/container/n8n-sandbox-service-runner-dind), and [nested sandbox](https://github.com/n8n-io/n8n-sandbox-service/pkgs/container/n8n-sandbox-service-sandbox) package registries, plus the [SearXNG source](https://github.com/searxng/searxng) and [SearXNG package registry](https://github.com/searxng/searxng/pkgs/container/searxng).
2. For every candidate, verify the reviewed tag resolves to the intended OCI
   **index** digest and the required Linux platforms. Record a full immutable
   `tag@sha256:<digest>` reference; never substitute `latest`, `stable`, a
   tag-only reference, or a digest-only reference.
   Inspect each numbered or source-revision tag with the same command pattern:

   ```bash
   docker buildx imagetools inspect \
     ghcr.io/UPSTREAM/IMAGE:REVIEWED_VERSION_TAG
   ```

   Record the top-level `Digest` and required Linux platform entries from that
   output. Then repeat the inspection with the proposed full
   `tag@sha256:<digest>` reference and require the same top-level digest. This
   is maintainer evidence gathering only; it does not authorize an update to a
   running companion.
3. Update only the exact source constants, add or update a generated-Compose
   regression, and run these local release gates from the repository root:

   ```bash
   node --test \
     --test-name-pattern="immutable|floating|pinned" \
     test/assistant.test.js
   npm run check
   npm audit --audit-level=high
   npm pack --dry-run
   npm --prefix web run lint
   npm --prefix web run typecheck
   npm --prefix web run build:vercel
   npm --prefix web test
   npm --prefix web audit --audit-level=high
   ```

   Obtain a fresh security review of the exact change set after every fix.
   Release only after all gates pass.

For an already managed companion, the administrator updates Relmio locally,
reconnects and completes host-key confirmation plus read-only discovery, then
reviews the exact companion-only plan. Keep the recorded SearXNG selection
unless intentionally changing it, provide the separate final confirmation, and
then verify that only ownership-labeled companion resources changed, there are
no host-published ports, and n8n remains healthy. Do not treat a local Relmio
update as remote-upgrade authorization.

To roll back, restore the previously reviewed complete `tag@sha256` set through
the same locally updated Relmio build and separately confirmed managed update.
Repeat read-only discovery, exact-plan review, final confirmation, and the
post-update checks above. Never roll back by pulling a moving tag or by editing,
restarting, recreating, or otherwise mutating n8n.

## If n8n is upgraded

This project does not alter the n8n image. A normal n8n image update can still
change node behavior or Docker networks.

After an n8n upgrade:

1. Confirm n8n is healthy.
2. Confirm n8n still shares the original Docker network with the sidecar.
   A new network with the same name has a different ID.
3. Retry the OpenAI credential.
4. Verify one simple OpenAI Chat Model prompt.

On a VPS, the ChatGPT sidecar joins a new network of the same name when it
starts again. On this computer, Relmio will not adopt a network whose ID
changed. On the original Docker host, you can still remove an owned local companion. The
ChatGPT sidecar must already be signed out. Do not edit the ownership marker
or rebuild n8n to repair the sidecar.

## VPS build state and operation-lock recovery

After final confirmation, builds can create temporary root-only mode-`0700`
Buildx client state at these reviewed paths:

- Model install/retry:
  `/docker/n8n-openai-oauth/.local-model-operation.lock/buildx`.
- SuperGrok install/sign-in/sign-out:
  `/docker/n8n-openai-oauth/.supergrok-operation.lock/buildx`.
- Claude install/replace:
  `/docker/n8n-openai-oauth/.claude-operation.lock/buildx`.
- OpenAI bridge install/update:
  `/docker/n8n-openai-oauth/.openai-oauth-operation.lock/buildx`.

State is created lazily only for a build-capable call; an already-cached retry
needing no build, status and removal do not create it. Compose `up` is generated
with `--no-build`. SuperGrok credential-action `run` can still build, which is
why its reviewed sign-in/sign-out actions also need confinement.

Successful cleanup removes verified owned temporary state before releasing
the matching lock. If an SSH command or SFTP upload has started but its
completion cannot be confirmed (for example, the connection drops before a
verified exit status), the remote outcome is unknown. Relmio skips cleanup and
retains the operation lock and any Buildx state for administrator inspection,
even if a later SSH connection responds. A partial managed model file may
remain after an interrupted SFTP transfer. A verified nonzero exit is a known
failure and follows the ordinary reviewed cleanup path.

Every SSH command has a finite deadline: 45 minutes by default, 30 minutes for
an image build, 2 minutes for SIWC handoff acceptance, and 5 minutes for
publishing a managed file. A deadline closes that command and reports an
unknown remote outcome; Relmio does not retry it. SIWC managed files are
published through an exclusive temporary file and an atomic rename under
`/docker/n8n-openai-oauth`, never by truncating an existing file. If the
outcome of that publication is unknown, the temporary file may remain for
inspection.

A lost response while acquiring the lock also requires inspection rather than
assuming no lock exists. Do not treat the error as proof that the remote action
did not run, and do not automatically retry, remove the lock, or clear state.

Cleanup rejects symlinks, hard links, ownership, inode or mount ambiguity.
Interruption during cleanup or an uncertain cleanup result can leave the lock
and a partially cleaned state tree. If the main action also failed, that
original failure is preserved; do not assume every cleanup error means the
main action never ran.

Do **not** delete a lock blindly, recursively clear its directory, run Compose
`down`, prune Docker resources or clear model weights as an automatic repair.
An administrator must first establish that no operation still uses the lock,
inspect the exact recorded ownership and remaining state, and decide any
target-specific recovery separately. A similarly named or replaced tree is
not permission to remove it. Relmio's build-state cleanup never removes n8n
or model-cache data and does not copy, move or print registry credentials.

The managed OAuth bridge also owns a guarded `Dockerfile.dockerignore` that
allows only its Dockerfile and runtime source into the build context. A
preexisting unknown ignore file is a refusal, not an automatic overwrite.
Do not delete that file or include `auth`/sibling installations in the build
context to make a failed build proceed.

## Linux local-model acceptance harness

`dev/local-model-linux/harness.mjs` is an interactive maintainer tool for a
**separate disposable n8n fixture**, not an installer for your existing n8n.
Use a fresh dedicated checkout on a human-approved real Linux host with Node.js
24+, local rootful Docker Engine, Docker Compose 2.17+, the production model
resource budget and outbound image/model-registry access. It refuses Darwin,
remote Docker overrides/contexts and unsupported engines; it never starts
Docker Desktop or uses a production n8n instance.

### A. Ready-runtime recovery

Run from the repository root, **one command at a time**, reading the result and
any exact-target confirmation before continuing:

```sh
node dev/local-model-linux/harness.mjs preflight
node dev/local-model-linux/harness.mjs fixture
node dev/local-model-linux/harness.mjs review
node dev/local-model-linux/harness.mjs install
node dev/local-model-linux/harness.mjs wait
node dev/local-model-linux/harness.mjs reconnect
node dev/local-model-linux/harness.mjs workflow
node dev/local-model-linux/harness.mjs fault
node dev/local-model-linux/harness.mjs retry
node dev/local-model-linux/harness.mjs workflow
```

The fixture step creates its own n8n container/data volume and permits normal
n8n database initialization only after target-specific approval. The model
step uses the real production local-model service with `qwen3:0.6b`, isolated
Relmio home/state, a fresh installation ID and a private bridge with registry
egress. Nothing publishes a host port or mounts the Docker socket. The harness
does not request OAuth/API credentials or fabricate an n8n API key.

Resource review is not advertised as mutation-free: the production disk-space
probe runs a named read-only, no-network, no-mount helper and removes that
helper only after the exact **RUN-AND-REMOVE-READONLY-DISK-PROBE** approval.
Install, retry, the first workflow import and every workflow execution have
their own target-specific confirmations.

Each command is a fresh process. `reconnect` must reconstruct status without
repair/restart. The workflow imports and runs only a fixed Manual Trigger →
HTTP Request workflow in the disposable fixture through its documented n8n
CLI. It validates the actual Chat Completions result, not merely CLI exit
status. This CLI activity is a fixture-only exception: the managed installer
still never executes inside or changes your existing n8n.

The single `fault` stops only the owned model runtime after exact confirmation.
The following reviewed `retry` must preserve the cache file hashes, model
digest, cache-volume creation identity and runtime identity; it creates a new
acquisition operation. The second workflow demonstrates post-recovery
inference. Fixture n8n container/image/start/restart identities and its
network/data-volume identity must remain unchanged throughout. Cache
retention does not establish byte-offset download resumption.

### B. Interrupted cold download

Use a **different fresh checkout and fixture** from scenario A. Do not delete
an installed model merely to manufacture a cold cache:

```sh
node dev/local-model-linux/harness.mjs preflight
node dev/local-model-linux/harness.mjs fixture
node dev/local-model-linux/harness.mjs install-midpull
node dev/local-model-linux/harness.mjs reconnect
node dev/local-model-linux/harness.mjs retry
node dev/local-model-linux/harness.mjs workflow
```

`install-midpull` starts the real cold install, waits for observed positive
partial acquisition progress, and displays the exact runtime, operation and
cache identities for human approval. It rechecks that the download is still
partial after approval before stopping only that model runtime. If it
finishes too quickly or the stopped cache is already complete, the result is
**NOT-RUN**, not an interrupted-download success. Cache remains intact; there
is no automatic redownload or destructive retry to force the scenario.

The harness separately asks to create and start an exact owner-labelled,
no-network, read-only cache inspector. It requires real nonempty partial
blobs without a completed model manifest, records SHA-256 inventories, and
retains the inspector. Before the first production retry restarts the writer,
it asks again to start that inspector and requires the partial inventory and
cache/runtime identities to be unchanged. Production retry must then acquire
the catalog-approved model and pass the actual n8n workflow.

If the original partial-observation command was interrupted, the separate
`node dev/local-model-linux/harness.mjs interrupt-pull` command can reconnect
to that stage; it does not inject a second fault after a recorded interruption.
Do not use it to relabel ready-runtime recovery as a cold-download test.
Inspector lifecycle has no separate CLI command: its exact-target prompts
are part of `install-midpull`/`interrupt-pull`, `retry` and `remove-model`.

### Evidence and deliberate removal

Removal is **not automatic**. Only when you have reviewed the exact owned
targets and deliberately want to delete them, run these individually and
answer their separate interactive prompts:

```sh
node dev/local-model-linux/harness.mjs remove-model
node dev/local-model-linux/harness.mjs teardown
```

The first separately confirms/removes any retained cache inspector before
independently reviewing and deleting the attested model/cache. The second
deletes only the attested disposable fixture resources, including its n8n data.
Neither is an automatic recommendation to clean up a failed run.
Neither is a generic `docker compose down`, prune command, failure handler or cleanup trap.
There is no `--yes` or CI/environment approval bypass. Headless invocations
must hand off to a human TTY. Failure or interruption preserves resources and
evidence; an uncertain lock requires inspection, not automatic removal.

Owner-only evidence is recorded in
`dev/local-model-linux/.runtime/evidence.jsonl` with bounded output and file
size. It contains resource identities, progress and the fixed-prompt result;
review it before sharing. After approved teardown, evidence, owner marker,
isolated home and shared downloaded images intentionally remain. Use a
separate checkout for another cold run rather than deleting evidence or
reusing the marker as if the run were new.

Scenario A records `readyRuntimeRecoveryComplete`. Scenario B can record
`interruptedColdDownloadVerified:true` only after genuine partial observation,
retention before restart, reconnect, successful production retry/workflow and
separately approved removal. Its `byteOffsetResumeClaimed:false` is deliberate:
preserving partial bytes plus successful recovery does not measure resumed
network byte offsets. A failed/NOT-RUN scenario can be cleaned up after its own
approval but must not be reported as acceptance success.

**Evidence limits:** implementation-time checks observed CLI help, the
real-Linux preflight refusal on Darwin, injected guard/payload behavior and a
bounded cache-inventory process over synthetic local files. They did not run
a live Linux Docker model download, n8n workflow, interrupted pull,
SSH/provider deployment or Windows agent session. No hosted CI workflow
claims this proof: an early dispatch flag cannot approve resource identities
generated later. Full acceptance requires the separately authorized
interactive Linux runs and their recorded results.

## Roll back or disable the bridge

Stop and remove only the sidecar container:

```bash
docker compose \
  --project-name n8n-openai-oauth \
  --file /docker/n8n-openai-oauth/docker-compose.yml \
  down
```

The files and OAuth credential remain available for recovery. n8n remains
running.

In n8n, disable workflows that depend on the bridge or replace their OpenAI
credential.

## Recoverable uninstall

First run the sidecar-only `down` command above. To remove only the bridge,
stop there and disable the workflows that use it.

`/docker/n8n-openai-oauth` also holds the Claude, SuperGrok, local model and
AI Assistant companions, the shared root marker and the operation locks. Move
the whole folder to a dated backup only when none of those companions is
installed. If any are installed, remove each one from its own wizard page
first.

SuperGrok removal deletes its session volume. VPS Claude removal deletes its
login volume; **Keep my Claude sign-in for a reinstall** is only available on
this computer's local dashboard. Removing the VPS local model deletes its
cache and downloaded weights.

```bash
mv /docker/n8n-openai-oauth \
  "/docker/n8n-openai-oauth.disabled-$(date +%Y%m%d-%H%M%S)"
```

Moving the directory back restores only the bridge folder. It cannot restore
companion files or volumes already removed. Set up those companions again in
their wizard pages, including signing in again or downloading the model.
After confirming the backup is no longer required, remove it through your
normal VPS backup and retention process.

Finally, delete the unused n8n credential through the n8n interface. Never
delete or recreate the n8n container as part of this uninstall.

## Future official n8n support

As of July 28, 2026, an
[open n8n pull request](https://github.com/n8n-io/n8n/pull/29184) proposes
native OpenAI Account authentication for the OpenAI Chat Model. It is not yet
merged. If n8n later ships and documents an official equivalent, prefer the
official built-in route and retire this sidecar after testing migration.
