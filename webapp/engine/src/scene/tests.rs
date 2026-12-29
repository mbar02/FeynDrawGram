//! History tests: every action, single or grouped, is ONE undo step, and
//! undo/redo bring back exactly the same document. Run with `cargo test`.
//!
//! They run natively, so they stay clear of what needs JS: subscribers and the
//! error values of rejected calls.
//!
//! Copyright (C) 2026 Martino Barbieri
//! Authors: Martino Barbieri, Luigi de Gennaro
//! SPDX-License-Identifier: GPL-3.0-or-later

use super::*;
use crate::objects::{Common, Edge, Node, PathObject};
use crate::values::{EdgeRef, Filling, Glyph, GlyphShape, Multiplicity, Stroke};

const ORIGIN: Point = Point { x: 0.0, y: 0.0 };
const RIGHT: Point = Point { x: 10.0, y: 0.0 };
const BELOW: Point = Point { x: 0.0, y: 10.0 };

fn common(id: &str) -> Common {
    Common { id: id.to_string(), visible: true }
}

fn node(id: &str) -> SceneObject {
    SceneObject::Node(Node {
        common: common(id),
        glyph: Glyph {
            shape: GlyphShape::Ellipse { rx: 1.0, ry: 1.0 },
            stroke: Stroke::None,
            filling: Filling::None,
        },
        center: ORIGIN,
        direction: 0.0,
    })
}

fn edge(id: &str, start: Point, end: Point, angle: f64) -> SceneObject {
    SceneObject::Edge(Edge {
        common: common(id),
        start,
        end,
        curvature: Curvature::Arc { sagitta: 5.0 },
        angle,
        stroke: Stroke::None,
        line_type: LineType::Straight,
        multiplicity: Multiplicity::Single,
        markers: Vec::new(),
    })
}

fn path(id: &str, edges: &[&str]) -> SceneObject {
    SceneObject::Path(PathObject {
        common: common(id),
        edges: edges
            .iter()
            .map(|id| EdgeRef { id: id.to_string(), reversed: false })
            .collect(),
        filling: Filling::None,
    })
}

fn scene_with(objects: Vec<SceneObject>) -> Scene {
    let mut scene = Scene::new();
    scene.replace_objects(SceneObjects(objects));
    scene
}

fn strings(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|id| id.to_string()).collect()
}

fn move_node(scene: &mut Scene, id: &str, center: Point) {
    let patch = NodePatch { center: Some(center), ..Default::default() };
    scene.update_node(id, patch).unwrap();
}

fn move_end(scene: &mut Scene, id: &str, end: Point) {
    let patch = EdgePatch { end: Some(end), ..Default::default() };
    scene.update_edge(id, patch).unwrap();
}

/// Runs `action`, checks that it is exactly one undo step, and that undo and
/// redo restore the document before and after it.
fn assert_one_step(scene: &mut Scene, action: impl FnOnce(&mut Scene)) {
    let steps = scene.history.len();
    let before = scene.objects.clone();
    action(scene);
    let after = scene.objects.clone();
    assert_ne!(before, after, "the action must change something");
    assert_eq!(scene.history.len(), steps + 1);
    for _ in 0..2 {
        assert!(scene.undo());
        assert_eq!(scene.objects, before);
        assert!(scene.redo());
        assert_eq!(scene.objects, after);
    }
}

#[test]
fn adding_one_or_many_objects_is_one_step() {
    let mut scene = scene_with(vec![node("a")]);
    assert_one_step(&mut scene, |s| {
        s.add_object_at(node(""), 0);
    });
    assert_one_step(&mut scene, |s| {
        s.add_objects(SceneObjects(vec![node(""), node(""), node("b")]));
    });
}

#[test]
fn removing_edges_restores_order_and_path_references() {
    let mut scene = scene_with(vec![
        edge("e1", ORIGIN, RIGHT, 0.0),
        node("a"),
        path("p", &["e1", "e2", "e1"]),
        edge("e2", RIGHT, BELOW, 0.0),
    ]);
    assert_one_step(&mut scene, |s| s.remove_objects(strings(&["e2", "a", "e1"])));
}

#[test]
fn a_gesture_is_one_step_whatever_it_touches() {
    let mut scene = scene_with(vec![node("a"), node("b")]);
    assert_one_step(&mut scene, |s| {
        s.begin_gesture();
        move_node(s, "a", RIGHT);
        move_node(s, "b", RIGHT);
        move_node(s, "a", BELOW);
        // A field first touched halfway through must be reverted too.
        let turn = NodePatch { direction: Some(30.0), ..Default::default() };
        s.update_node("a", turn).unwrap();
        s.end_gesture();
    });
}

#[test]
fn reordering_and_hiding_are_undoable() {
    let mut scene = scene_with(vec![node("a"), node("b"), node("c")]);
    assert_one_step(&mut scene, |s| s.reorder_objects(strings(&["c", "a", "b"])));
    assert_one_step(&mut scene, |s| s.set_visible("b", false).unwrap());
}

#[test]
fn actions_without_effect_are_not_recorded() {
    let mut scene = scene_with(vec![node("a")]);
    move_node(&mut scene, "a", ORIGIN);
    scene.set_visible("a", true).unwrap();
    scene.reorder_objects(strings(&["a"]));
    scene.remove_objects(strings(&["missing"]));
    scene.add_objects(SceneObjects(Vec::new()));
    scene.begin_gesture();
    scene.end_gesture();
    assert!(!scene.can_undo());
}

#[test]
fn undo_and_redo_wait_for_the_gesture_to_end() {
    let mut scene = scene_with(vec![node("a")]);
    move_node(&mut scene, "a", RIGHT);
    scene.begin_gesture();
    move_node(&mut scene, "a", BELOW);
    assert!(!scene.undo());
    scene.end_gesture();
    assert!(scene.undo());
}

#[test]
fn opening_or_closing_a_loop_keeps_its_rotation_in_the_history() {
    let mut scene = scene_with(vec![edge("e", ORIGIN, ORIGIN, 30.0)]);
    assert_one_step(&mut scene, |s| move_end(s, "e", RIGHT));
    assert_one_step(&mut scene, |s| {
        s.begin_gesture();
        move_end(s, "e", BELOW);
        move_end(s, "e", ORIGIN);
        s.end_gesture();
    });
}

#[test]
fn generated_ids_do_not_collide_with_loaded_ones() {
    let mut scene = scene_with(vec![node("node#7")]);
    assert_eq!(scene.add_object(node("")), "node#8");
}
