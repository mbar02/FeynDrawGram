/* =============================================================================
 * ui/snap/engine.ts — Pointer → snapped pointer (queries the SnapStore)
 * -----------------------------------------------------------------------------
 * Two entry points over the same rules:
 *   - `computeSnap(p, view, store)` takes a scene-space pointer position and
 *     returns either a snapped pointer (with a small `reason` tag useful for
 *     the statusbar / debug overlay) or the original passthrough pointer;
 *   - `snapTranslation(points, by, view, store)` snaps a group of objects that
 *     moves as a block (drag, paste), through any of its own snap points.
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
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { distance, type Point } from "../../core/geometry.js";
import type { ViewStateData } from "../view-state.js";
import { intersectAll } from "./intersect.js";
import { gridTargetsFor } from "./targets.js";
import type { SnapLine, SnapPoint, SnapStore } from "./store.js";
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

/** A point being snapped (`from`) and the target it would land on (`to`). */
interface SnapHit {
  from: Point;
  to: Point;
  d: number;
  label?: string | undefined;
  t?: number;
}

/**
 * Snaps ONE point, normally the pointer. Convention: callers ALWAYS go through
 * this or `snapTranslation` — even if they think they don't want snap right
 * now, calling it is a no-op when snap is fully disabled (returns the pointer
 * with snapped:false).
 */
export function computeSnap(
  p: Point,
  view: ViewStateData,
  store: SnapStore,
  ctx: SnapQueryContext = {},
): SnapResult {
  const hit = findSnap([p], view, store, ctx);
  return hit === null
    ? { point: p, snapped: false }
    : makeResult(hit.to, hit.label, hit.t);
}

/**
 * Snaps a rigid MOVE: given the translation `by` the user asked for, returns
 * the one that lands one of `points` (the snap points of what is moving, see
 * `snapPointsOf`) on its target. The nearest pair wins.
 */
export function snapTranslation(
  points: readonly Point[],
  by: Point,
  view: ViewStateData,
  store: SnapStore,
  ctx: SnapQueryContext = {},
): Point {
  const moved = points.map((p) => ({ x: p.x + by.x, y: p.y + by.y }));
  const hit = findSnap(moved, view, store, ctx);
  return hit === null
    ? by
    : { x: by.x + hit.to.x - hit.from.x, y: by.y + hit.to.y - hit.from.y };
}

/**
 * The decision rules of the file header, for any number of points that move
 * together. OBJECT targets (steps 1, 2A, 3) attract every point. The GRID
 * (2B, 4) attracts only the first one: a grid node is always near some point
 * of a large group, so letting them all compete would put the group nowhere
 * in particular.
 */
function findSnap(
  points: readonly Point[],
  view: ViewStateData,
  store: SnapStore,
  ctx: SnapQueryContext,
): SnapHit | null {
  const reference = points[0];
  if (reference === undefined) return null;
  const radius = SNAP_RADIUS_PX / view.zoom;
  if (!isFinite(radius) || radius <= 0) return roundToGrid(reference, view);

  // While dragging, the dragged object's targets are SUPPRESSED (it must not
  // snap to itself); its FIXED handles come back as explicit points below.
  // Entries gated by `minZoom` (node borders too small on screen) are skipped
  // HERE because the store is zoom-independent.
  const exclude = ctx.exclude ?? NO_EXCLUDE;
  const usable = (s: SnapPoint | SnapLine): boolean =>
    (s.minZoom === undefined || view.zoom >= s.minZoom) &&
    !(exclude.size > 0 && s.deps.some((d) => exclude.has(d)));

  // 1. Nearest stored OBJECT point. 2-tier-A. Nearest stored INTERSECTION.
  //    One scan over the points list serves both tiers.
  let object: SnapHit | null = null;
  let crossing: SnapHit | null = null;
  for (const sp of store.allPoints()) {
    if (!usable(sp)) continue;
    if (sp.kind === "object") {
      object = nearest(object, points, sp.point, radius, sp.label);
    } else {
      crossing = nearest(crossing, points, sp.point, radius, sp.label);
    }
  }
  // The dragged object's fixed handles (object-tier points, never suppressed).
  for (const ep of ctx.extraPoints ?? []) {
    object = nearest(object, points, ep.point, radius, ep.label);
  }
  if (object !== null) return object;
  if (crossing !== null) return crossing;

  // Stored lines passing within radius — needed by tier B and step 3.
  const lines = store.allLines().filter(usable);
  const linesNear = (from: Point): (SnapHit & { curve: SnapTarget1D })[] =>
    lines.flatMap(({ curve }) => {
      const { distance: d, foot: to, t } = curve.closest(from);
      return d <= radius ? [{ from, to, d, t, label: curve.label, curve }] : [];
    });
  const nearReference = linesNear(reference);

  // 2-tier-B. Lazy grid crossings: grid × stored lines, and grid × grid.
  const grids = gridTargetsFor(reference, view);
  const pairs: [SnapTarget1D, SnapTarget1D][] = [];
  for (const g of grids) {
    for (const { curve } of nearReference) pairs.push([g, curve]);
  }
  if (grids.length === 2) pairs.push([grids[0]!, grids[1]!]);
  let gridCrossing: SnapHit | null = null;
  for (const [a, b] of pairs) {
    const label = `${a.label ?? a.shape} × ${b.label ?? b.shape}`;
    for (const x of intersectAll(a, b)) {
      gridCrossing = nearest(gridCrossing, [reference], x, radius, label);
    }
  }
  if (gridCrossing !== null) return gridCrossing;

  // 3. Perpendicular projection onto the nearest stored line.
  const projections = [...nearReference, ...points.slice(1).flatMap(linesNear)];
  if (projections.length > 0) {
    return projections.reduce((best, h) => (h.d < best.d ? h : best));
  }

  // 4. Forced round-to-grid as a final fallback (no radius check).
  return roundToGrid(reference, view);
}

/** The nearer of `best` and the hit of the point of `points` closest to the
 *  target `to`, if that one is within `radius`. */
function nearest(
  best: SnapHit | null,
  points: readonly Point[],
  to: Point,
  radius: number,
  label: string | undefined,
): SnapHit | null {
  for (const from of points) {
    const d = distance(from, to);
    if (d <= radius && (best === null || d < best.d)) {
      best = { from, to, d, label };
    }
  }
  return best;
}

/**
 * Step 4: forced round-to-grid. When the rest of the pipeline produced no
 * snap and `gridSnap !== 'none'`, the point is quantized to the nearest
 * grid node, regardless of distance. When grid snap is off (or the step is
 * non-positive), null = passthrough.
 */
function roundToGrid(from: Point, view: ViewStateData): SnapHit | null {
  if (view.gridSnap === "none") return null;
  const step =
    view.gridSnap === "fine" ? view.gridFineStep : view.gridCoarseStep;
  if (!(step > 0)) return null;
  const to = {
    x: Math.round(from.x / step) * step,
    y: Math.round(from.y / step) * step,
  };
  return { from, to, d: distance(from, to), label: "grid quantize" };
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
