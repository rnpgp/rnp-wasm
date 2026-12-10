/**
 * Runtime compatibility smoke test for @rnpgp/rnp.
 *
 * Exercises the built dist/ under a JavaScript runtime other than Node's test
 * stack (Deno, Bun, ...). Deliberately dependency-free: it imports the
 * compiled package directly from dist/, which is self-contained ESM.
 *
 * Usage: <runtime> .github/scripts/runtime-smoke.mjs   (repo root required;
 * dist/ must be populated — in CI it comes from the build artifact).
 */

import { initRnp } from "../../dist/index.js";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const runtime = globalThis.Deno
  ? `deno ${globalThis.Deno.version.deno}`
  : globalThis.Bun
    ? `bun ${globalThis.Bun.version}`
    : `node ${process.version}`;

const rnp = await initRnp({
  locateWasm: (p) => join(repoRoot, "dist", p),
});

const features = JSON.parse(rnp.bootstrapFeatures());
if (typeof features.rnpVersion !== "string" || features.rnpVersion.length === 0) {
  throw new Error("runtime-smoke: bootstrapFeatures() returned no rnpVersion");
}
const sections = ["symmetric", "aead", "hash", "asymmetric", "curve"];
for (const section of sections) {
  if (!Array.isArray(features[section])) {
    throw new Error(`runtime-smoke: features.${section} is not an array`);
  }
}

console.log(
  `runtime-smoke OK [${runtime}]: rnp ${features.rnpVersion}, ` +
    `${features.symmetric.length} ciphers, ${features.aead.length} AEAD modes, ` +
    `${features.asymmetric.length} pubkey algs, ${features.curve.length} curves`,
);
