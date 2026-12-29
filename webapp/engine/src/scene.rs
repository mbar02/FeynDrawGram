/* =============================================================================
 * engine/src/scene.rs — The document state, exposed to JS
 * -----------------------------------------------------------------------------
 * The `Scene` is the live document: the list of objects (in stacking order) and
 * the current selection. It is exposed to JavaScript as a #[wasm_bindgen]
 * class. The UI (TS) is a thin shell that reads from the scene and sends
 * commands; the model and the domain logic live HERE.
 *
 * How a mutation runs, always in this order and synchronously:
 *   1. the public method changes the objects through the `do_*` mutators;
 *   2. each touched object queues one event (delivered after the call returns,
 *      see events.rs), so a listener only ever reads the FINAL state;
 *   3. one Command is recorded, however many objects were touched, so one undo
 *      reverts the whole action. Between beginGesture and endGesture, updates
 *      are gathered into a single Command as well.
 *
 * Property edits cross the boundary as a typed PATCH per object kind (see
 * patch.rs).
 *
 * Copyright (C) 2026 Martino Barbieri
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

use std::collections::HashMap;

use js_sys::Function;
use tsify::Tsify;
use wasm_bindgen::prelude::*;

use crate::events::{self, Subscribers};
use crate::geometry::{self, EdgePath, EdgePolyline};
use crate::history::{Command, Creation, DroppedEdgeRef, GestureBuffer, ObjectChange, Removal};
use crate::objects::{SceneObject, SceneObjects};
use crate::patch::{EdgePatch, NodePatch, Patch, PathPatch, TextPatch};
use crate::values::{Curvature, LineType, Point};

/* -------------------------------------------------------------------------- */
/* The Scene class                                                             */
/* -------------------------------------------------------------------------- */

#[wasm_bindgen]
#[derive(Default)]
pub struct Scene {
    objects: Vec<SceneObject>,
    selection: Vec<String>,
    /// Number of the last generated id ("node#3" -> 3).
    last_id: u64,
    /// Live JS callbacks notified on every scene mutation. See events.rs.
    subscribers: Subscribers,
    /// Undo stack: most-recent command at the back.
    history: Vec<Command>,
    /// Redo stack: most-recent undone command at the back.
    redo_stack: Vec<Command>,
    /// Active gesture buffer, if any. Updates between begin_gesture and
    /// end_gesture accumulate here and emit a single Command at end_gesture.
    gesture: Option<GestureBuffer>,
}

#[wasm_bindgen]
impl Scene {
    /// Creates an empty scene.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Scene {
        Scene::default()
    }

    /// Returns all objects in Vec order — which IS the draw/stacking order
    /// (first = back, last = front); the renderer draws them as returned.
    ///
    /// Returns a `SceneObjects` newtype (a transparent wrapper around
    /// `Vec<SceneObject>`) so the whole array crosses the boundary as one
    /// tsify-converted value: the .d.ts is `SceneObject[]`, not `any` (which
    /// is what `JsValue` would give) and not a compile error (which is what
    /// `Vec<SceneObject>` would be, since wasm-bindgen has no vector ABI for
    /// arbitrary enums).
    #[wasm_bindgen(js_name = listObjects)]
    pub fn list_objects(&self) -> SceneObjects {
        SceneObjects(self.objects.clone())
    }

    /// Returns the object with the given id, or `undefined` if not found.
    /// Typed via `Option<SceneObject>` for the same reason as list_objects:
    /// tsify generates `SceneObject | undefined` instead of `any`.
    #[wasm_bindgen(js_name = getObject)]
    pub fn get_object(&self, id: &str) -> Option<SceneObject> {
        self.find(id).map(|i| self.objects[i].clone())
    }

    /// Adds an object to the scene, on TOP of the stacking order. The caller's
    /// id is preserved if present; otherwise a fresh id is generated. Emits an
    /// `added` event and records one undoable command.
    #[wasm_bindgen(js_name = addObject)]
    pub fn add_object(&mut self, object: SceneObject) -> String {
        self.add_object_at(object, self.objects.len())
    }

    /// Like `addObject`, but inserts at Vec position `index` in the stacking
    /// order (0 = bottom/back; clamped to the current length). This is how the
    /// UI gives new objects their default layer in a SINGLE undo step — e.g. a
    /// new edge goes to index 0 (under the nodes it connects) and a new
    /// polyline goes just below its lowest outline edge, with no separate
    /// reorder command.
    #[wasm_bindgen(js_name = addObjectAt)]
    pub fn add_object_at(&mut self, object: SceneObject, index: usize) -> String {
        let creation = self.do_create(object, index);
        let id = creation.snapshot.id().to_string();
        self.record(Command::Created(vec![creation]));
        id
    }

    /// Adds several objects in ONE undoable action (e.g. paste), each appended
    /// on top in order. Empty ids get fresh ones; non-empty ids are preserved
    /// (so a pasted Path can keep references to its pasted edges, whose new ids
    /// the caller assigned). Returns the final ids, in input order.
    #[wasm_bindgen(js_name = addObjects)]
    pub fn add_objects(&mut self, objects: SceneObjects) -> Vec<String> {
        let creations: Vec<Creation> = objects
            .0
            .into_iter()
            .map(|object| self.do_create(object, self.objects.len()))
            .collect();
        let ids = creations.iter().map(|c| c.snapshot.id().to_string()).collect();
        if !creations.is_empty() {
            self.record(Command::Created(creations));
        }
        ids
    }

    /// Removes the given objects in ONE undoable action (e.g. "delete the
    /// selection"), dropping them from the selection too. Unknown ids are
    /// skipped; nothing is recorded if nothing was removed. When an Edge goes,
    /// every Path that referenced it loses the matching EdgeRef. Emits a
    /// `removed` event per object and an `updated` one per affected path.
    #[wasm_bindgen(js_name = removeObjects)]
    pub fn remove_objects(&mut self, ids: Vec<String>) {
        let removals: Vec<Removal> = ids.iter().filter_map(|id| self.do_remove(id)).collect();
        if !removals.is_empty() {
            self.record(Command::Removed(removals));
        }
    }

    /// Empties the document (File ▸ New): removes every object (and the
    /// selection with them) and WIPES the undo/redo history — a new document
    /// starts fresh, so "New" itself is not undoable. Emits a `removed` event
    /// per object so the canvas and panels repaint/reset.
    #[wasm_bindgen(js_name = clear)]
    pub fn clear(&mut self) {
        for id in self.ids() {
            self.do_remove(&id);
        }
        self.history.clear();
        self.redo_stack.clear();
        self.gesture = None;
    }

    /// Replaces the whole document with `objects` (File ▸ Open): clears the
    /// scene, then adds each object in order (Vec order = stacking order, as
    /// saved). Ids are preserved when present. The loaded state is the new
    /// baseline: undo/redo history starts EMPTY.
    ///
    /// Files can be malformed, so this is the one method that decodes its
    /// argument itself: on error it throws and the scene is left as it was. A
    /// typed `SceneObjects` argument would be decoded by the generated glue,
    /// which throws while holding the `&mut self` borrow and never releases
    /// it: every later call would fail with "recursive use of an object".
    #[wasm_bindgen(js_name = loadObjects)]
    pub fn load_objects(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "SceneObjects")] objects: JsValue,
    ) -> Result<(), serde_wasm_bindgen::Error> {
        self.replace_objects(SceneObjects::from_js(objects)?);
        Ok(())
    }

    /* --- per-kind updates: one method per scene object type ---------------- */
    /* The patch struct is typed, so calling these is type-safe end to end:
     * tsc enforces the patch shape on the JS side, and any field rename in
     * Rust forces matching updates here and (via the regenerated .d.ts) in
     * the UI. All of them go through `update`. */

    #[wasm_bindgen(js_name = updateNode)]
    pub fn update_node(&mut self, id: &str, patch: NodePatch) -> Result<(), JsValue> {
        self.update(id, Patch::Node(patch))
    }

    #[wasm_bindgen(js_name = updateEdge)]
    pub fn update_edge(&mut self, id: &str, patch: EdgePatch) -> Result<(), JsValue> {
        self.update(id, Patch::Edge(patch))
    }

    #[wasm_bindgen(js_name = updateText)]
    pub fn update_text(&mut self, id: &str, patch: TextPatch) -> Result<(), JsValue> {
        self.update(id, Patch::Text(patch))
    }

    #[wasm_bindgen(js_name = updatePath)]
    pub fn update_path(&mut self, id: &str, patch: PathPatch) -> Result<(), JsValue> {
        self.update(id, Patch::Path(patch))
    }

    /// Shows/hides an object (the Layers panel eye toggle), whatever its kind.
    /// Routed through the same patch pipeline as every other update, so it is
    /// UNDOABLE, no-op-safe, and emits the usual `updated` event (renderer and
    /// snap store react on their own).
    #[wasm_bindgen(js_name = setVisible)]
    pub fn set_visible(&mut self, id: &str, visible: bool) -> Result<(), JsValue> {
        let index = self.find_or_err(id)?;
        self.update(id, Patch::visibility(&self.objects[index], visible))
    }

    /* --- gesture grouping --------------------------------------------------- */
    /* During a gesture, every update accumulates into a single Command instead
     * of producing one Command per call. The backward is captured the FIRST
     * time each object is touched in the gesture, never overwritten — so undo
     * reverts to the pre-gesture state, not to an intermediate value. */

    /// Starts a gesture. Subsequent updates are accumulated into a single
    /// command until `end_gesture` is called. Nested begin_gesture (a begin
    /// without a matching end) is a no-op: the existing buffer keeps growing.
    #[wasm_bindgen(js_name = beginGesture)]
    pub fn begin_gesture(&mut self) {
        if self.gesture.is_none() {
            self.gesture = Some(GestureBuffer::default());
        }
    }

    /// Ends the current gesture. Emits one `Updated` command summarizing every
    /// touched object's change (or no command at all if the buffer is empty).
    /// No-op if no gesture is active.
    #[wasm_bindgen(js_name = endGesture)]
    pub fn end_gesture(&mut self) {
        if let Some(buf) = self.gesture.take() {
            if !buf.changes.is_empty() {
                self.record(Command::Updated(buf.changes));
            }
        }
    }

    /* --- stacking order ----------------------------------------------------- */

    /// Permutes the object Vec — which IS the draw/stacking order (first =
    /// back, last = front) — to match `ordered_ids`. Ids not present are
    /// ignored; any object missing from the list keeps its relative position
    /// at the end (defensive). Records a single `Reorder` command for undo and
    /// notifies so the canvas + layers panel repaint. No-op (no command) when
    /// the order is unchanged.
    #[wasm_bindgen(js_name = reorderObjects)]
    pub fn reorder_objects(&mut self, ordered_ids: Vec<String>) {
        let before = self.ids();
        self.set_order(&ordered_ids);
        let after = self.ids();
        if before != after {
            self.record(Command::Reorder { before, after });
        }
    }

    /* --- undo / redo --------------------------------------------------------- */
    /* History grows on every user-facing mutation; redo is cleared on every
     * "new" mutation but preserved when traversing history via undo/redo. */

    /// True when there is at least one command to undo.
    #[wasm_bindgen(js_name = canUndo)]
    pub fn can_undo(&self) -> bool {
        !self.history.is_empty()
    }

    /// True when there is at least one command to redo.
    #[wasm_bindgen(js_name = canRedo)]
    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }

    /// Reverses the most recent command and moves it onto the redo stack.
    /// Returns true if an undo happened. Emits the appropriate scene events
    /// so the UI updates automatically — no extra wiring required.
    ///
    /// Refused (like `redo`) while a gesture is open: the gesture's own changes
    /// are not on the history yet, so an OLDER action would be reverted under
    /// the drag in progress.
    #[wasm_bindgen(js_name = undo)]
    pub fn undo(&mut self) -> bool {
        if self.gesture.is_some() {
            return false;
        }
        let Some(command) = self.history.pop() else { return false };
        self.apply_inverse(&command);
        self.redo_stack.push(command);
        true
    }

    /// Re-applies the most recently undone command and moves it back onto the
    /// undo stack. Returns true if a redo happened.
    #[wasm_bindgen(js_name = redo)]
    pub fn redo(&mut self) -> bool {
        if self.gesture.is_some() {
            return false;
        }
        let Some(command) = self.redo_stack.pop() else { return false };
        self.apply_forward(&command);
        self.history.push(command);
        true
    }

    /* --- selection ---------------------------------------------------------- */

    #[wasm_bindgen(js_name = getSelection)]
    pub fn get_selection(&self) -> Vec<String> {
        self.selection.clone()
    }

    /// Replaces the selection with the given ids; unknown ids are ignored.
    #[wasm_bindgen(js_name = setSelection)]
    pub fn set_selection(&mut self, ids: Vec<String>) {
        self.selection = ids.into_iter().filter(|id| self.find(id).is_some()).collect();
    }

    /* --- subscriptions ----------------------------------------------------- */
    /* Listeners receive every scene mutation. The token returned by subscribe
     * is what unsubscribe takes back — a simple opaque handle so the UI can
     * drop listeners cleanly. */

    /// Registers a listener that receives every scene event. The returned
    /// token must be passed to `unsubscribe` to remove the listener.
    /// The callback signature is `(event: SceneEvent) => void`.
    #[wasm_bindgen(js_name = subscribe)]
    pub fn subscribe(&mut self, callback: Function) -> u32 {
        self.subscribers.add(callback)
    }

    /// Removes the listener previously registered with this token.
    #[wasm_bindgen(js_name = unsubscribe)]
    pub fn unsubscribe(&mut self, token: u32) {
        self.subscribers.remove(token);
    }

}

/* -------------------------------------------------------------------------- */
/* Edge sampling (for the renderer, the snap targets and the exporters)       */
/* -------------------------------------------------------------------------- */

#[wasm_bindgen]
impl Scene {
    /// Samples the DECORATED curve the renderer draws for an edge: the base
    /// curve (straight / arc / bezier) modulated by the line type (wavy /
    /// springy), endpoint-corrected so it starts/ends exactly on the edge's
    /// endpoints, returned as points + per-point unit tangents. The renderer
    /// stitches the points with tangent-aware quadratic Beziers for a smooth
    /// line without oversampling. `offset` shifts the strand along the base
    /// normal (the two strands of a `Multiplicity::Double` line use
    /// `+spacing/2` / `-spacing/2`; `0.0` is the centered curve).
    ///
    /// Stateless on Scene (no scene state read) to keep the call shape
    /// symmetric with the other methods.
    #[wasm_bindgen(js_name = sampleEdgePath)]
    pub fn sample_edge_path(
        &self,
        start: Point,
        end: Point,
        curvature: Curvature,
        angle: f64,
        line_type: LineType,
        offset: f64,
    ) -> EdgePath {
        geometry::sample_edge_path(start, end, curvature, angle, line_type, offset)
    }

    /// Samples the corrected BASELINE — the curve the decoration wraps around,
    /// with the same endpoint correction as `sampleEdgePath` but WITHOUT the
    /// wavy/springy displacement. Used to place on-curve markers and snap
    /// targets, and to draw the strands of a straight double line. `offset`
    /// shifts it along the base normal.
    #[wasm_bindgen(js_name = sampleEdgeBaseline)]
    pub fn sample_edge_baseline(
        &self,
        start: Point,
        end: Point,
        curvature: Curvature,
        angle: f64,
        line_type: LineType,
        offset: f64,
    ) -> EdgePolyline {
        geometry::sample_edge_baseline(start, end, curvature, angle, line_type, offset)
    }
}

/* -------------------------------------------------------------------------- */
/* Internals (not exposed to JS)                                              */
/* -------------------------------------------------------------------------- */

impl Scene {
    fn ids(&self) -> Vec<String> {
        self.objects.iter().map(|o| o.id().to_string()).collect()
    }

    fn find(&self, id: &str) -> Option<usize> {
        self.objects.iter().position(|o| o.id() == id)
    }

    fn find_or_err(&self, id: &str) -> Result<usize, JsValue> {
        self.find(id)
            .ok_or_else(|| JsValue::from_str(&format!("no object with id {id:?}")))
    }

    /// Returns the object's id, first giving it a fresh one if it has none.
    fn ensure_id(&mut self, object: &mut SceneObject) -> String {
        if object.id().is_empty() {
            self.last_id += 1;
            object.common_mut().id = format!("{}#{}", object.kind(), self.last_id);
        }
        object.id().to_string()
    }

    /// The body of `load_objects`, once the objects are decoded.
    fn replace_objects(&mut self, objects: SceneObjects) {
        self.clear();
        for mut object in objects.0 {
            let id = self.ensure_id(&mut object);
            // Keep the id generator ahead of any loaded "kind#N" id, so an
            // object created later in the session can't mint a duplicate.
            let number = id.rsplit_once('#').and_then(|(_, n)| n.parse().ok());
            self.last_id = self.last_id.max(number.unwrap_or(0));
            self.do_add(object, self.objects.len());
        }
    }

    /* --- mutators (used by both the public methods AND undo/redo) -----------
     * They change the state and emit the scene events, but do NOT touch the
     * history: the public methods record the matching Command after calling
     * them, undo/redo call them without recording. */

    /// Inserts at Vec position `index` (clamped to [0, len]) — the stacking
    /// slot: 0 = bottom/back, len = top/front.
    fn do_add(&mut self, object: SceneObject, index: usize) {
        let id = object.id().to_string();
        let index = index.min(self.objects.len());
        self.objects.insert(index, object);
        self.subscribers.notify(events::added(id));
    }

    /// Adds a NEW object (see `do_add`), returning what the history needs to
    /// add it again.
    fn do_create(&mut self, mut object: SceneObject, index: usize) -> Creation {
        self.ensure_id(&mut object);
        let index = index.min(self.objects.len());
        self.do_add(object.clone(), index);
        Creation { snapshot: object, index }
    }

    /// Reorders `self.objects` to match `ordered_ids` (stable: objects not in
    /// the list keep their relative order, sorted to the end). Emits one
    /// `updated` event — enough to trigger a full repaint of the canvas and the
    /// layers panel.
    fn set_order(&mut self, ordered_ids: &[String]) {
        let rank: HashMap<&str, usize> = ordered_ids
            .iter()
            .enumerate()
            .map(|(i, s)| (s.as_str(), i))
            .collect();
        let tail = ordered_ids.len();
        self.objects
            .sort_by_key(|o| *rank.get(o.id()).unwrap_or(&tail));
        if let Some(first) = self.objects.first() {
            self.subscribers.notify(events::updated(first.id()));
        }
    }

    /// Removes an object, returning it together with its Vec position (the
    /// stacking slot, so undo can re-insert it exactly where it was). If the
    /// object is an Edge, also strips every EdgeRef with that id from every
    /// Path in the scene and emits `updated` for each affected path; the
    /// stripped refs are part of the returned record, so undo can put them
    /// back. `None` when there is no such object.
    fn do_remove(&mut self, id: &str) -> Option<Removal> {
        let index = self.find(id)?;
        let snapshot = self.objects.remove(index);
        self.selection.retain(|s| s != id);

        let path_refs_dropped = match snapshot {
            SceneObject::Edge(_) => self.strip_edge_refs(id),
            _ => Vec::new(),
        };

        self.subscribers.notify(events::removed(id));
        Some(Removal { snapshot, index, path_refs_dropped })
    }

    /// Walks every Path and removes any EdgeRef pointing at `edge_id`,
    /// returning a record of what was stripped. Emits an `updated` event for
    /// every path that lost at least one ref (done after the mutation loop
    /// to keep the borrow checker happy — subscribers and objects are
    /// distinct fields but a mutable borrow on objects blocks other access).
    fn strip_edge_refs(&mut self, edge_id: &str) -> Vec<DroppedEdgeRef> {
        let mut dropped = Vec::new();
        let mut touched_paths: Vec<String> = Vec::new();
        for obj in self.objects.iter_mut() {
            let SceneObject::Path(path) = obj else { continue };
            let mut touched = false;
            // Walk backwards so removing keeps remaining indices valid for
            // subsequent removals. Each captured `index` is the position
            // AFTER all earlier (higher-index) removals — that matches what
            // restore_dropped_refs needs when it re-inserts left to right.
            let mut i = path.edges.len();
            while i > 0 {
                i -= 1;
                if path.edges[i].id == edge_id {
                    let edge_ref = path.edges.remove(i);
                    dropped.push(DroppedEdgeRef {
                        path_id: path.common.id.clone(),
                        index: i,
                        edge_ref,
                    });
                    touched = true;
                }
            }
            if touched {
                touched_paths.push(path.common.id.clone());
            }
        }
        // Emit notifications now that the mutable borrow on objects is gone.
        for id in touched_paths {
            self.subscribers.notify(events::updated(id));
        }
        // Sort by (path_id, index ascending) so undo can re-insert in order
        // without indices shifting under it.
        dropped.sort_by(|a, b| a.path_id.cmp(&b.path_id).then(a.index.cmp(&b.index)));
        dropped
    }

    /// Re-inserts a previously dropped EdgeRef into its path at the recorded
    /// position, used by undo. If the path no longer exists in the scene
    /// (e.g. it was also removed), the entry is silently skipped.
    fn restore_dropped_refs(&mut self, dropped: &[DroppedEdgeRef]) {
        // Process per path so the resulting position math stays simple.
        // The caller (undo) hands us entries already sorted by (path_id,
        // index ascending), which is the order needed for cumulative
        // insertion.
        let mut touched_paths: Vec<String> = Vec::new();
        for entry in dropped {
            let Some(pos) = self.find(&entry.path_id) else { continue };
            let SceneObject::Path(path) = &mut self.objects[pos] else { continue };
            let idx = entry.index.min(path.edges.len());
            path.edges.insert(idx, entry.edge_ref.clone());
            if !touched_paths.contains(&entry.path_id) {
                touched_paths.push(entry.path_id.clone());
            }
        }
        for id in touched_paths {
            self.subscribers.notify(events::updated(id));
        }
    }

    /// Applies `patch` to an object KNOWN to be of the matching kind.
    fn do_update(&mut self, index: usize, patch: Patch) {
        let object = &mut self.objects[index];
        patch.apply(object);
        self.subscribers.notify(events::updated(object.id()));
    }

    /* --- update orchestration ----------------------------------------------- */

    /// The shared body of every public `update_*` method. Captures the previous
    /// values BEFORE applying the patch, so undo can restore them, and routes
    /// the change to the open gesture, if any, or straight to the history. A
    /// patch that changes nothing is dropped: no command, no event.
    fn update(&mut self, id: &str, mut forward: Patch) -> Result<(), JsValue> {
        let index = self.find_or_err(id)?;
        let object = &self.objects[index];
        let Some(mut backward) = forward.capture(object) else {
            return Err(JsValue::from_str(&format!(
                "object {id:?} is a {}, not a {}",
                object.kind(),
                forward.kind()
            )));
        };
        if forward == backward {
            return Ok(());
        }
        backward.include_derived_angle(object);
        self.do_update(index, forward.clone());
        forward.include_derived_angle(&self.objects[index]);
        let change = ObjectChange { id: id.to_string(), forward, backward };
        match &mut self.gesture {
            Some(gesture) => gesture.push(change),
            None => self.record(Command::Updated(vec![change])),
        }
        Ok(())
    }

    /* --- history recording -------------------------------------------------- */

    /// Pushes a command onto the history stack and clears the redo stack. A
    /// "new" mutation invalidates any pending redos.
    fn record(&mut self, command: Command) {
        self.history.push(command);
        self.redo_stack.clear();
    }

    /// Re-applies a command's FORWARD effect, without touching the stacks.
    /// Used by redo. The EdgeRefs a removal strips are recomputed from the
    /// scene rather than read from the command.
    fn apply_forward(&mut self, command: &Command) {
        match command {
            Command::Created(creations) => {
                for c in creations {
                    self.do_add(c.snapshot.clone(), c.index);
                }
            }
            Command::Removed(removals) => {
                for r in removals {
                    self.do_remove(r.snapshot.id());
                }
            }
            Command::Updated(changes) => {
                for c in changes {
                    self.reapply(&c.id, &c.forward);
                }
            }
            Command::Reorder { after, .. } => self.set_order(after),
        }
    }

    /// Applies a command's INVERSE effect, without touching the stacks. Used
    /// by undo. Creations and removals are walked in REVERSE: that exactly
    /// inverts the original sequence, so the stacking positions and the
    /// EdgeRef indices (captured against the state of that moment) line up.
    fn apply_inverse(&mut self, command: &Command) {
        match command {
            Command::Created(creations) => {
                for c in creations.iter().rev() {
                    self.do_remove(c.snapshot.id());
                }
            }
            Command::Removed(removals) => {
                for r in removals.iter().rev() {
                    self.do_add(r.snapshot.clone(), r.index);
                    self.restore_dropped_refs(&r.path_refs_dropped);
                }
            }
            Command::Updated(changes) => {
                for c in changes {
                    self.reapply(&c.id, &c.backward);
                }
            }
            Command::Reorder { before, .. } => self.set_order(before),
        }
    }

    /// Applies one recorded patch, if its object is still in the scene.
    fn reapply(&mut self, id: &str, patch: &Patch) {
        if let Some(index) = self.find(id) {
            self.do_update(index, patch.clone());
        }
    }
}

#[cfg(test)]
mod tests;
