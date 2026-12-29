/* =============================================================================
 * ui/handles/edge-drag.ts — What dragging a handle does to an edge
 * -----------------------------------------------------------------------------
 * Pure functions: from the edge as it was when the drag STARTED, the cursor
 * (already snapped) and the modifier keys, to the patch to apply. Nothing
 * depends on the previous move, so every step of a drag can be undone by moving
 * the cursor back.
 *
 * Loops (coincident endpoints) are the continuation of the open arc: they
 * expose the same handles, minus the second endpoint.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { DEFAULT_CURVATURE } from "../../core/defaults.js";
import {
  directionDeg,
  distance,
  isLoop,
  loopAxisPoint,
  polarOffset,
  rotateAround,
  toDeg,
  type Point,
} from "../../core/geometry.js";
import type {
  Curvature,
  Edge,
  EdgePatch,
  Tangent,
} from "../../generated/wasm/engine.js";
import {
  arcCenter,
  arcMidpoint,
  arcRadius,
  CIRCLE_RADIUS,
  isNearlyStraight,
  loopRadius,
  sagittaFromArcMid,
  sagittaFromCenter,
} from "./geometry.js";

/** The keys that change what a drag does. */
export type Modifiers = Pick<PointerEvent, "altKey" | "shiftKey">;

/** Which endpoint (or tangent) of the edge is meant. */
export type EdgeSide = "start" | "end";

/** Endpoints brought closer than this (scene units) join into a circle. */
const JOIN_DISTANCE = 2;

/** Smallest radius a loop can be dragged to. */
const MIN_LOOP_RADIUS = 2;

/** Bezier tangents shorter than this fraction of the chord count as absent. */
const BEZIER_STRAIGHT_RATIO = 0.03;

/** A Bezier tangent within this many degrees of the chord is aligned to it. */
const BEZIER_ANGLE_DEG = 5;

/** Length of the tangents of a new Bezier, as a fraction of the chord. */
const NEW_TANGENT_RATIO = 0.3;

/** How far (scene units) an edge's endpoint can be from the dragged tangent's
 *  one to offer its own direction for a smooth join. */
const NEARBY_DISTANCE = 15;

/* -------------------------------------------------------------------------- */
/* Constraints shared with the other handles                                  */
/* -------------------------------------------------------------------------- */

/** Snaps an angle in degrees to the nearest multiple of 45°. */
export function snapTo45(deg: number): number {
  return Math.round(deg / 45) * 45;
}

/** The vector `from` → `to`; with `constrain`, turned to the nearest of
 *  horizontal, vertical and the two diagonals. */
export function dragVector(from: Point, to: Point, constrain: boolean): Point {
  if (!constrain) return { x: to.x - from.x, y: to.y - from.y };
  return polarOffset(
    { x: 0, y: 0 },
    snapTo45(directionDeg(from, to)),
    distance(from, to),
  );
}

function translate(p: Point, by: Point): Point {
  return { x: p.x + by.x, y: p.y + by.y };
}

/* -------------------------------------------------------------------------- */
/* Endpoints                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Drags one endpoint; the other stays. Without modifiers it follows the cursor
 * and the curvature is kept. Shift, on a straight edge, keeps it on the line;
 * on an arc, slides it along the arc's circle.
 */
export function dragEndpoint(
  e: Edge,
  side: EdgeSide,
  cursor: Point,
  { shiftKey }: Modifiers,
): EdgePatch {
  const { start, end, curvature } = e;
  const fixed = side === "start" ? end : start;

  if (shiftKey && curvature.kind === "arc") {
    if (!isNearlyStraight(start, end, curvature.sagitta)) {
      return slideAlongCircle(e, curvature.sagitta, side, cursor);
    }
    cursor = projectOnChord(e, side, cursor);
  }
  return side === "start"
    ? moveEndpoints(e, cursor, fixed, fixed)
    : moveEndpoints(e, fixed, cursor, fixed);
}

/** The patch that moves the endpoints and keeps the curvature. When they meet
 *  the edge becomes a circle of radius `radius` anchored at `anchor`. */
function moveEndpoints(
  e: Edge,
  start: Point,
  end: Point,
  anchor: Point,
  radius = CIRCLE_RADIUS,
): EdgePatch {
  if (distance(start, end) < JOIN_DISTANCE) {
    return {
      start:     anchor,
      end:       anchor,
      curvature: { kind: "arc", sagitta: radius },
    };
  }
  return { start, end, curvature: e.curvature };
}

/** Projects `p` on the line through the edge's endpoints. */
function projectOnChord(e: Edge, side: EdgeSide, p: Point): Point {
  const [fixed, moving] =
    side === "start" ? [e.end, e.start] : [e.start, e.end];
  const chord = distance(fixed, moving);
  if (chord === 0) return p;
  const ux = (moving.x - fixed.x) / chord;
  const uy = (moving.y - fixed.y) / chord;
  const t = (p.x - fixed.x) * ux + (p.y - fixed.y) * uy;
  return { x: fixed.x + t * ux, y: fixed.y + t * uy };
}

/**
 * Slides an endpoint along the arc's supporting circle, toward the cursor: the
 * center and the radius stay, the central angle opens or closes. The direction
 * the arc sweeps in is preserved, so it can open continuously past a semicircle
 * up to the full circle, which it becomes when the endpoints meet.
 */
function slideAlongCircle(
  e: Edge,
  sagitta: number,
  side: EdgeSide,
  cursor: Point,
): EdgePatch {
  const center = arcCenter(e.start, e.end, sagitta);
  const radius = arcRadius(sagitta, distance(e.start, e.end) / 2);
  if (radius < 1e-6) return {};
  const onCircle = (deg: number): Point => polarOffset(center, deg, radius);

  const moved = onCircle(directionDeg(center, cursor));
  const [start, end, fixed] =
    side === "start" ? [moved, e.end, e.end] : [e.start, moved, e.start];
  if (distance(start, end) < JOIN_DISTANCE) {
    return moveEndpoints(e, start, end, fixed, radius);
  }

  // +1 / -1: the way the original arc sweeps from its start to its midpoint.
  const originalMid = arcMidpoint(e.start, e.end, sagitta);
  const halfSweep = signedTurn(
    directionDeg(center, e.start),
    directionDeg(center, originalMid),
  );
  const sweepSign = Math.sign(halfSweep) || 1;

  // The new midpoint is halfway along the new sweep, in the same direction.
  const startDeg = directionDeg(center, start);
  const sweep = normalizeDeg(
    sweepSign * (directionDeg(center, end) - startDeg),
  );
  const mid = onCircle(startDeg + (sweepSign * (sweep || 360)) / 2);
  return {
    start,
    end,
    curvature: arcOrStraight(start, end, sagittaFromArcMid(start, end, mid)),
  };
}

/** An arc, or the straight line it is close to. */
function arcOrStraight(start: Point, end: Point, sagitta: number): Curvature {
  const flat = isNearlyStraight(start, end, sagitta);
  return { kind: "arc", sagitta: flat ? 0 : sagitta };
}

/* -------------------------------------------------------------------------- */
/* Midpoint and center of an arc                                              */
/* -------------------------------------------------------------------------- */

/**
 * Drags the midpoint of an arc. Without modifiers it bends the arc; Shift turns
 * it around its center; Alt around its start and Alt+Shift around its end.
 *
 * On a loop the midpoint is the far point: it follows the cursor, resizing and
 * turning the loop around its anchor. Alt only turns it; Shift snaps to 45°.
 */
export function dragMidpoint(
  e: Edge,
  cursor: Point,
  keys: Modifiers,
): EdgePatch {
  if (e.curvature.kind !== "arc") return {};
  const { start, end } = e;
  const { sagitta } = e.curvature;

  if (isLoop(e)) {
    const angle = loopAngleTo(start, cursor, keys.shiftKey);
    if (keys.altKey) return { angle };
    const radius = Math.max(MIN_LOOP_RADIUS, distance(start, cursor) / 2);
    return { angle, curvature: { kind: "arc", sagitta: radius } };
  }

  if (keys.altKey) return turnAroundEndpoint(e, sagitta, cursor, keys);
  if (keys.shiftKey) {
    const center = arcCenter(start, end, sagitta);
    const mid = arcMidpoint(start, end, sagitta);
    const turn = directionDeg(center, cursor) - directionDeg(center, mid);
    const newStart = rotateAround(start, center, turn);
    const newEnd = rotateAround(end, center, turn);
    return moveEndpoints(e, newStart, newEnd, newStart);
  }
  return {
    curvature: arcOrStraight(
      start,
      end,
      sagittaFromArcMid(start, end, cursor),
    ),
  };
}

/**
 * Drags the center of an arc's circle. Without modifiers it moves on the
 * perpendicular bisector, changing the radius; Shift translates the arc along
 * the nearest of the 8 directions; Alt / Alt+Shift turn it as the midpoint
 * does.
 *
 * On a loop the center carries the whole circle along; Shift constrains the
 * direction, Alt turns the loop around its anchor.
 */
export function dragArcCenter(
  e: Edge,
  cursor: Point,
  keys: Modifiers,
): EdgePatch {
  if (e.curvature.kind !== "arc") return {};
  const { start, end } = e;
  const { sagitta } = e.curvature;

  if (isLoop(e)) {
    if (keys.altKey) {
      return { angle: loopAngleTo(start, cursor, keys.shiftKey) };
    }
    const center = loopAxisPoint(start, e.angle ?? 0, loopRadius(sagitta));
    const anchor = translate(start, dragVector(center, cursor, keys.shiftKey));
    return { start: anchor, end: anchor };
  }

  if (keys.altKey) return turnAroundEndpoint(e, sagitta, cursor, keys);
  if (keys.shiftKey) {
    const by = dragVector(arcCenter(start, end, sagitta), cursor, true);
    return { start: translate(start, by), end: translate(end, by) };
  }
  return {
    curvature: arcOrStraight(
      start,
      end,
      sagittaFromCenter(start, end, cursor),
    ),
  };
}

/** Turns the arc rigidly around its start (its end with Shift), so that its
 *  midpoint points at the cursor. */
function turnAroundEndpoint(
  e: Edge,
  sagitta: number,
  cursor: Point,
  { shiftKey }: Modifiers,
): EdgePatch {
  const pivot = shiftKey ? e.end : e.start;
  const mid = arcMidpoint(e.start, e.end, sagitta);
  const turn = directionDeg(pivot, cursor) - directionDeg(pivot, mid);
  return moveEndpoints(
    e,
    rotateAround(e.start, pivot, turn),
    rotateAround(e.end, pivot, turn),
    pivot,
  );
}

/** The `angle` that points a loop from its anchor to `cursor` (angle 0 = up,
 *  see `loopAxisPoint`). */
function loopAngleTo(anchor: Point, cursor: Point, snap: boolean): number {
  const deg = toDeg(Math.atan2(cursor.x - anchor.x, -(cursor.y - anchor.y)));
  return snap ? snapTo45(deg) : deg;
}

/* -------------------------------------------------------------------------- */
/* Bezier tangents                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Drags the tangent of one endpoint. With Shift its direction snaps to the 8
 * main ones, to the chord and its perpendicular, and to the edges of `others`
 * that touch the same point, for a smooth join. When the curve is close enough
 * to a straight line it becomes one.
 */
export function dragTangent(
  e: Edge,
  side: EdgeSide,
  cursor: Point,
  { shiftKey }: Modifiers,
  others: () => Edge[],
): EdgePatch {
  const c = e.curvature;
  if (c.kind !== "bezier") return {};
  const { start, end } = e;
  const anchor = side === "start" ? start : end;
  const [dragged, other] =
    side === "start"
      ? [c.startTangent, c.endTangent]
      : [c.endTangent, c.startTangent];
  const chordDeg = directionDeg(start, end);

  const length = distance(anchor, cursor);
  let angle = length > 0 ? directionDeg(anchor, cursor) : dragged.angle;
  if (shiftKey && length > 0) {
    angle = closestAngle(angle, [
      0, 45, 90, 135, 180, -135, -90, -45,
      chordDeg, chordDeg + 90, chordDeg - 90, chordDeg + 180,
      ...others().flatMap((o) => directionsAt(o, anchor)),
    ]);
  }

  const shortest = BEZIER_STRAIGHT_RATIO * distance(start, end);
  const bothShort = length < shortest && other.length < shortest;
  const bothAligned =
    angleGap(angle, chordDeg) < BEZIER_ANGLE_DEG &&
    angleGap(other.angle, chordDeg) < BEZIER_ANGLE_DEG;
  if (bothShort || bothAligned) return { curvature: DEFAULT_CURVATURE };

  const tangent: Tangent = { angle, length };
  return {
    curvature:
      side === "start"
        ? { ...c, startTangent: tangent }
        : { ...c, endTangent: tangent },
  };
}

/** The Bezier that replaces a straight edge, with tangents along the chord. */
export function bezierAlongChord({ start, end }: Edge): Curvature {
  const angle = directionDeg(start, end);
  const length = Math.max(1, distance(start, end) * NEW_TANGENT_RATIO);
  return {
    kind:         "bezier",
    startTangent: { angle, length },
    endTangent:   { angle: angle + 180, length },
  };
}

/** Directions of an edge at the endpoint(s) it has near `p`, each with its
 *  opposite: a tangent can continue the edge or fold back on it. */
function directionsAt(e: Edge, p: Point): number[] {
  const { start, end, curvature } = e;
  const nearStart = distance(start, p) < NEARBY_DISTANCE;
  const nearEnd = distance(end, p) < NEARBY_DISTANCE;

  const directions: number[] = [];
  if (curvature.kind === "bezier") {
    if (nearStart) directions.push(curvature.startTangent.angle);
    if (nearEnd) directions.push(curvature.endTangent.angle);
  } else if ((nearStart || nearEnd) && !isLoop(e)) {
    if (isNearlyStraight(start, end, curvature.sagitta)) {
      directions.push(directionDeg(start, end));
    } else {
      // Tangent to the circle: perpendicular to the radius.
      const center = arcCenter(start, end, curvature.sagitta);
      directions.push(directionDeg(center, nearStart ? start : end) + 90);
    }
  }
  return directions.flatMap((deg) => [deg, deg + 180]);
}

/* -------- angles ---------------------------------------------------------- */

/** Brings an angle into [0°, 360°). */
export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Shortest turn from one direction to another, in [-180°, 180°). */
function signedTurn(from: number, to: number): number {
  return normalizeDeg(to - from + 180) - 180;
}

/** Unsigned angle between two directions, in [0°, 180°]. */
function angleGap(a: number, b: number): number {
  return Math.abs(signedTurn(a, b));
}

function closestAngle(angle: number, candidates: number[]): number {
  return candidates.reduce((best, candidate) =>
    angleGap(angle, candidate) < angleGap(angle, best) ? candidate : best,
  );
}
