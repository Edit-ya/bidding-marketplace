import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { isApiError } from './api';
import { authApi } from './endpoints';
import { qk } from './query-keys';
import type { User } from './types';

async function fetchMe(): Promise<User | null> {
  try {
    return (await authApi.me()).user;
  } catch (e) {
    if (isApiError(e) && e.status === 401) return null; // logged out is a normal state
    throw e;
  }
}

/** The signed-in user from GET /api/auth/me (null = logged out). */
export function useAuth() {
  const q = useQuery({ queryKey: qk.me, queryFn: fetchMe, staleTime: 5 * 60_000 });
  const user = q.data ?? null;
  return {
    user,
    isLoading: q.isPending,
    /** /auth/me failed for a reason other than 401 (e.g. API down): don't treat that as logged out in guards. */
    error: q.isError && q.data === undefined ? q.error : null,
    retry: () => void q.refetch(),
    isAdmin: user?.role === 'admin',
  };
}

/** After the user changes: drop their private caches and refetch everything else (isYou/leaderIsYou change). */
function resetUserScopedData(qc: QueryClient) {
  qc.removeQueries({ queryKey: qk.cart });
  qc.removeQueries({ queryKey: qk.orders });
  qc.removeQueries({ queryKey: ['max-bid'] }); // every auction's maximum: it is private to the buyer who set it
  qc.removeQueries({ queryKey: ['me'] });
  qc.removeQueries({ queryKey: qk.admin });
  void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) => authApi.login(email, password),
    onSuccess: ({ user }) => {
      qc.setQueryData(qk.me, user);
      resetUserScopedData(qc);
    },
  });
}

export function useSignup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, email, password }: { name: string; email: string; password: string }) =>
      authApi.signup(name, email, password),
    onSuccess: ({ user }) => {
      qc.setQueryData(qk.me, user);
      resetUserScopedData(qc);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => authApi.logout(),
    onSettled: () => {
      qc.setQueryData(qk.me, null);
      resetUserScopedData(qc);
    },
  });
}

/** Where to send the user back to after logging in (only same-site paths). */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return '/';
  if (next.startsWith('/login') || next.startsWith('/signup')) return '/';
  return next;
}

export function loginHref(currentPath: string) {
  return `/login?next=${encodeURIComponent(currentPath)}`;
}
