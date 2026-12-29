/* =============================================================================
 * ui/creation-draft.ts — The "to-be-created object" configuration (TS-only)
 * -----------------------------------------------------------------------------
 * When a CREATOR tool (node / edge) is active, the property panel does NOT edit
 * existing objects — it edits a DRAFT: the full set of visual settings the NEXT
 * object will be created with. The same draft drives the live cursor
 * preview, so what you see under the pointer is exactly what a click/drag
 * will commit.
 *
 * One draft per creatable object type. Each holds every EDITABLE field of that
 * type. The starting VISUAL look comes from the type's DEFAULT PRESET
 * (`defaultPresetFor`, ts/core/presets.ts) — the single source of truth for a
 * tool's default, so it is never re-hardcoded here. The schema defaults
 * (ts/core/objects.ts) only fill the editable fields a preset does not set
 * (e.g. a node's `direction`, an edge's `curvature`). Geometry fields
 * (center / start / end) are `editable: false`, so they're naturally excluded —
 * they come from the cursor at create time, not from the draft.
 *
 * Relationship to presets: a preset is a NAMED bundle of defaults. Applying one
 * just overwrites the relevant draft fields (and, if objects are selected, also
 * patches them). The draft is the live state; presets are shortcuts into it —
 * and the default preset is where a fresh draft starts.
 *
 * Session-only, not persisted: the draft is editing intent, not a document or a saved preference.
 *
 * Subscribe/notify: any change emits to every subscriber so the active tool can
 * refresh its preview. (The panel re-renders explicitly where needed, so it
 * does NOT subscribe — that avoids rebuilding a field while it's being edited.)
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { SCHEMA, type ObjectType } from "../core/objects.js";
import { defaultPresetFor } from "../core/presets.js";
import type { FieldDef } from "../core/schema.js";
import type { Change } from "./composites/composite-editor.js";
import type { PropValue } from "./propertypanel.js";

export class CreationDraft {
  /** Lazily-seeded per-type field values. */
  private values: { [T in ObjectType]?: Record<string, PropValue> } = {};
  private readonly listeners = new Set<() => void>();

  /**
   * The current draft values for a type, keyed by field name. Seeded from the
   * schema defaults on first access. The returned object is the live store —
   * read it freely, but mutate only via `change` / `applyValues` so subscribers
   * are notified.
   */
  get(type: ObjectType): Record<string, PropValue> {
    let v = this.values[type];
    if (v === undefined) {
      v = defaultsFor(type);
      this.values[type] = v;
    }
    return v;
  }

  /** Changes a single field and notifies. */
  change(type: ObjectType, key: string, change: Change<PropValue>): void {
    const values = this.get(type);
    values[key] = change(values[key]!);
    this.emit();
  }

  /**
   * Overwrites several fields at once (used when applying a preset) and
   * notifies once. Values are deep-cloned so the draft never aliases a shared
   * preset constant.
   */
  applyValues(type: ObjectType, partial: Record<string, PropValue>): void {
    const target = this.get(type);
    for (const [k, v] of Object.entries(partial)) target[k] = clone(v);
    this.emit();
  }

  /** Back to the default look for every type. */
  reset(): void {
    this.values = {};
    this.emit();
  }

  /** Subscribes to any change. Returns the unsubscribe function. */
  subscribe(handler: () => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}

/**
 * Seeds a type's draft: the schema's editable-field defaults, then the DEFAULT
 * PRESET's values overlaid on top. So the visual look (shape/stroke/fill for a
 * node, stroke/lineType/… for an edge) comes from the preset — one source of
 * truth — while any editable field the preset omits (direction, curvature, …)
 * keeps its schema default. A type without presets just uses the schema.
 */
function defaultsFor(type: ObjectType): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  const fields = SCHEMA[type] as Record<string, FieldDef>;
  for (const [key, def] of Object.entries(fields)) {
    if (def.editable && def.default !== undefined) {
      out[key] = clone(def.default as PropValue);
    }
  }
  const preset = defaultPresetFor(type);
  if (preset) {
    for (const [key, value] of Object.entries(preset.values)) {
      out[key] = clone(value as PropValue);
    }
  }
  return out;
}

/** Deep clone of a plain-data property value (no functions in the model). */
function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
