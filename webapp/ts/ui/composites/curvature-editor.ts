/* =============================================================================
 * ui/composites/curvature-editor.ts — Editor for the Curvature composite
 * -----------------------------------------------------------------------------
 * Curvature = { kind: "arc", sagitta }
 *           | { kind: "bezier", startTangent: Tangent, endTangent: Tangent }
 *
 * Arc: a single signed `sagitta` number (perpendicular bulge from the chord).
 * Bezier: two tangent vectors (angle in degrees + length).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Curvature, Tangent } from "../../generated/wasm/engine.js";
import { DEFAULT_CURVATURE } from "../../core/defaults.js";
import { CompositeEditor, toKind, type Change } from "./composite-editor.js";
import { numberRow, selectRow } from "./controls.js";

type Kind = Curvature["kind"];

const KIND_OPTIONS: ReadonlyArray<{ value: Kind; label: string }> = [
  { value: "arc", label: "Arc" },
  { value: "bezier", label: "Bezier" },
];

const DEFAULTS: Record<Kind, Curvature> = {
  arc:    DEFAULT_CURVATURE,
  bezier: {
    kind:         "bezier",
    startTangent: { angle: 0, length: 50 },
    endTangent:   { angle: 180, length: 50 },
  },
};

export function createCurvatureEditor(
  initial: Curvature,
  onChange: (change: Change<Curvature>) => void,
): HTMLElement {
  return new CompositeEditor(initial, onChange, (c, editor) => {
    const kind = selectRow("Kind", KIND_OPTIONS, c.kind, (k) =>
      editor.rebuild(toKind(k, () => DEFAULTS[k])),
    );
    if (c.kind === "arc") {
      return [
        kind,
        numberRow("Sagitta", c.sagitta, { step: 1 }, (sagitta) =>
          editor.merge({ sagitta }),
        ),
      ];
    }
    return [
      kind,
      ...tangentRows("Start", c.startTangent, editor.nested("startTangent")),
      ...tangentRows("End", c.endTangent, editor.nested("endTangent")),
    ];
  }).element;
}

function tangentRows(
  label: string,
  tangent: Tangent,
  onChange: (change: Change<Tangent>) => void,
): HTMLElement[] {
  const merge = (fields: Partial<Tangent>): void =>
    onChange((current) => ({ ...current, ...fields }));
  return [
    numberRow(`${label} angle`, tangent.angle, { step: 1 }, (angle) =>
      merge({ angle }),
    ),
    numberRow(
      `${label} length`,
      tangent.length,
      { min: 0, step: 1 },
      (length) => merge({ length }),
    ),
  ];
}
