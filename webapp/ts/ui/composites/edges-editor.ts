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
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { EdgeRef } from "../../generated/wasm/engine.js";
import { makeListReorderable } from "../dnd-reorder.js";
import { CompositeEditor, type Change } from "./composite-editor.js";
import { button, checkboxInput, selectInput } from "./controls.js";

type EdgeList = ReadonlyArray<EdgeRef>;

interface EdgesEditorDeps {
  /** Ids of all edges currently in the scene (for the "+ add" picker). */
  availableEdgeIds: ReadonlyArray<string>;
  /** Highlight an edge on the canvas at half alpha (null clears). Called on
   *  row hover so the user can see which edge a row refers to without
   *  selecting it (selecting would switch the panel away from the path). */
  highlightEdge: (id: string | null) => void;
}

export function createEdgesEditor(
  initial: EdgeList,
  onChange: (change: Change<EdgeList>) => void,
  deps: EdgesEditorDeps,
): HTMLElement {
  const editor = new CompositeEditor(initial, onChange, (edges, self) => {
    // A row rebuilt under the cursor never gets its mouseleave.
    deps.highlightEdge(null);
    return [
      ...addRow(self, edges, deps),
      ...edges.map((ref, index) => entryRow(self, ref, index, deps)),
    ];
  });

  // Delegated on the root, so it survives the rebuilds.
  makeListReorderable(editor.element, {
    itemSelector:   ".fdg-composite__entry",
    handleSelector: ".fdg-dnd-handle",
    onReorder:      (from, to) =>
      editor.rebuild((list) => {
        const result = [...list];
        result.splice(to, 0, ...result.splice(from, 1));
        return result;
      }),
  });
  return editor.element;
}

/** The picker of the edges not in the list yet; nothing when there are none. */
function addRow(
  editor: CompositeEditor<EdgeList>,
  edges: EdgeList,
  deps: EdgesEditorDeps,
): HTMLElement[] {
  const used = new Set(edges.map((r) => r.id));
  const available = deps.availableEdgeIds.filter((id) => !used.has(id));
  if (available.length === 0) return [];

  const picker = selectInput(
    available.map((id) => ({ value: id, label: id })),
    available[0]!,
  );
  const add = button("+", () => {
    const id = picker.value;
    // Another selected path may already have the edge.
    editor.rebuild((list) =>
      list.some((r) => r.id === id) ? list : [...list, { id, reversed: false }],
    );
  });
  const row = document.createElement("div");
  row.className = "fdg-composite__add-row";
  row.append(picker, add);
  return [row];
}

function entryRow(
  editor: CompositeEditor<EdgeList>,
  ref: EdgeRef,
  index: number,
  deps: EdgesEditorDeps,
): HTMLElement {
  // Drags start here only, so the controls below keep their clicks.
  const handle = document.createElement("span");
  handle.className = "fdg-dnd-handle";
  handle.textContent = "⠿";
  handle.title = "Drag to reorder";

  const title = document.createElement("span");
  title.textContent = `${index + 1}. ${ref.id}`;

  const remove = button("−", () =>
    editor.rebuild((list) => list.filter((_, i) => i !== index)),
  );
  const header = document.createElement("div");
  header.className = "fdg-composite__entry-header";
  header.append(handle, title, remove);

  const reversed = checkboxInput("Reversed", ref.reversed, (on) =>
    editor.update((list) =>
      list.map((r, i) => (i === index ? { ...r, reversed: on } : r)),
    ),
  );

  const entry = document.createElement("div");
  entry.className = "fdg-composite__entry";
  entry.addEventListener("mouseenter", () => deps.highlightEdge(ref.id));
  entry.addEventListener("mouseleave", () => deps.highlightEdge(null));
  entry.append(header, reversed);
  return entry;
}
