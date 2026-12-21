import { useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { cartApi } from '@/lib/endpoints';
import { qk } from '@/lib/query-keys';
import type { Cart } from '@/lib/types';

// ---- open/closed state of the cart sheet (opened from the header, toasts and the product page) ----
let open = false;
const listeners = new Set<() => void>();
export function setCartOpen(v: boolean) {
  open = v;
  listeners.forEach((l) => l());
}
export function useCartOpen(): [boolean, (v: boolean) => void] {
  const v = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
    () => false,
  );
  return [v, setCartOpen];
}

// ---- data ----
export function useCart() {
  const { user } = useAuth();
  return useQuery({ queryKey: qk.cart, queryFn: cartApi.get, enabled: !!user, staleTime: 30_000 });
}

export function useCartCount(): number {
  const { data } = useCart();
  return data?.items.reduce((n, i) => n + i.qty, 0) ?? 0;
}

export function useAddToCart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, qty }: { productId: number; qty: number }) => cartApi.add(productId, qty),
    onSuccess: (cart) => qc.setQueryData<Cart>(qk.cart, cart),
  });
}

export function useSetCartQty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, qty }: { productId: number; qty: number }) => cartApi.setQty(productId, qty),
    onSuccess: (cart) => qc.setQueryData<Cart>(qk.cart, cart),
    onError: () => void qc.invalidateQueries({ queryKey: qk.cart }),
  });
}

export function useRemoveFromCart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (productId: number) => cartApi.remove(productId),
    onSuccess: (cart) => qc.setQueryData<Cart>(qk.cart, cart),
    onError: () => void qc.invalidateQueries({ queryKey: qk.cart }),
  });
}
