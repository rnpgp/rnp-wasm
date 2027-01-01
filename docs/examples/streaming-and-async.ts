/**
 * docs/examples/streaming-and-async.ts
 * Run: npx tsx docs/examples/streaming-and-async.ts
 *
 * Demonstrates incremental chunk streaming for sign / verify / encrypt /
 * decrypt with bounded memory, and the typed Promise-based AsyncFfi wrapper.
 */

import {
  initRnp,
  signStream,
  verifyStream,
  encryptStream,
  decryptStream,
  AsyncFfi,
  RnpError,
  RnpStreamError,
} from "@rnpgp/rnp";

/** Yield `bytes` lazily, one chunk at a time. */
function* chunks(bytes: Uint8Array, chunkSize = 16 * 1024): Generator<Uint8Array> {
  for (let off = 0; off < bytes.length; off += chunkSize) {
    yield bytes.subarray(off, Math.min(off + chunkSize, bytes.length));
  }
}

/** Concatenate chunks for the in-memory demo below. */
function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, part) => n + part.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const part of parts) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

async function main() {
  const rnp = await initRnp();
  using ffi = rnp.createFfi();
  ffi.setPasswordProvider(() => "passphrase");

  // Load a fixture keypair (replace with your own armored bytes).
  const secretBytes = new Uint8Array(/* … armored secret key … */);
  const publicBytes = new Uint8Array(/* … armored public key … */);
  using sk = ffi.input(secretBytes);
  using pk = ffi.input(publicBytes);
  ffi.keyring.load("GPG", sk);
  ffi.keyring.load("GPG", pk);

  using signer = ffi.keyring.mustLocate("userid", "alice <alice@example.com>");
  signer.unlock("passphrase");

  const message = new TextEncoder().encode("a large message".repeat(100_000));

  // ---- Incremental sign: pull chunks lazily, stream output to a sink ----
  const signedParts: Uint8Array[] = [];
  const signed = signStream(ffi, {
    input: chunks(message, 16 * 1024),
    signers: [{ key: signer, options: { hash: "SHA-256" } }],
    output: (chunk) => {
      // chunk is a transient view into the WASM heap — copy to retain it.
      signedParts.push(chunk.slice());
    },
  });
  console.log(
    "signed:", signed.stats.input.chunks, "input chunks,",
    signed.stats.output.chunks, "output chunks",
  );

  // ---- Incremental verify: collect plaintext without a sink ----
  const verified = verifyStream(ffi, {
    input: chunks(concat(signedParts), 16 * 1024),
  });
  console.log("verified:", verified.signatures[0]?.valid);
  console.log("plaintext matches:", concat([verified.plaintext!]).length === message.length);

  // ---- Detached streaming verification ----
  const detached = signStream(ffi, {
    input: chunks(message, 8 * 1024),
    mode: "detached",
    signers: [{ key: signer, options: { hash: "SHA-256" } }],
  });
  const detachedResult = verifyStream(ffi, {
    input: chunks(message, 8 * 1024),
    signature: detached.bytes,
  });
  console.log("detached valid:", detachedResult.signatures[0]?.valid);

  // ---- Encrypt / decrypt with password recipients ----
  const ciphertextParts: Uint8Array[] = [];
  const encrypted = encryptStream(ffi, {
    input: chunks(message, 16 * 1024),
    passwords: [{ password: "shared-secret", options: { hash: "SHA256" } }],
    output: (chunk) => {
      ciphertextParts.push(chunk.slice());
    },
  });
  const plaintextParts: Uint8Array[] = [];
  decryptStream(ffi, {
    input: chunks(concat(ciphertextParts), 16 * 1024),
    output: (chunk) => {
      plaintextParts.push(chunk.slice());
    },
  });
  console.log("encrypted bytes:", encrypted.stats.output.bytes);
  console.log("decrypted matches:", concat(plaintextParts).length === message.length);

  // ---- Typed async surface ----
  const session = new AsyncFfi(ffi);

  // Synchronous FFI work can be queued so it cannot overlap with operations.
  const queued = session.run((f) => f.keyring.publicKeyCount);
  console.log("queued task saw public keys:", await queued);

  const asyncSigned = await session.sign({
    input: chunks(message, 32 * 1024),
    signers: [{ key: signer, options: { hash: "SHA-256" } }],
  });
  const asyncVerified = await session.verify({ input: asyncSigned.bytes! });
  console.log("async sign + verify:", asyncVerified.signatures[0]?.valid);

  // Concurrent requests are serialized on the FFI and settle in call order.
  const [first, second] = await Promise.all([
    session.encrypt({
      input: chunks(message, 32 * 1024),
      passwords: [{ password: "shared-secret", options: { hash: "SHA256" } }],
    }),
    session.run(() => "second task ran after the encrypt"),
  ]);
  console.log("async encrypt bytes:", first.bytes!.length, "|", second);
  await session.idle();

  // ---- Error handling ----
  function* brokenChunks(): Generator<Uint8Array> {
    yield new Uint8Array(1024);
    throw new Error("source failed");
  }
  try {
    signStream(ffi, { input: brokenChunks(), signers: [{ key: signer }] });
  } catch (e) {
    if (e instanceof RnpStreamError) {
      console.log("stream error:", e.stage, e.code, e.cause);
    } else if (e instanceof RnpError) {
      console.log("rnp error:", e.code, e.message);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
