// Shared by the installer and both wizard pages. Only existing installs may use the older pin.
export const LOCAL_MODEL_RUNTIME_IMAGE = "ollama/ollama:0.40.25@sha256:d77166071334b4e4f1047054cbf9492e444b2d34dcd4b4dea571ef3aeeed896d";
export const PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE = "ollama/ollama:0.34.4@sha256:8262851b2846b87c649eddf3e76beb270c52f4d1bc94559f47efde16b0841551";

const CURRENT = Object.freeze({});
const OUTDATED = Object.freeze({
  runtimeWarning: "Ollama 0.34.4 is an older runtime with a known security issue. Remove the model and set it up again. Removal deletes the download.",
});

const WITHDRAWN = Object.freeze({
  downloadUnavailable: true,
  runtimeWarning: "This Qwen3.5 download is no longer available. Ollama 0.34.4 is outdated and has a known security issue. Remove the model and set it up again. Removal deletes the cache.",
});

export function isModelRuntimeForAction(image, action, revision) {
  return (image === LOCAL_MODEL_RUNTIME_IMAGE && revision === "2026-12-22") ||
    (image === PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE && revision === "2026-09-26" && (action === "retry" || action === "remove"));
}

export function modelRuntimeNotice(image, downloadUnavailable = false) {
  if (image !== PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE) return CURRENT;
  return downloadUnavailable ? WITHDRAWN : OUTDATED;
}

export function copyModelRuntimeNotice({ runtimeWarning, downloadUnavailable }) {
  const notice = downloadUnavailable ? WITHDRAWN : runtimeWarning === undefined ? CURRENT : OUTDATED;
  if (runtimeWarning !== notice.runtimeWarning || downloadUnavailable !== notice.downloadUnavailable) {
    throw new TypeError("The model runtime warning is invalid.");
  }
  return notice;
}
