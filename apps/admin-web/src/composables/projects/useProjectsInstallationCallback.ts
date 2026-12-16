import {
  shallowRef,
  watch,
  type Ref,
  type ShallowRef,
} from 'vue';

interface UseProjectsInstallationCallbackOptions {
  canAccessProjects: Ref<boolean>;
  completeSetup: (state: string, installationId: string) => Promise<void>;
  onCallbackComplete?: () => void;
}

export function useProjectsInstallationCallback({
  canAccessProjects,
  completeSetup,
  onCallbackComplete,
}: UseProjectsInstallationCallbackOptions): {
  handledInstallationCallback: ShallowRef<boolean>;
} {
  const handledInstallationCallback = shallowRef(false);

  watch(
    canAccessProjects,
    async (canAccess) => {
      const callbackUrl = new URL(window.location.href);
      const state = callbackUrl.searchParams.get('state');
      const installationId = callbackUrl.searchParams.get('installation_id');
      if (
        handledInstallationCallback.value ||
        !canAccess ||
        !state ||
        !installationId
      ) {
        return;
      }

      handledInstallationCallback.value = true;
      try {
        await completeSetup(state, installationId);
      } finally {
        callbackUrl.searchParams.delete('state');
        callbackUrl.searchParams.delete('installation_id');
        window.history.replaceState(
          {},
          '',
          `${callbackUrl.pathname}${callbackUrl.search}${callbackUrl.hash}`,
        );
        onCallbackComplete?.();
      }
    },
    { immediate: true },
  );

  return { handledInstallationCallback };
}
