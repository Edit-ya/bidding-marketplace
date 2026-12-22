import { GavelIcon } from 'lucide-react';
import { Countdown } from '@/components/countdown';
import { Button } from '@/components/ui/button';
import { auctionPhase } from '@/lib/auction';
import { useServerNow } from '@/lib/clock';
import { formatINR } from '@/lib/format';
import { useLiveProduct } from '@/lib/live-store';
import type { ProductDetail } from '@/lib/types';
import { cn } from '@/lib/utils';

/** Phones only: current bid, timer and a Bid button that jumps to the bid form. */
export function MobileBidBar({ product }: { product: ProductDetail }) {
  const a = product.auction;
  const now = useServerNow();
  const live = useLiveProduct(product.id);
  if (!a) return null;
  const phase = auctionPhase(a, now);
  if (phase !== 'live' && phase !== 'scheduled') return null;

  const goToForm = () => {
    const form = document.getElementById('bid-form');
    const target = form ?? document.getElementById('action-panel');
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => document.getElementById('bid-amount')?.focus({ preventScroll: true }), 450);
  };

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgb(0_0_0/0.06)] backdrop-blur lg:hidden">
      <div className="mx-auto flex max-w-2xl items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            {a.currentAmount !== null ? 'Current bid' : 'Starting bid'}
          </div>
          <div
            key={live.flash}
            className={cn('tabular w-fit rounded px-0.5 text-xl leading-tight font-bold', live.flash > 0 && 'animate-bid-flash')}
          >
            {formatINR(a.currentAmount ?? a.startingPrice)}
          </div>
        </div>
        {phase === 'live' ? (
          <Countdown to={a.endAt} />
        ) : (
          <Countdown to={a.startAt} prefix="Starts in" urgency={false} neutral="blue" />
        )}
        {/* no Bid button for the seller, or for the leader (who can't outbid themselves once the reserve is met) */}
        {!product.seller.isYou && !(a.leaderIsYou && a.reserveMet) && (
          <Button onClick={goToForm} disabled={phase !== 'live'} className="h-10 px-5">
            <GavelIcon /> Bid
          </Button>
        )}
      </div>
    </div>
  );
}
