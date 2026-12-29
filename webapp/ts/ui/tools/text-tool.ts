/* =============================================================================
 * ui/tools/text-tool.ts — Click to place a text label, or edit an existing one
 * -----------------------------------------------------------------------------
 * Clicking empty canvas opens the reusable text-prompt modal to INSERT a label;
 * clicking an existing text object opens it pre-filled to EDIT that label. The
 * modal is in ts/ui/dialog.ts. Empty/cancelled input is a no-op. Default
 * alignment is center/center.
 *
 * Content is Typst/LaTeX source. How a new label is displayed (raw source or
 * MathJax) depends on the editor mode.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type {
  Scene,
  SceneObject,
  TextMode,
} from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import { promptText } from "../dialog.js";

type TextObject = Extract<SceneObject, { type: "text" }>;

export class TextTool implements ToolHandler {
  readonly id = "text" as const;

  constructor(
    private readonly scene: Scene,
    /** The text mode of a new label, asked when it is created. */
    private readonly newTextMode: () => TextMode,
  ) {}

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
    const mode = this.newTextMode();
    const title =
      mode === "mathJax" ? "Text content ($…$ for formulas)" : "Text content";
    const content = await promptText(title, "label");
    if (content === null || content === "") return;
    const obj: SceneObject = {
      type: "text",
      id: "",
      position: p,
      alignX: "center",
      alignY: "center",
      content,
      mode,
    };
    this.scene.addObject(obj);
  }

  /** Resolves the event target to a text scene object, or null. */
  private textFromEvent(ev: PointerEvent): TextObject | null {
    const target = (ev.target as Element).closest<SVGElement>("[data-id]");
    const id = target?.getAttribute("data-id");
    if (!id) return null;
    const obj = this.scene.getObject(id);
    return obj?.type === "text" ? obj : null;
  }
}
