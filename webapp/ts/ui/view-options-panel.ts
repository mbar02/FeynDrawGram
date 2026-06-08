/* =============================================================================
 * ui/view-options-panel.ts — Editor view options (grid + snap settings)
 * -----------------------------------------------------------------------------
 * Lives in the top section of the side panel, always visible. The user
 * adjusts grid visibility, grid step sizes, which grid family acts as a
 * snap target, the per-category object-snap flags, and the screen-pixel
 * snap radius — all directly into ViewState.
 *
 * The panel SUBSCRIBES to ViewState so external writes (today: localStorage
 * restore on boot; tomorrow: presets or shortcut keys) flow back into the
 * controls without a manual re-render path.
 *
 * Layout follows the property panel's convention: each row is a label on
 * top with its control directly below (`.fdg-prop-row`), so the panel
 * stays usable at narrow widths.
 * ========================================================================== */

import type {
  GridSnapMode,
  ObjectSnapFlags,
  ViewState,
  ViewStateData,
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
const GRID_SNAP_OPTIONS: ReadonlyArray<{ value: GridSnapMode; label: string }> = [
  { value: "none", label: "None" },
  { value: "fine", label: "Fine grid" },
  { value: "coarse", label: "Coarse grid" },
];

export class ViewOptionsPanel {
  private readonly unsubscribe: () => void;
  /** Map of control element → "writer" that pushes the current control
   *  state back into ViewState. Used by `syncControls` to refresh every
   *  control when ViewState changes externally without rebuilding the DOM. */
  private syncFns: Array<(s: ViewStateData) => void> = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly viewState: ViewState,
  ) {
    this.render();
    this.unsubscribe = this.viewState.subscribe((s) => this.syncControls(s));
  }

  destroy(): void {
    this.unsubscribe();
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
    this.container.appendChild(this.buildThresholdGroup());

    // Initial sync: the controls were just built from the current state, so
    // this is mostly a no-op — but it covers any state mutation between
    // construction and the first paint frame.
    this.syncControls(this.viewState.get());
  }

  /* ---- Grid group --------------------------------------------------------- */

  private buildGridGroup(): HTMLElement {
    const group = sectionGroup("Canvas");

    // A4 page preview toggle.
    group.appendChild(
      this.buildCheckboxRow("Show A4 page preview", (s) => s.pagePreview, (checked) =>
        this.viewState.update({ pagePreview: checked }),
      ),
    );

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

  /* ---- Object snap flags -------------------------------------------------- */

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

  /* ---- Threshold ---------------------------------------------------------- */

  private buildThresholdGroup(): HTMLElement {
    const group = sectionGroup("Snap radius");
    const row = labelRow("Threshold (screen px)");
    const input = numberInput((v) => {
      if (v >= 0) this.viewState.update({ snapThreshold: v });
    });
    this.syncFns.push((s) => {
      input.value = String(s.snapThreshold);
    });
    row.appendChild(input);
    group.appendChild(row);
    return group;
  }

  /* ------------------------------------------------------------------------ */

  private syncControls(s: ViewStateData): void {
    for (const fn of this.syncFns) fn(s);
  }
}

/* -------------------------------------------------------------------------- */
/* DOM helpers                                                                 */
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

/**
 * Number input that fires `onCommit` whenever the user finishes editing
 * (blur or Enter). Using `change` instead of `input` avoids feeding partial
 * inputs (e.g. an empty string halfway through retyping) into ViewState.
 */
function numberInput(onCommit: (v: number) => void): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "number";
  input.step = "any";
  input.addEventListener("change", () => {
    const v = parseFloat(input.value);
    if (Number.isFinite(v)) onCommit(v);
  });
  return input;
}
