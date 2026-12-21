import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';

/** Horizontal snap-scrolling row with prev/next buttons on larger screens. */
export function Carousel({ children, label, className }: { children: ReactNode; label: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft <= 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 });
  }, []);

  useEffect(() => {
    measure();
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, children]);

  const scroll = (dir: 1 | -1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };

  return (
    <div className={cn('group/carousel relative', className)}>
      <div
        ref={ref}
        onScroll={measure}
        role="region"
        aria-label={label}
        tabIndex={0}
        className="no-scrollbar -mx-3 flex snap-x snap-mandatory scroll-px-3 gap-3 overflow-x-auto px-3 pt-1 pb-3 outline-none sm:-mx-6 sm:scroll-px-6 sm:gap-4 sm:px-6"
      >
        {children}
      </div>
      {!edges.start && (
        <Button
          variant="outline"
          size="icon"
          aria-label="Scroll left"
          onClick={() => scroll(-1)}
          className="absolute top-1/2 -left-3 hidden -translate-y-1/2 rounded-full shadow-md md:inline-flex"
        >
          <ChevronLeftIcon />
        </Button>
      )}
      {!edges.end && (
        <Button
          variant="outline"
          size="icon"
          aria-label="Scroll right"
          onClick={() => scroll(1)}
          className="absolute top-1/2 -right-3 hidden -translate-y-1/2 rounded-full shadow-md md:inline-flex"
        >
          <ChevronRightIcon />
        </Button>
      )}
    </div>
  );
}

export function CarouselItem({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('w-[68%] shrink-0 snap-start sm:w-60 lg:w-64', className)}>{children}</div>;
}
