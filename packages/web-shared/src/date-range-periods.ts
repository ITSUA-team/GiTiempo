/**
 * Quick-period shortcuts resolved to absolute date ranges in the user's local
 * calendar. Bounds are built from the shared local-calendar helpers in
 * `./time` (date-fns based local component arithmetic — equivalent to the
 * previous hand-rolled `new Date(y, m, d [+ n])` math, including around DST
 * transitions since both operate on local date components) and land exactly
 * on local midnight (00:00:00.000); callers convert them to ISO boundaries
 * as needed.
 */

import {
  addLocalDays,
  nextLocalMonthStart,
  startOfLocalDay,
  startOfLocalIsoWeek,
  startOfLocalMonth,
} from "./time";

export type QuickPeriod =
  | "today"
  | "yesterday"
  | "this-week"
  | "last-week"
  | "this-month"
  | "last-month";

/** [start, end] where both bounds are local midnights of the range days. */
export type DateRange = [Date, Date];

/**
 * [start, end] where either bound may be open (null): the shape deep-link
 * URLs can carry when only one of the two bounds is set. Pickers accept this
 * as input display state and emit it back on Cancel to restore an
 * open-ended parent filter; selections emit complete `DateRange` tuples.
 */
export type DateRangeValue = [Date | null, Date | null] | null;

export const QUICK_PERIODS: { value: QuickPeriod; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "this-week", label: "This week" },
  { value: "last-week", label: "Last week" },
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
];

/**
 * Resolves a quick period to [start, end] local-calendar bounds. Weeks run
 * Monday through Sunday; months run from the first through the last day.
 * "this-*" periods select the full calendar period, including days that fall
 * after the reference date.
 */
export function computeDateRangePeriod(
  period: QuickPeriod,
  now: Date = new Date(),
): DateRange {
  const today = startOfLocalDay(now);

  switch (period) {
    case "today":
      return [today, today];
    case "yesterday": {
      const yesterday = addLocalDays(today, -1);
      return [yesterday, yesterday];
    }
    case "this-week": {
      const weekStart = startOfLocalIsoWeek(today);
      return [weekStart, addLocalDays(weekStart, 6)];
    }
    case "last-week": {
      const lastWeekStart = addLocalDays(startOfLocalIsoWeek(today), -7);
      return [lastWeekStart, addLocalDays(lastWeekStart, 6)];
    }
    case "this-month": {
      const monthStart = startOfLocalMonth(now);
      return [monthStart, addLocalDays(nextLocalMonthStart(now), -1)];
    }
    case "last-month": {
      const lastMonthEnd = addLocalDays(startOfLocalMonth(now), -1);
      return [startOfLocalMonth(lastMonthEnd), lastMonthEnd];
    }
  }
}
