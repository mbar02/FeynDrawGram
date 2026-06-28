/* =============================================================================
 * ui/snap/store.ts — Persistent snap-target store (snapPoints + snapLines)
 * -----------------------------------------------------------------------------
 * The owner's redesign of the snap engine (2026-06-10): instead of
 * re-enumerating targets on every pointer move, the store keeps two LIVE lists,
 * maintained incrementally from the Scene's events:
 *
 *   - snapPoints: { point, deps[] } — every 0-D target an object contributes
 *     (node centers, edge endpoints, marker centers, …) PLUS every isolated
 *     INTERSECTION between two snapLines. `deps` is the list of object ids the
 *     point depends on, so when an object changes or dies, exactly the right
 *     points are dropped. (The grid contributes NO stored points — it's
 *     infinite; the engine handles it lazily at query time.)
 *
 *   - snapLines: { curve, deps[] } — every 1-D curve an object contributes
 *     (segments, arcs, beziers, node borders/ellipses, tangent guide lines…),
 *     again with its dependency ids.
 *
 * INVARIANT: whenever a snapLine is created, it is intersected against every
 * line already in the store (`intersectAll` — ALL crossings, not just one) and
 * each crossing becomes a snapPoint whose deps = union of the two lines' deps.
 * Removing an object drops every point/line that depends on it; an update is
 * remove + re-add. So the set of intersection points is always exactly "every
 * pairwise crossing of the current lines" — computed once per geometry change
 * instead of once per pointer move, and no longer limited to curves that
 * happen to pass within the snap radius (the old engine's blind spot for
 * bezier/ellipse crossings).
 *
 * Only view-option-enabled targets enter the store (targetsForObject filters by
 * `view.objectSnap`); when those flags change the store fully rebuilds. Pan /
 * zoom / grid changes do NOT rebuild (the flags key ignores them).
 *
 * Scale: store maintenance is O(L) intersections per line change and the
 * pairwise rebuild is O(L²) — trivially fine for the tens of curves a diagram
 * holds. The per-pointer-move query (engine.ts) just scans the two lists.
 * ========================================================================== */

import type { Point } from "../../core/geometry.js";
import type {
  Scene,
  SceneEvent,
  SceneObject,
} from "../../generated/wasm/engine.js";
import { mapsToObjects } from "../svg-renderer.js";
import type { ViewState, ViewStateData } from "../view-state.js";
import { intersectAll } from "./intersect.js";
import { targetsForObject } from "./targets.js";
import type { SnapTarget1D } from "./types.js";

/** A stored 0-D snap target. */
export interface SnapPoint {
  readonly point: Point;
  /** "object" = a feature of one object; "intersection" = crossing of lines. */
  readonly kind: "object" | "intersection";
  /** Ids of objects this point depends on (drop the point when one dies). */
  readonly deps: readonly string[];
  readonly label?: string;
  /** View zoom below which this point is ignored at query time (inherited by
   *  an intersection from its gated parent lines — see SnapLine.minZoom). */
  readonly minZoom?: number;
}

/** A stored 1-D snap target. */
export interface SnapLine {
  readonly curve: SnapTarget1D;
  /** Ids of the objects this line depends on. */
  readonly deps: readonly string[];
  /** View zoom below which this line is ignored at query time. Used by node
   *  borders (too small on screen → no border snap): the store is
   *  zoom-independent, so the gate must be resolved per query, not at build. */
  readonly minZoom?: number;
}

export class SnapStore {
  private points: SnapPoint[] = [];
  private lines: SnapLine[] = [];
  /** Serialized objectSnap flags — store rebuilds only when THIS changes. */
  private flagsKey: string;

  constructor(
    private readonly scene: Scene,
    private readonly viewState: ViewState,
  ) {
    this.flagsKey = serializeFlags(viewState.get());

    // Scene events keep the store incremental. serde-wasm-bindgen emits the
    // event struct as a JS Map; normalize before reading fields.
    scene.subscribe((raw: unknown) => {
      this.onSceneEvent(mapsToObjects(raw) as SceneEvent);
    });

    // ViewState fires on every pan/zoom too — only the objectSnap flags
    // matter here, so compare a serialized key and rebuild on real changes.
    viewState.subscribe((s) => {
      const key = serializeFlags(s);
      if (key !== this.flagsKey) {
        this.flagsKey = key;
        this.rebuild();
      }
    });

    this.rebuild(); // covers anything already in the scene at construction
  }

  /** All stored 0-D targets (object points + line×line intersections). */
  allPoints(): readonly SnapPoint[] {
    return this.points;
  }

  /** All stored 1-D targets. */
  allLines(): readonly SnapLine[] {
    return this.lines;
  }

  /* -------- incremental maintenance --------------------------------------- */

  private onSceneEvent(e: SceneEvent): void {
    if (e.kind === "added") {
      this.addObjectById(e.id);
    } else if (e.kind === "removed") {
      this.dropDeps(e.id);
    } else {
      // updated: re-derive that object's contributions from scratch. Dropping
      // by dep also kills its lines' intersections; re-adding the lines
      // re-intersects them against everything still in the store.
      this.dropDeps(e.id);
      this.addObjectById(e.id);
    }
  }

  private rebuild(): void {
    this.points = [];
    this.lines = [];
    const objects = (Array.from(this.scene.listObjects()) as unknown[]).map(
      (o) => mapsToObjects(o) as SceneObject,
    );
    for (const obj of objects) this.addObject(obj);
  }

  private addObjectById(id: string): void {
    const raw = this.scene.getObject(id);
    if (raw == null) return; // e.g. an `updated` for an object that just died
    this.addObject(mapsToObjects(raw) as SceneObject);
  }

  /** Adds an object's contributions (filtered by the view's objectSnap). */
  private addObject(obj: SceneObject): void {
    const view: ViewStateData = this.viewState.get();
    const { p0, p1 } = targetsForObject(obj, view, this.scene);
    for (const t of p0) {
      this.points.push(makePoint(t.point, "object", [obj.id], t.label));
    }
    for (const c of p1) {
      this.addLine(
        c.minZoom === undefined
          ? { curve: c.target, deps: [obj.id] }
          : { curve: c.target, deps: [obj.id], minZoom: c.minZoom },
      );
    }
  }

  /**
   * Adds a line and materializes its crossings with every line already stored
   * (the store invariant). Same-object pairs are included on purpose: e.g. the
   * border segments of a box node cross at its corners — useful snap points.
   * An intersection inherits the STRICTER (max) of its parents' zoom gates: it
   * only makes sense while both parent curves are snappable.
   */
  private addLine(line: SnapLine): void {
    for (const other of this.lines) {
      for (const x of intersectAll(line.curve, other.curve)) {
        const minZoom = maxGate(line.minZoom, other.minZoom);
        this.points.push(
          makePoint(
            x,
            "intersection",
            dedupe([...line.deps, ...other.deps]),
            `${labelOf(line.curve)} × ${labelOf(other.curve)}`,
            minZoom,
          ),
        );
      }
    }
    this.lines.push(line);
  }

  /** Drops every point and line that depends on `id`. */
  private dropDeps(id: string): void {
    this.points = this.points.filter((p) => !p.deps.includes(id));
    this.lines = this.lines.filter((l) => !l.deps.includes(id));
  }
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

/** Conditional-field construction (exactOptionalPropertyTypes-safe). */
function makePoint(
  point: Point,
  kind: SnapPoint["kind"],
  deps: readonly string[],
  label: string | undefined,
  minZoom?: number,
): SnapPoint {
  return {
    point,
    kind,
    deps,
    ...(label !== undefined && { label }),
    ...(minZoom !== undefined && { minZoom }),
  };
}

/** The stricter (max) of two optional zoom gates; undefined = no gate. */
function maxGate(
  a: number | undefined,
  b: number | undefined,
): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

function labelOf(curve: SnapTarget1D): string {
  return curve.label ?? curve.shape;
}

function dedupe(ids: string[]): string[] {
  return [...new Set(ids)];
}

/** The slice of ViewState the store's contents depend on. */
function serializeFlags(s: ViewStateData): string {
  return JSON.stringify(s.objectSnap);
}
