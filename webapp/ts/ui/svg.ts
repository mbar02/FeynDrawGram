/* =============================================================================
 * ui/svg.ts — Small helpers to create SVG nodes and convert coordinates
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { toCss } from "../core/color.js";
import type { Point } from "../core/geometry.js";
import type { Color } from "../generated/wasm/engine.js";

/** Namespace for SVG elements (createElement won't make SVG nodes). */
export const SVG_NS = "http://www.w3.org/2000/svg";

type Attributes = Readonly<Record<string, string | number>>;

export function setAttributes(el: Element, attributes: Attributes): void {
  for (const [name, value] of Object.entries(attributes)) {
    el.setAttribute(name, String(value));
  }
}

/**
 * The attributes that paint the fill or the stroke with a color. The alpha goes
 * in its own `*-opacity` attribute: SVG 1.1 has no `rgba()`, and programs that
 * follow it (Inkscape) would draw black or nothing. It is written for opaque
 * colors too, so a shape never inherits the opacity of its group.
 */
export function paintAttributes(
  property: "fill" | "stroke",
  color: Color,
): Attributes {
  return {
    [property]:              toCss({ ...color, a: 1 }),
    [`${property}-opacity`]: Number(color.a.toFixed(3)),
  };
}

/** Creates an SVG element with its attributes. */
export function svgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Attributes = {},
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  setAttributes(el, attributes);
  return el;
}

/**
 * Converts client coordinates (screen px) into SCENE coordinates by inverting
 * the scene group's screen CTM, which includes the viewport pan + zoom.
 */
export function clientToScene(
  sceneGroup: SVGGElement,
  clientX: number,
  clientY: number,
): Point {
  const ctm = sceneGroup.getScreenCTM();
  const svg = sceneGroup.ownerSVGElement;
  if (!ctm || !svg) return { x: 0, y: 0 };
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const { x, y } = pt.matrixTransform(ctm.inverse());
  return { x, y };
}

/**
 * Keeps a drag tracking when the cursor leaves the SVG. Capture can fail (e.g.
 * something else holds the pointer); the drag then works over the SVG only.
 */
export function capturePointer(svg: SVGSVGElement, ev: PointerEvent): void {
  try {
    svg.setPointerCapture(ev.pointerId);
  } catch {
    // Not captured: see above.
  }
}

export function releasePointer(svg: SVGSVGElement, ev: PointerEvent): void {
  if (svg.hasPointerCapture(ev.pointerId)) {
    svg.releasePointerCapture(ev.pointerId);
  }
}
