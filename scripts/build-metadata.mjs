#!/usr/bin/env node
/**
 * scripts/build-metadata.mjs
 *
 * Writes `dist/build-metadata.json` (or `dist/build-metadata-<variant>.json`)
 * describing the prebuilt WASM artifact that ships in the npm package:
 *
 *   - package name/version and build variant
 *   - librnp version/commit compiled into the module (read from the module
 *     itself via rnpVersionStringFull, so it cannot drift from the binary)
 *   - toolchain pins from the Dockerfile and the Emscripten compiler used
 *   - rnp feature flags from variants.json
 *   - size and SHA-256 of every emitted artifact (wasm, loader, feature
 *     snapshot)
 *
 * The output is deterministic: no timestamps, no host paths. A rebuild with
 * the same inputs and toolchain can be compared by hashing the artifacts and
 * diffing this file.
 *
 * Environment:
 *   VARIANT       build variant (default: "default")
 *   BUILD_ASYNC   "1" when built with --async (default: "0")
 *
 * With `--refresh-version`, only the `version` field of an existing metadata
 * file is updated from package.json (used by the workflow_dispatch release
 * path, which bumps package.json after the reusable build job has run).
 *
 * Invoked by scripts/package.sh. Verify the result with
 * scripts/verify-build-metadata.mjs.
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const distDir = join(repoRoot, "dist");
const variant = process.env.VARIANT || "default";
const suffix = variant === "default" ? "" : `-${variant}`;
const moduleBase = `module${suffix}`;
const packageJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));

if (process.argv.includes("--refresh-version")) {
  const outPath = join(distDir, `build-metadata${suffix}.json`);
  if (!existsSync(outPath)) {
    console.error(`build-metadata: missing ${outPath}; build the artifacts first`);
    process.exit(1);
  }
  const metadata = JSON.parse(readFileSync(outPath, "utf8"));
  metadata.version = packageJson.version;
  writeFileSync(outPath, `${JSON.stringify(metadata, null, 2)}\n`);
  console.log(`==> dist/build-metadata${suffix}.json version refreshed (${packageJson.version})`);
  process.exit(0);
}

function fail(message) {
  console.error(`build-metadata: ${message}`);
  process.exit(1);
}

function readJson(relativePath) {
  return JSON.parse(readFileSync(join(repoRoot, relativePath), "utf8"));
}

function git(args, cwd = repoRoot) {
  try {
    return execFileSync("git", ["-c", "safe.directory=*", "-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function dockerfileArg(name) {
  const dockerfile = readFileSync(join(repoRoot, "Dockerfile"), "utf8");
  const match = new RegExp(`^ARG\\s+${name}=(\\S+)\\s*$`, "m").exec(dockerfile);
  return match ? match[1] : null;
}

function hashFile(path) {
  const bytes = readFileSync(path);
  return {
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

function detectEmscripten() {
  try {
    const output = execFileSync("emcc", ["--version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const match = /(\d+\.\d+\.\d+)/.exec(output);
    if (match) return match[1];
    return output.split("\n")[0]?.trim() || null;
  } catch {
    return null;
  }
}

function embeddedCommit(versionFull) {
  if (typeof versionFull !== "string") return null;
  const match = /\.([0-9a-f]{7,40})$/i.exec(versionFull);
  return match ? match[1] : null;
}

async function runtimeInfo() {
  const wasmPath = join(distDir, `${moduleBase}.wasm`);
  const jsPath = join(distDir, `${moduleBase}.js`);
  if (!existsSync(wasmPath)) fail(`missing ${wasmPath}; run the bindings build first`);
  if (!existsSync(jsPath)) fail(`missing ${jsPath}; run the bindings build first`);

  let factory;
  try {
    const mod = await import(pathToFileURL(jsPath).href);
    factory = mod.default;
  } catch (error) {
    fail(`could not import ${jsPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
  let module;
  try {
    module = await factory({ locateFile: (path) => join(distDir, path) });
  } catch (error) {
    fail(`could not instantiate ${jsPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return {
    version: module.rnpVersionString(),
    versionFull: module.rnpVersionStringFull(),
    commitTimestamp: module.rnpVersionCommitTimestamp(),
  };
}

const variants = readJson("variants.json");
const runtime = await runtimeInfo();

const embedded = embeddedCommit(runtime.versionFull);
const rnpSourceDir = join(repoRoot, "third-party", "rnp");
let rnpCommit = null;
if (embedded) {
  rnpCommit = git(["rev-parse", "--verify", `${embedded}^{commit}`], rnpSourceDir) ?? embedded;
} else {
  rnpCommit = git(["rev-parse", "HEAD"], rnpSourceDir);
}

const artifacts = {};
collectArtifact(`${moduleBase}.wasm`);
collectArtifact(`${moduleBase}.js`);
if (existsSync(join(distDir, `features${suffix}.json`))) {
  collectArtifact(`features${suffix}.json`);
}

function collectArtifact(name) {
  const path = join(distDir, name);
  if (!existsSync(path)) fail(`missing artifact ${path}`);
  if (!statSync(path).isFile()) fail(`artifact ${path} is not a file`);
  artifacts[basename(name)] = hashFile(path);
}

const rnpCacheVars = variants[variant]?.rnp_cache_vars ?? {};
const metadata = {
  schemaVersion: 1,
  package: packageJson.name,
  version: packageJson.version,
  variant,
  repository: (packageJson.repository?.url ?? "").replace(/^git\+/, "").replace(/\.git$/, ""),
  source: {
    commit: git(["rev-parse", "HEAD"]),
    rnpCommit,
    rnpVersion: runtime.version,
    rnpVersionFull: runtime.versionFull,
    rnpCommitTimestamp: runtime.commitTimestamp,
  },
  toolchain: {
    emscripten: detectEmscripten() ?? dockerfileArg("EMSDK_VERSION"),
    emscriptenPinned: dockerfileArg("EMSDK_VERSION"),
    botan: process.env.BOTAN_VERSION || dockerfileArg("BOTAN_VERSION"),
    jsonc: process.env.JSONC_VERSION || dockerfileArg("JSONC_VERSION"),
    zlib: process.env.ZLIB_VERSION || dockerfileArg("ZLIB_VERSION"),
    bzip2: process.env.BZIP2_VERSION || dockerfileArg("BZIP2_VERSION"),
  },
  build: {
    variant,
    async: process.env.BUILD_ASYNC === "1",
    rnpCacheVars,
  },
  artifacts,
};

const outPath = join(distDir, `build-metadata${suffix}.json`);
writeFileSync(outPath, `${JSON.stringify(metadata, null, 2)}\n`);
console.log(`==> dist/build-metadata${suffix}.json written (${variant})`);
