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
import type { Scene } from "../generated/wasm/engine.js";
import { computeSnap } from "./snap/index.js";
import type { ViewState } from "./view-state.js";

/* -------------------------------------------------------------------------- */
/* ToolHandler interface                                                      */
/* -------------------------------------------------------------------------- */

/**
 * What a tool implementation provides to CanvasInput. Every method is
 * optional except `id`: a tool only opts into the events it actually uses.
 *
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
  onPointerDown?(p: Point, ev: PointerEvent): void;
  onPointerMove?(p: Point, ev: PointerEvent): void;
  onPointerUp?(p: Point, ev: PointerEvent): void;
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

  constructor(
    private readonly svg: SVGSVGElement,
    public readonly scene: Scene,
    public readonly ghost: SVGGElement,
    /** The transformed scene group used as the reference for client→scene math. */
    private readonly sceneGroup: SVGGElement,
    /** Editor view state, read by the snap engine on every pointer event. */
    private readonly viewState: ViewState,
  ) {
    this.svg.addEventListener("pointerdown", this.handlePointerDown);
    this.svg.addEventListener("pointermove", this.handlePointerMove);
    this.svg.addEventListener("pointerup", this.handlePointerUp);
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
  }

  /* -------- DOM listeners -------------------------------------------------- */

  private handlePointerDown = (ev: PointerEvent): void => {
    if (!this.active?.onPointerDown) return;
    this.active.onPointerDown(this.toScene(ev), ev);
  };

  private handlePointerMove = (ev: PointerEvent): void => {
    if (!this.active?.onPointerMove) return;
    this.active.onPointerMove(this.toScene(ev), ev);
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    if (!this.active?.onPointerUp) return;
    this.active.onPointerUp(this.toScene(ev), ev);
  };

  private handleKey = (ev: KeyboardEvent): void => {
    if (!this.active?.onKey) return;
    // Don't steal keystrokes when the user is typing into an input/textarea.
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (this.active.onKey(ev)) ev.preventDefault();
  };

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
    const snapped = computeSnap(raw, this.viewState.get(), this.scene);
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
