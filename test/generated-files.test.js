import assert from "node:assert/strict";
import test from "node:test";

import { GENERATED_FILE_SHA256, generatedFileDigests } from "./fixtures/generated-files.mjs";

// Normalized digest for fixed inputs. Not a literal byte comparison: version values are removed and CRLF becomes LF before hashing. Some generated files are left out.
test("generated companion files match the normalized fixed-input digests", async () => {
  assert.deepEqual(await generatedFileDigests(), GENERATED_FILE_SHA256);
});
