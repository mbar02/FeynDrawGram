/* =============================================================================
 * main.ts — UI entry point
 * -----------------------------------------------------------------------------
 * Wires the UI modules together. No drawing logic here: this file only
 * initializes the components and connects them.
 *
 * Bootstrap flow:
 *   1. resolve the DOM nodes (shell);
 *   2. initialize the WASM engine and create the Scene (the document model);
 *   3. build the action registry (menu actions -> handlers), incl. theme;
 *   4. instantiate the components (theme, menubar, toolbar, sidepanel,
 *      statusbar, property panel);
 *   5. wire the minimal events (mouse over canvas -> coordinates in the status
 *      bar, tool change -> status bar).
 *
 * The Scene (model + selection + domain logic) lives in WASM; this file is the
 * shell that talks to it through WasmSelectionModel.
 * ========================================================================== */

import type { Point } from "./core/geometry.js";
import { queryShell } from "./ui/shell.js";
import { ThemeController } from "./ui/theme.js";
import { MenuBar } from "./ui/menubar.js";
import { buildActions } from "./ui/actions.js";
import { Toolbar, toolLabel } from "./ui/toolbar.js";
import { SidePanel } from "./ui/sidepanel.js";
import { StatusBar } from "./ui/statusbar.js";
import { PropertyPanel } from "./ui/propertypanel.js";
import { WasmSelectionModel } from "./ui/wasm-selection.js";
import { mapsToObjects } from "./ui/svg-renderer.js";
import { LayersPanel } from "./ui/layers-panel.js";
import { SidePanelLayout } from "./ui/sidepanel-layout.js";
import { SvgRenderer } from "./ui/svg-renderer.js";
import { CanvasInput } from "./ui/canvas-input.js";
import { CanvasViewport } from "./ui/canvas-viewport.js";
import { CanvasGrid } from "./ui/canvas-grid.js";
import { ViewState } from "./ui/view-state.js";
import { ViewOptionsPanel } from "./ui/view-options-panel.js";
import { ToolPresets } from "./ui/tool-presets.js";
import { NodeTool } from "./ui/tools/node-tool.js";
import { EdgeTool } from "./ui/tools/edge-tool.js";
import { TextTool } from "./ui/tools/text-tool.js";
import { PathTool } from "./ui/tools/path-tool.js";
import { SelectTool } from "./ui/tools/select-tool.js";
import { HandleOverlay } from "./ui/handles/overlay.js";
import { HandleDragController } from "./ui/handles/drag.js";
import initEngine, { Scene } from "./generated/wasm/engine.js";

/**
 * Converts mouse coordinates (screen px) into SCENE coordinates by inverting
 * the scene group's screen CTM. This includes the viewport pan+zoom, so the
 * resulting Point is what tools and the statusbar talk in.
 */
function clientToScenePoint(
  svg: SVGSVGElement,
  sceneGroup: SVGGElement,
  clientX: number,
  clientY: number,
): Point {
  const ctm = sceneGroup.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const local = pt.matrixTransform(ctm.inverse());
  return { x: local.x, y: local.y };
}

async function bootstrap(): Promise<void> {
  // The wasm-pack shim (target: web) needs the URL to the .wasm binary. The
  // shim is co-located with engine_bg.wasm under ts/generated/wasm/ during dev
  // and copied next to app.js in dist/; passing a URL relative to the shim
  // works for both layouts.
  await initEngine();
  const scene = new Scene();

  const refs = queryShell();

  // Editor view state (zoom, pan, grid, snap). Persisted in localStorage.
  // Instantiated up front so every consumer can subscribe at construction.
  const viewState = new ViewState();

  // --- Components -------------------------------------------------------
  const theme = new ThemeController();
  const statusBar = new StatusBar(refs.status);
  const menuBar = new MenuBar(refs.menubarItems, refs.menuLayer, buildActions({ theme }));
  const sidePanel = new SidePanel(refs.app, refs.sidepanel, refs.panelToggle);

  // Align the menu's theme tick with the actually-active theme. This matters
  // when the theme was restored from localStorage and differs from the default,
  // and keeps the tick correct if the theme changes elsewhere.
  menuBar.setRadioByValue("theme", theme.current);
  theme.onChange((mode) => menuBar.setRadioByValue("theme", mode));

  // Property panel driven by the WASM-backed selection model. The panel needs
  // a small "context" to ask the scene for things outside the selection (today
  // only: the ids of all edges, used by the EdgesEditor for path.edges).
  const selection = new WasmSelectionModel(scene);

  // Active preset per tool. TS-only, not persisted (session lifetime).
  const toolPresets = new ToolPresets();

  const propertyPanel = new PropertyPanel(refs.properties, selection, toolPresets, {
    availableEdgeIds: () => {
      const all = Array.from(scene.listObjects()) as unknown[];
      const ids: string[] = [];
      for (const raw of all) {
        const obj = mapsToObjects(raw) as { type: string; id: string };
        if (obj.type === "edge") ids.push(obj.id);
      }
      return ids;
    },
  });

  // Renderer subscribes to the scene's events AND to selection changes, so
  // selected objects get the .fdg-selected class on every repaint.
  const renderer = new SvgRenderer(scene, refs.sceneGroup, selection);

  // Reference grid drawn inside its OWN group (#fdg-grid), parallel to and
  // outside #fdg-scene. Keeping it out of the renderer's repaint scope means
  // it never flickers when the renderer wipes #fdg-scene. The viewport
  // already includes #fdg-grid in its transform list (above), so the grid
  // shares pan+zoom with the scene. A ResizeObserver on the SVG keeps the
  // covered visible-rect up to date on any canvas size change.
  const grid = new CanvasGrid(
    refs.svg,
    refs.sceneGroup,
    refs.gridGroup,
    viewState,
  );
  void grid;

  // Layers panel: live list of scene objects, click-to-select.
  const layersPanel = new LayersPanel(refs.layers, scene, selection);
  void layersPanel;

  // Three-section sidebar: View Options | Properties | Layers, managed as one
  // collapsible/resizable accordion (SidePanelLayout). Headers toggle collapse;
  // the two handles move space between the nearest OPEN sections, keeping the
  // total constant. Default weights 2 : 3 : 2 (the former 2/7 — 3/7 — 2/7
  // split). No persistence — reload restarts at these weights.
  const panelLayout = new SidePanelLayout(
    [refs.viewOptionsSection, refs.propertiesSection, refs.layersSection],
    [refs.splitterView, refs.splitter],
    [2, 3, 2],
  );
  void panelLayout;

  // View options (grid + snap settings) sit in the top section.
  const viewOptionsPanel = new ViewOptionsPanel(refs.viewOptions, viewState);
  void viewOptionsPanel;

  // Canvas viewport: pan + zoom, writes to ViewState and applies the resulting
  // transform to the grid + scene + ghost groups so all three stay aligned.
  // Constructed BEFORE CanvasInput so pointer events on the SVG see the
  // viewport's listeners first (the viewport claims middle-button and
  // space+drag; everything else falls through to the active tool because
  // the SVG dispatches to both listeners in registration order and tools
  // only react to button 0 without space).
  const viewport = new CanvasViewport(
    refs.svg,
    [refs.gridGroup, refs.sceneGroup, refs.handlesGroup, refs.ghostGroup],
    viewState,
  );
  // Frame the A4 page on first paint: centered in the USABLE canvas (the SVG
  // minus the overlay side panel on the right) with its width at 80% of that
  // usable width (see fitPageInView). Only when the user hasn't already
  // scrolled around — a persisted pan/zoom from a previous session is
  // preserved. A fresh ViewState is detectable by zoom === 1 AND pan == (0,0):
  // those are the defaults nobody would arrive at by intentional editing.
  {
    const s = viewState.get();
    if (s.zoom === 1 && s.pan.x === 0 && s.pan.y === 0) {
      viewport.fitPageInView(0.8, refs.sidepanel);
    }
  }
  void viewport;

  // Canvas input: pointer/keyboard dispatch to the active tool. Receives the
  // scene group so client→scene coordinate math goes through the viewport,
  // and the view state so the snap engine knows the current threshold,
  // flags, and grid settings.
  const canvasInput = new CanvasInput(
    refs.svg,
    scene,
    refs.ghostGroup,
    refs.sceneGroup,
    viewState,
  );
  const handleDragController = new HandleDragController(scene);
  const handleOverlay = new HandleOverlay(
    scene,
    refs.handlesGroup,
    selection,
    viewState,
  );
  void handleOverlay;

  canvasInput.register(
    new SelectTool(
      scene,
      selection,
      refs.svg,
      refs.sceneGroup,
      refs.ghostGroup,
      handleDragController,
    ),
  );
  canvasInput.register(new NodeTool(scene, refs.svg, refs.ghostGroup, toolPresets));
  canvasInput.register(new EdgeTool(scene, refs.ghostGroup, toolPresets));
  canvasInput.register(new TextTool(scene));
  canvasInput.register(new PathTool(scene, refs.ghostGroup));

  const toolbar = new Toolbar(refs.toolbar, (tool) => {
    statusBar.setTool(toolLabel(tool));
    canvasInput.setActive(tool);
    propertyPanel.setTool(tool);
    // Switching to a creator tool implicitly drops the current selection:
    // the user is in "draw new objects" mode, not "edit existing ones".
    // SelectTool is the only tool that keeps the selection meaningful, so
    // we only clear when leaving it.
    if (tool !== "select") selection.select([]);
  });
  // Sync with the toolbar's initial tool so the canvas knows what's active
  // before the user's first click.
  canvasInput.setActive(toolbar.activeTool);
  propertyPanel.setTool(toolbar.activeTool);

  // Keep references alive/available without "unused" warnings.
  void menuBar;
  void sidePanel;
  void propertyPanel;
  void renderer;
  void canvasInput;

  // --- Initial status bar state ----------------------------------------
  statusBar.setTool(toolLabel(toolbar.activeTool));
  statusBar.setSelection(null);
  // Zoom is wired to ViewState below; no static initial value here.

  // --- Mouse tracking over the canvas ----------------------------------
  refs.svg.addEventListener("mousemove", (ev: MouseEvent) => {
    const p = clientToScenePoint(
      refs.svg,
      refs.sceneGroup,
      ev.clientX,
      ev.clientY,
    );
    statusBar.setCoords(p);
  });

  // Reflect the live zoom in the statusbar.
  statusBar.setZoom(viewState.get().zoom);
  viewState.subscribe((s) => statusBar.setZoom(s.zoom));

  // Expose the scene and selection on window for manual experimentation in the
  // console (e.g. fdgScene.createNode({x:100,y:100})).
  (window as unknown as {
    fdgScene?: Scene;
    fdgSelection?: WasmSelectionModel;
  }).fdgScene = scene;
  (window as unknown as {
    fdgScene?: Scene;
    fdgSelection?: WasmSelectionModel;
  }).fdgSelection = selection;

  console.info("[FeynDrawGram] UI initialized.");
}

// Start once the DOM is ready.
function start(): void {
  bootstrap().catch((err: unknown) => {
    console.error("[FeynDrawGram] bootstrap failed:", err);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start);
} else {
  start();
}
