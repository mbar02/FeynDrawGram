/* =============================================================================
 * ui/composites/controls.ts — Controls shared by the composite editors
 * -----------------------------------------------------------------------------
 * Commit convention: controls commit on `change` (Enter or blur for a typed
 * field), NEVER on `input`. A commit reaches the engine and the panel is
 * rebuilt, so committing at every keystroke would replace the field while the
 * user is still typing in it.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/** A labeled row inside a composite. */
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

interface NumberBounds {
  min?:  number;
  max?:  number;
  step?: number;
}

/** A row with a number field. Text that is not a number is rejected: the field
 *  goes back to its last valid value. */
export function numberRow(
  label: string,
  value: number,
  bounds: NumberBounds,
  onChange: (value: number) => void,
): HTMLElement {
  const input = document.createElement("input");
  input.type = "number";
  input.value = String(value);
  if (bounds.min !== undefined) input.min = String(bounds.min);
  if (bounds.max !== undefined) input.max = String(bounds.max);
  if (bounds.step !== undefined) input.step = String(bounds.step);

  let last = value;
  input.addEventListener("change", () => {
    const next = Number(input.value);
    if (input.value === "" || !Number.isFinite(next)) {
      input.value = String(last);
      return;
    }
    last = next;
    onChange(next);
  });
  return compositeRow(label, input);
}

export function selectInput<V extends string>(
  options: ReadonlyArray<{ value: V; label: string }>,
  current: V,
): HTMLSelectElement {
  const select = document.createElement("select");
  for (const { value, label } of options) {
    select.add(new Option(label, value, false, value === current));
  }
  return select;
}

/** A row with a dropdown. */
export function selectRow<V extends string>(
  label: string,
  options: ReadonlyArray<{ value: V; label: string }>,
  current: V,
  onChange: (value: V) => void,
): HTMLElement {
  const select = selectInput(options, current);
  select.addEventListener("change", () => onChange(select.value as V));
  return compositeRow(label, select);
}

/** A checkbox followed by its label. */
export function checkboxInput(
  label: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
): HTMLLabelElement {
  const row = document.createElement("label");
  row.className = "fdg-view-options__check-row";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  const text = document.createElement("span");
  text.textContent = label;
  row.append(input, text);
  return row;
}

export function button(
  label: string,
  onClick: () => void,
  className = "fdg-composite__btn",
): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.className = className;
  b.addEventListener("click", onClick);
  return b;
}
