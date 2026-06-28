/* =============================================================================
 * ui/snap/index.ts — Public surface of the snap module
 * -----------------------------------------------------------------------------
 * Re-exports just what callers outside `ui/snap/` should depend on. Keeps
 * `engine.ts` / `store.ts` / `targets.ts` / `primitives.ts` free to refactor
 * as internal detail.
 *
 * Usage: construct ONE `SnapStore(scene, viewState)` at bootstrap (it keeps
 * itself in sync with the scene's events from then on) and hand it to
 * `computeSnap(p, view, store)` on every pointer event.
 * ========================================================================== */

export { computeSnap } from "./engine.js";
export { SnapStore } from "./store.js";
export { SnapContext } from "./context.js";
export type { SnapExtraPoint } from "./context.js";
export type { SnapResult } from "./types.js";
