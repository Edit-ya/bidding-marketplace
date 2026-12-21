import { useState } from 'react';
import { Link } from 'react-router';
import { Loader2Icon, RefreshCwIcon, ScaleIcon, SparklesIcon } from 'lucide-react';
import { Carousel, CarouselItem } from '@/components/carousel';
import { ProductTile, ProductTileSkeleton } from '@/components/product-tile';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api';
import { effectivePrice } from '@/lib/auction';
import { formatINR } from '@/lib/format';
import type { ProductSummary, Verdict } from '@/lib/types';
import { useGuidance, useSimilar } from './product-queries';

export function SimilarItems({ productId }: { productId: number }) {
  const { data, isPending, isError } = useSimilar(productId);
  if (isError || (!isPending && data.items.length === 0)) return null;
  return (
    <section aria-labelledby="similar-title" className="space-y-2">
      <h2 id="similar-title" className="flex items-center gap-2 text-base font-semibold">
        Similar items
        {data?.mode === 'ai' && (
          <Badge tone="indigo" title="Picked by meaning (embeddings), not just category">
            <SparklesIcon /> AI
          </Badge>
        )}
      </h2>
      <Carousel label="Similar items">
        {isPending
          ? Array.from({ length: 4 }, (_, i) => (
              <CarouselItem key={i}>
                <ProductTileSkeleton />
              </CarouselItem>
            ))
          : data.items.map((p, i) => (
              <CarouselItem key={p.id}>
                <ProductTile product={p} index={i} className="h-full" />
              </CarouselItem>
            ))}
      </Carousel>
    </section>
  );
}

const VERDICT: Record<Verdict, { label: string; className: string }> = {
  low: {
    label: 'Good deal',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
  fair: {
    label: 'Fair price',
    className: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300',
  },
  high: {
    label: 'Above market',
    className: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
  },
};

function comparedLabel(p: ProductSummary) {
  const a = p.auction;
  if (!a) return 'fixed price';
  if (a.status === 'sold') return 'sold at auction';
  if (a.status === 'bought_now') return 'bought now';
  if (a.status === 'open') return 'current bid';
  return 'auction';
}

/** "Is this a fair price?" — loads lazily because the model can take several seconds. */
export function PriceGuidance({ productId }: { productId: number }) {
  const [asked, setAsked] = useState(false);
  const q = useGuidance(productId, asked);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ScaleIcon className="size-4 text-muted-foreground" /> Is this a fair price?
        </CardTitle>
        <CardDescription>Compares this listing with similar items, sold auctions and fixed prices.</CardDescription>
      </CardHeader>
      <CardContent>
        {!asked ? (
          <Button variant="outline" onClick={() => setAsked(true)}>
            <SparklesIcon className="text-primary" /> Ask the AI
          </Button>
        ) : q.isPending ? (
          <div className="space-y-3" role="status">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" /> Asking the AI…
            </p>
            <Skeleton className="h-6 w-28 rounded-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        ) : q.isError ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{errorMessage(q.error, 'Price guidance is unavailable right now.')}</p>
            <Button variant="ghost" size="sm" onClick={() => void q.refetch()}>
              <RefreshCwIcon /> Try again
            </Button>
          </div>
        ) : q.data.mode === 'unavailable' ? (
          <p className="text-sm text-muted-foreground">{q.data.notice}</p>
        ) : (
          <div className="animate-in space-y-3 fade-in-0">
            <span
              className={`inline-flex items-center rounded-full border px-3 py-1 text-sm font-semibold ${VERDICT[q.data.verdict].className}`}
            >
              {VERDICT[q.data.verdict].label}
            </span>
            <p className="text-sm leading-relaxed">{q.data.reasoning}</p>
            {q.data.compared.length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">Compared with</p>
                <ul className="divide-y rounded-lg border">
                  {q.data.compared.map((p) => (
                    <li key={p.id}>
                      <Link
                        to={`/p/${p.id}`}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-sm transition hover:bg-accent"
                      >
                        <span className="min-w-0 truncate">{p.title}</span>
                        <span className="shrink-0 text-right">
                          <span className="tabular font-semibold">{formatINR(effectivePrice(p))}</span>
                          <span className="block text-[11px] text-muted-foreground">{comparedLabel(p)}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
