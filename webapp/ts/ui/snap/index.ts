/* =============================================================================
 * ui/snap/index.ts — Public surface of the snap module
 * -----------------------------------------------------------------------------
 * Re-exports just what callers outside `ui/snap/` should depend on. Keeps
 * `engine.ts` / `targets.ts` / `primitives.ts` free to refactor as internal
 * detail.
 * ========================================================================== */

export { computeSnap } from "./engine.js";
export type { SnapResult } from "./types.js";
