# Changelog

All notable changes to rnp-wasm will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

This file is manually maintained. Releases are cut via
`.github/workflows/release.yml` (tag push or Actions UI).

## [0.2.0] - 2026-12-08

librnp 0.19.0, post-quantum cryptography in the `pqc` variant, and the
breaking change of the post-quantum algorithm identifiers.

### Breaking

- **Post-quantum algorithm names changed.** `ML-KEM-768+ECDH-P256` became
  `ML-KEM-768+ECDH-P384`, `ML-KEM-1024+ECDH-P384` became
  `ML-KEM-1024+ECDH-P521`, the Brainpool variants gained the matching `BP384`
  / `BP512` sizes, `ML-DSA-65+ECDSA-P256` became `ML-DSA-65+ECDSA-P384`, and
  the two `SLH-DSA-SHA2` / `SLH-DSA-SHAKE` names split into
  `SLH-DSA-SHAKE-128f`, `-128s` and `-256s`. The retired names are not
  registered as aliases: they denote different algorithms and must fail to
  resolve rather than silently pick another composite.
- **Post-quantum code points moved.** librnp 0.18.x wrote the composites with
  provisional code points 105 to 119; librnp 0.19.0 uses 30 to 44 and skips
  keys with the old values. Post-quantum keys generated with 0.18.x have to be
  generated again; classical-algorithm keys are unaffected.
- **Version 6 signatures over documents are not interoperable with 0.18.x**
  in either direction. Version 6 keys and their self-signatures are unaffected.

### Changed

- Vendored rnp updated to v0.19.0-rc.1 (commit 830f16c6), bringing
  post-quantum algorithm support (ML-KEM, ML-DSA, SLH-DSA) and the
  0.19.0 FFI surface.
- Botan 3.12.0 → 3.14.1: the PQC floor is 3.10.0, and 3.14 carries the RFC 9881
  ML-DSA private key encoding and the secp521r1 fix.
- The RFC 9580 crypto-refresh is on for every variant (`ENABLE_CRYPTO_REFRESH`),
  and the default variant passes `ENABLE_PQC=OFF` explicitly, because librnp
  0.19.0 defaults it to `Auto` and Botan's module list is additive.
- The `pqc` variant builds Botan with `ml_kem`, `ml_dsa`, `slh_dsa_sha2` and
  `slh_dsa_shake`; the old list named `slh_dsa`, which Botan does not have, and
  the variant had never compiled.
- `ED448`, `X448`, `Curve448` and the GCM AEAD mode are registered alongside
  the crypto-refresh algorithms.
- Build directories and feature snapshots are per variant, so a default and a
  `pqc` build can share one checkout. `BUILD_JOBS` caps compile parallelism.
- The upstream probe skips the patch queue when `RNP_REF` overrides the pinned
  commit. The Botan 3.7 `ec_group` patch no longer applies to rnp `main` (and
  has been dropped), which is what the weekly upstream-tracker failures were
  reporting.

### Added

- `@rnpgp/rnp/pqc` entry point with `initRnpPqc()`, `isPqcBuild()` and
  `pqcSupportedAlgorithms()`; `initRnp()` takes a `variant` option for the
  same thing.
- `PQC_PUBLIC_KEY_ALGORITHM_NAMES`, `PQC_SIGNATURE_ALGORITHM_NAMES`,
  `PQC_ENCRYPTION_ALGORITHM_NAMES`, `PQC_PUBLIC_KEY_ALGORITHM_CODE_POINTS`,
  `PQC_RFC9980_ALGORITHM_NAMES` and `PQC_NIST_BP_COMP_DRAFT_ALGORITHM_NAMES`.
  RFC 9980 assigns code points 30 to 36; 37 to 44 belong to the
  `draft-ietf-openpgp-nist-bp-comp` Internet-Draft.
- Node tests for generation, signing, verification, encryption and version 6
  export/import with the `pqc` composites, and a CI job that builds and tests
  the variant.

## [0.1.1] - 2026-07-30

### Fixed

- **Package actually exports its public API.** 0.1.0 shipped only the raw
  Emscripten factory — `import { initRnp }` threw `SyntaxError`. TypeScript
  declarations were also missing. Both fixed: `dist/index.js` +
  `dist/index.d.ts` ship with every install.
- Stack overflow in Botan PK_Signer dispatch (was reported as misleading
  "null function or function signature mismatch" trap). Fixed by
  `-sSTACK_SIZE=2MB`.
- Missing trailing `\` in `scripts/build-rnp.sh` that silently dropped
  `-DCMAKE_CXX_FLAGS`.
- StreamInput/StreamOutput Embind type rejection — now properly subclassed.
- `rnp_supported_features` returning empty arrays — slug vs RNP_FEATURE_*
  mismatch.
- rnp 0.18.1 vs Botan 3.7+ EC_Group header split — patched via
  `third-party/patches/01-botan-3.7-ec_group-include.patch`.
- npm publish from CI: OIDC auto-detection requires Node 24; provenance
  verification requires `repository.url` in package.json.

### Changed

- Renamed Embind artifacts: `dist/rnp.{js,wasm}` → `dist/module.{js,wasm}`
  to avoid collision with TS-compiled `dist/rnp.js`.
- TypeScript wrapper compiled to `dist/` (was declaration-only).
- Botan 3.5.0 → 3.12.0 (5 CVE fixes).
- EH mechanism: SjLj → native Wasm EH (`-fwasm-exceptions`).
- `ENABLE_CRYPTO_REFRESH=ON` for `PGP_PKA_X25519` / `PGP_PKA_ED25519`.
- Algorithm registry canonical names normalized to `RNP_ALGNAME_*`.
- Botan module set trimmed via `--enable-modules`.

### Added

- Codegen for `ts/module-types.ts` (`scripts/gen-module-types.py`).
- Reusable `.github/workflows/build.yml`.
- JSPI async build variant (`scripts/build.sh --async`).
- Concurrent PR checks with `cancel-in-progress: true`.
- npm provenance attestation via GitHub Actions OIDC.
- Browser smoke tests (chromium, firefox, webkit) via Playwright.

## [0.1.0] - 2026-07-29

First public alpha. Core API stable; 82/82 tests pass against rnp 0.18.1 +
Botan 3.12.0 + Emscripten 3.1.74.

### Added

- Initial scaffold: Dockerfile + scripts for reproducible Emscripten builds.
- Embind bindings covering FFI lifecycle, IO, keyring, key, UID, signature,
  generate, sign, verify, encrypt, decrypt, dump, iterator, stream.
- TypeScript wrapper: `Rnp`, `Ffi`, `Keyring`, `Key`, `Uid`, `Signature`,
  `Input`, `Output`, `PacketDump`, `IdentifierIterator`, `StreamInput`,
  `StreamOutput`.
- Fluent operation builders: `SignOperation`, `VerifyOperation`,
  `EncryptOperation`, `GenerateOperation` (RSA/ECDSA/EDDSA/X25519 subkey),
  plus one-shot `decrypt()` (rnp 0.18.1 has no op-decrypt API).
- OCP registries for algorithms, hashes, AEAD modes, curves, features.
  Registry canonical names match rnp's `RNP_ALGNAME_*` defines.
- Typed `RnpError` hierarchy.
- Constant-time byte utilities (`bytesToHex`, `constantTimeEqual`, ...).
- Vitest test suite (18 files, 82 tests): lifecycle, registry, bytes,
  keyring, key, sign-verify (binary/cleartext/detached/tampered),
  encrypt-decrypt (public-key + password-based), generate
  (RSA/ECDSA/EDDSA/X25519-subkey), dump, signature inspection,
  password-provider, key-enumeration, armor, iterator, key-equality,
  key-export, streaming, bootstrap features, negative paths.
- Playwright browser smoke harness (chromium, firefox, webkit).
- CI workflows: build/test pipeline, OIDC npm publish, upstream tracker
  (weekly probe against rnp `main`), bundle size budget, release-please.
- Documentation set: README, architecture, build, api, security, SECURITY,
  CONTRIBUTING, api-readme.
- Build variants: default (trimmed Botan module set via `--enable-modules`),
  async (JSPI for async password providers + streaming), pqc (ML-KEM/ML-DSA),
  brainpool, sm (SM2/SM3/SM4).
- Streaming callback C++ bindings (sync; async via JSPI variant).
- Worker pool (Comlink) for off-main-thread crypto with sticky FFI + Keyring
  per session, round-robin scheduling.
- Memory pool for JS↔WASM byte transfers.
- Bundle analyzer (`scripts/analyze-bundle.sh`).
- `dist/features.json`: build-time snapshot from `rnp_supported_features`.
- `rnpBootstrapFeatures()` for runtime introspection of supported algorithms.

### Changed

- Botan bumped 3.5.0 → 3.12.0 (5 CVE fixes including SM2 heap over-read,
  OCSP forgery, BER DoS, name-constraints bypass, cert auth bypass).
- Switched EH mechanism: `-sDISABLE_EXCEPTION_CATCHING=0` (SjLj)
  → `-fwasm-exceptions` (native Wasm EH) — matches Botan 3.11+ default.
- `ENABLE_CRYPTO_REFRESH=ON` in rnp build — required for `PGP_PKA_X25519`
  and `PGP_PKA_ED25519` (Crypto-Refresh variants).
- Hash/symmetric algorithm canonical names normalized to rnp's
  `RNP_ALGNAME_*` defines (e.g. `SHA256` not `SHA-256`).

### Fixed

- Stack overflow in Botan PK_Signer dispatch (was reported as misleading
  "null function or function signature mismatch" trap). Fixed by setting
  `-sSTACK_SIZE=2MB` consistently in cmake/Emscripten.cmake.
- Missing trailing `\` in scripts/build-rnp.sh that silently dropped
  `-DCMAKE_CXX_FLAGS` and all subsequent CMake flags.
- StreamInput/StreamOutput Embind type rejection when passed to operations
  expecting InputHandle/OutputHandle — now properly subclassed via
  Embind `base<>`.
- `rnp_supported_features` returning empty arrays — was passing slugs
  instead of `RNP_FEATURE_*` strings.

### Security

- All cryptography is provided by upstream rnp + Botan. rnp-wasm adds no
  cryptographic code. See `docs/security.md` for threat model.
- 5 Botan CVE fixes inherited by bumping to 3.12.0.

## [Unreleased]

### Added

- **Incremental streaming message APIs (#50).** `signStream`, `verifyStream`,
  `encryptStream` and `decryptStream` run the real librnp operations over a
  lazy `ChunkSource` (synchronous iterable of `Uint8Array` or pull-style
  `ChunkReader`) and an optional `ChunkSink`. Input is pulled chunk-by-chunk
  and output is delivered as librnp produces it, keeping memory bounded by
  the largest chunk and librnp's internal buffers. Each result includes
  `stats` (chunk/byte counters per direction; detached verification also
  reports signature input stats). `verifyStream` supports inline and detached
  verification; `encryptStream` supports public-key and password recipients.
  All four accept an `AbortSignal` and cancel at the next chunk boundary.
- **Clear streaming error semantics (#50).** Source/sink failures throw
  `RnpStreamError` with a `stage` (`"read"` or `"write"`), an rnp result code
  (`RNP_ERROR_READ`, `RNP_ERROR_WRITE`, or `RNP_ERROR_CANCELLED` when a sink
  returns `false`), the rejected chunk index where applicable, and the
  original error as `cause`. Invalid options throw `RnpError` with
  `RNP_ERROR_BAD_PARAMETERS` before librnp is invoked.
- **Typed async wrapper (#50).** `AsyncFfi` wraps an `Ffi` in a Promise
  surface for sign, verify, encrypt and decrypt. Tasks are queued and run one
  at a time in call order on the shared FFI; a rejected task does not block
  later ones. `run()` schedules arbitrary synchronous/asynchronous work on
  the same queue and `idle()` drains it. The wrapper accepts the same
  options and chunk sources/sinks as the streaming functions.
- **Reproducible build metadata and package contents (#50).**
  `scripts/build-metadata.mjs` emits `dist/build-metadata.json` (or
  `-<variant>`) with the librnp version/commit compiled into the module,
  Dockerfile toolchain pins, variant feature flags, and size + SHA-256 of
  every prebuilt artifact. `scripts/verify-build-metadata.mjs` validates the
  metadata against `dist/` in the build job, release jobs, and
  `prepublishOnly`. The npm tarball now ships `dist/build-metadata.json` and
  the worked examples in `docs/examples/`, and excludes the `pqc` / `async`
  variant artifacts. The changesets release path builds and downloads the
  prebuilt WASM artifact before publishing.
- **Docs, examples and tests (#50).** TypeDoc reference covers the streaming
  and async surfaces with TSDoc examples; new `docs/examples/streaming-and-async.ts`
  and updated README/API/build documentation; a `docs` CI job builds the
  TypeDoc reference. Node tests cover incremental pull/push behaviour on
  large chunked inputs for all four operations, bounded chunk sizes, empty
  chunks, detached and cleartext modes, source/sink failures, sink
  cancellation, abort signals, invalid options, async resolution, rejection
  and queue serialization, and build metadata/package contents.
