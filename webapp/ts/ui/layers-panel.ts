/* =============================================================================
 * ui/layers-panel.ts — Live list of scene objects, with click-to-select
 * -----------------------------------------------------------------------------
 * Subscribes to the WASM Scene's events and rebuilds the right sidebar's
 * Layers list on every change. Each entry is one scene object (top = highest
 * z-index). Clicking an entry selects that object via WasmSelectionModel,
 * which is the same path the SelectTool uses, so the PropertyPanel updates
 * automatically.
 *
 * Drag-to-reorder: dragging a row reassigns z-indices so the new top→bottom
 * order matches the list (top row = highest z), in one undo gesture. Reuses
 * the shared `makeListReorderable` helper (same one the Path edge-list uses).
 * A visibility toggle is still NOT here — first version is reorder +
 * click-to-select.
 * ========================================================================== */

import type { Scene, SceneEvent, SceneObject } from "../generated/wasm/engine.js";
import { mapsToObjects } from "./svg-renderer.js";
import { makeListReorderable } from "./dnd-reorder.js";
import type { WasmSelectionModel } from "./wasm-selection.js";

export class LayersPanel {
  private readonly subscriptionToken: number;
  private readonly cleanupDnd: () => void;
  /** The objects currently shown, in displayed (z-descending) order. Set by
   *  render(); read by reorder() so drag indices match the visible rows. */
  private ordered: SceneObject[] = [];

  constructor(
    private readonly list: HTMLElement,
    private readonly scene: Scene,
    private readonly selection: WasmSelectionModel,
  ) {
    // Rebuild on every scene mutation. We also rebuild on selection change so
    // the highlighted row tracks the current selection.
    this.subscriptionToken = this.scene.subscribe((_e: SceneEvent) => {
      void _e;
      this.render();
    });
    this.selection.onSelectionChange(() => this.render());
    // Drag-to-reorder is wired ONCE on the list (event delegation), so it keeps
    // working across the replaceChildren rebuilds in render().
    this.cleanupDnd = makeListReorderable(this.list, {
      itemSelector: ".fdg-layer",
      onReorder: (from, to) => this.reorder(from, to),
    });
    this.render();
  }

  /** Drops the Scene subscription. Call if the panel is ever torn down. */
  destroy(): void {
    this.scene.unsubscribe(this.subscriptionToken);
    this.cleanupDnd();
  }

  private render(): void {
    this.list.replaceChildren();

    const objects: SceneObject[] = (
      Array.from(this.scene.listObjects()) as unknown[]
    ).map((o) => mapsToObjects(o) as SceneObject);

    // Sort by z-index descending so the top row is "above" in z (matches the
    // mental model used by Photoshop/Figma/Inkscape: top of the list = top
    // of the canvas).
    objects.sort((a, b) => zIndex(b) - zIndex(a));
    this.ordered = objects;

    const selectedIds = new Set(this.scene.getSelection());

    for (const obj of objects) {
      const li = document.createElement("li");
      li.className = "fdg-layer";
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(selectedIds.has(obj.id)));
      li.dataset.id = obj.id;
      li.draggable = true; // reorder handle (the whole row); click still selects

      // Tiny type-tag pill so the row reads as e.g. "edge  edge#3".
      const tag = document.createElement("span");
      tag.className = "fdg-layer__tag";
      tag.textContent = obj.type;

      const name = document.createElement("span");
      name.className = "fdg-layer__name";
      name.textContent = obj.id;

      li.append(tag, name);

      li.addEventListener("click", (ev) => {
        if (ev.shiftKey) {
          const current = this.scene.getSelection();
          const next = current.includes(obj.id)
            ? current.filter((x) => x !== obj.id)
            : [...current, obj.id];
          this.selection.select(next);
        } else {
          this.selection.select([obj.id]);
        }
      });

      this.list.appendChild(li);
    }
  }

  /**
   * Applies a drag-reorder of the displayed rows: moves the object from row
   * `from` to row `to`, then reassigns EVERY object's z-index so the new
   * top→bottom order sticks (top row = highest z). All updates are one undo
   * gesture. Reassigning all of them also normalizes the z-indices to 0..n−1,
   * which is harmless and keeps them compact.
   */
  private reorder(from: number, to: number): void {
    const next = this.ordered.slice();
    if (from < 0 || from >= next.length) return;
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);

    this.scene.beginGesture();
    try {
      const n = next.length;
      next.forEach((obj, i) => this.setZIndex(obj, n - 1 - i));
    } finally {
      this.scene.endGesture();
    }
  }

  /** Dispatches a z-index update to the right update_* method for the object. */
  private setZIndex(obj: SceneObject, z: number): void {
    switch (obj.type) {
      case "node":
        this.scene.updateNode(obj.id, { zIndex: z });
        break;
      case "edge":
        this.scene.updateEdge(obj.id, { zIndex: z });
        break;
      case "text":
        this.scene.updateText(obj.id, { zIndex: z });
        break;
      case "path":
        this.scene.updatePath(obj.id, { zIndex: z });
        break;
    }
  }
}

function zIndex(obj: SceneObject): number {
  return (obj as unknown as { zIndex: number }).zIndex;
}
