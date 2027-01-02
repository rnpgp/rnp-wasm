# @rnpgp/rnp

[![CI](https://img.shields.io/badge/CI-passing-success)](#)
[![Tests](https://img.shields.io/badge/tests-131%2F131-success)](#)
[![License](https://img.shields.io/badge/license-BSD--2--Clause-blue)](./LICENSE)
[![npm](https://img.shields.io/npm/v/@rnpgp/rnp.svg)](https://www.npmjs.com/package/@rnpgp/rnp)

**npm:** [`@rnpgp/rnp`](https://www.npmjs.com/package/@rnpgp/rnp) ·
**GitHub:** [`rnpgp/rnp-wasm`](https://github.com/rnpgp/rnp-wasm)

WASM build of [rnp](https://github.com/rnpgp/rnp) (RFC 9580 OpenPGP C++
library) with idiomatic TypeScript bindings. Built on Emscripten 3.1.74
+ Botan 3.14.1, runnable in Node.js (≥18.18) and modern browsers
(WASM + WebCrypto-agnostic; uses Embind + FinalizationRegistry).

> **Note on naming:** the npm package is `@rnpgp/rnp` (matches the
> sibling bindings `ruby-rnp`, `php-rnp`, `swift-rnp`). The GitHub repo
> is `rnp-wasm` for historical reasons; both refer to the same project.

> **Status:** alpha. Core API surface (Ffi, Keyring, Key, sign/verify,
> encrypt/decrypt, incremental streaming, typed async wrapper, packet dump,
> registries) is stable and covered by tests. Published to npm as
> `@rnpgp/rnp`; the `pqc` build is built from source for now.

## What it does

- Generate, import, export, inspect OpenPGP keys (RSA, ECDSA, EDDSA, X25519,
  Ed448/X448, and the post-quantum composites in the `pqc` build)
- Sign and verify messages (binary, cleartext, detached)
- Encrypt and decrypt messages (public-key or password-based)
- Sign, verify, encrypt and decrypt messages incrementally through lazy
  chunk sources and sinks (bounded memory), plus a typed Promise-based
  `AsyncFfi` surface
- Enumerate signatures, subkeys, UIDs
- Convert armored ↔ binary
- Inspect packet structure via JSON dump
- Algorithm registry with OCP — extend without changing renderer code

## Install

```sh
npm install @rnpgp/rnp
```

### Requirements

- Node.js ≥ 18.18 (uses `FinalizationRegistry`, `WeakRef`, top-level `await`)
- Or any modern browser (Chromium 84+, Firefox 79+, Safari 14.1+)
- The `.wasm` file is ~10 MB (~3 MB gzipped) — budget accordingly

## Quick start

```typescript
import { initRnp } from "@rnpgp/rnp";

const rnp = await initRnp();
using ffi = rnp.createFfi();

// Load a public key (armored ASCII)
const armoredKey = new Uint8Array(fs.readFileSync("alice.asc"));
using input = ffi.input(armoredKey);
ffi.keyring.load("GPG", input);

// Locate the key by userid
using alice = ffi.keyring.mustLocate("userid", "alice@example.com");
console.log("Alice's fingerprint:", alice.fingerprint);

// ffi is auto-disposed via `using` (TC39 explicit-resource-management)
```

## Sign + verify

```typescript
import { initRnp, SignOperation, VerifyOperation } from "@rnpgp/rnp";

const rnp = await initRnp();
using ffi = rnp.createFfi();
ffi.setPasswordProvider(() => "testkey");

// Load the signer's secret key
using sk = ffi.input(secretKeyBytes);
using pk = ffi.input(publicKeyBytes);
ffi.keyring.load("GPG", sk);
ffi.keyring.load("GPG", pk);
using signer = ffi.keyring.mustLocate("userid", "alice@example.com");
signer.unlock("testkey");

// Sign
const message = new TextEncoder().encode("hello rnp-wasm");
using input = ffi.input(message);
using output = ffi.output();
using op = SignOperation
  .create(ffi, input, output, "binary")
  .addSignature(signer, { hash: "SHA256" });
op.execute();
const signed = output.bytes();

// Verify
using vIn = ffi.input(signed);
using vOut = ffi.output();
using vOp = VerifyOperation.create(ffi, vIn, vOut);
const result = vOp.execute();
if (result.signatures[0]?.valid) {
  console.log("✓ signature valid");
}
```

Three sign modes: `"binary"` (default), `"cleartext"` (ASCII-armored signed
message), `"detached"` (signature separate from message).

## Encrypt + decrypt

```typescript
import { EncryptOperation, decrypt } from "@rnpgp/rnp";

// Public-key encryption
const plaintext = new TextEncoder().encode("secret");
using in1 = ffi.input(plaintext);
using out1 = ffi.output();
using eop = EncryptOperation.create(ffi, in1, out1).addRecipient(recipient);
eop.execute();
const ciphertext = out1.bytes();

// Decrypt (sync password provider; Asyncify needed for async providers)
using in2 = ffi.input(ciphertext);
using out2 = ffi.output();
decrypt(ffi, in2, out2);
const recovered = out2.bytes();
expect(recovered).toEqual(plaintext);
```

Password-based encryption:

```typescript
using op = EncryptOperation
  .create(ffi, in1, out1)
  .addPassword("hunter2", { hash: "SHA256" });
```

## Key generation

```typescript
import { GenerateOperation } from "@rnpgp/rnp";

// RSA primary key (sign + certify + encrypt)
using op = GenerateOperation
  .rsa(ffi, 2048, "alice <alice@example.com>")
  .addUsage("sign")
  .addUsage("certify")
  .addUsage("encrypt")
  .protection("passphrase");
const alice = op.execute();
console.log(alice.fingerprint);

// ECDSA on NIST P-256
using ecdsaOp = GenerateOperation
  .ecdsa(ffi, "NIST P-256", "bob <bob@example.com>");

// Ed25519 (signing-only)
using eddsaOp = GenerateOperation.eddsa(ffi, "carol <carol@example.com>");

// X25519 subkey (encrypt-only — must be a subkey under a signing primary)
using subOp = GenerateOperation.createSubkey(ffi, alice, "X25519");
const x25519 = subOp.execute();
```

## Incremental streaming

Message operations read chunks lazily from a `ChunkSource` (a synchronous
iterable of `Uint8Array` or a pull-style `ChunkReader`) and deliver output
chunks to a `ChunkSink` as librnp produces them. Memory stays bounded by the
largest input chunk and librnp's internal buffers — the full message is never
buffered:

```typescript
import { signStream, verifyStream } from "@rnpgp/rnp";

function* chunks(bytes: Uint8Array, size = 16 * 1024) {
  for (let off = 0; off < bytes.length; off += size) {
    yield bytes.subarray(off, off + size);
  }
}

const signed = signStream(ffi, {
  input: chunks(message),
  signers: [{ key: signer, options: { hash: "SHA-256" } }],
  output: (chunk) => { response.write(chunk); },  // copy chunk to retain it
});
console.log(signed.stats.input.chunks, "in,", signed.stats.output.chunks, "out");

const verified = verifyStream(ffi, { input: chunks(signedBytes) });
console.log(verified.signatures[0]?.valid, verified.plaintext?.length);
```

Pass `output` to stream the result without buffering it; without `output`,
`signStream` / `encryptStream` / `decryptStream` collect output into `bytes`,
and `verifyStream` collects verified plaintext into `plaintext`. Detached
verification takes the signature as a second chunk source:

```typescript
const result = verifyStream(ffi, {
  input: chunks(message),
  signature: chunks(signatureBytes),
});
```

`decryptStream` invokes the FFI's password provider when a password is needed
(a protected secret key or a password-encrypted message). All four operations
accept `{ signal }` (`AbortSignal`) and cancel at the next chunk boundary with
`RnpError` code `RNP_ERROR_CANCELLED`.

Error semantics:

- A source or sink that throws aborts the operation and surfaces as
  `RnpStreamError` (`stage: "read"` with `RNP_ERROR_READ`, or
  `stage: "write"` with `RNP_ERROR_WRITE`) with the original error as `cause`.
  A non-`Uint8Array` chunk is a read failure whose `cause` is a `TypeError`.
- A sink returning `false` aborts deliberately: `RnpStreamError` with
  `stage: "write"`, code `RNP_ERROR_CANCELLED`, naming the chunk index.
- Invalid options (no signers, no recipients/passwords, bad input type, an
  `output` sink with detached verification) throw `RnpError` with code
  `RNP_ERROR_BAD_PARAMETERS` before touching librnp.
- librnp failures (wrong key, corrupt ciphertext, ...) surface as `RnpError`
  with the original error as `cause`.

The low-level callback primitives remain available when you want to wire a
custom reader/writer directly:

```typescript
import { StreamInput, StreamOutput, SignOperation } from "@rnpgp/rnp";

using sIn = StreamInput.create(ffi, (buf) => {
  const n = Math.min(buf.length, source.length - offset);
  if (n === 0) return null;  // EOF
  buf.set(source.subarray(offset, offset + n));
  offset += n;
  return n;
});
using sOut = StreamOutput.create(ffi, (chunk) => {
  chunks.push(chunk.slice());  // copy — chunk is a transient view
  return true;
});
using op = SignOperation.create(ffi, sIn, sOut, "binary").addSignature(signer);
op.execute();
sOut.finish();
```

All librnp work runs synchronously inside these functions. Awaiting inside a
callback (true WHATWG `ReadableStream` / `WritableStream` backpressure) still
requires the JSPI build variant — see `RNPWASM_ASYNCIFY=1` in
`cmake/Emscripten.cmake`.

## Async wrapper

`AsyncFfi` wraps an `Ffi` in a typed Promise surface for the message
operations. Tasks are queued and run one at a time on the underlying FFI, so
concurrent async calls cannot interleave operations on shared keyring state;
a rejected task does not block later ones. It is suitable for async
application code and for worker threads (use `WorkerPool` to move work off
the main thread; librnp's WASM calls themselves remain synchronous).

```typescript
import { AsyncFfi } from "@rnpgp/rnp";

const session = new AsyncFfi(ffi);
const { bytes: signed } = await session.sign({
  input: chunks(message),
  signers: [{ key: signer, options: { hash: "SHA-256" } }],
});
const { signatures } = await session.verify({ input: signed! });

// Queue synchronous keyring work so it cannot overlap with operations.
await session.run((f) => {
  using input = f.input(keyBytes);
  f.keyring.load("GPG", input);
});
await session.idle();
```

## API surface

Entry point: `initRnp(opts?: InitOptions): Promise<Rnp>`. From there:

- `Rnp.createFfi()` → `Ffi` — top-level per-session handle
- `Ffi.input(bytes)` / `Ffi.output()` — memory-backed I/O
- `Ffi.keyring` — `Keyring` (load, save, import, export, locate)
- `Ffi.dump` — `PacketDump` (packet inspection)
- `Ffi.setPasswordProvider(...)` — callback for secret-key unlock prompts
- `Keyring.mustLocate(type, id)` — returns `Key` or throws
- `Key.fingerprint`, `.keyid`, `.algorithm`, `.bits`, `.curve`, `.userIds()`, `.subkeys()`
- `Key.export(out, { armored, secret, includeSubkeys })` — armored or binary
- `Key.unlock(passphrase)` / `Key.lock()` — temporary unlock
- `Key.packetsToJson(flags)` — packet-level inspection
- `SignOperation.create(...).addSignature(...).execute()`
- `VerifyOperation.create(...).execute()` → `VerifyResult`
- `EncryptOperation.create(...).addRecipient(...).execute()`
- `decrypt(ffi, in, out)` — one-shot (librnp has no op-decrypt API)
- `GenerateOperation.rsa(...)` / `.ecdsa(...)` / `.eddsa(...)` / `.createSubkey(...)`
- `signStream(ffi, opts)` / `verifyStream(ffi, opts)` / `encryptStream(ffi, opts)` /
  `decryptStream(ffi, opts)` — incremental chunk streaming with `ChunkSource`
  / `ChunkSink` and `stats`
- `AsyncFfi(ffi)` — typed queued Promise wrapper with `.sign()`, `.verify()`,
  `.encrypt()`, `.decrypt()`, `.run()`, `.idle()`
- `RnpStreamError` — read/write/cancel stream failures with `stage` and `cause`

Operations follow TC39 explicit-resource-management — wrap in `using` for
automatic cleanup:

```typescript
using ffi = rnp.createFfi();
using op = SignOperation.create(ffi, input, output);
op.execute();
// ffi.destroy() + op.destroy() called automatically at end of scope
```

## Algorithm registries

Algorithm names match rnp's `RNP_ALGNAME_*` defines (rnp/rnp.h). Use the
registries for type-safe lookups:

```typescript
import {
  HashAlgorithms, SymmetricAlgorithms, PublicKeyAlgorithms,
  AeadAlgorithms, CompressionAlgorithms, Curves,
} from "@rnpgp/rnp";

HashAlgorithms.lookup("sha256");       // → "SHA256"
HashAlgorithms.lookup("SHA-256");      // → "SHA256" (alias)
HashAlgorithms.lookup("SHA256");       // → "SHA256"
SymmetricAlgorithms.lookup("AES-256"); // → "AES256"
Curves.lookup("secp256r1");            // → "NIST P-256"
```

Build-time feature snapshot at `dist/features.json` (generated from
`rnp_supported_features`; `dist/features-pqc.json` for the pqc variant). Use
`rnp.features()` to inspect at runtime.

The registries are a naming layer, not a capability layer: every name that
librnp knows resolves, and `rnp.supportsFeature("asymmetric", name)` says
whether the loaded module can use it. The post-quantum composites are the
clearest case — their names resolve in both variants and only the `pqc` build
supports them. See `PQC_PUBLIC_KEY_ALGORITHM_NAMES` for the list and
`pqcSupportedAlgorithms(rnp)` in `@rnpgp/rnp/pqc` for the supported subset.

## Post-quantum cryptography

The `pqc` build variant adds the librnp 0.19.0 post-quantum composites:
`ML-KEM-768+X25519`, `ML-KEM-1024+X448`, `ML-KEM-768+ECDH-P384`,
`ML-KEM-1024+ECDH-P521`, `ML-KEM-768+ECDH-BP384`, `ML-KEM-1024+ECDH-BP512`
for encryption, and `ML-DSA-65+ED25519`, `ML-DSA-87+ED448`,
`ML-DSA-65+ECDSA-P384`, `ML-DSA-87+ECDSA-P521`, `ML-DSA-65+ECDSA-BP384`,
`ML-DSA-87+ECDSA-BP512`, `SLH-DSA-SHAKE-128f`, `SLH-DSA-SHAKE-128s`,
`SLH-DSA-SHAKE-256s` for signing. Build it with:

```sh
scripts/build.sh --variant pqc      # → dist/module-pqc.{js,wasm}
```

librnp 0.19.0 turns post-quantum cryptography on by default wherever the
crypto backend provides it (`ENABLE_PQC=Auto`) and enables the RFC 9580
crypto-refresh by default. The default variant therefore passes
`-DENABLE_PQC=Off` explicitly: its Botan build carries the post-quantum modules
(Botan's `--enable-modules` is additive), so leaving the switch on `Auto` would
turn PQC on halfway. The `pqc` variant passes `-DENABLE_PQC=On`, and every
variant passes `-DENABLE_CRYPTO_REFRESH=On`.

The ML-KEM composites are encryption-only, so they are generated as subkeys
under a signing primary:

```typescript
import { GenerateOperation, SignOperation, EncryptOperation, decrypt } from "@rnpgp/rnp";
import { initRnpPqc } from "@rnpgp/rnp/pqc";

const rnp = await initRnpPqc();
using ffi = rnp.createFfi();

using primaryOp = GenerateOperation.create(ffi, "ML-DSA-65+ED25519")
  .userId("alice <alice@example.com>")
  .addUsage("sign")
  .addUsage("certify");
const alice = primaryOp.execute();
using subOp = GenerateOperation.createSubkey(ffi, alice, "ML-KEM-768+X25519")
  .addUsage("encrypt");
subOp.execute();

// Sign with the ML-DSA primary, encrypt to the ML-KEM subkey, decrypt back.
using recipient = alice.subkeyAt(0);
```

`initRnp({ variant: "pqc" })` is the equivalent without the subpath import.

`dist/module-pqc.{js,wasm}` exists only in a build that ran `--variant pqc`; the
release workflow builds the default variant, so the published package does not
carry it. Until that changes, the post-quantum module is a build-from-source
artifact.
Version 6 keys come from `.v6()` on the generate operation, in either variant.

### Algorithm names and code points

The names follow `RNP_ALGNAME_*` in `include/rnp/rnp.h` and the code points
follow `include/repgp/repgp_def.h` in librnp 0.19.0. TypeScript exposes the
same mapping as `PQC_PUBLIC_KEY_ALGORITHM_CODE_POINTS`, split into
`PQC_RFC9980_ALGORITHM_NAMES` and `PQC_NIST_BP_COMP_DRAFT_ALGORITHM_NAMES`.

| Code point | Name | Assigned by |
|---:|---|---|
| 30 | `ML-DSA-65+ED25519` | RFC 9980 |
| 31 | `ML-DSA-87+ED448` | RFC 9980 |
| 32 | `SLH-DSA-SHAKE-128s` | RFC 9980 |
| 33 | `SLH-DSA-SHAKE-128f` | RFC 9980 |
| 34 | `SLH-DSA-SHAKE-256s` | RFC 9980 |
| 35 | `ML-KEM-768+X25519` | RFC 9980 |
| 36 | `ML-KEM-1024+X448` | RFC 9980 |
| 37 | `ML-KEM-768+ECDH-P384` | `draft-ietf-openpgp-nist-bp-comp` |
| 38 | `ML-KEM-1024+ECDH-P521` | `draft-ietf-openpgp-nist-bp-comp` |
| 39 | `ML-KEM-768+ECDH-BP384` | `draft-ietf-openpgp-nist-bp-comp` |
| 40 | `ML-KEM-1024+ECDH-BP512` | `draft-ietf-openpgp-nist-bp-comp` |
| 41 | `ML-DSA-65+ECDSA-P384` | `draft-ietf-openpgp-nist-bp-comp` |
| 42 | `ML-DSA-87+ECDSA-P521` | `draft-ietf-openpgp-nist-bp-comp` |
| 43 | `ML-DSA-65+ECDSA-BP384` | `draft-ietf-openpgp-nist-bp-comp` |
| 44 | `ML-DSA-87+ECDSA-BP512` | `draft-ietf-openpgp-nist-bp-comp` |

RFC 9980 assigns 30 to 36 only. Code points 37 to 44 belong to the
Internet-Draft `draft-ietf-openpgp-nist-bp-comp`; they are not RFC 9980.

Two things changed since librnp 0.18.1 and invalidate older post-quantum
material: the composite algorithm names (for example `ML-KEM-768+ECDH-P256`
became `ML-KEM-768+ECDH-P384`) and their wire code points (the composites moved
from the provisional 105 to 119 to 30 to 44). librnp 0.19.0 skips keys with the
old values, so post-quantum keys and messages made with 0.18.x have to be
generated again; classical-algorithm keys are not affected. Version 6
signatures over documents are not interoperable with 0.18.x in either
direction.

## Build from source

### Prerequisites

- Emscripten 3.1.74+ (Docker) or Homebrew `emscripten` for native macOS dev
- Docker (for reproducible builds)
- Node.js ≥ 18.18 (for tests + features snapshot)

### Native build (AArch64 macOS, fastest iteration)

```sh
brew install emscripten
git clone --recursive https://github.com/rnpgp/rnp-wasm.git
cd rnp-wasm
npm install
npm run build           # → dist/module.{wasm,js}, features.json
npm test
```

Set `DEPS_PREFIX` / `RNP_BUILD` / `BINDINGS_BUILD` env vars if you want to
keep the build dir outside `/opt` (the script defaults):

```sh
DEPS_PREFIX=$PWD/build/deps \
RNP_BUILD=$PWD/build/rnp \
BINDINGS_BUILD=$PWD/build/bindings \
npm run build
```

### Reproducible Docker build

```sh
docker build -t rnp-wasm:local .
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work" rnp-wasm:local \
  scripts/build.sh
```

### Build pipeline

`scripts/build.sh` orchestrates four stages:

1. `scripts/build-deps.sh` — Botan 3.14.1 + json-c 0.17 from source via
   `emconfigure`; zlib + bzip2 via Emscripten ports
2. `scripts/build-rnp.sh` — librnp (git submodule, pinned to `v0.19.0-rc.1`)
   as a static wasm32 library, with `ENABLE_CRYPTO_REFRESH=ON` and
   `ENABLE_PQC=ON` for the `pqc` variant
3. `scripts/build-bindings.sh` — Embind C++ bindings + final link to
   `dist/module.{wasm,js}` + `dist/features.json`
4. `scripts/package.sh` — compiles the TypeScript wrapper and emits
   `dist/build-metadata.json` (librnp version/commit, toolchain pins,
   feature flags, artifact sizes and SHA-256s)

### Architecture notes (load-bearing details)

- **Native Wasm EH (`-fwasm-exceptions`)** is required consistently across
  Botan, rnp, and the bindings. Botan 3.11+ selects this automatically;
  pre-3.11 used SjLj (`-sDISABLE_EXCEPTION_CATCHING=0`). Mixing modes
  produces either link errors or runtime traps.
- **Stack size ≥ 2 MB** (`-sSTACK_SIZE=2MB`). The default 64 KB overflows
  deep in Botan's PK_Signer dispatch; the resulting "null function or
  function signature mismatch" trap is misleading — it's actually stack
  corruption. See `cmake/Emscripten.cmake` for the centralized flags.
- **`ENABLE_CRYPTO_REFRESH=ON`** in `scripts/build-rnp.sh` enables
  `PGP_PKA_X25519` and `PGP_PKA_ED25519` (the Crypto-Refresh variants, as
  opposed to the legacy EDDSA alias), version 6 keys, and — together with
  `ENABLE_PQC=ON` — every post-quantum composite except `ML-KEM-768+X25519`,
  which librnp compiles in with the PQC switch alone.

## Testing

```sh
npm test                 # vitest, Node + WASM
npm run test:browser     # Playwright, chromium/firefox/webkit
npm run typecheck        # tsc --noEmit
npm run lint             # ESLint 9 flat config
npm run docs:build       # TypeDoc API reference → docs/api/
```

131 tests: 113 core tests covering lifecycle, registry, security profile,
bytes, keyring, key, sign-verify (4 modes), encrypt-decrypt (public-key +
password-based), generate (RSA/ECDSA/EDDSA/X25519-subkey), dump, signature
inspection, password-provider, key-enumeration, armor, iterator, key-equality,
key-export, streaming, incremental streaming operations (large chunked input,
incremental pull/push ordering, error/cancel/abort paths), the `AsyncFfi`
wrapper (Promises, rejections, queue serialization), build metadata and
package contents, and negative paths, plus 18 post-quantum tests that run
against the `pqc` build (`RNPWASM_VARIANT=pqc npm test`). The TypeDoc API
reference is built by `npm run docs:build`.

## Project structure

```
rnp-wasm/
├── src/cpp/             Embind C++ bindings (18 modules)
│   ├── bindings/        One .cpp per rnp feature area
│   └── handle.h         RAII template for rnp opaque handles
├── ts/                  TypeScript wrapper (operations, streaming, async, registries)
├── third-party/
│   ├── rnp/             librnp (git submodule, pinned to v0.19.0-rc.1)
│   └── patches/         Source patches for rnp
├── scripts/             build.sh, build-deps.sh, build-rnp.sh, build-bindings.sh,
│                        package.sh, build-metadata.mjs, verify-build-metadata.mjs
├── cmake/               Emscripten.cmake, ImportedLib.cmake
├── test/node/           vitest test suite
├── test/browser/        Playwright smoke tests + harness
├── docs/                API reference (typedoc), worked examples (shipped with the package)
├── Dockerfile           Reproducible build image
└── dist/                Generated: module.{wasm,js}, index.{js,d.ts}, features.json,
                         build-metadata.json
```

## Optional features

- **Worker pool** (`WorkerPool`): offload crypto to Web Workers via Comlink.
  Re-exported from the main entry — see `docs/examples/worker-pool.ts` for a
  runnable example. Requires a bundler that understands the
  `new Worker(new URL("./worker.js", import.meta.url))` pattern (Vite,
  webpack 5+).
- **Async (JSPI) variant**: `dist/module-async.{js,wasm}` is built with
  `scripts/build.sh --async`. Supports `async` password providers and
  awaiting inside streaming callbacks. Excluded from the npm tarball by
  default (~10 MB); install from source or wait for a dedicated
  `@rnpgp/rnp-async` package. The typed `AsyncFfi` wrapper in the default
  build returns Promises and serializes FFI access but does not suspend a
  running librnp call.
- **Post-quantum variant**: `scripts/build.sh --variant pqc` adds the
  ML-KEM, ML-DSA and SLH-DSA modules and builds librnp with `ENABLE_PQC=ON`,
  emitted as `dist/module-pqc.{js,wasm}`. See "Post-quantum cryptography"
  above and `variants.json`.

## Release flow

Releases publish to npm from `.github/workflows/release.yml`. Three paths:

1. **Changesets** — merge a changeset to `main`; the changesets job opens a
   Version Packages PR. Merging that PR publishes with `changeset publish`.
2. **Tag push** — `git tag v0.1.2 && git push origin v0.1.2`
3. **Actions UI** — https://github.com/rnpgp/rnp-wasm/actions/workflows/release.yml →
   Run workflow → enter version. The workflow bumps `package.json`, publishes,
   and pushes the tag.

Every path builds the prebuilt WASM artifacts first with the reusable build
job (the changesets path builds on `main` and hands `dist/` to the publish
job). The npm tarball ships:

- `dist/module.wasm` + `dist/module.js` (prebuilt default variant) and the
  compiled TypeScript entry points and declarations;
- `dist/build-metadata.json` — reproducible build metadata: librnp version
  and commit compiled into the module, Dockerfile toolchain pins (Emscripten,
  Botan, json-c, zlib, bzip2), variant feature flags, and size + SHA-256 of
  every emitted artifact;
- `docs/examples/` — worked TypeScript examples, including
  `streaming-and-async.ts`.

`scripts/package.sh` emits the metadata; `scripts/verify-build-metadata.mjs`
is run in the build job, before publish, and from `prepublishOnly` to reject
a tarball whose artifact hashes or metadata do not match. The `pqc` and
`async` variant modules are excluded from the default tarball.

Both paths run lint + typecheck before publishing, then create a GitHub
Release with auto-generated notes.

## License

BSD-2-Clause. The compiled WASM bundles derive from rnp, Botan, zlib, and
bzip2 — see [LICENSE](LICENSE) for full notices.

## Contributing

See [`AGENTS.md`](AGENTS.md) for the seven architectural invariants and
[`CONTRIBUTING.md`](CONTRIBUTING.md) for the contributor guide. All changes
go through PRs — never commit directly to `main`.
