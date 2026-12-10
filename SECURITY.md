# Security policy

## Supported versions

Security fixes go into the latest release on npm (`relmio@latest`) and the
hosted installers. Older versions do not get patches. Update first, then check
whether the problem still exists.

## Report a vulnerability

Report it privately. Do not open a public issue or pull request for a security
problem.

1. Open [a private vulnerability report](https://github.com/Demonbane18/relmio/security/advisories/new)
   on GitHub.
2. Describe the affected version, the route (for example the VPS wizard, a
   local companion, an installer or the website), what an attacker needs, and
   the impact.
3. Add the smallest steps that reproduce it.

Leave out anything live: OAuth tokens, API keys, one-time Relmio keys, SSH
passwords or private keys, real server addresses, hostnames, workflow data and
unredacted logs. If a credential was exposed, revoke it before you write.

Relmio has one maintainer. You will get a reply as soon as the report is read,
and the fix is released with a changelog entry under **Security**. If you want
credit, say how you would like to be named.

## Scope

In scope: the `relmio` npm package, the browser wizard, the generated Docker
companions, the hosted installers (`install.sh`, `install.ps1`, `install.cmd`),
the release workflows and the hosted website.

Out of scope: n8n itself, provider services (OpenAI, Anthropic, xAI), Docker,
your VPS provider, and anything that needs root or Docker administrator access
on a machine you already control.

The design limits and known residual risks are listed in
[Security and limits](docs/security.md).
