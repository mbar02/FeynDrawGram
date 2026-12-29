/* =============================================================================
 * ui/composites/line-type-editor.ts — Editor for the LineType composite
 * -----------------------------------------------------------------------------
 * LineType = { kind: "straight" }
 *          | { kind: "wavy", amplitude, phaseStart, phaseEnd, wavelength }
 *          | { kind: "springy", amplitudeX, amplitudeY,
 *                               phaseStart, phaseEnd, wavelength }
 *
 * UI: select for kind, then the params for that variant.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { LineType } from "../../generated/wasm/engine.js";
import {
  DEFAULT_LINE_TYPE,
  DEFAULT_SPRINGY,
  DEFAULT_WAVY,
} from "../../core/defaults.js";
import { CompositeEditor, toKind, type Change } from "./composite-editor.js";
import { compositeRow, numberRow } from "./controls.js";
import { iconSelect } from "./icon-select.js";

type Kind = LineType["kind"];

const KIND_OPTIONS: ReadonlyArray<{
  value: Kind;
  label: string;
  icon: string;
}> = [
  { value: "straight", label: "Straight", icon: "line-simple" },
  { value: "wavy", label: "Wavy", icon: "line-photon" },
  { value: "springy", label: "Springy", icon: "line-gluon" },
];

/** The neutral look of each kind, used when switching to it. */
const DEFAULTS: Record<Kind, LineType> = {
  straight: DEFAULT_LINE_TYPE,
  wavy:     DEFAULT_WAVY,
  springy:  DEFAULT_SPRINGY,
};

const AMPLITUDE = { min: 0, step: 0.5 };
const PHASE = { step: 0.1 };
const WAVELENGTH = { min: 0.1, step: 0.5 };

export function createLineTypeEditor(
  initial: LineType,
  onChange: (change: Change<LineType>) => void,
): HTMLElement {
  return new CompositeEditor(initial, onChange, (lt, editor) => {
    const kind = compositeRow(
      "Kind",
      iconSelect<Kind>(KIND_OPTIONS, lt.kind, (k) =>
        editor.rebuild(toKind(k, () => DEFAULTS[k])),
      ),
    );
    if (lt.kind === "straight") return [kind];

    const amplitudes =
      lt.kind === "wavy"
        ? [
            numberRow("Amplitude", lt.amplitude, AMPLITUDE, (amplitude) =>
              editor.merge({ amplitude }),
            ),
          ]
        : [
            numberRow("Amplitude X", lt.amplitudeX, AMPLITUDE, (amplitudeX) =>
              editor.merge({ amplitudeX }),
            ),
            numberRow("Amplitude Y", lt.amplitudeY, AMPLITUDE, (amplitudeY) =>
              editor.merge({ amplitudeY }),
            ),
          ];
    return [
      kind,
      ...amplitudes,
      numberRow("Phase start", lt.phaseStart, PHASE, (phaseStart) =>
        editor.merge({ phaseStart }),
      ),
      numberRow("Phase end", lt.phaseEnd, PHASE, (phaseEnd) =>
        editor.merge({ phaseEnd }),
      ),
      numberRow("Wavelength", lt.wavelength, WAVELENGTH, (wavelength) =>
        editor.merge({ wavelength }),
      ),
    ];
  }).element;
}
