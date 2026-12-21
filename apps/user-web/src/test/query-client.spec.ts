import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { focusManager, useQuery, useQueryClient } from "@tanstack/vue-query";

import { createAppQueryClient } from "../query-client";
import { createTestQueryClient, createTestQueryPlugin } from "./query-client";

// eslint-disable-next-line vue/one-component-per-file
const QueryProbe = defineComponent({
  name: "QueryProbe",
  setup() {
    const queryClient = useQueryClient();
    const query = useQuery({
      queryFn: async () => "ready",
      queryKey: ["query-smoke"],
    });

    return () =>
      h(
        "div",
        { "data-testid": "query-probe" },
        `${queryClient ? "client" : "missing"}:${query.data.value ?? "pending"}`,
      );
  },
});

describe("test QueryClient helper", () => {
  afterEach(() => {
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  });
  it("keeps app Query defaults aligned with 30-second query freshness", () => {
    const queryClient = createAppQueryClient();

    expect(queryClient.getDefaultOptions().queries?.retry).toBe(false);
    expect(queryClient.getDefaultOptions().queries?.staleTime).toBe(30_000);
    expect(
      queryClient.getDefaultOptions().queries?.refetchOnWindowFocus,
    ).toBe(false);
    expect(queryClient.getDefaultOptions().mutations?.retry).toBe(false);
  });

  it("provides an isolated QueryClient with retries disabled", async () => {
    const queryClient = createTestQueryClient();

    const wrapper = mount(QueryProbe, {
      global: {
        plugins: [createTestQueryPlugin(queryClient)],
      },
    });

    await flushPromises();

    expect(queryClient.getDefaultOptions().queries?.retry).toBe(false);
    expect(queryClient.getDefaultOptions().queries?.staleTime).toBe(30_000);
    expect(
      queryClient.getDefaultOptions().queries?.refetchOnWindowFocus,
    ).toBe(false);
    expect(queryClient.getDefaultOptions()).toEqual(createAppQueryClient().getDefaultOptions());
    expect(createTestQueryClient().getQueryData(["query-smoke"])).toBeUndefined();
    expect(wrapper.get('[data-testid="query-probe"]').text()).toBe(
      "client:ready",
    );
    wrapper.unmount();
    queryClient.clear();
  });
  it("reuses only successful ordinary reads for the same scope and filters until the freshness deadline", async () => {
    vi.useFakeTimers();
    const queryClient = createTestQueryClient();
    const fetchPage = vi.fn(async () => "ready");
    const mountQuery = (workspace: string, search: string) => mount(
      // eslint-disable-next-line vue/one-component-per-file
      defineComponent({
        setup() {
          const query = useQuery({
            queryKey: ["ordinary-page", workspace, search],
            queryFn: fetchPage,
          });
          return () => h("div", query.data.value);
        },
      }),
      { global: { plugins: [createTestQueryPlugin(queryClient)] } },
    );

    let wrapper = mountQuery("workspace-a", "");
    await flushPromises();
    expect(fetchPage).toHaveBeenCalledTimes(1);
    wrapper.unmount();

    await vi.advanceTimersByTimeAsync(29_999);
    wrapper = mountQuery("workspace-a", "");
    await flushPromises();
    expect(fetchPage).toHaveBeenCalledTimes(1);
    wrapper.unmount();

    await vi.advanceTimersByTimeAsync(1);
    wrapper = mountQuery("workspace-a", "");
    await flushPromises();
    expect(fetchPage).toHaveBeenCalledTimes(2);
    // Even stale queries do not automatically refetch on focus by default.
    await vi.advanceTimersByTimeAsync(30_000);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();
    expect(fetchPage).toHaveBeenCalledTimes(2);
    wrapper.unmount();

    wrapper = mountQuery("workspace-a", "new");
    await flushPromises();
    expect(fetchPage).toHaveBeenCalledTimes(3);
    wrapper.unmount();

    wrapper = mountQuery("workspace-b", "new");
    await flushPromises();
    expect(fetchPage).toHaveBeenCalledTimes(4);
    wrapper.unmount();
    queryClient.clear();
  });

});
