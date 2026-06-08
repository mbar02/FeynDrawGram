/* =============================================================================
 * ui/canvas-grid.ts — Background canvas decorators (grid + A4 page preview)
 * -----------------------------------------------------------------------------
 * Two layers of decoration live in the dedicated #fdg-grid SVG group:
 *
 *   1. The A4 page preview — a single <rect> 595×842 centered at scene
 *      origin (0,0), drawn UNDER the grid. Toggled by `viewState.pagePreview`.
 *      Purely visual: not selectable, not interactive, not a snap target.
 *      Its purpose is to show the user where the printed page will fall.
 *
 *   2. The reference grid — a "fine" family and a "coarse" family, both
 *      drawn as SVG <pattern>s applied to two background <rect>s that cover
 *      the currently visible scene rectangle. The grid steps are FIXED in
 *      ViewState (no user control); only visibility and snap mode are
 *      user-configurable. Toggled by `viewState.gridVisible`.
 *
 * #fdg-grid carries the SAME pan+zoom transform as #fdg-scene and #fdg-ghost
 * (applied by CanvasViewport to all three), so everything in here is
 * "attached to the world": panning slides it under the viewport, zooming
 * scales it together with the rest of the scene. The grid patterns use
 * `patternUnits="userSpaceOnUse"`, so their tiling is anchored at scene
 * origin (0,0) — the grid lines pass through (0,0) and stay phase-stable
 * regardless of pan or zoom.
 *
 * Coverage: each background <rect> spans exactly the currently visible
 * viewport in scene coordinates, computed by inverting `sceneGroup.getCTM`
 * at the four corners of the SVG client rect. This way we don't paint
 * pattern tiles outside what's on screen.
 *
 * Why grid + page live together. They share lifecycle (ViewState subscribe
 * + ResizeObserver), share the host group, and are pure decoration. Putting
 * them in one class avoids duplicating the plumbing.
 *
 * Independence from snap: this file only DRAWS. The snap engine reads
 * grid steps from ViewState and computes its own targets without going
 * through the DOM. The A4 page is not a snap target.
 * ========================================================================== */

import type { Point } from "../core/geometry.js";
import { PAGE_HEIGHT, PAGE_WIDTH, type ViewState } from "./view-state.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Stable ids for the two <pattern> definitions in <defs>. */
const FINE_PATTERN_ID = "fdg-grid-fine";
const COARSE_PATTERN_ID = "fdg-grid-coarse";

/**
 * Wires the grid to ViewState. Construction inserts the <pattern> defs and
 * appends two background rects to the grid group; the component then keeps
 * everything in sync with ViewState and with canvas resizes.
 */
export class CanvasGrid {
  private readonly defs: SVGDefsElement;
  private readonly pageRect: SVGRectElement;
  private readonly fineRect: SVGRectElement;
  private readonly coarseRect: SVGRectElement;
  private readonly finePath: SVGPathElement;
  private readonly coarsePath: SVGPathElement;
  private readonly finePattern: SVGPatternElement;
  private readonly coarsePattern: SVGPatternElement;

  private readonly unsubscribeViewState: () => void;
  /** ResizeObserver on the <svg> catches every size change of the canvas —
   *  window resize, side panel open/close, toolbar collapse, etc. The plain
   *  `window.resize` event misses internal layout changes. */
  private readonly resizeObserver: ResizeObserver;

  constructor(
    private readonly svg: SVGSVGElement,
    /** The transformed scene group, used only to read its CTM for the
     *  visible-rect math (we don't append anything here). */
    private readonly sceneGroup: SVGGElement,
    /** Our own group inside the SVG, parallel to #fdg-scene and #fdg-ghost. */
    private readonly gridGroup: SVGGElement,
    private readonly viewState: ViewState,
  ) {
    this.defs = ensureDefs(this.svg);

    const fine = createGridPattern(FINE_PATTERN_ID);
    const coarse = createGridPattern(COARSE_PATTERN_ID);
    this.finePattern = fine.pattern;
    this.coarsePattern = coarse.pattern;
    this.finePath = fine.path;
    this.coarsePath = coarse.path;
    this.defs.appendChild(this.finePattern);
    this.defs.appendChild(this.coarsePattern);

    // Stacking order in the group (bottom → top): page, fine grid, coarse
    // grid. The coarse grid wins at intersections (visual hierarchy), and
    // both grids sit on top of the page so the page itself looks like a
    // clean rectangle below a ruled surface.
    this.pageRect = document.createElementNS(SVG_NS, "rect");
    this.pageRect.setAttribute("x", String(-PAGE_WIDTH / 2));
    this.pageRect.setAttribute("y", String(-PAGE_HEIGHT / 2));
    this.pageRect.setAttribute("width", String(PAGE_WIDTH));
    this.pageRect.setAttribute("height", String(PAGE_HEIGHT));
    // White fill matches what a printed page looks like, with a faint
    // border to keep the rectangle visible even on a white canvas. Both
    // are themed through CSS variables so dark mode swaps cleanly.
    this.pageRect.style.fill = "var(--fdg-color-page, white)";
    this.pageRect.style.stroke = "var(--fdg-color-page-border, #c0c0c0)";
    this.pageRect.setAttribute("stroke-width", "1");

    this.fineRect = document.createElementNS(SVG_NS, "rect");
    this.fineRect.setAttribute("fill", `url(#${FINE_PATTERN_ID})`);
    this.coarseRect = document.createElementNS(SVG_NS, "rect");
    this.coarseRect.setAttribute("fill", `url(#${COARSE_PATTERN_ID})`);

    // The whole background layer is decorative — never intercept pointer
    // events. (`pointer-events: none` on the host group applies to every
    // descendant.)
    this.gridGroup.setAttribute("pointer-events", "none");
    this.gridGroup.appendChild(this.pageRect);
    this.gridGroup.appendChild(this.fineRect);
    this.gridGroup.appendChild(this.coarseRect);

    this.unsubscribeViewState = this.viewState.subscribe(() => this.update());
    this.resizeObserver = new ResizeObserver(() => this.update());
    this.resizeObserver.observe(this.svg);

    this.update();
  }

  /** Detaches every listener and clears the group. */
  destroy(): void {
    this.unsubscribeViewState();
    this.resizeObserver.disconnect();
    this.finePattern.remove();
    this.coarsePattern.remove();
    this.gridGroup.replaceChildren();
  }

  /* ------------------------------------------------------------------------ */
  /* Internal                                                                  */
  /* ------------------------------------------------------------------------ */

  /**
   * Refreshes pattern sizes, background coverage and the per-element
   * visibility for both the A4 page and the grid layers.
   */
  private update(): void {
    const s = this.viewState.get();

    // Per-element visibility: the page and the grid toggle independently,
    // so we manage `display` on each rect rather than the host group.
    this.pageRect.style.display = s.pagePreview ? "" : "none";
    const gridDisplay = s.gridVisible ? "" : "none";
    this.fineRect.style.display = gridDisplay;
    this.coarseRect.style.display = gridDisplay;

    if (s.gridVisible) {
      // Two segments per cell are enough: bottom edge + right edge. Each
      // interior line is shared with a neighbouring tile, so drawing all
      // four edges would double-stamp every interior line.
      setPatternStep(this.finePath, s.gridFineStep);
      setPatternStep(this.coarsePath, s.gridCoarseStep);
      setPatternSize(this.finePattern, s.gridFineStep);
      setPatternSize(this.coarsePattern, s.gridCoarseStep);
    }

    // The grid rects cover only the visible scene rect to avoid emitting
    // pattern tiles outside what's on screen. The page rect has fixed scene
    // coords (centered at 0,0), so it's already correct from the
    // constructor — nothing to update here for it.
    const visible = this.visibleSceneRect();
    if (!visible) return;
    for (const r of [this.fineRect, this.coarseRect]) {
      r.setAttribute("x", String(visible.x));
      r.setAttribute("y", String(visible.y));
      r.setAttribute("width", String(visible.w));
      r.setAttribute("height", String(visible.h));
    }
  }

  /**
   * Returns the visible rectangle in SCENE coordinates, by inverting the
   * sceneGroup CTM at the four corners of the SVG client rect. We use all
   * four corners and take the bounding box so the math handles any future
   * non-axis-aligned transform safely (even if today we only translate+scale).
   */
  private visibleSceneRect():
    | { x: number; y: number; w: number; h: number }
    | null {
    const rect = this.svg.getBoundingClientRect();
    const ctm = this.sceneGroup.getScreenCTM();
    if (!ctm) return null;
    const inverse = ctm.inverse();
    const corners: Point[] = [
      mapPoint(this.svg, rect.left, rect.top, inverse),
      mapPoint(this.svg, rect.right, rect.top, inverse),
      mapPoint(this.svg, rect.right, rect.bottom, inverse),
      mapPoint(this.svg, rect.left, rect.bottom, inverse),
    ];
    let minX = corners[0]!.x;
    let minY = corners[0]!.y;
    let maxX = minX;
    let maxY = minY;
    for (let i = 1; i < corners.length; i++) {
      const c = corners[i]!;
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.y > maxY) maxY = c.y;
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/** Returns the SVG's <defs> child, creating it if absent. */
function ensureDefs(svg: SVGSVGElement): SVGDefsElement {
  let defs = svg.querySelector<SVGDefsElement>(":scope > defs");
  if (!defs) {
    defs = document.createElementNS(SVG_NS, "defs");
    svg.insertBefore(defs, svg.firstChild);
  }
  return defs;
}

/**
 * Creates a <pattern> with a single grid cell drawn as a <path> (right edge
 * + bottom edge). The caller appends the returned <pattern> to <defs> and
 * keeps the <path> around to update its `d` when the step changes.
 *
 * `patternUnits="userSpaceOnUse"` anchors tiling at scene origin (0,0),
 * which is what makes the grid feel attached to the world while panning.
 */
function createGridPattern(id: string): {
  pattern: SVGPatternElement;
  path: SVGPathElement;
} {
  const pat = document.createElementNS(SVG_NS, "pattern");
  pat.setAttribute("id", id);
  pat.setAttribute("patternUnits", "userSpaceOnUse");
  pat.setAttribute("x", "0");
  pat.setAttribute("y", "0");
  // width/height set later by setPatternSize.
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("fill", "none");
  // CSS variables resolve in the `style` attribute, NOT in the presentational
  // `stroke` attribute — so we set stroke via style. This keeps the grid
  // color theme-aware (light/dark mode swap --fdg-color-grid).
  path.style.stroke = "var(--fdg-color-grid)";
  path.setAttribute("stroke-width", "1");
  pat.appendChild(path);
  return { pattern: pat, path };
}

/** Writes the `d` attribute of a pattern's cell path for the given step. */
function setPatternStep(path: SVGPathElement, step: number): void {
  // Two segments per cell: bottom edge + right edge.
  // M 0,step L step,step  +  M step,0 L step,step
  path.setAttribute("d", `M0 ${step} L${step} ${step} M${step} 0 L${step} ${step}`);
}

/** Updates a pattern's `width`/`height` to match its current step. */
function setPatternSize(pattern: SVGPatternElement, step: number): void {
  pattern.setAttribute("width", String(step));
  pattern.setAttribute("height", String(step));
}

/** Maps client (clientX,clientY) through an SVG matrix and returns a Point. */
function mapPoint(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  matrix: DOMMatrix,
): Point {
  const p = svg.createSVGPoint();
  p.x = clientX;
  p.y = clientY;
  const m = p.matrixTransform(matrix);
  return { x: m.x, y: m.y };
}
