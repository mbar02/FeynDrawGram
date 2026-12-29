/* =============================================================================
 * build/version.mjs — Reads APP_VERSION from ts/core/version.ts (build-time)
 * -----------------------------------------------------------------------------
 * The version lives in ONE place (ts/core/version.ts, a major.minor float);
 * the build scripts read it here to stamp `?v=<version>` cache-busting query
 * strings onto the css/js URLs — so releasing a new version makes browsers
 * re-fetch the libraries instead of serving stale cache.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const VERSION_TS = resolve(__dirname, "..", "ts/core/version.ts");

/** The app version (e.g. "2.0") as written in ts/core/version.ts. */
export function readAppVersion() {
  const src = readFileSync(VERSION_TS, "utf8");
  const m = /APP_VERSION\s*=\s*([0-9]+(?:\.[0-9]+)?)/.exec(src);
  if (!m) {
    throw new Error("version: APP_VERSION not found in ts/core/version.ts");
  }
  return m[1];
}
