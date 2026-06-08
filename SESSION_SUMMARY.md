# FeynDrawGram v2 — Session handover summary

This document is meant to fully bootstrap a new chat session without re-deriving
context. It captures: what the app is, how it's built, what's done, what's
deferred, and the working agreements with the project owner.

---

## 1. App overview

**FeynDrawGram v2** is a web app for drawing Feynman diagrams. The deliverable
is twofold: an interactive editor where the user composes a diagram, and an
**exporter** that turns the diagram into source code for two typesetting
systems — **LaTeX (TikZ)** and **Typst (CeTZ)**. The export pipeline is the
project's reason to exist: physicists draw faster in a GUI than in raw TikZ.

The repo lives in `~/builds/sito/feyndrawgram/` (working branch: `v2`). The
app code is under `webapp/`. There is also a Rust engine under
`webapp/engine/` compiled to WASM.

The owner (Tino) writes in Italian; the codebase is **English-only** (code,
comments, UI labels). Conversation is bilingual.

## 2. Working agreements with the owner

These are not "rules" — they're things that came up explicitly and that
future sessions should respect.

- **Single source of truth (UFDV / DRY)**: any duplication must be justified.
  Defined types in one place, derived everywhere else. When you spot drift,
  fix it at the source.
- **Code split into focused files** for maintainability ("ordinato e diviso
  opportunamente"). The owner explicitly favors this even at the cost of
  several small files over one big one.
- **`/** */` is for documentation, not generic comments**. Use `//` for
  inline notes. The doc style is light: explain *why*, not *what the code
  obviously does*.
- **The menubar (File, Edit, …) lives in `index.html` AT BUILD TIME**, not
  generated at runtime. The owner corrected this explicitly. Build-time
  codegen is fine; runtime menu generation is not.
- **No emojis** in code unless asked. Italian or English in conversation;
  English in code.
- **Don't run filesystem-mutating tests inside the sandbox** when working on
  the owner's machine state. Instead, hand the owner exact commands to run.
- **Tasks list is for tracking**, not for narration. Mark `in_progress` when
  starting, `completed` when done; don't leave stale.
- **When something works**, the owner says so explicitly. Until then,
  assume it's broken and verify with `tsc` + `npm run build:wasm`.
- **"Bezier was never in the plan"**: the curvature of an edge is a circular
  arc parametrized by `sagitta`. Bezier exists as an opt-in alternative.
- **Path is a list of references to existing scene edges**, not a list of
  inline edge geometries. Deleting an edge strips it from every path.

## 3. Architecture

### 3.1 Two-language model

The app is split sharply between **Rust** (the engine, compiled to WASM) and
**TypeScript** (the UI shell).

- **Rust owns the model and the domain logic**: the data types (Node, Edge,
  Text, Path, plus the value types Color, Stroke, Filling, Pattern, LineType,
  Multiplicity, Glyph, CurveMarker, EdgeRef, Curvature, Tangent), the scene
  state, the selection, the undo/redo history, gesture grouping.
- **TypeScript owns the UI**: DOM, menus, toolbar, side panel, canvas SVG,
  input handling, rendering.
- **Bridge**: `wasm-bindgen` + `tsify` + `serde-wasm-bindgen`. tsify
  auto-generates the TS types from Rust struct/enum definitions, so the
  TypeScript types are derived — never duplicated.

### 3.2 Single source of truth chain

The model definitions in Rust feed everything else:

```
engine/src/values.rs + objects.rs       (Rust, source of truth)
  → wasm-pack + tsify                   (generates...)
  → ts/generated/wasm/engine.d.ts       (TS types)
  → ts/core/values.ts                   (re-exports from engine.d.ts)
  → ts/core/objects.ts (defineSchema)   (used by PropertyPanel UI)
```

A failed sync between `ts/core/values.ts` and the generated `.d.ts` caused a
late-stage bug ("dashdot" vs "dashDot"). The fix was to make `ts/core/values.ts`
a thin re-export of the generated types. **Do not reintroduce hand-written
copies of these types.**

### 3.3 Event-driven UI

The WASM `Scene` exposes a subscribe/notify API:

```ts
scene.subscribe(callback) → token
scene.unsubscribe(token)
```

Every mutation emits one of three event kinds: `added`, `removed`, `updated`,
each with an `id`. The UI subscribes once and reacts.

**Subtle but important**: notifications are dispatched via `queueMicrotask`
from Rust into a small `inline_js` shim (`engine/src/events.rs`). Without this,
a listener that touches Scene synchronously would trigger wasm-bindgen's
"recursive use of an object" error (aliased `&mut self`).

### 3.4 Patch-typed updates

The UI never mutates objects field-by-field over the boundary. Instead it
sends a **typed patch struct** per object kind (`NodePatch`, `EdgePatch`,
`TextPatch`, `PathPatch`), with every field `Option<T>`. The engine's
`update_node`/`update_edge`/etc. methods merge the patch. Pros: one round
trip per change, type safety end-to-end, undo can store and reverse patches.

### 3.5 History (undo/redo)

Lives in `engine/src/history.rs`. `enum Command { Created { snapshot } |
Removed { snapshot, path_refs_dropped } | Updated { changes: Vec<ObjectChange> } }`.

- **Created**: undo removes; redo re-adds the snapshot.
- **Removed**: undo re-adds; also restores any `EdgeRef`s stripped from paths
  when an Edge was removed (`DroppedEdgeRef { path_id, index, edge_ref }`).
- **Updated**: holds a forward + backward patch for each touched object;
  undo applies backward, redo applies forward.

**Gestures**: `scene.beginGesture()` / `endGesture()` accumulate updates
between them into a single Command, so a drag is one undo step. The
backward patch is captured **once per (object, field)** at the first touch
during the gesture; subsequent touches only update the forward, never the
backward.

### 3.6 Selection handles

**Files**: `ts/ui/handles/types.ts`, `geometry.ts`, `overlay.ts`, `drag.ts`.

When exactly ONE object is selected, interactive handles appear in the `#fdg-handles` SVG group (sits between `#fdg-scene` and `#fdg-ghost`; shares the same pan+zoom transform from `CanvasViewport`). Handle circles are placed in scene coordinates with radius `HANDLE_R_PX / zoom` so they appear as a constant 5 px in screen space regardless of zoom.

**Handle kinds** (discriminated string union `HandleKind`):
- `text-origin` — the anchor `position` of a Text; drag = translate (Shift → H/V/45°/135° snap).
- `node-center` — center of a Node; drag = translate (Shift → cardinal).
- `node-axis-px/nx/py/ny` — four axis tips of a Node's glyph. Normal drag: sets both size (distance from center) and direction (angle from center) simultaneously. Shift: dominant axis wins — if radial ≥ tangential, pure resize; otherwise pure rotate snapped to 45°. **Hidden when the node is too small on screen** (`nodeInteractiveAtZoom`, see §3.12): only `node-center` is shown, since the axis handles would overlap and be unusable at that scale. The overlay does this filtering (`handles/overlay.ts`); geometry stays pure.
- `edge-start` / `edge-end` — edge endpoints. Move endpoint (keep sagitta). Endpoints closer than 2 scene units → full circle (`sagitta = CIRCLE_RADIUS = 30`). **Arc mode + Shift → SLIDE this endpoint along the fixed supporting circle** (center + radius fixed), the OTHER endpoint stays → changes the arc's central angle (opens/closes it). New sagitta derived from the new arc-midpoint via `sagittaFromArcMid` (supports |sagitta|>r for arcs past a semicircle, so the arc can open toward a full circle); original sweep direction preserved. Endpoints meeting → full circle of the same supporting radius; below 3% straight threshold → straight. (Changed 2026-06-06 from the old "rigid-rotate both endpoints", which was the reported bug.) Coordinates are recomputed geometrically — NO SVG rotation primitive (owner requirement). Alt on a **straight** edge → convert to Bezier first, then drag the corresponding tangent handle. **Alt on a TRUE arc is a no-op for conversion** (direct arc → bezier is forbidden by owner spec — see below); it falls through to the normal endpoint drag.

**Forbidden transition: arc → bezier directly.** The Alt+endpoint shortcut only converts a STRAIGHT edge to Bezier, gated on the same `|sagitta| < ARC_STRAIGHT_RATIO·chord` straightness test used everywhere else. To turn a curved arc into a Bezier the user must either (a) pick Bezier from the curvature dropdown, or (b) first flatten the arc to a straight segment (drag the midpoint/center until it snaps to `sagitta 0`) and THEN Alt-drag an endpoint. Rationale: a direct arc → bezier mapping is ambiguous given how the modifier keys drive endpoint editing. Enforced in `drag.ts` `tryStartDrag` (fixed 2026-06-06).
- `edge-mid` — arc midpoint (arc mode) or chord midpoint (straight mode). Normal: projects cursor onto the perpendicular bisector of the chord → changes sagitta. `|sagitta| < 3% chord` → snap to straight (sagitta 0). Shift → rotate arc keeping center fixed. Alt → rotate around start endpoint. Alt+Shift → rotate around end endpoint. Full-circle: moves radially from anchor → changes radius.
- `edge-arc-center` — center of the supporting circle (arc mode). Normal: projects cursor onto perp bisector → changes sagitta. Shift → translate whole arc in H/V/45°/135°. Alt/Alt+Shift → rotate around start/end. Full-circle: moving the center translates the whole circle (Shift → cardinal).
- `edge-tan-start` / `edge-tan-end` — Bezier tangent control points; drawn as open circles with a connecting line to their anchor endpoint. Drag sets angle + length. Shift: snaps to H/V/45°/135°/chord/perp-to-chord, **plus** tangent directions from any other edge whose endpoint is within 15 scene units of the anchor (G1-continuity snap): Bezier → explicit start/end tangent angle; arc → both perpendiculars to the arc radius at that point; straight → chord direction. Both tangents below 3% chord length AND both angles within 5° of the chord → convert to straight (`sagitta 0`).

**Full circle**: when start==end, edge is rendered as two semicircle SVG `A` commands (fixed in `svg-renderer.ts`'s `curvatureSubpathD`). Handles: anchor (start/end), top of circle, arc center.

**Architecture**:
- `HandleOverlay` — subscribes to scene + selection + viewState; repaints `#fdg-handles` whenever any changes. Destroyed with the app. Wire: `HandleOverlay(scene, refs.handlesGroup, selection, viewState)`.
- `HandleDragController` — stateless w.r.t. pointer capture; `SelectTool` manages that. API: `tryStartDrag(p, ev): boolean`, `isDragging(): boolean`, `updateDrag(p, ev)`, `commitDrag()`, `cancelDrag()`. Calls `scene.beginGesture()` / `endGesture()` so each drag is one undo step. Takes a snapshot of the object at drag-start and computes all updates as snapshot+delta. Alt+endpoint on a straight/arc edge calls `updateEdge({ curvature: bezier })` immediately, then pivots to dragging the tangent.
- `SelectTool` — four interactions: (1) click-select; (2) shift-toggle; (3) **drag-to-move**: pointer-down on any selected object (not handle) → tracks `objMove` state; if pointer moves ≥ 2 scene units, `beginGesture()` and translates ALL selected objects each frame using snapshot+delta (nodes: `center`; edges: `start`/`end`; texts: `position`; paths: skipped). Pointer-up commits or cancels. If the clicked object was already part of a multi-selection, selection collapse is DEFERRED to pointer-up (so drag moves the whole group, not just one); (4) rubber-band on empty canvas. Priority order: handle drag > obj move > rubber-band.

**Sagitta geometry helpers** (all in `geometry.ts`, exported):
- `perpCCW(start, end)` — unit vector 90° CCW of chord.
- `arcMidpoint(start, end, s)` = `midChord + s × perpCCW` (positive s → bulge in +perpCCW direction, matching renderer and ArcTarget).
- `arcCenter(start, end, s)` = `arcMid − sign(s) × r × perpCCW` (center is on the OPPOSITE side from the bulge).
- `sagittaFromArcMid` / `sagittaFromCenter` — inverse functions.

**Sign convention**: `positive sagitta = arc bulges in the +perpCCW direction`. For a left-to-right chord, perpCCW = (0, +1) = downward in SVG, so positive s places the arc BELOW the chord. All three codepaths agree: renderer (`sweep = s > 0 ? 0 : 1` → CCW on screen → below for rightward chord), ArcTarget (`midPx = mx + s·px`), and geometry.ts handles (`mid + s·perp`). An earlier bug had geometry.ts using `mid − s·perp` (wrong sign throughout arcMidpoint / arcCenter / sagittaFromArcMid / sagittaFromCenter), causing handles to appear on the opposite side from the arc. Fixed 2026-06-06.

### 3.7 Rendering

`ts/ui/svg-renderer.ts`. The SVG has two groups: `#fdg-scene` (committed
objects) and `#fdg-ghost` (tool previews). The renderer subscribes to scene
events and **fully repaints `#fdg-scene` on each event** ("naive" approach).
This is intentional and was discussed: the bottleneck is not the rendering
itself but the WASM boundary; granular diffing was deferred. Each rendered
object has `data-id` and `pointer-events="bounding-box"` (so the whole
visual area is clickable, including hollow shapes).

**Selection highlight.** Selected objects receive the `fdg-selected` class
on the top-level SVG element they render to; CSS in `canvas.css` styles the
class at `opacity: 0.5`. The renderer ALSO subscribes to the selection
model's `onSelectionChange` — selection is not part of the Scene's per-object
event bus (added/removed/updated), so a pure selection change would not
otherwise trigger a repaint. The renderer takes a small structural
`RendererSelection` interface (`getSelection` + `onSelectionChange`) instead
of the concrete `WasmSelectionModel` so it stays decoupled.

**Pattern fills (2026-06-06).** A `Filling::Pattern` is realized as a real
SVG `<pattern>` def, not a flat-color fallback. `paint()` mints a fresh
`<defs>` at the top of the cleared scene group and hands the renderers a
`registerPattern(pattern, cancelRotationDeg) → "url(#id)"` closure;
`applyFilling` calls it for the visible shapes of nodes / markers / paths
(hit shapes still use `fill="transparent"`). Because paint() rebuilds the
whole group every time, these per-instance defs are garbage-collected with
the previous paint — no manual cleanup, no id collisions. Tiles use
`patternUnits="userSpaceOnUse"` (so `size`/`spacing` are scene units, like
the grid) and `patternTransform="rotate(angle − cancelRotationDeg)"`: the
`angle` sets the WORLD orientation, and `cancelRotationDeg` (= the
node/marker `direction`, 0 for paths) cancels the owner group's own
`rotate(direction)` so the hatching/checker stays globally oriented rather
than spinning with the shape. The four `PatternKind`s already in the Rust
model are all rendered (`buildPatternElement` in `svg-renderer.ts`):
  - `lines`       — parallel bands, thickness `size`, period `size+spacing`;
  - `crosshatch`  — the same bands in both tile axes (perpendicular families);
  - `dots`        — disc of diameter `size`, period `size+spacing`;
  - `checkerboard`— two `size`×`size` squares on the diagonal of a `2·size`
                    tile (`spacing` unused here).
The `background` color paints the whole tile first; the motif (`color`) sits
on top, so the background shows between decorations (transparent background
lets what's under the shape show through). No new model variants were
needed — the user's requested "linee parallele / fasci perpendicolari /
scacchiera" map onto the existing `lines` / `crosshatch` / `checkerboard`.

### 3.8 Canvas input dispatch

`ts/ui/canvas-input.ts` + `ts/ui/tools/*.ts`. A `ToolHandler` interface
(`onPointerDown/Move/Up`, `onKey`, `onDeactivate`). `CanvasInput` attaches
listeners to the `<svg>`, translates client→SVG coords, dispatches to the
active handler. The active handler is set when the toolbar emits a tool
change.

Implemented tools: `SelectTool`, `NodeTool`, `EdgeTool`, `TextTool`,
`PathTool`. The PathTool's UX matches the owner's spec: clicks on existing
edges build a chain of `EdgeRef`s with `reversed` flag auto-computed by
nearest-endpoint heuristic.

### 3.9 Property panel + composite editors

**Row layout: label-on-top, control-below.** Each row in the property panel
(and each sub-row inside composite editors) stacks vertically — the label
appears above its control. This keeps the panel usable at narrow widths and
lets composite editors (stroke, filling, pattern, …) take the full panel
width without horizontal overflow. CSS classes `.fdg-prop-row` and
`.fdg-composite-row` are simple flex columns.


`ts/ui/propertypanel.ts` reads field metadata from the schema, intersects
shared fields across multi-selection, and routes composites to dedicated
editors in `ts/ui/composites/*.ts`. The editors follow a uniform
`CompositeEditor<T>` interface (`element`, `getValue`, `setValue`,
`onChange`). When any sub-control changes, the editor emits the **full**
composite value; the panel forwards it as a single-field patch to the
engine.

Editors built: ColorEditor, StrokeEditor, FillingEditor, PatternEditor,
LineTypeEditor, CurvatureEditor, MultiplicityEditor, MarkersEditor,
EdgesEditor, GlyphShapeEditor.

**Commit convention — text/number fields commit on `change`, NOT `input`
(2026-06-06 fix).** `applyProperty` mutates the engine and fires the panel's
`onSelectionChange`, which triggers a FULL panel re-render (`innerHTML = ""`
rebuilds every control). If a number/text input committed on every keystroke
(`input`), the field would be destroyed mid-typing and lose focus — you
couldn't enter a multi-digit number. So all free-text/number inputs in the
composite editors listen on `"change"` (Enter or blur). Click-driven controls
(select, checkbox, palette swatch) commit immediately on their own
`change`/click — that's the desired behavior ("the click IS the edit"). The
rule is documented on `numberInput` in `controls.ts`. (Deeper fix — granular
panel updates that preserve focus — is still future work; for now the panel
re-renders wholesale on each commit.)

**ColorEditor is a custom RGBA popover** (`color-editor.ts`), NOT the native
`<input type=color>` (which is RGB-only and can't edit alpha). A trigger
swatch (color over an alpha checkerboard) opens a `position: fixed` popover
portaled to `<body>` (so the panel's `overflow:hidden` can't clip it),
offering: a 16-color discrete palette (`DISCRETE_PALETTE_16` in `core/color.ts`),
an alpha slider, an editable **RGBA / hex** code field, an editable **CMYKA**
code field (conversions + `parseCmyka`/`formatCmyka` in `core/color.ts`; cmyk
channels are percentages 0..100, alpha 0..1, naive device conversion — no ICC),
and an **eyedropper** to sample any already-drawn color via the native
`EyeDropper` API (button hidden when the browser lacks it; sampling keeps the
current alpha since EyeDropper reports opaque sRGB). The popover closes after
each commit (consequence of the wholesale panel re-render). The flat `color`
schema field is routed through this same editor via `buildCompositeEditor`, so
alpha/palette/codes/eyedropper are available everywhere a color is edited; the
old inline native-picker path in `buildInput`/`readInput` was removed.

### 3.10 Layers panel

`ts/ui/layers-panel.ts`. Subscribes to Scene events + selection changes;
shows one row per scene object (top = highest z-index). Click selects;
shift-click toggles.

### 3.11 Side panel layout (collapsible accordion) — `sidepanel-layout.ts` (2026-06-06)

`ts/ui/sidepanel-layout.ts` (`SidePanelLayout`) is ONE coordinator for the
whole stack of sections (View Options, Properties, Layers — generalizes to any
N), because the behavior is global. Replaced the old per-handle
`SidepanelSplitter` (now dead — see §8). Owner spec:

- **Clickable headers toggle collapse/expand.** A collapsed section shows only
  its header bar, in its FIXED top→bottom position. Open sections fill the
  leftover space. When ALL are collapsed the headers stack at the top, empty
  space below (a plain flex-start column — "titles anchored at the top").
- **One resize handle per boundary.** Dragging a handle moves space between
  the nearest OPEN section ABOVE it and the nearest OPEN section BELOW it,
  skipping collapsed ones in between (so with `[open][collapsed][open]` the
  handle on either side of the collapsed one acts as the open↔open boundary).
  The SUM of all heights stays constant — only that boundary moves. A handle
  with no open section on one side is inert: non-draggable, with the grip
  dimmed and the resize cursor dropped (`.fdg-splitter.is-inert`). It stays
  VISIBLE so the boundary is still marked.
- **Drag a section below 60px → it collapses** (`MIN_SECTION_PX`); the gesture
  then ends.

**Sizing model — flex-grow weights.** Open section = `flex: <weight> 0
<HEADER_PX>px` — flex-basis = the header height (30px) and shrink = 0 so the
HEADER NEVER CLIPS; the leftover (container − every section's header − the
handles) is distributed by `grow` = weight. Collapsed = `flex: 0 0 30px` +
body `display:none` (header height only); handles = `flex: 0 0 6px`.
Proportional redistribution on collapse/expand is AUTOMATIC: the other open
sections keep their weights, so their relative sizes are preserved (Σweight
changes, each share `w/Σ` scales together). A resize transfers weight between
ONLY the two bracketing open sections (their combined weight kept constant, so
everyone else is untouched); the px→weight conversion is measured live from
rendered body heights (`applyBoundary`, shared by drag and keyboard). Default
weights 2 : 3 : 2 (the former 2/7 — 3/7 — 2/7 split). `.fdg-panel-section__body`
is `flex:1 1 0; min-height:0` so it fills the open section and scrolls; the
header gets a chevron (`::after`, rotates on `.is-collapsed`).

Persistence: NONE (reload restarts at the default weights, all open), per
owner choice. Keyboard a11y: ArrowUp/Down on a focused handle nudges the
boundary by 16px (`onSplitterKey`, same `applyBoundary` path as the drag).

### 3.12 View state & snap (in progress)

The editor keeps a small **view-state** store at `ts/ui/view-state.ts`:
zoom, pan, grid settings (step + visibility + which grid family acts as snap
target), object-snap flags (a set of independent toggles, one per category
of scene-derived target), and the two snap thresholds (`large` for notable
points, `small` for finer alignment, both in screen pixels). The store is
persisted in `localStorage` under key `fdg.viewState.v1` so editing
preferences survive reloads, and exposes a subscribe/notify API so the
renderer, viewport controller, snap engine, and view-options panel each
react to changes independently.

The view state intentionally lives in TypeScript, NOT in the WASM engine,
because it is not part of the scene document — it must not travel inside
the exported JSON / SVG / TikZ.

**Viewport (pan + zoom).** `ts/ui/canvas-viewport.ts` owns the camera. It
listens for wheel, middle-button drag, and Space+drag on the SVG, writes
the result to `ViewState.zoom` / `ViewState.pan`, and reflects those values
back to the DOM as a single `transform="scale(zoom) translate(pan)"` on
BOTH `#fdg-scene` and `#fdg-ghost`. Input idioms:
- bare wheel → pan (deltaX/deltaY; touchpad horizontal scroll included);
- Ctrl/Cmd + wheel → zoom centered on the pointer (browsers synthesize
  ctrlKey on touchpad pinch, so pinch-to-zoom lands here automatically);
- middle-button drag, Space + left drag → pan;
- Shift + wheel → left to the browser (horizontal scroll).
Zoom is clamped to [0.05, 20] by ViewState.update; the pan correction in
`zoomAt` uses the clamped value so the cursor stays fixed at the zoom
limits too. Zoom-at-pointer math: with the transform `scale(zoom) ·
translate(pan)`, holding the scene point under the cursor through a
zoom change gives `pan_new = k · pan_old + scenePoint · (k - 1)` where
`k = zoom_old / zoom_new`. An earlier version missed the `k · pan_old`
term and drifted the view around the scene origin instead of the
cursor.

`fitPageInView(widthFraction = 0.8, obstruction?)` frames the A4 page
(centered at scene origin) so its WIDTH spans `widthFraction` (default 80%)
of the **USABLE** canvas, centered in it. Usable = the SVG client rect with
its right edge clipped to the left edge of `obstruction` (the overlay side
panel, `refs.sidepanel`). This is the key fix (2026-06-06): the SVG is
FULL-WIDTH and the side panel floats over its right ~260px, so framing
against the whole SVG left the page visually pushed right by ≈ half the
panel width ("spostato a destra di ~1 quadretto"). Now it lands in the part
the user can actually see.

**Measured empirically, NOT from the viewBox.** Reads the live
`getScreenCTM()` (px-per-scene-unit `scale0`) + `getBoundingClientRect()`s.
Zoom = current zoom × (wantedScale / scale0) — the ratio of "how much scale
we want" (page = `widthFraction`·usableWidth) to "how much we have". Pan is
then solved so scene origin lands on the usable centre, recovering the fixed
viewBox→client translate from the CTM (`T = ctm.e − scale0·pan0`). Working
from the real CTM is robust to the viewBox, the `xMidYMid meet` letterbox,
and any layout offset — no assumptions. Since A4 is portrait the page is
taller than the canvas at this zoom and extends symmetrically above/below
(expected). Called at boot from `main.ts` when ViewState looks fresh
(zoom 1, pan 0,0); a stored view is preserved otherwise. Falls back to the
full SVG when the panel is hidden/collapsed.

**Client → scene coordinate mapping.** Tools and the statusbar receive
coordinates already in scene space. The conversion goes through
`sceneGroup.getScreenCTM()` (which includes the viewport's pan+zoom), so
no tool ever sees the camera; this is why `CanvasInput` now takes the
scene group as a constructor argument.

**Tool preview ghosts.** Tools that PLACE something on the canvas show a
faint preview at the (already-snapped) cursor position so the user
sees the eventual outcome before clicking:
- NodeTool: faint stroked circle (radius 8 in scene units, matching
  the renderer's default node geometry) while idle; a dashed bounding
  rectangle while dragging to size (see below);
- EdgeTool: faint dashed line from first click to the current cursor;
- PathTool: faint dashed line from the current chain end to the
  cursor plus a small dot at the chain end.

Ghosts live in `#fdg-ghost` and are cleared on `onDeactivate`. Because
they receive their position through `CanvasInput.toScene`, snap is
inherited for free.

**NodeTool — click vs drag (2026-06-06).** The NodeTool creates on
pointer-UP now (so it can tell a click from a drag). A plain click places a
default-sized node at the (snapped) point. A DRAG creates a node whose
CIRCUMSCRIBED rectangle equals the rectangle whose diagonal is the pointer
path: `center = midpoint(down, up)`, `width = |dx|`, `height = |dy|`; both
corners are snapped. The drag size overrides the shape's dimensions while
keeping whatever KIND the active preset / default gave it (`sizedShape` reads
the just-created node's shape kind: ellipse → rx/ry = w/2,h/2; others →
width/height). Pointer capture is taken on down so the drag survives leaving
the SVG. Threshold `NODE_DRAG_THRESHOLD = 2` scene units (matches SelectTool).

**View Options panel (`ts/ui/view-options-panel.ts`).** Top section of the
sidebar, always visible. Three grouped blocks: Grid (visible toggle, fine
step, coarse step, snap-to-grid radio with options none/fine/coarse),
Snap to objects (checkboxes — node centers, **node borders**, edge endpoints,
edge midpoints, points along curves, marker centers, Bezier tangent lines),
Snap radius (single number input, in screen pixels). The panel subscribes
to ViewState so external changes (boot-time localStorage restore, future
shortcuts/presets) flow back into the controls without a manual re-render
path. Layout reuses the property panel's label-above-control rows.

**Grid + A4 page (`ts/ui/canvas-grid.ts`).** Two layers of background
decoration live in the dedicated `#fdg-grid` group: the A4 page rect
(595×842 scene units, centered at origin, toggled by `pagePreview`) at
the bottom, then the grid above it. The page is purely visual: not
selectable, not a snap target. Grid steps are FIXED in ViewState (`11.9`
fine, `59.5` coarse) — no user control beyond visibility and snap mode.
Two SVG `<pattern>`s in `<defs>` (fine + coarse) rendered as backgrounds
inside `#fdg-grid` — a dedicated `<g>` that
sits BELOW `#fdg-scene` and `#fdg-ghost`, parallel to them, NOT inside
`#fdg-scene`. An earlier version kept the grid inside `#fdg-scene` and
re-mounted it via a microtask after each renderer repaint; that approach
raced against the renderer and produced visible flicker on rapid edits,
so the grid was moved to its own group. The viewport applies the same
pan+zoom transform to all three groups, so the grid stays aligned with
the scene and zooms with it. The patterns use
`patternUnits="userSpaceOnUse"`, anchoring their tiling at scene origin
(0,0), so the grid lines pass through (0,0) and feel attached to the
world during pan. The two background rects cover exactly the currently
visible scene rectangle, computed by inverting
`sceneGroup.getScreenCTM()` at the four corners of the SVG client rect.
A `ResizeObserver` on the SVG catches every size change of the canvas
(window resize, side panel open/close, …) — `window.resize` alone is not
enough because it doesn't fire on internal layout changes. Grid stroke
color goes through CSS variable `--fdg-color-grid` via inline `style`
(presentational SVG attributes don't resolve CSS variables in all
browsers).

**Snap engine (`ts/ui/snap/`).** Single positional engine. Two interfaces:

- `SnapTarget0D` carries a fixed scene-space point (node centers, edge
  endpoints, edge midpoints, marker centers, text positions);
- `SnapTarget1D` exposes `closest(p) → {distance, foot, t}` (perpendicular
  projection with parametric coordinate) plus a stub `intersect(other,
  near)` for 5b. Concrete primitives are `LineTarget` (infinite line),
  `SegmentTarget` (finite segment), `ArcTarget` (circular arc with signed
  sagitta) — closed-form math in `primitives.ts`. A future `BezierTarget`
  will implement the same contract via subdivision+Newton (5c).

`engine.ts` exposes `computeSnap(p, view, scene) → SnapResult`. The
THRESHOLD is in SCREEN pixels (`view.snapThreshold`) and is divided by
zoom EXACTLY ONCE per call to get a scene-unit radius — so the snap
"feel" is constant across zoom levels, and zooming in lets the user
snap with finer precision. The same radius applies uniformly to every
candidate (including grid lines, which are 1-D targets like any other,
marked `isGrid: true`).

Decision rules (first match wins):

  1. Pull every target (0-D + 1-D) within `radius`. Grid contributes
     two 1-D lines (the verticale + orizzontale nearest the pointer)
     when `gridSnap !== 'none'`.
  2. Any 0-D in range → nearest 0-D wins (endpoints/centers/midpoints
     beat curve projections).
  3. ≥ 2 1-D candidates → pairwise intersections, TIERED:
       tier A = object × object        (highest priority)
       tier B = object × grid OR grid × grid
     Inside a tier, crossing nearest to pointer wins; tier A wins over
     tier B regardless of distance. Crossings outside `radius` are
     dropped.
  4. ≥ 1 1-D OBJECT candidate → nearest perpendicular projection
     (grid lines do NOT win alone: a single grid line would only lock
     one of the two coordinates, which is not what "snap to grid"
     means — the user wants whole grid nodes, so grid 1-D's defer to
     step 5).
  5. `gridSnap !== 'none'` → FORCED ROUND-TO-GRID: quantize pointer to
     the nearest grid node regardless of distance. This is a MODE, not
     a target: when grid snap is on, the cursor lives on the grid once
     nothing else has won.
  6. Otherwise passthrough.

Pairwise intersection lives as a top-level dispatch in `intersect.ts`,
not as a method on the primitives — that avoids a circular import
between `primitives.ts` and `intersect.ts`, and keeps the primitives'
public surface minimal. The dispatch is symmetric (canonical order
line < segment < arc < bezier, both directions handled by swap).
Closed-form pairs: line×line, line×segment, line×arc, segment×segment,
segment×arc, arc×arc. Bezier-involving pairs (line×bezier,
segment×bezier, arc×bezier) use subdivision + bisection (64 steps,
20 bisect iterations): find sign changes of the scalar distance
function g(B(t)) over [0,1] and refine each crossing. bezier×bezier
still returns null (requires Bezier clipping — deferred). Fixed 2026-06-06.

When two curves coincide on an interval of non-zero measure (collinear
lines, overlapping segments, concentric arcs with equal radii on
overlapping sweep), `intersect` returns `null` — the engine then falls
back to step 4 (single-curve projection), matching the user's intuition
that an overlap behaves like one curve.

**Node borders snap (`nodeBorders` flag, 2026-06-06).** The drawn OUTLINE of
a node is contributed as 1-D targets so the cursor can snap onto a node's
edge (not just its center): ellipse / otimes / ocross → one `EllipseTarget`
(closed rotated ellipse, closest point by coarse angular sweep + Newton on
the squared-distance derivative); box / boxcross → the 4 rectangle edges;
arrow → the 3 triangle edges; cross → its 2 stroke arms. All rotated by the
node's `direction` to match the renderer. `EllipseTarget` adds the
`"ellipse"` member to `Curve1DKind`; it is PROJECTION-ONLY — `intersect.ts`
returns null for any ellipse pair, so the engine falls back to perpendicular
projection (= "snap onto the border"). Polygon borders are `SegmentTarget`s
and DO participate in intersections normally. Default ON, like nodeCenters.
**Screen-size gate (2026-06-06):** border targets are suppressed when the
node is too small ON SCREEN — `nodeInteractiveAtZoom(shape, zoom)` in
`ui/node-metrics.ts` (max bounding dimension × zoom ≥ `MIN_NODE_INTERACTIVE_PX`,
= the click hit-slop `HIT_STROKE_WIDTH_PX = 12`). Below that only the node
CENTER stays snappable; zooming in past the threshold restores the border.
The handle overlay applies the SAME gate (center-only handle), so visuals and
snapping stay in lock-step.

Bezier tangent-handle snap is expressed as `LineTarget`s (the tangent
line through each endpoint of every Bezier edge in the scene, when the
`bezierTangentHandles` flag is on) — exactly the same primitive the
grid uses. NOT a separate angular engine.

**Default flags.** `edgePointsOnCurve` is ON by default: this is what
makes edges contribute as 1-D targets, which is what lets the
intersection branch fire on a pair of edges. Without it the engine
would only see 0-D from edges (endpoints + midpoints) and edge × edge
intersections would be unreachable, making any other intersection
(edge × grid) artificially win.

**Snap integration.** Centralized in `CanvasInput.toScene`: every pointer
event has its scene-space coordinate run through `computeSnap` BEFORE
being passed to the active tool. Holding `Alt` bypasses snap (standard
Inkscape/Figma "force exact position" modifier). The viewport's own
listeners (middle-button, space+drag) don't go through `toScene`, so pan
gestures are unaffected.

## 4. Repo layout

```
feyndrawgram/
├── webapp/
│   ├── index.html                      # Static shell (build-time injection)
│   ├── package.json
│   ├── tsconfig.json
│   ├── config/
│   │   └── menu.yaml                   # Toolbar config (menubar lives in TS)
│   ├── build/
│   │   ├── codegen.mjs                 # menubar TS + toolbar YAML → HTML injection
│   │   ├── sync-wasm.mjs               # mirrors wasm-pack output into js/
│   │   ├── dist.mjs                    # bundles for deploy (esbuild)
│   │   ├── icons.mjs                   # icon name → inline SVG table
│   │   └── yaml.mjs                    # zero-dep YAML mini-parser
│   ├── engine/                         # Rust crate (compiled to WASM)
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs                  # crate entry, modules, start()
│   │       ├── values.rs               # value types (source of truth)
│   │       ├── objects.rs              # scene objects (source of truth)
│   │       ├── scene.rs                # Scene + Patch types + wasm-bindgen exports
│   │       ├── events.rs               # subscribe/notify + inline_js dispatcher
│   │       └── history.rs              # Command, ObjectChange, gesture buffer
│   ├── css/
│   │   ├── main.css                    # @imports the others
│   │   ├── tokens.css                  # design tokens (--fdg-*)
│   │   ├── layout.css                  # grid shell, sidepanel overlay
│   │   ├── reset.css
│   │   ├── responsive.css
│   │   └── components/
│   │       ├── menubar.css
│   │       ├── toolbar.css
│   │       ├── canvas.css
│   │       ├── sidepanel.css
│   │       └── statusbar.css
│   ├── ts/
│   │   ├── main.ts                     # bootstrap (init WASM, wire everything)
│   │   ├── types.ts                    # ToolId, ThemeMode (cross-cutting)
│   │   ├── core/
│   │   │   ├── color.ts                # RGBA value type + parse/format
│   │   │   ├── geometry.ts             # Point
│   │   │   ├── values.ts               # re-exports composite types from engine.d.ts
│   │   │   ├── schema.ts               # defineSchema + FieldDef union
│   │   │   ├── objects.ts              # SCHEMA constant (source of truth for editable fields)
│   │   │   ├── menus.ts                # menubar data + ActionKey
│   │   │   └── presets.ts              # typed quick-presets per object type
│   │   ├── ui/
│   │   │   ├── shell.ts                # DOM refs
│   │   │   ├── theme.ts
│   │   │   ├── menubar.ts
│   │   │   ├── actions.ts              # typed ActionMap
│   │   │   ├── toolbar.ts
│   │   │   ├── sidepanel.ts            # collapse/expand
│   │   │   ├── statusbar.ts
│   │   │   ├── propertypanel.ts        # intersect + composite dispatch
│   │   │   ├── layers-panel.ts
│   │   │   ├── sidepanel-layout.ts        # collapsible/resizable accordion (replaces sidepanel-splitter.ts)
│   │   │   ├── svg-renderer.ts
│   │   │   ├── canvas-input.ts
│   │   │   ├── canvas-viewport.ts      # pan + zoom
│   │   │   ├── canvas-grid.ts          # fine + coarse SVG patterns
│   │   │   ├── view-state.ts           # zoom/pan/grid/snap store
│   │   │   ├── view-options-panel.ts   # grid + snap controls
│   │   │   ├── tool-presets.ts         # active preset per tool (session)
│   │   │   ├── node-metrics.ts         # node screen-size gate (handles + snap)
│   │   │   ├── wasm-selection.ts       # WasmSelectionModel
│   │   │   ├── snap/                   # snap engine (5a + 5b; 5c additive)
│   │   │   │   ├── types.ts            # SnapTarget0D / SnapTarget1D
│   │   │   │   ├── primitives.ts       # LineTarget / SegmentTarget / ArcTarget
│   │   │   │   ├── intersect.ts        # pairwise intersection dispatch (5b)
│   │   │   │   ├── targets.ts          # dispatch per SceneObject + grid
│   │   │   │   ├── engine.ts           # computeSnap()
│   │   │   │   └── index.ts            # public surface
│   │   │   ├── handles/
│   │   │   │   ├── types.ts            # HandleKind union, HandleDesc, nodeLocalAngle()
│   │   │   │   ├── geometry.ts         # computeHandles() + arc/sagitta math helpers
│   │   │   │   ├── overlay.ts          # HandleOverlay (SVG circles in #fdg-handles)
│   │   │   │   └── drag.ts             # HandleDragController (all per-kind drag logic)
│   │   │   ├── tools/
│   │   │   │   ├── select-tool.ts
│   │   │   │   ├── node-tool.ts
│   │   │   │   ├── edge-tool.ts
│   │   │   │   ├── text-tool.ts
│   │   │   │   └── path-tool.ts
│   │   │   └── composites/             # property panel editors for composite value types
│   │   │       ├── types.ts            # CompositeEditor<T> interface
│   │   │       ├── controls.ts         # tiny shared DOM helpers
│   │   │       ├── color-editor.ts
│   │   │       ├── stroke-editor.ts
│   │   │       ├── filling-editor.ts
│   │   │       ├── pattern-editor.ts
│   │   │       ├── line-type-editor.ts
│   │   │       ├── curvature-editor.ts
│   │   │       ├── multiplicity-editor.ts
│   │   │       ├── markers-editor.ts
│   │   │       └── edges-editor.ts
│   │   └── generated/                  # .gitignored; regenerated by codegen + wasm-pack
│   │       ├── menu.gen.ts
│   │       ├── toolbar.gen.ts
│   │       └── wasm/                   # wasm-pack output (mirrored from build:wasm)
│   │           ├── engine.js
│   │           ├── engine.d.ts
│   │           ├── engine_bg.wasm
│   │           └── snippets/…/inline0.js
│   ├── js/                             # .gitignored; tsc output
│   └── dist/                           # .gitignored; deploy bundle
└── (a few project-level files)
```

## 5. Build / dev / dist

```bash
cd webapp
npm install                 # if you haven't yet
npm run build:wasm          # cargo + wasm-pack + sync-wasm.mjs
npm run codegen             # menubar + toolbar HTML injection (auto from `build`)
npm run build               # = build:wasm + codegen + tsc
npm run dev                 # build + tsc --watch
npm run dist                # build + esbuild bundle into dist/
```

The dev loop assumes you serve the `webapp/` directory (e.g.
`python3 -m http.server`). The page loads `js/main.js` as ES module.

**Snippets gotcha**: when the Rust uses `#[wasm_bindgen(inline_js = ...)]`,
wasm-pack puts the JS in a `snippets/` subdirectory. `sync-wasm.mjs` copies it
along with the main shim. `dist.mjs` bundles everything via esbuild and copies
`engine_bg.wasm` next to `app.js`.

## 6. Features done

### Model
- ✅ Node, Edge, Text, Path object types (Rust source of truth)
- ✅ Value types: Color, Point, Stroke, StrokeStyle, LineCap, Pattern, PatternKind,
       Filling, GlyphShape, LineType, Multiplicity, Curvature (arc default,
       Bezier opt-in), Tangent, Glyph, CurveMarker, EdgeRef
- ✅ Single source of truth: TS re-exports from generated `engine.d.ts`
- ✅ Path = list of EdgeRef (with `reversed` flag), not inline geometry
- ✅ Removing an Edge strips it from every Path (undo-restorable)

### Scene + state
- ✅ Scene with objects + selection + history + gesture buffer
- ✅ subscribe/notify event system (added/removed/updated)
- ✅ Patch-typed updates per object kind (NodePatch, EdgePatch, …)
- ✅ Undo/redo with no-op coalescing + drop list for Removed
- ✅ beginGesture/endGesture for grouped commands (drags = 1 undo)

### UI shell
- ✅ Static menubar in index.html, generated at build time from TS data
- ✅ Toolbar with derived ToolId, icons inline as build-time SVG
- ✅ Side panel as floating overlay over the canvas
- ✅ Statusbar (coordinates, selection, tool, zoom placeholder)
- ✅ Theme switch (light/dark/system)
- ✅ Notch handling (CSS env(safe-area-inset-*))
- ✅ Vertical splitter between Properties and Layers (drag + keyboard a11y)

### Editing
- ✅ Canvas tools (Select, Node, Edge, Text, Path) with proper state machines
- ✅ Click-to-select with `pointer-events="bounding-box"` (hollow shapes
       included)
- ✅ Shift-click multi-selection
- ✅ Property panel reads the schema, intersects shared fields across
       multi-selection, shows mixed state for differing values, applies to
       all selected on edit
- ✅ Composite editors for stroke / filling / pattern / lineType / curvature /
       multiplicity / markers / edges (the panel is fully operational now)
- ✅ Layers panel (live list of scene objects, click to select)
- ✅ Typed quick-preset data in ts/core/presets.ts (UI not built yet)
- ✅ Selection highlight: selected objects render at half opacity via the
       `.fdg-selected` CSS class, applied by the renderer on every paint and
       re-applied when the selection changes (renderer subscribes to
       `selection.onSelectionChange` in addition to scene events).
- ✅ View state store (`ts/ui/view-state.ts`) with localStorage persistence
       (`fdg.viewState.v2`).
- ✅ Pan + zoom (`ts/ui/canvas-viewport.ts`). Wheel pan, Ctrl/Cmd+wheel zoom
       at pointer, middle-drag pan, Space+drag pan. Zoom clamped to [0.1, 10].
- ✅ Reference grid (`ts/ui/canvas-grid.ts`) in a dedicated `#fdg-grid` group.
       Fine + coarse patterns, world-anchored, ResizeObserver on the SVG.
- ✅ Snap engine 5a (`ts/ui/snap/`): single positional engine, 0-D + 1-D
       targets, threshold in screen pixels (one zoom division per call),
       Alt to bypass. Primitives: LineTarget, SegmentTarget, ArcTarget.
       Integrated centrally in `CanvasInput.toScene` so every tool inherits
       snap for free.
- ✅ Snap engine 5b: pairwise intersection branch. Closed-form for every
       pair of primitives; coincident-on-an-interval cases return null and
       fall back to single-curve projection. Top-level dispatch
       (`intersect.ts`) keeps the primitives' surface minimal and avoids
       circular imports.
- ✅ Side-panel accordion (`ts/ui/sidepanel-layout.ts`, 2026-06-06): clickable
       headers collapse/expand sections; open sections fill space by flex-grow
       weights (proportional redistribution); one resize handle per boundary,
       each acting between the nearest OPEN sections (sum constant); drag below
       60px collapses; all-collapsed → titles stacked at top. Replaced the old
       per-handle splitter. See §3.11. View Options panel
       (`ts/ui/view-options-panel.ts`): grid visible / step / snap-mode +
       per-category object-snap toggles + snap radius. Default weights 2:3:2.
- ✅ `arcCenters` snap flag: independent from `edgeMidpoints` (chord
       midpoint). Emits a 0-D target at the center of the supporting
       circle for arc edges with non-zero sagitta. Both flags can be
       on at the same time — they're two distinct targets.
- ✅ Marker click resolves to the parent edge: every marker `<g>` gets
       `pointer-events="bounding-box"` so clicks on outlined-only
       markers (stroke none + fill none) hit the marker's bbox and
       bubble up to the edge `<g>` carrying `data-id`. Markers
       deliberately do NOT carry their own `data-id`.
- ✅ Tool-change preset bar (`ts/ui/tool-presets.ts` + integration in
       `PropertyPanel` and the creator tools): the active preset per
       tool is stored TS-side (not persisted), the Properties panel
       shows it as a dropdown at the top whenever the current tool
       declares any preset, and changing it (a) sets the active preset
       for that tool — applied automatically to subsequent
       `createNode`/`createEdge` etc. via a gestured `update_*`
       follow-up that collapses into one undo step — and (b) if the
       selection is non-empty and homogeneous in the tool's type,
       writes the preset values onto every selected object.
- ✅ Selection cleared on tool switch (any tool other than Select):
       the bootstrap clears `selection` whenever the toolbar reports a
       non-select tool, so "I'm drawing new objects" mode never has
       stale selected items.
- ✅ Drag-to-move selected objects (`SelectTool`): pointer-down on a selected
       object (not on a handle) and drag → all selected objects translate by
       the same delta. Multi-selection preserved during drag; deferred collapse
       to single on click-without-drag. One undo step via beginGesture/endGesture.
- ✅ Bezier tangent G1-snap (`drag.ts` `nearbyEdgeTangentAngles`): when
       Shift-dragging a Bezier tangent handle, also offers snap candidates from
       tangent directions of other edges whose endpoints are within 15 scene
       units of the anchor (Bezier → explicit angles, arc → arc tangent at
       endpoint, straight → chord). Lets the user align curves to be G1-continuous.
- ✅ Selection handles (`ts/ui/handles/`): when exactly one object is selected,
       `HandleOverlay` draws interactive SVG circles in `#fdg-handles` (own
       viewport-transformed group). `HandleDragController` handles all drag logic
       — full per-type behavior per spec: Text (translate), Node (center
       translate + axis resize/rotate with Shift decomposition), Edge straight
       (endpoint move, chord-snap), Edge arc (endpoint keep-sagitta, Shift
       keep-center rotate, midpoint sagitta change, arc center, Alt/Alt+Shift
       rotate-around-endpoint), Edge Bezier (endpoint move, tangent handles with
       angle snap + straight conversion threshold), full-circle case. Alt on
       arc/straight endpoint converts to Bezier. Endpoints coinciding → full
       circle (sagitta = CIRCLE_RADIUS = 30). Full-circle rendering fixed in
       `curvatureSubpathD`: two CW semicircle `A` commands when `len < 1e-6`.
- ✅ Box selection (rubber-band, SelectTool): drag on empty canvas
       draws a rect with **VERTICAL** direction semantics (owner spec,
       2026-06-06): drag DOWNWARD (`cursor.y > anchor.y`) = CONTAIN
       (only objects whose bounding box is fully inside), drag UPWARD =
       INTERSECT (objects whose bounding box the rect merely touches).
       Stroke solid for contain, dashed for intersect — direction is
       visible before release. Shift extends the prior selection (union),
       otherwise replaces. Rubber-band corners use `sceneGroup`-CTM
       raw client coords, NOT the snapped point: rubber-band must NOT
       snap or its corners would jump between snap targets. Tiny
       drags (< 2 scene units on BOTH axes) collapse to a background click.
       Hit-testing is **bounding-box based, in SCREEN coordinates**: each
       scene-object `<g data-id>`'s local `getBBox()` corners are pushed
       through that element's own `getScreenCTM()` (folding in the object's
       rotation + the scene group's pan/zoom + the SVG viewBox→viewport
       mapping) and reduced to a screen-space AABB; the selection rect's
       corners go through the scene group's `getScreenCTM()` into the same
       space. CONTAIN = "sel AABB encloses obj AABB", INTERSECT = "AABBs
       overlap" (`aabbContains` / `aabbOverlaps`). Pairing `getBBox()` with
       `getScreenCTM()` is coordinate-safe regardless of how an element
       splits its own transform between the two calls. This REPLACED the
       earlier `checkEnclosure` / `checkIntersection` approach, which was
       unreliable cross-browser and sensitive to CTM direction (that was
       the "completamente rotta" implementation). Caveat: INTERSECT tests
       bounding boxes, not exact path geometry, so a thin diagonal edge can
       be picked when the rect overlaps its (large) bbox without touching
       the stroke — acceptable for a crossing selection; a true
       per-geometry test can replace it later if wanted.
- ✅ Property panel rows stacked vertically (label-above-control) for
       narrow-panel ergonomics.
- ✅ Pattern fills rendered (2026-06-06): the 4 `PatternKind`s
       (lines / crosshatch / dots / checkerboard) are drawn as real SVG
       `<pattern>` defs (per-instance, world-oriented via
       `patternTransform`). See §3.7. No model change — the requested
       patterns already existed in the enum.
- ✅ Custom RGBA color picker (2026-06-06): popover replacing the native
       RGB-only `<input type=color>`. 16-color palette, alpha slider,
       editable RGBA/hex + CMYKA code fields, and an EyeDropper-API
       "sample drawn color" button. Used for every color (composites +
       flat field). See §3.9.
- ✅ Numeric/text property fields commit on Enter/blur, not per keystroke
       (2026-06-06): fixed the focus-loss-while-typing bug. See §3.9.
- ✅ Initial canvas framing (2026-06-06): A4 page centered in the USABLE
       canvas (SVG minus the overlay panel) at 80% of that width, measured
       empirically from the live CTM (fixes the "pushed right" offset). See §3.12.
- ✅ NodeTool drag-to-size (2026-06-06): drag instead of click to create a
       node whose bounding box is the drag rectangle (dashed preview); plain
       click still places a default node. See §3.12 "NodeTool — click vs drag".
- ✅ Small-node degradation (2026-06-06): a node whose max dimension × zoom is
       below the click hit-slop (12px) shows only its center handle and offers
       only its center as a snap target; zooming in restores axis handles +
       border snap. Shared gate `ui/node-metrics.ts`. See §3.6 / §3.12.
- ✅ Snap to node BORDERS (2026-06-06): `nodeBorders` flag + `EllipseTarget`
       primitive; node outlines snappable (projection). See §3.12.
- ✅ Arc endpoint Shift = slide-on-circle (2026-06-06): Shift+drag an arc
       endpoint now slides it along the fixed supporting circle (other endpoint
       fixed) to change the central angle, replacing the old rigid-rotate.
       `slideEndpointKeepCenter` in `drag.ts`. See §3.6.
- ✅ Line caps (2026-06-06): `Stroke::Line` gained a `cap` field
       (`LineCap = Round | Square | Butt`, default Round; `#[serde(default)]`
       for back-compat). Renderer maps it 1:1 to SVG `stroke-linecap`; the
       StrokeEditor has a "Cap" select (Round / Square (wide) / Flat (short)).
       REQUIRES `npm run build:wasm` to regenerate `LineCap` + the `cap` field
       before `tsc` (TS Stroke literals already updated to include `cap`).
- ✅ Arc snap fix for arcs > 180°: previous `ArcTarget` construction
       normalized the span to (-π, π] and then "flipped" for large arcs,
       which actually parametrized the COMPLEMENTARY arc — so the snap
       engine accepted clicks on the wrong half of the supporting circle.
       Rewritten: walk the arc as the sum of two shortest-signed
       half-deltas through the true mid-point (chord midpoint +
       sagitta·perpendicular). Each half is ≤ π so each
       `shortestSignedDelta` is unambiguous, and the sum has the right
       sign + magnitude for any arc up to 360°.
- ✅ BezierTarget for snap on the cubic curve (was falling back to the
       chord SegmentTarget): subdivision into 16 buckets to pick a
       coarse t-start, then up to 8 Newton iterations on the
       perpendicular-foot equation `f(t)=(B(t)-p)·B'(t)` using the
       closed-form first/second derivatives of a cubic Bezier. Newton is
       clamped to [0,1] and falls back to the subdivision pick if it
       drifts to a worse minimum. Registered in `targets.ts` for
       `Curvature::Bezier` when `edgePointsOnCurve` is on. Intersection
       branch (line/segment/arc × bezier) now implemented via subdivision
       + bisection in `intersect.ts` (fixed 2026-06-06). bezier×bezier
       still returns null pending Bézier clipping.
- ✅ Curve geometry sampling (Rust `engine/src/geometry.rs`):
       `sample_edge_polyline(start, end, curvature, line_type)` returns
       the polyline the renderer draws. Base curve (segment / arc /
       cubic Bezier) is sampled uniformly by ARC LENGTH (analytic for
       arc, LUT-driven for Bezier with Gauss-Legendre 5-point on
       `∫ |B'(t)| dt`). Wavy adds an offset along the local normal,
       springy adds offsets along tangent and normal — the trig
       argument is driven by length-along-curve, not by t, so the
       visual wavelength stays uniform on non-uniform parametrizations.
       Wavelength is snapped so endpoint phases match the
       user-requested `phase_start` / `phase_end` (degrees in the
       model, radians inside); if no positive snap is possible
       (lambda too short), modulation falls back to the bare base
       curve. Sample count = `max(10, ⌈10·L/λ⌉)`. Exposed to TS via
       `Scene::sampleEdgePolyline`; the renderer now emits modulated
       `<path>` `M L L L …` for wavy/springy edges and keeps the
       straight fast-path for `LineType::Straight`. Snap targets keep
       reading the BASE curve (see Known small things).
       its two arms, so the old single-shape `fill="transparent"` hit
       overlay was effectively empty there. `glyphHitShapeElement(shape)`
       now special-cases `cross`: it mirrors the geometry but turns
       each arm into a transparent line with the same
       `HIT_STROKE_WIDTH_PX` non-scaling stroke used by edge hit-paths,
       wrapped in a `<g data-hit="group">`. All other glyph shapes
       (ellipse, box, otimes, ocross, boxcross, arrow) keep the
       single-shape `fill="transparent"` path because their visible
       silhouette already has a fill region.
- ✅ Precise click hit-testing per object kind:
       - **Node**: a second invisible copy of the glyph shape
         (`fill="transparent"` + `pointer-events="fill"`) sits above
         the visible shape and intercepts clicks ONLY inside the real
         perimeter — no more "click in the bbox selects the node".
       - **Edge**: visible stroke gets `pointer-events="none"`; a
         transparent `<path>` of the same `d` with a 12 px hit stroke
         and `vector-effect="non-scaling-stroke"` provides a constant
         hit-slop in screen pixels regardless of zoom.
       - **Marker**: same pattern as nodes; clicks bubble to the
         parent edge `<g>` (markers have no `data-id` of their own).
       - **Text**: `pointer-events="bounding-box"` until real font
         metrics land.
       - **Path**: `pointer-events="fill"` so only the painted
         interior selects.
       The wrapper renderer no longer applies a default
       `pointer-events="bounding-box"` — each renderer manages its
       own hit area.
- ✅ Glyph dimensions refactor: `GlyphShape` is now a tagged union with
       per-variant dimensions (`Ellipse { rx, ry }` or
       `Box/Cross/Otimes/Ocross/Boxcross/Arrow { width, height }`).
       The old `scale_x` / `scale_y` pair on `Glyph` is gone: the
       renderer no longer applies `scale(...)` to the node/marker
       group, so stroke widths stay at their intrinsic value
       regardless of glyph size. New composite editor
       `glyph-shape-editor.ts` swaps the dimension controls when the
       user picks a different variant. Schema, presets, markers
       editor, select-tool bbox all updated.

### Build
- ✅ TypeScript strict mode (`strict: true` + all related flags)
- ✅ wasm-pack pipeline (build:wasm + sync-wasm) + dist (esbuild)
- ✅ Snippets directory mirrored on every build

## 7. Roadmap — pending tasks

In rough priority order, scope-equivalent to a small handful of follow-up
sessions. All are tracked in the project task list as `pending`.

### Next up (already discussed, ready to implement)
- **Polyline (= Path) tool workflow.** Owner spec: unlike other tools, the
  Polyline/Path tool must NOT clear the selection on activation (main.ts line
  ~232 currently clears for every non-select tool — exclude "path"). Instead
  it builds a Path from the currently-selected EDGES; if any non-edge object
  is selected, show an error dialog. Its property panel = filling/coloring +
  an edge list (add/remove, reorder by drag-and-drop, a "reversed" checkbox
  per edge to flip endpoint order). Hovering/clicking an edge row must NOT
  select that edge (that would switch the panel to the edge and make the tool
  unusable) — instead highlight it at half alpha. Builds on the existing Path
  object + EdgesEditor + PathTool.
- **Drag-and-drop reorder in the Layers panel** AND in the Polyline/Path
  edge-list editor (EdgesEditor). To be done together (shared DnD approach).

### Deferred for separate design discussion
(none currently)

### Bigger pieces still ahead
- **Export to TikZ (LaTeX) and CeTZ (Typst)** — the project's deliverable.
  Will live in Rust as a new module under `engine/src/export/`. Takes a
  Scene, returns a String per format. Hook up to the existing "Export" menu
  entries.
- **Save / Open project as JSON** — already a menu entry placeholder. Use
  `serde_json` on the engine side; the file becomes a serialized SceneObject
  list + format version. Hook to File > New / Open / Save.
- **Snap engine 5c (Bezier × Bezier intersection)** — `BezierTarget.closest`
  done; `line/segment/arc × bezier` intersection done via subdivision+bisection.
  Only `bezier × bezier` remains, which requires Bézier clipping (deferred).
- **Curve geometry sampling** — wavy/springy edges currently fall back to
  straight rendering. Implement parametric sampling (in Rust); the renderer
  will use it to generate proper SVG paths.
- **Marker placement on curves** — markers are rendered along the chord
  today; need true point + tangent at `position%` along the edge's actual
  curve (including the prolongation behavior for position < 0 or > 100).
- **Custom glyph shapes** — owner deferred (still unclear what the right
  approach is: SVG path source vs Typst/LaTeX source).
- **Layers panel: drag-to-reorder + visibility toggle** — first version is
  read-only + click-to-select.
- **Inline text editor** — TextTool currently uses `window.prompt`.

## 8. Known small things

- **`ts/ui/sidepanel-splitter.ts` is now DEAD CODE** (2026-06-06): replaced by
  `sidepanel-layout.ts`. It is no longer imported anywhere (tsc still compiles
  it, harmlessly). Pending owner OK to delete the file.
- The path renderer closes "floating endpoints" between consecutive edges
  with implicit straight segments — by explicit owner spec, the renderer
  must "always close the fill region" even if the chain has gaps.
- The `console.debug` in svg-renderer was removed once rendering was
  confirmed working.
- The sandbox running these chats cannot compile Rust (no toolchain, no
  network); the owner runs `npm run build:wasm` on the local machine and
  pastes back the generated `engine.js`/`engine.d.ts` if needed.
- The placeholder `.d.ts` we used to maintain by hand was removed when the
  real wasm-pack output started showing up; the source of truth for TS
  types is now `ts/generated/wasm/engine.d.ts`.
- **Snap on edges must happen on the BASE curve, never on the modulated
  polyline.** With wavy / springy line types the edge is DRAWN as a
  polyline that oscillates around the base curve, but the user's
  mental model of "where the edge is" is the smooth chord / arc /
  Bezier underneath. Today `targets.ts` already builds its 1-D snap
  targets from the BASE geometry (`ArcTarget` for arcs, `SegmentTarget`
  for straight; Bezier still falls back to the chord segment until
  #10 lands its `BezierTarget`). #10's `BezierTarget` MUST also operate
  on the cubic base curve — sampling its modulated form would make the
  snap "wobble" with the wave and is wrong. Note kept here as a
  prominent guardrail for future work on snap.
- **Rubber-band selection FIXED (2026-06-06).** The previously-broken
  `checkEnclosure` / `checkIntersection` implementation was replaced
  with a bounding-box approach in SCREEN coordinates (`getBBox()` +
  `getScreenCTM()` per object, AABB contain/overlap tests) and the
  direction convention switched from horizontal to VERTICAL (down =
  contain, up = intersect). See the "Box selection" entry in §6.
- **Preset semantics: presets must NOT lock newly created objects to
  the preset values.** The current implementation, when a preset is
  active for a tool, applies the preset's `values` as a patch in a
  gesture wrapping `createNode`/`createEdge`, so every freshly created
  object inherits the preset and the user can't draw "a different
  one" without first clearing the preset. Wrong model. The intended
  role of a preset is ONLY to provide DEFAULT VALUES for the
  property-panel controls so the user has a starting point — the
  creator tool should always emit a plain scene-default object. Fix:
  remove the gesture+patch in NodeTool/EdgeTool, and have the panel
  seed its initial control values from the active preset (when there
  is one) instead. Note flagged by Tino during the Glyph refactor.
- **Property panel UX: nested-slider interaction feels unnatural.** When
  a composite editor that contains its own numeric slider is itself
  inside a slider-bearing row (e.g. Stroke's width on top of a parent
  composite that scrolls), dragging the outer slider can shift the
  position of an inner slider on the page so the user "loses" the
  control they're aiming at. Not fixed yet. Note flagged by Tino
  during the Glyph refactor — revisit once we're ready to polish the
  panel layout.

## 9. How to keep the build fast

The full `npm run build` runs `wasm-pack`, which is slow on cold cache. For
TS-only iterations, run just `tsc --noEmit -p tsconfig.json` (or
`npm run watch`). The watch flow skips wasm-pack entirely.

For pure UI tweaks: edit, save, reload — no build needed if you didn't
touch `.ts`.

---

**At handover time, the app is functional**: you can draw nodes, edges,
paths, and text; select them (with visible half-opacity highlight on the
selected objects); edit their full set of properties via the side panel;
use undo/redo; and see live updates as you change properties. The next
high-value piece is box selection + preset bar, then exports.
