/* =============================================================================
 * ui/tools/select-tool.ts — Click and rubber-band selection
 * -----------------------------------------------------------------------------
 * Four interactions, distinguished by what the pointer-down lands on and
 * whether the user drags:
 *
 *   - Plain click on an object → select just that one.
 *   - Shift-click on an object → toggle it in the current selection.
 *   - Drag on a selected object (not on a handle) → MOVE all selected objects
 *     by the same delta. If multiple objects are selected and the user
 *     clicks one of them without dragging, the selection collapses to that
 *     one (deferred — the collapse only happens at pointer-up if no move
 *     occurred).
 *   - Click on empty canvas → start a RUBBER-BAND drag. The rect grows with
 *     the cursor, with VERTICAL direction-sensitive semantics:
 *       drag DOWNWARD (cursor.y > anchor.y) : CONTAIN — only objects whose
 *                       bounding box is FULLY inside the rect;
 *       drag UPWARD   (cursor.y < anchor.y) : INTERSECT — objects whose
 *                       bounding box the rect merely TOUCHES (≥ 1 point).
 *     Visually: solid border for contain, dashed border for intersect, so
 *     the user can tell which mode is active before releasing. Shift held
 *     TOGGLES the boxed objects against the current selection (already-selected
 *     ones get deselected, unselected ones get selected) instead of replacing.
 *     If pointer-down on empty canvas does NOT drag (mouse-up at the same
 *     spot), the rubber-band collapses to a zero-area rect and selects
 *     nothing — effectively a "click-on-background clears selection" UX
 *     (preserved from the pre-rubber-band tool).
 *
 * Selection state lives on the WASM Scene; this tool only mutates it. The
 * PropertyPanel and the SvgRenderer (for the half-opacity highlight) both
 * react to the resulting state change on their own via the selection
 * model's onSelectionChange stream.
 *
 * Snap interaction: the points CanvasInput hands us are ALREADY snapped.
 * That's fine for click selection, but the rubber-band rect must NOT
 * snap — otherwise the corners would jump around between snap targets
 * and the user couldn't draw a meaningful rectangle. So when a drag
 * starts, we compute corners directly from `ev.clientX/Y` through the
 * scene group's CTM, bypassing snap entirely.
 *
 * Hit-testing uses each object's CIRCUMSCRIBING RECTANGLE (its on-screen
 * bounding box), compared against the selection rect in SCREEN coordinates:
 *   - each `<g data-id>`'s local `getBBox()` is mapped to screen space via
 *     that element's own `getScreenCTM()` (which folds in the object's own
 *     rotation, the scene group's pan+zoom, and the SVG viewBox→viewport
 *     mapping). The four corners are transformed and reduced to an AABB so
 *     rotated nodes get a correct screen-space box;
 *   - the selection rect's corners go through the scene group's
 *     `getScreenCTM()` into the same screen space.
 * Then CONTAIN = "selection AABB encloses object AABB" and INTERSECT =
 * "the two AABBs overlap". Pairing `getBBox()` with `getScreenCTM()` is
 * coordinate-safe regardless of how an element splits its own transform
 * between the two calls — they are defined to compose. This deliberately
 * REPLACES the earlier `checkEnclosure` / `checkIntersection` approach,
 * which was unreliable across browsers and sensitive to the CTM direction.
 *
 * Caveat: INTERSECT tests bounding boxes, not exact path geometry, so a
 * thin diagonal edge can be picked when the selection rect overlaps its
 * (large) bbox without touching the stroke. Acceptable — and intuitive —
 * for a crossing selection; a true per-geometry test can replace it later
 * if needed.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type { Scene, SceneObject } from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import type { WasmSelectionModel } from "../wasm-selection.js";
import type { HandleDragController } from "../handles/drag.js";
import type { HandleOverlay } from "../handles/overlay.js";
import {
  applyResize,
  applyRotate,
  boxCenter,
  boxCorners,
  collectTransformTargets,
  rotatePoint,
  scalePoint,
  selectionVisualBox,
} from "../handles/transform.js";
import { computeSnap } from "../snap/index.js";
import type { SnapContext, SnapStore } from "../snap/index.js";
import { mapsToObjects } from "../svg-renderer.js";
import type { ViewState, ViewStateData } from "../view-state.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Minimum displacement (scene units) before a click becomes a drag. */
const DRAG_THRESHOLD = 2;

/** Below this box extent (scene units) a resize axis is left unscaled. */
const XFORM_EPS = 1e-6;

type EdgeObject = Extract<SceneObject, { type: "edge" }>;

/** Arrow-key nudge step (scene units = pt): 1 pt with no grid snap, else the
 *  active grid snap step. */
function nudgeStep(v: ViewStateData): number {
  switch (v.gridSnap) {
    case "fine":
      return v.gridFineStep;
    case "coarse":
      return v.gridCoarseStep;
    default:
      return 1;
  }
}

/**
 * Snapshot of the position data needed to translate a single scene object.
 * Captured once at drag-start; updates are always "snapshot + delta" to keep
 * the behaviour of the undo engine correct (backward patch captured on first
 * touch inside the gesture).
 */
type ObjMoveSnap =
  | { type: "node"; id: string; center: { x: number; y: number } }
  | {
      type: "edge";
      id: string;
      start: { x: number; y: number };
      end: { x: number; y: number };
    }
  | { type: "text"; id: string; position: { x: number; y: number } };

export class SelectTool implements ToolHandler {
  readonly id = "select" as const;

  /** Active rubber-band gesture, if any. */
  private rubber: {
    /** Anchor point in scene coordinates (pointer-down position, unsnapped). */
    anchor: Point;
    /** Selection that was active when the drag started — used for shift-add. */
    baseSelection: string[];
    /** Shift held at pointer-down (commit will TOGGLE, not replace). */
    shiftHeld: boolean;
    /** Live rect element drawn into the ghost group. */
    rectEl: SVGRectElement;
  } | null = null;

  /** Active drag-to-move gesture, if any. */
  private objMove: {
    /** RAW (unsnapped) scene point at pointer-down: the cursor-delta origin. */
    rawAnchor: Point;
    /** The dragged object's snap ANCHOR at pointer-down (edge start, node
     *  centre, text/path anchor). This is the point fed to the snap engine as
     *  the move proceeds, so the OBJECT — not the click point — snaps. */
    refAnchor: Point;
    /** Position snapshots of every object to move; constant throughout drag. */
    snapshots: ObjMoveSnap[];
    /** True once the pointer passed DRAG_THRESHOLD and beginGesture ran. */
    gestureStarted: boolean;
    /**
     * When the user clicked an object already part of a multi-selection
     * without Shift, we defer the collapse to pointer-up (so dragging still
     * moves the whole group). This field holds the id to collapse to if no
     * drag
     * occurs; null means the selection was already changed immediately.
     */
    pendingSelectSingle: string | null;
  } | null = null;

  /** Active transform-box drag (resize/rotate of a multi-selection), if any. */
  private xform: {
    /** Index of the grabbed corner (0..3, TL/TR/BR/BL). */
    index: number;
    /** The four box corners at drag-start. */
    corners0: Point[];
    /** Box centre at drag-start. */
    center0: Point;
    /** Original snapshots of every transformed object (path → member edges). */
    objs: SceneObject[];
  } | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly selection: WasmSelectionModel,
    /** SVG and scene group for unsnapped client→scene math during a drag. */
    private readonly svg: SVGSVGElement,
    private readonly sceneGroup: SVGGElement,
    /** Ghost layer; the rubber-band lives here, deleted at gesture end. */
    private readonly ghost: SVGGElement,
    /** Handle drag controller; checked before rubber-band on every down. */
    private readonly dragController: HandleDragController,
    /** Per-drag snap context: a whole-object move suppresses the moved objects
     *  so they snap only to the OTHER, fixed objects (+ grid). */
    private readonly snapContext: SnapContext,
    /** Snap store + view state, so a drag can snap the moved object's ANCHOR
     *  (not the click point) and an arrow-key nudge can read the grid step. */
    private readonly snapStore: SnapStore,
    private readonly viewState: ViewState,
    /** Handle overlay — its transform box gives the corner handles, and we
     *  feed it the live frame while a resize/rotate drag is in progress. */
    private readonly overlay: HandleOverlay,
  ) {}

  onPointerDown(p: Point, ev: PointerEvent): void {
    // Plain left button only. Skip non-left buttons AND any Ctrl-held press:
    // on macOS, Control+left-click is a secondary (context-menu) click — it
    // arrives as `button === 0` with `ctrlKey === true` and is followed by a
    // contextmenu/pointercancel instead of a clean pointerup, which otherwise
    // started a rubber-band that never selected and left an inert rectangle
    // stuck on the canvas. (pointercancel is also handled now as a safety net.)
    if (ev.button !== 0 || ev.ctrlKey) return;

    // Handle drags take priority: a click on a handle circle must not start
    // rubber-band selection or change the selection.
    if (this.dragController.tryStartDrag(p, ev)) {
      try { this.svg.setPointerCapture(ev.pointerId); } catch { /* ok */ }
      return;
    }

    // Transform-box corner: start a resize/rotate of the whole selection.
    if (this.tryStartTransform(ev)) {
      try { this.svg.setPointerCapture(ev.pointerId); } catch { /* ok */ }
      return;
    }

    const id = idFromEvent(ev);

    if (id !== null) {
      if (ev.shiftKey) {
        // Shift-toggle: immediate, never starts a drag.
        const current = this.scene.getSelection();
        const next = current.includes(id)
          ? current.filter((x) => x !== id)
          : [...current, id];
        this.selection.select(next);
        return;
      }

      // Non-shift click on an object: prepare for a potential drag-to-move.
      // If this object is already part of a multi-selection, defer the collapse
      // until pointer-up so that dragging still moves the whole group.
      const currentSel = this.scene.getSelection();
      const inMultiSel = currentSel.length > 1 && currentSel.includes(id);
      if (!inMultiSel) {
        this.selection.select([id]);
      }
      const rawAnchor = this.clientToSceneRaw(ev.clientX, ev.clientY);
      this.objMove = {
        rawAnchor,
        refAnchor: this.objectAnchor(id) ?? rawAnchor,
        snapshots: this.captureSnapshots(inMultiSel ? currentSel : [id]),
        gestureStarted: false,
        pendingSelectSingle: inMultiSel ? id : null,
      };
      try { this.svg.setPointerCapture(ev.pointerId); } catch { /* ok */ }
      return;
    }

    // Empty canvas: start a rubber-band. Anchor in UNSNAPPED scene coords.
    const anchor = this.clientToSceneRaw(ev.clientX, ev.clientY);
    const rectEl = this.makeRubberBandRect(anchor);
    this.ghost.appendChild(rectEl);
    try {
      this.svg.setPointerCapture(ev.pointerId);
    } catch {
      // Capture may fail under unusual circumstances (e.g. the pointer is
      // already captured by something else). Continue without it; the drag
      // still works, it just stops at pointer-up over the SVG.
    }
    this.rubber = {
      anchor,
      baseSelection: this.scene.getSelection(),
      shiftHeld: ev.shiftKey,
      rectEl,
    };
  }

  onPointerMove(p: Point, ev: PointerEvent): void {
    if (this.dragController.isDragging()) {
      this.dragController.updateDrag(p, ev);
      return;
    }
    if (this.xform !== null) {
      this.updateTransform(p, ev);
      return;
    }
    if (this.objMove !== null) {
      // The cursor delta is RAW (unsnapped) — snapping happens on the object's
      // anchor below, not on the pointer.
      const raw = this.clientToSceneRaw(ev.clientX, ev.clientY);
      const rdx = raw.x - this.objMove.rawAnchor.x;
      const rdy = raw.y - this.objMove.rawAnchor.y;
      if (
        !this.objMove.gestureStarted &&
        Math.hypot(rdx, rdy) >= DRAG_THRESHOLD
      ) {
        this.scene.beginGesture();
        this.objMove.gestureStarted = true;
        // Moving whole objects: suppress them all from snap (they translate
        // rigidly together), so the block snaps only to FIXED objects + grid.
        this.snapContext.beginDrag(this.objMove.snapshots.map((s) => s.id));
      }
      if (this.objMove.gestureStarted) {
        const d = this.snappedDelta(
          this.objMove.refAnchor,
          rdx,
          rdy,
          ev.altKey,
        );
        this.applyTranslation(this.objMove.snapshots, d.x, d.y);
      }
      return;
    }
    if (this.rubber === null) return;
    const cursor = this.clientToSceneRaw(ev.clientX, ev.clientY);
    this.updateRubberBandRect(this.rubber.rectEl, this.rubber.anchor, cursor);
  }

  onPointerUp(_p: Point, ev: PointerEvent): void {
    if (this.dragController.isDragging()) {
      try { this.svg.releasePointerCapture(ev.pointerId); } catch { /* ok */ }
      this.dragController.commitDrag();
      return;
    }
    if (this.xform !== null) {
      try { this.svg.releasePointerCapture(ev.pointerId); } catch { /* ok */ }
      this.scene.endGesture();
      this.snapContext.clear();
      this.overlay.setActiveFrame(null);
      this.xform = null;
      return;
    }
    if (this.objMove !== null) {
      try { this.svg.releasePointerCapture(ev.pointerId); } catch { /* ok */ }
      if (this.objMove.gestureStarted) {
        this.scene.endGesture();
        this.snapContext.clear();
      } else if (this.objMove.pendingSelectSingle !== null) {
        // No drag happened: apply the deferred collapse now.
        this.selection.select([this.objMove.pendingSelectSingle]);
      }
      this.objMove = null;
      return;
    }
    if (this.rubber === null) return;
    const cursor = this.clientToSceneRaw(ev.clientX, ev.clientY);
    const { anchor, baseSelection, shiftHeld } = this.rubber;

    // Tear down the visual rect first so a thrown exception in selection
    // logic can't leave a ghost rect behind.
    this.rubber.rectEl.remove();
    try {
      this.svg.releasePointerCapture(ev.pointerId);
    } catch {
      // Capture might have already been released — ignore.
    }
    this.rubber = null;

    // Tiny rect: treat as background click. Replaces selection with empty
    // unless shift was held (in which case "toggle nothing" is a no-op and the
    // current selection survives).
    const width = Math.abs(cursor.x - anchor.x);
    const height = Math.abs(cursor.y - anchor.y);
    if (width < DRAG_THRESHOLD && height < DRAG_THRESHOLD) {
      if (!shiftHeld) this.selection.select([]);
      return;
    }

    // Mode by VERTICAL drag direction: downward (cursor.y > anchor.y) →
    // CONTAIN, upward → INTERSECT. Scene y grows downward (SVG convention),
    // and the scene transform is a positive-scale translate, so the sign of
    // the y-delta is the same in scene and screen space.
    const contain = cursor.y > anchor.y;

    // Walk every rendered scene-object group, compare its bounding box
    // against the selection rect in screen space.
    const hits = this.objectsHitBy(anchor, cursor, contain);
    const next = shiftHeld ? toggleSelection(baseSelection, hits) : hits;
    this.selection.select(next);
  }

  /**
   * Arrow keys nudge the whole selection by one step: 1 pt when grid snap is
   * off, otherwise the active grid snap step (fine/coarse). One undo step per
   * press. Returns true when handled so the page doesn't scroll.
   */
  onKey(ev: KeyboardEvent): boolean {
    const step = nudgeStep(this.viewState.get());
    let dx = 0;
    let dy = 0;
    switch (ev.key) {
      case "ArrowLeft":  dx = -step; break;
      case "ArrowRight": dx =  step; break;
      case "ArrowUp":    dy = -step; break;
      case "ArrowDown":  dy =  step; break;
      default:
        return false;
    }
    if (
      this.dragController.isDragging() ||
      this.objMove !== null ||
      this.xform !== null
    ) {
      return false;
    }
    const snaps = this.captureSnapshots(this.scene.getSelection());
    if (snaps.length === 0) return false;
    this.scene.beginGesture();
    this.applyTranslation(snaps, dx, dy);
    this.scene.endGesture();
    return true;
  }

  onDeactivate(): void {
    this.abortGesture();
  }

  /** The pointer gesture was cancelled by the browser/OS (e.g. a macOS
   *  Control+click that fires a contextmenu, or capture lost). Tear down any
   *  in-progress interaction so no inert rubber-band rect is left behind. */
  onPointerCancel(): void {
    this.abortGesture();
  }

  /** Aborts any in-progress handle-drag / move / rubber-band and clears its
   *  transient state (shared by onDeactivate and onPointerCancel). */
  private abortGesture(): void {
    if (this.dragController.isDragging()) {
      this.dragController.cancelDrag();
    }
    if (this.xform !== null) {
      this.scene.endGesture();
      this.snapContext.clear();
      this.overlay.setActiveFrame(null);
      this.xform = null;
    }
    if (this.objMove !== null) {
      if (this.objMove.gestureStarted) {
        this.scene.endGesture();
        this.snapContext.clear();
      }
      this.objMove = null;
    }
    if (this.rubber !== null) {
      this.rubber.rectEl.remove();
      this.rubber = null;
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Internals                                                                */
  /* ------------------------------------------------------------------------ */

  /**
   * Client → scene without going through the snap engine. Required for the
   * rubber-band, whose corners must not snap (else the rectangle would
   * jump between snap targets and become unusable).
   */
  private clientToSceneRaw(clientX: number, clientY: number): Point {
    const ctm = this.sceneGroup.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const pt = this.svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const local = pt.matrixTransform(ctm.inverse());
    return { x: local.x, y: local.y };
  }

  /** Creates the live rubber-band SVG <rect>, anchored at `anchor`. */
  private makeRubberBandRect(anchor: Point): SVGRectElement {
    const r = document.createElementNS(SVG_NS, "rect");
    r.setAttribute("x", String(anchor.x));
    r.setAttribute("y", String(anchor.y));
    r.setAttribute("width", "0");
    r.setAttribute("height", "0");
    r.setAttribute(
      "fill",
      "var(--fdg-color-accent-soft, rgba(76,139,245,0.18))",
    );
    r.setAttribute("stroke", "var(--fdg-color-accent, #2f6fe0)");
    r.setAttribute("stroke-width", "1");
    r.setAttribute("pointer-events", "none");
    return r;
  }

  /**
   * Updates the rubber-band rect to span anchor → cursor, also flipping
   * the stroke style to encode the drag direction (solid = contain, dashed
   * = intersect). The visual cue lets the user see which mode is active
   * BEFORE releasing the pointer — important because the two modes give
   * different results.
   */
  private updateRubberBandRect(
    el: SVGRectElement,
    anchor: Point,
    cursor: Point,
  ): void {
    const x = Math.min(anchor.x, cursor.x);
    const y = Math.min(anchor.y, cursor.y);
    const w = Math.abs(cursor.x - anchor.x);
    const h = Math.abs(cursor.y - anchor.y);
    el.setAttribute("x", String(x));
    el.setAttribute("y", String(y));
    el.setAttribute("width", String(w));
    el.setAttribute("height", String(h));
    // Solid = contain (drag downward), dashed = intersect (drag upward).
    const contain = cursor.y > anchor.y;
    if (contain) {
      el.removeAttribute("stroke-dasharray");
    } else {
      el.setAttribute("stroke-dasharray", "4 3");
    }
  }

  /**
   * Returns the ids of every scene object selected by the rubber-band,
   * comparing each object's screen-space bounding box against the selection
   * rectangle (also in screen space):
   *   - contain  → the selection AABB fully encloses the object AABB;
   *   - intersect → the two AABBs overlap (share ≥ 1 point).
   *
   * `anchor` and `cursor` are the rubber-band corners in SCENE coordinates.
   */
  private objectsHitBy(
    anchor: Point,
    cursor: Point,
    contain: boolean,
  ): string[] {
    const sceneCtm = this.sceneGroup.getScreenCTM();
    if (sceneCtm === null) return [];

    // Selection rect → screen AABB. Four corners cover any (future) rotation
    // of the scene group; today it is a plain scale+translate.
    const sel = this.cornersToScreenAABB(
      [
        { x: anchor.x, y: anchor.y },
        { x: cursor.x, y: anchor.y },
        { x: cursor.x, y: cursor.y },
        { x: anchor.x, y: cursor.y },
      ],
      sceneCtm,
    );

    const ids: string[] = [];
    const groups = this.sceneGroup.querySelectorAll<SVGGraphicsElement>(
      "[data-id]",
    );
    for (const group of groups) {
      const id = group.getAttribute("data-id");
      if (id === null) continue;
      const box = this.screenBBox(group);
      if (box === null) continue;
      const ok = contain ? aabbContains(sel, box) : aabbOverlaps(sel, box);
      if (ok) ids.push(id);
    }
    return ids;
  }

  /**
   * The on-screen axis-aligned bounding box of a rendered element: its local
   * `getBBox()` corners pushed through its own `getScreenCTM()`. Returns null
   * when the element has no geometry or isn't laid out yet (defensive).
   */
  private screenBBox(el: SVGGraphicsElement): AABB | null {
    let bb: DOMRect;
    try {
      bb = el.getBBox();
    } catch {
      return null; // getBBox throws for not-yet-rendered / detached elements.
    }
    const ctm = el.getScreenCTM();
    if (ctm === null) return null;
    return this.cornersToScreenAABB(
      [
        { x: bb.x, y: bb.y },
        { x: bb.x + bb.width, y: bb.y },
        { x: bb.x + bb.width, y: bb.y + bb.height },
        { x: bb.x, y: bb.y + bb.height },
      ],
      ctm,
    );
  }

  /** Maps corner points through a CTM and returns their screen-space AABB. */
  private cornersToScreenAABB(corners: Point[], ctm: DOMMatrix): AABB {
    const sp = this.svg.createSVGPoint();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of corners) {
      sp.x = c.x;
      sp.y = c.y;
      const t = sp.matrixTransform(ctm);
      if (t.x < minX) minX = t.x;
      if (t.y < minY) minY = t.y;
      if (t.x > maxX) maxX = t.x;
      if (t.y > maxY) maxY = t.y;
    }
    return { minX, minY, maxX, maxY };
  }

  /* ---- transform box (multi-selection resize / rotate) ------------------- */

  /**
   * Starts a transform-box drag if the press landed on a corner handle (and
   * more than one object is selected). Captures the box + every target's
   * original geometry; the gesture is committed on pointer-up.
   */
  private tryStartTransform(ev: PointerEvent): boolean {
    const el = (ev.target as Element).closest("[data-xform-corner]");
    if (!el) return false;
    const index = Number(el.getAttribute("data-xform-corner"));
    if (!Number.isInteger(index)) return false;
    const ids = this.scene.getSelection();
    if (ids.length <= 1) return false;
    const box = selectionVisualBox(this.sceneGroup, ids);
    if (!box) return false;
    const objs = collectTransformTargets(this.scene, ids);
    const corners0 = boxCorners(box);
    this.xform = { index, corners0, center0: boxCenter(box), objs };
    this.scene.beginGesture();
    this.snapContext.beginDrag(objs.map((o) => o.id));
    this.overlay.setActiveFrame(corners0);
    return true;
  }

  /**
   * Updates the active transform from the cursor. Default = RESIZE: a UNIFORM
   * scale (sx === sy, so nothing is distorted) so the grabbed corner follows
   * the SNAPPED cursor along the pivot→corner diagonal while the pivot (the
   * opposite corner, or the centre with Shift) stays fixed. Alt = ROTATE
   * around that same pivot, by the RAW (unsnapped) cursor angle.
   */
  private updateTransform(p: Point, ev: PointerEvent): void {
    if (this.xform === null) return;
    const { index, corners0, center0, objs } = this.xform;
    const corner0 = corners0[index]!;
    const pivot = ev.shiftKey ? center0 : corners0[(index + 2) % 4]!;

    if (ev.altKey) {
      const raw = this.clientToSceneRaw(ev.clientX, ev.clientY);
      const a0 = Math.atan2(corner0.y - pivot.y, corner0.x - pivot.x);
      const a1 = Math.atan2(raw.y - pivot.y, raw.x - pivot.x);
      const theta = a1 - a0;
      for (const o of objs) applyRotate(this.scene, o, pivot, theta);
      this.overlay.setActiveFrame(
        corners0.map((c) => rotatePoint(c, pivot, theta)),
      );
      return;
    }

    // Single uniform factor: project the (snapped) cursor onto the diagonal
    // from the pivot to the grabbed corner. s = (v·d) / |d|², so the corner
    // tracks ALONG the diagonal and x/y scale identically.
    const dx = corner0.x - pivot.x;
    const dy = corner0.y - pivot.y;
    const lenSq = dx * dx + dy * dy;
    const s =
      lenSq < XFORM_EPS
        ? 1
        : ((p.x - pivot.x) * dx + (p.y - pivot.y) * dy) / lenSq;
    for (const o of objs) applyResize(this.scene, o, pivot, s, s);
    this.overlay.setActiveFrame(
      corners0.map((c) => scalePoint(c, pivot, s, s)),
    );
  }

  /**
   * Fetches position snapshots for every id in the given list. A Path has no
   * own coordinates, so it contributes the snapshots of its MEMBER EDGES (so
   * dragging a path translates its outline). The `seen` set dedupes an edge
   * that is both selected directly and referenced by a selected path.
   */
  private captureSnapshots(ids: readonly string[]): ObjMoveSnap[] {
    const snaps: ObjMoveSnap[] = [];
    const seen = new Set<string>();
    const pushEdge = (id: string, e: EdgeObject): void => {
      if (seen.has(id)) return;
      seen.add(id);
      snaps.push({
        type: "edge", id,
        start: { x: e.start.x, y: e.start.y },
        end:   { x: e.end.x,   y: e.end.y   },
      });
    };
    for (const id of ids) {
      if (seen.has(id)) continue;
      const raw = this.scene.getObject(id);
      if (raw == null) continue;
      const obj = mapsToObjects(raw) as SceneObject;
      switch (obj.type) {
        case "node":
          seen.add(id);
          snaps.push({
            type: "node",
            id,
            center: { x: obj.center.x, y: obj.center.y },
          });
          break;
        case "edge":
          pushEdge(id, obj);
          break;
        case "text":
          seen.add(id);
          snaps.push({
            type: "text",
            id,
            position: { x: obj.position.x, y: obj.position.y },
          });
          break;
        case "path":
          for (const ref of obj.edges) {
            const er = this.scene.getObject(ref.id);
            if (er == null) continue;
            pushEdge(ref.id, mapsToObjects(er) as EdgeObject);
          }
          break;
      }
    }
    return snaps;
  }

  /**
   * The point of `id` that should snap while it is dragged: the centre of a
   * node, the first endpoint of an edge, the anchor of a text, or a path's
   * first endpoint (its first member edge's start, or end when reversed).
   * null when the id is unknown or empty.
   */
  private objectAnchor(id: string): Point | null {
    const raw = this.scene.getObject(id);
    if (raw == null) return null;
    const obj = mapsToObjects(raw) as SceneObject;
    switch (obj.type) {
      case "node":
        return { x: obj.center.x, y: obj.center.y };
      case "edge":
        return { x: obj.start.x, y: obj.start.y };
      case "text":
        return { x: obj.position.x, y: obj.position.y };
      case "path": {
        const ref = obj.edges[0];
        if (!ref) return null;
        const er = this.scene.getObject(ref.id);
        if (er == null) return null;
        const e = mapsToObjects(er) as EdgeObject;
        return ref.reversed
          ? { x: e.end.x, y: e.end.y }
          : { x: e.start.x, y: e.start.y };
      }
    }
    return null;
  }

  /**
   * The (dx, dy) to translate the dragged objects by for a given RAW cursor
   * delta. The object's snap ANCHOR is what snaps: we offer
   * `refAnchor + rawDelta` to the snap engine and return the delta that lands
   * the anchor on the chosen target. `bypass` (Alt held) returns the raw delta.
   */
  private snappedDelta(
    refAnchor: Point,
    rawDx: number,
    rawDy: number,
    bypass: boolean,
  ): Point {
    if (bypass) return { x: rawDx, y: rawDy };
    const target = { x: refAnchor.x + rawDx, y: refAnchor.y + rawDy };
    const snap = computeSnap(target, this.viewState.get(), this.snapStore, {
      exclude: this.snapContext.exclude,
      extraPoints: this.snapContext.extraPoints,
    });
    const landed = snap.snapped ? snap.point : target;
    return { x: landed.x - refAnchor.x, y: landed.y - refAnchor.y };
  }

  /**
   * Applies a (dx, dy) translation to all snapshotted objects.
   * Uses "snapshot + delta" so repeated calls within one gesture are idempotent
   * and the undo engine's backward patch stays anchored at the pre-drag state.
   */
  private applyTranslation(snaps: ObjMoveSnap[], dx: number, dy: number): void {
    for (const snap of snaps) {
      switch (snap.type) {
        case "node":
          this.scene.updateNode(snap.id, {
            center: { x: snap.center.x + dx, y: snap.center.y + dy },
          });
          break;
        case "edge":
          this.scene.updateEdge(snap.id, {
            start: { x: snap.start.x + dx, y: snap.start.y + dy },
            end:   { x: snap.end.x   + dx, y: snap.end.y   + dy },
          });
          break;
        case "text":
          this.scene.updateText(snap.id, {
            position: { x: snap.position.x + dx, y: snap.position.y + dy },
          });
          break;
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/** Resolves the scene id of whatever the pointer event hit, via data-id. */
function idFromEvent(ev: PointerEvent): string | null {
  const target = (ev.target as Element).closest<SVGElement>("[data-id]");
  if (!target) return null;
  return target.getAttribute("data-id");
}

/** Axis-aligned bounding box in screen coordinates (min/max form). */
interface AABB {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** True when `outer` fully encloses `inner` (used for CONTAIN mode). */
function aabbContains(outer: AABB, inner: AABB): boolean {
  return (
    inner.minX >= outer.minX &&
    inner.maxX <= outer.maxX &&
    inner.minY >= outer.minY &&
    inner.maxY <= outer.maxY
  );
}

/** True when the two boxes overlap on both axes (used for INTERSECT mode). */
function aabbOverlaps(a: AABB, b: AABB): boolean {
  return (
    a.minX <= b.maxX &&
    a.maxX >= b.minX &&
    a.minY <= b.maxY &&
    a.maxY >= b.minY
  );
}

/**
 * Shift box-selection = TOGGLE the hit objects against the prior selection:
 * objects in the box that were already selected get DESELECTED, and ones that
 * weren't get SELECTED. The prior picks that survive keep their original order;
 * newly added picks come after, in bbox-walk order.
 */
function toggleSelection(base: string[], hits: string[]): string[] {
  const hitSet = new Set(hits);
  const baseSet = new Set(base);
  const kept = base.filter((id) => !hitSet.has(id)); // were selected → drop
  const added = hits.filter((id) => !baseSet.has(id)); // weren't → add
  return [...kept, ...added];
}

