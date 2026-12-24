# SuperGrok for n8n on a VPS

Since Relmio 0.14.0, the browser wizard can set up a private SuperGrok companion
on an existing n8n VPS. It does not require or read ChatGPT credentials. It uses
the same pinned official Grok CLI, fresh-session reader, Chat Completions
adapter, and account model discovery as local n8n.

The companion signs in to your own Grok account with the official CLI and uses
that account's plan for every n8n request. SpaceXSI (xAI) has not approved this
use; see the [2026-12-11 xAI source check](xai-source-check-2026-12-11.md).

Run `relmio vps`, then choose **On my server** and **Grok**. If you are already
connected for ChatGPT, open **Manage**, **Server** and choose **Grok** there.
That link keeps the current wizard's verified SSH connection. ChatGPT sign-in is
not required for this flow.

1. **Connect your server.** Type the **Server address** and press **Continue**.
   Compare the host fingerprint independently, then tick **The codes match. This
   is my server.** Type the password and press **Connect**, or choose **Local SSH
   agent** under **More options**. This credential-bearing route requires a
   verified direct UID-0 account; a passwordless `sudo -n` session from the
   local model page cannot manage SuperGrok. Do not enable root/password SSH to
   bypass that boundary.
2. **Found your n8n** shows the n8n container Relmio picked. **Change** lets you
   pick another one or its Docker network. Press **Continue**.
3. **Ready to install** names the server. Tick **My n8n workflows may use my
   SuperGrok plan** and press **Install**. Nothing is written before that.
4. **Sign in with Grok.** Press **Sign in**, then **Open Grok** and enter the
   displayed code on the official page. A fresh session stays inside the
   companion's Docker volume on the VPS. No local/Mac provider session is
   uploaded. Relmio does not show which Grok account signed in, so sign in with
   the account you mean to use.
5. **Now connect n8n.** Save the newly generated Relmio key directly into an n8n
   OpenAI credential. Its Base URL is `http://n8n-supergrok:14502/v1`. The Relmio
   key is not an xAI API key; it is shown only in the current browser session.
6. Open **Details** and press **Check account models**. Use a returned model
   such as `grok-4.6` only when it is available to your account. A listed model
   may not support every tool.
7. **SuperGrok requires Use Responses API OFF.** In the workflow Editor, open the
   OpenAI Chat Model node and turn this switch off; also turn it off in Chat Hub's
   OpenAI provider settings. Leaving it on returns `404 not_found`. This differs
   from Relmio's **OpenAI OAuth/Codex recipe, which uses Responses API ON**.
   Recheck the switch whenever changing providers, save, and run a fresh test.
   For Assistant, use its custom OpenAI-compatible
   endpoint with the same URL, Relmio key and text model ID. Assistant's sandbox
   is a separate companion with its own prerequisites.

**Now connect n8n** shows the credential and node fields to copy in four
numbered steps. An available Custom Endpoint recipe is under **Details**, marked
as untested on your n8n version, and refers to the same Relmio key without
displaying it again.

**Copy test workflow** copies the bundled Grok example with no key or saved
Grok sign-in. Paste it onto the n8n canvas, select your credential and model,
then run it once after signing in. The copy action does not run a workflow.

Test each n8n path separately: Chat, Assistant node search, and an AI Agent with
Calculator. Ask the
Agent to call Calculator for `317 * 29`, then verify both the tool result and the
model's final answer are `9193`. Relmio does not create these workflows or replace
your existing credentials or provider selections.

## Management and safety

The companion files live in `/docker/n8n-openai-oauth/supergrok`, with a sibling
owned operation lock under the same managed root. A new shared root is
created as mode `0700` root:root. An existing folder from an earlier release
is set to mode `0700` the next time you confirm a change on that server, such
as an install, update, removal, sign-in or sign-out. Checking status,
reviewing a plan, sign-in polling and cancelling an image sign-in never
change it. That change does not reset the folder's existing group. The companion joins the
selected existing Docker network and publishes no host port. After install,
status, sign-in, sign-out and removal require the same Docker network name
and ID and the same n8n container name. They keep working if n8n is recreated
under that name on that network. A different n8n on that network is refused.
A different or recreated network is refused, and the message names
the network SuperGrok was installed on. A fresh install plan is still checked
against the reviewed n8n container. Relmio does not
modify, rebuild, stop, recreate or restart n8n, its image or Compose file.
Sibling ChatGPT and Assistant installations remain untouched.

**Manage** has **Grok sign-in**, the **n8n settings**, **Server** and **Remove**.
The wizard supports status, fresh device sign-in, cancellation of a pending
credential action, sign-out, and removal. Install, sign-out and removal show
what changes and need a confirmation. Sign-in starts when you press **Sign in**.
Removal deletes only the ownership-verified SuperGrok container,
credential-action container, auth volume and exact generated files. It leaves
the n8n network, other containers and build-image cache in place. A pending
sign-in must finish, expire or be cancelled before sign-out/removal.

Root-owned private files, content hashes, exact Docker identities, generated
resource names and ownership labels are checked before management. Name or
network-alias collisions fail closed. An exclusive operation directory and a
deterministic credential-action container prevent concurrent changes to the same
auth volume. Sign-in expires after 15 minutes; logout after one minute.

For install, sign-in and sign-out, **Details** discloses temporary root-only
mode-`0700` Buildx client state at
`/docker/n8n-openai-oauth/.supergrok-operation.lock/buildx`. Even a Compose
credential-action run can build an image, so this boundary covers those
actions, not just installation. State is created only for a confirmed
build-capable call; status, removal and sign-in cancellation do not create it.
Registry credentials are not copied, moved or printed for this state.

Verified cleanup removes only owned temporary build state. An interrupted SSH
operation or uncertain cleanup can leave
`/docker/n8n-openai-oauth/.supergrok-operation.lock` and a partial `buildx` tree.
Automatic stale-lock deletion is deliberately unsupported. An administrator
must inspect the operation, ownership and remaining state before recovery;
do not assume the lock is empty or remove it recursively to bypass a refusal.
See [operation-lock recovery](maintenance.md#vps-build-state-and-operation-lock-recovery).
An incomplete owned installation can be reviewed and removed; it is never
silently overwritten. Do not delete an existing installation merely to
recover a Relmio key until you have considered its saved Grok session.

The VPS needs existing approved direct-root SSH access, rootful Docker Engine
with Compose targeting that same local daemon (Buildx is expected; without it
the review warns and builds are untested),
standard Linux tools, outbound HTTPS for the pinned image/CLI and
provider, and a Grok account with Grok Build access. SpaceXSI does not document
which plans its CLI proxy accepts for this use. An available local SSH agent can supply
authentication, not sudo authorization. The safe root-owned, non-symlink
`/docker` parent must already exist without group/other write permission. The
shared `/docker/n8n-openai-oauth` root must be absent or already marked as
Relmio-managed; unmanaged files are not adopted automatically. See
[hosting and agent guidance](hosting-compatibility.md#ssh-agent-and-administrative-access).

The adapter remains experimental. Anyone who can run workflows in this n8n can
use your Grok account through the companion, including scheduled and webhook
runs. SpaceXSI's terms do not allow making your account available to anyone
else, and its Acceptable Use Policy prohibits unauthorized automated access.
Whether this companion fits those terms is unresolved. On The X Subscription,
Grok usage beyond the weekly pool can draw on prepaid credit. Third-party
models send data to their provider and use prepaid credit from the first
request, even with weekly usage left. Relmio labels every listed model `xai`.
Check the actual provider before use. Whether this CLI lists third-party
models and how the proxy is billed remain unknown.

Under the [X-Subscription Terms](https://spacexsi.com/legal/x-subscription-terms-of-service)
of December 21, 2026, SpaceXSI may use content to train its own or third-party
models, subject to disclosures or user settings. Safety, security and
evaluation uses can continue after an opt-out. Whether the proxy follows
that setting is unknown. See the [December 22 addendum](xai-source-check-2026-12-11.md#addendum-2026-12-22).

During the VPS handoff, the user's first Chat
test returned `404 not_found` with Responses API on. The user reported that Chat
worked after turning the switch off. That successful run was not independently
captured, and VPS Assistant and Calculator remain unverified. Local Windows live
checks for those paths do not establish acceptance on a production VPS. Review
and approve each VPS installation separately.
