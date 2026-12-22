import Link from "next/link";
import site from "../../site.module.css";
import { Figure } from "../ui/Figure";
import { classNames } from "../ui/classNames";
import { Icon, type IconName } from "../ui/Icon";
import { WhatYouNeed } from "../WhatYouNeed";
import styles from "./HowItWorks.module.css";

type Route = {
  label: string;
  icon: IconName;
  experimental?: boolean;
  text: string;
  note?: string;
  href: string;
  linkLabel: string;
};

// Route facts follow docs/architecture.md and each route's guide.
const n8nRoutes: Route[] = [
  {
    label: "n8n with ChatGPT sign-in",
    icon: "server",
    text: "Sign in with ChatGPT on this computer. Plan use and background workflows need separate approval. A private sidecar next to n8n keeps the sign-in.",
    note: "This unofficial preview does not create a Platform API key or guarantee model access. Whether OpenAI permits this use remains unresolved.",
    href: "/docs/n8n-configuration",
    linkLabel: "Read the n8n setup guide",
  },
  {
    label: "SuperGrok for n8n",
    icon: "box",
    experimental: true,
    text: "Use your SuperGrok plan in n8n through a private companion. It has its own official sign-in and never reads ChatGPT credentials.",
    note: "SpaceXSI (xAI) has not approved this use. A listed model may not support every tool.",
    href: "/docs/vps-supergrok",
    linkLabel: "Read the SuperGrok for n8n guide",
  },
  {
    label: "Claude for n8n",
    icon: "message",
    experimental: true,
    text: "Text replies from your own Claude plan through Claude Code. Sign in to official Claude Code in your own terminal.",
    note: "The VPS route and Hosting options are available from any wizard. The companion on this computer and the relmio claude commands require macOS or Linux. The VPS Claude page is untested on Windows.",
    href: "/docs/claude-subscription",
    linkLabel: "Read the Claude guide",
  },
  {
    label: "Local model for n8n",
    icon: "bot",
    text: "One CPU Ollama model from Relmio's catalog, on local Docker or your server. No provider sign-in or API key.",
    note: "CPU answers can be slow. A passed check proves a bounded inference, not a working workflow or tool calling.",
    href: "/docs/local-models",
    linkLabel: "Read the local model guide",
  },
  {
    label: "n8n Code Sandbox",
    icon: "terminal",
    text: "A private code sandbox for the n8n AI Assistant preview, with optional SearXNG search. You enter model credentials in n8n.",
    note: "The sandbox runner has root-level access to its host.",
    href: "/docs/ai-assistant#what-the-wizard-changes",
    linkLabel: "Read the AI Assistant guide",
  },
];

const developerRoutes: Route[] = [
  {
    label: "SuperGrok OAuth",
    icon: "box",
    experimental: true,
    text: "A private Chat Completions endpoint for a trusted local backend. The official Grok CLI signs you in. The adapter sends its access token to the Grok CLI proxy.",
    note: "Proxy billing is unconfirmed. Requests may use prepaid credit.",
    href: "/docs/local-endpoints#supergrok-development-backends",
    linkLabel: "Read the SuperGrok OAuth guide",
  },
  {
    label: "Codex Chat Adapter",
    icon: "message",
    experimental: true,
    text: "A local POST /chat route for a backend you control. A local Relmio credential protects your ChatGPT sign-in.",
    note: "It is not an OpenAI-compatible Platform endpoint.",
    href: "/docs/local-endpoints#codex-chat-adapter-development-backends",
    linkLabel: "Read the Chat Adapter guide",
  },
  {
    label: "Codex App Server",
    icon: "network",
    experimental: true,
    text: "A local WebSocket relay for a trusted native Codex client you control. The client manages the App Server session.",
    note: "Its Relmio key grants access to local tools. Never share the key or expose the relay publicly.",
    href: "/docs/local-endpoints#codex-app-server-relay",
    linkLabel: "Read the App Server guide",
  },
];

function RouteList({ id, title, routes }: { id: string; title: string; routes: Route[] }) {
  return (
    <section className={classNames(styles.group, site.reveal)} aria-labelledby={id}>
      <h3 className={styles.groupTitle} id={id}>
        {title}
      </h3>
      <ul className={styles.routes}>
        {routes.map((route) => (
          <li key={route.label} className={styles.route}>
            <span className={styles.routeIcon}>
              <Icon name={route.icon} size="sm" />
            </span>
            <h4 className={styles.routeTitle}>
              {route.label}
              {route.experimental ? <> <span className="rm-badge rm-badge--accent">Experimental</span></> : null}
            </h4>
            <p className={styles.routeText}>{route.text}</p>
            {route.note ? <p className={styles.routeNote}>{route.note}</p> : null}
            <Link className={`rm-link rm-link--standalone ${styles.routeLink}`} href={route.href}>
              {route.linkLabel}
              <Icon name="arrow-right" size="xs" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "How it works" on the home page: how the pieces connect, what you need, and
    every route, for n8n and for developers. Server-rendered; the figure's one
    packet trip is CSS only. */
export function HowItWorks({ className }: { className?: string }) {
  return (
    <section className={className} id="how-it-works" aria-labelledby="how-title">
      <div className={`rm-container ${styles.layout}`}>
        <header className={classNames(styles.intro, site.reveal)}>
          <p className="rm-eyebrow">How it works</p>
          <h2 id="how-title" className={site.sectionTitle}>
            One private door between your plan and n8n.
          </h2>
          <p className="rm-lede">
            You sign in to your AI plan. A private companion runs alongside n8n,
            which uses a Relmio key to reach it. Your existing n8n stays unchanged.
          </p>
        </header>
        <WhatYouNeed headingLevel={3} className={classNames(styles.needs, site.reveal)} />
        <Figure
          name="connect"
          label="How the pieces connect: the private companion on your server keeps your sign-in and publishes no host port. Your existing n8n uses a Relmio key to reach it over the Docker network."
          className={styles.figure}
        />
        <div className={styles.groups}>
          <RouteList id="routes-n8n" title="For n8n" routes={n8nRoutes} />
          <RouteList id="routes-developers" title="For developers" routes={developerRoutes} />
        </div>
        <p className={classNames(styles.claudeNotice, "rm-small", "rm-muted")}>
          Claude is experimental. Not affiliated with or endorsed by Anthropic. For your own
          personal use only. Permission for this use remains unresolved.
          Since November 12, 2026, Anthropic&apos;s Usage Policy has prohibited providing access to Claude
          through unauthorized means, including services that route requests through consumer subscriptions.{" "}
          <Link className="rm-link" href="/docs/claude-subscription#policy-risk">Read about the policy risk</Link>
        </p>
      </div>
    </section>
  );
}
