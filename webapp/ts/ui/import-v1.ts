/* =============================================================================
 * ui/import-v1.ts — Importer for FeynDrawGram 1.0 documents
 * -----------------------------------------------------------------------------
 * The 1.0 format (the original single-file app) is four flat arrays — `nodes`,
 * `edges`, `labels`, `shapes` — with NO `format` field and usually no `version`
 * (a missing version means 1.0 by definition). This module converts such a
 * document into the current SceneObject model, best-effort:
 *
 *   - v1 edge      → edge. `curvature` is a sagitta with the SAME perpendicular
 *     convention as v2 (+s along (-dy,dx)/len) — copied as-is. Coincident
 *     endpoints (the v1 "tadpole") → the v2 full circle (sagitta = radius).
 *     lineType solid/dashed → stroke style; wavy/gluon → v2 wavy/springy with
 *     v1's drawing constants (λ=10, A=3/mult for wavy; λ=12, A=5/mult for
 *     gluon). multiplicity 1 → single, ≥2 → double (spacing = 2·strokeWidth,
 *     v1 drew at ±strokeWidth; v1's triple has no v2 equivalent → double).
 *     Arrow flags → arrow MARKERS (v1 drew tip length s, half-width s/2.5 →
 *     glyph s × 0.8s, edge-colored fill, no stroke): start → position 0
 *     pointing backwards, mid → 50, end → 100; arrowFlip adds 180°.
 *   - v1 node      → node. solid → filled disc of the stroke color; odot → odot
 *     (the ⊙ glyph, restored in v2); otimes → otimes; square → box;
 *     diamond → box rotated 45°.
 *   - v1 shape     → node (circle → ellipse, rect → box) — v2 has no separate
 *     "decoration shape" type.
 *   - v1 label     → text (v1 rendered text-anchor=middle / baseline=central
 *     → alignX/Y center). `fontSize` is DROPPED: the parameter no longer
 *     exists (text styling lives in the Typst/LaTeX source).
 *   - fillType 'pattern' → Filling::Pattern kind 'lines' (the only v1 motif),
 *     with patWidth/patSpacing/patAngle/patColor mapped 1:1 and the fill
 *     color as background.
 *
 * STACKING (owner spec): polylines first (v1 has none), then the edges, then
 * nodes (including converted shapes) and texts on top — the returned array is
 * in Vec order (bottom → top), ready for `Scene.loadObjects`.
 *
 * v1 ids ("edge_1778…") are preserved; they can't collide with new "kind#N"
 * ids, so the id generator needs no special care.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type {
  Color,
  CurveMarker,
  Curvature,
  Filling,
  GlyphShape,
  LineType,
  Multiplicity,
  SceneObject,
  Stroke,
} from "../generated/wasm/engine.js";
import { WAVE_PHASE_START } from "../core/defaults.js";
import { directionDeg, toDeg } from "../core/geometry.js";

/* -------------------------------------------------------------------------- */
/* The v1 document shape (only the fields the converter reads)                */
/* -------------------------------------------------------------------------- */

interface V1Node {
  id?: string;
  x?: number;
  y?: number;
  radius?: number;
  color?: string;
  strokeWidth?: number;
  fillColor?: string;
  fillType?: string;
  nodeStyle?: string;
  patAngle?: number;
  patColor?: string;
  patWidth?: number;
  patSpacing?: number;
}

interface V1Edge {
  id?: string;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  curvature?: number;
  color?: string;
  strokeWidth?: number;
  lineType?: string;
  multiplicity?: number;
  dashLength?: number;
  arrowStart?: boolean;
  arrowMid?: boolean;
  arrowEnd?: boolean;
  arrowSize?: number;
  arrowFlip?: boolean;
  tadpoleAngle?: number; // loop bulge direction, radians (default -PI/2 = up)
}

interface V1Label {
  id?: string;
  text?: string;
  x?: number;
  y?: number;
  // fontSize existed in 1.0 and is deliberately dropped.
}

interface V1Shape extends V1Node {
  type?: string; // "circle" | "rect"
  rx?: number; // circle only: (x,y) is the CENTER, rx/ry the radii
  ry?: number;
  width?: number; // rect only: (x,y) is the TOP-LEFT corner, width/height full
  height?: number;
}

interface V1Document {
  nodes?: V1Node[];
  edges?: V1Edge[];
  labels?: V1Label[];
  shapes?: V1Shape[];
}

/** Heuristic: a parsed JSON value looks like a 1.0 document (flat arrays, no
 *  `format` tag — the tag only exists since 2.0). */
export function looksLikeV1(doc: unknown): boolean {
  if (typeof doc !== "object" || doc === null) return false;
  const d = doc as Record<string, unknown>;
  if (typeof d["format"] === "string") return false;
  return (
    Array.isArray(d["nodes"]) ||
    Array.isArray(d["edges"]) ||
    Array.isArray(d["labels"]) ||
    Array.isArray(d["shapes"])
  );
}

/* -------------------------------------------------------------------------- */
/* Conversion                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Converts a 1.0 document into SceneObjects in Vec (stacking) order:
 * edges at the bottom, then nodes/shapes/labels on top (owner spec; v1 has
 * no polylines, which would otherwise come first). Accepts the raw parsed
 * JSON (gate with `looksLikeV1` first); per-field fallbacks absorb anything
 * missing or oddly typed.
 */
export function convertV1(raw: unknown): SceneObject[] {
  const doc = raw as V1Document;
  const out: SceneObject[] = [];
  for (const e of doc.edges ?? []) out.push(convertEdge(e));
  for (const n of doc.nodes ?? []) out.push(convertNode(n));
  for (const s of doc.shapes ?? []) out.push(convertShape(s));
  for (const l of doc.labels ?? []) out.push(convertLabel(l));
  return out;
}

/* -------- edges ----------------------------------------------------------- */

function convertEdge(e: V1Edge): SceneObject {
  const x1 = e.x1 ?? 0;
  const y1 = e.y1 ?? 0;
  let x2 = e.x2 ?? 0;
  let y2 = e.y2 ?? 0;
  const curvature = e.curvature ?? 0;
  const width = e.strokeWidth ?? 2;
  const mult = e.multiplicity ?? 1;

  // Tadpole: v1 treated near-coincident endpoints as a full circle of radius
  // |curvature| (min/default 20). v2's full circle wants EXACTLY coincident
  // endpoints; the loop orientation lives on `edge.angle` (see below).
  let sagitta = curvature;
  // OPEN edge: angle = chord orientation (the backup the engine keeps in sync).
  let edgeAngle = directionDeg({ x: x1, y: y1 }, { x: x2, y: y2 });
  const chord = Math.hypot(x2 - x1, y2 - y1);
  if (chord < 0.1) {
    x2 = x1;
    y2 = y1;
    sagitta =
      curvature === 0 || Math.abs(curvature) < 2
        ? 20
        : Math.abs(curvature);
    // CLOSED loop: v1 tadpoleAngle is radians, default -PI/2 (center straight
    // up). v2's loop `angle` is degrees with 0 = center up, related by
    // angle = tadpoleAngle + 90deg (so the default -PI/2 maps to 0, unchanged).
    const tad = e.tadpoleAngle ?? -Math.PI / 2;
    edgeAngle = toDeg(tad) + 90;
  }

  const curv: Curvature = { kind: "arc", sagitta };
  // v1 had no phase concept: the starting phase is a MISSING value, so it takes
  // the v2 default (WAVE_PHASE_START = 180), not 0 (owner spec). Amplitude and
  // wavelength reproduce v1's actual drawing constants.
  const lt = e.lineType ?? "solid";
  const lineType: LineType =
    lt === "wavy"
      ? {
          kind: "wavy",
          amplitude: 3 / mult,
          phaseStart: WAVE_PHASE_START,
          phaseEnd: 0,
          wavelength: 10,
        }
      : lt === "gluon"
        ? {
            kind: "springy",
            amplitudeX: 5 / mult,
            amplitudeY: 5 / mult,
            phaseStart: WAVE_PHASE_START,
            phaseEnd: 0,
            wavelength: 12,
          }
        : { kind: "straight" };

  const stroke: Stroke = {
    kind: "line",
    width,
    style:
      lt === "dashed"
        ? { kind: "dashed", length: e.dashLength ?? 5 }
        : { kind: "solid" },
    color: hexToColor(e.color),
    cap: "round",
  };

  // v1 drew double/triple lines at ±strokeWidth around the center; v2 only has
  // single/double — triple degrades to double (same spacing).
  const multiplicity: Multiplicity =
    mult >= 2 ? { kind: "double", spacing: 2 * width } : { kind: "single" };

  const markers: CurveMarker[] = [];
  const flip = e.arrowFlip === true;
  if (e.arrowStart) markers.push(arrowMarker(e, 0, flip ? 0 : 180));
  if (e.arrowMid) markers.push(arrowMarker(e, 50, flip ? 180 : 0));
  if (e.arrowEnd) markers.push(arrowMarker(e, 100, flip ? 180 : 0));

  return {
    type: "edge",
    id: e.id ?? "",
    start: { x: x1, y: y1 },
    end: { x: x2, y: y2 },
    curvature: curv,
    angle: edgeAngle,
    stroke,
    lineType,
    multiplicity,
    markers,
  };
}

/** A v1 arrow as a v2 marker: tip length s, total height 2·(s/2.5) = 0.8·s,
 *  filled with the edge color, no outline — exactly v1's `M 0 0 L -s ∓s/2.5…`
 *  silhouette expressed as the v2 `arrow` glyph. */
function arrowMarker(
  e: V1Edge,
  position: number,
  angleOffset: number,
): CurveMarker {
  const s = e.arrowSize ?? 10;
  return {
    shape: { kind: "arrow", width: s, height: 0.8 * s },
    stroke: { kind: "none" },
    filling: { kind: "color", color: hexToColor(e.color) },
    position,
    orientToTangent: true,
    angleOffset,
    shiftX: 0,
    shiftY: 0,
  };
}

/* -------- nodes & shapes -------------------------------------------------- */

function convertNode(n: V1Node): SceneObject {
  const r = n.radius ?? 5;
  const style = n.nodeStyle ?? "solid";

  let shape: GlyphShape;
  let direction = 0;
  switch (style) {
    case "otimes":
      shape = { kind: "otimes", width: 2 * r, height: 2 * r };
      break;
    case "odot":
      // v1's ⊙ (circle with a center dot) maps 1:1 to the v2 odot glyph.
      shape = { kind: "odot", width: 2 * r, height: 2 * r };
      break;
    case "square":
      shape = { kind: "box", width: 2 * r, height: 2 * r };
      break;
    case "diamond":
      // v1 drew a square rotated 45° around its center.
      shape = { kind: "box", width: 2 * r, height: 2 * r };
      direction = 45;
      break;
    // "solid" and anything unknown → a plain circle.
    default:
      shape = { kind: "ellipse", rx: r, ry: r };
      break;
  }

  // v1 "solid" filled the disc with the STROKE color (a solid vertex dot),
  // regardless of fillColor.
  const filling: Filling =
    style === "solid" && (n.fillType ?? "solid") === "solid"
      ? { kind: "color", color: hexToColor(n.color) }
      : fillingOf(n);

  return {
    type: "node",
    id: n.id ?? "",
    center: { x: n.x ?? 0, y: n.y ?? 0 },
    direction,
    shape,
    stroke: strokeOf(n),
    filling,
  };
}

function convertShape(s: V1Shape): SceneObject {
  // v1 rect: (x,y) = TOP-LEFT corner, width/height are the FULL extents (drawn
  // straight onto the SVG rect). v2 nodes are centered, so shift by half. v1
  // circle: (x,y) is already the center, rx/ry are the radii.
  let shape: GlyphShape;
  let center: { x: number; y: number };
  if (s.type === "rect") {
    const width = s.width ?? 20;
    const height = s.height ?? 20;
    shape = { kind: "box", width, height };
    center = { x: (s.x ?? 0) + width / 2, y: (s.y ?? 0) + height / 2 };
  } else {
    shape = { kind: "ellipse", rx: s.rx ?? 10, ry: s.ry ?? 10 };
    center = { x: s.x ?? 0, y: s.y ?? 0 };
  }
  return {
    type: "node",
    id: s.id ?? "",
    center,
    direction: 0,
    shape,
    stroke: strokeOf(s),
    filling: fillingOf(s),
  };
}

function strokeOf(n: V1Node): Stroke {
  return {
    kind: "line",
    width: n.strokeWidth ?? 2,
    style: { kind: "solid" },
    color: hexToColor(n.color),
    cap: "round",
  };
}

/** v1 fill: flat color, or the 'lines' hatching (its only pattern motif). */
function fillingOf(n: V1Node): Filling {
  if ((n.fillType ?? "solid") === "pattern") {
    return {
      kind: "pattern",
      pattern: {
        kind: "lines",
        background: hexToColor(n.fillColor, 255),
        color: hexToColor(n.patColor),
        size: n.patWidth ?? 2,
        spacing: n.patSpacing ?? 10,
        // v1's hatch motif is a VERTICAL line then rotate(patAngle); v2's is a
        // HORIZONTAL band then rotate(angle). The base orientations differ by
        // 90 deg, so add 90 to keep the same on-screen slope (without it the
        // hatch came out mirrored — the reported "angles are reversed" bug).
        angle: (n.patAngle ?? 45) + 90,
      },
    };
  }
  return { kind: "color", color: hexToColor(n.fillColor, 255) };
}

/* -------- labels ---------------------------------------------------------- */

function convertLabel(l: V1Label): SceneObject {
  return {
    type: "text",
    id: l.id ?? "",
    position: { x: l.x ?? 0, y: l.y ?? 0 },
    // v1 rendered with text-anchor=middle + dominant-baseline=central.
    alignX: "center",
    alignY: "center",
    content: l.text ?? "",
    // v1 fontSize is dropped on purpose: the parameter no longer exists.
  };
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

/** "#rrggbb" → Color (alpha 1). Falls back to black (or the given grey). */
function hexToColor(hex: string | undefined, fallbackGrey = 0): Color {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? "");
  if (!m) return { r: fallbackGrey, g: fallbackGrey, b: fallbackGrey, a: 1 };
  return {
    r: parseInt(m[1]!, 16),
    g: parseInt(m[2]!, 16),
    b: parseInt(m[3]!, 16),
    a: 1,
  };
}
