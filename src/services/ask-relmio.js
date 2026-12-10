// Ask Relmio review service. It builds the exact request a later send would
// post and shows it for review. This build has no send path: the service takes
// no fetch, no token lease and no catalog read. Memory only; nothing is written
// to disk and questions are not logged.
import { randomBytes as cryptoRandomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

import {
  ASK_ERROR_FLAGS, ASK_GUIDES, ASK_LIMITS, ASK_NOTICE_VERSION, ASK_PAGES, buildAskContext, buildAskRequest, chunkGuide,
  redactQuestion, searchGuides,
} from "../domain/ask-relmio.js";
import { lookupError } from "../ui/guide.js";
import { GUIDE as assistantGuide } from "../ui/guide/content-assistant.js";
import { GUIDE as claudeVpsGuide } from "../ui/guide/content-claude-vps.js";
import { GUIDE as hostingGuide } from "../ui/guide/content-hosting.js";
import { GUIDE as localModelVpsGuide } from "../ui/guide/content-local-model-vps.js";
import { GUIDE as localGuide } from "../ui/guide/content-local.js";
import { GUIDE as supergrokVpsGuide } from "../ui/guide/content-supergrok-vps.js";
import { GUIDE as vpsGuide } from "../ui/guide/content-vps.js";
import { GUIDE_ERRORS } from "../ui/guide/errors.js";
import { accountUiState } from "../ui/siwc-controls.js";

// Status reports this stable reason until a later slice adds sending.
const SEND_UNAVAILABLE = "not-in-this-build";

const GUIDES = Object.freeze({
  vps: vpsGuide, local: localGuide, assistant: assistantGuide, "supergrok-vps": supergrokVpsGuide,
  "claude-vps": claudeVpsGuide, "local-model-vps": localModelVpsGuide, hosting: hostingGuide,
});
const BODY_KEYS = "error,model,page,question,step";
const ERROR_KEYS = new Set(["code", "errorCode", "stoppedReason", "recovery", "param", "status", "marked", ...ASK_ERROR_FLAGS]);
const MODEL = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u;
const STEP = /^[a-z0-9-]{1,48}$/u;
// accountUiState names mapped to the reasons Ask reports.
const ACCOUNT_REASONS = Object.freeze({
  new: "no-account", "host-unavailable": "no-account", "signed-out": "reauthorize", reauthorize: "reauthorize",
  "handoff-pending": "transfer-pending", transferred: "transferred", "identity-only": "identity-only",
  "plan-paused": "plan-paused", "plan-active": "ready",
});
const UNAVAILABLE_RECOVERY = Object.freeze({
  "identity-only": "enable-plan", "plan-paused": "enable-plan", reauthorize: "reauthorize", transferred: "review-again",
});

function invalidRequest() {
  return Object.assign(new Error("The Ask Relmio request is invalid."), { statusCode: 400 });
}

function parseError(error) {
  if (error === null) return null;
  if (!error || typeof error !== "object" || Array.isArray(error)) throw invalidRequest();
  const parsed = {};
  for (const [key, value] of Object.entries(error)) {
    const valid = !ERROR_KEYS.has(key) ? false
      : key === "status" ? Number.isInteger(value)
        : key === "marked" || ASK_ERROR_FLAGS.includes(key) ? typeof value === "boolean"
          : typeof value === "string" && value.length <= 128;
    if (!valid) throw invalidRequest();
    parsed[key] = value;
  }
  return parsed;
}

// Exact keys and types. The question's length rules live in redactQuestion.
function parseInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).sort().join() !== BODY_KEYS) {
    throw invalidRequest();
  }
  const { question, page, step, error, model } = body;
  if (typeof question !== "string" || !ASK_PAGES.includes(page) || (step !== null && (typeof step !== "string" ||
      !STEP.test(step))) || typeof model !== "string" || !MODEL.test(model)) throw invalidRequest();
  return { question, page, step, error: parseError(error), model };
}

function accountReason(account) {
  const reason = ACCOUNT_REASONS[accountUiState(account)] ?? "no-account";
  return reason === "ready" && account.needsPlanWelcome === true ? "notice-pending" : reason;
}

const strings = (values) => values.filter((value) => typeof value === "string");
const list = (value) => (Array.isArray(value) ? value : []);

// Values Relmio holds that must not leave in the typed question.
function knownValues({ account, registrations, vps, home, paths }, notes) {
  const identity = vps?.identity;
  const scanned = vps?.scannedHost;
  const containers = list(vps?.discovery?.containers);
  const localContainers = list(notes.discovery?.containers);
  const networkRecords = vps?.networks instanceof Map ? [...vps.networks.values()] : [];
  return {
    hosts: strings([identity?.host, scanned?.host]),
    port: identity?.port ?? scanned?.port ?? null,
    usernames: strings([identity?.username]),
    fingerprints: strings([identity?.fingerprint, scanned?.fingerprint]),
    containers: strings([...containers.map((item) => item?.name), ...localContainers.map((item) => item.containerName)]),
    projects: strings(containers.map((item) => item?.composeProject)),
    networks: strings([...networkRecords.flatMap((record) => list(record?.networks)),
      ...localContainers.flatMap((item) => item.networks.map((network) => network.networkName))]),
    ids: strings(list(registrations).flatMap((item) => [item?.registrationId, item?.generation])),
    emails: strings([account?.email]),
    labels: strings([account?.label]),
    home: typeof home === "string" ? home : null,
    paths: strings(list(paths)),
  };
}

// Only the fields the context and the redactor read are kept from local views.
function localNote(view, kind) {
  if (!view || typeof view !== "object" || view.previewMode === true) return null;
  const text = (value) => (typeof value === "string" && value.length <= 128 ? value : undefined);
  if (kind === "docker") {
    return { dockerAvailable: view.dockerAvailable === true, dockerContextUnsupported: view.dockerContextUnsupported === true,
      dockerVersion: text(view.dockerVersion), composeVersion: text(view.composeVersion), localN8nStackState: text(view.localN8nStackState) };
  }
  return {
    dockerAvailable: view.dockerAvailable === true, dockerVersion: text(view.dockerVersion), composeVersion: text(view.composeVersion),
    containers: list(view.containers).slice(0, 32).map((container) => ({
      containerName: text(container?.containerName),
      networks: list(container?.networks).slice(0, 32).map((network) => ({
        dockerNetworkId: text(network?.dockerNetworkId), networkName: text(network?.networkName),
      })),
    })),
  };
}

export function createAskRelmioService({
  version,
  guidesRoot = new URL("../../docs/", import.meta.url),
  now = Date.now,
  randomBytes = cryptoRandomBytes,
  platform = process.platform,
} = {}) {
  const reviews = new Map();
  const notes = { docker: null, discovery: null };
  let index = null;

  // Read once, on the first review, and kept for the life of the process.
  function guideIndex() {
    index ??= Promise.all(ASK_GUIDES.map(async (file) => chunkGuide(file, await readFile(new URL(file, guidesRoot), "utf8"))))
      .then((chunks) => chunks.flat())
      .catch(() => {
        index = null;
        throw Object.assign(new Error("Relmio could not read its guides."), { statusCode: 500 });
      });
    return index;
  }

  function purge() {
    const time = now();
    for (const [id, review] of reviews) if (review.expiresAtMs <= time) reviews.delete(id);
  }

  // facts: { account, preview, busy } from the wizard. No email, label or ID is returned.
  function status({ account = null, preview = false, busy = false } = {}) {
    const reason = busy ? "busy" : preview ? "preview" : accountReason(account);
    return {
      reason, canReview: reason === "ready" || reason === "preview", canSend: false, sendReason: SEND_UNAVAILABLE,
      enabled: false, noticeVersion: ASK_NOTICE_VERSION, used: 0, cap: ASK_LIMITS.cap, inFlight: false,
    };
  }

  // Bounded local work: validate, redact, build the context, pick excerpts and
  // keep the exact request under a single-use review ID for five minutes.
  async function prepare(body, facts = {}) {
    const input = parseInput(body);
    const view = status(facts);
    if (!view.canReview) {
      throw Object.assign(new Error("Ask Relmio cannot review a question for this account now."),
        { statusCode: 409, code: "ask_unavailable", recovery: UNAVAILABLE_RECOVERY[view.reason] ?? "none" });
    }
    const question = redactQuestion(input.question, knownValues(facts, notes));
    const guide = GUIDES[input.page];
    const chapter = input.step === null ? null : guide.chapters.find((entry) => entry.id === input.step) ?? null;
    const help = input.error ? lookupError(GUIDE_ERRORS, input.error) : null;
    const context = buildAskContext({
      version, page: input.page, pageTitle: guide.title, step: chapter && { id: chapter.id, label: chapter.label },
      error: input.error, account: accountReason(facts.account ?? null), vps: facts.vps ?? null, local: notes, platform,
    });
    const excerpts = searchGuides(await guideIndex(), {
      question: question.text, stepLabel: chapter?.label ?? "", helpTitle: help?.title ?? "",
      code: context.error?.code ?? null, page: input.page,
    });
    const model = facts.preview === true ? "preview" : input.model;
    const built = buildAskRequest({ model, context, help, tips: chapter?.tips ?? [], excerpts, question: question.text });

    purge();
    while (reviews.size >= ASK_LIMITS.pending) reviews.delete(reviews.keys().next().value);
    const bytes = Buffer.from(randomBytes(16));
    if (bytes.length !== 16) throw new Error("The review could not be prepared.");
    const askId = bytes.toString("base64url");
    const expiresAtMs = now() + ASK_LIMITS.reviewMs;
    reviews.set(askId, { expiresAtMs, request: built.request, sources: built.sources,
      registrationId: typeof facts.account?.registrationId === "string" ? facts.account.registrationId : null });
    return {
      askId, expiresAt: new Date(expiresAtMs).toISOString(), model, question: question.text, removed: question.removed,
      summary: built.summary, sources: built.sources, request: built.request, requestBytes: Buffer.byteLength(built.request),
    };
  }

  // Forgets pending reviews. Nothing is in flight and no consent exists in this build.
  function reset() {
    reviews.clear();
    return { forgotten: true };
  }

  // The last safe views from the local Docker status and n8n discovery routes.
  function noteLocal({ docker, discovery } = {}) {
    if (docker !== undefined) notes.docker = localNote(docker, "docker") ?? notes.docker;
    if (discovery !== undefined) notes.discovery = localNote(discovery, "discovery") ?? notes.discovery;
  }

  // Reviews still waiting for a send; the later send slice consumes them.
  function pending() {
    purge();
    return reviews.size;
  }

  return { status, prepare, reset, noteLocal, pending };
}
