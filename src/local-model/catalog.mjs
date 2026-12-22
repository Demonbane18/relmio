const GIB = 1024 ** 3;

export const LOCAL_MODEL_CATALOG_REVISION = "2026-12-22";

// Download bytes are registry manifest layer sums. SHA-256 covers the raw Linux
// manifest (the llama.cpp child for Qwen3.5), not a manifest list or a weight blob.
// Memory/context values are conservative planning allowances, not benchmarks.
export const LOCAL_MODEL_CATALOG = Object.freeze([
  ["qwen3:0.6b", "Qwen3 0.6B", "Q4_K_M", 522653277, 2048, 2, "Qwen3-0.6B", "7df6b6e09427a769808717c0a93cadc4ae99ed4eb8bf5ca557c90846becea435"],
  ["qwen3:1.7b", "Qwen3 1.7B", "Q4_K_M", 1359292957, 2048, 3.5, "Qwen3-1.7B", "8f68893c685c3ddff2aa3fffce2aa60a30bb2da65ca488b61fff134a4d1730e7"],
  ["qwen3.5:2b", "Qwen3.5 2B", "Q8_0", 2683396637, 4096, 5, "Qwen3.5-2B", "0689d44085e06d165161a8a9a1731344278cfb5aade63a3c3dbdb48ab54b130a"],
  ["qwen3.5:4b", "Qwen3.5 4B", "Q4_K_M", 3324173757, 4096, 7, "Qwen3.5-4B", "d8b0f5e9760cd1682034f292d7ef72ec46f432149be0df7574bf2d6e92e38c04"],
  ["qwen3.5:9b", "Qwen3.5 9B", "Q4_K_M", 6550825373, 8192, 11, "Qwen3.5-9B", "56671c2ab9385f9cfcb404638e32cd62d88e3501d44822208363c010179a3c90"],
].map(([id, label, quantization, expectedDownloadBytes, contextTokens, memoryGiB, card, digest]) => Object.freeze({
  id, label, quantization, expectedDownloadBytes, contextTokens, manifestDigest: `sha256:${digest}`,
  memoryBytes: memoryGiB * GIB,
  license: "Apache-2.0",
  licenseUrl: `https://huggingface.co/Qwen/${card}/blob/main/LICENSE`,
  sourceUrl: `https://registry.ollama.ai/v2/library/${id.replace(":", "/manifests/")}`,
  observedAt: LOCAL_MODEL_CATALOG_REVISION,
})));

export function getLocalModelDefinition(modelId) {
  const definition = LOCAL_MODEL_CATALOG.find(model => model.id === modelId);
  if (!definition) throw new TypeError("Choose an approved local model.");
  return definition;
}
