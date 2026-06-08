/* =============================================================================
 * ui/composites/edges-editor.ts — Editor for Path.edges (list of EdgeRef)
 * -----------------------------------------------------------------------------
 * A path's `edges` field is a list of references to existing scene edges,
 * each carrying an orientation flag (`reversed`). This editor lets the user:
 *   - reorder entries (↑ / ↓);
 *   - flip an entry's orientation (toggle);
 *   - remove an entry (×);
 *   - add a new entry by picking from a dropdown of all edge ids in the scene
 *     that aren't already in the list.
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
  compositeRow,
  checkboxInput,
  selectInput,
} from "./controls.js";

export interface EdgesEditorDeps {
  /** Ids of all edges currently in the scene (for the "+ add" picker). */
  availableEdgeIds: ReadonlyArray<string>;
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

      const header = document.createElement("div");
      header.className = "fdg-composite__entry-header";
      const title = document.createElement("span");
      title.textContent = `${idx + 1}. ${ref.id}`;
      const up = button("↑", () => {
        if (idx === 0) return;
        [current[idx - 1], current[idx]] = [current[idx], current[idx - 1]];
        rebuild();
        emit();
      });
      const down = button("↓", () => {
        if (idx === current.length - 1) return;
        [current[idx + 1], current[idx]] = [current[idx], current[idx + 1]];
        rebuild();
        emit();
      });
      const rm = button("×", () => {
        current = current.filter((_, i) => i !== idx);
        rebuild();
        emit();
      });
      header.append(title, up, down, rm);
      entry.appendChild(header);

      const reversed = checkboxInput(ref.reversed);
      reversed.addEventListener("change", () => {
        current[idx] = { ...current[idx]!, reversed: reversed.checked };
        emit();
      });
      entry.appendChild(compositeRow("Reversed", reversed));

      root.appendChild(entry);
    });
  };

  rebuild();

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
