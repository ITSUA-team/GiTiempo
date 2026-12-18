import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PrimeVue from 'primevue/config';
import { WorkspaceRoles } from '@gitiempo/shared';
import type * as VueRouter from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import { useAuthStore } from '@/stores/auth';
import { createTestQueryClient, createTestQueryPlugin } from '@/test/query-client';

const testMocks = vi.hoisted(() => ({
  errorToast: vi.fn(),
  getGitHubConnectionStatus: vi.fn(),
  getWorkspace: vi.fn(),
  getWorkspaceSettings: vi.fn(),
  routeQuery: {} as Record<string, unknown>,
  routerReplace: vi.fn(),
  successToast: vi.fn(),
  updateWorkspace: vi.fn(),
  updateWorkspaceSettings: vi.fn(),
}));

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof VueRouter>();

  return {
    ...actual,
    useRoute: () => ({ query: testMocks.routeQuery }),
    useRouter: () => ({ replace: testMocks.routerReplace }),
  };
});

vi.mock('@/services/admin-settings-client', () => ({
  getAdminSettingsClient: () => ({
    getGitHubConnectionStatus: testMocks.getGitHubConnectionStatus,
    getWorkspace: testMocks.getWorkspace,
    getWorkspaceSettings: testMocks.getWorkspaceSettings,
    updateWorkspace: testMocks.updateWorkspace,
    updateWorkspaceSettings: testMocks.updateWorkspaceSettings,
  }),
}));

vi.mock('@/composables/feedback/useToasts', () => ({
  useToasts: () => ({
    errorToast: testMocks.errorToast,
    successToast: testMocks.successToast,
  }),
}));

import SettingsView from './SettingsView.vue';

const originalSupportedValuesOf = Intl.supportedValuesOf;

function createDeferred<T>() {
  let resolveDeferred = (value: T): void => {
    void value;
  };

  const promise = new Promise<T>((resolve) => {
    resolveDeferred = resolve;
  });

  return { promise, resolve: resolveDeferred };
}

const workspaceResponse = {
  createdAt: '2026-05-01T10:00:00.000Z',
  id: '11111111-1111-4111-8111-111111111111',
  name: 'GiTiempo Studio',
  updatedAt: '2026-05-01T10:00:00.000Z',
};

const settingsResponse = {
  createdAt: '2026-05-01T10:00:00.000Z',
  currency: 'USD',
  defaultHourlyRate: 120,
  id: '22222222-2222-4222-8222-222222222222',
  timeRoundingStepMinutes: 1,
  timeZone: 'UTC',
  updatedAt: '2026-05-01T10:00:00.000Z',
  workspaceId: '11111111-1111-4111-8111-111111111111',
};

const connectedGitHubStatus = {
  account: {
    avatarUrl: 'https://avatars.example.test/octo.png',
    connectedAt: '2026-05-01T10:00:00.000Z',
    githubUserId: '123456',
    login: 'octocat',
    updatedAt: '2026-05-01T10:00:00.000Z',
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

const RouterLinkStub = {
  props: ['to'],
  template: '<a><slot /></a>',
};

const SkeletonStub = {
  name: 'Skeleton',
  template: '<div data-testid="skeleton" />',
};

const SettingsPageSkeletonStub = {
  name: 'SettingsPageSkeleton',
  template: `
    <div role="status" aria-busy="true">
      <div data-testid="skeleton" />
      <div data-testid="skeleton" />
    </div>
  `,
};

const AutoCompleteStub = {
  emits: ['complete', 'update:modelValue'],
  props: [
    'completeOnFocus',
    'dropdown',
    'forceSelection',
    'inputId',
    'invalid',
    'minLength',
    'modelValue',
    'optionLabel',
    'suggestions',
  ],
  template: `
    <div>
      <input
        :id="inputId"
        :aria-invalid="invalid ? 'true' : undefined"
        :value="typeof modelValue === 'string' ? modelValue : (modelValue?.[optionLabel] ?? '')"
        @focus="$emit('complete', { query: '' })"
        @input="$emit('update:modelValue', $event.target.value)"
      />
      <button
        v-for="option in suggestions"
        :key="option.value ?? option.login"
        :data-testid="inputId + '-option-' + (option.value ?? option.login)"
        type="button"
        @click="$emit('update:modelValue', option)"
      >
        {{ option[optionLabel] }}
      </button>
    </div>
  `,
};

const SelectStub = {
  emits: ['update:modelValue'],
  props: [
    'inputId',
    'invalid',
    'modelValue',
    'optionLabel',
    'optionValue',
    'options',
  ],
  template: `
    <select
      :id="inputId"
      :aria-invalid="invalid ? 'true' : undefined"
      :value="modelValue"
      @change="$emit('update:modelValue', options[$event.target.selectedIndex]?.[optionValue] ?? $event.target.value)"
    >
      <option
        v-for="option in options"
        :key="option[optionValue]"
        :value="option[optionValue]"
      >
        {{ option[optionLabel] }}
      </option>
    </select>
  `,
};

function mountSettingsView(queryClient = createTestQueryClient()) {
  const pinia = createPinia();
  setActivePinia(pinia);

  const authStore = useAuthStore(pinia);
  authStore.accessToken = 'access-token';
  authStore.profile = {
    avatarUrl: null,
    canViewInvoices: true,
    createdAt: '2026-05-01T10:00:00.000Z',
    displayName: 'Workspace Admin',
    email: 'admin@example.test',
    id: '44444444-4444-4444-8444-444444444444',
    role: WorkspaceRoles.Admin,
    updatedAt: '2026-05-01T10:00:00.000Z',
  };

  return mount(SettingsView, {
    global: {
      plugins: [
        pinia,
        createTestQueryPlugin(queryClient),
        [PrimeVue, giTiempoPrimeVueOptions],
      ],
      stubs: {
        AutoComplete: AutoCompleteStub,
        RouterLink: RouterLinkStub,
        Select: SelectStub,
        Skeleton: SkeletonStub,
        SettingsPageSkeleton: SettingsPageSkeletonStub,
      },
    },
  });
}

describe('SettingsView', () => {
  beforeEach(() => {
    testMocks.errorToast.mockReset();
    testMocks.getGitHubConnectionStatus.mockReset();
    testMocks.getWorkspace.mockReset();
    testMocks.getWorkspaceSettings.mockReset();
    testMocks.routerReplace.mockReset();
    testMocks.routeQuery = {};
    testMocks.successToast.mockReset();
    testMocks.updateWorkspace.mockReset();
    testMocks.updateWorkspaceSettings.mockReset();

    testMocks.getGitHubConnectionStatus.mockResolvedValue(
      connectedGitHubStatus,
    );
    testMocks.getWorkspace.mockResolvedValue(workspaceResponse);
    testMocks.getWorkspaceSettings.mockResolvedValue(settingsResponse);
    testMocks.updateWorkspace.mockResolvedValue(workspaceResponse);
    testMocks.updateWorkspaceSettings.mockResolvedValue(settingsResponse);

    vi.stubEnv('VITE_USER_APP_URL', 'https://user.example.test/login');

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        addEventListener: vi.fn(),
        addListener: vi.fn(),
        dispatchEvent: vi.fn(),
        matches: false,
        media: '',
        onchange: null,
        removeEventListener: vi.fn(),
        removeListener: vi.fn(),
      })),
    );

    Object.defineProperty(Intl, 'supportedValuesOf', {
      configurable: true,
      value: vi.fn().mockReturnValue(['America/New_York', 'Europe/Kyiv']),
    });
  });

  afterEach(() => {
    if (originalSupportedValuesOf) {
      Object.defineProperty(Intl, 'supportedValuesOf', {
        configurable: true,
        value: originalSupportedValuesOf,
      });
    } else {
      Reflect.deleteProperty(Intl, 'supportedValuesOf');
    }

    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('reuses Settings and GitHub status on a fresh visit and reads each once at the stale deadline', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const client = createTestQueryClient();
    const reads = [testMocks.getWorkspace, testMocks.getWorkspaceSettings, testMocks.getGitHubConnectionStatus];
    try {
      let wrapper = mountSettingsView(client);
      await flushPromises();
      const completedAt = Date.now();
      reads.forEach(read => expect(read).toHaveBeenCalledTimes(1));
      wrapper.unmount();

      vi.setSystemTime(completedAt + 29_999);
      wrapper = mountSettingsView(client);
      await flushPromises();
      reads.forEach(read => expect(read).toHaveBeenCalledTimes(1));
      wrapper.unmount();

      vi.setSystemTime(completedAt + 30_000);
      wrapper = mountSettingsView(client);
      await flushPromises();
      reads.forEach(read => expect(read).toHaveBeenCalledTimes(2));
      wrapper.unmount();
    } finally {
      client.clear();
      vi.useRealTimers();
    }
  });

  it('forwards legacy GitHub App installation callbacks to the Projects page', async () => {
    testMocks.routeQuery = {
      installation_id: '456',
      state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
    };
    const wrapper = mountSettingsView();
    await flushPromises();

    expect(testMocks.routerReplace).toHaveBeenCalledTimes(1);
    expect(testMocks.routerReplace).toHaveBeenCalledWith({
      name: 'admin-projects',
      query: {
        installation_id: '456',
        state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
      },
    });
    wrapper.unmount();
  });

  it('stays on Settings when no installation callback parameters are present', async () => {
    const wrapper = mountSettingsView();
    await flushPromises();

    expect(testMocks.routerReplace).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('shows the settings skeleton before the first load resolves, then renders editable workspace and invoice fields', async () => {
    const workspaceRequest = createDeferred<typeof workspaceResponse>();
    const settingsRequest = createDeferred<typeof settingsResponse>();

    testMocks.getWorkspace.mockReturnValueOnce(workspaceRequest.promise);
    testMocks.getWorkspaceSettings.mockReturnValueOnce(settingsRequest.promise);

    const wrapper = mountSettingsView();

    expect(wrapper.get('[role="status"]').attributes('aria-busy')).toBe('true');
    expect(wrapper.findAll('[data-testid="skeleton"]').length).toBeGreaterThan(
      0,
    );
    expect(wrapper.text()).not.toContain('Workspace name');

    workspaceRequest.resolve(workspaceResponse);
    settingsRequest.resolve(settingsResponse);
    await flushPromises();

    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Workspace name');
    expect(wrapper.text()).toContain('Default hourly rate');
    expect(wrapper.text()).toContain('Currency');
    expect(wrapper.text()).toContain('Time rounding step (minutes)');
    expect(wrapper.text()).toContain('Time zone');
    expect(wrapper.text()).toContain('Invoice sender');
    expect(wrapper.text()).toContain('Invoice prefix');
    expect(wrapper.text()).toContain('Payment terms');
    expect(wrapper.text()).toContain('Payment defaults');
    expect(wrapper.text()).toContain('Legal / sender name');
    expect(wrapper.text()).toContain('Tax ID');
    expect(wrapper.text()).toContain('GitHub Account');
    expect(wrapper.text()).toContain('octocat');
    expect(wrapper.text()).toContain(
      'Manage workspace organizations from the',
    );
    expect(
      wrapper
        .get('[data-testid="settings-github-workspace-projects-link"]')
        .text(),
    ).toBe('Projects page');
    expect(
      wrapper.get<HTMLInputElement>('#settings-workspace-name').element.value,
    ).toBe('GiTiempo Studio');
    expect(
      wrapper.get<HTMLInputElement>('#settings-time-zone').element.value,
    ).toBe('UTC');
    expect(
      wrapper.get<HTMLSelectElement>('#settings-time-rounding-step-minutes')
        .element.value,
    ).toBe('1');

    const sectionLabels = wrapper
      .findAll('label')
      .map((label) => label.text());
    const currencyIndex = sectionLabels.indexOf('Currency');
    const roundingStepIndex = sectionLabels.indexOf(
      'Time rounding step (minutes)',
    );
    const timeZoneIndex = sectionLabels.indexOf('Time zone');

    expect(roundingStepIndex).toBeGreaterThan(currencyIndex);
    expect(timeZoneIndex).toBeGreaterThan(roundingStepIndex);
    expect(
      wrapper.get('#settings-workspace-name').element.closest('form'),
    ).not.toBeNull();
    expect(
      wrapper.get<HTMLInputElement>('#invoice-prefix').element
        .disabled,
    ).toBe(false);
    expect(
      wrapper.get<HTMLInputElement>('#invoice-payment-terms').element.disabled,
    ).toBe(false);
    expect(
      wrapper.get<HTMLInputElement>('#invoice-sender-name').element.disabled,
    ).toBe(false);
    expect(
      wrapper.get<HTMLInputElement>('#invoice-sender-taxId').element.disabled,
    ).toBe(false);
  });

  it('loads GitHub connection status independently and shows the connected account', async () => {
    const githubStatusRequest = createDeferred<typeof connectedGitHubStatus>();
    testMocks.getGitHubConnectionStatus.mockReturnValueOnce(
      githubStatusRequest.promise,
    );

    const wrapper = mountSettingsView();
    await flushPromises();

    expect(wrapper.text()).toContain('Workspace name');
    expect(
      wrapper.get('[data-testid="settings-github-account-loading"]'),
    ).toBeTruthy();

    githubStatusRequest.resolve(connectedGitHubStatus);
    await flushPromises();

    expect(
      wrapper.get('[data-testid="settings-github-account-connected"]'),
    ).toBeTruthy();
  });

  it('keeps settings form data intact when GitHub connection status fails and retries the status request', async () => {
    testMocks.getGitHubConnectionStatus
      .mockRejectedValueOnce(new Error('GitHub status unavailable'))
      .mockResolvedValueOnce(connectedGitHubStatus);

    const wrapper = mountSettingsView();
    await flushPromises();

    expect(wrapper.text()).toContain('Workspace name');
    expect(
      wrapper.get<HTMLInputElement>('#settings-workspace-name').element.value,
    ).toBe('GiTiempo Studio');
    expect(wrapper.text()).toContain('Failed to load GitHub account status');
    expect(wrapper.text()).toContain('GitHub status unavailable');
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'GitHub status unavailable',
      expect.objectContaining({
        logContext: {
          action: 'load-github-connection-status',
          feature: 'settings-github-connection',
        },
      }),
    );

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Try again')
      ?.trigger('click');
    await flushPromises();

    expect(
      wrapper.get('[data-testid="settings-github-account-connected"]'),
    ).toBeTruthy();
    expect(testMocks.getGitHubConnectionStatus).toHaveBeenCalledTimes(2);
  });

  it('submits changed workspace fields through the settings form save action', async () => {
    testMocks.updateWorkspace.mockResolvedValueOnce({
      ...workspaceResponse,
      name: 'Updated Workspace',
    });

    const wrapper = mountSettingsView();
    await flushPromises();

    await wrapper.get('#settings-workspace-name').setValue('Updated Workspace');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save Settings')
      ?.trigger('click');
    await flushPromises();

    expect(testMocks.updateWorkspace).toHaveBeenCalledWith({
      name: 'Updated Workspace',
    });
    expect(testMocks.updateWorkspaceSettings).not.toHaveBeenCalled();
    expect(testMocks.successToast).not.toHaveBeenCalled();
  });

  it('submits changed time zone through the existing workspace settings save action', async () => {
    testMocks.updateWorkspaceSettings.mockResolvedValueOnce({
      ...settingsResponse,
      timeZone: 'Europe/Kyiv',
    });

    const wrapper = mountSettingsView();
    await flushPromises();

    await wrapper.get('#settings-time-zone').trigger('focus');
    await wrapper
      .get('[data-testid="settings-time-zone-option-Europe/Kyiv"]')
      .trigger('click');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save Settings')
      ?.trigger('click');
    await flushPromises();

    expect(testMocks.updateWorkspace).not.toHaveBeenCalled();
    expect(testMocks.updateWorkspaceSettings).toHaveBeenCalledWith({
      timeZone: 'Europe/Kyiv',
    });
    expect(testMocks.successToast).not.toHaveBeenCalled();
  });

  it('initializes the rounding step selector from loaded settings', async () => {
    testMocks.getWorkspaceSettings.mockResolvedValueOnce({
      ...settingsResponse,
      timeRoundingStepMinutes: 15,
    });

    const wrapper = mountSettingsView();
    await flushPromises();

    expect(
      wrapper.get('label[for="settings-time-rounding-step-minutes"]').text(),
    ).toBe('Time rounding step (minutes)');
    expect(
      wrapper.get<HTMLSelectElement>('#settings-time-rounding-step-minutes')
        .element.value,
    ).toBe('15');
    expect(wrapper.text()).toContain('1 min');
    expect(wrapper.text()).toContain('5 min');
    expect(wrapper.text()).toContain('10 min');
    expect(wrapper.text()).toContain('15 min');
    expect(wrapper.text()).toContain('30 min');
    expect(wrapper.text()).toContain('60 min');
  });

  it('submits changed rounding step through the existing workspace settings save action', async () => {
    testMocks.updateWorkspaceSettings.mockResolvedValueOnce({
      ...settingsResponse,
      timeRoundingStepMinutes: 30,
    });

    const wrapper = mountSettingsView();
    await flushPromises();

    await wrapper.get('#settings-time-rounding-step-minutes').setValue('30');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save Settings')
      ?.trigger('click');
    await flushPromises();

    expect(testMocks.updateWorkspace).not.toHaveBeenCalled();
    expect(testMocks.updateWorkspaceSettings).toHaveBeenCalledWith({
      timeRoundingStepMinutes: 30,
    });
    expect(testMocks.successToast).not.toHaveBeenCalled();
    expect(
      wrapper.get<HTMLSelectElement>('#settings-time-rounding-step-minutes')
        .element.value,
    ).toBe('30');
  });

  it('restores the persisted rounding step on cancel without saving', async () => {
    const wrapper = mountSettingsView();
    await flushPromises();

    await wrapper.get('#settings-time-rounding-step-minutes').setValue('30');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Cancel')
      ?.trigger('click');

    expect(
      wrapper.get<HTMLSelectElement>('#settings-time-rounding-step-minutes')
        .element.value,
    ).toBe('1');
    expect(testMocks.updateWorkspace).not.toHaveBeenCalled();
    expect(testMocks.updateWorkspaceSettings).not.toHaveBeenCalled();
  });

  it('keeps initial request failures distinct and retryable', async () => {
    testMocks.getWorkspace
      .mockRejectedValueOnce(new Error('Network unavailable'))
      .mockResolvedValueOnce(workspaceResponse);

    const wrapper = mountSettingsView();
    await flushPromises();

    expect(wrapper.text()).toContain('Failed to load settings');
    expect(wrapper.text()).toContain('Network unavailable');
    expect(wrapper.text()).not.toContain('Workspace name');
    expect(wrapper.text()).not.toContain('Time zone');
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Network unavailable',
      expect.objectContaining({
        logContext: { action: 'load-settings', feature: 'settings' },
      }),
    );

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Try again')
      ?.trigger('click');
    await flushPromises();

    expect(wrapper.text()).not.toContain('Failed to load settings');
    expect(wrapper.text()).toContain('Workspace name');
    expect(wrapper.text()).toContain('Time zone');
    expect(testMocks.getWorkspace).toHaveBeenCalledTimes(2);
  });

  it('resets pending edits from the route action row without saving', async () => {
    const wrapper = mountSettingsView();
    await flushPromises();

    await wrapper.get('#settings-workspace-name').setValue('Draft Workspace');
    await wrapper.get('#settings-time-zone').trigger('focus');
    await wrapper
      .get('[data-testid="settings-time-zone-option-Europe/Kyiv"]')
      .trigger('click');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Cancel')
      ?.trigger('click');

    expect(
      wrapper.get<HTMLInputElement>('#settings-workspace-name').element.value,
    ).toBe('GiTiempo Studio');
    expect(
      wrapper.get<HTMLInputElement>('#settings-time-zone').element.value,
    ).toBe('UTC');
    expect(testMocks.updateWorkspace).not.toHaveBeenCalled();
    expect(testMocks.updateWorkspaceSettings).not.toHaveBeenCalled();
  });
});
