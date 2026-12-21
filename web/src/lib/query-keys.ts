import type { ProductListParams } from './types';

/** TanStack Query keys, in one place so live updates and mutations invalidate the right caches. */
export const qk = {
  me: ['auth', 'me'] as const,
  categories: ['categories'] as const,
  products: ['products'] as const, // prefix for every product list
  productList: (params: Omit<ProductListParams, 'page'>) => ['products', 'list', params] as const,
  endingSoon: ['products', 'ending-soon'] as const,
  similar: (id: number) => ['products', 'similar', id] as const,
  product: (id: number) => ['product', id] as const,
  bids: (id: number) => ['bids', id] as const,
  maxBid: (id: number) => ['max-bid', id] as const,
  guidance: (id: number) => ['guidance', id] as const,
  smart: (query: string) => ['search', 'smart', query] as const,
  cart: ['cart'] as const,
  orders: ['orders'] as const,
  wins: ['me', 'wins'] as const,
  myBids: ['me', 'bids'] as const,
  admin: ['admin'] as const,
  adminStats: ['admin', 'stats'] as const,
  adminProducts: ['admin', 'products'] as const,
  adminImages: ['admin', 'images'] as const,
};
