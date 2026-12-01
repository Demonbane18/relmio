"use client";

import { useEffect, useRef, useState } from "react";
import { classNames } from "./classNames";
import { Icon } from "./Icon";

type CopyButtonProps = {
  targetId: string;
  /** What is copied, for the accessible name: "Copy {label}". */
  label: string;
  className?: string;
};

const copyFailure = "Copy failed. Select the text and copy it manually.";

/** Icon button that copies text and announces the result politely without
    moving focus. For two seconds after a copy it carries data-copied, which
    the kit shows as a check in the success colour. */
export function CopyButton({ targetId, label, className }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const feedbackTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(feedbackTimer.current), []);

  async function copy() {
    window.clearTimeout(feedbackTimer.current);
    setAnnouncement("");
    try {
      const text = document.getElementById(targetId)?.textContent;
      if (text === undefined || text === null) throw new Error("Copy target is missing.");
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setAnnouncement(`Copied ${label}.`);
      feedbackTimer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      // Let the cleared status reach the DOM before repeating a synchronous failure.
      feedbackTimer.current = window.setTimeout(() => setAnnouncement(copyFailure), 0);
    }
  }

  return (
    <>
      <button
        className={classNames("rm-icon-button", "rm-icon-button--sm", className)}
        type="button"
        onClick={copy}
        aria-label={`Copy ${label}`}
        title={`Copy ${label}`}
        data-copied={copied ? "" : undefined}
      >
        <Icon name="copy" size="sm" />
      </button>
      <span className={announcement === copyFailure ? "rm-small" : "rm-visually-hidden"} role="status" aria-live="polite">
        {announcement}
      </span>
    </>
  );
}
