/* =============================================================================
 * ui/snap/intersect.ts — Pairwise intersections of 1-D snap targets
 * -----------------------------------------------------------------------------
 * Closed-form intersection of every pair of primitive 1-D snap targets the
 * engine knows about: line × line, line × segment, line × arc, segment ×
 * segment, segment × arc, arc × arc. Plus a `null` stub for any pair that
 * involves a Bezier (5c will fill in line×bezier, segment×bezier, arc×bezier,
 * bezier×bezier via Bezier clipping).
 *
 * Each pair has at most two roots; when two are present, we return the one
 * nearest to the `near` hint (the pointer). When the two curves are
 * coincident on a non-zero measure (parallel collinear lines, overlapping
 * segments, identical/concentric arc on overlapping sweep), we return null
 * — the engine then falls back to the single-curve projection, which is the
 * intuitive behavior for an overlap.
 *
 * Dispatch is a small symmetric table indexed by `shape` (the discriminant
 * on `SnapTarget1D`). The dispatcher in `intersect()` handles both A×B and
 * B×A by swapping when needed, so each pair is implemented exactly once.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import { ArcTarget, BezierTarget, LineTarget, SegmentTarget } from "./primitives.js";
import type { Curve1DKind, SnapTarget1D } from "./types.js";

/**
 * Top-level entry: returns the crossing of `a` and `b` closest to `near`,
 * or null if there is no isolated crossing (no intersection, overlap, or
 * one of the curves is a Bezier in 5b).
 */
export function intersect(
  a: SnapTarget1D,
  b: SnapTarget1D,
  near: Point,
): Point | null {
  const pair: readonly [Curve1DKind, Curve1DKind] = [a.shape, b.shape];

  // bezier × bezier: left for future work (requires Bézier clipping).
  if (pair[0] === "bezier" && pair[1] === "bezier") return null;

  // Ellipse (node borders) participates as a projection-only 1-D target:
  // we don't compute its crossings, so any pair involving an ellipse returns
  // null and the engine falls back to perpendicular projection onto it.
  if (pair[0] === "ellipse" || pair[1] === "ellipse") return null;

  // Canonicalize: the smaller shape (by enum order line < segment < arc < bezier)
  // goes first, so we only implement one direction per pair. The mapping
  // is just an ordered tuple; swapping a/b is safe because each routine
  // is symmetric in its inputs.
  if (rank(a.shape) > rank(b.shape)) {
    return intersect(b, a, near);
  }

  if (a.shape === "line" && b.shape === "line") {
    return lineLine(a as LineTarget, b as LineTarget, near);
  }
  if (a.shape === "line" && b.shape === "segment") {
    return lineSegment(a as LineTarget, b as SegmentTarget, near);
  }
  if (a.shape === "line" && b.shape === "arc") {
    return lineArc(a as LineTarget, b as ArcTarget, near);
  }
  if (a.shape === "line" && b.shape === "bezier") {
    return lineBezier(a as LineTarget, b as BezierTarget, near);
  }
  if (a.shape === "segment" && b.shape === "segment") {
    return segmentSegment(a as SegmentTarget, b as SegmentTarget, near);
  }
  if (a.shape === "segment" && b.shape === "arc") {
    return segmentArc(a as SegmentTarget, b as ArcTarget, near);
  }
  if (a.shape === "segment" && b.shape === "bezier") {
    return segmentBezier(a as SegmentTarget, b as BezierTarget, near);
  }
  if (a.shape === "arc" && b.shape === "arc") {
    return arcArc(a as ArcTarget, b as ArcTarget, near);
  }
  if (a.shape === "arc" && b.shape === "bezier") {
    return arcBezier(a as ArcTarget, b as BezierTarget, near);
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Pair implementations                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Two infinite lines. The standard 2x2 system:
 *   a.origin + s*a.dir = b.origin + t*b.dir
 * The cross product of the directions is the determinant; if zero, the
 * lines are parallel — collinear (overlap) or genuinely parallel (no
 * intersection). In both cases we return null per the engine contract.
 */
function lineLine(a: LineTarget, b: LineTarget, _near: Point): Point | null {
  const adx = a.ux;
  const ady = a.uy;
  const bdx = b.ux;
  const bdy = b.uy;
  const det = adx * bdy - ady * bdx;
  if (Math.abs(det) < EPS) return null; // parallel or collinear
  const dx = b.origin.x - a.origin.x;
  const dy = b.origin.y - a.origin.y;
  const s = (dx * bdy - dy * bdx) / det;
  return { x: a.origin.x + s * adx, y: a.origin.y + s * ady };
}

/** Line ∩ segment: line/line then check `t in [0,1]` on the segment side. */
function lineSegment(
  a: LineTarget,
  b: SegmentTarget,
  near: Point,
): Point | null {
  // Reuse lineLine by representing the segment's supporting line as a
  // LineTarget. The segment direction is end - start.
  const dir = { x: b.end.x - b.start.x, y: b.end.y - b.start.y };
  const len = Math.hypot(dir.x, dir.y);
  if (len === 0) return null;
  const supporting = new LineTarget(b.start, dir);
  const p = lineLine(a, supporting, near);
  if (p === null) return null;
  // Parameter on segment: t = ((p - start) . dir) / |dir|^2
  const t = ((p.x - b.start.x) * dir.x + (p.y - b.start.y) * dir.y) / (len * len);
  if (t < -EPS || t > 1 + EPS) return null;
  return p;
}

/**
 * Line ∩ arc: substitute the line into the circle equation and solve a
 * quadratic. Then keep the roots that fall inside the arc's angular
 * range. Returns the root nearest to `near` (or null if none qualify).
 */
function lineArc(a: LineTarget, b: ArcTarget, near: Point): Point | null {
  const dx = a.ux;
  const dy = a.uy;
  const cx = b.center().x;
  const cy = b.center().y;
  const r = b.radius();
  if (r <= EPS) return null;
  // Vector from line origin to circle center.
  const fx = a.origin.x - cx;
  const fy = a.origin.y - cy;
  // |a.origin + s*dir - center|^2 = r^2 →
  //   (dx^2+dy^2) s^2 + 2(fx*dx+fy*dy) s + (fx^2+fy^2 - r^2) = 0
  // dir is a unit vector, so the quadratic coefficient is 1.
  const Bb = 2 * (fx * dx + fy * dy);
  const Cc = fx * fx + fy * fy - r * r;
  const disc = Bb * Bb - 4 * Cc;
  if (disc < -EPS) return null;
  const sqrtD = Math.sqrt(Math.max(0, disc));
  const s1 = (-Bb - sqrtD) / 2;
  const s2 = (-Bb + sqrtD) / 2;
  const candidates: Point[] = [
    { x: a.origin.x + s1 * dx, y: a.origin.y + s1 * dy },
    { x: a.origin.x + s2 * dx, y: a.origin.y + s2 * dy },
  ];
  return pickWithinArc(candidates, b, near);
}

/** Segment ∩ segment: line/line then `t in [0,1]` on BOTH sides. */
function segmentSegment(
  a: SegmentTarget,
  b: SegmentTarget,
  near: Point,
): Point | null {
  const adir = { x: a.end.x - a.start.x, y: a.end.y - a.start.y };
  const alen = Math.hypot(adir.x, adir.y);
  if (alen === 0) return null;
  const bdir = { x: b.end.x - b.start.x, y: b.end.y - b.start.y };
  const blen = Math.hypot(bdir.x, bdir.y);
  if (blen === 0) return null;
  const supA = new LineTarget(a.start, adir);
  const supB = new LineTarget(b.start, bdir);
  const p = lineLine(supA, supB, near);
  if (p === null) return null;
  const ta = ((p.x - a.start.x) * adir.x + (p.y - a.start.y) * adir.y) / (alen * alen);
  if (ta < -EPS || ta > 1 + EPS) return null;
  const tb = ((p.x - b.start.x) * bdir.x + (p.y - b.start.y) * bdir.y) / (blen * blen);
  if (tb < -EPS || tb > 1 + EPS) return null;
  return p;
}

/** Segment ∩ arc: line/arc with segment-range check on the line side. */
function segmentArc(a: SegmentTarget, b: ArcTarget, near: Point): Point | null {
  const dir = { x: a.end.x - a.start.x, y: a.end.y - a.start.y };
  const len = Math.hypot(dir.x, dir.y);
  if (len === 0) return null;
  const supporting = new LineTarget(a.start, dir);
  // Compute both roots on the line, then check both (segment range) AND
  // (arc range) before picking the nearer to `near`.
  const cx = b.center().x;
  const cy = b.center().y;
  const r = b.radius();
  if (r <= EPS) return null;
  const dx = supporting.ux;
  const dy = supporting.uy;
  const fx = supporting.origin.x - cx;
  const fy = supporting.origin.y - cy;
  const Bb = 2 * (fx * dx + fy * dy);
  const Cc = fx * fx + fy * fy - r * r;
  const disc = Bb * Bb - 4 * Cc;
  if (disc < -EPS) return null;
  const sqrtD = Math.sqrt(Math.max(0, disc));
  const sList = [(-Bb - sqrtD) / 2, (-Bb + sqrtD) / 2];
  const candidates: Point[] = [];
  for (const s of sList) {
    const p = {
      x: supporting.origin.x + s * dx,
      y: supporting.origin.y + s * dy,
    };
    // Segment-range check.
    const ta = ((p.x - a.start.x) * dir.x + (p.y - a.start.y) * dir.y) / (len * len);
    if (ta < -EPS || ta > 1 + EPS) continue;
    candidates.push(p);
  }
  return pickWithinArc(candidates, b, near);
}

/**
 * Arc ∩ arc: intersection of two circles, then keep the roots that fall
 * inside BOTH arcs' angular ranges. Concentric circles (centers coincide
 * with equal radii) are an "overlap" case → null. Two circles with the
 * same center but different radii don't intersect.
 */
function arcArc(a: ArcTarget, b: ArcTarget, near: Point): Point | null {
  const ax = a.center().x;
  const ay = a.center().y;
  const bx = b.center().x;
  const by = b.center().y;
  const ra = a.radius();
  const rb = b.radius();
  if (ra <= EPS || rb <= EPS) return null;
  const dxc = bx - ax;
  const dyc = by - ay;
  const d = Math.hypot(dxc, dyc);
  // Concentric: overlap (return null) if radii match, no intersection otherwise.
  if (d < EPS) return null;
  // No intersection if circles are too far apart or one contains the other.
  if (d > ra + rb + EPS) return null;
  if (d < Math.abs(ra - rb) - EPS) return null;
  // Distance from a.center to the chord between the two intersection points.
  const aProj = (ra * ra - rb * rb + d * d) / (2 * d);
  const hSq = ra * ra - aProj * aProj;
  const h = Math.sqrt(Math.max(0, hSq));
  // Unit vector along (a → b) and its perpendicular (rotated +90°).
  const ux = dxc / d;
  const uy = dyc / d;
  const px = -uy;
  const py = ux;
  const baseX = ax + aProj * ux;
  const baseY = ay + aProj * uy;
  const candidates: Point[] = [
    { x: baseX + h * px, y: baseY + h * py },
    { x: baseX - h * px, y: baseY - h * py },
  ];
  // Keep candidates that fall inside BOTH arcs' angular ranges.
  const insideBoth = candidates.filter(
    (c) => angleInArc(c, a) && angleInArc(c, b),
  );
  if (insideBoth.length === 0) return null;
  return nearest(insideBoth, near);
}

/* -------------------------------------------------------------------------- */
/* Bezier intersections (subdivision + bisection)                              */
/* -------------------------------------------------------------------------- */

/**
 * Evaluate a cubic Bezier at parameter t. Uses the public control-point
 * fields of BezierTarget rather than the private evalPoint method.
 */
function evalBezier(b: BezierTarget, t: number): Point {
  const u = 1 - t;
  const b0 = u * u * u;
  const b1 = 3 * u * u * t;
  const b2 = 3 * u * t * t;
  const b3 = t * t * t;
  return {
    x: b0 * b.p0.x + b1 * b.p1.x + b2 * b.p2.x + b3 * b.p3.x,
    y: b0 * b.p0.y + b1 * b.p1.y + b2 * b.p2.y + b3 * b.p3.y,
  };
}

/**
 * Find all crossings of a scalar function f along a Bezier by subdividing
 * [0,1] into STEPS uniform intervals and bisecting each sign change.
 * Returns the Bezier points at each root (to within ~1/STEPS² precision
 * after BISECT iterations).
 */
function bezierZeros(b: BezierTarget, f: (pt: Point) => number): Point[] {
  const STEPS = 64;
  const BISECT = 20;
  const results: Point[] = [];

  let t0 = 0;
  let f0 = f(evalBezier(b, t0));

  for (let i = 1; i <= STEPS; i++) {
    const t1 = i / STEPS;
    const f1 = f(evalBezier(b, t1));

    if (f0 * f1 < 0) {
      // Sign change: bisect to refine the crossing.
      let lo = t0;
      let hi = t1;
      let flo = f0;
      for (let j = 0; j < BISECT; j++) {
        const tm = (lo + hi) / 2;
        const fm = f(evalBezier(b, tm));
        if (flo * fm <= 0) { hi = tm; }
        else { lo = tm; flo = fm; }
      }
      results.push(evalBezier(b, (lo + hi) / 2));
    }

    t0 = t1;
    f0 = f1;
  }
  return results;
}

/**
 * Line ∩ Bezier: find t values where B(t) crosses the supporting line.
 * The scalar signed-distance from a point to the line is
 *   g(p) = (p - origin) · perp,   perp = (−uy, ux).
 * We find sign changes of g(B(t)) on [0,1] and bisect each.
 */
function lineBezier(a: LineTarget, b: BezierTarget, near: Point): Point | null {
  const ox = a.origin.x;
  const oy = a.origin.y;
  const nx = -a.uy; // perpendicular to the line's direction
  const ny = a.ux;
  const pts = bezierZeros(b, (p) => (p.x - ox) * nx + (p.y - oy) * ny);
  if (pts.length === 0) return null;
  return nearest(pts, near);
}

/**
 * Segment ∩ Bezier: like lineBezier, but keeps only crossings whose foot
 * on the supporting line lies within the segment's extent.
 */
function segmentBezier(
  a: SegmentTarget,
  b: BezierTarget,
  near: Point,
): Point | null {
  const dx = a.end.x - a.start.x;
  const dy = a.end.y - a.start.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < EPS * EPS) return null;
  const len = Math.sqrt(len2);
  const nx = -dy / len;
  const ny = dx / len;
  const ox = a.start.x;
  const oy = a.start.y;

  const pts = bezierZeros(
    b,
    (p) => (p.x - ox) * nx + (p.y - oy) * ny,
  ).filter((p) => {
    // Keep only if the crossing point is within the segment's range.
    const t = ((p.x - a.start.x) * dx + (p.y - a.start.y) * dy) / len2;
    return t >= -EPS && t <= 1 + EPS;
  });

  if (pts.length === 0) return null;
  return nearest(pts, near);
}

/**
 * Arc ∩ Bezier: find t values where B(t) lies on the arc's supporting
 * circle (via the signed squared-distance g(p) = |p−c|² − r²), then
 * keep only the candidates inside the arc's angular range.
 */
function arcBezier(arc: ArcTarget, b: BezierTarget, near: Point): Point | null {
  const cx = arc.center().x;
  const cy = arc.center().y;
  const r = arc.radius();
  if (r <= EPS) return null;

  const pts = bezierZeros(b, (p) => {
    const ex = p.x - cx;
    const ey = p.y - cy;
    return ex * ex + ey * ey - r * r;
  });

  // pickWithinArc handles the angular-range filter and the nearest-to-near pick.
  return pickWithinArc(pts, arc, near);
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/** Order in which shapes appear in the dispatch table. */
function rank(s: Curve1DKind): number {
  switch (s) {
    case "line":
      return 0;
    case "segment":
      return 1;
    case "arc":
      return 2;
    case "bezier":
      return 3;
    case "ellipse":
      return 4;
  }
}

/** Tolerance for degeneracy and range checks (scene units). */
const EPS = 1e-9;

/** Returns the point in `points` nearest to `near`. Assumes non-empty. */
function nearest(points: Point[], near: Point): Point {
  let best = points[0]!;
  let bestD = Math.hypot(best.x - near.x, best.y - near.y);
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!;
    const d = Math.hypot(p.x - near.x, p.y - near.y);
    if (d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/**
 * Tests whether a candidate point on an arc's supporting CIRCLE actually
 * falls inside the arc's angular range. Reuses ArcTarget.closest's
 * angular clamp by checking that the result's `t` is in [0,1]: when the
 * candidate is already on the circle, closest returns the same point with
 * t in [0,1] if the angle is in range, or the nearer endpoint (t = 0 or 1)
 * otherwise — and in the second case the foot differs from the candidate,
 * which we use as the test.
 */
function angleInArc(candidate: Point, arc: ArcTarget): boolean {
  const r = arc.closest(candidate);
  // Inside the arc → foot ≈ candidate; outside → foot is the nearer endpoint
  // (a different point). EPS guards the floating-point equality.
  return (
    Math.abs(r.foot.x - candidate.x) < 1e-6 &&
    Math.abs(r.foot.y - candidate.y) < 1e-6
  );
}

/**
 * Of the up-to-two candidates produced by a quadratic intersection with an
 * arc's supporting circle, returns the one inside the arc's angular range
 * nearest to `near`, or null if none qualify.
 */
function pickWithinArc(
  candidates: Point[],
  arc: ArcTarget,
  near: Point,
): Point | null {
  const inside = candidates.filter((c) => angleInArc(c, arc));
  if (inside.length === 0) return null;
  return nearest(inside, near);
}
