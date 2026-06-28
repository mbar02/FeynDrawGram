/* =============================================================================
 * ui/view-state.ts — Editor view state (zoom, pan, grid, snap)
 * -----------------------------------------------------------------------------
 * View state is everything that affects HOW the scene is shown and edited, but
 * is NOT part of the scene document: zoom level, pan offset, grid settings,
 * snap settings. It MUST NOT travel inside the exported JSON / LaTeX / SVG —
 * it lives in the editor.
 *
 * State is held in TypeScript (not in the WASM engine), persisted to
 * localStorage so the user's editing preferences survive across reloads, and
 * exposed through a tiny subscribe/notify API. Every consumer (renderer,
 * viewport controller, snap engine, view-options panel) reads via `get()` and
 * reacts via `subscribe()`.
 *
 * Snap is split into TWO axes that combine freely:
 *   - GRID snap is an enum (`gridSnap`): 'none' | 'fine' | 'coarse' — only one
 *     active at a time because the two grid families are mutually exclusive
 *     targets;
 *   - OBJECT snap is a set of independent flags (`objectSnap`): each kind of
 *     scene-derived target can be toggled on its own. The user can have BOTH
 *     a grid snap AND object snaps active simultaneously.
 *
 * The snap radius is a FIXED constant (`SNAP_RADIUS_PX`, in SCREEN pixels,
 * defined in ui/snap/engine.ts — no longer user-configurable). The snap engine
 * converts it to scene units once per call by dividing by zoom, so the snap
 * "feel" is constant across zoom levels — and zooming in to snap more precisely
 * just works.
 * ========================================================================== */

import type { Point } from "../core/geometry.js";

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

/** Which grid family acts as a snap target (only one at a time). */
export type GridSnapMode = "none" | "fine" | "coarse";

/** Named paper sizes for the page preview. "custom" carries no fixed size —
 *  the user sets pageWidth / pageHeight directly. */
export type PagePreset = "a4" | "a3" | "uslegal" | "custom";

/** Fixed dimensions, in POINTS, for the named (non-custom) page presets. */
export const PAGE_PRESETS: Record<
  Exclude<PagePreset, "custom">,
  { w: number; h: number }
> = {
  a4:      { w: 595, h: 842 },  // 210 × 297 mm @ 72 dpi
  a3:      { w: 842, h: 1191 }, // 297 × 420 mm @ 72 dpi
  uslegal: { w: 612, h: 1008 }, // 8.5 × 14 in @ 72 dpi
};

/**
 * Independent toggles for scene-derived snap targets. Each flag enables a
 * specific category of target contributed by scene objects. Categories listed
 * here MUST match the dispatch in snap-targets.ts.
 */
export interface ObjectSnapFlags {
  /** Center point of every Node. */
  nodeCenters: boolean;
  /** The OUTLINE (border only) of every Node — the drawn silhouette as a 1-D
   *  target (ellipse perimeter or polygon edges). Lets the cursor snap onto a
   *  node's edge, not just its center. */
  nodeBorders: boolean;
  /** Start and end points of every Edge. */
  edgeEndpoints: boolean;
  /** Midpoint of the chord (straight line from start to end), for every Edge.
   *  Wrong for arcs geometrically, but useful as a quick anchor. */
  edgeMidpoints: boolean;
  /** Center of the SUPPORTING CIRCLE of each arc edge — the point the arc
   *  curves around. ONLY for edges with Curvature::Arc and non-zero
   *  sagitta. Does NOT apply to straight edges or Bezier. Independent
   *  from edgeMidpoints (which is the chord midpoint): you can have both
   *  on at the same time, they're two different snap targets. */
  arcCenters: boolean;
  /** Sampled points along the actual edge curve. Deferred — placeholder. */
  edgePointsOnCurve: boolean;
  /** Center of every inline marker. */
  markerCenters: boolean;
  /**
   * Tangent lines of Bezier edges. When enabled, EVERY Bezier edge in the
   * scene contributes its start- and end-tangent lines (plus their
   * perpendiculars at the small threshold). Snap is positional (point on the
   * line, perpendicular projection) — there is no separate angular engine.
   */
  bezierTangentHandles: boolean;
}

/**
 * Patch shape accepted by `ViewState.update`. Mirrors `ViewStateData` but
 * keeps `objectSnap` and `pan` as their OWN partials so callers can update
 * a single sub-field. Top-level fields stay optional (Partial-like).
 */
export type ViewStatePatch = {
  [K in keyof ViewStateData]?: K extends "objectSnap"
    ? Partial<ObjectSnapFlags>
    : K extends "pan"
      ? Partial<Point>
      : ViewStateData[K];
};

/** Snapshot of the whole view state. Read-only by convention. */
export interface ViewStateData {
  /** Zoom factor. 1 = no zoom. Clamped to [ZOOM_MIN, ZOOM_MAX] by setters. */
  zoom: number;
  /** Pan offset, in scene-space units, applied to the scene group transform. */
  pan: Point;
  /** Whether the grid is drawn on the canvas (independent from snap). */
  gridVisible: boolean;
  /** Whether the page outline is drawn on the canvas (background only). */
  pagePreview: boolean;
  /** Current paper-size preset for the page preview. */
  pagePreset: PagePreset;
  /** Page width in POINTS. Matches PAGE_PRESETS for a named preset; set by the
   *  user when the preset is "custom". */
  pageWidth: number;
  /** Page height in POINTS (see pageWidth). */
  pageHeight: number;
  /** Fine grid step, in scene units. FIXED at 11.9 (≈ 1/6 inch at 72 dpi). */
  gridFineStep: number;
  /** Coarse grid step, in scene units. FIXED at 59.5 (= 5 × fine step). */
  gridCoarseStep: number;
  /** Which grid family is used as a snap target. */
  gridSnap: GridSnapMode;
  /** Per-category flags for object-derived snap targets. */
  objectSnap: ObjectSnapFlags;
}
// NOTE: the snap radius is no longer user-configurable — it's a fixed constant
// (`SNAP_RADIUS_PX` in ui/snap/engine.ts), so it left ViewState entirely.

/* -------------------------------------------------------------------------- */
/* Defaults and limits                                                        */
/* -------------------------------------------------------------------------- */

/** Minimum allowed zoom factor. Below this, dezooming is capped. */
export const ZOOM_MIN = 0.05;
/** Maximum allowed zoom factor. Above this, zooming is capped. */
export const ZOOM_MAX = 20;

/** localStorage key for persisted view state, scoped by app version. NOTE:
 *  bump this only on a real release — persisted flags from an old session
 *  mask new DEFAULTS until then (pre-release, the owner just clears the
 *  browser's app data instead). */
const STORAGE_KEY = "fdg.viewState.v2.0.0";

/** Default page size (A4), in points. The live size lives in ViewState
 *  (pageWidth / pageHeight); these are the initial values. */
export const PAGE_WIDTH = PAGE_PRESETS.a4.w;
/** Default page height (A4), in points (see PAGE_WIDTH). */
export const PAGE_HEIGHT = PAGE_PRESETS.a4.h;

/** Initial state used on first load (or when stored state is unreadable). */
const DEFAULTS: ViewStateData = {
  zoom: 1,
  pan: { x: 0, y: 0 },
  gridVisible: true,
  pagePreview: true,
  pagePreset: "a4",
  pageWidth: PAGE_PRESETS.a4.w,
  pageHeight: PAGE_PRESETS.a4.h,
  // Grid steps are FIXED. The 11.9 / 59.5 pair (= 1/6 inch and 5/6 inch
  // at 72 dpi) gives a clean 5:1 ratio that lines up with multiples of
  // pt and keeps the visible spacing comfortable on a typical viewport.
  gridFineStep: 11.9,
  gridCoarseStep: 59.5,
  gridSnap: "fine",
  objectSnap: {
    nodeCenters: true,
    nodeBorders: true,
    edgeEndpoints: true,
    edgeMidpoints: true,
    arcCenters: true,
    // ON by default: this is what lets edges contribute as 1-D targets,
    // which is what makes "edge × edge intersection" snap possible at all.
    // Without it, the snap engine only sees 0-D from edges and the
    // intersection branch can never fire on a pair of edges.
    edgePointsOnCurve: true,
    markerCenters: true,
    bezierTangentHandles: false,
  },
};

/* -------------------------------------------------------------------------- */
/* Store                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The view state store. Single instance per editor.
 *
 * Reads: `get()` returns the current snapshot (do not mutate — treat as
 * read-only). Writes: `update(partial)` merges a partial patch (shallow merge,
 * with `objectSnap` and `pan` merged one level deeper so callers can update
 * one field at a time). Every update notifies all subscribers AND persists to
 * localStorage.
 *
 * Persistence: the WHOLE state is serialized on every update. If the stored
 * blob is missing or malformed at boot, defaults are used and the bad blob is
 * overwritten on the next update.
 */
export class ViewState {
  private state: ViewStateData;
  private readonly listeners = new Set<(s: ViewStateData) => void>();

  constructor() {
    this.state = loadFromStorage() ?? DEFAULTS;
  }

  /** Current state snapshot. Treat the returned object as immutable. */
  get(): ViewStateData {
    return this.state;
  }

  /**
   * Merges a partial update into the state and notifies subscribers.
   * `objectSnap` and `pan`, when present, are merged one level deeper so the
   * caller can write a single sub-field without re-specifying the whole
   * struct. The type reflects this: those two fields are typed as their
   * OWN partials inside the patch (so `{ objectSnap: { nodeCenters: true } }`
   * type-checks). `zoom`, if present, is clamped to [ZOOM_MIN, ZOOM_MAX].
   */
  update(patch: ViewStatePatch): void {
    const next: ViewStateData = {
      ...this.state,
      ...patch,
      pan: patch.pan ? { ...this.state.pan, ...patch.pan } : this.state.pan,
      objectSnap: patch.objectSnap
        ? { ...this.state.objectSnap, ...patch.objectSnap }
        : this.state.objectSnap,
    };
    if (patch.zoom !== undefined) {
      next.zoom = clamp(patch.zoom, ZOOM_MIN, ZOOM_MAX);
    }
    this.state = next;
    saveToStorage(next);
    for (const fn of this.listeners) fn(next);
  }

  /** Subscribes to state changes. Returns an unsubscribe function. */
  subscribe(handler: (s: ViewStateData) => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Reads + validates the persisted state. Returns null on any failure (missing,
 * malformed JSON, missing required keys). The state has a small enough shape
 * that field-by-field validation is straightforward and avoids pulling in a
 * schema validator.
 */
function loadFromStorage(): ViewStateData | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isViewStateData(parsed)) return null;
    // Merge over DEFAULTS so fields added in a later version (e.g. a new
    // objectSnap flag like `nodeBorders`) are filled from the default instead
    // of being left undefined. This keeps an older persisted blob valid AND
    // forward-compatible without bumping the storage key on every addition.
    // The page-size fields are validated leniently (a blob saved before they
    // existed simply lacks them) and sanitized here, so they always end up as
    // sensible values without a STORAGE_KEY bump that would reset every pref.
    const o = parsed as unknown as Record<string, unknown>;
    const preset: PagePreset =
      o.pagePreset === "a4" ||
      o.pagePreset === "a3" ||
      o.pagePreset === "uslegal" ||
      o.pagePreset === "custom"
        ? o.pagePreset
        : DEFAULTS.pagePreset;
    const posNumber = (v: unknown, fallback: number): number =>
      typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;
    return {
      ...DEFAULTS,
      ...parsed,
      pan: { ...DEFAULTS.pan, ...parsed.pan },
      objectSnap: { ...DEFAULTS.objectSnap, ...parsed.objectSnap },
      pagePreset: preset,
      pageWidth: posNumber(o.pageWidth, DEFAULTS.pageWidth),
      pageHeight: posNumber(o.pageHeight, DEFAULTS.pageHeight),
    };
  } catch {
    return null;
  }
}

function saveToStorage(state: ViewStateData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Quota exceeded or storage disabled (private mode in some browsers).
    // Persistence is a "nice to have"; silently fall through.
  }
}

/**
 * Type guard for the persisted blob. Conservative: every required field must
 * be present with the right primitive type. Anything else falls back to
 * defaults so a stale or corrupted entry can't crash the editor.
 */
function isViewStateData(v: unknown): v is ViewStateData {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  if (typeof o.zoom !== "number") return false;
  if (!o.pan || typeof o.pan !== "object") return false;
  const pan = o.pan as Record<string, unknown>;
  if (typeof pan.x !== "number" || typeof pan.y !== "number") return false;
  if (typeof o.gridVisible !== "boolean") return false;
  if (typeof o.pagePreview !== "boolean") return false;
  if (typeof o.gridFineStep !== "number") return false;
  if (typeof o.gridCoarseStep !== "number") return false;
  if (
    o.gridSnap !== "none" &&
    o.gridSnap !== "fine" &&
    o.gridSnap !== "coarse"
  ) {
    return false;
  }
  if (!o.objectSnap || typeof o.objectSnap !== "object") return false;
  const os = o.objectSnap as Record<string, unknown>;
  const flagKeys: (keyof ObjectSnapFlags)[] = [
    "nodeCenters",
    "nodeBorders",
    "edgeEndpoints",
    "edgeMidpoints",
    "arcCenters",
    "edgePointsOnCurve",
    "markerCenters",
    "bezierTangentHandles",
  ];
  for (const k of flagKeys) {
    if (typeof os[k] !== "boolean") return false;
  }
  return true;
}
