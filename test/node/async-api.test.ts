import { describe, it, expect } from "vitest";
import { rnp, fixture } from "./setup.js";
import {
  AsyncFfi,
  RnpError,
  RnpStreamError,
  type Ffi,
  type Key,
} from "../../ts/index.js";

/**
 * Typed async wrapper (ts/async.ts) exercised against real librnp: Promises,
 * queue serialization, typed rejections, and streaming options.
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
  for (let i = 0; i < length; i++) out[i] = (i * 17 + 3) & 0xff;
  return out;
}

function chunkSource(bytes: Uint8Array, chunkSize: number): Iterable<Uint8Array> {
  return {
    *[Symbol.iterator]() {
      for (let off = 0; off < bytes.length; off += chunkSize) {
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

describe("AsyncFfi typed async surface", () => {
  it("sign and verify return Promises and round-trip through real rnp", async () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const session = new AsyncFfi(ffi);
      expect(session.ffi).toBe(ffi);

      const message = new TextEncoder().encode("async hello");
      const signPromise = session.sign({
        input: message,
        signers: [{ key: signer, options: { hash: "SHA-256" } }],
      });
      expect(signPromise).toBeInstanceOf(Promise);
      const signed = await signPromise;
      expect(signed.bytes).toBeInstanceOf(Uint8Array);
      expect(signed.stats.input).toEqual({ chunks: 1, bytes: message.length });
      expect(signed.stats.output.bytes).toBe(signed.bytes!.length);

      const verifyPromise = session.verify({ input: signed.bytes! });
      expect(verifyPromise).toBeInstanceOf(Promise);
      const verified = await verifyPromise;
      expect(verified.signatures[0]?.valid).toBe(true);
      expect(verified.plaintext).toEqual(message);
    } finally {
      ffi.destroy();
    }
  });

  it("encrypt and decrypt stream chunk sources and sinks", async () => {
    const ffi = openFfi();
    try {
      ffi.setPasswordProvider(() => "hunter2");
      const session = new AsyncFfi(ffi);
      const message = makeMessage(128 * 1024);

      const ciphertextParts: Uint8Array[] = [];
      const encrypted = await session.encrypt({
        input: chunkSource(message, 8192),
        passwords: [{ password: "hunter2", options: { hash: "SHA256" } }],
        output: (chunk) => {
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
      expect(encrypted.stats.output.bytes).toBe(ciphertext.length);

      const plaintextParts: Uint8Array[] = [];
      const decrypted = await session.decrypt({
        input: chunkSource(ciphertext, 8192),
        output: (chunk) => {
          plaintextParts.push(chunk.slice());
        },
      });
      expect(decrypted.bytes).toBeUndefined();
      expect(concatChunks(plaintextParts)).toEqual(message);
      expect(decrypted.stats.output).toEqual({
        chunks: plaintextParts.length,
        bytes: message.length,
      });
    } finally {
      ffi.destroy();
    }
  });

  it("supports detached verification through the async surface", async () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const session = new AsyncFfi(ffi);
      const message = makeMessage(16 * 1024);

      const signed = await session.sign({
        input: chunkSource(message, 1024),
        mode: "detached",
        signers: [{ key: signer, options: { hash: "SHA-256" } }],
      });
      expect(signed.bytes).toBeDefined();

      const verified = await session.verify({
        input: message,
        signature: signed.bytes!,
      });
      expect(verified.signatures[0]?.valid).toBe(true);
      expect(verified.plaintext).toBeUndefined();
      expect(verified.stats.signature?.bytes).toBe(signed.bytes!.length);
      await expect(session.idle()).resolves.toBeUndefined();
    } finally {
      ffi.destroy();
    }
  });

  it("serializes concurrent tasks in call order on one FFI", async () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const session = new AsyncFfi(ffi);
      const order: string[] = [];

      const first = session.run(async () => {
        order.push("first:start");
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
        order.push("first:end");
        return 1;
      });
      const second = session.run(() => {
        order.push("second");
        return 2;
      });
      const third = session.sign({
        input: new TextEncoder().encode("queued signing"),
        signers: [{ key: signer }],
      });

      // Tasks are queued behind microtasks; nothing has run synchronously yet.
      expect(order).toEqual([]);
      const [a, b, c] = await Promise.all([first, second, third]);
      expect(a).toBe(1);
      expect(b).toBe(2);
      expect(c.bytes!.length).toBeGreaterThan(0);
      expect(order).toEqual(["first:start", "first:end", "second"]);
      await expect(session.idle()).resolves.toBeUndefined();
    } finally {
      ffi.destroy();
    }
  });

  it("continues running queued tasks after a rejection", async () => {
    const ffi = openFfi();
    try {
      const session = new AsyncFfi(ffi);
      const failing = session.run(() => {
        throw new Error("task failed");
      });
      const after = session.run(() => 42);
      const rejected: unknown = await failing.then(() => null, (error: unknown) => error);
      expect(rejected).toBeInstanceOf(Error);
      expect((rejected as Error).message).toBe("task failed");
      await expect(after).resolves.toBe(42);
      await expect(session.idle()).resolves.toBeUndefined();
    } finally {
      ffi.destroy();
    }
  });

  it("rejects invalid calls and stream failures without throwing synchronously", async () => {
    const ffi = openFfi();
    try {
      using signer = loadSigner(ffi);
      const session = new AsyncFfi(ffi);

      let syncError: unknown;
      let promise: Promise<unknown> | undefined;
      try {
        promise = session.sign({ input: new Uint8Array([1]), signers: [] });
      } catch (error) {
        syncError = error;
      }
      expect(syncError).toBeUndefined();
      const invalid: unknown = await promise!.then(() => null, (error: unknown) => error);
      expect(invalid).toBeInstanceOf(RnpError);
      expect((invalid as RnpError).code).toBe("RNP_ERROR_BAD_PARAMETERS");

      function* broken(): Generator<Uint8Array> {
        yield new Uint8Array(64);
        throw new Error("async source boom");
      }
      const streamFailure: unknown = await session
        .sign({ input: broken(), signers: [{ key: signer }] })
        .then(() => null, (error: unknown) => error);
      expect(streamFailure).toBeInstanceOf(RnpStreamError);
      const streamError = streamFailure as RnpStreamError;
      expect(streamError.stage).toBe("read");
      expect(streamError.code).toBe("RNP_ERROR_READ");
      expect((streamError.cause as Error).message).toBe("async source boom");

      const decryptFailure: unknown = await session
        .decrypt({ input: new Uint8Array([0xde, 0xad, 0xbe, 0xef]) })
        .then(() => null, (error: unknown) => error);
      expect(decryptFailure).toBeInstanceOf(RnpError);
    } finally {
      ffi.destroy();
    }
  });
});
