/* =============================================================================
 * core/values.ts — Composite (nested) value types — RE-EXPORTED from the engine
 * -----------------------------------------------------------------------------
 * The engine (Rust) is the single source of truth for the model. tsify emits
 * the matching TypeScript types into ts/generated/wasm/engine.d.ts whenever
 * `npm run build:wasm` runs.
 *
 * This file used to keep a hand-written copy of those types, which over time
 * drifted (e.g. "dashdot" here vs "dashDot" on the engine side) and caused
 * tsc to reject crossing the two definitions. To eliminate the drift once
 * and for all, ts/core/values.ts is now a thin RE-EXPORT layer over the
 * generated definitions: anything that imports from "ts/core/values" gets the
 * exact same types the engine speaks, no manual sync.
 *
 * Why keep this file at all? Two reasons. (1) It is the place every other
 * module imports from for value types — switching to the generated path
 * everywhere would touch a lot of files for little gain. (2) When we later
 * add UI-only helpers around those types (e.g. equality, formatting), this
 * file is the natural home.
 * ========================================================================== */

export type {
  CurveMarker,
  Curvature,
  EdgeRef,
  Filling,
  Glyph,
  GlyphShape,
  LineType,
  Multiplicity,
  Pattern,
  PatternKind,
  Stroke,
  StrokeStyle,
  Tangent,
} from "../generated/wasm/engine.js";
