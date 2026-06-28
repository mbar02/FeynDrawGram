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
 * ========================================================================== */

import type { GlyphShape } from "../../generated/wasm/engine.js";
import type { CompositeEditor } from "./types.js";
import { iconSelect } from "./icon-select.js";
import {
  compositeContainer,
  compositeRow,
  numberInput,
  readNumber,
} from "./controls.js";

/** Tag of the GlyphShape union; the `kind` discriminant string. */
type Kind = GlyphShape["kind"];

/** Variants that carry `width` / `height` (all except ellipse). */
const WH_KINDS = [
  "box",
  "cross",
  "otimes",
  "ocross",
  "odot",
  "boxcross",
  "arrow",
] as const;
type WhKind = (typeof WH_KINDS)[number];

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

/**
 * Returns a sensible default GlyphShape for the given `kind`, optionally
 * preserving dimensions from a previous value. We use the previous extents
 * (rx/ry → width/height by doubling, and vice versa by halving) so a kind
 * swap doesn't visually jump the size.
 */
function defaultFor(kind: Kind, prev?: GlyphShape): GlyphShape {
  // The arrow has a fixed, meaningful aspect ratio (an arrowhead), so it
  // always defaults to 12×8 pt rather than inheriting another shape's extents.
  if (kind === "arrow") return { kind: "arrow", width: 12, height: 8 };
  if (kind === "ellipse") {
    if (prev && prev.kind !== "ellipse") {
      return { kind: "ellipse", rx: prev.width / 2, ry: prev.height / 2 };
    }
    if (prev && prev.kind === "ellipse") return prev;
    return { kind: "ellipse", rx: 8, ry: 8 };
  }
  // width/height variant.
  if (prev && prev.kind === "ellipse") {
    return { kind, width: prev.rx * 2, height: prev.ry * 2 } as GlyphShape;
  }
  if (prev) {
    return { kind, width: prev.width, height: prev.height } as GlyphShape;
  }
  return { kind, width: 16, height: 16 } as GlyphShape;
}

export function createGlyphShapeEditor(
  initial: GlyphShape,
): CompositeEditor<GlyphShape> {
  const root = compositeContainer();
  let current: GlyphShape = initial;
  let listener: ((v: GlyphShape) => void) | null = null;

  const emit = (): void => {
    if (listener) listener(current);
  };

  const rebuild = (): void => {
    root.replaceChildren();

    const kindSel = iconSelect<Kind>(KIND_OPTIONS, current.kind, (v) => {
      current = defaultFor(v, current);
      rebuild();
      emit();
    });
    root.appendChild(compositeRow("Kind", kindSel.element));

    if (current.kind === "ellipse") {
      const rx = numberInput(current.rx, { min: 0, step: 0.5 });
      rx.addEventListener("change", () => {
        if (current.kind !== "ellipse") return;
        current = { ...current, rx: readNumber(rx, current.rx) };
        emit();
      });
      root.appendChild(compositeRow("rx", rx));

      const ry = numberInput(current.ry, { min: 0, step: 0.5 });
      ry.addEventListener("change", () => {
        if (current.kind !== "ellipse") return;
        current = { ...current, ry: readNumber(ry, current.ry) };
        emit();
      });
      root.appendChild(compositeRow("ry", ry));
      return;
    }

    // width/height variant. Narrowing-safe assertion via the const list.
    const wh = current as Extract<GlyphShape, { kind: WhKind }>;
    const w = numberInput(wh.width, { min: 0, step: 0.5 });
    w.addEventListener("change", () => {
      if (current.kind === "ellipse") return;
      current = { ...current, width: readNumber(w, current.width) };
      emit();
    });
    root.appendChild(compositeRow("Width", w));

    const h = numberInput(wh.height, { min: 0, step: 0.5 });
    h.addEventListener("change", () => {
      if (current.kind === "ellipse") return;
      current = { ...current, height: readNumber(h, current.height) };
      emit();
    });
    root.appendChild(compositeRow("Height", h));
  };

  rebuild();

  return {
    element: root,
    getValue: () => current,
    setValue: (v: GlyphShape) => {
      current = v;
      rebuild();
    },
    onChange: (cb: (v: GlyphShape) => void) => {
      listener = cb;
    },
  };
}
