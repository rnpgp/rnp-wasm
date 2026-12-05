import { beforeAll, afterAll } from "vitest";
import { join } from "node:path";
import { initRnp, type Rnp, type ModuleVariant } from "../../ts/index.js";
import { ensureRsaFixture, type RsaFixture } from "../fixtures/keys.js";

let _rnp: Rnp | undefined;
let _fixture: RsaFixture | undefined;

/**
 * Build variant under test, from `RNPWASM_VARIANT` (default: "default").
 *
 * `RNPWASM_VARIANT=pqc npm test` runs the same suite against
 * `dist/module-pqc.{js,wasm}`, which is what CI does for the pqc job. The
 * post-quantum tests in test/node/pqc.test.ts read this too, and skip
 * themselves when the loaded module has no post-quantum composites.
 */
export function buildVariant(): ModuleVariant {
  const v = process.env.RNPWASM_VARIANT;
  return v === "pqc" ? "pqc" : "default";
}

/**
 * True when the module under test is the post-quantum one, i.e. when the run
 * was started with RNPWASM_VARIANT=pqc. This is about what was built, not about
 * what the module can do; the capability probe is `isPqcBuild()` in ts/pqc.ts.
 */
export function isPqcVariant(): boolean {
  return buildVariant() === "pqc";
}

/**
 * Loads the WASM module once per test run. The `dist/` directory must be
 * populated (run `scripts/build.sh` first). The locateFile hook resolves
 * the .wasm relative to dist/, matching the published package layout.
 *
 * Also bootstraps the RSA fixture (generates on first run, caches under
 * test/fixtures/keys/.cache/).
 */
beforeAll(async () => {
  if (_rnp && _fixture) return;
  if (!_rnp) {
    _rnp = await initRnp({
      variant: buildVariant(),
      locateWasm: (p) => join(process.cwd(), "dist", p),
    });
  }
  if (!_fixture) {
    _fixture = await ensureRsaFixture(_rnp);
  }
}, 60_000);

afterAll(async () => {
  // Module + fixture are intentionally kept alive across tests for speed.
});

export function rnp(): Rnp {
  if (!_rnp) throw new Error("test setup: initRnp() did not complete");
  return _rnp;
}

export function fixture(): RsaFixture {
  if (!_fixture) throw new Error("test setup: fixture not yet bootstrapped");
  return _fixture;
}
