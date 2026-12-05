# third-party/

Vendored upstream sources used by the rnp-wasm build.

## `rnp/` (git submodule)

- **Source:** https://github.com/rnpgp/rnp
- **Pinned at:** `db6ec5ae32de2de551dfb512f8c18e4d5eb7603e` (rnp `main`, which
  carries the librnp 0.19.0 work: the post-quantum composites with the IETF
  draft code points, the RFC 9580 crypto-refresh and the version 6 signature
  salt fix). Move to the `v0.19.0` tag once it exists.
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
