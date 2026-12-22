import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComponentPublicInstance } from "vue";

import {
  datePickerPanelFitPt,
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

function place(element: HTMLElement, rect: DOMRect): void {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // A resize after cleanup lets any leaked panel-fit listeners self-remove
  // against the (now disconnected) panels their fixtures hold.
  window.dispatchEvent(new Event("resize"));
});

describe("date-picker-panel-fit", () => {
  it("caps the fallback panel style to the viewport height and scrollable overflow", () => {
    expect(PANEL_OVERFLOW_STYLE).toEqual({
      maxHeight: "calc(100dvh - 2rem)",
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
    vi.stubGlobal("innerHeight", 800);
    const { instance, input, panel } = createFixture();
    place(input, makeRect());

    fitDatePickerPanelToViewport(instance);

    expect(panel.style.maxHeight).toBe("");
    expect(panel.style.top).toBe("");
  });

  it("caps the panel to the larger of the spaces above and below the input", () => {
    vi.stubGlobal("innerHeight", 800);
    const { instance, input, panel } = createFixture();
    place(
      input,
      makeRect({ top: 100, bottom: 200, height: 100, width: 375, right: 375 }),
    );
    place(
      panel,
      makeRect({ top: 20, bottom: 620, height: 600, width: 375 }),
    );

    fitDatePickerPanelToViewport(instance);

    // above = 100 - 8 = 92, below = 800 - 200 - 8 = 592
    expect(panel.style.maxHeight).toBe("592px");
    expect(panel.style.top).toBe("");
  });

  it("clamps a panel that starts above the viewport down below the gutter", () => {
    vi.stubGlobal("innerHeight", 800);
    const { instance, input, panel } = createFixture();
    place(
      input,
      makeRect({ top: 100, bottom: 200, height: 100, width: 375, right: 375 }),
    );
    place(
      panel,
      makeRect({ top: -40, bottom: 560, height: 600, width: 375 }),
    );

    fitDatePickerPanelToViewport(instance);

    expect(panel.style.maxHeight).toBe("592px");
    expect(panel.style.top).toBe("8px");
  });

  it("pulls a bottom-hanging panel back into the viewport", () => {
    vi.stubGlobal("innerHeight", 800);
    const { instance, input, panel } = createFixture();
    place(
      input,
      makeRect({ top: 100, bottom: 200, height: 100, width: 375, right: 375 }),
    );
    place(
      panel,
      makeRect({ top: 900, bottom: 1200, height: 300, width: 375 }),
    );

    fitDatePickerPanelToViewport(instance);

    // 800 - 300 - 8 = 492 keeps the whole panel on screen
    expect(panel.style.maxHeight).toBe("592px");
    expect(panel.style.top).toBe("492px");
  });

  it("never pulls a viewport-taller panel above the gutter", () => {
    vi.stubGlobal("innerHeight", 800);
    const { instance, input, panel } = createFixture();
    place(
      input,
      makeRect({ top: 790, bottom: 800, height: 10, width: 375, right: 375 }),
    );
    place(
      panel,
      makeRect({ top: 100, bottom: 1090, height: 990, width: 375 }),
    );

    fitDatePickerPanelToViewport(instance);

    expect(panel.style.maxHeight).toBe("782px");
    // 800 - 990 - 8 is negative: scrolling inside the capped panel is the
    // only reachable state, clamping would hide the input entirely.
    expect(panel.style.top).toBe("");
  });

  it("leaves the cap out when neither space around the input is positive", () => {
    vi.stubGlobal("innerHeight", 800);
    const { instance, input, panel } = createFixture();
    // Non-zeroed but viewport-filling input: no meaningful cap exists.
    place(
      input,
      makeRect({ top: 0, bottom: 800, height: 800, width: 375, right: 375 }),
    );
    place(
      panel,
      makeRect({ top: 20, bottom: 1400, height: 1380, width: 375 }),
    );

    fitDatePickerPanelToViewport(instance);

    expect(panel.style.maxHeight).toBe("");
    expect(panel.style.top).toBe("");
  });

  it("re-applies the fit from live viewport geometry after the overlay settles", () => {
    vi.stubGlobal("innerHeight", 800);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "setTimeout"] });
    try {
      const { instance, input, panel } = createFixture();
      document.body.appendChild(panel);
      place(
        input,
        makeRect({ top: 100, bottom: 200, height: 100, width: 375, right: 375 }),
      );
      place(
        panel,
        makeRect({ top: -40, bottom: 560, height: 600, width: 375 }),
      );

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
    } finally {
      document.body.innerHTML = "";
      vi.useRealTimers();
    }
  });

  it("clamps in document coordinates while the page is scrolled", () => {
    vi.stubGlobal("innerHeight", 800);
    vi.stubGlobal("scrollY", 120);
    const { instance, input, panel } = createFixture();
    place(
      input,
      makeRect({ top: 100, bottom: 200, height: 100, width: 375, right: 375 }),
    );
    place(
      panel,
      makeRect({ top: -40, bottom: 560, height: 600, width: 375 }),
    );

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
    vi.stubGlobal("innerHeight", 800);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "setTimeout"] });
    try {
      const { instance, input, panel } = createFixture();
      document.body.appendChild(panel);
      place(
        input,
        makeRect({ top: 100, bottom: 200, height: 100, width: 375, right: 375 }),
      );
      place(
        panel,
        makeRect({ top: -40, bottom: 560, height: 600, width: 375 }),
      );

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
    } finally {
      document.body.innerHTML = "";
      vi.useRealTimers();
    }
  });

  it("keeps re-fitting on window resize while the panel is connected without rebinding listeners", () => {
    vi.stubGlobal("innerHeight", 800);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "setTimeout"] });
    try {
      const { instance, input, panel } = createFixture();
      document.body.appendChild(panel);
      place(
        input,
        makeRect({ top: 100, bottom: 200, height: 100, width: 375, right: 375 }),
      );
      place(
        panel,
        makeRect({ top: -40, bottom: 560, height: 600, width: 375 }),
      );
      const addSpy = vi.spyOn(window, "addEventListener");

      fitDatePickerPanelToViewport(instance);
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");
      const bindingsAtFirstFit = addSpy.mock.calls.length;

      vi.advanceTimersByTime(350);
      vi.runOnlyPendingTimers();
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");

      // A repeated fit for the same open panel must not rebind listeners.
      fitDatePickerPanelToViewport(instance);
      expect(addSpy.mock.calls.length).toBe(bindingsAtFirstFit);

      // Rotation-style viewport change: the live re-fit caps to the new
      // smaller viewport.
      vi.stubGlobal("innerHeight", 500);
      window.dispatchEvent(new Event("resize"));

      // below = 500 - 200 - 8 = 292, top re-clamped to the same gutter
      expect(panel.style.maxHeight).toBe("292px");
      expect(panel.style.top).toBe("8px");
    } finally {
      document.body.innerHTML = "";
      vi.useRealTimers();
    }
  });

  it("does not write styles on resize after the panel disconnects and unbinds the listeners", () => {
    vi.stubGlobal("innerHeight", 800);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "setTimeout"] });
    try {
      const { instance, input, panel } = createFixture();
      document.body.appendChild(panel);
      place(
        input,
        makeRect({ top: 100, bottom: 200, height: 100, width: 375, right: 375 }),
      );
      place(
        panel,
        makeRect({ top: -40, bottom: 560, height: 600, width: 375 }),
      );
      const removeSpy = vi.spyOn(window, "removeEventListener");

      fitDatePickerPanelToViewport(instance);
      vi.advanceTimersByTime(350);
      vi.runOnlyPendingTimers();
      // Every deferred pass was an up-to-date no-op, so no teardown has run.
      expect(removeSpy).not.toHaveBeenCalled();
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");

      panel.remove();
      window.dispatchEvent(new Event("resize"));

      expect(removeSpy).toHaveBeenCalledWith("resize", expect.any(Function));
      expect(removeSpy).toHaveBeenCalledWith(
        "orientationchange",
        expect.any(Function),
      );

      // A later resize stays inert: the last applied fit is untouched and the
      // listeners are already gone.
      window.dispatchEvent(new Event("resize"));
      expect(panel.style.maxHeight).toBe("592px");
      expect(panel.style.top).toBe("8px");
    } finally {
      document.body.innerHTML = "";
      vi.useRealTimers();
    }
  });
});
