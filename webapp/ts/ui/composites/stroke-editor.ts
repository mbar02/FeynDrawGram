/* =============================================================================
 * ui/composites/stroke-editor.ts — Editor for the Stroke composite
 * -----------------------------------------------------------------------------
 * Stroke = { kind: "none" } | { kind: "line", width, style, color }
 * StrokeStyle = solid | dashed(length) | dotted(length) | dashDot(length)
 *
 * UI: top select picks the Stroke kind. When `line`, show width + style + a
 * length input (when the style requires one) + a ColorEditor.
 *
 * Behavior: any sub-control change rebuilds the FULL Stroke value and fires
 * onChange, so the panel's applyProperty sends a single-field patch holding
 * the entire stroke — which the engine merges in one shot.
 * ========================================================================== */

import type {
  LineCap,
  Stroke,
  StrokeStyle,
} from "../../generated/wasm/engine.js";
import type { CompositeEditor } from "./types.js";
import { createColorEditor } from "./color-editor.js";
import {
  checkboxInput,
  compositeContainer,
  compositeRow,
  numberInput,
  readNumber,
  selectInput,
} from "./controls.js";

type StrokeKind = "none" | "line";
type StyleKind = StrokeStyle["kind"];

/** Default Stroke used when the user first flips to "line". */
function defaultLine(): Stroke {
  return {
    kind: "line",
    width: 2,
    style: { kind: "solid" },
    color: { r: 34, g: 34, b: 34, a: 1 },
    cap: "round",
  };
}

/** Default StrokeStyle when switching kind among the four variants. */
function defaultStyle(kind: StyleKind): StrokeStyle {
  if (kind === "solid") return { kind: "solid" };
  return { kind, length: 6 };
}

export function createStrokeEditor(initial: Stroke): CompositeEditor<Stroke> {
  const root = compositeContainer();

  let current: Stroke = initial;
  let listener: ((v: Stroke) => void) | null = null;

  /** Rebuilds the inner controls based on `current` and wires their events. */
  const rebuild = (): void => {
    root.replaceChildren();

    // 1. Kind: none | line
    const kindSel = selectInput<StrokeKind>(
      [
        { value: "none", label: "None" },
        { value: "line", label: "Line" },
      ],
      current.kind,
    );
    root.appendChild(compositeRow("Kind", kindSel));
    kindSel.addEventListener("change", () => {
      const k = kindSel.value as StrokeKind;
      current = k === "none" ? { kind: "none" } : defaultLine();
      rebuild();
      emit();
    });

    if (current.kind === "none") return;

    // 2. Width
    const widthIn = numberInput(current.width, { min: 0, step: 0.5 });
    root.appendChild(compositeRow("Width", widthIn));
    widthIn.addEventListener("change", () => {
      if (current.kind !== "line") return;
      current = { ...current, width: readNumber(widthIn, current.width) };
      emit();
    });

    // 2b. End cap: round (default) / square (wide) / flat (short).
    const capSel = selectInput<LineCap>(
      [
        { value: "round", label: "Round" },
        { value: "square", label: "Square (wide)" },
        { value: "butt", label: "Flat (short)" },
      ],
      current.cap ?? "round",
    );
    root.appendChild(compositeRow("Cap", capSel));
    capSel.addEventListener("change", () => {
      if (current.kind !== "line") return;
      current = { ...current, cap: capSel.value as LineCap };
      emit();
    });

    // 3. Style kind (with optional length)
    const styleSel = selectInput<StyleKind>(
      [
        { value: "solid", label: "Solid" },
        { value: "dashed", label: "Dashed" },
        { value: "dotted", label: "Dotted" },
        { value: "dashDot", label: "Dash-dot" },
      ],
      current.style.kind,
    );
    root.appendChild(compositeRow("Style", styleSel));
    styleSel.addEventListener("change", () => {
      if (current.kind !== "line") return;
      const sk = styleSel.value as StyleKind;
      current = { ...current, style: defaultStyle(sk) };
      rebuild();
      emit();
    });

    if (current.style.kind !== "solid") {
      const lengthIn = numberInput(current.style.length, {
        min: 0.1,
        step: 0.5,
      });
      root.appendChild(compositeRow("Length", lengthIn));
      lengthIn.addEventListener("change", () => {
        if (current.kind !== "line" || current.style.kind === "solid") return;
        current = {
          ...current,
          style: {
            kind: current.style.kind,
            length: readNumber(lengthIn, current.style.length),
          },
        };
        emit();
      });
    }

    // 4. Color (RGBA)
    const color = createColorEditor(current.color);
    color.onChange((c) => {
      if (current.kind !== "line") return;
      current = { ...current, color: c };
      emit();
    });
    root.appendChild(compositeRow("Color", color.element));
  };

  const emit = (): void => {
    if (listener) listener(current);
  };

  rebuild();
  // Silence the unused-import warning until the day we add it back.
  void checkboxInput;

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
