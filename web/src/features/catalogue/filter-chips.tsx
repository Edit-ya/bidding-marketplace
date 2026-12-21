import type { ReactNode } from 'react';
import { AlertTriangleIcon, InfoIcon, SparklesIcon, XIcon } from 'lucide-react';
import { formatINR } from '@/lib/format';
import type { SmartFilters, SmartSearchResponse } from '@/lib/types';
import { cn } from '@/lib/utils';
import { categoryName, useCategories } from './catalogue-queries';
import type { CatalogueState } from './params';

export function Chip({ children, onRemove, className }: { children: ReactNode; onRemove?: () => void; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-7 animate-in items-center gap-1 rounded-full border bg-card pr-1 pl-3 text-[13px] font-medium shadow-xs fade-in-0 zoom-in-95',
        !onRemove && 'pr-3',
        className,
      )}
    >
      {children}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove filter: ${typeof children === 'string' ? children : 'filter'}`}
          className="rounded-full p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-3" />
        </button>
      )}
    </span>
  );
}

type ChipKey = keyof SmartFilters;

function chipLabels(f: SmartFilters, catName: (slug: string) => string): { key: ChipKey; label: string }[] {
  const out: { key: ChipKey; label: string }[] = [];
  if (f.category) out.push({ key: 'category', label: `Category: ${catName(f.category)}` });
  if (f.listingType) out.push({ key: 'listingType', label: f.listingType === 'auction' ? 'Auctions only' : 'Buy now only' });
  if (f.minPrice != null) out.push({ key: 'minPrice', label: `Over ${formatINR(f.minPrice)}` });
  if (f.maxPrice != null) out.push({ key: 'maxPrice', label: `Under ${formatINR(f.maxPrice)}` });
  if (f.keywords) out.push({ key: 'keywords', label: `keywords: ${f.keywords}` });
  return out;
}

/** Filters the AI pulled out of a smart query, as removable chips, plus the fallback notice and "Did you mean". */
export function SmartSearchSummary({
  data,
  onRemove,
  onSuggestion,
}: {
  data: SmartSearchResponse;
  onRemove: (key: ChipKey) => void;
  onSuggestion: (q: string) => void;
}) {
  const { data: categories } = useCategories();
  const chips = chipLabels(data.filters, (s) => categoryName(categories, s));

  return (
    <div className="space-y-2.5">
      {data.mode === 'fallback' && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
          <span>{data.notice || 'Smart search is unavailable right now — showing keyword results'}</span>
        </div>
      )}
      {data.mode === 'ai' && data.notice && (
        <p role="status" className="flex items-start gap-2 text-[13px] text-muted-foreground">
          <InfoIcon className="mt-0.5 size-4 shrink-0 text-primary" />
          {data.notice}
        </p>
      )}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <SparklesIcon className="size-3.5 text-primary" /> {data.mode === 'ai' ? 'Understood as' : 'Filters'}
          </span>
          {chips.map((c) => (
            <Chip key={c.key} onRemove={() => onRemove(c.key)} className="border-primary/30 bg-primary/5">
              {c.label}
            </Chip>
          ))}
        </div>
      )}
      {data.suggestions && data.suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Did you mean</span>
          {data.suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onSuggestion(s)}
              className="inline-flex h-7 items-center rounded-full border border-dashed border-primary/40 px-3 text-[13px] font-medium text-primary transition hover:bg-primary/5"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Active filters in normal (keyword) mode as removable chips. */
export function ActiveFilterChips({
  state,
  onChange,
  onClear,
}: {
  state: CatalogueState;
  onChange: (patch: Partial<CatalogueState>) => void;
  onClear: () => void;
}) {
  const { data: categories } = useCategories();
  const chips: { key: string; label: string; patch: Partial<CatalogueState> }[] = [];
  if (state.q) chips.push({ key: 'q', label: `“${state.q}”`, patch: { q: '' } });
  if (state.category)
    chips.push({ key: 'cat', label: `Category: ${categoryName(categories, state.category)}`, patch: { category: '' } });
  if (state.type !== 'all')
    chips.push({ key: 'type', label: state.type === 'auction' ? 'Auctions only' : 'Buy now only', patch: { type: 'all' } });
  if (state.min !== null) chips.push({ key: 'min', label: `Over ${formatINR(state.min)}`, patch: { min: null } });
  if (state.max !== null) chips.push({ key: 'max', label: `Under ${formatINR(state.max)}`, patch: { max: null } });
  if (chips.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((c) => (
        <Chip key={c.key} onRemove={() => onChange(c.patch)}>
          {c.label}
        </Chip>
      ))}
      {chips.length > 1 && (
        <button type="button" onClick={onClear} className="text-[13px] font-medium text-primary hover:underline">
          Clear all
        </button>
      )}
    </div>
  );
}
