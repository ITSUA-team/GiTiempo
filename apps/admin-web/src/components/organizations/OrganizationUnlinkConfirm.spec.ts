import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PrimeVue from 'primevue/config';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';
import OrganizationUnlinkConfirm from './OrganizationUnlinkConfirm.vue';

type UnlinkConfirmProps =
  InstanceType<typeof OrganizationUnlinkConfirm>['$props'];

type UnlinkConfirmWrapper = ReturnType<typeof mountClosedDialog>;

const SUBMIT_TESTID = 'organization-unlink-confirm-submit';
const CANCEL_TESTID = 'organization-unlink-confirm-cancel';

function organizationSummary(
  overrides: Partial<OrganizationSummary>,
): OrganizationSummary {
  return {
    activeProjectCount: 3,
    activeTaskCount: 0,
    avatarUrl: null,
    canonicalLogin: 'acme-corp',
    classification: 'allowed',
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

const allowedOrganization = organizationSummary({});

function mountClosedDialog(overrides: Partial<UnlinkConfirmProps> = {}) {
  return mount(OrganizationUnlinkConfirm, {
    props: { isOpen: false, organization: allowedOrganization, ...overrides },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
      stubs: { Teleport: true },
    },
  });
}

async function mountDialog(overrides: Partial<UnlinkConfirmProps> = {}) {
  const wrapper = mountClosedDialog({ isOpen: false, ...overrides });

  // PrimeVue Dialog only mounts its content when visibility transitions to true.
  void wrapper.setProps({ isOpen: true });
  await flushPromises();

  return wrapper;
}

function dialogButton(wrapper: UnlinkConfirmWrapper, testId: string) {
  return wrapper
    .findAllComponents(Button)
    .find((button) => button.attributes('data-testid') === testId);
}

describe('OrganizationUnlinkConfirm', () => {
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

  it('restates the unlink consequence', async () => {
    const wrapper = await mountDialog();

    expect(wrapper.text()).toContain('Unlink organization');
    expect(wrapper.text()).toContain(
      'This will remove Acme Corp from the allowed organizations list. The GitHub App installation and the allow-list policy will be removed, and the organization will become external.',
    );
    expect(wrapper.text()).toContain(
      'Projects keep their current tracking mode. If the organization has no projects with external references, it will be hidden from the list.',
    );
    expect(
      wrapper.find('.p-dialog-footer span[autofocus]').exists(),
    ).toBe(true);
  });

  it('emits unlink from the warning action and close from cancel', async () => {
    const wrapper = await mountDialog();
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    expect(submit.props('severity')).toBe('danger');
    await submit.trigger('click');

    expect(wrapper.emitted('unlink')).toHaveLength(1);
    expect(wrapper.emitted('close')).toBeUndefined();

    const cancel = dialogButton(wrapper, CANCEL_TESTID)!;

    expect(cancel.props('severity')).toBe('secondary');
    expect(cancel.props('variant')).toBe('text');
    await cancel.trigger('click');

    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(wrapper.emitted('unlink')).toHaveLength(1);
  });

  it('renders the in-flight state while unlinking runs', async () => {
    const wrapper = await mountDialog({ busy: true });
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    await submit.trigger('click');

    expect(wrapper.emitted('unlink')).toBeUndefined();
    expect(submit.props('loading')).toBe(true);
    expect(submit.attributes('disabled')).toBeDefined();
  });

  it('surfaces a failed unlink inline', async () => {
    const wrapper = await mountDialog({
      error: 'Only allowed organizations can be unlinked from the allow list',
    });
    const alert = wrapper.find('[role="alert"]');

    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain('Could not unlink this organization.');
    expect(alert.text()).toContain(
      'Only allowed organizations can be unlinked from the allow list',
    );
  });
});
