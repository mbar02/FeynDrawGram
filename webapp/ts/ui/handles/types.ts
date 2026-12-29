/* =============================================================================
 * ui/handles/types.ts — Handle kinds and descriptors
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";

/** Identifies the role of a handle on its parent object. */
export type HandleKind =
  | "text-origin"
  // Node handles
  | "node-center"
  | "node-axis-px"   // +x local axis (right side for direction=0°)
  | "node-axis-nx"   // -x local axis
  | "node-axis-py"   // +y local axis (down in SVG for direction=0°)
  | "node-axis-ny"   // -y local axis
  // Edge handles (arc and straight)
  | "edge-start"
  | "edge-end"
  | "edge-mid"        // arc midpoint, or chord midpoint in straight mode
  | "edge-arc-center" // center of the supporting circle (arc mode only)
  // Edge handles (bezier)
  | "edge-tan-start"  // bezier tangent control attached to start
  | "edge-tan-end";   // bezier tangent control attached to end

/** A computed handle: scene-space position and its role. */
export interface HandleDesc {
  kind: HandleKind;
  x: number;
  y: number;
  /** For bezier tangent handles: the endpoint they visually connect to. */
  linkedTo?: Point;
}

/** Returns the local-axis angle (degrees) for a node axis handle, or null. */
export function nodeLocalAngle(kind: HandleKind): number | null {
  switch (kind) {
    case "node-axis-px": return 0;
    case "node-axis-nx": return 180;
    case "node-axis-py": return 90;
    case "node-axis-ny": return -90;
    default: return null;
  }
}
