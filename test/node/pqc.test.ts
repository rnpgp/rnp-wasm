import { describe, it, expect } from "vitest";
import { rnp, isPqcVariant } from "./setup.js";
import {
  EncryptOperation,
  GenerateOperation,
  SignOperation,
  VerifyOperation,
  decrypt,
  PQC_ENCRYPTION_ALGORITHM_NAMES,
  PQC_PUBLIC_KEY_ALGORITHM_NAMES,
  PQC_PUBLIC_KEY_ALGORITHM_CODE_POINTS,
  PQC_RFC9980_ALGORITHM_NAMES,
  PQC_NIST_BP_COMP_DRAFT_ALGORITHM_NAMES,
  PQC_SIGNATURE_ALGORITHM_NAMES,
  type Key,
} from "../../ts/index.js";
import type { Ffi } from "../../ts/index.js";

/**
 * Post-quantum cryptography through the bindings.
 *
 * These tests only mean something against the `pqc` build, so they are skipped
 * unless the module under test is the pqc one (RNPWASM_VARIANT=pqc, which is
 * what the CI job for that variant sets). test/node/registry.test.ts covers the
 * other half of the contract: the default build must not advertise any of
 * these names.
 *
 * Algorithm names and wire code points are the librnp 0.19.0 ones, from
 * include/repgp/repgp_def.h. RFC 9980 assigns 30 to 36; 37 to 44 belong to the
 * Internet-Draft draft-ietf-openpgp-nist-bp-comp and are not RFC 9980. The
 * 0.18.1 names and its experimental code points 105 to 119 are gone.
 */

/** librnp 0.19.0 public key algorithm code points of the composites. */
const CODE_POINTS = PQC_PUBLIC_KEY_ALGORITHM_CODE_POINTS;

/** Code points librnp 0.18.1 wrote for the retired composite names. */
const RETIRED_CODE_POINTS = [105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119];

/** Signing primary + encryption subkey, covering every 0.19.0 name. */
const PRIMARY_SUB_PAIRS: readonly (readonly [string, string])[] = [
  ["ML-DSA-65+ED25519", "ML-KEM-768+X25519"],
  ["ML-DSA-87+ED448", "ML-KEM-1024+X448"],
  ["ML-DSA-65+ECDSA-P384", "ML-KEM-768+ECDH-P384"],
  ["ML-DSA-87+ECDSA-P521", "ML-KEM-1024+ECDH-P521"],
  ["ML-DSA-65+ECDSA-BP384", "ML-KEM-768+ECDH-BP384"],
  ["ML-DSA-87+ECDSA-BP512", "ML-KEM-1024+ECDH-BP512"],
  ["SLH-DSA-SHAKE-128f", "ML-KEM-768+X25519"],
  ["SLH-DSA-SHAKE-128s", "ML-KEM-768+X25519"],
  ["SLH-DSA-SHAKE-256s", "ML-KEM-1024+X448"],
];

/**
 * Public key algorithm code points of the key packets in an exported key.
 *
 * The dump has to be taken from the exported bytes rather than from
 * `Key.packetsToJson()`: the latter emits only the packet header for key
 * packets whose material the stream parser refuses, which is exactly what
 * happens to a version 4 key with a post-quantum algorithm (librnp rejects
 * those on read, see src/librepgp/stream-key.cpp).
 */
function publicKeyAlgorithmIds(ffi: Ffi, key: Key, secret: boolean): number[] {
  // Key packets carry the algorithm; signature packets carry the signer's
  // algorithm too, so filter on the packet tag (5 secret key, 6 public key,
  // 7 secret subkey, 14 public subkey) as rnp reports it under "header.tag".
  const KEY_PACKET_TAGS = new Set([5, 6, 7, 14]);
  const bytes = key.exportToBytes(ffi, { armored: false, secret });
  using input = ffi.input(bytes);
  type Packet = { header?: { tag?: number }; algorithm?: number };
  const parsed = JSON.parse(ffi.dump.toJson(input, 0)) as unknown;
  const packets = (Array.isArray(parsed) ? parsed : (parsed as { packets: Packet[] }).packets) as Packet[];
  return packets
    .filter((p) => typeof p.algorithm === "number" && KEY_PACKET_TAGS.has(p.header?.tag ?? -1))
    .map((p) => p.algorithm as number);
}

/**
 * Generates a version 6 post-quantum primary with a post-quantum encryption
 * subkey.
 *
 * Version 6, not version 4: librnp reads post-quantum key material only in
 * version 6 keys (ML-KEM-768+X25519 excepted), while its generator would
 * happily produce a version 4 key with those algorithms. Generating version 6
 * is what RFC 9580 intends for the composites and what the tests need.
 */
function generatePqcKeyPair(ffi: Ffi, primaryAlg: string, subAlg: string, uid: string): Key {
  using primaryOp = GenerateOperation.create(ffi, primaryAlg)
    .userId(uid)
    .addUsage("sign")
    .addUsage("certify")
    .v6();
  const primary = primaryOp.execute();
  try {
    using subOp = GenerateOperation.createSubkey(ffi, primary, subAlg).addUsage("encrypt");
    subOp.execute();
  } catch (e) {
    primary.destroy();
    throw e;
  }
  return primary;
}

describe.skipIf(!isPqcVariant())("post-quantum build", () => {
  it("reports every librnp 0.19.0 post-quantum algorithm", () => {
    for (const name of PQC_PUBLIC_KEY_ALGORITHM_NAMES) {
      expect(rnp().supportsFeature("asymmetric", name), `unsupported: ${name}`).toBe(true);
    }
  });

  it("keeps the signing and encryption halves of the name list apart", () => {
    const signers = new Set<string>(PQC_SIGNATURE_ALGORITHM_NAMES);
    const encryptors = new Set<string>(PQC_ENCRYPTION_ALGORITHM_NAMES);
    for (const name of PQC_PUBLIC_KEY_ALGORITHM_NAMES) {
      expect(signers.has(name) !== encryptors.has(name), `${name} must be in exactly one half`).toBe(true);
    }
    expect(signers.size + encryptors.size).toBe(PQC_PUBLIC_KEY_ALGORITHM_NAMES.length);
  });

  it("keeps RFC 9980 code points apart from draft-ietf-openpgp-nist-bp-comp", () => {
    // RFC 9980 assigns 30 to 36 only. 37 to 44 belong to the
    // draft-ietf-openpgp-nist-bp-comp Internet-Draft.
    for (const name of PQC_RFC9980_ALGORITHM_NAMES) {
      const code = CODE_POINTS[name as keyof typeof CODE_POINTS];
      expect(code, `${name}: RFC 9980 code point`).toBeGreaterThanOrEqual(30);
      expect(code, `${name}: RFC 9980 code point`).toBeLessThanOrEqual(36);
    }
    for (const name of PQC_NIST_BP_COMP_DRAFT_ALGORITHM_NAMES) {
      const code = CODE_POINTS[name as keyof typeof CODE_POINTS];
      expect(code, `${name}: nist-bp-comp code point`).toBeGreaterThanOrEqual(37);
      expect(code, `${name}: nist-bp-comp code point`).toBeLessThanOrEqual(44);
    }
    const all = new Set<string>([
      ...PQC_RFC9980_ALGORITHM_NAMES,
      ...PQC_NIST_BP_COMP_DRAFT_ALGORITHM_NAMES,
    ]);
    expect(all.size).toBe(PQC_PUBLIC_KEY_ALGORITHM_NAMES.length);
    for (const name of PQC_PUBLIC_KEY_ALGORITHM_NAMES) {
      expect(all.has(name), `${name} is in neither code point group`).toBe(true);
    }
  });

  it("writes the 0.19.0 code points, not the 0.18.1 ones", () => {
    const ffi = rnp().createFfi();
    try {
      const primary = generatePqcKeyPair(ffi, "ML-DSA-65+ED25519", "ML-KEM-768+X25519", "pqc-code-points");
      try {
        const ids = publicKeyAlgorithmIds(ffi, primary, false);
        expect(ids).toContain(CODE_POINTS["ML-DSA-65+ED25519"]);
        expect(ids).toContain(CODE_POINTS["ML-KEM-768+X25519"]);
        for (const retired of RETIRED_CODE_POINTS) {
          expect(ids, `retired code point ${retired} in key`).not.toContain(retired);
        }
      } finally {
        primary.destroy();
      }
    } finally {
      ffi.destroy();
    }
  }, 120_000);

  for (const [primaryAlg, subAlg] of PRIMARY_SUB_PAIRS) {
    it(`generates ${primaryAlg} with a ${subAlg} subkey`, () => {
      const ffi = rnp().createFfi();
      try {
        const primary = generatePqcKeyPair(ffi, primaryAlg, subAlg, `pqc-${primaryAlg}`);
        try {
          expect(primary.algorithm).toBe(primaryAlg);
          expect(primary.isPrimary).toBe(true);
          expect(primary.subkeyCount).toBeGreaterThan(0);
          const subkey = primary.subkeyAt(0);
          try {
            expect(subkey.algorithm).toBe(subAlg);
            expect(subkey.isSubkey).toBe(true);
          } finally {
            subkey.destroy();
          }
          // The composite's own code point, on the wire.
          const ids = publicKeyAlgorithmIds(ffi, primary, false);
          expect(ids).toContain(CODE_POINTS[primaryAlg as keyof typeof CODE_POINTS]);
          expect(ids).toContain(CODE_POINTS[subAlg as keyof typeof CODE_POINTS]);
        } finally {
          primary.destroy();
        }
      } finally {
        ffi.destroy();
      }
    }, 180_000);
  }

  it("signs and verifies with ML-DSA-65+ED25519", () => {
    const ffi = rnp().createFfi();
    try {
      const signer = generatePqcKeyPair(ffi, "ML-DSA-65+ED25519", "ML-KEM-768+X25519", "pqc-signer");
      try {
        const message = new TextEncoder().encode("post-quantum signed message");
        using input = ffi.input(message);
        using output = ffi.output();
        using op = SignOperation.create(ffi, input, output, "binary").addSignature(signer);
        op.execute();
        const signed = output.bytes();

        using vIn = ffi.input(signed);
        using vOut = ffi.output();
        using vOp = VerifyOperation.create(ffi, vIn, vOut);
        const result = vOp.execute();
        expect(result.signatures.length).toBe(1);
        expect(result.signatures[0]!.valid).toBe(true);
        expect(vOut.bytes()).toEqual(message);

        // A flipped bit must break the signature.
        const tampered = signed.slice();
        tampered[Math.floor(tampered.length / 2)]! ^= 0xff;
        using tIn = ffi.input(tampered);
        using tOut = ffi.output();
        using tOp = VerifyOperation.create(ffi, tIn, tOut);
        expect(tOp.execute().signatures[0]!.valid).toBe(false);
      } finally {
        signer.destroy();
      }
    } finally {
      ffi.destroy();
    }
  }, 180_000);

  it("signs and verifies with SLH-DSA-SHAKE-128f", () => {
    const ffi = rnp().createFfi();
    try {
      const signer = generatePqcKeyPair(ffi, "SLH-DSA-SHAKE-128f", "ML-KEM-768+X25519", "pqc-slh-signer");
      try {
        const message = new TextEncoder().encode("hash-based signature");
        using input = ffi.input(message);
        using output = ffi.output();
        using op = SignOperation.create(ffi, input, output, "binary").addSignature(signer);
        op.execute();
        const signed = output.bytes();

        using vIn = ffi.input(signed);
        using vOut = ffi.output();
        using vOp = VerifyOperation.create(ffi, vIn, vOut);
        const result = vOp.execute();
        expect(result.signatures.length).toBe(1);
        expect(result.signatures[0]!.valid).toBe(true);
        expect(vOut.bytes()).toEqual(message);
      } finally {
        signer.destroy();
      }
    } finally {
      ffi.destroy();
    }
  }, 180_000);

  it("encrypts and decrypts with an ML-KEM-768+X25519 subkey", () => {
    const ffi = rnp().createFfi();
    try {
      const primary = generatePqcKeyPair(ffi, "ML-DSA-65+ED25519", "ML-KEM-768+X25519", "pqc-recipient");
      try {
        const recipient = primary.subkeyAt(0);
        try {
          const plaintext = new TextEncoder().encode("post-quantum ciphertext");
          using in1 = ffi.input(plaintext);
          using out1 = ffi.output();
          using eop = EncryptOperation.create(ffi, in1, out1).addRecipient(recipient);
          eop.execute();
          const ciphertext = out1.bytes();
          expect(ciphertext).not.toEqual(plaintext);

          using in2 = ffi.input(ciphertext);
          using out2 = ffi.output();
          decrypt(ffi, in2, out2);
          expect(out2.bytes()).toEqual(plaintext);
        } finally {
          recipient.destroy();
        }
      } finally {
        primary.destroy();
      }
    } finally {
      ffi.destroy();
    }
  }, 180_000);

  it("exports and re-imports a version 6 post-quantum key", () => {
    const ffi = rnp().createFfi();
    try {
      const key = generatePqcKeyPair(ffi, "ML-DSA-65+ED25519", "ML-KEM-768+X25519", "v6-pqc <v6@pqc.example>");
      try {
        expect(key.version).toBe(6);
        const secret = key.exportToBytes(ffi, { armored: false, secret: true });
        const publicBytes = key.exportToBytes(ffi, { armored: false, secret: false });

        // Re-import into an independent FFI: the key and its subkey must
        // survive the round trip with fingerprint, version and algorithm.
        const ffi2 = rnp().createFfi();
        try {
          using sk = ffi2.input(secret);
          using pk = ffi2.input(publicBytes);
          ffi2.keyring.load("GPG", sk);
          ffi2.keyring.load("GPG", pk);
          const imported = ffi2.keyring.mustLocate("fingerprint", key.fingerprint);
          try {
            expect(imported.version).toBe(6);
            expect(imported.algorithm).toBe("ML-DSA-65+ED25519");
            expect(imported.haveSecret).toBe(true);
            expect(imported.subkeyCount).toBe(1);
          } finally {
            imported.destroy();
          }
        } finally {
          ffi2.destroy();
        }
      } finally {
        key.destroy();
      }
    } finally {
      ffi.destroy();
    }
  }, 180_000);

  it("reads back an armored version 6 post-quantum key", () => {
    // RFC 9580 omits the CRC24 footer from armored version 6 keys. librnp used
    // to return from armored_dst_finish() before writing the -----END----- line,
    // so the armor could not be parsed back (fixed in b51d3986).
    const ffi = rnp().createFfi();
    try {
      const key = generatePqcKeyPair(ffi, "ML-DSA-65+ED25519", "ML-KEM-768+X25519", "v6-armor <v6a@pqc.example>");
      try {
        const secret = key.exportToBytes(ffi, { armored: true, secret: true });
        expect(new TextDecoder().decode(secret)).toMatch(/-----BEGIN PGP PRIVATE KEY BLOCK-----/);
        const ffi2 = rnp().createFfi();
        try {
          using sk = ffi2.input(secret);
          ffi2.keyring.load("GPG", sk);
        } finally {
          ffi2.destroy();
        }
      } finally {
        key.destroy();
      }
    } finally {
      ffi.destroy();
    }
  }, 180_000);
});

describe.skipIf(isPqcVariant())("default build", () => {
  it("does not advertise post-quantum algorithms", () => {
    for (const name of PQC_PUBLIC_KEY_ALGORITHM_NAMES) {
      expect(rnp().supportsFeature("asymmetric", name), `unexpectedly supported: ${name}`).toBe(false);
    }
  });

  it("rejects a post-quantum key generation", () => {
    const ffi = rnp().createFfi();
    try {
      expect(() => GenerateOperation.create(ffi, "ML-DSA-65+ED25519")).toThrow();
    } finally {
      ffi.destroy();
    }
  });
});
