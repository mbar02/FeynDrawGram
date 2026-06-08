/* =============================================================================
 * ui/snap/engine.ts — Pointer → snapped pointer
 * -----------------------------------------------------------------------------
 * One entry point: `computeSnap(p, view, scene)` takes a scene-space pointer
 * position and returns either a snapped pointer (with a small `reason` tag
 * useful for the statusbar / debug overlay) or the original passthrough
 * pointer.
 *
 * Decision rules (in order; first match wins):
 *
 *   1. Pull every candidate target (0-D and 1-D) within `radius`. Grid lines
 *      are part of the 1-D pool when `gridSnap !== 'none'` — they're
 *      flagged `isGrid` so the tiering in step 3 can distinguish them.
 *
 *   2. If ANY 0-D candidate is in range, the nearest 0-D wins. Endpoints,
 *      centers, midpoints — the points the user actually thinks about —
 *      always beat curve projections and intersections.
 *
 *   3. Else, pairwise intersections of the 1-D candidates, tiered:
 *        tier A = object × object        (highest priority)
 *        tier B = object × grid or grid × grid
 *      Inside a tier the crossing nearest to the pointer wins; tier A is
 *      preferred over tier B regardless of distance. Crossings outside
 *      `radius` from the pointer are discarded.
 *

 *   4. Else, nearest single 1-D candidate (perpendicular projection),
 *      OBJECT ONLY — grid lines never win alone. A single grid line
 *      would lock just one of the two coordinates to the grid, which
 *      is not what "snap to grid" means; the user wants whole grid
 *      NODES. So grid lines defer to step 5 when no object 1-D is in
 *      range.
 *
 *   5. Else, FORCED ROUND-TO-GRID — if `gridSnap !== 'none'`, quantize the
 *      pointer to the nearest grid node regardless of distance. This is a
 *      MODE, not a target: "snap to grid" means "the cursor lives on the
 *      grid" once nothing else has won.
 *
 *   6. Else, passthrough (no snap).
 *
 * Threshold: `view.snapThreshold` is in SCREEN pixels. It's divided by
 * `view.zoom` exactly ONCE per call to obtain a scene-unit radius — the
 * only place the engine deals with screen-vs-scene units. The same radius
 * applies uniformly to everything in steps 1-4, including grid lines.
 * Step 5 ignores the radius by design.
 *
 * `scene` is read as a flat list via `scene.listObjects()`; the result is
 * already shaped as `SceneObject[]` via the tsify-generated typing. We
 * normalize Maps→Objects with the same helper the renderer uses, since
 * serde-wasm-bindgen still emits structs as JS Maps by default.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type { Scene, SceneObject } from "../../generated/wasm/engine.js";
import { mapsToObjects } from "../svg-renderer.js";
import type { ViewStateData } from "../view-state.js";
import { intersect as intersectPair } from "./intersect.js";
import { gridTargetsFor, targetsForObject } from "./targets.js";
import type { SnapResult, SnapTarget0D, SnapTarget1D } from "./types.js";

/** A 0-D candidate retained from the pool, with its precomputed distance. */
interface Candidate0D {
  target: SnapTarget0D;
  distance: number;
}
/** A 1-D candidate retained from the pool, with its precomputed projection. */
interface Candidate1D {
  target: SnapTarget1D;
  distance: number;
  foot: Point;
  t: number;
}

/**
 * The single entry point. Convention: callers ALWAYS go through this — even
 * if they think they don't want snap right now, calling computeSnap is a
 * no-op when snap is fully disabled (returns the pointer with snapped:false).
 */
export function computeSnap(
  p: Point,
  view: ViewStateData,
  scene: Scene,
): SnapResult {
  // Threshold conversion: ONE division by zoom, in ONE place. Everything
  // downstream lives in scene units. Zooming in halves the scene-space
  // radius → the snap "feel" stays constant on screen at every zoom, and
  // zooming in gives the user finer precision for free.
  const radius = view.snapThreshold / view.zoom;
  if (!isFinite(radius) || radius <= 0) {
    return maybeForceToGrid(p, view);
  }

  // 1. Collect candidates in range.
  const { c0, c1 } = collect(p, view, scene, radius);

  // 2. Any 0-D candidate? Nearest 0-D wins.
  if (c0.length > 0) {
    let best = c0[0]!;
    for (let i = 1; i < c0.length; i++) {
      if (c0[i]!.distance < best.distance) best = c0[i]!;
    }
    return makeResult(best.target.point, best.target.label);
  }

  // 3. Pairwise intersections of 1-D candidates, with tiering.
  if (c1.length >= 2) {
    const hit = bestIntersection(c1, p, radius);
    if (hit !== null) return makeResult(hit.point, hit.reason);
  }

  // 4. Nearest single 1-D candidate — BUT grid lines never win alone.
  //    Rationale: when "snap to grid" is on, the user wants the cursor to
  //    sit on a GRID NODE, not on a single grid line (which would free
  //    one coordinate from the grid). Object 1-D's still win this branch;
  //    grid 1-D's just fall through to the forced round-to-grid in step
  //    5, which gives the user the grid node they actually want.
  const c1NonGrid = c1.filter((c) => c.target.isGrid !== true);
  if (c1NonGrid.length > 0) {
    let best = c1NonGrid[0]!;
    for (let i = 1; i < c1NonGrid.length; i++) {
      if (c1NonGrid[i]!.distance < best.distance) best = c1NonGrid[i]!;
    }
    return makeResult(best.foot, best.target.label, best.t);
  }

  // 5. Forced round-to-grid as a final fallback (no radius check).
  return maybeForceToGrid(p, view);
}

/**
 * Pairwise intersection branch. Returns the crossing closest to the pointer
 * in the HIGHEST non-empty tier (object × object beats anything that
 * involves a grid line). Tiers:
 *   A: both targets are object-derived
 *   B: at least one target is a grid line (object × grid, or grid × grid)
 * Crossings outside `radius` from the pointer are discarded in both tiers.
 * The reason string combines both labels so the debug overlay (when 5c-era
 * statusbar lands) can say e.g. "edge segment × grid horizontal".
 *
 * Complexity is O(N²) in the number of 1-D candidates. N is "1-D targets
 * already filtered to be within snap radius of the pointer", so the working
 * set is small (a handful at most), and the quadratic blow-up is fine.
 */
function bestIntersection(
  c1: Candidate1D[],
  p: Point,
  radius: number,
): { point: Point; reason: string } | null {
  let bestA: { point: Point; reason: string; d: number } | null = null;
  let bestB: { point: Point; reason: string; d: number } | null = null;

  for (let i = 0; i < c1.length; i++) {
    for (let j = i + 1; j < c1.length; j++) {
      const a = c1[i]!.target;
      const b = c1[j]!.target;
      const x = intersectPair(a, b, p);
      if (x === null) continue;
      const d = Math.hypot(x.x - p.x, x.y - p.y);
      if (d > radius) continue;
      const isMixed = a.isGrid === true || b.isGrid === true;
      const reason = `${a.label ?? a.shape} × ${b.label ?? b.shape}`;
      if (isMixed) {
        if (bestB === null || d < bestB.d) bestB = { point: x, reason, d };
      } else {
        if (bestA === null || d < bestA.d) bestA = { point: x, reason, d };
      }
    }
  }

  // Tier A wins unconditionally over tier B — that's the whole point of the
  // tiering: an object × object intersection is the user's likely target
  // even if a nearby object × grid intersection happens to be slightly
  // closer to the cursor.
  const winner = bestA ?? bestB;
  return winner === null ? null : { point: winner.point, reason: winner.reason };
}

/**
 * Step 5: forced round-to-grid. When the rest of the pipeline produced no
 * snap and `gridSnap !== 'none'`, the pointer is quantized to the nearest
 * grid node, regardless of distance. When grid snap is off (or the step is
 * non-positive), passthrough.
 */
function maybeForceToGrid(p: Point, view: ViewStateData): SnapResult {
  if (view.gridSnap === "none") return { point: p, snapped: false };
  const step =
    view.gridSnap === "fine" ? view.gridFineStep : view.gridCoarseStep;
  if (!(step > 0)) return { point: p, snapped: false };
  return makeResult(
    {
      x: Math.round(p.x / step) * step,
      y: Math.round(p.y / step) * step,
    },
    "grid quantize",
  );
}

/**
 * Builds a snapped SnapResult, omitting the optional fields entirely when
 * they have no value. With `exactOptionalPropertyTypes: true` declaring
 * `reason?: string` rejects `reason: undefined`, so an unconditional spread
 * (or assignment) of a possibly-undefined value won't type-check — hence
 * the conditional inclusion below.
 */
function makeResult(
  point: Point,
  reason: string | undefined,
  t?: number,
): SnapResult {
  const out: SnapResult = { point, snapped: true };
  if (reason !== undefined) out.reason = reason;
  if (t !== undefined) out.t = t;
  return out;
}

/* -------------------------------------------------------------------------- */
/* Candidate collection                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Walks the scene + grid, asks each contributor for its targets, and keeps
 * the ones within `radius`. 0-D and 1-D are returned separately so the
 * engine's decision rules stay obvious.
 *
 * Cost is O(N) in the number of scene objects per snap call. The renderer
 * already pays O(N) on every paint; this is the same order of magnitude and
 * a fraction of the work. If profiling later shows it as a hotspot, the
 * fix is a spatial index (quadtree) keyed by axis-aligned bounding boxes —
 * but that's premature for the diagram sizes the editor targets today.
 */
function collect(
  p: Point,
  view: ViewStateData,
  scene: Scene,
  radius: number,
): { c0: Candidate0D[]; c1: Candidate1D[] } {
  const c0: Candidate0D[] = [];
  const c1: Candidate1D[] = [];

  // serde-wasm-bindgen returns serde structs as JS Maps; normalize once so
  // downstream code can use dot-notation as the .d.ts suggests.
  const objects: SceneObject[] = (
    Array.from(scene.listObjects()) as unknown[]
  ).map((o) => mapsToObjects(o) as SceneObject);

  for (const obj of objects) {
    const { p0, p1 } = targetsForObject(obj, view);
    for (const t of p0) {
      const d = dist(p, t.point);
      if (d <= radius) c0.push({ target: t, distance: d });
    }
    for (const t of p1) {
      const r = t.closest(p);
      if (r.distance <= radius) {
        c1.push({ target: t, distance: r.distance, foot: r.foot, t: r.t });
      }
    }
  }

  // Grid contributes its own 1-D lines (at most two; marked isGrid:true).
  for (const t of gridTargetsFor(p, view)) {
    const r = t.closest(p);
    if (r.distance <= radius) {
      c1.push({ target: t, distance: r.distance, foot: r.foot, t: r.t });
    }
  }

  return { c0, c1 };
}

/** Euclidean distance between two points, in scene units. */
function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
