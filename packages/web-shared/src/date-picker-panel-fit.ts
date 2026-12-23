import type { ComponentPublicInstance } from "vue";

import type { DatePickerInstance } from "./date-picker-button-bar";

// Fallback scroll cap for the body-appended panel: never taller or wider than
// the viewport and always scrollable. fitDatePickerPanelToViewport() sets an
// exact cap per open based on the real space around the anchor input.
export const PANEL_OVERFLOW_STYLE = {
  maxHeight: "calc(100dvh - 2rem)",
  maxWidth: "calc(100dvw - 2rem)",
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
// never outlive the opening it was registered for. The disposer is set
// atomically with the listener registration, which also makes this map the
// single "listeners bound for this panel" registry.
const panelFitDisposers = new WeakMap<HTMLElement, () => void>();

type PanelFitViewport = {
  height: number;
  width: number;
  scrollY: number;
};

type PanelFitStyleUpdates = {
  maxHeight?: string;
  maxWidth?: string;
  top?: string;
};

/**
 * Pure geometry of the cap, measured against explicit viewport numbers:
 * gutter, the larger surrounding space (bounded by the viewport itself), the
 * unconditional width cap, and the document-space top clamp. Returns the
 * style strings worth writing, or null when the rects are meaningless.
 */
function computePanelFit(
  anchorRect: DOMRect,
  panelRect: DOMRect,
  viewport: PanelFitViewport,
  marginShift: number,
): PanelFitStyleUpdates | null {
  // Layout engines without real measurements (jsdom) report zeroed rects;
  // skip the cap rather than force a meaningless one.
  if (
    anchorRect.width === 0 &&
    anchorRect.height === 0 &&
    anchorRect.top === 0
  ) {
    return null;
  }

  const aboveSpace = Math.floor(anchorRect.top - PANEL_FIT_GUTTER_PX);
  const belowSpace = Math.floor(
    viewport.height - anchorRect.bottom - PANEL_FIT_GUTTER_PX,
  );
  // The larger surrounding space can exceed the viewport itself once the
  // anchor drifts off-screen (e.g. after a rotation); the viewport minus
  // two gutters is the hard ceiling so the panel always fits the screen.
  const viewportCap = Math.floor(viewport.height) - 2 * PANEL_FIT_GUTTER_PX;
  const fittedHeight = Math.min(Math.max(aboveSpace, belowSpace), viewportCap);

  const fit: PanelFitStyleUpdates = {
    // overflowY: auto computes to both axes per the CSS spec, so the seconds
    // column of a time picker wider than the screen scrolls inside the panel
    // instead of scrolling the page sideways.
    maxWidth: `${Math.floor(viewport.width) - 2 * PANEL_FIT_GUTTER_PX}px`,
  };
  if (fittedHeight > 0) {
    fit.maxHeight = `${fittedHeight}px`;
  }

  // After capping, PrimeVue may have left the panel starting above the
  // viewport (it positions in document coordinates before the cap shrinks
  // the height). Clamp the panel into the viewport so the sticky preset
  // header stays reachable on small screens. Comparisons use the rect, but
  // the write is a style top in document coordinates: the flipped-panel
  // negative margin shifts the visual edge without moving the style top,
  // so subtract it to land the visual edge exactly on the gutter.
  if (panelRect.top < PANEL_FIT_GUTTER_PX) {
    fit.top = `${viewport.scrollY + PANEL_FIT_GUTTER_PX - marginShift}px`;
  } else if (panelRect.bottom > viewport.height - PANEL_FIT_GUTTER_PX) {
    const clampedTop =
      viewport.scrollY +
      viewport.height -
      panelRect.height -
      PANEL_FIT_GUTTER_PX -
      marginShift;
    if (clampedTop > viewport.scrollY + PANEL_FIT_GUTTER_PX) {
      fit.top = `${clampedTop}px`;
    }
  }

  return fit;
}

/**
 * Removes the listeners and deferred passes
 * fitDatePickerPanelToViewport registered for the picker's current overlay.
 * Wire it to the picker's `@hide` (it fires during the leave transition, so
 * the overlay field is still populated there). Safe to call at any time: it
 * is a no-op when the instance, the overlay, or a registered disposer is
 * missing.
 */
export function dismissDatePickerPanelFit(
  instance: ComponentPublicInstance | null,
): void {
  const picker = instance as DatePickerInstance | null;
  const panel = picker?.overlay;
  if (!(panel instanceof HTMLElement)) {
    return;
  }
  panelFitDisposers.get(panel)?.();
}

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
 * listener pair keeps re-fitting it from live geometry, coalesced into one
 * pass per animation frame instead of one forced-layout pass per event: on
 * touch devices PrimeVue leaves the overlay open across resizes and
 * re-aligns it without the clamp on orientation changes. The listeners
 * remove themselves on the first pass that finds the panel disconnected,
 * cancelling the remaining deferred passes at the same time.
 *
 * A pointer interaction inside the panel (a held time spinner button, a
 * scroll of the capped content) pauses re-fitting entirely and defers it
 * behind the frame after the last pointer releases — active pointers are
 * counted, so a second finger of a pinch holds the pause past the first
 * finger's release: PrimeVue commits the model on the mouseup of the same
 * button, so a mid-gesture move would drop that mouseup on another element.
 * Consumers that want that pause to end exactly on close also wire
 * dismissDatePickerPanelFit to `@hide`.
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
  // Everything the fit consumes besides the panel rect: the anchor edges,
  // the viewport size, and the scroll. A pass whose signature and externally
  // untouched style strings are unchanged would rewrite the same values, so
  // it is skipped instead of forcing another read/write layout round trip.
  let lastFitSignature: string | null = null;
  let appliedMaxHeight = panel.style.maxHeight;
  let appliedMaxWidth = panel.style.maxWidth;
  let appliedTop = panel.style.top;
  let activePointers = 0;
  let viewportRefitFrameId: number | null = null;

  const setIfChanged = (
    key: "maxHeight" | "top" | "maxWidth",
    value: string,
  ): void => {
    if (panel.style[key] !== value) {
      panel.style[key] = value;
    }
  };

  const applyFit = (anchorRect: DOMRect, panelRect: DOMRect): void => {
    // Measured before any style write: a write-read block here would force a
    // style recalc on every pass. The inline maxHeight/maxWidth/top writes
    // never change the margin itself (PrimeVue owns margin-top on the flip),
    // so the earlier read does not change the value.
    const marginShift = parseFloat(getComputedStyle(panel).marginTop) || 0;
    const fit = computePanelFit(
      anchorRect,
      panelRect,
      {
        height: window.innerHeight,
        width: window.innerWidth,
        scrollY: window.scrollY,
      },
      marginShift,
    );
    if (!fit) {
      return;
    }
    if (fit.maxHeight !== undefined) {
      setIfChanged("maxHeight", fit.maxHeight);
    }
    if (fit.maxWidth !== undefined) {
      setIfChanged("maxWidth", fit.maxWidth);
    }
    if (fit.top !== undefined) {
      setIfChanged("top", fit.top);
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
    viewportRefitFrameId = null;
  };

  const unbindViewportListeners = (): void => {
    window.removeEventListener("resize", scheduleViewportRefit);
    window.removeEventListener("orientationchange", scheduleViewportRefit);
  };

  const fitPass = (): void => {
    // A pointer interaction owns the panel and every pending pass would move
    // it under the cursor (see the class doc). Returning before the signature
    // update is what keeps the change pending: a suppressed pass that
    // recorded the new signature would make the post-gesture pass read both
    // sides as up to date and skip the held move.
    if (activePointers > 0) {
      return;
    }
    const anchorRect = input.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    // The enter transition scales the panel (0.93 -> 1 over 300 ms), so a
    // late pass can see a panel rect change while anchor, viewport, and
    // scroll stand still; including the rect keeps that pass from being
    // skipped as an up-to-date no-op.
    const signature =
      `${anchorRect.top}|${anchorRect.bottom}|${window.innerHeight}|${Math.round(window.innerWidth)}|${window.scrollY}` +
      `|${Math.round(panelRect.top)}|${Math.round(panelRect.bottom)}|${Math.round(panelRect.height)}`;
    if (
      signature === lastFitSignature &&
      panel.style.maxHeight === appliedMaxHeight &&
      panel.style.maxWidth === appliedMaxWidth &&
      panel.style.top === appliedTop
    ) {
      return;
    }
    lastFitSignature = signature;
    applyFit(anchorRect, panelRect);
    appliedMaxHeight = panel.style.maxHeight;
    appliedMaxWidth = panel.style.maxWidth;
    appliedTop = panel.style.top;
  };

  const refitPass = (): void => {
    // Connectivity must be checked before the suppression guard: a panel
    // closed mid-gesture still tears down and releases its listeners.
    if (teardownIfDisconnected()) {
      return;
    }
    fitPass();
  };

  // The release is deferred one frame: the browser synthesizes the click of
  // the same gesture in the next task, and a synchronous style write could
  // shift that hit-test target.
  const requestDeferredRefit = (): void => {
    if (typeof requestAnimationFrame === "function") {
      frameIds.push(requestAnimationFrame(refitPass));
    }
  };

  // A window drag fires resize many times per second and every pass forces a
  // layout read, so the event burst is coalesced into one pass per frame.
  // The id also lives in frameIds, so any teardown cancels it with the
  // passes.
  const scheduleViewportRefit = (): void => {
    if (
      viewportRefitFrameId !== null ||
      typeof requestAnimationFrame !== "function"
    ) {
      return;
    }
    viewportRefitFrameId = requestAnimationFrame(() => {
      viewportRefitFrameId = null;
      refitPass();
    });
    frameIds.push(viewportRefitFrameId);
  };

  const onPanelPointerDown = (): void => {
    activePointers += 1;
  };

  const releaseInteraction = (): void => {
    if (activePointers === 0) {
      return;
    }
    activePointers = Math.max(0, activePointers - 1);
    if (activePointers === 0) {
      requestDeferredRefit();
    }
  };

  const hasPointerEvents = typeof window.PointerEvent === "function";
  const downEventTypes = hasPointerEvents
    ? ["pointerdown"]
    : ["mousedown", "touchstart"];
  // Browsers without PointerEvent never fire pointerup/pointercancel, so the
  // release must also ride the synthetic fallback of window-mouseup.
  const upEventTypes = hasPointerEvents
    ? ["pointerup", "pointercancel"]
    : ["pointerup", "pointercancel", "mouseup", "touchend"];

  const bindInteractionListeners = (): void => {
    for (const downType of downEventTypes) {
      panel.addEventListener(downType, onPanelPointerDown);
    }
    for (const upType of upEventTypes) {
      window.addEventListener(upType, releaseInteraction);
    }
  };

  const unbindInteractionListeners = (): void => {
    for (const downType of downEventTypes) {
      panel.removeEventListener(downType, onPanelPointerDown);
    }
    for (const upType of upEventTypes) {
      window.removeEventListener(upType, releaseInteraction);
    }
  };

  const teardownIfDisconnected = (): boolean => {
    if (panel.isConnected) {
      return false;
    }
    cancelPendingPasses();
    unbindViewportListeners();
    unbindInteractionListeners();
    return true;
  };

  const dispose = (): void => {
    // Runs during the leave transition while the panel may still be
    // connected, so the teardown must be unconditional.
    cancelPendingPasses();
    unbindViewportListeners();
    unbindInteractionListeners();
    panelFitDisposers.delete(panel);
  };

  // A panel closed without a resize keeps these on a detached node until the
  // first event finds and self-removes them, which is cheaper than a
  // disconnect observer.
  if (panel.isConnected && !panelFitDisposers.has(panel)) {
    window.addEventListener("resize", scheduleViewportRefit);
    window.addEventListener("orientationchange", scheduleViewportRefit);
    bindInteractionListeners();
    panelFitDisposers.set(panel, dispose);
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
