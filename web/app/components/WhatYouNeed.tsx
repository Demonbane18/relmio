import { classNames } from "./ui/classNames";
import { Icon } from "./ui/Icon";
import styles from "./WhatYouNeed.module.css";

// Prerequisites from docs/getting-started.md and docs/local-n8n-stack.md. Keep
// them in step with those guides.
const needs = [
  {
    text: "A self-hosted n8n that runs in Docker",
    hint: "Relmio can also set up a new one on this computer.",
  },
  {
    text: "Existing root SSH access for server setup",
    hint: "Only local models can use passwordless sudo instead. Do not enable root login for Relmio.",
  },
  {
    text: "Docker on this computer, for local setups",
    hint: "Docker Desktop or Docker Engine with Compose v2.",
  },
  {
    text: "Your own ChatGPT, Claude or SuperGrok plan",
    hint: "A local model needs no plan.",
  },
] as const;

/** The "What you need" checklist shown on the home and install pages. */
export function WhatYouNeed({ headingLevel, className }: { headingLevel: 2 | 3; className?: string }) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <section className={classNames("rm-card", styles.needs, className)} aria-labelledby="what-you-need-title">
      <Heading className={styles.title} id="what-you-need-title">
        What you need
      </Heading>
      <ul className={styles.list}>
        {needs.map(({ text, hint }) => (
          <li key={text} className={styles.item}>
            <span className={styles.check}>
              <Icon name="check" size="sm" />
            </span>
            <span className={styles.text}>{text}</span>
            <span className={styles.hint}>{hint}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
