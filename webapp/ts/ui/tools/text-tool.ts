/* =============================================================================
 * ui/tools/text-tool.ts — Click to place a text label
 * -----------------------------------------------------------------------------
 * First iteration: a click opens a window.prompt for the content. Default
 * alignment center/center. Empty input cancels. A proper inline input editor
 * will replace prompt() once the rest of the canvas input is settled.
 *
 * Content is Typst/LaTeX source — styling like color and font are expressed
 * inside the source rather than as separate object fields, by design.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type { Scene, SceneObject } from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";

export class TextTool implements ToolHandler {
  readonly id = "text" as const;

  constructor(private readonly scene: Scene) {}

  onPointerDown(p: Point): void {
    const content = window.prompt("Text content:", "label");
    if (content === null || content === "") return;

    const obj: SceneObject = {
      type: "text",
      id: "",
      zIndex: 0,
      position: p,
      alignX: "center",
      alignY: "center",
      content,
    };
    this.scene.addObject(obj);
  }
}
