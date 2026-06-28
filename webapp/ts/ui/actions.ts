/* =============================================================================
 * ui/actions.ts — Typed action map for menu commands
 * -----------------------------------------------------------------------------
 * Each menu entry names an action via a key (ts/core/menus.ts). Here we bind
 * every key to a function. The map type is Record<ActionKey, ActionHandler>,
 * so the compiler guarantees:
 *   - every action key used in the menus has a handler;
 *   - there are no handlers for keys that no menu uses.
 * This removes the "stringly-typed, missing at runtime" failure mode.
 * ========================================================================== */

import type { ActionKey } from "../core/menus.js";
import type { ThemeController } from "./theme.js";
import type { ThemeMode } from "../types.js";
import type { Scene, SceneObject } from "../generated/wasm/engine.js";
import { APP_VERSION } from "../core/version.js";
import { openModal, showMessage, showError } from "./dialog.js";
import { convertV1, looksLikeV1 } from "./import-v1.js";
import { copySelection, cutSelection, preparePaste } from "./clipboard.js";
import {
  diagramHasPatternFills,
  exportJson,
  exportPdf,
  exportPng,
  exportSvg,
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
      exportJson(deps.scene)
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
    // TikZ/CeTZ are NOT direct code exports: each opens a help window
    // explaining how to include the exported figure in that language.
    "export.cetz": () => {
      void showMessage(
        "Use in Typst",
        msgNode(
          "fdg-modal__help",
          [
            'text',
"Exporting CeTZ code is extremely inefficient, as it would require sampling "+
"many curves, resulting in unreadable code that is difficult to modify by "+
"hand."
          ],[
            'text',
"A package to quickly handle importing into Typst will be available soon. For "+
"now, we suggest exporting to SVG and importing the image using:"
          ],
          [
            'code',
            '#image("diagram.svg", width: 50%)'
          ],
          [
            'text',
"SVG keeps the figure vector (crisp at any size); PNG is a raster fallback."
          ]
        ),
      );
    },
    "export.tikz": () => {
      void showMessage(
        "Use in LaTeX",
        msgNode(
          "fdg-modal__help",
          [
            'text',
"Exporting TikZ code is extremely inefficient, as it would require sampling "+
"many curves, resulting in unreadable code that is difficult to modify by "+
"hand."
          ],[
            'text',
"A package to quickly handle importing into LaTeX will be available soon. For "+
"now, we suggest exporting to SVG and importing the image importing the package"
          ],
          [
            'code',
            '\\usepackage{svg}'
          ],
          [
            'text',
"into the preamble, and using:"
          ],
          [
            'code',
            '\\includesvg[width=0.5\\textwidth]{diagram}'
          ],
          [
            'text',
"SVG keeps the figure vector (crisp at any size); PNG is a raster fallback."
          ]
        ),
      );
    },
    "export.svg": () => {
      if (!exportSvg(deps.sceneGroup)) void showError(EMPTY_DIAGRAM);
    },
    "export.png": () => {
      void exportPng(deps.sceneGroup).then((ok) => {
        if (!ok) void showError(EMPTY_DIAGRAM);
      });
    },
    "export.pdf": () => {
      void runPdfExport(deps);
    },
    "help.docs": () => {
      // Open the user manual (a static PDF shipped under ./docs/) in a new tab.
      window.open("./docs/manual.pdf", "_blank", "noopener");
    },
    "help.about": () => {
      void showMessage(
        `About FeynDrawGram (v. ${APP_VERSION})`,
        msgNode(
          "",
          [
            'text',
"Modern web app for creating LaTeX and Typst code from Feynman diagrams."
          ],[
            'text',
"We would like to thank the following for their feedback, beta testing of the "+
"app, and suggestions: "+
"Leonardo Coscia, Luca Cremonesi, Edoardo Loiero, Luca Milanese"
          ],[
            'text',
"If you spot a bug or want to propose an improvement, please feel free to "+
"open an issue on "+
"#href(\"https://github.com/mbar02/FeynDrawGram/issues\",\"GitHub\")."
          ],[
            'text',
"By #href(\"https://mbarbieri.it\",\"Martino Barbieri\") "+
"and Luigi de Gennaro"
          ],[
            'text',
"#href(\"./LICENSE\",\"License\")"
          ]
      ));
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

/** Shown when an image/PDF export is attempted with an empty diagram. */
const EMPTY_DIAGRAM = "The diagram is empty — there is nothing to export.";

/**
 * PDF export with a pattern-fill warning: browsers RASTERIZE SVG `<pattern>`
 * fills when printing to PDF, so a diagram using patterns is told up front
 * (suggesting the fully-vector SVG export) and can cancel. A vector-clean PDF
 * path for patterns is a known TODO. The confirm button click keeps the user
 * activation alive, so the print window opened right after isn't popup-blocked.
 */
async function runPdfExport(deps: ActionDeps): Promise<void> {
  if (diagramHasPatternFills(deps.sceneGroup)) {
    const choice = await openModal({
      title: "Pattern fills and PDF",
      body:
        "This diagram uses pattern fills. When printing to PDF, the browser " +
        "rasterizes patterns: they won't stay vector in the resulting file. " +
        "For a fully vector figure, use the SVG export instead.",
      buttons: [
        { id: "continue", label: "Print anyway", primary: true },
        { id: "cancel", label: "Cancel" },
      ],
      dismissId: "cancel",
    });
    if (choice !== "continue") return;
  }
  if (!exportPdf(deps.sceneGroup)) void showError(EMPTY_DIAGRAM);
}

/** True when there is anything to lose: objects on canvas or undo/redo history.
 *  Same test as the beforeunload guard in main.ts. */
function hasUnsavedWork(scene: Scene): boolean {
  return (
    scene.canUndo() ||
    scene.canRedo() ||
    Array.from(scene.listObjects()).length > 0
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

/**
 * Check the string and convert \n into <br> and #href("url","text") into <a>.
 * Returns DocumentFragment that can be appended to the DOM.
 */
function htmlFormat(content: string): HTMLParagraphElement {
  const p = document.createElement("p");
  // Regex search
  const regex = /\n|#href\("([^"]+)"\s*,\s*"([^"]+)"\)/g;
  
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    // 1. Add simple text before the first match.
    if (match.index > lastIndex) {
      p.appendChild(
        document.createTextNode(content.substring(lastIndex, match.index))
      );
    }

    // 2. It check the match
    if (match[0] === "\n") {
      p.appendChild(document.createElement("br"));
    } else {
      // match[1]: URL, match[2]: text
      const link = document.createElement("a");
      link.href = match[1];
      link.textContent = match[2];
      link.target = "_blank";
      link.rel = "noopener";
      p.appendChild(link);
    }

    lastIndex = regex.lastIndex;
  }

  // 3. End of the text
  if (lastIndex < content.length) {
    p.appendChild(document.createTextNode(content.substring(lastIndex)));
  }

  return p;
}

/**
 * Builds a modal body.
 */
type msgTuple = ['text'|'code', string];

function msgNode(className: string, ...elements: msgTuple[]): HTMLElement {
  const div = document.createElement("div");

  div.className = className;

  const nodes = elements.map(
    ([type, content]) => {
      if (type == 'text') {
        const p = htmlFormat(content);
        return p;
      } else if (type == 'code') {
        const pre = document.createElement("pre");
        pre.className = "fdg-modal__code";
        pre.textContent = content;
        return pre;
      } else {
        const p = document.createElement("div");
        return p;
      }
    }
  )
  div.append(...nodes);
  return div;
}