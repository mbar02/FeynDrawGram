/* =============================================================================
 * ui/composites/line-type-editor.ts — Editor for the LineType composite
 * -----------------------------------------------------------------------------
 * LineType = { kind: "straight" }
 *          | { kind: "wavy", amplitude, phaseStart, phaseEnd, wavelength }
 *          | { kind: "springy", amplitudeX, amplitudeY,
 *                               phaseStart, phaseEnd, wavelength }
 *
 * UI: select for kind, then the params for that variant.
 * ========================================================================== */

import type { LineType } from "../../generated/wasm/engine.js";
import type { CompositeEditor } from "./types.js";
import {
  compositeContainer,
  compositeRow,
  numberInput,
  readNumber,
  selectInput,
} from "./controls.js";

type Kind = LineType["kind"];

function defaultFor(kind: Kind): LineType {
  switch (kind) {
    case "straight":
      return { kind: "straight" };
    case "wavy":
      return {
        kind: "wavy",
        amplitude: 8,
        phaseStart: 0,
        phaseEnd: 0,
        wavelength: 20,
      };
    case "springy":
      return {
        kind: "springy",
        amplitudeX: 10,
        amplitudeY: 10,
        phaseStart: 0,
        phaseEnd: 0,
        wavelength: 16,
      };
  }
}

export function createLineTypeEditor(
  initial: LineType,
): CompositeEditor<LineType> {
  const root = compositeContainer();
  let current: LineType = initial;
  let listener: ((v: LineType) => void) | null = null;

  const emit = (): void => {
    if (listener) listener(current);
  };

  const rebuild = (): void => {
    root.replaceChildren();

    const kindSel = selectInput<Kind>(
      [
        { value: "straight", label: "Straight" },
        { value: "wavy", label: "Wavy" },
        { value: "springy", label: "Springy" },
      ],
      current.kind,
    );
    kindSel.addEventListener("change", () => {
      current = defaultFor(kindSel.value as Kind);
      rebuild();
      emit();
    });
    root.appendChild(compositeRow("Kind", kindSel));

    if (current.kind === "straight") return;

    if (current.kind === "wavy") {
      const w = current;
      const amp = numberInput(w.amplitude, { min: 0, step: 0.5 });
      const ps = numberInput(w.phaseStart, { step: 0.1 });
      const pe = numberInput(w.phaseEnd, { step: 0.1 });
      const wl = numberInput(w.wavelength, { min: 0.1, step: 0.5 });
      amp.addEventListener("change", () => {
        if (current.kind !== "wavy") return;
        current = { ...current, amplitude: readNumber(amp, current.amplitude) };
        emit();
      });
      ps.addEventListener("change", () => {
        if (current.kind !== "wavy") return;
        current = { ...current, phaseStart: readNumber(ps, current.phaseStart) };
        emit();
      });
      pe.addEventListener("change", () => {
        if (current.kind !== "wavy") return;
        current = { ...current, phaseEnd: readNumber(pe, current.phaseEnd) };
        emit();
      });
      wl.addEventListener("change", () => {
        if (current.kind !== "wavy") return;
        current = { ...current, wavelength: readNumber(wl, current.wavelength) };
        emit();
      });
      root.append(
        compositeRow("Amplitude", amp),
        compositeRow("Phase start", ps),
        compositeRow("Phase end", pe),
        compositeRow("Wavelength", wl),
      );
      return;
    }

    // springy
    const s = current;
    const ax = numberInput(s.amplitudeX, { min: 0, step: 0.5 });
    const ay = numberInput(s.amplitudeY, { min: 0, step: 0.5 });
    const ps = numberInput(s.phaseStart, { step: 0.1 });
    const pe = numberInput(s.phaseEnd, { step: 0.1 });
    const wl = numberInput(s.wavelength, { min: 0.1, step: 0.5 });
    ax.addEventListener("change", () => {
      if (current.kind !== "springy") return;
      current = { ...current, amplitudeX: readNumber(ax, current.amplitudeX) };
      emit();
    });
    ay.addEventListener("change", () => {
      if (current.kind !== "springy") return;
      current = { ...current, amplitudeY: readNumber(ay, current.amplitudeY) };
      emit();
    });
    ps.addEventListener("change", () => {
      if (current.kind !== "springy") return;
      current = { ...current, phaseStart: readNumber(ps, current.phaseStart) };
      emit();
    });
    pe.addEventListener("change", () => {
      if (current.kind !== "springy") return;
      current = { ...current, phaseEnd: readNumber(pe, current.phaseEnd) };
      emit();
    });
    wl.addEventListener("change", () => {
      if (current.kind !== "springy") return;
      current = { ...current, wavelength: readNumber(wl, current.wavelength) };
      emit();
    });
    root.append(
      compositeRow("Amplitude X", ax),
      compositeRow("Amplitude Y", ay),
      compositeRow("Phase start", ps),
      compositeRow("Phase end", pe),
      compositeRow("Wavelength", wl),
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
