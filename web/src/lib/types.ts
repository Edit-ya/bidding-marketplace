// Types from docs/API.md. Money is whole rupees (integers); times are ISO-8601 UTC strings.

export type Role = 'buyer' | 'admin';
export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
}

export interface Category {
  id: number;
  name: string;
  slug: string;
  productCount: number;
}

export type ListingType = 'fixed' | 'auction';
export type AuctionStatus = 'scheduled' | 'open' | 'sold' | 'unsold' | 'bought_now';

export interface AuctionInfo {
  status: AuctionStatus; // 'open' = accepting bids now (start_at <= now < end_at)
  startingPrice: number;
  reservePrice?: number | null; // only sent to admins
  hasReserve: boolean;
  reserveMet: boolean;
  minIncrement: number;
  buyNowPrice: number | null;
  buyNowAvailable: boolean; // open, and current bid below the Buy-Now price
  currentAmount: number | null; // null = no bids yet
  nextMinimum: number; // the smallest bid the server will accept right now
  bidCount: number;
  leaderIsYou: boolean;
  winnerIsYou: boolean; // only meaningful once status is 'sold'
  startAt: string;
  endAt: string; // moves when anti-sniping extends the auction
}

export interface ProductSummary {
  id: number;
  title: string;
  category: { id: number; name: string; slug: string };
  listingType: ListingType;
  price: number | null; // fixed-price listings only
  stock: number;
  image: string; // first image URL
  tags: string[];
  auction: AuctionInfo | null; // auction listings only
  createdAt: string;
}

export interface ProductDetail extends ProductSummary {
  description: string;
  images: string[];
  specs: Record<string, string>;
  seller: { name: string; isYou: boolean }; // isYou: you listed it, so you can't bid on or buy it
}

export interface Bid {
  id: number;
  amount: number;
  bidder: string; // masked, e.g. "R***h"
  isYou: boolean;
  auto: boolean; // placed by the system from the bidder's maximum (proxy bidding)
  createdAt: string;
}

export interface CartItem {
  productId: number;
  title: string;
  image: string;
  unitPrice: number;
  qty: number;
  stock: number;
}
export interface Cart {
  items: CartItem[];
  subtotal: number;
}

export type OrderStatus = 'pending_payment' | 'paid';
export interface OrderItem {
  productId: number;
  title: string;
  image: string;
  qty: number;
  unitPrice: number;
  source: 'cart' | 'buy_now' | 'auction_win';
}
export interface Order {
  id: number;
  status: OrderStatus;
  total: number;
  createdAt: string;
  paidAt: string | null;
  items: OrderItem[];
}

export interface SmartFilters {
  keywords?: string;
  category?: string; // slug
  minPrice?: number;
  maxPrice?: number;
  listingType?: ListingType;
}

// ---- Request / response shapes ----

export type ProductTypeFilter = 'all' | 'fixed' | 'auction';
export type ProductSort = 'newest' | 'price_asc' | 'price_desc' | 'ending_soon';
/** 'relevance' (best match for a keyword search) = no sort param: the API ranks by relevance when q is set. */
export type CatalogueSort = ProductSort | 'relevance';

export interface ProductListParams {
  q?: string;
  category?: string;
  type?: ProductTypeFilter;
  sort?: CatalogueSort;
  // Beyond docs/API.md: the products endpoint also accepts minPrice/maxPrice (effective price, whole rupees).
  minPrice?: number;
  maxPrice?: number;
  page?: number;
  pageSize?: number;
  ids?: number[];
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PlaceBidResponse {
  bid: Bid;
  auction: AuctionInfo;
}

/** Proxy bidding: your maximum, and the bids the system placed at once when you set it. */
export interface SetMaxBidResponse {
  maxBid: number;
  auction: AuctionInfo;
  placed: Bid[];
}

export interface OrderResponse {
  order: Order;
}

export interface PayInput {
  name: string;
  cardNumber: string;
  expiry: string;
  cvc: string;
}

export interface WinEntry {
  product: ProductSummary;
  amount: number;
  closedAt: string;
  order: { id: number; status: OrderStatus };
}

export interface MyBidEntry {
  product: ProductSummary;
  myMaxBid: number;
  leading: boolean;
}

export interface AdminStats {
  liveAuctions: number;
  endingWithinHour: number;
  ordersToday: number;
  revenueToday: number;
}

export interface AuctionInput {
  startingPrice: number;
  reservePrice?: number | null;
  minIncrement: number;
  buyNowPrice?: number | null;
  startAt: string;
  endAt: string;
}

export interface ProductInput {
  title: string;
  description: string;
  categoryId: number;
  listingType: ListingType;
  price?: number; // required for fixed
  stock: number; // fixed: >= 0; auction: always 1
  images: string[];
  specs: Record<string, string>;
  tags: string[];
  auction?: AuctionInput;
}

export type AiMode = 'ai' | 'fallback';

export interface SmartSearchResponse {
  items: ProductSummary[];
  filters: SmartFilters;
  mode: AiMode;
  notice?: string;
  suggestions?: string[];
}

export interface SimilarResponse {
  items: ProductSummary[];
  mode: AiMode;
}

export type Verdict = 'low' | 'fair' | 'high';
export type GuidanceResponse =
  | { mode: 'ai'; verdict: Verdict; reasoning: string; compared: ProductSummary[] }
  | { mode: 'unavailable'; notice: string };

export interface AiStatus {
  chat: { provider: string; model: string; ok: boolean };
  embeddings: { provider: string; model: string; ok: boolean };
}

// ---- Errors ----

export interface ApiErrorBody {
  error: string;
  code: string;
  details?: Record<string, string>;
  nextMinimum?: number;
  available?: number;
  productId?: number;
  [extra: string]: unknown;
}

// ---- Live events (SSE) ----

export interface HelloEvent {
  serverNow: number;
}

export interface BidEvent {
  productId: number;
  amount: number;
  bidCount: number;
  bidder: string; // masked
  isYou: boolean;
  previousLeaderWasYou: boolean;
  auto: boolean; // placed by the system from a maximum
  endAt: string;
  extended: boolean; // anti-snipe fired
  nextMinimum: number;
  reserveMet: boolean;
  buyNowAvailable: boolean;
}

export interface ClosedEvent {
  productId: number;
  status: 'sold' | 'unsold' | 'bought_now';
  amount: number | null;
  winnerIsYou: boolean;
}

export interface ProductChangedEvent {
  productId: number;
}
