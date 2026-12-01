"use client";

import { useState } from "react";

// Storage names the retired hosted sign-in (@openai-oauth/web 2.0.0) used.
const databaseName = "openai-oauth";
const pendingLoginKey = "openai-oauth:pending-login";
const manualCleanup = "Clear this site's data in your browser settings.";
const couldNotCheck = `Could not check this site's saved sign-in. ${manualCleanup}`;
const couldNotRemove = `Could not remove it. ${manualCleanup}`;

/** Deletes this site's old hosted chat sign-in and announces the
    result politely. It cannot revoke anything at OpenAI. */
export function SavedSignInCleanup() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  function finish(result: string) {
    setBusy(false);
    setMessage(result);
  }

  function remove() {
    if (busy) return;
    let pendingCleared = true;
    try {
      window.sessionStorage.removeItem(pendingLoginKey);
    } catch {
      pendingCleared = false;
    }

    setBusy(true);
    setMessage("Removing the saved sign-in…");
    let database: IDBFactory | undefined;
    try {
      database = window.indexedDB;
      if (!database) {
        finish(couldNotCheck);
        return;
      }
      const request = database.deleteDatabase(databaseName);
      request.onsuccess = () => finish(pendingCleared ? "Saved sign-in removed from this site." : couldNotCheck);
      request.onerror = () => finish(couldNotRemove);
      // Deletion finishes once the other tab releases the database.
      request.onblocked = () => setMessage("Close other tabs of this site to finish removing it.");
    } catch {
      // The indexedDB getter can throw before we even request deletion.
      finish(database ? couldNotRemove : couldNotCheck);
    }
  }

  return (
    <>
      <button className="rm-button rm-button--danger" type="button" aria-busy={busy || undefined} onClick={remove}>
        Remove saved sign-in from this site
      </button>
      <p className="rm-small" role="status" aria-live="polite">
        {message}
      </p>
    </>
  );
}
