import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
import supertest from 'supertest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { dropAll, migrate } from '../src/db/migrate.js';
import { pool } from '../src/db/pool.js';
import type { ChatProvider, EmbeddingProvider } from '../src/services/ai/provider.js';

// ---- safety: these helpers wipe the database, so never let them near a real one ----

const dbName = new URL(config.databaseUrl).pathname.replace(/^\//, '');
if (!config.isTest || !/test/i.test(dbName)) {
  throw new Error(`Refusing to run tests against database "${dbName}". Set TEST_DATABASE_URL to a throwaway *_test database.`);
}

export type Agent = ReturnType<typeof supertest.agent>;

export interface TestUser {
  id: number;
  name: string;
  email: string;
  role: 'buyer' | 'admin';
}

export const PASSWORD = 'test-password-1';
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4); // low cost: logins in tests should be instant

let seq = 0;
const next = () => ++seq;

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---- database ----

let defaults: Promise<{ seller: TestUser; categoryId: number }> | undefined;

/** Drops every table and re-runs the migrations: an empty, freshly migrated database. */
export async function resetDb(): Promise<void> {
  await dropAll();
  await migrate(() => {});
  defaults = undefined;
}

/** The admin who owns the products made by the factories (unless a sellerId is given), and a category. */
function getDefaults() {
  defaults ??= (async () => ({
    seller: await createUser({ role: 'admin', name: 'Shop Admin' }),
    categoryId: (await createCategory()).id,
  }))();
  return defaults;
}

export async function defaultSeller(): Promise<TestUser> {
  return (await getDefaults()).seller;
}

export async function createUser(opts: { role?: 'buyer' | 'admin'; name?: string } = {}): Promise<TestUser> {
  const n = next();
  const role = opts.role ?? 'buyer';
  const { rows } = await pool.query<TestUser>(
    `insert into users (name, email, password_hash, role) values ($1, $2, $3, $4)
     returning id, name, email, role`,
    [opts.name ?? `${role === 'admin' ? 'Admin' : 'Buyer'} Number${n}`, `${role}${n}@test.local`, PASSWORD_HASH, role],
  );
  return rows[0];
}

export async function createCategory(opts: { slug?: string; name?: string } = {}) {
  const n = next();
  const { rows } = await pool.query<{ id: number; slug: string; name: string }>(
    'insert into categories (slug, name) values ($1, $2) returning id, slug, name',
    [opts.slug ?? `category-${n}`, opts.name ?? `Category ${n}`],
  );
  return rows[0];
}

interface ProductOpts {
  title?: string;
  description?: string;
  tags?: string[];
  sellerId?: number;
  categoryId?: number;
}

export async function createFixed(opts: ProductOpts & { price: number; stock: number }): Promise<number> {
  const d = await getDefaults();
  const { rows } = await pool.query<{ id: number }>(
    `insert into products (seller_id, category_id, title, description, tags, listing_type, price, stock)
     values ($1, $2, $3, $4, $5, 'fixed', $6, $7) returning id`,
    [
      opts.sellerId ?? d.seller.id,
      opts.categoryId ?? d.categoryId,
      opts.title ?? `Fixed item ${next()}`,
      opts.description ?? '',
      opts.tags ?? [],
      opts.price,
      opts.stock,
    ],
  );
  return rows[0].id;
}

/** An auction; start and end are relative to the database clock (start defaults to a minute ago). */
export async function createAuction(
  opts: ProductOpts & {
    startingPrice: number;
    minIncrement: number;
    reservePrice?: number | null;
    buyNowPrice?: number | null;
    startsInSec?: number;
    endsInSec: number;
  },
): Promise<number> {
  const d = await getDefaults();
  const { rows } = await pool.query<{ id: number }>(
    `insert into products (seller_id, category_id, title, description, tags, listing_type, price, stock)
     values ($1, $2, $3, $4, $5, 'auction', null, 1) returning id`,
    [
      opts.sellerId ?? d.seller.id,
      opts.categoryId ?? d.categoryId,
      opts.title ?? `Auction item ${next()}`,
      opts.description ?? '',
      opts.tags ?? [],
    ],
  );
  const id = rows[0].id;
  await pool.query(
    `insert into auctions (product_id, starting_price, reserve_price, min_increment, buy_now_price, start_at, end_at)
     select $1, $2, $3, $4, $5, t + make_interval(secs => $6), t + make_interval(secs => $7)
       from (select clock_timestamp() as t) now_`,
    [
      id,
      opts.startingPrice,
      opts.reservePrice ?? null,
      opts.minIncrement,
      opts.buyNowPrice ?? null,
      opts.startsInSec ?? -600,
      opts.endsInSec,
    ],
  );
  return id;
}

/** Moves an auction's end to `seconds` from now on the database clock (time is never faked). */
export async function setEndIn(productId: number, seconds: number): Promise<void> {
  await pool.query('update auctions set end_at = clock_timestamp() + make_interval(secs => $2) where product_id = $1', [
    productId,
    seconds,
  ]);
}

/** Milliseconds until the auction ends, measured on the database clock. */
export async function msUntilEnd(productId: number): Promise<number> {
  const { rows } = await pool.query<{ ms: number }>(
    'select (extract(epoch from (end_at - clock_timestamp())) * 1000)::float8 as ms from auctions where product_id = $1',
    [productId],
  );
  return rows[0].ms;
}

export interface AuctionRow {
  product_id: number;
  starting_price: number;
  reserve_price: number | null;
  min_increment: number;
  buy_now_price: number | null;
  start_at: Date;
  end_at: Date;
  current_amount: number | null;
  current_bidder_id: number | null;
  bid_count: number;
  status: 'open' | 'sold' | 'unsold' | 'bought_now';
  winner_id: number | null;
  closed_at: Date | null;
}

export async function auctionRow(productId: number): Promise<AuctionRow> {
  const { rows } = await pool.query<AuctionRow>('select * from auctions where product_id = $1', [productId]);
  return rows[0];
}

export async function bidRows(productId: number) {
  const { rows } = await pool.query<{ id: number; bidder_id: number; amount: number; created_at: Date }>(
    'select id, bidder_id, amount, created_at from bids where auction_id = $1 order by id',
    [productId],
  );
  return rows;
}

/** Every order line for a product, with its order. */
export async function orderLines(productId: number) {
  const { rows } = await pool.query<{
    order_id: number;
    user_id: number;
    status: string;
    total: number;
    idempotency_key: string | null;
    source: string;
    qty: number;
    unit_price: number;
  }>(
    `select o.id as order_id, o.user_id, o.status, o.total, o.idempotency_key, oi.source, oi.qty, oi.unit_price
       from order_items oi join orders o on o.id = oi.order_id
      where oi.product_id = $1 order by o.id`,
    [productId],
  );
  return rows;
}

export async function stockOf(productId: number): Promise<number> {
  const { rows } = await pool.query<{ stock: number }>('select stock from products where id = $1', [productId]);
  return rows[0].stock;
}

export async function setEmbedding(productId: number, vector: number[], model: string): Promise<void> {
  await pool.query('update products set embedding = $2::vector, embedding_model = $3 where id = $1', [
    productId,
    `[${vector.join(',')}]`,
    model,
  ]);
}

// ---- HTTP ----

let serverP: Promise<http.Server> | undefined;

/** One listening app per test file; supertest agents and raw SSE connections all talk to it. */
export function getServer(): Promise<http.Server> {
  serverP ??= new Promise((resolve, reject) => {
    const server = http.createServer(createApp());
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
  return serverP;
}

export async function serverPort(): Promise<number> {
  return ((await getServer()).address() as AddressInfo).port;
}

export async function closeServer(): Promise<void> {
  if (!serverP) return;
  const server = await serverP;
  serverP = undefined;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/** A logged-out client. */
export async function anon() {
  return supertest(await getServer());
}

/** A supertest agent logged in as `user` (through POST /api/auth/login, so it carries the real cookie). */
export async function agentFor(user: TestUser): Promise<Agent> {
  const agent = supertest.agent(await getServer());
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed for ${user.email}: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

/** The `sid=...` cookie for `user`, for raw HTTP clients (SSE). */
export async function sessionCookie(user: TestUser): Promise<string> {
  const res = await (await anon()).post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const sid = cookies.find((c) => c.startsWith('sid='));
  if (res.status !== 200 || !sid) throw new Error(`login failed for ${user.email}: ${res.status}`);
  return sid.split(';')[0];
}

export const placeBid = (agent: Agent, productId: number, amount: number) =>
  agent.post(`/api/products/${productId}/bids`).send({ amount });

export const buyNow = (agent: Agent, productId: number) => agent.post(`/api/products/${productId}/buy-now`).send();

// ---- Server-Sent Events client ----

export interface SseEvent {
  id?: string;
  event: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

export interface SseStream {
  events: SseEvent[];
  waitFor(match: (e: SseEvent) => boolean, timeoutMs?: number): Promise<SseEvent>;
  close(): void;
}

function parseSseBlock(block: string): SseEvent | undefined {
  let id: string | undefined;
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const i = line.indexOf(':');
    const field = i < 0 ? line : line.slice(0, i);
    const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
    if (field === 'id') id = value;
    else if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  if (!data.length) return undefined; // comments (": ping") and bare retry lines
  return { id, event, data: JSON.parse(data.join('\n')) };
}

/** Opens GET /api/events with a raw http.get (optionally as a user, optionally resuming after `lastEventId`). */
export async function openStream(opts: { cookie?: string; lastEventId?: string } = {}): Promise<SseStream> {
  const port = await serverPort();
  const events: SseEvent[] = [];
  const bus = new EventEmitter();
  const headers: Record<string, string> = { accept: 'text/event-stream' };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.lastEventId) headers['last-event-id'] = opts.lastEventId;

  const req = http.get({ host: '127.0.0.1', port, path: '/api/events', headers });
  await new Promise<void>((resolve, reject) => {
    req.once('error', reject);
    req.once('response', (res) => {
      if (res.statusCode !== 200) return reject(new Error(`SSE status ${res.statusCode}`));
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (chunk: string) => {
        buf += chunk;
        for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
          const ev = parseSseBlock(buf.slice(0, i));
          buf = buf.slice(i + 2);
          if (ev) {
            events.push(ev);
            bus.emit('event', ev);
          }
        }
      });
      res.on('error', () => {});
      resolve();
    });
  });
  req.on('error', () => {}); // destroyed on close

  return {
    events,
    waitFor(match, timeoutMs = 2000) {
      const seen = events.find(match);
      if (seen) return Promise.resolve(seen);
      return new Promise((resolve, reject) => {
        const onEvent = (e: SseEvent) => {
          if (!match(e)) return;
          cleanup();
          resolve(e);
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error(`no matching SSE event within ${timeoutMs} ms (got: ${events.map((e) => e.event).join(', ')})`));
        }, timeoutMs);
        const cleanup = () => {
          clearTimeout(timer);
          bus.off('event', onEvent);
        };
        bus.on('event', onEvent);
      });
    },
    close() {
      req.destroy();
    },
  };
}

// ---- AI providers that never touch the network or a model file ----

export const offlineChat: ChatProvider = {
  name: 'offline',
  model: 'offline-chat',
  completeJson: async () => {
    throw new Error('no chat model in tests');
  },
  health: async () => false,
};

export const offlineEmbedder: EmbeddingProvider = {
  name: 'offline',
  model: 'offline-embeddings',
  embed: async () => {
    throw new Error('no embedding model in tests');
  },
  health: async () => false,
};
