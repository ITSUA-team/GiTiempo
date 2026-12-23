// @vitest-environment jsdom

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import DatePicker from 'primevue/datepicker';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, type ComponentPublicInstance, type Ref } from 'vue';

import { type TimeEntryResponse } from '@gitiempo/shared';
import { giTiempoDatePickerPt } from '@gitiempo/web-config/theme';
import { TIME_SPINNER_TOUCH_TARGET_CLASS, PANEL_FIT_BUTTONBAR_CLASS, PANEL_OVERFLOW_STYLE } from '@gitiempo/web-shared';
import type * as WebShared from '@gitiempo/web-shared';

// The dialogs wire the panel fit through the useDatePickerPanelFit
// composable, so the composable itself is mocked with a contract-mirroring
// shim: the returned pt keeps the real merged panel/buttonbar sections, and
// the show/hide handlers feed the picker instance the dialog's ref holds.
const panelFitShow = vi.hoisted(() => vi.fn());
const panelFitHide = vi.hoisted(() => vi.fn());

vi.mock('@gitiempo/web-shared', async importOriginal => {
  const actual = await importOriginal<typeof WebShared>();
  return {
    ...actual,
    useDatePickerPanelFit: vi.fn(
      (
        datePickerRef: Ref<ComponentPublicInstance | null>,
        datePickerPt: { panel: { class: string }; buttonbar: { class: string } },
      ) => ({
        panelFitPt: actual.datePickerPanelFitPt(datePickerPt),
        handleShow: () => panelFitShow(datePickerRef.value),
        handleHide: () => panelFitHide(datePickerRef.value),
      }),
    ),
  };
});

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
  pcDecrementButton?: { root?: { class?: string } };
  pcIncrementButton?: { root?: { class?: string } };
  pcInputText?: { root?: Record<string, unknown> };
  second?: unknown;
}

function ptOf(picker: { props: (name: string) => unknown }): PanelFitPt {
  return picker.props('pt') as PanelFitPt;
}

// PrimeVue's overlay visibility lives on internal component state; the test
// sets it directly and gets a reader back for the close-path assertions.
function openPickerOverlay(picker: { vm: unknown }): () => boolean {
  const vm = picker.vm as unknown as { overlayVisible: boolean };
  vm.overlayVisible = true;
  return () => vm.overlayVisible;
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
      expect(pt.panel?.style).toEqual(PANEL_OVERFLOW_STYLE);
      expect(pt.panel?.class).toContain(giTiempoDatePickerPt.panel.class);
      expect(pt.buttonbar?.class).toContain(giTiempoDatePickerPt.buttonbar.class);
      expect(pt.buttonbar?.class).toContain(PANEL_FIT_BUTTONBAR_CLASS);
      expect(pt.pcInputText?.root?.['aria-required']).toBe(true);
      expect(pt.pcIncrementButton?.root?.class).toContain(TIME_SPINNER_TOUCH_TARGET_CLASS);
      expect(pt.pcDecrementButton?.root?.class).toContain(TIME_SPINNER_TOUCH_TARGET_CLASS);
      expect(typeof pt.hour).toBe('function');
      expect(typeof pt.minute).toBe('function');
      expect(typeof pt.second).toBe('function');
    }

    panelFitShow.mockClear();
    panelFitHide.mockClear();
    expect(panelFitShow).not.toHaveBeenCalled();
    startPicker!.vm.$emit('show');
    expect(panelFitShow).toHaveBeenCalledTimes(1);
    expect(panelFitShow).toHaveBeenCalledWith(startPicker!.vm);
    endPicker!.vm.$emit('show');
    expect(panelFitShow).toHaveBeenCalledTimes(2);
    expect(panelFitShow).toHaveBeenLastCalledWith(endPicker!.vm);
  });

  it('dismisses per-panel fit state when a picker hides', async () => {
    const wrapper = mountEntryDialog();
    await flushPromises();

    const [startPicker, endPicker] = wrapper.findAllComponents(DatePicker);
    panelFitHide.mockClear();
    startPicker!.vm.$emit('hide');
    expect(panelFitHide).toHaveBeenCalledTimes(1);
    expect(panelFitHide).toHaveBeenLastCalledWith(startPicker!.vm);
    endPicker!.vm.$emit('hide');
    expect(panelFitHide).toHaveBeenCalledTimes(2);
    expect(panelFitHide).toHaveBeenLastCalledWith(endPicker!.vm);
  });

  it('commits the tapped minute increment on mouseup and reverts on cancel', async () => {
    const wrapper = mountEntryDialog();
    await flushPromises();

    const [startPicker] = wrapper.findAllComponents(DatePicker);
    const original = new Date(startedAtIso);
    expect(startPicker!.props('modelValue')).toEqual(original);

    const overlayVisible = openPickerOverlay(startPicker!);
    await flushPromises();

    // PrimeVue emits show from the overlay enter hook, which test-utils'
    // default transition stub skips; drive it directly so the dialog's own
    // show handler snapshots the pre-gesture value.
    startPicker!.vm.$emit('show');

    const minuteIncrement = wrapper.get(
      '.p-datepicker-time-picker .p-datepicker-minute-picker .p-datepicker-increment-button',
    );
    expect(minuteIncrement.classes()).toEqual(
      expect.arrayContaining(TIME_SPINNER_TOUCH_TARGET_CLASS.split(' ')),
    );
    await minuteIncrement.trigger('mousedown');
    // A held increment button mutates the picker's internal minute only; the
    // model may only commit when the mouseup lands on the same button.
    expect(startPicker!.props('modelValue')).toEqual(original);

    await minuteIncrement.trigger('mouseup');
    expect(startPicker!.props('modelValue')).toEqual(new Date(original.getTime() + 60_000));

    await wrapper.get('[data-testid="date-picker-cancel"]').trigger('click');
    expect(startPicker!.props('modelValue')).toEqual(original);
    expect(overlayVisible()).toBe(false);
  });
});
