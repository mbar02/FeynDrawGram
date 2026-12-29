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
 *   3. Editing a control applies the edit to ALL selected objects, even from
 *      the empty/mixed state. In a composite (a stroke, a fill…) only the
 *      edited part changes: each object keeps the rest of its own value.
 *
 * In QUICK mode the panel shows the preset gallery instead. The controls appear
 * only for the objects the user asks to edit (`showDetails`), until the
 * selection changes.
 *
 * The panel talks to a SelectionModel, not to the engine (wasm-selection.ts).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { FieldDef, SelectOption } from "../core/schema.js";
import { SCHEMA, type ObjectType } from "../core/objects.js";
import { presetsFor } from "../core/presets.js";
import type { EditorMode, ToolId } from "../types.js";
import { coalesce } from "./coalesce.js";
import type { CreationDraft } from "./creation-draft.js";
import type { Color } from "../core/color.js";
import type { Point } from "../core/geometry.js";
import {
  sameValue,
  type CurveMarker,
  type Curvature,
  type EdgeRef,
  type Filling,
  type GlyphShape,
  type LineType,
  type Multiplicity,
  type Stroke,
} from "../core/values.js";
import { createPresetGallery, type PresetValues } from "./preset-gallery.js";
import { createStrokeEditor } from "./composites/stroke-editor.js";
import { createFillingEditor } from "./composites/filling-editor.js";
import { createLineTypeEditor } from "./composites/line-type-editor.js";
import { createCurvatureEditor } from "./composites/curvature-editor.js";
import { createMultiplicityEditor } from "./composites/multiplicity-editor.js";
import { createMarkersEditor } from "./composites/markers-editor.js";
import { createEdgesEditor } from "./composites/edges-editor.js";
import { createGlyphShapeEditor } from "./composites/glyph-shape-editor.js";
import { createColorEditor } from "./composites/color-editor.js";
import type { Change } from "./composites/composite-editor.js";
import { iconSelect } from "./composites/icon-select.js";

/**
 * What the panel needs from the rest of the editor, beyond the selection. The
 * owner of the panel injects it.
 */
export interface PanelContext {
  editorMode(): EditorMode;
  /** Makes `type`'s creator tool the active one. */
  activateTool(type: ObjectType): void;
  /** Ids of the edges in the scene, offered by the EdgesEditor. */
  availableEdgeIds(): ReadonlyArray<string>;
  /** Highlight an edge on the canvas at half alpha WITHOUT selecting it (null
   *  clears). Used by the Path edge-list editor on row hover so the user can
   *  see which edge a row refers to without switching the panel to it. */
  highlightEdge(id: string | null): void;
}

/** A property value as exchanged with the selection model. */
export type PropValue =
  | string
  | number
  | boolean
  | Color
  | Point
  | Stroke
  | Filling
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
  /** Sets the given fields on every listed object, as ONE undo step. */
  applyProperties(objectIds: string[], values: Record<string, PropValue>): void;
  /** Applies `change` to the field of every listed object, as ONE undo step. */
  changeProperty(
    objectIds: string[],
    key: string,
    change: Change<PropValue>,
  ): void;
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

  /** Quick mode: the objects whose properties are shown (a selection key), or
   *  null when the panel shows the presets. */
  private detailsFor: string | null = null;

  /** Rebuilds the panel once, after a burst of changes: one user action can
   *  change the selection, the tool, the draft and several objects. */
  readonly refresh = coalesce(() => this.render());

  constructor(
    private readonly title: HTMLElement,
    private readonly container: HTMLElement,
    private readonly model: SelectionModel,
    private readonly draft: CreationDraft,
    private readonly context: PanelContext,
  ) {
    this.model.onSelectionChange(this.refresh);
    // NOTE: we deliberately do NOT subscribe to the draft. The panel edits the
    // draft itself (creation mode) and refreshes explicitly when needed (tool
    // change, preset apply); subscribing would rebuild a field mid-edit. The
    // draft's subscribers are the tools, which refresh their live preview.
    this.render();
  }

  /** Updates the active tool and refreshes so the preset bar follows. */
  setTool(tool: ToolId): void {
    if (tool === this.currentTool) return;
    this.currentTool = tool;
    this.refresh();
  }

  /** Quick mode: shows every property of the selected objects. */
  showDetails(): void {
    this.detailsFor = selectionKey(this.model.getSelection());
    this.refresh();
  }

  private hideDetails(): void {
    this.detailsFor = null;
    this.refresh();
  }

  /** Rebuilds the panel for the current mode. */
  private render(): void {
    const selection = this.model.getSelection();
    if (this.detailsFor !== selectionKey(selection)) this.detailsFor = null;

    const quick = this.context.editorMode() === "quick";
    const showPresets = quick && this.detailsFor === null;
    const title = showPresets ? "Presets" : "Properties";
    this.container.replaceChildren();
    if (this.title.textContent !== title) {
      this.title.textContent = title;
      this.container.scrollTop = 0; // the other view starts from its top
    }

    if (showPresets) {
      this.renderPresets(selection);
      return;
    }
    if (quick) this.container.appendChild(this.buildBackButton());
    this.renderProperties(selection);
  }

  /**
   * The preset gallery. A pick restyles the selected objects when they are all
   * of the preset's type; otherwise it starts drawing with that preset.
   */
  private renderPresets(selection: SelectedObject[]): void {
    const hint = document.createElement("p");
    hint.className = "fdg-panel-hint";
    hint.textContent = "Double-click an object to edit its properties.";

    const selectedType = homogeneousType(selection);
    const targetType = this.creationType(selection) ?? selectedType;
    const looks =
      selection.length > 0
        ? selection.map((o) => o.props)
        : targetType !== null
          ? [this.draft.get(targetType)]
          : [];

    const gallery = createPresetGallery({
      isActive: (type, values) =>
        type === targetType && looks.every((look) => hasValues(look, values)),
      onPick: (type, values) => {
        this.applyPreset(type, values);
        if (type !== selectedType) this.context.activateTool(type);
      },
    });
    this.container.append(hint, gallery);
  }

  private buildBackButton(): HTMLElement {
    const back = document.createElement("button");
    back.type = "button";
    back.className = "fdg-panel-back";
    back.textContent = "← Presets";
    back.addEventListener("click", () => this.hideDetails());
    return back;
  }

  /**
   * The controls of the single properties. Two TARGETS, decided here:
   *   - CREATION mode: a creator tool (node/edge) is active with NO selection —
   *     edit the CREATION DRAFT (the next object's settings) + live preview.
   *   - EXISTING mode: one or more objects selected — edit those objects.
   * The preset bar reflects the target's type in both cases.
   */
  private renderProperties(selection: SelectedObject[]): void {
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

    const fields = intersectFields(selection.map((o) => o.type)).filter((f) =>
      fieldApplies(f, selection),
    );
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
        this.renderRow(field, value, (change) =>
          this.model.changeProperty(ids, field.key, change),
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
        this.renderRow(field, value, (change) =>
          this.draft.change(type, field.key, change),
        ),
      );
    }
  }

  /**
   * Builds the preset dropdown for `presetType` (the panel's current target
   * type), or null when there's no target or it has no presets. The dropdown
   * resets to its placeholder after a pick (no persistent "active" state — the
   * draft IS the state, and it diverges as the user edits fields).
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
      (value) =>
        this.applyPreset(
          presetType,
          presets[Number(value)]!.values as PresetValues,
        ),
      { placeholder: "— apply preset… —", oneShot: true },
    );

    wrap.append(label, dropdown);
    return wrap;
  }

  /**
   * Applies a preset, a one-shot RESET to a named look:
   *   (a) overwrites the creation DRAFT for that type (so the next object +
   *       the live preview take the preset's look);
   *   (b) if objects of that type are selected, also patches them.
   */
  private applyPreset(type: ObjectType, values: PresetValues): void {
    this.draft.applyValues(type, values);
    const selection = this.model.getSelection();
    if (homogeneousType(selection) === type) {
      this.model.applyProperties(selection.map((o) => o.id), values);
    }
    this.refresh();
  }

  /**
   * Builds a single label + control row. `apply` commits the change to the
   * panel's current target (the selection, or the creation draft) — the row
   * itself is agnostic about which.
   */
  private renderRow(
    field: KeyedField,
    value: CellValue,
    apply: (change: Change<PropValue>) => void,
  ): HTMLElement {
    const row = document.createElement("div");
    row.className = "fdg-prop-row";

    const label = document.createElement("span");
    label.className = "fdg-prop-row__label";
    label.textContent = field.def.label ?? field.key;

    const control = document.createElement("span");
    control.className = "fdg-prop-row__control";
    control.appendChild(
      this.buildComposite(field.def, value, apply) ??
        buildInput(field.def, value, (v) => apply(() => v)),
    );

    row.append(label, control);
    return row;
  }

  /**
   * The editor of a composite field, or null for a flat scalar. On a MIXED
   * selection the editor starts from the field's default.
   */
  private buildComposite(
    def: FieldDef,
    value: CellValue,
    apply: (change: Change<PropValue>) => void,
  ): HTMLElement | null {
    const seed = <T>(fallback: T): T =>
      value === undefined || value === MIXED ? fallback : (value as T);
    // `def.type` guarantees that the field holds the values its editor edits.
    const commit = <T extends PropValue>(change: Change<T>): void =>
      apply(change as unknown as Change<PropValue>);

    switch (def.type) {
      case "color":
        return createColorEditor(seed(def.default), commit);
      case "stroke":
        return createStrokeEditor(seed(def.default), commit);
      case "filling":
        return createFillingEditor(seed(def.default), commit);
      case "lineType":
        return createLineTypeEditor(seed(def.default), commit);
      case "curvature":
        return createCurvatureEditor(seed(def.default), commit);
      case "multiplicity":
        return createMultiplicityEditor(seed(def.default), commit);
      case "glyphShape":
        return createGlyphShapeEditor(seed(def.default), commit);
      case "markers":
        return createMarkersEditor(seed(def.default), commit);
      case "edges":
        return createEdgesEditor(seed(def.default), commit, {
          availableEdgeIds: this.context.availableEdgeIds(),
          highlightEdge:    this.context.highlightEdge,
        });
      default:
        return null;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Selection -> fields and values                                             */
/* -------------------------------------------------------------------------- */

/**
 * Value-dependent field visibility (on top of the type-based intersection). A
 * Text's `fontSize`/`color` are editable ONLY in MathJax-preview mode: in
 * source-code mode the styling is expressed in the source itself, so they are
 * hidden (owner spec). Both keys exist only on `text`, so the check reduces to
 * "every selected object is a preview-mode text".
 */
function fieldApplies(field: KeyedField, selection: SelectedObject[]): boolean {
  if (field.key === "fontSize" || field.key === "color") {
    return selection.every(
      (o) => o.type === "text" && o.props.mode === "mathJax",
    );
  }
  return true;
}

/**
 * Returns the editable fields common to ALL given types: same key AND same
 * field type. Order follows the first type's schema for stability.
 */
function intersectFields(types: ObjectType[]): KeyedField[] {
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

/** Identifies which objects are selected; null when none is. */
function selectionKey(selection: SelectedObject[]): string | null {
  return selection.length > 0 ? selection.map((o) => o.id).join(" ") : null;
}

/** Whether `look` has all the given property values. */
function hasValues(
  look: Record<string, PropValue>,
  values: PresetValues,
): boolean {
  return Object.entries(values).every(([k, v]) => sameValue(look[k], v));
}

/** Composite field types that are tagged unions (carry a `kind` discriminant).
 *  color/markers/edges are excluded: they have no `kind` to share. */
const KINDED_COMPOSITE_TYPES: ReadonlySet<string> = new Set([
  "stroke",
  "filling",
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
 * render.
 */
function seedValue(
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
function sharedValue(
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
    } else if (!sameValue(acc, v)) {
      return MIXED;
    }
  }
  return seen ? acc : undefined;
}

/* -------------------------------------------------------------------------- */
/* Controls of the flat scalars                                               */
/* -------------------------------------------------------------------------- */

/** The input of a flat scalar. A MIXED value shows as an empty input. */
function buildInput(
  def: FieldDef,
  value: CellValue,
  apply: (v: PropValue) => void,
): HTMLElement {
  switch (def.type) {
    case "select":
      return buildSelect(def.options, value, apply);

    case "checkbox": {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.indeterminate = value === MIXED;
      input.checked = value === true;
      input.addEventListener("change", () => apply(input.checked));
      return input;
    }

    case "number": {
      const input = buildTextInput(value);
      input.type = "number";
      if (def.min !== undefined) input.min = String(def.min);
      if (def.max !== undefined) input.max = String(def.max);
      if (def.step !== undefined) input.step = String(def.step);
      input.addEventListener("change", () => {
        const n = Number(input.value);
        if (input.value !== "" && Number.isFinite(n)) apply(n);
      });
      return input;
    }

    default: {
      const input = buildTextInput(value);
      input.addEventListener("change", () => apply(input.value));
      return input;
    }
  }
}

function buildTextInput(value: CellValue): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "text";
  if (value === MIXED) {
    input.placeholder = "—";
    input.classList.add("is-mixed");
  } else {
    input.value = String(value ?? "");
  }
  return input;
}

function buildSelect(
  options: ReadonlyArray<SelectOption>,
  value: CellValue,
  apply: (v: PropValue) => void,
): HTMLSelectElement {
  const select = document.createElement("select");
  if (value === MIXED) {
    select.add(new Option("—", "", false, true));
    select.classList.add("is-mixed");
  }
  for (const o of options) {
    select.add(new Option(o.label, o.value, false, o.value === value));
  }
  select.addEventListener("change", () => {
    if (select.value !== "") apply(select.value);
  });
  return select;
}

function emptyState(text: string): HTMLElement {
  const p = document.createElement("p");
  p.className = "fdg-panel-empty";
  p.textContent = text;
  return p;
}
