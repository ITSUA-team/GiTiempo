<script setup lang="ts">
import { computed } from "vue";
import Paginator from "primevue/paginator";
import type { PageState } from "primevue/paginator";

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

const totalPages = computed(() => Math.ceil(props.totalRecords / props.rowsPerPage));

const shouldAlwaysShow = computed(() => totalPages.value > 1 || props.alwaysShow);

const first = computed(() => {
  const lastPageFirst = Math.max(0, (totalPages.value - 1) * props.rowsPerPage);
  return Math.min((props.currentPage - 1) * props.rowsPerPage, lastPageFirst);
});

const pageItems = computed<(number | null)[]>(() => {
  if (totalPages.value <= 7) {
    return Array.from({ length: totalPages.value }, (_, index) => index + 1);
  }
  const items: (number | null)[] = [1];
  const windowStart = Math.max(2, props.currentPage - 1);
  const windowEnd = Math.min(totalPages.value - 1, props.currentPage + 1);
  if (windowStart > 2) items.push(null);
  for (let page = windowStart; page <= windowEnd; page += 1) items.push(page);
  if (windowEnd < totalPages.value - 1) items.push(null);
  items.push(totalPages.value);
  return items;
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
        class="flex flex-wrap items-center justify-center gap-1 sm:justify-end"
        data-testid="list-pagination"
      >
        <span
          class="text-text-muted w-full pb-1 text-center text-xs sm:mr-auto sm:w-auto sm:pb-0 sm:text-left"
        >
          Showing {{ slotProps.first }}–{{ slotProps.last }} of {{ totalRecords }}
        </span>

        <button
          type="button"
          class="text-text-muted inline-flex h-11 w-11 items-center justify-center rounded-sm bg-transparent transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-50"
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
          class="text-text-muted inline-flex h-11 w-11 items-center justify-center rounded-sm bg-transparent transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-50"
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
            class="text-text-muted aria-[current=page]:bg-brand aria-[current=page]:text-text-inverse inline-flex h-11 w-11 items-center justify-center rounded-sm bg-transparent transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-50"
            data-testid="page-button"
            :aria-current="item === slotProps.page + 1 ? 'page' : undefined"
            :disabled="disabled"
            @click="slotProps.changePageCallback(item - 1)"
          >
            {{ item }}
          </button>
          <span
            v-else
            class="text-text-muted inline-flex h-11 w-11 items-center justify-center"
            aria-hidden="true"
          >
            …
          </span>
        </template>

        <button
          type="button"
          class="text-text-muted inline-flex h-11 w-11 items-center justify-center rounded-sm bg-transparent transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-50"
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
          class="text-text-muted inline-flex h-11 w-11 items-center justify-center rounded-sm bg-transparent transition-colors hover:bg-black/5 disabled:pointer-events-none disabled:opacity-50"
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
    </template>
  </Paginator>
</template>
