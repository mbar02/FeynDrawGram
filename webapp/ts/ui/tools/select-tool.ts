/* =============================================================================
 * ui/tools/select-tool.ts — Click and rubber-band selection
 * -----------------------------------------------------------------------------
 * Double click on an object → show its properties (`editSelection`).
 *
 * Four more interactions, distinguished by what the pointer-down lands on and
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
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { directionDeg, rotateAround, type Point } from "../../core/geometry.js";
import type { Scene, SceneObject } from "../../generated/wasm/engine.js";
import type { ToolHandler } from "../canvas-input.js";
import type { WasmSelectionModel } from "../wasm-selection.js";
import type { HandleDragController } from "../handles/drag.js";
import type { HandleOverlay } from "../handles/overlay.js";
import {
  boxAround,
  boxCenter,
  boxContains,
  boxCorners,
  boxesOverlap,
  screenCorners,
  transformPoints,
} from "../bounds.js";
import {
  applyResize,
  applyRotate,
  applyTranslate,
  collectTransformTargets,
  scalePoint,
  selectionVisualBox,
} from "../handles/transform.js";
import { toggled } from "../id-set.js";
import { snapPointsOf, snapTranslation } from "../snap/index.js";
import type { SnapContext, SnapStore } from "../snap/index.js";
import {
  capturePointer,
  clientToScene,
  releasePointer,
  setAttributes,
  svgElement,
} from "../svg.js";
import type { ViewState, ViewStateData } from "../view-state.js";

/** Minimum displacement (scene units) before a click becomes a drag. */
const DRAG_THRESHOLD = 2;

/** Below this box extent (scene units) a resize axis is left unscaled. */
const XFORM_EPS = 1e-6;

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
    /** The snap points of the dragged objects at pointer-down. These are what
     *  the snap engine moves, so the OBJECTS — not the click point — snap. */
    snapPoints: Point[];
    /** Every object to move, as it was at pointer-down (path → its edges). */
    objs: SceneObject[];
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
    /** Snap store + view state, so a drag can snap the moved objects' own
     *  points (not the click point) and an arrow-key nudge can read the grid step. */
    private readonly snapStore: SnapStore,
    private readonly viewState: ViewState,
    /** Handle overlay — its transform box gives the corner handles, and we
     *  feed it the live frame while a resize/rotate drag is in progress. */
    private readonly overlay: HandleOverlay,
    /** Shows the properties of the selected objects. */
    private readonly editSelection: () => void,
  ) {}

  onPointerDown(p: Point, ev: PointerEvent): void {
    // Skip any Ctrl-held press: on macOS, Control+left-click is a secondary
    // (context-menu) click — it arrives as `button === 0` with
    // `ctrlKey === true` and is followed by a contextmenu/pointercancel instead of a clean pointerup, which otherwise
    // started a rubber-band that never selected and left an inert rectangle
    // stuck on the canvas. (pointercancel is also handled now as a safety net.)
    if (ev.ctrlKey) return;

    // Handle drags take priority: a click on a handle circle must not start
    // rubber-band selection or change the selection.
    if (this.dragController.tryStartDrag(p, ev)) {
      capturePointer(this.svg, ev);
      return;
    }

    // Transform-box corner: start a resize/rotate of the whole selection.
    if (this.tryStartTransform(ev)) {
      capturePointer(this.svg, ev);
      return;
    }

    const id = idFromEvent(ev);

    if (id !== null) {
      if (ev.shiftKey) {
        // Shift-toggle: immediate, never starts a drag.
        this.selection.select(toggled(this.scene.getSelection(), [id]));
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
      const objs = collectTransformTargets(
        this.scene,
        inMultiSel ? currentSel : [id],
      );
      this.objMove = {
        rawAnchor: this.rawPoint(ev),
        snapPoints: snapPointsOf(objs, this.viewState.get(), this.scene),
        objs,
        gestureStarted: false,
        pendingSelectSingle: inMultiSel ? id : null,
      };
      capturePointer(this.svg, ev);
      return;
    }

    // Empty canvas: start a rubber-band. Anchor in UNSNAPPED scene coords.
    const anchor = this.rawPoint(ev);
    const rectEl = this.makeRubberBandRect(anchor);
    this.ghost.appendChild(rectEl);
    capturePointer(this.svg, ev);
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
      // The cursor delta is RAW (unsnapped) — snapping happens on the objects'
      // own points below, not on the pointer.
      const raw = this.rawPoint(ev);
      const by = {
        x: raw.x - this.objMove.rawAnchor.x,
        y: raw.y - this.objMove.rawAnchor.y,
      };
      if (
        !this.objMove.gestureStarted &&
        Math.hypot(by.x, by.y) >= DRAG_THRESHOLD
      ) {
        this.scene.beginGesture();
        this.objMove.gestureStarted = true;
        // Moving whole objects: suppress them all from snap (they translate
        // rigidly together), so the block snaps only to FIXED objects + grid.
        this.snapContext.beginDrag(this.objMove.objs.map((o) => o.id));
      }
      if (this.objMove.gestureStarted) {
        // Alt bypasses snap.
        const d = ev.altKey
          ? by
          : snapTranslation(
              this.objMove.snapPoints,
              by,
              this.viewState.get(),
              this.snapStore,
              this.snapContext,
            );
        for (const o of this.objMove.objs) applyTranslate(this.scene, o, d);
      }
      return;
    }
    if (this.rubber === null) return;
    const cursor = this.rawPoint(ev);
    this.updateRubberBandRect(this.rubber.rectEl, this.rubber.anchor, cursor);
  }

  onPointerUp(_p: Point, ev: PointerEvent): void {
    if (this.dragController.isDragging()) {
      releasePointer(this.svg, ev);
      this.dragController.endDrag();
      return;
    }
    if (this.xform !== null) {
      releasePointer(this.svg, ev);
      this.scene.endGesture();
      this.snapContext.clear();
      this.overlay.setActiveFrame(null);
      this.xform = null;
      return;
    }
    if (this.objMove !== null) {
      releasePointer(this.svg, ev);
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
    const cursor = this.rawPoint(ev);
    const { anchor, baseSelection, shiftHeld } = this.rubber;

    // Tear down the visual rect first so a thrown exception in selection
    // logic can't leave a ghost rect behind.
    this.rubber.rectEl.remove();
    releasePointer(this.svg, ev);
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
    const next = shiftHeld ? toggled(baseSelection, hits) : hits;
    this.selection.select(next);
  }

  /**
   * The first click has already selected what is under the pointer, or cleared
   * the selection on empty canvas. Relying on it (and not on the event target)
   * makes a double click on a handle of the object work too.
   */
  onDoubleClick(ev: MouseEvent): void {
    if (ev.shiftKey || this.scene.getSelection().length === 0) return;
    this.editSelection();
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
    const objs = collectTransformTargets(this.scene, this.scene.getSelection());
    if (objs.length === 0) return false;
    this.scene.beginGesture();
    for (const o of objs) applyTranslate(this.scene, o, { x: dx, y: dy });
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
    this.dragController.endDrag();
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
   * The pointer in scene coordinates WITHOUT snap. Required for the rubber
   * band, whose corners must not jump between snap targets, and for a move,
   * which snaps the object rather than the pointer.
   */
  private rawPoint(ev: PointerEvent): Point {
    return clientToScene(this.sceneGroup, ev.clientX, ev.clientY);
  }

  /** Creates the live rubber-band SVG <rect>, anchored at `anchor`. */
  private makeRubberBandRect(anchor: Point): SVGRectElement {
    return svgElement("rect", {
      "x":              anchor.x,
      "y":              anchor.y,
      "width":          0,
      "height":         0,
      "fill":           "var(--fdg-color-accent-soft, rgba(76,139,245,0.18))",
      "stroke":         "var(--fdg-color-accent, #2f6fe0)",
      "stroke-width":   1,
      "pointer-events": "none",
    });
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
    setAttributes(el, {
      x:      Math.min(anchor.x, cursor.x),
      y:      Math.min(anchor.y, cursor.y),
      width:  Math.abs(cursor.x - anchor.x),
      height: Math.abs(cursor.y - anchor.y),
    });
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

    // The corners cover any (future) rotation of the scene group; today it is
    // a plain scale + translate.
    const band = boxAround([anchor, cursor])!;
    const selected = boxAround(transformPoints(boxCorners(band), sceneCtm))!;

    const ids: string[] = [];
    const groups = this.sceneGroup.querySelectorAll<SVGGraphicsElement>(
      "[data-id]",
    );
    for (const group of groups) {
      const box = boxAround(screenCorners(group));
      if (box === null) continue;
      const hit = contain
        ? boxContains(selected, box)
        : boxesOverlap(selected, box);
      if (hit) ids.push(group.getAttribute("data-id")!);
    }
    return ids;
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
      const deg =
        directionDeg(pivot, this.rawPoint(ev)) - directionDeg(pivot, corner0);
      for (const o of objs) applyRotate(this.scene, o, pivot, deg);
      this.overlay.setActiveFrame(
        corners0.map((c) => rotateAround(c, pivot, deg)),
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
