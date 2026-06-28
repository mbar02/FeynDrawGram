/* =============================================================================
 * core/objects.ts — The object schema (single source of truth)
 * -----------------------------------------------------------------------------
 * SCHEMA declares every object type and ALL its fields. Editable fields appear
 * in the properties panel; non-editable fields (internal geometry, ids) are
 * part of the object type but hidden from the panel.
 *
 * There are FOUR scene object types:
 *   node   a point with a shape and a fill (absorbs the old vertex/blob/box).
 *   edge   a connection (absorbs the old line/photon/gluon); its look is driven
 *          by a LineType, and it carries inline markers along its curve.
 *   text   a label whose content is Typst/LaTeX source.
 *   path   a group of edges with a fillable interior.
 *
 * A `curveMarker` is NOT a scene type: it is the shape of each entry in an
 * edge's `markers` list. It shares the visual base (GLYPH_FIELDS) with `node`,
 * so a new visual feature is written once and both inherit it.
 * ========================================================================== */

import {
  defineSchema,
  type ObjectFields,
  type ObjectFromFields,
} from "./schema.js";
import { rgba } from "./color.js";
import {
  DEFAULT_CURVATURE,
  DEFAULT_FILLING,
  DEFAULT_LINE_TYPE,
  DEFAULT_MULTIPLICITY,
  DEFAULT_STROKE,
} from "./defaults.js";

/* -------------------------------------------------------------------------- */
/* Shared visual base (GLYPH_FIELDS)                                          */
/* -----------------------------------------------------------------------------
 * The fields shared by a free `node` and an on-curve `curveMarker`. Declared
 * once and spread (...) into both, so they have a single definition. Adding a
 * visual field here makes it appear on both automatically.
 * -------------------------------------------------------------------------- */

const GLYPH_FIELDS = {
  shape: {
    editable: true,
    type:     "glyphShape",
    label:    "Shape",
    // The default ellipse (rx=ry=8) matches the legacy unit-scaled circle.
    default:  { kind: "ellipse", rx: 8, ry: 8 },
  },
  stroke: {
    editable: true,
    type:     "stroke",
    label:    "Stroke",
    default:  DEFAULT_STROKE,
  },
  filling: {
    editable: true,
    type:     "filling",
    label:    "Fill",
    default:  DEFAULT_FILLING,
  },
} as const satisfies ObjectFields;

/* -------------------------------------------------------------------------- */
/* The schema                                                                 */
/* -------------------------------------------------------------------------- */

export const SCHEMA = defineSchema({
  node: {
    ...GLYPH_FIELDS,
    center: { editable: false, type: "point" },
    direction: {
      editable: true,
      type:     "number",
      label:    "Direction",
      default:  0,
      min:      -360,
      max:      360,
      step:     1,
    },
  },

  edge: {
    start: { editable: false, type: "point" },
    end:   { editable: false, type: "point" },
    // Loop rotation / chord-orientation backup (see Edge::angle in the engine).
    // Not user-editable: the engine keeps it synced to the chord while the edge
    // is open, and the handles set the loop rotation when it closes.
    angle: { editable: false, type: "number" },
    curvature: {
      editable: true,
      type:     "curvature",
      label:    "Curvature",
      default:  DEFAULT_CURVATURE,
    },
    stroke: {
      editable: true,
      type:     "stroke",
      label:    "Stroke",
      default:  DEFAULT_STROKE,
    },
    lineType: {
      editable: true,
      type:     "lineType",
      label:    "Line",
      default:  DEFAULT_LINE_TYPE,
    },
    multiplicity: {
      editable: true,
      type:     "multiplicity",
      label:    "Multiplicity",
      default:  DEFAULT_MULTIPLICITY,
    },
    markers: { editable: true, type: "markers", label: "Markers", default: [] },
  },

  text: {
    position: { editable: false, type: "point" },
    alignX: {
      editable: true,
      type:     "select",
      label:    "Align X",
      default:  "center",
      options:  [
        { value: "left",   label: "Left" },
        { value: "center", label: "Center" },
        { value: "right",  label: "Right" },
      ],
    },
    alignY: {
      editable: true,
      type:     "select",
      label:    "Align Y",
      default:  "center",
      options:  [
        { value: "top",    label: "Top" },
        { value: "center", label: "Center" },
        { value: "bottom", label: "Bottom" },
      ],
    },
    content: {
      editable: true,
      type:     "text",
      label:    "Content",
      default:  "label",
    },
  },

  path: {
    // editable so the property panel renders the EdgesEditor (DnD reorder +
    // reversed checkbox + add/remove). The Path "menu" = this + Fill below.
    edges: { editable: true, type: "edges", label: "Edges", default: [] },
    filling: {
      editable: true,
      type:     "filling",
      label:    "Fill",
      default:  { kind: "color", color: rgba(204, 204, 204) },
    },
  },

  /**
   * NOT a scene type. This entry describes the shape of each item in an edge's
   * `markers` list (see edge.markers). It shares the visual base with `node`.
   * It is kept in the schema so the PropertyPanel can render a marker's fields
   * using the same metadata-driven machinery as everything else.
   */
  curveMarker: {
    ...GLYPH_FIELDS,
    position: {
      editable: true,
      type:     "number",
      label:    "Position %",
      default:  50,
      min:      -200,
      max:      300,
      step:     1,
    },
    orientToTangent: {
      editable: true,
      type:     "checkbox",
      label:    "Orient to tangent",
      default:  true,
    },
    angleOffset: {
      editable: true,
      type:     "number",
      label:    "Angle offset",
      default:  0,
      min:      -360,
      max:      360,
      step:     1,
    },
    // Offset from the on-curve anchor; axes rotate with the tangent when
    // orientToTangent is on, else standard scene axes (see svg-renderer.ts).
    shiftX: {
      editable: true,
      type:     "number",
      label:    "Shift X",
      default:  0,
      step:     0.5,
    },
    shiftY: {
      editable: true,
      type:     "number",
      label:    "Shift Y",
      default:  0,
      step:     0.5,
    },
  },
});

/** The names of all object types declared in the schema. */
export type SchemaTypeName = keyof typeof SCHEMA;

/** Schema entries that exist for rendering reuse but are not scene objects. */
const NON_SCENE_TYPES = ["curveMarker"] as const;

/**
 * The four real SCENE object types. `curveMarker` exists in the schema (so the
 * panel can render it) but is never a top-level scene object, so it is excluded
 * here.
 */
export type ObjectType = Exclude<
  SchemaTypeName,
  (typeof NON_SCENE_TYPES)[number]
>;

/**
 * Runtime list of the scene object types, derived from the schema. Kept in sync
 * with SCHEMA automatically: any new schema key is a scene type unless it is
 * listed in NON_SCENE_TYPES.
 */
export const SCENE_TYPES = (Object.keys(SCHEMA) as SchemaTypeName[]).filter(
  (t): t is ObjectType => !(NON_SCENE_TYPES as readonly string[]).includes(t),
);

/** The concrete object type derived from the schema for a given type name. */
export type SchemaObject<T extends SchemaTypeName> =
  ObjectFromFields<(typeof SCHEMA)[T]>;

/**
 * A discriminated union over every scene object, carrying its type tag. This is
 * the shape the engine/selection will speak in.
 */
export type AnyObject = {
  [T in ObjectType]: { type: T; id: string } & SchemaObject<T>;
}[ObjectType];
