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

const isMobileViewport = useIsMobileViewport();

const pageLinkSize = computed(() => (isMobileViewport.value ? 1 : 5));
const first = computed(() => {
  const totalPages = Math.ceil(props.totalRecords / props.rowsPerPage);
  const lastPageFirst = Math.max(0, (totalPages - 1) * props.rowsPerPage);
  return Math.min((props.currentPage - 1) * props.rowsPerPage, lastPageFirst);
});

const paginatorPt = {
  root: "flex flex-wrap items-center justify-center gap-1 rounded-none bg-transparent p-0 shadow-none sm:flex-nowrap sm:justify-end",
  content: "flex flex-wrap items-center justify-center gap-1 bg-transparent sm:flex-nowrap",
  current:
    "w-full pb-1 text-center text-xs text-text-muted sm:w-auto sm:pb-0 sm:text-left sm:mr-auto",
  first: "h-11 w-11",
  prev: "h-11 w-11",
  next: "h-11 w-11",
  last: "h-11 w-11",
  page: "h-11 min-w-9 rounded-sm bg-transparent aria-[current=page]:bg-brand aria-[current=page]:text-text-inverse",
};

function onPageChange(event: PageState): void {
  emit("update:page", event.page + 1);
}
</script>

<template>
  <Paginator
    :first="first"
    :rows="rowsPerPage"
    :total-records="totalRecords"
    :page-link-size="pageLinkSize"
    :always-show="alwaysShow"
    :disabled="disabled"
    template="CurrentPageReport FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink"
    current-page-report-template="Showing {first}–{last} of {totalRecords}"
    :pt="paginatorPt"
    @page="onPageChange"
  />
</template>
