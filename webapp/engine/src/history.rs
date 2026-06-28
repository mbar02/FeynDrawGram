/* =============================================================================
 * engine/src/history.rs — Undo/redo command model
 * -----------------------------------------------------------------------------
 * Every mutation of the scene produces a Command. Undo applies its inverse;
 * redo applies it forward. We do NOT snapshot the whole scene — only what
 * changed:
 *
 *   Created  { snapshot }    inverse: remove that object
 *   Removed  { snapshot }    inverse: re-add the snapshotted object
 *   Updated  { changes }     inverse: apply each change's `backward` patch
 *
 * The `*Patch` types from scene.rs are reused for BOTH directions of an
 * Updated command: forward = what the UI sent; backward = the values those
 * same fields had BEFORE the change. Same wrappers, two uses — no duplication.
 *
 * The mutation methods on Scene record commands here; this file is the pure
 * data + helpers, with no scene-state of its own.
 * ========================================================================== */

use serde::{Deserialize, Serialize};

use crate::objects::SceneObject;
use crate::scene::{EdgePatch, NodePatch, PathPatch, TextPatch};
use crate::values::EdgeRef;

/* -------------------------------------------------------------------------- */
/* Patch — one wrapper for every kind                                          */
/* -----------------------------------------------------------------------------
 * Stored "by kind" so undo() can dispatch to the right scene method without
 * inspecting field shapes. The variant names mirror the scene tags.
 * -------------------------------------------------------------------------- */

#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum Patch {
    Node(NodePatch),
    Edge(EdgePatch),
    Text(TextPatch),
    Path(PathPatch),
}

impl Patch {
    /// The object kind this patch targets (matches SceneObject's tag).
    pub fn kind(&self) -> &'static str {
        match self {
            Patch::Node(_) => "node",
            Patch::Edge(_) => "edge",
            Patch::Text(_) => "text",
            Patch::Path(_) => "path",
        }
    }
}

/// Tests whether a forward patch and its captured backward describe the same
/// values for every field set in forward — i.e. applying forward would not
/// change anything. The Scene uses this to skip emitting "no-op" commands so
/// the undo stack stays clean.
///
/// Implementation: both patches have the same fields set (capture_backward
/// mirrors forward's set fields), so it's sufficient to compare them with
/// PartialEq — equal patches mean equal values on every field.
pub fn is_noop(forward: &Patch, backward: &Patch) -> bool {
    match (forward, backward) {
        (Patch::Node(a), Patch::Node(b)) => a == b,
        (Patch::Edge(a), Patch::Edge(b)) => a == b,
        (Patch::Text(a), Patch::Text(b)) => a == b,
        (Patch::Path(a), Patch::Path(b)) => a == b,
        _ => false,
    }
}

/* -------------------------------------------------------------------------- */
/* Patch merge                                                                 */
/* -----------------------------------------------------------------------------
 * During a gesture, multiple updates on the same object accumulate into a
 * single forward patch via merge_into: each Some field of `next` overrides
 * the corresponding field of `acc`; None fields leave `acc` untouched. The
 * BACKWARD captured at the start of the gesture stays frozen — never merged.
 * -------------------------------------------------------------------------- */

macro_rules! merge_patch_fields {
    ($acc:expr, $next:expr, [ $( $field:ident ),* $(,)? ]) => {
        $(
            if $next.$field.is_some() {
                $acc.$field = $next.$field;
            }
        )*
    };
}

fn merge_node(acc: &mut NodePatch, next: NodePatch) {
    merge_patch_fields!(
        acc,
        next,
        [visible, shape, stroke, filling, center, direction]
    );
}

fn merge_edge(acc: &mut EdgePatch, next: EdgePatch) {
    merge_patch_fields!(
        acc,
        next,
        [visible, start, end, curvature, stroke, line_type, multiplicity, markers]
    );
}

fn merge_text(acc: &mut TextPatch, next: TextPatch) {
    merge_patch_fields!(acc, next, [visible, position, align_x, align_y, content]);
}

fn merge_path(acc: &mut PathPatch, next: PathPatch) {
    merge_patch_fields!(acc, next, [visible, edges, filling]);
}

/// Merges `next` into `acc`, in-place. Returns Ok if both patches are of the
/// same kind; mismatch is treated as a programming error (the buffer keys by
/// object id, and within a single object the kind never changes).
pub fn merge_into(acc: &mut Patch, next: Patch) {
    match (acc, next) {
        (Patch::Node(a), Patch::Node(b)) => merge_node(a, b),
        (Patch::Edge(a), Patch::Edge(b)) => merge_edge(a, b),
        (Patch::Text(a), Patch::Text(b)) => merge_text(a, b),
        (Patch::Path(a), Patch::Path(b)) => merge_path(a, b),
        // Same id but a different kind would be a bug elsewhere; do nothing
        // rather than panic — the apply step will surface the inconsistency.
        _ => {}
    }
}

/* -------------------------------------------------------------------------- */
/* Gesture buffer                                                              */
/* -----------------------------------------------------------------------------
 * Lives inside Scene between begin_gesture and end_gesture. Tracks, per
 * object id, the accumulated forward patch and the frozen backward captured
 * the first time that object was touched in this gesture. Order of insertion
 * is preserved (Vec, not HashMap) so end_gesture emits ObjectChanges in the
 * order objects were first touched — predictable for undo behavior.
 * -------------------------------------------------------------------------- */

#[derive(Debug, Default)]
pub struct GestureBuffer {
    pub entries: Vec<ObjectChange>,
}

impl GestureBuffer {
    /// Records (or accumulates) an update on `id`. `forward` is the new
    /// patch from this turn; `capture_backward` is invoked only the first
    /// time `id` appears in this gesture, to freeze the pre-gesture state.
    pub fn push_update<F>(&mut self, id: &str, forward: Patch, capture_backward: F)
    where
        F: FnOnce() -> Patch,
    {
        if let Some(existing) = self.entries.iter_mut().find(|c| c.id == id) {
            merge_into(&mut existing.forward, forward);
            // backward stays frozen at the pre-gesture value
        } else {
            self.entries.push(ObjectChange {
                id: id.to_string(),
                forward,
                backward: capture_backward(),
            });
        }
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

/* -------------------------------------------------------------------------- */
/* One field-level change to a single object                                   */
/* -------------------------------------------------------------------------- */

/// A single object's piece of an Updated command. `forward` and `backward`
/// touch exactly the same fields, with values swapped (current ↔ previous).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ObjectChange {
    pub id: String,
    pub forward: Patch,
    pub backward: Patch,
}

/* -------------------------------------------------------------------------- */
/* Command                                                                    */
/* -------------------------------------------------------------------------- */

/// One EdgeRef that was stripped from a Path when an Edge was removed.
/// Stored so undo can put the reference back at its original position.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DroppedEdgeRef {
    pub path_id: String,
    /// Index in `path.edges` at the time of removal.
    pub index: usize,
    pub edge_ref: EdgeRef,
}

/// One object removed as part of a batch (see `Command::RemovedMany`). Same
/// payload as a single `Removed`: the object snapshot, its Vec index at
/// removal time (so undo re-inserts it at the same stacking position), plus
/// the EdgeRefs that removing it stripped from any Path.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Removal {
    pub snapshot: SceneObject,
    /// Position in the object Vec (= stacking order) at removal time.
    pub index: usize,
    pub path_refs_dropped: Vec<DroppedEdgeRef>,
}

/// One object created as part of a batch (see `Command::CreatedMany`): the
/// snapshot and the Vec index it was inserted at (so redo restores the same
/// stacking position).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Creation {
    pub snapshot: SceneObject,
    /// Position in the object Vec (= stacking order) at creation time.
    pub index: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum Command {
    /// An object was added at Vec position `index` (the stacking slot — e.g. a
    /// new edge is inserted at 0 = bottom). Undo removes it; redo re-inserts
    /// the same snapshot at the same index.
    Created { snapshot: SceneObject, index: usize },

    /// Several objects were added in one user action (e.g. paste). One Command
    /// so a single undo removes them all. Redo re-adds them in forward order at
    /// their recorded indices; undo removes them in REVERSE order — the exact
    /// inverse of the add sequence (mirror of `RemovedMany`).
    CreatedMany { creations: Vec<Creation> },

    /// An object was removed from Vec position `index`. Undo re-inserts the
    /// snapshot at that index (restoring its stacking position) and (for Edge
    /// removals) restores every EdgeRef that was stripped from the paths.
    /// Redo removes the object again and re-strips the paths.
    Removed {
        snapshot: SceneObject,
        /// Position in the object Vec (= stacking order) at removal time.
        index: usize,
        /// EdgeRefs that were stripped from paths because of THIS removal.
        /// Empty unless `snapshot` is an Edge.
        path_refs_dropped: Vec<DroppedEdgeRef>,
    },

    /// Several objects were removed in one user action (e.g. "delete the
    /// selection"). One Command so a single undo brings them all back. Undo
    /// re-adds them (and restores stripped EdgeRefs) in REVERSE order; redo
    /// removes them again in forward order.
    RemovedMany { removals: Vec<Removal> },

    /// One or more objects had fields changed. Undo applies each `backward`;
    /// redo applies each `forward`.
    Updated { changes: Vec<ObjectChange> },

    /// The object draw order (the scene's object Vec, which IS the stacking
    /// order — first = back, last = front) was permuted. `before`/`after` are
    /// the full id orders; undo restores `before`, redo re-applies `after`.
    Reorder {
        before: Vec<String>,
        after: Vec<String>,
    },
}

/* -------------------------------------------------------------------------- */
/* capture_backward                                                            */
/* -----------------------------------------------------------------------------
 * Reads the current values of the fields set in `forward` and builds a Patch
 * of the same kind containing those previous values. Called immediately
 * BEFORE the forward patch is applied, so the backward captures the pre-edit
 * state.
 *
 * The macro `capture!` keeps each field's branch to a one-liner and is the
 * single place where "for each Some field in forward, copy the current value
 * from the object into backward" is written. Adding a new field to a Patch
 * means adding one entry to the macro list for that kind — minimal touch.
 * -------------------------------------------------------------------------- */

/// For each field listed, if forward.$field is Some, copy the object's
/// current value into backward.$field.
macro_rules! capture {
    ($target:expr, $obj:expr, $forward:expr, [ $( $field:ident ),* $(,)? ]) => {
        $(
            if $forward.$field.is_some() {
                $target.$field = Some($obj.$field.clone());
            }
        )*
    };
}

/// Builds a NodePatch carrying the OLD values of every field set in `forward`.
pub fn backward_for_node(obj: &crate::objects::Node, forward: &NodePatch) -> NodePatch {
    let mut back = NodePatch::default();
    if forward.visible.is_some() {
        back.visible = Some(obj.common.visible);
    }
    if forward.shape.is_some() {
        back.shape = Some(obj.glyph.shape);
    }
    if forward.stroke.is_some() {
        back.stroke = Some(obj.glyph.stroke);
    }
    if forward.filling.is_some() {
        back.filling = Some(obj.glyph.filling);
    }
    capture!(back, obj, forward, [center, direction]);
    back
}

/// Builds an EdgePatch carrying the OLD values of every field set in `forward`.
pub fn backward_for_edge(obj: &crate::objects::Edge, forward: &EdgePatch) -> EdgePatch {
    let mut back = EdgePatch::default();
    if forward.visible.is_some() {
        back.visible = Some(obj.common.visible);
    }
    capture!(
        back,
        obj,
        forward,
        [start, end, curvature, angle, stroke, line_type, multiplicity, markers]
    );
    back
}

/// Builds a TextPatch carrying the OLD values of every field set in `forward`.
pub fn backward_for_text(obj: &crate::objects::Text, forward: &TextPatch) -> TextPatch {
    let mut back = TextPatch::default();
    if forward.visible.is_some() {
        back.visible = Some(obj.common.visible);
    }
    capture!(back, obj, forward, [position, align_x, align_y, content]);
    back
}

/// Builds a PathPatch carrying the OLD values of every field set in `forward`.
pub fn backward_for_path(obj: &crate::objects::PathObject, forward: &PathPatch) -> PathPatch {
    let mut back = PathPatch::default();
    if forward.visible.is_some() {
        back.visible = Some(obj.common.visible);
    }
    capture!(back, obj, forward, [edges, filling]);
    back
}
