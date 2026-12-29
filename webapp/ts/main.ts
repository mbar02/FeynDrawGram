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
 *
 * Copyright (C) 2026 Martino Barbieri
 * Authors: Martino Barbieri, Luigi de Gennaro and Claude (Anthropic's AI model)
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import { queryShell } from "./ui/shell.js";
import { ThemeController } from "./ui/theme.js";
import { EditorModeController } from "./ui/editor-mode.js";
import { MenuBar } from "./ui/menubar.js";
import {
  buildActions,
  hasUnsavedWork,
  type ViewActions,
} from "./ui/actions.js";
import { Toolbar, toolLabel } from "./ui/toolbar.js";
import { SidePanel } from "./ui/sidepanel.js";
import { StatusBar } from "./ui/statusbar.js";
import { PropertyPanel } from "./ui/propertypanel.js";
import { WasmSelectionModel } from "./ui/wasm-selection.js";
import { LayersPanel } from "./ui/layers-panel.js";
import { SidePanelLayout } from "./ui/sidepanel-layout.js";
import { clientToScene } from "./ui/svg.js";
import { SvgRenderer } from "./ui/svg-renderer.js";
import { onMathjaxUpdate } from "./ui/mathjax.js";
import { CanvasInput } from "./ui/canvas-input.js";
import { SnapStore, SnapContext } from "./ui/snap/index.js";
import { CanvasViewport } from "./ui/canvas-viewport.js";
import { CanvasGrid } from "./ui/canvas-grid.js";
import { ViewState } from "./ui/view-state.js";
import { ViewOptionsPanel } from "./ui/view-options-panel.js";
import { CreationDraft } from "./ui/creation-draft.js";
import { NodeTool } from "./ui/tools/node-tool.js";
import { EdgeTool } from "./ui/tools/edge-tool.js";
import { TextTool } from "./ui/tools/text-tool.js";
import { PathTool, buildPathFromSelectedEdges } from "./ui/tools/path-tool.js";
import { PanTool } from "./ui/tools/pan-tool.js";
import { showError } from "./ui/dialog.js";
import { SelectTool } from "./ui/tools/select-tool.js";
import { HandleOverlay } from "./ui/handles/overlay.js";
import { HandleDragController } from "./ui/handles/drag.js";
import initEngine, { Scene } from "./generated/wasm/engine.js";

/** One View-menu zoom step ("±10%"). In and Out use ×STEP and ÷STEP — exact
 *  multiplicative inverses, so a + followed by a − lands back where it was. */
const ZOOM_MENU_STEP = 1.1;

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
  const editorMode = new EditorModeController(refs.modeSwitch);
  const statusBar = new StatusBar(refs.status);
  // Viewport commands for the menu actions (View menu + File ▸ New/Open view
  // reset). The viewport is constructed further down, so the action map gets
  // this LATE-BOUND object: its methods are reassigned to the real viewport
  // calls right after construction — by the time a menu action can run, the
  // bindings are in place. The no-op defaults make the wiring order explicit.
  const viewActions: ViewActions = {
    resetView: () => {},
    centerPage: () => {},
    resetZoom: () => {},
    zoom100: () => {},
    zoomIn: () => {},
    zoomOut: () => {},
  };
  const actions = buildActions({
    theme,
    scene,
    sceneGroup: refs.sceneGroup,
    view: viewActions,
    // canvasInput is constructed below; the closure only runs on paste.
    startPaste: (objects) => canvasInput.beginPastePlacement(objects),
  });
  const menuBar = new MenuBar(refs.menubarItems, refs.menuLayer, actions);

  // Clicking the brand/logo (left of the menus) opens Help ▸ About. The brand
  // is a role="button" with tabindex, so mirror the keyboard activation too.
  const openAbout = (): void => actions["help.about"](null);
  refs.menubarBrand.addEventListener("click", openAbout);
  refs.menubarBrand.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      openAbout();
    }
  });
  const sidePanel = new SidePanel(refs.app, refs.panelToggle);

  // Align the menu's theme tick with the actually-active theme. This matters
  // when the theme was restored from localStorage and differs from the default,
  // and keeps the tick correct if the theme changes elsewhere.
  menuBar.setRadioByValue("theme", theme.current);
  theme.onChange((mode) => menuBar.setRadioByValue("theme", mode));

  // Property panel driven by the WASM-backed selection model.
  const selection = new WasmSelectionModel(scene);

  // The "to-be-created object" configuration, shared by the property panel
  // (creation mode) and the creator tools (commit + live preview). TS-only,
  // session lifetime.
  const draft = new CreationDraft();

  // Transient half-alpha highlight of an object on canvas (hover affordance,
  // no selection change). Direct DOM toggle (no repaint), scoped to the scene
  // group so it doesn't hit the panel rows that also carry data-id. Shared by
  // the Path edge-list rows AND the Layers panel rows.
  const highlightObject = (id: string | null): void => {
    for (const el of refs.sceneGroup.querySelectorAll(".fdg-highlight")) {
      el.classList.remove("fdg-highlight");
    }
    if (id !== null) {
      const el = refs.sceneGroup.querySelector(`[data-id="${CSS.escape(id)}"]`);
      el?.classList.add("fdg-highlight");
    }
  };

  const propertyPanel = new PropertyPanel(
    refs.propertiesTitle,
    refs.properties,
    selection,
    draft,
    {
      editorMode: () => editorMode.current,
      // toolbar is constructed below; the closure only runs on a preset pick.
      activateTool: (type) => toolbar.setActive(type),
      availableEdgeIds: () =>
        scene
          .listObjects()
          .filter((o) => o.type === "edge")
          .map((o) => o.id),
      highlightEdge: highlightObject,
    },
  );
  // Values and selection also change outside the panel (undo/redo, handle
  // drags, delete): follow the scene so the panel never shows stale values.
  scene.subscribe(propertyPanel.refresh);

  // Renderer subscribes to the scene's events AND to selection changes, so
  // selected objects get the .fdg-selected class on every repaint.
  const renderer = new SvgRenderer(scene, refs.sceneGroup, selection);

  // MathJax loads independently of this module, and fetches fonts and extensions
  // on demand. A `mathJax`-mode label drawn before what it needs has arrived
  // shows fallback text: repaint on every arrival so it typesets properly.
  onMathjaxUpdate(() => renderer.repaint());

  // Reference grid drawn inside its OWN group (#fdg-grid), parallel to and
  // outside #fdg-scene. Keeping it out of the renderer's repaint scope means
  // it never flickers when the renderer wipes #fdg-scene. The viewport
  // already includes #fdg-grid in its transform list (above), so the grid
  // shares pan+zoom with the scene. A ResizeObserver on the SVG keeps the
  // covered visible-rect up to date on any canvas size change.
  new CanvasGrid(refs.svg, refs.gridGroup, viewState);

  // Double click on an object, on the canvas or in the Layers list: bring its
  // properties into view, whatever the user had hidden.
  const editSelection = (): void => {
    sidePanel.setOpen(true);
    panelLayout.expand(refs.propertiesSection);
    propertyPanel.showDetails();
  };

  // Layers panel: live list of scene objects, click-to-select.
  new LayersPanel(
    refs.layers,
    scene,
    selection,
    highlightObject,
    editSelection,
  );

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

  // View options (grid + snap settings) sit in the top section.
  new ViewOptionsPanel(refs.viewOptions, viewState);

  // Quick mode has no view options, and draws with the presets only: it starts
  // from their default look, not from what was set in advanced mode.
  const applyEditorMode = (): void => {
    const quick = editorMode.current === "quick";
    panelLayout.setShown(refs.viewOptionsSection, !quick);
    if (quick) draft.reset();
    propertyPanel.refresh();
  };
  applyEditorMode();
  editorMode.onChange(applyEditorMode);

  // Canvas viewport: pan + zoom, writes to ViewState and applies the resulting
  // transform to the grid + scene + ghost groups so all three stay aligned.
  // Constructed BEFORE CanvasInput so pointer events on the SVG see the
  // viewport's listeners first. Both receive every event: the viewport reacts
  // to the middle button, the tools to the left one.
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
  // Late-bind the menu view commands, now that the viewport exists. All the
  // zoom commands anchor at the USABLE canvas centre (the SVG minus the
  // overlay side panel), consistent with the boot framing.
  viewActions.resetView = () => viewport.fitPageInView(0.8, refs.sidepanel);
  viewActions.centerPage = () => viewport.centerPage(refs.sidepanel);
  viewActions.resetZoom = () => viewport.resetZoom(0.8, refs.sidepanel);
  viewActions.zoom100 = () => viewport.setZoom(1, refs.sidepanel);
  // One menu step = ×1.1 / ÷1.1 (multiplicative inverses, so In then Out
  // returns exactly to the starting zoom — "±10%" in the menu labels).
  viewActions.zoomIn = () => viewport.zoomBy(ZOOM_MENU_STEP, refs.sidepanel);
  viewActions.zoomOut = () =>
    viewport.zoomBy(1 / ZOOM_MENU_STEP, refs.sidepanel);

  // Persistent snap-target store: subscribes to the scene's events and the
  // view-option flags, and keeps every snap point/line (incl. all line×line
  // intersections) precomputed. computeSnap queries it per pointer move.
  const snapStore = new SnapStore(scene, viewState);
  // Per-drag snap context (what the active drag suppresses from snapping). One
  // instance shared by CanvasInput (reads it) and the drag handlers (set it).
  const snapContext = new SnapContext();

  // Canvas input: pointer/keyboard dispatch to the active tool. Receives the
  // scene group so client→scene coordinate math goes through the viewport,
  // the view state (grid settings + zoom for the snap radius), and the snap
  // store the engine queries.
  const canvasInput = new CanvasInput(
    refs.svg,
    scene,
    selection,
    refs.ghostGroup,
    refs.sceneGroup,
    viewState,
    snapStore,
    snapContext,
  );
  const handleDragController = new HandleDragController(scene, snapContext);
  const handleOverlay = new HandleOverlay(
    scene,
    refs.handlesGroup,
    selection,
    viewState,
    refs.sceneGroup,
  );

  canvasInput.register(
    new SelectTool(
      scene,
      selection,
      refs.svg,
      refs.sceneGroup,
      refs.ghostGroup,
      handleDragController,
      snapContext,
      snapStore,
      viewState,
      handleOverlay,
      editSelection,
    ),
  );
  canvasInput.register(new PanTool(refs.svg, viewState));
  canvasInput.register(new NodeTool(scene, refs.svg, refs.ghostGroup, draft));
  canvasInput.register(new EdgeTool(scene, refs.svg, refs.ghostGroup, draft));
  canvasInput.register(new TextTool(scene, () => editorMode.newTextMode));
  canvasInput.register(new PathTool(scene, refs.ghostGroup));

  const toolbar = new Toolbar(refs.toolbar, (tool) => {
    statusBar.setTool(toolLabel(tool));
    canvasInput.setActive(tool);

    if (tool === "path") {
      // Polyline tool (owner spec): unlike the other creator tools it does NOT
      // clear the selection — it USES the selected edges as the new Path's
      // border. Activating it with edges selected builds the Path immediately
      // and selects it (so its panel shows). A non-edge in the selection is an
      // error; an empty selection just leaves the manual click-build available.
      const sel = selection.getSelection();
      if (sel.length > 0) {
        if (sel.some((o) => o.type !== "edge")) {
          void showError(
            "The selection contains objects that aren't lines. Select only " +
              "edges (lines) to use them as the path's border.",
          );
        } else {
          // buildPathFromSelectedEdges inserts the path just below its lowest
          // outline edge (default stacking) in a single undoable command.
          const id = buildPathFromSelectedEdges(
            scene,
            sel.map((o) => o.id),
          );
          if (id !== null) selection.select([id]);
        }
      }
      propertyPanel.setTool(tool);
      return;
    }

    // Creator tools (node/edge/text) drop the selection FIRST: "draw new
    // objects" mode, not "edit existing ones". Clearing before setTool lets the
    // panel enter creation mode (edit the next object's settings) at once.
    // Select and Pan are NAVIGATION tools — they keep the selection meaningful.
    if (tool !== "select" && tool !== "pan") selection.select([]);
    propertyPanel.setTool(tool);
  });
  // Sync with the toolbar's initial tool so the canvas knows what's active
  // before the user's first click.
  canvasInput.setActive(toolbar.activeTool);
  propertyPanel.setTool(toolbar.activeTool);

  // --- Initial status bar state ----------------------------------------
  statusBar.setTool(toolLabel(toolbar.activeTool));
  // Zoom is wired to ViewState below; no static initial value here.

  // --- Mouse tracking over the canvas ----------------------------------
  refs.svg.addEventListener("mousemove", (ev: MouseEvent) => {
    statusBar.setCoords(clientToScene(refs.sceneGroup, ev.clientX, ev.clientY));
  });

  // Reflect the live zoom in the statusbar.
  statusBar.setZoom(viewState.get().zoom);
  viewState.subscribe((s) => statusBar.setZoom(s.zoom));

  // Debug build only: the scene and selection on window, for the console and the
  // tests (e.g. fdgScene.listObjects()).
  if (!import.meta.release) {
    Object.assign(window, { fdgScene: scene, fdgSelection: selection });
  }

  // Guard against accidentally closing the tab and losing unsaved work (there
  // is no auto-save yet). When the document has anything to lose — objects on
  // the canvas, or undo/redo history — ask the browser to show its native
  // "Leave site? Changes you made may not be saved" confirmation, which blocks
  // the close until the user confirms. An empty, untouched page closes freely.
  window.addEventListener("beforeunload", (ev: BeforeUnloadEvent) => {
    if (!hasUnsavedWork(scene)) return;
    ev.preventDefault();
    // Legacy requirement: setting returnValue is what actually triggers the
    // prompt in several browsers. The text is ignored — they show their own.
    ev.returnValue = "";
  });

  if (!import.meta.release) console.info("[FeynDrawGram] UI initialized.");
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
