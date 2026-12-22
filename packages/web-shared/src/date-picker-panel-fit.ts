import type { ComponentPublicInstance } from "vue";

import type { DatePickerInstance } from "./date-picker-button-bar";

// Fallback scroll cap for the body-appended panel: never taller than the
// viewport and always scrollable. fitDatePickerPanelToViewport() sets an exact
// cap per open based on the real space around the anchor input.
export const PANEL_OVERFLOW_STYLE = {
  maxHeight: "calc(100dvh - 2rem)",
  overflowY: "auto",
} as const;

// Merged into a consumer's pt.buttonbar.class so the primary actions stay
// pinned above the scroll fold when the capped panel scrolls.
export const PANEL_FIT_BUTTONBAR_CLASS =
  "sticky bottom-0 z-10 bg-surface-primary";

/**
 * Panel and buttonbar pt sections every panel-fitted picker needs: the theme
 * panel class plus the viewport cap, and the theme buttonbar class plus the
 * sticky pin. Shallow pt spreads replace whole theme sections, so consumers
 * rebuild these two sections through this single helper instead of
 * re-deriving the merge at each call site.
 */
export function datePickerPanelFitPt(datePickerPt: {
  panel: { class: string };
  buttonbar: { class: string };
}) {
  return {
    panel: {
      class: datePickerPt.panel.class,
      style: PANEL_OVERFLOW_STYLE,
    },
    buttonbar: {
      class: `${datePickerPt.buttonbar.class} ${PANEL_FIT_BUTTONBAR_CLASS}`,
    },
  };
}

const PANEL_FIT_GUTTER_PX = 8;

// The overlay's enter transition (p-anchored-overlay) runs a 300 ms scale
// 0.93 -> 1, so any pass during it measures a shrunken panel. The settle pass
// follows the focus scroll, the last pass runs past the animation end and
// measures the true geometry.
const PANEL_FIT_REFIT_SETTLE_MS = 150;
const PANEL_FIT_REFIT_AFTER_ANIMATION_MS = 350;

// The v-if portal recreates the panel node on every open, so a key here can
// never outlive the opening it was registered for.
const openPanelsWithViewportListeners = new WeakSet<HTMLElement>();

/**
 * Caps the body-appended DatePicker panel to the viewport on each open.
 *
 * PrimeVue flips the panel above the input when the space below is too small
 * and then positions it in document coordinates, so on a scrolled page the
 * panel can start above the viewport. Capping the panel to the larger of the
 * spaces above and below the input keeps either flip inside the viewport;
 * overflow inside the panel then handles the rest, and consumers merge
 * PANEL_FIT_BUTTONBAR_CLASS into their buttonbar so primary actions survive
 * the scroll.
 *
 * While the panel stays connected, a single guarded resize/orientationchange
 * listener pair keeps re-fitting it from live geometry: on touch devices
 * PrimeVue leaves the overlay open across resizes and re-aligns it without
 * the clamp on orientation changes. The listeners remove themselves on the
 * first event that finds the panel disconnected, cancelling the remaining
 * deferred passes at the same time.
 *
 * @param instance - the mounted DatePicker public instance (template ref
 * value); a no-op when the instance, panel, or anchor input is unavailable.
 */
export function fitDatePickerPanelToViewport(
  instance: ComponentPublicInstance | null,
): void {
  const picker = instance as DatePickerInstance | null;
  const panel = picker?.overlay;
  const anchor = picker?.$el;
  if (!(panel instanceof HTMLElement) || !(anchor instanceof HTMLElement)) {
    return;
  }
  const input = anchor.querySelector("input");
  if (
    !(input instanceof HTMLElement) ||
    typeof window === "undefined" ||
    typeof input.getBoundingClientRect !== "function"
  ) {
    return;
  }

  const frameIds: number[] = [];
  const timeoutIds: number[] = [];
  // Everything the fit consumes besides the panel rect. A pass whose
  // signature and externally untouched style strings are unchanged would
  // rewrite the same values, so it is skipped instead of forcing another
  // read/write layout round trip.
  let lastFitSignature: string | null = null;
  let appliedMaxHeight = panel.style.maxHeight;
  let appliedTop = panel.style.top;

  const setIfChanged = (key: "maxHeight" | "top", value: string): void => {
    if (panel.style[key] !== value) {
      panel.style[key] = value;
    }
  };

  const applyFit = (anchorRect: DOMRect): void => {
    // Layout engines without real measurements (jsdom) report zeroed rects;
    // skip the cap rather than force a meaningless one.
    if (
      anchorRect.width === 0 &&
      anchorRect.height === 0 &&
      anchorRect.top === 0
    ) {
      return;
    }

    const aboveSpace = Math.floor(anchorRect.top - PANEL_FIT_GUTTER_PX);
    const belowSpace = Math.floor(
      window.innerHeight - anchorRect.bottom - PANEL_FIT_GUTTER_PX,
    );
    const fittedHeight = Math.max(aboveSpace, belowSpace);
    if (fittedHeight > 0) {
      setIfChanged("maxHeight", `${fittedHeight}px`);
    }

    // After capping, PrimeVue may have left the panel starting above the
    // viewport (it positions in document coordinates before the cap shrinks
    // the height). Clamp the panel into the viewport so the sticky preset
    // header stays reachable on small screens.
    const panelRect = panel.getBoundingClientRect();
    if (panelRect.top < PANEL_FIT_GUTTER_PX) {
      setIfChanged("top", `${window.scrollY + PANEL_FIT_GUTTER_PX}px`);
    } else if (panelRect.bottom > window.innerHeight - PANEL_FIT_GUTTER_PX) {
      const clampedTop =
        window.scrollY +
        window.innerHeight -
        panelRect.height -
        PANEL_FIT_GUTTER_PX;
      if (clampedTop > window.scrollY + PANEL_FIT_GUTTER_PX) {
        setIfChanged("top", `${clampedTop}px`);
      }
    }
  };

  const cancelPendingPasses = (): void => {
    for (const frameId of frameIds) {
      cancelAnimationFrame(frameId);
    }
    frameIds.length = 0;
    for (const timeoutId of timeoutIds) {
      clearTimeout(timeoutId);
    }
    timeoutIds.length = 0;
  };

  const unbindViewportListeners = (): void => {
    window.removeEventListener("resize", refitPass);
    window.removeEventListener("orientationchange", refitPass);
    openPanelsWithViewportListeners.delete(panel);
  };

  const fitPass = (): void => {
    const anchorRect = input.getBoundingClientRect();
    // Recorded even when the fit below no-ops, so identical later passes stay
    // no-ops too.
    const signature = `${anchorRect.top}|${anchorRect.bottom}|${window.innerHeight}|${window.scrollY}`;
    if (
      signature === lastFitSignature &&
      panel.style.maxHeight === appliedMaxHeight &&
      panel.style.top === appliedTop
    ) {
      return;
    }
    lastFitSignature = signature;
    applyFit(anchorRect);
    appliedMaxHeight = panel.style.maxHeight;
    appliedTop = panel.style.top;
  };

  const refitPass = (): void => {
    if (teardownIfDisconnected()) {
      return;
    }
    fitPass();
  };

  const teardownIfDisconnected = (): boolean => {
    if (panel.isConnected) {
      return false;
    }
    cancelPendingPasses();
    unbindViewportListeners();
    return true;
  };

  // A panel closed without a resize keeps these on a detached node until the
  // first event finds and self-removes them, which is cheaper than a
  // disconnect observer.
  if (panel.isConnected && !openPanelsWithViewportListeners.has(panel)) {
    openPanelsWithViewportListeners.add(panel);
    window.addEventListener("resize", refitPass);
    window.addEventListener("orientationchange", refitPass);
  }

  fitPass();

  // The fit runs while the overlay is still settling: focusing the input can
  // queue a scroll-into-view, the freshly written max-height can lag the
  // first forced layout read, and the enter transition scales the panel for
  // 300 ms. The panel lives in document coordinates, so any late shift
  // displaces it. Re-apply the fit after the next frames and after the short
  // timers, but only when the live geometry or the applied strings moved;
  // a pass run on a disconnected panel tears down and cancels the rest.
  if (typeof requestAnimationFrame === "function") {
    frameIds.push(requestAnimationFrame(refitPass));
    frameIds.push(
      requestAnimationFrame(() => {
        frameIds.push(requestAnimationFrame(refitPass));
      }),
    );
  }
  if (typeof setTimeout === "function") {
    timeoutIds.push(setTimeout(refitPass, PANEL_FIT_REFIT_SETTLE_MS));
    timeoutIds.push(setTimeout(refitPass, PANEL_FIT_REFIT_AFTER_ANIMATION_MS));
  }
}
