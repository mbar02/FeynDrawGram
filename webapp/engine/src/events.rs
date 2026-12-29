/* =============================================================================
 * engine/src/events.rs — Scene change events + subscriber registry
 * -----------------------------------------------------------------------------
 * Whenever the scene mutates, an event is queued for every subscriber (the
 * renderer, the panels, the snap store). An action on N objects queues N
 * events, all delivered after the engine has finished: a view that repaints as
 * a whole coalesces them into one repaint (ts/ui/coalesce.ts).
 *
 * Event shape: `{ kind: "added" | "removed" | "updated", id }`. The UI looks
 * up the object via Scene::getObject when it needs the full data, so the
 * payload stays minimal and the boundary cost is bounded.
 *
 * Subscriber identity: `subscribe(callback)` returns a `u32` token; the same
 * token passed to `unsubscribe(token)` removes that listener. This lets the
 * UI cleanly drop listeners (e.g. when a component unmounts).
 *
 * Copyright (C) 2026 Martino Barbieri
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

use js_sys::Function;
use serde::{Deserialize, Serialize};
use tsify::Tsify;
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsValue;

#[wasm_bindgen(inline_js = "
    // Defers a listener call to after the current Rust mutation returns.
    // Without this, a listener that touches Scene synchronously would alias
    // the &mut self that emitted the event with a fresh &self, which
    // wasm-bindgen rejects (\"recursive use of an object\").
    export function fdg_dispatch_event(cb, ev) {
        queueMicrotask(() => { cb(ev); });
    }
")]
extern "C" {
    fn fdg_dispatch_event(cb: &Function, ev: &JsValue);
}

/// What kind of change happened to a scene object.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub enum SceneEventKind {
    Added,
    Removed,
    Updated,
}

/// A single scene-mutation event.
#[derive(Clone, Debug, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct SceneEvent {
    pub kind: SceneEventKind,
    pub id: String,
}

/// Holds the live subscribers. Each entry pairs a stable token with the JS
/// callback. The registry is kept inside Scene; this is just the data + the
/// notify helper.
#[derive(Default)]
pub struct Subscribers {
    next_token: u32,
    entries: Vec<(u32, Function)>,
}

impl Subscribers {
    /// Registers a callback and returns its token for later removal.
    pub fn add(&mut self, callback: Function) -> u32 {
        let token = self.next_token;
        self.next_token = self.next_token.wrapping_add(1);
        self.entries.push((token, callback));
        token
    }

    /// Removes the callback registered with this token, if any.
    pub fn remove(&mut self, token: u32) {
        self.entries.retain(|(t, _)| *t != token);
    }

    /// Sends an event to every current subscriber. Each delivery is deferred
    /// (queueMicrotask in JS — see `fdg_dispatch_event` above) so listeners
    /// run AFTER the current Rust mutation returns and the &mut self borrow
    /// is released; otherwise a listener calling Scene methods would alias
    /// the in-flight borrow and wasm-bindgen would throw "recursive use of
    /// an object".
    pub fn notify(&self, event: SceneEvent) {
        if self.entries.is_empty() {
            return;
        }
        let payload: JsValue = match serde_wasm_bindgen::to_value(&event) {
            Ok(v) => v,
            Err(_) => return,
        };
        for (_, cb) in &self.entries {
            fdg_dispatch_event(cb, &payload);
        }
    }
}

/// Convenience constructors for the three event kinds, so call sites read as
/// `events::added(id)` instead of constructing the struct literal each time.
pub fn added(id: impl Into<String>) -> SceneEvent {
    event(SceneEventKind::Added, id)
}

pub fn removed(id: impl Into<String>) -> SceneEvent {
    event(SceneEventKind::Removed, id)
}

pub fn updated(id: impl Into<String>) -> SceneEvent {
    event(SceneEventKind::Updated, id)
}

fn event(kind: SceneEventKind, id: impl Into<String>) -> SceneEvent {
    SceneEvent { kind, id: id.into() }
}
