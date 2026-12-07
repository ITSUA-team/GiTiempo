import { ref, type ComponentPublicInstance } from "vue";

import {
  closeDatePickerOverlay,
  focusDatePickerInput,
} from "./close-date-picker-overlay";

/**
 * Debounce applied by the shared DateRangePicker to date-range emissions.
 * Deliberately shorter than INPUT_DEBOUNCE_MS: preset clicks and calendar
 * picks are taps rather than keystrokes, so a short window coalesces rapid
 * selections without making a single click feel delayed.
 */
export const DATE_RANGE_PICKER_DEBOUNCE_MS = 300;

/**
 * Close-only overlay lifecycle for the automatic-application date-range
 * picker. Selections apply as they happen, so Cancel has nothing to revert:
 * canceling hands focus back to the picker input and closes the overlay. The
 * input is focused before the close — the focus would otherwise fall to
 * `<body>` when the panel unmounts, and refocusing a picker whose overlay is
 * already gone would fire the input's `showOnFocus` handler and reopen the
 * panel. Any pending debounced selection still applies on hide, exactly like
 * a plain dismissal. The overlay is closed through the shared
 * closeDatePickerOverlay helper, so PrimeVue's internal `overlayVisible`
 * contract has a single owner.
 *
 * @example
 * const picker = useDateRangePicker();
 * // <DatePicker :ref="picker.datePickerRef">
 * //   <template #buttonbar>
 * //     <Button @click="picker.handleCancel">Cancel</Button>
 * //   </template>
 * // </DatePicker>
 */
export function useDateRangePicker() {
  // Template-ref target: the PrimeVue DatePicker public instance. The
  // composable only reads `$el` from it (focus restore) and delegates the
  // `overlayVisible` write to closeDatePickerOverlay.
  const datePickerRef = ref<ComponentPublicInstance | null>(null);

  function handleCancel(): void {
    focusDatePickerInput(datePickerRef.value);
    closeOverlay();
  }

  function closeOverlay(): void {
    closeDatePickerOverlay(datePickerRef.value);
  }

  return { datePickerRef, handleCancel, closeOverlay };
}
