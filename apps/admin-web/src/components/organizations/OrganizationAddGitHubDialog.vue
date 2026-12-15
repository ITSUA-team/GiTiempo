<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { GitHubOwner } from '@gitiempo/shared';
import { composeGiTiempoSelfAppendedAutoCompleteDropdownPt } from '@gitiempo/web-config/theme';
import { filterAutocompleteOptions } from '@gitiempo/web-shared';
import AutoComplete from 'primevue/autocomplete';
import Button from 'primevue/button';
import Skeleton from 'primevue/skeleton';
import RequestErrorBlock from '@/components/RequestErrorBlock.vue';
import OrganizationDialogShell from './OrganizationDialogShell.vue';
import type { GitHubWorkspaceAccessChecklist } from '../settings/github-workspace-access';

interface AutoCompleteCompleteEvent {
  query: string;
}

const props = withDefaults(
  defineProps<{
    availableOrganizations: readonly GitHubOwner[];
    availableOrganizationsEmptyMessage: string | null;
    availableOrganizationsInitialLoading: boolean;
    availableOrganizationsLoading: boolean;
    availableOrganizationsRequestError: string | null;
    busy?: boolean;
    canAdd: boolean;
    error?: string;
    gateMessage: string | null;
    isOpen: boolean;
    recoveryChecklist: GitHubWorkspaceAccessChecklist | null;
  }>(),
  { busy: false, error: '' },
);

const emit = defineEmits<{
  add: [organizationLogin: string];
  close: [];
  retry: [organizationLogin: string];
  retryAvailable: [];
  'update:login': [organizationLogin: string];
}>();

const autoCompleteInputId = useId();
const autoCompletePt = composeGiTiempoSelfAppendedAutoCompleteDropdownPt({
  pcInputText: {
    root: {
      autocomplete: 'off',
      'data-1p-ignore': 'true',
      'data-bwignore': 'true',
      'data-lpignore': 'true',
      'data-testid': 'organization-add-github-input',
    },
  },
});

const selectedOrganization = ref<GitHubOwner | string | null>(null);
const organizationSuggestions = ref<GitHubOwner[]>([]);

function handleOrganizationComplete(event: AutoCompleteCompleteEvent): void {
  organizationSuggestions.value = filterAutocompleteOptions(
    props.availableOrganizations,
    event.query ?? '',
    (option) => option.label,
  );
}

function handleOrganizationUpdate(value: GitHubOwner | string | null): void {
  selectedOrganization.value = value;
  emit('update:login', organizationLogin.value);
}

const organizationLogin = computed(() => {
  const value = selectedOrganization.value;

  if (typeof value === 'string') {
    return value.trim();
  }

  return value?.login ?? '';
});

const canAttemptAdd = computed(
  () =>
    props.canAdd &&
    !props.busy &&
    !props.availableOrganizationsLoading &&
    organizationLogin.value.length > 0,
);

// The checklist is tied to the login the failed add targeted, so it stops
// rendering once the input targets a different organization instead of
// offering a recovery flow for the wrong org.
const showRecoveryChecklist = computed(() => {
  const failedLogin = props.recoveryChecklist?.organizationLogin;

  if (!props.recoveryChecklist) return false;
  if (!failedLogin || !organizationLogin.value) return true;

  return (
    organizationLogin.value.trim().toLowerCase() ===
    failedLogin.trim().toLowerCase()
  );
});

// With an untouched input the checklist retry keeps targeting the login the
// failed add used; otherwise it targets whatever the user re-selected.
const recoveryRetryLogin = computed(
  () => organizationLogin.value || props.recoveryChecklist?.organizationLogin || '',
);

function submitLogin(): void {
  if (!canAttemptAdd.value) return;
  emit('add', organizationLogin.value);
}

watch(
  () => props.availableOrganizations,
  (organizations) => {
    organizationSuggestions.value = props.isOpen ? [...organizations] : [];
  },
  { immediate: true },
);

watch(
  () => props.isOpen,
  (isOpen) => {
    selectedOrganization.value = null;
    organizationSuggestions.value = isOpen
      ? [...props.availableOrganizations]
      : [];
  },
  { immediate: true },
);
</script>

<template>
  <OrganizationDialogShell
    dismissable-mask
    error-title="Could not add this organization."
    header="Add GitHub organization"
    data-testid="organization-add-github-dialog"
    :is-open="isOpen"
    :busy="busy"
    :error="error"
    @update:is-open="emit('close')"
  >
    <div
      v-if="!canAdd && gateMessage"
      class="border-divider bg-app-bg rounded-lg border p-4"
      data-testid="organization-add-github-gate"
    >
      <p class="text-text-muted text-[13px] leading-5">
        {{ gateMessage }}
      </p>
    </div>

    <form
      v-else-if="canAdd"
      class="flex flex-col gap-4 pt-2"
      @submit.prevent="submitLogin"
    >
      <p class="text-text-muted text-sm">
        Select a suggested organization or enter a GitHub organization login.
      </p>

      <div
        v-if="availableOrganizationsRequestError"
        class="flex flex-col gap-1.5"
        data-testid="organization-add-github-available-organizations-error"
      >
        <RequestErrorBlock
          :message="availableOrganizationsRequestError"
          title="Failed to load GitHub organizations"
          @retry="emit('retryAvailable')"
        />
      </div>

      <div class="flex flex-col gap-1.5">
        <label
          :for="autoCompleteInputId"
          class="text-text-dark text-[13px] font-medium"
        >
          GitHub organization
        </label>

        <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
          <AutoComplete
            append-to="self"
            class="w-full sm:min-w-0 sm:flex-1"
            complete-on-focus
            data-key="login"
            dropdown
            dropdown-mode="blank"
            :input-id="autoCompleteInputId"
            :min-length="0"
            name="organizationAddGithubSelector"
            option-label="label"
            placeholder="Select or enter organization"
            show-clear
            :disabled="busy || availableOrganizationsInitialLoading"
            :invalid="!!error"
            :loading="availableOrganizationsLoading"
            :model-value="selectedOrganization"
            :pt="autoCompletePt"
            :suggestions="organizationSuggestions"
            @complete="handleOrganizationComplete"
            @update:model-value="handleOrganizationUpdate(($event ?? null) as GitHubOwner | string | null)"
          />

          <Button
            class="h-[38px] sm:shrink-0"
            data-testid="organization-add-github-submit"
            label="Add organization"
            :disabled="!canAttemptAdd"
            :loading="busy"
            @click="submitLogin"
          />
        </div>

        <div class="flex flex-col gap-1">
          <Skeleton
            v-if="availableOrganizationsInitialLoading"
            width="12rem"
            height="0.75rem"
            border-radius="4px"
          />
          <p
            v-else-if="availableOrganizationsEmptyMessage"
            class="text-text-muted text-xs leading-4"
            data-testid="organization-add-github-available-organizations-empty"
          >
            {{ availableOrganizationsEmptyMessage }}
          </p>
          <p
            v-else
            class="text-text-muted text-xs leading-4"
          >
            GitHub validates the organization login against your connected
            account when you add it.
          </p>
        </div>
      </div>
    </form>

    <section
      v-if="showRecoveryChecklist"
      class="flex flex-col gap-3"
    >
      <div class="flex flex-col gap-1">
        <h3 class="text-text-dark text-base font-semibold">
          GitHub organization access
        </h3>
        <p class="text-text-muted text-[13px] leading-5">
          Complete these steps when GitHub organization access needs attention
          before GiTiempo can validate this organization.
        </p>
      </div>

      <div class="flex flex-col gap-3">
        <div
          v-for="step in recoveryChecklist?.steps"
          :key="step.id"
          class="border-divider bg-app-bg flex flex-col justify-between gap-3 rounded-lg border p-4"
          :data-testid="`organization-add-github-recovery-step-${step.id}`"
        >
          <h4 class="text-text-dark text-sm font-semibold">
            {{ step.title }}
          </h4>

          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p class="text-text-muted text-[13px] leading-5 sm:max-w-[23rem]">
              {{ step.description }}
            </p>

            <Button
              v-if="step.action?.kind === 'retry'"
              class="sm:shrink-0"
              data-testid="organization-add-github-recovery-retry"
              :label="step.action.label"
              :disabled="!canAdd || busy"
              :loading="busy"
              @click="emit('retry', recoveryRetryLogin)"
            />

            <Button
              v-else-if="step.action?.kind === 'link'"
              :as-child="true"
              :label="step.action.label"
              severity="secondary"
              variant="outlined"
            >
              <template #default="{ a11yAttrs, class: buttonClass }">
                <a
                  v-bind="a11yAttrs"
                  :aria-label="step.action.ariaLabel"
                  :class="[buttonClass, 'sm:shrink-0']"
                  :data-testid="`organization-add-github-recovery-link-${step.id}`"
                  :href="step.action.href"
                  :rel="step.action.target === '_blank' ? 'noopener noreferrer' : undefined"
                  :target="step.action.target"
                >
                  {{ step.action.label }}
                </a>
              </template>
            </Button>
          </div>
        </div>
      </div>
    </section>

    <template #footer-actions>
      <Button
        data-testid="organization-add-github-cancel"
        :disabled="busy"
        label="Cancel"
        severity="secondary"
        variant="text"
        @click="emit('close')"
      />
    </template>
  </OrganizationDialogShell>
</template>
