import type { CSSProperties } from 'react';
import { Toaster as Sonner } from 'sonner';
import { useTheme } from '@/lib/theme';
import { useIsMobile } from '@/lib/use-media-query';

/** Toasts: bottom-right on desktop, top-center on phones (clear of the sticky bid bar). */
export function Toaster() {
  const { resolved } = useTheme();
  const mobile = useIsMobile();
  return (
    <Sonner
      theme={resolved}
      position={mobile ? 'top-center' : 'bottom-right'}
      richColors
      closeButton
      visibleToasts={4}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
        } as CSSProperties
      }
      toastOptions={{ classNames: { toast: 'font-sans' } }}
    />
  );
}
