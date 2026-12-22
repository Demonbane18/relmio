import { FILES, RELEASE } from "./local-companions-v0.25.1.mjs";

// SHA-256 of every managed file each release generated for the same inputs, computed by running that
// release's own generators. Releases from 0.20.0 on write the same files apart from the version line.
export const RELEASE_SHA256 = Object.freeze({
  "0.20.0": Object.freeze({
    "xai-grok-build/Dockerfile": "73acaa07ca9f09f7ef7ae3fb07cbdc78a8a2fa81a531509568d04784566474fc",
    "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "xai-grok-build/docker-compose.yml": "c98876f983e56d7b09eb13da025532576a0748426b2c5af71f7ddc0b188fb555",
    "n8n-supergrok-oauth/Dockerfile": "b3a90affc4675dd655ff46d7c96a9aed0b53167b8afd704a84af81ad5767e4e7",
    "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "n8n-supergrok-oauth/docker-compose.yml": "82c467a3fe79cb5f9d948b2e4ee8cd6120fa0fc6e326c616d6a4f2891af09329",
    "codex-chat/docker-compose.yml": "b6ec230b34a2e9d6309d5578b00be2c524d4873fd6b13aaed9692bfe8e4fcd28",
    "codex-chatgpt/docker-compose.yml": "791c8879204e568ba27c4a0894017e0b6774b73ae16575307d47d2c7a4c441bd",
    "n8n-openai-oauth/docker-compose.yml": "5b30bff6d4370ce7014a5702d956a9704322371e644175de470f81b2753b498d",
  }),
  "0.21.0": Object.freeze({
    "xai-grok-build/Dockerfile": "73acaa07ca9f09f7ef7ae3fb07cbdc78a8a2fa81a531509568d04784566474fc",
    "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "xai-grok-build/docker-compose.yml": "e0a320242ff92d9109e2edb5ad10b92b518402da62e1a15080b313bf2150eaf9",
    "n8n-supergrok-oauth/Dockerfile": "b3a90affc4675dd655ff46d7c96a9aed0b53167b8afd704a84af81ad5767e4e7",
    "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "n8n-supergrok-oauth/docker-compose.yml": "6da329b293d832d1e1d96f2d08605fae7cde1f96a2e45394457a6db680fd071f",
    "codex-chat/docker-compose.yml": "149561d615e153ece871c84ea562bed081c8cc371a49c2a5224422299b46654c",
    "codex-chatgpt/docker-compose.yml": "3dbf17ddcfb718472cf3177db5f58e8c4a021bccfedd28228a3d128de67e6304",
    "n8n-openai-oauth/docker-compose.yml": "5b30bff6d4370ce7014a5702d956a9704322371e644175de470f81b2753b498d",
  }),
  "0.22.0": Object.freeze({
    "xai-grok-build/Dockerfile": "73acaa07ca9f09f7ef7ae3fb07cbdc78a8a2fa81a531509568d04784566474fc",
    "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "xai-grok-build/docker-compose.yml": "bb88f95f2e82b5cd5d13313ae2c9ab6d861ffc11ed1fdd1966e03e5a56775cb0",
    "n8n-supergrok-oauth/Dockerfile": "b3a90affc4675dd655ff46d7c96a9aed0b53167b8afd704a84af81ad5767e4e7",
    "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "n8n-supergrok-oauth/docker-compose.yml": "75c9a81da0187d5e2baa4e5af317aeaadfb29631e1be88680f45767107bbee92",
    "codex-chat/docker-compose.yml": "29b0564a5c77348fd031dc973f29a15a7c02c99b7a3cc2ad6b17c2decb5b993a",
    "codex-chatgpt/docker-compose.yml": "fc357692566cf9503eb549fa767ced59e898ad3ac5a9d9aff77d27d8613ba7bb",
    "n8n-openai-oauth/docker-compose.yml": "5b30bff6d4370ce7014a5702d956a9704322371e644175de470f81b2753b498d",
  }),
  "0.22.1": Object.freeze({
    "xai-grok-build/Dockerfile": "73acaa07ca9f09f7ef7ae3fb07cbdc78a8a2fa81a531509568d04784566474fc",
    "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "xai-grok-build/docker-compose.yml": "2da7a318410a919f067889a9e87ea995bbcf4ed4cb06d9cddedd9d2f1264d5d7",
    "n8n-supergrok-oauth/Dockerfile": "b3a90affc4675dd655ff46d7c96a9aed0b53167b8afd704a84af81ad5767e4e7",
    "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "n8n-supergrok-oauth/docker-compose.yml": "8c63d89dd9573cb927c200a2ffb62bf3b02b0c95ba1ba4945aeabb54ed42ae57",
    "codex-chat/docker-compose.yml": "a705175e5663eacd072e6a308aef6538f09a638cb184e65659af73c5f1ad7491",
    "codex-chatgpt/docker-compose.yml": "fb7582184a0e0817c18ebf32c86f93c129db2230507426a8d8084eb0d0d7ee1e",
    "n8n-openai-oauth/docker-compose.yml": "5b30bff6d4370ce7014a5702d956a9704322371e644175de470f81b2753b498d",
  }),
  "0.22.2": Object.freeze({
    "xai-grok-build/Dockerfile": "73acaa07ca9f09f7ef7ae3fb07cbdc78a8a2fa81a531509568d04784566474fc",
    "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "xai-grok-build/docker-compose.yml": "187588a07f0420f8bb9466dc4734eb02a8fe4ebd09729617c5ec0b2845f4b9f0",
    "n8n-supergrok-oauth/Dockerfile": "b3a90affc4675dd655ff46d7c96a9aed0b53167b8afd704a84af81ad5767e4e7",
    "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "n8n-supergrok-oauth/docker-compose.yml": "c9a0b9bc12192c1d0b52a75a41b0330b3e3300e3e923ab6785419b669199923d",
    "codex-chat/docker-compose.yml": "da8d6e4a7bbb173e4629b08825f3cdcff5b5c5b68962275e29b7e17a1d73ec91",
    "codex-chatgpt/docker-compose.yml": "67dae70937e28b4018f455b6c3670ecc26a3ac8f854b05147abf05d1f4e62306",
    "n8n-openai-oauth/docker-compose.yml": "5b30bff6d4370ce7014a5702d956a9704322371e644175de470f81b2753b498d",
  }),
  "0.23.0": Object.freeze({
    "xai-grok-build/Dockerfile": "73acaa07ca9f09f7ef7ae3fb07cbdc78a8a2fa81a531509568d04784566474fc",
    "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "xai-grok-build/docker-compose.yml": "0266745c34ebec77add5f22cbc283daea5cf1dcb014b7aabee2855d19fe3bcab",
    "n8n-supergrok-oauth/Dockerfile": "b3a90affc4675dd655ff46d7c96a9aed0b53167b8afd704a84af81ad5767e4e7",
    "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "n8n-supergrok-oauth/docker-compose.yml": "fbe18ac153a8e712ef0a43374ce5359ccb603205aa0d687d3ce18a4d85e81f3b",
    "codex-chat/docker-compose.yml": "747ed93fe65650a5db311d5c5c50fe00d559c1a21e9ebec35fac7419107b8c16",
    "codex-chatgpt/docker-compose.yml": "3247db919d358f6fca9cfdd417a4c230609c5be219c2e830a79ef0eb812978ff",
    "n8n-openai-oauth/docker-compose.yml": "5b30bff6d4370ce7014a5702d956a9704322371e644175de470f81b2753b498d",
  }),
  "0.24.0": Object.freeze({
    "xai-grok-build/Dockerfile": "73acaa07ca9f09f7ef7ae3fb07cbdc78a8a2fa81a531509568d04784566474fc",
    "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "xai-grok-build/docker-compose.yml": "a541618d40d3a9a47af2ecbb576f1d37873b5c04b0eccf14c566e9548c192455",
    "n8n-supergrok-oauth/Dockerfile": "b3a90affc4675dd655ff46d7c96a9aed0b53167b8afd704a84af81ad5767e4e7",
    "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "n8n-supergrok-oauth/docker-compose.yml": "97311e54b28de956e0e14961fdea9659a30cd06273e2458bb729fe2853aa5753",
    "codex-chat/docker-compose.yml": "bc85aa3d813f5eb29e751c6345584b8a9907a09082d306038922a4be16ca94d9",
    "codex-chatgpt/docker-compose.yml": "ae77b2f1266e1060d0a190ed7b1a020ed6cde718497c57c7e73dc0b9704d1200",
    "n8n-openai-oauth/docker-compose.yml": "5b30bff6d4370ce7014a5702d956a9704322371e644175de470f81b2753b498d",
  }),
  "0.25.0": Object.freeze({
    "xai-grok-build/Dockerfile": "73acaa07ca9f09f7ef7ae3fb07cbdc78a8a2fa81a531509568d04784566474fc",
    "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "xai-grok-build/docker-compose.yml": "e3d54b87193bcc15fd36320ac6c85312894f4a331a831307d4ff8b103308cd74",
    "n8n-supergrok-oauth/Dockerfile": "b3a90affc4675dd655ff46d7c96a9aed0b53167b8afd704a84af81ad5767e4e7",
    "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "n8n-supergrok-oauth/docker-compose.yml": "88c0e7489327820a1a5e0fe06b6eac5b011aaf5d7c126d757d4c11d6d3852883",
    "codex-chat/docker-compose.yml": "f88755a7c500da6d834c488fa683b13fb5ac3ddfbfebb9583c534bff15e925b6",
    "codex-chatgpt/docker-compose.yml": "60362c33e841f01435ba531946050ef450eaa9efb2230e4ed48b37dbf614f676",
    "n8n-openai-oauth/docker-compose.yml": "5b30bff6d4370ce7014a5702d956a9704322371e644175de470f81b2753b498d",
  }),
  "0.25.1": Object.freeze({
    "xai-grok-build/Dockerfile": "73acaa07ca9f09f7ef7ae3fb07cbdc78a8a2fa81a531509568d04784566474fc",
    "xai-grok-build/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "xai-grok-build/docker-compose.yml": "f4a4a12fac830edacf5b057b97f46a8157aa3e89a72ff665c4964ffefc313785",
    "n8n-supergrok-oauth/Dockerfile": "b3a90affc4675dd655ff46d7c96a9aed0b53167b8afd704a84af81ad5767e4e7",
    "n8n-supergrok-oauth/.dockerignore": "e992a4a790d9312923855808237c90b6143d2dec7a3f1e805b9b8a867efe9af9",
    "n8n-supergrok-oauth/docker-compose.yml": "51be1707723c5e71c204fb82f919001b4c7809b4495fca16f1e0852027a3005f",
    "codex-chat/docker-compose.yml": "7d2de89ae04992932905512801a5bb9dc8c5377dfef94d8b1111434ef7d52129",
    "codex-chatgpt/docker-compose.yml": "85e8f05fd3a70068b99851a365c0e477c1fccf1b7f044c275ed3b2c6621048b4",
    "n8n-openai-oauth/docker-compose.yml": "5b30bff6d4370ce7014a5702d956a9704322371e644175de470f81b2753b498d",
  }),
});

// The Grok gateway sources (runtime.js, chat.js and session.js) every release above copied into
// gateway.js, chat.js and session.js.
export const GROK_SOURCE_SHA256 = Object.freeze({
  "gateway.js": "0ae0ed1392527e44493e1d1e80794431fe7b441e2df9b01990dc74310333bfd6",
  "chat.js": "48ba0082d094b04f97818eb7b0c98fe0dcb3d15a19b09f7665b926b92f9a1a8d",
  "session.js": "dd5a8e28a66fa6d420299e0b69d3454d01834a8c6c89f42681ce58e7f201bbb5",
});

// SHA-256 of the local Claude launch.json each release with the local wizard wrote for the same inputs.
export const CLAUDE_LAUNCH_SHA256 = Object.freeze({
  "0.24.0": "c4bb02b5cf387ae8bcc75a5886d1836a730b89c451eb4b89d82a08e96fc17346",
  "0.25.0": "c4bb02b5cf387ae8bcc75a5886d1836a730b89c451eb4b89d82a08e96fc17346",
  "0.25.1": "c4bb02b5cf387ae8bcc75a5886d1836a730b89c451eb4b89d82a08e96fc17346",
});

// One release's files: the 0.25.1 files with that release's version. RELEASE_SHA256 proves them.
export function releaseFiles(version) {
  return Object.fromEntries(Object.entries(FILES).map(([target, files]) => [target, Object.fromEntries(
    Object.entries(files).map(([name, text]) => [name, text.replaceAll(RELEASE, version)]))]));
}

// The same text with its middle byte changed, as a hand edit would leave it.
export function oneByteEdit(text) {
  const middle = Math.floor(text.length / 2);
  return `${text.slice(0, middle)}${text[middle] === "#" ? "%" : "#"}${text.slice(middle + 1)}`;
}
