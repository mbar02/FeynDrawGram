/* =============================================================================
 * engine/src/patch.rs — Property patches: the unit of every edit
 * -----------------------------------------------------------------------------
 * A patch is a partial view of one object. Every edit is a patch, and undo
 * restores one: the BACKWARD patch, holding the previous values of the same
 * fields.
 *
 *   NodePatch, EdgePatch, …   one struct per object kind, typed on the TS side;
 *   Patch                     the four of them behind one enum, so the scene and
 *                             the history handle every kind with the same code.
 *
 * Adding an editable field takes two lines here: one in the struct, one in its
 * `patch_ops!` list. Forgetting the second is a compile error.
 *
 * Copyright (C) 2026 Martino Barbieri
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

use serde::{Deserialize, Serialize};
use tsify::Tsify;

use crate::objects::{AlignX, AlignY, Edge, Node, PathObject, SceneObject, Text, TextMode};
use crate::values::{
    Color, CurveMarker, Curvature, EdgeRef, Filling, GlyphShape, LineType, Multiplicity, Point,
    Stroke,
};

/* -------------------------------------------------------------------------- */
/* Patch types: one per scene object kind                                     */
/* -----------------------------------------------------------------------------
 * A patch is a partial view of an object: every field is optional, so the UI
 * sends only what changed. serde's `default` + `skip_serializing_if` keeps the
 * JSON small; tsify generates a matching TS type where every field is `?:`.
 *
 * The compiler enforces that the patch's fields match the object's fields and
 * their types (see `patch_ops!` below), and tsc on the UI side then complains
 * about any stale call site.
 * -------------------------------------------------------------------------- */

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(default, rename_all = "camelCase")]
pub struct NodePatch {
    pub visible: Option<bool>,
    pub shape: Option<GlyphShape>,
    pub stroke: Option<Stroke>,
    pub filling: Option<Filling>,
    pub center: Option<Point>,
    pub direction: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(default, rename_all = "camelCase")]
pub struct EdgePatch {
    pub visible: Option<bool>,
    pub start: Option<Point>,
    pub end: Option<Point>,
    pub curvature: Option<Curvature>,
    /// Loop rotation / chord-orientation backup (see `Edge::angle`). Rarely set
    /// by callers: the engine refreshes it from the geometry, except for a
    /// CLOSED loop where an explicit value (e.g. v1 import) is kept.
    pub angle: Option<f64>,
    pub stroke: Option<Stroke>,
    pub line_type: Option<LineType>,
    pub multiplicity: Option<Multiplicity>,
    pub markers: Option<Vec<CurveMarker>>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(default, rename_all = "camelCase")]
pub struct TextPatch {
    pub visible: Option<bool>,
    pub position: Option<Point>,
    pub align_x: Option<AlignX>,
    pub align_y: Option<AlignY>,
    pub content: Option<String>,
    pub mode: Option<TextMode>,
    pub font_size: Option<f64>,
    pub color: Option<Color>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(default, rename_all = "camelCase")]
pub struct PathPatch {
    pub visible: Option<bool>,
    pub edges: Option<Vec<EdgeRef>>,
    pub filling: Option<Filling>,
}

/* -------------------------------------------------------------------------- */
/* Operations on one patch type                                               */
/* -------------------------------------------------------------------------- */

/// Generates every per-field operation of a patch type from ONE field list, so
/// they cannot drift apart. Each entry maps a patch field to the place it
/// occupies in the object (`shape => glyph.shape`).
///
///   apply         writes each set field into the object;
///   capture       reads the object's CURRENT values of the same fields. Built
///                 as a struct literal, so a field missing from the list does
///                 not compile;
///   merge         each set field of `next` overrides the one in `self`;
///   merge_absent  fills only the fields `self` has not set yet.
macro_rules! patch_ops {
    ($patch:ident for $object:ty { $( $field:ident => $($place:ident).+ ),* $(,)? }) => {
        impl $patch {
            fn apply(self, object: &mut $object) {
                $(
                    if let Some(value) = self.$field {
                        object.$($place).+ = value;
                    }
                )*
            }

            fn capture(&self, object: &$object) -> $patch {
                $patch {
                    $( $field: self.$field.as_ref().map(|_| object.$($place).+.clone()), )*
                }
            }

            fn merge(&mut self, next: $patch) {
                $(
                    if next.$field.is_some() {
                        self.$field = next.$field;
                    }
                )*
            }

            fn merge_absent(&mut self, next: $patch) {
                $(
                    if self.$field.is_none() {
                        self.$field = next.$field;
                    }
                )*
            }
        }
    };
}

patch_ops!(NodePatch for Node {
    visible   => common.visible,
    shape     => glyph.shape,
    stroke    => glyph.stroke,
    filling   => glyph.filling,
    center    => center,
    direction => direction,
});

patch_ops!(EdgePatch for Edge {
    visible      => common.visible,
    start        => start,
    end          => end,
    curvature    => curvature,
    angle        => angle,
    stroke       => stroke,
    line_type    => line_type,
    multiplicity => multiplicity,
    markers      => markers,
});

patch_ops!(TextPatch for Text {
    visible   => common.visible,
    position  => position,
    align_x   => align_x,
    align_y   => align_y,
    content   => content,
    mode      => mode,
    font_size => font_size,
    color     => color,
});

patch_ops!(PathPatch for PathObject {
    visible => common.visible,
    edges   => edges,
    filling => filling,
});

/* -------------------------------------------------------------------------- */
/* Patch: any kind                                                            */
/* -------------------------------------------------------------------------- */

/// A patch of any kind. Every operation on a patch and an object (or on two
/// patches) of DIFFERENT kinds is refused: it changes nothing.
#[derive(Clone, Debug, PartialEq)]
pub enum Patch {
    Node(NodePatch),
    Edge(EdgePatch),
    Text(TextPatch),
    Path(PathPatch),
}

/// Runs one operation on two patches of the same kind.
macro_rules! same_kind {
    ($left:expr, $right:expr, $op:ident) => {
        match ($left, $right) {
            (Patch::Node(a), Patch::Node(b)) => a.$op(b),
            (Patch::Edge(a), Patch::Edge(b)) => a.$op(b),
            (Patch::Text(a), Patch::Text(b)) => a.$op(b),
            (Patch::Path(a), Patch::Path(b)) => a.$op(b),
            _ => {}
        }
    };
}

impl Patch {
    /// The object kind this patch targets (the same tag as `SceneObject`).
    pub fn kind(&self) -> &'static str {
        match self {
            Patch::Node(_) => "node",
            Patch::Edge(_) => "edge",
            Patch::Text(_) => "text",
            Patch::Path(_) => "path",
        }
    }

    /// The patch that shows or hides `object`, whatever its kind.
    pub fn visibility(object: &SceneObject, visible: bool) -> Patch {
        let visible = Some(visible);
        match object {
            SceneObject::Node(_) => Patch::Node(NodePatch { visible, ..Default::default() }),
            SceneObject::Edge(_) => Patch::Edge(EdgePatch { visible, ..Default::default() }),
            SceneObject::Text(_) => Patch::Text(TextPatch { visible, ..Default::default() }),
            SceneObject::Path(_) => Patch::Path(PathPatch { visible, ..Default::default() }),
        }
    }

    /// Writes the patch into `object`.
    pub fn apply(self, object: &mut SceneObject) {
        match (self, object) {
            (Patch::Node(p), SceneObject::Node(o)) => p.apply(o),
            (Patch::Edge(p), SceneObject::Edge(o)) => {
                p.apply(o);
                // After the fields, so that an explicit `angle` lands first and
                // is then kept (closed loop) or recomputed (open edge).
                o.refresh_angle();
            }
            (Patch::Text(p), SceneObject::Text(o)) => p.apply(o),
            (Patch::Path(p), SceneObject::Path(o)) => p.apply(o),
            _ => {}
        }
    }

    /// The current values of the fields this patch sets: applied later, they
    /// revert it. `None` when the object is of another kind.
    pub fn capture(&self, object: &SceneObject) -> Option<Patch> {
        match (self, object) {
            (Patch::Node(p), SceneObject::Node(o)) => Some(Patch::Node(p.capture(o))),
            (Patch::Edge(p), SceneObject::Edge(o)) => Some(Patch::Edge(p.capture(o))),
            (Patch::Text(p), SceneObject::Text(o)) => Some(Patch::Text(p.capture(o))),
            (Patch::Path(p), SceneObject::Path(o)) => Some(Patch::Path(p.capture(o))),
            _ => None,
        }
    }

    /// Adds to a patch that moves an edge's endpoints the `angle` the edge has
    /// in `object`. The engine derives the angle of an OPEN edge, but a closed
    /// loop keeps the last one as its rotation: without it in the history,
    /// undoing or redoing a move that opens or closes a loop would turn it.
    pub fn include_derived_angle(&mut self, object: &SceneObject) {
        if let (Patch::Edge(patch), SceneObject::Edge(edge)) = (self, object) {
            if patch.start.is_some() || patch.end.is_some() {
                patch.angle = Some(edge.angle);
            }
        }
    }

    /// Overrides with every field `next` sets.
    pub fn merge(&mut self, next: Patch) {
        same_kind!(self, next, merge)
    }

    /// Takes from `next` only the fields not set yet.
    pub fn merge_absent(&mut self, next: Patch) {
        same_kind!(self, next, merge_absent)
    }
}
