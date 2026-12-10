// Every file Relmio writes for a companion or copies into a companion image, for fixed inputs.
// Installs compare their files with what Relmio generates, so a changed digest means existing
// installs stop matching. GENERATED_FILE_SHA256 was captured from commit d0bc3bf: `git archive`
// of src and package.json into a temporary folder, then generatedFileDigests(<folder>/src/).
// Change a digest only together with a reviewed way for existing installs to keep working.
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

export async function generatedFileDigests(sourceRoot = new URL("../../src/", import.meta.url)) {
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
    "n8n-supergrok-oauth/Dockerfile (0.25.1 base)": superGrok.createLocalN8nSuperGrokDockerfile({
      installId: INSTALL_ID, baseImage: "node:22-bookworm-slim",
    }),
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
  return Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256(withoutVersion(text))]));
}

export const GENERATED_FILE_SHA256 = Object.freeze({
  "n8n-openai-oauth/vps/Dockerfile": "3a593f273f6a1b004d3461d78dfdef811bca97edc353e55ab3b716338f60d6e5",
  "n8n-openai-oauth/vps/Dockerfile.dockerignore": "03b3fc9cddad70eddcfb762a16fc19bd8e37b64bbed6a80c6c0fd10b645de73c",
  "n8n-openai-oauth/vps/docker-compose.yml": "ac25d8749edf18e41711d2d8d6b24a4ce34b0b0da5e5860c040c580689e99e97",
  "n8n-openai-oauth/local/Dockerfile": "f0c08dc3c4dcfbc8eacad81d4fcf474ff0c158f1b3e0d051732cc06c34cdeff3",
  "n8n-openai-oauth/local/.dockerignore": "a42e100015f34000a462be11e039a12ca9f3688e8210f91a93406f0047c0e4d8",
  "n8n-openai-oauth/local/docker-compose.yml": "0501e5e69f011dccc6d6e54ff7b2a2f3beccabfc4aeee14e05d96a2766be4d84",
  "n8n-supergrok-oauth/Dockerfile": "8a6c05745108f0a1dfae2b02c56f1b489f9b462e9cf9eb6434284a207ac2bd51",
  "n8n-supergrok-oauth/Dockerfile (0.25.1 base)": "b3a90affc4675dd655ff46d7c96a9aed0b53167b8afd704a84af81ad5767e4e7",
  "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
  "n8n-supergrok-oauth/docker-compose.yml": "c1b8a4e12623c2477f32373b8008f952ad810cfa7e126f9440f740bc580eb5be",
  "xai-grok-build/Dockerfile": "3b2d016bd16ca2c638e023a3e646021f806f5c95b4f465830d8515e625e35c66",
  "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
  "xai-grok-build/requirements.toml": "bba86dfdbf66f10bb1bef1efc7fecb487befd3d782c6d1693385c0a7d2b4d99b",
  "xai-grok-build/docker-compose.yml": "68eb7728f9f7497f6f18a3e8ca5539b3262bf4092a1fa23ea9f64a846265ffd2",
  "codex-chatgpt/Dockerfile": "021c34654b41f3a0ac7eeba2346bf8d78bfb86ce4c6db2a4ec372067626d128f",
  "codex-chatgpt/.dockerignore": "54e06ebc5874bc5b7d36a07ac3f08c01f9992d2f5c12abc2d0066e7bacedda05",
  "codex-chatgpt/config.toml": "f16fe78084fcbbd38e8d9254816d139e0104a205e12d4b72f7057b3e750b10ea",
  "codex-chatgpt/requirements.toml": "86d924d315afb4a961425198d4ddbd4e9612fbaa2379282bc61227da0c667790",
  "codex-chatgpt/docker-compose.yml": "3ecd001a99b4564f9a222f6fef4272a178ed76583528bbfb7831f7cb6395e00d",
  "codex-chat/Dockerfile": "010c437cc0465cf44224df3f35d780405139489bfc126e16ce6be03f34746add",
  "codex-chat/.dockerignore": "650877d006ba99e28595f2260946cba4bff0d154ceb1b0d7162bb001caf2adfb",
  "codex-chat/config.toml": "25e6b2c9ee8327379bd9665cf1d3ba5729be961a6c5c4efd21d2232dde2a55d2",
  "codex-chat/requirements.toml": "e657eeb6f4be9a315d15892689abc001c32e5da79e9b39bffbb5d514b1062dce",
  "codex-chat/docker-compose.yml": "606809ac09046fcb99708b96d7a310aa6bcfe34231c3830e298dcc688d88bc08",
  "n8n-local-model/Dockerfile.acquisition": "c34c2992edd0d1a97ac27a6da9a3406ee134b756829de12e1cddee7f8c41c0fe",
  "n8n-local-model/.dockerignore": "0e580cf522169d1336f94b2b2138f2664448a820117859e7530a240db61eeb1a",
  "n8n-local-model/docker-compose.yml": "dc2f605ebd7fa2ddc8e42bc7e186e0ba5630dcd672a590fc2b7a83485cd3cec7",
  "n8n-ai-assistant/docker-compose.yml": "909bc458a22f60b99a69f35654e1c4872f46593886bffeacdd83d8d28fc4cf2b",
  "n8n-ai-assistant/docker-compose.yml (no search)": "db8b76b12c277e7aa6376c76331c1e2563a7fb76ae8200a9aac091b11d2146e2",
  "n8n-ai-assistant/searxng-settings.yml": "934b3f0ebed64ed16b4805d9258491c01948e69cb8da13561c065d0e086ea2a1",
  "n8n-ai-assistant/.env": "98ef07dada692d779bf71717f0bc63cec0c98c822841dc2f9f535ce83065accc",
  "n8n-claude-oauth/Dockerfile": "b9dd95de728392091270b216289c61e8542b9c7c0786f2afcf8f25aad0c9fe7f",
  "n8n-claude-oauth/compose.yml": "8f969ad0d428b4d712e2dd7a0720bc37431475cb5dca8b9766ccf504b1805ba4",
  "n8n-claude-oauth/login.sh": "39d324ac251c40e091e59bf69e7faa0d9589d05dd70ee666785878d45981de90",
  "n8n-claude-oauth/renew.sh": "074ba6d7659a226334f561a354d559894b8b842b31f45bdd80ef1d688a25a10e",
  "n8n-claude-oauth/app/src/gateway/claude-chat.js": "65a77dbe9654be848df35c9627e707bc81a22897d0350f99902581e0610d8930",
  "n8n-claude-oauth/app/src/claude/launcher.js": "97ea68b5525f522f6d5875cab07a6277f6fb9dd581e6ebf6b162532c6055ebf3",
  "n8n-claude-oauth/app/package.json": "167067703f85caae1140e817378c86c5324746943f29b2a2cbe40efe49e26717",
  "n8n-claude-oauth/.env": "b0ca719201bcfbad31c1feda15a31b0bfc223f5fc44ba46a95df2c6900c96937",
  "n8n-claude-oauth/launch.json": "607ae9c9f14258bccea2bb260d55c0f20e9d166b1c2427ffab937982c96853c7",
  "source/gateway/openai-oauth-sidecar.mjs": "a810e26d759429ea75e656bf30dbdf4f6e1555ecf5867d25519c03163b739faa",
  "source/gateway/codex-app-server.mjs": "e6fea758bc0013b2b1e0f48727accfc69251a6552323e46e5ee5a9bc24b2fc92",
  "source/gateway/codex-chat.js": "b4a98a9c44b60391e6b17d522e097d18ed3d5582f94717666f72b8fa625d6bb1",
  "source/services/siwc-session.mjs": "3c822a29dd86e3cf33275950b5531483cfaa0d181c014fec31362060e1a54467",
  "source/services/siwc-handoff.mjs": "b174e19406177d191b4734e9946bc32f5c7ee9827bd7323f3a7b19a8c1a9c47e",
  "source/services/local-integration-lifecycle-lock.js": "f00a097c3cf9ef521fb39e4c0f55631073368b47d0d4110d53af0777c1ceef86",
  "source/services/codex-images.mjs": "ee8d4a527f93de25302517f4541068a7ae3ab016f93825fe148b90b29b614a46",
  "source/services/model-discovery.mjs": "098e79f458bf9998d959c15852ce73f7e378c26cb0c7e4a0214dd0560f990a80",
  "source/infrastructure/local-process.js": "a26f50848a6d46146ce5c8b651dacb6a722249ddc91bf6fcba9628c466bbb4db",
  "source/infrastructure/process-identity.js": "945684a277b272496669548ae7322bf89ecada5150aea294c0754cdb2f523049",
  "source/supergrok/runtime.js": "0ae0ed1392527e44493e1d1e80794431fe7b441e2df9b01990dc74310333bfd6",
  "source/supergrok/chat.js": "48ba0082d094b04f97818eb7b0c98fe0dcb3d15a19b09f7665b926b92f9a1a8d",
  "source/supergrok/session.js": "dd5a8e28a66fa6d420299e0b69d3454d01834a8c6c89f42681ce58e7f201bbb5",
  "source/local-model/catalog.mjs": "4330445e6f14821462e52e566eca430a2e20953a48a2e3c4242c10e8d7ade529",
  "source/local-model/acquisition.mjs": "b7e0b2b2f9d334b6e9f0c9db0248143ea1a2d7bf48421037dbf0f2617d42044d",
});
