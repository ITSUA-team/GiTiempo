import {
  afterEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import type { ComponentPublicInstance } from "vue";

import {
  datePickerPanelFitPt,
  dismissDatePickerPanelFit,
  fitDatePickerPanelToViewport,
  PANEL_FIT_BUTTONBAR_CLASS,
  PANEL_OVERFLOW_STYLE,
} from "./date-picker-panel-fit";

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

function createFixture(): {
  anchor: HTMLElement;
  input: HTMLElement;
  instance: ComponentPublicInstance;
  panel: HTMLElement;
} {
  const panel = document.createElement("div");
  const anchor = document.createElement("div");
  const input = document.createElement("input");
  anchor.appendChild(input);
  const instance = {
    $el: anchor,
    overlay: panel,
  } as unknown as ComponentPublicInstance;
  return { anchor, input, instance, panel };
}

function place(element: HTMLElement, rect: DOMRect): MockInstance {
  return vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect);
}

const ANCHOR_RECT = makeRect({
  top: 100,
  bottom: 200,
  height: 100,
  width: 375,
  right: 375,
});
const PANEL_RECT_ABOVE_VIEWPORT = makeRect({
  top: -40,
  bottom: 560,
  height: 600,
  width: 375,
});
const PANEL_RECT_BELOW_VIEWPORT = makeRect({
  top: 500,
  bottom: 900,
  height: 400,
  width: 375,
});

type FittedPanelFixture = {
  input: HTMLElement;
  instance: ComponentPublicInstance;
  panel: HTMLElement;
};

type FittedPanelOptions = {
  anchorRect?: DOMRect;
  panelRect: DOMRect;
  viewportHeight?: number;
  viewportWidth?: number;
  scrollY?: number;
};

// Stubs the viewport and mock-places the picker fixture's anchor and panel.
function fittedPanelFixture(options: FittedPanelOptions): FittedPanelFixture {
  const {
    anchorRect = ANCHOR_RECT,
    panelRect,
    scrollY,
    viewportHeight = 800,
    viewportWidth,
  } = options;
  vi.stubGlobal("innerHeight", viewportHeight);
  if (viewportWidth !== undefined) {
    vi.stubGlobal("innerWidth", viewportWidth);
  }
  if (scrollY !== undefined) {
    vi.stubGlobal("scrollY", scrollY);
  }
  const { instance, input, panel } = createFixture();
  place(input, anchorRect);
  place(panel, panelRect);
  return { instance, input, panel };
}

// Recurring passes and viewport listeners bind only for a panel already in
// the document, so the timed tests open the fixture connected.
function openFittedPanel(options: FittedPanelOptions): FittedPanelFixture {
  const fixture = fittedPanelFixture(options);
  document.body.appendChild(fixture.panel);
  return fixture;
}

// clearTimeout and cancelAnimationFrame must be fake too, or the teardown
// would cancel ids the real clearTimeout never registered.
function withFakePanelFitTimers(test: () => void): void {
  vi.useFakeTimers({
    toFake: [
      "requestAnimationFrame",
      "setTimeout",
      "clearTimeout",
      "cancelAnimationFrame",
    ],
  });
  try {
    test();
  } finally {
    document.body.innerHTML = "";
    vi.useRealTimers();
  }
}

// Runs past the last deferred pass the fit schedules on open, so only
// explicit new geometry drives further passes.
function drainDeferredPasses(): void {
  vi.advanceTimersByTime(350);
  vi.runOnlyPendingTimers();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // A resize after cleanup lets any leaked panel-fit listeners self-remove
  // against the (now disconnected) panels their fixtures hold.
  window.dispatchEvent(new Event("resize"));
});

describe("date-picker-panel-fit", () => {
  it("caps the fallback panel style to the viewport size and scrollable overflow", () => {
    expect(PANEL_OVERFLOW_STYLE).toEqual({
      maxHeight: "calc(100dvh - 2rem)",
      maxWidth: "calc(100dvw - 2rem)",
      overflowY: "auto",
    });
  });

  it("exports the sticky button-bar class that pins Confirm/Cancel above the scroll fold", () => {
    expect(PANEL_FIT_BUTTONBAR_CLASS).toContain("sticky");
    expect(PANEL_FIT_BUTTONBAR_CLASS).toContain("bottom-0");
    expect(PANEL_FIT_BUTTONBAR_CLASS).toContain("z-10");
    expect(PANEL_FIT_BUTTONBAR_CLASS).toContain("bg-surface-primary");
  });

  it("rebuilds the theme panel and buttonbar sections with the cap and sticky bar", () => {
    expect(
      datePickerPanelFitPt({
        panel: { class: "border-divider bg-surface-primary rounded-md" },
        buttonbar: { class: "border-divider border-t pt-3" },
      }),
    ).toEqual({
      panel: {
        class: "border-divider bg-surface-primary rounded-md",
        style: PANEL_OVERFLOW_STYLE,
      },
      buttonbar: {
        class: `border-divider border-t pt-3 ${PANEL_FIT_BUTTONBAR_CLASS}`,
      },
    });
  });

  it("does nothing without a real panel, anchor, or input", () => {
    expect(() => fitDatePickerPanelToViewport(null)).not.toThrow();

    const { anchor, panel } = createFixture();
    fitDatePickerPanelToViewport({
      $el: anchor,
      overlay: "not-an-element",
    } as unknown as ComponentPublicInstance);
    expect(panel.style.maxHeight).toBe("");

    const bareAnchor = document.createElement("div");
    const panelForBareAnchor = document.createElement("div");
    fitDatePickerPanelToViewport({
      $el: bareAnchor,
      overlay: panelForBareAnchor,
    } as unknown as ComponentPublicInstance);
    expect(panelForBareAnchor.style.maxHeight).toBe("");
  });

  it("skips the cap when the layout engine reports zeroed rects (jsdom)", () => {
    const { instance, panel } = fittedPanelFixture({
      anchorRect: makeRect(),
      panelRect: makeRect(),
    });

    fitDatePickerPanelToViewport(instance);

    expect(panel.style.maxHeight).toBe("");
    expect(panel.style.maxWidth).toBe("");
    expect(panel.style.top).toBe("");
  });

  it("caps the panel to the larger of the spaces above and below the input", () => {
    const { instance, panel } = fittedPanelFixture({
      panelRect: makeRect({ top: 20, bottom: 620, height: 600, width: 375 }),
    });

    fitDatePickerPanelToViewport(instance);

    // above = 100 - 8 = 92, below = 800 - 200 - 8 = 592
    expect(panel.style.maxHeight).toBe("592px");
    expect(panel.style.top).toBe("");
  });

  it("clamps a panel that starts above the viewport down below the gutter", () => {
    const { instance, panel } = fittedPanelFixture({
      panelRect: PANEL_RECT_ABOVE_VIEWPORT,
    });

    fitDatePickerPanelToViewport(instance);

    expect(panel.style.maxHeight).toBe("592px");
    expect(panel.style.top).toBe("8px");
  });

  it("pulls a bottom-hanging panel back into the viewport", () => {
    const { instance, panel } = fittedPanelFixture({
      panelRect: makeRect({ top: 900, bottom: 1200, height: 300, width: 375 }),
    });

    fitDatePickerPanelToViewport(instance);

    // 800 - 300 - 8 = 492 keeps the whole panel on screen
    expect(panel.style.maxHeight).toBe("592px");
    expect(panel.style.top).toBe("492px");
  });

  it("never pulls a viewport-taller panel above the gutter", () => {
    const { instance, panel } = fittedPanelFixture({
      anchorRect: makeRect({ top: 790, bottom: 800, height: 10, width: 375, right: 375 }),
      panelRect: makeRect({ top: 100, bottom: 1090, height: 990, width: 375 }),
    });

    fitDatePickerPanelToViewport(instance);

    expect(panel.style.maxHeight).toBe("782px");
    // 800 - 990 - 8 is negative: scrolling inside the capped panel is the
    // only reachable state, clamping would hide the input entirely.
    expect(panel.style.top).toBe("");
  });

  it("leaves the cap out when neither space around the input is positive", () => {
    const { instance, panel } = fittedPanelFixture({
      anchorRect: makeRect({ top: 0, bottom: 800, height: 800, width: 375, right: 375 }),
      panelRect: makeRect({ top: 20, bottom: 1400, height: 1380, width: 375 }),
      viewportWidth: 375,
    });

    fitDatePickerPanelToViewport(instance);

    expect(panel.style.maxHeight).toBe("");
    // The width cap is unconditional: even without a usable height cap the
    // panel never outgrows the viewport sideways.
    expect(panel.style.maxWidth).toBe("359px");
    expect(panel.style.top).toBe("");
  });

  it("re-caps maxWidth when only the viewport width changes between passes", () => {
    withFakePanelFitTimers(() => {
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_ABOVE_VIEWPORT,
        viewportWidth: 375,
      });

      fitDatePickerPanelToViewport(instance);
      expect(panel.style.maxWidth).toBe("359px");
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");

      drainDeferredPasses();

      // A width-only viewport change (browser sidebar, window width drag)
      // must rewrite the stale px cap while the vertical geometry stands
      // still.
      vi.stubGlobal("innerWidth", 320);
      window.dispatchEvent(new Event("resize"));
      vi.advanceTimersByTime(50);

      expect(panel.style.maxWidth).toBe("304px");
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");
    });
  });

  it("re-applies the fit from live viewport geometry after the overlay settles", () => {
    withFakePanelFitTimers(() => {
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_ABOVE_VIEWPORT,
      });

      fitDatePickerPanelToViewport(instance);
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");

      // The overlay settles after the first fit: focus scroll-into-view moves
      // the page and a portrait-to-landscape-style rotation shrinks the
      // viewport, so a re-fit must recompute from the changed live geometry
      // instead of replaying the first pass's strings.
      vi.advanceTimersByTime(150);

      place(
        panel,
        makeRect({ top: 500, bottom: 1100, height: 600, width: 375 }),
      );
      vi.stubGlobal("innerHeight", 700);
      vi.stubGlobal("scrollY", 120);

      vi.advanceTimersByTime(200);
      vi.runOnlyPendingTimers();

      // below = 700 - 200 - 8 = 492; top clamped to 120 + 700 - 600 - 8 = 212
      expect(panel.style.maxHeight).toBe("492px");
      expect(panel.style.top).toBe("212px");
    });
  });

  it("clamps in document coordinates while the page is scrolled", () => {
    const { instance, panel } = fittedPanelFixture({
      panelRect: PANEL_RECT_ABOVE_VIEWPORT,
      scrollY: 120,
    });

    fitDatePickerPanelToViewport(instance);
    // A panel starting above the viewport lands at scrollY + gutter.
    expect(panel.style.top).toBe("128px");

    place(
      panel,
      makeRect({ top: 900, bottom: 1200, height: 300, width: 375 }),
    );
    fitDatePickerPanelToViewport(instance);
    // A bottom-hanging panel is pulled back above the scrolled viewport edge.
    expect(panel.style.top).toBe("612px");
  });

  it("skips deferred re-fits once the panel is no longer connected", () => {
    withFakePanelFitTimers(() => {
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_ABOVE_VIEWPORT,
      });

      fitDatePickerPanelToViewport(instance);
      expect(panel.style.top).toBe("8px");

      // A still-connected panel would be re-clamped to 492px by the deferred
      // passes; the guard must leave the detached overlay untouched.
      panel.remove();
      place(
        panel,
        makeRect({ top: 900, bottom: 1200, height: 300, width: 375 }),
      );
      vi.advanceTimersByTime(350);
      vi.runOnlyPendingTimers();

      expect(panel.style.top).toBe("8px");
    });
  });

  it("keeps re-fitting on window resize while the panel is connected without rebinding listeners", () => {
    withFakePanelFitTimers(() => {
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_ABOVE_VIEWPORT,
      });
      const addSpy = vi.spyOn(window, "addEventListener");

      fitDatePickerPanelToViewport(instance);
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");
      const bindingsAtFirstFit = addSpy.mock.calls.length;

      drainDeferredPasses();
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");

      // A repeated fit for the same open panel must not rebind listeners.
      fitDatePickerPanelToViewport(instance);
      expect(addSpy.mock.calls.length).toBe(bindingsAtFirstFit);

      // Rotation-style viewport change: the live re-fit caps to the new
      // smaller viewport.
      vi.stubGlobal("innerHeight", 500);
      window.dispatchEvent(new Event("resize"));
      vi.advanceTimersByTime(50);

      // below = 500 - 200 - 8 = 292, top re-clamped to the same gutter
      expect(panel.style.maxHeight).toBe("292px");
      expect(panel.style.top).toBe("8px");
    });
  });

  it("does not write styles on resize after the panel disconnects and unbinds the listeners", () => {
    withFakePanelFitTimers(() => {
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_ABOVE_VIEWPORT,
      });
      const removeSpy = vi.spyOn(window, "removeEventListener");

      fitDatePickerPanelToViewport(instance);
      drainDeferredPasses();
      // Every deferred pass was an up-to-date no-op, so no teardown has run.
      expect(removeSpy).not.toHaveBeenCalled();
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");

      panel.remove();
      window.dispatchEvent(new Event("resize"));
      // The scheduled coalesced pass is what runs the teardown one frame
      // after the event.
      vi.advanceTimersByTime(50);

      expect(removeSpy).toHaveBeenCalledWith("resize", expect.any(Function));
      expect(removeSpy).toHaveBeenCalledWith(
        "orientationchange",
        expect.any(Function),
      );

      // A later resize stays inert: the last applied fit is untouched and the
      // listeners are already gone.
      window.dispatchEvent(new Event("resize"));
      vi.advanceTimersByTime(50);
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");
    });
  });

  it("coalesces a burst of resize and orientationchange events into one refit pass", () => {
    withFakePanelFitTimers(() => {
      const { instance, input, panel } = openFittedPanel({
        panelRect: PANEL_RECT_ABOVE_VIEWPORT,
      });
      const inputReads = place(input, ANCHOR_RECT);
      const panelReads = place(panel, PANEL_RECT_ABOVE_VIEWPORT);

      fitDatePickerPanelToViewport(instance);
      drainDeferredPasses();
      expect(panel.style.maxHeight).toBe("592px");
      const readsPerPass =
        inputReads.mock.calls.length + panelReads.mock.calls.length;

      vi.stubGlobal("innerHeight", 500);
      window.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("orientationchange"));
      window.dispatchEvent(new Event("resize"));

      // The burst lands inside one frame: nothing is re-fit synchronously
      // with the events.
      expect(panel.style.maxHeight).toBe("592px");

      vi.advanceTimersByTime(50);

      // below = 500 - 200 - 8 = 292, top re-clamped to the same gutter. Four
      // viewport events cost exactly one pass, one rect read per element.
      expect(panel.style.maxHeight).toBe("292px");
      expect(panel.style.top).toBe("8px");
      expect(inputReads.mock.calls.length + panelReads.mock.calls.length).toBe(
        readsPerPass + 2,
      );
    });
  });

  it("skips style writes while a pointer interaction is active on the panel and refits after release", () => {
    withFakePanelFitTimers(() => {
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_BELOW_VIEWPORT,
      });

      fitDatePickerPanelToViewport(instance);
      // below = 800 - 200 - 8 = 592; bottom clamp = 800 - 400 - 8 = 392
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("392px");

      // A held time spinner button starts a gesture on the panel: the panel
      // must not move while the finger is down, or PrimeVue commits the model
      // from the mouseup that lands on the shifted element.
      panel.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      vi.stubGlobal("innerHeight", 560);
      drainDeferredPasses();
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("392px");

      window.dispatchEvent(new Event("pointerup"));
      vi.advanceTimersByTime(50);
      // below = 560 - 200 - 8 = 352; clamp = 560 - 400 - 8 = 152
      expect(panel.style.maxHeight).toBe("352px");
      expect(panel.style.top).toBe("152px");
    });
  });

  it("does not record the suppressed pass into the fit signature so the pending move is not lost", () => {
    withFakePanelFitTimers(() => {
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_BELOW_VIEWPORT,
      });

      fitDatePickerPanelToViewport(instance);
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("392px");

      panel.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      vi.stubGlobal("innerHeight", 700);
      drainDeferredPasses();
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("392px");

      // The release pass sees the changed viewport through the un-recorded
      // signature, even though the panel style strings went untouched during
      // the suppression.
      window.dispatchEvent(new Event("pointerup"));
      vi.advanceTimersByTime(50);
      // below = 700 - 200 - 8 = 492; clamp = 700 - 400 - 8 = 292
      expect(panel.style.maxHeight).toBe("492px");
      expect(panel.style.top).toBe("292px");
    });
  });

  it("holds the fit through a two-pointer gesture and releases it on the last pointercancel", () => {
    withFakePanelFitTimers(() => {
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_BELOW_VIEWPORT,
      });

      fitDatePickerPanelToViewport(instance);
      // below = 800 - 200 - 8 = 592; bottom clamp = 800 - 400 - 8 = 392
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("392px");

      // A pinch: the second finger keeps the panel frozen past the first
      // finger's release, and the final release rides the pointercancel arm.
      panel.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      panel.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      vi.stubGlobal("innerHeight", 560);

      window.dispatchEvent(new Event("pointerup"));
      vi.advanceTimersByTime(50);
      // One finger is still on the panel: no re-fit may run yet.
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("392px");

      window.dispatchEvent(new Event("pointercancel"));
      vi.advanceTimersByTime(50);
      // below = 560 - 200 - 8 = 352; clamp = 560 - 400 - 8 = 152
      expect(panel.style.maxHeight).toBe("352px");
      expect(panel.style.top).toBe("152px");
    });
  });

  it("falls back to mouse events when PointerEvent is unavailable and still defers the release refit", () => {
    withFakePanelFitTimers(() => {
      // jsdom defines PointerEvent, so every regular test rides the pointer
      // branch; stubbing it away exercises the legacy-browser binding.
      vi.stubGlobal("PointerEvent", undefined);
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_BELOW_VIEWPORT,
      });

      fitDatePickerPanelToViewport(instance);
      // below = 800 - 200 - 8 = 592; bottom clamp = 800 - 400 - 8 = 392
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("392px");

      panel.dispatchEvent(new Event("mousedown", { bubbles: true }));
      vi.stubGlobal("innerHeight", 560);
      drainDeferredPasses();
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("392px");

      window.dispatchEvent(new Event("mouseup"));
      vi.advanceTimersByTime(50);
      // below = 560 - 200 - 8 = 352; clamp = 560 - 400 - 8 = 152
      expect(panel.style.maxHeight).toBe("352px");
      expect(panel.style.top).toBe("152px");
    });
  });

  it("dismisses immediately on picker close without waiting for a viewport event", () => {
    withFakePanelFitTimers(() => {
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_ABOVE_VIEWPORT,
      });
      const removeSpy = vi.spyOn(window, "removeEventListener");

      fitDatePickerPanelToViewport(instance);
      expect(panel.style.top).toBe("8px");

      dismissDatePickerPanelFit(instance);
      expect(removeSpy).toHaveBeenCalledWith("resize", expect.any(Function));
      expect(removeSpy).toHaveBeenCalledWith(
        "orientationchange",
        expect.any(Function),
      );
      expect(removeSpy).toHaveBeenCalledWith("pointerup", expect.any(Function));
      expect(removeSpy).toHaveBeenCalledWith(
        "pointercancel",
        expect.any(Function),
      );

      // Pending passes were cancelled: a later geometry change with timers
      // drained and a resize dispatched writes nothing anymore.
      place(
        panel,
        makeRect({ top: 900, bottom: 1200, height: 300, width: 375 }),
      );
      vi.stubGlobal("innerHeight", 500);
      drainDeferredPasses();
      window.dispatchEvent(new Event("resize"));
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");

      drainDeferredPasses();
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");
    });
  });

  it("is a no-op without an instance, without an overlay, or without a registered disposer", () => {
    expect(() => dismissDatePickerPanelFit(null)).not.toThrow();

    const { panel } = createFixture();
    expect(() =>
      dismissDatePickerPanelFit({
        overlay: "not-an-element",
      } as unknown as ComponentPublicInstance),
    ).not.toThrow();

    // A panel that never opened has no disposer registered.
    expect(() =>
      dismissDatePickerPanelFit({ overlay: panel } as unknown as ComponentPublicInstance),
    ).not.toThrow();
    expect(panel.style.maxHeight).toBe("");
  });

  it("opening five panels and dismissing each leaves zero window listeners", () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    for (let cycle = 0; cycle < 5; cycle += 1) {
      const { instance, panel } = openFittedPanel({
        panelRect: PANEL_RECT_ABOVE_VIEWPORT,
      });

      const bindingsBefore = addSpy.mock.calls.length;
      fitDatePickerPanelToViewport(instance);
      expect(addSpy.mock.calls.length).toBeGreaterThan(bindingsBefore);
      // The repeated fit call for the open panel must not rebind anything.
      fitDatePickerPanelToViewport(instance);
      expect(addSpy.mock.calls.length).toBe(bindingsBefore + 4);

      dismissDatePickerPanelFit(instance);
      panel.remove();
      expect(removeSpy.mock.calls.length).toBe(addSpy.mock.calls.length);
    }

    expect(addSpy.mock.calls.length).toBeGreaterThan(0);
    expect(removeSpy.mock.calls.length).toBe(addSpy.mock.calls.length);
  });

  it("re-fits when only the panel rect changes between passes (panel-only size change)", () => {
    withFakePanelFitTimers(() => {
      // The scale 0.93 of the enter transition measures 558px for a 600px
      // panel.
      const { instance, panel } = openFittedPanel({
        panelRect: makeRect({ top: 500, bottom: 1058, height: 558, width: 375 }),
      });

      fitDatePickerPanelToViewport(instance);
      // below = 592; clamp = 800 - 558 - 8 = 234
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("234px");

      // The animation ends and the panel reaches its true 600px height while
      // anchor, viewport, and scroll are unchanged: only the panel rect moved
      // in the signature, and the final pass must re-clamp from it.
      place(
        panel,
        makeRect({ top: 500, bottom: 1100, height: 600, width: 375 }),
      );
      drainDeferredPasses();

      // clamp = 800 - 600 - 8 = 192
      expect(panel.style.top).toBe("192px");
    });
  });

  it("bounds the fitted height to the viewport when the anchor sits off-screen after rotation", () => {
    const { instance, panel } = fittedPanelFixture({
      anchorRect: makeRect({ top: -500, bottom: -450, height: 50, width: 375, right: 375 }),
      panelRect: makeRect({ top: 20, bottom: 200, height: 180, width: 375 }),
      viewportHeight: 375,
    });

    fitDatePickerPanelToViewport(instance);

    // above = -508, below = 817, viewport cap = 359: the larger space must
    // not fit a 817px panel into a 375px viewport.
    expect(panel.style.maxHeight).toBe("359px");
  });

  it("caps the panel width to the viewport gutters", () => {
    const { instance, panel } = fittedPanelFixture({
      panelRect: makeRect({ top: 20, bottom: 620, height: 600, width: 500 }),
      viewportWidth: 375,
    });

    fitDatePickerPanelToViewport(instance);

    expect(panel.style.maxWidth).toBe("359px");
  });

  it("compensates the flipped-panel negative anchor margin when clamping the top", () => {
    vi.stubGlobal("innerHeight", 800);
    vi.stubGlobal("scrollY", 0);
    const computedStyle = vi.spyOn(window, "getComputedStyle");
    const negativeMargin = {
      marginTop: "-2px",
    } as unknown as CSSStyleDeclaration;
    computedStyle.mockReturnValue(negativeMargin);

    const aboveAnchor = fittedPanelFixture({ panelRect: PANEL_RECT_ABOVE_VIEWPORT, scrollY: 0 });

    fitDatePickerPanelToViewport(aboveAnchor.instance);

    // With margin-top -2px the visual top sits 2px above the style top, so
    // the style write needs 2px more than the gutter: 0 + 8 + 2.
    expect(aboveAnchor.panel.style.top).toBe("10px");
    expect(aboveAnchor.panel.style.maxHeight).toBe("592px");

    const bottomHanging = fittedPanelFixture({
      panelRect: makeRect({ top: 900, bottom: 1200, height: 300, width: 375 }),
      scrollY: 0,
    });

    fitDatePickerPanelToViewport(bottomHanging.instance);

    // The clamp pulls the visual bottom edge inside the viewport, not the
    // style top: 0 + 800 - 300 - 8 + 2.
    expect(bottomHanging.panel.style.top).toBe("494px");
  });
});
