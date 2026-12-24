# Claude subscription for n8n (experimental)

> **Experimental. Not affiliated with or endorsed by Anthropic.** Relmio runs
> the unmodified official Claude Code CLI, which you install and log in to
> yourself through Anthropic's own sign-in, in your own terminal. Claude Code
> handles the login and its credentials. Relmio never reads, copies, refreshes
> or transmits them.
>
> This is for your own personal use only. It is not a shared or hosted service,
> so do not offer it to anyone else.
> [Anthropic's terms and usage policies](https://code.claude.com/docs/en/legal-and-compliance)
> apply. Anthropic's
> [Agent SDK quickstart](https://code.claude.com/docs/en/agent-sdk/quickstart)
> says that, unless previously approved, third-party developers may not offer
> Claude.ai login or rate limits for their products. Relmio offers no Claude
> login of its own, but the wizard does offer a Claude setup path, and that
> relates to the restriction even though sign-in stays in the official CLI in
> your own terminal. Relmio has no approval from Anthropic, and whether this
> use is permitted is unresolved. It may stop working or be disallowed at any
> time.
>
> Since November 12, 2026, Anthropic's
> [Usage Policy](https://www.anthropic.com/legal/aup) has prohibited providing
> access to Claude through unauthorized means, "including services that route
> requests through consumer subscriptions". Anthropic has not said publicly
> whether an owner-only, self-hosted adapter like this one is authorized, and
> it says it may
> [bill third-party tool use to usage credits](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account)
> or [enforce its rules without prior notice](https://code.claude.com/docs/en/legal-and-compliance),
> which can affect your Claude account. See [Policy risk](#policy-risk). The
> [2026-12-11 source check](claude-source-check-2026-12-11.md) is the current
> record; the
> [2026-11-04 wizard source check](claude-wizard-source-check-2026-11-04.md)
> is historical.

Relmio can answer n8n's OpenAI Chat Model node with your own Claude plan. A
small adapter runs one official `claude -p` turn for each request and returns
plain text. It is text only. Since Relmio 0.24.0 the browser wizard can set up
the Docker companion for you, on a VPS or on this computer. Native n8n and
everything else still use the `relmio claude` commands, which also stay
available for Docker as the advanced path.

For most n8n work, use
[your own Anthropic API key in n8n](#recommended-your-own-anthropic-api-key-in-n8n)
instead. It needs no Relmio companion and works with the AI Agent's tools,
Chat Hub and the n8n AI Assistant. To have Claude build workflows for you, see
[Let Claude Code build n8n workflows](#let-claude-code-build-n8n-workflows).

## Policy risk

Anthropic's rules for this kind of use moved after Relmio's 2026-11-04 source
check. These passages are quoted as fetched on 2026-12-11:

- Anthropic's [Usage Policy](https://www.anthropic.com/legal/aup), in force
  since November 12, 2026 and kept in the version effective December 8, 2026,
  lists among its prohibited uses: "Resell, proxy, or otherwise provide access
  to Claude through unauthorized means, including services that route requests
  through consumer subscriptions or misrepresent the product or client being
  used". The version in force before November 12 had no such line.
- The
  [sign-in help article](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account)
  says the preferred way for third-party tools, "including open-source
  projects", is API key authentication or linked billing. It says Anthropic
  "reserves the right to draw use of such third-party tools from usage credits
  rather than subscription limits". It also says: "Use of third-party tools
  that misrepresent their identity to Anthropic's servers, attempt to route
  third-party traffic against subscription limits, or otherwise violate
  applicable terms or policies is prohibited".
- The
  [legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance)
  says: "Anthropic reserves the right to take measures to enforce these
  restrictions and may do so without prior notice."

Anthropic has not said publicly whether an owner-only, self-hosted adapter
that runs Claude Code for your own n8n is authorized, and Relmio has no
approval. Enforcement can affect your Claude account. If you use the companion,
keep it to your own requests, keep extra usage off and expect that it may stop
working. For anything you rely on, use
[your own API key](#recommended-your-own-anthropic-api-key-in-n8n). The
[2026-12-11 source check](claude-source-check-2026-12-11.md) has the full
record.

## Recommended: your own Anthropic API key in n8n

n8n has a built-in Anthropic credential and an Anthropic Chat Model node. With
an API key from your own Claude Console organization, n8n sends requests
straight to Anthropic. No Relmio companion is involved, and the requests use
API billing and limits instead of your plan's included usage. Anthropic's
[legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance)
says developers building on Claude "should use API key authentication through
Claude Console or a supported cloud provider".

This route supports tools and streaming, so the same key works for:

- the AI Agent, with the Anthropic Chat Model as its model;
- Chat Hub, through its Anthropic provider, which an admin sets in
  **Instance settings > Chat**;
- the n8n AI Assistant, with `N8N_INSTANCE_AI_MODEL=anthropic/<model>` and
  `N8N_INSTANCE_AI_MODEL_API_KEY` set to your key. See
  [n8n AI Assistant](ai-assistant.md) and n8n's
  [Assistant setup](https://docs.n8n.io/deploy/host-n8n/configure-n8n/set-up-n8n-assistant).

The Relmio companion is text only. It cannot power the AI Agent's tools, so use
this route for agent workflows.

Max, Ultra and Team plans include
[monthly API credits](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans)
once you link a Console organization: $100 on Max, $200 on Ultra, and $20 or
$100 per seat on Team, pooled up to $500. "Free, Pro, and Enterprise plans
aren't eligible." New subscribers must wait seven days on an eligible plan.
The organization shares the balance, which does not roll over. If Anthropic
sales invoices your organization, usage beyond the credits is billed as usual.
Otherwise API requests stop until the next monthly grant unless the organization
has bought credits or turned on auto-reload. Monthly API credits are separate
from subscription usage credits. They do not pay for your plan's own usage,
interactive Claude Code or linked billing.

Set up the key with n8n's
[Anthropic credentials guide](https://docs.n8n.io/integrations/builtin/credentials/anthropic).
The [feasibility review](claude-subscription-n8n-research-2026-11-03.md)
compares this route with the companion.

## Let Claude Code build n8n workflows

To have Claude create or change workflows for you, run Claude Code or Claude
Desktop yourself, signed in to your own plan, and connect it to n8n's own MCP
server. n8n's
[MCP server guide](https://docs.n8n.io/build/ways-of-building-workflows/connect-to-n8n-mcp-server)
and [client examples](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-client-examples)
cover the setup. For Claude Code they document this command:

```sh
claude mcp add --transport http n8n https://<your-n8n-domain>/mcp-server/http
```

Replace `<your-n8n-domain>` with your n8n address and follow the rest of n8n's
guide.

This lets Claude run the workflows your n8n account can reach and, from
[n8n 2.13](https://docs.n8n.io/connect/connect-to-n8n-mcp-server), create and
edit them.
Check what it changed before you activate or publish anything. It counts toward
your plan's usage limits. Relmio is not in this path: it does not set up the
connection and never reads the MCP token or sign-in grant, which stay in
Claude's configuration.

Anthropic's legal and compliance page says plan sign-in "is designed to support
ordinary use of Claude Code and other native Anthropic applications".
Anthropic's Usage Policy also makes you responsible for agents you deploy,
including actions they take "through tools, browsers, or connected systems".

## Requirements

- The latest Relmio and Node.js 24 (24.24.0 or newer) or Node.js 26 (26.15.1 or
  newer). The browser wizard's VPS route, including Claude there, and **Hosting
  options** are not limited to macOS and Linux. The Claude companion on this
  computer, and the `relmio claude` commands including `relmio claude companion
  login`, run on macOS or Linux only. Relmio refuses those commands on other
  systems. The companion on this computer is unavailable on native Windows. The
  VPS Claude page is untested on Windows.
- Claude Code 2.1.352 exactly, from Anthropic. For native n8n you install it
  yourself with Anthropic's
  [installer for a specific version](https://code.claude.com/docs/en/setup#install-a-specific-version).
  The Docker companion downloads it for you. New setups and renewals require
  this version.
- Your own Claude plan that includes Claude Code. Anthropic lists
  [Pro, Max and Ultra](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-max-or-ultra-plan)
  as eligible for Claude Code. Relmio has been tested only on Max. Turn extra
  usage off first.
- n8n that you host yourself: native n8n on the same computer, or n8n in
  Docker on a VPS or on this computer. n8n Cloud cannot reach the adapter.
- For n8n in Docker: Docker Engine with Compose, the name of the Docker network
  n8n uses, and an `amd64` or `arm64` host. The build downloads the Node image,
  Debian packages and the Claude Code binary, and checks the binary's official
  SHA256. The VPS wizard also needs a direct root (UID 0) SSH login.
  Passwordless `sudo -n` cannot manage Claude.

## How it works

1. n8n's OpenAI Chat Model node sends a Chat Completions request to the
   adapter, with a Relmio key as its API key.
2. The adapter checks the key, the Host header and the request. It joins the
   messages into one prompt and starts a fresh `claude -p` process: one turn,
   no tools, no MCP servers and no saved session. The prompt goes in through
   standard input, never the command line.
3. Claude Code uses your own login to answer. The adapter returns the text to
   n8n as a normal or streamed Chat Completions response.

Login, token refresh and credential storage stay with Claude Code. Relmio adds
no relay between Claude Code and Anthropic and does not change the caller name
Claude Code reports. The Relmio access key opens only the adapter. It is not an
Anthropic or OpenAI key, and Claude Code never receives it.

With native n8n, Claude Code runs with your real home folder, because macOS
finds the login Keychain through it. Its account settings stay in `account/config`.
For login, status and prompts, Relmio sets `ANTHROPIC_CONFIG_DIR` to a private,
empty `account/anthropic` folder so Claude Code does not use an
[Anthropic profile](https://code.claude.com/docs/en/authentication#anthropic-profiles-and-federation-credentials)
from your home folder. We have not tested this with a real expired login.
Caches and logs in your home folder remain accessible to backups and administrators.

Before Claude can run, you confirm a four-part review: the official binary and
its checksum, the managed Claude Code policy on the machine, your own login
with extra usage off, and that none of these change until approval ends.
Relmio saves your answers in a private launch file that expires, and the
adapter refuses to start Claude after that. The answers record your review.
Relmio does not check policy, login or billing for you.
[Safe mode](https://code.claude.com/docs/en/debug-your-config#test-against-a-clean-configuration)
can still run hooks from plugins your organization requires. Check these
before you approve. Do not continue if they run commands, add tools or change
your sign-in or models.

## Update an older Claude connection

Updating Relmio alone leaves the old Claude Code binary in place. Version
2.1.352 includes Anthropic's
[security fix for compressed responses](https://github.com/anthropics/claude-code/releases/tag/v2.1.325).
You can still check status, sign out of a running companion or remove it.
Renewing an approval does not update the binary. Give n8n the new key after
any companion replacement.

- **VPS:** Connect to the server. The page says **Claude needs a security
  update**. Press **Update**. This keeps the login volume.
- **Local Docker:** Before confirming removal, select **Keep my Claude sign-in
  for a reinstall** if you want to keep the login volume. Then remove the
  companion and set it up again.
- **Manual Docker bundle:** Prepare a fresh bundle and rebuild only the Claude
  companion.
- **Native n8n:** Stop the adapter. Install the pinned version, verify its
  checksum and repeat `local prepare` with the new path before restarting
  `serve`. Use the same private folder to keep your key.

## Set up in the browser wizard

The wizard sets up the Docker companion on a VPS or on this computer. Both
flows are marked **Experimental** and show the policy warning. Native n8n is not
covered: it keeps the [command-line setup](#native-n8n-on-the-same-computer).

The wizard checks the server, Docker and n8n, asks for the four checks and shows
the exact plan. The pinned Claude Code version and its official SHA256 are under
**Details**. Only after a separate final confirmation does it write files, build
the companion and start it. It then shows your n8n key once, checks sign-in and
model listing, and handles approval renewal, sign-out and removal.

You sign in yourself, in your own terminal. The wizard shows one command and
never asks for, sees or relays the paste code. Relmio never reads, copies or
transmits your Claude login. **Check sign-in** runs Claude Code's own
`auth status --json` inside the companion. That raw output travels to Relmio's
local server (over SSH for a VPS) and can hold more account details than
three fields. Relmio's server forwards only `loggedIn`, `authMethod` and
`subscriptionType` to the browser and does not store or log the rest.

### Claude on your VPS

The VPS wizard needs a Linux host with GNU coreutils, including `stat -c`,
[`sync FILE`](https://www.gnu.org/software/coreutils/manual/html_node/sync-invocation.html)
and `mv -fT` for private approval-file replacement. BSD/macOS command forms
are not supported on the VPS.

1. Run `relmio vps` and choose **On my server**, **Claude**, then **With my
   Claude plan**. If you are already connected for ChatGPT, open **Manage**,
   **Server** and choose **Claude** there, which keeps the SSH connection you
   already verified.
2. **Connect your server.** Type the **Server address** and press **Continue**.
   Compare the SSH fingerprint with one you trust and tick **The codes match.
   This is my server.** Then type the password and press **Connect**. The SSH
   port, the sign-in name (normally `root`) and **Local SSH agent** are under
   **More options**.
3. **Found your n8n** shows the n8n container and Docker network Relmio picked.
   **Change** lets you pick others. Press **Continue**. If Claude is here
   already, the page says so instead: **An earlier setup was found** (made with
   the commands below), **Relmio is working**, or **Relmio can't manage this
   setup**. Relmio changes only a companion it recognizes as its own or as a
   manual one, and refuses an unrecognized one without changing anything.
4. **Use your Claude plan.** **Details** shows the pinned Claude Code version
   and the official SHA256 for the server's architecture. Relmio reads the
   architecture with `uname -m`: `x86_64` becomes `amd64`, `aarch64` or `arm64`
   becomes `arm64`, and anything else is refused. **Change** lets you choose the
   models (Sonnet 5.6 is preselected; Haiku 5.5, Opus 5.6 and the 5.5 versions
   are optional; Fable is refused). The pinned Claude Code runs the 5.6 models
   at high effort, which uses more of your plan than the 5.5 models at medium
   effort. Then complete all four checks. They start unchecked. Review the
   companion's managed Claude Code settings, hooks, helpers and MCP servers.
   Stop if any can run commands, add tools or change sign-in or models. Use only
   your own plan and keep extra usage off. Anthropic has not confirmed this use
   is allowed and access may stop. Ticking the box records your technical review
   and awareness of that risk, not permission from Anthropic.
5. **Ready to install.** **Details** lists the install folder, endpoint,
   Claude Code version, models and approval expiry. It states that n8n is not
   changed or restarted and that no port is published. Tick **My n8n workflows
   may use my Claude plan** and press **Install**. Relmio then writes to
   `/docker/n8n-openai-oauth/claude`, builds the companion and starts
   `relmio-claude` on n8n's network.
6. **Sign in to Claude.** Copy the command and run it in your own terminal. The
   wizard builds it from the host and port you verified:

   ```sh
   ssh -t root@<host> sh /docker/n8n-openai-oauth/claude/login.sh
   ```

   `<host>` is your server address. The username is the account you verified,
   and `-p <port>` appears only when the SSH port is not 22. Follow Claude
   Code's sign-in there, paste the code in that terminal and check the `state`
   as in the command-line steps. A companion installed or replaced by this
   version formats that status with Node inside the companion, so the server
   needs `sh` and `docker`, not `python3`. A `login.sh` left by an older
   install still needs `python3` until you replace or reinstall it.
7. Back in the wizard, press **Check sign-in**. It goes on when Claude reports
   `loggedIn: true` and `authMethod: "claude.ai"`.
8. **Now connect n8n.** Copy the Relmio key. It is shown once, after an install
   or a new key. The server keeps only its SHA256. Follow the steps for the
   credential and node fields, also listed under [Configure
   n8n](#configure-n8n).
9. To check the key, open **Details**, enter your saved Relmio key and press
   **Check models**. That lists the approved models without sending a Claude
   prompt, so it does not prove your login. The key reaches the check on
   standard input inside the container, never in a command line.

Press **Manage** later for these actions. Each one shows what it does and needs
a final confirmation:

- **Renew approval**, under **Approval**, asks for the four checks again,
  rewrites only `launch.json` and restarts only `relmio-claude`. While the
  companion runs it first checks that Claude is signed in to a claude.ai plan. A
  companion that is not running, for example one that could not restart after
  its approval expired, cannot answer that check, so your four answers are the
  only check.
- **Make a new key**, under **New key**, writes a fresh companion and a new n8n
  key and keeps the Claude login volume. **Update** and **Take over** do the
  same for a companion that needs a security update and for a manual
  installation made with `relmio claude companion prepare`. The old bundle's
  `n8n-api-key.txt` is deleted. It needs the four questions.
- **Sign out**, under **Claude sign-in**, runs `claude auth logout` inside the
  companion and confirms that status reports signed out. The companion keeps
  running, and prompts fail with `login_required` until you sign in again.
- **Remove** deletes the container, the login volume (which signs Claude out)
  and the bundle files. It leaves n8n, its network and Docker's image cache
  alone.

### Claude on this computer

This flow needs macOS or Linux with n8n in local Docker. It is unavailable on
native Windows. Native n8n uses the command-line setup.

1. Run `relmio local` and choose **Claude**, then **With my Claude plan**. If
   something is installed already, press **Add an AI** first. Relmio finds your
   n8n by itself.
2. **Check four things yourself.** All four boxes start unchecked. Continue
   only after all four are checked. **Details** shows Claude Code
   2.1.352, the architecture that `docker info` reports and the official SHA256.
3. **Ready to install** waits for a separate final confirmation. Press
   **Change** for another n8n. **More options** there holds the Docker network
   and the **Claude model IDs** (one to eight, separated by commas; Haiku 5.5,
   Sonnet 5.6 and Opus 5.6 by default; Fable is refused). **Details** lists the
   models, Claude Code version and SHA256. Press **Install**. Relmio builds
   `relmio-claude` in `~/.relmio/local/n8n-claude-oauth`, joins n8n's network
   and publishes no port. It does not restart n8n.
4. Copy the one-time n8n key. For an n8n that Relmio created, it also tries to
   add an OpenAI credential named **Relmio Claude**. For any other n8n you
   enter the key yourself.
5. Run the sign-in command in your own terminal:

   ```sh
   relmio claude companion login
   ```

   If you use NPX and do not have `relmio` on PATH, run:

   ```sh
   npx --yes --ignore-scripts --maxsockets=1 relmio@latest claude companion login
   ```

   It needs an interactive terminal. It signs in inside the companion through
   Relmio's checked local Docker context, gives up after 15 minutes and prints
   only the filtered status afterward. Paste the code in that terminal, not in
   the browser.
6. On Home, open **Manage** for Claude. Under **Claude sign-in** press **Check
   sign-in**. Under **Models** enter your saved key and press **Check models**.
   As on a VPS, neither proves model access.

**Manage** also offers **Your checks** (the four checks again, then **Renew**),
**Sign out** and **Remove**. The row on Home shows the companion's runtime:
**Running, sign-in not checked**, **Starting, about a minute**, **Keeps
stopping**, **Not answering** or **Stopped**. Starting is normal after an
install, a renewal or a Docker restart. The row says that it runs only when the
runtime is running, approval is current and no replacement is needed. **Get help** points at `docker logs
relmio-claude` and, when the logs show `account_locked`, at [Shutdown and
account-lock
recovery](claude-native-prompt.md#shutdown-and-account-lock-recovery). Relmio
does not clear that lock. Removal deletes the companion, its image and its
managed files. n8n and its network stay. **Keep my Claude sign-in for a
reinstall** is off until you tick it. Ticked, removal leaves the login volume,
including any account lock in it. Keeping the sign-in does not clear the lock,
and adding the companion again with that volume still does not.

Only one companion named `relmio-claude` can exist on a Docker host. The local
wizard does not take over a companion made with the commands: it stops and asks
you to remove that one yourself from its original bundle folder first. Removing
its login volume signs Claude out, and its old image has to go too. Relmio
changes nothing in that case.

Every renewal lasts 7 days minus 1 hour. The wizard shows when it ends. After
that, it asks you to renew. See [Troubleshooting](troubleshooting.md)
for errors, and [Security](security.md#claude-companion-custody) for what the
Docker host can read.

## Set up with the command line (advanced)

Use this for native n8n, or for Docker when you want to build and copy the
bundle yourself. Run `relmio claude --help` to see every command and the same
disclaimer.

### Native n8n on the same computer

Use this when n8n runs directly on the computer, not in Docker. The adapter
listens only on `127.0.0.1`, which a Docker container cannot reach.

1. Install Relmio and create a private folder for the adapter. Point
   `--claude` at your Claude Code 2.1.352 executable. The path below is where
   Anthropic's native installer puts that version.

   ```sh
   npm install --global --ignore-scripts --maxsockets=1 relmio@latest
   relmio claude local init ~/relmio-claude --claude ~/.local/share/claude/versions/2.1.352
   ```

   It prints the binary's path and SHA256 and a sign-in command. Compare the
   SHA256 with Anthropic's
   [2.1.352 manifest](https://downloads.claude.ai/claude-code-releases/2.1.352/manifest.json).
   Relmio does not run Claude Code at this step.

2. Run the printed `auth login` command and sign in with your own Claude
   account. This login belongs to the folder's own config, separate from your
   everyday Claude Code. When it asks for a code, paste the code from the same
   sign-in page and check that the part after `#` matches the `state` in the
   link it printed. Then run the same command with `auth status` in place of
   `auth login`. It must show `loggedIn: true` and `authMethod: "claude.ai"`.

3. Answer the review questions in an interactive terminal:

   ```sh
   relmio claude local prepare ~/relmio-claude --claude ~/.local/share/claude/versions/2.1.352
   ```

   Each of the four questions defaults to No, and anything other than yes
   writes nothing. On approval Relmio writes `launch.json` and, the first
   time, `key.sha256` and `n8n-api-key.txt`, all readable only by you.
   Approval lasts 1 hour; `--hours` sets up to 168 (7 days). The models are
   `claude-haiku-5-5`, `claude-sonnet-5-6` and `claude-opus-5-6`. Pass
   `--model` once per model ID to replace that list.

4. Start the adapter and leave it running:

   ```sh
   relmio claude serve --config ~/relmio-claude/launch.json --key-hash-file ~/relmio-claude/key.sha256
   ```

   It listens on `http://127.0.0.1:14502` and starts Claude only when a
   request arrives. Press Control+C to stop it.

5. Put the text in `~/relmio-claude/n8n-api-key.txt` into the n8n credential
   described in [Configure n8n](#configure-n8n), then delete the file.

Before approval expires, run `relmio claude local prepare` again and restart
`serve`. Re-running keeps your login and access key.

### n8n in Docker (VPS or local Docker)

Use this when n8n runs in Docker and you want to build and copy the bundle
yourself; the wizard above does these steps for you. The companion is a
separate container that joins n8n's existing Docker network as
`relmio-claude`. It publishes no ports and does not change n8n. Never publish
its port or put it behind ngrok, a tunnel or a public proxy.

1. Prepare a bundle in an interactive terminal on a macOS or Linux computer
   with Relmio. Replace `proxy` with the Docker network your n8n container uses.
   `--arch` must match the Docker host: `amd64` (the default) for most VPS
   hosts, or `arm64` for Apple silicon/Colima. The bundle pins the Compose
   build and runtime platform through `RELMIO_PLATFORM` in `.env`, so the
   image's binary matches the approved checksum.

   ```sh
   relmio claude companion prepare ~/relmio-claude-bundle --network proxy --arch amd64
   ```

   It asks the same four review questions as local setup, adapted to the
   Docker host: the official Linux binary, the companion's Claude Code policy,
   the Claude account it will sign in to (your own plan, extra usage off) and
   keeping all of that unchanged. Each defaults to No, and anything other than
   yes writes nothing, not even the folder. Approval lasts 7 days minus 1
   hour. The folder holds the Dockerfile, Compose file, `login.sh`,
   `renew.sh`, the adapter and three private files: `.env`, `launch.json` and
   `n8n-api-key.txt`. Keep it out of git, shared folders and logs.

2. Copy the whole folder, including the hidden `.env`, to the Docker host and
   keep its file modes. On a VPS that Relmio manages, use
   `/docker/n8n-openai-oauth/claude`. Confirm the SSH host key before you
   connect, and confirm the writes before you copy anything.

   The VPS wizard lists a companion placed here as a manual installation.
   **Take over** makes it the wizard's own and keeps its Claude login.

3. In that folder on the Docker host, as root, build, start and sign in.
   A non-root Docker administrator cannot open the new mode-`0700` parent
   `/docker/n8n-openai-oauth` without becoming root. `sudo` does not unlock
   the wizard's root-only Claude route.

   ```sh
   chown 10001:10001 launch.json
   chmod 0600 launch.json
   unset RELMIO_PLATFORM
   docker compose config | grep platform
   docker compose build
   docker compose up -d
   sh login.sh
   ```

   A `RELMIO_PLATFORM` set in your shell overrides the one in `.env`, so
   unset it and check that `docker compose config` shows the platform you
   chose with `--arch`. If they differ, the launcher refuses to start.

   `login.sh` runs Claude Code's sign-in inside the companion. Sign in with
   your own account, paste the code and check the `state` as in the native
   steps. The script then shows `auth status`, which must report
   `loggedIn: true` and `authMethod: "claude.ai"`. On Linux the login is a
   private file in the companion's Docker volume. Host root, Docker
   administrators and backups can read it.

4. Put the text in `n8n-api-key.txt` into the n8n credential described in
   [Configure n8n](#configure-n8n), then delete the file from the host and
   from the computer that prepared it.

Before approval expires, repeat the review and run `sh renew.sh` in the same
folder as root, in an interactive terminal. It needs `python3` on the host.
It asks four default-No questions, the same review as companion preparation:
the official binary, the companion's Claude Code policy, your own plan with
extra usage off, and keeping those unchanged. Every answer must be yes. Any
other answer, end of input, or a piped answer writes nothing. It checks the
login, extends approval, and restarts only `relmio-claude`.
Wizard-managed bundles refuse `renew.sh`; use **Renew approval** in the local
or VPS wizard so its ownership record stays consistent.
`docker compose down` removes the companion and keeps its login volume.
Deleting that volume deletes the stored Claude login. The
[technical guide](claude-native-prompt.md#docker-companion-vps-or-local-docker-n8n)
covers the container hardening and lock recovery.

## Configure n8n

The wizard's **In n8n** block shows the credential and node fields together.
It keeps the OpenAI recipe first. An available Custom Endpoint recipe stays
in a closed disclosure marked as untested on your n8n version and refers to
the same Relmio key without displaying it again.

**Copy test workflow** copies a bundled text-only example without a key or
saved Claude sign-in. Paste it onto the n8n canvas, choose your credential
and an approved model, then run it once after signing in. It does not run
Claude or a workflow when copied.

Create an **OpenAI** credential in n8n:

| Field | Value |
| --- | --- |
| API Key | Your Relmio key, shown once by the wizard. Keep it in n8n's credential store, not in workflow JSON, expressions or URLs. |
| Base URL | `http://127.0.0.1:14502/v1` for native n8n, or `http://relmio-claude:14502/v1` for the Docker companion. |
| Organization ID | Blank. |
| Add Custom Header | Off. |

Testing the credential lists your approved models without running Claude. It
proves the network path and the Relmio key, not your Claude login.

Use a **Basic LLM Chain** with an **OpenAI Chat Model**, not an AI Agent:

| Setting | Value |
| --- | --- |
| Model | From the list, or an exact approved ID such as `claude-sonnet-5-6`. |
| Use Responses API | Off. Node version 1.3 turns it on by default, and the adapter does not serve the Responses API. |
| Options > Max Retries | `0`. Every retry is a new Claude run. |
| Options > Timeout | `135000` ms or more. A turn may take up to 120 seconds plus cleanup. |
| Basic LLM Chain > Batch Size | `1`. The adapter runs one request at a time and has no queue. |
| Settings > Retry On Fail | Off, with no workflow retries. |
| Built-in tools, tools, output parser, fallback model, images | Leave empty or disconnected. |

## Limitations

- Text only. No tools, so no AI Agent tool workflows. No n8n AI Assistant, no
  Responses API and no images or files.
- Sampling settings such as temperature, top P, max tokens and stop sequences
  are accepted and ignored. Claude Code has no per-request controls for them.
- One request at a time. A second request gets `409 busy`; nothing waits in a
  queue.
- You confirm the review again when approval expires: after 1 hour by default
  with `relmio claude local prepare`, after 7 days minus 1 hour for the Docker
  companion (wizard or `prepare`), and never more than 7 days.
- Claude Code is pinned to 2.1.352. A newer version needs a Relmio release
  that qualifies it.
- Claude Code 2.1.352 sends some stream records that Anthropic does not
  document. The adapter ignores records it does not use, but stops the request
  if one of them signals a tool, subagent or command.
- Remaining plan allowance is not reported. The response's `usage` token
  counts are not a balance.
- Claude Code resolves some files through your home folder. A separate config
  folder and disabled session saving do not remove its other files, access by
  administrators, backups or Anthropic's own retention.
- Only the setups listed under [Status](#status) have been tested. Other VPS
  providers are untested.
- n8n must use the settings in [Configure n8n](#configure-n8n): Use Responses
  API off, Max Retries 0, Timeout at least 135000 ms and Batch Size 1.

## Subscription usage

[Anthropic says](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
`claude -p` with a subscription login draws from your plan limits. Those limits
are shared with Claude on the web, desktop and mobile apps and in Claude Code.

[Measurements published by Hermes Agent](https://hermes-agent.nousresearch.com/docs/plugins/claude-subscription-directsdk)
suggest that `claude -p` can use up the 5-hour window faster than interactive
Claude Code for the same work. These are third-party observations, not a
stable multiplier, and Anthropic has not documented the weighting. Relmio does
not override the caller name Claude Code sends, so expect the `claude -p` rate.

Claude Code adds its own system prompt and context to each call. In earlier
small test calls that came to roughly 1,700 to 2,500 prompt tokens, which n8n's
token counts include. Treat it as an observation, not a fixed size per call.

Turn extra usage off in your Claude account. Relmio refuses Fable model IDs,
because `claude -p` can bill Fable to usage credits without asking. Any other
extra-usage billing follows your account setting, which Relmio cannot see or
change.

Relmio adds no retries, account switching, model switching or paid fallback.
Claude Code can still retry on its own, so one request does not prove one
upstream call.

## Status

On 2026-12-22, the official macOS arm64 Claude Code 2.1.352 binary passed
a signed-out check and a text stream from a simulated local server. No one
signed in or sent a prompt to Anthropic. The live results below used the
older binary and do not establish login or model access with this version.

| Setup | Result |
| --- | --- |
| Native adapter with native n8n 2.46.4 on an Apple silicon Mac mini | Passed on 2026-11-04 with Haiku 5.5, Sonnet 5.5 and Opus 5.5 on a Max plan. |
| Docker companion on a Hostinger VPS (Ubuntu 24.04, x86_64) with n8n 2.44.6 in Docker | Companion install and private model discovery passed on 2026-11-04. On 2026-11-05, owner-run wizard discovery passed after the SSH host key matched the pinned fingerprint and root-password connection; n8n and network discovery passed. An older hand-made pre-release companion was reported unrecognized and left unchanged. Wizard install, replace, renew, sign-out and removal were not run live; unit and mocked-browser tests only. |
| Docker companion on local Docker (Colima 0.10.3, arm64) with n8n 2.46.4 in Docker | Companion login, credential, reachability and live Haiku prompt passed on 2026-11-04 using the pre-packaging prepare script. On 2026-11-05, owner-run **Claude for n8n** wizard flow passed end to end on macOS with Docker 29.5.2: review showed arm64, pinned SHA256 and four unchecked boxes; an unowned old image was refused without writes; install, one-time key, terminal sign-in, model check and Basic LLM Chain Haiku prompt passed. Remove deleted only the companion, login volume, image and managed files; n8n kept running. Reinstall passed. The first install exposed a rejected probe Host and retained managed files after a lost key; both were fixed before release with `Host: relmio-claude:14502` probes and failure rollback. |
| Local Docker n8n behind an ngrok tunnel | Passed on 2026-11-04 for an n8n webhook through ngrok. The companion stayed private: it publishes no ports and the tunnel points only at n8n. Docker Desktop is untested. |
| Browser wizard live coverage | Local **Claude for n8n** passed on 2026-11-05 as above. Hostinger VPS discovery passed, but install, replace, renew, sign-out and remove were not run live. VPS behavior beyond discovery has unit and mocked-browser coverage only. |
| Other VPS providers and native n8n on Linux | Experimental and untested. |
| n8n's Stop button and streaming through n8n | Untested. |

These owner-run checks cover one account and the listed machines only. The
2026-11-05 local wizard run does not qualify other machines, accounts or VPS
wizard actions not run live.

The [technical guide](claude-native-prompt.md) lists the endpoints, limits,
error codes and the full [verification record](claude-native-prompt.md#verification-record).
The [2026-12-11 source check](claude-source-check-2026-12-11.md) is the current
record: Anthropic's rules as of that date, and what the wizard and companion
read, store and send. The
[2026-11-04 wizard source check](claude-wizard-source-check-2026-11-04.md) and
the [2026-11-04 command-line check](claude-native-prompt-source-check-2026-11-04.md)
are historical.

## Attribution

Claude and Claude Code are Anthropic products. Relmio is an independent project.
The
[Claude Subscription DirectSDK plugin for Hermes Agent](https://hermes-agent.nousresearch.com/docs/plugins/claude-subscription-directsdk)
by Nous Research informed this page's disclosures and the adapter's handling of
undocumented stream records, and its usage measurements are cited above. Relmio
does not use its relay, credential interception, caller-name override or tool
replay.
