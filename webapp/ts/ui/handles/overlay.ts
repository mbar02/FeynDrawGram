/* =============================================================================
 * ui/handles/overlay.ts — Visual handle layer
 * -----------------------------------------------------------------------------
 * Subscribes to scene events, selection changes, and viewport changes.
 * Renders handle circles (and tangent connecting lines) into #fdg-handles.
 * Handles are visible ONLY when exactly ONE object is selected.
 *
 * Handle circles are placed in scene coordinates (inside the viewport-
 * transformed group), with radius = HANDLE_R_PX / zoom so they appear as
 * a constant size in screen pixels regardless of zoom level.
 * ========================================================================== */

import type { Scene, SceneObject } from "../../generated/wasm/engine.js";
import { mapsToObjects } from "../svg-renderer.js";
import type { RendererSelection } from "../svg-renderer.js";
import type { ViewState } from "../view-state.js";
import { computeHandles } from "./geometry.js";
import { nodeInteractiveAtZoom } from "../node-metrics.js";
import type { HandleDesc } from "./types.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Handle circle radius in screen pixels (constant across zoom levels). */
const HANDLE_R_PX = 5;
/** Handle border stroke width in screen pixels. */
const HANDLE_SW_PX = 1.5;

export class HandleOverlay {
  private readonly unsubScene: () => void;
  private readonly unsubSel: () => void;
  private readonly unsubView: () => void;

  constructor(
    private readonly scene: Scene,
    private readonly group: SVGGElement,
    private readonly selection: RendererSelection,
    private readonly viewState: ViewState,
  ) {
    const repaint = () => this.paint();
    const token = this.scene.subscribe(repaint);
    this.unsubScene = () => this.scene.unsubscribe(token);
    this.unsubSel = this.selection.onSelectionChange(repaint);
    this.unsubView = this.viewState.subscribe(repaint);
    this.paint();
  }

  destroy(): void {
    this.unsubScene();
    this.unsubSel();
    this.unsubView();
  }

  private paint(): void {
    this.group.replaceChildren();

    const sel = this.selection.getSelection();
    if (sel.length !== 1) return;

    const id = sel[0]!.id;
    const allObjects = (Array.from(this.scene.listObjects()) as unknown[]).map(
      (o) => mapsToObjects(o) as SceneObject,
    );
    const obj = allObjects.find(
      (o) => (o as unknown as { id: string }).id === id,
    );
    if (!obj) return;

    const zoom = this.viewState.get().zoom;
    const r = HANDLE_R_PX / zoom;
    const sw = HANDLE_SW_PX / zoom;

    let handles = computeHandles(obj);
    // A node too small on screen collapses to a single center handle — its
    // axis handles would overlap and be unusable at that scale. Snapping is
    // gated the same way in snap/targets.ts (see node-metrics.ts).
    if (obj.type === "node" && !nodeInteractiveAtZoom(obj.shape, zoom)) {
      handles = handles.filter((h) => h.kind === "node-center");
    }

    for (const h of handles) {
      this.renderHandle(h, r, sw, id);
    }
  }

  private renderHandle(
    h: HandleDesc,
    r: number,
    sw: number,
    objectId: string,
  ): void {
    // Tangent handles: draw the connecting line first (below the circle)
    if (
      (h.kind === "edge-tan-start" || h.kind === "edge-tan-end") &&
      h.linkedTo
    ) {
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("x1", String(h.linkedTo.x));
      line.setAttribute("y1", String(h.linkedTo.y));
      line.setAttribute("x2", String(h.x));
      line.setAttribute("y2", String(h.y));
      line.setAttribute("stroke", "var(--fdg-color-accent)");
      line.setAttribute("stroke-width", String(sw));
      line.setAttribute("stroke-opacity", "0.45");
      line.setAttribute("pointer-events", "none");
      this.group.appendChild(line);
    }

    const c = document.createElementNS(SVG_NS, "circle");
    c.setAttribute("cx", String(h.x));
    c.setAttribute("cy", String(h.y));
    c.setAttribute("r", String(r));
    c.setAttribute("data-handle-kind", h.kind);
    c.setAttribute("data-handle-obj", objectId);

    const isTangent =
      h.kind === "edge-tan-start" || h.kind === "edge-tan-end";
    const isArcCenter = h.kind === "edge-arc-center";

    if (isArcCenter) {
      // Dashed ring: signals "center of circle", distinct from point handles
      c.setAttribute("fill", "none");
      c.setAttribute("stroke", "var(--fdg-color-accent)");
      c.setAttribute("stroke-width", String(sw * 1.2));
      c.setAttribute(
        "stroke-dasharray",
        `${r * 1.4} ${r * 0.8}`,
      );
    } else if (isTangent) {
      // Open circles for tangent controls
      c.setAttribute("fill", "var(--fdg-color-canvas)");
      c.setAttribute("stroke", "var(--fdg-color-accent)");
      c.setAttribute("stroke-width", String(sw * 1.5));
    } else {
      // Solid fill for all other handles (center, endpoint, midpoint)
      c.setAttribute("fill", "var(--fdg-color-canvas)");
      c.setAttribute("stroke", "var(--fdg-color-accent)");
      c.setAttribute("stroke-width", String(sw * 1.5));
    }

    c.setAttribute("cursor", "grab");
    c.setAttribute("pointer-events", "all");
    this.group.appendChild(c);
  }
}
