/* =============================================================================
 * ui/sidepanel-splitter.ts — Vertical resizer between two adjacent sections
 * -----------------------------------------------------------------------------
 * One splitter handle sits between two stacked sections inside the right
 * sidebar; the user grabs the handle and the two sections grow / shrink to
 * fit. We pin the TOP section to an explicit pixel height as the bar moves;
 * the bottom section flexes to take the rest. A minimum of MIN_HEIGHT_PX
 * stops either section from collapsing to nothing.
 *
 * The sidebar now has THREE sections (View Options, Properties, Layers) so
 * there are TWO handles. Each handle is owned by its own SidepanelSplitter
 * instance — every instance only knows about the section directly above it
 * and the one directly below; "the rest of the layout" emerges naturally
 * because the bottom section of one splitter is the top section of the next.
 *
 * The constructor accepts an optional `initialFraction` (0..1) so the
 * default split for each pair can be chosen. The fraction is computed
 * against the available height ABOVE the handle (parent height minus
 * handle height), which matches what the user sees as "the size of the
 * top section relative to the visible column".
 *
 * Persistence: NONE. Reload starts back at the configured default — by
 * explicit user choice. If we ever want to persist, do it here via
 * localStorage.
 *
 * Keyboard a11y: arrow up/down on the focused splitter nudges the split
 * by 16px. Home / End snap to the safe extremes.
 * ========================================================================== */

const MIN_HEIGHT_PX = 60;
/** How much an arrow-key press moves the split. */
const KEY_STEP_PX = 16;

export class SidepanelSplitter {
  constructor(
    private readonly splitter: HTMLElement,
    private readonly topSection: HTMLElement,
    private readonly bottomSection: HTMLElement,
    /**
     * Fraction of the available height (parent - this handle's height) the
     * top section should occupy on first paint. Default 0.5. The fraction
     * is clamped to honor MIN_HEIGHT_PX on both sides.
     */
    private readonly initialFraction: number = 0.5,
  ) {
    // Initialize the bottom section ONCE to "take the rest" via flex.
    // Subsequent drags on THIS splitter only modify the TOP — the bottom is
    // left alone, so a downstream splitter (one whose `top` is OUR `bottom`)
    // can pin our bottom to its own explicit height without us stomping
    // back over it on every drag. When the chain of splitters is
    // bottom-to-top correctly ordered, only the very last section in the
    // sidebar keeps `flex: 1 1 0` and absorbs leftover space.
    this.bottomSection.style.flex = "1 1 0";

    // Lay the two sections out at the requested split, computed against the
    // total available height MINUS the splitter's own height. Done lazily on
    // first paint so we read sensible measurements.
    queueMicrotask(() => this.resetSplit());

    this.splitter.addEventListener("pointerdown", this.handlePointerDown);
    this.splitter.addEventListener("keydown", this.handleKey);
  }

  /** Sets the two sections to the requested fraction of the available height. */
  private resetSplit(): void {
    const total = this.availableHeight();
    const target = Math.max(
      MIN_HEIGHT_PX,
      Math.round(total * this.initialFraction),
    );
    this.setTopHeight(target);
  }

  /** Height available to the two sections (sidebar minus splitter height). */
  private availableHeight(): number {
    const parent = this.splitter.parentElement;
    if (!parent) return 0;
    return parent.clientHeight - this.splitter.offsetHeight;
  }

  /**
   * Sets the top section's pixel height. Bottom is left untouched on
   * purpose — see the constructor for the multi-splitter coordination
   * model.
   */
  private setTopHeight(px: number): void {
    const total = this.availableHeight();
    const clamped = Math.min(
      Math.max(MIN_HEIGHT_PX, px),
      Math.max(MIN_HEIGHT_PX, total - MIN_HEIGHT_PX),
    );
    this.topSection.style.flex = `0 0 ${clamped}px`;
  }

  /* -------- pointer drag ---------------------------------------------------- */

  private dragOffset = 0;
  private dragging = false;

  private handlePointerDown = (ev: PointerEvent): void => {
    this.dragging = true;
    // Distance between the pointer and the splitter's top edge — preserved
    // through the drag so the bar tracks the cursor exactly.
    const rect = this.splitter.getBoundingClientRect();
    this.dragOffset = ev.clientY - rect.top;
    this.splitter.setPointerCapture(ev.pointerId);
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";

    this.splitter.addEventListener("pointermove", this.handlePointerMove);
    this.splitter.addEventListener("pointerup", this.handlePointerUp);
    this.splitter.addEventListener("pointercancel", this.handlePointerUp);
  };

  private handlePointerMove = (ev: PointerEvent): void => {
    if (!this.dragging) return;
    const parent = this.splitter.parentElement;
    if (!parent) return;
    const parentRect = parent.getBoundingClientRect();
    const desiredTop = ev.clientY - this.dragOffset - parentRect.top;
    this.setTopHeight(desiredTop);
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    if (!this.dragging) return;
    this.dragging = false;
    this.splitter.releasePointerCapture(ev.pointerId);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    this.splitter.removeEventListener("pointermove", this.handlePointerMove);
    this.splitter.removeEventListener("pointerup", this.handlePointerUp);
    this.splitter.removeEventListener("pointercancel", this.handlePointerUp);
  };

  /* -------- keyboard a11y --------------------------------------------------- */

  private handleKey = (ev: KeyboardEvent): void => {
    const total = this.availableHeight();
    const currentTop = this.topSection.getBoundingClientRect().height;
    switch (ev.key) {
      case "ArrowUp":
        ev.preventDefault();
        this.setTopHeight(currentTop - KEY_STEP_PX);
        break;
      case "ArrowDown":
        ev.preventDefault();
        this.setTopHeight(currentTop + KEY_STEP_PX);
        break;
      case "Home":
        ev.preventDefault();
        this.setTopHeight(MIN_HEIGHT_PX);
        break;
      case "End":
        ev.preventDefault();
        this.setTopHeight(total - MIN_HEIGHT_PX);
        break;
      default:
        return;
    }
  };
}
