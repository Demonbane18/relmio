import { validateSiwcRegistrationId } from "./safety.js";

// Reads the sidecar's Codex image CLI result for both the VPS and the local sidecar. The CLI
// prints one JSON line; only known fields leave here, never its message or stderr.
const STATES = new Set(["off", "pending", "signed-in", "reauthorize"]);
const MAX_OUTPUT_BYTES = 4096;
const VERIFICATION_URL = "https://auth.openai.com/codex/device";
// Local text for CLI codes a person can act on.
const ERRORS = new Map([
  ["images_registration_changed", "The installed ChatGPT connection changed. Check image generation again."],
  ["images_attempt_changed", "The pending image sign-in changed. Check image generation again."],
  ["images_revocation_pending", "Sign out of images to retry revocation before signing in again."],
  ["images_device_login_disabled", "Codex device code sign-in is off for this account. Turn it on in ChatGPT security settings, or ask your workspace admin, then try again."],
  ["images_login_failed", "The Codex sign-in request failed. Try again. If it keeps failing, check that device code sign-in is on in ChatGPT security settings."],
]);

export const validImageAttempt = value => typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(value);

export function imageActionInput({ registrationId, action, attemptId, revocationId, confirmed }) {
  validateSiwcRegistrationId(registrationId);
  if (action !== "status" && action !== "login-poll" && confirmed !== true) throw new Error("Confirm the Codex image sign-in change first.");
  if (action === "forget-revocation" || action === "sign-out" && revocationId !== undefined) {
    if (!validImageAttempt(revocationId)) throw new TypeError("The image sign-out selection is invalid.");
    return JSON.stringify({ registrationId, revocationId, confirmed });
  }
  if (action !== "login-cancel" && action !== "login-poll") return JSON.stringify({ registrationId });
  if (!validImageAttempt(attemptId)) throw new TypeError("The pending image sign-in is invalid.");
  return JSON.stringify({ registrationId, attemptId, confirmed: action === "login-cancel" });
}

export function readCodexImagesCliResult(result, { allowUnavailable = false } = {}) {
  let output;
  if (typeof result?.stdout === "string" && Buffer.byteLength(result.stdout) <= MAX_OUTPUT_BYTES) {
    try { output = JSON.parse(result.stdout); } catch { /* Classified below by exit code. */ }
  }
  if (result?.code !== 0) {
    if (allowUnavailable && output?.error === "invalid_command") return { state: "unavailable" };
    if (typeof output?.error === "string" && /^[a-z_]{1,64}$/u.test(output.error)) {
      throw Object.assign(new Error(ERRORS.get(output.error) ??
        "The Codex image sign-in step failed. Check image sign-in status and try again."),
        { code: ERRORS.has(output.error) || ["images_signed_in", "images_unavailable"].includes(output.error)
          ? output.error : "images_failed" });
    }
    // A sidecar built before the add-on has no image module to run.
    if (allowUnavailable) return { state: "unavailable" };
    throw new Error("The Codex image sign-in step failed. The existing n8n deployment was not changed.");
  }
  return imageStatusView(output);
}

// The same allowlist protects the installer and the HTTP response, even for
// service implementations that do not go through the command parser.
export function imageStatusView(output, { allowUnavailable = false } = {}) {
  const { state, account, pending, outcome, revocation, revocationId } = output ?? {};
  if (allowUnavailable && state === "unavailable") return { state };
  if (!STATES.has(state) ||
      (revocationId !== undefined && (!validImageAttempt(revocationId) || revocation !== "unconfirmed")) ||
      (account !== undefined && (!account || typeof account !== "object" || Array.isArray(account) ||
        (account.email !== undefined && (typeof account.email !== "string" || account.email.length > 254 ||
          !/^[^\p{C}\s@]+@[^\p{C}\s@]+$/u.test(account.email))) ||
        (account.planType !== undefined && (typeof account.planType !== "string" || !/^[A-Za-z0-9_.-]{1,32}$/u.test(account.planType))))) ||
      (state === "pending" && (!validImageAttempt(pending?.attemptId) || typeof pending.userCode !== "string" ||
        !/^[A-Z0-9]{2,16}(?:-[A-Z0-9]{2,16}){0,3}$/u.test(pending.userCode) || pending.verificationUrl !== VERIFICATION_URL ||
        typeof pending.expiresAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(pending.expiresAt) ||
        !Number.isFinite(Date.parse(pending.expiresAt))))) {
    throw new Error("Codex image sign-in returned invalid attestation.");
  }
  return {
    state,
    ...(state === "signed-in" && account && { account: {
      ...(account.email !== undefined && { email: account.email }),
      ...(account.planType !== undefined && { planType: account.planType }),
    } }),
    ...(state === "pending" && { pending: {
      attemptId: pending.attemptId, userCode: pending.userCode, verificationUrl: VERIFICATION_URL, expiresAt: pending.expiresAt,
    } }),
    ...(["declined", "expired"].includes(outcome) && { outcome }),
    ...(["confirmed", "unconfirmed", "not-applicable"].includes(revocation) && { revocation }),
    ...(revocationId && { revocationId }),
  };
}
