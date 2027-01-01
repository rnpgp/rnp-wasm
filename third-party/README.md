# third-party/

Vendored upstream sources used by the rnp-wasm build.

## `rnp/` (git submodule)

- **Source:** https://github.com/rnpgp/rnp
- **Pinned at:** `v0.19.0-rc.2` (commit `3932ce84`), the librnp 0.19.0
  pre-release. It carries the post-quantum composites with the code points of
  RFC 9980 and `draft-ietf-openpgp-nist-bp-comp`, the RFC 9580 crypto-refresh,
  the version 6 signature salt fix, the armor trailer fix, and the Ed448
  signature parsing / X448 encryption material fixes (#2648, #2649) needed to
  load and use version 6 Ed448/X448 keys. Move to the `v0.19.0` tag once it
  exists: `git -C third-party/rnp checkout v0.19.0 &&
  git add third-party/rnp`.
- **License:** BSD-2-Clause (see `rnp/LICENSE.md` after checkout)

### Initialize

```sh
git submodule update --init --recursive
```

### Bump

```sh
# Create a branch first; never commit to main.
git checkout -b bump-rnp-v<NEW>
cd third-party/rnp
git fetch origin
git checkout v<NEW>
cd ../..
git add third-party/rnp
# Rebuild (scripts/build.sh) and run tests before committing.
```

### Patch policy

Patches are a **last resort**. If rnp needs a fix to build under Emscripten:

1. File an upstream issue or PR first.
2. Add the patch as `third-party/patches/<NN>-<short-description>.patch`.
3. Document the upstream issue URL in the patch header.
4. `scripts/build-rnp.sh` applies patches found in that directory, but only
   when it builds the pinned submodule commit. With `RNP_REF` set (the weekly
   upstream probe) the patch queue is skipped, because a patch written against
   the pinned commit is meaningless against another ref, and a rejected patch
   used to abort the probe before rnp was even configured.

Currently no patches are applied.
