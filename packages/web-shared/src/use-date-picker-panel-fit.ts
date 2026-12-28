import {
  onBeforeUnmount,
  type ComponentPublicInstance,
  type Ref,
} from "vue";

import {
  datePickerPanelFitPt,
  dismissDatePickerPanelFit,
  fitDatePickerPanelToViewport,
} from "./date-picker-panel-fit";

/**
 * Wires one body-appended DatePicker for viewport panel fitting.
 *
 * Owns everything a fitted picker needs besides the picker instance itself:
 * the panel/buttonbar pt sections (theme classes preserved, viewport cap and
 * sticky bar added on top), the `@show`/`@hide` handlers that fit and dismiss
 * the current overlay, and the unmount dismissal — a panel can still be open
 * when the host component unmounts, so the picker's own `@hide` does not
 * guarantee the listeners' release.
 *
 * One instance per DatePicker, mirroring `useTimePickerKeyboard`: dialogs
 * with a start and an end picker call it twice. `datePickerPt` is the app's
 * base theme pt (web-shared stays independent of the concrete theme); the
 * dialogs keep composing their other pt sections (required-field, time
 * picker keyboard) around the returned `panelFitPt` so every section keeps
 * its own merge order.
 *
 * @example
 * const picker = useDatePickerConfirmCancel<Date>();
 * const panelFit = useDatePickerPanelFit(picker.datePickerRef, giTiempoDatePickerPt);
 * // <DatePicker :ref="picker.datePickerRef"
 * //   :pt="{ ...basePt, ...timePickerPt, ...panelFit.panelFitPt }"
 * //   @show="handleShow" @hide="panelFit.handleHide">
 */
export function useDatePickerPanelFit(
  datePickerRef: Ref<ComponentPublicInstance | null>,
  datePickerPt: {
    panel: { class: string };
    buttonbar: { class: string };
  },
) {
  const panelFitPt = datePickerPanelFitPt(datePickerPt);

  function handleShow(): void {
    fitDatePickerPanelToViewport(datePickerRef.value);
  }

  function handleHide(): void {
    dismissDatePickerPanelFit(datePickerRef.value);
  }

  onBeforeUnmount(handleHide);

  return { panelFitPt, handleShow, handleHide };
}
