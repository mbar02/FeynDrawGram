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
import type { CurveMarker } from "./values.js";
import { BLACK, DEFAULT_STROKE, WAVE_PHASE_START, WHITE } from "./defaults.js";

/** A named starting bundle of values for object type T. */
export interface Preset<T extends ObjectType> {
  /** Label shown in the contextual preset menu. */
  label: string;
  /** Icon name (ts/generated/icons.gen.ts) shown beside the label in the bar. */
  icon?: string;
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

/** Applies ExactValues to every preset's `values`, preserving the other fields
 *  (label, icon) so an excess/foreign field in `values` is still rejected. */
type ExactPresetList<T extends ObjectType, L> = {
  [I in keyof L]: L[I] extends { values: infer V }
    ? Omit<L[I], "values"> & { values: ExactValues<T, V> }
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
/* Shared building blocks                                                       */
/* -----------------------------------------------------------------------------
 * A preset's role is to RESET the underlying visual settings to a named default
 * (owner spec). So each preset sets the FULL set of visual fields for its type,
 * not a partial override: applying it produces exactly that look regardless of
 * the previous state. Geometry (center / endpoints / direction / curvature) is
 * intentionally NOT touched — a preset changes the look, not the placement.
 * -------------------------------------------------------------------------- */

/**
 * An arrowhead marker: a glyph shaped like the arrow, with NO outline and a
 * solid black fill, placed at `position`% along the edge and oriented to the
 * tangent. `angleOffset` lets a marker point "backwards" (180°).
 */
const arrowMarker = (position: number, angleOffset: number): CurveMarker => ({
  shape: { kind: "arrow", width: 12, height: 8 },
  stroke: { kind: "none" },
  filling: { kind: "color", color: BLACK },
  position,
  orientToTangent: true,
  angleOffset,
  shiftX: 0,
  shiftY: 0,
});

/* -------------------------------------------------------------------------- */
/* The presets                                                                 */
/* -------------------------------------------------------------------------- */

export const PRESETS = definePresets({
  edge: [
    // All edges share the 1.5 pt black stroke; presets differ in line type and
    // markers. (Multiplicity "double" is set for the graviton; double-line
    // RENDERING is not implemented yet — see SESSION_SUMMARY.)
    {
      label: "Arrow",
      icon: "line-arrow",
      values: {
        stroke: DEFAULT_STROKE,
        lineType: { kind: "straight" },
        multiplicity: { kind: "single" },
        markers: [arrowMarker(100, 0)],
      },
    },
    {
      label: "Double arrow",
      icon: "line-doublearrow",
      values: {
        stroke: DEFAULT_STROKE,
        lineType: { kind: "straight" },
        multiplicity: { kind: "single" },
        // One at the end (forward) and one at the start (flipped 180°).
        markers: [arrowMarker(100, 0), arrowMarker(0, 180)],
      },
    },
    {
      label: "Simple propagator",
      icon: "line-simple",
      values: {
        stroke: DEFAULT_STROKE,
        lineType: { kind: "straight" },
        multiplicity: { kind: "single" },
        markers: [],
      },
    },
    {
      label: "Higgs propagator",
      icon: "line-higgs",
      values: {
        stroke: {
          kind: "line",
          width: 1.5,
          style: { kind: "dashed", length: 6 },
          color: BLACK,
          cap: "round",
        },
        lineType: { kind: "straight" },
        multiplicity: { kind: "single" },
        markers: [],
      },
    },
    {
      label: "Ghost propagator",
      icon: "line-ghost",
      values: {
        // Faddeev–Popov ghost: conventionally a DOTTED line.
        stroke: {
          kind: "line",
          width: 1.5,
          style: { kind: "dotted", length: 4 },
          color: BLACK,
          cap: "round",
        },
        lineType: { kind: "straight" },
        multiplicity: { kind: "single" },
        markers: [],
      },
    },
    {
      label: "Photon propagator",
      icon: "line-photon",
      values: {
        stroke: DEFAULT_STROKE,
        lineType: {
          kind: "wavy",
          amplitude: 3.5,
          phaseStart: WAVE_PHASE_START,
          phaseEnd: 0,
          wavelength: 10,
        },
        multiplicity: { kind: "single" },
        markers: [],
      },
    },
    {
      label: "Gluon propagator",
      icon: "line-gluon",
      values: {
        stroke: DEFAULT_STROKE,
        lineType: {
          kind: "springy",
          amplitudeX: 3.5,
          amplitudeY: 3.5,
          phaseStart: WAVE_PHASE_START,
          phaseEnd: 0,
          wavelength: 10,
        },
        multiplicity: { kind: "single" },
        markers: [],
      },
    },
    {
      label: "Fermion propagator",
      icon: "line-fermion",
      values: {
        stroke: DEFAULT_STROKE,
        lineType: { kind: "straight" },
        multiplicity: { kind: "single" },
        markers: [arrowMarker(50, 0)],
      },
    },
    {
      label: "Graviton propagator",
      icon: "line-graviton",
      values: {
        stroke: DEFAULT_STROKE,
        // A graviton is conventionally a DOUBLE wavy line.
        lineType: {
          kind: "wavy",
          amplitude: 1,
          phaseStart: WAVE_PHASE_START,
          phaseEnd: 0,
          wavelength: 10,
        },
        multiplicity: { kind: "double", spacing: 2.5 },
        markers: [],
      },
    },
  ],

  node: [
    // Dots are filled, no outline; the outlined shapes share a 7×7 box with a
    // 1.5 pt black stroke and no fill. No preset for the arrow (owner spec).
    {
      label: "Small dot",
      icon: "node-small-dot",
      values: {
        shape: { kind: "ellipse", rx: 2.5, ry: 2.5 },
        filling: { kind: "color", color: BLACK },
        stroke: { kind: "none" },
      },
    },
    {
      label: "Big dot",
      icon: "node-bit-dot",
      values: {
        shape: { kind: "ellipse", rx: 4, ry: 4 },
        filling: { kind: "color", color: BLACK },
        stroke: { kind: "none" },
      },
    },
    {
      label: "Box",
      icon: "node-box",
      values: {
        shape: { kind: "box", width: 7, height: 7 },
        filling: { kind: "color", color: WHITE },
        stroke: DEFAULT_STROKE,
      },
    },
    {
      label: "Cross",
      icon: "node-cross",
      values: {
        shape: { kind: "cross", width: 7, height: 7 },
        filling: { kind: "none" },
        stroke: DEFAULT_STROKE,
      },
    },
    {
      label: "Circle x",
      icon: "node-otimes",
      values: {
        shape: { kind: "otimes", width: 7, height: 7 },
        filling: { kind: "color", color: WHITE },
        stroke: DEFAULT_STROKE,
      },
    },
    {
      label: "Circle +",
      icon: "node-oplus",
      values: {
        shape: { kind: "ocross", width: 7, height: 7 },
        filling: { kind: "color", color: WHITE },
        stroke: DEFAULT_STROKE,
      },
    },
    {
      label: "Circle dot",
      icon: "node-odot",
      values: {
        shape: { kind: "odot", width: 7, height: 7 },
        filling: { kind: "color", color: WHITE },
        stroke: DEFAULT_STROKE,
      },
    },
    {
      label: "Box x",
      icon: "node-box-x",
      values: {
        shape: { kind: "boxcross", width: 7, height: 7 },
        filling: { kind: "color", color: WHITE },
        stroke: DEFAULT_STROKE,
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
