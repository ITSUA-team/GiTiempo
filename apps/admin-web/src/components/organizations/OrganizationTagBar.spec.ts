import { flushPromises, mount } from '@vue/test-utils';
import type { OrganizationSummary } from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';
import Avatar from 'primevue/avatar';
import PrimeVue from 'primevue/config';
import Skeleton from 'primevue/skeleton';
import { describe, expect, it, vi } from 'vitest';

import OrganizationTagBar from './OrganizationTagBar.vue';

const ALLOWED_ID = 'a0000000-0000-4000-8000-000000000001';
const EXTERNAL_ID = 'a0000000-0000-4000-8000-000000000002';
const MANUAL_ID = 'a0000000-0000-4000-8000-000000000003';
const ARCHIVED_ID = 'a0000000-0000-4000-8000-000000000004';

function createOrganizations(): OrganizationSummary[] {
  return [
    {
      activeProjectCount: 6,
      activeTaskCount: 0,
      avatarUrl: null,
      canonicalLogin: 'acme-corp',
      classification: 'allowed',
      createdAt: '2026-01-15T10:00:00.000Z',
      displayName: 'Acme Corp',
      id: ALLOWED_ID,
      isArchived: false,
      projectCount: 8,
      runningTimeEntryCount: 0,
      updatedAt: '2026-01-15T10:00:00.000Z',
    },
    {
      activeProjectCount: 4,
      activeTaskCount: 0,
      avatarUrl: null,
      canonicalLogin: 'northwind-labs',
      classification: 'external',
      createdAt: '2026-02-20T10:00:00.000Z',
      displayName: 'Northwind Labs',
      id: EXTERNAL_ID,
      isArchived: false,
      projectCount: 5,
      runningTimeEntryCount: 0,
      updatedAt: '2026-02-20T10:00:00.000Z',
    },
    {
      activeProjectCount: 2,
      activeTaskCount: 0,
      avatarUrl: null,
      canonicalLogin: null,
      classification: 'manual',
      createdAt: '2026-03-01T10:00:00.000Z',
      displayName: 'Field Crews',
      id: MANUAL_ID,
      isArchived: false,
      projectCount: 2,
      runningTimeEntryCount: 0,
      updatedAt: '2026-03-01T10:00:00.000Z',
    },
    {
      activeProjectCount: 0,
      activeTaskCount: 0,
      avatarUrl: null,
      canonicalLogin: 'legacy-holding',
      classification: 'allowed',
      createdAt: '2025-06-01T10:00:00.000Z',
      displayName: 'Legacy Holding',
      id: ARCHIVED_ID,
      isArchived: true,
      projectCount: 0,
      runningTimeEntryCount: 0,
      updatedAt: '2026-03-10T10:00:00.000Z',
    },
  ];
}

function createOverflowOrganizations(): OrganizationSummary[] {
  return Array.from({ length: 8 }, (_, index) => ({
    activeProjectCount: 0,
    activeTaskCount: 0,
    avatarUrl: null,
    canonicalLogin: null,
    classification: 'manual',
    createdAt: '2026-03-01T10:00:00.000Z',
    displayName: `Crew ${index + 1}`,
    id: `b0000000-0000-4000-8000-00000000000${index + 1}`,
    isArchived: false,
    projectCount: 1,
    runningTimeEntryCount: 0,
    updatedAt: '2026-03-01T10:00:00.000Z',
  }));
}

function mountTagBar(options: {
  allProjectsCount?: number;
  error?: string;
  loading?: boolean;
  organizations?: OrganizationSummary[];
  selectedId?: string | null;
  ungroupedCount?: number;
} = {}) {
  return mount(OrganizationTagBar, {
    props: {
      allProjectsCount: options.allProjectsCount ?? 24,
      error: options.error ?? '',
      loading: options.loading ?? false,
      organizations: options.organizations ?? createOrganizations(),
      selectedId: options.selectedId ?? null,
      ungroupedCount: options.ungroupedCount ?? 3,
    },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
    },
  });
}

describe('OrganizationTagBar', () => {
  it('renders the create trigger, presets, and organization pills with counts', () => {
    const wrapper = mountTagBar();

    expect(
      wrapper.get('[data-testid="organizations-create"]').attributes(
        'aria-label',
      ),
    ).toBe('New organization');

    const allProjects = wrapper.get('[data-testid="organization-tag-all"]');
    expect(allProjects.text()).toContain('All projects');
    expect(allProjects.text()).toContain('24');
    expect(allProjects.attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('.organization-tag-scroll').exists()).toBe(true);

    const ungrouped = wrapper.get('[data-testid="organization-tag-ungrouped"]');
    expect(ungrouped.text()).toContain('Ungrouped');
    expect(ungrouped.text()).toContain('3');
    expect(ungrouped.attributes('aria-pressed')).toBe('false');

    const acme = wrapper.get(`[data-testid="organization-tag-${ALLOWED_ID}"]`);
    expect(acme.text()).toContain('Acme Corp');
    expect(acme.text()).toContain('8');
    expect(
      wrapper.findAll(
        '[data-testid^="organization-tag-"]:not([data-testid="organization-tag-bar"])',
      ),
    ).toHaveLength(6);
  });

  it('renders avatars only in GitHub-linked organization pills', () => {
    const wrapper = mountTagBar();

    const githubPills = [
      ALLOWED_ID,
      EXTERNAL_ID,
      ARCHIVED_ID,
    ].map((id) =>
      wrapper.get(`[data-testid="organization-tag-${id}"]`),
    );
    for (const pill of githubPills) {
      const avatar = pill.findComponent(Avatar);

      expect(avatar.exists()).toBe(true);
      expect(avatar.attributes('aria-hidden')).toBe('true');
      expect(avatar.classes()).toContain('size-8');
      expect(avatar.classes()).toContain('bg-accent-tint');
    }
    expect(wrapper.findAllComponents(Avatar)).toHaveLength(3);
    expect(githubPills[0]!.findComponent(Avatar).text()).toContain('AC');
    expect(githubPills[0]!.classes()).toContain('pl-0');
    expect(githubPills[0]!.classes()).toContain('overflow-hidden');

    const manual = wrapper.get(`[data-testid="organization-tag-${MANUAL_ID}"]`);
    expect(manual.findComponent(Avatar).exists()).toBe(false);
    expect(manual.classes()).toContain('px-2.5');
    expect(manual.classes()).not.toContain('pl-0');

    for (const presetSelector of [
      '[data-testid="organization-tag-all"]',
      '[data-testid="organization-tag-ungrouped"]',
    ]) {
      expect(
        wrapper.get(presetSelector).findComponent(Avatar).exists(),
      ).toBe(false);
    }
  });

  it('marks the selected organization pill as pressed without the preset highlight', () => {
    const wrapper = mountTagBar({ selectedId: EXTERNAL_ID });

    const selected = wrapper.get(`[data-testid="organization-tag-${EXTERNAL_ID}"]`);
    expect(selected.attributes('aria-pressed')).toBe('true');
    expect(selected.classes()).toContain('bg-accent-tint');
    expect(selected.classes()).toContain('border-accent-tint');
    expect(selected.classes()).toContain('pl-0');

    const selectedAvatar = selected.findComponent(Avatar);

    expect(selectedAvatar.classes()).toContain('bg-surface-primary');
    expect(selectedAvatar.classes()).not.toContain('bg-accent-tint');
    const allProjects = wrapper.get('[data-testid="organization-tag-all"]');
    expect(allProjects.classes()).toContain('bg-surface-primary');
    expect(allProjects.classes()).toContain('border-divider');
    expect(allProjects.classes()).not.toContain('bg-accent-tint');
    expect(
      allProjects.attributes(
        'aria-pressed',
      ),
    ).toBe('false');
  });

  it('emits select with preset ids and organization uuids', async () => {
    const wrapper = mountTagBar();

    await wrapper.get('[data-testid="organization-tag-ungrouped"]').trigger(
      'click',
    );
    await wrapper.get(`[data-testid="organization-tag-${EXTERNAL_ID}"]`).trigger(
      'click',
    );
    await wrapper.get('[data-testid="organization-tag-all"]').trigger('click');

    expect(wrapper.emitted('select')).toEqual([
      ['ungrouped'],
      [EXTERNAL_ID],
      [null],
    ]);
  });

  it('scrolls the selected pill into view on selection change', async () => {
    const scrollIntoViewMock = vi.fn<() => void>();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      const wrapper = mountTagBar({
        organizations: [
          ...createOrganizations(),
          ...createOverflowOrganizations(),
        ],
        selectedId: EXTERNAL_ID,
      });

      expect(scrollIntoViewMock).not.toHaveBeenCalled();

      await wrapper.setProps({ selectedId: ARCHIVED_ID });
      await flushPromises();

      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'center',
      });

      const archived = wrapper.get(
        `[data-testid="organization-tag-${ARCHIVED_ID}"]`,
      );

      expect(scrollIntoViewMock.mock.contexts.at(-1)).toBe(archived.element);
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('emits create with the click event from the New organization trigger', async () => {
    const wrapper = mountTagBar();

    await wrapper.get('[data-testid="organizations-create"]').trigger('click');

    const [payload] = wrapper.emitted('create') ?? [];
    expect(payload?.[0]).toBeInstanceOf(Event);
  });

  it('renders archived organizations dimmed with strikethrough names', () => {
    const wrapper = mountTagBar();

    const archived = wrapper.get(
      `[data-testid="organization-tag-${ARCHIVED_ID}"]`,
    );
    expect(archived.classes()).toContain('opacity-60');
    expect(archived.find('span.line-through').exists()).toBe(true);
    expect(archived.text()).toContain('Legacy Holding');
  });

  it('renders skeleton pills next to the always-visible presets only on a fresh load', () => {
    const wrapper = mountTagBar({ loading: true, organizations: [] });
    const bar = wrapper.get('[data-testid="organization-tag-bar"]');

    expect(bar.attributes('aria-busy')).toBe('true');
    expect(wrapper.findAllComponents(Skeleton)).toHaveLength(3);
    expect(wrapper.find('[role="status"]').text()).toContain(
      'Loading organizations…',
    );
    const allProjects = wrapper.get('[data-testid="organization-tag-all"]');
    expect(allProjects.attributes('aria-pressed')).toBe('true');
    expect(allProjects.text()).toContain('All projects');
    expect(
      wrapper.get('[data-testid="organization-tag-ungrouped"]').text(),
    ).toContain('Ungrouped');
    expect(
      wrapper.find(`[data-testid="organization-tag-${ALLOWED_ID}"]`).exists(),
    ).toBe(false);
    expect(
      wrapper.get('[data-testid="organizations-create"]').attributes(
        'aria-label',
      ),
    ).toBe('New organization');

    const backgroundRefresh = mountTagBar({ loading: true });

    expect(backgroundRefresh.findAllComponents(Skeleton)).toHaveLength(0);
    expect(backgroundRefresh.text()).toContain('All projects');
    expect(backgroundRefresh.find('[role="status"]').exists()).toBe(false);
  });

  it('keeps the bar, presets, and create trigger with a retryable inline error', async () => {
    const wrapper = mountTagBar({ error: 'Unable to load organizations.' });

    const bar = wrapper.get('[data-testid="organization-tag-bar"]');
    expect(bar.text()).toContain('All projects');
    expect(bar.text()).toContain('Ungrouped');
    expect(
      wrapper.get('[data-testid="organizations-create"]').attributes(
        'aria-label',
      ),
    ).toBe('New organization');
    expect(
      wrapper.get('span.text-destructive').text(),
    ).toBe('Unable to load organizations.');

    const retryButton = wrapper
      .findAll('button')
      .find((button) => button.text() === 'Try again');

    expect(retryButton).toBeDefined();
    await retryButton!.trigger('click');

    expect(wrapper.emitted('retry')).toHaveLength(1);
  });
});
