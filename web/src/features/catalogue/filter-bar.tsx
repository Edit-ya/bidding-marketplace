import { useEffect, useState, type FormEvent } from 'react';
import { ChevronDownIcon, SlidersHorizontalIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select } from '@/components/ui/select';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Segmented } from '@/components/ui/tabs';
import { formatINRShort } from '@/lib/format';
import type { CatalogueSort, ProductTypeFilter } from '@/lib/types';
import { cn } from '@/lib/utils';
import { activeFilterCount, defaultSort, type CatalogueState } from './params';

export const TYPE_OPTIONS: { value: ProductTypeFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'fixed', label: 'Buy now' },
  { value: 'auction', label: 'Auctions' },
];

export const SORT_OPTIONS: { value: CatalogueSort; label: string }[] = [
  { value: 'relevance', label: 'Best match' },
  { value: 'newest', label: 'Newest' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'ending_soon', label: 'Ending soon' },
];

type FilterPatch = Partial<Pick<CatalogueState, 'type' | 'sort' | 'min' | 'max'>>;

function toNum(v: string): number | null {
  const n = Number(v.replace(/[^\d]/g, ''));
  return v.trim() === '' || !Number.isFinite(n) ? null : n;
}

function PriceFields({
  min,
  max,
  onApply,
  compact,
}: {
  min: number | null;
  max: number | null;
  onApply: (min: number | null, max: number | null) => void;
  compact?: boolean;
}) {
  const [lo, setLo] = useState(min?.toString() ?? '');
  const [hi, setHi] = useState(max?.toString() ?? '');
  useEffect(() => {
    setLo(min?.toString() ?? '');
    setHi(max?.toString() ?? '');
  }, [min, max]);

  const a = toNum(lo);
  const b = toNum(hi);
  const invalid = a !== null && b !== null && a > b;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!invalid) onApply(a, b);
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor={`min-${compact ? 'm' : 'd'}`} className="text-xs text-muted-foreground">
            Min ₹
          </Label>
          <Input
            id={`min-${compact ? 'm' : 'd'}`}
            inputMode="numeric"
            placeholder="0"
            value={lo}
            onChange={(e) => setLo(e.target.value)}
            className="tabular"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`max-${compact ? 'm' : 'd'}`} className="text-xs text-muted-foreground">
            Max ₹
          </Label>
          <Input
            id={`max-${compact ? 'm' : 'd'}`}
            inputMode="numeric"
            placeholder="Any"
            value={hi}
            onChange={(e) => setHi(e.target.value)}
            className="tabular"
            aria-invalid={invalid}
          />
        </div>
      </div>
      {invalid && <p className="text-xs text-destructive">Min must be below max.</p>}
      {!compact && (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => onApply(null, null)}>
            Clear
          </Button>
          <Button type="submit" size="sm" disabled={invalid}>
            Apply
          </Button>
        </div>
      )}
      {compact && (
        <Button type="submit" variant="outline" size="sm" className="w-full" disabled={invalid}>
          Apply price
        </Button>
      )}
    </form>
  );
}

function priceLabel(min: number | null, max: number | null) {
  if (min !== null && max !== null) return `${formatINRShort(min)}–${formatINRShort(max)}`;
  if (max !== null) return `Under ${formatINRShort(max)}`;
  if (min !== null) return `Over ${formatINRShort(min)}`;
  return 'Price';
}

export function FilterBar({
  state,
  onChange,
  resultText,
}: {
  state: CatalogueState;
  onChange: (patch: FilterPatch) => void;
  resultText?: string;
}) {
  const [priceOpen, setPriceOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const count = activeFilterCount(state);
  const hasPrice = state.min !== null || state.max !== null;
  // 'Best match' only makes sense for a keyword search
  const sortOptions = SORT_OPTIONS.filter((o) => o.value !== 'relevance' || state.q);

  return (
    <>
      {/* Desktop / tablet */}
      <div className="hidden items-center gap-3 sm:flex">
        <Segmented
          label="Listing type"
          value={state.type}
          onChange={(type) => onChange({ type })}
          options={TYPE_OPTIONS}
        />
        <Popover open={priceOpen} onOpenChange={setPriceOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" className={cn('tabular', hasPrice && 'border-primary/50 text-primary')}>
              {priceLabel(state.min, state.max)}
              <ChevronDownIcon className="text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          <PopoverContent>
            <p className="mb-3 text-sm font-medium">Price range</p>
            <PriceFields
              min={state.min}
              max={state.max}
              onApply={(min, max) => {
                onChange({ min, max });
                setPriceOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
        {resultText && <span className="text-sm text-muted-foreground">{resultText}</span>}
        <div className="ml-auto flex items-center gap-2">
          <label htmlFor="sort-d" className="text-sm whitespace-nowrap text-muted-foreground">
            Sort by
          </label>
          <Select
            id="sort-d"
            className="w-48"
            value={state.sort}
            onChange={(e) => onChange({ sort: e.target.value as CatalogueSort })}
          >
            {sortOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {/* Phones: one button that opens a bottom sheet and shows how many filters are on */}
      <div className="flex items-center justify-between gap-2 sm:hidden">
        <span className="text-sm text-muted-foreground">{resultText}</span>
        <Button variant="outline" size="sm" onClick={() => setSheetOpen(true)} className={cn(count > 0 && 'border-primary/50')}>
          <SlidersHorizontalIcon /> Filters
          {count > 0 && (
            <span className="tabular flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
              {count}
            </span>
          )}
        </Button>
      </div>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>Filters</SheetTitle>
            <SheetDescription className="sr-only">Listing type, sort order and price range</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-5">
            <div className="space-y-2">
              <p className="text-sm font-medium">Show</p>
              <Segmented
                label="Listing type"
                className="w-full"
                value={state.type}
                onChange={(type) => onChange({ type })}
                options={TYPE_OPTIONS}
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="sort-m" className="text-sm font-medium">
                Sort by
              </label>
              <Select id="sort-m" value={state.sort} onChange={(e) => onChange({ sort: e.target.value as CatalogueSort })}>
                {sortOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Price range</p>
              <PriceFields compact min={state.min} max={state.max} onApply={(min, max) => onChange({ min, max })} />
            </div>
          </SheetBody>
          <SheetFooter className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => onChange({ type: 'all', sort: defaultSort(state.q), min: null, max: null })}
              disabled={count === 0}
            >
              Reset
            </Button>
            <Button className="flex-1" onClick={() => setSheetOpen(false)}>
              {resultText ? `Show ${resultText}` : 'Done'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
