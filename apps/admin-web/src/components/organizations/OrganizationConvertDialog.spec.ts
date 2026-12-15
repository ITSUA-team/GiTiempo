import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter, RouterLink } from 'vue-router';
import PrimeVue from 'primevue/config';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import { routeNames } from '@/constants/routes';
import OrganizationConvertDialog from './OrganizationConvertDialog.vue';

type ConvertDialogProps =
  InstanceType<typeof OrganizationConvertDialog>['$props'];

type ConvertDialogWrapper = Awaited<ReturnType<typeof mountDialog>>;

const SUBMIT_TESTID = 'organization-convert-dialog-submit';
const CANCEL_TESTID = 'organization-convert-dialog-cancel';

function organizationSummary(
  overrides: Partial<OrganizationSummary>,
): OrganizationSummary {
  return {
    activeProjectCount: 3,
    activeTaskCount: 0,
    avatarUrl: null,
    canonicalLogin: 'acme-corp',
    classification: 'external',
    createdAt: '2026-05-01T10:00:00.000Z',
    displayName: 'Acme Corp',
    id: '22222222-2222-4222-8222-222222222222',
    isArchived: false,
    projectCount: 4,
    runningTimeEntryCount: 0,
    updatedAt: '2026-05-01T10:00:00.000Z',
    ...overrides,
  };
}

const externalOrganization = organizationSummary({});

function buildRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      {
        path: '/settings',
        name: routeNames.settings,
        component: { template: '<div />' },
      },
    ],
  });
}

function mountClosedDialog(overrides: Partial<ConvertDialogProps> = {}) {
  return mount(OrganizationConvertDialog, {
    props: {
      isOpen: false,
      githubConnected: true,
      organization: externalOrganization,
      ...overrides,
    },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions], buildRouter()],
      stubs: { Teleport: true },
    },
  });
}

async function mountDialog(overrides: Partial<ConvertDialogProps> = {}) {
  const wrapper = mountClosedDialog({ isOpen: false, ...overrides });

  // PrimeVue Dialog only mounts its content when visibility transitions to true.
  void wrapper.setProps({ isOpen: true });
  await flushPromises();

  return wrapper;
}

function dialogButton(wrapper: ConvertDialogWrapper, testId: string) {
  return wrapper
    .findAllComponents(Button)
    .find((button) => button.attributes('data-testid') === testId);
}

describe('OrganizationConvertDialog', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
  });

  it('describes the promotion flow', async () => {
    const wrapper = await mountDialog();

    expect(wrapper.text()).toContain('Promote to allowed organization');
    expect(wrapper.text()).toContain(
      "This will add Acme Corp to your workspace's allowed organizations and start GitHub App installation setup.",
    );
  });

  it('blocks promotion and links to Settings when GitHub is not connected', async () => {
    const wrapper = await mountDialog({ githubConnected: false });
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    expect(wrapper.text()).toContain(
      'Connect your GitHub account in Settings first.',
    );

    const link = wrapper.getComponent(RouterLink);

    expect(link.props('to')).toEqual({ name: routeNames.settings });
    expect(submit.attributes('disabled')).toBeDefined();
    await submit.trigger('click');
    expect(wrapper.emitted('convertToAllowed')).toBeUndefined();
  });

  it('shows the pending status state instead of the Settings link while the check runs', async () => {
    const wrapper = await mountDialog({
      githubConnected: false,
      githubStatusLoading: true,
    });
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    expect(wrapper.text()).toContain('Checking your GitHub connection…');
    expect(
      wrapper
        .find('[data-testid="organization-convert-dialog-settings-link"]')
        .exists(),
    ).toBe(false);
    expect(submit.attributes('disabled')).toBeDefined();
    await submit.trigger('click');
    expect(wrapper.emitted('convertToAllowed')).toBeUndefined();
  });

  it('offers a retry after a failed status read instead of the Settings link', async () => {
    const wrapper = await mountDialog({
      githubConnected: false,
      githubStatusError: 'status check failed',
    });

    expect(
      wrapper
        .find('[data-testid="organization-convert-dialog-github-status-error"]')
        .exists(),
    ).toBe(true);
    expect(
      wrapper
        .get(
          '[data-testid="organization-convert-dialog-github-status-error"] [role="alert"]',
        )
        .text(),
    ).toContain(
      'Could not verify your GitHub connection: status check failed',
    );
    expect(
      wrapper
        .find('[data-testid="organization-convert-dialog-settings-link"]')
        .exists(),
    ).toBe(false);

    await wrapper
      .get('[data-testid="organization-convert-dialog-github-status-retry"]')
      .trigger('click');

    expect(wrapper.emitted('retryGithubStatus')).toHaveLength(1);
  });

  it('emits convertToAllowed for connected admins', async () => {
    const wrapper = await mountDialog();
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    expect(submit.props('label')).toBe('Promote & Install');
    expect(submit.attributes('disabled')).toBeUndefined();
    await submit.trigger('click');

    expect(wrapper.emitted('convertToAllowed')).toHaveLength(1);
  });

  it('renders the in-flight state while promoting runs', async () => {
    const wrapper = await mountDialog({ busy: true });
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    await submit.trigger('click');

    expect(wrapper.emitted('convertToAllowed')).toBeUndefined();
    expect(submit.props('loading')).toBe(true);
  });

  it('emits close from the cancel action', async () => {
    const wrapper = await mountDialog();

    await dialogButton(wrapper, CANCEL_TESTID)!.trigger('click');

    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(wrapper.emitted('convertToAllowed')).toBeUndefined();
  });

  it.each([
    [
      'a denied membership',
      'GitHub organization is not visible to your connected account',
    ],
    [
      'a missing OAuth organization permission',
      'Allow GitHub organization access before promoting this organization',
    ],
    [
      'a missing GitHub connection',
      'Authorize your GitHub account before promoting this organization',
    ],
  ])('surfaces %s inline', async (_label, message) => {
    const wrapper = await mountDialog({ error: message });
    const alert = wrapper.find('[role="alert"]');

    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain('Could not promote this organization.');
    expect(alert.text()).toContain(message);
  });
});
