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
 * ========================================================================== */

import { rgba, type Color } from "./color.js";
import type {
  Curvature,
  Filling,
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

/** A solid 1.5 pt black line — the default stroke for edges, nodes, markers. */
export const DEFAULT_STROKE: Stroke = {
  kind:  "line",
  width: 1.5,
  style: { kind: "solid" },
  color: BLACK,
  cap:   "round",
};

/** No fill. */
export const DEFAULT_FILLING: Filling = { kind: "none" };

/* An arrow glyph (node OR marker) is a solid arrowhead: no outline, opaque
 * black fill. Applied when a glyph's shape is switched TO "arrow" so it reads
 * as an arrow by default (its size default — 12×8 pt — lives in the shape
 * editor). */
export const ARROW_STROKE: Stroke = { kind: "none" };
export const ARROW_FILLING: Filling = { kind: "color", color: BLACK };

/** Arc with zero sagitta = a straight segment. */
export const DEFAULT_CURVATURE: Curvature = { kind: "arc", sagitta: 0 };

/** A plain straight line. */
export const DEFAULT_LINE_TYPE: LineType = { kind: "straight" };

/** A single (not double) strand. */
export const DEFAULT_MULTIPLICITY: Multiplicity = { kind: "single" };

/* -------------------------------------------------------------------------- */
/* Per-kind line defaults (the "blank" look when a kind is first chosen)      */
/* -----------------------------------------------------------------------------
 * Used by the line-type editor when the user switches the Kind select to a
 * non-straight variant. They are the NEUTRAL look for that kind; the quick
 * presets (presets.ts) override them with a physics-specific look.
 * -------------------------------------------------------------------------- */

/** Neutral wavy line (photon-like) seeded when switching Kind → Wavy. */
export const DEFAULT_WAVY: LineType = {
  kind:       "wavy",
  amplitude:  8,
  phaseStart: WAVE_PHASE_START,
  phaseEnd:   0,
  wavelength: 20,
};

/** Neutral springy line (gluon-like) seeded when switching Kind → Springy. */
export const DEFAULT_SPRINGY: LineType = {
  kind:       "springy",
  amplitudeX: 10,
  amplitudeY: 10,
  phaseStart: WAVE_PHASE_START,
  phaseEnd:   0,
  wavelength: 16,
};
