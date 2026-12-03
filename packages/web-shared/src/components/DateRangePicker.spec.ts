import { mount } from "@vue/test-utils";
import { giTiempoPrimeVueOptions } from "@gitiempo/web-config/theme";
import PrimeVue from "primevue/config";
import DatePicker from "primevue/datepicker";
import { defineComponent, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DateRangePicker from "./DateRangePicker.vue";
import { QUICK_PERIODS, type DateRange } from "../date-range-periods";
import { DATE_RANGE_PICKER_DEBOUNCE_MS } from "../use-date-range-picker";

const DatePickerStub = defineComponent({
  name: "DatePickerStub",
  props: {
    dateFormat: { type: String, default: undefined },
    fluid: { type: Boolean, default: false },
    iconDisplay: { type: String, default: undefined },
    invalid: { type: Boolean, default: false },
    manualInput: { type: Boolean, default: false },
    modelValue: { type: null, default: null },
    placeholder: { type: String, default: undefined },
    pt: { type: null, default: undefined },
    selectionMode: { type: String, default: undefined },
    showButtonBar: { type: Boolean, default: false },
    showClear: { type: Boolean, default: false },
    showIcon: { type: Boolean, default: false },
  },
  emits: ["update:modelValue", "show", "hide"],
  data() {
    return { overlayVisible: false };
  },
  watch: {
    // The real DatePicker toggles its overlay via v-if + transition, so show
    // and hide fire from the overlayVisible transition, not from explicit
    // open/close calls. The composable closes by assigning overlayVisible,
    // and hide must fire for that path so the flush-on-hide behavior is
    // exercised.
    overlayVisible(value: boolean): void {
      this.$emit(value ? "show" : "hide");
    },
  },
  methods: {
    close(): void {
      this.overlayVisible = false;
    },
    emitValue(value: unknown): void {
      this.$emit("update:modelValue", value);
    },
    open(): void {
      this.overlayVisible = true;
    },
  },
  template: `
    <div class="datepicker-stub">
      <header><slot name="header" /></header>
      <footer><slot name="buttonbar" /></footer>
    </div>
  `,
});

const ButtonStub = {
  name: "ButtonStub",
  props: {
    label: { type: String, default: undefined },
  },
  template: `
    <button type="button" v-bind="$attrs">
      <span v-if="label">{{ label }}</span>
      <slot />
    </button>
  `,
};

interface DatePickerStubVm {
  close(): void;
  emitValue(value: unknown): void;
  open(): void;
  overlayVisible: boolean;
}

function stubVm(wrapper: TypeOfWrapper): DatePickerStubVm {
  return wrapper.findComponent(DatePickerStub).vm as unknown as DatePickerStubVm;
}

function stubProps(wrapper: TypeOfWrapper): Record<string, unknown> {
  return wrapper.findComponent(DatePickerStub).props() as Record<
    string,
    unknown
  >;
}

function mountPicker(
  modelValue: DateRange | null = null,
  extraProps: Record<string, unknown> = {},
) {
  let current: DateRange | null = modelValue;
  const wrapper = mount(DateRangePicker, {
    props: { modelValue: current, placeholder: "Date range", ...extraProps },
    attrs: {
      "onUpdate:modelValue": (value: DateRange | null) => {
        wrapper.setProps({ modelValue: value });
      },
    },
    global: {
      stubs: { DatePicker: DatePickerStub, Button: ButtonStub },
    },
  });
  return wrapper;
}

type TypeOfWrapper = ReturnType<typeof mountPicker>;

const JAN_5 = new Date(2026, 0, 5);
const JAN_12 = new Date(2026, 0, 12);
const JAN_14 = new Date(2026, 0, 14);
const JAN_18 = new Date(2026, 0, 18);
const FEB_2 = new Date(2026, 1, 2);
const JUNE_RANGE: DateRange = [new Date(2026, 5, 1), new Date(2026, 5, 30)];

function emittedValues(wrapper: TypeOfWrapper): unknown[] {
  const records = wrapper.emitted("update:modelValue") ?? [];
  return records.map((events: unknown[]) => events[0]);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 14, 15, 30));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("DateRangePicker", () => {
  describe("presets", () => {
    it("renders the six quick periods in the overlay header", () => {
      const wrapper = mountPicker();
      const bar = wrapper.get('[data-testid="date-range-preset-bar"]');

      for (const { label, value } of QUICK_PERIODS) {
        const button = bar.get(`[data-testid="date-range-preset-${value}"]`);

        expect(button.text()).toBe(label);
      }
      expect(bar.text()).not.toContain("Last 7 days");
      expect(bar.text()).not.toContain("Last 30 days");
    });

    it("applies a preset range immediately to the picker and stays open", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      await wrapper.get('[data-testid="date-range-preset-this-week"]').trigger("click");

      expect(stubProps(wrapper).modelValue).toEqual([JAN_12, JAN_18]);
      expect(stub.overlayVisible).toBe(true);
    });

    it("emits the preset range after debounce", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      await wrapper.get('[data-testid="date-range-preset-today"]').trigger("click");

      expect(wrapper.emitted("update:modelValue")).toBeUndefined();

      vi.advanceTimersByTime(300);

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);
    });

    it("highlights the active preset with a tinted pill", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      await wrapper.get('[data-testid="date-range-preset-today"]').trigger("click");

      expect(
        wrapper.get('[data-testid="date-range-preset-today"]').classes(),
      ).toContain("bg-accent-tint");
      expect(
        wrapper.get('[data-testid="date-range-preset-today"]').classes(),
      ).toContain("text-brand");
      expect(
        wrapper.get('[data-testid="date-range-preset-last-week"]').classes(),
      ).toContain("text-text-muted");
      expect(
        wrapper.get('[data-testid="date-range-preset-last-week"]').classes(),
      ).toContain("hover:bg-accent-tint/50");
    });

    it("moves the tinted highlight to the newly selected preset", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      await wrapper.get('[data-testid="date-range-preset-today"]').trigger("click");
      await wrapper.get('[data-testid="date-range-preset-last-week"]').trigger("click");

      const todayClasses = wrapper.get(
        '[data-testid="date-range-preset-today"]',
      ).classes();
      expect(todayClasses).not.toContain("bg-accent-tint");
      expect(todayClasses).not.toContain("text-brand");
      expect(todayClasses).toContain("hover:bg-accent-tint/50");
      expect(
        wrapper.get('[data-testid="date-range-preset-last-week"]').classes(),
      ).toContain("text-brand");
      expect(
        wrapper.get('[data-testid="date-range-preset-last-week"]').classes(),
      ).toContain("bg-accent-tint");
    });

    it("renders preset buttons with 44px touch targets", () => {
      const wrapper = mountPicker();

      expect(
        wrapper.get('[data-testid="date-range-preset-today"]').classes(),
      ).toContain("min-h-[44px]");
    });

    it("coalesces rapid preset switching into a single emission", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      await wrapper.get('[data-testid="date-range-preset-today"]').trigger("click");
      await wrapper.get('[data-testid="date-range-preset-this-week"]').trigger("click");
      await wrapper.get('[data-testid="date-range-preset-last-week"]').trigger("click");

      vi.advanceTimersByTime(300);

      expect(emittedValues(wrapper)).toEqual([
        [new Date(2026, 0, 5), new Date(2026, 0, 11)],
      ]);
    });
  });

  describe("single-session range selection", () => {
    it("applies a single-day range for a partial selection and stays open", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      stub.emitValue([JAN_14, null]);
      await nextTick();

      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);

      vi.advanceTimersByTime(300);

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);
      expect(stub.overlayVisible).toBe(true);
    });

    it("completes a custom range on the second click within one session", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      stub.emitValue([JAN_14, null]);
      vi.advanceTimersByTime(300);
      stub.emitValue([JAN_14, FEB_2]);
      vi.advanceTimersByTime(300);

      expect(emittedValues(wrapper)).toEqual([
        [JAN_14, JAN_14],
        [JAN_14, FEB_2],
      ]);
      expect(stub.overlayVisible).toBe(true);
    });

    it("emits only the final range when selections arrive within the debounce window", () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([JAN_14, null]);
      stubVm(wrapper).emitValue([JAN_14, FEB_2]);

      vi.advanceTimersByTime(300);

      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
    });

    it("emits null when the picker clears the value", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue(null);
      await nextTick();

      vi.advanceTimersByTime(300);

      expect(emittedValues(wrapper)).toEqual([null]);
      expect(stubProps(wrapper).modelValue).toBe(null);
    });
  });

  describe("keyboard input", () => {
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

    // Mounts the real PrimeVue DatePicker so typing drives its actual text
    // parser: manual input reaches the parent through the same emission
    // channel as calendar selections.
    function mountRealPicker(modelValue: DateRange | null = null) {
      const wrapper = mount(DateRangePicker, {
        props: { modelValue, placeholder: "Date range" },
        // The overlay teleports to document.body, and focus() only reaches
        // elements attached to the document, so the wrapper itself must be
        // attached for the refocus behavior to be observable.
        attachTo: document.body,
        attrs: {
          "onUpdate:modelValue": (value: DateRange | null) => {
            wrapper.setProps({ modelValue: value });
          },
        },
        global: {
          plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
          stubs: { Button: ButtonStub },
        },
      });
      return wrapper;
    }

    it("refocuses the input once the overlay opens", async () => {
      const wrapper = mountRealPicker();
      const input = wrapper.get("input").element;

      // PrimeVue emits show from the overlay transition's enter hook, which
      // jsdom never schedules under fake timers; drive the event directly to
      // exercise the component's own show handler.
      wrapper.getComponent(DatePicker).vm.$emit("show");
      await nextTick();
      await nextTick();

      // Typed input must land in the input field, so the component moves
      // focus back into the input on show.
      expect(document.activeElement).toBe(input);

      wrapper.unmount();
    });

    it("parses a typed complete range and emits it after the debounce", async () => {
      const wrapper = mountRealPicker();

      await wrapper.get("input").setValue("Jan 14, 2026 - Jan 18, 2026");

      // The typed range applies through the debounce before reaching the
      // parent, exactly like a calendar selection.
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();

      vi.advanceTimersByTime(DATE_RANGE_PICKER_DEBOUNCE_MS);
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_18]]);
      expect(wrapper.getComponent(DatePicker).props("modelValue")).toEqual([
        JAN_14,
        JAN_18,
      ]);
    });

    it("emits nothing for typed text that cannot be parsed", async () => {
      const wrapper = mountRealPicker();

      await wrapper.get("input").setValue("not a date");
      await nextTick();
      vi.advanceTimersByTime(DATE_RANGE_PICKER_DEBOUNCE_MS);
      await nextTick();

      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
      expect(wrapper.getComponent(DatePicker).props("modelValue")).toBe(null);
    });
  });

  describe("duplicate emission guard", () => {
    it("emits only once when the same complete range is reselected", () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([JAN_14, JAN_18]);
      vi.advanceTimersByTime(DATE_RANGE_PICKER_DEBOUNCE_MS);
      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_18]]);

      stubVm(wrapper).emitValue([JAN_14, JAN_18]);
      vi.advanceTimersByTime(DATE_RANGE_PICKER_DEBOUNCE_MS);

      // The reselection matches the applied range, so no duplicate emission
      // (and therefore no duplicate downstream refresh) may occur.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_18]]);
    });
  });

  describe("invalid range guard", () => {
    it("rejects an inverted selection with inline feedback and no emission", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([FEB_2, JAN_14]);
      await nextTick();
      vi.advanceTimersByTime(300);

      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
      const message = wrapper.get('[data-testid="date-range-invalid-message"]');

      expect(message.text()).toContain(
        "End date must be on or after the start date.",
      );
    });

    it("clears the feedback and emits once the range is corrected", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([FEB_2, JAN_14]);
      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      await nextTick();
      vi.advanceTimersByTime(300);

      expect(
        wrapper.find('[data-testid="date-range-invalid-message"]').exists(),
      ).toBe(false);
      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
    });
  });

  describe("cancel", () => {
    it("keeps the applied selection and closes on cancel", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      vi.advanceTimersByTime(300);
      await nextTick();

      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      // Selections apply live, so cancel must not revert or emit anything
      // more: the applied range stays and the overlay just closes.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, FEB_2]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("applies a pending selection instead of dropping it when cancel closes the overlay", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();
      // Real usage always keeps the overlay open for at least one frame; the
      // open/close writes must not collapse into one scheduler flush or the
      // stub's show/hide watcher sees no net change.
      await nextTick();

      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      // Close-only cancel behaves like dismissal: the debounced selection
      // that was in flight when cancel ran is flushed on hide, never lost.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, FEB_2]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("emits nothing and closes when nothing changed", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");

      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, FEB_2]);
      expect(stub.overlayVisible).toBe(false);
    });
  });

  describe("overlay close", () => {
    it("flushes a pending selection so it is never lost", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      await nextTick();
      stub.close();
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, FEB_2]);
    });

    it("normalizes a mid-selection session before the next open", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([JAN_14, null]);
      await nextTick();
      stubVm(wrapper).close();
      await nextTick();

      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, JAN_14]);
    });
  });

  describe("model value sync", () => {
    it("flows parent-driven changes into the picker", async () => {
      const wrapper = mountPicker();

      await wrapper.setProps({ modelValue: JUNE_RANGE });

      expect(stubProps(wrapper).modelValue).toEqual(JUNE_RANGE);
    });

    it("keeps the partial raw selection across parent echoes so the next click completes the range", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([JAN_14, null]);
      vi.advanceTimersByTime(300);

      await wrapper.setProps({ modelValue: [JAN_14, JAN_14] as DateRange });

      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);

      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      vi.advanceTimersByTime(300);

      expect(emittedValues(wrapper)).toEqual([
        [JAN_14, JAN_14],
        [JAN_14, FEB_2],
      ]);
    });

    it("ignores an external model value holding invalid dates", async () => {
      const wrapper = mountPicker();
      const invalid = new Date(Number.NaN);

      await wrapper.setProps({
        modelValue: [invalid, invalid] as DateRange,
      });

      expect(stubProps(wrapper).modelValue).toBe(null);
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();

      // A later valid value still flows in normally.
      await wrapper.setProps({ modelValue: JUNE_RANGE as DateRange });

      expect(stubProps(wrapper).modelValue).toEqual(JUNE_RANGE);
    });

    it("keeps an externally applied value across cancel after a mid-session external change", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      // An external reset lands while the overlay stays open.
      await wrapper.setProps({ modelValue: JUNE_RANGE as DateRange });
      await nextTick();

      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      // Cancel does not revert to any snapshot: the external value stays
      // applied, nothing is emitted, and the overlay closes.
      expect(emittedValues(wrapper)).toEqual([]);
      expect(stubProps(wrapper).modelValue).toEqual(JUNE_RANGE);
      expect(stub.overlayVisible).toBe(false);
    });
  });

  it("passes the range configuration and merged pt to the DatePicker", () => {
    const wrapper = mountPicker();
    const props = stubProps(wrapper);

    expect(props.selectionMode).toBe("range");
    expect(props.manualInput).toBe(true);
    expect(props.showIcon).toBe(true);
    expect(props.showClear).toBe(true);
    expect(props.showButtonBar).toBe(true);
    expect(props.iconDisplay).toBe("input");
    expect(props.dateFormat).toBe("M d, yy");
    expect(props.placeholder).toBe("Date range");
    expect(props.fluid).toBe(true);

    const pt = props.pt as { header?: { class?: string } };
    expect(pt.header?.class).toContain("flex-wrap");
    expect(JSON.stringify(props.pt)).toContain("shadow-popover");
    expect(JSON.stringify(props.pt)).toContain("border-divider");
  });

  it("forwards invalid state and aria-describedby to the DatePicker", () => {
    const wrapper = mountPicker(null, {
      invalid: true,
      ariaDescribedby: "invoice-period-error",
    });
    const props = stubProps(wrapper);

    expect(props.invalid).toBe(true);
    const pt = props.pt as {
      pcInputText?: { root?: Record<string, unknown> };
    };
    expect(pt.pcInputText?.root?.["aria-describedby"]).toBe(
      "invoice-period-error",
    );
  });

  it("omits the aria-describedby passthrough when no description is set", () => {
    const wrapper = mountPicker();
    const props = stubProps(wrapper);

    expect(props.invalid).toBe(false);
    const pt = props.pt as {
      pcInputText?: { root?: Record<string, unknown> };
    };
    expect(pt.pcInputText?.root?.["aria-describedby"]).toBeUndefined();
  });

  it("cancels the pending emission when unmounted", () => {
    const wrapper = mountPicker();
    stubVm(wrapper).open();

    stubVm(wrapper).emitValue([JAN_14, FEB_2]);
    wrapper.unmount();
    vi.advanceTimersByTime(300);

    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
  });
});
