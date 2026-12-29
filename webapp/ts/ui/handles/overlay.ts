/* =============================================================================
 * ui/handles/overlay.ts — Visual handle layer
 * -----------------------------------------------------------------------------
 * Subscribes to scene events, selection changes, and viewport changes.
 *   - ONE object selected: its handles (and the lines of its tangents);
 *   - MORE than one: the transform box, sized on the objects as drawn. That is
 *     why the overlay must subscribe AFTER the renderer.
 *
 * Handle circles are placed in scene coordinates (inside the viewport-
 * transformed group), with radius = HANDLE_R_PX / zoom so they appear as
 * a constant size in screen pixels regardless of zoom level.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Scene } from "../../generated/wasm/engine.js";
import type { Point } from "../../core/geometry.js";
import { coalesce } from "../coalesce.js";
import { boxCorners } from "../bounds.js";
import type { SelectionModel } from "../propertypanel.js";
import { setAttributes, svgElement } from "../svg.js";
import type { ViewState } from "../view-state.js";
import { computeHandles } from "./geometry.js";
import { nodeInteractiveAtZoom } from "../node-metrics.js";
import type { HandleDesc } from "./types.js";
import { selectionVisualBox } from "./transform.js";

/** Handle circle radius in screen pixels (constant across zoom levels). */
const HANDLE_R_PX = 5;
/** Handle border stroke width in screen pixels. */
const HANDLE_SW_PX = 1.5;

const ACCENT = "var(--fdg-color-accent)";

export class HandleOverlay {
  private readonly repaint = coalesce(() => this.paint());
  /** When set, paint draws THIS transform frame instead of recomputing one —
   *  the active drag feeds live (scaled/rotated) corners so the frame tracks
   *  the cursor rather than snapping back to an axis-aligned box. */
  private activeFrame: Point[] | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly group: SVGGElement,
    selection: Pick<SelectionModel, "onSelectionChange">,
    private readonly viewState: ViewState,
    /** The committed-scene group, queried for each object's drawn `getBBox`
     *  when sizing the multi-selection transform frame. */
    private readonly sceneGroup: SVGGElement,
  ) {
    this.scene.subscribe(this.repaint);
    selection.onSelectionChange(this.repaint);
    this.viewState.subscribe(this.repaint);
    this.paint();
  }

  /** Overrides the painted frame for the duration of a transform drag; pass
   *  null to release and repaint the normal handles/box. */
  setActiveFrame(corners: Point[] | null): void {
    this.activeFrame = corners;
    this.repaint();
  }

  private paint(): void {
    this.group.replaceChildren();

    if (this.activeFrame) {
      this.renderTransformFrame(this.activeFrame);
      return;
    }

    const ids = this.scene.getSelection();
    if (ids.length > 1) {
      const box = selectionVisualBox(this.sceneGroup, ids);
      if (box) this.renderTransformFrame(boxCorners(box));
      return;
    }
    const obj = ids[0] === undefined ? undefined : this.scene.getObject(ids[0]);
    if (!obj) return;

    const { zoom } = this.viewState.get();
    let handles = computeHandles(obj);
    // A node too small on screen collapses to a single center handle — its
    // axis handles would overlap and be unusable at that scale. Snapping is
    // gated the same way in snap/targets.ts (see node-metrics.ts).
    if (obj.type === "node" && !nodeInteractiveAtZoom(obj.shape, zoom)) {
      handles = handles.filter((h) => h.kind === "node-center");
    }
    for (const h of handles) this.renderHandle(h, obj.id);
  }

  private renderHandle(h: HandleDesc, objectId: string): void {
    const { r, sw } = this.handleSize();

    if (h.linkedTo) {
      this.group.appendChild(
        svgElement("line", {
          "x1":             h.linkedTo.x,
          "y1":             h.linkedTo.y,
          "x2":             h.x,
          "y2":             h.y,
          "stroke":         ACCENT,
          "stroke-width":   sw,
          "stroke-opacity": 0.45,
          "pointer-events": "none",
        }),
      );
    }

    const tags = { "data-handle-kind": h.kind, "data-handle-obj": objectId };
    const circle = this.appendGrabCircle(h, tags);
    if (h.kind === "edge-arc-center") {
      // A dashed ring: the center of a circle, not a point of the edge.
      setAttributes(circle, {
        "fill":             "none",
        "stroke-width":     sw * 1.2,
        "stroke-dasharray": `${r * 1.4} ${r * 0.8}`,
      });
    }
  }

  /**
   * Draws the multi-selection transform frame: a dashed, faintly filled
   * quadrilateral through `corners` (TL, TR, BR, BL) with a grab handle at
   * each corner (tagged `data-xform-corner` so SelectTool can start a drag).
   */
  private renderTransformFrame(corners: Point[]): void {
    const { r, sw } = this.handleSize();
    this.group.appendChild(
      svgElement("polygon", {
        "points":           corners.map((c) => `${c.x},${c.y}`).join(" "),
        "fill":             "var(--fdg-color-accent-soft, rgba(76,139,245,0.12))",
        "fill-opacity":     0.5,
        "stroke":           ACCENT,
        "stroke-width":     sw,
        "stroke-dasharray": `${r * 1.2} ${r * 0.8}`,
        "pointer-events":   "none",
      }),
    );
    corners.forEach((c, i) => {
      this.appendGrabCircle(c, { "data-xform-corner": i });
    });
  }

  /** Adds a circle to grab at `p`, with the attributes identifying it. */
  private appendGrabCircle(
    p: Point,
    tags: Record<string, string | number>,
  ): SVGCircleElement {
    const { r, sw } = this.handleSize();
    const circle = svgElement("circle", {
      "cx":             p.x,
      "cy":             p.y,
      r,
      ...tags,
      "fill":           "var(--fdg-color-canvas)",
      "stroke":         ACCENT,
      "stroke-width":   sw * 1.5,
      "cursor":         "grab",
      "pointer-events": "all",
    });
    this.group.appendChild(circle);
    return circle;
  }

  /** Radius and border width in scene units, constant on screen. */
  private handleSize(): { r: number; sw: number } {
    const { zoom } = this.viewState.get();
    return { r: HANDLE_R_PX / zoom, sw: HANDLE_SW_PX / zoom };
  }
}
