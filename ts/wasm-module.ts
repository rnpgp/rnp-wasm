/**
 * ts/wasm-module.ts
 * Loads the Emscripten-generated module.
 *
 * The build emits `dist/module.js` as ESM (Emscripten EXPORT_ES6=1). We locate
 * the `.wasm` beside it via the `locateFile` hook.
 */

import type { RnpModule } from "./module-types.js";

/**
 * Build variants that ship an Emscripten module in `dist/`. The default variant
 * is `dist/module.js`; every other variant is `dist/module-<variant>.js` (see
 * VARIANT_SUFFIX in scripts/build-bindings.sh).
 */
export const ModuleVariants = ["default", "pqc"] as const;
export type ModuleVariant = (typeof ModuleVariants)[number];

export interface InitOptions {
  /**
   * Override the URL used to fetch the .wasm file. By default, the loader
   * resolves `${import.meta.url}` → `./module.wasm`. Override for CDNs,
   * bundlers with custom asset paths, or for embedding the wasm as base64.
   */
  locateWasm?: (path: string) => string;

  /** Pre-instantiated WebAssembly.Memory (rarely needed). */
  memory?: WebAssembly.Memory;

  /**
   * Build variant to load. Defaults to `default`, i.e. `dist/module.js`. The
   * `pqc` variant loads `dist/module-pqc.js`, which is built with
   * `scripts/build.sh --variant pqc` and adds the post-quantum composites.
   * Loading a variant that was not built rejects with an import error.
   */
  variant?: ModuleVariant;
}

/**
 * One dynamic import per variant. The specifiers stay literal so bundlers and
 * `tsc` see one string per variant instead of a computed one.
 */
const MODULE_FACTORIES: Record<ModuleVariant, () => Promise<{ default: unknown }>> = {
  default: () => import("../dist/module.js"),
  pqc: () => import("../dist/module-pqc.js"),
};

/**
 * Dynamically imports the Embind module factory and instantiates it.
 *
 * The factory lives at `../dist/module.js` (ESM via EXPORT_ES6=1), or at
 * `../dist/module-<variant>.js` for a non-default variant. The actual file is
 * Emscripten-generated and untyped; we cast to the expected factory shape.
 */
export async function loadModule(opts: InitOptions = {}): Promise<RnpModule> {
  const variant = opts.variant ?? "default";
  if (!ModuleVariants.includes(variant)) {
    throw new Error(
      `initRnp: unknown variant '${variant}' (expected one of ${ModuleVariants.join(", ")})`,
    );
  }
  // The dynamic import path resolves to an Emscripten-generated, untyped file.
  // The ambient shim in ts/rnp-js-shim.d.ts declares the default export shape.
  const factory = ((await MODULE_FACTORIES[variant]()).default as (opts: Record<string, unknown>) => Promise<RnpModule>);

  const locateFile = (path: string): string => {
    if (path.endsWith(".wasm") && opts.locateWasm) {
      return opts.locateWasm(path);
    }
    return path;
  };

  return factory({
    locateFile,
    ...(opts.memory ? { INITIAL_MEMORY: opts.memory } : {}),
  });
}
