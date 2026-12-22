import fs from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { API_ROOT } from '../config.js';
import { pool, tx } from '../db/pool.js';
import type { AuthUser } from '../middleware/auth.js';
import { badRequest, conflict, notFound } from '../middleware/errors.js';
import type { ProductInput } from '../schemas/index.js';
import { embedProductsInBackground } from './ai/embeddings.service.js';
import { emit } from './events.service.js';
import { getProduct, PRODUCT_SELECT, toSummary, type ProductRow } from './products.service.js';

const TZ = 'Asia/Kolkata'; // "today" for the KPI cards

export async function stats() {
  const { rows } = await pool.query(
    `select
       (select count(*) from auctions where status = 'open' and start_at <= now() and end_at > now())::int as "liveAuctions",
       (select count(*) from auctions where status = 'open' and end_at > now() and end_at <= now() + interval '1 hour')::int as "endingWithinHour",
       (select count(*) from orders where created_at >= date_trunc('day', now() at time zone '${TZ}') at time zone '${TZ}')::int as "ordersToday",
       (select coalesce(sum(total), 0) from orders where status = 'paid'
           and paid_at >= date_trunc('day', now() at time zone '${TZ}') at time zone '${TZ}')::int as "revenueToday"`,
  );
  return rows[0];
}

export async function listAll(admin: AuthUser) {
  const { rows } = await pool.query<ProductRow>(`${PRODUCT_SELECT} order by p.created_at desc, p.id desc`);
  return rows.map((r) => toSummary(r, admin));
}

export async function listImages(): Promise<string[]> {
  const files = await fs.readdir(path.join(API_ROOT, 'public', 'images')).catch(() => [] as string[]);
  return files.filter((f) => f.endsWith('.svg') && f !== 'placeholder.svg').sort().map((f) => `/images/${f}`);
}

async function assertCategory(c: pg.PoolClient, id: number) {
  const { rowCount } = await c.query('select 1 from categories where id = $1', [id]);
  if (!rowCount) throw badRequest('VALIDATION', 'Unknown category', { details: { categoryId: 'Unknown category' } });
}

export async function createProduct(admin: AuthUser, input: ProductInput) {
  const id = await tx(async (c) => {
    await assertCategory(c, input.categoryId);
    const { rows } = await c.query<{ id: number }>(
      `insert into products (seller_id, category_id, title, description, specs, images, tags, listing_type, price, stock)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
      [
        admin.id,
        input.categoryId,
        input.title,
        input.description,
        input.specs,
        input.images,
        input.tags,
        input.listingType,
        input.listingType === 'fixed' ? input.price : null,
        input.listingType === 'fixed' ? input.stock : 1,
      ],
    );
    if (input.listingType === 'auction') await insertAuction(c, rows[0].id, input);
    await emit(c, 'product', { productId: rows[0].id });
    return rows[0].id;
  });
  embedProductsInBackground(); // after the commit, so the new row is visible to it
  return getProduct(id, admin);
}

/** New auction terms, on create or on an edit that changes them: the end must still be ahead. */
async function insertAuction(c: pg.PoolClient, productId: number, input: ProductInput) {
  const a = input.auction!;
  if (a.endAt.getTime() <= Date.now()) {
    throw badRequest('VALIDATION', 'End time must be in the future', {
      details: { 'auction.endAt': 'End time must be in the future' },
    });
  }
  await c.query(
    `insert into auctions (product_id, starting_price, reserve_price, min_increment, buy_now_price, start_at, end_at)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [productId, a.startingPrice, a.reservePrice ?? null, a.minIncrement, a.buyNowPrice ?? null, a.startAt, a.endAt],
  );
}

const sameTime = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) < 1000;

/**
 * Edits a listing. Once an auction has bids its terms are frozen (bidders agreed to them):
 * only the descriptive fields can change.
 */
export async function updateProduct(admin: AuthUser, id: number, input: ProductInput) {
  await tx(async (c) => {
    // Auction row first, then the product: the order bids, Buy-Now and the closer lock them in, so no deadlock.
    const { rows: aRows } = await c.query<{
      bid_count: number;
      status: string;
      starting_price: number;
      reserve_price: number | null;
      min_increment: number;
      buy_now_price: number | null;
      start_at: Date;
      end_at: Date;
    }>('select * from auctions where product_id = $1 for update', [id]);
    const existing = aRows[0];
    const { rows } = await c.query<{ listing_type: string }>('select listing_type from products where id = $1 for update', [id]);
    if (!rows[0]) throw notFound('Product not found');
    await assertCategory(c, input.categoryId);

    if (existing) {
      const a = input.auction;
      const termsChanged =
        input.listingType !== 'auction' ||
        !a ||
        a.startingPrice !== existing.starting_price ||
        (a.reservePrice ?? null) !== existing.reserve_price ||
        a.minIncrement !== existing.min_increment ||
        (a.buyNowPrice ?? null) !== existing.buy_now_price ||
        !sameTime(a.startAt, existing.start_at) ||
        !sameTime(a.endAt, existing.end_at);
      if (termsChanged && existing.bid_count > 0) {
        throw conflict('HAS_BIDS', 'This auction already has bids, so its type, prices and times are locked');
      }
      if (termsChanged && existing.status !== 'open') {
        throw conflict('AUCTION_CLOSED', 'This auction has ended, so its terms can no longer change');
      }
      if (termsChanged) await c.query('delete from auctions where product_id = $1', [id]);
      if (termsChanged && input.listingType === 'auction') await insertAuction(c, id, input);
    } else if (input.listingType === 'auction') {
      await insertAuction(c, id, input);
    }

    await c.query(
      `update products set category_id = $2, title = $3, description = $4, specs = $5, images = $6, tags = $7,
              -- an auction keeps its stock (0 once sold); one converted from fixed price starts at 1
              stock = case when $8 = 'fixed' then $10 when listing_type = 'auction' then stock else 1 end,
              listing_type = $8, price = $9, updated_at = now(),
              embedding = null, embedding_model = null   -- re-embedded in the background
        where id = $1`,
      [
        id,
        input.categoryId,
        input.title,
        input.description,
        input.specs,
        input.images,
        input.tags,
        input.listingType,
        input.listingType === 'fixed' ? input.price : null,
        input.stock,
      ],
    );
    await emit(c, 'product', { productId: id });
  });
  embedProductsInBackground(); // after the commit: the edit cleared the vector
  return getProduct(id, admin);
}
