import { defineComponent, nextTick, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

import { useProjectsInstallationCallback } from './useProjectsInstallationCallback';

const originalHref = window.location.href;

function createDeferred<T>() {
  const deferred = {} as { promise: Promise<T>; resolve: (..._args: [T]) => void };

  deferred.promise = new Promise<T>((res) => {
    deferred.resolve = res;
  });

  return deferred;
}

interface MountCallbackOptions {
  canAccess?: boolean;
  completeSetup?: Mock<(state: string, installationId: string) => Promise<void>>;
  href?: string;
  onCallbackComplete?: () => void | null;
}

function mountCallback(options: MountCallbackOptions = {}) {
  window.history.replaceState({}, '', options.href ?? '/');

  const canAccess = ref(options.canAccess ?? false);
  let result!: ReturnType<typeof useProjectsInstallationCallback>;

  mount(
    defineComponent({
      setup() {
        result = useProjectsInstallationCallback({
          canAccessProjects: canAccess,
          completeSetup:
            options.completeSetup ?? vi.fn().mockResolvedValue(undefined),
          ...(options.onCallbackComplete
            ? { onCallbackComplete: options.onCallbackComplete }
            : {}),
        });

        return () => null;
      },
    }),
  );

  return {
    canAccess,
    handledInstallationCallback: result.handledInstallationCallback,
  };
}

describe('useProjectsInstallationCallback', () => {
  afterEach(() => {
    const restored = new URL(originalHref);
    window.history.replaceState(
      {},
      '',
      `${restored.pathname}${restored.search}${restored.hash}`,
    );
  });

  it('completes the installation setup from the URL params and cleans them up', async () => {
    const onCallbackComplete = vi.fn();
    const completeSetup =
      vi.fn<(state: string, installationId: string) => Promise<void>>()
        .mockResolvedValue(undefined);
    const { handledInstallationCallback } = mountCallback({
      canAccess: true,
      completeSetup,
      href: `/?state=5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d&installation_id=456`,
      onCallbackComplete,
    });

    await flushPromises();

    expect(completeSetup).toHaveBeenCalledWith(
      '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
      '456',
    );
    expect(handledInstallationCallback.value).toBe(true);
    expect(window.location.search).not.toContain('state');
    expect(window.location.search).not.toContain('installation_id');
    expect(onCallbackComplete).toHaveBeenCalledTimes(1);
  });

  it('strips the callback params only after the setup call settles', async () => {
    const deferred = createDeferred<void>();
    const onCallbackComplete = vi.fn();
    const completeSetup =
      vi.fn<(state: string, installationId: string) => Promise<void>>()
        .mockReturnValueOnce(deferred.promise);
    mountCallback({
      canAccess: true,
      completeSetup,
      href: '/?state=abc&installation_id=9',
      onCallbackComplete,
    });

    await flushPromises();

    expect(window.location.search).toContain('installation_id=9');
    expect(onCallbackComplete).not.toHaveBeenCalled();

    deferred.resolve();
    await flushPromises();

    expect(window.location.search).not.toContain('installation_id=9');
    expect(window.location.search).not.toContain('state');
    expect(onCallbackComplete).toHaveBeenCalledTimes(1);
  });

  it('does not fire when the installation callback has no state param', async () => {
    const onCallbackComplete = vi.fn();
    const completeSetup =
      vi.fn<(state: string, installationId: string) => Promise<void>>()
        .mockResolvedValue(undefined);
    const { handledInstallationCallback } = mountCallback({
      canAccess: true,
      completeSetup,
      href: '/?installation_id=456',
      onCallbackComplete,
    });

    await flushPromises();

    expect(completeSetup).not.toHaveBeenCalled();
    expect(handledInstallationCallback.value).toBe(false);
    expect(window.location.search).toContain('installation_id=456');
    expect(onCallbackComplete).not.toHaveBeenCalled();
  });

  it('waits for project access before completing the installation callback', async () => {
    const completeSetup =
      vi.fn<(state: string, installationId: string) => Promise<void>>()
        .mockResolvedValue(undefined);
    const { canAccess, handledInstallationCallback } = mountCallback({
      canAccess: false,
      completeSetup,
      href: '/?state=abc&installation_id=9',
    });

    await flushPromises();

    expect(completeSetup).not.toHaveBeenCalled();
    expect(handledInstallationCallback.value).toBe(false);

    canAccess.value = true;
    await flushPromises();

    expect(completeSetup).toHaveBeenCalledTimes(1);
    expect(completeSetup).toHaveBeenCalledWith('abc', '9');
    expect(handledInstallationCallback.value).toBe(true);
  });

  it('handles the callback only once across access changes', async () => {
    const completeSetup =
      vi.fn<(state: string, installationId: string) => Promise<void>>()
        .mockResolvedValue(undefined);
    const { canAccess } = mountCallback({
      canAccess: true,
      completeSetup,
      href: '/?state=abc&installation_id=9',
    });

    await flushPromises();
    expect(completeSetup).toHaveBeenCalledTimes(1);

    canAccess.value = false;
    await nextTick();
    canAccess.value = true;
    await flushPromises();

    expect(completeSetup).toHaveBeenCalledTimes(1);
  });
});
