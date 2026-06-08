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
import { nodeInteractiveAtZoom } from "../node-metrics.js";
import type { SnapTarget0D, SnapTarget1D } from "./types.js";

/* -------------------------------------------------------------------------- */
/* Public entry points                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Enumerates every 0-D and 1-D snap target contributed by a scene object,
 * filtered by the current objectSnap flags. The arrays are returned together
 * so the engine can iterate both without re-dispatching.
 */
export function targetsForObject(
  obj: SceneObject,
  view: ViewStateData,
): { p0: SnapTarget0D[]; p1: SnapTarget1D[] } {
  const p0: SnapTarget0D[] = [];
  const p1: SnapTarget1D[] = [];
  const flags = view.objectSnap;

  switch (obj.type) {
    case "node": {
      if (flags.nodeCenters) {
        p0.push({ kind: "0d", point: obj.center, label: "node center" });
      }
      if (flags.nodeBorders && nodeInteractiveAtZoom(obj.shape, view.zoom)) {
        // The node's OUTLINE as 1-D targets: an EllipseTarget for round
        // silhouettes, segment edges for the polygonal ones. Snap projects
        // onto the border (intersections with ellipses are not computed).
        // Suppressed when the node is too small on screen — only its center
        // (above) stays snappable, matching the handle overlay.
        for (const t of nodeBorderTargets(obj)) p1.push(t);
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
        // intersect.ts / closest.
        const arc = new ArcTarget(obj.start, obj.end, obj.curvature.sagitta);
        p0.push({
          kind: "0d",
          point: arc.center(),
          label: "arc center",
        });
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
          p1.push(new ArcTarget(obj.start, obj.end, c.sagitta, "edge arc"));
        } else if (c.kind === "bezier") {
          p1.push(
            new BezierTarget(
              obj.start,
              obj.end,
              c.startTangent,
              c.endTangent,
              "edge bezier",
            ),
          );
        } else {
          p1.push(new SegmentTarget(obj.start, obj.end, "edge segment"));
        }
      }
      if (flags.bezierTangentHandles && obj.curvature.kind === "bezier") {
        // Two infinite tangent guide lines, one through each endpoint,
        // along the Bezier's tangent direction at that endpoint. Contributes
        // even when the edge is NOT the one being edited — exactly to let
        // the user line up a NEW curve with an existing one's tangents.
        const tStart = obj.curvature.startTangent;
        const tEnd = obj.curvature.endTangent;
        p1.push(
          new LineTarget(
            obj.start,
            { x: Math.cos(degToRad(tStart.angle)), y: Math.sin(degToRad(tStart.angle)) },
            "bezier start tangent",
          ),
        );
        p1.push(
          new LineTarget(
            obj.end,
            { x: Math.cos(degToRad(tEnd.angle)), y: Math.sin(degToRad(tEnd.angle)) },
            "bezier end tangent",
          ),
        );
      }
      if (flags.markerCenters) {
        for (const marker of obj.markers ?? []) {
          p0.push({
            kind: "0d",
            point: markerCenter(marker, obj.start, obj.end),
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
 *   - ellipse / otimes / ocross → one EllipseTarget (the outer ellipse);
 *   - box / boxcross            → the 4 rectangle edges;
 *   - arrow                     → the 3 triangle edges;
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

  switch (shape.kind) {
    case "ellipse":
      return [new EllipseTarget(center, shape.rx, shape.ry, direction, "node border")];
    case "otimes":
    case "ocross":
      return [
        new EllipseTarget(center, shape.width / 2, shape.height / 2, direction, "node border"),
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
      const hx = shape.width / 2;
      const hy = shape.height / 2;
      const tip = w(hx, 0);
      const b1 = w(-hx, hy);
      const b2 = w(-hx, -hy);
      return [seg(tip, b1), seg(b1, b2), seg(b2, tip)];
    }
    case "cross": {
      const hx = shape.width / 2;
      const hy = shape.height / 2;
      return [seg(w(-hx, 0), w(hx, 0)), seg(w(0, -hy), w(0, hy))];
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Approximate marker center along an edge's chord at `position`%. This
 * mirrors the renderer's `renderInlineMarker` — wrong for curved edges,
 * fine for straight ones, replaced when curve sampling lands. Until then,
 * keeping it identical to what the user sees on screen avoids the surprise
 * of snapping somewhere visibly different from the rendered marker.
 */
function markerCenter(marker: CurveMarker, start: Point, end: Point): Point {
  const t = marker.position / 100;
  return {
    x: start.x + (end.x - start.x) * t,
    y: start.y + (end.y - start.y) * t,
  };
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}
