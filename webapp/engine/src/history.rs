/* =============================================================================
 * engine/src/history.rs — Undo/redo command model
 * -----------------------------------------------------------------------------
 * Every user action on the scene is recorded as ONE Command, whether it touched
 * one object or many. Undo applies its inverse; redo applies it forward. We do
 * NOT snapshot the whole scene — only what changed.
 *
 * This file is pure data plus the gesture buffer; `Scene` records and replays
 * the commands.
 *
 * Copyright (C) 2026 Martino Barbieri
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

use crate::objects::SceneObject;
use crate::patch::Patch;
use crate::values::EdgeRef;

/* -------------------------------------------------------------------------- */
/* Command                                                                    */
/* -------------------------------------------------------------------------- */

/// One undoable action. The lists hold a single entry for an action on a single
/// object; they are replayed in order by redo, and the first two in REVERSE
/// order by undo.
#[derive(Clone, Debug)]
pub enum Command {
    /// Objects were added (drawing one, pasting many).
    Created(Vec<Creation>),

    /// Objects were removed (deleting the selection).
    Removed(Vec<Removal>),

    /// Objects had fields changed.
    Updated(Vec<ObjectChange>),

    /// The stacking order was permuted. `before`/`after` are the full id orders.
    Reorder {
        before: Vec<String>,
        after: Vec<String>,
    },
}

/// One object that was added.
#[derive(Clone, Debug)]
pub struct Creation {
    pub snapshot: SceneObject,
    /// Position in the object Vec (= stacking order) it was inserted at.
    pub index: usize,
}

/// One object that was removed.
#[derive(Clone, Debug)]
pub struct Removal {
    pub snapshot: SceneObject,
    /// Position in the object Vec (= stacking order) at removal time.
    pub index: usize,
    /// EdgeRefs stripped from the paths because of THIS removal. Empty unless
    /// `snapshot` is an Edge.
    pub path_refs_dropped: Vec<DroppedEdgeRef>,
}

/// One EdgeRef that was stripped from a Path when an Edge was removed.
/// Stored so undo can put the reference back at its original position.
#[derive(Clone, Debug)]
pub struct DroppedEdgeRef {
    pub path_id: String,
    /// Index in `path.edges` at the time of removal.
    pub index: usize,
    pub edge_ref: EdgeRef,
}

/// The change of a single object. `forward` and `backward` set the same fields:
/// the new values and the previous ones.
#[derive(Clone, Debug)]
pub struct ObjectChange {
    pub id: String,
    pub forward: Patch,
    pub backward: Patch,
}

/* -------------------------------------------------------------------------- */
/* Gesture buffer                                                             */
/* -------------------------------------------------------------------------- */

/// Gathers the updates between begin_gesture and end_gesture into one change
/// per object, in the order the objects were first touched.
#[derive(Debug, Default)]
pub struct GestureBuffer {
    pub changes: Vec<ObjectChange>,
}

impl GestureBuffer {
    /// Adds an update to the gesture. On an object already touched, the new
    /// values override the accumulated ones, while the backward keeps the
    /// PRE-GESTURE values. Only a field touched for the first time is added to
    /// it (e.g. an endpoint drag starts writing `curvature` once it snaps into
    /// a loop): such a field is still at its pre-gesture value, which is what
    /// `change.backward` captured.
    pub fn push(&mut self, change: ObjectChange) {
        match self.changes.iter_mut().find(|c| c.id == change.id) {
            Some(existing) => {
                existing.forward.merge(change.forward);
                existing.backward.merge_absent(change.backward);
            }
            None => self.changes.push(change),
        }
    }
}
