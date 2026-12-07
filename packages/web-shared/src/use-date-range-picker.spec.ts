import { mount } from "@vue/test-utils";
import { giTiempoPrimeVueOptions } from "@gitiempo/web-config/theme";
import PrimeVue from "primevue/config";
import DatePicker from "primevue/datepicker";
import { defineComponent, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDateRangePicker } from "./use-date-range-picker";

const CANCEL_BUTTON_SELECTOR = '[data-testid="host-cancel"]';

// Minimal host around the real PrimeVue DatePicker wired exactly like
// DateRangePicker.vue: the composable owns the template ref and the Cancel
// action through the buttonbar slot.
const RangePickerHost = defineComponent({
  name: "RangePickerHost",
  components: { DatePicker },
  setup() {
    return { picker: useDateRangePicker() };
  },
  template: `
    <DatePicker :ref="picker.datePickerRef" show-button-bar>
      <template #buttonbar>
        <button
          type="button"
          data-testid="host-cancel"
          @click="picker.handleCancel"
        >
          Cancel
        </button>
      </template>
    </DatePicker>
  `,
});

describe("useDateRangePicker", () => {
  it("closes the overlay on cancel without reverting the selection", () => {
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

  describe("with the real PrimeVue DatePicker", () => {
    beforeEach(() => {
      // The real DatePicker binds a listener via matchMedia, which jsdom does
      // not implement.
      vi.stubGlobal("matchMedia", () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function mountPicker() {
      // The overlay panel teleports to document.body, so focus() and the
      // buttonbar lookup only reach elements while the wrapper is attached.
      return mount(RangePickerHost, {
        attachTo: document.body,
        global: { plugins: [[PrimeVue, giTiempoPrimeVueOptions]] },
      });
    }

    async function settle(): Promise<void> {
      await nextTick();
      await nextTick();
      // Panel enter/leave transitions settle through requestAnimationFrame,
      // which jsdom resolves on the next frame.
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    it("restores focus to the input and keeps the picker closed on cancel", async () => {
      const wrapper = mountPicker();
      try {
        // A user opens the overlay by focusing the input: the real
        // showOnFocus handler drives the panel open.
        wrapper.get("input").element.focus();
        await settle();

        // The user presses the panel's Cancel button, which holds focus at
        // that moment. The button lives inside the teleported overlay panel.
        const cancelButton = document.querySelector(CANCEL_BUTTON_SELECTOR);
        expect(cancelButton).not.toBeNull();
        if (!(cancelButton instanceof HTMLElement)) {
          throw new TypeError("cancel button did not render as an element");
        }
        cancelButton.focus();
        expect(document.activeElement).toBe(cancelButton);

        cancelButton.click();
        await settle();

        // Activating Cancel must not leave focus dropped to <body> outside a
        // still-open host dialog, and the picker must stay closed.
        expect(document.activeElement).toBe(wrapper.get("input").element);
        const pickerVm = wrapper.getComponent(DatePicker).vm as unknown as {
          overlayVisible: boolean;
        };
        expect(pickerVm.overlayVisible).toBe(false);
        expect(document.querySelector(CANCEL_BUTTON_SELECTOR)).toBeNull();
      } finally {
        wrapper.unmount();
      }
    });
  });
});
