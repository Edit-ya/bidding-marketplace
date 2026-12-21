import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminApi } from '@/lib/endpoints';
import { qk } from '@/lib/query-keys';
import type { ProductInput } from '@/lib/types';

export function useAdminStats() {
  return useQuery({ queryKey: qk.adminStats, queryFn: adminApi.stats, refetchInterval: 30_000 });
}

export function useAdminProducts() {
  return useQuery({ queryKey: qk.adminProducts, queryFn: adminApi.products });
}

export function useAdminImages(enabled: boolean) {
  return useQuery({ queryKey: qk.adminImages, queryFn: adminApi.images, enabled, staleTime: 10 * 60_000 });
}

export function useSaveProduct(id: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProductInput) => (id === null ? adminApi.create(input) : adminApi.update(id, input)),
    onSuccess: (saved) => {
      qc.setQueryData(qk.product(saved.id), saved);
      void qc.invalidateQueries({ queryKey: qk.admin });
      void qc.invalidateQueries({ queryKey: qk.products });
      void qc.invalidateQueries({ queryKey: qk.categories });
      void qc.invalidateQueries({ queryKey: qk.product(saved.id) });
    },
  });
}
