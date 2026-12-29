/* =============================================================================
 * ui/mathjax.ts — Thin wrapper around the vendored MathJax (TeX → SVG)
 * -----------------------------------------------------------------------------
 * MathJax is loaded from `vendor/mathjax/tex-svg.js` (see index.template.html),
 * configured there with `svg.fontCache = "none"` so every produced <svg> is
 * SELF-CONTAINED (glyphs are inline <path>s, no shared <defs>/ids). That is
 * what lets us clone a rendered label into a standalone export SVG without the
 * references breaking.
 *
 * This module never touches the DOM of the page: it only calls MathJax's
 * `tex2svg` and hands back a ready-to-embed <svg> plus its size in points. The
 * renderer (render/text.ts) places it in the scene; the caller decides colour
 * and alignment. MathJax starts up on its own and loads fonts and TeX extensions
 * the first time a label needs them. Until they arrive `typesetToSvg` returns
 * null and the caller falls back to raw text; `onMathjaxUpdate` lets the app
 * repaint when the missing piece is there.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { toCss } from "../core/color.js";
import type { Color } from "../generated/wasm/engine.js";
import { paintAttributes, setAttributes } from "./svg.js";

/** The slice of the MathJax global we use. */
interface MathJaxApi {
  tex2svg(tex: string, options?: { display?: boolean }): Element;
}

/** MathJax internal drawing unit: 1000 units == 1 em (== the font size). */
const MJX_UNITS_PER_EM = 1000;

function api(): MathJaxApi | null {
  const mj = (globalThis as { MathJax?: Partial<MathJaxApi> }).MathJax;
  return mj != null && typeof mj.tex2svg === "function"
    ? (mj as MathJaxApi)
    : null;
}

/** Called whenever labels that fell back to raw text may now typeset. */
let notifyUpdate: () => void = () => {};

/**
 * Registers `cb` to run once MathJax has started up (immediately if it already
 * has), and again each time a font or TeX extension it had to fetch arrives.
 * The vendored script loads independently of the app module, so we can't assume
 * an ordering: until it has executed, poll briefly.
 */
export function onMathjaxUpdate(cb: () => void): void {
  notifyUpdate = cb;
  if (api() !== null) {
    cb();
    return;
  }
  let tries = 0;
  const timer = globalThis.setInterval(() => {
    if (api() !== null) {
      globalThis.clearInterval(timer);
      cb();
    } else if (++tries > 100) {
      globalThis.clearInterval(timer);
    }
  }, 100);
}

/** The files the labels of the current paint are waiting for. */
let pendingLoads: Promise<unknown>[] = [];

/**
 * MathJax interrupts a synchronous conversion that needs a file not loaded yet
 * by throwing an error whose `retry` promise settles once the file is there.
 * The waits of one paint are collected into a single update. Any other error,
 * or a failed fetch, is final: the label stays raw text.
 */
function updateWhenLoaded(error: unknown): void {
  const retry = (error as { retry?: Promise<unknown> } | null)?.retry;
  if (retry === undefined) return;
  if (pendingLoads.push(retry) > 1) return;
  queueMicrotask(() => {
    const loads = pendingLoads;
    pendingLoads = [];
    void Promise.allSettled(loads).then((results) => {
      if (results.some((r) => r.status === "fulfilled")) notifyUpdate();
    });
  });
}

/** A typeset label: a standalone <svg> plus its box size in scene units (=
 *  points). */
export interface TypesetSvg {
  svg: SVGSVGElement;
  width: number;
  height: number;
}

/**
 * Renders TeX/LaTeX `source` to a standalone <svg> sized so that one em equals
 * `fontSizePt` points, tinted `color` (MathJax glyphs paint with
 * `currentColor`; the opacity is inherited from the <svg>). Returns null when MathJax is not ready yet, is still loading
 * a file this label needs, or the source fails to typeset — the caller then
 * falls back to showing the raw source.
 */
export function typesetToSvg(
  source: string,
  fontSizePt: number,
  color: Color,
): TypesetSvg | null {
  const mj = api();
  if (mj === null) return null;

  let container: Element;
  try {
    container = mj.tex2svg(source, { display: false });
  } catch (error) {
    updateWhenLoaded(error);
    return null;
  }
  // Invalid TeX does not throw: it comes back as a boxed error message.
  if (container.querySelector("[data-mjx-error]") !== null) return null;
  const rendered = container.querySelector("svg");
  if (rendered === null) return null;

  const viewBox = rendered.getAttribute("viewBox");
  if (viewBox === null) return null;
  const parts = viewBox.split(/\s+/).map(Number);
  const vbWidth = parts[2] ?? 0;
  const vbHeight = parts[3] ?? 0;
  if (vbWidth <= 0 || vbHeight <= 0) return null;

  const scale = fontSizePt / MJX_UNITS_PER_EM;
  const width = vbWidth * scale;
  const height = vbHeight * scale;

  const svg = rendered.cloneNode(true) as SVGSVGElement;
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  // The style holds an ex-based `vertical-align` meant for inline HTML flow; it
  // is meaningless (and unwanted) once the <svg> is positioned absolutely in
  // the scene, so drop it and drive the colour explicitly.
  svg.removeAttribute("style");
  setAttributes(svg, paintAttributes("fill", color));
  setAttributes(svg, paintAttributes("stroke", color));
  svg.style.color = toCss({ ...color, a: 1 });
  return { svg, width, height };
}

/**
 * Serializes a typeset label to standalone SVG markup with the colour BAKED IN
 * (every `currentColor` replaced by the label's color), so consumers that don't
 * resolve CSS `currentColor` — the Typst package — get the right colour.
 * Returns null when MathJax is not ready or the source fails to typeset. Used
 * to embed a copy of the rendered SVG in the `.tfdg` export.
 */
export function typesetToMarkup(
  tex: string,
  fontSizePt: number,
  color: Color,
): string | null {
  const rendered = typesetToSvg(tex, fontSizePt, color);
  return rendered === null ? null : bakeMarkup(rendered.svg);
}

/** Strips the inline style and serializes with `currentColor` replaced. */
function bakeMarkup(svg: SVGSVGElement): string {
  const out = svg.cloneNode(true) as SVGSVGElement;
  out.removeAttribute("style");
  return new XMLSerializer()
    .serializeToString(out)
    .replaceAll("currentColor", svg.style.color);
}

/** A stretch of a label: ordinary text, or the math between two `$` (without
 *  the `$`). */
export interface LabelRun {
  math: boolean;
  source: string;
}

/**
 * Splits a `mathJax`-mode label into its text and `$…$` math runs. A
 * lone/unclosed `$` and what follows it are plain text.
 */
export function splitLabel(content: string): LabelRun[] {
  const runs: LabelRun[] = [];
  let i = 0;
  while (i < content.length) {
    const open = content.indexOf("$", i);
    const close = open === -1 ? -1 : content.indexOf("$", open + 1);
    if (close === -1) {
      runs.push({ math: false, source: content.slice(i) });
      break;
    }
    if (open > i) runs.push({ math: false, source: content.slice(i, open) });
    runs.push({ math: true, source: content.slice(open + 1, close) });
    i = close + 1;
  }
  return runs;
}

/**
 * Turns a label into a MathJax TeX string for `mathJax`-preview mode: math is
 * passed VERBATIM, ordinary text is upright, wrapped in `\text{…}`. So
 * `mass $m$ of X` → `\text{mass }m\text{ of X}`.
 */
export function labelToTex(content: string): string {
  return splitLabel(content)
    .map((run) => (run.math ? run.source : textRun(run.source)))
    .join("");
}

/** Wraps a plain-text run as `\text{…}`, escaping the TeX-special characters
 *  that would otherwise break it. A stray backslash is left as-is: MathJax then
 *  fails the parse and the caller falls back to raw text (acceptable). */
function textRun(s: string): string {
  const escaped = s.replace(/[#$%&_{}]/g, (c) => "\\" + c);
  return `\\text{${escaped}}`;
}
