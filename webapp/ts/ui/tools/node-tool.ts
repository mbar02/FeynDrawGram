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
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type {
  Filling,
  Glyph,
  GlyphShape,
  Scene,
  SceneObject,
  Stroke,
} from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import type { CreationDraft } from "../creation-draft.js";
import { buildGlyphPreview } from "../svg-renderer.js";

/** Pointer travel (scene units) past which a press becomes a drag-to-size. */
const NODE_DRAG_THRESHOLD = 2;

/** Floor for a dragged dimension so a purely horizontal/vertical drag still
 *  yields a (very thin) visible node rather than a zero-size one. */
const MIN_NODE_DIM = 1;

/** Preview opacity, so it reads as a ghost rather than a real node. */
const PREVIEW_OPACITY = "0.7";

export class NodeTool implements ToolHandler {
  readonly id = "node" as const;

  /** The single live preview element (rebuilt on each refresh). */
  private ghostEl: SVGGElement | null = null;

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
    private readonly ghost: SVGGElement,
    private readonly draft: CreationDraft,
  ) {
    // Refresh the preview whenever the draft changes while we're active.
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
    this.anchor = p;
    this.dragging = false;
    this.lastPointer = p;
    try {
      this.svg.setPointerCapture(ev.pointerId);
    } catch {
      // Capture may fail in rare cases; the drag still works over the SVG.
    }
    this.refreshGhost();
  }

  onPointerMove(p: Point): void {
    this.lastPointer = p;
    if (this.anchor !== null && !this.dragging) {
      const dx = p.x - this.anchor.x;
      const dy = p.y - this.anchor.y;
      if (Math.hypot(dx, dy) >= NODE_DRAG_THRESHOLD) this.dragging = true;
    }
    this.refreshGhost();
  }

  onPointerUp(p: Point, ev: PointerEvent): void {
    if (this.anchor === null) return;
    try {
      this.svg.releasePointerCapture(ev.pointerId);
    } catch {
      /* capture may already be released */
    }
    const anchor = this.anchor;
    const wasDragging = this.dragging;
    this.anchor = null;
    this.dragging = false;
    this.lastPointer = p;

    const dx = p.x - anchor.x;
    const dy = p.y - anchor.y;
    if (!wasDragging || Math.hypot(dx, dy) < NODE_DRAG_THRESHOLD) {
      // Click: draft-sized node at the press point.
      this.createNode(anchor, null);
    } else {
      const center = { x: (anchor.x + p.x) / 2, y: (anchor.y + p.y) / 2 };
      this.createNode(center, {
        w: Math.max(MIN_NODE_DIM, Math.abs(dx)),
        h: Math.max(MIN_NODE_DIM, Math.abs(dy)),
      });
    }
    this.refreshGhost(); // back to the idle preview at the release point
  }

  onDeactivate(): void {
    this.activeTool = false;
    this.anchor = null;
    this.dragging = false;
    this.clearGhost();
  }

  /* -------- node creation ------------------------------------------------- */

  /** Builds a node from the draft (size overrides shape dims) and adds it. */
  private createNode(
    center: Point,
    size: { w: number; h: number } | null,
  ): void {
    const g = this.glyphFromDraft();
    const obj: SceneObject = {
      type: "node",
      id: "",
      center,
      direction: this.directionFromDraft(),
      shape: size === null ? g.shape : sizedShape(g.shape, size.w, size.h),
      stroke: g.stroke,
      filling: g.filling,
    };
    this.scene.addObject(obj);
  }

  /* -------- preview ------------------------------------------------------- */

  /** Redraws the ghost for the current state (idle or drag-sized). */
  private refreshGhost(): void {
    if (!this.activeTool) return;
    if (this.anchor !== null && this.dragging && this.lastPointer !== null) {
      const a = this.anchor;
      const b = this.lastPointer;
      const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.drawGhost(center, {
        w: Math.max(MIN_NODE_DIM, Math.abs(b.x - a.x)),
        h: Math.max(MIN_NODE_DIM, Math.abs(b.y - a.y)),
      });
    } else if (this.lastPointer !== null) {
      this.drawGhost(this.lastPointer, null);
    }
  }

  private drawGhost(
    center: Point,
    size: { w: number; h: number } | null,
  ): void {
    const g = this.glyphFromDraft();
    const glyph: Glyph = {
      shape: size === null ? g.shape : sizedShape(g.shape, size.w, size.h),
      stroke: g.stroke,
      filling: g.filling,
    };
    const el = buildGlyphPreview(glyph);
    el.setAttribute(
      "transform",
      `translate(${center.x},${center.y}) rotate(${this.directionFromDraft()})`,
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

  /* -------- draft access -------------------------------------------------- */

  private glyphFromDraft(): {
    shape: GlyphShape;
    stroke: Stroke;
    filling: Filling;
  } {
    const d = this.draft.get("node");
    return {
      shape: d.shape as GlyphShape,
      stroke: d.stroke as Stroke,
      filling: d.filling as Filling,
    };
  }

  private directionFromDraft(): number {
    return (this.draft.get("node").direction as number | undefined) ?? 0;
  }
}

/** Resizes a glyph shape to a bounding box of `w`×`h`, keeping its kind. */
function sizedShape(shape: GlyphShape, w: number, h: number): GlyphShape {
  if (shape.kind === "ellipse") {
    return { kind: "ellipse", rx: w / 2, ry: h / 2 };
  }
  return { ...shape, width: w, height: h };
}
