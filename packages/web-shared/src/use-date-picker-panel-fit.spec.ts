// @vitest-environment jsdom
import { mount, type VueWrapper } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest"
import { defineComponent, ref } from "vue";
import type { ComponentPublicInstance, Ref } from "vue";

import { PANEL_FIT_BUTTONBAR_CLASS, PANEL_OVERFLOW_STYLE } from "./date-picker-panel-fit";
import * as panelFitModule from "./date-picker-panel-fit";
import { useDatePickerPanelFit } from "./use-date-picker-panel-fit";

const THEME_DATE_PICKER_PT = {
  panel: { class: "theme-panel" },
  buttonbar: { class: "theme-buttonbar" },
};

// Call-through spies: the real leaf runs (listeners, style writes, deferred
// passes) while the delegation assertions still observe each call.
const fitDatePickerPanelToViewport = vi.spyOn(
  panelFitModule,
  "fitDatePickerPanelToViewport",
);
const dismissDatePickerPanelFit = vi.spyOn(
  panelFitModule,
  "dismissDatePickerPanelFit",
);

beforeEach(() => {
  fitDatePickerPanelToViewport.mockClear();
  dismissDatePickerPanelFit.mockClear();
});

interface PickerFixture {
  instance: ComponentPublicInstance;
  panel: HTMLDivElement;
  input: HTMLInputElement;
}

// A picker whose `@show`/`@hide` handlers can run against the real leaf:
// `overlay` is the panel the leaf reads and styles, `$el` anchors the input.
// The anchor input gets no stubbed rect unless a test provides one, so the
// fit returns early on its guard and schedules nothing.
function createPickerInstance(): PickerFixture {
  const panel = document.createElement("div");
  const input = document.createElement("input");
  const anchor = document.createElement("div");
  anchor.appendChild(input);
  return {
    instance: { overlay: panel, $el: anchor } as unknown as ComponentPublicInstance,
    panel,
    input,
  };
}

function stubRect(top: number, bottom: number, width: number): DOMRect {
  return {
    top,
    bottom,
    left: 0,
    right: width,
    x: 0,
    y: top,
    width,
    height: bottom - top,
    toJSON: () => undefined,
  } as DOMRect;
}

// `onBeforeUnmount` inside the composable needs a component context, so the
// composable runs through a host component with the ref passed in.
function mountPanelFit(
  datePickerRef: Ref<ComponentPublicInstance | null>,
): VueWrapper {
  const PanelFitHost = defineComponent({
    setup(_, { expose }) {
      expose({
        panelFit: useDatePickerPanelFit(datePickerRef, THEME_DATE_PICKER_PT),
      });
      return () => null;
    },
  });
  return mount(PanelFitHost);
}

function panelFitOf(
  wrapper: VueWrapper,
): ReturnType<typeof useDatePickerPanelFit> {
  return (wrapper.vm as unknown as {
    panelFit: ReturnType<typeof useDatePickerPanelFit>;
  }).panelFit;
}

describe("panelFitPt", () => {
  it("merges the theme panel and buttonbar sections with the viewport cap", () => {
    const panelFit = panelFitOf(
      mountPanelFit(ref<ComponentPublicInstance | null>(null)),
    );

    expect(panelFit.panelFitPt.panel).toEqual({
      class: "theme-panel",
      style: PANEL_OVERFLOW_STYLE,
    });
    expect(panelFit.panelFitPt.buttonbar).toEqual({
      class: `theme-buttonbar ${PANEL_FIT_BUTTONBAR_CLASS}`,
    });
  });
});

describe("handleShow", () => {
  it("fits the picker panel with the ref's instance", () => {
    const { instance } = createPickerInstance();
    const panelFit = panelFitOf(
      mountPanelFit(ref<ComponentPublicInstance | null>(instance)),
    );

    panelFit.handleShow();

    // The unmount dismissal only fires once the host goes away; this test
    // leaves the host mounted, so the hide side stays untouched.
    expect(fitDatePickerPanelToViewport).toHaveBeenCalledExactlyOnceWith(
      instance,
    );
    expect(dismissDatePickerPanelFit).not.toHaveBeenCalled();
  });

  it("reads the ref value at call time, not at setup", () => {
    const { instance } = createPickerInstance();
    const datePickerRef = ref<ComponentPublicInstance | null>(null);
    const panelFit = panelFitOf(mountPanelFit(datePickerRef));

    expect(fitDatePickerPanelToViewport).not.toHaveBeenCalled();

    datePickerRef.value = instance;
    panelFit.handleShow();

    expect(fitDatePickerPanelToViewport).toHaveBeenCalledExactlyOnceWith(
      instance,
    );
  });

  it("caps the panel through the real fit and dismisses it on hide", () => {
    const { instance, panel, input } = createPickerInstance();
    const anchor = parentOf(input);
    document.body.append(panel, anchor);
    const inputRect = stubRect(100, 400, 300);
    const panelRect = stubRect(380, 700, 300);
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(inputRect);
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(panelRect);

    const panelFit = panelFitOf(
      mountPanelFit(ref<ComponentPublicInstance | null>(instance)),
    );

    panelFit.handleShow();

    expect(panel.style.maxHeight).toMatch(/^\d+px$/);
    expect(panel.style.maxWidth).toMatch(/^\d+px$/);
    expect(panel.style.top).toBe("");

    panelFit.handleHide();

    expect(dismissDatePickerPanelFit).toHaveBeenCalledExactlyOnceWith(
      instance,
    );
    // The dismissal releases the overlay's listeners without clearing the
    // applied cap, which stays in place for the panel until the next fit.
    expect(panel.style.maxHeight).toMatch(/^\d+px$/);
    cleanupBody(panel, anchor);
  });
});

describe("handleHide", () => {
  it("dismisses the picker panel with the ref's instance", () => {
    const { instance } = createPickerInstance();
    const panelFit = panelFitOf(
      mountPanelFit(ref<ComponentPublicInstance | null>(instance)),
    );

    panelFit.handleHide();

    expect(dismissDatePickerPanelFit).toHaveBeenCalledExactlyOnceWith(
      instance,
    );
    expect(fitDatePickerPanelToViewport).not.toHaveBeenCalled();
  });
});

describe("unmount", () => {
  it("dismisses the fit state when the host component unmounts", () => {
    const { instance } = createPickerInstance();
    const wrapper = mountPanelFit(ref<ComponentPublicInstance | null>(instance));

    wrapper.unmount();

    expect(dismissDatePickerPanelFit).toHaveBeenCalledExactlyOnceWith(
      instance,
    );
    expect(fitDatePickerPanelToViewport).not.toHaveBeenCalled();
  });

  it("does not throw while the ref has no picker instance", () => {
    const wrapper = mountPanelFit(ref<ComponentPublicInstance | null>(null));
    const panelFit = panelFitOf(wrapper);

    expect(() => {
      panelFit.handleShow();
      panelFit.handleHide();
      wrapper.unmount();
    }).not.toThrow();
  });
});

function parentOf(input: HTMLInputElement): HTMLElement {
  return input.parentElement!;
}

function cleanupBody(...nodes: HTMLElement[]): void {
  for (const node of nodes) {
    node.remove();
  }
}
