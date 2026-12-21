import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import {
  type Agent,
  agentFor,
  auctionRow,
  createAuction,
  createUser,
  defaultSeller,
  placeBid,
  resetDb,
  setEndIn,
  type TestUser,
} from './helpers.js';

let sellerAgent: Agent;
let buyers: TestUser[];
let agents: Agent[];

beforeAll(async () => {
  await resetDb();
  sellerAgent = await agentFor(await defaultSeller());
  buyers = [];
  for (let i = 0; i < 4; i++) buyers.push(await createUser());
  agents = await Promise.all(buyers.map(agentFor));
});

const setMax = (agent: Agent, id: number, maxAmount: number) => agent.put(`/api/products/${id}/max-bid`).send({ maxAmount });
const newAuction = (endsInSec = 600) => createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec });

async function history(id: number) {
  const { rows } = await pool.query<{ bidder_id: number; amount: number; is_auto: boolean }>(
    'select bidder_id, amount, is_auto from bids where auction_id = $1 order by amount',
    [id],
  );
  return rows;
}

describe('proxy bidding (a maximum the system bids up to)', () => {
  it('opens at the starting price, answers each manual bid with the minimum, and stops at the maximum', async () => {
    const id = await newAuction();
    const [a, b] = buyers;
    const set = await setMax(agents[0], id, 2000);
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ maxBid: 2000, auction: { currentAmount: 1000, leaderIsYou: true } });

    let res = await placeBid(agents[1], id, 1100);
    expect(res.status).toBe(201);
    expect(res.body.auction).toMatchObject({ currentAmount: 1200, leaderIsYou: false });
    res = await placeBid(agents[1], id, 1500);
    expect(res.body.auction.currentAmount).toBe(1600);
    // at the maximum the system can't answer (2100 > 2000), so the manual bid leads
    res = await placeBid(agents[1], id, 2000);
    expect(res.body.auction).toMatchObject({ currentAmount: 2000, leaderIsYou: true });

    expect(await history(id)).toEqual([
      { bidder_id: a.id, amount: 1000, is_auto: true },
      { bidder_id: b.id, amount: 1100, is_auto: false },
      { bidder_id: a.id, amount: 1200, is_auto: true },
      { bidder_id: b.id, amount: 1500, is_auto: false },
      { bidder_id: a.id, amount: 1600, is_auto: true },
      { bidder_id: b.id, amount: 2000, is_auto: false },
    ]);
    expect((await auctionRow(id)).bid_count).toBe(6);
    // the public history marks the automatic bids
    const list = await agents[2].get(`/api/products/${id}/bids`);
    expect(list.body.map((x: { auto: boolean }) => x.auto)).toEqual([false, true, false, true, false, true]);
  });

  it('two maximums climb one increment at a time; only the last two steps are written', async () => {
    const id = await newAuction();
    await setMax(agents[0], id, 1500); // bids 1000
    // b 1100, a 1200, b 1300, a 1400, b 1500; a can't go to 1600
    const set = await setMax(agents[1], id, 3000);
    expect(set.body.auction).toMatchObject({ currentAmount: 1500, leaderIsYou: true });
    expect(set.body.placed.map((p: { amount: number; isYou: boolean; auto: boolean }) => [p.amount, p.isYou, p.auto])).toEqual([
      [1400, false, true],
      [1500, true, true],
    ]);
    // a manual bid above a's maximum is answered by b's
    const res = await placeBid(agents[2], id, 2000);
    expect(res.body.auction).toMatchObject({ currentAmount: 2100, leaderIsYou: false });
    const row = await auctionRow(id);
    expect(row.current_bidder_id).toBe(buyers[1].id);
    expect(row.bid_count).toBe(5);
  });

  it('refuses a maximum below the next minimum, or not above your own leading bid; never for the seller or a closed auction', async () => {
    const id = await newAuction();
    await placeBid(agents[0], id, 1000);
    const low = await setMax(agents[1], id, 1050);
    expect(low.status).toBe(400);
    expect(low.body).toMatchObject({ code: 'BID_TOO_LOW', nextMinimum: 1100 });
    expect((await setMax(agents[0], id, 1000)).status).toBe(400); // the leader, not above their own bid
    expect((await setMax(agents[0], id, 1050)).status).toBe(200); // the leader may keep a margin under one increment
    expect((await setMax(sellerAgent, id, 5000)).status).toBe(403);
    await setEndIn(id, -1);
    expect((await setMax(agents[1], id, 5000)).body.code).toBe('AUCTION_CLOSED');
  });

  it('cancelling stops the automatic bids; bids already placed stay', async () => {
    const id = await newAuction();
    await setMax(agents[0], id, 2000);
    expect((await agents[0].get(`/api/products/${id}/max-bid`)).body).toEqual({ maxBid: 2000 });
    expect((await agents[0].delete(`/api/products/${id}/max-bid`)).body).toEqual({ maxBid: null });
    expect((await agents[0].get(`/api/products/${id}/max-bid`)).body).toEqual({ maxBid: null });
    const res = await placeBid(agents[1], id, 1100);
    expect(res.body.auction).toMatchObject({ currentAmount: 1100, leaderIsYou: true });
    expect((await history(id)).map((b) => b.amount)).toEqual([1000, 1100]);
  });

  it('a bid in the last 2 minutes and its automatic answer extend the end once, not twice', async () => {
    const id = await newAuction();
    await setMax(agents[0], id, 3000);
    await setEndIn(id, 60);
    const before = (await auctionRow(id)).end_at.getTime();
    const res = await placeBid(agents[1], id, 1100); // answered at 1200 in the same transaction
    expect(res.body.auction.currentAmount).toBe(1200);
    expect((await auctionRow(id)).end_at.getTime() - before).toBe(120_000);
  });

  it('maximums and manual bids racing in parallel: the history is always a valid climb (10 rounds)', async () => {
    for (let round = 0; round < 10; round++) {
      const id = await newAuction();
      const maxA = 1000 + 100 * Math.floor(Math.random() * 30);
      const maxB = 1000 + 100 * Math.floor(Math.random() * 30) + 50;
      const manual = [2, 3].flatMap((i) => [1, 2].map(() => ({ i, amount: 1000 + 100 * Math.floor(Math.random() * 25) })));
      await Promise.all([
        setMax(agents[0], id, maxA),
        setMax(agents[1], id, maxB),
        ...manual.map((m) => placeBid(agents[m.i], id, m.amount)),
      ]);

      const { rows: bids } = await pool.query<{ bidder_id: number; amount: number }>(
        'select bidder_id, amount from bids where auction_id = $1 order by id',
        [id],
      );
      // every bid at least the previous one plus the increment
      bids.forEach((b, k) => k > 0 && expect(b.amount).toBeGreaterThanOrEqual(bids[k - 1].amount + 100));
      const row = await auctionRow(id);
      const top = bids[bids.length - 1];
      expect(row.current_amount).toBe(top.amount);
      expect(row.current_bidder_id).toBe(top.bidder_id);
      expect(row.bid_count).toBe(bids.length);
      // nobody with a maximum is left behind while their maximum could still beat the current bid
      for (const [k, max] of [[0, maxA], [1, maxB]] as const) {
        if (row.current_bidder_id !== buyers[k].id) expect(max).toBeLessThan(row.current_amount! + 100);
      }
    }
  });
});
