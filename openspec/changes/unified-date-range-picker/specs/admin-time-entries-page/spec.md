# Spec Delta

## MODIFIED Requirements

### Requirement: Project selection and entry discovery
The page SHALL show the projects the viewer can manage and the paginated entries of the selected project, with partial task-title search, member and entry start-time filters. The date range filter SHALL use the shared date-range picker with quick-period presets and single-session custom range selection as defined in the `frontend-date-range` capability. Desktop SHALL use a project sidebar and table. Mobile SHALL place a project selector above entry cards.

#### Scenario: Review the selected project
- **GIVEN** a manager has selected a project
- **WHEN** its entries load
- **THEN** each row or card shows the task, description when present, member, time interval, duration, billable state, status and applicable actions
- **AND** a running interval is identifiable while its end time is unknown

#### Scenario: Filter and change projects
- **GIVEN** a project has several pages of entries
- **WHEN** the manager searches or changes a member or date filter
- **THEN** matching entries and pagination totals reflect the selected project and filters starting at the first page
- **WHEN** the manager selects another project
- **THEN** that project's results and eligible controls replace the previous selection, even if a previous request finishes later

#### Scenario: Date range filter uses shared picker with quick periods
- **GIVEN** the manager is on the admin time entries page
- **WHEN** the manager opens the date range filter
- **THEN** the shared date-range picker renders with six quick-period presets and custom range selection
- **AND** selecting a quick period or completing a custom range applies the filter immediately without a confirmation step
- **AND** the entry list refreshes without a full-page reload while the picker remains interactive

#### Scenario: Filter by a historical member
- **GIVEN** a past contributor has entries in the project and no longer has access
- **WHEN** the manager filters entries by member
- **THEN** that contributor remains selectable for filtering even though they cannot receive a new entry

#### Scenario: No authorized projects or no matching time
- **GIVEN** the project list or filtered entry list has loaded
- **WHEN** the viewer has no manageable project or no entries match in the selected project
- **THEN** the page distinguishes those empty states and offers creation only when a selected project can accept new entries
