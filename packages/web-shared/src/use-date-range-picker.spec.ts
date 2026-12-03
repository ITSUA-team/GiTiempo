import { describe, expect, it } from "vitest";

import { useDateRangePicker } from "./use-date-range-picker";

describe("useDateRangePicker", () => {
  it("closes the overlay on cancel without any restore hook", () => {
    const picker = useDateRangePicker();
    const instance = { overlayVisible: true };
    picker.datePickerRef.value = instance as never;

    picker.handleCancel();

    // The composable takes no options at all: selections apply live, so
    // cancel must only hide the overlay and cannot revert anything.
    expect(instance.overlayVisible).toBe(false);
  });

  it("does not throw when the ref is not yet mounted", () => {
    const picker = useDateRangePicker();
    picker.datePickerRef.value = null;

    expect(() => picker.handleCancel()).not.toThrow();
    expect(() => picker.closeOverlay()).not.toThrow();
  });
});
