import { useSyncExternalStore } from 'react';
import { serverNow } from './api';

// One shared 1-second ticker for every countdown on the page (instead of one interval per tile).
let now = serverNow();
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function tick() {
  now = serverNow();
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    now = serverNow();
    timer = setInterval(tick, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** Server-corrected "now" (epoch ms), re-rendering once a second. */
export function useServerNow(): number {
  return useSyncExternalStore(subscribe, () => now, () => now);
}
