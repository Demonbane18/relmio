# VPS and n8n

Relmio can add private n8n companions beside an existing VPS installation,
update them, and turn on optional image generation. The ChatGPT sidecar uses a
separately authorized SIWC registration; SuperGrok and Claude use their own
sessions and do not require or read ChatGPT credentials.

The VPS model setup is tested on Hostinger KVM VPS. Other Linux VPS hosts,
including Hetzner, are experimental. Use the actual SSH username for your
image and an approved local SSH agent or password; provider defaults are
guidance, not credentials to try automatically.


| Connection | Private Base URL | n8n API-key field | Use Responses API |
| --- | --- | --- | --- |
| ChatGPT plan use | `http://n8n-openai-oauth:10531/v1` | One-time local Relmio bearer | **On** for OpenAI Chat Model node 1.3 |
| SuperGrok OAuth | `http://n8n-supergrok:14502/v1` | One-time local Relmio bearer | **Off** for workflow model nodes and Chat Hub |
| Claude (experimental) | `http://relmio-claude:14502/v1` | One-time local Relmio bearer | **Off**; text only |
| Local Ollama model | `http://n8n-local-model:11434/v1` | `local-only` ignored placeholder | **Off** for the documented Chat Completions recipe |

The local plan route is not an OpenAI Platform API key. ChatGPT identity,
plan-use permission, model availability, and successful requests are distinct.
See the [2026-12-22 source check](openai-source-check-2026-12-22.md) for the
current comparison and the
[2026-12-23 source check](openai-source-check-2026-12-23.md) for refreshing an
installed sign-in. The [2026-12-02](openai-source-check-2026-12-02.md) and
[2026-10-04](openai-source-check-2026-10-04.md) source checks are historical.

Relmio's managed files stay below `/docker/n8n-openai-oauth`. The root-owned,
non-symlink `/docker` parent must already exist, and Relmio does not create it.
On your own server, create that parent with:

```sh
sudo install -d -o root -g root -m 0755 /docker
```

That command prepares only the parent directory. It does not authorize an
install, and `sudo` does not unlock the root-only ChatGPT, Assistant,
SuperGrok or Claude routes. If `/docker` is already there, inspect it first.
Do not replace a symlink.

A new `/docker/n8n-openai-oauth` folder is created as mode `0700` root:root.
An existing folder from an earlier release is set to mode `0700` the next
time you confirm a change on that server, such as an install, update,
removal, sign-in or sign-out. Checking status, reviewing a plan, sign-in
polling and cancelling an image sign-in never change it. That change does
not reset the folder's existing group. Updating the npm package does not
change an older install either. The nested `siwc` store stays mode `0700`, owned by UID/GID
`1000:1000`, and remains mounted at `/home/node/.relmio-siwc`. Tokens are not
moved or given to root. Before that change, a host account with that
same UID could read the session through a mode-`0755` parent. After the
parent is `0700`, that account cannot traverse it. Root, a Docker
administrator and a backup of the folder can still read the files. This is
file permission, not encryption.

The folder mode does not isolate the running containers from host processes
with the same numeric UID and GID. On Linux without Docker user-namespace
remapping, an unconfined host process running as `1000:1000` can read the
ChatGPT, Codex image and VPS SuperGrok sign-ins through `/proc/<pid>/root`.
SuperGrok stores its sign-in in a separate Docker volume. Do not run any
other host account or service with UID or GID `1000`.

Docker manages the companion's approved images, containers and volumes in its
own data root. Relmio does not edit, rebuild, recreate, execute inside, stop,
or restart your n8n Compose project or image. No companion publishes a host
port.

Build-capable actions use temporary mode-`0700` Buildx state inside the reviewed
operation lock. Verified cleanup removes owned temporary state only; ambiguous
or interrupted cleanup retains the lock for administrator inspection. Registry
credentials are not copied, moved or printed for this state.

The local-model companion is not a provider sign-in or an OpenAI API-key
connection. Ollama's API has no authentication by default, so any container on
the selected Docker network can reach its model-management API. Choose a
trusted network. It runs one CPU-based model and needs outbound internet to
download the runtime and model weights even though Ollama cloud features are
disabled. See [Private local models](local-models.md) and
[Hosting compatibility](hosting-compatibility.md).

## Use the wizard

The browser wizard has five steps: **Choose**, **Server**, **n8n**,
**Install** and **Done**. Each screen asks one thing and has one main button.
Warnings that matter stay on the screen. Everything else waits under
**Details**, **More options** and **Manage**.

The wizard runs on this computer. It checks the server's SSH identity before it
signs in, then sets up the companion next to n8n on your server.

![This computer runs the Relmio wizard. It reaches your server over an SSH connection whose fingerprint is checked first. On the server, n8n and the Relmio companion run side by side.](../src/ui/figures/computer-server.svg)

1. **Choose.** On **Where is your n8n?** choose **On my server**. On **Which AI
   should n8n use?** choose your AI. Claude then asks whether you want to use
   an API key (recommended) or your Claude plan (experimental). **Show me how**
   opens n8n's Gemini API-key instructions, without a Relmio companion. Grok
   uses its own device sign-in, Claude signs in in your own terminal, and a
   local model needs no sign-in. None of these needs a ChatGPT sign-in.
2. **Server.** Type the **Server address** and press **Continue**. Under **Is
   this your server?** Relmio shows the server's fingerprint. Open **Where do I
   see it?** for the command to run in your host's web console or browser
   terminal. Copy it there yourself; Relmio does not run it. You may paste the
   output into the optional field for a browser-only SHA256 comparison. A
   match does not tick the box. Compare the fingerprint yourself, then tick
   **The codes match. This is my server.** A mismatch is a stop.

   Now type the **Server password** and press **Connect**. For a key in your
   local SSH agent, another port or another sign-in name, open **More options**
   first. Never upload a private key or enable root/password SSH just for this
   wizard. See [More options on the server screen](#more-options-on-the-server-screen).
3. **n8n.** Relmio looks for n8n and for an earlier Relmio setup, then shows one
   screen that says what it found. See [What Relmio found](#what-relmio-found).
4. **Install.** A new install needs a ChatGPT sign-in here. If your account on
   this computer is ready, press **Continue**. If not, the main button is the
   one thing it needs, such as **Continue with ChatGPT** or **Allow ChatGPT plan
   use**. An identity-only registration stays connected but cannot use models
   until you separately allow plan use in ChatGPT.

   **Ready to install** names the server and the account. **Details** has the
   SSH fingerprint, the n8n container and network, and the full list of what
   Relmio will and will not do. Back up your n8n workflows, tick **My n8n
   workflows may use my ChatGPT plan** and press **Install**. This is the final
   confirmation for the remote write.
5. **Done.** **Now connect n8n** shows four numbered steps with the one-time
   Relmio key. Enter that key in n8n yourself. Relmio closes the server
   connection after an install, unless an image sign-in is still open. To close
   it earlier, go back to **Server** and press **Disconnect**.

### What Relmio found

Each screen has one main button. A second install on the same n8n is refused,
so an installed sidecar always gets its own screen.

| Screen | What it means | Main button |
| --- | --- | --- |
| **Found your n8n** | No Relmio ChatGPT sidecar is installed on this n8n network. | **Continue** |
| **Relmio is working** | The sidecar runs and uses your ChatGPT plan. | **Add another AI** |
| **A Relmio update is ready** | The sidecar runs, but it may be older than this Relmio version, or someone rebuilt it outside Relmio. | **Update** |
| **Sign in to ChatGPT again** | The sidecar's ChatGPT sign-in has ended, plan use is no longer allowed, or you signed it out. | **Refresh sign-in** |
| **Relmio needs a repair** | The sidecar's container was removed from the server. | **Repair** |
| **An update did not finish** | An update was interrupted. | **Finish update** |
| **An earlier setup did not finish** | An install or migration was interrupted. | **Repair** |
| **Relmio is stopped** | The sidecar is stopped, for example because plan use was paused. | **Look it up**, then **Start** |
| **Relmio is signed out** | You signed the sidecar out, and another account is ready on this computer. | **Continue** |
| **An older Relmio is here** | A credential-copy sidecar from an older Relmio is installed. | **Continue** |

Updating or refreshing an installed sidecar needs no ChatGPT sign-in on this
computer first.

**Manage** on these screens opens **Manage Relmio**. It has a row for each
topic: **ChatGPT account**, **Version**, **Usage**, **Images**, **Models**,
**Repair** and **Server**. Press a row to open it.

The check itself does not change the sidecar, but a running sidecar may renew
its ChatGPT sign-in and ask OpenAI for the account's model list.

Relmio picks the running official n8n container and one eligible existing
Docker network for you. **Details** gives the reason, and **Change** lets you
pick others before you install. When several main n8n containers run, the page
asks **Which n8n do you use?** first. If something is in the way, the screen
says what to do next, with a copy button for a supplied command or a link to
help. If n8n is stopped, start it yourself and check again. A custom-image
candidate is explained but is not selectable. When n8n runs without Docker, the
screen links to n8n's Docker setup guide. If another container system was
detected, it says this setup needs standard Docker Engine. Relmio does not
convert or restart n8n.

If the read-only check fails after you connected, fix the problem on the server
and press **Check again**. The wizard keeps the verified connection and does
not ask for the password again. Changing the server details requires a fresh
identity check.

### More options on the server screen

- **Connection port** is the SSH port, usually 22.
- **Hosting product** starts on Hostinger KVM VPS. **What this server needs**
  then explains the account, SSH and Docker requirements, including a missing
  `/docker` folder. This guidance does not check the server or change your
  sign-in fields. If your hosting is not a Linux server, choose **Not a Linux
  server** and follow **Hosting options**, or set up on this computer.
- **Sign-in name** is your actual SSH username, `root` by default.
- **SSH authentication** offers **Password** or **Local SSH agent**.

The ChatGPT sidecar, SuperGrok, Claude and Assistant operations require the
approved direct-root connection; agent authentication does not change that
privilege boundary. Only the local model page has **Server permissions** with
**Passwordless sudo -n**. It is limited to local-model management and common
read-only discovery.

Rootful Docker Engine and Compose v2 must use the same local daemon in the
selected administrative context. Buildx is expected; without it the wizard
warns and does not refuse.

### Get help while you work

A small **Setup guide** button waits in the corner. The guide points at each box
and button in turn and explains errors with the next step. See [Use the setup
guide](getting-started.md#use-the-setup-guide).

**Help** remains available when the walkthrough is off. If a new install still
needs something from your ChatGPT account, the mascot points to the actual
prerequisite: **Allow ChatGPT plan use** only for missing plan permission, **Use
ChatGPT plan** for a paused plan, **Review plan notice** for an unread notice,
or **Repair** for an unresolved registration. A pending sign-in is not a
verified account. **Show me** highlights the control without approving it.

### How Relmio recognizes your server

**Details** on **Ready to install** shows short IDs for the selected n8n
container and network. Relmio checks those exact IDs again before its first
write and before the credential transfer. If either changed, the install stops
and asks for a new review. After the install completes, Relmio recognizes the
server by its SSH host key and its own sidecar by its files and exact settings.
Status, refresh, update and sign-out keep working if n8n, its network or the
sidecar is recreated, for example by a redeploy in Hostinger's Docker Manager,
or if you reach the server by another address or sign-in method. The network
name must stay the same.

### What the server check reports

After you connect, Relmio builds a host report from the connection probe and
cached discovery. Read it under **Details** on **Found your n8n**, or later
under **Manage**, **Server**, **Server check**. It does not open a second
connection or call OpenAI. The connection keeps bounded host facts: operating
system, kernel, architecture, Docker Engine, Compose and Buildx versions,
memory, CPU count, and short Docker security-option names. Unknown facts stay
empty. The report counts warnings, names a failed check, if any, and lists the
host facts, n8n and hosting findings, warnings and problems, with a next step
for the top coded problem. These facts do not prove a later build, network
connectivity, model access, or provider approval. After authentication, Relmio
removes the password property from its SSH config objects. That is not secure
erasure of the password from memory.

Missing Buildx is a warning. Compose can still build. If a build fails, install
Docker's Buildx plugin and try the reviewed action again. Docker Engine older
than 28, Compose older than 2.38, less than 2 GiB of memory, or fewer than two
CPUs are warnings, not refusals. An arm64 CPU warns on every flow: Relmio is
untested on arm64 servers. A known CPU other than `x86_64` or `aarch64`
refuses a new SuperGrok, Claude or self-hosted model install. The ChatGPT
bridge and the Assistant get a warning on that CPU and are not refused by it.
Unknown CPU facts do not refuse the install. Updating Claude or making it a new
key runs the architecture check again; other management actions on an installed
companion do not.

A refusal carries a code, and **Help** states what to do. The
[symptom table](troubleshooting.md#symptom-table) lists each code. In short:

- `ssh_root_login_disabled`, `ssh_not_root` and `ssh_auth_refused`: use a
  direct root login for ChatGPT, Assistant, SuperGrok and Claude. Only the
  self-hosted model accepts passwordless `sudo -n`. Relmio does not ask you
  to enable root login or edit sudoers.
- `ssh_password_change_required` or `ssh_keyboard_interactive_required`:
  finish the first sign-in in your own terminal. Change your password there
  if required. Relmio cannot answer keyboard-interactive prompts. Ask your
  administrator which approved password or SSH agent sign-in you can use
  without extra prompts. Relmio never switches methods automatically.
- `vps_prereq_docker_dir_missing`: create `/docker` yourself with the command
  above, then check again. `vps_prereq_docker_dir` now means the folder exists
  but is a link, is not owned by root, or others can write to it.
- `vps_prereq_docker_snap`, `vps_prereq_podman`, `vps_prereq_kubernetes`,
  `n8n_native` and `vps_prereq_rootless`: the server has no usable Docker CLI
  or socket, and the check names the likely reason. Kubernetes tools alone
  do not show where n8n runs. `vps_prereq_sudo` means a
  `sudo -n` account asked for a password. `vps_prereq_timeout` means the
  read-only checks took longer than 30 seconds.
- `ssh_host_not_found`, `ssh_port_refused`, `ssh_unreachable`,
  `ssh_scan_failed`, `ssh_host_key_changed`, `ssh_connect_failed` and
  `ssh_agent_unavailable`: the identity check or connection stopped before
  sign-in finished. Relmio picks the code from the SSH library's failure type
  only and never shows its text.
- `vps_prereq_linux`, `vps_prereq_uid`, `vps_prereq_tools`,
  `vps_prereq_probe`, `vps_prereq_docker_cli`, `vps_prereq_docker_context`,
  `vps_prereq_docker_engine`, `vps_prereq_compose` and `vps_prereq_rootless`:
  fix the named Linux, Docker or Compose prerequisite on the server. Relmio
  does not switch the Docker context, start a rootless engine or repair the
  host.
- `vps_prereq_builder_config` and `vps_prereq_default_builder`: have an
  administrator review the saved builder settings. Do not run
  `docker buildx inspect`. Relmio does not switch builders.
- `vps_operation_lock`: wait if another action is running. Otherwise leave
  the lock folder and follow
  [operation-lock recovery](maintenance.md#vps-build-state-and-operation-lock-recovery).
- `vps_network_unsupported`: choose another network already attached to n8n,
  or have n8n's administrator prepare a user-defined network. Relmio does not
  change n8n.
- `vps_step_compose_config`, `vps_step_build`, `vps_step_start` and
  `vps_step_image_check`: the helper's Compose check, image build, start or
  image inspection failed. Read the next action on the page. n8n was not
  changed.
- `vps_host_unsupported_cpu`: use an `x86_64` or `aarch64` server for that
  setup. Nothing was written.

### What discovery detects

Discovery reads Docker metadata and, in the cases below, checks the host
for signs of other installations. It never reads files or runs a command
inside n8n, calls its API or reads Compose or `.env` files. Running
containers come first so stopped containers cannot crowd them out. Each list
includes the ID, state, image, name and up to five labels read by name.
Discovery does not request proxy labels, full command lines or mounts.

Each read has a 20-second deadline. A list can hold 200 containers or
256 KiB. If the running list exceeds either limit, Relmio tries once more
with only two labels, the Compose project and service. That list can hold
2,048 containers within the same 256 KiB. If it still exceeds the limit,
a required read times out or incomplete data leaves Relmio unable to rule
out n8n, discovery reports `vps_docker_read_failed`. Optional reads that
fail leave those details unknown.

- **Which n8n:** running containers from the official image can be selected.
  Service names can suggest which one is the main n8n
  (`n8n_main_auto_selected`). Check which one serves the editor before
  choosing. Only an exited n8n gets a `docker start` suggestion
  (`n8n_stopped`). For a paused or restarting container, check its state
  (`n8n_not_running`). A custom image that looks like n8n
  (`n8n_derived_image`) is not selectable.
- **Host checks:** if neither an official n8n nor a custom image that looks
  like n8n is running, one optional command checks for other container
  tools, Docker sockets, an active n8n service or process, and CasaOS or
  Umbrel directories. This still runs when an official n8n is stopped.
  Only fixed hints return over SSH, not process listings or file contents.
  A stopped n8n takes priority. Otherwise the hints can explain an empty
  list with `n8n_other_runtime` or `n8n_native` instead of `n8n_not_found`.
- **Hosting shape:** the Hostinger n8n template, n8n's own Compose setup,
  DigitalOcean's 1-Click app, Coolify, Dokploy, EasyPanel, CapRover,
  Portainer, CasaOS, Umbrel, plain `docker run`, and images such as
  Traefik or Caddy that may serve as reverse proxies. A panel image is a
  host hint. Only details tied to
  this n8n, such as a Coolify label or a panel's Compose directory, can
  trigger `n8n_panel_managed`.
- **The selected n8n:** one required Docker inspection checks this n8n and
  up to 15 other running official n8n containers from its Compose project.
  If it has no project, the check includes other n8n containers without one.
  It reads IDs, names, running state, networks, the command words `worker`,
  `webhook` or `start`, and six settings:
  `EXECUTIONS_MODE`, `N8N_ENABLED_MODULES`, `N8N_DISABLED_MODULES`,
  `N8N_SSRF_PROTECTION_ENABLED`, `N8N_SSRF_ALLOWED_HOSTNAMES` and
  `N8N_UNVERIFIED_PACKAGES_ENABLED`. For their `_FILE` forms,
  `N8N_CONFIG_FILES` and `N8N_SSRF_ALLOWED_IP_RANGES` it notes only that they
  are set. Discovery returns a summary to the browser, not the raw settings.
  This limit applies to discovery, not the separate installed-sidecar check.
  Relmio keeps complete records within the first 64 KiB. A missing, stopped,
  replaced or unreadable peer, or one beyond the limit, leaves worker
  coverage and the address allow list unverified. Relmio still reports
  filtering it saw but cannot confirm that filtering is off everywhere.
  Network names share the same byte limit. If the
  selected n8n is gone, no longer running or replaced,
  `vps_selection_stale` asks you to choose again. An unreadable selection
  reports `vps_docker_read_failed` instead.
- **Recommended network:** Relmio prefers a network shared by the workers
  it checked. If none was found, it suggests a network on the selected
  n8n. It prefers `proxy` within each group and avoids networks known to
  be unsuitable when there is another choice. Missing network details
  trigger a warning (`n8n_network_unverified`). Assistant setup checks
  again before writing and stops if the details are still unknown.
  Relmio does not test internet access or confirm
  that every worker can connect. Warnings cover a selected worker,
  workers on another network, address filtering that blocks the
  companion hostname, an untested n8n version, a possible AI Agent reroute on n8n
  2.43 and later, or the agents module turned off for the Assistant. n8n on
  only the default bridge, the host network or an internal network gets the
  owner-run steps; Relmio does not change n8n or its networks.

Discovery normally uses the Docker version from the current SSH connection's
server check and runs two commands to read the Compose version and running
containers. If the Docker version is missing, it reads that too. When no
official n8n runs, a separate list checks stopped containers. For running
Compose projects without a visible sandbox, that extra check looks only for
stopped `sandbox-api` services. If that optional list fails or exceeds its
limit, the running n8n stays selectable and Assistant review warns you to
check for an existing sandbox. Each list that needs image names adds one
inspection, covering at most 16 stopped containers. After the required
container inspection, Relmio runs up to two optional inspections: network
details if Docker lists any networks, and the image's version label if
Docker supplies a valid image ID.

**Hosting options** shows root-sign-in guidance beside Managed for the
root-only components. Choosing a provider does not change the sign-in name,
authentication or privilege you already entered. See
[SSH agent and administrative access](hosting-compatibility.md#ssh-agent-and-administrative-access).
The catalog marks Hostinger KVM VPS and Local Docker as tested; every other
VM provider stays Experimental.

Installed SuperGrok status, sign-in, sign-out and removal require the same
Docker network and n8n container name. They keep working if n8n is recreated
under that name on that network. A different n8n on that network is refused.
A different or recreated network is refused, and the message names the
network SuperGrok was installed on.
A fresh install plan is still bound to the n8n container you reviewed.

If the selected n8n already runs n8n's own `sandbox-api` service, the
Assistant plan warns that installation adds a second privileged runner. It
does not refuse the install.

The destination runtime has a distinct persistent host ID. Relmio freezes the
source registration before transferring it and clears sender tokens only after
the destination returns an attested receipt. Unknown transfer outcomes stay
frozen for inspection; the destination is the only refresh owner after a
confirmed handoff. If its sign-in ends, you
[refresh it in place](#refresh-the-chatgpt-sign-in), with the client ID and host
ID it already has. OpenAI says that host-specific usage attribution and
revocation are [not yet available](https://developers.openai.com/siwc/llms-full.txt)
for transferred sessions. The published SIWC VM guide and Terms do not resolve
persistent remote token storage, so these implementation safeguards are not
a provider approval claim.

### Recover an interrupted install

The screen says **An earlier setup did not finish**. Press **Repair** to open
the **Repair** row under **Manage**. Looking changes nothing.

- **Install stopped partway:** status shows the install as staged. Pick the
  account under **ChatGPT account**, press **Finish the install**, read the plan
  and press **Install**. Relmio continues the same installation without deleting
  data or starting a second refresh writer. Turning plan use on or off, or a
  token refresh, before you resume does not block it. If the session had already
  moved, the one-time key is replaced.
- **The server accepted the session but its answer was lost:** the account says
  **setup not finished**. Press **Check the sign-in**, tick the approval and
  press **Ask now** within five minutes. Relmio reads the server's receipt and
  finishes the handoff. Without a receipt, the sender stays frozen and needs a
  fresh sign-in; old tokens are never restored.
- **Switching to a fresh account after "not accepted":** allowed only after a
  confirmed not-accepted result. Relmio refuses while a one-off sidecar helper
  container is still present or if the original receipt appears.
- **Ownership moved but a finishing step failed:** the result still shows the
  one-time key once. Save it, but do not use it until the reported issue is
  resolved.

Relmio never restarts an old writer automatically.

See [Hosting compatibility](hosting-compatibility.md) for image-qualified
accounts on Hetzner, Contabo, AWS, DigitalOcean and OCI, local-agent setup,
the existing `/docker` prerequisite, and Render's separate manual private
service. A provider choice does not provision or repair the host.

Relmio also closes the authenticated SSH session after 15 minutes of
inactivity. An active VPS operation holds a bounded lease so discovery or an
approved install can finish before the idle timer resumes.

Every remote command has a finite deadline: 45 minutes by default, 30 minutes
for an image build, 2 minutes for the destination's handoff acceptance, and
5 minutes for publishing a managed file. When a deadline passes, Relmio closes
that command and reports an unknown remote outcome. It does not retry
automatically; inspect the target before trying again. Managed files are
published atomically under `/docker/n8n-openai-oauth` through an exclusive
temporary file and a rename. Relmio rejects symlinked, non-root-owned or
group/other-writable parent directories and symlinked or hard-linked targets.

## Install or manage the ChatGPT sidecar

The first install signs in locally, selects an authorized registration, and
reviews a fresh n8n target and network. Enter the one-time local Relmio bearer
shown after installation manually as n8n's credential:

```text
Base URL: http://n8n-openai-oauth:10531/v1
API key: <one-time Relmio bearer shown by the wizard>
Use Responses API: On
```

The sidecar uses the selected registration to discover public models and send
supported Responses requests. It rejects unsupported routes and parameters;
model discovery does not guarantee account entitlement or host admission.
Legacy credential-copy installations are never adopted automatically. The
reviewed VPS migration attests the exact old sidecar, image, network, and
protected credential ownership, archives the old managed Docker files under
`/docker/n8n-openai-oauth/legacy`, and writes a pending-migration marker before
stopping only that sidecar. The old `/docker/n8n-openai-oauth/auth/auth.json`
and credential volume stay offline; their token bytes are not copied into the
SIWC runtime.

The new SIWC record lives in `/docker/n8n-openai-oauth/siwc`, mounted inside
the container at `/home/node/.relmio-siwc`. It receives its own host identity
and becomes the only refresh owner after a matching transfer receipt. n8n is
unchanged. If stop or transfer is uncertain, the pending marker and old data
are retained, the old sidecar is not resumed automatically, and the transfer
must be inspected rather than retried blindly.

For an installed VPS account, Relmio verifies the managed Compose configuration
and target identity, stops the exact owned sidecar, confirms it is stopped, then
performs the selected sign-out or plan-disable operation. If it cannot attest
that state, it does not mutate the registration.

No port is published and n8n remains unchanged. ChatGPT plan use through a VM
is not described here as provider-approved: OpenAI's self-hosted VM guide and
SIWC Terms leave persistent remote token storage unresolved.

### Update the installed sidecar

Installing a newer Relmio package does not change a sidecar that is already
running. To rebuild an installed VPS sidecar from your current Relmio version,
connect to the server. You do not need a ChatGPT sign-in on this computer for
this.

1. The screen says **A Relmio update is ready**. Press **Update**. Relmio
   compares the versions first and changes nothing yet.
2. **Update Relmio?** names your server. Press **Update now**. It takes about a
   minute, so keep the page open.

You can also start it from **Manage**, under **Version**: press **Check for an
update**. If nothing needs rebuilding, Relmio says `Relmio is up to date.` That
row also shows how many runtime files change and the short image and container
IDs. A review expires after five minutes; press the button again if it does.

Relmio uploads this version's runtime files, builds a new image and replaces
only the sidecar container. The old container keeps serving while the image
builds, so the sidecar is unavailable only while it restarts. Relmio does not
rewrite the Compose file, so the one-time Relmio key stays the same. The
ChatGPT session stays in `/docker/n8n-openai-oauth/siwc` and is not
transferred again. n8n is not stopped or restarted, and no host port is
published. After a confirmed update Relmio stays connected to the server and
checks the sidecar again. If the update fails or cannot be confirmed, it
disconnects, and you connect again to see the current state.

The sidecar must be running. Pausing plan use stops it, and Relmio refuses to
update a stopped sidecar, so [start it](#start-a-stopped-sidecar) first. A
sidecar that was rebuilt outside Relmio is the exception. Relmio neither starts
it nor gives it a new sign-in before its update, so that update works even when
it is stopped. If it was paused or signed out, it stays stopped.

If the image build fails and Relmio can confirm the old sidecar is still the
one running, it keeps that sidecar and marks the install as complete again, so
status, pause and sign-out keep working. Review the update again later.

If the update stops partway for another reason, status reports `updating` and
the screen says **An update did not finish**. Press **Finish update** and
confirm. If the sidecar's container was removed, for example with `docker
compose down`, the screen says **Relmio needs a repair**. Press **Repair** and
confirm with **Repair now**. The sign-in and the key are still there.
Relmio rebuilds the image on every attempt. The staged-install resume and new
install plans for this server are refused until the update finishes. If the
new sidecar fails its checks, Relmio stops it and the update stays open for
another review. If Relmio cannot confirm that the sidecar stopped, do not use
it until you inspect it.

### Refresh the ChatGPT sign-in

The installed sidecar renews its own ChatGPT sign-in. If OpenAI stops
accepting it, or Relmio cannot confirm that a renewal worked, the wizard says
**Sign in to ChatGPT again**, and model checks may pause with `Checks paused:
ChatGPT sign-in is needed.` Sign in once more:

1. Connect to the server and press **Refresh sign-in**. The same button is
   under **Manage**, **ChatGPT account**.
2. **Refresh your ChatGPT sign-in?** names the account and the server, and says
   that n8n can use this plan in the background. If that is right, press
   **Continue with ChatGPT**.
3. ChatGPT opens in a new tab. Sign in with the same ChatGPT account and
   choose the same workspace. Relmio then saves the new sign-in in the sidecar.

The Relmio key stays the same, so n8n needs no change and is not restarted. A
running sidecar keeps running. A stopped or signed-out one starts again after
the refresh. If the screen says **Relmio is stopped**, press **Look it up**
first, so Relmio can read which account it uses. This works for sidecars
installed by Relmio 0.19.0 and later, without updating them first.

Relmio uses the app the sidecar already has in ChatGPT, so no new app appears
there, and usage settings you made for it stay. This computer verifies the
sign-in, passes the new tokens to the sidecar over the verified SSH connection
and keeps no copy. Relmio does not revoke the replaced token at OpenAI; it
expires on its own. The
[2026-12-23 source check](openai-source-check-2026-12-23.md) compares this with
OpenAI's guides.

If you sign in with another ChatGPT account, Relmio refuses with
`siwc_account_mismatch` and the sidecar keeps its account. To switch accounts on
purpose, see [Replace the account on an installed
target](maintenance.md#replace-the-account-on-an-installed-target). If only plan
use is paused, [start the sidecar](#start-a-stopped-sidecar) instead; that needs
no new sign-in.

### Start a stopped sidecar

**Pause plan use** stops the sidecar, so n8n can't use your ChatGPT plan until
you start it again. The screen then says **Relmio is stopped**:

1. Press **Look it up** and confirm. Relmio adds a temporary Docker helper for
   one short read of the account, then removes it. n8n is not touched.
2. Tick **My n8n workflows may use my ChatGPT plan** and press **Start**.

### Turn on image generation (optional)

Image generation and editing are an opt-in add-on for an installed VPS
sidecar. The local sidecar has the same add-on; see
[Turn on image generation on this computer](local-endpoints.md#turn-on-image-generation-optional).
Read these points before you turn it on:

- It uses a separate Codex sign-in, the way Hermes Agent's "OpenAI (Codex
  auth)" provider does. It is not Sign in with ChatGPT. The ChatGPT plan
  session is never used for images, and the Codex sign-in is never used for
  text.
- OpenAI does not document this route for other apps. It can stop working at
  any time without notice. OpenAI recommends an API key for automation.
- OpenAI says built-in Codex image generation is unavailable on Free and uses
  included limits about 3 to 5 times faster, on average, than comparable turns
  without images. It can draw on credits after included limits are reached.
  OpenAI does not document availability or charges for Relmio's image route.
- Device code sign-in must be on in ChatGPT security settings, or allowed by
  your workspace admin.
- Sign in with the same ChatGPT account as the sidecar. Relmio cannot verify
  that the two accounts match.
- The Codex access and refresh tokens are stored on the VPS in files owned by
  the sidecar user under `/docker/n8n-openai-oauth/siwc/codex-images`. The
  shared parent is mode `0700` after the next confirmed change on
  that server, such as an install, update, removal, sign-in or sign-out, so a
  host account with the sidecar user's UID can no longer walk in through an
  older mode-`0755` parent. Root, a Docker administrator, or a copy of that
  folder can still read the tokens. Checking status, reviewing a plan,
  sign-in polling and cancelling an image sign-in never change the mode.
  On Linux without Docker user-namespace remapping, an unconfined host process
  running as `1000:1000` can still read the running sidecar's image sign-in
  through `/proc/<pid>/root`. Keep UID and GID `1000` free of other host
  accounts and services.

The easiest time to turn it on is while you install the sidecar. On **Ready to
install**, open **Details**, then **Images (optional)**. Read the
notes and tick **I understand. After installation, start Codex sign-in for
images on …**. After the install, the last screen shows `Image generation:
Relmio is installed. Image sign-in is open.` below the n8n steps. Open **Enter
the Codex sign-in code**, choose **Open the Codex sign-in page** and enter the
code at `https://auth.openai.com/codex/device`. Relmio keeps the SSH
connection open until you finish or cancel, so keep the tab open. When you
approve, the screen says `Codex image sign-in complete`. Leave the box
unticked to skip starting a new image sign-in. A failed image sign-in does
not fail the install.

If Relmio cannot verify the SSH identity after installation, the last screen
still shows the installed account, the model check result and the one-time key.
Save the key before leaving the page. Relmio stops checking the image sign-in.
Reconnect to the same server and open **Manage**, **Images** before continuing.

To turn it on later for an installed sidecar, connect to the server, then:

1. Press **Manage** and open **Images**. The row appears when this install owns
   the running sidecar. If it says `Needs an update`, open **Version** first and
   [update the sidecar](#update-the-installed-sidecar). Updating Relmio on your
   computer does not update a running sidecar.
2. Tick **I understand. Sign in to Codex for images on …**, which names
   your server, then press **Sign in for images**.
3. Choose **Open the Codex sign-in page**
   (`https://auth.openai.com/codex/device`), sign in, and enter the code the row
   shows. The code expires after 15 minutes. Relmio checks every 5 seconds while
   this browser tab is visible. Hiding the tab waits, then checks once when the
   tab is shown again. That pause does not stop n8n requests, ChatGPT plan use,
   or every other wizard poll, and it does not revoke the image sign-in. To
   stop, choose **Cancel image sign-in** and confirm. This cancels only that
   attempt. If you open another wizard, finish in the original one or cancel
   before starting again. Checking status does not complete a sign-in or change
   the saved session.

When you approve, Relmio says that images are on for your account and
disconnects from the VPS. If you decline or the code expires, image
generation stays off.

In n8n, add an **OpenAI** node and choose **Image**, then **Generate an
Image** or **Edit Image**. Use the same OpenAI credential as your chat nodes
(the same Base URL and one-time Relmio key). For **Model**, pick `gpt-image-2`
from the list or choose **ID** and enter it. The OpenAI Chat Model node and
Chat Hub do not list it. Flare and Sunburst need your own OpenAI API key; see
[the image test](n8n-configuration.md#generate-and-edit-images).

Limits:

- Only `gpt-image-2`, one image per request, and prompts up to 32,000
  characters.
- No masks and no URL responses; images come back as base64, which n8n saves
  as binary data.
- Sizes `1024x1024`, `1024x1536`, `1536x1024` or `auto`. OpenAI treats size
  and quality as requests: a `1024x1024` test on 2026-10-06 came back
  1254x1254.
- Edits take 1 to 16 PNG, JPEG, WebP or GIF images, each up to 25 MiB, and at
  most 48 MiB per request.
- Relmio waits up to 5 minutes for an image and does not retry a failed one.

To turn it off, open **Manage**, **Images**, tick **I approve signing out of
images on this server**, then press **Sign out of images**. Relmio turns off
images and asks OpenAI to revoke the sign-in. If the request fails, Relmio keeps
only the refresh token for a retry. It cannot use that token to make images or
renew the sign-in. There is no automatic deletion date. The token stays until
OpenAI returns HTTP 200 or you choose **Delete retry token**. Relmio disconnects
from the VPS after each attempt.

The **Images** row needs a running sidecar. **Sign out** under **ChatGPT
account** also tries to sign out the Codex image session if it is set up, even
if the sidecar is already stopped. Check the separate image result.
`unavailable` means the image helper module was missing. `unknown` means Relmio
could not confirm that image sign-out finished, for example because Docker could
not start the helper or the helper returned an unrecognized result. Neither
result confirms image sign-out or revocation. The image sign-in may still be
saved on the VPS and authorized at OpenAI; the separate ChatGPT sign-out does
not clear or revoke it.

**Pause plan use** stops the sidecar and keeps the Codex image sign-in on the
server, so sign out of images first if you want it gone. For errors, see
[Troubleshooting](troubleshooting.md#symptom-table).

#### Image sign-in after replacement

Each new image sign-in belongs to one ChatGPT connection. A replacement
sidecar cannot show, renew or use the old sign-in. Text workflows can use
the new connection while images are off. **Refresh sign-in** and an
update keep the same connection, so they are not a replacement.

A sidecar built by Relmio 0.25.2 or earlier still runs the old code. If you
changed accounts, pause image workflows until you update the sidecar. The
wizard asks for a reviewed update before it lets you manage images.
After the update, an older image sign-in still works if the server has
only the current active registration and no evidence of an account change.
A matching email alone is not enough. Otherwise, Relmio asks you to sign
out of images and sign in again.

If sign-out was not confirmed, reconnect and open **Manage**, **Images**. If the
old sign-in remains, choose **Sign out of images**. If a retry token remains,
select the approval box and choose **Retry image sign-out**. Retry before
choosing **Delete retry token**. Deleting the token does not revoke the sign-in.
It may remain valid at OpenAI. ChatGPT's [Active
sessions](https://help.openai.com/articles/20001257) does not manage Codex CLI
sessions. Older sidecars deleted the token even when revocation failed. If you
can no longer retry, contact [OpenAI
Support](https://help.openai.com/en/articles/6614161-how-can-i-contact-support).

### See models and turn on model checks

Open **Manage**, **Models**. The row appears when this install owns the running
sidecar. It lists up to 64 models from your catalog. Each one has the model's
name and ID, a **Copy ID** button, and two labels:

- **In n8n** or **Not in n8n**: whether the sidecar lists the model to n8n
  right now.
- **Ready** (it answered a test or a real request), **Not working** (OpenAI
  rejected it within the last day) or **Not checked yet**.

If copying fails, the ID is selected so you can copy it with the keyboard.
The status line names the Codex version the catalog was read as. How models
are found and hidden is explained in
[Model discovery and checks](n8n-configuration.md#model-discovery-and-checks).

If the row says `Update Relmio under Version first to show models.`,
[update the sidecar](#update-the-installed-sidecar) and open it again.

Model checks are off by default. The row explains them:

> When on, the sidecar sends one short test request ('Reply with OK') to
> models in your catalog: now for up to 12 of them, then for each new model,
> and again once a day for a model that failed. If a test gets no answer,
> background checks pause for an hour. Turning checks on again or restarting
> the sidecar can start them sooner. n8n lists a model only after it answers;
> until any model has answered, n8n shows the full catalog except models that
> recently failed. Each test uses a small amount of your plan.

To turn them on, tick **I approve model checks on …**, which names your server,
then press **Turn on model checks**. The sidecar tests up to 12 models one at a
time, which can take a few minutes. These controls show only when the catalog
could be read.

To turn them off, tick **I approve turning off model checks. New models then
show in n8n without a test request.**, then press **Turn off model checks**.
This makes no request to OpenAI and works even when the catalog is unavailable.
**Sign out** also turns model checks off, as a best effort.

Turning checks on or off needs the same running sidecar that was checked, and
the check expires after 20 minutes; press **Check installed account** under
**ChatGPT account** if it does. For the status messages, see
[Troubleshooting](troubleshooting.md#symptom-table).

### See plan and usage

Open **Manage**, **Usage**. **Plan and usage** lists the account and its email,
whether plan use is on, the image add-on's plan type while that add-on is
signed in, and how many models OpenAI lists and how many a completed request
verified.

Press **Refresh usage** to read the sidecar's request counts for the last 30
days: total requests and tokens, active days, the peak day, how requests ended,
and the three busiest models, with the rest folded below them. Days are UTC
days. A plan-usage error stays there with what to do next until a later request
completes; for a usage limit it offers **Manage usage**.

These are requests sent through Relmio, not your plan's usage. Relmio shows no
plan percent, reset time or credits; they stay on ChatGPT's Usage page, which
**Manage usage** opens.

Refresh usage only reads from the server. The wizard allows 10 reads in 15
minutes. The account check lasts five minutes, so press **Check installed
account** under **ChatGPT account** when it expires. A sidecar built before this
Relmio version counts nothing until you [update the
sidecar](#update-the-installed-sidecar), and requests from before the update
never appear. What the sidecar stores is in [Request
counts](security.md#request-counts), and the panel's messages are in
[Troubleshooting](troubleshooting.md#symptom-table).

## Claude on a VPS (experimental)

Choose **On my server**, **Claude**, then **With my Claude plan** to add a
private Claude Code companion beside an existing n8n. If you are already
connected, open **Manage**, **Server** and choose **Claude** there. It uses your
own Claude Pro or Max plan. The companion is `relmio-claude` at
`http://relmio-claude:14502/v1`. Relmio writes only to
`/docker/n8n-openai-oauth/claude`, under the operation lock
`/docker/n8n-openai-oauth/.claude-operation.lock`. It publishes no host port and
does not change or restart n8n. It needs the direct-root connection described
above.

You sign in yourself, in your own terminal, with `ssh -t root@<host> sh
/docker/n8n-openai-oauth/claude/login.sh`. Relmio never handles the paste code
or Claude credentials. The wizard can then check sign-in, list the approved
models, renew approval (it expires within 7 days), sign out, make a new key and
remove the companion. In n8n use a Basic LLM Chain with an OpenAI Chat Model:
Use Responses API off, Max Retries 0, Timeout at least 135000 ms, Batch Size 1.
It is text only. See [Set up in the browser
wizard](claude-subscription.md#set-up-in-the-browser-wizard),
[Security](security.md#claude-companion-custody) and
[Troubleshooting](troubleshooting.md#symptom-table).

## Next guides

- [Configure n8n nodes](./n8n-configuration.md)
- [SuperGrok on a VPS](./vps-supergrok.md)
- [Claude subscription (experimental)](./claude-subscription.md)
- [AI Assistant companion](./ai-assistant.md)
- [Manual installation](./manual-install.md)
- [Troubleshooting](./troubleshooting.md)

## Unsupported ChatGPT plan capabilities

The gateway provides model discovery and supported `/v1/responses` requests.
Audio, video, Files API management, moderation, stored
responses/conversations, and unsupported parameters are rejected, except
output-token caps, which are dropped. The
Responses `image_generation` tool stays unsupported; image routes work only
through the [optional image add-on](#turn-on-image-generation-optional).
The Chat Completions compatibility route accepts function tools through
`additional_tools`, with limits of 128 tools per list, 32 tool calls per
message or response, 128 KiB of arguments per
call, and 2 MiB of streamed arguments in total. It sends system messages
upstream as developer messages and rejects a named `tool_choice`, tool
namespaces and custom tools in streamed requests. Tool roundtrips passed live
on one ChatGPT account on a local macOS
setup on 2026-10-05; a VPS install was not tested live. Discovery does not
establish account access. See [Configure n8n nodes](n8n-configuration.md) and
the [2026-12-22 source check](openai-source-check-2026-12-22.md). The [2026-11-11](openai-source-check-2026-11-11.md) and [2026-10-05](openai-source-check-2026-10-05.md) source checks are historical.
