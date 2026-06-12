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
 *   3. Enter (or double-click on the background) commits the path. The fill
 *      uses a default solid color for now; the user edits it afterwards.
 *   4. Escape cancels and clears the ghost.
 *
 * A ghost segment follows the cursor from the current endpoint while waiting
 * for the next click, plus a tiny dot at the current endpoint, so the user
 * can see what's about to be attached.
 *
 * Picking edges from the scene relies on the data-id attribute the renderer
 * stamps on every rendered element.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type {
  EdgeRef,
  Scene,
  SceneObject,
} from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import { mapsToObjects } from "../svg-renderer.js";
import { indexBelowLowest } from "../layer-order.js";

const SVG_NS = "http://www.w3.org/2000/svg";

type EdgeObject = Extract<SceneObject, { type: "edge" }>;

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

  onPointerDown(p: Point, ev: PointerEvent): void {
    const edge = this.edgeFromEvent(ev);
    if (!edge) return; // click in empty space: ignore.

    if (this.refs.length === 0) {
      // First edge: keep natural orientation; chain endpoint = its end.
      this.refs.push({ id: edge.id, reversed: false });
      this.currentEnd = edge.end;
    } else {
      // Subsequent edge: pick the endpoint nearer to the current chain end
      // and orient accordingly. Then advance the chain to the other end.
      const distToStart = squaredDistance(this.currentEnd!, edge.start);
      const distToEnd = squaredDistance(this.currentEnd!, edge.end);
      const reversed = distToEnd < distToStart;
      this.refs.push({ id: edge.id, reversed });
      this.currentEnd = reversed ? edge.start : edge.end;
    }
    void p;
    this.updateGhost(this.currentEnd!, this.currentEnd!);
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

  /* -------- internals ------------------------------------------------------ */

  /**
   * Resolves the SVG element under the pointer event to a scene Edge, via
   * the data-id stamped on each rendered element. Returns null if the target
   * is not an edge (or has no data-id at all, e.g. the background).
   */
  private edgeFromEvent(ev: PointerEvent): EdgeObject | null {
    const target = (ev.target as Element).closest<SVGElement>("[data-id]");
    if (!target) return null;
    const id = target.getAttribute("data-id");
    if (!id) return null;
    const obj = this.scene.getObject(id);
    return obj && obj.type === "edge" ? obj : null;
  }

  private commit(): void {
    if (this.refs.length === 0) return;
    const path: SceneObject = {
      type: "path",
      id: "",
      edges: this.refs,
      // Default to a translucent fill so the path is visible immediately;
      // the user edits this via the property panel afterwards.
      filling: {
        kind: "color",
        color: { r: 200, g: 230, b: 255, a: 0.5 },
      },
    };
    // Default stacking: the fill sits just BELOW its lowest outline edge —
    // inserted there directly so creation is a single undo step.
    const edgeIds = this.refs.map((r) => r.id);
    this.scene.addObjectAt(path, indexBelowLowest(this.scene, edgeIds));
    this.cancel();
  }

  private cancel(): void {
    this.refs = [];
    this.currentEnd = null;
    if (this.ghostLine) {
      this.ghostLine.remove();
      this.ghostLine = null;
    }
    if (this.ghostDot) {
      this.ghostDot.remove();
      this.ghostDot = null;
    }
  }

  private updateGhost(from: Point, to: Point): void {
    if (this.ghostLine === null) {
      this.ghostLine = document.createElementNS(SVG_NS, "line");
      this.ghostLine.setAttribute("stroke", "currentColor");
      this.ghostLine.setAttribute("stroke-width", "2");
      this.ghostLine.setAttribute("stroke-dasharray", "4 4");
      this.ghostLine.setAttribute("opacity", "0.85");
      this.ghostLine.setAttribute("pointer-events", "none");
      this.ghost.appendChild(this.ghostLine);
    }
    this.ghostLine.setAttribute("x1", String(from.x));
    this.ghostLine.setAttribute("y1", String(from.y));
    this.ghostLine.setAttribute("x2", String(to.x));
    this.ghostLine.setAttribute("y2", String(to.y));

    if (this.ghostDot === null) {
      this.ghostDot = document.createElementNS(SVG_NS, "circle");
      this.ghostDot.setAttribute("r", "4");
      this.ghostDot.setAttribute("fill", "currentColor");
      this.ghostDot.setAttribute("opacity", "0.9");
      this.ghostDot.setAttribute("pointer-events", "none");
      this.ghost.appendChild(this.ghostDot);
    }
    this.ghostDot.setAttribute("cx", String(from.x));
    this.ghostDot.setAttribute("cy", String(from.y));
  }
}

function squaredDistance(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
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
  const edges: EdgeObject[] = [];
  for (const id of edgeIds) {
    const raw = scene.getObject(id);
    if (raw == null) continue;
    const obj = mapsToObjects(raw) as SceneObject;
    if (obj.type === "edge") edges.push(obj);
  }
  if (edges.length === 0) return null;

  // Chain the edges by NEAREST VERTEX, not by selection/creation order: start
  // from the first edge, then repeatedly attach the remaining edge whose
  // nearest endpoint is closest to the running chain end, orienting it
  // (`reversed`) so it connects there. This builds a connected polyline
  // regardless of the order the edges were created or selected in.
  // `currentEnd` is annotated `Point` (not narrowed from a nullable) so the
  // reassignment-from-comparison doesn't trip the TS7022 cycle.
  const remaining = edges.slice();
  const refs: EdgeRef[] = [];
  const first = remaining.shift()!;
  refs.push({ id: first.id, reversed: false });
  let currentEnd: Point = first.end;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestReversed = false;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const e = remaining[i]!;
      // Attaching at the edge's start = forward (reversed:false), exit at end;
      // attaching at its end = reversed:true, exit at start.
      const dStart = squaredDistance(currentEnd, e.start);
      const dEnd = squaredDistance(currentEnd, e.end);
      if (dStart < bestDist) {
        bestDist = dStart;
        bestIdx = i;
        bestReversed = false;
      }
      if (dEnd < bestDist) {
        bestDist = dEnd;
        bestIdx = i;
        bestReversed = true;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0]!;
    refs.push({ id: chosen.id, reversed: bestReversed });
    currentEnd = bestReversed ? chosen.start : chosen.end;
  }

  const path: SceneObject = {
    type: "path",
    id: "",
    edges: refs,
    filling: { kind: "color", color: { r: 200, g: 230, b: 255, a: 0.5 } },
  };
  // Default stacking: insert just BELOW the lowest of the outline edges, so
  // the fill sits behind the lines — one undoable command, no follow-up reorder.
  return scene.addObjectAt(path, indexBelowLowest(scene, edgeIds));
}
