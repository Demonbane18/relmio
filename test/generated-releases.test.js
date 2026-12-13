import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  PREVIOUS_RELEASES, createCodexChatComposeFile, createCodexComposeFile, createGrokBuildComposeFile,
  createGrokBuildDockerfile, createLocalDockerignore,
} from "../src/domain/local-endpoints.js";
import { createLocalN8nSidecarComposeFile } from "../src/domain/local-n8n-sidecar.js";
import {
  createLocalN8nSuperGrokComposeFile, createLocalN8nSuperGrokDockerfile, createLocalN8nSuperGrokDockerignore,
} from "../src/domain/local-n8n-supergrok.js";
import { INPUTS } from "./fixtures/local-companions-v0.25.1.mjs";
import { GROK_SOURCE_SHA256, RELEASE_SHA256, releaseFiles } from "./fixtures/local-companions-releases.mjs";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

test("the release fixtures hold the exact files every release generated", () => {
  for (const [release, hashes] of Object.entries(RELEASE_SHA256)) {
    const files = releaseFiles(release);
    for (const [path, hash] of Object.entries(hashes)) {
      const [target, name] = path.split(/\/(.+)/u);
      assert.equal(sha256(files[target][name]), hash, `${release} ${path}`);
    }
  }
});

test("the recorded release values reproduce each release's generated files", () => {
  const { installId, tokenSha256 } = INPUTS;
  for (const [release, hashes] of Object.entries(RELEASE_SHA256)) {
    const { version, grokBaseImage } = PREVIOUS_RELEASES.find((entry) => entry.version === release);
    const generated = {
      "xai-grok-build/Dockerfile": createGrokBuildDockerfile({ baseImage: grokBaseImage }),
      "xai-grok-build/.dockerignore": createLocalDockerignore("xai-grok-build"),
      "xai-grok-build/docker-compose.yml": createGrokBuildComposeFile({ port: INPUTS.grokBuildPort, tokenSha256, installId, version }),
      "n8n-supergrok-oauth/Dockerfile": createLocalN8nSuperGrokDockerfile({ installId, baseImage: grokBaseImage }),
      "n8n-supergrok-oauth/.dockerignore": createLocalN8nSuperGrokDockerignore(),
      "n8n-supergrok-oauth/docker-compose.yml": createLocalN8nSuperGrokComposeFile({
        installId, networkName: INPUTS.superGrokNetwork, tokenSha256: INPUTS.superGrokTokenSha256, version,
      }),
      "codex-chat/docker-compose.yml": createCodexChatComposeFile({
        port: INPUTS.codexChatPort, tokenSha256, installId, registrationId: INPUTS.codexRegistrationId, version,
      }),
      "codex-chatgpt/docker-compose.yml": createCodexComposeFile({
        port: INPUTS.codexPort, tokenSha256, installId, registrationId: INPUTS.codexRegistrationId, version,
      }),
      "n8n-openai-oauth/docker-compose.yml": createLocalN8nSidecarComposeFile({
        installId, networkName: INPUTS.bridgeNetwork, registrationId: INPUTS.bridgeRegistrationId, tokenSha256,
      }),
    };
    assert.deepEqual(Object.fromEntries(Object.entries(generated).map(([path, text]) => [path, sha256(text)])), hashes, release);
  }
});

test("every published release since 0.20.0 stays recognized after later upgrades", async () => {
  const changelog = await readFile(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  const published = [...changelog.matchAll(/^## \[(\d+)\.(\d+)\.(\d+)([^\]]*)\] - /gmu)]
    .filter(([, major, minor]) => Number(major) > 0 || Number(minor) >= 20)
    .map(([, major, minor, patch, rest]) => `${major}.${minor}.${patch}${rest}`);
  assert.deepEqual(
    PREVIOUS_RELEASES.map((entry) => entry.version).sort(),
    published.sort(),
    "Add each published release, with the Grok base image it generated, to PREVIOUS_RELEASES in src/domain/local-endpoints.js.",
  );
});

test("the Grok gateway sources still match what every listed release installed", async () => {
  // Grok Build sign-in compares the installed copies with these files byte for byte. Changing them
  // needs a reviewed way to keep earlier installs manageable first. The recorded hashes come from the
  // repository's LF files; a Windows checkout may hold CRLF, so line endings are normalized first.
  for (const [installed, source] of [["gateway.js", "runtime.js"], ["chat.js", "chat.js"], ["session.js", "session.js"]]) {
    const text = (await readFile(new URL(`../src/supergrok/${source}`, import.meta.url), "utf8")).replaceAll("\r\n", "\n");
    assert.equal(sha256(text), GROK_SOURCE_SHA256[installed], source);
  }
});
