/* =============================================================================
 * ui/svg-renderer.ts — Draws the WASM Scene into the canvas SVG
 * -----------------------------------------------------------------------------
 * Subscribes to the Scene's event stream and re-paints. This first version is
 * NAIVE: every event clears the scene group and rebuilds every object. The
 * structure is intentionally split so the upgrade to a DOM diff (Map<id,
 * SVGElement> + add/update/remove on a per-event basis) is a change to the
 * `paint()` loop only — `renderObject` and the per-kind drawers stay the same.
 *
 * Selection highlight: selected objects receive the `fdg-selected` class, which
 * CSS styles at half opacity. The renderer subscribes to the selection model's
 * change stream so a pure selection change (no scene mutation) still triggers a
 * repaint — selection is not part of the Scene's per-object event bus.
 *
 * What this file deliberately does NOT do:
 *   - hover, drag, hit-testing — comes with input;
 *   - curve sampling for wavy / springy edges — comes with the geometry pass
 *     in the engine; today wavy/springy fall back to a straight stroke;
 *   - marker placement on curves — same reason as above.
 *
 * The renderer reads from a Scene and writes to one <g> element. It owns its
 * subscription and exposes destroy() so its listener can be cleaned up.
 * ========================================================================== */

import type {
  CurveMarker,
  Curvature,
  Filling,
  Glyph,
  GlyphShape,
  LineType,
  Multiplicity,
  Pattern,
  Scene,
  SceneObject,
  Stroke,
} from "../generated/wasm/engine.js";

/** Namespace for SVG elements (createElement won't make SVG nodes). */
const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Hit-area slop for click selection on STROKED geometry, in SCREEN pixels.
 * Used by the edge hit-path AND by the per-line hit overlays of open
 * glyph shapes (cross, otimes, ocross, boxcross): all of those use a
 * transparent stroke of this width with `vector-effect="non-scaling-stroke"`
 * so the clickable thickness stays constant in CSS px regardless of zoom.
 * Picked to feel comfortable without overlapping nearby objects.
 */
export const HIT_STROKE_WIDTH_PX = 12;

/** Shape of an event coming from the Scene's subscribe(). */
interface SceneEvent {
  kind: "added" | "removed" | "updated";
  id: string;
}

/**
 * Minimal selection view the renderer needs: the current set of ids and a way
 * to be notified when it changes. Kept as a structural interface so the
 * renderer does not depend on the WasmSelectionModel class (and so future
 * implementations — tests, headless — can plug in trivially).
 */
export interface RendererSelection {
  getSelection(): ReadonlyArray<{ id: string }>;
  onSelectionChange(handler: () => void): () => void;
}

export class SvgRenderer {
  private readonly subscriptionToken: number;
  private readonly unsubscribeSelection: () => void;

  constructor(
    private readonly scene: Scene,
    private readonly group: SVGGElement,
    private readonly selection: RendererSelection,
  ) {
    this.subscriptionToken = this.scene.subscribe((event: SceneEvent) => {
      // Naive: any event triggers a full repaint. Granular diff comes later.
      void event;
      this.paint();
    });
    // Selection changes are NOT scene events (they don't add/remove/update
    // objects), so we also listen on the selection model. Repaint on change.
    this.unsubscribeSelection = this.selection.onSelectionChange(() => {
      this.paint();
    });
    // Initial paint covers anything already in the scene at boot.
    this.paint();
  }

  /** Removes the subscription. Call when the renderer is no longer needed. */
  destroy(): void {
    this.scene.unsubscribe(this.subscriptionToken);
    this.unsubscribeSelection();
  }

  /** Rebuilds the scene group from scratch. */
  private paint(): void {
    this.group.replaceChildren();

    // Pattern fills are realized as <pattern> defs generated per fill
    // instance (their orientation depends on the owner's rotation, so they
    // can't be shared). We mint a fresh <defs> at the top of the freshly
    // cleared group and hand the renderers a `registerPattern` closure that
    // appends a pattern and returns its `url(#id)`. Because paint() rebuilds
    // the whole group every time, these defs are garbage-collected together
    // with the previous paint — no manual cleanup, no id collisions.
    const defs = document.createElementNS(SVG_NS, "defs");
    this.group.appendChild(defs);
    let patternSeq = 0;
    const registerPattern: PatternRegister = (pattern, cancelRotationDeg) => {
      const id = `fdg-pat-${patternSeq++}`;
      defs.appendChild(buildPatternElement(pattern, id, cancelRotationDeg));
      return `url(#${id})`;
    };

    // serde-wasm-bindgen serializes serde structs as JS Map by default, not
    // plain Object. Normalize the whole result tree to plain objects so the
    // rest of the renderer can use `.type` / `.id` / `.start` / ... as usual.
    // (Cost: one pass per repaint, negligible for hundreds of objects.)
    const allObjects: SceneObject[] = (
      Array.from(this.scene.listObjects()) as unknown[]
    ).map((o) => mapsToObjects(o) as SceneObject);

    // Build an id -> Edge index so the path renderer can resolve its
    // EdgeRefs without round-tripping back through the WASM boundary.
    const edgeIndex = new Map<string, EdgeObject>();
    for (const obj of allObjects) {
      if (obj.type === "edge") edgeIndex.set(obj.id, obj);
    }

    // Snapshot the selected ids once per paint so the per-object loop is O(1).
    const selectedIds = new Set<string>(
      this.selection.getSelection().map((o) => o.id),
    );

    // Draw in SCENE ORDER: the engine's object Vec IS the stacking order
    // (first = back, last = front). No separate z-index — reordering is a
    // permutation of that Vec (see Scene.reorderObjects).
    for (const obj of allObjects) {
      const el = renderObject(obj, edgeIndex, this.scene, registerPattern);
      if (el) {
        if (selectedIds.has(obj.id)) el.classList.add("fdg-selected");
        this.group.appendChild(el);
      }
    }
  }
}

/**
 * Recursively converts JS Maps into plain objects (and walks arrays). Used to
 * normalize the boundary output of serde-wasm-bindgen, which by default
 * serializes serde structs as Map instances. Anything that is not a Map or
 * an Array is returned unchanged.
 *
 * Exported here for the wasm-selection adapter to share the same normalizer.
 */
export function mapsToObjects(value: unknown): unknown {
  if (value instanceof Map) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of value) out[String(k)] = mapsToObjects(v);
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((v) => mapsToObjects(v));
  }
  return value;
}

/** Convenience type alias for the edge variant of SceneObject. */
type EdgeObject = Extract<SceneObject, { type: "edge" }>;

/* -------------------------------------------------------------------------- */
/* renderObject + per-kind drawers                                            */
/* -------------------------------------------------------------------------- */

/**
 * Builds the SVG element for a single scene object. Pure: it does not touch
 * the DOM beyond creating new nodes. Each result carries `data-id` so a later
 * diff loop can locate "the element for this object" in O(1).
 *
 * `edgeIndex` resolves EdgeRefs inside path objects to their actual Edge
 * data; non-path renderers ignore it.
 */
function renderObject(
  obj: SceneObject,
  edgeIndex: Map<string, EdgeObject>,
  scene: Scene,
  registerPattern: PatternRegister,
): SVGElement | null {
  // Hidden objects (Layers panel eye) are not rendered AT ALL — which also
  // makes them unclickable, invisible to box-select (it walks rendered
  // [data-id] groups) and absent from the SVG/PNG/PDF exports (they clone
  // this DOM). `visible` is optional in the generated type (serde default):
  // absent means visible.
  if (obj.visible === false) return null;
  let el: SVGElement | null;
  switch (obj.type) {
    case "node":
      el = renderNode(obj, registerPattern);
      break;
    case "edge":
      el = renderEdge(obj, scene, registerPattern);
      break;
    case "text":
      el = renderText(obj);
      break;
    case "path":
      el = renderPath(obj, edgeIndex, scene, registerPattern);
      break;
  }
  if (el) {
    el.setAttribute("data-id", obj.id);
    // Hit-testing is set up PER-RENDERER (each builds its own invisible
    // hit element that follows the visible geometry exactly), so this
    // wrapper deliberately does NOT set `pointer-events`. The default
    // `visiblePainted` then lets clicks bubble through empty sub-areas
    // until they meet the hit element, which then bubbles back up the
    // `<g>` carrying `data-id` — and the SelectTool's
    // `closest("[data-id]")` lookup resolves to the right scene object.
  }
  return el;
}

/** Draws a node: shape outline + fill, rotated around its center.
 *
 *  We translate + rotate but NEVER scale: every shape is rendered at its
 *  declared dimensions (ellipse rx/ry, box/cross/arrow width/height), so
 *  the stroke width stays at its intrinsic value regardless of the
 *  glyph's size. Replaces the old `scale(scaleX, scaleY)` approach
 *  that inflated the stroke together with the shape.
 *
 *  Hit-testing: a second, invisible copy of the SAME shape is appended
 *  on top with `fill="transparent"` and `pointer-events="fill"`, so the
 *  node is clickable ONLY inside its real perimeter — not within the
 *  axis-aligned bounding box. The visible shape itself takes
 *  `pointer-events="none"` so it never intercepts; the click always
 *  goes through to the hit shape (which then bubbles up to the <g>
 *  carrying `data-id`). */
function renderNode(
  n: Extract<SceneObject, { type: "node" }>,
  registerPattern: PatternRegister,
): SVGElement {
  const g = document.createElementNS(SVG_NS, "g");
  g.setAttribute(
    "transform",
    `translate(${n.center.x},${n.center.y}) rotate(${n.direction})`,
  );

  // cancelRotationDeg = n.direction so a pattern fill stays world-oriented
  // despite the node's own rotate(direction).
  g.appendChild(
    glyphVisual(n, {
      register: registerPattern,
      cancelRotationDeg: n.direction,
    }),
  );
  g.appendChild(glyphHitShapeElement(n.shape));
  return g;
}

/**
 * The VISIBLE part of a glyph (shape + stroke + fill), centered at the origin,
 * pointer-transparent. Shared by `renderNode`, `renderInlineMarker` and the
 * preview builders so the "how a glyph looks" logic lives in one place.
 * `patternCtx` is omitted for previews (pattern fills then fall back to a flat
 * color via `applyFilling`).
 */
function glyphVisual(
  glyph: Glyph,
  patternCtx?: { register: PatternRegister; cancelRotationDeg: number },
): SVGElement {
  const el = glyphShapeElement(glyph.shape);
  applyStroke(el, glyph.stroke);
  applyFilling(el, glyph.filling, patternCtx);
  // The odot center dot is a SOLID disc in the stroke color, independent of the
  // glyph fill (so it stays a clear dot even when the circle is unfilled).
  if (glyph.shape.kind === "odot") {
    const dot = el.querySelector('[data-role="odot-dot"]');
    if (dot !== null) {
      dot.setAttribute(
        "fill",
        glyph.stroke.kind === "line" ? colorToCss(glyph.stroke.color) : "none",
      );
      dot.setAttribute("stroke", "none");
    }
  }
  el.setAttribute("pointer-events", "none");
  return el;
}

/**
 * One sample of the decorated curve (point + unit tangent), mirroring the
 * engine's `EdgeSample`. Used to build tangent-aware quadratic Beziers.
 */
interface EdgeSampleLike {
  point: Point2;
  tangent: Point2;
}

/**
 * The SVG `d` for ONE strand of an edge, laterally offset by `offset` along the
 * base normal (0 = centered; ±spacing/2 = the strands of a double line).
 *
 * Only the CENTERED, straight strand uses the compact analytic curve commands
 * (A/C/L) directly. Every other strand goes through the engine's decorated
 * samples: `sampleEdgePath` evaluates the baseline at each step and returns
 * `P + offset·n` (n = unit normal to the base tangent) together with the
 * analytic tangent there. We stitch those points with tangent-aware quadratic
 * Beziers (`smoothPathD`), so an offset strand stays smooth on a curve and
 * keeps the correct tangent at the endpoints — instead of the faceted, flat-
 * ended polyline a points-only offset baseline produced.
 */
function edgeStrandD(
  scene: Scene,
  start: Point2,
  end: Point2,
  curvature: Curvature,
  angleDeg: number,
  lineType: LineType,
  offset: number,
): string {
  if (lineType.kind === "straight" && offset === 0) {
    return curvatureToD(start, end, curvature, angleDeg);
  }
  return smoothPathD(
    scene.sampleEdgePath(
      start,
      end,
      curvature,
      angleDeg,
      lineType,
      offset,
    ) as unknown as ReadonlyArray<EdgeSampleLike>,
  );
}

/**
 * The visible line `d`(s) for an edge: one centered strand for `single`, or two
 * strands offset by ±spacing/2 along the BASE-curve normal for `double` (which
 * keeps them parallel even when wavy/springy or curved).
 */
function edgeVisibleDs(
  scene: Scene,
  start: Point2,
  end: Point2,
  curvature: Curvature,
  angleDeg: number,
  lineType: LineType,
  multiplicity: Multiplicity,
): string[] {
  if (multiplicity.kind === "double") {
    const half = multiplicity.spacing / 2;
    return [-half, half].map((off) =>
      edgeStrandD(scene, start, end, curvature, angleDeg, lineType, off),
    );
  }
  return [edgeStrandD(scene, start, end, curvature, angleDeg, lineType, 0)];
}

/**
 * Builds a smooth SVG path from decorated samples (point + tangent). Between
 * consecutive samples it emits a quadratic Bezier whose control point is the
 * intersection of the two tangent lines, so the curve is tangent to the real
 * decorated curve at every sample. When the tangents don't meet on the near
 * side (≈parallel, or an inflection between the samples) it falls back to a
 * straight segment there.
 */
function smoothPathD(samples: ReadonlyArray<EdgeSampleLike>): string {
  if (samples.length === 0) return "";
  const p0 = samples[0]!.point;
  return `M${p0.x},${p0.y}` + smoothSubpathD(samples);
}

/**
 * The Q/L chain of `smoothPathD` WITHOUT the leading `M` — a continuation that
 * assumes the pen already sits at `samples[0].point`. Used by `renderPath` to
 * trace a member edge's drawn line inside a larger fill outline.
 */
function smoothSubpathD(samples: ReadonlyArray<EdgeSampleLike>): string {
  let d = "";
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i]!;
    const b = samples[i + 1]!;
    const c = intersectTangents(a.point, a.tangent, b.point, b.tangent);
    d += c === null
      ? ` L${b.point.x},${b.point.y}`
      : ` Q${c.x},${c.y} ${b.point.x},${b.point.y}`;
  }
  return d;
}

/**
 * Intersection of the line through `p0` with direction `t0` and the line
 * through `p1` with direction `t1`, but ONLY when it lies on the forward
 * side of `p0`
 * and the backward side of `p1` (so the quadratic control point sits between
 * the two points). Returns null otherwise (≈parallel or inflection) → caller
 * draws a straight segment instead.
 */
function intersectTangents(
  p0: Point2,
  t0: Point2,
  p1: Point2,
  t1: Point2,
): Point2 | null {
  const det = t1.x * t0.y - t0.x * t1.y;
  if (Math.abs(det) < 1e-9) return null;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const a = (t1.x * dy - dx * t1.y) / det; // p0 + a*t0 = intersection
  const b = (t0.x * dy - t0.y * dx) / det; // p1 + b*t1 = intersection
  if (a <= 0 || b >= 0) return null;
  return { x: p0.x + a * t0.x, y: p0.y + a * t0.y };
}

/**
 * Draws an edge between its endpoints. Curvature is the canonical Curvature
 * union: an `arc` (the default) is rendered as a true circular arc via the
 * SVG `A` command, with the radius/flags derived from the chord length and
 * the signed sagitta; a `bezier` is rendered as a cubic Bezier whose control
 * points come from the two endpoint tangents (angle + length vectors).
 *
 * Multiplicity: a `single` line draws one centered path; a `double` line draws
 * two parallel strands offset by ±spacing/2 along the base-curve normal (see
 * `edgeVisibleDs`). The hit path always follows the CENTER geometry — its fat
 * screen-space stroke covers both strands for any sane spacing.
 */
function renderEdge(
  e: Extract<SceneObject, { type: "edge" }>,
  scene: Scene,
  registerPattern: PatternRegister,
): SVGElement {
  const g = document.createElementNS(SVG_NS, "g");

  // Visible path(s): one (single) or two parallel strands (double). Each gets
  // `pointer-events="none"` so the painted stroke never intercepts on its own —
  // clicks go through to the hit path below, which has the fat clickable area.
  const angleDeg = e.angle ?? 0;
  for (const vd of edgeVisibleDs(
    scene,
    e.start,
    e.end,
    e.curvature,
    angleDeg,
    e.lineType,
    e.multiplicity,
  )) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", vd);
    applyStroke(path, e.stroke);
    path.setAttribute("fill", "none");
    path.setAttribute("pointer-events", "none");
    g.appendChild(path);
  }

  // Invisible hit path: the CENTER geometry, transparent stroke ~12 px thick in
  // SCREEN units thanks to non-scaling-stroke, only the stroke is
  // hit-test'able. Gives the user a comfortable slop around the line and stays
  // constant in CSS px regardless of zoom. Sits above the visible path(s) so it
  // catches clicks first.
  const hitPath = document.createElementNS(SVG_NS, "path");
  hitPath.setAttribute(
    "d",
    edgeStrandD(scene, e.start, e.end, e.curvature, angleDeg, e.lineType, 0),
  );
  hitPath.setAttribute("fill", "none");
  hitPath.setAttribute("stroke", "transparent");
  hitPath.setAttribute("stroke-width", String(HIT_STROKE_WIDTH_PX));
  hitPath.setAttribute("vector-effect", "non-scaling-stroke");
  hitPath.setAttribute("pointer-events", "stroke");
  hitPath.setAttribute("data-hit", "stroke");
  g.appendChild(hitPath);

  // Inline markers: positioned along the edge's corrected BASELINE (the curve
  // the decoration wraps around, endpoint-corrected — NOT the wiggle and NOT
  // the chord), by arc length, with the tangent taken there.
  const markers = e.markers ?? [];
  if (markers.length > 0) {
    // Markers ride the corrected BASELINE (position + tangent there). For an
    // unmodulated (straight) line type the baseline IS the base curve, so
    // `sampleEdgePath` gives the same baseline points PLUS analytic tangents —
    // a smooth, correct marker angle even on a curve and at the endpoints. For
    // wavy/springy the baseline differs from the decorated wiggle that
    // `sampleEdgePath` returns, so we keep the points-only baseline there and
    // let `pointTangentAlong` derive tangents by finite difference.
    const analytic = e.lineType.kind === "straight";
    const samples = analytic
      ? (scene.sampleEdgePath(
          e.start,
          e.end,
          e.curvature,
          angleDeg,
          e.lineType,
          0,
        ) as unknown as ReadonlyArray<EdgeSampleLike>)
      : null;
    const baseline = samples
      ? samples.map((s) => s.point)
      : (scene.sampleEdgeBaseline(
          e.start,
          e.end,
          e.curvature,
          angleDeg,
          e.lineType,
          0,
        ) as unknown as ReadonlyArray<Point2>);
    const tangents = samples?.map((s) => s.tangent);
    for (const marker of markers) {
      g.appendChild(
        renderInlineMarker(marker, baseline, {
          register: registerPattern,
          hit: true,
          ...(tangents ? { tangents } : {}),
        }),
      );
    }
  }
  return g;
}

/** Draws a text label. The content is rendered raw for now (Typst/LaTeX
 * compilation will land with the export pass); positioning honors alignX/Y. */
function renderText(t: Extract<SceneObject, { type: "text" }>): SVGElement {
  const text = document.createElementNS(SVG_NS, "text");
  text.setAttribute("x", String(t.position.x));
  text.setAttribute("y", String(t.position.y));
  text.setAttribute(
    "text-anchor",
    t.alignX === "left" ? "start" : t.alignX === "right" ? "end" : "middle",
  );
  text.setAttribute(
    "dominant-baseline",
    t.alignY === "top"
      ? "hanging"
      : t.alignY === "bottom"
        ? "alphabetic"
        : "middle",
  );
  text.setAttribute("font-family", "serif");
  text.setAttribute("font-size", "20");
  // Bounding-box hit: clicks anywhere inside the text's drawn bbox count
  // as picking it (including spacing between glyphs). Refining with a
  // proper measured rect will land alongside the inline text editor and
  // real font metrics.
  text.setAttribute("pointer-events", "bounding-box");
  text.textContent = t.content;
  return text;
}

/**
 * Draws a path as a filled region built from its referenced edges. Each
 * EdgeRef resolves to a scene Edge via `edgeIndex`. If `reversed` is true the
 * edge is traversed from end -> start. Floating endpoints — either because a
 * referenced edge is missing, or because consecutive edges don't quite touch —
 * are closed with an implicit straight segment so the fill region is well
 * defined. Z closes the chain from the last edge's endpoint back to the first.
 *
 * The outline follows each member edge's DRAWN line (owner spec 2026-06-10):
 * a wavy/springy edge contributes its decorated, endpoint-corrected curve via
 * `edgeDrawnSubpathD` — NOT the smooth baseline — so the fill border coincides
 * with the lines the user actually sees.
 *
 * Paths don't carry their own stroke (each Edge does); the path only fills.
 */
function renderPath(
  p: Extract<SceneObject, { type: "path" }>,
  edgeIndex: Map<string, EdgeObject>,
  scene: Scene,
  registerPattern: PatternRegister,
): SVGElement {
  const path = document.createElementNS(SVG_NS, "path");

  // Walk the refs and emit `d` segments. We track the cumulative "pen"
  // position so we can stitch over gaps with explicit L commands. (Endpoint
  // correction guarantees a decorated curve starts/ends exactly on the edge's
  // endpoints, so the stitch logic works the same for every line type.)
  let d = "";
  let pen: Point2 | null = null;

  for (const ref of p.edges) {
    const edge = edgeIndex.get(ref.id);
    if (!edge) continue; // referenced edge no longer exists; skip silently.

    const [from, to] = ref.reversed
      ? [edge.end, edge.start]
      : [edge.start, edge.end];

    if (pen === null) {
      d += `M${from.x},${from.y} `;
    } else if (pen.x !== from.x || pen.y !== from.y) {
      // Gap to the next edge: close it with a straight line so the fill
      // region remains well defined (no jumps).
      d += `L${from.x},${from.y} `;
    }
    d += edgeDrawnSubpathD(scene, edge, ref.reversed) + " ";
    pen = to;
  }
  if (pen !== null) d += "Z";

  path.setAttribute("d", d);
  // Paths don't rotate, so there is no owner rotation to cancel (0).
  applyFilling(path, p.filling, {
    register: registerPattern,
    cancelRotationDeg: 0,
  });
  path.setAttribute("stroke", "none");
  // Hit-test on the fill area: clicks inside the painted region select
  // the path; clicks outside (even within its bbox) do not. With
  // `filling: none`, the path has no fill paint and is effectively
  // unclickable — desirable behavior since an empty path has no
  // visible interior to "miss". A future "hit the boundary too"
  // refinement can add a hit-stroke like the edge does.
  path.setAttribute("pointer-events", "fill");
  return path;
}

/**
 * The `d` CONTINUATION (no leading `M`) tracing an edge's DRAWN line from its
 * entry to its exit endpoint, honoring `reversed`:
 *   - straight line type → the compact SVG curve command (`curvatureSubpathD`,
 *     with the sagitta/tangents flipped on reversal) — for a straight line
 *     type the drawn line IS the base curve;
 *   - wavy / springy → the decorated, endpoint-corrected samples from
 *     `sampleEdgePath`, reversed in place when needed (tangents negated so
 *     the quadratic stitching still points along the direction of travel),
 *     emitted as the same smooth Q/L chain the edge renderer draws.
 */
function edgeDrawnSubpathD(
  scene: Scene,
  edge: EdgeObject,
  reversed: boolean,
): string {
  const angleDeg = edge.angle ?? 0;
  if (edge.lineType.kind === "straight") {
    const [from, to, curvature] = reversed
      ? [edge.end, edge.start, reverseCurvature(edge.curvature)]
      : [edge.start, edge.end, edge.curvature];
    return curvatureSubpathD(from, to, curvature, angleDeg);
  }
  let samples = scene.sampleEdgePath(
    edge.start,
    edge.end,
    edge.curvature,
    angleDeg,
    edge.lineType,
    0,
  ) as unknown as EdgeSampleLike[];
  if (reversed) {
    samples = samples
      .slice()
      .reverse()
      .map((s) => ({
        point: s.point,
        tangent: { x: -s.tangent.x, y: -s.tangent.y },
      }));
  }
  return smoothSubpathD(samples).trimStart();
}

/** Inverts a Curvature so the same visual curve is described from end -> start.
 *  For an arc, the chord swaps direction; flipping the sagitta sign keeps the
 *  curve on the same side. For a Bezier, the start/end tangents swap. */
function reverseCurvature(c: Curvature): Curvature {
  if (c.kind === "arc") {
    return { kind: "arc", sagitta: -c.sagitta };
  }
  return {
    kind: "bezier",
    startTangent: c.endTangent,
    endTangent: c.startTangent,
  };
}

/* -------------------------------------------------------------------------- */
/* Helpers — geometry, stroke/fill application, glyph shape                   */
/* -------------------------------------------------------------------------- */

interface Point2 {
  x: number;
  y: number;
}


/**
 * Full SVG `d` string for a single edge: `M start ...` plus one command.
 * Used by renderEdge for its own <path> element.
 */
function curvatureToD(
  a: Point2,
  b: Point2,
  c: Curvature,
  angleDeg: number,
): string {
  return `M${a.x},${a.y} ${curvatureSubpathD(a, b, c, angleDeg)}`;
}

/**
 * SVG path command that *continues* from the current point (a) to (b) along
 * the given curvature. NO leading `M` — meant to be chained inside a larger
 * path (e.g. inside renderPath, after the first edge starts the path with M).
 *
 * For `arc`: the SVG `A` command, with radius and flags derived from chord
 *   length L and signed sagitta s:
 *     r = (s² + (L/2)²) / (2|s|)
 *     large-arc-flag = 1 iff |s| > L/2 (arc subtends more than a semicircle)
 *     sweep-flag = whether the arc bulges to the +perpendicular side or the
 *                  -perpendicular side, determined by sign(s).
 *   s = 0 falls through to a straight L.
 *
 * For `bezier`: a cubic Bezier whose two control points are the endpoints
 *   pushed along their respective tangent vectors (angle in degrees, length
 *   in the same units as positions).
 */
function curvatureSubpathD(
  a: Point2,
  b: Point2,
  c: Curvature,
  angleDeg: number,
): string {
  if (c.kind === "arc") {
    const s = c.sagitta;
    if (s === 0) return `L${b.x},${b.y}`;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) {
      // Full circle (loop): endpoints coincide, sagitta IS the radius. The edge
      // `angleDeg` is the loop rotation — center perp to the last chord
      // direction at `start + |s|*(sin angle, -cos angle)`; angle 0 = center
      // straight up. Rendered as two semicircles split at the diametric point.
      const r = Math.abs(s);
      const th = (angleDeg * Math.PI) / 180;
      const antiX = a.x + 2 * r * Math.sin(th);
      const antiY = a.y - 2 * r * Math.cos(th);
      return (
        `A${r},${r} 0 1 1 ${antiX},${antiY} ` +
        `A${r},${r} 0 1 1 ${a.x},${a.y}`
      );
    }
    const half = len / 2;
    const r = (s * s + half * half) / (2 * Math.abs(s));
    const largeArc = Math.abs(s) > half ? 1 : 0;
    // SVG sweep-flag: 1 = clockwise. With +s pointing along the rotated
    // perpendicular (-dy, dx)/len, a positive sagitta bulges to one side and
    // a negative one to the other. The mapping below is the one that visually
    // matches "positive sagitta = arc above the chord when the chord goes
    // left-to-right" in SVG's y-down coordinates.
    const sweep = s > 0 ? 0 : 1;
    return `A${r},${r} 0 ${largeArc} ${sweep} ${b.x},${b.y}`;
  }
  // Bezier: control points = endpoints shifted by their tangents.
  const a1 = (c.startTangent.angle * Math.PI) / 180;
  const a2 = (c.endTangent.angle * Math.PI) / 180;
  const c1x = a.x + c.startTangent.length * Math.cos(a1);
  const c1y = a.y + c.startTangent.length * Math.sin(a1);
  const c2x = b.x + c.endTangent.length * Math.cos(a2);
  const c2y = b.y + c.endTangent.length * Math.sin(a2);
  return `C${c1x},${c1y} ${c2x},${c2y} ${b.x},${b.y}`;
}

/**
 * Builds the INVISIBLE HIT GEOMETRY for a glyph.
 *
 * Default path — shapes that have a fill region (ellipse, box, otimes,
 * ocross, boxcross, arrow): a single copy of the visible shape with
 * `fill="transparent"` so the whole interior intercepts clicks. This is
 * the cheap and correct case: the user clicks anywhere inside the painted
 * silhouette and the click lands.
 *
 * Special case — `cross`: the visible shape is just two thin `<line>`
 * primitives with no fill region in between, so a single "fill" copy
 * doesn't help. We mirror the cross's geometry but turn each line into
 * a transparent fat non-scaling stroke (`HIT_STROKE_WIDTH_PX` in CSS
 * pixels) — same constant-pixel slop edges already use — and wrap the
 * two in a `<g>` so the rubber-band's `[data-hit]` lookup picks the
 * group as a single perimeter.
 *
 * `data-hit` tags the produced element so `SelectTool` can locate the
 * perimeter quickly.
 */
function glyphHitShapeElement(shape: GlyphShape): SVGElement {
  if (shape.kind === "cross") {
    const g = document.createElementNS(SVG_NS, "g");
    const hx = shape.width / 2;
    const hy = shape.height / 2;
    g.appendChild(crossHitLine(-hx, 0, hx, 0));
    g.appendChild(crossHitLine(0, -hy, 0, hy));
    g.setAttribute("pointer-events", "all");
    g.setAttribute("data-hit", "group");
    return g;
  }
  const el = glyphShapeElement(shape);
  el.setAttribute("fill", "transparent");
  el.setAttribute("stroke", "none");
  el.setAttribute("pointer-events", "fill");
  el.setAttribute("data-hit", "fill");
  return el;
}

/** A transparent fat line used as the hit twin of a cross arm. */
function crossHitLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): SVGLineElement {
  const ln = line(x1, y1, x2, y2);
  ln.setAttribute("stroke", "transparent");
  ln.setAttribute("stroke-width", String(HIT_STROKE_WIDTH_PX));
  ln.setAttribute("vector-effect", "non-scaling-stroke");
  ln.setAttribute("stroke-linecap", "round");
  ln.setAttribute("fill", "none");
  ln.setAttribute("pointer-events", "stroke");
  return ln;
}

/** Applies a Stroke to an element. `none` clears the stroke entirely. */
function applyStroke(el: SVGElement, stroke: Stroke): void {
  if (stroke.kind === "none") {
    el.setAttribute("stroke", "none");
    return;
  }
  el.setAttribute("stroke", colorToCss(stroke.color));
  el.setAttribute("stroke-width", String(stroke.width));
  // End cap. LineCap's serde names ("round" | "square" | "butt") are exactly
  // the SVG `stroke-linecap` keywords, so this is a direct passthrough. It
  // governs the dots of a dotted line too: round caps → round dots (the
  // default), butt → square dots — the user's chosen cap wins everywhere.
  el.setAttribute("stroke-linecap", stroke.cap ?? "round");
  // Dash patterns: tie each style's `length` to SVG's stroke-dasharray.
  switch (stroke.style.kind) {
    case "solid":
      el.removeAttribute("stroke-dasharray");
      break;
    case "dashed":
      el.setAttribute("stroke-dasharray", `${stroke.style.length}`);
      break;
    case "dotted":
      el.setAttribute("stroke-dasharray", `1 ${stroke.style.length}`);
      break;
    case "dashDot": {
      const len = stroke.style.length;
      el.setAttribute("stroke-dasharray", `${len} ${len / 2} 1 ${len / 2}`);
      break;
    }
  }
}

/**
 * Applies a Filling.
 *   - none  → no fill;
 *   - color → flat RGBA;
 *   - pattern → a generated `<pattern>` def, referenced as `url(#id)`. The
 *     `patternCtx.register` closure (provided by paint()) owns the <defs>;
 *     `cancelRotationDeg` is the owner element's own rotation so the pattern
 *     stays GLOBALLY oriented (see buildPatternElement).
 *
 * `patternCtx` is absent for callers that don't render into the live scene
 * tree (e.g. hit shapes, which use fill="transparent" and never reach the
 * pattern branch anyway). When a pattern fill is requested without a
 * registry, we fall back to the motif color so the object stays visible.
 */
function applyFilling(
  el: SVGElement,
  filling: Filling,
  patternCtx?: { register: PatternRegister; cancelRotationDeg: number },
): void {
  if (filling.kind === "none") {
    el.setAttribute("fill", "none");
    return;
  }
  if (filling.kind === "color") {
    el.setAttribute("fill", colorToCss(filling.color));
    return;
  }
  if (patternCtx) {
    el.setAttribute(
      "fill",
      patternCtx.register(filling.pattern, patternCtx.cancelRotationDeg),
    );
  } else {
    el.setAttribute("fill", colorToCss(filling.pattern.color));
  }
}

/* -------------------------------------------------------------------------- */
/* Pattern fills                                                              */
/* -------------------------------------------------------------------------- */

/** A renderer-provided sink that turns a Pattern into a `url(#id)` fill. */
type PatternRegister = (pattern: Pattern, cancelRotationDeg: number) => string;

/**
 * Builds an SVG `<pattern>` for a Filling::Pattern. The tile is laid out in
 * `userSpaceOnUse` units (so `size` / `spacing` are scene units, matching the
 * grid), and `patternTransform` rotates the whole tiling to the pattern's
 * world `angle` while cancelling the owner element's own rotation
 * (`cancelRotationDeg` = the node/marker `direction`; 0 for paths). That keeps
 * the hatching / checker GLOBALLY oriented: rotating a hatched blob does not
 * spin its lines with it.
 *
 *   - lines       : parallel bands of thickness `size`, period `size+spacing`;
 *   - crosshatch  : the same bands in BOTH tile axes (perpendicular families);
 *   - dots        : a disc of diameter `size`, period `size+spacing`;
 *   - checkerboard: two `size`×`size` squares on the diagonal of a `2·size`
 *                   tile (`spacing` is unused here).
 *
 * The `background` color paints the whole tile first; the motif (`color`) is
 * drawn on top, so the background shows between the decorations. A transparent
 * background lets whatever is under the filled shape show through.
 */
function buildPatternElement(
  p: Pattern,
  id: string,
  cancelRotationDeg: number,
): SVGPatternElement {
  const size = Math.max(0.5, p.size);
  const spacing = Math.max(0, p.spacing);
  const period = Math.max(0.5, size + spacing);
  const tile = p.kind === "checkerboard" ? 2 * size : period;

  const pat = document.createElementNS(SVG_NS, "pattern");
  pat.setAttribute("id", id);
  pat.setAttribute("patternUnits", "userSpaceOnUse");
  pat.setAttribute("width", String(tile));
  pat.setAttribute("height", String(tile));
  pat.setAttribute(
    "patternTransform",
    `rotate(${p.angle - cancelRotationDeg})`,
  );

  // Background fills the whole tile (transparent when background.a === 0).
  pat.appendChild(patternRect(0, 0, tile, tile, p.background));

  const fg = p.color;
  switch (p.kind) {
    case "lines":
      pat.appendChild(patternRect(0, 0, tile, size, fg));
      break;
    case "crosshatch":
      pat.appendChild(patternRect(0, 0, tile, size, fg));
      pat.appendChild(patternRect(0, 0, size, tile, fg));
      break;
    case "dots":
      pat.appendChild(patternCircle(tile / 2, tile / 2, size / 2, fg));
      break;
    case "checkerboard":
      pat.appendChild(patternRect(0, 0, size, size, fg));
      pat.appendChild(patternRect(size, size, size, size, fg));
      break;
  }
  return pat;
}

/** A filled `<rect>` at an absolute (x, y) — used by pattern tiles. */
function patternRect(
  x: number,
  y: number,
  w: number,
  h: number,
  color: { r: number; g: number; b: number; a: number },
): SVGRectElement {
  const r = document.createElementNS(SVG_NS, "rect");
  r.setAttribute("x", String(x));
  r.setAttribute("y", String(y));
  r.setAttribute("width", String(w));
  r.setAttribute("height", String(h));
  r.setAttribute("fill", colorToCss(color));
  return r;
}

/** A filled `<circle>` — used by the dots pattern tile. */
function patternCircle(
  cx: number,
  cy: number,
  r: number,
  color: { r: number; g: number; b: number; a: number },
): SVGCircleElement {
  const c = document.createElementNS(SVG_NS, "circle");
  c.setAttribute("cx", String(cx));
  c.setAttribute("cy", String(cy));
  c.setAttribute("r", String(r));
  c.setAttribute("fill", colorToCss(color));
  return c;
}

/** RGBA tuple → CSS color string. */
function colorToCss(c: { r: number; g: number; b: number; a: number }): string {
  return c.a < 1
    ? `rgba(${c.r},${c.g},${c.b},${c.a})`
    : `rgb(${c.r},${c.g},${c.b})`;
}

/**
 * Creates the SVG element matching a glyph shape, drawn at its declared
 * dimensions. The shape's center is at (0,0); the parent <g> applies the
 * translate (and any rotation). Stroke width stays at its intrinsic value
 * because nothing here scales the geometry.
 *
 * For ellipse we use `<ellipse>` with `rx`/`ry`. For the other variants we
 * treat `width`/`height` as full side lengths, with the bbox centered on
 * (0, 0): the corners sit at ±width/2, ±height/2. "otimes" / "ocross"
 * inscribe a circle that fits the bbox using rx=width/2, ry=height/2.
 */
function glyphShapeElement(shape: GlyphShape): SVGElement {
  switch (shape.kind) {
    case "ellipse":
      return ellipse(shape.rx, shape.ry);
    case "box":
      return rect(shape.width, shape.height);
    case "cross": {
      const g = document.createElementNS(SVG_NS, "g");
      const hx = shape.width / 2;
      const hy = shape.height / 2;
      g.appendChild(line(-hx, 0, hx, 0));
      g.appendChild(line(0, -hy, 0, hy));
      return g;
    }
    case "otimes": {
      const g = document.createElementNS(SVG_NS, "g");
      g.appendChild(ellipse(shape.width / 2, shape.height / 2));
      // Diagonals fit inside the inscribed ellipse box (~ 0.7 of half-extents).
      const sx = (shape.width / 2) * 0.7;
      const sy = (shape.height / 2) * 0.7;
      g.appendChild(line(-sx, -sy, sx, sy));
      g.appendChild(line(-sx, sy, sx, -sy));
      return g;
    }
    case "ocross": {
      const g = document.createElementNS(SVG_NS, "g");
      const hx = shape.width / 2;
      const hy = shape.height / 2;
      g.appendChild(ellipse(hx, hy));
      g.appendChild(line(-hx, 0, hx, 0));
      g.appendChild(line(0, -hy, 0, hy));
      return g;
    }
    case "odot": {
      // A circle with a solid dot in the middle (⊙). The outer ellipse takes
      // the glyph stroke + fill; the center dot is filled with the stroke color
      // by glyphVisual (it carries data-role="odot-dot").
      const g = document.createElementNS(SVG_NS, "g");
      g.appendChild(ellipse(shape.width / 2, shape.height / 2));
      const dot = ellipse((shape.width / 2) * 0.28, (shape.height / 2) * 0.28);
      dot.setAttribute("data-role", "odot-dot");
      g.appendChild(dot);
      return g;
    }
    case "boxcross": {
      const g = document.createElementNS(SVG_NS, "g");
      const hx = shape.width / 2;
      const hy = shape.height / 2;
      g.appendChild(rect(shape.width, shape.height));
      g.appendChild(line(-hx, -hy, hx, hy));
      g.appendChild(line(-hx, hy, hx, -hy));
      return g;
    }
    case "arrow": {
      // Arrow pointing along +x. Tip at (+width/2, 0); base at -width/2
      // with full height extent.
      const arr = document.createElementNS(SVG_NS, "path");
      const hx = shape.width / 2;
      const hy = shape.height / 2;
      arr.setAttribute(
        "d",
        `M ${-hx},${hy} ${hx},0 ${-hx},${-hy} ` +
          `c ${hx / 4},${hy / 2} ${hx / 4},${2 * hy - hy / 2} 0,${2 * hy} z`,
      );
      return arr;
    }
  }
}

/** Centered ellipse with the given half-axes. */
function ellipse(rx: number, ry: number): SVGEllipseElement {
  const e = document.createElementNS(SVG_NS, "ellipse");
  e.setAttribute("cx", "0");
  e.setAttribute("cy", "0");
  e.setAttribute("rx", String(rx));
  e.setAttribute("ry", String(ry));
  return e;
}

/** Centered rectangle of the given full dimensions. */
function rect(width: number, height: number): SVGRectElement {
  const r = document.createElementNS(SVG_NS, "rect");
  r.setAttribute("x", String(-width / 2));
  r.setAttribute("y", String(-height / 2));
  r.setAttribute("width", String(width));
  r.setAttribute("height", String(height));
  return r;
}

/** Convenience: a stroked line as a <line> element. */
function line(x1: number, y1: number, x2: number, y2: number): SVGLineElement {
  const ln = document.createElementNS(SVG_NS, "line");
  ln.setAttribute("x1", String(x1));
  ln.setAttribute("y1", String(y1));
  ln.setAttribute("x2", String(x2));
  ln.setAttribute("y2", String(y2));
  return ln;
}

/**
 * Returns the point at fraction `t` of a polyline's total arc length, plus the
 * tangent direction there (degrees from +x). `t` is clamped conceptually to the
 * curve for 0..1; values <0 or >1 EXTRAPOLATE along the first/last segment's
 * direction (so a marker at position −20% or 120% sits on the curve's straight
 * extension, matching the engine's "position may be <0 or >100" contract).
 *
 * The tangent varies CONTINUOUSLY with `t`: not the (piecewise-constant)
 * direction of the segment containing the point — which made a marker's angle
 * step in discrete jumps as its position% moved along a curved/wavy edge — we
 * take a smooth unit tangent at each vertex (the average of its two adjacent
 * segment directions) and interpolate between the two endpoint tangents within
 * the segment. On a straight edge this is exactly the segment direction.
 */
function pointTangentAlong(
  poly: ReadonlyArray<Point2>,
  t: number,
  sampleTangents?: ReadonlyArray<Point2>,
): { x: number; y: number; angleDeg: number } {
  const n = poly.length;
  if (n === 0) return { x: 0, y: 0, angleDeg: 0 };
  if (n === 1) return { x: poly[0]!.x, y: poly[0]!.y, angleDeg: 0 };

  // Per-segment lengths, unit directions (null when zero-length), and total.
  const segLen: number[] = [];
  const segDir: (Point2 | null)[] = [];
  let total = 0;
  for (let i = 0; i + 1 < n; i++) {
    const dx = poly[i + 1]!.x - poly[i]!.x;
    const dy = poly[i + 1]!.y - poly[i]!.y;
    const L  = Math.hypot(dx, dy);
    segLen.push(L);
    segDir.push(L > 0 ? { x: dx / L, y: dy / L } : null);
    total += L;
  }
  if (total === 0) return { x: poly[0]!.x, y: poly[0]!.y, angleDeg: 0 };

  // Unit tangent at a vertex. When the caller passes analytic per-sample
  // tangents (the baseline was sampled WITH tangents — the user's "position +
  // tangent of the baseline" rule), use them directly. Otherwise fall back to
  // the average of the adjacent segment directions (finite difference, just
  // the one segment at the ends). Either way the returned angle is continuous
  // in `t` instead of stepping at every segment boundary.
  const vertexTan = (v: number): Point2 => {
    const analytic = sampleTangents?.[v];
    if (analytic) return analytic;
    const before = v > 0 ? segDir[v - 1] : null;
    const after  = v < segLen.length ? segDir[v] : null;
    const sx = (before?.x ?? 0) + (after?.x ?? 0);
    const sy = (before?.y ?? 0) + (after?.y ?? 0);
    const m  = Math.hypot(sx, sy);
    if (m > 0) return { x: sx / m, y: sy / m };
    return after ?? before ?? { x: 1, y: 0 };
  };

  // Tangent angle (deg) inside segment `seg` at local fraction `f`: interpolate
  // the two endpoint vertex tangents, renormalize, take atan2.
  const tangentDeg = (seg: number, f: number): number => {
    const a = vertexTan(seg);
    const b = vertexTan(seg + 1);
    const g = Math.min(1, Math.max(0, f));
    let tx = a.x + (b.x - a.x) * g;
    let ty = a.y + (b.y - a.y) * g;
    const m = Math.hypot(tx, ty);
    if (m > 0) {
      tx /= m;
      ty /= m;
    }
    return (Math.atan2(ty, tx) * 180) / Math.PI;
  };

  const target = t * total;

  // Before the start: extrapolate backward along the first segment.
  if (target <= 0) {
    const a = poly[0]!;
    const d = segDir[0] ?? { x: 1, y: 0 };
    return {
      x: a.x + d.x * target,
      y: a.y + d.y * target,
      angleDeg: tangentDeg(0, 0),
    };
  }
  // Past the end: extrapolate forward along the last segment.
  if (target >= total) {
    const b    = poly[n - 1]!;
    const last = segLen.length - 1;
    const d    = segDir[last] ?? { x: 1, y: 0 };
    const over = target - total;
    return {
      x: b.x + d.x * over,
      y: b.y + d.y * over,
      angleDeg: tangentDeg(last, 1),
    };
  }
  // Walk segments until we pass `target`.
  let acc = 0;
  for (let i = 0; i < segLen.length; i++) {
    const L = segLen[i]!;
    if (acc + L >= target) {
      const a = poly[i]!;
      const b = poly[i + 1]!;
      const f = L === 0 ? 0 : (target - acc) / L;
      return {
        x: a.x + (b.x - a.x) * f,
        y: a.y + (b.y - a.y) * f,
        angleDeg: tangentDeg(i, f),
      };
    }
    acc += L;
  }
  // Numerical fallback: the end point.
  const last = segLen.length - 1;
  return {
    x: poly[n - 1]!.x,
    y: poly[n - 1]!.y,
    angleDeg: tangentDeg(last, 1),
  };
}

/**
 * The marker's shift expressed in SCENE coordinates. When orientToTangent is
 * on, the (shiftX, shiftY) vector is rotated by the baseline tangent angle so X
 * runs along the tangent and Y along the normal; otherwise it is used as-is
 * (standard scene axes). Exported so snap (`markerCenter`) places its point
 * exactly where the marker is drawn.
 */
export function shiftVector(
  marker: Pick<CurveMarker, "shiftX" | "shiftY" | "orientToTangent">,
  tangentDeg: number,
): { x: number; y: number } {
  const dx = marker.shiftX ?? 0;
  const dy = marker.shiftY ?? 0;
  if (!marker.orientToTangent) return { x: dx, y: dy };
  const a = (tangentDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

/**
 * Lays an inline marker along an edge's BASELINE polyline at position% (by arc
 * length), oriented to the baseline tangent there. `baseline` is the sampled
 * curvature curve WITHOUT line-type modulation, so the marker follows the
 * smooth curve, not a wavy/springy decoration nor the straight chord. Honors
 * the marker's orient/angle/shift.
 */
function renderInlineMarker(
  marker: CurveMarker,
  baseline: ReadonlyArray<Point2>,
  opts: {
    register?: PatternRegister;
    hit: boolean;
    /** Analytic per-sample tangents of `baseline`, when available. */
    tangents?: ReadonlyArray<Point2>;
  },
): SVGElement {
  const { x, y, angleDeg } = pointTangentAlong(
    baseline,
    marker.position / 100,
    opts.tangents,
  );

  let angle = marker.angleOffset;
  if (marker.orientToTangent) angle += angleDeg;

  // Shift from the anchor. orientToTangent ON: the axes rotate with the curve
  // tangent (rotating the (shiftX,shiftY) vector by the tangent angle = X along
  // the tangent, Y along the normal). OFF: standard scene axes.
  const { x: sx, y: sy } = shiftVector(marker, angleDeg);

  const g = document.createElementNS(SVG_NS, "g");
  // Translate + rotate only — same NO-SCALE policy as renderNode. Marker
  // dimensions live inside `marker.shape` (rx/ry or width/height), so the
  // stroke stays at its intrinsic width regardless of glyph size.
  g.setAttribute(
    "transform",
    `translate(${x + sx},${y + sy}) rotate(${angle})`,
  );
  // cancelRotationDeg = the marker's own rotation so a pattern fill stays
  // world-oriented despite the marker's rotate(angle).
  g.appendChild(
    glyphVisual(
      marker,
      opts.register
        ? { register: opts.register, cancelRotationDeg: angle }
        : undefined,
    ),
  );
  // Hit shape (live scene only): a SECOND invisible copy of the shape with
  // `fill="transparent"` intercepts pointer events on its fill, so the marker
  // is clickable ONLY inside its real perimeter. It has NO `data-id`, so the
  // click bubbles up to the edge `<g>` (data-id = edge.id) and selects the
  // parent edge. Previews skip it (`hit: false`) to stay pointer-transparent.
  if (opts.hit) g.appendChild(glyphHitShapeElement(marker.shape));
  return g;
}

/* -------------------------------------------------------------------------- */
/* Preview builders (used by the creator tools' ghost previews)               */
/* -----------------------------------------------------------------------------
 * These produce a self-contained, pointer-transparent rendition of what an
 * object will look like, WITHOUT hit shapes, data-id, or pattern <defs> (so
 * they can live in the transient ghost group). Pattern fills degrade to a flat
 * color. The caller positions/rotates the returned group.
 * -------------------------------------------------------------------------- */

/** Editable visual fields of an edge that the preview needs. */
export type EdgePreviewInput = Pick<
  Extract<SceneObject, { type: "edge" }>,
  | "start"
  | "end"
  | "curvature"
  | "angle"
  | "stroke"
  | "lineType"
  | "multiplicity"
  | "markers"
>;

/**
 * Preview of a node glyph (shape + stroke + fill), centered at the origin. The
 * caller translates it to the cursor and applies the node `direction` rotation.
 */
export function buildGlyphPreview(glyph: Glyph): SVGGElement {
  const g = document.createElementNS(SVG_NS, "g") as SVGGElement;
  g.setAttribute("pointer-events", "none");
  g.appendChild(glyphVisual(glyph));
  return g;
}

/**
 * Preview of an edge (the visible line + its markers on the baseline), matching
 * exactly what `renderEdge` would draw — minus the hit path. Markers degrade
 * any pattern fill to flat color (no <defs> in the ghost group).
 */
export function buildEdgePreview(
  scene: Scene,
  edge: EdgePreviewInput,
): SVGGElement {
  const g = document.createElementNS(SVG_NS, "g") as SVGGElement;
  g.setAttribute("pointer-events", "none");

  const angleDeg = edge.angle ?? 0;
  for (const vd of edgeVisibleDs(
    scene,
    edge.start,
    edge.end,
    edge.curvature,
    angleDeg,
    edge.lineType,
    edge.multiplicity,
  )) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", vd);
    applyStroke(path, edge.stroke);
    path.setAttribute("fill", "none");
    path.setAttribute("pointer-events", "none");
    g.appendChild(path);
  }

  const markers = edge.markers ?? [];
  if (markers.length > 0) {
    // Same baseline sourcing as renderEdge: analytic point+tangent samples for
    // an unmodulated line type, points-only baseline (finite-diff tangents)
    // for wavy/springy.
    const analytic = edge.lineType.kind === "straight";
    const samples = analytic
      ? (scene.sampleEdgePath(
          edge.start,
          edge.end,
          edge.curvature,
          angleDeg,
          edge.lineType,
          0,
        ) as unknown as ReadonlyArray<EdgeSampleLike>)
      : null;
    const baseline = samples
      ? samples.map((s) => s.point)
      : (scene.sampleEdgeBaseline(
          edge.start,
          edge.end,
          edge.curvature,
          angleDeg,
          edge.lineType,
          0,
        ) as unknown as ReadonlyArray<Point2>);
    const tangents = samples?.map((s) => s.tangent);
    for (const m of markers) {
      g.appendChild(
        renderInlineMarker(m, baseline, {
          hit: false,
          ...(tangents ? { tangents } : {}),
        }),
      );
    }
  }
  return g;
}

/**
 * Ghost preview of arbitrary scene objects (used by paste placement): the SAME
 * per-object renderers as `paint()`, into one standalone, pointer-transparent
 * `<g>` with its own pattern `<defs>`. Paths resolve their EdgeRefs against the
 * passed `objects`, so a path's member edges must be included in the list. The
 * caller translates the returned group to follow the cursor.
 */
export function buildObjectsPreview(
  objects: readonly SceneObject[],
  scene: Scene,
): SVGGElement {
  const g = document.createElementNS(SVG_NS, "g") as SVGGElement;
  g.setAttribute("pointer-events", "none");
  const defs = document.createElementNS(SVG_NS, "defs");
  g.appendChild(defs);
  let seq = 0;
  const registerPattern: PatternRegister = (pattern, cancelRotationDeg) => {
    const id = `fdg-ghost-pat-${seq++}`;
    defs.appendChild(buildPatternElement(pattern, id, cancelRotationDeg));
    return `url(#${id})`;
  };
  const edgeIndex = new Map<string, EdgeObject>();
  for (const o of objects) if (o.type === "edge") edgeIndex.set(o.id, o);
  for (const o of objects) {
    const el = renderObject(o, edgeIndex, scene, registerPattern);
    if (el) g.appendChild(el);
  }
  return g;
}
