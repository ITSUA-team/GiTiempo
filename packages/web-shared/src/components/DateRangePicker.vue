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
    // Open-ended bounds ([start, null] / [null, end]) are accepted as input
    // display state and re-emitted on Cancel to restore an open-ended filter
    // the parent previously held.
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
  "update:modelValue": [value: DateRangeValue];
}>();

const INVALID_RANGE_MESSAGE = "End date must be on or after the start date.";
const REVERSED_CLICK_MESSAGE =
  "Click a date on or after the selected start, or clear the picker to start a new range.";
const INVALID_INPUT_MESSAGE = "Enter a valid date range.";
const CLEAR_BUTTON_LABEL = "Clear date range";
const FALLBACK_INVALID_MESSAGE_ID = "date-range-picker-invalid-message";
// Fallback scroll cap for the body-appended panel: never taller than the
// viewport and always scrollable. fitPanelToViewport() sets an exact cap per
// open based on the real space around the anchor input.
const PANEL_OVERFLOW_STYLE = {
  maxHeight: "calc(100dvh - 2rem)",
  overflowY: "auto",
} as const;

// Live-apply mirror of the DatePicker's own model ([start, null] partial
// states included). Complete selections — the completing calendar click, a
// preset, a parseable typed range, Clear — emit update:modelValue
// immediately. A partial [start, null] stays pending: it keeps PrimeVue's
// two-click range flow alive (feeding the normalized single-day value back
// in would restart the range instead of completing it), renders a single-day
// value once, and reaches the parent only through the Confirm/dismissal
// flush.
const pickerValue = ref<ReportFilterDateRange>(null);
// Pre-open applied state captured when the overlay opens. Cancel reverts the
// display to snapshotValue and re-emits snapshotEmitValue; external
// parent-driven changes refresh both while the overlay stays open so Cancel
// reverts to the value actually applied now.
const snapshotValue = ref<ReportFilterDateRange>(null);
// The emission Cancel can re-apply: null for a pre-open clear, the complete
// tuple, or an open-ended [start, null] / [null, end] when the pre-open value
// held open-ended bounds (e.g. a Time Entries URL with only dateFrom).
const snapshotEmitValue = ref<DateRangeValue>(null);
// Distinguishes confirm/cancel-initiated closes from dismissal
// (click-outside, Escape). PrimeVue fires @hide after the close started, and
// the button paths already flushed or reverted themselves; a plain dismissal
// must flush the pending partial and keep the applied value instead. Reset
// on show because a button-close on an already-closed overlay produces no
// hide.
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
      // The clear glyph (end-[31px] plus its centered position in the 28px
      // button) spans ~38-52px from the field's end, hugging the calendar
      // icon; 56px keeps value text 4px clear of the glyph without any
      // opaque backing. PrimeVue's base rule that should reserve this strip
      // targets a selector (.p-n) this @primeuix/styles build never renders,
      // so the reservation is explicit here. Keep in sync with
      // INPUT_NON_TEXT_PX in use-report-date-picker-width.ts.
      class: `${giTiempoDatePickerPt.pcInputText.root.class} pe-[56px]`,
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
// The clear button must stay mounted while hidden (v-show in the template):
// PrimeVue renders its default TimesIcon fallback whenever the #clearicon
// slot yields no content, so unmounting our button on an empty field would
// trade it for the default gray glyph.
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

// Tracks the last value the parent holds (our emissions echoed back and
// external parent-driven changes) as the dedupe basis for future emissions;
// open-ended live bounds are tracked as-is until something complete is applied.
const lastEmittedValue = ref<DateRangeValue>(null);

// The applied raw mirror: the last complete emission is the freshest basis;
// while the parent still holds an open-ended bound (nothing complete was
// emitted yet), its live value stands in so the display survives reopening.
function appliedRawMirror(): ReportFilterDateRange {
  const applied: DateRangeValue =
    lastEmittedValue.value ?? props.modelValue ?? null;
  return isValidRangeValue(applied) ? toRawMirror(applied) : null;
}

// Maps a parent-held applied value to the emission Cancel can re-apply:
// null for a clear, the tuple as-is for both complete and open-ended bounds.
function resolveSnapshotEmit(range: DateRangeValue): DateRangeValue {
  if (!range || (!range[0] && !range[1])) {
    return null;
  }
  return range;
}

function commitRangeEmit(value: DateRangeValue): void {
  // Dedupe against the last value we pushed: rapid reselection of the same
  // range before the parent echoes, restored presets of already applied days,
  // and Cancel restores of an unchanged snapshot must not re-emit. The model
  // watcher keeps lastEmittedValue in sync with the parent's current value
  // (echoes skip, external changes re-base it), so this one basis also covers
  // externally applied values. Checking props.modelValue here instead would
  // race the parent's delayed prop update.
  if (dateRangesEqual(value, lastEmittedValue.value)) {
    return;
  }
  lastEmittedValue.value = value;
  emit("update:modelValue", value);
}

// Applies a complete selection: emits it live through the dedupe and mirrors
// it for display. A same-day pair keeps the partial mirror so the formatter
// renders the single day once and the next click extends the range instead
// of restarting it.
function applyCompleteRange(start: Date, end: Date): void {
  commitRangeEmit([start, end]);
  pickerValue.value = toRawMirror([start, end]);
}

// Confirm and dismissal flush a user-made pending partial as a single-day
// range. A partial that equals the pre-open mirror is parent-held applied
// state (a single-day display or an open-ended bound), not a pending
// selection — flushing it would mutate the parent the user never touched.
function flushPendingPartial(): void {
  const raw = pickerValue.value;
  const start = raw?.[0] ?? null;
  if (
    !start ||
    !isValidDate(start) ||
    raw?.[1] !== null ||
    dateRangesEqual(raw, snapshotValue.value)
  ) {
    return;
  }
  commitRangeEmit([start, start]);
  // The mirror stays partial so the single-day range keeps rendering once.
}

function onPickerUpdate(value: unknown): void {
  const raw = normalizeReportDateRangeValue(value as ReportDatePickerRangeValue);
  const start = raw?.[0] ?? null;
  const end = raw?.[1] ?? null;

  if (start && end && start.getTime() > end.getTime()) {
    // Calendar clicks never emit inverted ranges (PrimeVue restarts the
    // selection instead), so guarding here keeps any other source from
    // corrupting the applied state; the picker reverts to the snapshot.
    invalidMessage.value = INVALID_RANGE_MESSAGE;
    pickerValue.value = snapshotValue.value;
    return;
  }

  // Detect a reversed calendar click: PrimeVue restarts the selection when
  // the second click precedes the pending start, emitting [earlierDay, null]
  // — byte-for-byte identical to a first click. Comparing against the
  // current pending partial catches the restart, but only while it is a
  // user-made pending selection: an applied single-day range and an
  // open-ended deep link display the same [start, null] mirror, and a click
  // before them is a legitimate new first click. Rejecting preserves the
  // existing pending start and surfaces feedback so the user knows the range
  // was not formed.
  const prev = pickerValue.value;
  if (
    start &&
    !end &&
    prev !== null &&
    prev[0] !== null &&
    prev[1] === null &&
    !dateRangesEqual(prev, snapshotValue.value) &&
    start.getTime() < prev[0].getTime()
  ) {
    invalidMessage.value = REVERSED_CLICK_MESSAGE;
    return;
  }

  invalidMessage.value = null;
  if (start && end) {
    if (!isValidDate(start) || !isValidDate(end)) {
      pickerValue.value = snapshotValue.value;
      return;
    }
    applyCompleteRange(start, end);
    return;
  }
  // A partial selection or a clear stays in the mirror without emitting:
  // the pending start waits for the completing second click (or the
  // Confirm/dismissal flush). A clear reaches the parent through handleClear.
  pickerValue.value = raw;
}

function applyPreset(period: QuickPeriod): void {
  invalidMessage.value = null;
  const [start, end] = computeDateRangePeriod(period);
  applyCompleteRange(start, end);
}

// Live clear: the parent loses the range immediately and the overlay stays
// open so a new range can be picked in the same session. The snapshot stays
// untouched, so Cancel still restores the pre-open value. PrimeVue's
// clearCallback is deliberately not invoked — the real onClearClick also
// closes the overlay, ending the session before a new range can be picked.
function handleClear(): void {
  invalidMessage.value = null;
  pickerValue.value = null;
  commitRangeEmit(null);
}

// Confirm closes the session: every complete selection was already applied
// live, so only a pending partial still needs to flush before closing.
function handleConfirm(): void {
  isClosingViaButton = true;
  invalidMessage.value = null;
  flushPendingPartial();
  rangePicker.closeOverlay();
}

function handleCancel(): void {
  isClosingViaButton = true;
  invalidMessage.value = null;
  // Undo everything since the overlay opened: live-apply already emitted
  // each selection, so the revert is emitted too. commitRangeEmit's dedupe
  // skips the emission when the parent still holds the snapshot (nothing
  // changed). Open-ended snapshots ([start, null] / [null, end]) are emitted
  // as-is so the parent restores the original bound, including which side
  // was open.
  commitRangeEmit(snapshotEmitValue.value);
  // Revert the display, then follow the shared close-date-picker-overlay
  // contract: focus is applied while the panel is open so the input's
  // showOnFocus handler cannot reopen it, and the close follows after.
  pickerValue.value = snapshotValue.value;
  rangePicker.focusOverlayInput();
  rangePicker.closeOverlay();
}

function handleShow(): void {
  // A button-close on an already-closed overlay produces no hide, so the
  // closing marker is reset whenever a new session starts.
  isClosingViaButton = false;
  const basis: DateRangeValue =
    lastEmittedValue.value ?? props.modelValue ?? null;
  snapshotValue.value = isValidRangeValue(basis) ? toRawMirror(basis) : null;
  snapshotEmitValue.value = isValidRangeValue(basis)
    ? resolveSnapshotEmit(basis)
    : null;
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
    invalidMessage.value = INVALID_INPUT_MESSAGE;
    restorePickerText(input);
    return;
  }

  const [start, end] = typed;
  if (start && end && start.getTime() > end.getTime()) {
    // PrimeVue drops a typed inverted range before update:modelValue, so the
    // field keeps showing the unapplied text: the applied value stays and
    // the refusal is surfaced inline.
    invalidMessage.value = INVALID_RANGE_MESSAGE;
    restorePickerText(input);
    return;
  }

  // Enter is the keyboard Confirm. A complete typed range already applied
  // live while typing (PrimeVue emits update:modelValue as soon as the text
  // parses — the dedupe swallows the repeat), and a typed single day flushes
  // as a single-day range; either way the overlay closes.
  invalidMessage.value = null;
  if (start && end) {
    applyCompleteRange(start, end);
  } else if (start) {
    commitRangeEmit([start, start]);
    pickerValue.value = [start, null];
  }
  rangePicker.closeOverlay();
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
}

// Parent-driven changes (saved views, external resets) flow in whenever they
// differ from the last applied value; echoes of our own emissions are ignored
// when the picker mirror already matches (no pending selection), but a parent
// restore that arrives while a partial is pending discards the pending state.
// An external change is authoritative: it replaces any in-progress selection,
// becomes the new applied basis, and refreshes the snapshot so Cancel reverts
// to the value actually applied now. Open-ended parent bounds ([start, null] /
// [null, end]) map into the display mirror and are tracked as the applied
// basis until the user selects a complete range.
watch(
  () => props.modelValue,
  (value) => {
    const range: DateRangeValue = value ?? null;
    if (!isValidRangeValue(range)) {
      return;
    }
    if (dateRangesEqual(range, lastEmittedValue.value)) {
      // An equal value is an echo of our own emission — unless the picker
      // mirror has diverged (a pending partial selection), in which case the
      // parent is restoring and the pending state must be discarded.
      if (dateRangesEqual(pickerValue.value, toRawMirror(range))) {
        return;
      }
    }
    invalidMessage.value = null;
    lastEmittedValue.value = range;
    const mirror = toRawMirror(range);
    pickerValue.value = mirror;
    snapshotValue.value = mirror;
    snapshotEmitValue.value = resolveSnapshotEmit(range);
  },
  { immediate: true },
);

function handleHide(): void {
  if (isClosingViaButton) {
    // Confirm already flushed the pending partial, or Cancel already
    // restored the snapshot: only the marker and the feedback reset remain.
    isClosingViaButton = false;
    invalidMessage.value = null;
    return;
  }
  // Dismissal (click-outside, Escape) keeps the applied value, like Confirm:
  // a user-made pending partial flushes as a single-day range first, then
  // the mirror is synced back to the applied value (a Clear stays in place
  // and the snapshot is deliberately not re-emitted).
  flushPendingPartial();
  invalidMessage.value = null;
  pickerValue.value = appliedRawMirror();
}

const activePeriod = computed<QuickPeriod | null>(() => {
  const raw = pickerValue.value;
  const start = raw?.[0] ?? null;
  const end = raw?.[1] ?? null;
  if (!start) {
    return null;
  }

  // A partial [start, null] mirror renders an applied single-day range, so
  // presets must keep matching against the start-bound day.
  const effectiveEnd = end ?? start;
  for (const { value } of QUICK_PERIODS) {
    const [presetStart, presetEnd] = computeDateRangePeriod(value);
    if (
      toLocalDayKey(presetStart) === toLocalDayKey(start) &&
      toLocalDayKey(presetEnd) === toLocalDayKey(effectiveEnd)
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
        v-show="hasRangeSelected"
        :aria-label="CLEAR_BUTTON_LABEL"
        :class="clearIconClasses"
        icon="pi pi-times"
        severity="secondary"
        size="small"
        variant="text"
        @click="handleClear"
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
        class="min-h-[36px]"
        data-testid="date-range-confirm"
        label="Confirm"
        size="small"
        @click="handleConfirm"
      />
    </template>
  </DatePicker>
</template>
