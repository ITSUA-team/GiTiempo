import { ref, type ComponentPublicInstance } from "vue";

/**
 * Debounce applied by the shared DateRangePicker to date-range emissions.
 * Deliberately shorter than INPUT_DEBOUNCE_MS: preset clicks and calendar
 * picks are taps rather than keystrokes, so a short window coalesces rapid
 * selections without making a single click feel delayed.
 */
export const DATE_RANGE_PICKER_DEBOUNCE_MS = 300;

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
 * Close-only overlay lifecycle for the automatic-application date-range
 * picker. Selections apply as they happen, so Cancel has nothing to revert:
 * canceling just closes the overlay. The overlay is hidden by assigning
 * `overlayVisible` on the component instance — PrimeVue v4 exposes all
 * `data()` properties on the public instance and has no public `hide()`
 * method. Any pending debounced selection still applies on hide, exactly like
 * a plain dismissal.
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
  const datePickerRef = ref<DatePickerInstance | null>(null);

  function handleCancel(): void {
    closeOverlay();
  }

  function closeOverlay(): void {
    const instance = datePickerRef.value;
    if (instance) {
      instance.overlayVisible = false;
    }
  }

  return { datePickerRef, handleCancel, closeOverlay };
}
