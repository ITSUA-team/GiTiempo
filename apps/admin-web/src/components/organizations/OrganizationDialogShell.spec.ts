import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PrimeVue from 'primevue/config';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import OrganizationDialogShell from './OrganizationDialogShell.vue';

type ShellProps = InstanceType<typeof OrganizationDialogShell>['$props'];

function mountClosedShell(overrides: Partial<ShellProps> = {}) {
  return mount(OrganizationDialogShell, {
    props: {
      errorTitle: 'Could not process this request.',
      header: 'Stub dialog',
      isOpen: false,
      ...overrides,
    },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
      stubs: { Teleport: true, transition: false },
    },
    slots: {
      default: { template: `<div data-testid="shell-body">Body content</div>` },
      'footer-actions': {
        template: `<button data-testid="shell-footer-action">Confirm</button>`,
      },
    },
  });
}

describe('OrganizationDialogShell', () => {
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

  it('renders the header, body, and footer actions once opened', async () => {
    const wrapper = mountClosedShell({ isOpen: false });
    expect(wrapper.find('[data-testid="shell-body"]').exists()).toBe(false);

    void wrapper.setProps({ isOpen: true });
    await flushPromises();

    expect(wrapper.text()).toContain('Stub dialog');
    expect(wrapper.text()).toContain('Body content');
    expect(
      wrapper.find('[data-testid="shell-footer-action"]').exists(),
    ).toBe(true);
  });

  it('renders the pre-mapped mutation error inline', async () => {
    const wrapper = mountClosedShell({
      isOpen: true,
      error: 'Workspace plan does not allow this action.',
    });
    await flushPromises();
    const alert = wrapper.find('[role="alert"]');

    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain('Could not process this request.');
    expect(alert.text()).toContain(
      'Workspace plan does not allow this action.',
    );
  });

  it('emits update:isOpen(false) from the dialog close control', async () => {
    const wrapper = mountClosedShell({ isOpen: true });
    await flushPromises();

    await wrapper.get('.p-dialog-close-button').trigger('click');

    expect(wrapper.emitted('update:isOpen')).toEqual([[false]]);
    wrapper.unmount();
  });

  it('drops the close control while a mutation is in flight', async () => {
    const wrapper = mountClosedShell({ isOpen: true, busy: true });
    await flushPromises();

    expect(wrapper.find('.p-dialog-close-button').exists()).toBe(false);
    wrapper.unmount();
  });

  it('focuses the first footer action when the dialog opens', async () => {
    const wrapper = mount(OrganizationDialogShell, {
      props: {
        errorTitle: 'Could not process this request.',
        header: 'Stub dialog',
        isOpen: false,
        destructiveConfirmation: true,
      },
      attachTo: document.body,
      global: {
        plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
        stubs: { Teleport: true, transition: false },
      },
      slots: {
        default: { template: `<div data-testid="shell-body">Body content</div>` },
        'footer-actions': {
          template: `<button data-testid="shell-footer-action">Confirm</button>`,
        },
      },
    });

    try {
      // PrimeVue Dialog only mounts its content when visibility transitions to
      // true, and its initial-focus logic runs on the enter transition.
      void wrapper.setProps({ isOpen: true });
      await flushPromises();

      expect(
        wrapper.find('.p-dialog-footer span[autofocus]').exists(),
      ).toBe(true);

      await vi.waitFor(() => {
        expect(document.activeElement).toBe(
          wrapper.get('[data-testid="shell-footer-action"]').element,
        );
      });
    } finally {
      wrapper.unmount();
    }
  });

  it('omits the footer focus proxy for non-destructive form dialogs', async () => {
    const wrapper = mount(OrganizationDialogShell, {
      props: {
        errorTitle: 'Could not process this request.',
        header: 'Stub dialog',
        isOpen: false,
      },
      attachTo: document.body,
      global: {
        plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
        stubs: { Teleport: true, transition: false },
      },
      slots: {
        default: { template: `<div data-testid="shell-body">Body content</div>` },
        'footer-actions': {
          template: `<button data-testid="shell-footer-action">Confirm</button>`,
        },
      },
    });

    try {
      void wrapper.setProps({ isOpen: true });
      await flushPromises();

      expect(
        wrapper.find('.p-dialog-footer span[autofocus]').exists(),
      ).toBe(false);

      await vi.waitFor(() => {
        expect(
          document.activeElement?.getAttribute(
            'data-gitiempo-dialog-initial-focus',
          ),
        ).toBe('true');
        expect(document.activeElement).not.toBe(
          wrapper.get('[data-testid="shell-footer-action"]').element,
        );
      });
    } finally {
      wrapper.unmount();
    }
  });

  it('keeps the footer proxy as the initial-focus target when no footer action exists', async () => {
    const wrapper = mount(OrganizationDialogShell, {
      props: {
        errorTitle: 'Could not process this request.',
        header: 'Stub dialog',
        isOpen: false,
        destructiveConfirmation: true,
      },
      attachTo: document.body,
      global: {
        plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
        stubs: { Teleport: true, transition: false },
      },
    });

    try {
      void wrapper.setProps({ isOpen: true });
      await flushPromises();

      await vi.waitFor(() => {
        expect(document.activeElement?.closest('.p-dialog-footer')).not.toBeNull();
      });
    } finally {
      wrapper.unmount();
    }
  });
});
