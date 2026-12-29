/* =============================================================================
 * ui/tex-export.ts — Scene model → FeynDrawGram LaTeX command format
 * -----------------------------------------------------------------------------
 * Pure model→string translation into the command format the tex/ package
 * renders (one \fdgnode / \fdgedge / \fdgtext / \fdgpath per object). NO
 * geometry happens here — the package recomputes every curve itself; this file
 * only prints keys. Format contract (tex/EXPORT_GUIDE.md):
 *
 *   - objects in scene order (first = back); skip `visible === false`;
 *   - every key optional: OMIT values equal to the package defaults;
 *   - pairs `{x,y}` with no space; numbers ≤3 decimals, no trailing zeros;
 *   - colors rrggbb lowercase hex, +aa only when alpha < 1;
 *   - paths inline each referenced edge's baseline (start/end/curvature/
 *     angle-if-loop/reversed) — ids don't exist in the .tex;
 *   - text: always LaTeX source, typeset by the document. `sourceCode` content
 *     is written EXACTLY as the user typed it (owner rule) and its fontSize/
 *     color are never emitted; `mathJax` content gets the two escapes of
 *     `mathjaxToLatex` and carries its fontSize and color.
 *
 * The module is DOM-free, so it can be exercised headlessly. Download plumbing
 * lives in ui/export.ts.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type {
  Color,
  CurveMarker,
  Curvature,
  Edge,
  Filling,
  GlyphShape,
  LineType,
  Multiplicity,
  SceneObject,
  Stroke,
  Text,
} from "../generated/wasm/engine.js";
import { APP_VERSION } from "../core/version.js";
import { toHex } from "../core/color.js";
import {
  ARROW_SHAPE,
  BLACK,
  DEFAULT_FONT_SIZE,
  ODOT_DOT_RADIUS,
} from "../core/defaults.js";
import { splitLabel } from "./mathjax.js";

/** Default stroke width of the package, in pt (`\fdg@stroke@reset`). */
const STROKE_WIDTH = 1;

/** Endpoints closer than this (pt) render as a LOOP — same threshold the
 *  package uses to pick the loop codepath, so `angle` is emitted exactly when
 *  the package will read it. */
const LOOP_EPS = 0.1;

/**
 * Builds the LaTeX export of `objects` (in scene order). Returns null when
 * there is nothing visible to export.
 */
export function buildTexExport(objects: SceneObject[]): string | null {
  const visible = objects.filter((o) => o.visible !== false);
  if (visible.length === 0) return null;

  // Hidden edges included: they are not drawn, but still bound the paths.
  const edgeIndex = new Map<string, Edge>();
  for (const o of objects) {
    if (o.type === "edge") edgeIndex.set(o.id, o);
  }

  const body: string[] = [];
  for (const o of visible) {
    const cmd = emitObject(o, edgeIndex);
    if (cmd !== null) body.push(cmd);
  }
  if (body.length === 0) return null;

  return buildDocument(body);
}

/* -------------------------------------------------------------------------- */
/* Document skeleton                                                          */
/* -------------------------------------------------------------------------- */

/** Wraps the object commands in a compilable standalone document. The
 *  reusable part (\fdgversion + \feyndrawgram) sits clearly in the middle so
 *  it is easy to copy into an existing document. */
function buildDocument(body: string[]): string {
  return [
    "% Exported by FeynDrawGram — command format, rendered by",
    "% feyndrawgram.sty (feyndrawgram.code.tex must be on TeX's search path).",
    "\\documentclass{standalone}",
    "\\usepackage{feyndrawgram}",
    "\\begin{document}",
    `\\fdgversion{${APP_VERSION.toFixed(1)}}`,
    "\\feyndrawgram{",
    ...body,
    "}",
    "\\end{document}",
    "",
  ].join("\n");
}

/* -------------------------------------------------------------------------- */
/* Object emitters                                                            */
/* -------------------------------------------------------------------------- */

/** Emits one object command, or null when the object produces nothing (e.g. a
 *  path with no surviving edge refs). */
function emitObject(
  o: SceneObject,
  edgeIndex: Map<string, Edge>,
): string | null {
  switch (o.type) {
    case "node":
      return command("\\fdgnode", [
        `center=${pair(o.center.x, o.center.y)}`,
        emitShape(o.shape),
        emitStroke(o.stroke, "line"),
        emitFill(o.filling, "none"),
        option("direction", o.direction, 0),
      ]);
    case "edge":
      return command("\\fdgedge", [
        `start=${pair(o.start.x, o.start.y)}`,
        `end=${pair(o.end.x, o.end.y)}`,
        emitCurvature(o.curvature),
        emitLoopAngle(o),
        emitStroke(o.stroke, "line"),
        emitLineType(o.lineType),
        emitMultiplicity(o.multiplicity),
        emitMarkers(o.markers),
      ]);
    case "text":
      return emitText(o);
    case "path": {
      const members = o.edges
        .map((ref) => {
          const edge = edgeIndex.get(ref.id);
          // Dangling refs are dropped, matching the engine.
          if (edge === undefined) return null;
          return group([
            `start=${pair(edge.start.x, edge.start.y)}`,
            `end=${pair(edge.end.x, edge.end.y)}`,
            emitCurvature(edge.curvature),
            emitLoopAngle(edge),
            // The fill follows the DRAWN line (owner spec): a wavy/springy
            // member bounds the region with its decoration, not its baseline.
            emitLineType(edge.lineType),
            ref.reversed ? "reversed=true" : null,
          ]);
        })
        .filter((s): s is string => s !== null);
      if (members.length === 0) return null; // nothing bounds the region
      return command("\\fdgpath", [
        emitFill(o.filling, "none"),
        `edges={ ${members.join(", ")} }`,
      ]);
    }
  }
}

/** \fdgtext. A MathJax label carries its size and color; a source-code one
 *  inherits them from the document. */
function emitText(t: Text): string {
  const isMathjax = t.mode === "mathJax";
  return command("\\fdgtext", [
    `position=${pair(t.position.x, t.position.y)}`,
    t.alignX === "center" && t.alignY === "center"
      ? null
      : `align={${t.alignX},${t.alignY}}`,
    isMathjax ? `fontSize=${num(t.fontSize ?? DEFAULT_FONT_SIZE)}` : null,
    isMathjax ? `color=${hex(t.color ?? BLACK)}` : null,
    `content={${isMathjax ? mathjaxToLatex(t.content) : t.content}}`,
  ]);
}

/**
 * A MathJax label as LaTeX source: `%` becomes `\%` everywhere, `&` becomes
 * `\&` in the text only (inside `$…$` it aligns matrices and the like). An
 * already escaped character is left alone. No other conversion (owner rule).
 */
function mathjaxToLatex(content: string): string {
  return splitLabel(content)
    .map(({ math, source }) =>
      math
        ? `$${source.replace(/(?<!\\)%/g, "\\%")}$`
        : source.replace(/(?<!\\)[%&]/g, "\\$&"),
    )
    .join("");
}

/* -------------------------------------------------------------------------- */
/* Value emitters — return null when the value equals the package default     */
/* -------------------------------------------------------------------------- */

/** shape={…}; the node/marker glyph. Package default: ellipse rx=8 ry=8.
 *  odot carries an extra always-circular `dotRadius` (omit at the 1 pt
 *  package default). */
function emitShape(s: GlyphShape): string | null {
  if (s.kind === "ellipse") {
    if (s.rx === 8 && s.ry === 8) return null;
    return `shape={ellipse, rx=${num(s.rx)}, ry=${num(s.ry)}}`;
  }
  const wh = `width=${num(s.width)}, height=${num(s.height)}`;
  if (s.kind === "odot") {
    const dr = s.dotRadius ?? ODOT_DOT_RADIUS;
    if (dr !== ODOT_DOT_RADIUS) {
      return `shape={odot, ${wh}, dotRadius=${num(dr)}}`;
    }
  }
  return `shape={${s.kind}, ${wh}}`;
}

/**
 * stroke={…}. `dflt` is the CONTEXT default: nodes/edges default to the
 * standard line (omit when it matches), markers default to none. Sub-key
 * defaults are the /fdg/stroke family's: width 1 (STROKE_WIDTH), black, solid
 * (dashLength 5), round cap.
 */
function emitStroke(s: Stroke, dflt: "line" | "none"): string | null {
  if (s.kind === "none") {
    return dflt === "none" ? null : "stroke={none}";
  }
  const parts: (string | null)[] = [
    option("width", s.width, STROKE_WIDTH),
    isBlack(s.color) ? null : `color=${hex(s.color)}`,
  ];
  if (s.style.kind !== "solid") {
    parts.push(`style=${s.style.kind}`);
    parts.push(option("dashLength", s.style.length, 5));
  }
  if (s.cap !== undefined && s.cap !== "round") parts.push(`cap=${s.cap}`);

  const inner = parts.filter((p): p is string => p !== null);
  if (inner.length === 0) {
    // Exactly the default line: omit against a "line" default; against a
    // "none" default (markers) emit one explicit sub-key — `stroke={}` would
    // read ambiguously even though the family reset makes it work.
    return dflt === "line" ? null : `stroke={width=${num(STROKE_WIDTH)}}`;
  }
  return `stroke={${inner.join(", ")}}`;
}

/**
 * fill={…}. `dflt`: nodes/edges/paths default to none, markers to solid
 * black. Pattern sub-defaults (package): size 2, spacing 10, angle 0,
 * background white; the pattern color is always emitted.
 */
function emitFill(f: Filling, dflt: "none" | "black"): string | null {
  switch (f.kind) {
    case "none":
      return dflt === "none" ? null : "fill={none}";
    case "color":
      if (dflt === "black" && isBlack(f.color)) return null;
      return `fill={color=${hex(f.color)}}`;
    case "pattern": {
      const p = f.pattern;
      const parts = [
        `pattern=${p.kind}`,
        `color=${hex(p.color)}`,
        isWhite(p.background) ? null : `background=${hex(p.background)}`,
        option("size", p.size, 2),
        option("spacing", p.spacing, 10),
        option("angle", p.angle, 0),
      ];
      return `fill=${group(parts)}`;
    }
  }
}

/** curvature={…}; omitted entirely for a straight edge (arc, sagitta 0). */
function emitCurvature(c: Curvature): string | null {
  if (c.kind === "arc") {
    if (c.sagitta === 0) return null;
    return `curvature={arc, sagitta=${num(c.sagitta)}}`;
  }
  const st = pair(c.startTangent.angle, c.startTangent.length);
  const et = pair(c.endTangent.angle, c.endTangent.length);
  return `curvature={bezier, startTangent=${st}, endTangent=${et}}`;
}

/** angle=… — ONLY for a loop (coincident endpoints), where it is the
 *  load-bearing loop rotation; an open edge's angle is a derived chord backup
 *  the package never reads. Same coincidence threshold as the package. */
function emitLoopAngle(e: Edge): string | null {
  const isLoop =
    Math.abs(e.end.x - e.start.x) < LOOP_EPS &&
    Math.abs(e.end.y - e.start.y) < LOOP_EPS;
  const angle = e.angle ?? 0;
  return isLoop && angle !== 0 ? `angle=${num(angle)}` : null;
}

/** lineType={…}; wavy/springy sub-defaults per the /fdg/linetype family. */
function emitLineType(lt: LineType): string | null {
  if (lt.kind === "straight") return null;
  const amplitude =
    lt.kind === "wavy"
      ? [option("amplitude", lt.amplitude, 8)]
      : [
          option("amplitudeX", lt.amplitudeX, 10),
          option("amplitudeY", lt.amplitudeY, 10),
        ];
  const parts = [
    lt.kind,
    ...amplitude,
    option("wavelength", lt.wavelength, 20),
    option("phaseStart", lt.phaseStart, 180),
    option("phaseEnd", lt.phaseEnd, 0),
  ];
  return `lineType=${group(parts)}`;
}

/** multiplicity={…}; default single, double's spacing defaults to 3. */
function emitMultiplicity(m: Multiplicity): string | null {
  if (m.kind === "single") return null;
  return m.spacing !== 3
    ? `multiplicity={double, spacing=${num(m.spacing)}}`
    : "multiplicity={double}";
}

/** markers={ {…}, … }; empty list omitted. */
function emitMarkers(markers: CurveMarker[]): string | null {
  if (markers.length === 0) return null;
  const items = markers.map(emitMarker);
  return `markers={ ${items.join(", ")} }`;
}

/** One marker's brace group. Marker defaults (⚠ stroke/fill differ from a
 *  node's): position 50, arrow ARROW_SHAPE (9×6), stroke none, fill BLACK,
 *  oriented to the tangent, no angle offset, no shift. */
function emitMarker(m: CurveMarker): string {
  const shape =
    m.shape.kind === "arrow" &&
    m.shape.width === ARROW_SHAPE.width &&
    m.shape.height === ARROW_SHAPE.height
      ? null
      : emitShape(m.shape);
  const parts = [
    option("position", m.position, 50),
    shape,
    emitStroke(m.stroke, "none"),
    emitFill(m.filling, "black"),
    m.orientToTangent ? null : "orientToTangent=false",
    option("angleOffset", m.angleOffset, 0),
    option("shiftX", m.shiftX ?? 0, 0),
    option("shiftY", m.shiftY ?? 0, 0),
  ].filter((s): s is string => s !== null);
  // An all-default marker still needs a non-empty group to survive the
  // pgfkeys .list iteration unambiguously.
  return parts.length > 0 ? group(parts) : "{position=50}";
}

/* -------------------------------------------------------------------------- */
/* Formatting primitives                                                      */
/* -------------------------------------------------------------------------- */

/** ≤3 decimals, trailing zeros stripped, never scientific (coords are pt). */
function num(v: number): string {
  return String(Number(v.toFixed(3)));
}

/** `key=value`, or null when the value is the package default. */
function option(key: string, value: number, dflt: number): string | null {
  return value === dflt ? null : `${key}=${num(value)}`;
}

/** `{x,y}` — no space after the comma (format contract). */
function pair(x: number, y: number): string {
  return `{${num(x)},${num(y)}}`;
}

/** rrggbb lowercase hex; +aa only when alpha < 1. */
function hex(c: Color): string {
  return toHex(c).slice(1);
}

function isBlack(c: Color): boolean {
  return c.r === 0 && c.g === 0 && c.b === 0 && c.a >= 1;
}

function isWhite(c: Color): boolean {
  return c.r === 255 && c.g === 255 && c.b === 255 && c.a >= 1;
}

/** `{ k=v, … }` from the non-null parts. */
function group(parts: (string | null)[]): string {
  return `{${parts.filter((p) => p !== null).join(", ")}}`;
}

/**
 * `  \name{ p1, p2 }`, wrapped at the top-level commas when the single line
 * would exceed 80 columns; continuation lines align after the opening brace
 * (matches tex/example.tex's hand-written style).
 */
function command(name: string, parts: (string | null)[]): string {
  const present = parts.filter((p): p is string => p !== null);
  const head = `  ${name}{ `;
  const single = head + present.join(", ") + " }";
  if (single.length <= 80) return single;

  const indent = " ".repeat(head.length);
  const lines: string[] = [];
  let line = head;
  for (const [i, part] of present.entries()) {
    const sep = i < present.length - 1 ? "," : " }";
    if (line !== head && line !== indent && (line + part + sep).length > 80) {
      lines.push(line.trimEnd());
      line = indent;
    }
    line += part + sep + (sep === "," ? " " : "");
  }
  lines.push(line.trimEnd());
  return lines.join("\n");
}
