/* =============================================================================
 * ui/node-metrics.ts — Screen-size helpers for node interactivity
 * -----------------------------------------------------------------------------
 * A node that is tiny ON SCREEN (because it is small and/or the view is zoomed
 * out) is awkward to interact with: its axis handles overlap, and snapping to
 * its border is meaningless at that scale. Below a fixed screen-pixel size we
 * therefore degrade gracefully — only the node CENTER is shown as a handle and
 * offered as a snap target. Zooming in eventually pushes the node past the
 * threshold and the full behavior returns.
 *
 * The threshold reuses the click hit-slop (`HIT_STROKE_WIDTH_PX`) so it matches
 * the precision at which objects can be clicked — i.e. "if you couldn't
 * reliably click its border, you can't grab/snap it either".
 *
 * Shared by the handle overlay (`handles/overlay.ts`) and the snap target
 * builder (`snap/targets.ts`) so the two stay in lock-step.
 * ========================================================================== */

import type { SceneObject } from "../generated/wasm/engine.js";
import { HIT_STROKE_WIDTH_PX } from "./svg-renderer.js";

type NodeShape = Extract<SceneObject, { type: "node" }>["shape"];

/**
 * Screen-pixel threshold: a node whose largest dimension (× zoom) is below this
 * is "non-interactive" — center-only handle, center-only snap. Equal to the
 * object click hit-slop so the two notions of "too small to target" agree.
 */
export const MIN_NODE_INTERACTIVE_PX = HIT_STROKE_WIDTH_PX;

/** Largest bounding dimension (full width OR height) of a node, in scene units. */
export function nodeMaxDim(shape: NodeShape): number {
  return shape.kind === "ellipse"
    ? Math.max(2 * shape.rx, 2 * shape.ry)
    : Math.max(shape.width, shape.height);
}

/**
 * True when the node is large enough ON SCREEN (max dimension × zoom ≥
 * threshold) to warrant its full axis handles and border snapping. Below this
 * the caller should fall back to center-only.
 */
export function nodeInteractiveAtZoom(shape: NodeShape, zoom: number): boolean {
  return nodeMaxDim(shape) * zoom >= MIN_NODE_INTERACTIVE_PX;
}
