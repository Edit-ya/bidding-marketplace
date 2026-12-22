import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { GavelIcon, PackageIcon, ReceiptIcon, TrophyIcon } from 'lucide-react';
import { Countdown } from '@/components/countdown';
import { ProductImage } from '@/components/product-image';
import { EmptyState, ErrorState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { OrderStatusPill, SOURCE_LABEL, useOrders } from '@/features/orders/order-bits';
import { auctionPhase } from '@/lib/auction';
import { useAuth } from '@/lib/auth';
import { useServerNow } from '@/lib/clock';
import { orderApi } from '@/lib/endpoints';
import { formatDateTime, formatINR } from '@/lib/format';
import { qk } from '@/lib/query-keys';
import type { MyBidEntry } from '@/lib/types';
import { useDocumentTitle } from '@/lib/use-document-title';

type Tab = 'orders' | 'wins' | 'bids';
const TABS: Tab[] = ['orders', 'wins', 'bids'];

function ListSkeleton() {
  return (
    <div className="space-y-3">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-24 w-full rounded-xl" />
      ))}
    </div>
  );
}

function Thumb({ src, alt, to }: { src: string; alt: string; to: string }) {
  return (
    <Link to={to} className="size-16 shrink-0 overflow-hidden rounded-lg border bg-muted sm:size-20">
      <ProductImage src={src} alt={alt} />
    </Link>
  );
}

function OrdersTab() {
  const q = useOrders();
  if (q.isPending) return <ListSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0)
    return (
      <EmptyState
        icon={<ReceiptIcon />}
        title="No orders yet"
        action={
          <Button asChild variant="outline">
            <Link to="/">Start shopping</Link>
          </Button>
        }
      >
        Orders from your cart, Buy-Now purchases and won auctions show up here.
      </EmptyState>
    );

  return (
    <ul className="space-y-3">
      {q.data.map((o) => (
        <li key={o.id}>
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
              <div className="text-sm">
                <span className="font-semibold">Order #{o.id}</span>
                <span className="text-muted-foreground"> · {formatDateTime(o.createdAt)}</span>
              </div>
              <OrderStatusPill status={o.status} />
            </div>
            <ul className="divide-y px-4">
              {o.items.map((it) => (
                <li key={`${it.productId}-${it.source}`} className="flex items-center gap-3 py-2.5">
                  <Thumb src={it.image} alt={it.title} to={`/p/${it.productId}`} />
                  <div className="min-w-0 flex-1">
                    <Link to={`/p/${it.productId}`} className="line-clamp-2 text-sm font-medium hover:underline">
                      {it.title}
                    </Link>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="tabular">
                        {it.qty} × {formatINR(it.unitPrice)}
                      </span>
                      {it.source !== 'cart' && <Badge tone="indigo">{SOURCE_LABEL[it.source]}</Badge>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between gap-3 border-t px-4 py-3">
              <div>
                <span className="text-xs text-muted-foreground">Total </span>
                <span className="tabular text-lg font-bold">{formatINR(o.total)}</span>
                {o.paidAt && <span className="ml-2 text-xs text-muted-foreground">paid {formatDateTime(o.paidAt)}</span>}
              </div>
              {o.status === 'pending_payment' && (
                <Button asChild size="sm">
                  <Link to={`/orders/${o.id}/pay`}>Pay now</Link>
                </Button>
              )}
            </div>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function WinsTab() {
  const q = useQuery({ queryKey: qk.wins, queryFn: orderApi.wins });
  if (q.isPending) return <ListSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0)
    return (
      <EmptyState
        icon={<TrophyIcon />}
        title="No wins yet"
        action={
          <Button asChild variant="outline">
            <Link to="/?type=auction&sort=ending_soon">Browse live auctions</Link>
          </Button>
        }
      >
        Auctions you win appear here, ready to pay.
      </EmptyState>
    );

  return (
    <ul className="space-y-3">
      {q.data.map((w) => (
        <li key={w.product.id}>
          <Card className="flex items-center gap-3 p-3 sm:gap-4 sm:p-4">
            <Thumb src={w.product.image} alt={w.product.title} to={`/p/${w.product.id}`} />
            <div className="min-w-0 flex-1">
              <Link to={`/p/${w.product.id}`} className="line-clamp-2 text-sm font-medium hover:underline">
                {w.product.title}
              </Link>
              <p className="mt-0.5 text-xs text-muted-foreground">Closed {formatDateTime(w.closedAt)}</p>
              <p className="mt-1 text-sm">
                Won for <span className="tabular font-bold">{formatINR(w.amount)}</span>
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2">
              {w.order.status === 'pending_payment' ? (
                <>
                  <OrderStatusPill status="pending_payment" />
                  <Button asChild size="sm">
                    <Link to={`/orders/${w.order.id}/pay`}>Pay now</Link>
                  </Button>
                </>
              ) : (
                <OrderStatusPill status="paid" />
              )}
            </div>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function BidStatus({ entry }: { entry: MyBidEntry }) {
  const now = useServerNow();
  const a = entry.product.auction;
  if (!a) return null;
  const phase = auctionPhase(a, now);
  if (phase === 'live') {
    return (
      <div className="flex flex-col items-end gap-1.5">
        {entry.leading ? <Badge tone="green">Leading</Badge> : <Badge tone="red">Outbid</Badge>}
        <Countdown to={a.endAt} />
      </div>
    );
  }
  if (phase === 'scheduled') return <Badge tone="blue">Scheduled</Badge>;
  if ((phase === 'sold' || phase === 'bought_now') && a.winnerIsYou) return <Badge tone="green">Won</Badge>;
  return <Badge tone="zinc">Ended</Badge>;
}

function BidsTab() {
  const q = useQuery({ queryKey: qk.myBids, queryFn: orderApi.myBids });
  if (q.isPending) return <ListSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0)
    return (
      <EmptyState
        icon={<GavelIcon />}
        title="You haven't bid on anything yet"
        action={
          <Button asChild variant="outline">
            <Link to="/?type=auction">Find an auction</Link>
          </Button>
        }
      />
    );

  return (
    <ul className="space-y-3">
      {q.data.map((b) => (
        <li key={b.product.id}>
          <Card className="flex items-center gap-3 p-3 sm:gap-4 sm:p-4">
            <Thumb src={b.product.image} alt={b.product.title} to={`/p/${b.product.id}`} />
            <div className="min-w-0 flex-1">
              <Link to={`/p/${b.product.id}`} className="line-clamp-2 text-sm font-medium hover:underline">
                {b.product.title}
              </Link>
              <p className="tabular mt-1 text-xs text-muted-foreground">
                Your highest bid <span className="font-semibold text-foreground">{formatINR(b.myMaxBid)}</span>
                {b.product.auction?.currentAmount != null && (
                  <>
                    {' '}
                    · current <span className="font-semibold text-foreground">{formatINR(b.product.auction.currentAmount)}</span>
                  </>
                )}
              </p>
            </div>
            <BidStatus entry={b} />
          </Card>
        </li>
      ))}
    </ul>
  );
}

function TabLabel({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <>
      {icon}
      <span>{children}</span>
    </>
  );
}

export function AccountPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') as Tab | null;
  const tab: Tab = raw && TABS.includes(raw) ? raw : 'orders';
  useDocumentTitle('My account');

  return (
    <div className="mx-auto max-w-3xl px-3 py-6 sm:px-6">
      <div className="mb-5">
        <h1 className="text-2xl font-bold tracking-tight">My account</h1>
        {user && (
          <p className="text-sm text-muted-foreground">
            {user.name} · {user.email}
          </p>
        )}
      </div>
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList className="mb-4 w-full sm:w-auto">
          <TabsTrigger value="orders">
            <TabLabel icon={<PackageIcon />}>Orders</TabLabel>
          </TabsTrigger>
          <TabsTrigger value="wins">
            <TabLabel icon={<TrophyIcon />}>My wins</TabLabel>
          </TabsTrigger>
          <TabsTrigger value="bids">
            <TabLabel icon={<GavelIcon />}>My bids</TabLabel>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="orders">
          <OrdersTab />
        </TabsContent>
        <TabsContent value="wins">
          <WinsTab />
        </TabsContent>
        <TabsContent value="bids">
          <BidsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
