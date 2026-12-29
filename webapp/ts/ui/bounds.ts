/* =============================================================================
 * ui/bounds.ts — Axis-aligned boxes, and the boxes of rendered elements
 * -----------------------------------------------------------------------------
 * `getBBox()` is in an element's own coordinates; pairing it with the element's
 * `getScreenCTM()` is safe however the element splits its transforms between
 * the two, since they are defined to compose.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Point } from "../core/geometry.js";

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** The smallest box around `points`, or null when there are none. */
export function boxAround(points: readonly Point[]): Box | null {
  if (points.length === 0) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

/** Box corners in TL, TR, BR, BL order (so `(i + 2) % 4` is the opposite). */
export function boxCorners(b: Box): Point[] {
  return [
    { x: b.minX, y: b.minY },
    { x: b.maxX, y: b.minY },
    { x: b.maxX, y: b.maxY },
    { x: b.minX, y: b.maxY },
  ];
}

export function boxCenter(b: Box): Point {
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
}

/** True when `outer` fully encloses `inner`. */
export function boxContains(outer: Box, inner: Box): boolean {
  return (
    inner.minX >= outer.minX &&
    inner.maxX <= outer.maxX &&
    inner.minY >= outer.minY &&
    inner.maxY <= outer.maxY
  );
}

/** True when the two boxes share at least one point. */
export function boxesOverlap(a: Box, b: Box): boolean {
  return (
    a.minX <= b.maxX &&
    a.maxX >= b.minX &&
    a.minY <= b.maxY &&
    a.maxY >= b.minY
  );
}

/** Maps points through a matrix. */
export function transformPoints(
  points: readonly Point[],
  matrix: DOMMatrix,
): Point[] {
  return points.map(({ x, y }) => {
    const p = new DOMPoint(x, y).matrixTransform(matrix);
    return { x: p.x, y: p.y };
  });
}

/** Corners of the element's bounding box on screen; none when it is not laid
 *  out. */
export function screenCorners(el: SVGGraphicsElement): Point[] {
  let bbox: DOMRect;
  try {
    bbox = el.getBBox();
  } catch {
    return []; // throws on elements that are not rendered
  }
  const ctm = el.getScreenCTM();
  if (ctm === null) return [];
  const corners = boxCorners({
    minX: bbox.x,
    minY: bbox.y,
    maxX: bbox.x + bbox.width,
    maxY: bbox.y + bbox.height,
  });
  return transformPoints(corners, ctm);
}
