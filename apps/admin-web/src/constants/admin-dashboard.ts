export const ADMIN_DASHBOARD_ACTIVITY_PREVIEW_LIMIT = 5;
export const ADMIN_DASHBOARD_REPORT_PAGE_LIMIT = 100;
export const ADMIN_DASHBOARD_ACTIVITY_FULL_LIMIT = Number.POSITIVE_INFINITY;

export const ADMIN_DASHBOARD_MISSING_ROLE_MESSAGE =
  'Workspace role is required to view the dashboard.';
export const ADMIN_DASHBOARD_MISSING_TOKEN_MESSAGE = 'Sign in to view the dashboard.';
export const ADMIN_DASHBOARD_LOAD_ERROR_MESSAGE = 'Failed to load dashboard';

export type AdminDashboardActivityDateRangePreset =
  | 'any'
  | 'today'
  | 'last7'
  | 'last30'
  | 'thisMonth';

export type AdminDashboardActivitySortMode = 'newest' | 'oldest' | 'byType';

export type AdminDashboardActivityType = 'invite' | 'member' | 'project' | 'time';

export const ADMIN_DASHBOARD_ACTIVITY_DATE_RANGE_PRESETS: {
  label: string;
  value: AdminDashboardActivityDateRangePreset;
}[] = [
  { label: 'Any time', value: 'any' },
  { label: 'Today', value: 'today' },
  { label: 'Last 7 days', value: 'last7' },
  { label: 'Last 30 days', value: 'last30' },
  { label: 'This month', value: 'thisMonth' },
];

export const ADMIN_DASHBOARD_ACTIVITY_SORT_OPTIONS: {
  label: string;
  value: AdminDashboardActivitySortMode;
}[] = [
  { label: 'Newest first', value: 'newest' },
  { label: 'Oldest first', value: 'oldest' },
  { label: 'By type', value: 'byType' },
];

export const ADMIN_DASHBOARD_ACTIVITY_TYPE_LABELS: Record<AdminDashboardActivityType, string> = {
  invite: 'Invite',
  member: 'Member',
  project: 'Project',
  time: 'Time',
};
