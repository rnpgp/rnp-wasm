import { describe, it, expect } from "vitest";
import { rnp, isPqcVariant } from "./setup.js";
import {
  PublicKeyAlgorithms,
  SymmetricAlgorithms,
  HashAlgorithms,
  AeadAlgorithms,
  CompressionAlgorithms,
  Curves,
  PQC_PUBLIC_KEY_ALGORITHM_NAMES,
} from "../../ts/index.js";

/**
 * Names that only a pqc build can use. They are in the registry because the
 * registry is a naming layer; whether they work is a property of the loaded
 * module, which is what the test below asserts.
 */
const PQC_NAMES = new Set<string>(PQC_PUBLIC_KEY_ALGORITHM_NAMES.map((n) => n.toUpperCase()));

/**
 * Every name in our TS AlgorithmRegistry must be reported as supported by
 * the actual rnp build via rnp_supported_features, except the post-quantum
 * names, which must be reported exactly when the build has them.
 */
describe("registry vs rnp build", () => {
  function checkAll(type: string, registry: { names(): readonly string[]; has(n: string): boolean; lookup(n: string): string }) {
    const supportedJson = rnp().supportedFeatures(type);
    // rnp returns a top-level JSON array of strings for each feature type.
    const list = JSON.parse(supportedJson) as readonly string[];

    for (const name of registry.names()) {
      // Each registry name maps to a canonical rnp string. rnp's JSON uses
      // uppercase names. We check membership loosely (case-insensitive substring).
      const canonical = registry.lookup(name).toUpperCase();
      const ok = list.some(s => String(s).toUpperCase() === canonical);
      if (PQC_NAMES.has(canonical)) {
        // Post-quantum names: present in the pqc build, absent otherwise.
        expect(ok, `${type}: '${canonical}' support must follow the build variant`)
          .toBe(isPqcVariant());
        continue;
      }
      expect(ok, `${type}: '${canonical}' registered but unsupported by rnp build`).toBe(true);
    }
  }

  it("public key algorithms supported", () => checkAll("asymmetric", PublicKeyAlgorithms));
  it("symmetric algorithms supported",   () => checkAll("symmetric",  SymmetricAlgorithms));
  it("hash algorithms supported",        () => checkAll("hash",       HashAlgorithms));
  it("AEAD algorithms supported",        () => checkAll("aead",       AeadAlgorithms));
  it("compression algorithms supported", () => checkAll("compression", CompressionAlgorithms));
  it("curves supported",                 () => checkAll("curve",      Curves));

  it("post-quantum names resolve in the registry", () => {
    // The registry itself is variant-independent: a lookup must succeed in
    // every build so that callers get a clear "unsupported" error from rnp
    // instead of an "unknown name" error from the registry.
    for (const name of PQC_PUBLIC_KEY_ALGORITHM_NAMES) {
      expect(PublicKeyAlgorithms.has(name), `registry lacks '${name}'`).toBe(true);
      expect(PublicKeyAlgorithms.lookup(name)).toBe(name);
    }
  });

  it("retired librnp 0.18.1 names are not registered", () => {
    // Those names denote different algorithms with different wire code points
    // in 0.19.0, so resolving them to another composite would be wrong.
    for (const name of [
      "ML-KEM-768+ECDH-P256",
      "ML-KEM-1024+ECDH-P384",
      "ML-KEM-768+ECDH-BP256",
      "ML-DSA-65+ECDSA-P256",
      "ML-DSA-87+ECDSA-P384",
      "ML-DSA-65+ECDSA-BP256",
      "SLH-DSA-SHA2",
      "SLH-DSA-SHAKE",
      "SLH-DSA-SHA2-128S",
    ]) {
      expect(PublicKeyAlgorithms.has(name), `'${name}' must not resolve`).toBe(false);
    }
  });
});

describe("registry lookup", () => {
  it("resolves aliases case-insensitively", () => {
    expect(HashAlgorithms.lookup("sha256")).toBe("SHA256");
    expect(HashAlgorithms.lookup("SHA256")).toBe("SHA256");
    expect(HashAlgorithms.lookup("SHA-256")).toBe("SHA256");
  });

  it("throws for unknown names", () => {
    expect(() => HashAlgorithms.lookup("not-a-real-hash")).toThrow(/unknown name/);
  });

  it("has() returns false for unknown names without throwing", () => {
    expect(HashAlgorithms.has("not-a-real-hash")).toBe(false);
    expect(HashAlgorithms.has("sha256")).toBe(true);
  });
});
