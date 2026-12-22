// @vitest-environment jsdom

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import DatePicker from 'primevue/datepicker';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent } from 'vue';

import { type TimeEntryResponse } from '@gitiempo/shared';
import { PANEL_FIT_BUTTONBAR_CLASS } from '@gitiempo/web-shared';
import type * as WebShared from '@gitiempo/web-shared';

const fitDatePickerPanelToViewport = vi.hoisted(() => vi.fn());

vi.mock('@gitiempo/web-shared', async importOriginal => ({
  ...await importOriginal<typeof WebShared>(),
  fitDatePickerPanelToViewport,
}));

import ManagedEntryDialog from '@/components/time-entries/ManagedEntryDialog.vue';
import type { AdminTimeEntriesClient } from '@/services/admin-time-entries-client';

enableAutoUnmount(afterEach);

const project = { id: 'alpha', name: 'Alpha', isActive: true };
const member = { id: 'contributor', displayName: 'Active contributor', email: 'active@example.com' };

const startedAtIso = '2026-04-17T10:00:25.000Z';
const endedAtIso = '2026-04-17T11:00:25.000Z';

const entry: TimeEntryResponse = {
  id: 'entry', task: { id: 'task', title: 'Historical task' }, taskId: 'task',
  project, projectId: project.id, workspaceId: 'workspace',
  workspace: { id: 'workspace', name: 'Workspace' },
  userId: member.id, user: { ...member, avatarUrl: null },
  startedAt: startedAtIso, endedAt: endedAtIso,
  durationSeconds: 3600, description: 'Historical description',
  isBillable: false, source: 'manual', invoiceId: null, githubIssue: null,
  createdAt: '2026-04-17T12:00:00.000Z', updatedAt: '2026-04-17T12:00:00.000Z',
};

function createClient(): AdminTimeEntriesClient {
  return {
    tasks: vi.fn().mockResolvedValue({ items: [], isOwnerAssigned: true }),
    members: vi.fn().mockResolvedValue([member]),
  } as unknown as AdminTimeEntriesClient;
}

const dialogStub = defineComponent({
  template: '<section><slot /><slot name="footer" /></section>',
});

function mountEntryDialog() {
  return mount(ManagedEntryDialog, {
    props: {
      busy: false,
      client: createClient(),
      entry,
      error: '',
      choicesRefresh: 0,
      locked: false,
      project,
      projectAccessError: '',
      projects: [project],
      accessUnverified: false,
      visible: true,
    },
    global: {
      plugins: [PrimeVue],
      stubs: { AppDialog: dialogStub, Teleport: true },
    },
  });
}

interface PanelFitPt {
  buttonbar?: { class?: string };
  hour?: unknown;
  minute?: unknown;
  panel?: { class?: string; style?: Record<string, string> };
  second?: unknown;
}

function ptOf(picker: { props: (name: string) => unknown }): PanelFitPt {
  return picker.props('pt') as PanelFitPt;
}

beforeEach(() => {
  // PrimeVue DatePicker calls matchMedia from mounted hooks; jsdom does not
  // implement it.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

describe('ManagedEntryDialog picker panel fit', () => {
  it('caps both picker panels to the viewport and fits each on show', async () => {
    const wrapper = mountEntryDialog();
    await flushPromises();

    const [startPicker, endPicker] = wrapper.findAllComponents(DatePicker);
    expect(startPicker?.props('inputId')).toBe('managed-entry-start');
    expect(endPicker?.props('inputId')).toBe('managed-entry-end');
    expect(startPicker?.props('modelValue')).toEqual(new Date(startedAtIso));
    expect(endPicker?.props('modelValue')).toEqual(new Date(endedAtIso));

    for (const picker of [startPicker, endPicker]) {
      const pt = ptOf(picker!);
      expect(pt.panel?.style).toEqual({ maxHeight: 'calc(100dvh - 2rem)', overflowY: 'auto' });
      expect(pt.panel?.class).toContain('border-divider');
      expect(pt.panel?.class).toContain('bg-surface-primary');
      expect(pt.panel?.class).toContain('rounded-md');
      expect(pt.panel?.class).toContain('shadow-popover');
      expect(pt.buttonbar?.class).toContain('border-divider');
      expect(pt.buttonbar?.class).toContain('border-t pt-3');
      expect(pt.buttonbar?.class).toContain(PANEL_FIT_BUTTONBAR_CLASS);
      expect(typeof pt.hour).toBe('function');
      expect(typeof pt.minute).toBe('function');
      expect(typeof pt.second).toBe('function');
    }

    expect(fitDatePickerPanelToViewport).not.toHaveBeenCalled();
    startPicker!.vm.$emit('show');
    expect(fitDatePickerPanelToViewport).toHaveBeenCalledTimes(1);
    expect(fitDatePickerPanelToViewport).toHaveBeenCalledWith(startPicker!.vm);
    endPicker!.vm.$emit('show');
    expect(fitDatePickerPanelToViewport).toHaveBeenCalledTimes(2);
    expect(fitDatePickerPanelToViewport).toHaveBeenLastCalledWith(endPicker!.vm);
  });
});
