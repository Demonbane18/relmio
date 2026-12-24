# Troubleshooting

Use the current local SIWC wizard and the symptom table below. Keep provider
tokens and local bearer values out of support messages. Do not inspect token
files to troubleshoot the sidecar.

Always keep a current export or backup of your n8n workflows before using the
wizard or a manual VPS command. The documented installation adds a separate
sidecar; it does not delete, restart, or rebuild n8n.

## Run relmio doctor

`relmio doctor` checks Node.js, Docker and the Relmio connections on this
computer and prints one line per finding, with a next step for each problem.
With NPX, run `npx --yes --ignore-scripts --maxsockets=1 relmio@latest doctor`.
It only reads: it starts, stops, creates and removes nothing, takes no lock,
contacts no provider and prints no key, sign-in link, file content or raw Docker
output.
`relmio doctor --json` prints the same report as a JSON object with `schema: 1`,
for scripts and agents. Both forms exit with 0 when the check ran, even if it
found problems. Exit code 1 means the command was mistyped or the check could
not run. If doctor cannot start, check your Relmio installation and try
again. The error omits local paths.

`node_runtime_ok`, `docker_ok`, `connections_none` and `connection_healthy`
need no action. Doctor uses the local inventory. It does not sign in, test
inference or check online for updates. A connection can have several findings.
If a port is open unexpectedly, secure it first.

| Code | Meaning | Fix |
|---|---|---|
| `node_runtime_unpatched` | This Node.js version does not meet Relmio's security requirements. | Update to Node.js 24 (24.24.0 or newer) or Node.js 26 (26.15.1 or newer). |
| `docker_unavailable` | Docker or Docker Compose did not answer, so the doctor could not check containers. | See [Docker is not running](#docker-is-not-running), then run `relmio doctor` again. |
| `connection_stopped` | The connection is installed but stopped. | Run `relmio open` and check its row on Home. |
| `connection_partial` | The connection is only partly set up, or Docker reports it as not healthy. | Run `relmio open` and check its row on Home. |
| `connection_staged` | A ChatGPT setup stopped before it finished. | Run `relmio open` and press **Finish setup** on its row. |
| `connection_legacy` | An older credential-copy setup needs a fresh sign-in and a reviewed migration. | Run `relmio open` and press **Set up again** on its row. |
| `connection_unavailable` | Relmio could not check the connection: Docker is off, the Docker context changed, or its files no longer match what this Relmio generates. | Start Docker and run `relmio open`. If it stays unavailable, look for `install_older_version` in the same report. |
| `security_rebuild_required` | A connection needs security fixes even if it is running. In JSON, `securityRebuild` lists `node-base` for Node.js or `codex-ws` for the `ws` library, or both. | For the ChatGPT sidecar, Codex or Codex Chat Adapter, choose [**Update**](maintenance.md#update-a-chatgpt-connection-on-this-computer); the sign-in and key stay. For others, follow the [replacement steps](maintenance.md#nodejs-security-floors-and-base-images). Updating Relmio alone leaves the old runtime in place. |
| `n8n_update_available` | The one-click stack uses an older n8n image. | Press [**Update n8n**](local-n8n-stack.md#upgrade-an-older-stack) on the n8n row on Home. Relmio keeps your current data as a backup. |
| `n8n_update_running` | The one-click stack is being updated right now. | Wait for the update to finish, then run `relmio doctor` again. |
| `n8n_update_interrupted` | An update of the one-click stack stopped before it finished. | Run `relmio open` and press [**Recover**](#local-n8n-stack). Keep the Docker data volumes until that is done. |
| `model_runtime_outdated` | The installed Ollama runtime has a known security issue. | Once any download finishes, remove the model and set it up again. Removal deletes the model cache. |
| `model_download_unavailable` | Ollama withdrew the original Qwen3.5 download. | You cannot finish that download. Remove the model and set it up again with the current version. Removal deletes the cache. |
| `model_missing` | Ollama is running but the model is missing. | On Home, press **Download again** on the **Local model** row if offered. |
| `model_failed` | The model download or inference check failed. | Check disk space and network access, then press **Download again** on Home if offered. |
| `model_downloading` | The model is still downloading. | Wait for it to finish, then run `relmio doctor` again. |
| `loopback_exposure` | On Linux, Docker Engine before 28.0 can let other computers on your network reach ports bound to `127.0.0.1`. | Update Docker Engine to 28.0 or later. Until then, restrict network access to this computer. |
| `loopback_exposure_unknown` | Relmio could not confirm whether your engine keeps ports on `127.0.0.1` private. | Check the Docker engine and version. On Linux, use Docker Engine 28.0 or later. |
| `published_port_unexpected` | Docker exposes a service on a host port that Relmio would keep private. | [Block access and check ownership](#if-a-port-is-open-unexpectedly) before changing anything. |
| `published_ports_unchecked` | Doctor could not verify every host port. An interrupted setup may have opened a local port before saving the plan. | Secure any unexpected port first. Check Docker and unfinished setups on Home, then run `relmio doctor` again. |
| `install_version_unknown` | The managed Compose file has no recognizable Relmio release number. Doctor hides unrecognized text. | Check the connection on Home. Do not edit the managed files. |
| `install_older_version` | An earlier Relmio version wrote the files for Codex, the Codex Chat Adapter, standalone SuperGrok or SuperGrok for n8n. | A Codex endpoint or Codex Chat Adapter can be [updated in place](maintenance.md#update-a-chatgpt-connection-on-this-computer). For SuperGrok, check for a security warning before deciding whether to replace the connection. |
| `install_newer_version` | A newer Relmio version wrote this connection's files. | Manage it with that version or a newer one. |

### If a port is open unexpectedly

Block access to the port immediately. In Docker, check the published ports,
project and ownership labels against the installation's managed marker. A
name or label alone does not prove ownership. If anything differs, ask the
Docker administrator for help. Keep the managed files and volumes intact.
Do not change n8n to fix a companion.

- **Codex, Codex Chat Adapter or standalone SuperGrok:** Only `127.0.0.1`
  should be open. The dashboard has no removal action for these endpoints.
  Have the Docker administrator restore the local binding. The
  [manual Codex recovery steps](local-endpoints.md#recovery-and-uninstall)
  apply only to Codex.
- **Local model:** Anyone who can reach the port can use the model without
  a key. Relmio refuses removal while a port is published. Have the Docker
  administrator close the host port for the verified model container.
- **ChatGPT, SuperGrok, Claude or Assistant companions for n8n:** Ask the
  Docker administrator to close the companion's host port. It should be
  reachable only on its private Docker network.
- **One-click n8n stack:** The n8n service should publish only the chosen
  `127.0.0.1` port to container port `5678` over TCP. Older ngrok stacks
  may also publish the inspector on one `127.0.0.1` port to `4040` over TCP.
  Have the Docker administrator check the binding. Protect the data volume
  and encryption key before recovery.

Run `relmio doctor` again after the port is secure.

## Docker is not running

Start Docker Desktop or Docker Engine and wait until `docker info` and
`docker compose version` both succeed. Close any stale Relmio wizard tab, start
one fresh wizard session, and review the local plan again. Do not restart or
rebuild unrelated containers while checking the local endpoint.

## ChatGPT sign-in or model access fails

Start or reopen the current local wizard (`relmio open` for a persistent
installation). Sign-in opens OpenAI authorization in a new tab or window in this browser
when allowed, otherwise in your default browser. It returns to a loopback
callback. If the callback fails or expires, start a fresh attempt from the
active wizard. Do not reuse a stale authorization page or share its callback
URL, state, code, tokens, or full URL.

Check the selected account's state:

- **Identity-only:** identity was verified, but ChatGPT plan use was not
  granted. Choose **Allow ChatGPT plan use** and finish the separate consent.
- **Plan paused:** resume only if the selected registration still has its
  provider grant.
- **Reauthorization required:** choose **Sign in again** for that registration.
  For an installed connection, press **Refresh sign-in**.
- **Usage limit:** use **Manage usage** in ChatGPT. Do not switch accounts or
  retry through a different billing path.

Sign-in, plan permission, model listing, host admission, and completed
inference are separate checks. A token-service outage preserves the local
registration; a terminal refresh/identity failure may require reauthorization.

## Local image build failed

The local wizard intentionally does not show Docker build output, filesystem
paths, or stderr in the browser. Confirm Docker Desktop or Docker Engine is
running, check that the local disk has room for the image, and confirm your
network can reach the image registry. Then close the old wizard, start one new
wizard session, review a fresh plan, and retry. Do not delete an existing
managed endpoint or rebuild unrelated containers as a workaround.

## Hosted chat

The website's `/api/chat` is disabled and returns `410 Gone`. Local SIWC setup
does not enable the hosted endpoint. The old demo's browser extension and
stored sign-in applied to its former implementation; they are not required by
the current local wizard. If old saved site data remains in a browser, clearing
it is local cleanup only and does not revoke a provider session.


## Confirm the local package first

Close every old wizard terminal and browser tab, then run the newest published
build on your own computer, not on the VPS. Choose the command for the terminal
you already have.

macOS, Linux, WSL, or Git Bash:

```bash
curl -fsSL --connect-timeout 10 --retry 3 https://relmio.jpfusin.tech/install.sh | sh
```

Homebrew (macOS or Linux):

```bash
brew tap Demonbane18/relmio && brew trust --formula Demonbane18/relmio/relmio && brew install relmio
```

Windows PowerShell:

```powershell
irm https://relmio.jpfusin.tech/install.ps1 | iex
```

Windows Command Prompt:

```bat
for /f "delims=" %F in ("%TEMP%\relmio-install-%RANDOM%-%RANDOM%-%RANDOM%.cmd") do @if exist "%~F" (exit /b 80) else ("%SystemRoot%\System32\curl.exe" -fsSL --connect-timeout 10 --retry 3 --remove-on-error https://relmio.jpfusin.tech/install.cmd -o "%~F" && set "RELMIO_SELF_DELETE=%~F" && call "%~F")
```

These commands do not require Node.js to be installed. The curl (outside Git
Bash), PowerShell, and Command Prompt options reuse an installed Node.js 24
(24.24.0 or newer) or Node.js 26 (26.15.1 or newer) when `npx` is in the same
folder. They check only the `node` your shell runs (in Command Prompt, the
first `node.exe`) and run only that folder's `npx`. The curl and PowerShell
options never use a shell function, alias or relative PATH entry.
Otherwise they say why, for example `Installed
Node.js v24.x.y is older than the patched 24.24.0; using a verified temporary
runtime.`, and continue with that runtime. The native Windows options do not
require Git Bash.
Git Bash always uses a verified temporary runtime through its bundled `winpty`
bridge so the native Node child receives terminal handles. Every portable path
shows staged **Please wait** messages while it downloads, verifies, and extracts
the official runtime. The Command Prompt bootstrap itself does not call
PowerShell, request elevation, or change Windows security policy.

After either Windows bootstrap starts Relmio, the running wizard uses the inbox
Windows PowerShell security API to apply and verify owner-only NTFS protection
before writing local credentials. Every native Windows launcher shares this
check. If an organization blocks the inbox tool or its security API, setup stops
before saving secrets; changing launch commands does not bypass the check.
macOS and Linux protect the same managed paths with POSIX permissions instead.

Homebrew is available from the public `Demonbane18/relmio` tap. Homebrew's
[Tap Trust](https://docs.brew.sh/Tap-Trust) model requires an explicit trust
decision for third-party formulae; this command scopes that decision to
`Demonbane18/relmio/relmio` only. It does not trust the whole tap or disable a
global safety control. The WinGet command stays hidden until Microsoft accepts
its catalog pull request and the catalog updates. Until then, use Homebrew or
one of the direct bootstrap commands on this page.

If you choose the existing-Node fallback, confirm Node.js is 24.24.0 or newer
on 24, or 26.15.1 or newer on 26, and check the published package version
first. The `relmio` command prints a warning on any other version and still
starts:

```bash
node --version
npm view relmio version
npx --yes --ignore-scripts --maxsockets=1 relmio@latest
```

Run NPX commands from your home directory or another trusted folder.

The NPX command above, `relmio` without arguments and the hosted launchers
run the wizard in the foreground. Keep the terminal open. If the browser
accepts the launch, press Enter there to reopen the page with a fresh
owner-only, single-use handoff. If the launch fails, the wizard closes.
Check your default browser and run the original command again.

`relmio status` and `relmio open` apply only to the persistent dashboard,
not to a foreground wizard. Without a global install, use these explicit
NPX commands to manage that dashboard:

```bash
npx --yes --ignore-scripts --maxsockets=1 relmio@latest status
npx --yes --ignore-scripts --maxsockets=1 relmio@latest open
npx --yes --ignore-scripts --maxsockets=1 relmio@latest stop
```

Relmio does not print or pass the dashboard session capability in a browser URL.

Relmio opens SIWC authorization in a new tab or window in this browser when allowed,
otherwise in your default browser. If neither opens, check your browser's
pop-up settings and default-browser setup. Use **Stop** in the active wizard
before starting a fresh attempt. The wizard does not offer a manual
authorization URL.

You do not need to sign in to npm, configure npm 2FA, or own this package to
run any public command. npm authentication is required only for the
maintainer who publishes a release.

## Quick VPS checks

On the VPS:

```bash
docker compose \
  --project-name n8n-openai-oauth \
  --file /docker/n8n-openai-oauth/docker-compose.yml \
  ps
```

```bash
docker compose \
  --project-name n8n-openai-oauth \
  --file /docker/n8n-openai-oauth/docker-compose.yml \
  logs --tail=50 openai-oauth
```

Check whether Docker published the sidecar port:

```bash
docker compose \
  --project-name n8n-openai-oauth \
  --file /docker/n8n-openai-oauth/docker-compose.yml \
  port openai-oauth 10531
```

Success is no output. `10531/tcp` shown in `docker ps` without a host address
is only an internal container port. A value such as `0.0.0.0:10531` or
`127.0.0.1:10531` is a real host mapping and must be investigated rather than
bypassed.

## Symptom table

| Symptom | Meaning | Fix |
|---|---|---|
| `node: command not found`, `node is not recognized`, or Node.js is older than 24.24.0 (24.x) or 26.15.1 (26.x) | The NPX fallback cannot use the local runtime, or it lacks the newest Node.js security fixes. `relmio` prints `Warning: Node.js <version> is not a patched Node.js 24 or 26 release.` | Update Node.js, or use the macOS/Linux curl command or the native Windows PowerShell/Command Prompt command above. Either can run with a verified temporary runtime. Do not install Node.js on the VPS for the wizard. |
| The curl or Command Prompt command prints nothing for more than a few seconds | The connection to `relmio.jpfusin.tech` stalled before the installer arrived. Commands copied before December 23, 2026 could wait more than a minute without a message. | Press Control+C, copy the command above again and run it. It gives up on a connection that is not set up within 10 seconds and tries three more times. If it still fails, use another network. With a patched Node.js 24 or 26 you can also run `npx --yes --ignore-scripts --maxsockets=1 relmio@latest`, which does not use this website. |
| `npx` or `npm install` shows its spinner for half a minute or longer | A connection to npm stalled, and npm waits before it tries again. By default npm opens up to 15 connections at once, which makes this more likely. Commands copied before December 23, 2026 still do that. | Leave it running, or press Control+C and use the current command, for example `npx --yes --ignore-scripts --maxsockets=1 relmio@latest`. The hosted installers also use one connection. |
| `curl` or `sh` is not recognized on Windows | The macOS/Linux command was pasted into a native Windows terminal. | Use the PowerShell command in PowerShell or the collision-safe temporary-file command shown above in Command Prompt. Git Bash is not required. If Command Prompt does not have `curl`, update Windows or use the PowerShell route. |
| Git Bash reports that stdin or stdout is not a TTY | Direct NPX on older Git Bash can pass mintty pipes to native Node.js. | Use `curl -fsSL --connect-timeout 10 --retry 3 https://relmio.jpfusin.tech/install.sh \| sh`; the hosted launcher uses the bundled `winpty` bridge. For direct NPX on Git Bash 2.38.1 only, prefix the process with `MSYS=enable_pcon`. Do not add a global Git setting. |
| Windows cannot locate its built-in security tool or apply owner-only protection | The bootstrap may have started successfully, but the running wizard could not use the inbox Windows PowerShell security API to protect and verify its local files. | Setup stops before saving secrets. Ask the Windows administrator to allow the inbox security API, then retry. PowerShell, Command Prompt, `npx`, and other Windows launch methods all use this same check and do not bypass it. |
| The bootstrap stays on one of the stages `[1/4]` to `[4/4]` | Node.js is missing, older than the patched 24.24.0 or 26.15.1, another release line, not a program file on an absolute PATH entry, or has no `npx` in its folder, so the bootstrap is downloading, checking, or extracting a temporary Node.js 24 runtime. | Keep the terminal open while the deterministic stage messages advance. A stalled connection to `nodejs.org` is replaced, up to nine tries. If all of them fail, nothing was installed: run the command again, or install Node.js yourself. The runtime is verified before it runs and is not installed system-wide. After the wizard exits, the installer tries to remove its temporary files up to three times. |
| `Temporary installer files remain at "..."; you can delete this directory.` | Cleanup could not remove the installer's temporary directory. The wizard's result is unchanged. | Wait for programs using the files to release them, then delete only the printed directory. It may contain the Node.js download, checksum files, unpacked runtime and, on Git Bash, a small runtime-path helper. |
| A bootstrap reports a checksum mismatch | The Node.js download did not match its reviewed official SHA-256 checksum, so it was not executed. | Retry on a trusted connection. Do not bypass the check. If it repeats, use an existing Node.js 24.24.0+ or 26.15.1+ installation and report the sanitized error. |
| A bootstrap says `The Node.js manifest offered v24.x.y, which is older than the patched 24.24.0.` | The official `latest-v24.x` checksum list named a release without the security fixes, for example from a stale mirror or cache. No runtime was downloaded or run. | Retry later on a trusted connection. Do not bypass the check. |
| Windows PowerShell shows `[eval]:1` before the wizard starts | An older bootstrap passed a JavaScript expression through `node -p`; PowerShell native-argument handling can alter that expression. | Update to the latest `relmio@latest` and rerun the same PowerShell or Command Prompt command. The current bootstrap parses the literal `node --version` output and reuses only a patched Node.js 24 or 26. |
| Windows reports `spawn EINVAL` when starting ChatGPT sign-in | An older wizard tried to execute `npx.cmd` directly; Windows requires the current Node runtime to launch npm's JavaScript CLI. | Update to the latest `relmio@latest` release and restart the setup command. The current wizard keeps the macOS/Linux/WSL/Git Bash `npx` path unchanged. |
| The Windows package launcher reports `Relmio installation paths are too long` before the wizard opens | Its fixed `MAX_PATH`-sized buffers cannot represent the installed runtime or CLI path. This limitation is specific to that launcher and does not establish general Windows long-path support. | Use the PowerShell or Command Prompt bootstrap above, which runs a verified temporary runtime. Do not change the Windows long-path registry setting as a workaround. |
| The dashboard or a companion action reports `RELMIO_LOCK_UNVERIFIED` | Another computer may still be using the lock. After a Linux reboot, older locks cannot prove which computer created them. | Check every computer that shares the home folder. If you cannot rule out a running operation, leave the lock alone. Follow [local lock recovery](local-dashboard.md#recover-a-local-lock-after-a-power-loss). |
| A local n8n action says it completed but Relmio could not release its operation lock | The owned Docker action finished, but the private local lifecycle lock could not be cleaned up safely. Relmio leaves the lock or its quarantine evidence instead of guessing. | Close and restart Relmio before another local n8n stack install/removal, then reopen the wizard and verify the detected owned stack. Do not manually delete lock or Docker resources. |
| A local install reports `install_unconfirmed` | The install stopped before Relmio could confirm it, so part of it may remain. The used plan cannot be replayed; your entered settings are kept. | Read the error, then press **Home** and look for a leftover connection. Manage or remove it there before you install again. If nothing is left, press **Try again**. A failure without a named or marked field is not advice to change a working setting. |
| A bridge refresh says it could not freeze the owned sidecar or prove a quiesce snapshot | The Docker Linux-container freezer is unavailable, the exact owned container changed, or the credential writer was caught with an incomplete file. Relmio does not fall back to `docker stop`, promote a stale snapshot, or touch n8n. | Keep the evidence in place. On Docker Desktop, confirm the `desktop-linux` engine is running, wait for the existing sidecar writer to finish, reopen the current wizard, and retry once. If Relmio says the exact sidecar state was preserved for inspection, inspect that owned project before retrying; do not delete journal files manually. |
| Home says **A newer n8n is ready** | Updating Relmio and resuming a stack both leave its n8n image unchanged. | Press **Update n8n** for a verified one-click stack. [See the review and manual fallback](local-n8n-stack.md#upgrade-an-older-stack). |
| `CONFIRMATION_REQUIRED` or `REVIEW_REQUIRED` | The change was not confirmed or the review expired, was used or no longer matches. | Press **Check again** on Home, review again and confirm only if you agree. |
| `UNSUPPORTED_STACK` or `ATTESTATION_FAILED` | Relmio could not verify a supported running stack, its files, image or volume. | Check Docker, original files and volume mounts. If you restored an old folder, recover the latest matching files before continuing. Do not force removal. |
| `INSUFFICIENT_SPACE` | Docker lacks room for a verified copy and migration. | Allow twice the size of your n8n data plus 1 GiB free, then review again. |
| `BUSY` or `UPGRADE_PENDING` | A change is running or an update was interrupted. | Wait for the installation or import to finish. Open Home to see the progress, or press **Recover**. |
| `UPGRADE_FAILED` or `RECOVERY_REQUIRED` | Relmio could not finish the update. **Your previous n8n is back** means your old version is running again. | Start Docker, press **Check again** on Home and [check the recovery steps](#local-n8n-stack). |
| `BACKUP_REFUSED` | The copy is mounted, active, needed by recovery or no longer matches its record. | Check the volume in Docker and finish any recovery. If deletion was interrupted, confirm the same backup again. |
| `LOCAL_N8N_LIFECYCLE_LOCK_RELEASE` | The operation finished but its lock did not close normally. | Restart Relmio and check the stack before another change. Do not delete lock files yourself. |
| The n8n row on Home says **Stopped** | Relmio attested the complete owned container, network, and volume set, and found the runtime containers stopped. | Press **Start**. It starts only the existing owned containers; it never recreates services, deletes the n8n volume, or changes the generated configuration. If this n8n has a public link, Relmio names the address and asks first. |
| The n8n row on Home says **Setup did not finish** | An ownership-attested stack is incomplete, mixed, or unhealthy. It is not safe to start it as though it were complete. | Press **Show steps**. Use only the separate removal recovery after exporting any needed n8n data. Do not use Docker commands against a guessed project name. |
| The n8n row on Home says **Could not be checked** | Relmio could not safely verify the marker, Docker context, ownership labels, or runtime state. | No start or removal control is offered. Reopen the current wizard after Docker is stable; do not bypass the check with manual edits to Relmio-managed files. |
| A new local n8n stack attempt asks for ngrok credentials again | Docker startup failed while ngrok was enabled, but Relmio re-attested cleanup and proved no owned resources remain. This is commonly an ngrok hostname that is not reserved for the account or an inactive/incorrect agent authtoken. | Confirm the hostname in ngrok Domains, copy only one active value from **Your Authtoken** or **Settings → Authtokens**, then re-enter the Basic Auth username and password. Relmio intentionally clears the ngrok and Basic Auth fields before retrying. |
| The setup plan fails when it includes Code Sandbox | Code Sandbox needs Docker Desktop's privileged containers and its Linux engine on macOS and Windows. | Use Docker Desktop's Linux engine. On Windows, select the `desktop-linux` context. Then review and install the stack again. |
| `Remove the add-ons connected to this n8n first: ...` | Add-on containers are still attached to the owned n8n stack. | Remove each named add-on under its **Manage** page, then remove n8n. |
| The last screen says `Look in n8n first. It may have "Relmio ChatGPT plan" already.` or names another credential | Relmio could not confirm the n8n credential import. This does not prove that the credential was not created. | Check n8n Credentials for the named credential first. If it is missing, follow the numbered steps on the same screen. |
| An AI client's n8n MCP tool (for example n8n-mcp) reports `Transport closed` after creating or reading a workflow | The connection between your AI client and its MCP server ended. Relmio does not install, proxy, or configure MCP servers. Creating or saving an n8n workflow does not call the Relmio model endpoint or run any Relmio Docker action. The error alone does not show that n8n or the Relmio endpoint failed. | Reconnect or restart the MCP server from your AI client and check that server's own logs. For HTTP transport, also check its health and `/mcp` endpoints and any reverse-proxy timeout. Do not restart n8n or the Relmio sidecar as a first step. After the MCP tool responds again, re-read the workflow, then test the model with the fixed prompt in [Configure n8n nodes](n8n-configuration.md). If the n8n row on Home says **Stopped**, press **Start**. |
| n8n reports `ECONNREFUSED` or `ENOTFOUND` for `n8n-local-model` | The model endpoint is private to the selected Docker network; a running container alone also does not prove that a model passed its inference check. | Use exactly `http://n8n-local-model:11434/v1` and confirm n8n and the model share the selected network and the model status is ready. Do not use `localhost` or publish a host port. The API has no authentication, and the n8n API-key field is ignored; trust every container on that network. |
| A local model download failed, was interrupted, or remains not ready | Partial data may remain in the owned cache and use disk. Retry preserves the cache but does not guarantee an interrupted transfer resumes from its previous byte. The model is not ready until its reviewed manifest digest, quantization, acquisition, and inference checks pass. | On this computer, press **Download again** on the **Local model** row. On the VPS page for the local model, press **Try again**. Do not clear cached weights as a retry step; deleting them requires separate reviewed confirmation. If VPS ownership or an operation lock is ambiguous, stop and inspect rather than removing lock files or starting another writer. |
| A model identity or quantization check fails | The registry's mutable model tag no longer matches the catalog's reviewed full manifest digest or quantization. The downloaded content is rejected before inference and never reported ready. | Do not pull an alternate tag, bypass the identity check, or assume changing the tag updates the approved catalog. Keep the sanitized failure details and use only a later reviewed catalog/update path. Cache deletion remains a separate reviewed action. |
| Local model setup is run without internet access | Disabling Ollama cloud features does not make setup offline; Docker must fetch the runtime image and Ollama must download the selected model. | Restore access to the required image/model registries before retrying. Do not add a provider key or enable a cloud fallback. |
| Docker Desktop shows a WSL error `0x800705aa`, or Relmio says the WSL engine could not start | Docker Desktop was idle and tried to start its Linux VM; Windows did not have enough free memory or Hyper-V resources. Relmio did not change n8n. | Close memory-heavy apps, run `wsl --shutdown`, start Docker Desktop, wait until `docker info` works, then retry the same reviewed plan. Do not delete Relmio-managed files by hand. |
| The browser did not open | A failed initial launch closes the foreground wizard. An accepted launch can still leave the page out of sight. | If the launch failed, check your default browser and rerun the foreground command. If the launch was accepted, press Enter in the active terminal. For a persistent dashboard, run `relmio status`, then `relmio open`. |
| The wizard says `This page lost its link to Relmio` or `Relmio does not answer` | The address was opened in a new tab or from a bookmark, or Relmio was restarted or closed. A page works only in the tab that Relmio opened. | Close the tab. Press Enter in the terminal that runs Relmio, or run `relmio open` for a persistent dashboard. |
| `relmio status` says another Relmio version is running | An older compatible dashboard daemon is still serving its version-bound UI after a package upgrade. Relmio will not silently reuse it. | Run `relmio stop`, then `relmio start` and `relmio open`. For NPX, repeat the full `npx --yes --ignore-scripts --maxsockets=1 relmio@latest` command before each action. Do not delete `.relmio/control` manually if Relmio reports malformed or incompatible state. |
| After an upgrade, `relmio grok login`, SuperGrok key rotation or `relmio grok login --n8n` says `The managed Grok Build files changed. Nothing was launched.` or `The local SuperGrok managed configuration changed. Nothing was changed.` | Relmio 0.25.1 and earlier compared the installed files with what their own version would generate, so they refused files an earlier release wrote. | Update to the latest Relmio and try again. Relmio accepts the exact files any release from 0.20.0 on generated. If the message stays, a file was edited after setup or the companion is older than 0.20.0; set it up again. A companion an earlier release built still runs its older base, so Home says **Too old, set it up again**. Do that when you can. |
| After an upgrade, a Codex or Codex Chat Adapter endpoint on this computer shows as unavailable, or a new key, **Sign out**, **Pause plan use** or **Use ChatGPT plan** says `The installed Codex Compose file changed.` | Same cause: Relmio 0.25.1 and earlier compared the Compose file with what their own version would generate. | Update to the latest Relmio and press **Check again** on Home. If it stays unavailable, the Compose file was edited after setup; follow [Recovery and uninstall](local-endpoints.md#recovery-and-uninstall). An endpoint an earlier release built says **An update is ready** or **A security update is ready**: press [**Update**](maintenance.md#update-a-chatgpt-connection-on-this-computer). |
| **Start**, **Use ChatGPT plan** or **Refresh sign-in** says `An earlier Relmio built this connection's runtime, and it misses security fixes.` (`local_security_rebuild_required`) | The Codex endpoint or local ChatGPT sidecar uses an older Node.js base or a `ws` version below 8.23.4. This includes installs from Relmio 0.25.1. | Choose [**Update**](maintenance.md#update-a-chatgpt-connection-on-this-computer), then try again. The sign-in and the Relmio key stay. |
| An action on a ChatGPT connection says `An update of this connection did not finish.`, or its row still offers **Update** after an update stopped partway | An update on this computer was interrupted, for example because Docker stopped. | Start Docker and choose [**Update**](maintenance.md#update-a-chatgpt-connection-on-this-computer) again. It finishes the update or puts the old version back. |
| A local account action reports `local_image_missing` | The service image is unavailable. Codex and the local ChatGPT sidecar first try the image ID retained by the exact owned container when only the tag is gone. If that image is also missing, account helpers refuse; they never build the installed files. | For schema-3 Codex installs, follow [missing-image recovery](local-endpoints.md#recover-a-schema-3-codex-installation-with-no-image). This is a manual ownership review, not an automatic repair: choose whether to retain the old sign-in offline or explicitly discard it, archive the old managed directory, then set up a new registration. Before discarding credentials, revoke the connection in the provider's account settings where available; deleting a volume does not revoke it. SuperGrok can be set up again through its reviewed setup. Do not apply the Codex commands to n8n sidecars: if their image is truly gone, keep their files and volumes for a separately reviewed cleanup. |
| An old wizard page reports an invalid or expired setup session | The local server was closed or a newer wizard run created a different private session. | Close the old page. Press Enter in the active foreground terminal or rerun the command if it closed. For a persistent dashboard, run `relmio open`. |
| `npx` appears to run an older wizard | An old terminal or tab is still active, or the package was run without an explicit tag. | Close old runs, check `npm view relmio version`, then run `npx --yes --ignore-scripts --maxsockets=1 relmio@latest`. |
| The setup guide covers something you want to read or press | The guide keeps clear of the field you are using, the step's main button and error messages, and folds itself away when nothing fits. It can still cover other text or controls, mostly in small windows. | Press the down arrow at the top of the guide (**Hide guide**), or Escape while the guide has focus. It folds back into a small button that shows the current tip title, or **Help** when the walkthrough is off. Press that button to bring the tip back. To turn the guide off, press **Skip guide** or the **Setup guide** button in the top bar (in the menu on very narrow windows). |
| A ChatGPT authorization page expired or sign-in failed | The active loopback transaction may have expired, been cancelled, or failed identity verification. | Return to the current wizard and start one fresh sign-in attempt. Do not share the callback URL, state, code, tokens, or full authorization URL. |
| The wizard blocks another sign-in after cancellation | Relmio could not confirm that the original browser helper and transaction stopped safely. | Follow the wizard's recovery message. If it says to restart Relmio, close only the identified helper and restart the local wizard; do not launch another sign-in while the state is uncertain. |
| A connected account cannot request models | Identity may be verified without the separate `chatgpt.tokens.use.direct` plan grant, or plan use may be paused. | Select the intended registration and check its plan-permission state. Complete separate ChatGPT consent or resume plan use as offered. |
| A model request returns `subscription_sharing_usage_limit_exceeded` (`429`), even after some text arrives | You reached a plan limit or the weekly limit set for this app in ChatGPT. | Pause requests and open [Manage usage](https://chatgpt.com/settings/usage) to see which limit applies and when it resets. Signing in again does not restore usage. Relmio does not infer a reset time, rotate accounts, or switch billing. |
| A model request returns `subscription_sharing_usage_unavailable` or `subscription_sharing_user_unavailable` (`503`) | OpenAI could not check usage or account details. This does not mean you reached a limit. | Keep the same registration and try again later. Treat any partial text as an unfinished answer. |
| A model request returns another `503` or `stream_interrupted` | Provider admission or transport did not complete. | Keep the same registration and use the shown retry/recovery action later. Relmio does not replay partial output as success or fall back to another provider. |
| SIWC discovery is unavailable before refresh starts | No refresh POST was sent; the saved registration remains active and the wizard reports retry-later. | Retry the same registration when discovery is available. Do not switch accounts or delete the session. |
| A refresh POST receives HTTP 503 `temporarily_unavailable` | Relmio restores the session it had before the refresh and reports retry-later. This assumes OpenAI did not rotate the refresh token; OpenAI does not document that guarantee. | Retry the same registration later. If a later refresh fails or is uncertain, follow that recovery. |
| A refresh POST receives another error, or its network outcome is uncertain | Relmio freezes the registration before sending the POST and disables plan use. Token bytes are retained when possible, but no old refresh token is retried; `invalid_grant` is the terminal exception that clears unusable tokens. | Follow any configuration repair shown, then complete a fresh SIWC sign-in for the same registration before model use. For an installed connection, press **Refresh sign-in**. Sign-out from frozen state is revocation-unconfirmed even if OpenAI returns HTTP 200. |
| Sign-in says `ChatGPT sign-in was declined.` or `ChatGPT plan use was declined.` | You declined the request in ChatGPT. No token request was made. A declined plan request leaves the existing verified registration unchanged. | Start sign-in or **Allow ChatGPT plan use** again if you want to grant it. |
| A request returns 503 `siwc_lock_unavailable` | The account lock is busy or Relmio cannot verify its owner. After a Linux reboot, a matching machine fingerprint allows immediate recovery. Without a fingerprint, the lock must be more than 20 minutes old. On the same boot, a lock from another container or PID namespace has a 10-minute lease. | Check the computer's clock, wait and retry. If this persists, ask an administrator to check the owning computer and any containers using the account. Do not delete session locks by hand. |
| The SIWC store is on a synced folder or network share | The SIWC store relies on local-disk locking and atomic writes from one kernel. Sync tools and network shares can break those guarantees. | Keep `N8N_OPENAI_OAUTH_HOME` (or the sidecar volume) on a local disk that is not synced. |
| The wizard says **An earlier setup did not finish**, or Home says **Setup did not finish** for ChatGPT | The install stopped partway, for example after a crash or lost connection. Its status is `staged`. | Press **Repair** on a server or **Finish setup** on this computer. Choose the account under **ChatGPT account**, press **Finish the install**, read the plan and press **Install**. Relmio continues the same installation without deleting data or starting a second refresh writer. Plan or token changes on that account since the interruption do not block it. If the session had already moved, a new one-time key replaces the old one. |
| Answers from the VPS sidecar are empty but the request succeeds | The sidecar may be running an image built by an older Relmio version, for example one from before the fix for OpenAI's empty `output` field. The files on the server can be current while the running image is not. | Connect to the server, press **Manage**, open **Version**, press **Check for an update** and confirm. Relmio rebuilds only the sidecar; the ChatGPT sign-in, the one-time key and n8n stay unchanged. See [Update the installed sidecar](vps-and-n8n.md#update-the-installed-sidecar). If it says `Relmio is up to date.`, the image was already built from this version's files. |
| The wizard says **Relmio needs a repair** (`The sidecar's container was removed from this server.`) | Someone removed Relmio's container, for example with `docker compose down` or in a Docker manager. Its sign-in, settings and key are still on the server. | Press **Repair**, then **Repair now**. Relmio builds the sidecar again and starts it, unless plan use was paused or signed out. n8n keeps the same key. |
| The wizard says `This Relmio was rebuilt by someone else.` or `This sidecar was rebuilt outside Relmio.` | The running image, or the one that would start next, is not the one Relmio built, for example after `docker compose build` or a redeploy in a Docker manager. | Press **Update** and confirm to get Relmio's own version back. Before that, Relmio gives it no new sign-in and does not start it. If you did not rebuild it yourself, find out who has root access to the server before you sign in again. |
| Setting up the Codex endpoint or the Codex Chat Adapter stops with `The installed Codex SIWC operation could not be attested.` | Relmio 0.19.0 to 0.26.2 built an image whose private folder was open to others, which its own check refuses. | Update to the latest Relmio, choose the same account and resume the setup. |
| The wizard says **An update did not finish** (`updating`) | A sidecar update stopped before it finished, for example after a lost connection, or the new sidecar failed its checks and Relmio stopped it. | Press **Finish update** and confirm. Relmio rebuilds the image and finishes the same update. The staged-install resume refuses an interrupted update, and a new install plan for this server is refused until it finishes (`vps_sidecar_updating`). If Relmio could not confirm that the sidecar stopped, do not use it until you inspect it. |
| Reviewing a plan says `A ChatGPT plan sidecar is already installed and running here.` (`vps_sidecar_owned`) | Relmio's sidecar already runs on this n8n network, and a second install is refused. The wizard then shows the screen for the installed sidecar. | Follow the main button on that screen, for example **Update**. If it says **Relmio is working**, there is nothing to install. See [Update the installed sidecar](vps-and-n8n.md#update-the-installed-sidecar). |
| The wizard says **Sign in to ChatGPT again**, or **ChatGPT account** under **Manage** says `Needs a fresh sign-in.` | OpenAI no longer accepts the installed sidecar's ChatGPT sign-in, or Relmio could not confirm its last renewal. | Choose [**Refresh sign-in**](vps-and-n8n.md#refresh-the-chatgpt-sign-in) and sign in with the same ChatGPT account. The Relmio key stays, so n8n needs no change. |
| Home says **Needs a new sign-in** for a ChatGPT connection | OpenAI no longer accepts its ChatGPT sign-in, or Relmio could not confirm its last renewal. | Choose [**Refresh sign-in**](maintenance.md#refresh-the-sign-in-of-an-installed-connection) and sign in with the same ChatGPT account. The Relmio key stays. |
| A sign-in reports `siwc_account_mismatch` (`This sign-in used another ChatGPT account or workspace than the connection.`) | You signed in with a different ChatGPT account than the connection uses. Relmio saved nothing, and the connection keeps its account. | Press **Refresh sign-in** or **Sign in again**, and pick the same account and workspace in ChatGPT. To switch accounts on purpose, [replace the account](maintenance.md#replace-the-account-on-an-installed-target). |
| Relmio says `OpenAI could not be reached. The saved sign-in is unchanged.` | Several tries to open a connection to OpenAI failed, so no refresh request was sent. | Check the network of the computer or server that runs the connection and try again. You do not need a new sign-in. |
| Reviewing a plan says `The selected ChatGPT account changed. Refresh it.` | Another account was selected while the wizard loaded the model list. A token refresh alone does not cause this. | Choose the intended account again, then review the plan again. |
| Reviewing a plan says `The account model catalog could not be verified.` | The account's model list contained an entry the wizard does not accept. Nothing was written. | Try again later. If it keeps happening, report it. Do not switch accounts or edit stored sessions. |
| Resume with a different account is refused | A fresh account can take over only after a confirmed "not accepted" result. Relmio refuses if the original receipt appears, and on a VPS while a one-off sidecar helper container is still present. | Reconcile the original handoff first. On a VPS, wait for or inspect the helper container before retrying. |
| An account stays in handoff-pending after an install | The destination may have accepted the session while the sender lost the acknowledgment. | Open **Repair** and press **Check the sign-in**. Tick the approval and press **Ask now** within five minutes. Relmio reads the destination's receipt and finishes the handoff. Without a receipt the sender stays frozen; complete a fresh sign-in. Old tokens are never restored. |
| The last screen says **Save your Relmio key** or **Save your key first** | Ownership moved to the destination, but a later finishing step failed. | Save the key now; it is shown only once. Do not use it until the reported issue is resolved, then review the installed target again. |
| The last screen shows the one-time key and an SSH identity warning | The install finished, but Relmio could not verify the SSH connection for image sign-in. | Save the key before leaving the page. Do not reinstall. Verify the server fingerprint, reconnect and open **Manage**, **Images** to check image sign-in. |
| A VPS install says the reviewed n8n container or network changed | The container or network ID no longer matches the reviewed plan, for example after n8n was recreated during an install. | Review the target again. Relmio never switches to a different container or network silently. After a completed ChatGPT install, recreating n8n, its network or the sidecar does not block status, refresh, update or sign-out. The SSH host key and the network name must match. |
| A VPS command times out or reports an unknown remote outcome | Every SSH command has a finite deadline (45 minutes by default, 30 minutes for an image build, 2 minutes for handoff acceptance, 5 minutes for publishing a managed file). Relmio closed that command without retrying; the remote effect may or may not have happened. | Inspect the exact target before trying again. Do not delete operation locks or temporary files by hand. |
| A refresh response's ID token or identity cannot be verified | The replacement tokens are saved only in a frozen record; no access-token lease is issued. | Follow the shown recovery, then complete fresh SIWC sign-in for that registration before plan use. |
| SIWC refresh returns `invalid_grant` | The previous refresh token is invalid; Relmio clears unusable token state and requires reauthorization. | Complete fresh SIWC sign-in for that registration. Relmio does not switch accounts or fall back to Platform API billing. |
| SSH connection or administrative preflight fails | Reachability, the confirmed host key, selected account/authentication, or the required administrative context did not pass. | Verify host/port from the machine running Relmio and compare the host fingerprint independently. Check the actual image username and selected method. Keep SSH policy unchanged; do not enable root/password login, bypass host-key checks, or expose Docker as a workaround. |
| SSH reports `ssh_root_login_disabled`, `ssh_auth_refused` or `ssh_not_root` | The server refused root and named another account, refused the offered password or agent keys, or accepted an account whose UID is not 0. | Under **More options**, check **Sign-in name** and the approved password or local agent key. ChatGPT, Assistant, SuperGrok and Claude VPS setups require a direct root login. Only the self-hosted **Local model** setup accepts a non-root account with passwordless `sudo -n`. Relmio does not ask anyone to change SSH policy, enable root/password login or edit sudoers. |
| A server check reports `vps_prereq_linux`, `vps_prereq_uid`, `vps_prereq_tools` or `vps_prereq_probe` | The check could not confirm Linux host access, effective UID 0, required GNU file tools, or readable probe output. A rejected `sudo -n` command or shell banner can also prevent confirmation. | Use the Linux host that runs Docker and n8n, not a service container. Have its administrator check the named prerequisite, GNU `dd`/`stat`/`find`, `sha256sum`, `awk`, directory tools and readable `/proc/self/mountinfo`. BusyBox is unsupported. For the model-only sudo route, `sudo -n true` must succeed without a password prompt, though that alone does not prove all prerequisites. No remote files were written by the probe. |
| A server check reports `vps_prereq_docker_cli`, `vps_prereq_docker_context`, `vps_prereq_docker_engine`, `vps_prereq_compose` or `vps_prereq_rootless` | Docker's executable, selected local engine, root-owned standard socket or Compose plugin failed its check. Rootless Docker and Podman are unsupported; Docker installed as a snap is outside the administrative PATH. | Check `docker info`, `docker compose version` and `docker context show` on the server in the selected administrative context. Use Docker Engine and its Compose plugin from Docker's packages. The context must already be `default` at the standard local socket; review inherited overrides before changing them. Relmio does not switch contexts, restart Docker or repair the host. |
| A server check reports `vps_prereq_builder_config` or `vps_prereq_default_builder` | Inherited build settings or a custom, shadowed or ambiguous saved builder selection prevent use of Docker's built-in default builder. | Have the administrator review `BUILDX_BUILDER`, `BUILDX_CONFIG`, `BUILDKIT_HOST`, `DOCKER_CONFIG`, `COMPOSE_BAKE` and the bounded saved selectors. `DOCKER_BUILDKIT` may be unset, empty or `1`. Do not remove selections blindly or run `docker buildx inspect`: it can write state and expose secrets. Relmio never switches or initializes a builder during the check. |
| The VPS accepts only an SSH key or passkey | Relmio uses a supported local agent, not browser key upload or a provider browser-console session. | Select **Local SSH agent**, load/unlock the existing key in the local agent, and launch Relmio from that environment. Hardware-key or passkey support depends on that agent and its required interaction; no universal compatibility is promised. See [agent setup](hosting-compatibility.md#ssh-agent-and-administrative-access). |
| **Local SSH agent** is unavailable, untested, or authenticates in a terminal but not Relmio | A configured endpoint does not prove a loaded accepted identity. The dashboard may have an old environment; terminal SSH config/jump-host behavior is not automatically used. | Check the agent locally without sharing key listings. If its socket/environment changed, finish active operations, then restart only the Relmio dashboard from the agent-enabled environment. Windows native OpenSSH and WSL have separate agent contexts. Do not paste private-key data into a password field. |
| SSH succeeds but **Passwordless sudo -n** fails | This account's current policy does not permit the exact noninteractive administrative command context, or Docker/Compose/protected-directory prerequisites fail there. Sudo-group membership is not proof. | Have the administrator inspect the named prerequisite separately. Relmio does not collect a sudo password, edit sudoers, add groups or retry as root. Verify real rootful Docker Engine and Compose in that context, not a user-only plugin, rootless daemon or Podman shim. |
| Docker works but SSH preparation rejects its context or builder selection | The existing context must already be `default` at `unix:///var/run/docker.sock`; built-in default builder selection must be unambiguous and not shadowed by a saved named instance. A running builder is not required. | Have the administrator review the context and protected selector metadata separately, including inherited `BUILDX_BUILDER`, `BUILDX_CONFIG`, `BUILDKIT_HOST`, `DOCKER_CONFIG` or `COMPOSE_BAKE` overrides. Do not paste config/selector files into support messages, remove selections blindly, or use `buildx inspect` assuming it is harmless: it can write state and expose secrets. Relmio does not switch contexts or repair the host. |
| Local model setup rejects Docker builder selection | The local attestor accepts a canonical `current` record with an empty `Name` without interpreting its `Key`; a named `default` must match the reviewed local Docker host. Malformed/noncanonical records, other nonempty names, an unsafe reviewed-host fallback, or an `instances/default` shadow still fail closed. | Do not clear or rewrite saved selectors, switch contexts, or use `buildx inspect`. If setup leaves a managed partial installation, check the **Local model** row on Home and press **Download again** only after reviewing the fresh plan; retry retains owned state and re-attests the selection. |
| SSH preparation rejects `DOCKER_BUILDKIT`, required Linux tools or mount information | The guard does not permit classic-builder fallback and needs filesystem ownership/link/mount checks in the selected administrative context. | `DOCKER_BUILDKIT` may be unset, empty or `1`, not `0` or another nonempty value. Ask the administrator to inspect required GNU upload tools, `find`/`awk`/directory tools and readable `/proc/self/mountinfo`; do not bypass the guard or change unrelated host policy automatically. |
| A VPS build leaves an operation lock or reports uncertain build-state cleanup | The confirmed action may have created temporary `buildx` state inside its owned model, SuperGrok, Claude or OpenAI operation lock. Interrupted or ambiguous cleanup can retain the lock and a partial tree; the main action may already have run. | Stop and inspect the exact owned operation with the administrator. Do not recursively delete locks, prune Docker, run Compose `down` or clear model weights as automatic recovery. Follow [operation-lock recovery](maintenance.md#vps-build-state-and-operation-lock-recovery); build-state cleanup never removes n8n or model-cache data. |
| A VPS action reports `vps_operation_lock` | Another operation may hold the lock, an earlier action was interrupted, or cleanup could not be verified. The message names the lock folder; it lives under `/docker/n8n-openai-oauth`. | Wait if another Relmio action is still running. Otherwise leave lock folders alone and have the server administrator inspect the exact operation using [operation-lock recovery](maintenance.md#vps-build-state-and-operation-lock-recovery). An accompanying unknown-outcome warning means the action may already have run; do not repeat it blindly. |
| A VPS action reports `vps_step_compose_config`, `vps_step_build`, `vps_step_start` or `vps_step_image_check` | Compose refused the helper configuration, the image build failed, startup did not become healthy in time, or Docker could not inspect the built image. These are operational failures, not proof of an ownership mismatch. | Read the route-specific next action on the page. Check Compose, free disk space, outbound registry access and available memory on the server; a missing Buildx warning can help explain a build failure. Use the offered reviewed retry, replacement or removal flow for that helper only. Existing n8n was not changed. |
| Review reports `vps_host_unsupported_cpu` | A pinned artifact cannot run on the server's reported CPU type. The SuperGrok and self-hosted model routes require `x86_64` or `aarch64`; Claude also accepts only its supported `amd64` or `arm64` platform. | Use a supported host for that setup. Review refuses before installation writes; do not change checksums or force another platform to bypass the check. ARM64 VPS operation remains untested. |
| The OpenAI bridge refuses an existing `Dockerfile.dockerignore` | The managed bridge accepts only an absent file or its exact safe owned build-context allowlist. An unknown existing file must not be overwritten. | Have the administrator inspect that file and ownership separately. Do not delete it blindly or include credential/sibling/state directories in the build context as a workaround. |
| An OAuth bridge, Assistant, SuperGrok or Claude VPS action says the SSH session is model-only | Noninteractive sudo deliberately excludes credential-bearing VPS operations because administrator sudo I/O recording may capture stdin. | Continue model management, or disconnect and use a separately approved direct-root session for the other flow. Do not enable root SSH just for Relmio. Agent authentication does not remove this privilege boundary. |
| The `/docker` prerequisite fails | The administrator-managed parent is absent, symlinked, not root-owned, or group/other writable. Relmio only manages its reviewed subtree. | Ask the administrator to inspect and prepare the intended parent separately. Do not recursively loosen permissions, stage files in `/tmp`, or expect Relmio to create `/docker`. Existing n8n must remain unchanged. |
| The guide says the server needs a `/docker` folder (`vps_prereq_docker_dir`) | Relmio requires an existing root-owned directory that is not a symlink and is not writable by group or others. Relmio does not create this folder. | On your own server, run `sudo install -d -o root -g root -m 0755 /docker`. If the path already exists, inspect it first and do not replace a symlink or change unrelated data blindly. Then retry the check. This prepares only the parent directory; it does not authorize an installation or changes to n8n. |
| Review reports `vps_network_unsupported` | The selected network is one of the known unsupported cases: Docker's default `bridge`, `host` or `none`, or an internal network without the outbound access the helper needs. A network this check does not classify is not certified by getting past it. | Choose another eligible network already attached to n8n. If none exists, have the n8n administrator prepare a user-defined network through n8n's normal deployment process, then refresh discovery. Relmio does not change n8n's networking or publish a port as a workaround. |
| A model network is rejected as unprotected or unsupported | An active IP family uses `nat-unprotected`, an unknown/isolated mode, or another required existing-bridge property is missing. | Select an already eligible trusted user-defined bridge attached to n8n, if available. Default/NAT and filtered `routed` modes are not rejected merely for direct routing. Do not change n8n's network or publish `11434`/`10531` to bypass the boundary. |
| The local/VPS model reports an unsafe or incomplete owned-container attestation although its Docker security option is enabled | Relmio accepts Docker's bare, `:true`, and `=true` enabled spellings, while still rejecting missing, disabled, malformed, or conflicting values. It also accepts a bounded canonical Docker Buildx `current` record with an empty `Name` without interpreting its `Key`; named `default`, fallback and shadow checks remain fail-closed. These are attestation compatibility fixes, not inference or model-quality fixes. | Relmio 0.18.0 stable includes these attestation fixes. Open the dashboard with `npx --yes --ignore-scripts --maxsockets=1 relmio@latest local`, then press **Download again** on the **Local model** row only after reviewing the fresh plan. Retry retains the owned state and cache; do not clear the model cache or change n8n to work around an attestation failure. |
| Render SSH works but the model wizard cannot use it | Render connects to a service container, not the Docker host required by this adapter. Sudo or a Docker CLI inside that service does not grant host ownership. | Choose the Render guidance and follow the [manual paid private-service recipe](hosting-compatibility.md#render-manual-private-model-service), or use a qualifying existing Linux VM. Do not rebuild n8n with Docker-in-Docker. |
| A manual Render service is healthy but n8n cannot use the model | TCP health does not prove weights or inference are ready; the caller may have the wrong internal DNS, region/workspace/environment, or worker location. | Validate acquisition in the model service's runtime with its own disk, then real inference from an authorized private-network caller and the actual n8n worker. Use the service's internal address, not the managed Docker alias or `localhost`; never make the model public as a probe workaround. |
| The SSH fingerprint changed | The server was rebuilt, its host keys changed, or the connection may be reaching a different host. | Stop. Verify the address and the new fingerprint through the VPS provider console before confirming it. Never bypass the comparison. |
| The wizard cannot find n8n | No running container matches the supported n8n image discovery. | Run `docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'` on the VPS. Start or repair n8n through its own deployment process; do not make the wizard recreate it. Then press **Check again**. The wizard keeps the verified SSH connection and does not ask for the password again; changing the server details needs a fresh identity check. |
| No shared Docker network is listed | n8n is not attached to a usable user-defined network. | Inspect n8n's networks and choose one the sidecar can join. Do not publish port `10531` as a workaround. |
| n8n cannot reach `n8n-openai-oauth` | The n8n container may not share the selected network, or the sidecar may not be running. | Use `http://n8n-openai-oauth:10531/v1` from the selected Docker network. Do not use `localhost` or publish port `10531`. |
| n8n returns `401` from the private sidecar | The one-time Relmio bearer may be missing, entered incorrectly, or belong to a different installation. | Recheck the exact local bearer from the installation result. Do not substitute an OpenAI API key or a provider token. |
| n8n's Assistant shows `A local client credential is required.` | The Assistant's saved API key is not the sidecar's current Relmio key. The Assistant keeps its own copy of the key, separate from your n8n OpenAI credential, so it can keep an old key after Relmio issues a new one. | Paste the current Relmio key, the same one as in your n8n OpenAI credential, into **API key** in the Assistant's **Model** setting (**Settings > n8n Assistant**). Do not use an OpenAI API key or a provider token. |
| The Assistant's model check says `This Responses parameter is unavailable with ChatGPT plan usage.` | The running sidecar was built by an older Relmio version that refuses `max_output_tokens`, which older n8n model checks send. Current sidecars drop that field. | On a VPS, connect to the server and [update the sidecar](vps-and-n8n.md#update-the-installed-sidecar). Then save the Assistant's model setting again. If the message stays, the request has another field the sidecar refuses; see [AI Assistant requests](n8n-configuration.md#ai-assistant-requests). |
| An AI Agent with a system message, n8n's Assistant from n8n 2.43.2, or an OpenAI node System message fails with `param` `messages` (`This chat parameter or message cannot be represented by Responses.`) or `param` `input` | The running sidecar was built by Relmio 0.25.1 or earlier, which refuses system messages. LangChain sends role `system` for model IDs such as `gpt-6-astra`. Current sidecars send system messages to OpenAI as developer messages. | Update the sidecar. On a VPS, follow [Update the installed sidecar](vps-and-n8n.md#update-the-installed-sidecar). On this computer, press [**Update**](maintenance.md#update-a-chatgpt-connection-on-this-computer). The Relmio key stays the same. |
| The Assistant forgets its earlier steps or replies after a sidecar restart or update | Expected. The sidecar keeps earlier reasoning and replies only in memory, and a restart or update empties it. Items also expire after 6 hours, and the least recently used go first when the memory is full (4,096 items or 32 MiB). The sidecar drops references to items it no longer has. | Start a new Assistant conversation. Earlier tool calls and results are still sent in full. See [AI Assistant requests](n8n-configuration.md#ai-assistant-requests). |
| Responses returns `400` with `param` `input` after you add media or reuse tool history | The sidecar refuses audio, video references and unsupported tool calls or results before sending the request to OpenAI. | Remove the unsupported items or start a new conversation. See [Limits and recovery](n8n-configuration.md#limits-and-recovery). |
| A request with many tools fails with `param` `tools`, for example `The tool definitions cannot be represented by this plan route.` | Each list can contain at most 128 tools. The same error covers a duplicate tool name or a function or custom tool definition the sidecar cannot send. In n8n's Assistant, tools from connected MCP servers count toward the limit. | Send fewer tools, for example by connecting fewer MCP servers to the Assistant. A Chat Completions message or response is also limited to 32 tool calls. |
| n8n gets `catalog_unavailable` (`The account model catalog is unavailable.`) | HTTP `401` with `reauthorize` means OpenAI rejected the sign-in and the sidecar bypassed its cache. Other failures can use a cached list for up to an hour. Without one, `503` with `retry-later` can mean a connection failure, an invalid response or a refusal such as 403 or 429. | For `retry-later`, try again later. For `reauthorize`, connect to the server. If the wizard says **Sign in to ChatGPT again**, press [Refresh sign-in](vps-and-n8n.md#refresh-the-chatgpt-sign-in); otherwise check that the installed account is the one you meant to use. A catalog failure is not a reason to try another account or host. |
| A model is missing from an n8n list | The catalog can take 5 minutes to refresh. OpenAI may show it only to a newer Codex version than the one the sidecar last read from npm (checked about every 12 hours), or mark it hidden or not for API use. IDs that contain `image` are left out. A model that failed with a model error in the last day is hidden. With model checks on, n8n lists only models that answered a test, once any has. In Chat Hub, an admin's allowed-models list hides new models. | Wait 5 minutes and choose **Refresh List** in n8n. On a VPS, open **Manage**, **Models** and look at the model's labels. In Chat Hub, add the model under **Settings > Chat**. See [Model discovery and checks](n8n-configuration.md#model-discovery-and-checks). |
| `gpt-image-2` is missing from the Chat Model node or Chat Hub, but shows in the OpenAI node's **Message a Model** list | Expected. Only the OpenAI node's image actions can use it; its text and image pickers share one model request. | Use `gpt-image-2` only in **Generate an Image** or **Edit Image**. |
| The Models row says `Update Relmio under Version first to show models.` | The running sidecar was built before model discovery. | Open **Version**, press **Check for an update** and confirm, then open **Models** again. |
| The Models row says `OpenAI's model catalog is unavailable right now.` | The status check could not read the catalog or use the ChatGPT session within about a minute. With checks on, the row adds `You can still turn model checks off.` Turning checks on needs the catalog, so that control is hidden. | Check again later. Turning checks off works without the catalog. |
| The Models row says `OpenAI's catalog lists no models for this account.` or `Press Check installed account to refresh the model list.` | The catalog came back empty, or the row has no catalog after checks were turned off. | Press **Check installed account** under **ChatGPT account**. An empty catalog is not a reason to try another account. |
| The Models row says `Checks paused: plan usage isn't available right now.` | A test hit a usage limit, which can be the plan's limit or this app's limit in ChatGPT, or OpenAI could not check the usage or the account just then. | Wait, or open [Manage usage](https://chatgpt.com/settings/usage). The running sidecar keeps the one-hour background pause in memory. Enabling checks or restarting the sidecar can allow an immediate retry. |
| The Models row says `Checks paused: ChatGPT sign-in is needed.` | OpenAI rejected the ChatGPT sign-in during a test. | Press **Check installed account** under **ChatGPT account**. If it says `Needs a fresh sign-in.`, press [Refresh sign-in](vps-and-n8n.md#refresh-the-chatgpt-sign-in). |
| The Models row says `Checks paused: the ChatGPT session isn't available for plan use right now.` | The ChatGPT session could not be used for a test just then, for example because another operation held it or plan use is off. | Check again later. Checks resume on a later background run. |
| The Models row says `Checks paused: OpenAI refused the test request.` | OpenAI answered a `4xx` error, such as `403`, that did not blame the model. Nothing was recorded. | Try again later. If it keeps happening, turn model checks off; new models then show in n8n without a test. |
| The Models row says `Checks stopped because they were turned off.` | Checks were turned off, here or by **Sign out**, while a run was in progress. | Nothing to fix. Turn them on again if you want them. |
| The Models row says `Some models weren't checked in time. The sidecar keeps checking in the background.` | Turning checks on tests up to 12 models within about 3 minutes. | Nothing to do. With checks on, the rest are tested when n8n next asks for models, up to 8 at a time. |
| Changing model checks says `The sidecar's model check record is unsafe. An administrator must inspect it.` or `The sidecar's model check record is busy. Try again in a minute.` | The record under `siwc/model-checks` has the wrong owner, mode or link count, does not parse, or another check holds its lock. Relmio never overwrites an unsafe record. | If busy, try again in a minute. If the record only fails to parse, turning model checks off replaces it. Otherwise an administrator must inspect `/docker/n8n-openai-oauth/siwc/model-checks/` on the VPS. |
| **Usage** says `No requests in the last 30 days.` | The sidecar sent no text request to OpenAI in the last 30 days, or it was built by an earlier Relmio version, which counts nothing. A VPS sidecar keeps its old build until you update it. | On a VPS, open **Version** under **Manage** and press **Check for an update**. Counting starts with the updated sidecar, so earlier requests never appear. After n8n sends a request, press **Refresh usage**. On this computer, send a request from n8n, then press **Refresh usage**. |
| **Usage** says `The counts could not be read.` | The count record failed a safety or format check, or the read-only `usage` command failed, for example while the sidecar restarted. On this computer, Relmio may also have been unable to confirm that it owns the running sidecar. No partial counts are shown. | Press **Refresh usage** again. On this computer, check the **ChatGPT** row on Home first. A record that only fails to parse is replaced the next time the sidecar saves counts after a request. If the message stays on a VPS, an administrator must inspect `/docker/n8n-openai-oauth/siwc/activity/`; Relmio never overwrites an unsafe record. |
| **Usage** says `Relmio can read the counts 10 times in 15 minutes.` | On a VPS, each **Refresh usage** runs a read-only command over SSH, and the wizard allows 10 in any 15 minutes. The counts already on screen stay, with the time they were saved. | Wait a few minutes, then press **Refresh usage** again. The sidecar keeps counting in the meantime. |
| **Usage** says `Press Check installed account, then Refresh usage.` | On a VPS, the wizard reads the counts only within five minutes of **Check installed account** for the same n8n container and network. | Press **Check installed account** under **ChatGPT account**, then **Refresh usage**. |
| A request receives an unsupported-parameter or unsupported-route error | The gateway rejected a field or capability it does not implement. | Correct the request using [Configure n8n nodes](n8n-configuration.md). Do not retry the same request unchanged or expect audio, video, Files management, moderation, or stored conversations to work. Image routes need the [image add-on](n8n-configuration.md#generate-and-edit-images). |
| An image request returns `404 images_off` | The image add-on is not signed in on this sidecar. | On a VPS, open **Manage**, **Images** and press **Sign in for images**. See [Turn on image generation](vps-and-n8n.md#turn-on-image-generation-optional). On this computer, open **Manage** for ChatGPT, then **Images**, and press **Sign in for images**. See [Turn on image generation on this computer](local-endpoints.md#turn-on-image-generation-optional). |
| n8n's OpenAI image **Model** list shows `No results`, or no `gpt-image-2` | The sidecar lists `gpt-image-2` only while image generation is signed in for this connection. A fresh or replaced sidecar starts with it off. | Turn on image generation, during setup or afterwards (see the row above), then open the node again so n8n reloads the list. Choosing **ID** and entering `gpt-image-2` does not bypass sign-in. |
| **Images** on a VPS says `Update Relmio under Version before managing images.` | An older sidecar cannot safely manage image sign-ins across account changes. | Open **Version**, press **Check for an update** and confirm, then open **Images** again. See [Update the installed sidecar](vps-and-n8n.md#update-the-installed-sidecar). |
| **Images** on this computer says `Update ChatGPT first. The button is under Version.` | An older sidecar lacks the image add-on or its account protection. | Choose [**Update**](maintenance.md#update-a-chatgpt-connection-on-this-computer) under **Version**, then open **Images** again. The Relmio key stays the same. |
| An image request returns `401 images_reauthorize` | The saved sign-in expired, refresh failed, or Relmio could not match it to this ChatGPT connection. | Open **Manage**, then **Images**. If a sign-out is pending, retry it. Then choose **Sign in for images**. See [Image sign-in after replacement](vps-and-n8n.md#image-sign-in-after-replacement). |
| An image request returns `502 images_upstream_unauthorized` | Codex rejected the image sign-in. Relmio does not retry or force a refresh. | Sign in for images again. If it keeps happening, OpenAI may have changed or closed this route, which it does not document for other apps. |
| An image request returns `429`, for example with code `usage_limit_reached` | The plan's Codex image limit is reached. When OpenAI sends `resets_at`, it is the reset time in Unix seconds. | Wait for the reset. Relmio does not retry, switch accounts, or fall back to Platform API billing. |
| An image request returns `503 images_unavailable`, `502 images_upstream_failed` or `502 images_invalid_response` | The Codex sign-in could not be read or refreshed just then, or the Codex request failed or returned no image. Relmio does not retry. | Try again later. If `images_unavailable` keeps happening, choose **Check installed account** to see the image sign-in state. |
| An image request returns `400 unsupported_model` | The node sent a model other than `gpt-image-2`, such as n8n's defaults (`gpt-image-1-mini` for Generate, `gpt-image-1` for Edit) or a GPT Image 2.5 ID. The Codex route ignores the model ID, so Relmio offers only `gpt-image-2`. | Pick `gpt-image-2` from the list or enter it as the ID. For Flare or Sunburst, use a separate OpenAI credential with your own Platform API key; see [the image test](n8n-configuration.md#generate-and-edit-images). |
| An image request returns `400 unsupported_parameter` or `invalid_value` | The request asked for more than one image, a mask, URL output, an unsupported size such as `256x256`, or a field the add-on does not accept. | Ask for one image without **Image Mask**, at `1024x1024`, `1024x1536`, `1536x1024` or `auto`. See the [image limits](n8n-configuration.md#generate-and-edit-images). |
| **Images** says the Codex sign-in was declined or the code expired | Image generation stays off. The code is valid for 15 minutes. | Choose **Sign in for images** again and enter the new code. |
| Sign-out reports revocation unconfirmed | Relmio cleared local SIWC tokens, but could not confirm remote revocation. A refresh-uncertain token family remains unconfirmed even if OpenAI returned HTTP 200. | Disconnect Relmio from ChatGPT settings. Local cleanup is not proof of provider revocation or deletion. |
| SuperGrok returns `404 not_found` while models work | The n8n connection is sending a Responses API request to the Chat Completions-only companion. | Turn **Use Responses API** off in the workflow OpenAI Chat Model node and in **Settings > Chat > OpenAI > Edit provider** for Chat Hub. This setting is separate from the Assistant custom endpoint. |
| Claude says approval expired, or the companion keeps restarting after approval ended | Approval lasts 7 days minus 1 hour. Once it has passed, the launcher refuses to start Claude, so a companion that restarts cannot come back up and prompts fail. | Press **Renew** on the Claude screen for your server, or on the **Claude** row on this computer, and answer the four questions again. Renewal rewrites only `launch.json` and restarts only `relmio-claude`. On a VPS, **Make a new key** under **Manage** also writes a fresh approval, keeps the login and issues a new key. |
| Claude companion keeps restarting after a reboot or crash | A crash, out-of-memory kill or unclean reboot can leave `.relmio-claude.lock` in the persistent login volume. The launcher fails closed with `account_locked`; the shared-volume lock prevents two containers from using the same account at once. Companions from 0.23.0 and 0.24.0 can show this state, and replacing the container does not prove the lock is safe to clear. | Inspect the companion's logs to distinguish an account lock from expired approval or another startup error. For `account_locked`, follow [Shutdown and account-lock recovery](claude-native-prompt.md#shutdown-and-account-lock-recovery) only after confirming that every process and container using that account has stopped. If uncertain, leave the service stopped and the lock intact. VPS replacement keeps the login volume; local **Keep my Claude sign-in for a reinstall** does too. Both retain its lock and neither guarantees reboot recovery. |
| Claude Code exits at start with `binary_pin_mismatch`, or the wizard reports an unsupported or changed architecture | The Claude Code binary in the image does not match the checksum pinned for the Docker host's architecture. The wizard reads `uname -m` (VPS) or `docker info` (local) and accepts only `amd64` or `arm64`. | For a manual install, unset `RELMIO_PLATFORM` and check `docker compose config \| grep platform`. For a wizard install, refresh status, review a fresh plan and install again; on a VPS **Make a new key** under **Manage** rebuilds the companion and keeps the login. Do not edit the expected checksum. |
| The VPS page says **Claude needs a security update**, or Home says **Too old, set it up again** for Claude | The installed Claude Code lacks a security fix. You can still check status, sign out of a running companion or remove it. Renewal does not update Claude Code. | On a VPS, press **Update**. Locally, remove it with **Keep my Claude sign-in for a reinstall**, then set it up again. Give n8n the new key. |
| The local wizard says an existing non-wizard `relmio-claude` container is here, or an unowned login volume or image exists | A companion made with `relmio claude companion prepare`, or another resource using the fixed `relmio-claude` name, is already on this Docker host. The local wizard does not adopt it and changed nothing. | Remove that companion yourself from its original bundle folder, including its old image and login volume, then run the wizard again. Removing the volume signs Claude out, so sign in again afterward. A VPS wizard can instead replace a manual companion and keep its login. |
| After **Login successful**, the terminal says `Companion login status could not be read.` | Your sign-in worked. The sign-in script of a companion that Relmio 0.27.0 or older installed on a server cannot read Claude Code's status in a terminal. | Press **Check sign-in** in the wizard. It reads the status another way. **Update** or **Make a new key** installs the corrected script, but n8n then needs the new key, so there is no need to do it only for this message. |
| Claude **Check sign-in** shows `loggedIn: false`, an `authMethod` other than `claude.ai`, or prompts return `login_required` | The companion has no Claude login, it was signed out, or it signed in another way. | Run the sign-in command in your own terminal: `ssh -t root@<host> sh /docker/n8n-openai-oauth/claude/login.sh` on a VPS, or `relmio claude companion login` on this computer. Then choose **Check sign-in** again. Never paste the sign-in code into the wizard. |
| The Claude VPS page says **Relmio can't manage this setup** | The folder or container does not match the wizard's ownership checks: unknown files, another container using the `relmio-claude` name, an edited Compose file, or a leftover `launch.json.next` from an interrupted `renew.sh`. | Relmio changes nothing. Have your server administrator inspect it and remove only the stray item. Do not delete the login volume unless you mean to sign Claude out. |
| Claude **Check models** says the key does not belong to this companion or was not accepted | The key you entered does not match the SHA256 the companion recorded, or it was mistyped. The key is shown only once. | Enter the saved key. On a VPS, **Make a new key** under **Manage** issues a new one and keeps the login. A model list does not prove your Claude login or model access. |
| Claude returns `404` while models work | The n8n connection is sending a Responses API request to the Chat Completions-only companion. | Turn **Use Responses API** off in the OpenAI Chat Model node. Use a Basic LLM Chain with Max Retries 0, Timeout at least 135000 ms and Batch Size 1. |
| Existing ChatGPT credential-copy sidecar is detected | A legacy authentication/runtime was not a SIWC registration and is never silently adopted. | Use the fresh SIWC sign-in and separately confirmed migration. Relmio stops only the exact attested old sidecar after final approval, keeps its old credential/workspace volumes offline, and creates a new runtime; it does not import `auth.json`. If migration is incomplete or uncertain, inspect the retained resources; the old service is not resumed automatically. |
| The read-only Codex Chat Adapter returns `usage_limit` | The selected ChatGPT account reached a plan-usage limit. | Open **Manage usage** in ChatGPT. Do not switch registrations or billing. |
| The Chat Adapter returns `unauthorized` | The App Server request could not use the selected SIWC registration. | Follow the reauthorization shown for that same registration. The adapter does not fall back to another account or API key. |
| The Chat Adapter reports `stream_interrupted` or `upstream_failed` | The App Server turn did not complete; earlier deltas are partial output. | Use the shown recovery before starting another turn. It does not replay the failed turn automatically. |

## Connection and discovery codes

Server pages show these codes when a connection, the read-only server check
or n8n discovery stops, or when discovery explains its choice. **Help** shows
the same next step. Discovery reads Docker metadata. If no official n8n or
custom image that looks like n8n is running, it also checks host tools,
Docker sockets, the n8n service and processes, and CasaOS and Umbrel
directories. Only fixed hints return from that check. Discovery never reads
files or runs commands inside n8n, changes n8n or its networks, or runs a
fix for you.

| Code | Meaning | Fix |
|---|---|---|
| `ssh_host_not_found` | This computer could not resolve the server address. | Check **Server address**, then check the server again. |
| `ssh_port_refused` | The server answered, but nothing accepts SSH on that port. | Check **Connection port** and the provider firewall. |
| `ssh_unreachable` | The server did not answer on that port in time. | Check the address, firewall rules that allow only some IP addresses, and IPv6-only servers. |
| `ssh_scan_failed` | The server closed the connection before it showed an SSH host key. | Check the address and port, then check the server again. |
| `ssh_host_key_changed` | The server showed a different host key from the one you confirmed. | Stop. Check the server again and compare the fingerprint through your provider console before you sign in. |
| `ssh_connect_failed` | The SSH connection failed after the identity check, for another reason. | Check the server again, then sign in. |
| `ssh_agent_unavailable` | No local SSH agent with a loaded key was available, or the agent failed while signing. | Load your key with `ssh-add`, start Relmio from that terminal, or choose **Password**. |
| `ssh_password_change_required` | The server requires a password change before it will let Relmio continue. | Finish the first sign-in in your own terminal and change the password there. Then check the server identity and connect again. |
| `ssh_keyboard_interactive_required` | The server offers only keyboard-interactive prompts. Relmio cannot answer them or switch methods automatically. | Finish the first sign-in in your own terminal. Ask your administrator whether this account can use an approved password or SSH agent key without extra prompts. Do not weaken SSH settings. |
| `vps_prereq_sudo` | The sudo check ran after a `sudo -n` probe failed, and sudo asked for a password. | Ask the administrator about passwordless sudo, or set up on this computer. Relmio never edits sudoers. |
| `vps_prereq_timeout` | The read-only server checks took longer than 30 seconds. Nothing was written. | Connect again. |
| `vps_prereq_docker_dir_missing` | The server has no `/docker` folder. Relmio does not create it. | Run `sudo install -d -o root -g root -m 0755 /docker` on your server, then connect again. |
| `vps_prereq_docker_snap` | Docker is the snap package, which sits outside the administrative PATH. | Back up n8n, then use Docker Engine from Docker's own packages. |
| `vps_prereq_podman` | The server has Podman and no Docker CLI. | Use the standard Docker Engine, or set up on this computer. |
| `vps_prereq_kubernetes` | Relmio found Kubernetes tools but no Docker command. | Check where n8n runs. If it uses Kubernetes, open **Hosting options**. |
| `n8n_native` | n8n runs as a system service or process outside Docker. | Move n8n to Docker with n8n's Compose guide; n8n 3 no longer supports npm installs. |
| `vps_docker_read_failed` | A required read failed, a record was unreadable or a Docker listing exceeded its limit. Running lists over 200 containers get a second, shorter check for up to 2,048 containers. Each list must fit in 256 KiB. | Check `docker ps` on the server, then press **Check again**. Running and stopped containers have separate limits. |
| `n8n_not_found` | Docker runs no n8n container, and the server shows no other place n8n runs. | Start n8n in Docker from the official image, then check again. |
| `n8n_stopped` | An official n8n container exists but is stopped. | Start it yourself, for example with `docker start` and its name. Relmio never starts n8n. |
| `n8n_not_running` | Docker reports a state such as paused or restarting. | Check the container in Docker or your hosting panel. Press **Check again** when it is running. |
| `n8n_derived_image` | A running container looks like n8n but uses another image. Relmio lists official images only. | Nothing to fix for Relmio; that container cannot be selected. |
| `n8n_other_runtime` | The server shows signs of Podman, Kubernetes tools, rootless Docker or snap Docker. | Check where n8n runs. Use **Hosting options** for Kubernetes; otherwise use the standard Docker Engine. |
| `vps_selection_stale` | The selected container or network is no longer what discovery found, for example after n8n was recreated. | Look for n8n again, choose again, then review. |
| `n8n_main_auto_selected` | Relmio picked the main n8n from the names in Docker. | Check which container serves the editor and choose it. |
| `n8n_selected_is_worker` | The container command or service name suggests a queue worker. | Check that you chose the main n8n container. |
| `n8n_panel_managed` | Docker details for this n8n suggest a panel manages it. Relmio is untested there. | Check the network again after a panel redeploy. |
| `n8n_network_auto_selected` | Discovery prefers a network shared by the workers it found. It does not test internet access. | Check that your workers can reach the network and that it allows the outbound connections you need. |
| `n8n_network_unverified` | Docker did not return enough information to check this network. | Press **Check again** or choose another network. Assistant setup must verify the network before writing. |
| `n8n_network_default_bridge` | n8n is only on Docker's default bridge. | Run `docker network create relmio-n8n` and `docker network connect relmio-n8n <n8n container>` yourself, keep that network in your Compose file or panel, then check again. |
| `n8n_network_host` | n8n uses the host network. | Move n8n to a user-defined network in your own deployment. Relmio publishes no host port. |
| `n8n_network_internal_only` | n8n is only on internal networks. | Attach n8n to a network with outbound access. |
| `n8n_network_swarm_only` | n8n is only on Swarm overlays that are not attachable or are ingress. | Provide an attachable network n8n already uses. |
| `n8n_no_usable_network` | None of n8n's networks can carry a companion, for mixed reasons. | Attach n8n to a user-defined network. |
| `n8n_network_not_local_bridge` | On this computer, the selected network is not a local bridge network. | Choose another network. |
| `n8n_network_shared_overlay` | Other services on this Docker overlay network may be able to reach the companion. | Use it only if you trust every service on it. |
| `n8n_queue_worker_off_network` | Some workers do not share all of this n8n's networks. | Keep your selection if every worker shares it. Otherwise choose a shared network or attach the workers yourself. |
| `n8n_queue_workers_elsewhere` | `EXECUTIONS_MODE=queue`, but Relmio found no workers for this n8n on the server. | Check where your workers run and whether they can reach the selected network. |
| `n8n_queue_unverified` | Another n8n container was missing, stopped, replaced or unreadable, or the check reached its limit of 15 peers or 64 KiB. | Check that every worker shares the chosen network. |
| `n8n_ssrf_blocks_relmio` | `N8N_SSRF_PROTECTION_ENABLED=true` and the companion hostname is not in `N8N_SSRF_ALLOWED_HOSTNAMES`. | Add the hostname, for example `n8n-openai-oauth`, in your own n8n deployment and redeploy it yourself. |
| `n8n_ssrf_unverified` | Relmio could not verify address filtering or its allow list. A container may be missing or unreadable, or settings may use files, wildcards or IP ranges. | Check filtering on the main n8n and each worker. Where it is on, check that the allow list includes the Relmio hostname. |
| `n8n_version_untested` | The n8n image reports a version outside Relmio's tested 2.36 to 2.50 and 3.5 to 3.7. | Send a test request after setup. |
| `n8n_version_unknown` | The n8n image has no readable version label. | The last screen shows both n8n setups. |
| `n8n_agent_reroute` | On n8n 2.43 and later, AI Agent nodes before version 3 can send Chat Completions to a custom Base URL. | If an AI Agent request fails, compare it with [Configure n8n nodes](n8n-configuration.md). |
| `n8n_assistant_module_disabled` | `N8N_DISABLED_MODULES` lists `instance-ai`. | Remove it there and redeploy n8n yourself. Do not also add it to `N8N_ENABLED_MODULES`. |
| `n8n_assistant_module_unverified` | The Assistant module could not be confirmed, for example from a module settings file. | Check the n8n version and module settings. |
| `n8n_agents_module_off` | `N8N_DISABLED_MODULES` lists `agents`, which the n8n Assistant needs. | Remove it there and redeploy n8n yourself. |
| `local_docker_env_override` | `DOCKER_HOST`, `DOCKER_CONTEXT` or another Docker setting overrides the selected local context. | Unset it and restart Relmio. |
| `local_docker_context_unsupported` | The selected Docker context is not a local engine, or on Windows not `desktop-linux`. | Switch to the local context. |
| `local_docker_download_failed` | Docker could not download a part of the setup. Most often the connection to Docker Hub or npm kept dropping, also after Relmio had tried again. | Check that other websites open and that Docker has free disk space, then try again on the same page. Docker keeps the parts it already has. If it keeps failing, wait an hour. |

## Local n8n stack

Press **Recover** if Home offers it. Work done in n8n since the update began may
be missing afterwards. If recovery fails, keep the Docker data volumes and
`~/.relmio/local/n8n-backups/`. The original data is kept in Docker. A failed
update copy can contain newer work. Keep the private files that go with these
copies and seek help before making changes in Docker.

## Protect registration and bearer data

Do not print provider token records, Compose environment values, or the
one-time local Relmio bearer in logs or support messages. The wizard shows the
n8n bearer once; if it is lost, use the offered ownership-attested management
flow instead of searching Docker volumes or account files.

## Verify private n8n connectivity

After a local n8n update, a new n8n container ID or name does not block
management of an installed companion. If its row says **Setup did not finish** or
**Could not be checked**, check the Docker context, the original network ID and
whether another container uses the companion's alias. A new network with the
old name gets a new ID. You can still remove an owned companion on the
original Docker host. Removing the ChatGPT sidecar requires a signed-out
account. If setup was interrupted, review the running n8n container again
before resuming.

The n8n container and sidecar must share the selected Docker network. In n8n,
use `http://n8n-openai-oauth:10531/v1`; `localhost` refers to n8n itself.
The sidecar publishes no host port. Do not expose `10531` or use a public
reverse proxy as a connectivity workaround.

The sidecar requires the one-time Relmio bearer returned by the wizard. It is
not an OpenAI API key or ChatGPT token. Keep it in an n8n credential and share
it only with trusted callers on that network.

## Recover model and account errors

- **Identity-only account:** use **Allow ChatGPT plan use** to request the
  separate provider grant. Identity sign-in alone does not authorize models.
- **Usage-limit error:** use **Manage usage** in ChatGPT. Do not rotate
  accounts, loop on retries, or switch billing.
- **Unsupported parameter or route:** correct the request using
  [Configure n8n nodes](n8n-configuration.md). The gateway rejects unsupported
  fields and capabilities instead of silently dropping them. Only output-token
  caps are dropped; see
  [AI Assistant requests](n8n-configuration.md#ai-assistant-requests).
- **Model-inference 503 or interrupted stream:** keep the same registration
  and follow the shown retry-later action. A partial answer is not success.
- **Discovery fails before refresh is sent:** the session is unchanged; retry
  later as shown.
- **Refresh returns 503 `temporarily_unavailable`:** the pre-refresh session
  is restored; retry later. This assumes OpenAI did not rotate the token,
  which OpenAI does not document.
- **OpenAI could not be reached for a refresh:** nothing was sent and the saved
  sign-in is unchanged; retry later.
- **Refresh POST fails otherwise or its outcome is uncertain:** use the same
  registration and complete fresh SIWC sign-in before plan use. Do not retry
  the old refresh token. For an installed connection, press **Refresh sign-in**.
- **Refresh response cannot be verified:** the replacement token stays frozen
  and is not usable; follow the error recovery and sign in again.
- **Unconfirmed remote revocation:** local credentials were cleared; disconnect
  Relmio from ChatGPT settings. Local cleanup does not prove provider-side
  revocation or data deletion.
- **Unresolved installation transfer:** keep the source frozen and use the
  reviewed resume or reconcile action. Do not restore the sender's old tokens
  or activate both installations. Relmio never restarts an old writer
  automatically.

For current request fields and unsupported capabilities, see
[Configure n8n nodes](n8n-configuration.md). For the data flow and provider
requirements, see the
[2026-10-05 OpenAI source check](openai-source-check-2026-10-05.md).
