<!-- Scope: dialogs, toasts, confirms, date pickers, selectors, duration format -->
<!-- Read when: implementing shared interactive patterns across screens -->

# Shared Patterns

## Modals And Dialogs

Use PrimeVue `<Dialog>`.

- Backdrop opacity is overridden in the preset.
- Dialog panel uses `bg-surface-primary rounded-lg shadow-modal`.
- Common widths: 480px for forms, larger for content-heavy dialogs.
- The dialog panel must never exceed the viewport: build the width as `min(Npx, calc(100vw - 2rem))` — either as a pt root class (`w-[min(480px,calc(100vw-2rem))]`) or as an inline style (`:style="{ width: 'min(480px, calc(100vw - 2rem))' }"`). The shared `AppDialog` adds a default `max-w-[calc(100vw-2rem)]` cap on the panel root; a consumer that defines its own `pt.root` replaces that default, so self-capped dialogs stay safe either way.
- Paired field rows inside dialogs stack vertically below 640px: container `flex flex-col gap-4 sm:flex-row sm:gap-3`, fixed-width columns `w-full sm:w-[Npx] sm:shrink-0`.
- Footer uses `flex justify-end gap-2` and contains the primary action only for non-destructive form dialogs unless the dialog owns contextual entity actions that should not stay in a table row.
- Non-destructive form dialogs rely on the built-in top-right close control for dismissal instead of a footer `Cancel` button.
- Destructive dialogs use `severity="danger"` for the main action.
- `dismissableMask` stays enabled only for non-destructive dialogs.

```vue
<Dialog v-model:visible="showDialog" modal header="Invoice" :style="{ width: 'min(480px, calc(100vw - 2rem))' }">
  <template #default><!-- form content --></template>
  <template #footer>
    <Button label="Save" @click="handleSave" />
  </template>
</Dialog>
```

## Toast Notifications

Use `<Toast>` and `useToast()`.

- Render exactly one `<Toast>` service host in the root `App.vue` of each SPA.
- Do not render Toast hosts in shells, routes, pages, or leaf components.
- Position: top right. On Admin Reports, place the toast at the bottom right on desktop and above the bottom navigation on mobile. The notification card receives pointer input and its close button remains interactive. On mobile, keep enough page scroll available to reach controls above a visible notification.
- Success/info/warn auto-dismiss after 4000ms.
- Errors require manual dismiss.
- Width target: `w-80`.
- Routine successful actions stay quiet when existing rows, selections, forms, timer state, or navigation communicate the result. Do not add success/info toasts or transient inline confirmations for ordinary CRUD, saves, timer actions, background refreshes, or successful GitHub reconciliation.
- Remove duplicate auth-success toasts when a persistent panel already provides the instructions. Keep those panels, callback URL cleanup, loading/disabled guards, and partial-success recovery. Password-reset completion retains its success toast and existing login redirect; cross-origin navigation may unload that toast and does not promise persisted feedback.
- Retain meaningful exceptions: workspace-switch partial refresh failure, changed-timer retry/stop-first guidance, billable-backfill counts, automatic project-rename explanations, invitation-resend acknowledgement, and report-export ready/download-started acknowledgement. Never claim email delivery or that a browser download was saved to disk.
- Read/write failures retain actionable error toasts, logging, and applicable inline error/retry states. In invitation email/password sign-in, a failed authentication attempt is shown once in the existing inline error with diagnostic logging and retry; omit its duplicate toast. Invite acceptance failures and accepted-but-session-failed recovery keep their existing error feedback. Pure client-side validation stays inline. Preserve destructive confirmations, drafts, authoritative reconciliation, navigation, and request counts.
- Select notifications at their owning action; do not suppress success/info severities globally. Persistent connection/status badges, saved/unsaved indicators, access instructions, and empty/loading/error surfaces remain functional UI.
- Check focus restoration, busy semantics, and necessary accessible completion status when removing a toast. Do not replace every removed toast with a generic live announcement or announce the timer every second.

```typescript
const toast = useToast()
toast.add({ severity: 'success', summary: 'Invitation resent', detail: 'The resend request was accepted.', life: 4000 })
toast.add({ severity: 'error', summary: 'Error', detail: 'Could not save entry.' })
```

## Confirmation Dialogs

Use `<ConfirmDialog>` and `useConfirm()`.

- Render exactly one `<ConfirmDialog>` service host in the root `App.vue` of each SPA.
- Do not render ConfirmDialog hosts in shells, routes, pages, rows, cards, fields, or other leaf components.
- Required before destructive actions.
- Start focus on the safe Cancel action with `defaultFocus: 'reject'`; the shared destructive-confirmation helper supplies this policy.
- Title uses `text-lg font-semibold`.
- Body uses `text-sm text-text-muted`.
- Footer order separates destructive and safe actions: destructive outlined accept on the left, secondary outlined cancel on the right.
- Leaf components may emit events or call composables that use `useConfirm()`, but the rendered confirm host stays with the root app infrastructure.

```typescript
const confirm = useConfirm()
confirm.require({
  message: 'This time entry will be permanently deleted.',
  header: 'Delete entry?',
  acceptLabel: 'Delete',
  rejectLabel: 'Cancel',
  defaultFocus: 'reject',
  acceptProps: {
    severity: 'danger',
    variant: 'outlined',
  },
  rejectProps: {
    severity: 'secondary',
    variant: 'outlined',
  },
  pt: {
    footer: { class: 'flex flex-row-reverse justify-between gap-2' },
  },
  accept: () => handleDelete(entryId),
})
```

## Billable Default Update Dialogs

Use PrimeVue `<Dialog>` for non-destructive propagation choices after a project or task default billable value changes.

- Show this popup only when the edited project or task already has downstream records that can inherit the changed default.
- The new default value is already saved for future records before this popup appears.
- Project variant title: `Update project billable default?`
- Task variant title: `Update task billable default?`
- Project variant offers checkbox choices for updating existing tasks in the project and existing time entries in the project.
- Task variant offers a checkbox choice for updating existing time entries for the task.
- Dismissing the popup leaves existing records unchanged.
- Primary action is `Update existing records`.
- These popups are follow-up dialogs for inheritance propagation only. They do not replace the normal project or task save surface.

## Date And Time Pickers

Use `<DatePicker>` for single-date fields and the shared `DateRangePicker` for date range filters.

Every picker wired to the shared panel-fitting leaf from `@gitiempo/web-shared` — the `DateRangePicker` and the time-entry dialog datetime pickers — fits the viewport on all screen sizes (`fitDatePickerPanelToViewport` caps the panel root with a max-height/max-width cap and clamps both per open to the current viewport; short single-date pickers such as the invoice document dates are not wired to it). When the fitted panel needs to scroll, its button bar — the `DateRangePicker` Confirm/Cancel bar or a dialog datetime picker's button bar — is pinned sticky above the fold so the actions stay reachable. Consumers dispose the fit's per-open listeners by calling `dismissDatePickerPanelFit` from the same leaf with the picker's ref on the picker's `@hide` event and again in the component's `onBeforeUnmount` teardown (a picker unmounted with its overlay open never fires `@hide`); otherwise resize, orientation, and pointer listeners registered for an open panel survive the closed overlay.

Single-date pickers:

- Time-only fields use `timeOnly` and `hourFormat="24"`.
- Date and time combined uses `showTime` and should be used for time-entry create and edit forms that submit `startedAt` and `endedAt` ISO datetimes.
- Do not split HH/MM into separate text inputs.
- Single-date pickers use `showButtonBar` with the shared `DatePickerButtonBar` component in the `#buttonbar` slot to provide explicit Cancel and Confirm actions. The `useDatePickerConfirmCancel` composable manages the value snapshot and overlay lifecycle. Use a dynamic `:ref` binding (not a string `ref`) so the composable's ref receives the component instance.
- For single-date pickers with `showTime`, add keyboard time entry with the shared `useTimePickerKeyboard` composable: spread its returned `timePickerPt` into the DatePicker's `:pt` prop so the hour, minute, and second spans become focusable spinbuttons (`aria-valuenow` included). ArrowUp/ArrowDown step by 1, PageUp/PageDown by 10, Home/End jump to the min/max, digits type a value (single digits auto-commit after 500 ms), Backspace/Delete undo a buffered digit, and Enter/Tab/Escape/blur flush the pending buffer — blur covers Cancel/Confirm clicks, so a buffered digit can never commit after the dialog has reverted the value.
- On mobile (below `640px`), manual time entry uses the picker's native hour/minute increment/decrement tap controls (press-and-hold repeats) so the OS keyboard never covers the panel; the desktop spinbutton keyboard entry above is unchanged. `useTimePickerKeyboard`'s `timePickerPt` sizes those native increment/decrement buttons to 44×44px tap targets (`min-h-[44px] min-w-[44px]`, icon centered by the button's own flex layout) on every viewport, because they are the only pointer path to the time value on mobile; the taller time section scrolls inside the viewport-capped panel and the three-column seconds picker stays well inside the ~359px panel cap on a 375px screen. In the same viewport-capped panel the sticky Confirm/Cancel action bar carries the 44px touch-target height (`min-h-[44px]` via the shared `useIsMobileViewport` flag) on mobile widths — the pinned bar makes those buttons the panel's always-visible primary touch actions, so the height switches inside `DatePickerButtonBar` (shared by both time-entry dialogs) and the `DateRangePicker`'s own bottom bar, while at 640px and wider the bar keeps the compact desktop sizing approved in the frames.

```vue
<script setup lang="ts">
import { DatePickerButtonBar, useDatePickerConfirmCancel } from "@gitiempo/web-shared";

const picker = useDatePickerConfirmCancel<Date | null>();
</script>

<template>
  <DatePicker
    :ref="picker.datePickerRef"
    v-model="pickedDate"
    show-button-bar
    show-clear
    show-icon
    @show="picker.handleShow"
  >
    <template #buttonbar>
      <DatePickerButtonBar
        @cancel="picker.handleCancel"
        @confirm="picker.handleConfirm"
      />
    </template>
  </DatePicker>
  <DatePicker v-model="startTime" time-only hour-format="24" />
</template>
```

Range filters use the shared `DateRangePicker` from `@gitiempo/web-shared`: a PrimeVue `<DatePicker>` in `selection-mode="range"` with a quick-period preset bar in the `#header` slot. Selections apply immediately (live-apply): a preset click, a completed two-click calendar range, or a typed range emits `update:modelValue` right away, so the parent sees the update without waiting for a button press. Confirm closes the overlay — it is not an apply button, the selection is already applied. Cancel reverts the range to the snapshot taken when the overlay opened and closes it, undoing all selections made during the current session. Dismissal (click-outside/Esc) behaves like Confirm: it flushes a pending partial selection and closes, keeping the current value instead of reverting.

- Six quick-period presets: Today, Yesterday, This week, Last week, This month, Last month. There are no Last 7/30 days presets. Weeks run Monday–Sunday; presets resolve to concrete local calendar dates and emit the resolved range immediately (the active preset stays highlighted based on the current picker value).
- Single-session custom selection: one click selects a start date, a second click completes the custom range and applies it immediately. A single click followed by Confirm — or a second click on the same day — applies a single-day range, and the closed field displays one date. If Confirm or dismissal happens while only a start date is selected, the partial is normalized to a single-day range and emitted before closing.
- Keyboard input is enabled (`manual-input`), so dates can be typed as well as picked; a typed range applies live as soon as it parses, and typed Enter acts as the keyboard Confirm — it flushes the typed value and closes the overlay.
- Below `640px` the range input is readonly with `inputmode "none"`: tapping it opens the preset bar and calendar with no on-screen keyboard, because the mobile keyboard would otherwise cover the panel, presets, and the Confirm/Cancel bar. At and above `640px` the input stays editable with `inputmode "text"` so desktop keeps manual typed ranges.
- There is no debounce: complete selections emit `update:modelValue` synchronously as they are made. Cancel emits the snapshot value (the last applied range from before opening) to undo the selections made during the current session — open-ended bounds are preserved, so a lower-only or upper-only snapshot is restored as-is instead of being normalized to a full range — while dismissal (click-outside/Esc) does not revert and keeps the already applied value. An external model change (saved view, reset) is authoritative and replaces an in-progress selection. Consumers must key per-range requests on the emitted value so late responses for a superseded range cannot overwrite newer results.
- Inverted custom ranges (end before start) are rejected with inline feedback inside the overlay and never emit.
- Clear emits null immediately (live-apply) and keeps the overlay open so a new range can be picked in the same session; it leaves other filters untouched, and Cancel after Clear reverts to the pre-open value.
- The inline clear control inside the field is sized border-box so its circular background stays fully within the 38px field bounds on every viewport.
- The calendar week grid starts on Monday (shared PrimeVue locale `firstDayOfWeek: 1`), matching the Monday–Sunday week presets, and the overlay refocuses the input when it opens so typed input lands in the field immediately.
- On viewports `480px` tall or less, the range picker's preset bar renders as a single-row, horizontally scrollable, scrollbar-hidden, non-sticky strip instead of the two-row sticky bar: the wrapped sticky presets plus the sticky button bar would cover most of the height-capped panel and leave calendar dates unreachable at their centers, while a non-sticky one-row bar scrolls away with the content so every date passes through the free scroll area and stays selectable. The strip scrolls within the panel content width — its nowrap row is width-neutralized (`min-w-0`, with the PrimeVue calendar item shrunk to match) so its intrinsic width never stretches the capped panel past the calendar's. Viewports with enough height keep the two-row sticky bar. The same short-viewport rule applies to any picker that pins sticky chrome above a viewport-capped calendar.
- Display format is `M d, yy`. The picker renders responsively on desktop and mobile.

```vue
<script setup lang="ts">
import { ref } from "vue";
import { DateRangePicker, type DateRangeValue } from "@gitiempo/web-shared";

const dateRange = ref<DateRangeValue>(null);
</script>

<template>
  <DateRangePicker
    v-model="dateRange"
    placeholder="Select date range"
    input-id="report-date-range"
    aria-label="Report date range"
    :fluid="true"
  />
</template>
```

The `#buttonbar` slot renders Cancel (`data-testid="date-range-cancel"`, severity secondary) next to Confirm (`data-testid="date-range-confirm"`, severity primary, always enabled).

## Cascading Task Selector

Use sequential PrimeVue `<AutoComplete dropdown forceSelection>` controls.

- Project -> Task.
- Use PrimeVue `<AutoComplete dropdown forceSelection>` for each level.
- Disable each level until the previous one has a value.
- Use `:loading` while downstream options are fetched.
- This pattern is used inside the centered top-bar task-picker dialog.

```vue
<AutoComplete
  v-model="selectedProject"
  :suggestions="projectSuggestions"
  optionLabel="name"
  placeholder="Project"
  forceSelection
  dropdown
  class="w-full"
/>
<AutoComplete
  v-model="selectedTask"
  :suggestions="taskSuggestions"
  optionLabel="title"
  placeholder="Task"
  forceSelection
  dropdown
  :disabled="!selectedProject"
  :loading="loadingTasks"
  class="w-full"
/>
```

## Task Lookup

Use PrimeVue `<AutoComplete>` when the UI helps the user find or filter tasks by title.

- Time Entries task filter uses `<AutoComplete>` instead of a raw text input.
- Manual time-entry create forms should also use `<AutoComplete>` for task selection once the project context is known.
- Time Entries filter suggestions should come from currently loaded filtered entries so hints match the active date/project/list filters. Create/edit task suggestions should be visible tasks for the current user and may be narrowed by the selected project.
- Suggestion overlays must stay within the mobile viewport and truncate long task/project labels instead of expanding off-page.
- Time Entries list filtering may send backend `search` so task-title filtering applies across the paginated result set.
- Create, edit, and timer payloads still submit a selected task's `taskId`; use `forceSelection` when the submitted value must map to a real task option.

```vue
<AutoComplete
  v-model="selectedTask"
  :suggestions="taskSuggestions"
  optionLabel="title"
  placeholder="Search tasks"
  forceSelection
  dropdown
  class="w-full"
/>
```

## User Projects Filters

Use a lightweight filter set for the user Projects page.

- Keep a combined PrimeVue `<AutoComplete>` search field with placeholder copy `Search projects or tasks`.
- Suggestions include both project names and task names from the currently loaded visible data set.
- Project suggestions render their main label in bold so they are visually distinct from task suggestions.
- Add a `Status` PrimeVue `<Select>` with `All statuses`, `Open`, and `Closed`.
- Add an `Updated` PrimeVue `<Select>` with `Any time`, `Today`, `Last 7 days`, and `Older`.
- All filters operate on frontend-visible data only. Do not document them as backend search or backend filter endpoints.
- Project-name matches keep the full matching project group visible.
- Task-name matches keep the parent project visible and narrow visible task rows to the matching tasks.
- `Status` and `Updated` continue narrowing task rows after the text search is applied and remove project groups that no longer have matching tasks.
- Clearing the search and resetting the status and updated selects restores the full grouped list.

## Entry Action Icons

Use icon-only create-entry actions when the surrounding section title already provides the entity context.

- User views use filled primary square actions for day-level and project-level create entry points.
- Admin table headers use filled primary square actions for create/invite entry points.
- Match the icon to the entity when possible; use a generic `plus` only when the surrounding header already makes the entity obvious.
- Every icon-only action still needs visible tooltip text and an accessible label that keeps the original action verb explicit.

## External Task Links

Use a separate icon-only external link next to the task name when the task is backed by a synced GitHub issue.

- Keep the task name behavior intact; the external-link icon must not replace the existing edit or selection click target on the task label itself.
- The icon opens the source GitHub issue in a new browser tab.
- Use a compact `arrow-up-right` style icon aligned to the task name baseline or centerline without adding a full button treatment around the row.
- Show this icon only for externally linked tasks. Local/manual tasks do not render it.

## Time Entry Dialogs

Use PrimeVue `<Dialog>` for both manual time-entry create and edit flows.

- The header-level and day-level icon-only `New time entry` actions should open the shared dialog in create mode.
- The day-level create action pre-populates the selected day in the form.
- The row task/title click target should open the same shared dialog in edit mode.
- Edit mode pre-fills the selected entry's current project, task, `startedAt`, `endedAt`, description, and `isBillable` state.
- Completed entry rows/cards may render an icon-only `Start timer` action before the task content. This action bypasses the create/edit dialog and starts a fresh running timer for the existing entry's task.
- If any timer is already running, including a timer in another workspace, completed entry row/card `Start timer` actions must not send a start request. Keep the action available as guidance where possible and route users to the top-bar task-picker stop-first state.
- The active running entry row/card may render a matching icon-only `Stop timer` action before the task content. This action bypasses the task-picker dialog and stops the current running timer.
- Required fields follow the time-entry form contract: project, task, `startedAt`, and `endedAt`.
- Optional fields are description and `isBillable`.
- Create mode initializes `isBillable` from the selected task's default billable value and still allows a per-entry override before save.
- Use PrimeVue `<Textarea>` for description and `<Checkbox binary>` for billable state.
- Default copy differs by mode: create uses `New time entry` and `Save entry`; edit uses `Edit time entry` and `Save changes`.
- Edit mode should include the destructive delete action inside the dialog instead of in the table row.
- The design mockup may live as a separate reference frame, but implementation must render it as an actual modal popup, not as inline page content.

## Top-Bar Timer Task Picker

Use PrimeVue `<Dialog>` as a centered modal popup opened from the compact top-bar timer surface.

- The full compact top-bar timer surface is always clickable, including when the current timer summary is loading, unavailable, or not yet startable.
- The dialog is the primary place to switch the selected task context and to trigger timer start/stop behavior in `user-web`.
- Use visible `Project -> Task` selection only.
- Use sequential PrimeVue `<AutoComplete dropdown forceSelection>` controls for project and task selection.
- The selected project must be visible to the current user.
- The selected task must belong to the selected visible project.
- The `Task` select lists visible tasks first and appends `New task` as the last option only when the selected active GiTiempo project has `capabilities.canManageTasks: true`. Otherwise omit the option, new-task input, and copy suggesting creation; block the underlying create action as well. Existing visible tasks remain selectable for tracking.
- When `Task = New task`, the created task inherits the selected project's default billable value.
- The dialog includes an optional `Description` field directly below `Task`; it is a time-entry note, not task metadata.
- Use PrimeVue `<Textarea>` for the description field.
- When the timer is idle, the popup primary action is `Start timer`, and the selected task and description become the draft for the new running entry. There is no separate shell-level start button outside the popup.
- The running-entry draft initializes `isBillable` from the selected task's default billable value.
- When the timer is already running, secondary `Change task` updates the running entry's task and description without stopping the timer, and primary `Stop timer` sits to its right in the same popup. These actions do not reappear as separate shell-level controls.
- When the running timer belongs to another workspace, the popup becomes a stop-first recovery state: show the workspace label, keep primary `Stop timer` available, and hide or disable active-workspace Project -> Task selection, new-task creation, description edits, and `Change task` until the timer is stopped and current state refreshes to idle.
- The dialog supports creating a new task inside the currently selected visible project through the `Task` select.
- Do not support creating a new project from this dialog.
- When `Task` is set to `New task`, show a single required task-title input directly below the task select, backed by the existing task-create contract.
- When task creation succeeds, keep the dialog open with the new task selected and let the user confirm with the state-appropriate timer action.
- The dialog must clearly show that the new-task input is conditional on `Task = New task`, so the user always knows whether they are picking an existing task or creating a new one.
- On mobile, keep the task-picker dialog near full width, block background scroll, make the dialog content scrollable, and stack the conditional new-task input plus timer-action rows so Project -> Task selection remains usable in the mobile timer flow. The footer primary action is full width on mobile.
- Loading, empty, validation-error, and request-error states must stay distinct.
- The dialog must not include manual interval entry controls; manual entry remains on Time Entries only.
- Starting from the compact timer always creates a fresh running time entry for the currently selected task context.
- If `Start timer` receives a `409 Conflict`, refresh the authoritative current timer, render the running timer with workspace context, and preserve the user's selected active-workspace draft for retry after stop.

## Multi-Select Assignment Filters

Assignment filters (Members table `Projects Assigned`, Projects table
`Assigned members`) are multi-select by product decision: admins can select
several projects or members and see the OR-union of matching rows. The filter
state carries `string[]`, and the state layer matches with `some(...)`.

Use `<MultiSelect>` with `filter`, `display="chip"`, and the shared
`managementTableFilterMultiSelectPt` pass-through.

```vue
<MultiSelect
  :model-value="filters.projectIds"
  :options="projectFilterOptions"
  display="chip"
  filter
  option-label="label"
  option-value="value"
  placeholder="All projects"
  show-clear
  :pt="managementTableFilterMultiSelectPt"
  @update:model-value="updateProjectIdsFilter"
/>
```

## Duration Format

- Default duration format: `Xh Ym`.
- Running timer format: `HH:MM:SS`.
- Never show raw seconds outside the running timer.

## Compact Top-Bar Timer

- This compact center-area surface is the tablet/desktop timer pattern for authenticated `user-web` top bars. Do not apply it to `admin-web` unless the docs are updated explicitly.
- Below `640px`, do not squeeze the compact center-area surface into the top row; use the mobile timer strip defined in `docs/ui/layout.md` while keeping the same state model, task-picker behavior, and accessibility requirements.
- Running state shows project on the first line, task on the second line, and live `HH:MM:SS` inside one clickable compact timer surface that leads into the popup-owned timer actions.
- Cross-workspace running state keeps the same live running timer surface and adds a `Running in <workspace>` label so users can identify why active-workspace starts and task changes are unavailable.
- Not-running state shows the same two-line project/task structure in the clickable compact timer surface instead of a shell-level start action.
- The compact timer surface sits against the avatar side of the header center area at content width instead of stretching across the center slot.
- Last tracked task context comes from `GET /time-entries?limit=1`, then uses the most recent own time entry whose task and parent project are still visible and active for the current user.
- A completed timer entry or manual entry may seed the last tracked task context if the task remains trackable.
- The popup `Start timer` action always creates a fresh running time entry. It must not resume or mutate the previous time entry record.
- Direct Time Entries row/card `Start timer` actions also create fresh running time entries for existing tasks and must not resume or mutate the previous entry record.
- Clicking the compact timer surface opens the centered task-picker dialog.
- If there is no eligible last tracked task context, keep the same not-running surface and keep the compact timer surface clickable so the popup can seed a new startable task context.
- While the timer summary is loading, render the same surface shape with the popup entry point visible.
- If the timer summary fails to load, keep the surface shape visible and use standard toast feedback for the failure.
- Keep the tablet/desktop compact component at content width so it still fits the existing `h-16` top bar and stays aligned to the avatar side without stretching across the center slot.
- Hide or truncate the context text first on smaller tablet/desktop widths before compressing the elapsed-time value inside the running surface.

## Pagination

:Use the shared `ListPagination` component from `@gitiempo/web-shared`.

- It wraps PrimeVue `<Paginator>` with a fixed template, 44px height touch targets, and no card/container background.
- Place it below the primary list or grouped results region, directly on the page background.
- The template includes `CurrentPageReport FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink` — current-page report, all four navigation arrows, and page links with ellipsis truncation.
- The CurrentPageReport summary text stacks above the controls on mobile. On larger screens the paginator fills the list width in a single row: the summary sits inline on the left edge and the controls anchor to the right edge.
- Page items use a MUI-style truncation algorithm via the shared `useIsMobileViewport` helper: on mobile (below `640px`) it renders at most 5 items (`siblingCount=0`, `boundaryCount=1`, `maxDisplay=5`), on larger screens at most 7 items (`siblingCount=1`, `boundaryCount=1`, `maxDisplay=7`). A single hidden page is shown as a page number instead of an ellipsis.
- The controls row always uses `flex-nowrap` so pagination stays in one row, and the summary never wraps on larger screens. The row is horizontally scrollable with the scrollbar hidden as a safety net for narrow viewports, including narrow larger-screen containers.
- Buttons are 44px tall, 36px wide on mobile and 44px wide on larger screens; the controls row gap is 2px on mobile and 4px on larger screens.
- Keep the current-page report in muted body text.
- Use the active page as the primary brand-filled state.

```vue
<ListPagination
  :current-page="page"
  :rows-per-page="pageSize"
  :total-records="totalRecords"
  :disabled="isRefreshing"
  always-show
  @update:page="(newPage) => void setPage(newPage)"
/>
```
