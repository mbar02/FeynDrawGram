/* =============================================================================
 * build/sync-wasm.mjs — Mirror the wasm-pack output into js/generated/wasm/
 * -----------------------------------------------------------------------------
 * wasm-pack writes its bundle into webapp/ts/generated/wasm/ (under tsc's
 * rootDir so tsc can resolve the .d.ts). But the compiled app loads from
 * webapp/js/, and tsc itself does NOT emit anything for .js files that are
 * already under generated/ — they look "external" to it. So at runtime
 * js/main.js's `import "./generated/wasm/engine.js"` would point at a path
 * that does not exist on disk.
 *
 * This script mirrors the wasm bundle (engine.js + engine.d.ts +
 * engine_bg.wasm) into js/generated/wasm/, keeping dev/dist resolution simple:
 * a single, consistent layout under js/. Idempotent — safe to run repeatedly.
 *
 * Run via `npm run build:wasm` (which runs wasm.mjs first, then this).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { existsSync, mkdirSync, cpSync, readdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const SRC = resolve(ROOT, "ts/generated/wasm");
const DST = resolve(ROOT, "js/generated/wasm");

/** Files produced by wasm-pack that the runtime needs alongside the JS shim. */
const NEEDED = ["engine.js", "engine_bg.wasm"];
/** Files we copy if present (purely for tsc/editor convenience). */
const OPTIONAL = ["engine.d.ts"];
/**
 * Directories produced by wasm-pack that the runtime needs as-is. The most
 * important one is `snippets/`, which holds the JS files generated from any
 * Rust `#[wasm_bindgen(inline_js = ...)]` attribute (we use one for the
 * event microtask dispatcher in events.rs). Without copying this folder
 * engine.js would import a path that doesn't exist under js/.
 */
const NEEDED_DIRS = ["snippets"];

function main() {
  if (!existsSync(SRC)) {
    throw new Error(
      `sync-wasm: source folder not found: ${SRC}\n` +
        `  Did you forget to run \`npm run build:wasm\`?`,
    );
  }

  mkdirSync(DST, { recursive: true });

  const present = new Set(readdirSync(SRC));
  let fileCount = 0;
  for (const name of NEEDED) {
    if (!present.has(name)) {
      throw new Error(
        `sync-wasm: missing required file ${name} in ${SRC}.\n` +
          `  Re-run \`wasm-pack build\` and check its output.`,
      );
    }
    cpSync(resolve(SRC, name), resolve(DST, name));
    fileCount += 1;
  }
  for (const name of OPTIONAL) {
    if (present.has(name)) {
      cpSync(resolve(SRC, name), resolve(DST, name));
      fileCount += 1;
    }
  }
  let dirCount = 0;
  for (const name of NEEDED_DIRS) {
    const srcDir = resolve(SRC, name);
    const dstDir = resolve(DST, name);
    if (!present.has(name) || !existsSync(srcDir)) continue;
    // Wipe the destination subtree first so removed snippets don't linger;
    // wasm-pack hashes inline_js into the dir name, so stale ones would
    // otherwise accumulate.
    rmSync(dstDir, { recursive: true, force: true });
    cpSync(srcDir, dstDir, { recursive: true });
    dirCount += 1;
  }

  console.log(
    `sync-wasm: copied ${fileCount} files + ${dirCount} subtrees into ` +
      `js/generated/wasm/`,
  );
}

main();
