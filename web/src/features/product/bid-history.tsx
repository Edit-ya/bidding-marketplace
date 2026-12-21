import { useRef, useState } from 'react';
import { HistoryIcon } from 'lucide-react';
import { ErrorState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useServerNow } from '@/lib/clock';
import { formatINR, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useBids } from './product-queries';

const COLLAPSED = 8;

export function BidHistory({ productId }: { productId: number }) {
  const bids = useBids(productId, true);
  const now = useServerNow();
  const [expanded, setExpanded] = useState(false);
  // Rows present on first load don't animate; bids that arrive later slide in.
  const initial = useRef<Set<number> | null>(null);
  if (bids.data && !initial.current) initial.current = new Set(bids.data.map((b) => b.amount));

  const list = bids.data ?? [];
  const shown = expanded ? list : list.slice(0, COLLAPSED);

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2">
          <HistoryIcon className="size-4 text-muted-foreground" /> Bid history
        </CardTitle>
        {list.length > 0 && <span className="tabular text-sm text-muted-foreground">{list.length}</span>}
      </CardHeader>
      <CardContent>
        {bids.isPending ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : bids.isError ? (
          <ErrorState error={bids.error} onRetry={() => void bids.refetch()} className="py-6" />
        ) : list.length === 0 ? (
          <p className="rounded-lg bg-muted/50 px-3 py-4 text-center text-sm text-muted-foreground">
            No bids yet — be the first.
          </p>
        ) : (
          <>
            <ol className="space-y-1.5" aria-label="Bids, newest first">
              {shown.map((b, i) => {
                const leading = i === 0;
                const isNew = initial.current ? !initial.current.has(b.amount) : false;
                return (
                  <li
                    key={b.amount}
                    className={cn(
                      'flex items-center justify-between gap-3 rounded-r-lg border-l-4 py-2 pr-3 pl-3',
                      leading ? 'border-l-emerald-500' : b.isYou ? 'border-l-primary' : 'border-l-zinc-300 dark:border-l-zinc-700',
                      b.isYou ? 'bg-primary/5' : 'bg-muted/40',
                      isNew && 'animate-in fade-in-0 slide-in-from-top-2 duration-500',
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={cn('truncate text-sm font-medium', b.isYou && 'text-primary')}>
                          {b.isYou ? 'You' : b.bidder}
                        </span>
                        {leading && <Badge tone="green">Leading</Badge>}
                        {b.auto && (
                          <Badge tone="zinc" title="Placed automatically, up to the bidder's maximum">
                            auto
                          </Badge>
                        )}
                      </div>
                      <time dateTime={b.createdAt} className="text-xs text-muted-foreground">
                        {formatRelative(b.createdAt, now)}
                      </time>
                    </div>
                    <span className={cn('tabular text-sm font-semibold', !leading && 'text-muted-foreground')}>
                      {formatINR(b.amount)}
                    </span>
                  </li>
                );
              })}
            </ol>
            {list.length > COLLAPSED && (
              <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => setExpanded((v) => !v)}>
                {expanded ? 'Show fewer' : `Show all ${list.length} bids`}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
