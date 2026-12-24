import { pageMetadata } from "../page-metadata";
import Link from "next/link";
import { CopyCommand } from "../components/CopyCommand";
import { classNames } from "../components/ui/classNames";
import { CopyButton } from "../components/ui/CopyButton";
import { Icon } from "../components/ui/Icon";
import { WhatYouNeed } from "../components/WhatYouNeed";
import site from "../site.module.css";
import styles from "./install.module.css";

export const metadata = pageMetadata(
  "Install Relmio for self-hosted n8n",
  "Install the local Relmio wizard with Homebrew, macOS/Linux, PowerShell, Command Prompt, or NPX. Review the plan before Relmio writes to your server.",
  "/install",
);

const assistantCommand = "npx --yes --ignore-scripts --maxsockets=1 relmio@latest assistant";

const steps = [
  ["Choose your terminal", "Pick the command that matches the computer in front of you."],
  [
    "Run it on your computer",
    "Run Relmio on your own computer, not inside the n8n container. Discovery is read-only.",
  ],
  [
    "Approve before writes",
    "Confirm the server fingerprint and the exact plan. Relmio never edits, rebuilds or restarts your existing n8n container.",
  ],
] as const;

export default function InstallPage() {
  return (
    <main id="main-content" className="rm-app__main" tabIndex={-1}>
      <div className={`rm-container ${styles.page}`}>
        <section className={styles.intro} aria-labelledby="install-title">
          <p className="rm-eyebrow">Self-hosted n8n · local installer</p>
          <div className={styles.introGrid}>
            <h1 className={styles.title} id="install-title">
              Install Relmio on your computer.
            </h1>
            <p className={styles.lede}>
              Connect a compatible self-hosted n8n setup from your own computer. Relmio
              inspects the target first. You approve the exact plan before it writes to your server.
            </p>
          </div>
          <div className="rm-cluster">
            <a className="rm-button rm-button--primary" href="#install-command">
              Choose your terminal
              <Icon name="terminal" size="sm" />
            </a>
          </div>
        </section>

        <WhatYouNeed headingLevel={2} showProviderRisks />

        <section
          className={styles.toolbox}
          id="install-command"
          data-install-toolbox
          aria-labelledby="install-method-title"
        >
          <header className={styles.toolboxHeading}>
            <p className="rm-eyebrow">Start locally</p>
            <h2 className={site.sectionTitle} id="install-method-title">
              Choose an installation method
            </h2>
          </header>
          <CopyCommand />
          <ol className={styles.steps} aria-label="Installation sequence">
            {steps.map(([title, text]) => (
              <li key={title}>
                <strong>{title}</strong>
                <span>{text}</span>
              </li>
            ))}
          </ol>
        </section>

        <section className={classNames(styles.afterRun, site.reveal)} aria-labelledby="after-run-title">
          <h2 className={styles.referenceTitle} id="after-run-title">
            After you run the command
          </h2>
          {/* Drawn frames, not screenshots, so they stay true to the current
              release. The step text carries the meaning. */}
          <ol className={styles.frames}>
            <li>
              <div className={classNames(styles.frame, styles.frameTerminal)} aria-hidden="true">
                <span className={styles.frameDots} />
                <strong>Relmio</strong>
                <span className={styles.frameMuted}>Keep this Terminal window open</span>
                <span className={classNames(styles.frameBar, styles.frameBarShort)} />
              </div>
              <strong>Relmio starts in your terminal</strong>
              <span>With Homebrew, run <code>relmio</code> after installation. Keep the terminal open while you use the wizard.</span>
            </li>
            <li>
              <div className={styles.frame} aria-hidden="true">
                <span className={styles.frameChrome}>
                  <span className={styles.frameDots} />
                  <span className={styles.frameAddress}>127.0.0.1</span>
                </span>
                <span className={styles.frameBar} />
                <span className={classNames(styles.frameBar, styles.frameBarShort)} />
                <span className={styles.frameBlock} />
              </div>
              <strong>Your browser opens the wizard</strong>
              <span>It runs at 127.0.0.1, only on this computer.</span>
            </li>
            <li>
              <div className={styles.frame} aria-hidden="true">
                <strong className={styles.frameTitle}>Where is your n8n?</strong>
                {[true, false, false].map((selected, index) => (
                  <span key={index} className={classNames(styles.frameChoice, selected && styles.frameChoiceSelected)}>
                    <span className={styles.frameChoiceIcon} />
                    <span className={classNames(styles.frameBar, index === 1 && styles.frameBarShort)} />
                  </span>
                ))}
              </div>
              <strong>Choose your setup</strong>
              <span>Answer one question per screen. Relmio writes to your server only after you press Install.</span>
            </li>
          </ol>
        </section>

        <section
          className={classNames(styles.assistant, site.reveal)}
          aria-labelledby="assistant-launch-title"
        >
          <div className={styles.assistantCopy}>
            <p className="rm-eyebrow">n8n AI Assistant companion</p>
            <h2 className={styles.assistantTitle} id="assistant-launch-title">
              Launch its own local wizard
            </h2>
            <Link className={`rm-link rm-link--standalone ${styles.guideLink}`} href="/docs/ai-assistant">
              Read the guide
              <span className="rm-visually-hidden"> for the n8n AI Assistant</span>
              <Icon name="arrow-right" size="xs" />
            </Link>
          </div>
          <div className={`rm-terminal ${styles.assistantCommand}`}>
            <pre className="rm-terminal__body">
              <span className="rm-terminal__prompt" aria-hidden="true">
                $
              </span>
              <code id="assistant-install-command">{assistantCommand}</code>
            </pre>
            <CopyButton targetId="assistant-install-command" label="AI Assistant command" />
          </div>
        </section>

        <section
          className={classNames(styles.reference, site.reveal)}
          aria-labelledby="install-details-title"
        >
          <h2 className={styles.referenceTitle} id="install-details-title">
            Install details
          </h2>
          <div className={styles.disclosureGrid}>
            <details className="rm-disclosure">
              <summary>Dashboard commands</summary>
              <div className="rm-disclosure__body">
                <p>
                  A persistent Homebrew or global npm install adds{" "}
                  <code>relmio start</code>, <code>relmio status</code>,{" "}
                  <code>relmio open</code> and <code>relmio stop</code>.
                </p>
                <p>
                  Stop ends only Relmio&apos;s dashboard process. It never stops n8n or a
                  managed companion.
                </p>
              </div>
            </details>
            <details className="rm-disclosure">
              <summary>Runtime and Node.js</summary>
              <div className="rm-disclosure__body">
                <p>
                  Direct installers reuse an installed Node.js 24 (24.24.0 or newer) or
                  Node.js 26 (26.15.1 or newer) when npx is in the same folder. They
                  check only the node your shell runs. Otherwise they say why, download
                  and verify a temporary official runtime, run the one-shot wizard in
                  the foreground and remove that runtime afterward.
                </p>
                <p>
                  NPX needs Node.js 24 (24.24.0 or newer) or Node.js 26 (26.15.1 or
                  newer). These versions carry the Node.js security fixes of December
                  2026; Relmio warns on any other version.
                </p>
              </div>
            </details>
            <details className="rm-disclosure">
              <summary>Homebrew and WinGet</summary>
              <div className="rm-disclosure__body">
                <p>
                  Homebrew is public through <code>Demonbane18/relmio</code>. Its
                  installer command trusts only the Relmio formula, not the whole tap.
                </p>
                <p>
                  WinGet remains hidden until Microsoft accepts the catalog pull request
                  and the public catalog updates.
                </p>
              </div>
            </details>
            <details className="rm-disclosure">
              <summary>Sign-in and tokens</summary>
              <div className="rm-disclosure__body">
                <p>
                  Codex and SuperGrok keep separate sign-in sessions. Experimental SuperGrok setup works with
                  local apps and private local or VPS n8n companions without a ChatGPT
                  credential.
                </p>
                <p>
                  Signing in with ChatGPT and allowing plan use are separate steps. Tokens expire.
                  Relmio refreshes its own registration and does not import your personal Codex login.{" "}
                  <a
                    className="rm-link"
                    href="https://learn.chatgpt.com/docs/auth"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Read the authentication guide
                    <Icon name="external" size="xs" className={styles.externalIcon} />
                    <span className="rm-visually-hidden"> (opens in a new tab)</span>
                  </a>
                </p>
              </div>
            </details>
          </div>
        </section>

        <nav className={styles.closing} aria-label="Next steps">
          <Link className="rm-button" href="/">
            <Icon name="arrow-left" size="sm" />
            Back to Relmio
          </Link>
          <div className={styles.closingLinks}>
            <Link className="rm-link rm-link--standalone" href="/#security">
              Review the safety boundary
            </Link>
            <Link className="rm-link rm-link--standalone" href="/docs/getting-started">
              Follow the setup guide
            </Link>
          </div>
        </nav>
      </div>
    </main>
  );
}
