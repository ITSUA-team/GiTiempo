// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, ref, type ComponentPublicInstance } from "vue";
import {
  TIME_SPINNER_TOUCH_TARGET_CLASS,
  useTimePickerKeyboard,
} from "./use-time-picker-keyboard";

interface EmittedEvent {
  event: string;
  value: unknown;
}

function createMockDatePicker(modelValue: Date | null) {
  const handlers: EmittedEvent[] = [];
  const instance: {
    modelValue: unknown;
    $emit: (event: string, value: unknown) => void;
  } = {
    modelValue,
    $emit(event, value) {
      handlers.push({ event, value });
      if (event === "update:modelValue") {
        instance.modelValue = value;
      }
    },
  };
  return { instance, handlers };
}

function mountKeyboard(initialDate: Date | null) {
  const { instance, handlers } = createMockDatePicker(initialDate);
  const datePickerRef = ref<ComponentPublicInstance | null>(
    instance as unknown as ComponentPublicInstance,
  );
  const scope = effectScope();
  const { timePickerPt } = scope.run(() =>
    useTimePickerKeyboard(datePickerRef),
  )!;

  // The composable returns functional PT keyed per unit; resolve the attrs
  // once against the mock instance so tests keep the static-object access
  // pattern. Keydown handlers still read the mock's live `modelValue`.
  const ptInstance = instance as unknown as ComponentPublicInstance;

  return {
    timePickerPt: {
      ...timePickerPt,
      hour: timePickerPt.hour({ instance: ptInstance }),
      minute: timePickerPt.minute({ instance: ptInstance }),
      second: timePickerPt.second({ instance: ptInstance }),
    },
    handlers,
    datePickerRef,
    instance,
    scope,
  };
}

function keydown(key: string): KeyboardEvent {
  return new KeyboardEvent("keydown", { key, bubbles: true });
}

function emittedDates(handlers: EmittedEvent[]): Date[] {
  return handlers.flatMap((handler) =>
    handler.event === "update:modelValue" && handler.value instanceof Date
      ? [handler.value]
      : [],
  );
}

// Use a fixed date for predictable tests
const BASE_DATE = new Date(2026, 0, 14, 10, 30, 45); // Jan 14, 2026 10:30:45

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 14, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("timePickerPt structure", () => {
  it("makes hour, minute, and second spans focusable spinbuttons", () => {
    const { timePickerPt } = mountKeyboard(BASE_DATE);

    const units = [
      { unit: "hour", valueMax: "23", valueNow: BASE_DATE.getHours() },
      { unit: "minute", valueMax: "59", valueNow: BASE_DATE.getMinutes() },
      { unit: "second", valueMax: "59", valueNow: BASE_DATE.getSeconds() },
    ] as const;

    for (const { unit, valueMax, valueNow } of units) {
      const pt = timePickerPt[unit];
      expect(pt.tabindex).toBe("0");
      expect(pt.role).toBe("spinbutton");
      expect(pt["aria-valuemin"]).toBe("0");
      expect(pt["aria-valuemax"]).toBe(valueMax);
      expect(pt["aria-valuenow"]).toBe(valueNow);
      expect(pt.class).toContain("focus:bg-accent-tint/50");
      expect(typeof pt.onKeydown).toBe("function");
      expect(typeof pt.onBlur).toBe("function");
    }
  });

  it("sizes the native spinner buttons as 44px touch targets", () => {
    const { timePickerPt } = mountKeyboard(BASE_DATE);

    for (const section of ["pcIncrementButton", "pcDecrementButton"] as const) {
      expect(timePickerPt[section].root.class).toBe(
        TIME_SPINNER_TOUCH_TARGET_CLASS,
      );
    }
  });
});

describe("arrow key navigation", () => {
  it("ArrowUp increments the hour by 1", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("ArrowUp"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(11);
    expect(dates[0]?.getMinutes()).toBe(30);
    expect(dates[0]?.getSeconds()).toBe(45);
  });

  it("ArrowDown decrements the hour by 1", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("ArrowDown"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(9);
  });

  it("consecutive ArrowUp presses increment correctly", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);
    timePickerPt.hour.onKeydown(keydown("ArrowUp"));
    timePickerPt.hour.onKeydown(keydown("ArrowUp"));
    expect(handlers).toHaveLength(2);
    expect((handlers[0].value as Date).getHours()).toBe(11);
    expect((handlers[1].value as Date).getHours()).toBe(12);
  });

  it("ArrowUp wraps from 23 to 0", () => {
    const { timePickerPt, handlers } = mountKeyboard(
      new Date(2026, 0, 14, 23, 30, 45),
    );

    timePickerPt.hour.onKeydown(keydown("ArrowUp"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(0);
  });

  it("ArrowDown wraps from 0 to 23", () => {
    const { timePickerPt, handlers } = mountKeyboard(
      new Date(2026, 0, 14, 0, 30, 45),
    );

    timePickerPt.hour.onKeydown(keydown("ArrowDown"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(23);
  });

  it("ArrowUp increments minutes by 1", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.minute.onKeydown(keydown("ArrowUp"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getMinutes()).toBe(31);
  });

  it("ArrowDown decrements seconds by 1", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.second.onKeydown(keydown("ArrowDown"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getSeconds()).toBe(44);
  });

  it("PageUp increments by 10", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("PageUp"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(20);
  });

  it("PageDown decrements by 10", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.minute.onKeydown(keydown("PageDown"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getMinutes()).toBe(20);
  });

  it("PageUp wraps around", () => {
    const { timePickerPt, handlers } = mountKeyboard(
      new Date(2026, 0, 14, 18, 30, 45),
    );

    timePickerPt.hour.onKeydown(keydown("PageUp"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(4);
  });

  it("PageDown wraps around", () => {
    const { timePickerPt, handlers } = mountKeyboard(
      new Date(2026, 0, 14, 5, 30, 45),
    );

    timePickerPt.hour.onKeydown(keydown("PageDown"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(19);
  });
});

describe("Home and End keys", () => {
  it("Home sets hour to 0", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("Home"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(0);
  });

  it("Home sets minute to 0", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.minute.onKeydown(keydown("Home"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getMinutes()).toBe(0);
  });

  it("End sets hour to 23", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("End"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(23);
  });

  it("End sets minute to 59", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.minute.onKeydown(keydown("End"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getMinutes()).toBe(59);
  });
});

describe("digit typing", () => {
  it("two-digit entry commits immediately", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("1"));
    timePickerPt.hour.onKeydown(keydown("5"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(15);
  });

  it("single-digit entry commits after timeout", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    // Digit 1 stays buffered because it does not exceed the hour
    // fast-entry threshold (Math.floor(23 / 10) = 2).
    timePickerPt.hour.onKeydown(keydown("1"));
    expect(handlers).toHaveLength(0);

    vi.advanceTimersByTime(500);

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(1);
  });

  it("typing a digit >= 3 for hours commits immediately", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("5"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(5);
  });

  it("typing a digit >= 6 for minutes commits immediately", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.minute.onKeydown(keydown("7"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getMinutes()).toBe(7);
  });

  it("switching units resets the buffer", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("1"));
    timePickerPt.minute.onKeydown(keydown("3"));
    expect(handlers).toHaveLength(0);

    vi.advanceTimersByTime(500);

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getMinutes()).toBe(3);
    expect(dates[0]?.getHours()).toBe(10);
  });

  it("Backspace removes the last buffered digit", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("1"));
    timePickerPt.hour.onKeydown(keydown("Backspace"));
    expect(handlers).toHaveLength(0);

    vi.advanceTimersByTime(500);

    expect(handlers).toHaveLength(0);
  });

  it("Delete key removes the last buffered digit", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("1"));
    timePickerPt.hour.onKeydown(keydown("Delete"));
    expect(handlers).toHaveLength(0);

    vi.advanceTimersByTime(500);

    expect(handlers).toHaveLength(0);
  });

  it("values above max are clamped", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("2"));
    timePickerPt.hour.onKeydown(keydown("5"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(23);
  });
});

describe("Enter, Tab, and Escape", () => {
  it("Enter flushes the buffer", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("1"));
    timePickerPt.hour.onKeydown(keydown("Enter"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(1);
  });

  it("Tab flushes the buffer", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("1"));
    timePickerPt.hour.onKeydown(keydown("Tab"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(1);
  });

  it("Escape flushes the buffer", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("1"));
    timePickerPt.hour.onKeydown(keydown("Escape"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getHours()).toBe(1);
  });
});

describe("edge cases", () => {
  it("does nothing when modelValue is null", () => {
    const { timePickerPt, handlers } = mountKeyboard(null);

    timePickerPt.hour.onKeydown(keydown("ArrowUp"));

    expect(handlers).toHaveLength(0);
  });

  it("does nothing when datePickerRef is null", () => {
    const { handlers } = createMockDatePicker(BASE_DATE);
    const scope = effectScope();
    const { timePickerPt } = scope.run(() =>
      useTimePickerKeyboard(ref<ComponentPublicInstance | null>(null)),
    )!;

    timePickerPt
      .hour({ instance: {} as ComponentPublicInstance })
      .onKeydown(keydown("ArrowUp"));

    expect(handlers).toHaveLength(0);
  });

  it("clears the pending buffer when the scope is disposed", () => {
    const { scope, timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("1"));
    scope.stop();

    vi.advanceTimersByTime(500);

    expect(handlers).toHaveLength(0);
  });

  it("preserves date components when changing time", () => {
    const { timePickerPt, handlers } = mountKeyboard(BASE_DATE);

    timePickerPt.hour.onKeydown(keydown("ArrowUp"));

    const dates = emittedDates(handlers);
    expect(dates).toHaveLength(1);
    expect(dates[0]?.getFullYear()).toBe(2026);
    expect(dates[0]?.getMonth()).toBe(0);
    expect(dates[0]?.getDate()).toBe(14);
    expect(dates[0]?.getHours()).toBe(11);
    expect(dates[0]?.getMinutes()).toBe(30);
    expect(dates[0]?.getSeconds()).toBe(45);
  });
});
