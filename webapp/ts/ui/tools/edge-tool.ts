/* =============================================================================
 * ui/tools/edge-tool.ts — Two-click edge creation with a follow-cursor ghost
 * -----------------------------------------------------------------------------
 * First click records the start point and shows a faint line from start to
 * the cursor; second click commits the edge and clears the ghost. Escape
 * cancels at any time. Switching tool also cancels (onDeactivate).
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type { EdgePatch, Scene } from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import type { ToolPresets } from "../tool-presets.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export class EdgeTool implements ToolHandler {
  readonly id = "edge" as const;

  private start: Point | null = null;
  private ghostLine: SVGLineElement | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly ghost: SVGGElement,
    private readonly presets: ToolPresets,
  ) {}

  onPointerDown(p: Point): void {
    if (this.start === null) {
      this.start = p;
      this.ghostLine = this.makeGhost(p);
      this.ghost.appendChild(this.ghostLine);
    } else {
      // Same pattern as NodeTool: create the edge with default geometry,
      // then apply the active preset (if any) as a single-gesture follow-
      // up so undo collapses "draw edge with preset" into one step.
      const preset = this.presets.get("edge");
      if (preset === null) {
        this.scene.createEdge(this.start, p);
      } else {
        this.scene.beginGesture();
        try {
          const id = this.scene.createEdge(this.start, p);
          this.scene.updateEdge(id, preset.values as EdgePatch);
        } finally {
          this.scene.endGesture();
        }
      }
      this.cancel();
    }
  }

  onPointerMove(p: Point): void {
    if (this.ghostLine === null) return;
    this.ghostLine.setAttribute("x2", String(p.x));
    this.ghostLine.setAttribute("y2", String(p.y));
  }

  onKey(ev: KeyboardEvent): boolean {
    if (ev.key === "Escape" && this.start !== null) {
      this.cancel();
      return true;
    }
    return false;
  }

  onDeactivate(): void {
    this.cancel();
  }

  /* -------- internals ------------------------------------------------------ */

  private cancel(): void {
    if (this.ghostLine !== null) {
      this.ghostLine.remove();
      this.ghostLine = null;
    }
    this.start = null;
  }

  private makeGhost(p: Point): SVGLineElement {
    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("x1", String(p.x));
    line.setAttribute("y1", String(p.y));
    line.setAttribute("x2", String(p.x));
    line.setAttribute("y2", String(p.y));
    line.setAttribute("stroke", "currentColor");
    line.setAttribute("stroke-width", "2");
    line.setAttribute("stroke-dasharray", "4 4");
    line.setAttribute("opacity", "0.5");
    line.setAttribute("pointer-events", "none");
    return line;
  }
}
