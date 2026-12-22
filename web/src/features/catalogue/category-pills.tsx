import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useCategories } from './catalogue-queries';

/**
 * Category pills. `counts` are the whole catalogue's numbers, so the page turns them off while a search or
 * a type/price filter narrows the list ("Furniture 6" next to 2 results would read as a mistake).
 */
export function CategoryPills({
  value,
  onChange,
  counts = true,
}: {
  value: string;
  onChange: (slug: string) => void;
  counts?: boolean;
}) {
  const { data, isPending, isError } = useCategories();

  if (isError) return null;

  const pill = (active: boolean) =>
    cn(
      'inline-flex h-8 shrink-0 snap-start items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
      active
        ? 'border-primary bg-primary text-primary-foreground shadow-sm'
        : 'border-transparent bg-zinc-200/70 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700',
    );

  return (
    <nav aria-label="Categories" className="no-scrollbar -mx-3 flex snap-x gap-2 overflow-x-auto px-3 py-1 sm:-mx-6 sm:px-6">
      <button type="button" className={pill(!value)} aria-pressed={!value} onClick={() => onChange('')}>
        All
      </button>
      {isPending
        ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-8 w-24 shrink-0 rounded-full" />)
        : data.map((c) => {
            const active = c.slug === value;
            return (
              <button
                key={c.id}
                type="button"
                className={pill(active)}
                aria-pressed={active}
                onClick={() => onChange(active ? '' : c.slug)}
              >
                {c.name}
                {counts && (
                  <span className={cn('tabular text-xs', active ? 'text-primary-foreground/75' : 'text-muted-foreground')}>
                    {c.productCount}
                  </span>
                )}
              </button>
            );
          })}
    </nav>
  );
}
