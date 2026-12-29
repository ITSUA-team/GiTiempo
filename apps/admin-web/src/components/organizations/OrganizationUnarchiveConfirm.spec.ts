import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PrimeVue from 'primevue/config';
import type { OrganizationSummary } from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import OrganizationUnarchiveConfirm from './OrganizationUnarchiveConfirm.vue';

const organization: OrganizationSummary = {
  activeProjectCount: 0,
  activeTaskCount: 0,
  avatarUrl: null,
  canonicalLogin: null,
  classification: 'manual',
  createdAt: '2026-05-01T10:00:00.000Z',
  displayName: 'Acme Corp',
  id: '22222222-2222-4222-8222-222222222222',
  inactiveTaskCount: 3,
  isArchived: true,
  projectCount: 2,
  runningTimeEntryCount: 0,
  updatedAt: '2026-05-01T10:00:00.000Z',
};

const submit = '[data-testid="organization-unarchive-confirm-submit"]';
const cancel = '[data-testid="organization-unarchive-confirm-cancel"]';

async function mountDialog(overrides: Partial<InstanceType<typeof OrganizationUnarchiveConfirm>['$props']> = {}) {
  const wrapper = mount(OrganizationUnarchiveConfirm, {
    props: { isOpen: false, organization, ...overrides },
    attachTo: document.body,
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
      stubs: { Teleport: true, transition: false },
    },
  });
  void wrapper.setProps({ isOpen: true });
  await flushPromises();
  return wrapper;
}

describe('OrganizationUnarchiveConfirm', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
  });

  it.each([
    [2, 3],
    [0, 0],
    [2, 0],
  ])('shows accurate impact %s projects and %s tasks, including zero', async (projects, tasks) => {
    const wrapper = await mountDialog({
      organization: { ...organization, projectCount: projects, inactiveTaskCount: tasks },
    });
    expect(wrapper.text()).toContain('Unarchive organization');
    expect(wrapper.text()).toContain('activate Acme Corp');
    expect(wrapper.text()).toContain('including those archived separately');
    expect(wrapper.text()).toContain('Stopped timers will stay stopped.');
    expect(wrapper.text()).toContain(`${projects} projects, ${tasks} tasks`);
    expect(wrapper.get(submit).attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('explains when a pending confirmation target becomes active in a fresh read', async () => {
    const wrapper = await mountDialog();
    try {
      await wrapper.setProps({ organization: { ...organization, isArchived: false, activeProjectCount: 2, inactiveTaskCount: 0 } });
      expect(wrapper.text()).toContain('Acme Corp is already active.');
      expect(wrapper.text()).not.toContain('This will activate');
      expect(wrapper.get(submit).attributes('disabled')).toBeDefined();
      expect(wrapper.get(cancel).text()).toBe('Close');
      await wrapper.get(submit).trigger('click');
      expect(wrapper.emitted('unarchive')).toBeUndefined();
      await wrapper.get(cancel).trigger('click');
      expect(wrapper.emitted('close')).toHaveLength(1);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([
    null,
    { ...organization, inactiveTaskCount: undefined },
  ])('explains unavailable restoration details and prevents submission (%s)', async (target) => {
    const wrapper = await mountDialog();
    try {
      await wrapper.setProps({ organization: target });
      expect(wrapper.text()).toContain('Organization restoration details are unavailable.');
      expect(wrapper.text()).not.toContain('This will activate');
      expect(wrapper.get(submit).attributes('disabled')).toBeDefined();
      expect(wrapper.get(cancel).text()).toBe('Close');
      await wrapper.get(submit).trigger('click');
      expect(wrapper.emitted('unarchive')).toBeUndefined();
      await wrapper.get(cancel).trigger('click');
      expect(wrapper.emitted('close')).toHaveLength(1);
    } finally {
      wrapper.unmount();
    }
  });

  it('focuses Cancel initially and cancels without submission via button or Escape', async () => {
    const wrapper = await mountDialog();
    try {
      await vi.waitFor(() => expect(document.activeElement).toBe(wrapper.get(cancel).element));
      await wrapper.get(cancel).trigger('click');
      expect(wrapper.emitted('close')).toHaveLength(1);
      expect(wrapper.emitted('unarchive')).toBeUndefined();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      await flushPromises();
      expect(wrapper.emitted('close')).toHaveLength(2);
      expect(wrapper.emitted('unarchive')).toBeUndefined();
    } finally {
      wrapper.unmount();
    }
  });

  it('prevents duplicate submissions while busy, protects legacy summaries, and exposes retryable errors', async () => {
    const wrapper = await mountDialog();
    await wrapper.get(submit).trigger('click');
    expect(wrapper.emitted('unarchive')).toHaveLength(1);
    await wrapper.setProps({ busy: true });
    await wrapper.get(submit).trigger('click');
    expect(wrapper.emitted('unarchive')).toHaveLength(1);
    expect(wrapper.get(cancel).attributes('disabled')).toBeDefined();
    await wrapper.setProps({ busy: false, error: 'Retry restoration.' });
    expect(wrapper.get('[role="alert"]').text()).toContain('Retry restoration.');
    await wrapper.get(submit).trigger('click');
    expect(wrapper.emitted('unarchive')).toHaveLength(2);
    await wrapper.setProps({ organization: { ...organization, inactiveTaskCount: undefined } });
    expect(wrapper.get(submit).attributes('disabled')).toBeDefined();
    await wrapper.get(submit).trigger('click');
    expect(wrapper.emitted('unarchive')).toHaveLength(2);
    wrapper.unmount();
  });
});
