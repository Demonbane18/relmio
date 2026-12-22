import { classNames } from "../ui/classNames";
import styles from "./World.module.css";

/** A close-up: the message at n8n, at Relmio's door, or at the AI plan. */
export type Stop = "n8n" | "relmio" | "plan";

// Shapes drawn twice, once filled and once as the outline above their shading.
const cloud =
  "M150 330A52 52 0 0 1 142 228A60 60 0 0 1 222 148A102 102 0 0 1 418 146A70 70 0 0 1 482 264A40 40 0 0 1 446 330Z";
// The mascot's body from the brand vectors (docs/images/brand/relmio-banner-animated.svg).
const body = "M0 126V47C0 17 18 0 48 0s48 17 48 47v79z";

const trees = [
  { x: -190, y: 575, size: 1.05, leaf: styles.leaf },
  { x: 170, y: 600, size: 1.15, leaf: styles.ochre },
  { x: 552, y: 524, size: 0.84, leaf: styles.leaf },
  { x: 1122, y: 500, size: 0.62, leaf: styles.ochre },
  { x: 1580, y: 606, size: 1.1, leaf: styles.ochre },
  { x: 1810, y: 585, size: 0.9, leaf: styles.leaf },
];

const stars = [[-220, 90, 1], [40, 92, 1], [560, 70, 0.8], [1050, 96, 0.9], [980, 200, 0.6], [1250, 120, 1], [1850, 110, 0.9]];
const sparkles = [[112, 118, 1.7], [506, 104, 2.1], [560, 250, 1.4]];
const star = "M0-10L2.8-2.8 10 0 2.8 2.8 0 10-2.8 2.8-10 0-2.8-2.8Z";

/** Staggers repeated parts. `--at` is when the whole action starts. */
const after = (milliseconds: number) => ({ animationDelay: `calc(var(--at, 0ms) + ${milliseconds}ms)` });

/** Body, shading and outline. Eyes and accessories go on top. */
function Mascot({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <g className={className}>
      <g transform="scale(1.55) translate(-48 -126)">
        <path className={styles.teal} d={body} />
        <path className={styles.tealShade} d="M64 3C84 9 96 25 96 47V126H79V54C79 30 76 14 64 3Z" />
        <path className={styles.outline} strokeWidth="3" d={body} />
        {children}
      </g>
    </g>
  );
}

/** Relmio's world in one flat drawing: the AI plan as a cloud, the private
    doorway with the mascot, and n8n as a workshop, joined by one road.

    Without `stop` it is the wide home scene. It loops the message trip inside an
    ancestor with `data-scene-running` and is a complete still anywhere else. With
    `stop` the camera moves in on one place, which then acts once. Decoration only:
    put the meaning in nearby text. It fills its container and its hills run past
    both sides, so the container must clip. The stylesheet lists the beats. */
export function World({ stop, className }: { stop?: Stop; className?: string }) {
  return (
    <svg
      className={classNames(styles.world, className)}
      data-stop={stop}
      viewBox="0 0 1600 680"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <g className={styles.camera}>
        <g className={`${styles.night} ${styles.sky}`}>
          <path className={styles.moon} d="M1500 36A50 50 0 1 0 1548 104A56 56 0 0 1 1500 36Z" />
          {stars.map(([x, y, size]) => (
            <path key={x} className={styles.moon} transform={`translate(${x} ${y}) scale(${size})`} d={star} />
          ))}
        </g>

        <path
          className={styles.hillFar}
          d="M-1400 452C-1000 372-500 432-60 396C180 376 420 372 640 424C820 466 980 470 1120 446C1300 416 1500 408 1700 436C2100 492 2500 392 3000 440V1100H-1400Z"
        />
        <path
          className={styles.hillMid}
          d="M-1400 520C-900 560-500 430-100 446C160 456 330 500 560 492C860 482 1080 452 1340 458C1700 466 2200 540 3000 470V1100H-1400Z"
        />
        <path
          className={styles.hillNear}
          d="M-1400 600C-900 520-400 580-40 556C260 536 480 560 760 580C1040 600 1300 560 1640 574C2100 592 2500 540 3000 600V1100H-1400Z"
        />
        <path
          className={styles.road}
          d="M1240 512C1240 554 1110 546 960 546H640C540 546 456 556 428 528C404 504 474 486 470 454C466 428 420 418 372 418C412 424 432 436 430 454C426 480 324 480 314 530C304 586 430 600 640 598H960C1150 602 1304 592 1306 512Z"
        />
        <path className={styles.trail} d="M358 410C330 398 312 374 308 344" />

        {trees.map(({ x, y, size, leaf }) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${size})`}>
            <path className={styles.outline} d="M0 0V-30" />
            <g className={styles.sway}>
              <path className={`${leaf} ${styles.ink}`} d="M0-22C-36-44-30-84 0-124C30-84 36-44 0-22Z" />
              <path className={styles.outline} strokeWidth="3" d="M0-22V-88M0-46L-12-58M0-60L12-72" />
            </g>
          </g>
        ))}

        {/* Your n8n: the workshop. */}
        <ellipse className={styles.shadow} cx="1340" cy="520" rx="190" ry="12" />
        {[0, 1].map((puff) => (
          <g key={puff} transform={`translate(${1406 + puff * 14} 178)`}>
            <circle className={`${styles.puff} ${styles.cloud} ${styles.ink}`} style={after(puff * 320)} r="15" />
          </g>
        ))}
        <path className={`${styles.wall} ${styles.ink}`} d="M1386 210H1426V300H1386Z" />
        <rect className={`${styles.roof} ${styles.ink}`} x="1377" y="194" width="58" height="22" rx="6" />
        <path className={`${styles.wallShade} ${styles.ink}`} d="M1368 346H1472V516H1368Z" />
        <path className={`${styles.wall} ${styles.ink}`} d="M1184 352L1276 268L1368 352V516H1184Z" />
        <path className={`${styles.roofShade} ${styles.ink}`} d="M1276 244L1408 248L1500 344L1384 352Z" />
        <path className={`${styles.roof} ${styles.ink}`} d="M1158 346L1276 240L1394 346L1378 364L1276 272L1174 364Z" />
        <path className={`${styles.door} ${styles.ink}`} d="M1240 516V450A33 33 0 0 1 1306 450V516Z" />
        <path className={styles.outline} strokeWidth="3" d="M1262 514V422M1284 514V422" />
        <circle className={`${styles.butter} ${styles.ink}`} strokeWidth="3" cx="1295" cy="482" r="4.5" />
        <g transform="translate(1276 344)">
          <g className={styles.gear}>
            <path
              className={`${styles.butter} ${styles.ink}`}
              d="M-6.2-25.3L-5.2-34.6H5.2L6.2-25.3L13.5-22.2L20.8-28.2L28.2-20.8L22.2-13.5L25.3-6.2L34.6-5.2V5.2L25.3 6.2L22.2 13.5L28.2 20.8L20.8 28.2L13.5 22.2L6.2 25.3L5.2 34.6H-5.2L-6.2 25.3L-13.5 22.2L-20.8 28.2L-28.2 20.8L-22.2 13.5L-25.3 6.2L-34.6 5.2V-5.2L-25.3-6.2L-22.2-13.5L-28.2-20.8L-20.8-28.2L-13.5-22.2Z"
            />
            <circle className={`${styles.wall} ${styles.ink}`} r="11" />
          </g>
        </g>
        <rect className={`${styles.window} ${styles.ink}`} x="1398" y="396" width="46" height="52" rx="5" />
        <path className={styles.outline} strokeWidth="3" d="M1421 396V448M1398 422H1444" />
        <path className={`${styles.leaf} ${styles.ink}`} d="M1444 524A25 25 0 0 1 1466 482A30 30 0 0 1 1518 478A25 25 0 0 1 1534 524Z" />

        {/* The message: coral on the way to the plan, yellow on the way back. */}
        <g className={styles.message}>
          <circle className={`${styles.request} ${styles.ink}`} r="22" />
          <circle className={`${styles.reply} ${styles.ink}`} r="22" />
          <path className={styles.shine} d="M-11-7A14 14 0 0 1-1-14" />
        </g>

        {/* Your AI plan: the cloud. */}
        <g className={styles.drift}>
          {sparkles.map(([x, y, size], index) => (
            <g key={x} transform={`translate(${x} ${y}) scale(${size})`}>
              <path className={`${styles.sparkle} ${styles.butter} ${styles.ink}`} style={after(index * 90)} strokeWidth="2" d={star} />
            </g>
          ))}
          <g transform="translate(306 330)">
            <g className={styles.gulp}>
              <g transform="translate(-306 -330)">
                <path className={styles.cloud} d={cloud} />
                <path
                  className={styles.cloudShade}
                  d="M102 294Q150 318 206 286Q262 330 336 288Q404 322 444 240Q470 226 488 232A70 70 0 0 1 480 263A38 38 0 0 1 446 328H150A50 50 0 0 1 102 294Z"
                />
                <path className={styles.outline} d={cloud} />
              </g>
            </g>
          </g>
        </g>

        {/* Relmio: the doorway, the mascot and the key check. */}
        <path
          className={`${styles.creamShade} ${styles.ink}`}
          d="M662 590V306A164 164 0 0 1 990 306V590H926V306A100 100 0 0 0 726 306V590Z"
        />
        <path className={`${styles.cream} ${styles.ink}`} d="M596 604L624 584H1026L1004 604Z" />
        <g transform="translate(806 596)">
          <ellipse className={`${styles.shadow} ${styles.mascotShadow}`} rx="82" ry="7" />
          <Mascot className={`${styles.day} ${styles.hop}`}>
            <g className={styles.look}>
              <g className={styles.follow}>
                <g className={styles.open} transform="translate(0 47)">
                  <g className={styles.blink}>
                    <circle className={styles.cream} cx="30" r="10" />
                    <circle className={styles.cream} cx="66" r="10" />
                  </g>
                </g>
              </g>
            </g>
            <path className={`${styles.lids} ${styles.happy}`} d="M20 51Q30 37 40 51M56 51Q66 37 76 51" />
          </Mascot>
        </g>
        <path
          className={`${styles.cream} ${styles.ink}`}
          d="M636 598V314A164 164 0 0 1 964 314V598H900V314A100 100 0 0 0 700 314V598Z"
        />
        {/* Asleep at night, in front of the doorway so the cap can hang over it. */}
        <g transform="translate(806 596)">
          <Mascot className={`${styles.night} ${styles.breathe}`}>
            <path className={styles.lids} d="M21 45Q30 53 39 45M57 45Q66 53 75 45" />
            <path
              className={`${styles.cap} ${styles.ink}`}
              strokeWidth="3"
              d="M4 12Q10-24 48-28Q86-31 98-5L111 10Q90 8 82-5Q73-13 66-6L91 12Z"
            />
            <path className={styles.lids} d="M22 8Q26-12 43-23M48 8Q50-5 59-12" />
            <rect className={`${styles.cream} ${styles.ink}`} strokeWidth="3" x="1" y="8" width="94" height="13" rx="6.5" />
            <circle className={`${styles.cream} ${styles.ink}`} strokeWidth="3" cx="111" cy="11" r="7" />
          </Mascot>
        </g>
        <path className={`${styles.creamShade} ${styles.ink}`} d="M1004 604L1026 584V612L1004 634Z" />
        <rect className={`${styles.step} ${styles.ink}`} x="596" y="604" width="408" height="30" rx="4" />
        <g className={`${styles.night} ${styles.snore}`}>
          <text x="1010" y="418" fontSize="30">z</text>
          <text x="1040" y="384" fontSize="38">z</text>
          <text x="1076" y="342" fontSize="48">Z</text>
        </g>
        <g transform="translate(1046 540)">
          <g className={styles.check}>
            <path
              className={`${styles.cream} ${styles.ink}`}
              d="M-10-14H-20A14 14 0 0 1-34-28V-56A14 14 0 0 1-20-70H20A14 14 0 0 1 34-56V-28A14 14 0 0 1 20-14H10L0 0Z"
            />
            {/* Lucide key and check. */}
            <g className={styles.outline} transform="translate(-20.4 -62.4) scale(1.7)" strokeWidth="2.2">
              <path
                className={styles.key}
                d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4zM16.5 7.5h.01"
              />
              <path className={styles.tick} d="M20 6 9 17l-5-5" />
            </g>
          </g>
        </g>

        <path
          className={styles.tufts}
          d="M96 640q-4-14-13-18m13 18v-24m0 24q4-14 13-18M470 640q-4-14-13-18m13 18v-24m0 24q4-14 13-18M1130 636q-4-14-13-18m13 18v-24m0 24q4-14 13-18M1420 620q-4-14-13-18m13 18v-24m0 24q4-14 13-18"
        />
      </g>
    </svg>
  );
}
