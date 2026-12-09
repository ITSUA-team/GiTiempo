import { mount } from "@vue/test-utils";
import { giTiempoPrimeVueOptions } from "@gitiempo/web-config/theme";
import PrimeVue from "primevue/config";
import DatePicker from "primevue/datepicker";
import { defineComponent, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDateRangePicker } from "./use-date-range-picker";

const CLOSE_BUTTON_SELECTOR = '[data-testid="host-close"]';
const FOCUS_INPUT_BUTTON_SELECTOR = '[data-testid="host-focus-input"]';

// Minimal host around the real PrimeVue DatePicker wired exactly like
// DateRangePicker.vue: the composable owns the template ref and its closing
// helpers are reachable from the buttonbar slot.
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
          data-testid="host-focus-input"
          @click="picker.focusOverlayInput"
        >
          Focus input
        </button>
        <button
          type="button"
          data-testid="host-close"
          @click="picker.closeOverlay"
        >
          Close
        </button>
      </template>
    </DatePicker>
  `,
});

describe("useDateRangePicker", () => {
  it("closes the overlay by writing the instance's overlayVisible", () => {
    const picker = useDateRangePicker();
    const instance = { overlayVisible: true };
    picker.datePickerRef.value = instance as never;

    picker.closeOverlay();

    expect(instance.overlayVisible).toBe(false);
  });

  it("does not throw when the ref is not yet mounted", () => {
    const picker = useDateRangePicker();
    picker.datePickerRef.value = null;

    expect(() => picker.focusOverlayInput()).not.toThrow();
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

    it("refocuses the input and closes the overlay through the shared helpers", async () => {
      const wrapper = mountPicker();
      try {
        // A user opens the overlay by focusing the input: the real
        // showOnFocus handler drives the panel open.
        wrapper.get("input").element.focus();
        await settle();

        const closeButton = document.querySelector(CLOSE_BUTTON_SELECTOR);
        expect(closeButton).not.toBeNull();

        // The panel button holds focus at that moment; focusOverlayInput
        // hands it back to the field while the overlay is still open.
        const focusButton = document.querySelector(
          FOCUS_INPUT_BUTTON_SELECTOR,
        );
        if (!(focusButton instanceof HTMLElement)) {
          throw new TypeError("focus button did not render as an element");
        }
        focusButton.click();
        await settle();
        expect(document.activeElement).toBe(wrapper.get("input").element);

        if (!(closeButton instanceof HTMLElement)) {
          throw new TypeError("close button did not render as an element");
        }
        closeButton.click();
        await settle();

        // The close helper writes the instance's overlayVisible and the
        // panel unmounts; focus stays on the input instead of dropping to
        // <body> outside a still-open host dialog.
        expect(document.activeElement).toBe(wrapper.get("input").element);
        const pickerVm = wrapper.getComponent(DatePicker).vm as unknown as {
          overlayVisible: boolean;
        };
        expect(pickerVm.overlayVisible).toBe(false);
        expect(document.querySelector(CLOSE_BUTTON_SELECTOR)).toBeNull();
      } finally {
        wrapper.unmount();
      }
    });
  });
});
