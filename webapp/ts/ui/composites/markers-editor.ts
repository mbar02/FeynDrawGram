/* =============================================================================
 * ui/composites/markers-editor.ts — Editor for a list of CurveMarker
 * -----------------------------------------------------------------------------
 * Markers live INSIDE an edge (edge.markers). Each entry mixes the Glyph
 * visual fields (shape with per-variant dimensions, stroke, filling) with
 * the on-curve placement (position %, orientToTangent, angleOffset). The
 * editor shows:
 *
 *   [add] button at the top,
 *   one row per marker: a header with index + ↑ ↓ × buttons (a click on
 *   it collapses the row),
 *   then a one-shot Preset menu (core/presets.ts MARKER_PRESETS),
 *   then the glyph + placement controls.
 *
 * The shape sub-editor is the same `createGlyphShapeEditor` used by the
 * Node properties panel — single source of truth for "how a glyph shape
 * is edited".
 *
 * With several edges selected, an added marker joins the ones of each edge.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { CurveMarker, GlyphShape } from "../../generated/wasm/engine.js";
import { ARROW_FILLING, ARROW_STROKE } from "../../core/defaults.js";
import { MARKER_PRESETS, defaultMarkerPreset } from "../../core/presets.js";
import { CompositeEditor, type Change } from "./composite-editor.js";
import { button, checkboxInput, compositeRow, numberRow } from "./controls.js";
import { createFillingEditor } from "./filling-editor.js";
import { createGlyphShapeEditor } from "./glyph-shape-editor.js";
import { iconSelect } from "./icon-select.js";
import { createStrokeEditor } from "./stroke-editor.js";

type MarkerList = ReadonlyArray<CurveMarker>;

/** A new marker: the default marker preset's look, at mid-edge, oriented to
 *  the tangent, unshifted. */
function defaultMarker(): CurveMarker {
  return {
    ...defaultMarkerPreset().values,
    position:        50,
    orientToTangent: true,
    shiftX:          0,
    shiftY:          0,
  };
}

/** The change of a list that changes the marker at `index`. */
function withMarker(
  index: number,
  change: Change<CurveMarker>,
): Change<MarkerList> {
  return (list) => list.map((m, i) => (i === index ? change(m) : m));
}

/** `marker` with another shape. Turning INTO an arrow also takes the arrow look
 *  (no stroke, black fill); an arrow that changes size keeps its look. */
function withShape(marker: CurveMarker, shape: GlyphShape): CurveMarker {
  const becomesArrow = shape.kind === "arrow" && marker.shape.kind !== "arrow";
  return becomesArrow
    ? { ...marker, shape, stroke: ARROW_STROKE, filling: ARROW_FILLING }
    : { ...marker, shape };
}

/** `list` with the marker at `index` moved one place down. */
function movedDown(list: MarkerList, index: number): MarkerList {
  const moved = list[index];
  const next = list[index + 1];
  if (!moved || !next) return list;
  return [...list.slice(0, index), next, moved, ...list.slice(index + 2)];
}

export function createMarkersEditor(
  initial: MarkerList,
  onChange: (change: Change<MarkerList>) => void,
): HTMLElement {
  // The markers shown as a header only. Keyed by the marker OBJECT, so the
  // state follows it when the list is reordered.
  const collapsed = new WeakSet<CurveMarker>();

  return new CompositeEditor(initial, onChange, (markers, editor) => [
    button(
      "+ Add marker",
      () => editor.rebuild((list) => [...list, defaultMarker()]),
      "fdg-composite__add",
    ),
    ...markers.map((marker, index) => {
      const entry = document.createElement("div");
      entry.className = "fdg-composite__entry";
      entry.appendChild(entryHeader(editor, collapsed, marker, index));
      if (!collapsed.has(marker)) {
        entry.append(...entryRows(editor, marker, index));
      }
      return entry;
    }),
  ]).element;
}

/** The title (a click folds the entry) and the move / remove buttons. */
function entryHeader(
  editor: CompositeEditor<MarkerList>,
  collapsed: WeakSet<CurveMarker>,
  marker: CurveMarker,
  index: number,
): HTMLElement {
  const isCollapsed = collapsed.has(marker);
  const title = document.createElement("span");
  title.className = "fdg-composite__entry-title";
  title.textContent = `${isCollapsed ? "▸" : "▾"} Marker ${index + 1}`;
  title.style.cursor = "pointer";
  title.addEventListener("click", () => {
    if (isCollapsed) collapsed.delete(marker);
    else collapsed.add(marker);
    editor.refresh();
  });

  const header = document.createElement("div");
  header.className = "fdg-composite__entry-header";
  header.append(
    title,
    button("↑", () => editor.rebuild((list) => movedDown(list, index - 1))),
    button("↓", () => editor.rebuild((list) => movedDown(list, index))),
    button("×", () =>
      editor.rebuild((list) => list.filter((_, i) => i !== index)),
    ),
  );
  return header;
}

function entryRows(
  editor: CompositeEditor<MarkerList>,
  marker: CurveMarker,
  index: number,
): HTMLElement[] {
  const update = (change: Change<CurveMarker>): void =>
    editor.update(withMarker(index, change));
  const merge = (fields: Partial<CurveMarker>): void =>
    update((m) => ({ ...m, ...fields }));

  // One-shot reset of the look; the placement is untouched.
  const preset = iconSelect(
    MARKER_PRESETS.map((p, i) => ({
      value: String(i),
      label: p.label,
      icon:  p.icon,
    })),
    null,
    (value) => {
      const { values } = MARKER_PRESETS[Number(value)]!;
      editor.rebuild(withMarker(index, (m) => ({ ...m, ...values })));
    },
    { placeholder: "— apply preset… —", oneShot: true },
  );

  return [
    compositeRow("Preset", preset),
    compositeRow(
      "Shape",
      createGlyphShapeEditor(marker.shape, (change) =>
        update((m) => withShape(m, change(m.shape))),
      ),
    ),
    compositeRow(
      "Stroke",
      createStrokeEditor(marker.stroke, (change) =>
        update((m) => ({ ...m, stroke: change(m.stroke) })),
      ),
    ),
    compositeRow(
      "Filling",
      createFillingEditor(marker.filling, (change) =>
        update((m) => ({ ...m, filling: change(m.filling) })),
      ),
    ),
    numberRow("Position %", marker.position, { step: 1 }, (position) =>
      merge({ position }),
    ),
    checkboxInput("Orient to tangent", marker.orientToTangent, (on) =>
      merge({ orientToTangent: on }),
    ),
    numberRow("Angle offset", marker.angleOffset, { step: 1 }, (angleOffset) =>
      merge({ angleOffset }),
    ),
    // With "Orient to tangent" the shift axes follow the curve too (see
    // render/marker.ts).
    numberRow("Shift X", marker.shiftX ?? 0, { step: 0.5 }, (shiftX) =>
      merge({ shiftX }),
    ),
    numberRow("Shift Y", marker.shiftY ?? 0, { step: 0.5 }, (shiftY) =>
      merge({ shiftY }),
    ),
  ];
}
