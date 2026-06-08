/* =============================================================================
 * ui/composites/markers-editor.ts — Editor for a list of CurveMarker
 * -----------------------------------------------------------------------------
 * Markers live INSIDE an edge (edge.markers). Each entry mixes the Glyph
 * visual fields (shape with per-variant dimensions, stroke, filling) with
 * the on-curve placement (position %, orientToTangent, angleOffset). The
 * editor shows:
 *
 *   [add] button at the top,
 *   one row per marker: a header with index + ↑ ↓ × buttons,
 *   then the glyph + placement controls.
 *
 * The shape sub-editor is the same `createGlyphShapeEditor` used by the
 * Node properties panel — single source of truth for "how a glyph shape
 * is edited".
 *
 * The whole list is emitted on every change.
 * ========================================================================== */

import type {
  CurveMarker,
  Filling,
  Stroke,
} from "../../generated/wasm/engine.js";
import type { CompositeEditor } from "./types.js";
import { createFillingEditor } from "./filling-editor.js";
import { createStrokeEditor } from "./stroke-editor.js";
import { createGlyphShapeEditor } from "./glyph-shape-editor.js";
import {
  checkboxInput,
  compositeContainer,
  compositeRow,
  numberInput,
  readNumber,
} from "./controls.js";

const DEFAULT_STROKE: Stroke = {
  kind: "line",
  width: 2,
  style: { kind: "solid" },
  color: { r: 34, g: 34, b: 34, a: 1 },
  cap: "round",
};

const DEFAULT_FILLING: Filling = { kind: "none" };

function defaultMarker(): CurveMarker {
  return {
    // Smaller default than a node (markers are typically 6-ish in legacy code).
    shape: { kind: "ellipse", rx: 6, ry: 6 },
    stroke: DEFAULT_STROKE,
    filling: DEFAULT_FILLING,
    position: 50,
    orientToTangent: true,
    angleOffset: 0,
  };
}

export function createMarkersEditor(
  initial: ReadonlyArray<CurveMarker>,
): CompositeEditor<ReadonlyArray<CurveMarker>> {
  const root = compositeContainer();
  let current: CurveMarker[] = initial.map((m) => ({ ...m }));
  let listener: ((v: ReadonlyArray<CurveMarker>) => void) | null = null;

  const emit = (): void => {
    if (listener) listener(current);
  };

  const rebuild = (): void => {
    root.replaceChildren();

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.textContent = "+ Add marker";
    addBtn.className = "fdg-composite__add";
    addBtn.addEventListener("click", () => {
      current = [...current, defaultMarker()];
      rebuild();
      emit();
    });
    root.appendChild(addBtn);

    current.forEach((marker, idx) => {
      root.appendChild(renderEntry(idx, marker));
    });
  };

  const renderEntry = (idx: number, marker: CurveMarker): HTMLElement => {
    const entry = document.createElement("div");
    entry.className = "fdg-composite__entry";

    // Header: index + reorder + remove
    const header = document.createElement("div");
    header.className = "fdg-composite__entry-header";
    const title = document.createElement("span");
    title.textContent = `Marker ${idx + 1}`;
    const up = button("↑", () => {
      if (idx === 0) return;
      [current[idx - 1], current[idx]] = [current[idx], current[idx - 1]];
      rebuild();
      emit();
    });
    const down = button("↓", () => {
      if (idx === current.length - 1) return;
      [current[idx + 1], current[idx]] = [current[idx], current[idx + 1]];
      rebuild();
      emit();
    });
    const rm = button("×", () => {
      current = current.filter((_, i) => i !== idx);
      rebuild();
      emit();
    });
    header.append(title, up, down, rm);
    entry.appendChild(header);

    // Shape (tagged-union editor, per-variant dimensions)
    const shapeEd = createGlyphShapeEditor(marker.shape);
    shapeEd.onChange((s) => {
      current[idx] = { ...current[idx]!, shape: s };
      emit();
    });
    entry.appendChild(compositeRow("Shape", shapeEd.element));

    // Stroke
    const strokeEd = createStrokeEditor(marker.stroke);
    strokeEd.onChange((s) => {
      current[idx] = { ...current[idx]!, stroke: s };
      emit();
    });
    entry.appendChild(compositeRow("Stroke", strokeEd.element));

    // Filling
    const fillEd = createFillingEditor(marker.filling);
    fillEd.onChange((f) => {
      current[idx] = { ...current[idx]!, filling: f };
      emit();
    });
    entry.appendChild(compositeRow("Filling", fillEd.element));

    // Placement on curve
    const pos = numberInput(marker.position, { step: 1 });
    pos.addEventListener("change", () => {
      current[idx] = { ...current[idx]!, position: readNumber(pos, current[idx]!.position) };
      emit();
    });
    entry.appendChild(compositeRow("Position %", pos));

    const orient = checkboxInput(marker.orientToTangent);
    orient.addEventListener("change", () => {
      current[idx] = { ...current[idx]!, orientToTangent: orient.checked };
      emit();
    });
    entry.appendChild(compositeRow("Orient to tangent", orient));

    const off = numberInput(marker.angleOffset, { step: 1 });
    off.addEventListener("change", () => {
      current[idx] = { ...current[idx]!, angleOffset: readNumber(off, current[idx]!.angleOffset) };
      emit();
    });
    entry.appendChild(compositeRow("Angle offset", off));

    return entry;
  };

  rebuild();

  return {
    element: root,
    getValue: () => current,
    setValue(v) {
      current = v.map((m) => ({ ...m }));
      rebuild();
    },
    onChange(handler) {
      listener = handler;
    },
  };
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.className = "fdg-composite__btn";
  b.addEventListener("click", onClick);
  return b;
}
