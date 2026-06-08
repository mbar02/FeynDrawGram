/* =============================================================================
 * ui/snap/types.ts — Snap target interfaces
 * -----------------------------------------------------------------------------
 * The snap engine works against TWO kinds of target:
 *
 *   - 0-D (point-like): node centers, edge endpoints, marker centers, the
 *     midpoint of a chord, Text positions. `distance(p)` is the Euclidean
 *     distance from the pointer to the fixed target point; `resolve(p)`
 *     ignores `p` and returns that point unchanged.
 *
 *   - 1-D (curve-like): infinite lines (Bezier tangent guide lines, grid
 *     lines), segments (chord of a straight edge), circular arcs (curvature
 *     Arc with non-zero sagitta) — and, in the future, generic Bezier
 *     curves. `closest(p)` returns the perpendicular foot together with the
 *     distance and the parametric t (so 5b's intersection branch can
 *     evaluate intersections without re-deriving the math), and `intersect`
 *     returns the closest crossing with another 1-D target (used by 5b).
 *
 * All distances and points are in SCENE units. The engine handles the
 * conversion of the screen-pixel threshold to scene units exactly once per
 * snap call, so target implementations never need to know about zoom.
 *
 * 5b will fill in `intersect` for the chosen primitive pairs (line/line,
 * line/segment, line/arc, segment/segment, segment/arc, arc/arc), and 5c
 * (later) will add a BezierTarget. The contract here is what those steps
 * commit to.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";

/** Discriminant for 1-D target shapes — used by the intersection dispatch. */
export type Curve1DKind = "line" | "segment" | "arc" | "bezier" | "ellipse";

/**
 * Result of "closest point on this curve" for a 1-D target. `t` is the
 * parametric coordinate on the curve in the natural parametrization of the
 * implementing primitive:
 *   - line: t in R, foot = origin + t * direction;
 *   - segment: t in [0,1] (already clamped), foot = start + t * (end - start);
 *   - arc: t in [0,1], 0 at the start of the arc and 1 at the end;
 *   - bezier: t in [0,1], standard de Casteljau parametrization.
 */
export interface ClosestResult {
  /** Euclidean distance from the pointer to the foot, in scene units. */
  distance: number;
  /** The perpendicular foot of the pointer onto the curve, in scene space. */
  foot: Point;
  /** The parametric coordinate of the foot on the curve. */
  t: number;
}

/** A point-like snap target. */
export interface SnapTarget0D {
  readonly kind: "0d";
  /** Where this target sits, in scene space. */
  readonly point: Point;
  /** Optional tag for debugging / UI badges later on (e.g. "node center"). */
  readonly label?: string;
}

/**
 * A curve-like snap target. Only `closest(p)` lives on the interface; the
 * pairwise intersection routine lives as a top-level dispatch in
 * `intersect.ts` (`intersect(a, b, near) → Point | null`) — that keeps a
 * primitive's surface minimal and avoids a circular import between
 * primitives and the intersection table.
 *
 * The dispatch returns the crossing nearest to `near` because two curves
 * can cross at multiple points (line meeting an arc, arc meeting arc).
 * When the two curves are coincident on a non-zero measure (collinear
 * lines, overlapping segments, concentric arcs with equal radii on
 * overlapping sweep), the dispatch returns null — the engine then falls
 * back to the single-curve projection, which matches the user's intuition
 * that an overlap behaves like one curve.
 */
export interface SnapTarget1D {
  readonly kind: "1d";
  readonly shape: Curve1DKind;
  /** Optional tag (e.g. "edge chord", "grid line", "tangent guide"). */
  readonly label?: string;
  /**
   * True when this target represents a grid line. Used by the engine to
   * tier intersections: object × object beats object × grid beats grid ×
   * grid in the "pairwise crossing" branch.
   */
  readonly isGrid?: boolean;
  closest(p: Point): ClosestResult;
}

/** Either kind. */
export type SnapTarget = SnapTarget0D | SnapTarget1D;

/**
 * What the engine returns to the caller: the resulting scene-space point,
 * plus a small reason string for the statusbar / debug overlay. `t` is
 * filled for 1-D snaps (so a tool can do something smart with it, e.g. the
 * EdgeTool keeping the dragged endpoint at parameter t on the curve). For
 * 0-D snaps it is undefined.
 */
export interface SnapResult {
  point: Point;
  /** True when the engine actually snapped; false means "passthrough". */
  snapped: boolean;
  reason?: string;
  t?: number;
}
