/* =============================================================================
 * ui/coalesce.ts — Run once per burst of scene events
 * -----------------------------------------------------------------------------
 * The scene emits one event per touched object, so moving a group of N objects
 * fires N events for a single user action. A view that rebuilds itself from
 * scratch only needs to do it once, after the last of them.
 *
 * All events of a burst are queued as microtasks by the engine while it
 * mutates (see engine/src/events.rs), hence they run before the microtask
 * queued here. The view is still up to date before the browser paints or
 * handles the next input.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/** Wraps `fn` so that a burst of calls results in ONE run, right after it. */
export function coalesce(fn: () => void): () => void {
  let scheduled = false;
  return () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      fn();
    });
  };
}
