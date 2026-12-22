import type pg from 'pg';
import { config } from '../config.js';
import { isPgError, PG, pool, tx } from '../db/pool.js';
import type { AuthUser } from '../middleware/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../middleware/errors.js';
import { formatINR } from '../utils/money.js';
import { MAX_INT } from '../schemas/index.js';
import { maskName } from '../utils/mask.js';
import { emit } from './events.service.js';
import { createOrder, getOrder } from './orders.service.js';
import { resolveMaxBids, type MaxBid } from './max-bids.js';
import { getProductRow, getSummaries, toAuctionInfo } from './products.service.js';

interface AuctionState {
  product_id: number;
  seller_id: number;
  starting_price: number;
  reserve_price: number | null;
  min_increment: number;
  buy_now_price: number | null;
  current_amount: number | null;
  current_bidder_id: number | null;
  status: 'open' | 'sold' | 'unsold' | 'bought_now';
  started: boolean;
  ended: boolean;
  in_snipe_window: boolean;
}

/**
 * Locks the auction row for the rest of the transaction, then reads it with the database clock.
 * Every bid, Buy-Now and close on one auction goes through this lock, so they happen one at a time.
 */
async function lockAuction(c: pg.PoolClient, productId: number): Promise<AuctionState> {
  const locked = await c.query('select 1 from auctions where product_id = $1 for update', [productId]);
  if (locked.rowCount === 0) throw notFound('Auction not found');
  const { rows } = await c.query<AuctionState>(
    `select a.product_id, p.seller_id, a.starting_price, a.reserve_price, a.min_increment, a.buy_now_price,
            a.current_amount, a.current_bidder_id, a.status,
            a.start_at <= clock_timestamp() as started,
            a.end_at   <= clock_timestamp() as ended,
            a.end_at - clock_timestamp() < make_interval(secs => $2) as in_snipe_window
       from auctions a join products p on p.id = a.product_id
      where a.product_id = $1`,
    [productId, config.auction.antiSnipeWindowSeconds],
  );
  return rows[0];
}

function assertOpen(a: AuctionState): void {
  // `ended` uses the database clock, so a late bid is refused even if the closer has not run yet
  if (a.status !== 'open' || a.ended) throw conflict('AUCTION_CLOSED', 'This auction has ended');
  if (!a.started) throw conflict('AUCTION_NOT_STARTED', 'This auction has not started yet');
}

export function nextMinimum(a: Pick<AuctionState, 'current_amount' | 'starting_price' | 'min_increment'>): number {
  return a.current_amount == null ? a.starting_price : a.current_amount + a.min_increment;
}


function checkAmount(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw badRequest('BAD_AMOUNT', 'Enter a bid in whole rupees');
  if (amount > MAX_INT) throw badRequest('BAD_AMOUNT', 'That bid is too large');
}

interface NewBid {
  bidderId: number;
  amount: number;
  auto: boolean;
}

async function loadMaxBids(c: pg.PoolClient, productId: number): Promise<MaxBid[]> {
  const { rows } = await c.query<{ user_id: number; max_amount: number; updated_at: Date }>(
    'select user_id, max_amount, updated_at from max_bids where auction_id = $1',
    [productId],
  );
  return rows.map((r) => ({ userId: r.user_id, maxAmount: r.max_amount, updatedAt: r.updated_at }));
}

/** The bids the system now places for buyers' maximums (see max-bids.ts), given who leads at what. */
async function autoBids(c: pg.PoolClient, a: AuctionState, leaderId: number | null, amount: number | null): Promise<NewBid[]> {
  const point = { currentAmount: amount, leaderId, startingPrice: a.starting_price, increment: a.min_increment };
  return resolveMaxBids(point, await loadMaxBids(c, a.product_id)).map((b) => ({ bidderId: b.userId, amount: b.amount, auto: true }));
}

/**
 * Writes bids under the auction's lock (a buyer's bid and/or the automatic answers from maximums),
 * moves the auction to the last one, applies anti-sniping once, and emits one live event per bid.
 */
async function recordBids(c: pg.PoolClient, a: AuctionState, bids: NewBid[]) {
  const ids = [...new Set(bids.map((b) => b.bidderId))];
  const { rows: users } = await c.query<{ id: number; name: string }>('select id, name from users where id = any($1)', [ids]);
  const names = new Map(users.map((u) => [u.id, u.name]));

  const written: (NewBid & { id: number; createdAt: Date })[] = [];
  for (const b of bids) {
    const { rows } = await c.query<{ id: number; created_at: Date }>(
      'insert into bids (auction_id, bidder_id, amount, is_auto) values ($1, $2, $3, $4) returning id, created_at',
      [a.product_id, b.bidderId, b.amount, b.auto],
    );
    written.push({ ...b, id: rows[0].id, createdAt: rows[0].created_at });
  }
  const last = bids[bids.length - 1];
  // Anti-sniping: bids in the last 2 minutes push the end back by 2 minutes (once, however many bids this was).
  const { rows: updRows } = await c.query<{ end_at: Date; bid_count: number }>(
    `update auctions
        set current_amount = $2, current_bidder_id = $3, bid_count = bid_count + $4,
            end_at = case when $5 then end_at + make_interval(secs => $6) else end_at end
      where product_id = $1
      returning end_at, bid_count`,
    [a.product_id, last.amount, last.bidderId, bids.length, a.in_snipe_window, config.auction.antiSnipeExtensionSeconds],
  );
  const countBefore = updRows[0].bid_count - bids.length;
  for (const [i, b] of written.entries()) {
    const before = i === 0 ? a.current_bidder_id : bids[i - 1].bidderId;
    await emit(c, 'bid', {
      productId: a.product_id,
      amount: b.amount,
      bidCount: countBefore + i + 1,
      bidderId: b.bidderId,
      bidderName: names.get(b.bidderId) ?? '',
      // nobody is told "you've been outbid" when their own maximum takes the lead back in this same step
      previousLeaderId: before === last.bidderId ? null : before,
      auto: b.auto,
      endAt: updRows[0].end_at.toISOString(),
      extended: a.in_snipe_window && i === 0,
      nextMinimum: b.amount + a.min_increment,
      reserveMet: a.reserve_price == null || b.amount >= a.reserve_price,
      buyNowAvailable: a.buy_now_price != null && b.amount < a.buy_now_price,
    });
  }
  return written.map((b) => ({ ...b, bidderName: names.get(b.bidderId) ?? '' }));
}

const bidView = (b: { id: number; amount: number; bidderId: number; bidderName: string; auto: boolean; createdAt: Date }, viewer: AuthUser) => ({
  id: b.id,
  amount: b.amount,
  bidder: maskName(b.bidderName),
  isYou: b.bidderId === viewer.id,
  auto: b.auto,
  createdAt: b.createdAt.toISOString(),
});

/** The unique (auction_id, amount) constraint is the backstop; the lock means it should never fire. */
async function withDuplicateGuard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (isPgError(err, PG.uniqueViolation)) {
      throw conflict('DUPLICATE_BID', 'Someone already bid that amount; refresh and bid higher');
    }
    throw err;
  }
}

export async function placeBid(productId: number, user: AuthUser, amount: number) {
  checkAmount(amount);
  return withDuplicateGuard(() =>
    tx(async (c) => {
      const a = await lockAuction(c, productId);
      assertOpen(a);
      if (a.seller_id === user.id) throw forbidden('OWN_ITEM', "You can't bid on your own listing");
      // Outbidding yourself only raises your own price. Allowed while the reserve isn't met (a higher
      // bid can reach it); otherwise a maximum is the way to bid more, only if someone outbids you.
      const reserveMet = a.reserve_price == null || (a.current_amount != null && a.current_amount >= a.reserve_price);
      if (a.current_bidder_id === user.id && reserveMet) {
        throw conflict('ALREADY_LEADING', "You're already the highest bidder. To bid more only if someone outbids you, set a maximum");
      }

      const minimum = nextMinimum(a);
      if (amount < minimum) {
        throw badRequest('BID_TOO_LOW', `Bid must be at least ${formatINR(minimum)}`, { nextMinimum: minimum });
      }

      // The bid, then any automatic answers from other buyers' maximums, in one transaction.
      const bids = [{ bidderId: user.id, amount, auto: false }, ...(await autoBids(c, a, user.id, amount))];
      const written = await recordBids(c, a, bids);
      const auction = toAuctionInfo(await getProductRow(productId, c), user)!;
      return { bid: bidView(written[0], user), auction };
    }),
  );
}

/**
 * Proxy bidding: the buyer sets a maximum and the system bids the minimum for them whenever they are
 * outbid, up to that maximum. It takes the same lock as a bid, so it is one more participant in the
 * same queue: a maximum and a manual bid can never interleave.
 */
export async function setMaxBid(productId: number, user: AuthUser, maxAmount: number) {
  checkAmount(maxAmount);
  return withDuplicateGuard(() =>
    tx(async (c) => {
      const a = await lockAuction(c, productId);
      assertOpen(a);
      if (a.seller_id === user.id) throw forbidden('OWN_ITEM', "You can't bid on your own listing");

      const leading = a.current_bidder_id === user.id;
      if (leading && maxAmount <= a.current_amount!) {
        throw badRequest('BID_TOO_LOW', `Your maximum must be above your current bid of ${formatINR(a.current_amount!)}`, {
          nextMinimum: nextMinimum(a),
        });
      }
      if (!leading && maxAmount < nextMinimum(a)) {
        throw badRequest('BID_TOO_LOW', `Your maximum must be at least ${formatINR(nextMinimum(a))}`, {
          nextMinimum: nextMinimum(a),
        });
      }
      await c.query(
        `insert into max_bids (auction_id, user_id, max_amount) values ($1, $2, $3)
         on conflict (auction_id, user_id) do update
           set max_amount = excluded.max_amount,
               updated_at = case when max_bids.max_amount = excluded.max_amount then max_bids.updated_at else now() end`,
        [productId, user.id, maxAmount],
      );

      const bids = await autoBids(c, a, a.current_bidder_id, a.current_amount);
      const written = bids.length ? await recordBids(c, a, bids) : [];
      const auction = toAuctionInfo(await getProductRow(productId, c), user)!;
      return { maxBid: maxAmount, auction, placed: written.map((b) => bidView(b, user)) };
    }),
  );
}

export async function getMaxBid(productId: number, user: AuthUser) {
  const { rows } = await pool.query<{ max_amount: number }>(
    'select max_amount from max_bids where auction_id = $1 and user_id = $2',
    [productId, user.id],
  );
  return { maxBid: rows[0]?.max_amount ?? null };
}

export async function cancelMaxBid(productId: number, user: AuthUser) {
  // Bids already placed from it stay; the system just stops bidding for this buyer.
  await pool.query('delete from max_bids where auction_id = $1 and user_id = $2', [productId, user.id]);
  return { maxBid: null };
}

export async function buyNow(productId: number, user: AuthUser) {
  return tx(async (c) => {
    const a = await lockAuction(c, productId);
    assertOpen(a);
    if (a.seller_id === user.id) throw forbidden('OWN_ITEM', "You can't buy your own listing");
    if (a.buy_now_price == null || (a.current_amount != null && a.current_amount >= a.buy_now_price)) {
      throw conflict('BUY_NOW_UNAVAILABLE', 'Buy-Now is no longer available for this item');
    }
    const orderId = await createOrder(c, user.id, [
      { productId, qty: 1, unitPrice: a.buy_now_price, source: 'buy_now' },
    ]);
    await c.query(
      `update auctions set status = 'bought_now', winner_id = $2, closed_at = clock_timestamp() where product_id = $1`,
      [productId, user.id],
    );
    await c.query('update products set stock = 0, updated_at = now() where id = $1', [productId]);
    await emit(c, 'closed', { productId, status: 'bought_now', amount: a.buy_now_price, winnerId: user.id });
    return { order: await getOrder(orderId, user.id, c) };
  });
}

/**
 * Closes one auction if it is due. SKIP LOCKED: if a bid holds the row right now, skip it and
 * try again on the next tick; the end time is re-checked under the lock because that bid may
 * have extended it (anti-sniping).
 */
export async function closeAuction(productId: number): Promise<boolean> {
  return tx(async (c) => {
    const { rows } = await c.query<{
      current_amount: number | null;
      current_bidder_id: number | null;
      reserve_price: number | null;
    }>(
      `select current_amount, current_bidder_id, reserve_price from auctions
        where product_id = $1 and status = 'open' and end_at <= clock_timestamp()
        for update skip locked`,
      [productId],
    );
    const a = rows[0];
    if (!a) return false;

    const sold =
      a.current_bidder_id != null &&
      a.current_amount != null &&
      (a.reserve_price == null || a.current_amount >= a.reserve_price);

    if (sold) {
      await createOrder(c, a.current_bidder_id!, [
        { productId, qty: 1, unitPrice: a.current_amount!, source: 'auction_win' },
      ]);
      await c.query(
        `update auctions set status = 'sold', winner_id = current_bidder_id, closed_at = clock_timestamp()
          where product_id = $1`,
        [productId],
      );
      await c.query('update products set stock = 0, updated_at = now() where id = $1', [productId]);
    } else {
      await c.query(`update auctions set status = 'unsold', closed_at = clock_timestamp() where product_id = $1`, [
        productId,
      ]);
    }
    await emit(c, 'closed', {
      productId,
      status: sold ? 'sold' : 'unsold',
      amount: a.current_amount,
      winnerId: sold ? a.current_bidder_id : null,
    });
    return true;
  });
}

/** Closes every auction whose end time has passed. Safe to run from several processes at once. */
export async function closeDueAuctions(): Promise<number> {
  const { rows } = await pool.query<{ product_id: number }>(
    `select product_id from auctions where status = 'open' and end_at <= clock_timestamp() order by end_at limit 100`,
  );
  let closed = 0;
  for (const r of rows) if (await closeAuction(r.product_id)) closed++;
  return closed;
}

/** Runs the closer every second (and once immediately). Returns a stop function. */
export function startCloser(log = console.log): () => void {
  let running = false;
  const tick = async () => {
    if (running) return; // never overlap ticks
    running = true;
    try {
      const n = await closeDueAuctions();
      if (n) log(`closer: closed ${n} auction(s)`);
    } catch (err) {
      console.error('closer:', (err as Error).message);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(tick, config.auction.closerIntervalMs);
  return () => clearInterval(timer);
}

export async function listBids(productId: number, viewer?: AuthUser) {
  const { rows } = await pool.query<{ id: number; amount: number; created_at: Date; bidder_id: number; name: string; is_auto: boolean }>(
    `select b.id, b.amount, b.created_at, b.bidder_id, u.name, b.is_auto
       from bids b join users u on u.id = b.bidder_id
      where b.auction_id = $1
      order by b.amount desc
      limit 200`,
    [productId],
  );
  return rows.map((r) => ({
    id: r.id,
    amount: r.amount,
    bidder: maskName(r.name),
    isYou: viewer?.id === r.bidder_id,
    auto: r.is_auto,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function myBids(user: AuthUser) {
  const { rows } = await pool.query<{ auction_id: number; my_max: number }>(
    `select b.auction_id, max(b.amount)::int as my_max, max(b.created_at) as last_bid
       from bids b where b.bidder_id = $1
      group by b.auction_id order by last_bid desc`,
    [user.id],
  );
  const products = await getSummaries(rows.map((r) => r.auction_id), user);
  return products.map((product, i) => ({
    product,
    myMaxBid: rows[i].my_max,
    leading: product.auction?.leaderIsYou === true,
  }));
}

export async function myWins(user: AuthUser) {
  const { rows } = await pool.query<{
    product_id: number;
    amount: number;
    closed_at: Date;
    order_id: number;
    order_status: string;
  }>(
    `select a.product_id, oi.unit_price as amount, a.closed_at, o.id as order_id, o.status as order_status
       from auctions a
       join order_items oi on oi.product_id = a.product_id and oi.source in ('auction_win', 'buy_now')
       join orders o on o.id = oi.order_id
      where a.winner_id = $1
      order by a.closed_at desc`,
    [user.id],
  );
  const products = await getSummaries(rows.map((r) => r.product_id), user);
  return products.map((product, i) => ({
    product,
    amount: rows[i].amount,
    closedAt: rows[i].closed_at.toISOString(),
    order: { id: rows[i].order_id, status: rows[i].order_status },
  }));
}
