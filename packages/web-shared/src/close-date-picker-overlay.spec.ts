import { describe, expect, it } from "vitest";

import {
  closeDatePickerOverlay,
  focusDatePickerInput,
} from "./close-date-picker-overlay";

describe("closeDatePickerOverlay", () => {
  it("hides the overlay by assigning overlayVisible", () => {
    const instance = { overlayVisible: true };

    closeDatePickerOverlay(instance as never);

    expect(instance.overlayVisible).toBe(false);
  });

  it("does not throw when the ref is not yet mounted", () => {
    expect(() => closeDatePickerOverlay(null)).not.toThrow();
  });
});

describe("focusDatePickerInput", () => {
  it("focuses the picker input element", () => {
    const input = document.createElement("input");
    const host = document.createElement("div");
    host.appendChild(input);
    document.body.appendChild(host);

    focusDatePickerInput({ $el: host } as never);

    expect(document.activeElement).toBe(input);

    host.remove();
  });

  it("does not throw when the instance or the input is missing", () => {
    expect(() => focusDatePickerInput(null)).not.toThrow();
    expect(
      () => focusDatePickerInput({ $el: document.createElement("span") } as never),
    ).not.toThrow();
  });
});
