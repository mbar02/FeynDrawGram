/* =============================================================================
 * ui/dialog.ts — One reusable modal dialog for the whole app
 * -----------------------------------------------------------------------------
 * A single, generic modal used for every "interaction window" the editor needs
 * — built once, used everywhere (owner's call):
 *   - error / info messages    → `showMessage` / `showError`
 *   - text input & editing     → `promptText` (TextTool insert / edit)
 *   - About box                → `showMessage` with the app blurb
 *
 * `openModal` is the generic core: a backdrop + a centered themed box with a
 * title, a body (a string → a paragraph, or any DOM node — e.g. a form), and a
 * row of buttons. It returns a Promise that resolves with the id of the button
 * the user pressed, or the `dismissId` on Escape / backdrop click. The thin
 * helpers below build the common shapes on top of it. Keyboard: Enter triggers
 * the `primary` button (except inside a <textarea>), Escape dismisses. Focus is
 * moved into the dialog on open and restored on close.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

interface ModalButtonSpec {
  /** Identifier resolved by the promise when this button is pressed. */
  id: string;
  label: string;
  /** Accent-styled and triggered by Enter. At most one button should set it. */
  primary?: boolean;
}

interface ModalSpec {
  title: string;
  /** String → rendered as a paragraph; Node → appended as-is (form, etc.). */
  body: string | Node;
  buttons: ModalButtonSpec[];
  /** id resolved on Escape / backdrop click. Defaults to the first button's. */
  dismissId?: string;
  /** Element focused when the dialog opens (e.g. an input). */
  initialFocus?: HTMLElement;
}

/** Opens a modal; resolves with the pressed button's id (or `dismissId`). */
export function openModal(spec: ModalSpec): Promise<string> {
  return new Promise<string>((resolve) => {
    const prevFocus = document.activeElement as HTMLElement | null;

    const backdrop = el("div", "fdg-modal-backdrop");
    const dialog = el("div", "fdg-modal");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", spec.title);

    const header = el("div", "fdg-modal__header");
    const title = el("h2", "fdg-modal__title");
    title.textContent = spec.title;
    header.appendChild(title);
    dialog.appendChild(header);

    const body = el("div", "fdg-modal__body");
    if (typeof spec.body === "string") {
      const p = document.createElement("p");
      p.textContent = spec.body;
      body.appendChild(p);
    } else {
      body.appendChild(spec.body);
    }
    dialog.appendChild(body);

    const footer = el("div", "fdg-modal__footer");
    const dismissId = spec.dismissId ?? spec.buttons[0]?.id ?? "";
    let primaryId: string | null = null;
    let settled = false;

    const close = (id: string): void => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      // Restore focus to whatever had it before the dialog opened.
      prevFocus?.focus?.();
      resolve(id);
    };

    for (const b of spec.buttons) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "fdg-modal__btn" + (b.primary ? " fdg-modal__btn--primary" : "");
      btn.textContent = b.label;
      btn.addEventListener("click", () => close(b.id));
      footer.appendChild(btn);
      if (b.primary) primaryId = b.id;
    }
    dialog.appendChild(footer);

    backdrop.appendChild(dialog);
    backdrop.addEventListener("pointerdown", (ev) => {
      // Click on the backdrop itself (outside the dialog box) dismisses.
      if (ev.target === backdrop) close(dismissId);
    });

    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        close(dismissId);
      } else if (ev.key === "Enter" && primaryId !== null) {
        // Enter confirms — but in a multi-line textarea it's a newline.
        const tag = (ev.target as HTMLElement | null)?.tagName;
        if (tag !== "TEXTAREA") {
          ev.preventDefault();
          ev.stopPropagation();
          close(primaryId);
        }
      }
    };
    // Capture phase + stopPropagation so the modal's Escape/Enter never leak to
    // the canvas tools / viewport while it's open.
    document.addEventListener("keydown", onKey, true);

    document.body.appendChild(backdrop);
    const focusTarget =
      spec.initialFocus ??
      footer.querySelector<HTMLElement>(".fdg-modal__btn--primary") ??
      footer.querySelector<HTMLElement>("button");
    focusTarget?.focus();
  });
}

/* -------------------------------------------------------------------------- */
/* Thin helpers                                                               */
/* -------------------------------------------------------------------------- */

/** A titled message with a single OK button. Resolves when dismissed. */
export function showMessage(title: string, body: string | Node): Promise<void> {
  return openModal({
    title,
    body,
    buttons: [{ id: "ok", label: "OK", primary: true }],
  }).then(() => undefined);
}

/** An error message (title "Error", single OK). */
export function showError(message: string): Promise<void> {
  return showMessage("Error", message);
}

/**
 * Prompts for a line of text (replaces window.prompt). Resolves with the typed
 * string on OK, or null on Cancel / Escape / backdrop. `initial` pre-fills the
 * field (and is selected) for editing.
 */
export function promptText(
  title: string,
  initial = "",
): Promise<string | null> {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "fdg-modal__input";
  input.value = initial;

  const result = openModal({
    title,
    body: input,
    buttons: [
      { id: "cancel", label: "Cancel" },
      { id: "ok", label: "OK", primary: true },
    ],
    dismissId: "cancel",
    initialFocus: input,
  });
  // openModal mounted + focused synchronously; select the text so an edit can
  // be retyped immediately.
  input.select();
  return result.then((id) => (id === "ok" ? input.value : null));
}

/** Options for {@link promptDpi}. */
export interface DpiPromptSpec {
  title: string;
  /** Explanatory line shown above the input. */
  message: string;
  /** Pre-filled DPI (default 300). */
  initial?: number;
  /** Label of the confirm button (default "Export"). */
  confirmLabel?: string;
}

/**
 * Prompts for an export resolution in DPI. Resolves with the chosen positive
 * DPI on confirm, or null on Cancel / Escape / backdrop. Used by the raster
 * (PNG) and pattern-in-PDF export flows so the user controls the output
 * resolution before anything is produced.
 */
export function promptDpi(spec: DpiPromptSpec): Promise<number | null> {
  const wrap = el("div", "fdg-modal__field");
  const p = document.createElement("p");
  p.textContent = spec.message;

  const label = document.createElement("label");
  label.className = "fdg-modal__label";
  label.textContent = "Resolution (DPI)";
  const input = document.createElement("input");
  input.type = "number";
  input.min = "18";
  input.max = "2400";
  input.step = "1";
  input.className = "fdg-modal__input";
  input.value = String(spec.initial ?? 300);
  label.appendChild(input);
  wrap.append(p, label);

  const result = openModal({
    title: spec.title,
    body: wrap,
    buttons: [
      { id: "cancel", label: "Cancel" },
      { id: "ok", label: spec.confirmLabel ?? "Export", primary: true },
    ],
    dismissId: "cancel",
    initialFocus: input,
  });
  input.select();
  return result.then((id) => {
    if (id !== "ok") return null;
    const n = Number(input.value);
    return Number.isFinite(n) && n > 0 ? n : null;
  });
}

/* -------------------------------------------------------------------------- */

/** Creates an element with a class. */
function el(tag: string, className: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}
