/* =============================================================================
 * build/wasm.mjs — Compile the engine without local paths in the binary
 * -----------------------------------------------------------------------------
 * rustc writes the path of a source file next to every place that can panic,
 * including the sources of the dependencies and of the standard library. Those
 * live in the home folder, so a plain build publishes the user name and the
 * folder layout of the machine. The flags below replace those folders with
 * neutral names.
 *
 * They are set here and not in .cargo/config.toml because the folders have to
 * be found on the machine that builds.
 *
 * Run via `npm run build:wasm`.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const HOME = homedir();
const CARGO_HOME = process.env.CARGO_HOME ?? resolve(HOME, ".cargo");
const RUST_SYSROOT = execFileSync("rustc", ["--print", "sysroot"], {
  encoding: "utf8",
}).trim();

/** Local folder → name written in the binary. The last match wins, so the home
 *  folder, which usually contains the others, comes first. */
const PUBLIC_NAMES = [
  [HOME, "/home"],
  [CARGO_HOME, "/cargo"],
  [RUST_SYSROOT, "/rust"],
  [ROOT, "/feyndrawgram"],
];

const flags = PUBLIC_NAMES.map(
  ([folder, name]) => `--remap-path-prefix=${folder}=${name}`,
);

execFileSync(
  "wasm-pack",
  [
    ...["build", "engine"],
    ...["--target", "web"],
    ...["--out-dir", "../ts/generated/wasm"],
    ...["--out-name", "engine"],
  ],
  {
    cwd: ROOT,
    stdio: "inherit",
    // Unlike RUSTFLAGS, this one allows spaces in the paths.
    env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") },
  },
);
