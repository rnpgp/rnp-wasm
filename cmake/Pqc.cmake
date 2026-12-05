# cmake/Pqc.cmake
# Post-quantum variant configuration. See TODO 40.
#
# When RNPWASM_VARIANT=pqc, the rnp build is configured with ENABLE_PQC=ON and
# ENABLE_CRYPTO_REFRESH=ON, and the Botan build gets the post-quantum modules
# added to its BOTAN_MODULES list.
#
# Documentation only — the actual variant switch happens in:
#   - cmake/Variants.cmake (rnp cache vars per variant)
#   - scripts/build-deps.sh (BOTAN_MODULES per variant)
#   - scripts/build-rnp.sh (the -DENABLE_* switches)
#
# librnp gates the composites as follows (pubkey_alg_map in rnp src/lib/rnp.cpp):
#   ENABLE_PQC                              -> ML-KEM-768+X25519
#   ENABLE_PQC && ENABLE_CRYPTO_REFRESH     -> all the other composites
# so a pqc build without the crypto-refresh ends up with a single composite.
#
# PQC algorithm names in the TS layer live in ts/registry/algorithm.ts
# (PQC_PUBLIC_KEY_ALGORITHM_NAMES) and are registered unconditionally: the
# registry maps names, and rnp.supportsFeature("asymmetric", name) reports what
# the loaded module can do. ts/pqc.ts exposes isPqcBuild() and
# pqcSupportedAlgorithms() on top of that, and test/node/pqc.test.ts exercises
# key generation, sign/verify, encrypt/decrypt and version 6 import/export with
# them.
#
# When upgrading Botan or rnp, also bump:
#   - Dockerfile BOTAN_VERSION and BOTAN_VERSION in scripts/build-deps.sh
#   - cmake/Variants.cmake VARIANT_pqc_botan list
#   - BOTAN_MODULES_PQC in scripts/build-deps.sh
