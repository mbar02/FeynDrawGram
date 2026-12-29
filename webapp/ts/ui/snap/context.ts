/* =============================================================================
 * ui/snap/context.ts — Per-drag snap context (what NOT to snap to)
 * -----------------------------------------------------------------------------
 * An object must not snap to ITSELF while you drag it (the moving feature, its
 * mid-point, its supporting line, its own intersections — all of which move
 * with the drag and at a one-frame lag, which produced "snap does strange
 * things"). This holder is set by the active drag and read by CanvasInput on
 * every pointer event:
 *
 *   - `exclude`     : object ids whose targets are skipped while dragging;
 *   - `extraPoints` : the FIXED handles of the dragged object — re-added as
 *                     explicit snap points so an endpoint can still snap to
 *                     its edge's OTHER, non-moving endpoint (owner spec: "snap
 *                     only to handles that aren't selected and are fixed during
 *                     the move").
 *
 * Shift-constrained drag dynamics (direction lock, slide-along-circle, …) live
 * in handles/edge-drag.ts and are unaffected — they constrain the
 * already-snapped cursor, so excluding self-snap only makes that cursor cleaner.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";

export interface SnapExtraPoint {
  readonly point: Point;
  readonly label?: string;
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

export class SnapContext {
  private _exclude: ReadonlySet<string>      = EMPTY_IDS;
  private _extra:   readonly SnapExtraPoint[] = [];

  /** Object ids whose snap targets are suppressed (empty when not dragging). */
  get exclude(): ReadonlySet<string> {
    return this._exclude;
  }

  /** Fixed handles kept snappable even though their object is excluded. */
  get extraPoints(): readonly SnapExtraPoint[] {
    return this._extra;
  }

  /** Begin a drag: suppress `excludeIds`, keep `fixed` as explicit points. */
  beginDrag(
    excludeIds: Iterable<string>,
    fixed:      readonly SnapExtraPoint[] = [],
  ): void {
    this._exclude = new Set(excludeIds);
    this._extra   = fixed;
  }

  /** Drag ended (or never started): restore full-store snapping. */
  clear(): void {
    this._exclude = EMPTY_IDS;
    this._extra   = [];
  }
}
