import styles from "./BrandMark.module.css";
import { classNames } from "./classNames";

/** The Relmio logo drawn inline, so its character can move. The shapes are the
    ones in src/ui/relmio-icon-rounded.svg; change both together. It is
    decoration: the brand link around it carries the name, and hover or keyboard
    focus on that link plays its short act. `greet` adds two blinks after the
    page loads. */
export function BrandMark({ greet = false }: { greet?: boolean }) {
  return (
    <svg
      className={classNames("rm-brand__logo", styles.mark, greet && styles.greet)}
      viewBox="0 0 512 512"
      width={32}
      height={32}
      aria-hidden="true"
      focusable="false"
    >
      <rect className={styles.sage} width="512" height="512" />
      <path className={styles.inside} d="M96 512V256A160 160 0 0 1 416 256V512Z" />
      <g className={styles.stage}>
        <g className={styles.character}>
          <path className={styles.teal} d="M144 512V272A112 112 0 0 1 368 272V512Z" />
          <g className={`${styles.eyes} ${styles.cream}`}>
            <circle cx="200" cy="264" r="24" />
            <circle cx="312" cy="264" r="24" />
          </g>
        </g>
      </g>
      <path
        className={styles.cream}
        d="M64 512V256A192 192 0 0 1 448 256V512H384V256A128 128 0 0 0 128 256V512Z"
      />
    </svg>
  );
}
