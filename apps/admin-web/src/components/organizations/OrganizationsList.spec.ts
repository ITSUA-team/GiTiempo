import { mount, type VueWrapper } from '@vue/test-utils';
import type {
	OrganizationClassification,
	OrganizationSummary,
} from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';
import PrimeVue from 'primevue/config';
import Menu from 'primevue/menu';
import Select from 'primevue/select';
import Skeleton from 'primevue/skeleton';
import Tag from 'primevue/tag';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import OrganizationsList from './OrganizationsList.vue';

const ALLOWED_ID = 'a0000000-0000-4000-8000-000000000001';
const EXTERNAL_ID = 'a0000000-0000-4000-8000-000000000002';
const MANUAL_ID = 'a0000000-0000-4000-8000-000000000003';
const ARCHIVED_ID = 'a0000000-0000-4000-8000-000000000004';

function mockMatchMedia(matches = false): void {
	Object.defineProperty(window, 'matchMedia', {
		configurable: true,
		value: vi.fn().mockImplementation((query: string) => ({
			addEventListener: vi.fn(),
			addListener: vi.fn(),
			dispatchEvent: vi.fn(),
			matches,
			media: query,
			onchange: null,
			removeEventListener: vi.fn(),
			removeListener: vi.fn(),
		})),
	});
}

function createOrganizations(): OrganizationSummary[] {
	return [
		{
			avatarUrl: 'https://avatars.example.test/acme.png',
			canonicalLogin: 'acme-corp',
			classification: 'allowed',
			createdAt: '2026-01-15T10:00:00.000Z',
			displayName: 'Acme Corp',
			id: ALLOWED_ID,
			isArchived: false,
			projectCount: 8,
			activeProjectCount: 6,
			activeTaskCount: 0,
			runningTimeEntryCount: 0,
			updatedAt: '2026-01-15T10:00:00.000Z',
		},
		{
			avatarUrl: null,
			canonicalLogin: 'northwind-labs',
			classification: 'external',
			createdAt: '2026-02-20T10:00:00.000Z',
			displayName: 'Northwind Labs',
			id: EXTERNAL_ID,
			isArchived: false,
			projectCount: 5,
			activeProjectCount: 4,
			activeTaskCount: 0,
			runningTimeEntryCount: 0,
			updatedAt: '2026-02-20T10:00:00.000Z',
		},
		{
			avatarUrl: null,
			canonicalLogin: null,
			classification: 'manual',
			createdAt: '2026-03-01T10:00:00.000Z',
			displayName: 'Field Crews',
			id: MANUAL_ID,
			isArchived: false,
			projectCount: 2,
			activeProjectCount: 2,
			activeTaskCount: 0,
			runningTimeEntryCount: 0,
			updatedAt: '2026-03-01T10:00:00.000Z',
		},
		{
			avatarUrl: 'https://avatars.example.test/legacy.png',
			canonicalLogin: 'legacy-holding',
			classification: 'allowed',
			createdAt: '2025-06-01T10:00:00.000Z',
			displayName: 'Legacy Holding',
			id: ARCHIVED_ID,
			isArchived: true,
			projectCount: 0,
			activeProjectCount: 0,
			activeTaskCount: 0,
			runningTimeEntryCount: 0,
			updatedAt: '2026-03-10T10:00:00.000Z',
		},
	];
}

interface MountOptions {
	allProjectsCount?: number;
	archivedFilter?: 'active' | 'archived';
	classificationFilter?: OrganizationClassification | 'all';
	error?: string;
	loading?: boolean;
	organizations?: OrganizationSummary[];
	search?: string;
	selectedId?: string | null;
	selectedOrganization?: OrganizationSummary | null;
	sort?: 'createdAt' | 'name' | 'projectCount';
	ungroupedCount?: number;
}

function mountOrganizationsList(options: MountOptions = {}) {
	return mount(OrganizationsList, {
		props: {
			allProjectsCount: options.allProjectsCount ?? 24,
			archivedFilter: options.archivedFilter ?? 'active',
			classificationFilter: options.classificationFilter ?? 'all',
			error: options.error ?? '',
			loading: options.loading ?? false,
			organizations: options.organizations ?? createOrganizations(),
			search: options.search ?? '',
			selectedId: options.selectedId ?? null,
			selectedOrganization: options.selectedOrganization ?? null,
			sort: options.sort ?? 'name',
			ungroupedCount: options.ungroupedCount ?? 3,
		},
		global: {
			directives: {
				tooltip: {
					mounted(el, binding) {
						el.setAttribute('data-tooltip', String(binding.value));
					},
				},
			},
			plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
		},
	});
}

function findSelect(
	wrapper: VueWrapper,
	testId: string,
) {
	return wrapper
		.findAllComponents(Select)
		.find((select) => select.attributes('data-testid') === testId);
}

describe('OrganizationsList', () => {
	beforeEach(() => {
		mockMatchMedia();
	});

	it('renders the desktop button list with presets, badges, counts, and avatars', () => {
		const wrapper = mountOrganizationsList();

		const allProjects = wrapper.get('[data-testid="organization-preset-all"]');
		const ungrouped = wrapper.get('[data-testid="organization-preset-ungrouped"]');
		expect(allProjects.attributes('aria-pressed')).toBe('true');
		expect(allProjects.text()).toContain('All projects');
		expect(allProjects.text()).toContain('24');
		expect(ungrouped.attributes('aria-pressed')).toBe('false');
		expect(ungrouped.text()).toContain('Ungrouped');
		expect(ungrouped.text()).toContain('3');

		expect(wrapper.findAll('[data-testid^="organization-option-"]')).toHaveLength(
			4,
		);
		expect(
			wrapper.get(`[data-testid="organization-option-${ALLOWED_ID}"]`).text(),
		).toContain('Acme Corp');
		expect(
			wrapper
				.get(`[data-testid="organization-option-${ALLOWED_ID}"]`)
				.find('img')
				.exists(),
		).toBe(true);
		expect(
			wrapper
				.get(`[data-testid="organization-option-${MANUAL_ID}"]`)
				.find('img')
				.exists(),
		).toBe(false);

		expect(wrapper.findAllComponents(Tag).map((tag) => tag.props('value'))).toEqual([
			'Allowed',
			'External',
			'Manual',
			'Allowed',
		]);
		expect(
			wrapper.get(`[data-testid="organization-option-${EXTERNAL_ID}"]`).text(),
		).toContain('5');

		expect(
			wrapper.find('[data-testid="organizations-mobile-select"]').exists(),
		).toBe(false);
		expect(wrapper.findAllComponents(Skeleton)).toHaveLength(0);
		expect(wrapper.text()).not.toContain('No organizations yet.');
		expect(wrapper.findAllComponents(Select)).toHaveLength(3);
	});

	it('marks the selected entry with accent background and aria-pressed', () => {
		const wrapper = mountOrganizationsList({ selectedId: EXTERNAL_ID });

		const selected = wrapper.get(`[data-testid="organization-option-${EXTERNAL_ID}"]`);
		expect(selected.attributes('aria-pressed')).toBe('true');
		expect(selected.classes()).toContain('bg-accent-tint');
		expect(
			wrapper.get('[data-testid="organization-preset-all"]').attributes(
				'aria-pressed',
			),
		).toBe('false');
	});

	it('marks the ungrouped preset as pressed when selected', () => {
		const wrapper = mountOrganizationsList({ selectedId: 'ungrouped' });

		expect(
			wrapper.get('[data-testid="organization-preset-ungrouped"]').attributes(
				'aria-pressed',
			),
		).toBe('true');
		expect(wrapper.get('[data-testid="organization-preset-all"]').classes()).not.toContain(
			'bg-accent-tint',
		);
	});

	it('emits select with preset ids and organization uuids on desktop', async () => {
		const wrapper = mountOrganizationsList({ selectedId: null });

		await wrapper.get('[data-testid="organization-preset-ungrouped"]').trigger('click');
		await wrapper
			.get(`[data-testid="organization-option-${EXTERNAL_ID}"]`)
			.trigger('click');
		await wrapper.get('[data-testid="organization-preset-all"]').trigger('click');

		expect(wrapper.emitted('select')).toEqual([
			['ungrouped'],
			[EXTERNAL_ID],
			[null],
		]);
	});

	it('renders archived organizations dimmed with strikethrough names', () => {
		const wrapper = mountOrganizationsList();

		const archived = wrapper.get(`[data-testid="organization-option-${ARCHIVED_ID}"]`);
		expect(archived.classes()).toContain('opacity-60');
		expect(archived.find('span.line-through').exists()).toBe(true);
		expect(archived.text()).toContain('Legacy Holding');
		expect(archived.text()).toContain('Allowed');

		expect(
			wrapper.find(`[data-testid="organization-action-archive-${ARCHIVED_ID}"]`).exists(),
		).toBe(false);
		expect(
			wrapper.find(`[data-testid="organization-action-delete-${ARCHIVED_ID}"]`).exists(),
		).toBe(true);
	});

	it('emits per-organization action intents with actions gated by classification and state', async () => {
		const wrapper = mountOrganizationsList();

		await wrapper
			.get(`[data-testid="organization-action-rename-${ALLOWED_ID}"]`)
			.trigger('click');
		await wrapper
			.get(`[data-testid="organization-action-archive-${MANUAL_ID}"]`)
			.trigger('click');
		await wrapper
			.get(`[data-testid="organization-action-delete-${ARCHIVED_ID}"]`)
			.trigger('click');
		await wrapper
			.get(`[data-testid="organization-action-convert-to-allowed-${EXTERNAL_ID}"]`)
			.trigger('click');
		await wrapper
			.get(`[data-testid="organization-action-unlink-${ALLOWED_ID}"]`)
			.trigger('click');

		expect(wrapper.emitted('rename')).toEqual([[ALLOWED_ID]]);
		expect(wrapper.emitted('archive')).toEqual([[MANUAL_ID]]);
		expect(wrapper.emitted('delete')).toEqual([[ARCHIVED_ID]]);
		expect(wrapper.emitted('convertToAllowed')).toEqual([[EXTERNAL_ID]]);
		expect(wrapper.emitted('unlink')).toEqual([[ALLOWED_ID]]);

		expect(
			wrapper.find(`[data-testid="organization-action-convert-to-allowed-${ALLOWED_ID}"]`).exists(),
		).toBe(false);
		expect(
			wrapper.find(`[data-testid="organization-action-unlink-${EXTERNAL_ID}"]`).exists(),
		).toBe(false);
		expect(
			wrapper.find(`[data-testid="organization-action-convert-to-allowed-${MANUAL_ID}"]`).exists(),
		).toBe(false);
		expect(
			wrapper.find(`[data-testid="organization-action-unlink-${MANUAL_ID}"]`).exists(),
		).toBe(false);
		expect(
			wrapper.find(`[data-testid="organization-action-delete-${ALLOWED_ID}"]`).exists(),
		).toBe(false);
	});

	it('labels per-organization actions as accessible icon-only buttons', () => {
		const wrapper = mountOrganizationsList();

		const rename = wrapper.get(`[data-testid="organization-action-rename-${ALLOWED_ID}"]`);
		expect(rename.attributes('aria-label')).toBe('Rename Acme Corp');
		expect(rename.attributes('data-tooltip')).toBe('Rename Acme Corp');
		expect(rename.text()).toBe('');

		const unlink = wrapper.get(`[data-testid="organization-action-unlink-${ALLOWED_ID}"]`);
		expect(unlink.attributes('aria-label')).toBe('Unlink Acme Corp');

		const convert = wrapper.get(
			`[data-testid="organization-action-convert-to-allowed-${EXTERNAL_ID}"]`,
		);
		expect(convert.attributes('aria-label')).toBe('Convert Northwind Labs to allowed');

		const deleteAction = wrapper.get(
			`[data-testid="organization-action-delete-${ARCHIVED_ID}"]`,
		);
		expect(deleteAction.attributes('aria-label')).toBe('Delete Legacy Holding');

		const archive = wrapper.get(`[data-testid="organization-action-archive-${EXTERNAL_ID}"]`);
		expect(archive.attributes('aria-label')).toBe('Archive Northwind Labs');
	});

	it('emits search and filter update events without filtering locally', async () => {
		const wrapper = mountOrganizationsList();

		const searchInput = wrapper.get('input[aria-label="Search organizations"]');
		expect((searchInput.element as HTMLInputElement).value).toBe('');
		await searchInput.setValue('acme');
		expect(wrapper.emitted('update:search')).toEqual([['acme']]);

		const sortSelect = findSelect(wrapper, 'organizations-sort-select');
		expect(sortSelect).toBeDefined();
		await sortSelect!.vm.$emit('update:modelValue', 'projectCount');
		await nextTick();
		expect(wrapper.emitted('update:sort')).toEqual([['projectCount']]);

		const classificationSelect = findSelect(
			wrapper,
			'organizations-classification-select',
		);
		expect(classificationSelect).toBeDefined();
		await classificationSelect!.vm.$emit('update:modelValue', 'allowed');
		await nextTick();
		expect(wrapper.emitted('update:classificationFilter')).toEqual([['allowed']]);

		const archivedSelect = findSelect(
			wrapper,
			'organizations-archived-select',
		);
		expect(archivedSelect).toBeDefined();
		await archivedSelect!.vm.$emit('update:modelValue', 'archived');
		await nextTick();
		expect(wrapper.emitted('update:archivedFilter')).toEqual([['archived']]);

		expect(wrapper.findAll('[data-testid^="organization-option-"]')).toHaveLength(
			4,
		);
	});

	it('emits create from the New Organization button', async () => {
		const wrapper = mountOrganizationsList();

		await wrapper.get('[data-testid="organizations-create"]').trigger('click');

		expect(wrapper.emitted('create')).toEqual([[]]);
	});

	it('renders the mobile Select with presets and organizations and hides the desktop list', () => {
		mockMatchMedia(true);
		const wrapper = mountOrganizationsList({ selectedId: EXTERNAL_ID });

		const mobileSelect = findSelect(
			wrapper,
			'organizations-mobile-select',
		);
		expect(mobileSelect).toBeDefined();
		expect(mobileSelect!.text()).toContain('Northwind Labs · 5 projects');
		const optionIds = (
			mobileSelect!.props('options') as { id: string | null }[]
		).map((option) => option.id);
		expect(optionIds).toEqual([
			null,
			'ungrouped',
			ALLOWED_ID,
			EXTERNAL_ID,
			MANUAL_ID,
			ARCHIVED_ID,
		]);

		expect(wrapper.find('[data-testid="organization-preset-all"]').exists()).toBe(
			false,
		);
		expect(wrapper.find('[aria-pressed]').exists()).toBe(false);
		expect(wrapper.findAll('[data-testid^="organization-action-"]')).toHaveLength(0);
		// Organization Select + the reachable Archived-status filter.
		expect(wrapper.findAllComponents(Select)).toHaveLength(2);
		const archivedSelect = findSelect(wrapper, 'organizations-archived-select');
		expect(archivedSelect).toBeDefined();
		expect(
			wrapper.find('[data-testid="organizations-mobile-manage"]').exists(),
		).toBe(false);
		expect(wrapper.findComponent(Menu).props('model')).toEqual([]);
		expect(wrapper.findAllComponents(Skeleton)).toHaveLength(0);
		expect(wrapper.text()).not.toContain('No organizations yet.');
		expect(
			wrapper.find('[data-testid="organizations-create"]').exists(),
		).toBe(true);
		expect(
			wrapper.find('input[aria-label="Search organizations"]').exists(),
		).toBe(true);
	});

	it('emits select from the mobile Select dropdown for presets and organizations', async () => {
		mockMatchMedia(true);
		const wrapper = mountOrganizationsList();

		const mobileSelect = findSelect(
			wrapper,
			'organizations-mobile-select',
		);
		expect(mobileSelect).toBeDefined();
		await mobileSelect!.vm.$emit('update:modelValue', 'ungrouped');
		await nextTick();
		await mobileSelect!.vm.$emit('update:modelValue', EXTERNAL_ID);
		await nextTick();
		await mobileSelect!.vm.$emit('update:modelValue', null);
		await nextTick();

		expect(wrapper.emitted('select')).toEqual([
			['ungrouped'],
			[EXTERNAL_ID],
			[null],
		]);
	});

	it('updates the archived filter from its mobile select', async () => {
		mockMatchMedia(true);
		const wrapper = mountOrganizationsList();

		const archivedSelect = findSelect(wrapper, 'organizations-archived-select');
		await archivedSelect!.vm.$emit('update:modelValue', 'archived');

		expect(wrapper.emitted('update:archivedFilter')).toEqual([['archived']]);
	});

	it('opens the mobile Manage menu with actions gated like the desktop rows', async () => {
		mockMatchMedia(true);
		const northwind = createOrganizations()[1]!;
		const wrapper = mountOrganizationsList({
			selectedId: EXTERNAL_ID,
			selectedOrganization: northwind,
		});

		const manageButton = wrapper.get('[data-testid="organizations-mobile-manage"]');
		expect(manageButton.attributes('aria-label')).toBe('Manage Northwind Labs');

		const menu = wrapper.getComponent(Menu);
		const items = menu.props('model') as { command?: () => void; label: string }[];
		expect(items.map((item) => item.label)).toEqual([
			'Rename',
			'Archive',
			'Promote to allowed',
		]);

		for (const item of items) {
			item.command?.();
		}

		expect(wrapper.emitted('rename')).toEqual([[EXTERNAL_ID]]);
		expect(wrapper.emitted('archive')).toEqual([[EXTERNAL_ID]]);
		expect(wrapper.emitted('convertToAllowed')).toEqual([[EXTERNAL_ID]]);
	});

	it('shows the selected organization in the mobile selector while search excludes it from the options', () => {
		mockMatchMedia(true);
		const acme = createOrganizations()[0]!;
		const wrapper = mountOrganizationsList({
			organizations: [],
			search: 'no-match',
			selectedId: ALLOWED_ID,
			selectedOrganization: acme,
		});

		const mobileSelect = findSelect(wrapper, 'organizations-mobile-select');
		expect(mobileSelect!.text()).toContain('Acme Corp · 8 projects');
		const optionIds = (
			mobileSelect!.props('options') as { id: string | null }[]
		).map((option) => option.id);
		expect(optionIds).toEqual([null, 'ungrouped']);
	});

	it('keeps the desktop button list and filter selects on desktop', () => {
		const wrapper = mountOrganizationsList();

		expect(
			wrapper.find('[data-testid="organizations-mobile-select"]').exists(),
		).toBe(false);
		expect(
			wrapper.find('[data-testid="organization-preset-all"]').exists(),
		).toBe(true);
		expect(wrapper.findAllComponents(Select)).toHaveLength(3);
	});

	it('renders skeleton rows while loading with no loaded organizations', () => {
		const wrapper = mountOrganizationsList({ loading: true, organizations: [] });

		expect(wrapper.findAllComponents(Skeleton)).toHaveLength(4);
		expect(wrapper.get('[role="status"]').text()).toContain(
			'Loading organizations…',
		);
		expect(wrapper.find('[data-testid="organization-preset-all"]').exists()).toBe(
			false,
		);
		expect(wrapper.find('[data-testid="organizations-create"]').exists()).toBe(
			false,
		);
		expect(wrapper.text()).not.toContain('No organizations yet.');
	});

	it('keeps loaded entries visible with aria-busy during background refresh', () => {
		const wrapper = mountOrganizationsList({ loading: true });

		expect(wrapper.findAllComponents(Skeleton)).toHaveLength(0);
		expect(
			wrapper.get('[role="group"]').attributes('aria-busy'),
		).toBe('true');
		expect(
			wrapper.find(`[data-testid="organization-option-${ALLOWED_ID}"]`).exists(),
		).toBe(true);
	});

	it('renders a distinct retryable error state instead of the list', () => {
		const wrapper = mountOrganizationsList({
			error: 'Unable to load organizations.',
			organizations: [],
		});

		expect(wrapper.text()).toContain('Failed to load organizations');
		expect(wrapper.text()).toContain('Unable to load organizations.');
		expect(wrapper.find('[data-testid="organization-preset-all"]').exists()).toBe(
			false,
		);
		expect(wrapper.find('[data-testid="organizations-create"]').exists()).toBe(
			false,
		);
		expect(wrapper.text()).not.toContain('No organizations yet.');
	});

	it('emits retry from the error state', async () => {
		const wrapper = mountOrganizationsList({ error: 'Unable to load organizations.' });

		const retryButton = wrapper
			.findAll('button')
			.find((button) => button.text() === 'Try again');
		expect(retryButton).toBeDefined();
		await retryButton!.trigger('click');

		expect(wrapper.emitted('retry')).toHaveLength(1);
	});

	it('renders the shared empty state when no organizations exist', () => {
		const wrapper = mountOrganizationsList({ organizations: [] });

		expect(wrapper.get('[data-testid="organizations-empty"]').text()).toBe(
			'No organizations yet.',
		);
		expect(
			wrapper.find('[data-testid="organization-preset-all"]').exists(),
		).toBe(true);
		expect(
			wrapper.find('[data-testid="organizations-create"]').exists(),
		).toBe(true);
	});
});
