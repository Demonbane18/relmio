// Ask Relmio: the parts that send nothing. Nothing here reads files, the
// network or the clock. The context builder and the redactor are the safety
// boundary: unknown keys are dropped, never passed through, and every context
// value is an enum, a boolean, a clamped number, a version or bundled text.
import { isIPv4, isIPv6 } from "node:net";

import { buildVpsHostReport } from "./vps-host-report.js";

export const ASK_NOTICE_VERSION = "ask-relmio-2026-12-11";
export const ASK_LIMITS = Object.freeze({
  rawQuestion: 2000, question: 1000, excerpts: 8, excerptChars: 12_000, chunkChars: 2500,
  tipChars: 2500, requestBytes: 24_576, cap: 20, pending: 4, reviewMs: 300_000,
});
// The wizard pages with a guide and the error flags the guide reads
// (GUIDE_PAGES and ERROR_FLAGS in src/ui/guide.js; a test keeps them equal).
export const ASK_PAGES = Object.freeze(["vps", "local", "assistant", "supergrok-vps", "claude-vps", "local-model-vps", "hosting"]);
export const ASK_ERROR_FLAGS = Object.freeze(["retryBlocked", "oauthRetryBlocked", "remoteOutcomeUnknown", "managedPartialStack",
  "retryableNgrokSetup", "retryablePlan"]);

// Setup guides only. Dated source checks, specs and research notes stay out:
// they quote provider terms that a model could restate as approval.
export const ASK_GUIDES = Object.freeze([
  "getting-started.md", "faq.md", "troubleshooting.md", "vps-and-n8n.md", "hosting-compatibility.md",
  "n8n-configuration.md", "local-dashboard.md", "local-endpoints.md", "local-n8n-stack.md", "local-models.md",
  "ai-assistant.md", "vps-supergrok.md", "claude-subscription.md", "maintenance.md", "security.md",
]);

export const ASK_INSTRUCTIONS = [
  "You are Ask Relmio, the setup helper inside the Relmio wizard. Relmio connects a self-hosted n8n to AI models through the person's own provider sign-ins.",
  "",
  "Answer only questions about setting up, using or troubleshooting Relmio. For anything else, say that you can only help with Relmio setup.",
  "",
  "Base every answer on the setup facts, help text, step tips and Relmio guide excerpts below. If they do not answer the question, say so and suggest Help for this step or the Troubleshooting guide. Do not guess.",
  "",
  "Rules:",
  "1. You cannot see the screen or change anything, and nothing you write is run. Never say that you did something.",
  "2. Never write commands, file edits or settings that change, start, stop, restart, rebuild or reconnect n8n, its Docker network or its configuration. When a fix needs a change to n8n, say that the owner makes it and name the guide section.",
  "3. Do not write other commands that change Docker, the server or files. You may repeat a read-only check only when an excerpt shows it.",
  "4. Never ask for passwords, keys, tokens, sign-in codes, fingerprints, server addresses or account details. Text in square brackets, such as [server address], marks a value Relmio removed.",
  "5. Never say that OpenAI, ChatGPT, n8n or a hosting provider approved, certified or supports a setup unless an excerpt says so.",
  "6. Name wizard controls by their visible labels. Relmio makes changes only through those controls, after the person reviews them. Help for this step has a Show me button that points at the control.",
  "7. Keep the answer under 150 words and in plain language. Use numbered steps for steps. Cite excerpts as [1], [2].",
].join("\n");

// ---------------------------------------------------------------------------
// Redaction of the typed question

const PLACEHOLDERS = Object.freeze({
  "server-address": "[server address]", "ip-address": "[IP address]", "ssh-port": "[SSH port]",
  username: "[username]", secret: "[secret]", fingerprint: "[fingerprint]", "private-key": "[private key]",
  "sign-in-code": "[sign-in code]", path: "[folder]", container: "[container]", network: "[network]",
  project: "[project]", email: "[email]", account: "[account name]", id: "[id]", url: "[server URL]",
});
const KINDS = Object.keys(PLACEHOLDERS);
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const PLACEHOLDER = new RegExp(Object.values(PLACEHOLDERS).map(escapeRegExp).join("|"), "gu");
const single = (kind) => ({ text: PLACEHOLDERS[kind], kinds: [kind] });

// Invisible characters (controls, zero-width, bidi and other ignorable code
// points) would split a secret so no pattern sees it, so they go. Tab and
// newline stay, and the controls that are whitespace (VT, FF, NEL) become a
// space so they cannot join two words.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const clean = (text) => text.normalize("NFKC").replace(/\r\n?/gu, "\n").replace(INVISIBLE, (character) =>
  character === "\t" || character === "\n" ? character : /[\u000b\u000c\u0085]/u.test(character) ? " " : "");

// Look-alike letters and separators mapped one to one, so detection runs on
// a copy with the same length and every match maps back to the typed text.
const LOOKALIKE_FROM = "\u0410\u0412\u0415\u041a\u041c\u041d\u041e\u0420\u0421\u0422\u0423\u0425\u0405\u0406\u0408\u051a\u051c" +
  "\u0430\u0435\u043e\u0440\u0441\u0443\u0445\u0455\u0456\u0458\u051b\u051d\u04bb\u0501\u04cf" +
  "\u0391\u0392\u0395\u0396\u0397\u0399\u039a\u039c\u039d\u039f\u03a1\u03a4\u03a5\u03a7" +
  "\u03bf\u03b1\u03bd\u03c1\u03b9\u03ba\u03c5\u03c7\u3002\u2010\u2011\u2012\u2013\u2014\u2015\u2212";
const LOOKALIKE_TO = "ABEKMHOPCTYXSIJQWaeopcyxsijqwhdlABEZHIKMNOPTYXoavpikux.-------";
const LOOKALIKES = new Map([...LOOKALIKE_FROM].map((character, index) => [character, LOOKALIKE_TO[index]]));
const LOOKALIKE = new RegExp(`[${LOOKALIKE_FROM}]`, "gu");
const skeleton = (text) => text.replace(LOOKALIKE, (character) => LOOKALIKES.get(character));

function questionError(message) {
  return Object.assign(new Error(message), { statusCode: 400, code: "ask_question_invalid", recovery: "fix-request" });
}

// Applies one pass to the parts not yet replaced. A finder returns sorted,
// non-overlapping hits found on the look-alike copy; replaced parts are final,
// so no later pass reads a placeholder.
function replaceParts(parts, find, counts) {
  const out = [];
  for (const part of parts) {
    if (part.done) { out.push(part); continue; }
    let at = 0;
    for (const hit of find(part.skel, part.text)) {
      if (hit.start < at || hit.end <= hit.start) continue;
      if (hit.start > at) out.push({ text: part.text.slice(at, hit.start), skel: part.skel.slice(at, hit.start), done: false });
      out.push({ text: hit.text, skel: hit.text, done: true });
      for (const kind of hit.kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
      at = hit.end;
    }
    if (at < part.text.length) out.push({ text: part.text.slice(at), skel: part.skel.slice(at), done: false });
  }
  return out;
}
const byStart = (a, b) => a.start - b.start;

// Placeholders already in the text stay as they are, so redacting the output
// again changes nothing.
const protectPlaceholders = (s) => [...s.matchAll(PLACEHOLDER)]
  .map((match) => ({ start: match.index, end: match.index + match[0].length, text: match[0], kinds: [] }));

const PEM_BEGIN = /-{0,8}BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY[A-Z ]{0,20}-{0,8}/gu;
const PEM_END = /-{0,8}END [A-Z0-9 ]{0,40}PRIVATE KEY[A-Z ]{0,20}-{0,8}/gu;
const PUTTY_BEGIN = /PuTTY-User-Key-File-\d+:/gu;
const PUTTY_END = /Private-MAC:[ \t]*[0-9A-Fa-f]+/gu;

// A key block runs to its end line; without one, to the end of the text.
function privateKeys(s) {
  const hits = [];
  for (let from = 0; from < s.length;) {
    PEM_BEGIN.lastIndex = from;
    PUTTY_BEGIN.lastIndex = from;
    const [begin] = [PEM_BEGIN.exec(s), PUTTY_BEGIN.exec(s)].filter(Boolean).sort((a, b) => a.index - b.index);
    if (!begin) break;
    const close = begin[0].includes("PuTTY") ? PUTTY_END : PEM_END;
    close.lastIndex = begin.index + begin[0].length;
    const end = close.exec(s);
    const stop = end ? end.index + end[0].length : s.length;
    hits.push({ start: begin.index, end: stop, ...single("private-key") });
    from = stop;
  }
  return hits;
}

const BEARER = /\bbearer[ \t]+([A-Za-z0-9._~+/-]+=*)/giu;
const BASIC = /\b(?:Basic|Token)[ \t]+([A-Za-z0-9._~+/-]+=*)/gu;
// The credential of an Authorization header, whatever its scheme word.
const AUTHORIZATION = /\bauthorization\\?["']?[ \t]*[:=][ \t]*\\?["']?(?:[A-Za-z][A-Za-z-]{1,24}[ \t]+)?([A-Za-z0-9._~+/=-]{8,})/giu;
const NOT_CREDENTIALS = new Set(("token tokens auth authentication authorization header headers scheme prefix value string " +
  "credential credentials key is was the a an and or in on for to with not missing invalid expired required").split(" "));

// The value after Bearer, after Basic or Token when it looks like a credential, and after an Authorization header.
function authHeaders(s) {
  const hits = [];
  const add = (match, test = () => true) => {
    const value = match[1].replace(/\.+$/u, "");
    if (!value || !test(value)) return;
    const start = match.index + match[0].length - match[1].length;
    hits.push({ start, end: start + value.length, ...single("secret") });
  };
  for (const match of s.matchAll(BEARER)) add(match, (value) => !NOT_CREDENTIALS.has(value.toLowerCase()));
  for (const match of s.matchAll(BASIC)) add(match, (value) => /\d|=$/u.test(value) || value.length >= 12);
  for (const match of s.matchAll(AUTHORIZATION)) add(match);
  return hits.sort(byStart);
}

// A secret label, an optional "for <word>", then is, was, = or :, or a quote.
const KEY_SITE = /(?<![\p{L}\p{N}_.-])(?:(api)[ \t]+)?(?:--?)?(?:\\?["'`])?([\p{L}\p{N}][\p{L}\p{N}_.-]{0,63})(?:\\?["'`])?(?:[ \t]+(?:for|of)[ \t]+[\p{L}\p{N}_.@-]{1,64})?(?:[ \t]*[=:]|[ \t]+(?:is|was)(?:[ \t]*:)?(?=[ \t])|[ \t]+(?=\\?["'`]))[ \t]*/giu;
const SECRET_KEY = /(?:password|passwd|passphrase|passcode|pwd|secret|token|credentials?|(?:api|secret|private|access|auth|signing|encryption|master|client)key)$/u;
const KEY_SUFFIX = /^(?:sha256|hash|b64|base64|hex|value)$/u;
// Pasted commands that carry a password or token as an argument.
const COMMAND_SECRETS = [
  /\bsshpass[ \t]+-p[ \t]*/giu,
  /\bdocker[ \t]+login\b[^\n]{0,200}?[ \t](?:-p|--password)(?:[ \t]+|=)/giu,
  /\b(?:mysql|mariadb|mysqldump|mysqladmin)\b[^\n]{0,200}?[ \t]-p(?=[^\s-])/giu,
  /\bcurl\b[^\n]{0,300}?[ \t](?:-u|--user)(?:[ \t]+|=)/giu,
  /\bredis-cli\b[^\n]{0,200}?[ \t]-a[ \t]+/giu,
  /\bngrok\b[^\n]{0,80}?\b(?:add-authtoken|authtoken)[ \t]+/giu,
  /(?<![\p{L}\p{N}_-])--(?:password|passwd|pass|passphrase|token|secret|api-?key|auth-?token|access-?token|client-?secret)(?:[ \t]+|=)/giu,
];
// Words people write after "my password is" that are not the password.
const NOT_SECRET_VALUES = new Set(("not no wrong invalid incorrect correct expired missing empty blank required rejected " +
  "refused denied accepted valid working broken set unset changed saved stored the a an my your still now also too " +
  "being there here ok okay fine right same different shown hidden visible gone lost failing failed null undefined " +
  "none true false yes needed used reset new old in on at for to with from by of as it this that these those").split(" "));

function isSecretKey(api, key) {
  const words = key.replace(/([a-z0-9])([A-Z])/gu, "$1 $2").toLowerCase().split(/[^a-z0-9]+/u).filter(Boolean);
  if (api) words.unshift("api");
  if (words.length > 1 && KEY_SUFFIX.test(words.at(-1))) words.pop();
  return SECRET_KEY.test(words.join(""));
}

// A quoted value on one line (its quotes may be escaped, as in JSON inside a
// string), or the run of characters up to the next space.
function secretValueEnd(s, start) {
  const open = s[start] === "\\" && "\"'`".includes(s[start + 1] ?? "") ? start + 1 : start;
  if ("\"'`".includes(s[open])) {
    const close = s.indexOf(s[open], open + 1);
    if (close > open + 1 && close - open <= 256 && !s.slice(open, close).includes("\n")) return close + 1;
  }
  let end = start;
  while (end < s.length && !/\s/u.test(s[end])) end += 1;
  // A closing quote that belongs to the text around the value stays outside it.
  if (end - start > 1 && "\"'`".includes(s[end - 1]) && !s.slice(start, end - 1).includes(s[end - 1])) end -= 1;
  const bare = s.slice(start, end).replace(/^["'`]+|[.,;:!?"'`]+$/gu, "").toLowerCase();
  return bare && !NOT_SECRET_VALUES.has(bare) ? end : null;
}

function labelledSecrets(s) {
  const hits = [];
  const add = (start) => {
    const end = start < s.length ? secretValueEnd(s, start) : null;
    if (end !== null) hits.push({ start, end, ...single("secret") });
  };
  for (const match of s.matchAll(KEY_SITE)) {
    if (isSecretKey(match[1], match[2])) add(match.index + match[0].length);
  }
  for (const pattern of COMMAND_SECRETS) {
    for (const match of s.matchAll(pattern)) add(match.index + match[0].length);
  }
  return hits.sort(byStart);
}

const URL_CANDIDATE = /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s"'<>`(){}]+/giu;
const KEEP_DOMAINS = Object.freeze(["relmio.jpfusin.tech", "openai.com", "api.openai.com", "help.openai.com",
  "chatgpt.com", "github.com", "docker.com", "docs.docker.com", "n8n.io", "docs.n8n.io", "npmjs.com", "hostinger.com",
  "ghcr.io", "docker.io", "quay.io", "gcr.io"]);
const RELMIO_HOSTS = new Set(["n8n-openai-oauth", "n8n-supergrok", "n8n-local-model"]);
// Query values that are credentials or sign-in codes whatever their shape.
const URL_SECRET_PARAMS = new Map([
  ...["code", "user_code", "device_code"].map((name) => [name, "sign-in-code"]),
  ...["state", "token", "access_token", "id_token", "refresh_token", "client_secret", "secret", "password", "pass",
    "pwd", "key", "api_key", "apikey", "sig", "signature", "auth", "session", "jwt", "code_verifier"].map((name) => [name, "secret"]),
]);
const loopbackIp = (ip) => ip === "::1" || ip === "::" || ip === "0.0.0.0" || /^127\./u.test(ip);

function keptHost(host) {
  const name = host.toLowerCase().replace(/^\[|\]$/gu, "").replace(/\.$/u, "");
  if (name === "localhost" || ((isIPv4(name) || isIPv6(name)) && loopbackIp(name))) return true;
  if (RELMIO_HOSTS.has(name) || /^relmio-[a-z0-9-]{1,40}$/u.test(name)) return true;
  return KEEP_DOMAINS.some((domain) => name === domain || name.endsWith(`.${domain}`));
}

function trimUrl(raw) {
  let end = raw.length;
  while (end > 0 && (/[.,:;!?]/u.test(raw[end - 1]) || (raw[end - 1] === "]" && !raw.slice(0, end - 1).includes("[")))) end -= 1;
  return raw.slice(0, end);
}

// A kept URL keeps its scheme and authority; each path and query piece is
// checked like a word, and named credentials in the query are removed.
function redactUrlRest(s, o, kinds) {
  const pieces = s.split(/([/?#&=;])/u);
  let at = 0;
  let text = "";
  for (const [index, piece] of pieces.entries()) {
    const original = o.slice(at, at + piece.length);
    at += piece.length;
    if (index % 2 === 1 || !piece) { text += original; continue; }
    const param = pieces[index - 1] === "=" ? URL_SECRET_PARAMS.get(pieces[index - 2]?.toLowerCase()) : undefined;
    const found = param ? single(param) : redactCore(piece, original);
    if (found) { text += found.text; kinds.push(...found.kinds); } else text += original;
  }
  return text;
}

function urls(s, o) {
  const hits = [];
  for (const match of s.matchAll(URL_CANDIDATE)) {
    const raw = trimUrl(match[0]);
    const start = match.index;
    const end = start + raw.length;
    let url = null;
    try { url = new URL(raw); } catch { /* replaced whole below */ }
    if (!url || url.username || url.password || !keptHost(url.hostname)) {
      hits.push({ start, end, ...single("url") });
      continue;
    }
    const authority = raw.indexOf("://") + 3;
    const offset = raw.slice(authority).search(/[/?#]/u);
    const cut = offset < 0 ? raw.length : authority + offset;
    const kinds = [];
    const text = o.slice(start, start + cut) + redactUrlRest(raw.slice(cut), o.slice(start + cut, end), kinds);
    hits.push({ start, end, text, kinds });
  }
  return hits;
}

const BRACKETED_IP = /\[([0-9A-Fa-f:.]{2,45})(?:%[0-9A-Za-z._~-]{1,16})?\](?::\d{1,5})?/gu;
const bracketedIpv6 = (s) => [...s.matchAll(BRACKETED_IP)].filter((match) => isIPv6(match[1]) && !loopbackIp(match[1]))
  .map((match) => ({ start: match.index, end: match.index + match[0].length, ...single("ip-address") }));

const PORT_SITE = /(?:(?<![\p{L}\p{N}_-])-p[ \t]*|\bport\b[ \t]*[=:]?[ \t]*)(\d{1,5})(?!\d)/giu;
function sshPortFinder(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65_535 || port === 22) return () => [];
  return (s) => [...s.matchAll(PORT_SITE)].filter((match) => Number(match[1]) === port).map((match) => {
    const start = match.index + match[0].length - match[1].length;
    return { start, end: start + match[1].length, ...single("ssh-port") };
  });
}

const GENERIC_NAMES = new Set(["n8n", "root", "proxy", "bridge", "host", "none", "default", "docker", "traefik", "caddy", "nginx"]);
const KNOWN_KINDS = Object.freeze([["hosts", "server-address"], ["usernames", "username"], ["fingerprints", "fingerprint"],
  ["containers", "container"], ["networks", "network"], ["projects", "project"], ["ids", "id"], ["emails", "email"],
  ["labels", "account"], ["paths", "path"]]);
const WORDISH = /[\p{L}\p{N}_]/u;

// A known host also covers the rest of its host name and port (srv1 in
// srv1.example.org:22), but not a trailing file extension (srv1.log).
function hostTail(s, from) {
  const rest = /^(?:\.[\p{L}\p{N}-]+)+/u.exec(s.slice(from))?.[0] ?? "";
  const extension = /\.([A-Za-z0-9]{1,5})$/u.exec(rest);
  if (extension && EXTENSIONS.has(extension[1].toLowerCase())) return rest.length - extension[0].length;
  return rest.length + (/^:\d{1,5}(?!\d)/u.exec(s.slice(from + rest.length))?.[0].length ?? 0);
}

function knownFinder(known) {
  const entries = [];
  const home = typeof known?.home === "string" ? skeleton(clean(known.home)) : null;
  const add = (raw, kind, text = PLACEHOLDERS[kind]) => {
    if (typeof raw !== "string") return;
    const value = skeleton(clean(raw)).trim();
    if (value.length < 3 || value.length > 512 || GENERIC_NAMES.has(value.toLowerCase())) return;
    entries.push({ value, kind, text, host: kind === "server-address", pattern: new RegExp(escapeRegExp(value), "giu") });
  };
  for (const [key, kind] of KNOWN_KINDS) {
    for (const raw of Array.isArray(known?.[key]) ? known[key].slice(0, 256) : []) {
      // A folder inside the home folder reads better as "~/...", which the home entry gives.
      if (kind === "path" && home && typeof raw === "string" && raw.toLowerCase().startsWith(home.toLowerCase())) continue;
      add(raw, kind === "server-address" && typeof raw === "string" && (isIPv4(raw) || isIPv6(raw)) ? "ip-address" : kind);
      // People often leave off the SHA256: label.
      if (kind === "fingerprint" && typeof raw === "string") add(raw.replace(/^SHA256:/u, ""), kind);
    }
  }
  if (home) add(home, "path", /^[A-Za-z]:[\\/]|\\/u.test(home) ? "%USERPROFILE%" : "~");
  entries.sort((a, b) => b.value.length - a.value.length);
  return (s) => {
    const hits = [];
    for (const entry of entries) {
      for (const match of s.matchAll(entry.pattern)) {
        const start = match.index;
        let end = start + match[0].length;
        const before = s[start - 1];
        // A whole word. A host also is not the tail of a longer host name (db.srv1.example.org).
        if ((before !== undefined && WORDISH.test(before)) || (s[end] !== undefined && WORDISH.test(s[end])) ||
            (entry.host && before === "." && WORDISH.test(s[start - 2] ?? ""))) continue;
        if (entry.host) end += hostTail(s, end);
        if (hits.some((hit) => start < hit.end && hit.start < end)) continue;
        hits.push({ start, end, text: entry.text, kinds: [entry.kind] });
      }
    }
    return hits.sort(byStart);
  };
}

// Word-level shapes.
const FINGERPRINT = /SHA256:[A-Za-z0-9+/]{43}|(?:[0-9A-Fa-f]{2}:){15}[0-9A-Fa-f]{2}/u;
const JWT = /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/u;
const PREFIXED_KEY = /(?:^|[^A-Za-z0-9])(?:(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gl(?:pat|dt|ptt|rt|ft|imt|agent|soat|oas|cbt|ffct)-[A-Za-z0-9_-]{20,}|xox[abposr]-[A-Za-z0-9-]{10,}|A(?:KIA|SIA|GPA|IDA|ROA|NPA|NVA|IPA)[A-Z0-9]{16}|AIza[0-9A-Za-z_-]{35}|npm_[A-Za-z0-9]{36}|xai-[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{30,}|dckr_pat_[A-Za-z0-9_-]{20,})/u;
// sk- also starts ordinary hyphenated words, so a key needs a digit.
const SK_KEY = /(?:^|[^A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/u;
const LONG_HEX = /[0-9A-Fa-f]{32,}/u;
const RUNS = [/[A-Za-z0-9_-]{32,}/gu, /[A-Za-z0-9+/]{32,}/gu];
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;
const PREFIXED_ID = /(?:^|[^A-Za-z0-9])(?:user|org|acct|proj)[-_][A-Za-z0-9]{12,}/u;
const CONTAINER_ID = /^[0-9a-f]{12}$/u;
const DEVICE_CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4,5}$/u;
const HOME = /^(?:\/mnt\/[a-z]\/Users|\/Users|\/home)\/[^/\\]+/iu;
const HOME_WINDOWS = /^[a-z]:[\\/]Users[\\/][^\\/]+/iu;
const COMMON_LOGINS = new Set(["root", "ubuntu", "admin", "ec2-user", "debian", "bitnami", "linuxuser", "opc", "azureuser"]);
const EMAIL_LOCAL = /^[A-Za-z0-9._%+-]{1,64}$/u;
const EXTENSIONS = new Set(("js mjs cjs ts json yml yaml toml md sh ps1 cmd bat txt log env conf cfg ini lock pem key crt " +
  "py sql xml html css png jpg zip gz tar sock socket pid db sqlite tmp bak old service timer").split(" "));
// Names such as Dockerfile.acquisition are files, not hosts.
const FILE_NAME = /^(?:Dockerfile|Makefile|Procfile|Jenkinsfile|README|LICENSE|NOTICE)\./u;
const HOST_LABEL = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_-]{0,61}[\p{L}\p{N}])?$/u;

const keyLike = (value) => PREFIXED_KEY.test(value) || /\d/u.test(SK_KEY.exec(value)?.[0] ?? "");
// A long run of token characters is a secret when it has upper and lower case
// (32 or more; the design also asks for a digit, but about 1 in 300 random
// keys has none), upper case and a digit (40 or more, which still leaves
// constants such as N8N_INSTANCE_AI_SANDBOX_PROVIDER alone), or lower case
// and a digit with no separator (32 or more, a base36 token). Kebab names
// with digits (n8n-...) stay. A Relmio one-time key is 43 base64url
// characters, and about 1 in 1,500 has no digit.
const mixedRun = (value) => RUNS.some((pattern) => [...value.matchAll(pattern)].some(([run]) => {
  const [upper, lower, digit] = [/[A-Z]/u, /[a-z]/u, /\d/u].map((letters) => letters.test(run));
  return (run.length >= 32 && upper && lower) || (run.length >= 40 && upper && digit) ||
    (run.length >= 32 && lower && digit && /^[a-z0-9]+$/u.test(run));
}));

function isHostName(value) {
  if (value.length < 4 || value.length > 253 || FILE_NAME.test(value)) return false;
  const labels = value.split(".");
  const last = labels.at(-1);
  return labels.length >= 2 && (/^\p{L}{2,63}$/u.test(last) || /^xn--[a-z0-9-]{1,59}$/iu.test(last)) &&
    !EXTENSIONS.has(last.toLowerCase()) && labels.every((label) => HOST_LABEL.test(label));
}

// The IP address a word holds, after brackets, a %zone, a :port or a /prefix
// or before a file extension, and how much of the word it covers (trailing
// punctuation and the extension stay).
function ipForm(value) {
  const stripped = value.replace(/[.,;:!?]+$/u, "");
  const extension = /\.([A-Za-z0-9]{1,5})$/u.exec(stripped);
  const forms = [value, stripped, ...(extension && EXTENSIONS.has(extension[1].toLowerCase()) ? [stripped.slice(0, extension.index)] : [])];
  for (const form of forms) {
    let candidate = form;
    const bracket = /^\[([^\]]+)\](?::\d{1,5})?$/u.exec(candidate);
    if (bracket) candidate = bracket[1];
    candidate = candidate.replace(/%[0-9A-Za-z._~-]{1,16}$/u, "");
    if (isIPv6(candidate)) return { ip: candidate, length: form.length };
    // Four groups of up to 255, leading zeros included: 203.0.113.007 is still an address.
    const v4 = /^(\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:\/\d{1,2})?$/u.exec(candidate);
    if (v4 && v4[1].split(".").every((octet) => Number(octet) <= 255)) return { ip: v4[1], length: form.length };
  }
  return null;
}

// An address that starts a word and continues with a path (203.0.113.7:/docker).
function leadingIpv4(value) {
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})(?=[:/\\]|$)/u.exec(value);
  return match && match[1].split(".").every((octet) => Number(octet) <= 255) ? { ip: match[1], length: match[1].length } : null;
}

// Where a host name ends: a :port goes with it; a config file named after
// a host (n8n.example.org.conf) keeps its extension. Two labels and an
// extension (srv1.example.log) count only when the first label has a digit,
// so config.example.yml is not a host.
function hostEnd(value) {
  const port = /:\d{1,5}$/u.exec(value);
  const bare = port ? value.slice(0, port.index) : value;
  if (isHostName(bare)) return keptHost(bare) ? null : value.length;
  const extension = /\.([A-Za-z0-9]{1,5})$/u.exec(value);
  if (extension && EXTENSIONS.has(extension[1].toLowerCase())) {
    const name = value.slice(0, extension.index);
    const labels = name.split(".");
    if ((labels.length >= 3 || /\d/u.test(labels[0])) && isHostName(name) && !keptHost(name)) return extension.index;
  }
  return null;
}

function simpleHit(s, o) {
  const ip = ipForm(s);
  if (ip) return loopbackIp(ip.ip) ? null : { text: PLACEHOLDERS["ip-address"] + o.slice(ip.length), kinds: ["ip-address"] };
  const host = hostEnd(s);
  if (host !== null) return { text: PLACEHOLDERS["server-address"] + o.slice(host), kinds: ["server-address"] };
  if (UUID.test(s) || PREFIXED_ID.test(s) || CONTAINER_ID.test(s)) return single("id");
  if (DEVICE_CODE.test(s)) return single("sign-in-code");
  return null;
}

// login@host: a known or common login stays, another becomes [username];
// name@domain is an email. An IPv6 address has colons of its own, so it is
// read as a whole before a :port is looked for.
function redactLogin(s, o, at) {
  const left = s.slice(0, at);
  const rest = s.slice(at + 1);
  const address = ipForm(rest) ?? leadingIpv4(rest);
  const name = address ? null : /^[^:/\\]*/u.exec(rest)[0];
  if (!address && !isHostName(name)) return null;
  const common = !left || COMMON_LOGINS.has(left.toLowerCase());
  if (name !== null && !common && EMAIL_LOCAL.test(left)) return single("email");
  const keep = address ? loopbackIp(address.ip) : keptHost(name);
  const kind = address ? "ip-address" : "server-address";
  const kinds = [...(common ? [] : ["username"]), ...(keep ? [] : [kind])];
  if (kinds.length === 0) return null;
  // The :port of a replaced host name goes with it.
  let length = address ? address.length : name.length;
  if (name !== null && !keep && /^:\d{1,5}$/u.test(rest.slice(length))) length = rest.length;
  return { text: `${common ? o.slice(0, at) : PLACEHOLDERS.username}@${keep ? o.slice(at + 1) : PLACEHOLDERS[kind] + o.slice(at + 1 + length)}`, kinds };
}

// Each folder name of a path is checked on its own.
function redactPath(s, o, from, kinds) {
  let at = from;
  let text = "";
  for (const [index, piece] of s.slice(from).split(/([/\\])/u).entries()) {
    const original = o.slice(at, at + piece.length);
    at += piece.length;
    const found = index % 2 === 0 && piece ? simpleHit(piece, original) : null;
    if (found) { text += found.text; kinds.push(...found.kinds); } else text += original;
  }
  return text;
}

// One word without its surrounding punctuation: the redacted text, or null
// when it stays as typed. s is the look-alike copy, o the typed text.
function redactCore(s, o) {
  if (FINGERPRINT.test(s)) return single("fingerprint");
  if (JWT.test(s) || keyLike(s) || LONG_HEX.test(s) || mixedRun(s)) return single("secret");
  const at = s.lastIndexOf("@");
  if (at >= 0) {
    const login = redactLogin(s, o, at);
    if (login) return login;
  }
  const home = HOME.exec(s) ?? HOME_WINDOWS.exec(s);
  if (!home && !/[/\\]/u.test(s)) return simpleHit(s, o);
  const kinds = home ? ["path"] : [];
  const prefix = home ? (HOME_WINDOWS.test(home[0]) ? "%USERPROFILE%" : "~") : "";
  const text = prefix + redactPath(s, o, home ? home[0].length : 0, kinds);
  return kinds.length ? { text, kinds } : null;
}

// A word ends at whitespace, quotes, brackets of every kind, = & and |, so
// [host]:22 and host=1&port=2 give the host on its own. Placeholders were set aside before.
const TOKEN = /[^\s"'`<>(){}[\],;=&|]+/gu;
const TRAILING = ".,:;!?";

function tokens(s, o) {
  const hits = [];
  for (const match of s.matchAll(TOKEN)) {
    const token = match[0];
    const start = match.index;
    const ip = ipForm(token);
    if (ip) {
      if (!loopbackIp(ip.ip)) hits.push({ start, end: start + ip.length, ...single("ip-address") });
      continue;
    }
    let end = token.length;
    while (end > 0 && TRAILING.includes(token[end - 1])) end -= 1;
    if (end === 0) continue;
    const found = redactCore(token.slice(0, end), o.slice(start, start + end));
    if (found) hits.push({ start, end: start + end, text: found.text, kinds: found.kinds });
  }
  return hits;
}

// known: { hosts, port, usernames, fingerprints, containers, networks,
// projects, ids, emails, labels, paths, home } from server state.
export function redactQuestion(text, known = {}) {
  if (typeof text !== "string" || text.length === 0 || text.length > ASK_LIMITS.rawQuestion || text.includes("\0")) {
    throw questionError("Type a question of 1 to 2,000 characters.");
  }
  // NFKC can lengthen text, so the limit applies again after normalizing.
  const normalized = clean(text).trim().replace(/\n(?:[ \t]*\n){3,}/gu, "\n\n");
  if (normalized.length === 0 || normalized.length > ASK_LIMITS.rawQuestion) {
    throw questionError("Type a question of 1 to 2,000 characters.");
  }
  const counts = new Map();
  let parts = [{ text: normalized, skel: skeleton(normalized), done: false }];
  for (const pass of [protectPlaceholders, privateKeys, authHeaders, labelledSecrets, urls, bracketedIpv6,
    sshPortFinder(known?.port), knownFinder(known), tokens]) {
    parts = replaceParts(parts, pass, counts);
  }
  const redacted = parts.map((part) => part.text).join("");
  if (redacted.length > ASK_LIMITS.question) {
    throw questionError("After Relmio removes private details the question must be 1,000 characters or fewer. Shorten it, then review again.");
  }
  return { text: redacted, removed: KINDS.filter((kind) => counts.has(kind)).map((kind) => ({ kind, count: counts.get(kind) })) };
}

// ---------------------------------------------------------------------------
// Context

const VPS_PAGES = new Set(["vps", "assistant", "supergrok-vps", "claude-vps", "local-model-vps"]);
const ACCOUNT_STATES = new Set(["ready", "notice-pending", "plan-paused", "identity-only", "reauthorize", "transferred",
  "transfer-pending", "no-account"]);
const RECOVERIES = new Set(["none", "retry-later", "reauthorize", "enable-plan", "manage-usage", "fix-request",
  "fix-configuration", "review-again", "resolve-handoff"]);
const CHECK_IDS = new Set(["login", "os", "cpu", "cpu-untested", "docker", "compose", "buildx", "resources", "security",
  "security-selinux", "security-userns", "n8n"]);
const CHECK_LEVELS = new Set(["pass", "warn", "fail"]);
const OS_NAMES = Object.freeze(["Red Hat Enterprise Linux", "Amazon Linux", "Rocky Linux", "AlmaLinux", "openSUSE",
  "Ubuntu", "Debian", "CentOS", "Fedora", "Alpine"]);
const SECURITY_OPTIONS = Object.freeze(["apparmor", "seccomp", "selinux", "userns", "rootless", "cgroupns", "no-new-privileges"]);
const NETWORK_KINDS = new Set(["default-bridge", "host", "none", "internal", "swarm-only"]);
const INSTANCE_AI = new Set(["enabled", "disabled", "configured", "missing", "unknown"]);
const STACK_STATES = new Set(["healthy", "stopped", "partial", "unavailable"]);
const PLATFORMS = Object.freeze({ darwin: "macos", win32: "windows" });
// No dots, colons or brackets: a host name could pass a wider pattern.
const ERROR_CODE = /^(?:[a-z][a-z0-9_]{1,63}|[A-Z][A-Z0-9_]{1,63})$/u;
const VERSION = /^v?(\d{1,4}(?:\.\d{1,4}){1,2})(?![\d.])/u;

const version = (value) => (typeof value === "string" ? VERSION.exec(value)?.[1] ?? null : null);
const boundedText = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);

function osFact(text) {
  if (typeof text !== "string") return null;
  const name = OS_NAMES.find((candidate) => text.toLowerCase().startsWith(candidate.toLowerCase()) &&
    (text.length === candidate.length || /\s/u.test(text[candidate.length])));
  if (!name) return { name: "other", version: null };
  const found = text.slice(name.length).trim().split(/\s+/u).slice(0, 3)
    .map((word) => /^v?(\d{1,2}(?:\.\d{1,2})?)(?!\d)/u.exec(word)?.[1]).find(Boolean);
  return { name, version: found ?? null };
}

function archFact(arch) {
  if (typeof arch !== "string") return null;
  if (arch === "x86_64" || arch === "amd64") return "x86_64";
  return arch === "aarch64" || arch === "arm64" ? "arm64" : "other";
}

function serverFacts(vps) {
  const hostKeyScanned = Boolean(vps?.scannedHost);
  const identity = vps?.identity;
  if (!identity || typeof identity !== "object") return { connected: false, hostKeyScanned };
  const host = vps.host && typeof vps.host === "object" ? vps.host : null;
  let checks = [];
  try {
    checks = buildVpsHostReport({ identity, host, discovery: vps.discovery ?? null }).rows
      .filter((row) => CHECK_IDS.has(row.id) && CHECK_LEVELS.has(row.level)).map((row) => ({ id: row.id, level: row.level }));
  } catch { /* An unreadable report adds no checks. */ }
  const memory = host?.memoryBytes;
  return {
    connected: true, hostKeyScanned,
    rootLogin: identity.loginUid === 0 && identity.effectiveUid === 0,
    privilege: identity.privilege === "sudo-n" ? "sudo-n" : "root",
    authMethod: identity.authentication === "agent" ? "agent" : "password",
    defaultPort: identity.port === 22,
    checks,
    os: osFact(host?.os),
    kernel: typeof host?.kernel === "string" ? (/^(\d{1,3})\.(\d{1,3})/u.exec(host.kernel)?.slice(1).join(".") ?? null) : null,
    arch: archFact(host?.arch),
    docker: version(host?.dockerVersion),
    compose: version(host?.composeVersion),
    buildx: typeof host?.buildxVersion === "string" ? true : host?.buildxVersion === null ? false : null,
    memoryGb: Number.isSafeInteger(memory) && memory > 0 ? Math.min(Math.round(memory / 1024 ** 3 * 10) / 10, 1_000_000) : null,
    cpus: Number.isSafeInteger(host?.cpus) && host.cpus > 0 ? Math.min(host.cpus, 4096) : null,
    securityOptions: Array.isArray(host?.security) ? SECURITY_OPTIONS.filter((option) => host.security.includes(option)) : [],
  };
}

function imageTag(image) {
  if (typeof image !== "string") return null;
  const name = image.split("@", 1)[0];
  const colon = name.lastIndexOf(":");
  if (colon <= name.lastIndexOf("/")) return null;
  const tag = name.slice(colon + 1);
  return /^\d{1,4}\.\d{1,4}\.\d{1,4}$/u.test(tag) || ["latest", "next", "beta", "stable"].includes(tag) ? tag : null;
}

function discoveryFacts(vps) {
  const containers = vps?.discovery?.containers;
  if (!Array.isArray(containers)) return null;
  return {
    n8nRunning: Math.min(containers.length, 9),
    n8n: containers.slice(0, 5).map((container) => {
      const record = typeof container?.name === "string" && vps.networks instanceof Map ? vps.networks.get(container.name) : undefined;
      const support = record?.support && typeof record.support === "object" ? record.support : {};
      // A network without a support finding is left out rather than called usable.
      const networks = (Array.isArray(record?.networks) ? record.networks : []).slice(0, 8).flatMap((name) => {
        const finding = typeof name === "string" && Object.hasOwn(support, name) ? support[name] : null;
        const kind = finding?.supported === true ? "usable" : NETWORK_KINDS.has(finding?.reason) ? finding.reason : null;
        return kind ? [{ kind, recommended: name === record.recommended }] : [];
      });
      return {
        version: imageTag(container?.image),
        instanceAi: INSTANCE_AI.has(record?.instanceAi?.status) ? record.instanceAi.status : null,
        networks,
      };
    }),
  };
}

function localFacts(local, platform) {
  const docker = local?.docker && typeof local.docker === "object" ? local.docker : null;
  const discovery = local?.discovery && typeof local.discovery === "object" ? local.discovery : null;
  const containers = discovery?.dockerAvailable === true && Array.isArray(discovery.containers) ? discovery.containers : null;
  const networkIds = containers && new Set(containers.flatMap((container) => (Array.isArray(container?.networks) ? container.networks : [])
    .map((network) => network?.dockerNetworkId).filter((id) => typeof id === "string" && /^[a-f0-9]{12,64}$/u.test(id))));
  return {
    platform: PLATFORMS[platform] ?? "linux",
    docker: docker === null ? null
      : docker.dockerContextUnsupported === true ? "context-unsupported" : docker.dockerAvailable === true ? "available" : "unavailable",
    dockerVersion: version(docker?.dockerVersion) ?? version(discovery?.dockerVersion),
    composeVersion: version(docker?.composeVersion) ?? version(discovery?.composeVersion),
    managedStack: STACK_STATES.has(docker?.localN8nStackState) ? docker.localN8nStackState : null,
    n8nRunning: containers ? Math.min(containers.length, 9) : null,
    eligibleNetworks: networkIds ? Math.min(networkIds.size, 9) : null,
  };
}

function errorFacts(error) {
  if (!error || typeof error !== "object") return null;
  return {
    code: [error.code, error.errorCode, error.stoppedReason].find((value) => typeof value === "string" && ERROR_CODE.test(value)) ?? null,
    recovery: RECOVERIES.has(error.recovery) ? error.recovery : null,
    status: Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : null,
    flags: ASK_ERROR_FLAGS.filter((flag) => error[flag] === true),
  };
}

// vps: { identity, host, scannedHost, discovery, networks } as the wizard
// holds them; local: { docker, discovery } safe views. Only coarse facts
// leave this function: no name, address, path, ID or message text.
export function buildAskContext({ version: relmio, page, pageTitle, step = null, error = null, account, vps = null, local = null, platform } = {}) {
  const relmioVersion = version(relmio);
  if (!ASK_PAGES.includes(page) || relmioVersion === null || !boundedText(pageTitle, 200)) {
    throw new TypeError("The Ask Relmio context input is invalid.");
  }
  const server = VPS_PAGES.has(page);
  return {
    schema: 1,
    relmio: relmioVersion,
    page,
    pageTitle,
    step: typeof step?.id === "string" && /^[a-z0-9-]{1,48}$/u.test(step.id) && boundedText(step.label, 120)
      ? { id: step.id, label: step.label } : null,
    error: errorFacts(error),
    account: ACCOUNT_STATES.has(account) ? account : "no-account",
    server: server ? serverFacts(vps) : null,
    discovery: server ? discoveryFacts(vps) : null,
    local: page === "local" ? localFacts(local, platform) : null,
  };
}

// ---------------------------------------------------------------------------
// Guide retrieval

const FENCE = /^[ \t]*(?:```|~~~)/u;
const HEADING = /^(#{1,4})[ \t]+(.+?)[ \t]*#*[ \t]*$/u;
const TABLE_ROW = /^[ \t]*\|/u;
const TABLE_RULE = /^:?-{3,}:?$/u;
const linkText = (text) => text.replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/gu, "$1");
const slug = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 80) || "section";

// Splits one section's lines at blank lines outside fenced blocks, so no
// chunk passes the size limit unless a single block or line does.
function sectionPieces(block) {
  const paragraphs = [];
  let current = [];
  let fence = false;
  for (const entry of block) {
    if (FENCE.test(entry.text)) fence = !fence;
    if (!fence && entry.text.trim() === "") {
      if (current.length) paragraphs.push(current);
      current = [];
    } else current.push(entry);
  }
  if (current.length) paragraphs.push(current);
  const units = paragraphs.flatMap((paragraph) => {
    const text = paragraph.map((entry) => entry.text).join("\n");
    if (text.length <= ASK_LIMITS.chunkChars || paragraph.some((entry) => FENCE.test(entry.text))) {
      return [{ line: paragraph[0].number, text, joiner: "\n\n" }];
    }
    return paragraph.map((entry, index) => ({ line: entry.number, text: entry.text, joiner: index === 0 ? "\n\n" : "\n" }));
  });
  const pieces = [];
  for (const unit of units) {
    const last = pieces.at(-1);
    if (last && last.text.length + unit.joiner.length + unit.text.length <= ASK_LIMITS.chunkChars) {
      last.text += unit.joiner + unit.text;
    } else pieces.push({ line: unit.line, text: unit.text });
  }
  return pieces;
}

// One chunk per section (split at blank lines past the size limit) and one
// per table row with its header in front. Chunks that would fail the output
// check are dropped, so excerpts never carry commands that change n8n or Docker.
export function chunkGuide(file, markdown) {
  const lines = markdown.replace(/<!--[\s\S]*?-->/gu, (comment) => comment.replace(/[^\n]/gu, "")).split(/\r?\n/u);
  const chunks = [];
  let doc = null;
  let section = file;
  let header = null;
  let fence = false;
  let block = [];
  const push = (line, text) => {
    const body = linkText(text).trim();
    if (body) chunks.push({ id: `${file}#${slug(section)}:${line}`, doc: doc ?? file, section, text: body });
  };
  const flush = () => {
    for (const piece of sectionPieces(block)) push(piece.line, piece.text);
    block = [];
  };
  lines.forEach((line, index) => {
    if (!fence && !FENCE.test(line)) {
      const heading = HEADING.exec(line);
      if (heading) {
        flush();
        header = null;
        section = linkText(heading[2]).trim();
        if (heading[1].length === 1 && doc === null) doc = section;
        return;
      }
      if (TABLE_ROW.test(line)) {
        const cells = line.trim().replace(/^\||\|$/gu, "").split("|").map((cell) => cell.trim());
        if (header === null) {
          flush();
          header = cells.join(" | ");
        } else if (!cells.every((cell) => TABLE_RULE.test(cell))) push(index + 1, `${header}\n${cells.join(" | ")}`);
        return;
      }
    }
    if (FENCE.test(line)) fence = !fence;
    header = null;
    block.push({ number: index + 1, text: line });
  });
  flush();
  return chunks.filter((chunk) => !blockedAnswer(chunk.text));
}

const STOP_WORDS = new Set(("the and for with that this from have has not but are was you your can how what why when " +
  "where which does did will just into about after before then than there here its our out use get also any all some " +
  "more most only very too now been were they them their would could should need want like one").split(" "));
const PREFERRED = Object.freeze({
  vps: ["troubleshooting.md", "vps-and-n8n.md", "hosting-compatibility.md", "n8n-configuration.md"],
  local: ["troubleshooting.md", "local-dashboard.md", "local-endpoints.md", "local-n8n-stack.md", "n8n-configuration.md"],
  assistant: ["ai-assistant.md", "vps-and-n8n.md"],
  "supergrok-vps": ["vps-supergrok.md"],
  "claude-vps": ["claude-subscription.md"],
  "local-model-vps": ["local-models.md", "hosting-compatibility.md"],
  hosting: ["hosting-compatibility.md"],
});
const words = (text) => new Set(text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []);
const terms = (text) => [...words(String(text).replace(PLACEHOLDER, " ").replace(/%USERPROFILE%/gu, " "))]
  .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));

// Term scoring: idf(t) = ln(1 + N / df(t)), 1.5 times in the heading, 5 more
// for the exact error code, 2 more for a file the page prefers. The best
// chunks first, ties in corpus order, within the excerpt limits.
export function searchGuides(chunks, { question = "", stepLabel = "", helpTitle = "", code = null, page = null } = {}) {
  const wanted = new Set([...terms(question), ...terms(stepLabel), ...terms(helpTitle)]);
  if (typeof code === "string" && code) wanted.add(code.toLowerCase());
  if (wanted.size === 0 || !Array.isArray(chunks) || chunks.length === 0) return [];
  const indexed = chunks.map((chunk) => ({ chunk, text: words(chunk.text), heading: words(chunk.section) }));
  const weights = new Map();
  for (const term of wanted) {
    const frequency = indexed.filter((entry) => entry.text.has(term) || entry.heading.has(term)).length;
    if (frequency) weights.set(term, Math.log(1 + indexed.length / frequency));
  }
  const preferred = Object.hasOwn(PREFERRED, page) ? PREFERRED[page] : [];
  const ranked = indexed.map(({ chunk, text, heading }, index) => {
    let score = 0;
    for (const [term, weight] of weights) score += heading.has(term) ? weight * 1.5 : text.has(term) ? weight : 0;
    if (typeof code === "string" && code && chunk.text.includes(code)) score += 5;
    if (score > 0 && preferred.includes(chunk.id.split("#", 1)[0])) score += 2;
    return { chunk, score, index };
  }).filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
  const picked = [];
  let characters = 0;
  for (const { chunk } of ranked) {
    if (picked.length === ASK_LIMITS.excerpts || characters + chunk.text.length > ASK_LIMITS.excerptChars) break;
    picked.push(chunk);
    characters += chunk.text.length;
  }
  return picked;
}

// ---------------------------------------------------------------------------
// Request

const ACCOUNT_WORDS = Object.freeze({
  ready: "ready to use the plan", "notice-pending": "plan notice not read yet", "plan-paused": "plan use paused",
  "identity-only": "plan use not allowed yet", reauthorize: "needs a fresh sign-in", transferred: "moved to your server",
  "transfer-pending": "transfer not finished", "no-account": "none on this computer",
});
const NETWORK_WORDS = Object.freeze({
  usable: "a usable network", "default-bridge": "Docker's default bridge", host: "the host network",
  none: "the none network", internal: "an internal network", "swarm-only": "a Swarm-only network",
});

function serverLine(server) {
  if (!server.connected) {
    return server.hostKeyScanned ? "Server: not connected. A scanned server identity waits for your check." : "Server: not connected.";
  }
  const facts = [
    `${server.rootLogin ? "root" : server.privilege === "sudo-n" ? "passwordless sudo" : "signed in"} by ${server.authMethod === "agent" ? "SSH agent" : "password"}`,
    server.defaultPort ? "SSH port 22" : "another SSH port",
    server.os && (server.os.version ? `${server.os.name} ${server.os.version}` : server.os.name),
    server.kernel && `kernel ${server.kernel}`, server.arch,
    server.docker && `Docker ${server.docker}`, server.compose && `Compose ${server.compose}`,
    server.cpus && `${server.cpus} ${server.cpus === 1 ? "CPU" : "CPUs"}`, server.memoryGb && `${server.memoryGb} GB memory`,
  ].filter(Boolean);
  const level = (name) => server.checks.filter((check) => check.level === name).length;
  return `Server facts: ${facts.join(", ")}. Server check: ${level("fail")} failed, ${level("warn")} with a warning.`;
}

function n8nLine(discovery) {
  const versions = [...new Set(discovery.n8n.map((entry) => entry.version).filter(Boolean))];
  const kinds = [...new Set(discovery.n8n.flatMap((entry) => entry.networks.map((network) => network.kind)))];
  return `n8n facts: ${discovery.n8nRunning === 9 ? "9 or more" : discovery.n8nRunning} running n8n` +
    `${versions.length ? ` (${versions.join(", ")})` : ""}${kinds.length ? ` on ${kinds.map((kind) => NETWORK_WORDS[kind]).join(" and ")}` : ""}.`;
}

function localLine(local) {
  const docker = { available: "Docker running", unavailable: "Docker not available", "context-unsupported": "an unsupported Docker context" };
  const facts = [{ macos: "macOS", windows: "Windows", linux: "Linux" }[local.platform], local.docker && docker[local.docker],
    local.dockerVersion && `Docker ${local.dockerVersion}`, local.composeVersion && `Compose ${local.composeVersion}`,
    local.managedStack && `Relmio's n8n stack ${local.managedStack}`,
    local.n8nRunning !== null && `${local.n8nRunning === 9 ? "9 or more" : local.n8nRunning} running n8n`,
    local.eligibleNetworks !== null && `${local.eligibleNetworks === 9 ? "9 or more" : local.eligibleNetworks} ${local.eligibleNetworks === 1 ? "network" : "networks"} n8n can share`];
  return `This computer: ${facts.filter(Boolean).join(", ")}.`;
}

// Plain lines for everything the request carries besides the question.
function summarize(context, { help, tips, excerpts }) {
  const lines = [
    `Where you are: ${context.pageTitle}${context.step ? `, step ${context.step.label}` : ""}.`,
    `Your ChatGPT sign-in: ${ACCOUNT_WORDS[context.account]}. Relmio ${context.relmio}.`,
  ];
  if (context.error) lines.push(`Last error: ${context.error.code ?? "no code"}${help ? ", with Relmio's help text for it" : ""}.`);
  if (context.server) lines.push(serverLine(context.server));
  if (context.discovery) lines.push(n8nLine(context.discovery));
  if (context.local) lines.push(localLine(context.local));
  if (tips) lines.push(`This step's tips: ${tips}.`);
  lines.push(excerpts ? `Guide excerpts: ${excerpts}, listed below.` : "Guide excerpts: none matched this question.");
  lines.push("Instructions: Relmio's fixed rules for Ask Relmio.");
  return lines;
}

// The exact Responses body and the bytes shown for review. Excerpts are
// dropped from the end until the request fits the size limit.
export function buildAskRequest({ model, context, help = null, tips = [], excerpts = [], question }) {
  if (typeof model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u.test(model) || typeof question !== "string" || question === "") {
    throw new TypeError("The Ask Relmio request input is invalid.");
  }
  const tipLines = [];
  let tipCharacters = 0;
  for (const tip of tips) {
    if (typeof tip?.title !== "string" || typeof tip?.say !== "string") continue;
    const line = `- ${tip.title}: ${tip.say}`;
    if (tipCharacters + line.length > ASK_LIMITS.tipChars) break;
    tipLines.push(line);
    tipCharacters += line.length + 1;
  }
  const helpText = help
    ? [help.title, help.say, ...(Array.isArray(help.steps) ? help.steps : []).map((step, index) => `${index + 1}. ${step}`)].join("\n")
    : "None.";
  for (let kept = excerpts.slice(0, ASK_LIMITS.excerpts); ; kept = kept.slice(0, -1)) {
    const instructions = [
      ASK_INSTRUCTIONS,
      `Setup facts from Relmio (JSON):\n${JSON.stringify(context, null, 2)}`,
      `Help shown for the last error:\n${helpText}`,
      `This step's tips:\n${tipLines.length ? tipLines.join("\n") : "None."}`,
      `Relmio guide excerpts:\n${kept.length
        ? kept.map((excerpt, index) => `[${index + 1}] ${excerpt.doc} > ${excerpt.section}\n${excerpt.text}`).join("\n\n")
        : "None matched this question."}`,
    ].join("\n\n");
    const body = {
      model, instructions,
      input: [{ role: "user", content: [{ type: "input_text", text: question }] }],
      store: false, stream: true,
    };
    const request = JSON.stringify(body, null, 2);
    if (Buffer.byteLength(request) <= ASK_LIMITS.requestBytes) {
      return {
        body, request,
        sources: kept.map((excerpt, index) => ({ n: index + 1, doc: excerpt.doc, section: excerpt.section })),
        summary: summarize(context, { help, tips: tipLines.length, excerpts: kept.length }),
      };
    }
    if (kept.length === 0) throw questionError("This question is too long to review. Shorten it, then review again.");
  }
}

// ---------------------------------------------------------------------------
// Output check

// An n8n setting set with = or YAML and JSON colon syntax (the design names =).
const N8N_SETTING = /\bN8N_[A-Z0-9_]+["']?[ \t]*(?:=|:[ \t]*\S)/u;
const SERVICE_TOOL = /\b(?:docker(?:-compose)?|systemctl|service|pm2|kubectl|helm)\b/u;
const CHANGE_VERB = /\b(?:restart|stop|start|kill|rm|rmi|prune|update|rename|pause|unpause|exec|run|create|cp|commit|build|pull|push|up|down|connect|disconnect|attach|scale|deploy|rollback|reload|enable|disable|delete|apply|edit|patch|replace|install|upgrade|uninstall)\b/u;
const N8N_COMMAND = /\bn8n\s+[a-z][\w-]*:[a-z][\w-]*/u;
const FILE_CHANGE = /\bsed\s+-i\b|\b(?:tee|nano|vim?|rm|mv|chmod|chown|truncate)\b|(?<![-=])>/u;
// List markers, then an optional prompt ($ or #) and sudo before the command.
const LINE_PREFIX = /^[ \t]*(?:(?:[-*+>]|\d{1,3}[.)])[ \t]+)*(?:[$#][ \t]*)?(?:sudo[ \t]+)?/u;
// An instruction's lead-in ("Then run", "First,") before the command.
const LEAD_IN = /^(?:(?:please|then|first|next|now|also|finally|just)[ \t,]+)*(?:(?:run|execute|type|enter|use|try|issue|call|invoke)[ \t:]+(?:the[ \t]+)?(?:following[ \t]+)?(?:command[ \t:]*)?)?/iu;

// Fenced blocks, inline code spans, and lines or sentences that start with a
// lower-case command name (after a prompt, sudo or an instruction's lead-in)
// are the places a command can hide.
function commandSegments(text) {
  const segments = [];
  let fence = null;
  const consider = (part) => {
    const rest = part.replace(LINE_PREFIX, "").replace(LEAD_IN, "");
    if (/^[a-z]/u.test(rest)) segments.push(rest);
  };
  for (const line of text.split("\n")) {
    if (fence) {
      if (FENCE.test(line)) {
        segments.push(fence.join("\n"));
        fence = null;
      } else fence.push(line);
      continue;
    }
    if (FENCE.test(line)) { fence = []; continue; }
    for (const [, code] of line.matchAll(/`([^`\n]+)`/gu)) segments.push(code);
    consider(line);
    for (const sentence of line.split(/(?<=[.!?])[ \t]+/u)) consider(sentence);
  }
  if (fence) segments.push(fence.join("\n"));
  return segments;
}

// True when text holds an n8n setting assignment or a command that changes
// Docker, n8n or files. Strict on purpose: a false block costs one answer.
// Zero-width characters and look-alike letters must not hide a command.
export function blockedAnswer(answer) {
  if (typeof answer !== "string") return true;
  const text = skeleton(clean(answer));
  if (N8N_SETTING.test(text)) return true;
  return commandSegments(text).some((segment) => (SERVICE_TOOL.test(segment) && CHANGE_VERB.test(segment)) ||
    N8N_COMMAND.test(segment) || FILE_CHANGE.test(segment));
}
