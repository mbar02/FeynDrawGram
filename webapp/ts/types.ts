/* =============================================================================
 * types.ts — Small shared UI types
 * -----------------------------------------------------------------------------
 * Value types (Point, Color) live in ts/core/. Object types and their editable
 * properties live in the schema (ts/core/objects.ts). This file keeps only the
 * few cross-cutting UI types that do not belong to either.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { ObjectType } from "./core/objects.js";

/**
 * Identifiers of the toolbar tools. One tool per scene object type, plus the
 * non-creating navigation tools "select" and "pan" (grab-to-move the view).
 * Adding a scene type adds its tool.
 *
 * Quick presets (e.g. a wavy edge = "photon") are NOT tools: they live in
 * ts/core/presets.ts and are offered by a separate contextual menu.
 */
export type ToolId = "select" | "pan" | ObjectType;

/** How much of the interface is shown (see ts/ui/editor-mode.ts). */
export type EditorMode = "quick" | "advanced";

/** Color theme mode chosen by the user. */
export type ThemeMode = "light" | "dark" | "system";

declare global {
  interface ImportMeta {
    /** Set by build/dist.mjs only: `true` in the release build, else absent. */
    readonly release?: true;
  }
}
