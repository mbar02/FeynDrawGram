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
 * Edges also carry markers along their curve: those are values inside an edge,
 * not objects, and have their own editor (ui/composites/markers-editor.ts).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { defineSchema, type ObjectFromFields } from "./schema.js";
import { rgba } from "./color.js";
import {
  DEFAULT_CURVATURE,
  DEFAULT_FILLING,
  DEFAULT_LINE_TYPE,
  DEFAULT_MULTIPLICITY,
  DEFAULT_STROKE,
} from "./defaults.js";

/* -------------------------------------------------------------------------- */
/* The schema                                                                 */
/* -------------------------------------------------------------------------- */

export const SCHEMA = defineSchema({
  node: {
    shape: {
      editable: true,
      type:     "glyphShape",
      label:    "Shape",
      // Same as the default ("Small dot") preset's shape.
      default:  { kind: "ellipse", rx: 1.75, ry: 1.75 },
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
    // "checkbutton" between the raw source (default) and a MathJax preview.
    // The stored value is ALWAYS the source string; `mode` only changes how the
    // label is DISPLAYED (and whether it is baked into raster exports).
    mode: {
      editable: true,
      type:     "select",
      label:    "Mode",
      default:  "sourceCode",
      options:  [
        { value: "sourceCode", label: "Source code" },
        { value: "mathJax",    label: "Preview (MathJax)" },
      ],
    },
    // Optional presentation. Defaults match the historical rendering
    // (12 pt / black); left unset on old documents, applied at render time.
    fontSize: {
      editable: true,
      type:     "number",
      label:    "Font size",
      default:  12,
      min:      1,
      step:     1,
    },
    color: {
      editable: true,
      type:     "color",
      label:    "Color",
      default:  rgba(0, 0, 0),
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
});

/** The names of the scene object types. */
export type ObjectType = keyof typeof SCHEMA;

/** The concrete object type derived from the schema for a given type name. */
export type SchemaObject<T extends ObjectType> =
  ObjectFromFields<(typeof SCHEMA)[T]>;
