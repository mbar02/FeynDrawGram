/* =============================================================================
 * ui/canvas-input.ts — Tool dispatch and pointer/keyboard plumbing
 * -----------------------------------------------------------------------------
 * One place that knows about pointer events on the canvas SVG. It translates
 * screen coordinates into SCENE coordinates (i.e. coordinates inside the
 * #fdg-scene group, which carries the pan+zoom transform from
 * CanvasViewport), tracks which tool is active, and forwards events to the
 * matching ToolHandler. Handlers themselves know how to draw their in-progress
 * "ghost" preview into the ghostGroup and how to commit the result to the
 * WASM Scene.
 *
 * The conversion uses `sceneGroup.getScreenCTM()` rather than the SVG's, so
 * the resulting Point is already in scene space — tools never see the zoom
 * or pan and remain blissfully ignorant of the viewport.
 *
 * Snap is applied HERE, once: every Point passed to a tool has already
 * gone through the snap engine. Holding Alt bypasses snap entirely
 * (standard "force exact position" modifier). Centralizing snap means a
 * new tool inherits it for free — and there's only one place to change if
 * we ever want per-tool overrides.
 *
 * Adding a tool means writing one ToolHandler and registering it. The shared
 * plumbing lives here so each handler stays focused on tool-specific logic.
 * ========================================================================== */

import type { Point } from "../core/geometry.js";
import type { ToolId } from "../types.js";
import type { Scene, SceneObject } from "../generated/wasm/engine.js";
import { computeSnap, type SnapStore, type SnapContext } from "./snap/index.js";
import { buildObjectsPreview } from "./svg-renderer.js";
import type { ViewState } from "./view-state.js";

/* -------------------------------------------------------------------------- */
/* ToolHandler interface                                                      */
/* -------------------------------------------------------------------------- */

/**
 * What a tool implementation provides to CanvasInput. Every method is
 * optional except `id`: a tool only opts into the events it actually uses.
 *
 *   onActivate      the tool just became the active one — a creator tool uses
 *                   this to start tracking the creation draft for its live
 *                   preview;
 *   onPointerDown   first contact of the pointer with the canvas;
 *   onPointerMove   pointer moves (with or without a button held down);
 *   onPointerUp     pointer is released;
 *   onKey           a key was pressed while the canvas owns input (Escape,
 *                   Enter, ...); return true to indicate the event was
 *                   consumed and the default browser action should be
 *                   prevented;
 *   onDeactivate    the tool was switched away or the canvas lost focus —
 *                   the handler must clean up its ghost preview and any
 *                   transient state.
 */
export interface ToolHandler {
  readonly id: ToolId;
  onActivate?(): void;
  onPointerDown?(p: Point, ev: PointerEvent): void;
  onPointerMove?(p: Point, ev: PointerEvent): void;
  onPointerUp?(p: Point, ev: PointerEvent): void;
  /** The active pointer was cancelled by the browser/OS (no pointerup will
   *  come) — e.g. a macOS Control+click that fires a contextmenu, or capture
   *  lost. Handlers should abort any in-progress gesture and clear ghosts. */
  onPointerCancel?(): void;
  onKey?(ev: KeyboardEvent): boolean;
  onDeactivate?(): void;
}

/* -------------------------------------------------------------------------- */
/* CanvasInput                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Attaches pointer/keyboard listeners to the canvas SVG and dispatches them
 * to whichever ToolHandler is currently active. Tools are registered up front
 * (one per ToolId); the active one is switched via `setActive`.
 */
export class CanvasInput {
  private active: ToolHandler | null = null;
  private readonly handlers = new Map<ToolId, ToolHandler>();

  /** Active paste placement: ghost objects following the cursor until a click
   *  drops them into the scene (one undoable addObjects). null when idle. */
  private placement: {
    objects: SceneObject[];
    anchor: Point;
    ghostEl: SVGGElement;
  } | null = null;
  /** Last snapped pointer (scene coords), to seed the cursor ghost. */
  private lastPointer: Point | null = null;

  constructor(
    private readonly svg: SVGSVGElement,
    public readonly scene: Scene,
    public readonly ghost: SVGGElement,
    /** The scene group used as reference for client→scene math. */
    private readonly sceneGroup: SVGGElement,
    /** Editor view state, read by the snap engine on every pointer event. */
    private readonly viewState: ViewState,
    /** Live snap-target store (kept in sync with the scene by itself). */
    private readonly snapStore: SnapStore,
    /** Per-drag snap context: what the active drag suppresses from snapping
     *  (set by the drag handlers; empty when idle). */
    private readonly snapContext: SnapContext,
  ) {
    this.svg.addEventListener("pointerdown", this.handlePointerDown);
    this.svg.addEventListener("pointermove", this.handlePointerMove);
    this.svg.addEventListener("pointerup", this.handlePointerUp);
    this.svg.addEventListener("pointercancel", this.handlePointerCancel);
    document.addEventListener("keydown", this.handleKey);
  }

  /** Registers a handler. Multiple registrations of the same id overwrite. */
  register(handler: ToolHandler): void {
    this.handlers.set(handler.id, handler);
  }

  /**
   * Activates the handler for `tool`. Deactivates the previous one (which
   * gives it the chance to clean up its ghost).
   */
  setActive(tool: ToolId): void {
    if (this.active?.id === tool) return;
    this.active?.onDeactivate?.();
    this.active = this.handlers.get(tool) ?? null;
    this.active?.onActivate?.();
  }

  /* -------- DOM listeners ------------------------------------------------- */

  private handlePointerDown = (ev: PointerEvent): void => {
    // During paste placement, swallow the press — the matching release drops
    // the pasted objects, so the active tool never starts a drag from it.
    if (this.placement !== null) return;
    this.active?.onPointerDown?.(this.toScene(ev), ev);
  };

  private handlePointerMove = (ev: PointerEvent): void => {
    const p = this.toScene(ev);
    this.lastPointer = p;
    if (this.placement !== null) {
      this.moveGhost(p);
      return;
    }
    this.active?.onPointerMove?.(p, ev);
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    if (this.placement !== null) {
      this.commitPlacement(this.toScene(ev));
      return;
    }
    this.active?.onPointerUp?.(this.toScene(ev), ev);
  };

  private handlePointerCancel = (): void => {
    if (this.placement !== null) {
      this.cancelPlacement();
      return;
    }
    this.active?.onPointerCancel?.();
  };

  private handleKey = (ev: KeyboardEvent): void => {
    // Escape cancels an in-progress paste placement (before any tool sees it).
    if (this.placement !== null && ev.key === "Escape") {
      this.cancelPlacement();
      ev.preventDefault();
      return;
    }
    if (!this.active?.onKey) return;
    // Don't steal keystrokes when the user is typing into an input/textarea.
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (this.active.onKey(ev)) ev.preventDefault();
  };

  /* -------- paste placement ----------------------------------------------- */

  /** Begins a paste: the prepared objects become a ghost that follows the
   *  cursor; the next click drops them into the scene (selected). Escape
   *  cancels. Snap applies to the cursor, so the drop snaps to existing
   *  geometry (the pasted objects aren't in the store yet — no self-snap). */
  beginPastePlacement(objects: SceneObject[]): void {
    this.cancelPlacement();
    if (objects.length === 0) return;
    const ghostEl = buildObjectsPreview(objects, this.scene);
    ghostEl.setAttribute("opacity", "0.6");
    this.ghost.appendChild(ghostEl);
    this.placement = { objects, anchor: anchorOf(objects), ghostEl };
    if (this.lastPointer !== null) this.moveGhost(this.lastPointer);
  }

  private moveGhost(cursor: Point): void {
    if (this.placement === null) return;
    const { anchor, ghostEl } = this.placement;
    ghostEl.setAttribute(
      "transform",
      `translate(${cursor.x - anchor.x},${cursor.y - anchor.y})`,
    );
  }

  private commitPlacement(cursor: Point): void {
    if (this.placement === null) return;
    const { objects, anchor, ghostEl } = this.placement;
    const dx = cursor.x - anchor.x;
    const dy = cursor.y - anchor.y;
    const ids = this.scene.addObjects(
      objects.map((o) => translateObject(o, dx, dy)),
    );
    ghostEl.remove();
    this.placement = null;
    this.scene.setSelection(ids);
  }

  private cancelPlacement(): void {
    if (this.placement === null) return;
    this.placement.ghostEl.remove();
    this.placement = null;
  }

  /**
   * Converts client coordinates (screen px) into the SCENE coordinate space,
   * then runs the snap engine on the result so every tool receives an
   * already-snapped pointer.
   *
   * Holding `Alt` bypasses snap entirely — the standard "force exact
   * position" modifier used by Inkscape/Figma. The viewport's own listeners
   * (middle-button drag, space+drag) don't go through here, so their
   * gestures are unaffected.
   */
  private toScene(ev: PointerEvent): Point {
    const raw = this.clientToScene(ev.clientX, ev.clientY);
    if (ev.altKey) return raw;
    const snapped = computeSnap(raw, this.viewState.get(), this.snapStore, {
      exclude: this.snapContext.exclude,
      extraPoints: this.snapContext.extraPoints,
    });
    return snapped.snapped ? snapped.point : raw;
  }

  /** Pure coordinate conversion, no snap. */
  private clientToScene(clientX: number, clientY: number): Point {
    const ctm = this.sceneGroup.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const pt = this.svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const local = pt.matrixTransform(ctm.inverse());
    return { x: local.x, y: local.y };
  }
}

/* -------------------------------------------------------------------------- */
/* Paste-placement helpers                                                    */
/* -------------------------------------------------------------------------- */

/** Centroid of the objects' primary points — the grab handle that follows the
 *  cursor during placement. Paths have no own point (their edges carry it). */
function anchorOf(objects: readonly SceneObject[]): Point {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (const o of objects) {
    if (o.type === "node") {
      sx += o.center.x;
      sy += o.center.y;
      n++;
    } else if (o.type === "edge") {
      sx += (o.start.x + o.end.x) / 2;
      sy += (o.start.y + o.end.y) / 2;
      n++;
    } else if (o.type === "text") {
      sx += o.position.x;
      sy += o.position.y;
      n++;
    }
  }
  return n > 0 ? { x: sx / n, y: sy / n } : { x: 0, y: 0 };
}

/** A copy of `o` translated by (dx, dy). Paths pass through unchanged — they
 *  carry no own coordinates (their member edges, also translated, do). */
function translateObject(o: SceneObject, dx: number, dy: number): SceneObject {
  const c = structuredClone(o);
  if (c.type === "node") {
    c.center = { x: c.center.x + dx, y: c.center.y + dy };
  } else if (c.type === "edge") {
    c.start = { x: c.start.x + dx, y: c.start.y + dy };
    c.end = { x: c.end.x + dx, y: c.end.y + dy };
  } else if (c.type === "text") {
    c.position = { x: c.position.x + dx, y: c.position.y + dy };
  }
  return c;
}
