import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import { type Agent, agentFor, anon, auctionRow, bidRows, createCategory, createUser, placeBid, resetDb } from './helpers.js';

let adminAgent: Agent;
let buyerAgent: Agent;
let categoryId: number;

beforeAll(async () => {
  await resetDb();
  adminAgent = await agentFor(await createUser({ role: 'admin', name: 'Asha Admin' }));
  buyerAgent = await agentFor(await createUser({ name: 'Bina Buyer' }));
  categoryId = (await createCategory({ slug: 'collectibles', name: 'Collectibles' })).id;
});

const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

type AuctionTerms = {
  startingPrice: number;
  reservePrice?: number | null;
  minIncrement: number;
  buyNowPrice?: number | null;
  startAt: string;
  endAt: string;
};

function auctionInput(terms: Partial<AuctionTerms> = {}, over: Record<string, unknown> = {}) {
  return {
    title: 'Antique brass compass',
    description: 'A working 1920s ship compass.',
    categoryId,
    listingType: 'auction',
    stock: 1,
    images: [],
    specs: { Material: 'Brass' },
    tags: ['brass', 'compass'],
    auction: {
      startingPrice: 1000,
      reservePrice: 2000,
      minIncrement: 100,
      buyNowPrice: 5000,
      startAt: minutes(-24 * 60), // far in the past, so a lagging DB clock can't make it "not started"
      endAt: minutes(60), // well clear of the anti-snipe window, so a bid doesn't move it
      ...terms,
    },
    ...over,
  };
}

async function productCount() {
  const { rows } = await pool.query<{ n: number }>('select count(*)::int as n from products');
  return rows[0].n;
}

describe('admin', () => {
  it('is for admins only: 403 for buyers, 401 when logged out', async () => {
    let res = await buyerAgent.post('/api/admin/products').send(auctionInput());
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ADMIN_ONLY');
    res = await buyerAgent.get('/api/admin/stats');
    expect(res.status).toBe(403);
    res = await (await anon()).post('/api/admin/products').send(auctionInput());
    expect(res.status).toBe(401);
    expect(await productCount()).toBe(0);
  });

  it('refuses an auction that ends before it starts, with a field-level detail', async () => {
    const res = await adminAgent.post('/api/admin/products').send(auctionInput({ startAt: minutes(60), endAt: minutes(30) }));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION');
    expect(res.body.details).toHaveProperty(['auction.endAt']);
    expect(await productCount()).toBe(0);
  });

  it('refuses a reserve below the starting price, a Buy-Now not above it and a zero increment', async () => {
    let res = await adminAgent.post('/api/admin/products').send(auctionInput({ reservePrice: 500 }));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION');
    expect(res.body.details).toHaveProperty(['auction.reservePrice']);

    res = await adminAgent.post('/api/admin/products').send(auctionInput({ reservePrice: null, buyNowPrice: 1000 }));
    expect(res.status).toBe(400);
    expect(res.body.details).toHaveProperty(['auction.buyNowPrice']);

    res = await adminAgent.post('/api/admin/products').send(auctionInput({ minIncrement: 0 }));
    expect(res.status).toBe(400);
    expect(res.body.details).toHaveProperty(['auction.minIncrement']);

    expect(await productCount()).toBe(0);
  });

  it('refuses an edit that moves an auction’s end into the past, and keeps the old terms', async () => {
    const created = await adminAgent.post('/api/admin/products').send(auctionInput());
    expect(created.status).toBe(201);
    const id: number = created.body.id;
    const res = await adminAgent
      .put(`/api/admin/products/${id}`)
      .send(auctionInput({ startAt: created.body.auction.startAt, endAt: minutes(-5) }));
    expect(res.status).toBe(400);
    expect(res.body.details).toHaveProperty(['auction.endAt']);
    expect((await auctionRow(id)).end_at.getTime()).toBe(new Date(created.body.auction.endAt).getTime());
  });

  it('locks an auction’s terms once it has bids (409 HAS_BIDS) but still allows editing its title', async () => {
    const created = await adminAgent.post('/api/admin/products').send(auctionInput());
    expect(created.status).toBe(201);
    const id: number = created.body.id;

    // before any bid the terms can still change
    let res = await adminAgent.put(`/api/admin/products/${id}`).send(
      auctionInput({
        startAt: created.body.auction.startAt,
        endAt: created.body.auction.endAt,
        minIncrement: 200,
      }),
    );
    expect(res.status).toBe(200);
    expect((await auctionRow(id)).min_increment).toBe(200);

    expect((await placeBid(buyerAgent, id, 1000)).status).toBe(201);

    // the admin's view of the auction, echoed back unchanged except for what is being edited
    const detail = (await adminAgent.get(`/api/products/${id}`)).body;
    const a = detail.auction;
    const terms: AuctionTerms = {
      startingPrice: a.startingPrice,
      reservePrice: a.reservePrice,
      minIncrement: a.minIncrement,
      buyNowPrice: a.buyNowPrice,
      startAt: a.startAt,
      endAt: a.endAt,
    };
    const before = await auctionRow(id);

    for (const change of [
      { startingPrice: 500 },
      { reservePrice: 4000 },
      { minIncrement: 50 },
      { buyNowPrice: 9000 },
      { endAt: minutes(24 * 60) },
    ]) {
      res = await adminAgent.put(`/api/admin/products/${id}`).send(auctionInput({ ...terms, ...change }));
      expect(res.status, JSON.stringify(change)).toBe(409);
      expect(res.body.code).toBe('HAS_BIDS');
    }
    res = await adminAgent.put(`/api/admin/products/${id}`).send(auctionInput(terms, { listingType: 'fixed', price: 3000 }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('HAS_BIDS');
    expect(await auctionRow(id)).toEqual(before);

    res = await adminAgent.put(`/api/admin/products/${id}`).send(auctionInput(terms, { title: 'Antique brass ship compass' }));
    expect(res.status).toBe(200);
    expect(res.body.title).toBe('Antique brass ship compass');
    const { rows } = await pool.query<{ title: string }>('select title from products where id = $1', [id]);
    expect(rows[0].title).toBe('Antique brass ship compass');
    // the auction and its bid are untouched
    expect(await auctionRow(id)).toEqual(before);
    expect(await bidRows(id)).toHaveLength(1);
  });
});
