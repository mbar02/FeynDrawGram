/* =============================================================================
 * core/presets.ts — Quick presets per object type
 * -----------------------------------------------------------------------------
 * A preset is a named bundle of starting values for ONE object type. They let a
 * tool create an object that already looks a certain way — e.g. an `edge` whose
 * line type is "wavy" is what physicists call a PHOTON, "springy" a GLUON.
 *
 * Presets are NOT toolbar tools (the toolbar has one tool per scene type). They
 * are data only: a separate contextual menu (built later, once the engine
 * exists) will read this list and apply a chosen preset to a new/selected
 * object. There is no UI here on purpose.
 *
 * Type safety: each preset's `values` is a Partial of the FULL object type for
 * its key (SchemaObject<T>). So under `edge` you may only set fields that an
 * edge actually has, with their correct value types — a typo or a foreign field
 * is a compile error. This keeps presets honest against the single source of
 * truth (the schema) without repeating field definitions.
 * ========================================================================== */

import type { ObjectType, SchemaObject } from "./objects.js";

/** A named starting bundle of values for object type T. */
export interface Preset<T extends ObjectType> {
  /** Label shown in the contextual preset menu. */
  label: string;
  /** Starting values; must be valid fields of T (checked at compile time). */
  values: Partial<SchemaObject<T>>;
}

/** Per-type lists of presets. A type with no presets may be omitted. */
export type PresetMap = {
  [T in ObjectType]?: ReadonlyArray<Preset<T>>;
};

/**
 * Flags any property of `Actual` whose key is NOT a field of object type T as
 * `never`, so an excess/foreign field in a preset's `values` becomes a type
 * error. Needed because `const`-inference would otherwise let the literal
 * define the shape (making the Partial constraint vacuous) — this re-checks the
 * keys against the schema object instead.
 */
type ExactValues<T extends ObjectType, Actual> = {
  [K in keyof Actual]: K extends keyof SchemaObject<T> ? Actual[K] : never;
};

/** Applies ExactValues to every preset in a per-type list. */
type ExactPresetList<T extends ObjectType, L> = {
  [I in keyof L]: L[I] extends { label: infer Lab; values: infer V }
    ? { label: Lab; values: ExactValues<T, V> }
    : L[I];
};

/** Applies the exactness check across the whole preset map. */
type ExactPresetMap<P> = {
  [T in keyof P]: T extends ObjectType ? ExactPresetList<T, P[T]> : P[T];
};

/**
 * Identity helper that pins the literal types of the preset map while enforcing
 * the per-type `values` constraint, INCLUDING rejection of foreign field names
 * (excess properties). Mirrors defineSchema's role for the schema.
 */
export function definePresets<const P extends PresetMap>(
  presets: P & ExactPresetMap<P>,
): P {
  return presets;
}

/* -------------------------------------------------------------------------- */
/* The presets                                                                 */
/* -------------------------------------------------------------------------- */

export const PRESETS = definePresets({
  edge: [
    {
      label: "Photon",
      values: {
        lineType: {
          kind: "wavy",
          amplitude: 8,
          phaseStart: 0,
          phaseEnd: 0,
          wavelength: 20,
        },
      },
    },
    {
      label: "Gluon",
      values: {
        lineType: {
          kind: "springy",
          amplitudeX: 10,
          amplitudeY: 10,
          phaseStart: 0,
          phaseEnd: 0,
          wavelength: 16,
        },
      },
    },
    {
      label: "Fermion",
      values: {
        lineType: { kind: "straight" },
        multiplicity: { kind: "single" },
      },
    },
  ],

  node: [
    {
      label: "Vertex",
      values: {
        // Small filled disc (~ legacy r=8 * 0.4 = 3.2 each axis).
        shape: { kind: "ellipse", rx: 3.2, ry: 3.2 },
        filling: { kind: "color", color: { r: 34, g: 34, b: 34, a: 1 } },
        stroke: { kind: "none" },
      },
    },
    {
      label: "Blob",
      values: {
        // Wider-than-tall greyed ellipse (~ legacy r=8 * (2, 1.5) per axis).
        shape: { kind: "ellipse", rx: 16, ry: 12 },
        filling: { kind: "color", color: { r: 204, g: 204, b: 204, a: 1 } },
      },
    },
  ],
});

/** Returns the presets declared for a given object type (possibly empty). */
export function presetsFor<T extends ObjectType>(
  type: T,
): ReadonlyArray<Preset<T>> {
  // PRESETS is narrowed to only the keys that have presets; widen to the full
  // PresetMap for a uniform lookup over any ObjectType.
  const map: PresetMap = PRESETS;
  return (map[type] ?? []) as ReadonlyArray<Preset<T>>;
}
