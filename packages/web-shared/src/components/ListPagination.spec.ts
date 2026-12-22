import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";

import ListPagination from "./ListPagination.vue";

interface PaginatorSlotProps {
  first: number;
  last: number;
  rows: number;
  page: number;
  pageCount: number;
  pageLinks: number[];
  totalRecords: number;
  changePageCallback: (page: number) => void;
  firstPageCallback: () => void;
  lastPageCallback: () => void;
  prevPageCallback: () => void;
  nextPageCallback: () => void;
  rowChangeCallback: () => void;
}

const PaginatorStub = defineComponent({
  name: "Paginator",
  props: {
    first: { type: Number, required: true },
    rows: { type: Number, required: true },
    totalRecords: { type: Number, required: true },
    alwaysShow: { type: Boolean, default: false },
  },
  emits: ["page"],
  setup(props, { slots, emit }) {
    return () => {
      const pageCount = Math.ceil(props.totalRecords / props.rows);
      const page = Math.floor(props.first / props.rows);
      const visible = props.totalRecords > 0 && (pageCount > 1 || props.alwaysShow);
      if (!visible) return null;

      const emitPage = (pageIndex: number) =>
        emit("page", {
          page: pageIndex,
          first: pageIndex * props.rows,
          rows: props.rows,
          pageCount,
          totalRecords: props.totalRecords,
        });

      const slotProps: PaginatorSlotProps = {
        first: props.first + 1,
        last: Math.min(props.first + props.rows, props.totalRecords),
        rows: props.rows,
        page,
        pageCount,
        pageLinks: [],
        totalRecords: props.totalRecords,
        changePageCallback: emitPage,
        firstPageCallback: () => emitPage(0),
        lastPageCallback: () => emitPage(pageCount - 1),
        prevPageCallback: () => emitPage(page - 1),
        nextPageCallback: () => emitPage(page + 1),
        rowChangeCallback: () => undefined,
      };

      return h("div", { "data-testid": "paginator-stub" }, slots.container?.(slotProps as never));
    };
  },
});

type MountProps = {
  currentPage?: number;
  rowsPerPage?: number;
  totalRecords?: number;
  disabled?: boolean;
  alwaysShow?: boolean;
  viewport?: "mobile" | "desktop";
};

function installMatchMedia(matches: boolean): void {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const mediaQueryList = {
    addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
      listeners.add(listener);
    },
    addListener: (listener: (event: { matches: boolean }) => void) => {
      listeners.add(listener);
    },
    dispatchEvent: vi.fn(),
    matches,
    media: "(max-width: 639px)",
    onchange: null,
    removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
      listeners.delete(listener);
    },
    removeListener: (listener: (event: { matches: boolean }) => void) => {
      listeners.delete(listener);
    },
  };
  vi.stubGlobal("matchMedia", vi.fn(() => mediaQueryList));
}

function mountListPagination(props: MountProps = {}) {
  if (props.viewport === "mobile") {
    installMatchMedia(true);
  } else if (props.viewport === "desktop") {
    installMatchMedia(false);
  }

  return mount(ListPagination, {
    props: { currentPage: 1, rowsPerPage: 20, totalRecords: 100, ...props },
    global: { stubs: { Paginator: PaginatorStub } },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function pageButtons(wrapper: ReturnType<typeof mountListPagination>) {
  return wrapper.findAll("button[data-testid='page-button']");
}

function arrowButtons(wrapper: ReturnType<typeof mountListPagination>) {
  return wrapper.findAll("button[aria-label]");
}

describe("ListPagination", () => {
  it("renders page items with ellipses for 20 pages", () => {
    const wrapper = mountListPagination({ currentPage: 5, rowsPerPage: 1, totalRecords: 20 });
    const stub = wrapper.get('[data-testid="paginator-stub"]');

    const rendered = stub
      .findAll("button[data-testid='page-button']")
      .map((button) => button.text());
    const ellipses = stub.findAll("span[aria-hidden='true']").filter((span) => span.text() === "…");

    expect(rendered).toEqual(["1", "4", "5", "6", "20"]);
    expect(ellipses.length).toBe(2);
  });

  it("renders all pages without ellipses when totalPages <= 7", () => {
    const wrapper = mountListPagination({ currentPage: 4, rowsPerPage: 1, totalRecords: 7 });
    const stub = wrapper.get('[data-testid="paginator-stub"]');

    const rendered = stub
      .findAll("button[data-testid='page-button']")
      .map((button) => button.text());

    expect(rendered).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(stub.text()).not.toContain("…");
  });

  it("is visible when totalPages > 1 even without alwaysShow", () => {
    const wrapper = mountListPagination({ currentPage: 1, rowsPerPage: 5, totalRecords: 100 });

    expect(wrapper.find('[data-testid="paginator-stub"]').exists()).toBe(true);
  });

  it("is hidden when totalPages <= 1 and alwaysShow is false", () => {
    const wrapper = mountListPagination({ rowsPerPage: 20, totalRecords: 20 });

    expect(wrapper.find('[data-testid="paginator-stub"]').exists()).toBe(false);
  });

  it("is visible when totalPages <= 1 and alwaysShow is true", () => {
    const wrapper = mountListPagination({ rowsPerPage: 20, totalRecords: 20, alwaysShow: true });

    expect(wrapper.find('[data-testid="paginator-stub"]').exists()).toBe(true);
  });

  it("uses 44px height touch targets for all buttons", () => {
    const wrapper = mountListPagination();

    for (const button of wrapper.findAll("button")) {
      expect(button.classes()).toContain("h-11");
      expect(button.classes()).toContain("sm:w-11");
      expect(button.classes()).toContain("shrink-0");
    }
  });

  it("uses a compact 36px button width on mobile", () => {
    const wrapper = mountListPagination({ viewport: "mobile" });

    for (const button of wrapper.findAll("button")) {
      expect(button.classes()).toContain("w-9");
    }
  });

  it("disables first/prev at page 1 and next/last at the last page", () => {
    const wrapper = mountListPagination({ currentPage: 1, rowsPerPage: 1, totalRecords: 5 });
    const arrows = arrowButtons(wrapper);
    const first = arrows.find((button) => button.attributes("aria-label") === "First page");
    const prev = arrows.find((button) => button.attributes("aria-label") === "Previous page");
    const next = arrows.find((button) => button.attributes("aria-label") === "Next page");
    const last = arrows.find((button) => button.attributes("aria-label") === "Last page");

    expect(first?.attributes("disabled")).toBeDefined();
    expect(prev?.attributes("disabled")).toBeDefined();
    expect(next?.attributes("disabled")).toBeUndefined();
    expect(last?.attributes("disabled")).toBeUndefined();

    const atLast = mountListPagination({ currentPage: 5, rowsPerPage: 1, totalRecords: 5 });
    const lastArrows = arrowButtons(atLast);
    const lastNext = lastArrows.find((button) => button.attributes("aria-label") === "Next page");
    const lastLast = lastArrows.find((button) => button.attributes("aria-label") === "Last page");

    expect(lastNext?.attributes("disabled")).toBeDefined();
    expect(lastLast?.attributes("disabled")).toBeDefined();
  });

  it("disables all buttons when disabled is true", () => {
    const wrapper = mountListPagination({ disabled: true, rowsPerPage: 1, totalRecords: 5 });

    const buttons = wrapper.findAll("button");
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.attributes("disabled")).toBeDefined();
    }
  });

  it("emits update:page with a 1-based page number when a page button is clicked", async () => {
    const wrapper = mountListPagination({ currentPage: 1, rowsPerPage: 1, totalRecords: 5 });

    await pageButtons(wrapper)[2].trigger("click");

    expect(wrapper.emitted("update:page")).toEqual([[3]]);
  });

  it("emits update:page for arrow callbacks using 1-based pages", async () => {
    const wrapper = mountListPagination({ currentPage: 2, rowsPerPage: 1, totalRecords: 5 });
    const next = arrowButtons(wrapper).find(
      (button) => button.attributes("aria-label") === "Next page",
    );

    await next?.trigger("click");

    expect(wrapper.emitted("update:page")).toEqual([[3]]);
  });

  it("does not emit update:page when disabled", async () => {
    const wrapper = mountListPagination({
      disabled: true,
      currentPage: 2,
      rowsPerPage: 1,
      totalRecords: 5,
    });
    const next = arrowButtons(wrapper).find(
      (button) => button.attributes("aria-label") === "Next page",
    );

    await next?.trigger("click");

    expect(wrapper.emitted("update:page")).toBeUndefined();
  });

  it("clamps first when currentPage exceeds totalPages", () => {
    const wrapper = mountListPagination({ currentPage: 10, rowsPerPage: 20, totalRecords: 50 });

    expect(wrapper.get("[data-testid='list-pagination'] span").text()).toContain(
      "Showing 41–50 of 50",
    );
  });

  it("shows the current page report text", () => {
    const wrapper = mountListPagination({ currentPage: 3, rowsPerPage: 20, totalRecords: 100 });

    expect(wrapper.get("[data-testid='list-pagination'] span").text()).toBe("Showing 41–60 of 100");
  });

  it("marks ellipses as non-interactive", () => {
    const wrapper = mountListPagination({ currentPage: 5, rowsPerPage: 1, totalRecords: 20 });
    const ellipses = wrapper
      .findAll("span[aria-hidden='true']")
      .filter((span) => span.text() === "…");

    expect(ellipses.length).toBe(2);
    for (const ellipsis of ellipses) {
      expect(ellipsis.element.tagName).toBe("SPAN");
    }
  });

  it("marks the current page button with aria-current", () => {
    const wrapper = mountListPagination({ currentPage: 3, rowsPerPage: 1, totalRecords: 5 });

    const current = pageButtons(wrapper).find((button) => button.text() === "3");

    expect(current?.attributes("aria-current")).toBe("page");
  });

  it("layouts controls in a single non-wrapping row", () => {
    const wrapper = mountListPagination();
    const container = wrapper.get("[data-testid='list-pagination']");
    const row = container.get("div");
    const rowClasses = String(row.attributes("class"));

    expect(rowClasses).toContain("flex-nowrap");
    expect(rowClasses).toContain("overflow-x-auto");
    expect(String(container.attributes("class"))).not.toContain("flex-wrap");
  });

  it("renders the desktop layout contract: counter left, controls right in one full-width row", () => {
    const wrapper = mountListPagination();
    const container = wrapper.get("[data-testid='list-pagination']");
    const containerClasses = container.classes();
    const counterClasses = container.get("span").classes();
    const controlsRowClasses = container.get("div").classes();

    expect(containerClasses).toContain("flex");
    expect(containerClasses).toContain("w-full");
    expect(containerClasses).toContain("sm:flex-row");
    expect(containerClasses).toContain("sm:justify-between");
    expect(counterClasses).toContain("sm:text-left");
    expect(counterClasses).toContain("sm:whitespace-nowrap");
    expect(counterClasses).not.toContain("sm:mr-auto");
    expect(counterClasses).not.toContain("sm:inline");
    expect(controlsRowClasses).toContain("sm:min-w-0");
    expect(controlsRowClasses).toContain("overflow-x-auto");
    expect(controlsRowClasses).toContain("sm:[justify-content:safe_end]");
    expect(controlsRowClasses).not.toContain("sm:overflow-visible");
  });

  it("renders the mobile layout contract: counter stacked and centered above the controls", () => {
    const wrapper = mountListPagination();
    const container = wrapper.get("[data-testid='list-pagination']");
    const containerClasses = container.classes();
    const counterClasses = container.get("span").classes();
    const controlsRowClasses = container.get("div").classes();

    expect(containerClasses).toContain("flex-col");
    expect(counterClasses).toContain("text-center");
    expect(counterClasses).toContain("pb-1");
    expect(controlsRowClasses).toContain("flex");
    expect(controlsRowClasses).toContain("[justify-content:safe_center]");
  });

  it("renders compact page items on mobile for 20 pages", () => {
    const wrapper = mountListPagination({
      viewport: "mobile",
      currentPage: 10,
      rowsPerPage: 1,
      totalRecords: 20,
    });
    const rendered = pageButtons(wrapper).map((button) => button.text());
    const ellipses = wrapper
      .findAll("span[aria-hidden='true']")
      .filter((span) => span.text() === "…");

    expect(rendered).toEqual(["1", "10", "20"]);
    expect(ellipses.length).toBe(2);
  });

  it("renders all pages on mobile when totalPages <= 5", () => {
    const wrapper = mountListPagination({
      viewport: "mobile",
      currentPage: 3,
      rowsPerPage: 1,
      totalRecords: 5,
    });

    expect(pageButtons(wrapper).map((button) => button.text())).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    expect(wrapper.text()).not.toContain("…");
  });

  it("renders compact page items on mobile for 6 pages", () => {
    const wrapper = mountListPagination({
      viewport: "mobile",
      currentPage: 3,
      rowsPerPage: 1,
      totalRecords: 6,
    });
    const rendered = pageButtons(wrapper).map((button) => button.text());
    const ellipses = wrapper
      .findAll("span[aria-hidden='true']")
      .filter((span) => span.text() === "…");

    expect(rendered).toEqual(["1", "2", "3", "6"]);
    expect(ellipses.length).toBe(1);
  });

  it("desktop renders wider page window for 20 pages", () => {
    const wrapper = mountListPagination({
      viewport: "desktop",
      currentPage: 5,
      rowsPerPage: 1,
      totalRecords: 20,
    });
    const rendered = pageButtons(wrapper).map((button) => button.text());
    const ellipses = wrapper
      .findAll("span[aria-hidden='true']")
      .filter((span) => span.text() === "…");

    expect(rendered).toEqual(["1", "4", "5", "6", "20"]);
    expect(ellipses.length).toBe(2);
  });
});
