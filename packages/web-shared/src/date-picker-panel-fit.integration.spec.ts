import { mount, type VueWrapper } from "@vue/test-utils";
import { giTiempoPrimeVueOptions } from "@gitiempo/web-config/theme";
import PrimeVue from "primevue/config";
import DatePicker from "primevue/datepicker";
import {
  defineComponent,
  h,
  nextTick,
  type ComponentPublicInstance,
  type PropType,
  type Ref,
  type VNode,
} from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  dismissDatePickerPanelFit,
  fitDatePickerPanelToViewport,
} from "./date-picker-panel-fit";
import {
  useDatePickerConfirmCancel,
  type DatePickerInstance,
} from "./date-picker-button-bar";
import DatePickerButtonBar from "./components/DatePickerButtonBar.vue";

function makeRect(overrides: Partial<DOMRect> = {}): DOMRect {
  const rect = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    ...overrides,
    toJSON: () => ({}) as JSON,
  };
  return rect as DOMRect;
}

type TestPickerVm = ComponentPublicInstance & {
  overlayVisible: boolean;
  overlay: HTMLElement | null;
};

// Mirrors the wiring of the dialog time pickers: the real PrimeVue DatePicker
// with showTime and panel fit, the shared button bar in the #buttonbar slot,
// and a cancel path that reverts to the value captured on show.
const TimeEntryStylePicker = defineComponent({
  name: "TimeEntryStylePicker",
  props: {
    modelValue: {
      type: Date as PropType<Date | null>,
      default: null,
    },
  },
  emits: ["update:modelValue"],
  setup(props, { emit }) {
    const picker = useDatePickerConfirmCancel<Date>();

    function handleShow(): void {
      picker.handleShow();
      fitDatePickerPanelToViewport(picker.datePickerRef.value);
    }

    function handleHide(): void {
      dismissDatePickerPanelFit(picker.datePickerRef.value);
    }

    return (): VNode =>
      h(
        DatePicker,
        {
          ref: (picker.datePickerRef as unknown) as Ref<
            DatePickerInstance | null
          >,
          modelValue: props.modelValue,
          showTime: true,
          showButtonBar: true,
          onShow: handleShow,
          onHide: handleHide,
          "onUpdate:modelValue": (value: Date | null) =>
            emit("update:modelValue", value),
        },
        {
          buttonbar: () =>
            h(DatePickerButtonBar, {
              onCancel: picker.handleCancel,
              onConfirm: picker.handleConfirm,
            }),
        },
      );
  },
});

const START_TIME = new Date(2026, 0, 14, 10, 30);

function mountTimePicker(): {
  values: (Date | null)[];
  wrapper: VueWrapper<ComponentPublicInstance>;
} {
  const values: (Date | null)[] = [];
  const wrapper = mount(TimeEntryStylePicker, {
    props: { modelValue: START_TIME },
    // The overlay teleports to document.body, so the wrapper itself must be
    // attached for the panel to exist in the document.
    attachTo: document.body,
    attrs: {
      "onUpdate:modelValue": (value: Date | null) => {
        values.push(value);
        wrapper.setProps({ modelValue: value });
      },
    },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
      // @vue/test-utils stubs `transition` by default, which turns the
      // overlay's enter hook into nothing: the real show emission (the
      // wiring this test protects) could then never run.
      stubs: { transition: false },
    },
  });
  return { values, wrapper };
}

describe("date-picker-panel-fit integration", () => {
  beforeEach(() => {
    // clearTimeout and cancelAnimationFrame must be fake too, or the leaf's
    // cancelPendingPasses would cancel ids the real clearTimeout never
    // registered.
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "setTimeout", "clearTimeout", "cancelAnimationFrame"],
    });
    // The real DatePicker binds a matchMedia orientation listener with
    // jsdom-specific listener objects.
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal("innerHeight", 800);
    vi.stubGlobal("innerWidth", 375);
    vi.stubGlobal("scrollY", 0);
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // A resize after cleanup lets any leaked panel-fit listener self-remove
    // against the panels its fixtures left behind.
    window.dispatchEvent(new Event("resize"));
  });

  it("commits the time change of a complete pointer gesture and reverts it on Cancel", async () => {
    const { values, wrapper } = mountTimePicker();
    await nextTick();
    const pickerVm = wrapper.findComponent(DatePicker)
      .vm as unknown as TestPickerVm;
    const inputEl = (pickerVm.$el as HTMLElement).querySelector(
      "input",
    ) as HTMLInputElement;

    // jsdom lays out nothing, so the show-time fit must see stubbed geometry
    // on the real input and overlay elements. The overlay is created per
    // open, so the panel match resolves through the live overlay field.
    const panelRect = { top: 500, bottom: 900, height: 400, width: 375 };
    vi.spyOn(
      HTMLElement.prototype,
      "getBoundingClientRect",
    ).mockImplementation(function (this: HTMLElement): DOMRect {
      if (this === inputEl) {
        return makeRect({
          top: 100,
          bottom: 200,
          height: 100,
          width: 375,
          right: 375,
        });
      }
      if (this === (pickerVm.overlay as HTMLElement | null)) {
        return makeRect(panelRect);
      }
      return makeRect();
    });

    pickerVm.overlayVisible = true;
    await nextTick();
    await nextTick();
    const openPanel = pickerVm.overlay as HTMLElement;
    expect(openPanel.isConnected).toBe(true);

    // The fit must be driven by the real PrimeVue show emission (the overlay
    // enter hook), not by a manual re-emit: a wiring regression has to fail
    // here instead of passing through a silent fallback. jsdom under fake
    // timers can settle the enter chain a frame late, so wait boundedly
    // before declaring the wiring broken.
    if (!openPanel.style.maxHeight) {
      vi.advanceTimersByTime(50);
      await nextTick();
    }
    if (!openPanel.style.maxHeight) {
      throw new Error(
        "the real show emission never drove the panel fit (onShow wiring regression)",
      );
    }

    // below = 800 - 200 - 8 = 592; bottom clamp = 800 - 400 - 8 = 392
    expect(openPanel.style.maxHeight).toBe("592px");
    expect(openPanel.style.top).toBe("392px");

    const minuteUp = document.querySelector<HTMLButtonElement>(
      ".p-datepicker-minute-picker .p-datepicker-increment-button",
    );
    if (!minuteUp) {
      throw new Error("picker did not render the minute increment button");
    }

    // Press and hold the minute increment button. Between mousedown and
    // mouseup the viewport shrinks and the deferred fit passes drain: the
    // panel must hold its position while the pointer is down, and the
    // mouseup must still land on the same button to commit the model.
    minuteUp.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
    openPanel.dispatchEvent(new Event("pointerdown", { bubbles: true }));

    vi.stubGlobal("innerHeight", 560);
    vi.advanceTimersByTime(350);
    expect(openPanel.style.maxHeight).toBe("592px");
    expect(openPanel.style.top).toBe("392px");
    expect(values).toEqual([]);

    minuteUp.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 }),
    );
    expect(values).toEqual([new Date(2026, 0, 14, 10, 31)]);

    window.dispatchEvent(new Event("pointerup"));
    vi.advanceTimersByTime(50);

    const cancel = document.querySelector<HTMLElement>(
      '[data-testid="date-picker-cancel"]',
    );
    if (!cancel) {
      throw new Error("picker did not render the cancel button");
    }
    cancel.dispatchEvent(new Event("click", { bubbles: true }));
    await nextTick();
    await nextTick();
    vi.advanceTimersByTime(50);
    await nextTick();

    // The cancel composable reverts to the snapshot captured on show, and the
    // hide-time dismissal already ran while the leaving panel was connected.
    expect(values.at(-1)).toEqual(START_TIME);
    expect(openPanel.isConnected).toBe(false);

    wrapper.unmount();
  });
});
