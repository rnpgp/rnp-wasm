import { describe, it, expect } from "vitest";
import { rnp, fixture } from "./setup.js";
import {
  encryptStream,
  decryptStream,
  signStream,
  verifyStream,
  RnpError,
  RnpStreamError,
  type ChunkReader,
  type ChunkSource,
  type Ffi,
  type Key,
} from "../../ts/index.js";

/**
 * Incremental streaming message operations (ts/streaming.ts) exercised against
 * real librnp through the real fixtures. Large inputs are fed chunk-by-chunk
 * through generators/ChunkReaders and results are consumed via chunk sinks.
 */

function openFfi(): Ffi {
  const ffi = rnp().createFfi();
  const f = fixture();
  using sk = ffi.input(f.secretKeyBytes);
  using pk = ffi.input(f.publicKeyBytes);
  ffi.keyring.load("GPG", sk);
  ffi.keyring.load("GPG", pk);
  return ffi;
}

function loadSigner(ffi: Ffi): Key {
  const f = fixture();
  const signer = ffi.keyring.mustLocate("userid", f.userid);
  signer.unlock(f.passphrase);
  return signer;
}

function makeMessage(length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = (i * 31 + 7) & 0xff;
  return out;
}

/** A lazy chunk source that slices `bytes` on demand. */
function chunkSource(
  bytes: Uint8Array,
  chunkSize: number,
  onYield?: (index: number) => void,
): Iterable<Uint8Array> {
  return {
    *[Symbol.iterator]() {
      let index = 0;
      for (let off = 0; off < bytes.length; off += chunkSize) {
        onYield?.(index);
        index += 1;
        yield bytes.subarray(off, Math.min(off + chunkSize, bytes.length));
      }
    },
  };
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

function errorFrom(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

describe("streaming message operations", () => {
  it("signStream pulls chunks lazily and streams output incrementally", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const message = makeMessage(192 * 1024);
      const chunkSize = 4096;
      const events: string[] = [];
      let reads = 0;
      const source: ChunkReader = {
        read() {
          const offset = reads * chunkSize;
          if (offset >= message.length) return null;
          events.push(`read:${reads}`);
          reads += 1;
          return message.subarray(offset, Math.min(offset + chunkSize, message.length));
        },
      };

      const outputChunks: Uint8Array[] = [];
      let outputBytes = 0;
      let maxOutputChunk = 0;
      const result = signStream(ffi, {
        input: source,
        signers: [{ key: signer, options: { hash: "SHA-256" } }],
        output: (chunk, index) => {
          events.push(`write:${index}`);
          outputChunks.push(chunk.slice());
          outputBytes += chunk.length;
          maxOutputChunk = Math.max(maxOutputChunk, chunk.length);
        },
      });

      expect(result.bytes).toBeUndefined();
      expect(result.stats.input).toEqual({
        chunks: Math.ceil(message.length / chunkSize),
        bytes: message.length,
      });
      expect(result.stats.output).toEqual({
        chunks: outputChunks.length,
        bytes: outputBytes,
      });
      expect(result.stats.output.chunks).toBeGreaterThan(1);
      expect(maxOutputChunk).toBeLessThanOrEqual(1024 * 1024);

      // Incremental behaviour: output chunks arrive while input is still
      // being pulled — the operation does not read everything up front.
      const firstWrite = events.findIndex((event) => event.startsWith("write:"));
      expect(firstWrite).toBeGreaterThan(-1);
      expect(events.slice(firstWrite).some((event) => event.startsWith("read:"))).toBe(true);

      const verified = verifyStream(ffi, { input: chunkSource(concatChunks(outputChunks), 8192) });
      expect(verified.signatures[0]?.valid).toBe(true);
      expect(verified.plaintext).toEqual(message);
    } finally {
      ffi.destroy();
    }
  });

  it("skips empty chunks without treating them as EOF", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const message = makeMessage(5000);
      const chunks: Uint8Array[] = [
        new Uint8Array(0),
        message.subarray(0, 1000),
        new Uint8Array(0),
        message.subarray(1000),
      ];
      const result = signStream(ffi, {
        input: chunks,
        hash: "SHA256",
        signers: [{ key: signer }],
      });
      expect(result.stats.input).toEqual({ chunks: 2, bytes: message.length });

      const verified = verifyStream(ffi, { input: result.bytes! });
      expect(verified.signatures[0]?.valid).toBe(true);
      expect(verified.signatures[0]?.hashAlg).toBe("SHA256");
      expect(verified.plaintext).toEqual(message);
    } finally {
      ffi.destroy();
    }
  });

  it("signStream supports cleartext and detached modes", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const message = makeMessage(16 * 1024);

      const cleartext = signStream(ffi, {
        input: chunkSource(message, 4096),
        mode: "cleartext",
        signers: [{ key: signer }],
      });
      expect(cleartext.bytes).toBeDefined();
      const text = new TextDecoder().decode(cleartext.bytes);
      expect(text).toMatch(/^-----BEGIN PGP SIGNED MESSAGE-----/);

      const detached = signStream(ffi, {
        input: chunkSource(message, 4096),
        mode: "detached",
        signers: [{ key: signer, options: { hash: "SHA-256" } }],
        output: () => {},
      });
      expect(detached.bytes).toBeUndefined();
      expect(detached.stats.output.bytes).toBeGreaterThan(0);

      // Re-run without a sink so the detached signature bytes are collected.
      const detachedBytes = signStream(ffi, {
        input: chunkSource(message, 4096),
        mode: "detached",
        signers: [{ key: signer, options: { hash: "SHA-256" } }],
      }).bytes!;

      const verified = verifyStream(ffi, {
        input: chunkSource(message, 4096),
        signature: detachedBytes,
      });
      expect(verified.signatures[0]?.valid).toBe(true);
      expect(verified.plaintext).toBeUndefined();
      expect(verified.stats.input).toEqual({ chunks: 4, bytes: message.length });
      expect(verified.stats.signature).toEqual({ chunks: 1, bytes: detachedBytes.length });

      const tampered = message.slice();
      tampered[0] = (tampered[0] ?? 0) ^ 0xff;
      const bad = verifyStream(ffi, { input: tampered, signature: detachedBytes });
      expect(bad.signatures[0]?.valid).toBe(false);
    } finally {
      ffi.destroy();
    }
  });

  it("verifyStream emits plaintext incrementally and detects tampering", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const message = makeMessage(128 * 1024);
      const signed = signStream(ffi, {
        input: chunkSource(message, 8192),
        signers: [{ key: signer, options: { hash: "SHA-256" } }],
      }).bytes!;

      const events: string[] = [];
      const plaintextParts: Uint8Array[] = [];
      const chunkSize = 4096;
      let reads = 0;
      const verified = verifyStream(ffi, {
        input: {
          read() {
            const offset = reads * chunkSize;
            if (offset >= signed.length) return null;
            events.push(`read:${reads}`);
            reads += 1;
            return signed.subarray(offset, Math.min(offset + chunkSize, signed.length));
          },
        },
        output: (chunk, index) => {
          events.push(`write:${index}`);
          plaintextParts.push(chunk.slice());
        },
      });

      expect(verified.plaintext).toBeUndefined();
      expect(verified.signatures[0]?.valid).toBe(true);
      expect(concatChunks(plaintextParts)).toEqual(message);
      expect(verified.stats.input).toEqual({
        chunks: Math.ceil(signed.length / chunkSize),
        bytes: signed.length,
      });
      expect(verified.stats.output).toEqual({
        chunks: plaintextParts.length,
        bytes: message.length,
      });
      // The input is pulled chunk-by-chunk and the output is emitted in
      // multiple chunks rather than as one buffered blob.
      expect(events.filter((event) => event.startsWith("read:")).length).toBe(
        Math.ceil(signed.length / chunkSize),
      );
      expect(verified.stats.output.chunks).toBeGreaterThan(1);

      // Without a sink, verified plaintext is collected.
      const collected = verifyStream(ffi, { input: chunkSource(signed, 8192) });
      expect(collected.plaintext).toEqual(message);
      expect(collected.stats.output.chunks).toBeGreaterThan(1);

      const tampered = signed.slice();
      const mid = Math.floor(tampered.length / 2);
      tampered[mid] = (tampered[mid] ?? 0) ^ 0xff;
      const bad = verifyStream(ffi, { input: tampered });
      expect(bad.signatures[0]?.valid).toBe(false);
    } finally {
      ffi.destroy();
    }
  });

  it("encryptStream and decryptStream round-trip large chunked input", () => {
    const ffi = openFfi();
    try {
      ffi.setPasswordProvider(() => "hunter2");
      const message = makeMessage(256 * 1024);
      const events: string[] = [];
      let reads = 0;
      const ciphertextParts: Uint8Array[] = [];

      const encrypted = encryptStream(ffi, {
        input: chunkSource(message, 8192, () => {
          reads += 1;
          events.push(`read:${reads}`);
        }),
        passwords: [{ password: "hunter2", options: { hash: "SHA256" } }],
        output: (chunk, index) => {
          events.push(`write:${index}`);
          ciphertextParts.push(chunk.slice());
        },
      });

      expect(encrypted.bytes).toBeUndefined();
      expect(encrypted.stats.input).toEqual({
        chunks: Math.ceil(message.length / 8192),
        bytes: message.length,
      });
      expect(encrypted.stats.output.chunks).toBeGreaterThan(1);
      const ciphertext = concatChunks(ciphertextParts);
      expect(encrypted.stats.output).toEqual({
        chunks: ciphertextParts.length,
        bytes: ciphertext.length,
      });
      const firstWrite = events.findIndex((event) => event.startsWith("write:"));
      expect(firstWrite).toBeGreaterThan(-1);
      expect(events.slice(firstWrite).some((event) => event.startsWith("read:"))).toBe(true);

      const plaintextParts: Uint8Array[] = [];
      const decrypted = decryptStream(ffi, {
        input: chunkSource(ciphertext, 8192),
        output: (chunk) => {
          plaintextParts.push(chunk.slice());
        },
      });
      expect(decrypted.bytes).toBeUndefined();
      expect(concatChunks(plaintextParts)).toEqual(message);
      expect(decrypted.stats.input).toEqual({
        chunks: Math.ceil(ciphertext.length / 8192),
        bytes: ciphertext.length,
      });
      expect(decrypted.stats.output).toEqual({
        chunks: plaintextParts.length,
        bytes: message.length,
      });
      expect(decrypted.stats.output.chunks).toBeGreaterThan(1);

      // Collected path with a single Uint8Array input (treated as one chunk).
      const small = makeMessage(4096);
      const collectedEnc = encryptStream(ffi, {
        input: small,
        passwords: [{ password: "hunter2", options: { hash: "SHA256" } }],
      });
      expect(collectedEnc.stats.input).toEqual({ chunks: 1, bytes: small.length });
      const collectedDec = decryptStream(ffi, { input: collectedEnc.bytes! });
      expect(collectedDec.bytes).toEqual(small);
      expect(collectedDec.stats.input).toEqual({ chunks: 1, bytes: collectedEnc.bytes!.length });
    } finally {
      ffi.destroy();
    }
  });

  it("encryptStream encrypts to a public-key recipient and decryptStream decrypts", () => {
    const ffi = openFfi();
    try {
      const f = fixture();
      ffi.setPasswordProvider(() => f.passphrase);
      const recipient = ffi.keyring.mustLocate("userid", f.userid);
      try {
        const message = makeMessage(32 * 1024);
        const encrypted = encryptStream(ffi, {
          input: chunkSource(message, 4096),
          recipients: [recipient],
          armor: true,
        });
        expect(encrypted.bytes).toBeDefined();
        expect(new TextDecoder().decode(encrypted.bytes)).toMatch(/^-----BEGIN PGP MESSAGE-----/);

        recipient.unlock(f.passphrase);
        const decrypted = decryptStream(ffi, { input: chunkSource(encrypted.bytes!, 4096) });
        expect(decrypted.bytes).toEqual(message);
      } finally {
        recipient.destroy();
      }
    } finally {
      ffi.destroy();
    }
  });

  it("applies configure() after options and supports op-level settings", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      let configured = false;
      const message = makeMessage(2048);
      const result = signStream(ffi, {
        input: chunkSource(message, 512),
        signers: [{ key: signer, options: { hash: "SHA-256" } }],
        configure: (op) => {
          configured = true;
          op.hash("SHA256");
          op.armor(true);
        },
      });
      expect(configured).toBe(true);
      expect(new TextDecoder().decode(result.bytes)).toMatch(/^-----BEGIN PGP MESSAGE-----/);
    } finally {
      ffi.destroy();
    }
  });
});

describe("streaming error semantics", () => {
  it("wraps a chunk source failure as RnpStreamError with cause", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      class SourceBoom extends Error {}
      function* broken(): Generator<Uint8Array> {
        yield new Uint8Array(4096);
        throw new SourceBoom("source exploded");
      }
      const error = errorFrom(() =>
        signStream(ffi, {
          input: broken(),
          signers: [{ key: signer }],
          output: () => {},
        }),
      );
      expect(error).toBeInstanceOf(RnpStreamError);
      const streamError = error as RnpStreamError;
      expect(streamError.stage).toBe("read");
      expect(streamError.code).toBe("RNP_ERROR_READ");
      expect(streamError.cause).toBeInstanceOf(SourceBoom);
      expect(streamError.message).toMatch(/source exploded/);

      // The FFI stays usable after a failed streaming operation.
      const ok = signStream(ffi, {
        input: new Uint8Array(32),
        signers: [{ key: signer }],
      });
      expect(ok.bytes!.length).toBeGreaterThan(0);
    } finally {
      ffi.destroy();
    }
  });

  it("rejects non-Uint8Array chunks with a typed read error", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      let reads = 0;
      const badSource: ChunkReader = {
        read() {
          reads += 1;
          if (reads === 1) return new Uint8Array([1, 2, 3]);
          return "not bytes" as unknown as Uint8Array;
        },
      };
      const error = errorFrom(() =>
        signStream(ffi, { input: badSource, signers: [{ key: signer }] }),
      );
      expect(error).toBeInstanceOf(RnpStreamError);
      const streamError = error as RnpStreamError;
      expect(streamError.stage).toBe("read");
      expect(streamError.code).toBe("RNP_ERROR_READ");
      expect(streamError.cause).toBeInstanceOf(TypeError);
      expect(streamError.message).toMatch(/chunk must be a Uint8Array/);
    } finally {
      ffi.destroy();
    }
  });

  it("wraps a throwing output sink as RnpStreamError write failure", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const sinkBoom = new Error("disk full");
      const error = errorFrom(() =>
        signStream(ffi, {
          input: makeMessage(128 * 1024),
          signers: [{ key: signer }],
          output: () => {
            throw sinkBoom;
          },
        }),
      );
      expect(error).toBeInstanceOf(RnpStreamError);
      const streamError = error as RnpStreamError;
      expect(streamError.stage).toBe("write");
      expect(streamError.code).toBe("RNP_ERROR_WRITE");
      expect(streamError.cause).toBe(sinkBoom);
      expect(streamError.message).toMatch(/disk full/);
    } finally {
      ffi.destroy();
    }
  });

  it("surfaces a sink returning false as an explicit cancellation", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const error = errorFrom(() =>
        signStream(ffi, {
          input: makeMessage(128 * 1024),
          signers: [{ key: signer }],
          output: (_chunk, index) => index !== 1,
        }),
      );
      expect(error).toBeInstanceOf(RnpStreamError);
      const streamError = error as RnpStreamError;
      expect(streamError.stage).toBe("write");
      expect(streamError.code).toBe("RNP_ERROR_CANCELLED");
      expect(streamError.message).toMatch(/rejected chunk 1/);
    } finally {
      ffi.destroy();
    }
  });

  it("honours AbortSignal before and during streaming", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const pre = new AbortController();
      const preReason = new Error("stop before start");
      pre.abort(preReason);
      let preReads = 0;
      const preError = errorFrom(() =>
        signStream(ffi, {
          input: {
            read() {
              preReads += 1;
              return new Uint8Array([1]);
            },
          },
          signers: [{ key: signer }],
          signal: pre.signal,
        }),
      );
      expect(preError).toBeInstanceOf(RnpError);
      expect((preError as RnpError).code).toBe("RNP_ERROR_CANCELLED");
      expect((preError as RnpError).cause).toBe(preReason);
      expect(preReads).toBe(0);

      const mid = new AbortController();
      const midReason = new Error("mid-stream stop");
      let midReads = 0;
      const midError = errorFrom(() =>
        signStream(ffi, {
          input: {
            read() {
              midReads += 1;
              if (midReads === 1) {
                mid.abort(midReason);
                return new Uint8Array(4096);
              }
              return new Uint8Array(4096);
            },
          },
          signers: [{ key: signer }],
          signal: mid.signal,
        }),
      );
      expect(midError).toBeInstanceOf(RnpError);
      expect((midError as RnpError).code).toBe("RNP_ERROR_CANCELLED");
      expect((midError as RnpError).cause).toBe(midReason);
      expect(midReads).toBe(1);
    } finally {
      ffi.destroy();
    }
  });

  it("rejects invalid streaming options with BAD_PARAMETERS", () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const message = new Uint8Array(16);
      const asyncOnly = {
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: true, value: undefined }),
        }),
      };
      const cases: Array<() => unknown> = [
        () => signStream(ffi, { input: message, signers: [] }),
        () => signStream(ffi, { input: "not bytes" as unknown as Uint8Array, signers: [{ key: signer }] }),
        () => signStream(ffi, { input: {} as unknown as ChunkSource, signers: [{ key: signer }] }),
        () => signStream(ffi, { input: asyncOnly as unknown as ChunkSource, signers: [{ key: signer }] }),
        () => verifyStream(ffi, { input: message, signature: message, output: () => {} }),
        () => encryptStream(ffi, { input: message }),
        () => encryptStream(ffi, { input: message, passwords: [{ password: 123 as unknown as string }] }),
        () => encryptStream(ffi, {
          input: message,
          recipients: [{} as unknown as Key],
        }),
        () => encryptStream(ffi, {
          input: message,
          recipients: {} as unknown as Key[],
        }),
      ];
      for (const run of cases) {
        const error = errorFrom(run);
        expect(error).toBeInstanceOf(RnpError);
        expect((error as RnpError).code).toBe("RNP_ERROR_BAD_PARAMETERS");
      }
    } finally {
      ffi.destroy();
    }
  });

  it("wraps librnp operation failures in RnpError", () => {
    const ffi = openFfi();
    try {
      const error = errorFrom(() =>
        decryptStream(ffi, { input: new Uint8Array([0xde, 0xad, 0xbe, 0xef]) }),
      );
      expect(error).toBeInstanceOf(RnpError);
      expect((error as RnpError).code).toBe("RNP_ERROR_GENERIC");
      expect((error as RnpError).cause).toBeInstanceOf(Error);
    } finally {
      ffi.destroy();
    }
  });
});
