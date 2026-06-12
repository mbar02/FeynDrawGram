/* =============================================================================
 * ui/composites/controls.ts — Tiny DOM helpers shared by every composite editor
 * -----------------------------------------------------------------------------
 * Keeps the per-editor code focused on its data shape. Each helper builds the
 * smallest possible DOM piece and exposes a uniform read/write API.
 *
 * Conventions:
 *   - rows are .fdg-composite-row (label + control side by side);
 *   - editors are themselves a small block container (.fdg-composite) so the
 *     panel can give them their own visual frame in CSS.
 * ========================================================================== */

/** A composite editor's outer container. */
export function compositeContainer(): HTMLElement {
  const el = document.createElement("div");
  el.className = "fdg-composite";
  return el;
}

/** A single labeled row inside a composite. */
export function compositeRow(label: string, control: HTMLElement): HTMLElement {
  const row = document.createElement("div");
  row.className = "fdg-composite-row";
  const lab = document.createElement("span");
  lab.className = "fdg-composite-row__label";
  lab.textContent = label;
  const wrap = document.createElement("span");
  wrap.className = "fdg-composite-row__control";
  wrap.appendChild(control);
  row.append(lab, wrap);
  return row;
}

/* -------------------------------------------------------------------------- */
/* Tiny typed input factories                                                  */
/* -------------------------------------------------------------------------- */

/**
 * A `<input type=number>`.
 *
 * IMPORTANT — commit convention: listen on the `"change"` event, NOT
 * `"input"`. Every composite editor's onChange ultimately calls
 * `applyProperty`, which mutates the engine and fires the panel's
 * `onSelectionChange` → a FULL re-render that rebuilds every control. With
 * `"input"` that happens on every keystroke, so the field is recreated mid-
 * typing and loses focus — you can't enter a multi-digit number. `"change"`
 * fires once the edit is committed (Enter or blur), which is exactly when we
 * want to push the value. Click-driven controls (select, checkbox) already
 * commit on their own `"change"`, so this only matters for free-text/number
 * fields.
 */
export function numberInput(
  value: number,
  opts: { min?: number; max?: number; step?: number } = {},
): HTMLInputElement {
  const n = document.createElement("input");
  n.type = "number";
  n.value = String(value);
  if (opts.min !== undefined) n.min = String(opts.min);
  if (opts.max !== undefined) n.max = String(opts.max);
  if (opts.step !== undefined) n.step = String(opts.step);
  return n;
}

export function selectInput<V extends string>(
  options: ReadonlyArray<{ value: V; label: string }>,
  current: V,
): HTMLSelectElement {
  const sel = document.createElement("select");
  for (const o of options) {
    const opt = document.createElement("option");
    opt.value = o.value;
    opt.textContent = o.label;
    if (o.value === current) opt.selected = true;
    sel.appendChild(opt);
  }
  return sel;
}

export function checkboxInput<V extends string>(
  label: V,
  value: boolean,
  onChange?: (inp: HTMLInputElement) => void
): HTMLLabelElement {
  const cb  = document.createElement("label");
  const input = document.createElement("input");
  const text  = document.createElement("span");
  cb.className = "fdg-view-options__check-row";
  input.type = "checkbox";
  input.checked = value;
  if(onChange) {
    input.addEventListener("change", () => { onChange(input) });
  }
  text.textContent = label;
  cb.appendChild(input);
  cb.appendChild(text);
  return cb;
}

export function textInput(value: string): HTMLInputElement {
  const t = document.createElement("input");
  t.type = "text";
  t.value = value;
  return t;
}

/* -------------------------------------------------------------------------- */
/* Safe number reader (returns fallback if input is empty/NaN)                */
/* -------------------------------------------------------------------------- */

export function readNumber(el: HTMLInputElement, fallback: number): number {
  if (el.value === "") return fallback;
  const n = Number(el.value);
  return Number.isFinite(n) ? n : fallback;
}
