import { Link, useParams } from 'react-router';
import { ChevronRightIcon, StoreIcon } from 'lucide-react';
import { ErrorState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/lib/api';
import { useDocumentTitle } from '@/lib/use-document-title';
import { NotFoundPage } from '@/pages/not-found';
import { PriceGuidance, SimilarItems } from './ai-sections';
import { AuctionPanel } from './auction-panel';
import { BidHistory } from './bid-history';
import { ProductDetails } from './details';
import { FixedPanel } from './fixed-panel';
import { Gallery } from './gallery';
import { MobileBidBar } from './mobile-bid-bar';
import { useProduct } from './product-queries';

function ProductSkeleton() {
  return (
    <div className="mx-auto max-w-7xl px-3 py-4 sm:px-6 sm:py-6">
      <Skeleton className="mb-4 h-4 w-48" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <Skeleton className="aspect-[4/3] w-full rounded-2xl" />
        <div className="space-y-4">
          <Skeleton className="h-7 w-3/4" />
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      </div>
    </div>
  );
}

export function ProductPage() {
  const params = useParams();
  const id = Number(params.id);
  const { data: product, isPending, error, refetch } = useProduct(id);
  useDocumentTitle(product?.title);

  if (!Number.isInteger(id) || id <= 0) return <NotFoundPage title="Product not found" />;
  if (isPending) return <ProductSkeleton />;
  if (error) {
    if (isApiError(error) && error.status === 404)
      return <NotFoundPage title="Product not found" message="This listing doesn't exist or was removed." />;
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <ErrorState error={error} title="Couldn't load this product" onRetry={() => void refetch()} />
      </div>
    );
  }

  const isAuction = product.listingType === 'auction' && product.auction !== null;

  return (
    // key: a different product must not inherit the previous one's typed bid, qty, gallery index or AI state
    <div key={product.id} className="mx-auto max-w-7xl px-3 py-4 pb-28 sm:px-6 sm:py-6 lg:pb-8">
      <nav aria-label="Breadcrumb" className="mb-4 flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Catalogue
        </Link>
        <ChevronRightIcon className="size-3.5 shrink-0" />
        <Link to={`/?category=${product.category.slug}`} className="shrink-0 hover:text-foreground">
          {product.category.name}
        </Link>
        <ChevronRightIcon className="size-3.5 shrink-0" />
        <span className="truncate text-foreground" aria-current="page">
          {product.title}
        </span>
      </nav>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-8 xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="lg:col-start-1">
          <Gallery images={product.images.length ? product.images : [product.image]} title={product.title} />
        </div>

        {/* Sticky action panel (right on desktop, under the gallery on phones) */}
        <aside className={isAuction ? 'lg:col-start-2 lg:row-span-4 lg:row-start-1' : 'lg:col-start-2 lg:row-span-3 lg:row-start-1'}>
          <Card id="action-panel" className="space-y-4 p-4 sm:p-5 lg:sticky lg:top-24">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={isAuction ? 'indigo' : 'zinc'}>{isAuction ? 'Auction' : 'Fixed price'}</Badge>
                <Badge tone="zinc">{product.category.name}</Badge>
              </div>
              <h1 className="text-xl leading-snug font-semibold tracking-tight sm:text-2xl">{product.title}</h1>
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <StoreIcon className="size-3.5" /> Sold by {product.seller.name}
              </p>
            </div>
            {isAuction ? <AuctionPanel product={product} /> : <FixedPanel product={product} />}
          </Card>
        </aside>

        {isAuction && (
          <div className="lg:col-start-1">
            <BidHistory productId={product.id} />
          </div>
        )}
        <div className="lg:col-start-1">
          <PriceGuidance productId={product.id} />
        </div>
        <div className="lg:col-start-1">
          <ProductDetails product={product} />
        </div>
      </div>

      <div className="mt-8">
        <SimilarItems productId={product.id} />
      </div>

      {isAuction && <MobileBidBar product={product} />}
    </div>
  );
}
