/* =============================================================================
 * build/icons.mjs — Icon name -> inline SVG table (build-time)
 * -----------------------------------------------------------------------------
 * The YAML uses abstract icon names (e.g. "save", "wave"). The codegen turns
 * each name into a small inline SVG so the app has no icon-font dependency.
 * Add a new icon by adding an entry here. Unknown names fall back to a dot.
 *
 * Each value is the INNER markup of a 24x24 viewBox SVG using currentColor, so
 * it inherits the surrounding text color and themes automatically.
 * ========================================================================== */

const STROKE =
  'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

/** name -> inner SVG markup */
const ICONS = {
  // --- menu icons ---
  "file-plus": `<path ${STROKE} d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path ${STROKE} d="M14 3v5h5M12 12v6M9 15h6"/>`,
  "folder-open": `<path ${STROKE} d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v1H3z"/><path ${STROKE} d="M3 10h18l-2 8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/>`,
  save: `<path ${STROKE} d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path ${STROKE} d="M8 3v5h7M8 21v-6h8v6"/>`,
  undo: `<path ${STROKE} d="M9 7L4 12l5 5"/><path ${STROKE} d="M4 12h11a5 5 0 0 1 0 10h-1"/>`,
  redo: `<path ${STROKE} d="M15 7l5 5-5 5"/><path ${STROKE} d="M20 12H9a5 5 0 0 0 0 10h1"/>`,
  code: `<path ${STROKE} d="M8 8l-4 4 4 4M16 8l4 4-4 4"/>`,
  image: `<rect ${STROKE} x="3" y="4" width="18" height="16" rx="2"/><circle ${STROKE} cx="9" cy="10" r="2"/><path ${STROKE} d="M21 17l-5-5L5 21"/>`,
  braces: `<path ${STROKE} d="M8 4a2 2 0 0 0-2 2v3a2 2 0 0 1-2 2 2 2 0 0 1 2 2v3a2 2 0 0 0 2 2M16 4a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3a2 2 0 0 1-2 2"/>`,
  printer: `<path ${STROKE} d="M6 9V3h12v6"/><path ${STROKE} d="M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect ${STROKE} x="6" y="14" width="12" height="7"/>`,

  // --- tool icons ---
  cursor: `<path ${STROKE} d="M4 3l7 17 2-7 7-2z"/>`,
  hand: `<path ${STROKE} d="M6 11V6a1.5 1.5 0 0 1 3 0v4M9 10V4.5a1.5 1.5 0 0 1 3 0V10M12 10V5.5a1.5 1.5 0 0 1 3 0V11M15 11V7.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-1.5a5 5 0 0 1-3.6-1.5L4 15a1.5 1.5 0 0 1 2.3-2L8 14.5"/>`,
  node: `<circle ${STROKE} cx="12" cy="12" r="6"/>`,
  line: `<path ${STROKE} d="M4 20L20 4"/>`,
  wave: `<path ${STROKE} d="M3 12c2-4 4 4 6 0s4-4 6 0 4 4 6 0"/>`,
  coil: `<path ${STROKE} d="M4 14a3 3 0 1 1 4 0 3 3 0 1 0 4 0 3 3 0 1 1 4 0 3 3 0 1 0 4 0"/>`,
  blob: `<ellipse fill="currentColor" cx="12" cy="12" rx="8" ry="6"/>`,
  path: `<path ${STROKE} d="M5 19l3-12 7 4 4-7"/>`,
  text: `<path ${STROKE} d="M5 5h14M12 5v14"/>`,
};

const FALLBACK = `<circle fill="currentColor" cx="12" cy="12" r="3"/>`;

/**
 * Returns a full <svg> string for an icon name (or a fallback).
 * @param {string|undefined} name
 * @returns {string}
 */
export function iconSvg(name) {
  const inner = (name && ICONS[name]) || FALLBACK;
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
}

export function hasIcon(name) {
  return Boolean(name && ICONS[name]);
}
