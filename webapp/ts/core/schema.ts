/* =============================================================================
 * core/schema.ts — Single source of truth for object types AND their properties
 * -----------------------------------------------------------------------------
 * One declaration (defineSchema) describes every field of every object type.
 * From it we DERIVE:
 *   - the runtime metadata the PropertyPanel needs (label, control, bounds…);
 *   - the static TS type of each object (ObjectFromSchema<'line'>).
 *
 * Each field carries `editable`:
 *   editable: true   -> shown in the properties panel and part of the type;
 *   editable: false  -> part of the type, but hidden from the panel
 *                       (internal geometry, ids, …).
 *
 * Field descriptors are a discriminated union on `type`, so the allowed
 * metadata is checked per kind: `min/max/step` only on number, `options` only
 * on select, and so on.
 * ========================================================================== */

import type { Color } from "./color.js";
import type { Point } from "./geometry.js";
import type {
  CurveMarker,
  Curvature,
  EdgeRef,
  Filling,
  GlyphShape,
  LineType,
  Multiplicity,
  Pattern,
  Stroke,
} from "./values.js";

/**
 * Kinds of value a field can hold, and how it is edited (if editable).
 *
 * The first group are flat scalars (color, number, …) edited with a single
 * control. The second group are COMPOSITE fields: their value is a structured
 * type defined by hand in values.ts, and the PropertyPanel renders them with a
 * dedicated editor. They appear here only so the schema can reference them by
 * name; the schema does not describe their inner shape.
 */
export type FieldType =
  // flat scalars
  | "color"
  | "number"
  | "text"
  | "checkbox"
  | "select"
  | "point"
  // composite (value type lives in values.ts)
  | "stroke"
  | "filling"
  | "pattern"
  | "lineType"
  | "multiplicity"
  | "markers"
  | "edges"
  | "curvature"
  | "glyphShape";

/** One option of a `select` field. */
export interface SelectOption<V extends string = string> {
  value: V;
  label: string;
}

/** Properties shared by every field descriptor. */
interface FieldBase {
  /** Whether the user can edit this field (and thus see it in the panel). */
  editable: boolean;
  /** Human-readable label shown in the panel (defaults to the field key). */
  label?: string;
}

/** A color (RGBA) field. */
interface ColorField extends FieldBase {
  type: "color";
  default?: Color;
}

/** A numeric field with optional bounds and step. */
interface NumberField extends FieldBase {
  type: "number";
  default?: number;
  min?: number;
  max?: number;
  step?: number;
}

/** A free-text field. */
interface TextField extends FieldBase {
  type: "text";
  default?: string;
}

/** A boolean field, rendered as a checkbox. */
interface CheckboxField extends FieldBase {
  type: "checkbox";
  default?: boolean;
}

/** A single-choice field from a fixed set of string options. */
interface SelectField<V extends string = string> extends FieldBase {
  type: "select";
  options: ReadonlyArray<SelectOption<V>>;
  default?: V;
}

/** A point field (internal geometry); typically editable:false. */
interface PointField extends FieldBase {
  type: "point";
  default?: Point;
}

/* --- Composite field descriptors ------------------------------------------ */
/* Their value type is defined by hand in values.ts; here we only name the kind
 * and carry an optional default. The PropertyPanel maps each kind to a custom
 * editor. */

/** A stroke (width + style + color, or none). */
interface StrokeField extends FieldBase {
  type: "stroke";
  default?: Stroke;
}

/** An area fill: none, a color, or a pattern. */
interface FillingField extends FieldBase {
  type: "filling";
  default?: Filling;
}

/** A standalone repeating pattern value. */
interface PatternField extends FieldBase {
  type: "pattern";
  default?: Pattern;
}

/** The geometric character of an edge (straight / wavy / springy). */
interface LineTypeField extends FieldBase {
  type: "lineType";
  default?: LineType;
}

/** How many parallel copies of a line are drawn. */
interface MultiplicityField extends FieldBase {
  type: "multiplicity";
  default?: Multiplicity;
}

/** A list of markers pinned along an edge. */
interface MarkersField extends FieldBase {
  type: "markers";
  default?: ReadonlyArray<CurveMarker>;
}

/** A list of edges grouped by a path. */
interface EdgesField extends FieldBase {
  type: "edges";
  default?: ReadonlyArray<EdgeRef>;
}

/** How an edge curves between its endpoints (arc by default, bezier opt-in). */
interface CurvatureField extends FieldBase {
  type: "curvature";
  default?: Curvature;
}

/** A glyph shape, a tagged-union value with per-variant dimensions
 *  (ellipse rx/ry; box, cross, etc. width/height). Edited via a dedicated
 *  composite that swaps the dimension controls when the variant changes. */
interface GlyphShapeField extends FieldBase {
  type: "glyphShape";
  default?: GlyphShape;
}

/** The discriminated union of all field descriptors. */
export type FieldDef =
  | ColorField
  | NumberField
  | TextField
  | CheckboxField
  | SelectField
  | PointField
  | StrokeField
  | FillingField
  | PatternField
  | LineTypeField
  | MultiplicityField
  | MarkersField
  | EdgesField
  | CurvatureField
  | GlyphShapeField;

/** A type's fields: a map of field key -> descriptor. */
export type ObjectFields = Record<string, FieldDef>;

/** The whole schema: object type name -> its fields. */
export type Schema = Record<string, ObjectFields>;

/* -------------------------------------------------------------------------- */
/* Type derivation: field descriptor -> value type                            */
/* -------------------------------------------------------------------------- */

/** Maps a single field descriptor to the TS type of its value. */
export type ValueOf<F extends FieldDef> = F extends { type: "color" }
  ? Color
  : F extends { type: "number" }
    ? number
    : F extends { type: "text" }
      ? string
      : F extends { type: "checkbox" }
        ? boolean
        : F extends SelectField<infer V>
          ? V
          : F extends { type: "point" }
            ? Point
            : F extends { type: "stroke" }
              ? Stroke
              : F extends { type: "filling" }
                ? Filling
                : F extends { type: "pattern" }
                  ? Pattern
                  : F extends { type: "lineType" }
                    ? LineType
                    : F extends { type: "multiplicity" }
                      ? Multiplicity
                      : F extends { type: "markers" }
                        ? ReadonlyArray<CurveMarker>
                        : F extends { type: "edges" }
                          ? ReadonlyArray<EdgeRef>
                          : F extends { type: "curvature" }
                            ? Curvature
                            : F extends { type: "glyphShape" }
                              ? GlyphShape
                              : never;

/**
 * The object type derived from a fields map: every field becomes a property of
 * its value type (editable or not — both are part of the object).
 */
export type ObjectFromFields<F extends ObjectFields> = {
  [K in keyof F]: ValueOf<F[K]>;
};

/* -------------------------------------------------------------------------- */
/* defineSchema                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Identity function that pins the schema's literal type while validating that
 * it conforms to Schema. The `const` type parameter preserves literal types
 * (e.g. select option values) so derived object types get precise unions
 * instead of widened `string`.
 */
export function defineSchema<const S extends Schema>(schema: S): S {
  return schema;
}

/** Returns only the editable fields of a type, in declaration order. */
export function editableFields(
  fields: ObjectFields,
): Array<{ key: string; def: FieldDef }> {
  return Object.entries(fields)
    .filter(([, def]) => def.editable)
    .map(([key, def]) => ({ key, def }));
}
