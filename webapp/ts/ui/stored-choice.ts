/* =============================================================================
 * ui/stored-choice.ts — A UI preference: one value of a fixed set
 * -----------------------------------------------------------------------------
 * Holds the current value, tells its listeners when it changes and keeps it in
 * localStorage, so it survives a reload. Used by the theme, the editor mode and
 * the LaTeX export warning.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

export class StoredChoice<T extends string> {
  private value: T;
  private readonly listeners = new Set<(value: T) => void>();

  /** `fallback` is the value of a first visit, or when the storage cannot be
   *  read (private mode, etc.). */
  constructor(
    private readonly storageKey: string,
    options: readonly T[],
    fallback: T,
  ) {
    const stored = this.readStored();
    this.value = options.find((option) => option === stored) ?? fallback;
  }

  get current(): T {
    return this.value;
  }

  /** Changes the value, stores it and notifies. */
  set(value: T): void {
    if (value === this.value) return;
    this.value = value;
    this.writeStored();
    for (const notify of this.listeners) notify(value);
  }

  /** Subscribes to changes; returns the unsubscribe function. */
  onChange(handler: (value: T) => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  private readStored(): string | null {
    try {
      return localStorage.getItem(this.storageKey);
    } catch {
      return null;
    }
  }

  private writeStored(): void {
    try {
      localStorage.setItem(this.storageKey, this.value);
    } catch {
      /* the choice just lasts until the reload */
    }
  }
}
