/* =============================================================================
 * ui/render/text.ts — Text labels
 * -----------------------------------------------------------------------------
 *   - `sourceCode`: the raw Typst/LaTeX source, always 12 pt black. The label's
 *     own `fontSize`/`color` are ignored (but kept in the model, so switching
 *     mode back and forth loses nothing);
 *   - `mathJax`: the source typeset to an inline SVG that honours them.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { BLACK, DEFAULT_FONT_SIZE } from "../../core/defaults.js";
import type { AlignX, AlignY, Text } from "../../generated/wasm/engine.js";
import { labelToTex, typesetToSvg, type TypesetSvg } from "../mathjax.js";
import { paintAttributes, setAttributes, svgElement } from "../svg.js";

const TEXT_ANCHOR: Record<AlignX, string> = {
  left:   "start",
  center: "middle",
  right:  "end",
};

const DOMINANT_BASELINE: Record<AlignY, string> = {
  top:    "hanging",
  center: "middle",
  bottom: "alphabetic",
};

/** Fraction of the label's box that lies before its anchor point. */
const ANCHOR_FRACTION: Record<AlignX | AlignY, number> = {
  left:   0,
  top:    0,
  center: 0.5,
  right:  1,
  bottom: 1,
};

export function renderText(t: Text): SVGElement {
  if (t.mode === "mathJax") {
    const typeset = typesetToSvg(
      labelToTex(t.content),
      t.fontSize ?? DEFAULT_FONT_SIZE,
      t.color ?? BLACK,
    );
    // null = MathJax not ready or failed: show the source. main.ts repaints
    // once MathJax has started.
    if (typeset !== null) return mathjaxLabel(t, typeset);
  }
  return sourceLabel(t);
}

/** A plain <text>. `data-text-source` lets raster exports strip it: source is
 *  code, not artwork. */
function sourceLabel(t: Text): SVGElement {
  const text = svgElement("text", {
    "x":                 t.position.x,
    "y":                 t.position.y,
    "text-anchor":       TEXT_ANCHOR[t.alignX],
    "dominant-baseline": DOMINANT_BASELINE[t.alignY],
    "font-family":       "serif",
    "font-size":         DEFAULT_FONT_SIZE,
    ...paintAttributes("fill", BLACK),
    "pointer-events":    "bounding-box",
    "data-text-source":  "",
  });
  text.textContent = t.content;
  return text;
}

/** The typeset <svg> placed by its alignment, plus a transparent hit rect over
 *  its box (the glyph outlines alone leave gaps that can't be clicked). */
function mathjaxLabel(t: Text, typeset: TypesetSvg): SVGElement {
  const { svg, width, height } = typeset;
  const x = t.position.x - width * ANCHOR_FRACTION[t.alignX];
  const y = t.position.y - height * ANCHOR_FRACTION[t.alignY];
  setAttributes(svg, { x, y, overflow: "visible" });

  const g = svgElement("g");
  g.append(
    svg,
    svgElement("rect", {
      x,
      y,
      width,
      height,
      "fill":           "transparent",
      "pointer-events": "fill",
      "data-hit":       "",
    }),
  );
  return g;
}
