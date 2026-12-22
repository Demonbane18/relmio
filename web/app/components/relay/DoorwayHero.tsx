"use client";

import { Pause, Play } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { classNames } from "../ui/classNames";
import styles from "./DoorwayHero.module.css";

const stillQuery = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onStoreChange: () => void) {
  const query = window.matchMedia(stillQuery);
  query.addEventListener("change", onStoreChange);
  return () => query.removeEventListener("change", onStoreChange);
}

/** The stage for the home page's Doorway scene, passed in as `children` so the
    drawing stays server-rendered. The scene is decoration; the headline and
    sub-line above it carry the meaning.

    All motion is CSS (World.module.css). One flag, `data-scene-running`, holds
    it while the reader has paused it or it is out of view; browsers stop it in
    hidden tabs by themselves. With reduced motion the scene is a complete still. */
export function DoorwayHero({ className, children }: { className?: string; children: ReactNode }) {
  const stageRef = useRef<HTMLElement>(null);
  const [paused, setPaused] = useState(false);
  const [inView, setInView] = useState(false);
  const still = useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(stillQuery).matches,
    () => false,
  );
  const running = inView && !paused && !still;

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.15 });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  // The mascot looks at the mouse. The stylesheet turns the two numbers into
  // small transforms; touch leaves them at rest.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !running) return;
    const look = (x: number, y: number) => {
      stage.style.setProperty("--look-x", x.toFixed(2));
      stage.style.setProperty("--look-y", y.toFixed(2));
    };
    const onPointerMove = ({ clientX, clientY, pointerType }: PointerEvent) => {
      if (pointerType !== "mouse") return;
      look((clientX / window.innerWidth) * 2 - 1, (clientY / window.innerHeight) * 2 - 1);
    };
    const rest = () => look(0, 0);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", rest);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", rest);
      rest();
    };
  }, [running]);

  return (
    <figure ref={stageRef} className={classNames(styles.stage, className)} data-scene-running={running}>
      <div className={styles.art}>
        {children}
        {/* Role labels are page text, so they stay readable at every width.
            The sub-line above the scene names the same roles. */}
        <div aria-hidden="true">
          <span className={`${styles.role} ${styles.rolePlan}`}>Your AI plan</span>
          <span className={`${styles.role} ${styles.roleRelmio}`}>Relmio</span>
          <span className={`${styles.role} ${styles.roleN8n}`}>Your n8n</span>
        </div>
      </div>

      <button
        type="button"
        className={`rm-button rm-button--sm ${styles.pauseButton}`}
        aria-label={still ? "Motion off: reduced motion" : paused ? "Play animation" : "Pause animation"}
        disabled={still}
        onClick={() => setPaused(!paused)}
      >
        {paused ? <Play aria-hidden="true" size={16} strokeWidth={1.75} /> : <Pause aria-hidden="true" size={16} strokeWidth={1.75} />}
        {still ? "Motion off" : paused ? "Play" : "Pause"}
      </button>
    </figure>
  );
}
