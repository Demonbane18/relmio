# Relmio Web

The hosted Relmio product page and documentation. It presents the relay model,
explains its safety boundaries, and links to the local install. Hosted chat and
its ChatGPT sign-in remain off; a public hosted integration has a separate
registration and runtime contract.

The installed wizard uses the documented local OSS SIWC flow with dynamic
registration. That flow needs no commercial approval, partner client or client
secret. Identity, consent to use a ChatGPT plan and completed inference are
separate checks; account eligibility and provider limits still apply.

## Local development

Requires Node.js 24.x.

```bash
npm install
npm run dev
```

The local site runs at `http://localhost:3000`.

## Release checks

```bash
npm run lint
npm run typecheck
npm test
npm run build:vercel
npm audit --audit-level=high
```

`npm test` checks the generated UI kit and docs, builds the Vinext application
that ships to Cloudflare, and tests its rendered pages and behavior.
`npm run build:vercel` builds the Next.js application kept for a return to
Vercel. Run the full audit because the Worker bundles code from development
dependencies, including the React Server Components decoder.

## How it works

The home page's How it works section is server-rendered: one request's trip in
three steps, What you need, and every route in two lists, For n8n and For
developers, each with its guide link.

`World` draws one flat SVG scene for two uses. `DoorwayHero` loops it as the hero,
with a Pause control. `Trip` shows it in a picture window beside the steps and
moves in on the current one; an `IntersectionObserver` notes which step that is.
All motion is CSS, and reduced motion gives a complete still. See "Home
illustration" and "The home story" in `../DESIGN.md`.

Claude is labelled Experimental, and its provider notice shows once in the
section. The Claude route distinguishes the VPS wizard from the
macOS/Linux-only companion and command-line setup, and keeps sign-in in the
owner's terminal. Product facts come from `../docs/claude-subscription.md`.

## Figures

`npm run ui:sync` turns the shared drawings in `../src/ui/figures` into
`app/figures.ts`; the `Figure` component inlines them so the theme recolors
them. Guides show a figure by linking its wide file as a Markdown image. See
"Figures" in `../DESIGN.md`.

## Chat route

`/api/chat` answers every method with `410 Gone` and `Cache-Control: no-store`.
It does not read the request, use credentials, call OpenAI, or log anything.
The home page's `#chat` section explains the change. Its button clears the
saved sign-in (IndexedDB database `openai-oauth`) for that site only. If you
signed in at `relmio.vercel.app` or a preview address, clear that site's data
in your browser settings.

## Deployment

A Cloudflare Worker (`relmio-web`) serves the production site at
<https://relmio.jpfusin.tech> since 2026-12-04, when the Vercel project was
paused for exceeding its free tier. Deploy from `web/` on a clean `main`
checkout, with Node.js 24:

```bash
npm ci --ignore-scripts
npm run build
npx wrangler deploy
```

`vite.config.ts` attaches the custom domain and turns the workers.dev address
off. Deploys are manual; nothing deploys on merge. HTML keeps the per-request
nonce Content Security Policy from `proxy.ts`. The tracked
`.openai/hosting.json` file supplies the storage binding names to
`vite.config.ts`.

The Worker redirects HTTP requests for `relmio.jpfusin.tech` to HTTPS before
serving pages or static files, including the installers. Hashed build files
under `/assets/` skip the Worker, so they also answer over HTTP. Only pages that
were already redirected request them. Local previews still work over HTTP.

To return to Vercel:

1. Resume the paused project and verify the fallback build. `vercel.json`
   selects Next.js and runs `npm run build:vercel`.
2. In Cloudflare Workers & Pages, open `relmio-web`, then **Settings** >
   **Domains & Routes**. Detach the `relmio.jpfusin.tech` custom domain.
3. Once Cloudflare releases the managed DNS record, restore the `relmio` CNAME
   in Cloudflare DNS using the target Vercel shows. Verify HTTPS and the three
   installers. Remove the custom domain from `vite.config.ts` before deploying
   the Worker again or it will try to reclaim the hostname.

## Generated documentation

Run `npm run docs:generate` after changing the repository guides or changelog.
It refreshes `app/docs/generated-content.ts` and `app/docs/generated-sections.json`;
`npm run docs:check` checks both. Guide entries in `scripts/generate-docs.mjs`
can set a short plain-text `summary` for index cards and metadata.

Put each shared figure in its own paragraph, outside links. Keep other guide
images under `docs/`. The generator owns `public/docs-images/`: it removes
unused PNG and SVG copies, and `docs:check` reports them without writing.
Do not put originals or symlinks in that folder.

Docs search loads the section index from the site's own build on first focus.
It matches plain substrings in headings and section text, then links to the
matching headings below the guide results.
