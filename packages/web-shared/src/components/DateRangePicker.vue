<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from "vue";

import { giTiempoDatePickerPt } from "@gitiempo/web-config/theme";
import Button from "primevue/button";
import DatePicker from "primevue/datepicker";
import {
  computeDateRangePeriod,
  QUICK_PERIODS,
  type DateRange,
  type QuickPeriod,
} from "../date-range-periods";
import {
  DATE_RANGE_PICKER_DEBOUNCE_MS,
  useDateRangePicker,
} from "../use-date-range-picker";
import {
  normalizeReportDateRangeValue,
  type ReportDatePickerRangeValue,
  type ReportFilterDateRange,
} from "../validation/report-filter-form";

defineOptions({ name: "DateRangePicker" });

const props = withDefaults(
  defineProps<{
    ariaDescribedby?: string;
    ariaLabel?: string;
    disabled?: boolean;
    fluid?: boolean;
    inputId?: string;
    invalid?: boolean;
    modelValue?: DateRange | null;
    placeholder?: string;
  }>(),
  {
    ariaDescribedby: undefined,
    ariaLabel: undefined,
    disabled: false,
    fluid: true,
    inputId: undefined,
    invalid: false,
    modelValue: null,
    placeholder: undefined,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: DateRange | null];
}>();

const INVALID_RANGE_MESSAGE = "End date must be on or after the start date.";

// Raw mirror of the DatePicker's own model ([start, null] partial states
// included). Keeping the partial state local preserves PrimeVue's two-click
// range flow: the parent would otherwise feed the normalized single-day value
// back in and the next click would restart the range instead of completing it.
// The normalized value is emitted to the parent through the debounce instead.
const pickerValue = ref<ReportFilterDateRange>(null);
const invalidMessage = ref<string | null>(null);

// The preset slot renders inside the flex calendar header; wrapping lets the
// preset bar take its own full-width row above the month navigator row.
// aria-describedby reaches the inner input through the pcInputText
// passthrough — the DatePicker has no first-class prop for it, and it is only
// attached when a parent form wires its validation message.
const pickerPt = computed(() => ({
  ...giTiempoDatePickerPt,
  header: { class: "flex-wrap" },
  ...(props.ariaDescribedby
    ? {
        pcInputText: {
          root: {
            ...giTiempoDatePickerPt.pcInputText.root,
            "aria-describedby": props.ariaDescribedby,
          },
        },
      }
    : {}),
}));

function rawFromRange(range: DateRange | null): ReportFilterDateRange {
  return range ? [range[0], range[1]] : null;
}

function dateRangesEqual(a: DateRange | null, b: DateRange | null): boolean {
  if (!a || !b) {
    return a === b;
  }
  return a[0].getTime() === b[0].getTime() && a[1].getTime() === b[1].getTime();
}

// Guards against parent-driven values holding non-Date entries or Invalid
// Dates (e.g. leaked from a parsing helper): they would throw RangeError once
// converted to ISO boundaries downstream. Null stays valid.
function isValidDate(date: unknown): date is Date {
  return date instanceof Date && !Number.isNaN(date.getTime());
}

function isValidRange(value: DateRange | null): boolean {
  if (!value) {
    return true;
  }
  return isValidDate(value[0]) && isValidDate(value[1]);
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingRangeEmit: DateRange | null = null;
// Tracks the effective range the parent holds (initial value, echoes of our
// emissions, and external parent-driven changes) as the dedupe basis for
// future emissions and for restore/close normalization.
const lastEmittedValue = ref<DateRange | null>(null);

function scheduleRangeEmit(value: DateRange | null): void {
  pendingRangeEmit = value;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(flushPendingRangeEmit, DATE_RANGE_PICKER_DEBOUNCE_MS);
}

// Drops an in-flight emission; used on Cancel and when an external value
// replaces an in-progress selection.
function cancelPendingRangeEmit(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  pendingRangeEmit = null;
}

// Emits the latest selection immediately. Runs when the debounce settles and
// when the overlay closes, so a selection made just before dismissal is never
// lost.
function flushPendingRangeEmit(): void {
  if (debounceTimer === null) {
    return;
  }
  clearTimeout(debounceTimer);
  debounceTimer = null;
  commitRangeEmit(pendingRangeEmit);
  pendingRangeEmit = null;
}

function commitRangeEmit(value: DateRange | null): void {
  // Dedupe against both bases: the last value we pushed (rapid reselection of
  // the same range before the parent echoes) and the parent's live value (an
  // unchanged effective range, e.g. echoing back our own emission, must not
  // re-emit).
  const duplicated =
    dateRangesEqual(value, lastEmittedValue.value) ||
    dateRangesEqual(value, props.modelValue ?? null);
  if (duplicated) {
    return;
  }
  lastEmittedValue.value = value;
  emit("update:modelValue", value);
}

function applyRangeFromPicker(raw: ReportFilterDateRange): void {
  const start = raw?.[0] ?? null;
  const end = raw?.[1] ?? null;

  if (!start) {
    invalidMessage.value = null;
    scheduleRangeEmit(null);
    return;
  }

  if (end && start.getTime() > end.getTime()) {
    invalidMessage.value = INVALID_RANGE_MESSAGE;
    return;
  }

  invalidMessage.value = null;
  // A partial selection applies as a single-day range; the raw mirror stays
  // partial so the next click completes the two-click range.
  scheduleRangeEmit([start, end ?? start]);
}

function onPickerUpdate(value: unknown): void {
  pickerValue.value = normalizeReportDateRangeValue(
    value as ReportDatePickerRangeValue,
  );
  applyRangeFromPicker(pickerValue.value);
}

function applyPreset(period: QuickPeriod): void {
  const [start, end] = computeDateRangePeriod(period);
  invalidMessage.value = null;
  pickerValue.value = [start, end];
  scheduleRangeEmit([start, end]);
}

const rangePicker = useDateRangePicker();

// PrimeVue hands focus to its own overlay controls when the picker opens, so
// immediate typed input can land on overlay buttons instead of the field.
// Hand focus back to the input once the overlay is up.
function handleShow(): void {
  nextTick(() => {
    const input = rangePicker.datePickerRef.value?.$el?.querySelector("input");
    if (input instanceof HTMLInputElement) {
      input.focus();
    }
  });
}

// Parent-driven changes (saved views, external resets) flow in whenever they
// differ from the last emitted value; echoes of our own emissions are ignored.
watch(
  () => props.modelValue,
  (value) => {
    const range = value ?? null;
    if (!isValidRange(range)) {
      return;
    }
    if (dateRangesEqual(range, lastEmittedValue.value)) {
      return;
    }
    cancelPendingRangeEmit();
    invalidMessage.value = null;
    pickerValue.value = rawFromRange(range);
    lastEmittedValue.value = range;
  },
  { immediate: true },
);

function handleHide(): void {
  flushPendingRangeEmit();
  invalidMessage.value = null;
  // Re-normalize the raw mirror to the effective range so a session closed
  // mid-selection shows the complete applied range the next time the overlay
  // opens.
  pickerValue.value = rawFromRange(lastEmittedValue.value);
}

const activePeriod = computed<QuickPeriod | null>(() => {
  const raw = pickerValue.value;
  const start = raw?.[0] ?? null;
  const end = raw?.[1] ?? null;
  if (!start || !end) {
    return null;
  }

  for (const { value } of QUICK_PERIODS) {
    const [presetStart, presetEnd] = computeDateRangePeriod(value);
    if (
      presetStart.getTime() === start.getTime() &&
      presetEnd.getTime() === end.getTime()
    ) {
      return value;
    }
  }
  return null;
});

function getPresetButtonClass(period: QuickPeriod): string {
  return activePeriod.value === period
    ? "bg-accent-tint text-brand"
    : "text-text-muted hover:bg-accent-tint/50";
}

onUnmounted(cancelPendingRangeEmit);
</script>

<template>
  <DatePicker
    :ref="rangePicker.datePickerRef"
    :aria-label="ariaLabel"
    :disabled="disabled"
    :fluid="fluid"
    :input-id="inputId"
    :invalid="invalid"
    :model-value="pickerValue"
    :placeholder="placeholder"
    :pt="pickerPt"
    selection-mode="range"
    date-format="M d, yy"
    icon-display="input"
    manual-input
    show-button-bar
    show-clear
    show-icon
    @hide="handleHide"
    @show="handleShow"
    @update:model-value="onPickerUpdate"
  >
    <template #header>
      <div
        class="flex w-full flex-wrap gap-1 p-2"
        data-testid="date-range-preset-bar"
      >
        <Button
          v-for="period in QUICK_PERIODS"
          :key="period.value"
          :aria-pressed="activePeriod === period.value"
          :class="getPresetButtonClass(period.value)"
          :data-testid="`date-range-preset-${period.value}`"
          :label="period.label"
          class="min-h-[44px] px-2 text-xs"
          severity="secondary"
          size="small"
          variant="text"
          @click="applyPreset(period.value)"
        />
      </div>
    </template>
    <template #buttonbar>
      <small
        v-if="invalidMessage"
        class="text-destructive text-xs"
        data-testid="date-range-invalid-message"
      >
        {{ invalidMessage }}
      </small>
      <Button
        class="ms-auto min-h-[36px]"
        data-testid="date-range-cancel"
        label="Cancel"
        severity="secondary"
        size="small"
        variant="text"
        @click="rangePicker.handleCancel"
      />
    </template>
  </DatePicker>
</template>
