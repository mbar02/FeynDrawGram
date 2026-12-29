/* =============================================================================
 * ui/render/marker.ts — Where the markers of an edge sit, and how they look
 * -----------------------------------------------------------------------------
 * Markers ride the edge's BASELINE: the smooth curve the wavy/springy
 * decoration wraps around, neither the wiggle nor the chord. The snap engine
 * uses the same placement, so it lands exactly where a marker is drawn.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import {
  directionDeg,
  distance,
  rotateAround,
  type Point,
} from "../../core/geometry.js";
import type {
  CurveMarker,
  Edge,
  EdgeSample,
  Scene,
} from "../../generated/wasm/engine.js";
import { svgElement } from "../svg.js";
import { sampleEdgeLine, type EdgeLine } from "./curve.js";
import { glyphHitArea, glyphVisual } from "./glyph.js";
import type { PatternDefs } from "./style.js";

const ORIGIN: Point = { x: 0, y: 0 };

/** A marker's position (shift included) and the rotation of its glyph. */
export interface MarkerPlacement {
  center: Point;
  rotationDeg: number;
}

/** Places the markers of an edge, in order. */
export function placeMarkers(
  scene: Scene,
  e: EdgeLine & Pick<Edge, "markers">,
): MarkerPlacement[] {
  if (e.markers.length === 0) return [];
  const baseline = sampleBaseline(scene, e);
  return e.markers.map((marker) => placeMarker(marker, baseline));
}

/**
 * Draws the markers of an edge. Without `defs` (creation previews) they get
 * neither pattern fills nor hit areas. A hit area carries no `data-id`: a click
 * on it bubbles up to the edge's group and selects the edge.
 */
export function renderMarkers(
  scene: Scene,
  e: EdgeLine & Pick<Edge, "markers">,
  defs?: PatternDefs,
): SVGGElement[] {
  return placeMarkers(scene, e).map(({ center, rotationDeg }, i) => {
    const marker = e.markers[i]!;
    const g = svgElement("g", {
      transform: `translate(${center.x},${center.y}) rotate(${rotationDeg})`,
    });
    if (defs) {
      g.append(
        glyphVisual(marker, { defs, ownerRotationDeg: rotationDeg }),
        glyphHitArea(marker.shape),
      );
    } else {
      g.append(glyphVisual(marker));
    }
    return g;
  });
}

/** With `orientToTangent` the glyph and its shift follow the curve (X along the
 *  tangent, Y along the normal); otherwise they use the scene axes. */
function placeMarker(
  marker: CurveMarker,
  baseline: EdgeSample[],
): MarkerPlacement {
  const { point, tangent } = sampleAt(baseline, marker.position / 100);
  const frameDeg = marker.orientToTangent ? directionDeg(ORIGIN, tangent) : 0;
  const shift = rotateAround(
    { x: marker.shiftX ?? 0, y: marker.shiftY ?? 0 },
    ORIGIN,
    frameDeg,
  );
  return {
    center:      { x: point.x + shift.x, y: point.y + shift.y },
    rotationDeg: marker.angleOffset + frameDeg,
  };
}

/* -------------------------------------------------------------------------- */
/* Baseline sampling                                                          */
/* -------------------------------------------------------------------------- */

/** The baseline as points + unit tangents. For a straight line type it IS the
 *  drawn line, whose tangents are analytic; for a decorated one the engine
 *  returns points only, and the tangents are estimated from them. */
function sampleBaseline(scene: Scene, e: EdgeLine): EdgeSample[] {
  if (e.lineType.kind === "straight") return sampleEdgeLine(scene, e);
  const points = scene.sampleEdgeBaseline(
    e.start,
    e.end,
    e.curvature,
    e.angle ?? 0,
    e.lineType,
    0,
  );
  return withEstimatedTangents(points);
}

/** Tangent at each vertex = average direction of the two adjacent segments. */
function withEstimatedTangents(points: Point[]): EdgeSample[] {
  const directions = points.slice(1).map((p, i) => unitVector(points[i]!, p));
  return points.map((point, i) => {
    const before = directions[i - 1] ?? null;
    const after = directions[i] ?? null;
    const sum = {
      x: (before?.x ?? 0) + (after?.x ?? 0),
      y: (before?.y ?? 0) + (after?.y ?? 0),
    };
    const tangent = unitVector(ORIGIN, sum) ?? after ?? before;
    return { point, tangent: tangent ?? { x: 1, y: 0 } };
  });
}

function unitVector(from: Point, to: Point): Point | null {
  const length = distance(from, to);
  if (length === 0) return null;
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

/**
 * Point and tangent at the fraction `t` of the curve's arc length. Outside
 * [0, 1] it extrapolates along the first/last segment (a marker's position may
 * be < 0% or > 100%). The tangent is interpolated between the two samples, so
 * the angle of a marker moving along a curve does not change in steps.
 */
function sampleAt(samples: EdgeSample[], t: number): EdgeSample {
  const lengths = samples
    .slice(1)
    .map((s, i) => distance(samples[i]!.point, s.point));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (total === 0) {
    return { point: samples[0]?.point ?? ORIGIN, tangent: { x: 1, y: 0 } };
  }

  // The segment holding the point; `rest` is the distance from its start.
  let i = 0;
  let rest = t * total;
  while (i < lengths.length - 1 && rest > lengths[i]!) rest -= lengths[i++]!;

  const a = samples[i]!;
  const b = samples[i + 1]!;
  const f = lengths[i] === 0 ? 0 : rest / lengths[i]!;
  return {
    point:   interpolate(a.point, b.point, f),
    tangent: interpolate(a.tangent, b.tangent, Math.min(1, Math.max(0, f))),
  };
}

function interpolate(a: Point, b: Point, f: number): Point {
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}
