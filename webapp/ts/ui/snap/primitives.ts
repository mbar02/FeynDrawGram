/* =============================================================================
 * ui/snap/primitives.ts — 1-D snap primitives
 * -----------------------------------------------------------------------------
 * Four primitives suffice to cover everything the editor knows how to draw
 * today:
 *
 *   - LineTarget     infinite line through a point with a direction; used by
 *                    grid lines, Bezier tangent guide lines, and any future
 *                    "guide line" feature;
 *   - SegmentTarget  finite line segment from start to end; used for the
 *                    chord of a straight edge;
 *   - ArcTarget      circular arc from start to end with signed sagitta;
 *                    matches the Curvature::Arc encoding the engine already
 *                    uses, including the sign convention for which side of
 *                    the chord the arc bulges to;
 *   - BezierTarget   cubic Bezier with four control points (derived from
 *                    endpoints + start/end Tangent, mirroring how the
 *                    renderer builds Curvature::Bezier).
 *
 * Line / Segment / Arc all expose `closest(p)` in closed form. Bezier solves
 * the perpendicular-foot equation by subdivision + Newton: 16 buckets of t
 * give a coarse starting point (the bucket whose nearest control-polygon
 * vertex is closest to `p`), then a few Newton steps on
 *   f(t)  = (B(t) - p) · B'(t)
 *   f'(t) = |B'(t)|² + (B(t) - p) · B''(t)
 * converge to the local minimum of the distance.
 *
 * `intersect` is declared in types.ts but the dispatch lives in
 * `intersect.ts`; Bezier × anything still returns null pending 5c.
 * Distances and points are in scene units; the engine handles the threshold
 * conversion.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type { ClosestResult, Curve1DKind, SnapTarget1D } from "./types.js";

/* -------------------------------------------------------------------------- */
/* LineTarget — infinite line                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Infinite line through `origin` with direction `dir`. `dir` is NOT required
 * to be a unit vector — `closest` normalizes internally — but callers are
 * encouraged to pass a unit vector when convenient because it keeps the
 * cached length out of the inner loop.
 */
export class LineTarget implements SnapTarget1D {
  readonly kind = "1d" as const;
  readonly shape: Curve1DKind = "line";
  readonly label?: string;
  readonly isGrid?: boolean;

  /**
   * Direction unit vector, computed once at construction. Exposed for the
   * intersection routines in `intersect.ts`; treat as immutable.
   */
  readonly ux: number;
  readonly uy: number;

  constructor(
    readonly origin: Point,
    dir: Point,
    label?: string,
    isGrid = false,
  ) {
    const len = Math.hypot(dir.x, dir.y);
    // Degenerate direction: fall back to a horizontal line so the math
    // still produces a sensible (if useless) projection. Real callers won't
    // build a LineTarget with a zero direction.
    if (len === 0) {
      this.ux = 1;
      this.uy = 0;
    } else {
      this.ux = dir.x / len;
      this.uy = dir.y / len;
    }
    if (label !== undefined) this.label = label;
    if (isGrid) this.isGrid = true;
  }

  /**
   * Perpendicular projection onto an infinite line:
   *   t = (p - origin) . u            (signed scene-unit distance along u)
   *   foot = origin + t * u
   *   distance = |p - foot|
   */
  closest(p: Point): ClosestResult {
    const dx = p.x - this.origin.x;
    const dy = p.y - this.origin.y;
    const t = dx * this.ux + dy * this.uy;
    const foot = {
      x: this.origin.x + t * this.ux,
      y: this.origin.y + t * this.uy,
    };
    return {
      distance: Math.hypot(p.x - foot.x, p.y - foot.y),
      foot,
      t,
    };
  }
}

/* -------------------------------------------------------------------------- */
/* SegmentTarget — finite line segment                                        */
/* -------------------------------------------------------------------------- */

/**
 * Finite segment from `start` to `end`. The parameter `t` of `closest` is
 * clamped to [0,1] — a pointer falling perpendicularly off the ends snaps
 * to the corresponding endpoint of the segment.
 */
export class SegmentTarget implements SnapTarget1D {
  readonly kind = "1d" as const;
  readonly shape: Curve1DKind = "segment";
  readonly label?: string;

  constructor(
    readonly start: Point,
    readonly end: Point,
    label?: string,
  ) {
    if (label !== undefined) this.label = label;
  }

  /**
   * Closest point on a finite segment:
   *   1. project onto the supporting line: t = (p - a) . (b - a) / |b - a|^2;
   *   2. clamp t to [0,1];
   *   3. foot = a + t * (b - a).
   */
  closest(p: Point): ClosestResult {
    const ax = this.start.x;
    const ay = this.start.y;
    const bx = this.end.x;
    const by = this.end.y;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) {
      // Degenerate segment — treat as a point. Snap engine has dedicated
      // 0-D targets for this case; here we just behave gracefully.
      return {
        distance: Math.hypot(p.x - ax, p.y - ay),
        foot: { x: ax, y: ay },
        t: 0,
      };
    }
    let t = ((p.x - ax) * dx + (p.y - ay) * dy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const foot = { x: ax + t * dx, y: ay + t * dy };
    return {
      distance: Math.hypot(p.x - foot.x, p.y - foot.y),
      foot,
      t,
    };
  }

  /** A segment IS its polyline: just its two endpoints. */
  polyline(): Point[] {
    return [this.start, this.end];
  }
}

/* -------------------------------------------------------------------------- */
/* ArcTarget — circular arc                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Circular arc from `start` to `end` with signed `sagitta`. The sign
 * convention matches the SVG renderer (see svg-renderer.ts curvatureSubpathD):
 * positive sagitta bulges to one side of the chord, negative to the other.
 *
 * Geometry, derived from chord length L = |end - start| and signed sagitta s:
 *   r = (s^2 + (L/2)^2) / (2 |s|)              radius
 *   center = chord midpoint + n * (r - |s|),   n = unit perpendicular,
 *                                              direction picked from sign(s)
 *
 * `closest(p)` then projects p onto the CIRCLE, and clamps to the ANGULAR
 * range covered by the arc. The "angular clamp" requires comparing angles
 * mod 2π and is the only subtle part — we encode it as a t in [0,1] that
 * linearly parametrizes the arc from start to end, and reject candidates
 * outside.
 */
export class ArcTarget implements SnapTarget1D {
  readonly kind = "1d" as const;
  readonly shape: Curve1DKind = "arc";
  readonly label?: string;

  /** Computed once at construction so `closest` stays cheap to call. */
  private readonly cx: number;
  private readonly cy: number;
  private readonly r: number;
  /** Angle at start, in radians, around the center. */
  private readonly aStart: number;
  /** Signed angular span (delta) from start to end, in radians. */
  private readonly aSpan: number;

  constructor(
    readonly start: Point,
    readonly end: Point,
    readonly sagitta: number,
    label?: string,
  ) {
    if (label !== undefined) this.label = label;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const chord = Math.hypot(dx, dy);
    const s = sagitta;
    // Degenerate (zero chord or zero sagitta): collapse to a "line" through
    // start with horizontal direction — pathological inputs that real
    // callers won't construct (Edge with start == end is invalid; zero
    // sagitta is a straight line, handled by SegmentTarget).
    if (chord === 0 || s === 0) {
      this.cx = start.x;
      this.cy = start.y;
      this.r = 0;
      this.aStart = 0;
      this.aSpan = 0;
      return;
    }
    const half = chord / 2;
    const r = (s * s + half * half) / (2 * Math.abs(s));
    // Chord midpoint and perpendicular (rotated +90° in scene coords).
    const mx = (start.x + end.x) / 2;
    const my = (start.y + end.y) / 2;
    const px = -dy / chord;
    const py = dx / chord;
    // Center sits on the OPPOSITE side of the chord from the bulge,
    // at distance r - |s| from the chord midpoint.
    const sgn = s > 0 ? 1 : -1;
    const d = r - Math.abs(s);
    this.cx = mx - sgn * px * d;
    this.cy = my - sgn * py * d;
    this.r = r;

    // Compute aStart / aSpan by walking the arc through its TRUE
    // mid-point (chord midpoint + sagitta * perpendicular). The
    // mid-point unambiguously identifies which half-plane the arc lives
    // in, so we can always go via the short way on each of the two
    // half-arcs start→mid and mid→end — each ≤ 180° by construction —
    // and the total span has the right sign and magnitude for any arc,
    // INCLUDING those above 180° (where the previous "normalize then
    // flip for large-arc" approach put us on the wrong sweep). Earlier
    // bug: large arcs were parametrized over the COMPLEMENT of the
    // visible arc, so the snap engine accepted clicks on the wrong
    // half of the supporting circle.
    const midPx = mx + s * px;
    const midPy = my + s * py;
    const a0 = Math.atan2(start.y - this.cy, start.x - this.cx);
    const aMid = Math.atan2(midPy - this.cy, midPx - this.cx);
    const a1 = Math.atan2(end.y - this.cy, end.x - this.cx);
    const halfA = shortestSignedDelta(a0, aMid);
    const halfB = shortestSignedDelta(aMid, a1);
    this.aStart = a0;
    this.aSpan = halfA + halfB;
  }

  /**
   * Closest point on the arc:
   *   1. project pointer onto the supporting circle:
   *        foot_circle = center + r * (p - center) / |p - center|
   *   2. compute the angle of foot_circle around center;
   *   3. compute t = (angle - aStart) / aSpan, normalized to be comparable;
   *   4. if t in [0,1], take foot_circle; otherwise clamp to the nearer
   *      endpoint of the arc.
   *
   * The "normalize the angle" step is what makes the clamp behave when the
   * arc wraps past +π / -π — we re-base the angle relative to aStart and
   * unwrap it into the span's direction.
   */
  closest(p: Point): ClosestResult {
    if (this.r === 0) {
      // Degenerate; treat as the start point.
      return {
        distance: Math.hypot(p.x - this.start.x, p.y - this.start.y),
        foot: { x: this.start.x, y: this.start.y },
        t: 0,
      };
    }
    const vx = p.x - this.cx;
    const vy = p.y - this.cy;
    const vlen = Math.hypot(vx, vy);
    // Pointer at the center: any point on the arc is equidistant. Snap to
    // the start by convention.
    if (vlen === 0) {
      return {
        distance: this.r,
        foot: { x: this.start.x, y: this.start.y },
        t: 0,
      };
    }
    const ux = vx / vlen;
    const uy = vy / vlen;
    const candX = this.cx + this.r * ux;
    const candY = this.cy + this.r * uy;
    const candAngle = Math.atan2(candY - this.cy, candX - this.cx);

    // Re-base candAngle relative to aStart and unwrap into the span's
    // direction so a comparison with [0, |aSpan|] decides "inside the arc".
    let delta = candAngle - this.aStart;
    if (this.aSpan > 0) {
      while (delta < 0) delta += 2 * Math.PI;
      while (delta > 2 * Math.PI) delta -= 2 * Math.PI;
    } else {
      while (delta > 0) delta -= 2 * Math.PI;
      while (delta < -2 * Math.PI) delta += 2 * Math.PI;
    }
    const t = delta / this.aSpan; // signed division of two same-signed numbers
    if (t >= 0 && t <= 1) {
      return {
        distance: Math.hypot(p.x - candX, p.y - candY),
        foot: { x: candX, y: candY },
        t,
      };
    }
    // Pointer is "beyond" the arc; snap to the nearer endpoint.
    const dStart = Math.hypot(p.x - this.start.x, p.y - this.start.y);
    const dEnd = Math.hypot(p.x - this.end.x, p.y - this.end.y);
    return dStart <= dEnd
      ? { distance: dStart, foot: { x: this.start.x, y: this.start.y }, t: 0 }
      : { distance: dEnd, foot: { x: this.end.x, y: this.end.y }, t: 1 };
  }

  /** Center of the arc's supporting circle. Useful for intersection math. */
  center(): Point {
    return { x: this.cx, y: this.cy };
  }

  /** Radius of the arc's supporting circle. Useful for 5b. */
  radius(): number {
    return this.r;
  }

  /** Samples the arc as a polyline (for the generic intersection fallback). */
  polyline(): Point[] {
    if (this.r === 0) return [this.start, this.end];
    const N = 32;
    const pts: Point[] = [];
    for (let i = 0; i <= N; i++) {
      const a = this.aStart + (i / N) * this.aSpan;
      pts.push({
        x: this.cx + this.r * Math.cos(a),
        y: this.cy + this.r * Math.sin(a),
      });
    }
    return pts;
  }
}

/* -------------------------------------------------------------------------- */
/* BezierTarget — cubic Bezier curve                                          */
/* -------------------------------------------------------------------------- */

/**
 * Cubic Bezier with four control points. Constructed from the same
 * `(start, end, startTangent, endTangent)` quadruple the renderer uses for
 * `Curvature::Bezier`: the inner control points are the endpoints shifted
 * along their tangent vectors (angle + length, mirrored in
 * `svg-renderer.ts`).
 *
 * `closest(p)` solves the perpendicular-foot equation
 *   f(t) = (B(t) - p) · B'(t) = 0
 * with subdivision + Newton:
 *   1. evaluate the curve at `SUBDIV` evenly-spaced t's, pick the t
 *      whose B(t) is closest to `p` as the initial guess;
 *   2. run up to `NEWTON_MAX_ITERS` Newton steps; if it leaves [0,1]
 *      or diverges, fall back to the subdivision minimum;
 *   3. clamp endpoints if the best t lies outside [0,1].
 *
 * The cubic structure makes the math straightforward — `B'(t)` is a
 * quadratic Bezier, `B''(t)` is a linear Bezier — so each iteration is
 * a handful of multiplies. Sample density and iteration counts are
 * picked to be visually exact while keeping the snap loop cheap; tweak
 * if profiles show the inner loop dominating.
 */
export class BezierTarget implements SnapTarget1D {
  readonly kind = "1d" as const;
  readonly shape: Curve1DKind = "bezier";
  readonly label?: string;

  /** The four control points: start, inner1, inner2, end. */
  readonly p0: Point;
  readonly p1: Point;
  readonly p2: Point;
  readonly p3: Point;

  /** Number of t-buckets for the initial subdivision pass. */
  private static readonly SUBDIV = 16;
  /** Newton iterations after the subdivision pick. */
  private static readonly NEWTON_MAX_ITERS = 8;
  /** Squared movement-in-t threshold below which Newton stops early. */
  private static readonly NEWTON_T_EPS = 1e-8;

  constructor(
    start: Point,
    end: Point,
    startTangent: { angle: number; length: number },
    endTangent: { angle: number; length: number },
    label?: string,
  ) {
    if (label !== undefined) this.label = label;
    const aStart = (startTangent.angle * Math.PI) / 180;
    const aEnd = (endTangent.angle * Math.PI) / 180;
    this.p0 = start;
    this.p1 = {
      x: start.x + startTangent.length * Math.cos(aStart),
      y: start.y + startTangent.length * Math.sin(aStart),
    };
    this.p2 = {
      x: end.x + endTangent.length * Math.cos(aEnd),
      y: end.y + endTangent.length * Math.sin(aEnd),
    };
    this.p3 = end;
  }

  closest(p: Point): ClosestResult {
    // Coarse subdivision: pick the t with smallest distance from `p`.
    let bestT = 0;
    let bestDistSq = Infinity;
    const N = BezierTarget.SUBDIV;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const pt = this.evalPoint(t);
      const dx = pt.x - p.x;
      const dy = pt.y - p.y;
      const dsq = dx * dx + dy * dy;
      if (dsq < bestDistSq) {
        bestDistSq = dsq;
        bestT = t;
      }
    }

    // Newton refine on f(t) = (B(t) - p) · B'(t).
    let t = bestT;
    for (let i = 0; i < BezierTarget.NEWTON_MAX_ITERS; i++) {
      const bt = this.evalPoint(t);
      const dt = this.evalDeriv(t);
      const ddt = this.evalSecond(t);
      const dx = bt.x - p.x;
      const dy = bt.y - p.y;
      const f = dx * dt.x + dy * dt.y;
      const fPrime = dt.x * dt.x + dt.y * dt.y + dx * ddt.x + dy * ddt.y;
      if (Math.abs(fPrime) < 1e-12) break;
      const step = f / fPrime;
      const tNext = t - step;
      // Stay inside [0, 1]; if Newton wants out, give up and clamp.
      if (tNext < 0 || tNext > 1) {
        t = tNext < 0 ? 0 : 1;
        break;
      }
      const dStep = tNext - t;
      t = tNext;
      if (dStep * dStep < BezierTarget.NEWTON_T_EPS) break;
    }

    // Final clamp + check vs the subdivision minimum (Newton can land on a
    // saddle or a worse local minimum for very twisted curves).
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    const foot = this.evalPoint(t);
    let finalDsq = (foot.x - p.x) ** 2 + (foot.y - p.y) ** 2;
    if (finalDsq > bestDistSq + 1e-6) {
      // Newton drifted; fall back to the subdivision pick.
      t = bestT;
      const fb = this.evalPoint(t);
      finalDsq = (fb.x - p.x) ** 2 + (fb.y - p.y) ** 2;
      return {
        distance: Math.sqrt(finalDsq),
        foot: fb,
        t,
      };
    }
    return {
      distance: Math.sqrt(finalDsq),
      foot,
      t,
    };
  }

  /** Cubic Bezier point at parameter `t` ∈ [0, 1]. */
  private evalPoint(t: number): Point {
    const u = 1 - t;
    const b0 = u * u * u;
    const b1 = 3 * u * u * t;
    const b2 = 3 * u * t * t;
    const b3 = t * t * t;
    return {
      x: b0 * this.p0.x + b1 * this.p1.x + b2 * this.p2.x + b3 * this.p3.x,
      y: b0 * this.p0.y + b1 * this.p1.y + b2 * this.p2.y + b3 * this.p3.y,
    };
  }

  /** First derivative (a quadratic Bezier on the velocity control points). */
  private evalDeriv(t: number): Point {
    const u = 1 - t;
    const q0x = 3 * (this.p1.x - this.p0.x);
    const q0y = 3 * (this.p1.y - this.p0.y);
    const q1x = 3 * (this.p2.x - this.p1.x);
    const q1y = 3 * (this.p2.y - this.p1.y);
    const q2x = 3 * (this.p3.x - this.p2.x);
    const q2y = 3 * (this.p3.y - this.p2.y);
    return {
      x: u * u * q0x + 2 * u * t * q1x + t * t * q2x,
      y: u * u * q0y + 2 * u * t * q1y + t * t * q2y,
    };
  }

  /** Second derivative (a linear Bezier on the acceleration control points). */
  private evalSecond(t: number): Point {
    const r0x = 6 * (this.p2.x - 2 * this.p1.x + this.p0.x);
    const r0y = 6 * (this.p2.y - 2 * this.p1.y + this.p0.y);
    const r1x = 6 * (this.p3.x - 2 * this.p2.x + this.p1.x);
    const r1y = 6 * (this.p3.y - 2 * this.p2.y + this.p1.y);
    return {
      x: (1 - t) * r0x + t * r1x,
      y: (1 - t) * r0y + t * r1y,
    };
  }

  /** Samples the cubic as a polyline (for the generic intersection path). */
  polyline(): Point[] {
    const N = 32;
    const pts: Point[] = [];
    for (let i = 0; i <= N; i++) pts.push(this.evalPoint(i / N));
    return pts;
  }
}

/* -------------------------------------------------------------------------- */
/* EllipseTarget — closed (rotated) ellipse perimeter                         */
/* -------------------------------------------------------------------------- */

/**
 * A full ellipse perimeter centered at `center`, with half-axes `rx`/`ry`,
 * rotated by `rotationDeg` (degrees, matching the renderer's
 * `rotate(direction)` on the node group). Used to snap onto the BORDER of an
 * elliptical node (ellipse / otimes / ocross silhouettes).
 *
 * `closest(p)` transforms the pointer into the ellipse's local frame (rigid:
 * translate + rotate, so distances are preserved), finds the closest point on
 * the axis-aligned ellipse there (coarse angular sampling + a few Newton steps
 * on the squared-distance derivative — exact enough for snapping and cheap),
 * then maps the foot back to world space.
 *
 * Intersections with an EllipseTarget are NOT implemented: `intersect.ts`
 * returns null for any ellipse pair, so the engine falls back to perpendicular
 * projection — which is exactly "snap onto the border".
 */
export class EllipseTarget implements SnapTarget1D {
  readonly kind = "1d" as const;
  readonly shape: Curve1DKind = "ellipse";
  readonly label?: string;

  /** Rotation of the ellipse, in radians (public: intersect.ts needs it). */
  readonly rotationRad: number;

  constructor(
    readonly center: Point,
    readonly rx: number,
    readonly ry: number,
    rotationDeg: number,
    label?: string,
  ) {
    if (label !== undefined) this.label = label;
    this.rotationRad = (rotationDeg * Math.PI) / 180;
  }

  closest(p: Point): ClosestResult {
    if (this.rx <= 0 || this.ry <= 0) {
      return {
        distance: Math.hypot(p.x - this.center.x, p.y - this.center.y),
        foot: { x: this.center.x, y: this.center.y },
        t: 0,
      };
    }
    // World → local (undo translation, then undo rotation).
    const dx = p.x - this.center.x;
    const dy = p.y - this.center.y;
    const ic = Math.cos(-this.rotationRad);
    const is = Math.sin(-this.rotationRad);
    const lx = dx * ic - dy * is;
    const ly = dx * is + dy * ic;

    const local = closestOnAxisEllipse(this.rx, this.ry, lx, ly);

    // Local → world (re-apply rotation, then translation).
    const c = Math.cos(this.rotationRad);
    const s = Math.sin(this.rotationRad);
    const foot = {
      x: this.center.x + local.x * c - local.y * s,
      y: this.center.y + local.x * s + local.y * c,
    };
    return {
      distance: Math.hypot(p.x - foot.x, p.y - foot.y),
      foot,
      t: local.t,
    };
  }

  /**
   * Samples the full (rotated) ellipse as a CLOSED polyline for the generic
   * intersection fallback — the last point repeats the first so the closing
   * segment is included.
   */
  polyline(): Point[] {
    if (this.rx <= 0 || this.ry <= 0) return [this.center];
    const N = 48;
    const c = Math.cos(this.rotationRad);
    const s = Math.sin(this.rotationRad);
    const pts: Point[] = [];
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * 2 * Math.PI;
      const lx = this.rx * Math.cos(a);
      const ly = this.ry * Math.sin(a);
      pts.push({
        x: this.center.x + lx * c - ly * s,
        y: this.center.y + lx * s + ly * c,
      });
    }
    return pts;
  }
}

/**
 * Closest point on an axis-aligned ellipse (half-axes rx, ry, centered at the
 * origin) to the local point (px, py). Returns the foot and a parameter t in
 * [0,1) (= angle / 2π). Coarse angular sweep for a robust start, then Newton
 * on d/da(½·|E(a) − P|²) = 0.
 */
function closestOnAxisEllipse(
  rx: number,
  ry: number,
  px: number,
  py: number,
): { x: number; y: number; t: number } {
  const TWO_PI = 2 * Math.PI;
  const SAMPLES = 48;
  let bestA = Math.atan2(py * rx, px * ry); // decent analytic-ish seed
  let bestD = Infinity;
  for (let i = 0; i < SAMPLES; i++) {
    const a = (i / SAMPLES) * TWO_PI;
    const dx = rx * Math.cos(a) - px;
    const dy = ry * Math.sin(a) - py;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      bestA = a;
    }
  }
  let a = bestA;
  for (let i = 0; i < 8; i++) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    const dx = rx * c - px;
    const dy = ry * s - py;
    const xp = -rx * s;
    const yp = ry * c;
    const fp = dx * xp + dy * yp; // d/da of ½·dist²
    const fpp = xp * xp + dx * (-rx * c) + yp * yp + dy * (-ry * s);
    if (Math.abs(fpp) < 1e-9) break;
    const step = fp / fpp;
    a -= step;
    if (Math.abs(step) < 1e-7) break;
  }
  const t = ((a % TWO_PI) + TWO_PI) % TWO_PI / TWO_PI;
  return { x: rx * Math.cos(a), y: ry * Math.sin(a), t };
}

/**
 * Returns the SHORTEST signed angle from `from` to `to`, in (-π, π]. Used
 * to walk an arc as the sum of two half-arcs (start → mid → end) without
 * having to decide a-priori the sweep direction: each half is the
 * shortest way, and their sum gives the full signed span — small or
 * large, CCW or CW. Robust replacement for the older "normalize span to
 * (-π, π] then flip if large_arc" approach, which mis-parametrized arcs
 * above 180° onto the complementary side of the supporting circle.
 */
function shortestSignedDelta(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}
