/* =============================================================================
 * ui/render/objects.ts — Scene objects as SVG elements
 * -----------------------------------------------------------------------------
 * `drawObjects` is the one entry point, used by the canvas renderer and by the
 * ghost of a paste. Each element carries `data-id`: it is how pointer events
 * and box selection find the object. Visible geometry is transparent to the
 * pointer and an invisible hit element of the right shape catches the clicks.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type {
  Edge,
  Node,
  PathObject,
  Scene,
  SceneObject,
} from "../../generated/wasm/engine.js";
import { HIT_STROKE_WIDTH_PX } from "../node-metrics.js";
import { svgElement } from "../svg.js";
import { centerLineD, continueAlongEdgeD, visibleLinesD } from "./curve.js";
import { glyphHitArea, glyphVisual } from "./glyph.js";
import { renderMarkers } from "./marker.js";
import { applyFilling, applyStroke, PatternDefs } from "./style.js";
import { renderText } from "./text.js";

/** Everything the drawers need besides the object itself. */
interface DrawContext {
  scene: Scene;
  /** The edges being drawn, to resolve the references of a path. */
  edges: ReadonlyMap<string, Edge>;
  defs: PatternDefs;
}

/**
 * Draws `objects` into `group`, in stacking order (first = back), and returns
 * the element of each visible one by id. `patternIdPrefix` must be unique to
 * the group.
 *
 * Hidden objects are not drawn at all, which also makes them unclickable and
 * keeps them out of box selection and of the image exports.
 */
export function drawObjects(
  group: SVGGElement,
  objects: readonly SceneObject[],
  scene: Scene,
  patternIdPrefix: string,
): Map<string, SVGElement> {
  const defs = new PatternDefs(patternIdPrefix);
  group.appendChild(defs.element);

  const edges = new Map<string, Edge>();
  for (const o of objects) if (o.type === "edge") edges.set(o.id, o);

  const elements = new Map<string, SVGElement>();
  for (const o of objects) {
    if (o.visible === false) continue;
    const el = renderObject(o, { scene, edges, defs });
    el.setAttribute("data-id", o.id);
    group.appendChild(el);
    elements.set(o.id, el);
  }
  return elements;
}

function renderObject(o: SceneObject, ctx: DrawContext): SVGElement {
  switch (o.type) {
    case "node":
      return renderNode(o, ctx.defs);
    case "edge":
      return renderEdge(o, ctx);
    case "text":
      return renderText(o);
    case "path":
      return renderPath(o, ctx);
  }
}

function renderNode(n: Node, defs: PatternDefs): SVGElement {
  const g = svgElement("g", {
    transform: `translate(${n.center.x},${n.center.y}) rotate(${n.direction})`,
  });
  g.append(
    glyphVisual(n, { defs, ownerRotationDeg: n.direction }),
    glyphHitArea(n.shape),
  );
  return g;
}

/** The hit line follows the CENTER of the edge with a transparent stroke of
 *  constant screen width, wide enough to cover both strands of a double. */
function renderEdge(e: Edge, { scene, defs }: DrawContext): SVGElement {
  const g = svgElement("g");
  g.append(
    ...renderEdgeLines(scene, e),
    svgElement("path", {
      "d":              centerLineD(scene, e),
      "fill":           "none",
      "stroke":         "transparent",
      "stroke-width":   HIT_STROKE_WIDTH_PX,
      "vector-effect":  "non-scaling-stroke",
      "pointer-events": "stroke",
      "data-hit":       "stroke",
    }),
    ...renderMarkers(scene, e, defs),
  );
  return g;
}

/** The visible line(s) of an edge, transparent to the pointer. */
export function renderEdgeLines(
  scene: Scene,
  e: Omit<Edge, "id" | "markers">,
): SVGPathElement[] {
  return visibleLinesD(scene, e).map((d) => {
    const path = svgElement("path", { d });
    applyStroke(path, e.stroke);
    path.setAttribute("fill", "none");
    path.setAttribute("pointer-events", "none");
    return path;
  });
}

/** A path is only a fill (its edges draw their own strokes), clickable on its
 *  painted area. */
function renderPath(p: PathObject, ctx: DrawContext): SVGElement {
  const path = svgElement("path", { d: pathOutlineD(p, ctx) });
  applyFilling(path, p.filling, { defs: ctx.defs, ownerRotationDeg: 0 });
  path.setAttribute("stroke", "none");
  path.setAttribute("pointer-events", "fill");
  return path;
}

/** The closed outline along the member edges, in order. Gaps between two edges
 *  become straight segments; references to missing edges are skipped. */
function pathOutlineD(p: PathObject, { scene, edges }: DrawContext): string {
  const commands: string[] = [];
  let pen: Point | null = null;
  for (const { id, reversed } of p.edges) {
    const edge = edges.get(id);
    if (!edge) continue;
    const [from, to]: [Point, Point] = reversed
      ? [edge.end, edge.start]
      : [edge.start, edge.end];
    if (pen === null) {
      commands.push(`M${from.x},${from.y}`);
    } else if (pen.x !== from.x || pen.y !== from.y) {
      commands.push(`L${from.x},${from.y}`);
    }
    commands.push(continueAlongEdgeD(scene, edge, reversed));
    pen = to;
  }
  if (pen !== null) commands.push("Z");
  return commands.join(" ");
}
