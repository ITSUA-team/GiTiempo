import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PrimeVue from 'primevue/config';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';
import OrganizationDeleteConfirm from './OrganizationDeleteConfirm.vue';

type DeleteConfirmProps =
  InstanceType<typeof OrganizationDeleteConfirm>['$props'];

type DeleteConfirmWrapper = ReturnType<typeof mountClosedDialog>;

const SUBMIT_TESTID = 'organization-delete-confirm-submit';
const CANCEL_TESTID = 'organization-delete-confirm-cancel';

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

const activeExternalOrganization = organizationSummary({});
const archivedExternalOrganization = organizationSummary({
  isArchived: true,
});
const archivedAllowedOrganization = organizationSummary({
  classification: 'allowed',
  isArchived: true,
});

function mountClosedDialog(overrides: Partial<DeleteConfirmProps> = {}) {
  return mount(OrganizationDeleteConfirm, {
    props: {
      isOpen: false,
      organization: archivedExternalOrganization,
      ...overrides,
    },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
      stubs: { Teleport: true },
    },
  });
}

async function mountDialog(overrides: Partial<DeleteConfirmProps> = {}) {
  const wrapper = mountClosedDialog({ isOpen: false, ...overrides });

  // PrimeVue Dialog only mounts its content when visibility transitions to true.
  void wrapper.setProps({ isOpen: true });
  await flushPromises();

  return wrapper;
}

function dialogButton(wrapper: DeleteConfirmWrapper, testId: string) {
  return wrapper
    .findAllComponents(Button)
    .find((button) => button.attributes('data-testid') === testId);
}

describe('OrganizationDeleteConfirm', () => {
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

  it('restates the permanent data loss warning', async () => {
    const wrapper = await mountDialog();

    expect(wrapper.text()).toContain(
      'This will permanently delete Acme Corp and all its projects, tasks, and time entries. This action cannot be undone.',
    );
    expect(wrapper.text()).toContain('Delete organization permanently');
  });

  it.each([3, 0])('requires archiving first for organizations with projects (%s active)', async (activeProjectCount) => {
    const wrapper = await mountDialog({
      organization: { ...activeExternalOrganization, activeProjectCount },
    });
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    expect(wrapper.text()).toContain(
      'Archive this organization first before deleting.',
    );
    expect(submit.props('disabled')).toBeUndefined();
    expect(submit.attributes('disabled')).toBeDefined();
    await submit.trigger('click');
    expect(wrapper.emitted('delete')).toBeUndefined();
  });

  it('allows active empty organizations to be deleted directly', async () => {
    const wrapper = await mountDialog({
      organization: { ...activeExternalOrganization, projectCount: 0, activeProjectCount: 0 },
    });
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    expect(wrapper.text()).not.toContain('Archive this organization first before deleting.');
    expect(wrapper.text()).toContain('This action cannot be undone.');
    expect(submit.attributes('disabled')).toBeUndefined();
    await submit.trigger('click');
    expect(wrapper.emitted('delete')).toHaveLength(1);
    await dialogButton(wrapper, CANCEL_TESTID)!.trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  it.each([false, true])('blocks stale eligibility until the fresh read succeeds (archived=%s)', async (isArchived) => {
    const wrapper = await mountDialog({
      awaitingRead: true,
      organization: { ...activeExternalOrganization, projectCount: 0, activeProjectCount: 0, isArchived },
    });
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;
    expect(submit.attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('Refresh the organization before deleting.');
    await submit.trigger('click');
    expect(wrapper.emitted('delete')).toBeUndefined();
    await wrapper.setProps({ awaitingRead: false });
    expect(submit.attributes('disabled')).toBeUndefined();
    await submit.trigger('click');
    expect(wrapper.emitted('delete')).toHaveLength(1);
    wrapper.unmount();
  });

  it('emits delete for archived organizations', async () => {
    const wrapper = await mountDialog();
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    expect(submit.props('severity')).toBe('danger');
    expect(submit.attributes('disabled')).toBeUndefined();
    await submit.trigger('click');

    expect(wrapper.emitted('delete')).toHaveLength(1);
    expect(wrapper.emitted('close')).toBeUndefined();

    await dialogButton(wrapper, CANCEL_TESTID)!.trigger('click');

    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('adds the OAuth and policy impact copy for allowed organizations only', async () => {
    const allowed = await mountDialog({
      organization: archivedAllowedOrganization,
    });

    expect(allowed.text()).toContain('This will also remove the GitHub App installation and allowed-organization policy.');
    allowed.unmount();

    const external = await mountDialog();

    expect(external.text()).not.toContain('allowed-organization policy');
  });

  it('shows the invoice-guard copy when the 409 is mapped by the parent', async () => {
    const wrapper = await mountDialog({
      error:
        'Time entries are linked to invoices. Remove invoice links before deleting.',
    });
    const alert = wrapper.find('[role="alert"]');

    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain('Could not delete this organization.');
    expect(alert.text()).toContain(
      'Time entries are linked to invoices. Remove invoice links before deleting.',
    );
  });

  it('renders the in-flight state while deleting runs', async () => {
    const wrapper = await mountDialog({ busy: true });
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    await submit.trigger('click');

    expect(wrapper.emitted('delete')).toBeUndefined();
    expect(submit.props('loading')).toBe(true);
  });

  it('surfaces a failed archive-first guard error inline', async () => {
    const wrapper = await mountDialog({
      organization: activeExternalOrganization,
      error: 'The organization must be archived before it can be deleted',
    });
    const alert = wrapper.find('[role="alert"]');

    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain(
      'The organization must be archived before it can be deleted',
    );
  });
});
