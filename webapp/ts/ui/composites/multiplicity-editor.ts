/* =============================================================================
 * ui/composites/multiplicity-editor.ts — Editor for the Multiplicity composite
 * -----------------------------------------------------------------------------
 * Multiplicity = { kind: "single" } | { kind: "double", spacing }
 * ========================================================================== */

import type { Multiplicity } from "../../generated/wasm/engine.js";
import type { CompositeEditor } from "./types.js";
import {
  compositeContainer,
  compositeRow,
  numberInput,
  readNumber,
  selectInput,
} from "./controls.js";

type Kind = Multiplicity["kind"];

function defaultFor(kind: Kind): Multiplicity {
  return kind === "single"
    ? { kind: "single" }
    : { kind: "double", spacing: 4 };
}

export function createMultiplicityEditor(
  initial: Multiplicity,
): CompositeEditor<Multiplicity> {
  const root = compositeContainer();
  let current: Multiplicity = initial;
  let listener: ((v: Multiplicity) => void) | null = null;

  const emit = (): void => {
    if (listener) listener(current);
  };

  const rebuild = (): void => {
    root.replaceChildren();

    const kindSel = selectInput<Kind>(
      [
        { value: "single", label: "Single" },
        { value: "double", label: "Double" },
      ],
      current.kind,
    );
    kindSel.addEventListener("change", () => {
      current = defaultFor(kindSel.value as Kind);
      rebuild();
      emit();
    });
    root.appendChild(compositeRow("Kind", kindSel));

    if (current.kind === "double") {
      const sp = numberInput(current.spacing, { min: 0, step: 0.5 });
      sp.addEventListener("change", () => {
        if (current.kind !== "double") return;
        current = { kind: "double", spacing: readNumber(sp, current.spacing) };
        emit();
      });
      root.appendChild(compositeRow("Spacing", sp));
    }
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
