/* =============================================================================
 * ui/actions.ts — Typed action map for menu commands
 * -----------------------------------------------------------------------------
 * Each menu entry names an action via a key (ts/core/menus.ts). Here we bind
 * every key to a real function. The map type is Record<ActionKey, ActionHandler>,
 * so the compiler guarantees:
 *   - every action key used in the menus has a handler;
 *   - there are no handlers for keys that no menu uses.
 * This removes the "stringly-typed, missing at runtime" failure mode.
 * ========================================================================== */

import type { ActionKey } from "../core/menus.js";
import type { ThemeController } from "./theme.js";
import type { ThemeMode } from "../types.js";

/** A menu action handler. `value` is the optional payload from the entry. */
export type ActionHandler = (value: string | null) => void;

/** The complete, statically-checked map from action key to handler. */
export type ActionMap = Record<ActionKey, ActionHandler>;

/** Dependencies the actions need to do their work. */
export interface ActionDeps {
  theme: ThemeController;
}

/**
 * Builds the action map. The explicit ActionMap return type is what makes the
 * compiler enforce key/handler completeness against the menus.
 */
export function buildActions(deps: ActionDeps): ActionMap {
  const todo =
    (name: string): ActionHandler =>
    () =>
      console.info(`[action] ${name} (not implemented yet)`);

  return {
    "file.new": todo("file.new"),
    "file.open": todo("file.open"),
    "file.save": todo("file.save"),
    "file.saveAs": todo("file.saveAs"),
    "edit.undo": todo("edit.undo"),
    "edit.redo": todo("edit.redo"),
    "edit.deleteSelection": todo("edit.deleteSelection"),
    "export.tikz": todo("export.tikz"),
    "export.cetz": todo("export.cetz"),
    "export.svg": todo("export.svg"),
    "export.json": todo("export.json"),
    "help.docs": todo("help.docs"),
    "help.about": todo("help.about"),
    "settings.setTheme": (value) => {
      if (value === "light" || value === "dark" || value === "system") {
        deps.theme.set(value satisfies ThemeMode);
      }
    },
  };
}
