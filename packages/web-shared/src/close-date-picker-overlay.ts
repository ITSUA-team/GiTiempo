import type { ComponentPublicInstance } from "vue";

/**
 * Minimal contract for the PrimeVue DatePicker instance accessed via template
 * ref. PrimeVue v4 uses Options API without an `expose` whitelist, so `data()`
 * properties are available on the public instance; only `overlayVisible` is
 * needed here.
 */
interface DatePickerInstance
  extends ComponentPublicInstance {
  overlayVisible: boolean;
}

/**
 * Hides a mounted PrimeVue DatePicker overlay panel. PrimeVue v4 renders the
 * panel directly from the internal `overlayVisible` data property — it offers
 * no public `hide()` method and sets no watcher on the property itself — so
 * every date-picker close path must write that property. Routing the write
 * through this shared helper means a PrimeVue change to this internal
 * contract needs exactly one fix.
 */
export function closeDatePickerOverlay(
  instance: ComponentPublicInstance | null,
): void {
  const picker = instance as DatePickerInstance | null;
  if (picker) {
    picker.overlayVisible = false;
  }
}

/**
 * Moves focus to the mounted DatePicker's input element (no-op when the
 * instance or the input is unavailable). Cancel flows call this while the
 * overlay is still open and only close it afterwards: focusing an
 * already-closed picker fires the input's `showOnFocus` handler and reopens
 * the panel, while focusing now keeps focus on the field instead of letting
 * it fall to `<body>` once the panel — and the buttonbar button that held
 * focus — unmounts.
 */
export function focusDatePickerInput(
  instance: ComponentPublicInstance | null,
): void {
  const input = instance?.$el?.querySelector("input");
  if (input instanceof HTMLInputElement) {
    input.focus();
  }
}
