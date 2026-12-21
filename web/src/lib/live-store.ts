import { useCallback, useSyncExternalStore } from 'react';

// Small external store for live-update signals that don't belong in the query cache:
// the "flash" pulse on the current-bid card, the "Extended +2 min" label, and the stream status.

export interface LiveProductState {
  flash: number; // increments on every live bid (used as a React key to replay the animation)
  extendedAt: number; // local ms when anti-sniping last extended the auction (0 = never)
  extendedByMs: number;
}

export type LiveStatus = 'connecting' | 'live' | 'reconnecting';

const EMPTY: LiveProductState = { flash: 0, extendedAt: 0, extendedByMs: 0 };
const products = new Map<number, LiveProductState>();
const seenBids = new Set<string>();
let status: LiveStatus = 'connecting';
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function update(id: number, fn: (s: LiveProductState) => LiveProductState) {
  products.set(id, fn(products.get(id) ?? EMPTY));
  emit();
}

export function bumpFlash(id: number) {
  update(id, (s) => ({ ...s, flash: s.flash + 1 }));
}

export function markExtended(id: number, byMs: number) {
  update(id, (s) => ({ ...s, extendedAt: Date.now(), extendedByMs: byMs }));
}

/**
 * Returns true the first time an event key is seen. Bids use `${productId}:${amount}` (amounts only rise,
 * so they're unique per product); closes use `${productId}:closed`. Guards against SSE replays and against
 * our own bid arriving twice (POST response + stream).
 */
export function firstSighting(key: string): boolean {
  if (seenBids.has(key)) return false;
  seenBids.add(key);
  if (seenBids.size > 5000) seenBids.clear();
  return true;
}

export function setLiveStatus(s: LiveStatus) {
  if (s === status) return;
  status = s;
  emit();
}

export function useLiveProduct(id: number): LiveProductState {
  const get = useCallback(() => products.get(id) ?? EMPTY, [id]);
  return useSyncExternalStore(subscribe, get, get);
}

export function useLiveStatus(): LiveStatus {
  return useSyncExternalStore(
    subscribe,
    () => status,
    () => status,
  );
}
