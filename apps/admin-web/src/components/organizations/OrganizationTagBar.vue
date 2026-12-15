<script setup lang="ts">
import { PlusIcon } from '@heroicons/vue/24/outline';
import { deriveProfileInitials, type OrganizationSummary } from '@gitiempo/shared';
import Avatar from 'primevue/avatar';
import Button from 'primevue/button';
import Skeleton from 'primevue/skeleton';
import { computed, nextTick, ref, watch } from 'vue';
import {
  UNGROUPED_ORGANIZATION_ID,
} from '@/composables/organizations/useAdminOrganizationsData';

/**
 * Selection contract: `null` selects the "All projects" preset,
 * `UNGROUPED_ORGANIZATION_ID` the ungrouped preset (the parent maps it to
 * `organizationId=none`), otherwise an organization uuid.
 */
const ALL_PROJECTS_PRESET_ID = 'all-projects';

interface OrganizationTagPill {
  avatarUrl: string | null;
  canonicalLogin: string | null;
  count: number;
  id: string | null;
  isArchived: boolean;
  name: string;
}

const props = withDefaults(
  defineProps<{
    allProjectsCount: number;
    error?: string;
    loading?: boolean;
    organizations: OrganizationSummary[];
    selectedId: string | null;
    ungroupedCount: number;
  }>(),
  { error: '', loading: false },
);

const emit = defineEmits<{
  create: [event: MouseEvent];
  retry: [];
  select: [id: string | null];
}>();

// Keep the selected pill in view inside the horizontally scrollable bar;
// `block: 'nearest'` prevents the scroll from reaching the page.
const scrollContainer = ref<HTMLElement>();

watch(
  () => props.selectedId,
  () => {
    nextTick(() => {
      const selectedPill = scrollContainer.value?.querySelector<HTMLElement>(
        '[aria-pressed="true"]',
      );

      selectedPill?.scrollIntoView?.({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'center',
      });
    });
  },
);

const presetPills = computed<OrganizationTagPill[]>(() => [
  {
    avatarUrl: null,
    canonicalLogin: null,
    count: props.allProjectsCount,
    id: null,
    isArchived: false,
    name: 'All projects',
  },
  {
    avatarUrl: null,
    canonicalLogin: null,
    count: props.ungroupedCount,
    id: UNGROUPED_ORGANIZATION_ID,
    isArchived: false,
    name: 'Ungrouped',
  },
]);

const organizationPills = computed<OrganizationTagPill[]>(() =>
  props.organizations.map(
    (organization): OrganizationTagPill => ({
      avatarUrl: organization.avatarUrl,
      canonicalLogin: organization.canonicalLogin,
      count: organization.projectCount,
      id: organization.id,
      isArchived: organization.isArchived,
      name: organization.displayName,
    }),
  ),
);

const showSkeletons = computed(
  () => props.loading && props.organizations.length === 0,
);

// Presets stay rendered while organizations load (docs/ui/pages-admin.md,
// Projects Page): skeletons stand in for the pending organization pills only.
const pills = computed<OrganizationTagPill[]>(() =>
  showSkeletons.value
    ? presetPills.value
    : [...presetPills.value, ...organizationPills.value],
);

function select(id: string | null): void {
  emit('select', id);
}
</script>

<template>
  <div
    :aria-busy="loading || undefined"
    class="border-divider bg-surface-primary flex h-14 items-center gap-2 rounded-lg border p-3"
    data-testid="organization-tag-bar"
  >
    <Button
      aria-label="New organization"
      class="border-divider bg-surface-primary size-8 shrink-0 rounded-full border"
      data-testid="organizations-create"
      rounded
      severity="secondary"
      text
      @click="emit('create', $event)"
    >
      <template #icon>
        <PlusIcon
          aria-hidden="true"
          class="text-text-muted size-4"
        />
      </template>
    </Button>

    <div
      ref="scrollContainer"
      class="organization-tag-scroll min-w-0 flex-1 overflow-x-auto"
    >
      <div class="flex items-center gap-2">
        <Button
          v-for="pill in pills"
          :key="pill.id ?? ALL_PROJECTS_PRESET_ID"
          :aria-pressed="pill.id === selectedId"
          :class="[
            'h-8 shrink-0 justify-center gap-1.5 rounded-full border whitespace-nowrap',
            {
              'bg-accent-tint border-accent-tint':
                pill.id === selectedId,
              'bg-surface-primary border-divider':
                pill.id !== selectedId,
              'opacity-60': pill.isArchived,
              'px-2.5': !pill.canonicalLogin,
              'overflow-hidden pr-2.5 pl-0': pill.canonicalLogin,
            },
          ]"
          :data-testid="
            pill.id === null
              ? 'organization-tag-all'
              : pill.id === UNGROUPED_ORGANIZATION_ID
                ? 'organization-tag-ungrouped'
                : `organization-tag-${pill.id}`
          "
          :severity="pill.id === selectedId ? undefined : 'secondary'"
          text
          @click="select(pill.id)"
        >
          <Avatar
            v-if="pill.canonicalLogin"
            :image="pill.avatarUrl ?? undefined"
            :label="pill.avatarUrl ? undefined : deriveProfileInitials(pill.name, '')"
            aria-hidden="true"
            class="size-8 shrink-0 overflow-hidden"
            shape="circle"
            :pt="{
              root: pill.id === selectedId
                ? 'bg-surface-primary text-brand text-[13px] font-semibold'
                : 'bg-accent-tint text-brand text-[13px] font-semibold',
            }"
          />
          <span
            :class="[
              'max-w-[120px] truncate text-[13px] leading-none',
              pill.isArchived && 'line-through',
              pill.id === selectedId
                ? 'text-brand font-semibold'
                : 'text-text-dark font-medium',
            ]"
          >
            {{ pill.name }}
          </span>
          <span
            :class="[
              'text-xs leading-none font-medium',
              pill.id === selectedId ? 'text-brand' : 'text-text-muted',
            ]"
          >
            {{ pill.count }}
          </span>
        </Button>

        <template v-if="showSkeletons">
          <span
            class="sr-only"
            role="status"
          >Loading organizations…</span>
          <Skeleton
            v-for="pill in 3"
            :key="pill"
            aria-hidden="true"
            class="rounded-full"
            height="2rem"
            width="7rem"
          />
        </template>

        <template v-if="error">
          <span
            class="text-destructive truncate text-[13px]"
            role="alert"
          >
            {{ error }}
          </span>
          <Button
            class="h-8 shrink-0"
            data-testid="organizations-retry"
            severity="secondary"
            text
            @click="emit('retry')"
          >
            Try again
          </Button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.organization-tag-scroll::-webkit-scrollbar {
  display: none;
}
.organization-tag-scroll {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
