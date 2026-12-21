import { useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { ProductImage } from '@/components/product-image';
import { cn } from '@/lib/utils';

export function Gallery({ images, title }: { images: string[]; title: string }) {
  const list = images.length ? images : [''];
  const [index, setIndex] = useState(0);
  const current = Math.min(index, list.length - 1);
  const go = (d: number) => setIndex((i) => (i + d + list.length) % list.length);

  return (
    <div className="space-y-3">
      <div className="group relative aspect-[4/3] overflow-hidden rounded-2xl border bg-muted">
        <ProductImage key={list[current]} src={list[current]} alt={`${title} — image ${current + 1} of ${list.length}`} eager className="animate-in fade-in-0 duration-300" />
        {list.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous image"
              onClick={() => go(-1)}
              className="absolute top-1/2 left-2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-zinc-800 shadow-md backdrop-blur transition hover:bg-white sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 dark:bg-zinc-900/80 dark:text-zinc-100"
            >
              <ChevronLeftIcon className="size-5" />
            </button>
            <button
              type="button"
              aria-label="Next image"
              onClick={() => go(1)}
              className="absolute top-1/2 right-2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-zinc-800 shadow-md backdrop-blur transition hover:bg-white sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 dark:bg-zinc-900/80 dark:text-zinc-100"
            >
              <ChevronRightIcon className="size-5" />
            </button>
            <span className="tabular absolute right-3 bottom-3 rounded-full bg-black/55 px-2 py-0.5 text-xs font-medium text-white">
              {current + 1} / {list.length}
            </span>
          </>
        )}
      </div>
      {list.length > 1 && (
        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Product images">
          {list.map((src, i) => (
            <button
              key={src + i}
              type="button"
              role="tab"
              aria-selected={i === current}
              aria-label={`Show image ${i + 1}`}
              onClick={() => setIndex(i)}
              className={cn(
                'aspect-[4/3] w-20 shrink-0 overflow-hidden rounded-lg border-2 bg-muted transition sm:w-24',
                i === current ? 'border-primary' : 'border-transparent opacity-70 hover:opacity-100',
              )}
            >
              <ProductImage src={src} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
