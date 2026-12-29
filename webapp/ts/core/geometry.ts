/* =============================================================================
 * core/geometry.ts — Basic geometric value types and plane-geometry helpers
 * -----------------------------------------------------------------------------
 * Angles in the document model are DEGREES, measured from +x in the SVG's
 * y-down system. The helpers take and return degrees unless the name says
 * otherwise, so the conversion to radians lives here and nowhere else.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/** A point in canvas coordinates (the SVG's system, not the DOM's). */
export interface Point {
  x: number;
  y: number;
}

/** Two points closer than this (scene units) are the same point: an edge with
 *  such endpoints is a full-circle LOOP. Same value as in the engine. */
const COINCIDENT_EPS = 1e-6;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Direction (degrees) of the vector `from` → `to`. */
export function directionDeg(from: Point, to: Point): number {
  return toDeg(Math.atan2(to.y - from.y, to.x - from.x));
}

/** The point at `length` from `origin` in the direction `deg`. */
export function polarOffset(origin: Point, deg: number, length: number): Point {
  const a = toRad(deg);
  return {
    x: origin.x + length * Math.cos(a),
    y: origin.y + length * Math.sin(a),
  };
}

/** Rotates `p` around `pivot` by `deg` degrees. */
export function rotateAround(p: Point, pivot: Point, deg: number): Point {
  const a = toRad(deg);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = p.x - pivot.x;
  const dy = p.y - pivot.y;
  return {
    x: pivot.x + dx * cos - dy * sin,
    y: pivot.y + dx * sin + dy * cos,
  };
}

/** True when an edge's endpoints coincide, i.e. it is a full-circle loop. */
export function isLoop(e: { start: Point; end: Point }): boolean {
  return distance(e.start, e.end) < COINCIDENT_EPS;
}

/**
 * The point at `length` from a loop's `anchor` along its axis: the axis points
 * at (sin angle, -cos angle), so angle 0 is straight up. `length = r` gives the
 * center of the loop, `2r` its far point. Kept in sync with
 * `BaseCurve::full_circle` in engine/src/geometry.rs.
 */
export function loopAxisPoint(
  anchor: Point,
  angleDeg: number,
  length: number,
): Point {
  const a = toRad(angleDeg);
  return {
    x: anchor.x + length * Math.sin(a),
    y: anchor.y - length * Math.cos(a),
  };
}
