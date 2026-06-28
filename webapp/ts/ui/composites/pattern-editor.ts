/* =============================================================================
 * ui/composites/pattern-editor.ts — Editor for the Pattern composite
 * -----------------------------------------------------------------------------
 * Pattern = { kind: "checkerboard" | "dots" | "lines" | "crosshatch",
 *             background: Color, color: Color,
 *             size, spacing, angle }
 *
 * UI: select for kind, two color editors (background + foreground),
 * three number inputs (size, spacing, angle). Whole pattern is emitted on
 * every change.
 * ========================================================================== */

import type { Pattern, PatternKind } from "../../generated/wasm/engine.js";
import type { CompositeEditor } from "./types.js";
import { createColorEditor } from "./color-editor.js";
import {
  compositeContainer,
  compositeRow,
  numberInput,
  readNumber,
  selectInput,
} from "./controls.js";

export function createPatternEditor(
  initial: Pattern,
): CompositeEditor<Pattern> {
  const root = compositeContainer();
  let current: Pattern = initial;
  let listener: ((v: Pattern) => void) | null = null;

  const kindSel = selectInput<PatternKind>(
    [
      { value: "checkerboard", label: "Checkerboard" },
      { value: "dots", label: "Dots" },
      { value: "lines", label: "Lines" },
      { value: "crosshatch", label: "Crosshatch" },
    ],
    current.kind,
  );
  kindSel.addEventListener("change", () => {
    current = { ...current, kind: kindSel.value as PatternKind };
    emit();
  });
  root.appendChild(compositeRow("Kind", kindSel));

  const bg = createColorEditor(current.background);
  bg.onChange((c) => {
    current = { ...current, background: c };
    emit();
  });
  root.appendChild(compositeRow("Background", bg.element));

  const fg = createColorEditor(current.color);
  fg.onChange((c) => {
    current = { ...current, color: c };
    emit();
  });
  root.appendChild(compositeRow("Color", fg.element));

  const sizeIn = numberInput(current.size, { min: 0.1, step: 0.5 });
  sizeIn.addEventListener("change", () => {
    current = { ...current, size: readNumber(sizeIn, current.size) };
    emit();
  });
  root.appendChild(compositeRow("Size", sizeIn));

  const spacingIn = numberInput(current.spacing, { min: 0, step: 0.5 });
  spacingIn.addEventListener("change", () => {
    current = { ...current, spacing: readNumber(spacingIn, current.spacing) };
    emit();
  });
  root.appendChild(compositeRow("Spacing", spacingIn));

  const angleIn = numberInput(current.angle, { min: -360, max: 360, step: 1 });
  angleIn.addEventListener("change", () => {
    current = { ...current, angle: readNumber(angleIn, current.angle) };
    emit();
  });
  root.appendChild(compositeRow("Angle", angleIn));

  const emit = (): void => {
    if (listener) listener(current);
  };

  return {
    element: root,
    getValue: () => current,
    setValue(v) {
      current = v;
      kindSel.value = v.kind;
      bg.setValue(v.background);
      fg.setValue(v.color);
      sizeIn.value = String(v.size);
      spacingIn.value = String(v.spacing);
      angleIn.value = String(v.angle);
    },
    onChange(handler) {
      listener = handler;
    },
  };
}
