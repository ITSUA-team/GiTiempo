import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import { computed, ref, type Component } from "vue";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type {
  CurrentUserWorkspaceMembershipListResponse,
  UpdateUserInput,
  UserResponse,
} from "@gitiempo/shared";

import {
  resetAuthRuntimeForTesting,
  setAuthRuntimeForTesting,
  type AuthRuntime,
} from "@/services/auth-runtime";
import { useAuthStore } from "@/stores/auth";

const toastAddSpy = vi.fn();
const mountedWrappers: Array<{ unmount: () => void }> = [];
const githubCardState = ref<
  "connected" | "connecting" | "disconnected" | "loading" | "request-error"
>("connected");
const githubCardConnection = ref({
  account: {
    avatarUrl: null,
    connectedAt: "2026-05-01T10:15:00.000Z",
    githubUserId: "123456",
    login: "alexeytsukanov",
    updatedAt: "2026-05-04T08:45:00.000Z",
  },
  capabilities: { organizationDiscovery: "ready", personalData: "ready" },
  disconnect: "allowed",
  oauth: { missingScopes: [], status: "authorized" },
  status: "connected",
} as const);
const githubCardRequestErrorMessage = ref<string | null>(null);
const githubCardRefresh = vi.fn(async () => undefined);
const useProfileGithubConnectionMock = vi.hoisted(() => vi.fn());
let ProfileView: Component;

function createUserProfile(overrides: Partial<UserResponse> = {}): UserResponse {
  return {
    avatarUrl: null,
    canViewInvoices: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    displayName: "Alexey Tsukanov",
    email: "alexey@example.com",
    id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
    role: "member",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

vi.mock("primevue/usetoast", () => ({
  useToast: () => ({ add: toastAddSpy }),
}));

vi.mock("@/composables/profile/useProfileGithubConnection", () => ({
  useProfileGithubConnection: useProfileGithubConnectionMock,
}));

function createRuntimeMock(overrides?: Partial<AuthRuntime>): AuthRuntime {
  const currentUser = createUserProfile();
  const workspaceMemberships: CurrentUserWorkspaceMembershipListResponse = {
    items: [
      {
        isCurrent: true,
        role: "member",
        workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001",
        workspaceName: "Workspace Alpha",
      },
    ],
  };

  return {
    getCurrentUser: async () => currentUser,
    listCurrentUserWorkspaces: async () => workspaceMemberships,
    loginWithFirebaseToken: async () => ({
      accessToken: "access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "refresh-token-next",
    }),
    logoutSession: async () => undefined,
    requestRegistrationEmail: async () => undefined,
    getRegistrationVerification: async () => ({
      email: "owner@example.com",
      expiresAt: "2026-01-02T00:00:00.000Z",
    }),
    completeRegistration: async () => ({
      accessToken: "registered-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "registered-refresh-token",
    }),
    refreshSession: async () => ({
      accessToken: "restored-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "restored-refresh-token",
    }),
    switchWorkspace: async () => ({
      accessToken: "switched-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "switched-refresh-token",
    }),
    signInWithEmailPassword: async () => "firebase-email-token",
    signInWithGoogle: async () => "firebase-google-token",
    exchangeGithubSession: async () => ({ accessToken: "github-access-token", accessTokenExpiresIn: 900, refreshToken: "github-refresh-token" }),
    signOutIdentityProvider: async () => undefined,
    requestPasswordReset: async () => undefined,
    verifyPasswordResetCode: async () => "user@example.com",
    confirmPasswordReset: async () => undefined,
    updateCurrentUser: async (_accessToken, input: UpdateUserInput) => ({
      ...currentUser,
      ...input,
      updatedAt: "2026-01-02T00:00:00.000Z",
    }),
    ...overrides,
  };
}

async function mountProfileView(options: {
  profile?: UserResponse | null;
  renderGithubCard?: boolean;
} = {}) {
  const pinia = createPinia();

  setActivePinia(pinia);

  const authStore = useAuthStore();
  authStore.accessToken = "access-token";
  authStore.profile = "profile" in options
    ? options.profile ?? null
    : createUserProfile();

  const wrapper = mount(ProfileView, {
    global: {
      plugins: [pinia, PrimeVue],
      stubs: {
        Avatar: {
          props: ["image", "label", "pt"],
          emits: ["error"],
          template: `
            <div data-testid="profile-avatar">
              <img
                v-if="image"
                data-testid="profile-avatar-image"
                :class="pt?.image?.class"
                :src="image"
                @error="$emit('error', $event)"
              >
              <template v-else>{{ label }}</template>
            </div>
          `,
        },
        Button: {
          props: ["disabled", "label", "loading"],
          emits: ["click"],
          template:
            '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\')">{{ label }}</button>',
        },
        ...(options.renderGithubCard
          ? {}
          : {
              ProfileGithubConnectionCard: {
                template: '<section data-testid="profile-github-section">GitHub Connection</section>',
              },
            }),
        Skeleton: { template: '<div data-testid="profile-skeleton" />' },
        SurfaceCard: { template: "<section><slot /></section>" },
      },
    },
  });

  mountedWrappers.push(wrapper);

  return {
    authStore,
    wrapper,
  };
}

describe("ProfileView", () => {
  beforeAll(async () => {
    vi.stubEnv("TZ", "Europe/Kiev");
    ProfileView = (await import("./ProfileView.vue")).default;
  }, 20_000);

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    resetAuthRuntimeForTesting();
    setAuthRuntimeForTesting(createRuntimeMock());
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    toastAddSpy.mockClear();
    useProfileGithubConnectionMock.mockClear();
    githubCardState.value = "connected";
    githubCardConnection.value = {
      account: {
        avatarUrl: null,
        connectedAt: "2026-05-01T10:15:00.000Z",
        githubUserId: "123456",
        login: "alexeytsukanov",
        updatedAt: "2026-05-04T08:45:00.000Z",
      },
      capabilities: { organizationDiscovery: "ready", personalData: "ready" },
      disconnect: "allowed",
      oauth: { missingScopes: [], status: "authorized" },
      status: "connected",
    };
    githubCardRequestErrorMessage.value = null;
    githubCardRefresh.mockClear();
    useProfileGithubConnectionMock.mockImplementation(() => ({
      authorizePersonalData: vi.fn(),
      connect: vi.fn(),
      connection: computed(() => githubCardConnection.value),
      isAuthorizingPersonalData: computed(() => false),
      isConnecting: computed(() => false),
      isDisconnecting: computed(() => false),
      refreshConnectionStatus: githubCardRefresh,
      requestDisconnect: vi.fn(),
      requestErrorMessage: computed(() => githubCardRequestErrorMessage.value),
      state: computed(() => githubCardState.value),
    }));
  });

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount();
    }
  });

  it("associates the visible profile labels with the real inputs", async () => {
    const { wrapper } = await mountProfileView();

    const displayName = wrapper.get<HTMLInputElement>(
      '[data-testid="profile-display-name-input"]',
    );
    const email = wrapper.get<HTMLInputElement>(
      '[data-testid="profile-email-input"]',
    );

    expect(
      Array.from(displayName.element.labels ?? [], (label) => label.textContent?.trim()),
    ).toEqual(["Display name"]);
    expect(
      Array.from(email.element.labels ?? [], (label) => label.textContent?.trim()),
    ).toEqual(["Email"]);
    expect(email.element.disabled).toBe(true);
  });

  it("renders the stored avatar image in the account card", async () => {
    const { wrapper } = await mountProfileView({
      profile: createUserProfile({
        avatarUrl: "https://cdn.example.test/member.png",
      }),
    });

    const image = wrapper.get('[data-testid="profile-avatar-image"]');

    expect(image.attributes("src")).toBe("https://cdn.example.test/member.png");
    expect(wrapper.get('[data-testid="profile-account-avatar"]').text()).not.toContain("AT");
  });

  it("crops a non-square avatar to the circle instead of distorting it", async () => {
    const { wrapper } = await mountProfileView({
      profile: createUserProfile({
        avatarUrl: "https://cdn.example.test/wide.png",
      }),
    });

    const imageClass =
      wrapper.get('[data-testid="profile-avatar-image"]').attributes("class") ?? "";

    expect(imageClass).toContain("object-cover");
    expect(imageClass).toContain("size-full");
  });

  it("falls back to initials when the account card has no avatar", async () => {
    const { wrapper } = await mountProfileView({
      profile: createUserProfile({ avatarUrl: null }),
    });

    expect(wrapper.find('[data-testid="profile-avatar-image"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="profile-account-avatar"]').text()).toBeTruthy();
  });

  it("falls back to initials when the account card avatar fails to load", async () => {
    const { wrapper } = await mountProfileView({
      profile: createUserProfile({
        avatarUrl: "https://cdn.example.test/broken.png",
      }),
    });

    await wrapper.get('[data-testid="profile-avatar-image"]').trigger("error");

    expect(wrapper.find('[data-testid="profile-avatar-image"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="profile-account-avatar"]').text()).toBeTruthy();
  });

  it("renders full profile skeletons while the profile prerequisite loads", async () => {
    const { wrapper } = await mountProfileView({ profile: null });

    expect(wrapper.find('[data-testid="profile-loading"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="profile-form-loading"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="profile-github-loading"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="profile-display-name-input"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="profile-email-input"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="profile-github-section"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("Alexey Tsukanov");
    expect(wrapper.text()).not.toContain("GitHub Connection");
    expect(useProfileGithubConnectionMock).not.toHaveBeenCalled();
  });

  it("keeps page rendering independent from GitHub section state", async () => {
    const { wrapper } = await mountProfileView();

    expect(wrapper.find('[data-testid="profile-loading"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="profile-display-name-input"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="profile-email-input"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="profile-github-section"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("Alexey Tsukanov");
    expect(wrapper.text()).toContain("GitHub Connection");
    expect(useProfileGithubConnectionMock).not.toHaveBeenCalled();
  });

  it("wires the identity form without a duplicate sign-out action", async () => {
    const { wrapper } = await mountProfileView();
    const text = wrapper.text();

    expect(text).not.toContain("Manage your personal settings and session access.");
    expect(text).toContain("GitHub Connection");
    expect(text).not.toContain("Avatar");
    expect(wrapper.find('[data-testid="profile-signout"]').exists()).toBe(false);
  });

  it("saves a new display name, updates the rendered identity, without a redundant success toast", async () => {
    const { authStore, wrapper } = await mountProfileView();

    await wrapper.get('[data-testid="profile-display-name-input"]').setValue("Alexey Updated");
    await wrapper.get('[data-testid="profile-save"]').trigger("click");
    await flushPromises();

    expect(authStore.profile?.displayName).toBe("Alexey Updated");
    expect(toastAddSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "success",
        summary: "Profile saved",
      }),
    );
  });

  it("keeps the identity form retryable when saving fails", async () => {
    setAuthRuntimeForTesting(
      createRuntimeMock({
        updateCurrentUser: async () => {
          throw new Error("Display name update failed");
        },
      }),
    );

    const { wrapper } = await mountProfileView();

    await wrapper.get('[data-testid="profile-display-name-input"]').setValue("Alexey Retry");
    await wrapper.get('[data-testid="profile-save"]').trigger("click");
    await flushPromises();

    expect(toastAddSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "Please try again.",
        severity: "error",
        summary: "Could not save profile",
      }),
    );
    expect(console.error).toHaveBeenCalledWith("Could not save profile", {
      context: { action: "save-profile", feature: "profile" },
      error: expect.any(Error),
    });
    expect((wrapper.get('[data-testid="profile-display-name-input"]').element as HTMLInputElement).value).toBe(
      "Alexey Retry",
    );
  });

  it("restores the persisted display name when canceling dirty edits", async () => {
    const { wrapper } = await mountProfileView();

    await wrapper.get('[data-testid="profile-display-name-input"]').setValue("Alexey Dirty");
    await wrapper.get('[data-testid="profile-cancel"]').trigger("click");

    expect((wrapper.get('[data-testid="profile-display-name-input"]').element as HTMLInputElement).value).toBe(
      "Alexey Tsukanov",
    );
  });

  it("keeps dirty display-name edits when the profile refreshes externally", async () => {
    const { authStore, wrapper } = await mountProfileView();

    await wrapper.get('[data-testid="profile-display-name-input"]').setValue("Alexey Draft");
    authStore.profile = {
      ...authStore.profile!,
      displayName: "Alexey Server Refresh",
      updatedAt: "2026-01-03T00:00:00.000Z",
    };
    await flushPromises();

    expect(
      (wrapper.get('[data-testid="profile-display-name-input"]').element as HTMLInputElement).value,
    ).toBe("Alexey Draft");
  });

  it("keeps profile edits available when the embedded GitHub status refresh fails", async () => {
    githubCardState.value = "request-error";
    githubCardConnection.value = null as never;
    githubCardRequestErrorMessage.value = "GitHub status is temporarily unavailable.";
    githubCardRefresh.mockResolvedValueOnce(undefined);

    const { wrapper } = await mountProfileView({ renderGithubCard: true });
    await wrapper.get('[data-testid="profile-display-name-input"]').setValue("Alexey Draft");
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "Retry")
      ?.trigger("click");
    await flushPromises();

    expect(githubCardRefresh).toHaveBeenCalledOnce();
    expect(
      (wrapper.get('[data-testid="profile-display-name-input"]').element as HTMLInputElement).value,
    ).toBe("Alexey Draft");
    expect(wrapper.text()).toContain("GitHub status is temporarily unavailable.");
  });
});
