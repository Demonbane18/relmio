import { CONNECT_CODES, NEXT_KINDS } from "../domain/connect-codes.js";
import { HOSTING_PROVIDERS, connectReadiness } from "../domain/hosting-providers.js";
import { bindFigureDisclosures } from "./figures.js";
import { bindWizardNavigation, flashCopied, lostSession, publishConnectFacts, relmioEnded, wizardApiError } from "./session.js";

const element = (id) => document.getElementById(id);
// A request that gets no answer at all: Relmio has ended.
const noAnswer = () => { throw relmioEnded(); };

async function sshRead(token, path) {
  if (!token) throw lostSession();
  const response = await fetch(path, { headers: { "X-Setup-Token": token }, credentials: "omit", mode: "same-origin", redirect: "error", cache: "no-store" }).catch(noAnswer);
  const result = await response.json();
  if (!response.ok) throw wizardApiError(result, response.status, "The SSH session could not be inspected.");
  return result;
}

const HOST_REPORT_NOTE = "A pass only repeats what Docker reported. It does not prove that a later build will work.";
// Short names for the checks that can fail, shown in the closed row.
const HOST_REPORT_CHECKS = { login: "Sign-in", cpu: "CPU", network: "Network", n8n: "n8n",
  "n8n-version": "n8n version", queue: "Queue workers", ssrf: "Address filter" };
// Facts about n8n and its host that the probe read. They show only in the
// opened row, so the closed row stays one line.
const HOST_REPORT_NOTES = ["platform", "proxy", "n8n-version", "queue", "ssrf", "modules"];
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

// The host report as plain text for one flow: a one-line label that counts the
// warnings and names each failed check, the facts Docker reported, and the rows
// that warn or fail for that flow, problems first. Rows for other flows and
// facts the probe did not learn are left out.
export function describeHostReport(report, flow) {
  if (!report || typeof report !== "object" || !Array.isArray(report.rows)) return null;
  const fact = (value) => (typeof value === "string" && value && value.length <= 80 ? value : null);
  const host = report.host ?? {};
  const facts = [fact(host.os), fact(host.arch),
    fact(host.dockerVersion) && `Docker ${host.dockerVersion}`,
    fact(host.composeVersion) && `Compose ${host.composeVersion}`].filter(Boolean);
  const rows = report.rows.filter((row) => ["warn", "fail"].includes(row?.level) &&
    typeof row.text === "string" && row.text && row.text.length <= 240 &&
    (!Array.isArray(row.flows) || row.flows.length === 0 || row.flows.includes(flow)))
    .sort((a, b) => Number(b.level === "fail") - Number(a.level === "fail"));
  const failed = [...new Set(rows.filter(({ level }) => level === "fail")
    .map(({ id }) => (Object.hasOwn(HOST_REPORT_CHECKS, id) ? HOST_REPORT_CHECKS[id] : "Server")))];
  const warnings = rows.filter(({ level }) => level === "warn").length;
  const counts = [failed.length && `${failed.join(" and ")} ${failed.length === 1 ? "problem" : "problems"}`,
    warnings && plural(warnings, "warning")].filter(Boolean).join(", ");
  const notes = report.rows.filter((row) => row?.level === "pass" && HOST_REPORT_NOTES.includes(row.id) &&
    typeof row.text === "string" && row.text && row.text.length <= 240).map(({ text }) => text);
  // The top problem with a code also says what to do next.
  const next = rows[0] && connectStep(rows[0].code)?.next;
  return {
    label: `Server check: ${counts || "no warnings"}`,
    facts: `${facts.length ? facts.join(", ") : "Server facts are unavailable"}.`,
    notes,
    issues: rows.map(({ level, text }, index) => ({ level, text: index === 0 && next ? `${text} ${next}` : text })),
  };
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// Shows the report in every <details data-host-report> on the page. One that
// starts hidden is a row of its own. One that starts visible is the step's own
// disclosure, which keeps its summary and text when there is no report. The
// summary carries the one-line label and the details go into a bounded region,
// so a report never opens by itself and costs at most one line while closed.
// data-level on the disclosure names its worst issue (fail, warn or pass), so
// the kit can tone a failed check apart from optional detail.
const hostReportBoxes = new WeakMap();
export function renderHostReport(report, flow) {
  const view = describeHostReport(report, flow);
  const key = JSON.stringify(view);
  const level = view && (view.issues.some((issue) => issue.level === "fail") ? "fail" : view.issues.length ? "warn" : "pass");
  for (const box of document.querySelectorAll("[data-host-report]")) {
    let home = hostReportBoxes.get(box);
    if (!home) {
      const summary = box.querySelector("summary");
      home = { summary, label: summary.textContent, own: box.hidden, region: null, key: undefined };
      hostReportBoxes.set(box, home);
    }
    if (home.key === key) continue;
    home.key = key;
    home.region?.remove();
    home.region = null;
    home.summary.textContent = !view ? home.label : home.own ? view.label : `${home.label} · ${view.label}`;
    if (level) box.dataset.level = level;
    else delete box.dataset.level;
    if (home.own) {
      box.hidden = !view;
      if (!view) box.open = false;
    }
    if (!view) continue;
    const region = make("div", "rm-disclosure__region");
    region.setAttribute("role", "region");
    region.setAttribute("aria-label", "Server check details");
    region.setAttribute("tabindex", "0");
    region.append(make("p", "", view.facts), ...view.notes.map((note) => make("p", "", note)));
    if (view.issues.length) {
      const list = make("ul", "rm-disclosure__list");
      list.append(...view.issues.map(({ level, text }) => make("li", "", `${level === "fail" ? "Problem" : "Warning"}: ${text}`)));
      region.append(list);
    }
    region.append(make("p", "", HOST_REPORT_NOTE));
    box.querySelector(".rm-disclosure__body").prepend(region);
    home.region = region;
  }
}

// Reads the report for the verified connection and shows it for one flow. The
// server answers from what the connection probe already learned, with no remote
// call; it adds the network row when the selected n8n container and network are
// sent. The report only informs, so a failed read hides it instead of raising
// an error.
let hostReportRead = 0;
export async function showHostReport(token, { flow, container, network }) {
  const read = ++hostReportRead;
  const query = container ? `?${new URLSearchParams(network ? { container, network } : { container })}` : "";
  let report = null;
  try { report = await sshRead(token, `/api/ssh/host-report${query}`); } catch { /* Shown as no report. */ }
  if (read === hostReportRead) renderHostReport(report, flow);
}

export function clearHostReport() {
  hostReportRead++;
  renderHostReport(null);
}

export function sameSshIdentity(left, right) {
  return Boolean(left && right && ["host", "port", "fingerprint", "username", "authentication", "privilege", "loginUid", "effectiveUid", "scope", "generation"].every((key) => left[key] === right[key]));
}

// Marks a rejected field invalid and links the visible error to it, keeping any
// hint already in aria-describedby. clearFieldError undoes both on correction.
export function setFieldError(input, errorId) {
  input.setAttribute("aria-invalid", "true");
  const ids = (input.getAttribute("aria-describedby") ?? "").split(/\s+/u).filter(Boolean);
  if (!ids.includes(errorId)) input.setAttribute("aria-describedby", [...ids, errorId].join(" "));
}

export function clearFieldError(input, errorId) {
  input.removeAttribute("aria-invalid");
  const ids = (input.getAttribute("aria-describedby") ?? "").split(/\s+/u).filter((id) => id && id !== errorId);
  if (ids.length) input.setAttribute("aria-describedby", ids.join(" "));
  else input.removeAttribute("aria-describedby");
}

const REJECTED_FIELDS = [["Hostname", "host"], ["Port", "port"], ["Username", "username"], ["Password", "password"]];

// The server names fields technically ("Hostname is invalid."). Marks the
// matching field invalid and returns the message using the field's visible
// label, for example "Server address is invalid.". Other messages pass through.
export function markRejectedField(text, find, errorId) {
  const match = REJECTED_FIELDS.find(([prefix]) => text.startsWith(`${prefix} is invalid.`));
  if (!match) return text;
  const input = find(match[1]);
  setFieldError(input, errorId);
  const label = input.closest?.(".rm-field")?.querySelector(".rm-field__label")?.textContent.trim();
  return label ? `${label}${text.slice(match[0].length)}` : text;
}

export function validateSshIdentity(identity) {
  if (!identity || typeof identity.host !== "string" || !identity.host ||
    !Number.isSafeInteger(identity.port) || identity.port < 1 || identity.port > 65535 ||
    !/^SHA256:[A-Za-z0-9+/]{43}$/u.test(identity.fingerprint) ||
    typeof identity.username !== "string" || !/^[a-z_][a-z0-9_-]{0,31}$/iu.test(identity.username) ||
    !["agent", "password"].includes(identity.authentication) ||
    !["root", "sudo-n"].includes(identity.privilege) ||
    !Number.isSafeInteger(identity.loginUid) || identity.loginUid < 0 || identity.effectiveUid !== 0 ||
    !Number.isSafeInteger(identity.generation) || identity.generation < 1 ||
    identity.scope !== (identity.privilege === "root" ? "vps" : "local-model-only") ||
    (identity.privilege === "root" && identity.loginUid !== 0)) {
    throw new Error("The verified administrative SSH identity is unavailable. Disconnect and reconnect.");
  }
  return identity;
}

export async function readSshIdentity(token, { allowModelOnly = false } = {}) {
  const result = await sshRead(token, "/api/ssh/connection");
  if (result?.connected === false) throw new Error("Connect to the VPS first.");
  const identity = validateSshIdentity(result);
  if (!allowModelOnly && identity.scope !== "vps") {
    throw new Error("This connection is local-model-only (sudo -n). Use the Local model page, or disconnect and reconnect with a UID 0 account for this VPS flow.");
  }
  return identity;
}

// A review with its own host-key field keeps the server line short; other reviews
// show the fingerprint at the end of the server line.
function showReviewIdentity(server, fingerprint) {
  const fingerprintField = element("ssh-review-fingerprint");
  if (fingerprintField) fingerprintField.textContent = fingerprint;
  element("ssh-review-identity").textContent = fingerprintField || !server ? server : `${server} · ${fingerprint}`;
}

// `hostReport` returns the page's flow and current selection for the host
// report, as { flow, container, network }. Without it the guard leaves the
// report alone. Pages call refreshHostReport() after the selection changes.
export function createCredentialSshGuard({ token, onMismatch, onIdentityDecision = () => {}, hostReport = null }) {
  let adopted = null;
  let initialAdoptionAvailable = true;
  const isRemote = path => ["/api/discover", "/api/networks", "/api/plan", "/api/install"].includes(path) ||
    path.startsWith("/api/assistant/") || path.startsWith("/api/vps/supergrok/") || path.startsWith("/api/vps/claude/");
  function adopt(identity) {
    validateSshIdentity(identity);
    if (identity.scope !== "vps") throw new Error("This connection is local-model-only. Reconnect with a UID 0 account for this VPS flow.");
    adopted = Object.freeze({ ...identity });
    onIdentityDecision();
    initialAdoptionAvailable = false;
    const server = `${identity.username}@${identity.host}:${identity.port} · ${identity.authentication} · ${identity.privilege} · UID ${identity.loginUid} → ${identity.effectiveUid}`;
    element("ssh-session").textContent = `${server} · ${identity.fingerprint}`;
    showReviewIdentity(server, identity.fingerprint);
    element("ssh-disconnect").hidden = false;
    if (hostReport) void showHostReport(token, hostReport());
  }
  function rejectIdentity(error) {
    initialAdoptionAvailable = false;
    error.sshIdentityUnverified = true;
    adopted = null;
    onIdentityDecision();
    onMismatch();
    showReviewIdentity("", "");
    element("ssh-session").textContent = error.message;
    element("ssh-disconnect").hidden = error.message === "Connect to the VPS first.";
    if (hostReport) clearHostReport();
    throw error;
  }
  async function verify() {
    try {
      const current = await readSshIdentity(token);
      if (!adopted || !sameSshIdentity(adopted, current)) {
        throw new Error("The authenticated VPS changed. Disconnect and reconnect before discovering, reviewing or applying this action.");
      }
    } catch (error) {
      rejectIdentity(error);
    }
  }
  return {
    adoptedIdentity: () => adopted,
    async adoptCurrent() {
      if (!initialAdoptionAvailable) return verify();
      initialAdoptionAvailable = false;
      try { adopt(await readSshIdentity(token)); } catch (error) { rejectIdentity(error); }
    },
    async before(path) { if (isRemote(path)) await verify(); },
    async after(path, result) {
      if (path === "/api/ssh/connect") adopt(result.identity);
      else if (path === "/api/disconnect") {
        adopted = null;
        onIdentityDecision();
        showReviewIdentity("", "");
        element("ssh-session").textContent = "No authenticated VPS session.";
        if (hostReport) clearHostReport();
      }
      // A pending image sign-in keeps the verified SSH connection until polling finishes.
      else if (path === "/api/assistant/install" || (path === "/api/install" && result.images?.state !== "pending")) {
        adopted = null;
        onIdentityDecision();
      }
      else if (isRemote(path)) await verify();
    },
    refreshHostReport() { if (hostReport && adopted) void showHostReport(token, hostReport()); },
  };
}

export function bindSshAuthentication({ token, trustId, onChange, onError = () => {}, allowSudo = false, shouldApplyConnectionStatus = () => true }) {
  let locked = false;
  const useAgent = () => element("ssh-authentication").value === "agent";
  function sync(options = {}) {
    if (options.locked !== undefined) locked = options.locked;
    const trusted = options.trusted ?? element(trustId).checked;
    element("password").disabled = locked || !trusted || useAgent();
    element("password").required = !useAgent();
    element("ssh-authentication").disabled = locked;
    element("username").disabled = locked;
    if (allowSudo) element("ssh-privilege").disabled = locked;
    if (useAgent()) element("password").value = "";
    // The same on every server page: the agent note shows only for agent
    // sign-in, and it takes the password field's place.
    element("ssh-agent-status").hidden = !useAgent();
    const passwordField = element("password").closest?.(".rm-field");
    if (passwordField) passwordField.hidden = useAgent();
  }
  for (const id of ["ssh-authentication", ...(allowSudo ? ["ssh-privilege"] : [])]) {
    element(id).addEventListener("change", () => { element("password").value = ""; onChange(); sync(); });
  }
  element("username").addEventListener("input", onChange);
  element("ssh-disconnect").addEventListener("click", async () => {
    element("ssh-disconnect").disabled = true;
    try {
      const response = await fetch("/api/disconnect", { method: "POST", headers: { "X-Setup-Token": token, "Content-Type": "application/json" }, body: "{}", credentials: "omit", redirect: "error" }).catch(noAnswer);
      const result = await response.json();
      if (!response.ok) throw wizardApiError(result, response.status, "Disconnect failed.");
      window.location.reload();
    } catch (error) {
      element("ssh-session").textContent = error.message;
      element("ssh-disconnect").disabled = false;
      onError(error);
    }
  });
  sync();
  if (token) {
    void sshRead(token, "/api/ssh/capabilities").then(({ agent }) => {
      element("ssh-agent-status").textContent = agent?.status === "configured"
        ? `Local agent configured (${agent.transport === "windows-openssh-pipe" ? "Windows OpenSSH pipe" : "Unix socket"}); keys and server authentication are untested.`
        : "No usable local SSH agent is configured for this Relmio process. Load your key locally and relaunch Relmio, or choose password authentication.";
    }).catch(() => { element("ssh-agent-status").textContent = "Local SSH agent capability could not be checked. Authentication is not verified."; });
    void readSshIdentity(token, { allowModelOnly: true }).then((identity) => {
      if (!shouldApplyConnectionStatus()) return;
      element("ssh-session").textContent = `Connected as ${identity.username}@${identity.host}:${identity.port}, ${identity.authentication}, ${identity.privilege}, UID ${identity.loginUid} → ${identity.effectiveUid}. ${identity.scope === "local-model-only" ? "Model-only session; OAuth bridge, Assistant, SuperGrok and Claude require a root reconnect." : "Verified root VPS session."}`;
      element("ssh-disconnect").hidden = false;
    }).catch((error) => {
      if (!shouldApplyConnectionStatus()) return;
      element("ssh-session").textContent = error.message === "Connect to the VPS first." ? "No authenticated VPS session." : error.message;
    });
  }
  return {
    sync,
    request(expectedFingerprint) {
      const agent = useAgent();
      const request = {
        host: element("host").value, port: Number(element("port").value), username: element("username").value,
        expectedFingerprint, useAgent: agent, privilege: allowSudo ? element("ssh-privilege").value : "root",
        ...(agent ? {} : { password: element("password").value }),
      };
      element("password").value = "";
      return request;
    },
  };
}

// The server form asks one thing at a time: the address, whether it is the right server, then the
// login. The page's own controls decide what is ready; this shows only that part. Enter in the
// address field continues instead of submitting a form that is not ready yet.
export function bindSshStages({ formId, scanId, trustId, connectId }) {
  const [form, scan, trust, connect, box] = [formId, scanId, trustId, connectId, "fingerprint-box"].map(element);
  const stage = () => connect.hasAttribute("data-retry") ? "retry"
    : trust.checked ? "login" : box.hidden ? "address" : "identity";
  const render = () => {
    form.dataset.sshStage = stage();
    scan.hidden = stage() !== "address";
    connect.hidden = !scan.hidden;
  };
  const observer = new MutationObserver(render);
  observer.observe(box, { attributes: true, attributeFilter: ["hidden"] });
  observer.observe(connect, { attributes: true, attributeFilter: ["data-retry"] });
  trust.addEventListener("change", render);
  // Browsers submit nothing on Enter while the form's submit button is disabled.
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || stage() !== "address" || !event.target.matches("input")) return;
    event.preventDefault();
    scan.click();
  });
  render();
}

function icon(name, size = "sm") {
  const node = make("span", `rm-icon rm-icon--${name} rm-icon--${size}`);
  node.setAttribute("aria-hidden", "true");
  return node;
}

// A small copy button. It copies the exact value and announces it through the
// page's polite status line, so focus stays on the button.
function copyButton(what, value, announce) {
  const button = make("button", "rm-icon-button rm-icon-button--sm");
  button.type = "button";
  button.setAttribute("aria-label", `Copy ${what.toLowerCase()}`);
  button.setAttribute("title", `Copy ${what.toLowerCase()}`);
  button.append(icon("copy"));
  button.addEventListener("click", () => copyExact(button, value(), announce, what));
  return button;
}

function copyExact(button, value, announce, what) {
  if (!value) return;
  Promise.resolve().then(() => navigator.clipboard.writeText(value)).then(() => {
    flashCopied(button);
    announce(`${what} copied.`);
  }, () => announce(`Copy failed. Select the ${what.toLowerCase()} and copy it.`));
}

const list = (value) => (Array.isArray(value) ? value : []);
const shortText = (value) => (typeof value === "string" && value.trim() && value.length <= 240 ? value : null);
// Wizard routes a next step may open, with the words for the link.
const ROUTE_LINKS = Object.freeze({
  "/local": "Set up on this computer",
  "/local-model-vps": "Open the Local model setup",
  "/hosting": "Open Hosting options",
});
// Outside guides a next step may link to. Only the code table sets these.
const OUTSIDE_LINKS = Object.freeze({
  "https://docs.docker.com/engine/install/": "Docker's install guide",
  "https://docs.n8n.io/deploy/host-n8n/install-options/install-using-docker-compose.md": "n8n's Docker Compose guide",
});

// A finding from the server, or a known code alone, as plain values for a page:
// the sentence, the next step, and an optional command, wizard route or link.
// Text that is not a short string falls back to the code table. Outside links
// come from the table only, and routes only from the wizard's own list.
export function connectStep(item) {
  const code = typeof item === "string" ? item : item?.code;
  if (typeof code !== "string" || !Object.hasOwn(CONNECT_CODES, code)) return null;
  const entry = CONNECT_CODES[code];
  const next = item && typeof item === "object" && item.next && typeof item.next === "object" ? item.next : {};
  return {
    code, level: entry.level, title: entry.help,
    kind: NEXT_KINDS.includes(next.kind) ? next.kind : entry.next.kind,
    text: shortText(item?.text) ?? entry.say,
    next: shortText(next.text) ?? entry.next.text,
    command: shortText(next.command) ?? entry.next.command ?? null,
    href: [next.href, entry.next.href].find((value) => typeof value === "string" && Object.hasOwn(ROUTE_LINKS, value)) ?? null,
    link: entry.next.link ?? null,
  };
}

function findingsFor(findings, flow) {
  return list(findings).filter((item) => typeof item?.code === "string" && Object.hasOwn(CONNECT_CODES, item.code) &&
    (!Array.isArray(item.flows) || item.flows.length === 0 || item.flows.includes(flow)));
}
const levelOf = (item) => CONNECT_CODES[item.code].level;
const automatic = (item) => item.next?.kind === "auto";

// The finding a page leads with for one flow: the first failure, else the first warning.
export function topFinding(findings, flow) {
  const mine = findingsFor(findings, flow);
  return mine.find((item) => levelOf(item) === "fail") ?? mine.find((item) => levelOf(item) === "warn") ?? null;
}

// The n8n step for one flow: the failure that stops this setup, the warning to
// show with its next step, and why Relmio picked a container or network.
export function connectView(findings, flow) {
  const mine = findingsFor(findings, flow);
  const picked = mine.filter(automatic);
  return {
    fail: mine.find((item) => levelOf(item) === "fail") ?? null,
    warn: mine.find((item) => levelOf(item) === "warn" && !automatic(item)) ?? null,
    auto: picked[0] ?? null,
    reasons: picked.map((item) => connectStep(item).text),
  };
}

// A finding that stops the setup, as an error for the page's error box and
// Help: the finding's sentence and code, with the finding kept for its next step.
export function findingError(item) {
  const step = connectStep(item);
  return Object.assign(new Error(step.text), { code: step.code, finding: item });
}

// The n8n container Relmio recommends, else the first one listed.
export function recommendedContainer(containers) {
  return (list(containers).find((item) => item?.recommended === true) ?? list(containers)[0])?.name;
}

// Fills a [data-connect-next] slot: what to do next, a command with a copy
// button, and a wizard route, an outside guide or Help. Under a page error the
// error already says what happened, so `withText` leaves the sentence out. An
// empty item hides the slot. All text goes in with textContent.
export function renderNextStep(slot, item, { token = null, announce = () => {}, withText = true, help = false } = {}) {
  if (!slot) return;
  const step = item ? connectStep(item) : null;
  slot.replaceChildren();
  slot.hidden = !step;
  if (!step) return;
  slot.append(make("p", "", withText ? `${step.text} ${step.next}` : step.next));
  if (step.command) {
    const row = make("p", "rm-cluster");
    row.append(make("code", "", step.command), copyButton("Command", () => step.command, announce));
    slot.append(row);
  }
  const actions = [];
  if (step.href) {
    const link = make("a", "rm-link rm-link--standalone", ROUTE_LINKS[step.href]);
    bindWizardNavigation(link, step.href, token);
    actions.push(link);
  }
  if (step.link) {
    const link = make("a", "rm-link rm-link--standalone", OUTSIDE_LINKS[step.link] ?? "Read the guide");
    Object.assign(link, { href: step.link, target: "_blank", rel: "noopener noreferrer" });
    link.append(icon("external", "xs"), make("span", "rm-visually-hidden", " (opens in a new tab)"));
    actions.push(link);
  }
  if (help) {
    const button = make("button", "rm-button rm-button--sm rm-button--ghost", "Help with this");
    button.type = "button";
    button.addEventListener("click", () => globalThis.relmioGuide?.help?.());
    actions.push(button);
  }
  if (actions.length) {
    const row = make("p", "rm-cluster");
    row.append(...actions);
    slot.append(row);
  }
}

function queueFact(topology, findings, network) {
  if (!topology || typeof topology !== "object") return null;
  if (topology.mode === "regular") return "single";
  if (topology.mode !== "queue" || list(findings).some((item) => item?.code === "n8n_queue_unverified")) return "queue-unknown";
  if (topology.workers?.found === 0) return "queue-remote";
  return network && !list(topology.sharedNetworks).includes(network) ? "queue-split" : "queue-ok";
}

// The n8n step after discovery and the network probe: the reason line for an
// automatic pick, the top warning with its next step, and the guide's facts.
// It returns the failure that stops this setup, for the page's error box.
export function showConnectFindings({ discovery = null, networks = null, network = null, flow, token = null, announce,
  reasonId = "connect-reason", nextId = "connect-next" }) {
  const findings = findingsFor([...list(networks?.findings), ...list(discovery?.findings)], flow);
  const view = connectView(findings, flow);
  const reason = element(reasonId);
  if (reason) {
    const main = discovery?.containers?.find(item => item.recommended && item.roleHint === "main")?.name;
    const pick = networks?.recommended;
    const topology = networks?.probe?.topology;
    const shared = topology?.mode === "queue" && topology.workers?.found > 0 && topology.sharedNetworks?.includes(pick);
    const why = shared ? "shared by n8n and its workers" : "attached to n8n";
    reason.textContent = pick ? `Suggested: ${main ? `${main} (main n8n), ` : ""}${pick} (${why}).` : view.reasons.join(" ");
    reason.hidden = !reason.textContent;
  }
  const slot = element(nextId);
  renderNextStep(slot, view.warn, { token, announce, help: true });
  const more = findings.filter(item => !automatic(item) && item !== view.warn && item !== view.fail)
    .sort((a, b) => Number(levelOf(b) === "fail") - Number(levelOf(a) === "fail"));
  if (slot && more.length) {
    const details = make("details", "rm-disclosure rm-disclosure--compact");
    details.append(make("summary", "Other server findings"));
    for (const item of more) {
      const body = make("div", "rm-disclosure__body");
      renderNextStep(body, item, { token, announce });
      details.append(body);
    }
    slot.hidden = false;
    slot.append(details);
  }
  const probe = networks?.probe?.schema === 1 ? networks.probe : null;
  publishConnectFacts({
    connect: (view.warn ?? view.auto)?.code ?? null,
    platform: discovery?.platform?.id ?? null,
    n8nLine: probe?.n8n?.line ?? null,
    queue: probe ? queueFact(probe.topology, networks.findings, network) : null,
  });
  return view.fail;
}

// Clears the n8n step's findings and facts when its selection goes away.
export function clearConnectFindings({ reasonId = "connect-reason", nextId = "connect-next" } = {}) {
  const reason = element(reasonId);
  if (reason) reason.hidden = true;
  renderNextStep(element(nextId), null);
  publishConnectFacts({ connect: null, platform: null, n8nLine: null, queue: null });
}

const SHA256_VALUE = /^SHA256:([A-Za-z0-9+/]{43})$/u;

const MAX_FINGERPRINT_PASTE = 2048;

// Compares what someone pasted from their host with the fingerprint Relmio
// read, on this computer only. It finds every SHA256 value in a multi-line
// paste, and a lone value with or without spaces in it. Results: match,
// mismatch, md5 (an older format), unreadable (no SHA256 value), toolong or
// empty. Longer text is refused whole: clipping it could cut a longer token
// down to one that matches.
export function compareFingerprint(pasted, scanned) {
  const text = typeof pasted === "string" ? pasted : "";
  if (text.length > MAX_FINGERPRINT_PASTE) return "toolong";
  if (!text.trim()) return "empty";
  const values = [...text.matchAll(/SHA256:([A-Za-z0-9+/]{43})(?![A-Za-z0-9+/])/gu)].map(([, value]) => value);
  const lone = /^(?:SHA256:)?([A-Za-z0-9+/]{43})=?$/u.exec(text.replace(/\s+/gu, ""))?.[1];
  if (lone) values.push(lone);
  if (values.length) return values.includes(SHA256_VALUE.exec(scanned ?? "")?.[1]) ? "match" : "mismatch";
  // ssh-keygen -E md5 prints the older format after "MD5:".
  return /(?:^|[^0-9a-f:]|MD5:)(?:[0-9a-f]{2}:){15}[0-9a-f]{2}(?![0-9a-f:])/iu.test(text) ? "md5" : "unreadable";
}

// The fingerprint in groups of four after SHA256:, for comparing by eye. The
// groups joined together are the exact value.
export function groupFingerprint(value) {
  const match = SHA256_VALUE.exec(value ?? "");
  return match ? ["SHA256:", ...match[1].match(/.{1,4}/gu)] : [value ?? ""];
}

const FINGERPRINT_RESULTS = {
  match: ["success", "This matches the server Relmio reached. Tick the box to confirm."],
  mismatch: ["danger", "No match. A server has one fingerprint per key type, so paste every line your provider shows. If none matches, stop."],
  md5: ["warning", "This is an older MD5 fingerprint. Relmio shows SHA256."],
  unreadable: ["warning", "This text has no SHA256 fingerprint. Paste the lines that start with SHA256."],
  toolong: ["warning", "Paste at most 2,048 characters: only the lines that start with SHA256."],
};

// The fingerprint step's helper. Pages keep writing the value Relmio read as
// plain text into valueId; the helper shows it in groups, copies it and the
// console command exactly, compares a pasted value from the host on this
// computer, and draws the fingerprint figure the first time "Where do I find
// it?" opens. It never reads or changes the confirmation checkbox, and each
// new value clears the paste.
export function bindFingerprintHelper({ valueId = "fingerprint-value", inputId = "fingerprint-trusted",
  statusId = "fingerprint-compare-status", copyId = "fingerprint-copy",
  commandId = "fingerprint-command", commandCopyId = "fingerprint-command-copy", announce = () => {} } = {}) {
  const value = element(valueId);
  const input = element(inputId);
  const status = element(statusId);
  let shown = null;
  function compare() {
    const [tone, text] = FINGERPRINT_RESULTS[compareFingerprint(input.value, shown)] ?? [];
    status.replaceChildren();
    status.hidden = !text;
    if (!text) return;
    status.dataset.tone = tone;
    const dot = make("span", "rm-status__dot rm-fade-in-fast");
    dot.setAttribute("aria-hidden", "true");
    status.append(dot, make("span", "rm-fade-in-fast", text));
  }
  // Every write by the page is a new scan, even of the same server, so the
  // paste and its result start over. The groups are this helper's own change,
  // so their mutation records are dropped.
  function refresh() {
    shown = value.textContent;
    input.value = "";
    compare();
    const groups = groupFingerprint(shown);
    if (groups.length < 2) return;
    value.replaceChildren(...groups.map((group) => make("span", "", group)));
    observer.takeRecords();
  }
  input.addEventListener("input", compare);
  element(copyId)?.addEventListener("click", (event) => copyExact(event.currentTarget, shown, announce, "Fingerprint"));
  element(commandCopyId)?.addEventListener("click", (event) =>
    copyExact(event.currentTarget, element(commandId)?.textContent, announce, "Command"));
  bindFigureDisclosures();
  const observer = new MutationObserver(refresh);
  observer.observe(value, { childList: true, characterData: true, subtree: true });
  refresh();
}

const READINESS_WORDS = { ok: "Usually ready", check: "Check", todo: "To do", blocker: "Blocked" };

export function supportsServerHosting() {
  return HOSTING_PROVIDERS.some(({ id, kind }) => id === element("hosting-provider")?.value && kind === "managed-vm");
}

// The hosting product select and what this setup needs from that host, before
// the password: a one-line summary under the select and a checklist in a
// closed disclosure. Choosing a product changes only this guidance; it never
// fills or changes the sign-in name, method or permissions.
export function bindHostingReadiness({ selectId = "hosting-provider", summaryId = "hosting-summary",
  cardId = "hosting-readiness", flow, token = null, announce = () => {}, onChange = () => {} }) {
  const select = element(selectId);
  const choices = [...HOSTING_PROVIDERS.filter(({ kind }) => kind === "managed-vm"), { id: "other", label: "Not a Linux server" }];
  select.replaceChildren(...choices.map(({ id, label }) => {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    return option;
  }));
  // Hostinger KVM VPS is the tested VPS route, so it starts selected.
  select.value = "hostinger";
  bindWizardNavigation(element("hosting-guide-link"), "/hosting", token);
  if (flow === "chatgpt") bindWizardNavigation(element("hosting-local-link"), "/local", token);
  function render() {
    let view = null;
    try { view = connectReadiness(select.value, flow); } catch { /* An unknown product gets no checklist. */ }
    element("hosting-alternative").hidden = supportsServerHosting();
    publishConnectFacts({ hosting: view ? select.value : null });
    const summary = element(summaryId);
    if (summary) summary.textContent = select.value === "other" ? "Choose another setup below." : view?.summary ?? "Unknown hosting product.";
    const card = element(cardId);
    const body = card?.querySelector?.(".rm-disclosure__body");
    if (!body) return;
    if (view?.items.some(({ state }) => state === "blocker")) card.dataset.level = "fail";
    else delete card.dataset.level;
    card.hidden = !view;
    const region = make("div", "rm-disclosure__region");
    region.setAttribute("role", "region");
    region.setAttribute("aria-label", "What this server needs");
    region.setAttribute("tabindex", "0");
    const items = make("ul", "rm-disclosure__list");
    for (const item of view?.items ?? []) {
      const row = make("li", "", ` ${item.text}`);
      row.prepend(make("strong", "", `${READINESS_WORDS[item.state]}:`));
      if (item.command) {
        const command = make("span", "rm-cluster");
        command.append(make("code", "", item.command), copyButton("Command", () => item.command, announce));
        row.append(command);
      }
      items.append(row);
    }
    if (items.children.length) region.append(items);
    if (view?.alternative) {
      const line = make("p", "", `${view.alternative.text} `);
      const link = make("a", "rm-link", ROUTE_LINKS[view.alternative.href] ?? view.alternative.text);
      bindWizardNavigation(link, view.alternative.href, token);
      line.append(link);
      region.append(line);
    }
    body.replaceChildren(region);
  }
  select.addEventListener("change", () => { render(); onChange(); });
  render();
}
