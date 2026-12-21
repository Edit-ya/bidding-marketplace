// One typed function per route in docs/API.md.
import { api } from './api';
import type {
  AdminStats,
  AiStatus,
  Bid,
  Cart,
  Category,
  GuidanceResponse,
  MyBidEntry,
  Order,
  OrderResponse,
  Paged,
  PayInput,
  PlaceBidResponse,
  SetMaxBidResponse,
  ProductDetail,
  ProductInput,
  ProductListParams,
  ProductSummary,
  SimilarResponse,
  SmartSearchResponse,
  User,
  WinEntry,
} from './types';

function qs(params: ProductListParams): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.category) sp.set('category', params.category);
  if (params.type && params.type !== 'all') sp.set('type', params.type);
  if (params.sort && params.sort !== 'relevance') sp.set('sort', params.sort);
  if (params.minPrice != null) sp.set('minPrice', String(params.minPrice));
  if (params.maxPrice != null) sp.set('maxPrice', String(params.maxPrice));
  if (params.page) sp.set('page', String(params.page));
  if (params.pageSize) sp.set('pageSize', String(params.pageSize));
  if (params.ids?.length) sp.set('ids', params.ids.join(','));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const authApi = {
  me: () => api.get<{ user: User }>('/auth/me'),
  login: (email: string, password: string) => api.post<{ user: User }>('/auth/login', { email, password }),
  signup: (name: string, email: string, password: string) =>
    api.post<{ user: User }>('/auth/signup', { name, email, password }),
  logout: () => api.post<{ ok: true }>('/auth/logout'),
};

export const catalogueApi = {
  categories: () => api.get<Category[]>('/categories'),
  products: (params: ProductListParams, signal?: AbortSignal) =>
    api.get<Paged<ProductSummary>>(`/products${qs(params)}`, { signal }),
  endingSoon: () => api.get<ProductSummary[]>('/products/ending-soon'),
  product: (id: number) => api.get<ProductDetail>(`/products/${id}`),
};

export const auctionApi = {
  bids: (id: number) => api.get<Bid[]>(`/products/${id}/bids`),
  placeBid: (id: number, amount: number) => api.post<PlaceBidResponse>(`/products/${id}/bids`, { amount }),
  buyNow: (id: number) => api.post<OrderResponse>(`/products/${id}/buy-now`),
  maxBid: (id: number) => api.get<{ maxBid: number | null }>(`/products/${id}/max-bid`),
  setMaxBid: (id: number, maxAmount: number) => api.put<SetMaxBidResponse>(`/products/${id}/max-bid`, { maxAmount }),
  cancelMaxBid: (id: number) => api.del<{ maxBid: null }>(`/products/${id}/max-bid`),
};

export const cartApi = {
  get: () => api.get<Cart>('/cart'),
  add: (productId: number, qty: number) => api.post<Cart>('/cart', { productId, qty }),
  setQty: (productId: number, qty: number) => api.put<Cart>(`/cart/${productId}`, { qty }),
  remove: (productId: number) => api.del<Cart>(`/cart/${productId}`),
  checkout: (idempotencyKey: string) =>
    api.post<OrderResponse>('/checkout', undefined, { headers: { 'Idempotency-Key': idempotencyKey } }),
};

export const orderApi = {
  list: () => api.get<Order[]>('/orders'),
  pay: (id: number, input: PayInput) => api.post<Order>(`/orders/${id}/pay`, input),
  wins: () => api.get<WinEntry[]>('/me/wins'),
  myBids: () => api.get<MyBidEntry[]>('/me/bids'),
};

export const adminApi = {
  stats: () => api.get<AdminStats>('/admin/stats'),
  products: () => api.get<ProductSummary[]>('/admin/products'),
  create: (input: ProductInput) => api.post<ProductDetail>('/admin/products', input),
  update: (id: number, input: ProductInput) => api.put<ProductDetail>(`/admin/products/${id}`, input),
  images: () => api.get<string[]>('/admin/images'),
};

export const aiApi = {
  status: () => api.get<AiStatus>('/ai/status'),
  smartSearch: (query: string, signal?: AbortSignal) =>
    api.post<SmartSearchResponse>('/search/smart', { query }, { signal }),
  similar: (id: number) => api.get<SimilarResponse>(`/products/${id}/similar`),
  guidance: (id: number) => api.get<GuidanceResponse>(`/products/${id}/guidance`),
};
