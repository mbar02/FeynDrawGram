/* =============================================================================
 * ui/composites/stroke-editor.ts — Editor for the Stroke composite
 * -----------------------------------------------------------------------------
 * Stroke = { kind: "none" } | { kind: "line", width, style, color }
 * StrokeStyle = solid | dashed(length) | dotted(length) | dashDot(length)
 *
 * UI: top select picks the Stroke kind. When `line`, show width + style + a
 * length input (when the style requires one) + a ColorEditor.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type {
  LineCap,
  Stroke,
  StrokeStyle,
} from "../../generated/wasm/engine.js";
import { DEFAULT_DASH_LENGTH, DEFAULT_STROKE } from "../../core/defaults.js";
import { createColorEditor } from "./color-editor.js";
import { CompositeEditor, toKind, type Change } from "./composite-editor.js";
import { compositeRow, numberRow, selectRow } from "./controls.js";

type StrokeKind = Stroke["kind"];
type StyleKind = StrokeStyle["kind"];

const KIND_OPTIONS: ReadonlyArray<{ value: StrokeKind; label: string }> = [
  { value: "none", label: "None" },
  { value: "line", label: "Line" },
];

const CAP_OPTIONS: ReadonlyArray<{ value: LineCap; label: string }> = [
  { value: "round", label: "Round" },
  { value: "square", label: "Square (wide)" },
  { value: "butt", label: "Flat (short)" },
];

const STYLE_OPTIONS: ReadonlyArray<{ value: StyleKind; label: string }> = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
  { value: "dashDot", label: "Dash-dot" },
];

function defaultStyle(kind: StyleKind): StrokeStyle {
  return kind === "solid" ? { kind } : { kind, length: DEFAULT_DASH_LENGTH };
}

/** The change of a stroke that changes its style. */
function withStyle(change: Change<StrokeStyle>): Change<Stroke> {
  return (stroke) =>
    stroke.kind === "none"
      ? stroke
      : { ...stroke, style: change(stroke.style) };
}

export function createStrokeEditor(
  initial: Stroke,
  onChange: (change: Change<Stroke>) => void,
): HTMLElement {
  return new CompositeEditor(initial, onChange, (s, editor) => {
    const kind = selectRow("Kind", KIND_OPTIONS, s.kind, (k) =>
      editor.rebuild(
        toKind(k, () => (k === "none" ? { kind: "none" } : DEFAULT_STROKE)),
      ),
    );
    if (s.kind === "none") return [kind];

    const { style } = s;
    const rows = [
      kind,
      numberRow("Width", s.width, { min: 0, step: 0.5 }, (width) =>
        editor.merge({ width }),
      ),
      selectRow("Cap", CAP_OPTIONS, s.cap ?? "round", (cap) =>
        editor.merge({ cap }),
      ),
      selectRow("Style", STYLE_OPTIONS, style.kind, (k) =>
        editor.rebuild(withStyle(toKind(k, () => defaultStyle(k)))),
      ),
    ];
    if (style.kind !== "solid") {
      rows.push(
        numberRow("Length", style.length, { min: 0.1, step: 0.5 }, (length) =>
          editor.update(
            withStyle((own) =>
              own.kind === "solid" ? own : { ...own, length },
            ),
          ),
        ),
      );
    }
    rows.push(
      compositeRow("Color", createColorEditor(s.color, editor.nested("color"))),
    );
    return rows;
  }).element;
}
