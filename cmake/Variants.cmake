# cmake/Variants.cmake
# Central definition of build variants (TODO 43). Each variant is a struct:
#   name: lowercase identifier
#   rnp_cache_vars: KEY=VALUE pairs passed to rnp's CMake
#   botan_extra_modules: appended to BOTAN_MODULES_DEFAULT in build-deps.sh
#
# The values here must stay in step with variants.json and with the switches in
# scripts/build-rnp.sh / scripts/build-deps.sh, which are what actually runs.
# ENABLE_CRYPTO_REFRESH is ON for every variant (see scripts/build-rnp.sh): the
# pqc composites past ML-KEM-768+X25519 need it as well as ENABLE_PQC.

set(RNPWASM_VARIANTS
  default
  pqc
  brainpool
  sm
)

# librnp 0.19.0 defaults ENABLE_PQC to Auto, and Botan's module list is
# additive, so every non-pqc variant has to pass OFF explicitly or it would
# pick up the post-quantum composites halfway.
set(VARIANT_default_rnp "ENABLE_PQC=OFF;ENABLE_CRYPTO_REFRESH=ON")
set(VARIANT_default_botan "")

# librnp resolves ENABLE_PQC against the Botan features ML_KEM, ML_DSA,
# SLH_DSA_WITH_SHA2 and SLH_DSA_WITH_SHAKE, and aborts the configure when one is
# missing. Note that Botan has no "slh_dsa" module, only the two hash-specific
# ones, and that "kyber"/"dilithium" are the retired round-3 names.
set(VARIANT_pqc_rnp "ENABLE_PQC=ON;ENABLE_CRYPTO_REFRESH=ON")
set(VARIANT_pqc_botan "ml_kem ml_dsa slh_dsa_sha2 slh_dsa_shake")

set(VARIANT_brainpool_rnp "ENABLE_PQC=OFF;ENABLE_BRAINPOOL=ON;ENABLE_CRYPTO_REFRESH=ON")
set(VARIANT_brainpool_botan "brainpool")

set(VARIANT_sm_rnp "ENABLE_PQC=OFF;ENABLE_SM2=ON;ENABLE_CRYPTO_REFRESH=ON")
set(VARIANT_sm_botan "")  # SM modules already in default set

# Reject unknown variant names early.
if(NOT RNPWASM_VARIANT IN_LIST RNPWASM_VARIANTS)
  message(FATAL_ERROR "Unknown variant: ${RNPWASM_VARIANT}. Pick from: ${RNPWASM_VARIANTS}")
endif()
