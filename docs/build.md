# Build guide

## Prerequisites

- Docker 24+ (recommended; toolchain is pinned via `Dockerfile`).
- Or, locally: Emscripten 3.1.74, CMake 3.28+, Ninja, Python 3.10+.

## Quick start

```sh
git clone --recurse-submodules <repo-url> rnp-wasm
cd rnp-wasm

# Full build (Docker path)
scripts/build.sh --docker
```

Output: `dist/module.wasm`, `dist/module.mjs`, `dist/module.js`, `dist/*.d.ts`.

## What the build does

1. **`scripts/build-deps.sh`** — Builds Botan 3.14.1 under Emscripten with an explicit module list, plus the post-quantum modules for the `pqc` variant. Pulls zlib and bzip2 via `embuilder`. Outputs to `/opt/rnp-wasm/deps/`.
2. **`scripts/build-rnp.sh`** — Builds rnp (`third-party/rnp`) as a static library with `BUILD_SHARED_LIBS=OFF`, `BUILD_TESTING=OFF`, `CRYPTO_BACKEND=botan`, `ENABLE_CRYPTO_REFRESH=ON`, and `ENABLE_PQC=ON` for the `pqc` variant. The default variant passes `ENABLE_PQC=OFF` explicitly: librnp 0.19.0 defaults it to `Auto`, and its Botan module list is additive, so `Auto` would enable post-quantum algorithms in the default build too. Outputs `librnp.a`.
3. **`scripts/build-bindings.sh`** — Compiles `src/cpp/*.cpp` and links with `librnp.a + libbotan-3.a + zlib + bzip2` into a single `.wasm` + `.js` loader.
4. **`scripts/package.sh`** — Emits TypeScript declarations via `tsc`, copies LICENSE/README, and writes reproducible build metadata.
5. **`scripts/build-metadata.mjs`** — Emits `dist/build-metadata[-<variant>].json` describing the prebuilt artifact:
   - package name/version and build variant;
   - the librnp version, full version string and commit compiled into the module, read from the instantiated module itself (`rnpVersionStringFull()`) so it cannot drift from the binary;
   - toolchain pins from the `Dockerfile` (`EMSDK_VERSION`, `BOTAN_VERSION`, `JSONC_VERSION`, `ZLIB_VERSION`, `BZIP2_VERSION`) and the Emscripten version reported by `emcc`;
   - librnp cache flags from `variants.json` (`ENABLE_CRYPTO_REFRESH`, `ENABLE_PQC`);
   - size and SHA-256 of every emitted artifact (`module*.wasm`, `module*.js`, `features*.json`).

   The metadata is deterministic (no timestamps or host paths); rebuilds with
   the same inputs can be compared by hashing the artifact and diffing this
   file. `scripts/verify-build-metadata.mjs [variant]` re-checks the recorded
   sizes and hashes against `dist/`; the build job, the release jobs, and
   `prepublishOnly` run it before anything is published. The npm tarball
   ships `dist/module.wasm`, `dist/module.js`, `dist/build-metadata.json` and
   the examples in `docs/examples/`.

Pass `BUILD_JOBS=<n>` to cap the parallelism of every compile step, which matters on a shared machine.

## Local (non-Docker) build

Requires Emscripten activated (`emsdk_env.sh` sourced). Replace `--docker` with the equivalent env vars:

```sh
export DEPS_PREFIX=$PWD/build/deps
export DEPS_SRC=$PWD/build/src
export DEPS_BUILD=$PWD/build
scripts/build.sh
```

## Variants

```sh
scripts/build.sh --variant pqc        # ML-KEM / ML-DSA / SLH-DSA
scripts/build.sh --variant brainpool  # Brainpool curves
scripts/build.sh --variant sm         # SM2 / SM3 / SM4
```

Outputs to `dist/module-<variant>.{js,wasm}`. The default variant is `default`
and has no suffix. Both variants can live in one `dist/`, so `npm test` picks
the module with `RNPWASM_VARIANT`:

```sh
RNPWASM_VARIANT=pqc npm test          # runs the suite against dist/module-pqc.*
```

The post-quantum tests in `test/node/pqc.test.ts` run only there, and the
default build asserts that none of the post-quantum names resolve.

## Upstream probe (track rnp main)

```sh
scripts/build.sh --rnp-ref origin/main
```

The submodule pointer is not modified; the probe is in-memory only, and the
patch queue under `third-party/patches/` is skipped for the same reason.

## Cleaning

```sh
scripts/clean.sh        # wipes dist/ build/ — preserves third-party/rnp
```

## Inspecting the image

```sh
scripts/dev-shell.sh    # drops into the container with the repo mounted
```
