/* =============================================================================
 * core/color.ts — RGBA color value type + parse/format helpers
 * -----------------------------------------------------------------------------
 * Colors are RGBA from the start. Alpha is optional at construction and
 * defaults to 1 (fully opaque). Channels r,g,b are integers 0..255; a is 0..1.
 *
 * Accepted input syntaxes when parsing:
 *   #rgb          #abc
 *   #rgba         #abcf
 *   #rrggbb       #aabbcc
 *   #rrggbbaa     #aabbccff
 *   rgb(r,g,b)
 *   rgba(r,g,b,a)
 * ========================================================================== */

/** An RGBA color. Channels r,g,b are 0..255 integers; a is 0..1. */
export interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Clamps a number into [min, max]. */
function clamp(n: number, min: number, max: number): number {
  return n < min ? min : n > max ? max : n;
}

/**
 * Builds a Color from channels. Alpha defaults to 1 when omitted.
 * Values are clamped to their valid ranges.
 */
export function rgba(r: number, g: number, b: number, a = 1): Color {
  return {
    r: clamp(Math.round(r), 0, 255),
    g: clamp(Math.round(g), 0, 255),
    b: clamp(Math.round(b), 0, 255),
    a: clamp(a, 0, 1),
  };
}

/** True if two colors are channel-for-channel equal. */
export function colorsEqual(x: Color, y: Color): boolean {
  return x.r === y.r && x.g === y.g && x.b === y.b && x.a === y.a;
}

/** Expands a single hex digit ("a") to a byte value (0xaa). */
function hexNibble(ch: string): number {
  return parseInt(ch + ch, 16);
}

/**
 * Parses a CSS-like color string into a Color, or returns null if the syntax
 * is not recognized. Alpha defaults to 1 when the input has no alpha channel.
 */
export function parseColor(input: string): Color | null {
  const s = input.trim().toLowerCase();

  if (s.startsWith("#")) {
    const hex = s.slice(1);
    switch (hex.length) {
      case 3:
        return rgba(hexNibble(hex[0]), hexNibble(hex[1]), hexNibble(hex[2]));
      case 4:
        return rgba(
          hexNibble(hex[0]),
          hexNibble(hex[1]),
          hexNibble(hex[2]),
          hexNibble(hex[3]) / 255,
        );
      case 6:
        return rgba(
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16),
        );
      case 8:
        return rgba(
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16),
          parseInt(hex.slice(6, 8), 16) / 255,
        );
      default:
        return null;
    }
  }

  const fn = s.match(/^rgba?\(([^)]+)\)$/);
  if (fn) {
    const parts = fn[1].split(",").map((p) => p.trim());
    if (parts.length === 3 || parts.length === 4) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      const a = parts.length === 4 ? Number(parts[3]) : 1;
      if ([r, g, b, a].every((n) => Number.isFinite(n))) {
        return rgba(r, g, b, a);
      }
    }
  }

  return null;
}

/** Two-digit hex for a byte value. */
function byteHex(n: number): string {
  return clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
}

/**
 * Formats a Color as a hex string. Includes the alpha channel (#rrggbbaa)
 * only when alpha is not 1; otherwise returns #rrggbb.
 */
export function toHex(c: Color): string {
  const base = `#${byteHex(c.r)}${byteHex(c.g)}${byteHex(c.b)}`;
  return c.a < 1 ? base + byteHex(c.a * 255) : base;
}

/** Formats a Color as a CSS rgb()/rgba() string. */
export function toCss(c: Color): string {
  return c.a < 1
    ? `rgba(${c.r}, ${c.g}, ${c.b}, ${Number(c.a.toFixed(3))})`
    : `rgb(${c.r}, ${c.g}, ${c.b})`;
}

/**
 * Formats a Color as an explicit `rgba(r, g, b, a)` string — always with the
 * alpha channel (unlike `toCss`, which drops it when opaque). Used by the
 * color picker's editable RGBA code field so alpha is always visible.
 */
export function toRgbaString(c: Color): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${Number(c.a.toFixed(3))})`;
}

/* -------------------------------------------------------------------------- */
/* CMYKA (subtractive) — print-style color codes                              */
/* -------------------------------------------------------------------------- */

/**
 * A CMYKA color. c,m,y,k are PERCENTAGES in 0..100 (matching the usual print
 * notation), a is 0..1 (matching rgba). The conversion to/from RGB is the
 * naive device formula — no ICC color management — which is the right level of
 * fidelity for an on-screen diagram editor that exports to TikZ/CeTZ.
 */
export interface Cmyka {
  c: number;
  m: number;
  y: number;
  k: number;
  a: number;
}

/** CMYKA → RGBA (naive device conversion). */
export function cmykaToRgba(v: Cmyka): Color {
  const c = clamp(v.c, 0, 100) / 100;
  const m = clamp(v.m, 0, 100) / 100;
  const y = clamp(v.y, 0, 100) / 100;
  const k = clamp(v.k, 0, 100) / 100;
  return rgba(
    255 * (1 - c) * (1 - k),
    255 * (1 - m) * (1 - k),
    255 * (1 - y) * (1 - k),
    v.a,
  );
}

/** RGBA → CMYKA (naive device conversion). Alpha is carried through. */
export function rgbaToCmyka(col: Color): Cmyka {
  const r = col.r / 255;
  const g = col.g / 255;
  const b = col.b / 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1 - 1e-9) {
    // Pure black: chroma is undefined, report 0% c/m/y.
    return { c: 0, m: 0, y: 0, k: 100, a: col.a };
  }
  const inv = 1 - k;
  return {
    c: ((1 - r - k) / inv) * 100,
    m: ((1 - g - k) / inv) * 100,
    y: ((1 - b - k) / inv) * 100,
    k: k * 100,
    a: col.a,
  };
}

/**
 * Parses a `cmyk(c,m,y,k)` / `cmyka(c,m,y,k,a)` string into a Color, or null
 * if the syntax is unrecognized. c,m,y,k are read as percentages (0..100);
 * alpha defaults to 1.
 */
export function parseCmyka(input: string): Color | null {
  const fn = input.trim().toLowerCase().match(/^cmyka?\(([^)]+)\)$/);
  if (!fn) return null;
  const parts = fn[1].split(",").map((p) => Number(p.trim()));
  if (parts.length !== 4 && parts.length !== 5) return null;
  if (!parts.every((n) => Number.isFinite(n))) return null;
  return cmykaToRgba({
    c: parts[0],
    m: parts[1],
    y: parts[2],
    k: parts[3],
    a: parts.length === 5 ? parts[4] : 1,
  });
}

/** Formats a Color as a `cmyka(c, m, y, k, a)` string (c..k as percentages). */
export function formatCmyka(col: Color): string {
  const v = rgbaToCmyka(col);
  const p = (x: number): number => Number(x.toFixed(1));
  const a = Number(col.a.toFixed(3));
  return `cmyka(${p(v.c)}, ${p(v.m)}, ${p(v.y)}, ${p(v.k)}, ${a})`;
}

/* -------------------------------------------------------------------------- */
/* Discrete palette                                                           */
/* -------------------------------------------------------------------------- */

/**
 * A fixed, perceptually-spread palette of 16 opaque colors offered as quick
 * swatches in the color picker: four neutrals plus twelve hues. Picking a
 * swatch sets RGB and full opacity (the user tunes alpha separately).
 */
export const DISCRETE_PALETTE_16: readonly Color[] = [
  rgba(  0,   0,   0),
  rgba( 85,  85,  85),
  rgba(170, 170, 170),
  rgba(255, 255, 255),
  rgba(229,  57,  53),
  rgba(255, 138,   0),
  rgba(253, 216,  53),
  rgba(124, 179,  66),
  rgba( 67, 160,  71),
  rgba(  0, 172, 193),
  rgba( 30, 136, 229),
  rgba( 57,  73, 171),
  rgba(142,  36, 170),
  rgba(216,  27,  96),
  rgba(141, 110,  99),
  rgba(120, 144, 156),
];
