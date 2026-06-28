/* =============================================================================
 * ui/composites/color-editor.ts — Custom RGBA color picker (popover)
 * -----------------------------------------------------------------------------
 * The native <input type=color> is RGB-only — it can't edit the alpha channel,
 * which we need throughout the editor. So this is a hand-built picker: a swatch
 * button that opens a popover with
 *
 *   - a 16-color discrete palette (one click to pick);
 *   - an alpha slider;
 *   - an editable RGBA / hex code field;
 *   - an editable CMYKA code field;
 *   - an eyedropper to SAMPLE any color already drawn on screen (uses the
 *     native EyeDropper API; the button is hidden when the browser lacks it).
 *
 * Commit convention (matches the panel-wide rule, see controls.ts):
 *   - palette swatch / eyedropper  → commit immediately (a click IS the edit);
 *   - alpha slider                 → preview on `input`, commit on `change`
 *                                    (pointer release);
 *   - RGBA / CMYKA text fields      → commit on `change` (Enter or blur), never
 *                                    per-keystroke.
 * A commit fires `onChange`, which the panel forwards to the engine; that
 * triggers a full panel re-paint, so the popover closes after each commit (it
 * is reopened for the next adjustment). The popover is positioned `fixed` and
 * appended to <body> so the panel's `overflow: hidden` can't clip it.
 *
 * The public surface is unchanged (`CompositeEditor<Color>`), so every existing
 * call site (StrokeEditor, FillingEditor, PatternEditor, and the panel's flat
 * "color" field) keeps working without modification.
 * ========================================================================== */

import type { Color } from "../../core/color.js";
import {
  DISCRETE_PALETTE_16,
  formatCmyka,
  parseColor,
  parseCmyka,
  toCss,
  toHex,
  toRgbaString,
} from "../../core/color.js";
import type { CompositeEditor } from "./types.js";
import { ICON_SVG } from "../../generated/icons.gen.js";

/* The EyeDropper API isn't reliably present in the TS DOM lib across versions,
 * so we read it off the global through an unknown cast — no global
 * augmentation, which could clash with a lib that already declares it. */
interface EyeDropperLike {
  open(): Promise<{ sRGBHex: string }>;
}
type EyeDropperCtor = new () => EyeDropperLike;

function getEyeDropperCtor(): EyeDropperCtor | undefined {
  return (globalThis as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;
}

/** Builds a fresh ColorEditor seeded with `initial`. */
export function createColorEditor(initial: Color): CompositeEditor<Color> {
  const wrap = document.createElement("span");
  wrap.className = "fdg-color-control";

  let draft: Color = { ...initial };
  let listener: ((v: Color) => void) | null = null;

  // Popover + the document-level listeners that dismiss it. Held so we can
  // tear them all down in one place (closePopover).
  let popover: HTMLElement | null = null;
  let onDocPointer: ((e: PointerEvent) => void) | null = null;
  let onDocKey: ((e: KeyboardEvent) => void) | null = null;

  // Live references to the popover's editable fields, so a change from one
  // input (or an external setValue) keeps the others in sync.
  let alphaInput: HTMLInputElement | null = null;
  let rgbaInput: HTMLInputElement | null = null;
  let cmykaInput: HTMLInputElement | null = null;

  /* ---- Trigger swatch --------------------------------------------------- */

  const swatch = document.createElement("button");
  swatch.type = "button";
  swatch.className = "fdg-color-swatch";
  swatch.setAttribute("aria-haspopup", "dialog");
  swatch.addEventListener("click", () => {
    if (popover) closePopover();
    else openPopover();
  });
  wrap.appendChild(swatch);
  paintSwatch();

  function paintSwatch(): void {
    swatch.style.setProperty("--swatch-color", toCss(draft));
    swatch.title = toHex(draft);
  }

  /* ---- Draft mutation + commit ------------------------------------------ */

  /** Updates the draft, repaints swatch + fields; optionally commits. */
  function setDraft(c: Color, commit: boolean): void {
    draft = { ...c };
    paintSwatch();
    syncFields();
    if (commit) fireCommit();
  }

  /** Commits the draft to the listener. Closes the popover first (the listener
   *  triggers a panel re-paint that rebuilds this editor). */
  function fireCommit(): void {
    closePopover();
    if (listener) listener({ ...draft });
  }

  /** Pushes the current draft into the popover's input values (no commit). */
  function syncFields(): void {
    if (alphaInput) alphaInput.value = String(draft.a);
    if (rgbaInput) rgbaInput.value = toRgbaString(draft);
    if (cmykaInput) cmykaInput.value = formatCmyka(draft);
  }

  /* ---- Popover ---------------------------------------------------------- */

  function openPopover(): void {
    popover = document.createElement("div");
    popover.className = "fdg-color-popover";
    popover.setAttribute("role", "dialog");

    popover.appendChild(buildPalette());
    popover.appendChild(buildAlphaRow());
    popover.appendChild(buildCodeRow("RGBA / hex", "rgba"));
    popover.appendChild(buildCodeRow("CMYKA", "cmyka"));
    const eye = buildEyedropper();
    if (eye) popover.appendChild(eye);

    document.body.appendChild(popover);
    syncFields();
    positionPopover();

    // Dismiss on outside pointerdown or Escape. Capture phase so we see the
    // event before it is consumed elsewhere; the swatch itself is excluded so
    // its click can toggle the popover closed instead of double-handling.
    onDocPointer = (e: PointerEvent): void => {
      const t = e.target as Node;
      if (popover && !popover.contains(t) && !swatch.contains(t)) {
        closePopover();
      }
    };
    onDocKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") closePopover();
    };
    document.addEventListener("pointerdown", onDocPointer, true);
    document.addEventListener("keydown", onDocKey, true);
  }

  function closePopover(): void {
    if (onDocPointer) {
      document.removeEventListener("pointerdown", onDocPointer, true);
    }
    if (onDocKey) document.removeEventListener("keydown", onDocKey, true);
    onDocPointer = null;
    onDocKey = null;
    alphaInput = null;
    rgbaInput = null;
    cmykaInput = null;
    if (popover) popover.remove();
    popover = null;
  }

  /** Anchors the fixed popover just below the swatch, flipping above if it
   *  would overflow the viewport bottom. */
  function positionPopover(): void {
    if (!popover) return;
    const r = swatch.getBoundingClientRect();
    const pop = popover.getBoundingClientRect();
    const margin = 4;
    let top = r.bottom + margin;
    if (top + pop.height > window.innerHeight - margin) {
      top = Math.max(margin, r.top - margin - pop.height);
    }
    let left = r.left;
    if (left + pop.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - margin - pop.width);
    }
    popover.style.top = `${top}px`;
    popover.style.left = `${left}px`;
  }

  function buildPalette(): HTMLElement {
    const grid = document.createElement("div");
    grid.className = "fdg-color-palette";
    for (const c of DISCRETE_PALETTE_16) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "fdg-color-palette__sw";
      b.style.setProperty("--swatch-color", toCss(c));
      b.title = toHex(c);
      b.addEventListener("click", () => setDraft({ ...c }, true));
      grid.appendChild(b);
    }
    return grid;
  }

  function buildAlphaRow(): HTMLElement {
    const row = popoverRow("Alpha");
    const alpha = document.createElement("input");
    alpha.type = "range";
    alpha.min = "0";
    alpha.max = "1";
    alpha.step = "0.01";
    alpha.value = String(draft.a);
    // Live-preview while dragging; commit only on release (change).
    alpha.addEventListener("input", () => {
      draft = { ...draft, a: Number(alpha.value) };
      paintSwatch();
      if (rgbaInput) rgbaInput.value = toRgbaString(draft);
      if (cmykaInput) cmykaInput.value = formatCmyka(draft);
    });
    alpha.addEventListener("change", () => {
      draft = { ...draft, a: Number(alpha.value) };
      fireCommit();
    });
    alphaInput = alpha;
    row.appendChild(alpha);
    return row;
  }

  function buildCodeRow(label: string, kind: "rgba" | "cmyka"): HTMLElement {
    const row = popoverRow(label);
    const input = document.createElement("input");
    input.type = "text";
    input.className = "fdg-color-code";
    input.value = kind === "rgba" ? toRgbaString(draft) : formatCmyka(draft);
    input.spellcheck = false;
    input.addEventListener("change", () => {
      const parsed =
        kind === "rgba" ? parseColor(input.value) : parseCmyka(input.value);
      if (parsed) setDraft(parsed, true);
      else syncFields(); // reject: restore the last valid value
    });
    if (kind === "rgba") rgbaInput = input;
    else cmykaInput = input;
    row.appendChild(input);
    return row;
  }

  /** The eyedropper button, or null when the browser has no EyeDropper API. */
  function buildEyedropper(): HTMLElement | null {
    const Ctor = getEyeDropperCtor();
    if (!Ctor) return null;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fdg-color-eyedropper";
    const icon = document.createElement("span");
    icon.className = "fdg-color-eyedropper__icon";
    const svg = ICON_SVG["dropper"];
    if (svg) icon.innerHTML = svg;
    const label = document.createElement("span");
    label.textContent = "Sample drawn color";
    btn.append(icon, label);
    btn.addEventListener("click", () => {
      void new Ctor()
        .open()
        .then((res) => {
          const c = parseColor(res.sRGBHex);
          // Keep the current alpha — EyeDropper reports opaque sRGB only.
          if (c) setDraft({ ...c, a: draft.a }, true);
        })
        .catch(() => {
          /* user aborted the pick — leave the draft untouched */
        });
    });
    return btn;
  }

  return {
    element: wrap,
    getValue: () => ({ ...draft }),
    setValue(v) {
      draft = { ...v };
      paintSwatch();
      syncFields();
    },
    onChange(handler) {
      listener = handler;
    },
  };
}

/** A small labeled row used inside the popover. */
function popoverRow(label: string): HTMLElement {
  const row = document.createElement("div");
  row.className = "fdg-color-popover__row";
  const lab = document.createElement("span");
  lab.className = "fdg-color-popover__label";
  lab.textContent = label;
  row.appendChild(lab);
  return row;
}
