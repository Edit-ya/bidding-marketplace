import { Badge, type BadgeTone } from '@/components/ui/badge';
import { auctionPhase } from '@/lib/auction';
import { useServerNow } from '@/lib/clock';
import type { ProductSummary } from '@/lib/types';

export function adminStatus(p: ProductSummary, now: number): { label: string; tone: BadgeTone } {
  if (!p.auction) return p.stock > 0 ? { label: 'In stock', tone: 'green' } : { label: 'Out of stock', tone: 'red' };
  switch (auctionPhase(p.auction, now)) {
    case 'scheduled':
      return { label: 'Scheduled', tone: 'zinc' };
    case 'live':
      return { label: 'Live', tone: 'blue' };
    case 'ended':
      return { label: 'Ended', tone: 'zinc' };
    case 'sold':
      return { label: 'Sold', tone: 'green' };
    case 'unsold':
      return { label: 'Unsold', tone: 'red' };
    case 'bought_now':
      return { label: 'Bought now', tone: 'green' };
  }
}

export function AdminStatusBadge({ product }: { product: ProductSummary }) {
  const now = useServerNow();
  const s = adminStatus(product, now);
  return (
    <Badge tone={s.tone}>
      {s.label === 'Live' && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
      {s.label}
    </Badge>
  );
}
