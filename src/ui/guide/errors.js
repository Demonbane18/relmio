// Error help for the setup guide. Facts come from docs/troubleshooting.md, docs/vps-and-n8n.md,
// docs/hosting-compatibility.md, docs/maintenance.md, docs/local-models.md,
// docs/local-n8n-stack.md and docs/claude-native-prompt.md. The engine checks boolean flags, then
// codes[code | errorCode | stoppedReason], then recovery, then status, then fallback. Connection
// and discovery entries take their titles from src/domain/connect-codes.js.
// Each code gets one entry: a title, one sentence and at most three steps.

const onServerPages = (selector) => Object.fromEntries(
  ["vps", "assistant", "supergrok-vps", "claude-vps", "local-model-vps"].map((page) => [page, selector]));
const MODEL_RETRY = { local: "#local-model-review-retry", "local-model-vps": "#review-retry" };
const FINGERPRINT = {
  vps: "#fingerprint-button",
  assistant: "#fingerprint-button",
  "supergrok-vps": "#scan-button",
  "claude-vps": "#scan-button",
  "local-model-vps": "#scan",
};
const USAGE = { vps: "#global-error-recovery", local: "#global-error-recovery" };
const SIGN_IN = onServerPages("#username");
const NETWORK = { ...onServerPages("#network"), vps: "#network-select", assistant: "#network-select" };
const CONTAINER = { ...onServerPages("#container"), vps: "#container-select", assistant: "#container-select" };
const HOST = onServerPages("#host");
const PORT = onServerPages("#port");

// Which setups need root, and the rule about the server's SSH policy.
const ROOT_ONLY = "The ChatGPT, Assistant, SuperGrok and Claude setups need a direct root sign-in. Only the Local model setup also accepts another account, with passwordless sudo -n.";
const SSH_RULES = "Leave the server's SSH rules as they are. Relmio never asks anyone to turn on root or password sign-in.";
const AGAIN = "Then try this step again.";
const PAGE_MESSAGE = "Then follow the message on the page. It names the next action for this setup.";

const usageLimit = {
  title: "Usage limit reached",
  say: "OpenAI refused the request because a usage limit was reached. It can be your plan's limit or the weekly limit set for this app in ChatGPT. Relmio does not switch accounts or billing.",
  steps: [
    "Press Manage usage to see which limit applies and when it resets.",
    "Wait for that reset, or raise this app's limit in ChatGPT if you set it lower.",
    "Try again with the same account. Signing in again does not restore usage.",
  ],
  targets: USAGE,
};

const signInBlocked = {
  title: "Sign-in cannot restart yet",
  say: "Relmio could not confirm that the last ChatGPT sign-in stopped safely. It blocks a new attempt until it can.",
  steps: [
    "Close the sign-in helper or tab the message names.",
    "If the message says so, restart Relmio.",
    "Then start one fresh sign-in.",
  ],
};

const modelRetry = (title, say) => ({
  title,
  say,
  steps: [
    "Try the download again. It keeps the files already downloaded.",
    "Do not delete the model cache as a retry step.",
    "If it keeps failing, keep the error text and report it.",
  ],
  targets: MODEL_RETRY,
});

const modelIdentity = (title) => ({
  title,
  say: "The model no longer matches the version Relmio reviewed, so it was rejected before use.",
  steps: [
    "Do not pull a different tag or skip the check.",
    "Wait for a newer Relmio release with an updated model list.",
  ],
});

export const GUIDE_ERRORS = {
  recovery: {
    none: {
      title: "This step stopped",
      say: "Relmio stopped this step to keep your setup safe. The message explains what happened.",
      steps: [
        "Read the error message on the page.",
        "Fix what it names, then try the step again.",
        "If it repeats, open Troubleshooting in the Relmio docs.",
      ],
    },
    "retry-later": {
      title: "Try again a bit later",
      say: "The service was busy or did not finish. Relmio keeps the same account and does not switch billing.",
      steps: [
        "Wait a few minutes.",
        "Try the same step again with the same account.",
        "Do not switch accounts or delete anything to get around it.",
      ],
    },
    reauthorize: {
      title: "Check the ChatGPT sign-in",
      say: "OpenAI did not accept this account's sign-in or plan permission. Check that the selected account is the one you meant to use.",
      steps: [
        "If Sign in again is shown, press it and use the same account.",
        "Finish the sign-in on the ChatGPT page.",
        "Come back and repeat the step that stopped.",
      ],
      targets: { vps: "[data-siwc=return]", local: "[data-siwc=return]" },
    },
    "enable-plan": {
      title: "Allow ChatGPT plan use",
      say: "You are signed in, but this account has not allowed plan use. Signing in and allowing plan use are separate steps.",
      steps: [
        "Press Allow ChatGPT plan use.",
        "Approve it on the ChatGPT page.",
        "Read the plan notice and press Got it.",
      ],
      targets: { vps: "[data-siwc=grant]", local: "[data-siwc=grant]" },
    },
    "manage-usage": usageLimit,
    "fix-request": {
      title: "Fix the request",
      say: "Something in the request was not accepted. If a box is marked, that is the one to fix.",
      steps: [
        "Check the marked box or the setting the message names.",
        "Correct it, then try again.",
        "For n8n requests, compare your node with Configure n8n nodes in the docs.",
      ],
    },
    "fix-configuration": {
      title: "Sign-in setup needs a fix",
      say: "OpenAI did not accept this sign-in setup or request. The message names the reason.",
      steps: [
        "Follow the repair the message names.",
        "Sign in again only if the message asks for it.",
      ],
    },
    "review-again": {
      title: "Review the setup plan again",
      say: "Something changed since you reviewed the setup plan, so Relmio stopped and needs a fresh review.",
      steps: [
        "Check the server, account and n8n choices again.",
        "Go back one step, then continue for a fresh plan.",
        "Approve the new setup plan.",
      ],
      targets: { vps: "#review-button", local: "#review-button" },
    },
    "resolve-handoff": {
      title: "Check the transfer first",
      say: "A handoff of your ChatGPT session may have started. Relmio keeps it frozen so two installs never use it at once.",
      steps: [
        "Do not start another sign-in or install yet.",
        "Open Repair.",
        "Review the pending transfer, then confirm within five minutes.",
      ],
      targets: { vps: "#vps-siwc-recovery", local: "#local-siwc-recovery" },
    },
  },
  codes: {
    CONFIRMATION_REQUIRED: {
      title: "Confirm the n8n change",
      say: "Relmio needs your confirmation before changing n8n or deleting a backup.",
      steps: ["Read what will change.", "Tick the box only if you agree."],
    },
    REVIEW_REQUIRED: {
      title: "Review the update again",
      say: "The previous review expired, was used or no longer matches the stack.",
      steps: ["Refresh the dashboard.", "Choose Update n8n and review the versions again."],
    },
    UNSUPPORTED_STACK: {
      title: "This stack needs a manual update",
      say: "The update button supports only older one-click stacks Relmio can verify.",
      steps: ["Do not edit the managed files.", "Follow Upgrade an older stack in the local n8n guide."],
    },
    ATTESTATION_FAILED: {
      title: "Check the stack first",
      say: "Relmio could not verify the running stack, its files or its data volume.",
      steps: ["Check that Docker and n8n are running.", "Check whether another container uses the data volume."],
    },
    INSUFFICIENT_SPACE: {
      title: "Docker needs more free space",
      say: "The update needs twice the n8n data size plus 1 GiB of free space.",
      steps: ["Increase Docker storage or free space without deleting n8n data.", "Review the update again."],
    },
    BUSY: {
      title: "Another change is running",
      say: "Relmio cannot change the stack while another local operation is in progress.",
      steps: ["Wait for it to finish.", "Refresh the dashboard."],
    },
    UPGRADE_PENDING: {
      title: "Finish the n8n update",
      say: "Relmio found an unfinished update and blocked other stack changes.",
      steps: ["Open Local n8n stack in Connections.", "Follow the progress or recovery instructions."],
    },
    UPGRADE_FAILED: {
      title: "n8n did not update",
      say: "Relmio could not finish the update.",
      steps: ["Check Docker and refresh the dashboard.", "Check the current version before trying again."],
    },
    RECOVERY_REQUIRED: {
      title: "Recover the interrupted update",
      say: "Relmio could not verify which version is ready to use.",
      steps: ["Keep both copies and the saved key.", "Start Docker, then press Recover on Home."],
    },
    BACKUP_REFUSED: {
      title: "Keep the backup",
      say: "Relmio could not verify that this backup is safe to delete.",
      steps: ["Finish any pending recovery.", "Check whether another container uses the volume."],
    },
    LOCAL_N8N_LIFECYCLE_LOCK_RELEASE: {
      title: "Restart Relmio",
      say: "The stack action finished but its lock did not close normally.",
      steps: ["Restart Relmio and refresh the dashboard.", "Leave the lock files in place."],
    },
    retryBlocked: signInBlocked,
    oauthRetryBlocked: signInBlocked,
    remoteOutcomeUnknown: {
      title: "Result unknown",
      say: "A server command ran out of time or lost its connection, so Relmio cannot tell whether it finished. It does not retry on its own.",
      steps: [
        "Do not repeat the step yet.",
        "Check the server first, or ask its administrator.",
        "Do not delete Relmio lock or temporary files by hand.",
      ],
    },
    managedPartialStack: {
      title: "Remove the partial stack",
      say: "Startup did not finish, and part of the new n8n stack is left. Relmio needs to remove it before a fresh try.",
      steps: [
        "Export any n8n data you need.",
        "Tick the removal box.",
        "Press Remove n8n, then start a new setup.",
      ],
      targets: { local: "#remove-n8n-stack-confirm" },
    },
    retryableNgrokSetup: {
      title: "Check ngrok and try again",
      say: "ngrok rejected the setup, often because the hostname is not reserved or the token is not active. Relmio cleared the three secret boxes for safety.",
      steps: [
        "Check the hostname on the ngrok Domains page.",
        "Copy one active token from Your Authtoken.",
        "Enter the token and the Basic Auth pair again, then install.",
      ],
      targets: { local: "#ngrok-authtoken" },
    },
    retryablePlan: {
      title: "Enter the secrets again",
      say: "The install stopped, and Relmio cleared the ngrok token, name and password for safety. Your other choices are kept.",
      steps: [
        "Fix the problem the message names.",
        "Enter the ngrok token, name and password again.",
        "Press Continue, then Install.",
      ],
      targets: { local: "#ngrok-authtoken" },
    },
    ssh_identity_review_required: {
      title: "Check the server again",
      say: "The server identity check was already used or no longer matches. Relmio needs a fresh check before it connects.",
      steps: [
        "Press Continue to check the server again.",
        "Compare the new fingerprint with your trusted copy.",
        "Tick the box, then connect.",
      ],
      targets: FINGERPRINT,
    },
    ssh_root_login_disabled: {
      title: "This server turns off root sign-in",
      say: "The server refused root and named another account to sign in with.",
      steps: [
        "For a local model, use the Local model setup: type that account as the sign-in name and choose Passwordless sudo -n.",
        ROOT_ONLY,
        SSH_RULES,
      ],
      targets: SIGN_IN,
    },
    ssh_not_root: {
      title: "This account is not root",
      say: "The sign-in worked, but this account is not root, the server's main administrator account.",
      steps: [
        "If this server already lets you sign in as root, type root as the sign-in name and connect again.",
        ROOT_ONLY,
        SSH_RULES,
      ],
      targets: { ...SIGN_IN, "local-model-vps": "#ssh-privilege" },
    },
    ssh_password_change_required: {
      title: "Change your server password first",
      say: "The server requires a password change before Relmio can continue.",
      steps: [
        "Finish your first sign-in in your own terminal and change the password there.",
        "Then check the server identity and connect again in Relmio.",
        SSH_RULES,
      ],
      targets: SIGN_IN,
    },
    ssh_keyboard_interactive_required: {
      title: "Interactive sign-in required",
      say: "The server offers only keyboard-interactive prompts, which Relmio cannot answer.",
      steps: [
        "Finish your first sign-in in your own terminal.",
        "Ask the administrator whether this account can use a password or a key in your local SSH agent without extra prompts.",
        SSH_RULES,
      ],
      targets: onServerPages("#ssh-authentication"),
    },
    ssh_auth_refused: {
      title: "The server refused this sign-in",
      say: "The server did not accept this sign-in name with the password or SSH key that was offered.",
      steps: [
        "Check the sign-in name and the password. For a key, load it with ssh-add before you start Relmio, then choose Local SSH agent.",
        ROOT_ONLY,
        SSH_RULES,
      ],
      targets: SIGN_IN,
    },
    vps_prereq_linux: {
      title: "Not a Linux server",
      say: "Relmio manages Docker on a Linux server, and this sign-in reached another kind of system, such as a single service container.",
      steps: [
        "Use the address of the Linux server that runs Docker and n8n.",
        "For other kinds of hosting, open Hosting options to see what Relmio can prepare.",
      ],
      targets: onServerPages("#host"),
    },
    vps_prereq_uid: {
      title: "No administrator rights on the server",
      say: "The server check did not run as root, which Relmio needs to manage Docker there.",
      steps: [
        "With Passwordless sudo -n, check on the server that sudo -n true works for this account without asking for a password.",
        ROOT_ONLY,
        "Relmio never asks for a sudo password and never edits sudoers.",
      ],
      targets: { ...SIGN_IN, "local-model-vps": "#ssh-privilege" },
    },
    vps_prereq_tools: {
      title: "Standard Linux tools are missing",
      say: "Relmio checks its own files with standard GNU tools, and one of them is missing or unreadable on this server.",
      steps: [
        "On the server, check that GNU dd, stat, find, awk and sha256sum are installed and that /proc/self/mountinfo can be read.",
        "Systems built on BusyBox are not supported.",
        AGAIN,
      ],
    },
    vps_prereq_docker_dir_missing: {
      title: "The server needs a /docker folder",
      say: "Relmio keeps its files under /docker on the server and does not create that folder itself.",
      steps: [
        "Sign in to your own server and run: sudo install -d -o root -g root -m 0755 /docker",
        AGAIN,
      ],
    },
    vps_prereq_docker_dir: {
      title: "The /docker folder is not safe to use",
      say: "The /docker folder on this server is a link, is not owned by root, or other users can write to it.",
      steps: [
        "On the server, run ls -ld /docker to see what it is.",
        "It must be a real folder that root owns and only root can write to. Check before you replace a link or change permissions.",
        AGAIN,
      ],
    },
    vps_prereq_docker_cli: {
      title: "Docker was not found",
      say: "Relmio found no docker command it can trust for the account that signed in.",
      steps: [
        "Install Docker Engine with its Compose plugin from Docker's own packages. Docker installed as a snap is not found.",
        "The docker program must be owned by root and writable only by root.",
        AGAIN,
      ],
    },
    vps_prereq_docker_context: {
      title: "Docker points at another engine",
      say: "Docker for this account is set to a remote, custom or rootless engine, and Relmio works only with the standard local one.",
      steps: [
        "On the server, run docker context show. Relmio needs the answer default.",
        "Review any DOCKER_HOST or DOCKER_CONTEXT setting for this account before you change it.",
        "Relmio does not switch the context for you. Try this step again once it is set.",
      ],
    },
    vps_prereq_docker_engine: {
      title: "Docker is not running",
      say: "Relmio could not reach a running Docker Engine through the server's standard socket.",
      steps: [
        "On the server, run docker info. It must answer without an error.",
        "Start Docker Engine if it is stopped.",
        AGAIN,
      ],
    },
    vps_prereq_compose: {
      title: "Docker Compose is missing",
      say: "Relmio starts its helpers with Docker Compose, and docker compose did not work on this server.",
      steps: [
        "On the server, run docker compose version. It must print a version.",
        "Install or repair the Compose plugin from Docker's own packages.",
        AGAIN,
      ],
    },
    vps_prereq_builder_config: {
      title: "Custom Docker build settings found",
      say: "This account sets a custom Docker build option, and Relmio builds only with Docker's built-in default builder.",
      steps: [
        "On the server, look in the account's environment for BUILDX_BUILDER, BUILDX_CONFIG, BUILDKIT_HOST, DOCKER_CONFIG and COMPOSE_BAKE.",
        "DOCKER_BUILDKIT may be unset, empty or 1, never 0.",
        "Review each setting before you remove it, then connect again.",
      ],
    },
    vps_prereq_default_builder: {
      title: "Docker's default builder is not selected",
      say: "Docker on this server has a saved builder choice that Relmio cannot confirm as the built-in default.",
      steps: [
        "Ask the server's administrator to review the saved Buildx builder selection for this account.",
        "Do not check it with docker buildx inspect. That command can write state and show secrets.",
        "Relmio does not switch or reset builders. Connect again once the default builder is selected.",
      ],
    },
    vps_prereq_rootless: {
      title: "Rootless Docker is not supported",
      say: "This server runs rootless Docker or Podman, and Relmio manages only the standard Docker Engine that runs as root.",
      steps: [
        "Use a server with the standard Docker Engine.",
        "Relmio does not change how Docker is installed.",
      ],
    },
    vps_prereq_probe: {
      title: "The server check did not pass",
      say: "Relmio could not confirm administrator rights and a standard Docker setup on this server.",
      steps: [
        "Check that this account is root, or for a local model that sudo -n works without asking for a password.",
        "On the server, check that docker info and docker compose version both work.",
        AGAIN,
      ],
    },
    ssh_host_not_found: {
      title: "Server address not found",
      say: "This computer could not find a server with that address.",
      steps: [
        "Check Server address for a typing mistake. Use the address your provider shows, without ssh or root@.",
        "If you use a name, check that it points at your server.",
        "Then check this server again.",
      ],
      targets: HOST,
    },
    ssh_port_refused: {
      title: "Nothing answers on that port",
      say: "The server answered, but nothing accepts SSH on that port.",
      steps: [
        "Check Connection port. Most servers use 22 unless someone changed it.",
        "Allow SSH on that port in your provider's firewall.",
        "Then check this server again.",
      ],
      targets: PORT,
    },
    ssh_unreachable: {
      title: "The server did not answer",
      say: "The server did not answer on that port in time.",
      steps: [
        "Check that the server is running and that Server address is right.",
        "If the firewall allows SSH only from some IP addresses, allow this computer's address too.",
        "A server with only an IPv6 address needs IPv6 on this computer as well.",
      ],
      targets: HOST,
    },
    ssh_scan_failed: {
      title: "No server identity received",
      say: "The server did not show an SSH identity.",
      steps: [
        "Check Server address and Connection port.",
        "Use the address of a server that runs SSH, not a website or a panel login page.",
        "Then check this server again.",
      ],
      targets: FINGERPRINT,
    },
    ssh_host_key_changed: {
      title: "The server identity changed",
      say: "The server showed a different identity from the one you confirmed.",
      steps: [
        "Do not sign in yet.",
        "Check this server again and compare the new fingerprint with your provider's console or another trusted copy.",
        "If it does not match, stop and contact your provider before you sign in.",
      ],
      targets: FINGERPRINT,
    },
    ssh_connect_failed: {
      title: "SSH connection failed",
      say: "The SSH connection failed after the identity check.",
      steps: [
        "Check this server again, compare the fingerprint, then sign in.",
        "If it keeps failing, check that the server accepts the sign-in method you chose.",
      ],
      targets: FINGERPRINT,
    },
    ssh_agent_unavailable: {
      title: "No SSH agent",
      say: "No local SSH agent with a loaded key is available to Relmio.",
      steps: [
        "Start your SSH agent and load your key with ssh-add.",
        "Start Relmio again from that same terminal, so it can find the agent.",
        "Or choose Password in SSH authentication if the server already accepts one.",
      ],
      targets: onServerPages("#ssh-authentication"),
    },
    vps_prereq_sudo: {
      title: "Passwordless sudo is not available",
      say: "This account cannot run sudo without a password.",
      steps: [
        "Only the Local model setup uses passwordless sudo. Ask the server's administrator whether this account may use it.",
        "Relmio never asks for a sudo password and never changes sudo or SSH settings.",
        "You can also set up on this computer instead.",
      ],
      targets: { "local-model-vps": "#ssh-privilege" },
    },
    vps_prereq_timeout: {
      title: "The server check timed out",
      say: "The server took longer than 30 seconds to answer the read-only checks.",
      steps: [
        "A busy or very small server can be slow, so wait a moment.",
        "Connect again. Nothing was written to the server.",
      ],
    },
    vps_prereq_docker_snap: {
      title: "Docker is installed as a snap",
      say: "Docker on this server is the snap package, which Relmio cannot use.",
      steps: [
        "Back up your n8n data first. Changing how Docker is installed affects the containers that run under it.",
        "Install Docker Engine with its Compose plugin from Docker's own packages.",
        AGAIN,
      ],
    },
    vps_prereq_podman: {
      title: "Podman is not supported",
      say: "This server runs Podman, not Docker Engine.",
      steps: [
        "Relmio adds companions only under the standard Docker Engine that runs as root.",
        "Use a server with Docker Engine, or set up on this computer instead.",
      ],
    },
    vps_prereq_kubernetes: {
      title: "Kubernetes tools found",
      say: "Relmio found Kubernetes tools but could not find the Docker command.",
      steps: [
        "Check where n8n runs. If it uses Kubernetes, open Hosting options to prepare files for your cluster.",
        "Relmio does not change a cluster over SSH.",
      ],
    },
    n8n_native: {
      title: "n8n runs without Docker",
      say: "n8n runs on this server without Docker, so it cannot reach Relmio.",
      steps: [
        "Back up your workflows and credentials.",
        "Move n8n to Docker with n8n's own Docker Compose guide. n8n 3 no longer supports npm installs.",
        "Then check this server again.",
      ],
    },
    vps_docker_read_failed: {
      title: "Docker did not answer",
      say: "Relmio could not read the required Docker details on this server.",
      steps: [
        "On the server, run docker ps. It must answer without an error.",
        "Start Docker Engine if it is stopped.",
        "Then retry discovery.",
      ],
    },
    n8n_not_found: {
      title: "No n8n found",
      say: "Relmio found no n8n in Docker on this server.",
      steps: [
        "Start n8n in Docker from the official n8n image, then check again.",
        "If n8n runs on another server, use that server's address.",
      ],
      targets: CONTAINER,
    },
    n8n_not_running: {
      title: "n8n is not running",
      say: "This n8n is not running.",
      steps: [
        "Check its state in Docker or your hosting panel. It may be paused or restarting.",
        "Press Check again when Docker lists it as running.",
      ],
      targets: CONTAINER,
    },
    n8n_stopped: {
      title: "n8n is stopped",
      say: "n8n is on this server, but it is stopped.",
      steps: [
        "Start it the way you normally do, for example from your panel or with docker start and its name.",
        "Relmio never starts, stops or restarts n8n itself.",
        "Then check again.",
      ],
      targets: CONTAINER,
    },
    n8n_derived_image: {
      title: "n8n uses a custom image",
      say: "A container here looks like n8n but does not use the official n8n image.",
      steps: [
        "Relmio lists containers from the official n8n image, n8nio/n8n, only.",
        "If that container is your n8n, Relmio cannot set it up yet.",
      ],
      targets: CONTAINER,
    },
    n8n_other_runtime: {
      title: "n8n may run outside Docker Engine",
      say: "Relmio found signs of another container system but could not confirm where n8n runs.",
      steps: [
        "If n8n runs in Kubernetes, open Hosting options.",
        "If it runs under Podman or rootless Docker, Relmio cannot manage it. Use the standard Docker Engine or set up on this computer.",
      ],
    },
    vps_selection_stale: {
      title: "Check the server again",
      say: "Your n8n or its network changed since Relmio looked.",
      steps: [
        "Look for n8n on the server again, for example by connecting again.",
        "Choose the n8n container and network again.",
        "Then review again.",
      ],
      targets: CONTAINER,
    },
    n8n_main_auto_selected: {
      title: "How to identify the main n8n",
      say: "Relmio picked the main n8n from the names in Docker.",
      steps: [
        "Check which container serves the n8n editor in your deployment.",
        "Choose that container in the list.",
      ],
      targets: CONTAINER,
    },
    n8n_selected_is_worker: {
      title: "Choose the main n8n",
      say: "The selected n8n looks like a queue worker.",
      steps: ["Choose the main n8n container in the list. Its name usually does not say worker."],
      targets: CONTAINER,
    },
    n8n_panel_managed: {
      title: "A panel may manage n8n",
      say: "Docker details suggest a hosting panel manages this n8n, and Relmio is untested there.",
      steps: [
        "The Relmio container stays outside the panel.",
        "A redeploy in the panel may move n8n to another network, so check again after one.",
      ],
    },
    n8n_network_unverified: {
      title: "Network details unavailable",
      say: "Relmio could not verify this Docker network.",
      steps: [
        "Check again or choose another network.",
        "Check that Docker can inspect the network before installing.",
      ],
      targets: NETWORK,
    },
    n8n_network_auto_selected: {
      title: "Why this network was picked",
      say: "Relmio suggested one of this n8n's Docker networks without testing internet access.",
      steps: [
        "Relmio prefers networks shared by the workers it found, then proxy when available.",
        "Check that your workers can reach the network and that it allows the outbound connections you need.",
        "You can still choose another network in the list.",
      ],
      targets: NETWORK,
    },
    n8n_network_default_bridge: {
      title: "n8n is on the default bridge",
      say: "n8n is only on Docker's default bridge, where containers cannot find each other by name.",
      steps: [
        "On your server, run docker network create relmio-n8n, then docker network connect relmio-n8n followed by the n8n container's name.",
        "Add that network to your Compose file or panel too, so a redeploy keeps it.",
        "Then check again. Relmio does not change n8n's networks.",
      ],
      targets: NETWORK,
    },
    n8n_network_host: {
      title: "n8n uses the host network",
      say: "n8n uses the host network, which has no container names.",
      steps: [
        "Move n8n to a user-defined Docker network in your own deployment.",
        "Relmio does not publish a port on the server instead.",
        "Then check again.",
      ],
      targets: NETWORK,
    },
    n8n_network_internal_only: {
      title: "n8n is on an internal network",
      say: "Docker marks all this n8n's networks as internal.",
      steps: ["Attach n8n to a network with outbound access in your own deployment.", "Then check again."],
      targets: NETWORK,
    },
    n8n_network_swarm_only: {
      title: "The Swarm network is not attachable",
      say: "n8n is only on a Swarm network that a standalone container cannot join.",
      steps: ["Ask the administrator for an attachable network that n8n already uses.", "Then check again."],
      targets: NETWORK,
    },
    n8n_no_usable_network: {
      title: "No usable Docker network",
      say: "None of this n8n's Docker networks can carry a Relmio container.",
      steps: ["Attach n8n to a user-defined Docker network in your own deployment.", "Then check again. Relmio does not change n8n."],
      targets: NETWORK,
    },
    n8n_network_not_local_bridge: {
      title: "This network type is not supported",
      say: "This network is not a local bridge network, which the local setup needs.",
      steps: ["Choose another network in the list.", "Overlay and other network drivers do not work for a companion on this computer."],
      targets: { local: "#n8n-network" },
    },
    n8n_network_shared_overlay: {
      title: "Check who shares this network",
      say: "Other services on this Docker overlay network may be able to reach the Relmio container.",
      steps: ["Use this network only if you trust every service on it.", "Otherwise ask for a network that only n8n uses."],
      targets: NETWORK,
    },
    n8n_queue_worker_off_network: {
      title: "Check worker networks",
      say: "Some workers do not share all of this n8n's networks.",
      steps: [
        "Check the network you chose. If every worker shares it, keep it.",
        "Otherwise choose a shared network or attach the workers in your own deployment, then check again.",
      ],
      targets: NETWORK,
    },
    n8n_queue_workers_elsewhere: {
      title: "No queue workers found",
      say: "This n8n uses queue mode, but Relmio found no workers for it on this server.",
      steps: ["Check where your workers run and whether they can reach the selected network."],
    },
    n8n_queue_unverified: {
      title: "Queue workers could not be checked",
      say: "Relmio could not check all the n8n containers for workers on the selected network.",
      steps: ["Check that every n8n worker is on the network you choose.", "A worker on another network may not reach Relmio."],
    },
    n8n_ssrf_blocks_relmio: {
      title: "n8n blocks private addresses",
      say: "This n8n blocks private addresses and the Relmio hostname is not on its allow list.",
      steps: [
        "In your own n8n deployment, add the Relmio hostname to N8N_SSRF_ALLOWED_HOSTNAMES, for example n8n-openai-oauth.",
        "Redeploy n8n yourself. Relmio does not change n8n.",
        "Then check again.",
      ],
    },
    n8n_ssrf_unverified: {
      title: "Check n8n's address filtering",
      say: "Relmio could not verify n8n's private address filtering or its allow list.",
      steps: [
        "Check N8N_SSRF_PROTECTION_ENABLED on the main n8n and each worker.",
        "If filtering is on, check that N8N_SSRF_ALLOWED_HOSTNAMES includes the Relmio hostname.",
        "Relmio does not check wildcards, IP ranges or settings read from files.",
      ],
    },
    n8n_version_untested: {
      title: "An untested n8n version",
      say: "This n8n version is outside the ones Relmio is tested with: 2.36 to 2.50 and 3.5 to 3.7.",
      steps: ["Setup may still work.", "After setup, send a test request from n8n before you rely on it."],
    },
    n8n_version_unknown: {
      title: "n8n version unknown",
      say: "Relmio could not read this n8n's version.",
      steps: ["The connection steps show both ways to set up n8n.", "Use the one whose nodes your n8n offers."],
    },
    n8n_agent_reroute: {
      title: "AI Agent may switch API format",
      say: "On this n8n version, AI Agent nodes older than version 3 may send Chat Completions to custom addresses even with Use Responses API on.",
      steps: ["If an AI Agent request fails, compare the node with Configure n8n nodes in the Relmio docs."],
    },
    n8n_assistant_module_disabled: {
      title: "n8n's Assistant is turned off",
      say: "Your n8n setting N8N_DISABLED_MODULES turns it off.",
      steps: [
        "Remove instance-ai from N8N_DISABLED_MODULES in your own n8n deployment.",
        "Do not also add it to N8N_ENABLED_MODULES, because n8n does not start with a module in both lists.",
        "Redeploy n8n yourself, then check again.",
      ],
    },
    n8n_assistant_module_unverified: {
      title: "Is n8n's Assistant turned on?",
      say: "Relmio could not confirm the n8n Assistant module on this n8n.",
      steps: [
        "n8n loads the module by default from version 2.35, so check the n8n version.",
        "Relmio does not read module settings from files, such as N8N_ENABLED_MODULES_FILE.",
      ],
    },
    n8n_agents_module_off: {
      title: "The agents module is off",
      say: "The agents module, which the n8n Assistant needs, is turned off.",
      steps: ["Remove agents from N8N_DISABLED_MODULES in your own n8n deployment.", "Redeploy n8n yourself, then check again."],
    },
    local_docker_env_override: {
      title: "A Docker setting overrides the context",
      say: "A Docker environment setting on this computer points Relmio away from the selected Docker.",
      steps: [
        "Unset DOCKER_HOST, DOCKER_CONTEXT, DOCKER_CONFIG, DOCKER_CERT_PATH, DOCKER_TLS_VERIFY and BUILDKIT_HOST where you start Relmio.",
        "Then restart Relmio.",
      ],
    },
    local_docker_context_unsupported: {
      title: "Docker context not supported",
      say: "The selected Docker context is not a local Docker engine.",
      steps: ["Switch to the local Docker context. On Windows, select desktop-linux in Docker Desktop.", "Then open the wizard again."],
    },
    local_docker_download_failed: {
      title: "The download did not finish",
      say: "Docker could not download a part of this setup, even after Relmio had tried several times.",
      steps: [
        "Check that other websites open, and that Docker has free disk space.",
        "Then press Install again. Docker keeps the parts it already has.",
        "If it keeps failing, wait an hour. Docker's download site may be busy, or it may limit your address.",
      ],
    },
    vps_operation_lock: {
      title: "An earlier action left a lock",
      say: "Relmio holds a lock on the server while it works, and a lock from another action or an interrupted one is still there.",
      steps: [
        "If another Relmio action is running on this server, wait for it to finish.",
        "Leave the lock files alone. Deleting them can hide work that stopped halfway.",
        "Otherwise ask the server's administrator to inspect the lock under /docker/n8n-openai-oauth, as Maintenance in the Relmio docs describes.",
      ],
    },
    vps_network_unsupported: {
      title: "This Docker network cannot be used",
      say: "On the selected Docker network n8n could not find the Relmio helper by name, or the helper could not reach the internet.",
      steps: [
        "Choose another network in the list if n8n is on more than one.",
        "Otherwise attach n8n to a user-defined Docker network yourself. Relmio does not change n8n.",
        "Then check again.",
      ],
      targets: NETWORK,
    },
    vps_step_compose_config: {
      title: "Docker Compose refused the files",
      say: "Docker Compose on this server did not accept the files Relmio wrote for the helper.",
      steps: [
        "On the server, run docker compose version. An old Compose plugin is one possible cause.",
        PAGE_MESSAGE,
        "n8n was not changed.",
      ],
    },
    vps_step_build: {
      title: "The helper image did not build",
      say: "Docker could not build the helper's image on this server.",
      steps: [
        "Check that the server has free disk space and can reach the internet.",
        "If the server check warned that Buildx is missing, install Docker's Buildx plugin.",
        PAGE_MESSAGE,
      ],
    },
    vps_step_start: {
      title: "The helper did not start in time",
      say: "The helper's container did not start and report healthy in the time Relmio waits.",
      steps: [
        "A first start can be slow on a small server, so check its free memory.",
        PAGE_MESSAGE,
        "n8n was not changed.",
      ],
    },
    vps_step_image_check: {
      title: "The built image was not found",
      say: "Docker could not show the helper's image right after the build.",
      steps: [
        "Follow the message on the page. It names the next action for this setup.",
        "If it repeats, keep the error text and report it.",
      ],
    },
    vps_host_unsupported_cpu: {
      title: "This server's processor is not supported",
      say: "This setup needs a 64-bit Intel or AMD (x86_64) or ARM (aarch64) server, and this one reports another type.",
      steps: [
        "Use a server with one of those processors for this setup.",
        "Nothing was changed on this server.",
      ],
    },
    RELMIO_LOCK_UNVERIFIED: {
      title: "Check who holds the lock",
      say: "Relmio cannot tell whether another computer is still using this lock.",
      steps: [
        "Check every computer sharing your home folder. Wait for any work to finish.",
        "Only after confirming that all Relmio processes have stopped, ask an administrator to move just this lock aside.",
        "If you cannot check every computer, leave the lock in place.",
      ],
    },
    install_unconfirmed: {
      title: "Install not confirmed",
      say: "The install stopped before Relmio could confirm it, so part of it may be left on this computer.",
      steps: [
        "Read the error message on the page.",
        "Open Home and look for a leftover connection. Manage or remove it there.",
        "Then come back and review the plan again. Your settings are kept.",
      ],
      targets: { local: "#setup-back-to-dashboard" },
    },
    subscription_sharing_usage_limit_exceeded: usageLimit,
    subscription_sharing_user_not_eligible: {
      title: "Plan use not available",
      say: "OpenAI says ChatGPT plan use is not available for this account, workspace or policy. Signing in again or retrying does not change that.",
      steps: [
        "Check that you signed in with the ChatGPT account and workspace you meant to use.",
        "If it should be eligible, contact OpenAI Support with the error shown.",
      ],
    },
    siwc_lock_unavailable: {
      title: "Account lock unavailable",
      say: "Another action may still be running, or Relmio cannot verify who holds the lock.",
      steps: ["Wait a moment, then try again.", "If this persists, ask an administrator to check the account lock. Do not delete lock files by hand."],
    },
    usage_limit: {
      title: "Plan usage is paused",
      say: "A usage limit was reached, or OpenAI could not check the usage or the account just then. The limit can be your plan's or this app's limit in ChatGPT. Untested models are tried again later.",
      steps: [
        "Wait, or open Manage usage in ChatGPT.",
        "Background model checks pause for an hour. Turning them on again or restarting the sidecar can start them sooner.",
      ],
      targets: { vps: "#vps-owner-models-status" },
    },
    reauthorize: {
      title: "Sign-in needed for checks",
      say: "OpenAI rejected the ChatGPT sign-in during a model test.",
      steps: ["Open Manage, then ChatGPT account, and press Check installed account.", "If it needs a fresh sign-in, press Refresh sign-in."],
      targets: { vps: "#vps-owner-check" },
    },
    probe_rejected: {
      title: "OpenAI refused the test",
      say: "OpenAI refused a model test request without blaming the model. Nothing was recorded.",
      steps: [
        "Try again later.",
        "If it keeps happening, turn model checks off. New models then show in n8n without a test.",
      ],
      targets: { vps: "#vps-owner-models-status" },
    },
    checks_off: {
      title: "Model checks were turned off",
      say: "Checks stopped because they were turned off during a run.",
      steps: ["Nothing to fix.", "Turn model checks on again if you want them."],
    },
    time_limit: {
      title: "Some models still untested",
      say: "Not every model was tested in time. The sidecar keeps testing in the background.",
      steps: ["Nothing to do.", "The rest are tested when n8n next asks for models."],
    },
    lease_unavailable: {
      title: "Session busy during checks",
      say: "The ChatGPT session could not be used for a test just then, for example because plan use is off.",
      steps: ["Check again later.", "Checks resume on a later background run."],
    },
    catalog_unavailable: {
      title: "Model list unavailable",
      say: "The sidecar could not read OpenAI's model list and has no recent copy.",
      steps: [
        "If the message says to retry later, try again later.",
        "If it asks for a sign-in, open Manage, then ChatGPT account, and press Check installed account. Press Refresh sign-in only if it asks for a fresh one.",
        "Do not switch accounts or servers because of this.",
      ],
      targets: { vps: "#vps-owner-check" },
    },
    registration_unavailable: {
      title: "Account not ready for plan use",
      say: "The selected ChatGPT account cannot use the plan right now. Plan use may not be allowed yet, or it may be paused.",
      steps: [
        "Check the account's status on the sign-in screen.",
        "Allow or resume plan use if Relmio offers it.",
        "Sign in again if Relmio asks for it.",
      ],
    },
    vps_sidecar_owned: {
      title: "Relmio already runs here",
      say: "Relmio already connects this n8n to ChatGPT, so a second install is refused. Update or manage that one instead.",
      steps: [
        "Go back to the n8n step. Its main button says what the connection needs.",
        "Open Manage for the account, updates, usage, images and models.",
      ],
      targets: { vps: "#vps-siwc-owner" },
    },
    vps_sidecar_updating: {
      title: "Finish the Relmio update",
      say: "A Relmio update on this server stopped before it finished. A new install waits until it does.",
      steps: [
        "Go back to the n8n step and press Finish update.",
        "Check the server name, then press Update now.",
      ],
      targets: { vps: "#vps-siwc-owner" },
    },
    vps_sidecar_staged: {
      title: "Finish the earlier install",
      say: "An earlier install on this server stopped partway. Resume it instead of starting another.",
      steps: [
        "Go back to the n8n step and press Repair.",
        "Choose the account and press Finish the install.",
        "Approve the reviewed plan.",
      ],
      targets: { vps: "#vps-siwc-recovery" },
    },
    vps_sidecar_partial: {
      title: "Finish the earlier migration",
      say: "An earlier migration on this server started but did not finish. A new install waits until it is resolved.",
      steps: [
        "Go back to the n8n step and press Repair.",
        "Review what it finds before you approve anything.",
      ],
      targets: { vps: "#vps-siwc-recovery" },
    },
    "runtime-unavailable": modelRetry("Model runtime not reachable", "The model runtime could not be reached during its check."),
    "invalid-response": modelRetry("Unexpected model reply", "The model runtime answered with something Relmio did not expect."),
    "download-failed": modelRetry("Model download failed", "The model download did not finish. Partial files stay in the cache and use disk."),
    "download-timeout": modelRetry("Model download took too long", "The model download did not finish in time. Partial files stay in the cache."),
    "model-missing": modelRetry("Model not found", "The downloaded model could not be found when Relmio checked it."),
    "model-identity-changed": modelIdentity("Model version changed"),
    "quantization-changed": modelIdentity("Model format changed"),
    "inference-failed": modelRetry("Model test answer failed", "The model downloaded but did not pass its short test answer."),
    "inference-timeout": modelRetry("Model test took too long", "The model took too long to answer its test. Models on a CPU can be slow, most of all on the first load."),
    "context-budget-exceeded": modelRetry("Model used too much context", "The running model used more context than the reviewed plan allows."),
    // Codes that already reached the wizard without their own entry.
    access_denied: {
      title: "The request was declined",
      say: "The ChatGPT page reported that you declined, so no token was requested.",
      steps: [
        "Start sign-in or Allow ChatGPT plan use again if you want to grant it.",
        "A declined plan request leaves your existing sign-in as it was.",
      ],
    },
    siwc_lock_deadline: {
      title: "The account step ran out of time",
      say: "A step that held this account's session ran past its deadline, so Relmio stopped it.",
      steps: ["Wait a moment, then try again with the same account.", "Do not delete lock files by hand."],
    },
    owner_status_unavailable: {
      title: "Installed account status unavailable",
      say: "Relmio could not read the installed sidecar's account status just then.",
      steps: ["Try again in a few minutes with the same account.", "Do not switch accounts or delete anything to get around it."],
    },
    model_check_failed: {
      title: "The model check failed",
      say: "The installed sidecar could not finish its model check, and n8n was not changed.",
      steps: ["Follow the recovery the page shows, which is often to try again later.", "Do not switch accounts or sign in again unless the page asks for it."],
    },
    subscription_sharing_usage_unavailable: {
      title: "Plan usage could not be checked",
      say: "OpenAI could not check this account's plan usage just then.",
      steps: ["Try again later with the same account.", "Relmio does not switch accounts or billing."],
    },
    subscription_sharing_user_unavailable: {
      title: "The account could not be checked",
      say: "OpenAI could not check this account for plan use just then.",
      steps: ["Try again later with the same account.", "Relmio does not switch accounts or billing."],
    },
    invalid_command: {
      title: "Update the sidecar first",
      say: "The installed sidecar does not support this model command.",
      steps: ["Open Manage, then Version, and press the update button.", "Confirm the update, then try again."],
    },
    invalid_configuration: {
      title: "The sidecar's settings are invalid",
      say: "The installed sidecar's configuration did not pass its own check.",
      steps: ["Open Manage, then Version, and press the update button."],
    },
    store_unsafe: {
      title: "The model check record is unsafe",
      say: "The sidecar's model check record failed its safety check, so Relmio does not overwrite it.",
      steps: ["An administrator must inspect the record on the server.", "Turning model checks off replaces a record that only fails to parse."],
    },
    store_busy: {
      title: "The model check record is busy",
      say: "Another check holds the sidecar's model check record.",
      steps: ["Try again in a minute."],
    },
    discovery_failed: {
      title: "Model discovery failed",
      say: "The sidecar could not finish listing models.",
      steps: ["Try again.", "If it keeps failing, keep the error text and report it."],
    },
    images_off: {
      title: "Image generation is off",
      say: "This sidecar has no image sign-in yet.",
      steps: ["Choose Sign in for images, then try again."],
    },
    images_reauthorize: {
      title: "Sign in for images again",
      say: "This ChatGPT connection needs a new Codex image sign-in, so image requests stopped.",
      steps: ["If Sign out of images is offered, choose it first.", "Choose Sign in for images.", "Relmio never retries a refresh with an old token."],
    },
    images_unavailable: {
      title: "Image sign-in unavailable",
      say: "The Codex image sign-in could not be read or refreshed just then.",
      steps: ["Try again later.", "If it keeps happening, check the image sign-in status."],
    },
    images_login_failed: {
      title: "Image sign-in failed",
      say: "The Codex sign-in request for images failed.",
      steps: ["Try again.", "If it keeps failing, check that device code sign-in is on in ChatGPT security settings."],
    },
    images_device_login_disabled: {
      title: "Device code sign-in is off",
      say: "Codex device code sign-in is off for this account, so image sign-in cannot start.",
      steps: ["Turn it on in ChatGPT security settings, or ask your workspace admin.", "Then choose Sign in for images again."],
    },
    images_failed: {
      title: "The image step failed",
      say: "The Codex image sign-in step did not finish.",
      steps: ["Check the image sign-in status, then try again."],
    },
    vps_sidecar_unknown: {
      title: "The installed sidecar needs recovery",
      say: "Relmio could not tell what state the installed sidecar is in, so it allows no other install here.",
      steps: [
        "Sign out the installed sidecar, or have an administrator recover it as Maintenance in the Relmio docs describes.",
        "Then review the plan again.",
      ],
    },
    LOCAL_N8N_LIFECYCLE_LOCK_RELEASE: {
      title: "Restart Relmio before the next step",
      say: "The local n8n action finished, but Relmio could not release its lock.",
      steps: [
        "Close and restart Relmio before another local n8n stack action.",
        "Then reopen the wizard and check the owned stack.",
        "Do not delete lock files or Docker resources by hand.",
      ],
    },
    LOCAL_N8N_STACK_RETRYABLE_STARTUP: {
      title: "The new n8n did not start",
      say: "The new n8n did not pass its checks, and Relmio removed what it had started.",
      steps: [
        "Check that Docker has enough free memory and disk.",
        "On Windows, if Docker Desktop shows a WSL error, close memory-heavy apps, run wsl --shutdown and start Docker Desktop again.",
        "Then press Install again.",
      ],
    },
    invalid_client: {
      title: "The sign-in app was not accepted",
      say: "OpenAI did not accept this sign-in's client, so the token request failed.",
      steps: ["Follow the repair the message names.", "Then start one fresh sign-in."],
    },
    invalid_grant: {
      title: "Sign in again",
      say: "OpenAI no longer accepts this sign-in.",
      steps: ["Complete a fresh sign-in for the same account.", "Relmio does not switch accounts or fall back to API billing."],
    },
    // Answers from the Codex Chat Adapter, SuperGrok and Claude endpoints. The
    // same code can come from more than one of them, so each entry fits all.
    unauthorized: {
      title: "The key was not accepted",
      say: "The endpoint did not accept the key it was sent, or the provider rejected the account's sign-in.",
      steps: [
        "Use the current key Relmio showed for this companion, not a provider API key.",
        "If the message names the sign-in, sign in again with the same account.",
      ],
    },
    forbidden: {
      title: "Request from the wrong place",
      say: "The companion accepts requests only for its own name and never from a browser page.",
      steps: ["Call it from n8n with the Base URL Relmio showed, without an Origin header."],
    },
    host_rejected: {
      title: "Wrong host name",
      say: "The endpoint refused a request sent to another host name.",
      steps: ["Use the exact Base URL Relmio showed for this endpoint."],
    },
    origin_rejected: {
      title: "Browser requests are refused",
      say: "The endpoint refuses requests that come from a web page.",
      steps: ["Call it from n8n or another local program, not from a browser."],
    },
    busy: {
      title: "The companion is busy",
      say: "The companion handles one request at a time, and another one is still running.",
      steps: ["Wait for the other request to finish, then try again.", "This is not a usage limit."],
    },
    not_found: {
      title: "No such endpoint route",
      say: "The endpoint has no route for this request.",
      steps: [
        "For SuperGrok, Claude and the local model, turn Use Responses API off in the OpenAI Chat Model node.",
        "Check that the Base URL ends with /v1.",
      ],
    },
    body_too_large: {
      title: "The request is too large",
      say: "The request body is larger than the endpoint accepts.",
      steps: ["Send a shorter prompt or fewer messages."],
    },
    body_limit: {
      title: "Too much data for the companion",
      say: "The request or the answer was larger than the companion allows.",
      steps: ["Send a shorter prompt, or ask for a shorter answer."],
    },
    content_type_required: {
      title: "Send a JSON request",
      say: "The endpoint needs a JSON request body.",
      steps: ["Set the Content-Type header to application/json."],
    },
    content_type: {
      title: "Send a JSON request",
      say: "The companion needs a JSON request body.",
      steps: ["Set the Content-Type header to application/json."],
    },
    stream_required: {
      title: "This route needs a stream",
      say: "This route answers only streaming requests with a JSON body.",
      steps: ["Use the Chat Completions route at the Base URL Relmio showed."],
    },
    invalid_json: {
      title: "The request is not valid JSON",
      say: "The endpoint could not read the request body as JSON.",
      steps: ["Check the request body, then send it again."],
    },
    invalid_request: {
      title: "The request was not accepted",
      say: "The endpoint did not accept a field, the model or the conversation in this request.",
      steps: ["Correct the request using Configure n8n nodes in the Relmio docs.", "Do not send the same request again unchanged."],
    },
    invalid_tool_history: {
      title: "Tool steps do not match",
      say: "A tool result in the conversation does not match an earlier tool call.",
      steps: ["Start a new conversation, or send each tool result once for its call."],
    },
    unknown_model: {
      title: "Model not available",
      say: "The model in the request is not in this account's model list.",
      steps: ["Pick a model from the list n8n shows for this credential."],
    },
    model_not_found: {
      title: "Model not approved",
      say: "The model in the request is not one of the models approved for this companion.",
      steps: ["Pick a model from the list n8n shows for this credential."],
    },
    model_unavailable: {
      title: "Model not available to this account",
      say: "The provider says this account cannot use the requested model.",
      steps: ["Check the account's plan or billing before another prompt.", "Then pick another approved model."],
    },
    unsupported_parameter: {
      title: "A setting is not supported",
      say: "The endpoint does not support a setting in this request.",
      steps: ["Remove that setting, then send the request again.", "Compare the node with Configure n8n nodes in the Relmio docs."],
    },
    bad_request: {
      title: "The provider refused the request",
      say: "The provider said the request was not valid.",
      steps: ["Correct the request, then send it again."],
    },
    stopping: {
      title: "The endpoint is stopping",
      say: "The endpoint is shutting down and accepts no new requests.",
      steps: ["Wait until it runs again, then try again."],
    },
    timeout: {
      title: "The request took too long",
      say: "The request ran past its time limit, so it stopped.",
      steps: ["Try a shorter prompt or a lighter model.", "Partial text is not a finished answer."],
    },
    request_timeout: {
      title: "The request was too slow",
      say: "The request body did not arrive in time.",
      steps: ["Send the request again."],
    },
    stream_interrupted: {
      title: "The answer stopped partway",
      say: "The answer stream was cut off, so any text so far is partial.",
      steps: ["Follow the recovery shown before you start another request.", "The failed request is not replayed on its own."],
    },
    turn_interrupted: {
      title: "The answer was interrupted",
      say: "The answer stopped before it finished.",
      steps: ["Start the request again when you are ready."],
    },
    upstream_failed: {
      title: "The provider did not finish",
      say: "The request to the provider did not complete, so any text so far is partial.",
      steps: ["Try again later.", "Relmio does not switch to another provider or account."],
    },
    invalid_upstream: {
      title: "Unexpected reply from the provider",
      say: "The provider's reply did not match what the companion expects, so it stopped.",
      steps: ["Try again later.", "If it keeps happening, keep the error code and report it."],
    },
    provider_error: {
      title: "The provider reported an error",
      say: "The provider answered with an error.",
      steps: ["Try again later."],
    },
    provider_quota: {
      title: "Provider limit reached",
      say: "The provider refused the request because of a rate or quota limit.",
      steps: ["Wait for the limit to reset.", "Relmio does not switch accounts or retry on its own."],
    },
    login_required: {
      title: "Provider sign-in needed",
      say: "The companion has no working provider sign-in.",
      steps: ["Run the companion's sign-in command in your own terminal again.", "Then check the sign-in in the wizard."],
    },
    billing_required: {
      title: "Provider billing needed",
      say: "The provider asked for billing or extra usage before it would answer.",
      steps: ["Review the account's billing or entitlement before another prompt."],
    },
    runtime_mismatch: {
      title: "The companion runtime changed",
      say: "The provider's runtime did not behave the way Relmio reviewed, so the companion stopped.",
      steps: ["Review the companion's approval before another prompt."],
    },
    unexpected_tools: {
      title: "The model tried to use tools",
      say: "The model tried to use tools, which this text-only companion refuses.",
      steps: ["Send a plain text prompt without tools."],
    },
    cleanup_failed: {
      title: "The companion did not clean up",
      say: "The companion could not confirm that its last request stopped, so it accepts no new ones.",
      steps: ["Check that the last request's process has stopped.", "Then restart the companion. Do not delete its lock or login files by hand."],
    },
    launch_config_invalid: {
      title: "Companion settings are invalid",
      say: "The Claude launcher refused its saved settings.",
      steps: ["Review the companion again in the wizard, then try again."],
    },
    runtime_unqualified: {
      title: "Claude approval is missing or expired",
      say: "The launcher has no current approval for this Claude Code version.",
      steps: ["Choose Renew approval and answer the review questions again."],
    },
    unsafe_runtime_path: {
      title: "Unsafe Claude Code path",
      say: "The launcher found Claude Code at a path it does not trust.",
      steps: ["Replace the companion from the wizard. Do not change the path by hand."],
    },
    binary_pin_mismatch: {
      title: "Claude Code checksum did not match",
      say: "The Claude Code program does not match the checksum pinned for this server's architecture.",
      steps: ["Review a fresh plan and replace the companion.", "Do not edit the expected checksum."],
    },
    account_locked: {
      title: "The Claude account is locked",
      say: "Another launcher holds this Claude account, or an earlier one did not stop cleanly.",
      steps: [
        "Check that every process and container using this account has stopped.",
        "Then follow the account-lock recovery in the Claude guide.",
        "Do not delete the lock while anything may still use it.",
      ],
    },
    runtime_changed: {
      title: "Claude Code changed",
      say: "Claude Code changed after it was approved, so the launcher refused to start it.",
      steps: ["Review the companion again and renew its approval."],
    },
    launch_cancelled: {
      title: "Claude start was cancelled",
      say: "The Claude start was cancelled before it finished.",
      steps: ["Start the request again."],
    },
    launch_failed: {
      title: "Claude did not start",
      say: "The launcher could not start Claude Code.",
      steps: ["Check the companion's status, then try again.", "If it keeps failing, replace the companion from the wizard."],
    },
  },
  status: {
    400: {
      title: "Request not accepted",
      say: "Something in this request was not accepted.",
      steps: ["Check the marked box or the value the message names.", "Correct it, then try again."],
    },
    401: {
      title: "Wizard session expired",
      say: "This wizard page's session is no longer valid, often because Relmio was restarted.",
      steps: [
        "Close this page.",
        "Press Enter in the terminal that runs Relmio, or run relmio open.",
        "Started with npx? Run npx --yes --ignore-scripts --maxsockets=1 relmio@latest open.",
        "Go on in the new page.",
      ],
    },
    403: {
      title: "This action is not allowed here",
      say: "Relmio refused this action for this page or session, and the message on the page gives the reason.",
      steps: [
        "Read the error message on the page.",
        "If it names a model-only session, disconnect and connect with a root sign-in the server already allows.",
        "If this is an old wizard tab, close it and run relmio open.",
      ],
    },
    404: {
      title: "Not found",
      say: "Relmio could not find what this step asked for.",
      steps: ["Reload the page.", "If it repeats, run relmio open to get a fresh page."],
    },
    409: {
      title: "Something changed or is busy",
      say: "Another action is still running, or your choice changed since you reviewed it.",
      steps: [
        "Wait for the current action to finish.",
        "Choose your account or target again.",
        "Review again, then try once more.",
      ],
    },
    413: {
      title: "Too much data",
      say: "The request was larger than Relmio accepts.",
      steps: ["Shorten what you entered, then try again."],
    },
    429: {
      title: "Too many attempts",
      say: "Relmio limits repeated sign-in, fingerprint and connection attempts.",
      steps: ["Wait a few minutes.", "Try once more."],
    },
    500: {
      title: "Unexpected problem",
      say: "Relmio hit a problem it did not expect and stopped this step.",
      steps: ["Try the step once more.", "If it repeats, open Troubleshooting in the Relmio docs."],
    },
    502: {
      title: "Reply could not be trusted",
      say: "Your server or a service sent a reply Relmio could not verify, so it stopped.",
      steps: ["Try the step once more.", "If it repeats, open Troubleshooting in the Relmio docs."],
    },
    503: {
      title: "Service unavailable",
      say: "The service is not available right now. Relmio keeps the same account.",
      steps: ["Wait a few minutes.", "Try again with the same account."],
    },
  },
  fallback: {
    title: "Something went wrong",
    say: "Relmio stopped this step. The message explains what happened.",
    steps: [
      "Read the error message on the page.",
      "Fix what it names, then try again.",
      "If it repeats, open Troubleshooting in the Relmio docs.",
    ],
  },
};
