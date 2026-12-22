import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "./components/ui/Icon";
import { doorway } from "./components/ui/SiteFooter";
import styles from "./site.module.css";

export const metadata: Metadata = {
  title: "Page not found | Relmio",
  alternates: { canonical: null },
  openGraph: { url: null },
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main id="main-content" className="rm-app__main" tabIndex={-1}>
      <div className={`rm-container ${styles.page}`}>
        {/* The home scene's doorway, empty: the mascot is elsewhere. */}
        <svg className={styles.art} viewBox="-12 -12 266 260" aria-hidden="true">
          <ellipse className={styles.shadow} cx="121" cy="226" rx="132" ry="12" />
          <path className={`${styles.doorway} ${styles.doorwaySide}`} transform="translate(18 -6)" d={doorway} />
          <path className={styles.doorway} d={doorway} />
        </svg>
        <div className={styles.copy}>
          <p className="rm-eyebrow">404</p>
          <h1 className={styles.title}>Page not found</h1>
          <p className="rm-lede">That address does not lead to a page here.</p>
          <div className={styles.actions}>
            <Link className="rm-button rm-button--primary" href="/">
              <Icon name="home" size="sm" />
              Home
            </Link>
            <Link className="rm-button" href="/install">
              Install
            </Link>
            <Link className="rm-button" href="/docs">
              Docs
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
