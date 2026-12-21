import { useMemo, type ReactNode } from 'react';
import { Loader2Icon, SearchXIcon, SparklesIcon } from 'lucide-react';
import { ProductTile, ProductTileSkeleton } from '@/components/product-tile';
import { EmptyState, ErrorState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { effectivePrice } from '@/lib/auction';
import { formatNumber, pluralize } from '@/lib/format';
import type { ProductSummary, SmartFilters } from '@/lib/types';
import { useDocumentTitle } from '@/lib/use-document-title';
import { cn } from '@/lib/utils';
import { categoryName, useCategories, useProductList, useSmartSearch } from './catalogue-queries';
import { CategoryPills } from './category-pills';
import { EndingSoon } from './ending-soon';
import { FilterBar } from './filter-bar';
import { ActiveFilterChips, SmartSearchSummary } from './filter-chips';
import { DEFAULT_STATE, stateFromSmart, useCatalogueState, type CatalogueState } from './params';

function ProductGrid({ children, dimmed }: { children: ReactNode; dimmed?: boolean }) {
  return (
    <div
      className={cn(
        'grid grid-cols-2 gap-3 transition-opacity sm:gap-4 md:grid-cols-3 xl:grid-cols-4',
        dimmed && 'pointer-events-none opacity-60',
      )}
    >
      {children}
    </div>
  );
}

function GridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <ProductGrid>
      {Array.from({ length: count }, (_, i) => (
        <ProductTileSkeleton key={i} />
      ))}
    </ProductGrid>
  );
}

function inPriceRange(p: ProductSummary, min: number | null, max: number | null) {
  const price = effectivePrice(p);
  return (min === null || price >= min) && (max === null || price <= max);
}

export function CataloguePage() {
  const { state, update, replaceState } = useCatalogueState();
  const { data: categories } = useCategories();
  const smartActive = state.mode === 'smart' && state.q.length > 0;
  const smart = useSmartSearch(state.q, smartActive);
  const list = useProductList(state, !smartActive);

  useDocumentTitle(state.q ? `“${state.q}”` : state.category ? categoryName(categories, state.category) : null);

  /** In smart mode, touching any filter first turns the AI's filters into normal URL filters. */
  const applyFilters = (patch: Partial<CatalogueState>) => {
    if (smartActive && smart.data) replaceState({ ...stateFromSmart(smart.data.filters, state), ...patch });
    else if (smartActive) replaceState({ ...state, mode: 'keyword', ...patch });
    else update(patch);
  };

  const removeSmartChip = (key: keyof SmartFilters) => {
    if (!smart.data) return;
    const filters: SmartFilters = { ...smart.data.filters };
    delete filters[key];
    replaceState(stateFromSmart(filters, state));
  };

  const clearAll = () => replaceState({ ...DEFAULT_STATE });

  const priceFilter = state.min !== null || state.max !== null;

  const listItems = useMemo(() => {
    if (!list.data) return [];
    const seen = new Set<number>();
    const all = list.data.pages.flatMap((p) => p.items).filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
    // The API filters by minPrice/maxPrice; this re-check only matters if a live bid moved a price meanwhile.
    return priceFilter ? all.filter((p) => inPriceRange(p, state.min, state.max)) : all;
  }, [list.data, priceFilter, state.min, state.max]);

  const items: ProductSummary[] = smartActive ? (smart.data?.items ?? []) : listItems;
  const loading = smartActive ? smart.isPending : list.isPending;
  const error = smartActive ? smart.error : list.error;
  const total = smartActive ? items.length : (list.data?.pages[0]?.total ?? items.length);

  const resultText = loading || error ? undefined : pluralize(total, 'result');
  const showEndingSoon =
    !state.q && !state.category && state.type !== 'fixed' && !priceFilter && state.sort === 'newest';

  const heading = state.q
    ? `Results for “${state.q}”`
    : state.category
      ? categoryName(categories, state.category)
      : state.type === 'auction'
        ? 'Auctions'
        : state.type === 'fixed'
          ? 'Buy now'
          : 'Discover';

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-3 py-4 sm:space-y-6 sm:px-6 sm:py-6">
      <CategoryPills value={smartActive ? (smart.data?.filters.category ?? '') : state.category} onChange={(category) => applyFilters({ category })} />

      {showEndingSoon && <EndingSoon />}

      <section aria-labelledby="results-title" className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="results-title" className="text-lg font-semibold tracking-tight sm:text-xl">
            {heading}
          </h1>
          {smartActive && smart.data?.mode === 'ai' && (
            <Badge tone="indigo">
              <SparklesIcon /> AI search
            </Badge>
          )}
        </div>

        <FilterBar
          state={smartActive && smart.data ? stateFromSmart(smart.data.filters, state) : state}
          onChange={applyFilters}
          resultText={resultText}
        />

        {smartActive && smart.data && (
          <SmartSearchSummary
            data={smart.data}
            onRemove={removeSmartChip}
            onSuggestion={(q) => replaceState({ ...DEFAULT_STATE, q, mode: 'smart' })}
          />
        )}
        {!smartActive && <ActiveFilterChips state={state} onChange={update} onClear={clearAll} />}

        {loading ? (
          <div className="space-y-3">
            {smartActive && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <SparklesIcon className="size-4 animate-pulse text-primary" /> Understanding “{state.q}”…
              </p>
            )}
            <GridSkeleton />
          </div>
        ) : error ? (
          <ErrorState
            error={error}
            title={smartActive ? 'Smart search failed' : "Couldn't load products"}
            onRetry={() => void (smartActive ? smart.refetch() : list.refetch())}
            className="py-14"
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<SearchXIcon />}
            title="No products match"
            action={
              <>
                {!smartActive && state.q && (
                  <Button onClick={() => replaceState({ ...DEFAULT_STATE, q: state.q, mode: 'smart' })}>
                    <SparklesIcon /> Try Smart search
                  </Button>
                )}
                <Button variant="outline" onClick={clearAll}>
                  Clear search & filters
                </Button>
              </>
            }
          >
            Try fewer words, a different category, or a wider price range.
            {smartActive && smart.data?.suggestions?.length ? ' Or pick one of the suggestions above.' : ''}
          </EmptyState>
        ) : (
          <>
            <ProductGrid dimmed={!smartActive && list.isPlaceholderData}>
              {items.map((p, i) => (
                <ProductTile key={p.id} product={p} index={i % 24} eager={i < 4} />
              ))}
            </ProductGrid>
            {!smartActive && list.hasNextPage && (
              <div className="flex flex-col items-center gap-2 pt-2">
                <Button
                  variant="outline"
                  className="w-full sm:w-auto sm:min-w-48"
                  onClick={() => void list.fetchNextPage()}
                  disabled={list.isFetchingNextPage}
                >
                  {list.isFetchingNextPage && <Loader2Icon className="animate-spin" />} Load more
                </Button>
                <span className="tabular text-xs text-muted-foreground">
                  Showing {formatNumber(items.length)} of {formatNumber(total)}
                </span>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
