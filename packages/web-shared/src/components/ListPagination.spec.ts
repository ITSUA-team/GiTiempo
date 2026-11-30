import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import ListPagination from "./ListPagination.vue";

const PaginatorStub = {
  name: "Paginator",
  emits: ["page"],
  props: [
    "first",
    "rows",
    "totalRecords",
    "pageLinkSize",
    "alwaysShow",
    "disabled",
    "template",
    "currentPageReportTemplate",
    "pt",
  ],
  template: `
    <div
      :data-first="first ?? 0"
      :data-rows="rows ?? 0"
      :data-total-records="totalRecords ?? 0"
      :data-page-link-size="pageLinkSize ?? 0"
      :data-always-show="String(alwaysShow === true)"
      :data-disabled="String(disabled === true)"
      :data-template="template ?? ''"
      :data-pt-first="pt?.first ?? ''"
      :data-pt-prev="pt?.prev ?? ''"
      :data-pt-next="pt?.next ?? ''"
      :data-pt-last="pt?.last ?? ''"
      :data-pt-page="pt?.page ?? ''"
      data-testid="paginator-stub"
      @click="$emit('page', { page: 2, first: 40, rows: 20 })"
    />
  `,
};

function installMatchMedia(matches: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const mql = {
    addEventListener: vi.fn((event: string, listener: (event: MediaQueryListEvent) => void) => {
      if (event === "change") listeners.add(listener);
    }),
    removeEventListener: vi.fn((event: string, listener: (event: MediaQueryListEvent) => void) => {
      if (event === "change") listeners.delete(listener);
    }),
    dispatchEvent: vi.fn(),
    matches,
    media: "",
    onchange: null,
    } as unknown as MediaQueryList;

  vi.stubGlobal("matchMedia", vi.fn(() => mql));

  return {
    setMatches(next: boolean) {
      (mql as { matches: boolean }).matches = next;
      const event = { matches: next } as MediaQueryListEvent;
      for (const listener of listeners) listener(event);
    },
  };
}

function mountListPagination(props: Record<string, unknown> = {}) {
  return mount(ListPagination, {
    props: { currentPage: 1, rowsPerPage: 20, totalRecords: 100, ...props },
    global: { stubs: { Paginator: PaginatorStub } },
  });
}

describe("ListPagination", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("passes the correct first, rows, and totalRecords to Paginator", () => {
    installMatchMedia(false);

    const wrapper = mountListPagination({ currentPage: 3, totalRecords: 100 });
    const stub = wrapper.get('[data-testid="paginator-stub"]');

    expect(stub.attributes("data-first")).toBe("40");
    expect(stub.attributes("data-rows")).toBe("20");
    expect(stub.attributes("data-total-records")).toBe("100");
  });

  it("uses the unified template with CurrentPageReport, all four arrows, and PageLinks", () => {
    installMatchMedia(false);

    const wrapper = mountListPagination();
    const stub = wrapper.get('[data-testid="paginator-stub"]');

    expect(stub.attributes("data-template")).toBe(
      "CurrentPageReport FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink",
    );
  });

  it("uses pageLinkSize 5 on desktop", () => {
    installMatchMedia(false);

    const wrapper = mountListPagination();

    expect(wrapper.get('[data-testid="paginator-stub"]').attributes("data-page-link-size")).toBe(
      "5",
    );
  });

  it("uses pageLinkSize 1 on mobile viewport and reacts to viewport changes", async () => {
    const controller = installMatchMedia(true);

    const wrapper = mountListPagination();

    expect(wrapper.get('[data-testid="paginator-stub"]').attributes("data-page-link-size")).toBe(
      "1",
    );

    controller.setMatches(false);
    await flushPromises();

    expect(wrapper.get('[data-testid="paginator-stub"]').attributes("data-page-link-size")).toBe(
      "5",
    );
  });

  it("emits update:page as a 1-based page number", async () => {
    installMatchMedia(false);

    const wrapper = mountListPagination();
    const stub = wrapper.get('[data-testid="paginator-stub"]');

    await stub.trigger("click");

    expect(wrapper.emitted("update:page")).toEqual([[3]]);
  });

  it("passes disabled and alwaysShow through to Paginator", () => {
    installMatchMedia(false);

    const wrapper = mountListPagination({ disabled: true, alwaysShow: true });
    const stub = wrapper.get('[data-testid="paginator-stub"]');

    expect(stub.attributes("data-disabled")).toBe("true");
    expect(stub.attributes("data-always-show")).toBe("true");
  });

  it("defaults disabled to false and alwaysShow to false", () => {
    installMatchMedia(false);

    const wrapper = mountListPagination();
    const stub = wrapper.get('[data-testid="paginator-stub"]');

    expect(stub.attributes("data-disabled")).toBe("false");
    expect(stub.attributes("data-always-show")).toBe("false");
  });

  it("applies 44px touch targets via pt", () => {
    installMatchMedia(false);

    const wrapper = mountListPagination();
    const stub = wrapper.get('[data-testid="paginator-stub"]');

    expect(stub.attributes("data-pt-first")).toContain("h-11");
    expect(stub.attributes("data-pt-first")).toContain("w-11");
    expect(stub.attributes("data-pt-prev")).toContain("h-11");
    expect(stub.attributes("data-pt-prev")).toContain("w-11");
    expect(stub.attributes("data-pt-next")).toContain("h-11");
    expect(stub.attributes("data-pt-next")).toContain("w-11");
    expect(stub.attributes("data-pt-last")).toContain("h-11");
    expect(stub.attributes("data-pt-last")).toContain("w-11");
    expect(stub.attributes("data-pt-page")).toContain("h-11");
  });

  it("clamps first to last page when currentPage exceeds totalPages", () => {
    installMatchMedia(false);

    const wrapper = mountListPagination({ currentPage: 10, rowsPerPage: 20, totalRecords: 50 });
    const stub = wrapper.get('[data-testid="paginator-stub"]');

    expect(stub.attributes("data-first")).toBe("40");
  });
});
