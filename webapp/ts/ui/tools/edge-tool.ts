/* =============================================================================
 * ui/tools/edge-tool.ts — Edge creation: two-click OR drag, with a live preview
 * -----------------------------------------------------------------------------
 * Two ways to draw an edge, both supported (owner spec):
 *
 *   - TWO-CLICK: click to place the start (a live preview then follows the
 *     cursor), move, click again to place the end → commits the edge.
 *   - DRAG: press at the start, drag, release at the end → commits the edge.
 *
 * They share one state machine. On pointer-up we measure the travel since the
 * matching pointer-down: a real move (≥ EDGE_DRAG_THRESHOLD) commits the edge
 * (drag, or the closing click of a two-click that happened to move); a no-move
 * release is a CLICK — the FIRST click places the start and waits, a later
 * click closes the edge. Escape cancels; switching tool also cancels.
 *
 * The edge is built entirely from the CREATION DRAFT (curvature / stroke / line
 * type / multiplicity / markers) and committed with `addObjectAt(…, 0)` —
 * inserted at the BOTTOM of the stacking order — in one undo
 * step. PREVIEW: while drawing, the ghost is the ACTUAL edge — real line type,
 * stroke and markers, sampled live — so it's a true WYSIWYG of what will be
 * created. It also refreshes when the draft changes (field edit / preset).
 *
 * Points arrive already snapped (CanvasInput.toScene). Pointer capture is taken
 * on press so a drag keeps tracking if the cursor leaves the SVG.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type {
  Curvature,
  CurveMarker,
  LineType,
  Multiplicity,
  Scene,
  SceneObject,
  Stroke,
} from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import type { CreationDraft } from "../creation-draft.js";
import { buildEdgePreview, type EdgePreviewInput } from "../svg-renderer.js";

/** Pointer travel (scene units) past which a press→release is a DRAG, not a
 *  click. Matches NodeTool's threshold. */
const EDGE_DRAG_THRESHOLD = 2;

/** Preview opacity, so it reads as a ghost rather than a real edge. */
const PREVIEW_OPACITY = "0.7";

export class EdgeTool implements ToolHandler {
  readonly id = "edge" as const;

  /** Placed start point of the edge being drawn (null = nothing started). */
  private start: Point | null = null;
  /** Down position of the press currently in progress. */
  private downPos: Point | null = null;
  /** True when the in-progress press is the one that placed `start`. */
  private startPlacedThisPress = false;
  /** Last seen pointer position (scene coords), for the live preview. */
  private lastPointer: Point | null = null;
  /** The single live preview element (rebuilt on each refresh). */
  private ghostEl: SVGGElement | null = null;
  /** Whether this tool is the active one (guards draft-driven refreshes). */
  private activeTool = false;

  constructor(
    private readonly scene: Scene,
    /** Canvas SVG — for pointer capture during a drag. */
    private readonly svg: SVGSVGElement,
    private readonly ghost: SVGGElement,
    private readonly draft: CreationDraft,
  ) {
    this.draft.subscribe(() => {
      if (this.activeTool) this.refreshGhost();
    });
  }

  onActivate(): void {
    this.activeTool = true;
  }

  onPointerDown(p: Point, ev: PointerEvent): void {
    // Left button only (Ctrl+click = context-menu click).
    if (ev.button !== 0 || ev.ctrlKey) return;
    this.downPos = p;
    this.lastPointer = p;
    if (this.start === null) {
      // First contact: tentatively place the start. Whether this becomes a
      // drag or the first of two clicks is decided on pointer-up.
      this.start = p;
      this.startPlacedThisPress = true;
      this.refreshGhost();
    } else {
      // A start is already placed (two-click mode); this press will close it.
      this.startPlacedThisPress = false;
    }
    try {
      this.svg.setPointerCapture(ev.pointerId);
    } catch {
      /* capture may fail; the gesture still works over the SVG */
    }
  }

  onPointerMove(p: Point): void {
    this.lastPointer = p;
    if (this.start !== null) this.refreshGhost();
  }

  onPointerUp(p: Point, ev: PointerEvent): void {
    try {
      this.svg.releasePointerCapture(ev.pointerId);
    } catch {
      /* may already be released */
    }
    if (this.start === null || this.downPos === null) return;

    const moved =
      Math.hypot(p.x - this.downPos.x, p.y - this.downPos.y) >=
      EDGE_DRAG_THRESHOLD;

    if (moved) {
      // DRAG (or a closing click that moved): commit start → release point.
      this.commit(this.start, p);
      return;
    }
    // No-move release → a CLICK.
    if (this.startPlacedThisPress) {
      // This press just placed the start: it's the FIRST click — keep the
      // start and wait for the closing click. The preview keeps following.
      this.downPos = null;
      this.startPlacedThisPress = false;
    } else {
      // The start was placed by an earlier press: this is the closing click.
      this.commit(this.start, p);
    }
  }

  onKey(ev: KeyboardEvent): boolean {
    if (ev.key === "Escape" && this.start !== null) {
      this.cancel();
      return true;
    }
    return false;
  }

  onDeactivate(): void {
    this.activeTool = false;
    this.cancel();
  }

  /* -------- internals ----------------------------------------------------- */

  /** Creates the edge `a → b` from the draft, inserted at the BOTTOM of the
   *  stacking order (under the nodes/text it connects) — one undo step. */
  private commit(a: Point, b: Point): void {
    const d = this.draft.get("edge");
    const obj: SceneObject = {
      type: "edge",
      id: "",
      start: a,
      end: b,
      curvature: d.curvature as Curvature,
      stroke: d.stroke as Stroke,
      lineType: d.lineType as LineType,
      multiplicity: d.multiplicity as Multiplicity,
      markers: d.markers as CurveMarker[],
    };
    this.scene.addObjectAt(obj, 0);
    this.cancel();
  }

  private cancel(): void {
    this.clearGhost();
    this.start = null;
    this.downPos = null;
    this.startPlacedThisPress = false;
  }

  /* -------- preview ------------------------------------------------------- */

  private refreshGhost(): void {
    if (!this.activeTool || this.start === null || this.lastPointer === null) {
      return;
    }
    const el = buildEdgePreview(
      this.scene,
      this.edgeInput(this.start, this.lastPointer),
    );
    el.setAttribute("opacity", PREVIEW_OPACITY);
    this.clearGhost();
    this.ghost.appendChild(el);
    this.ghostEl = el;
  }

  private clearGhost(): void {
    if (this.ghostEl !== null) {
      this.ghostEl.remove();
      this.ghostEl = null;
    }
  }

  /** The draft's edge visuals over the segment a → b, for the preview. */
  private edgeInput(a: Point, b: Point): EdgePreviewInput {
    const d = this.draft.get("edge");
    return {
      start: a,
      end: b,
      curvature: d.curvature as Curvature,
      stroke: d.stroke as Stroke,
      lineType: d.lineType as LineType,
      multiplicity: d.multiplicity as Multiplicity,
      markers: d.markers as CurveMarker[],
    };
  }
}
