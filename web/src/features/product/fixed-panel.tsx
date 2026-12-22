import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { InfoIcon, Loader2Icon, LogInIcon, PackageCheckIcon, ShoppingCartIcon } from 'lucide-react';
import { QtyStepper } from '@/components/qty-stepper';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { setCartOpen, useAddToCart, useCart } from '@/features/cart/cart-hooks';
import { errorMessage, isApiError } from '@/lib/api';
import { loginHref, useAuth } from '@/lib/auth';
import { formatINR } from '@/lib/format';
import { qk } from '@/lib/query-keys';
import type { ProductDetail } from '@/lib/types';

export function StockPill({ stock }: { stock: number }) {
  if (stock <= 0) return <Badge tone="red">Out of stock</Badge>;
  if (stock <= 3) return <Badge tone="amber">Only {stock} left</Badge>;
  return (
    <Badge tone="green">
      <PackageCheckIcon /> In stock
    </Badge>
  );
}

export function FixedPanel({ product }: { product: ProductDetail }) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const add = useAddToCart();
  const cart = useCart();
  const [qty, setQty] = useState(1);

  const inCart = cart.data?.items.find((i) => i.productId === product.id)?.qty ?? 0;
  const available = Math.max(0, product.stock - inCart);
  const soldOut = product.stock <= 0;

  const addToCart = () => {
    if (!user) {
      navigate(loginHref(location.pathname));
      return;
    }
    add.mutate(
      { productId: product.id, qty },
      {
        onSuccess: () => {
          toast.success('Added to cart', {
            description: `${qty} × ${product.title}`,
            action: { label: 'View cart', onClick: () => setCartOpen(true) },
          });
          setQty(1);
        },
        onError: (err) => {
          toast.error(errorMessage(err, 'Could not add to cart'));
          if (isApiError(err, 'OUT_OF_STOCK')) void qc.invalidateQueries({ queryKey: qk.product(product.id) });
        },
      },
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border bg-background/60 p-4">
        <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Price</div>
        <div className="tabular mt-1 text-[32px] leading-none font-bold tracking-tight sm:text-4xl">
          {formatINR(product.price)}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <StockPill stock={product.stock} />
          {inCart > 0 && (
            <button type="button" onClick={() => setCartOpen(true)} className="text-xs font-medium text-primary hover:underline">
              {inCart} in your cart
            </button>
          )}
        </div>
      </div>

      {product.seller.isYou ? (
        <p className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          <InfoIcon className="size-4 shrink-0" /> This is your listing, so you can't buy it.
        </p>
      ) : soldOut ? (
        <Button size="lg" className="w-full" disabled>
          Out of stock
        </Button>
      ) : !user ? (
        <Button asChild size="lg" className="w-full">
          <Link to={loginHref(location.pathname)}>
            <LogInIcon /> Log in to buy
          </Link>
        </Button>
      ) : (
        <div id="buy-form" className="flex scroll-mt-24 items-center gap-3">
          <QtyStepper value={Math.min(qty, Math.max(1, available))} max={Math.max(1, available)} onChange={setQty} disabled={available <= 0} />
          <Button size="lg" className="flex-1" onClick={addToCart} disabled={add.isPending || available <= 0}>
            {add.isPending ? <Loader2Icon className="animate-spin" /> : <ShoppingCartIcon />}
            {available <= 0 ? 'All in your cart' : 'Add to cart'}
          </Button>
        </div>
      )}
    </div>
  );
}
