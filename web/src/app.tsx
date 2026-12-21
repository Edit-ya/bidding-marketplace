import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RootLayout } from '@/components/layout/root-layout';
import { PageSkeleton, RequireAdmin, RequireAuth } from '@/features/auth/guards';
import { LoginPage, SignupPage } from '@/features/auth/auth-pages';
import { AccountPage } from '@/features/account/account-page';
import { CataloguePage } from '@/features/catalogue/catalogue-page';
import { PayPage } from '@/features/orders/pay-page';
import { ProductPage } from '@/features/product/product-page';
import { NotFoundPage } from '@/pages/not-found';
import { RouteError } from '@/pages/route-error';
import { ApiError } from '@/lib/api';
import { ThemeProvider } from '@/lib/theme';

// Admin is only for admins: keep it out of the main bundle.
const AdminPage = lazy(() => import('@/features/admin/admin-page').then((m) => ({ default: m.AdminPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      // 4xx won't fix itself on retry; network/5xx get two more tries.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
    mutations: { retry: false },
  },
});

const router = createBrowserRouter([
  {
    element: <RootLayout />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <CataloguePage /> },
      { path: 'p/:id', element: <ProductPage /> },
      { path: 'login', element: <LoginPage /> },
      { path: 'signup', element: <SignupPage /> },
      {
        path: 'account',
        element: (
          <RequireAuth>
            <AccountPage />
          </RequireAuth>
        ),
      },
      {
        path: 'orders/:id/pay',
        element: (
          <RequireAuth>
            <PayPage />
          </RequireAuth>
        ),
      },
      {
        path: 'admin',
        element: (
          <RequireAdmin>
            <Suspense fallback={<PageSkeleton />}>
              <AdminPage />
            </Suspense>
          </RequireAdmin>
        ),
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
