/* =============================================================================
 * core/presets.ts — Quick presets per object type
 * -----------------------------------------------------------------------------
 * A preset is a named bundle of starting values for ONE object type. They let a
 * tool create an object that already looks a certain way — e.g. an `edge` whose
 * line type is "wavy" is what physicists call a PHOTON, "springy" a GLUON.
 *
 * This file is data only: the menu that applies a preset is in the property
 * panel, and a new object starts from its type's default preset.
 *
 * Type safety: each preset's `values` is a Partial of the FULL object type for
 * its key (SchemaObject<T>). So under `edge` you may only set fields that an
 * edge actually has, with their correct value types — a typo or a foreign field
 * is a compile error. This keeps presets honest against the single source of
 * truth (the schema) without repeating field definitions.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { ObjectType, SchemaObject } from "./objects.js";
import type { CurveMarker, Glyph } from "./values.js";
import {
  ARROW_FILLING,
  ARROW_SHAPE,
  ARROW_STROKE,
  BLACK,
  DEFAULT_DASH_LENGTH,
  DEFAULT_DOUBLE,
  DEFAULT_SPRINGY,
  DEFAULT_STROKE,
  DEFAULT_WAVY,
  WAVE_PHASE_START,
  WHITE,
} from "./defaults.js";

/** A named starting bundle of values for object type T. */
interface Preset<T extends ObjectType> {
  /** Label shown in the contextual preset menu. */
  label: string;
  /** Icon name (ts/generated/icons.gen.ts) shown beside the label. */
  icon?: string;
  /** Marks the preset a NEW object of this type starts from — the single
   *  source of a tool's default look (see `defaultPresetFor` /
   *  CreationDraft). At most one per type; the first is used if none is set. */
  default?: boolean;
  /** Starting values; must be valid fields of T (checked at compile time). */
  values: Partial<SchemaObject<T>>;
}

/** Per-type lists of presets. A type with no presets may be omitted. */
type PresetMap = {
  [T in ObjectType]?: ReadonlyArray<Preset<T>>;
};

/* -------------------------------------------------------------------------- */
/* Shared building blocks                                                     */
/* -----------------------------------------------------------------------------
 * A preset's role is to RESET the underlying visual settings to a named default
 * (owner spec). So each preset sets the FULL set of visual fields for its type,
 * not a partial override: applying it produces exactly that look regardless of
 * the previous state. Geometry (center / endpoints / direction / curvature) is
 * intentionally NOT touched — a preset changes the look, not the placement.
 * -------------------------------------------------------------------------- */

/** The arrowhead look: no outline, solid black fill (ARROW_SHAPE). Shared by
 *  the edge presets' markers and the "Arrow" marker presets. */
const ARROW_GLYPH: Glyph = {
  shape: ARROW_SHAPE,
  stroke: ARROW_STROKE,
  filling: ARROW_FILLING,
};

/**
 * An arrowhead marker placed at `position`% along the edge and oriented to the
 * tangent. `angleOffset` lets a marker point "backwards" (180°).
 */
const arrowMarker = (position: number, angleOffset: number): CurveMarker => ({
  ...ARROW_GLYPH,
  position,
  orientToTangent: true,
  angleOffset,
  shiftX: 0,
  shiftY: 0,
});

/** A named glyph look (shape + stroke + filling). */
interface GlyphPreset {
  label: string;
  icon: string;
  default?: boolean;
  look: Glyph;
}

/**
 * The glyph looks shared by NODES and edge MARKERS (both embed the same
 * `Glyph`, see objects.rs). Defined once: the node presets and the marker
 * presets are both derived from this list. Dots are filled, no outline; the
 * outlined shapes share a 5×5 box with the default 1 pt stroke. No arrow here
 * (owner spec: no arrow NODE preset); markers add their own arrow presets.
 */
const GLYPH_PRESETS: ReadonlyArray<GlyphPreset> = [
  {
    label: "Small dot",
    icon: "node-small-dot",
    // The default look of a freshly drawn node (a filled vertex dot).
    default: true,
    look: {
      shape: { kind: "ellipse", rx: 1.75, ry: 1.75 },
      filling: { kind: "color", color: BLACK },
      stroke: { kind: "none" },
    },
  },
  {
    label: "Big dot",
    icon: "node-bit-dot",
    look: {
      shape: { kind: "ellipse", rx: 2.75, ry: 2.75 },
      filling: { kind: "color", color: BLACK },
      stroke: { kind: "none" },
    },
  },
  {
    label: "Box",
    icon: "node-box",
    look: {
      shape: { kind: "box", width: 5, height: 5 },
      filling: { kind: "color", color: WHITE },
      stroke: DEFAULT_STROKE,
    },
  },
  {
    label: "Cross",
    icon: "node-cross",
    look: {
      shape: { kind: "cross", width: 5, height: 5 },
      filling: { kind: "none" },
      stroke: DEFAULT_STROKE,
    },
  },
  {
    label: "Circle x",
    icon: "node-otimes",
    look: {
      shape: { kind: "otimes", width: 5, height: 5 },
      filling: { kind: "color", color: WHITE },
      stroke: DEFAULT_STROKE,
    },
  },
  {
    label: "Circle +",
    icon: "node-oplus",
    look: {
      shape: { kind: "ocross", width: 5, height: 5 },
      filling: { kind: "color", color: WHITE },
      stroke: DEFAULT_STROKE,
    },
  },
  {
    label: "Circle dot",
    icon: "node-odot",
    look: {
      // Explicit centre-dot radius scaled with the glyph (engine default: 1).
      shape: { kind: "odot", width: 5, height: 5, dotRadius: 0.75 },
      filling: { kind: "color", color: WHITE },
      stroke: DEFAULT_STROKE,
    },
  },
  {
    label: "Box x",
    icon: "node-box-x",
    look: {
      shape: { kind: "boxcross", width: 5, height: 5 },
      filling: { kind: "color", color: WHITE },
      stroke: DEFAULT_STROKE,
    },
  },
];

/* -------------------------------------------------------------------------- */
/* The presets                                                                */
/* -------------------------------------------------------------------------- */

const PRESETS: PresetMap = {
  edge: [
    // All edges share the default 1 pt black stroke; presets differ in line
    // type, stroke style, multiplicity and markers.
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
      // The default look of a freshly drawn edge (a plain straight line).
      default: true,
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
          ...DEFAULT_STROKE,
          style: { kind: "dashed", length: DEFAULT_DASH_LENGTH },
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
        stroke: { ...DEFAULT_STROKE, style: { kind: "dotted", length: 3 } },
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
        lineType: DEFAULT_WAVY,
        multiplicity: { kind: "single" },
        markers: [],
      },
    },
    {
      label: "Gluon propagator",
      icon: "line-gluon",
      values: {
        stroke: DEFAULT_STROKE,
        lineType: DEFAULT_SPRINGY,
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
          amplitude: 0.75,
          phaseStart: WAVE_PHASE_START,
          phaseEnd: 0,
          wavelength: 7,
        },
        multiplicity: DEFAULT_DOUBLE,
        markers: [],
      },
    },
  ],

  // Derived from the shared glyph looks (see GLYPH_PRESETS).
  node: GLYPH_PRESETS.map(
    (g): Preset<"node"> => ({
      label: g.label,
      icon: g.icon,
      ...(g.default ? { default: true } : {}),
      values: { ...g.look },
    }),
  ),
};

/** Returns the presets declared for a given object type (possibly empty). */
export function presetsFor<T extends ObjectType>(
  type: T,
): ReadonlyArray<Preset<T>> {
  return PRESETS[type] ?? [];
}

/**
 * The preset a NEW object of `type` starts from — the one flagged `default`,
 * else the first, else undefined (a type with no presets). This is the SINGLE
 * source of a tool's default look: the CreationDraft seeds from it instead of
 * re-declaring the visual defaults (DRY — see creation-draft.ts).
 */
export function defaultPresetFor<T extends ObjectType>(
  type: T,
): Preset<T> | undefined {
  const list = presetsFor(type);
  return list.find((p) => p.default) ?? list[0];
}

/* -------------------------------------------------------------------------- */
/* Marker presets                                                             */
/* -----------------------------------------------------------------------------
 * Markers are not scene objects (they live inside `edge.markers`), so they have
 * their own preset list, applied per marker by the Markers editor. Same
 * one-shot RESET semantics as the object presets: a marker preset sets the
 * full LOOK (shape + stroke + filling) plus `angleOffset` (so "Reversed arrow"
 * can flip it), and leaves the placement (position, orient, shift) alone.
 * -------------------------------------------------------------------------- */

/** The fields a marker preset resets. */
type MarkerLook = Glyph & Pick<CurveMarker, "angleOffset">;

/** A named marker look. */
interface MarkerPreset {
  label: string;
  icon?: string;
  /** The look a newly added marker starts from (see `defaultMarkerPreset`). */
  default?: boolean;
  values: MarkerLook;
}

/** Arrowheads first (the common case), then every shared glyph look. */
export const MARKER_PRESETS: ReadonlyArray<MarkerPreset> = [
  {
    label: "Arrow",
    icon: "node-arrow",
    default: true,
    values: { ...ARROW_GLYPH, angleOffset: 0 },
  },
  {
    label: "Reversed arrow",
    icon: "node-arrow",
    values: { ...ARROW_GLYPH, angleOffset: 180 },
  },
  ...GLYPH_PRESETS.map(
    (g): MarkerPreset => ({
      label: g.label,
      icon: g.icon,
      values: { ...g.look, angleOffset: 0 },
    }),
  ),
];

/** The preset a newly added marker starts from (flagged `default`, else the
 *  first) — the single source of a new marker's look. */
export function defaultMarkerPreset(): MarkerPreset {
  return MARKER_PRESETS.find((p) => p.default) ?? MARKER_PRESETS[0]!;
}
