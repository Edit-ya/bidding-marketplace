import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import type { CatalogueSort, ProductTypeFilter, SmartFilters } from '@/lib/types';

/**
 * Search modes.
 * - keyword: GET /api/products?q=… (Postgres full-text)
 * - smart:   POST /api/search/smart (LLM → filters + embeddings)
 * - device:  on-device AI in the browser (lib/on-device): embeddings with Transformers.js and, optionally,
 *            a WebGPU LLM for filters; the server only supplies the vector index and product cards.
 */
export type SearchMode = 'keyword' | 'smart' | 'device';

export const SEARCH_MODES: Record<SearchMode, { label: string; enabled: boolean }> = {
  keyword: { label: 'Keyword', enabled: true },
  smart: { label: 'Smart search', enabled: true },
  device: { label: 'On-device', enabled: true },
};

/** Everything the catalogue shows lives in the URL, so refresh/back/share keep it. */
export interface CatalogueState {
  q: string;
  mode: SearchMode;
  category: string; // slug, '' = all
  type: ProductTypeFilter;
  sort: CatalogueSort; // 'relevance' only applies with a keyword query
  min: number | null; // price range (sent as minPrice/maxPrice, and re-checked client-side)
  max: number | null;
}

export const DEFAULT_STATE: CatalogueState = {
  q: '',
  mode: 'keyword',
  category: '',
  type: 'all',
  sort: 'newest',
  min: null,
  max: null,
};

const TYPES: ProductTypeFilter[] = ['all', 'fixed', 'auction'];
const SORTS: CatalogueSort[] = ['relevance', 'newest', 'price_asc', 'price_desc', 'ending_soon'];

/** Keyword searches default to best match; browsing defaults to newest. */
export function defaultSort(q: string): CatalogueSort {
  return q ? 'relevance' : 'newest';
}

function normalizeSort(sort: CatalogueSort | null, q: string): CatalogueSort {
  if (!sort || !SORTS.includes(sort)) return defaultSort(q);
  return sort === 'relevance' && !q ? 'newest' : sort;
}

function num(v: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

export function parseCatalogue(sp: URLSearchParams): CatalogueState {
  const mode = sp.get('mode');
  const type = sp.get('type') as ProductTypeFilter | null;
  const sort = sp.get('sort') as CatalogueSort | null;
  const q = (sp.get('q') ?? '').trim();
  return {
    q,
    mode: mode === 'smart' || mode === 'device' ? mode : 'keyword',
    category: sp.get('category') ?? '',
    type: type && TYPES.includes(type) ? type : 'all',
    sort: normalizeSort(sort, q),
    min: num(sp.get('min')),
    max: num(sp.get('max')),
  };
}

export function catalogueSearch(s: CatalogueState): string {
  const sp = new URLSearchParams();
  if (s.q) sp.set('q', s.q);
  if (s.mode !== 'keyword') sp.set('mode', s.mode);
  if (s.category) sp.set('category', s.category);
  if (s.type !== 'all') sp.set('type', s.type);
  const sort = normalizeSort(s.sort, s.q);
  if (sort !== defaultSort(s.q)) sp.set('sort', sort);
  if (s.min !== null) sp.set('min', String(s.min));
  if (s.max !== null) sp.set('max', String(s.max));
  const str = sp.toString();
  return str ? `?${str}` : '';
}

/** Turn smart-search filters into ordinary catalogue state (used when a chip is removed or a filter changed). */
export function stateFromSmart(f: SmartFilters, base: Pick<CatalogueState, 'sort'>): CatalogueState {
  const q = f.keywords?.trim() ?? '';
  return {
    q,
    mode: 'keyword',
    category: f.category ?? '',
    type: f.listingType ?? 'all',
    sort: normalizeSort(base.sort, q),
    min: f.minPrice ?? null,
    max: f.maxPrice ?? null,
  };
}

/** Filters counted on the mobile "Filters (n)" button (category has its own pill row). */
export function activeFilterCount(s: CatalogueState) {
  return (s.type !== 'all' ? 1 : 0) + (s.sort !== defaultSort(s.q) ? 1 : 0) + (s.min !== null ? 1 : 0) + (s.max !== null ? 1 : 0);
}

export function useCatalogueState() {
  const [sp, setSp] = useSearchParams();
  const state = useMemo(() => parseCatalogue(sp), [sp]);
  const replaceState = useCallback(
    (next: CatalogueState, opts?: { replace?: boolean }) =>
      setSp(catalogueSearch({ ...next, sort: normalizeSort(next.sort, next.q) }), opts),
    [setSp],
  );
  const update = useCallback(
    (patch: Partial<CatalogueState>, opts?: { replace?: boolean }) => replaceState({ ...state, ...patch }, opts),
    [replaceState, state],
  );
  return { state, update, replaceState };
}
