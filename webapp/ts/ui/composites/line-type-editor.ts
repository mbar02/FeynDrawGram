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
  DEFAULT_LINE_TYPE,
  DEFAULT_SPRINGY,
  DEFAULT_WAVY,
} from "../../core/defaults.js";
import { iconSelect } from "./icon-select.js";
import {
  compositeContainer,
  compositeRow,
  numberInput,
  readNumber,
} from "./controls.js";

type Kind = LineType["kind"];

/** Kind options with the matching preset icon (shown in the dropdown). */
const KIND_OPTIONS: ReadonlyArray<{
  value: Kind;
  label: string;
  icon: string;
}> = [
  { value: "straight", label: "Straight", icon: "line-simple" },
  { value: "wavy", label: "Wavy", icon: "line-photon" },
  { value: "springy", label: "Springy", icon: "line-gluon" },
];

/** The neutral look for a kind (shared defaults), as a fresh copy so the
 *  editor never mutates the shared constant when the user tweaks a field. */
function defaultFor(kind: Kind): LineType {
  switch (kind) {
    case "straight":
      return { ...DEFAULT_LINE_TYPE };
    case "wavy":
      return { ...DEFAULT_WAVY };
    case "springy":
      return { ...DEFAULT_SPRINGY };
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

    const kindSel = iconSelect<Kind>(KIND_OPTIONS, current.kind, (v) => {
      current = defaultFor(v);
      rebuild();
      emit();
    });
    root.appendChild(compositeRow("Kind", kindSel.element));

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
        current = {
          ...current,
          phaseStart: readNumber(ps, current.phaseStart),
        };
        emit();
      });
      pe.addEventListener("change", () => {
        if (current.kind !== "wavy") return;
        current = { ...current, phaseEnd: readNumber(pe, current.phaseEnd) };
        emit();
      });
      wl.addEventListener("change", () => {
        if (current.kind !== "wavy") return;
        current = {
          ...current,
          wavelength: readNumber(wl, current.wavelength),
        };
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
