/* =============================================================================
 * core/defaults.ts — Single source of truth for default values & constants
 * -----------------------------------------------------------------------------
 * Every default object look and every "magic" visual constant lives HERE, once.
 * Before this module the same numbers were written in several places — the
 * schema (objects.ts), the quick presets (presets.ts), the composite editors
 * (e.g. line-type-editor.ts), and the v1 importer (import-v1.ts) — and they had
 * already drifted (the importer set a wave's starting phase to 0 while the
 * presets used 180). Pulling them together means a default is defined in ONE
 * place and referenced everywhere; changing it changes every consumer at once.
 *
 * The structural defaults (DEFAULT_STROKE etc.) feed the schema's field
 * `default`s; the per-kind line defaults (DEFAULT_WAVY/DEFAULT_SPRINGY) feed
 * the line-type editor's "switch to this kind" seed; presets and the v1
 * importer reference the colors, the wave phase, and the stroke from here too.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { rgba, type Color } from "./color.js";
import type {
  Curvature,
  Filling,
  GlyphShape,
  LineType,
  Multiplicity,
  Stroke,
} from "./values.js";

/* -------------------------------------------------------------------------- */
/* Colors                                                                     */
/* -------------------------------------------------------------------------- */

/** Pure black — the conventional ink color for Feynman diagrams. */
export const BLACK: Color = rgba(0, 0, 0);

/** Pure white — the conventional default fill for outlined glyphs. */
export const WHITE: Color = rgba(255, 255, 255);

/* -------------------------------------------------------------------------- */
/* Named scalar constants                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The conventional STARTING phase (degrees) of a QFT wave/coil line — photon,
 * gluon, graviton. v1 had no phase concept, so importing one uses THIS, not 0
 * (owner spec: "starting phase must be 180deg for gluons").
 */
export const WAVE_PHASE_START = 180;

/* -------------------------------------------------------------------------- */
/* Structural composite defaults (feed the schema's field defaults)           */
/* -------------------------------------------------------------------------- */

/* Default SIZES (owner spec 2026-12-23): the default stroke is 1 pt and every
 * other default dimension is scaled to match (≈ ×2/3 of the old 1.5 pt set),
 * rounded to readable values — multiples of 0.25/0.5 pt, never a raw ×2/3. */

/** A solid 1 pt black line — the default stroke for edges, nodes, markers. */
export const DEFAULT_STROKE: Extract<Stroke, { kind: "line" }> = {
  kind:  "line",
  width: 1,
  style: { kind: "solid" },
  color: BLACK,
  cap:   "round",
};

/** Font size (pt) of a text label. */
export const DEFAULT_FONT_SIZE = 12;

/** Color of the fill of a new path: translucent, so it is visible at once and
 *  does not hide what is under it. */
export const PATH_FILL_COLOR: Color = rgba(200, 230, 255, 0.5);

/** No fill. */
export const DEFAULT_FILLING: Filling = { kind: "none" };

/** Dash / dot period of a non-solid stroke style when first chosen. */
export const DEFAULT_DASH_LENGTH = 4;

/* An arrow glyph (node OR marker) is a solid arrowhead: no outline, opaque
 * black fill, 9×6 pt (3:2). Applied when a glyph's shape is switched TO
 * "arrow" so it reads as an arrow by default. */
export const ARROW_SHAPE: Extract<GlyphShape, { kind: "arrow" }> = {
  kind: "arrow",
  width: 9,
  height: 6,
};
export const ARROW_STROKE: Stroke = { kind: "none" };
export const ARROW_FILLING: Filling = { kind: "color", color: BLACK };

/** Radius of an odot's center dot when the shape leaves `dotRadius` unset.
 *  Same value as `default_odot_dot_radius` in engine/src/objects.rs. */
export const ODOT_DOT_RADIUS = 1;

/** Arc with zero sagitta = a straight segment. */
export const DEFAULT_CURVATURE: Curvature = { kind: "arc", sagitta: 0 };

/** A plain straight line. */
export const DEFAULT_LINE_TYPE: LineType = { kind: "straight" };

/** A single (not double) strand. */
export const DEFAULT_MULTIPLICITY: Multiplicity = { kind: "single" };

/** A double strand (graviton): centre-to-centre spacing 2 pt, i.e. a 1 pt gap
 *  between two default 1 pt strokes. */
export const DEFAULT_DOUBLE: Multiplicity = { kind: "double", spacing: 2 };

/* -------------------------------------------------------------------------- */
/* Per-kind line defaults (the "blank" look when a kind is first chosen)      */
/* -----------------------------------------------------------------------------
 * Used by the line-type editor when the user switches the Kind select to a
 * non-straight variant, and by the photon / gluon presets (presets.ts) — one
 * source for the standard wave/coil look.
 * -------------------------------------------------------------------------- */

/** Neutral wavy line (photon-like) seeded when switching Kind → Wavy. */
export const DEFAULT_WAVY: LineType = {
  kind:       "wavy",
  amplitude:  2.5,
  phaseStart: WAVE_PHASE_START,
  phaseEnd:   0,
  wavelength: 7,
};

/** Neutral springy line (gluon-like) seeded when switching Kind → Springy. */
export const DEFAULT_SPRINGY: LineType = {
  kind:       "springy",
  amplitudeX: 2.5,
  amplitudeY: 2.5,
  phaseStart: WAVE_PHASE_START,
  phaseEnd:   0,
  wavelength: 7,
};
