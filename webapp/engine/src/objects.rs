/* =============================================================================
 * engine/src/objects.rs — The four scene object types (source of truth)
 * -----------------------------------------------------------------------------
 * These structs are the single source of truth for the document model; tsify
 * derives the TS types from them. The fields shown in the properties panel are
 * declared in ts/core/objects.ts.
 *
 *   Node   a point with a shape and a fill (absorbs vertex/blob/box).
 *   Edge   a connection (absorbs line/photon/gluon), driven by a LineType,
 *          carrying inline markers along its curve.
 *   Text   a label whose content is Typst/LaTeX source.
 *   Path   a group of edges with a fillable interior.
 *
 * Shared attributes (the id) live in `Common`, flattened into each object
 * so the JSON keeps them at the top level. The visual base (Glyph) is likewise
 * flattened into Node so node and curve-marker share one definition.
 *
 * `SceneObject` is the tagged union over the four types (tag "type"), the exact
 * shape the UI exchanges.
 *
 * Copyright (C) 2026 Martino Barbieri
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

use serde::{Deserialize, Serialize};
use tsify::Tsify;

use crate::values::{
    Color, CurveMarker, Curvature, EdgeRef, Filling, Glyph, LineType, Multiplicity, Point, Stroke,
};

/// Attributes every scene object has, regardless of type. (Stacking is NOT a
/// field here: the draw order IS the scene's object Vec order — first = back,
/// last = front. Reordering goes through `Scene::reorderObjects`.)
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Common {
    pub id: String,
    /// Layer visibility (Layers panel eye toggle). A hidden object is not
    /// drawn, not snappable, not hittable and excluded from image exports —
    /// but stays in the document (and in the saved JSON). `#[serde(default)]`
    /// keeps files saved before this field existed loading as visible.
    #[serde(default = "default_visible")]
    pub visible: bool,
}

/// Serde default for `Common::visible`: objects are visible unless hidden.
fn default_visible() -> bool {
    true
}

/// A free node: the shared visual base plus its placement in the scene.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    #[serde(flatten)]
    pub common: Common,
    #[serde(flatten)]
    pub glyph: Glyph,
    pub center: Point,
    /// Rotation of the glyph, in degrees.
    pub direction: f64,
}

/// An edge connecting two points, with a line type and inline markers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Edge {
    #[serde(flatten)]
    pub common: Common,
    pub start: Point,
    pub end: Point,
    /// How the edge curves between its endpoints. Default is Arc { sagitta: 0 }
    /// which renders as a straight line; non-zero sagitta produces a circular
    /// arc; Bezier is the opt-in mode for tangent-driven curves.
    pub curvature: Curvature,
    /// Orientation, in DEGREES. Dual role:
    ///   - OPEN edge (start != end): a BACKUP that tracks the chord orientation
    ///     `atan2(end - start)`; the engine refreshes it on every geometry edit
    ///     (see `refresh_angle`), so it is purely derived here.
    ///   - CLOSED loop (coincident endpoints): now LOAD-BEARING — it is the loop
    ///     rotation. The full circle is drawn/sampled with its center at
    ///     `start + |sagitta| * (sin angle, -cos angle)` (perpendicular to the
    ///     last chord direction = where the closing arc bulged; angle 0 = center
    ///     straight up). Keeping the last open value when the edge closes is what
    ///     makes the loop the analytic continuation of the closing arc.
    ///
    /// `#[serde(default)]` keeps pre-angle files loading (missing → 0).
    #[serde(default)]
    pub angle: f64,
    pub stroke: Stroke,
    pub line_type: LineType,
    pub multiplicity: Multiplicity,
    pub markers: Vec<CurveMarker>,
}

impl Edge {
    /// Maintains `angle`: OPEN edge -> the chord orientation in degrees; CLOSED
    /// loop (coincident endpoints) -> untouched, it is the loop rotation.
    pub fn refresh_angle(&mut self) {
        let dx = self.end.x - self.start.x;
        let dy = self.end.y - self.start.y;
        if dx.hypot(dy) > 1e-6 {
            self.angle = dy.atan2(dx).to_degrees();
        }
    }
}

/// Horizontal text alignment.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub enum AlignX {
    Left,
    Center,
    Right,
}

/// Vertical text alignment.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub enum AlignY {
    Top,
    Center,
    Bottom,
}

/// How a Text's `content` is presented.
///   - `SourceCode` (the default): the raw Typst/LaTeX source is shown verbatim
///     in the editor, exactly as it always was.
///   - `MathJax`: the source is rendered as math (via MathJax) both in the
///     editor and in raster exports.
///
/// The stored/saved value is ALWAYS the source string — the mode only changes
/// how it is DISPLAYED, never what is persisted.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub enum TextMode {
    #[default]
    SourceCode,
    MathJax,
}

/// Serde/render default for `Text::font_size` (points).
fn default_font_size() -> f64 {
    12.0
}

/// Serde/render default for `Text::color`: opaque black.
fn default_text_color() -> Color {
    Color {
        r: 0,
        g: 0,
        b: 0,
        a: 1.0,
    }
}

/// A text label. `content` is Typst/LaTeX source. Presentation (mode, size,
/// color) is carried as OPTIONAL object fields: each has a `#[serde(default)]`
/// so documents saved before the field existed keep loading, and tsify makes
/// them optional in the generated TS (absent = the default below).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Text {
    #[serde(flatten)]
    pub common: Common,
    pub position: Point,
    pub align_x: AlignX,
    pub align_y: AlignY,
    pub content: String,
    /// Source-verbatim vs MathJax-rendered. Missing = SourceCode (historical).
    #[serde(default)]
    pub mode: TextMode,
    /// Font size in points. Missing = 12 pt.
    #[serde(default = "default_font_size")]
    pub font_size: f64,
    /// Text color. Missing = black.
    #[serde(default = "default_text_color")]
    pub color: Color,
}

/// A group of scene edges with a fillable interior. The path does NOT own its
/// edges: each entry references an existing `Edge` by id (with an orientation
/// flag captured at construction time). If a referenced edge is removed from
/// the scene, the matching EdgeRef is stripped from the path; floating
/// endpoints between adjacent edges (or between the last edge and the first
/// one) are closed by the renderer with implicit straight segments so the
/// interior is well defined.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct PathObject {
    #[serde(flatten)]
    pub common: Common,
    pub edges: Vec<EdgeRef>,
    pub filling: Filling,
}

/// The tagged union over every scene object (tag "type"), as exchanged with the
/// UI.
///
/// `hashmap_as_object` makes objects reach JS as PLAIN objects: serde serializes
/// a struct with `flatten` fields as a map, which would otherwise become a JS
/// `Map` and contradict the generated TS types.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Tsify)]
#[serde(tag = "type", rename_all = "camelCase")]
#[tsify(into_wasm_abi, from_wasm_abi, hashmap_as_object)]
pub enum SceneObject {
    Node(Node),
    Edge(Edge),
    Text(Text),
    /// Renamed to `PathObject` in Rust to avoid a name collision with JS's
    /// global `Path` (tsify would otherwise collapse this variant to `string`
    /// in the generated .d.ts). The serde tag is still "path" — the JSON shape
    /// the UI exchanges is unchanged.
    Path(PathObject),
}

impl SceneObject {
    /// The attributes shared by every object kind.
    pub fn common(&self) -> &Common {
        match self {
            SceneObject::Node(o) => &o.common,
            SceneObject::Edge(o) => &o.common,
            SceneObject::Text(o) => &o.common,
            SceneObject::Path(o) => &o.common,
        }
    }

    /// Mutable access to the shared attributes.
    pub fn common_mut(&mut self) -> &mut Common {
        match self {
            SceneObject::Node(o) => &mut o.common,
            SceneObject::Edge(o) => &mut o.common,
            SceneObject::Text(o) => &mut o.common,
            SceneObject::Path(o) => &mut o.common,
        }
    }

    /// The id shared by every object kind.
    pub fn id(&self) -> &str {
        &self.common().id
    }

    /// The kind tag, as serialized in `type`; also the prefix of generated ids.
    pub fn kind(&self) -> &'static str {
        match self {
            SceneObject::Node(_) => "node",
            SceneObject::Edge(_) => "edge",
            SceneObject::Text(_) => "text",
            SceneObject::Path(_) => "path",
        }
    }
}

/// A list of SceneObjects, wrapped as a Tsify newtype so it crosses the WASM
/// boundary as a single tsify-converted value. wasm-bindgen does not support
/// `Vec<T>` for arbitrary T directly — it expects a vector ABI — but it does
/// support a single `T` that tsify can serialize. Wrapping in a newtype turns
/// the whole array into one such value, and tsify generates `SceneObject[]` in
/// the .d.ts (the wrapper is transparent thanks to `#[serde(transparent)]`).
#[derive(Clone, Debug, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, hashmap_as_object)]
#[serde(transparent)]
pub struct SceneObjects(pub Vec<SceneObject>);
