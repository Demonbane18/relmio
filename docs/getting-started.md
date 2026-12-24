# Getting started

Relmio sets up provider sign-in connections for local apps, private companions
for n8n, and an optional self-hosted local-model workflow. SuperGrok is available
for local apps and existing n8n deployments on the same computer or a VPS. It
uses its own official device sign-in and never requires or reads ChatGPT
credentials.
| Need | Choose | Credential |
| --- | --- | --- |
| SuperGrok for a local backend | Grok Build adapter | Official Grok CLI device sign-in and a local bearer |
| SuperGrok for existing local or VPS n8n | Private SuperGrok companion | Official Grok CLI device sign-in and a local bearer |
| Claude plan for text workflows in existing local Docker or VPS n8n (experimental) | Private Claude companion | Official Claude Code sign-in in your own terminal and a one-time local Relmio bearer |
| Trusted native Codex client | Codex App Server relay | SIWC registration and a high-trust local bearer |
| Read-only local Codex chat | Codex Chat Adapter | SIWC registration and a separate local bearer |
| ChatGPT plan use from local or self-hosted n8n | Private OpenAI-compatible sidecar | Separately granted ChatGPT plan permission and a one-time local Relmio bearer |
| n8n AI Assistant tools | Code Sandbox, with optional SearXNG | A generated sandbox key and a model credential entered in n8n |
| Provider-free model for a self-hosted n8n workflow | Local model for n8n | No provider sign-in; Ollama's required API-key field is ignored |

Identity sign-in, plan permission, and successful model access are separate.
ChatGPT sign-in is not an OpenAI Platform API key. Relmio does not import a
personal Codex login, merge accounts by email, or fall back to Platform API
billing. The website's `/api/chat` returns `410 Gone`; local SIWC setup does
not enable hosted inference. See the
[2026-10-05 source check](openai-source-check-2026-10-05.md).

For plan connections in Docker, n8n reaches its private companion with a
Relmio key: the local bearer named in the table. The companion publishes no
host port. A new ChatGPT setup needs a sign-in on this computer before you
review it. An installed one keeps its own sign-in.

![How the pieces connect: the Relmio companion on your server keeps your plan's sign-in. Your existing n8n stays unchanged and uses the Relmio key to reach the companion over a private Docker network.](../src/ui/figures/connect.svg)

Claude through your own plan is experimental, and whether Anthropic authorizes
it is unresolved; see [Policy risk](claude-subscription.md#policy-risk). For
Claude in the AI Agent, Chat Hub or the n8n AI Assistant, use
[your own Anthropic API key in n8n](claude-subscription.md#recommended-your-own-anthropic-api-key-in-n8n).
It needs no Relmio companion.

## Install

On macOS, Linux, or WSL with Node.js 24 (24.24.0 or newer) or Node.js 26
(26.15.1 or newer):

```bash
npx --yes --ignore-scripts --maxsockets=1 relmio@latest
```

`--maxsockets=1` keeps npm to one connection. Some networks stall its default of
up to 15.

The foreground wizard opens on `127.0.0.1` without creating persistent Relmio
state. On a first-run machine with no `.relmio` directory or local n8n stack, it
still opens and presents missing prerequisites in the browser. The wizard asks
one question per screen. Explanations and extra settings wait under **Details**,
**More options** and **Manage**, so you can open them when you want them.

1. **Where is your n8n?** Choose **On my server**, **On this computer** or
   **I don't have n8n yet**.
2. **Which AI should n8n use?** Choose **ChatGPT**, **Claude**, **Grok** or
   **Local model**. If you choose Claude, answer **How do you use Claude?** too:
   **With an API key** is recommended and opens its guide, **With my Claude
   plan** is experimental. For Gemini, press **Show me how** to connect n8n
   with your own Gemini API key, without a Relmio companion.
3. Follow the screens for [your server](#on-your-server) or [this
   computer](#on-this-computer).

**See all setups** lists every choice on one page, also **Assistant tools**,
**Hosting options**, **Developer tools** and **Saved ChatGPT accounts**, where
you can pause or sign out an account saved on this computer.

Run `relmio local` to open local setup directly. If you use NPX, run
`npx --yes --ignore-scripts --maxsockets=1 relmio@latest local` instead.

These are the versions with the Node.js security fixes of 2026-12-09 and, for
Node.js 26, 2026-12-17. The
`relmio` command warns on any other Node.js version and still starts. The
hosted curl, PowerShell, and Command Prompt installers reuse an installed
Node.js only at these versions and only with the `npx` in its folder;
otherwise they say why and use a checksum-verified temporary runtime instead.

The ChatGPT flow stores each verified registration separately. If the
provider grants identity but not `chatgpt.tokens.use.direct`, the account
remains connected without plan use. Enable that permission in a separate
ChatGPT consent step. After a new registration's first verified plan grant,
Relmio enables eligible text plan use. Choose **Got it** on **You're using your
ChatGPT plan** before model access. Existing paused registrations stay paused
on reconnect, and **Pause plan use** remains available. Sign-in opens in the
same browser when a new tab is allowed; a blocked tab uses the system browser.
Closing the reserved tab before it launches cancels that attempt. These controls
do not approve background n8n workflows or enable the separate image add-on;
**Manage usage** opens ChatGPT's usage settings. Existing personal Codex
credentials are never imported.

After an install, **Plan and usage** shows the requests sent through the n8n
sidecar in the last 30 days. Relmio shows no plan percent, reset time or
credits; they stay on ChatGPT's Usage page. See
[VPS and n8n](vps-and-n8n.md#see-plan-and-usage) and
[the local dashboard](local-dashboard.md#plan-and-usage).

### On your server

The server pages have five steps: **Choose**, **Server**, **n8n**, **Install**
and **Done**.

1. **Connect your server.** Type the **Server address** and press **Continue**.
   Relmio then shows a code, the server's fingerprint, under **Is this your
   server?** Compare it with the one your host shows. **Where do I see it?**
   gives you the command to run in your host's web console and a box to paste
   the result, which is compared in your browser. Relmio never confirms for
   you. Tick **The codes match. This is my server.** only if they do. Then type
   the **Server password** and press **Connect**. Relmio uses the password once
   and never saves it.
2. **See what Relmio found.** One screen names it, with one main button.
   **Found your n8n** means nothing is installed yet. If Relmio already runs
   there, the screen says so, for example **Relmio is working** or **A Relmio
   update is ready**. Everything else about it is under **Manage**.
3. **Install.** Sign in with ChatGPT if you are asked to. On **Ready to
   install**, check the server and the account, tick **My n8n workflows may use
   my ChatGPT plan** and press **Install**. **Now connect n8n** then shows
   [four numbered steps](n8n-configuration.md#follow-the-ready-screen).

**More options** on the server screen holds the connection port, the hosting
product, the sign-in name and the local SSH agent. **What this server needs** is
there too. It is guidance, not a successful server check. If your hosting is
not a Linux server you can sign in to over SSH, choose **Not a Linux server**
as the **Hosting product**. The page then links to **Hosting options** and to
setup on this computer.

Relmio lists running containers from the official n8n image and picks the main
one. If it can't tell, the page asks **Which n8n do you use?** **Change**
beside the n8n lets you pick another one or another private network, and
**Details** says why Relmio picked this one. If something is in the way, the
screen says what to do next: start a stopped n8n yourself and check again, or
use the official image when only a custom one was found. If n8n runs without
Docker, it points to n8n's Docker setup guide. Relmio does not move or restart
n8n for you.

### On this computer

If Docker is off, the page says **Start Docker first**. Start it, or press
**Get Docker**. The page checks again every five seconds and goes on by itself.

If you already picked an AI, its setup starts right away. Otherwise you see
**What should Relmio set up?**, or the list **On this computer** when
something is installed already. The steps are **Choose**, **Sign in** (for
ChatGPT), **Install** and **Done**. Relmio finds your n8n by itself and asks
only if it can't tell which one you mean.

On Windows, choose another setup than your Claude plan, because Claude on this
computer needs macOS or Linux. Before you install a new n8n, read the notices
on **Ready to install**. Older Docker versions may let other computers reach
n8n even when it is meant to be private.

See [the local dashboard](local-dashboard.md) for the page after setup.

### What happens when you install

**Details** on **Ready to install** shows the verified server identity and the
exact plan. Nothing is written until you press **Install**. For transfer,
Relmio initializes a distinct destination host ID, freezes the source session,
and makes the destination the sole refresh owner after it verifies a receipt.
An unknown transfer outcome stays frozen for inspection.

Local endpoints use `127.0.0.1`; n8n sidecars join a selected private Docker
network and publish no host port. Installing for n8n needs separate background
workflow approval. For n8n created by Relmio, approved ChatGPT, local-model,
SuperGrok and local Claude add-ons try to import their connection credential. Other n8n
installations require manual entry. OpenAI tokens stay in the ChatGPT sidecar.
See [New local n8n with optional ngrok](local-n8n-stack.md) for setting up a
private stack and its separately reviewed add-ons.

On Git Bash, use the hosted launcher. It downloads a checksum-verified temporary
Node.js runtime and uses Git for Windows' bundled `winpty` bridge so the wizard
keeps its interactive terminal:

```bash
curl -fsSL --connect-timeout 10 --retry 3 https://relmio.jpfusin.tech/install.sh | sh
```

Direct NPX on Git Bash 2.38.1 still needs `MSYS=enable_pcon` for that one
process. Native PowerShell and Command Prompt installers are also available.

## Use the setup guide

The guide starts as a small **Setup guide** button in the corner. Press it and
choose **Start the guide**. Relmio, the mascot from the logo, then takes you
through the page one quest at a time, such as **Connect your server**. It
points at the box or button you need with a short label like **Type here** or
**Press this** and says what it is for in plain words. Where it helps, it shows
an example such as `203.0.113.10`, and **Where do I find this?** says where to
look the value up. Examples are documentation values, and the guide never types
into a field for you.

**Next tip** and **Back** move between tips. **Show me** points at the
quest's tips one after another, then scrolls to the one you need and moves
focus to it. A key press, click, scroll or touch stops it. If your system is
set to reduce motion, it numbers the tips instead. Each finished quest earns
a badge, and the last screen lists your badges and next steps.

If a step fails, the guide explains the error, lists what to do next and
points at the control that fixes it. A **Need help with this error?** button
opens the same help. **Help** is available on every wizard page even after
you skip the walkthrough. Open it for the current step, or choose a topic under **This step**,
**Questions** or **Words**. Open an optional section first to include its
controls in **This step**.

Connecting a server needs no ChatGPT sign-in on this computer. If a new install
still needs something from your account, the sign-in screen has one main button
for it, and **Help** explains it. Identity-only sign-in points to **Allow
ChatGPT plan use**. A paused plan points to **Use ChatGPT plan**. A granted plan
with an unread notice points to **Review plan notice**, then **Got it**. An
account that an installed connection uses points to **Sign in here too**, and an
unresolved registration points to **Repair**. Preview and busy states explain
their own restriction. None of these actions verifies model access by itself.

In contextual help, **Show me** highlights the named control and moves focus
to it if it is enabled. It never clicks a button, checks consent or installs
anything. If that control is absent or hidden, help says so and omits **Show
me**. Choose **Current step** or open the relevant section to recover.

The down arrow at the top of the guide (**Hide guide**), or Escape while the
guide has focus, folds it back into the small button. The button shows the
current tip title while the walkthrough is on, **Help** when it is off, and
**Need help with this error?** after a failure. Press it to open that tip. An
unopened guide stays clear of the field you are using, the step's buttons and
error messages, and folds instead of covering them when the window is too small.
**Skip guide** turns the walkthrough off and keeps **Help** available. The
**Setup guide** button in the top bar, or in the menu on very narrow
windows, turns it on or off at any time. Read marks and badges stay in session
storage for the current browser tab; no other guide progress is saved. Only
the guide on/off choice is stored in Relmio's preferences. Every wizard page
has the guide, including the dashboard on this computer, the Assistant wizard
and **Hosting options**.

**About this help** lists the bundled help revision, source version, review
date and source guides. Help runs on this computer using fixed FAQ entries,
the visible step and bounded state rules. It makes no model requests and
saves no question history. Unknown state or unsupported metadata falls back
to the current view's instructions, without suggesting an unverified action.

Relmio saves only the on or off choice, in `ui-preferences.json` in the
ChatGPT sign-in folder (`N8N_OPENAI_OAUTH_HOME`, or `~/.n8n-openai-oauth`), so
the next run remembers it. See [Security](security.md#what-the-wizard-does).

## Existing cloud n8n and SSH access

For a provider-free model on an existing Linux VM, choose **On my server**, then
**Local model**. Hosting guidance covers Hetzner, Contabo, AWS EC2/Lightsail,
DigitalOcean Droplets and OCI Compute. Enter the actual image/administrator
username, use a key already loaded into a local SSH agent or an approved
password, verify the host fingerprint, and review the final plan. Relmio does
not collect private keys or change SSH policy.

The host needs rootful Docker Engine, Compose v2 and Buildx targeting that same
local daemon, a running official n8n container on an eligible existing bridge,
sufficient measured resources and a safe preexisting root-owned `/docker`.
The model route can use verified **Passwordless sudo -n** under **Server
permissions**; OAuth bridge, AI Assistant, SuperGrok and Claude VPS routes
still require existing approved direct-root access. Agent setup does not grant
sudo or expand those routes.

Render's service SSH is not host administration. A separate paid Render private
model service is possible with manual setup, its own persistent disk and
internal DNS; it is not a Relmio-managed deployment. Read
[Hosting compatibility](hosting-compatibility.md) before choosing a route.

## Keep the dashboard available

Install a persistent command with Node.js 24 (24.24.0 or newer) or Node.js 26
(26.15.1 or newer), then use its explicit
lifecycle commands:

```bash
npm install --global --ignore-scripts --maxsockets=1 relmio@latest
relmio start
relmio status
relmio open
relmio stop
```

`relmio start` runs the owner-scoped dashboard in the background. `relmio
status` verifies only that process without printing its private session value.
`relmio open` starts it when needed and opens its private page. `relmio stop`
stops only that process; it does not stop or restart n8n, ngrok, endpoints,
bridges, Assistant companions, or unrelated containers.

The hosted curl, PowerShell, and Command Prompt launchers can use a verified
temporary runtime. Git Bash always uses that path so its native Node child can
run through `winpty`. In those cases the wizard remains a foreground, one-shot
process and ends with that terminal session. Cleanup tries up to three times.
If files remain, the installer prints the exact directory you can delete.
This does not change the wizard's result. Install Relmio persistently before
relying on these lifecycle commands.

## Choose a guide

- [Local dashboard](./local-dashboard.md) for launch commands, service states,
  available actions, and credential boundaries.
- [Local endpoints](./local-endpoints.md) for the gateway, Codex, the Chat
  Adapter, the n8n bridge, and local Assistant tools.
- [New local n8n with optional ngrok](./local-n8n-stack.md) if you do not already run n8n.
- [AI Assistant companion](./ai-assistant.md) for Assistant setup and its
  limits.
- [VPS and n8n](./vps-and-n8n.md) for the remote sidecar route.
- [Private local models](./local-models.md) for measured capacity, model
  choices, local/VPS installation, network trust, and explicit cache removal.
- [Hosting compatibility](./hosting-compatibility.md) for VM, PaaS, and
  container-platform boundaries.
- [SuperGrok on a VPS](./vps-supergrok.md) for the provider-specific VPS flow.
- [Claude subscription (experimental)](./claude-subscription.md) for the
  wizard and command-line setup of the owner-only Claude Code companion for n8n,
  and its limits.
- [Build n8n workflows with your own coding agent](./agentic-n8n.md) to let
  Codex or Claude Code build and test workflows through n8n's MCP server,
  using your Relmio connections.
- [Troubleshooting](./troubleshooting.md) when setup stops.
- [Security](./security.md) for account, network, and credential rules.

On the hosted docs site, **Find a guide** matches guide titles and summaries
and lists any matching guide section, even if its guide did not match. The
section index loads when the search field is first used.
