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
 * gone through the snap engine. Holding Alt bypasses snap entirely.
 * Centralizing snap means a new tool inherits it for free — and there's only
 * one place to change if we ever want per-tool overrides. The exception is what moves whole objects (a
 * paste here, a drag in SelectTool): there the objects snap, not the pointer.
 *
 * Adding a tool means writing one ToolHandler and registering it. The shared
 * plumbing lives here so each handler stays focused on tool-specific logic.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { midpoint, type Point } from "../core/geometry.js";
import type { ToolId } from "../types.js";
import type { Scene, SceneObject } from "../generated/wasm/engine.js";
import {
  computeSnap,
  snapPointsOf,
  snapTranslation,
  type SnapStore,
  type SnapContext,
} from "./snap/index.js";
import { mapAnchors } from "./handles/transform.js";
import { buildObjectsPreview } from "./render/preview.js";
import { clientToScene } from "./svg.js";
import type { ViewState } from "./view-state.js";
import type { WasmSelectionModel } from "./wasm-selection.js";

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
 *   onPointerDown   the left button (or a touch) is pressed on the canvas;
 *   onPointerMove   pointer moves (with or without a button held down);
 *   onPointerUp     that press ends;
 *   onKey           a key was pressed while the canvas owns input (Escape,
 *                   Enter, ...); return true to indicate the event was
 *                   consumed and the default browser action should be
 *                   prevented;
 *   onDoubleClick   double click; comes after both its down/up pairs;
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
  onDoubleClick?(ev: MouseEvent): void;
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
    /** The point of the group held by the cursor. It does not snap. */
    grip: Point;
    /** The points of the group that snap. */
    snapPoints: Point[];
    ghostEl: SVGGElement;
  } | null = null;
  /** Whether the current press started with the left button. The other buttons
   *  never reach the tools nor drop a paste: the middle one pans the view. */
  private leftPress = false;
  /** Last pointer (scene coords, unsnapped), to seed the paste ghost. */
  private lastPointer: Point | null = null;

  constructor(
    private readonly svg: SVGSVGElement,
    private readonly scene: Scene,
    private readonly selection: WasmSelectionModel,
    private readonly ghost: SVGGElement,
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
    this.svg.addEventListener("dblclick", this.handleDoubleClick);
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
    this.leftPress = ev.button === 0;
    if (!this.leftPress) return;
    // During paste placement, swallow the press — the matching release drops
    // the pasted objects, so the active tool never starts a drag from it.
    if (this.placement !== null) return;
    this.active?.onPointerDown?.(this.toScene(ev), ev);
  };

  private handlePointerMove = (ev: PointerEvent): void => {
    this.lastPointer = this.rawPoint(ev);
    if (this.placement !== null) {
      this.moveGhost(this.lastPointer, ev.altKey);
      return;
    }
    this.active?.onPointerMove?.(this.toScene(ev), ev);
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    // Not `ev.button`: with two buttons held, it is the last one released.
    if (!this.leftPress) return;
    this.leftPress = false;
    if (this.placement !== null) {
      this.commitPlacement(this.rawPoint(ev), ev.altKey);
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

  private handleDoubleClick = (ev: MouseEvent): void => {
    this.active?.onDoubleClick?.(ev);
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
   *  cancels. The snap points of the pasted objects snap to existing geometry
   *  (they aren't in the store yet — no self-snap). */
  beginPastePlacement(objects: SceneObject[]): void {
    this.cancelPlacement();
    if (objects.length === 0) return;
    const ghostEl = buildObjectsPreview(objects, this.scene);
    ghostEl.setAttribute("opacity", "0.6");
    this.ghost.appendChild(ghostEl);
    this.placement = {
      objects,
      grip: centroidOf(objects),
      snapPoints: snapPointsOf(objects, this.viewState.get(), this.scene),
      ghostEl,
    };
    if (this.lastPointer !== null) this.moveGhost(this.lastPointer, false);
  }

  private moveGhost(cursor: Point, bypassSnap: boolean): void {
    if (this.placement === null) return;
    const by = this.placementOffset(this.placement, cursor, bypassSnap);
    this.placement.ghostEl.setAttribute(
      "transform",
      `translate(${by.x},${by.y})`,
    );
  }

  private commitPlacement(cursor: Point, bypassSnap: boolean): void {
    if (this.placement === null) return;
    const { objects, ghostEl } = this.placement;
    const by = this.placementOffset(this.placement, cursor, bypassSnap);
    const ids = this.scene.addObjects(
      objects.map((o) =>
        mapAnchors(o, (p) => ({ x: p.x + by.x, y: p.y + by.y })),
      ),
    );
    ghostEl.remove();
    this.placement = null;
    this.selection.select(ids);
  }

  /** How far the pasted objects are from where they were copied, with the
   *  cursor (unsnapped) at `cursor`. */
  private placementOffset(
    { grip, snapPoints }: { grip: Point; snapPoints: Point[] },
    cursor: Point,
    bypassSnap: boolean,
  ): Point {
    const by = { x: cursor.x - grip.x, y: cursor.y - grip.y };
    if (bypassSnap) return by;
    return snapTranslation(
      snapPoints,
      by,
      this.viewState.get(),
      this.snapStore,
      this.snapContext,
    );
  }

  private cancelPlacement(): void {
    if (this.placement === null) return;
    this.placement.ghostEl.remove();
    this.placement = null;
  }

  /** The pointer in SCENE coordinates, without snap. */
  private rawPoint(ev: PointerEvent): Point {
    return clientToScene(this.sceneGroup, ev.clientX, ev.clientY);
  }

  /**
   * Converts client coordinates (screen px) into the SCENE coordinate space,
   * then runs the snap engine on the result so every tool receives an
   * already-snapped pointer.
   *
   * Holding `Alt` bypasses snap entirely, to place a point exactly under
   * the pointer. The viewport's own listeners (wheel, middle-button drag)
   * don't go through here, so their gestures are unaffected.
   */
  private toScene(ev: PointerEvent): Point {
    const raw = this.rawPoint(ev);
    if (ev.altKey) return raw;
    return computeSnap(
      raw,
      this.viewState.get(),
      this.snapStore,
      this.snapContext,
    ).point;
  }
}

/* -------------------------------------------------------------------------- */
/* Paste-placement helpers                                                    */
/* -------------------------------------------------------------------------- */

/** Centroid of the objects' primary points — the grab handle that follows the
 *  cursor during placement. Paths have no own point (their edges carry it). */
function centroidOf(objects: readonly SceneObject[]): Point {
  const points = objects.flatMap((o) => {
    switch (o.type) {
      case "node":
        return [o.center];
      case "edge":
        return [midpoint(o.start, o.end)];
      case "text":
        return [o.position];
      case "path":
        return [];
    }
  });
  const n = Math.max(1, points.length);
  return {
    x: points.reduce((sum, p) => sum + p.x, 0) / n,
    y: points.reduce((sum, p) => sum + p.y, 0) / n,
  };
}
