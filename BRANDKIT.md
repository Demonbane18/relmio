# Relmio brand kit

Relmio opens a door between the AI accounts people already use and the tools
where they work. The brand is friendly and calm: a small green character in a
cream doorway, set on soft sage. The interface pairs pastel green with warm
black: a pastel green light theme and a black dark theme with a pastel green accent.
Use this kit with [DESIGN.md](DESIGN.md), which explains how the interface uses
these values.

## Name

- Write **Relmio** in prose and `relmio` for the command and package.
- Older remote paths, Docker names, marker files and credential locations keep
  the `n8n-openai-oauth` name for compatibility. Use it only where an existing
  path or resource requires it.
- Product labels stay exact: n8n with ChatGPT sign-in, SuperGrok OAuth, n8n
  Code Sandbox, Codex Chat Adapter, Codex App Server, Local model.

## Logo

![Relmio logo](docs/images/brand/relmio-logo.png)

The logo is a teal two-eyed character inside a cream arch on a sage square. It
is flat and symmetrical, with a thin gap of darker sage (`#56705a`) between the
character and the arch. The 512-unit drawing sits on a 16-unit grid, so its
straight edges stay sharp at 32 px.

Every file comes from one vector, `src/ui/relmio-icon-rounded.svg`. This version
was explored with Higgsfield image models on 2026-12-22, then drawn by hand as
vectors.

| File | Use |
| --- | --- |
| `src/ui/relmio-icon-rounded.svg` | The source of every file below, and the favicon; 112/512 corner radius |
| `src/ui/relmio-icon.png` (512 x 512 PNG) | Master image with square corners: social images and app icons |
| `src/ui/relmio-icon-96.png` (96 x 96 PNG) | Top bar of the wizard (shown at 32 px) |
| `docs/images/brand/relmio-logo.png`, `relmio-logo-rounded.svg` | Copies for documentation |
| `web/public/relmio-icon.png`, `relmio-icon-96.png`, `relmio-icon-rounded.svg` | Generated copies for the website (`npm run ui:sync`) |
| `web/public/favicon.ico` | The 96 px PNG, for browsers that ask for `/favicon.ico` |
| `web/app/components/ui/BrandMark.tsx` | The same shapes drawn inline in the website's top bar and footer |

To change the logo, edit the vector and the matching shapes in `BrandMark.tsx`.
Then, with the packages in `web/` installed, run this from the repository root to
rebuild every copy:

```sh
cd web && node --input-type=module <<'EOF' && npm run ui:sync
import { copyFile, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const logo = "../src/ui/relmio-icon";
const docs = "../docs/images/brand/relmio-logo";
// The PNGs fill the square, so the rounded corners go.
const square = Buffer.from((await readFile(`${logo}-rounded.svg`, "utf8")).replace('rx="112"', 'rx="0"'));
await sharp(square).removeAlpha().png({ palette: true, colours: 16, dither: 0, effort: 10, compressionLevel: 9 }).toFile(`${logo}.png`);
// Full color, not a palette: Firefox rejects a palette PNG inside an .ico.
const small = await sharp(square).resize(96).removeAlpha().png({ compressionLevel: 9 }).toBuffer();
await writeFile(`${logo}-96.png`, small);
// The .ico is a 22-byte header for one 96 px, 24-bit image, then that PNG.
const header = Buffer.from("00000100010060600000010018000000000016000000", "hex");
header.writeUInt32LE(small.length, 14);
await writeFile("public/favicon.ico", Buffer.concat([header, small]));
await copyFile(`${logo}.png`, `${docs}.png`);
await copyFile(`${logo}-rounded.svg`, `${docs}-rounded.svg`);
EOF
```

Rules:

- Use the files as they are. Do not redraw, recolor, outline, rotate, stretch,
  crop further, animate or add effects.
- Keep it square. Minimum size 20 px on screen; use 32 px in the top bar,
  where the interface rounds its corners by a quarter of its width.
- Leave clear space of at least one quarter of the logo width on every side.
- Place it on the canvas or surface colors in either theme. Do not put it on
  busy illustration or photos.
- Next to the logo, set the name in Bricolage Grotesque ExtraBold.

### Animated mark

Only Relmio's website moves the logo, in its top bar and footer. The files and
the local wizard stay still.

- When a page loads, the character in the top bar blinks twice.
- Hover or keyboard focus on the brand link plays one act of about 3 seconds:
  the character ducks out of sight, pops back, blinks twice and glances both
  ways. It finishes even if the pointer leaves early.
- Nothing loops, and only the character moves.
- Touch screens get the two blinks only. With reduced motion the logo is still.

## Mascot and illustration

The mascot is the green character from the logo. It has two eyes and no mouth.
Its cream doorway is a separate object, so the mascot can stand in, near or
outside it.

- The animated banner (`docs/images/brand/relmio-banner-animated.svg`) is an
  original vector drawing that follows the art direction study in
  `design-system/relmio/assets/relmio-banner-imagegen-source.png`.
- The website's scene (`web/app/components/relay/World.tsx`) is an original
  vector drawing. Its layout and the timing of its hop, gulp and blinks were
  studied with Higgsfield image and video models on 2026-12-22, then drawn and
  keyframed by hand. No generated image or video ships.
- Scenes use the doorway, a cloud and a workshop. Keep shapes soft
  and rounded, with flat fills, one shade per object and a dark ink outline.
- Scene backdrops follow the interface: a pastel green sky over darker green
  hills by day, a black sky with charcoal hills by night. Keep the day greens
  on the yellow side of green so the teal mascot stands apart. The mascot stays
  teal and the doorway stays cream in both.
- Night scenes may add a moon, stars, a lit window and a blue sleep cap with
  closed eyes. Day scenes use open, blinking eyes.
- Illustration is decoration. Hide it from assistive technology and put any
  meaning in nearby text.
- The shared figures in `src/ui/figures` explain setup steps in the same style:
  soft rounded tiles with muted ink outlines, sage and gold line icons, the
  cream doorway with the teal mascot, and labels in real text. They follow the
  theme; see [DESIGN.md](DESIGN.md#figures).

## Color

Brand constants do not change with the theme. Use them in illustration, never
for interface state.

| Name | Hex | Source |
| --- | --- | --- |
| Sage | `#8fa58b` | Logo background |
| Sage light | `#b0c0a6` | Lighter sage for illustration |
| Sage deep | `#56705a` | Inside the logo's doorway |
| Cream | `#f6f0e9` | Doorway and eyes |
| Mascot teal | `#087f7b` | Mascot body |
| Mascot teal deep | `#047c79` | Darker teal for illustration |
| Pine | `#12211f` | Ink and outlines |

Interface palette. CSS variables live in `src/ui/relmio-ui.css`. The light
theme is pastel green with warm black ink. The dark theme is black with warm
white ink and no green tint. The accent swaps between them: black buttons with
pale green text in light, pastel green buttons with black text in dark. The
dark accent uses the same hue as the light theme's greens. Success uses a
cooler green than the accent and the light theme's surfaces, so a success
notice does not look like an info notice or an action. Teal is reserved for
the logo and mascot.

| Token | Light | Dark |
| --- | --- | --- |
| `--rm-canvas` | `#e5f4ce` | `#0c0c0b` |
| `--rm-surface` | `#f4fbe3` | `#171715` |
| `--rm-surface-muted` | `#dcedc0` | `#21201d` |
| `--rm-surface-sunken` | `#d1e6b2` | `#070706` |
| `--rm-ink` | `#1d1b16` | `#f6f3e8` |
| `--rm-ink-muted` | `#515242` | `#b9b4a6` |
| `--rm-ink-subtle` | `#5f614d` | `#948f81` |
| `--rm-line` | `#cadfac` | `#2b2a26` |
| `--rm-line-strong` | `#afc88d` | `#3e3c37` |
| `--rm-field-line` | `#727959` | `#757164` |
| `--rm-accent` | `#1d1b16` | `#ccf394` |
| `--rm-accent-hover` | `#36322a` | `#d6f7a8` |
| `--rm-on-accent` | `#ebf8cf` | `#161512` |
| `--rm-accent-soft` | `#cae7a3` | `#222a16` |
| `--rm-accent-line` | `#8bae5d` | `#516631` |
| `--rm-accent-ink` | `#41591d` | `#ccf394` |
| `--rm-focus` | `#1d1b16` | `#ccf394` |
| `--rm-success` / soft | `#186739` / `#d9f6e0` | `#86d39a` / `#13241a` |
| `--rm-warning` / soft | `#9a4a00` / `#ffdfc0` | `#ffb36b` / `#2e1f10` |
| `--rm-danger` / soft | `#b42318` / `#fde0dc` | `#ff9a8f` / `#2e1615` |
| `--rm-terminal-bg` / fg / prompt | `#141413` / `#f5f1e3` / `#bdec74` | same |
| `--rm-figure-sage` | `#46704f` | `#8fa58b` |
| `--rm-figure-gold` | `#7d6200` | `#e3c15f` |

Measured contrast (WCAG 2.2 ratio):

| Pair | Light | Dark |
| --- | --- | --- |
| Ink on canvas | 14.88 | 17.62 |
| Muted ink on surface | 7.50 | 8.67 |
| Muted ink on canvas | 6.89 | 9.45 |
| Subtle ink on surface | 5.98 | 5.56 |
| Form control border on surface | 4.30 | 3.68 |
| Primary button on surface | 16.18 | 14.37 |
| Text on primary button | 15.45 | 14.62 |
| Accent ink on accent soft | 5.79 | 11.92 |
| Focus ring on canvas | 14.88 | 15.67 |
| Success on success soft | 5.99 | 9.11 |
| Warning on warning soft | 4.94 | 9.03 |
| Danger on danger soft | 5.28 | 8.27 |
| Figure caption (sage) on figure zone | 4.58 | 6.15 |
| Figure gold line on canvas | 5.02 | 11.24 |
| Terminal text on terminal | 16.30 | 16.30 |

Recheck these pairs when a token changes. Text needs 4.5:1; large text, icons
and control borders need 3:1.

## Typography

| Family | Role | File | License |
| --- | --- | --- | --- |
| Bricolage Grotesque, weights 700 to 800 | Name, display and page titles | `src/ui/fonts/bricolage-grotesque-latin.woff2` | SIL OFL 1.1 (`BricolageGrotesque-OFL.txt`) |
| Geist, variable 100 to 900 | Body and interface | `src/ui/fonts/geist-latin.woff2` | SIL OFL 1.1 (`Geist-OFL.txt`) |
| System monospace | Commands, IDs, eyebrows | None; uses the platform font | Not applicable |

Both font files are the Latin subsets from Google Fonts, served from the app's
own origin. The web app receives copies through `npm run ui:sync`.

- Headings and buttons use sentence case.
- Display text sits tight (line height 1.02, tracking -0.025em). Body text uses
  line height 1.55 and at most 75 characters per line.
- Never use Bricolage for body text, labels or long sentences.

## Icons

Relmio uses [Lucide](https://lucide.dev) outline icons at a 1.75 stroke, plus
the GitHub mark for the repository link. The kit embeds them as masks, so they
take the current text color: `<span class="rm-icon rm-icon--server"
aria-hidden="true"></span>`. Sizes: 14, 16, 18 (default) and 22 px. Licenses
are in NOTICE.

Do not mix icon sets, fill outline icons, or use emoji as icons. One
exception: the hosted site footer's X, LinkedIn, YouTube and Facebook links use
filled brand marks from `simple-icons@13.21.0` (CC0-1.0), drawn in
`currentColor` by the web `Icon` component. Use them only to identify those
services. Do not use AI providers' logos: OpenAI's brand rules, checked
2026-12-23, forbid using them without permission or in a way that implies a
partnership. A neutral icon and the provider's name identify each choice.

## Voice

Relmio speaks like a careful friend who knows servers: direct, warm and exact.

- Say what happens and what the person should do next. "Check the server
  identity before you connect."
- Name risks plainly once, where they matter. "This still writes to your
  server. Back up your workflows first."
- Prefer everyday words: "sign-in" over "authentication flow", "your server"
  over "the remote host". Put the technical name in a hint when it helps:
  "Technical name: SSH port."
- No hype, no exclamation marks, no emoji, no em dashes in interface text.
- Never claim provider approval, permanent model access or test coverage that
  has not been recorded.

## Asset index

| Asset | Path |
| --- | --- |
| Logo vector, the source | `src/ui/relmio-icon-rounded.svg` |
| Logo PNG | `src/ui/relmio-icon.png` |
| Animated mark | `web/app/components/ui/BrandMark.tsx` |
| Animated banner | `docs/images/brand/relmio-banner-animated.svg` |
| Concept source | `docs/images/brand/relmio-concept-source.png` |
| Banner art direction study | `design-system/relmio/assets/relmio-banner-imagegen-source.png` |
| Doorway scene study | `design-system/relmio/assets/doorway-source.png` |
| Social image, the home page's headline and scene | `web/public/og.png` |
| UI kit | `src/ui/relmio-ui.css` |
| Shared figures | `src/ui/figures/` |
| Fonts | `src/ui/fonts/` |
