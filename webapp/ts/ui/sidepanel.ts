/* =============================================================================
 * ui/sidepanel.ts — Side panel (properties + layers)
 * -----------------------------------------------------------------------------
 * For now it handles:
 *   - showing/hiding the overlay panel (data-panel-open on the shell);
 *   - collapsing the sections (headers with data-section-toggle).
 * Populating properties and layers will come with the data engine.
 * ========================================================================== */

export class SidePanel {
  constructor(
    private readonly app: HTMLElement,
    private readonly panel: HTMLElement,
    private readonly toggleButton: HTMLButtonElement,
  ) {
    this.toggleButton.addEventListener("click", this.toggle);

    // Collapse/expand individual panel sections.
    this.panel.addEventListener("click", this.handleSectionToggle);

    // Show this menu by default
    this.app.dataset.panelOpen = String(true);
  }

  /** True if the panel is open. */
  get isOpen(): boolean {
    return this.app.dataset.panelOpen === "true";
  }

  /** Opens or closes the panel. */
  toggle = (): void => {
    const next = !this.isOpen;
    this.app.dataset.panelOpen = String(next);
    this.toggleButton.setAttribute("aria-pressed", String(next));
  };

  /** Collapses/expands a section by clicking its header. */
  private handleSectionToggle = (ev: MouseEvent): void => {
    const header = (ev.target as HTMLElement).closest<HTMLElement>(
      "[data-section-toggle]",
    );
    if (!header) return;
    const section = header.parentElement;
    const body = section?.querySelector<HTMLElement>(
      ".fdg-panel-section__body",
    );
    if (!body) return;
    const collapsed = body.hidden;
    body.hidden = !collapsed;
  };
}
