/* =============================================================================
 * engine/src/scene.rs — The document state, exposed to JS
 * -----------------------------------------------------------------------------
 * The `Scene` is the live document: the list of objects (in z order) and the
 * current selection. It is exposed to JavaScript as a #[wasm_bindgen] class.
 * The UI (TS) is a thin shell that reads from the scene and sends commands;
 * the model and the domain logic live HERE.
 *
 * Property edits cross the boundary as a typed PATCH per object kind: a struct
 * with every editable field optional (NodePatch / EdgePatch / TextPatch /
 * PathPatch). Type safety is end to end — Rust checks the field types, tsify
 * propagates the same shape to TS as `Partial<...>`-like types.
 *
 * What is here NOW (scaffold):
 *   - add object, list objects, get/set selection;
 *   - apply a patch to an object of a given kind.
 * What is intentionally NOT here yet:
 *   - geometry sampling (curves, marker placement);
 *   - LaTeX/Typst export;
 *   - undo/redo (stubbed below for the structure).
 * These come in a later round, once the shape of the model has settled in use.
 * ========================================================================== */

use js_sys::Function;
use serde::{Deserialize, Serialize};
use tsify::Tsify;
use wasm_bindgen::prelude::*;

use crate::events::{self, Subscribers};
use crate::history::{
    self, backward_for_edge, backward_for_node, backward_for_path, backward_for_text, Command,
    Creation, DroppedEdgeRef, GestureBuffer, ObjectChange, Patch, Removal,
};
use crate::objects::{AlignX, AlignY, Edge, Node, PathObject, SceneObject, SceneObjects, Text};
use crate::values::{
    CurveMarker, Curvature, EdgeRef, Filling, Glyph, GlyphShape, LineType, Multiplicity, Point,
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
 * their types. Renaming a field on Node forces a corresponding rename on
 * NodePatch (compile error otherwise), and tsc on the UI side will then
 * complain about any stale call sites.
 * -------------------------------------------------------------------------- */

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(default, rename_all = "camelCase")]
pub struct NodePatch {
    pub visible: Option<bool>,
    /// Replaces the previous `shape` + `scale_x` + `scale_y` triple: shape
    /// now carries its own dimensions as variant fields.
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
/* Apply a patch to an object in place                                         */
/* -------------------------------------------------------------------------- */

/// Macro: write each `Some(v)` field of the patch into the target object.
/// Centralizes the "if set, assign" pattern so each patch handler is one line
/// per field instead of a manual if-let.
macro_rules! apply_patch_fields {
    ($target:expr, $patch:expr, [ $( $field:ident ),* $(,)? ]) => {
        $(
            if let Some(v) = $patch.$field {
                $target.$field = v;
            }
        )*
    };
}

fn apply_node_patch(node: &mut Node, patch: NodePatch) {
    if let Some(v) = patch.visible {
        node.common.visible = v;
    }
    if let Some(v) = patch.shape {
        node.glyph.shape = v;
    }
    if let Some(v) = patch.stroke {
        node.glyph.stroke = v;
    }
    if let Some(v) = patch.filling {
        node.glyph.filling = v;
    }
    apply_patch_fields!(node, patch, [center, direction]);
}

fn apply_edge_patch(edge: &mut Edge, patch: EdgePatch) {
    if let Some(v) = patch.visible {
        edge.common.visible = v;
    }
    apply_patch_fields!(
        edge,
        patch,
        [start, end, curvature, angle, stroke, line_type, multiplicity, markers]
    );
    // `angle` was applied above (so an explicit value lands first), then the
    // refresh overrides it whenever the edge is OPEN — keeping it equal to the
    // chord orientation. A CLOSED loop keeps whatever was set (patch or the last
    // open value), which is the analytic continuation of the closing arc.
    refresh_edge_angle(edge);
}

/// Maintains `Edge::angle`: OPEN edge → the chord orientation
/// `atan2(end - start)` in degrees; CLOSED loop (coincident endpoints) → keep
/// the current value (it is the loop rotation). See `Edge::angle`.
fn refresh_edge_angle(edge: &mut Edge) {
    let dx = edge.end.x - edge.start.x;
    let dy = edge.end.y - edge.start.y;
    if dx.hypot(dy) > 1e-6 {
        edge.angle = dy.atan2(dx).to_degrees();
    }
}

fn apply_text_patch(text: &mut Text, patch: TextPatch) {
    if let Some(v) = patch.visible {
        text.common.visible = v;
    }
    apply_patch_fields!(text, patch, [position, align_x, align_y, content]);
}

fn apply_path_patch(path: &mut PathObject, patch: PathPatch) {
    if let Some(v) = patch.visible {
        path.common.visible = v;
    }
    apply_patch_fields!(path, patch, [edges, filling]);
}

/* -------------------------------------------------------------------------- */
/* The Scene class                                                             */
/* -------------------------------------------------------------------------- */

#[wasm_bindgen]
pub struct Scene {
    objects: Vec<SceneObject>,
    selection: Vec<String>,
    next_id: u64,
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

impl Default for Scene {
    fn default() -> Self {
        Self {
            objects: Vec::new(),
            selection: Vec::new(),
            next_id: 1,
            subscribers: Subscribers::default(),
            history: Vec::new(),
            redo_stack: Vec::new(),
            gesture: None,
        }
    }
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
    /// `added` event and records a `Created` command on the history (clears
    /// the redo stack).
    #[wasm_bindgen(js_name = addObject)]
    pub fn add_object(&mut self, object: SceneObject) -> String {
        let index = self.objects.len();
        self.add_object_at(object, index)
    }

    /// Like `addObject`, but inserts at Vec position `index` in the stacking
    /// order (0 = bottom/back; clamped to the current length). This is how the
    /// UI gives new objects their default layer in a SINGLE undo step — e.g. a
    /// new edge goes to index 0 (under the nodes it connects) and a new
    /// polyline goes just below its lowest outline edge, with no separate
    /// reorder command.
    #[wasm_bindgen(js_name = addObjectAt)]
    pub fn add_object_at(&mut self, object: SceneObject, index: usize) -> String {
        let mut object = object;
        let id = self.ensure_id(&mut object);
        let snapshot = object.clone();
        let index = index.min(self.objects.len());
        self.do_add_silent(object, index);
        self.record(Command::Created { snapshot, index });
        id
    }

    /// Adds several objects in ONE undoable action (e.g. paste), each appended
    /// on top in order. Empty ids get fresh ones; non-empty ids are preserved
    /// (so a pasted Path can keep references to its pasted edges, whose new ids
    /// the caller assigned). Returns the final ids, in input order. Records a
    /// single `CreatedMany` command so one undo removes the whole paste.
    /// Takes the `SceneObjects` newtype (wasm-bindgen has no Vec<SceneObject>
    /// ABI — same wrapper as `loadObjects`; on the TS side it's `SceneObject[]`).
    #[wasm_bindgen(js_name = addObjects)]
    pub fn add_objects(&mut self, objects: SceneObjects) -> Vec<String> {
        let objects = objects.0;
        let mut ids = Vec::with_capacity(objects.len());
        let mut creations = Vec::with_capacity(objects.len());
        for object in objects {
            let mut object = object;
            let id = self.ensure_id(&mut object);
            let index = self.objects.len();
            let snapshot = object.clone();
            self.do_add_silent(object, index);
            creations.push(Creation { snapshot, index });
            ids.push(id);
        }
        if !creations.is_empty() {
            self.record(Command::CreatedMany { creations });
        }
        ids
    }

    /// Removes the object with the given id; returns true if something was
    /// removed. Also drops it from the current selection. If the object is an
    /// Edge, every Path that referenced it has the matching EdgeRef stripped.
    /// Emits a `removed` event (and one `updated` event per affected path) and
    /// records a `Removed` command on success.
    #[wasm_bindgen(js_name = removeObject)]
    pub fn remove_object(&mut self, id: &str) -> bool {
        match self.do_remove_silent(id) {
            Some((snapshot, index, path_refs_dropped)) => {
                self.record(Command::Removed {
                    snapshot,
                    index,
                    path_refs_dropped,
                });
                true
            }
            None => false,
        }
    }

    /// Removes several objects in ONE undoable action (e.g. "delete the
    /// selection"). Unknown ids are skipped. Records a single `RemovedMany`
    /// command so one undo restores them all; no command is recorded if nothing
    /// was actually removed.
    #[wasm_bindgen(js_name = removeObjects)]
    pub fn remove_objects(&mut self, ids: Vec<String>) {
        let mut removals = Vec::new();
        for id in &ids {
            if let Some((snapshot, index, path_refs_dropped)) = self.do_remove_silent(id) {
                removals.push(Removal {
                    snapshot,
                    index,
                    path_refs_dropped,
                });
            }
        }
        if !removals.is_empty() {
            self.record(Command::RemovedMany { removals });
        }
    }

    /// Empties the document (File ▸ New): removes every object (and the
    /// selection with them) and WIPES the undo/redo history — a new document
    /// starts fresh, so "New" itself is not undoable. Emits a `removed` event
    /// per object so the canvas and panels repaint/reset.
    #[wasm_bindgen(js_name = clear)]
    pub fn clear(&mut self) {
        let ids: Vec<String> = self.objects.iter().map(|o| o.id().to_string()).collect();
        for id in &ids {
            let _ = self.do_remove_silent(id);
        }
        self.history.clear();
        self.redo_stack.clear();
        self.gesture = None;
    }

    /// Replaces the whole document with `objects` (File ▸ Open): clears the
    /// scene, then adds each object in order (Vec order = stacking order, as
    /// saved). Ids are preserved when present. The loaded state is the new
    /// baseline: undo/redo history starts EMPTY.
    #[wasm_bindgen(js_name = loadObjects)]
    pub fn load_objects(&mut self, objects: SceneObjects) {
        self.clear();
        for mut object in objects.0 {
            let id = self.ensure_id(&mut object);
            // Keep the id generator ahead of any loaded "kind#N" id, so an
            // object created later in the session can't mint a duplicate.
            if let Some(pos) = id.rfind('#') {
                if let Ok(n) = id[pos + 1..].parse::<u64>() {
                    self.next_id = self.next_id.max(n + 1);
                }
            }
            let index = self.objects.len();
            self.do_add_silent(object, index);
        }
    }

    /* --- per-kind updates: one method per scene object type ---------------- */
    /* The patch struct is typed, so calling these is type-safe end to end:
     * tsc enforces the patch shape on the JS side, and any field rename in
     * Rust forces matching updates here and (via the regenerated .d.ts) in
     * the UI.
     *
     * Each method captures the backward patch BEFORE applying the forward, so
     * undo can restore the exact pre-edit values. If forward == backward (a
     * "no-op" update — same value already there), no Command is emitted and
     * no `updated` event is fired: the scene is genuinely unchanged. */

    #[wasm_bindgen(js_name = updateNode)]
    pub fn update_node(&mut self, id: &str, patch: NodePatch) -> Result<(), JsValue> {
        let backward = {
            let obj = self.find_or_err(id)?;
            match obj {
                SceneObject::Node(n) => backward_for_node(n, &patch),
                other => return Err(kind_mismatch(id, "node", other)),
            }
        };
        self.update_internal(id, Patch::Node(patch), Patch::Node(backward))
    }

    #[wasm_bindgen(js_name = updateEdge)]
    pub fn update_edge(&mut self, id: &str, patch: EdgePatch) -> Result<(), JsValue> {
        let backward = {
            let obj = self.find_or_err(id)?;
            match obj {
                SceneObject::Edge(e) => backward_for_edge(e, &patch),
                other => return Err(kind_mismatch(id, "edge", other)),
            }
        };
        self.update_internal(id, Patch::Edge(patch), Patch::Edge(backward))
    }

    #[wasm_bindgen(js_name = updateText)]
    pub fn update_text(&mut self, id: &str, patch: TextPatch) -> Result<(), JsValue> {
        let backward = {
            let obj = self.find_or_err(id)?;
            match obj {
                SceneObject::Text(t) => backward_for_text(t, &patch),
                other => return Err(kind_mismatch(id, "text", other)),
            }
        };
        self.update_internal(id, Patch::Text(patch), Patch::Text(backward))
    }

    #[wasm_bindgen(js_name = updatePath)]
    pub fn update_path(&mut self, id: &str, patch: PathPatch) -> Result<(), JsValue> {
        let backward = {
            let obj = self.find_or_err(id)?;
            match obj {
                SceneObject::Path(p) => backward_for_path(p, &patch),
                other => return Err(kind_mismatch(id, "path", other)),
            }
        };
        self.update_internal(id, Patch::Path(patch), Patch::Path(backward))
    }

    /// Shows/hides an object (the Layers panel eye toggle), whatever its kind.
    /// Routed through the same patch pipeline as every other update, so it is
    /// UNDOABLE, no-op-safe, and emits the usual `updated` event (renderer and
    /// snap store react on their own).
    #[wasm_bindgen(js_name = setVisible)]
    pub fn set_visible(&mut self, id: &str, visible: bool) -> Result<(), JsValue> {
        let (forward, backward) = {
            let obj = self.find_or_err(id)?;
            let was = match obj {
                SceneObject::Node(o) => o.common.visible,
                SceneObject::Edge(o) => o.common.visible,
                SceneObject::Text(o) => o.common.visible,
                SceneObject::Path(o) => o.common.visible,
            };
            let pair = |f: Option<bool>, b: Option<bool>| -> (Patch, Patch) {
                match obj {
                    SceneObject::Node(_) => (
                        Patch::Node(NodePatch { visible: f, ..Default::default() }),
                        Patch::Node(NodePatch { visible: b, ..Default::default() }),
                    ),
                    SceneObject::Edge(_) => (
                        Patch::Edge(EdgePatch { visible: f, ..Default::default() }),
                        Patch::Edge(EdgePatch { visible: b, ..Default::default() }),
                    ),
                    SceneObject::Text(_) => (
                        Patch::Text(TextPatch { visible: f, ..Default::default() }),
                        Patch::Text(TextPatch { visible: b, ..Default::default() }),
                    ),
                    SceneObject::Path(_) => (
                        Patch::Path(PathPatch { visible: f, ..Default::default() }),
                        Patch::Path(PathPatch { visible: b, ..Default::default() }),
                    ),
                }
            };
            pair(Some(visible), Some(was))
        };
        self.update_internal(id, forward, backward)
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
            if !buf.is_empty() {
                self.record(Command::Updated { changes: buf.entries });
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
        let before: Vec<String> =
            self.objects.iter().map(|o| o.id().to_string()).collect();
        self.set_order(&ordered_ids);
        let after: Vec<String> =
            self.objects.iter().map(|o| o.id().to_string()).collect();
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
    #[wasm_bindgen(js_name = undo)]
    pub fn undo(&mut self) -> bool {
        let cmd = match self.history.pop() {
            Some(c) => c,
            None => return false,
        };
        self.apply_inverse_silent(&cmd);
        self.redo_stack.push(cmd);
        true
    }

    /// Re-applies the most recently undone command and moves it back onto the
    /// history. Returns true if a redo happened.
    #[wasm_bindgen(js_name = redo)]
    pub fn redo(&mut self) -> bool {
        let cmd = match self.redo_stack.pop() {
            Some(c) => c,
            None => return false,
        };
        self.apply_forward_silent(&cmd);
        self.history.push(cmd);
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

    /* --- internals --------------------------------------------------------- */

    fn find(&self, id: &str) -> Option<usize> {
        self.objects.iter().position(|o| o.id() == id)
    }

    fn find_or_err(&self, id: &str) -> Result<&SceneObject, JsValue> {
        match self.objects.iter().position(|o| o.id() == id) {
            Some(i) => Ok(&self.objects[i]),
            None => Err(JsValue::from_str(&format!("no object with id {id:?}"))),
        }
    }

    fn ensure_id(&mut self, object: &mut SceneObject) -> String {
        let needs_id = object.id().is_empty();
        if needs_id {
            let id = format!("{}#{}", kind_str(object), self.next_id);
            self.next_id += 1;
            set_id(object, id.clone());
            id
        } else {
            object.id().to_string()
        }
    }

    /* --- silent mutators (used by both user-facing methods AND undo/redo) ---
     * "Silent" means: mutate state + emit the scene event, but do NOT touch
     * the history/redo stacks. The public methods record the appropriate
     * Command after calling these; undo/redo call them without recording. */

    /// Inserts at Vec position `index` (clamped to [0, len]) — the stacking
    /// slot: 0 = bottom/back, len = top/front.
    fn do_add_silent(&mut self, object: SceneObject, index: usize) {
        let id = object.id().to_string();
        let index = index.min(self.objects.len());
        self.objects.insert(index, object);
        self.subscribers.notify(events::added(&id));
    }

    /// Reorders `self.objects` to match `ordered_ids` (stable: objects not in
    /// the list keep their relative order, sorted to the end). Emits one
    /// `updated` event — enough to trigger a full repaint of the canvas and the
    /// layers panel. Does NOT record history (callers decide; undo/redo use
    /// this directly). "Silent" in the same sense as the other do_*_silent.
    fn set_order(&mut self, ordered_ids: &[String]) {
        let rank: std::collections::HashMap<&str, usize> = ordered_ids
            .iter()
            .enumerate()
            .map(|(i, s)| (s.as_str(), i))
            .collect();
        let tail = ordered_ids.len();
        self.objects
            .sort_by_key(|o| *rank.get(o.id()).unwrap_or(&tail));
        if let Some(first) = self.objects.first() {
            let id = first.id().to_string();
            self.subscribers.notify(events::updated(&id));
        }
    }

    /// Removes an object, returning it together with its Vec position (the
    /// stacking slot, so undo can re-insert it exactly where it was). If the
    /// object is an Edge, also strips every EdgeRef with that id from every
    /// Path in the scene, emits `updated` for each affected path, and returns
    /// the list of stripped (path_id, index, edge_ref) tuples — so undo can
    /// put them back. For non-edges, that list is always empty.
    fn do_remove_silent(
        &mut self,
        id: &str,
    ) -> Option<(SceneObject, usize, Vec<DroppedEdgeRef>)> {
        let pos = self.find(id)?;
        let removed = self.objects.remove(pos);
        self.selection.retain(|s| s != id);

        let path_refs_dropped = if matches!(removed, SceneObject::Edge(_)) {
            self.strip_edge_refs(id)
        } else {
            Vec::new()
        };

        self.subscribers.notify(events::removed(id));
        Some((removed, pos, path_refs_dropped))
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
            self.subscribers.notify(events::updated(&id));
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
            self.subscribers.notify(events::updated(&id));
        }
    }

    /// Applies a Patch to the targeted object. Returns an error if the object
    /// does not exist or has the wrong kind.
    fn do_update_silent(&mut self, id: &str, patch: Patch) -> Result<(), JsValue> {
        // Look up by position first; the &mut borrow only lives inside the
        // match arms, so we can call notify() right after.
        let pos = self.find(id).ok_or_else(|| {
            JsValue::from_str(&format!("no object with id {id:?}"))
        })?;
        let kind = patch.kind();
        {
            let obj = &mut self.objects[pos];
            match (obj, patch) {
                (SceneObject::Node(n), Patch::Node(p)) => apply_node_patch(n, p),
                (SceneObject::Edge(e), Patch::Edge(p)) => apply_edge_patch(e, p),
                (SceneObject::Text(t), Patch::Text(p)) => apply_text_patch(t, p),
                (SceneObject::Path(o), Patch::Path(p)) => apply_path_patch(o, p),
                (other, _) => return Err(kind_mismatch(id, kind, other)),
            }
        }
        self.subscribers.notify(events::updated(id));
        Ok(())
    }

    /* --- update orchestration ----------------------------------------------- */

    /// The shared body of every public `update_*` method: drops no-op edits,
    /// applies the forward, and routes recording to the gesture buffer (if a
    /// gesture is active) or directly to history. The caller has already
    /// produced the matching `forward`/`backward` Patches.
    fn update_internal(
        &mut self,
        id: &str,
        forward: Patch,
        backward: Patch,
    ) -> Result<(), JsValue> {
        if history::is_noop(&forward, &backward) {
            return Ok(());
        }
        self.do_update_silent(id, forward.clone())?;
        match &mut self.gesture {
            Some(buf) => {
                let mut backward_opt = Some(backward);
                buf.push_update(id, forward, || backward_opt.take().unwrap());
            }
            None => {
                self.record(Command::Updated {
                    changes: vec![ObjectChange {
                        id: id.to_string(),
                        forward,
                        backward,
                    }],
                });
            }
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
    /// Used by redo. For Removed, we recompute the path strip live (rather
    /// than reusing the snapshotted list) so the scene state at redo time
    /// dictates the new strip — keeping the model self-consistent if the
    /// scene was edited in between.
    fn apply_forward_silent(&mut self, command: &Command) {
        match command {
            Command::Created { snapshot, index } => {
                self.do_add_silent(snapshot.clone(), *index);
            }
            Command::CreatedMany { creations } => {
                // Redo: re-add in forward order at the recorded indices.
                for c in creations {
                    self.do_add_silent(c.snapshot.clone(), c.index);
                }
            }
            Command::Removed { snapshot, .. } => {
                let _ = self.do_remove_silent(snapshot.id());
            }
            Command::RemovedMany { removals } => {
                // Redo: remove again, forward order (strips are recomputed live
                // by do_remove_silent, matching single-Removed redo).
                for r in removals {
                    let _ = self.do_remove_silent(r.snapshot.id());
                }
            }
            Command::Updated { changes } => {
                for change in changes {
                    let _ = self.do_update_silent(&change.id, change.forward.clone());
                }
            }
            Command::Reorder { after, .. } => {
                self.set_order(after);
            }
        }
    }

    /// Applies a command's INVERSE effect, without touching the stacks. Used
    /// by undo. For Removed, we restore the object first AND re-insert every
    /// dropped EdgeRef into its original path at the recorded position.
    fn apply_inverse_silent(&mut self, command: &Command) {
        match command {
            Command::Created { snapshot, .. } => {
                let _ = self.do_remove_silent(snapshot.id());
            }
            Command::CreatedMany { creations } => {
                // Undo: remove in REVERSE order — the exact inverse of the add
                // sequence (mirror of RemovedMany's undo).
                for c in creations.iter().rev() {
                    let _ = self.do_remove_silent(c.snapshot.id());
                }
            }
            Command::Removed {
                snapshot,
                index,
                path_refs_dropped,
            } => {
                self.do_add_silent(snapshot.clone(), *index);
                self.restore_dropped_refs(path_refs_dropped);
            }
            Command::RemovedMany { removals } => {
                // Undo: re-add in REVERSE removal order, each at its recorded
                // Vec index — that exactly inverts the removal sequence, so
                // both the stacking positions AND the dropped-EdgeRef indices
                // (captured against the progressively-shrinking state) line up.
                for r in removals.iter().rev() {
                    self.do_add_silent(r.snapshot.clone(), r.index);
                    self.restore_dropped_refs(&r.path_refs_dropped);
                }
            }
            Command::Updated { changes } => {
                for change in changes {
                    let _ = self.do_update_silent(&change.id, change.backward.clone());
                }
            }
            Command::Reorder { before, .. } => {
                self.set_order(before);
            }
        }
    }
}

/* -------------------------------------------------------------------------- */
/* Small helpers (free functions, kept out of the wasm_bindgen impl)          */
/* -------------------------------------------------------------------------- */

fn kind_str(obj: &SceneObject) -> &'static str {
    match obj {
        SceneObject::Node(_) => "node",
        SceneObject::Edge(_) => "edge",
        SceneObject::Text(_) => "text",
        SceneObject::Path(_) => "path",
    }
}

fn set_id(obj: &mut SceneObject, id: String) {
    match obj {
        SceneObject::Node(o) => o.common.id = id,
        SceneObject::Edge(o) => o.common.id = id,
        SceneObject::Text(o) => o.common.id = id,
        SceneObject::Path(o) => o.common.id = id,
    }
}

fn kind_mismatch(id: &str, expected: &str, actual: &SceneObject) -> JsValue {
    JsValue::from_str(&format!(
        "object {id:?} is a {}, not a {expected}",
        kind_str(actual)
    ))
}

/* -------------------------------------------------------------------------- */
/* Convenience constructors (factories the UI can call to add defaults)        */
/* -----------------------------------------------------------------------------
 * Optional shorthands so the UI does not have to build a full object literal
 * for the common "create at point P" flow. They return the new object's id.
 * The defaults mirror the schema defaults on the TS side.
 * -------------------------------------------------------------------------- */

#[wasm_bindgen]
impl Scene {
    /// Adds a node at `center` with default visuals; returns the new id.
    #[wasm_bindgen(js_name = createNode)]
    pub fn create_node(&mut self, center: Point) -> String {
        let node = Node {
            common: empty_common(),
            glyph: default_glyph(),
            center,
            direction: 0.0,
        };
        self.add_object(SceneObject::Node(node))
    }

    /// Adds a straight edge between `start` and `end`; returns the new id.
    #[wasm_bindgen(js_name = createEdge)]
    pub fn create_edge(&mut self, start: Point, end: Point) -> String {
        let mut edge = Edge {
            common: empty_common(),
            start,
            end,
            // Default to a straight segment (Arc with zero sagitta). The user
            // edits this via the Curvature variant; Bezier is opt-in.
            curvature: Curvature::Arc { sagitta: 0.0 },
            angle: 0.0,
            stroke: default_line_stroke(),
            line_type: LineType::Straight,
            multiplicity: Multiplicity::Single,
            markers: Vec::new(),
        };
        // Seed the chord-orientation backup from the initial endpoints.
        refresh_edge_angle(&mut edge);
        self.add_object(SceneObject::Edge(edge))
    }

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
    ) -> crate::geometry::EdgePath {
        crate::geometry::sample_edge_path(start, end, curvature, angle, line_type, offset)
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
    ) -> crate::geometry::EdgePolyline {
        crate::geometry::sample_edge_baseline(start, end, curvature, angle, line_type, offset)
    }
}

fn empty_common() -> crate::objects::Common {
    crate::objects::Common {
        id: String::new(),
        visible: true,
    }
}

fn default_glyph() -> Glyph {
    // Default size matches the legacy `r = 8` + `scale = 1` combination:
    // an ellipse of half-axes 8 occupies the same screen footprint as the
    // old default circle.
    Glyph {
        shape: GlyphShape::Ellipse { rx: 8.0, ry: 8.0 },
        stroke: default_line_stroke(),
        filling: Filling::None,
    }
}

fn default_line_stroke() -> Stroke {
    Stroke::Line {
        width: 2.0,
        style: crate::values::StrokeStyle::Solid,
        color: crate::values::Color {
            r: 34,
            g: 34,
            b: 34,
            a: 1.0,
        },
        cap: crate::values::LineCap::Round,
    }
}
