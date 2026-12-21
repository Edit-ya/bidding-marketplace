import type { AuctionInfo, ProductSummary } from './types';

/**
 * What the UI should show for an auction right now. The server's status is the truth, but it only
 * changes on refetch/events, so the clock decides between scheduled → live → ended in the meantime.
 */
export type AuctionPhase = 'scheduled' | 'live' | 'ended' | 'sold' | 'unsold' | 'bought_now';

export function auctionPhase(a: AuctionInfo, now: number): AuctionPhase {
  if (a.status === 'sold' || a.status === 'unsold' || a.status === 'bought_now') return a.status;
  const start = new Date(a.startAt).getTime();
  const end = new Date(a.endAt).getTime();
  if (now >= end) return 'ended'; // the server closes it within moments; a `closed` event follows
  if (now < start) return 'scheduled';
  return 'live';
}

export function isClosedPhase(p: AuctionPhase) {
  return p === 'ended' || p === 'sold' || p === 'unsold' || p === 'bought_now';
}

/** The price a listing is effectively at: fixed price, or current bid / starting price. */
export function effectivePrice(p: ProductSummary): number {
  if (p.listingType === 'fixed') return p.price ?? 0;
  return p.auction?.currentAmount ?? p.auction?.startingPrice ?? 0;
}

/** Quick-bid amounts: current bid + k × increment, never below what the server accepts. */
export function quickBidAmount(a: AuctionInfo, k: number): number {
  const base = a.currentAmount ?? a.startingPrice - a.minIncrement;
  return Math.max(a.nextMinimum, base + k * a.minIncrement);
}
