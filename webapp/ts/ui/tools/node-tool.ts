/* =============================================================================
 * ui/tools/node-tool.ts — Node creation: click-to-place or drag-to-size
 * -----------------------------------------------------------------------------
 * Two ways to create a node, distinguished by whether the pointer drags:
 *
 *   - CLICK (down + up, no meaningful drag): places a node at the (snapped)
 *     cursor with the draft's size.
 *   - DRAG (down, move past a small threshold, up): creates a node whose
 *     CIRCUMSCRIBED rectangle equals the rectangle whose diagonal is the
 *     pointer's path. I.e. center = midpoint(down, up); width = |dx|,
 *     height = |dy|, keeping the draft's shape KIND.
 *
 * The node is built entirely from the CREATION DRAFT (shape / stroke / fill /
 * direction) and committed with `addObject` in one undo step. The drag size
 * overrides the shape's dimensions.
 *
 * PREVIEW: the ghost is the ACTUAL glyph (shape+stroke+fill from the draft),
 * not a placeholder — idle it sits at the cursor, during a drag it's drawn at
 * the dragged size. It refreshes live when the draft changes (e.g. the user
 * edits a field or picks a preset in the panel). Both corners go through the
 * snap engine (CanvasInput.toScene). Pointer capture is taken on press.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { distance, midpoint, type Point } from "../../core/geometry.js";
import type {
  Filling,
  GlyphShape,
  Node,
  Scene,
  Stroke,
} from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import type { CreationDraft } from "../creation-draft.js";
import { GhostPreview } from "../ghost.js";
import { buildGlyphPreview } from "../render/preview.js";
import { capturePointer, releasePointer } from "../svg.js";

/** Pointer travel (scene units) past which a press becomes a drag-to-size. */
const NODE_DRAG_THRESHOLD = 2;

/** Floor for a dragged dimension so a purely horizontal/vertical drag still
 *  yields a (very thin) visible node rather than a zero-size one. */
const MIN_NODE_DIM = 1;

export class NodeTool implements ToolHandler {
  readonly id = "node" as const;

  private readonly preview: GhostPreview;

  /** Pointer-down position (scene coords) while a create gesture is active. */
  private anchor: Point | null = null;
  /** True once the pointer has moved past NODE_DRAG_THRESHOLD. */
  private dragging = false;
  /** Last seen pointer position (scene coords), for the idle preview. */
  private lastPointer: Point | null = null;
  /** Whether this tool is the active one (guards draft-driven refreshes). */
  private activeTool = false;

  constructor(
    private readonly scene: Scene,
    /** Canvas SVG — used for pointer capture during a drag-to-size. */
    private readonly svg: SVGSVGElement,
    ghostLayer: SVGGElement,
    private readonly draft: CreationDraft,
  ) {
    this.preview = new GhostPreview(ghostLayer);
    // Refresh the preview whenever the draft changes while we're active.
    this.draft.subscribe(() => {
      if (this.activeTool) this.refreshGhost();
    });
  }

  onActivate(): void {
    this.activeTool = true;
  }

  onPointerDown(p: Point, ev: PointerEvent): void {
    if (ev.ctrlKey) return; // the context-menu click on macOS
    this.anchor = p;
    this.dragging = false;
    this.lastPointer = p;
    capturePointer(this.svg, ev);
    this.refreshGhost();
  }

  onPointerMove(p: Point): void {
    this.lastPointer = p;
    if (this.anchor !== null && !this.dragging) {
      this.dragging = distance(this.anchor, p) >= NODE_DRAG_THRESHOLD;
    }
    this.refreshGhost();
  }

  onPointerUp(p: Point, ev: PointerEvent): void {
    if (this.anchor === null) return;
    releasePointer(this.svg, ev);
    const anchor = this.anchor;
    const wasDragging = this.dragging;
    this.anchor = null;
    this.dragging = false;
    this.lastPointer = p;

    // Released where it was pressed: a click, even if it wandered in between.
    const dragged = wasDragging && distance(anchor, p) >= NODE_DRAG_THRESHOLD;
    const node = dragged ? this.nodeInBox(anchor, p) : this.nodeAt(anchor);
    this.scene.addObject({ type: "node", id: "", ...node });
    this.refreshGhost(); // back to the idle preview at the release point
  }

  onDeactivate(): void {
    this.activeTool = false;
    this.anchor = null;
    this.dragging = false;
    this.preview.clear();
  }

  /* -------- internals ----------------------------------------------------- */

  /** Redraws the ghost for the current state (idle or drag-sized). */
  private refreshGhost(): void {
    if (!this.activeTool || this.lastPointer === null) return;
    const node =
      this.anchor !== null && this.dragging
        ? this.nodeInBox(this.anchor, this.lastPointer)
        : this.nodeAt(this.lastPointer);
    const el = buildGlyphPreview(node);
    const { x, y } = node.center;
    el.setAttribute(
      "transform",
      `translate(${x},${y}) rotate(${node.direction})`,
    );
    this.preview.show(el);
  }

  /** The node the draft describes, centered at `center`. */
  private nodeAt(center: Point): Omit<Node, "id"> {
    const d = this.draft.get("node");
    return {
      center,
      direction: (d.direction as number | undefined) ?? 0,
      shape:     d.shape as GlyphShape,
      stroke:    d.stroke as Stroke,
      filling:   d.filling as Filling,
    };
  }

  /** The same node, sized to the box that has `a` and `b` as corners. */
  private nodeInBox(a: Point, b: Point): Omit<Node, "id"> {
    const node = this.nodeAt(midpoint(a, b));
    const width = Math.max(MIN_NODE_DIM, Math.abs(b.x - a.x));
    const height = Math.max(MIN_NODE_DIM, Math.abs(b.y - a.y));
    return { ...node, shape: sizedShape(node.shape, width, height) };
  }
}

/** Resizes a glyph shape to a bounding box of `w`×`h`, keeping its kind. */
function sizedShape(shape: GlyphShape, w: number, h: number): GlyphShape {
  if (shape.kind === "ellipse") {
    return { kind: "ellipse", rx: w / 2, ry: h / 2 };
  }
  return { ...shape, width: w, height: h };
}
