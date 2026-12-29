import { mount } from "@vue/test-utils";
import { defineComponent } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BUTTONBAR_TOUCH_TARGET_CLASS } from "../date-picker-button-bar";
import DatePickerButtonBar from "./DatePickerButtonBar.vue";

const ButtonStub = defineComponent({
  name: "ButtonStub",
  props: {
    label: { type: String, default: undefined },
  },
  template: `
    <button type="button" v-bind="$attrs">{{ label }}</button>
  `,
});

// Both viewport flags resolve per query like a real MediaQueryList: only the
// mobile (max-width) query tracks the mobile flag, compact stays false.
function stubViewport(flags: { mobile?: boolean } = {}): void {
  const mobile = flags.mobile ?? false;

  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: mobile && query.includes("max-width"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

function mountBar() {
  return mount(DatePickerButtonBar, {
    global: {
      stubs: {
        Button: ButtonStub,
      },
    },
  });
}

beforeEach(() => {
  stubViewport();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DatePickerButtonBar", () => {
  it("sizes Confirm and Cancel as 44px touch targets on mobile", () => {
    stubViewport({ mobile: true });
    const wrapper = mountBar();

    expect(
      wrapper.get('[data-testid="date-picker-cancel"]').classes(),
    ).toEqual(expect.arrayContaining(BUTTONBAR_TOUCH_TARGET_CLASS.split(" ")));
    expect(
      wrapper.get('[data-testid="date-picker-confirm"]').classes(),
    ).toEqual(expect.arrayContaining(BUTTONBAR_TOUCH_TARGET_CLASS.split(" ")));
  });

  it("keeps the desktop bar free of the mobile touch-target class", () => {
    stubViewport({ mobile: false });
    const wrapper = mountBar();

    const touchTargetClasses = BUTTONBAR_TOUCH_TARGET_CLASS.split(" ");
    expect(
      touchTargetClasses.some((cls) =>
        wrapper.get('[data-testid="date-picker-cancel"]').classes().includes(cls),
      ),
    ).toBe(false);
    expect(
      touchTargetClasses.some((cls) =>
        wrapper.get('[data-testid="date-picker-confirm"]').classes().includes(cls),
      ),
    ).toBe(false);
  });

  it("emits cancel and confirm from the bar buttons", async () => {
    const wrapper = mountBar();

    await wrapper.get('[data-testid="date-picker-cancel"]').trigger("click");
    await wrapper.get('[data-testid="date-picker-confirm"]').trigger("click");

    expect(wrapper.emitted("cancel")).toHaveLength(1);
    expect(wrapper.emitted("confirm")).toHaveLength(1);
  });
});
