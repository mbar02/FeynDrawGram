/* =============================================================================
 * ui/theme.ts — Theme controller (light / dark / system)
 * -----------------------------------------------------------------------------
 * Applies the chosen theme by setting `data-theme` on the <html> element; the
 * actual colors live in css/tokens.css. The "system" mode follows the OS via
 * the prefers-color-scheme media query, handled entirely in CSS.
 *
 * The preference survives reloads (see StoredChoice).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { ThemeMode } from "../types.js";
import { StoredChoice } from "./stored-choice.js";

export class ThemeController extends StoredChoice<ThemeMode> {
  constructor(root: HTMLElement = document.documentElement) {
    super("fdg.theme", ["light", "dark", "system"], "system");
    const apply = (mode: ThemeMode): void =>
      root.setAttribute("data-theme", mode);
    apply(this.current);
    this.onChange(apply);
  }
}
