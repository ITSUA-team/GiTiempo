<script setup lang="ts">
import {
	ArchiveBoxIcon,
	ArrowUpCircleIcon,
	EllipsisHorizontalIcon,
	FolderIcon,
	InboxIcon,
	LinkSlashIcon,
	PencilSquareIcon,
	PlusIcon,
	TrashIcon,
} from '@heroicons/vue/24/outline';
import type {
	OrganizationClassification,
	OrganizationListSort,
	OrganizationSummary,
} from '@gitiempo/shared';
import { giTiempoSelectPt } from '@gitiempo/web-config/theme';
import {
	ManagementTableRowAction,
	SurfaceCard,
	useIsMobileViewport,
} from '@gitiempo/web-shared';
import Avatar from 'primevue/avatar';
import Button from 'primevue/button';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import Menu from 'primevue/menu';
import type { MenuItem } from 'primevue/menuitem';
import Select from 'primevue/select';
import Skeleton from 'primevue/skeleton';
import Tag from 'primevue/tag';
import { computed, ref, type Component } from 'vue';

import RequestErrorCard from '@/components/RequestErrorCard.vue';
import {
	canConvertToAllowed,
	canUnlinkFromAllowList,
	organizationClassificationBadges,
} from './organization-classification';
import type { OrganizationArchivedFilter } from '@/composables/organizations/useAdminOrganizationsData';

/**
 * Selection contract: `null` lists every workspace project, `'ungrouped'` is
 * the preset the parent maps to `organizationId=none`, otherwise an org uuid.
 */
const UNGROUPED_PRESET_ID = 'ungrouped';

const props = withDefaults(
	defineProps<{
		allProjectsCount: number;
		archivedFilter: OrganizationArchivedFilter;
		classificationFilter: OrganizationClassification | 'all';
		error?: string;
		loading?: boolean;
		organizations: OrganizationSummary[];
		search: string;
		selectedId: string | null;
		/** The selected organization from the unfiltered list, so the selector
		 * keeps showing it while search or filters exclude it from the options. */
		selectedOrganization?: OrganizationSummary | null;
		sort: OrganizationListSort;
		ungroupedCount: number;
	}>(),
	{ error: '', loading: false, selectedOrganization: null },
);

const emit = defineEmits<{
	'update:archivedFilter': [value: OrganizationArchivedFilter];
	'update:classificationFilter': [value: OrganizationClassification | 'all'];
	'update:search': [value: string];
	'update:sort': [value: OrganizationListSort];
	archive: [id: string];
	convertToAllowed: [id: string];
	create: [];
	delete: [id: string];
	rename: [id: string];
	retry: [];
	select: [id: string | null];
	unlink: [id: string];
}>();

const mobile = useIsMobileViewport();

const sortOptions: { label: string; value: OrganizationListSort }[] = [
	{ label: 'Name', value: 'name' },
	{ label: 'Project count', value: 'projectCount' },
	{ label: 'Created', value: 'createdAt' },
];

const classificationOptions: {
	label: string;
	value: OrganizationClassification | 'all';
}[] = [
	{ label: 'All types', value: 'all' },
	{ label: 'Allowed', value: 'allowed' },
	{ label: 'External', value: 'external' },
	{ label: 'Manual', value: 'manual' },
];

const archivedOptions: { label: string; value: OrganizationArchivedFilter }[] =
	[
		{ label: 'Active', value: 'active' },
		{ label: 'Archived', value: 'archived' },
	];

interface OrganizationPreset {
	count: number;
	id: string | null;
	name: string;
}

const presets = computed<OrganizationPreset[]>(() => [
	{ count: props.allProjectsCount, id: null, name: 'All projects' },
	{
		count: props.ungroupedCount,
		id: UNGROUPED_PRESET_ID,
		name: 'Ungrouped',
	},
]);

interface OrganizationSelectEntry {
	classification: OrganizationClassification | null;
	count: number;
	id: string | null;
	isArchived: boolean;
	kind: 'organization' | 'preset';
	name: string;
}

const selectEntries = computed<OrganizationSelectEntry[]>(() => [
	...presets.value.map((preset) => ({
		...preset,
		classification: null,
		isArchived: false,
		kind: 'preset' as const,
	})),
	...props.organizations.map((organization) => ({
		classification: organization.classification,
		count: organization.projectCount,
		id: organization.id,
		isArchived: organization.isArchived,
		kind: 'organization' as const,
		name: organization.displayName,
	})),
]);

const activeEntry = computed<OrganizationSelectEntry>(() => {
	const selection = props.selectedId;
	const preset = presets.value.find((entry) => entry.id === selection);
	if (preset) {
		return {
			...preset,
			classification: null,
			isArchived: false,
			kind: 'preset' as const,
		};
	}

	// The displayed value is resolved from the unfiltered list (or the parent's
	// selected summary) so a search term can never swap it for another entry.
	if (props.selectedOrganization && props.selectedOrganization.id === selection) {
		return organizationSelectEntry(props.selectedOrganization);
	}

	return (
		selectEntries.value.find((entry) => entry.id === selection) ??
		selectEntries.value[0]!
	);
});

function organizationSelectEntry(
	organization: OrganizationSummary,
): OrganizationSelectEntry {
	return {
		classification: organization.classification,
		count: organization.projectCount,
		id: organization.id,
		isArchived: organization.isArchived,
		kind: 'organization',
		name: organization.displayName,
	};
}

function projectCountLabel(count: number): string {
	return `${count} ${count === 1 ? 'project' : 'projects'}`;
}

function badgeFor(option: unknown): { class: string; label: string } | null {
	const classification = (
		option as { classification?: OrganizationClassification | null } | null
	)?.classification;
	if (!classification) return null;

	return organizationClassificationBadges[classification];
}

function organizationInitials(name: string): string {
	return name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((part) => part[0]!.toUpperCase())
		.join('');
}

function select(id: string | null): void {
	emit('select', id);
}

function updateArchivedFilter(
	value: OrganizationArchivedFilter,
): void {
	emit('update:archivedFilter', value);
}

function updateClassificationFilter(
	value: OrganizationClassification | 'all',
): void {
	emit('update:classificationFilter', value);
}

function updateSearch(value: string | undefined): void {
	emit('update:search', value ?? '');
}

function updateSort(value: OrganizationListSort): void {
	emit('update:sort', value);
}

type OrganizationActionEmit =
	| 'archive'
	| 'convertToAllowed'
	| 'delete'
	| 'rename'
	| 'unlink';

interface OrganizationActionModel {
	ariaLabel: string;
	emit: OrganizationActionEmit;
	icon: Component;
	menuLabel: string;
	testId: string;
	tone: 'brand' | 'destructive';
}

/** Shared availability rules for desktop row actions and the mobile Manage menu. */
function organizationActions(
	organization: OrganizationSummary,
): OrganizationActionModel[] {
	const name = organization.displayName;
	const actions: OrganizationActionModel[] = [
		{
			ariaLabel: `Rename ${name}`,
			emit: 'rename',
			icon: PencilSquareIcon,
			menuLabel: 'Rename',
			testId: 'rename',
			tone: 'brand',
		},
	];

	if (!organization.isArchived) {
		actions.push({
			ariaLabel: `Archive ${name}`,
			emit: 'archive',
			icon: ArchiveBoxIcon,
			menuLabel: 'Archive',
			testId: 'archive',
			tone: 'destructive',
		});
	} else {
		actions.push({
			ariaLabel: `Delete ${name}`,
			emit: 'delete',
			icon: TrashIcon,
			menuLabel: 'Delete',
			testId: 'delete',
			tone: 'destructive',
		});
	}

	if (canConvertToAllowed(organization)) {
		actions.push({
			ariaLabel: `Convert ${name} to allowed`,
			emit: 'convertToAllowed',
			icon: ArrowUpCircleIcon,
			menuLabel: 'Promote to allowed',
			testId: 'convert-to-allowed',
			tone: 'brand',
		});
	} else if (canUnlinkFromAllowList(organization)) {
		actions.push({
			ariaLabel: `Unlink ${name}`,
			emit: 'unlink',
			icon: LinkSlashIcon,
			menuLabel: 'Unlink',
			testId: 'unlink',
			tone: 'destructive',
		});
	}

	return actions;
}

const organizationActionEmitters: Record<
	OrganizationActionEmit,
	(organizationId: string) => void
> = {
	archive: (organizationId) => emit('archive', organizationId),
	convertToAllowed: (organizationId) =>
		emit('convertToAllowed', organizationId),
	delete: (organizationId) => emit('delete', organizationId),
	rename: (organizationId) => emit('rename', organizationId),
	unlink: (organizationId) => emit('unlink', organizationId),
};

function emitOrganizationAction(
	action: OrganizationActionModel,
	organizationId: string,
): void {
	organizationActionEmitters[action.emit](organizationId);
}

const manageMenu = ref<InstanceType<typeof Menu>>();

const manageMenuItems = computed<MenuItem[]>(() => {
	const organization = props.selectedOrganization;
	if (!organization) return [];

	return organizationActions(organization).map((action) => ({
		command: () => emitOrganizationAction(action, organization.id),
		label: action.menuLabel,
	}));
});
</script>

<template>
  <SurfaceCard
    body-class="flex min-w-0 flex-col gap-2"
    class="organizations-panel"
    padding-class="p-0 sm:p-3"
  >
    <h2
      id="organizations-heading"
      class="text-text-dark text-base font-semibold"
    >
      Organizations
    </h2>
    <IconField class="min-w-0">
      <InputIcon class="pi pi-search text-text-muted" />
      <InputText
        aria-label="Search organizations"
        :model-value="search"
        maxlength="200"
        placeholder="Search organizations"
        class="h-[38px] w-full text-[13px]"
        @update:model-value="updateSearch"
      />
    </IconField>
    <div
      v-if="!mobile"
      class="flex min-w-0 flex-col gap-1.5"
    >
      <Select
        aria-label="Sort organizations"
        data-testid="organizations-sort-select"
        :model-value="sort"
        :options="sortOptions"
        fluid
        option-label="label"
        option-value="value"
        :pt="giTiempoSelectPt"
        @update:model-value="updateSort"
      />
      <div class="grid grid-cols-2 gap-1.5">
        <Select
          aria-label="Filter by organization type"
          data-testid="organizations-classification-select"
          :model-value="classificationFilter"
          :options="classificationOptions"
          fluid
          option-label="label"
          option-value="value"
          :pt="giTiempoSelectPt"
          @update:model-value="updateClassificationFilter"
        />
        <Select
          aria-label="Filter by organization status"
          data-testid="organizations-archived-select"
          :model-value="archivedFilter"
          :options="archivedOptions"
          fluid
          option-label="label"
          option-value="value"
          :pt="giTiempoSelectPt"
          @update:model-value="updateArchivedFilter"
        />
      </div>
    </div>
    <RequestErrorCard
      v-if="error"
      title="Failed to load organizations"
      :message="error"
      @retry="emit('retry')"
    />
    <div
      v-else-if="loading && organizations.length === 0"
      role="status"
      class="flex flex-col gap-2"
    >
      <span class="sr-only">Loading organizations…</span>
      <Skeleton
        v-for="row in 4"
        :key="row"
        height="2rem"
      />
    </div>
    <template v-else>
      <template v-if="mobile">
        <div class="flex items-center gap-1.5">
          <Select
            aria-labelledby="organizations-heading"
            class="min-w-0 flex-1"
            data-testid="organizations-mobile-select"
            :loading="loading"
            :model-value="selectedId"
            :options="selectEntries"
            fluid
            option-label="name"
            option-value="id"
            placeholder="All projects"
            :pt="giTiempoSelectPt"
            @update:model-value="select"
          >
            <template #value>
              {{ activeEntry.name }} · {{ projectCountLabel(activeEntry.count) }}
            </template>
            <template #option="{ option }">
              <span
                class="min-w-0 flex-1 truncate"
                :class="{
                  'line-through opacity-60': option.isArchived,
                }"
              >{{ option.name }}</span>
              <Tag
                v-if="badgeFor(option)"
                class="shrink-0"
                :pt="{ root: badgeFor(option)!.class }"
                :value="badgeFor(option)!.label"
              />
              <span class="text-text-muted shrink-0 text-xs">
                {{ projectCountLabel(option.count) }}
              </span>
            </template>
          </Select>
          <Button
            v-if="selectedOrganization"
            :aria-label="`Manage ${selectedOrganization.displayName}`"
            aria-haspopup="menu"
            class="size-11 shrink-0"
            data-testid="organizations-mobile-manage"
            rounded
            severity="secondary"
            text
            @click="manageMenu?.toggle($event)"
          >
            <template #icon>
              <EllipsisHorizontalIcon
                aria-hidden="true"
                class="size-5"
              />
            </template>
          </Button>
        </div>
        <Select
          aria-label="Filter by organization status"
          class="w-full"
          data-testid="organizations-archived-select"
          :model-value="archivedFilter"
          :options="archivedOptions"
          fluid
          option-label="label"
          option-value="value"
          :pt="giTiempoSelectPt"
          @update:model-value="updateArchivedFilter"
        />
        <Menu
          ref="manageMenu"
          aria-label="Organization actions"
          :model="manageMenuItems"
          popup
        />
      </template>
      <div
        v-else
        aria-labelledby="organizations-heading"
        class="flex min-w-0 flex-col gap-1"
        role="group"
        :aria-busy="loading || undefined"
      >
        <hr class="border-divider">
        <Button
          :aria-pressed="selectedId === null"
          :class="[
            'min-h-[42px] justify-start px-2.5 text-left',
            { 'bg-accent-tint': selectedId === null },
          ]"
          data-testid="organization-preset-all"
          :severity="selectedId === null ? undefined : 'secondary'"
          text
          @click="select(null)"
        >
          <FolderIcon
            class="size-4 shrink-0"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 text-base wrap-break-word">
            All projects
          </span>
          <span class="shrink-0 text-xs">{{ allProjectsCount }}</span>
        </Button>
        <Button
          :aria-pressed="selectedId === UNGROUPED_PRESET_ID"
          :class="[
            'min-h-[42px] justify-start px-2.5 text-left',
            { 'bg-accent-tint': selectedId === UNGROUPED_PRESET_ID },
          ]"
          data-testid="organization-preset-ungrouped"
          :severity="
            selectedId === UNGROUPED_PRESET_ID ? undefined : 'secondary'
          "
          text
          @click="select(UNGROUPED_PRESET_ID)"
        >
          <InboxIcon
            class="size-4 shrink-0"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 text-base wrap-break-word">
            Ungrouped
          </span>
          <span class="shrink-0 text-xs">{{ ungroupedCount }}</span>
        </Button>
        <template v-if="organizations.length">
          <hr class="border-divider">
          <div
            v-for="organization in organizations"
            :key="organization.id"
            class="group flex min-w-0 items-center gap-1"
          >
            <Button
              :aria-pressed="organization.id === selectedId"
              :class="[
                'min-h-[42px] min-w-0 flex-1 justify-start px-2.5 text-left',
                {
                  'bg-accent-tint': organization.id === selectedId,
                  'opacity-60': organization.isArchived,
                },
              ]"
              :data-testid="`organization-option-${organization.id}`"
              :severity="
                organization.id === selectedId ? undefined : 'secondary'
              "
              text
              @click="select(organization.id)"
            >
              <Avatar
                v-if="organization.canonicalLogin"
                :image="organization.avatarUrl ?? undefined"
                :label="
                  organization.avatarUrl
                    ? undefined
                    : organizationInitials(organization.displayName)
                "
                aria-hidden="true"
                class="size-6 shrink-0"
                shape="circle"
                :pt="{
                  root: 'bg-accent-tint text-brand text-[13px] font-semibold',
                }"
              />
              <span
                class="min-w-0 flex-1 text-base wrap-break-word"
                :class="{ 'line-through': organization.isArchived }"
              >{{ organization.displayName }}</span>
              <Tag
                class="shrink-0"
                :pt="{
                  root: organizationClassificationBadges[organization.classification].class,
                }"
                :value="organizationClassificationBadges[organization.classification].label"
              />
              <span class="shrink-0 text-xs">
                {{ organization.projectCount }}
              </span>
            </Button>
            <div
              class="flex shrink-0 items-center gap-0.5"
            >
              <ManagementTableRowAction
                v-for="action in organizationActions(organization)"
                :key="action.emit"
                :data-testid="`organization-action-${action.testId}-${organization.id}`"
                :icon="action.icon"
                :label="action.ariaLabel"
                :tone="action.tone"
                @click="emitOrganizationAction(action, organization.id)"
              />
            </div>
          </div>
        </template>
      </div>
      <p
        v-if="!organizations.length"
        data-testid="organizations-empty"
        class="text-text-muted text-sm"
      >
        No organizations yet.
      </p>
      <Button
        class="min-h-[42px] shrink-0 justify-start px-2.5 text-left"
        data-testid="organizations-create"
        severity="secondary"
        text
        @click="emit('create')"
      >
        <PlusIcon
          class="size-4 shrink-0"
          aria-hidden="true"
        />
        <span class="min-w-0 flex-1 text-base wrap-break-word">
          New Organization
        </span>
      </Button>
    </template>
  </SurfaceCard>
</template>

<style scoped>
@media (max-width: 639px) {
  .organizations-panel {
    background: transparent;
    box-shadow: none;
  }
}
</style>
