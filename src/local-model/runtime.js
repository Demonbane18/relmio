// Shared by the installer and both wizard pages. Only existing installs may use the older pin.
export const LOCAL_MODEL_RUNTIME_IMAGE = "ollama/ollama:0.40.25@sha256:d77166071334b4e4f1047054cbf9492e444b2d34dcd4b4dea571ef3aeeed896d";
export const PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE = "ollama/ollama:0.34.4@sha256:8262851b2846b87c649eddf3e76beb270c52f4d1bc94559f47efde16b0841551";

const CURRENT = Object.freeze({});
const OUTDATED = Object.freeze({
  runtimeWarning: "Ollama 0.34.4 is an older runtime with a known security issue. Remove the model and set it up again. Removal deletes the download.",
});

export function isModelRuntimeForAction(image, action) {
  return image === LOCAL_MODEL_RUNTIME_IMAGE ||
    (image === PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE && (action === "retry" || action === "remove"));
}

export function modelRuntimeNotice(image) {
  return image === PREVIOUS_LOCAL_MODEL_RUNTIME_IMAGE ? OUTDATED : CURRENT;
}

export function copyModelRuntimeNotice(value) {
  if (value === undefined) return CURRENT;
  if (value !== OUTDATED.runtimeWarning) throw new TypeError("The model runtime warning is invalid.");
  return OUTDATED;
}
