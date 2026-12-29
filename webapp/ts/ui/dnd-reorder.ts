/* =============================================================================
 * ui/dnd-reorder.ts — Reusable drag-to-reorder for a list of DOM rows
 * -----------------------------------------------------------------------------
 * Makes the direct children of a container reorderable by dragging, using the
 * native HTML5 drag-and-drop events. Shared by the Layers panel and the Path
 * edge-list editor so the reorder behavior (and look) is identical.
 *
 * The helper is set up ONCE on a container; it works by event DELEGATION,
 * so it keeps working after the caller rebuilds the list (both callers
 * `replaceChildren` on every change). It does NOT mutate the DOM order
 * itself — on drop it calls `onReorder(from, to)` and lets the caller
 * update its data model and re-render. `to` is the destination index in
 * the post-removal array, so the caller can do:
 *
 *     const [moved] = arr.splice(from, 1);
 *     arr.splice(to, 0, moved);
 *
 * Draggability:
 *   - with `handleSelector`, an item becomes draggable only while the
 *     pointer is pressed on its handle (so clicks on inner controls
 *     aren't hijacked);
 *   - without it, the CALLER must set `draggable = true` on each item it
 *     builds.
 *
 * Visual feedback is via classes the caller styles in CSS: `.dnd-dragging`
 * on the row being dragged; `.dnd-over-before` / `.dnd-over-after` on the
 * row the drop would land before/after.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

export interface ReorderOptions {
  /** CSS selector for the draggable rows (direct children of container). */
  itemSelector: string;
  /** Called on drop with the moved row's original index and its
   *  destination index in the post-removal array. No-op moves are filtered
   *  out. */
  onReorder: (from: number, to: number) => void;
  /** Optional: only a press starting on this sub-element initiates a drag. */
  handleSelector?: string;
}

/** Enables drag-to-reorder on `container`. Returns a cleanup function. */
export function makeListReorderable(
  container: HTMLElement,
  opts: ReorderOptions,
): () => void {
  let dragIndex = -1;

  const items = (): HTMLElement[] =>
    Array.from(
      container.querySelectorAll<HTMLElement>(opts.itemSelector),
    ).filter((el) => el.parentElement === container);

  const clearIndicators = (): void => {
    for (const it of items()) {
      it.classList.remove("dnd-over-before", "dnd-over-after");
    }
  };

  /** Row index + side the pointer Y maps to, or null for an empty list. */
  const locate = (
    clientY: number,
  ): { index: number; before: boolean } | null => {
    const its = items();
    if (its.length === 0) return null;
    for (let i = 0; i < its.length; i++) {
      const r = its[i]!.getBoundingClientRect();
      if (clientY < r.top + r.height / 2) return { index: i, before: true };
    }
    return { index: its.length - 1, before: false };
  };

  // Handle mode: make the row draggable only while its handle is held.
  const onPointerDown = (e: PointerEvent): void => {
    if (!opts.handleSelector) return;
    const target = e.target as HTMLElement;
    if (!target.closest(opts.handleSelector)) return;
    const item = target.closest<HTMLElement>(opts.itemSelector);
    if (item && item.parentElement === container) item.draggable = true;
  };

  const onDragStart = (e: DragEvent): void => {
    const item = (e.target as HTMLElement).closest<HTMLElement>(
      opts.itemSelector,
    );
    if (!item || item.parentElement !== container) return;
    dragIndex = items().indexOf(item);
    item.classList.add("dnd-dragging");
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      // Firefox refuses to start a drag unless some data is set.
      e.dataTransfer.setData("text/plain", String(dragIndex));
    }
  };

  const onDragOver = (e: DragEvent): void => {
    if (dragIndex < 0) return;
    e.preventDefault(); // required to allow a drop
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    const loc = locate(e.clientY);
    clearIndicators();
    if (loc) {
      items()[loc.index]?.classList.add(
        loc.before ? "dnd-over-before" : "dnd-over-after",
      );
    }
  };

  const onDrop = (e: DragEvent): void => {
    if (dragIndex < 0) return;
    e.preventDefault();
    finish(locate(e.clientY));
  };

  const onDragEnd = (): void => finish(null);

  const finish = (loc: { index: number; before: boolean } | null): void => {
    const from = dragIndex;
    dragIndex = -1;
    for (const it of items()) {
      it.classList.remove("dnd-dragging");
      if (opts.handleSelector) it.draggable = false; // reset handle-armed flag
    }
    clearIndicators();
    if (from < 0 || loc === null) return;
    // 0..N index in the OLD list.
    const insertAt = loc.before ? loc.index : loc.index + 1;
    const to = insertAt > from ? insertAt - 1 : insertAt; // index after removal
    if (to !== from) opts.onReorder(from, to);
  };

  container.addEventListener("pointerdown", onPointerDown);
  container.addEventListener("dragstart", onDragStart);
  container.addEventListener("dragover", onDragOver);
  container.addEventListener("drop", onDrop);
  container.addEventListener("dragend", onDragEnd);

  return () => {
    container.removeEventListener("pointerdown", onPointerDown);
    container.removeEventListener("dragstart", onDragStart);
    container.removeEventListener("dragover", onDragOver);
    container.removeEventListener("drop", onDrop);
    container.removeEventListener("dragend", onDragEnd);
  };
}
