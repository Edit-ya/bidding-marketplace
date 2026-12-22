import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pool } from '../src/db/pool.js';
import { closeDueAuctions } from '../src/services/bidding.service.js';
import { emit, liveHub } from '../src/services/events.service.js';
import {
  type Agent,
  agentFor,
  auctionRow,
  bidRows,
  createAuction,
  createUser,
  getServer,
  openStream,
  placeBid,
  resetDb,
  setEndIn,
  sleep,
  type SseEvent,
  type SseStream,
  sessionCookie,
  type TestUser,
} from './helpers.js';

let anita: TestUser; // buyer A: watches
let rohan: TestUser; // buyer B: bids
let vikram: TestUser; // buyer C: bids while A is disconnected
let cookieA: string;
let cookieB: string;
let agentB: Agent;
let agentC: Agent;
const streams: SseStream[] = [];

beforeAll(async () => {
  await resetDb();
  await liveHub.start();
  await getServer();
  anita = await createUser({ name: 'Anita Desai' });
  rohan = await createUser({ name: 'Rohan Mehta' });
  vikram = await createUser({ name: 'Vikram Rao' });
  [cookieA, cookieB] = await Promise.all([sessionCookie(anita), sessionCookie(rohan)]);
  [agentB, agentC] = await Promise.all([agentFor(rohan), agentFor(vikram)]);
});

afterAll(async () => {
  for (const s of streams) s.close();
  await liveHub.stop(); // the server and the pool are closed by test/setup.ts
});

/** Opens a stream and waits for `hello`: from then on the hub has this client and will deliver to it. */
async function connect(opts: { cookie?: string; lastEventId?: string } = {}) {
  const s = await openStream(opts);
  streams.push(s);
  await s.waitFor((e) => e.event === 'hello');
  return s;
}

const bidOn = (productId: number, amount?: number) => (e: SseEvent) =>
  e.event === 'bid' && e.data.productId === productId && (amount == null || e.data.amount === amount);

async function eventCount(productId: number) {
  const { rows } = await pool.query<{ n: number }>('select count(*)::int as n from events where product_id = $1', [productId]);
  return rows[0].n;
}

describe('live bid events (SSE)', () => {
  it('delivers a bid to every open stream within 2 s, masked, with isYou per viewer; Last-Event-ID replays what was missed', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
    const streamA = await connect({ cookie: cookieA });
    const streamB = await connect({ cookie: cookieB });
    const streamAnon = await connect();

    const t0 = Date.now();
    expect((await placeBid(agentB, id, 1000)).status).toBe(201);
    const seenByA = await streamA.waitFor(bidOn(id, 1000), 2000);
    expect(Date.now() - t0).toBeLessThan(2000);

    expect(seenByA.id).toMatch(/^\d+$/);
    expect(seenByA.data).toMatchObject({
      productId: id,
      amount: 1000,
      bidCount: 1,
      bidder: 'R***a',
      isYou: false,
      previousLeaderWasYou: false,
      extended: false,
      nextMinimum: 1100,
      reserveMet: true,
    });
    const seenByB = await streamB.waitFor(bidOn(id, 1000), 2000);
    expect(seenByB.id).toBe(seenByA.id);
    expect(seenByB.data).toMatchObject({ bidder: 'R***a', isYou: true });
    const seenByAnon = await streamAnon.waitFor(bidOn(id, 1000), 2000);
    expect(seenByAnon.data.isYou).toBe(false);

    for (const e of [seenByA, seenByB, seenByAnon]) {
      const raw = JSON.stringify(e.data);
      for (const secret of ['Rohan', 'Mehta', rohan.email, '@']) expect(raw).not.toContain(secret);
      expect(e.data).not.toHaveProperty('bidderId');
      expect(e.data).not.toHaveProperty('bidderName');
      expect(e.data).not.toHaveProperty('previousLeaderId');
    }

    // A drops off; C outbids B while A is away
    streamA.close();
    expect((await placeBid(agentC, id, 1200)).status).toBe(201);
    const live = await streamB.waitFor(bidOn(id, 1200), 2000); // committed and broadcast
    expect(live.data).toMatchObject({ bidder: 'V***o', isYou: false, previousLeaderWasYou: true });

    // A reconnects with the last id it saw: the missed bid is replayed, once. The one it had may come
    // again (the replay starts a little early, for out-of-order commits); the browser ignores repeats.
    const resumed = await connect({ cookie: cookieA, lastEventId: seenByA.id });
    const missed = await resumed.waitFor(bidOn(id, 1200), 2000);
    expect(missed.id).toBe(live.id);
    expect(missed.data).toMatchObject({ amount: 1200, bidCount: 2, bidder: 'V***o', isYou: false, previousLeaderWasYou: false });
    await sleep(300);
    expect(resumed.events.filter(bidOn(id, 1200))).toHaveLength(1);
  });

  it('pushes a closed event with winnerIsYou only for the winner', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
    const streamA = await connect({ cookie: cookieA });
    const streamB = await connect({ cookie: cookieB });
    expect((await placeBid(agentB, id, 1500)).status).toBe(201);
    await setEndIn(id, -1);
    await closeDueAuctions();

    const isClosed = (e: SseEvent) => e.event === 'closed' && e.data.productId === id;
    expect((await streamA.waitFor(isClosed, 2000)).data).toMatchObject({ status: 'sold', amount: 1500, winnerIsYou: false });
    expect((await streamB.waitFor(isClosed, 2000)).data).toMatchObject({ status: 'sold', amount: 1500, winnerIsYou: true });
    expect((await streamA.waitFor(isClosed)).data).not.toHaveProperty('winnerId');
  });

  it('a rejected bid produces no event, even when it fails after the event row was written', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
    const stream = await connect({ cookie: cookieA });
    const before = await eventCount(id);

    // refused by the rules
    const low = await placeBid(agentB, id, 500);
    expect(low.status).toBe(400);
    expect(low.body.code).toBe('BID_TOO_LOW');

    // accepted by the rules, but the transaction fails at COMMIT, after emit() wrote the outbox row
    await pool.query(`create function fail_at_commit() returns trigger language plpgsql as $$
                        begin raise exception 'simulated failure at commit'; end $$`);
    await pool.query(`create constraint trigger fail_at_commit after insert on events
                        deferrable initially deferred for each row
                        when (new.product_id = ${Number(id)}) execute function fail_at_commit()`);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    let status: number | undefined;
    try {
      status = (await placeBid(agentB, id, 1000)).status;
    } finally {
      quiet.mockRestore();
      await pool.query('drop trigger fail_at_commit on events');
      await pool.query('drop function fail_at_commit()');
    }
    expect(status).toBe(500);

    // nothing of either attempt survived, and nothing was pushed
    expect(await eventCount(id)).toBe(before);
    expect(await bidRows(id)).toHaveLength(0);
    expect(await auctionRow(id)).toMatchObject({ current_amount: null, bid_count: 0 });
    await sleep(500);
    expect(stream.events.filter(bidOn(id))).toHaveLength(0);

    // the stream itself was healthy all along: the next good bid shows up
    expect((await placeBid(agentB, id, 1000)).status).toBe(201);
    await stream.waitFor(bidOn(id, 1000), 2000);
    expect(stream.events.filter(bidOn(id))).toHaveLength(1);
    expect(await eventCount(id)).toBe(before + 1);
  });

  it('delivers an event that commits after a later one (ids are taken at insert, sent at commit)', async () => {
    const early = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
    const late = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
    const productEvent = (id: number) => (e: SseEvent) => e.event === 'product' && e.data.productId === id;
    const stream = await connect();
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      await a.query('begin');
      await emit(a, 'product', { productId: early }); // takes the lower id
      await b.query('begin');
      await emit(b, 'product', { productId: late });
      await b.query('commit'); // the higher id goes out first
      const second = await stream.waitFor(productEvent(late), 2000);
      await a.query('commit');
      await stream.waitFor(productEvent(early), 2000); // used to be dropped: "id below the last one sent"

      // a browser that reconnects from the higher id still gets the lower one
      const again = await connect({ lastEventId: second.id });
      await again.waitFor(productEvent(early), 2000);
    } finally {
      a.release();
      b.release();
    }
  });

  it('reconnects its database listener after it drops; browsers that reconnect get what they missed', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
    const listeners = async () =>
      (
        await pool.query<{ n: number }>(
          `select count(*)::int as n from pg_stat_activity
            where datname = current_database() and query = 'listen marketplace_events'`,
        )
      ).rows[0].n;
    expect(await listeners()).toBe(1);
    const { rows } = await pool.query<{ last: string }>('select coalesce(max(id), 0)::text as last from events');

    await pool.query(`select pg_terminate_backend(pid) from pg_stat_activity
                       where datname = current_database() and query = 'listen marketplace_events'`);
    await emit(pool, 'product', { productId: id }); // may land while the hub is reconnecting

    // back with exactly one listener (pg reports a loss as both 'error' and 'end'; it used to reconnect twice)
    await vi.waitFor(async () => expect(await listeners()).toBe(1), { timeout: 8000, interval: 200 });
    await sleep(500);
    expect(await listeners()).toBe(1);

    const again = await connect({ lastEventId: rows[0].last });
    await again.waitFor((e) => e.event === 'product' && e.data.productId === id, 3000); // replayed
    await emit(pool, 'product', { productId: id }); // and live delivery works again
    await vi.waitFor(() => expect(again.events.filter((e) => e.event === 'product' && e.data.productId === id)).toHaveLength(2), {
      timeout: 3000,
    });
  });
});
