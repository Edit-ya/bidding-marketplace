import { useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2Icon, LogInIcon, ShoppingCartIcon, Trash2Icon } from 'lucide-react';
import { ProductImage } from '@/components/product-image';
import { QtyStepper } from '@/components/qty-stepper';
import { EmptyState, ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage, isApiError } from '@/lib/api';
import { loginHref, useAuth } from '@/lib/auth';
import { cartApi } from '@/lib/endpoints';
import { formatINR, pluralize } from '@/lib/format';
import { qk } from '@/lib/query-keys';
import type { Cart, CartItem, Order } from '@/lib/types';
import { uuid } from '@/lib/utils';
import { useCart, useCartOpen, useRemoveFromCart, useSetCartQty } from './cart-hooks';

function LineItem({ item }: { item: CartItem }) {
  const setQty = useSetCartQty();
  const remove = useRemoveFromCart();
  const busy = setQty.isPending || remove.isPending;
  const [, setOpen] = useCartOpen();

  const change = (qty: number) =>
    setQty.mutate({ productId: item.productId, qty }, { onError: (e) => toast.error(errorMessage(e)) });

  return (
    <li className="flex gap-3 py-3">
      <Link
        to={`/p/${item.productId}`}
        onClick={() => setOpen(false)}
        className="size-16 shrink-0 overflow-hidden rounded-lg border bg-muted"
      >
        <ProductImage src={item.image} alt={item.title} />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <Link
            to={`/p/${item.productId}`}
            onClick={() => setOpen(false)}
            className="line-clamp-2 text-sm leading-5 font-medium hover:underline"
          >
            {item.title}
          </Link>
          <span className="tabular shrink-0 text-sm font-semibold">{formatINR(item.unitPrice * item.qty)}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <QtyStepper
              size="sm"
              value={item.qty}
              max={Math.max(item.stock, item.qty)}
              onChange={change}
              disabled={busy}
            />
            <span className="tabular text-xs text-muted-foreground">× {formatINR(item.unitPrice)}</span>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove ${item.title}`}
            disabled={busy}
            onClick={() => remove.mutate(item.productId, { onError: (e) => toast.error(errorMessage(e)) })}
          >
            <Trash2Icon />
          </Button>
        </div>
        {item.qty > item.stock && (
          <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
            {item.stock === 0 ? 'Out of stock — remove it to check out' : `Only ${item.stock} left`}
          </p>
        )}
      </div>
    </li>
  );
}

export function CartSheet() {
  const [open, setOpen] = useCartOpen();
  const { user } = useAuth();
  const cart = useCart();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();

  // One Idempotency-Key per checkout attempt: reused on double-clicks and retries after a network
  // error, replaced when the cart changes or the attempt definitely finished (success / 409).
  const attempt = useRef<{ key: string; signature: string } | null>(null);
  const signature = cart.data?.items.map((i) => `${i.productId}x${i.qty}`).join(',') ?? '';

  const checkout = useMutation({
    mutationFn: (key: string) => cartApi.checkout(key),
    onSuccess: ({ order }) => {
      attempt.current = null;
      qc.setQueryData<Order[]>(qk.orders, (old) => [order, ...(old ?? []).filter((o) => o.id !== order.id)]);
      void qc.invalidateQueries({ queryKey: qk.orders });
      qc.setQueryData<Cart>(qk.cart, { items: [], subtotal: 0 });
      void qc.invalidateQueries({ queryKey: qk.cart });
      void qc.invalidateQueries({ queryKey: qk.products });
      setOpen(false);
      toast.success(`Order #${order.id} placed`, { description: 'Complete the payment to finish.' });
      navigate(`/orders/${order.id}/pay`);
    },
    onError: (e) => {
      if (isApiError(e) && e.status === 409) {
        attempt.current = null;
        toast.error(e.message || 'Some items are no longer available');
        void qc.invalidateQueries({ queryKey: qk.cart });
        void qc.invalidateQueries({ queryKey: qk.products });
      } else {
        toast.error(errorMessage(e, 'Checkout failed — try again'));
      }
    },
  });

  const startCheckout = () => {
    if (checkout.isPending) return;
    if (!attempt.current || attempt.current.signature !== signature) attempt.current = { key: uuid(), signature };
    checkout.mutate(attempt.current.key);
  };

  const items = cart.data?.items ?? [];
  const count = items.reduce((n, i) => n + i.qty, 0);
  const blocked = items.some((i) => i.qty > i.stock);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <ShoppingCartIcon className="size-4" /> Your cart
            {count > 0 && <span className="text-sm font-normal text-muted-foreground">· {pluralize(count, 'item')}</span>}
          </SheetTitle>
          <SheetDescription className="sr-only">Items in your cart and checkout</SheetDescription>
        </SheetHeader>

        <SheetBody>
          {!user ? (
            <EmptyState
              icon={<LogInIcon />}
              title="Log in to use your cart"
              action={
                <Button
                  onClick={() => {
                    setOpen(false);
                    navigate(loginHref(location.pathname + location.search));
                  }}
                >
                  Log in
                </Button>
              }
            >
              Your cart is saved to your account.
            </EmptyState>
          ) : cart.isPending ? (
            <div className="space-y-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex gap-3">
                  <Skeleton className="size-16 rounded-lg" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-7 w-28" />
                  </div>
                </div>
              ))}
            </div>
          ) : cart.isError ? (
            <ErrorState error={cart.error} onRetry={() => void cart.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<ShoppingCartIcon />}
              title="Your cart is empty"
              action={
                <Button
                  variant="outline"
                  onClick={() => {
                    setOpen(false);
                    navigate('/?type=fixed');
                  }}
                >
                  Browse buy-now items
                </Button>
              }
            >
              Fixed-price items you add will show up here.
            </EmptyState>
          ) : (
            <ul className="divide-y">
              {items.map((i) => (
                <LineItem key={i.productId} item={i} />
              ))}
            </ul>
          )}
        </SheetBody>

        {user && items.length > 0 && (
          <SheetFooter className="space-y-3">
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-muted-foreground">Subtotal</span>
              <span className="tabular text-xl font-bold">{formatINR(cart.data?.subtotal ?? 0)}</span>
            </div>
            <Button size="lg" className="w-full" onClick={startCheckout} disabled={checkout.isPending || blocked}>
              {checkout.isPending ? (
                <>
                  <Loader2Icon className="animate-spin" /> Placing order…
                </>
              ) : (
                'Checkout'
              )}
            </Button>
            <p className="text-center text-xs text-muted-foreground">Payment is simulated on the next step.</p>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
