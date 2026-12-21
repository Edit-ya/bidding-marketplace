import { MinusIcon, PlusIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export function QtyStepper({
  value,
  min = 1,
  max,
  onChange,
  disabled,
  size = 'default',
  label = 'Quantity',
}: {
  value: number;
  min?: number;
  max: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  size?: 'sm' | 'default';
  label?: string;
}) {
  const btn = cn(
    'flex items-center justify-center text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40',
    size === 'sm' ? 'size-7' : 'size-9',
  );
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('inline-flex items-center overflow-hidden rounded-md border bg-card', disabled && 'opacity-60')}
    >
      <button
        type="button"
        className={btn}
        aria-label="Decrease quantity"
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
      >
        <MinusIcon className="size-3.5" />
      </button>
      <span
        aria-live="polite"
        className={cn('tabular min-w-8 text-center text-sm font-semibold', size === 'sm' ? 'px-1' : 'px-2')}
      >
        {value}
      </span>
      <button
        type="button"
        className={btn}
        aria-label="Increase quantity"
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
      >
        <PlusIcon className="size-3.5" />
      </button>
    </div>
  );
}
