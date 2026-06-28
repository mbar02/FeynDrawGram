/* =============================================================================
 * ui/handles/drag.ts — Handle drag logic controller
 * -----------------------------------------------------------------------------
 * Handles the interactive editing of scene objects through their handles.
 * Consumed by SelectTool: at pointer-down on a handle element, the select
 * tool calls tryStartDrag(); on each subsequent move/up it delegates here.
 *
 * Design notes:
 *   - beginGesture() is called at drag start, endGesture() at drag end, so
 *     the entire drag is one undo step.
 *   - All cursor coordinates received here are already snapped (by toScene in
 *     CanvasInput). Modifier-key constraints are applied ON TOP of that snap.
 *   - The drag snapshot (the object's state at drag start) is captured once
 *     and never updated: all updates are expressed as "snapshot + delta."
 * ========================================================================== */

import type { Scene, SceneObject } from "../../generated/wasm/engine.js";
import type { Point } from "../../core/geometry.js";
import { mapsToObjects } from "../svg-renderer.js";
import {
  arcCenter,
  arcMidpoint,
  arcRadius,
  sagittaFromArcMid,
  sagittaFromCenter,
  perpCCW,
  midpoint,
  CIRCLE_RADIUS,
  ARC_STRAIGHT_RATIO,
} from "./geometry.js";
import { nodeLocalAngle, type HandleKind } from "./types.js";
import type { SnapContext, SnapExtraPoint } from "../snap/index.js";

/** The dragged object's FIXED handles (the ones that DON'T move for this drag
 *  kind), as snap points. They are re-added even though the object is otherwise
 *  suppressed from snapping, so e.g. dragging `start` can still snap to the
 *  fixed `end`, or a node's resize handle to the fixed center. */
function fixedHandlesFor(
  kind: HandleKind,
  snap: SceneObject,
): SnapExtraPoint[] {
  if (snap.type === "edge") {
    const out: SnapExtraPoint[] = [];
    if (kind !== "edge-start" && kind !== "edge-tan-start") {
      out.push({ point: snap.start });
    }
    if (kind !== "edge-end" && kind !== "edge-tan-end") {
      out.push({ point: snap.end });
    }
    return out;
  }
  // Node resize/rotate handles keep the center fixed; `node-center` moves the
  // whole node and `text-origin` moves the text — nothing of theirs is fixed.
  if (snap.type === "node" && kind !== "node-center") {
    return [{ point: snap.center }];
  }
  return [];
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

/** Endpoints closer than this (scene units) count as coincident → circle. */
const COINCIDENT_THRESHOLD = 2;

/** Bezier tangent length below this fraction of chord → convert to straight. */
const BEZIER_STRAIGHT_RATIO = 0.03;

/** Bezier tangent within this many degrees of the chord → straight. */
const BEZIER_ANGLE_DEG = 5;

/* -------------------------------------------------------------------------- */
/* Geometry helpers                                                           */
/* -------------------------------------------------------------------------- */

const dot = (ax: number, ay: number, bx: number, by: number) =>
  ax * bx + ay * by;

/** Signed 2-D cross product (ax*by − ay*bx). */
const cross2d = (ax: number, ay: number, bx: number, by: number) =>
  ax * by - ay * bx;

/** Snaps an angle in degrees to the nearest multiple of 45°. */
function snapTo45(deg: number): number {
  return Math.round(deg / 45) * 45;
}

/** Loop rotation (deg) that points the loop's center toward `cursor` from its
 *  anchor — the convention `center = anchor + r*(sin a, -cos a)`, so
 *  `a = atan2(dx, -dy)`. Snaps to 45° when `snap`. */
function loopAngleToCursor(
  anchor: { x: number; y: number },
  cursor: { x: number; y: number },
  snap: boolean,
): number {
  const deg =
    Math.atan2(cursor.x - anchor.x, -(cursor.y - anchor.y)) * RAD_TO_DEG;
  return snap ? snapTo45(deg) : deg;
}

/** Constrains a delta (dx, dy) to the nearest of H / V / 45° / 135°. */
function constrainToCardinal(dx: number, dy: number): { x: number; y: number } {
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return { x: 0, y: 0 };
  const snapped = snapTo45(Math.atan2(dy, dx) * RAD_TO_DEG) * DEG_TO_RAD;
  return { x: len * Math.cos(snapped), y: len * Math.sin(snapped) };
}

/** Rotates point (px,py) around pivot (cx,cy) by angleDeg degrees. */
function rotateAround(
  px: number,
  py: number,
  cx: number,
  cy: number,
  angleDeg: number,
): { x: number; y: number } {
  const cos = Math.cos(angleDeg * DEG_TO_RAD);
  const sin = Math.sin(angleDeg * DEG_TO_RAD);
  const dx = px - cx;
  const dy = py - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

/**
 * Normalizes a direction to the range [0°, 360°).
 */
function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Shortest signed angle from `from` to `to`, in (-π, π] (radians). */
function signedAngleDelta(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/* -------------------------------------------------------------------------- */
/* Internal types                                                             */
/* -------------------------------------------------------------------------- */

type NodeObj = Extract<SceneObject, { type: "node" }>;
type EdgeObj = Extract<SceneObject, { type: "edge" }>;
type TextObj = Extract<SceneObject, { type: "text" }>;

interface DragState {
  kind: HandleKind;
  objectId: string;
  /** Object state at the moment the drag started. Never mutated. */
  snapshot: SceneObject;
  dragStart: Point;
  /**
   * For node axis handles: world-space unit vector from the node center to the
   * handle at drag start. Pre-computed once so Shift decomposition is stable
   * throughout the drag even after the object has been mutated.
   */
  axisWorldDir?: { x: number; y: number };
}

/* -------------------------------------------------------------------------- */
/* HandleDragController                                                       */
/* -------------------------------------------------------------------------- */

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

  /**
   * Inspects the pointer event for a handle element. If found, starts the drag
   * (capturing the object snapshot and calling beginGesture). Returns true when
   * a drag was initiated (SelectTool must not proceed with its own logic).
   */
  tryStartDrag(p: Point, ev: PointerEvent): boolean {
    const target = ev.target as Element;
    const handleEl = target.closest("[data-handle-kind]");
    if (!handleEl) return false;

    const kind = handleEl.getAttribute("data-handle-kind") as HandleKind | null;
    const objectId = handleEl.getAttribute("data-handle-obj");
    if (!kind || !objectId) return false;

    const rawSnap = this.scene.getObject(objectId);
    if (!rawSnap) return false;
    const snapshot = mapsToObjects(rawSnap) as SceneObject;

    // Alt + drag on a STRAIGHT edge endpoint → convert to Bezier first,
    // then start dragging the appropriate tangent handle.
    //
    // A TRUE arc is NEVER converted directly to Bezier: by owner spec the
    // direct arc → bezier transition is forbidden (it would be ambiguous
    // given how the modifier keys map onto endpoint editing). To turn an
    // arc into a Bezier the user must either pick Bezier from the curvature
    // dropdown, or first FLATTEN the arc to a straight segment (drag the
    // midpoint/center until |sagitta| < ARC_STRAIGHT_RATIO·chord) and only
    // THEN Alt-drag an endpoint. We gate the conversion on that same
    // straightness test so Alt on a curved arc is simply a no-op here and
    // falls through to the normal endpoint drag.
    let effectiveKind = kind;
    let effectiveSnapshot = snapshot;
    if (
      ev.altKey &&
      snapshot.type === "edge" &&
      snapshot.curvature.kind === "arc" &&
      (kind === "edge-start" || kind === "edge-end")
    ) {
      const chord = Math.hypot(
        snapshot.end.x - snapshot.start.x,
        snapshot.end.y - snapshot.start.y,
      );
      const isStraight =
        Math.abs(snapshot.curvature.sagitta) < ARC_STRAIGHT_RATIO * chord;
      if (isStraight) {
        effectiveSnapshot = this.convertEdgeToBezier(objectId, snapshot);
        effectiveKind =
          kind === "edge-start" ? "edge-tan-start" : "edge-tan-end";
      }
    }

    // Compute initial handle world direction for node axis handles (used by
    // Shift decomposition during the drag).
    let axisWorldDir: { x: number; y: number } | undefined;
    const localAngle = nodeLocalAngle(effectiveKind);
    if (localAngle !== null && effectiveSnapshot.type === "node") {
      const totalAngle =
        (effectiveSnapshot.direction + localAngle) * DEG_TO_RAD;
      axisWorldDir = { x: Math.cos(totalAngle), y: Math.sin(totalAngle) };
    }

    this.drag = {
      kind: effectiveKind,
      objectId,
      snapshot: effectiveSnapshot,
      dragStart: p,
      // exactOptionalPropertyTypes: omit the key entirely when undefined.
      ...(axisWorldDir !== undefined ? { axisWorldDir } : {}),
    };
    this.scene.beginGesture();
    // Suppress this object's own snap targets for the drag, but keep its FIXED
    // handles snappable (e.g. dragging `start` can still snap to the fixed
    // `end`). Owner spec: snap only to handles that don't move during the drag.
    this.snapContext.beginDrag(
      [objectId],
      fixedHandlesFor(effectiveKind, effectiveSnapshot),
    );
    return true;
  }

  /** Called on every pointer-move while a handle drag is active. */
  updateDrag(p: Point, ev: PointerEvent): void {
    if (!this.drag) return;
    const { kind, objectId, snapshot, dragStart, axisWorldDir } = this.drag;
    this.dispatch(kind, objectId, snapshot, dragStart, p, ev, axisWorldDir);
  }

  /** Finalizes the drag and commits the gesture to history. */
  commitDrag(): void {
    if (!this.drag) return;
    this.drag = null;
    this.snapContext.clear();
    this.scene.endGesture();
  }

  /** Cancels the drag (e.g. on tool deactivation). */
  cancelDrag(): void {
    if (!this.drag) return;
    this.drag = null;
    this.snapContext.clear();
    this.scene.endGesture();
  }

  /* -------------------------------------------------------------------------
   * Dispatch
   * ---------------------------------------------------------------------- */

  private dispatch(
    kind: HandleKind,
    id: string,
    snap: SceneObject,
    start: Point,
    cursor: Point,
    ev: PointerEvent,
    axisWorldDir?: { x: number; y: number },
  ): void {
    switch (kind) {
      case "text-origin":
        if (snap.type === "text") this.moveText(id, snap, start, cursor, ev);
        break;
      case "node-center":
        if (snap.type === "node") this.moveNode(id, snap, start, cursor, ev);
        break;
      case "node-axis-px":
      case "node-axis-nx":
      case "node-axis-py":
      case "node-axis-ny": {
        const la = nodeLocalAngle(kind)!;
        if (snap.type === "node") {
          this.dragNodeAxis(id, snap, cursor, la, ev, axisWorldDir);
        }
        break;
      }
      case "edge-start":
        if (snap.type === "edge") {
          this.dragEdgeEndpoint(id, snap, cursor, ev, "start");
        }
        break;
      case "edge-end":
        if (snap.type === "edge") {
          this.dragEdgeEndpoint(id, snap, cursor, ev, "end");
        }
        break;
      case "edge-mid":
        if (snap.type === "edge") this.dragEdgeMid(id, snap, cursor, ev);
        break;
      case "edge-arc-center":
        if (snap.type === "edge") this.dragArcCenter(id, snap, cursor, ev);
        break;
      case "edge-tan-start":
        if (snap.type === "edge") {
          this.dragTangent(id, snap, cursor, ev, "start");
        }
        break;
      case "edge-tan-end":
        if (snap.type === "edge") this.dragTangent(id, snap, cursor, ev, "end");
        break;
    }
  }

  /* -------------------------------------------------------------------------
   * Text
   * ---------------------------------------------------------------------- */

  private moveText(
    id: string,
    snap: TextObj,
    start: Point,
    cursor: Point,
    ev: PointerEvent,
  ): void {
    let dx = cursor.x - start.x;
    let dy = cursor.y - start.y;
    if (ev.shiftKey) {
      const c = constrainToCardinal(dx, dy);
      dx = c.x;
      dy = c.y;
    }
    this.scene.updateText(id, {
      position: { x: snap.position.x + dx, y: snap.position.y + dy },
    });
  }

  /* -------------------------------------------------------------------------
   * Node center
   * ---------------------------------------------------------------------- */

  private moveNode(
    id: string,
    snap: NodeObj,
    start: Point,
    cursor: Point,
    ev: PointerEvent,
  ): void {
    let dx = cursor.x - start.x;
    let dy = cursor.y - start.y;
    if (ev.shiftKey) {
      const c = constrainToCardinal(dx, dy);
      dx = c.x;
      dy = c.y;
    }
    this.scene.updateNode(id, {
      center: { x: snap.center.x + dx, y: snap.center.y + dy },
    });
  }

  /* -------------------------------------------------------------------------
   * Node axis handles (resize + rotate)
   * ---------------------------------------------------------------------- */

  private dragNodeAxis(
    id: string,
    snap: NodeObj,
    cursor: Point,
    localAngleDeg: number,
    ev: PointerEvent,
    axisWorldDir?: { x: number; y: number },
  ): void {
    const { center } = snap;
    const vx = cursor.x - center.x;
    const vy = cursor.y - center.y;
    const r = Math.hypot(vx, vy);
    if (r < 1) return;

    const isX = localAngleDeg === 0 || localAngleDeg === 180;
    const MIN_DIM = 2;

    if (ev.shiftKey && axisWorldDir) {
      // Decompose: if radial component dominates → resize only.
      // Otherwise → rotate only (snap to 45°).
      const radial = dot(vx, vy, axisWorldDir.x, axisWorldDir.y);
      const tangential = cross2d(axisWorldDir.x, axisWorldDir.y, vx, vy);

      if (Math.abs(radial) >= Math.abs(tangential)) {
        // Pure resize (keep direction)
        const halfDim = Math.max(MIN_DIM, Math.abs(radial));
        this.scene.updateNode(id, {
          shape: this.shapeWithHalfDim(snap.shape, isX, halfDim),
        });
      } else {
        // Pure rotate (keep dimensions, snap angle)
        const rawDeg = Math.atan2(vy, vx) * RAD_TO_DEG - localAngleDeg;
        this.scene.updateNode(id, {
          direction: normalizeDeg(snapTo45(rawDeg)),
        });
      }
    } else {
      // Normal: cursor determines both direction and dimension simultaneously
      const newDir = normalizeDeg(
        Math.atan2(vy, vx) * RAD_TO_DEG - localAngleDeg,
      );
      const halfDim = Math.max(MIN_DIM, r);
      this.scene.updateNode(id, {
        direction: newDir,
        shape: this.shapeWithHalfDim(snap.shape, isX, halfDim),
      });
    }
  }

  private shapeWithHalfDim(
    shape: NodeObj["shape"],
    isX: boolean,
    halfDim: number,
  ): NodeObj["shape"] {
    if (shape.kind === "ellipse") {
      return isX
        ? { kind: "ellipse", rx: halfDim, ry: shape.ry }
        : { kind: "ellipse", rx: shape.rx, ry: halfDim };
    }
    // All other shapes: width / height (full side lengths = 2 × halfDim)
    const full = halfDim * 2;
    if (isX) return { ...shape, width: full } as NodeObj["shape"];
    return { ...shape, height: full } as NodeObj["shape"];
  }

  /* -------------------------------------------------------------------------
   * Edge endpoints
   * ---------------------------------------------------------------------- */

  private dragEdgeEndpoint(
    id: string,
    snap: EdgeObj,
    cursor: Point,
    ev: PointerEvent,
    which: "start" | "end",
  ): void {
    const fixed = which === "start" ? snap.end : snap.start;
    const moving = which === "start" ? snap.start : snap.end;

    if (snap.curvature.kind === "bezier") {
      this.applyEndpointMove(id, snap, cursor, fixed, which);
      return;
    }

    // Arc/straight mode
    const sagitta = snap.curvature.sagitta;
    const initChord = Math.hypot(
      snap.end.x - snap.start.x,
      snap.end.y - snap.start.y,
    );
    const isStraight = Math.abs(sagitta) < ARC_STRAIGHT_RATIO * initChord;

    if (isStraight) {
      let newPos = cursor;
      if (ev.shiftKey) {
        // Snap to chord direction
        const cdx = fixed.x - moving.x;
        const cdy = fixed.y - moving.y;
        const clen = Math.hypot(cdx, cdy);
        if (clen > 0) {
          const ax = cdx / clen;
          const ay = cdy / clen;
          const t = dot(cursor.x - fixed.x, cursor.y - fixed.y, ax, ay);
          newPos = { x: fixed.x + t * ax, y: fixed.y + t * ay };
        }
      }
      this.applyEndpointMove(id, snap, newPos, fixed, which);
    } else {
      // Arc mode
      if (ev.shiftKey) {
        // Keep the supporting CIRCLE fixed; slide THIS endpoint along it
        // (the other stays). Changes the arc's central angle.
        this.slideEndpointKeepCenter(id, snap, cursor, fixed, which);
      } else {
        // Keep sagitta fixed, move this endpoint
        this.applyEndpointMove(id, snap, cursor, fixed, which);
      }
    }
  }

  /**
   * Moves one endpoint to `newPos`, keeping the sagitta unchanged.
   * Converts to a full circle if endpoints coincide.
   */
  private applyEndpointMove(
    id: string,
    _snap: EdgeObj,
    newPos: Point,
    fixed: { x: number; y: number },
    which: "start" | "end",
  ): void {
    const chord = Math.hypot(newPos.x - fixed.x, newPos.y - fixed.y);
    if (chord < COINCIDENT_THRESHOLD) {
      // Endpoints coincide → full circle
      this.scene.updateEdge(id, {
        start: fixed,
        end: fixed,
        curvature: { kind: "arc", sagitta: CIRCLE_RADIUS },
      });
    } else {
      const patch = which === "start"
        ? { start: newPos }
        : { end: newPos };
      this.scene.updateEdge(id, patch);
    }
  }

  /**
   * Shift+drag endpoint (arc mode): keep the supporting CIRCLE (center+radius)
   * FIXED and SLIDE the dragged endpoint along it to the (snapped) cursor's
   * direction; the other endpoint stays put. This changes the arc's central
   * angle — i.e. opens/closes the arc — exactly the owner's "modify the arc's
   * angle keeping the center fixed".
   *
   * The new sagitta is derived from the new arc's midpoint (the circle point at
   * the middle of the swept angle), via `sagittaFromArcMid` — which yields the
   * correct signed value INCLUDING |sagitta| > r for arcs past a semicircle, so
   * the arc can open continuously toward a full circle. The original sweep
   * direction is preserved so sliding feels stable. When the two endpoints meet
   * (chord below the coincidence threshold) the edge becomes a full circle of
   * the SAME supporting radius. Below the 3% straight threshold it snaps to a
   * straight line (handles then switch to straight mode), like the other arc
   * edits.
   *
   * No SVG rotation primitive is used — all coordinates are recomputed
   * geometrically, per the owner's note.
   */
  private slideEndpointKeepCenter(
    id: string,
    snap: EdgeObj,
    cursor: Point,
    fixed: { x: number; y: number },
    which: "start" | "end",
  ): void {
    if (snap.curvature.kind !== "arc") return;
    const { sagitta } = snap.curvature;
    const { start, end } = snap;
    const center = arcCenter(start, end, sagitta);
    const chord = Math.hypot(end.x - start.x, end.y - start.y);
    const r = arcRadius(sagitta, chord / 2);
    if (r < 1e-6) return;

    // Original sweep direction (sign): from the start endpoint toward the true
    // arc midpoint, around the center.
    const origMid = arcMidpoint(start, end, sagitta);
    const aStart0 = Math.atan2(start.y - center.y, start.x - center.x);
    const aMid0 = Math.atan2(origMid.y - center.y, origMid.x - center.x);
    const sigma = Math.sign(signedAngleDelta(aStart0, aMid0)) || 1;

    // The dragged endpoint slides to the circle point in the cursor direction.
    const aCursor = Math.atan2(cursor.y - center.y, cursor.x - center.x);
    const newMoving = {
      x: center.x + r * Math.cos(aCursor),
      y: center.y + r * Math.sin(aCursor),
    };
    const ns = which === "start" ? newMoving : fixed;
    const ne = which === "start" ? fixed : newMoving;

    const newChord = Math.hypot(ne.x - ns.x, ne.y - ns.y);
    if (newChord < COINCIDENT_THRESHOLD) {
      // Endpoints meet → full circle of the same supporting radius.
      this.scene.updateEdge(id, {
        start: fixed,
        end: fixed,
        curvature: { kind: "arc", sagitta: r },
      });
      return;
    }

    // Central angle swept from start' to end' in the ORIGINAL direction sigma,
    // normalized to (0, 2π]. Arc midpoint = circle point halfway along it.
    const aS = Math.atan2(ns.y - center.y, ns.x - center.x);
    const aE = Math.atan2(ne.y - center.y, ne.x - center.x);
    let span =
      (((sigma * (aE - aS)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    if (span < 1e-9) span = 2 * Math.PI;
    const aMidNew = aS + sigma * (span / 2);
    const arcMidNew = {
      x: center.x + r * Math.cos(aMidNew),
      y: center.y + r * Math.sin(aMidNew),
    };
    const newSag = sagittaFromArcMid(ns, ne, arcMidNew);

    if (Math.abs(newSag) < ARC_STRAIGHT_RATIO * newChord) {
      this.scene.updateEdge(id, {
        start: ns,
        end: ne,
        curvature: { kind: "arc", sagitta: 0 },
      });
    } else {
      this.scene.updateEdge(id, {
        start: ns,
        end: ne,
        curvature: { kind: "arc", sagitta: newSag },
      });
    }
  }

  /* -------------------------------------------------------------------------
   * Edge midpoint handle
   * ---------------------------------------------------------------------- */

  private dragEdgeMid(
    id: string,
    snap: EdgeObj,
    cursor: Point,
    ev: PointerEvent,
  ): void {
    if (snap.curvature.kind !== "arc") return;
    const { start, end, curvature } = snap;
    const chord = Math.hypot(end.x - start.x, end.y - start.y);

    // Full-circle case: the midpoint handle is the FAR point of the loop
    // (diametrically opposite the anchor). Dragging it both RESIZES and ROTATES
    // the loop — the analytic continuation of the open-arc midpoint handle. The
    // anchor (start) stays fixed; the far point follows the cursor, so the
    // radius is half the anchor->cursor distance and the loop angle is the
    // direction of that vector (loop dir (sin a,-cos a) => a=atan2(dx,-dy)).
    if (chord < 1e-6) {
      if (ev.altKey) {
        // Alt: pure ROTATE around the anchor, keeping the radius.
        this.scene.updateEdge(id, {
          angle: loopAngleToCursor(start, cursor, ev.shiftKey),
        });
        return;
      }
      // Normal: the far point follows the cursor — RESIZE + ROTATE. Shift snaps
      // the rotation to 45°.
      const dx = cursor.x - start.x;
      const dy = cursor.y - start.y;
      const newR = Math.max(2, Math.hypot(dx, dy) / 2);
      let angle = (Math.atan2(dx, -dy) * 180) / Math.PI;
      if (ev.shiftKey) angle = snapTo45(angle);
      this.scene.updateEdge(id, {
        curvature: { kind: "arc", sagitta: newR },
        angle,
      });
      return;
    }

    const { sagitta } = curvature;
    const center = arcCenter(start, end, sagitta);

    if (ev.altKey && ev.shiftKey) {
      // Rotate arc, keeping end endpoint fixed
      this.rotateArcAround(id, snap, cursor, "end");
    } else if (ev.altKey) {
      // Rotate arc, keeping start endpoint fixed
      this.rotateArcAround(id, snap, cursor, "start");
    } else if (ev.shiftKey) {
      // Keep center, rotate both endpoints (tangential movement only)
      const aMid = arcMidpoint(start, end, sagitta);
      const midAngle =
        Math.atan2(aMid.y - center.y, aMid.x - center.x) * RAD_TO_DEG;
      const cursorAngle =
        Math.atan2(cursor.y - center.y, cursor.x - center.x) * RAD_TO_DEG;
      const rotation = cursorAngle - midAngle;

      const newStart = rotateAround(
        start.x,
        start.y,
        center.x,
        center.y,
        rotation,
      );
      const newEnd = rotateAround(end.x, end.y, center.x, center.y, rotation);
      const newChord = Math.hypot(newEnd.x - newStart.x, newEnd.y - newStart.y);
      if (newChord < COINCIDENT_THRESHOLD) {
        this.scene.updateEdge(id, {
          start: newStart, end: newStart,
          curvature: { kind: "arc", sagitta: CIRCLE_RADIUS },
        });
      } else {
        this.scene.updateEdge(id, { start: newStart, end: newEnd, curvature });
      }
    } else {
      // Normal: move radially — project cursor onto perpendicular bisector
      const mid = midpoint(start, end);
      const perp = perpCCW(start, end);
      const t = (cursor.x - mid.x) * perp.x + (cursor.y - mid.y) * perp.y;
      const projMid = { x: mid.x + t * perp.x, y: mid.y + t * perp.y };
      const newS = sagittaFromArcMid(start, end, projMid);

      if (Math.abs(newS) < ARC_STRAIGHT_RATIO * chord) {
        this.scene.updateEdge(id, { curvature: { kind: "arc", sagitta: 0 } });
      } else {
        this.scene.updateEdge(id, {
          curvature: { kind: "arc", sagitta: newS },
        });
      }
    }
  }

  /* -------------------------------------------------------------------------
   * Arc center handle
   * ---------------------------------------------------------------------- */

  private dragArcCenter(
    id: string,
    snap: EdgeObj,
    cursor: Point,
    ev: PointerEvent,
  ): void {
    if (snap.curvature.kind !== "arc") return;
    const { start, end, curvature } = snap;
    const { sagitta } = curvature;
    const chord = Math.hypot(end.x - start.x, end.y - start.y);

    // Full-circle case. Modifiers (owner spec — they must work on loops too):
    //   - Alt: ROTATE the loop around its anchor, no translation;
    //   - Shift: TRANSLATE constrained to H/V/45°/135°;
    //   - normal: TRANSLATE (center -> cursor).
    // Translation preserves the rotation: the loop direction (anchor -> center)
    // is (sin a, -cos a), so the anchor that puts the center at C is
    // `C - r*(sin a, -cos a)`. The engine keeps `angle` (endpoints coincident).
    if (chord < 1e-6) {
      const r = Math.abs(sagitta) > 0 ? Math.abs(sagitta) : CIRCLE_RADIUS;
      if (ev.altKey) {
        this.scene.updateEdge(id, {
          angle: loopAngleToCursor(start, cursor, ev.shiftKey),
        });
        return;
      }
      const a = ((snap.angle ?? 0) * Math.PI) / 180;
      const ux = Math.sin(a);
      const uy = -Math.cos(a);
      const initCenter = { x: start.x + r * ux, y: start.y + r * uy };
      let center: Point;
      if (ev.shiftKey) {
        const dc = constrainToCardinal(
          cursor.x - initCenter.x,
          cursor.y - initCenter.y,
        );
        center = { x: initCenter.x + dc.x, y: initCenter.y + dc.y };
      } else {
        center = cursor;
      }
      const newAnchor = { x: center.x - r * ux, y: center.y - r * uy };
      this.scene.updateEdge(id, { start: newAnchor, end: newAnchor });
      return;
    }

    if (ev.altKey && ev.shiftKey) {
      this.rotateArcAround(id, snap, cursor, "end");
    } else if (ev.altKey) {
      this.rotateArcAround(id, snap, cursor, "start");
    } else if (ev.shiftKey) {
      // Translate the whole arc in H/V/45°/135° directions
      const initCenter = arcCenter(start, end, sagitta);
      const dc = constrainToCardinal(
        cursor.x - initCenter.x,
        cursor.y - initCenter.y,
      );
      const ns = { x: start.x + dc.x, y: start.y + dc.y };
      const ne = { x: end.x + dc.x, y: end.y + dc.y };
      this.scene.updateEdge(id, { start: ns, end: ne, curvature });
    } else {
      // Normal: move center along perp bisector → change sagitta
      const mid = midpoint(start, end);
      const perp = perpCCW(start, end);
      const t = (cursor.x - mid.x) * perp.x + (cursor.y - mid.y) * perp.y;
      const projCenter = { x: mid.x + t * perp.x, y: mid.y + t * perp.y };
      const newS = sagittaFromCenter(start, end, projCenter);

      if (Math.abs(newS) < ARC_STRAIGHT_RATIO * chord) {
        this.scene.updateEdge(id, { curvature: { kind: "arc", sagitta: 0 } });
      } else {
        this.scene.updateEdge(id, {
          curvature: { kind: "arc", sagitta: newS },
        });
      }
    }
  }

  /**
   * Rotates the arc rigidly around one of its endpoints: start (Alt) or
   * end (Alt+Shift). The cursor position determines the angle of rotation.
   */
  private rotateArcAround(
    id: string,
    snap: EdgeObj,
    cursor: Point,
    pivot: "start" | "end",
  ): void {
    if (snap.curvature.kind !== "arc") return;
    const { start, end, curvature } = snap;
    const { sagitta } = curvature;

    const pivotPt = pivot === "start" ? start : end;
    const otherPt = pivot === "start" ? end : start;
    const aMid = arcMidpoint(start, end, sagitta);

    const initAngle =
      Math.atan2(aMid.y - pivotPt.y, aMid.x - pivotPt.x) * RAD_TO_DEG;
    const newAngle =
      Math.atan2(cursor.y - pivotPt.y, cursor.x - pivotPt.x) * RAD_TO_DEG;
    const rotation = newAngle - initAngle;

    const newOther = rotateAround(
      otherPt.x,
      otherPt.y,
      pivotPt.x,
      pivotPt.y,
      rotation,
    );
    const newChord = Math.hypot(newOther.x - pivotPt.x, newOther.y - pivotPt.y);

    if (newChord < COINCIDENT_THRESHOLD) {
      this.scene.updateEdge(id, {
        start: pivotPt, end: pivotPt,
        curvature: { kind: "arc", sagitta: CIRCLE_RADIUS },
      });
    } else {
      const ns = pivot === "start" ? pivotPt : newOther;
      const ne = pivot === "start" ? newOther : pivotPt;
      this.scene.updateEdge(id, { start: ns, end: ne, curvature });
    }
  }

  /* -------------------------------------------------------------------------
   * Bezier tangent handles
   * ---------------------------------------------------------------------- */

  private dragTangent(
    id: string,
    snap: EdgeObj,
    cursor: Point,
    ev: PointerEvent,
    which: "start" | "end",
  ): void {
    if (snap.curvature.kind !== "bezier") return;
    const { start, end, curvature } = snap;
    const { startTangent, endTangent } = curvature;

    const anchor = which === "start" ? start : end;
    const otherTangent = which === "start" ? endTangent : startTangent;

    const dx = cursor.x - anchor.x;
    const dy = cursor.y - anchor.y;
    const len = Math.hypot(dx, dy);

    let angle = len > 0
      ? Math.atan2(dy, dx) * RAD_TO_DEG
      : (which === "start" ? startTangent.angle : endTangent.angle);

    if (ev.shiftKey && len > 0) {
      const chordDx = end.x - start.x;
      const chordDy = end.y - start.y;
      const chordAngle = Math.atan2(chordDy, chordDx) * RAD_TO_DEG;
      // Snap to: H, V, 45°, 135°, chord-parallel, chord-perpendicular,
      // plus tangent directions from any nearby edge endpoint.
      const candidates = [
        0, 45, 90, 135, 180, -135, -90, -45,
        chordAngle, chordAngle + 90, chordAngle - 90, chordAngle + 180,
        ...this.nearbyEdgeTangentAngles(anchor),
      ];
      let bestDiff = Infinity;
      let bestAngle = angle;
      for (const ca of candidates) {
        const diff = Math.abs(((angle - ca + 540) % 360) - 180);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestAngle = ca;
        }
      }
      angle = bestAngle;
    }

    const chord = Math.hypot(end.x - start.x, end.y - start.y);
    const newTangent = { angle, length: len };

    // Convert to straight: both tangents small, or both aligned with chord
    const chordAngle =
      Math.atan2(end.y - start.y, end.x - start.x) * RAD_TO_DEG;
    const thisDiff = Math.abs(((angle - chordAngle + 540) % 360) - 180);
    const otherDiff = Math.abs(
      ((otherTangent.angle - chordAngle + 540) % 360) - 180,
    );
    const bothSmall =
      len < BEZIER_STRAIGHT_RATIO * chord &&
      otherTangent.length < BEZIER_STRAIGHT_RATIO * chord;
    const bothAligned =
      thisDiff < BEZIER_ANGLE_DEG && otherDiff < BEZIER_ANGLE_DEG;

    if (bothSmall || bothAligned) {
      this.scene.updateEdge(id, { curvature: { kind: "arc", sagitta: 0 } });
      return;
    }

    const newCurvature =
      which === "start"
        ? { kind: "bezier" as const, startTangent: newTangent, endTangent }
        : { kind: "bezier" as const, startTangent, endTangent: newTangent };
    this.scene.updateEdge(id, { curvature: newCurvature });
  }

  /* -------------------------------------------------------------------------
   * G1-continuity tangent snap candidates
   * ---------------------------------------------------------------------- */

  /**
   * Returns tangent angle candidates (in degrees) drawn from edges in the
   * scene whose endpoints are within NEARBY scene units of `anchor`.
   *
   * When Shift-dragging a Bezier tangent handle, this lets the user snap the
   * tangent direction to be G1-continuous with any connected edge:
   *   - Bezier edge: explicit startTangent / endTangent angles.
   *   - Straight edge: chord direction.
   *   - Arc edge: both perpendiculars to the arc radius at the endpoint
   *               (true tangent to the circle at that point).
   *
   * Both a direction and its reverse are always included so the user can snap
   * to "same direction" or "opposite direction" (G1 vs. anti-parallel).
   */
  private nearbyEdgeTangentAngles(anchor: { x: number; y: number }): number[] {
    const NEARBY = 15; // scene units — generous; position-snap would already
    //                    have placed the endpoint here if snap was active.
    const angles: number[] = [];

    let allObjs: SceneObject[];
    try {
      allObjs = (Array.from(this.scene.listObjects()) as unknown[]).map(
        (o) => mapsToObjects(o) as SceneObject,
      );
    } catch {
      return angles;
    }

    for (const obj of allObjs) {
      if (obj.type !== "edge") continue;
      const { start, end, curvature } = obj;
      const nearStart =
        Math.hypot(start.x - anchor.x, start.y - anchor.y) < NEARBY;
      const nearEnd =
        Math.hypot(end.x - anchor.x, end.y - anchor.y) < NEARBY;
      if (!nearStart && !nearEnd) continue;

      if (curvature.kind === "bezier") {
        if (nearStart) {
          // outgoing direction from start
          angles.push(
            curvature.startTangent.angle,
            curvature.startTangent.angle + 180,
          );
        }
        if (nearEnd) {
          // outgoing dir from end (endTangent points to cp, +180 is "away")
          angles.push(
            curvature.endTangent.angle,
            curvature.endTangent.angle + 180,
          );
        }
      } else {
        // Arc or straight
        const chord = Math.hypot(end.x - start.x, end.y - start.y);
        if (chord < 1e-6) continue; // degenerate full-circle — skip

        if (Math.abs(curvature.sagitta) > ARC_STRAIGHT_RATIO * chord) {
          // True arc: tangent = perpendicular to the radius at the endpoint
          const C = arcCenter(start, end, curvature.sagitta);
          const ep = nearStart ? start : end;
          const radialAngle = Math.atan2(ep.y - C.y, ep.x - C.x) * RAD_TO_DEG;
          angles.push(radialAngle + 90, radialAngle - 90);
        } else {
          // Straight (or nearly-straight arc): chord direction
          const chordAngle =
      Math.atan2(end.y - start.y, end.x - start.x) * RAD_TO_DEG;
          angles.push(chordAngle, chordAngle + 180);
        }
      }
    }

    return angles;
  }

  /* -------------------------------------------------------------------------
   * Straight → Bezier conversion (Alt+endpoint)
   * ---------------------------------------------------------------------- */

  /**
   * Converts a STRAIGHT edge to a Bezier with default tangents (chord-aligned,
   * 30% of chord length). Applies the patch immediately and returns the
   * updated snapshot so the drag can continue in Bezier mode.
   *
   * Caller (`tryStartDrag`) guarantees the edge is straight before invoking
   * this: a true arc must never be converted directly to a Bezier (owner
   * spec). The "arc" curvature kind here is the straight special-case
   * sagitta ≈ 0, not a curved arc.
   */
  private convertEdgeToBezier(id: string, snap: EdgeObj): EdgeObj {
    const { start, end } = snap;
    const chord = Math.hypot(end.x - start.x, end.y - start.y);
    const chordAngle =
      Math.atan2(end.y - start.y, end.x - start.x) * RAD_TO_DEG;
    const defaultLen = Math.max(1, chord * 0.3);

    const curvature = {
      kind: "bezier" as const,
      startTangent: { angle: chordAngle, length: defaultLen },
      endTangent: { angle: chordAngle + 180, length: defaultLen },
    };
    this.scene.updateEdge(id, { curvature });
    return { ...snap, curvature };
  }

}
