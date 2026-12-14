import { ref, type ComponentPublicInstance } from "vue";

import {
  closeDatePickerOverlay,
  focusDatePickerInput,
} from "./close-date-picker-overlay";

/**
 * Overlay plumbing for the live-apply + Confirm DateRangePicker. Complete
 * selections apply (emit) immediately; the pending-partial flush, Cancel
 * restore, and snapshot decisions live in DateRangePicker.vue because they
 * need the component's applied and pre-open state. This composable only owns
 * the template-ref plumbing used by the closing paths:
 *
 * - `focusOverlayInput` hands focus back to the field before the overlay
 *   closes — the focus would otherwise fall to `<body>` when the panel
 *   unmounts, and focusing an already-closed picker would fire the input's
 *   `showOnFocus` handler and reopen the panel. Cancel calls it so the
 *   restored field keeps focus.
 * - `closeOverlay` closes the overlay through the shared
 *   closeDatePickerOverlay helper, so PrimeVue's internal `overlayVisible`
 *   contract has a single owner. Confirm and Cancel both end the session
 *   through it; a dismissal (click-outside/Esc) closes on PrimeVue's side.
 *
 * @example
 * const picker = useDateRangePicker();
 * // <DatePicker :ref="picker.datePickerRef">
 * //   <template #buttonbar>
 * //     <Button @click="handleCancel">
 * //       <!-- emit the pre-open value, picker.focusOverlayInput(); picker.closeOverlay() -->
 * //     </Button>
 * //   </template>
 * // </DatePicker>
 */
export function useDateRangePicker() {
  // Template-ref target: the PrimeVue DatePicker public instance. The
  // composable only reads `$el` from it (focus restore) and delegates the
  // `overlayVisible` write to closeDatePickerOverlay.
  const datePickerRef = ref<ComponentPublicInstance | null>(null);

  function focusOverlayInput(): void {
    focusDatePickerInput(datePickerRef.value);
  }

  function closeOverlay(): void {
    closeDatePickerOverlay(datePickerRef.value);
  }

  return { datePickerRef, focusOverlayInput, closeOverlay };
}
