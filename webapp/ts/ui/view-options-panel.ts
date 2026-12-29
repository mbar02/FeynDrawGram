/* =============================================================================
 * ui/view-options-panel.ts — Editor view options (grid + snap settings)
 * -----------------------------------------------------------------------------
 * Lives in the top section of the side panel, shown in advanced mode. The user
 * adjusts page preview and size, grid visibility, which grid family acts as a
 * snap target and the per-category object-snap flags — all directly into
 * ViewState.
 *
 * The panel SUBSCRIBES to ViewState so external writes (today: localStorage
 * restore on boot; tomorrow: presets or shortcut keys) flow back into the
 * controls without a manual re-render path.
 *
 * Layout follows the property panel's convention: each row is a label on
 * top with its control directly below (`.fdg-prop-row`), so the panel
 * stays usable at narrow widths.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

import {
  PAGE_PRESETS,
  type GridSnapMode,
  type ObjectSnapFlags,
  type PagePreset,
  type ViewState,
  type ViewStateData,
} from "./view-state.js";

/** Keys of ObjectSnapFlags rendered as checkboxes, in display order. */
const OBJECT_SNAP_ROWS: ReadonlyArray<{
  key: keyof ObjectSnapFlags;
  label: string;
}> = [
  { key: "nodeCenters", label: "Node centers" },
  { key: "nodeBorders", label: "Node borders" },
  { key: "edgeEndpoints", label: "Edge endpoints" },
  { key: "edgeMidpoints", label: "Edge midpoints (chord)" },
  { key: "arcCenters", label: "Arc centers" },
  { key: "edgePointsOnCurve", label: "Points along curves" },
  { key: "markerCenters", label: "Marker centers" },
  { key: "bezierTangentHandles", label: "Bezier tangent lines" },
];

/** Options for the gridSnap radio, in display order. */
const GRID_SNAP_OPTIONS: ReadonlyArray<{
  value: GridSnapMode;
  label: string;
}> = [
  { value: "none", label: "None" },
  { value: "fine", label: "Fine grid" },
  { value: "coarse", label: "Coarse grid" },
];

/** Page-size presets offered in the dropdown, in display order. */
const PAGE_PRESET_OPTIONS: ReadonlyArray<{
  value: PagePreset;
  label: string;
}> = [
  { value: "a4", label: "A4" },
  { value: "a3", label: "A3" },
  { value: "uslegal", label: "US Legal" },
  { value: "custom", label: "Custom (pt)" },
];

export class ViewOptionsPanel {
  /** Map of control element → "writer" that pushes the current control
   *  state back into ViewState. Used by `syncControls` to refresh every
   *  control when ViewState changes externally without rebuilding the DOM. */
  private syncFns: Array<(s: ViewStateData) => void> = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly viewState: ViewState,
  ) {
    this.render();
    this.viewState.subscribe((s) => this.syncControls(s));
  }

  /* ------------------------------------------------------------------------ */
  /* Build the controls once; subsequent ViewState changes flow through       */
  /* syncControls without re-rendering.                                       */
  /* ------------------------------------------------------------------------ */

  private render(): void {
    this.container.innerHTML = "";
    this.syncFns = [];

    this.container.appendChild(this.buildGridGroup());
    this.container.appendChild(this.buildSnapTargetsGroup());
    // (Snap radius is a fixed constant now — no control.)

    // Initial sync: the controls were just built from the current state, so
    // this is mostly a no-op — but it covers any state mutation between
    // construction and the first paint frame.
    this.syncControls(this.viewState.get());
  }

  /* ---- Grid group -------------------------------------------------------- */

  private buildGridGroup(): HTMLElement {
    const group = sectionGroup("Canvas");

    // Page preview toggle + paper-size preset.
    group.appendChild(
      this.buildCheckboxRow(
        "Show page preview",
        (s) => s.pagePreview,
        (checked) => this.viewState.update({ pagePreview: checked }),
      ),
    );
    group.appendChild(this.buildPageSizeRow());

    // Grid visibility toggle.
    group.appendChild(
      this.buildCheckboxRow("Show grid", (s) => s.gridVisible, (checked) =>
        this.viewState.update({ gridVisible: checked }),
      ),
    );

    // Grid snap mode (radio, one option per line).
    {
      const row = labelRow("Snap to grid");
      const wrap = document.createElement("div");
      wrap.className = "fdg-view-options__radio";
      const radios: HTMLInputElement[] = [];
      for (const opt of GRID_SNAP_OPTIONS) {
        const optRow = document.createElement("div");
        optRow.className = "fdg-view-options__radio-row";
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = "fdg-grid-snap";
        radio.value = opt.value;
        radio.id = `fdg-grid-snap-${opt.value}`;
        radio.addEventListener("change", () => {
          if (radio.checked) {
            this.viewState.update({ gridSnap: opt.value });
          }
        });
        const lbl = document.createElement("label");
        lbl.htmlFor = radio.id;
        lbl.textContent = opt.label;
        optRow.appendChild(radio);
        optRow.appendChild(lbl);
        wrap.appendChild(optRow);
        radios.push(radio);
      }
      this.syncFns.push((s) => {
        for (const r of radios) r.checked = r.value === s.gridSnap;
      });
      row.appendChild(wrap);
      group.appendChild(row);
    }

    return group;
  }

  /**
   * Paper-size control: a preset dropdown (A4 / A3 / US Legal / Custom). For a
   * named preset the dimensions come from PAGE_PRESETS; "Custom" reveals two
   * number fields (Width / Height, in pt) the user edits directly.
   */
  private buildPageSizeRow(): HTMLElement {
    const row = labelRow("Page size");

    const select = document.createElement("select");
    for (const opt of PAGE_PRESET_OPTIONS) {
      const o = document.createElement("option");
      o.value = opt.value;
      o.textContent = opt.label;
      select.appendChild(o);
    }
    select.addEventListener("change", () => {
      const preset = select.value as PagePreset;
      if (preset === "custom") {
        this.viewState.update({ pagePreset: "custom" });
      } else {
        const dims = PAGE_PRESETS[preset];
        this.viewState.update({
          pagePreset: preset,
          pageWidth: dims.w,
          pageHeight: dims.h,
        });
      }
    });
    row.appendChild(select);

    // Custom width/height (pt) — shown + enabled only for the "custom" preset.
    const custom = document.createElement("div");
    custom.className = "fdg-view-options__page-custom";
    const w = pageNumberField("Width (pt)", (v) =>
      this.viewState.update({ pageWidth: v, pagePreset: "custom" }),
    );
    const h = pageNumberField("Height (pt)", (v) =>
      this.viewState.update({ pageHeight: v, pagePreset: "custom" }),
    );
    custom.appendChild(w.field);
    custom.appendChild(h.field);
    row.appendChild(custom);

    this.syncFns.push((s) => {
      select.value = s.pagePreset;
      const isCustom = s.pagePreset === "custom";
      custom.style.display = isCustom ? "" : "none";
      // Reflect the live size, but don't yank the value out from under an
      // active edit.
      if (document.activeElement !== w.input) {
        w.input.value = formatPt(s.pageWidth);
      }
      if (document.activeElement !== h.input) {
        h.input.value = formatPt(s.pageHeight);
      }
    });

    return row;
  }

  /* ---- Object snap flags ------------------------------------------------- */

  private buildSnapTargetsGroup(): HTMLElement {
    const group = sectionGroup("Snap to objects");
    for (const { key, label } of OBJECT_SNAP_ROWS) {
      group.appendChild(
        this.buildCheckboxRow(
          label,
          (s) => s.objectSnap[key],
          (checked) => {
            // Partial merge on objectSnap is handled by ViewState.update —
            // the patch type accepts Partial<ObjectSnapFlags> here.
            this.viewState.update({ objectSnap: { [key]: checked } });
          },
        ),
      );
    }
    return group;
  }

  /**
   * Builds an inline checkbox-then-label row: small checkbox on the left,
   * descriptive label on the right (clickable, toggles the checkbox). Used
   * by every boolean control in the panel.
   */
  private buildCheckboxRow(
    text: string,
    read: (s: ViewStateData) => boolean,
    write: (checked: boolean) => void,
  ): HTMLElement {
    const row = document.createElement("label");
    row.className = "fdg-view-options__check-row";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.addEventListener("change", () => write(cb.checked));
    const span = document.createElement("span");
    span.textContent = text;
    row.appendChild(cb);
    row.appendChild(span);
    this.syncFns.push((s) => {
      cb.checked = read(s);
    });
    return row;
  }

  /* ------------------------------------------------------------------------ */

  private syncControls(s: ViewStateData): void {
    for (const fn of this.syncFns) fn(s);
  }
}

/* -------------------------------------------------------------------------- */
/* DOM helpers                                                                */
/* -------------------------------------------------------------------------- */

/** A titled block of related rows. The title is rendered as a small caption. */
function sectionGroup(title: string): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "fdg-view-options__group";
  const h = document.createElement("div");
  h.className = "fdg-view-options__group-title";
  h.textContent = title;
  wrap.appendChild(h);
  return wrap;
}

/**
 * A stacked-label number field for the custom page size: a small caption above
 * a `type=number` input. `onCommit` fires on `change` (blur / Enter) with the
 * parsed positive value; junk or non-positive input is ignored.
 */
function pageNumberField(
  caption: string,
  onCommit: (value: number) => void,
): { field: HTMLElement; input: HTMLInputElement } {
  const field = document.createElement("label");
  field.className = "fdg-view-options__page-field";
  const cap = document.createElement("span");
  cap.textContent = caption;
  const input = document.createElement("input");
  input.type = "number";
  input.min = "1";
  input.step = "1";
  input.addEventListener("change", () => {
    const v = parseFloat(input.value);
    if (Number.isFinite(v) && v > 0) onCommit(v);
  });
  field.appendChild(cap);
  field.appendChild(input);
  return { field, input };
}

/** Formats a point dimension: integer when whole, else 1 decimal. */
function formatPt(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** A label-above-control row, reusing the property panel's `.fdg-prop-row`. */
function labelRow(text: string): HTMLElement {
  const row = document.createElement("div");
  row.className = "fdg-prop-row";
  const label = document.createElement("span");
  label.className = "fdg-prop-row__label";
  label.textContent = text;
  row.appendChild(label);
  return row;
}
