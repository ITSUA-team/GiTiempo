import {
  type QueryClient,
  VueQueryPlugin,
  type VueQueryPluginOptions,
} from "@tanstack/vue-query";

import { createAppQueryClient } from "../query-client";

export function createTestQueryClient(): QueryClient {
  return createAppQueryClient();
}

export function createTestQueryPlugin(
  queryClient = createTestQueryClient(),
): [typeof VueQueryPlugin, VueQueryPluginOptions] {
  return [
    VueQueryPlugin,
    { queryClient } satisfies VueQueryPluginOptions,
  ];
}
