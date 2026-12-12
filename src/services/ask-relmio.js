// Only the bundled guide index and bounded wizard observations survive a call.
import { readFile } from "node:fs/promises";

import { ASK_GUIDES, buildAskContext, buildAskPrompt, chunkGuide, redactQuestion, searchGuides } from "../domain/ask-relmio.js";
import { ERROR_FLAGS, errorInfo, lookupError } from "../ui/guide.js";
import { GUIDE as assistantGuide } from "../ui/guide/content-assistant.js";
import { GUIDE as claudeVpsGuide } from "../ui/guide/content-claude-vps.js";
import { GUIDE as hostingGuide } from "../ui/guide/content-hosting.js";
import { GUIDE as localModelVpsGuide } from "../ui/guide/content-local-model-vps.js";
import { GUIDE as localGuide } from "../ui/guide/content-local.js";
import { GUIDE as supergrokVpsGuide } from "../ui/guide/content-supergrok-vps.js";
import { GUIDE as vpsGuide } from "../ui/guide/content-vps.js";
import { GUIDE_ERRORS } from "../ui/guide/errors.js";

const GUIDES = Object.freeze({
  vps: vpsGuide, local: localGuide, assistant: assistantGuide, "supergrok-vps": supergrokVpsGuide,
  "claude-vps": claudeVpsGuide, "local-model-vps": localModelVpsGuide, hosting: hostingGuide,
});
const BODY_KEYS = ["question", "page", "step", "error"];

function invalidRequest() {
  return Object.assign(new Error("The setup question is invalid."), { statusCode: 400 });
}

function parseError(error) {
  if (error === null) return null;
  if (!error || typeof error !== "object" || Array.isArray(error)) throw invalidRequest();
  const info = errorInfo(error);
  if (error.marked === true) info.marked = true;
  if (Object.keys(error).some((key) => !Object.hasOwn(info, key))) throw invalidRequest();
  return info;
}

function parseInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== BODY_KEYS.length ||
      !BODY_KEYS.every((key) => Object.hasOwn(body, key))) throw invalidRequest();
  const { question, page, step } = body;
  if (typeof question !== "string" || typeof page !== "string" || !Object.hasOwn(GUIDES, page)) throw invalidRequest();
  const guide = GUIDES[page];
  const chapter = step === null ? null : guide.chapters.find((entry) => entry.id === step);
  if (chapter === undefined) throw invalidRequest();
  const error = parseError(body.error);
  const help = lookupError(GUIDE_ERRORS, error);
  // A more specific flag wins even if the error also contains a known code.
  const code = error && !ERROR_FLAGS.some((flag) => error[flag] === true)
    ? [error.code, error.errorCode, error.stoppedReason].find((key) =>
      typeof key === "string" && Object.hasOwn(GUIDE_ERRORS.codes, key) && GUIDE_ERRORS.codes[key] === help)
    : null;
  return { question, guide, chapter, help, code };
}

const strings = (values) => values.filter((value) => typeof value === "string");
const list = (value) => (Array.isArray(value) ? value : []);

// Values Relmio holds that must not leave in the typed question.
function knownValues({ vps, storageRoot }, notes) {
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
    paths: strings([storageRoot]),
  };
}

// Only the fields the context and the redactor read are kept from local views.
function localNote(view, kind) {
  if (typeof view?.dockerAvailable !== "boolean" || view.previewMode === true) return null;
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
  readGuide = (file) => readFile(new URL(`../../docs/${file}`, import.meta.url), "utf8"),
  platform = process.platform,
} = {}) {
  const notes = { docker: null, discovery: null };
  let index = null;

  function guideIndex() {
    index ??= Promise.all(ASK_GUIDES.map(async (file) => chunkGuide(file, await readGuide(file))))
      .then((chunks) => chunks.flat())
      .catch(() => {
        index = null;
        throw Object.assign(new Error("Relmio could not read its guides."), { statusCode: 500 });
      });
    return index;
  }

  async function prepare(body, facts = {}) {
    const { question: raw, guide, chapter, help, code } = parseInput(body);
    const question = redactQuestion(raw, knownValues(facts, notes));
    const context = buildAskContext({
      version, page: guide.page, pageTitle: guide.title, step: chapter, preview: facts.preview,
      vps: facts.vps, local: notes, platform,
    });
    const excerpts = searchGuides(await guideIndex(), {
      question: question.text, stepLabel: chapter?.label, helpTitle: help?.title, code, page: guide.page,
    });
    return buildAskPrompt({ context, question, helpTitle: help?.title, helpSummary: help?.say, excerpts });
  }

  // The last safe views from the local Docker status and n8n discovery routes.
  function noteLocal({ docker, discovery } = {}) {
    if (docker !== undefined) notes.docker = localNote(docker, "docker") ?? notes.docker;
    if (discovery !== undefined) notes.discovery = localNote(discovery, "discovery") ?? notes.discovery;
  }

  return { prepare, noteLocal };
}
