/* =============================================================================
 * build/icons.mjs — Icon name -> inline SVG (build-time, from icons/*.svg)
 * -----------------------------------------------------------------------------
 * The hand-drawn icons live in icons/{menubar,tools,preset}/*.svg (Inkscape
 * sources). Rather than hand-copy cleaned markup here, this module READS each
 * SVG at build time and keeps only the SENSIBLE parts: the drawable elements
 * (path/circle/rect/line/g-with-transform), their geometry, and a trimmed
 * `style`. Everything Inkscape-specific is dropped — the <?xml?> header, the
 * <sodipodi:namedview> (which holds the editor grid color #0099e5 and
 * deskcolor #d1d1d1 — NOT real content), <defs>, ids, and every inkscape:* /
 * sodipodi:* attribute. So the SVG files stay the single source of truth: edit
 * in Inkscape, rebuild, done.
 *
 * COLORS are unified and themed via CSS custom properties (see css/tokens.css):
 * the grayscale ink follows the app text tokens (so light/dark just work), and
 * the accents (red/green/blue/lens) map to fixed icon-palette tokens. The
 * mapping (owner spec):
 *   #000000 -> --fdg-color-text         (primary ink)
 *   #7f7f7f -> --fdg-color-text-muted   (secondary ink, the 127 grey)
 *   #bfbfbf -> --fdg-color-border       (faint ink / halos, the 191 grey)
 *   #ffffff -> --fdg-color-surface      (paper / fills)
 *   #bf3f3f / #bf0000 / #ff0000 -> --fdg-ic-red    (all reds unified)
 *   #3fbf3f -> --fdg-ic-green
 *   #3f7fbf -> --fdg-ic-blue            (accent blue, value kept)
 *   #0000ff -> --fdg-ic-info            (info-badge blue, value kept)
 *   #00bfff -> --fdg-ic-lens            (magnifier lens, value + alpha kept)
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = join(__dirname, "..", "icons");
const SUBDIRS = ["menubar", "tools", "preset"];

/* -------------------------------------------------------------------------- */
/* Color mapping (source hex -> CSS custom property)                          */
/* -------------------------------------------------------------------------- */

const COLOR_MAP = {
  "#000000": "var(--fdg-color-text)",
  "#7f7f7f": "var(--fdg-color-text-muted)",
  "#bfbfbf": "var(--fdg-color-border)",
  "#dfdfdf": "var(--fdg-color-surface)",
  "#ffffff": "var(--fdg-ic-white)",
  // all reds collapse to one
  "#bf3f3f": "var(--fdg-ic-dark-red)",
  "#bf0000": "var(--fdg-ic-dark-red)",
  "#ff0000": "var(--fdg-ic-red)",
  // green
  "#3f9f3f": "var(--fdg-ic-green)",
  // blues — kept distinct, just tokenized
  "#3f7fbf": "var(--fdg-ic-blue)",
  "#0000ff": "var(--fdg-ic-info)",
  // magnifier lens (alpha stays on the element as fill-opacity)
  "#00bfff": "var(--fdg-ic-lens)",
};

/** Unknown colors seen during a build — reported so surprises surface. */
const unmapped = new Set();

function mapColor(value) {
  const v = value.trim().toLowerCase();
  if (v === "none") return "none";
  const mapped = COLOR_MAP[v];
  if (mapped) return mapped;
  if (/^#[0-9a-f]{6}$/.test(v)) unmapped.add(v);
  return value;
}

/* -------------------------------------------------------------------------- */
/* Style cleaning                                                             */
/* -------------------------------------------------------------------------- */

/** Style props worth keeping; everything else (paint-order, …) dropped. */
const KEEP_STYLE_PROPS = new Set([
  "fill",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "fill-opacity",
  "stroke-opacity",
]);

function cleanStyle(style) {
  const out = [];
  for (const decl of style.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim();
    let val = decl.slice(i + 1).trim();
    if (!KEEP_STYLE_PROPS.has(prop)) continue;
    // Drop default-valued opacities / dashes (they say nothing).
    if (
      (prop === "fill-opacity" || prop === "stroke-opacity") &&
      parseFloat(val) === 1
    ) {
      continue;
    }
    if (prop === "stroke-dasharray" && val === "none") continue;
    if (prop === "fill" || prop === "stroke") val = mapColor(val);
    out.push(`${prop}:${val}`);
  }
  return out.join(";");
}

/* -------------------------------------------------------------------------- */
/* SVG -> cleaned inner markup                                                */
/* -------------------------------------------------------------------------- */

/** Removes editor cruft: the <?xml?> header, comments, <sodipodi:namedview>
 *  (which holds the editor grid/desk colors — not content), and <defs>. */
function stripCruft(svg) {
  return svg
    .replace(/<\?xml[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<sodipodi:namedview[\s\S]*?<\/sodipodi:namedview>/g, "")
    .replace(/<sodipodi:namedview[\s\S]*?\/>/g, "")
    .replace(/<defs[\s\S]*?<\/defs>/g, "")
    .replace(/<defs[\s\S]*?\/>/g, "");
}

/** The <svg> body (the drawing layer <g> and below). The layer <g> is KEPT (not
 *  unwrapped here) because some icons — the presets — carry their
 *  `transform="translate(…)"` on that very group; scrub() drops it later only
 *  when it turns out to have no attributes. */
function innerContent(svg) {
  const body = svg.match(/<svg\b[^>]*>([\s\S]*)<\/svg>/);
  return body ? body[1] : svg;
}

/** The `viewBox` declared on the source file's <svg> element, imported as-is so
 *  the icon keeps its authored coordinate box (falls back to a 24×24 box if the
 *  attribute is absent — Inkscape always writes one). */
function readViewBox(svg) {
  const m = svg.match(/<svg\b[^>]*\bviewBox="([^"]*)"/);
  return m ? m[1] : "0 0 24 24";
}

/** Removes editor-only attributes and unifies colors, KEEPING structure
 *  (nested <g transform>, element transforms, geometry) intact. */
function scrub(inner) {
  let s = inner.replace(
    /\s+(?:id|inkscape:[\w-]+|sodipodi:[\w-]+|pointer-events)="[^"]*"/g,
    "",
  );
  // Colors live either in a `style` (most icons) or as fill/stroke ATTRIBUTES
  // (some presets) — map both.
  s = s.replace(/style="([^"]*)"/g, (_, st) => `style="${cleanStyle(st)}"`);
  s = s.replace(
    /\b(fill|stroke)="([^"]*)"/g,
    (_, attr, val) => `${attr}="${mapColor(val)}"`,
  );
  // Compact whitespace: collapse runs to one space, drop gaps between tags.
  s = s
    .replace(/\s+/g, " ")
    .replace(/\s*\/>/g, "/>")
    .replace(/>\s+</g, "><")
    .trim();
  // Unwrap the layer <g> when it carries nothing (kept only when it has a
  // transform, e.g. the presets); a transform-bearing group stays.
  s = s.replace(/^<g>([\s\S]*)<\/g>$/, "$1").trim();
  return s;
}

/* -------------------------------------------------------------------------- */
/* Name resolution + cache                                                    */
/* -------------------------------------------------------------------------- */

/** Filename stem -> absolute path, built once by scanning the icon subdirs. */
const fileIndex = (() => {
  const index = {};
  for (const sub of SUBDIRS) {
    const dir = join(ICONS_DIR, sub);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      // Skip dup exports.
      if (!f.endsWith(".svg") || f.includes(" copy")) continue;
      index[basename(f, ".svg")] = join(dir, f);
    }
  }
  return index;
})();

const cache = new Map();

/** The cleaned icon for a name (= the SVG file stem): `{ inner, viewBox }`, or
 *  null if unknown. Cached. The toolbar (config/menu.yaml) and menubar
 *  (ts/core/menus.ts) use the file stems directly, no aliasing needed. */
function iconFor(name) {
  if (cache.has(name)) return cache.get(name);
  const file = fileIndex[name];
  let entry = null;
  if (file) {
    const raw = readFileSync(file, "utf8");
    entry = {
      inner: scrub(innerContent(stripCruft(raw))),
      viewBox: readViewBox(raw),
    };
  }
  cache.set(name, entry);
  return entry;
}

/** Shown when a name resolves to no file — a small themed dot. */
const FALLBACK =
  `<circle fill="var(--fdg-color-text-muted)" cx="12" cy="12" r="3"/>`;

/**
 * Returns a full <svg> string for an icon name (or a fallback dot).
 * @param {string|undefined} name
 * @returns {string}
 */
export function iconSvg(name) {
  const entry = name ? iconFor(name) : null;
  if (unmapped.size > 0) {
    console.warn(`icons: unmapped colors seen: ${[...unmapped].join(", ")}`);
    unmapped.clear();
  }
  const inner = entry ? entry.inner : FALLBACK;
  const box = entry ? entry.viewBox : "0 0 24 24";
  return `<svg viewBox="${box}" aria-hidden="true">${inner}</svg>`;
}

export function hasIcon(name) {
  return Boolean(name && iconFor(name) !== null);
}

/**
 * Every icon as a `name -> full <svg> string` map. The codegen writes this into
 * ts/generated/icons.gen.ts so the RUNTIME (property-panel dropdowns) can show
 * the same themed icons the menubar/toolbar get at build time — the browser
 * can't read the SVG files itself.
 * @returns {Record<string,string>}
 */
export function allIcons() {
  const out = {};
  for (const name of Object.keys(fileIndex).sort()) out[name] = iconSvg(name);
  return out;
}
