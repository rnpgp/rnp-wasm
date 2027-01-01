/**
 * ts/index.ts
 * Public entry point. Re-exports the public surface.
 */

export { initRnp, Rnp } from "./rnp.js";
export { Ffi } from "./ffi.js";
export { Keyring } from "./keyring.js";
export type { KeyFormat, KeyIdentifierType, IdentifierItemType, ImportResult } from "./keyring.js";
export { Key, KeyExportFlags } from "./key.js";
export type {
  KeyExportOptions, KeyRevocationOptions, AddUidOptions, RevocationReasonCode,
} from "./key.js";
export { Uid } from "./uid.js";
export { Signature } from "./signature.js";
export { Input, Output } from "./io.js";
export type { AnyInput, AnyOutput } from "./io.js";
export { PacketDump } from "./dump.js";
export { IdentifierIterator } from "./identifier-iterator.js";
export { StreamInput, StreamOutput } from "./streams.js";
export type { SyncReader, SyncWriter } from "./streams.js";
export {
  signStream,
  verifyStream,
  encryptStream,
  decryptStream,
} from "./streaming.js";
export type {
  ChunkReader,
  ChunkSink,
  ChunkSource,
  ChunkStats,
  DecryptStreamOptions,
  DecryptStreamResult,
  EncryptStreamOptions,
  EncryptStreamResult,
  MessageInput,
  SignStreamOptions,
  SignStreamResult,
  StreamBytesResult,
  StreamCompression,
  StreamPassword,
  StreamSigner,
  StreamStats,
  StreamingOptions,
  VerifyStreamOptions,
  VerifyStreamResult,
  VerifyStreamStats,
} from "./streaming.js";
export { AsyncFfi } from "./async.js";
export {
  assertRnpSuccess,
  RnpError,
  RnpKeyNotFoundError,
  RnpBadPasswordError,
  RnpSignatureInvalidError,
  RnpStreamError,
} from "./errors.js";
export type { RnpErrorCode, StreamStage } from "./errors.js";

export { SignOperation } from "./operations/sign.js";
export type { SignMode, SignatureConfig } from "./operations/sign.js";
export { VerifyOperation } from "./operations/verify.js";
export type { VerifyResult, VerifiedSignature } from "./operations/verify.js";
export { EncryptOperation } from "./operations/encrypt.js";
export type { PasswordEncryptionOptions } from "./operations/encrypt.js";
export { decrypt } from "./operations/decrypt.js";
export { GenerateOperation } from "./operations/generate.js";
export type { GenerateOptions } from "./operations/generate.js";

// Worker pool (ts/worker.ts, ts/pool.ts) is intentionally NOT re-exported
// from the main entry. It depends on `comlink`, which is a bare-specifier
// import that browsers cannot resolve without a bundler. Re-exporting it
// here would transitively pull comlink into every browser bundle of
// @rnpgp/rnp, breaking bare <script type="module"> consumers.
//
// Browser users who want the worker pool should bundle their app (Vite,
// webpack) and import directly from "@rnpgp/rnp/dist/pool.js", or wait for
// a future dedicated @rnpgp/rnp-pool package.

export {
  PublicKeyAlgorithms,
  SymmetricAlgorithms,
  HashAlgorithms,
  CompressionAlgorithms,
  AeadAlgorithms,
  Curves,
} from "./registry/algorithm.js";
export {
  PQC_PUBLIC_KEY_ALGORITHM_NAMES,
  PQC_SIGNATURE_ALGORITHM_NAMES,
  PQC_ENCRYPTION_ALGORITHM_NAMES,
  PQC_PUBLIC_KEY_ALGORITHM_CODE_POINTS,
  PQC_RFC9980_ALGORITHM_NAMES,
  PQC_NIST_BP_COMP_DRAFT_ALGORITHM_NAMES,
} from "./registry/algorithm.js";
export type { PqcPublicKeyAlgorithmName } from "./registry/algorithm.js";
export { FeatureTypes } from "./registry/feature.js";

export { SecurityFlags, SecurityLevel, SecurityUsageFlags } from "./security.js";
export type {
  SecurityRule,
  SecurityRuleOptions,
  SecurityRuleQueryOptions,
  SecurityRuleRemoveOptions,
  SecurityRuleState,
  SecurityUsage,
} from "./security.js";

// The pqc variant helpers (initRnpPqc, isPqcBuild, pqcSupportedAlgorithms) live
// in the "@rnpgp/rnp/pqc" subpath, emitted from ts/pqc.ts. Keeping them out of
// this entry means the default bundle never references dist/module-pqc.js.
export type { InitOptions, ModuleVariant } from "./wasm-module.js";

export type { PasswordProvider, PasswordContext } from "./providers/password.js";
export type { KeyProvider, KeyLookupContext } from "./providers/key.js";

export * from "./bytes.js";
