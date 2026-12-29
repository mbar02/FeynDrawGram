/* =============================================================================
 * core/menus.ts — Single source of truth for the menubar
 * -----------------------------------------------------------------------------
 * Defines the menubar structure as typed TS data. From it we derive:
 *   - the static markup, injected into index.html at build time by the codegen
 *     (which transpiles this file with esbuild to read MENUS — see
 *     build/codegen.mjs);
 *   - the ActionKey union: every entry's `action` must be one of these keys,
 *     and the typed action map (ts/ui/actions.ts) must provide a handler for
 *     each, so the compiler guarantees actions and handlers stay in sync.
 *
 * Functions do NOT live here (this is data the codegen reads): an entry names
 * its action via a key, resolved to a real function in ts/ui/actions.ts.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/** A divider line inside a dropdown. */
interface MenuSeparator {
  separator: true;
}

/** A non-interactive section title inside a dropdown. */
interface MenuHeader {
  header: true;
  label: string;
}

/** A clickable entry that triggers an action. */
interface MenuCommand {
  label: string;
  /** Action key resolved to a handler in ts/ui/actions.ts. */
  action: string;
  /** Optional keyboard shortcut, e.g. "Ctrl+S". */
  shortcut?: string;
  /** Optional icon name (see build/icons.mjs). */
  icon?: string;
  /** Radio group name; entries sharing it are mutually exclusive. */
  group?: string;
  /** Payload passed to the handler (e.g. the theme value). */
  value?: string;
  /** Initial checked state for a radio entry. */
  checked?: boolean;
}

/** Any item within a dropdown. */
type MenuItem = MenuCommand | MenuSeparator | MenuHeader;

/** A top-level menubar group (e.g. "File"). */
interface MenuGroup {
  label: string;
  items: readonly MenuItem[];
}

/**
 * The menubar definition. `as const` keeps literal types so ActionKey is a
 * precise union of the action strings actually used below.
 */
export const MENUS = [
  {
    label: "File",
    items: [
      {
        label:    "New",
        action:   "file.new",
        shortcut: "Ctrl+N",
        icon:     "file-plus",
      },
      {
        label:    "Open",
        action:   "file.open",
        shortcut: "Ctrl+O",
        icon:     "file-open",
      },
      {
        label:    "Save",
        action:   "file.save",
        shortcut: "Ctrl+S",
        icon:     "file-save",
      },
      { separator: true },
      {
        label:  "SVG Image",
        action: "export.svg",
        icon:   "export-svg",
      },
      {
        label:  "PNG Image",
        action: "export.png",
        icon:   "export-png",
      },
      {
        label:  "PDF (Print)",
        action: "export.pdf",
        icon:   "export-pdf",
      },
      { separator: true },
      // Both are direct code exports. Typst downloads a .tfdg (project JSON +
      // each mathJax label's rendered SVG), imported with #feyndrawgram(json…).
      // LaTeX downloads a .tex in the FeynDrawGram command format.
      {
        label:  "Typst Export",
        action: "export.cetz",
        icon:   "use-typst",
      },
      {
        label:  "LaTeX Export",
        action: "export.tikz",
        icon:   "use-latex",
      },
    ],
  },
  {
    label: "Edit",
    items: [
      {
        label:    "Undo",
        action:   "edit.undo",
        shortcut: "Ctrl+Z",
        icon:     "undo",
      },
      {
        label:    "Redo",
        action:   "edit.redo",
        shortcut: "Ctrl+Shift+Z",
        icon:     "redo",
      },
      { separator: true },
      {
        label:    "Cut",
        action:   "edit.cut",
        shortcut: "Ctrl+X",
        icon:     "edit-cut",
      },
      {
        label:    "Copy",
        action:   "edit.copy",
        shortcut: "Ctrl+C",
        icon:     "edit-copy",
      },
      {
        label:    "Paste",
        action:   "edit.paste",
        shortcut: "Ctrl+V",
        icon:     "edit-paste",
      },
      { separator: true },
      {
        label:    "Delete Selection",
        action:   "edit.deleteSelection",
        shortcut: "Delete",
        icon:     "delete",
      },
    ],
  },
  {
    label: "View",
    items: [
      {
        label:    "Center page",
        action:   "view.centerpage",
        shortcut: "Alt+c",
        icon:     "view-center",
      },
      { separator: true },
      {
        label:  "Reset zoom",
        action: "view.resetzoom",
        icon:   "view-zoomreset",
      },
      {
        label:    "Zoom: 100%",
        action:   "view.zoom100",
        shortcut: "Alt+r",
        icon:     "view-zoom100",
      },
      {
        label:    "Zoom: +10%",
        action:   "view.zoom10p",
        shortcut: "Alt+i",
        icon:     "view-zoom10p",
      },
      {
        label:    "Zoom: -10%",
        action:   "view.zoom10m",
        shortcut: "Alt+o",
        icon:     "view-zoom10m",
      },
    ],
  },
  {
    label: "Theme",
    items: [
      {
        label:  "Light",
        action: "settings.setTheme",
        value:  "light",
        group:  "theme",
        icon:   "theme-light",
      },
      {
        label:  "Dark",
        action: "settings.setTheme",
        value:  "dark",
        group:  "theme",
        icon:   "theme-dark",
      },
      {
        label:   "System",
        action:  "settings.setTheme",
        value:   "system",
        group:   "theme",
        checked: true,
        icon:    "theme-system",
      },
    ],
  },
  {
    label: "Help",
    items: [
      {
        label:    "Documentation",
        shortcut: "F1",
        action:   "help.docs",
        icon:     "docs"
      },
      {
        label:    "About",
        action:   "help.about",
        icon:     "info"
      },
    ],
  },
] as const satisfies readonly MenuGroup[];

/** Extracts the action key from any menu item that has one. */
type ActionOf<T> = T extends { action: infer A extends string } ? A : never;

/** Union of every action key used in MENUS (drives the typed action map). */
export type ActionKey = ActionOf<(typeof MENUS)[number]["items"][number]>;
