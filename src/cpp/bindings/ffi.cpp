// src/cpp/bindings/ffi.cpp
// FfiHandle method implementations + Embind registration.

#include "ffi.hpp"

#include <emscripten/bind.h>
#include <rnp/rnp.h>
#include <rnp/rnp_err.h>

#include <cstdint>
#include <cstdio>
#include <memory>
#include <string>

namespace rnpwasm {

std::unique_ptr<FfiHandle> FfiHandle::create(const std::string& pub_format,
                                             const std::string& sec_format) {
  rnp_ffi_t ffi = nullptr;
  check(rnp_ffi_create(&ffi, pub_format.c_str(), sec_format.c_str()), "rnp_ffi_create");
  return std::make_unique<FfiHandle>(ffi);
}

void FfiHandle::set_password_provider(emscripten::val callback) {
  PasswordFn fn = [cb = std::move(callback)](
      const std::string& key_fprint,
      const std::string& pgp_context) -> std::string {
    emscripten::val rv = cb(key_fprint, pgp_context);
    if (rv.isUndefined() || rv.isNull()) return "";
    return rv.as<std::string>();
  };
  ProviderRegistry::instance().set_password(
      reinterpret_cast<uintptr_t>(ffi_), std::move(fn));
  check(rnp_ffi_set_pass_provider(ffi_, rnpwasm_password_trampoline, ffi_),
        "rnp_ffi_set_pass_provider");
}

void FfiHandle::set_key_provider(emscripten::val callback) {
  (void)callback;
  KeyProviderFn noop;
  ProviderRegistry::instance().set_key_provider(
      reinterpret_cast<uintptr_t>(ffi_), std::move(noop));
  check(rnp_ffi_set_key_provider(ffi_, rnpwasm_key_provider_trampoline, ffi_),
        "rnp_ffi_set_key_provider");
}

// ---- Security profile ----

static std::string json_escape(const std::string& s) {
  std::string out;
  out.reserve(s.size());
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[7];
          std::snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out += static_cast<char>(c);
        }
    }
  }
  return out;
}

uint32_t FfiHandle::security_rule_count() const {
  size_t count = 0;
  check(rnp_get_security_rule_count(ffi_, &count), "rnp_get_security_rule_count");
  return static_cast<uint32_t>(count);
}

std::string FfiHandle::security_rule_at(uint32_t index) const {
  char*        type = nullptr;
  char*        name = nullptr;
  uint32_t     level = 0;
  uint64_t     from = 0;
  uint32_t     flags = 0;
  rnp_result_t ret = rnp_get_security_rule_at(
      ffi_, index, &type, &name, &level, &from, &flags);
  std::string type_s(type ? type : "");
  std::string name_s(name ? name : "");
  rnp_buffer_destroy(type);
  rnp_buffer_destroy(name);
  check(ret, "rnp_get_security_rule_at");
  return "{\"type\":\"" + json_escape(type_s) + "\",\"name\":\"" +
         json_escape(name_s) + "\",\"level\":" + std::to_string(level) +
         ",\"from\":" + std::to_string(from) +
         ",\"flags\":" + std::to_string(flags) + "}";
}

std::string FfiHandle::get_security_rule(const std::string& type,
                                         const std::string& name,
                                         double             time,
                                         uint32_t           usage) const {
  uint32_t flags = usage;
  uint64_t from = 0;
  uint32_t level = 0;
  check(rnp_get_security_rule(ffi_, type.c_str(), name.c_str(),
                              static_cast<uint64_t>(time), &flags, &from, &level),
        "rnp_get_security_rule");
  return "{\"flags\":" + std::to_string(flags) + ",\"from\":" +
         std::to_string(from) + ",\"level\":" + std::to_string(level) + "}";
}

void FfiHandle::add_security_rule(const std::string& type,
                                  const std::string& name,
                                  uint32_t           flags,
                                  double             from,
                                  uint32_t           level) {
  check(rnp_add_security_rule(ffi_, type.c_str(), name.c_str(), flags,
                              static_cast<uint64_t>(from), level),
        "rnp_add_security_rule");
}

uint32_t FfiHandle::remove_security_rule(const std::string& type,
                                         const std::string& name,
                                         uint32_t           level,
                                         uint32_t           flags,
                                         double             from) {
  size_t removed = 0;
  check(rnp_remove_security_rule(ffi_, type.empty() ? nullptr : type.c_str(),
                                 name.empty() ? nullptr : name.c_str(), level,
                                 flags, static_cast<uint64_t>(from), &removed),
        "rnp_remove_security_rule");
  return static_cast<uint32_t>(removed);
}

bool FfiHandle::is_fips_mode_enabled() const {
  size_t enabled = 0;
  check(rnp_is_fips_mode_enabled(ffi_, &enabled), "rnp_is_fips_mode_enabled");
  return enabled != 0;
}

// ---- Free functions ----

static std::string version_string() { return rnp_version_string(); }
static std::string version_string_full() { return rnp_version_string_full(); }
static uint32_t version_value() { return rnp_version(); }
// Embind doesn't auto-bind uint64_t in all configurations; timestamps fit
// comfortably in double precision (2^53 >> any plausible Unix time).
static double version_commit_timestamp() { return static_cast<double>(rnp_version_commit_timestamp()); }

// Translate caller-friendly slug ("symmetric", "hash", ...) to rnp's
// RNP_FEATURE_* string constant. rnp_supported_features returns
// RNP_ERROR_BAD_PARAMETERS for anything else.
static const char* feature_slug_to_rnp_type(const std::string& slug) {
  if (slug == "symmetric")                return RNP_FEATURE_SYMM_ALG;
  if (slug == "aead")                     return RNP_FEATURE_AEAD_ALG;
  if (slug == "hash")                     return RNP_FEATURE_HASH_ALG;
  if (slug == "compression")              return RNP_FEATURE_COMP_ALG;
  if (slug == "asymmetric" || slug == "pk") return RNP_FEATURE_PK_ALG;
  if (slug == "curve")                    return RNP_FEATURE_CURVE;
  return nullptr;
}

static bool supports_feature(const std::string& type, const std::string& name) {
  const char* rnp_type = feature_slug_to_rnp_type(type);
  if (!rnp_type) {
    emscripten::val::global("Error").new_(std::string("unknown feature type: ") + type).throw_();
  }
  bool out = false;
  check(rnp_supports_feature(rnp_type, name.c_str(), &out), "rnp_supports_feature");
  return out;
}

static std::string supported_features(const std::string& type) {
  const char* rnp_type = feature_slug_to_rnp_type(type);
  if (!rnp_type) {
    emscripten::val::global("Error").new_(std::string("unknown feature type: ") + type).throw_();
  }
  char* result = nullptr;
  check(rnp_supported_features(rnp_type, &result), "rnp_supported_features");
  std::string s(result ? result : "");
  rnp_buffer_destroy(result);
  return s;
}

static uint32_t calculate_iterations(const std::string& hash, uint64_t msec) {
  size_t iters = 0;
  check(rnp_calculate_iterations(hash.c_str(), msec, &iters), "rnp_calculate_iterations");
  if (iters > UINT32_MAX) return UINT32_MAX;
  return static_cast<uint32_t>(iters);
}

}  // namespace rnpwasm

EMSCRIPTEN_BINDINGS(rnpwasm_ffi) {
  using namespace rnpwasm;
  using namespace emscripten;

  class_<FfiHandle>("RnpFfiHandle")
    .class_function("create", &FfiHandle::create, allow_raw_pointers())
    .function("setPasswordProvider", &FfiHandle::set_password_provider)
    .function("setKeyProvider",     &FfiHandle::set_key_provider)
    .function("setTimestamp",       &FfiHandle::set_timestamp)
    .function("securityRuleCount",  &FfiHandle::security_rule_count)
    .function("securityRuleAt",     &FfiHandle::security_rule_at)
    .function("getSecurityRule",    &FfiHandle::get_security_rule)
    .function("addSecurityRule",    &FfiHandle::add_security_rule)
    .function("removeSecurityRule", &FfiHandle::remove_security_rule)
    .function("isFipsModeEnabled",  &FfiHandle::is_fips_mode_enabled)
    .function("_id",                &FfiHandle::id)
    .function("_destroy",           &FfiHandle::reset)
    ;

  function("rnpVersionString",           &version_string);
  function("rnpVersionStringFull",       &version_string_full);
  function("rnpVersion",                 &version_value);
  function("rnpVersionCommitTimestamp",  &version_commit_timestamp);
  function("rnpSupportsFeature",         &supports_feature);
  function("rnpSupportedFeatures",       &supported_features);
  function("rnpCalculateIterations",     &calculate_iterations);
}
