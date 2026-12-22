import Link from "next/link";
import { classNames } from "./ui/classNames";
import { Icon } from "./ui/Icon";
import styles from "./WhatYouNeed.module.css";

// Prerequisites from docs/getting-started.md and docs/local-n8n-stack.md. Keep
// them in step with those guides.
const needs = [
  {
    text: "n8n in Docker for wizard-managed companions",
    hint: "Developer endpoints and native Claude setup do not need n8n in Docker.",
  },
  {
    text: "Existing root SSH access for server setup",
    hint: "Only local models can use passwordless sudo instead. Do not enable root login for Relmio.",
  },
  {
    text: "Docker for local containers",
    hint: "Use Docker Desktop or Docker Engine with Compose v2. Relmio can set up a new local n8n.",
  },
  {
    text: "Your own plan for provider connections",
    hint: "ChatGPT needs separate permission to use your plan. Local models need no plan.",
  },
] as const;

/** The "What you need" checklist shown on the home and install pages. */
export function WhatYouNeed({ headingLevel, className, showProviderRisks }: {
  headingLevel: 2 | 3;
  className?: string;
  showProviderRisks?: boolean;
}) {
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
      {showProviderRisks && (
        <div className={styles.providers}>
          <p>
            <strong>Claude</strong>{" "}<span className="rm-badge rm-badge--accent">Experimental</span>{" "}
            Anthropic prohibits unauthorized subscription routing. Permission for personal use
            through Relmio is unresolved. <Link className="rm-link" href="/docs/claude-subscription#policy-risk">Read about the policy risk</Link>.
          </p>
          <p>
            <strong>SuperGrok</strong>{" "}<span className="rm-badge rm-badge--accent">Experimental</span>{" "}
            SpaceXSI (xAI) has not approved this use. Requests may use prepaid credit.{" "}
            <Link className="rm-link" href="/docs/vps-supergrok">Read the SuperGrok guide</Link>.
          </p>
        </div>
      )}
    </section>
  );
}
