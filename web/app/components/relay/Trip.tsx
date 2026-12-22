"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import styles from "./Trip.module.css";

/** Where the message is: at n8n, at Relmio's door, or at the AI plan. */
type Stop = "n8n" | "relmio" | "plan";

// Facts from docs/architecture.md, docs/vps-and-n8n.md and docs/n8n-configuration.md.
const steps: { stop: Stop; title: string; text: string }[] = [
  {
    stop: "n8n",
    title: "Your n8n asks",
    text: "A workflow sends its request with a Relmio key. Your existing n8n container, image and workflows stay as they are.",
  },
  {
    stop: "relmio",
    title: "Relmio checks the key",
    text: "A private companion next to n8n keeps your sign-in. It publishes no host port, so it is reachable only on the Docker network you choose.",
  },
  {
    stop: "plan",
    title: "Your plan answers",
    text: "The companion passes the request on with your own sign-in and hands the reply back to n8n.",
  },
];

/** One request in three steps of text, with a picture that stays in view and
    moves to the place in the current step. The steps carry the meaning; the
    picture is decoration. The page scrolls as usual: an observer only notes
    which step is at the middle of the screen. `picture` is `World`, which reads
    `data-stop`. `children` is the heading above the steps, so the picture can
    start beside it.

    Without JavaScript, every step is there beside a still of the doorway. */
export function Trip({ picture, children }: { picture: ReactNode; children: ReactNode }) {
  const listRef = useRef<HTMLOListElement>(null);
  // Empty until the reader reaches a step, so the first camera move is seen.
  const [stop, setStop] = useState<Stop>();
  const current = stop ?? steps[0].stop;

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const atMiddle = new Set<Stop>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const place = (target as HTMLElement).dataset.step as Stop;
          if (isIntersecting) atMiddle.add(place);
          else atMiddle.delete(place);
        }
        // Above and below the steps none is at the middle, and the last one stays.
        const reached = steps.find((step) => atMiddle.has(step.stop));
        if (reached) setStop(reached.stop);
      },
      { rootMargin: "-50% 0px" },
    );
    for (const reach of list.querySelectorAll("[data-step]")) observer.observe(reach);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={styles.trip}>
      <div className={styles.lead}>{children}</div>
      <div className={styles.picture} data-stop={stop}>
        <div className={styles.arch}>
          <div className={styles.glass}>{picture}</div>
        </div>
      </div>
      {/* Safari stops announcing a list that has no markers unless it has the role. */}
      <ol ref={listRef} role="list" className={styles.steps}>
        {steps.map(({ stop: place, title, text }) => (
          <li key={place} className={styles.step} data-active={place === current ? "" : undefined}>
            <span className={styles.reach} data-step={place} />
            <span className={styles.disc} aria-hidden="true" />
            <h3 className={styles.title}>{title}</h3>
            <p className={styles.text}>{text}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
