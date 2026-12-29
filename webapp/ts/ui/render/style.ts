/* =============================================================================
 * ui/render/style.ts — Strokes, fills and pattern tiles
 * -----------------------------------------------------------------------------
 * A pattern fill becomes a <pattern> definition generated per filled element:
 * its orientation depends on the owner's rotation, so it can't be shared.
 * `PatternDefs` owns the <defs> node those definitions go into.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type {
  Color,
  Filling,
  Pattern,
  Stroke,
  StrokeStyle,
} from "../../generated/wasm/engine.js";
import { paintAttributes, setAttributes, svgElement } from "../svg.js";

/* -------------------------------------------------------------------------- */
/* Stroke                                                                     */
/* -------------------------------------------------------------------------- */

/** Applies a Stroke to an element. `none` clears the stroke entirely. */
export function applyStroke(el: SVGElement, stroke: Stroke): void {
  if (stroke.kind === "none") {
    el.setAttribute("stroke", "none");
    return;
  }
  setAttributes(el, {
    ...paintAttributes("stroke", stroke.color),
    "stroke-width":   stroke.width,
    // LineCap's names are exactly the SVG `stroke-linecap` keywords. The cap
    // shapes the dots of a dotted line too: round → round, butt → square.
    "stroke-linecap": stroke.cap ?? "round",
  });
  const dashes = dashArray(stroke.style);
  if (dashes !== null) el.setAttribute("stroke-dasharray", dashes);
}

/** The `stroke-dasharray` of a stroke style, or null for a solid line. */
function dashArray(style: StrokeStyle): string | null {
  switch (style.kind) {
    case "solid":
      return null;
    case "dashed":
      return `${style.length}`;
    case "dotted":
      return `1 ${style.length}`;
    case "dashDot":
      return `${style.length} ${style.length / 2} 1 ${style.length / 2}`;
  }
}

/* -------------------------------------------------------------------------- */
/* Fill                                                                       */
/* -------------------------------------------------------------------------- */

/** Where a pattern-filled element registers its tile, and the element's own
 *  rotation, cancelled so the pattern stays oriented to the page. */
export interface PatternContext {
  defs: PatternDefs;
  ownerRotationDeg: number;
}

/**
 * Applies a Filling. Without a `patternContext` (creation previews, which have
 * no <defs>) a pattern degrades to its motif color, so the shape stays visible.
 */
export function applyFilling(
  el: SVGElement,
  filling: Filling,
  patternContext?: PatternContext,
): void {
  switch (filling.kind) {
    case "none":
      el.setAttribute("fill", "none");
      return;
    case "color":
      setAttributes(el, paintAttributes("fill", filling.color));
      return;
    case "pattern":
      if (patternContext) {
        const { defs, ownerRotationDeg } = patternContext;
        el.setAttribute("fill", defs.register(filling.pattern, ownerRotationDeg));
      } else {
        setAttributes(el, paintAttributes("fill", filling.pattern.color));
      }
  }
}

/* -------------------------------------------------------------------------- */
/* Pattern tiles                                                              */
/* -------------------------------------------------------------------------- */

/** A <defs> node collecting the pattern tiles of one drawing. `idPrefix` keeps
 *  the ids of drawings that coexist in the document (scene, ghost) apart. */
export class PatternDefs {
  readonly element = svgElement("defs");
  private count = 0;

  constructor(private readonly idPrefix: string) {}

  /** Adds a tile and returns the `fill` value that references it. */
  register(pattern: Pattern, ownerRotationDeg: number): string {
    const id = `${this.idPrefix}-${this.count++}`;
    this.element.appendChild(patternTile(pattern, id, ownerRotationDeg));
    return `url(#${id})`;
  }
}

/**
 * Builds the `<pattern>` of a Filling::Pattern. The tile is laid out in
 * `userSpaceOnUse` units (so `size` / `spacing` are scene units), and
 * `patternTransform` rotates the tiling to the pattern's `angle` while
 * cancelling the owner's rotation: rotating a hatched blob does not spin its
 * lines with it.
 *
 *   - lines       : parallel bands of thickness `size`, period `size+spacing`;
 *   - crosshatch  : the same bands in BOTH tile axes (perpendicular families);
 *   - dots        : a disc of diameter `size`, period `size+spacing`;
 *   - checkerboard: squares of side `size` centered in `cell`-sized cells
 *                   (cell = max(size, spacing)) on the diagonal of a `2·cell`
 *                   tile: a classic checkerboard while `spacing ≤ size`, spaced
 *                   squares beyond.
 *
 * The `background` paints the whole tile under the motif; a transparent one
 * lets whatever is under the filled shape show through.
 */
function patternTile(
  p: Pattern,
  id: string,
  ownerRotationDeg: number,
): SVGPatternElement {
  const size    = Math.max(0.5, p.size);
  const spacing = Math.max(0, p.spacing);
  const cell    = Math.max(size, spacing);
  const tile    = p.kind === "checkerboard" ? 2 * cell : size + spacing;

  const pattern = svgElement("pattern", {
    id,
    patternUnits:     "userSpaceOnUse",
    width:            tile,
    height:           tile,
    patternTransform: `rotate(${p.angle - ownerRotationDeg})`,
  });
  pattern.append(
    filledRect(0, 0, tile, tile, p.background),
    ...patternMotif(p, size, cell, tile),
  );
  return pattern;
}

function patternMotif(
  { kind, color }: Pattern,
  size: number,
  cell: number,
  tile: number,
): SVGElement[] {
  switch (kind) {
    case "lines":
      return [filledRect(0, 0, tile, size, color)];
    case "crosshatch":
      return [
        filledRect(0, 0, tile, size, color),
        filledRect(0, 0, size, tile, color),
      ];
    case "dots":
      return [
        svgElement("circle", {
          cx: tile / 2,
          cy: tile / 2,
          r:  size / 2,
          ...paintAttributes("fill", color),
        }),
      ];
    case "checkerboard": {
      const inset = (cell - size) / 2;
      return [inset, cell + inset].map((at) =>
        filledRect(at, at, size, size, color),
      );
    }
  }
}

function filledRect(
  x: number,
  y: number,
  width: number,
  height: number,
  color: Color,
): SVGRectElement {
  return svgElement("rect", {
    x,
    y,
    width,
    height,
    ...paintAttributes("fill", color),
  });
}
