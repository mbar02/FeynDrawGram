/* =============================================================================
 * ui/composites/types.ts — Common shape of a composite editor
 * -----------------------------------------------------------------------------
 * Every composite editor in this folder follows the same tiny contract:
 *   element     the DOM node to mount;
 *   getValue    reads the current value;
 *   setValue    writes (used by the panel to seed or to reflect mixed/blank);
 *   onChange    fires when the user changes ANY sub-control, with the full
 *               composite value (not just the changed sub-field), so the
 *               panel can hand it off to applyProperty as a single field
 *               patch and the engine merges it in one shot.
 *
 * Editors are throwaway DOM widgets — no global state, no observers beyond
 * the single onChange. The panel rebuilds them on every selection change.
 * ========================================================================== */

export interface CompositeEditor<T> {
  readonly element: HTMLElement;
  getValue(): T;
  setValue(value: T): void;
  onChange(handler: (value: T) => void): void;
}
