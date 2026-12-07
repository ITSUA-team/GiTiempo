/* eslint-disable vue/one-component-per-file */

import { mount } from "@vue/test-utils";
import { giTiempoPrimeVueOptions } from "@gitiempo/web-config/theme";
import PrimeVue from "primevue/config";
import DatePicker from "primevue/datepicker";
import { defineComponent, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DateRangePicker from "./DateRangePicker.vue";
import {
  QUICK_PERIODS,
  type DateRange,
  type DateRangeValue,
} from "../date-range-periods";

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
    required: { type: Boolean, default: false },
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
    // open/close calls. Confirm and Cancel close by assigning overlayVisible,
    // and hide must fire for that path so the button-close bookkeeping (and,
    // for a plain dismissal, the draft revert) is exercised.
    overlayVisible(value: boolean): void {
      this.$emit(value ? "show" : "hide");
    },
  },
  methods: {
    close(): void {
      this.overlayVisible = false;
    },
    // Mirrors the real onClearClick contract: updateModel(null) plus closing
    // the overlay, delivered through the clearicon slot as clearCallback.
    // The picker's own Clear affordance does not use it — clearing is a
    // draft change now — so a click must come from the slot-rendered button.
    emitClear(): void {
      this.$emit("update:modelValue", null);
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
      <span data-testid="stub-clear-icon-slot">
        <slot name="clearicon" :class="'p-datepicker-clear-icon'" :clear-callback="emitClear" />
      </span>
      <footer><slot name="buttonbar" /></footer>
    </div>
  `,
});

const MessageStub = defineComponent({
  name: "MessageStub",
  template: `
    <div class="stub-message"><slot /></div>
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
  emitClear(): void;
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

function mountPicker(modelValue: DateRangeValue = null, extraProps: Record<string, unknown> = {}) {
  let current: DateRangeValue = modelValue;
  const wrapper = mount(DateRangePicker, {
    props: { modelValue: current, placeholder: "Date range", ...extraProps },
    attrs: {
      "onUpdate:modelValue": (value: DateRange | null) => {
        wrapper.setProps({ modelValue: value });
      },
    },
    global: {
      stubs: {
        DatePicker: DatePickerStub,
        Button: ButtonStub,
        Message: MessageStub,
      },
    },
  });
  return wrapper;
}

// Mounts the real PrimeVue DatePicker so typing drives its actual text
// parser: manual input reaches the parent through the same draft channel as
// calendar selections.
function mountRealPicker(modelValue: DateRangeValue = null) {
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

type TypeOfWrapper = ReturnType<typeof mountPicker>;

const JAN_5 = new Date(2026, 0, 5);
const JAN_12 = new Date(2026, 0, 12);
const JAN_14 = new Date(2026, 0, 14);
const JAN_18 = new Date(2026, 0, 18);
const FEB_2 = new Date(2026, 1, 2);
const JUNE_RANGE: DateRange = [new Date(2026, 5, 1), new Date(2026, 5, 30)];
// Invoice edit and copy rebuild billing periods from noon timestamps; the
// presets resolve to local midnight. Same calendar days must compare equal.
const NOON_JAN_12 = new Date(2026, 0, 12, 12, 0);
const NOON_JAN_18 = new Date(2026, 0, 18, 12, 0);

function emittedValues(wrapper: TypeOfWrapper): unknown[] {
  const records = wrapper.emitted("update:modelValue") ?? [];
  return records.map((events: unknown[]) => events[0]);
}

function confirmButton(wrapper: TypeOfWrapper) {
  return wrapper.get('[data-testid="date-range-confirm"]');
}

function confirmDisabled(wrapper: TypeOfWrapper): boolean {
  return confirmButton(wrapper).attributes("disabled") !== undefined;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 14, 15, 30));
  // The real DatePicker binds a listener via matchMedia, which jsdom does
  // not implement.
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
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

    it("selects a preset as a draft without emitting and stays open", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      await wrapper.get('[data-testid="date-range-preset-this-week"]').trigger("click");

      expect(stubProps(wrapper).modelValue).toEqual([JAN_12, JAN_18]);
      expect(stub.overlayVisible).toBe(true);
      expect(emittedValues(wrapper)).toEqual([]);
      expect(confirmDisabled(wrapper)).toBe(false);
    });

    it("emits the preset range on Confirm and closes the overlay", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      await wrapper.get('[data-testid="date-range-preset-today"]').trigger("click");
      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("highlights the active preset from the unconfirmed draft", async () => {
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
      expect(emittedValues(wrapper)).toEqual([]);
    });

    it("matches a preset when the parent value holds other times of the same days", () => {
      const wrapper = mountPicker([NOON_JAN_12, NOON_JAN_18]);
      stubVm(wrapper).open();

      expect(
        wrapper.get('[data-testid="date-range-preset-this-week"]').classes(),
      ).toContain("bg-accent-tint");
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

    it("keeps only the last preset as the draft and emits it once on Confirm", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      await wrapper.get('[data-testid="date-range-preset-today"]').trigger("click");
      await wrapper.get('[data-testid="date-range-preset-this-week"]').trigger("click");
      await wrapper.get('[data-testid="date-range-preset-last-week"]').trigger("click");

      expect(emittedValues(wrapper)).toEqual([]);

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([
        [new Date(2026, 0, 5), new Date(2026, 0, 11)],
      ]);
    });

    it("keeps Confirm disabled for a preset that resolves to the applied value on the same days", async () => {
      const wrapper = mountPicker([NOON_JAN_12, NOON_JAN_18]);
      stubVm(wrapper).open();

      expect(confirmDisabled(wrapper)).toBe(true);

      // The preset resolves to local midnight while the parent holds noon
      // timestamps of the same days: same days, so the draft is not dirty.
      await wrapper.get('[data-testid="date-range-preset-this-week"]').trigger("click");
      await nextTick();

      expect(confirmDisabled(wrapper)).toBe(true);
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    });
  });

  describe("confirm", () => {
    it("normalizes a partial draft to a single-day range on Confirm", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      stub.emitValue([JAN_14, null]);
      await nextTick();

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);
      // The mirror stays partial so the single-day range displays once.
      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("disables Confirm while the draft matches the snapshot", () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      stubVm(wrapper).open();

      expect(confirmDisabled(wrapper)).toBe(true);
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    });

    it("enables Confirm once the draft differs from the snapshot", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      await nextTick();

      expect(confirmDisabled(wrapper)).toBe(false);
    });
  });

  describe("single-session range selection", () => {
    it("keeps a partial selection as a draft that stays open without emitting", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      stub.emitValue([JAN_14, null]);
      await nextTick();

      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);
      expect(emittedValues(wrapper)).toEqual([]);
      expect(stub.overlayVisible).toBe(true);
      expect(confirmDisabled(wrapper)).toBe(false);
    });

    it("completes a custom range as a draft on the second click and emits it on Confirm", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      stub.emitValue([JAN_14, null]);
      await nextTick();
      stub.emitValue([JAN_14, FEB_2]);
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("restarts the selection when the second clicked day precedes the pending start", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      // PrimeVue reports a second click before the pending start as a new
      // selection instead of an inverted range, so the earlier day becomes
      // the next single-day draft without feedback or emissions.
      stubVm(wrapper).emitValue([JAN_14, null]);
      await nextTick();
      stubVm(wrapper).emitValue([JAN_5, null]);
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, null]);
      expect(
        wrapper.find('[data-testid="date-range-invalid-message"]').exists(),
      ).toBe(false);

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_5, JAN_5]]);
    });
  });

  describe("typed input boundary", () => {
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

    it("keeps a typed complete range as a draft and commits it on Enter", async () => {
      const wrapper = mountRealPicker();
      const input = wrapper.get("input");

      await input.trigger("focus");
      await nextTick();
      await input.setValue("Jan 14, 2026 - Jan 18, 2026");
      await nextTick();

      // The typed range stays a draft until the commit gesture.
      expect(emittedValues(wrapper)).toEqual([]);
      expect(wrapper.getComponent(DatePicker).props("modelValue")).toEqual([
        JAN_14,
        JAN_18,
      ]);

      await input.trigger("keydown", { key: "Enter", code: "Enter" });
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_18]]);
      wrapper.unmount();
    });

    it("emits nothing for typed text that cannot be parsed", async () => {
      const wrapper = mountRealPicker();

      await wrapper.get("input").setValue("not a date");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(wrapper.getComponent(DatePicker).props("modelValue")).toBe(null);

      wrapper.unmount();
    });

    it("rejects a typed inverted range on Enter and keeps the last valid selection", async () => {
      const wrapper = mountRealPicker([JAN_5, FEB_2]);
      const input = wrapper.get("input");

      // The Reports flow types into the open picker (focus opens the overlay),
      // so the boundary check runs against the live panel.
      await input.trigger("focus");
      await nextTick();
      await input.setValue("Feb 2, 2026 - Jan 14, 2026");
      await nextTick();
      await input.trigger("keydown", { key: "Enter", code: "Enter" });
      await nextTick();

      // PrimeVue drops the inverted text before update:modelValue; the
      // component must not emit and must keep the applied range.
      expect(emittedValues(wrapper)).toEqual([]);
      expect(
        wrapper.getComponent(DatePicker).props("modelValue"),
      ).toEqual([JAN_5, FEB_2]);
      expect(input.element.value).toBe("Jan 5, 2026 - Feb 2, 2026");

      const message = document.querySelector(
        '[data-testid="date-range-invalid-message"]',
      );
      expect(message?.textContent).toContain(
        "End date must be on or after the start date.",
      );
      expect(input.attributes("aria-invalid")).toBe("true");
      expect(input.attributes("aria-describedby")).toBe(
        "date-range-picker-invalid-message",
      );

      wrapper.unmount();
    });

    it("restores the error state once the corrected range is typed and commits on Enter", async () => {
      const wrapper = mountRealPicker([JAN_5, FEB_2]);
      const input = wrapper.get("input");

      await input.trigger("focus");
      await nextTick();
      await input.setValue("Feb 2, 2026 - Jan 14, 2026");
      await nextTick();
      await input.trigger("keydown", { key: "Enter", code: "Enter" });
      await nextTick();
      expect(
        document.querySelector('[data-testid="date-range-invalid-message"]'),
      ).not.toBe(null);

      await input.setValue("Jan 14, 2026 - Feb 2, 2026");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(
        document.querySelector('[data-testid="date-range-invalid-message"]'),
      ).toBe(null);

      await input.trigger("keydown", { key: "Enter", code: "Enter" });
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
      // PrimeVue removes the markers once the field is valid again.
      expect(input.attributes("aria-invalid")).toBeUndefined();
      expect(input.attributes("aria-describedby")).toBeUndefined();

      wrapper.unmount();
    });

    it("emits nothing when Enter commits a range the parent already holds", async () => {
      const wrapper = mountRealPicker([JAN_14, JAN_18]);
      const input = wrapper.get("input");

      await input.trigger("focus");
      await nextTick();
      await input.setValue("Jan 14, 2026 - Jan 18, 2026");
      await nextTick();
      await input.trigger("keydown", { key: "Enter", code: "Enter" });
      await nextTick();

      // Enter routes through the same dedupe as Confirm: an unchanged
      // effective range must not re-emit.
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();

      wrapper.unmount();
    });
  });

  describe("inverted range guard", () => {
    it("rejects an inverted value from any source with inline feedback and no emission", async () => {
      const wrapper = mountPicker(null, {
        ariaDescribedby: "invoice-period-hint",
      });
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([FEB_2, JAN_14]);
      await nextTick();

      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
      const message = wrapper.get('[data-testid="date-range-invalid-message"]');

      expect(message.text()).toContain(
        "End date must be on or after the start date.",
      );
      // The inverted selection does not stick in the draft: the picker keeps
      // the applied snapshot instead.
      expect(stubProps(wrapper).modelValue).toBe(null);

      // The error message is described for the inner input next to any
      // parent-provided description.
      const pt = stubProps(wrapper).pt as {
        pcInputText?: { root?: Record<string, unknown> };
      };
      expect(pt.pcInputText?.root?.["aria-describedby"]).toBe(
        "invoice-period-hint date-range-picker-invalid-message",
      );
    });

    it("derives the message id from the input id when one is set", async () => {
      const wrapper = mountPicker(null, { inputId: "copy-period" });
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([FEB_2, JAN_14]);
      await nextTick();

      const message = wrapper.get('[data-testid="date-range-invalid-message"]');

      expect(message.attributes("id")).toBe("copy-period-date-range-error");
      const pt = stubProps(wrapper).pt as {
        pcInputText?: { root?: Record<string, unknown> };
      };
      expect(pt.pcInputText?.root?.["aria-describedby"]).toBe(
        "copy-period-date-range-error",
      );
    });

    it("clears the feedback and emits once the range is corrected and confirmed", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([FEB_2, JAN_14]);
      await nextTick();
      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      await nextTick();

      expect(
        wrapper.find('[data-testid="date-range-invalid-message"]').exists(),
      ).toBe(false);

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
    });
  });

  describe("clear action", () => {
    it("clears the draft and applies the clear on Confirm", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      const clearButton = wrapper.get('[aria-label="Clear date range"]');

      expect(clearButton.element.tagName).toBe("BUTTON");
      expect(clearButton.attributes("aria-label")).toBe("Clear date range");

      await clearButton.trigger("click");
      await nextTick();

      // Clear is a draft change: nothing is emitted yet and the overlay
      // stays open so Confirm can apply the clear.
      expect(stubProps(wrapper).modelValue).toBe(null);
      expect(stub.overlayVisible).toBe(true);
      expect(emittedValues(wrapper)).toEqual([]);

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([null]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("hides the clear affordance while no range is applied", () => {
      const wrapper = mountPicker();

      expect(
        wrapper.find('[aria-label="Clear date range"]').exists(),
      ).toBe(false);
    });
  });

  describe("single-day display in the closed field", () => {
    it("renders one date while the applied tuple stays complete", async () => {
      const wrapper = mountRealPicker([JAN_14, JAN_14]);

      // The closed field mirrors the single day once; consumers keep [d, d].
      expect(
        wrapper.getComponent(DatePicker).props("modelValue"),
      ).toEqual([JAN_14, null]);
      expect(wrapper.get("input").element.value).toBe("Jan 14, 2026");
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();

      wrapper.unmount();
    });
  });

  describe("cancel", () => {
    it("reverts the draft to the applied value and closes without emitting", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      stub.emitValue([JAN_14, FEB_2]);
      await nextTick();

      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, FEB_2]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("keeps an externally applied value across cancel", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      // An external reset lands while the overlay stays open and replaces
      // both the draft and the snapshot.
      await wrapper.setProps({ modelValue: JUNE_RANGE as DateRange });
      await nextTick();

      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(stubProps(wrapper).modelValue).toEqual(JUNE_RANGE);
      expect(stub.overlayVisible).toBe(false);
    });

    it("emits nothing and closes when nothing changed", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, FEB_2]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("clears inline feedback when cancel reverts the draft", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([FEB_2, JAN_14]);
      await nextTick();
      expect(
        wrapper.find('[data-testid="date-range-invalid-message"]').exists(),
      ).toBe(true);

      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      expect(
        wrapper.find('[data-testid="date-range-invalid-message"]').exists(),
      ).toBe(false);
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    });
  });

  describe("overlay dismissal", () => {
    it("reverts an unconfirmed partial draft when the overlay closes without a button", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();
      await nextTick();

      stub.emitValue([JAN_14, null]);
      await nextTick();
      stub.close();
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(stubProps(wrapper).modelValue).toBe(null);
    });

    it("reverts an unconfirmed complete draft when dismissed", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();
      await nextTick();

      stub.emitValue([JAN_14, FEB_2]);
      await nextTick();
      stub.close();
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(stubProps(wrapper).modelValue).toBe(null);
    });
  });

  describe("model value sync", () => {
    it("flows parent-driven changes into the picker", async () => {
      const wrapper = mountPicker();

      await wrapper.setProps({ modelValue: JUNE_RANGE });

      expect(stubProps(wrapper).modelValue).toEqual(JUNE_RANGE);
    });

    it("keeps the partial raw draft across a confirmed single-day echo", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([JAN_14, null]);
      await nextTick();
      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);

      await wrapper.setProps({ modelValue: [JAN_14, JAN_14] as DateRange });
      await nextTick();

      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);

      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      await nextTick();
      await confirmButton(wrapper).trigger("click");
      await nextTick();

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
  });

  describe("open-ended parent bounds", () => {
    it("displays a lone lower bound as a partial selection and emits nothing", async () => {
      const wrapper = mountPicker([JAN_14, null]);

      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    });

    it("displays a lone upper bound as its single selected day and emits nothing", async () => {
      const wrapper = mountPicker([null, JAN_18]);

      // PrimeVue has no end-only selection state; the final day displays as
      // the sole selection while the parent keeps its open-ended tuple.
      expect(stubProps(wrapper).modelValue).toEqual([JAN_18, null]);
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    });

    it("shows the open-ended days in the real closed field", async () => {
      const lower = mountRealPicker([JAN_14, null]);
      expect(lower.get("input").element.value).toBe("Jan 14, 2026");
      expect(lower.emitted("update:modelValue")).toBeUndefined();
      lower.unmount();

      const upper = mountRealPicker([null, JAN_18]);
      expect(upper.get("input").element.value).toBe("Jan 18, 2026");
      expect(upper.emitted("update:modelValue")).toBeUndefined();
      upper.unmount();
    });

    it("emits the completed range when the user confirms the finishing click", async () => {
      const wrapper = mountPicker([JAN_14, null]);
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      await nextTick();
      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
    });

    it("emits the clear when the user clears and confirms an open-ended value", async () => {
      const wrapper = mountPicker([null, JAN_18]);

      stubVm(wrapper).open();
      await wrapper.get('[aria-label="Clear date range"]').trigger("click");
      await nextTick();
      await confirmButton(wrapper).trigger("click");
      await nextTick();

      // The clear must not be swallowed by the null emission basis: the
      // parent still holds its open-ended bound until it receives null.
      expect(emittedValues(wrapper)).toEqual([null]);
    });

    it("keeps the open-ended display after the overlay closes", async () => {
      const wrapper = mountPicker([JAN_14, null]);
      const stub = stubVm(wrapper);
      stub.open();
      await nextTick();
      stub.close();
      await nextTick();

      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    });

    it("treats an all-null tuple as a clear and flows later real values", async () => {
      const wrapper = mountPicker([null, null]);

      expect(stubProps(wrapper).modelValue).toBe(null);
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();

      await wrapper.setProps({ modelValue: JUNE_RANGE });

      expect(stubProps(wrapper).modelValue).toEqual(JUNE_RANGE);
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
    expect(props.required).toBe(false);

    const pt = stubProps(wrapper).pt as {
      header?: { class?: string };
      panel?: { class?: string; style?: Record<string, string> };
      pcInputText?: { root?: Record<string, unknown> };
    };

    // The quick-period bar stays visible while a capped panel scrolls.
    expect(pt.header?.class).toContain("flex-wrap");
    expect(pt.header?.class).toContain("sticky");
    expect(pt.header?.class).toContain("top-0");
    expect(pt.header?.class).toContain("bg-surface-primary");

    // The panel fits the viewport: fallback cap plus scrollable contents.
    expect(pt.panel?.class).toContain("shadow-popover");
    expect(pt.panel?.class).toContain("border-divider");
    expect(pt.panel?.style?.overflowY).toBe("auto");
    expect(pt.panel?.style?.maxHeight).toContain("100dvh");

    // The on-screen keyboard is allowed for manual input.
    expect(pt.pcInputText?.root?.inputmode).toBe("text");
    expect(pt.pcInputText?.root?.["aria-required"]).toBeUndefined();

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

  it("forwards required as a prop and aria-required passthrough", () => {
    const wrapper = mountPicker(null, { required: true });
    const props = stubProps(wrapper);

    expect(props.required).toBe(true);
    const pt = props.pt as {
      pcInputText?: { root?: Record<string, unknown> };
    };
    expect(pt.pcInputText?.root?.["aria-required"]).toBe("true");
  });

  it("emits nothing when unmounted with an unconfirmed draft", () => {
    const wrapper = mountPicker();
    stubVm(wrapper).open();

    stubVm(wrapper).emitValue([JAN_14, FEB_2]);
    wrapper.unmount();

    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
  });
});
