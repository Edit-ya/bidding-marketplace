import bcrypt from 'bcryptjs';
import { pool, tx } from '../db/pool.js';
import { categories, products } from './data.js';
import type { SeedBidder } from './types.js';

export const DEMO_PASSWORD = 'password123';

export const DEMO_USERS = [
  { key: 'admin', name: 'Asha Kulkarni', email: 'admin@demo.test', role: 'admin' },
  { key: 'buyer1', name: 'Rohan Mehta', email: 'buyer1@demo.test', role: 'buyer' },
  { key: 'buyer2', name: 'Priya Sharma', email: 'buyer2@demo.test', role: 'buyer' },
  { key: 'buyer3', name: 'Karan Patel', email: 'buyer3@demo.test', role: 'buyer' },
] as const;

export async function isEmpty(): Promise<boolean> {
  const { rows } = await pool.query<{ n: number }>('select count(*)::int as n from users');
  return rows[0].n === 0;
}

/**
 * Loads the demo data. Auction times are relative to now, so every fresh seed has several
 * auctions ending in the next 4-9 minutes (re-seed with `npm run db:reset` before a demo).
 */
export async function seedDemo(log = console.log): Promise<void> {
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  await tx(async (c) => {
    const userIds = {} as Record<(typeof DEMO_USERS)[number]['key'], number>;
    for (const u of DEMO_USERS) {
      const { rows } = await c.query<{ id: number }>(
        'insert into users (name, email, password_hash, role) values ($1, $2, $3, $4) returning id',
        [u.name, u.email, hash, u.role],
      );
      userIds[u.key] = rows[0].id;
    }

    const categoryIds: Record<string, number> = {};
    for (const cat of categories) {
      const { rows } = await c.query<{ id: number }>('insert into categories (slug, name) values ($1, $2) returning id', [
        cat.slug,
        cat.name,
      ]);
      categoryIds[cat.slug] = rows[0].id;
    }

    for (const p of products) {
      const isAuction = p.listing.type === 'auction';
      const { rows } = await c.query<{ id: number }>(
        `insert into products (seller_id, category_id, title, description, specs, images, tags, listing_type, price, stock, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() - make_interval(days => $11))
         returning id`,
        [
          userIds.admin,
          categoryIds[p.category],
          p.title,
          p.description,
          p.specs,
          [`/images/${p.key}.svg`, `/images/${p.key}-2.svg`],
          p.tags,
          p.listing.type,
          p.listing.type === 'fixed' ? p.listing.price : null,
          p.listing.type === 'fixed' ? p.listing.stock : 1,
          p.listedDaysAgo,
        ],
      );
      const productId = rows[0].id;
      if (!isAuction || p.listing.type !== 'auction') continue;

      const a = p.listing;
      await c.query(
        `insert into auctions (product_id, starting_price, reserve_price, min_increment, buy_now_price, start_at, end_at)
         values ($1, $2, $3, $4, $5, now() + make_interval(mins => $6), now() + make_interval(mins => $7))`,
        [productId, a.startingPrice, a.reservePrice, a.minIncrement, a.buyNowPrice, a.startsInMinutes, a.endsInMinutes],
      );
      for (const b of a.bids) {
        await c.query(
          `insert into bids (auction_id, bidder_id, amount, created_at)
           values ($1, $2, $3, now() - make_interval(mins => $4))`,
          [productId, userIds[b.bidder as SeedBidder], b.amount, b.minutesAgo],
        );
      }
      const last = a.bids[a.bids.length - 1];
      if (last) {
        await c.query(
          'update auctions set current_amount = $2, current_bidder_id = $3, bid_count = $4 where product_id = $1',
          [productId, last.amount, userIds[last.bidder as SeedBidder], a.bids.length],
        );
      }
    }
  });
  log(`seeded ${DEMO_USERS.length} users, ${categories.length} categories, ${products.length} products`);
}
