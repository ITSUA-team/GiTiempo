<script setup lang="ts">
import { ref } from 'vue';
import type { UnarchiveOrganizationResponse } from '@gitiempo/shared';
import { AppDialog } from '@gitiempo/web-shared';
import Button from 'primevue/button';
import Message from 'primevue/message';

import { organizationCountLabel } from './organization-dialog-helpers';

defineProps<{
  organizationName: string;
  renames: UnarchiveOrganizationResponse['renamedProjects'];
}>();
defineEmits<{ dismiss: [] }>();

const showChanges = ref(false);
</script>

<template>
  <Message
    closable
    data-testid="organization-rename-notice"
    role="status"
    severity="info"
    :pt="{ text: 'min-w-0 flex-1' }"
    @close="$emit('dismiss')"
  >
    <div class="flex flex-wrap items-center gap-2">
      <span class="min-w-0 wrap-anywhere">
        Restoring {{ organizationName }} renamed
        {{ organizationCountLabel(renames.length, 'project', 'projects') }}
        because of name conflicts.
      </span>
      <Button
        aria-haspopup="dialog"
        data-testid="view-renamed-projects"
        label="View changes"
        size="small"
        text
        @click="showChanges = true"
      />
    </div>
  </Message>

  <AppDialog
    v-model:visible="showChanges"
    dismissable-mask
    header="Renamed projects"
    modal
    :draggable="false"
    :style="{ width: 'min(640px, calc(100vw - 2rem))' }"
  >
    <p class="text-text-muted mb-3 text-sm wrap-anywhere">
      These project names changed because of name conflicts when {{ organizationName }} was restored.
    </p>
    <ul
      aria-label="Previous and new project names"
      class="divide-divider focus-visible:outline-brand max-h-[50vh] divide-y overflow-y-auto text-sm focus-visible:outline-2"
      data-testid="renamed-projects"
      tabindex="0"
    >
      <li
        v-for="rename in renames"
        :key="rename.projectId"
        class="flex flex-col gap-1 py-2 wrap-anywhere sm:flex-row sm:gap-3"
      >
        <span class="text-text-muted flex-1"><span class="sm:sr-only">Previous name: </span>{{ rename.oldName }}</span>
        <span
          aria-hidden="true"
          class="hidden sm:inline"
        >→</span>
        <span class="text-text-dark flex-1 font-medium"><span class="sm:sr-only">New name: </span>{{ rename.newName }}</span>
      </li>
    </ul>
  </AppDialog>
</template>
