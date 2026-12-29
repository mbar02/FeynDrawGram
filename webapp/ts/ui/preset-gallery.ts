/* =============================================================================
 * ui/preset-gallery.ts — All the presets at a glance (quick mode)
 * -----------------------------------------------------------------------------
 * One tile per preset, grouped by object type. It only shows the presets and
 * reports the picked one: the property panel decides what a pick does.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { ObjectType } from "../core/objects.js";
import { presetsFor } from "../core/presets.js";
import { ICON_SVG } from "../generated/icons.gen.js";
import type { PropValue } from "./propertypanel.js";

/** The property values a preset sets. */
export type PresetValues = Record<string, PropValue>;

interface PresetGallerySpec {
  /** Whether the preset is the look in use, so its tile shows as pressed. */
  isActive(type: ObjectType, values: PresetValues): boolean;
  onPick(type: ObjectType, values: PresetValues): void;
}

const GROUPS: ReadonlyArray<{ type: ObjectType; title: string }> = [
  { type: "edge", title: "Lines" },
  { type: "node", title: "Vertices" },
];

export function createPresetGallery(spec: PresetGallerySpec): HTMLElement {
  const gallery = document.createElement("div");
  gallery.className = "fdg-preset-gallery";

  for (const { type, title } of GROUPS) {
    const heading = document.createElement("h3");
    heading.className = "fdg-preset-gallery__title";
    heading.textContent = title;

    const grid = document.createElement("div");
    grid.className = "fdg-preset-gallery__grid";
    for (const preset of presetsFor(type)) {
      const values = preset.values as PresetValues;

      const icon = document.createElement("span");
      icon.className = "fdg-preset-tile__icon";
      icon.innerHTML = ICON_SVG[preset.icon ?? ""] ?? "";
      const label = document.createElement("span");
      label.textContent = preset.label;

      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "fdg-preset-tile";
      tile.setAttribute("aria-pressed", String(spec.isActive(type, values)));
      tile.append(icon, label);
      tile.addEventListener("click", () => spec.onPick(type, values));
      grid.appendChild(tile);
    }
    gallery.append(heading, grid);
  }
  return gallery;
}
