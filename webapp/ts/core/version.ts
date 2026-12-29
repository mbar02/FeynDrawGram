/* =============================================================================
 * core/version.ts — The app/file-format version (single source of truth)
 * -----------------------------------------------------------------------------
 * MAJOR.MINOR as a NUMBER, not a string: version checks are plain float
 * comparisons (`doc.version > APP_VERSION`), which is also convenient for
 * consumers like Typst. Saved projects carry this number; the loader
 * dispatches on it (see ui/actions.ts):
 *
 *   - no `format`/`version` info → legacy 1.0 document → ui/import-v1.ts;
 *   - version ≤ APP_VERSION      → native format, load as-is;
 *   - version > APP_VERSION      → warn, then best-effort load with current
 *                                  conventions (unknown fields are ignored).
 *
 * The build reads this constant too: codegen appends `?v=<APP_VERSION>` to the
 * css/js URLs in the generated index.html, so releasing a new version makes
 * every browser re-fetch the libraries instead of serving stale cache.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/** Current application + file-format version (major.minor as a float). */
export const APP_VERSION = 2.0;
