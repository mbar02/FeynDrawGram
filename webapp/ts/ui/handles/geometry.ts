/* =============================================================================
 * ui/handles/geometry.ts — Compute handle positions from scene objects
 * ========================================================================== */

import type { SceneObject } from "../../generated/wasm/engine.js";
import type { HandleDesc } from "./types.js";

const DEG = Math.PI / 180;

/** Full-circle radius when endpoints coincide (scene units). */
export const CIRCLE_RADIUS = 30;

/**
 * An arc snaps to a straight line when |sagitta| falls below this fraction
 * of the chord length (3%). Used both in geometry and in drag thresholds.
 */
export const ARC_STRAIGHT_RATIO = 0.03;

/** Unit perpendicular to the chord, rotated 90° CCW from (start → end). */
export function perpCCW(
  start: { x: number; y: number },
  end: { x: number; y: number },
): { x: number; y: number } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return { x: 0, y: 1 };
  return { x: -dy / len, y: dx / len };
}

/** Midpoint of two points. */
export function midpoint(
  a: { x: number; y: number },
  b: { x: number; y: number },
): { x: number; y: number } {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Radius of the supporting circle for an arc. r = (s²+(L/2)²) / (2|s|). */
export function arcRadius(sagitta: number, halfChord: number): number {
  return (sagitta * sagitta + halfChord * halfChord) / (2 * Math.abs(sagitta));
}

/**
 * The arc midpoint: the point on the arc lying on the perpendicular bisector
 * of the chord. arc_mid = midChord + sagitta × perpCCW.
 *
 * Sign convention (matches svg-renderer.ts and ArcTarget):
 *   positive sagitta → arc bulges in the +perpCCW direction.
 *   For a left-to-right chord, perpCCW = (0, +1) = down-in-SVG, so
 *   positive sagitta places the arc below the chord.
 */
export function arcMidpoint(
  start: { x: number; y: number },
  end: { x: number; y: number },
  sagitta: number,
): { x: number; y: number } {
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
  start: { x: number; y: number },
  end: { x: number; y: number },
  sagitta: number,
): { x: number; y: number } {
  const aMid = arcMidpoint(start, end, sagitta);
  const perp = perpCCW(start, end);
  const chord = Math.hypot(end.x - start.x, end.y - start.y);
  const r = arcRadius(sagitta, chord / 2);
  const s = Math.sign(sagitta);
  return { x: aMid.x - s * r * perp.x, y: aMid.y - s * r * perp.y };
}

/**
 * Sagitta derived from an arc-midpoint position.
 * arc_mid = midChord + s × perp  ⟹  s = dot(arcMid − midChord, perp)
 */
export function sagittaFromArcMid(
  start: { x: number; y: number },
  end: { x: number; y: number },
  aMid: { x: number; y: number },
): number {
  const mid = midpoint(start, end);
  const perp = perpCCW(start, end);
  return (aMid.x - mid.x) * perp.x + (aMid.y - mid.y) * perp.y;
}

/**
 * Sagitta derived from a center position on the perpendicular bisector.
 * Let t = dot(C − midChord, perp). Then r = sqrt((L/2)²+t²).
 * Because the center sits on the OPPOSITE side from the bulge,
 * s = −sign(t) × (r − |t|).
 */
export function sagittaFromCenter(
  start: { x: number; y: number },
  end: { x: number; y: number },
  center: { x: number; y: number },
): number {
  const mid = midpoint(start, end);
  const perp = perpCCW(start, end);
  const chord = Math.hypot(end.x - start.x, end.y - start.y);
  const t = (center.x - mid.x) * perp.x + (center.y - mid.y) * perp.y;
  const r = Math.sqrt((chord / 2) ** 2 + t * t);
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

function computeNodeHandles(
  n: Extract<SceneObject, { type: "node" }>,
): HandleDesc[] {
  const { center, direction, shape } = n;
  const cos = Math.cos(direction * DEG);
  const sin = Math.sin(direction * DEG);

  const rot = (lx: number, ly: number) => ({
    x: center.x + lx * cos - ly * sin,
    y: center.y + lx * sin + ly * cos,
  });

  let hx: number;
  let hy: number;
  if (shape.kind === "ellipse") {
    hx = shape.rx;
    hy = shape.ry;
  } else {
    hx = shape.width / 2;
    hy = shape.height / 2;
  }

  return [
    { kind: "node-center", x: center.x, y: center.y },
    { kind: "node-axis-px", ...rot(hx, 0) },
    { kind: "node-axis-nx", ...rot(-hx, 0) },
    { kind: "node-axis-py", ...rot(0, hy) },
    { kind: "node-axis-ny", ...rot(0, -hy) },
  ];
}

function computeEdgeHandles(
  e: Extract<SceneObject, { type: "edge" }>,
): HandleDesc[] {
  const { start, end, curvature } = e;

  if (curvature.kind === "bezier") {
    return computeBezierHandles(e);
  }

  const { sagitta } = curvature;
  const chord = Math.hypot(end.x - start.x, end.y - start.y);

  // Full-circle case: endpoints coincide. The loop is oriented by `e.angle`:
  // the center sits at start + r*(sin a, -cos a) (angle 0 = straight up), the
  // far point (edge-mid handle) diametrically opposite — matching the renderer
  // (curvatureSubpathD) and engine (BaseCurve::full_circle).
  if (chord < 1e-6) {
    const r = Math.abs(sagitta) > 0 ? Math.abs(sagitta) : CIRCLE_RADIUS;
    const a = ((e.angle ?? 0) * Math.PI) / 180;
    const ux = Math.sin(a);
    const uy = -Math.cos(a);
    return [
      { kind: "edge-start", x: start.x, y: start.y },
      { kind: "edge-mid", x: start.x + 2 * r * ux, y: start.y + 2 * r * uy },
      { kind: "edge-arc-center", x: start.x + r * ux, y: start.y + r * uy },
    ];
  }

  const handles: HandleDesc[] = [
    { kind: "edge-start", x: start.x, y: start.y },
    { kind: "edge-end", x: end.x, y: end.y },
  ];

  if (Math.abs(sagitta) < ARC_STRAIGHT_RATIO * chord) {
    // Straight mode: midpoint at chord midpoint
    const mid = midpoint(start, end);
    handles.push({ kind: "edge-mid", x: mid.x, y: mid.y });
  } else {
    // Arc mode: midpoint on arc + circle center
    const aMid = arcMidpoint(start, end, sagitta);
    const aC = arcCenter(start, end, sagitta);
    handles.push({ kind: "edge-mid", x: aMid.x, y: aMid.y });
    handles.push({ kind: "edge-arc-center", x: aC.x, y: aC.y });
  }

  return handles;
}

function computeBezierHandles(
  e: Extract<SceneObject, { type: "edge" }>,
): HandleDesc[] {
  const { start, end, curvature } = e;
  if (curvature.kind !== "bezier") return [];

  const { startTangent, endTangent } = curvature;
  const r = Math.PI / 180;

  const tsx = start.x + startTangent.length * Math.cos(startTangent.angle * r);
  const tsy = start.y + startTangent.length * Math.sin(startTangent.angle * r);
  const tex = end.x + endTangent.length * Math.cos(endTangent.angle * r);
  const tey = end.y + endTangent.length * Math.sin(endTangent.angle * r);

  return [
    { kind: "edge-start", x: start.x, y: start.y },
    { kind: "edge-end", x: end.x, y: end.y },
    { kind: "edge-tan-start", x: tsx, y: tsy, linkedTo: start },
    { kind: "edge-tan-end", x: tex, y: tey, linkedTo: end },
  ];
}
