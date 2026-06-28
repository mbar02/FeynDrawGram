/* =============================================================================
 * ui/layers-panel.ts — Live list of scene objects: select, reorder, show/hide
 * -----------------------------------------------------------------------------
 * Subscribes to the WASM Scene's events and rebuilds the right sidebar's
 * Layers list on every change. Each entry is one scene object; the top row is
 * the FRONT-most object (drawn last). Clicking an entry selects that object
 * via WasmSelectionModel (Shift+click toggles it in the multi-selection), the
 * same path the SelectTool uses, so the PropertyPanel updates automatically.
 *
 * Stacking order IS the scene's object Vec (first = back, last = front). The
 * panel shows that Vec reversed (top = front). Drag-to-reorder hands the new
 * order to `scene.reorderObjects`, which permutes the Vec in one undoable
 * step. Reuses the shared `makeListReorderable` helper (same one the Path
 * edge-list uses).
 *
 * VISIBILITY (the eye toggle, 2026-06-10): each row carries an eye button →
 * `scene.setVisible(id, …)`, an UNDOABLE model update. A hidden object stays
 * in the document (and in this list, dimmed, eye crossed) but is not drawn,
 * not snappable, not hittable, and excluded from image exports. Hiding a
 * selected object also drops it from the selection — its handles and property
 * panel would otherwise point at something invisible.
 *
 * Hovering a row highlights the object on canvas at half alpha WITHOUT
 * selecting it (`highlightObject`, same mechanism as the Path edge-list).
 * ========================================================================== */

import type {
  Scene,
  SceneEvent,
  SceneObject,
} from "../generated/wasm/engine.js";
import { mapsToObjects } from "./svg-renderer.js";
import { makeListReorderable } from "./dnd-reorder.js";
import type { WasmSelectionModel } from "./wasm-selection.js";

/** Inline eye icons (open / crossed) for the visibility toggle. */
const EYE_STROKE =
  'fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round"';
const EYE_OPEN =
  `<svg viewBox="0 0 24 24" aria-hidden="true">` +
  `<path ${EYE_STROKE} d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/>` +
  `<circle ${EYE_STROKE} cx="12" cy="12" r="3"/>` +
  `</svg>`;
const EYE_CLOSED =
  `<svg viewBox="0 0 24 24" aria-hidden="true">` +
  `<path ${EYE_STROKE} d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/>` +
  `<circle ${EYE_STROKE} cx="12" cy="12" r="3"/>` +
  `<line ${EYE_STROKE} x1="4" y1="20" x2="20" y2="4"/>` +
  `</svg>`;

export class LayersPanel {
  private readonly subscriptionToken: number;
  private readonly cleanupDnd: () => void;
  /** The objects currently shown, in displayed (front→back) order. Set by
   *  render(); read by reorder() so drag indices match the visible rows. */
  private ordered: SceneObject[] = [];

  constructor(
    private readonly list: HTMLElement,
    private readonly scene: Scene,
    private readonly selection: WasmSelectionModel,
    /** Highlight an object on the canvas at half alpha WITHOUT selecting it
     *  (null clears). Used on row hover; a no-op for hidden objects (they have
     *  no rendered element to highlight). */
    private readonly highlightObject: (id: string | null) => void = () => {},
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
    // Clear any stale canvas highlight (a hovered row may have just been
    // rebuilt under the cursor, so its mouseleave never fires).
    this.highlightObject(null);
    this.list.replaceChildren();

    const objects: SceneObject[] = (
      Array.from(this.scene.listObjects()) as unknown[]
    ).map((o) => mapsToObjects(o) as SceneObject);

    // The scene Vec is the stacking order (first = back, last = front). Show it
    // REVERSED so the top row is the front-most object (Photoshop/Figma/
    // Inkscape convention). `ordered` holds this displayed (front→back)
    // order so reorder()'s drag indices line up with the visible rows.
    objects.reverse();
    this.ordered = objects;

    const selectedIds = new Set(this.scene.getSelection());

    for (const obj of objects) {
      this.list.appendChild(this.buildRow(obj, selectedIds.has(obj.id)));
    }
  }

  private buildRow(obj: SceneObject, selected: boolean): HTMLElement {
    const hidden = obj.visible === false;

    const li = document.createElement("li");
    li.className = hidden ? "fdg-layer fdg-layer--hidden" : "fdg-layer";
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(selected));
    li.dataset.id = obj.id;
    li.draggable = true; // reorder handle (the whole row); click still selects

    // Tiny type-tag pill so the row reads as e.g. "edge  edge#3".
    const tag = document.createElement("span");
    tag.className = "fdg-layer__tag";
    tag.textContent = obj.type;

    const name = document.createElement("span");
    name.className = "fdg-layer__name";
    name.textContent = obj.id;

    // Visibility toggle. stopPropagation so the click doesn't ALSO select.
    const eye = document.createElement("button");
    eye.type = "button";
    eye.className = "fdg-layer__eye";
    eye.title = hidden ? "Show" : "Hide";
    eye.setAttribute("aria-pressed", String(!hidden));
    eye.innerHTML = hidden ? EYE_CLOSED : EYE_OPEN;
    eye.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.setVisible(obj.id, hidden);
    });

    li.append(tag, name, eye);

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

    // Hover → half-alpha highlight on canvas, without selecting. Harmless for
    // hidden objects: there is no rendered element, so nothing lights up.
    li.addEventListener("mouseenter", () => this.highlightObject(obj.id));
    li.addEventListener("mouseleave", () => this.highlightObject(null));

    return li;
  }

  /**
   * Shows/hides an object via the engine (undoable; the `updated` event
   * repaints canvas, snap store and this list). Hiding a SELECTED object also
   * drops it from the selection: its handles and property panel would
   * otherwise keep pointing at something invisible.
   */
  private setVisible(id: string, visible: boolean): void {
    if (!visible) {
      const current = this.scene.getSelection();
      if (current.includes(id)) {
        this.selection.select(current.filter((x) => x !== id));
      }
    }
    this.scene.setVisible(id, visible);
  }

  /**
   * Applies a drag-reorder of the displayed rows: moves the object from row
   * `from` to row `to`, then hands the resulting order to the engine.
   */
  private reorder(from: number, to: number): void {
    const displayed = this.ordered.slice();
    if (from < 0 || from >= displayed.length) return;
    const [moved] = displayed.splice(from, 1);
    if (!moved) return;
    displayed.splice(to, 0, moved);
    // `displayed` is front→back; the scene Vec is back→front, so reverse the
    // ids before handing the new order to the engine. reorderObjects records
    // its own single undoable step (a Reorder command).
    const vecIds = displayed.map((o) => o.id).reverse();
    this.scene.reorderObjects(vecIds);
  }
}
