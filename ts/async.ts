/**
 * ts/async.ts
 * Typed Promise-based wrapper over {@link Ffi} and the streaming message
 * operations.
 *
 * librnp's WASM calls are synchronous. `AsyncFfi` wraps them in Promises and
 * serializes access to the underlying FFI through a queue, so callers can
 * `await` results and fire concurrent requests without interleaving two
 * operations on the same keyring state. It is suitable for async application
 * code and for running inside a Web Worker or Node worker thread.
 *
 * Because a single librnp call still occupies its thread until it finishes,
 * use the existing worker pool to move work off the main thread. Truly
 * suspending a call at an `await` inside a chunk callback requires the JSPI
 * build variant; the chunk sources and sinks here are synchronous.
 *
 * @example
 * ```ts
 * import { AsyncFfi } from "@rnpgp/rnp";
 *
 * const session = new AsyncFfi(ffi);
 * const { bytes: signed } = await session.sign({
 *   input: message,
 *   signers: [{ key: signer, options: { hash: "SHA-256" } }],
 * });
 * const { signatures } = await session.verify({ input: signed! });
 * console.log(signatures[0]?.valid);
 * ```
 */

import type { Ffi } from "./ffi.js";
import {
  signStream,
  verifyStream,
  encryptStream,
  decryptStream,
  type SignStreamOptions,
  type SignStreamResult,
  type VerifyStreamOptions,
  type VerifyStreamResult,
  type EncryptStreamOptions,
  type EncryptStreamResult,
  type DecryptStreamOptions,
  type DecryptStreamResult,
} from "./streaming.js";

/**
 * Typed async wrapper around one {@link Ffi}.
 *
 * Every method returns a Promise and runs its task sequentially through an
 * internal queue:
 *
 * - tasks execute in the order they were queued;
 * - a rejected task does not block later tasks;
 * - `run()` lets you schedule any synchronous or asynchronous work that must
 *   not overlap with the message operations (keyring loading, for example).
 *
 * The wrapper does not own the FFI. Destroy it with the FFI when done.
 */
export class AsyncFfi {
  private readonly _ffi: Ffi;
  private tail: Promise<void> = Promise.resolve();

  /**
   * @param ffi The FFI all queued methods operate on.
   */
  constructor(ffi: Ffi) {
    this._ffi = ffi;
  }

  /** The underlying {@link Ffi}; use it for synchronous setup such as keyring loads. */
  get ffi(): Ffi {
    return this._ffi;
  }

  /**
   * Queue a task to run alone on the wrapped FFI.
   *
   * Tasks run one at a time in call order. The task may return a value or a
   * Promise; the returned Promise settles with the task's result or error.
   * A rejection does not stop subsequent tasks.
   *
   * @example
   * ```ts
   * await session.run((ffi) => {
   *   using input = ffi.input(keyBytes);
   *   ffi.keyring.load("GPG", input);
   * });
   * ```
   */
  run<T>(task: (ffi: Ffi) => T | Promise<T>): Promise<T> {
    const result: Promise<T> = this.tail.then(() => task(this._ffi));
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /**
   * Sign a message. `input` may be bytes or a lazy chunk source; pass
   * `output` for bounded-memory streaming.
   */
  sign(options: SignStreamOptions): Promise<SignStreamResult> {
    return this.run((ffi) => signStream(ffi, options));
  }

  /**
   * Verify a message (inline or detached). `input` may be bytes or a lazy
   * chunk source.
   */
  verify(options: VerifyStreamOptions): Promise<VerifyStreamResult> {
    return this.run((ffi) => verifyStream(ffi, options));
  }

  /**
   * Encrypt a message to public-key recipients and/or passwords. `input` may
   * be bytes or a lazy chunk source; pass `output` for bounded-memory
   * streaming.
   */
  encrypt(options: EncryptStreamOptions): Promise<EncryptStreamResult> {
    return this.run((ffi) => encryptStream(ffi, options));
  }

  /**
   * Decrypt a message. `input` may be bytes or a lazy chunk source; pass
   * `output` for bounded-memory streaming.
   */
  decrypt(options: DecryptStreamOptions): Promise<DecryptStreamResult> {
    return this.run((ffi) => decryptStream(ffi, options));
  }

  /**
   * Resolves once every task queued so far has settled (fulfilled or
   * rejected). Useful for draining a session before destroying the FFI.
   */
  idle(): Promise<void> {
    return this.tail;
  }
}
