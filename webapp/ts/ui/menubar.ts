/* =============================================================================
 * ui/menubar.ts — Behavior for the STATIC menu markup
 * -----------------------------------------------------------------------------
 * The menubar buttons and dropdown panels are written into index.html AT BUILD
 * TIME by build/codegen.mjs. This module does NOT build menu markup; it only
 * attaches behavior to what is already in the DOM:
 *   - open/close the dropdown for a top-level button;
 *   - run the action bound to a clicked entry (via the typed ActionMap);
 *   - keep radio entries (e.g. theme) in sync;
 *   - handle keyboard shortcuts.
 *
 * It consumes only DATA from the generated module (ts/generated/menu.gen.ts):
 *   - MENU_ACTIONS     entry id -> action name (+ optional value/group);
 *   - MENU_SHORTCUTS   keyboard shortcut -> entry id.
 *
 * Expected DOM (produced by codegen):
 *   header#fdg-menubar-items > button.fdg-menubar__item[data-menu-group]
 *   #fdg-menu-layer > ul.fdg-menu-dropdown[data-menu-group]
 *     > li.fdg-menu-dropdown__entry[data-entry] (+ optional data-radio-group)
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import {
  MENU_ACTIONS,
  MENU_SHORTCUTS,
  type MenuAction,
} from "../generated/menu.gen.js";
import type { ActionMap } from "./actions.js";

export class MenuBar {
  private openGroup: string | null = null;
  private readonly actionById = new Map<string, MenuAction>();

  /** group name -> chosen entry id (single source of truth for the tick). */
  private readonly radioState = new Map<string, string>();

  constructor(
    private readonly root: HTMLElement,
    private readonly layer: HTMLElement,
    private readonly actions: ActionMap,
  ) {
    for (const a of MENU_ACTIONS) this.actionById.set(a.id, a);

    // Seed radio state from the static markup's initial aria-checked="true".
    this.seedRadioStateFromDom();

    this.root.addEventListener("click",  this.handleTopClick);
    this.layer.addEventListener("click", this.handleEntryClick);
    document.addEventListener("click",   this.handleDocClick, true);
    document.addEventListener("keydown", this.handleKeydown);
  }

  /**
   * Lets external code (e.g. the ThemeController) set which entry of a radio
   * group is active, so the tick reflects state changed outside the menu.
   */
  setRadioByValue(group: string, value: string): void {
    const match = MENU_ACTIONS.find(
      (a) => a.group === group && a.value === value,
    );
    if (match) {
      this.radioState.set(group, match.id);
      this.applyRadioState();
    }
  }

  /* ----------------------------- top-level ----------------------------- */

  private handleTopClick = (ev: MouseEvent): void => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(
      "[data-menu-group]",
    );
    if (!btn) return;
    const group = btn.dataset.menuGroup!;
    if (this.openGroup === group) {
      this.close();
    } else {
      this.open(group, btn);
    }
  };

  private open(group: string, anchor: HTMLElement): void {
    this.close();
    const dropdown = this.dropdownFor(group);
    if (!dropdown) return;

    // Position under the top-level button and show it.
    const rect = anchor.getBoundingClientRect();
    dropdown.style.left = `${rect.left}px`;
    dropdown.style.top = `${rect.bottom}px`;
    dropdown.classList.add("is-open");

    this.openGroup = group;
    anchor.setAttribute("aria-expanded", "true");
  }

  private close(): void {
    if (!this.openGroup) return;
    this.dropdownFor(this.openGroup)?.classList.remove("is-open");
    this.root
      .querySelector(`[data-menu-group="${this.openGroup}"]`)
      ?.setAttribute("aria-expanded", "false");
    this.openGroup = null;
  }

  private dropdownFor(group: string): HTMLElement | null {
    return this.layer.querySelector<HTMLElement>(
      `.fdg-menu-dropdown[data-menu-group="${group}"]`,
    );
  }

  /* ------------------------------ entries ------------------------------ */

  private handleEntryClick = (ev: Event): void => {
    // Header entries have no [data-entry] and pointer-events:none, so they are
    // naturally ignored here.
    const entry =
      (ev.target as HTMLElement).closest<HTMLElement>("[data-entry]");
    if (!entry) return;
    this.trigger(entry.dataset.entry!);
    this.close();
  };

  /** Runs the action bound to an entry id and updates radio state. */
  private trigger(id: string): void {
    const action = this.actionById.get(id);
    if (!action) return;

    if (action.group) {
      this.radioState.set(action.group, id);
      this.applyRadioState();
    }

    // action.action is an ActionKey; `actions` is Record<ActionKey, Handler>,
    // so the handler is guaranteed to exist (checked by the compiler).
    this.actions[action.action](action.value);
  }

  /** Applies the in-memory radio state to the static dropdown entries. */
  private applyRadioState(): void {
    const radios =
      this.layer.querySelectorAll<HTMLElement>("[data-radio-group]");
    radios.forEach((el) => {
      const group = el.dataset.radioGroup!;
      const chosen = this.radioState.get(group);
      el.setAttribute("aria-checked", String(el.dataset.entry === chosen));
    });
  }

  /** Reads the initial aria-checked="true" from the static DOM once. */
  private seedRadioStateFromDom(): void {
    const checked = this.layer.querySelectorAll<HTMLElement>(
      '[data-radio-group][aria-checked="true"]',
    );
    checked.forEach((el) => {
      const group = el.dataset.radioGroup!;
      const id = el.dataset.entry!;
      if (group && id) this.radioState.set(group, id);
    });
  }

  /* ----------------------------- shortcuts ----------------------------- */

  private handleKeydown = (ev: KeyboardEvent): void => {
    // Don't hijack keys while the user is typing into a field: Delete, Ctrl+Z,
    // etc. belong to the input (and deleting the selected object out from under
    // an open property editor would be nasty).
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const combo = comboFromEvent(ev);
    if (!combo) return;

    const match = MENU_SHORTCUTS.find((s) => normalizeCombo(s.keys) === combo);
    if (!match) return;

    ev.preventDefault();
    this.trigger(match.id);
  };

  private handleDocClick = (ev: MouseEvent): void => {
    if (!this.openGroup) return;
    const t = ev.target as Node;
    if (this.root.contains(t)) return;
    if (this.dropdownFor(this.openGroup)?.contains(t)) return;
    this.close();
  };
}

/* -------------------------------------------------------------------------- */
/* Shortcut helpers                                                           */
/* -------------------------------------------------------------------------- */

/** Normalizes a combo string (order + casing) for comparison. */
function normalizeCombo(s: string): string {
  const parts = s.split("+").map((p) => p.trim().toLowerCase());
  const mods = { ctrl: false, shift: false, alt: false };
  let key = "";
  for (const p of parts) {
    if (p === "ctrl" || p === "control") mods.ctrl = true;
    else if (p === "shift") mods.shift = true;
    else if (p === "alt" || p === "option") mods.alt = true;
    else if (p === "meta" || p === "cmd" || p === "command") mods.ctrl = true;
    else key = p;
  }
  return serializeCombo(mods, key);
}

function comboFromEvent(ev: KeyboardEvent): string | null {
  let key = ev.key.toLowerCase();
  if (["control", "shift", "alt", "meta"].includes(key)) return null;
  // Backspace counts as Delete: both mean "delete selection" on a canvas, and
  // on macOS the key labeled "delete" reports as "Backspace". So the single
  // "Delete" menu shortcut fires for either key.
  if (key === "backspace") key = "delete";
  // With Alt/Option held, macOS composes special characters (Alt+C → "ç",
  // Alt+I → a dead key…), so ev.key would never match a declared "Alt+C"
  // shortcut. Recover the PHYSICAL key from ev.code for plain letter/digit
  // keys — that makes Alt shortcuts layout- and platform-robust.
  if (ev.altKey) {
    const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(ev.code);
    if (m) key = (m[1] ?? m[2])!.toLowerCase();
  }
  const mods = {
    ctrl: ev.ctrlKey || ev.metaKey,
    shift: ev.shiftKey,
    alt: ev.altKey,
  };
  return serializeCombo(mods, key);
}

function serializeCombo(
  mods: { ctrl: boolean; shift: boolean; alt: boolean },
  key: string,
): string {
  const out: string[] = [];
  if (mods.ctrl) out.push("ctrl");
  if (mods.alt) out.push("alt");
  if (mods.shift) out.push("shift");
  out.push(key);
  return out.join("+");
}
