import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { GavelIcon, IndianRupeeIcon, PencilIcon, PlusIcon, ReceiptIcon, SearchIcon, TimerIcon } from 'lucide-react';
import { Countdown } from '@/components/countdown';
import { ProductImage } from '@/components/product-image';
import { EmptyState, ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Segmented } from '@/components/ui/tabs';
import { auctionPhase } from '@/lib/auction';
import { useServerNow } from '@/lib/clock';
import { formatDateTime, formatINR, formatNumber, pluralize } from '@/lib/format';
import type { ProductSummary, ProductTypeFilter } from '@/lib/types';
import { useDocumentTitle } from '@/lib/use-document-title';
import { cn } from '@/lib/utils';
import { useAdminProducts, useAdminStats } from './admin-queries';
import { AdminStatusBadge } from './admin-status';
import { ProductFormSheet } from './product-form';

function Kpi({ label, value, icon, tone, loading }: { label: string; value: string; icon: ReactNode; tone: string; loading: boolean }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
        <span className={cn('flex size-8 items-center justify-center rounded-lg [&_svg]:size-4', tone)}>{icon}</span>
      </div>
      {loading ? (
        <Skeleton className="mt-2 h-8 w-20" />
      ) : (
        <div className="tabular mt-1 text-2xl font-bold tracking-tight sm:text-[28px]">{value}</div>
      )}
    </Card>
  );
}

function KpiRow() {
  const { data, isPending, isError } = useAdminStats();
  const v = (n: number | undefined) => (isError || n === undefined ? '—' : formatNumber(n));
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Kpi label="Live auctions" value={v(data?.liveAuctions)} loading={isPending} icon={<GavelIcon />} tone="bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300" />
      <Kpi label="Ending within 1 h" value={v(data?.endingWithinHour)} loading={isPending} icon={<TimerIcon />} tone="bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" />
      <Kpi label="Orders today" value={v(data?.ordersToday)} loading={isPending} icon={<ReceiptIcon />} tone="bg-indigo-50 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300" />
      <Kpi
        label="Revenue today"
        value={isError || !data ? '—' : formatINR(data.revenueToday)}
        loading={isPending}
        icon={<IndianRupeeIcon />}
        tone="bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
      />
    </div>
  );
}

function PriceCell({ p }: { p: ProductSummary }) {
  const a = p.auction;
  if (!a) return <span className="tabular font-medium">{formatINR(p.price)}</span>;
  return (
    <div className="tabular leading-tight">
      <div className="font-medium">{formatINR(a.currentAmount ?? a.startingPrice)}</div>
      <div className="text-[11px] text-muted-foreground">
        {a.currentAmount !== null ? pluralize(a.bidCount, 'bid') : 'start'}
        {a.reservePrice != null && ` · res ${formatINR(a.reservePrice)}`}
      </div>
    </div>
  );
}

function EndsCell({ p }: { p: ProductSummary }) {
  const now = useServerNow();
  const a = p.auction;
  if (!a) return <span className="text-muted-foreground">—</span>;
  const phase = auctionPhase(a, now);
  if (phase === 'live') return <Countdown to={a.endAt} />;
  return <span className="text-xs whitespace-nowrap text-muted-foreground">{formatDateTime(phase === 'scheduled' ? a.startAt : a.endAt)}</span>;
}

function ProductsTable({ onEdit }: { onEdit: (p: ProductSummary) => void }) {
  const q = useAdminProducts();
  const [search, setSearch] = useState('');
  const [type, setType] = useState<ProductTypeFilter>('all');

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (q.data ?? []).filter(
      (p) =>
        (type === 'all' || p.listingType === type) &&
        (!needle ||
          p.title.toLowerCase().includes(needle) ||
          p.category.name.toLowerCase().includes(needle) ||
          String(p.id) === needle ||
          p.tags.some((t) => t.includes(needle))),
    );
  }, [q.data, search, type]);

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b p-3 sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-xs">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search products"
            placeholder="Search title, category, tag or #id"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Segmented
          label="Listing type"
          value={type}
          onChange={setType}
          options={[
            { value: 'all', label: 'All' },
            { value: 'fixed', label: 'Fixed' },
            { value: 'auction', label: 'Auctions' },
          ]}
        />
        {q.data && (
          <span className="tabular text-sm text-muted-foreground sm:ml-auto">
            {rows.length} of {q.data.length}
          </span>
        )}
      </div>

      {q.isPending ? (
        <div className="space-y-2 p-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : q.isError ? (
        <div className="p-4">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </div>
      ) : rows.length === 0 ? (
        <div className="p-4">
          <EmptyState title="No products match">Try another search.</EmptyState>
        </div>
      ) : (
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-full min-w-[920px] text-sm">
            <thead className="sticky top-0 z-10 bg-card text-left text-xs tracking-wide text-muted-foreground uppercase shadow-[0_1px_0_var(--border)]">
              <tr>
                <th scope="col" className="w-14 px-3 py-2.5 font-medium">
                  <span className="sr-only">Image</span>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">Title</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Category</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Type</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Price / bid</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Stock</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Ends</th>
                <th scope="col" className="px-3 py-2.5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((p) => (
                <tr key={p.id} className="transition-colors hover:bg-muted/50">
                  <td className="px-3 py-2">
                    <div className="size-10 overflow-hidden rounded-md border bg-muted">
                      <ProductImage src={p.image} alt="" />
                    </div>
                  </td>
                  <td className="max-w-72 px-3 py-2">
                    <Link to={`/p/${p.id}`} className="line-clamp-1 font-medium hover:underline">
                      {p.title}
                    </Link>
                    <span className="tabular text-xs text-muted-foreground">#{p.id}</span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{p.category.name}</td>
                  <td className="px-3 py-2 whitespace-nowrap capitalize">{p.listingType}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <PriceCell p={p} />
                  </td>
                  <td className={cn('tabular px-3 py-2 text-right', p.listingType === 'fixed' && p.stock <= 2 && 'font-semibold text-amber-700 dark:text-amber-400')}>
                    {p.stock}
                  </td>
                  <td className="px-3 py-2">
                    <AdminStatusBadge product={p} />
                  </td>
                  <td className="px-3 py-2">
                    <EndsCell p={p} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button variant="ghost" size="sm" onClick={() => onEdit(p)} aria-label={`Edit ${p.title}`}>
                      <PencilIcon /> Edit
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function AdminPage() {
  useDocumentTitle('Admin');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ProductSummary | null>(null);

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-3 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Admin</h1>
          <p className="text-sm text-muted-foreground">Listings, auctions and today's numbers.</p>
        </div>
        <Button
          onClick={() => {
            setEditing(null);
            setOpen(true);
          }}
        >
          <PlusIcon /> New product
        </Button>
      </div>
      <KpiRow />
      <ProductsTable
        onEdit={(p) => {
          setEditing(p);
          setOpen(true);
        }}
      />
      <ProductFormSheet open={open} onOpenChange={setOpen} editing={editing} />
    </div>
  );
}
