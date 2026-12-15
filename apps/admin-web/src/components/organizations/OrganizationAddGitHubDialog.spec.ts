import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitHubOwner } from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';
import PrimeVue from 'primevue/config';
import Button from 'primevue/button';

import OrganizationAddGitHubDialog from './OrganizationAddGitHubDialog.vue';
import type { GitHubWorkspaceAccessChecklist } from '../settings/github-workspace-access';

type AddGitHubDialogProps =
  InstanceType<typeof OrganizationAddGitHubDialog>['$props'];

type AddGitHubDialogWrapper = ReturnType<typeof mountClosedDialog>;

const SUBMIT_TESTID = 'organization-add-github-submit';
const CANCEL_TESTID = 'organization-add-github-cancel';
const INPUT_TESTID = 'organization-add-github-input';

const AVAILABLE_ORGANIZATIONS: readonly GitHubOwner[] = [
  {
    avatarUrl: null,
    label: 'GiTiempo',
    login: 'gi-tiempo',
    type: 'organization',
    url: 'https://github.com/gi-tiempo',
  },
  {
    avatarUrl: null,
    label: 'Acme Corporation',
    login: 'acme',
    type: 'personal',
    url: null,
  },
];

function createRecoveryChecklist(): GitHubWorkspaceAccessChecklist {
  return {
    organizationLogin: 'gi-tiempo',
    steps: [
      {
        action: {
          ariaLabel: 'Review GitHub organization OAuth access for gi-tiempo',
          href: 'https://github.com/organizations/gi-tiempo/settings/oauth_application_policy',
          kind: 'link',
          label: 'Review GitHub',
          target: '_blank',
        },
        description:
          'Open the organization OAuth policy, then approve pending access.',
        id: 'approve',
        title: 'Approve organization OAuth access',
      },
      {
        action: {
          ariaLabel: 'Retry workspace allow-list check for gi-tiempo',
          kind: 'retry',
          label: 'Retry check',
        },
        description: 'Retry the same organization login.',
        id: 'retry',
        title: 'Retry workspace allow-list check',
      },
    ],
  };
}

const BASE_PROPS: AddGitHubDialogProps = {
  availableOrganizations: AVAILABLE_ORGANIZATIONS,
  availableOrganizationsEmptyMessage: null,
  availableOrganizationsInitialLoading: false,
  availableOrganizationsLoading: false,
  availableOrganizationsRequestError: null,
  busy: false,
  canAdd: true,
  error: '',
  gateMessage: null,
  isOpen: false,
  recoveryChecklist: null,
};

function mountClosedDialog(overrides: Partial<AddGitHubDialogProps> = {}) {
  return mount(OrganizationAddGitHubDialog, {
    props: { ...BASE_PROPS, ...overrides },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
      stubs: { Teleport: true },
    },
  });
}

async function mountDialog(overrides: Partial<AddGitHubDialogProps> = {}) {
  const wrapper = mountClosedDialog({ isOpen: false, ...overrides });

  // PrimeVue Dialog only mounts its content when visibility transitions to true.
  void wrapper.setProps({ isOpen: true });
  await flushPromises();

  return wrapper;
}

function dialogButton(wrapper: AddGitHubDialogWrapper, testId: string) {
  return wrapper
    .findAllComponents(Button)
    .find((button) => button.attributes('data-testid') === testId);
}

describe('OrganizationAddGitHubDialog', () => {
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

  it('renders the gate message and no input when the add gate is closed', async () => {
    const wrapper = await mountDialog({
      canAdd: false,
      gateMessage: 'Connect GitHub before adding an organization.',
    });

    expect(
      wrapper
        .get('[data-testid="organization-add-github-gate"]')
        .text(),
    ).toContain('Connect GitHub before adding an organization.');
    expect(
      wrapper.find(`input[data-testid="${INPUT_TESTID}"]`).exists(),
    ).toBe(false);
  });

  it('renders the autocomplete and Add button when the gate is open', async () => {
    const wrapper = await mountDialog();

    const input = wrapper.find(`input[data-testid="${INPUT_TESTID}"]`);

    expect(input.exists()).toBe(true);
    expect(wrapper.text()).toContain('GitHub organization');
    expect(wrapper.text()).toContain(
      'Select a suggested organization or enter a GitHub organization login.',
    );
    expect(
      dialogButton(wrapper, SUBMIT_TESTID)!.attributes('disabled'),
    ).toBeDefined();

    await input.setValue('acme');

    expect(
      dialogButton(wrapper, SUBMIT_TESTID)!.attributes('disabled'),
    ).toBeUndefined();
  });

  it('emits the trimmed login when the add action is submitted', async () => {
    const wrapper = await mountDialog();

    await wrapper
      .find(`input[data-testid="${INPUT_TESTID}"]`)
      .setValue('  Acme Corp  ');
    await dialogButton(wrapper, SUBMIT_TESTID)!.trigger('click');

    expect(wrapper.emitted('add')).toEqual([['Acme Corp']]);
    expect(wrapper.emitted('close')).toBeUndefined();
  });

  it('surfaces the add-attempt error inline with the dialog error title', async () => {
    const wrapper = await mountDialog({
      error: 'GitHub rejected this organization login.',
    });
    const alert = wrapper.find('[role="alert"]');

    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain('Could not add this organization.');
    expect(alert.text()).toContain('GitHub rejected this organization login.');
  });

  it('renders the recovery checklist with link and retry actions', async () => {
    const wrapper = await mountDialog({
      error: 'GitHub organization access is blocked.',
      recoveryChecklist: createRecoveryChecklist(),
    });

    expect(wrapper.text()).toContain('GitHub organization access');
    expect(wrapper.text()).toContain('Approve organization OAuth access');
    expect(
      wrapper
        .get('[data-testid="organization-add-github-recovery-link-approve"]')
        .attributes('href'),
    ).toBe(
      'https://github.com/organizations/gi-tiempo/settings/oauth_application_policy',
    );
    expect(
      dialogButton(
        wrapper,
        'organization-add-github-recovery-retry',
      )!.attributes('disabled'),
    ).toBeUndefined();
  });

  it('emits update:login with the edited login so the parent can sync its retry target', async () => {
    const wrapper = await mountDialog();

    await wrapper
      .find(`input[data-testid="${INPUT_TESTID}"]`)
      .setValue('acme');

    expect(wrapper.emitted('update:login')?.at(-1)).toEqual(['acme']);
  });

  it('emits retry with the failed login from the checklist while the input is untouched', async () => {
    const wrapper = await mountDialog({
      recoveryChecklist: createRecoveryChecklist(),
    });

    await dialogButton(
      wrapper,
      'organization-add-github-recovery-retry',
    )!.trigger('click');

    expect(wrapper.emitted('retry')).toEqual([['gi-tiempo']]);
  });

  it('retries with the re-selected login when it matches the failed organization', async () => {
    const wrapper = await mountDialog({
      recoveryChecklist: createRecoveryChecklist(),
    });

    await wrapper
      .find(`input[data-testid="${INPUT_TESTID}"]`)
      .setValue('gi-tiempo');

    expect(
      wrapper
        .find('[data-testid="organization-add-github-recovery-retry"]')
        .exists(),
    ).toBe(true);

    await dialogButton(
      wrapper,
      'organization-add-github-recovery-retry',
    )!.trigger('click');

    expect(wrapper.emitted('retry')).toEqual([['gi-tiempo']]);
    expect(wrapper.emitted('update:login')?.at(-1)).toEqual(['gi-tiempo']);
  });

  it('keeps the recovery checklist when the re-selected login matches ignoring casing', async () => {
    const wrapper = await mountDialog({
      recoveryChecklist: createRecoveryChecklist(),
    });

    await wrapper
      .find(`input[data-testid="${INPUT_TESTID}"]`)
      .setValue('Gi-Tiempo');

    expect(
      wrapper
        .find('[data-testid="organization-add-github-recovery-retry"]')
        .exists(),
    ).toBe(true);
  });

  it('hides the recovery checklist when the input targets a different organization', async () => {
    const wrapper = await mountDialog({
      recoveryChecklist: createRecoveryChecklist(),
    });

    await wrapper
      .find(`input[data-testid="${INPUT_TESTID}"]`)
      .setValue('acme');

    expect(
      wrapper
        .find('[data-testid="organization-add-github-recovery-retry"]')
        .exists(),
    ).toBe(false);
    expect(wrapper.text()).not.toContain('GitHub organization access');
  });

  it('emits close from the cancel action', async () => {
    const wrapper = await mountDialog();

    await dialogButton(wrapper, CANCEL_TESTID)!.trigger('click');

    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(wrapper.emitted('add')).toBeUndefined();
  });

  it('shows the available-organizations error with retry and keeps manual input', async () => {
    const wrapper = await mountDialog({
      availableOrganizationsRequestError: 'GitHub organizations unavailable',
    });

    expect(
      wrapper
        .get('[data-testid="organization-add-github-available-organizations-error"]')
        .text(),
    ).toContain('GitHub organizations unavailable');
    expect(
      wrapper.find(`input[data-testid="${INPUT_TESTID}"]`).exists(),
    ).toBe(true);

    await wrapper
      .find(`input[data-testid="${INPUT_TESTID}"]`)
      .setValue('acme');

    expect(
      dialogButton(wrapper, SUBMIT_TESTID)!.attributes('disabled'),
    ).toBeUndefined();

    const retryButton = wrapper
      .findAllComponents(Button)
      .find((button) => button.props('label') === 'Try again');

    await retryButton!.trigger('click');

    expect(wrapper.emitted('retryAvailable')).toHaveLength(1);
  });
});
