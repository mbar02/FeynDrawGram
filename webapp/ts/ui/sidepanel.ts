/* =============================================================================
 * ui/sidepanel.ts — Side panel (properties + layers)
 * -----------------------------------------------------------------------------
 * Shows/hides the overlay panel (data-panel-open on the shell). Its sections are
 * managed by SidePanelLayout.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

export class SidePanel {
  constructor(
    private readonly app: HTMLElement,
    private readonly toggleButton: HTMLButtonElement,
  ) {
    this.toggleButton.addEventListener("click", this.toggle);

    // Shown by default
    this.setOpen(true);
  }

  /** True if the panel is open. */
  get isOpen(): boolean {
    return this.app.dataset.panelOpen === "true";
  }

  /** Opens or closes the panel. */
  toggle = (): void => this.setOpen(!this.isOpen);

  setOpen(open: boolean): void {
    this.app.dataset.panelOpen = String(open);
    this.toggleButton.setAttribute("aria-pressed", String(open));
  }
}
