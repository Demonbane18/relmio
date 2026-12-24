// One table for what connecting to a server and finding n8n can lead to. The
// server throws `say` as the message (with NO_REMOTE_WRITES after the read-only
// server checks), findings reuse it as their text, pages read `next`, and Help
// titles its entry with `help`. Pure, with no imports, so pages can load it too.
// Every `say` is one sentence that the server's message filter passes unchanged.
export const NO_REMOTE_WRITES = "No remote files were written.";
export const NEXT_KINDS = Object.freeze(["auto", "warn", "owner", "route", "bundle", "input", "stop"]);
export const FINDING_LEVELS = Object.freeze(["fail", "warn", "info"]);

export function containerAdvice(state) {
  switch (state) {
    case "paused": return "Resume it in Docker.";
    case "restarting": return "Wait for it to finish restarting or check its logs.";
    case "removing": return "Wait for Docker to finish removing it.";
    case "dead": return "Ask your administrator to recover it.";
    case "created": return "Check its configuration before starting it.";
    default: return "Start it the way you normally do.";
  }
}

const entry = (level, say, next, help) => Object.freeze({ level, say, next: Object.freeze(next), help });

export const CONNECT_CODES = Object.freeze({
  // Reaching the server and reading its identity, before any sign-in.
  ssh_host_not_found: entry("fail", "This computer could not find a server with that address.",
    { kind: "input", text: "Check Server address, then check this server again." }, "Server address not found"),
  ssh_port_refused: entry("fail", "The server answered, but nothing accepts SSH on that port.",
    { kind: "input", text: "Check Connection port and your provider's firewall, then check this server again." }, "Nothing answers on that port"),
  ssh_unreachable: entry("fail", "The server did not answer on that port in time.",
    { kind: "input", text: "Check the address, any firewall rule that allows only some IP addresses, and whether the server has only an IPv6 address." }, "The server did not answer"),
  ssh_scan_failed: entry("fail", "The server did not show an SSH identity.",
    { kind: "input", text: "Check the address and port, then check this server again." }, "No server identity received"),
  ssh_host_key_changed: entry("fail", "The server showed a different identity from the one you confirmed.",
    { kind: "stop", text: "Check this server again and compare the new fingerprint with a trusted copy before you sign in." }, "The server identity changed"),
  ssh_connect_failed: entry("fail", "The SSH connection failed after the identity check.",
    { kind: "input", text: "Check this server again, then sign in." }, "SSH connection failed"),
  ssh_agent_unavailable: entry("fail", "No local SSH agent with a loaded key is available to Relmio.",
    { kind: "owner", command: "ssh-add <key file>", text: "Load your key before you start Relmio, or choose Password." }, "No SSH agent"),
  ssh_password_change_required: entry("fail", "This server requires a password change, so finish your first sign-in in your own terminal.",
    { kind: "owner", text: "Change the password there, then connect again in Relmio." }, "Change your server password first"),
  ssh_keyboard_interactive_required: entry("fail", "The server offers only keyboard-interactive prompts, which Relmio cannot answer.",
    { kind: "owner", text: "Finish your first sign-in in your own terminal, then ask which password or SSH agent sign-in the server allows." }, "Interactive sign-in required"),
  ssh_auth_refused: entry("fail", "The server did not accept this sign-in.",
    { kind: "input", text: "Check Sign-in name and the password or key." }, "The server refused this sign-in"),
  ssh_root_login_disabled: entry("fail", "This server turns off root sign-in and names another account.",
    { kind: "route", href: "/local-model-vps", text: "Only the Local model setup accepts that account, with passwordless sudo." }, "This server turns off root sign-in"),
  ssh_not_root: entry("fail", "The sign-in worked, but this account is not root.",
    { kind: "route", href: "/local-model-vps", text: "Sign in as root if this server allows it, use the Local model setup with passwordless sudo, or set up on this computer." }, "This account is not root"),

  // The read-only server checks after sign-in.
  vps_prereq_sudo: entry("fail", "This account cannot run sudo without a password.",
    { kind: "route", href: "/local", text: "Ask the server's administrator about passwordless sudo. Relmio does not change SSH or sudo settings. You can also set up on this computer." }, "Passwordless sudo is not available"),
  vps_prereq_timeout: entry("fail", "The server took longer than 30 seconds to answer the read-only checks.",
    { kind: "input", text: "Connect again." }, "The server check timed out"),
  vps_prereq_docker_dir_missing: entry("fail", "This server has no /docker folder, and Relmio does not create it.",
    { kind: "owner", command: "sudo install -d -o root -g root -m 0755 /docker", text: "Run this on your server, then connect again." }, "The server needs a /docker folder"),
  vps_prereq_docker_dir: entry("fail", "The /docker folder here is a link, is not owned by root, or other users can write to it.",
    { kind: "owner", text: "Make /docker a real folder that root owns and only root can write to, then connect again." }, "The /docker folder is not safe to use"),
  vps_prereq_docker_snap: entry("fail", "Docker on this server is the snap package, which Relmio cannot use.",
    { kind: "owner", link: "https://docs.docker.com/engine/install/", text: "Install Docker Engine from Docker's own packages, then connect again." }, "Docker is installed as a snap"),
  vps_prereq_podman: entry("fail", "This server runs Podman, not Docker Engine.",
    { kind: "route", href: "/local", text: "Set up on this computer instead, or run n8n under the standard Docker Engine." }, "Podman is not supported"),
  vps_prereq_kubernetes: entry("fail", "Relmio found Kubernetes tools but could not find the Docker command.",
    { kind: "bundle", href: "/hosting", text: "If n8n runs in Kubernetes, open Hosting options to prepare files for it." }, "Kubernetes tools found"),
  vps_prereq_rootless: entry("fail", "The managed VPS adapter requires a local rootful Docker Engine; rootless Docker and Podman are unsupported.",
    { kind: "owner", text: "Use the standard Docker Engine that runs as root, or set up on this computer instead." }, "Rootless Docker is not supported"),
  n8n_native: entry("fail", "n8n runs on this server without Docker, so it cannot reach Relmio.",
    { kind: "owner", link: "https://docs.n8n.io/deploy/host-n8n/install-options/install-using-docker-compose.md", text: "Move n8n to Docker. n8n 3 no longer supports npm installs." }, "n8n runs without Docker"),

  // Finding n8n in Docker.
  vps_docker_read_failed: entry("fail", "Relmio could not read the required Docker details on this server.",
    { kind: "input", text: "Check that docker ps works on the server, then check again." }, "Docker did not answer"),
  n8n_not_found: entry("fail", "Relmio found no n8n in Docker on this server.",
    { kind: "owner", text: "Start n8n in Docker, then check again." }, "No n8n found"),
  n8n_not_running: entry("fail", "This n8n is not running.",
    { kind: "owner", text: "Check its state in Docker or your hosting panel, then check again." }, "n8n is not running"),
  n8n_stopped: entry("fail", "n8n is on this server, but it is stopped.",
    { kind: "owner", command: "docker start <name>", text: "Start it the way you normally do, then check again." }, "n8n is stopped"),
  n8n_derived_image: entry("warn", "A container here looks like n8n but does not use the official n8n image.",
    { kind: "warn", text: "Relmio lists containers from the official n8n image only." }, "n8n uses a custom image"),
  n8n_other_runtime: entry("fail", "Relmio found signs of another container system but could not confirm where n8n runs.",
    { kind: "owner", text: "Relmio works with n8n under the standard Docker Engine only." }, "n8n may run outside Docker Engine"),
  vps_selection_stale: entry("fail", "Your n8n or its network changed since Relmio looked.",
    { kind: "input", text: "Check again, then choose again." }, "Check the server again"),
  n8n_main_auto_selected: entry("info", "Relmio picked the main n8n from the names in Docker.",
    { kind: "auto", text: "Check the name before you go on." }, "How to identify the main n8n"),
  n8n_selected_is_worker: entry("warn", "The selected n8n looks like a queue worker.",
    { kind: "input", text: "Choose the main n8n." }, "Choose the main n8n"),
  n8n_panel_managed: entry("warn", "Docker details suggest a hosting panel manages this n8n, and Relmio is untested there.",
    { kind: "warn", text: "The Relmio container stays outside the panel. A redeploy in the panel may change n8n's network." }, "A panel may manage n8n"),

  // n8n's Docker networks.
  n8n_network_unverified: entry("warn", "Relmio could not verify this Docker network.",
    { kind: "input", text: "Check again or choose another network before installing." }, "Network details unavailable"),
  n8n_network_auto_selected: entry("info", "Relmio suggested one of this n8n's Docker networks without testing internet access.",
    { kind: "auto", text: "You can still choose another network." }, "Why this network was picked"),
  n8n_network_default_bridge: entry("fail", "n8n is only on Docker's default bridge, where containers cannot find each other by name.",
    { kind: "owner", command: "docker network create relmio-n8n && docker network connect relmio-n8n <name>", text: "Run this on your server, keep the network in your Compose file or panel so a redeploy keeps it, then check again." }, "n8n is on the default bridge"),
  n8n_network_host: entry("fail", "n8n uses the host network, which has no container names.",
    { kind: "owner", text: "Move n8n to a user-defined Docker network in your own deployment, then check again. Relmio publishes no host port." }, "n8n uses the host network"),
  n8n_network_internal_only: entry("fail", "Docker marks all this n8n's networks as internal.",
    { kind: "owner", text: "Attach n8n to a network with outbound access, then check again." }, "n8n is on an internal network"),
  n8n_network_swarm_only: entry("fail", "n8n is only on a Swarm network that a standalone container cannot join.",
    { kind: "owner", text: "Provide an attachable network that n8n already uses, then check again." }, "The Swarm network is not attachable"),
  n8n_no_usable_network: entry("fail", "None of this n8n's Docker networks can carry a Relmio container.",
    { kind: "owner", text: "Attach n8n to a user-defined Docker network, then check again." }, "No usable Docker network"),
  n8n_network_not_local_bridge: entry("fail", "This network is not a local bridge network, which the local setup needs.",
    { kind: "input", text: "Choose another network." }, "This network type is not supported"),
  vps_network_unsupported: entry("fail", "The selected Docker network cannot carry a Relmio container.",
    { kind: "input", text: "Choose another network, then review again." }, "This Docker network cannot be used"),
  n8n_network_shared_overlay: entry("warn", "Other services on this Docker overlay network may be able to reach the Relmio container.",
    { kind: "warn", text: "Use it only if you trust every service on this network." }, "Check who shares this network"),

  // Queue mode, address filtering, version and modules, read from Docker only.
  n8n_queue_worker_off_network: entry("warn", "Some workers do not share all of this n8n's networks.",
    { kind: "owner", text: "Check that every worker shares the network you choose." }, "Check worker networks"),
  n8n_queue_workers_elsewhere: entry("warn", "This n8n uses queue mode, but Relmio found no workers for it on this server.",
    { kind: "warn", text: "Check where your workers run and whether they can reach the selected network." }, "No queue workers found"),
  n8n_queue_unverified: entry("warn", "Relmio could not check all the n8n containers for workers on the selected network.",
    { kind: "warn", text: "Check that every n8n worker shares the network you choose." }, "Queue workers could not be checked"),
  n8n_ssrf_blocks_relmio: entry("warn", "This n8n blocks private addresses and the Relmio hostname is not on its allow list.",
    { kind: "owner", command: "N8N_SSRF_ALLOWED_HOSTNAMES=<hostname>", text: "Add this hostname to the list in your own n8n deployment, redeploy it yourself, then check again." }, "n8n blocks private addresses"),
  n8n_ssrf_unverified: entry("warn", "Relmio could not verify n8n's private address filtering or its allow list.",
    { kind: "warn", text: "Check each container's settings. If filtering is on, check that the allow list includes the Relmio hostname." }, "Check n8n's address filtering"),
  n8n_version_untested: entry("warn", "This n8n version is outside the ones Relmio is tested with: 2.36 to 2.50 and 3.5 to 3.7.",
    { kind: "warn", text: "Setup may still work. Send a test request from n8n before you rely on it." }, "An untested n8n version"),
  n8n_version_unknown: entry("warn", "Relmio could not read this n8n's version.",
    { kind: "warn", text: "The connection steps show both ways to set up n8n." }, "n8n version unknown"),
  n8n_agent_reroute: entry("warn", "On this n8n version, AI Agent nodes older than version 3 may send Chat Completions to custom addresses even with Use Responses API on.",
    { kind: "warn", text: "If an AI Agent request fails, compare the node with Configure n8n nodes in the Relmio docs." }, "AI Agent may switch API format"),
  n8n_assistant_module_disabled: entry("fail", "Your n8n setting N8N_DISABLED_MODULES turns it off.",
    { kind: "owner", text: "Remove instance-ai from that setting and redeploy n8n yourself. Then check again." }, "n8n's Assistant is turned off"),
  n8n_assistant_module_unverified: entry("fail", "Relmio could not confirm the n8n Assistant module on this n8n.",
    { kind: "owner", text: "Check the n8n version and its module settings. Relmio does not read module settings from files." }, "Is n8n's Assistant turned on?"),
  n8n_agents_module_off: entry("warn", "The agents module, which the n8n Assistant needs, is turned off.",
    { kind: "owner", text: "Remove agents from N8N_DISABLED_MODULES in your own n8n deployment, then redeploy it yourself." }, "The agents module is off"),

  // Docker on this computer.
  local_docker_env_override: entry("fail", "A Docker environment setting on this computer points Relmio away from the selected Docker.",
    { kind: "owner", text: "Unset DOCKER_HOST, DOCKER_CONTEXT and the other Docker settings where Relmio starts, then restart Relmio." }, "A Docker setting overrides the context"),
  local_docker_context_unsupported: entry("fail", "The selected Docker context is not a local Docker engine.",
    { kind: "owner", text: "Switch to the local Docker context, desktop-linux on Windows, then open the wizard again." }, "Docker context not supported"),
  local_docker_download_failed: entry("fail", "Docker could not download what this setup needs, because the internet connection kept dropping.",
    { kind: "owner", text: "Check your internet connection, then try again." }, "The download did not finish"),
});

function known(code) {
  if (typeof code !== "string" || !Object.hasOwn(CONNECT_CODES, code)) throw new TypeError("Unknown connect code.");
  return CONNECT_CODES[code];
}

// A refusal for a thrown error: the table's sentence and code, nothing remote.
export function connectError(code, { noRemoteWrites = false } = {}) {
  const { say } = known(code);
  return Object.assign(new Error(noRemoteWrites ? `${say} ${NO_REMOTE_WRITES}` : say), { code });
}

// A finding for a 200 response. `text` and `next` may name validated Docker
// names only; `flows` empty means every flow.
export function finding(code, { flows = [], text, next } = {}) {
  const entry = known(code);
  return { code, level: entry.level, flows: [...flows], text: text ?? entry.say, next: { ...entry.next, ...next } };
}
