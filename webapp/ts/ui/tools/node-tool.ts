/* =============================================================================
 * ui/tools/node-tool.ts — Node creation: click-to-place or drag-to-size
 * -----------------------------------------------------------------------------
 * Two ways to create a node, distinguished by whether the pointer drags:
 *
 *   - CLICK (down + up, no meaningful drag): places a default-sized node at
 *     the (snapped) cursor. A faint circle preview follows the cursor while
 *     idle so the user sees where it will land.
 *
 *   - DRAG (down, move past a small threshold, up): creates a node whose
 *     CIRCUMSCRIBED rectangle equals the rectangle whose diagonal is the
 *     pointer's path. I.e. center = midpoint(down, up); width = |dx|,
 *     height = |dy|. A dashed rectangle previews that bounding box live.
 *
 * Both corners go through the snap engine (CanvasInput.toScene), so the box
 * snaps at both ends. If a preset is active for the node tool, it is applied
 * first (in the same undo gesture); the drag size then overrides the shape's
 * dimensions while keeping whatever shape KIND the preset/default produced.
 *
 * Pointer capture is taken on pointer-down so the drag keeps tracking even if
 * the cursor leaves the SVG before release.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type {
  GlyphShape,
  NodePatch,
  Scene,
  SceneObject,
} from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import type { ToolPresets } from "../tool-presets.js";
import { mapsToObjects } from "../svg-renderer.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Base radius of the idle preview circle, matching the default node geometry. */
const NODE_PREVIEW_R = 8;

/** Pointer travel (scene units) past which a press becomes a drag-to-size. */
const NODE_DRAG_THRESHOLD = 2;

/** Floor for a dragged dimension so a purely horizontal/vertical drag still
 *  yields a (very thin) visible node rather than a zero-size one. */
const MIN_NODE_DIM = 1;

type NodeShape = Extract<SceneObject, { type: "node" }>["shape"];

export class NodeTool implements ToolHandler {
  readonly id = "node" as const;

  /** Idle cursor-preview circle. */
  private ghostNode: SVGCircleElement | null = null;
  /** Drag bounding-box preview rectangle. */
  private ghostRect: SVGRectElement | null = null;

  /** Pointer-down position (scene coords) while a create gesture is active. */
  private anchor: Point | null = null;
  /** True once the pointer has moved past NODE_DRAG_THRESHOLD. */
  private dragging = false;

  constructor(
    private readonly scene: Scene,
    /** Canvas SVG — used for pointer capture during a drag-to-size. */
    private readonly svg: SVGSVGElement,
    private readonly ghost: SVGGElement,
    private readonly presets: ToolPresets,
  ) {}

  onPointerDown(p: Point, ev: PointerEvent): void {
    if (ev.button !== 0) return; // left button only; middle/right left to others
    this.anchor = p;
    this.dragging = false;
    try {
      this.svg.setPointerCapture(ev.pointerId);
    } catch {
      // Capture may fail in rare cases; the drag still works while the pointer
      // stays over the SVG.
    }
  }

  onPointerMove(p: Point): void {
    if (this.anchor !== null) {
      const dx = p.x - this.anchor.x;
      const dy = p.y - this.anchor.y;
      if (!this.dragging && Math.hypot(dx, dy) >= NODE_DRAG_THRESHOLD) {
        this.dragging = true;
      }
      if (this.dragging) {
        this.hideGhostCircle();
        this.updateGhostRect(this.anchor, p);
      }
      return;
    }
    // Idle (no button held): show the placement preview at the cursor.
    this.showGhostCircle(p);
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
    this.hideGhostRect();

    const dx = p.x - anchor.x;
    const dy = p.y - anchor.y;
    if (!wasDragging || Math.hypot(dx, dy) < NODE_DRAG_THRESHOLD) {
      // Click: default-sized node at the press point.
      this.createNode(anchor, null);
    } else {
      // Drag: node whose bounding box is the drag rectangle.
      const center = { x: (anchor.x + p.x) / 2, y: (anchor.y + p.y) / 2 };
      this.createNode(center, {
        w: Math.max(MIN_NODE_DIM, Math.abs(dx)),
        h: Math.max(MIN_NODE_DIM, Math.abs(dy)),
      });
    }
  }

  onDeactivate(): void {
    this.anchor = null;
    this.dragging = false;
    if (this.ghostNode !== null) {
      this.ghostNode.remove();
      this.ghostNode = null;
    }
    if (this.ghostRect !== null) {
      this.ghostRect.remove();
      this.ghostRect = null;
    }
  }

  /* -------- node creation -------------------------------------------------- */

  /**
   * Creates a node at `center`. With `size`, the shape is resized to that
   * bounding box (keeping the kind the preset/default gave it). A preset, when
   * active, is applied first; everything is wrapped in one undo gesture when
   * more than the bare createNode is needed.
   */
  private createNode(center: Point, size: { w: number; h: number } | null): void {
    const preset = this.presets.get("node");
    if (preset === null && size === null) {
      this.scene.createNode(center);
      return;
    }
    this.scene.beginGesture();
    try {
      const id = this.scene.createNode(center);
      if (preset !== null) {
        this.scene.updateNode(id, preset.values as NodePatch);
      }
      if (size !== null) {
        const shape = this.shapeOf(id);
        if (shape !== null) {
          const sized = sizedShape(shape, size.w, size.h);
          this.scene.updateNode(id, { shape: sized } as NodePatch);
        }
      }
    } finally {
      this.scene.endGesture();
    }
  }

  /** Reads the current shape of a just-created node, or null. */
  private shapeOf(id: string): NodeShape | null {
    const raw = this.scene.getObject(id);
    if (raw == null) return null;
    const obj = mapsToObjects(raw) as SceneObject;
    return obj.type === "node" ? obj.shape : null;
  }

  /* -------- ghosts --------------------------------------------------------- */

  private showGhostCircle(p: Point): void {
    if (this.ghostNode === null) {
      const c = document.createElementNS(SVG_NS, "circle");
      c.setAttribute("r", String(NODE_PREVIEW_R));
      c.setAttribute("fill", "none");
      c.setAttribute("stroke", "currentColor");
      c.setAttribute("stroke-width", "2");
      c.setAttribute("opacity", "0.5");
      c.setAttribute("pointer-events", "none");
      this.ghost.appendChild(c);
      this.ghostNode = c;
    }
    this.ghostNode.style.display = "";
    this.ghostNode.setAttribute("cx", String(p.x));
    this.ghostNode.setAttribute("cy", String(p.y));
  }

  private hideGhostCircle(): void {
    if (this.ghostNode !== null) this.ghostNode.style.display = "none";
  }

  private updateGhostRect(a: Point, b: Point): void {
    if (this.ghostRect === null) {
      const r = document.createElementNS(SVG_NS, "rect");
      r.setAttribute("fill", "none");
      r.setAttribute("stroke", "currentColor");
      r.setAttribute("stroke-width", "1");
      r.setAttribute("stroke-dasharray", "4 3");
      // Constant 1px stroke regardless of zoom (the rect lives in the
      // viewport-transformed ghost group).
      r.setAttribute("vector-effect", "non-scaling-stroke");
      r.setAttribute("opacity", "0.6");
      r.setAttribute("pointer-events", "none");
      this.ghost.appendChild(r);
      this.ghostRect = r;
    }
    this.ghostRect.style.display = "";
    this.ghostRect.setAttribute("x", String(Math.min(a.x, b.x)));
    this.ghostRect.setAttribute("y", String(Math.min(a.y, b.y)));
    this.ghostRect.setAttribute("width", String(Math.abs(b.x - a.x)));
    this.ghostRect.setAttribute("height", String(Math.abs(b.y - a.y)));
  }

  private hideGhostRect(): void {
    if (this.ghostRect !== null) this.ghostRect.style.display = "none";
  }
}

/** Resizes a glyph shape to a bounding box of `w`×`h`, keeping its kind. */
function sizedShape(shape: NodeShape, w: number, h: number): GlyphShape {
  if (shape.kind === "ellipse") {
    return { kind: "ellipse", rx: w / 2, ry: h / 2 };
  }
  return { ...shape, width: w, height: h };
}
