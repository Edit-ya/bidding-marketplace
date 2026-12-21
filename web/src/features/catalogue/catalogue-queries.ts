import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { aiApi, catalogueApi } from '@/lib/endpoints';
import { startEmbedder, useOnDeviceState } from '@/lib/on-device/state';
import { qk } from '@/lib/query-keys';
import type { Category } from '@/lib/types';
import type { CatalogueState } from './params';

export const PAGE_SIZE = 24;

export function useCategories() {
  return useQuery({ queryKey: qk.categories, queryFn: catalogueApi.categories, staleTime: 10 * 60_000 });
}

export function categoryName(categories: Category[] | undefined, slug: string) {
  return categories?.find((c) => c.slug === slug)?.name ?? slug.replace(/-/g, ' ').replace(/^\w/, (m) => m.toUpperCase());
}

export function useProductList(state: CatalogueState, enabled: boolean) {
  const params = {
    q: state.q || undefined,
    category: state.category || undefined,
    type: state.type,
    sort: state.sort,
    minPrice: state.min ?? undefined,
    maxPrice: state.max ?? undefined,
    pageSize: PAGE_SIZE,
  };
  return useInfiniteQuery({
    queryKey: qk.productList(params),
    queryFn: ({ pageParam, signal }) => catalogueApi.products({ ...params, page: pageParam }, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useSmartSearch(query: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.smart(query),
    queryFn: ({ signal }) => aiApi.smartSearch(query, signal),
    enabled: enabled && query.length > 0,
    staleTime: 5 * 60_000,
    retry: false, // the server already falls back to keyword search when the model is down
  });
}

/** On-device search: models run in the browser (see lib/on-device). */
export function useDeviceSearch(query: string, enabled: boolean) {
  const { useLlm, llm } = useOnDeviceState();
  const withLlm = useLlm && llm === 'ready';
  return useQuery({
    queryKey: ['device-search', query, withLlm],
    queryFn: async () => {
      await startEmbedder();
      const { onDeviceSearch } = await import('@/lib/on-device/search'); // loaded only when used
      const r = await onDeviceSearch(query, { useLlm: withLlm });
      return { ...r, mode: 'ai' as const };
    },
    enabled: enabled && query.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useEndingSoon(enabled: boolean) {
  return useQuery({
    queryKey: qk.endingSoon,
    queryFn: catalogueApi.endingSoon,
    enabled,
    refetchInterval: 60_000,
  });
}
