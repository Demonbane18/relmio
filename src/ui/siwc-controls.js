const RECOVERY = new Set(["none", "retry-later", "reauthorize", "enable-plan", "manage-usage",
  "fix-request", "fix-configuration", "review-again", "resolve-handoff"]);

export function prepareSiwcBrowser(browserWindow) {
  let popup;
  let launched = false;
  const closeUnused = () => {
    if (!launched) { try { popup?.close(); } catch { /* The user may already have closed it. */ } }
  };
  // Reserve the tab during the click, before any asynchronous provider/API work.
  // Sever the opener before navigating; never transfer the private wizard session.
  try {
    popup = browserWindow?.open?.("about:blank", "_blank");
    if (popup) popup.opener = null;
  } catch {
    closeUnused();
    popup = null;
  }
  return {
    launchMode: popup ? "same-browser" : "system-browser",
    closeUnused,
    launch(result) {
      if (result?.launchMode === "system-browser") { closeUnused(); return; }
      if (result?.launchMode !== "same-browser" || !popup || popup.closed ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(result.attemptId)) {
        throw new Error("The sign-in tab is unavailable. Return to Relmio and try again.");
      }
      popup.location.replace(`/__relmio/oauth/launch/${result.attemptId}`);
      launched = true;
    },
  };
}

export function siwcErrorFromResponse(result, status) {
  const error = new Error(typeof result?.error === "string" ? result.error : "The request did not complete.");
  error.status = Number.isInteger(result?.status) ? result.status
    : Number.isInteger(result?.upstreamStatus) ? result.upstreamStatus : status;
  error.recovery = RECOVERY.has(result?.recovery) ? result.recovery : "none";
  for (const key of ["code", "param", "requestId"]) {
    if (typeof result?.[key] === "string" && result[key].length <= 128) error[key] = result[key];
  }
  if (typeof result?.registrationId === "string" &&
      /^[A-Za-z0-9_-]{8,128}$/u.test(result.registrationId)) error.registrationId = result.registrationId;
  if (result?.upstream && typeof result.upstream === "object") error.upstream = result.upstream;
  for (const flag of ["remoteOutcomeUnknown", "retryBlocked"]) {
    if (result?.[flag] === true) error[flag] = true;
  }
  return error;
}

export function siwcErrorText(error) {
  const detail = error?.upstream?.body?.detail ?? error?.upstream?.body?.error?.message;
  const text = typeof detail === "string" && detail.length <= 240 ? detail : error?.message ?? "The request did not complete.";
  const fields = [error?.code && `Code: ${error.code}`, error?.param && `Field: ${error.param}`,
    error?.requestId && `Request ID: ${error.requestId}`].filter(Boolean);
  return fields.length ? `${text} ${fields.join(". ")}.` : text;
}

// The server ends an unfinished attempt at its own deadline and reports it as an error.
export async function waitForSignIn(api, expectedAttemptId) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await api("/api/oauth/status");
    if (result.retryBlocked === true) {
      const error = siwcErrorFromResponse(result, result.upstreamStatus ?? 409);
      error.oauthRetryBlocked = true;
      throw error;
    }
    if (result.attemptId !== expectedAttemptId) {
      throw new Error("The ChatGPT sign-in was replaced by a newer attempt. Start again.");
    }
    if (result.status === "success") return;
    if (result.status === "error") throw siwcErrorFromResponse(result, result.upstreamStatus ?? 400);
    if (result.status === "cancelled") throw new Error("ChatGPT sign-in was stopped. Start again.");
    await new Promise((resolve) => setTimeout(resolve, attempt < 40 ? 250 : 1_000));
  }
}

const node = (tag, text = "", className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
const button = (text, className = "rm-button") => Object.assign(node("button", text, className), { type: "button" });
const iconTile = (name, className = "") => {
  const tile = node("span", "", `rm-icon-tile ${className}`);
  tile.setAttribute("aria-hidden", "true");
  tile.append(node("span", "", `rm-icon rm-icon--${name}`));
  return tile;
};

// Native dialog traversal can leave the final control for browser chrome.
// Wrap only the modal's boundaries; preserve native Escape and interior traversal.
function wrapDialogFocus(dialog) {
  dialog.onkeydown = (event) => {
    if (!dialog.open || event.key !== "Tab") return;
    const focusable = [...dialog.querySelectorAll("a[href], button, input, select, textarea, [tabindex]")]
      .filter((control) => control.tabIndex >= 0 && !control.disabled && control.checkVisibility?.() !== false);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !(event.shiftKey ? document.activeElement === first : document.activeElement === last)) return;
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  };
}

// One question: an icon, a title, a few facts with icons, one sentence, two buttons. The title takes
// focus, so a second Enter never confirms by accident.
function fillDialog(dialog, { icon, title, facts = [], text, buttons }) {
  const heading = node("h3", title, "rm-h3");
  heading.id = `${dialog.id}-title`;
  heading.tabIndex = -1;
  dialog.setAttribute("aria-labelledby", heading.id);
  const list = node("ul", "", "rm-facts");
  for (const [name, fact] of facts) {
    const item = node("li", "", "rm-facts__item");
    const line = node("span", "", "rm-facts__text");
    line.append(node("strong", fact));
    item.append(iconTile(name), line);
    list.append(item);
  }
  const status = node("p", "", "rm-small siwc-dialog__status");
  status.setAttribute("role", "status");
  const actions = node("div", "", "rm-cluster siwc-dialog__actions");
  actions.append(...buttons);
  dialog.replaceChildren(iconTile(icon, "rm-icon-tile--lg"), heading, ...(facts.length ? [list] : []), node("p", text, "rm-muted"), status, actions);
  wrapDialogFocus(dialog);
  return { heading, status };
}

// The final confirmation before a change: true only when the person presses the named action.
export function confirmAction(dialog, { icon, title, facts, text, action }) {
  const confirm = button(action, "rm-button rm-button--primary");
  const cancel = button("Cancel");
  const { heading } = fillDialog(dialog, { icon, title, facts, text, buttons: [confirm, cancel] });
  return new Promise((resolve) => {
    let confirmed = false;
    confirm.addEventListener("click", () => { confirmed = true; dialog.close(); });
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => resolve(confirmed), { once: true });
    dialog.showModal();
    heading.focus();
  });
}

// Renews the sign-in of an installed connection with the app it already has in ChatGPT. The start
// button is the final confirmation, so the dialog names the place that saves the sign-in. Resolves to
// true once that place has saved it, to false when the person stopped it, and to null when nothing was sent.
// `place` is plain text, such as the server login or "This computer". n8n uses the plan without
// anyone present, so that is named, and `stopped` says that the connection starts again.
export function refreshSignIn(dialog, { api, path, body, account, place, stopped = false }) {
  const start = button("Continue with ChatGPT", "rm-button rm-button--primary siwc-chatgpt");
  const cancel = button("Cancel");
  const { heading, status } = fillDialog(dialog, {
    icon: "user", title: "Refresh your ChatGPT sign-in?",
    facts: [["user", account.email ?? account.label], [place === "This computer" ? "laptop" : "server", place]],
    text: `Your Relmio key stays the same.${path.startsWith("/api/local/siwc/") ? " This connection can then use your ChatGPT plan."
      : " n8n can use this plan in the background."}${
      stopped ? " Relmio starts again." : ""}`,
    buttons: [start, cancel],
  });
  // Resolves to true when it came too late: the sign-in is saved already.
  const stop = async (attemptId) => {
    const attempt = await api("/api/oauth/cancel", { method: "POST", body: { attemptId } })
      .catch(() => api("/api/oauth/status")).catch(() => null);
    return attempt?.attemptId === attemptId && attempt.status === "success";
  };
  return new Promise((resolve) => {
    let open = true;
    let running = false;
    let attemptId = null;
    let saved = false;
    let sent = false;
    const say = (text, failed = false) => {
      status.className = `siwc-dialog__status ${failed ? "rm-callout rm-callout--danger" : "rm-small"}`;
      status.textContent = text;
    };
    start.addEventListener("click", async () => {
      if (running) return;
      const browser = prepareSiwcBrowser(globalThis.window);
      running = sent = true;
      start.disabled = true;
      say("Checking the connection…");
      try {
        // One that still waits from before a page reload would block this one.
        const earlier = await api("/api/oauth/status");
        if (earlier.status === "pending") await stop(earlier.attemptId);
        if (!open) return;
        const result = await api(path, { method: "POST", body: { ...body, launchMode: browser.launchMode, confirmed: true } });
        if (!open) { await stop(result.attemptId); return; }
        attemptId = result.attemptId;
        browser.launch(result);
        say("Finish signing in on the ChatGPT tab.");
        await waitForSignIn(api, attemptId);
        if (!open) return;
        saved = true;
        dialog.close();
      } catch (error) {
        // A closed tab or a lost answer leaves the attempt waiting on the server, where it blocks the next try.
        if (open && attemptId) saved = await stop(attemptId);
        if (!open) return;
        if (saved) dialog.close();
        else say(siwcErrorText(error), true);
      } finally {
        browser.closeUnused();
        running = false;
        attemptId = null;
        start.disabled = false;
      }
    });
    cancel.addEventListener("click", () => dialog.close());
    // Escape and Cancel both stop a sign-in that is still waiting for ChatGPT.
    dialog.addEventListener("close", async () => {
      open = false;
      if (attemptId && !saved) saved = await stop(attemptId);
      resolve(sent ? saved : null);
    }, { once: true });
    dialog.showModal();
    heading.focus();
  });
}

const USAGE_URL = "https://chatgpt.com/settings/usage";

export function accountUiState(account) {
  if (!account) return "new";
  if (account.ownership === "handoff-pending") return "handoff-pending";
  if (account.ownership === "transferred") return "transferred";
  if (account.session === "reauthorize") return "reauthorize";
  if (account.session !== "connected") return "signed-out";
  if (account.hostReady === false) return "host-unavailable";
  if (account.planPermission !== "granted") return "identity-only";
  return account.planEnabled ? "plan-active" : "plan-paused";
}

export function normalizeSiwcAccount(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      typeof value.registrationId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/u.test(value.registrationId) ||
      typeof value.label !== "string" || value.label.length > 160 ||
      (value.email !== undefined && (typeof value.email !== "string" || value.email.length > 254)) ||
      value.identity !== "verified" ||
      !["signed-out", "connected", "reauthorize"].includes(value.session) ||
      !["granted", "not-granted"].includes(value.planPermission) ||
      typeof value.planEnabled !== "boolean" ||
      !["owned", "handoff-pending", "transferred"].includes(value.ownership) ||
      typeof value.generation !== "string" || !/^[A-Za-z0-9_-]{8,128}$/u.test(value.generation) ||
      typeof value.ownerHostId !== "string" || !/^urn:uuid:[a-f0-9-]{36}$/iu.test(value.ownerHostId) ||
      typeof value.ownerRuntimeId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(value.ownerRuntimeId) ||
      typeof value.needsPlanWelcome !== "boolean" ||
      (value.hostReady !== undefined && typeof value.hostReady !== "boolean")) {
    throw new Error("The ChatGPT account status is invalid.");
  }
  return {
    registrationId: value.registrationId, label: value.label,
    ...(value.email !== undefined ? { email: value.email } : {}),
    identity: "verified", session: value.session, planPermission: value.planPermission,
    planEnabled: value.planEnabled, ownership: value.ownership, generation: value.generation,
    ownerHostId: value.ownerHostId, ownerRuntimeId: value.ownerRuntimeId,
    needsPlanWelcome: value.needsPlanWelcome,
    ...(value.hostReady !== undefined ? { hostReady: value.hostReady } : {}),
  };
}

export function createSiwcControls({ root, api, onChange, onLogin, onError }) {
  const field = (name) => root.querySelector(`[data-siwc="${name}"]`);
  const picker = field("account");
  const status = field("status");
  const dialog = field("welcome");
  let accounts = [];
  let pendingRegistrations = [];
  let selectedId = null;
  let models = [];
  let catalogGeneration = null;
  let loadVersion = 0;
  let loaded = false;
  let busy = false;
  let previewMode = false;
  let notice = "";
  let previewFixture = null;
  let welcomeDue = false;
  let welcomeTrigger = null;

  function selected() {
    return accounts.find((account) => account.registrationId === selectedId) ?? null;
  }

  function selectable(account) {
    return account.ownership !== "handoff-pending" && account.hostReady !== false;
  }

  // The email names an account. A short ID follows only where two saved accounts look the same.
  function display(account) {
    const name = (item) => item.email ?? item.label;
    const same = accounts.some((item) => item !== account && name(item) === name(account));
    return same ? `${name(account)} · ${account.registrationId.slice(-4)}` : name(account);
  }

  function welcomePending() {
    const account = selected();
    return accountUiState(account) === "plan-active" && account.needsPlanWelcome === true;
  }

  function usageLimited() {
    return previewFixture === "usage-limit" && ["plan-active", "plan-paused"].includes(accountUiState(selected()));
  }

  function usable(control) {
    return Boolean(control) && root.contains(control) && !control.disabled && control.checkVisibility?.() !== false;
  }

  function render() {
    const account = selected();
    const mode = accountUiState(account);
    const limited = usageLimited();
    const welcome = welcomePending();
    // Help receives bounded states only, never account labels or credentials.
    if (root.dataset) Object.assign(root.dataset, {
      guideAccountState: mode, guideBusy: String(busy), guidePreview: String(previewMode),
      guidePlanNotice: String(welcome), guideUsageLimited: String(limited),
      guidePending: String(pendingRegistrations.length > 0),
    });
    picker.replaceChildren();
    if (!accounts.length) {
      picker.add(new Option("No saved ChatGPT accounts", ""));
    } else {
      picker.add(new Option("Choose an account", ""));
      for (const item of accounts) {
        const option = new Option(`${display(item)}${item.ownership === "transferred" ? " · installed" : ""}`, item.registrationId);
        option.disabled = !selectable(item);
        picker.add(option);
      }
    }
    picker.value = selectedId ?? "";
    picker.disabled = busy || previewMode || accounts.length === 0;
    const pending = field("pending");
    pending.replaceChildren();
    for (const item of pendingRegistrations) pending.add(new Option(
      `${item.label} · ${item.registrationId.slice(-8)}`, item.registrationId,
    ));
    field("account-row").hidden = accounts.length === 0;
    // One unfinished sign-in needs no choice; its button is enough.
    field("pending-row").hidden = pendingRegistrations.length < 2;
    field("finish").hidden = pendingRegistrations.length === 0;
    pending.disabled = busy || previewMode;
    // The status line describes the selected account; this list names unfinished transfers.
    const transferred = field("transferred");
    const unfinished = accounts.filter((item) => item.ownership === "handoff-pending" && item.registrationId !== selectedId);
    transferred.replaceChildren(...unfinished.map((item) => {
      const listItem = document.createElement("li");
      listItem.textContent = `${display(item)}: an earlier setup did not finish. Open Repair.`;
      return listItem;
    }));
    transferred.hidden = unfinished.length === 0;
    status.textContent = [
      limited ? "Usage limit reached. Manage it in ChatGPT."
        : welcome ? "Read the plan notice first."
          : {
            new: accounts.length ? "Pick the account n8n should use."
              : pendingRegistrations.length ? "You started signing in before. Finish it here."
                : "ChatGPT opens in a new tab. Allow plan use there, then come back.",
            "signed-out": "Signed out. Sign in again to use this account.",
            reauthorize: "Your sign-in has ended. Sign in again.",
            "identity-only": "One more step: let Relmio use your ChatGPT plan.",
            "plan-paused": "Plan use is paused.",
            "plan-active": "Ready to use. Your plan's limits apply.",
            "handoff-pending": "An earlier setup with this account did not finish. Open Repair.",
            transferred: "This account already runs a Relmio connection. Sign in here to use it for another one.",
            "host-unavailable": "This account belongs to another computer. Use another account here.",
          }[mode],
      previewFixture === "staged" && "An earlier setup stopped partway. Open Repair.",
      notice,
    ].filter(Boolean).join(" ");
    const another = accounts.length + pendingRegistrations.length > 0;
    field("new").textContent = another ? "Use another ChatGPT account" : "Continue with ChatGPT";
    field("new-note").hidden = !another;
    field("return").hidden = !account || mode === "handoff-pending";
    field("return").textContent = mode === "transferred" ? "Sign in here too" : "Sign in again";
    field("grant").hidden = mode !== "identity-only";
    field("resume").hidden = mode !== "plan-paused";
    field("pause").hidden = mode !== "plan-active" || limited;
    field("logout").hidden = !["identity-only", "plan-paused", "plan-active", "reauthorize"].includes(mode);
    // One main button per view. A saved or unfinished sign-in leads before a new account, because each
    // new account adds a Relmio app in ChatGPT. With a usable account the page's next step leads.
    const lead = { new: accounts.length ? null : pendingRegistrations.length ? "finish" : "new",
      "signed-out": "return", reauthorize: "return", transferred: "return", "identity-only": "grant",
      "plan-paused": "resume", "host-unavailable": accounts.some(selectable) ? null : "new" }[mode];
    for (const name of ["new", "finish", "return", "grant", "resume", "pause", "logout"]) {
      const control = field(name);
      control.disabled = busy || previewMode;
      control.classList.toggle("rm-button--primary", name === lead);
      const slot = field(name === lead ? "lead" : "more-actions");
      if (control.parentElement !== slot) slot.append(control);
    }
    field("welcome-open").hidden = !welcome || dialog.open;
    field("welcome-open").disabled = busy;
    field("plan-badge").hidden = mode !== "plan-active" || welcome || limited;
    const usage = field("usage");
    usage.href = USAGE_URL;
    usage.hidden = !["plan-active", "plan-paused"].includes(mode);
    // A usage limit makes Manage usage the primary recovery.
    usage.className = limited ? "rm-button rm-button--primary" : "rm-link rm-link--standalone";
  }

  // A modal opened in a hidden view is an invisible dialog that makes the page inert, and an
  // operation lock disables its buttons, so a due welcome waits until both clear.
  function showWelcome(trigger = null) {
    welcomeDue = welcomePending() && !dialog.open;
    if (!welcomeDue || !(root.checkVisibility ? root.checkVisibility() : root.getClientRects().length > 0) ||
      document.body?.dataset.operationBusy === "true") return;
    welcomeDue = false;
    welcomeTrigger = trigger;
    dialog.showModal();
    render();
    field("welcome-accept").focus();
  }

  // Operation locks restore the control states captured before the operation started, which
  // undoes render() for loads that ran inside it. Draw again once the page lock lifts.
  if (typeof MutationObserver !== "undefined" && document.body) {
    new MutationObserver(() => {
      if (!loaded || document.body.dataset.operationBusy !== "false") return;
      render();
      if (welcomeDue) showWelcome();
    }).observe(document.body, { attributes: true, attributeFilter: ["data-operation-busy"] });
  }

  async function load({ welcome = true } = {}) {
    const version = ++loadVersion;
    const result = await api("/api/siwc/accounts");
    if (version !== loadVersion) return selected();
    if (!Array.isArray(result.accounts) || !Array.isArray(result.pendingRegistrations)) {
      throw new Error("The ChatGPT account list could not be verified.");
    }
    const previous = selected();
    accounts = result.accounts.map(normalizeSiwcAccount);
    pendingRegistrations = result.pendingRegistrations.map((item) => {
      if (!item || typeof item.registrationId !== "string" ||
          !/^[A-Za-z0-9_-]{8,128}$/u.test(item.registrationId) ||
          typeof item.label !== "string" || item.label.length > 160) {
        throw new Error("The unfinished ChatGPT sign-in could not be verified.");
      }
      return { registrationId: item.registrationId, label: item.label };
    });
    previewMode = result.previewMode === true;
    previewFixture = result.previewFixture ?? null;
    selectedId = accounts.some((account) => account.registrationId === result.selectedRegistrationId)
      ? result.selectedRegistrationId : null;
    loaded = true;
    if (previous?.registrationId !== selectedId || previous?.generation !== selected()?.generation) {
      models = [];
      catalogGeneration = null;
      onChange?.(selected());
    }
    render();
    if (welcome) showWelcome();
    else welcomeDue = false;
    return selected();
  }

  async function change(action) {
    if (busy) return;
    const trigger = document.activeElement;
    busy = true;
    render();
    try {
      await action();
      await load();
    } catch (error) {
      onError?.(error);
      await load({ welcome: false }).catch(onError);
    } finally {
      busy = false;
      render();
      // The trigger may now be hidden (Sign out, Pause) or was disabled while busy.
      const active = document.activeElement;
      if (!active || active === document.body || (root.contains(active) && !usable(active))) {
        (usable(trigger) ? trigger : field("state")).focus();
      }
    }
  }

  picker.addEventListener("change", () => {
    // Drawing the busy state puts the saved selection back, so the choice is read first.
    const registrationId = picker.value;
    return change(async () => {
      if (!accounts.some((account) => account.registrationId === registrationId && selectable(account))) {
        throw new Error("Choose an account from the list.");
      }
      await api("/api/siwc/select", { method: "POST", body: { registrationId } });
    });
  });
  field("new").addEventListener("click", () => onLogin({ purpose: "sign-in" }));
  field("finish").addEventListener("click", () => {
    const registrationId = field("pending").value;
    if (pendingRegistrations.some((item) => item.registrationId === registrationId)) {
      onLogin({ purpose: "sign-in", registrationId });
    }
  });
  field("return").addEventListener("click", () => {
    const account = selected();
    if (account) onLogin({ purpose: "sign-in", registrationId: account.registrationId });
  });
  field("grant").addEventListener("click", () => {
    const account = selected();
    if (account) onLogin({ purpose: "enable-plan", registrationId: account.registrationId });
  });
  field("resume").addEventListener("click", () => change(async () => {
    const account = selected();
    await api("/api/siwc/plan", { method: "POST", body: {
      registrationId: account.registrationId, enabled: true, expectedGeneration: account.generation,
    } });
  }));
  field("pause").addEventListener("click", () => change(async () => {
    const account = selected();
    await api("/api/siwc/plan", { method: "POST", body: {
      registrationId: account.registrationId, enabled: false, expectedGeneration: account.generation,
    } });
  }));
  field("logout").addEventListener("click", () => change(async () => {
    const account = selected();
    const result = await api("/api/siwc/logout", { method: "POST", body: {
      registrationId: account.registrationId, expectedGeneration: account.generation,
    } });
    notice = result.revocation === "unconfirmed"
      ? "Local tokens cleared. Remote revocation was not confirmed. Disconnect Relmio in ChatGPT settings."
      : "Provider revocation finished where applicable. Old Codex data is separate.";
  }));
  field("welcome-open").addEventListener("click", (event) => showWelcome(event.currentTarget));
  field("welcome-accept").addEventListener("click", () => change(async () => {
    const account = selected();
    await api("/api/siwc/ack", { method: "POST", body: {
      registrationId: account.registrationId, expectedGeneration: account.generation,
    } });
    dialog.close();
  }));
  wrapDialogFocus(dialog);
  // Escape closes without an acknowledgment: the plan stays unconfirmed and Review plan notice
  // reopens it. Focus returns to the control that opened it, or to the account state.
  dialog.addEventListener("close", () => {
    render();
    (usable(welcomeTrigger) ? welcomeTrigger : field("state")).focus();
    welcomeTrigger = null;
  });

  return {
    load, selected, showWelcome, isPreview: () => previewMode, isUsageLimited: usageLimited,
    async authorized({ purpose } = {}) {
      const account = await load({ welcome: false });
      if (purpose === "enable-plan" && account?.planPermission === "granted" && !account.planEnabled) {
        await api("/api/siwc/plan", { method: "POST", body: {
          registrationId: account.registrationId, enabled: true, expectedGeneration: account.generation,
        } });
      }
      return load();
    },
    async catalog() {
      const account = selected();
      if (accountUiState(account) !== "plan-active" || account.needsPlanWelcome) {
        models = [];
        catalogGeneration = null;
        return [];
      }
      const id = account.registrationId;
      const result = await api("/api/siwc/models");
      if (selected()?.registrationId !== id || result.account?.registrationId !== id ||
          !Array.isArray(result.models)) throw new Error("The ChatGPT account changed during model discovery.");
      models = result.models;
      catalogGeneration = result.account.generation;
      return [...models];
    },
    catalogIsCurrent() { return selected()?.generation === catalogGeneration; },
    clear() { ++loadVersion; models = []; catalogGeneration = null; },
  };
}

export function createSiwcRecovery({ root, api, vps = false, getTarget, onReview, onResult, onError }) {
  const node = (tag, text, className) => {
    const item = document.createElement(tag);
    if (text) item.textContent = text;
    if (className) item.className = className;
    return item;
  };
  const details = node("details", "", "rm-disclosure");
  details.append(node("summary", "Repair an earlier setup"));
  const body = node("div", "", "rm-disclosure__body");
  const label = node("label", "ChatGPT account", "rm-field");
  const account = node("select", "", "rm-select");
  label.append(account);
  const targetLabel = node("label", "Connection", "rm-field");
  const target = node("select", "", "rm-select");
  for (const [value, text] of [["codex-chatgpt", "Codex App Server"],
    ["codex-chat", "Codex Chat Adapter"], ["n8n-openai-oauth", "ChatGPT for n8n"]]) {
    const option = node("option", text); option.value = value; target.append(option);
  }
  targetLabel.append(target);
  targetLabel.hidden = vps;
  const status = node("p", "Relmio looks first. It changes nothing until you confirm.", "rm-small");
  status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite"); status.tabIndex = -1;
  const check = node("button", "Check the sign-in", "rm-button");
  const resume = node("button", "Finish the install", "rm-button");
  const confirmLabel = node("label", "", "rm-check");
  const confirm = node("input"); confirm.type = "checkbox";
  confirmLabel.append(confirm, node("span", "Ask that connection whether it has this sign-in. The sign-in is not sent again."));
  confirmLabel.hidden = true;
  const apply = node("button", "Ask now", "rm-button rm-button--primary");
  for (const button of [check, resume, apply]) button.type = "button";
  apply.hidden = true; apply.disabled = true;
  const actions = node("div", "", "rm-cluster");
  actions.append(check, resume);
  body.append(label, targetLabel, status, actions, confirmLabel, apply);
  details.append(body); root.append(details);
  let reviewId = null;
  let busy = false;
  let preview = false;
  let accounts = [];
  // One main button: an account whose hand-over is unclear is checked before its install goes on.
  function lead() {
    const pending = accounts.find((item) => item.registrationId === account.value)?.ownership === "handoff-pending";
    check.classList.toggle("rm-button--primary", apply.hidden && pending);
    resume.classList.toggle("rm-button--primary", apply.hidden && !pending);
  }
  function clear() {
    reviewId = null; confirm.checked = false; confirmLabel.hidden = true; apply.hidden = true; apply.disabled = true;
    lead();
  }
  async function load({ target: selectedTarget, registrationId } = {}) {
    clear();
    const result = await api("/api/siwc/accounts");
    preview = result.previewMode === true;
    account.replaceChildren();
    accounts = result.accounts.map(normalizeSiwcAccount);
    for (const value of accounts) {
      const ownership = { owned: "saved here", "handoff-pending": "setup not finished", transferred: "used by a connection" }[value.ownership];
      const option = node("option", `${value.email ?? value.label} · ${value.registrationId.slice(-4)} (${ownership})`);
      option.value = value.registrationId; account.append(option);
    }
    if (selectedTarget) target.value = selectedTarget;
    if (registrationId) account.value = registrationId;
    check.disabled = resume.disabled = preview || !account.value;
    lead();
    if (result.previewFixture === "staged") status.textContent = "The setup stopped partway. Press Finish the install to go on.";
    if (result.previewFixture === "handoff-pending") status.textContent = "Relmio isn't sure this sign-in arrived. Press Check the sign-in.";
  }
  details.addEventListener("toggle", () => { if (details.open) void load().catch(onError); });
  account.addEventListener("change", clear); target.addEventListener("change", clear);
  confirm.addEventListener("change", () => { apply.disabled = !confirm.checked || !reviewId || busy; });
  async function perform(action) {
    if (busy || preview) return;
    busy = true;
    check.disabled = resume.disabled = apply.disabled = true;
    try {
      if (action !== "apply") {
        clear();
        const result = await api(`${vps ? "/api/siwc/vps" : "/api/local/siwc"}/recovery/review`, {
          method: "POST", body: { ...(vps ? getTarget() : { target: target.value,
            ...getTarget?.({ target: target.value, action }) }),
            registrationId: account.value, action },
        });
        if (action === "resume") {
          onReview(result);
        } else {
          if (typeof result.reviewId !== "string") throw new Error("Transfer review was not confirmed.");
          reviewId = result.reviewId;
          const ids = result.destination;
          status.textContent = `${result.account.email ?? result.account.label} at ${vps
            ? `n8n ${ids.n8nContainerId.slice(0, 12)}, network ${ids.networkId.slice(0, 12)}`
            : target.options[target.selectedIndex].textContent}. Relmio can ask it now.`;
          confirmLabel.hidden = apply.hidden = false; lead(); confirm.focus();
        }
      } else {
        if (!confirm.checked || !reviewId) throw new Error("Review and confirm this transfer first.");
        const id = reviewId; clear();
        const result = await api(`${vps ? "/api/siwc/vps" : "/api/local/siwc"}/recovery/reconcile`, {
          method: "POST", body: { reviewId: id, confirmed: true },
        });
        status.textContent = result.outcome === "finished"
          ? "It has your sign-in. If the setup is not complete, press Finish the install."
          : "It does not have your sign-in. Sign in again first, then repair the setup.";
        status.focus(); await onResult?.(result);
      }
    } catch (error) {
      clear(); onError(error);
    } finally {
      busy = false;
      check.disabled = resume.disabled = preview || !account.value;
      apply.disabled = !confirm.checked || !reviewId;
    }
  }
  check.addEventListener("click", () => { void perform("reconcile"); });
  resume.addEventListener("click", () => { void perform("resume"); });
  apply.addEventListener("click", () => { void perform("apply"); });
  return { clear, load };
}
