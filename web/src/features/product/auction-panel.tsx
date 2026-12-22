import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  BotIcon,
  CheckCircle2Icon,
  GavelIcon,
  InfoIcon,
  Loader2Icon,
  LogInIcon,
  PartyPopperIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  TimerResetIcon,
  TrophyIcon,
  ZapIcon,
} from 'lucide-react';
import { Countdown } from '@/components/countdown';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FieldError } from '@/components/ui/label';
import { errorMessage, isApiError } from '@/lib/api';
import { auctionPhase, quickBidAmount, type AuctionPhase } from '@/lib/auction';
import { loginHref, useAuth } from '@/lib/auth';
import { useServerNow } from '@/lib/clock';
import { formatDateTime, formatINR, pluralize } from '@/lib/format';
import { useLiveProduct, useLiveStatus } from '@/lib/live-store';
import { qk } from '@/lib/query-keys';
import type { AuctionInfo, ProductDetail } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useBuyNow, useCancelMaxBid, useMaxBid, usePlaceBid, useSetMaxBid } from './product-queries';

export function LiveDot() {
  const status = useLiveStatus();
  const live = status === 'live';
  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
      title={live ? 'Updates arrive instantly' : 'Reconnecting to live updates…'}
    >
      <span className="relative flex size-2">
        {live && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" />}
        <span className={cn('relative inline-flex size-2 rounded-full', live ? 'bg-emerald-500' : 'bg-amber-500')} />
      </span>
      {live ? 'Live updates' : 'Reconnecting…'}
    </span>
  );
}

/** "Extended +2 min" for a minute after anti-sniping moved the end time. */
export function ExtendedBadge({ productId }: { productId: number }) {
  const live = useLiveProduct(productId);
  useServerNow(); // re-render every second so the badge expires on time
  if (!live.extendedAt || Date.now() - live.extendedAt > 60_000) return null;
  const mins = Math.max(1, Math.round(live.extendedByMs / 60_000));
  return (
    <Badge tone="amber" className="animate-in fade-in-0 zoom-in-95">
      <TimerResetIcon /> Extended +{mins} min
    </Badge>
  );
}

function CurrentBidCard({ product, a }: { product: ProductDetail; a: AuctionInfo }) {
  const live = useLiveProduct(product.id);
  const hasBids = a.currentAmount !== null;
  return (
    <div aria-live="polite" aria-atomic="true" className="rounded-xl border bg-background/60">
      <div key={live.flash} className={cn('rounded-xl p-4', live.flash > 0 && 'animate-bid-flash')}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {hasBids ? 'Current bid' : 'Starting bid'}
          </span>
          <span className="tabular text-xs text-muted-foreground">{pluralize(a.bidCount, 'bid')}</span>
        </div>
        <div className="tabular mt-1 text-[32px] leading-none font-bold tracking-tight sm:text-4xl">
          {formatINR(a.currentAmount ?? a.startingPrice)}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {a.leaderIsYou && (
            <Badge tone="green">
              <TrophyIcon /> You're the highest bidder
            </Badge>
          )}
          {a.hasReserve &&
            (a.reserveMet ? (
              <Badge tone="green">
                <ShieldCheckIcon /> Reserve met
              </Badge>
            ) : (
              <Badge tone="amber">
                <ShieldAlertIcon /> Reserve not met
              </Badge>
            ))}
        </div>
      </div>
    </div>
  );
}

function BidForm({ product, a, phase }: { product: ProductDetail; a: AuctionInfo; phase: AuctionPhase }) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const placeBid = usePlaceBid(product.id);
  const [amount, setAmount] = useState(String(a.nextMinimum));
  const [error, setError] = useState<string | null>(null);
  const edited = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Follow the live minimum unless the user typed something higher themselves.
  useEffect(() => {
    setAmount((prev) => {
      const n = Number(prev);
      return !edited.current || !Number.isFinite(n) || n < a.nextMinimum ? String(a.nextMinimum) : prev;
    });
  }, [a.nextMinimum]);

  if (!user) {
    return (
      <Button asChild size="lg" className="w-full">
        <Link to={loginHref(location.pathname)}>
          <LogInIcon /> Log in to bid
        </Link>
      </Button>
    );
  }

  // Outbidding yourself would only raise your own price, so the server refuses it (unless the reserve
  // isn't met yet). A maximum is how to bid more, and only if someone outbids you.
  if (a.leaderIsYou && a.reserveMet) {
    return (
      <p
        id="bid-form"
        className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200"
      >
        <TrophyIcon className="mt-0.5 size-4 shrink-0" />
        <span>
          You're the highest bidder, so there's nothing to bid for now. To go higher only if someone outbids you, set a
          maximum below.
        </span>
      </p>
    );
  }

  const disabled = phase !== 'live';
  const value = Number(amount);
  const quick = [1, 2, 5].map((k) => ({ k, value: quickBidAmount(a, k) }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!Number.isInteger(value) || value <= 0) {
      setError('Enter a whole rupee amount');
      inputRef.current?.focus();
      return;
    }
    setError(null);
    placeBid.mutate(value, {
      onSuccess: ({ auction }) => {
        edited.current = false;
        setAmount(String(auction.nextMinimum));
        if (auction.leaderIsYou) toast.success(`Bid placed: ${formatINR(value)}`, { description: "You're the highest bidder." });
        else
          toast.warning(`Bid placed: ${formatINR(value)}`, {
            description: `Another bidder is still ahead at ${formatINR(auction.currentAmount)}. Next minimum ${formatINR(auction.nextMinimum)}.`,
          });
      },
      onError: (err) => {
        if (isApiError(err) && err.status === 401) {
          navigate(loginHref(location.pathname));
          return;
        }
        setError(errorMessage(err, 'Your bid did not go through'));
        if (isApiError(err, 'BID_TOO_LOW') && typeof err.body.nextMinimum === 'number') {
          edited.current = false;
          setAmount(String(err.body.nextMinimum));
        }
        void qc.invalidateQueries({ queryKey: qk.product(product.id) });
        void qc.invalidateQueries({ queryKey: qk.bids(product.id) });
      },
    });
  };

  return (
    <form id="bid-form" onSubmit={submit} className="scroll-mt-24 space-y-3" noValidate>
      {a.leaderIsYou && (
        <p className="text-sm text-muted-foreground">You lead, but the reserve isn't met yet: a higher bid of your own can reach it.</p>
      )}
      <div className="flex items-baseline justify-between text-sm">
        <label htmlFor="bid-amount" className="font-medium">
          Your bid
        </label>
        <span className="text-muted-foreground">
          Next minimum: <span className="tabular font-semibold text-foreground">{formatINR(a.nextMinimum)}</span>
        </span>
      </div>
      <div className="relative">
        <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-base font-semibold text-muted-foreground">
          ₹
        </span>
        <input
          ref={inputRef}
          id="bid-amount"
          inputMode="numeric"
          autoComplete="off"
          disabled={disabled || placeBid.isPending}
          value={amount}
          onChange={(e) => {
            edited.current = true;
            setError(null);
            setAmount(e.target.value.replace(/[^\d]/g, ''));
          }}
          aria-invalid={!!error}
          aria-describedby={error ? 'bid-error' : undefined}
          className="tabular h-12 w-full rounded-md border border-input bg-card pr-3 pl-8 text-lg font-semibold shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-60 aria-invalid:border-destructive"
        />
      </div>
      <div className="grid grid-cols-3 gap-2">
        {quick.map((q) => (
          <Button
            key={q.k}
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || placeBid.isPending}
            onClick={() => {
              edited.current = true;
              setError(null);
              setAmount(String(q.value));
            }}
            aria-label={`Set bid to ${formatINR(q.value)}`}
            className={cn('tabular h-9 flex-col gap-0 leading-tight', value === q.value && 'border-primary bg-primary/5 text-primary')}
          >
            <span className="text-[13px] font-semibold">+{q.k}×</span>
            <span className="text-[10px] font-normal text-muted-foreground">{formatINR(q.value)}</span>
          </Button>
        ))}
      </div>
      <FieldError id="bid-error">{error}</FieldError>
      <Button type="submit" size="lg" className="w-full text-base" disabled={disabled || placeBid.isPending || !amount}>
        {placeBid.isPending ? <Loader2Icon className="animate-spin" /> : <GavelIcon />}
        {placeBid.isPending ? 'Placing bid…' : value > 0 ? `Bid ${formatINR(value)}` : 'Place bid'}
      </Button>
    </form>
  );
}

/**
 * Proxy bidding: the buyer sets a maximum, and the server bids the minimum for them whenever they are
 * outbid, up to that amount (in the same locked transaction as the bid that outbid them).
 */
function MaxBidControl({ product, a }: { product: ProductDetail; a: AuctionInfo }) {
  const { user } = useAuth();
  const max = useMaxBid(product.id, !!user);
  const setMax = useSetMaxBid(product.id);
  const cancel = useCancelMaxBid(product.id);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!user || max.isPending) return null;

  const current = max.data?.maxBid ?? null;
  const passed = current != null && !a.leaderIsYou && current < a.nextMinimum;
  const suggestion = Math.max(current ?? 0, a.nextMinimum + 4 * a.minIncrement);
  const startEditing = () => {
    setValue(String(suggestion));
    setError(null);
    setEditing(true);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(value);
    if (!Number.isInteger(n) || n <= 0) {
      setError('Enter a whole rupee amount');
      return;
    }
    setMax.mutate(n, {
      onSuccess: ({ auction }) => {
        setEditing(false);
        toast.success(`Maximum set: ${formatINR(n)}`, {
          description: auction.leaderIsYou
            ? `You lead at ${formatINR(auction.currentAmount)}. We'll bid for you up to ${formatINR(n)}.`
            : `Another bidder's maximum outbid yours: they lead at ${formatINR(auction.currentAmount)}.`,
        });
      },
      onError: (err) => setError(errorMessage(err, "Your maximum wasn't saved")),
    });
  };

  if (editing) {
    return (
      <form onSubmit={submit} className="space-y-2 rounded-xl border border-dashed p-3" noValidate>
        <label htmlFor="max-bid" className="flex items-center gap-1.5 text-sm font-medium">
          <BotIcon className="size-4 text-primary" /> Your maximum
        </label>
        <p className="text-xs text-muted-foreground">
          Whenever someone outbids you, we bid the minimum for you, up to this amount. Other bidders see the bids, never
          your maximum.
        </p>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-semibold text-muted-foreground">₹</span>
            <input
              id="max-bid"
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              value={value}
              onChange={(e) => {
                setError(null);
                setValue(e.target.value.replace(/[^\d]/g, ''));
              }}
              aria-invalid={!!error}
              aria-describedby={error ? 'max-bid-error' : undefined}
              className="tabular h-10 w-full rounded-md border border-input bg-card pr-3 pl-7 font-semibold shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 aria-invalid:border-destructive"
            />
          </div>
          <Button type="submit" disabled={setMax.isPending || !value}>
            {setMax.isPending && <Loader2Icon className="animate-spin" />} Set maximum
          </Button>
        </div>
        <FieldError id="max-bid-error">{error}</FieldError>
        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </form>
    );
  }

  if (current != null) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed p-3 text-sm">
        <p className="flex items-center gap-1.5">
          <BotIcon className={cn('size-4 shrink-0', passed ? 'text-amber-600' : 'text-primary')} />
          {passed ? (
            <span>
              Your maximum of <span className="tabular font-semibold">{formatINR(current)}</span> has been passed.
            </span>
          ) : (
            <span>
              We bid for you up to <span className="tabular font-semibold">{formatINR(current)}</span>.
            </span>
          )}
        </p>
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" onClick={startEditing}>
            {passed ? 'Raise' : 'Change'}
          </Button>
          <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            Stop
          </Button>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={startEditing}
      className="flex w-full items-center gap-1.5 rounded-xl border border-dashed p-3 text-left text-sm text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
    >
      <BotIcon className="size-4" /> Bid automatically, up to a maximum you choose
    </button>
  );
}

/**
 * `buyNow` comes from AuctionPanel, not from a hook here: the stream's "closed" event can arrive before the
 * POST's response, which ends the auction on screen and unmounts this button, and TanStack Query drops the
 * callbacks passed to mutate() once their component is gone, so the move to the payment page never happened. `onBought` is the panel's too, for the same reason.
 */
function BuyNowButton({
  product,
  a,
  buyNow,
  onBought,
}: {
  product: ProductDetail;
  a: AuctionInfo;
  buyNow: ReturnType<typeof useBuyNow>;
  onBought: (orderId: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { user } = useAuth();
  const location = useLocation();
  const qc = useQueryClient();
  if (!a.buyNowAvailable || a.buyNowPrice === null) return null;

  const confirm = () =>
    buyNow.mutate(undefined, {
      onSuccess: ({ order }) => {
        setOpen(false);
        toast.success('It’s yours!', { description: `Order #${order.id} created — complete the payment.` });
        onBought(order.id);
      },
      onError: (err) => {
        setOpen(false);
        toast.error(errorMessage(err, 'Buy-Now is no longer available'));
        void qc.invalidateQueries({ queryKey: qk.product(product.id) });
      },
    });

  return (
    <>
      <Button
        variant="outline-primary"
        size="lg"
        className="w-full"
        onClick={() => (user ? setOpen(true) : navigate(loginHref(location.pathname)))}
      >
        <ZapIcon /> Buy now for <span className="tabular">{formatINR(a.buyNowPrice)}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Buy now for {formatINR(a.buyNowPrice)}?</DialogTitle>
            <DialogDescription>
              This ends the auction right away and creates an order for “{product.title}”. You'll pay on the next screen.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button onClick={confirm} disabled={buyNow.isPending}>
              {buyNow.isPending && <Loader2Icon className="animate-spin" />} Confirm purchase
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function EndedState({ a, phase }: { a: AuctionInfo; phase: AuctionPhase }) {
  if (phase === 'ended') {
    return (
      <div className="flex items-center gap-2 rounded-xl border bg-muted/50 p-4 text-sm text-muted-foreground" role="status">
        <Loader2Icon className="size-4 animate-spin" /> Bidding has closed — confirming the result…
      </div>
    );
  }
  const won = a.winnerIsYou && (phase === 'sold' || phase === 'bought_now');
  const headline =
    phase === 'sold'
      ? `Sold for ${formatINR(a.currentAmount)}`
      : phase === 'bought_now'
        ? `Bought now for ${formatINR(a.buyNowPrice ?? a.currentAmount)}`
        : a.bidCount > 0 && a.hasReserve && !a.reserveMet
          ? 'Ended — reserve not met'
          : 'Ended — no winning bid';

  return (
    <div className="space-y-3">
      <div
        className={cn(
          'rounded-xl border p-4',
          phase === 'unsold' ? 'bg-muted/50' : 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-500/30 dark:bg-emerald-500/10',
        )}
      >
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Auction ended</p>
        <p className="tabular mt-1 text-2xl font-bold">{headline}</p>
        {phase === 'unsold' && a.currentAmount !== null && (
          <p className="tabular mt-1 text-sm text-muted-foreground">Highest bid {formatINR(a.currentAmount)}</p>
        )}
      </div>
      {won && (
        <div className="flex flex-col gap-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 sm:flex-row sm:items-center dark:border-emerald-500/40 dark:bg-emerald-500/10">
          <PartyPopperIcon className="size-6 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div className="flex-1">
            <p className="font-semibold text-emerald-900 dark:text-emerald-200">
              {phase === 'sold' ? 'You won!' : 'You bought this!'}
            </p>
            <p className="text-sm text-emerald-800/80 dark:text-emerald-300/80">Pay now to complete your order.</p>
          </div>
          <Button asChild className="bg-emerald-600 text-white hover:bg-emerald-600/90 dark:bg-emerald-500 dark:text-zinc-950">
            <Link to="/account?tab=wins">Pay now</Link>
          </Button>
        </div>
      )}
    </div>
  );
}

export function AuctionPanel({ product }: { product: ProductDetail }) {
  const a = product.auction!;
  const buyNow = useBuyNow(product.id); // here, so it outlives the Buy-Now button (see BuyNowButton)
  const navigate = useNavigate();
  const toPayment = (orderId: number) => navigate(`/orders/${orderId}/pay`);
  const now = useServerNow();
  const phase = auctionPhase(a, now);
  const qc = useQueryClient();

  // The clock moved the phase (scheduled → live, live → ended): fetch the server's view shortly after,
  // since no event covers an auction opening, and the `closed` event may lag a moment.
  const lastPhase = useRef(phase);
  useEffect(() => {
    if (lastPhase.current === phase) return;
    lastPhase.current = phase;
    const t = setTimeout(() => void qc.invalidateQueries({ queryKey: qk.product(product.id) }), 1200);
    return () => clearTimeout(t);
  }, [phase, qc, product.id]);

  // Safety net: if the close is slow to arrive, poll a little.
  useEffect(() => {
    if (phase !== 'ended') return;
    const t = setInterval(() => void qc.invalidateQueries({ queryKey: qk.product(product.id) }), 4000);
    return () => clearInterval(t);
  }, [phase, qc, product.id]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {phase === 'live' && <Countdown to={a.endAt} size="lg" />}
        {phase === 'scheduled' && (
          <Countdown to={a.startAt} prefix="Starts in" size="lg" urgency={false} neutral="blue" />
        )}
        {phase === 'live' && <ExtendedBadge productId={product.id} />}
        {(phase === 'live' || phase === 'scheduled') && (
          <span className="ml-auto">
            <LiveDot />
          </span>
        )}
      </div>

      {phase === 'live' || phase === 'scheduled' ? (
        <>
          <CurrentBidCard product={product} a={a} />
          {phase === 'scheduled' && (
            <p className="flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:bg-blue-500/10 dark:text-blue-300">
              <InfoIcon className="size-4 shrink-0" /> Bidding opens {formatDateTime(a.startAt)}.
            </p>
          )}
          {product.seller.isYou ? (
            <p className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
              <InfoIcon className="size-4 shrink-0" /> This is your listing. You can follow the bids here, but not bid on it or buy it.
            </p>
          ) : (
            <>
              <BidForm product={product} a={a} phase={phase} />
              {phase === 'live' && <MaxBidControl product={product} a={a} />}
              {phase === 'live' && <BuyNowButton product={product} a={a} buyNow={buyNow} onBought={toPayment} />}
            </>
          )}
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0" />
            Ends {formatDateTime(a.endAt)}. A bid in the final minutes extends the auction, so nobody can snipe it.
          </p>
        </>
      ) : (
        <EndedState a={a} phase={phase} />
      )}
    </div>
  );
}
