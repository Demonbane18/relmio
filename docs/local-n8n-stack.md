# New local n8n with optional ngrok

Relmio creates a new disposable n8n installation, private to this computer by
default. New stacks use [n8n 2.50.17](https://github.com/n8n-io/n8n/releases/tag/n8n%402.50.17).
For an existing stack, see [Upgrade an older stack](#upgrade-an-older-stack).
You can opt into a public ngrok URL
protected by Basic Auth. Use this option when you do not already run local
n8n. Add-ons are reviewed separately after setup.

Relmio never adopts or changes another n8n installation. The new stack gets a
random Compose project identity, exact ownership labels, its own n8n data
volume, and its own managed directory:

```text
~/.relmio/local/n8n-stack
```

## Before you begin

You need:

- native Windows with Docker Desktop's `desktop-linux` engine, macOS, Linux,
  or Linux under WSL2;
- Docker Engine or Docker Desktop with Docker Compose v2;
- on Windows, enough free RAM for Docker Desktop's WSL engine. If Docker Desktop
  was idle, creating the stack starts that VM; close other apps first. Windows
  error `0x800705aa` means the VM could not start;
- one unused loopback port for n8n;
- only if you enable ngrok: an account, a static hostname from the [ngrok
  Domains dashboard](https://dashboard.ngrok.com/domains), an agent token from
  [Your Authtoken](https://dashboard.ngrok.com/get-started/your-authtoken), and a
  unique Basic Auth username and password.

**Your Authtoken** and **Settings → Authtokens** name the same ngrok
agent-credential type. This applies only when ngrok is enabled. Paste one
active token value, not its label or the `ngrok config add-authtoken` command.
The Basic Auth pair does not come from ngrok or n8n: create a username and a
unique password of at least 12 characters for people who may open this public
URL.

ngrok is off by default. If enabled, its URL is public and anyone can reach the
Basic Auth prompt. Use a unique password and protect the URL and credentials.
Basic Auth does not permit other people to use your ChatGPT plan through
workflows. Relmio uses ngrok's Traffic Policy Basic Auth, not the deprecated
command-line flag. See ngrok's [Docker guide](https://ngrok.com/docs/using-ngrok-with/docker)
and [agent documentation](https://ngrok.com/docs/agent).

Code Sandbox stacks need Docker Desktop's privileged containers (Linux engine)
on macOS and Windows.

## Install with the browser wizard

1. Start the latest Relmio wizard:

   ```bash
   npx --yes --ignore-scripts --maxsockets=1 relmio@latest
   ```

2. On **Choose your setup**, select **Set up on this computer** to open the
   local dashboard. If you closed the wizard, press Enter in the active
   foreground terminal to reopen it. If you already have a persistent dashboard
   running, use `relmio open` instead, or
   `npx --yes --ignore-scripts --maxsockets=1 relmio@latest open` if you use
   NPX.
3. Choose **Add connection**, then **Set up new n8n**.
4. Choose the local n8n port and timezone. Leave **Public URL with ngrok
   (optional)** off for private access. If enabled, enter the reserved hostname.
   Supply the ngrok token and Basic Auth pair at installation. There is no
   inspector port to choose.
5. Choose an Assistant mode. **Disabled** adds no Assistant services.
   **Code Sandbox** adds private sandbox services. **Code Sandbox + SearXNG**
   also adds private web search.
6. Review the access mode, owned resources, any privileged runner, and removal
   scope. Confirm the plan, including public exposure if selected, then install.
7. On Ready, choose **Open n8n** and create its owner account. If you enabled
   ngrok, also check its URL in a private browser window. Basic Auth must block
   access until you enter your chosen credentials.
8. Ready offers **Add ChatGPT plan**, **Add local model**, **Add SuperGrok**,
   **Add Claude** (experimental), and **Add Assistant tools**. The Assistant tools button is hidden if this
   stack includes Code Sandbox. Each add-on flow preselects this n8n and its
   network, then requires its own review. From **Add connection**, the managed
   n8n and network are preselected too; the network is labelled `<name>,
   recommended for this n8n`.

The wizard clears ngrok and Basic Auth credentials from the browser after the
request. It returns URLs and service names, never the stored secrets.

## Network boundary

Private mode publishes n8n on loopback only. Enabling ngrok adds a public
route without publishing an inspector on this computer.

| Surface | Reachability |
|---|---|
| Local n8n | `http://127.0.0.1:<selected-port>` |
| Optional public n8n route | `https://<reserved-hostname>` through ngrok and mandatory Basic Auth |

On Linux, Docker Engine versions before 28.0 let machines on the same local
network segment reach ports published on `127.0.0.1`. Relmio warns at review;
update Docker Engine to 28.0 or later.

Port `10531` is never published. Optional Code Sandbox and SearXNG services
publish no host ports and are not attached to the ngrok edge network. The
privileged Docker-in-Docker runner is for local development and testing.
For production, [n8n recommends](https://docs.n8n.io/deploy/host-n8n/configure-n8n/set-up-n8n-assistant)
its sandbox service with Sysbox runners on infrastructure you control, or
Daytona if a third party may process workflow data.

New public stacks use ngrok 3.39.17 with optional telemetry turned off.
Existing stacks keep their original ngrok image when you resume them.

Relmio pins every generated production image to an immutable digest, verifies
the exact owned containers, networks, and volumes, and rejects real or
malformed host publications. Docker Compose's unpublished placeholder
(`PublishedPort: 0` with an empty URL) is accepted only for the private
Assistant services.

Install and removal operations use a private lifecycle lock tied to the
process creation identity, not only its reusable PID. Interrupted operations
can recover after a bounded publication grace, while active or ambiguous
owners fail closed. A nested reclaim claim prevents an older paused process
from moving a newer active lock.

## Reopening a managed stack

On reopening the wizard, Relmio reads the managed-root marker, stack marker,
current local Docker context, exact ownership labels, and expected resource
names before it offers any stack action. It reports one of these safe states:

| State | Wizard behavior |
|---|---|
| **Healthy** | Normal local endpoint management and add-on choices remain available. Relmio does not restart the stack. |
| **Stopped, complete** | The wizard offers **Resume owned stack**. It uses `docker compose start` only for the already-attested long-running containers; it does not create, recreate, rebuild, remove, or reconfigure services or volumes. |
| **Partial** | The wizard offers only the separately confirmed removal recovery. This includes a missing subset or an unhealthy/mixed runtime state. |
| **Unavailable** | Relmio could not safely classify the prior state. It offers neither automatic resume nor removal and never guesses from Docker text. |

Resume uses unflagged `docker compose start`, then waits up to three minutes
for the expected running and healthy state and rechecks exact ownership. It
does not rely on `start --wait`, which older Compose versions do not support.
A failed or timed-out readiness check is not reported as a successful resume.

Before declaring an Assistant-enabled stack ready, Relmio also verifies that
the exact owned `assistant-shared` and `assistant-internal` Docker networks
report `Internal: false`. This keeps their intended network egress behavior
explicit after removing Compose's incompatible `internal: true` flags; it does
not publish any Assistant host ports.

If ngrok rejects an otherwise well-formed token or reserved hostname during
first startup while ngrok is enabled, Relmio rechecks ownership and removes
the failed owned resources once. Only when that recheck proves no owned
resources remain does the wizard keep the reviewed non-secret plan open, clear
the ngrok and Basic Auth fields, and ask you to check the hostname and active
agent authtoken before retrying. Any uncertain cleanup or remaining owned
resource instead stays in partial recovery.

## Upgrade an older stack

In **This computer**, open **Connections**, select **Local n8n stack** and
choose **Update n8n**. If it is stopped, resume it first. This works only for
a running one-click stack that Relmio created and can still verify. It does
not apply to a VPS or to n8n you set up yourself.

1. Check the versions, data size and free space. Docker needs free space equal
   to twice the size of your data plus 1 GiB. Finish any add-on installation
   or credential import first. You can leave installed add-ons connected.
2. Pick a quiet time. **n8n goes offline for a few minutes. Running workflows
   are interrupted.** Schedules continue afterwards. A public ngrok link
   stays public. Tick the box and choose **Update n8n**.
3. Leave Docker and Relmio running. You can close the tab and reopen the
   dashboard for progress. Relmio downloads the new image, stops only n8n
   and copies its data. It checks the files, database and encryption key
   before replacing the n8n container. The new version uses the copy.
   Networks, ngrok, Code Sandbox, SearXNG and their settings stay as they were.
4. After **n8n updated**, sign in and check your workflows and credentials.
   Review older Code nodes before saving changes.

If the download fails, nothing changes and n8n keeps running. If a later
step fails, Relmio tries to restart the previous version on the original
data. **Previous version restored** means that version is running.
For **Recovery needed**, start Docker and choose **Recover update**. Work done
in n8n since the update began may be missing afterwards. You can close the
tab and reopen it to check progress. Leave Relmio and Docker running. If
recovery fails, [keep both copies and follow the troubleshooting guide](troubleshooting.md#local-n8n-stack).

### Find or delete a backup

Choose **Update and backups** on the stack row. The backup is the original
Docker volume, including workflows, credentials, users, execution history
and binary data. The corresponding encryption key, previous stack settings
and verification record are under
`~/.relmio/local/n8n-backups/<operationId>/`. Anyone with both the data and
key can decrypt credentials. Keep them private. This local copy will not
protect you if the computer fails.

Backups do not expire. Removing the stack keeps them. If the stack is no
longer running the result of that update, the page shows **Saved copies**
and the current stack status. A **Failed update copy** may be incomplete
or may contain newer work. Check it before deleting it.
To retire one copy, select it, choose **Delete backup**, check the volume
name and tick the separate confirmation. Choose **Delete backup** again.
Relmio refuses to delete a mounted volume, active data or a copy needed for
recovery. If deletion was interrupted, confirm the same copy again to finish.

### If the button is not available

Stacks set up with Relmio 0.22.0 to 0.25.1 run n8n 2.42.5. Its image contains
Node.js 26.7.0, which has a critical `JSON.parse` vulnerability,
[CVE-2026-143945](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability).
Update soon, especially if you use a public link. n8n 2.50.17 contains
Node.js 26.15.1, which has the fix. Updating Relmio or choosing **Resume owned
stack** keeps the installed image. **Healthy** means the stack is running,
not that it has the latest security fixes.

If Relmio cannot verify the installation, use the manual path below.

**Removal permanently deletes the data volume and the encryption key.** Keep
backups outside the managed directory. Do not remove the stack if you cannot
verify your backup or recover your credentials.

1. Decide what you need to keep.
   - **Workflows only:** Open each workflow in n8n. Choose **Export JSON** in
     the workflow menu and check the downloaded file. Keep the files private:
     they can include headers and credential names. Make sure you can sign in
     again or re-enter every credential. Workflow files do not restore saved
     credentials, users, settings or execution history.
     Check for [deprecated code nodes](https://github.com/n8n-io/n8n/security/advisories/GHSA-9p7v-45m2-wxgj)
     before removal. If you replace **Function**, **Function Item** or
     **LangChain Code** with **Code**, export the updated workflow too.
     n8n 2.50 blocks saving those older nodes by default.
   - **Full recovery:** Back up the entire Docker volume mounted at
     `/home/node/.n8n` and the matching `N8N_ENCRYPTION_KEY` from the stack's
     protected `.env`. Use the volume attached to this stack's n8n container,
     originally named `<project>_n8n-data`. After an update the active volume
     has a different name. Take a consistent snapshot or copy the volume
     while n8n is stopped. Never copy a live SQLite file. Protect the key
     separately and test the restore in an isolated installation using
     [n8n's backup and restore guide](https://docs.n8n.io/deploy/host-n8n/keep-n8n-running/backup-and-restore).
     Relmio cannot restore this backup. To keep the full instance, use
     [n8n's update procedure](https://docs.n8n.io/deploy/host-n8n/keep-n8n-running/update-n8n)
     on that separate installation. Do not edit the managed Compose file.
2. For a fresh Relmio stack, export your workflows as above even if you also
   kept a full backup. Remove attached add-ons from the dashboard first.
3. Select **Local n8n stack**, then **Review removal**. Check the data loss
   confirmation and choose **Remove owned stack**.
4. In the latest Relmio wizard, choose **Add connection** and **Set up new
   n8n**. Review the settings and install. Choose **Open n8n** and create the
   owner account. The new stack has a new encryption key.
5. Set up the add-ons you need again. In each new workflow, choose **Import**
   then **From file**. Select the exported JSON, reconnect credentials, and
   check webhook URLs. Test each workflow before publishing it.

## Data and removal

n8n workflows and credentials live in the owned `n8n-data` volume at
`/home/node/.n8n`. The stack's protected `.env` holds its encryption key.
Protect backups of both. Long-running services use `restart: unless-stopped`,
including ngrok if enabled; closing Relmio does not stop them. The certificate
initializer is a one-shot service.

Removal is refused while add-on containers remain attached. Remove those
add-ons first, then separately confirm **Remove owned stack**. That action
deletes the active stack resources and data, but keeps update backups.
[Back up first](#upgrade-an-older-stack).
A stack installed by Relmio 0.24.0 or earlier keeps its old ngrok
files, including a loopback inspector if that install published one. Status
and **Resume owned stack** do not rewrite those files, and the dashboard no
longer shows that inspector URL. The new ngrok setup, with no host inspector
and no saved request capture, applies only after you remove the stack and set
it up again. Existing public stacks are not made private by this update.

## Add ChatGPT plan, a local model and more

Ready offers ChatGPT plan, local model, SuperGrok, Claude and Assistant tools with this
n8n and its network preselected. Local Claude needs macOS or Linux. ChatGPT
still requires separate plan permission and background-workflow approval.

After an approved ChatGPT, local-model, SuperGrok or Claude install, Relmio tries to
import the connection into this owned n8n. ChatGPT uses **Relmio ChatGPT plan**
with a local bearer and `http://n8n-openai-oauth:10531/v1`. OpenAI tokens stay
in the sidecar. The local model uses an ignored placeholder. Assistant tools do
not receive a model credential through this import. Claude uses **Relmio
Claude** with the one-time local key and `http://relmio-claude:14502/v1`; you
still sign in in your own terminal with `relmio claude companion login`.
If you use NPX, run
`npx --yes --ignore-scripts --maxsockets=1 relmio@latest claude companion login`
instead.

Only credential IDs, names and timestamps are recorded in
`.runtime/credentials.json`. If setup cannot be confirmed, check for the named
credential in n8n before entering the one-time key manually. Use the ChatGPT
credential only for your own approved workflows in this n8n. See
[n8n configuration](n8n-configuration.md). Platform API access remains
separate.
