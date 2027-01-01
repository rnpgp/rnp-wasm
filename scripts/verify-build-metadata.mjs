#!/usr/bin/env node
/**
 * scripts/verify-build-metadata.mjs
 *
 * Checks that the prebuilt artifact and its build metadata are present and
 * consistent before the package is published:
 *
 *   - dist/build-metadata[-<variant>].json exists and matches package.json
 *   - the module for the variant is listed in `artifacts`
 *   - every listed artifact exists in dist/ with the recorded size and SHA-256
 *   - librnp version metadata is populated
 *
 * Usage: node scripts/verify-build-metadata.mjs [variant]
 * Exit code 0 on success, 1 on any mismatch.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const distDir = join(repoRoot, "dist");
const variant = process.argv[2] || "default";
const suffix = variant === "default" ? "" : `-${variant}`;
const metadataPath = join(distDir, `build-metadata${suffix}.json`);

const errors = [];
function check(condition, message) {
  if (!condition) errors.push(message);
}

if (!existsSync(metadataPath)) {
  console.error(`verify-build-metadata: missing ${metadataPath}`);
  process.exit(1);
}

const packageJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
const metadata = JSON.parse(readFileSync(metadataPath, "utf8"));

check(metadata.schemaVersion === 1, `unsupported schemaVersion: ${metadata.schemaVersion}`);
check(metadata.package === packageJson.name,
  `package mismatch: metadata=${metadata.package} package.json=${packageJson.name}`);
check(metadata.version === packageJson.version,
  `version mismatch: metadata=${metadata.version} package.json=${packageJson.version}`);
check(metadata.variant === variant,
  `variant mismatch: metadata=${metadata.variant} expected=${variant}`);
check(Boolean(metadata.repository), "repository is missing");
check(typeof metadata.source?.rnpVersion === "string" && metadata.source.rnpVersion.length > 0,
  "source.rnpVersion is missing");
check(typeof metadata.source?.rnpVersionFull === "string" && metadata.source.rnpVersionFull.length > 0,
  "source.rnpVersionFull is missing");
check(Boolean(metadata.toolchain?.emscriptenPinned), "toolchain.emscriptenPinned is missing");
check(Boolean(metadata.toolchain?.botan), "toolchain.botan is missing");
check(Boolean(metadata.build?.rnpCacheVars), "build.rnpCacheVars is missing");

const artifacts = metadata.artifacts ?? {};
const wasmName = `module${suffix}.wasm`;
const jsName = `module${suffix}.js`;
check(wasmName in artifacts, `artifacts.${wasmName} is missing`);
check(jsName in artifacts, `artifacts.${jsName} is missing`);

for (const [name, expected] of Object.entries(artifacts)) {
  const path = join(distDir, name);
  if (!existsSync(path)) {
    errors.push(`artifact ${name} is missing from dist/`);
    continue;
  }
  if (!statSync(path).isFile()) {
    errors.push(`artifact ${name} is not a file`);
    continue;
  }
  const bytes = readFileSync(path);
  if (bytes.length !== expected.bytes) {
    errors.push(`artifact ${name}: size ${bytes.length} != recorded ${expected.bytes}`);
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== expected.sha256) {
    errors.push(`artifact ${name}: sha256 ${digest} != recorded ${expected.sha256}`);
  }
}

if (errors.length > 0) {
  for (const error of errors) console.error(`verify-build-metadata: ${error}`);
  process.exit(1);
}

console.log(
  `verify-build-metadata OK (${variant}): ${metadata.package}@${metadata.version}, ` +
    `librnp ${metadata.source.rnpVersionFull}, ` +
    `${Object.keys(artifacts).length} artifacts`,
);
