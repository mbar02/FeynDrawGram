/* =============================================================================
 * ui/tools/path-tool.ts — Build a path by picking existing edges
 * -----------------------------------------------------------------------------
 * A `path` is NOT created by drawing N segments — it references existing
 * scene edges with an orientation flag. So the Path tool works like this:
 *
 *   1. Click on an existing edge to start the path. Its natural orientation
 *      (reversed = false) is used; the "current endpoint" becomes its end.
 *   2. Click another edge. The app picks the endpoint nearest to the current
 *      endpoint and sets `reversed` accordingly, then advances the current
 *      endpoint to the other end of that edge.
 *   3. Enter commits the path. The fill uses a default solid color; the user
 *      edits it afterwards.
 *   4. Escape cancels and clears the ghost.
 *
 * A ghost segment follows the cursor from the current endpoint while waiting
 * for the next click, plus a tiny dot at the current endpoint, so the user
 * can see what's about to be attached.
 *
 * Picking edges from the scene relies on the data-id attribute the renderer
 * stamps on every rendered element.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { PATH_FILL_COLOR } from "../../core/defaults.js";
import { distance, type Point } from "../../core/geometry.js";
import type { Edge, EdgeRef, Scene } from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import { setAttributes, svgElement } from "../svg.js";
import { indexBelowLowest } from "../layer-order.js";

export class PathTool implements ToolHandler {
  readonly id = "path" as const;

  private refs: EdgeRef[] = [];
  /** End of the chain so far (where the next edge should connect). */
  private currentEnd: Point | null = null;
  private ghostLine: SVGLineElement | null = null;
  private ghostDot: SVGCircleElement | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly ghost: SVGGElement,
  ) {}

  onPointerDown(_p: Point, ev: PointerEvent): void {
    const edge = this.edgeFromEvent(ev);
    if (!edge) return; // click in empty space: ignore.

    // The first edge keeps its natural orientation; the next ones attach by
    // their endpoint closer to the end of the chain.
    const { reversed } =
      this.currentEnd === null
        ? { reversed: false }
        : closerEndpoint(edge, this.currentEnd);
    this.refs.push({ id: edge.id, reversed });
    this.currentEnd = exitPoint(edge, reversed);
    this.updateGhost(this.currentEnd, this.currentEnd);
  }

  onPointerMove(p: Point): void {
    if (this.currentEnd === null) return;
    this.updateGhost(this.currentEnd, p);
  }

  onKey(ev: KeyboardEvent): boolean {
    if (ev.key === "Escape" && this.refs.length > 0) {
      this.cancel();
      return true;
    }
    if (ev.key === "Enter" && this.refs.length > 0) {
      this.commit();
      return true;
    }
    return false;
  }

  onDeactivate(): void {
    this.cancel();
  }

  /* -------- internals ----------------------------------------------------- */

  /**
   * Resolves the SVG element under the pointer event to a scene Edge, via
   * the data-id stamped on each rendered element. Returns null if the target
   * is not an edge (or has no data-id at all, e.g. the background).
   */
  private edgeFromEvent(ev: PointerEvent): Edge | null {
    const target = (ev.target as Element).closest<SVGElement>("[data-id]");
    if (!target) return null;
    const id = target.getAttribute("data-id");
    if (!id) return null;
    const obj = this.scene.getObject(id);
    return obj?.type === "edge" ? obj : null;
  }

  private commit(): void {
    if (this.refs.length === 0) return;
    addPath(this.scene, this.refs);
    this.cancel();
  }

  private cancel(): void {
    this.refs = [];
    this.currentEnd = null;
    this.ghostLine?.remove();
    this.ghostLine = null;
    this.ghostDot?.remove();
    this.ghostDot = null;
  }

  private updateGhost(from: Point, to: Point): void {
    if (this.ghostLine === null) {
      this.ghostLine = svgElement("line", {
        "stroke":           "currentColor",
        "stroke-width":     2,
        "stroke-dasharray": "4 4",
        "opacity":          0.85,
        "pointer-events":   "none",
      });
      this.ghost.appendChild(this.ghostLine);
    }
    setAttributes(this.ghostLine, {
      x1: from.x,
      y1: from.y,
      x2: to.x,
      y2: to.y,
    });

    if (this.ghostDot === null) {
      this.ghostDot = svgElement("circle", {
        "r":              4,
        "fill":           "currentColor",
        "opacity":        0.9,
        "pointer-events": "none",
      });
      this.ghost.appendChild(this.ghostDot);
    }
    setAttributes(this.ghostDot, { cx: from.x, cy: from.y });
  }
}

/** Which way to traverse `edge` so that it starts at the endpoint closer to
 *  `p`, and how far that endpoint is. */
function closerEndpoint(
  edge: Edge,
  p: Point,
): { reversed: boolean; distance: number } {
  const toStart = distance(p, edge.start);
  const toEnd = distance(p, edge.end);
  return { reversed: toEnd < toStart, distance: Math.min(toStart, toEnd) };
}

/** Where a traversal of `edge` ends. */
function exitPoint(edge: Edge, reversed: boolean): Point {
  return reversed ? edge.start : edge.end;
}

/** Adds a path bounded by `edges`, just BELOW the lowest of them so the fill
 *  sits behind the lines: one undo step. */
function addPath(scene: Scene, edges: EdgeRef[]): string {
  const index = indexBelowLowest(scene, edges.map((e) => e.id));
  return scene.addObjectAt(
    {
      type:    "path",
      id:      "",
      edges,
      filling: { kind: "color", color: PATH_FILL_COLOR },
    },
    index,
  );
}

/**
 * Builds a Path object from a set of already-selected edges (the Polyline
 * tool's "use the selected lines as the fill border" workflow). The edges are
 * chained by NEAREST VERTEX (greedy nearest-endpoint), NOT by the order they
 * were selected/created, and each one's `reversed` flag is set so it connects
 * end-to-start — producing a connected polyline. Returns the new path's id, or
 * null if none of the ids resolved to an edge.
 *
 * The CALLER is responsible for having verified every selected object is an
 * edge (and for showing an error otherwise) — this only reads edges and
 * silently skips anything that isn't one.
 */
export function buildPathFromSelectedEdges(
  scene: Scene,
  edgeIds: readonly string[],
): string | null {
  const remaining: Edge[] = edgeIds
    .map((id) => scene.getObject(id))
    .filter((o) => o?.type === "edge");
  const first = remaining.shift();
  if (!first) return null;

  const refs: EdgeRef[] = [{ id: first.id, reversed: false }];
  let end: Point = first.end;
  while (remaining.length > 0) {
    // Attach the edge with the endpoint closest to the end of the chain.
    const candidates = remaining.map((edge) => closerEndpoint(edge, end));
    const best = candidates.reduce(
      (min, c, i) => (c.distance < candidates[min]!.distance ? i : min),
      0,
    );
    const { reversed } = candidates[best]!;
    const [edge] = remaining.splice(best, 1);
    refs.push({ id: edge!.id, reversed });
    end = exitPoint(edge!, reversed);
  }
  return addPath(scene, refs);
}
