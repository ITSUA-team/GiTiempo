<script setup lang="ts">
import {
  computed,
  nextTick,
  ref,
  watch,
  type ComponentPublicInstance,
} from "vue";

import { giTiempoDatePickerPt } from "@gitiempo/web-config/theme";
import Button from "primevue/button";
import DatePicker from "primevue/datepicker";
import Message from "primevue/message";
import {
  computeDateRangePeriod,
  QUICK_PERIODS,
  type DateRange,
  type DateRangeValue,
  type QuickPeriod,
} from "../date-range-periods";
import { useDateRangePicker } from "../use-date-range-picker";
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
    // Open-ended bounds ([start, null] / [null, end]) are accepted as
    // input-only display state; this component still emits only complete
    // DateRange values or null.
    modelValue?: DateRangeValue;
    placeholder?: string;
    required?: boolean;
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
    required: false,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: DateRange | null];
}>();

const INVALID_RANGE_MESSAGE = "End date must be on or after the start date.";
const CLEAR_BUTTON_LABEL = "Clear date range";
const FALLBACK_INVALID_MESSAGE_ID = "date-range-picker-invalid-message";
// Fallback scroll cap for the body-appended panel: never taller than the
// viewport and always scrollable. fitPanelToViewport() sets an exact cap per
// open based on the real space around the anchor input.
const PANEL_OVERFLOW_STYLE = {
  maxHeight: "calc(100dvh - 2rem)",
  overflowY: "auto",
} as const;

// Draft mirror of the DatePicker's own model ([start, null] partial states
// included). Every selection — calendar click, preset, clear, typed Enter —
// stays in this draft until Confirm: the parent is not updated while the
// user works, and Cancel or dismissal reverts the draft to the snapshot
// taken when the overlay opened. The partial mirror stays to preserve
// PrimeVue's two-click range flow: feeding the normalized single-day value
// back in would make the next click restart the range instead of completing
// it. The normalized value reaches the parent only through Confirm.
const pickerValue = ref<ReportFilterDateRange>(null);
// The applied raw mirror captured when the overlay opens. It is the revert
// basis for Cancel and dismissal and the "unchanged" basis that keeps
// Confirm disabled while nothing was touched; external parent-driven
// changes refresh it so Cancel reverts to the value currently applied.
const snapshotValue = ref<ReportFilterDateRange>(null);
// Distinguishes confirm/cancel-initiated closes from dismissal
// (click-outside, Escape). PrimeVue fires @hide after the close started, and
// the button paths already committed or reverted the draft themselves; a
// plain dismissal must revert the draft instead. Reset on show because a
// Confirm on an already-closed overlay produces no hide.
let isClosingViaButton = false;

const invalidMessage = ref<string | null>(null);

const rangePicker = useDateRangePicker();

const overlayIsOpen = computed(() => getPickerInternals()?.overlayVisible ?? false);

const invalidMessageId = computed(() =>
  props.inputId
    ? `${props.inputId}-date-range-error`
    : FALLBACK_INVALID_MESSAGE_ID,
);

// Slot-rendered clear action: the theme + shared PT position it absolutely at
// the input's end, so the exact class set from the default icon rendering is
// recreated here (the clearicon slot receives no class worth forwarding).
const clearIconClasses = `${
  giTiempoDatePickerPt.clearIcon.class
} mt-0 h-7 w-7 top-1/2 -translate-y-1/2`;

// PrimeVue sets the body-appended overlay's position after the whole content
// renders, so a tall panel can start above the viewport on small screens when
// the page is scrolled. Capping and scrolling the panel plus keeping the
// quick-period presets sticky inside it keeps Today / This month reachable.
const pickerPt = computed(() => ({
  ...giTiempoDatePickerPt,
  header: { class: "flex-wrap sticky top-0 z-10 bg-surface-primary" },
  panel: {
    class: giTiempoDatePickerPt.panel.class,
    style: PANEL_OVERFLOW_STYLE,
  },
  pcInputText: {
    root: {
      ...giTiempoDatePickerPt.pcInputText.root,
      // PrimeVue renders inputmode="none" on the inner input, which asks
      // mobile browsers to suppress the software keyboard even though manual
      // input is enabled. manual-input only makes sense with a keyboard.
      inputmode: "text",
      onKeydown: handleRangeInputKeydown,
      "aria-required": props.required ? "true" : undefined,
      ...(describedbyForInput.value
        ? { "aria-describedby": describedbyForInput.value }
        : {}),
    },
  },
}));

const describedbyForInput = computed(() => {
  const ids = [
    props.ariaDescribedby,
    invalidMessage.value !== null && overlayIsOpen.value
      ? invalidMessageId.value
      : undefined,
  ].filter((id): id is string => Boolean(id));
  return ids.length > 0 ? ids.join(" ") : undefined;
});

const isFieldInvalid = computed(
  () => props.invalid || invalidMessage.value !== null,
);
const hasRangeSelected = computed(() => pickerValue.value !== null);

// Preset bounds land on local midnight while invoice flows may rebuild the
// same billing days from noon timestamps; comparing day keys keeps those
// variants equal for dedupe, echo detection, and preset highlighting.
function toLocalDayKey(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return toLocalDayKey(a) === toLocalDayKey(b);
}

// One bound may be open (null) in parent-held values; null pairs never enter
// the day-key comparison and null never compares equal to a concrete day.
function sameOrNullDay(a: Date | null, b: Date | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return toLocalDayKey(a) === toLocalDayKey(b);
}

function dateRangesEqual(a: DateRangeValue, b: DateRangeValue): boolean {
  if (!a || !b) {
    return a === b;
  }
  return sameOrNullDay(a[0], b[0]) && sameOrNullDay(a[1], b[1]);
}

function toRawMirror(range: DateRangeValue): ReportFilterDateRange {
  if (!range) {
    return null;
  }

  const [start, end] = range;

  if (!start && !end) {
    return null;
  }

  if (start && end) {
    // An equal start and end renders once in the closed field; a partial
    // mirror keeps PrimeVue's range formatter from repeating the date. The
    // emitted value still carries the complete [start, end] tuple.
    return isSameLocalDay(start, end) ? [start, null] : [start, end];
  }

  // Open-ended deep-link bounds display without inventing the other side: a
  // lone lower bound keeps PrimeVue's partial state so the next click
  // completes the range, and a lone upper bound shows its final day as the
  // sole selected date because PrimeVue has no end-only selection state.
  return [start ?? end, null];
}

// Guards against parent-driven values holding non-Date entries or Invalid
// Dates (e.g. leaked from a parsing helper): they would throw RangeError once
// converted to ISO boundaries downstream. Null stays valid.
function isValidDate(date: unknown): date is Date {
  return date instanceof Date && !Number.isNaN(date.getTime());
}

// Model-boundary guard for parent-held values: each bound may be open (null),
// but any present bound must be a valid Date — the same posture complete
// ranges get, since both shapes flow into the display mirror.
function isValidRangeValue(value: DateRangeValue): boolean {
  if (!value) {
    return true;
  }
  const [start, end] = value;
  return (
    (start === null || isValidDate(start)) &&
    (end === null || isValidDate(end))
  );
}

// Tracks the last confirmed range the parent holds (our emissions echoed
// back and external parent-driven changes) as the dedupe basis for future
// emissions; open-ended live bounds reset it to null until something
// complete is applied.
const lastEmittedValue = ref<DateRange | null>(null);

// The applied raw mirror: the last confirmed emission is the freshest basis;
// while the parent still holds an open-ended bound (nothing complete was
// emitted yet), its live value stands in so the display survives reopening.
function appliedRawMirror(): ReportFilterDateRange {
  const applied: DateRangeValue =
    lastEmittedValue.value ?? props.modelValue ?? null;
  return isValidRangeValue(applied) ? toRawMirror(applied) : null;
}

type DraftResolution = DateRange | null | "invalid";

// Resolves the draft mirror into the complete value Confirm would apply: a
// partial [start, null] completes as a single-day range, and null is a
// clear. A draft without a start bound cannot resolve (Confirm stays
// disabled) — no confirmed emission ever holds a lone upper bound.
const confirmValue = computed<DraftResolution>(() => {
  const raw = pickerValue.value;
  if (raw === null) {
    return null;
  }
  const start = raw[0];
  const end = raw[1];
  if (
    start === null ||
    !isValidDate(start) ||
    (end !== null && !isValidDate(end))
  ) {
    return "invalid";
  }
  if (end !== null && start.getTime() > end.getTime()) {
    return "invalid";
  }
  // A partial selection confirms as a single-day range; the draft mirror
  // stays partial so another click completes the two-click range.
  return [start, end ?? start];
});

const isDraftDirty = computed(() =>
  !dateRangesEqual(pickerValue.value, snapshotValue.value),
);

// Confirm stays disabled until the user touches the draft and while the
// draft cannot resolve into a complete emission.
const isConfirmDisabled = computed(
  () => confirmValue.value === "invalid" || !isDraftDirty.value,
);

function commitRangeEmit(value: DateRange | null): void {
  // Dedupe against both bases: the last complete range we pushed (rapid
  // reselection of the same range before the parent echoes) and the parent's
  // live value (an unchanged effective range, e.g. echoing back our own
  // emission, must not re-emit). A null last-emitted value is not a parent
  // state here: open-ended bounds arrive as partial live values and never as
  // emissions, so only the live value may suppress — otherwise a Clear on an
  // open-ended filter would be swallowed.
  const mirrored = lastEmittedValue.value;
  const duplicated =
    (mirrored !== null && dateRangesEqual(value, mirrored)) ||
    dateRangesEqual(value, props.modelValue ?? null);
  if (duplicated) {
    return;
  }
  lastEmittedValue.value = value;
  emit("update:modelValue", value);
}

function onPickerUpdate(value: unknown): void {
  const raw = normalizeReportDateRangeValue(value as ReportDatePickerRangeValue);
  const start = raw?.[0] ?? null;
  const end = raw?.[1] ?? null;

  if (start && end && start.getTime() > end.getTime()) {
    // Calendar clicks never emit inverted ranges (PrimeVue restarts the
    // selection instead), so guarding here keeps any other source from
    // corrupting the draft; the picker reverts to the applied snapshot.
    invalidMessage.value = INVALID_RANGE_MESSAGE;
    pickerValue.value = snapshotValue.value;
    return;
  }

  // A valid selection only updates the draft: the parent learns about it
  // through Confirm, and the invalid-message state resets for the corrected
  // range.
  invalidMessage.value = null;
  pickerValue.value = raw;
}

function applyPreset(period: QuickPeriod): void {
  const [start, end] = computeDateRangePeriod(period);
  invalidMessage.value = null;
  pickerValue.value = [start, end];
}

// The inline clear affordance clears the draft only: the applied value stays
// until Confirm, and the overlay stays open so the Clear → Confirm flow
// completes inside one session. PrimeVue's clearCallback is deliberately not
// invoked — the real onClearClick closes the overlay, ending the draft
// session before Confirm can apply it.
function handleClearDraft(): void {
  invalidMessage.value = null;
  pickerValue.value = null;
}

function handleConfirm(): void {
  const value = confirmValue.value;
  if (value === "invalid") {
    return;
  }
  isClosingViaButton = true;
  invalidMessage.value = null;
  // Re-normalize the draft to the applied mirror so a session confirmed with
  // a partial selection shows the complete single-day range on reopen, once.
  pickerValue.value = toRawMirror(value);
  commitRangeEmit(value);
  rangePicker.closeOverlay();
}

function handleCancel(): void {
  isClosingViaButton = true;
  invalidMessage.value = null;
  // Revert the draft to the snapshot taken at open, then follow the shared
  // close-date-picker-overlay contract: focus is applied while the panel is
  // open so the input's showOnFocus handler cannot reopen it, and the close
  // follows after.
  pickerValue.value = snapshotValue.value;
  rangePicker.focusOverlayInput();
  rangePicker.closeOverlay();
}

function handleShow(): void {
  // A button-close on an already-closed overlay produces no hide, so the
  // closing marker is reset whenever a new session starts.
  isClosingViaButton = false;
  snapshotValue.value = appliedRawMirror();
  // PrimeVue hands focus to its own overlay controls when the picker opens, so
  // immediate typed input can land on overlay buttons instead of the field.
  // Hand focus back to the input once the overlay is up.
  nextTick(() => {
    const input = rangePicker.datePickerRef.value?.$el?.querySelector("input");
    if (input instanceof HTMLInputElement) {
      input.focus();
    }
    fitPanelToViewport();
  });
}

/**
 * Focused access to the real DatePicker instance's value plumbing. PrimeVue
 * v4 uses Options API without an `expose` whitelist, so `data()` properties
 * and methods are available on the public instance.
 */
interface DatePickerValueInternals extends ComponentPublicInstance {
  formatValue(value: unknown): string;
  overlay: unknown;
  overlayVisible: boolean;
  parseValue(text: string): unknown;
  rawValue: unknown;
}

function getPickerInternals(): DatePickerValueInternals | null {
  const instance = rangePicker.datePickerRef.value;
  return instance ? (instance as unknown as DatePickerValueInternals) : null;
}

// PrimeVue drops a typed inverted range before update:modelValue
// (isValidSelection requires end >= start), so the field keeps showing the
// unapplied text until blur. Reacting to the commit gesture keeps the last
// valid selection in place and surfaces why the typed range was refused.
function parseTypedRange(text: string): ReportFilterDateRange {
  const internals = getPickerInternals();
  if (!internals) {
    return null;
  }
  try {
    return normalizeReportDateRangeValue(
      internals.parseValue(text) as ReportDatePickerRangeValue,
    );
  } catch {
    return null;
  }
}

function restorePickerText(input: HTMLInputElement): void {
  const internals = getPickerInternals();
  if (!internals) {
    return;
  }
  input.value = internals.formatValue(internals.rawValue) ?? "";
}

function handleRangeInputKeydown(event: Event): void {
  const input = event.target instanceof HTMLInputElement ? event.target : null;
  if (
    !input ||
    !(event instanceof KeyboardEvent) ||
    event.key !== "Enter" ||
    input.value.trim() === ""
  ) {
    return;
  }

  const typed = parseTypedRange(input.value.trim());
  if (!typed) {
    return;
  }

  const [start, end] = typed;
  if (start && end && start.getTime() > end.getTime()) {
    invalidMessage.value = INVALID_RANGE_MESSAGE;
    restorePickerText(input);
    return;
  }

  // Enter commits the typed draft exactly like Confirm: through the same
  // complete-range normalization and dedupe, then the overlay closes.
  invalidMessage.value = null;
  pickerValue.value = typed;
  handleConfirm();
}

// PrimeVue flips the panel above the input when the space below is too small
// and then positions it in document coordinates, so on a scrolled page the
// panel can start above the viewport. Capping the panel to the larger of the
// spaces above and below the input keeps either flip inside the viewport;
// overflow inside the panel then handles the rest.
function fitPanelToViewport(): void {
  const internals = getPickerInternals();
  const panel = internals?.overlay;
  const anchor = internals?.$el;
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

  const gutter = 8;
  const aboveSpace = Math.floor(anchorRect.top - gutter);
  const belowSpace = Math.floor(
    window.innerHeight - anchorRect.bottom - gutter,
  );
  const fittedHeight = Math.max(aboveSpace, belowSpace);
  if (fittedHeight > 0) {
    panel.style.maxHeight = `${fittedHeight}px`;
  }
}

// Parent-driven changes (saved views, external resets) flow in whenever they
// differ from the last confirmed value; echoes of our own emissions are
// ignored and never touch the draft. An external change is authoritative: it
// replaces any in-progress draft, becomes the new applied basis, and refreshes
// the snapshot so Cancel reverts to the value actually applied now.
// Open-ended parent bounds ([start, null] / [null, end]) are input-only: they
// map into the display mirror and never emit, and they reset the confirmed
// basis to null because no complete range applies until the user selects one.
watch(
  () => props.modelValue,
  (value) => {
    const range: DateRangeValue = value ?? null;
    if (!isValidRangeValue(range)) {
      return;
    }
    const isEcho = dateRangesEqual(range, lastEmittedValue.value);
    if (isEcho) {
      return;
    }
    invalidMessage.value = null;
    const [start, end] = range ?? [null, null];
    lastEmittedValue.value = start && end ? [start, end] : null;
    const mirror = toRawMirror(range);
    pickerValue.value = mirror;
    snapshotValue.value = mirror;
  },
  { immediate: true },
);

function handleHide(): void {
  if (isClosingViaButton) {
    // Confirm already committed the draft, or Cancel already reverted it:
    // only the closing marker and the feedback reset are left to do.
    isClosingViaButton = false;
    invalidMessage.value = null;
    return;
  }
  // Dismissal (click-outside, Escape) never applies the draft: exactly like
  // Cancel, the picker reverts to the snapshot taken when the overlay opened.
  invalidMessage.value = null;
  pickerValue.value = snapshotValue.value;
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
      toLocalDayKey(presetStart) === toLocalDayKey(start) &&
      toLocalDayKey(presetEnd) === toLocalDayKey(end)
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
</script>

<template>
  <DatePicker
    :ref="rangePicker.datePickerRef"
    :aria-label="ariaLabel"
    :disabled="disabled"
    :fluid="fluid"
    :input-id="inputId"
    :invalid="isFieldInvalid"
    :model-value="pickerValue"
    :placeholder="placeholder"
    :pt="pickerPt"
    :required="required"
    date-format="M d, yy"
    icon-display="input"
    manual-input
    selection-mode="range"
    show-button-bar
    show-clear
    show-icon
    @hide="handleHide"
    @show="handleShow"
    @update:model-value="onPickerUpdate"
  >
    <template #clearicon>
      <Button
        v-if="hasRangeSelected"
        :aria-label="CLEAR_BUTTON_LABEL"
        :class="clearIconClasses"
        icon="pi pi-times"
        rounded
        severity="secondary"
        size="small"
        variant="text"
        @click="handleClearDraft"
      />
    </template>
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
      <div
        v-if="invalidMessage !== null && overlayIsOpen"
        :id="invalidMessageId"
        class="min-w-0 flex-1"
        data-testid="date-range-invalid-message"
      >
        <Message
          severity="error"
          size="small"
          :closable="false"
        >
          {{ invalidMessage }}
        </Message>
      </div>
      <Button
        class="ms-auto min-h-[36px]"
        data-testid="date-range-cancel"
        label="Cancel"
        severity="secondary"
        size="small"
        variant="text"
        @click="handleCancel"
      />
      <Button
        :disabled="isConfirmDisabled"
        class="min-h-[36px]"
        data-testid="date-range-confirm"
        label="Confirm"
        size="small"
        @click="handleConfirm"
      />
    </template>
  </DatePicker>
</template>
