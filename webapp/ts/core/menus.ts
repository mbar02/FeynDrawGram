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
      { label: "New", action: "file.new", shortcut: "Ctrl+N", icon: "file-plus" },
      { label: "Open…", action: "file.open", shortcut: "Ctrl+O", icon: "folder-open" },
      { separator: true },
      { label: "Save", action: "file.save", shortcut: "Ctrl+S", icon: "save" },
      { label: "Save As…", action: "file.saveAs", shortcut: "Ctrl+Shift+S" },
    ],
  },
  {
    label: "Edit",
    items: [
      { label: "Undo", action: "edit.undo", shortcut: "Ctrl+Z", icon: "undo" },
      { label: "Redo", action: "edit.redo", shortcut: "Ctrl+Y", icon: "redo" },
      { separator: true },
      { label: "Delete Selection", action: "edit.deleteSelection", shortcut: "Delete" },
    ],
  },
  {
    label: "Export",
    items: [
      { label: "LaTeX (TikZ)", action: "export.tikz", shortcut: "Ctrl+Shift+L", icon: "code" },
      { label: "Typst (CeTZ)", action: "export.cetz", shortcut: "Ctrl+Shift+T", icon: "code" },
      { separator: true },
      { label: "SVG Image", action: "export.svg", icon: "image" },
      { label: "JSON Project", action: "export.json", icon: "braces" },
    ],
  },
  {
    label: "Settings",
    items: [
      { header: true, label: "Theme" },
      { label: "Light", action: "settings.setTheme", value: "light", group: "theme" },
      { label: "Dark", action: "settings.setTheme", value: "dark", group: "theme" },
      { label: "System", action: "settings.setTheme", value: "system", group: "theme", checked: true },
    ],
  },
  {
    label: "Help",
    items: [
      { label: "Documentation", action: "help.docs" },
      { label: "About", action: "help.about" },
    ],
  },
] as const satisfies readonly MenuGroup[];

/** Extracts the action key from any menu item that has one. */
type ActionOf<T> = T extends { action: infer A extends string } ? A : never;

/** Union of every action key used in MENUS (drives the typed action map). */
export type ActionKey = ActionOf<(typeof MENUS)[number]["items"][number]>;
