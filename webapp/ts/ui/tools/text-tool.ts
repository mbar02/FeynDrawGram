/* =============================================================================
 * ui/tools/text-tool.ts — Click to place a text label, or edit an existing one
 * -----------------------------------------------------------------------------
 * Clicking empty canvas opens the reusable text-prompt modal to INSERT a label;
 * clicking an existing text object opens it pre-filled to EDIT that label. The
 * modal (ts/ui/dialog.ts) replaced the old `window.prompt`. Empty/cancelled
 * input is a no-op. Default alignment is center/center.
 *
 * Content is Typst/LaTeX source — styling like color and font are expressed
 * inside the source rather than as separate object fields, by design.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type { Scene, SceneObject } from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import { promptText } from "../dialog.js";
import { mapsToObjects } from "../svg-renderer.js";

type TextObject = Extract<SceneObject, { type: "text" }>;

export class TextTool implements ToolHandler {
  readonly id = "text" as const;

  constructor(private readonly scene: Scene) {}

  onPointerDown(p: Point, ev: PointerEvent): void {
    // The prompt is async (a modal); fire-and-forget — the modal's backdrop
    // blocks canvas interaction until it's resolved.
    void this.run(p, this.textFromEvent(ev));
  }

  private async run(p: Point, existing: TextObject | null): Promise<void> {
    if (existing !== null) {
      const next = await promptText("Edit text", existing.content);
      if (next === null || next === "") return; // cancelled / cleared
      this.scene.updateText(existing.id, { content: next });
      return;
    }
    const content = await promptText("Text content", "label");
    if (content === null || content === "") return;
    const obj: SceneObject = {
      type: "text",
      id: "",
      position: p,
      alignX: "center",
      alignY: "center",
      content,
    };
    this.scene.addObject(obj);
  }

  /** Resolves the event target to a text scene object, or null. */
  private textFromEvent(ev: PointerEvent): TextObject | null {
    const target = (ev.target as Element).closest<SVGElement>("[data-id]");
    const id = target?.getAttribute("data-id");
    if (!id) return null;
    const raw = this.scene.getObject(id);
    if (raw == null) return null;
    const obj = mapsToObjects(raw) as SceneObject;
    return obj.type === "text" ? obj : null;
  }
}
