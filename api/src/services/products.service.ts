import type { AuthUser } from '../middleware/auth.js';
import { notFound } from '../middleware/errors.js';
import { pool, type Db } from '../db/pool.js';

// ---- shapes sent to the browser (see docs/API.md) ----

export type AuctionStatus = 'scheduled' | 'open' | 'sold' | 'unsold' | 'bought_now';

export interface AuctionInfo {
  status: AuctionStatus;
  startingPrice: number;
  reservePrice?: number | null;
  hasReserve: boolean;
  reserveMet: boolean;
  minIncrement: number;
  buyNowPrice: number | null;
  buyNowAvailable: boolean;
  currentAmount: number | null;
  nextMinimum: number;
  bidCount: number;
  leaderIsYou: boolean;
  winnerIsYou: boolean;
  startAt: string;
  endAt: string;
}

export interface ProductSummary {
  id: number;
  title: string;
  category: { id: number; name: string; slug: string };
  listingType: 'fixed' | 'auction';
  price: number | null;
  stock: number;
  image: string;
  tags: string[];
  auction: AuctionInfo | null;
  createdAt: string;
}

export interface ProductDetail extends ProductSummary {
  description: string;
  images: string[];
  specs: Record<string, string>;
  seller: { name: string; isYou: boolean }; // isYou: the viewer listed it, so can't bid on or buy it
}

// ---- SQL shared by every product read ----

export const PRODUCT_SELECT = `
  select p.id, p.title, p.description, p.specs, p.images, p.tags, p.listing_type, p.price, p.stock,
         p.created_at, p.seller_id, u.name as seller_name,
         c.id as category_id, c.name as category_name, c.slug as category_slug,
         a.starting_price, a.reserve_price, a.min_increment, a.buy_now_price, a.start_at, a.end_at,
         a.current_amount, a.current_bidder_id, a.bid_count, a.status as auction_status, a.winner_id,
         now() as db_now
    from products p
    join categories c on c.id = p.category_id
    join users u on u.id = p.seller_id
    left join auctions a on a.product_id = p.id`;

/** Fixed price, or the current bid, or the starting price: what "price" means for sorting and filtering. */
export const EFFECTIVE_PRICE = 'coalesce(p.price, a.current_amount, a.starting_price)';

// Row as returned by PRODUCT_SELECT.
export interface ProductRow {
  id: number;
  title: string;
  description: string;
  specs: Record<string, string>;
  images: string[];
  tags: string[];
  listing_type: 'fixed' | 'auction';
  price: number | null;
  stock: number;
  created_at: Date;
  seller_id: number;
  seller_name: string;
  category_id: number;
  category_name: string;
  category_slug: string;
  starting_price: number | null;
  reserve_price: number | null;
  min_increment: number | null;
  buy_now_price: number | null;
  start_at: Date | null;
  end_at: Date | null;
  current_amount: number | null;
  current_bidder_id: number | null;
  bid_count: number | null;
  auction_status: 'open' | 'sold' | 'unsold' | 'bought_now' | null;
  winner_id: number | null;
  db_now: Date;
}

export function toAuctionInfo(r: ProductRow, viewer?: AuthUser): AuctionInfo | null {
  if (r.listing_type !== 'auction' || r.starting_price == null || r.start_at == null || r.end_at == null) return null;
  const now = r.db_now.getTime();
  const started = r.start_at.getTime() <= now;
  const ended = r.end_at.getTime() <= now;
  const status: AuctionStatus = r.auction_status === 'open' && !started ? 'scheduled' : (r.auction_status ?? 'open');
  const accepting = r.auction_status === 'open' && started && !ended;
  const current = r.current_amount;
  return {
    status,
    startingPrice: r.starting_price,
    ...(viewer?.role === 'admin' ? { reservePrice: r.reserve_price } : {}),
    hasReserve: r.reserve_price != null,
    reserveMet: r.reserve_price == null || (current != null && current >= r.reserve_price),
    minIncrement: r.min_increment ?? 1,
    buyNowPrice: r.buy_now_price,
    buyNowAvailable: accepting && r.buy_now_price != null && (current == null || current < r.buy_now_price),
    currentAmount: current,
    nextMinimum: current == null ? r.starting_price : current + (r.min_increment ?? 1),
    bidCount: r.bid_count ?? 0,
    leaderIsYou: viewer != null && r.current_bidder_id === viewer.id,
    winnerIsYou: viewer != null && r.winner_id === viewer.id,
    startAt: r.start_at.toISOString(),
    endAt: r.end_at.toISOString(),
  };
}

export function toSummary(r: ProductRow, viewer?: AuthUser): ProductSummary {
  return {
    id: r.id,
    title: r.title,
    category: { id: r.category_id, name: r.category_name, slug: r.category_slug },
    listingType: r.listing_type,
    price: r.price,
    stock: r.stock,
    image: r.images[0] ?? '/images/placeholder.svg',
    tags: r.tags,
    auction: toAuctionInfo(r, viewer),
    createdAt: r.created_at.toISOString(),
  };
}

export function toDetail(r: ProductRow, viewer?: AuthUser): ProductDetail {
  return {
    ...toSummary(r, viewer),
    description: r.description,
    images: r.images,
    specs: r.specs,
    seller: { name: r.seller_name, isYou: viewer != null && r.seller_id === viewer.id },
  };
}

// ---- queries ----

export interface ProductQuery {
  q?: string;
  category?: string;
  type?: 'all' | 'fixed' | 'auction';
  sort?: 'relevance' | 'newest' | 'price_asc' | 'price_desc' | 'ending_soon';
  minPrice?: number;
  maxPrice?: number;
  ids?: number[];
  page?: number;
  pageSize?: number;
}

/** Builds the WHERE clause shared by the catalogue and the AI search fallback. */
export function productFilters(query: ProductQuery, params: unknown[]): string[] {
  const where: string[] = [];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  if (query.q?.trim()) {
    const q = add(query.q.trim());
    where.push(`(p.search @@ websearch_to_tsquery('english', ${q}) or p.title ilike '%' || ${q} || '%'
                 or exists (select 1 from unnest(p.tags) t where t ilike ${q}))`);
  }
  if (query.category) where.push(`c.slug = ${add(query.category)}`);
  if (query.type && query.type !== 'all') where.push(`p.listing_type = ${add(query.type)}`);
  if (query.minPrice != null) where.push(`${EFFECTIVE_PRICE} >= ${add(query.minPrice)}`);
  if (query.maxPrice != null) where.push(`${EFFECTIVE_PRICE} <= ${add(query.maxPrice)}`);
  if (query.ids) where.push(`p.id = any(${add(query.ids)}::int[])`);
  return where;
}

export async function listProducts(query: ProductQuery, viewer?: AuthUser) {
  const params: unknown[] = [];
  const where = productFilters(query, params); // when q is given it is always $1
  const whereSql = where.length ? `where ${where.join(' and ')}` : '';
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 24));

  const { rows: countRows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from products p
       join categories c on c.id = p.category_id
       left join auctions a on a.product_id = p.id ${whereSql}`,
    params,
  );

  let order: string;
  if (query.ids) {
    params.push(query.ids);
    order = `array_position($${params.length}::int[], p.id)`;
  } else {
    const sort = query.sort ?? (query.q ? 'relevance' : 'newest');
    const relevance = query.q ? `ts_rank(p.search, websearch_to_tsquery('english', $1)) desc,` : '';
    order = {
      relevance: `${relevance} p.created_at desc`,
      newest: 'p.created_at desc',
      price_asc: `${EFFECTIVE_PRICE} asc`,
      price_desc: `${EFFECTIVE_PRICE} desc`,
      ending_soon: `(a.status = 'open' and a.end_at > now()) desc nulls last, a.end_at asc nulls last`,
    }[sort];
  }

  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await pool.query<ProductRow>(
    `${PRODUCT_SELECT} ${whereSql} order by ${order}, p.id
      limit $${params.length - 1} offset $${params.length}`,
    params,
  );
  return { items: rows.map((r) => toSummary(r, viewer)), total: countRows[0].n, page, pageSize };
}

export async function endingSoon(viewer?: AuthUser): Promise<ProductSummary[]> {
  const { rows } = await pool.query<ProductRow>(
    `${PRODUCT_SELECT} where a.status = 'open' and a.start_at <= now() and a.end_at > now()
     order by a.end_at asc limit 10`,
  );
  return rows.map((r) => toSummary(r, viewer));
}

export async function getProductRow(id: number, db: Db = pool): Promise<ProductRow> {
  const { rows } = await db.query<ProductRow>(`${PRODUCT_SELECT} where p.id = $1`, [id]);
  if (!rows[0]) throw notFound('Product not found');
  return rows[0];
}

export async function getProduct(id: number, viewer?: AuthUser): Promise<ProductDetail> {
  return toDetail(await getProductRow(id), viewer);
}

export async function getSummaries(ids: number[], viewer?: AuthUser): Promise<ProductSummary[]> {
  if (!ids.length) return [];
  const { rows } = await pool.query<ProductRow>(
    `${PRODUCT_SELECT} where p.id = any($1::int[]) order by array_position($1::int[], p.id)`,
    [ids],
  );
  return rows.map((r) => toSummary(r, viewer));
}

export async function listCategories() {
  const { rows } = await pool.query(
    `select c.id, c.name, c.slug, count(p.id)::int as "productCount"
       from categories c left join products p on p.category_id = c.id
      group by c.id order by c.name`,
  );
  return rows;
}
