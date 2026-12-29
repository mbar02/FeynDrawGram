/* =============================================================================
 * ui/snap/index.ts — Public surface of the snap module
 * -----------------------------------------------------------------------------
 * Re-exports just what callers outside `ui/snap/` should depend on. Keeps
 * `engine.ts` / `store.ts` / `targets.ts` / `primitives.ts` free to refactor
 * as internal detail.
 *
 * Usage: construct ONE `SnapStore(scene, viewState)` at bootstrap (it keeps
 * itself in sync with the scene's events from then on) and hand it to
 * `computeSnap(p, view, store)` on every pointer event. To move objects as a
 * block, take their `snapPointsOf` once and call `snapTranslation` instead.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

export { computeSnap, snapTranslation } from "./engine.js";
export { snapPointsOf } from "./targets.js";
export { SnapStore } from "./store.js";
export { SnapContext } from "./context.js";
export type { SnapExtraPoint } from "./context.js";
export type { SnapResult } from "./types.js";
