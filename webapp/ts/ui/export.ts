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
 *   - PNG  : rasterize that SVG to a canvas (text REMOVED — owner spec: the
 *            content is raw Typst/LaTeX source, which shouldn't be baked into a
 *            raster).
 *   - PDF  : print the SVG via the browser (open a print window, `@page`
 *            sized to the diagram, `window.print()`), so the user picks
 *            "Save as PDF". Vector and dependency-free.
 *   - JSON : the scene model (objects) as a project file.
 *
 * Scene units are points (the A4 page is 595×842 = A4 at 72 dpi), so 1 unit =
 * 1 pt — used directly for the PDF page size.
 * ========================================================================== */

import type { Scene } from "../generated/wasm/engine.js";
import { APP_VERSION } from "../core/version.js";
import { mapsToObjects } from "./svg-renderer.js";

const SVG_NS = "http://www.w3.org/2000/svg";
/** Padding (scene units = pt) around the diagram's bounding box in exports. */
const EXPORT_MARGIN = 8;
/** Raster scale for PNG (≈ 216 dpi given 72-dpi scene units). */
const PNG_SCALE = 3;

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
  const bbox = sceneGroup.getBBox();
  if (bbox.width === 0 && bbox.height === 0) return null;

  const x = bbox.x - EXPORT_MARGIN;
  const y = bbox.y - EXPORT_MARGIN;
  const width = bbox.width + 2 * EXPORT_MARGIN;
  const height = bbox.height + 2 * EXPORT_MARGIN;

  const content = sceneGroup.cloneNode(true) as SVGGElement;
  content.removeAttribute("transform"); // drop the viewport pan/zoom
  content.removeAttribute("id");
  for (const el of content.querySelectorAll("[data-hit]")) el.remove();
  if (!opts.includeText) {
    for (const el of content.querySelectorAll("text")) el.remove();
  }
  for (const el of content.querySelectorAll(".fdg-selected, .fdg-highlight")) {
    el.classList.remove("fdg-selected", "fdg-highlight");
  }
  for (const el of content.querySelectorAll("[data-id]")) {
    el.removeAttribute("data-id");
  }

  const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("viewBox", `${x} ${y} ${width} ${height}`);
  // Scene units ARE points (the A4 page is 595×842 pt), so declare the
  // physical size in `pt`. Without a unit suffix SVG consumers read the
  // numbers as px (1/96") and the figure comes out ~25% too small.
  svg.setAttribute("width", `${width}pt`);
  svg.setAttribute("height", `${height}pt`);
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

/** Downloads the diagram as a PNG (text removed). Returns false when empty. */
export async function exportPng(sceneGroup: SVGGElement): Promise<boolean> {
  const out = buildExportSvg(sceneGroup, { includeText: false });
  if (out === null) return false;
  downloadBlob("diagram.png", await rasterize(out, PNG_SCALE));
  return true;
}

async function rasterize(out: ExportSvg, scale: number): Promise<Blob> {
  const url =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(serialize(out.svg));
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to rasterize SVG"));
    img.src = url;
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(out.width * scale));
  canvas.height = Math.max(1, Math.round(out.height * scale));
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("Canvas 2D context unavailable");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas toBlob failed"))),
      "image/png",
    );
  });
}

/**
 * True when the diagram uses at least one PATTERN fill. Pattern fills render as
 * `fill="url(#fdg-pat-N)"` references; browsers RASTERIZE those when printing
 * to PDF, so the caller warns the user (suggesting the fully-vector SVG export)
 * before proceeding. Lives here so the detection logic sits next to the export
 * that needs it.
 */
export function diagramHasPatternFills(sceneGroup: SVGGElement): boolean {
  return sceneGroup.querySelector('[fill^="url("]') !== null;
}

/**
 * "Export PDF" via the browser print dialog: opens a print-only window with the
 * standalone SVG, `@page` sized to the diagram (1 scene unit = 1 pt) and no
 * margins, then calls `print()` so the user can "Save as PDF". Vector,
 * dependency-free. Returns false when empty. (A blocked popup is treated as
 * handled — no exception.)
 */
export function exportPdf(sceneGroup: SVGGElement): boolean {
  const out = buildExportSvg(sceneGroup, { includeText: true });
  if (out === null) return false;
  const win = window.open("", "_blank");
  if (win === null) return true; // popup blocked — nothing more we can do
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

/** Downloads the scene model as a JSON project file (valid even when empty). */
export function exportJson(scene: Scene): void {
  const objects = (Array.from(scene.listObjects()) as unknown[]).map((o) =>
    mapsToObjects(o),
  );
  // `version` is MAJOR.MINOR as a float (core/version.ts) — the loader and
  // external consumers (e.g. Typst) compare it numerically.
  const doc = { format: "feyndrawgram", version: APP_VERSION, objects };
  const blob = new Blob([JSON.stringify(doc, null, 2)], {
    type: "application/json",
  });
  downloadBlob("diagram.json", blob);
}
