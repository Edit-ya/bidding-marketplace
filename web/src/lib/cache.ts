import type { QueryClient } from '@tanstack/react-query';
import { qk } from './query-keys';
import type { AuctionInfo, ProductSummary } from './types';

function isProduct(v: object): v is ProductSummary {
  return 'id' in v && 'listingType' in v && 'title' in v;
}

/**
 * Returns `data` with every product object whose id matches replaced by fn(product).
 * Walks any JSON shape (arrays, {items}, infinite {pages}, {product} wrappers) and keeps
 * unchanged branches by reference, so untouched queries don't re-render.
 */
export function patchProductDeep<T>(data: T, id: number, fn: (p: ProductSummary) => ProductSummary): T {
  const visit = (v: unknown, depth: number): unknown => {
    if (depth > 8 || v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      let changed = false;
      const out = v.map((x) => {
        const y = visit(x, depth + 1);
        if (y !== x) changed = true;
        return y;
      });
      return changed ? out : v;
    }
    if (isProduct(v) && v.id === id) return fn(v);
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      const y = visit(x, depth + 1);
      if (y !== x) changed = true;
      out[k] = y;
    }
    return changed ? out : v;
  };
  return visit(data, 0) as T;
}

/** Apply a patch to this product in every cached query (detail, lists, carousels, my bids, admin…). */
export function patchProductEverywhere(qc: QueryClient, id: number, fn: (p: ProductSummary) => ProductSummary) {
  for (const query of qc.getQueryCache().getAll()) {
    const data = query.state.data;
    if (data === undefined || data === null) continue;
    const next = patchProductDeep(data, id, fn);
    if (next !== data) qc.setQueryData(query.queryKey, next);
  }
}

export function patchAuction(fn: (a: AuctionInfo) => AuctionInfo) {
  return (p: ProductSummary): ProductSummary => (p.auction ? { ...p, auction: fn(p.auction) } : p);
}

/** Look a product up anywhere in the cache (for toast titles: SSE events only carry the id). */
export function findCachedProduct(qc: QueryClient, id: number): ProductSummary | undefined {
  const detail = qc.getQueryData<ProductSummary>(qk.product(id));
  if (detail) return detail;
  let found: ProductSummary | undefined;
  const search = (v: unknown, depth: number) => {
    if (found || depth > 8 || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      for (const x of v) search(x, depth + 1);
      return;
    }
    if (isProduct(v) && v.id === id) {
      found = v;
      return;
    }
    for (const x of Object.values(v)) search(x, depth + 1);
  };
  for (const query of qc.getQueryCache().getAll()) {
    search(query.state.data, 0);
    if (found) break;
  }
  return found;
}
