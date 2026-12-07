import { ref, type ComponentPublicInstance } from "vue";

import {
  closeDatePickerOverlay,
  focusDatePickerInput,
} from "./close-date-picker-overlay";

/**
 * Overlay plumbing for the draft-then-confirm DateRangePicker. The draft,
 * snapshot, confirm, and cancel decisions live in DateRangePicker.vue
 * because they need the component's draft and applied state; this composable
 * only owns the template-ref plumbing used by both closing paths:
 *
 * - `focusOverlayInput` hands focus back to the field before the overlay
 *   closes — the focus would otherwise fall to `<body>` when the panel
 *   unmounts, and focusing an already-closed picker would fire the input's
 *   `showOnFocus` handler and reopen the panel.
 * - `closeOverlay` closes the overlay through the shared
 *   closeDatePickerOverlay helper, so PrimeVue's internal `overlayVisible`
 *   contract has a single owner.
 *
 * @example
 * const picker = useDateRangePicker();
 * // <DatePicker :ref="picker.datePickerRef">
 * //   <template #buttonbar>
 * //     <Button @click="handleCancel">
 * //       <!-- revert draft, then picker.focusOverlayInput(); picker.closeOverlay() -->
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
