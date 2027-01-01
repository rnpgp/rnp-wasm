/**
 * ts/streaming.ts
 * Incremental streaming message operations.
 *
 * librnp reads messages through synchronous reader callbacks and writes
 * results through synchronous writer callbacks (see `ts/streams.ts`). This
 * module adds a chunk-oriented incremental layer over those callbacks:
 *
 *  - a {@link ChunkSource} (bytes, a synchronous iterable of `Uint8Array`
 *    chunks, or a pull-style {@link ChunkReader}) is pulled one chunk at a
 *    time as librnp asks for input, so the whole message never has to be
 *    buffered in memory;
 *  - a {@link ChunkSink} receives output chunks as librnp produces them;
 *  - {@link signStream}, {@link verifyStream}, {@link encryptStream} and
 *    {@link decryptStream} configure and execute the real librnp operations.
 *
 * Memory use is bounded by the largest source chunk, librnp's internal
 * stream buffers, and the sink's own behaviour. When no `output` sink is
 * given, an operation collects its output into `bytes` / `plaintext` for
 * convenience; pass a sink to keep the result out of memory.
 *
 * All librnp work runs synchronously inside these functions. The Promise
 * based surface lives in `ts/async.ts`; awaiting inside a callback (true
 * WHATWG stream backpressure) needs the JSPI build variant.
 *
 * @example
 * ```ts
 * import { signStream } from "@rnpgp/rnp";
 *
 * function* chunks(bytes: Uint8Array, size = 16 * 1024) {
 *   for (let off = 0; off < bytes.length; off += size) {
 *     yield bytes.subarray(off, off + size);
 *   }
 * }
 *
 * const { stats } = signStream(ffi, {
 *   input: chunks(message),
 *   signers: [{ key: signer, options: { hash: "SHA-256" } }],
 *   output: (chunk) => { response.write(chunk); }, // chunk is a transient view
 * });
 * console.log(stats.input.bytes, "bytes in,", stats.output.bytes, "bytes out");
 * ```
 */

import type { Ffi } from "./ffi.js";
import { Key } from "./key.js";
import { RnpError, RnpStreamError, type RnpErrorCode } from "./errors.js";
import {
  StreamInput,
  StreamOutput,
  type SyncReader,
  type SyncWriter,
} from "./streams.js";
import {
  SignOperation,
  type SignMode,
  type SignatureConfig,
} from "./operations/sign.js";
import {
  VerifyOperation,
  type VerifiedSignature,
} from "./operations/verify.js";
import {
  EncryptOperation,
  type PasswordEncryptionOptions,
} from "./operations/encrypt.js";
import { decrypt } from "./operations/decrypt.js";

/**
 * Pull-style chunk source. `read()` returns the next chunk or `null` at end
 * of input.
 *
 * @example
 * ```ts
 * let offset = 0;
 * const reader: ChunkReader = {
 *   read() {
 *     if (offset >= bytes.length) return null;
 *     const chunk = bytes.subarray(offset, offset + 4096);
 *     offset += chunk.length;
 *     return chunk;
 *   },
 * };
 * ```
 */
export interface ChunkReader {
  /** Return the next chunk, or `null` at end of input. */
  read(): Uint8Array | null;
}

/**
 * A lazy source of byte chunks: a synchronous iterable (arrays, generators,
 * ...) or a pull-style {@link ChunkReader}. Empty chunks are skipped.
 *
 * A single `Uint8Array` passed where a `MessageInput` is expected is treated
 * as one chunk.
 */
export type ChunkSource = Iterable<Uint8Array> | ChunkReader;

/**
 * Message input for streaming operations: bytes, or a lazy chunk source.
 */
export type MessageInput = Uint8Array | ChunkSource;

/**
 * Receives output chunks as librnp produces them.
 *
 * The `chunk` view points into the WASM heap and is only valid for the
 * duration of the call — copy it (`chunk.slice()`) if you need to keep it.
 *
 * Return `false` to abort the operation (surfaces as an
 * {@link RnpStreamError} with code `RNP_ERROR_CANCELLED`), or throw to fail
 * it (surfaces as an {@link RnpStreamError} with code `RNP_ERROR_WRITE` and
 * `cause` set to the thrown value).
 */
export type ChunkSink = (chunk: Uint8Array, index: number) => boolean | void;

/** Chunk and byte counters for one direction of a stream. */
export interface ChunkStats {
  /** Number of non-empty chunks transferred. */
  readonly chunks: number;
  /** Total bytes transferred. */
  readonly bytes: number;
}

/** Counters reported by every streaming operation. */
export interface StreamStats {
  readonly input: ChunkStats;
  readonly output: ChunkStats;
}

/** {@link StreamStats} plus detached-signature counters for verification. */
export interface VerifyStreamStats extends StreamStats {
  /** Detached signature input counters (present only when `signature` was given). */
  readonly signature?: ChunkStats;
}

/** Result of a streaming operation whose product is bytes. */
export interface StreamBytesResult {
  /**
   * Output bytes when no `output` sink was supplied; `undefined` when the
   * output was streamed to a sink.
   */
  readonly bytes?: Uint8Array;
  /** Per-stream chunk and byte counters. */
  readonly stats: StreamStats;
}

/** Result of {@link signStream}. */
export type SignStreamResult = StreamBytesResult;
/** Result of {@link encryptStream}. */
export type EncryptStreamResult = StreamBytesResult;
/** Result of {@link decryptStream}. */
export type DecryptStreamResult = StreamBytesResult;

/** Result of {@link verifyStream}. */
export interface VerifyStreamResult {
  /** Signatures found in the message (or in the detached signature). */
  readonly signatures: readonly VerifiedSignature[];
  /**
   * Verified plaintext for inline verification when no `output` sink was
   * supplied; `undefined` for detached verification or when a sink was used.
   */
  readonly plaintext?: Uint8Array;
  /** Per-stream counters, including detached-signature stats when present. */
  readonly stats: VerifyStreamStats;
}

/** Options shared by all streaming message operations. */
export interface StreamingOptions {
  /**
   * Abort before work starts or at the next chunk boundary. An aborted
   * operation throws an {@link RnpError} with code `RNP_ERROR_CANCELLED`
   * (preserving `signal.reason` as `cause`).
   */
  readonly signal?: AbortSignal;
}

/** Compression algorithm name and level for streaming operations. */
export interface StreamCompression {
  /** Algorithm name accepted by the compression registry (e.g. `"ZLIB"`). */
  readonly algorithm: string;
  /** Compression level (rnp's default is 6). */
  readonly level: number;
}

/** One signer for {@link signStream}. */
export interface StreamSigner {
  /** Unlocked secret key to sign with. */
  readonly key: Key;
  /** Per-signature hash, creation time and expiration. */
  readonly options?: SignatureConfig;
}

/** One password recipient for {@link encryptStream}. */
export interface StreamPassword {
  readonly password: string;
  /** S2K hash, cipher and iteration count overrides. */
  readonly options?: PasswordEncryptionOptions;
}

/** Options for {@link signStream}. */
export interface SignStreamOptions extends StreamingOptions {
  /** Message bytes or lazy chunk source. */
  readonly input: MessageInput;
  /** One or more signers. At least one is required. */
  readonly signers: readonly StreamSigner[];
  /** Chunk sink for signed output. When omitted, output is collected in `bytes`. */
  readonly output?: ChunkSink;
  /** Signature mode. Default: `"binary"`. */
  readonly mode?: SignMode;
  /** ASCII-armor the signed output. */
  readonly armor?: boolean;
  /** Default hash for signatures that do not set their own. */
  readonly hash?: string;
  /** Compression for the output. */
  readonly compression?: StreamCompression;
  /** Creation time for the signature. */
  readonly creationTime?: Date;
  /** Signature expiration in seconds. */
  readonly expirationSeconds?: number;
  /** Literal data file name metadata. */
  readonly fileName?: string;
  /** Literal data modification time metadata. */
  readonly fileMtime?: Date;
  /**
   * Escape hatch applied after the options above, before `execute()`.
   * Exceptions thrown here propagate unchanged and the operation is cleaned up.
   */
  readonly configure?: (op: SignOperation) => void;
}

/** Options for {@link verifyStream}. */
export interface VerifyStreamOptions extends StreamingOptions {
  /**
   * Signed message chunks (inline verification), or the message chunks when
   * `signature` is supplied (detached verification).
   */
  readonly input: MessageInput;
  /**
   * Detached signature chunks. When present, `input` is verified as the
   * message against this signature; plaintext is not emitted, so `output`
   * must be omitted.
   */
  readonly signature?: MessageInput;
  /**
   * Chunk sink for verified plaintext (inline verification only). When
   * omitted, plaintext is collected in `plaintext`.
   */
  readonly output?: ChunkSink;
}

/** Options for {@link encryptStream}. */
export interface EncryptStreamOptions extends StreamingOptions {
  /** Plaintext bytes or lazy chunk source. */
  readonly input: MessageInput;
  /** Chunk sink for ciphertext. When omitted, output is collected in `bytes`. */
  readonly output?: ChunkSink;
  /** Public-key recipients. */
  readonly recipients?: readonly Key[];
  /** Password recipients. */
  readonly passwords?: readonly StreamPassword[];
  /** ASCII-armor the ciphertext. */
  readonly armor?: boolean;
  /** Symmetric cipher name. */
  readonly cipher?: string;
  /** Hash algorithm for S2K and integrity protection. */
  readonly hash?: string;
  /** Compression for the encrypted payload. */
  readonly compression?: StreamCompression;
  /** AEAD mode name (e.g. `"OCB"`, `"GCM"`). */
  readonly aead?: string;
  /** Literal data file name metadata. */
  readonly fileName?: string;
  /** Literal data modification time metadata. */
  readonly fileMtime?: Date;
  /** Escape hatch applied after the options above, before `execute()`. */
  readonly configure?: (op: EncryptOperation) => void;
}

/** Options for {@link decryptStream}. */
export interface DecryptStreamOptions extends StreamingOptions {
  /** Ciphertext bytes or lazy chunk source. */
  readonly input: MessageInput;
  /** Chunk sink for plaintext. When omitted, output is collected in `bytes`. */
  readonly output?: ChunkSink;
}

// ---- internal stream plumbing -------------------------------------------

interface MutableChunkStats {
  chunks: number;
  bytes: number;
}

interface MutableStreamStats {
  input: MutableChunkStats;
  output: MutableChunkStats;
}

interface StreamFailure {
  failed: boolean;
  stage?: "read" | "write";
  error?: unknown;
}

function emptyStreamStats(): MutableStreamStats {
  return { input: { chunks: 0, bytes: 0 }, output: { chunks: 0, bytes: 0 } };
}

function copyChunkStats(stats: MutableChunkStats): ChunkStats {
  return { chunks: stats.chunks, bytes: stats.bytes };
}

function copyStreamStats(stats: MutableStreamStats): StreamStats {
  return { input: copyChunkStats(stats.input), output: copyChunkStats(stats.output) };
}

function newFailure(): StreamFailure {
  return { failed: false };
}

function assertOptions(options: unknown, label: string): void {
  if (options === null || typeof options !== "object") {
    throw new RnpError(`${label}: options must be an object`, "RNP_ERROR_BAD_PARAMETERS");
  }
}

function throwIfAborted(signal: AbortSignal | undefined, label: string): void {
  if (!signal?.aborted) return;
  const reason: unknown = signal.reason;
  throw new RnpError(
    `${label} aborted`,
    "RNP_ERROR_CANCELLED",
    reason !== undefined ? { cause: reason } : undefined,
  );
}

function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return "Array";
  return typeof value;
}

function validateChunk(value: unknown, label: string): Uint8Array {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError(
      `rnp-wasm: ${label} chunk must be a Uint8Array, got ${describeValue(value)}`,
    );
  }
  return value;
}

function invalidSource(label: string, source: unknown): RnpError {
  return new RnpError(
    `${label}: input must be a Uint8Array, a synchronous iterable of ` +
      `Uint8Array chunks, or a ChunkReader with read() (got ${describeValue(source)})`,
    "RNP_ERROR_BAD_PARAMETERS",
  );
}

/**
 * Opens a MessageInput as a lazy pull function. Nothing is read until the
 * returned function is called, which is what keeps memory bounded.
 */
function openSource(source: MessageInput, label: string): () => Uint8Array | null {
  if (source instanceof Uint8Array) {
    let consumed = false;
    return () => {
      if (consumed) return null;
      consumed = true;
      return source;
    };
  }
  if (source === null || typeof source !== "object") {
    throw invalidSource(label, source);
  }
  const candidate = source as unknown as Record<PropertyKey, unknown>;
  if (
    typeof candidate[Symbol.asyncIterator] === "function" &&
    typeof candidate[Symbol.iterator] !== "function"
  ) {
    throw new RnpError(
      `${label}: async iterables are not supported by the synchronous ` +
        `streaming build; pass a synchronous ChunkSource`,
      "RNP_ERROR_BAD_PARAMETERS",
    );
  }
  if (typeof candidate[Symbol.iterator] === "function") {
    const iterator = (source as Iterable<unknown>)[Symbol.iterator]();
    if (iterator === null || typeof iterator !== "object" ||
        typeof iterator.next !== "function") {
      throw invalidSource(label, source);
    }
    return () => {
      const step = iterator.next();
      if (step.done === true) return null;
      return validateChunk(step.value, label);
    };
  }
  const reader = source as ChunkReader;
  if (typeof reader.read === "function") {
    return () => {
      const chunk: unknown = reader.read();
      return chunk === null ? null : validateChunk(chunk, label);
    };
  }
  throw invalidSource(label, source);
}

function createStreamInput(
  ffi: Ffi,
  source: MessageInput,
  failures: StreamFailure,
  stats: MutableChunkStats,
  signal: AbortSignal | undefined,
  label: string,
): StreamInput {
  const pull = openSource(source, label);
  let current: Uint8Array | null = null;
  let offset = 0;

  const reader: SyncReader = (buf) => {
    try {
      throwIfAborted(signal, label);
      while (current === null) {
        const nextChunk = pull();
        if (nextChunk === null) return null;
        if (nextChunk.length === 0) continue;
        current = nextChunk;
        offset = 0;
        stats.chunks += 1;
      }
      const n = Math.min(buf.length, current.length - offset);
      if (n === 0) return null;
      buf.set(current.subarray(offset, offset + n));
      offset += n;
      if (offset === current.length) {
        current = null;
        offset = 0;
      }
      stats.bytes += n;
      return n;
    } catch (error) {
      failures.failed = true;
      failures.stage = "read";
      failures.error = error;
      throw error;
    }
  };

  return StreamInput.create(ffi, reader);
}

function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

interface OutputChannel {
  readonly output: StreamOutput;
  /** Returns collected bytes if no sink was given; `undefined` when streamed. */
  readonly takeBytes: () => Uint8Array | undefined;
}

function createStreamOutput(
  ffi: Ffi,
  sink: ChunkSink | undefined,
  failures: StreamFailure,
  stats: MutableStreamStats,
  signal: AbortSignal | undefined,
  label: string,
): OutputChannel {
  let collected: Uint8Array[] | undefined;
  let effectiveSink: ChunkSink;
  if (sink) {
    effectiveSink = sink;
  } else {
    collected = [];
    const target = collected;
    effectiveSink = (chunk) => {
      target.push(chunk.slice());
    };
  }

  let index = 0;
  const writer: SyncWriter = (chunk) => {
    if (chunk.length === 0) return true;
    try {
      throwIfAborted(signal, label);
      const verdict = effectiveSink(chunk, index);
      if (verdict === false) {
        failures.failed = true;
        failures.stage = "write";
        failures.error = new RnpStreamError(
          "write",
          `${label}: output sink rejected chunk ${index}`,
          "RNP_ERROR_CANCELLED",
        );
        return false;
      }
      index += 1;
      stats.output.chunks += 1;
      stats.output.bytes += chunk.length;
      return true;
    } catch (error) {
      failures.failed = true;
      failures.stage = "write";
      failures.error = error;
      return false;
    }
  };

  return {
    output: StreamOutput.create(ffi, writer),
    takeBytes: () => (collected ? concatChunks(collected) : undefined),
  };
}

function raiseFailure(cause: unknown, failures: StreamFailure, label: string): never {
  if (failures.failed) {
    const error: unknown = failures.error;
    if (error instanceof RnpError) throw error;
    const stage = failures.stage ?? "read";
    const side = stage === "read" ? "input chunk source" : "output chunk sink";
    const detail = error instanceof Error ? error.message : String(error);
    const code: RnpErrorCode = stage === "read" ? "RNP_ERROR_READ" : "RNP_ERROR_WRITE";
    throw new RnpStreamError(
      stage,
      `${label}: ${side} failed: ${detail}`,
      code,
      { cause: error },
    );
  }
  if (cause instanceof RnpError) throw cause;
  const detail = cause instanceof Error ? cause.message : String(cause);
  throw new RnpError(`${label}: ${detail}`, "RNP_ERROR_GENERIC", { cause });
}

function runOperation<T>(label: string, failures: StreamFailure, fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    raiseFailure(error, failures, label);
  }
}

function validateSigners(signers: unknown): asserts signers is readonly StreamSigner[] {
  if (!Array.isArray(signers) || signers.length === 0) {
    throw new RnpError("signStream: at least one signer is required", "RNP_ERROR_BAD_PARAMETERS");
  }
  for (const entry of signers as unknown[]) {
    if (
      entry === null || typeof entry !== "object" || !("key" in entry) ||
      !(entry.key instanceof Key)
    ) {
      throw new RnpError(
        "signStream: every signer needs a Key",
        "RNP_ERROR_BAD_PARAMETERS",
      );
    }
  }
}

function validateRecipients(
  recipients: unknown,
): asserts recipients is readonly Key[] | undefined {
  if (recipients === undefined) return;
  if (!Array.isArray(recipients)) {
    throw new RnpError(
      "encryptStream: recipients must be an array",
      "RNP_ERROR_BAD_PARAMETERS",
    );
  }
  for (const entry of recipients as unknown[]) {
    if (!(entry instanceof Key)) {
      throw new RnpError(
        "encryptStream: every recipient must be a Key",
        "RNP_ERROR_BAD_PARAMETERS",
      );
    }
  }
}

function validatePasswords(
  passwords: unknown,
): asserts passwords is readonly StreamPassword[] | undefined {
  if (passwords === undefined) return;
  if (!Array.isArray(passwords)) {
    throw new RnpError(
      "encryptStream: passwords must be an array",
      "RNP_ERROR_BAD_PARAMETERS",
    );
  }
  for (const entry of passwords as unknown[]) {
    if (
      entry === null || typeof entry !== "object" ||
      typeof (entry as { password?: unknown }).password !== "string"
    ) {
      throw new RnpError(
        "encryptStream: every password entry needs a password string",
        "RNP_ERROR_BAD_PARAMETERS",
      );
    }
  }
}

// ---- message operations -------------------------------------------------

/**
 * Sign a message incrementally.
 *
 * The input is pulled from `input` one chunk at a time as librnp reads;
 * output chunks are delivered to `output` as librnp produces them. Pass
 * `output` for bounded-memory streaming; without it, signed bytes are
 * collected into `bytes`.
 *
 * @example
 * ```ts
 * const seen: number[] = [];
 * const result = signStream(ffi, {
 *   input: chunks,                      // iterable of Uint8Array
 *   mode: "binary",
 *   signers: [{ key: signer, options: { hash: "SHA-256" } }],
 *   output: (chunk) => { seen.push(chunk.length); },
 * });
 * console.log(result.stats.input.chunks, "input chunks,", seen.length, "output chunks");
 * ```
 *
 * @throws {RnpError} `RNP_ERROR_BAD_PARAMETERS` for invalid options,
 *   `RNP_ERROR_CANCELLED` when aborted, or the operation's own failure.
 * @throws {RnpStreamError} when the chunk source or sink fails or aborts.
 */
export function signStream(ffi: Ffi, options: SignStreamOptions): SignStreamResult {
  assertOptions(options, "signStream");
  validateSigners(options.signers);
  const label = "signStream";
  throwIfAborted(options.signal, label);

  const failures = newFailure();
  const stats = emptyStreamStats();
  using input = createStreamInput(ffi, options.input, failures, stats.input, options.signal, `${label} input`);
  const channel = createStreamOutput(ffi, options.output, failures, stats, options.signal, label);
  using output = channel.output;

  using op = SignOperation.create(ffi, input, output, options.mode ?? "binary");
  for (const signer of options.signers) {
    op.addSignature(signer.key, signer.options ?? {});
  }
  if (options.armor !== undefined) op.armor(options.armor);
  if (options.hash !== undefined) op.hash(options.hash);
  if (options.compression) op.compression(options.compression.algorithm, options.compression.level);
  if (options.creationTime) op.creationTime(options.creationTime);
  if (options.expirationSeconds !== undefined) op.expirationTime(options.expirationSeconds);
  if (options.fileName !== undefined) op.fileName(options.fileName);
  if (options.fileMtime) op.fileMtime(options.fileMtime);
  options.configure?.(op);

  runOperation(label, failures, () => op.execute());
  runOperation(label, failures, () => output.finish());
  return { bytes: channel.takeBytes(), stats: copyStreamStats(stats) };
}

/**
 * Verify a message incrementally, inline or detached.
 *
 * With `signature` set, `input` is the message and `signature` is the
 * detached signature; no plaintext is produced. Without it, `input` is the
 * signed message and verified plaintext is delivered to `output` (or
 * collected into `plaintext` when `output` is omitted).
 *
 * @example
 * ```ts
 * const result = verifyStream(ffi, {
 *   input: signedChunks,
 *   output: (chunk) => { write(chunk); },
 * });
 * for (const sig of result.signatures) console.log(sig.valid, sig.signerKeyid);
 *
 * const detached = verifyStream(ffi, {
 *   input: messageChunks,
 *   signature: signatureChunks,
 * });
 * ```
 */
export function verifyStream(ffi: Ffi, options: VerifyStreamOptions): VerifyStreamResult {
  assertOptions(options, "verifyStream");
  const signatureInput = options.signature;
  if (signatureInput !== undefined && options.output) {
    throw new RnpError(
      "verifyStream: an output sink is not supported for detached verification",
      "RNP_ERROR_BAD_PARAMETERS",
    );
  }
  const label = "verifyStream";
  throwIfAborted(options.signal, label);

  const failures = newFailure();
  const stats = emptyStreamStats();
  using input = createStreamInput(ffi, options.input, failures, stats.input, options.signal, `${label} input`);

  let verified: { signatures: readonly VerifiedSignature[] };
  let signatureStats: MutableChunkStats | undefined;
  let takeBytes: () => Uint8Array | undefined = () => undefined;

  if (signatureInput !== undefined) {
    signatureStats = { chunks: 0, bytes: 0 };
    using sigStream = createStreamInput(
      ffi,
      signatureInput,
      failures,
      signatureStats,
      options.signal,
      `${label} signature`,
    );
    using op = VerifyOperation.createDetached(ffi, input, sigStream);
    verified = runOperation(label, failures, () => op.execute());
  } else {
    const channel = createStreamOutput(ffi, options.output, failures, stats, options.signal, label);
    using output = channel.output;
    takeBytes = channel.takeBytes;
    using op = VerifyOperation.create(ffi, input, output);
    verified = runOperation(label, failures, () => op.execute());
    runOperation(label, failures, () => output.finish());
  }

  const verifyStats: VerifyStreamStats = {
    ...copyStreamStats(stats),
    ...(signatureStats ? { signature: copyChunkStats(signatureStats) } : {}),
  };
  return { signatures: verified.signatures, plaintext: takeBytes(), stats: verifyStats };
}

/**
 * Encrypt a message incrementally to public-key recipients and/or passwords.
 *
 * @example
 * ```ts
 * const result = encryptStream(ffi, {
 *   input: plaintextChunks,
 *   recipients: [alice],
 *   cipher: "AES-256",
 *   aead: "OCB",
 *   output: (chunk) => { ciphertextParts.push(chunk.slice()); },
 * });
 * ```
 */
export function encryptStream(ffi: Ffi, options: EncryptStreamOptions): EncryptStreamResult {
  assertOptions(options, "encryptStream");
  validateRecipients(options.recipients);
  const recipients = options.recipients ?? [];
  const passwords = options.passwords ?? [];
  if (recipients.length === 0 && passwords.length === 0 && !options.configure) {
    throw new RnpError(
      "encryptStream: at least one recipient or password is required",
      "RNP_ERROR_BAD_PARAMETERS",
    );
  }
  validatePasswords(passwords);
  const label = "encryptStream";
  throwIfAborted(options.signal, label);

  const failures = newFailure();
  const stats = emptyStreamStats();
  using input = createStreamInput(ffi, options.input, failures, stats.input, options.signal, `${label} input`);
  const channel = createStreamOutput(ffi, options.output, failures, stats, options.signal, label);
  using output = channel.output;

  using op = EncryptOperation.create(ffi, input, output);
  for (const recipient of recipients) op.addRecipient(recipient);
  for (const entry of passwords) op.addPassword(entry.password, entry.options ?? {});
  if (options.armor !== undefined) op.armor(options.armor);
  if (options.cipher !== undefined) op.cipher(options.cipher);
  if (options.hash !== undefined) op.hash(options.hash);
  if (options.compression) op.compression(options.compression.algorithm, options.compression.level);
  if (options.aead !== undefined) op.aead(options.aead);
  if (options.fileName !== undefined) op.fileName(options.fileName);
  if (options.fileMtime) op.fileMtime(options.fileMtime);
  options.configure?.(op);

  runOperation(label, failures, () => op.execute());
  runOperation(label, failures, () => output.finish());
  return { bytes: channel.takeBytes(), stats: copyStreamStats(stats) };
}

/**
 * Decrypt a message incrementally.
 *
 * The caller's password provider (registered on the FFI) is invoked when a
 * password is needed — for a password-protected secret key or a symmetric
 * (password-encrypted) message.
 *
 * @example
 * ```ts
 * const result = decryptStream(ffi, {
 *   input: ciphertextChunks,
 *   output: (chunk) => { sink.write(chunk); },
 * });
 * ```
 */
export function decryptStream(ffi: Ffi, options: DecryptStreamOptions): DecryptStreamResult {
  assertOptions(options, "decryptStream");
  const label = "decryptStream";
  throwIfAborted(options.signal, label);

  const failures = newFailure();
  const stats = emptyStreamStats();
  using input = createStreamInput(ffi, options.input, failures, stats.input, options.signal, `${label} input`);
  const channel = createStreamOutput(ffi, options.output, failures, stats, options.signal, label);
  using output = channel.output;

  runOperation(label, failures, () => decrypt(ffi, input, output));
  runOperation(label, failures, () => output.finish());
  return { bytes: channel.takeBytes(), stats: copyStreamStats(stats) };
}
