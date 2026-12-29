import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PrimeVue from 'primevue/config';
import Tag from 'primevue/tag';
import type * as VueRouter from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  OrganizationSummary,
  WorkspaceSettingsResponse,
  WorkspaceGitHubInstallation,
  WorkspaceGitHubOrganizationResponse,
} from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';
import { ApiError, createAuthenticatedApiClient } from '@gitiempo/web-shared/http';

import { createTestQueryClient, createTestQueryPlugin } from '@/test/query-client';
import type * as OrganizationsClient from '@/services/admin-organizations-client';
import { useAuthStore } from '@/stores/auth';

const testMocks = vi.hoisted(() => ({
  addWorkspaceGitHubOrganization: vi.fn(),
  archiveOrganization: vi.fn(),
  assignMember: vi.fn(),
  backfillProjectBillableDefault: vi.fn(),
  completeWorkspaceGitHubInstallation: vi.fn(),
  convertToAllowed: vi.fn(),
  createOrganization: vi.fn(),
  deleteOrganization: vi.fn(),
  errorToast: vi.fn(),
  getGitHubConnectionStatus: vi.fn(),
  getManagementSummary: vi.fn(),
  getWorkspaceSettings: vi.fn(),
  listAvailableGitHubOrganizations: vi.fn(),
  listMembers: vi.fn(),
  listOrganizations: vi.fn(),
  listProjectTasks: vi.fn(),
  listProjectTimeEntries: vi.fn(),
  listProjects: vi.fn(),
  listWorkspaceGitHubInstallations: vi.fn(),
  listWorkspaceGitHubOrganizations: vi.fn(),
  navigateToExternalHref: vi.fn(),
  removeAssignment: vi.fn(),
  removeWorkspaceGitHubOrganization: vi.fn(),
  renameOrganization: vi.fn(),
  requireConfirmation: vi.fn(),
  reverifyWorkspaceGitHubInstallation: vi.fn(),
  routeQuery: {} as Record<string, unknown>,
  routerPush: vi.fn(),
  setupWorkspaceGitHubInstallation: vi.fn(),
  successToast: vi.fn(),
  unarchiveOrganization: vi.fn(),
  unlinkFromAllowList: vi.fn(),
  updateProject: vi.fn(),
}));

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof VueRouter>();

  return {
    ...actual,
    useRouter: () => ({ push: testMocks.routerPush }),
    useRoute: () => ({ query: testMocks.routeQuery }),
  };
});

vi.mock('@/services/admin-members-client', () => ({
  adminMembersClient: {
    listMembers: testMocks.listMembers,
  },
}));

vi.mock('@/services/admin-organizations-client', () => ({
  adminOrganizationsClient: {
    archiveOrganization: testMocks.archiveOrganization,
    convertToAllowed: testMocks.convertToAllowed,
    createOrganization: testMocks.createOrganization,
    deleteOrganization: testMocks.deleteOrganization,
    listOrganizations: testMocks.listOrganizations,
    renameOrganization: testMocks.renameOrganization,
    unarchiveOrganization: testMocks.unarchiveOrganization,
    unlinkFromAllowList: testMocks.unlinkFromAllowList,
  },
}));

vi.mock('@/services/admin-settings-client', () => ({
  getAdminSettingsClient: () => ({
    addWorkspaceGitHubOrganization:
      testMocks.addWorkspaceGitHubOrganization,
    completeWorkspaceGitHubInstallation:
      testMocks.completeWorkspaceGitHubInstallation,
    getGitHubConnectionStatus: testMocks.getGitHubConnectionStatus,
    getWorkspaceSettings: testMocks.getWorkspaceSettings,
    listAvailableGitHubOrganizations:
      testMocks.listAvailableGitHubOrganizations,
    listWorkspaceGitHubInstallations:
      testMocks.listWorkspaceGitHubInstallations,
    listWorkspaceGitHubOrganizations:
      testMocks.listWorkspaceGitHubOrganizations,
    removeWorkspaceGitHubOrganization:
      testMocks.removeWorkspaceGitHubOrganization,
    reverifyWorkspaceGitHubInstallation:
      testMocks.reverifyWorkspaceGitHubInstallation,
    setupWorkspaceGitHubInstallation:
      testMocks.setupWorkspaceGitHubInstallation,
  }),
}));

vi.mock('@/services/admin-projects-client', () => ({
  adminProjectsClient: {
    assignMember: testMocks.assignMember,
    backfillProjectBillableDefault: testMocks.backfillProjectBillableDefault,
    getManagementSummary: testMocks.getManagementSummary,
    listProjectTasks: testMocks.listProjectTasks,
    listProjectTimeEntries: testMocks.listProjectTimeEntries,
    listProjects: testMocks.listProjects,
    removeAssignment: testMocks.removeAssignment,
    updateProject: testMocks.updateProject,
  },
}));

vi.mock('@/services/external-navigation', () => ({
  navigateToExternalHref: testMocks.navigateToExternalHref,
}));

vi.mock('@/composables/feedback/useConfirmation', () => ({
  useConfirmation: () => ({
    requireConfirmation: testMocks.requireConfirmation,
  }),
}));

vi.mock('@/composables/feedback/useToasts', () => ({
  useToasts: () => ({
    errorToast: testMocks.errorToast,
    successToast: testMocks.successToast,
  }),
}));

import ProjectsView from './ProjectsView.vue';

const ALLOWED_ORG_ID = '11111111-1111-4111-8111-111111111111';
const EXTERNAL_ORG_ID = '22222222-2222-4222-8222-222222222222';
const MANUAL_ORG_ID = '33333333-3333-4333-8333-333333333333';
const ARCHIVED_ORG_ID = '44444444-4444-4444-8444-444444444444';

function createDeferred<T>() {
  const deferred = {} as {
    promise: Promise<T>;
    resolve: (..._args: [T]) => void;
    reject: (reason: Error) => void;
  };

  deferred.promise = new Promise<T>((res, reject) => {
    deferred.resolve = res;
    deferred.reject = reject;
  });

  return deferred;
}

function createProject(
  options: {
    defaultBillableForTasks?: boolean;
    isActive?: boolean;
    name?: string;
    organization?: { classification: string; displayName: string; id: string } | null;
    timeRoundingStepMinutes?: number | null;
  } = {},
) {
  const isActive = options.isActive ?? true;

  return {
    color: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    defaultBillableForTasks: options.defaultBillableForTasks ?? true,
    description: null,
    id: isActive ? 'project-active' : 'project-archived',
    isActive,
    members: [],
    name: options.name ?? (isActive ? 'Project Orion' : 'Legacy Project'),
    ...(options.organization === undefined
      ? {}
      : { organization: options.organization }),
    source: 'manual',
    timeRoundingStepMinutes: options.timeRoundingStepMinutes ?? null,
    totalSeconds: 0,
    updatedAt: '2026-05-01T10:00:00.000Z',
    visibility: 'public',
    workspaceId: '33333333-3333-4333-8333-333333333333',
  };
}

function createOrganizationSummary(
  overrides: Partial<OrganizationSummary> = {},
): OrganizationSummary {
  return {
    id: ALLOWED_ORG_ID,
    avatarUrl: null,
    canonicalLogin: 'acme-corp',
    classification: 'allowed',
    createdAt: '2026-05-01T10:00:00.000Z',
    displayName: 'Acme Corp',
    isArchived: false,
    projectCount: 3,
    activeProjectCount: 3,
    activeTaskCount: 0,
    runningTimeEntryCount: 0,
    updatedAt: '2026-05-01T10:00:00.000Z',
    ...overrides,
  };
}

function createOrganizationsFixture(): OrganizationSummary[] {
  return [
    createOrganizationSummary(),
    createOrganizationSummary({
      id: EXTERNAL_ORG_ID,
      canonicalLogin: 'northwind-labs',
      classification: 'external',
      displayName: 'Northwind Labs',
      projectCount: 5,
      activeProjectCount: 4,
    }),
    createOrganizationSummary({
      id: MANUAL_ORG_ID,
      canonicalLogin: null,
      classification: 'manual',
      displayName: 'Field Crews',
      projectCount: 0,
      activeProjectCount: 0,
    }),
    createOrganizationSummary({
      id: ARCHIVED_ORG_ID,
      canonicalLogin: 'legacy-holding',
      classification: 'allowed',
      displayName: 'Legacy Holding',
      isArchived: true,
      projectCount: 0,
      activeProjectCount: 0,
    }),
  ];
}

const connectedGitHubStatus = {
  account: {
    avatarUrl: null,
    connectedAt: '2026-06-18T00:00:00.000Z',
    githubUserId: 'github-user-1',
    login: 'octocat',
    updatedAt: '2026-06-18T00:00:00.000Z',
  },
  capabilities: {
    organizationDiscovery: 'ready',
    personalData: 'ready',
  },
  disconnect: 'allowed',
  oauth: {
    missingScopes: [],
    status: 'authorized',
  },
  status: 'connected',
} as const;

const WORKSPACE_GITHUB_ORGANIZATION_ID = '55555555-5555-4555-8555-555555555555';
const WORKSPACE_GITHUB_INSTALLATION_ID =
  '00000000-0000-4000-8000-000000000007';

function createWorkspaceGitHubOrganizationFixture(
  organizationLogin = 'acme-corp',
): WorkspaceGitHubOrganizationResponse {
  return {
    createdAt: '2026-06-01T10:00:00.000Z',
    createdByUserId: '22222222-2222-4222-8222-222222222222',
    id: WORKSPACE_GITHUB_ORGANIZATION_ID,
    organizationLogin,
    workspaceId: '33333333-3333-4333-8333-333333333333',
  };
}

function createInstallationFixture(
  status: WorkspaceGitHubInstallation['status'],
): WorkspaceGitHubInstallation {
  return {
    id: WORKSPACE_GITHUB_INSTALLATION_ID,
    installationId: '4',
    organizationId: '1',
    organizationLogin: 'acme-corp',
    recoveryReason: null,
    status,
    verifiedAt: status === 'verified' ? '2026-06-01T00:00:00.000Z' : null,
  };
}

function createWorkspaceSettingsFixture(
  overrides: Partial<WorkspaceSettingsResponse> = {},
): WorkspaceSettingsResponse {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    currency: 'USD',
    defaultHourlyRate: null,
    id: '77777777-7777-4777-8777-777777777777',
    timeRoundingStepMinutes: 5,
    timeZone: 'UTC',
    updatedAt: '2026-01-01T00:00:00.000Z',
    workspaceId: '33333333-3333-4333-8333-333333333333',
    ...overrides,
  };
}

function mockMatchMedia(matches = false): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
}

const tooltipDirective = {
  mounted(el: HTMLElement, binding: { value: unknown }): void {
    el.setAttribute('data-tooltip', String(binding.value));
  },
};

const ProjectsTableStub = {
  name: 'ProjectsTable',
  emits: [
    'edit-project',
    'new-project',
    'update:expandedRows',
    'clear-filters',
    'update:filters',
    'update:page',
  ],
  props: {
    archivedOrganizationIds: { type: Object, default: null },
    busyProjectId: { type: String, default: null },
    emptyDescription: { type: String, required: true },
    expandedRows: { type: Object, required: true },
    hasActiveFilters: Boolean,
    filters: { type: Object, required: true },
    hoursFilterOptions: { type: Array, required: true },
    isMobileViewport: { type: Boolean, required: true },
    loading: { type: Boolean, required: true },
    memberFilterOptions: { type: Array, required: true },
    newProjectDisabled: { type: Boolean, default: false },
    page: { type: Number, required: true },
    rows: { type: Array, required: true },
    rowsPerPage: { type: Number, required: true },
    sourceFilterOptions: { type: Array, required: true },
    title: { type: String, required: true },
    visibilityFilterOptions: { type: Array, required: true },
  },
  template: `<div data-testid="projects-table">
    <h2 data-testid="projects-panel-title">{{ title }}</h2>
    <slot name="badge" />
    {{ rows.length }} rows | page={{ page }} of {{ rowsPerPage }} | {{ memberFilterOptions.length }} member filters | loading={{ loading }} | search={{ filters.global }} | empty={{ emptyDescription }} | archived-orgs={{ archivedOrganizationIds ? archivedOrganizationIds.size : 0 }} | busy={{ busyProjectId }} | new-project-disabled={{ newProjectDisabled }}
    <button
      v-if="rows[0]"
      data-testid="project-edit-intent"
      @click="$emit('edit-project', rows[0].project)"
    />
    <button
      data-testid="project-filter-intent"
      @click="$emit('update:filters', { global: 'orion' })"
    />
    <button
      data-testid="project-new-intent"
      @click="$emit('new-project')"
    />
    <slot v-if="rows[0]" name="row-expansion" :row="rows[0]" />
  </div>`,
};

const ProjectEditFormStub = {
  name: 'ProjectEditForm',
  props: {
    allMembers: { type: Array, required: true },
    project: { type: Object, required: true },
    saving: { type: Boolean, default: false },
    unarchiveDisabled: { type: Boolean, default: false },
    workspaceRoundingStepMinutes: { type: Number, default: 1 },
  },
  template: `
    <div data-testid="project-edit-form">
      Edit {{ project.name }} with {{ allMembers.length }} members | saving={{ saving }} | rounding={{ workspaceRoundingStepMinutes }}
      <button
        data-testid="project-edit-save"
        @click="$emit('save', { name: project.name, defaultBillableForTasks: project.defaultBillableForTasks, timeRoundingStepMinutes: null, visibility: 'private', memberIds: ['user-3'] })"
      />
      <button
        data-testid="project-edit-save-default-change"
        @click="$emit('save', { name: project.name, defaultBillableForTasks: !project.defaultBillableForTasks, timeRoundingStepMinutes: project.timeRoundingStepMinutes ?? null, visibility: project.visibility, memberIds: [] })"
      />
      <button
        v-if="project.isActive"
        data-testid="project-edit-archive"
        :disabled="saving"
        @click="$emit('archive')"
      />
      <button
        v-else
        data-testid="project-edit-unarchive"
        :disabled="saving || unarchiveDisabled"
        @click="$emit('unarchive')"
      />
      <button
        data-testid="project-edit-cancel"
        :disabled="saving"
        @click="$emit('cancelled')"
      />
    </div>
  `,
};

const BillableDefaultBackfillDialogStub = {
  name: 'BillableDefaultBackfillDialog',
  emits: [
    'close',
    'submit',
    'update:updateTasks',
    'update:updateTimeEntries',
  ],
  props: {
    entityName: { type: String, required: true },
    hasTasks: { type: Boolean, required: true },
    hasTimeEntries: { type: Boolean, required: true },
    isOpen: { type: Boolean, required: true },
    isSubmitting: { type: Boolean, default: false },
    updateTasks: { type: Boolean, default: false },
    updateTimeEntries: { type: Boolean, required: true },
    variant: { type: String, required: true },
  },
  template: `
    <div data-testid="project-backfill-dialog">
      {{ entityName }} | tasks={{ hasTasks }} | entries={{ hasTimeEntries }} | updateTasks={{ updateTasks }} | updateEntries={{ updateTimeEntries }} | submitting={{ isSubmitting }} | {{ variant }}
      <button data-testid="project-backfill-submit" @click="$emit('submit')" />
      <button data-testid="project-backfill-close" @click="$emit('close')" />
      <button data-testid="project-backfill-disable-tasks" @click="$emit('update:updateTasks', false)" />
    </div>
  `,
};

const OrganizationAddGitHubDialogStub = {
  name: 'OrganizationAddGitHubDialog',
  emits: ['add', 'close', 'retry', 'retryAvailable', 'update:login'],
  props: {
    availableOrganizations: { type: Array, default: () => [] },
    availableOrganizationsEmptyMessage: { default: null },
    availableOrganizationsInitialLoading: { type: Boolean, default: false },
    availableOrganizationsLoading: { type: Boolean, default: false },
    availableOrganizationsRequestError: { default: null },
    busy: { type: Boolean, default: false },
    canAdd: { type: Boolean, default: false },
    error: { type: String, default: '' },
    gateMessage: { default: null },
    isOpen: { type: Boolean, required: true },
    recoveryChecklist: { default: null },
  },
  data() {
    return { current: '' };
  },
  template: `
    <div v-if="isOpen" data-testid="organization-add-github-dialog">
      OrganizationAddGitHubDialog busy={{ busy }} error={{ error }} canAdd={{ canAdd }} gate={{ gateMessage }}
      <input
        data-testid="organization-add-github-dialog-login"
        :value="current || 'acme-corp'"
        @input="current = $event.target.value; $emit('update:login', current)"
      />
      <button
        data-testid="organization-add-github-dialog-add"
        :disabled="!canAdd || busy"
        @click="$emit('add', current || 'acme-corp')"
      />
      <button data-testid="organization-add-github-dialog-close" @click="$emit('close')" />
      <button
        data-testid="organization-add-github-dialog-retry"
        @click="$emit('retry', current || 'acme-corp')"
      />
      <button
        data-testid="organization-add-github-dialog-retry-available"
        @click="$emit('retryAvailable')"
      />
    </div>
  `,
};

const OrganizationInstallStatusStub = {
  name: 'OrganizationInstallStatus',
  emits: ['install'],
  props: {
    status: { default: null },
  },
  template: `
    <span data-testid="organization-install-status" :data-status="status">
      <button
        v-if="status === 'needs-install'"
        data-testid="organization-install-status-install"
        @click="$emit('install')"
      />
    </span>
  `,
};

const SkeletonStub = {
  name: 'Skeleton',
  template: '<div data-testid="skeleton" />',
};

function organizationDialogStub(
  name: string,
  testId: string,
  submitEvent: string,
  submitPayload?: Record<string, unknown>,
) {
  const submitPayloadSource = submitPayload === undefined
    ? ''
    : JSON.stringify(submitPayload).replace(/"/g, "'");
  const submitEmit = submitPayloadSource
    ? `$emit('${submitEvent}', ${submitPayloadSource})`
    : `$emit('${submitEvent}')`;

  return {
    name,
    emits: ['close', 'retryGithubStatus', submitEvent],
    props: {
      busy: { type: Boolean, default: false },
      error: { type: String, default: '' },
      githubConnected: { type: Boolean, default: true },
      githubStatusError: { type: String, default: '' },
      githubStatusLoading: { type: Boolean, default: false },
      impact: { type: Object, default: null },
      isOpen: { type: Boolean, required: true },
      organization: { type: Object, default: null },
    },
    template: `
      <div v-if="isOpen" data-testid="${testId}">
        ${name} busy={{ busy }} error={{ error }}
        <button data-testid="${testId}-submit" @click="${submitEmit}" />
        <button data-testid="${testId}-close" @click="$emit('close')" />
      </div>
    `,
  };
}

const OrganizationCreateDialogStub = organizationDialogStub(
  'OrganizationCreateDialog',
  'organization-create-dialog',
  'create',
  { displayName: 'Manual QA Team' },
);
const OrganizationRenameDialogStub = organizationDialogStub(
  'OrganizationRenameDialog',
  'organization-rename-dialog',
  'rename',
  { displayName: 'Renamed Org' },
);
const OrganizationArchiveConfirmStub = organizationDialogStub(
  'OrganizationArchiveConfirm',
  'organization-archive-confirm',
  'archive',
);
const OrganizationDeleteConfirmStub = organizationDialogStub(
  'OrganizationDeleteConfirm',
  'organization-delete-confirm',
  'delete',
);
const OrganizationConvertDialogStub = organizationDialogStub(
  'OrganizationConvertDialog',
  'organization-convert-dialog',
  'convertToAllowed',
);
const OrganizationUnlinkConfirmStub = organizationDialogStub(
  'OrganizationUnlinkConfirm',
  'organization-unlink-confirm',
  'unlink',
);

function workspaceToken(workspaceId: string, nonce = 0): string {
  return `header.${btoa(JSON.stringify({ sub: "admin", role: "admin", workspaceId, nonce }))}.signature`;
}

function mountProjectsView(
  token = workspaceToken('A'),
  options: {
    mobile?: boolean;
    realProjectEditor?: boolean;
    realDeleteDialog?: boolean;
    queryClient?: ReturnType<typeof createTestQueryClient>;
  } = {},
) {
  mockMatchMedia(options.mobile ?? false);

  const pinia = createPinia();
  setActivePinia(pinia);

  const authStore = useAuthStore(pinia);
  authStore.accessToken = token;

  return mount(ProjectsView, {
    attachTo: options.realProjectEditor ? document.body : undefined,
    global: {
      directives: {
        tooltip: tooltipDirective,
      },
      plugins: [
        pinia,
        [PrimeVue, giTiempoPrimeVueOptions],
        createTestQueryPlugin(options.queryClient),
      ],
      stubs: {
        BillableDefaultBackfillDialog: BillableDefaultBackfillDialogStub,
        OrganizationAddGitHubDialog: OrganizationAddGitHubDialogStub,
        OrganizationArchiveConfirm: OrganizationArchiveConfirmStub,
        OrganizationConvertDialog: OrganizationConvertDialogStub,
        OrganizationCreateDialog: OrganizationCreateDialogStub,
        OrganizationDeleteConfirm: options.realDeleteDialog ? false : OrganizationDeleteConfirmStub,
        ...(options.realDeleteDialog ? { Teleport: true } : {}),
        OrganizationInstallStatus: OrganizationInstallStatusStub,
        OrganizationRenameDialog: OrganizationRenameDialogStub,
        OrganizationUnlinkConfirm: OrganizationUnlinkConfirmStub,
        ProjectEditForm: options.realProjectEditor ? false : ProjectEditFormStub,
        ProjectsTable: options.realProjectEditor ? false : ProjectsTableStub,
        Skeleton: SkeletonStub,
      },
    },
  });
}

function scopeProjectDataByOrganization(
  organizationProjects: unknown[],
  workspaceProjects: unknown[],
): void {
  testMocks.listProjects.mockImplementation((query?: {
    organizationId?: string;
  }) =>
    Promise.resolve(query?.organizationId ? organizationProjects : workspaceProjects),
  );
  testMocks.getManagementSummary.mockImplementation((query?: {
    organizationId?: string;
  }) =>
    Promise.resolve(
      query?.organizationId
        ? { activeProjects: 3, privateProjects: 1, publicProjects: 2 }
        : { activeProjects: 12, privateProjects: 8, publicProjects: 4 },
    ),
  );
}

interface MenuItemModel {
  command?: () => void;
  disabled?: boolean;
  icon?: string;
  label: string;
  title?: string;
}

// There are two popup menus in the template, and PrimeVue does not inherit
// aria-label onto the component root, so menus are identified by their model.
function menuItemsFrom(
  wrapper: ReturnType<typeof mountProjectsView>,
  matches: (items: MenuItemModel[]) => boolean,
): MenuItemModel[] {
  const menu = wrapper
    .findAllComponents({ name: 'Menu' })
    .find((candidate) =>
      matches(candidate.props('model') as MenuItemModel[]),
    );
  if (!menu) throw new Error('Organization menu not found');

  return menu.props('model') as MenuItemModel[];
}

function createMenuItems(
  wrapper: ReturnType<typeof mountProjectsView>,
): MenuItemModel[] {
  return menuItemsFrom(wrapper, (items) =>
    items.some((item) => item.label === 'Manual organization'),
  );
}

function manageMenuItems(
  wrapper: ReturnType<typeof mountProjectsView>,
): MenuItemModel[] {
  return menuItemsFrom(wrapper, (items) =>
    items.length === 0 || items[0]!.label !== 'Manual organization',
  );
}

function menuItemIn(
  items: MenuItemModel[],
  label: string,
): MenuItemModel {
  const item = items.find((entry) => entry.label === label);
  if (!item) throw new Error(`Menu item ${label} not found`);

  return item;
}

function manageMenuItem(
  wrapper: ReturnType<typeof mountProjectsView>,
  label: string,
): MenuItemModel {
  return menuItemIn(manageMenuItems(wrapper), label);
}

function createMenuItem(
  wrapper: ReturnType<typeof mountProjectsView>,
  label: string,
): MenuItemModel {
  return menuItemIn(createMenuItems(wrapper), label);
}

function restoreFixture(
  overrides: Partial<OrganizationSummary> = {},
): OrganizationSummary {
  return createOrganizationSummary({
    id: ARCHIVED_ORG_ID,
    displayName: 'Legacy Holding',
    classification: 'manual',
    canonicalLogin: null,
    isArchived: true,
    activeProjectCount: 0,
    projectCount: 2,
    inactiveTaskCount: 3,
    ...overrides,
  });
}

function restoreResponse(organization: OrganizationSummary, renamedProjects: Array<{ projectId: string; oldName: string; newName: string }> = []) {
  return {
    organization: {
      ...organization,
      isArchived: false,
      activeProjectCount: organization.projectCount,
      activeTaskCount: organization.inactiveTaskCount,
      inactiveTaskCount: 0,
    },
    affectedProjects: organization.projectCount,
    affectedTasks: organization.inactiveTaskCount,
    renamedProjects,
  };
}

async function mockRestoreTransport(response: Promise<Response>, retry: boolean) {
  const { createAdminOrganizationsClient } = await vi.importActual<typeof OrganizationsClient>(
    '@/services/admin-organizations-client',
  );
  const fetchFn = vi.fn<typeof fetch>();
  if (retry) fetchFn.mockResolvedValueOnce(new Response('{}', { status: 401 }));
  fetchFn.mockReturnValueOnce(response);
  const onRefreshFailed = vi.fn();
  const apiClient = createAuthenticatedApiClient({
    fetchFn,
    getToken: () => useAuthStore().accessToken,
    getSessionVersion: () => useAuthStore().authenticatedSessionVersion,
    refreshAccessToken: async () => {
      useAuthStore().accessToken = workspaceToken('A', 1);
      return useAuthStore().accessToken;
    },
    onRefreshFailed,
  });
  testMocks.unarchiveOrganization.mockImplementationOnce(createAdminOrganizationsClient({ apiClient }).unarchiveOrganization);
  return { fetchFn, onRefreshFailed };
}

async function openUnarchive(
  wrapper: ReturnType<typeof mountProjectsView>,
  organizationId = ARCHIVED_ORG_ID,
) {
  await wrapper.get(`[data-testid="organization-tag-${organizationId}"]`).trigger('click');
  await flushPromises();
  manageMenuItem(wrapper, 'Unarchive').command?.();
  await flushPromises();
  return wrapper.getComponent({ name: 'OrganizationUnarchiveConfirm' });
}

const DELETE_ARCHIVE_REQUIRED = 'The organization must be archived before it can be deleted';
const EMPTY_DELETE_RESULT = { deletedProjects: 0, deletedTasks: 0, deletedTimeEntries: 0 };
const DELETE_SUBMIT = '[data-testid="organization-delete-confirm-submit"]';
const DELETE_CANCEL = '[data-testid="organization-delete-confirm-cancel"]';

async function openDelete(
  wrapper: ReturnType<typeof mountProjectsView>,
  organizationId = MANUAL_ORG_ID,
) {
  await wrapper.get(`[data-testid="organization-tag-${organizationId}"]`).trigger('click');
  await flushPromises();
  const item = manageMenuItem(wrapper, 'Delete permanently');
  expect(item.disabled).toBeFalsy();
  item.command?.();
  await flushPromises();
  return wrapper.getComponent({ name: 'OrganizationDeleteConfirm' });
}

async function mockDeleteConflict(message: string, status = 409) {
  const { createAdminOrganizationsClient } = await vi.importActual<typeof OrganizationsClient>(
    '@/services/admin-organizations-client',
  );
  const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
    new Response(JSON.stringify({ statusCode: status, message, error: 'Conflict' }), { status }),
  );
  const apiClient = createAuthenticatedApiClient({
    fetchFn,
    getToken: () => useAuthStore().accessToken,
    getSessionVersion: () => useAuthStore().authenticatedSessionVersion,
    refreshAccessToken: async () => useAuthStore().accessToken,
    onRefreshFailed: vi.fn(),
  });
  testMocks.deleteOrganization.mockImplementationOnce(createAdminOrganizationsClient({ apiClient }).deleteOrganization);
  return fetchFn;
}

function expectProjectBranch(
  wrapper: ReturnType<typeof mountProjectsView>,
  mobile: boolean,
  projectId: string,
) {
  expect(wrapper.find(`[data-testid="project-mobile-name-${projectId}"]`).exists()).toBe(mobile);
  expect(wrapper.find(`[data-testid="project-name-${projectId}"]`).exists()).toBe(!mobile);
  expect(wrapper.find('[data-testid="projects-stats"]').exists()).toBe(!mobile);
}

describe('ProjectsView', () => {
  beforeEach(() => {
    testMocks.addWorkspaceGitHubOrganization.mockReset();
    testMocks.archiveOrganization.mockReset();
    testMocks.assignMember.mockReset();
    testMocks.backfillProjectBillableDefault.mockReset();
    testMocks.completeWorkspaceGitHubInstallation.mockReset();
    testMocks.convertToAllowed.mockReset();
    testMocks.createOrganization.mockReset();
    testMocks.deleteOrganization.mockReset();
    testMocks.errorToast.mockReset();
    testMocks.getGitHubConnectionStatus.mockReset();
    testMocks.getManagementSummary.mockReset();
    testMocks.getWorkspaceSettings.mockReset();
    testMocks.listAvailableGitHubOrganizations.mockReset();
    testMocks.listMembers.mockReset();
    testMocks.listOrganizations.mockReset();
    testMocks.listProjectTasks.mockReset();
    testMocks.listProjectTimeEntries.mockReset();
    testMocks.listProjects.mockReset();
    testMocks.listWorkspaceGitHubInstallations.mockReset();
    testMocks.listWorkspaceGitHubOrganizations.mockReset();
    testMocks.navigateToExternalHref.mockReset();
    testMocks.removeAssignment.mockReset();
    testMocks.removeWorkspaceGitHubOrganization.mockReset();
    testMocks.renameOrganization.mockReset();
    testMocks.requireConfirmation.mockReset();
    testMocks.reverifyWorkspaceGitHubInstallation.mockReset();
    testMocks.routeQuery = {};
    testMocks.routerPush.mockReset();
    testMocks.setupWorkspaceGitHubInstallation.mockReset();
    testMocks.successToast.mockReset();
    testMocks.unarchiveOrganization.mockReset();
    testMocks.unlinkFromAllowList.mockReset();
    testMocks.updateProject.mockReset();

    testMocks.addWorkspaceGitHubOrganization.mockResolvedValue(
      createWorkspaceGitHubOrganizationFixture(),
    );
    testMocks.completeWorkspaceGitHubInstallation.mockResolvedValue(
      createInstallationFixture('verified'),
    );
    testMocks.listWorkspaceGitHubOrganizations.mockResolvedValue({
      items: [],
    });
    testMocks.listAvailableGitHubOrganizations.mockResolvedValue({
      items: [],
    });
    testMocks.listWorkspaceGitHubInstallations.mockResolvedValue({
      items: [],
    });
    testMocks.reverifyWorkspaceGitHubInstallation.mockResolvedValue(
      createInstallationFixture('verified'),
    );
    testMocks.setupWorkspaceGitHubInstallation.mockResolvedValue({
      expiresAt: '2026-06-01T10:30:00.000Z',
      installationUrl: 'https://github.com/apps/example/installations/new',
      state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
    });

    testMocks.getWorkspaceSettings.mockResolvedValue(
      createWorkspaceSettingsFixture(),
    );
    testMocks.getGitHubConnectionStatus.mockResolvedValue(
      connectedGitHubStatus,
    );
    testMocks.getManagementSummary.mockResolvedValue({
      activeProjects: 0,
      privateProjects: 0,
      publicProjects: 0,
    });
    testMocks.listMembers.mockResolvedValue([]);
    testMocks.listOrganizations.mockResolvedValue({
      data: createOrganizationsFixture(),
    });
    testMocks.listProjects.mockResolvedValue([]);
    testMocks.listProjectTasks.mockResolvedValue([]);
    testMocks.listProjectTimeEntries.mockResolvedValue({
      items: [],
      meta: { limit: 1, page: 1, total: 0, totalPages: 0 },
    });
    testMocks.assignMember.mockResolvedValue(undefined);
    testMocks.archiveOrganization.mockResolvedValue({
      affectedProjects: 1,
      affectedTasks: 2,
      organization: { ...createOrganizationsFixture()[1], isArchived: true },
      stoppedRunningEntries: 0,
    });
    testMocks.backfillProjectBillableDefault.mockResolvedValue({
      tasksUpdated: 0,
      timeEntriesUpdated: 0,
    });
    testMocks.convertToAllowed.mockResolvedValue({
      installationSetup: null,
      organization: {
        ...createOrganizationsFixture()[1],
        classification: 'allowed',
      },
    });
    testMocks.createOrganization.mockResolvedValue(
      createOrganizationSummary({
        canonicalLogin: null,
        classification: 'manual',
        displayName: 'Manual QA Team',
        id: MANUAL_ORG_ID,
        projectCount: 0,
        activeProjectCount: 0,
      }),
    );
    testMocks.deleteOrganization.mockResolvedValue({
      deletedProjects: 0,
      deletedTasks: 0,
      deletedTimeEntries: 0,
    });
    testMocks.removeAssignment.mockResolvedValue(undefined);
    testMocks.renameOrganization.mockResolvedValue(
      createOrganizationSummary({ displayName: 'Renamed Org' }),
    );
    testMocks.unlinkFromAllowList.mockResolvedValue({
      ...createOrganizationsFixture()[0],
      classification: 'external',
    });
    testMocks.updateProject.mockImplementation(
      (projectId: string, input: Partial<ReturnType<typeof createProject>> = {}) =>
        Promise.resolve({
          ...createProject({ isActive: projectId !== 'project-archived' }),
          id: projectId,
          ...input,
        }),
    );
  });

  it.each(
    [false, true].flatMap((mobile) =>
      (['manual', 'external', 'allowed'] as const).map((classification) => ({ mobile, classification })),
    ),
  )('shows complete archived menu and preserves active/preset actions ($classification, mobile=$mobile)', async ({ mobile, classification }) => {
    const organization = restoreFixture({
      classification,
      canonicalLogin: classification === 'manual' ? null : 'legacy-holding',
      inactiveTaskCount: 0,
    });
    testMocks.listOrganizations.mockResolvedValue({ data: [
      ...createOrganizationsFixture().filter(({ id }) => id !== ARCHIVED_ORG_ID),
      organization,
    ] });
    const wrapper = mountProjectsView(undefined, { mobile, realProjectEditor: true });
    try {
      await flushPromises();
      expect(wrapper.find('[data-testid="organization-manage-menu"]').exists()).toBe(false);
      await wrapper.get('[data-testid="organization-tag-ungrouped"]').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="organization-manage-menu"]').exists()).toBe(false);
      await wrapper.get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`).trigger('click');
      await flushPromises();
      expect(manageMenuItems(wrapper).map((item) => item.label)).toEqual([
        'Rename', 'Archive', 'Delete permanently', 'Unlink', 'Install App',
      ]);
      await wrapper.get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).trigger('click');
      await flushPromises();
      expect(wrapper.get('[data-testid="organization-manage-menu"]').attributes('aria-label')).toBe('Manage Legacy Holding');
      expect(manageMenuItems(wrapper).map((item) => item.label)).toEqual(['Rename', 'Unarchive', 'Delete permanently']);
      expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('isMobileViewport')).toBe(mobile);
      expect(wrapper.find('[data-testid="projects-stats"]').exists()).toBe(!mobile);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([false, true])('confirms full hidden-project impact, cancels, retries and reconciles in place (mobile=%s)', async (mobile) => {
    const organization = restoreFixture();
    const response = restoreResponse(organization);
    let restored = false;
    const projects = [
      { ...createProject({ name: 'Orion project', isActive: false, organization }), id: 'orion-project' },
      { ...createProject({ name: 'Hidden project', isActive: false, organization }), id: 'hidden-project' },
    ];
    testMocks.listOrganizations.mockImplementation(async () => ({ data: [restored ? response.organization : organization] }));
    testMocks.listProjects.mockImplementation(async () => projects.map((project) => ({ ...project, isActive: restored })));
    testMocks.getManagementSummary.mockImplementation(async () => ({ activeProjects: restored ? 2 : 0, publicProjects: restored ? 2 : 0, privateProjects: 0 }));
    const pending = createDeferred<unknown>();
    testMocks.unarchiveOrganization
      .mockReturnValueOnce(pending.promise)
      .mockImplementationOnce(async () => {
        restored = true;
        return response;
      });
    const queryClient = createTestQueryClient();
    const cancelQueries = vi.spyOn(queryClient, 'cancelQueries');
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const wrapper = mountProjectsView(undefined, {
      mobile,
      realProjectEditor: true,
      queryClient,
    });
    try {
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      const search = wrapper.get<HTMLInputElement>('input[aria-label="Search projects"]');
      await search.setValue('Orion');
      const tag = wrapper.get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`);
      expect(tag.attributes('aria-pressed')).toBe('true');
      expect(tag.classes()).toContain('opacity-60');
      expect(tag.find('.line-through').exists()).toBe(true);
      expect(document.body.textContent).toContain('2 projects, 3 tasks');
      expect(document.body.textContent).toContain('including those archived separately');
      expect(document.body.textContent).toContain('Stopped timers will stay stopped.');
      expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('rows')).toHaveLength(1);
      document.querySelector<HTMLButtonElement>('[data-testid="organization-unarchive-confirm-cancel"]')!.click();
      await flushPromises();
      expect(dialog.props('isOpen')).toBe(false);
      expect(testMocks.unarchiveOrganization).not.toHaveBeenCalled();
      expect(cancelQueries).not.toHaveBeenCalled();
      expect(invalidateQueries).not.toHaveBeenCalled();
      expect(search.element.value).toBe('Orion');
      expect(tag.attributes('aria-pressed')).toBe('true');

      manageMenuItem(wrapper, 'Unarchive').command?.();
      await flushPromises();
      // PrimeVue's Escape listener is exercised with real transition hooks in
      // OrganizationUnarchiveConfirm.spec.ts; here verify the route handling
      // of the same visibility event without depending on animation timing.
      dialog.getComponent({ name: 'Dialog' }).vm.$emit('update:visible', false);
      await flushPromises();
      expect(dialog.props('isOpen')).toBe(false);
      expect(testMocks.unarchiveOrganization).not.toHaveBeenCalled();
      expect(search.element.value).toBe('Orion');
      expect(tag.attributes('aria-pressed')).toBe('true');

      manageMenuItem(wrapper, 'Unarchive').command?.();
      await flushPromises();
      dialog.vm.$emit('unarchive');
      dialog.vm.$emit('unarchive');
      await flushPromises();
      expect(dialog.props('busy')).toBe(true);
      expect(testMocks.unarchiveOrganization).toHaveBeenCalledTimes(1);
      pending.reject(new ApiError('Restore is busy; try again.', { status: 409 }));
      await flushPromises();
      expect(dialog.props('isOpen')).toBe(true);
      expect(dialog.props('busy')).toBe(false);
      expect(dialog.props('error')).toContain('Restore is busy');
      expect(tag.classes()).toContain('opacity-60');
      expect(invalidateQueries).not.toHaveBeenCalled();
      dialog.vm.$emit('unarchive');
      await flushPromises();
      expect(testMocks.unarchiveOrganization.mock.calls).toEqual([[ARCHIVED_ORG_ID], [ARCHIVED_ORG_ID]]);
      expect(dialog.props('isOpen')).toBe(false);
      expect(tag.attributes('aria-pressed')).toBe('true');
      expect(tag.classes()).not.toContain('opacity-60');
      expect(tag.find('.line-through').exists()).toBe(false);
      expect(search.element.value).toBe('Orion');
      expect(manageMenuItems(wrapper).map((item) => item.label)).toEqual(['Rename', 'Archive', 'Delete permanently']);
      expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
      expect(testMocks.successToast).not.toHaveBeenCalled();
      expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('newProjectDisabled')).toBe(false);
      if (mobile) {
        expect(wrapper.find('[data-testid="project-mobile-archive-orion-project"]').exists()).toBe(true);
        expect(wrapper.find('[data-testid="project-mobile-unarchive-orion-project"]').exists()).toBe(false);
      } else {
        expect(wrapper.get('[data-testid="projects-stats"]').text()).toContain('2');
        await wrapper.get('[data-testid="project-name-orion-project"]').trigger('click');
        expect(wrapper.getComponent({ name: 'ProjectEditForm' }).props('project').isActive).toBe(true);
      }
      expect(invalidateQueries).toHaveBeenCalledTimes(4);
    } finally {
      wrapper.unmount();
    }
  });

  it.each(['listProjects', 'getManagementSummary'] as const)('reports automatic rename names and retries only reads after a committed write when %s fails', async (read) => {
    const organization = restoreFixture();
    testMocks.listOrganizations.mockResolvedValue({ data: [organization] });
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      const response = restoreResponse(organization, [
        { projectId: 'first', oldName: 'Atlas', newName: 'Atlas (2)' },
        { projectId: 'second', oldName: 'Orion', newName: 'Orion (3)' },
      ]);
      testMocks.unarchiveOrganization.mockResolvedValueOnce(response);
      testMocks.listOrganizations.mockResolvedValue({ data: [response.organization] });
      let selectedReads = 0;
      testMocks[read].mockImplementation(async (query?: { organizationId?: string }) => {
        if (query?.organizationId === ARCHIVED_ORG_ID && ++selectedReads === 1) {
          throw new Error('Read failed');
        }
        return read === 'listProjects'
          ? []
          : { activeProjects: 0, privateProjects: 0, publicProjects: 0 };
      });
      dialog.vm.$emit('unarchive');
      await flushPromises();
      expect(dialog.props('isOpen')).toBe(false);
      expect(testMocks.successToast).toHaveBeenCalledWith(expect.stringContaining('name conflicts'));
      expect(testMocks.successToast.mock.calls[0]?.[0]).toContain('Atlas (2)');
      expect(testMocks.successToast.mock.calls[0]?.[0]).toContain('Orion (3)');
      expect(wrapper.text()).toContain('Failed to load projects');
      expect(wrapper.text()).toContain('Read failed');
      await wrapper.getComponent({ name: 'RequestErrorCard' }).vm.$emit('retry');
      await flushPromises();
      expect(wrapper.findComponent({ name: 'RequestErrorCard' }).exists()).toBe(false);
      expect(selectedReads).toBe(2);
      expect(testMocks.unarchiveOrganization).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([false, true])('reopens all 200 project name changes and clears them on workspace switch (mobile=%s)', async (mobile) => {
    const organization = restoreFixture({ projectCount: 201 });
    const renames = Array.from({ length: 200 }, (_, index) => ({
      projectId: String(index),
      oldName: 'Atlas',
      newName: `Atlas (${index + 2})`,
    }));
    const response = restoreResponse(organization, renames);
    testMocks.listOrganizations.mockResolvedValue({ data: [organization] });
    testMocks.unarchiveOrganization.mockResolvedValueOnce(response);
    const wrapper = mountProjectsView(undefined, { mobile });
    try {
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      testMocks.listOrganizations.mockResolvedValue({ data: [response.organization] });
      dialog.vm.$emit('unarchive');
      await flushPromises();
      expect(dialog.props('isOpen')).toBe(false);
      expect(testMocks.successToast).not.toHaveBeenCalled();
      const notice = '[data-testid="organization-rename-notice"]';
      expect(wrapper.get(notice).text()).toContain('Legacy Holding renamed 200 projects because of name conflicts');
      const show = wrapper.get('[data-testid="view-renamed-projects"]');
      const list = () => document.querySelector('[data-testid="renamed-projects"]');
      expect(list()).toBeNull();
      await show.trigger('click');
      await flushPromises();
      expect(list()?.getAttribute('tabindex')).toBe('0');
      expect(Array.from(list()!.children, (row) => row.lastElementChild?.textContent))
        .toEqual(renames.map(({ newName }) => `New name: ${newName}`));
      expect(list()?.firstElementChild?.textContent).toContain('Previous name: Atlas');
      list()!.closest('[role="dialog"]')!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
      await flushPromises();
      expect(list()).toBeNull();
      await show.trigger('click');
      await flushPromises();
      expect(list()?.children).toHaveLength(200);
      expect(testMocks.unarchiveOrganization).toHaveBeenCalledOnce();
      useAuthStore().accessToken = workspaceToken('B');
      await flushPromises();
      expect(list()).toBeNull();
      expect(wrapper.find(notice).exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('keeps even one long rename readable and lets the admin dismiss the notice', async () => {
    const organization = restoreFixture();
    const original = 'A'.repeat(255);
    const renamed = `${original.slice(0, 251)} (2)`;
    testMocks.listOrganizations.mockResolvedValue({ data: [organization] });
    testMocks.unarchiveOrganization.mockResolvedValueOnce(restoreResponse(organization, [
      { projectId: 'first', oldName: original, newName: renamed },
    ]));
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      dialog.vm.$emit('unarchive');
      await flushPromises();
      expect(testMocks.successToast).not.toHaveBeenCalled();
      const notice = wrapper.get('[data-testid="organization-rename-notice"]');
      expect(notice.text()).toContain('renamed 1 project because of name conflicts');
      expect(notice.text()).not.toContain(original);
      await notice.get('[data-testid="view-renamed-projects"]').trigger('click');
      await flushPromises();
      const list = document.querySelector('[data-testid="renamed-projects"]')!;
      expect(list.textContent).toContain(original);
      expect(list.textContent).toContain(renamed);
      list.closest('[role="dialog"]')!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
      await flushPromises();
      await notice.get('button[aria-label="Close"]').trigger('click');
      expect(wrapper.find('[data-testid="organization-rename-notice"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it.each(['Rename', 'Archive'])('hides Unarchive immediately after a legacy %s until a count returns', async (action) => {
    const organization = restoreFixture({ isArchived: action === 'Rename', inactiveTaskCount: 0 });
    const legacy = restoreFixture();
    delete legacy.inactiveTaskCount;
    testMocks.listOrganizations.mockResolvedValueOnce({ data: [organization] });
    const pending = createDeferred<{ data: OrganizationSummary[] }>();
    testMocks.listOrganizations.mockReturnValueOnce(pending.promise);
    testMocks.renameOrganization.mockResolvedValueOnce(legacy);
    testMocks.archiveOrganization.mockResolvedValueOnce({
      organization: legacy, affectedProjects: 0, affectedTasks: 0, stoppedRunningEntries: 0,
    });
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      await wrapper.get(`[data-testid="organization-tag-${organization.id}"]`).trigger('click');
      await flushPromises();
      const labels = () => manageMenuItems(wrapper).map((item) => item.label);
      if (action === 'Rename') expect(labels()).toContain('Unarchive');
      manageMenuItem(wrapper, action).command?.();
      await flushPromises();
      const submit = action === 'Rename' ? 'organization-rename-dialog-submit' : 'organization-archive-confirm-submit';
      await wrapper.get(`[data-testid="${submit}"]`).trigger('click');
      await flushPromises();
      expect(labels()).toEqual(['Rename', 'Delete permanently']);
      pending.resolve({ data: [{ ...legacy, inactiveTaskCount: 0 }] });
      await flushPromises();
      expect(labels()).toEqual(['Rename', 'Unarchive', 'Delete permanently']);
      expect(testMocks.unarchiveOrganization).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([
    { present: true, chooseAll: false },
    { present: false, chooseAll: false },
    { present: true, chooseAll: true },
  ])('recovers only a still-visible restore selection (present=$present, chooseAll=$chooseAll)', async ({ present, chooseAll }) => {
    const organization = restoreFixture();
    const result = restoreResponse(organization);
    testMocks.listOrganizations.mockResolvedValueOnce({ data: [organization] })
      .mockRejectedValueOnce(new ApiError('Missing', { status: 404 }))
      .mockRejectedValueOnce(new ApiError('Missing', { status: 404 }))
      .mockResolvedValueOnce({ data: present ? [result.organization] : [] });
    testMocks.unarchiveOrganization.mockResolvedValueOnce(result);
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      await wrapper.get('[data-testid="project-filter-intent"]').trigger('click');
      dialog.vm.$emit('unarchive');
      await flushPromises();
      expect(dialog.props('isOpen')).toBe(false);
      expect(wrapper.find(`[data-testid="organization-tag-${organization.id}"]`).exists()).toBe(false);
      const reads = testMocks.listProjects.mock.calls.length;
      if (chooseAll) {
        await wrapper.get('[data-testid="organization-tag-all"]').trigger('click');
        await flushPromises();
        expect(testMocks.listProjects).toHaveBeenCalledTimes(reads + 1);
        expect(testMocks.listProjects).toHaveBeenLastCalledWith({ organizationId: undefined });
      }
      await wrapper.get('[data-testid="organizations-retry"]').trigger('click');
      await flushPromises();
      const expectedId = present && !chooseAll ? organization.id : undefined;
      expect(wrapper.get(`[data-testid="organization-tag-${expectedId ?? 'all'}"]`).attributes('aria-pressed')).toBe('true');
      expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('filters').global).toBe('orion');
      expect(testMocks.listProjects).toHaveBeenCalledTimes(reads + 1);
      expect(testMocks.listProjects).toHaveBeenLastCalledWith({ organizationId: expectedId });
      expect(testMocks.unarchiveOrganization).toHaveBeenCalledOnce();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([
    { selection: ARCHIVED_ORG_ID, present: true, chooseAll: false },
    { selection: MANUAL_ORG_ID, present: true, chooseAll: false },
    { selection: MANUAL_ORG_ID, present: false, chooseAll: false },
    { selection: ARCHIVED_ORG_ID, present: true, chooseAll: true },
    { selection: 'ungrouped', present: true, chooseAll: false },
  ])('recovers the current selection after a late restore and list errors ($selection, present=$present, chooseAll=$chooseAll)', async ({ selection, present, chooseAll }) => {
    const organization = restoreFixture();
    const other = restoreFixture({ id: MANUAL_ORG_ID, displayName: 'Other organization' });
    const restored = restoreResponse(organization, [{ projectId: 'atlas', oldName: 'Atlas', newName: 'Atlas (2)' }]);
    const pending = createDeferred<unknown>();
    testMocks.listOrganizations.mockResolvedValue({ data: [organization, other] });
    testMocks.unarchiveOrganization.mockReturnValueOnce(pending.promise);
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      const first = await openUnarchive(wrapper);
      first.vm.$emit('unarchive');
      await flushPromises();
      useAuthStore().accessToken = workspaceToken('B');
      await flushPromises();
      useAuthStore().accessToken = workspaceToken('A', 2);
      await flushPromises();
      await wrapper.get(`[data-testid="organization-tag-${selection}"]`).trigger('click');
      await wrapper.get('[data-testid="project-filter-intent"]').trigger('click');
      await flushPromises();
      expect(wrapper.get(`[data-testid="organization-tag-${selection}"]`).attributes('aria-pressed')).toBe('true');

      const fresh = present ? [restored.organization, other] : [restored.organization];
      testMocks.listOrganizations
        .mockResolvedValue({ data: fresh })
        .mockRejectedValueOnce(new ApiError('Missing', { status: 404 }))
        .mockRejectedValueOnce(new ApiError('Read failed', { status: 404 }));
      pending.resolve(restored);
      await flushPromises();
      expect(wrapper.find(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).exists()).toBe(false);
      expect(wrapper.find('[data-testid="organizations-retry"]').exists()).toBe(true);
      const reads = testMocks.listProjects.mock.calls.length;
      if (chooseAll) {
        await wrapper.get('[data-testid="organization-tag-all"]').trigger('click');
        await flushPromises();
        expect(testMocks.listProjects).toHaveBeenCalledTimes(reads + 1);
      }
      await wrapper.get('[data-testid="organizations-retry"]').trigger('click');
      await flushPromises();
      const expected = present && !chooseAll ? selection : 'all';
      expect(wrapper.get(`[data-testid="organization-tag-${expected}"]`).attributes('aria-pressed')).toBe('true');
      expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('filters').global).toBe('orion');
      expect(testMocks.listProjects).toHaveBeenCalledTimes(reads + 1);
      expect(testMocks.listProjects).toHaveBeenLastCalledWith({
        organizationId: expected === 'all' ? undefined : expected === 'ungrouped' ? 'none' : expected,
      });
      expect(testMocks.unarchiveOrganization).toHaveBeenCalledOnce();
      expect(testMocks.successToast).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([null, 404, 503])('keeps a new confirmation of the same organization accurate after late success from an earlier visit (readError=%s)', async (readError) => {
    const organization = restoreFixture();
    const restored = restoreResponse(organization);
    const pending = createDeferred<unknown>();
    testMocks.listOrganizations.mockResolvedValue({ data: [organization] });
    testMocks.unarchiveOrganization.mockReturnValueOnce(pending.promise);
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      const first = await openUnarchive(wrapper);
      first.vm.$emit('unarchive');
      await flushPromises();
      useAuthStore().accessToken = workspaceToken('B');
      await flushPromises();
      useAuthStore().accessToken = workspaceToken('A', 2);
      await flushPromises();
      const current = await openUnarchive(wrapper);
      expect(current.props('organization')).toMatchObject({ id: ARCHIVED_ORG_ID, isArchived: true });
      testMocks.listOrganizations.mockResolvedValue({ data: [restored.organization] });
      if (readError === 404) {
        testMocks.listOrganizations
          .mockRejectedValueOnce(new ApiError('Missing', { status: 404 }))
          .mockRejectedValueOnce(new ApiError('Read failed', { status: 404 }));
      } else if (readError === 503) {
        testMocks.listOrganizations.mockRejectedValueOnce(new ApiError('Unavailable', { status: 503 }));
      }
      pending.resolve(restored);
      await flushPromises();
      expect(current.props('isOpen')).toBe(true);
      expect(current.props('busy')).toBe(false);
      expect(current.props('error')).toBe('');
      if (readError !== null) {
        if (readError === 404) {
          expect(current.props('organization')).toBeNull();
        } else {
          expect(current.props('organization')).toMatchObject({ id: ARCHIVED_ORG_ID, isArchived: true, inactiveTaskCount: undefined });
          expect(manageMenuItems(wrapper).map((item) => item.label)).not.toContain('Unarchive');
          expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
        }
        current.vm.$emit('unarchive');
        await flushPromises();
        expect(testMocks.unarchiveOrganization).toHaveBeenCalledOnce();
        await wrapper.get('[data-testid="organizations-retry"]').trigger('click');
        await flushPromises();
        expect(current.props('isOpen')).toBe(true);
      }
      expect(current.props('organization')).toMatchObject({ id: ARCHIVED_ORG_ID, isArchived: false });
      expect(manageMenuItems(wrapper).map((item) => item.label)).toContain('Archive');
      current.vm.$emit('unarchive');
      await flushPromises();
      expect(testMocks.unarchiveOrganization).toHaveBeenCalledOnce();
      expect(testMocks.successToast).not.toHaveBeenCalled();
      current.vm.$emit('close');
      await flushPromises();
      expect(current.props('isOpen')).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([404, 503])('after a missing restore route keeps only a retryable target on list error %s', async (status) => {
    testMocks.listOrganizations.mockResolvedValue({ data: [restoreFixture()] });
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      const reads = testMocks.listOrganizations.mock.calls.length;
      const projectReads = testMocks.listProjects.mock.calls.length;
      scopeProjectDataByOrganization([], [createProject({ name: 'Recovered project' })]);
      testMocks.unarchiveOrganization.mockRejectedValueOnce(new ApiError('Missing', { status: 404 }));
      testMocks.listOrganizations
        .mockRejectedValueOnce(new ApiError('Missing', { status: 404 }))
        .mockRejectedValueOnce(new ApiError('Read failed', { status }));
      dialog.vm.$emit('unarchive');
      await flushPromises();
      expect(testMocks.listOrganizations).toHaveBeenCalledTimes(reads + 2);
      expect(dialog.props('isOpen')).toBe(status === 503);
      expect(dialog.props('busy')).toBe(false);
      expect(testMocks.listProjects).toHaveBeenCalledTimes(projectReads);
      if (status === 404) {
        await wrapper.get('[data-testid="organizations-retry"]').trigger('click');
        await flushPromises();
        expect(testMocks.listOrganizations).toHaveBeenCalledTimes(reads + 3);
        expect(dialog.props('isOpen')).toBe(false);
        expect(testMocks.listProjects).toHaveBeenCalledTimes(projectReads + 1);
        expect(testMocks.listProjects).toHaveBeenLastCalledWith({ organizationId: undefined });
        expect(wrapper.get('[data-testid="projects-panel-title"]').text()).toBe('All projects');
        expect(wrapper.get('[data-testid="projects-table"]').text()).toContain('1 rows');
        expect(wrapper.get('[data-testid="projects-stats"]').text()).toContain('12');
      } else {
        expect(dialog.props('organization')).toMatchObject({ id: ARCHIVED_ORG_ID, isArchived: true });
      }
      expect(testMocks.unarchiveOrganization).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([
    { rotate: false, recheck: false },
    { rotate: true, recheck: false },
    { rotate: false, recheck: true },
    { rotate: true, recheck: true },
  ])('reconciles the legacy summary after a 404 without resubmission (rotate=$rotate, recheck=$recheck)', async ({ rotate, recheck }) => {
    const organization = restoreFixture({ inactiveTaskCount: undefined });
    testMocks.listOrganizations.mockResolvedValue({ data: [organization] });
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      await wrapper.get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).trigger('click');
      await flushPromises();
      expect(manageMenuItems(wrapper).map((item) => item.label)).toEqual(['Rename', 'Delete permanently']);
      testMocks.listOrganizations.mockResolvedValueOnce({ data: [{ ...organization, inactiveTaskCount: 0 }] });
      manageMenuItem(wrapper, 'Rename').command?.();
      await flushPromises();
      wrapper.getComponent({ name: 'OrganizationRenameDialog' }).vm.$emit('rename', { displayName: 'Legacy Holding' });
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      const pending = createDeferred<Response>();
      const { fetchFn } = await mockRestoreTransport(pending.promise, rotate);
      const reads = testMocks.listOrganizations.mock.calls.length;
      if (recheck) testMocks.listOrganizations.mockRejectedValueOnce(new ApiError('Not Found', { status: 404 }));
      testMocks.listOrganizations.mockResolvedValue({ data: [organization] });
      dialog.vm.$emit('unarchive');
      await flushPromises();
      if (rotate) useAuthStore().accessToken = workspaceToken('A', 2);
      pending.resolve(new Response('{}', { status: 404 }));
      await flushPromises();
      expect(testMocks.listOrganizations).toHaveBeenCalledTimes(reads + (recheck ? 2 : 1));
      expect(fetchFn).toHaveBeenCalledTimes(rotate ? 2 : 1);
      expect(dialog.props('isOpen')).toBe(false);
      expect(manageMenuItems(wrapper).map((item) => item.label)).toEqual(['Rename', 'Delete permanently']);
      expect(wrapper.get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).classes()).toContain('opacity-60');
      expect(testMocks.unarchiveOrganization).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([false, true])('dismisses even an unsubmitted restore confirmation on a workspace switch (mobile=%s)', async (mobile) => {
    testMocks.listOrganizations.mockResolvedValue({ data: [restoreFixture()] });
    const wrapper = mountProjectsView(undefined, { mobile });
    try {
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      expect(dialog.props('isOpen')).toBe(true);
      useAuthStore().accessToken = workspaceToken('B');
      await flushPromises();
      expect(dialog.props('isOpen')).toBe(false);
      expect(wrapper.get('[data-testid="organization-tag-all"]').attributes('aria-pressed')).toBe('true');
      expect(testMocks.unarchiveOrganization).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([false, true])('ignores a retried 401 whose body arrives in a new workspace visit (returnToA=%s)', async (returnToA) => {
    testMocks.listOrganizations.mockResolvedValue({ data: [restoreFixture()] });
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      const body = createDeferred<unknown>();
      const unauthorized = new Response(null, { status: 401 });
      const read = vi.spyOn(unauthorized, 'json').mockReturnValue(body.promise);
      const { onRefreshFailed } = await mockRestoreTransport(Promise.resolve(unauthorized), true);
      dialog.vm.$emit('unarchive');
      await flushPromises();
      expect(read).toHaveBeenCalledOnce();
      useAuthStore().accessToken = workspaceToken('B');
      await flushPromises();
      if (returnToA) {
        useAuthStore().accessToken = workspaceToken('A', 2);
        await flushPromises();
      }
      const current = await openUnarchive(wrapper);
      body.resolve({ message: 'Old session expired' });
      await flushPromises();
      expect(onRefreshFailed).not.toHaveBeenCalled();
      expect(current.props('isOpen')).toBe(true);
      expect(current.props('error')).toBe('');
      expect(testMocks.errorToast).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it('explains automatic renames when the token rotates again in the same visit during a retry', async () => {
    const original = restoreFixture();
    const restored = restoreResponse(original, [{
      projectId: '11111111-1111-4111-8111-111111111111', oldName: 'Atlas', newName: 'Atlas (2)',
    }]);
    testMocks.listOrganizations.mockResolvedValue({ data: [original] });
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      const pending = createDeferred<Response>();
      const { fetchFn, onRefreshFailed } = await mockRestoreTransport(pending.promise, true);
      dialog.vm.$emit('unarchive');
      await flushPromises();
      expect(fetchFn).toHaveBeenCalledTimes(2);
      useAuthStore().accessToken = workspaceToken('A', 2);
      testMocks.listOrganizations.mockResolvedValue({ data: [restored.organization] });
      pending.resolve(new Response(JSON.stringify(restored)));
      await flushPromises();
      expect(dialog.props('isOpen')).toBe(false);
      expect(testMocks.successToast).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Atlas (2)'));
      expect(testMocks.errorToast).not.toHaveBeenCalled();
      expect(onRefreshFailed).not.toHaveBeenCalled();
      expect(fetchFn).toHaveBeenCalledTimes(2);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([
    { returnToA: false, succeeds: true },
    { returnToA: false, succeeds: false },
    { returnToA: true, succeeds: true },
    { returnToA: true, succeeds: false },
  ].flatMap((scenario) => [false, true].map((retry) => ({ ...scenario, retry }))))(
    'isolates an old restore from the current visit and dialog ($returnToA, success=$succeeds, retry=$retry)',
  async ({ returnToA, succeeds, retry }) => {
    const original = restoreFixture();
    const other = restoreFixture({ id: MANUAL_ORG_ID, displayName: 'Current confirmation' });
    const restored = restoreResponse(original, [{ projectId: '11111111-1111-4111-8111-111111111111', oldName: 'Atlas', newName: 'Atlas (2)' }]);
    let workspace = 'A';
    let applied = false;
    const oldPending = createDeferred<Response>();
    const newPending = createDeferred<unknown>();
    const aProject = { ...createProject({ name: 'Atlas', isActive: false, organization: original }), id: 'atlas' };
    const bProject = { ...createProject({ name: 'Workspace B Orion', organization: other }), id: 'b-project' };
    testMocks.listOrganizations.mockImplementation(async () => ({
      data: workspace === 'A' ? [applied ? restored.organization : original, other] : [other],
    }));
    testMocks.listProjects.mockImplementation(async () => workspace === 'A'
      ? [{ ...aProject, name: applied ? 'Atlas (2)' : 'Atlas', isActive: applied }]
      : [bProject]);
    testMocks.getManagementSummary.mockImplementation(async () => ({
      activeProjects: workspace === 'A' ? Number(applied) : 1,
      privateProjects: workspace === 'A' ? 1 : 0,
      publicProjects: workspace === 'A' ? 0 : 1,
    }));
    const { fetchFn, onRefreshFailed } = await mockRestoreTransport(oldPending.promise, retry);
    testMocks.unarchiveOrganization.mockReturnValueOnce(newPending.promise);
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const wrapper = mountProjectsView(undefined, { queryClient });
    try {
      await flushPromises();
      const first = await openUnarchive(wrapper);
      first.vm.$emit('unarchive');
      await flushPromises();
      expect(fetchFn).toHaveBeenCalledTimes(retry ? 2 : 1);
      expect(fetchFn).toHaveBeenLastCalledWith(`/organizations/${ARCHIVED_ORG_ID}/unarchive`, expect.objectContaining({
        method: 'POST',
        headers: { Authorization: `Bearer ${workspaceToken('A', Number(retry))}` },
        body: undefined,
      }));
      workspace = 'B';
      useAuthStore().accessToken = workspaceToken('B');
      await flushPromises();
      if (returnToA) {
        workspace = 'A';
        useAuthStore().accessToken = workspaceToken('A', 2);
        await flushPromises();
        expect(wrapper.get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).classes()).toContain('opacity-60');
      }
      const current = await openUnarchive(wrapper, MANUAL_ORG_ID);
      await wrapper.get('[data-testid="project-filter-intent"]').trigger('click');
      current.vm.$emit('unarchive');
      await flushPromises();
      const initialOrganizationReads = testMocks.listOrganizations.mock.calls.length;
      const initialProjectReads = testMocks.listProjects.mock.calls.length;
      const initialSummaryReads = testMocks.getManagementSummary.mock.calls.length;
      function expectWorkspaceBData() {
        expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('rows')).toMatchObject([
          { project: { id: 'b-project', name: 'Workspace B Orion', isActive: true } },
        ]);
        const stats = wrapper.findAllComponents({ name: 'StatCard' });
        expect(Object.fromEntries(stats.map((card) => [card.props('label'), card.props('value')])))
          .toEqual({ 'Active Projects': 1, Private: 0, Public: 1 });
      }
      if (!returnToA) expectWorkspaceBData();
      applied = succeeds;
      oldPending.resolve(new Response(JSON.stringify(succeeds ? restored : { message: 'Old request failed' }), {
        status: succeeds ? 200 : 409,
      }));
      await flushPromises();

      expect(fetchFn).toHaveBeenCalledTimes(retry ? 2 : 1);
      expect(onRefreshFailed).not.toHaveBeenCalled();
      expect(current.props('isOpen')).toBe(true);
      expect(current.props('busy')).toBe(true);
      expect(current.props('error')).toBe('');
      expect(current.props('organization')?.id).toBe(MANUAL_ORG_ID);
      expect(wrapper.get(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).attributes('aria-pressed')).toBe('true');
      expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('filters').global).toBe('orion');
      expect(testMocks.successToast).not.toHaveBeenCalled();
      expect(testMocks.errorToast).not.toHaveBeenCalled();
      expect(testMocks.listOrganizations).toHaveBeenCalledTimes(initialOrganizationReads + Number(returnToA && succeeds));
      expect(testMocks.getManagementSummary).toHaveBeenCalledTimes(initialSummaryReads + Number(returnToA && succeeds));
      expect(testMocks.listProjects).toHaveBeenCalledTimes(initialProjectReads + (returnToA && succeeds ? 2 : 0));
      expect(invalidate).toHaveBeenCalledTimes(succeeds ? 4 : 0);
      if (succeeds) {
        expect(invalidate.mock.calls.every(([filters]) =>
          typeof filters !== 'function' &&
          (filters?.queryKey?.[1] as {workspaceId?: string})?.workspaceId === 'A')).toBe(true);
      }
      if (returnToA) {
        expect(wrapper.get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).classes().includes('opacity-60')).toBe(!succeeds);
      } else {
        expect(wrapper.find(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).exists()).toBe(false);
        expectWorkspaceBData();
      }
      newPending.reject(new ApiError('Current retry', { status: 409 }));
      await flushPromises();
      expect(current.props('busy')).toBe(false);
      expect(current.props('error')).toContain('Current retry');
    } finally {
      wrapper.unmount();
    }
  });

  it('refreshes a remounted current Projects view without closing its new dialog or clearing filters', async () => {
    const organization = restoreFixture();
    const response = restoreResponse(organization, [{ projectId: 'atlas', oldName: 'Atlas', newName: 'Atlas (2)' }]);
    let restored = false;
    const pending = createDeferred<unknown>();
    testMocks.listOrganizations.mockImplementation(async () => ({ data: [restored ? response.organization : organization] }));
    testMocks.listProjects.mockImplementation(async (query?: { organizationId?: string }) => {
      const project = {
        ...createProject({ name: restored ? 'Atlas (2)' : 'Atlas', isActive: restored, organization }),
        id: 'atlas',
      };
      return query?.organizationId
        ? [project]
        : [project, { ...createProject({ name: 'Ungrouped project' }), id: 'ungrouped' }];
    });
    testMocks.getManagementSummary.mockImplementation(async () => ({ activeProjects: Number(restored), privateProjects: 0, publicProjects: Number(restored) }));
    testMocks.unarchiveOrganization.mockReturnValueOnce(pending.promise);
    const queryClient = createTestQueryClient();
    const original = mountProjectsView(undefined, { queryClient });
    await flushPromises();
    const originalDialog = await openUnarchive(original);
    originalDialog.vm.$emit('unarchive');
    await flushPromises();
    original.unmount();
    const current = mountProjectsView(undefined, { queryClient });
    try {
      await flushPromises();
      await current.get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).trigger('click');
      current.getComponent({ name: 'ProjectsTable' }).vm.$emit('update:filters', { global: 'Atlas' });
      await flushPromises();
      manageMenuItem(current, 'Rename').command?.();
      await flushPromises();
      expect(current.getComponent({ name: 'ProjectsTable' }).props('rows')[0].project.isActive).toBe(false);
      const reads = testMocks.listOrganizations.mock.calls.length;
      restored = true;
      pending.resolve(response);
      await flushPromises();
      expect(testMocks.listOrganizations).toHaveBeenCalledTimes(reads + 1);
      expect(current.getComponent({ name: 'OrganizationRenameDialog' }).props('isOpen')).toBe(true);
      expect(current.getComponent({ name: 'ProjectsTable' }).props('filters').global).toBe('Atlas');
      expect(current.get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).attributes('aria-pressed')).toBe('true');
      expect(current.get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).classes()).not.toContain('opacity-60');
      expect(current.getComponent({ name: 'ProjectsTable' }).props('rows')[0].project).toMatchObject({ name: 'Atlas (2)', isActive: true });
      expect(current.get('[data-testid="projects-stats"]').text()).toContain('1');
      expect(current.get('[data-testid="organization-tag-all"]').text()).toContain('2');
      expect(current.get('[data-testid="organization-tag-ungrouped"]').text()).toContain('1');
      expect(manageMenuItems(current).map((item) => item.label)).toEqual(['Rename', 'Archive', 'Delete permanently']);
      expect(testMocks.successToast).not.toHaveBeenCalled();
    } finally {
      current.unmount();
    }
  });

  it.each(['initial-first', 'replacement-first', 'stale-error', 'replacement-error'] as const)('finishes a superseded initial Projects load after late success (%s)', async (order) => {
    const organization = restoreFixture();
    const response = restoreResponse(organization);
    let restored = false;
    const pending = createDeferred<unknown>();
    const initial = createDeferred<unknown[]>();
    const replacement = createDeferred<unknown[]>();
    const staleProject = createProject({ name: 'Stale project', isActive: false, organization });
    const freshProjects = [
      { ...createProject({ name: 'Fresh project', organization }), id: 'fresh-project' },
      { ...createProject({ name: 'Ungrouped' }), id: 'ungrouped-project' },
    ];
    testMocks.listOrganizations.mockImplementation(async () => ({ data: [restored ? response.organization : organization] }));
    testMocks.getManagementSummary.mockImplementation(async () => ({ activeProjects: restored ? 2 : 0, privateProjects: 0, publicProjects: 2 }));
    testMocks.listProjects.mockImplementation(async () => restored ? freshProjects : [staleProject]);
    testMocks.unarchiveOrganization.mockReturnValueOnce(pending.promise);
    const wrapper = mountProjectsView();
    try {
      await flushPromises();
      const dialog = await openUnarchive(wrapper);
      dialog.vm.$emit('unarchive');
      await flushPromises();
      useAuthStore().accessToken = workspaceToken('B');
      await flushPromises();
      testMocks.listProjects.mockReturnValueOnce(initial.promise);
      testMocks.listMembers.mockResolvedValueOnce([{ displayName: 'Stale member', userId: 'stale' }]);
      useAuthStore().accessToken = workspaceToken('A', 2);
      await flushPromises();
      expect(wrapper.findComponent({ name: 'ManagementPageSkeleton' }).exists()).toBe(true);
      const reads = testMocks.listProjects.mock.calls.length;
      testMocks.listProjects.mockReturnValueOnce(replacement.promise);
      testMocks.listMembers.mockResolvedValue([{ displayName: 'Fresh member', userId: 'fresh' }]);
      restored = true;
      pending.resolve(response);
      await flushPromises();
      expect(testMocks.listProjects).toHaveBeenCalledTimes(reads + 1);
      if (order === 'initial-first') {
        initial.resolve([staleProject]);
        await flushPromises();
        expect(wrapper.findComponent({ name: 'ManagementPageSkeleton' }).exists()).toBe(true);
      }
      if (order === 'replacement-error') {
        replacement.reject(new Error('Replacement failed'));
        initial.resolve([staleProject]);
        await flushPromises();
        expect(wrapper.text()).toContain('Replacement failed');
        wrapper.getComponent({ name: 'RequestErrorCard' }).vm.$emit('retry');
        await flushPromises();
        expect(testMocks.listProjects).toHaveBeenCalledTimes(reads + 2);
      } else {
        replacement.resolve(freshProjects);
        await flushPromises();
        if (order === 'replacement-first') initial.resolve([staleProject]);
        if (order === 'stale-error') initial.reject(new Error('Stale failure'));
        await flushPromises();
        expect(testMocks.listProjects).toHaveBeenCalledTimes(reads + 1);
      }
      expect(wrapper.findComponent({ name: 'ManagementPageSkeleton' }).exists()).toBe(false);
      expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('rows')).toHaveLength(2);
      expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('memberFilterOptions')).toEqual([{ label: 'Fresh member', value: 'fresh' }]);
      expect(wrapper.get('[data-testid="organization-tag-all"]').text()).toContain('2');
      expect(wrapper.get('[data-testid="organization-tag-ungrouped"]').text()).toContain('1');
      const stats = wrapper.findAllComponents({ name: 'StatCard' });
      expect(stats.find((card) => card.props('label') === 'Active Projects')?.props('value')).toBe(2);
      const refresh = createDeferred<unknown[]>();
      testMocks.listProjects.mockReturnValueOnce(refresh.promise);
      await wrapper.get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`).trigger('click');
      await flushPromises();
      expect(wrapper.findComponent({ name: 'ManagementPageSkeleton' }).exists()).toBe(false);
      refresh.resolve(freshProjects);
      await flushPromises();
    } finally {
      wrapper.unmount();
    }
  });

  it('mounts on the All projects selection with workspace-wide preset counts', async () => {
    const organizationProject = createProject({
      name: 'Org Project',
      organization: {
        classification: 'allowed',
        displayName: 'Acme Corp',
        id: ALLOWED_ORG_ID,
      },
    });
    const ungroupedProject = createProject({ name: 'Standalone Project' });
    scopeProjectDataByOrganization([organizationProject], [
      organizationProject,
      ungroupedProject,
    ]);

    const wrapper = mountProjectsView();
    await flushPromises();

    expect(wrapper.get('[data-testid="projects-panel-title"]').text()).toBe(
      'All projects',
    );
    expect(
      wrapper.get('[data-testid="projects-panel"]').findAllComponents(Tag),
    ).toHaveLength(0);
    expect(wrapper.get('[data-testid="projects-stats"]').text()).toContain('12');
    expect(
      wrapper.get('[data-testid="organization-tag-all"]').text(),
    ).toContain('2');
    expect(
      wrapper.get('[data-testid="organization-tag-ungrouped"]').text(),
    ).toContain('1');
    expect(testMocks.listProjects).toHaveBeenCalledWith({
      organizationId: undefined,
    });
    expect(testMocks.getManagementSummary).toHaveBeenCalledWith({
      organizationId: undefined,
    });
  });

  it('keeps filters on organization switch and resets them within that organization', async () => {
    const organizationProject = createProject({
      name: 'Project Orion',
      organization: {
        classification: 'allowed',
        displayName: 'Acme Corp',
        id: ALLOWED_ORG_ID,
      },
    });
    const matchingProjects = Array.from({ length: 21 }, (_, index) => ({
      ...organizationProject,
      id: `orion-${index}`,
    }));
    const organizationProjects = [
      ...matchingProjects,
      { ...organizationProject, id: 'billing', name: 'Billing' },
    ];
    scopeProjectDataByOrganization(organizationProjects, organizationProjects);

    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper.get('[data-testid="project-filter-intent"]').trigger('click');
    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain(
      'search=orion',
    );

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();

    // The selection change must trigger exactly one projects fetch: the
    // organizations composable selection watcher refreshes via the
    // `refreshProjects` callback. `useAdminProjectsData` no longer watches
    // the same ref.
    expect(testMocks.listProjects).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[data-testid="projects-panel-title"]').text()).toBe(
      'Acme Corp',
    );
    const panelTags = wrapper
      .get('[data-testid="projects-panel"]')
      .findAllComponents(Tag);
    expect(panelTags).toHaveLength(1);
    expect(panelTags[0].props('value')).toBe('Allowed');
    expect(wrapper.get('[data-testid="projects-stats"]').text()).toContain('3');
    expect(wrapper.get('[data-testid="projects-stats"]').text()).not.toContain(
      '12',
    );
    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain(
      '21 rows',
    );
    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain(
      'search=orion',
    );
    expect(testMocks.listProjects).toHaveBeenLastCalledWith({
      organizationId: ALLOWED_ORG_ID,
    });
    expect(testMocks.getManagementSummary).toHaveBeenLastCalledWith({
      organizationId: ALLOWED_ORG_ID,
    });

    const table = wrapper.getComponent(ProjectsTableStub);
    table.vm.$emit('update:page', 2);
    await flushPromises();
    expect(table.props('page')).toBe(2);
    table.vm.$emit('clear-filters');
    await flushPromises();

    expect(table.props('page')).toBe(1);
    expect(table.props('hasActiveFilters')).toBe(false);
    expect(table.props('rows')).toHaveLength(22);
    expect(table.props('title')).toBe('Acme Corp');
    expect(
      wrapper.get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`).attributes('aria-pressed'),
    ).toBe('true');
    expect(testMocks.listProjects).toHaveBeenCalledTimes(2);
    expect(testMocks.getManagementSummary).toHaveBeenCalledTimes(2);
  });

  it('renders the tag bar on mobile and switches selection from it', async () => {
    scopeProjectDataByOrganization([createProject()], [
      createProject(),
      createProject(),
    ]);

    const wrapper = mountProjectsView(workspaceToken('A'), { mobile: true });
    await flushPromises();

    expect(
      wrapper.find('[data-testid="organization-tag-bar"]').exists(),
    ).toBe(true);
    expect(wrapper.find('[data-testid="projects-stats"]').exists()).toBe(false);

    await wrapper
      .get('[data-testid="organization-tag-ungrouped"]')
      .trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="projects-panel-title"]').text()).toBe(
      'Ungrouped',
    );
    expect(testMocks.listProjects).toHaveBeenLastCalledWith({
      organizationId: 'none',
    });
  });

  it('keeps the single-column layout with the tag bar on desktop', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    expect(
      wrapper.find('[data-testid="organization-tag-all"]').exists(),
    ).toBe(true);
    expect(wrapper.find('[data-testid="projects-stats"]').exists()).toBe(true);
  });

  it('opens the manual create dialog from the organization type menu and submits through the composable', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    expect(createMenuItems(wrapper).map((item) => item.label)).toEqual([
      'Manual organization',
      'GitHub organization',
    ]);

    createMenuItem(wrapper, 'Manual organization').command?.();
    await flushPromises();

    expect(
      wrapper.find('[data-testid="organization-create-dialog"]').exists(),
    ).toBe(true);

    await wrapper
      .get('[data-testid="organization-create-dialog-submit"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.createOrganization).toHaveBeenCalledWith({
      displayName: 'Manual QA Team',
    });
    expect(
      wrapper.find('[data-testid="organization-create-dialog"]').exists(),
    ).toBe(false);
  });

  it('offers the GitHub organization create option and adds it through the composable', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    const items = createMenuItems(wrapper);
    const githubItem = items.find((item) => item.label === 'GitHub organization');
    expect(githubItem?.disabled).toBeFalsy();

    createMenuItem(wrapper, 'GitHub organization').command?.();
    await flushPromises();

    const dialog = wrapper.get('[data-testid="organization-add-github-dialog"]');
    expect(dialog.text()).toContain('canAdd=true');

    await dialog
      .get('[data-testid="organization-add-github-dialog-add"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.addWorkspaceGitHubOrganization).toHaveBeenCalledWith({
      organizationLogin: 'acme-corp',
    });
    // The tag bar reads a separate organizations list, so a successful add
    // must refresh it for the new pill and classification to appear.
    expect(testMocks.listOrganizations).toHaveBeenCalledTimes(2);
    expect(
      wrapper.find('[data-testid="organization-add-github-dialog"]').exists(),
    ).toBe(false);
  });

  it('adds the organization login the dialog retry targets instead of the failed one', async () => {
    testMocks.addWorkspaceGitHubOrganization
      .mockRejectedValueOnce(new Error('GitHub organization access is required'))
      .mockResolvedValueOnce(createWorkspaceGitHubOrganizationFixture());

    const wrapper = mountProjectsView();
    await flushPromises();

    createMenuItem(wrapper, 'GitHub organization').command?.();
    await flushPromises();
    const dialog = wrapper.get('[data-testid="organization-add-github-dialog"]');
    await dialog
      .get('[data-testid="organization-add-github-dialog-add"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.addWorkspaceGitHubOrganization).toHaveBeenNthCalledWith(
      1,
      { organizationLogin: 'acme-corp' },
    );
    expect(
      wrapper.find('[data-testid="organization-add-github-dialog"]').exists(),
    ).toBe(true);

    await dialog
      .get('[data-testid="organization-add-github-dialog-login"]')
      .setValue('b-org');
    await dialog
      .get('[data-testid="organization-add-github-dialog-retry"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.addWorkspaceGitHubOrganization).toHaveBeenNthCalledWith(
      2,
      { organizationLogin: 'b-org' },
    );
    expect(
      wrapper.find('[data-testid="organization-add-github-dialog"]').exists(),
    ).toBe(false);
    expect(testMocks.listOrganizations).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('refetches the available GitHub organizations when the add dialog emits a retry', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    createMenuItem(wrapper, 'GitHub organization').command?.();
    await flushPromises();
    const dialog = wrapper.get('[data-testid="organization-add-github-dialog"]');
    expect(testMocks.listAvailableGitHubOrganizations).toHaveBeenCalledTimes(1);

    await dialog
      .get('[data-testid="organization-add-github-dialog-retry-available"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.listAvailableGitHubOrganizations).toHaveBeenCalledTimes(2);
  });

  it('keeps the GitHub organization dialog open when the add is rejected', async () => {
    testMocks.addWorkspaceGitHubOrganization.mockRejectedValueOnce(
      new Error('GitHub organization access is required'),
    );

    const wrapper = mountProjectsView();
    await flushPromises();

    createMenuItem(wrapper, 'GitHub organization').command?.();
    await flushPromises();
    await wrapper
      .get('[data-testid="organization-add-github-dialog-add"]')
      .trigger('click');
    await flushPromises();

    const dialog = wrapper.get('[data-testid="organization-add-github-dialog"]');
    expect(dialog.text()).toContain(
      'Unable to add this organization. Check the connection error above and try again.',
    );
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'GitHub organization access is required',
      expect.objectContaining({
        logContext: {
          action: 'add-workspace-github-organization',
          feature: 'organizations',
        },
      }),
    );
  });

  it('opens the rename dialog from the Manage menu and submits through the composable', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Rename').command?.();
    await flushPromises();
    const dialog = wrapper.get('[data-testid="organization-rename-dialog"]');
    await dialog
      .get('[data-testid="organization-rename-dialog-close"]')
      .trigger('click');
    expect(
      wrapper.find('[data-testid="organization-rename-dialog"]').exists(),
    ).toBe(false);

    manageMenuItem(wrapper, 'Rename').command?.();
    await flushPromises();
    await wrapper
      .get('[data-testid="organization-rename-dialog-submit"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.renameOrganization).toHaveBeenCalledWith(ALLOWED_ORG_ID, {
      displayName: 'Renamed Org',
    });
    expect(
      wrapper.find('[data-testid="organization-rename-dialog"]').exists(),
    ).toBe(false);
    expect(testMocks.listOrganizations).toHaveBeenCalledTimes(2);
  });

  it('opens the archive confirmation with the organization impact and submits it', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${EXTERNAL_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Archive').command?.();
    await flushPromises();
    const dialog = wrapper.getComponent({
      name: 'OrganizationArchiveConfirm',
    });
    expect(dialog.props('organization')?.displayName).toBe('Northwind Labs');
    expect(dialog.props('impact')).toEqual({
      projects: 4,
      tasks: 0,
      timeEntries: 0,
    });

    await dialog
      .get('[data-testid="organization-archive-confirm-submit"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.archiveOrganization).toHaveBeenCalledWith(EXTERNAL_ORG_ID);
    expect(
      wrapper.find('[data-testid="organization-archive-confirm"]').exists(),
    ).toBe(false);
  });

  it.each([false, true].flatMap(mobile => [false, true].map(readFails => ({ mobile, readFails }))))(
    'cancels and confirms active empty deletion even if the list refresh fails ($mobile, $readFails)',
    async ({ mobile, readFails }) => {
      const remaining = createOrganizationsFixture().filter(org => org.id !== MANUAL_ORG_ID);
      const pendingRead = createDeferred<{ data: OrganizationSummary[] }>();
      const wrapper = mountProjectsView(undefined, { mobile, realDeleteDialog: true, realProjectEditor: true });
      try {
        await flushPromises();
        const dialog = await openDelete(wrapper);
        const search = wrapper.get<HTMLInputElement>('input[aria-label="Search projects"]');
        await search.setValue('Orion');
        expect(dialog.text()).toContain('This action cannot be undone.');
        expect(dialog.text()).not.toContain('Archive this organization first before deleting.');
        expect(dialog.get(DELETE_SUBMIT).attributes('disabled')).toBeUndefined();
        expect(manageMenuItem(wrapper, 'Archive').disabled).toBeFalsy();

        await dialog.get(DELETE_CANCEL).trigger('click');
        await flushPromises();
        expect(dialog.props('isOpen')).toBe(false);
        expect(wrapper.get(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).attributes('aria-pressed')).toBe('true');
        expect(testMocks.deleteOrganization).not.toHaveBeenCalled();
        expect(testMocks.archiveOrganization).not.toHaveBeenCalled();

        manageMenuItem(wrapper, 'Delete permanently').command?.();
        await flushPromises();
        const pendingDelete = createDeferred<typeof EMPTY_DELETE_RESULT>();
        testMocks.deleteOrganization.mockReturnValueOnce(pendingDelete.promise);
        testMocks.listOrganizations.mockReturnValueOnce(pendingRead.promise);
        await dialog.get(DELETE_SUBMIT).trigger('click');
        await flushPromises();
        expect(dialog.props('busy')).toBe(true);
        expect(dialog.get(DELETE_CANCEL).attributes('disabled')).toBeDefined();
        dialog.vm.$emit('delete');
        await flushPromises();
        expect(testMocks.deleteOrganization.mock.calls).toEqual([[MANUAL_ORG_ID]]);
        pendingDelete.resolve(EMPTY_DELETE_RESULT);
        await flushPromises();

        // The confirmed ID disappears even before the new list has arrived.
        expect(dialog.props('isOpen')).toBe(false);
        expect(wrapper.find(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).exists()).toBe(false);
        expect(wrapper.get('[data-testid="organization-tag-all"]').attributes('aria-pressed')).toBe('true');
        expect(testMocks.deleteOrganization.mock.calls).toEqual([[MANUAL_ORG_ID]]);
        if (readFails) {
          pendingRead.reject(new ApiError('Unavailable', { status: 503 }));
          await flushPromises();
          expect(wrapper.find('[data-testid="organizations-retry"]').exists()).toBe(true);
          expect(wrapper.find(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).exists()).toBe(false);
          testMocks.listOrganizations.mockResolvedValueOnce({ data: remaining });
          await wrapper.get('[data-testid="organizations-retry"]').trigger('click');
        } else {
          pendingRead.resolve({ data: remaining });
        }
        await flushPromises();
        expect(wrapper.find(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).exists()).toBe(false);
        expect(wrapper.get('[data-testid="organization-tag-all"]').attributes('aria-pressed')).toBe('true');
        expect(dialog.props('isOpen')).toBe(false);
        expect(testMocks.listOrganizations).toHaveBeenCalledTimes(readFails ? 3 : 2);
        expect(testMocks.deleteOrganization).toHaveBeenCalledTimes(1);
        expect(testMocks.archiveOrganization).not.toHaveBeenCalled();
        expect(search.element.value).toBe('Orion');
        expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('isMobileViewport')).toBe(mobile);
      } finally {
        wrapper.unmount();
      }
    },
  );

  it.each([false, true])('disables deletion when every project is archived or filtered out (mobile=%s)', async mobile => {
    const organization = { ...createOrganizationsFixture()[2]!, projectCount: 1, activeProjectCount: 0 };
    testMocks.listOrganizations.mockResolvedValue({ data: [organization] });
    testMocks.listProjects.mockResolvedValue([createProject({ isActive: false, organization })]);
    const wrapper = mountProjectsView(undefined, { mobile, realDeleteDialog: true, realProjectEditor: true });
    try {
      await flushPromises();
      await wrapper.get(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).trigger('click');
      await flushPromises();
      await wrapper.get('input[aria-label="Search projects"]').setValue('Does not match');
      expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('rows')).toHaveLength(0);
      expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
      expect(manageMenuItem(wrapper, 'Delete permanently').title).toBe('Archive the organization first to enable deletion.');
      expect(testMocks.deleteOrganization).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([false, true].flatMap(mobile => [false, true].map(listFails => ({ mobile, listFails }))))(
    'reconciles a stale empty count and both scoped and workspace aggregates ($mobile, $listFails)',
    async ({ mobile, listFails }) => {
      const empty = createOrganizationsFixture()[2]!;
      const populated = { ...empty, projectCount: 1, activeProjectCount: 1 };
      const unrelated = { ...createProject({ name: 'Unrelated' }), id: 'unrelated-project' };
      const fresh = { ...createProject({ name: 'Orion fresh', organization: populated }), id: 'fresh-project' };
      let projectExists = false;
      testMocks.listOrganizations.mockResolvedValue({ data: [empty] });
      testMocks.listProjects.mockImplementation(async (query?: { organizationId?: string }) =>
        query?.organizationId === MANUAL_ORG_ID
          ? (projectExists ? [fresh] : [])
          : (projectExists ? [unrelated, fresh] : [unrelated]),
      );
      testMocks.getManagementSummary.mockImplementation(async (query?: { organizationId?: string }) => {
        const activeProjects = Number(projectExists) + Number(!query?.organizationId);
        return { activeProjects, privateProjects: 0, publicProjects: activeProjects };
      });

      const freshList = createDeferred<{ data: OrganizationSummary[] }>();
      const wrapper = mountProjectsView(undefined, { mobile, realDeleteDialog: true, realProjectEditor: true });
      try {
        await flushPromises();
        const dialog = await openDelete(wrapper);
        const search = wrapper.get<HTMLInputElement>('input[aria-label="Search projects"]');
        await search.setValue('Orion');
        const allTag = wrapper.get('[data-testid="organization-tag-all"]');
        const ungroupedTag = wrapper.get('[data-testid="organization-tag-ungrouped"]');
        const organizationTag = wrapper.get(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`);
        expect(allTag.text()).toBe('All projects1');
        expect(ungroupedTag.text()).toBe('Ungrouped1');
        expect(organizationTag.text()).toBe('Field Crews0');
        const initialProjectReads = testMocks.listProjects.mock.calls.length;
        const initialSummaryReads = testMocks.getManagementSummary.mock.calls.length;
        const fetchFn = await mockDeleteConflict(DELETE_ARCHIVE_REQUIRED);
        testMocks.listOrganizations.mockReturnValueOnce(freshList.promise);
        projectExists = true;
        await dialog.get(DELETE_SUBMIT).trigger('click');
        await flushPromises();

        expect(fetchFn).toHaveBeenCalledWith(`/organizations/${MANUAL_ORG_ID}`, expect.objectContaining({
          method: 'DELETE',
          headers: { Authorization: `Bearer ${workspaceToken('A')}` },
        }));
        expect(dialog.props('error')).toBe(DELETE_ARCHIVE_REQUIRED);
        expect(dialog.get('[role="alert"]').text()).toContain(DELETE_ARCHIVE_REQUIRED);
        expect(dialog.get(DELETE_SUBMIT).attributes('disabled')).toBeDefined();
        expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
        expect(organizationTag.attributes('aria-pressed')).toBe('true');
        expect(testMocks.listOrganizations).toHaveBeenCalledTimes(2);
        expect(testMocks.listProjects).toHaveBeenCalledTimes(initialProjectReads);
        // A queued or stale confirm event must not bypass the disabled button.
        dialog.vm.$emit('delete');
        await flushPromises();
        expect(testMocks.deleteOrganization).toHaveBeenCalledTimes(1);

        if (listFails) {
          freshList.reject(new ApiError('List unavailable', { status: 503 }));
          await flushPromises();
          expect(dialog.get(DELETE_SUBMIT).attributes('disabled')).toBeDefined();
          expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
          expect(wrapper.find('[data-testid="organizations-retry"]').exists()).toBe(true);
          await dialog.get(DELETE_CANCEL).trigger('click');
          await flushPromises();
          expect(dialog.props('isOpen')).toBe(false);
          expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
          testMocks.listOrganizations.mockResolvedValueOnce({ data: [populated] });
          await wrapper.get('[data-testid="organizations-retry"]').trigger('click');
        } else {
          freshList.resolve({ data: [populated] });
        }
        await flushPromises();

        expect(organizationTag.text()).toBe('Field Crews1');
        expect(organizationTag.attributes('aria-pressed')).toBe('true');
        expect(allTag.text()).toBe('All projects2');
        expect(ungroupedTag.text()).toBe('Ungrouped1');
        expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
        if (!listFails) {
          expect(dialog.get(DELETE_SUBMIT).attributes('disabled')).toBeDefined();
          expect(dialog.text()).toContain('Archive this organization first before deleting.');
          await dialog.get(DELETE_CANCEL).trigger('click');
          await flushPromises();
          expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
        }
        expect(testMocks.listProjects.mock.calls.slice(initialProjectReads)).toHaveLength(2);
        expect(testMocks.listProjects.mock.calls.slice(initialProjectReads)).toEqual(expect.arrayContaining([
          [{ organizationId: undefined }],
          [{ organizationId: MANUAL_ORG_ID }],
        ]));
        expect(testMocks.getManagementSummary.mock.calls.slice(initialSummaryReads)).toEqual([[{ organizationId: MANUAL_ORG_ID }]]);
        expect(search.element.value).toBe('Orion');
        expectProjectBranch(wrapper, mobile, 'fresh-project');
        if (!mobile) {
          const stats = wrapper.findAllComponents({ name: 'StatCard' });
          expect(stats.find(card => card.props('label') === 'Active Projects')?.props('value')).toBe(1);
        }
        const reads = testMocks.listProjects.mock.calls.length;
        await allTag.trigger('click');
        await flushPromises();
        expect(testMocks.listProjects.mock.calls.slice(reads)).toEqual([[{ organizationId: undefined }]]);
        expect(allTag.text()).toBe('All projects2');
        expect(ungroupedTag.text()).toBe('Ungrouped1');
        expect(testMocks.deleteOrganization).toHaveBeenCalledTimes(1);
        expect(testMocks.archiveOrganization).not.toHaveBeenCalled();
      } finally {
        wrapper.unmount();
      }
    },
  );

  it.each([false, true].flatMap(mobile => [0, 1].map(projectCount => ({ mobile, projectCount }))))(
    'reconciles the open delete dialog with the refreshed count ($mobile, $projectCount)',
    async ({ mobile, projectCount }) => {
      const empty = createOrganizationsFixture()[2]!;
      const refresh = createDeferred<{ data: OrganizationSummary[] }>();
      testMocks.listOrganizations.mockResolvedValue({ data: [empty] });
      const wrapper = mountProjectsView(undefined, { mobile, realDeleteDialog: true });
      try {
        await flushPromises();
        const dialog = await openDelete(wrapper);
        await mockDeleteConflict(DELETE_ARCHIVE_REQUIRED);
        testMocks.listOrganizations.mockReturnValueOnce(refresh.promise);
        await dialog.get(DELETE_SUBMIT).trigger('click');
        await flushPromises();
        expect(dialog.get('[role="alert"]').text()).toContain(DELETE_ARCHIVE_REQUIRED);
        expect(dialog.get(DELETE_SUBMIT).attributes('disabled')).toBeDefined();

        refresh.resolve({ data: [{ ...empty, projectCount, activeProjectCount: projectCount }] });
        await flushPromises();
        expect(dialog.props('isOpen')).toBe(true);
        expect(dialog.props('organization')?.id).toBe(empty.id);
        expect(dialog.props('error')).toBe(projectCount === 0 ? '' : DELETE_ARCHIVE_REQUIRED);
        expect(dialog.find('[role="alert"]').exists()).toBe(projectCount > 0);
        expect(dialog.get(DELETE_SUBMIT).attributes('disabled') !== undefined).toBe(projectCount > 0);
        expect(testMocks.deleteOrganization).toHaveBeenCalledTimes(1);
        expect(testMocks.archiveOrganization).not.toHaveBeenCalled();
      } finally {
        wrapper.unmount();
      }
    },
  );

  it.each([false, true])('restores direct deletion only after a failed conflict read is retried with a fresh zero (mobile=%s)', async mobile => {
    const empty = createOrganizationsFixture()[2]!;
    testMocks.listOrganizations.mockResolvedValue({ data: [empty] });
    const wrapper = mountProjectsView(undefined, { mobile, realDeleteDialog: true });
    try {
      await flushPromises();
      const dialog = await openDelete(wrapper);
      await mockDeleteConflict(DELETE_ARCHIVE_REQUIRED);
      testMocks.listOrganizations.mockRejectedValueOnce(new ApiError('Unavailable', { status: 503 }));
      await dialog.get(DELETE_SUBMIT).trigger('click');
      await flushPromises();
      expect(dialog.get(DELETE_SUBMIT).attributes('disabled')).toBeDefined();
      expect(dialog.props('error')).toBe(DELETE_ARCHIVE_REQUIRED);
      await dialog.get(DELETE_CANCEL).trigger('click');
      await flushPromises();
      expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
      const retry = createDeferred<{ data: OrganizationSummary[] }>();
      testMocks.listOrganizations.mockReturnValueOnce(retry.promise);
      await wrapper.get('[data-testid="organizations-retry"]').trigger('click');
      await flushPromises();
      expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
      retry.resolve({ data: [empty] });
      await flushPromises();
      expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBeFalsy();
      manageMenuItem(wrapper, 'Delete permanently').command?.();
      await flushPromises();
      expect(dialog.get(DELETE_SUBMIT).attributes('disabled')).toBeUndefined();
      expect(dialog.props('error')).toBe('');
      expect(testMocks.deleteOrganization).toHaveBeenCalledTimes(1);
      expect(testMocks.archiveOrganization).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([
    { message: 'Projects are linked to invoices', status: 409 },
    { message: 'Different conflict', status: 409 },
    { message: DELETE_ARCHIVE_REQUIRED, status: 503 },
  ])('keeps other deletion failures on their existing retry path ($message / $status)', async ({ message, status }) => {
    const wrapper = mountProjectsView(undefined, { realDeleteDialog: true });
    try {
      await flushPromises();
      const dialog = await openDelete(wrapper);
      await mockDeleteConflict(message, status);
      await dialog.get(DELETE_SUBMIT).trigger('click');
      await flushPromises();
      expect(dialog.props('error')).toBe(message.includes('invoices')
        ? 'Time entries are linked to invoices. Remove invoice links before deleting.'
        : message);
      expect(dialog.get(DELETE_SUBMIT).attributes('disabled')).toBeUndefined();
      expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBeFalsy();
      expect(testMocks.listOrganizations).toHaveBeenCalledTimes(1);
      expect(testMocks.deleteOrganization).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
    }
  });

  it.each(['A-B', 'A-B-A', 'replacement'].flatMap(navigation =>
    [false, true].map(succeeds => ({ navigation, succeeds })),
  ))('isolates late delete outcomes from the current dialog and visit ($navigation, succeeds=$succeeds)', async ({ navigation, succeeds }) => {
    const original = createOrganizationsFixture()[2]!;
    const other = createOrganizationSummary({
      id: EXTERNAL_ORG_ID,
      displayName: 'Current organization',
      projectCount: 0,
      activeProjectCount: 0,
    });
    let currentList = [original, other];
    testMocks.listOrganizations.mockImplementation(async () => ({ data: currentList }));
    const currentProject = { ...createProject({ name: 'Current project' }), id: 'current-project' };
    testMocks.listProjects.mockImplementation(async (query?: { organizationId?: string }) =>
      query?.organizationId ? [] : [currentProject],
    );
    const oldDelete = createDeferred<typeof EMPTY_DELETE_RESULT>();
    testMocks.deleteOrganization.mockReturnValueOnce(oldDelete.promise);
    const wrapper = mountProjectsView(undefined, { realDeleteDialog: true });
    try {
      await flushPromises();
      const oldDialog = await openDelete(wrapper);
      await oldDialog.get(DELETE_SUBMIT).trigger('click');
      await flushPromises();
      if (navigation !== 'replacement') {
        currentList = [other];
        useAuthStore().accessToken = workspaceToken('B');
        await flushPromises();
        if (navigation === 'A-B-A') {
          currentList = [original, other];
          useAuthStore().accessToken = workspaceToken('A', 2);
          await flushPromises();
        }
      }
      // A replacement dialog must be independent even when the original DELETE
      // is still pending and the two actions share the same kind.
      const currentDialog = await openDelete(wrapper, EXTERNAL_ORG_ID);
      testMocks.deleteOrganization.mockRejectedValueOnce(new ApiError('Current error', { status: 409 }));
      await currentDialog.get(DELETE_SUBMIT).trigger('click');
      await flushPromises();
      expect(currentDialog.props('error')).toBe('Current error');
      await wrapper.get('[data-testid="project-filter-intent"]').trigger('click');

      const organizationReads = testMocks.listOrganizations.mock.calls.length;
      const projectReads = testMocks.listProjects.mock.calls.length;
      const summaryReads = testMocks.getManagementSummary.mock.calls.length;
      const allTag = wrapper.get('[data-testid="organization-tag-all"]').text();
      const ungroupedTag = wrapper.get('[data-testid="organization-tag-ungrouped"]').text();
      const targetTag = wrapper.get(`[data-testid="organization-tag-${EXTERNAL_ORG_ID}"]`).text();

      if (navigation === 'replacement') {
        currentList = succeeds ? [other] : [{ ...original, projectCount: 1, activeProjectCount: 1 }, other];
      }
      if (succeeds) {
        oldDelete.resolve(EMPTY_DELETE_RESULT);
      } else {
        oldDelete.reject(new ApiError(DELETE_ARCHIVE_REQUIRED, {
          status: 409, body: { message: DELETE_ARCHIVE_REQUIRED },
        }));
      }
      await flushPromises();

      expect(currentDialog.props('isOpen')).toBe(true);
      expect(currentDialog.props('error')).toBe('Current error');
      expect(currentDialog.props('organization')?.id).toBe(EXTERNAL_ORG_ID);
      expect(currentDialog.get(DELETE_SUBMIT).attributes('disabled')).toBeUndefined();
      expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBeFalsy();
      expect(wrapper.get(`[data-testid="organization-tag-${EXTERNAL_ORG_ID}"]`).attributes('aria-pressed')).toBe('true');
      expect(wrapper.getComponent({ name: 'ProjectsTable' }).props('filters').global).toBe('orion');
      expect(wrapper.get(`[data-testid="organization-tag-${EXTERNAL_ORG_ID}"]`).text()).toBe(targetTag);
      expect(wrapper.get('[data-testid="organization-tag-all"]').text()).toBe(allTag);
      expect(wrapper.get('[data-testid="organization-tag-ungrouped"]').text()).toBe(ungroupedTag);
      if (navigation !== 'replacement') {
        expect(testMocks.listOrganizations).toHaveBeenCalledTimes(organizationReads);
        expect(testMocks.listProjects).toHaveBeenCalledTimes(projectReads);
        expect(testMocks.getManagementSummary).toHaveBeenCalledTimes(summaryReads);
        if (navigation === 'A-B-A') {
          expect(wrapper.get(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).text()).toBe('Field Crews0');
          await currentDialog.get(DELETE_CANCEL).trigger('click');
          await flushPromises();
          await openDelete(wrapper);
        } else {
          expect(wrapper.find(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).exists()).toBe(false);
        }
      } else if (succeeds) {
        expect(wrapper.find(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).exists()).toBe(false);
      } else {
        expect(wrapper.get(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).text()).toBe('Field Crews1');
      }
      expect(testMocks.deleteOrganization.mock.calls).toEqual([[MANUAL_ORG_ID], [EXTERNAL_ORG_ID]]);
      expect(testMocks.archiveOrganization).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([false, true])('keeps the workspace total fresh when switching away during the post-cascade load (mobile=%s)', async mobile => {
    const archived = { ...createOrganizationsFixture()[3]!, projectCount: 1 };
    const other = createOrganizationsFixture()[2]!;
    const standalone = { ...createProject({ name: 'Standalone' }), id: 'standalone' };
    const removed = { ...createProject({ isActive: false, organization: archived }), id: 'removed' };
    const pendingAll = createDeferred<typeof standalone[]>();
    testMocks.listOrganizations.mockResolvedValue({ data: [archived, other] });
    testMocks.listProjects.mockResolvedValue([standalone, removed]);
    const wrapper = mountProjectsView(undefined, { mobile, realDeleteDialog: true });
    try {
      await flushPromises();
      const all = wrapper.get('[data-testid="organization-tag-all"]');
      expect(all.text()).toBe('All projects2');
      testMocks.listProjects.mockResolvedValue([removed]);
      const dialog = await openDelete(wrapper, archived.id);
      testMocks.deleteOrganization.mockResolvedValueOnce({ ...EMPTY_DELETE_RESULT, deletedProjects: 1 });
      testMocks.listOrganizations.mockResolvedValue({ data: [other] });
      testMocks.listProjects.mockClear().mockResolvedValueOnce(pendingAll.promise)
        .mockImplementation(async (query?: { organizationId?: string }) => query?.organizationId ? [] : [standalone]);
      await dialog.get(DELETE_SUBMIT).trigger('click');
      await flushPromises();
      expect(all.attributes('aria-pressed')).toBe('true');
      expect(testMocks.listProjects.mock.calls).toEqual([[{ organizationId: undefined }]]);
      const otherTag = wrapper.get(`[data-testid="organization-tag-${other.id}"]`);
      await otherTag.trigger('click');
      await flushPromises();
      expect(all.text()).toBe('All projects1');
      pendingAll.resolve([standalone, removed]);
      await flushPromises();
      expect(all.text()).toBe('All projects1');
      expect(otherTag.attributes('aria-pressed')).toBe('true');
      expect(wrapper.get('[data-testid="organization-tag-ungrouped"]').text()).toBe('Ungrouped1');
      expect(testMocks.listProjects.mock.calls.filter(([query]) => !query?.organizationId)).toHaveLength(2);
      expect(testMocks.deleteOrganization).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
    }
  });

  it('reconciles workspace counts after a populated archived organization is deleted with a replacement dialog open', async () => {
    const archived = { ...createOrganizationsFixture()[3]!, projectCount: 2 };
    const other = createOrganizationsFixture()[2]!;
    const unrelated = { ...createProject({ name: 'Standalone' }), id: 'standalone' };
    const archivedProjects = [
      { ...createProject({ isActive: false, organization: archived }), id: 'archived-1' },
      { ...createProject({ isActive: false, organization: archived }), id: 'archived-2' },
    ];
    let currentList = [archived, other];
    let workspaceProjects = [unrelated, ...archivedProjects];
    testMocks.listOrganizations.mockImplementation(async () => ({ data: currentList }));
    testMocks.listProjects.mockImplementation(async (query?: { organizationId?: string }) =>
      query?.organizationId
        ? workspaceProjects.filter(project => project.organization?.id === query.organizationId)
        : workspaceProjects,
    );
    const oldDelete = createDeferred<typeof EMPTY_DELETE_RESULT>();
    testMocks.deleteOrganization.mockReturnValueOnce(oldDelete.promise);
    const wrapper = mountProjectsView(undefined, { realDeleteDialog: true });
    try {
      await flushPromises();
      expect(wrapper.get('[data-testid="organization-tag-all"]').text()).toBe('All projects3');
      expect(wrapper.get('[data-testid="organization-tag-ungrouped"]').text()).toBe('Ungrouped1');
      const oldDialog = await openDelete(wrapper, archived.id);
      await oldDialog.get(DELETE_SUBMIT).trigger('click');
      await flushPromises();
      const currentDialog = await openDelete(wrapper, other.id);
      testMocks.deleteOrganization.mockRejectedValueOnce(new ApiError('Current error', { status: 409 }));
      await currentDialog.get(DELETE_SUBMIT).trigger('click');
      await flushPromises();
      expect(currentDialog.props('error')).toBe('Current error');

      currentList = [other];
      workspaceProjects = [unrelated];
      const unfilteredReads = testMocks.listProjects.mock.calls.filter(([query]) => !query?.organizationId).length;
      oldDelete.resolve({ ...EMPTY_DELETE_RESULT, deletedProjects: 2 });
      await flushPromises();

      expect(currentDialog.props('isOpen')).toBe(true);
      expect(currentDialog.props('error')).toBe('Current error');
      expect(currentDialog.props('organization')?.id).toBe(other.id);
      expect(wrapper.find(`[data-testid="organization-tag-${archived.id}"]`).exists()).toBe(false);
      expect(wrapper.get(`[data-testid="organization-tag-${other.id}"]`).attributes('aria-pressed')).toBe('true');
      expect(wrapper.get('[data-testid="organization-tag-all"]').text()).toBe('All projects1');
      expect(wrapper.get('[data-testid="organization-tag-ungrouped"]').text()).toBe('Ungrouped1');
      expect(testMocks.listProjects.mock.calls.filter(([query]) => !query?.organizationId)).toHaveLength(unfilteredReads + 1);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([false, true].flatMap(mobile => [false, true].map(switchSelection => ({ mobile, switchSelection }))))(
    'keeps scoped rows and workspace counts safe when conflict refresh fails or is superseded ($mobile, $switchSelection)',
    async ({ mobile, switchSelection }) => {
      const empty = createOrganizationsFixture()[2]!;
      const populated = { ...empty, projectCount: 1, activeProjectCount: 1 };
      const other = createOrganizationsFixture()[0]!;
      const standalone = { ...createProject({ name: 'Standalone Orion' }), id: 'standalone-project' };
      const fresh = { ...createProject({ name: 'Orion fresh', organization: populated }), id: 'fresh-project' };
      const another = { ...createProject({ name: 'Orion other', organization: other }), id: 'other-project' };
      let recovered = false;
      let retry = false;
      const pendingScoped = createDeferred<unknown[]>();
      const pendingTotal = createDeferred<unknown[]>();
      testMocks.listOrganizations.mockImplementation(async () => ({ data: [recovered ? populated : empty, other] }));
      testMocks.listProjects.mockImplementation(async (query?: { organizationId?: string }) => {
        if (query?.organizationId === MANUAL_ORG_ID) {
          if (!recovered) return [];
          return retry ? [fresh] : pendingScoped.promise;
        }
        if (query?.organizationId === ALLOWED_ORG_ID) return [another];
        if (!recovered) return [standalone];
        return retry ? [standalone, fresh] : pendingTotal.promise;
      });
      testMocks.getManagementSummary.mockImplementation(async (query?: { organizationId?: string }) => {
        const activeProjects = query?.organizationId === MANUAL_ORG_ID ? Number(recovered) : 1;
        return { activeProjects, privateProjects: 0, publicProjects: activeProjects };
      });
      const wrapper = mountProjectsView(undefined, { mobile, realDeleteDialog: true, realProjectEditor: true });
      try {
        await flushPromises();
        const dialog = await openDelete(wrapper);
        const search = wrapper.get<HTMLInputElement>('input[aria-label="Search projects"]');
        await search.setValue('Orion');
        const allTag = wrapper.get('[data-testid="organization-tag-all"]');
        recovered = true;
        await mockDeleteConflict(DELETE_ARCHIVE_REQUIRED);
        await dialog.get(DELETE_SUBMIT).trigger('click');
        await flushPromises();
        expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
        expect(allTag.text()).toBe('All projects1');
        await dialog.get(DELETE_CANCEL).trigger('click');
        await flushPromises();
        if (switchSelection) {
          retry = true;
          // A fresh All projects panel supplies current counts and wins over
          // both the obsolete scoped response and the delayed unfiltered read.
          await allTag.trigger('click');
          await flushPromises();
          expect(allTag.text()).toBe('All projects2');
          pendingScoped.resolve([another]);
          pendingTotal.resolve([standalone]);
          await flushPromises();
          expect(allTag.text()).toBe('All projects2');
          expectProjectBranch(wrapper, mobile, 'fresh-project');
          expect(wrapper.find(`[data-testid="${mobile ? 'project-mobile-name' : 'project-name'}-other-project"]`).exists()).toBe(false);
        } else {
          pendingScoped.reject(new ApiError('Panel unavailable', { status: 503 }));
          pendingTotal.reject(new ApiError('Count unavailable', { status: 503 }));
          await flushPromises();
          expect(allTag.text()).toBe('All projects1');
          expect(wrapper.text()).toContain('Panel unavailable');
          expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
          retry = true;
          const reads = testMocks.listProjects.mock.calls.length;
          wrapper.getComponent({ name: 'RequestErrorCard' }).vm.$emit('retry');
          await flushPromises();
          expect(testMocks.listProjects.mock.calls.slice(reads)).toEqual([[{ organizationId: MANUAL_ORG_ID }]]);
          expectProjectBranch(wrapper, mobile, 'fresh-project');
        }
        expect(search.element.value).toBe('Orion');
        expect(testMocks.deleteOrganization).toHaveBeenCalledTimes(1);
        expect(testMocks.archiveOrganization).not.toHaveBeenCalled();
      } finally {
        wrapper.unmount();
      }
    },
  );

  it.each([false, true].flatMap(mobile => [false, true].map(retry => ({ mobile, retry }))))(
    'shares All projects reads only within one conflict recovery attempt ($mobile, $retry)', async ({ mobile, retry }) => {
    const empty = createOrganizationsFixture()[2]!;
    const populated = { ...empty, projectCount: 1, activeProjectCount: 1 };
    const standalone = { ...createProject({ name: 'Standalone Orion' }), id: 'standalone-project' };
    const fresh = { ...createProject({ name: 'Orion fresh', organization: populated }), id: 'fresh-project' };
    let hasNewProject = false;
    testMocks.listOrganizations.mockResolvedValue({ data: [empty] });
    testMocks.listProjects.mockImplementation(async (query?: { organizationId?: string }) =>
      query?.organizationId ? [] : (hasNewProject ? [standalone, fresh] : [standalone]),
    );
    testMocks.getManagementSummary.mockImplementation(async () => ({
      activeProjects: hasNewProject ? 2 : 1, privateProjects: 0, publicProjects: hasNewProject ? 2 : 1,
    }));
    const list = createDeferred<{ data: OrganizationSummary[] }>();
    const wrapper = mountProjectsView(undefined, { mobile, realDeleteDialog: true, realProjectEditor: true });
    try {
      await flushPromises();
      const dialog = await openDelete(wrapper);
      await wrapper.get('input[aria-label="Search projects"]').setValue('Orion');
      await mockDeleteConflict(DELETE_ARCHIVE_REQUIRED);
      if (retry) testMocks.listOrganizations.mockRejectedValueOnce(new ApiError('List unavailable', { status: 503 }));
      testMocks.listOrganizations.mockReturnValueOnce(list.promise);
      hasNewProject = true;
      await dialog.get(DELETE_SUBMIT).trigger('click');
      await flushPromises();
      expect(manageMenuItem(wrapper, 'Delete permanently').disabled).toBe(true);
      await dialog.get(DELETE_CANCEL).trigger('click');
      await flushPromises();
      const reads = testMocks.listProjects.mock.calls.length;
      const summaries = testMocks.getManagementSummary.mock.calls.length;
      await wrapper.get('[data-testid="organization-tag-all"]').trigger('click');
      await flushPromises();
      if (!retry) list.resolve({ data: [populated] });
      await flushPromises();
      expect(testMocks.listProjects.mock.calls.slice(reads)).toEqual([[{ organizationId: undefined }]]);
      expect(testMocks.getManagementSummary.mock.calls.slice(summaries)).toEqual([[{ organizationId: undefined }]]);
      expect(wrapper.get('[data-testid="organization-tag-all"]').text()).toBe('All projects2');
      expect(wrapper.get('[data-testid="organization-tag-ungrouped"]').text()).toBe('Ungrouped1');
      expectProjectBranch(wrapper, mobile, 'fresh-project');
      if (retry) {
        hasNewProject = false;
        await wrapper.get('[data-testid="organizations-retry"]').trigger('click');
        list.resolve({ data: [empty] });
        await flushPromises();
        expect(wrapper.get('[data-testid="organization-tag-all"]').text()).toBe('All projects1');
        expect(testMocks.listProjects.mock.calls.slice(reads)).toHaveLength(2);
        expect(testMocks.getManagementSummary.mock.calls.slice(summaries)).toHaveLength(2);
      }
      expect(testMocks.deleteOrganization).toHaveBeenCalledTimes(1);
      expect(testMocks.archiveOrganization).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([false, true].flatMap(mobile => [
    { mobile, retry: false, initialReadPending: false },
    { mobile, retry: true, initialReadPending: false },
    { mobile, retry: false, initialReadPending: true },
  ]))(
    'refreshes workspace totals when the All projects conflict recovery read is superseded (mobile=$mobile, retry=$retry, initialReadPending=$initialReadPending)',
    async ({ mobile, retry, initialReadPending }) => {
      const empty = createOrganizationsFixture()[2]!;
      const populated = { ...empty, projectCount: 1, activeProjectCount: 1 };
      const standalone = { ...createProject({ name: 'Standalone Orion' }), id: 'standalone-project' };
      const fresh = { ...createProject({ name: 'Orion fresh', organization: populated }), id: 'fresh-project' };
      const list = createDeferred<{ data: OrganizationSummary[] }>();
      const pendingAll = createDeferred<typeof standalone[]>();
      const initialCounts = createDeferred<typeof standalone[]>();
      if (initialReadPending) testMocks.routeQuery = { organizationId: MANUAL_ORG_ID };
      let rejected = false;
      let deferAll = false;
      testMocks.listOrganizations.mockResolvedValue({ data: [empty] });
      testMocks.listProjects.mockImplementation(async (query?: { organizationId?: string }) => {
        if (query?.organizationId) return rejected ? [fresh] : [];
        if (!rejected && initialReadPending) return initialCounts.promise;
        if (deferAll) {
          deferAll = false;
          return pendingAll.promise;
        }
        return rejected ? [standalone, fresh] : [standalone];
      });
      testMocks.getManagementSummary.mockResolvedValue({ activeProjects: 1, privateProjects: 0, publicProjects: 1 });
      const wrapper = mountProjectsView(undefined, { mobile, realDeleteDialog: true, realProjectEditor: true });
      try {
        await flushPromises();
        const dialog = await openDelete(wrapper);
        await mockDeleteConflict(DELETE_ARCHIVE_REQUIRED);
        if (retry) testMocks.listOrganizations.mockRejectedValueOnce(new ApiError('List unavailable', { status: 503 }));
        testMocks.listOrganizations.mockReturnValueOnce(list.promise);
        rejected = true;
        await dialog.get(DELETE_SUBMIT).trigger('click');
        await flushPromises();
        await dialog.get(DELETE_CANCEL).trigger('click');
        await flushPromises();
        if (retry) {
          await wrapper.get('[data-testid="organizations-retry"]').trigger('click');
          await flushPromises();
        }
        const allTag = wrapper.get('[data-testid="organization-tag-all"]');
        if (!initialReadPending) expect(allTag.text()).toBe('All projects1');
        const reads = testMocks.listProjects.mock.calls.length;
        deferAll = true;
        await allTag.trigger('click');
        await flushPromises();
        list.resolve({ data: [populated] });
        await flushPromises();
        expect(testMocks.listProjects.mock.calls.slice(reads)).toEqual([[{ organizationId: undefined }]]);
        await wrapper.get(`[data-testid="organization-tag-${MANUAL_ORG_ID}"]`).trigger('click');
        await flushPromises();
        expect(allTag.text()).toBe('All projects2');
        expect(wrapper.get('[data-testid="organization-tag-ungrouped"]').text()).toBe('Ungrouped1');
        expectProjectBranch(wrapper, mobile, 'fresh-project');
        initialCounts.resolve([standalone]);
        pendingAll.resolve([standalone]);
        await flushPromises();
        expect(allTag.text()).toBe('All projects2');
        expectProjectBranch(wrapper, mobile, 'fresh-project');
        expect(testMocks.listProjects.mock.calls.slice(reads).filter(([query]) => query?.organizationId === undefined)).toHaveLength(2);
        expect(testMocks.listOrganizations).toHaveBeenCalledTimes(retry ? 3 : 2);
        expect(testMocks.deleteOrganization).toHaveBeenCalledTimes(1);
        expect(testMocks.archiveOrganization).not.toHaveBeenCalled();
      } finally {
        wrapper.unmount();
      }
    },
  );

  it('offers a disabled delete action with the archive-first explanation for active organizations', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();

    const deleteItem = manageMenuItem(wrapper, 'Delete permanently');
    expect(deleteItem.disabled).toBe(true);
    expect(deleteItem.title).toBe(
      'Archive the organization first to enable deletion.',
    );
    expect(manageMenuItem(wrapper, 'Archive').disabled).toBeFalsy();
    expect(testMocks.deleteOrganization).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('opens the delete confirmation from an archived organization and submits it', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    const deleteItem = manageMenuItem(wrapper, 'Delete permanently');
    expect(deleteItem.disabled).toBeFalsy();
    expect(deleteItem.title).toBeUndefined();
    deleteItem.command?.();
    await flushPromises();
    expect(
      wrapper.find('[data-testid="organization-delete-confirm"]').exists(),
    ).toBe(true);

    await wrapper
      .get('[data-testid="organization-delete-confirm-submit"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.deleteOrganization).toHaveBeenCalledWith(ARCHIVED_ORG_ID);
    expect(
      wrapper.find('[data-testid="organization-delete-confirm"]').exists(),
    ).toBe(false);
  });

  it('opens the convert dialog from the organization row and submits it', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${EXTERNAL_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Promote to allowed').command?.();
    await flushPromises();
    expect(
      wrapper.find('[data-testid="organization-convert-dialog"]').exists(),
    ).toBe(true);

    await wrapper
      .get('[data-testid="organization-convert-dialog-submit"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.convertToAllowed).toHaveBeenCalledWith(EXTERNAL_ORG_ID);
    expect(
      wrapper.find('[data-testid="organization-convert-dialog"]').exists(),
    ).toBe(false);
    expect(testMocks.navigateToExternalHref).not.toHaveBeenCalled();
  });

  it('walks the installation setup flow when conversion returns setup data', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    testMocks.convertToAllowed.mockResolvedValueOnce({
      installationSetup: {
        installationUrl: 'https://github.com/apps/example/installations/new',
        expiresAt: '2026-05-01T10:30:00.000Z',
        state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
      },
      organization: {
        ...createOrganizationsFixture()[1],
        classification: 'allowed',
      },
    });

    await wrapper
      .get(`[data-testid="organization-tag-${EXTERNAL_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Promote to allowed').command?.();
    await flushPromises();
    await wrapper
      .get('[data-testid="organization-convert-dialog-submit"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.navigateToExternalHref).toHaveBeenCalledWith(
      'https://github.com/apps/example/installations/new',
    );
    expect(
      wrapper.find('[data-testid="organization-convert-dialog"]').exists(),
    ).toBe(false);
  });

  it('completes verification without navigation when conversion returns an existing installation', async () => {
    testMocks.convertToAllowed.mockResolvedValueOnce({
      installationSetup: {
        existingInstallationId: '4',
        expiresAt: '2026-05-01T10:30:00.000Z',
        installationUrl: 'https://github.com/apps/example/installations/new',
        state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
      },
      organization: {
        ...createOrganizationsFixture()[1],
        classification: 'allowed',
      },
    });

    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${EXTERNAL_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Promote to allowed').command?.();
    await flushPromises();
    await wrapper
      .get('[data-testid="organization-convert-dialog-submit"]')
      .trigger('click');
    await flushPromises();

    expect(
      wrapper.find('[data-testid="organization-convert-dialog"]').exists(),
    ).toBe(false);
    expect(testMocks.completeWorkspaceGitHubInstallation).toHaveBeenCalledWith({
      installationId: '4',
      state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
    });
    expect(testMocks.navigateToExternalHref).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('opens the unlink confirmation from the organization row and submits it', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Unlink').command?.();
    await flushPromises();
    expect(
      wrapper.find('[data-testid="organization-unlink-confirm"]').exists(),
    ).toBe(true);

    await wrapper
      .get('[data-testid="organization-unlink-confirm-submit"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.unlinkFromAllowList).toHaveBeenCalledWith(ALLOWED_ORG_ID);
    expect(
      wrapper.find('[data-testid="organization-unlink-confirm"]').exists(),
    ).toBe(false);
  });

  it('offers Install App for an allowed organization and walks the setup flow', async () => {
    testMocks.setupWorkspaceGitHubInstallation.mockResolvedValue({
      existingInstallationId: '4',
      expiresAt: '2026-06-01T10:30:00.000Z',
      installationUrl: 'https://github.com/apps/example/installations/new',
      state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
    });

    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();

    expect(
      wrapper
        .get('[data-testid="organization-install-status"]')
        .attributes('data-status'),
    ).toBe('needs-install');

    manageMenuItem(wrapper, 'Install App').command?.();
    await flushPromises();

    expect(testMocks.setupWorkspaceGitHubInstallation).toHaveBeenCalledWith({
      organizationLogin: 'acme-corp',
    });
    expect(
      testMocks.completeWorkspaceGitHubInstallation,
    ).toHaveBeenCalledWith({
      installationId: '4',
      state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
    });
  });

  it('offers Install App for an allowed organization with a locally disconnected installation', async () => {
    testMocks.listWorkspaceGitHubInstallations.mockResolvedValue({
      items: [createInstallationFixture('disconnected')],
    });

    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();

    expect(
      wrapper.find('[data-testid="organization-install-status"]').exists(),
    ).toBe(false);

    const installItem = manageMenuItem(wrapper, 'Install App');
    expect(installItem.disabled).toBeFalsy();

    installItem.command?.();
    await flushPromises();

    expect(testMocks.setupWorkspaceGitHubInstallation).toHaveBeenCalledWith({
      organizationLogin: 'acme-corp',
    });
    wrapper.unmount();
  });

  it('disables setup triggers while a manual installation is pending', async () => {
    const setupRequest = createDeferred<unknown>();
    testMocks.setupWorkspaceGitHubInstallation.mockReturnValue(
      setupRequest.promise,
    );

    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();

    manageMenuItem(wrapper, 'Install App').command?.();
    await wrapper.vm.$nextTick();

    const installItem = manageMenuItem(wrapper, 'Install App');
    expect(installItem.disabled).toBe(true);
    expect(installItem.icon).toBe('pi pi-spinner pi-spin');
    expect(
      wrapper
        .get('[data-testid="organization-install-status"]')
        .attributes('data-status'),
    ).toBe('checking');
    expect(testMocks.setupWorkspaceGitHubInstallation).toHaveBeenCalledWith({
      organizationLogin: 'acme-corp',
    });

    // The pending spinner must appear in the rendered menu, not just the
    // model item.
    await wrapper
      .get('[data-testid="organization-manage-menu"]')
      .trigger('click');
    await flushPromises();
    const menuItems = Array.from(
      document.body.querySelectorAll('ul[role="menu"] [role="menuitem"]'),
    );
    const installEntry = menuItems.find(
      (item) => item.getAttribute('aria-label') === 'Install App',
    );

    expect(installEntry?.querySelector('.pi-spinner.pi-spin')).not.toBeNull();

    setupRequest.resolve({
      existingInstallationId: '4',
      expiresAt: '2026-06-01T10:30:00.000Z',
      installationUrl: 'https://github.com/apps/example/installations/new',
      state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
    });
    await flushPromises();

    expect(testMocks.completeWorkspaceGitHubInstallation).toHaveBeenCalledWith({
      installationId: '4',
      state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
    });
    expect(
      manageMenuItem(wrapper, 'Install App').disabled,
    ).toBeFalsy();
    expect(
      wrapper
        .get('[data-testid="organization-install-status"]')
        .attributes('data-status'),
    ).toBe('needs-install');
    wrapper.unmount();
  });

  it('offers Reverify App and rechecks a suspended installation', async () => {
    testMocks.listWorkspaceGitHubInstallations.mockResolvedValue({
      items: [createInstallationFixture('suspended')],
    });

    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();

    expect(
      wrapper
        .get('[data-testid="organization-install-status"]')
        .attributes('data-status'),
    ).toBe('suspended');

    manageMenuItem(wrapper, 'Reverify App').command?.();
    await flushPromises();

    expect(
      testMocks.reverifyWorkspaceGitHubInstallation,
    ).toHaveBeenCalledWith(WORKSPACE_GITHUB_INSTALLATION_ID);
  });

  it('keeps the rename dialog open with an inline error when the mutation fails', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    testMocks.renameOrganization.mockRejectedValueOnce(
      new Error('Name already exists'),
    );

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Rename').command?.();
    await flushPromises();
    await wrapper
      .get('[data-testid="organization-rename-dialog-submit"]')
      .trigger('click');
    await flushPromises();

    const dialog = wrapper.get('[data-testid="organization-rename-dialog"]');
    expect(dialog.text()).toContain('Name already exists');
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Name already exists',
      expect.objectContaining({
        logContext: { action: 'rename-organization', feature: 'organizations' },
      }),
    );
  });

  it('keeps the archive confirmation open with an inline error when archiving fails', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    testMocks.archiveOrganization.mockRejectedValueOnce(
      new Error('Organization cannot be archived'),
    );

    await wrapper
      .get(`[data-testid="organization-tag-${EXTERNAL_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Archive').command?.();
    await flushPromises();
    await wrapper
      .get('[data-testid="organization-archive-confirm-submit"]')
      .trigger('click');
    await flushPromises();

    const dialog = wrapper.get('[data-testid="organization-archive-confirm"]');
    expect(dialog.text()).toContain('Organization cannot be archived');
    expect(testMocks.listOrganizations).toHaveBeenCalledTimes(1);
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Organization cannot be archived',
      expect.objectContaining({
        logContext: {
          action: 'archive-organization',
          feature: 'organizations',
        },
      }),
    );
  });

  it('navigates to the add-project page with the selected organization as create-time association', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper.get('[data-testid="project-new-intent"]').trigger('click');
    expect(testMocks.routerPush).toHaveBeenLastCalledWith({
      name: 'admin-add-project',
    });

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    expect(
      wrapper.findComponent({ name: 'ProjectsTable' }).props(
        'newProjectDisabled',
      ),
    ).toBe(false);
    await wrapper.get('[data-testid="project-new-intent"]').trigger('click');
    expect(testMocks.routerPush).toHaveBeenLastCalledWith({
      name: 'admin-add-project',
      query: { organizationId: ALLOWED_ORG_ID },
    });

    await wrapper
      .get('[data-testid="organization-tag-ungrouped"]')
      .trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="project-new-intent"]').trigger('click');
    expect(testMocks.routerPush).toHaveBeenLastCalledWith({
      name: 'admin-add-project',
    });
  });

  it('does not navigate to add-project when the selected organization is archived', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${ARCHIVED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="project-new-intent"]').trigger('click');
    await flushPromises();

    expect(testMocks.routerPush).not.toHaveBeenCalled();
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Cannot create projects in an archived organization.',
      expect.objectContaining({
        logContext: {
          action: 'open-add-project',
          feature: 'projects',
        },
      }),
    );
    expect(
      wrapper.findComponent({ name: 'ProjectsTable' }).props(
        'archivedOrganizationIds',
      ),
    ).toEqual(new Set([ARCHIVED_ORG_ID]));
    expect(
      wrapper.findComponent({ name: 'ProjectsTable' }).props(
        'newProjectDisabled',
      ),
    ).toBe(true);
    wrapper.unmount();
  });

  it('selects the queried organization and fetches its projects on mount', async () => {
    const organizationProject = createProject({
      name: 'Org Project',
      organization: {
        classification: 'allowed',
        displayName: 'Acme Corp',
        id: ALLOWED_ORG_ID,
      },
    });
    const ungroupedProject = createProject({ name: 'Standalone Project' });
    const otherOrganizationProject = createProject({
      name: 'Northwind Project',
      organization: {
        classification: 'external',
        displayName: 'Northwind Labs',
        id: EXTERNAL_ORG_ID,
      },
    });
    scopeProjectDataByOrganization(
      [organizationProject],
      [organizationProject, otherOrganizationProject, ungroupedProject],
    );
    testMocks.routeQuery = { organizationId: ALLOWED_ORG_ID };
    const wrapper = mountProjectsView();
    await flushPromises();

    expect(wrapper.get('[data-testid="projects-panel-title"]').text()).toBe('Acme Corp');
    expect(testMocks.listProjects).toHaveBeenCalledWith({
      organizationId: ALLOWED_ORG_ID,
    });
    expect(testMocks.getManagementSummary).toHaveBeenLastCalledWith({
      organizationId: ALLOWED_ORG_ID,
    });
    // The context fetch never commits the workspace-wide data, so the tag
    // bar presets get their own fetch on mount.
    expect(testMocks.listProjects).toHaveBeenCalledWith({
      organizationId: undefined,
    });
    expect(
      wrapper.get('[data-testid="organization-tag-all"]').text(),
    ).toContain('3');
    expect(
      wrapper.get('[data-testid="organization-tag-ungrouped"]').text(),
    ).toContain('1');
    wrapper.unmount();
  });

  it('ignores the organization query in the URL after the workspace switches', async () => {
    testMocks.routeQuery = { organizationId: ALLOWED_ORG_ID };
    const wrapper = mountProjectsView();
    await flushPromises();
    expect(wrapper.get('[data-testid="projects-panel-title"]').text()).toBe('Acme Corp');

    useAuthStore().accessToken = workspaceToken('B');
    await flushPromises();

    expect(wrapper.get('[data-testid="projects-panel-title"]').text()).toBe('All projects');
    expect(testMocks.listProjects).toHaveBeenLastCalledWith({
      organizationId: undefined,
    });
    wrapper.unmount();
  });

  it('resets the selection and open dialogs when the workspace switches', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Rename').command?.();
    await flushPromises();
    expect(
      wrapper.find('[data-testid="organization-rename-dialog"]').exists(),
    ).toBe(true);

    useAuthStore().accessToken = workspaceToken('B');
    await flushPromises();

    expect(
      wrapper.find('[data-testid="organization-rename-dialog"]').exists(),
    ).toBe(false);
    expect(wrapper.get('[data-testid="projects-panel-title"]').text()).toBe(
      'All projects',
    );
    expect(testMocks.listProjects).toHaveBeenLastCalledWith({
      organizationId: undefined,
    });
    expect(testMocks.listOrganizations).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('renders request errors with a retry action', async () => {
    testMocks.listProjects
      .mockRejectedValueOnce(new Error('No scope'))
      .mockResolvedValueOnce([]);

    const wrapper = mountProjectsView();

    await flushPromises();

    expect(wrapper.text()).toContain('Failed to load projects');
    expect(wrapper.text()).toContain('No scope');

    await wrapper.get('[data-testid="projects-panel"] button').trigger('click');
    await flushPromises();

    expect(testMocks.listProjects).toHaveBeenCalledTimes(2);
  });

  it('renders the organizations load error in the tag bar and retries the request', async () => {
    testMocks.listOrganizations
      .mockRejectedValueOnce(new Error('Organization list unavailable'))
      .mockResolvedValueOnce({ data: createOrganizationsFixture() });

    const wrapper = mountProjectsView();
    await flushPromises();

    const tagBar = wrapper.get('[data-testid="organization-tag-bar"]');
    expect(tagBar.text()).toContain('Organization list unavailable');
    const retryButton = tagBar.get('[data-testid="organizations-retry"]');

    await retryButton.trigger('click');
    await flushPromises();

    expect(testMocks.listOrganizations).toHaveBeenCalledTimes(2);
    expect(
      wrapper.get('[data-testid="organization-tag-bar"]').text(),
    ).not.toContain('Organization list unavailable');
    expect(testMocks.errorToast).toHaveBeenCalledTimes(1);
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Organization list unavailable',
      expect.objectContaining({
        logContext: { action: 'load-organizations', feature: 'organizations' },
      }),
    );
  });

  it('keeps the initial skeleton until workspace member data resolves', async () => {
    const projectsRequest = createDeferred<unknown[]>();
    const membersRequest = createDeferred<unknown[]>();

    testMocks.listProjects.mockReturnValueOnce(projectsRequest.promise);
    testMocks.listMembers.mockReturnValueOnce(membersRequest.promise);

    const wrapper = mountProjectsView();

    expect(wrapper.findAll('[data-testid="skeleton"]').length).toBeGreaterThan(0);
    expect(wrapper.find('[data-testid="projects-table"]').exists()).toBe(false);

    projectsRequest.resolve([
      {
        color: null,
        createdAt: '2026-05-01T10:00:00.000Z',
        defaultBillableForTasks: true,
        description: null,
        id: 'project-1',
        isActive: true,
        members: [],
        name: 'Project Orion',
        source: 'manual',
        totalSeconds: 0,
        updatedAt: '2026-05-01T10:00:00.000Z',
        visibility: 'public',
        workspaceId: '33333333-3333-4333-8333-333333333333',
      },
    ]);

    await flushPromises();

    expect(wrapper.findAll('[data-testid="skeleton"]').length).toBeGreaterThan(0);
    expect(wrapper.find('[data-testid="projects-table"]').exists()).toBe(false);

    membersRequest.resolve([
      {
        avatarUrl: null,
        displayName: 'Pat PM',
        email: 'pat@example.com',
        id: '22222222-2222-4222-8222-222222222222',
        joinedAt: '2026-05-01T10:00:00.000Z',
        lastActiveAt: null,
        projectsAssignedCount: 1,
        role: 'pm',
        userId: 'user-2',
        workspaceId: '33333333-3333-4333-8333-333333333333',
      },
    ]);

    await flushPromises();

    expect(wrapper.findAll('[data-testid="skeleton"]')).toHaveLength(0);
    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain(
      '1 rows | page=1 of 20 | 1 member filters | loading=false | search= | empty=No matching projects',
    );
  });

  it('refreshes on switch, clears editing and preserves a same-workspace token refresh', async () => {
    testMocks.listProjects.mockResolvedValue([createProject()]);
    const wrapper = mountProjectsView(workspaceToken('A'));
    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(true);
    useAuthStore().accessToken = workspaceToken('B');
    await flushPromises();
    expect(testMocks.listProjects).toHaveBeenCalledTimes(2);
    expect(testMocks.getManagementSummary).toHaveBeenCalledTimes(2);
    expect(testMocks.listMembers).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(false);
    useAuthStore().accessToken = workspaceToken('B', 1);
    await flushPromises();
    expect(testMocks.listProjects).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('ignores a response from the first visit after A-B-A', async () => {
    const initial = createDeferred<ReturnType<typeof createProject>[]>();
    testMocks.listProjects.mockReturnValueOnce(initial.promise).mockResolvedValue([]);
    const wrapper = mountProjectsView(workspaceToken('A'));
    useAuthStore().accessToken = workspaceToken('B');
    await flushPromises();
    useAuthStore().accessToken = workspaceToken('A');
    await flushPromises();
    initial.resolve([createProject()]);
    await flushPromises();
    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain('0 rows');
    expect(testMocks.listProjects).toHaveBeenCalledTimes(3);
    wrapper.unmount();
  });

  it('rejects a source confirmation after workspace changes', async () => {
    testMocks.listProjects.mockResolvedValue([createProject()]);
    const wrapper = mountProjectsView(workspaceToken('A'));
    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.get('[data-testid="project-edit-archive"]').trigger('click');
    const accept = testMocks.requireConfirmation.mock.calls[0]?.[3] as () => void;
    useAuthStore().accessToken = workspaceToken('B');
    await flushPromises();
    accept();
    await flushPromises();
    expect(testMocks.updateProject).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('does not continue assignment changes after an old edit completes', async () => {
    testMocks.listProjects.mockResolvedValue([createProject()]);
    const update = createDeferred<ReturnType<typeof createProject>>();
    testMocks.updateProject.mockReturnValueOnce(update.promise);
    const wrapper = mountProjectsView(workspaceToken('A'));
    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.get('[data-testid="project-edit-save"]').trigger('click');
    useAuthStore().accessToken = workspaceToken('B');
    await flushPromises();
    update.resolve(createProject());
    await flushPromises();
    expect(testMocks.assignMember).not.toHaveBeenCalled();
    expect(testMocks.listProjects).toHaveBeenCalledTimes(2);
    expect(testMocks.listProjectTasks).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each([null, 'new-manager'])(
    'keeps public member assignments separate from manager edit %s',
    async (managerUserId) => {
      const project = {
        ...createProject(),
        visibility: 'private' as const,
        members: [
          { avatarUrl: null, displayName: 'Member', email: 'member@example.com', role: 'member' as const, userId: 'member' },
        ],
      };
      testMocks.listProjects.mockResolvedValue([project]);
      const wrapper = mountProjectsView();
      await flushPromises();
      await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');

      wrapper.getComponent(ProjectEditFormStub).vm.$emit('save', {
        defaultBillableForTasks: project.defaultBillableForTasks,
        timeRoundingStepMinutes: null,
        visibility: 'public',
        memberIds: ['new-manager', 'hidden-member-edit'],
        managerUserId,
      });
      await flushPromises();

      expect(testMocks.updateProject).toHaveBeenCalledWith(
        project.id,
        expect.objectContaining({ visibility: 'public' }),
      );
      expect(testMocks.assignMember.mock.calls).toEqual(
        managerUserId ? [[project.id, managerUserId]] : [],
      );
      expect(testMocks.removeAssignment).not.toHaveBeenCalled();
      wrapper.unmount();
    },
  );

  it.each(['patch', 'assignment'] as const)(
    'finishes member and manager writes after same-workspace navigation during %s',
    async (phase) => {
      const project = {
        ...createProject(),
        members: [
          { avatarUrl: null, displayName: 'Old member', email: 'old@example.com', role: 'member' as const, userId: 'old-member' },
          { avatarUrl: null, displayName: 'Old manager', email: 'pm@example.com', role: 'pm' as const, userId: 'old-manager' },
        ],
      };
      const update = createDeferred<ReturnType<typeof createProject>>();
      const assignment = createDeferred<void>();
      testMocks.listProjects.mockResolvedValue([project]);
      testMocks.updateProject.mockReturnValueOnce(update.promise);
      testMocks.assignMember.mockReturnValueOnce(assignment.promise);
      const wrapper = mountProjectsView();
      await flushPromises();
      await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
      wrapper.getComponent(ProjectEditFormStub).vm.$emit('save', {
        defaultBillableForTasks: false,
        timeRoundingStepMinutes: null,
        visibility: 'private',
        memberIds: ['new-member', 'old-manager'],
        managerUserId: 'new-manager',
      });
      if (phase === 'assignment') {
        update.resolve(createProject({ defaultBillableForTasks: false }));
        await flushPromises();
        expect(testMocks.assignMember).toHaveBeenCalledWith(project.id, 'new-member');
      }
      wrapper.unmount();
      useAuthStore().accessToken = workspaceToken('A', 1);
      update.resolve(createProject({ defaultBillableForTasks: false }));
      assignment.resolve();
      await flushPromises();

      expect(testMocks.assignMember.mock.calls).toEqual([
        [project.id, 'new-member'],
        [project.id, 'new-manager'],
      ]);
      expect(testMocks.removeAssignment.mock.calls).toEqual([
        [project.id, 'old-member'],
        [project.id, 'old-manager'],
      ]);
      expect(testMocks.listProjects).toHaveBeenCalledTimes(1);
      expect(testMocks.listMembers).toHaveBeenCalledTimes(1);
      expect(testMocks.listProjectTasks).not.toHaveBeenCalled();
      expect(testMocks.listProjectTimeEntries).not.toHaveBeenCalled();
      expect(testMocks.errorToast).not.toHaveBeenCalled();
      expect(testMocks.successToast).not.toHaveBeenCalled();
    },
  );

  it.each(['patch', 'assignment'] as const)(
    'permanently stops a pending edit after an unmounted A-B-A switch during %s',
    async (phase) => {
      const project = createProject();
      const update = createDeferred<ReturnType<typeof createProject>>();
      const assignment = createDeferred<void>();
      testMocks.listProjects.mockResolvedValue([project]);
      testMocks.updateProject.mockReturnValueOnce(update.promise);
      testMocks.assignMember.mockReturnValueOnce(assignment.promise);
      const wrapper = mountProjectsView();
      await flushPromises();
      await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
      wrapper.getComponent(ProjectEditFormStub).vm.$emit('save', {
        defaultBillableForTasks: false,
        timeRoundingStepMinutes: null,
        visibility: 'private',
        memberIds: ['new-member'],
        managerUserId: 'new-manager',
      });
      if (phase === 'assignment') {
        update.resolve(createProject({ defaultBillableForTasks: false }));
        await flushPromises();
      }
      wrapper.unmount();
      useAuthStore().accessToken = workspaceToken('B');
      useAuthStore().accessToken = workspaceToken('A');
      update.resolve(createProject({ defaultBillableForTasks: false }));
      assignment.resolve();
      await flushPromises();

      expect(testMocks.assignMember).toHaveBeenCalledTimes(phase === 'patch' ? 0 : 1);
      expect(testMocks.removeAssignment).not.toHaveBeenCalled();
      expect(testMocks.listProjects).toHaveBeenCalledTimes(1);
      expect(testMocks.listProjectTasks).not.toHaveBeenCalled();
      expect(testMocks.errorToast).not.toHaveBeenCalled();
    },
  );

  it.each([
    { sub: 'admin', role: 'pm', workspaceId: 'A' },
    { role: 'admin', workspaceId: 'A' },
    { sub: 'admin', role: 'admin' },
  ])('rejects a retained edit form without full admin scope: %j', async (claims) => {
    testMocks.listProjects.mockResolvedValue([createProject()]);
    const wrapper = mountProjectsView();
    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    const form = wrapper.getComponent(ProjectEditFormStub);
    useAuthStore().accessToken = `header.${btoa(JSON.stringify(claims))}.signature`;
    form.vm.$emit('save', {
      defaultBillableForTasks: false,
      timeRoundingStepMinutes: null,
      visibility: 'private',
      memberIds: [],
    });
    await flushPromises();
    expect(testMocks.updateProject).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('shows destination failure without exposing source rows', async () => {
    testMocks.listProjects.mockResolvedValueOnce([createProject()]).mockRejectedValueOnce(new Error('Destination unavailable'));
    const wrapper = mountProjectsView(workspaceToken('A'));
    await flushPromises();
    useAuthStore().accessToken = workspaceToken('B');
    await flushPromises();
    expect(wrapper.text()).toContain('Destination unavailable');
    expect(wrapper.find('[data-testid="projects-table"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('applies filter updates emitted by the projects table', async () => {
    testMocks.listProjects.mockResolvedValue([
      createProject(),
      createProject({ isActive: false }),
    ]);

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-filter-intent"]').trigger('click');

    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain(
      '1 rows | page=1 of 20 | 0 member filters | loading=false | search=orion',
    );
    const table = wrapper.getComponent(ProjectsTableStub);
    expect(table.props('hasActiveFilters')).toBe(true);
    table.vm.$emit('clear-filters');
    await flushPromises();
    expect(table.props('hasActiveFilters')).toBe(false);
    expect(table.props('rows')).toHaveLength(2);
    expect(testMocks.listProjects).toHaveBeenCalledTimes(1);
    expect(testMocks.assignMember).not.toHaveBeenCalled();
    expect(testMocks.removeAssignment).not.toHaveBeenCalled();
    expect(testMocks.updateProject).not.toHaveBeenCalled();
    expect(table.props('hoursFilterOptions')).toContainEqual({ label: 'Tracked', value: 'tracked' });
  });

  it('confirms project archive, stays quiet, and refreshes projects', async () => {
    const project = createProject();

    testMocks.listProjects
      .mockResolvedValueOnce([project])
      .mockResolvedValueOnce([]);

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-archive"]').trigger('click');

    expect(testMocks.requireConfirmation).toHaveBeenCalledWith(
      '"Project Orion" will be archived and hidden from non-admin users.',
      'Archive project?',
      'Archive',
      expect.any(Function),
    );

    const accept = testMocks.requireConfirmation.mock.calls[0]?.[3] as
      | (() => Promise<void>)
      | undefined;
    await accept?.();
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith('project-active', {
      isActive: false,
    });
    // The project refresh also reloads the organization aggregates and the
    // workspace-wide tag bar presets.
    expect(testMocks.listProjects).toHaveBeenCalledTimes(3);
    expect(testMocks.getManagementSummary).toHaveBeenCalledTimes(2);
    expect(testMocks.successToast).not.toHaveBeenCalled();
  });

  it('does not archive a project before the confirmation accept callback runs', async () => {
    testMocks.listProjects.mockResolvedValue([createProject()]);

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-archive"]').trigger('click');

    expect(testMocks.requireConfirmation).toHaveBeenCalledTimes(1);
    expect(testMocks.updateProject).not.toHaveBeenCalled();
  });

  it('keeps project rows loaded when confirmed archive fails', async () => {
    testMocks.listProjects.mockResolvedValue([createProject()]);
    testMocks.updateProject.mockRejectedValueOnce(new Error('Project cannot be archived'));

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-archive"]').trigger('click');

    const accept = testMocks.requireConfirmation.mock.calls[0]?.[3] as
      | (() => Promise<void>)
      | undefined;
    await accept?.();
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith('project-active', {
      isActive: false,
    });
    expect(testMocks.listProjects).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain('1 rows');
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Project cannot be archived',
      expect.objectContaining({
        logContext: { action: 'archive-project', feature: 'projects' },
      }),
    );
    expect(testMocks.successToast).not.toHaveBeenCalled();
  });

  it('unarchives a project, stays quiet, and refreshes projects', async () => {
    const project = createProject({ isActive: false });

    testMocks.listProjects
      .mockResolvedValueOnce([project])
      .mockResolvedValueOnce([]);

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-unarchive"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith('project-archived', {
      isActive: true,
    });
    // The project refresh also reloads the organization aggregates and the
    // workspace-wide tag bar presets.
    expect(testMocks.listProjects).toHaveBeenCalledTimes(3);
    expect(testMocks.getManagementSummary).toHaveBeenCalledTimes(2);
    expect(testMocks.successToast).not.toHaveBeenCalled();
  });

  it('does not unarchive a project whose organization is archived', async () => {
    const project = createProject({
      isActive: false,
      organization: {
        classification: 'allowed',
        displayName: 'Legacy Holding',
        id: ARCHIVED_ORG_ID,
      },
    });

    testMocks.listProjects.mockResolvedValue([project]);

    const wrapper = mountProjectsView();
    await flushPromises();

    expect(
      wrapper.findComponent({ name: 'ProjectsTable' }).props(
        'archivedOrganizationIds',
      ),
    ).toEqual(new Set([ARCHIVED_ORG_ID]));

    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    const editForm = wrapper.findComponent({ name: 'ProjectEditForm' });
    expect(editForm.props('unarchiveDisabled')).toBe(true);

    // The form renders the unarchive as disabled for this project; an intent
    // that still reaches the view handler stays refused.
    await editForm.vm.$emit('unarchive');
    await flushPromises();

    expect(testMocks.updateProject).not.toHaveBeenCalled();
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Cannot unarchive a project whose organization is archived.',
      expect.objectContaining({
        logContext: {
          action: 'unarchive-project',
          feature: 'projects',
        },
      }),
    );
    wrapper.unmount();
  });

  it('reports the server-assigned name when unarchiving had to rename the project', async () => {
    const project = createProject({ isActive: false });

    testMocks.listProjects
      .mockResolvedValueOnce([project])
      .mockResolvedValueOnce([]);
    testMocks.updateProject.mockResolvedValueOnce({
      ...createProject({ isActive: true }),
      id: 'project-archived',
      name: 'Legacy Project (2)',
    });

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-unarchive"]').trigger('click');
    await flushPromises();

    expect(testMocks.successToast).toHaveBeenCalledWith(
      'Legacy Project is now active as "Legacy Project (2)", because another project already uses the original name.',
    );
  });

  it('opens project edit expansion, saves settings, refreshes, and collapses', async () => {
    const project = {
      ...createProject(),
      members: [
        {
          avatarUrl: null,
          displayName: 'Pat PM',
          email: 'pat@example.com',
          role: 'pm' as const,
          userId: 'user-2',
        },
      ],
    };

    testMocks.listProjects
      .mockResolvedValueOnce([project])
      .mockResolvedValueOnce([]);
    const initialMembers = [
      {
        avatarUrl: null,
        displayName: 'Pat PM',
        email: 'pat@example.com',
        id: 'member-2',
        joinedAt: '2026-05-01T10:00:00.000Z',
        lastActiveAt: null,
        projectsAssignedCount: 1,
        role: 'pm',
        userId: 'user-2',
        workspaceId: '33333333-3333-4333-8333-333333333333',
      },
      {
        avatarUrl: null,
        displayName: 'Nina Keller',
        email: 'nina@example.com',
        id: 'member-3',
        joinedAt: '2026-05-01T10:00:00.000Z',
        lastActiveAt: null,
        projectsAssignedCount: 0,
        role: 'member',
        userId: 'user-3',
        workspaceId: '33333333-3333-4333-8333-333333333333',
      },
    ];

    testMocks.listMembers
      .mockResolvedValueOnce(initialMembers)
      .mockResolvedValueOnce([
        ...initialMembers,
        {
          avatarUrl: null,
          displayName: 'Zoe Analyst',
          email: 'zoe@example.com',
          id: 'member-4',
          joinedAt: '2026-05-01T10:00:00.000Z',
          lastActiveAt: null,
          projectsAssignedCount: 0,
          role: 'member',
          userId: 'user-4',
          workspaceId: '33333333-3333-4333-8333-333333333333',
        },
      ]);

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.get('[data-testid="project-edit-form"]').text()).toContain(
      'Edit Project Orion with 2 members',
    );

    await wrapper.get('[data-testid="project-edit-save"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith('project-active', {
      defaultBillableForTasks: true,
      timeRoundingStepMinutes: null,
      visibility: 'private',
    });
    expect(testMocks.assignMember).toHaveBeenCalledWith('project-active', 'user-3');
    expect(testMocks.removeAssignment).toHaveBeenCalledWith('project-active', 'user-2');
    expect(testMocks.listProjects).toHaveBeenCalledTimes(2);
    expect(testMocks.listMembers).toHaveBeenCalledTimes(2);
    expect(testMocks.getManagementSummary).toHaveBeenCalledTimes(2);
    expect(testMocks.successToast).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain(
      '3 member filters',
    );
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(false);
    expect(testMocks.listProjectTasks).not.toHaveBeenCalled();
    expect(testMocks.backfillProjectBillableDefault).not.toHaveBeenCalled();
  });

  it('passes the workspace rounding step to the inline project settings form', async () => {
    testMocks.getWorkspaceSettings.mockResolvedValue(
      createWorkspaceSettingsFixture({ timeRoundingStepMinutes: 5 }),
    );
    testMocks.listProjects.mockResolvedValue([createProject()]);

    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.get('[data-testid="project-edit-form"]').text()).toContain(
      'rounding=5',
    );
  });

  it('toasts an error when the workspace settings request fails', async () => {
    testMocks.getWorkspaceSettings.mockRejectedValueOnce(
      new Error('Settings unavailable'),
    );
    testMocks.listProjects.mockResolvedValue([createProject()]);

    mountProjectsView();
    await flushPromises();

    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Settings unavailable',
      expect.objectContaining({
        logContext: {
          action: 'load-workspace-settings',
          feature: 'projects',
        },
      }),
    );
  });

  it('opens a billable-default backfill dialog when changed defaults have historical downstream records', async () => {
    const project = createProject({ defaultBillableForTasks: true });

    testMocks.listProjects
      .mockResolvedValueOnce([project])
      .mockResolvedValueOnce([project])
      .mockResolvedValueOnce([project]);
    testMocks.listProjectTasks.mockResolvedValue([
      {
        createdAt: '2026-05-01T10:00:00.000Z',
        defaultBillableForTimeEntries: false,
        githubIssue: null,
        id: 'task-1',
        isActive: false,
        projectId: project.id,
        status: 'open',
        title: 'Improve reports filters',
        updatedAt: '2026-05-01T10:00:00.000Z',
        workspaceId: project.workspaceId,
      },
    ]);
    testMocks.listProjectTimeEntries.mockResolvedValue({
      items: [],
      meta: { limit: 1, page: 1, total: 2, totalPages: 2 },
    });
    testMocks.backfillProjectBillableDefault.mockResolvedValue({
      tasksUpdated: 0,
      timeEntriesUpdated: 2,
    });

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-save-default-change"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith('project-active', {
      defaultBillableForTasks: false,
      timeRoundingStepMinutes: null,
      visibility: 'public',
    });
    expect(testMocks.listProjectTasks).toHaveBeenCalledWith('project-active', {
      includeInactive: true,
    });
    expect(testMocks.listProjectTimeEntries).toHaveBeenCalledWith(
      'project-active',
      { limit: 1 },
    );
    expect(wrapper.get('[data-testid="project-backfill-dialog"]').text()).toContain(
      'Project Orion | tasks=true | entries=true | updateTasks=true | updateEntries=true',
    );

    await wrapper.get('[data-testid="project-backfill-disable-tasks"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-backfill-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.backfillProjectBillableDefault).toHaveBeenCalledWith(
      'project-active',
      { updateTasks: false, updateTimeEntries: true },
    );
    expect(testMocks.successToast).toHaveBeenCalledWith(
      '2 existing records have been updated.',
    );
    expect(wrapper.find('[data-testid="project-backfill-dialog"]').exists()).toBe(false);
  });

  it('opens the billable-default backfill dialog from saved project state when assignment updates fail', async () => {
    const project = {
      ...createProject({ defaultBillableForTasks: true }),
      members: [
        {
          avatarUrl: null,
          displayName: 'Pat PM',
          email: 'pat@example.com',
          role: 'pm' as const,
          userId: 'user-2',
        },
      ],
    };

    testMocks.listProjects.mockResolvedValue([project]);
    testMocks.removeAssignment.mockRejectedValueOnce(new Error('Assignment update failed'));
    testMocks.listProjectTasks.mockResolvedValue([
      {
        createdAt: '2026-05-01T10:00:00.000Z',
        defaultBillableForTimeEntries: false,
        githubIssue: null,
        id: 'task-1',
        isActive: true,
        projectId: project.id,
        status: 'open',
        title: 'Improve reports filters',
        updatedAt: '2026-05-01T10:00:00.000Z',
        workspaceId: project.workspaceId,
      },
    ]);

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-save-default-change"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith('project-active', {
      defaultBillableForTasks: false,
      timeRoundingStepMinutes: null,
      visibility: 'public',
    });
    expect(testMocks.removeAssignment).toHaveBeenCalledWith('project-active', 'user-2');
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Assignment update failed',
      expect.objectContaining({
        logContext: { action: 'update-project', feature: 'projects' },
      }),
    );
    expect(testMocks.listProjectTasks).toHaveBeenCalledWith('project-active', {
      includeInactive: true,
    });
    expect(wrapper.get('[data-testid="project-backfill-dialog"]').text()).toContain(
      'Project Orion | tasks=true | entries=false | updateTasks=true | updateEntries=false',
    );
    expect(testMocks.successToast).not.toHaveBeenCalled();
  });

  it('skips the billable-default backfill dialog when a changed default has no downstream records', async () => {
    const project = createProject({ defaultBillableForTasks: true });

    testMocks.listProjects
      .mockResolvedValueOnce([project])
      .mockResolvedValueOnce([project]);

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-save-default-change"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith('project-active', {
      defaultBillableForTasks: false,
      timeRoundingStepMinutes: null,
      visibility: 'public',
    });
    expect(testMocks.listProjectTasks).toHaveBeenCalledWith('project-active', {
      includeInactive: true,
    });
    expect(wrapper.find('[data-testid="project-backfill-dialog"]').exists()).toBe(false);
    expect(testMocks.backfillProjectBillableDefault).not.toHaveBeenCalled();
  });

  it('dismisses the billable-default backfill dialog without updating existing records', async () => {
    const project = createProject({ defaultBillableForTasks: true });

    testMocks.listProjects
      .mockResolvedValueOnce([project])
      .mockResolvedValueOnce([project]);
    testMocks.listProjectTasks.mockResolvedValue([
      {
        createdAt: '2026-05-01T10:00:00.000Z',
        defaultBillableForTimeEntries: false,
        githubIssue: null,
        id: 'task-1',
        isActive: true,
        projectId: project.id,
        status: 'open',
        title: 'Improve reports filters',
        updatedAt: '2026-05-01T10:00:00.000Z',
        workspaceId: project.workspaceId,
      },
    ]);

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-save-default-change"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="project-backfill-dialog"]').exists()).toBe(true);

    await wrapper.get('[data-testid="project-backfill-close"]').trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.find('[data-testid="project-backfill-dialog"]').exists()).toBe(false);
    expect(testMocks.backfillProjectBillableDefault).not.toHaveBeenCalled();
  });

  it('collapses project edit expansion on cancel without saving', async () => {
    testMocks.listProjects.mockResolvedValue([createProject()]);

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-cancel"]').trigger('click');
    await wrapper.vm.$nextTick();

    expect(testMocks.updateProject).not.toHaveBeenCalled();
    expect(testMocks.listProjects).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(false);
  });

  it('freezes project edit interactions while the save is pending', async () => {
    const saveRequest = createDeferred<unknown>();
    testMocks.updateProject.mockImplementationOnce(() => saveRequest.promise);
    testMocks.listProjects.mockResolvedValue([createProject()]);

    const wrapper = mountProjectsView();
    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.get('[data-testid="projects-table"]').text()).not.toContain(
      'busy=project-active',
    );

    await wrapper.get('[data-testid="project-edit-save"]').trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain(
      'busy=project-active',
    );
    expect(wrapper.get('[data-testid="project-edit-form"]').text()).toContain(
      'saving=true',
    );

    // Cancel stays blocked while the mutation is in flight.
    await wrapper.get('[data-testid="project-edit-cancel"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[data-testid="project-edit-form"]').text()).toContain(
      'saving=true',
    );

    // Re-toggling the saving row no longer closes its form.
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[data-testid="project-edit-form"]').text()).toContain(
      'saving=true',
    );

    // Expansion updates that would drop the saving row are ignored.
    await wrapper
      .findComponent({ name: 'ProjectsTable' })
      .vm.$emit('update:expandedRows', {});
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[data-testid="project-edit-form"]').text()).toContain(
      'saving=true',
    );

    // Archive and unarchive requests wait until the save settles.
    await wrapper.findComponent({ name: 'ProjectEditForm' }).vm.$emit('archive');
    await wrapper.findComponent({ name: 'ProjectEditForm' }).vm.$emit('unarchive');
    expect(testMocks.requireConfirmation).not.toHaveBeenCalled();
    expect(testMocks.updateProject).toHaveBeenCalledTimes(1);

    saveRequest.resolve(createProject());
    await flushPromises();

    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(false);
    expect(testMocks.updateProject).toHaveBeenCalledTimes(1);
    expect(testMocks.listProjects).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it.each([false, true])('keeps the page-two project draft when reset is attempted during a failed save (mobile %s)', async (mobile) => {
    const saveRequest = createDeferred<unknown>();
    testMocks.updateProject.mockReturnValueOnce(saveRequest.promise);
    testMocks.listProjects.mockResolvedValue(Array.from({ length: 21 }, (_, index) => {
      const number = String(index + 1).padStart(2, '0');
      return { ...createProject({ name: `Project ${number}` }), id: `project-${number}` };
    }));
    const wrapper = mountProjectsView(undefined, { mobile, realProjectEditor: true });

    try {
      await flushPromises();
      const search = wrapper.get<HTMLInputElement>('input[aria-label="Search projects"]');
      await search.setValue('Project');
      await wrapper.get('button[aria-label="Next page"]').trigger('click');
      await wrapper.get('button[aria-label="Edit project Project 21"]').trigger('click');
      const getForm = () => wrapper.get('form:has([data-testid="project-edit-form-layout"])');
      const form = getForm();
      const draft = () => getForm().get<HTMLInputElement>('[data-testid="edit-project-name"]');
      const reset = () => wrapper.getComponent({ name: 'ClearFiltersButton' }).get<HTMLButtonElement>('button');
      const table = wrapper.getComponent({ name: 'ProjectsTable' });
      const reads = testMocks.listProjects.mock.calls.length;

      await draft().setValue('Unsaved project name');
      await form.trigger('submit');
      await flushPromises();
      expect(testMocks.updateProject).toHaveBeenCalledWith('project-21', expect.objectContaining({
        name: 'Unsaved project name',
      }));

      const resetWasDisabled = reset().element.disabled;
      await reset().trigger('click');
      table.vm.$emit('clear-filters');
      await wrapper.vm.$nextTick();
      saveRequest.reject(new Error('Project save failed'));
      await flushPromises();
      expect(testMocks.errorToast).toHaveBeenCalledWith('Project save failed', expect.anything());
      expect(table.props('page')).toBe(2);
      expect(resetWasDisabled).toBe(true);
      expect(search.element.value).toBe('Project');
      expect(getForm().element).toBe(form.element);
      expect(draft().element.value).toBe('Unsaved project name');
      expect(draft().element.disabled).toBe(false);
      expect(reset().element.disabled).toBe(false);

      await reset().trigger('click');
      expect(table.props('page')).toBe(1);
      expect(search.element.value).toBe('');
      expect(testMocks.listProjects).toHaveBeenCalledTimes(reads);
    } finally {
      wrapper.unmount();
    }
  });

  it('keeps project rows loaded when unarchive fails', async () => {
    testMocks.listProjects.mockResolvedValue([createProject({ isActive: false })]);
    testMocks.updateProject.mockRejectedValueOnce(new Error('Project cannot be restored'));

    const wrapper = mountProjectsView();

    await flushPromises();
    await wrapper.get('[data-testid="project-edit-intent"]').trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-edit-unarchive"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith('project-archived', {
      isActive: true,
    });
    expect(testMocks.listProjects).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain('1 rows');
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Project cannot be restored',
      expect.objectContaining({
        logContext: { action: 'unarchive-project', feature: 'projects' },
      }),
    );
    expect(testMocks.successToast).not.toHaveBeenCalled();
  });

  it('treats workspace member data as required before rendering assigned-member filters', async () => {
    testMocks.listProjects.mockResolvedValue([]);
    testMocks.listMembers.mockRejectedValueOnce(new Error('Members unavailable'));

    const wrapper = mountProjectsView();

    await flushPromises();

    expect(wrapper.text()).toContain('Failed to load projects');
    expect(wrapper.text()).toContain('Members unavailable');
    expect(wrapper.find('[data-testid="projects-table"]').exists()).toBe(false);
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Members unavailable',
      expect.objectContaining({
        logContext: { action: 'load-projects', feature: 'projects' },
      }),
    );
  });

  it('does not expose the previous organization rows when the next organization fetch fails', async () => {
    scopeProjectDataByOrganization([createProject()], [
      createProject(),
      createProject(),
    ]);
    const wrapper = mountProjectsView();
    await flushPromises();
    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain('2 rows');

    testMocks.listProjects.mockRejectedValueOnce(new Error('Org data failed'));
    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Failed to load projects');
    expect(wrapper.text()).toContain('Org data failed');
    expect(wrapper.find('[data-testid="projects-table"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="projects-stats"]').exists()).toBe(false);

    await wrapper.get('[data-testid="projects-panel"] button').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="projects-panel-title"]').text()).toBe(
      'Acme Corp',
    );
    expect(wrapper.get('[data-testid="projects-table"]').text()).toContain(
      '1 rows',
    );
    expect(testMocks.listProjects).toHaveBeenLastCalledWith({
      organizationId: ALLOWED_ORG_ID,
    });
    wrapper.unmount();
  });

  it('resets project pagination when filters or the organization change', async () => {
    testMocks.listProjects.mockResolvedValue(
      Array.from({ length: 25 }, (_, index) =>
        createProject({ name: `Project ${index}` }),
      ),
    );

    const wrapper = mountProjectsView();
    await flushPromises();

    const table = wrapper.findComponent({ name: 'ProjectsTable' });
    expect(table.props('page')).toBe(1);
    expect(table.props('rowsPerPage')).toBe(20);
    expect(table.props('rows')).toHaveLength(25);

    await table.vm.$emit('update:page', 2);
    await flushPromises();
    expect(table.props('page')).toBe(2);

    await wrapper.get('[data-testid="project-filter-intent"]').trigger('click');
    await flushPromises();
    expect(table.props('page')).toBe(1);

    await table.vm.$emit('update:page', 2);
    await flushPromises();
    expect(table.props('page')).toBe(2);

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    expect(table.props('page')).toBe(1);
    wrapper.unmount();
  });

  it('passes the GitHub status pending state into the promote dialog before the connect CTA', async () => {
    const statusRequest = createDeferred<unknown>();
    testMocks.getGitHubConnectionStatus.mockReturnValueOnce(statusRequest.promise);
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${EXTERNAL_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Promote to allowed').command?.();
    const dialog = wrapper.getComponent({
      name: 'OrganizationConvertDialog',
    });
    expect(dialog.props('githubConnected')).toBe(false);
    expect(dialog.props('githubStatusLoading')).toBe(true);
    expect(dialog.props('githubStatusError')).toBe('');

    statusRequest.resolve({
      ...connectedGitHubStatus,
      account: null,
      status: 'disconnected',
    });
    await flushPromises();

    expect(dialog.props('githubStatusLoading')).toBe(false);
    expect(dialog.props('githubConnected')).toBe(false);
    expect(dialog.props('githubStatusError')).toBe('');
    wrapper.unmount();
  });

  it('exposes a failed GitHub status read as a retryable dialog error', async () => {
    testMocks.getGitHubConnectionStatus.mockRejectedValue(
      new Error('status check failed'),
    );
    const wrapper = mountProjectsView();
    await flushPromises();

    await wrapper
      .get(`[data-testid="organization-tag-${EXTERNAL_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();
    manageMenuItem(wrapper, 'Promote to allowed').command?.();
    const dialog = wrapper.getComponent({
      name: 'OrganizationConvertDialog',
    });
    expect(dialog.props('githubConnected')).toBe(false);
    expect(dialog.props('githubStatusError')).toBe('status check failed');
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'status check failed',
      expect.objectContaining({
        logContext: {
          action: 'load-github-connection-status',
          feature: 'organizations',
        },
      }),
    );

    dialog.vm.$emit('retryGithubStatus');
    await flushPromises();
    expect(testMocks.getGitHubConnectionStatus).toHaveBeenCalledTimes(2);
    expect(dialog.props('githubStatusError')).toBe('status check failed');
    wrapper.unmount();
  });

  it('exposes the Manage menu and archived organization actions on mobile', async () => {
    scopeProjectDataByOrganization([createProject()], [
      createProject(),
      createProject(),
    ]);
    const wrapper = mountProjectsView(workspaceToken('A'), { mobile: true });
    await flushPromises();

    expect(
      wrapper.find('[data-testid="organization-manage-menu"]').exists(),
    ).toBe(false);

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();

    const manageButton = wrapper.get(
      '[data-testid="organization-manage-menu"]',
    );
    expect(manageButton.attributes('aria-label')).toBe('Manage Acme Corp');

    const menu = manageMenuItems(wrapper);
    expect(menu.map((item) => item.label)).toEqual([
      'Rename',
      'Archive',
      'Delete permanently',
      'Unlink',
      'Install App',
    ]);

    menu
      .find((item) => item.label === 'Archive')!
      .command!();
    await flushPromises();
    const dialog = wrapper.getComponent({
      name: 'OrganizationArchiveConfirm',
    });
    await dialog
      .get('[data-testid="organization-archive-confirm-submit"]')
      .trigger('click');
    await flushPromises();
    expect(testMocks.archiveOrganization).toHaveBeenCalledWith(ALLOWED_ORG_ID);
    wrapper.unmount();
  });

  it('toggles the manage menu popup from the manage button click', async () => {
    const wrapper = mountProjectsView();
    await flushPromises();

    // Preset selections keep the management actions hidden; only a real
    // organization exposes the manage button.
    expect(
      wrapper.find('[data-testid="organization-manage-menu"]').exists(),
    ).toBe(false);

    await wrapper
      .get('[data-testid="organization-tag-ungrouped"]')
      .trigger('click');
    await flushPromises();
    expect(
      wrapper.find('[data-testid="organization-manage-menu"]').exists(),
    ).toBe(false);

    await wrapper
      .get(`[data-testid="organization-tag-${ALLOWED_ORG_ID}"]`)
      .trigger('click');
    await flushPromises();

    const manageButton = wrapper.get(
      '[data-testid="organization-manage-menu"]',
    );
    expect(manageButton.attributes('aria-label')).toBe('Manage Acme Corp');
    expect(manageButton.attributes('aria-haspopup')).toBe('menu');

    // The popup is teleported to the document body, so a real toggle must be
    // verified there instead of through the wrapper.
    await manageButton.trigger('click');
    await flushPromises();

    const menu = document.body.querySelector('ul[role="menu"]');
    expect(menu?.getAttribute('aria-label')).toBe('Organization actions');
    const menuItems = Array.from(
      menu?.querySelectorAll('[role="menuitem"]') ?? [],
    );
    expect(menuItems.map((item) => item.getAttribute('aria-label'))).toEqual([
      'Rename',
      'Archive',
      'Delete permanently',
      'Unlink',
      'Install App',
    ]);
    expect(
      menuItems
        .find((item) => item.getAttribute('aria-label') === 'Delete permanently')
        ?.querySelector('a')
        ?.getAttribute('title'),
    ).toBe('Archive the organization first to enable deletion.');

    wrapper.unmount();
  });

  it('gates the GitHub organization create option behind a ready connection', async () => {
    testMocks.getGitHubConnectionStatus.mockResolvedValue({
      status: 'disconnected',
      account: null,
      oauth: { status: 'not_authorized', missingScopes: [] },
      capabilities: {
        organizationDiscovery: 'authorization_required',
        personalData: 'authorization_required',
      },
      disconnect: 'allowed',
    });

    const wrapper = mountProjectsView();
    await flushPromises();

    const items = createMenuItems(wrapper);
    expect(items.map((item) => item.label)).toEqual([
      'Manual organization',
      'GitHub organization',
    ]);
    expect(menuItemIn(items, 'GitHub organization').disabled).toBeFalsy();
    expect(menuItemIn(items, 'Manual organization').disabled).toBeFalsy();

    createMenuItem(wrapper, 'GitHub organization').command?.();
    await flushPromises();

    const dialog = wrapper.get('[data-testid="organization-add-github-dialog"]');
    expect(dialog.text()).toContain(
      'Connect your GitHub account before adding workspace organizations.',
    );
    expect(dialog.text()).toContain('canAdd=false');
    expect(
      dialog.get('[data-testid="organization-add-github-dialog-add"]')
        .attributes('disabled'),
    ).toBeDefined();
    expect(testMocks.addWorkspaceGitHubOrganization).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  describe('GitHub App installation callback', () => {
    const installCallbackState = '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d';
    const originalHref = window.location.href;

    afterEach(() => {
      const restored = new URL(originalHref);
      window.history.replaceState(
        {},
        '',
        `${restored.pathname}${restored.search}${restored.hash}`,
      );
    });

    it('completes the installation setup from the URL params and cleans them up', async () => {
      window.history.replaceState(
        {},
        '',
        `/?state=${installCallbackState}&installation_id=456`,
      );

      const wrapper = mountProjectsView();
      await flushPromises();
      await flushPromises();

      expect(
        testMocks.completeWorkspaceGitHubInstallation,
      ).toHaveBeenCalledTimes(1);
      expect(
        testMocks.completeWorkspaceGitHubInstallation,
      ).toHaveBeenCalledWith({
        state: installCallbackState,
        installationId: '456',
      });
      expect(window.location.search).not.toContain('state');
      expect(window.location.search).not.toContain('installation_id');
      expect(window.location.pathname).toBe('/');
      wrapper.unmount();
    });

    it('leaves the URL untouched when the installation callback has no state param', async () => {
      window.history.replaceState({}, '', '/?installation_id=456');

      const wrapper = mountProjectsView();
      await flushPromises();

      expect(
        testMocks.completeWorkspaceGitHubInstallation,
      ).not.toHaveBeenCalled();
      expect(window.location.search).toContain('installation_id=456');
      wrapper.unmount();
    });
  });
});
