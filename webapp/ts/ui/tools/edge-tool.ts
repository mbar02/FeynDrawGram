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
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { distance, type Point } from "../../core/geometry.js";
import type {
  Curvature,
  CurveMarker,
  Edge,
  LineType,
  Multiplicity,
  Scene,
  Stroke,
} from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import type { CreationDraft } from "../creation-draft.js";
import { GhostPreview } from "../ghost.js";
import { buildEdgePreview } from "../render/preview.js";
import { capturePointer, releasePointer } from "../svg.js";

/** Pointer travel (scene units) past which a press→release is a DRAG, not a
 *  click. Matches NodeTool's threshold. */
const EDGE_DRAG_THRESHOLD = 2;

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
  private readonly preview: GhostPreview;
  /** Whether this tool is the active one (guards draft-driven refreshes). */
  private activeTool = false;

  constructor(
    private readonly scene: Scene,
    /** Canvas SVG — for pointer capture during a drag. */
    private readonly svg: SVGSVGElement,
    ghostLayer: SVGGElement,
    private readonly draft: CreationDraft,
  ) {
    this.preview = new GhostPreview(ghostLayer);
    this.draft.subscribe(() => {
      if (this.activeTool) this.refreshGhost();
    });
  }

  onActivate(): void {
    this.activeTool = true;
  }

  onPointerDown(p: Point, ev: PointerEvent): void {
    if (ev.ctrlKey) return; // the context-menu click on macOS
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
    capturePointer(this.svg, ev);
  }

  onPointerMove(p: Point): void {
    this.lastPointer = p;
    if (this.start !== null) this.refreshGhost();
  }

  onPointerUp(p: Point, ev: PointerEvent): void {
    releasePointer(this.svg, ev);
    if (this.start === null || this.downPos === null) return;

    const moved = distance(this.downPos, p) >= EDGE_DRAG_THRESHOLD;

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
    this.scene.addObjectAt(
      { type: "edge", id: "", ...this.edgeFromDraft(a, b) },
      0,
    );
    this.cancel();
  }

  private cancel(): void {
    this.preview.clear();
    this.start = null;
    this.downPos = null;
    this.startPlacedThisPress = false;
  }

  /* -------- preview ------------------------------------------------------- */

  private refreshGhost(): void {
    if (!this.activeTool || this.start === null || this.lastPointer === null) {
      return;
    }
    const edge = this.edgeFromDraft(this.start, this.lastPointer);
    this.preview.show(buildEdgePreview(this.scene, edge));
  }

  /** The edge `a → b` with the draft's look: what is previewed is exactly what
   *  gets created. */
  private edgeFromDraft(a: Point, b: Point): Omit<Edge, "id"> {
    const d = this.draft.get("edge");
    return {
      start:        a,
      end:          b,
      curvature:    d.curvature as Curvature,
      stroke:       d.stroke as Stroke,
      lineType:     d.lineType as LineType,
      multiplicity: d.multiplicity as Multiplicity,
      markers:      d.markers as CurveMarker[],
    };
  }
}
