/* =============================================================================
 * ui/shell.ts — Centralized references to the shell DOM nodes
 * -----------------------------------------------------------------------------
 * A single place where we query the DOM. Other modules receive already-resolved
 * elements, so if an id changes in index.html we only update it here. The
 * function throws an explicit error if an expected node is missing: failing
 * early beats propagating `null` everywhere.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/** Looks up an element by id, failing explicitly if absent. */
function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`[shell] Missing DOM element: #${id}`);
  }
  return el as T;
}

/** The shell's main nodes. */
export interface ShellRefs {
  app: HTMLElement;
  /** The brand/logo; clicking it opens Help ▸ About. */
  menubarBrand: HTMLElement;
  menubarItems: HTMLElement;
  menuLayer: HTMLElement;
  toolbar: HTMLElement;
  /** The quick / advanced switch, on the toolbar. */
  modeSwitch: HTMLElement;
  canvas: HTMLElement;
  svg: SVGSVGElement;
  /** Bottom-most group inside the canvas SVG; owned by CanvasGrid. */
  gridGroup: SVGGElement;
  /** Group inside the canvas SVG where rendered scene objects live. */
  sceneGroup: SVGGElement;
  /** Sibling of sceneGroup; interactive handle circles live here. */
  handlesGroup: SVGGElement;
  /** Sibling of sceneGroup; in-progress tool previews go here. */
  ghostGroup: SVGGElement;
  sidepanel: HTMLElement;
  /** Wrapper <section> for the View Options block (resized by the splitter). */
  viewOptionsSection: HTMLElement;
  viewOptions: HTMLElement;
  /** Wrapper <section> for the Properties block (resized by the splitter). */
  propertiesSection: HTMLElement;
  /** Title in the Properties header ("Presets" while they are shown). */
  propertiesTitle: HTMLElement;
  properties: HTMLElement;
  /** Wrapper <section> for the Layers block (resized by the splitter). */
  layersSection: HTMLElement;
  layers: HTMLElement;
  /** The draggable bar between View Options and Properties. */
  splitterView: HTMLElement;
  /** The draggable bar between Properties and Layers. */
  splitter: HTMLElement;
  panelToggle: HTMLButtonElement;
  status: {
    coords: HTMLElement;
    tool: HTMLElement;
    zoom: HTMLElement;
  };
}

/** Resolves and returns all DOM references once. */
export function queryShell(): ShellRefs {
  return {
    app: byId("fdg-app"),
    menubarBrand: byId("fdg-menubar-brand"),
    menubarItems: byId("fdg-menubar-items"),
    menuLayer: byId("fdg-menu-layer"),
    toolbar: byId("fdg-toolbar"),
    modeSwitch: byId("fdg-mode-switch"),
    canvas: byId("fdg-canvas"),
    svg: byId<HTMLElement>("fdg-svg") as unknown as SVGSVGElement,
    gridGroup: byId<HTMLElement>("fdg-grid") as unknown as SVGGElement,
    sceneGroup: byId<HTMLElement>("fdg-scene") as unknown as SVGGElement,
    handlesGroup: byId<HTMLElement>("fdg-handles") as unknown as SVGGElement,
    ghostGroup: byId<HTMLElement>("fdg-ghost") as unknown as SVGGElement,
    sidepanel: byId("fdg-sidepanel"),
    viewOptionsSection: byId("fdg-view-options-section"),
    viewOptions: byId("fdg-view-options"),
    propertiesSection: byId("fdg-properties-section"),
    propertiesTitle: byId("fdg-properties-title"),
    properties: byId("fdg-properties"),
    layersSection: byId("fdg-layers-section"),
    layers: byId("fdg-layers"),
    splitterView: byId("fdg-splitter-view"),
    splitter: byId("fdg-splitter"),
    panelToggle: byId<HTMLButtonElement>("fdg-panel-toggle"),
    status: {
      coords: byId("fdg-status-coords"),
      tool: byId("fdg-status-tool"),
      zoom: byId("fdg-status-zoom"),
    },
  };
}
