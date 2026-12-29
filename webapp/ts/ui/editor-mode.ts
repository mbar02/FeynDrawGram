/* =============================================================================
 * ui/editor-mode.ts — Editor mode (quick / advanced) and its switch
 * -----------------------------------------------------------------------------
 *   quick     the side panel offers the presets; the single properties of an
 *             object open with a double click on it. New labels use MathJax.
 *   advanced  every property and view option is always in the side panel.
 *
 * The mode changes the interface only, never the document. Each component reads
 * the mode it is given; this module owns the value and the toolbar switch
 * (static markup in index.template.html).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { TextMode } from "../generated/wasm/engine.js";
import type { EditorMode } from "../types.js";
import { StoredChoice } from "./stored-choice.js";

export class EditorModeController extends StoredChoice<EditorMode> {
  constructor(switchRoot: HTMLElement) {
    super("fdg.mode", ["quick", "advanced"], "quick");

    const buttons =
      switchRoot.querySelectorAll<HTMLButtonElement>("[data-mode]");
    const sync = (): void => {
      for (const button of buttons) {
        const pressed = button.dataset.mode === this.current;
        button.setAttribute("aria-pressed", String(pressed));
      }
    };
    for (const button of buttons) {
      button.addEventListener("click", () =>
        this.set(button.dataset.mode as EditorMode),
      );
    }
    sync();
    this.onChange(sync);
  }

  /** The text mode a new label starts with. */
  get newTextMode(): TextMode {
    return this.current === "quick" ? "mathJax" : "sourceCode";
  }
}
