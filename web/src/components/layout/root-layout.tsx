import { Outlet, ScrollRestoration } from 'react-router';
import { Toaster } from '@/components/ui/sonner';
import { CartSheet } from '@/features/cart/cart-sheet';
import { LiveUpdates } from '@/lib/live';
import { Header } from './header';

export function RootLayout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <Header />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <footer className="border-t py-6 text-center text-xs text-muted-foreground">
        Bidly · a demo marketplace · prices in ₹ · payments are simulated
      </footer>
      <CartSheet />
      <LiveUpdates />
      <Toaster />
      <ScrollRestoration />
    </div>
  );
}
