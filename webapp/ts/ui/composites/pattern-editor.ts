/* =============================================================================
 * ui/composites/pattern-editor.ts — Editor for the Pattern composite
 * -----------------------------------------------------------------------------
 * Pattern = { kind: "checkerboard" | "dots" | "lines" | "crosshatch",
 *             background: Color, color: Color,
 *             size, spacing, angle }
 *
 * UI: select for kind, two color editors (background + foreground),
 * three number inputs (size, spacing, angle).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Pattern, PatternKind } from "../../generated/wasm/engine.js";
import { createColorEditor } from "./color-editor.js";
import { CompositeEditor, toKind, type Change } from "./composite-editor.js";
import { compositeRow, numberRow, selectRow } from "./controls.js";

const KIND_OPTIONS: ReadonlyArray<{ value: PatternKind; label: string }> = [
  { value: "checkerboard", label: "Checkerboard" },
  { value: "dots", label: "Dots" },
  { value: "lines", label: "Lines" },
  { value: "crosshatch", label: "Crosshatch" },
];

export function createPatternEditor(
  initial: Pattern,
  onChange: (change: Change<Pattern>) => void,
): HTMLElement {
  return new CompositeEditor(initial, onChange, (p, editor) => [
    // Size and spacing mean different things per kind (band thickness, dot
    // diameter, square side), so switching kind resets them.
    selectRow("Kind", KIND_OPTIONS, p.kind, (kind) =>
      editor.rebuild(
        toKind(kind, (current) => ({
          ...current,
          kind,
          ...kindDefaults(kind),
        })),
      ),
    ),
    compositeRow(
      "Background",
      createColorEditor(p.background, editor.nested("background")),
    ),
    compositeRow("Color", createColorEditor(p.color, editor.nested("color"))),
    numberRow("Size", p.size, { min: 0.1, step: 0.5 }, (size) =>
      editor.merge({ size }),
    ),
    numberRow("Spacing", p.spacing, { min: 0, step: 0.5 }, (spacing) =>
      editor.merge({ spacing }),
    ),
    numberRow("Angle", p.angle, { min: -360, max: 360, step: 1 }, (angle) =>
      editor.merge({ angle }),
    ),
  ]).element;
}

/**
 * Sensible per-kind size/spacing (scene units). `size` is the band thickness
 * (lines/crosshatch), the dot diameter (dots), or the square side
 * (checkerboard); `spacing` is the gap. For checkerboard spacing == size so it
 * defaults to a solid checkerboard (the squares fill their cells).
 */
export function kindDefaults(
  kind: PatternKind,
): { size: number; spacing: number } {
  switch (kind) {
    case "checkerboard":
      return { size: 4, spacing: 4 };
    case "dots":
      return { size: 2, spacing: 4 };
    case "lines":
    case "crosshatch":
      return { size: 0.5, spacing: 4 };
  }
}
