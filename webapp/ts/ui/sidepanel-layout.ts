/* =============================================================================
 * ui/sidepanel-layout.ts — Collapsible + resizable accordion for the sidebar
 * -----------------------------------------------------------------------------
 * Manages the three stacked sidebar sections (View Options, Properties, Layers)
 * as one unit. Replaces the per-handle SidepanelSplitter with a model that
 * understands collapse:
 *
 *   - Clicking a section HEADER toggles that section open/collapsed. A
 *     collapsed section shows ONLY its header bar, in place (the order
 *     View → Properties → Layers never changes). When EVERY section is
 *     collapsed the three headers stack at the top and the rest is empty.
 *
 *   - OPEN sections share the leftover space proportionally to a per-section
 *     WEIGHT. Collapse/expand keeps the weights, so re-opening a section takes
 *     space from the others in proportion (and collapsing gives it back the
 *     same way). This is pure flexbox: each section is laid out as
 *     `flex: <grow> 0 <headerPx>` — base = header height (so headers never
 *     clip), and the leftover is distributed by `grow` = weight (0 when
 *     collapsed). Window resizes are handled by flexbox for free.
 *
 *   - A SLIDER sits at every boundary. Dragging one moves space between the
 *     nearest OPEN section above it and the nearest OPEN section below it —
 *     so a slider next to a collapsed run "reaches across" it (e.g. with
 *     [open][collapsed][open] either slider resizes the two open sections).
 *     Only those two sections change; every other section keeps its size, so
 *     the total stays constant. If dragging would shrink a section below
 *     MIN_SECTION_PX it COLLAPSES instead. A slider with no open section on
 *     one side is inert.
 *
 *   - A section can be HIDDEN altogether (`setShown`), header and slider
 *     included. It keeps its open state and weight for when it comes back.
 *
 * No persistence: a reload restarts at the initial weights (owner choice).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/** Below this section height (header + body, screen px) a drag collapses it. */
const MIN_SECTION_PX = 60;
/** Section header height (px) — must match `.fdg-panel-section__header`. */
const HEADER_PX = 30;
/** Keyboard nudge step for a focused handle (px). */
const KEY_STEP_PX = 16;

export class SidePanelLayout {
  /** Per-section open state + relative weight (kept while collapsed). */
  private readonly open: boolean[];
  private readonly shown: boolean[];
  private readonly weights: number[];

  /** Active slider drag, if any. */
  private drag:
    | {
        splitter: HTMLElement;
        above: number;
        below: number;
        startY: number;
        bodyAboveStart: number;
        bodySum: number;
      }
    | null = null;

  constructor(
    private readonly sections: HTMLElement[],
    private readonly splitters: HTMLElement[],
    initialWeights: number[],
  ) {
    this.open = sections.map(() => true);
    this.shown = sections.map(() => true);
    this.weights = sections.map((_, i) => initialWeights[i] ?? 1);

    sections.forEach((sec, i) => {
      const header = sec.querySelector<HTMLElement>("[data-section-toggle]");
      header?.addEventListener("click", () => this.toggle(i));
    });
    splitters.forEach((sp, i) => {
      sp.addEventListener("pointerdown", (ev) => this.onSplitterDown(i, ev));
      sp.addEventListener("keydown", (ev) => this.onSplitterKey(i, ev));
    });

    // Lay out once the panel has its measured height.
    queueMicrotask(() => this.applyLayout());
  }

  /** Shows or hides a whole section. */
  setShown(section: HTMLElement, shown: boolean): void {
    this.shown[this.sections.indexOf(section)] = shown;
    this.applyLayout();
  }

  /** Expands a section if it is collapsed. */
  expand(section: HTMLElement): void {
    this.open[this.sections.indexOf(section)] = true;
    this.applyLayout();
  }

  /** Whether a section shows its body, so it takes part in the resizing. */
  private isOpen(index: number): boolean {
    return this.shown[index]! && this.open[index]!;
  }

  /* ---- collapse toggle --------------------------------------------------- */

  private toggle(index: number): void {
    this.open[index] = !this.open[index];
    this.applyLayout();
  }

  /* ---- layout ------------------------------------------------------------ */

  private applyLayout(): void {
    let sumOpen = 0;
    for (let i = 0; i < this.sections.length; i++) {
      if (this.isOpen(i)) sumOpen += this.weights[i]!;
    }

    this.sections.forEach((sec, i) => {
      sec.hidden = !this.shown[i];
      if (this.open[i]) {
        sec.classList.remove("is-collapsed");
        // grow = weight (or an even share if all weights are 0); base = header.
        const grow = sumOpen > 0 ? this.weights[i]! : 1;
        sec.style.flex = `${grow} 0 ${HEADER_PX}px`;
      } else {
        sec.classList.add("is-collapsed");
        sec.style.flex = `0 0 ${HEADER_PX}px`;
      }
    });

    // A slider sits between two shown sections. It is inert (no resize) when it has no open section on one side.
    this.splitters.forEach((sp, i) => {
      sp.hidden = !this.shown[i] || !this.shown.includes(true, i + 1);
      sp.classList.toggle("is-inert", this.bracketingOpen(i) === null);
    });
  }

  /**
   * The nearest open section ABOVE the slider (index ≤ i) and BELOW it
   * (index ≥ i+1). Null when either side has no open section — the slider
   * then has nothing to redistribute between.
   */
  private bracketingOpen(
    splitterIndex: number,
  ): { above: number; below: number } | null {
    let above = -1;
    for (let j = splitterIndex; j >= 0; j--) {
      if (this.isOpen(j)) {
        above = j;
        break;
      }
    }
    let below = -1;
    for (let k = splitterIndex + 1; k < this.sections.length; k++) {
      if (this.isOpen(k)) {
        below = k;
        break;
      }
    }
    if (above < 0 || below < 0) return null;
    return { above, below };
  }

  /* ---- slider drag ------------------------------------------------------- */

  private onSplitterDown(splitterIndex: number, ev: PointerEvent): void {
    const pair = this.bracketingOpen(splitterIndex);
    if (pair === null) return; // inert slider
    ev.preventDefault();
    const sp = this.splitters[splitterIndex]!;
    try {
      sp.setPointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
    const bodyAbove = this.bodyPx(pair.above);
    const bodyBelow = this.bodyPx(pair.below);
    this.drag = {
      splitter: sp,
      above: pair.above,
      below: pair.below,
      startY: ev.clientY,
      bodyAboveStart: bodyAbove,
      bodySum: bodyAbove + bodyBelow,
    };
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
    sp.addEventListener("pointermove", this.onSplitterMove);
    sp.addEventListener("pointerup", this.onSplitterUp);
    sp.addEventListener("pointercancel", this.onSplitterUp);
  }

  private onSplitterMove = (ev: PointerEvent): void => {
    const d = this.drag;
    if (d === null) return;
    const collapsed = this.applyBoundary(
      d.above,
      d.below,
      d.bodyAboveStart + (ev.clientY - d.startY),
      d.bodySum,
    );
    // If the drag pushed a section under the minimum it collapsed; end the
    // gesture so further movement doesn't keep fighting the new layout.
    if (collapsed) this.endDrag();
  };

  /** ArrowUp/Down on a focused handle nudges the boundary by KEY_STEP_PX. */
  private onSplitterKey(splitterIndex: number, ev: KeyboardEvent): void {
    const dir = ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0;
    if (dir === 0) return;
    const pair = this.bracketingOpen(splitterIndex);
    if (pair === null) return;
    ev.preventDefault();
    const bodyAbove = this.bodyPx(pair.above);
    const bodyBelow = this.bodyPx(pair.below);
    this.applyBoundary(
      pair.above,
      pair.below,
      bodyAbove + dir * KEY_STEP_PX,
      bodyAbove + bodyBelow,
    );
  }

  /**
   * Moves the boundary between two open sections so the UPPER one gets
   * `desiredBodyAbove` px of body. The pair's combined body (`bodySum`) is
   * preserved, so every OTHER section keeps its size and the total stays
   * constant. If the move would push either section under MIN_SECTION_PX it
   * collapses that section instead. Returns true when a collapse happened.
   */
  private applyBoundary(
    above: number,
    below: number,
    desiredBodyAbove: number,
    bodySum: number,
  ): boolean {
    const minBody = MIN_SECTION_PX - HEADER_PX;
    const bodyAbove = desiredBodyAbove;
    const bodyBelow = bodySum - bodyAbove;
    if (bodyAbove < minBody) {
      this.open[above] = false;
      this.applyLayout();
      return true;
    }
    if (bodyBelow < minBody) {
      this.open[below] = false;
      this.applyLayout();
      return true;
    }
    // Re-split ONLY the two bracketing sections' combined weight by the new
    // body ratio; their weight sum (and everyone else's weight) is untouched.
    const pairWeight = this.weights[above]! + this.weights[below]!;
    const f = bodyAbove / bodySum; // fraction going to the upper section
    this.weights[above] = f * pairWeight;
    this.weights[below] = (1 - f) * pairWeight;
    this.applyLayout();
    return false;
  }

  private onSplitterUp = (ev: PointerEvent): void => {
    if (this.drag !== null) {
      try {
        this.drag.splitter.releasePointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
    }
    this.endDrag();
  };

  /** Tears down the active drag: removes listeners, restores cursor. */
  private endDrag(): void {
    const d = this.drag;
    this.drag = null;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    if (d === null) return;
    d.splitter.removeEventListener("pointermove", this.onSplitterMove);
    d.splitter.removeEventListener("pointerup", this.onSplitterUp);
    d.splitter.removeEventListener("pointercancel", this.onSplitterUp);
  }

  /** Current body height (px) of an open section = section height − header. */
  private bodyPx(index: number): number {
    const body = this.sections[index]!.querySelector<HTMLElement>(
      ".fdg-panel-section__body",
    );
    if (body !== null) return body.getBoundingClientRect().height;
    // Fallback: derive from the section height.
    return Math.max(
      0,
      this.sections[index]!.getBoundingClientRect().height - HEADER_PX,
    );
  }
}
