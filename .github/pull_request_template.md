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

## Provider source check

`AGENTS.md` asks for a dated OpenAI source check with every update. A short addendum that says the changed flow is not affected still counts.

- [ ] The dated source check in `docs/` is added or updated for this change.
- [ ] If sign-in, stored data or what is sent to a provider changed: README, npm README and the guides say the same thing as the code. Otherwise, write "not affected".

## Docs and changelog

- [ ] `CHANGELOG.md` has an entry for user-visible changes: under **Unreleased**, or under the dated release entry when this pull request prepares that release.
- [ ] Docs match the new behavior.
