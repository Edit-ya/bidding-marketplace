import type pg from 'pg';
import type { z } from 'zod';
import { pool, type Db } from '../db/pool.js';
import { badRequest, conflict, notFound } from '../middleware/errors.js';
import type { paySchema } from '../schemas/index.js';

export interface NewOrderItem {
  productId: number;
  qty: number;
  unitPrice: number;
  source: 'cart' | 'buy_now' | 'auction_win';
}

/** Inserts an order and its items inside the caller's transaction; returns the order id. */
export async function createOrder(
  c: pg.PoolClient,
  userId: number,
  items: NewOrderItem[],
  idempotencyKey?: string,
): Promise<number> {
  const total = items.reduce((sum, i) => sum + i.qty * i.unitPrice, 0);
  const { rows } = await c.query<{ id: number }>(
    'insert into orders (user_id, total, idempotency_key) values ($1, $2, $3) returning id',
    [userId, total, idempotencyKey ?? null],
  );
  const orderId = rows[0].id;
  for (const i of items) {
    await c.query(
      'insert into order_items (order_id, product_id, qty, unit_price, source) values ($1, $2, $3, $4, $5)',
      [orderId, i.productId, i.qty, i.unitPrice, i.source],
    );
  }
  return orderId;
}

interface OrderRow {
  id: number;
  status: 'pending_payment' | 'paid';
  total: number;
  created_at: Date;
  paid_at: Date | null;
  items: { productId: number; title: string; image: string; qty: number; unitPrice: number; source: string }[];
}

const ORDER_SELECT = `
  select o.id, o.status, o.total, o.created_at, o.paid_at,
         coalesce(json_agg(json_build_object(
           'productId', oi.product_id, 'title', p.title, 'image', coalesce(p.images[1], '/images/placeholder.svg'),
           'qty', oi.qty, 'unitPrice', oi.unit_price, 'source', oi.source) order by oi.id)
           filter (where oi.id is not null), '[]') as items
    from orders o
    left join order_items oi on oi.order_id = o.id
    left join products p on p.id = oi.product_id`;

function toOrder(r: OrderRow) {
  return {
    id: r.id,
    status: r.status,
    total: r.total,
    createdAt: r.created_at.toISOString(),
    paidAt: r.paid_at?.toISOString() ?? null,
    items: r.items,
  };
}

export async function getOrder(id: number, userId: number, db: Db = pool) {
  const { rows } = await db.query<OrderRow>(`${ORDER_SELECT} where o.id = $1 and o.user_id = $2 group by o.id`, [
    id,
    userId,
  ]);
  if (!rows[0]) throw notFound('Order not found');
  return toOrder(rows[0]);
}

export async function listOrders(userId: number) {
  const { rows } = await pool.query<OrderRow>(
    `${ORDER_SELECT} where o.user_id = $1 group by o.id order by o.created_at desc, o.id desc`,
    [userId],
  );
  return rows.map(toOrder);
}

export type CardInput = z.infer<typeof paySchema>;

/** Mock payment: validates the card's shape, waits about a second, marks the order paid. */
export async function payOrder(id: number, userId: number, card: CardInput, delayMs = 1000) {
  const digits = card.cardNumber.replace(/\s+/g, '');
  if (!/^\d{16}$/.test(digits)) throw badRequest('CARD_INVALID', 'Card number must be 16 digits');
  await new Promise((r) => setTimeout(r, delayMs));
  const { rowCount } = await pool.query(
    `update orders set status = 'paid', paid_at = now() where id = $1 and user_id = $2 and status = 'pending_payment'`,
    [id, userId],
  );
  const order = await getOrder(id, userId); // 404 if it isn't theirs
  if (rowCount === 0 && order.status !== 'paid') throw conflict('ORDER_NOT_PAYABLE', 'This order cannot be paid');
  return order;
}
