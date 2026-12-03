import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PrimeVue from 'primevue/config';
import Button from 'primevue/button';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import OrganizationCreateDialog from './OrganizationCreateDialog.vue';

type CreateDialogProps =
  InstanceType<typeof OrganizationCreateDialog>['$props'];

type CreateDialogWrapper = ReturnType<typeof mountClosedDialog>;

const SUBMIT_TESTID = 'organization-create-dialog-submit';
const CANCEL_TESTID = 'organization-create-dialog-cancel';

function mountClosedDialog(overrides: Partial<CreateDialogProps> = {}) {
  return mount(OrganizationCreateDialog, {
    props: { isOpen: false, ...overrides },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
      stubs: { Teleport: true },
    },
  });
}

async function mountDialog(overrides: Partial<CreateDialogProps> = {}) {
  const wrapper = mountClosedDialog({ isOpen: false, ...overrides });

  // PrimeVue Dialog only mounts its content when visibility transitions to true.
  void wrapper.setProps({ isOpen: true });
  await flushPromises();

  return wrapper;
}

function dialogButton(wrapper: CreateDialogWrapper, testId: string) {
  return wrapper
    .findAllComponents(Button)
    .find((button) => button.attributes('data-testid') === testId);
}

describe('OrganizationCreateDialog', () => {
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

  it('renders the manual-organization create form only while open', () => {
    const closed = mountClosedDialog({ isOpen: false });

    expect(closed.text()).not.toContain('Display name');
    closed.unmount();
  });

  it('renders the create form content once opened', async () => {
    const wrapper = await mountDialog();

    expect(wrapper.text()).toContain('Create organization');
    expect(wrapper.text()).toContain('Display name');
    expect(wrapper.text()).toContain(
      'Manual organizations need no GitHub connection',
    );
  });

  it('keeps Create disabled while the name is empty and emits the trimmed payload', async () => {
    const wrapper = await mountDialog();
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    expect(submit.attributes('disabled')).toBeDefined();

    await wrapper.find('input').setValue('  Acme Corp  ');
    const unblockedSubmit = dialogButton(wrapper, SUBMIT_TESTID)!;

    expect(unblockedSubmit.attributes('disabled')).toBeUndefined();
    await unblockedSubmit.trigger('click');

    expect(wrapper.emitted('create')).toEqual([[{ displayName: 'Acme Corp' }]]);
    expect(wrapper.emitted('close')).toBeUndefined();
  });

  it('blocks a display name longer than 100 characters with an inline explanation', async () => {
    const wrapper = await mountDialog();
    await wrapper.find('input').setValue('a'.repeat(101));
    await dialogButton(wrapper, SUBMIT_TESTID)!.trigger('click');

    expect(wrapper.emitted('create')).toBeUndefined();
    expect(wrapper.find('input').attributes('aria-invalid')).toBe('true');
    expect(wrapper.text()).toContain(
      'Organization name must be at most 100 characters.',
    );
  });

  it('accepts a form submit from the field', async () => {
    const wrapper = await mountDialog();

    await wrapper.find('input').setValue('Acme Corp');
    await wrapper.find('form').trigger('submit');

    expect(wrapper.emitted('create')).toEqual([[{ displayName: 'Acme Corp' }]]);
  });

  it('emits close from the cancel action', async () => {
    const wrapper = await mountDialog();
    const cancel = dialogButton(wrapper, CANCEL_TESTID)!;

    await cancel.trigger('click');

    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(wrapper.emitted('create')).toBeUndefined();
  });

  it('keeps primary and cancel actions inert while the mutation runs', async () => {
    const wrapper = await mountDialog({ busy: true });
    const submit = dialogButton(wrapper, SUBMIT_TESTID)!;

    await submit.trigger('click');

    expect(wrapper.emitted('create')).toBeUndefined();
    expect(submit.props('loading')).toBe(true);
    expect(submit.attributes('disabled')).toBeDefined();
    expect(
      dialogButton(wrapper, CANCEL_TESTID)!.attributes('disabled'),
    ).toBeDefined();
  });

  it('surfaces the duplicate-name 409 message inline', async () => {
    const wrapper = await mountDialog({
      error:
        'An organization named "Acme Corp" already exists in this workspace.',
    });
    const alert = wrapper.find('[role="alert"]');

    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain('Could not create this organization.');
    expect(alert.text()).toContain(
      'An organization named "Acme Corp" already exists in this workspace.',
    );
  });
});
