/* =============================================================================
 * ui/snap/targets.ts — Build snap targets from the scene + view state
 * -----------------------------------------------------------------------------
 * Single dispatch on `SceneObject.type` to enumerate the 0-D and 1-D targets
 * each scene object contributes, filtered by the `objectSnap` flags in
 * ViewState. Same pattern the renderer uses (`renderNode` / `renderEdge`
 * /…): all the logic lives in this one file, switch'ed on the discriminant,
 * easy to read top-to-bottom.
 *
 * The grid contributes its own 1-D targets via `gridTargetsFor(...)`: for
 * any pointer position, only the two nearest grid lines (one vertical, one
 * horizontal) are emitted — the rest of the infinite grid would never beat
 * them anyway, and producing only the two relevant lines keeps the snap
 * loop's working set tiny.
 *
 * This file is the ONLY place that needs to know how each scene object
 * maps into snap targets. Adding a new kind of target (e.g. node bounding
 * box corners) means adding entries here, nothing in the engine itself.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type {
  CurveMarker,
  Scene,
  SceneObject,
} from "../../generated/wasm/engine.js";
import type { ViewStateData } from "../view-state.js";
import {
  ArcTarget,
  BezierTarget,
  EllipseTarget,
  LineTarget,
  SegmentTarget,
} from "./primitives.js";
import { MIN_NODE_INTERACTIVE_PX, nodeMaxDim } from "../node-metrics.js";
import { shiftVector } from "../svg-renderer.js";
import type { SnapTarget0D, SnapTarget1D } from "./types.js";

/* -------------------------------------------------------------------------- */
/* Public entry points                                                        */
/* -------------------------------------------------------------------------- */

/**
 * One 1-D contribution: the curve plus an optional ZOOM GATE — the view zoom
 * below which the curve (and any intersection derived from it) must be
 * ignored. The gate is resolved at QUERY time by the engine, not here: the
 * SnapStore is zoom-independent (it only rebuilds on flag changes), so a
 * build-time gate would freeze whatever zoom happened to be current.
 */
export interface Contribution1D {
  target: SnapTarget1D;
  minZoom?: number;
}

/**
 * Enumerates every 0-D and 1-D snap target contributed by a scene object,
 * filtered by the current objectSnap flags. The arrays are returned together
 * so the store can iterate both without re-dispatching.
 */
export function targetsForObject(
  obj: SceneObject,
  view: ViewStateData,
  scene: Scene,
): { p0: SnapTarget0D[]; p1: Contribution1D[] } {
  const p0: SnapTarget0D[] = [];
  const p1: Contribution1D[] = [];
  // Hidden objects (Layers panel eye) contribute NO snap targets. The store
  // re-derives contributions on the `updated` event setVisible emits, so a
  // toggle adds/removes the targets (and their intersections) automatically.
  if (obj.visible === false) return { p0, p1 };
  const add1 = (target: SnapTarget1D, minZoom?: number): void => {
    p1.push(minZoom === undefined ? { target } : { target, minZoom });
  };
  const flags = view.objectSnap;

  switch (obj.type) {
    case "node": {
      if (flags.nodeCenters) {
        p0.push({ kind: "0d", point: obj.center, label: "node center" });
      }
      if (flags.nodeBorders) {
        // The node's OUTLINE as 1-D targets: an EllipseTarget for round
        // silhouettes, segment/bezier edges for the polygonal ones. Gated by
        // screen size at QUERY time: below `minZoom` the node is too small on
        // screen to border-snap (matching the handle overlay), and only its
        // center (above) stays snappable. maxDim·zoom ≥ THRESHOLD ⟺
        // zoom ≥ THRESHOLD/maxDim.
        const maxDim = nodeMaxDim(obj.shape);
        if (maxDim > 0) {
          const minZoom = MIN_NODE_INTERACTIVE_PX / maxDim;
          for (const t of nodeBorderTargets(obj)) add1(t, minZoom);
        }
      }
      return { p0, p1 };
    }

    case "edge": {
      if (flags.edgeEndpoints) {
        p0.push({ kind: "0d", point: obj.start, label: "edge start" });
        p0.push({ kind: "0d", point: obj.end, label: "edge end" });
      }
      if (flags.edgeMidpoints) {
        // Midpoint of the chord (straight line start→end). For arcs the
        // geometric midpoint of the curve is at `arcCenters` below.
        p0.push({
          kind: "0d",
          point: {
            x: (obj.start.x + obj.end.x) / 2,
            y: (obj.start.y + obj.end.y) / 2,
          },
          label: "edge midpoint",
        });
      }
      if (
        flags.arcCenters &&
        obj.curvature.kind === "arc" &&
        obj.curvature.sagitta !== 0
      ) {
        // Center of the supporting circle of the arc — the point the
        // arc curves AROUND. Independent from edgeMidpoints (the chord
        // midpoint): both can be on simultaneously, they're two
        // different snap targets. We reuse ArcTarget's closed-form
        // geometry so the sign convention stays in sync with
        // intersect.ts / closest. A loop (coincident endpoints) has no
        // chord, so its center is derived from the loop `angle` instead.
        const center = isLoop(obj)
          ? loopCenter(obj.start, obj.curvature.sagitta, obj.angle ?? 0)
          : new ArcTarget(obj.start, obj.end, obj.curvature.sagitta).center();
        p0.push({ kind: "0d", point: center, label: "arc center" });
      }
      if (flags.edgePointsOnCurve) {
        // 1-D target representing the edge's BASE geometry — never the
        // wavy/springy modulated polyline; snap must always reference the
        // underlying smooth curve so it stays stable under line-type
        // changes. Dispatch on `curvature.kind`:
        //   - Arc with non-zero sagitta → ArcTarget
        //   - Bezier → BezierTarget (Newton + subdivision)
        //   - everything else (straight chord) → SegmentTarget
        const c = obj.curvature;
        if (c.kind === "arc" && c.sagitta !== 0) {
          if (isLoop(obj)) {
            // Full-circle loop: a circle (degenerate ellipse) at the loop
            // center, radius |sagitta|. ArcTarget needs a chord, which a loop
            // lacks, so use EllipseTarget instead.
            const r = Math.abs(c.sagitta);
            add1(
              new EllipseTarget(
                loopCenter(obj.start, c.sagitta, obj.angle ?? 0),
                r,
                r,
                0,
                "edge loop",
              ),
            );
          } else {
            add1(new ArcTarget(obj.start, obj.end, c.sagitta, "edge arc"));
          }
        } else if (c.kind === "bezier") {
          add1(
            new BezierTarget(
              obj.start,
              obj.end,
              c.startTangent,
              c.endTangent,
              "edge bezier",
            ),
          );
        } else {
          add1(new SegmentTarget(obj.start, obj.end, "edge segment"));
        }
      }
      if (flags.bezierTangentHandles && obj.curvature.kind === "bezier") {
        // Two infinite tangent guide lines, one through each endpoint,
        // along the Bezier's tangent direction at that endpoint. Contributes
        // even when the edge is NOT the one being edited — exactly to let
        // the user line up a NEW curve with an existing one's tangents.
        const tStart = obj.curvature.startTangent;
        const tEnd = obj.curvature.endTangent;
        add1(
          new LineTarget(
            obj.start,
            {
              x: Math.cos(degToRad(tStart.angle)),
              y: Math.sin(degToRad(tStart.angle)),
            },
            "bezier start tangent",
          ),
        );
        add1(
          new LineTarget(
            obj.end,
            {
              x: Math.cos(degToRad(tEnd.angle)),
              y: Math.sin(degToRad(tEnd.angle)),
            },
            "bezier end tangent",
          ),
        );
      }
      if (flags.markerCenters) {
        for (const marker of obj.markers ?? []) {
          p0.push({
            kind: "0d",
            point: markerCenter(marker, obj, scene),
            label: "marker center",
          });
        }
      }
      return { p0, p1 };
    }

    case "text": {
      if (flags.nodeCenters) {
        // Text doesn't have a dedicated flag; treat it the same way as a
        // node center for now. If users complain we add a `textPositions`
        // flag — the dispatch is one line.
        p0.push({ kind: "0d", point: obj.position, label: "text position" });
      }
      return { p0, p1 };
    }

    case "path": {
      // Paths contribute no targets of their own — they REFERENCE other
      // edges, which already emit their own snap targets when enumerated.
      return { p0, p1 };
    }
  }
}

/**
 * Two 1-D grid-line targets local to the pointer: one vertical (x = nearest
 * multiple of step) and one horizontal (y = nearest multiple of step), with
 * `step` chosen by `gridSnap` (`none` → no targets, `fine` → fine step,
 * `coarse` → coarse step). Returning only the two relevant lines avoids
 * enumerating "every grid line in the scene" (which is uncountably many for
 * an infinite grid) and keeps the snap loop's working set tiny.
 */
export function gridTargetsFor(
  pointer: Point,
  view: ViewStateData,
): SnapTarget1D[] {
  if (view.gridSnap === "none") return [];
  const step =
    view.gridSnap === "fine" ? view.gridFineStep : view.gridCoarseStep;
  if (step <= 0) return [];
  const xLine = Math.round(pointer.x / step) * step;
  const yLine = Math.round(pointer.y / step) * step;
  return [
    new LineTarget(
      { x: xLine, y: 0 },
      { x: 0, y: 1 },
      "grid vertical",
      true,
    ),
    new LineTarget(
      { x: 0, y: yLine },
      { x: 1, y: 0 },
      "grid horizontal",
      true,
    ),
  ];
}

/**
 * The 1-D snap targets for a node's BORDER (its drawn silhouette), rotated by
 * the node's `direction` around its center — matching how the renderer draws
 * the shape (`translate(center) rotate(direction)`).
 *   - ellipse / otimes / ocross / odot → one EllipseTarget (the outer ellipse);
 *   - box / boxcross            → the 4 rectangle edges;
 *   - arrow                     → 2 straight edges + 1 cubic (the bulged back);
 *   - cross                     → the 2 stroke arms (its only geometry).
 */
function nodeBorderTargets(
  n: Extract<SceneObject, { type: "node" }>,
): SnapTarget1D[] {
  const { center, direction, shape } = n;
  const rad = (direction * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // Local (shape-space, centered at 0) → world.
  const w = (lx: number, ly: number): Point => ({
    x: center.x + lx * cos - ly * sin,
    y: center.y + lx * sin + ly * cos,
  });
  const seg = (a: Point, b: Point): SegmentTarget =>
    new SegmentTarget(a, b, "node border");
  // A cubic tangent (angle in degrees, length) pointing from a world endpoint
  // toward a world control point — lets us rebuild a BezierTarget directly from
  // control points expressed in world space (matching the renderer's path).
  const tan = (
    from: Point,
    ctrl: Point,
  ): { angle: number; length: number } => ({
    angle: (Math.atan2(ctrl.y - from.y, ctrl.x - from.x) * 180) / Math.PI,
    length: Math.hypot(ctrl.x - from.x, ctrl.y - from.y),
  });

  switch (shape.kind) {
    case "ellipse":
      return [
        new EllipseTarget(center, shape.rx, shape.ry, direction, "node border"),
      ];
    case "otimes":
    case "ocross":
    case "odot":
      return [
        new EllipseTarget(
          center,
          shape.width / 2,
          shape.height / 2,
          direction,
          "node border",
        ),
      ];
    case "box":
    case "boxcross": {
      const hx = shape.width / 2;
      const hy = shape.height / 2;
      const a = w(-hx, -hy);
      const b = w(hx, -hy);
      const c = w(hx, hy);
      const d = w(-hx, hy);
      return [seg(a, b), seg(b, c), seg(c, d), seg(d, a)];
    }
    case "arrow": {
      // Mirrors the renderer's path (svg-renderer.ts, "arrow" case):
      //   M (-hx, hy) → L (hx, 0) → L (-hx, -hy)
      //               → cubic back, bulging toward +x, ending at (-hx, hy).
      // So the silhouette is 2 straight edges + 1 cubic back. Snapping
      // the cubic (rather than a straight base) makes projection AND
      // intersections track the real outline.
      const hx = shape.width / 2;
      const hy = shape.height / 2;
      const tip = w(hx, 0);
      const top = w(-hx, -hy); // top-left corner
      const bot = w(-hx, hy); // bottom-left corner
      // Back cubic control points (renderer-relative ctrls from `top`:
      // (hx/4, hy/2) then (hx/4, 3·hy/2)) expressed in local → world space.
      const c1 = w((-3 * hx) / 4, -hy / 2); // near `top`
      const c2 = w((-3 * hx) / 4, hy / 2); // near `bot`
      return [
        seg(bot, tip),
        seg(tip, top),
        new BezierTarget(top, bot, tan(top, c1), tan(bot, c2), "node border"),
      ];
    }
    case "cross": {
      const hx = shape.width / 2;
      const hy = shape.height / 2;
      return [seg(w(-hx, 0), w(hx, 0)), seg(w(0, -hy), w(0, hy))];
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Marker center along an edge's corrected BASELINE at `position`% (by arc
 * length). Mirrors the renderer's `renderInlineMarker`, which places markers on
 * the baseline (the endpoint-corrected curve the decoration wraps around, NOT
 * the wiggle and NOT the chord) — so snapping to a marker lands exactly
 * where it is drawn, even on curved/wavy edges. Uses the same
 * `sampleEdgeBaseline` sampler the renderer uses, then walks by arc length.
 */
function markerCenter(
  marker: CurveMarker,
  edge: Extract<SceneObject, { type: "edge" }>,
  scene: Scene,
): Point {
  const baseline = scene.sampleEdgeBaseline(
    edge.start,
    edge.end,
    edge.curvature,
    edge.angle ?? 0,
    edge.lineType,
    0,
  ) as unknown as ReadonlyArray<Point>;
  const t = marker.position / 100;
  const p = pointAlongPolyline(baseline, t);
  // Apply the marker's shift so the snap point lands where the glyph is drawn.
  // The shift frame needs the baseline tangent at t (when orientToTangent is
  // on); take it by a small central difference along the baseline.
  const eps = 1e-3;
  const ahead = pointAlongPolyline(baseline, t + eps);
  const behind = pointAlongPolyline(baseline, t - eps);
  const tangentDeg =
    (Math.atan2(ahead.y - behind.y, ahead.x - behind.x) * 180) / Math.PI;
  const s = shiftVector(marker, tangentDeg);
  return { x: p.x + s.x, y: p.y + s.y };
}

/**
 * Point at fraction `t` of a polyline's arc length. `t` outside [0,1]
 * extrapolates along the first/last segment (matching the renderer's marker
 * placement and the engine's "position may be <0 or >100" contract).
 */
function pointAlongPolyline(poly: ReadonlyArray<Point>, t: number): Point {
  const n = poly.length;
  if (n === 0) return { x: 0, y: 0 };
  if (n === 1) return { x: poly[0]!.x, y: poly[0]!.y };

  const segLen: number[] = [];
  let total = 0;
  for (let i = 0; i + 1 < n; i++) {
    const L = Math.hypot(
      poly[i + 1]!.x - poly[i]!.x,
      poly[i + 1]!.y - poly[i]!.y,
    );
    segLen.push(L);
    total += L;
  }
  if (total === 0) return { x: poly[0]!.x, y: poly[0]!.y };

  const target = t * total;
  if (target <= 0) {
    const a = poly[0]!;
    const b = poly[1]!;
    const first = segLen[0]!;
    const u = first === 0 ? 0 : target / first;
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
  }
  if (target >= total) {
    const a = poly[n - 2]!;
    const b = poly[n - 1]!;
    const last = segLen[n - 2]!;
    const u = last === 0 ? 0 : (target - (total - last)) / last;
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
  }
  let acc = 0;
  for (let i = 0; i < segLen.length; i++) {
    const L = segLen[i]!;
    if (acc + L >= target) {
      const a = poly[i]!;
      const b = poly[i + 1]!;
      const f = L === 0 ? 0 : (target - acc) / L;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    acc += L;
  }
  return { x: poly[n - 1]!.x, y: poly[n - 1]!.y };
}

/** True when the edge's endpoints coincide (a full-circle loop). Matches the
 *  engine's loop threshold in geometry.rs. */
function isLoop(e: { start: Point; end: Point }): boolean {
  return Math.hypot(e.end.x - e.start.x, e.end.y - e.start.y) < 1e-6;
}

/** Center of a loop's circle: `start + |sagitta|*(sin angle, -cos angle)`.
 *  Kept in sync with the renderer (curvatureSubpathD) and the engine
 *  (BaseCurve::full_circle). */
function loopCenter(start: Point, sagitta: number, angleDeg: number): Point {
  const r = Math.abs(sagitta);
  const a = (angleDeg * Math.PI) / 180;
  return { x: start.x + r * Math.sin(a), y: start.y - r * Math.cos(a) };
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}
