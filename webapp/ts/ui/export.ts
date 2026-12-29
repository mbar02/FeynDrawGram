/* =============================================================================
 * ui/export.ts — Export the diagram (SVG, PNG, PDF-via-print, JSON)
 * -----------------------------------------------------------------------------
 * All raster/vector exports derive from ONE standalone SVG built from the live
 * scene group (`buildExportSvg`): it drops the viewport pan/zoom transform, the
 * invisible hit-test overlays, selection styling and `data-*` attributes, so
 * the result is a clean, self-contained figure. The visible styling is already
 * inline (the renderer sets presentation attributes), so no external CSS is
 * needed for the export to look right.
 *
 *   - SVG  : serialize the standalone SVG (text kept).
 *   - PNG  : rasterize that SVG to a canvas at a caller-chosen DPI (raw-SOURCE
 *            text REMOVED — owner spec: it is code, not artwork; MathJax
 *            labels are real vector SVGs and stay).
 *   - PDF  : print the SVG via the browser (open a print window, `@page`
 *            sized to the diagram, `window.print()`), so the user picks
 *            "Save as PDF". Vector and dependency-free — EXCEPT pattern
 *            fills, which browsers rasterize when converting SVG→PDF: those
 *            (and ONLY those) are baked into placed raster images at a
 *            caller-chosen DPI (see `rasterizePatternFills`), keeping
 *            everything else — including their strokes — vector.
 *   - JSON : the scene model (objects) as a project file.
 *
 * Scene units are points (the A4 page is 595×842 = A4 at 72 dpi), so 1 unit =
 * 1 pt — used directly for the PDF page size.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { Scene, SceneObject, Text } from "../generated/wasm/engine.js";
import { APP_VERSION } from "../core/version.js";
import { BLACK, DEFAULT_FONT_SIZE } from "../core/defaults.js";
import { labelToTex, typesetToMarkup } from "./mathjax.js";
import { SVG_NS, svgElement } from "./svg.js";
import { buildTexExport } from "./tex-export.js";

/** Padding (scene units = pt) around the diagram's bounding box in exports. */
const EXPORT_MARGIN = 8;
/** Scene units are points, so one inch is 72 units: raster scale = dpi / 72. */
const POINTS_PER_INCH = 72;

/** A standalone export SVG plus its size in scene units (= points). */
interface ExportSvg {
  svg: SVGSVGElement;
  width: number;
  height: number;
}

/**
 * Builds a clean standalone SVG of the current diagram, or null if the scene is
 * empty (nothing to export). The viewBox is the content bounding box + margin.
 */
function buildExportSvg(
  sceneGroup: SVGGElement,
  opts: { includeText: boolean },
): ExportSvg | null {
  if (diagramIsEmpty(sceneGroup)) return null;
  const bbox = sceneGroup.getBBox();
  const x = bbox.x - EXPORT_MARGIN;
  const y = bbox.y - EXPORT_MARGIN;
  const width = bbox.width + 2 * EXPORT_MARGIN;
  const height = bbox.height + 2 * EXPORT_MARGIN;

  const content = sceneGroup.cloneNode(true) as SVGGElement;
  content.removeAttribute("transform"); // drop the viewport pan/zoom
  content.removeAttribute("id");
  for (const el of content.querySelectorAll("[data-hit]")) el.remove();
  if (!opts.includeText) {
    // Strip only RAW-SOURCE labels (marked `data-text-source`): the content is
    // Typst/LaTeX code, not artwork, so it shouldn't be baked into a raster.
    // MathJax-rendered labels are real vector SVGs (no such marker) and STAY.
    for (const el of content.querySelectorAll("[data-text-source]")) {
      el.remove();
    }
  }
  for (const el of content.querySelectorAll(".fdg-selected, .fdg-highlight")) {
    el.classList.remove("fdg-selected", "fdg-highlight");
  }
  for (const el of content.querySelectorAll("[data-id]")) {
    el.removeAttribute("data-id");
  }

  // Scene units ARE points (the A4 page is 595×842 pt), so declare the
  // physical size in `pt`. Without a unit suffix SVG consumers read the
  // numbers as px (1/96") and the figure comes out ~25% too small.
  const svg = svgElement("svg", {
    xmlns:   SVG_NS,
    viewBox: `${x} ${y} ${width} ${height}`,
    width:   `${width}pt`,
    height:  `${height}pt`,
  });
  svg.appendChild(content);
  return { svg, width, height };
}

function serialize(svg: SVGSVGElement): string {
  return new XMLSerializer().serializeToString(svg);
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Downloads the diagram as a standalone SVG (text kept). Returns false (and
 *  does nothing) when the diagram is empty. */
export function exportSvg(sceneGroup: SVGGElement): boolean {
  const out = buildExportSvg(sceneGroup, { includeText: true });
  if (out === null) return false;
  const blob = new Blob([serialize(out.svg)], {
    type: "image/svg+xml;charset=utf-8",
  });
  downloadBlob("diagram.svg", blob);
  return true;
}

/**
 * True when the diagram has no drawable content (nothing to export). Lets the
 * caller bail — with a message — BEFORE prompting for a resolution.
 */
export function diagramIsEmpty(sceneGroup: SVGGElement): boolean {
  const b = sceneGroup.getBBox();
  return b.width === 0 && b.height === 0;
}

/**
 * Downloads the diagram as a PNG at `dpi` (raw-source text removed; MathJax
 * labels kept). Returns false when the diagram is empty.
 */
export async function exportPng(
  sceneGroup: SVGGElement,
  dpi: number,
): Promise<boolean> {
  const out = buildExportSvg(sceneGroup, { includeText: false });
  if (out === null) return false;
  const canvas = await rasterize(out.svg, out, dpi);
  downloadBlob("diagram.png", await canvasToPng(canvas));
  return true;
}

/** Draws an SVG of the given size (points) on a canvas at `dpi`. */
async function rasterize(
  svg: SVGSVGElement,
  size: { width: number; height: number },
  dpi: number,
): Promise<HTMLCanvasElement> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to rasterize SVG"));
    img.src =
      "data:image/svg+xml;charset=utf-8," + encodeURIComponent(serialize(svg));
  });
  const scale = dpi / POINTS_PER_INCH;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(size.width * scale));
  canvas.height = Math.max(1, Math.round(size.height * scale));
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("Canvas 2D context unavailable");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas toBlob failed"))),
      "image/png",
    );
  });
}

/** Rendered leaf kinds isolated when probing a single pattern fill. Includes
 *  nested `<svg>` (MathJax labels) so they don't leak into the pattern raster;
 *  pattern tile artwork lives under `<defs>` and is skipped by a defs check. */
const DRAWABLE_SELECTOR =
  "path,rect,circle,ellipse,line,polyline,polygon,text,image,use,svg";

/** The ancestor of `el` that is a direct child of `root` (or `el` itself). */
function topLevelAncestor(el: Element, root: Element): Element {
  let cur: Element = el;
  while (cur.parentElement !== null && cur.parentElement !== root) {
    cur = cur.parentElement;
  }
  return cur;
}

/**
 * Bakes every PATTERN-FILLED region into a PLACED raster `<image>` at `dpi`,
 * leaving everything else — including those shapes' own strokes — vector. This
 * is what actually pins the pattern resolution in the printed PDF: a placed
 * raster image is embedded at its native pixels, whereas a live `<pattern>`
 * fill would be re-rasterized by the browser at the print device's resolution.
 *
 * For each pattern-filled element we rasterize a full-page PROBE in which only
 * that element is visible (fill only, stroke suppressed), then (a) drop the
 * element's pattern fill to `none` — keeping its vector stroke — and (b) insert
 * the raster as a full-page image just under the element's top-level object
 * group, preserving stacking. Because the probe renders in FULL context, all
 * ancestor transforms and the pattern's world orientation are reproduced with
 * no manual coordinate math.
 */
async function rasterizePatternFills(
  out: ExportSvg,
  dpi: number,
): Promise<void> {
  const root = out.svg.firstElementChild; // the content <g>
  if (root === null) return;

  const targets = Array.from(
    out.svg.querySelectorAll<SVGElement>('[fill^="url("]'),
  );
  if (targets.length === 0) return;

  // Tag targets so each can be found inside a pristine clone taken up front.
  targets.forEach((el, i) => el.setAttribute("data-pat-fill", String(i)));
  const pristine = out.svg.cloneNode(true) as SVGSVGElement;
  const [vx = 0, vy = 0] = (out.svg.getAttribute("viewBox") ?? "")
    .split(/\s+/)
    .map(Number);

  for (let i = 0; i < targets.length; i++) {
    const probe = pristine.cloneNode(true) as SVGSVGElement;
    const keep = probe.querySelector(`[data-pat-fill="${i}"]`);
    if (keep === null) continue;
    keep.setAttribute("stroke", "none"); // the raster carries the fill only
    for (const el of probe.querySelectorAll<SVGElement>(DRAWABLE_SELECTOR)) {
      if (el !== keep && el.closest("defs") === null) {
        el.style.display = "none";
      }
    }
    const raster = await rasterize(probe, out, dpi);

    const target = targets[i]!;
    target.setAttribute("fill", "none"); // drop the pattern; keep the stroke
    target.removeAttribute("data-pat-fill");
    const image = svgElement("image", {
      x:                   vx,
      y:                   vy,
      width:               out.width,
      height:              out.height,
      preserveAspectRatio: "none",
      href:                raster.toDataURL("image/png"),
    });
    root.insertBefore(image, topLevelAncestor(target, root));
  }
}

/**
 * True when the diagram uses at least one PATTERN fill. Pattern fills render as
 * `fill="url(#fdg-pat-N)"` references; browsers RASTERIZE those when printing
 * to PDF, so the PDF flow asks the user for the rasterization DPI (and bakes
 * the tiles at it) only when this returns true. Lives here so the detection
 * logic sits next to the export that needs it.
 */
export function diagramHasPatternFills(sceneGroup: SVGGElement): boolean {
  return sceneGroup.querySelector('[fill^="url("]') !== null;
}

/**
 * "Export PDF" via the browser print dialog: opens a print-only window with the
 * standalone SVG, `@page` sized to the diagram (1 scene unit = 1 pt) and no
 * margins, then calls `print()` so the user can "Save as PDF". Vector and
 * dependency-free. When `patternDpi` is non-null, pattern fills are first baked
 * into placed raster images at that DPI (see `rasterizePatternFills`) so they
 * export at a controlled resolution while the rest stays vector; pass null to
 * skip (e.g. a diagram with no pattern fills). Returns false when the diagram
 * is empty. (A blocked popup is treated as handled — no exception.)
 *
 * The blank window is opened SYNCHRONOUSLY (before the async tile
 * rasterization) so it inherits the caller's user activation, unblocked.
 */
export async function exportPdf(
  sceneGroup: SVGGElement,
  patternDpi: number | null,
): Promise<boolean> {
  const out = buildExportSvg(sceneGroup, { includeText: true });
  if (out === null) return false;
  const win = window.open("", "_blank");
  if (win === null) return true; // popup blocked — nothing more we can do
  if (patternDpi !== null) {
    await rasterizePatternFills(out, patternDpi);
  }
  win.document.open();
  win.document.write(printHtml(serialize(out.svg), out.width, out.height));
  win.document.close();
  return true;
}

function printHtml(svg: string, width: number, height: number): string {
  // width/height are scene units = points; declare the page at that size so the
  // printed PDF is cropped exactly to the diagram. The page prints ITSELF on
  // its own load event (reliable for a written document; a parent-side
  // `win.onload` can miss because load may fire before the handler attaches).
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>FeynDrawGram diagram</title>
<style>
  @page { size: ${width}pt ${height}pt; margin: 0; }
  html, body { margin: 0; padding: 0; }
  svg { display: block; width: ${width}pt; height: ${height}pt; }
</style>
</head>
<body>${svg}
<script>
window.addEventListener("load", function () {
  window.focus();
  window.print();
});
<\/script>
</body>
</html>`;
}

/**
 * Downloads the diagram in the FeynDrawGram LaTeX command format
 * (ui/tex-export.ts builds the source; this is just plumbing). Returns false
 * when there is nothing to export.
 */
export function exportTex(scene: Scene): boolean {
  const tex = buildTexExport(scene.listObjects());
  if (tex === null) return false;
  downloadBlob(
    "diagram.tex",
    new Blob([tex], { type: "text/plain;charset=utf-8" }),
  );
  return true;
}

/** Downloads the scene model as a JSON project file (valid even when empty). */
export function exportJson(scene: Scene): void {
  // The PROJECT file is the clean source model, with no derived data: MathJax
  // labels keep only their `content`; the rendered SVG lives in the `.tfdg`
  // Typst export (exportTfdg), not here.
  downloadBlob("diagram.json", documentJson(scene.listObjects()));
}

/** The document format around a list of objects. `version` is MAJOR.MINOR as a
 *  float (core/version.ts): the loader and external consumers (e.g. Typst)
 *  compare it numerically. */
function documentJson(objects: readonly object[]): Blob {
  const doc = { format: "feyndrawgram", version: APP_VERSION, objects };
  return new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
}

/**
 * "Export Typst": downloads the diagram as a `.tfdg` file, the SAME JSON as
 * the project save, but with each mathJax label's rendered SVG attached
 * (`renderedSvg`, colour baked in), so `#feyndrawgram(json("diagram.tfdg"))`
 * imports the label at true size without pulling in MathJax. The SVG is derived
 * at export time and deliberately kept OUT of the project `.json` (which stays
 * the pure source model). The Typst package reads `renderedSvg` when present
 * and falls back to the source otherwise. Returns false when there is nothing
 * to export (empty diagram).
 */
export function exportTfdg(scene: Scene): boolean {
  const objects = scene.listObjects();
  if (objects.length === 0) return false;
  downloadBlob("diagram.tfdg", documentJson(objects.map(withRenderedSvg)));
  return true;
}

/**
 * For a `mathJax`-preview Text, attaches a `renderedSvg` COPY of the produced
 * SVG (colour baked in) so Typst can import exactly that without pulling in
 * MathJax. The source `content` is still kept verbatim; `renderedSvg` is a
 * derived EXTRA field that the engine ignores on load and that only the `.tfdg`
 * Typst export carries. Non-text / source-code objects pass through unchanged,
 * as does a text whose SVG can't be produced (MathJax not ready).
 */
function withRenderedSvg(
  o: SceneObject,
): SceneObject | (Text & { renderedSvg: string }) {
  if (o.type !== "text" || o.mode !== "mathJax") return o;
  const renderedSvg = typesetToMarkup(
    labelToTex(o.content),
    o.fontSize ?? DEFAULT_FONT_SIZE,
    o.color ?? BLACK,
  );
  return renderedSvg === null ? o : { ...o, renderedSvg };
}
