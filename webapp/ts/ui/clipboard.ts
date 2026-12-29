/* =============================================================================
 * ui/clipboard.ts — Copy / cut / prepare-paste of scene objects
 * -----------------------------------------------------------------------------
 * A session-only, in-memory clipboard of deep object snapshots. Copy snapshots
 * the selection; cut also removes it. PASTE is split: `preparePaste()` returns
 * clones (with fresh ids and remapped EdgeRefs) ready to be PLACED, and the
 * actual scene insertion happens in CanvasInput's paste-placement (the clones
 * follow the cursor until a click drops them). Pre-assigning ids in TS lets the
 * whole paste — paths included — go in ONE `Scene.addObjects` call, i.e. one
 * undo step (a path references its edges by id, so the new edge ids must exist
 * before the path is added).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Scene, SceneObject } from "../generated/wasm/engine.js";

/** Session clipboard (not persisted; survives selections, not reloads). */
let clipboard: SceneObject[] = [];

/** Snapshots the current selection into the clipboard. */
export function copySelection(scene: Scene): void {
  clipboard = scene
    .getSelection()
    .map((id) => scene.getObject(id))
    .filter((o) => o !== undefined);
}

/** Copy, then remove the selection (one undoable removal). */
export function cutSelection(scene: Scene): void {
  copySelection(scene);
  const ids = scene.getSelection();
  if (ids.length > 0) scene.removeObjects(ids);
}

/**
 * Clones the clipboard for a paste: deep copies with FRESH ids, and path
 * EdgeRefs remapped onto new edge ids (refs to edges that weren't copied are
 * dropped). NO position offset — the caller (placement) positions them. Returns
 * [] when the clipboard is empty. All ids are pre-assigned so the whole paste
 * can be added in one `addObjects` call.
 */
export function preparePaste(): SceneObject[] {
  if (clipboard.length === 0) return [];

  // 1. Fresh id for every object (old id -> new id), so paths can point at the
  //    new edges.
  const idMap = new Map<string, string>();
  const cloned = clipboard.map((o) => {
    const c = structuredClone(o);
    const newId = freshId();
    idMap.set(o.id, newId);
    c.id = newId;
    return c;
  });

  // 2. Remap path edge refs; drop refs to edges not in this paste.
  for (const c of cloned) {
    if (c.type === "path") {
      c.edges = c.edges
        .filter((e) => idMap.has(e.id))
        .map((e) => ({ ...e, id: idMap.get(e.id)! }));
    }
  }
  return cloned;
}

/* -------------------------------------------------------------------------- */

/** Fresh, collision-free ids for pasted objects. A per-session random base
 *  keeps them distinct from a prior session's saved `p-…` ids, and from the
 *  engine's own `kind#N` scheme; the counter makes them unique within a run. */
const SESSION = Math.random().toString(36).slice(2, 8);
let seq = 0;
function freshId(): string {
  return `p-${SESSION}-${seq++}`;
}
