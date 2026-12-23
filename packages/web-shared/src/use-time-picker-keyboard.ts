import {
  onScopeDispose,
  type ComponentPublicInstance,
  type Ref,
} from "vue";

import type { DatePickerInstance } from "./date-picker-button-bar";

type TimeUnit = "hour" | "minute" | "second";

// Focus highlight shared by all time-unit spans so the active field is
// visible without a mouse.
const TIME_SPAN_CLASS =
  "cursor-text rounded px-0.5 outline-none focus:bg-accent-tint/50";

// The increment/decrement spinner buttons are the only pointer path to the
// time value on mobile, where the OS keyboard never opens over the panel, so
// their hit areas meet the project's 44px touch-target convention. The
// button's own flex centering keeps the icon glyph unchanged inside the
// larger hit area.
export const TIME_SPINNER_TOUCH_TARGET_CLASS = "min-h-[44px] min-w-[44px]";

// PrimeVue exposes the stepper buttons through the `pcIncrementButton` /
// `pcDecrementButton` pass-through sections and applies their nested `root`
// part to the button root element.
const TIME_SPINNER_TOUCH_TARGET_PT = {
  pcIncrementButton: { root: { class: TIME_SPINNER_TOUCH_TARGET_CLASS } },
  pcDecrementButton: { root: { class: TIME_SPINNER_TOUCH_TARGET_CLASS } },
};

// Digit buffer auto-commits after this delay so a single-digit entry
// (e.g. "7" for 7 minutes) doesn't block the next field.
const BUFFER_TIMEOUT_MS = 500;

/**
 * Adds keyboard interaction to PrimeVue DatePicker's time picker section.
 *
 * PrimeVue v4 renders hour/minute/second values as plain `<span>` elements
 * that are only controllable via spinner buttons. This composable returns a
 * passthrough (PT) fragment that makes those spans focusable spinbuttons
 * supporting:
 *
 * - **ArrowUp / ArrowDown** — increment / decrement by 1
 * - **PageUp / PageDown** — increment / decrement by 10
 * - **Home / End** — jump to minimum (0) / maximum (23 or 59)
 * - **Digit keys 0–9** — type a value (two-digit fast entry or single-digit
 *   with a 500 ms auto-commit)
 * - **Backspace / Delete** — undo the last buffered digit
 * - **Enter** — commit the buffer and keep focus
 * - **Tab / Escape** — natural tab traversal and overlay close (buffer
 *   flushes)
 * - **Blur** — flushes the buffer when focus leaves a span (e.g. clicking
 *   Cancel/Confirm or dismissing the overlay), so a timer cannot commit a
 *   stale value after the close action has run
 *
 * The returned `timePickerPt` also sizes the time picker's native
 * increment/decrement spinner buttons (the `pcIncrementButton` and
 * `pcDecrementButton` sections) to 44px touch targets on every viewport: on
 * mobile they are the only pointer path to the time value because the panel
 * stays keyboard-free, and on desktop the larger hit area is harmless.
 *
 * The composable must be called once per DatePicker instance. The returned
 * `timePickerPt` should be spread into the DatePicker's `:pt` prop alongside
 * the base theme PT.
 */
export function useTimePickerKeyboard(
  datePickerRef: Ref<ComponentPublicInstance | null>,
) {
  let bufferUnit: TimeUnit | null = null;
  let bufferDigits = "";
  let bufferTimeout: ReturnType<typeof setTimeout> | null = null;

  // A pending buffer must not outlive the composable, otherwise a lone timer
  // can mutate the model after the overlay has already been closed.
  onScopeDispose(() => {
    if (bufferTimeout) {
      clearTimeout(bufferTimeout);
      bufferTimeout = null;
    }
  });

  function getInstance(): DatePickerInstance | null {
    return datePickerRef.value as DatePickerInstance | null;
  }

  function getCurrentDate(): Date | null {
    const value = getInstance()?.modelValue;
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return value;
    }
    return null;
  }

  function emitDate(date: Date): void {
    getInstance()?.$emit("update:modelValue", date);
  }

  function maxForUnit(unit: TimeUnit): number {
    return unit === "hour" ? 23 : 59;
  }

  function setTimeUnit(date: Date, unit: TimeUnit, value: number): Date {
    const next = new Date(date);
    switch (unit) {
      case "hour":
        next.setHours(value);
        break;
      case "minute":
        next.setMinutes(value);
        break;
      case "second":
        next.setSeconds(value);
        break;
    }
    return next;
  }

  function incrementTime(unit: TimeUnit, direction: number): void {
    const date = getCurrentDate();
    if (!date) return;
    const max = maxForUnit(unit);
    const current = unit === "hour" ? date.getHours() : unit === "minute" ? date.getMinutes() : date.getSeconds();
    const next = (current + direction + max + 1) % (max + 1);
    emitDate(setTimeUnit(date, unit, next));
  }

  function commitTypedTime(unit: TimeUnit, value: number): void {
    const date = getCurrentDate();
    if (!date) return;
    emitDate(setTimeUnit(date, unit, value));
  }

  function flushBuffer(): void {
    if (bufferTimeout) {
      clearTimeout(bufferTimeout);
      bufferTimeout = null;
    }
    if (bufferDigits.length > 0 && bufferUnit) {
      const value = Math.min(parseInt(bufferDigits, 10), maxForUnit(bufferUnit));
      commitTypedTime(bufferUnit, value);
      bufferDigits = "";
      bufferUnit = null;
    }
  }

  function typeDigit(unit: TimeUnit, digit: string): void {
    if (bufferUnit !== unit) {
      bufferDigits = "";
      bufferUnit = unit;
    }
    if (bufferTimeout) {
      clearTimeout(bufferTimeout);
      bufferTimeout = null;
    }

    const max = maxForUnit(unit);
    const threshold = Math.floor(max / 10);

    bufferDigits += digit;
    const parsed = parseInt(bufferDigits, 10);

    if (bufferDigits.length >= 2 || parsed > threshold) {
      commitTypedTime(unit, Math.min(parsed, max));
      bufferDigits = "";
      bufferUnit = null;
    } else {
      bufferTimeout = setTimeout(flushBuffer, BUFFER_TIMEOUT_MS);
    }
  }

  function handleKeydown(event: KeyboardEvent, unit: TimeUnit): void {
    switch (event.key) {
      case "ArrowUp":
        event.preventDefault();
        event.stopPropagation();
        flushBuffer();
        incrementTime(unit, 1);
        break;
      case "ArrowDown":
        event.preventDefault();
        event.stopPropagation();
        flushBuffer();
        incrementTime(unit, -1);
        break;
      case "PageUp":
        event.preventDefault();
        event.stopPropagation();
        flushBuffer();
        incrementTime(unit, 10);
        break;
      case "PageDown":
        event.preventDefault();
        event.stopPropagation();
        flushBuffer();
        incrementTime(unit, -10);
        break;
      case "Home":
        event.preventDefault();
        event.stopPropagation();
        flushBuffer();
        commitTypedTime(unit, 0);
        break;
      case "End":
        event.preventDefault();
        event.stopPropagation();
        flushBuffer();
        commitTypedTime(unit, maxForUnit(unit));
        break;
      case "Backspace":
      case "Delete":
        event.preventDefault();
        event.stopPropagation();
        if (bufferDigits.length > 0) {
          bufferDigits = bufferDigits.slice(0, -1);
        }
        break;
      case "Enter":
        event.preventDefault();
        event.stopPropagation();
        flushBuffer();
        break;
      case "Tab":
      case "Escape":
        flushBuffer();
        break;
      default:
        if (event.key >= "0" && event.key <= "9") {
          event.preventDefault();
          event.stopPropagation();
          typeDigit(unit, event.key);
        }
        break;
    }
  }

  const timePickerPt = {
    ...TIME_SPINNER_TOUCH_TARGET_PT,
    hour: (ctx: { instance: ComponentPublicInstance }) => {
      const date = (ctx.instance as DatePickerInstance).modelValue;
      const value = date instanceof Date ? date.getHours() : 0;
      return {
        tabindex: "0",
        role: "spinbutton",
        "aria-label": "Hours",
        "aria-valuemin": "0",
        "aria-valuemax": "23",
        "aria-valuenow": value,
        class: TIME_SPAN_CLASS,
        onKeydown: (event: KeyboardEvent) => handleKeydown(event, "hour"),
        onBlur: () => flushBuffer(),
      };
    },
    minute: (ctx: { instance: ComponentPublicInstance }) => {
      const date = (ctx.instance as DatePickerInstance).modelValue;
      const value = date instanceof Date ? date.getMinutes() : 0;
      return {
        tabindex: "0",
        role: "spinbutton",
        "aria-label": "Minutes",
        "aria-valuemin": "0",
        "aria-valuemax": "59",
        "aria-valuenow": value,
        class: TIME_SPAN_CLASS,
        onKeydown: (event: KeyboardEvent) => handleKeydown(event, "minute"),
        onBlur: () => flushBuffer(),
      };
    },
    second: (ctx: { instance: ComponentPublicInstance }) => {
      const date = (ctx.instance as DatePickerInstance).modelValue;
      const value = date instanceof Date ? date.getSeconds() : 0;
      return {
        tabindex: "0",
        role: "spinbutton",
        "aria-label": "Seconds",
        "aria-valuemin": "0",
        "aria-valuemax": "59",
        "aria-valuenow": value,
        class: TIME_SPAN_CLASS,
        onKeydown: (event: KeyboardEvent) => handleKeydown(event, "second"),
        onBlur: () => flushBuffer(),
      };
    },
  } as const;

  return { timePickerPt };
}
