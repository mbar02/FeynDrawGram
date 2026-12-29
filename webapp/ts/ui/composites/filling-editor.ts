/* =============================================================================
 * ui/composites/filling-editor.ts — Editor for the Filling composite
 * -----------------------------------------------------------------------------
 * Filling = { kind: "none" }
 *         | { kind: "color", color: Color }
 *         | { kind: "pattern", pattern: Pattern }
 *
 * UI: select for kind, then a child editor (ColorEditor or PatternEditor) for
 * the data of that variant. Switching kind seeds a sensible default of the
 * new variant.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Filling } from "../../generated/wasm/engine.js";
import { rgba } from "../../core/color.js";
import { BLACK, DEFAULT_FILLING } from "../../core/defaults.js";
import { createColorEditor } from "./color-editor.js";
import { CompositeEditor, toKind, type Change } from "./composite-editor.js";
import { compositeRow, selectRow } from "./controls.js";
import { createPatternEditor, kindDefaults } from "./pattern-editor.js";

type Kind = Filling["kind"];

const KIND_OPTIONS: ReadonlyArray<{ value: Kind; label: string }> = [
  { value: "none", label: "None" },
  { value: "color", label: "Color" },
  { value: "pattern", label: "Pattern" },
];

const GREY = rgba(170, 170, 170);

/** What each kind starts from when switching to it. */
const DEFAULTS: Record<Kind, Filling> = {
  none:    DEFAULT_FILLING,
  color:   { kind: "color", color: GREY },
  pattern: {
    kind:    "pattern",
    pattern: {
      kind:       "lines",
      background: GREY,
      color:      BLACK,
      ...kindDefaults("lines"),
      angle:      -45,
    },
  },
};

export function createFillingEditor(
  initial: Filling,
  onChange: (change: Change<Filling>) => void,
): HTMLElement {
  return new CompositeEditor(initial, onChange, (f, editor) => {
    const kind = selectRow("Kind", KIND_OPTIONS, f.kind, (k) =>
      editor.rebuild(toKind(k, () => DEFAULTS[k])),
    );
    switch (f.kind) {
      case "none":
        return [kind];
      case "color":
        return [
          kind,
          compositeRow(
            "Color",
            createColorEditor(f.color, editor.nested("color")),
          ),
        ];
      case "pattern":
        return [
          kind,
          createPatternEditor(f.pattern, editor.nested("pattern")),
        ];
    }
  }).element;
}
