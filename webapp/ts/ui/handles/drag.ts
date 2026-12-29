/* =============================================================================
 * ui/handles/drag.ts — Handle drag controller
 * -----------------------------------------------------------------------------
 * Edits an object through its handles. Consumed by SelectTool: at pointer-down
 * it calls tryStartDrag(); when that returns true, every following move and the
 * release are delegated here.
 *
 *   - The whole drag is one gesture, hence one undo step.
 *   - Cursor positions arrive already snapped (CanvasInput.toScene); the
 *     modifier keys constrain them further.
 *   - Every update is computed from the object as it was at the START of the
 *     drag, never from the previous move.
 *
 * What each edge handle does is in edge-drag.ts.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import {
  directionDeg,
  distance,
  polarOffset,
  type Point,
} from "../../core/geometry.js";
import type {
  Edge,
  GlyphShape,
  Node,
  NodePatch,
  Scene,
  SceneObject,
} from "../../generated/wasm/engine.js";
import type { SnapContext, SnapExtraPoint } from "../snap/index.js";
import {
  bezierAlongChord,
  dragArcCenter,
  dragEndpoint,
  dragMidpoint,
  dragTangent,
  dragVector,
  normalizeDeg,
  snapTo45,
  type Modifiers,
} from "./edge-drag.js";
import { isNearlyStraight } from "./geometry.js";
import { nodeLocalAngle, type HandleKind } from "./types.js";

/** Smallest half-width / half-height a node can be dragged to. */
const MIN_HALF_SIZE = 2;

interface DragState {
  kind: HandleKind;
  /** The object as it was when the drag started. Never mutated. */
  snapshot: SceneObject;
  origin: Point;
}

export class HandleDragController {
  private drag: DragState | null = null;

  constructor(
    private readonly scene: Scene,
    /** Set on drag start so the dragged object doesn't snap to itself; its
     *  fixed handles stay snappable (see fixedHandlesFor). */
    private readonly snapContext: SnapContext,
  ) {}

  isDragging(): boolean {
    return this.drag !== null;
  }

  /** Starts a drag if the event hit a handle. Returns whether it did, in which
   *  case SelectTool must not proceed with its own logic. */
  tryStartDrag(p: Point, ev: PointerEvent): boolean {
    const el = (ev.target as Element).closest("[data-handle-kind]");
    const kind = el?.getAttribute("data-handle-kind") as HandleKind | null;
    const snapshot = this.scene.getObject(
      el?.getAttribute("data-handle-obj") ?? "",
    );
    if (!kind || !snapshot) return false;

    this.scene.beginGesture();
    this.drag =
      ev.altKey && snapshot.type === "edge"
        ? { ...this.startTangentDrag(kind, snapshot), origin: p }
        : { kind, snapshot, origin: p };
    this.snapContext.beginDrag(
      [snapshot.id],
      fixedHandlesFor(this.drag.kind, this.drag.snapshot),
    );
    return true;
  }

  /** Called on every pointer move while a drag is active. */
  updateDrag(cursor: Point, keys: Modifiers): void {
    if (!this.drag) return;
    const { kind, snapshot, origin } = this.drag;
    const { id } = snapshot;
    switch (snapshot.type) {
      case "text": {
        const by = dragVector(origin, cursor, keys.shiftKey);
        const { x, y } = snapshot.position;
        this.scene.updateText(id, { position: { x: x + by.x, y: y + by.y } });
        break;
      }
      case "node":
        this.updateNode(kind, snapshot, origin, cursor, keys);
        break;
      case "edge":
        this.updateEdge(kind, snapshot, cursor, keys);
        break;
      case "path":
        break; // no handles
    }
  }

  /** Ends the drag, keeping its result: one step in the history. */
  endDrag(): void {
    if (!this.drag) return;
    this.drag = null;
    this.snapContext.clear();
    this.scene.endGesture();
  }

  /* -------- edges --------------------------------------------------------- */

  private updateEdge(
    kind: HandleKind,
    e: Edge,
    cursor: Point,
    keys: Modifiers,
  ): void {
    const otherEdges = (): Edge[] =>
      this.scene.listObjects().filter((o) => o.type === "edge");
    switch (kind) {
      case "edge-start":
        return this.scene.updateEdge(
          e.id,
          dragEndpoint(e, "start", cursor, keys),
        );
      case "edge-end":
        return this.scene.updateEdge(
          e.id,
          dragEndpoint(e, "end", cursor, keys),
        );
      case "edge-mid":
        return this.scene.updateEdge(e.id, dragMidpoint(e, cursor, keys));
      case "edge-arc-center":
        return this.scene.updateEdge(e.id, dragArcCenter(e, cursor, keys));
      case "edge-tan-start":
        return this.scene.updateEdge(
          e.id,
          dragTangent(e, "start", cursor, keys, otherEdges),
        );
      case "edge-tan-end":
        return this.scene.updateEdge(
          e.id,
          dragTangent(e, "end", cursor, keys, otherEdges),
        );
    }
  }

  /**
   * Alt on an endpoint of a STRAIGHT edge turns it into a Bezier and drags the
   * tangent of that endpoint. On anything else Alt changes nothing here: an arc
   * must never become a Bezier directly (owner spec), it has to be flattened
   * first or converted from the curvature menu.
   */
  private startTangentDrag(
    kind: HandleKind,
    e: Extract<SceneObject, { type: "edge" }>,
  ): Pick<DragState, "kind" | "snapshot"> {
    const straight =
      e.curvature.kind === "arc" &&
      isNearlyStraight(e.start, e.end, e.curvature.sagitta);
    if (!straight || (kind !== "edge-start" && kind !== "edge-end")) {
      return { kind, snapshot: e };
    }
    const curvature = bezierAlongChord(e);
    this.scene.updateEdge(e.id, { curvature });
    return {
      kind:     kind === "edge-start" ? "edge-tan-start" : "edge-tan-end",
      snapshot: { ...e, curvature },
    };
  }

  /* -------- nodes --------------------------------------------------------- */

  private updateNode(
    kind: HandleKind,
    n: Node,
    origin: Point,
    cursor: Point,
    keys: Modifiers,
  ): void {
    const axisDeg = nodeLocalAngle(kind);
    if (axisDeg !== null) {
      this.scene.updateNode(n.id, dragNodeAxis(n, axisDeg, cursor, keys));
      return;
    }
    const by = dragVector(origin, cursor, keys.shiftKey);
    this.scene.updateNode(n.id, {
      center: { x: n.center.x + by.x, y: n.center.y + by.y },
    });
  }
}

/**
 * Drags the handle at the end of a node's axis: the cursor sets both the
 * node's direction and its size along that axis. Shift does only one of the
 * two, whichever the cursor moved more: resize, or rotate in steps of 45°.
 */
function dragNodeAxis(
  n: Node,
  axisDeg: number,
  cursor: Point,
  { shiftKey }: Modifiers,
): NodePatch {
  const radius = distance(n.center, cursor);
  if (radius < 1) return {};
  const horizontal = axisDeg === 0 || axisDeg === 180;
  const resized = (half: number): GlyphShape =>
    withHalfSize(n.shape, horizontal, Math.max(MIN_HALF_SIZE, half));
  const direction = directionDeg(n.center, cursor) - axisDeg;

  if (!shiftKey) {
    return { direction: normalizeDeg(direction), shape: resized(radius) };
  }
  // The cursor in the frame of the axis as it was at the start of the drag.
  const { x: along, y: across } = polarOffset(
    { x: 0, y: 0 },
    direction - n.direction,
    radius,
  );
  return Math.abs(along) >= Math.abs(across)
    ? { shape: resized(Math.abs(along)) }
    : { direction: normalizeDeg(snapTo45(direction)) };
}

function withHalfSize(
  shape: GlyphShape,
  horizontal: boolean,
  half: number,
): GlyphShape {
  if (shape.kind === "ellipse") {
    return horizontal ? { ...shape, rx: half } : { ...shape, ry: half };
  }
  return horizontal
    ? { ...shape, width: 2 * half }
    : { ...shape, height: 2 * half };
}

/** The handles of the dragged object that DON'T move in this drag. They are the
 *  only points of its own it may snap to: dragging `start` can still land on
 *  `end`, and a node's resize handle on its center. */
function fixedHandlesFor(
  kind: HandleKind,
  o: SceneObject,
): SnapExtraPoint[] {
  if (o.type === "edge") {
    const fixed: SnapExtraPoint[] = [];
    if (kind !== "edge-start" && kind !== "edge-tan-start") {
      fixed.push({ point: o.start });
    }
    if (kind !== "edge-end" && kind !== "edge-tan-end") {
      fixed.push({ point: o.end });
    }
    return fixed;
  }
  if (o.type === "node" && kind !== "node-center") return [{ point: o.center }];
  return [];
}
