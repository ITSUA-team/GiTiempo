/* eslint-disable vue/one-component-per-file */

import { mount } from "@vue/test-utils";
import {
  giTiempoDatePickerPt,
  giTiempoPrimeVueOptions,
} from "@gitiempo/web-config/theme";
import PrimeVue from "primevue/config";
import DatePicker from "primevue/datepicker";
import { defineComponent, nextTick, ref, watch } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DateRangePicker from "./DateRangePicker.vue";
import { BUTTONBAR_TOUCH_TARGET_CLASS } from "../date-picker-button-bar";
import {
  QUICK_PERIODS,
  type DateRange,
  type DateRangeValue,
} from "../date-range-periods";
import { PANEL_FIT_BUTTONBAR_CLASS, PANEL_OVERFLOW_STYLE } from "../date-picker-panel-fit";
import type * as DatePickerPanelFit from "../date-picker-panel-fit";

const fitDatePickerPanelToViewport = vi.hoisted(() => vi.fn());
const dismissDatePickerPanelFit = vi.hoisted(() => vi.fn());

vi.mock("../date-picker-panel-fit", async (importOriginal) => ({
  ...await importOriginal<typeof DatePickerPanelFit>(),
  fitDatePickerPanelToViewport,
  dismissDatePickerPanelFit,
}));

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
  setup(_, { emit }) {
    const overlayVisible = ref(false);
    // The real DatePicker delivers show/hide from the overlay transition, so
    // any slot interaction (preset, buttonbar, clear) necessarily happens
    // after the show event. Delivering them synchronously keeps that
    // ordering: a queued pre-flush watcher would let a following click race
    // the show handler and capture the wrong snapshot.
    watch(
      overlayVisible,
      (value) => {
        emit(value ? "show" : "hide");
      },
      { flush: "sync" },
    );
    return { overlayVisible };
  },
  methods: {
    close(): void {
      this.overlayVisible = false;
    },
    // Mirrors the real onClearClick contract: updateModel(null) plus closing
    // the overlay, delivered through the clearicon slot as clearCallback.
    // The picker's own Clear affordance does not use it — clearing emits
    // null immediately and stays open — so a click must come from the
    // slot-rendered button.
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
    rounded: { type: Boolean, default: false },
  },
  template: `
    <button type="button" :rounded="rounded || undefined" v-bind="$attrs">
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
      "onUpdate:modelValue": (value: DateRangeValue) => {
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
// parser: manual input reaches the parent through the same live-apply channel
// as calendar selections.
function mountRealPicker(modelValue: DateRangeValue = null) {
  const wrapper = mount(DateRangePicker, {
    props: { modelValue, placeholder: "Date range" },
    // The overlay teleports to document.body, and focus() only reaches
    // elements attached to the document, so the wrapper itself must be
    // attached for the refocus behavior to be observable.
    attachTo: document.body,
    attrs: {
      "onUpdate:modelValue": (value: DateRangeValue) => {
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
const JAN_11 = new Date(2026, 0, 11);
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

type ViewportQueryFlags = {
  mobile?: boolean;
  compact?: boolean;
};

// The mobile and compact queries are independent — a portrait phone is mobile
// but not compact, a landscape phone is compact but not mobile — so the flags
// are resolved per query: anything containing "max-height" answers compact,
// anything else mobile. changeViewport fires only the listeners of the
// queries whose resolved value actually moved, mirroring one real
// MediaQueryList per query.
function stubViewportMediaQuery(flags: ViewportQueryFlags = {}): {
  changeViewport: (nextFlags: ViewportQueryFlags) => void;
} {
  const queryFlags = {
    compact: flags.compact ?? false,
    mobile: flags.mobile ?? false,
  };
  const seenQueries = new Set<string>();
  const listenersByQuery = new Map<
    string,
    Array<(event: MediaQueryListEvent) => void>
  >();

  const matchesFor = (query: string): boolean =>
    query.includes("max-height") ? queryFlags.compact : queryFlags.mobile;

  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => {
      seenQueries.add(query);

      return {
        matches: matchesFor(query),
        addEventListener: (
          _type: string,
          listener: (event: MediaQueryListEvent) => void,
        ) => {
          const listeners = listenersByQuery.get(query) ?? [];
          listeners.push(listener);
          listenersByQuery.set(query, listeners);
        },
        removeEventListener: vi.fn(),
      };
    }),
  );

  return {
    changeViewport(nextFlags: ViewportQueryFlags) {
      const before = { ...queryFlags };

      Object.assign(queryFlags, {
        compact: nextFlags.compact ?? queryFlags.compact,
        mobile: nextFlags.mobile ?? queryFlags.mobile,
      });

      for (const query of seenQueries) {
        const previous = query.includes("max-height")
          ? before.compact
          : before.mobile;
        const next = matchesFor(query);

        if (previous === next) {
          continue;
        }

        const event = { matches: next } as MediaQueryListEvent;

        for (const listener of listenersByQuery.get(query) ?? []) {
          listener(event);
        }
      }
    },
  };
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

    it("emits a preset range immediately and stays open", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      await wrapper.get('[data-testid="date-range-preset-this-week"]').trigger("click");

      expect(stubProps(wrapper).modelValue).toEqual([JAN_12, JAN_18]);
      expect(emittedValues(wrapper)).toEqual([[JAN_12, JAN_18]]);
      expect(stub.overlayVisible).toBe(true);
    });

    it("closes the overlay on Confirm without re-emitting an applied preset", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      await wrapper.get('[data-testid="date-range-preset-today"]').trigger("click");
      await confirmButton(wrapper).trigger("click");
      await nextTick();

      // Confirm only closes the session: the preset already applied live.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("highlights the active preset right after selection", async () => {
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
      // The single-day preset applies live, yet the partial mirror still
      // highlights its preset.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);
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

    it("emits each distinct preset selection and skips re-selecting the applied one", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      await wrapper.get('[data-testid="date-range-preset-today"]').trigger("click");
      await wrapper.get('[data-testid="date-range-preset-this-week"]').trigger("click");
      await wrapper.get('[data-testid="date-range-preset-last-week"]').trigger("click");

      expect(emittedValues(wrapper)).toEqual([
        [JAN_14, JAN_14],
        [JAN_12, JAN_18],
        [JAN_5, JAN_11],
      ]);

      // Re-selecting the already applied range is deduped: nothing re-emits.
      await wrapper.get('[data-testid="date-range-preset-last-week"]').trigger("click");

      expect(emittedValues(wrapper)).toEqual([
        [JAN_14, JAN_14],
        [JAN_12, JAN_18],
        [JAN_5, JAN_11],
      ]);
    });

    it("skips a preset that resolves to the held days and still closes on Confirm", async () => {
      const wrapper = mountPicker([NOON_JAN_12, NOON_JAN_18]);
      const stub = stubVm(wrapper);
      stub.open();

      // The preset resolves to local midnight while the parent holds noon
      // timestamps of the same days: same days, so applying adds nothing.
      await wrapper.get('[data-testid="date-range-preset-this-week"]').trigger("click");

      expect(emittedValues(wrapper)).toEqual([]);

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(stub.overlayVisible).toBe(false);
    });
  });

  describe("action bar buttons", () => {
    it("sizes Confirm/Cancel as 44px touch targets on mobile", () => {
      stubViewportMediaQuery({ mobile: true });
      const wrapper = mountPicker();

      expect(
        wrapper.get('[data-testid="date-range-cancel"]').classes(),
      ).toEqual(expect.arrayContaining(BUTTONBAR_TOUCH_TARGET_CLASS.split(" ")));
      expect(
        wrapper.get('[data-testid="date-range-confirm"]').classes(),
      ).toEqual(expect.arrayContaining(BUTTONBAR_TOUCH_TARGET_CLASS.split(" ")));
    });

    it("keeps the compact 36px bar on desktop widths", () => {
      stubViewportMediaQuery({});
      const wrapper = mountPicker();

      const touchTargetClasses = BUTTONBAR_TOUCH_TARGET_CLASS.split(" ");
      const cancelClasses = wrapper.get(
        '[data-testid="date-range-cancel"]',
      ).classes();
      const confirmClasses = wrapper
        .get('[data-testid="date-range-confirm"]')
        .classes();
      expect(cancelClasses).toContain("ms-auto");
      expect(cancelClasses).toContain("min-h-[36px]");
      expect(
        touchTargetClasses.some((cls) => cancelClasses.includes(cls)),
      ).toBe(false);
      expect(confirmClasses).toContain("min-h-[36px]");
      expect(
        touchTargetClasses.some((cls) => confirmClasses.includes(cls)),
      ).toBe(false);
    });

    it("switches the bar between compact and 44px at the breakpoint", async () => {
      const viewport = stubViewportMediaQuery({});
      const wrapper = mountPicker();

      expect(
        wrapper.get('[data-testid="date-range-confirm"]').classes(),
      ).toContain("min-h-[36px]");

      viewport.changeViewport({ mobile: true });
      await nextTick();

      const confirmClasses = wrapper.get(
        '[data-testid="date-range-confirm"]',
      ).classes();
      expect(confirmClasses).toEqual(
        expect.arrayContaining(BUTTONBAR_TOUCH_TARGET_CLASS.split(" ")),
      );
      expect(confirmClasses).not.toContain("min-h-[36px]");
    });
  });

  describe("confirm", () => {
    it("flushes a pending partial as a single-day range on Confirm", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      stub.emitValue([JAN_14, null]);
      await nextTick();

      // A first click stays pending without emitting.
      expect(emittedValues(wrapper)).toEqual([]);

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);
      // The mirror stays partial so the single-day range displays once.
      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("closes without emitting when nothing is pending", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, FEB_2]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("keeps an untouched open-ended bound instead of flushing it", async () => {
      const wrapper = mountPicker([JAN_14, null]);
      const stub = stubVm(wrapper);
      stub.open();

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      // The parent-held lone bound is not a user-made pending selection:
      // Confirm only closes and the open-ended form survives.
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);
      expect(stub.overlayVisible).toBe(false);
    });
  });

  describe("single-session range selection", () => {
    it("keeps the first click pending without emitting", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      stub.emitValue([JAN_14, null]);
      await nextTick();

      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);
      expect(emittedValues(wrapper)).toEqual([]);
      expect(stub.overlayVisible).toBe(true);
    });

    it("emits the completed range immediately on the completing click", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      stub.emitValue([JAN_14, null]);
      await nextTick();
      stub.emitValue([JAN_14, FEB_2]);
      await nextTick();

      // The second click applies the range live; Confirm is not needed for
      // the emission, only for closing.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
      expect(stub.overlayVisible).toBe(true);
    });

    it("rejects a reversed calendar click and keeps the pending start", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();

      // PrimeVue reports a second click before the pending start as a new
      // selection instead of an inverted range. The component rejects the
      // restart: the pending start survives and inline feedback tells the
      // user the range was not formed.
      stub.emitValue([JAN_14, null]);
      await nextTick();
      stub.emitValue([JAN_5, null]);
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);
      expect(
        wrapper.find('[data-testid="date-range-invalid-message"]').exists(),
      ).toBe(true);

      // Confirm flushes the preserved pending start, not the rejected day.
      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("allows restarting the selection from an applied single-day range", async () => {
      const wrapper = mountPicker([JAN_14, JAN_14] as DateRange);
      const stub = stubVm(wrapper);
      stub.open();

      // The applied single-day range displays as [JAN_14, null]. Clicking an
      // earlier day should restart the selection (PrimeVue semantics), not
      // be rejected as a reversed click.
      stub.emitValue([JAN_5, null]);
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, null]);
      expect(
        wrapper.find('[data-testid="date-range-invalid-message"]').exists(),
      ).toBe(false);

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_5, JAN_5]]);
      expect(stub.overlayVisible).toBe(false);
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

    it("fits the panel to the viewport when the overlay opens", async () => {
      const wrapper = mountRealPicker();
      const picker = wrapper.getComponent(DatePicker);

      fitDatePickerPanelToViewport.mockClear();
      picker.vm.$emit("show");
      await nextTick();
      await nextTick();

      expect(fitDatePickerPanelToViewport).toHaveBeenCalledTimes(1);
      expect(fitDatePickerPanelToViewport).toHaveBeenCalledWith(picker.vm);

      wrapper.unmount();
    });

    it("applies a typed complete range as soon as it parses and Enter closes the overlay", async () => {
      const wrapper = mountRealPicker();
      const input = wrapper.get("input");

      await input.trigger("focus");
      await nextTick();
      await input.setValue("Jan 14, 2026 - Jan 18, 2026");
      await nextTick();

      // PrimeVue emits update:modelValue once the typed text parses, so the
      // complete range reaches the parent live — before any Enter.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_18]]);
      expect(wrapper.getComponent(DatePicker).props("modelValue")).toEqual([
        JAN_14,
        JAN_18,
      ]);

      await input.trigger("keydown", { key: "Enter", code: "Enter" });
      await nextTick();

      // Enter acts as the keyboard Confirm: the dedupe swallows the repeat
      // and the overlay closes.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_18]]);
      const pickerVm = wrapper.getComponent(DatePicker).vm as unknown as {
        overlayVisible: boolean;
      };
      expect(pickerVm.overlayVisible).toBe(false);
      wrapper.unmount();
    });

    it("emits nothing for typed text that cannot be parsed", async () => {
      const wrapper = mountRealPicker();
      const input = wrapper.get("input");

      // The Reports flow types into the open picker (focus opens the
      // overlay), so the inline feedback renders in the teleported panel.
      await input.trigger("focus");
      await nextTick();
      await input.setValue("not a date");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(wrapper.getComponent(DatePicker).props("modelValue")).toBe(null);

      // Enter is the keyboard Confirm: unparseable text refuses the flush
      // with inline feedback and no emission.
      await input.trigger("keydown", { key: "Enter", code: "Enter" });
      await nextTick();

      const message = document.querySelector(
        '[data-testid="date-range-invalid-message"]',
      );
      expect(message?.textContent).toContain("Enter a valid date range.");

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

    it("applies the corrected typed range immediately and clears the error state", async () => {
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

      // The corrected parse reaches the parent live and clears the error.
      expect(
        document.querySelector('[data-testid="date-range-invalid-message"]'),
      ).toBe(null);

      // Enter keeps the session semantics: the dedupe swallows the repeat
      // and the overlay closes.
      await input.trigger("keydown", { key: "Enter", code: "Enter" });
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
      // PrimeVue removes the markers once the field is valid again.
      expect(input.attributes("aria-invalid")).toBeUndefined();
      expect(input.attributes("aria-describedby")).toBeUndefined();

      wrapper.unmount();
    });

    it("emits nothing when the typed range matches the value already held", async () => {
      const wrapper = mountRealPicker([JAN_14, JAN_18]);
      const input = wrapper.get("input");

      await input.trigger("focus");
      await nextTick();
      await input.setValue("Jan 14, 2026 - Jan 18, 2026");
      await nextTick();
      await input.trigger("keydown", { key: "Enter", code: "Enter" });
      await nextTick();

      // Both the parse-time emit and the Enter flush route through the same
      // dedupe: an unchanged effective range must not re-emit.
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
      // The inverted selection does not stick: the picker keeps the
      // pre-open snapshot instead.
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

    it("clears the feedback and emits as soon as the range is corrected", async () => {
      const wrapper = mountPicker();
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([FEB_2, JAN_14]);
      await nextTick();
      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      await nextTick();

      // The correction applies live — Confirm is not needed.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
      expect(
        wrapper.find('[data-testid="date-range-invalid-message"]').exists(),
      ).toBe(false);

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      // Confirm only closes the session; nothing re-emits.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
    });
  });

  describe("clear action", () => {
    it("emits the clear immediately and stays open", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      const clearButton = wrapper.get('[aria-label="Clear date range"]');

      expect(clearButton.element.tagName).toBe("BUTTON");
      expect(clearButton.attributes("aria-label")).toBe("Clear date range");

      await clearButton.trigger("click");
      await nextTick();

      // Clear applies live: the parent loses the range at once and the
      // overlay stays open so a new range can be picked in the same session.
      expect(stubProps(wrapper).modelValue).toBe(null);
      expect(stub.overlayVisible).toBe(true);
      expect(emittedValues(wrapper)).toEqual([null]);
    });

    it("restores the pre-open value when cancel follows a clear", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      await wrapper.get('[aria-label="Clear date range"]').trigger("click");
      await nextTick();
      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      // Cancel re-emits the snapshot, restoring the value the clear removed.
      expect(emittedValues(wrapper)).toEqual([null, [JAN_5, FEB_2]]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, FEB_2]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("closes the session on Confirm after a clear without a second emission", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      await wrapper.get('[aria-label="Clear date range"]').trigger("click");
      await nextTick();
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

    it("hides the clear affordance while the picker is disabled even with a range applied", () => {
      const wrapper = mountPicker([JAN_5, FEB_2], { disabled: true });

      expect(
        wrapper.find('[aria-label="Clear date range"]').exists(),
      ).toBe(false);
    });

    it("renders the clear affordance for an applied range when the picker is enabled", () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);

      expect(
        wrapper.find('[aria-label="Clear date range"]').exists(),
      ).toBe(true);
    });

    it("sizes the clear button border-box inside the field bounds", () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);

      const clearButton = wrapper.get('[aria-label="Clear date range"]');
      const classes = clearButton.classes();

      expect(classes).toEqual(
        expect.arrayContaining([
          "bg-surface-primary",
          "end-[38px]",
          "mt-0",
          "h-7",
          "w-7",
          "top-1/2",
          "-translate-y-1/2",
        ]),
      );
      // The theme's content-box class would measure 28px plus the button
      // paddings, overflowing the 38px field on every viewport.
      expect(classes).not.toContain("box-content");
      // The circle shape is driven by the rounded prop, not a class.
      expect(clearButton.element.hasAttribute("rounded")).toBe(true);
    });
  });

  describe("viewport-aware manual input", () => {
    function inputPtRoot(wrapper: TypeOfWrapper): Record<string, unknown> {
      const pt = stubProps(wrapper).pt as {
        pcInputText?: { root?: Record<string, unknown> };
      };
      return pt.pcInputText?.root ?? {};
    }

    it("drops manual input and keeps inputmode none on the mobile viewport", () => {
      // Portrait phone: below the width breakpoint, above the height one.
      stubViewportMediaQuery({ mobile: true });
      const wrapper = mountPicker();

      // PrimeVue keeps its hardcoded inputmode="none" and renders the input
      // readonly, so tapping opens the panel with no OS keyboard over it.
      expect(stubProps(wrapper).manualInput).toBe(false);
      expect(inputPtRoot(wrapper).inputmode).toBe("none");

      wrapper.unmount();
    });

    it("keeps manual input with inputmode text on the desktop viewport", () => {
      stubViewportMediaQuery({});
      const wrapper = mountPicker();

      expect(stubProps(wrapper).manualInput).toBe(true);
      expect(inputPtRoot(wrapper).inputmode).toBe("text");

      wrapper.unmount();
    });

    it("flips manual input and inputmode with the live viewport change", async () => {
      const controller = stubViewportMediaQuery({});
      const wrapper = mountPicker();

      expect(stubProps(wrapper).manualInput).toBe(true);
      expect(inputPtRoot(wrapper).inputmode).toBe("text");

      controller.changeViewport({ mobile: true });
      await nextTick();

      expect(stubProps(wrapper).manualInput).toBe(false);
      expect(inputPtRoot(wrapper).inputmode).toBe("none");

      controller.changeViewport({ mobile: false });
      await nextTick();

      expect(stubProps(wrapper).manualInput).toBe(true);
      expect(inputPtRoot(wrapper).inputmode).toBe("text");

      wrapper.unmount();
    });

    it("renders the mobile input readonly for real", () => {
      stubViewportMediaQuery({ mobile: true });
      const wrapper = mountRealPicker();
      const input = wrapper.get("input").element as HTMLInputElement;

      expect(input.hasAttribute("readonly")).toBe(true);
      expect(input.getAttribute("inputmode")).toBe("none");

      wrapper.unmount();
    });

    it("renders the desktop input editable with inputmode text for real", () => {
      const wrapper = mountRealPicker();
      const input = wrapper.get("input").element as HTMLInputElement;

      expect(input.hasAttribute("readonly")).toBe(false);
      expect(input.getAttribute("inputmode")).toBe("text");

      wrapper.unmount();
    });
  });

  describe("compact preset bar", () => {
    function headerPtClass(wrapper: TypeOfWrapper): string {
      const pt = stubProps(wrapper).pt as { header?: { class?: string } };
      return pt.header?.class ?? "";
    }

    it("renders a single-row horizontally scrollable, non-sticky preset bar on compact (short-height) viewports", () => {
      // Landscape phone: above the width breakpoint, below the height one —
      // the input stays editable while the bar turns into the compact strip.
      stubViewportMediaQuery({ compact: true });
      const wrapper = mountPicker();

      expect(headerPtClass(wrapper)).toContain("min-w-0");
      expect(headerPtClass(wrapper)).toContain("flex-wrap");
      expect(headerPtClass(wrapper)).toContain("overflow-x-auto");
      expect(headerPtClass(wrapper)).not.toContain("sticky");

      const bar = wrapper.get('[data-testid="date-range-preset-bar"]');
      expect(bar.classes()).toContain("flex-nowrap");
      expect(bar.classes()).toContain("min-w-0");
      expect(bar.classes()).toContain("overflow-x-auto");
      expect(bar.classes()).not.toContain("flex-wrap");
      // The ListPagination pattern: the scroll is implied by the bar's edge
      // overflow, so no scrollbar may consume the strip's short height.
      expect(bar.classes()).toContain("[scrollbar-width:none]");
      expect(bar.classes()).toContain("[&::-webkit-scrollbar]:hidden");

      wrapper.unmount();
    });

    it("keeps the two-row sticky preset bar on viewports with enough height", () => {
      stubViewportMediaQuery({});
      const wrapper = mountPicker();

      expect(headerPtClass(wrapper)).toContain("flex-wrap");
      expect(headerPtClass(wrapper)).toContain("sticky");
      expect(headerPtClass(wrapper)).toContain("top-0");
      expect(headerPtClass(wrapper)).not.toContain("flex-nowrap");

      const bar = wrapper.get('[data-testid="date-range-preset-bar"]');
      expect(bar.classes()).toContain("flex-wrap");
      expect(bar.classes()).not.toContain("overflow-x-auto");
      // min-w-0 neutralization belongs to the compact strip only.
      expect(bar.classes()).not.toContain("min-w-0");

      wrapper.unmount();
    });

    it("switches the preset bar layout with the live viewport change", async () => {
      const controller = stubViewportMediaQuery({});
      const wrapper = mountPicker();

      expect(headerPtClass(wrapper)).toContain("flex-wrap");
      expect(headerPtClass(wrapper)).toContain("sticky");

      controller.changeViewport({ compact: true });
      await nextTick();

      // The compact header wraps too, so the full-width strip owns its row.
      expect(headerPtClass(wrapper)).toContain("min-w-0");
      expect(headerPtClass(wrapper)).not.toContain("flex-nowrap");
      expect(headerPtClass(wrapper)).not.toContain("sticky");

      controller.changeViewport({ compact: false });
      await nextTick();

      expect(headerPtClass(wrapper)).toContain("flex-wrap");
      expect(headerPtClass(wrapper)).toContain("sticky");
      expect(headerPtClass(wrapper)).not.toContain("min-w-0");

      wrapper.unmount();
    });

    it("keeps the two-row sticky bar on a portrait phone (mobile but not compact)", () => {
      stubViewportMediaQuery({ mobile: true });
      const wrapper = mountPicker();

      expect(headerPtClass(wrapper)).toContain("flex-wrap");
      expect(headerPtClass(wrapper)).toContain("sticky");
      expect(headerPtClass(wrapper)).not.toContain("flex-nowrap");

      const bar = wrapper.get('[data-testid="date-range-preset-bar"]');
      expect(bar.classes()).toContain("flex-wrap");
      expect(bar.classes()).not.toContain("overflow-x-auto");
      expect(bar.classes()).not.toContain("[scrollbar-width:none]");
      expect(bar.classes()).not.toContain("min-w-0");

      // A portrait phone is still below the width breakpoint, so the input
      // stays readonly while the bar wraps.
      expect(stubProps(wrapper).manualInput).toBe(false);

      wrapper.unmount();
    });

    it("renders the compact bar with an editable input on a landscape phone (compact but not mobile)", () => {
      stubViewportMediaQuery({ compact: true });
      const wrapper = mountPicker();

      const bar = wrapper.get('[data-testid="date-range-preset-bar"]');
      expect(bar.classes()).toContain("flex-nowrap");
      expect(bar.classes()).toContain("min-w-0");
      expect(bar.classes()).toContain("overflow-x-auto");
      expect(bar.classes()).toContain("[scrollbar-width:none]");
      expect(bar.classes()).toContain("[&::-webkit-scrollbar]:hidden");
      expect(bar.classes()).not.toContain("flex-wrap");

      expect(headerPtClass(wrapper)).toContain("min-w-0");
      expect(headerPtClass(wrapper)).not.toContain("sticky");

      // A landscape phone is still above the width breakpoint, so the
      // compact strip coexists with the desktop manual input.
      expect(stubProps(wrapper).manualInput).toBe(true);

      wrapper.unmount();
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
    it("reverts live-applied selections and closes with an emitted restore", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      // The selection applies live before Cancel is pressed.
      stub.emitValue([JAN_14, FEB_2]);
      await nextTick();
      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);

      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      // Cancel emits the snapshot so the parent returns to the pre-open
      // value, and the display reverts to it.
      expect(emittedValues(wrapper)).toEqual([
        [JAN_14, FEB_2],
        [JAN_5, FEB_2],
      ]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, FEB_2]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("keeps an externally applied value across cancel without re-emitting it", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2]);
      const stub = stubVm(wrapper);
      stub.open();

      // An external reset lands while the overlay stays open and replaces
      // both the selection and the snapshot.
      await wrapper.setProps({ modelValue: JUNE_RANGE as DateRange });
      await nextTick();

      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      // The snapshot matches the parent's value, so the dedupe suppresses
      // the restore emission.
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

      // The dedupe suppresses the snapshot emission: the parent already
      // holds it.
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, FEB_2]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("clears inline feedback when cancel restores the snapshot", async () => {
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

    it("restores an open-ended lower bound after a preset selection", async () => {
      const wrapper = mountPicker([JAN_5, null] as DateRangeValue);
      const stub = stubVm(wrapper);
      stub.open();

      // Select Today preset (live-applies [JAN_14, JAN_14])
      await wrapper.get('[data-testid="date-range-preset-today"]').trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);

      // Cancel should restore the original open-ended lower bound
      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14], [JAN_5, null]]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, null]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("restores an open-ended upper bound after a preset selection", async () => {
      const wrapper = mountPicker([null, JAN_18] as DateRangeValue);
      const stub = stubVm(wrapper);
      stub.open();

      // Select Today preset (live-applies [JAN_14, JAN_14])
      await wrapper.get('[data-testid="date-range-preset-today"]').trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);

      // Cancel should restore the original open-ended upper bound
      await wrapper.get('[data-testid="date-range-cancel"]').trigger("click");
      await nextTick();

      // The upper bound [null, JAN_18] displays as [JAN_18, null] (PrimeVue
      // has no end-only state), so the restored emission keeps the original
      // tuple while the display mirrors the single selected day.
      expect(emittedValues(wrapper)).toEqual([
        [JAN_14, JAN_14],
        [null, JAN_18],
      ]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_18, null]);
      expect(stub.overlayVisible).toBe(false);
    });
  });

  describe("overlay dismissal", () => {
    it("keeps a live-applied value when dismissed without re-emitting the snapshot", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();
      await nextTick();

      stub.emitValue([JAN_14, FEB_2]);
      await nextTick();
      stub.close();
      await nextTick();

      // Dismissal flushes and keeps the current value, like Confirm: the
      // applied range stays and no snapshot emission runs.
      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, FEB_2]);
    });

    it("flushes a pending partial as a single-day range on dismissal", async () => {
      const wrapper = mountPicker();
      const stub = stubVm(wrapper);
      stub.open();
      await nextTick();

      stub.emitValue([JAN_14, null]);
      await nextTick();
      stub.close();
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_14]]);
      // The flushed single day keeps rendering once in the closed field.
      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);
    });
  });

  describe("panel-fit disposal", () => {
    it("releases the panel-fit state when the overlay hides", () => {
      const wrapper = mountPicker();
      const picker = wrapper.getComponent(DatePickerStub);

      dismissDatePickerPanelFit.mockClear();
      picker.vm.$emit("hide");

      expect(dismissDatePickerPanelFit).toHaveBeenCalledTimes(1);
      expect(dismissDatePickerPanelFit).toHaveBeenCalledWith(picker.vm);

      wrapper.unmount();
    });

    it("releases the panel-fit state when the component unmounts with the overlay open", () => {
      const wrapper = mountPicker();
      const picker = wrapper.getComponent(DatePickerStub);
      stubVm(wrapper).open();

      // An unmounted picker never fires @hide, so the fit disposal rides the
      // component teardown instead.
      dismissDatePickerPanelFit.mockClear();
      wrapper.unmount();

      expect(dismissDatePickerPanelFit).toHaveBeenCalledTimes(1);
      expect(dismissDatePickerPanelFit).toHaveBeenCalledWith(picker.vm);
    });
  });

  describe("model value sync", () => {
    it("flows parent-driven changes into the picker", async () => {
      const wrapper = mountPicker();

      await wrapper.setProps({ modelValue: JUNE_RANGE });

      expect(stubProps(wrapper).modelValue).toEqual(JUNE_RANGE);
    });

    it("keeps the partial raw mirror across an applied single-day echo", async () => {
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

      // The completing click applies live — no Confirm needed.
      expect(emittedValues(wrapper)).toEqual([
        [JAN_14, JAN_14],
        [JAN_14, FEB_2],
      ]);

      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(stubVm(wrapper).overlayVisible).toBe(false);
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

    it("discards a pending partial when the parent restores the applied value", async () => {
      const wrapper = mountPicker([JAN_5, FEB_2] as DateRange);
      const stub = stubVm(wrapper);
      stub.open();

      // Start a pending partial selection (click Jan 14)
      stub.emitValue([JAN_14, null]);
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);

      // Parent restores the original applied range via a fresh tuple
      await wrapper.setProps({ modelValue: [JAN_5, FEB_2] as DateRange });
      await nextTick();

      // The pending partial is discarded; the display reverts to the
      // restored range.
      expect(stubProps(wrapper).modelValue).toEqual([JAN_5, FEB_2]);
      expect(
        wrapper.find('[data-testid="date-range-invalid-message"]').exists(),
      ).toBe(false);

      // Confirm does not emit because no pending partial remains
      await confirmButton(wrapper).trigger("click");
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([]);
      expect(stub.overlayVisible).toBe(false);
    });

    it("clears the display when the parent clears an open-ended value", async () => {
      const wrapper = mountPicker([JAN_14, null] as DateRangeValue);

      expect(stubProps(wrapper).modelValue).toEqual([JAN_14, null]);

      // Parent clears the open-ended bound
      await wrapper.setProps({ modelValue: null });
      await nextTick();

      expect(stubProps(wrapper).modelValue).toBeNull();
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

    it("emits the completed range as soon as the finishing click lands", async () => {
      const wrapper = mountPicker([JAN_14, null]);
      stubVm(wrapper).open();

      stubVm(wrapper).emitValue([JAN_14, FEB_2]);
      await nextTick();

      expect(emittedValues(wrapper)).toEqual([[JAN_14, FEB_2]]);
    });

    it("emits the clear immediately for open-ended values", async () => {
      const wrapper = mountPicker([null, JAN_18]);

      stubVm(wrapper).open();
      await wrapper.get('[aria-label="Clear date range"]').trigger("click");
      await nextTick();
      await confirmButton(wrapper).trigger("click");
      await nextTick();

      // The clear applies live and must not be swallowed by the null
      // emission basis: the parent still holds its open-ended bound until
      // it receives null.
      expect(emittedValues(wrapper)).toEqual([null]);
    });

    it("keeps the open-ended display after dismissal without flushing it", async () => {
      const wrapper = mountPicker([JAN_14, null]);
      const stub = stubVm(wrapper);
      stub.open();
      await nextTick();
      stub.close();
      await nextTick();

      // The untouched parent-held partial is not a pending selection, so a
      // dismissal neither flushes nor mutates the parent.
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
      buttonbar?: { class?: string };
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
    expect(pt.panel?.class).toContain(giTiempoDatePickerPt.panel.class);
    expect(pt.panel?.style?.maxHeight).toBe(PANEL_OVERFLOW_STYLE.maxHeight);
    expect(pt.panel?.style?.maxWidth).toBe(PANEL_OVERFLOW_STYLE.maxWidth);
    expect(pt.panel?.style?.overflowY).toBe(PANEL_OVERFLOW_STYLE.overflowY);

    // The buttonbar keeps the theme's divider styling and pins
    // Confirm/Cancel above the scroll fold of a scrolling panel.
    expect(pt.buttonbar?.class).toContain(giTiempoDatePickerPt.buttonbar.class);
    expect(pt.buttonbar?.class).toContain(PANEL_FIT_BUTTONBAR_CLASS);

    // The on-screen keyboard is allowed for manual input.
    expect(pt.pcInputText?.root?.inputmode).toBe("text");
    expect(pt.pcInputText?.root?.["aria-required"]).toBeUndefined();

    expect(JSON.stringify(props.pt)).toContain(
      giTiempoDatePickerPt.panel.class,
    );
    expect(JSON.stringify(props.pt)).toContain(
      giTiempoDatePickerPt.buttonbar.class,
    );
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

  it("applies a complete selection even when the component unmounts right after", () => {
    const wrapper = mountPicker();
    stubVm(wrapper).open();

    // The completing click emits live — synchronously, before any close or
    // unmount can intervene.
    stubVm(wrapper).emitValue([JAN_14, JAN_18]);
    expect(emittedValues(wrapper)).toEqual([[JAN_14, JAN_18]]);

    wrapper.unmount();
  });
});
