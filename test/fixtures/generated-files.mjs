// Normalized digests for fixed inputs. Not a literal byte comparison.
// withoutVersion removes package and gateway version values. The return converts CRLF to LF before hashing.
// One network, install id and model choice. Claude uses amd64, fixed models, key and time.
// Left out: SIWC-generated package.json and package-lock.json, and local n8n-stack templates.
// GENERATED_FILE_SHA256 was captured from commit 81c5884. Change a digest only together with a reviewed way for existing installs to keep working.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const INSTALL_ID = "d".repeat(32);
const TOKEN_SHA256 = "e".repeat(64);
const NETWORK = "fixture-n8n";
const REGISTRATION = "registration_fixture";
const GIB = 1024 ** 3;

// Source files the other companion images copy unchanged, relative to src/. The Claude bundle
// below already holds the Claude gateway and launcher.
const IMAGE_SOURCES = Object.freeze([
  "gateway/openai-oauth-sidecar.mjs",
  "gateway/codex-app-server.mjs",
  "gateway/codex-chat.js",
  "services/siwc-session.mjs",
  "services/siwc-handoff.mjs",
  "services/local-integration-lifecycle-lock.js",
  "services/codex-images.mjs",
  "services/model-discovery.mjs",
  "infrastructure/local-process.js",
  "infrastructure/process-identity.js",
  "supergrok/runtime.js",
  "supergrok/chat.js",
  "supergrok/session.js",
  "local-model/catalog.mjs",
  "local-model/acquisition.mjs",
]);

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
// Three Compose files record the Relmio version; a release changes only that value.
const withoutVersion = (text) =>
  text.replace(/(RELMIO_(?:PACKAGE|GATEWAY)_VERSION: "?)[0-9A-Za-z.+-]+/gu, "$1<version>");

export async function generatedFiles(sourceRoot = new URL("../../src/", import.meta.url)) {
  const load = (path) => import(new URL(path, sourceRoot));
  const [templates, safety, endpoints, sidecar, superGrok, model, assistant, assistantTemplates, companion] =
    await Promise.all([
      "domain/templates.js", "domain/safety.js", "domain/local-endpoints.js", "domain/local-n8n-sidecar.js",
      "domain/local-n8n-supergrok.js", "domain/local-n8n-model.js", "domain/assistant.js",
      "domain/assistant-templates.js", "claude/companion.js",
    ].map(load));
  let byte = 0;
  const randomBytes = (size) => Buffer.alloc(size, ++byte);
  const withSearch = assistant.createAssistantInstallation({ randomBytes, includeSearxng: true });
  const withoutSearch = assistant.createAssistantInstallation({ randomBytes, includeSearxng: false });
  const secrets = { sandboxApiKey: "a".repeat(43), runnerRegistrationToken: "b".repeat(43), runnerApiKey: "c".repeat(43), searxngSecret: "s".repeat(43) };
  const hostResources = { memoryBytes: 32 * GIB, cpus: 8, diskAvailableBytes: 500 * GIB };
  const codex = { tokenSha256: TOKEN_SHA256, installId: INSTALL_ID, registrationId: REGISTRATION };
  const files = {
    "n8n-openai-oauth/vps/Dockerfile": templates.createDockerfile(),
    "n8n-openai-oauth/vps/Dockerfile.dockerignore": safety.SIDECAR_BUILD_IGNORE_CONTENT,
    "n8n-openai-oauth/vps/docker-compose.yml": templates.createComposeFile({
      networkName: NETWORK, registrationId: REGISTRATION, runtimeId: "vps_n8n", tokenSha256: TOKEN_SHA256,
    }),
    "n8n-openai-oauth/local/Dockerfile": sidecar.createLocalN8nSidecarDockerfile({ installId: INSTALL_ID }),
    "n8n-openai-oauth/local/.dockerignore": sidecar.createLocalN8nSidecarDockerignore(),
    "n8n-openai-oauth/local/docker-compose.yml": sidecar.createLocalN8nSidecarComposeFile({
      installId: INSTALL_ID, networkName: NETWORK, registrationId: REGISTRATION, tokenSha256: TOKEN_SHA256,
    }),
    "n8n-supergrok-oauth/Dockerfile": superGrok.createLocalN8nSuperGrokDockerfile({ installId: INSTALL_ID }),
    "n8n-supergrok-oauth/.dockerignore": superGrok.createLocalN8nSuperGrokDockerignore(),
    "n8n-supergrok-oauth/docker-compose.yml": superGrok.createLocalN8nSuperGrokComposeFile({
      installId: INSTALL_ID, networkName: NETWORK, tokenSha256: TOKEN_SHA256,
    }),
    "xai-grok-build/Dockerfile": endpoints.createGrokBuildDockerfile(),
    "xai-grok-build/.dockerignore": endpoints.createLocalDockerignore("xai-grok-build"),
    "xai-grok-build/requirements.toml": endpoints.GROK_BUILD_REQUIREMENTS_TOML,
    "xai-grok-build/docker-compose.yml": endpoints.createGrokBuildComposeFile({
      port: 14502, tokenSha256: TOKEN_SHA256, installId: INSTALL_ID,
    }),
    "codex-chatgpt/Dockerfile": endpoints.createCodexDockerfile(),
    "codex-chatgpt/.dockerignore": endpoints.createLocalDockerignore("codex-chatgpt"),
    "codex-chatgpt/config.toml": endpoints.createCodexConfig(),
    "codex-chatgpt/requirements.toml": endpoints.createCodexRequirements(),
    "codex-chatgpt/docker-compose.yml": endpoints.createCodexComposeFile({ port: 14500, ...codex }),
    "codex-chat/Dockerfile": endpoints.createCodexChatDockerfile(),
    "codex-chat/.dockerignore": endpoints.createLocalDockerignore("codex-chat"),
    "codex-chat/config.toml": endpoints.createCodexChatConfig(),
    "codex-chat/requirements.toml": endpoints.createCodexChatRequirements(),
    "codex-chat/docker-compose.yml": endpoints.createCodexChatComposeFile({ port: 14501, ...codex }),
    "n8n-local-model/Dockerfile.acquisition": model.createLocalN8nModelAcquisitionDockerfile({ installId: INSTALL_ID }),
    "n8n-local-model/.dockerignore": model.createLocalN8nModelDockerignore(),
    "n8n-local-model/docker-compose.yml": model.createLocalN8nModelComposeFile({
      installId: INSTALL_ID, networkName: NETWORK, modelId: "qwen3:0.6b", hostResources,
    }),
    "n8n-ai-assistant/docker-compose.yml": assistantTemplates.createAssistantComposeFile({
      networkName: NETWORK, installation: withSearch,
    }),
    "n8n-ai-assistant/docker-compose.yml (no search)": assistantTemplates.createAssistantComposeFile({
      networkName: NETWORK, installation: withoutSearch,
    }),
    "n8n-ai-assistant/searxng-settings.yml": assistantTemplates.createSearxngSettings(),
    "n8n-ai-assistant/.env": assistantTemplates.createAssistantEnv(secrets, { includeSearxng: true }),
  };
  const bundle = await companion.buildClaudeCompanionBundle({
    network: NETWORK, arch: "amd64", models: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"],
    now: () => Date.parse("2026-12-01T00:00:00.000Z"), key: "k".repeat(43),
  });
  for (const { path, contents } of bundle.files) files[`n8n-claude-oauth/${path}`] = contents;
  for (const path of IMAGE_SOURCES) files[`source/${path}`] = await readFile(new URL(path, sourceRoot), "utf8");
  return files;
}

export async function generatedFileDigests(sourceRoot) {
  const files = await generatedFiles(sourceRoot);
  // CRLF from a Windows checkout becomes LF before hashing. The recorded digests are of that normalized text.
  return Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256(withoutVersion(text.replaceAll("\r\n", "\n")))]));
}

export const GENERATED_FILE_SHA256 = Object.freeze({
  "n8n-openai-oauth/vps/Dockerfile": "b9a983249816dde87757153e06b928c29fa438dbc1acff77735becce138c45a9",
  "n8n-openai-oauth/vps/Dockerfile.dockerignore": "03b3fc9cddad70eddcfb762a16fc19bd8e37b64bbed6a80c6c0fd10b645de73c",
  "n8n-openai-oauth/vps/docker-compose.yml": "ac25d8749edf18e41711d2d8d6b24a4ce34b0b0da5e5860c040c580689e99e97",
  "n8n-openai-oauth/local/Dockerfile": "2d1d5a0818787d4f1a16e8ce5fd2df5db4f183b0d350e0210eb61d32aa1e62cd",
  "n8n-openai-oauth/local/.dockerignore": "a42e100015f34000a462be11e039a12ca9f3688e8210f91a93406f0047c0e4d8",
  "n8n-openai-oauth/local/docker-compose.yml": "0501e5e69f011dccc6d6e54ff7b2a2f3beccabfc4aeee14e05d96a2766be4d84",
  "n8n-supergrok-oauth/Dockerfile": "f9902d94c6ee946e42be5abfac1b1849b187dc70049201dad67fd4b0dea3fc71",
  "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
  "n8n-supergrok-oauth/docker-compose.yml": "c1b8a4e12623c2477f32373b8008f952ad810cfa7e126f9440f740bc580eb5be",
  "xai-grok-build/Dockerfile": "2b148cf14948c6d924d2ee88a301775bf0da415655093aae9930066f9dd10339",
  "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
  "xai-grok-build/requirements.toml": "bba86dfdbf66f10bb1bef1efc7fecb487befd3d782c6d1693385c0a7d2b4d99b",
  "xai-grok-build/docker-compose.yml": "68eb7728f9f7497f6f18a3e8ca5539b3262bf4092a1fa23ea9f64a846265ffd2",
  "codex-chatgpt/Dockerfile": "fad8699f2b4da404c29f6995bfe46b0ade55f3a3d509474b5530b3c7d5c86d43",
  "codex-chatgpt/.dockerignore": "54e06ebc5874bc5b7d36a07ac3f08c01f9992d2f5c12abc2d0066e7bacedda05",
  "codex-chatgpt/config.toml": "532cc00764893dfbfb08a7acb7f812040944729686cb950bbace737c9c88e4b5",
  "codex-chatgpt/requirements.toml": "3967c6c4c7cba103bbf385ed11f4a8f02b05fc955cad3b71db977eb0f1363868",
  "codex-chatgpt/docker-compose.yml": "3ecd001a99b4564f9a222f6fef4272a178ed76583528bbfb7831f7cb6395e00d",
  "codex-chat/Dockerfile": "b5eaa4e99985f39b3004733e4a84efab46e1a8769dd1eed69aa9bbfecbffcde0",
  "codex-chat/.dockerignore": "650877d006ba99e28595f2260946cba4bff0d154ceb1b0d7162bb001caf2adfb",
  "codex-chat/config.toml": "7fea2c4ccb0e228ad85632a905e65d3ab1759015ef8fcb1aa4658319f278cbd1",
  "codex-chat/requirements.toml": "a3b0c2cb0077bd3fab87e14ca6d341fb80a680e2447dfa87d399d6b427f2db7b",
  "codex-chat/docker-compose.yml": "606809ac09046fcb99708b96d7a310aa6bcfe34231c3830e298dcc688d88bc08",
  "n8n-local-model/Dockerfile.acquisition": "3ab4965ad9ec8bbb16fc81f8f8d7e4ee09caf04759458372957ac153cd9e72ed",
  "n8n-local-model/.dockerignore": "0e580cf522169d1336f94b2b2138f2664448a820117859e7530a240db61eeb1a",
  "n8n-local-model/docker-compose.yml": "31d8e45dc247d7926fda33adf76367aaf5d4aa17115dc6985558dc351d42d3c7",
  "n8n-ai-assistant/docker-compose.yml": "909bc458a22f60b99a69f35654e1c4872f46593886bffeacdd83d8d28fc4cf2b",
  "n8n-ai-assistant/docker-compose.yml (no search)": "db8b76b12c277e7aa6376c76331c1e2563a7fb76ae8200a9aac091b11d2146e2",
  "n8n-ai-assistant/searxng-settings.yml": "934b3f0ebed64ed16b4805d9258491c01948e69cb8da13561c065d0e086ea2a1",
  "n8n-ai-assistant/.env": "98ef07dada692d779bf71717f0bc63cec0c98c822841dc2f9f535ce83065accc",
  "n8n-claude-oauth/Dockerfile": "43a803eedb14363d0388ee07c98bd493d661e2cab08a61644d70f718249677c9",
  "n8n-claude-oauth/compose.yml": "14c0bdb9d2a570b8841e18f4d737e1ad02188cc8e1a3b88b9e4259785535e7ac",
  "n8n-claude-oauth/login.sh": "eef19f4eb91d29c3ce48e6c7c619a69955d9d3c6e386d7c6612e657ba06406f5",
  "n8n-claude-oauth/renew.sh": "ffdb77224588e794d91556ddc9dfd36f618ad4b5d73e797f8b6ef05749ffbdea",
  "n8n-claude-oauth/app/src/gateway/claude-chat.js": "a4660c0b9324321802fb854b82cdc49b7a79b5845e5a9f7094c218f60ad2044d",
  "n8n-claude-oauth/app/src/claude/launcher.js": "209edfb7e58ee95c6d1bf8c56ab0de6899f4efd77accc36eb6eb07a269a16d3d",
  "n8n-claude-oauth/app/package.json": "167067703f85caae1140e817378c86c5324746943f29b2a2cbe40efe49e26717",
  "n8n-claude-oauth/.env": "b0ca719201bcfbad31c1feda15a31b0bfc223f5fc44ba46a95df2c6900c96937",
  "n8n-claude-oauth/launch.json": "ca4212aeb21a4d8bf18ca9972c4fdd8455a43ecf0cc10f1945fc3b5723300e47",
  "source/gateway/openai-oauth-sidecar.mjs": "b52bfa08bad747742013fa949131eaf89dcafc22ac2155d84b51db8d02af5d29",
  "source/gateway/codex-app-server.mjs": "973c016fedddd4d9cf96e3015df3942101fcbf083f502ce4f1227aa8fcc1138a",
  "source/gateway/codex-chat.js": "b4a98a9c44b60391e6b17d522e097d18ed3d5582f94717666f72b8fa625d6bb1",
  "source/services/siwc-session.mjs": "382c9e791b0ed1fd1b52b47e04f7d6e348ee0871dd2e6426635c9217f14d0539",
  "source/services/siwc-handoff.mjs": "b174e19406177d191b4734e9946bc32f5c7ee9827bd7323f3a7b19a8c1a9c47e",
  "source/services/local-integration-lifecycle-lock.js": "a8da09385a8b921ed4faaa5ba973318b21658d4941e06a90f6ef28cd05a12001",
  "source/services/codex-images.mjs": "e81bef878c5b234c26b700fbe9012de06c55e3ab3ada0a1ab0f1e592f67e7795",
  "source/services/model-discovery.mjs": "03b2c485e673518525fff45af4cd5a9894199e589fd3351f8fc93ca3f2fbe53a",
  "source/infrastructure/local-process.js": "a26f50848a6d46146ce5c8b651dacb6a722249ddc91bf6fcba9628c466bbb4db",
  "source/infrastructure/process-identity.js": "945684a277b272496669548ae7322bf89ecada5150aea294c0754cdb2f523049",
  "source/supergrok/runtime.js": "0ae0ed1392527e44493e1d1e80794431fe7b441e2df9b01990dc74310333bfd6",
  "source/supergrok/chat.js": "48ba0082d094b04f97818eb7b0c98fe0dcb3d15a19b09f7665b926b92f9a1a8d",
  "source/supergrok/session.js": "dd5a8e28a66fa6d420299e0b69d3454d01834a8c6c89f42681ce58e7f201bbb5",
  "source/local-model/catalog.mjs": "7815c08b47770a947ce4f4adcf3270bf719189314c78f2090d3cebbd4ee2af40",
  "source/local-model/acquisition.mjs": "b7e0b2b2f9d334b6e9f0c9db0248143ea1a2d7bf48421037dbf0f2617d42044d",
});
