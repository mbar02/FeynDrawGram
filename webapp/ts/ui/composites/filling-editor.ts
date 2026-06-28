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
 * ========================================================================== */

import type { Filling, Pattern } from "../../generated/wasm/engine.js";
import type { CompositeEditor } from "./types.js";
import { createColorEditor } from "./color-editor.js";
import { createPatternEditor } from "./pattern-editor.js";
import {
  compositeContainer,
  compositeRow,
  selectInput,
} from "./controls.js";

type Kind = Filling["kind"];

function defaultPattern(): Pattern {
  // size/spacing chosen to read well across ALL kinds: for lines/crosshatch
  // `size` is the band thickness and `spacing` the gap (period = size+spacing);
  // for dots `size` is the diameter; for checkerboard `size` is the square side
  // (spacing unused). 0.5/6 gives clear hatching AND a tidy checker.
  return {
    kind: "lines",
    background: { r: 170, g: 170, b: 170, a: 1 },
    color: { r: 0, g: 0, b: 0, a: 1 },
    size: 0.5,
    spacing: 6,
    angle: -45,
  };
}

function defaultFor(kind: Kind): Filling {
  switch (kind) {
    case "none":
      return { kind: "none" };
    case "color":
      return { kind: "color", color: { r: 170, g: 170, b: 170, a: 1 } };
    case "pattern":
      return { kind: "pattern", pattern: defaultPattern() };
  }
}

export function createFillingEditor(
  initial: Filling,
): CompositeEditor<Filling> {
  const root = compositeContainer();
  let current: Filling = initial;
  let listener: ((v: Filling) => void) | null = null;

  const rebuild = (): void => {
    root.replaceChildren();

    const kindSel = selectInput<Kind>(
      [
        { value: "none", label: "None" },
        { value: "color", label: "Color" },
        { value: "pattern", label: "Pattern" },
      ],
      current.kind,
    );
    kindSel.addEventListener("change", () => {
      current = defaultFor(kindSel.value as Kind);
      rebuild();
      emit();
    });
    root.appendChild(compositeRow("Kind", kindSel));

    if (current.kind === "color") {
      const ce = createColorEditor(current.color);
      ce.onChange((c) => {
        current = { kind: "color", color: c };
        emit();
      });
      root.appendChild(compositeRow("Color", ce.element));
    } else if (current.kind === "pattern") {
      const pe = createPatternEditor(current.pattern);
      pe.onChange((p) => {
        current = { kind: "pattern", pattern: p };
        emit();
      });
      root.appendChild(pe.element);
    }
  };

  const emit = (): void => {
    if (listener) listener(current);
  };

  rebuild();

  return {
    element: root,
    getValue: () => current,
    setValue(v) {
      current = v;
      rebuild();
    },
    onChange(handler) {
      listener = handler;
    },
  };
}
