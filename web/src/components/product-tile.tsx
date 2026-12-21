import { Link } from 'react-router';
import { TrophyIcon } from 'lucide-react';
import { auctionPhase } from '@/lib/auction';
import { useServerNow } from '@/lib/clock';
import { formatINR, pluralize } from '@/lib/format';
import type { ProductSummary } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Countdown } from './countdown';
import { ProductImage } from './product-image';
import { Badge } from './ui/badge';
import { Skeleton } from './ui/skeleton';

/** Top-right pill: live countdown, "Starts in…", or the closed state. */
function TileStatus({ product }: { product: ProductSummary }) {
  const now = useServerNow();
  const a = product.auction;
  if (!a) {
    return product.stock <= 0 ? (
      <Badge tone="image-red">Sold out</Badge>
    ) : null;
  }
  switch (auctionPhase(a, now)) {
    case 'scheduled':
      return <Countdown to={a.startAt} prefix="Starts in" neutral="image-blue" urgency={false} onImage />;
    case 'live':
      return <Countdown to={a.endAt} onImage />;
    case 'sold':
      return (
        <Badge tone="image-green">Sold</Badge>
      );
    case 'bought_now':
      return (
        <Badge tone="image-green">Bought now</Badge>
      );
    default:
      return (
        <Badge tone="overlay">Ended</Badge>
      );
  }
}

function PriceBlock({ product }: { product: ProductSummary }) {
  const a = product.auction;
  let label = 'Price';
  let amount: number | null = product.price;
  if (a) {
    if (a.status === 'sold') {
      label = 'Sold for';
      amount = a.currentAmount;
    } else if (a.status === 'bought_now') {
      label = 'Bought for';
      amount = a.buyNowPrice ?? a.currentAmount;
    } else if (a.currentAmount !== null) {
      label = a.status === 'unsold' ? 'Highest bid' : 'Current bid';
      amount = a.currentAmount;
    } else {
      label = 'Starting at';
      amount = a.startingPrice;
    }
  }
  return (
    <div className="mt-2 flex items-end justify-between gap-2">
      <div className="min-w-0">
        <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</div>
        <div className="tabular text-lg leading-tight font-bold sm:text-xl">{formatINR(amount)}</div>
      </div>
      {a?.leaderIsYou && a.status === 'open' && (
        <Badge tone="green" title="You're the highest bidder">
          <TrophyIcon /> <span className="hidden sm:inline">Winning</span>
        </Badge>
      )}
    </div>
  );
}

function metaLine(p: ProductSummary): { text: string; warn?: boolean } {
  if (p.auction) return { text: pluralize(p.auction.bidCount, 'bid') };
  if (p.stock <= 0) return { text: 'Out of stock', warn: true };
  if (p.stock <= 5) return { text: `${p.stock} left`, warn: p.stock <= 2 };
  return { text: 'In stock' };
}

export function ProductTile({
  product,
  index = 0,
  className,
  eager,
}: {
  product: ProductSummary;
  index?: number;
  className?: string;
  eager?: boolean;
}) {
  const a = product.auction;
  const meta = metaLine(product);
  return (
    <Link
      to={`/p/${product.id}`}
      className={cn(
        'group flex flex-col rounded-2xl border bg-card shadow-xs outline-none transition duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/50',
        'animate-in fade-in-0 slide-in-from-bottom-2 fill-mode-both duration-300',
        className,
      )}
      style={{ animationDelay: `${Math.min(index, 12) * 30}ms` }}
    >
      <div className="relative aspect-[4/3] overflow-hidden rounded-t-2xl bg-muted">
        <ProductImage
          src={product.image}
          alt={product.title}
          eager={eager}
          className="transition-transform duration-300 group-hover:scale-[1.02]"
        />
        <div className="absolute inset-x-2 top-2 flex items-start justify-between gap-1">
          <Badge tone="overlay">{a ? 'Auction' : 'Fixed'}</Badge>
          <TileStatus product={product} />
        </div>
        {a?.buyNowAvailable && a.status === 'open' && a.buyNowPrice !== null && (
          <Badge tone="image-indigo" className="tabular absolute bottom-2 left-2">
            Buy-Now {formatINR(a.buyNowPrice)}
          </Badge>
        )}
      </div>
      <div className="flex flex-1 flex-col p-3">
        <h3 className="line-clamp-2 min-h-[2.5rem] text-sm leading-5 font-semibold">{product.title}</h3>
        <p className="mt-1 truncate text-xs text-muted-foreground">
          {product.category.name} •{' '}
          <span className={cn(meta.warn && 'font-medium text-amber-700 dark:text-amber-400')}>{meta.text}</span>
        </p>
        <div className="mt-auto">
          <PriceBlock product={product} />
        </div>
      </div>
    </Link>
  );
}

export function ProductTileSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('flex flex-col rounded-2xl border bg-card', className)}>
      <Skeleton className="aspect-[4/3] rounded-t-2xl rounded-b-none" />
      <div className="space-y-2 p-3">
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-3 w-1/2" />
        <Skeleton className="mt-3 h-6 w-1/3" />
      </div>
    </div>
  );
}
