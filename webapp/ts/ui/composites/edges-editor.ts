/* =============================================================================
 * ui/composites/edges-editor.ts — Editor for Path.edges (list of EdgeRef)
 * -----------------------------------------------------------------------------
 * A path's `edges` field is a list of references to existing scene edges,
 * each carrying an orientation flag (`reversed`). This editor lets the user:
 *   - reorder entries by dragging the handle (⠿) — shared `makeListReorderable`
 *     helper, same as the Layers panel;
 *   - flip an entry's orientation (the "Reversed" checkbox);
 *   - remove an entry (×);
 *   - add a new entry by picking from a dropdown of all edge ids in the scene
 *     that aren't already in the list.
 * Hovering a row highlights that edge on the canvas at half alpha (via
 * `deps.highlightEdge`) WITHOUT selecting it — so the user can tell which row
 * is which without switching the panel away from the path.
 *
 * The list of available edge ids is supplied at construction time (the panel
 * grabs it from the WASM Scene). We DON'T re-query the scene from inside the
 * editor: the panel rebuilds the editor whenever the selection or the scene
 * meaningfully changes, so the available list stays fresh.
 * ========================================================================== */

import type { EdgeRef } from "../../generated/wasm/engine.js";
import type { CompositeEditor } from "./types.js";
import {
  compositeContainer,
  checkboxInput,
  selectInput,
} from "./controls.js";
import { makeListReorderable } from "../dnd-reorder.js";

export interface EdgesEditorDeps {
  /** Ids of all edges currently in the scene (for the "+ add" picker). */
  availableEdgeIds: ReadonlyArray<string>;
  /** Highlight an edge on the canvas at half alpha (null clears). Called on
   *  row hover so the user can see which edge a row refers to without
   *  selecting it (selecting would switch the panel away from the path). */
  highlightEdge: (id: string | null) => void;
}

export function createEdgesEditor(
  initial: ReadonlyArray<EdgeRef>,
  deps: EdgesEditorDeps,
): CompositeEditor<ReadonlyArray<EdgeRef>> {
  const root = compositeContainer();
  let current: EdgeRef[] = initial.map((r) => ({ ...r }));
  let listener: ((v: ReadonlyArray<EdgeRef>) => void) | null = null;

  const emit = (): void => {
    if (listener) listener(current);
  };

  const rebuild = (): void => {
    // Clear any stale canvas highlight (e.g. a row was hovered when a reorder
    // rebuilt the list and its mouseleave never fired).
    deps.highlightEdge(null);
    root.replaceChildren();

    // Add row: dropdown of available edges + button.
    const used = new Set(current.map((r) => r.id));
    const available = deps.availableEdgeIds.filter((id) => !used.has(id));
    if (available.length > 0) {
      const picker = selectInput<string>(
        available.map((id) => ({ value: id, label: id })),
        available[0]!,
      );
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.textContent = "+";
      addBtn.className = "fdg-composite__btn";
      addBtn.addEventListener("click", () => {
        current = [...current, { id: picker.value, reversed: false }];
        rebuild();
        emit();
      });
      const addRow = document.createElement("div");
      addRow.className = "fdg-composite__add-row";
      addRow.append(picker, addBtn);
      root.appendChild(addRow);
    }

    current.forEach((ref, idx) => {
      const entry = document.createElement("div");
      entry.className = "fdg-composite__entry";

      // Hover the row → highlight that edge on the canvas (half alpha), without
      // selecting it. Leaving the row clears the highlight.
      entry.addEventListener("mouseenter", () => deps.highlightEdge(ref.id));
      entry.addEventListener("mouseleave", () => deps.highlightEdge(null));

      const header = document.createElement("div");
      header.className = "fdg-composite__entry-header";

      // Drag handle: a press here arms the row for drag-reorder (handle mode of
      // makeListReorderable), so clicks on the controls below aren't hijacked.
      const handle = document.createElement("span");
      handle.className = "fdg-dnd-handle";
      handle.textContent = "⠿";
      handle.title = "Drag to reorder";

      const title = document.createElement("span");
      title.textContent = `${idx + 1}. ${ref.id}`;

      const rm = button("−", () => {
        current = current.filter((_, i) => i !== idx);
        rebuild();
        emit();
      });
      header.append(handle, title, rm);
      entry.appendChild(header);

      const reversed = checkboxInput(
        "Reversed",
        ref.reversed,
        (cb: HTMLInputElement) => {
          current[idx] = { ...current[idx]!, reversed: cb.checked };
          emit();
        }
      );
      entry.appendChild(reversed);

      root.appendChild(entry);
    });
  };

  /** Moves entry `from` to `to` (destination index after removal). */
  const reorder = (from: number, to: number): void => {
    if (from < 0 || from >= current.length) return;
    const [moved] = current.splice(from, 1);
    if (!moved) return;
    current.splice(to, 0, moved);
    rebuild();
    emit();
  };

  rebuild();

  // Drag-to-reorder via the shared helper (delegated on root, so it survives
  // the replaceChildren rebuilds). A drag must start on a row's handle.
  makeListReorderable(root, {
    itemSelector: ".fdg-composite__entry",
    handleSelector: ".fdg-dnd-handle",
    onReorder: reorder,
  });

  return {
    element: root,
    getValue: () => current,
    setValue(v) {
      current = v.map((r) => ({ ...r }));
      rebuild();
    },
    onChange(handler) {
      listener = handler;
    },
  };
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.className = "fdg-composite__btn";
  b.addEventListener("click", onClick);
  return b;
}
