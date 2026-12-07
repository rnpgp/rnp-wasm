/**
 * ts/registry/algorithm.ts
 * Registries for OpenPGP algorithm names. Each value is the rnp-recognized
 * string (as documented in `rnp_supported_features`). Aliases cover common
 * spellings (e.g., "AES256", "AES-256", "aes256").
 */

import { Registry } from "./registry.js";

export type PublicKeyAlgorithm = string;
export type SymmetricAlgorithm = string;
export type HashAlgorithm = string;
export type CompressionAlgorithm = string;
export type AeadAlgorithm = string;
export type CurveName = string;

export const PublicKeyAlgorithms = new Registry<PublicKeyAlgorithm>();
// Canonical names match rnp's RNP_ALGNAME_* defines (rnp/rnp.h).
// RSA-ENCRYPT / RSA-SIGN are deprecated subtypes (RFC 9580 calls them RSA
// only); not listed in rnp_supported_features, so we omit them from the
// registry. PGP_PKA_ED25519 and PGP_PKA_X25519 are the Crypto-Refresh variants
// (requires ENABLE_CRYPTO_REFRESH=ON).
PublicKeyAlgorithms.register("RSA", "RSA", ["rsa"]);
PublicKeyAlgorithms.register("DSA", "DSA", ["dsa"]);
PublicKeyAlgorithms.register("ELGAMAL", "ELGAMAL", ["eg", "elgamal"]);
PublicKeyAlgorithms.register("ECDH", "ECDH", ["ecdh"]);
PublicKeyAlgorithms.register("ECDSA", "ECDSA", ["ecdsa"]);
PublicKeyAlgorithms.register("EDDSA", "EDDSA", ["ed25519", "eddsa"]);
PublicKeyAlgorithms.register("ED25519", "ED25519", ["ed25519-cr"]);
PublicKeyAlgorithms.register("ED448", "ED448");
PublicKeyAlgorithms.register("X25519", "X25519", ["cv25519"]);
PublicKeyAlgorithms.register("X448", "X448");
PublicKeyAlgorithms.register("SM2", "SM2", ["sm2", "gm"]);

/**
 * Post-quantum public key algorithm names of librnp 0.19.0, in the spelling of
 * the RNP_ALGNAME_* defines. Each one is a composite of a NIST FIPS 203/204/205
 * primitive with a classical algorithm, as specified by the IETF OpenPGP draft.
 *
 * The registry is a naming layer, not a capability layer: these names resolve
 * in every build variant, and `Rnp.supportsFeature("asymmetric", name)` says
 * whether the loaded module can actually use them (the pqc variant can, the
 * default one cannot). See `ts/pqc.ts` for the helpers.
 *
 * Do not alias the retired librnp 0.18.1 names (ML-KEM-768+ECDH-P256,
 * SLH-DSA-SHA2, ...): they denote different algorithms with different wire code
 * points, so a lookup must fail instead of silently picking another composite.
 */
export const PQC_PUBLIC_KEY_ALGORITHM_NAMES = [
  // Key encapsulation (encrypt/decrypt-only, so always a subkey).
  "ML-KEM-768+X25519",
  "ML-KEM-1024+X448",
  "ML-KEM-768+ECDH-P384",
  "ML-KEM-1024+ECDH-P521",
  "ML-KEM-768+ECDH-BP384",
  "ML-KEM-1024+ECDH-BP512",
  // Signatures.
  "ML-DSA-65+ED25519",
  "ML-DSA-87+ED448",
  "ML-DSA-65+ECDSA-P384",
  "ML-DSA-87+ECDSA-P521",
  "ML-DSA-65+ECDSA-BP384",
  "ML-DSA-87+ECDSA-BP512",
  // Hash-based signatures.
  "SLH-DSA-SHAKE-128f",
  "SLH-DSA-SHAKE-128s",
  "SLH-DSA-SHAKE-256s",
] as const;

export type PqcPublicKeyAlgorithmName = (typeof PQC_PUBLIC_KEY_ALGORITHM_NAMES)[number];

/**
 * Public key algorithm code points of the composites, from
 * `include/repgp/repgp_def.h` in librnp 0.19.0.
 *
 * RFC 9980 assigns code points 30 to 36 only. Code points 37 to 44 are the
 * values of the Internet-Draft `draft-ietf-openpgp-nist-bp-comp`; they are not
 * RFC 9980. librnp 0.18.x wrote these algorithms with provisional values 105
 * to 119 and does not recognise the 0.19.0 ones, so post-quantum keys from
 * 0.18.x have to be generated again.
 */
export const PQC_PUBLIC_KEY_ALGORITHM_CODE_POINTS = {
  "ML-DSA-65+ED25519": 30,
  "ML-DSA-87+ED448": 31,
  "SLH-DSA-SHAKE-128s": 32,
  "SLH-DSA-SHAKE-128f": 33,
  "SLH-DSA-SHAKE-256s": 34,
  "ML-KEM-768+X25519": 35,
  "ML-KEM-1024+X448": 36,
  // draft-ietf-openpgp-nist-bp-comp, not RFC 9980.
  "ML-KEM-768+ECDH-P384": 37,
  "ML-KEM-1024+ECDH-P521": 38,
  "ML-KEM-768+ECDH-BP384": 39,
  "ML-KEM-1024+ECDH-BP512": 40,
  "ML-DSA-65+ECDSA-P384": 41,
  "ML-DSA-87+ECDSA-P521": 42,
  "ML-DSA-65+ECDSA-BP384": 43,
  "ML-DSA-87+ECDSA-BP512": 44,
} as const satisfies Record<PqcPublicKeyAlgorithmName, number>;

/** The composite names whose code points are assigned by RFC 9980 (30 to 36). */
export const PQC_RFC9980_ALGORITHM_NAMES = [
  "ML-DSA-65+ED25519",
  "ML-DSA-87+ED448",
  "SLH-DSA-SHAKE-128s",
  "SLH-DSA-SHAKE-128f",
  "SLH-DSA-SHAKE-256s",
  "ML-KEM-768+X25519",
  "ML-KEM-1024+X448",
] as const;

/**
 * The composite names whose code points come from the Internet-Draft
 * `draft-ietf-openpgp-nist-bp-comp` (37 to 44), not from RFC 9980.
 */
export const PQC_NIST_BP_COMP_DRAFT_ALGORITHM_NAMES = [
  "ML-KEM-768+ECDH-P384",
  "ML-KEM-1024+ECDH-P521",
  "ML-KEM-768+ECDH-BP384",
  "ML-KEM-1024+ECDH-BP512",
  "ML-DSA-65+ECDSA-P384",
  "ML-DSA-87+ECDSA-P521",
  "ML-DSA-65+ECDSA-BP384",
  "ML-DSA-87+ECDSA-BP512",
] as const;

/** The post-quantum names that can sign (and so may be used as a primary key). */
export const PQC_SIGNATURE_ALGORITHM_NAMES = [
  "ML-DSA-65+ED25519",
  "ML-DSA-87+ED448",
  "ML-DSA-65+ECDSA-P384",
  "ML-DSA-87+ECDSA-P521",
  "ML-DSA-65+ECDSA-BP384",
  "ML-DSA-87+ECDSA-BP512",
  "SLH-DSA-SHAKE-128f",
  "SLH-DSA-SHAKE-128s",
  "SLH-DSA-SHAKE-256s",
] as const;

/** The post-quantum names that can encrypt (and so are always subkeys). */
export const PQC_ENCRYPTION_ALGORITHM_NAMES = [
  "ML-KEM-768+X25519",
  "ML-KEM-1024+X448",
  "ML-KEM-768+ECDH-P384",
  "ML-KEM-1024+ECDH-P521",
  "ML-KEM-768+ECDH-BP384",
  "ML-KEM-1024+ECDH-BP512",
] as const;

for (const name of PQC_PUBLIC_KEY_ALGORITHM_NAMES) {
  PublicKeyAlgorithms.register(name, name);
}

export const SymmetricAlgorithms = new Registry<SymmetricAlgorithm>();
// Canonical names match rnp's RNP_ALGNAME_* defines (no hyphens in AES/CAMELLIA).
// ChaCha20Poly1305 is registered as an AEAD algorithm only (see AeadAlgorithms
// below) — rnp doesn't expose a raw ChaCha20 stream cipher in its FFI.
for (const [name, aliases] of [
  ["AES128", ["aes128", "AES-128"]],
  ["AES192", ["aes192", "AES-192"]],
  ["AES256", ["aes256", "AES-256"]],
  ["CAMELLIA128", ["camellia128", "CAMELLIA-128"]],
  ["CAMELLIA192", ["camellia192", "CAMELLIA-192"]],
  ["CAMELLIA256", ["camellia256", "CAMELLIA-256"]],
  ["TWOFISH", ["twofish"]],
  ["BLOWFISH", ["blowfish"]],
  ["CAST5", ["cast5"]],
  ["IDEA", ["idea"]],
  ["TRIPLEDES", ["tripledes", "des-ede3", "3DES"]],
  ["SM4", ["sm4"]],
] as const) {
  SymmetricAlgorithms.register(name, name, aliases);
}

export const HashAlgorithms = new Registry<HashAlgorithm>();
// Canonical names match rnp's RNP_ALGNAME_* defines (rnp/rnp.h):
//   SHA1, SHA224, SHA256, SHA384, SHA512, SHA3-256, SHA3-512, ...
// NOT "SHA-256" — rnp's str_to_hash_alg rejects hyphenated SHA2 names.
// SHA-512/256 is not in librnp's hash_alg_map; omitted.
for (const [name, aliases] of [
  ["SHA1", ["sha1", "SHA-1"]],
  ["SHA224", ["sha224", "SHA-224"]],
  ["SHA256", ["sha256", "SHA-256"]],
  ["SHA384", ["sha384", "SHA-384"]],
  ["SHA512", ["sha512", "SHA-512"]],
  ["SHA3-256", ["sha3_256"]],
  ["SHA3-512", ["sha3_512"]],
  ["MD5", ["md5"]],
  ["RIPEMD160", ["ripemd160", "RIPEMD-160"]],
  ["SM3", ["sm3"]],
] as const) {
  HashAlgorithms.register(name, name, aliases);
}

export const CompressionAlgorithms = new Registry<CompressionAlgorithm>();
CompressionAlgorithms.register("UNCOMPRESSED", "UNCOMPRESSED", ["none", "uncompressed"]);
CompressionAlgorithms.register("ZIP", "ZIP", ["zip"]);
CompressionAlgorithms.register("ZLIB", "ZLIB", ["zlib"]);
CompressionAlgorithms.register("BZIP2", "BZIP2", ["bzip2", "bz2"]);

export const AeadAlgorithms = new Registry<AeadAlgorithm>();
// librnp 0.19.0 implements the RFC 9580 GCM AEAD mode on top of the Botan gcm
// module (rnp builds it unless ENABLE_AEAD_GCM is Off). NONE is the "no AEAD"
// marker, not a mode.
AeadAlgorithms.register("NONE", "NONE", ["none"]);
AeadAlgorithms.register("EAX", "EAX", ["eax"]);
AeadAlgorithms.register("OCB", "OCB", ["ocb"]);
AeadAlgorithms.register("GCM", "GCM", ["gcm"]);

export const Curves = new Registry<CurveName>();
// Curve names match rnp's ec_curves.cpp — note X25519 is exposed as the
// algorithm PGP_PKA_X25519, not as a curve. Curve25519 here is the
// Montgomery curve used by X25519 keys.
Curves.register("NIST P-256", "NIST P-256", ["secp256r1", "prime256v1", "P-256"]);
Curves.register("NIST P-384", "NIST P-384", ["secp384r1", "P-384"]);
Curves.register("NIST P-521", "NIST P-521", ["secp521r1", "P-521"]);
Curves.register("brainpoolP256r1", "brainpoolP256r1", ["brainpoolP256"]);
Curves.register("brainpoolP384r1", "brainpoolP384r1", ["brainpoolP384"]);
Curves.register("brainpoolP512r1", "brainpoolP512r1", ["brainpoolP512"]);
Curves.register("Ed25519", "Ed25519", ["ed25519"]);
Curves.register("Curve25519", "Curve25519", ["curve25519", "cv25519", "X25519"]);
Curves.register("Curve448", "Curve448", ["curve448", "X448"]);
Curves.register("secp256k1", "secp256k1", ["secp256k1"]);
Curves.register("SM2 P-256", "SM2 P-256", ["sm2p256v1"]);
