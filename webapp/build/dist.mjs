/* =============================================================================
 * build/dist.mjs — Produce a clean, deploy-ready dist/ folder
 * -----------------------------------------------------------------------------
 * Output (only what the browser needs, minified):
 *   dist/index.html   cleaned HTML (comments stripped, links -> app.css/app.js)
 *   dist/app.css      all CSS @imports bundled into one minified file
 *   dist/app.js       all JS modules bundled into one minified file
 *   dist/images/...   copied as-is
 *
 * NOT included: TypeScript sources, .mjs build scripts, config/*.yaml,
 * ts/generated, sourcemaps, node_modules.
 *
 * Prerequisites (run by `npm run dist`): codegen + tsc have already produced
 * the static index.html and js/. This script only bundles + minifies + copies.
 *
 * Run:  node build/dist.mjs   (or: npm run dist)
 * ========================================================================== */

import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  cpSync,
  existsSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { readAppVersion } from "./version.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DIST = resolve(ROOT, "dist");

const JS_ENTRY = resolve(ROOT, "js/main.js");
const CSS_ENTRY = resolve(ROOT, "css/main.css");
const HTML_SRC = resolve(ROOT, "index.html");
const IMAGES_SRC = resolve(ROOT, "images");
// The wasm-pack output is mirrored into js/generated/wasm/ by sync-wasm.mjs,
// which is what dev and dist both consume. Pick it up from there.
const WASM_SRC = resolve(ROOT, "js/generated/wasm/engine_bg.wasm");

/* -------------------------------------------------------------------------- */

async function bundleJs() {
  await esbuild.build({
    entryPoints: [JS_ENTRY],
    bundle: true,
    minify: true,
    format: "esm",
    target: ["es2020"],
    sourcemap: false,
    legalComments: "none",
    outfile: resolve(DIST, "app.js"),
  });
}

async function bundleCss() {
  await esbuild.build({
    entryPoints: [CSS_ENTRY],
    bundle: true, // resolves the @import chain in main.css
    minify: true,
    sourcemap: false,
    legalComments: "none",
    loader: { ".css": "css" },
    outfile: resolve(DIST, "app.css"),
  });
}

/**
 * Cleans index.html for production:
 *   - strip HTML comments (incl. the FDG markers), keeping the static markup;
 *   - rewrite css/main.css -> app.css and js/main.js -> app.js;
 *   - drop build-only data-keep attributes;
 *   - collapse the blank lines left behind.
 */
function cleanHtml() {
  let html = readFileSync(HTML_SRC, "utf8");

  // Remove HTML comments (non-greedy, across newlines).
  html = html.replace(/<!--[\s\S]*?-->/g, "");

  // Rewrite asset references to the bundled files, keeping the cache-busting
  // `?v=<version>` (codegen stamped it on the dev URLs; the deployed site
  // needs it just the same so a release forces a re-fetch).
  const v = readAppVersion();
  html = html.replace(/href="css\/main\.css[^"]*"/g, `href="app.css?v=${v}"`);
  html = html.replace(/src="js\/main\.js[^"]*"/g, `src="app.js?v=${v}"`);

  // Remove build-only attributes.
  html = html.replace(/\s+data-keep(?=[\s>])/g, "");

  // Collapse runs of blank lines and trim trailing spaces per line.
  html = html
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n{2,}/g, "\n");

  writeFileSync(resolve(DIST, "index.html"), html.trim() + "\n", "utf8");
}

function copyImages() {
  if (existsSync(IMAGES_SRC)) {
    cpSync(IMAGES_SRC, resolve(DIST, "images"), { recursive: true });
  }
}

/**
 * Copies the WASM binary next to the bundled app.js. esbuild bundles the JS
 * shim (engine.js) into app.js; the shim resolves engine_bg.wasm via
 * `new URL("engine_bg.wasm", import.meta.url)`, which means "the URL of the
 * importing module" — i.e. app.js itself in dist/. So placing the .wasm next
 * to app.js is all the relative path needs to work.
 */
function copyWasm() {
  if (existsSync(WASM_SRC)) {
    cpSync(WASM_SRC, resolve(DIST, "engine_bg.wasm"));
  } else {
    console.warn(
      "dist: js/generated/wasm/engine_bg.wasm not found — did you run " +
        "`npm run build:wasm`?",
    );
  }
}

async function main() {
  if (!existsSync(JS_ENTRY)) {
    throw new Error("dist: js/main.js not found — run `npm run build` first.");
  }
  if (!existsSync(HTML_SRC)) {
    // index.html is a build artifact generated from index.template.html.
    throw new Error(
      "dist: index.html not found — run `npm run codegen` first.",
    );
  }

  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });

  await Promise.all([bundleJs(), bundleCss()]);
  cleanHtml();
  copyImages();
  copyWasm();

  console.log(
    "dist: wrote dist/{index.html, app.css, app.js, engine_bg.wasm, images/}",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
