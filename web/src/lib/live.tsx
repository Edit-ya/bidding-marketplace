import { useEffect, useRef } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { serverNow, syncServerClock } from './api';
import { useAuth } from './auth';
import { findCachedProduct, patchAuction, patchProductEverywhere } from './cache';
import { catalogueApi } from './endpoints';
import { formatINR } from './format';
import { bumpFlash, firstSighting, markExtended, setLiveStatus } from './live-store';
import { qk } from './query-keys';
import type { Bid, BidEvent, ClosedEvent, HelloEvent, ProductChangedEvent } from './types';

const DEFAULT_EXTENSION_MS = 2 * 60_000;

type Go = (path: string) => void;

function parse<T>(e: Event): T | null {
  try {
    return JSON.parse((e as MessageEvent<string>).data) as T;
  } catch {
    return null;
  }
}

/** The product's title for a toast: from the cache, else fetched (events only carry the id). */
async function titleOf(qc: QueryClient, id: number): Promise<string> {
  const cached = findCachedProduct(qc, id)?.title;
  if (cached) return cached;
  try {
    const p = await qc.fetchQuery({ queryKey: qk.product(id), queryFn: () => catalogueApi.product(id) });
    return p.title;
  } catch {
    return 'an auction';
  }
}

/** Apply a live bid to every cache: the product (detail, lists, carousels, my bids, admin) and its bid list. */
export function applyBid(qc: QueryClient, ev: BidEvent) {
  patchProductEverywhere(
    qc,
    ev.productId,
    patchAuction((a) =>
      a.bidCount > ev.bidCount
        ? a // never move backwards (replayed or out-of-order event)
        : {
            ...a,
            status: a.status === 'scheduled' ? 'open' : a.status,
            currentAmount: ev.amount,
            bidCount: ev.bidCount,
            endAt: ev.endAt,
            nextMinimum: ev.nextMinimum,
            reserveMet: ev.reserveMet,
            buyNowAvailable: ev.buyNowAvailable,
            leaderIsYou: ev.isYou,
          },
    ),
  );

  qc.setQueryData<Bid[]>(qk.bids(ev.productId), (old) => {
    if (!old || old.some((b) => b.amount === ev.amount)) return old;
    const row: Bid = {
      id: -Math.round(serverNow()), // temporary id; rows are keyed by amount
      amount: ev.amount,
      bidder: ev.bidder,
      isYou: ev.isYou,
      auto: ev.auto ?? false,
      createdAt: new Date(serverNow()).toISOString(),
    };
    return [row, ...old].sort((x, y) => y.amount - x.amount);
  });
}

function onBid(qc: QueryClient, ev: BidEvent, navigate: Go) {
  const fresh = firstSighting(`${ev.productId}:${ev.amount}`);
  const prevEnd = findCachedProduct(qc, ev.productId)?.auction?.endAt;

  applyBid(qc, ev);
  void qc.invalidateQueries({ queryKey: qk.products, refetchType: 'none' }); // lists: patched now, refetch on next visit
  void qc.invalidateQueries({ queryKey: qk.myBids });
  void qc.invalidateQueries({ queryKey: qk.adminStats });

  if (!fresh) return;
  bumpFlash(ev.productId);

  if (ev.extended) {
    const by = prevEnd ? new Date(ev.endAt).getTime() - new Date(prevEnd).getTime() : 0;
    markExtended(ev.productId, by > 0 ? by : DEFAULT_EXTENSION_MS);
  }

  if (ev.previousLeaderWasYou && !ev.isYou) {
    void titleOf(qc, ev.productId).then((title) =>
      toast.warning(`You've been outbid on ${title}`, {
        description: `Current bid ${formatINR(ev.amount)} · next minimum ${formatINR(ev.nextMinimum)}`,
        action: { label: 'Bid again', onClick: () => navigate(`/p/${ev.productId}`) },
        duration: 8000,
      }),
    );
  }
}

function onClosed(qc: QueryClient, ev: ClosedEvent, navigate: Go) {
  patchProductEverywhere(
    qc,
    ev.productId,
    patchAuction((a) => ({
      ...a,
      status: ev.status,
      currentAmount: ev.amount ?? a.currentAmount,
      buyNowAvailable: false,
      winnerIsYou: ev.winnerIsYou,
      leaderIsYou: ev.status === 'sold' ? ev.winnerIsYou : a.leaderIsYou,
    })),
  );
  void qc.invalidateQueries({ queryKey: qk.product(ev.productId) });
  void qc.invalidateQueries({ queryKey: qk.bids(ev.productId) });
  void qc.invalidateQueries({ queryKey: qk.endingSoon });
  void qc.invalidateQueries({ queryKey: qk.products, refetchType: 'none' });
  void qc.invalidateQueries({ queryKey: ['me'] });
  void qc.invalidateQueries({ queryKey: qk.orders });
  void qc.invalidateQueries({ queryKey: qk.admin });

  if (ev.winnerIsYou && ev.status === 'sold' && firstSighting(`${ev.productId}:closed`)) {
    void titleOf(qc, ev.productId).then((title) =>
      toast.success(`You won ${title}!`, {
        description: `Winning bid ${formatINR(ev.amount)}. Pay now to complete your order.`,
        action: { label: 'My wins', onClick: () => navigate('/account?tab=wins') },
        duration: 12000,
      }),
    );
  }
}

function onProductChanged(qc: QueryClient, ev: ProductChangedEvent) {
  void qc.invalidateQueries({ queryKey: qk.product(ev.productId) });
  void qc.invalidateQueries({ queryKey: qk.products });
  void qc.invalidateQueries({ queryKey: qk.cart });
  void qc.invalidateQueries({ queryKey: qk.adminProducts });
}

/** After a gap in the stream we may have missed events: refetch whatever is on screen. */
function resync(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ['product'] });
  void qc.invalidateQueries({ queryKey: ['bids'] });
  void qc.invalidateQueries({ queryKey: qk.products });
}

/**
 * Opens one EventSource for the whole app. It reconnects when the signed-in user changes, because
 * the server personalises `isYou` / `previousLeaderWasYou` / `winnerIsYou` per connection (cookie).
 */
export function LiveUpdates() {
  const qc = useQueryClient();
  const navigateNow = useNavigate();
  const navRef = useRef(navigateNow);
  navRef.current = navigateNow;
  const { user, isLoading } = useAuth();
  const userKey = isLoading ? undefined : (user?.id ?? 0);

  useEffect(() => {
    const navigate: Go = (path) => void navRef.current(path);
    if (userKey === undefined || typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let hadGap = false;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      setLiveStatus(attempts === 0 ? 'connecting' : 'reconnecting');
      es = new EventSource('/api/events', { withCredentials: true });

      es.addEventListener('hello', (e) => {
        const d = parse<HelloEvent>(e);
        if (d && typeof d.serverNow === 'number') syncServerClock(d.serverNow);
        setLiveStatus('live');
        attempts = 0;
        if (hadGap) {
          hadGap = false;
          resync(qc);
        }
      });
      es.onopen = () => setLiveStatus('live');
      es.addEventListener('bid', (e) => {
        const d = parse<BidEvent>(e);
        if (d) onBid(qc, d, navigate);
      });
      es.addEventListener('closed', (e) => {
        const d = parse<ClosedEvent>(e);
        if (d) onClosed(qc, d, navigate);
      });
      es.addEventListener('product', (e) => {
        const d = parse<ProductChangedEvent>(e);
        if (d) onProductChanged(qc, d);
      });
      es.onerror = () => {
        setLiveStatus('reconnecting');
        // Either way, refetch what's on screen once we're back: the replay brings the toasts, but it
        // has a limit, and the server also ends streams on purpose after its own database reconnect.
        hadGap = true;
        // CONNECTING = the browser retries by itself (with Last-Event-ID, so the server replays).
        // CLOSED = it gave up (e.g. a 502 from the proxy while the API restarts): retry with backoff.
        if (es && es.readyState === EventSource.CLOSED) {
          es.close();
          attempts += 1;
          retryTimer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(attempts, 5)));
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      es?.close();
    };
  }, [userKey, qc]);

  return null;
}
