/* =============================================================================
 * engine/src/lib.rs — Crate entry point
 * -----------------------------------------------------------------------------
 * The engine is split into focused modules:
 *   values   composite value types (Color, Stroke, Filling, LineType, …);
 *   objects  the four scene object types (Node, Edge, Text, Path);
 *   patch    partial edits of an object, and how to revert them;
 *   geometry edge curves: sampling, line types, endpoint correction;
 *   events   change events + subscriber registry used by the UI;
 *   history  undo/redo command model;
 *   scene    the document state (objects + selection + history) exposed to JS.
 *
 * No drawing or DOM code lives here: the engine owns the MODEL and the DOMAIN
 * logic; the TypeScript UI renders, handles input and exports.
 *
 * Copyright (C) 2026 Martino Barbieri
 * Authors: Martino Barbieri, Luigi de Gennaro and Claude (Anthropic's AI model)
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

mod events;
mod geometry;
mod history;
mod objects;
mod patch;
mod scene;
mod values;

use wasm_bindgen::prelude::*;

// Re-export the public types so they are part of the generated bindings.
pub use events::{SceneEvent, SceneEventKind};
pub use objects::*;
pub use scene::Scene;
pub use values::*;

/**
 * Initializes the WASM module. Call once from JS right after instantiation.
 * Installs a panic hook so Rust panics surface as readable console errors.
 */
#[wasm_bindgen(start)]
pub fn start() {
    console_error_panic_hook::set_once();
}
