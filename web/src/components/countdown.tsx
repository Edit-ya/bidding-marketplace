import { useEffect, useRef } from 'react';
import { CalendarClockIcon, ClockIcon } from 'lucide-react';
import { useServerNow } from '@/lib/clock';
import { formatCountdown } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge, type BadgeTone } from './ui/badge';

interface CountdownProps {
  /** ISO time to count down to (server time). */
  to: string;
  /** Text before the time, e.g. "Starts in". Also switches the icon to a calendar. */
  prefix?: string;
  /** Pill tone when not urgent. */
  neutral?: BadgeTone;
  /** Turn amber under 10 min and red under 1 min (off for "Starts in"). */
  urgency?: boolean;
  /** Drawn over a product image: use opaque tones, and hide the prefix on phones to save space. */
  onImage?: boolean;
  /** Called once when the countdown reaches zero (e.g. to refetch the product). */
  onExpire?: () => void;
  endedLabel?: string;
  className?: string;
  size?: 'sm' | 'lg';
}

/**
 * A live countdown pill on the server-corrected clock, ticking every second:
 * neutral → amber (< 10 min) → red (< 1 min) → "Ended".
 */
export function Countdown({
  to,
  prefix,
  neutral = 'zinc',
  urgency = true,
  onImage = false,
  onExpire,
  endedLabel = 'Ended',
  className,
  size = 'sm',
}: CountdownProps) {
  const now = useServerNow();
  const ms = new Date(to).getTime() - now;
  const done = ms <= 0;

  const fired = useRef(false);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  useEffect(() => {
    if (done && !fired.current) {
      fired.current = true;
      onExpireRef.current?.();
    }
    if (!done) fired.current = false;
  }, [done]);

  const level: 'neutral' | 'amber' | 'red' | 'done' = done
    ? 'done'
    : urgency && ms < 60_000
      ? 'red'
      : urgency && ms < 600_000
        ? 'amber'
        : 'neutral';

  const tone: BadgeTone = onImage
    ? { neutral: neutral === 'zinc' ? 'overlay' : neutral, amber: 'image-amber', red: 'image-red', done: 'overlay' }[level] as BadgeTone
    : { neutral, amber: 'amber', red: 'red', done: 'zinc' }[level] as BadgeTone;

  const time = formatCountdown(ms);
  const Icon = prefix ? CalendarClockIcon : ClockIcon;

  return (
    <Badge
      tone={tone}
      role="timer"
      aria-label={done ? endedLabel : `${prefix ?? 'Ends in'} ${time}`}
      className={cn(
        'tabular font-semibold',
        size === 'lg' && 'px-3 py-1 text-sm [&>svg]:size-4',
        level === 'red' && 'animate-pulse',
        className,
      )}
    >
      <Icon aria-hidden />
      {done ? (
        endedLabel
      ) : (
        <span>
          {prefix && <span className={cn(onImage && 'hidden sm:inline')}>{prefix} </span>}
          {time}
        </span>
      )}
    </Badge>
  );
}
