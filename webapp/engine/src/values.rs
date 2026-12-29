/* =============================================================================
 * engine/src/values.rs — Composite value types (source of truth)
 * -----------------------------------------------------------------------------
 * These are the SINGLE source of truth: tsify generates the matching TypeScript
 * types from them (re-exported by ts/core/values.ts).
 *
 * Discriminated unions use serde's internal tag "kind" so they serialize to
 * { "kind": "...", ... }, the shape of a TS discriminated union.
 *
 * Field naming: serde renames to camelCase so the JS side sees `dashLength`,
 * `phaseStart`, etc., matching JS conventions while Rust keeps snake_case.
 *
 * Copyright (C) 2026 Martino Barbieri
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

use serde::{Deserialize, Serialize};
use tsify::Tsify;

/* -------------------------------------------------------------------------- */
/* Color & Point                                                              */
/* -------------------------------------------------------------------------- */

/// An RGBA color. Channels r,g,b are 0..=255; a is 0.0..=1.0.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
pub struct Color {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: f64,
}

/// A point in canvas coordinates (the SVG's system).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

/* -------------------------------------------------------------------------- */
/* Stroke                                                                     */
/* -------------------------------------------------------------------------- */

/// Dash appearance. The dash unit (`length`) lives in the style itself, so a
/// solid line cannot carry a meaningless length.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StrokeStyle {
    Solid,
    Dashed { length: f64 },
    Dotted { length: f64 },
    /// Alternating long/short dashes (TikZ "dash dot").
    DashDot { length: f64 },
}

/// The shape of a line's END CAPS. Maps 1:1 onto SVG `stroke-linecap`:
///   - `Round`  → "round"  (default): a half-disc beyond each endpoint;
///   - `Square` → "square" (wide): a half-square projecting beyond the endpoint;
///   - `Butt`   → "butt"   (short/flat): the stroke ends exactly at the endpoint.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify, Default)]
#[serde(rename_all = "camelCase")]
pub enum LineCap {
    #[default]
    Round,
    Square,
    Butt,
}

/// A stroke. `None` means no outline is drawn at all.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Stroke {
    None,
    #[serde(rename_all = "camelCase")]
    Line {
        width: f64,
        style: StrokeStyle,
        color: Color,
        /// End-cap shape. `#[serde(default)]` keeps pre-cap saved scenes
        /// loadable (they deserialize to `LineCap::Round`).
        #[serde(default)]
        cap: LineCap,
    },
}

/* -------------------------------------------------------------------------- */
/* Pattern                                                                    */
/* -------------------------------------------------------------------------- */

/// The repeating motif of a pattern fill.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub enum PatternKind {
    Checkerboard,
    Dots,
    /// One family of parallel lines (hatching).
    Lines,
    /// Two crossing families of parallel lines (a mesh of X shapes).
    Crosshatch,
}

/// A repeating fill. The background shows between the decorations.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Pattern {
    pub kind: PatternKind,
    pub background: Color,
    pub color: Color,
    pub size: f64,
    pub spacing: f64,
    pub angle: f64,
}

/* -------------------------------------------------------------------------- */
/* Filling                                                                    */
/* -------------------------------------------------------------------------- */

/// An area fill: nothing, a flat color, or a repeating pattern.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Filling {
    None,
    Color { color: Color },
    Pattern { pattern: Pattern },
}

/* -------------------------------------------------------------------------- */
/* Glyph shape                                                                */
/* -------------------------------------------------------------------------- */

/// The predefined silhouettes a glyph (node / curve marker) can take. Each
/// variant carries its OWN dimensions, picked to match the natural geometry of
/// the shape: ellipses use `rx`/`ry` (half-axes), rectangle-shaped silhouettes
/// use `width`/`height` (full side lengths). This replaces the older uniform
/// `scale_x`/`scale_y` pair that lived on `Glyph` and applied via `scale(...)`
/// on the rendering group — that approach blew up the stroke width together
/// with the shape. Now each variant is drawn at its declared dimensions
/// directly, so the stroke stays at its intrinsic width regardless of the
/// glyph's size.
///
/// "Cross / Otimes / Ocross / Boxcross / Arrow" inherit width/height even
/// when their natural axis of symmetry suggests a single radius — having two
/// independent dimensions lets the user squish them like any other shape.
/// A custom source-defined shape is intentionally not modeled yet.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GlyphShape {
    /// Filled / outlined ellipse with half-axes `rx`, `ry`. Use rx == ry for
    /// a circle.
    Ellipse { rx: f64, ry: f64 },
    /// Two diagonal strokes inside an invisible bounding rectangle of size
    /// `width × height` (origin at the bbox center).
    Otimes { width: f64, height: f64 },
    /// Vertical + horizontal strokes inside an invisible bounding rectangle
    /// of size `width × height`. (Visually the "+ inscribed in a circle".)
    Ocross { width: f64, height: f64 },
    /// A circle with a solid dot at its center (⊙). Same width/height config as
    /// Otimes/Ocross; the renderer fills the center dot with the stroke color so
    /// it reads as a clear dot regardless of the glyph fill. `dot_radius` is the
    /// dot's radius in points — always CIRCULAR (independent of width/height),
    /// user-chosen. `#[serde(default)]` keeps pre-field files loading (missing →
    /// `default_odot_dot_radius`). The variant-level `rename_all` is needed
    /// because the enum-level one renames only the variant tags, not the
    /// fields: without it the key would be `dot_radius` instead of `dotRadius`.
    #[serde(rename_all = "camelCase")]
    Odot {
        width: f64,
        height: f64,
        #[serde(default = "default_odot_dot_radius")]
        dot_radius: f64,
    },
    /// Two diagonals only — no surrounding circle/box, just the X.
    Cross { width: f64, height: f64 },
    /// Filled / outlined rectangle of size `width × height`.
    Box { width: f64, height: f64 },
    /// A box with a cross inside.
    Boxcross { width: f64, height: f64 },
    /// Triangle pointing along the +x axis, with footprint `width × height`.
    Arrow { width: f64, height: f64 },
}

/// Serde/render default for `GlyphShape::Odot::dot_radius` (points).
fn default_odot_dot_radius() -> f64 {
    1.0
}

/* -------------------------------------------------------------------------- */
/* Line type                                                                  */
/* -------------------------------------------------------------------------- */

/// The geometric character of an edge's path, independent of its stroke.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LineType {
    Straight,
    #[serde(rename_all = "camelCase")]
    Wavy {
        amplitude: f64,
        phase_start: f64,
        phase_end: f64,
        wavelength: f64,
    },
    #[serde(rename_all = "camelCase")]
    Springy {
        amplitude_x: f64,
        amplitude_y: f64,
        phase_start: f64,
        phase_end: f64,
        wavelength: f64,
    },
}

/* -------------------------------------------------------------------------- */
/* Curvature                                                                  */
/* -----------------------------------------------------------------------------
 * How an edge curves between its endpoints. The DEFAULT and overwhelmingly
 * common case is a circular arc (a Feynman-style smooth curve through two
 * points); Bezier exists as an opt-in alternative for the rare cases where
 * the user wants to control the tangents at the endpoints (e.g. to match the
 * slope of another curve at a shared vertex).
 *
 *   Arc      one number: sagitta = the perpendicular distance from the
 *            chord's midpoint to the arc, signed. 0 = straight line. Positive
 *            and negative pick opposite sides of the chord. A marker beyond
 *            the ends (position < 0 or > 100) does not follow the circle: on
 *            any curve it goes straight on (see ui/render/marker.ts).
 *
 *   Bezier   two tangents, one per endpoint. Each tangent is a vector given
 *            as (angle, length): angle in degrees from +x axis, length is the
 *            "strength" with which the curve leaves/enters that endpoint.
 *            This shape is friendly to UI drag (the user grabs an endpoint's
 *            tangent handle and rotates/extends it) and to snap-to-parallel /
 *            snap-to-orthogonal to nearby tangents.
 * -------------------------------------------------------------------------- */

/// A direction + magnitude attached to an endpoint of a Bezier-curved edge.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Tangent {
    /// Direction of the tangent, in degrees from the +x axis.
    pub angle: f64,
    /// Length of the tangent vector (the "strength" of the curve).
    pub length: f64,
}

/// How an edge curves between its endpoints. Arc is the default; Bezier is an
/// opt-in for endpoint-tangent control.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Curvature {
    /// Circular arc. `sagitta` is the signed perpendicular distance from the
    /// chord's midpoint to the arc; 0 means a straight segment. The full-circle
    /// (loop) orientation lives on `Edge::angle`, not here.
    Arc { sagitta: f64 },
    /// Cubic Bezier driven by the tangents at the two endpoints.
    #[serde(rename_all = "camelCase")]
    Bezier {
        start_tangent: Tangent,
        end_tangent: Tangent,
    },
}

/* -------------------------------------------------------------------------- */
/* Multiplicity                                                               */
/* -------------------------------------------------------------------------- */

/// How many parallel copies of the line are drawn.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Multiplicity {
    Single,
    Double { spacing: f64 },
}

/* -------------------------------------------------------------------------- */
/* Glyph (shared visual base) and CurveMarker                                  */
/* -------------------------------------------------------------------------- */

/// The purely visual part shared by a scene `Node` and an on-curve
/// `CurveMarker`. Defined once; both embed it (see objects.rs), so a new visual
/// feature is written here a single time.
///
/// Dimensions live INSIDE the `shape` variant (`Ellipse { rx, ry }`,
/// `Box { width, height }`, …): each shape is drawn at its declared size, not
/// scaled by a transform, so the stroke is independent of the glyph size.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Glyph {
    pub shape: GlyphShape,
    pub stroke: Stroke,
    pub filling: Filling,
}

/// A glyph pinned onto an edge: it carries the shared visual base (flattened so
/// the JSON has the glyph fields inline) plus where it sits on the curve.
///
/// `position` is a percentage along the curve and may be < 0 or > 100 (the
/// marker is then placed on the curve's extension). A curve marker lives and
/// dies with its edge; it has no id of its own.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct CurveMarker {
    #[serde(flatten)]
    pub glyph: Glyph,
    pub position: f64,
    pub orient_to_tangent: bool,
    pub angle_offset: f64,
    /// Offset of the glyph from its on-curve anchor point. When
    /// `orient_to_tangent` is true the shift axes rotate WITH the curve tangent
    /// (x along the tangent, y along the normal); otherwise they are the
    /// standard scene axes. `#[serde(default)]` keeps pre-shift files loading
    /// (a missing value deserializes to 0.0).
    #[serde(default)]
    pub shift_x: f64,
    #[serde(default)]
    pub shift_y: f64,
}

/* -------------------------------------------------------------------------- */
/* EdgeRef (an edge of the scene referenced by a path)                          */
/* -----------------------------------------------------------------------------
 * A `Path` does NOT own its edges — it points at scene `Edge` objects by id.
 * The edges live on as independent scene objects (selectable, editable, with
 * their own id); the path just groups them visually so the
 * interior can be filled.
 *
 *   id        the scene id of an existing `Edge`.
 *   reversed  whether to traverse the edge from end -> start instead of
 *             start -> end. Captured when the path is built (the app walks
 *             the chosen edges, picking each next one by nearest free endpoint
 *             and flipping if needed) and then never recomputed.
 *
 * If a referenced edge is removed from the scene, the EdgeRef is stripped
 * from every path that contained it (see Scene::remove_objects); the
 * resulting "floating endpoints" are closed by the renderer with an implicit
 * straight segment when drawing the fill.
 * -------------------------------------------------------------------------- */

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct EdgeRef {
    pub id: String,
    pub reversed: bool,
}
