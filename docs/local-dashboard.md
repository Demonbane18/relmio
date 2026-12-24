# Use the local dashboard

After you start Relmio, the local dashboard rediscovers the services Relmio
manages on this computer and lists their verified connection URLs. You can copy
those URLs, open a reviewed maintenance action, or start the existing setup
wizard.

An installed Relmio command can keep this dashboard running in the background.
It does not install an operating-system login service or start at login.

## Start the dashboard

Install the published command with Node.js 24 (24.24.0 or newer) or Node.js 26
(26.15.1 or newer):

```bash
npm install --global --ignore-scripts --maxsockets=1 relmio@latest
```

Then start and open the dashboard:

```bash
relmio start
relmio open
```

You can also run the published package without a global install:

```bash
npx --yes --ignore-scripts --maxsockets=1 relmio@latest
```

That command opens the foreground wizard without creating persistent dashboard
state. On **Choose your setup**, answer where your n8n runs and which AI you
want to use, then open the setup that matches. It is safe to start on a
computer with no Relmio files and no local n8n stack; prerequisite checks and
actionable errors appear in the browser. NPX does not put `relmio` on your
PATH. For a persistent dashboard, repeat the full command with an explicit
lifecycle action:

```bash
npx --yes --ignore-scripts --maxsockets=1 relmio@latest start
npx --yes --ignore-scripts --maxsockets=1 relmio@latest status
npx --yes --ignore-scripts --maxsockets=1 relmio@latest open
npx --yes --ignore-scripts --maxsockets=1 relmio@latest stop
```

From a repository checkout with dependencies installed, run:

```bash
npm start
```

This uses the same foreground, first-run wizard behavior as the bare NPX
command. It does not initialize the persistent local dashboard before opening
the browser.

Use the [hosted install page](https://relmio.jpfusin.tech/install) when you need
the native macOS, Linux, PowerShell, or Command Prompt launcher. A hosted
launcher can use a verified temporary Node.js runtime, so it deliberately runs
Relmio as a foreground, one-shot process and removes that runtime afterward.
It does not install a persistent command. Do not run `relmio assistant` for
this page. That command opens the separate Assistant-only wizard.

`relmio vps` opens the same setup wizard as bare `relmio`. Run `relmio local`
to open the route for this computer directly.

Relmio binds the dashboard only to `127.0.0.1`. To open it, Relmio creates an
owner-only, short-lived handoff file and exchanges its one-time capability for
the active tab session. Neither the browser-launch command nor the visible
dashboard URL contains that capability.

## Manage the dashboard process

| Command | Result |
| --- | --- |
| `relmio start` | Start the owner-scoped loopback dashboard in the background without opening a browser |
| `relmio status` | Verify and report the exact dashboard process without printing its private session value |
| `relmio open` | Start the dashboard when needed and open its private local page |
| `relmio stop` | Gracefully stop only the Relmio dashboard process |

The protected on-disk publication and authenticated health response must name
the exact installed Relmio version. A dashboard from another Relmio version is never
reported as current or opened by a newer command. Before or after upgrading,
use the matching lifecycle form to check and replace it explicitly:

```bash
relmio status
relmio stop
relmio start
relmio open
```

`relmio stop` remains available only when the prior process has the compatible
control protocol, exact recorded process identity, and authenticated control
key. Relmio does not delete malformed or incompatible control state to force an
upgrade.

These commands do not start, stop, restart, rebuild, recreate, or remove n8n,
ngrok, model endpoints, bridges, Assistant companions, or unrelated
containers. `relmio stop` stops only the Relmio dashboard process, verifies
the recorded process identity, and uses its
separately authenticated loopback control endpoint. It has no PID-only kill
fallback.

Running bare `relmio` opens the foreground first-run wizard. Running `relmio
local` opts into the persistent dashboard, while `relmio vps` and `relmio
assistant` open their respective wizard route on that private dashboard
process. If automatic browser opening fails for a persistent process, fix the
operating system's default-browser launcher and run `relmio open` again;
Relmio does not print its private session value.

A same-tab reload keeps the temporary wizard capability only in the current
tab's clean GET history entry while that Relmio process remains open. The value
stays out of browser process arguments and the visible address bar. The private
file handoff is single-use and expires after 30 seconds; its independent
per-tab transfer is cleared before application startup and expires after 10
seconds. A new tab, copied clean `/local` address, or bookmark cannot reconnect;
use `relmio open` to create a fresh handoff to the active process.

When you use the VPS route, select **Disconnect from VPS** as soon as you are
finished. The server also closes an authenticated SSH session after 15 minutes
of inactivity. An active VPS operation holds a bounded lease, so discovery or
an approved install is not interrupted by that idle timer.

## Recover a local lock after a power loss

On Linux, retry the dashboard or companion action. Relmio can clear a lock
from a previous boot when it can verify that the same computer created it.
An older lock without a machine fingerprint cannot prove that after a reboot.
A different computer using the same home folder may still be working.

If Relmio cannot verify the lock, check every computer sharing the home
folder. Wait for operations to finish and use `relmio stop` on each running
dashboard. Only after confirming that no Relmio process is using the lock,
have an administrator move just that lock folder aside, then retry. If you
cannot confirm this, leave it alone.

The dashboard uses `.relmio/control.lock` and `.relmio.bootstrap.lock` under
your home folder by default. Companion operation locks use
`.relmio-local-n8n-<companion>.lock` there. Do not move the whole `.relmio`
folder, a session lock, or the Claude account lock inside its login volume.

## Upgrading an older API installation

The dashboard does not show or manage legacy API-key endpoints. Upgrading
leaves their containers and credential volumes untouched, so they can remain
running. Use the [legacy retirement guide](local-endpoints.md#retired-api-installations)
to review and stop only an exactly owned endpoint. Dashboard absence is not
proof that an old endpoint has stopped.

## Read the inventory

**Refresh status** first forgets abandoned setup drafts, staged replacements,
and tester sessions from the dashboard tab. It preserves an active SIWC sign-in
attempt. It then performs read-only discovery of the local Docker context and
versions, Relmio's fixed managed paths, ownership markers, exact Docker objects,
network and publication boundaries, Compose state, and generated health checks.
This does not change an installed service: it does not install, start, restart,
recreate, remove, or execute inside a container.

Relmio's dashboard always has these nine rows, even when nothing is installed.

| Dashboard service | Verified connection details | Actions after current attestation |
|---|---|---|
| **Codex App Server (ChatGPT plan)** | Loopback WebSocket URL | **Set up** when absent; **Refresh ChatGPT sign-in**, **Update this connection**, **Manage ChatGPT sign-out**, **Pause ChatGPT plan** or local capability rotation when offered |
| **Codex Chat Adapter** | Loopback HTTP `/chat` URL | The same actions as the Codex App Server |
| **SuperGrok** | Loopback SuperGrok Chat Completions URL | **Set up** when absent; sign-in/sign-out guidance and local capability rotation when offered |
| **Local n8n stack** | Local n8n URL and, when enabled, the authenticated public URL | **Set up** when absent. **Resume**, **Update n8n** or **Review removal** after ownership checks. **Update and backups** lists saved copies. |
| **AI Assistant tools** | Private Code Sandbox and optional SearXNG | **Set up**, manage optional search, or **Review removal** after ownership attestation |
| **ChatGPT plan sidecar** | Private `http://n8n-openai-oauth:10531/v1` | **Set up** when absent; **Refresh ChatGPT sign-in**, **Update this connection**, **Manage ChatGPT sign-out**, **Pause ChatGPT plan** or **Review removal** after current ownership attestation |
| **SuperGrok for n8n** | Private `http://n8n-supergrok:14502/v1` | **Set up**, official sign-in/sign-out guidance, or **Review removal** only when offered |
| **Claude for n8n** | Private `http://relmio-claude:14502/v1`; runtime, approved models and approval expiry | **Set up**, **Manage Claude** (check sign-in, check models, renew approval, sign out) or **Review removal** only when offered |
| **Local model for n8n** | Private `http://n8n-local-model:11434/v1`; model readiness and selected ID | **Set up**, **Review model retry**, or **Review removal** only when offered |

The local-model row distinguishes an installed runtime from a downloaded,
inference-verified model. **Review model retry** repeats the reviewed selection
and retains its cache. **Review removal** requires a separate confirmation
that deletes the model cache as well as the owned runtime and files. No model
bearer or provider sign-in is involved; the API-key value n8n requires is ignored.


Inventory copy buttons accept only verified URLs for the selected service. The OAuth
bridge works only inside its selected Docker network. Grok Build's healthy
container state does not prove that OAuth or live inference is ready.

## Update a one-click n8n stack

In **Connections**, select **Local n8n stack** and choose **Update n8n**.
Review storage and versions before confirming. n8n goes offline for a few
minutes. Running workflows are interrupted and schedules continue afterwards.
Public links stay public. Leave Docker and Relmio running. The dashboard
shows the current step when you reopen it.

If the last update was interrupted, start Docker and choose **Recover update**.
Other stack actions stay unavailable until recovery finishes. **Update and
backups** shows the age, size and location of each copy. Removing the stack
leaves these copies in place. **Delete backup** requires separate confirmation.
See [Upgrade an older stack](local-n8n-stack.md#upgrade-an-older-stack).

## Use the state and action matrix

An action appears only when the latest inventory returned the exact capability
for that service.

| State | What Relmio proved | What you can do |
|---|---|---|
| **Checking** | A new inventory is running | Wait; all actions are disabled |
| **Healthy** | Ownership, boundary, expected resources, and generated health checks passed | Use only the actions shown for that service |
| **Stopped** | The exact owned service exists but is not running | Resume the owned n8n stack when offered, inspect a stopped ChatGPT connection, or review an offered removal |
| **Needs recovery** | Managed evidence is incomplete or runtime state is mixed | Use only an explicitly attested recovery action; otherwise inspect without changing anything. If a ChatGPT connection offers **Update this connection**, choose it to finish an interrupted update |
| **Sign-in needed** | A ChatGPT connection has no usable sign-in | Choose **Refresh ChatGPT sign-in** and sign in with the same account |
| **Update available** | An older Relmio version built this ChatGPT connection, or the n8n stack uses an older image | Choose **Update this connection**, or **Update n8n** for the stack |
| **Security update needed** | A ChatGPT connection uses an older Node.js base or `ws` below 8.23.4, or the local model needs a security fix | For ChatGPT, choose **Update this connection**. Do this before you resume plan use. For the local model, follow the service details |
| **Replace with this version** | A SuperGrok or Claude companion misses security fixes | Follow the steps in the service details. Sign-out, key rotation and removal still work where offered |
| **Unavailable** | Relmio could not prove a safe state | No setup or maintenance action is available for that row |
| **Stale** | The last verified snapshot is more than five minutes old | Refresh status before using any action |
| **Not configured** | No Relmio-managed installation exists at the fixed path | Select **Set up** to open that service's reviewed setup flow |
| **Legacy ChatGPT target** | An old credential-copy sidecar was detected; it is not a verified SIWC installation and may still be running until migration is approved | **Set up** opens a separate fresh-SIWC migration review. Only after final confirmation does Relmio stop the exact attested old service; old credential/workspace volumes remain offline and preserved. Incomplete migrations require inspection; no automatic resume or deletion occurs. |

Installed Codex and n8n sidecars use the selected SIWC registration. The
**Installed ChatGPT account** panel shows the account, whether it is signed in,
and whether plan use is on or paused, without exposing provider tokens.
Sign-in, permission to use the ChatGPT plan, and an actual successful model
request remain separate checks.

A refresh and an update keep the connection's Relmio key, so n8n and your
clients need no change. If both are due, you can do either one first. Only a
stopped connection that misses security fixes must be updated first. See
[Refresh the sign-in of an installed connection](maintenance.md#refresh-the-sign-in-of-an-installed-connection)
and [Update a ChatGPT connection on this computer](maintenance.md#update-a-chatgpt-connection-on-this-computer).

For a local n8n sidecar, sign-out and plan-disable stop the exact attested
sidecar before changing its registration. If Relmio cannot confirm the stop,
the account mutation is not attempted. For a VPS sidecar, it rechecks the
selected SSH identity and Compose ownership and confirms the sidecar stopped
before the operation. Neither action changes n8n.

The first-use plan notice must be acknowledged before plan models are
available. **Manage usage** opens ChatGPT's usage settings. A plan usage-limit
error does not switch accounts or billing; follow its recovery action.

## Plan and usage

Choose **Plan and usage** in the dashboard's navigation to see the requests
sent through the ChatGPT plan sidecar on this computer in the last 30 days. When
the sidecar is healthy, the section reads its counts when you open it and
after each **Refresh status**, and **Refresh usage** reads them again. It
shows total requests and tokens, active days, the peak day, how requests
ended and the busiest models. It also shows the account, whether plan use is
on, and the last plan-usage error with what to do next. A sidecar on this
computer has no model checks, so a model counts as verified when it returned
tokens in the last 30 days.

If the sidecar is not set up or not running, the section says so and offers
no **Refresh usage**. The installed sidecar's view, shown after an install or
when you choose **Manage ChatGPT sign-out** on the dashboard, has a **Plan and
usage** disclosure that reads the counts when you open it.

These are requests sent through Relmio, not your plan's usage. Relmio shows no
plan percent, reset time or credits; they stay on ChatGPT's Usage page, which
**Manage usage** opens. What the sidecar stores is in
[Request counts](security.md#request-counts).

## Rotate a local client key

Select Codex App Server, Codex Chat Adapter or SuperGrok and choose **Rotate
local capability**. Review the change, then press **Rotate local capability**.
Relmio shows the new key and its copy button before activating it. If either
cannot appear, Relmio leaves the old key active. Return to the dashboard to
try again.

Wait for Relmio to confirm activation before using the new key. The previous
key then stops working. Copy the new key into your trusted client before
leaving the page. Rotation does not change your provider account.

## Keep credentials separate

The inventory returns sanitized account state and allowlisted URLs. It never
returns a provider access or refresh token, local client bearer, ngrok token,
Basic Auth password, n8n encryption key, or Assistant runner secret.

- A local endpoint key appears only during installation or rotation. An n8n
  sidecar key appears only during installation. Relmio stores the verifier,
  not the raw key.
- SIWC tokens stay in the protected registration owned by the local runtime or
  installed destination. Sign-out clears local tokens and reports whether
  provider revocation was confirmed.
- The Assistant sandbox key and settings appear once after setup. Dashboard
  refresh reports only whether the component is configured.
- Returning to the dashboard clears pending plans, confirmations, sign-in
  links, and one-time result values. Copy any value you need before returning.

## Distinguish the provider session from local bearers

The selected SIWC registration authorizes provider access. Local Relmio
bearers authorize a particular client surface:

- The App Server bearer grants a trusted native client a high-trust local
  JSON-RPC connection.
- The Chat Adapter bearer is limited to its read-only conversational HTTP
  route.
- The n8n sidecar bearer authorizes only the selected private Docker-network
  gateway; n8n does not receive the OpenAI token.

The App Server child receives `ACCESS_TOKEN` in its environment. A trusted
same-UID tool may inspect its own process environment or files. Treat the raw
App Server client as high trust; Relmio does not claim to isolate its own
authorized client from its process context. The Chat Adapter remains separate
and read-only.

## Keep provider accounts explicit

Each saved ChatGPT registration is bound to verified issuer, issued client ID,
and subject. Email is a display label, not a merge key. Choose the registration
you intend to use; Relmio does not maintain an account pool or change accounts
after an error.

After **Pause plan use**, you can confirm **Use ChatGPT plan** or **Sign out
and revoke** without inspecting the owner again for five minutes. A connection
that misses security fixes cannot resume until you choose **Update this
connection**. To move a connection to another ChatGPT account, sign it out and
choose **Review replacement with another account**. See
[Replace the account on an installed target](maintenance.md#replace-the-account-on-an-installed-target).

Sign-out clears local tokens and attempts provider revocation. If revocation is
unconfirmed, use ChatGPT's disconnection controls. Deleting local registration
data is not proof of provider-side revocation or deletion.

The experimental SuperGrok adapter uses the pinned official Grok CLI (1.0.13)
for device sign-in and sign-out in its own private volume. For each request,
the HTTP handler reads the access token the CLI saved there and sends it to
`cli-chat-proxy.grok.com`, the proxy the Grok CLI uses for inference. SpaceXSI
shows this call for `grok login` credentials in its open-source Grok Build
README. Its product documentation and terms do not cover third-party apps
making it. Relmio does not inspect another app's credentials, import tokens,
replay browser cookies, accept an xAI API key or refresh tokens. The CLI is the
only process that writes credentials.

Local Grok apps use `/v1/chat/completions` with a separate Relmio client
bearer. `grok-build` remains a legacy routing alias. n8n executes its own tools
and returns matching results. Browser bundles must not hold the local bearer.
Relmio does not rotate accounts or switch billing after provider errors.

## Preserve n8n operator ownership

For the OAuth bridge and Assistant tools, the selected n8n container and
Docker network remain operator-owned. Dashboard inventory rechecks their exact
identity, network membership, and health before reporting the companion as
healthy. It does not edit n8n configuration, execute inside n8n, or stop,
restart, rebuild, recreate, or change the network membership of n8n.

Bridge runtime updates, credential refreshes, and companion removal target only
the separately owned Relmio project after another review and confirmation. The
**Local n8n stack** row is a different option: that stack is Relmio-owned
and has its own resume, update and removal checks.

On native Windows, inventory verifies the existing owner-only ACLs without
repairing them. Before a managed action changes Docker state, Relmio checks the
ACLs again and stops before the mutation if they have drifted.

## Add another connection

Select **Add connection** to open the same four-step setup flow:

1. **Choose** a connection.
2. **Review** its network and credential boundary.
3. **Install** only after entering the required credential and confirming the
   current plan.
4. **Ready** shows verified connection details and any one-time value.

Use **Back to dashboard** when you are done. The dashboard then runs a fresh
inventory. It does not reuse the previous setup plan.


## Provider controls

Overview shows how many connections are installed and their names. It does not
show a constant provider-readiness card. The dashboard still distinguishes
runtime health from provider readiness and from inventory freshness. A healthy
container does not prove identity verification, a granted ChatGPT plan
permission, model entitlement, or a completed request.

Open **Add connection** and choose the ChatGPT route to select or manage saved
SIWC registrations. The account view distinguishes identity-only, plan-paused,
plan-active, signed-out, reauthorization-required, and transferred states. It
never returns provider tokens. Plan use requires the separate ChatGPT grant and
first-use confirmation; **Manage usage** opens ChatGPT settings.

SuperGrok remains a separate official CLI-managed session. Its sign-in,
catalog, and inference status do not establish ChatGPT account state or
permission.

Claude for n8n needs macOS or Linux. It is unavailable on native Windows. It
is a separate official Claude Code session in the companion's Docker volume.
Sign in in your own terminal with `relmio claude companion login`, or
`npx --yes --ignore-scripts --maxsockets=1 relmio@latest claude companion login`
if you use NPX. Relmio never handles the paste code or your Claude credentials.
Review has two stages: the four owner answers, then the plan and final
confirmation.
**Manage Claude** shows the runtime Docker reported: Running, Starting,
Restarting, Unhealthy or Stopped. **Starting. The first check takes about a
minute.** is normal after an install, a renewal or a Docker restart. The row
is Healthy only when the runtime is running, approval is current and the
install is attested. Restarting or Unhealthy is never Healthy and never
"Runtime reachable". Those states point at `docker logs relmio-claude` and,
for `account_locked`, at
[Shutdown and account-lock recovery](claude-native-prompt.md#shutdown-and-account-lock-recovery).
Relmio does not clear that lock. **Keep my Claude sign-in for a reinstall**
leaves the login volume, including any lock in it. It is not a recovery step.
A listed model does not prove sign-in: **Check sign-in** must show
`loggedIn: true` and `authMethod: "claude.ai"`. Approval expires within 7
days. Claude state does not establish ChatGPT account state or permission.
See [Claude subscription](claude-subscription.md#claude-on-this-computer).
