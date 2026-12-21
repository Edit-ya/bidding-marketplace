import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import {
  type Agent,
  agentFor,
  createAuction,
  createFixed,
  createUser,
  orderLines,
  resetDb,
  stockOf,
  type TestUser,
} from './helpers.js';

let buyers: TestUser[];
let agents: Agent[];

beforeAll(async () => {
  await resetDb();
  buyers = [];
  for (let i = 0; i < 5; i++) buyers.push(await createUser());
  agents = await Promise.all(buyers.map(agentFor));
});

const addToCart = (agent: Agent, productId: number, qty: number) => agent.post('/api/cart').send({ productId, qty });
const checkout = (agent: Agent, key: string) => agent.post('/api/checkout').set('Idempotency-Key', key).send();

async function cartOf(userId: number) {
  const { rows } = await pool.query<{ product_id: number; qty: number }>(
    'select product_id, qty from cart_items where user_id = $1 order by product_id',
    [userId],
  );
  return rows;
}

async function ordersWithKey(userId: number, key: string) {
  const { rows } = await pool.query<{ id: number }>('select id from orders where user_id = $1 and idempotency_key = $2', [
    userId,
    key,
  ]);
  return rows;
}

describe('checkout under contention', () => {
  it('stock 1, five buyers checking out at once: exactly one order, four OUT_OF_STOCK, carts kept (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      const id = await createFixed({ price: 2500, stock: 1, title: `Last unit ${round}` });
      for (const a of agents) expect((await addToCart(a, id, 1)).status).toBe(200);

      const keys = agents.map(() => randomUUID());
      const responses = await Promise.all(agents.map((a, i) => checkout(a, keys[i])));

      const won = responses.flatMap((r, i) => (r.status === 201 ? [i] : []));
      expect(won, `round ${round}`).toHaveLength(1);
      const w = won[0];
      expect(responses[w].body.order).toMatchObject({ status: 'pending_payment', total: 2500, items: [{ productId: id, qty: 1 }] });
      for (const [i, r] of responses.entries()) {
        if (i === w) continue;
        expect(r.status).toBe(409);
        expect(r.body).toMatchObject({ code: 'OUT_OF_STOCK', productId: id, available: 0 });
        // the losing checkout left nothing behind: no order, cart intact
        expect(await ordersWithKey(buyers[i].id, keys[i])).toHaveLength(0);
        expect(await cartOf(buyers[i].id)).toEqual([{ product_id: id, qty: 1 }]);
      }

      expect(await stockOf(id)).toBe(0);
      const lines = await orderLines(id);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ user_id: buyers[w].id, source: 'cart', qty: 1, unit_price: 2500 });
      expect(await cartOf(buyers[w].id)).toEqual([]);

      await pool.query('delete from cart_items'); // next round starts with empty carts
    }
  });

  it('stock 3, five buyers at once: exactly three orders and stock 0 (3 rounds)', async () => {
    for (let round = 0; round < 3; round++) {
      const id = await createFixed({ price: 700, stock: 3 });
      for (const a of agents) expect((await addToCart(a, id, 1)).status).toBe(200);
      const responses = await Promise.all(agents.map((a) => checkout(a, randomUUID())));
      expect(responses.filter((r) => r.status === 201)).toHaveLength(3);
      expect(responses.filter((r) => r.status === 409 && r.body.code === 'OUT_OF_STOCK')).toHaveLength(2);
      expect(await stockOf(id)).toBe(0);
      expect(await orderLines(id)).toHaveLength(3);
      await pool.query('delete from cart_items');
    }
  });

  it('the same Idempotency-Key twice in parallel, then again: one order, same id, stock taken once (5 rounds)', async () => {
    const agent = agents[0];
    for (let round = 0; round < 5; round++) {
      const id = await createFixed({ price: 1200, stock: 5 });
      expect((await addToCart(agent, id, 2)).status).toBe(200);
      const key = randomUUID();

      const parallel = await Promise.all([checkout(agent, key), checkout(agent, key)]);
      const again = await checkout(agent, key);
      const all = [...parallel, again];
      for (const r of all) expect([200, 201], `round ${round}: ${r.status} ${JSON.stringify(r.body)}`).toContain(r.status);
      expect(all.filter((r) => r.status === 201)).toHaveLength(1); // the replays answer 200
      const orderId = all[0].body.order.id;
      for (const r of all) {
        expect(r.body.order.id).toBe(orderId);
        expect(r.body.order).toMatchObject({ total: 2400, items: [{ productId: id, qty: 2, unitPrice: 1200 }] });
      }

      expect(await ordersWithKey(buyers[0].id, key)).toEqual([{ id: orderId }]);
      expect(await orderLines(id)).toHaveLength(1);
      expect(await stockOf(id)).toBe(3);
      expect(await cartOf(buyers[0].id)).toEqual([]);
    }
  });

  it('needs an Idempotency-Key and a non-empty cart', async () => {
    let res = await agents[1].post('/api/checkout').send();
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    res = await checkout(agents[1], randomUUID());
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CART_EMPTY');
  });
});

describe('cart and payment', () => {
  it('refuses more than the stock with OUT_OF_STOCK and the available count', async () => {
    const id = await createFixed({ price: 999, stock: 2 });
    let res = await addToCart(agents[2], id, 3);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'OUT_OF_STOCK', productId: id, available: 2 });
    expect(await cartOf(buyers[2].id)).toEqual([]);

    expect((await addToCart(agents[2], id, 2)).status).toBe(200);
    res = await addToCart(agents[2], id, 1); // 2 already in the cart
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'OUT_OF_STOCK', available: 2 });
    expect(await cartOf(buyers[2].id)).toEqual([{ product_id: id, qty: 2 }]);

    res = await agents[2].put(`/api/cart/${id}`).send({ qty: 5 });
    expect(res.status).toBe(409);
    expect(await cartOf(buyers[2].id)).toEqual([{ product_id: id, qty: 2 }]);
    await pool.query('delete from cart_items');
  });

  it('refuses auction items in the cart', async () => {
    const id = await createAuction({ startingPrice: 1000, minIncrement: 100, endsInSec: 3600 });
    const res = await addToCart(agents[3], id, 1);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('NOT_FIXED_PRICE');
    expect(await cartOf(buyers[3].id)).toEqual([]);
  });

  it('pays an order with any 16-digit card; a bad card is refused and the order stays unpaid', async () => {
    const id = await createFixed({ price: 450, stock: 4 });
    expect((await addToCart(agents[4], id, 2)).status).toBe(200);
    const created = await checkout(agents[4], randomUUID());
    expect(created.status).toBe(201);
    const orderId: number = created.body.order.id;
    const card = { name: 'Test Buyer', expiry: '12/30', cvc: '123' };

    let res = await agents[4].post(`/api/orders/${orderId}/pay`).send({ ...card, cardNumber: '4242 4242 4242' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CARD_INVALID');
    res = await agents[4].post(`/api/orders/${orderId}/pay`).send({ ...card, cardNumber: '4242-4242-4242-4242x' });
    expect(res.status).toBe(400);
    let { rows } = await pool.query('select status, paid_at from orders where id = $1', [orderId]);
    expect(rows[0]).toMatchObject({ status: 'pending_payment', paid_at: null });

    // someone else's order is not theirs to pay
    res = await agents[0].post(`/api/orders/${orderId}/pay`).send({ ...card, cardNumber: '4242424242424242' });
    expect(res.status).toBe(404);

    res = await agents[4].post(`/api/orders/${orderId}/pay`).send({ ...card, cardNumber: '4242 4242 4242 4242' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: orderId, status: 'paid', total: 900 });
    expect(res.body.paidAt).toEqual(expect.any(String));
    ({ rows } = await pool.query('select status, paid_at from orders where id = $1', [orderId]));
    expect(rows[0].status).toBe('paid');
    expect(rows[0].paid_at).toBeInstanceOf(Date);
  });
});
