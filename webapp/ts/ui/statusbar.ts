/* =============================================================================
 * ui/statusbar.ts — Status bar updates
 * -----------------------------------------------------------------------------
 * Exposes simple methods to write into the status bar fields. It does not know
 * the data source: the caller (main.ts) passes ready-made values.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Point } from "../core/geometry.js";

export interface StatusFields {
  coords: HTMLElement;
  tool: HTMLElement;
  zoom: HTMLElement;
}

export class StatusBar {
  constructor(private readonly fields: StatusFields) {}

  /** Updates the mouse coordinates (integers, canvas system). */
  setCoords(p: Point): void {
    this.fields.coords.textContent = `${Math.round(p.x)}, ${Math.round(p.y)}`;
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
