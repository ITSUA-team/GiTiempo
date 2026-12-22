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

  const applyFit = (): void => {
    const anchorRect = input.getBoundingClientRect();
    // Layout engines without real measurements (jsdom) report zeroed rects;
    // skip the cap rather than force a meaningless one.
    if (
      anchorRect.width === 0 &&
      anchorRect.height === 0 &&
      anchorRect.top === 0
    ) {
      return;
    }

    const gutter = PANEL_FIT_GUTTER_PX;
    const aboveSpace = Math.floor(anchorRect.top - gutter);
    const belowSpace = Math.floor(
      window.innerHeight - anchorRect.bottom - gutter,
    );
    const fittedHeight = Math.max(aboveSpace, belowSpace);
    if (fittedHeight > 0) {
      panel.style.maxHeight = `${fittedHeight}px`;
    }

    // After capping, PrimeVue may have left the panel starting above the
    // viewport (it positions in document coordinates before the cap shrinks
    // the height). Clamp the panel into the viewport so the sticky preset
    // header stays reachable on small screens.
    const panelRect = panel.getBoundingClientRect();
    if (panelRect.top < gutter) {
      panel.style.top = `${window.scrollY + gutter}px`;
    } else if (panelRect.bottom > window.innerHeight - gutter) {
      const clampedTop =
        window.scrollY + window.innerHeight - panelRect.height - gutter;
      if (clampedTop > window.scrollY + gutter) {
        panel.style.top = `${clampedTop}px`;
      }
    }
  };

  applyFit();

  // The fit runs while the overlay is still settling: focusing the input can
  // queue a scroll-into-view, the freshly written max-height can lag the
  // first forced layout read, and the enter transition scales the panel for
  // 300 ms. The panel lives in document coordinates, so any late shift
  // displaces it. Re-apply the fit after the next frames, after the short
  // timers settle, and once more past the animation end; the connectivity
  // guard leaves a closed overlay untouched.
  const refit = (): void => {
    if (panel.isConnected) {
      applyFit();
    }
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(refit);
    requestAnimationFrame(() => requestAnimationFrame(refit));
  }
  if (typeof setTimeout === "function") {
    setTimeout(refit, PANEL_FIT_REFIT_SETTLE_MS);
    setTimeout(refit, PANEL_FIT_REFIT_AFTER_ANIMATION_MS);
  }
}
