import { Link } from 'react-router';
import { ArrowRightIcon, FlameIcon } from 'lucide-react';
import { Carousel, CarouselItem } from '@/components/carousel';
import { ProductTile, ProductTileSkeleton } from '@/components/product-tile';
import { useEndingSoon } from './catalogue-queries';

export function EndingSoon() {
  const { data, isPending, isError } = useEndingSoon(true);
  if (isError || (!isPending && data.length === 0)) return null;

  return (
    <section aria-labelledby="ending-soon-title" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 id="ending-soon-title" className="flex items-center gap-2 text-base font-semibold">
          <span className="flex size-6 items-center justify-center rounded-md bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
            <FlameIcon className="size-3.5" />
          </span>
          Ending soon
        </h2>
        <Link
          to="/?type=auction&sort=ending_soon"
          className="flex items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          All auctions <ArrowRightIcon className="size-3.5" />
        </Link>
      </div>
      <Carousel label="Auctions ending soon">
        {isPending
          ? Array.from({ length: 4 }, (_, i) => (
              <CarouselItem key={i}>
                <ProductTileSkeleton />
              </CarouselItem>
            ))
          : data.map((p, i) => (
              <CarouselItem key={p.id}>
                <ProductTile product={p} index={i} eager={i < 3} className="h-full" />
              </CarouselItem>
            ))}
      </Carousel>
    </section>
  );
}
