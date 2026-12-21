import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { patchProductEverywhere } from '@/lib/cache';
import { aiApi, auctionApi, catalogueApi } from '@/lib/endpoints';
import { bumpFlash, firstSighting, markExtended } from '@/lib/live-store';
import { qk } from '@/lib/query-keys';
import type { Bid, Order, ProductDetail } from '@/lib/types';

export function useProduct(id: number) {
  return useQuery({ queryKey: qk.product(id), queryFn: () => catalogueApi.product(id), enabled: Number.isFinite(id) });
}

export function useBids(id: number, enabled: boolean) {
  return useQuery({ queryKey: qk.bids(id), queryFn: () => auctionApi.bids(id), enabled });
}

export function useSimilar(id: number) {
  return useQuery({ queryKey: qk.similar(id), queryFn: () => aiApi.similar(id), staleTime: 5 * 60_000, retry: false });
}

export function useGuidance(id: number, enabled: boolean) {
  return useQuery({
    queryKey: qk.guidance(id),
    queryFn: () => aiApi.guidance(id),
    enabled,
    staleTime: 10 * 60_000,
    retry: false,
  });
}

export function usePlaceBid(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (amount: number) => auctionApi.placeBid(id, amount),
    onSuccess: ({ bid, auction }) => {
      const prevEnd = qc.getQueryData<ProductDetail>(qk.product(id))?.auction?.endAt;
      // The stream echoes this bid too (possibly before this response): flash/extend only once.
      const fresh = firstSighting(`${id}:${bid.amount}`);
      if (fresh) bumpFlash(id);
      if (fresh && prevEnd) {
        const by = new Date(auction.endAt).getTime() - new Date(prevEnd).getTime();
        if (by > 0) markExtended(id, by);
      }
      patchProductEverywhere(qc, id, (p) =>
        p.auction && p.auction.bidCount > auction.bidCount ? p : { ...p, auction: { ...p.auction, ...auction } },
      );
      qc.setQueryData<Bid[]>(qk.bids(id), (old) =>
        !old ? [bid] : old.some((b) => b.amount === bid.amount) ? old : [bid, ...old].sort((a, b) => b.amount - a.amount),
      );
      void qc.invalidateQueries({ queryKey: qk.myBids });
      void qc.invalidateQueries({ queryKey: qk.products, refetchType: 'none' });
    },
  });
}

export function useBuyNow(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => auctionApi.buyNow(id),
    onSuccess: ({ order }) => {
      qc.setQueryData<Order[]>(qk.orders, (old) => [order, ...(old ?? []).filter((o) => o.id !== order.id)]);
      void qc.invalidateQueries({ queryKey: qk.orders });
      void qc.invalidateQueries({ queryKey: qk.product(id) });
      void qc.invalidateQueries({ queryKey: qk.products });
      void qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
}
