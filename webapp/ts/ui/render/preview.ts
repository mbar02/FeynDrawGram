/* =============================================================================
 * ui/render/preview.ts — Ghost previews
 * -----------------------------------------------------------------------------
 * What an object will look like, for the transient ghost group: transparent to
 * the pointer, drawn by the same code as the canvas. The caller positions the
 * returned group.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type {
  Edge,
  Glyph,
  Scene,
  SceneObject,
} from "../../generated/wasm/engine.js";
import { svgElement } from "../svg.js";
import { glyphVisual } from "./glyph.js";
import { renderMarkers } from "./marker.js";
import { drawObjects, renderEdgeLines } from "./objects.js";

/** Preview of a node's glyph, centered at the origin. */
export function buildGlyphPreview(glyph: Glyph): SVGGElement {
  const g = ghostGroup();
  g.appendChild(glyphVisual(glyph));
  return g;
}

/** Preview of an edge: its line and its markers. */
export function buildEdgePreview(
  scene: Scene,
  edge: Omit<Edge, "id">,
): SVGGElement {
  const g = ghostGroup();
  g.append(...renderEdgeLines(scene, edge), ...renderMarkers(scene, edge));
  return g;
}

/** Preview of whole objects (a paste). A path resolves its edges among the
 *  given objects only. */
export function buildObjectsPreview(
  objects: readonly SceneObject[],
  scene: Scene,
): SVGGElement {
  const g = ghostGroup();
  drawObjects(g, objects, scene, "fdg-ghost-pat");
  return g;
}

function ghostGroup(): SVGGElement {
  return svgElement("g", { "pointer-events": "none" });
}
