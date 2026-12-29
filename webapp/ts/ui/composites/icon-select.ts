/* =============================================================================
 * ui/composites/icon-select.ts — Dropdown that shows an ICON + label per option
 * -----------------------------------------------------------------------------
 * A native <select> can't render SVG in its options, so this is a small custom
 * dropdown: a trigger button (icon + label + caret) and a popup listbox of
 * icon+label rows. Used by the property panel's preset bar and the node/edge
 * TYPE selectors so each choice shows the same themed icon as the menubar.
 *
 * The icon markup comes from ts/generated/icons.gen.ts (ICON_SVG), produced by
 * build/codegen.mjs from icons/*.svg — the browser can't read the SVG files.
 *
 * Interaction: click the trigger to open; click a row (or Enter) to pick; click
 * outside or press Escape to close. `oneShot` keeps the trigger on its
 * placeholder after a pick (the preset bar "apply" menu); otherwise the trigger
 * reflects the current value.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { ICON_SVG } from "../../generated/icons.gen.js";

interface IconOption<V extends string> {
  value: V;
  label: string;
  /** Icon name (key into ICON_SVG); undefined/omitted → a textless row. */
  icon?: string | undefined;
}

interface IconSelectOpts {
  placeholder?: string;
  /** One-shot "apply" menu: trigger stays on the placeholder after a pick. */
  oneShot?: boolean;
}

/** A span with the inline SVG for an icon name (empty if unknown). */
function iconSpan(name: string | undefined): HTMLElement {
  const span = document.createElement("span");
  span.className = "fdg-iconselect__icon";
  const svg = name ? ICON_SVG[name] : undefined;
  if (svg) span.innerHTML = svg;
  return span;
}

export function iconSelect<V extends string>(
  options: ReadonlyArray<IconOption<V>>,
  current: V | null,
  onChange: (value: V) => void,
  opts: IconSelectOpts = {},
): HTMLElement {
  const root = document.createElement("div");
  root.className = "fdg-iconselect";

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "fdg-iconselect__trigger";
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");

  const menu = document.createElement("ul");
  menu.className = "fdg-iconselect__menu";
  menu.setAttribute("role", "listbox");
  menu.hidden = true;

  let value: V | null = current;

  const renderTrigger = (): void => {
    trigger.replaceChildren();
    const sel = opts.oneShot
      ? null
      : options.find((o) => o.value === value) ?? null;
    trigger.appendChild(iconSpan(sel?.icon));
    const label = document.createElement("span");
    label.className = "fdg-iconselect__label";
    label.textContent = sel ? sel.label : opts.placeholder ?? "Select…";
    const caret = document.createElement("span");
    caret.className = "fdg-iconselect__caret";
    caret.textContent = "▾";
    caret.setAttribute("aria-hidden", "true");
    trigger.append(label, caret);
  };

  const buildMenu = (): void => {
    menu.replaceChildren();
    for (const o of options) {
      const li = document.createElement("li");
      li.className = "fdg-iconselect__option";
      li.setAttribute("role", "option");
      if (!opts.oneShot && o.value === value) {
        li.setAttribute("aria-selected", "true");
      }
      li.appendChild(iconSpan(o.icon));
      const label = document.createElement("span");
      label.className = "fdg-iconselect__label";
      label.textContent = o.label;
      li.appendChild(label);
      li.addEventListener("click", () => {
        value = o.value;
        if (!opts.oneShot) renderTrigger();
        close();
        onChange(o.value);
      });
      menu.appendChild(li);
    }
  };

  const onDocPointer = (e: PointerEvent): void => {
    if (!root.contains(e.target as Node)) close();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      close();
      trigger.focus();
    }
  };

  const open = (): void => {
    buildMenu();
    menu.hidden = false;
    // The menu is absolutely positioned inside the side panel's scrolling
    // section: near the bottom of a section (e.g. a marker's Preset / Shape
    // menu) it would open into the clipped area and swallow clicks. It counts
    // toward the section's scrollable overflow, so scroll it into view.
    menu.scrollIntoView({ block: "nearest" });
    trigger.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onDocPointer, true);
    document.addEventListener("keydown", onKey, true);
  };
  function close(): void {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onDocPointer, true);
    document.removeEventListener("keydown", onKey, true);
  }

  trigger.addEventListener("click", () => (menu.hidden ? open() : close()));

  root.append(trigger, menu);
  renderTrigger();

  return root;
}
