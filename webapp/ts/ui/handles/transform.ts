/* =============================================================================
 * ui/handles/transform.ts — Multi-selection transform (resize / rotate)
 * -----------------------------------------------------------------------------
 * Geometry + math for the transform box shown around a multi-selection. A box
 * is the axis-aligned bounds of the selection's ANCHOR points; dragging a
 * corner resizes or rotates the whole group around a pivot (the opposite
 * corner, or the centre with Shift).
 *
 * What transforms, by owner spec:
 *   - RESIZE scales anchor POSITIONS (node centre, edge endpoints, text
 *     anchor) and edge curvature — i.e. the LENGTHS. It does NOT touch glyph
 *     sizes, font size, stroke widths or marker geometry ("don't rescale line
 *     thicknesses").
 *   - ROTATE rotates anchor positions. Nodes also rotate (their `direction`),
 *     edges rotate (Bezier tangents + the loop `angle`). Text, markers and
 *     pattern fills are NOT spun — only their anchor point moves.
 *
 * A selected Path carries no coordinates of its own, so it is expanded into
 * its member edges (deduped): transforming those moves the path outline.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import {
  directionDeg,
  distance,
  polarOffset,
  rotateAround,
  type Point,
} from "../../core/geometry.js";
import type {
  Curvature,
  Edge,
  GlyphShape,
  Scene,
  SceneObject,
  Tangent,
} from "../../generated/wasm/engine.js";
import {
  boxAround,
  screenCorners,
  transformPoints,
  type Box,
} from "../bounds.js";

/**
 * The objects a transform acts on: the selected nodes/edges/texts, with any
 * selected Path expanded into its member edges (deduped, since an edge may be
 * both directly selected and referenced by a path). Returned as live
 * snapshots; the caller transforms each from this original state.
 */
export function collectTransformTargets(
  scene: Scene,
  ids: readonly string[],
): SceneObject[] {
  const out: SceneObject[] = [];
  const seen = new Set<string>();
  const add = (id: string): void => {
    if (seen.has(id)) return;
    const o = scene.getObject(id);
    if (!o) return;
    if (o.type === "path") {
      for (const ref of o.edges) add(ref.id);
      return;
    }
    seen.add(id);
    out.push(o);
  };
  for (const id of ids) add(id);
  return out;
}

/**
 * The VISUAL bounds of the selected ids in scene coordinates — the union of
 * each rendered `<g data-id>`'s `getBBox()` (its real drawn extent: glyph,
 * stroke, fill), mapped local → scene through that element's own CTM and the
 * inverse scene-group CTM. Using the drawn box means the frame actually
 * CONTAINS the objects instead of letting glyphs/arcs poke outside an
 * anchor-only box. Returns null when nothing is laid out yet.
 */
export function selectionVisualBox(
  sceneGroup: SVGGElement,
  ids: readonly string[],
): Box | null {
  const sceneCtm = sceneGroup.getScreenCTM();
  if (!sceneCtm) return null;
  const corners = ids.flatMap((id) => {
    const el = sceneGroup.querySelector<SVGGraphicsElement>(
      `[data-id="${CSS.escape(id)}"]`,
    );
    return el ? screenCorners(el) : [];
  });
  return boxAround(transformPoints(corners, sceneCtm.inverse()));
}

/** Scales `p` around `pivot` by component factors (sx, sy). */
export function scalePoint(
  p: Point,
  pivot: Point,
  sx: number,
  sy: number,
): Point {
  return {
    x: pivot.x + (p.x - pivot.x) * sx,
    y: pivot.y + (p.y - pivot.y) * sy,
  };
}

/* -------------------------------------------------------------------------- */
/* Apply                                                                      */
/* -------------------------------------------------------------------------- */

/** `o` with its anchor points (node center, edge endpoints, text position)
 *  mapped by `f`. A path has none. */
export function mapAnchors(
  o: SceneObject,
  f: (p: Point) => Point,
): SceneObject {
  switch (o.type) {
    case "node":
      return { ...o, center: f(o.center) };
    case "edge":
      return { ...o, start: f(o.start), end: f(o.end) };
    case "text":
      return { ...o, position: f(o.position) };
    case "path":
      return o;
  }
}

/** Translates one target from its ORIGINAL state. */
export function applyTranslate(scene: Scene, o: SceneObject, by: Point): void {
  const moved = mapAnchors(o, (p) => ({ x: p.x + by.x, y: p.y + by.y }));
  switch (moved.type) {
    case "node":
      scene.updateNode(o.id, { center: moved.center });
      break;
    case "edge":
      scene.updateEdge(o.id, { start: moved.start, end: moved.end });
      break;
    case "text":
      scene.updateText(o.id, { position: moved.position });
      break;
  }
}

/** Resizes one target around `pivot` by (sx, sy), from its ORIGINAL state. */
export function applyResize(
  scene: Scene,
  o: SceneObject,
  pivot: Point,
  sx: number,
  sy: number,
): void {
  switch (o.type) {
    case "node":
      // Position AND glyph SIZE scale (both are "lengths"); the stroke width
      // is left alone — only thicknesses stay fixed (owner spec).
      scene.updateNode(o.id, {
        center: scalePoint(o.center, pivot, sx, sy),
        shape: scaleGlyph(o.shape, sx, sy),
      });
      break;
    case "text":
      // Text isn't resized — only its anchor moves (owner spec).
      scene.updateText(o.id, {
        position: scalePoint(o.position, pivot, sx, sy),
      });
      break;
    case "edge":
      // Endpoints + curvature scale; markers do NOT (they keep their size and
      // ride the curve at their unchanged position%).
      scene.updateEdge(o.id, {
        start: scalePoint(o.start, pivot, sx, sy),
        end: scalePoint(o.end, pivot, sx, sy),
        curvature: resizedCurvature(o, pivot, sx, sy),
      });
      break;
  }
}

/** Rotates one target by `deg` degrees around `pivot`, from its ORIGINAL
 *  state. Nodes/edges spin; text only has its anchor moved. */
export function applyRotate(
  scene: Scene,
  o: SceneObject,
  pivot: Point,
  deg: number,
): void {
  switch (o.type) {
    case "node":
      scene.updateNode(o.id, {
        center: rotateAround(o.center, pivot, deg),
        direction: o.direction + deg,
      });
      break;
    case "text":
      scene.updateText(o.id, {
        position: rotateAround(o.position, pivot, deg),
      });
      break;
    case "edge":
      scene.updateEdge(o.id, {
        start: rotateAround(o.start, pivot, deg),
        end: rotateAround(o.end, pivot, deg),
        curvature: rotatedCurvature(o.curvature, deg),
        angle: (o.angle ?? 0) + deg,
      });
      break;
  }
}

/* -------------------------------------------------------------------------- */
/* Curvature helpers                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Edge curvature under a resize. A Bezier is exact: its two control points are
 * scaled like any other point and the tangents re-derived. For an arc the
 * sagitta is scaled by the geometric-mean factor (sign tracks an orientation
 * flip); since the transform box always scales UNIFORMLY (sx === sy) this is
 * exact — the factor reduces to |s| and a uniformly-scaled circular arc stays
 * a circular arc. (The general formula is kept in case a caller ever scales
 * non-uniformly.)
 */
function resizedCurvature(
  o: Edge,
  pivot: Point,
  sx: number,
  sy: number,
): Curvature {
  const c = o.curvature;
  if (c.kind === "bezier") {
    const ns = scalePoint(o.start, pivot, sx, sy);
    const ne = scalePoint(o.end, pivot, sx, sy);
    const wcp1 = controlPoint(o.start, c.startTangent);
    const wcp2 = controlPoint(o.end, c.endTangent);
    const cp1 = scalePoint(wcp1, pivot, sx, sy);
    const cp2 = scalePoint(wcp2, pivot, sx, sy);
    return {
      kind: "bezier",
      startTangent: tangentBetween(ns, cp1),
      endTangent: tangentBetween(ne, cp2),
    };
  }
  const det = sx * sy;
  const factor = Math.sign(det || 1) * Math.sqrt(Math.abs(det));
  return { kind: "arc", sagitta: c.sagitta * factor };
}

/** Edge curvature under a rotation: Bezier tangents rotate by `deg`; an arc's
 *  sagitta is rotation-invariant. */
function rotatedCurvature(c: Curvature, deg: number): Curvature {
  if (c.kind === "bezier") {
    return {
      kind: "bezier",
      startTangent: {
        angle: c.startTangent.angle + deg,
        length: c.startTangent.length,
      },
      endTangent: {
        angle: c.endTangent.angle + deg,
        length: c.endTangent.length,
      },
    };
  }
  return c;
}

/** Scales a glyph's dimensions: the x-extent by |sx|, the y-extent by |sy|
 *  (uniform in practice, so it stays the same shape). */
function scaleGlyph(shape: GlyphShape, sx: number, sy: number): GlyphShape {
  const kx = Math.abs(sx);
  const ky = Math.abs(sy);
  if (shape.kind === "ellipse") {
    return { kind: "ellipse", rx: shape.rx * kx, ry: shape.ry * ky };
  }
  return { ...shape, width: shape.width * kx, height: shape.height * ky };
}

/** The control point a Bezier tangent of the endpoint `end` reaches. */
function controlPoint(end: Point, t: Tangent): Point {
  return polarOffset(end, t.angle, t.length);
}

/** The tangent from the endpoint `end` to a control point. */
function tangentBetween(end: Point, control: Point): Tangent {
  return { angle: directionDeg(end, control), length: distance(end, control) };
}
