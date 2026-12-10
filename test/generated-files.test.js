import assert from "node:assert/strict";
import test from "node:test";

import { GENERATED_FILE_SHA256, generatedFileDigests } from "./fixtures/generated-files.mjs";

// Installs compare their files with freshly generated ones, so any byte change locks them out.
test("generated companion files and copied image sources keep the bytes installs already carry", async () => {
  assert.deepEqual(await generatedFileDigests(), GENERATED_FILE_SHA256);
});
