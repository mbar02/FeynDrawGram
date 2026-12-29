/* =============================================================================
 * ui/id-set.ts — Set operations on ordered lists of ids
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/**
 * Toggles `ids` in `base`: the ones already there are dropped, the others are
 * appended. Survivors keep their order. This is what Shift does to a selection.
 */
export function toggled(
  base: readonly string[],
  ids: readonly string[],
): string[] {
  return [
    ...base.filter((id) => !ids.includes(id)),
    ...ids.filter((id) => !base.includes(id)),
  ];
}
