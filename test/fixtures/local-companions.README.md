# Local companion release fixtures

These fixtures freeze the managed files earlier releases generated for local
companions, so tests can prove that an upgrade still recognizes them.

- `local-companions-v0.25.1.mjs` holds the files Relmio 0.25.1 generated for
  the installer tests' inputs (`INPUTS`): the Grok Build Dockerfile,
  `.dockerignore` and Compose file, the same three for SuperGrok for n8n, the
  Codex Chat Adapter and Codex Compose files, the local ChatGPT bridge Compose
  file, and the `launch.json` of a local Claude companion.
- `local-companions-releases.mjs` holds the SHA-256 of each of those files as
  every release from 0.20.0 to 0.25.1 generated it, the SHA-256 of the Grok
  gateway sources those releases installed, and the SHA-256 of the Claude
  `launch.json` that 0.24.0 to 0.25.1 wrote. `releaseFiles(version)` turns the
  0.25.1 files into another release's by changing the version line, and
  `test/generated-releases.test.js` checks the result against these hashes.

Releases from 0.20.0 on differ only in that version line. Earlier releases are
left out: Codex wrote a different Compose file before 0.19.0, and the ChatGPT
bridge before 0.20.0.

## How they were produced

On 2026-12-11, from tags `v0.20.0`, `v0.21.0`, `v0.22.0`, `v0.22.1`, `v0.22.2`,
`v0.23.0`, `v0.24.0`, `v0.25.0` and `v0.25.1`. Each release's own generators
wrote its files. Nothing ran Docker.

1. Export each tag's sources outside the repository:

   ```sh
   for tag in v0.20.0 v0.21.0 v0.22.0 v0.22.1 v0.22.2 v0.23.0 v0.24.0 v0.25.0 v0.25.1; do
     mkdir -p "/private/tmp/relmio-fixture-gen/$tag"
     git archive "$tag" src package.json | tar -x -C "/private/tmp/relmio-fixture-gen/$tag"
     ln -s "$PWD/node_modules" "/private/tmp/relmio-fixture-gen/$tag/node_modules"
   done
   ```

2. Save this as `/private/tmp/relmio-fixture-gen/gen.mjs` and run
   `node gen.mjs v0.20.0 v0.21.0 v0.22.0 v0.22.1 v0.22.2 v0.23.0 v0.24.0 v0.25.0 v0.25.1 > all.json`:

   ```js
   import { createHash } from "node:crypto";
   import { readFile } from "node:fs/promises";

   const sha = (value) => createHash("sha256").update(value).digest("hex");
   const installId = "d".repeat(32);
   const tokenSha256 = sha(Buffer.alloc(32, 0xdd).toString("base64url"));
   const superGrokTokenSha256 = sha(`${"1".repeat(32)}${"2".repeat(32)}`);
   const out = {};
   for (const tag of process.argv.slice(2)) {
     const root = new URL(`./${tag}/src/`, import.meta.url);
     const endpoints = await import(new URL("domain/local-endpoints.js", root));
     const superGrok = await import(new URL("domain/local-n8n-supergrok.js", root));
     const bridge = await import(new URL("domain/local-n8n-sidecar.js", root));
     const source = async (name) => sha(await readFile(new URL(`supergrok/${name}`, root), "utf8"));
     out[tag] = {
       "xai-grok-build": {
         Dockerfile: endpoints.createGrokBuildDockerfile(),
         ".dockerignore": endpoints.createLocalDockerignore("xai-grok-build"),
         "docker-compose.yml": endpoints.createGrokBuildComposeFile({ port: 14502, tokenSha256, installId }),
       },
       "grok-sources": { "runtime.js": await source("runtime.js"), "chat.js": await source("chat.js"), "session.js": await source("session.js") },
       "n8n-supergrok-oauth": {
         Dockerfile: superGrok.createLocalN8nSuperGrokDockerfile({ installId }),
         ".dockerignore": superGrok.createLocalN8nSuperGrokDockerignore(),
         "docker-compose.yml": superGrok.createLocalN8nSuperGrokComposeFile({ installId, networkName: "fixture-shared", tokenSha256: superGrokTokenSha256 }),
       },
       "codex-chat": { "docker-compose.yml": endpoints.createCodexChatComposeFile({ port: 14501, tokenSha256, installId, registrationId: "registration_codex_test" }) },
       "codex-chatgpt": { "docker-compose.yml": endpoints.createCodexComposeFile({ port: 14500, tokenSha256, installId, registrationId: "registration_codex_test" }) },
       "n8n-openai-oauth": { "docker-compose.yml": bridge.createLocalN8nSidecarComposeFile({ installId, networkName: "relmio-test-assistant-shared", registrationId: "registration_local_n8n", tokenSha256 }) },
     };
   }
   process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
   ```

3. For Claude, run each of `v0.24.0`, `v0.25.0` and `v0.25.1`'s
   `buildClaudeCompanionBundle` from `src/claude/companion.js` with network
   `fixture-shared`, arch `arm64`, the models `claude-haiku-5-5`,
   `claude-sonnet-5-5` and `claude-opus-5-5`, the key `k` x 43 and the time
   2026-11-05T00:00:00.000Z, and keep its `launch.json`. All three were the same.

4. Write the 0.25.1 texts into `local-companions-v0.25.1.mjs` as template
   literals, and the SHA-256 of every release's files into
   `local-companions-releases.mjs`. Importing both modules and comparing every
   text and hash with `all.json` found no difference.

The `/private/tmp/relmio-fixture-gen` folder was deleted afterwards.
