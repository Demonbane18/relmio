## What this changes

<!-- One or two sentences on the user-visible result. -->

## Why

<!-- The issue, report or measurement behind it. Link the issue if there is one. -->

## How it was checked

<!-- Commands you ran and what you observed. Say what you could not run (live VPS, Docker, a real provider, native Windows). -->

- [ ] `npm run check`
- [ ] `npm audit --audit-level=high`
- [ ] Web checks in `web/` (only when `web/` or the installers changed)

## Safety boundaries

- [ ] Does not edit, rebuild, restart, stop or exec into an existing n8n.
- [ ] Does not publish a companion port on the host.
- [ ] Values that reach a remote command are validated, and remote commands stay static where possible.
- [ ] No token, password, key, real address or account detail appears in code, tests, logs, docs or screenshots.
- [ ] Untrusted text is rendered with `textContent`.

## Provider sign-in or disclosures

- [ ] Not affected.
- [ ] Affected: the dated source check in `docs/` is added or updated, and README, npm README and the guides say the same thing.

## Docs and changelog

- [ ] `CHANGELOG.md` has an entry under **Unreleased** for user-visible changes.
- [ ] Docs match the new behavior.
