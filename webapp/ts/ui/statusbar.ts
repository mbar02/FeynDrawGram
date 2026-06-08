/* =============================================================================
 * ui/statusbar.ts — Status bar updates
 * -----------------------------------------------------------------------------
 * Exposes simple methods to write into the status bar fields. It does not know
 * the data source: the caller (main.ts) passes ready-made values.
 * ========================================================================== */

import type { Point } from "../core/geometry.js";

export interface StatusFields {
  coords: HTMLElement;
  selection: HTMLElement;
  tool: HTMLElement;
  zoom: HTMLElement;
}

export class StatusBar {
  constructor(private readonly fields: StatusFields) {}

  /** Updates the mouse coordinates (integers, canvas system). */
  setCoords(p: Point): void {
    this.fields.coords.textContent = `${Math.round(p.x)}, ${Math.round(p.y)}`;
  }

  /** Updates the selected object's label (null = none). */
  setSelection(label: string | null): void {
    this.fields.selection.textContent = label ?? "—";
  }

  /** Updates the active tool name. */
  setTool(label: string): void {
    this.fields.tool.textContent = label;
  }

  /** Updates the zoom level (1 = 100%). */
  setZoom(zoom: number): void {
    this.fields.zoom.textContent = `${Math.round(zoom * 100)}%`;
  }
}
