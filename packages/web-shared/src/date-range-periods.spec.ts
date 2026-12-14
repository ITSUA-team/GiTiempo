import { describe, expect, it } from "vitest";

import {
  QUICK_PERIODS,
  computeDateRangePeriod,
  type QuickPeriod,
} from "./date-range-periods";

const AFTERNOON_WEDNESDAY = new Date(2026, 0, 14, 15, 30);

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function expectRangeToEqualDays(
  range: [Date, Date],
  expected: [number, number, number][],
): void {
  const [start, end] = range;
  const [expectedStart, expectedEnd] = expected;

  expect(dayKey(start)).toBe(dayKey(new Date(...expectedStart)));
  expect(dayKey(end)).toBe(dayKey(new Date(...expectedEnd)));
}

describe("QUICK_PERIODS", () => {
  it("lists exactly the six quick periods with their labels", () => {
    expect(QUICK_PERIODS.map((period) => period.value)).toEqual([
      "today",
      "yesterday",
      "this-week",
      "last-week",
      "this-month",
      "last-month",
    ]);
    expect(QUICK_PERIODS.map((period) => period.label)).toEqual([
      "Today",
      "Yesterday",
      "This week",
      "Last week",
      "This month",
      "Last month",
    ]);
  });

  it("does not offer rolling 7 day or 30 day shortcuts", () => {
    const labels = QUICK_PERIODS.map((period) => period.label).join(" ");

    expect(labels).not.toContain("Last 7 days");
    expect(labels).not.toContain("Last 30 days");
  });
});

describe("computeDateRangePeriod", () => {
  it("resolves today to the current local day for both bounds", () => {
    expectRangeToEqualDays(computeDateRangePeriod("today", AFTERNOON_WEDNESDAY), [
      [2026, 0, 14],
      [2026, 0, 14],
    ]);
  });

  it("resolves yesterday to the previous local day", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("yesterday", AFTERNOON_WEDNESDAY),
      [
        [2026, 0, 13],
        [2026, 0, 13],
      ],
    );
  });

  it("resolves yesterday across month and year boundaries", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("yesterday", new Date(2026, 0, 1)),
      [
        [2025, 11, 31],
        [2025, 11, 31],
      ],
    );
    expectRangeToEqualDays(
      computeDateRangePeriod("yesterday", new Date(2026, 2, 1)),
      [
        [2026, 1, 28],
        [2026, 1, 28],
      ],
    );
  });

  it("resolves this-week to the full Monday-Sunday week from a mid-week date", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("this-week", AFTERNOON_WEDNESDAY),
      [
        [2026, 0, 12],
        [2026, 0, 18],
      ],
    );
  });

  it("includes days after today in this-week", () => {
    const [start, end] = computeDateRangePeriod("this-week", AFTERNOON_WEDNESDAY);

    expect(start.getTime()).toBeLessThan(AFTERNOON_WEDNESDAY.getTime());
    expect(end.getTime()).toBeGreaterThan(AFTERNOON_WEDNESDAY.getTime());
  });

  it("resolves this-week to the same week when today is Monday", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("this-week", new Date(2026, 0, 12)),
      [
        [2026, 0, 12],
        [2026, 0, 18],
      ],
    );
  });

  it("resolves this-week to the same week when today is Sunday", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("this-week", new Date(2026, 0, 18)),
      [
        [2026, 0, 12],
        [2026, 0, 18],
      ],
    );
  });

  it("resolves this-week across the year boundary", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("this-week", new Date(2025, 11, 31)),
      [
        [2025, 11, 29],
        [2026, 0, 4],
      ],
    );
  });

  it("resolves last-week to the previous Monday-Sunday week", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("last-week", AFTERNOON_WEDNESDAY),
      [
        [2026, 0, 5],
        [2026, 0, 11],
      ],
    );
  });

  it("resolves this-month to the complete calendar month", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("this-month", new Date(2026, 0, 15)),
      [
        [2026, 0, 1],
        [2026, 0, 31],
      ],
    );
  });

  it("includes days after today in this-month", () => {
    const [start, end] = computeDateRangePeriod(
      "this-month",
      new Date(2026, 0, 15),
    );

    expect(start.getTime()).toBeLessThan(new Date(2026, 0, 15).getTime());
    expect(end.getTime()).toBeGreaterThan(new Date(2026, 0, 15).getTime());
  });

  it("resolves this-month from the last day of the month", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("this-month", new Date(2026, 0, 31)),
      [
        [2026, 0, 1],
        [2026, 0, 31],
      ],
    );
  });

  it("resolves this-month to 28 days in non-leap February and 29 in leap February", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("this-month", new Date(2026, 1, 28)),
      [
        [2026, 1, 1],
        [2026, 1, 28],
      ],
    );
    expectRangeToEqualDays(
      computeDateRangePeriod("this-month", new Date(2028, 1, 25)),
      [
        [2028, 1, 1],
        [2028, 1, 29],
      ],
    );
  });

  it("resolves last-month across the year boundary to December of the previous year", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("last-month", new Date(2026, 0, 14)),
      [
        [2025, 11, 1],
        [2025, 11, 31],
      ],
    );
  });

  it("resolves last-month from a month-end reference date", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("last-month", new Date(2026, 0, 31)),
      [
        [2025, 11, 1],
        [2025, 11, 31],
      ],
    );
  });

  it("resolves last-month to the previous month matching its exact length", () => {
    expectRangeToEqualDays(
      computeDateRangePeriod("last-month", new Date(2026, 2, 5)),
      [
        [2026, 1, 1],
        [2026, 1, 28],
      ],
    );
    expectRangeToEqualDays(
      computeDateRangePeriod("last-month", new Date(2028, 2, 5)),
      [
        [2028, 1, 1],
        [2028, 1, 29],
      ],
    );
  });

  it("keeps every bound at local midnight", () => {
    const periods: QuickPeriod[] = [
      "today",
      "yesterday",
      "this-week",
      "last-week",
      "this-month",
      "last-month",
    ];

    for (const period of periods) {
      const [start, end] = computeDateRangePeriod(period, AFTERNOON_WEDNESDAY);

      for (const bound of [start, end]) {
        expect(bound.getHours()).toBe(0);
        expect(bound.getMinutes()).toBe(0);
        expect(bound.getSeconds()).toBe(0);
        expect(bound.getMilliseconds()).toBe(0);
      }
    }
  });

  it("constructs bounds from local calendar components, not UTC", () => {
    const [start, end] = computeDateRangePeriod("today", AFTERNOON_WEDNESDAY);

    expect(start.getTime()).toBe(new Date(2026, 0, 14).getTime());
    expect(end.getTime()).toBe(new Date(2026, 0, 14).getTime());
  });
});
