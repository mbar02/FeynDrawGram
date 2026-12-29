/* =============================================================================
 * ui/tools/pan-tool.ts — Grab-to-pan navigation tool
 * -----------------------------------------------------------------------------
 * A non-creating tool: while active, a left-button drag pans the view (same as
 * the viewport's middle-button drag, but as a dedicated toolbar tool).
 *
 * It works in SCREEN pixels, not snapped scene coords, so it ignores the `p`
 * CanvasInput hands it and reads `ev.clientX/Y` directly. Panning = move the
 * view by the drag delta divided by zoom, matching `CanvasViewport`'s own pan
 * math (the transform is `scale(zoom) translate(pan)`, so a screen delta of
 * `d` px shifts `pan` by `d / zoom` scene units).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type { ToolHandler } from "../canvas-input.js";
import type { ViewState } from "../view-state.js";

export class PanTool implements ToolHandler {
  readonly id = "pan" as const;

  /** Active drag: pointer id + the client position and pan at drag start. */
  private drag: {
    pointerId: number;
    startClient: Point;
    startPan: Point;
  } | null = null;

  constructor(
    private readonly svg: SVGSVGElement,
    private readonly viewState: ViewState,
  ) {}

  onActivate(): void {
    this.svg.style.cursor = "grab";
  }

  onDeactivate(): void {
    this.svg.style.cursor = "";
    this.drag = null;
  }

  onPointerDown(_p: Point, ev: PointerEvent): void {
    this.drag = {
      pointerId: ev.pointerId,
      startClient: { x: ev.clientX, y: ev.clientY },
      startPan: { ...this.viewState.get().pan },
    };
    try {
      this.svg.setPointerCapture(ev.pointerId);
    } catch {
      /* capture may fail; the drag still works over the SVG */
    }
    this.svg.style.cursor = "grabbing";
  }

  onPointerMove(_p: Point, ev: PointerEvent): void {
    if (this.drag === null || ev.pointerId !== this.drag.pointerId) return;
    const zoom = this.viewState.get().zoom;
    this.viewState.update({
      pan: {
        x: this.drag.startPan.x + (ev.clientX - this.drag.startClient.x) / zoom,
        y: this.drag.startPan.y + (ev.clientY - this.drag.startClient.y) / zoom,
      },
    });
  }

  onPointerUp(_p: Point, ev: PointerEvent): void {
    if (this.drag === null) return;
    try {
      this.svg.releasePointerCapture(ev.pointerId);
    } catch {
      /* may already be released */
    }
    this.drag = null;
    this.svg.style.cursor = "grab";
  }

  onPointerCancel(): void {
    this.drag = null;
    this.svg.style.cursor = "grab";
  }
}
