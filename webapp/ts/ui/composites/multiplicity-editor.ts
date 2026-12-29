/* =============================================================================
 * ui/composites/multiplicity-editor.ts — Editor for the Multiplicity composite
 * -----------------------------------------------------------------------------
 * Multiplicity = { kind: "single" } | { kind: "double", spacing }
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Multiplicity } from "../../generated/wasm/engine.js";
import { DEFAULT_DOUBLE, DEFAULT_MULTIPLICITY } from "../../core/defaults.js";
import { CompositeEditor, toKind, type Change } from "./composite-editor.js";
import { numberRow, selectRow } from "./controls.js";

type Kind = Multiplicity["kind"];

const KIND_OPTIONS: ReadonlyArray<{ value: Kind; label: string }> = [
  { value: "single", label: "Single" },
  { value: "double", label: "Double" },
];

const DEFAULTS: Record<Kind, Multiplicity> = {
  single: DEFAULT_MULTIPLICITY,
  double: DEFAULT_DOUBLE,
};

export function createMultiplicityEditor(
  initial: Multiplicity,
  onChange: (change: Change<Multiplicity>) => void,
): HTMLElement {
  return new CompositeEditor(initial, onChange, (m, editor) => {
    const kind = selectRow("Kind", KIND_OPTIONS, m.kind, (k) =>
      editor.rebuild(toKind(k, () => DEFAULTS[k])),
    );
    if (m.kind === "single") return [kind];
    return [
      kind,
      numberRow("Spacing", m.spacing, { min: 0, step: 0.5 }, (spacing) =>
        editor.merge({ spacing }),
      ),
    ];
  }).element;
}
