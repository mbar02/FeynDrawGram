/* =============================================================================
 * ui/snap/intersect.ts — Pairwise intersections of 1-D snap targets
 * -----------------------------------------------------------------------------
 * One entry point: `intersectAll(a, b)` returns EVERY isolated crossing of the
 * two curves (a line through a circle has two; a line through a cubic up to
 * three; an ellipse and a segment up to two...). The snap STORE persists each
 * crossing as a snap point, so the full list matters — no "nearest to a hint"
 * shortcut here; the caller decides which crossing wins at query time.
 *
 * Two layers:
 *   1. CLOSED-FORM table — line × {line, segment, arc, bezier, ellipse},
 *      segment × {segment, arc, bezier}, arc × {arc, bezier}. Lines are
 *      infinite so they MUST be handled here (can't be sampled); with
 *      line×ellipse in the table, EVERY pair involving a LineTarget is
 *      covered closed-form.
 *   2. GENERIC polyline fallback for everything else: any pair not in the
 *      table (finite curves × ellipse, and bezier×bezier) where BOTH targets
 *      can sample themselves via `polyline()`. We then intersect the two
 *      polylines (segment×segment). This is the extensible path: a new FINITE
 *      1-D target gets intersections with every other finite target for free
 *      just by implementing `polyline()` — no new pair routine.
 *
 * When the two curves are coincident on a non-zero measure (parallel collinear
 * lines, overlapping segments, concentric equal-radius arcs), the routines
 * return [] — an overlap has no isolated crossing; the engine falls back to
 * the single-curve projection, the intuitive behavior.
 *
 * Dispatch is symmetric (canonical order line < segment < arc < bezier <
 * ellipse); `intersectAll()` swaps A/B so each pair is implemented once.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import {
  ArcTarget,
  BezierTarget,
  EllipseTarget,
  LineTarget,
  SegmentTarget,
} from "./primitives.js";
import type { Curve1DKind, SnapTarget1D } from "./types.js";

/**
 * Top-level entry: returns EVERY isolated crossing of `a` and `b` (empty when
 * none, when the curves overlap, or when the pair can't be computed).
 */
export function intersectAll(a: SnapTarget1D, b: SnapTarget1D): Point[] {
  // Canonicalize: the smaller shape (by enum order line < segment < arc <
  // bezier < ellipse) goes first, so we only implement one direction per pair.
  // Swapping a/b is safe because each routine is symmetric in its inputs.
  if (rank(a.shape) > rank(b.shape)) {
    return intersectAll(b, a);
  }

  if (a.shape === "line" && b.shape === "line") {
    return lineLine(a as LineTarget, b as LineTarget);
  }
  if (a.shape === "line" && b.shape === "segment") {
    return lineSegment(a as LineTarget, b as SegmentTarget);
  }
  if (a.shape === "line" && b.shape === "arc") {
    return lineArc(a as LineTarget, b as ArcTarget);
  }
  if (a.shape === "line" && b.shape === "bezier") {
    return lineBezier(a as LineTarget, b as BezierTarget);
  }
  if (a.shape === "segment" && b.shape === "segment") {
    return segmentSegment(a as SegmentTarget, b as SegmentTarget);
  }
  if (a.shape === "segment" && b.shape === "arc") {
    return segmentArc(a as SegmentTarget, b as ArcTarget);
  }
  if (a.shape === "segment" && b.shape === "bezier") {
    return segmentBezier(a as SegmentTarget, b as BezierTarget);
  }
  if (a.shape === "arc" && b.shape === "arc") {
    return arcArc(a as ArcTarget, b as ArcTarget);
  }
  if (a.shape === "arc" && b.shape === "bezier") {
    return arcBezier(a as ArcTarget, b as BezierTarget);
  }
  if (a.shape === "bezier" && b.shape === "bezier") {
    return bezierBezier(a as BezierTarget, b as BezierTarget);
  }
  if (a.shape === "line" && b.shape === "ellipse") {
    return lineEllipse(a as LineTarget, b as EllipseTarget);
  }

  // No closed-form / dedicated pair matched — this covers the FINITE curves ×
  // ellipse pairs (segment/arc/bezier × ellipse). GENERIC fallback: if both
  // targets can sample themselves as a polyline (i.e. both are FINITE curves),
  // intersect the two polylines. This is what makes the system extensible — a
  // new finite 1-D target type gets intersections with everything "for free"
  // just by implementing `polyline()`, with no bespoke pair routine added here.
  if (a.polyline && b.polyline) {
    return polylineIntersections(a.polyline(), b.polyline());
  }
  return [];
}

/* -------------------------------------------------------------------------- */
/* Generic polyline intersection (fallback for non-closed-form pairs)         */
/* -------------------------------------------------------------------------- */

/**
 * ALL crossings of two polylines. O(n·m) over the segments — fine because the
 * store only pairs object-derived curves, whose sample counts are small and
 * bounded (32–48 points each).
 */
function polylineIntersections(p1: Point[], p2: Point[]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i + 1 < p1.length; i++) {
    const a1 = p1[i]!;
    const a2 = p1[i + 1]!;
    for (let j = 0; j + 1 < p2.length; j++) {
      const x = segSegPoint(a1, a2, p2[j]!, p2[j + 1]!);
      if (x !== null) out.push(x);
    }
  }
  return out;
}

/** Intersection point of segments a1→a2 and b1→b2, or null (parallel / no
 *  overlap within both segments). */
function segSegPoint(a1: Point, a2: Point, b1: Point, b2: Point): Point | null {
  const rx = a2.x - a1.x;
  const ry = a2.y - a1.y;
  const sx = b2.x - b1.x;
  const sy = b2.y - b1.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < EPS) return null; // parallel / degenerate
  const qpx = b1.x - a1.x;
  const qpy = b1.y - a1.y;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;
  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null;
  return { x: a1.x + t * rx, y: a1.y + t * ry };
}

/* -------------------------------------------------------------------------- */
/* Pair implementations                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Two infinite lines. The standard 2x2 system:
 *   a.origin + s*a.dir = b.origin + t*b.dir
 * The cross product of the directions is the determinant; if zero, the
 * lines are parallel — collinear (overlap) or genuinely parallel (no
 * intersection). In both cases there is no isolated crossing: [].
 */
function lineLine(a: LineTarget, b: LineTarget): Point[] {
  const adx = a.ux;
  const ady = a.uy;
  const bdx = b.ux;
  const bdy = b.uy;
  const det = adx * bdy - ady * bdx;
  if (Math.abs(det) < EPS) return []; // parallel or collinear
  const dx = b.origin.x - a.origin.x;
  const dy = b.origin.y - a.origin.y;
  const s = (dx * bdy - dy * bdx) / det;
  return [{ x: a.origin.x + s * adx, y: a.origin.y + s * ady }];
}

/** Line ∩ segment: line/line then check `t in [0,1]` on the segment side. */
function lineSegment(a: LineTarget, b: SegmentTarget): Point[] {
  // Reuse lineLine by representing the segment's supporting line as a
  // LineTarget. The segment direction is end - start.
  const dir = { x: b.end.x - b.start.x, y: b.end.y - b.start.y };
  const len = Math.hypot(dir.x, dir.y);
  if (len === 0) return [];
  const supporting = new LineTarget(b.start, dir);
  return lineLine(a, supporting).filter((p) => {
    // Parameter on segment: t = ((p - start) . dir) / |dir|^2
    const t =
      ((p.x - b.start.x) * dir.x + (p.y - b.start.y) * dir.y) / (len * len);
    return t >= -EPS && t <= 1 + EPS;
  });
}

/**
 * Line ∩ arc: substitute the line into the circle equation and solve a
 * quadratic. Keep the roots that fall inside the arc's angular range.
 */
function lineArc(a: LineTarget, b: ArcTarget): Point[] {
  const r = b.radius();
  if (r <= EPS) return [];
  return circleRoots(a.origin, { x: a.ux, y: a.uy }, b).filter((p) =>
    angleInArc(p, b),
  );
}

/** Segment ∩ segment: line/line then `t in [0,1]` on BOTH sides. */
function segmentSegment(a: SegmentTarget, b: SegmentTarget): Point[] {
  const x = segSegPoint(a.start, a.end, b.start, b.end);
  return x === null ? [] : [x];
}

/** Segment ∩ arc: the circle roots, filtered by segment range AND arc range. */
function segmentArc(a: SegmentTarget, b: ArcTarget): Point[] {
  const dir = { x: a.end.x - a.start.x, y: a.end.y - a.start.y };
  const len = Math.hypot(dir.x, dir.y);
  if (len === 0 || b.radius() <= EPS) return [];
  return circleRoots(a.start, { x: dir.x / len, y: dir.y / len }, b).filter(
    (p) => {
      const t =
        ((p.x - a.start.x) * dir.x + (p.y - a.start.y) * dir.y) / (len * len);
      return t >= -EPS && t <= 1 + EPS && angleInArc(p, b);
    },
  );
}

/**
 * Arc ∩ arc: intersection of two circles, then keep the roots that fall
 * inside BOTH arcs' angular ranges. Concentric circles (centers coincide
 * with equal radii) are an "overlap" case → []. Two circles with the
 * same center but different radii don't intersect.
 */
function arcArc(a: ArcTarget, b: ArcTarget): Point[] {
  const ax = a.center().x;
  const ay = a.center().y;
  const bx = b.center().x;
  const by = b.center().y;
  const ra = a.radius();
  const rb = b.radius();
  if (ra <= EPS || rb <= EPS) return [];
  const dxc = bx - ax;
  const dyc = by - ay;
  const d = Math.hypot(dxc, dyc);
  // Concentric: overlap (no isolated crossing) if radii match, disjoint else.
  if (d < EPS) return [];
  // No intersection if circles are too far apart or one contains the other.
  if (d > ra + rb + EPS) return [];
  if (d < Math.abs(ra - rb) - EPS) return [];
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
  return candidates.filter((c) => angleInArc(c, a) && angleInArc(c, b));
}

/**
 * Line ∩ (rotated) ellipse, closed form. Map the line into the frame where the
 * ellipse is the UNIT CIRCLE — translate by −center, rotate by −rotation,
 * scale by (1/rx, 1/ry); the affine map sends `origin + t·u` to `q0 + t·d`
 * with the SAME parameter t — then solve |q0 + t·d|² = 1 and map the roots
 * back as world points `origin + t·u`. This is the pair the polyline fallback
 * can never cover (an infinite line has no polyline), and what makes lazy
 * GRID lines cross elliptical node borders.
 */
function lineEllipse(a: LineTarget, b: EllipseTarget): Point[] {
  if (b.rx <= EPS || b.ry <= EPS) return [];
  const c = Math.cos(-b.rotationRad);
  const s = Math.sin(-b.rotationRad);
  // World → unit-circle frame (rotate by −rotation, then scale half-axes away).
  const toUnit = (x: number, y: number): Point => ({
    x: (x * c - y * s) / b.rx,
    y: (x * s + y * c) / b.ry,
  });
  const q0 = toUnit(a.origin.x - b.center.x, a.origin.y - b.center.y);
  const d = toUnit(a.ux, a.uy); // linear part only: directions don't translate
  const A = d.x * d.x + d.y * d.y;
  if (A < EPS * EPS) return [];
  const B = 2 * (q0.x * d.x + q0.y * d.y);
  const C = q0.x * q0.x + q0.y * q0.y - 1;
  const disc = B * B - 4 * A * C;
  if (disc < -EPS) return [];
  const sqrtD = Math.sqrt(Math.max(0, disc));
  const t1 = (-B - sqrtD) / (2 * A);
  const out: Point[] = [
    { x: a.origin.x + t1 * a.ux, y: a.origin.y + t1 * a.uy },
  ];
  // Tangency yields one root, not two coincident ones.
  if (sqrtD > EPS) {
    const t2 = (-B + sqrtD) / (2 * A);
    out.push({ x: a.origin.x + t2 * a.ux, y: a.origin.y + t2 * a.uy });
  }
  return out;
}

/**
 * Roots of |origin + s·dir − center(arc)|² = r² for a UNIT direction `dir` —
 * the (up to two) points where the supporting line crosses the arc's circle.
 * Shared by lineArc and segmentArc; range filters are applied by the callers.
 */
function circleRoots(origin: Point, dir: Point, arc: ArcTarget): Point[] {
  const cx = arc.center().x;
  const cy = arc.center().y;
  const r = arc.radius();
  const fx = origin.x - cx;
  const fy = origin.y - cy;
  // dir is unit, so the quadratic coefficient is 1:
  //   s² + 2(f·dir)s + (|f|² − r²) = 0
  const Bb = 2 * (fx * dir.x + fy * dir.y);
  const Cc = fx * fx + fy * fy - r * r;
  const disc = Bb * Bb - 4 * Cc;
  if (disc < -EPS) return [];
  const sqrtD = Math.sqrt(Math.max(0, disc));
  const s1 = (-Bb - sqrtD) / 2;
  const s2 = (-Bb + sqrtD) / 2;
  const out: Point[] = [
    { x: origin.x + s1 * dir.x, y: origin.y + s1 * dir.y },
  ];
  // Tangency (disc ≈ 0) yields one root, not two coincident ones.
  if (sqrtD > EPS) {
    out.push({ x: origin.x + s2 * dir.x, y: origin.y + s2 * dir.y });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Bezier intersections (subdivision + bisection)                             */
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
 * Line ∩ Bezier: ALL t values where B(t) crosses the line. The scalar
 * signed-distance from a point to the line is
 *   g(p) = (p - origin) · perp,   perp = (−uy, ux);
 * we find every sign change of g(B(t)) on [0,1] and bisect each.
 */
function lineBezier(a: LineTarget, b: BezierTarget): Point[] {
  const ox = a.origin.x;
  const oy = a.origin.y;
  const nx = -a.uy; // perpendicular to the line's direction
  const ny = a.ux;
  return bezierZeros(b, (p) => (p.x - ox) * nx + (p.y - oy) * ny);
}

/**
 * Segment ∩ Bezier: like lineBezier, but keeps only crossings whose foot
 * on the supporting line lies within the segment's extent.
 */
function segmentBezier(a: SegmentTarget, b: BezierTarget): Point[] {
  const dx = a.end.x - a.start.x;
  const dy = a.end.y - a.start.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < EPS * EPS) return [];
  const len = Math.sqrt(len2);
  const nx = -dy / len;
  const ny = dx / len;
  const ox = a.start.x;
  const oy = a.start.y;

  return bezierZeros(b, (p) => (p.x - ox) * nx + (p.y - oy) * ny).filter(
    (p) => {
      // Keep only if the crossing point is within the segment's range.
      const t = ((p.x - a.start.x) * dx + (p.y - a.start.y) * dy) / len2;
      return t >= -EPS && t <= 1 + EPS;
    },
  );
}

/**
 * Arc ∩ Bezier: ALL t values where B(t) lies on the arc's supporting
 * circle (via the signed squared-distance g(p) = |p−c|² − r²), keeping
 * only the candidates inside the arc's angular range.
 */
function arcBezier(arc: ArcTarget, b: BezierTarget): Point[] {
  const cx = arc.center().x;
  const cy = arc.center().y;
  const r = arc.radius();
  if (r <= EPS) return [];

  return bezierZeros(b, (p) => {
    const ex = p.x - cx;
    const ey = p.y - cy;
    return ex * ex + ey * ey - r * r;
  }).filter((p) => angleInArc(p, arc));
}

/* -------------------------------------------------------------------------- */
/* Bezier × Bezier (recursive de Casteljau subdivision)                       */
/* -----------------------------------------------------------------------------
 * Two cubics have no cheap implicit form (implicitizing a cubic gives a
 * degree-9 polynomial), so the scalar `bezierZeros` trick used for line/arc ×
 * bezier doesn't apply, and the old generic polyline fallback only saw a coarse
 * 32-sample approximation (missed crossings in tight turns, low precision).
 * Instead we use the classic subdivision: a cubic lies inside the bbox of its
 * control polygon, so when two sub-curves' boxes are disjoint there is no
 * crossing between them (prune); otherwise split the larger curve at its
 * midpoint (de Casteljau) and recurse. When both boxes are below tolerance the
 * shared center is a crossing. Finds ALL crossings (≤ 3·3 = 9) to `TOL`;
 * near-duplicates from adjacent sub-intervals are merged, and an overlapping
 * (coincident) pair — which floods past 9 crossings — collapses to [] to match
 * the rest of this module ("an overlap has no isolated crossing").
 * -------------------------------------------------------------------------- */

type Cubic = readonly [Point, Point, Point, Point];

/** de Casteljau split of a cubic at t → [left, right] sub-cubics. */
function splitCubic(c: Cubic, t: number): [Cubic, Cubic] {
  const lerp = (p: Point, q: Point): Point => ({
    x: p.x + (q.x - p.x) * t,
    y: p.y + (q.y - p.y) * t,
  });
  const ab = lerp(c[0], c[1]);
  const bc = lerp(c[1], c[2]);
  const cd = lerp(c[2], c[3]);
  const abc = lerp(ab, bc);
  const bcd = lerp(bc, cd);
  const abcd = lerp(abc, bcd);
  return [
    [c[0], ab, abc, abcd],
    [abcd, bcd, cd, c[3]],
  ];
}

/** Axis-aligned bbox of a cubic's control polygon (which bounds the curve). */
function cubicBox(
  c: Cubic,
): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = c[0].x;
  let maxX = c[0].x;
  let minY = c[0].y;
  let maxY = c[0].y;
  for (let i = 1; i < 4; i++) {
    const p = c[i]!;
    if (p.x < minX) minX = p.x;
    else if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    else if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function bezierBezier(a: BezierTarget, b: BezierTarget): Point[] {
  // Coincident curves overlap on a non-zero measure → no isolated crossing
  // (module contract). The subdivision can't tell "shared endpoint between two
  // halves of the SAME curve" from a real crossing, so guard the exact case up
  // front: identical control polygons, in either orientation (a curve and its
  // reverse are the same geometry). Partial overlaps stay covered by the
  // flood guard at the end.
  const samePt = (p: Point, q: Point): boolean =>
    Math.abs(p.x - q.x) < EPS && Math.abs(p.y - q.y) < EPS;
  if (
    (samePt(a.p0, b.p0) && samePt(a.p1, b.p1) &&
      samePt(a.p2, b.p2) && samePt(a.p3, b.p3)) ||
    (samePt(a.p0, b.p3) && samePt(a.p1, b.p2) &&
      samePt(a.p2, b.p1) && samePt(a.p3, b.p0))
  ) {
    return [];
  }

  const TOL = 1e-3; // accept a crossing once both control boxes are this small
  const MERGE = 1e-2; // collapse crossings closer than this (same crossing)
  const MAX_DEPTH = 50;
  const MAX_HITS = 40; // overlap guard, far past the 9-crossing maximum
  const out: Point[] = [];

  const recurse = (ca: Cubic, cb: Cubic, depth: number): void => {
    if (out.length > MAX_HITS) return;
    const ba = cubicBox(ca);
    const bb = cubicBox(cb);
    // Control-hull boxes disjoint → no crossing in this sub-pair.
    if (
      ba.maxX < bb.minX - EPS ||
      bb.maxX < ba.minX - EPS ||
      ba.maxY < bb.minY - EPS ||
      bb.maxY < ba.minY - EPS
    ) {
      return;
    }
    const sizeA = Math.max(ba.maxX - ba.minX, ba.maxY - ba.minY);
    const sizeB = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY);
    if ((sizeA < TOL && sizeB < TOL) || depth >= MAX_DEPTH) {
      out.push({
        x: (ba.minX + ba.maxX + bb.minX + bb.maxX) / 4,
        y: (ba.minY + ba.maxY + bb.minY + bb.maxY) / 4,
      });
      return;
    }
    // Split the LARGER curve; the bbox cull discards the non-crossing halves.
    if (sizeA >= sizeB) {
      const [a1, a2] = splitCubic(ca, 0.5);
      recurse(a1, cb, depth + 1);
      recurse(a2, cb, depth + 1);
    } else {
      const [b1, b2] = splitCubic(cb, 0.5);
      recurse(ca, b1, depth + 1);
      recurse(ca, b2, depth + 1);
    }
  };

  recurse([a.p0, a.p1, a.p2, a.p3], [b.p0, b.p1, b.p2, b.p3], 0);

  const merged = dedupeNearby(out, MERGE);
  // A coincident/overlapping pair floods past the 9-crossing maximum → treat as
  // an overlap (no isolated crossing), consistent with the other routines.
  return merged.length > 9 ? [] : merged;
}

/** Keeps points more than `dist` from every already-kept point. */
function dedupeNearby(pts: Point[], dist: number): Point[] {
  const kept: Point[] = [];
  for (const p of pts) {
    if (!kept.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < dist)) {
      kept.push(p);
    }
  }
  return kept;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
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

/**
 * Tests whether a candidate point on an arc's supporting CIRCLE actually
 * falls inside the arc's angular range. Reuses ArcTarget.closest's
 * angular clamp by checking that the result's foot coincides with the
 * candidate: when the candidate is already on the circle, closest returns
 * the same point if the angle is in range, or the nearer endpoint (a
 * different point) otherwise.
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
