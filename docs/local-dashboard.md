# Use the local dashboard

The local dashboard is the page **On this computer**. It lists the connections
Relmio set up here, says in a few words how each one is doing, and gives you one
button when something needs you. **Home**, **Usage** and **Activity** are its
three views, and **Add an AI** starts another setup.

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
state. Answer **Where is your n8n?** and **Which AI should n8n use?**, then
follow the screens. It is safe to start on a computer with no Relmio files and
no local n8n stack; prerequisite checks and actionable errors appear in the
browser. NPX does not put `relmio` on your PATH. For a persistent dashboard,
repeat the full command with an explicit lifecycle action:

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

When you use the VPS route, go back to **Server** and press **Disconnect** as
soon as you are finished. The server also closes an authenticated SSH session
after 15 minutes of inactivity. An active VPS operation holds a bounded lease,
so discovery or an approved install is not interrupted by that idle timer.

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

**Home** shows one row for each installed connection. A row has the name, its
state, one button if you can do something about it, and a settings button that
opens its **Manage** page. Rows that need you come first. If nothing is
installed yet, the page asks **What should Relmio set up?** instead.

If Docker is off, the page says **Start Docker first** and goes on by itself
once Docker runs.

**Check again** first forgets abandoned setup drafts, staged replacements,
and tester sessions from the dashboard tab. It preserves an active SIWC sign-in
attempt. It then performs read-only discovery of the local Docker context and
versions, Relmio's fixed managed paths, ownership markers, exact Docker objects,
network and publication boundaries, Compose state, and generated health checks.
This does not change an installed service: it does not install, start, restart,
recreate, remove, or execute inside a container.

Relmio manages up to nine connections on this computer. Press the settings
button on a row to open **Manage**. Each topic there is a row of its own, and
only the ones that apply are shown.

| Name on Home | Verified address | Rows under Manage |
|---|---|---|
| **n8n** | Local n8n URL and, when enabled, the public link | **Version**, **Details**, **Remove** |
| **ChatGPT** | Private `http://n8n-openai-oauth:10531/v1` | **ChatGPT account**, **Version**, **Images**, **n8n settings**, **Details**, **Remove** |
| **Claude** | Private `http://relmio-claude:14502/v1` | **Claude sign-in**, **Your checks**, **Models**, **n8n settings**, **Details**, **Remove** |
| **Grok** | Private `http://n8n-supergrok:14502/v1` | **Grok sign-in**, **n8n settings**, **Details**, **Remove** |
| **Local model** | Private `http://n8n-local-model:11434/v1` | **Model**, **Details**, **Remove** |
| **Assistant tools** | Private Code Sandbox and optional SearXNG | **Web search**, **Details**, **Remove** |
| **Codex App Server** | Loopback WebSocket URL | **ChatGPT account**, **Version**, **Relmio key**, **Details** |
| **Codex Chat Adapter** | Loopback HTTP `/chat` URL | **ChatGPT account**, **Version**, **Relmio key**, **Test**, **Details** |
| **Grok on this computer** | Loopback Grok Chat Completions URL | **Grok sign-in**, **Relmio key**, **Details** |

**Details** has the verified address with a copy button. **Remove** names what
is deleted and what stays, and needs a tick first. For a local model it deletes
the model cache as well as the owned runtime and files.

A local model shows **Working** only after it answered a test. **Download
again** repeats the same selection and keeps what was downloaded. No model
bearer or provider sign-in is involved; the API-key value n8n requires is
ignored.

The ChatGPT connection works only inside its selected Docker network. A running
Grok container does not prove that OAuth or live inference is ready.

## Update a one-click n8n stack

When the **n8n** row says **A newer n8n is ready**, press **Update n8n**.
**Update n8n now?** shows the versions, and **Details** shows the storage it
needs. Press **Update n8n** to confirm. n8n goes offline for a few minutes.
Running workflows are interrupted and schedules continue afterwards. Public
links stay public. Leave Docker and Relmio running. Home shows the current step
when you reopen it.

If the row says **The last update did not finish**, start Docker and press
**Recover**. Other n8n actions stay unavailable until recovery finishes. To see
the kept copies, open **Manage** for n8n, then **Version**, and press **Updates
and copies**. It shows the age, size and location of each copy. Removing n8n
leaves these copies in place. **Delete backup** requires separate confirmation.
See [Upgrade an older stack](local-n8n-stack.md#upgrade-an-older-stack).

## Use the state and action matrix

A button appears only when the latest check allows that exact action for that
connection.

| The row says | What it means | What you can do |
|---|---|---|
| **Running** or **Working** | Ownership, boundary, expected resources and health checks passed. A ChatGPT row also names the account. | Nothing. Open **Manage** for more, or **Open n8n** |
| **Running, sign-in not checked** | Claude or Grok runs. Relmio learns only from **Check sign-in** or a sign-in command whether its sign-in is valid | Nothing while it answers. Otherwise open **Manage** and check the sign-in |
| **Stopped** | The exact owned service exists but is not running, for example because plan use was paused | Press **Start**. Relmio asks first if that opens a public link, or if it has to look up the account of a stopped ChatGPT connection |
| **Needs a new sign-in** | A ChatGPT connection has no usable sign-in | Press **Refresh sign-in** and sign in with the same account |
| **An update is ready** | An older Relmio version built this ChatGPT connection, or its last update was interrupted | Press **Update** |
| **A security update is ready** | A ChatGPT connection uses an older Node.js base or `ws` below 8.23.4 | Press **Update**. Do this before you resume plan use |
| **A newer n8n is ready** | The n8n that Relmio made uses an older image | Press **Update n8n** |
| **Updating now** | An n8n update is running | Press **View progress** |
| **The last update did not finish** | An n8n update was interrupted | Start Docker and press **Recover** |
| **Setup did not finish** | An earlier setup stopped partway, or the state is mixed | Press **Finish setup**, **Set up again** or **Show steps**, whichever the row offers. If that does not help, inspect without changing anything |
| **Too old, set it up again** | A Grok or Claude connection misses security fixes | Press **Set up again**, or **Show steps** and follow them. Sign-out, a new key and removal still work where offered |
| **Needs a security update** | The local model's software has a known security issue | Press **Show steps** and follow them |
| **Your checks have expired** | The Claude approval ended | Press **Renew** |
| **Starting, about a minute** | Claude starts after an install, a renewal or a Docker restart | Wait |
| **Keeps stopping** or **Not answering** | Docker reports a problem with the Claude container | Press **Get help** |
| **Downloading the model** | The local model is on its way | Wait. You can close the page |
| **The model did not load** | The download or the test failed | Press **Download again** |
| **Made by an older Relmio** | An old credential-copy sidecar was detected; it is not a verified SIWC installation and may still be running until migration is approved | **Set up again** opens a separate fresh-SIWC migration review. Only after final confirmation does Relmio stop the exact attested old service; old credential/workspace volumes remain offline and preserved. Incomplete migrations require inspection; no automatic resume or deletion occurs. |
| **Could not be checked** | Relmio could not prove a safe state | No setup or maintenance action is available for that row. Check that Docker runs, then press **Check again** |
| **Removed. Its copies are still here.** | This n8n was removed, but its update copies remain | Press **Show copies** |

After five minutes the last check is too old to act on. The buttons rest until
you press **Check again**.

Installed Codex and n8n sidecars use the selected SIWC registration. The
**ChatGPT account** row under **Manage** shows the account, whether it is signed
in, and whether plan use is on or paused, without exposing provider tokens.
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

Choose **Usage** in the navigation to see the requests sent through the ChatGPT
plan sidecar on this computer in the last 30 days. When the sidecar runs, the
page reads its counts when you open it, and **Refresh usage** reads them again.
It shows total requests and tokens, active days, the peak day, how requests
ended and the busiest models. It also shows the account, whether plan use is on,
and the last plan-usage error with what to do next. A sidecar on this computer
has no model checks, so a model counts as verified when it returned tokens in
the last 30 days.

If the sidecar is not set up or not running, the page says so and offers
no **Refresh usage**.

These are requests sent through Relmio, not your plan's usage. Relmio shows no
plan percent, reset time or credits; they stay on ChatGPT's Usage page, which
**Manage usage** opens. What the sidecar stores is in
[Request counts](security.md#request-counts).

## Rotate a local client key

Open **Manage** for Codex App Server, Codex Chat Adapter or Grok on this
computer. Open **Relmio key** and press **Make a new key**. Relmio shows the new
key and its copy button before activating it. If either cannot appear, Relmio
leaves the old key active. Go back to Home to try again.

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

**Pause plan use** stops the connection, and its row says **Stopped**. Press
**Start** to read its account and start it again. You sign out a running
connection, so start a paused one before you choose **Sign out**. A connection
that misses security fixes cannot resume until you press **Update**. To move a
connection to another ChatGPT account, sign it out, press **Start** and choose
**Use another account**. See [Replace the account on an installed
target](maintenance.md#replace-the-account-on-an-installed-target).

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
**n8n** row is different: that stack is Relmio-owned and has its own start,
update and removal checks.

On native Windows, inventory verifies the existing owner-only ACLs without
repairing them. Before a managed action changes Docker state, Relmio checks the
ACLs again and stops before the mutation if they have drifted.

## Add another connection

Press **Add an AI**. The setup has up to four steps:

1. **Choose** what to set up. **More** holds the Assistant tools, Grok for a
   local app and the Codex endpoints. What is installed already is not listed.
2. **Sign in**, only for ChatGPT. Relmio finds your n8n first and asks only if
   it can't tell which one you mean.
3. **Install.** **Ready to install** shows what happens and what stays as it
   is. **Change** beside a line lets you change it, and **Details** has the full
   plan. Tick what you agree to and press **Install**.
4. **Done** shows what to do next and any one-time value.

Press **Home** when you are done. Home then runs a fresh check. It does not
reuse the previous setup plan.


## Provider controls

Home distinguishes runtime health from provider readiness and from how fresh the
last check is. A healthy container does not prove identity verification, a
granted ChatGPT plan permission, model entitlement, or a completed request.

Press **Add an AI** and choose **ChatGPT** to select or manage saved
SIWC registrations. The sign-in screen distinguishes identity-only, plan-paused,
plan-active, signed-out, reauthorization-required, and transferred states. It
never returns provider tokens. Plan use requires the separate ChatGPT grant and
first-use confirmation; **Manage usage** opens ChatGPT settings.

SuperGrok remains a separate official CLI-managed session. Its sign-in,
catalog, and inference status do not establish ChatGPT account state or
permission.

Claude for n8n needs macOS or Linux. It is unavailable on native Windows. It is
a separate official Claude Code session in the companion's Docker volume. Sign
in in your own terminal with `relmio claude companion login`, or `npx --yes
--ignore-scripts --maxsockets=1 relmio@latest claude companion login` if you use
NPX. Relmio never handles the paste code or your Claude credentials. Setup has
two stages: **Check four things yourself**, then **Ready to install** with the
plan and the final confirmation. The Claude row shows what Docker reported:
**Running, sign-in not checked**, **Starting, about a minute**, **Keeps
stopping**, **Not answering** or **Stopped**. Starting is normal after an
install, a renewal or a Docker restart. The row says that it runs only when the
runtime is running, approval is current and the install is attested. For the other states, **Get help** points
at `docker logs relmio-claude` and, for `account_locked`, at [Shutdown and
account-lock
recovery](claude-native-prompt.md#shutdown-and-account-lock-recovery). Relmio
does not clear that lock. **Keep my Claude sign-in for a reinstall** leaves the
login volume, including any lock in it. It is not a recovery step. A listed
model does not prove sign-in: **Check sign-in** must show `loggedIn: true` and
`authMethod: "claude.ai"`. Approval expires within 7 days. Claude state does not
establish ChatGPT account state or permission. See [Claude
subscription](claude-subscription.md#claude-on-this-computer).
