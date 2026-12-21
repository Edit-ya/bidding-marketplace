import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeftIcon, CreditCardIcon, Loader2Icon, LockIcon, WandSparklesIcon } from 'lucide-react';
import { ProductImage } from '@/components/product-image';
import { ErrorState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { FieldError, Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { orderApi } from '@/lib/endpoints';
import { formatDateTime, formatINR } from '@/lib/format';
import { qk } from '@/lib/query-keys';
import type { Order, PayInput } from '@/lib/types';
import { useDocumentTitle } from '@/lib/use-document-title';
import { NotFoundPage } from '@/pages/not-found';
import { OrderStatusPill, SOURCE_LABEL, useOrders } from './order-bits';

type Field = 'name' | 'cardNumber' | 'expiry' | 'cvc';

const digits = (s: string) => s.replace(/\D/g, '');
const formatCard = (s: string) => digits(s).slice(0, 16).replace(/(\d{4})(?=\d)/g, '$1 ');
function formatExpiry(s: string) {
  const d = digits(s).slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
}

function validate(f: Record<Field, string>): Partial<Record<Field, string>> {
  const e: Partial<Record<Field, string>> = {};
  if (!f.name.trim()) e.name = 'Enter the name on the card';
  if (digits(f.cardNumber).length !== 16) e.cardNumber = 'Card number must be 16 digits';
  const m = /^(\d{2})\/(\d{2})$/.exec(f.expiry);
  if (!m) e.expiry = 'Use MM/YY';
  else {
    const month = Number(m[1]);
    const year = 2000 + Number(m[2]);
    const now = new Date();
    if (month < 1 || month > 12) e.expiry = 'Month must be 01–12';
    else if (year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1))
      e.expiry = 'This card has expired';
  }
  if (!/^\d{3,4}$/.test(f.cvc)) e.cvc = '3 or 4 digits';
  return e;
}

function OrderSummary({ order }: { order: Order }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Order #{order.id}</CardTitle>
        <OrderStatusPill status={order.status} />
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">Placed {formatDateTime(order.createdAt)}</p>
        <ul className="divide-y">
          {order.items.map((it) => (
            <li key={`${it.productId}-${it.source}`} className="flex items-center gap-3 py-2.5">
              <div className="size-12 shrink-0 overflow-hidden rounded-lg border bg-muted">
                <ProductImage src={it.image} alt={it.title} />
              </div>
              <div className="min-w-0 flex-1">
                <Link to={`/p/${it.productId}`} className="line-clamp-1 text-sm font-medium hover:underline">
                  {it.title}
                </Link>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="tabular">
                    {it.qty} × {formatINR(it.unitPrice)}
                  </span>
                  {it.source !== 'cart' && <Badge tone="indigo">{SOURCE_LABEL[it.source]}</Badge>}
                </div>
              </div>
              <span className="tabular text-sm font-semibold">{formatINR(it.qty * it.unitPrice)}</span>
            </li>
          ))}
        </ul>
        <Separator />
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">Total</span>
          <span className="tabular text-2xl font-bold">{formatINR(order.total)}</span>
        </div>
      </CardContent>
    </Card>
  );
}

function PaymentForm({ order }: { order: Order }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState<Record<Field, string>>({ name: user?.name ?? '', cardNumber: '', expiry: '', cvc: '' });
  const [errors, setErrors] = useState<Partial<Record<Field | 'form', string>>>({});

  const pay = useMutation({
    mutationFn: (input: PayInput) => orderApi.pay(order.id, input),
    onSuccess: (paid) => {
      qc.setQueryData<Order[]>(qk.orders, (old) => old?.map((o) => (o.id === paid.id ? paid : o)));
      void qc.invalidateQueries({ queryKey: qk.orders });
      void qc.invalidateQueries({ queryKey: qk.wins });
      void qc.invalidateQueries({ queryKey: qk.admin });
      toast.success('Payment received', { description: `Order #${paid.id} is paid. Thank you!` });
      navigate('/account?tab=orders', { replace: true });
    },
    onError: (err) => {
      if (isApiError(err) && err.details) setErrors({ ...err.details, form: err.message });
      else setErrors({ form: errorMessage(err, 'Payment failed — try again') });
      if (isApiError(err) && err.status === 409) void qc.invalidateQueries({ queryKey: qk.orders });
    },
  });

  const set = (k: Field, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined, form: undefined }));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = validate(form);
    setErrors(v);
    if (Object.keys(v).length) return;
    pay.mutate({ name: form.name.trim(), cardNumber: digits(form.cardNumber), expiry: form.expiry, cvc: form.cvc });
  };

  const fillTestCard = () => {
    setForm({ name: form.name || user?.name || 'Demo Buyer', cardNumber: '4242 4242 4242 4242', expiry: '12/30', cvc: '123' });
    setErrors({});
  };

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2">
          <CreditCardIcon className="size-4 text-muted-foreground" /> Payment
        </CardTitle>
        <Button type="button" variant="ghost" size="sm" onClick={fillTestCard}>
          <WandSparklesIcon /> Fill test card
        </Button>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <p className="rounded-lg bg-blue-50 px-3 py-2 text-[13px] text-blue-800 dark:bg-blue-500/10 dark:text-blue-300">
            Any 16-digit number works — payment is simulated.
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="cc-name">Name on card</Label>
            <Input
              id="cc-name"
              autoComplete="cc-name"
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              aria-invalid={!!errors.name}
            />
            <FieldError>{errors.name}</FieldError>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cc-number">Card number</Label>
            <Input
              id="cc-number"
              inputMode="numeric"
              autoComplete="cc-number"
              placeholder="1234 5678 9012 3456"
              className="tabular tracking-wide"
              value={form.cardNumber}
              onChange={(e) => set('cardNumber', formatCard(e.target.value))}
              aria-invalid={!!errors.cardNumber}
            />
            <FieldError>{errors.cardNumber}</FieldError>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cc-exp">Expiry</Label>
              <Input
                id="cc-exp"
                inputMode="numeric"
                autoComplete="cc-exp"
                placeholder="MM/YY"
                className="tabular"
                value={form.expiry}
                onChange={(e) => set('expiry', formatExpiry(e.target.value))}
                aria-invalid={!!errors.expiry}
              />
              <FieldError>{errors.expiry}</FieldError>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cc-cvc">CVC</Label>
              <Input
                id="cc-cvc"
                inputMode="numeric"
                autoComplete="cc-csc"
                placeholder="123"
                className="tabular"
                value={form.cvc}
                onChange={(e) => set('cvc', digits(e.target.value).slice(0, 4))}
                aria-invalid={!!errors.cvc}
              />
              <FieldError>{errors.cvc}</FieldError>
            </div>
          </div>
          <FieldError>{errors.form}</FieldError>
          <Button type="submit" size="lg" className="w-full" disabled={pay.isPending}>
            {pay.isPending ? <Loader2Icon className="animate-spin" /> : <LockIcon />}
            {pay.isPending ? 'Processing payment…' : `Pay ${formatINR(order.total)}`}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function PayPage() {
  const id = Number(useParams().id);
  const orders = useOrders();
  useDocumentTitle(`Pay for order #${id}`);

  if (!Number.isInteger(id)) return <NotFoundPage title="Order not found" />;

  const order = orders.data?.find((o) => o.id === id);

  return (
    <div className="mx-auto max-w-5xl px-3 py-6 sm:px-6">
      <Link to="/account?tab=orders" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon className="size-4" /> My orders
      </Link>
      <h1 className="mb-5 text-2xl font-bold tracking-tight">Complete your payment</h1>
      {orders.isPending ? (
        <div className="grid gap-5 md:grid-cols-2">
          <Skeleton className="h-72 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      ) : orders.isError ? (
        <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />
      ) : !order ? (
        <NotFoundPage title="Order not found" message="We couldn't find that order in your account." />
      ) : (
        <div className="grid items-start gap-5 md:grid-cols-2">
          <OrderSummary order={order} />
          {order.status === 'paid' ? (
            <Card className="p-6 text-center">
              <p className="text-lg font-semibold">This order is already paid</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Paid {order.paidAt ? formatDateTime(order.paidAt) : ''}. Nothing more to do.
              </p>
              <Button asChild variant="outline" className="mt-4">
                <Link to="/account?tab=orders">View my orders</Link>
              </Button>
            </Card>
          ) : (
            <PaymentForm order={order} />
          )}
        </div>
      )}
    </div>
  );
}
