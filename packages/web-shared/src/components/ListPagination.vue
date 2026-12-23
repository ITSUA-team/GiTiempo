<script setup lang="ts">
import { computed } from "vue";
import Paginator from "primevue/paginator";
import type { PageState } from "primevue/paginator";

import { useIsMobileViewport } from "../viewport";

const props = withDefaults(
  defineProps<{
    currentPage: number;
    rowsPerPage: number;
    totalRecords: number;
    disabled?: boolean;
    alwaysShow?: boolean;
  }>(),
  {
    disabled: false,
    alwaysShow: false,
  },
);

const emit = defineEmits<{
  "update:page": [page: number];
}>();

const isMobile = useIsMobileViewport();

const totalPages = computed(() => Math.ceil(props.totalRecords / props.rowsPerPage));

const shouldAlwaysShow = computed(() => totalPages.value > 1 || props.alwaysShow);

const first = computed(() => {
  const lastPageFirst = Math.max(0, (totalPages.value - 1) * props.rowsPerPage);
  return Math.min((props.currentPage - 1) * props.rowsPerPage, lastPageFirst);
});

function range(start: number, end: number): number[] {
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

function buildPageItems(
  totalPages: number,
  currentPage: number,
  siblingCount: number,
  boundaryCount: number,
  maxDisplay: number,
): (number | null)[] {
  if (totalPages <= maxDisplay) {
    return range(1, totalPages);
  }

  const startPages = range(1, Math.min(boundaryCount, totalPages));
  const endPages = range(
    Math.max(totalPages - boundaryCount + 1, boundaryCount + 1),
    totalPages,
  );

  const siblingsStart = Math.max(
    Math.min(currentPage - siblingCount, totalPages - boundaryCount - siblingCount * 2 - 1),
    boundaryCount + 2,
  );
  const siblingsEnd = Math.min(
    Math.max(currentPage + siblingCount, boundaryCount + siblingCount * 2 + 2),
    totalPages - boundaryCount - 1,
  );

  const items: (number | null)[] = [...startPages];

  if (siblingsStart > boundaryCount + 2) {
    items.push(null);
  } else if (boundaryCount + 1 < totalPages - boundaryCount) {
    items.push(boundaryCount + 1);
  }

  items.push(...range(siblingsStart, siblingsEnd));

  if (siblingsEnd < totalPages - boundaryCount - 1) {
    items.push(null);
  } else if (totalPages - boundaryCount > boundaryCount) {
    items.push(totalPages - boundaryCount);
  }

  items.push(...endPages);
  return items;
}

const pageItems = computed<(number | null)[]>(() => {
  return isMobile.value
    ? buildPageItems(totalPages.value, props.currentPage, 0, 1, 5)
    : buildPageItems(totalPages.value, props.currentPage, 1, 1, 7);
});

function onPageChange(event: PageState): void {
  if (props.disabled) return;
  emit("update:page", event.page + 1);
}
</script>

<template>
  <Paginator
    :first="first"
    :rows="rowsPerPage"
    :total-records="totalRecords"
    :always-show="shouldAlwaysShow"
    :pt="{ root: 'bg-transparent shadow-none rounded-none p-0' }"
    @page="onPageChange"
  >
    <template #container="slotProps">
      <div
        v-if="totalRecords > 0"
        class="flex w-full flex-col sm:flex-row sm:items-center sm:justify-between"
        data-testid="list-pagination"
      >
        <span
          class="text-text-muted pb-1 text-center text-xs sm:pb-0 sm:text-left sm:whitespace-nowrap"
        >
          Showing {{ slotProps.first }}–{{ slotProps.last }} of {{ totalRecords }}
        </span>

        <div
          class="flex [scrollbar-width:none] flex-nowrap items-center [justify-content:safe_center] gap-0.5 overflow-x-auto pb-1 sm:min-w-0 sm:[justify-content:safe_end] sm:gap-1 sm:pb-0 [&::-webkit-scrollbar]:hidden"
        >
          <button
            type="button"
            class="text-text-muted inline-flex h-11 w-9 shrink-0 items-center justify-center rounded-sm bg-transparent transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-50 sm:w-11"
            :disabled="slotProps.page === 0 || disabled"
            aria-label="First page"
            @click="slotProps.firstPageCallback($event)"
          >
            <i
              class="pi pi-angle-double-left"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="text-text-muted inline-flex h-11 w-9 shrink-0 items-center justify-center rounded-sm bg-transparent transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-50 sm:w-11"
            :disabled="slotProps.page === 0 || disabled"
            aria-label="Previous page"
            @click="slotProps.prevPageCallback($event)"
          >
            <i
              class="pi pi-angle-left"
              aria-hidden="true"
            />
          </button>

          <template
            v-for="(item, index) in pageItems"
            :key="`page-item-${index}`"
          >
            <button
              v-if="item !== null"
              type="button"
              class="text-text-muted aria-[current=page]:bg-brand aria-[current=page]:text-text-inverse inline-flex h-11 w-9 shrink-0 items-center justify-center rounded-sm bg-transparent transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-50 sm:w-11"
              data-testid="page-button"
              :aria-current="item === slotProps.page + 1 ? 'page' : undefined"
              :disabled="disabled"
              @click="slotProps.changePageCallback(item - 1)"
            >
              {{ item }}
            </button>
            <span
              v-else
              class="text-text-muted inline-flex h-11 w-9 shrink-0 items-center justify-center sm:w-11"
              aria-hidden="true"
            >
              …
            </span>
          </template>

          <button
            type="button"
            class="text-text-muted inline-flex h-11 w-9 shrink-0 items-center justify-center rounded-sm bg-transparent transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-50 sm:w-11"
            :disabled="slotProps.page >= (slotProps.pageCount ?? 1) - 1 || disabled"
            aria-label="Next page"
            @click="slotProps.nextPageCallback($event)"
          >
            <i
              class="pi pi-angle-right"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="text-text-muted inline-flex h-11 w-9 shrink-0 items-center justify-center rounded-sm bg-transparent transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-50 sm:w-11"
            :disabled="slotProps.page >= (slotProps.pageCount ?? 1) - 1 || disabled"
            aria-label="Last page"
            @click="slotProps.lastPageCallback($event)"
          >
            <i
              class="pi pi-angle-double-right"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
    </template>
  </Paginator>
</template>
