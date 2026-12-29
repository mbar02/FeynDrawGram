/* =============================================================================
 * ui/toolbar.ts — Behavior for the STATIC toolbar markup
 * -----------------------------------------------------------------------------
 * The tool buttons are written into index.html AT BUILD TIME by
 * build/codegen.mjs. This module does NOT build any button markup; it attaches
 * behavior to what is already in the DOM and uses only DATA from the generated
 * module (ts/generated/toolbar.gen.ts):
 *   - TOOLBAR_TOOLS   descriptors (id, label, shortcut) for labels + hotkeys.
 *
 * Responsibilities:
 *   - track the active tool and reflect it via aria-pressed;
 *   - resolve labels and register single-key shortcuts;
 *   - notify the rest of the UI via a callback.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { ToolId } from "../types.js";
import { TOOLBAR_TOOLS } from "../generated/toolbar.gen.js";

/** Looks up a human-readable label for a tool id (from generated data). */
export function toolLabel(id: ToolId): string {
  return TOOLBAR_TOOLS.find((t) => t.id === id)?.label ?? id;
}

/** Callback invoked when the user changes tool. */
export type ToolChangeHandler = (tool: ToolId) => void;

export class Toolbar {
  private active: ToolId = "select";

  constructor(
    private readonly root: HTMLElement,
    private readonly onChange: ToolChangeHandler,
  ) {
    this.root.addEventListener("click", this.handleClick);
    document.addEventListener("keydown", this.handleShortcut);

    this.syncPressedState();
  }

  /** Currently selected tool. */
  get activeTool(): ToolId {
    return this.active;
  }

  /** Sets the active tool programmatically (e.g. from a shortcut). */
  setActive(tool: ToolId): void {
    if (tool === this.active) return;
    this.active = tool;
    this.syncPressedState();
    this.onChange(tool);
  }

  /** Delegated click on the tool buttons. */
  private handleClick = (ev: MouseEvent): void => {
    const target = (ev.target as HTMLElement).closest<HTMLButtonElement>(
      "[data-tool]",
    );
    if (!target) return;
    const tool = target.dataset.tool as ToolId | undefined;
    if (tool) this.setActive(tool);
  };

  /** Single-key tool shortcuts (e.g. "V", "L"). */
  private handleShortcut = (ev: KeyboardEvent): void => {
    // Ignore when typing into a field or using modifiers (menu owns those).
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const tag = (ev.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const key = ev.key.toLowerCase();
    const desc = TOOLBAR_TOOLS.find(
      (t) => t.shortcut && t.shortcut.toLowerCase() === key,
    );
    if (!desc) return;
    ev.preventDefault();
    this.setActive(desc.id as ToolId);
  };

  /** Aligns aria-pressed with the current state. */
  private syncPressedState(): void {
    const buttons =
      this.root.querySelectorAll<HTMLButtonElement>("[data-tool]");
    buttons.forEach((btn) => {
      btn.setAttribute(
        "aria-pressed",
        String(btn.dataset.tool === this.active),
      );
    });
  }
}
