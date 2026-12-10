import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PrimeVue from 'primevue/config';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';
import OrganizationArchiveConfirm from './OrganizationArchiveConfirm.vue';

type ArchiveConfirmProps =
  InstanceType<typeof OrganizationArchiveConfirm>['$props'];

type ArchiveConfirmWrapper = ReturnType<typeof mountClosedDialog>;

const SUBMIT_TESTID = 'organization-archive-confirm-submit';
const CANCEL_TESTID = 'organization-archive-confirm-cancel';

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

const organization = organizationSummary({});

function mountClosedDialog(overrides: Partial<ArchiveConfirmProps> = {}) {
  return mount(OrganizationArchiveConfirm, {
    props: { isOpen: false, organization, ...overrides },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
      stubs: { Teleport: true },
    },
  });
}

async function mountDialog(overrides: Partial<ArchiveConfirmProps> = {}) {
  const wrapper = mountClosedDialog({ isOpen: false, ...overrides });

  // PrimeVue Dialog only mounts its content when visibility transitions to true.
  void wrapper.setProps({ isOpen: true });
  await flushPromises();

  return wrapper;
}

function dialogButton(wrapper: ArchiveConfirmWrapper, testId: string) {
  return wrapper
    .findAllComponents(Button)
    .find((button) => button.attributes('data-testid') === testId);
}

describe('OrganizationArchiveConfirm', () => {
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

  it('restates the cascade warning and the active project count fallback', async () => {
    const wrapper = await mountDialog();

    expect(wrapper.text()).toContain(
      'This will archive Acme Corp and all its projects, tasks, and time entries. Running timers will be stopped.',
    );
    expect(wrapper.text()).toContain('3 projects');
    expect(wrapper.text()).not.toContain('4 projects');
  });

  it('shows the caller-supplied impacted counts when available', async () => {
    const wrapper = await mountDialog({
      impact: { projects: 5, tasks: 11, timeEntries: 42 },
    });

    expect(wrapper.text()).toContain('5 projects, 11 tasks, 42 time entries');
    expect(wrapper.text()).not.toContain('4 projects');
  });

  it('hides zero task and time-entry tallies but keeps the project count', async () => {
    const wrapper = await mountDialog({
      impact: { projects: 2, tasks: 0, timeEntries: 0 },
    });

    expect(wrapper.text()).toContain('2 projects');
    expect(wrapper.text()).not.toContain('0 tasks');
    expect(wrapper.text()).not.toContain('0 time entries');
  });

  it('emits archive from the destructive action and close from cancel', async () => {
    const wrapper = await mountDialog();
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    expect(submit.props('severity')).toBe('danger');
    await submit.trigger('click');

    expect(wrapper.emitted('archive')).toHaveLength(1);
    expect(wrapper.emitted('close')).toBeUndefined();

    await dialogButton(wrapper, CANCEL_TESTID)!.trigger('click');

    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(wrapper.emitted('archive')).toHaveLength(1);
  });

  it('keeps Cancel secondary and text-styled', async () => {
    const wrapper = await mountDialog();
    const cancel = dialogButton(wrapper, CANCEL_TESTID)!;

    expect(cancel.props('severity')).toBe('secondary');
    expect(cancel.props('variant')).toBe('text');
  });

  it('renders the in-flight state while archiving runs', async () => {
    const wrapper = await mountDialog({ busy: true });
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    await submit.trigger('click');

    expect(wrapper.emitted('archive')).toBeUndefined();
    expect(submit.props('loading')).toBe(true);
    expect(submit.attributes('disabled')).toBeDefined();
    expect(
      dialogButton(wrapper, CANCEL_TESTID)!.attributes('disabled'),
    ).toBeDefined();
  });

  it('surfaces a failed archive inline', async () => {
    const wrapper = await mountDialog({
      error: 'Organization not found',
    });
    const alert = wrapper.find('[role="alert"]');

    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain('Could not archive this organization.');
    expect(alert.text()).toContain('Organization not found');
  });
});
