/* =============================================================================
 * ui/theme.ts — Theme controller (light / dark / system)
 * -----------------------------------------------------------------------------
 * Applies the chosen theme by setting `data-theme` on the <html> element; the
 * actual colors live in css/tokens.css. The "system" mode follows the OS via
 * the prefers-color-scheme media query (handled in CSS), but we also listen to
 * OS changes so any future JS that depends on the resolved theme stays in sync.
 *
 * The preference is persisted in localStorage so it survives reloads. This is
 * a statically served web app (not a sandboxed artifact), so localStorage is
 * the appropriate place for a UI preference.
 * ========================================================================== */

import type { ThemeMode } from "../types.js";

const STORAGE_KEY = "fdg.theme";
const DEFAULT_MODE: ThemeMode = "system";

/** Callback fired whenever the active mode changes. */
export type ThemeChangeHandler = (mode: ThemeMode) => void;

function isThemeMode(value: string | null): value is ThemeMode {
  return value === "light" || value === "dark" || value === "system";
}

export class ThemeController {
  private mode: ThemeMode;
  private readonly mql: MediaQueryList;
  private readonly listeners = new Set<ThemeChangeHandler>();

  constructor(private readonly root: HTMLElement = document.documentElement) {
    // Restore persisted preference, falling back to the default.
    const stored = this.readStored();
    this.mode = stored ?? DEFAULT_MODE;

    this.mql = window.matchMedia("(prefers-color-scheme: light)");
    // Keep listeners informed when the OS theme changes under "system" mode.
    this.mql.addEventListener("change", this.handleSystemChange);

    this.apply();
  }

  /** Current mode chosen by the user. */
  get current(): ThemeMode {
    return this.mode;
  }

  /**
   * Resolved theme actually in effect ("light" or "dark"), accounting for the
   * OS preference when the mode is "system". Useful for JS-driven rendering.
   */
  get resolved(): "light" | "dark" {
    if (this.mode === "system") {
      return this.mql.matches ? "light" : "dark";
    }
    return this.mode;
  }

  /** Set a new mode, persist it, and apply it. */
  set(mode: ThemeMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.writeStored(mode);
    this.apply();
    this.emit();
  }

  /** Subscribe to mode changes; returns an unsubscribe function. */
  onChange(handler: ThemeChangeHandler): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  /** Writes `data-theme` on the root element. */
  private apply(): void {
    this.root.setAttribute("data-theme", this.mode);
  }

  private handleSystemChange = (): void => {
    // Only relevant in "system" mode; CSS already reacts, but notify JS.
    if (this.mode === "system") this.emit();
  };

  private emit(): void {
    for (const fn of this.listeners) fn(this.mode);
  }

  private readStored(): ThemeMode | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return isThemeMode(raw) ? raw : null;
    } catch {
      return null; // storage may be unavailable (private mode, etc.)
    }
  }

  private writeStored(mode: ThemeMode): void {
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      /* ignore persistence failures */
    }
  }
}
