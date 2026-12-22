import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import { closeAuction, closeDueAuctions } from '../src/services/bidding.service.js';
import {
  type Agent,
  agentFor,
  anon,
  auctionRow,
  bidRows,
  buyNow,
  createAuction,
  createFixed,
  createUser,
  defaultSeller,
  msUntilEnd,
  orderLines,
  placeBid,
  resetDb,
  setEndIn,
  sleep,
  stockOf,
  type TestUser,
} from './helpers.js';

let sellerAgent: Agent;
let buyers: TestUser[];
let agents: Agent[];

beforeAll(async () => {
  await resetDb();
  sellerAgent = await agentFor(await defaultSeller());
  buyers = [];
  for (let i = 0; i < 10; i++) buyers.push(await createUser());
  agents = await Promise.all(buyers.map(agentFor));
});

const shuffle = <T>(xs: T[]) => xs.map((x) => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);

describe('placing a bid', () => {
  it('refuses a bid below the next minimum with BID_TOO_LOW, the minimum and a readable message', async () => {
    const id = await createAuction({ startingPrice: 125000, minIncrement: 500, endsInSec: 3600 });

    // the first bid must reach the starting price
    let res = await placeBid(agents[0], id, 124999);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'BID_TOO_LOW', nextMinimum: 125000, error: 'Bid must be at least ₹1,25,000' });
    expect(await bidRows(id)).toHaveLength(0);

    res = await placeBid(agents[0], id, 125000);
    expect(res.status).toBe(201);
    expect(res.body.bid).toMatchObject({ amount: 125000, isYou: true });
    expect(res.body.auction).toMatchObject({ currentAmount: 125000, nextMinimum: 125500, bidCount: 1, leaderIsYou: true });

    // later bids must beat the current bid by the increment
    res = await placeBid(agents[1], id, 125499);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'BID_TOO_LOW', nextMinimum: 125500, error: 'Bid must be at least ₹1,25,500' });

    res = await placeBid(agents[1], id, 125500);
    expect(res.status).toBe(201);

    expect((await bidRows(id)).map((b) => [b.bidder_id, b.amount])).toEqual([
      [buyers[0].id, 125000],
      [buyers[1].id, 125500],
    ]);
    expect(await auctionRow(id)).toMatchObject({ current_amount: 125500, current_bidder_id: buyers[1].id, bid_count: 2 });
  });

  it('refuses amounts that are not whole positive rupees', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
    for (const amount of [1000.5, -1000, 0, 'abc', null, 3_000_000_000]) {
      const res = await agents[0].post(`/api/products/${id}/bids`).send({ amount });
      expect(res.status, `amount ${String(amount)}: ${JSON.stringify(res.body)}`).toBe(400);
    }
    expect(await bidRows(id)).toHaveLength(0);
  });

  it('10 identical bids fired in parallel by 10 buyers: exactly one is accepted (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
      const responses = await Promise.all(agents.map((a) => placeBid(a, id, 1000)));

      const accepted = responses.flatMap((r, i) => (r.status === 201 ? [i] : []));
      expect(accepted, `round ${round}`).toHaveLength(1);
      for (const r of responses.filter((r) => r.status !== 201)) {
        expect([400, 409]).toContain(r.status); // never a 500
        expect(r.body.code).toBe('BID_TOO_LOW');
      }
      const winner = buyers[accepted[0]];
      const rows = await bidRows(id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ amount: 1000, bidder_id: winner.id });
      expect(await auctionRow(id)).toMatchObject({
        current_amount: 1000,
        current_bidder_id: winner.id,
        bid_count: 1,
        status: 'open',
      });
    }
  });

  it('10 different amounts in parallel: accepted bids form a valid ascending sequence (5 rounds)', async () => {
    const increment = 100;
    for (let round = 0; round < 5; round++) {
      const id = await createAuction({ startingPrice: 1000, minIncrement: increment, endsInSec: 3600 });
      // close together on purpose (several are within one increment of each other); 2000 beats all by > increment
      const amounts = shuffle([1000, 1050, 1100, 1150, 1200, 1250, 1300, 1310, 1600, 2000]);
      const responses = await Promise.all(agents.map((a, i) => placeBid(a, id, amounts[i])));

      const accepted = responses.flatMap((r, i) => (r.status === 201 ? [{ bidder_id: buyers[i].id, amount: amounts[i] }] : []));
      for (const r of responses.filter((r) => r.status !== 201)) {
        expect([400, 409]).toContain(r.status);
        expect(r.body.code).toBe('BID_TOO_LOW');
      }

      const rows = await bidRows(id); // in the order they were accepted
      expect(rows.length).toBe(accepted.length);
      expect(rows[0].amount).toBeGreaterThanOrEqual(1000);
      for (let i = 1; i < rows.length; i++) {
        expect(rows[i].amount, `round ${round}, bid ${i}`).toBeGreaterThanOrEqual(rows[i - 1].amount + increment);
      }
      // the rows are exactly the bids that got a 201
      const byAmount = (a: { amount: number }, b: { amount: number }) => a.amount - b.amount;
      expect(rows.map(({ bidder_id, amount }) => ({ bidder_id, amount })).sort(byAmount)).toEqual(accepted.sort(byAmount));

      const top = rows[rows.length - 1];
      expect(top.amount).toBe(2000); // the highest bid can never lose
      expect(await auctionRow(id)).toMatchObject({
        current_amount: top.amount,
        current_bidder_id: top.bidder_id,
        bid_count: rows.length,
      });
    }
  });

  it('refuses bids once end_at has passed even before the closer runs, and before the start', async () => {
    const ended = await createAuction({ startingPrice: 1000, minIncrement: 100, buyNowPrice: 9000, endsInSec: -2 });
    let res = await placeBid(agents[0], ended, 5000);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('AUCTION_CLOSED');
    res = await buyNow(agents[0], ended);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('AUCTION_CLOSED');
    expect(await bidRows(ended)).toHaveLength(0);
    expect(await orderLines(ended)).toHaveLength(0);
    expect(await auctionRow(ended)).toMatchObject({ status: 'open', current_amount: null, bid_count: 0 }); // closer hasn't run

    const future = await createAuction({ startingPrice: 1000, minIncrement: 100, startsInSec: 3600, endsInSec: 7200 });
    res = await placeBid(agents[0], future, 1000);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('AUCTION_NOT_STARTED');
    expect(await bidRows(future)).toHaveLength(0);
  });

  it('refuses the seller (403 OWN_ITEM), logged-out users (401) and non-auctions (404)', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, buyNowPrice: 5000, endsInSec: 3600 });

    let res = await sellerAgent.get(`/api/products/${id}`);
    expect(res.body.seller.isYou).toBe(true);
    res = await agents[0].get(`/api/products/${id}`);
    expect(res.body.seller.isYou).toBe(false);

    res = await placeBid(sellerAgent, id, 1000);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWN_ITEM');
    res = await buyNow(sellerAgent, id);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWN_ITEM');

    res = await (await anon()).post(`/api/products/${id}/bids`).send({ amount: 1000 });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');

    const fixed = await createFixed({ price: 1000, stock: 3 });
    res = await placeBid(agents[0], fixed, 1000);
    expect(res.status).toBe(404);
    res = await sellerAgent.post('/api/cart').send({ productId: fixed, qty: 1 }); // nor buy their own fixed item
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWN_ITEM');

    expect(await bidRows(id)).toHaveLength(0);
    expect(await auctionRow(id)).toMatchObject({ status: 'open', bid_count: 0, current_amount: null });
  });
});

describe('anti-sniping', () => {
  it('a bid in the last 2 minutes pushes end_at back by exactly 120 s', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 60 });
    const before = (await auctionRow(id)).end_at;
    const res = await placeBid(agents[0], id, 1000);
    expect(res.status).toBe(201);
    const after = (await auctionRow(id)).end_at;
    expect(Math.abs(after.getTime() - before.getTime() - 120_000)).toBeLessThan(1000);
    expect(new Date(res.body.auction.endAt).getTime()).toBe(after.getTime());
  });

  it('a bid with more than 2 minutes left does not move end_at', async () => {
    for (const endsInSec of [600, 125]) {
      const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec });
      const before = (await auctionRow(id)).end_at;
      expect((await placeBid(agents[0], id, 1000)).status).toBe(201);
      expect((await auctionRow(id)).end_at.getTime()).toBe(before.getTime());
    }
    // just inside the window it does
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 115 });
    const before = (await auctionRow(id)).end_at;
    expect((await placeBid(agents[0], id, 1000)).status).toBe(201);
    expect((await auctionRow(id)).end_at.getTime() - before.getTime()).toBe(120_000);
  });

  it('the highest bidder cannot outbid themselves, except to reach an unmet reserve', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, reservePrice: 1100, endsInSec: 3600 });
    expect((await placeBid(agents[0], id, 1000)).status).toBe(201);
    // leading, reserve (1,100) not met: a higher bid of their own may reach it
    expect((await placeBid(agents[0], id, 1100)).status).toBe(201);

    // leading with the reserve met: another bid would only raise their own price
    const again = await placeBid(agents[0], id, 1200);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'ALREADY_LEADING' });
    expect(await bidRows(id)).toHaveLength(2);

    // once someone else leads, they can bid again
    expect((await placeBid(agents[1], id, 1200)).status).toBe(201);
    expect((await placeBid(agents[0], id, 1300)).status).toBe(201);
  });
});

describe('closing auctions', () => {
  it('reserve not met: unsold, no order', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, reservePrice: 5000, endsInSec: 3600 });
    expect((await placeBid(agents[0], id, 2000)).status).toBe(201);
    await setEndIn(id, -1);
    await closeDueAuctions();

    const a = await auctionRow(id);
    expect(a).toMatchObject({ status: 'unsold', winner_id: null });
    expect(a.closed_at).not.toBeNull();
    expect(await orderLines(id)).toHaveLength(0);
    expect(await stockOf(id)).toBe(1);
  });

  it('reserve met: sold to the highest bidder with one pending_payment auction_win order', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, reservePrice: 1500, endsInSec: 3600 });
    expect((await placeBid(agents[0], id, 1200)).status).toBe(201);
    expect((await placeBid(agents[1], id, 1600)).status).toBe(201);
    await setEndIn(id, -1);
    await closeDueAuctions();

    const a = await auctionRow(id);
    expect(a).toMatchObject({ status: 'sold', winner_id: buyers[1].id, current_amount: 1600 });
    expect(a.closed_at).not.toBeNull();
    const lines = await orderLines(id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      user_id: buyers[1].id,
      status: 'pending_payment',
      total: 1600,
      source: 'auction_win',
      qty: 1,
      unit_price: 1600,
    });
    expect(await stockOf(id)).toBe(0);

    // the winner sees it under "my wins", the runner-up does not
    const wins = (await agents[1].get('/api/me/wins')).body as { product: { id: number }; amount: number; order: { id: number } }[];
    expect(wins.find((w) => w.product.id === id)).toMatchObject({ amount: 1600, order: { id: lines[0].order_id } });
    const otherWins = (await agents[0].get('/api/me/wins')).body as { product: { id: number } }[];
    expect(otherWins.some((w) => w.product.id === id)).toBe(false);
  });

  it('no reserve and a bid: sold; no bids at all: unsold', async () => {
    const withBid = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
    expect((await placeBid(agents[2], withBid, 1000)).status).toBe(201);
    const noBids = await createAuction({ startingPrice: 1000, minIncrement: 100, reservePrice: 1000, endsInSec: 3600 });
    await setEndIn(withBid, -1);
    await setEndIn(noBids, -1);
    await closeDueAuctions();

    expect(await auctionRow(withBid)).toMatchObject({ status: 'sold', winner_id: buyers[2].id });
    expect(await orderLines(withBid)).toMatchObject([{ user_id: buyers[2].id, unit_price: 1000, source: 'auction_win' }]);
    expect(await auctionRow(noBids)).toMatchObject({ status: 'unsold', winner_id: null });
    expect(await orderLines(noBids)).toHaveLength(0);
  });

  it('closing twice, or 5 closers in parallel, never creates a second order (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
      expect((await placeBid(agents[round], id, 1000 + round)).status).toBe(201);
      await setEndIn(id, -1);

      // five closers for this auction at once: exactly one of them closes it
      const results = await Promise.all(Array.from({ length: 5 }, () => closeAuction(id)));
      expect(results.filter(Boolean)).toHaveLength(1);
      // and the periodic closer, in parallel and again afterwards, finds nothing more to do for it
      await Promise.all(Array.from({ length: 5 }, () => closeDueAuctions()));
      await closeDueAuctions();
      expect(await closeAuction(id)).toBe(false);

      expect(await auctionRow(id)).toMatchObject({ status: 'sold', winner_id: buyers[round].id });
      expect(await orderLines(id)).toHaveLength(1);
    }
  });

  it('closer vs a last-second bid: always consistent (20 rounds)', { timeout: 90_000 }, async () => {
    const outcomes = { accepted: 0, rejected: 0 };
    for (let round = 0; round < 20; round++) {
      // buyer 0 leads at 1000 (placed while the end is far, so it doesn't extend), then the end is ~0.3 s away
      const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 600 });
      expect((await placeBid(agents[0], id, 1000)).status).toBe(201);
      await setEndIn(id, 0.3);
      const originalEnd = (await auctionRow(id)).end_at;

      // wake up around the end (database clock), sometimes a little early, sometimes a little late
      const jitter = Math.round(Math.random() * 90) - 60;
      await sleep(Math.max(0, (await msUntilEnd(id)) + jitter));
      const [res] = await Promise.all([
        placeBid(agents[1], id, 1100),
        closeDueAuctions(),
        sleep(5).then(closeDueAuctions),
        sleep(20).then(closeDueAuctions),
      ]);
      await closeDueAuctions(); // whatever happened above, the closer gets the last word

      const a = await auctionRow(id);
      const bids = await bidRows(id);
      const lines = await orderLines(id);
      if (res.status === 201) {
        outcomes.accepted++;
        // accepted inside the anti-snipe window: extended, still open, nobody has won yet
        expect(a).toMatchObject({ status: 'open', current_amount: 1100, current_bidder_id: buyers[1].id, bid_count: 2 });
        expect(a.closed_at).toBeNull();
        expect(Math.abs(a.end_at.getTime() - originalEnd.getTime() - 120_000)).toBeLessThan(1000);
        expect(bids.map((b) => b.amount)).toEqual([1000, 1100]);
        // placed before the original end, not after it (compared in SQL, at microsecond precision)
        const { rows: late } = await pool.query<{ n: number }>(
          `select count(*)::int as n from bids b join auctions a on a.product_id = b.auction_id
            where b.auction_id = $1 and b.created_at >= a.end_at - make_interval(secs => $2)`,
          [id, 120],
        );
        expect(late[0].n).toBe(0);
        expect(lines).toHaveLength(0);
      } else {
        outcomes.rejected++;
        expect(res.status, JSON.stringify(res.body)).toBe(409);
        expect(res.body.code).toBe('AUCTION_CLOSED');
        // closed without that bid: buyer 0 wins at 1000, one order
        expect(a).toMatchObject({ status: 'sold', winner_id: buyers[0].id, current_amount: 1000, bid_count: 1 });
        expect(bids.map((b) => b.amount)).toEqual([1000]);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatchObject({ user_id: buyers[0].id, unit_price: 1000, source: 'auction_win' });
      }
      const { rows } = await pool.query<{ n: number }>(
        `select count(*)::int as n from bids b join auctions a on a.product_id = b.auction_id
          where a.product_id = $1 and a.closed_at is not null and b.created_at > a.closed_at`,
        [id],
      );
      expect(rows[0].n).toBe(0);
    }
    console.log(`closer vs last-second bid: ${outcomes.accepted} accepted (extended), ${outcomes.rejected} rejected (closed)`);
  });
});

describe('Buy-Now', () => {
  it('works while the current bid is below the Buy-Now price, then nothing else is accepted', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, buyNowPrice: 5000, endsInSec: 3600 });
    expect((await placeBid(agents[0], id, 2000)).status).toBe(201);
    expect((await agents[1].get(`/api/products/${id}`)).body.auction.buyNowAvailable).toBe(true);

    let res = await buyNow(agents[1], id);
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({
      status: 'pending_payment',
      total: 5000,
      items: [{ productId: id, qty: 1, unitPrice: 5000, source: 'buy_now' }],
    });
    const a = await auctionRow(id);
    expect(a).toMatchObject({ status: 'bought_now', winner_id: buyers[1].id });
    expect(a.closed_at).not.toBeNull();
    expect(await stockOf(id)).toBe(0);

    res = await buyNow(agents[2], id);
    expect(res.status).toBe(409);
    res = await placeBid(agents[2], id, 6000);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('AUCTION_CLOSED');

    // the closer leaves a bought-now auction alone
    await setEndIn(id, -1);
    await closeDueAuctions();
    expect(await auctionRow(id)).toMatchObject({ status: 'bought_now', winner_id: buyers[1].id });
    expect(await bidRows(id)).toHaveLength(1);
    const lines = await orderLines(id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ user_id: buyers[1].id, source: 'buy_now', unit_price: 5000 });
  });

  it('10 buyers hitting Buy-Now in parallel: exactly one order (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      const id = await createAuction({ startingPrice: 1000, minIncrement: 100, buyNowPrice: 5000, endsInSec: 3600 });
      const responses = await Promise.all(agents.map((a) => buyNow(a, id)));
      const won = responses.flatMap((r, i) => (r.status === 201 ? [i] : []));
      expect(won, `round ${round}`).toHaveLength(1);
      for (const r of responses.filter((r) => r.status !== 201)) expect(r.status).toBe(409);

      const lines = await orderLines(id);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ user_id: buyers[won[0]].id, source: 'buy_now', unit_price: 5000 });
      expect(await auctionRow(id)).toMatchObject({ status: 'bought_now', winner_id: buyers[won[0]].id });
    }
  });

  it('is unavailable once the current bid reaches the Buy-Now price, or when there is none', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, buyNowPrice: 5000, endsInSec: 3600 });
    const bid = await placeBid(agents[0], id, 5000);
    expect(bid.status).toBe(201);
    expect(bid.body.auction.buyNowAvailable).toBe(false);
    let res = await buyNow(agents[1], id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('BUY_NOW_UNAVAILABLE');
    expect(await auctionRow(id)).toMatchObject({ status: 'open', current_amount: 5000, current_bidder_id: buyers[0].id });
    expect(await orderLines(id)).toHaveLength(0);

    const none = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
    res = await buyNow(agents[1], none);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('BUY_NOW_UNAVAILABLE');
    expect(await orderLines(none)).toHaveLength(0);
  });

  it('a bid at the Buy-Now price racing a Buy-Now: exactly one of them wins (10 rounds)', async () => {
    for (let round = 0; round < 10; round++) {
      const id = await createAuction({ startingPrice: 1000, minIncrement: 100, buyNowPrice: 5000, endsInSec: 3600 });
      const [bid, buy] = await Promise.all([placeBid(agents[0], id, 5000), buyNow(agents[1], id)]);
      const a = await auctionRow(id);
      if (buy.status === 201) {
        expect(bid.status).toBe(409);
        expect(bid.body.code).toBe('AUCTION_CLOSED');
        expect(a).toMatchObject({ status: 'bought_now', winner_id: buyers[1].id, bid_count: 0 });
        expect(await bidRows(id)).toHaveLength(0);
        expect(await orderLines(id)).toHaveLength(1);
      } else {
        expect(bid.status).toBe(201);
        expect(buy.status).toBe(409);
        expect(buy.body.code).toBe('BUY_NOW_UNAVAILABLE');
        expect(a).toMatchObject({ status: 'open', current_amount: 5000, bid_count: 1 });
        expect(await orderLines(id)).toHaveLength(0);
      }
    }
  });
});

describe('bid history', () => {
  it('masks bidder names, marks only your own bids, and never leaks a name or email', async () => {
    const rohan = await createUser({ name: 'Rohan Mehta' });
    const priya = await createUser({ name: 'Priya Sharma' });
    const [ra, pa] = [await agentFor(rohan), await agentFor(priya)];
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });

    const first = await placeBid(ra, id, 1000);
    expect(first.status).toBe(201);
    expect(first.body.bid).toMatchObject({ bidder: 'R***a', isYou: true });
    expect((await placeBid(pa, id, 1100)).status).toBe(201);

    const asRohan = await ra.get(`/api/products/${id}/bids`);
    const asPriya = await pa.get(`/api/products/${id}/bids`);
    const asAnon = await (await anon()).get(`/api/products/${id}/bids`);
    expect(asRohan.body).toMatchObject([
      { amount: 1100, bidder: 'P***a', isYou: false },
      { amount: 1000, bidder: 'R***a', isYou: true },
    ]);
    expect(asPriya.body).toMatchObject([
      { amount: 1100, bidder: 'P***a', isYou: true },
      { amount: 1000, bidder: 'R***a', isYou: false },
    ]);
    expect(asAnon.body).toMatchObject([
      { amount: 1100, bidder: 'P***a', isYou: false },
      { amount: 1000, bidder: 'R***a', isYou: false },
    ]);

    const detail = await (await anon()).get(`/api/products/${id}`);
    for (const body of [first.body, asRohan.body, asPriya.body, asAnon.body, detail.body]) {
      const text = JSON.stringify(body);
      for (const secret of ['Rohan', 'Mehta', 'Priya', 'Sharma', rohan.email, priya.email, '@']) {
        expect(text).not.toContain(secret);
      }
    }
    for (const bid of asAnon.body) expect(Object.keys(bid).sort()).toEqual(['amount', 'auto', 'bidder', 'createdAt', 'id', 'isYou']);
  });
});
