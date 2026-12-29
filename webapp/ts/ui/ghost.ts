/* =============================================================================
 * ui/ghost.ts — The live preview of a tool
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/** The one translucent element a tool shows under the cursor. */
export class GhostPreview {
  private element: SVGElement | null = null;

  constructor(
    private readonly layer: SVGGElement,
    private readonly opacity = 0.7,
  ) {}

  /** Shows `element` in place of the previous one. */
  show(element: SVGElement): void {
    this.clear();
    element.setAttribute("opacity", String(this.opacity));
    this.layer.appendChild(element);
    this.element = element;
  }

  clear(): void {
    this.element?.remove();
    this.element = null;
  }
}
