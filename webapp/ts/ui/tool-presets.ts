/* =============================================================================
 * ui/tool-presets.ts — Active preset per tool (TS-only, not persisted)
 * -----------------------------------------------------------------------------
 * A tiny store that remembers WHICH preset is currently selected for each
 * tool. It is read by two consumers:
 *
 *   1. PropertyPanel: when the tool changes, shows a dropdown of the
 *      presets declared for that tool and pre-selects the active one.
 *      Changing the dropdown writes back here, AND (if the current
 *      selection is single-type and matches the tool's type) applies the
 *      preset's `values` as a patch to every selected object.
 *
 *   2. Each "creator" tool (NodeTool, EdgeTool, TextTool, PathTool) reads
 *      the active preset for its own `id` when committing a new object,
 *      and applies the preset's `values` on top of the default scene
 *      object before sending it to the engine.
 *
 * Why not put this in ViewState? ViewState persists to localStorage and
 * is a candidate for "things the editor remembers across reloads".
 * The active preset is more like a transient editing intent — it lives
 * for the session, and the user resets it explicitly. Keeping it
 * separate avoids cluttering ViewState.
 *
 * Subscribe/notify: any change emits to every subscriber. PropertyPanel
 * uses this to re-render its preset bar; tools just sample on commit
 * via `get(toolId)`.
 * ========================================================================== */

import type { ObjectType } from "../core/objects.js";
import type { Preset } from "../core/presets.js";
import type { ToolId } from "../types.js";

/**
 * Active preset per object type. Tools whose id is `"select"` are
 * not represented because Select doesn't create anything.
 */
type ActiveByType = {
  [T in ObjectType]?: Preset<T> | null;
};

export class ToolPresets {
  private active: ActiveByType = {};
  private readonly listeners = new Set<() => void>();

  /** Returns the active preset for `tool`, or null if none is set. */
  get<T extends ObjectType>(tool: T): Preset<T> | null {
    const v = this.active[tool] ?? null;
    return (v as Preset<T> | null) ?? null;
  }

  /** Returns the active preset for ANY tool id; for "select" always null. */
  getForTool(tool: ToolId): Preset<ObjectType> | null {
    if (tool === "select") return null;
    return (this.active[tool] as Preset<ObjectType> | null) ?? null;
  }

  /** Sets (or clears with `null`) the active preset for an object type. */
  set<T extends ObjectType>(tool: T, preset: Preset<T> | null): void {
    this.active[tool] = preset;
    for (const fn of this.listeners) fn();
  }

  /** Subscribes to any change. Returns the unsubscribe function. */
  subscribe(handler: () => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }
}
