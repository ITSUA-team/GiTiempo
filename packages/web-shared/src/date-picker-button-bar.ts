import { ref, shallowRef, type ComponentPublicInstance } from "vue";

import {
  closeDatePickerOverlay,
  focusDatePickerInput,
} from "./close-date-picker-overlay";

// Tap sizing for the buttonbar's Confirm/Cancel actions on mobile, where the
// panel-fit pin makes them the panel's always-visible primary touch target,
// while desktop keeps the compact rendering. Both buttonbar surfaces import
// it so the classes cannot drift apart.
export const BUTTONBAR_TOUCH_TARGET_CLASS = "min-h-[44px] px-2";

/**
 * Minimal contract for the PrimeVue DatePicker instance accessed via template
 * ref, shared by the date picker composables. PrimeVue v4 uses Options API
 * without an `expose` whitelist, so `data()` properties and `$emit` are
 * available on the public instance. `modelValue` is read here and by the
 * keyboard composable, `overlay` is read by the panel-fit leaf — the overlay
 * close is delegated to closeDatePickerOverlay.
 */
export interface DatePickerInstance
  extends ComponentPublicInstance {
  modelValue: unknown;
  overlay: unknown;
}

/**
 * Manages Cancel/Confirm lifecycle for a PrimeVue DatePicker's `#buttonbar`
 * slot.
 *
 * PrimeVue's built-in `showButtonBar` only provides "Today" and "Clear"
 * actions — there is no way to close the overlay while keeping the current
 * selection, or to revert an in-progress selection. This composable fills that
 * gap:
 *
 * - `handleShow` saves a snapshot of the DatePicker's `modelValue` when the
 *   overlay opens (bind to `@show`).
 * - `handleConfirm` closes the overlay without touching the value — the
 *   DatePicker has already emitted `update:modelValue` for each date click.
 * - `handleCancel` reverts the value to the saved snapshot by emitting
 *   `update:modelValue` on the DatePicker instance, then closes the overlay.
 *   It also hands focus back to the picker input before closing, so focus
 *   does not drop to `<body>` when the panel (and the Cancel button that held
 *   focus) unmounts, and refocus is applied while the panel is still open so
 *   the input's `showOnFocus` handler cannot reopen it.
 *
 * The overlay is closed through the shared closeDatePickerOverlay helper,
 * which assigns `overlayVisible` on the component instance. That is an
 * internal data property, but PrimeVue v4 exposes all `data()` properties on
 * the public instance (no `expose` whitelist), and there is no public
 * `hide()` method.
 *
 * Existing behaviour (click-outside, Escape, auto-close on single selection)
 * is preserved — the buttons are additive.
 *
 * @example
 * const picker = useDatePickerConfirmCancel<Date[]>();
 * // <DatePicker :ref="picker.datePickerRef" show-button-bar @show="picker.handleShow">
 * //   <template #buttonbar>
 * //     <DatePickerButtonBar @cancel="picker.handleCancel" @confirm="picker.handleConfirm" />
 * //   </template>
 * // </DatePicker>
 */
export function useDatePickerConfirmCancel<T = unknown>() {
  const datePickerRef = ref<DatePickerInstance | null>(null);
  const previousValue = shallowRef<T | null>(null);

  function handleShow(): void {
    const instance = datePickerRef.value;
    if (instance) {
      previousValue.value = (instance.modelValue as T) ?? null;
    }
  }

  function handleConfirm(): void {
    closeOverlay();
  }

  function handleCancel(): void {
    const instance = datePickerRef.value;
    if (instance) {
      instance.$emit("update:modelValue", previousValue.value);
      focusDatePickerInput(instance);
    }
    closeOverlay();
  }

  function closeOverlay(): void {
    closeDatePickerOverlay(datePickerRef.value);
  }

  return { datePickerRef, handleShow, handleConfirm, handleCancel };
}