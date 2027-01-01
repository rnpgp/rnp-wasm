import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { rnp, buildVariant } from "./setup.js";

/**
 * Verifies the prebuilt WASM artifact and its reproducible build metadata
 * (scripts/build-metadata.mjs, scripts/verify-build-metadata.mjs). Runs against
 * whichever variant the suite loaded (RNPWASM_VARIANT).
 */

interface ArtifactEntry {
  bytes: number;
  sha256: string;
}

interface BuildMetadata {
  schemaVersion: number;
  package: string;
  version: string;
  variant: string;
  repository: string;
  source: {
    commit: string | null;
    rnpCommit: string | null;
    rnpVersion: string;
    rnpVersionFull: string;
    rnpCommitTimestamp: number;
  };
  toolchain: {
    emscripten: string | null;
    emscriptenPinned: string | null;
    botan: string | null;
    jsonc: string | null;
    zlib: string | null;
    bzip2: string | null;
  };
  build: {
    variant: string;
    async: boolean;
    rnpCacheVars: Record<string, string>;
  };
  artifacts: Record<string, ArtifactEntry>;
}

const root = process.cwd();

function variantSuffix(): string {
  const variant = buildVariant();
  return variant === "default" ? "" : `-${variant}`;
}

function readMetadata(): BuildMetadata {
  const path = join(root, "dist", `build-metadata${variantSuffix()}.json`);
  expect(existsSync(path)).toBe(true);
  return JSON.parse(readFileSync(path, "utf8")) as BuildMetadata;
}

function dockerfileArg(name: string): string {
  const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");
  const match = new RegExp(`^ARG\\s+${name}=(\\S+)\\s*$`, "m").exec(dockerfile);
  if (!match?.[1]) throw new Error(`Dockerfile ARG ${name} not found`);
  return match[1];
}

function packageJson(): { name: string; version: string; files?: string[] } {
  return JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    name: string;
    version: string;
    files?: string[];
  };
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("prebuilt artifact build metadata", () => {
  it("records the loaded librnp version and matches package.json", () => {
    const metadata = readMetadata();
    const pkg = packageJson();
    const variant = buildVariant();

    expect(metadata.schemaVersion).toBe(1);
    expect(metadata.package).toBe(pkg.name);
    expect(metadata.version).toBe(pkg.version);
    expect(metadata.variant).toBe(variant);
    expect(metadata.build.variant).toBe(variant);
    expect(metadata.repository).toBe("https://github.com/rnpgp/rnp-wasm");

    expect(metadata.source.rnpVersion).toBe(rnp().versionString());
    expect(metadata.source.rnpVersionFull).toBe(rnp().versionStringFull());
    expect(metadata.source.rnpCommitTimestamp).toBe(rnp().versionCommitTimestamp());
    expect(metadata.source.rnpCommit).toMatch(/^[0-9a-f]{7,40}$/);
  });

  it("lists every artifact with a matching size and SHA-256", () => {
    const metadata = readMetadata();
    const suffix = variantSuffix();
    const required = [`module${suffix}.wasm`, `module${suffix}.js`];
    for (const name of required) {
      expect(metadata.artifacts[name]).toBeDefined();
    }
    expect(metadata.artifacts[`features${suffix}.json`]).toBeDefined();

    for (const [name, recorded] of Object.entries(metadata.artifacts)) {
      const path = join(root, "dist", name);
      expect(existsSync(path)).toBe(true);
      const bytes = readFileSync(path);
      expect(bytes.length).toBe(recorded.bytes);
      expect(sha256(bytes)).toBe(recorded.sha256);
    }
  });

  it("mirrors the pinned toolchain and variant feature flags", () => {
    const metadata = readMetadata();
    const variant = buildVariant();
    const variants = JSON.parse(
      readFileSync(join(root, "variants.json"), "utf8"),
    ) as Record<string, { rnp_cache_vars?: Record<string, string> }>;

    expect(metadata.toolchain.emscriptenPinned).toBe(dockerfileArg("EMSDK_VERSION"));
    expect(metadata.toolchain.emscripten).toBeTruthy();
    expect(metadata.toolchain.botan).toBe(
      process.env.BOTAN_VERSION ?? dockerfileArg("BOTAN_VERSION"),
    );
    expect(metadata.toolchain.jsonc).toBe(
      process.env.JSONC_VERSION ?? dockerfileArg("JSONC_VERSION"),
    );
    expect(metadata.toolchain.zlib).toBe(
      process.env.ZLIB_VERSION ?? dockerfileArg("ZLIB_VERSION"),
    );
    expect(metadata.toolchain.bzip2).toBe(
      process.env.BZIP2_VERSION ?? dockerfileArg("BZIP2_VERSION"),
    );
    expect(metadata.build.rnpCacheVars).toEqual(variants[variant]?.rnp_cache_vars ?? {});
    expect(metadata.build.async).toBe(false);
  });

  it("declares the prebuilt artifact, build metadata, and examples for the package", () => {
    const pkg = packageJson();
    expect(pkg.files).toContain("dist");
    expect(pkg.files).toContain("docs/examples");
    expect(existsSync(join(root, "docs/examples/streaming-and-async.ts"))).toBe(true);
    expect(existsSync(join(root, "docs/examples/README.md"))).toBe(true);
    const npmignore = readFileSync(join(root, ".npmignore"), "utf8");
    expect(npmignore).toContain("!dist/**");
    expect(npmignore).toContain("!docs/examples/**");
  });
});
