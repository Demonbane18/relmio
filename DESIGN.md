# Relmio design system

This file is the design contract for every Relmio interface: the local browser
wizard in `src/ui` and the hosted web app in `web/`. Read it with
[BRANDKIT.md](BRANDKIT.md), which holds the logo, colors, type and voice. Agents
and frontend skills should treat both files as the project brief and the
existing design tokens.

The two apps share one component kit, `src/ui/relmio-ui.css`. The wizard links
it directly. The web app imports a generated copy, `web/app/relmio-ui.css`,
which `npm run ui:sync` in `web/` refreshes and `npm run ui:check` verifies in
CI. Edit only the source file.

## Principles

1. One screen, one job in the wizard. Each wizard and dashboard view asks one
   question, gives one answer or does one action, in few words with icons, and it
   fits the window at laptop size. The next action is always visible. See
   [Simple by default](#simple-by-default). The hosted site is a scrolling page;
   see [The hosted site](#the-hosted-site).
2. Safety stays in sight. Warnings that change a decision are visible without a
   click. Background and technical detail sits behind a labelled disclosure.
3. Same parts everywhere. A button, field, notice or top bar looks and behaves
   the same in the wizard and on the website.
4. Two themes, one accent. Light is pastel green, dark is black. The accent
   (black in light, pastel green in dark) marks the primary action, the current
   place and selection.
5. Plain words. Short sentences, sentence case, no jargon without a hint. See
   the voice rules in BRANDKIT.md.

## Surfaces

| Surface | Where | Job |
| --- | --- | --- |
| Setup wizard | `src/ui/index.html` (`/`) | Choose, Server, n8n, Install, Done: one question per screen |
| Local dashboard | `src/ui/local.html` (`/local`) | See and manage connections on this computer |
| Route wizards | `/claude-vps`, `/supergrok-vps`, `/local-model-vps`, `/assistant` | Provider or companion setup on a server |
| Hosting options | `/hosting` | Compare hosts and build a plan without remote changes |
| Home | `web/app/page.tsx` (`/`) | Explain Relmio, show the routes and start the install |
| Install | `/install` | Pick a terminal and copy the command |
| Hosted chat notice | `/#chat`, a section of the home page (`/chat` redirects there) | Say hosted chat is off and remove an old saved sign-in |
| Docs | `/docs`, `/docs/[slug]` | Find and read a guide |
| Changelog | `/changelog` | Read release notes |

The wizard runs on the user's computer with a strict Content Security Policy:
same-origin scripts, styles, fonts and images only, no inline styles or
scripts, and `data:` images allowed. The web app runs as a Cloudflare Worker
with a per-request nonce policy; see the web implementation rules.

## Simple by default

The wizard is for people who have never used a server. Owner decision,
2026-12-23. These rules cover every view in `src/ui`:

- The title is the question or the answer, at most 6 words, with at most one
  sentence below it.
- Word budget for what is visible in `main` by default, closed disclosures
  excluded: 50 words on choice and form views, 70 on result and decision views,
  never above 90. Names, addresses, codes and n8n field values do not count.
- One main button per view, 1 to 3 words, in the panel footer.
- Every choice, fact and state has an icon. Use `rm-choice--tile` for choices,
  `rm-facts` for what Relmio found or will do, `rm-state` for an answer and
  `rm-howto` for steps in another app.
- Relmio decides when only one answer makes sense, shows it as a fact and offers
  Change.
- Technical detail sits behind one disclosure per view: More options for inputs,
  Details for facts, More for rare actions. Words such as sidecar, companion,
  container, registration, owner, runtime, endpoint and SSH stay in there.
- A warning that changes a decision stays visible at that decision, in one line
  of at most 20 words with an icon. Its full text is in Details.
- A press on a button that acts on a named place, such as Install below
  `root@203.0.113.10`, is the final confirmation. Keep a separate checkbox for
  background use of a plan, replacing or migrating a connection, deleting data,
  publishing to the internet, and turning on images or model checks.
- The server form asks for the address, then whether it is the right server, then
  the password. `bindSshStages` in `ssh-form.js` shows one part at a time. The
  second question asks for a comparison, so its tick says "The codes match."
- Outcomes, errors and warnings are visible text. A live region such as
  `#status-message` only repeats what the page shows.
- After a change was sent, no view says that nothing changed until Relmio looked
  again. "Nothing changes until you approve." is hidden while a change runs.
- An approval that stands for something names it: Claude's version check shows
  the version and its checksum.

## The one-screen rule

This rule covers the local wizard and dashboard (`src/ui`) only. The hosted
web app does not use it; see [The hosted site](#the-hosted-site).

Every wizard step and dashboard view must show all of its controls and content
without a page scrollbar or a panel scrollbar at these window sizes:

- 1280 x 720, 1366 x 768, 1440 x 900 and 1920 x 1080
- 1024 x 768

The rule covers every default, busy and error state. When a person opens an
optional disclosure, the panel body or the rail notes may scroll; the page and
the main area never scroll, and the footer actions stay visible. Owner
decision, 2026-10-03: optional explanations may stay in disclosures that
scroll this way, so they do not have to move to separate help views. A chat
transcript and an activity log may scroll inside their own region.

Long route-page errors with next steps currently scroll inside the rail notes.
This keeps the step panel and its actions in place. Treat this as a fallback,
not a one-screen pass: the owner still needs to decide where these errors
belong. Do not extend the exception to ordinary step content.

The shell makes this possible: put `rm-app rm-app--fit` on `<body>`. From
1024 x 600 the shell is exactly one window tall and `.rm-app__main` is the only
scroll container. Views are designed to fit, so that container never scrolls
at the target sizes. If a view still overflows, for example at 200% zoom, the
main area scrolls instead of clipping. Below 1024 pixels wide the page scrolls
normally. Never hide overflow to pass the rule.

Ways to fit a view, in order of preference:

1. Remove repetition. Say a safety fact once, in the place it matters.
2. Split a long step into two steps, or move secondary tasks to their own view
   or route.
3. Put optional explanation in an `rm-disclosure` and long warnings in an
   `rm-notice`. Keep the warning's first sentence visible.
4. Use the width: two-column forms, a `rm-grid` of choices, a definition list
   for review facts.
5. Keep actions in the panel footer, which stays visible.

Narrow screens (390 x 844 and 320 wide) must never scroll sideways. The first
screen of every view shows its title and its primary action or first choice.

Verify the rule by measuring, not by eye: at each target size,
`document.documentElement.scrollHeight` must equal `innerHeight`, and no
element with `overflow: auto` or `scroll` may have `scrollHeight` above its
`clientHeight`, apart from the exceptions and pending fallback above.

## The hosted site

The web app in `web/` is a marketing and documentation site. It scrolls as a
normal page and may be expressive, as long as it stays in the brand: the same
tokens, kit components, top bar and themes as the wizard.

- The root layout renders `rm-app` without `rm-app--fit`, then the top bar,
  the page's `main` and the shared `SiteFooter`. Never lock a page to the
  window height.
- Home runs top to bottom: the hero with the Doorway scene, How it works
  (`#how-it-works`), the hosted chat notice (`#chat`), the safety boundary
  (`#security`), then the footer. The hero's sub-line names the plans and the
  target: ChatGPT, Claude, SuperGrok or a local model in self-hosted n8n. How
  it works tells one request's trip in three steps beside a picture window, then
  shows What you need and the routes in two lists, For n8n and For developers.
  See [The home story](#the-home-story). Hosted chat and its ChatGPT sign-in
  stay off until OpenAI approves access; see
  [issue #95](https://github.com/Demonbane18/relmio/issues/95). The notice links
  to the local wizard and offers to remove an old saved sign-in from the
  browser. Install, docs, changelog and the 404 page follow the same rhythm: a
  large title, generous sections, the footer. Install repeats What you need and
  draws what happens after the command in three frames. Docs and changelog keep
  their sidebar in view while the page scrolls. The changelog shows the newest
  three releases and folds older notes into a closed disclosure under each
  release heading, so every anchor stays in place.
- Full-width bands carry the sections. The home scene's near hill has the color
  of the band below it, so its ground runs on into the page. A soft hill edge
  joins the other bands. The safety boundary is a night band that re-points the
  ink, accent and focus tokens to the terminal values, which stay dark in both
  themes. It runs on behind the footer's hills, so the small doorway there
  stands against the night.
- Kit shadows and tilted `--rm-accent-soft` sheets add depth to cards such as
  the notice's cleanup card and the install toolbox. The hero's scene stays
  unframed on the page canvas.
- Brand teal and cream are illustration accents only: the doorway and mascot,
  the picture window's band, and the teal wave under the home headline. They
  never mark state.
- Content may rise into view with scroll-driven animation
  (`animation-timeline: view()`), one row at a time in a long list. Content
  stays visible without support and with reduced motion. Animate transform and
  opacity only.
- Every page ends with the footer: brand and one-line description, product
  links (Install, Docs, Changelog, npm, GitHub), the creator's profiles with
  icon and visible handle, and the line
  `© <year> John Paul Fusin. Relmio is released under the Apache-2.0 license.`
  The year is computed, never typed.
- Pages never scroll sideways at 320 px, keep 24 px targets and AA contrast in
  both themes, and hide decoration in forced colors. The home Doorway scene is
  the one exception: it keeps its colors in forced colors because it is the
  hero artwork and hiding it leaves empty space (owner decision,
  2026-10-03).

## Layout

```
┌ rm-topbar ─────────────────────────────────────────────────────────┐
│ brand   nav links                     theme  GitHub  support  menu │
├ rm-split ──────────────────────────────────────────────────────────┤
│ rail            │ rm-panel                                         │
│  quest track    │  header: eyebrow, title, one-line description    │
│  safety summary │  body: the step                                  │
│                 │  footer: Back · secondary · primary action       │
└─────────────────┴──────────────────────────────────────────────────┘
```

- Top bar 56 px. Rail 272 px. Gutter 16 to 32 px, fluid.
- Content width caps at 1216 px; long-form text caps at 46rem.
- The rail holds the quest track and a compact status or safety summary. It
  never holds long notices. The quest track (`rm-stepper--track`) keeps the
  steps in one row at every width with a check on each finished step, so the
  rail stays short and leaves room for the setup guide at its foot.
- Below 1024 px the rail moves above the panel.
- Web pages without a rail use `rm-container` inside `rm-app__main`, and
  full-width bands put their content in an `rm-container`.
- Below 64rem, the panel footer sticks to the bottom of the viewport while its
  panel scrolls past, with a surface fill, top divider and safe-area padding.
  Keep the desktop panel layout unchanged.
- On narrow screens, document scroll padding leaves room for the sticky top
  bar and panel footer when focusing or scrolling to content.

## Navigation

Both apps use the same top bar markup and classes. Only the destinations
differ.

| App | Primary links | Actions |
| --- | --- | --- |
| Wizard | Setup (`/`), This computer (`/local`), Hosting options (`/hosting`), Docs (external, new tab) | Theme switch, GitHub chip with version, Ko-fi support |
| Web | Home, Install, Docs, Changelog | Theme switch, GitHub chip with stars and version, Ko-fi support |

Rules:

- Mark the current page with `aria-current="page"`. A route wizard such as
  `/supergrok-vps` marks Setup with `aria-current="true"`.
- At 1024 px and wider the links sit in `.rm-nav`. Narrower windows hide
  `.rm-nav` and show the native `<details class="rm-menu">` with the same links.
  Elements with `rm-topbar__wide` hide on narrow windows; the menu repeats
  anything essential.
- External links open in a new tab, show the `external` icon and use
  `rel="noopener noreferrer"`. The accessible name says "opens in a new tab".
- Wizard links between routes keep the private session with
  `bindWizardNavigation` from `src/ui/session.js`. `src/ui/topbar.js` binds
  every `[data-wizard-route]` link and blocks navigation while an operation is
  running.
- The start page's This computer card carries a one-time intent in the private
  history handoff. The next page removes it from history and consumes it once.
  Open the chooser only after a fresh inventory finds no managed installation.
  Accept only an enabled target offered by the chooser, or `choose` for no
  selection. A target is only preselected: the chooser stays open so its
  notices are shown before the settings and sign-in. Refresh, reload and Back
  must not replay it.
- The theme switch is the same radio group in both apps: name `color-theme`,
  values `system`, `light`, `dark`, stored under `relmio-color-mode`. An explicit
  choice sets `data-theme` on `<html>`; System removes it.
- Section navigation inside a page uses `rm-sidebar`. Guided flows use the
  `rm-stepper rm-stepper--track` quest track.

Top bar markup (the web renders the same structure from
`web/app/components/ui/TopBar.tsx`, with the logo drawn inline by `BrandMark`
so its character can move):

```html
<header class="rm-topbar">
  <div class="rm-topbar__inner">
    <a class="rm-brand" href="/">
      <img class="rm-brand__logo" src="/relmio-icon-96.png" width="32" height="32" alt="" />
      <span>Relmio</span>
    </a>
    <nav class="rm-nav" aria-label="Primary">
      <ul class="rm-nav__list">
        <li><a class="rm-nav__link" href="/" aria-current="page">Setup</a></li>
      </ul>
    </nav>
    <div class="rm-topbar__actions">
      <!-- theme switch, rm-chip GitHub link, support rm-icon-button -->
      <details class="rm-menu">
        <summary class="rm-icon-button" aria-label="Menu">
          <span class="rm-icon rm-icon--menu" aria-hidden="true"></span>
        </summary>
        <div class="rm-menu__panel"><nav aria-label="Primary">…same links as rm-menu__link…</nav></div>
      </details>
    </div>
  </div>
</header>
```

## Components

All classes start with `rm-`. One class makes a component; a `--modifier`
class picks a variant; ARIA and `data-*` attributes carry state. Base element
styles use `:where()`, so a page stylesheet can override anything without
`!important`. Class names are public API: rename one only together with every
caller in both apps.

| Component | Classes | Use |
| --- | --- | --- |
| App shell | `rm-app`, `rm-app--fit`, `rm-app__main`, `rm-split`, `rm-container` | Page frame; `rm-app--fit` applies the one-screen rule in the wizard and dashboard only |
| Top bar | `rm-topbar`, `rm-brand`, `rm-nav`, `rm-menu`, `rm-topbar__actions` | Global navigation |
| Sidebar | `rm-sidebar`, `rm-sidebar__link` | Views inside a page |
| Stepper | `rm-stepper`, `--track`, `rm-stepper__item`, `rm-stepper__link`, `rm-stepper__marker`, `rm-stepper__label` | Progress through a flow; `aria-current="step"`, `data-state="done"`. A step that becomes done fades in its check and fills its connector from the start. `--track` is the wizards' quest track: one row at every width, markers only below 480 px. In forced colors the current step is a ringed Highlight disc and a done step shows only its check |
| Panel | `rm-panel`, `__header`, `__heading`, `__body`, `__footer` | The working surface of a view |
| Card | `rm-card`, `--flat`, `--muted`, `--compact` | Grouped content |
| Choice | `rm-choice` and its `__icon`, `__title`, `__text`, `__meta` | A selectable option row or card; `__meta` is one short fact under the text, such as what the option needs |
| Tiles | `rm-tiles`, `rm-choice--tile` | The answers to one question: large icon, short name, one short line. A `<button>` when a press goes on, a `<label>` with a radio when a form needs the value |
| Stage | `rm-stage`, `--wide` | The centered middle of a wizard panel; `--wide` for a row of tiles |
| Icon tile | `rm-icon-tile`, `--lg`, `data-tone` | A soft square behind an icon |
| Facts | `rm-facts`, `rm-facts__item`, `rm-facts__text` | What Relmio found or will do: icon tile, one line, optional small button |
| State | `rm-state`, `__title`, `__text`, `data-tone` | The answer a view gives: large icon, title, one sentence |
| How-to | `rm-howto`, `rm-howto__body`, `__title` | Numbered steps the person does in another app |
| Input icon | `rm-input-icon` | An icon inside a field that shows what belongs there |
| Button | `rm-button`, `--primary`, `--ghost`, `--danger`, `--sm` | Actions; `aria-busy="true"` shows progress; `data-copied` marks a copy button after a copy; `--sm` only for secondary controls |
| Icon button | `rm-icon-button`, `--outline`, `--sm` | Icon-only actions with an accessible name; `aria-pressed="true"` marks a toggle that is on; `data-copied` as on a button |
| Link | `rm-link`, `--quiet`, `--standalone` | Text links; `--standalone` for a link outside a sentence |
| Chip | `rm-chip`, `rm-chip__meta` | GitHub link with stars and version |
| Field | `rm-field`, `__label`, `__hint`, `__error`, `rm-input`, `rm-select`, `rm-textarea`, `rm-form-grid`, `rm-fieldset` | Forms |
| Check | `rm-check`, `--boxed`, `rm-check__hint` | Checkbox or radio with its label |
| Segmented | `rm-segmented`, `__item`, `__input` | Theme switch and small exclusive choices |
| Tabs | `rm-tabs__list`, `rm-tabs__tab` | Switch panels in place |
| Callout | `rm-callout`, `--success`, `--warning`, `--danger`, `--neutral`, `__icon`, `__content`, `__title`, `__body`, `__close` | A short message in a view |
| Notice | `rm-notice`, `--info`, `__title`, `__text`, `__toggle`, `__body` | A one-line warning that expands for detail |
| Badge | `rm-badge`, `--accent`, `--success`, `--warning` | Short labels |
| Status | `rm-status`, `rm-status__dot`, `data-tone` | A dot plus a sentence |
| Progress | `rm-progress`, `--indeterminate`, `rm-progress__bar` | Work in progress. Set `--rm-progress` on the bar to a ratio from 0 to 1 and keep `aria-valuenow` in step; use `--indeterminate` while the amount is unknown |
| Definition list | `rm-dl` | Review facts and results |
| Table | `rm-table-wrap`, `rm-table` | Tabular data; the wrap scrolls sideways on narrow screens |
| Terminal | `rm-terminal`, `__bar`, `__actions`, `__body`, `__prompt`, `__note` | Commands; always dark |
| Disclosure | `rm-disclosure`, `--plain`, `--compact`, `rm-disclosure__body`, `__region`, `__list`, `[data-level="fail"\|"warn"]` | Optional detail. `--compact` is a one-line summary in small text. `__region` is a box in the body, at most 6rem tall, that scrolls by itself; `__list` is a short list inside it. `data-level` tints the summary with the danger or warning color when the detail reports a failure or warning |
| Prose | `rm-prose` | Generated Markdown and long text |
| Type | `rm-display`, `rm-h1`, `rm-h2`, `rm-h3`, `rm-eyebrow`, `rm-lede`, `rm-muted`, `rm-small` | Text styles |
| Icon | `rm-icon` plus `rm-icon--<name>`, sizes `--xs`, `--sm`, `--lg` | Lucide icons drawn in `currentColor` |
| Figure | `rm-figure`, `rm-figure__art`, `rm-fig`, `rm-fig--wide`, `rm-fig--narrow` | A shared drawing from `src/ui/figures`; see [Figures](#figures) |
| Utilities | `rm-cluster`, `rm-grid`, `rm-push`, `rm-fade-in`, `rm-visually-hidden`, `rm-skip-link` | Layout, reveal and accessibility helpers |

Icon names: monitor, sun, moon, menu, x, check, check-circle, alert, info,
external, coffee, copy, chevron-down, chevron-right, arrow-right, arrow-left,
arrow-up-right, terminal, server, laptop, shield, lock, book, home, plug, key,
activity, refresh, network, cloud, bot, message, search, box, star, download,
help, list-checks, log-out, settings, workflow, cpu, sparkle, orbit, user, gauge,
image, pause, play, power, wrench, paste, plus, eye, eye-off, globe, life-buoy,
package, clock, trash, log-in, sliders, github. In the wizard, workflow stands for
n8n, message for ChatGPT, sparkle for Claude, orbit for Grok and cpu for a local
model. Add an icon by appending its
Lucide geometry to the token list in the kit and documenting it here. The
hosted footer's social links are the only exception: the web `Icon` component
draws the X, LinkedIn, YouTube and Facebook brand marks from
`simple-icons@13.21.0` (CC0-1.0) as inline SVG.

Component rules:

- One primary button per view, in the panel footer or next to the field it
  submits. The local dashboard uses Add connection; its management views use
  Choose another connection. Row, detail and disclosure actions use the default
  style. Destructive actions use `rm-button--danger` and say what they remove.
- Primary and final destructive actions keep the standard 40 px size. Use
  `rm-button--sm` (32 px) only for secondary controls such as copy, refresh
  or show password.
- A link that stands alone, outside a sentence, uses `rm-link--standalone` for
  a 24 px target. Links inside a sentence keep their underline, including
  `rm-link--quiet`.
- A region that scrolls by itself, such as a wide table wrap, a code block or
  an `rm-disclosure__region`, takes `tabindex="0"`, a role and a name, so
  keyboard users can scroll it and see the focus ring.
- Every icon-only control has an accessible name. Decorative icons get
  `aria-hidden="true"`.
- Choices are real controls: a `<button>` with `aria-pressed` or
  `aria-expanded`, a link, or a `<label>` around `rm-choice__input`.
- Selected controls keep a persistent non-text indicator with at least 3:1
  contrast against adjacent colors in both themes, even without focus.
  Segmented controls use a 2 px inset `--rm-accent` ring without changing their
  size. Keep the outer keyboard-focus ring separate. In forced colors, an inset
  `Highlight` border marks selection without replacing the focus outline.
  Toggles such as the setup guide button use `aria-pressed`; the kit draws a
  pressed `rm-icon-button` or `rm-menu__link` the same way.
- The start page asks one question at a time: where n8n runs, then which AI it
  should use. A press goes straight to that setup. For Claude, ask how the person
  uses it and put the API-key guide before the plan, with the policy notice on
  the plan. Keep the Gemini guide pointer and a list of all setups. Give a
  duration only when a doc states one.
- On the server form, the hosting product and What this server needs sit under
  More options. List the managed Linux VM products and a final Not a Linux server
  choice. That choice shows the SSH requirement and a session-preserving Hosting
  options link. It must never enable a server check or connection. Choosing
  hosting changes guidance, never sign-in values or server permissions.
- Show the fingerprint with a copy button and a Where do I see it? disclosure.
  The helper explains the host's console, offers the read-only command to copy,
  and compares an optional paste locally. It may report a match, mismatch or
  unreadable format, but never sends the paste, runs the command, changes the
  confirmation checkbox or focuses it. Clear the shown fingerprint, the paste,
  the comparison and the trust checkbox when a scan starts, an identity is
  rejected or the connection ends. Keep them cleared if the scan fails.
  Refuse a paste longer than 2,048 characters whole; never compare a clipped
  part. The person must still compare a trusted source and confirm manually.
- Findings say what was found and what to do next. Offer a copy button for a
  supplied command, a relevant link or Help without running a repair. Keep the
  reason for an automatic n8n or network choice beside that choice. On this
  computer, explain rejected networks and stopped or custom-image candidates
  as text only; candidates are not selectable. Show the server's management
  block only after an earlier install is found.
- Fields keep a visible label. Hints and errors connect through
  `aria-describedby`; invalid fields set `aria-invalid="true"`.
- Status never relies on color: a status dot always sits next to text, and
  badges carry words.
- Errors that block progress use `rm-callout--danger` with `role="alert"` and
  take focus when they appear. In a step panel at 1024 px and wider, place the
  error in the panel header beside the step title or in the rail, so it never
  pushes the step past one screen; on narrower screens, place it next to the
  footer actions.
  On route pages a long error and its next step stay inside the scrollable rail
  notes, leaving the panel and footer still. This is the pending fallback
  described under The one-screen rule, not the settled error layout.
  Passing progress messages use `role="status"`.
- Commands use `rm-terminal`. A copy button sets `data-copied` for about two
  seconds after a copy, and the kit swaps its icon for a check in the success
  color. It announces success through a polite live region and does not move
  focus.
- Long tokens such as fingerprints, hostnames and URLs wrap
  (`overflow-wrap: anywhere` is built into fields, checks, callouts and
  definition lists).
- The server check on the wizard's server pages is a disclosure that never
  opens by itself. Closed, it is one line that counts the warnings and names a
  failed check, for example "Server check: Network problem, 1 warning", and its
  `data-level` gives the summary the danger or warning color. Opened by the
  person, its details scroll inside an `rm-disclosure__region`, never the page.

Example step panel:

```html
<section class="rm-panel" aria-labelledby="vps-title">
  <header class="rm-panel__header">
    <div class="rm-panel__heading">
      <span class="rm-eyebrow">Step 2 of 5</span>
      <h2 id="vps-title" class="rm-h1" tabindex="-1">Check your server</h2>
      <p class="rm-muted">Confirm the server identity before you sign in to it.</p>
    </div>
  </header>
  <div class="rm-panel__body">…</div>
  <footer class="rm-panel__footer">
    <button class="rm-button rm-button--ghost" type="button">Back</button>
    <button class="rm-button rm-button--primary rm-push" type="submit">Connect</button>
  </footer>
</section>
```

### n8n connection recipes

The Ready views on `/`, `/local`, `/claude-vps`, `/supergrok-vps` and
`/local-model-vps` use `src/ui/n8n-recipe.js`. Its In n8n block shows the
credential fields beside the model node's settings, using kit definition
lists and copy buttons. Keep this composition in `n8n-recipe.css`; it is not
a second component kit.

Get the instructions from `src/domain/n8n-connect-instructions.js`, using
only the companion and the bounded n8n version line. Keep its field names,
values and evidence notes intact. The OpenAI credential recipe stays first
until a recorded test qualifies another recipe for that version. Show an
available Custom Endpoint recipe in a closed disclosure labelled with the
module's untested note. An unknown version shows the version requirements;
it does not imply support.
The steps show only what the person has to fill in. Fields that n8n presets
(`preset` in the instructions) are listed in Details, and the step says "Leave
the rest as it is." Keep the warning about an untested n8n version visible in
the last step. Its optional detail explains older AI Agent nodes' routing
without adding another row to the Ready view. Sign-in commands, model checks and management actions
stay in labelled disclosures; sign-in status stays visible.

Keep the Relmio key in the page's existing value element. The alternative
refers to that value without rendering a second copy, and the instruction
module never receives it. Its note spans the recipe width and stays visible,
including while the key is held. Preserve the page's held-key and one-time-key
warnings. Each copy button copies its field only and announces the result
without moving focus. The ChatGPT plan badge stays visible only for the current
Ready account while plan use is enabled and its runtime is running.

Copy test workflow fetches the companion's bundled JSON from the wizard's
own origin. Never insert a key, saved sign-in or chosen model into that file.
The person pastes it onto the n8n canvas, chooses a credential and model, then
runs it themselves. Copying a workflow is not an installation or a successful
model check. Keep the run-effect sentence beside Copy test workflow. The paste
and run instructions, a download of the same JSON for blocked clipboards and
the configuration guide sit in Workflow steps. Do not offer to copy an absent
model or show setup directions for a held key.
In local Ready views, installation facts sit in Installation
details. Keep held-key warnings outside it. Claude's sign-in check sits with
its sign-in controls; the current sign-in and runtime status stay visible.


## Setup guide

Every wizard page loads the small `/guide.css` and `/guide.js` and names its
guide content in `<body data-guide-page>`. The dock (`/guide-dock.js` with its
`/guide-dock.css`), the mascot (`/mascot.js`) and the page's tips load
asynchronously, keeping contextual Help available with the walkthrough off.
The first visit asks once whether to start the walkthrough.
`#guide-toggle` in the top bar, repeated in the menu on narrow windows, turns
it on or off, and `/api/ui/preferences` keeps the choice.

| Part | Classes | Rules |
| --- | --- | --- |
| Dock | `rm-guide`, `__head`, `__quest`, `__dots`, `__body`, `__title`, `__say`, `__steps`, `__example`, `__find`, `__next`, `__actions` | An `aside` named "Setup guide", "Help" or "Error help" for its current mode: the mascot, quest name, progress dots, one tip with an optional example and "Where do I find this?", then Back, Next tip, Show me, Hide and Skip guide. Its buttons use default or ghost styles so the page keeps its primary action. Escape collapses it and returns focus |
| Chip | `rm-guide-chip` | The collapsed dock, available on every view. With the walkthrough on, it shows the current tip's title and opens that tip in one press, including after Hide. With the walkthrough off, "Help" opens contextual help; an error uses "Need help with this error?" |
| Pointer | `rm-guide-pointer`, `rm-guide-marker` | A ring with a 4 px pad and translucent halo, plus a cursor with a short action label. The label avoids nearby text and controls, tries both sides below and above, and is omitted if none fits. The pointer glides with `transform` only. With reduced motion, Show me numbers the targets instead, without overlapping markers |
| Mascot | `rm-mascot` from `mascot.js` | Inline SVG from the logo vectors, decorative and hidden in forced colors. Poses: idle, look, happy, thinking, worried, waiting. The sleep cap uses `--rm-brand-cap`. While the guide is on, the mascot also stands in the quest track's current step |
| Badges | `rm-badge rm-badge--success`, `rm-guide-finish`, `__title`, `__badges`, `__next` | A chapter earns its badge when every action tip seen there is done; reading tips are optional. A press stays pending until the page is idle and no new failure was reported. A filled field must have a nonblank value accepted by browser validation. On `/` and `/local`, Ready shows `#ready-quest` in the rail with earned badges and next steps while the guide is on; route pages show them in the dock. A control that reloads the page uses `done: "manual"` |
| Toggle | `#guide-toggle`, `[data-guide-toggle]` | `aria-pressed` says whether the guide is on; the kit draws the pressed state |

Contextual help uses the existing dock, mascot and pointer. Its native
**Help topic** select groups visible tips under **This step**, bundled FAQ
under **Questions**, and definitions reused from tips under **Words**.
**Current step** prioritizes the current error, then bounded account and
operation state, then the step tip. Identity, permission, ownership, first-use
acknowledgment, usage limits, busy and preview reasons stay distinct. Field
advice requires a named or visibly marked field; a bare HTTP 400 is insufficient.
The inline **Help with Check the server** button remains keyboard reachable
beside an unavailable account action. Help controls remain usable during
operation locks; protected page controls stay locked.

The dock follows the visible tip for the control that has focus. One polite
`role="status"` region outside the dock announces changes even when the dock
is folded; a focus-driven change announces only the tip title. A second skip
link after the page's own skip link reads **Skip to setup guide**, or **Skip to
help** with the walkthrough off, and reaches the visible dock or chip.

Pages publish bounded `data-guide-state` values for outcomes a press cannot
prove. Claude sign-in uses `unchecked`, `waiting` and `ready`; the one-time
key uses `fresh` only while a newly issued key is shown. Content reads these
through target selectors and `visible:` conditions. No page calls a guide
completion API. Runtime and approval states distinguish log inspection from
expired approval; retaining a Claude login also retains any account lock.

Manual read marks and earned chapter badges are saved per page in the tab's
`sessionStorage`, under `relmio-guide-progress:<page>`. Only known content ids
are restored. Press marks and field values are never restored as guide progress.

**About this help** shows schema/revision, source version, review date and
source guides from `guide/context.js`. Each guide content module uses that
metadata. Update the metadata and source review together when help facts or
rules change; unsupported schema/revision and unknown state use a safe
fallback. Show me highlights and focuses without clicking, selecting or
confirming. Missing or hidden targets explain the gap and omit Show me.
Escape and Hide clear highlights and return focus; Help reopens without
changing the saved walkthrough choice. This is bundled help, with no model
request, retrieval service or saved question history.

Placement:

- The dock, chip and pointer are fixed layers. They never change page layout,
  so every view keeps the one-screen rule with the guide open.
- The dock never covers its protected items: the focused element, the view's
  primary action, an error callout, the panel footer's actions, and the
  buttons and links in a region marked `data-guide-keep`. The dashboard marks
  its selected connection and its empty state this way. The dock also keeps
  the rail column's content clear, apart from the quest track, and every
  warning. On wide windows it sits at the foot of the rail column, under its
  content, or at a corner of the panel. On narrow windows it is a sheet at the
  bottom of the window, above the panel footer or under the top bar.
- Until the person opens it from the chip, presses Start the guide, Back or
  Next tip, or moves focus into it, the dock also keeps the tip's target, page
  and step titles, quest track, and the step panel's working controls clear.
  Working controls include inputs, selects, textareas, buttons, links,
  summaries, field and choice labels, and commands. Before folding, it tries
  a clear rail-column stretch at least 200 px tall, shortening only its body.
  If none fits, the chip carries the tip title and the pointer still marks
  the target. An opened dock gives up the target, titles and track first,
  then working controls, then safety content. Error help protects the named
  or marked field and keeps working controls clear even when opened from its chip.
- An opened walkthrough dock always shows. When no spot fits its full height, it is cut
  to the window below the top bar: in the rail column or at a panel corner on
  wide windows, and as a sheet or a half-width card on narrow ones. Its body
  scrolls, and its head and actions stay in view. It takes a stretch of at
  least 160 px that keeps the protected items clear. Only when a tiny window
  has no such stretch does it cover the fewest of them. Error help is the
  exception: it folds if no spot keeps working controls clear.
- The chip stays inside the window. It tries clear rail-column gaps and keeps
  working controls and protected items clear before safety content and titles.
  It moves to the left edge when the right edge has no clear spot.
- The pointer hides while its target is scrolled out of view, including out
  of a scrolling panel body. Its action label avoids nearby hint, value,
  paragraph, code and label line boxes, as well as controls and summaries.
  A checkbox or radio is pointed at from its left edge. The label tries the
  other side, then above the target, before being left out.
- Check placement at the five one-screen sizes plus 390 x 844, 320 x 640 and
  short windows such as 1280 x 320 and 568 x 320, in the default and error
  states.
- The dock and chip move instantly and fade in at a new spot with
  `--rm-duration-fast`; scrolling and resizing do not repeatedly restart
  the fade. A newly completed dot draws its check once with opacity and
  scale using `--rm-duration`. An install-only press followed by Ready gets
  one `happy` mascot hop using `--rm-duration-slow`, including on the chip.
  Reloading a management view does not count as an install. Reduced motion
  makes these state changes instant.
- Game feel stays quiet: badge chips, checked progress dots and a mascot hop.
  No points, confetti, emoji or exclamation marks. Decorative motion stops
  within 5 seconds.

## Plan and usage panel

`usage-panel.js` loads on first use on `/` and `/local` and adds
`usage-panel.css` itself; its import finishes only once the stylesheet has
loaded, so pages that never show the panel load neither and nothing blocks the
first paint. It builds the panel with `textContent` from the page's own request
(`renderUsage(parts, info)`). The panel shows Relmio's counts of text requests
through the sidecar in the last 30 days, not the plan's usage. Model checks and
image requests are not counted, and tokens come from completed responses only.
OpenAI documents no plan percent, reset time or credits for this sign-in, so
the panel shows none of them and links to Manage usage instead.

Places:

- `/`: `#vps-usage` sits in the VPS owner panel after `#vps-owner-update`,
  with `usage-panel--divided`. It appears for an owned sidecar after Check
  installed account and reads only when the person presses Refresh usage.
  The server allows 10 reads in 15 minutes and answers 409 until the account
  check has run. The Ready screen has one line, `#result-usage`, in
  `.setup-results__main`, hidden while the key is held.
- `/local`: the dashboard has the nav link `#dashboard-usage-link` and the
  section `#dashboard-usage`, which reads by itself for a healthy n8n sidecar
  and shows a message otherwise. The installed view has
  `<details id="installed-usage">` after `#local-siwc-owner`. It reads when
  opened, for the n8n sidecar only.

Parts:

- `usage-panel__head` holds the title and Refresh usage (`rm-button--sm`). A
  polite `role="status"` line follows it.
- `usage-panel__view` holds two `usage-panel__group` columns, side by side
  when two 16rem columns fit and stacked below that. The counts group appears
  only with counts: the totals (`usage-panel__totals`: Requests, Tokens
  (completed), Active days, Peak day), an outcome line, and the three busiest
  models (`usage-panel__models`, `usage-panel__model`), each with its values in
  text and a decorative `rm-progress` bar. More models sit in a plain
  disclosure. The token qualifier stays in its label, since a hint line would
  make the first row of totals taller.
- The other group lists the account facts (`rm-dl usage-panel__facts`:
  account, plan use, the image add-on's plan type only while that add-on is
  signed in, models listed and verified), the last plan-usage event
  (`usage-panel__event`) with its next step, and a note
  (`usage-panel__note`) with the Manage usage link. The event shows its own
  Manage usage button only when that is the recovery. `/local` has no model
  checks, so there a verified model is one that returned tokens in the last
  30 days, and its label says so.

States: idle (the VPS panel before its first refresh), loading, `ok`, `empty`,
`unavailable` and a refused refresh. `ok`, `empty` and `unavailable` come from
the server's bounded view, and a malformed view reads as unavailable. On the
VPS, `empty` points at Review sidecar update. A refused refresh (409 or 429)
says what to do next in the panel's status line, not the page's error box, so
the guide's error help stays closed. The last counts stay, labelled with
their time.

## Color

Use semantic tokens only. Never write a raw color in a page stylesheet; add a
token to the kit when a new role appears. Hex values and contrast ratios are in
BRANDKIT.md.

| Token | Role |
| --- | --- |
| `--rm-canvas` | Page background |
| `--rm-surface` | Panels, cards, inputs |
| `--rm-surface-muted` | Quiet fills: tracks, table headers, hover |
| `--rm-surface-sunken` | Progress tracks and wells |
| `--rm-ink`, `--rm-ink-muted`, `--rm-ink-subtle` | Text, secondary text, placeholders and decoration |
| `--rm-line`, `--rm-line-strong`, `--rm-field-line` | Dividers, button outlines, form control borders |
| `--rm-accent`, `--rm-accent-hover`, `--rm-on-accent` | Primary action and selection |
| `--rm-accent-soft`, `--rm-accent-line`, `--rm-accent-ink` | Selected backgrounds, borders and text |
| `--rm-focus` | Focus ring |
| `--rm-success`, `--rm-warning`, `--rm-danger` and their `-soft`, `-line` pairs | Status |
| `--rm-terminal-*` | Terminal and code blocks, dark in both themes |
| `--rm-terminal-hover` | Terminal copy-button hover in both themes |
| `--rm-brand-*` | Logo colors and the mascot's sleep cap (`--rm-brand-cap`), for illustration only, never for UI state |
| `--rm-figure-sage`, `--rm-figure-gold` | Line icons and captions in the shared figures, illustration only |

Light theme: pastel green surfaces, warm black ink, black primary buttons
with pale green text. Dark theme: black surfaces with no green tint, warm white
ink, pastel green primary buttons with black text. Orange is only for warnings,
red only for failures and destructive actions, and the success green only for
success. That success green is cooler than the accent in both themes and
than the light theme's yellow-green surfaces, so status never blends into the
page or looks like an action. Teal
appears only in the logo and mascot artwork, plus the hosted site's
illustration accents described above. No purple AI gradients, neon glows,
glass panels or decorative gradients.

## Typography

| Role | Family | Size | Weight |
| --- | --- | --- | --- |
| Display (web home headline) | Bricolage Grotesque | `--rm-text-display`, 36 to 60 px; the hosted home hero may reach 76 px | 800 |
| Web page and section titles | Bricolage Grotesque | 30 to 72 px, set per page | 800 |
| Page and step titles | Bricolage Grotesque | `--rm-text-h1`, 24 to 32 px | 760 |
| Section titles | Geist | 20 px | 650 |
| Body | Geist | 16 px | 400 |
| Interface labels | Geist | 14 px | 560 to 650 |
| Hints and metadata | Geist | 13 px | 400 |
| Eyebrows | System monospace | 12 px uppercase, 0.08em tracking | 600 |
| Commands and IDs | System monospace | 14 to 15 px | 400 |

Inputs use 16 px text so mobile browsers do not zoom. Keep body text under 75
characters per line. Use sentence case for headings, buttons and labels.

## Spacing, shape and elevation

- Spacing follows a 4 px grid: `--rm-space-1` (4) to `--rm-space-16` (64).
- Radii: 6 px small labels, 10 px controls, 14 px cards, 18 px panels, full
  round only for badges, chips and status dots.
- Elevation is rare. Cards use `--rm-shadow-sm`, panels `--rm-shadow-md`, menus
  and toasts `--rm-shadow-lg`. Lines carry most hierarchy, especially in dark
  mode.
- Do not nest more than two bordered containers.

## Motion

- Motion confirms a change: selection, a state change, new content. 120 to
  280 ms with `--rm-ease`.
- Animate only `transform` and `opacity`; never width, height, padding or
  position.
- `prefers-reduced-motion: reduce` stops spinners, pulses and slides; the kit
  provides static fallbacks.
- New content fades in with opacity only: a shown panel body, the body of an
  opened disclosure, notice or menu, an alert, and any block with
  `rm-fade-in`. A copy button settles from `scale(0.96)`. A progress bar and a
  finished step's connector move with `scaleX`.
- Wizard step headings rise 8 px and fade with the body. Matched setups settle
  from scale 0.98 whenever an answer changes. Both use `--rm-duration`
  (180 ms) and `--rm-ease`; replacing the result wrapper keeps the cards'
  controls and listeners intact without a script animation loop.
- Fingerprint results fade for `--rm-duration-fast` (120 ms) when the local
  comparison creates a result line. The confirmation box remains manual.
- A verified server install shows the shared success mark with
  `local-success-in` (scale 0.8 to 1) and uses the guide's existing
  `rm-mascot-hop`. Each lasts `--rm-duration-slow` (280 ms), once. Ready
  visibility alone is not success: reloads, revisits, status refreshes, held
  keys and uncertain installs cannot start the moment. A local-model install
  waits for its matching `model-ready` result on the same server.
- Copy key and Copy test workflow use `flashCopied` and `rm-copied` (120 ms).
  Their success colors change immediately; only the scale settles.
- The kit's reduced-motion reset collapses these durations to 0.01 ms, leaving
  the same text, controls and success mark. CSS timestamps determine progress,
  not frame counts. There is no new loop or layout animation. The quest
  mascot still changes steps immediately; a scripted marker glide is omitted.
- A theme change may run inside `document.startViewTransition`; the kit times
  the root crossfade. The reduced-motion reset does not reach view-transition
  pseudo-elements, so the kit turns their animation off by name.
- Motion on the hosted site is flat 2D and loads with the page: inline SVG and
  CSS. No video, raster scene, 3D or animation library (owner decision,
  2026-12-22).
- The hero's scene may loop. It needs a visible pause control, pauses offscreen,
  and shows a complete still scene with reduced motion. Owner decision,
  2026-10-03: the Doorway keeps looping; the Pause control meets WCAG 2.2.2.
  Other decorative motion stops within 5 seconds.
- Everything in that loop runs on one 13 s clock, listed beat by beat in
  `World.module.css`. Characters act through squash, stretch, lean and eyes,
  and volume holds: a shorter body is a wider one. Never take a part of the loop
  out with `display: none` or a media query. Its animation would start over and
  stay out of step.
- The home story moves its camera for 1.1 s when a step becomes current, and the
  place then acts once. Reduced motion cuts to the place instead.
- The home headline settles by 0.3em, phrase by phrase, and its wave unrolls. It
  is never hidden, so it does not delay the first paint. On phones each phrase
  keeps its own line, so the page does not jump when the display font arrives.
- The logo in the website's top bar and footer may act on hover and focus; see
  [BRANDKIT.md](BRANDKIT.md#animated-mark). The footer's mascot blinks twice
  when it scrolls into view.
- Hosted-site content may rise into view as it scrolls in. With reduced motion
  it is simply there.
- Write curves out inside `@keyframes`. Chromium ignores `var()` in a keyframe's
  `animation-timing-function` and falls back to the element's own.

## Copy

- Read the `humanizer` skill before writing interface text.
- Lead with the action or the fact. One idea per sentence. No em dashes in
  interface text.
- Keep these product labels exact and distinct: n8n with ChatGPT sign-in,
  SuperGrok OAuth, n8n Code Sandbox, Codex Chat Adapter, Codex App Server, and
  Local model.
- Call the connection credential a Relmio key in visible copy. Keep n8n's
  actual field labels, such as API Key and Bearer Token, unchanged. A Relmio
  key is not a provider API key or provider sign-in. The local model's
  `local-only` value is an ignored placeholder, never a Relmio key or password.
- Distinguish verified ChatGPT identity, permission to use its plan, and a
  completed model request. None implies the others or creates an OpenAI
  Platform API key. Describe the new local/self-hosted flow as SIWC preview;
  legacy Codex credential copies require a fresh SIWC sign-in.
- Never imply a capability, permission or test result that has no recorded
  evidence. Hosted chat is off; never describe it as available.
- Prerelease builds show an `rm-notice` whose summary names the version and
  says "Use a test setup". The details hold the stable fallback command.
  Stable releases show no release notice.
- Label each experimental feature or provider with an `Experimental` badge
  (`rm-badge rm-badge--accent`) beside its name, or beside the title of the
  view that installs it, and one short warning that names the untested part. Do
  not repeat the warning on the same screen.
- Field errors name the field with its visible label, for example "Server
  address is invalid.", never an internal name such as "Hostname".

### ChatGPT plan controls

- Use **Continue with ChatGPT** to start the documented local sign-in flow.
  Keep account registrations distinct even when their email addresses match;
  show the active account and retain its stable label.
- After the first verified plan grant, explain **You're using your ChatGPT
  plan** in a dismissible, keyboard-accessible confirmation. Persist the
  acknowledgment; ordinary reauthorization must not show it again. Open it
  only in a visible view. Escape closes it without acknowledging; the plan
  stays unconfirmed and **Review plan notice** opens it again.
- Put **Using ChatGPT plan** and **Manage usage** near the relevant model
  selector or composer. Manage usage links to
  `https://chatgpt.com/settings/usage`; do not invent usage totals or reset times.
- A verified identity without the plan grant is signed in but cannot run
  inference. Offer explicit consent, not automatic repeated sign-in.
- Usage limits pause requests and make Manage usage the primary recovery.
  Never suggest account rotation or silently switch billing.
- Show where a transferred session is managed. Distinguish local cleanup from
  confirmed provider revocation, and require explicit consent for background
  n8n activity and the reviewed destination.

## Accessibility floor

- WCAG 2.2 AA. Text contrast at least 4.5:1, large text and controls at least
  3:1, in both themes. The focus ring is 3 px `--rm-focus` with a 2 px offset.
- Landmarks: one `header`, one `main`, labelled `nav` and `aside`. One `h1`
  per page; headings in order.
- Keyboard: everything reachable in reading order, no traps, visible focus,
  Escape closes menus. Do not reorder focusable content visually.
- Focused or scrolled-to elements must clear sticky controls. On narrow
  screens the document reserves top-bar and footer space through scroll
  padding; check heading focus, skip links and both Tab directions on phones.
- Modal dialogs move focus inside on open, keep Tab and Shift+Tab inside,
  close on Escape through their cancel action, and return focus to the trigger.
- Targets at least 24 x 24 px; primary controls 40 px or taller. A checkbox or
  radio may be smaller than 24 px when its whole visible label is clickable and
  that label meets the target size, as on the `/assistant` consent (owner
  decision, 2026-10-03).
- Do not disable zoom. Content reflows at 320 px wide without sideways
  scrolling.
- Respect `prefers-reduced-motion`, `forced-colors` and `prefers-color-scheme`.

## Implementation rules

Wizard (`src/ui`):

- Link `/relmio-ui.css` first, then any page stylesheet. Page stylesheets hold
  only layout specific to that page.
- Every new file in `src/ui` needs an entry in the server file map in
  `src/web/server.js` and in the package allowlist in
  `test/package-contents.test.js`.
- Keep element IDs, `data-*` hooks and class names that scripts or tests use.
  Search `src/ui/*.js` and `test/` before renaming.
- Write untrusted text with `textContent`, never `innerHTML`.
- Never weaken a safety step: host-key confirmation before authentication,
  the reviewed plan, and the final confirmation before remote writes.

Web (`web/`):

- The root layout imports the kit through `app/kit.css`, which puts it in the
  cascade layer `kit`. The Cloudflare build links page modules before the kit,
  so without the layer the kit would win every tie. Keep page styles unlayered.
- Use the React components in `web/app/components/ui/`. They render the kit
  markup; add to them instead of creating new styling systems.
- Page-specific styles go in a CSS module next to the page and use kit tokens.
  Styles shared across site pages, such as section titles, hill edges and
  scroll reveals, live in `app/site.module.css`.
- The root layout renders `SiteFooter` after every page. Keep its links and
  computed copyright year.
- Keep install commands and security attributes exact; tests guard them.
- `web/proxy.ts` sends a Content Security Policy with a fresh nonce on every
  page: scripts need the nonce (`'strict-dynamic'`), styles may be inline,
  and images, fonts, connections and frames stay on the site. Hosted ChatGPT
  sign-in is off until OpenAI approves access (issue #95), so add no OpenAI
  origin, loopback frame or extension exception before then.
  An inline `<script>` reads the nonce from the `x-nonce` request header;
  never add `'unsafe-inline'` to `script-src`.

## Verification

For each changed view, before handing off:

1. Run it: the wizard through `npm run preview` (sanitized, no live sign-in)
   or a QA launcher with fake services; the web app with `next dev`.
2. Use one headless browser tab and close it afterwards. Do not drive the
   owner's personal browser for routine checks.
3. Check 1280 x 720, 1440 x 900, 1024 x 768 and 390 x 844 in light and dark
   themes. In the wizard and dashboard, measure the one-screen rule. On the
   hosted site, check that the page scrolls naturally and add 320 px wide.
   Everywhere, measure horizontal overflow, check focus order with the
   keyboard, and read the console.
4. Audit against the Front-End Checklist with the `frontend-checklist-global`
   skill. Report findings with rule ids.
5. Run the affected root and web tests. Tests guard behavior, not class names
   or wording.

## Home illustration

The home page keeps the Doorway scene: the green two-eyed mascot, its cream
doorway, a cloud and a workshop joined by one road, drawn as original vectors in
`web/app/components/relay/World.tsx`. It is the hero of the scrolling home page,
an unboxed landscape below the headline and the install action. Let it span the
page width and blend into the canvas, without a card background, border, rounded
clipping, shadow or backing sheet (owner decision, 2026-10-04). Keep the
headline and actions in their content container.

- Style: flat fills, one darker shade per object, one ink outline of even weight.
  No gradients, blur or texture. Hills and the road have no ink outline, so the
  places stand out. Colors are `--world-*` values in `World.module.css`, for this
  illustration only.
- Size: the scene takes the height left below the headline, so the mascot shows
  on the first screen. Its hills run past both sides and the stage clips them.
- Backdrop follows the theme: pastel green sky and darker green hills by day,
  black sky and charcoal hills by night. Night adds a moon, stars, a lit window
  and the mascot asleep in its cap, in front of the doorway.
- The loop tells the route: a message leaves n8n, the door checks its key, the
  mascot hops as it passes, the cloud answers, and the reply goes back.
- On phones the camera follows the message from place to place, and Pause sits
  above the artwork so it does not cover it. With reduced motion there is no
  camera, so phones show the whole scene, smaller.
- Cream pill labels name the three parts by role: Your AI plan on the cloud,
  Relmio above the doorway and Your n8n above the workshop. They are page text
  placed over the scene, so they stay readable at every width, and they are
  hidden from assistive technology with the scene; the sub-line above says the
  same.
- With a mouse, the mascot's eyes follow the pointer and the far layers shift a
  little. Nothing depends on it.

Keep the pause control and the still described under Motion.

## The home story

How it works follows one request in three steps: Your n8n asks, Relmio checks
the key, Your plan answers. The steps are an ordered list that carries the full
meaning. Beside it a picture window shows the same drawing as the hero, moved in
on the current step's place. `Trip` names that place in `data-stop`, and
`World.module.css` does the rest. The drawing itself is rendered on the server.

- The window is Relmio's doorway: a cream arch with an ink line inside and out.
  It is the one framed scene on the site.
- The page scrolls as usual. An observer only notes which step is at the middle
  of the screen. Never take over scrolling.
- Wide windows keep the picture beside the steps. Narrow ones keep it under the
  top bar, and the steps pass below it without being covered. Windows too short
  for both let it scroll away.
- The current step has a filled number and the others an outlined one. Text keeps
  its full contrast in every step.
- Without JavaScript the picture is a still of the doorway and every step is
  readable. In forced colors the picture is hidden.

## Figures

Shared figures explain a setup step with a picture. Both apps use the same
files in `src/ui/figures`:

| Figure | Files | Shows |
| --- | --- | --- |
| How the pieces connect | `connect.svg`, `connect-narrow.svg` | Your AI plan, sign-in, the Relmio companion on a private network with no public port, the Relmio key, your unchanged n8n |
| Your computer and your server | `computer-server.svg`, `computer-server-narrow.svg` | The wizard on this computer, the checked SSH connection, n8n and the companion side by side |
| Docker network | `docker-network.svg`, `docker-network-narrow.svg` | n8n and the companion on one private Docker network, nothing published |
| Shown once | `key-once.svg`, `key-once-narrow.svg` | The key appears once, you copy it, you paste it into n8n's API Key field |
| Fingerprint match | `fingerprint.svg`, `fingerprint-narrow.svg` | The same SSH fingerprint in Relmio and in the host's console |

How they work:

- Each figure has a wide drawing, 640 units across, and a narrow one, 280
  units across. A container query on `.rm-figure` shows the narrow drawing when
  the figure is under 520 px wide, so labels stay between about 12 and 17 px
  from a 240 px help dock to a 720 px reading column.
- Pages inline the drawings instead of loading them as images. The kit then
  repaints them from theme tokens, which follow the explicit Light and Dark
  choice as well as System, labels use the page font, and labels stay real
  text that a later translation can replace.
- Each file also carries the light colors as presentation attributes, so
  GitHub and the npm package show it as an ordinary image. Inline, the kit's
  `rm-fig-*` classes override those attributes without `!important`.
- Site: `npm run ui:sync` turns the files into `web/app/figures.ts`, and the
  server component `Figure` in `web/app/components/ui/Figure.tsx` inlines
  them. It adds no client JavaScript.
- Wizard: put an empty slot in the page, `<div class="rm-figure__art"
  role="img" aria-label="…" data-figure="connect">` inside `<figure
  class="rm-figure">`, and call `renderFigures()` from `/figures.js`. It
  fetches both drawings from the wizard's own origin and imports them with
  `DOMParser`, so the strict policy holds. Empty figures have no layout box;
  a failed drawing removes its figure while the nearby explanation stays.
  `bindFigureDisclosures()` binds the slot's nearest disclosure and makes
  one load attempt when it first opens, including after a failed request.
  Opening an outer disclosure does not eagerly load a nested figure.
- Docs: show the wide file as a Markdown image,
  `![What it shows](../src/ui/figures/connect.svg)`. GitHub and the npm package
  display the file. `web/scripts/generate-docs.mjs` points the image at the
  figure, and the docs renderer inlines it with the alt text as its label.
  Other guide images must be PNG files under `docs/`; the generator
  copies them to `web/public/docs-images` and records their size, and images
  after the first section heading load lazily. Every image needs alt text.

Wizard slots stay optional and closed by default:

| Step | Figure and disclosure |
| --- | --- |
| Every server route's review | `connect`, in See how the pieces connect. On ChatGPT, Claude and Local model this sits inside the existing review-details disclosure. Assistant and Local model explicitly explain that the plan-based drawing differs from their setup. |
| Every server route's network choice | `docker-network`, in See the Docker network beside the hint. Network warnings stay visible. |
| Ready with a Relmio key, including local companions | `key-once`, in Shown once beside In n8n. The ignored local-model placeholder and Assistant sandbox settings do not get a Relmio-key drawing. |
| Server-check Help | `computer-server`, in Your computer and your server inside the help dock. It appears only while the hosting choice is visible. |

Every slot has `role="img"` and an `aria-label` explaining the drawing.
The wide/narrow drawings and their real text labels follow the kit theme;
no wizard figure animates. The key disclosure shares the recipe heading's
row so it adds no closed-state row. Assistant Ready keeps its model-choice
explanation in a disclosure; its key and Platform warnings remain visible.

Mechanisms compared before choosing:

| Mechanism | Theme | Labels | Verdict |
| --- | --- | --- | --- |
| `<img>` or a CSS background of the SVG files | Sees only the system preference inside the image, never `data-theme` | Not page text, no page fonts, one fixed size | Only where nothing else can show: GitHub and the npm package |
| SVG sprite with `<use>` | Custom properties inherit into the copy, but per-part colors from an external sprite are unreliable across browsers | Inside a shadow tree, one fixed layout | Rejected |
| Inline SVG from the shared files | Kit classes and tokens, so both theme choices work | Real text in the page font, a layout for each width | Chosen. All ten drawings add about 4.7 KB gzip to the site bundle |

Rules for a drawing:

- The root is `<svg xmlns="http://www.w3.org/2000/svg" class="rm-fig
  rm-fig--wide" viewBox="0 0 W H" width="W" height="H" aria-hidden="true">`,
  with `rm-fig--narrow` on the narrow file.
- No `<script>`, `<style>`, `style` attributes, event handlers,
  `<foreignObject>`, `<image>`, `<use>`, links, ids or outside URLs.
  `test/figures.test.js` checks this.
- Paint with the classes `rm-fig-bg`, `rm-fig-tile`, `rm-fig-zone`,
  `rm-fig-line`, `rm-fig-sage`, `rm-fig-gold`, `rm-fig-dot`, `rm-fig-ink`,
  `rm-fig-muted` and `rm-fig-caption`, with the light color beside each as a
  presentation attribute. The doorway, the mascot and terminal panels keep
  their own colors in both themes.
- Labels are `<text>` elements on one line each: 15 units semibold for names,
  13 for details and 12 for small labels. Keep each label inside its tile in
  both drawings.
- The drawings are hidden from assistive technology. Give the slot `role="img"`
  and an `aria-label` that says what the figure shows, or put the meaning in
  the text beside it.
- In forced colors the kit repaints outlines and labels in system colors.
- Figures are still.

To add a figure:

1. Draw `<name>.svg` and `<name>-narrow.svg` in `src/ui/figures` by the rules
   above.
2. Add the name to `FIGURE_NAMES` in `src/ui/figures.js`, and both files to the
   server file map in `src/web/server.js`.
3. Run `npm run ui:sync` in `web/`.
4. Use it: `<Figure name="…" label="…" />` on the site, a `data-figure` slot in
   the wizard, or a Markdown image in a guide.
5. Run `node --test test/figures.test.js test/package-contents.test.js` and the
   web tests.

## Do and don't

Do:

- Reuse a kit component before writing new CSS.
- Write the shortest copy that keeps the meaning, then test it in the layout.
- Put the next action where the eye ends: the panel footer, right side.

Don't:

- Add a second component library, CSS framework or icon set.
- Stack warnings. One notice per view, with details inside it.
- Use a scrollbar to fit content at the target sizes.
- Center everything, use four equal feature cards with an oversized banner, or
  decorate with badges.
