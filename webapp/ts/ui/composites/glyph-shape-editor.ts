/* =============================================================================
 * ui/composites/glyph-shape-editor.ts — Editor for the GlyphShape composite
 * -----------------------------------------------------------------------------
 * GlyphShape is a tagged union whose dimension fields differ per variant:
 *   { kind: "ellipse",  rx,  ry }
 *   { kind: "box"|"cross"|"otimes"|"ocross"|"boxcross"|"arrow",
 *                       width, height }
 *
 * The editor lays a "Kind" selector on top, then 1-2 dimension rows under it
 * whose labels swap with the chosen variant. Switching variants preserves
 * the previous dimensions when possible (ellipse rx/ry ↔ width/height of
 * the others) so the user doesn't lose the size they had set.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { GlyphShape } from "../../generated/wasm/engine.js";
import { ARROW_SHAPE, ODOT_DOT_RADIUS } from "../../core/defaults.js";
import { CompositeEditor, toKind, type Change } from "./composite-editor.js";
import { compositeRow, numberRow } from "./controls.js";
import { iconSelect } from "./icon-select.js";

/** Tag of the GlyphShape union; the `kind` discriminant string. */
type Kind = GlyphShape["kind"];

const KIND_OPTIONS: ReadonlyArray<{
  value: Kind;
  label: string;
  icon: string;
}> = [
  { value: "ellipse", label: "Ellipse", icon: "node-small-dot" },
  { value: "box", label: "Box", icon: "node-box" },
  { value: "cross", label: "Cross", icon: "node-cross" },
  { value: "otimes", label: "Circle ×", icon: "node-otimes" },
  { value: "ocross", label: "Circle +", icon: "node-oplus" },
  { value: "odot", label: "Circle dot", icon: "node-odot" },
  { value: "boxcross", label: "Box ×", icon: "node-box-x" },
  { value: "arrow", label: "Arrow", icon: "node-arrow" },
];

const LENGTH = { min: 0, step: 0.5 };

/** `shape` turned into another kind with the same extents. Only the arrow has
 *  its own: an arrowhead's proportions are part of its look. */
function convertedTo(kind: Kind, shape: GlyphShape): GlyphShape {
  if (kind === "arrow") return ARROW_SHAPE;
  const { width, height } =
    shape.kind === "ellipse"
      ? { width: 2 * shape.rx, height: 2 * shape.ry }
      : shape;
  switch (kind) {
    case "ellipse":
      return { kind, rx: width / 2, ry: height / 2 };
    case "odot":
      return { kind, width, height, dotRadius: ODOT_DOT_RADIUS };
    default:
      return { kind, width, height };
  }
}

export function createGlyphShapeEditor(
  initial: GlyphShape,
  onChange: (change: Change<GlyphShape>) => void,
): HTMLElement {
  return new CompositeEditor(initial, onChange, (shape, editor) => {
    const kind = compositeRow(
      "Kind",
      iconSelect<Kind>(KIND_OPTIONS, shape.kind, (k) =>
        editor.rebuild(toKind(k, (current) => convertedTo(k, current))),
      ),
    );
    if (shape.kind === "ellipse") {
      return [
        kind,
        numberRow("rx", shape.rx, LENGTH, (rx) => editor.merge({ rx })),
        numberRow("ry", shape.ry, LENGTH, (ry) => editor.merge({ ry })),
      ];
    }
    const rows = [
      kind,
      numberRow("Width", shape.width, LENGTH, (width) =>
        editor.merge({ width }),
      ),
      numberRow("Height", shape.height, LENGTH, (height) =>
        editor.merge({ height }),
      ),
    ];
    if (shape.kind === "odot") {
      rows.push(
        numberRow(
          "Dot radius",
          shape.dotRadius ?? ODOT_DOT_RADIUS,
          LENGTH,
          (dotRadius) => editor.merge({ dotRadius }),
        ),
      );
    }
    return rows;
  }).element;
}
