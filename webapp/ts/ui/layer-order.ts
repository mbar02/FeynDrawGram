/* =============================================================================
 * ui/layer-order.ts — Default stacking placement for newly created objects
 * -----------------------------------------------------------------------------
 * The draw/stacking order IS the scene's object Vec order (first = back/bottom,
 * last = front/top). `Scene.addObject` appends (lands on TOP) — right for nodes
 * and text; edges and polylines instead pass an explicit Vec index to
 * `Scene.addObjectAt`, so creation + placement is ONE undoable command:
 *
 *   - edge     → index 0 (bottom: under the nodes/text it connects);
 *   - polyline → `indexBelowLowest(scene, itsEdgeIds)` (just below the
 *                lowest-stacked of its outline edges, so the fill sits behind
 *                the lines).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Scene } from "../generated/wasm/engine.js";

/**
 * The Vec index at which a new object should be inserted to sit just BELOW the
 * lowest-stacked of the objects in `ids`. Falls back to the TOP (current
 * length) when none of `ids` is in the scene.
 */
export function indexBelowLowest(
  scene: Scene,
  ids: readonly string[],
): number {
  const objects = scene.listObjects();
  const wanted = new Set(ids);
  const lowest = objects.findIndex((o) => wanted.has(o.id));
  return lowest === -1 ? objects.length : lowest;
}
