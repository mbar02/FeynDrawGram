/* =============================================================================
 * types.ts — Small shared UI types
 * -----------------------------------------------------------------------------
 * Value types (Point, Color) live in ts/core/. Object types and their editable
 * properties live in the schema (ts/core/objects.ts). This file keeps only the
 * few cross-cutting UI types that do not belong to either.
 * ========================================================================== */

import type { ObjectType } from "./core/objects.js";

/**
 * Identifiers of the toolbar tools. DERIVED from the schema: there is exactly
 * one tool per scene object type, plus "select" (which creates nothing). This
 * removes the old hand-maintained list — adding a scene type adds its tool.
 *
 * Quick presets (e.g. a wavy edge = "photon") are NOT tools: they live in
 * ts/core/presets.ts and are offered by a separate contextual menu.
 */
export type ToolId = "select" | ObjectType;

/** Color theme mode chosen by the user. */
export type ThemeMode = "light" | "dark" | "system";
