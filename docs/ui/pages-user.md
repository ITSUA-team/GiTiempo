<!-- Scope: user SPA screens -->
<!-- Read when: implementing user-facing product pages -->

# User SPA Pages

## Dashboard

- User-facing date/time displays in `user-web` use the user's current browser-local timezone unless a page requirement explicitly says otherwise. Stored timestamps remain ISO instants; the frontend converts them locally for display labels and calendar boundaries.
- Initial page load uses a skeleton that approximates the dashboard header, weekly insight/stat surfaces, and headerless recent entries table before rendering empty states.
- Weekly focus insight: full-width `<Card>` highlighting `Top Project This Week` and `Top Task This Week` using the user's current browser-local-week tracked entries.
- Weekly focus insight values should show the winning project/task labels plus tracked-duration context, and may include a compact relative-share indicator when it improves scannability.
- When the winning task is backed by a synced GitHub issue, show a compact external-link icon next to the task name that opens the source issue in a new browser tab.
- Recent Time Entries: render the existing `<DataTable>` on tablet and desktop without a column-heading strip, and switch to stacked mobile cards below `640px`. Desktop row height, column widths, rounding, spacing, typography, task/description composition, and active-entry treatment match Time Entries.
- The mobile recent-entry cards match Time Entries mobile layout: timer action before the task title, optional description under the title, Project and Duration grouped together, and time Range below. Synced GitHub tasks add a separate external-link icon beside the task name that opens the source issue in a new browser tab.
- Recent-entry rows/cards include the same first-column icon-only direct timer action pattern as Time Entries: completed entries show `Start timer`, and the active running entry shows `Stop timer`.
- Dashboard recent-entry task titles open the existing entry-edit flow for completed entries and the global timer picker for the authoritative running entry, matching Time Entries. Synced GitHub tasks add a separate external-link icon beside the task name that opens the source issue in a new browser tab.
- The section-level `View all` action remains available in both desktop/table and mobile-card layouts.
- Empty dashboard state: reuse the shared empty state pattern.
- Optional MVP stats row: 3 summary cards.
- When another task or workspace owns the running timer, Dashboard provides the same stop-first guidance as Time Entries, preserving disabled pending/loading states, authoritative current-state and access checks, conflict handling, and duplicate-start/stop protection.

### Dashboard Card Navigation

- Each dashboard information card is a navigable link to the corresponding Time Entries scope. The whole card area is clickable and navigates to the Time Entries page with the card's scope encoded as URL filter state.
- Card destinations: `Today` navigates to Time Entries filtered to today's browser-local day boundaries; `This Week` navigates to the current browser-local week; `Projects This Week` navigates to the current week without a project filter (the card counts projects with tracked time, not all active projects); the `Top Focus` section navigates to the period selected in its period selector; `Top Project` and `Top Task` navigate to the selected period scoped to the winning project or task ID; `Recent Time Entries` navigates to unfiltered Time Entries. Empty Top Project/Top Task cards navigate to the selected period without an entity filter.
- Card destinations use browser-local calendar boundaries with an inclusive start and exclusive end, matching the `dateFrom`/`dateTo` semantics documented for the Time Entries URL parameters.
- Each card navigates as a page push (not a URL replace) so Back/Forward history works naturally; the destination URL is a deep link whose filters restore on reload.
- Nested controls inside cards are independent and never trigger card navigation: the Recent-entry `Start timer`/`Stop timer` actions, the task-name edit action, the GitHub issue external-link icons, and the Top Focus period selector stop event propagation so activation performs only the control's own action.
- Card navigation is discoverable through a hover affordance (elevated card surface) and a visible keyboard focus indicator. Cards use semantic links with accessible destination names describing the target scope (for example `View time entries for this week`), and support standard new-tab opening via Ctrl/Cmd+click and middle-click.

### Top Focus Period Selector

- The Top Focus section includes a PrimeVue `<Select>` offering `Day`, `Week`, and `Month`. `Week` is the default selection.
- Selecting a period updates the Top Focus card content without a page reload: `Top Project`, `Top Task`, tracked durations, entry counts, relative-share percentages, empty-state copy, and the heading/description text (for example `Top Focus Today` / `Top Focus This Week` / `Top Focus This Month`).
- The period selector is scoped to Top Focus only. The `Today`, `This Week`, `Projects This Week`, and `Recent Time Entries` cards retain their own fixed scopes regardless of the selected Top Focus period.

### Dashboard URL Filter State

- The selected Top Focus period is encoded in the Dashboard URL as `?focusPeriod=day|week|month`. The default `week` may be omitted or normalized to the default.
- The selected period survives Back/Forward navigation: the browser URL is updated when the selection changes, and re-entering the route restores the period and all period-dependent Top Focus values from the URL.

- Successful recent-entry timer actions update the running row and timer state without a success toast. Errors and recovery guidance remain visible.

## Global Top-Bar Timer

- There is no dedicated Timer page in the authenticated `user-web` MVP navigation.
- Authenticated shell: every authenticated `user-web` page shows the compact timer surface on tablet and desktop, and the selected full-width mobile timer strip below `640px`.
- Running top-bar state: show the project on the first line, task on the second line, and live `HH:MM:SS` inside the clickable compact timer surface.
- Cross-workspace running top-bar state: after a workspace switch, if the authenticated user's running timer belongs to another workspace, keep showing the running timer with project/task context, live `HH:MM:SS`, and a visible `Running in <workspace>` label on both desktop and mobile surfaces.
- Not-running top-bar state: show the last tracked project/task context inside the same compact timer surface instead of a shell-level start action.
- When the shown task is backed by a synced GitHub issue, add a compact external-link icon beside the task line inside the surface. The icon opens the source issue in a new browser tab and does not replace the timer-surface click target.
- Last tracked task context comes from `GET /time-entries?limit=1`, then uses the most recent own time entry whose task and parent project are still visible and active for the current user.
- A completed timer entry or manual entry may seed the last tracked task context if that task is still visible and active.
- Starting from the popup creates a fresh running time entry. It must not resume or update the previous time entry record.
- The task-picker dialog includes visible `Project -> Task` selection plus an optional time-entry `Description` field under `Task`.
- The `Project` select lists the member's visible projects first, then a separate `GitHub Projects` group holding the open Project V2 boards of the organizations the workspace approves. Boards come from the same owner list that governs GitHub browsing, so a board from an unapproved organization can never appear.
- Boards are a different axis from projects and are never hidden because one of their repositories already has a project: a board is a view over issues that may span several repositories.
- Each board row lists the repositories its issues belong to, and marks the ones a GiTiempo project already tracks. The board list response carries no repository field, so the repositories are derived from the first page of each board's issues; a board whose page did not exhaust its issues says so rather than implying the list is complete. A board with no trackable issues shows `No linked repository`.
- Selecting a board lists that board's open issues in `Task`, each carrying the repository it belongs to. Draft board items have no repository and cannot be tracked; their count is reported instead of being silently dropped.
- Starting a timer on a board issue sends the issue identifiers and optional board hint to the server. The server verifies the workspace GitHub App installation, canonical repository and issue, and the member's access to an existing mapped GiTiempo project; it may materialize the task only inside that project. It never creates a project or a member assignment. External-reference creation is available from the browser extension's reference-start flow, not this picker.
- A rejected GitHub-backed start preserves personal GitHub browsing and import. For an assignment failure, show exactly: `You are not assigned to this project. Contact your workspace administrator or project manager to get access and start tracking time.` Installation, organization, or repository permission failures direct the member to a workspace administrator; mapping failures direct them to a workspace administrator or project manager; provider failures offer retry.
- While a board is selected there is no project to create a task in, so the inline `New task` field is unavailable, and a running timer cannot be reassigned to a board issue without starting from it first.
- Board loading, a board with only draft items, a missing GitHub connection, a workspace with no approved organization, and a request failure are five distinct states and must not be collapsed into one another.
- The `Task` select lists visible tasks first and appends `New task` as the last option only when the selected active GiTiempo project has `capabilities.canManageTasks: true`. Own-time access does not expose task creation or its helper copy; users can still select their existing visible tasks for tracking.
- When `Task = New task`, the created task inherits the selected project's default `isBillable` value.
- When the timer is idle, the popup primary action is `Start timer` and creates a fresh running time entry for the selected task and current dialog description. Time Entries completed rows may also start a fresh timer directly for that row's task without opening the task-picker popup.
- The fresh running time entry initializes `isBillable` from the selected task's default billable value before any per-entry override.
- When the timer is already running, the popup uses a secondary `Change task` action for task reassignment and a primary `Stop timer` action to its right.
- When the timer is running in another workspace, the popup switches to a stop-first state that explains the timer is active in that workspace, hides or makes unavailable active-workspace Project -> Task selection and `Change task`, and keeps popup-owned `Stop timer` as the primary recovery action.
- The authenticated user-web profile trigger is avatar-only in the top bar; visible member-name text does not appear beside the avatar.
- The profile trigger shows the member's stored avatar image when one is available, cropped to the existing circle without distorting a non-square source, and falls back to member initials when no avatar is stored or the image fails to load. Trigger sizing, the open-state border, and the dropdown actions are unchanged by which of the two renders.
- If there is no eligible last tracked task context, keep the same not-running top-bar layout and keep the compact timer surface clickable so the popup can seed a new startable task context.
- While the top-bar timer summary is loading, keep the layout visible with the popup entry point intact.
- If the top-bar timer summary fails to load, keep the layout visible in a disabled fallback state and surface the failure through toast feedback.
- Clicking the compact timer surface opens the centered task-picker dialog. The surface should hug its content width and stay aligned to the avatar side instead of expanding across the full center area.
- On mobile, a single `Task & timer` opener lives on the left side of the strip so it remains reachable when the profile menu opens from the top-right identity area.
- On mobile, the right-side metadata uses project on the first line and task on the second line, with running elapsed time shown there when applicable; the opener remains the guaranteed task-picker entry point if metadata is partially covered.
- The task-picker dialog uses predictive Project -> Task selection only for task targeting; it also includes the optional time-entry description field.
- After a cross-workspace timer is stopped from the popup, refresh the authoritative current timer state and return the dialog to the normal active-workspace Project -> Task -> Description flow when no timer remains running.
- If a stale start attempt returns `409 Conflict` because any workspace already has a running timer, refresh the authoritative current timer, show the cross-workspace running state when applicable, and keep the user's active-workspace draft available for retry after stop.
- When `Task` is set to `New task`, show a single required new-task title input directly below the task select and create that task inside the currently selected visible project.
- The dialog does not support creating a new project.
- When task creation succeeds, the dialog keeps the newly created task selected and stays open until the user confirms with the state-appropriate timer action.
- Successful timer start, stop, task reassignment, and inline task creation are confirmed by the existing timer and selection state without success toasts. An authoritative already-stopped result is quiet; changed-timer retry and cross-workspace stop-first guidance remain.
- Manual interval entry stays on Time Entries only. It does not move into the top-bar timer surface or task-picker dialog.

## Time Entries Page

- Initial page load uses a skeleton matching the top-bar breadcrumb state, filters, grouped entry cards, and pagination region.
- Filter bar uses the shared `DateRangePicker` from `@gitiempo/web-shared` for the date range (quick-period presets for Today, Yesterday, This week, Last week, This month, Last month; presets and custom two-click ranges apply immediately, the Confirm button closes the overlay, and Cancel reverts to the previous range), PrimeVue `<AutoComplete dropdown forceSelection>` for the single project filter, and PrimeVue `<AutoComplete>` for task lookup. The date range is empty by default, selected ranges remain visible in the field until changed or cleared, and user-selected date ranges map to browser-local day-start and next-browser-local-day-start ISO boundaries before the API request is sent. URL deep-linking is preserved — the URL updates on each selection — and the browser-local boundary conversion still applies as documented in Time Entries URL Query Parameters And Filter State. Clearing the date range resets the date filter while preserving the other active filters. The picker panel always fits the viewport with its Confirm/Cancel bar pinned above the fold when it needs to scroll; below `640px` tapping the readonly field (`inputmode "none"`) opens it without the OS keyboard, the inline clear control stays within the field bounds, and desktop keeps typed ranges.
- The task lookup placeholder copy is `Search tasks`.
- A successful empty visible-project list or a project-list request failure exposes a secondary `Refresh projects` action at the project filter and in the manual entry dialog. Explicit refresh bypasses the freshness window, shares pending reads, preserves valid entry/form state, and leaves unrelated list queries untouched. Normal populated controls retain their existing layout.
- The task lookup filters the paginated API result set with backend task-title `search`; suggestions come from the currently loaded filtered entries so hints follow the active date/project/list filters, and a selected concrete task may also apply exact `taskId` filtering.
- The task lookup never reoffers an entry-history task after an accepted authoritative task lookup denies access or its project task list omits that task. Historical rows may remain authorized; successful current access results can restore eligible suggestions.
- Entries are grouped by the entry started-at day in the user's current browser-local timezone.
- Each day heading row includes its own primary icon-only PrimeVue `<Button>` with a `plus` icon beside the date title. It opens the same manual time-entry `<Dialog>` with that day prefilled in the form and uses tooltip/accessibility copy `New time entry`.
- Day-level create uses the rendered local day as the preset calendar day for `startedAt` and `endedAt`.
- At and above `640px`, each day group keeps the existing table layout for entries.
- Below `640px`, each day group renders stacked mobile cards instead of the fixed-width desktop table.
- Entry row/card content includes a first-column icon-only `Start timer` action for completed entries, a matching icon-only `Stop timer` action for the active running entry, a clickable task name, project, time range, and duration. The start action starts a fresh running timer for the same task without opening the task-picker popup and uses task-specific tooltip/accessibility copy such as `Start timer for Improve reports filters`. The stop action stops the current running timer without opening the task-picker popup and uses task-specific tooltip/accessibility copy such as `Stop timer for Improve reports filters`. If any timer is already running, including in another workspace, completed-entry direct starts are blocked and should route the user to the top-bar task-picker stop-first guidance instead of sending a failing start request. The task name opens the shared edit dialog, and the row no longer carries separate edit/delete icon actions. When the task is backed by a synced GitHub issue, show a separate external-link icon beside the task name that opens the source issue in a new browser tab. Time-range labels use the user's current browser-local timezone.
- Running entry highlighted with `bg-accent-tint`.
- Running-entry mobile cards keep the same highlight treatment and expose the same direct `Stop timer` action as the desktop row; edit/delete actions remain unavailable for running entries.
- Clicking the task name opens the shared time-entry PrimeVue `<Dialog>` instead of expanding the row inline.
- Edit mode uses the same field order and visual structure as create mode, but it pre-fills the selected entry values.
- The shared time-entry dialog uses these fields in both create and edit modes: project `<AutoComplete dropdown forceSelection>`, task `<AutoComplete>`, `startedAt` `<DatePicker showTime>`, `endedAt` `<DatePicker showTime>`, optional description `<Textarea>`, and `isBillable` `<Checkbox binary>`.
- The `startedAt`/`endedAt` picker panels always fit the viewport — the month header and its selector, calendar, time section, and button bar stay fully visible, with the button bar pinned above the fold when the fitted panel scrolls. Below `640px` time is entered through the picker's native increment/decrement tap controls (press-and-hold repeats) so the OS keyboard never covers the panel; desktop keyboard entry on the hour/minute/second spinbuttons is unchanged.
- Create mode initializes `isBillable` from the selected task's default billable value and still lets the user override it before saving.
- Edit mode allows changing the selected project and task in addition to `startedAt`, `endedAt`, `description`, and `isBillable`.
- This create/edit surface must ship as a true popup dialog overlay. Do not render it inline inside the Time Entries page layout.
- Delete is triggered from inside the edit dialog and uses the shared confirmation dialog pattern before removing an entry.
:- Pagination uses the shared `ListPagination` component from `@gitiempo/web-shared` below the grouped entry sections. The component wraps PrimeVue `<Paginator>` with a fixed template (`CurrentPageReport FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink`) and no card/container background — controls sit directly on the page background. The CurrentPageReport summary text stacks above the paginator controls on mobile; on larger screens the paginator fills the list width in a single row with the summary on the left edge and the controls anchored to the right edge. Page links use a MUI-style responsive truncation algorithm via the shared `useIsMobileViewport` helper: at most 5 items on mobile below `640px` and at most 7 items on larger screens, with ellipses and a shown single hidden page. The controls row is non-wrapping (`flex-nowrap`) and horizontally scrollable with a hidden scrollbar on mobile, so pagination always fits in one row without wrapping. Buttons are 44px tall (36px wide on mobile, 44px on larger screens). No inline PT overflow hacks are used.
- Keep loading, empty, and request-error states distinct instead of collapsing failed loads into empty data.
- On a same-workspace refresh, keep populated rows, filters, focus, and valid dialogs mounted. Mark the stable page region with `aria-busy` instead of adding a visible refresh message or replacing content with the initial-load skeleton. While filter or page results are retained as a temporary previous result, keep totals tied to the committed rows and disable row mutations and pagination until the requested result arrives. A transient refresh failure keeps the populated content visible with a scoped retry; a first-load failure still uses the request-error state.

- Successful manual entry create, edit, delete, and inline task creation update the existing list or selection and close the appropriate dialog without success toasts. Direct row timer actions are also quiet; errors and retry controls remain.

### Time Entries URL Query Parameters And Filter State

- The Time Entries route accepts validated URL query parameters: `dateFrom` and `dateTo` as ISO timestamps with inclusive start and exclusive end boundaries, `projectId` and `taskId` as UUIDs, and `page` as a positive integer.
- Filters initialize from the URL before the first list request is sent. Direct links with filter parameters, page reloads, and Back/Forward navigation all restore the filter state from the URL before any entries load.
- Visible controls (date range picker, project autocomplete, task autocomplete, paginator) stay synchronized with the URL. Control-driven filter changes update the URL in place; dashboard card navigation deep links into the page with the card's filter parameters preserved.
- Invalid URL parameters are discarded or clamped to valid defaults: non-UUID project/task IDs are ignored, out-of-range page values fall back to the first page, and reversed date ranges are discarded. Valid parameters in the same URL are still applied, so a single invalid value does not reject the whole filter set.
- URL filter values use stable resource IDs rather than project or task names. Renaming a project or task does not break the URL; display labels are resolved separately from the ID when hydrating.
- Filters revalidate when workspace/access changes or a referenced resource disappears. When a selected project or task is no longer visible or valid, the invalid filter is cleared and the URL is updated. The page never silently shows all records while retaining an invalid selected label.

## Projects Page

- Initial page load uses a skeleton matching the top-bar breadcrumb state, the search row, and grouped project sections.
- The page uses the same high-level structure as Time Entries: top-bar breadcrumb, grouped content sections, and a card/table shell for each group.
- A lightweight filter row above the grouped project sections uses the shared `FilterAutoComplete` search with `show-clear` and placeholder copy `Search projects or tasks`, plus `Status` and `Updated` PrimeVue `<Select>` controls.
- Search suggestions include both project names and task names from the currently loaded visible data set; project suggestions render their main label in bold and task suggestions render regular weight.
- The combined search and the structured filters operate on already loaded visible projects and tasks on the frontend. Do not document them as backend free-text or backend filter endpoints.
- Project-name matches keep the full matching project group visible.
- Task-name matches keep the parent project visible and narrow visible task rows to the matching tasks.
- `Status` options are `All statuses`, `Open`, and `Closed`.
- `Updated` options are `Any time`, `Today`, `Last 7 days`, and `Older`.
- `Status` and `Updated` filters narrow task rows and only keep project groups that still contain at least one matching task.
- Clearing the search and resetting the status and updated selects restores the full grouped project list.
- Search, status, and updated filters operate entirely on the loaded project/task collections and never trigger a request. Keep the filter row and populated groups mounted during a refresh, expose refresh through `aria-busy` on the stable page region without inserting a visible status row, and retain them with a scoped retry after a transient refresh failure. The skeleton is reserved for the first load.
- Content is grouped by visible project instead of by day.
- Projects does not display tracked-duration totals for projects or tasks. Keep task status and updated metadata here; tracked time is displayed in the existing Time Entries view.
- Render external-reference projects and their tasks in these existing groups, with a compact `External` tag. Do not add external-only pages, routes, sections, or pickers.
- Project headers stack the title and visible task count; desktop places the External tag and own-time help on the right. The task table hides the column-heading strip while preserving the `Task`, `Status`, and `Updated` column content. External mobile cards place the timer action before the title, keep title/source next, status/updated metadata below, and the External tag at the bottom.
- For a project returned with `accessScope: own-time`, show a focusable/tappable `?` help control on the project card. Its tooltip says `You can only see your own time and tasks with your time entries.` Hide peer members, peer time, member counts, and tasks without the current user's entries. Do not show the restriction for full `project` scope.
- Use server `capabilities` for controls. Own-time scope cannot create, edit, close, delete, or otherwise manage shared tasks/projects; full project scope keeps existing controls and rights.
- Each project section header shows the project name on the left and a primary icon-only PrimeVue `<Button>` with a `plus` icon on the right. The action uses tooltip/accessibility copy `Add task`.
- Tasks for that project render beneath the project header inside the same section card.
- At and above `640px`, each project section keeps the existing task table layout without a column-heading strip. The task row representing the authoritative running timer is highlighted.
- Below `640px`, each project section renders stacked mobile task cards instead of the fixed-width desktop task table. The timer action appears before the task title, and the task card representing the authoritative running timer is highlighted.
- Task rows/cards include a direct timer action immediately beside the task-title group, plus the clickable task title, status, and updated metadata. With no running timer it starts a fresh timer and uses `Start timer for <task title>` tooltip/accessibility copy; the matching running task shows `Stop timer for <task title>` and stops only after rechecking the authoritative current timer.
- When another task or workspace owns the running timer, a task's start action remains visibly blocked but opens the existing top-bar task-and-timer stop-first guidance instead of issuing a start request or duplicating cross-workspace copy in Projects. A stale start conflict refreshes shared timer state and opens that same guidance. Pending or still-loading timer state is natively disabled to avoid duplicate requests.
- When the task is backed by a synced GitHub issue, show a separate external-link icon beside the title that opens the source issue in a new browser tab. Updated metadata uses browser-local `Today`/`Yesterday`/weekday-plus-time formatting.
- Clicking the task title opens the shared task PrimeVue `<Dialog>` in update mode.
- The same task dialog is used for both create and update flows.
- The project-level add-task icon action opens the same dialog in create mode with that project already selected.
- Create mode includes `Default billable for time entries` and initializes it from the selected project's default billable value.
- Update mode pre-fills the selected project, task title, and editable task fields, including the task-level default billable value.
- Update mode uses PrimeVue `<Select>` for the fixed task status choice `Open`/`Closed`; this is a page-specific fixed-choice exception to the predictive single-select default.
- If a task default billable value changes after time entries already exist for that task, save the new default immediately for future entries, then show a follow-up popup that asks only whether existing time entries for that task should also be updated.
- The task dialog must ship as a true popup dialog overlay. Do not render create or update forms inline inside the Projects page layout.
- Delete is triggered from inside the task edit dialog and uses the shared confirmation dialog pattern before permanently removing the task.
- Task deletion is available only when the task has no related time entries.
- Tasks with related time entries return a `409 Conflict` from the backend when deletion is attempted, and the Projects page surfaces that message without removing the task locally.
- Task responses do not include `canDelete`, `hasTimeEntries`, or other delete-eligibility metadata, so the Projects page must not rely on precomputed delete availability.
- Task lists show active tasks by default and exclude inactive tasks from the default grouped list.
- Keep loading, empty, and request-error states distinct instead of collapsing failed loads into empty data.

- Successful task create, edit, delete, and direct timer actions update the existing rows, selection, and dialogs without routine success toasts. Billable backfill retains its result-count feedback.

## Profile Page

- Initial page load uses a skeleton matching the profile form and GitHub connection card before rendering disconnected, empty, or request-error states.
- The account card avatar shows the member's stored avatar image when one is available and falls back to member initials when it is absent or fails to load. This is the member's own avatar and is independent of the GitHub connection card avatar below it.
- Editable display name backed by `PATCH /users/me`.
- Display-name input is enabled and prefilled from the current user profile.
- `Save changes` persists the latest valid display name and `Cancel` restores the latest persisted value.
- A disabled placeholder row does not satisfy the editable display-name requirement.
- GitHub connection card fields must reflect the current API contract only: `githubUserId`, `login`, `avatarUrl`, `connectedAt`, and `updatedAt`. `connectedAt` and `updatedAt` render as browser-local user-facing timestamps rather than raw ISO strings.
- GitHub connection card required states: loading, request-error, disconnected, connected, and redirecting/connecting. A connected identity also shows separate organization-discovery and personal GitHub App data authorization readiness without exposing token material.
- `Connect GitHub` and `Reconnect` use the OAuth account-link flow. It grants identity, organization setup, and GitHub Project scopes. `Authorize GitHub data` is a separate GitHub App action for private repository, issue, and Project browsing/import.
- A missing OAuth organization permission offers OAuth recovery without disabling an already-working GitHub App data grant. A missing GitHub App data grant does not disable OAuth organization setup.
- This card does not indicate whether a workspace GitHub App installation is ready for timer starts, and tracking errors do not add a reconnect call to action here.
- Disconnect uses the shared PrimeVue `<ConfirmDialog>` confirmation pattern before removing the identity and both personal GitHub credential families. Its copy explains that workspace installations, saved projects/tasks, and time history remain. The card disables Disconnect and explains the required recovery when the server reports no verified alternative sign-in method.
- After successful local unlink, a provider-revocation warning is shown through the existing toast pattern when GitHub cannot confirm revocation.
- Successful profile saves and ordinary GitHub disconnects are quiet; the persisted name and authoritative connection card confirm the result.
- A supported successful GitHub OAuth callback quietly removes its handled query parameters, including when the connection-status read fails. Error callbacks retain their error toast and query cleanup; status-read failures retain their request-error state and retry. Do not render callback banners.
- When `avatarUrl` is `null`, do not render the avatar row in the GitHub connection card.
- Disconnect confirmation and callback notifications should use standard PrimeVue `<ConfirmDialog>` and `<Toast>` components; do not invent custom dialog or toast patterns for this page.
- Sign out is owned by the shared header profile dropdown; do not render a duplicate sign-out action in the Profile page content.

## Login Page

- `/login` renders as a standalone unauthenticated route-level page outside the authenticated app shell.
- The login page does not render the sidebar, top-bar timer surface, or in-shell workspace navigation.
- Use the approved `Login Page` `.pen` screen as the desktop parity source.
- The left brand panel keeps the existing product value copy and workspace-management summary cards.
- The main panel title is `Sign in` with email/password fields ordered `Email`, then `Password`.
- The password field label row carries the `Forgot?` password-recovery link on its right edge (brand color via the brand token (`text-brand`), 13px, weight 600), above the password input. The shared `AuthSignInForm` renders it through its optional `forgotPasswordTo` prop. The `.pen` places the link inline with the password input row; the PrimeVue `Password` component structure renders it in the label row instead. This is a documented PrimeVue-only deviation (see `.pen` parity task 9.5).
- Clicking the `Forgot?` link navigates to `/auth/forgot-password` without submitting the login form, without clearing the entered email state, and without changing login submission behavior. The recovery page it opens is documented below.
- The primary action is `Sign in`.
- `Continue with Google` remains a secondary sign-in action below the primary action.
- Google popup sign-in sends its Firebase ID token and, when available, the Google ID token to the immediate backend exchange. The backend verifies the paired Google proof when Firebase lacks verified email. Neither credential is retained in application storage or logs; rejected exchanges use existing guest-state cleanup without another form.
- `Continue with GitHub` is offered as a secondary sign-in action when GitHub sign-in is enabled for the environment (`VITE_GITHUB_SIGNIN_ENABLED`). It is **backend-driven**: the button leaves the SPA and navigates to the API (`/auth/github/start`), which runs the GitHub OAuth flow and redirects back to the `/auth/github/callback` route with a one-time code that is exchanged for a session. For a verified account with no memberships, the normal session exchange automatically provisions a personal workspace named `Workspace`; an existing member keeps the selected existing workspace. Pending invitations remain a separate acceptance flow. This sign-in is independent of the GitHub App integration.
- Add a secondary outlined `Create workspace` action below `Continue with Google`. It links to `/register` and opens the register new workflow without changing the login form state.
- Keep the register action visually secondary to both sign-in actions. Do not render it as a second filled primary button.
- The left brand panel carries a `Browser extension` callout below the feature cards: a puzzle icon, the title `Browser extension`, the line `Track time right from your browser`, and a trailing arrow. It opens in a new tab so an in-progress sign-in survives. It is intro content, not a sign-in action, and never renders inside the sign-in form.
- The callout sends the user to the extension's install page (`VITE_EXTENSION_INSTALL_URL`). With that value unset the callout is omitted entirely — no placeholder and no inactive link — so no environment shows a dead end.
- The admin login shows the same callout, driven by the same value; both register screens carry none. The shared intro panel exposes it through an optional slot each login fills.

### Login Page Approved Visual Treatment

The approved `.pen` auth screens (user login, admin login, and both register screens) share one visual language. The implementation follows the `.pen` as parity source; where the running app still differs, the `.pen` wins.

- The brand panel uses a 135° linear gradient from `#6E3AA0` to `#2E1442`, with the logo and hero copy reversed out in white over it.
- At and above the `lg` breakpoint the page background is two equal halves: the brand gradient on the left, the app background on the right. The gradient is painted on that half rather than on a content column, so it always reaches the page edge.
- The intro block and the sign-in card sit inside one horizontally centred row bounded by a maximum width, pushed to opposite ends of it. The gutter from the page's left edge to the intro therefore matches the gutter from the sign-in card to the page's right edge, and neither block drifts to the outer edges as the display gets wider.
- Each of the two columns is bounded to half of that centred row, so a column edge can never cross the row's midpoint — which is exactly where the two background halves meet. Neither column may paint its own opaque background either: a panel wider or more opaque than this leaves the brand half looking cut into pieces.
- Below `lg` the layout stacks and the intro block carries the brand gradient itself, since there is no half to paint.
- All four auth screens use the same logo lockup: a white rounded badge with the GiTiempo time-monogram asset.
- The Google and GitHub actions use their brand marks — the four-color Google `G` and the dark GitHub Octocat — rather than generic icons.
- Labeled dividers separate the credential fields, the OAuth actions, and the create-workspace zone so the three ways in read as distinct groups.
- The primary `Sign in` action carries an `↵ Enter` keycap hint.
- Login errors stay scoped to the sign-in attempt. Navigating to `/register` must not reuse or display stale login submission errors.

## Register New Workflow Page

- `/register` renders as a standalone unauthenticated route-level page outside the authenticated app shell.
- The register page does not render the sidebar, top-bar timer surface, or in-shell workspace navigation.
- Use the approved `Register New Workflow` `.pen` screen as the desktop parity source and `Register New Workflow Mobile` as the mobile parity source. The approved frames predate the two-step email-verification flow: keep the frames' panel shell, titles, action row, and visual language while the default field set shrinks to the work email below. The inbox confirmation state and the completion page have no dedicated approved frames and follow the documented states plus the shared auth-page visual language.
- The page creates the first workspace owner account for a new workspace in two steps: `/register` collects the work email only, and the emailed verification link opens the completion page that collects the remaining fields. It does not replace invite acceptance for members joining an existing workspace.
- The left desktop brand panel explains the new-workspace flow: create owner account, name the workspace, continue to dashboard.
- The mobile layout keeps the same content hierarchy while stacking the brand header, email field, and actions in one column.
- The main panel title is `Create workspace` with helper copy explaining that a verification link is sent to finish creating the first workspace owner account.
- Step 1 collects only the `Work email` field. The form does not ask for `Full name`, `Workspace name`, `Password`, password confirmation, or the owner acknowledgement on this page; those fields live on the completion page.
- The primary action is `Create workspace`. Submitting sends the email-only verification request (`POST /auth/register` with `{ email }`) through the shared typed client.
- The secondary account action is an inline `Sign in` link for existing users. It navigates to `/login` and does not compete visually with the primary action.
- A successful step-1 submission switches the register panel to the inbox confirmation state: title `Check your email`, the submitted address highlighted inline, and a `Resend verification email` action that re-submits the same address through the same initial endpoint. The confirmation replaces the form in the same panel, and the resend cooldown is enforced server-side with no extra HTTP feedback.
- Step 1 never establishes a session: no access token, refresh token, or authenticated state is stored, and the user remains outside the authenticated app shell. Registration establishes the session only on the completion page after email ownership is proven.
- Do not add Google sign-up, invite acceptance, or password setup actions to this page unless docs, specs, and design are updated together.
- Registration step 1 implementation must use a shared contract-facing validation schema and a typed frontend API client; do not create an ad hoc route-local fetch path for this workflow.
- The page must not ship as a disabled placeholder. If the registration backend is unavailable, the route should remain unregistered or intentionally gated until the approved contract exists.
- While a step-1 request is submitting, keep the panel shape stable, show loading on `Create workspace`, and prevent duplicate submissions. While a resend is in flight, show loading on `Resend verification email` and prevent duplicate resends.
- Step-1 errors stay inline in the panel and should also use toast feedback for the failed submission. Required mapped cases: rate limiting and registration service unavailability. Every failure feedback stays identical regardless of the address's account state.
- Query and form tests should cover default render, email-only field set, required and invalid-email validation, duplicate-submit prevention, successful inbox confirmation with no credential stored, resend success and resend failure feedback, and each mapped backend error.

## Register Completion Page

- `/register/complete/:token` renders as a standalone unauthenticated route-level page outside the authenticated app shell, using the same split layout and register intro panel as `/register`.
- No dedicated approved `.pen` frame exists for the completion page. Follow the documented states below and the shared auth-page visual language; no new frame or layout redesign is required for these corrections.
- The page is addressed by the opaque verification token as a path segment from the verification email. Opening the page MUST NOT consume the token: mount calls only the read-only preview (`GET /auth/registration/verification/:token`), and the token stays claimable until the completion submission claims it server-side.
- Initial state: keep the panel shape stable and show copy `Checking registration link...` while the preview resolves.
- Invalid-token state: show title `Registration link is not valid`, generic helper copy that the link is invalid or expired, and a primary action `Back to register`. The copy does not distinguish expired, used, or unknown tokens.
- Ready state: show a soft accent notice `Completing registration for <email>` with the pending verification email read-only (it is not an editable input), then the main panel title `Create workspace`, helper copy, and fields ordered `Full name`, `Workspace name`, `Password`, then `Confirm password`, followed by the owner acknowledgement checkbox with desktop copy `I agree to receive workspace email and accept the workspace owner responsibility.`
- Password fields use PrimeVue `<Password>` controls with feedback disabled. The password minimum matches the shared completion payload (`8` characters), and the confirmation must match before submission.
- The primary action is `Create workspace`. Submitting sends `POST /auth/complete-registration` with `{ token, fullName, workspaceName, password, ownerAcknowledgement }` through the shared typed client; the confirmation password never leaves the browser.
- A successful completion establishes the normal app session from the returned token pair (the same token-storage path as login) and redirects to the dashboard.
- While a completion submission is in flight, keep the panel shape stable, show loading on `Create workspace`, and prevent duplicate submissions.
- Completion errors stay inline in the panel without navigating away, and no credential is stored for any failure state. Required mapped cases: generic token failure (`invalid_verification_token`, with a `Request a new link` action back to `/register`), claimed address (`email_registered_elsewhere`, guiding to sign in instead), weak password, invalid workspace name, and throttling. Failure feedback classifies the reason generically and never exposes why the token was unusable beyond that classification.
- Query and form tests should cover the preview-on-mount without token consumption, the checking, ready, and invalid states, required-field and confirmation validation, duplicate-submit prevention, successful session entry with dashboard redirect, and each mapped completion failure without stored credentials.

## Invite Accept Page

- `/invites/accept?token=...` renders as a standalone unauthenticated route-level page outside the authenticated app shell.
- The invite accept page does not render the sidebar, top-bar timer surface, or in-shell workspace navigation.
- No dedicated approved `.pen` frame exists for invite acceptance. Follow the documented states below and the shared auth-page visual language; no new frame or layout redesign is required for these corrections.
- The left brand panel explains the invite-only onboarding flow: use invited email, set a password from the invite email if needed, sign in to the Firebase identity, accept invite, continue to dashboard.
- The default main panel title is `Accept invite` with helper copy explaining that the user should sign in with the invited email after setting a password from the invite email if this is their first time.
- If the `token` query parameter is present, show the soft accent token notice `Invite token detected from the email link.`
- If the `token` query parameter is missing or empty, do not show the sign-in form. Render the invalid-link state with title `Invalid invite link`, helper copy that the link is missing or malformed, and a primary action to go to the login page.
- The default form is Firebase email/password sign-in with fields ordered `Email`, then `Password`, followed by the primary action `Accept invite`.
- The page MUST NOT create Firebase email/password accounts in the browser. First-time email/password invitees use the password setup/reset link sent in the invite email; backend invite delivery owns Firebase Admin SDK user provisioning and password setup/reset link generation.
- The secondary account action is `Need a password setup link? Check your invite email or ask an admin to send a fresh invite`; it preserves the invite token and does not expose a browser signup form.
- `Continue with Google` may remain available as an alternative sign-in action; it uses the same invite token and accepts the invite after Firebase returns an identity token for the invited email.
- The page MUST submit `POST /invites/accept` with `{ token, firebaseIdToken, googleIdToken? }` after Firebase sign-in, before trying to create an app API session for a first-time invited user. Forward the transient Google ID token when available so the API can verify a missing-email Firebase identity before accepting the invitation.
- After `POST /invites/accept` returns `204`, the page signs in to the normal app session with the same Firebase identity token and optional paired Google proof, then redirects to the dashboard. Neither credential is stored or logged.
- While acceptance is in progress, keep the panel shape stable, show a loading state on the active action, and prevent duplicate submissions.
- Successful acceptance redirects quietly to the dashboard without a success toast or transient redirect message. Keep the redirect state and busy guards active until navigation completes. If acceptance succeeds but app sign-in fails, retain the recovery panel and its login action.
- API errors stay inline in the panel and use the backend error message when available. Required mapped cases: `Invite not found`, `Invite has expired`, `Invite cannot be accepted`, `Invite email does not match identity`, and `User is already a workspace member`.
- Firebase sign-in errors stay inline in the panel. Required mapped cases: invalid credentials, missing password setup, too-many-requests, disabled account, popup-cancelled Google sign-in, and Google/email mismatch guidance.
- If Firebase sign-in succeeds but `POST /invites/accept` fails, do not silently discard the state. Keep the panel in a recovery state that explains that the Firebase account is signed in but workspace access was not created, and offer the correct next action based on the backend error: retry for transient failures, switch account for email mismatch, or go to login/request a fresh invite for terminal invite failures.
- For expired, missing, already-used, or not-found invite failures, show the invalid-link state and a login-page action instead of leaving the user on a retry-only form.
- For email mismatch, keep the form visible, show the exact mismatch message inline, and allow the user to retry with the correct account.
- For already-member, retain the persistent state explaining that access already exists and its primary `Sign in` action, without a duplicate info toast.
- Keep route-level invite errors distinct from authenticated in-shell request errors.
- Use PrimeVue controls for inputs, buttons, inline messages, loading affordances, and toast feedback where applicable.
- Query-driven invite accept flows must test missing token, success redirect after email/password sign-in, success redirect after Google sign-in, invalid credentials, missing password setup guidance, email mismatch retry, invalid/expired/already-used link handling, already-member handling, sign-in-succeeded-but-accept-failed recovery, and URL cleanup after terminal outcomes.

## Invite Password Setup Page

- `/invites/password-setup?mode=resetPassword&oobCode=...&continueUrl=...` renders as a standalone unauthenticated route-level page outside the authenticated app shell.
- The invite password setup page does not render the sidebar, top-bar timer surface, or in-shell workspace navigation.
- No dedicated approved `.pen` frame exists for invite password setup. Follow the documented states below and the shared auth-page visual language; no new frame or layout redesign is required for these corrections.
- The page handles Firebase password reset/setup action links in app UI while still using Firebase Auth as the password authority.
- The page MUST NOT send raw passwords to GiTiempo APIs. Password validation and reset confirmation happen only through the Firebase browser SDK with `verifyPasswordResetCode` and `confirmPasswordReset`.
- Password length policy: the new password must be at least 8 characters, matching the shared `newPasswordSchema` minimum (Reset Password Landing Page) and `registerCompleteFormSchema` minimum (Register Completion Page). A shorter password is rejected inline with the message `Password must be at least 8 characters.` and does not call `confirmPasswordReset` or show a toast.
- The page reads the Firebase `oobCode` from the action link and validates it before showing the password form.
- If the action link contains a `continueUrl`, preserve its invite token and use it as the post-success return target. The expected success target is `/invites/accept?token=...`.
- Initial state: keep the panel shape stable while validating the action code and show copy `Checking password setup link...`.
- Valid-code state: show title `Set your password`, helper copy explaining that the user is setting a Firebase password (at least 8 characters) for the invited email, the verified email as a soft accent notice, then fields ordered `New password`, `Confirm password`, followed by the primary action `Save password`.
- Password fields use PrimeVue `<Password>` and must have visible labels. Confirm password must match before calling Firebase.
- Success state copy is `Password saved. Return to your invite to sign in and accept access.` with primary action `Continue to invite`; keep this persistent confirmation without a duplicate success toast.
- Invalid or expired action-code state title is `Password setup link expired` with helper copy explaining that the link is invalid, expired, or already used, and a primary action `Back to invite` when an invite token is available or `Go to login` otherwise.
- Firebase reset errors stay inline in the panel. Required mapped cases: invalid/expired action code, weak password, mismatched confirmation, too many requests, and network failure.
- While reset confirmation is in progress, keep the panel shape stable, show loading on `Save password`, and prevent duplicate submissions.
- Query-driven password setup flows must test missing `oobCode`, invalid/expired code, valid code render, too-short password, weak password, confirm-password mismatch, successful password save, invite-token preservation from `continueUrl`, success redirect to invite accept, and fallback login action when no invite token is available.

## Password Recovery Request Page

- `/auth/forgot-password` renders as a standalone unauthenticated route-level page outside the authenticated app shell. It is reached from the `Forgot?` link on the login screen.
- The route is guest-only: an authenticated user navigating to it is redirected away, mirroring the `/login` guest-only behavior.
- The page does not render the sidebar, top-bar timer surface, or in-shell workspace navigation.
- The layout reuses the shared auth visual language through `StandaloneSplitPage` + `AuthIntroPanel`, as on the Login pages; the Invite Password Setup page reuses `StandaloneSplitPage` via its own `InviteOnboardingShell` shell.
- The main panel renders the shared `AuthForgotPasswordForm`: an email `InputText` validated with the shared `emailOnlySchema`, and a gradient primary action `Send reset link`.
- Submitting a valid email calls Firebase `sendPasswordResetEmail` through the shared auth runtime with the continue URL pointing at `/login`. The page never calls a GiTiempo backend API to send the reset email.
- The `url` in `ActionCodeSettings` is the **continue URL** — where Firebase redirects AFTER it processes the action on its handler page. It is NOT the URL that appears as the link in the reset email. The email link URL is controlled by the **Action URL** setting in Firebase Console.
- `handleCodeInApp` is deliberately NOT set. For password reset, Firebase's `__/auth/action` handler always shows its own reset form regardless of this flag; setting `handleCodeInApp: true` only causes a post-action redirect to the continue URL with an already-consumed `oobCode`, which makes the SPA's `/auth/reset-password` page show an invalid-link error.
- Firebase Console setup (required for the SPA to handle reset links directly):
  1. **Action URL**: In Firebase Console → Authentication → Templates → Password reset (or Settings → User actions), set the action URL to the SPA's reset route. Since Firebase Console allows only one Action URL per project, it must point to user-web (the primary app accessible to all users):
     - Staging: `https://gitiempo.itsua.dev/auth/reset-password`
     - Production: `https://app.gitiempo.com/auth/reset-password`
     This makes the email link go directly to user-web with `mode=resetPassword&oobCode=...&apiKey=...` query parameters.
  2. **Authorized domains**: Add all SPA domains to Firebase Console → Authentication → Settings → Authorized domains:
     - Staging: `gitiempo.itsua.dev`, `gitiempo-admin.itsua.dev`
     - Production: `app.gitiempo.com`, `admin.gitiempo.com`
  3. **Password policy**: In Firebase Console → Authentication → Settings → User actions → Password policy, enforce a minimum password length of 8 characters. This is a server-side safety net: the SPA's Zod validation (`newPasswordSchema` `min(8)`) and the Create Workspace form (`registerFormSchema` `min(8)`) already enforce 8 characters client-side, but the Firebase policy ensures consistency when the Firebase-hosted action handler page is used (for example, if the Action URL is not yet configured) or when passwords are set via the Firebase Admin SDK.
  4. **Cross-app redirect**: When admin-web triggers a password reset, the `ActionCodeSettings.url` (continueUrl) is set to `https://<admin-domain>/login`. Firebase includes this as `continueUrl` in the email link. After user-web's `ResetPasswordView` successfully resets the password, it reads `continueUrl` from the query, validates it matches the current app's origin or the counterpart admin app's origin (from `VITE_ADMIN_APP_URL`), and redirects there via `window.location.href`. Unsafe or missing `continueUrl` values fall back to the local `/login` route.
- On success the panel switches to its persistent in-panel confirmation without a duplicate success toast. The confirmation copy is identical for known and unknown emails so the page never reveals whether an account exists.
- On a Firebase request failure show an inline error `Message` plus an error toast (manual dismiss) via `createAppToast` with `logContext: { action: "send-password-reset", feature: "forgot-password" }`, and keep the form available for retry.
- On a client-side validation error (empty or malformed email) show the inline field `Message` only, with no toast, matching the project rule that pure client-side validation stays inline.
- Required mapped Firebase failure cases for the send step: `auth/too-many-requests`, `auth/network-request-failed`, and a generic fallback message for any other Firebase or client error.
- On narrow viewports (below the `lg` breakpoint (1024px)) the page follows the `Register New Workflow Mobile` collapse pattern (verified at 390×844): the brand panel collapses into a full-width top header and the form stacks into a single full-width column. See the parity fallback note below.

## Reset Password Landing Page

- `/auth/reset-password` renders as a standalone route-level page outside the authenticated app shell. It consumes Firebase action-code links with `mode=resetPassword&oobCode=...` query parameters.
- The route uses `allowAuthenticatedGuestFlow`, like the invite password-setup route, so a signed-in user landing from a reset email can still consume the action code.
- The page does not render the sidebar, top-bar timer surface, or in-shell workspace navigation.
- The layout reuses the shared auth visual language through `StandaloneSplitPage` + `AuthIntroPanel`.
- Initial state: keep the panel shape stable while validating the action code on mount and show copy `Checking reset link...`.
- Valid-code state: show the verified Firebase email as a soft-accent notice above the password form (`Reset link verified for {email}`).
- The main panel renders the shared `AuthResetPasswordForm`: `New password` and `Confirm password` PrimeVue `<Password>` fields with `:feedback="false"` and `toggle-mask`, validated with the shared `newPasswordSchema` (minimum 8 characters and the confirmation must match), and a gradient primary action `Update password`.
- The page validates the action code with `verifyPasswordResetCode` before rendering the password form, then confirms the new password with `confirmPasswordReset`, both through the Firebase client SDK. Raw passwords are NEVER sent to any GiTiempo API.
- On success show a success toast through the shared `createAppToast` helper and redirect to `/login`. There is no in-panel success state — a deliberate deviation from the Invite Password Setup precedent (which keeps the user in-panel) because the reset flow ends by returning the user to sign-in.
- With missing query parameters (no `mode`/`oobCode`, or `mode !== "resetPassword"`) switch to an invalid-link panel state with a `Back to password recovery` button (PrimeVue `Button`) back to `/auth/forgot-password`. No toast, matching the invite password-setup precedent for missing parameters.
- When the action code is expired, already used, or invalid at `verifyPasswordResetCode`, switch to the same invalid-link panel state AND show an error toast (manual dismiss) with `logContext: { action: "verify-password-reset-link", feature: "reset-password" }`.
- On a Firebase confirm failure (for example a Firebase-reported weak password or a network failure) show an inline error `Message` plus an error toast (manual dismiss) with `logContext: { action: "confirm-password-reset", feature: "reset-password" }`, and keep the form available for retry.
- Required mapped Firebase failure cases for the confirm step: `auth/expired-action-code` and `auth/invalid-action-code` (fresh-link prompt), `auth/weak-password` (choose a stronger password), `auth/too-many-requests` (wait and retry), `auth/network-request-failed` (check the connection), and a generic fallback message for any other failure.
- On a client-side validation error (too-short or mismatched password) show the inline field `Message` only, with no toast.
- On narrow viewports (below the `lg` breakpoint (1024px)) the page follows the same `Register New Workflow Mobile` collapse pattern (verified at 390×844): brand panel -> top header, single-column full-width form.

### Password Recovery `.pen` Parity Fallback

- The `.pen` does not yet contain dedicated Password Recovery or Reset Password screens (tracked in the `add-password-recovery` design Open Questions). Both pages use the approved auth visual language (`StandaloneSplitPage` + `AuthIntroPanel`) as the parity fallback until dedicated screens exist; adding those screens, including mobile 390×844 variants, is tracked as a follow-up.
- The `.pen` Login screens already contain the `Forgot?` link treatment (brand color, 13px, weight 600), so that approved treatment is the parity source for the link on both login screens.
- PrimeVue-only deviation: the `.pen` places the link inline with the password input row; the PrimeVue `Password` component structure renders it in the label row instead (right edge, above the input). This is a documented PrimeVue-only deviation (see `.pen` parity task 9.5).
- The missing `.pen` mobile variant for the Login screens is pre-existing tech debt and out of scope for this change.
- The recovery/reset pages still collapse with the `Register New Workflow Mobile` pattern below the `lg` breakpoint (1024px), and the `Forgot?` link must remain visible and correctly placed there: right edge of the password label row, with no overflow and no disappearance.

## Cross-App Navigation

- The user SPA should expose authenticated workspace switching when the current user belongs to more than one workspace.
- Place workspace switching in the shared shell profile dropdown and treat it as a session-context change, not as cross-app navigation.
- When the user has only one workspace membership, omit the workspace-switcher section entirely.
- Keep the separate entry point to the admin workspace in the same dropdown below the workspace-switcher section when the admin SPA is available.
- Switching workspaces from `user-web` keeps the user in `user-web`, reloads the shell against the selected workspace context, and refreshes the authoritative current timer without treating the workspace switch itself as proof that no timer is running.

## Error Pages

- 404 Not Found renders as a standalone route-level page outside the authenticated app shell when the user reaches an unknown `user-web` route.
- Standalone `user-web` 403/404 pages do not render the sidebar, top-bar timer surface, or in-shell workspace navigation.
- 404 content uses the shared centered empty/error state pattern: soft accent illustration, eyebrow `404`, title `Page not found`, concise helper copy, and primary action `Back to dashboard`.
- The 404 secondary action `Go back` renders only when the browser history contains a prior entry for the current tab. When no prior history entry exists, omit the secondary action entirely.
- 403 Forbidden renders as a standalone route-level page outside the authenticated app shell when the current user is signed in but lacks access to the requested page or workspace resource.
- 403 content uses the same centered error panel structure with eyebrow `403`, title `You do not have access`, helper copy explaining that the current workspace role cannot open the page, primary action `Back to dashboard`, and secondary action `Switch workspace` when another workspace membership is available.
- The 403 `Switch workspace` action opens the authenticated workspace switcher for the current session. It must not be reused as the cross-app link to `admin-web`.
- Keep both pages distinct from request-error states inside data cards. Route-level 403/404 pages replace the full route surface; request errors stay scoped to the feature surface that failed.
