/**
 * Cross-binding OpenPGP conformance corpus runner (RNP conformance corpus v1).
 *
 * Reads conformance/v1/manifest.json and conformance/capabilities.json from the
 * repository root, then runs every manifest case whose operation and required
 * capability tags are declared and available at runtime. Cases that need a
 * feature the loaded build lacks (for example the post-quantum composites in
 * the default build variant) are skipped visibly with the case ID and reason.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rnp } from "./setup.js";
import {
  EncryptOperation,
  SecurityFlags,
  SecurityLevel,
  SignOperation,
  VerifyOperation,
  decrypt,
} from "../../ts/index.js";
import type { Ffi, Key, Rnp, VerifiedSignature } from "../../ts/index.js";
import { isPqcBuild } from "../../ts/pqc.js";

// ---- Manifest and capability declarations -------------------------------

interface ManifestOperation {
  id: string;
  description?: string;
}

interface ManifestRule {
  type: string;
  name: string;
  level: string | number;
  override?: boolean;
  from?: number;
}

interface ManifestExpect {
  fingerprint?: string;
  version?: number;
  algorithm?: string;
  userid?: string;
  subkey_algorithms?: string[];
  valid?: boolean;
  signer_fingerprint?: string;
  plaintext?: string;
  contains?: string[];
}

interface ManifestCase {
  id: string;
  operation: string;
  capabilities?: string[];
  certificate?: string;
  secret_key?: string;
  data?: string;
  signature?: string;
  ciphertext?: string;
  receipt?: string;
  rule?: ManifestRule;
  expect?: ManifestExpect;
  expect_error?: boolean;
}

interface Manifest {
  version: number;
  description?: string;
  plaintext?: string;
  operations: ManifestOperation[];
  cases: ManifestCase[];
}

interface Capabilities {
  binding: string;
  corpus_version: number;
  runner: string;
  features: string[];
  operations: Record<string, boolean>;
  notes?: string;
}

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CORPUS_DIR = join(REPO_ROOT, "conformance", "v1");
const MANIFEST_PATH = join(CORPUS_DIR, "manifest.json");
const CAPABILITIES_PATH = join(REPO_ROOT, "conformance", "capabilities.json");

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as Manifest;
const capabilities = JSON.parse(readFileSync(CAPABILITIES_PATH, "utf8")) as Capabilities;

// ---- Corpus helpers ------------------------------------------------------

function corpusPath(relpath: string): string {
  return join(CORPUS_DIR, relpath);
}

function corpusBytes(relpath: string): Uint8Array {
  return Uint8Array.from(readFileSync(corpusPath(relpath)));
}

function required<T>(value: T | undefined, field: string, caseId: string): T {
  if (value === undefined) {
    throw new Error(`${caseId}: manifest case lacks '${field}'`);
  }
  return value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withFfi<T>(fn: (ffi: Ffi) => T): T {
  const ffi = rnp().createFfi();
  try {
    return fn(ffi);
  } finally {
    ffi.destroy();
  }
}

async function withFfiAsync<T>(fn: (ffi: Ffi) => Promise<T>): Promise<T> {
  const ffi = rnp().createFfi();
  try {
    const result = await fn(ffi);
    return result;
  } finally {
    ffi.destroy();
  }
}

function loadCorpusFile(ffi: Ffi, relpath: string): void {
  using input = ffi.input(corpusBytes(relpath));
  ffi.keyring.load("GPG", input);
}

/** Locate the sole primary key loaded in the keyring (throws if not exactly one). */
async function loadedPrimary(ffi: Ffi): Promise<Key> {
  using iterator = ffi.keyring.identifiers("fingerprint");
  const primaries: Key[] = [];
  for await (const fingerprint of iterator) {
    const key = ffi.keyring.locate("fingerprint", fingerprint);
    if (!key) continue;
    if (key.isPrimary) {
      primaries.push(key);
    } else {
      key.destroy();
    }
  }
  if (primaries.length === 0) {
    throw new Error("no primary key loaded");
  }
  if (primaries.length > 1) {
    for (const key of primaries) key.destroy();
    throw new Error(`expected one primary key, found ${primaries.length}`);
  }
  return primaries[0]!;
}

function subkeyAlgorithms(key: Key): string[] {
  const algorithms: string[] = [];
  for (const subkey of key.subkeys()) {
    try {
      algorithms.push(subkey.algorithm);
    } finally {
      subkey.destroy();
    }
  }
  return algorithms;
}

// ---- Runtime capability detection ---------------------------------------

type FeatureTag = "crypto-refresh" | "pqc" | "aead" | "security-rules";

const KNOWN_FEATURES: readonly FeatureTag[] = [
  "crypto-refresh",
  "pqc",
  "aead",
  "security-rules",
];

interface RuntimeFeature {
  supported: boolean;
  detail: string;
}

interface VerificationOutcome {
  valid: boolean;
  signatures: readonly VerifiedSignature[];
  signerFingerprint?: string;
  creation?: number;
}

function probeFeature(tag: FeatureTag, loaded: Rnp): RuntimeFeature {
  try {
    switch (tag) {
      case "crypto-refresh": {
        const ed448 = loaded.supportsFeature("asymmetric", "ED448");
        const x448 = loaded.supportsFeature("asymmetric", "X448");
        return { supported: ed448 && x448, detail: `ED448=${ed448}, X448=${x448}` };
      }
      case "pqc": {
        const supported = isPqcBuild(loaded);
        return { supported, detail: `ML-KEM-768+X25519=${supported}` };
      }
      case "aead": {
        const ocb = loaded.supportsFeature("aead", "OCB");
        const gcm = loaded.supportsFeature("aead", "GCM");
        return { supported: ocb && gcm, detail: `OCB=${ocb}, GCM=${gcm}` };
      }
      case "security-rules": {
        const ffi = loaded.createFfi();
        try {
          const count = ffi.securityRuleCount();
          const sha1 = ffi.getSecurityRule("hash algorithm", "SHA1", {
            time: Math.floor(Date.now() / 1000),
            usage: "verify_data",
          });
          const supported = typeof ffi.addSecurityRule === "function"
            && count > 0
            && sha1.level < SecurityLevel.DEFAULT;
          return { supported, detail: `rules=${count}, SHA1 verify_data level=${sha1.level}` };
        } finally {
          ffi.destroy();
        }
      }
    }
  } catch (error) {
    return { supported: false, detail: `probe failed: ${errorMessage(error)}` };
  }
  return { supported: false, detail: "unknown feature tag" };
}

let runtimeFeatures: Record<FeatureTag, RuntimeFeature> | undefined;

function getRuntimeFeatures(): Record<FeatureTag, RuntimeFeature> {
  if (!runtimeFeatures) {
    const loaded = rnp();
    const detected = {} as Record<FeatureTag, RuntimeFeature>;
    for (const tag of KNOWN_FEATURES) {
      detected[tag] = probeFeature(tag, loaded);
    }
    runtimeFeatures = detected;
  }
  return runtimeFeatures;
}

// ---- Verification helpers -----------------------------------------------

function verifyDetachedBytes(
  ffi: Ffi,
  data: Uint8Array,
  signature: Uint8Array,
): VerificationOutcome {
  using dataInput = ffi.input(data);
  using signatureInput = ffi.input(signature);
  using op = VerifyOperation.createDetached(ffi, dataInput, signatureInput);
  const result = op.execute();
  const signatures = result.signatures;
  const valid = signatures.length > 0 && signatures.every((sig) => sig.valid);
  const signerSig = signatures.find((sig) => sig.valid) ?? signatures[0];
  let signerFingerprint: string | undefined;
  if (signerSig?.signerKeyid) {
    const signerKey = ffi.keyring.locate("keyid", signerSig.signerKeyid);
    if (signerKey) {
      try {
        signerFingerprint = signerKey.fingerprint;
      } finally {
        signerKey.destroy();
      }
    }
  }
  const outcome: VerificationOutcome = { valid, signatures };
  if (signerFingerprint !== undefined) outcome.signerFingerprint = signerFingerprint;
  if (signerSig !== undefined) outcome.creation = signerSig.creation;
  return outcome;
}

function assertVerification(testCase: ManifestCase, outcome: VerificationOutcome): void {
  const exp = testCase.expect ?? {};
  expect(outcome.valid, `${testCase.id}: signature validity`).toBe(exp.valid ?? true);
  if (exp.signer_fingerprint !== undefined) {
    expect(
      outcome.signerFingerprint?.toUpperCase(),
      `${testCase.id}: signer fingerprint`,
    ).toBe(exp.signer_fingerprint.toUpperCase());
  }
}

function assertCertificate(testCase: ManifestCase, key: Key): void {
  const exp = testCase.expect ?? {};
  if (exp.fingerprint !== undefined) {
    expect(key.fingerprint.toUpperCase(), `${testCase.id}: primary fingerprint`)
      .toBe(exp.fingerprint.toUpperCase());
  }
  if (exp.version !== undefined) {
    expect(key.version, `${testCase.id}: key version`).toBe(exp.version);
  }
  if (exp.algorithm !== undefined) {
    expect(key.algorithm.toUpperCase(), `${testCase.id}: primary algorithm`)
      .toBe(exp.algorithm.toUpperCase());
  }
  if (exp.userid !== undefined) {
    expect([...key.userIds()], `${testCase.id}: user IDs`).toContain(exp.userid);
  }
  if (exp.subkey_algorithms !== undefined) {
    const actual = subkeyAlgorithms(key).map((alg) => alg.toUpperCase()).sort();
    const expected = exp.subkey_algorithms.map((alg) => alg.toUpperCase()).sort();
    expect(actual, `${testCase.id}: subkey algorithms`).toEqual(expected);
  }
}

// ---- Operation handlers --------------------------------------------------

function signDetached(ffi: Ffi, signer: Key, data: Uint8Array): Uint8Array {
  using dataInput = ffi.input(data);
  using signatureOutput = ffi.output();
  using op = SignOperation.create(ffi, dataInput, signatureOutput, "detached")
    .addSignature(signer);
  op.execute();
  return signatureOutput.bytes();
}

function encryptData(
  ffi: Ffi,
  recipient: Key,
  data: Uint8Array,
  useAead: boolean,
): Uint8Array {
  using dataInput = ffi.input(data);
  using ciphertextOutput = ffi.output();
  using op = EncryptOperation.create(ffi, dataInput, ciphertextOutput)
    .addRecipient(recipient);
  if (useAead) op.aead("OCB");
  op.execute();
  return ciphertextOutput.bytes();
}

function decryptData(ffi: Ffi, ciphertext: Uint8Array): Uint8Array {
  using ciphertextInput = ffi.input(ciphertext);
  using plaintextOutput = ffi.output();
  decrypt(ffi, ciphertextInput, plaintextOutput);
  return plaintextOutput.bytes();
}

async function runParseCertificate(testCase: ManifestCase): Promise<void> {
  const certificate = required(testCase.certificate, "certificate", testCase.id);
  await withFfiAsync(async (ffi) => {
    loadCorpusFile(ffi, certificate);
    const key = await loadedPrimary(ffi);
    try {
      assertCertificate(testCase, key);
    } finally {
      key.destroy();
    }
  });
}

function runVerifyDetached(testCase: ManifestCase): void {
  const certificate = required(testCase.certificate, "certificate", testCase.id);
  const data = required(testCase.data, "data", testCase.id);
  const signature = required(testCase.signature, "signature", testCase.id);
  withFfi((ffi) => {
    loadCorpusFile(ffi, certificate);
    const outcome = verifyDetachedBytes(ffi, corpusBytes(data), corpusBytes(signature));
    assertVerification(testCase, outcome);
  });
}

function runVerifyReceipt(testCase: ManifestCase): void {
  const certificate = required(testCase.certificate, "certificate", testCase.id);
  const receipt = required(testCase.receipt, "receipt", testCase.id);
  const signature = required(testCase.signature, "signature", testCase.id);
  withFfi((ffi) => {
    loadCorpusFile(ffi, certificate);
    const receiptBytes = corpusBytes(receipt);
    const outcome = verifyDetachedBytes(ffi, receiptBytes, corpusBytes(signature));
    assertVerification(testCase, outcome);
    const receiptText = new TextDecoder().decode(receiptBytes);
    for (const needle of testCase.expect?.contains ?? []) {
      expect(receiptText, `${testCase.id}: receipt contains ${needle}`).toContain(needle);
    }
  });
}

async function runSignDetachedRoundtrip(testCase: ManifestCase): Promise<void> {
  const secretKeyPath = required(testCase.secret_key, "secret_key", testCase.id);
  const certificatePath = required(testCase.certificate, "certificate", testCase.id);
  const data = corpusBytes(required(testCase.data, "data", testCase.id));
  const signed = await withFfiAsync(async (ffi) => {
    loadCorpusFile(ffi, secretKeyPath);
    const signer = await loadedPrimary(ffi);
    try {
      if (signer.isLocked) signer.unlock("");
      return {
        signature: signDetached(ffi, signer, data),
        signerFingerprint: signer.fingerprint,
      };
    } finally {
      signer.destroy();
    }
  });
  withFfi((ffi) => {
    loadCorpusFile(ffi, certificatePath);
    const outcome = verifyDetachedBytes(ffi, data, signed.signature);
    assertVerification(testCase, outcome);
    expect(
      outcome.signerFingerprint?.toUpperCase(),
      `${testCase.id}: signer fingerprint matches signing key`,
    ).toBe(signed.signerFingerprint.toUpperCase());
  });
}

async function runEncryptDecryptRoundtrip(testCase: ManifestCase): Promise<void> {
  const certificatePath = required(testCase.certificate, "certificate", testCase.id);
  const secretKeyPath = required(testCase.secret_key, "secret_key", testCase.id);
  const data = corpusBytes(required(testCase.data, "data", testCase.id));
  const expected = corpusBytes(
    required(testCase.expect?.plaintext, "expect.plaintext", testCase.id),
  );
  const useAead = (testCase.capabilities ?? []).includes("aead");
  const ciphertext = await withFfiAsync(async (ffi) => {
    loadCorpusFile(ffi, certificatePath);
    const recipient = await loadedPrimary(ffi);
    try {
      return encryptData(ffi, recipient, data, useAead);
    } finally {
      recipient.destroy();
    }
  });
  const plaintext = withFfi((ffi) => {
    loadCorpusFile(ffi, secretKeyPath);
    return decryptData(ffi, ciphertext);
  });
  expect(plaintext, `${testCase.id}: recovered plaintext`).toEqual(expected);
  expect(plaintext, `${testCase.id}: original input`).toEqual(data);
}

function runDecrypt(testCase: ManifestCase): void {
  const secretKeyPath = required(testCase.secret_key, "secret_key", testCase.id);
  const ciphertextPath = required(testCase.ciphertext, "ciphertext", testCase.id);
  const expectedPath = testCase.expect_error === true
    ? undefined
    : required(testCase.expect?.plaintext, "expect.plaintext", testCase.id);
  const plaintext = withFfi((ffi) => {
    loadCorpusFile(ffi, secretKeyPath);
    return decryptData(ffi, corpusBytes(ciphertextPath));
  });
  if (expectedPath !== undefined) {
    expect(plaintext, `${testCase.id}: decrypted plaintext`)
      .toEqual(corpusBytes(expectedPath));
  }
}

function securityLevelValue(level: string | number): number {
  if (typeof level === "number") return level;
  switch (level.toLowerCase()) {
    case "prohibited": return SecurityLevel.PROHIBITED;
    case "insecure": return SecurityLevel.INSECURE;
    case "default": return SecurityLevel.DEFAULT;
    default: throw new Error(`unknown security level '${level}'`);
  }
}

function runPolicyOverride(testCase: ManifestCase): void {
  const certificate = required(testCase.certificate, "certificate", testCase.id);
  const data = required(testCase.data, "data", testCase.id);
  const signature = required(testCase.signature, "signature", testCase.id);
  const rule = required(testCase.rule, "rule", testCase.id);
  const level = securityLevelValue(rule.level);
  withFfi((ffi) => {
    loadCorpusFile(ffi, certificate);
    ffi.addSecurityRule(rule.type, rule.name, level, {
      override: rule.override === true,
      ...(rule.from !== undefined ? { from: rule.from } : {}),
    });
    const outcome = verifyDetachedBytes(ffi, corpusBytes(data), corpusBytes(signature));
    assertVerification(testCase, outcome);
    if (rule.override === true) {
      expect(outcome.valid, `${testCase.id}: override rule honored`).toBe(true);
      const when = outcome.creation ?? Math.floor(Date.now() / 1000);
      const state = ffi.getSecurityRule(rule.type, rule.name, {
        time: when,
        usage: "verify_data",
      });
      expect(state.level, `${testCase.id}: security rule level`).toBe(level);
      expect(
        state.flags & SecurityFlags.OVERRIDE,
        `${testCase.id}: security rule override flag`,
      ).toBe(SecurityFlags.OVERRIDE);
    }
  });
}

type CaseHandler = (testCase: ManifestCase) => Promise<void> | void;

const handlers: Record<string, CaseHandler> = {
  parse_certificate: runParseCertificate,
  verify_detached: runVerifyDetached,
  sign_detached_roundtrip: runSignDetachedRoundtrip,
  encrypt_decrypt_roundtrip: runEncryptDecryptRoundtrip,
  decrypt: runDecrypt,
  verify_receipt: runVerifyReceipt,
  policy_override: runPolicyOverride,
};

function unsupportedReason(testCase: ManifestCase): string | undefined {
  if (capabilities.operations[testCase.operation] !== true) {
    return `operation '${testCase.operation}' is not declared supported`;
  }
  if (!(testCase.operation in handlers)) {
    return `operation '${testCase.operation}' has no runner implementation`;
  }
  const runtime = getRuntimeFeatures();
  for (const tag of testCase.capabilities ?? []) {
    if (!capabilities.features.includes(tag)) {
      return `feature '${tag}' is not declared supported`;
    }
    const probe = KNOWN_FEATURES.includes(tag as FeatureTag)
      ? runtime[tag as FeatureTag]
      : undefined;
    if (!probe) {
      return `unknown feature tag '${tag}'`;
    }
    if (!probe.supported) {
      return `feature '${tag}' is unavailable in the loaded runtime (${probe.detail})`;
    }
  }
  return undefined;
}

// ---- Tests ---------------------------------------------------------------

describe("cross-binding conformance corpus metadata", () => {
  it("manifest declares corpus version 1 with unique case IDs", () => {
    expect(manifest.version).toBe(1);
    expect(manifest.cases.length).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (const testCase of manifest.cases) {
      expect(seen.has(testCase.id), `duplicate case id '${testCase.id}'`).toBe(false);
      seen.add(testCase.id);
    }
  });

  it("capabilities match the corpus version, runner and operations", () => {
    expect(capabilities.binding).toBe("rnp-wasm");
    expect(capabilities.corpus_version).toBe(manifest.version);
    expect(capabilities.runner).toBe("test/node/conformance.test.ts");
    for (const feature of capabilities.features) {
      expect(KNOWN_FEATURES, `unknown declared feature '${feature}'`).toContain(feature);
    }
    const manifestOps = manifest.operations.map((op) => op.id);
    expect(new Set(Object.keys(capabilities.operations))).toEqual(new Set(manifestOps));
    for (const op of manifestOps) {
      expect(typeof capabilities.operations[op], `operation '${op}' declaration`)
        .toBe("boolean");
    }
  });
});

describe("cross-binding conformance corpus v1", () => {
  for (const testCase of manifest.cases) {
    it(testCase.id, async (ctx) => {
      const reason = unsupportedReason(testCase);
      if (reason !== undefined) {
        // Write straight to stderr as well as the skip status: the default
        // Vitest reporter suppresses captured console output for skipped
        // tests, and a CI log should still show the case ID and reason.
        process.stderr.write(`[conformance] skipped ${testCase.id}: ${reason}\n`);
        return ctx.skip(reason);
      }
      const handler = handlers[testCase.operation];
      if (!handler) {
        throw new Error(
          `${testCase.id}: operation '${testCase.operation}' is not implemented by this runner`,
        );
      }
      if (testCase.expect_error === true) {
        let failed = false;
        try {
          await handler(testCase);
        } catch {
          failed = true;
        }
        if (!failed) {
          throw new Error(`${testCase.id}: expected the operation to fail`);
        }
        return;
      }
      await handler(testCase);
    });
  }
});
