<script setup lang="ts">
import { WorkspaceRoles } from '@gitiempo/shared';
import { computed, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';

import RequestErrorCard from '@/components/RequestErrorCard.vue';
import SettingsInvoiceDefaults from '@/components/settings/SettingsInvoiceDefaults.vue';
import SettingsForm from '@/components/settings/SettingsForm.vue';
import SettingsGitHubAccountCard from '@/components/settings/SettingsGitHubAccountCard.vue';
import SettingsPageSkeleton from '@/components/settings/SettingsPageSkeleton.vue';
import {
  buildGitHubProfileHref,
} from '@/components/settings/github-workspace-access';
import { appEnv } from '@/config/env';
import { useToasts } from '@/composables/feedback/useToasts';
import { useAdminSettingsData } from '@/composables/settings/useAdminSettingsData';
import { useAdminSettingsForm } from '@/composables/settings/useAdminSettingsForm';
import { useAdminSettingsGitHubConnection } from '@/composables/settings/useAdminSettingsGitHubConnection';
import { useAdminSettingsPersistence } from '@/composables/settings/useAdminSettingsPersistence';
import { toAdminSettingsFormValues } from '@/composables/settings/admin-settings-form';
import { routeNames } from '@/constants/routes';
import { getAdminServerStateScope } from '@/lib/server-state-scope';
import { useAuthStore } from '@/stores/auth';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const { errorToast } = useToasts();
const canManageSettings = computed(
  () => authStore.isAuthenticated && authStore.profile?.role === WorkspaceRoles.Admin,
);
const scope = computed(() => getAdminServerStateScope(authStore.accessToken));
const settingsForm = useAdminSettingsForm();
const settingsData = useAdminSettingsData({
  enabled: canManageSettings,
  onError(message, error, action) {
    errorToast(message, {
      error,
      logContext: { action, feature: 'settings' },
    });
  },
  scope,
});
const settingsPersistence = useAdminSettingsPersistence({
  enabled: canManageSettings,
  onError(message, error) {
    errorToast(message, {
      error,
      logContext: { action: 'save-settings', feature: 'settings' },
    });
  },
  scope,
});
const githubConnection = useAdminSettingsGitHubConnection({
  enabled: canManageSettings,
  onError(message, error, action) {
    errorToast(message, {
      error,
      logContext: { action, feature: 'settings-github-connection' },
    });
  },
  scope,
});
const {
  currencyOptions,
  fieldErrors,
  form,
  isDirty,
  persisted,
  resetForm,
  timeZoneOptions,
  validateForm,
} = settingsForm;
const {
  initialLoaded,
  loading,
  requestError,
  result: loadedSettings,
  retryLoad,
} = settingsData;
const { saveSettings: persistSettings, saving } = settingsPersistence;
const canSave = computed(() => isDirty.value && !saving.value && !loading.value);
const githubProfileHref = computed(() => buildGitHubProfileHref(appEnv.userAppUrl));

// Deployments configured with the previous GitHub App Setup URL still return
// the installation callback to Settings, but only the Projects page processes
// it after the GitHub workspace access migration.
const installationCallback = computed(() => {
  const state = route.query.state;
  const installationId = route.query.installation_id;
  if (
    typeof state !== 'string' ||
    state.length === 0 ||
    typeof installationId !== 'string' ||
    installationId.length === 0
  ) {
    return null;
  }

  return { installationId, state };
});

if (installationCallback.value) {
  void router.replace({
    name: routeNames.projects,
    query: {
      installation_id: installationCallback.value.installationId,
      state: installationCallback.value.state,
    },
  });
}

function syncWorkspaceName(values = persisted.value): void {
  if (!values) return;
  authStore.setWorkspaceName(values.workspaceName);
}

async function retryLoadSettings(): Promise<void> {
  const nextData = await retryLoad();
  if (!nextData) return;

  const values = toAdminSettingsFormValues(nextData.workspace, nextData.settings);
  settingsForm.applyPersistedValues(values);
  syncWorkspaceName(values);
}

async function saveSettings(): Promise<void> {
  const validation = validateForm();
  const result = await persistSettings({
    current: persisted.value,
    settings: settingsData.settings.value,
    values: validation.values,
    workspace: settingsData.workspace.value,
  });

  if (!result) return;

  if (!result.wroteChanges) {
    settingsForm.assignFormValues(result.values);
    return;
  }

  settingsData.applySettingsData({
    settings: result.settings,
    workspace: result.workspace,
  });
  settingsForm.applyPersistedValues(result.values);
  syncWorkspaceName(result.values);
}

watch(
  loadedSettings,
  (nextData) => {
    if (!nextData) return;

    const values = toAdminSettingsFormValues(nextData.workspace, nextData.settings);
    settingsForm.applyPersistedValues(values);
    syncWorkspaceName(values);
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex flex-col gap-6">
    <SettingsPageSkeleton v-if="!canManageSettings || (loading && !initialLoaded)" />

    <template v-else>
      <div
        v-if="requestError && !loading"
        class="max-w-[620px]"
      >
        <RequestErrorCard
          title="Failed to load settings"
          :message="requestError"
          @retry="retryLoadSettings"
        />
      </div>

      <SettingsForm
        v-else
        v-model:workspace-name="form.workspaceName"
        v-model:default-hourly-rate="form.defaultHourlyRate"
        v-model:currency="form.currency"
        v-model:time-rounding-step-minutes="form.timeRoundingStepMinutes"
        v-model:time-zone="form.timeZone"
        :can-save="canSave"
        :currency-options="currencyOptions"
        :field-errors="fieldErrors"
        :is-dirty="isDirty"
        :saving="saving"
        :time-zone-options="timeZoneOptions"
        @cancel="resetForm"
        @save="saveSettings"
      >
        <template #after-card>
          <SettingsInvoiceDefaults
            v-if="settingsData.settings.value"
            :profile="settingsData.settings.value.billingProfile"
            :scope="scope"
          />
          <SettingsGitHubAccountCard
            :connection="githubConnection.connection.value"
            :is-initial-loading="githubConnection.isInitialLoading.value"
            :profile-href="githubProfileHref"
            :request-error="githubConnection.requestError.value"
            @retry="githubConnection.retryLoad"
          />

          <p class="text-text-muted px-6 text-xs">
            Manage workspace organizations from the
            <RouterLink
              :to="{ name: routeNames.projects }"
              class="text-brand underline"
              data-testid="settings-github-workspace-projects-link"
            >Projects page</RouterLink>.
          </p>
        </template>
      </SettingsForm>
    </template>
  </div>
</template>
