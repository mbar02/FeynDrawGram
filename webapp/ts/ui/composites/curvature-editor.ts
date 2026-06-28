/* =============================================================================
 * ui/composites/curvature-editor.ts — Editor for the Curvature composite
 * -----------------------------------------------------------------------------
 * Curvature = { kind: "arc", sagitta }
 *           | { kind: "bezier", startTangent: Tangent, endTangent: Tangent }
 *
 * Arc: a single signed `sagitta` number (perpendicular bulge from the chord).
 * Bezier: two tangent vectors (angle in degrees + length).
 * ========================================================================== */

import type { Curvature, Tangent } from "../../generated/wasm/engine.js";
import type { CompositeEditor } from "./types.js";
import {
  compositeContainer,
  compositeRow,
  numberInput,
  readNumber,
  selectInput,
} from "./controls.js";

type Kind = Curvature["kind"];

function defaultTangent(angle: number): Tangent {
  return { angle, length: 50 };
}

function defaultFor(kind: Kind): Curvature {
  if (kind === "arc") return { kind: "arc", sagitta: 0 };
  return {
    kind: "bezier",
    startTangent: defaultTangent(0),
    endTangent: defaultTangent(180),
  };
}

export function createCurvatureEditor(
  initial: Curvature,
): CompositeEditor<Curvature> {
  const root = compositeContainer();
  let current: Curvature = initial;
  let listener: ((v: Curvature) => void) | null = null;

  const emit = (): void => {
    if (listener) listener(current);
  };

  const rebuild = (): void => {
    root.replaceChildren();

    const kindSel = selectInput<Kind>(
      [
        { value: "arc", label: "Arc" },
        { value: "bezier", label: "Bezier" },
      ],
      current.kind,
    );
    kindSel.addEventListener("change", () => {
      current = defaultFor(kindSel.value as Kind);
      rebuild();
      emit();
    });
    root.appendChild(compositeRow("Kind", kindSel));

    if (current.kind === "arc") {
      const sag = numberInput(current.sagitta, { step: 1 });
      sag.addEventListener("change", () => {
        if (current.kind !== "arc") return;
        current = { kind: "arc", sagitta: readNumber(sag, current.sagitta) };
        emit();
      });
      root.appendChild(compositeRow("Sagitta", sag));
      return;
    }

    // bezier
    const tangentEditor = (
      label: string,
      get: () => Tangent,
      set: (t: Tangent) => void,
    ): void => {
      const t = get();
      const angle = numberInput(t.angle, { step: 1 });
      const length = numberInput(t.length, { min: 0, step: 1 });
      angle.addEventListener("change", () => {
        set({ angle: readNumber(angle, get().angle), length: get().length });
        emit();
      });
      length.addEventListener("change", () => {
        set({ angle: get().angle, length: readNumber(length, get().length) });
        emit();
      });
      root.append(
        compositeRow(`${label} angle`, angle),
        compositeRow(`${label} length`, length),
      );
    };

    tangentEditor(
      "Start",
      () =>
        current.kind === "bezier" ? current.startTangent : defaultTangent(0),
      (t) => {
        if (current.kind !== "bezier") return;
        current = { ...current, startTangent: t };
      },
    );
    tangentEditor(
      "End",
      () =>
        current.kind === "bezier" ? current.endTangent : defaultTangent(180),
      (t) => {
        if (current.kind !== "bezier") return;
        current = { ...current, endTangent: t };
      },
    );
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
