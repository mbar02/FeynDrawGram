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

import type { CurveMarker } from "../../generated/wasm/engine.js";
import type { CompositeEditor } from "./types.js";
import {
  ARROW_FILLING,
  ARROW_STROKE,
  DEFAULT_FILLING,
  DEFAULT_STROKE,
} from "../../core/defaults.js";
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

function defaultMarker(): CurveMarker {
  return {
    // Smaller default than a node (markers are typically 6-ish in legacy code).
    shape: { kind: "ellipse", rx: 6, ry: 6 },
    stroke: { ...DEFAULT_STROKE },
    filling: { ...DEFAULT_FILLING },
    position: 50,
    orientToTangent: true,
    angleOffset: 0,
    shiftX: 0,
    shiftY: 0,
  };
}

export function createMarkersEditor(
  initial: ReadonlyArray<CurveMarker>,
): CompositeEditor<ReadonlyArray<CurveMarker>> {
  const root = compositeContainer();
  let current: CurveMarker[] = initial.map((m) => ({ ...m }));
  let listener: ((v: ReadonlyArray<CurveMarker>) => void) | null = null;

  // Which marker rows are collapsed (body hidden, header only). Keyed by the
  // marker OBJECT so the state follows it across add/remove/reorder rebuilds
  // (which preserve the references) and resets on setValue (a new selection).
  const collapsed = new WeakSet<CurveMarker>();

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

    const isCollapsed = collapsed.has(marker);

    // Header: index + reorder + remove. Clicking the title toggles the
    // marker's body, so an edge with several markers stays manageable.
    const header = document.createElement("div");
    header.className = "fdg-composite__entry-header";
    const title = document.createElement("span");
    title.className = "fdg-composite__entry-title";
    title.textContent = `${isCollapsed ? "▸" : "▾"} Marker ${idx + 1}`;
    title.style.cursor = "pointer";
    title.addEventListener("click", () => {
      if (isCollapsed) collapsed.delete(marker);
      else collapsed.add(marker);
      rebuild();
    });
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

    // Collapsed: header only, body hidden.
    if (isCollapsed) return entry;

    // Shape (tagged-union editor, per-variant dimensions)
    const shapeEd = createGlyphShapeEditor(marker.shape);
    shapeEd.onChange((s) => {
      const prev = current[idx]!;
      // Switching TO "arrow" also resets it to the arrow look (no stroke,
      // black fill); only on the transition, so an existing arrow's tweaks
      // aren't clobbered when its dimensions change.
      const toArrow = s.kind === "arrow" && prev.shape.kind !== "arrow";
      current[idx] = toArrow
        ? { ...prev, shape: s, stroke: ARROW_STROKE, filling: ARROW_FILLING }
        : { ...prev, shape: s };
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
      current[idx] = {
        ...current[idx]!,
        position: readNumber(pos, current[idx]!.position),
      };
      emit();
    });
    entry.appendChild(compositeRow("Position %", pos));

    const orient = checkboxInput(
      "Orient to tangent",
      marker.orientToTangent,
      (cb: HTMLInputElement) => {
      current[idx] = { ...current[idx]!, orientToTangent: cb.checked };
      emit();
    }
    );
    entry.appendChild(orient);

    const off = numberInput(marker.angleOffset, { step: 1 });
    off.addEventListener("change", () => {
      current[idx] = {
        ...current[idx]!,
        angleOffset: readNumber(off, current[idx]!.angleOffset),
      };
      emit();
    });
    entry.appendChild(compositeRow("Angle offset", off));

    // Shift from the on-curve anchor. With "Orient to tangent" ON the axes
    // rotate with the curve (X along tangent, Y along normal); OFF, they
    // are the standard scene axes. (See renderInlineMarker in svg-renderer.ts.)
    const shx = numberInput(marker.shiftX ?? 0, { step: 0.5 });
    shx.addEventListener("change", () => {
      current[idx] = {
        ...current[idx]!,
        shiftX: readNumber(shx, current[idx]!.shiftX ?? 0),
      };
      emit();
    });
    entry.appendChild(compositeRow("Shift X", shx));

    const shy = numberInput(marker.shiftY ?? 0, { step: 0.5 });
    shy.addEventListener("change", () => {
      current[idx] = {
        ...current[idx]!,
        shiftY: readNumber(shy, current[idx]!.shiftY ?? 0),
      };
      emit();
    });
    entry.appendChild(compositeRow("Shift Y", shy));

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
