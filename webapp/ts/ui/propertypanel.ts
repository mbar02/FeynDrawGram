/* =============================================================================
 * ui/propertypanel.ts — Contextual property editor (multi-selection aware)
 * -----------------------------------------------------------------------------
 * Renders editable controls for the current selection, driven by the single
 * source of truth SCHEMA (ts/core/objects.ts). Only fields marked
 * editable:true are shown.
 *
 * Multi-selection rules:
 *   1. WHICH controls are shown = the INTERSECTION across the selected objects'
 *      types: a control appears only if EVERY selected type declares an
 *      editable field with the same KEY and the same field TYPE.
 *   2. WHICH value is shown in a shared control:
 *        - all objects agree -> show that value;
 *        - they differ       -> show the control EMPTY ("mixed").
 *   3. Editing a control applies the new value to ALL selected objects, even
 *      from the empty/mixed state.
 *
 * The panel is engine-agnostic: it works against a SelectionModel so it can be
 * wired to a stub now and the real Rust->WASM engine later.
 * ========================================================================== */

import type { FieldDef } from "../core/schema.js";
import { SCHEMA, type ObjectType } from "../core/objects.js";
import { presetsFor } from "../core/presets.js";
import type { ToolId } from "../types.js";
import type { CreationDraft } from "./creation-draft.js";
import type { Color } from "../core/color.js";
import type { Point } from "../core/geometry.js";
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
} from "../core/values.js";
import { createStrokeEditor } from "./composites/stroke-editor.js";
import { createFillingEditor } from "./composites/filling-editor.js";
import { createPatternEditor } from "./composites/pattern-editor.js";
import { createLineTypeEditor } from "./composites/line-type-editor.js";
import { createCurvatureEditor } from "./composites/curvature-editor.js";
import { createMultiplicityEditor } from "./composites/multiplicity-editor.js";
import { createMarkersEditor } from "./composites/markers-editor.js";
import { createEdgesEditor } from "./composites/edges-editor.js";
import { createGlyphShapeEditor } from "./composites/glyph-shape-editor.js";
import { createColorEditor } from "./composites/color-editor.js";
import { iconSelect } from "./composites/icon-select.js";

/**
 * Side-channel of context the panel passes to composite editors that need to
 * look beyond the selection (e.g. the EdgesEditor needs the list of available
 * edge ids in the scene). The owner of the panel injects this when it knows.
 */
export interface PanelContext {
  availableEdgeIds(): ReadonlyArray<string>;
  /** Highlight an edge on the canvas at half alpha WITHOUT selecting it (null
   *  clears). Used by the Path edge-list editor on row hover so the user can
   *  see which edge a row refers to without switching the panel to it. */
  highlightEdge?(id: string | null): void;
}

/**
 * A property value as exchanged with the selection model.
 *
 * Flat scalars (string/number/boolean/Color/Point) have inline editors. The
 * COMPOSITE values (Stroke, Filling, …) are part of the model already, but
 * their dedicated editors are not built yet: for now the panel shows a
 * read-only placeholder for them. They are listed here so the types line up
 * end to end.
 */
export type PropValue =
  | string
  | number
  | boolean
  | Color
  | Point
  | Stroke
  | Filling
  | Pattern
  | LineType
  | Multiplicity
  | Curvature
  | GlyphShape
  | ReadonlyArray<CurveMarker>
  | ReadonlyArray<EdgeRef>;

/** A selected object as seen by the panel. */
export interface SelectedObject {
  id: string;
  type: ObjectType;
  /** Current property values, keyed by field name. */
  props: Record<string, PropValue>;
}

/** Abstraction over the selection and how to mutate it. */
export interface SelectionModel {
  getSelection(): SelectedObject[];
  applyProperty(objectIds: string[], fieldKey: string, value: PropValue): void;
  onSelectionChange(handler: () => void): () => void;
}

/** Sentinel meaning "values differ across the selection" (empty control). */
const MIXED = Symbol("mixed");
type CellValue = PropValue | typeof MIXED | undefined;

/** A field together with its key, as produced by the intersection. */
interface KeyedField {
  key: string;
  def: FieldDef;
}

export class PropertyPanel {
  /**
   * Active tool id. The preset bar shown at the top of the panel reflects
   * the presets available for THIS tool. Updated externally via
   * `setTool`; on construction it's `"select"` (no presets).
   */
  private currentTool: ToolId = "select";

  constructor(
    private readonly container: HTMLElement,
    private readonly model: SelectionModel,
    private readonly draft: CreationDraft,
    private readonly context: PanelContext = { availableEdgeIds: () => [] },
  ) {
    this.model.onSelectionChange(() => this.render());
    // NOTE: we deliberately do NOT subscribe to the draft. The panel edits the
    // draft itself (creation mode) and re-renders explicitly when needed (tool
    // change, preset apply); subscribing would rebuild a field mid-edit. The
    // draft's subscribers are the tools, which refresh their live preview.
    this.render();
  }

  /** Updates the active tool and re-renders so the preset bar follows. */
  setTool(tool: ToolId): void {
    if (tool === this.currentTool) return;
    this.currentTool = tool;
    this.render();
  }

  /**
   * Rebuilds the panel. Two TARGETS, decided here:
   *   - CREATION mode: a creator tool (node/edge) is active with NO selection —
   *     edit the CREATION DRAFT (the next object's settings) + live preview.
   *   - EXISTING mode: one or more objects selected — edit those objects.
   * The preset bar reflects the target's type in both cases.
   */
  render(): void {
    const selection = this.model.getSelection();
    this.container.innerHTML = "";

    const creationType = this.creationType(selection);
    // Preset bar target: the creation type, or the selection's common type.
    const presetType = creationType ?? homogeneousType(selection);
    const bar = this.buildPresetBar(presetType);
    if (bar !== null) this.container.appendChild(bar);

    if (creationType !== null) {
      this.renderCreation(creationType);
      return;
    }

    if (selection.length === 0) {
      this.container.appendChild(emptyState("No object selected."));
      return;
    }

    const fields = intersectFields(selection.map((o) => o.type));
    if (fields.length === 0) {
      this.container.appendChild(
        emptyState("Selected objects share no editable properties."),
      );
      return;
    }

    const ids = selection.map((o) => o.id);
    for (const field of fields) {
      const value = seedValue(
        selection,
        field,
        sharedValue(selection, field.key),
      );
      this.container.appendChild(
        this.renderRow(field, value, (v) =>
          this.model.applyProperty(ids, field.key, v),
        ),
      );
    }
  }

  /**
   * The object type whose CREATION DRAFT the panel should edit, or null when we
   * should edit the selection instead. Creation mode is entered only when a
   * node/edge tool is active AND nothing is selected.
   */
  private creationType(selection: SelectedObject[]): "node" | "edge" | null {
    if (selection.length > 0) return null;
    if (this.currentTool === "node" || this.currentTool === "edge") {
      return this.currentTool;
    }
    return null;
  }

  /** Renders the editable fields of `type`, bound to the creation draft. */
  private renderCreation(type: "node" | "edge"): void {
    const hint = document.createElement("p");
    hint.className = "fdg-panel-hint";
    hint.textContent =
      `New ${type}: these settings apply to the next one you draw, ` +
      `not to existing objects.`;
    this.container.appendChild(hint);

    const values = this.draft.get(type);
    // intersectFields over a single type yields exactly its editable fields.
    for (const field of intersectFields([type])) {
      const value = values[field.key] as CellValue;
      this.container.appendChild(
        this.renderRow(field, value, (v) => this.draft.set(type, field.key, v)),
      );
    }
  }

  /**
   * Builds the preset dropdown for `presetType` (the panel's current target
   * type), or null when there's no target or it has no presets. A preset is a
   * one-shot RESET-to-defaults action: selecting one
   *   (a) overwrites the creation DRAFT for that type (so the next object +
   *       the live preview take the preset's look);
   *   (b) if objects of that type are selected, also patches them.
   * The dropdown resets to its placeholder afterward (no persistent "active"
   * state — the draft IS the state, and it diverges as the user edits fields).
   */
  private buildPresetBar(presetType: ObjectType | null): HTMLElement | null {
    if (presetType === null) return null;
    const presets = presetsFor(presetType);
    if (presets.length === 0) return null;

    const wrap = document.createElement("div");
    wrap.className = "fdg-prop-row fdg-preset-bar";

    const label = document.createElement("span");
    label.className = "fdg-prop-row__label";
    label.textContent = "Preset";

    // One-shot "apply preset" menu: each row is the preset's icon + label.
    const options = presets.map((p, i) => ({
      value: String(i),
      label: p.label,
      icon: p.icon,
    }));
    const dropdown = iconSelect(
      options,
      null,
      (value) => {
        const preset = presets[parseInt(value, 10)] ?? null;
        if (preset === null) return;
        const values = preset.values as Record<string, PropValue>;

        // (a) the to-be-created object + its preview.
        this.draft.applyValues(presetType, values);

        // (b) existing objects of this type, if any are selected.
        const sel = this.model.getSelection();
        if (sel.length > 0 && sel.every((o) => o.type === presetType)) {
          const ids = sel.map((o) => o.id);
          for (const [k, v] of Object.entries(values)) {
            this.model.applyProperty(ids, k, v);
          }
        }

        // Reflect the new draft in the creation-mode fields below.
        this.render();
      },
      { placeholder: "— apply preset… —", oneShot: true },
    );

    wrap.appendChild(label);
    wrap.appendChild(dropdown.element);
    return wrap;
  }

  /**
   * Builds a single label + control row. `apply` commits the new value to the
   * panel's current target (the selection, or the creation draft) — the row
   * itself is agnostic about which.
   */
  private renderRow(
    field: KeyedField,
    value: CellValue,
    apply: (v: PropValue) => void,
  ): HTMLElement {
    const row = document.createElement("div");
    row.className = "fdg-prop-row";

    const label = document.createElement("span");
    label.className = "fdg-prop-row__label";
    label.textContent = field.def.label ?? field.key;

    const controlWrap = document.createElement("span");
    controlWrap.className = "fdg-prop-row__control";

    // Composite fields get a dedicated editor that emits the FULL composite
    // value on change; we forward it to `apply` as a single-field commit.
    const composite = this.buildCompositeEditor(field, value, apply);
    if (composite !== null) {
      controlWrap.appendChild(composite);
      row.append(label, controlWrap);
      return row;
    }

    // Flat scalar fields: build a single input, read it via readInput on
    // change, then commit. The "mixed" empty state for the shared value clears
    // the moment the user touches the control.
    const input = buildInput(field.def, value);
    controlWrap.appendChild(input);
    if (value === MIXED) input.classList.add("is-mixed");
    input.addEventListener("change", () => {
      const v = readInput(field.def, input);
      if (v === undefined) return;
      input.classList.remove("is-mixed");
      apply(v);
    });

    row.append(label, controlWrap);
    return row;
  }

  /**
   * Returns the DOM element of a composite editor for this field, or null
   * when the field is a flat scalar (handled by buildInput). Wires the
   * editor's onChange to `apply` so a change anywhere inside the composite is
   * committed as a single-field value.
   */
  private buildCompositeEditor(
    field: KeyedField,
    value: CellValue,
    apply: (v: PropValue) => void,
  ): HTMLElement | null {
    // When the selection is MIXED for a composite we don't seed the editor
    // with any particular value — we use the field's declared default if any,
    // or the engine-side sensible default otherwise. Editing then commits the
    // chosen value to ALL selected objects (just like for flat scalars).
    const seed = <T>(fallback: T): T =>
      value === undefined || value === MIXED ? fallback : (value as T);

    switch (field.def.type) {
      case "color": {
        // The flat "color" field is edited by the same custom RGBA popover
        // picker the composites use — so alpha, palette, code entry and the
        // eyedropper are available everywhere a color is edited.
        const ed = createColorEditor(
          seed<Color>(field.def.default ?? { r: 0, g: 0, b: 0, a: 1 }),
        );
        ed.onChange((v) => apply(v));
        return ed.element;
      }
      case "stroke": {
        const ed = createStrokeEditor(
          seed<Stroke>(field.def.default ?? { kind: "none" }),
        );
        ed.onChange((v) => apply(v));
        return ed.element;
      }
      case "filling": {
        const ed = createFillingEditor(
          seed<Filling>(field.def.default ?? { kind: "none" }),
        );
        ed.onChange((v) => apply(v));
        return ed.element;
      }
      case "pattern": {
        const ed = createPatternEditor(
          seed<Pattern>(
            field.def.default ?? {
              kind: "checkerboard",
              background: { r: 255, g: 255, b: 255, a: 1 },
              color: { r: 0, g: 0, b: 0, a: 1 },
              size: 6,
              spacing: 6,
              angle: 0,
            },
          ),
        );
        ed.onChange((v) => apply(v));
        return ed.element;
      }
      case "lineType": {
        const ed = createLineTypeEditor(
          seed<LineType>(field.def.default ?? { kind: "straight" }),
        );
        ed.onChange((v) => apply(v));
        return ed.element;
      }
      case "curvature": {
        const ed = createCurvatureEditor(
          seed<Curvature>(field.def.default ?? { kind: "arc", sagitta: 0 }),
        );
        ed.onChange((v) => apply(v));
        return ed.element;
      }
      case "multiplicity": {
        const ed = createMultiplicityEditor(
          seed<Multiplicity>(field.def.default ?? { kind: "single" }),
        );
        ed.onChange((v) => apply(v));
        return ed.element;
      }
      case "markers": {
        const ed = createMarkersEditor(
          seed<ReadonlyArray<CurveMarker>>(field.def.default ?? []),
        );
        ed.onChange((v) => apply(v));
        return ed.element;
      }
      case "edges": {
        const ed = createEdgesEditor(
          seed<ReadonlyArray<EdgeRef>>(field.def.default ?? []),
          {
            availableEdgeIds: this.context.availableEdgeIds(),
            highlightEdge: this.context.highlightEdge ?? (() => {}),
          },
        );
        ed.onChange((v) => apply(v));
        return ed.element;
      }
      case "glyphShape": {
        const ed = createGlyphShapeEditor(
          seed<GlyphShape>(
            field.def.default ?? { kind: "ellipse", rx: 8, ry: 8 },
          ),
        );
        ed.onChange((v) => apply(v));
        return ed.element;
      }
      default:
        return null;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Pure helpers (exported for testing)                                        */
/* -------------------------------------------------------------------------- */

/**
 * Returns the editable fields common to ALL given types: same key AND same
 * field type. Order follows the first type's schema for stability.
 */
export function intersectFields(types: ObjectType[]): KeyedField[] {
  if (types.length === 0) return [];

  const editableMaps = types.map((t) => {
    const out = new Map<string, FieldDef>();
    for (const [key, def] of Object.entries(SCHEMA[t])) {
      if (def.editable) out.set(key, def);
    }
    return out;
  });

  const [first, ...rest] = editableMaps;
  const result: KeyedField[] = [];
  for (const [key, def] of first) {
    const sharedByAll = rest.every((m) => m.get(key)?.type === def.type);
    if (sharedByAll) result.push({ key, def });
  }
  return result;
}

/**
 * The single object type shared by every selected object, or null if the
 * selection is empty or mixes types. Used to pick the preset bar's target.
 */
function homogeneousType(selection: SelectedObject[]): ObjectType | null {
  if (selection.length === 0) return null;
  const t = selection[0]!.type;
  return selection.every((o) => o.type === t) ? t : null;
}

/** Composite field types that are tagged unions (carry a `kind` discriminant).
 *  color/markers/edges are excluded: they have no `kind` to share. */
const KINDED_COMPOSITE_TYPES: ReadonlySet<string> = new Set([
  "stroke",
  "filling",
  "pattern",
  "lineType",
  "curvature",
  "multiplicity",
  "glyphShape",
]);

/**
 * The value to SEED a field's editor with across a multi-selection. Often
 * the shared value (or MIXED). But for a tagged-union COMPOSITE whose objects
 * all share the same variant `kind` yet differ in that variant's parameters,
 * `sharedValue` returns MIXED — and the editor would then fall back to its
 * DEFAULT kind. That is the reported bug: a wavy-only (or gluon-only) selection
 * showed the "straight" line editor, hiding the wavy/springy params so they
 * couldn't be edited collectively. Here we detect a common `kind` and return a
 * representative value (the first object's) so the variant's parameter rows
 * render; any edit still commits the whole composite to the whole selection.
 */
export function seedValue(
  selection: SelectedObject[],
  field: KeyedField,
  shared: CellValue,
): CellValue {
  if (shared !== MIXED) return shared;
  if (!KINDED_COMPOSITE_TYPES.has(field.def.type)) return shared;

  let kind: string | undefined;
  let representative: PropValue | undefined;
  for (const obj of selection) {
    const v = obj.props[field.key];
    if (v === undefined) continue;
    if (typeof v !== "object" || v === null || !("kind" in v)) return shared;
    const k = (v as { kind: string }).kind;
    if (representative === undefined) {
      representative = v;
      kind = k;
    } else if (k !== kind) {
      // Genuinely different variants -> keep MIXED (default seed).
      return shared;
    }
  }
  return representative ?? shared;
}

/**
 * Returns the shared value of a field across the selection, MIXED if the
 * objects disagree, or undefined if none expose it.
 */
export function sharedValue(
  selection: SelectedObject[],
  fieldKey: string,
): CellValue {
  let acc: PropValue | undefined;
  let seen = false;
  for (const obj of selection) {
    const v = obj.props[fieldKey];
    if (v === undefined) continue;
    if (!seen) {
      acc = v;
      seen = true;
    } else if (!valuesEqual(acc!, v)) {
      return MIXED;
    }
  }
  return seen ? acc : undefined;
}

/**
 * Equality across the panel's value kinds. Primitives compare by ===; Color
 * compares channel-wise; composite values (objects/arrays) compare structurally
 * so two equal-but-distinct values are not reported as "mixed".
 */
function valuesEqual(a: PropValue, b: PropValue): boolean {
  if (isColor(a) && isColor(b)) {
    return a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
  }
  if (
    typeof a === "object" &&
    a !== null &&
    typeof b === "object" &&
    b !== null
  ) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return a === b;
}

function isColor(v: unknown): v is Color {
  return (
    typeof v === "object" &&
    v !== null &&
    "r" in v &&
    "g" in v &&
    "b" in v &&
    "a" in v
  );
}

export { MIXED, isColor };

/* -------------------------------------------------------------------------- */
/* DOM building (input <-> value)                                            */
/* -------------------------------------------------------------------------- */

/** Creates the right input/select element for a field + initial value. */
function buildInput(def: FieldDef, value: CellValue): HTMLElement {
  const mixed = value === MIXED;

  switch (def.type) {
    case "select": {
      const sel = document.createElement("select");
      if (mixed) {
        const blank = document.createElement("option");
        blank.value = "";
        blank.textContent = "—";
        blank.selected = true;
        sel.appendChild(blank);
      }
      for (const opt of def.options) {
        const o = document.createElement("option");
        o.value = opt.value;
        o.textContent = opt.label;
        if (!mixed && value === opt.value) o.selected = true;
        sel.appendChild(o);
      }
      return sel;
    }

    case "checkbox": {
      const cb = document.createElement("input");
      cb.type = "checkbox";
      if (mixed) cb.indeterminate = true;
      else cb.checked = Boolean(value);
      return cb;
    }

    case "number": {
      const n = document.createElement("input");
      n.type = "number";
      if (def.min !== undefined) n.min = String(def.min);
      if (def.max !== undefined) n.max = String(def.max);
      if (def.step !== undefined) n.step = String(def.step);
      n.value = mixed || value === undefined ? "" : String(value);
      if (mixed) n.placeholder = "—";
      return n;
    }

    // "color" is no longer a flat input: it is routed to the custom RGBA
    // popover picker via buildCompositeEditor, so it never reaches here.

    // Composite fields: no inline editor yet. Show a read-only placeholder so
    // the panel does not crash and the row is still visible. A dedicated editor
    // (e.g. a popover) will replace this when the engine lands.
    case "stroke":
    case "filling":
    case "pattern":
    case "lineType":
    case "multiplicity":
    case "markers":
    case "edges":
    case "curvature": {
      const span = document.createElement("span");
      span.className = "fdg-prop-composite";
      span.textContent = mixed ? "—" : compositeSummary(def.type, value);
      return span;
    }

    case "point":
    case "text":
    default: {
      const t = document.createElement("input");
      t.type = "text";
      t.value = mixed || value === undefined ? "" : String(value);
      if (mixed) t.placeholder = "—";
      return t;
    }
  }
}

/** A short human label describing a composite value (read-only, for now). */
function compositeSummary(type: FieldDef["type"], value: CellValue): string {
  if (value === undefined || value === MIXED) return "—";
  if (Array.isArray(value)) {
    return value.length === 1 ? "1 item" : `${value.length} items`;
  }
  if (typeof value === "object" && value !== null && "kind" in value) {
    return String((value as { kind: unknown }).kind);
  }
  return type;
}

/** Reads a typed value out of an input, or undefined if blank/invalid. */
function readInput(def: FieldDef, el: HTMLElement): PropValue | undefined {
  switch (def.type) {
    case "checkbox":
      return (el as HTMLInputElement).checked;

    case "number": {
      const raw = (el as HTMLInputElement).value;
      if (raw === "") return undefined;
      const n = Number(raw);
      return Number.isFinite(n) ? n : undefined;
    }

    case "select": {
      const v = (el as HTMLSelectElement).value;
      return v === "" ? undefined : v;
    }

    // "color" is handled by the composite popover (buildCompositeEditor),
    // which commits via its own onChange — readInput is never called for it.

    // Composite fields are not inline-editable yet: nothing to read back.
    case "stroke":
    case "filling":
    case "pattern":
    case "lineType":
    case "multiplicity":
    case "markers":
    case "edges":
    case "curvature":
      return undefined;

    case "point":
    case "text":
    default:
      return (el as HTMLInputElement).value;
  }
}

/* -------------------------------------------------------------------------- */
/* Local DOM helpers                                                          */
/* -------------------------------------------------------------------------- */

function emptyState(text: string): HTMLElement {
  const p = document.createElement("p");
  p.className = "fdg-panel-empty";
  p.textContent = text;
  return p;
}
