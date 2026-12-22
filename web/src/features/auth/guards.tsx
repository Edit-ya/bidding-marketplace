import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { ErrorState } from '@/components/states';
import { Skeleton } from '@/components/ui/skeleton';
import { loginHref, useAuth } from '@/lib/auth';

export function PageSkeleton() {
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-8">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-10 w-full max-w-sm" />
      <Skeleton className="h-40 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}

function AuthUnavailable({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <ErrorState error={error} title="Couldn't check your login" onRetry={onRetry} />
    </div>
  );
}

/** Logged-out users go to /login?next=<here>, and come back after logging in. With `admin`, non-admins are sent home. */
export function RequireAuth({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
  const { user, isLoading, isAdmin, error, retry } = useAuth();
  const location = useLocation();
  if (isLoading) return <PageSkeleton />;
  if (error) return <AuthUnavailable error={error} onRetry={retry} />;
  if (!user) return <Navigate to={loginHref(location.pathname + location.search)} replace />;
  if (admin && !isAdmin) return <Navigate to="/" replace />;
  return children;
}
