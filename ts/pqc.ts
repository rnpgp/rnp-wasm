/**
 * ts/pqc.ts
 * Post-quantum build variant (`pqc`) helpers.
 *
 * The `pqc` variant links librnp with ENABLE_PQC=ON and ENABLE_CRYPTO_REFRESH=ON
 * against a Botan that carries the ML-KEM, ML-DSA and SLH-DSA modules. It is
 * emitted as `dist/module-pqc.{js,wasm}`, next to the default variant's
 * `dist/module.{js,wasm}`, so one build tree can hold both.
 *
 * Usage:
 *   import { initRnpPqc } from "@rnpgp/rnp/pqc";
 *   const rnp = await initRnpPqc();
 *
 * The algorithm names themselves live in `PublicKeyAlgorithms`
 * (ts/registry/algorithm.ts) and resolve in every variant; what the variant
 * decides is whether the module can use them. Ask the module instead of
 * guessing from the build:
 *
 *   import { isPqcBuild, pqcSupportedAlgorithms } from "@rnpgp/rnp/pqc";
 *   if (!isPqcBuild(rnp)) throw new Error("post-quantum algorithms unavailable");
 *
 * The names and the algorithm code points changed between librnp 0.18.1 and
 * 0.19.0: RFC 9980 assigns 30 to 36, and 37 to 44 belong to the
 * draft-ietf-openpgp-nist-bp-comp Internet-Draft. Keys and messages produced by
 * 0.18.x are not readable here and have to be regenerated.
 */

import { initRnp, type Rnp } from "./rnp.js";
import { PQC_PUBLIC_KEY_ALGORITHM_NAMES } from "./registry/algorithm.js";

/** Name of the build variant that carries the post-quantum modules. */
export const PQC_VARIANT = "pqc" as const;

/**
 * True when the loaded module has the post-quantum composites.
 *
 * ML-KEM-768+X25519 is the only composite librnp compiles in without the
 * crypto-refresh, so it is the right capability probe for "PQC is here".
 */
export function isPqcBuild(rnp: Rnp): boolean {
  return rnp.supportsFeature("asymmetric", "ML-KEM-768+X25519");
}

/**
 * The post-quantum algorithm names the loaded module supports, in the order of
 * `PQC_PUBLIC_KEY_ALGORITHM_NAMES`. Empty for the default variant.
 */
export function pqcSupportedAlgorithms(rnp: Rnp): readonly string[] {
  return PQC_PUBLIC_KEY_ALGORITHM_NAMES.filter((name) =>
    rnp.supportsFeature("asymmetric", name),
  );
}

/**
 * Loads the `pqc` variant of the WASM module. Same `Rnp` surface as
 * `initRnp()`, plus the post-quantum algorithms.
 */
export function initRnpPqc(): Promise<Rnp> {
  return initRnp({ variant: PQC_VARIANT });
}
