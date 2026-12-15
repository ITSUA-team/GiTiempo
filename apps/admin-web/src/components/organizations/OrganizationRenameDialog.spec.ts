import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PrimeVue from 'primevue/config';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';
import OrganizationRenameDialog from './OrganizationRenameDialog.vue';

type RenameDialogProps =
  InstanceType<typeof OrganizationRenameDialog>['$props'];

type RenameDialogWrapper = ReturnType<typeof mountClosedDialog>;

const SAVE_TESTID = 'organization-rename-dialog-save';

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

const githubOrganization = organizationSummary({});
const manualOrganization = organizationSummary({
  canonicalLogin: null,
  classification: 'manual',
  displayName: 'Manual QA',
});

function mountClosedDialog(overrides: Partial<RenameDialogProps> = {}) {
  return mount(OrganizationRenameDialog, {
    props: { isOpen: false, organization: githubOrganization, ...overrides },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
      stubs: { Teleport: true },
    },
  });
}

async function mountDialog(overrides: Partial<RenameDialogProps> = {}) {
  const wrapper = mountClosedDialog({ isOpen: false, ...overrides });

  // PrimeVue Dialog only mounts its content when visibility transitions to true.
  void wrapper.setProps({ isOpen: true });
  await flushPromises();

  return wrapper;
}

function dialogButton(wrapper: RenameDialogWrapper, testId: string) {
  return wrapper
    .findAllComponents(Button)
    .find((button) => button.attributes('data-testid') === testId);
}

describe('OrganizationRenameDialog', () => {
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

  it('pre-fills the current display name and keeps Save disabled while unchanged', async () => {
    const wrapper = await mountDialog();
    const input = wrapper.find('input');

    expect((input.element as HTMLInputElement).value).toBe('Acme Corp');
    expect(wrapper.text()).toContain(
      'This changes the display name only. The GitHub login stays acme-corp.',
    );

    const save = dialogButton(wrapper, SAVE_TESTID)!;

    expect(save.attributes('disabled')).toBeDefined();
    await save.trigger('click');
    expect(wrapper.emitted('rename')).toBeUndefined();
  });

  it('hides the GitHub-login helper for manual organizations', async () => {
    const wrapper = await mountDialog({ organization: manualOrganization });

    expect(wrapper.find('input').element.value).toBe('Manual QA');
    expect(wrapper.text()).not.toContain('The GitHub login stays');
  });

  it('emits rename with a trimmed display name', async () => {
    const wrapper = await mountDialog();

    await wrapper.find('input').setValue('  Acme Corporation  ');
    await dialogButton(wrapper, SAVE_TESTID)!.trigger('click');

    expect(wrapper.emitted('rename')).toEqual([
      [{ displayName: 'Acme Corporation' }],
    ]);
    expect(wrapper.emitted('close')).toBeUndefined();
  });

  it('blocks too-long display names before emitting', async () => {
    const wrapper = await mountDialog();

    await wrapper.find('input').setValue('a'.repeat(101));
    await dialogButton(wrapper, SAVE_TESTID)!.trigger('click');

    expect(wrapper.emitted('rename')).toBeUndefined();
    expect(wrapper.find('input').attributes('aria-invalid')).toBe('true');
    expect(wrapper.text()).toContain(
      'Organization name must be at most 100 characters.',
    );
  });

  it('keeps Save disabled when the name is cleared', async () => {
    const wrapper = await mountDialog();

    await wrapper.find('input').setValue('   ');

    expect(
      dialogButton(wrapper, SAVE_TESTID)!.attributes('disabled'),
    ).toBeDefined();
    expect(wrapper.emitted('rename')).toBeUndefined();
  });

  it('omits the footer Cancel button and closes via the built-in control', async () => {
    const wrapper = await mountDialog();

    expect(
      dialogButton(wrapper, 'organization-rename-dialog-cancel'),
    ).toBeUndefined();
    expect(wrapper.emitted('close')).toBeUndefined();

    await wrapper.find('.p-dialog-close-button').trigger('click');

    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(wrapper.emitted('rename')).toBeUndefined();
  });

  it('surfaces the 404 failure inline', async () => {
    const wrapper = await mountDialog({
      error: 'Organization not found',
    });
    const alert = wrapper.find('[role="alert"]');

    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain('Could not rename this organization.');
    expect(alert.text()).toContain('Organization not found');
  });

  it('surfaces the 403 failure inline', async () => {
    const wrapper = await mountDialog({
      error: 'You are not allowed to rename organizations',
    });
    const alert = wrapper.find('[role="alert"]');

    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain(
      'You are not allowed to rename organizations',
    );
  });
});
