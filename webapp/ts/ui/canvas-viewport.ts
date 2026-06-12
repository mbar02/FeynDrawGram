/* =============================================================================
 * ui/canvas-viewport.ts — Pan + zoom for the canvas SVG
 * -----------------------------------------------------------------------------
 * Owns the "where am I looking at" part of the canvas. It listens for wheel,
 * middle-button drag, and space+drag on the SVG, writes the resulting pan/zoom
 * to ViewState, and reflects ViewState back onto the DOM by setting a single
 * `transform="translate(...) scale(...)"` on the scene + ghost groups.
 *
 * Standard idioms — chosen to match cross-tool conventions (Figma, Excalidraw,
 * Inkscape, Photoshop, Illustrator):
 *
 *   - bare wheel (deltaX/deltaY)  → pan (touchpad horizontal scroll included);
 *   - Ctrl/Cmd + wheel            → zoom centered on the pointer;
 *     (browsers synthesize ctrlKey:true on touchpad pinch, so pinch-to-zoom
 *      lands here automatically);
 *   - middle mouse button drag    → pan;
 *   - Space + left-button drag    → pan (Photoshop/Inkscape "grab" convention);
 *   - Shift + wheel               → left to the browser (horizontal scroll).
 *
 * The transform is applied to BOTH #fdg-scene (committed objects) and
 * #fdg-ghost (in-progress tool previews) so they stay aligned: every consumer
 * that needs scene coordinates (tools, statusbar) goes through
 * `sceneGroup.getScreenCTM()`, which already includes the transform.
 * ========================================================================== */

import type { Point } from "../core/geometry.js";
import {
  PAGE_WIDTH,
  ZOOM_MAX,
  ZOOM_MIN,
  type ViewState,
  type ViewStateData,
} from "./view-state.js";

/** How much a wheel deltaY translates into a zoom factor: exp(-dy * RATE).
 *  Positive dy (wheel down) zooms OUT (factor < 1), matching Inkscape/Figma.
 *  Rate chosen so one mouse notch (~100 dy) feels like a meaningful zoom step
 *  without being twitchy on touchpads. */
const ZOOM_WHEEL_RATE = 0.01;

/**
 * Wires pan + zoom on a canvas SVG. Construction attaches the listeners; the
 * component re-applies the transform whenever ViewState changes (so an
 * external write — e.g. "reset view" from a menu — is reflected immediately).
 *
 * Lifecycle: `destroy()` removes every listener. Today nothing calls it (the
 * viewport lives for the whole page), but it's there for completeness and
 * future tests.
 */
export class CanvasViewport {
  private readonly unsubscribeViewState: () => void;
  private readonly onWheel: (ev: WheelEvent) => void;
  private readonly onPointerDown: (ev: PointerEvent) => void;
  private readonly onPointerMove: (ev: PointerEvent) => void;
  private readonly onPointerUp: (ev: PointerEvent) => void;
  private readonly onKeyDown: (ev: KeyboardEvent) => void;
  private readonly onKeyUp: (ev: KeyboardEvent) => void;

  /** Tracks whether Space is currently held down (for space+drag pan). */
  private spaceHeld = false;

  /** Active pan-drag state, if any. Null when no pan gesture is in progress. */
  private dragging:
    | {
        pointerId: number;
        startClient: Point;
        startPan: Point;
      }
    | null = null;

  constructor(
    private readonly svg: SVGSVGElement,
    private readonly groups: ReadonlyArray<SVGGElement>,
    private readonly viewState: ViewState,
  ) {
    this.onWheel = (ev) => this.handleWheel(ev);
    this.onPointerDown = (ev) => this.handlePointerDown(ev);
    this.onPointerMove = (ev) => this.handlePointerMove(ev);
    this.onPointerUp = (ev) => this.handlePointerUp(ev);
    this.onKeyDown = (ev) => this.handleKeyDown(ev);
    this.onKeyUp = (ev) => this.handleKeyUp(ev);

    // passive:false on wheel — we want to preventDefault to stop the browser
    // from page-scrolling when the user is panning the canvas.
    this.svg.addEventListener("wheel", this.onWheel, { passive: false });
    this.svg.addEventListener("pointerdown", this.onPointerDown);
    this.svg.addEventListener("pointermove", this.onPointerMove);
    this.svg.addEventListener("pointerup", this.onPointerUp);
    this.svg.addEventListener("pointercancel", this.onPointerUp);
    // Prevent the browser's default middle-click autoscroll on the SVG.
    this.svg.addEventListener("auxclick", preventDefaultIfMiddle);
    // Key state is global: Space released outside the SVG still counts.
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);

    this.unsubscribeViewState = this.viewState.subscribe((s) =>
      this.applyTransform(s),
    );
    this.applyTransform(this.viewState.get());
  }

  /**
   * Sets the INITIAL view: the A4 page (centered at scene origin) framed so its
   * WIDTH spans `widthFraction` (default 80%) of the USABLE canvas, centered in
   * it. "Usable" = the SVG client rect with its right edge clipped to the left
   * edge of the `obstruction` (the overlay side panel) — so the page lands in
   * the part the user actually sees, not under the floating panel. That fixes
   * the "page looks pushed right" symptom: the SVG is full-width, the panel
   * covers ~half its own width on the right, so framing against the full SVG
   * leaves the page off-centre by ~half the panel width.
   *
   * Measured empirically from the live `getScreenCTM()` + client rects, NOT
   * from the viewBox: zoom is the current zoom times the RATIO of the wanted
   * scene→screen scale to the current one ("how much we want / how much we
   * have"); pan is then solved so the scene origin lands on the usable centre.
   * Working from the real CTM makes it robust to the viewBox, the
   * `xMidYMid meet` letterboxing, and any layout offset — no assumptions.
   *
   * Because A4 is portrait, the page is taller than the canvas at this zoom and
   * extends symmetrically above/below — expected ("page width = 80%", not
   * "whole page visible").
   */
  fitPageInView(widthFraction = 0.8, obstruction?: HTMLElement): void {
    const u = this.usableMetrics(obstruction);
    if (!u) return;

    const state = this.viewState.get();

    // ZOOM: scale so the page spans `widthFraction` of the usable width. The
    // new zoom is the old one times wanted/have (ratio of scene→screen scales).
    const wantedScale = (widthFraction * u.width) / PAGE_WIDTH;
    const newZoom = clampZoom((state.zoom * wantedScale) / u.scale);
    const finalScale = u.scale * (newZoom / state.zoom);

    // CENTER: recover the fixed viewBox→client translate from the current CTM
    //   (clientOrigin = T + scale·pan) ⟹ T = ctm.e − scale·pan
    // then solve  usableCentre = T + finalScale·pan_new.
    this.viewState.update({
      zoom: newZoom,
      pan: {
        x: (u.cx - u.tx) / finalScale,
        y: (u.cy - u.ty) / finalScale,
      },
    });
  }

  /* ------------------------------------------------------------------------ */
  /* View-menu commands (all anchored to the USABLE canvas centre)             */
  /* ------------------------------------------------------------------------ */

  /**
   * Centers the A4 page in the usable canvas, KEEPING the current zoom: pan is
   * solved so the scene origin (the page rect is centered on it) lands at the
   * usable centre. View ▸ Center page.
   */
  centerPage(obstruction?: HTMLElement): void {
    const u = this.usableMetrics(obstruction);
    if (!u) return;
    this.viewState.update({
      pan: {
        x: (u.cx - u.tx) / u.scale,
        y: (u.cy - u.ty) / u.scale,
      },
    });
  }

  /**
   * Restores the DEFAULT zoom level (the boot framing: page width spanning
   * `widthFraction` of the usable width) without recentring: the scene point
   * at the usable centre stays put. View ▸ Reset zoom. (Center page + Reset
   * zoom together reproduce the full `fitPageInView` boot framing.)
   */
  resetZoom(widthFraction = 0.8, obstruction?: HTMLElement): void {
    const u = this.usableMetrics(obstruction);
    if (!u) return;
    const state = this.viewState.get();
    const wantedScale = (widthFraction * u.width) / PAGE_WIDTH;
    const newZoom = clampZoom((state.zoom * wantedScale) / u.scale);
    this.zoomAt(state, newZoom / state.zoom, u.cx, u.cy);
  }

  /** Sets an ABSOLUTE zoom (e.g. 1 = 100%), anchored at the usable centre. */
  setZoom(zoom: number, obstruction?: HTMLElement): void {
    const u = this.usableMetrics(obstruction);
    if (!u) return;
    const state = this.viewState.get();
    this.zoomAt(state, clampZoom(zoom) / state.zoom, u.cx, u.cy);
  }

  /** Multiplies the zoom by `factor` (e.g. 1.1), anchored at the usable centre. */
  zoomBy(factor: number, obstruction?: HTMLElement): void {
    const u = this.usableMetrics(obstruction);
    if (!u) return;
    this.zoomAt(this.viewState.get(), factor, u.cx, u.cy);
  }

  /**
   * Measures the USABLE canvas region — the SVG client rect with its right
   * edge clipped to the left edge of `obstruction` (the overlay side panel),
   * falling back to the full SVG when the panel is hidden/collapsed — plus
   * the pieces of the live CTM every view command needs:
   *   width    usable width in px;
   *   cx, cy   usable centre, in client coordinates;
   *   scale    current px per scene unit (the CTM has no rotation here);
   *   tx, ty   the fixed viewBox→client translate, recovered from the CTM
   *            (clientOrigin = T + scale·pan ⟹ T = ctm.e − scale·pan).
   * Returns null when the SVG isn't laid out yet.
   */
  private usableMetrics(obstruction?: HTMLElement): {
    width: number;
    cx: number;
    cy: number;
    scale: number;
    tx: number;
    ty: number;
  } | null {
    const group = this.groups[0];
    if (!group) return null;
    const ctm = group.getScreenCTM();
    if (!ctm || ctm.a === 0) return null;
    const svgRect = this.svg.getBoundingClientRect();
    if (svgRect.width <= 0 || svgRect.height <= 0) return null;

    let usableRight = svgRect.right;
    if (obstruction) {
      const o = obstruction.getBoundingClientRect();
      if (o.width > 0 && o.left > svgRect.left && o.left < svgRect.right) {
        usableRight = o.left;
      }
    }
    const state = this.viewState.get();
    return {
      width: usableRight - svgRect.left,
      cx: (svgRect.left + usableRight) / 2,
      cy: (svgRect.top + svgRect.bottom) / 2,
      scale: ctm.a,
      tx: ctm.e - ctm.a * state.pan.x,
      ty: ctm.f - ctm.a * state.pan.y,
    };
  }

  /** Detaches every listener. Idempotent. */
  destroy(): void {
    this.svg.removeEventListener("wheel", this.onWheel);
    this.svg.removeEventListener("pointerdown", this.onPointerDown);
    this.svg.removeEventListener("pointermove", this.onPointerMove);
    this.svg.removeEventListener("pointerup", this.onPointerUp);
    this.svg.removeEventListener("pointercancel", this.onPointerUp);
    this.svg.removeEventListener("auxclick", preventDefaultIfMiddle);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    this.unsubscribeViewState();
  }

  /* ------------------------------------------------------------------------ */
  /* Event handlers                                                            */
  /* ------------------------------------------------------------------------ */

  /**
   * Wheel:
   *   - Ctrl/Cmd held (or pinch on touchpad, which the browser reports as
   *     ctrlKey:true) → zoom centered on the pointer;
   *   - Shift held → let the browser handle it as horizontal scroll;
   *   - otherwise → pan by (deltaX, deltaY). On touchpad this naturally
   *     supports horizontal scrolling because the browser populates deltaX.
   */
  private handleWheel(ev: WheelEvent): void {
    if (ev.shiftKey && !(ev.ctrlKey || ev.metaKey)) {
      // Default browser behavior (horizontal scroll). Do not preventDefault.
      return;
    }
    ev.preventDefault();
    const state = this.viewState.get();
    if (ev.ctrlKey || ev.metaKey) {
      // Zoom centered on pointer. exp(-dy * rate) is smooth and symmetric
      // (one wheel "tick" in then out returns to the original zoom).
      const factor = Math.exp(-ev.deltaY * ZOOM_WHEEL_RATE);
      this.zoomAt(state, factor, ev.clientX, ev.clientY);
      return;
    }
    // Pan: the wheel delta is in pixels in screen space. Dividing by zoom
    // converts to scene-space units so the pan "feels" the same distance
    // regardless of zoom level.
    this.viewState.update({
      pan: {
        x: state.pan.x - ev.deltaX / state.zoom,
        y: state.pan.y - ev.deltaY / state.zoom,
      },
    });
  }

  /**
   * Pointer down: start a pan drag if (a) middle button, or (b) left button
   * with Space held. Anything else is left for the active tool to handle.
   */
  private handlePointerDown(ev: PointerEvent): void {
    const middle = ev.button === 1;
    const leftWithSpace = ev.button === 0 && this.spaceHeld;
    if (!middle && !leftWithSpace) return;
    ev.preventDefault();
    this.svg.setPointerCapture(ev.pointerId);
    const state = this.viewState.get();
    this.dragging = {
      pointerId: ev.pointerId,
      startClient: { x: ev.clientX, y: ev.clientY },
      startPan: { ...state.pan },
    };
  }

  private handlePointerMove(ev: PointerEvent): void {
    if (!this.dragging || ev.pointerId !== this.dragging.pointerId) return;
    ev.preventDefault();
    const state = this.viewState.get();
    const dx = (ev.clientX - this.dragging.startClient.x) / state.zoom;
    const dy = (ev.clientY - this.dragging.startClient.y) / state.zoom;
    this.viewState.update({
      pan: {
        x: this.dragging.startPan.x + dx,
        y: this.dragging.startPan.y + dy,
      },
    });
  }

  private handlePointerUp(ev: PointerEvent): void {
    if (!this.dragging || ev.pointerId !== this.dragging.pointerId) return;
    try {
      this.svg.releasePointerCapture(ev.pointerId);
    } catch {
      // Capture may have already been released — ignore.
    }
    this.dragging = null;
  }

  private handleKeyDown(ev: KeyboardEvent): void {
    // Don't grab Space while the user is typing into an input.
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (ev.code === "Space" && !ev.repeat) {
      this.spaceHeld = true;
      // Update cursor as a small affordance that "drag is now pan".
      this.svg.style.cursor = "grab";
    }
  }

  private handleKeyUp(ev: KeyboardEvent): void {
    if (ev.code === "Space") {
      this.spaceHeld = false;
      this.svg.style.cursor = "";
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Math                                                                      */
  /* ------------------------------------------------------------------------ */

  /**
   * Zooms by `factor` around the pointer at (clientX, clientY). The scene
   * point under the pointer must stay fixed: at the new zoom level, the
   * pointer's client position must map back to the same scene coordinates.
   *
   * The group transform applied to the scene/ghost/grid groups is
   * `scale(zoom) translate(pan)`, which reads as: take the scene point,
   * add `pan`, then scale by `zoom`. With `S` the SVG client-rect origin
   * (constant during zoom), the mapping is:
   *     client = S + zoom * (pan + scene)
   *
   * Holding the same `client` and `scene` across a zoom change gives
   *     zoom_old * (pan_old + s) = zoom_new * (pan_new + s)
   *     pan_new = (zoom_old / zoom_new) * (pan_old + s) - s
   *             = k * pan_old + s * (k - 1),  with k = zoom_old / zoom_new
   *
   * Earlier versions missed the `k * pan_old` term and drifted the view
   * around the scene origin instead of the cursor — only correct when
   * pan_old = 0.
   *
   * ViewState.update clamps zoom to [ZOOM_MIN, ZOOM_MAX], so we pre-clamp
   * here and skip the update if zoom didn't change at all (scrolling
   * past a limit). That keeps pan untouched at the cap.
   */
  private zoomAt(
    state: ViewStateData,
    factor: number,
    clientX: number,
    clientY: number,
  ): void {
    const scenePoint = this.clientToScene(clientX, clientY);
    const oldZoom = state.zoom;
    const newZoom = clampZoom(oldZoom * factor);
    if (newZoom === oldZoom) return;
    const k = oldZoom / newZoom;
    this.viewState.update({
      zoom: newZoom,
      pan: {
        x: k * state.pan.x + scenePoint.x * (k - 1),
        y: k * state.pan.y + scenePoint.y * (k - 1),
      },
    });
  }

  /**
   * Converts client (screen) coordinates into SCENE coordinates by inverting
   * the live screen CTM of one of our transformed groups. This is the same
   * conversion every consumer should use to talk in scene space.
   */
  private clientToScene(clientX: number, clientY: number): Point {
    const group = this.groups[0];
    if (!group) return { x: 0, y: 0 };
    const ctm = group.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const pt = this.svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const local = pt.matrixTransform(ctm.inverse());
    return { x: local.x, y: local.y };
  }

  /** Writes the current zoom/pan as a single transform on every managed group. */
  private applyTransform(s: ViewStateData): void {
    // Order matters: scale FIRST, then translate, gives the conventional
    // "pan is in scene units" behavior — moving by 1 in pan corresponds to
    // 1 scene unit on screen at zoom 1, and zoom * 1 px at higher zooms.
    const t = `scale(${s.zoom}) translate(${s.pan.x},${s.pan.y})`;
    for (const g of this.groups) g.setAttribute("transform", t);
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function preventDefaultIfMiddle(ev: MouseEvent): void {
  if (ev.button === 1) ev.preventDefault();
}

/** Clamps to the same bounds ViewState.update applies, so the pan correction
 *  in zoomAt uses the value ViewState will actually settle on. */
function clampZoom(z: number): number {
  if (z < ZOOM_MIN) return ZOOM_MIN;
  if (z > ZOOM_MAX) return ZOOM_MAX;
  return z;
}
