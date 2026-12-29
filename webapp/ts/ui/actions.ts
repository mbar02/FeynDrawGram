/* =============================================================================
 * ui/actions.ts — Typed action map for menu commands
 * -----------------------------------------------------------------------------
 * Each menu entry names an action via a key (ts/core/menus.ts). Here we bind
 * every key to a function. The map type is Record<ActionKey, ActionHandler>,
 * so the compiler guarantees:
 *   - every action key used in the menus has a handler;
 *   - there are no handlers for keys that no menu uses.
 * This removes the "stringly-typed, missing at runtime" failure mode.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import type { ActionKey } from "../core/menus.js";
import type { ThemeController } from "./theme.js";
import type { ThemeMode } from "../types.js";
import type { Scene, SceneObject } from "../generated/wasm/engine.js";
import { APP_VERSION } from "../core/version.js";
import { checkboxInput } from "./composites/controls.js";
import { openModal, promptDpi, showMessage, showError } from "./dialog.js";
import { convertV1, looksLikeV1 } from "./import-v1.js";
import { copySelection, cutSelection, preparePaste } from "./clipboard.js";
import { StoredChoice } from "./stored-choice.js";
import {
  diagramHasPatternFills,
  diagramIsEmpty,
  exportJson,
  exportPdf,
  exportPng,
  exportSvg,
  exportTex,
  exportTfdg,
} from "./export.js";

/** A menu action handler. `value` is the optional payload from the entry. */
export type ActionHandler = (value: string | null) => void;

/** The complete, statically-checked map from action key to handler. */
export type ActionMap = Record<ActionKey, ActionHandler>;

/**
 * Viewport commands the actions can trigger. Implemented by the
 * CanvasViewport, late-bound in main.ts (the viewport is constructed after
 * the menubar; by the time an action can run, the bindings are in place).
 */
export interface ViewActions {
  /** Full default framing — fit page width + center (File ▸ New/Open). */
  resetView(): void;
  /** Center the A4 page in the usable canvas, keeping the zoom (Alt+C). */
  centerPage(): void;
  /** Back to the default zoom level, without recentring. */
  resetZoom(): void;
  /** Absolute zoom 100% (Alt+R). */
  zoom100(): void;
  /** Zoom in one menu step (Alt+I). */
  zoomIn(): void;
  /** Zoom out one menu step (Alt+O). */
  zoomOut(): void;
}

/** Dependencies the actions need to do their work. */
export interface ActionDeps {
  theme: ThemeController;
  /** The WASM scene — undo/redo and selection deletion go straight to it; the
   *  scene emits events so renderer and selection model update themselves. */
  scene: Scene;
  /** The live scene SVG group — exports clone it into a standalone figure. */
  sceneGroup: SVGGElement;
  /** Viewport commands (View menu + the File ▸ New/Open view reset). */
  view: ViewActions;
  /** Starts paste placement: the prepared objects follow the cursor until a
   *  click drops them. Wired to CanvasInput.beginPastePlacement in main.ts. */
  startPaste: (objects: SceneObject[]) => void;
}

/**
 * Builds the action map. The explicit ActionMap return type is what makes the
 * compiler enforce key/handler completeness against the menus.
 */
export function buildActions(deps: ActionDeps): ActionMap {
  return {
    "file.new": () => {
      void runNew(deps);
    },
    "file.open": () => {
      void runOpen(deps);
    },
    "file.save": () => {
      exportJson(deps.scene);
    },
    "edit.undo": () => {
      deps.scene.undo();
    },
    "edit.redo": () => {
      deps.scene.redo();
    },
    "edit.deleteSelection": () => {
      const ids = deps.scene.getSelection();
      if (ids.length > 0) deps.scene.removeObjects(ids);
    },
    "edit.cut": () => {
      cutSelection(deps.scene);
    },
    "edit.copy": () => {
      copySelection(deps.scene);
    },
    "edit.paste": () => {
      const objects = preparePaste();
      if (objects.length > 0) deps.startPaste(objects);
    },
    // Typst export: the scene as a `.tfdg` file (project JSON + each mathJax
    // label's rendered SVG), imported by the Typst package with
    // `#feyndrawgram(json("diagram.tfdg"))`. Sibling of the LaTeX export below.
    "export.cetz": () => {
      if (!exportTfdg(deps.scene)) void showError(EMPTY_DIAGRAM);
    },
    // LaTeX export: the scene in the FeynDrawGram command format, rendered by
    // the tex/ package (one \fdgnode/\fdgedge/… per object — compact,
    // hand-editable, no curve sampling).
    "export.tikz": () => {
      void runTexExport(deps);
    },
    "export.svg": () => {
      if (!exportSvg(deps.sceneGroup)) void showError(EMPTY_DIAGRAM);
    },
    "export.png": () => {
      void runPngExport(deps);
    },
    "export.pdf": () => {
      void runPdfExport(deps);
    },
    "help.docs": () => {
      // Open the user manual (a static PDF shipped under ./docs/) in a new tab.
      window.open("./docs/manual.pdf", "_blank", "noopener");
    },
    "help.about": () => {
      void showMessage(`About FeynDrawGram (v. ${APP_VERSION})`, aboutBody());
    },
    "settings.setTheme": (value) => {
      if (value === "light" || value === "dark" || value === "system") {
        deps.theme.set(value satisfies ThemeMode);
      }
    },
    "view.centerpage": () => {
      deps.view.centerPage();
    },
    "view.resetzoom": () => {
      deps.view.resetZoom();
    },
    "view.zoom100": () => {
      deps.view.zoom100();
    },
    "view.zoom10p": () => {
      deps.view.zoomIn();
    },
    "view.zoom10m": () => {
      deps.view.zoomOut();
    },
  };
}

/** Paragraphs of Help ▸ About, in the syntax of `paragraph`. */
const ABOUT_TEXT = [
  "Modern web app for creating LaTeX and Typst code from Feynman diagrams.",
  "We would like to thank the following for their feedback, beta testing of " +
    "the app, and suggestions: " +
    '#href("https://paolacappellazzi.github.io/index.html",' +
    '"Paola Cappellazzi"), ' +
    "Leonardo Coscia, Luca Cremonesi, Edoardo Loiero, Luca Milanese",
  "If you spot a bug or want to propose an improvement, please feel free to " +
    "open an issue on " +
    '#href("https://github.com/mbar02/FeynDrawGram/issues","GitHub").',
  'By #href("https://mbarbieri.it","Martino Barbieri") ' +
    "and Luigi de Gennaro.",
  "Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro. Free software, released under the " +
    '#href("./LICENSE","GNU General Public License"), version 3 or later. ' +
    '#href("./vendor/rust/LICENSES.txt","Third-party licenses").',
];

/** The privacy notice at the end of Help ▸ About, same syntax. It describes the
 *  GoatCounter script of index.template.html: keep the two in step. */
const PRIVACY_TEXT = [
  "Your diagrams stay on your device: the app never uploads them. It uses no " +
    "cookies. The theme, the editor mode, the view settings and the choice to " +
    "hide the LaTeX export warning are saved in your browser only.",
  "To know how many people use the app, this site counts visits with " +
    '#href("https://www.goatcounter.com","GoatCounter"), an open source ' +
    "service with servers in Finland and Germany. It records the page, the " +
    "referring site, browser, operating system, language, screen width and " +
    "country, as aggregate counts. The IP address is used to find the country " +
    "and to recognize repeated visits for up to 8 hours, and is not stored. " +
    'See the #href("https://www.goatcounter.com/help/privacy","GoatCounter ' +
    'privacy policy").',
  "The site is hosted in the European Union. Like most web servers, the " +
    "hosting provider may log the IP address and the time of each request, " +
    "to keep the site working and secure.",
  'The data controller is #href("https://mbarbieri.it","Martino Barbieri").',
];

/** Shown when an image/PDF export is attempted with an empty diagram. */
const EMPTY_DIAGRAM = "The diagram is empty — there is nothing to export.";

/**
 * PNG export: ask for the output resolution (DPI) via the unified dialog, then
 * rasterize at it. Bails early on an empty diagram so we don't prompt for
 * nothing.
 */
async function runPngExport(deps: ActionDeps): Promise<void> {
  if (diagramIsEmpty(deps.sceneGroup)) {
    void showError(EMPTY_DIAGRAM);
    return;
  }
  const dpi = await promptDpi({
    title: "Export PNG",
    message: "Choose the raster resolution for the exported image.",
    initial: 300,
    confirmLabel: "Export",
  });
  if (dpi === null) return; // cancelled
  if (!(await exportPng(deps.sceneGroup, dpi))) void showError(EMPTY_DIAGRAM);
}

/**
 * PDF export. The figure stays VECTOR, except pattern fills: the browser's
 * SVG→PDF engine rasterizes `<pattern>`s, so when the diagram uses any, we
 * ask for the DPI at which to bake the pattern tiles (the rest stays vector).
 * With no pattern fills the export is straight vector — no prompt. The
 * dialog's confirm click keeps the user activation alive, so the print
 * window opened right after isn't popup-blocked.
 */
async function runPdfExport(deps: ActionDeps): Promise<void> {
  if (diagramIsEmpty(deps.sceneGroup)) {
    void showError(EMPTY_DIAGRAM);
    return;
  }
  let patternDpi: number | null = null;
  if (diagramHasPatternFills(deps.sceneGroup)) {
    patternDpi = await promptDpi({
      title: "Export PDF — pattern resolution",
      message:
        "This diagram uses pattern fills. The browser's SVG→PDF engine " +
        "rasterizes patterns, so they are baked as images at the resolution " +
        "you choose here; everything else stays vector.",
      initial: 300,
      confirmLabel: "Print",
    });
    if (patternDpi === null) return; // cancelled
  }
  if (!(await exportPdf(deps.sceneGroup, patternDpi))) {
    void showError(EMPTY_DIAGRAM);
  }
}

/** Whether the LaTeX export warns first; "hide" after "Don't show again". */
const texWarning = new StoredChoice<"show" | "hide">(
  "fdg.texWarning",
  ["show", "hide"],
  "show",
);

/** LaTeX export, after the warning on slow compilation. */
async function runTexExport(deps: ActionDeps): Promise<void> {
  if (diagramIsEmpty(deps.sceneGroup)) {
    void showError(EMPTY_DIAGRAM);
    return;
  }
  if (texWarning.current === "show" && !(await confirmTexExport())) return;
  if (!exportTex(deps.scene)) void showError(EMPTY_DIAGRAM);
}

/** The warning. Resolves true to proceed; "Don't show again" is stored only
 *  then, not on Cancel. */
async function confirmTexExport(): Promise<boolean> {
  let hideNextTime = false;
  const body = document.createElement("div");
  body.className = "fdg-modal__help";
  body.append(
    paragraph(
      "Compiling the LaTeX export can be very slow. We recommend SVG or PDF " +
        "export instead.",
    ),
    checkboxInput("Don't show again", false, (checked) => {
      hideNextTime = checked;
    }),
  );
  const choice = await openModal({
    title: "LaTeX Export",
    body,
    buttons: [
      { id: "cancel", label: "Cancel" },
      { id: "export", label: "Export", primary: true },
    ],
    dismissId: "cancel",
  });
  if (choice !== "export") return false;
  if (hideNextTime) texWarning.set("hide");
  return true;
}

/** True when there is anything to lose: objects on canvas or undo/redo
 *  history. */
export function hasUnsavedWork(scene: Scene): boolean {
  return (
    scene.canUndo() ||
    scene.canRedo() ||
    scene.listObjects().length > 0
  );
}

/** Confirm modal for the destructive File actions. Resolves true to proceed. */
async function confirmDiscard(action: string): Promise<boolean> {
  const choice = await openModal({
    title: "Unsaved changes",
    body:
      `${action} will replace the current diagram. ` +
      `Unsaved changes will be lost. Continue?`,
    buttons: [
      { id: "continue", label: "Continue", primary: true },
      { id: "cancel", label: "Cancel" },
    ],
    dismissId: "cancel",
  });
  return choice === "continue";
}

/** File ▸ New: empty document (objects + history wiped) and default framing. */
async function runNew(deps: ActionDeps): Promise<void> {
  if (
    hasUnsavedWork(deps.scene) &&
    !(await confirmDiscard("Creating a new file"))
  ) {
    return;
  }
  deps.scene.clear();
  deps.view.resetView();
}

/** File ▸ Open: pick a saved JSON project and load it as the new document. */
async function runOpen(deps: ActionDeps): Promise<void> {
  if (hasUnsavedWork(deps.scene) && !(await confirmDiscard("Opening a file"))) {
    return;
  }
  const file = await pickFile("application/json,.json");
  if (file === null) return;
  try {
    const doc: unknown = JSON.parse(await file.text());
    const project = interpretProject(doc);
    if (project.futureVersion !== null) {
      // Newer-format file: warn, then best-effort load with the current
      // conventions (owner spec). Unknown fields are ignored by the WASM
      // deserializer; whatever they encoded may be lost on the next save.
      await showMessage(
        "Newer file version",
        `This file was saved by FeynDrawGram ${project.futureVersion}, ` +
          `newer than this app (version ${APP_VERSION}). It will be loaded ` +
          `using version-${APP_VERSION} conventions: unknown fields are ` +
          `ignored, and anything they encoded may be missing or lost when ` +
          `you save.`,
      );
    }
    deps.scene.loadObjects(project.objects);
    deps.view.resetView();
  } catch (err) {
    void showError(
      `Could not open "${file.name}": not a valid FeynDrawGram project file. ` +
        `(${err instanceof Error ? err.message : String(err)})`,
    );
  }
}

/** A parsed project: the objects to load, plus the file's version when it is
 *  NEWER than this app (null otherwise — nothing to warn about). */
interface InterpretedProject {
  objects: SceneObject[];
  futureVersion: number | null;
}

/**
 * Version dispatcher for File ▸ Open (the version is MAJOR.MINOR as a float —
 * see core/version.ts):
 *   - a document with no `format` tag but the v1 arrays → the legacy 1.0
 *     format (a missing version means 1.0) → `convertV1`;
 *   - `format: "feyndrawgram"` → the native format; a `version` greater than
 *     APP_VERSION is reported back so the caller can warn before the
 *     best-effort load (unknown fields are ignored by the WASM boundary).
 * Throws with a readable message for anything else; the per-object shape is
 * re-validated by the WASM deserializer on `loadObjects`.
 */
function interpretProject(doc: unknown): InterpretedProject {
  if (looksLikeV1(doc)) {
    return { objects: convertV1(doc), futureVersion: null };
  }
  if (typeof doc !== "object" || doc === null) {
    throw new Error("not a JSON object");
  }
  const d = doc as { format?: unknown; version?: unknown; objects?: unknown };
  if (d.format !== "feyndrawgram") {
    throw new Error('missing format: "feyndrawgram" (and not a 1.0 document)');
  }
  if (!Array.isArray(d.objects)) {
    throw new Error("missing objects array");
  }
  const version = typeof d.version === "number" ? d.version : APP_VERSION;
  return {
    objects: d.objects as SceneObject[],
    futureVersion: version > APP_VERSION ? version : null,
  };
}

/** Opens the browser file picker; resolves with the chosen file or null. */
function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => {
      resolve(input.files?.[0] ?? null);
    });
    // `cancel` fires (modern browsers) when the dialog is dismissed.
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

/** The body of Help ▸ About: the credits, then the privacy notice. */
function aboutBody(): HTMLElement {
  const title = document.createElement("h2");
  title.className = "fdg-modal__title";
  title.textContent = "Privacy";
  const body = document.createElement("div");
  body.className = "fdg-modal__help";
  body.append(paragraphs(ABOUT_TEXT), title, paragraphs(PRIVACY_TEXT));
  return body;
}

/** A modal body with one <p> per text. */
function paragraphs(texts: readonly string[]): HTMLElement {
  const div = document.createElement("div");
  div.append(...texts.map(paragraph));
  return div;
}

/** A <p> from plain text, where `#href("url","text")` becomes a link. */
function paragraph(text: string): HTMLParagraphElement {
  const p = document.createElement("p");
  let end = 0;
  for (const match of text.matchAll(/#href\("([^"]+)","([^"]+)"\)/g)) {
    const [source, url, label] = match;
    const a = document.createElement("a");
    a.href = url!;
    a.textContent = label!;
    a.target = "_blank";
    a.rel = "noopener";
    p.append(text.slice(end, match.index), a);
    end = match.index + source.length;
  }
  p.append(text.slice(end));
  return p;
}
