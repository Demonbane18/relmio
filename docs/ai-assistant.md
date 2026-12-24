# n8n AI Assistant companion

Relmio can install n8n's self-hosted AI Assistant sandbox and optional SearXNG
web search through local Docker discovery or an SSH host. Neither route reads a
ChatGPT/Codex sign-in or uses the OAuth sidecar.

> **Preview:** AI Assistant is Preview. Review every generated workflow before
> activating it. For production, [n8n recommends](https://docs.n8n.io/deploy/host-n8n/configure-n8n/set-up-n8n-assistant)
> its sandbox service with Sysbox runners on infrastructure you control, or
> Daytona if a third party may process workflow data.

## What the wizard changes

For n8n on the same computer, open **This computer** in the wizard, open
**More** and choose **n8n AI Assistant tools**. If something is installed
already, press **Add an AI** first. Direct local Docker-socket discovery works
on native Windows with Docker Desktop's `desktop-linux` engine, macOS, Linux,
and Linux under WSL2. Relmio records the selected n8n container, network, and
SearXNG choice, then creates only `~/.relmio/local/n8n-ai-assistant` after you
confirm.

You can check status and remove the local tools even if n8n stops or Compose
replaces its container. If the original network disappears or changes, the
tools show as partial. You can still remove them on the original Docker host.
Adding SearXNG installs another service, so it still requires the original running
n8n container under its reviewed name. If you replaced n8n, remove and set
up the tools again to add search. Apply the new sandbox URL and key in n8n.
Otherwise open **Manage** for **Assistant tools**, then **Web search**, and press
**Turn on**.

For an SSH-reachable host, run `relmio assistant`, or press **See all setups**
on the start page and choose **Assistant tools**. The page follows the same five
steps as the others: **Choose**, **Server**, **n8n**, **Install** and **Done**.
Use an already-approved direct-root account with **Local SSH agent** or password
authentication. A **Passwordless sudo -n** session from the local model page
cannot install or manage the Assistant, whose configuration contains generated
secrets; do not enable root/password SSH to work around that limit. After SSH
host-key confirmation, read-only n8n discovery, a selected existing Docker
network, and final confirmation exactly set to true, Relmio may first create
`/docker/n8n-openai-oauth` as mode `0700` root:root. An existing folder from an
earlier release is set to mode `0700` only when you confirm a change on that
server, such as an install, update, removal, sign-in or sign-out. Checking
status, reviewing a plan, sign-in polling and cancelling an image sign-in never
change it. Relmio then writes its shared mode-0600 Relmio root marker. That
change does not reset an existing folder's group. The root-owned, non-symlink
`/docker` parent must already exist without group/other write permission. Relmio
does not create `/docker`. On a first install, the plan warns if n8n already
runs its own `sandbox-api` service: installing another sandbox adds a second
privileged runner. Relmio uses `assistant-sandbox` for the companion and
`.assistant-operation.lock` to prevent simultaneous changes. It does not write
existing n8n project files. Both paths use an independent Compose project
identity recorded in a strict, mode-0600 Assistant marker and keep n8n
configuration operator-owned.

The required companion has three services:

- `relmio-sandbox-certs` bootstraps mTLS certificates once.
- `relmio-sandbox-api` provides the n8n Sandbox Service API.
- `relmio-sandbox-runner-1` is a privileged Docker-in-Docker runner on its own
  unpublished Compose network. Treat it as equivalent to root on the host. It
  needs egress to pull n8n's sandbox image on first use.
- `relmio-searxng` provides optional JSON web search only when you opt in during
  the reviewed plan. Web search is **off by default**; Relmio never adds it
  silently.

Compose assigns the companion's containers short deterministic names derived
from the first 16 hexadecimal characters of its recorded installation ID, such
as `relmio-ai-<generated-id>-api`. The full 128-bit ID remains in ownership
labels and the managed marker. Existing markers remain valid without migration;
a later separately confirmed companion update may recreate only its own
containers to adopt these names. It never renames, recreates, restarts, stops,
or executes inside n8n.

The sandbox API joins the selected existing n8n Docker network. When enabled,
SearXNG joins it with a separately generated collision-resistant,
Docker-internal alias. The selection and aliases are stored in the strict,
versioned managed assistant marker and reused for updates. The result view
always shows the sandbox URL and shows this additional stable URL only when web
search is enabled:

```text
http://relmio-ai-sandbox-<generated-id>:8080
http://relmio-ai-searxng-<generated-id>:8080  (when enabled)
```

There are no `ports:` mappings, reverse-proxy routes, or changes to the
existing n8n Compose file, image, container, or workflows. Relmio never stops,
restarts, recreates, rebuilds, or executes inside n8n.

## Prerequisites Relmio will not change

The SSH wizard checks whether the AI Assistant module (`instance-ai`) is
available in the selected n8n container. It reads the version label from the
container's image by its immutable ID and checks the enabled and disabled
module lists. If either module list uses a `_FILE` setting, Relmio reports the
prerequisite as unverified without reading the file or its path. The browser
receives only the status. The wizard refuses installation unless the module
is available.

Editing a module file and restarting n8n will not unblock installation while
either `_FILE` setting remains. Remove any `N8N_ENABLED_MODULES_FILE` and
`N8N_DISABLED_MODULES_FILE` settings. Set the corresponding `N8N_ENABLED_MODULES`
or `N8N_DISABLED_MODULES` directly to the same comma-separated list, not the
file path. Restart n8n through your own deployment process, recreating the
container if needed to apply the new environment. Once n8n is healthy,
reconnect and run discovery again.

No module setting change is needed on n8n 2.35 or later unless the module is
disabled. If it is disabled, remove `instance-ai` from `N8N_DISABLED_MODULES`
using your existing deployment workflow. On releases before 2.35 that include
the Assistant, you can enable it without upgrading: add `instance-ai` to the
comma-separated `N8N_ENABLED_MODULES` list and keep its existing entries.
Do not add it while it is still in `N8N_DISABLED_MODULES`; n8n will not start
if the module is listed in both. After any change, redeploy or restart n8n
yourself, verify it is healthy, then reconnect and run discovery again.

After the setup on this computer verifies the companion stack, **Now set up
n8n** shows an exact companion-settings block containing only the sandbox
enabled flag, provider, immutable sandbox image, private sandbox URL, the new
sandbox API key, and the optional private SearXNG URL. The apply block
deliberately leaves module availability settings out. For a server, **Now
connect n8n** shows the sandbox key and the URLs for n8n's own settings page
instead; see [Enter the result values in n8n](#enter-the-result-values-in-n8n).
Apply only the returned settings through your existing deployment workflow.
Relmio will not edit the n8n Compose file, image, or environment; restart or
recreate n8n; or execute inside n8n. Plan for at least **4 GB RAM** and **2
vCPU** for n8n and the companion. Real workflows can need more.

## Update the Assistant on a server

Run `relmio assistant` again and keep the network the sandbox already uses. The
last screen before the change says **Ready to update**. It shows whether web
search is on and what will change, and **Details** has the rest. A regular
update may restart the companion. It leaves n8n and the private `.env` file
alone. **The sandbox key saved in n8n still works.** Relmio does not fetch or
display that key.

- To add web search, tick **Also add web search**. With key replacement
  off, Relmio starts only the search service. Save the SearXNG URL in n8n.
  If search is already on, it stays on.
- If you need a new key, open **Details** on **Found your n8n** and tick
  **Replace an existing sandbox key**. The box starts unchecked. After you
  confirm, Relmio sends the new key over SSH to replace only the sandbox key on
  the server. **The old key stops working.** Copy the new key from the result
  and update the Sandbox API key in n8n. Relmio cannot do this for you.

If the installation, container or network changes, reconnect and review
again. Relmio checks Docker IDs, so giving a replacement network the old
name does not reuse your approval. It cannot move the companion between
networks.

## Enter the result values in n8n

On first install Relmio generates four separate local 256-bit secrets: the
sandbox API key, runner registration token, runner API key, and SearXNG secret.
It uploads the secrets only in the managed mode-0600 `.env` file on the SSH path
and writes them only to that same owned file on the direct local path. The
registration, runner, and SearXNG secrets are never returned or logged. A newly
generated sandbox API key is shown once in the result view. When a managed SSH
update intentionally keeps the existing sandbox credentials, the result returns
no sandbox key and tells you to keep the one saved in n8n. Even with web search
disabled, the private SearXNG secret remains in that `.env`: this lets a later
reviewed opt-in start only the new SearXNG service without overwriting the
running sandbox/runner credentials. No SearXNG service, settings file, alias
probe, URL, or host port is created while it is disabled.

In n8n's AI Assistant settings, enter:

| Dialog | Value |
| --- | --- |
| Sandbox Service URL | The stable generated result URL |
| Sandbox API key | The new key shown once, or keep the saved key if unchanged |
| SearXNG Instance URL | The stable generated result URL, only when web search was enabled |

URLs are stable generated result values; only the sandbox API key is
one-time-displayed. SearXNG has no user-facing key. When enabled, its generated
settings explicitly enable the JSON response format n8n needs.

The final confirmation must match the reviewed web search and key choices.
Relmio checks that the sandbox belongs to this installation and the new
SearXNG name is free before adding search. This wizard cannot remove SearXNG.

## Immutable companion image pins

Every generated production image reference is the reviewed full
`tag@sha256:<OCI-index-digest>` value. The API/certificate service, privileged
runner, and nested sandbox are reviewed as one compatible n8n Sandbox Service
unit; optional SearXNG is pinned independently. Generated Compose never uses
`latest`, `stable`, a tag-only reference, a digest-only reference, environment
interpolation, or user input for these images.

The upstream review sources are the [n8n Sandbox Service repository](https://github.com/n8n-io/n8n-sandbox-service), its [API](https://github.com/n8n-io/n8n-sandbox-service/pkgs/container/n8n-sandbox-service-api), [runner](https://github.com/n8n-io/n8n-sandbox-service/pkgs/container/n8n-sandbox-service-runner-dind), and [nested sandbox](https://github.com/n8n-io/n8n-sandbox-service/pkgs/container/n8n-sandbox-service-sandbox) GHCR package pages; and the [SearXNG repository](https://github.com/searxng/searxng) and [GHCR package page](https://github.com/searxng/searxng/pkgs/container/searxng). The n8n setup documentation remains authoritative for product configuration.

For a managed companion, an image change is never automatic: update Relmio
locally, reconnect for host-key confirmation and read-only discovery, review the
exact companion-only plan, preserve the recorded SearXNG choice unless you
deliberately change it, and provide final confirmation. Then verify that only
managed companion resources changed, no host ports were published, and n8n is
healthy. Roll back only with the full previously reviewed immutable pin set
through that same separately confirmed managed update; never pull a moving tag
or mutate n8n directly. The maintainer procedure is in
[maintenance.md](maintenance.md#updating-or-rolling-back-ai-assistant-companion-images).


### Operator-managed Daytona handoff

The authenticated hosting planner offers a separate n8n-native Daytona
configuration handoff for 15 self-hosted platform targets. It is not the
managed privileged runner described above and does not install a sandbox,
provision a Daytona account, or apply or restart existing n8n. Make sure the
Assistant module is available, then apply these settings through your normal
n8n maintenance process:

```text
N8N_INSTANCE_AI_SANDBOX_ENABLED=true
N8N_INSTANCE_AI_SANDBOX_PROVIDER=daytona
N8N_INSTANCE_AI_SANDBOX_IMAGE=daytonaio/sandbox:0.5.3-slim
DAYTONA_API_URL=https://app.daytona.io/api
```

Put the actual `DAYTONA_API_KEY` into the existing n8n secret store at runtime;
the planner neither requests nor emits its value. Configure
`N8N_INSTANCE_AI_MODEL` and any required `N8N_INSTANCE_AI_MODEL_API_KEY`
independently. An optional search provider is likewise configured separately
through a reachable `N8N_INSTANCE_AI_SEARXNG_URL` or an operator-owned Brave
credential. Verify that a harmless workflow really performs a Daytona
sandbox operation; account access, capacity, model choice, search reachability
and runtime behavior are not validated by generating the handoff.

The 15 profiles cover Render, Railway, Fly.io, DigitalOcean App Platform, ECS
EC2/Fargate, EKS EC2/Fargate, GKE Standard/Autopilot, AKS, Cloud Run, Azure
Container Apps, Azure Container Instances and Lightsail Containers. They
replace only the sandbox provider; they do not provide an OpenAI bridge,
model, SearXNG service, or Relmio-managed Assistant runner. See
[Set up AI Assistant](https://docs.n8n.io/deploy/host-n8n/configure-n8n/set-up-n8n-assistant/)
for n8n's Sysbox recommendation and the Daytona alternative.

## Model routes

### Direct OpenAI provider

Choose **OpenAI** in n8n and keep the current supported model selection. If your
n8n instance continues to accept this selection, preserve it:

```text
openai/gpt-5.6-sol
```

Enter your own OpenAI Platform API key directly in n8n. Relmio does not request,
read, transmit, retain, or configure this model credential.

An example model shown in n8n documentation is not a migration requirement.
Change models only if n8n rejects the current selection or you deliberately
choose another supported model.

ChatGPT/Codex subscription sign-in is not an OpenAI Platform API key, so it
does not work with the **OpenAI** provider. To try the ChatGPT plan sidecar
instead, see [Optional: ChatGPT plan sidecar](#optional-chatgpt-plan-sidecar).

A Relmio-managed local model for an n8n workflow is a separate **Chat Model**
endpoint. Installing it does not install or enable n8n's Assistant sandbox, and
its unauthenticated model API is not an AI Assistant credential. The model's
tool-call behavior must be tested separately; local-model capacity does not
replace the Assistant's sandbox requirements or production guidance.

### Optional: custom OpenAI-compatible endpoint

n8n's custom/self-hosted OpenAI-compatible dialog defaults to an Ollama-style
route with **Base URL**, **API key**, and **Model ID** fields. Use it only if you
already run a separate, n8n-reachable Relmio OpenAI-compatible endpoint backed
by a user-owned OpenAI Platform API key.

- **Base URL:** that endpoint's `/v1` address.
- **API key:** that endpoint's private Relmio client credential. It is not an
  OpenAI-issued API key.
- **Model ID:** a model ID exposed by the Platform-key-backed endpoint.

### Optional: ChatGPT plan sidecar

The Assistant wizard does not create or select the ChatGPT plan sidecar. You
can point the Assistant at an installed sidecar yourself:

1. Get a model ID. On a VPS, open **Manage**, then **Models**, and use **Copy
   ID** on a model marked **In n8n**. On a local sidecar, copy an ID from the
   OpenAI Chat Model node's list.
2. In n8n, open **Settings > n8n Assistant**. Under **Model**, choose
   **Self-hosted or OpenAI-compatible endpoint**. These labels are from n8n
   2.40.7.
3. Enter the Base URL `http://n8n-openai-oauth:10531/v1`, the same Relmio key
   as your n8n OpenAI credential, and paste the model ID into **Model**.

The Assistant never reads the sidecar's model list. For this endpoint type n8n
shows a free-text **Model** field, so new models do not appear there. The
Assistant also keeps its own copy of the key, so when Relmio issues a new key,
update it here as well as in the OpenAI credential.

n8n turns the Assistant on for everyone on the instance. Only do this if
nobody else uses this n8n: their Assistant chats would use your ChatGPT plan.

How the sidecar handles the Assistant's requests:

- From n8n 3.6, leave **API format** on **Automatic** for a GPT model.
  It tries Responses first and uses Chat Completions if the endpoint lacks
  that route. Choosing a specific format turns off fallback.
- From n8n 3.6, the model check no longer sets a token limit. The sidecar drops
  the 16-token limit older versions request because Sign in with ChatGPT
  doesn't support it.
- When the Assistant refers to earlier reasoning and replies by ID instead
  of sending them again, the sidecar
  keeps them in memory from completed responses and puts them back into the
  request. The memory is never written to disk, holds at most 4,096 items or
  32 MiB, and keeps each item for up to 6 hours. A sidecar restart or update
  empties it. The model then no longer sees its earlier reasoning and replies
  in an open conversation, so start a new one. Earlier tool calls and results
  are sent in full and are not affected.
- When a streamed response fails or is cut off, the sidecar sends the error
  in OpenAI's format, so the Assistant gets the real error instead of a
  validation error or an empty answer.
- Each list can contain up to 128 tools, including tools from MCP servers.
  This limit applies separately to each namespace and `additional_tools` list.
  Chat Completions allows 32 tool calls per message or response.

If the model check fails with `This Responses parameter is unavailable with
ChatGPT plan usage.`, the sidecar was built by an older Relmio version. On a
VPS, see [Update the installed
sidecar](vps-and-n8n.md#update-the-installed-sidecar). On this computer, press
[**Update**](maintenance.md#update-a-chatgpt-connection-on-this-computer).
Request details are in [AI Assistant
requests](n8n-configuration.md#ai-assistant-requests).

On 2026-10-07 the sidecar on the owner's VPS was updated with this change.
n8n 2.40.7's Assistant then used it on one ChatGPT account (Pro plan) with the
model `gpt-6-astra`, set up as in the steps above. n8n's model check passed and
the setting saved. "Reply with OK" returned "OK", and "Which workflows do I
have?" ran a tool step and listed the instance's workflows, published and
unpublished, in about 35 seconds. Before the update, the same setup failed.
The key saved in the Assistant was out of date and got 401
`A local client credential is required.`, and with the current key the model
check failed with
`This Responses parameter is unavailable with ChatGPT plan usage.` This one
test is no guarantee for other accounts, models or longer conversations, or
after a sidecar restart, which drops earlier context. The sidecar adds no
logs, so the test also doesn't show whether earlier items were filled in from
memory.

The sidecar still refuses other request fields and tools it cannot keep, so
some Assistant features may fail. OpenAI hasn't said whether this use fits its
Sign in with ChatGPT terms; SIWC Terms §3.1 limits use to the connected
application. See the
[2026-10-06 source check](openai-source-check-2026-10-06.md#addendum-automatic-model-discovery)
and the
[2026-10-07 Assistant check](openai-source-check-2026-10-07.md#addendum-n8n-assistant-compatibility).

n8n stores Assistant conversations and outputs in its own database, and sends
traces to LangSmith if you set that up. The sidecar keeps earlier reasoning
and replies only in memory, as described above, and adds no logs; see
[Remembered Responses items](security.md#remembered-responses-items).
Assistant model use counts toward your plan's limits.

## Platform account guardrails

No setup can guarantee an account is never flagged. For the direct OpenAI
provider route, use a dedicated OpenAI Platform project/key, keep the key in
n8n's server-side credential storage, and set project rate/spend limits and
alerts. Enable usage monitoring, grant least user access, plan rotation/revocation,
require human review for generated workflows, and keep the provider path free of
public exposure.

Relmio cannot inject per-user safety identifiers or moderation into n8n's
direct provider path. Configure any controls available in your Platform project
and n8n instance; this companion cannot make claims about provider enforcement.

### What the server update sends

Checked December 22, 2026 against [Sign in with ChatGPT](https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt),
[API authentication](https://developers.openai.com/api/reference/overview#authentication),
[model access](https://developers.openai.com/api/reference/resources/models/methods/list),
the [Services Agreement](https://openai.com/policies/services-agreement/) and
[Privacy Policy](https://openai.com/policies/privacy-policy/). This update
uses no OpenAI sign-in, OAuth scopes or model requests. It sends no data to
OpenAI. Relmio reads the installation marker and Docker ownership, network
and health information over SSH. The wizard shows a newly generated sandbox
key once and does not log it. This key lets n8n reach the sandbox. It does
not grant model access or establish provider approval.

## Verification and failure behavior

Before start, the companion Compose configuration is validated. After start,
Relmio verifies sandbox API health, the expected running services for the
selected web-search option, and
the absence of every host-published port. Immediately before any companion
write, it reruns the selected container's read-only network and prerequisite
discovery. The selected network must still exist and the allowlisted
`instance-ai` status must still be enabled and match the reviewed plan; a
changed result consumes that plan without installing.

Only a failed first install can remove the whole new project and its volume.
Before updating, Relmio checks the existing Compose file and saves the files
it may replace in `assistant-sandbox/.previous` on the server. That folder
contains a copy of `.env` only during key replacement. Keep it private.
The image tags and digests must match a complete set released by Relmio.
Relmio checks the restored Compose file again before starting it.

If an update fails, Relmio restores the old files and checks the running
services again. It restarts the old companion if the update attempted to
start it. When adding search it removes only the new search service. It
never removes the existing TLS volume. If recovery succeeds, keep the old
key in n8n.

If SSH loses contact, Relmio cannot tell whether the last command finished.
It leaves the lock in place instead of starting a second change. If recovery
or cleanup fails, **do not retry until an administrator checks the server**:

1. In `/docker/n8n-openai-oauth`, check `.assistant-operation.lock` and
   confirm no Assistant operation is still running.
2. Check the files and services in `assistant-sandbox` against the reviewed
   installation. If the old files were not restored, recover them from
   `.previous`. Do not copy an old key over a verified new one after a
   successful update. Never post file contents in a support request.
3. Start only the owned Assistant services if needed. Verify sandbox health,
   the selected network and the absence of published ports. Remove leftover
   backup files and the idle lock only after verifying the result.

The bounded command allowlist refuses an unmanaged assistant directory, symlinked
assistant paths, and a symlinked or non-directory `/docker/n8n-openai-oauth`
parent. It accepts Docker names only after validation. Before any update, start,
or cleanup, Relmio attests that matching project containers, networks, and
volumes carry the recorded install identity; it never cleans up an unattested
project. It also checks every predictable generated companion container name,
the explicit internal network, and the TLS volume regardless of Compose project
labels: a new install refuses any match, while an update requires the recorded
identity labels on every match.

## Reference

- [n8n: Set up AI Assistant](https://docs.n8n.io/deploy/host-n8n/configure-n8n/set-up-ai-assistant)
- [n8n: Docker Compose installation](https://docs.n8n.io/deploy/host-n8n/install-options/install-using-docker-compose)
