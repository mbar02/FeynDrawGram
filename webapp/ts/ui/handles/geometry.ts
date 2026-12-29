/* =============================================================================
 * ui/handles/geometry.ts — Compute handle positions from scene objects
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import {
  distance,
  isLoop,
  loopAxisPoint,
  midpoint,
  polarOffset,
  rotateAround,
  type Point,
} from "../../core/geometry.js";
import type { Edge, Node, SceneObject } from "../../generated/wasm/engine.js";
import type { HandleDesc } from "./types.js";

/** Radius (scene units) of the circle an edge becomes when its endpoints are
 *  brought together. */
export const CIRCLE_RADIUS = 30;

/** An arc whose |sagitta| is below this fraction of its chord is a straight
 *  line, for the handles it shows and for the drags that flatten it. */
const ARC_STRAIGHT_RATIO = 0.03;

export function isNearlyStraight(
  start: Point,
  end: Point,
  sagitta: number,
): boolean {
  return Math.abs(sagitta) < ARC_STRAIGHT_RATIO * distance(start, end);
}

/** Radius of a loop, whose sagitta is the radius itself. */
export function loopRadius(sagitta: number): number {
  return Math.abs(sagitta) || CIRCLE_RADIUS;
}

/** Unit perpendicular to the chord, rotated 90° CCW from (start → end). */
function perpCCW(start: Point, end: Point): Point {
  const len = distance(start, end);
  if (len < 1e-9) return { x: 0, y: 1 };
  return { x: -(end.y - start.y) / len, y: (end.x - start.x) / len };
}

/** Signed distance of `p` from the chord, along its perpendicular bisector. */
function bisectorOffset(start: Point, end: Point, p: Point): number {
  const mid = midpoint(start, end);
  const perp = perpCCW(start, end);
  return (p.x - mid.x) * perp.x + (p.y - mid.y) * perp.y;
}

/** Radius of the supporting circle for an arc. r = (s²+(L/2)²) / (2|s|). */
export function arcRadius(sagitta: number, halfChord: number): number {
  return (sagitta * sagitta + halfChord * halfChord) / (2 * Math.abs(sagitta));
}

/**
 * The arc midpoint: the point on the arc lying on the perpendicular bisector
 * of the chord. arc_mid = midChord + sagitta × perpCCW.
 *
 * Sign convention (matches render/curve.ts and ArcTarget):
 *   positive sagitta → arc bulges in the +perpCCW direction.
 *   For a left-to-right chord, perpCCW = (0, +1) = down-in-SVG, so
 *   positive sagitta places the arc below the chord.
 */
export function arcMidpoint(
  start: Point,
  end: Point,
  sagitta: number,
): Point {
  const mid = midpoint(start, end);
  const perp = perpCCW(start, end);
  return { x: mid.x + sagitta * perp.x, y: mid.y + sagitta * perp.y };
}

/**
 * Center of the supporting circle.
 * center = arcMid − sign(sagitta) × r × perpCCW
 *
 * The center sits on the OPPOSITE side of the chord from the arc bulge,
 * consistent with ArcTarget's constructor and the SVG renderer.
 */
export function arcCenter(
  start: Point,
  end: Point,
  sagitta: number,
): Point {
  const aMid = arcMidpoint(start, end, sagitta);
  const perp = perpCCW(start, end);
  const r = arcRadius(sagitta, distance(start, end) / 2);
  const s = Math.sign(sagitta);
  return { x: aMid.x - s * r * perp.x, y: aMid.y - s * r * perp.y };
}

/**
 * Sagitta of the arc whose midpoint is `aMid`, or its projection on the
 * perpendicular bisector: arc_mid = midChord + s × perp.
 */
export function sagittaFromArcMid(
  start: Point,
  end: Point,
  aMid: Point,
): number {
  return bisectorOffset(start, end, aMid);
}

/**
 * Sagitta of the arc centered at `center`, or at its projection on the
 * perpendicular bisector.
 * Let t = dot(C − midChord, perp). Then r = sqrt((L/2)²+t²).
 * Because the center sits on the OPPOSITE side from the bulge,
 * s = −sign(t) × (r − |t|).
 */
export function sagittaFromCenter(
  start: Point,
  end: Point,
  center: Point,
): number {
  const t = bisectorOffset(start, end, center);
  const r = Math.hypot(distance(start, end) / 2, t);
  return -Math.sign(t) * (r - Math.abs(t));
}

/** Computes handle descriptors for a single selected scene object. */
export function computeHandles(obj: SceneObject): HandleDesc[] {
  switch (obj.type) {
    case "text":
      return [{ kind: "text-origin", x: obj.position.x, y: obj.position.y }];
    case "node":
      return computeNodeHandles(obj);
    case "edge":
      return computeEdgeHandles(obj);
    case "path":
      return [];
  }
}

function computeNodeHandles({ center, direction, shape }: Node): HandleDesc[] {
  const [hx, hy] =
    shape.kind === "ellipse"
      ? [shape.rx, shape.ry]
      : [shape.width / 2, shape.height / 2];
  const at = (dx: number, dy: number): Point =>
    rotateAround({ x: center.x + dx, y: center.y + dy }, center, direction);

  return [
    { kind: "node-center", ...center },
    { kind: "node-axis-px", ...at(hx, 0) },
    { kind: "node-axis-nx", ...at(-hx, 0) },
    { kind: "node-axis-py", ...at(0, hy) },
    { kind: "node-axis-ny", ...at(0, -hy) },
  ];
}

function computeEdgeHandles(e: Edge): HandleDesc[] {
  const { start, end, curvature } = e;

  if (curvature.kind === "arc" && isLoop(e)) {
    const r = loopRadius(curvature.sagitta);
    const angle = e.angle ?? 0;
    return [
      { kind: "edge-start", ...start },
      { kind: "edge-mid", ...loopAxisPoint(start, angle, 2 * r) },
      { kind: "edge-arc-center", ...loopAxisPoint(start, angle, r) },
    ];
  }

  const endpoints: HandleDesc[] = [
    { kind: "edge-start", ...start },
    { kind: "edge-end", ...end },
  ];

  if (curvature.kind === "bezier") {
    const { startTangent, endTangent } = curvature;
    const c1 = polarOffset(start, startTangent.angle, startTangent.length);
    const c2 = polarOffset(end, endTangent.angle, endTangent.length);
    return [
      ...endpoints,
      { kind: "edge-tan-start", ...c1, linkedTo: start },
      { kind: "edge-tan-end", ...c2, linkedTo: end },
    ];
  }

  const { sagitta } = curvature;
  if (isNearlyStraight(start, end, sagitta)) {
    return [...endpoints, { kind: "edge-mid", ...midpoint(start, end) }];
  }
  return [
    ...endpoints,
    { kind: "edge-mid", ...arcMidpoint(start, end, sagitta) },
    { kind: "edge-arc-center", ...arcCenter(start, end, sagitta) },
  ];
}
