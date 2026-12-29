/* =============================================================================
 * ui/composites/composite-editor.ts — Base of the composite editors
 * -----------------------------------------------------------------------------
 * A composite editor edits a structured value (a stroke, a fill, a list of
 * markers…) with several controls. On every edit it hands over a `Change`, not
 * the resulting value: with several objects selected the panel applies it to
 * the value of EACH object, so what the user did not touch stays as it was.
 *
 * The other objects may hold another variant than the one on screen (no stroke
 * next to a line). A change must leave alone a value it does not concern:
 * `merge` and `nested` take care of it for the fields, `toKind` for the kinds.
 *
 * An editor is only a `build` function: from the current value to its controls.
 * This class holds the value and offers the two ways a control can change it:
 *   update    the controls on screen stay valid (e.g. a number was typed in);
 *   rebuild   the set of controls changes with the value (e.g. another kind).
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/** An edit, as a function from the old value to the new one. */
export type Change<T> = (value: T) => T;

/** The fields of a union, whichever variant has them, and their types. */
type FieldOf<T> = T extends unknown ? keyof T : never;
type ValueOf<T, K> = T extends unknown
  ? K extends keyof T
    ? T[K]
    : never
  : never;

type Build<T> = (value: T, editor: CompositeEditor<T>) => HTMLElement[];

export class CompositeEditor<T> {
  readonly element = document.createElement("div");

  constructor(
    private value: T,
    private readonly onChange: (change: Change<T>) => void,
    private readonly build: Build<T>,
  ) {
    this.element.className = "fdg-composite";
    this.refresh();
  }

  /** Changes the value; the controls are left alone. */
  update(change: Change<T>): void {
    this.value = change(this.value);
    this.onChange(change);
  }

  /** `update` for some fields of the value. */
  merge(fields: Partial<T>): void {
    const shown = this.value;
    this.update((value) =>
      Object.keys(fields).every((key) => takesField(value, key, shown))
        ? { ...value, ...fields }
        : value,
    );
  }

  /** The `onChange` of a child editor that edits the field `key`. */
  nested<K extends FieldOf<T>>(
    key: K,
  ): (change: Change<ValueOf<T, K>>) => void {
    return (change) => {
      const shown = this.value;
      this.update((value) => {
        if (!takesField(value, key, shown)) return value;
        const own = (value as Record<K, ValueOf<T, K>>)[key];
        return { ...value, [key]: change(own) };
      });
    };
  }

  /** Changes the value and builds the controls again. */
  rebuild(change: Change<T>): void {
    this.value = change(this.value);
    this.refresh();
    this.onChange(change);
  }

  /** Builds the controls again; the value stays. */
  refresh(): void {
    this.element.replaceChildren(...this.build(this.value, this));
  }
}

/** The switch to another kind. A value already of that kind stays as it is. */
export function toKind<T extends { kind: string }>(
  kind: T["kind"],
  convert: Change<T>,
): Change<T> {
  return (value) => (value.kind === kind ? value : convert(value));
}

/** Whether `value` can take the field `key` of `shown`, the value on screen: it
 *  has the field, or is of the same kind (an optional field may be unset). */
function takesField(value: unknown, key: PropertyKey, shown: unknown): boolean {
  const { kind } = shown as { kind?: unknown };
  return (
    key in (value as object) || (value as { kind?: unknown }).kind === kind
  );
}
