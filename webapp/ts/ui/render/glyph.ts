/* =============================================================================
 * ui/render/glyph.ts — Glyphs: the shape of a node or of a marker
 * -----------------------------------------------------------------------------
 * Glyphs are drawn at their declared dimensions, centered at the origin; the
 * parent <g> translates and rotates them but NEVER scales, so the stroke keeps
 * its width whatever the size of the shape.
 *
 * Each glyph has two parts: the visible one, transparent to the pointer, and an
 * invisible HIT twin on top of it, so a click lands only inside the real
 * outline and not in its bounding box.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { ODOT_DOT_RADIUS } from "../../core/defaults.js";
import type { Glyph, GlyphShape } from "../../generated/wasm/engine.js";
import { HIT_STROKE_WIDTH_PX } from "../node-metrics.js";
import { paintAttributes, setAttributes, svgElement } from "../svg.js";
import { applyFilling, applyStroke, type PatternContext } from "./style.js";

/** The visible part of a glyph: shape + stroke + fill. */
export function glyphVisual(
  glyph: Glyph,
  patternContext?: PatternContext,
): SVGElement {
  const el = glyphOutline(glyph.shape);
  applyStroke(el, glyph.stroke);
  applyFilling(el, glyph.filling, patternContext);
  if (glyph.shape.kind === "odot") {
    // The center dot is a solid disc in the STROKE color, whatever the fill.
    const r = glyph.shape.dotRadius ?? ODOT_DOT_RADIUS;
    const dot = ellipse(r, r);
    setAttributes(dot, {
      ...(glyph.stroke.kind === "line"
        ? paintAttributes("fill", glyph.stroke.color)
        : { fill: "none" }),
      stroke: "none",
    });
    el.appendChild(dot);
  }
  el.setAttribute("pointer-events", "none");
  return el;
}

/**
 * The invisible hit twin of a glyph. Shapes with an interior get a transparent
 * fill; a `cross` has none, so its two arms get a transparent fat stroke of
 * constant screen width, as edges do. `data-hit` lets the exports drop it.
 */
export function glyphHitArea(shape: GlyphShape): SVGElement {
  if (shape.kind === "cross") {
    const g = svgElement("g");
    for (const arm of crossArms(shape)) {
      setAttributes(arm, {
        "stroke":         "transparent",
        "stroke-width":   HIT_STROKE_WIDTH_PX,
        "vector-effect":  "non-scaling-stroke",
        "stroke-linecap": "round",
        "fill":           "none",
        "pointer-events": "stroke",
      });
      g.appendChild(arm);
    }
    setAttributes(g, { "pointer-events": "all", "data-hit": "group" });
    return g;
  }
  const el = glyphOutline(shape);
  setAttributes(el, {
    "fill":           "transparent",
    "stroke":         "none",
    "pointer-events": "fill",
    "data-hit":       "fill",
  });
  return el;
}

/** The SVG element for a glyph shape, unstyled. `width`/`height` are full side
 *  lengths; the "o…" shapes inscribe their ellipse in that box. */
function glyphOutline(shape: GlyphShape): SVGElement {
  if (shape.kind === "ellipse") return ellipse(shape.rx, shape.ry);

  const hx = shape.width / 2;
  const hy = shape.height / 2;
  switch (shape.kind) {
    case "box":
      return rect(hx, hy);
    case "cross":
      return group(...crossArms(shape));
    case "otimes":
      // Diagonals fit inside the inscribed ellipse (~0.7 of the half-extents).
      return group(ellipse(hx, hy), ...diagonals(hx * 0.7, hy * 0.7));
    case "ocross":
      return group(ellipse(hx, hy), ...crossArms(shape));
    case "odot":
      return group(ellipse(hx, hy)); // glyphVisual adds the dot
    case "boxcross":
      return group(rect(hx, hy), ...diagonals(hx, hy));
    case "arrow":
      // Points along +x: tip at (+hx, 0), base at -hx with full height.
      return svgElement("path", {
        d:
          `M ${-hx},${hy} ${hx},0 ${-hx},${-hy} ` +
          `c ${hx / 4},${hy / 2} ${hx / 4},${2 * hy - hy / 2} 0,${2 * hy} z`,
      });
  }
}

/* -------- primitives ------------------------------------------------------ */

function group(...children: SVGElement[]): SVGGElement {
  const g = svgElement("g");
  g.append(...children);
  return g;
}

/** Centered ellipse with the given half-axes. */
function ellipse(rx: number, ry: number): SVGEllipseElement {
  return svgElement("ellipse", { cx: 0, cy: 0, rx, ry });
}

/** Centered rectangle with the given half-sides. */
function rect(hx: number, hy: number): SVGRectElement {
  return svgElement("rect", {
    x:      -hx,
    y:      -hy,
    width:  2 * hx,
    height: 2 * hy,
  });
}

function crossArms(size: { width: number; height: number }): SVGLineElement[] {
  const hx = size.width / 2;
  const hy = size.height / 2;
  return [line(-hx, 0, hx, 0), line(0, -hy, 0, hy)];
}

function diagonals(hx: number, hy: number): SVGLineElement[] {
  return [line(-hx, -hy, hx, hy), line(-hx, hy, hx, -hy)];
}

function line(x1: number, y1: number, x2: number, y2: number): SVGLineElement {
  return svgElement("line", { x1, y1, x2, y2 });
}
