/* =============================================================================
 * ui/snap/engine.ts — Pointer → snapped pointer (queries the SnapStore)
 * -----------------------------------------------------------------------------
 * One entry point: `computeSnap(p, view, store)` takes a scene-space pointer
 * position and returns either a snapped pointer (with a small `reason` tag
 * useful for the statusbar / debug overlay) or the original passthrough
 * pointer.
 *
 * All object-derived geometry is PRECOMPUTED in the SnapStore (store.ts):
 * points, lines, and every line×line intersection, maintained incrementally
 * from scene events. The engine is a pure QUERY over those lists plus the
 * grid, which is handled lazily here (infinite lines can't be stored):
 *
 *   1. Nearest stored OBJECT point within radius (endpoints, centers,
 *      midpoints — the points the user actually thinks about) wins.
 *
 *   2. Else, intersections, tiered:
 *        tier A = stored object × object crossings (precomputed points);
 *        tier B = lazy grid crossings — the (≤2) grid lines through the
 *                 pointer's cell, intersected on the fly with the stored
 *                 lines that pass within radius, plus the grid × grid node.
 *      Inside a tier the crossing nearest to the pointer wins; tier A beats
 *      tier B regardless of distance. Crossings beyond `radius` are ignored.
 *
 *   3. Else, perpendicular projection onto the nearest stored line within
 *      radius. (Stored lines are object-derived by construction; single grid
 *      lines never win alone — a lone grid line would lock only one
 *      coordinate, which is not what "snap to grid" means.)
 *
 *   4. Else, FORCED ROUND-TO-GRID — if `gridSnap !== 'none'`, quantize the
 *      pointer to the nearest grid node regardless of distance. A MODE, not
 *      a target: "snap to grid" means "the cursor lives on the grid" once
 *      nothing else has won.
 *
 *   5. Else, passthrough (no snap).
 *
 * Threshold: a FIXED `SNAP_RADIUS_PX` in SCREEN pixels, divided by `view.zoom`
 * exactly ONCE per call to obtain a scene-unit radius — the only place the
 * engine deals with screen-vs-scene units.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type { ViewStateData } from "../view-state.js";
import { intersectAll } from "./intersect.js";
import { gridTargetsFor } from "./targets.js";
import type { SnapStore } from "./store.js";
import type { SnapExtraPoint } from "./context.js";
import type { SnapResult, SnapTarget1D } from "./types.js";

/** Per-drag context: object ids whose targets are suppressed (the dragged
 *  object shouldn't snap to itself) + the fixed handles re-added as points. */
export interface SnapQueryContext {
  exclude?: ReadonlySet<string>;
  extraPoints?: readonly SnapExtraPoint[];
}

const NO_EXCLUDE: ReadonlySet<string> = new Set();

/** Fixed snap radius, in SCREEN pixels (converted to scene units per call by
 *  dividing by zoom). Was a user setting; now constant by owner request. */
const SNAP_RADIUS_PX = 12;

/**
 * The single entry point. Convention: callers ALWAYS go through this — even
 * if they think they don't want snap right now, calling computeSnap is a
 * no-op when snap is fully disabled (returns the pointer with snapped:false).
 */
export function computeSnap(
  p: Point,
  view: ViewStateData,
  store: SnapStore,
  ctx: SnapQueryContext = {},
): SnapResult {
  const radius = SNAP_RADIUS_PX / view.zoom;
  if (!isFinite(radius) || radius <= 0) {
    return maybeForceToGrid(p, view);
  }

  // While dragging, the dragged object's targets are SUPPRESSED (it must not
  // snap to itself); its FIXED handles come back as explicit points below.
  const exclude = ctx.exclude ?? NO_EXCLUDE;
  const extraPoints = ctx.extraPoints ?? [];
  const suppressed = (deps: readonly string[]): boolean =>
    exclude.size > 0 && deps.some((d) => exclude.has(d));

  // 1. Nearest stored OBJECT point. 2-tier-A. Nearest stored INTERSECTION.
  //    One scan over the points list serves both tiers. Entries gated by
  //    `minZoom` (node borders too small on screen) are skipped — the gate is
  //    resolved HERE because the store is zoom-independent.
  let bestObj: { point: Point; label?: string; d: number } | null = null;
  let bestIx:  { point: Point; label?: string; d: number } | null = null;
  for (const sp of store.allPoints()) {
    if (sp.minZoom !== undefined && view.zoom < sp.minZoom) continue;
    if (suppressed(sp.deps)) continue;
    const d = dist(p, sp.point);
    if (d > radius) continue;
    if (sp.kind === "object") {
      if (bestObj === null || d < bestObj.d) {
        bestObj = {
          point: sp.point,
          d,
          ...(sp.label !== undefined && { label: sp.label }),
        };
      }
    } else if (bestIx === null || d < bestIx.d) {
      bestIx = {
        point: sp.point,
        d,
        ...(sp.label !== undefined && { label: sp.label }),
      };
    }
  }
  // The dragged object's fixed handles (object-tier points, never suppressed).
  for (const ep of extraPoints) {
    const d = dist(p, ep.point);
    if (d > radius) continue;
    if (bestObj === null || d < bestObj.d) {
      bestObj = {
        point: ep.point,
        d,
        ...(ep.label !== undefined && { label: ep.label }),
      };
    }
  }
  if (bestObj !== null) return makeResult(bestObj.point, bestObj.label);
  if (bestIx !== null) return makeResult(bestIx.point, bestIx.label);

  // Stored lines passing within radius — needed by tier B and step 3. Same
  // query-time zoom gate as the points above.
  const candidates: {
    curve:    SnapTarget1D;
    distance: number;
    foot:     Point;
    t:        number;
  }[] = [];
  for (const sl of store.allLines()) {
    if (sl.minZoom !== undefined && view.zoom < sl.minZoom) continue;
    if (suppressed(sl.deps)) continue;
    const r = sl.curve.closest(p);
    if (r.distance <= radius) {
      candidates.push({
        curve:    sl.curve,
        distance: r.distance,
        foot:     r.foot,
        t:        r.t,
      });
    }
  }

  // 2-tier-B. Lazy grid crossings: grid × stored lines, and grid × grid.
  const grids = gridTargetsFor(p, view);
  if (grids.length > 0) {
    let bestB: { point: Point; reason: string; d: number } | null = null;
    const consider = (x: Point, a: SnapTarget1D, b: SnapTarget1D): void => {
      const d = dist(p, x);
      if (d > radius) return;
      if (bestB === null || d < bestB.d) {
        bestB = {
          point:  x,
          reason: `${a.label ?? a.shape} × ${b.label ?? b.shape}`,
          d,
        };
      }
    };
    for (const g of grids) {
      for (const c of candidates) {
        for (const x of intersectAll(g, c.curve)) consider(x, g, c.curve);
      }
    }
    if (grids.length === 2) {
      for (const x of intersectAll(grids[0]!, grids[1]!)) {
        consider(x, grids[0]!, grids[1]!);
      }
    }
    if (bestB !== null) {
      const b: { point: Point; reason: string; d: number } = bestB;
      return makeResult(b.point, b.reason);
    }
  }

  // 3. Perpendicular projection onto the nearest stored line.
  if (candidates.length > 0) {
    let best = candidates[0]!;
    for (let i = 1; i < candidates.length; i++) {
      if (candidates[i]!.distance < best.distance) best = candidates[i]!;
    }
    return makeResult(best.foot, best.curve.label, best.t);
  }

  // 4. Forced round-to-grid as a final fallback (no radius check).
  return maybeForceToGrid(p, view);
}

/**
 * Step 4: forced round-to-grid. When the rest of the pipeline produced no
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

/** Euclidean distance between two points, in scene units. */
function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
