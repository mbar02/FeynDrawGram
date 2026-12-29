/* =============================================================================
 * ui/render/curve.ts — Edges as SVG path data
 * -----------------------------------------------------------------------------
 * Two sources for the `d` of an edge:
 *   - an undecorated, centered line maps to one SVG command (A / C / L);
 *   - anything else (wavy, springy, a strand of a double line) goes through the
 *     engine's samples, stitched with tangent-aware quadratic Beziers.
 *
 * Kept in sync with engine/src/geometry.rs.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import {
  distance,
  isLoop,
  loopAxisPoint,
  polarOffset,
  type Point,
} from "../../core/geometry.js";
import type {
  Curvature,
  Edge,
  EdgeSample,
  Scene,
} from "../../generated/wasm/engine.js";

/** The fields of an edge that define the line it draws. */
export type EdgeLine = Pick<
  Edge,
  "start" | "end" | "curvature" | "angle" | "lineType"
>;

/** The decorated line of an edge, sampled by the engine as points + tangents,
 *  `offset` away from the center line along its normal. */
export function sampleEdgeLine(
  scene: Scene,
  e: EdgeLine,
  offset = 0,
): EdgeSample[] {
  return scene.sampleEdgePath(
    e.start,
    e.end,
    e.curvature,
    e.angle ?? 0,
    e.lineType,
    offset,
  );
}

/** Path data of the center line of an edge. */
export function centerLineD(scene: Scene, e: EdgeLine): string {
  return strandD(scene, e, 0);
}

/** Path data of the visible line(s): the center line, or the two strands of a
 *  `double` at ±spacing/2 along the normal, parallel on any curve. */
export function visibleLinesD(
  scene: Scene,
  e: EdgeLine & Pick<Edge, "multiplicity">,
): string[] {
  if (e.multiplicity.kind === "single") return [centerLineD(scene, e)];
  const half = e.multiplicity.spacing / 2;
  return [-half, half].map((offset) => strandD(scene, e, offset));
}

/**
 * Continues a path along an edge's drawn line, from its entry to its exit
 * endpoint (NO leading `M`). Lets a filled path follow the lines the user
 * actually sees, decoration included.
 */
export function continueAlongEdgeD(
  scene: Scene,
  e: EdgeLine,
  reversed: boolean,
): string {
  if (e.lineType.kind === "straight") {
    return reversed
      ? curveCommand(e.end, e.start, reverseCurvature(e.curvature), e.angle)
      : curveCommand(e.start, e.end, e.curvature, e.angle);
  }
  const samples = sampleEdgeLine(scene, e);
  return smoothCommands(reversed ? reverseSamples(samples) : samples);
}

function strandD(scene: Scene, e: EdgeLine, offset: number): string {
  if (e.lineType.kind === "straight" && offset === 0) {
    const { start, end, curvature, angle } = e;
    return `${moveTo(start)} ${curveCommand(start, end, curvature, angle)}`;
  }
  const samples = sampleEdgeLine(scene, e, offset);
  const first = samples[0];
  return first ? `${moveTo(first.point)} ${smoothCommands(samples)}` : "";
}

function moveTo(p: Point): string {
  return `M${p.x},${p.y}`;
}

/* -------------------------------------------------------------------------- */
/* Analytic curves                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The SVG command that continues from `a` to `b` along a curvature.
 *
 * `arc`: with chord L and signed sagitta s,
 *     r = (s² + (L/2)²) / (2|s|)
 *     large-arc-flag = 1 iff |s| > L/2 (more than a semicircle)
 *     sweep-flag     = which side of the chord it bulges to, i.e. sign(s).
 *   s = 0 is a straight line. Coincident endpoints make a loop of radius |s|,
 *   drawn as two semicircles.
 *
 * `bezier`: a cubic whose control points are the endpoints pushed along their
 *   tangent vectors.
 */
function curveCommand(
  a: Point,
  b: Point,
  c: Curvature,
  angleDeg = 0,
): string {
  if (c.kind === "bezier") {
    const c1 = polarOffset(a, c.startTangent.angle, c.startTangent.length);
    const c2 = polarOffset(b, c.endTangent.angle, c.endTangent.length);
    return `C${c1.x},${c1.y} ${c2.x},${c2.y} ${b.x},${b.y}`;
  }

  const s = c.sagitta;
  if (s === 0) return `L${b.x},${b.y}`;
  if (isLoop({ start: a, end: b })) {
    const r = Math.abs(s);
    const far = loopAxisPoint(a, angleDeg, 2 * r);
    return (
      `A${r},${r} 0 1 1 ${far.x},${far.y} ` + `A${r},${r} 0 1 1 ${a.x},${a.y}`
    );
  }
  const half = distance(a, b) / 2;
  const r = (s * s + half * half) / (2 * Math.abs(s));
  const largeArc = Math.abs(s) > half ? 1 : 0;
  const sweep = s > 0 ? 0 : 1;
  return `A${r},${r} 0 ${largeArc} ${sweep} ${b.x},${b.y}`;
}

/** The same visual curve described from end to start: the chord swaps
 *  direction, so the sagitta flips sign and the two tangents swap. */
function reverseCurvature(c: Curvature): Curvature {
  if (c.kind === "arc") return { kind: "arc", sagitta: -c.sagitta };
  return {
    kind:         "bezier",
    startTangent: c.endTangent,
    endTangent:   c.startTangent,
  };
}

/* -------------------------------------------------------------------------- */
/* Sampled curves                                                             */
/* -------------------------------------------------------------------------- */

/** The samples in the opposite direction of travel. */
function reverseSamples(samples: EdgeSample[]): EdgeSample[] {
  return [...samples].reverse().map(({ point, tangent }) => ({
    point,
    tangent: { x: -tangent.x, y: -tangent.y },
  }));
}

/**
 * Smooth path commands through the samples, starting from the first one. The
 * control point of each quadratic Bezier is where the two tangents meet, so the
 * path is tangent to the real curve at every sample; where they don't meet
 * (parallel, or an inflection in between) it falls back to a segment.
 */
function smoothCommands(samples: EdgeSample[]): string {
  return samples
    .slice(1)
    .map((b, i) => {
      const control = tangentIntersection(samples[i]!, b);
      return control === null
        ? `L${b.point.x},${b.point.y}`
        : `Q${control.x},${control.y} ${b.point.x},${b.point.y}`;
    })
    .join(" ");
}

/** Where the tangent leaving `a` meets the one arriving at `b`, or null when
 *  they are parallel or meet outside the stretch between the two points. */
function tangentIntersection(a: EdgeSample, b: EdgeSample): Point | null {
  const t0 = a.tangent;
  const t1 = b.tangent;
  const det = t1.x * t0.y - t0.x * t1.y;
  if (Math.abs(det) < 1e-9) return null;
  const dx = b.point.x - a.point.x;
  const dy = b.point.y - a.point.y;
  const alongA = (t1.x * dy - dx * t1.y) / det;
  const alongB = (t0.x * dy - t0.y * dx) / det;
  if (alongA <= 0 || alongB >= 0) return null;
  return { x: a.point.x + alongA * t0.x, y: a.point.y + alongA * t0.y };
}
