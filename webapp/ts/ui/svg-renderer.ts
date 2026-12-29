/* =============================================================================
 * ui/svg-renderer.ts — Keeps the canvas SVG in step with the scene
 * -----------------------------------------------------------------------------
 * Every action rebuilds the scene group once, however many objects it touched
 * (see coalesce.ts). HOW each object is drawn lives in ui/render/.
 *
 * Selected objects get the `fdg-selected` class, which CSS shows at half
 * opacity. Selection changes are not scene events, hence the second source.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Scene } from "../generated/wasm/engine.js";
import { coalesce } from "./coalesce.js";
import type { SelectionModel } from "./propertypanel.js";
import { drawObjects } from "./render/objects.js";

export class SvgRenderer {
  /** Repaints soon. Public for changes that come from neither the scene nor the
   *  selection, e.g. MathJax becoming available. */
  readonly repaint = coalesce(() => this.paint());

  constructor(
    private readonly scene: Scene,
    private readonly group: SVGGElement,
    selection: Pick<SelectionModel, "onSelectionChange">,
  ) {
    this.scene.subscribe(this.repaint);
    selection.onSelectionChange(this.repaint);
    this.paint();
  }

  private paint(): void {
    this.group.replaceChildren();
    const elements = drawObjects(
      this.group,
      this.scene.listObjects(),
      this.scene,
      "fdg-pat",
    );
    for (const id of this.scene.getSelection()) {
      elements.get(id)?.classList.add("fdg-selected");
    }
  }
}
