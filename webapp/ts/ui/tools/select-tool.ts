/* =============================================================================
 * ui/tools/select-tool.ts — Click and rubber-band selection
 * -----------------------------------------------------------------------------
 * Four interactions, distinguished by what the pointer-down lands on and
 * whether the user drags:
 *
 *   - Plain click on an object → select just that one.
 *   - Shift-click on an object → toggle it in the current selection.
 *   - Drag on a selected object (not on a handle) → MOVE all selected objects
 *     by the same delta. If multiple objects are selected and the user clicks
 *     one of them without dragging, the selection collapses to that one (deferred
 *     — the collapse only happens at pointer-up if no move occurred).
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
import { mapsToObjects } from "../svg-renderer.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Minimum displacement (scene units) before a click becomes a drag. */
const DRAG_THRESHOLD = 2;

/**
 * Snapshot of the position data needed to translate a single scene object.
 * Captured once at drag-start; updates are always "snapshot + delta" to keep
 * the behaviour of the undo engine correct (backward patch captured on first
 * touch inside the gesture).
 */
type ObjMoveSnap =
  | { type: "node"; id: string; center:   { x: number; y: number } }
  | { type: "edge"; id: string; start:    { x: number; y: number }; end: { x: number; y: number } }
  | { type: "text"; id: string; position: { x: number; y: number } };

export class SelectTool implements ToolHandler {
  readonly id = "select" as const;

  /** Active rubber-band gesture, if any. */
  private rubber: {
    /** Anchor point in scene coordinates (pointer-down position, unsnapped). */
    anchor: Point;
    /** Selection that was active when the drag started — used for shift-add. */
    baseSelection: string[];
    /** Whether shift was held at pointer-down (commit will TOGGLE, not replace). */
    shiftHeld: boolean;
    /** Live rect element drawn into the ghost group. */
    rectEl: SVGRectElement;
  } | null = null;

  /** Active drag-to-move gesture, if any. */
  private objMove: {
    /** Snapped scene-space point at pointer-down, used as delta origin. */
    anchor: Point;
    /** Position snapshots of every object to move; constant throughout drag. */
    snapshots: ObjMoveSnap[];
    /** True once the pointer has moved past DRAG_THRESHOLD and beginGesture() was called. */
    gestureStarted: boolean;
    /**
     * When the user clicked on an object that was already part of a multi-selection
     * without Shift, we defer the collapse to pointer-up (so that dragging still
     * moves the whole group). This field holds the id to collapse to if no drag
     * occurs; null means the selection was already changed immediately.
     */
    pendingSelectSingle: string | null;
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
      this.objMove = {
        anchor: p,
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
    if (this.objMove !== null) {
      const dx = p.x - this.objMove.anchor.x;
      const dy = p.y - this.objMove.anchor.y;
      if (!this.objMove.gestureStarted && Math.hypot(dx, dy) >= DRAG_THRESHOLD) {
        this.scene.beginGesture();
        this.objMove.gestureStarted = true;
      }
      if (this.objMove.gestureStarted) {
        this.applyTranslation(this.objMove.snapshots, dx, dy);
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
    if (this.objMove !== null) {
      try { this.svg.releasePointerCapture(ev.pointerId); } catch { /* ok */ }
      if (this.objMove.gestureStarted) {
        this.scene.endGesture();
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

  onDeactivate(): void {
    this.abortGesture();
  }

  /** The pointer gesture was cancelled by the browser/OS (e.g. a macOS
   *  Control+click that fires a contextmenu, or capture lost). Tear down any
   *  in-progress interaction so no inert rubber-band rectangle is left behind. */
  onPointerCancel(): void {
    this.abortGesture();
  }

  /** Aborts any in-progress handle-drag / move / rubber-band and clears its
   *  transient state (shared by onDeactivate and onPointerCancel). */
  private abortGesture(): void {
    if (this.dragController.isDragging()) {
      this.dragController.cancelDrag();
    }
    if (this.objMove !== null) {
      if (this.objMove.gestureStarted) this.scene.endGesture();
      this.objMove = null;
    }
    if (this.rubber !== null) {
      this.rubber.rectEl.remove();
      this.rubber = null;
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Internals                                                                 */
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
    r.setAttribute("fill", "var(--fdg-color-accent-soft, rgba(76,139,245,0.18))");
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
  private objectsHitBy(anchor: Point, cursor: Point, contain: boolean): string[] {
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

  /**
   * Fetches position snapshots for every id in the given list, skipping
   * unknown or Path objects (Paths have no direct position to translate).
   */
  private captureSnapshots(ids: readonly string[]): ObjMoveSnap[] {
    const snaps: ObjMoveSnap[] = [];
    for (const id of ids) {
      const raw = this.scene.getObject(id);
      if (raw == null) continue;
      const obj = mapsToObjects(raw) as SceneObject;
      switch (obj.type) {
        case "node":
          snaps.push({ type: "node", id, center: { x: obj.center.x, y: obj.center.y } });
          break;
        case "edge":
          snaps.push({
            type: "edge", id,
            start: { x: obj.start.x, y: obj.start.y },
            end:   { x: obj.end.x,   y: obj.end.y   },
          });
          break;
        case "text":
          snaps.push({ type: "text", id, position: { x: obj.position.x, y: obj.position.y } });
          break;
        // Path: skip — it's a list of EdgeRefs; the edges themselves may be
        // separately selected and moved through their own snapshots.
      }
    }
    return snaps;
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
/* Helpers                                                                     */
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

