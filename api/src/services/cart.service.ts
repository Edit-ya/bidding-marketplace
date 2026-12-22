import { isPgError, PG, pool, tx, type Db } from '../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../middleware/errors.js';
import { emit } from './events.service.js';
import { createOrder, getOrder } from './orders.service.js';

export async function getCart(userId: number) {
  const { rows } = await pool.query<{
    productId: number;
    title: string;
    image: string;
    unitPrice: number;
    qty: number;
    stock: number;
  }>(
    `select p.id as "productId", p.title, coalesce(p.images[1], '/images/placeholder.svg') as image,
            p.price as "unitPrice", ci.qty, p.stock
       from cart_items ci join products p on p.id = ci.product_id
      where ci.user_id = $1 order by ci.added_at, p.id`,
    [userId],
  );
  return { items: rows, subtotal: rows.reduce((s, i) => s + i.qty * i.unitPrice, 0) };
}

async function fixedProduct(productId: number, userId: number) {
  const { rows } = await pool.query<{ listing_type: string; stock: number; title: string; seller_id: number }>(
    'select listing_type, stock, title, seller_id from products where id = $1',
    [productId],
  );
  if (!rows[0]) throw notFound('Product not found');
  if (rows[0].listing_type !== 'fixed') throw badRequest('NOT_FIXED_PRICE', 'Auction items cannot go in the cart');
  if (rows[0].seller_id === userId) throw forbidden('OWN_ITEM', "You can't buy your own listing");
  return rows[0];
}

/** Sets the quantity (0 removes). Stock is checked here for a friendly message, and again at checkout. */
export async function setQty(userId: number, productId: number, qty: number) {
  if (qty <= 0) {
    await pool.query('delete from cart_items where user_id = $1 and product_id = $2', [userId, productId]);
    return getCart(userId);
  }
  const p = await fixedProduct(productId, userId);
  if (qty > p.stock) {
    throw conflict('OUT_OF_STOCK', p.stock === 0 ? `"${p.title}" is out of stock` : `Only ${p.stock} left of "${p.title}"`, {
      productId,
      available: p.stock,
    });
  }
  await pool.query(
    `insert into cart_items (user_id, product_id, qty) values ($1, $2, $3)
     on conflict (user_id, product_id) do update set qty = excluded.qty`,
    [userId, productId, qty],
  );
  return getCart(userId);
}

export async function addToCart(userId: number, productId: number, qty: number) {
  const { rows } = await pool.query<{ qty: number }>(
    'select qty from cart_items where user_id = $1 and product_id = $2',
    [userId, productId],
  );
  return setQty(userId, productId, (rows[0]?.qty ?? 0) + qty);
}

/**
 * Turns the cart into one order. Stock is taken with a conditional UPDATE per item
 * (`stock >= qty`), so two buyers racing for the last unit cannot both succeed; the
 * CHECK (stock >= 0) constraint is the backstop. The idempotency key makes a double
 * click (or a retried request) return the first order instead of creating a second.
 */
export async function checkout(userId: number, idempotencyKey: string | undefined) {
  if (!idempotencyKey || idempotencyKey.length > 100) {
    throw badRequest('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header');
  }
  const existing = await findByKey(userId, idempotencyKey);
  if (existing) return { order: await getOrder(existing, userId), replayed: true };

  try {
    return await tx(async (c) => {
      // Lock the cart rows (in a fixed order, so two checkouts never deadlock each other).
      const { rows: items } = await c.query<{
        product_id: number;
        qty: number;
        price: number | null;
        listing_type: string;
        title: string;
      }>(
        `select ci.product_id, ci.qty, p.price, p.listing_type, p.title
           from cart_items ci join products p on p.id = ci.product_id
          where ci.user_id = $1
          order by ci.product_id
          for update of ci`,
        [userId],
      );
      if (!items.length) {
        // A concurrent request with the same key held these rows, committed its order and emptied
        // the cart while we waited for the lock: answer with that order, not "cart empty".
        const id = await findByKey(userId, idempotencyKey, c); // new statement, new snapshot: sees that commit
        if (id) return { order: await getOrder(id, userId, c), replayed: true };
        throw badRequest('CART_EMPTY', 'Your cart is empty');
      }

      const orderId = await createOrder(
        c,
        userId,
        items.map((i) => ({ productId: i.product_id, qty: i.qty, unitPrice: i.price ?? 0, source: 'cart' as const })),
        idempotencyKey,
      );

      for (const i of items) {
        if (i.listing_type !== 'fixed' || i.price == null) {
          throw badRequest('NOT_FIXED_PRICE', `"${i.title}" can't be bought from the cart`);
        }
        const { rowCount } = await c.query(
          'update products set stock = stock - $2, updated_at = now() where id = $1 and stock >= $2',
          [i.product_id, i.qty],
        );
        if (rowCount === 0) {
          const { rows } = await c.query<{ stock: number }>('select stock from products where id = $1', [i.product_id]);
          const left = rows[0]?.stock ?? 0;
          throw conflict('OUT_OF_STOCK', left === 0 ? `"${i.title}" just sold out` : `Only ${left} left of "${i.title}"`, {
            productId: i.product_id,
            available: left,
          });
        }
        await emit(c, 'product', { productId: i.product_id });
      }
      await c.query('delete from cart_items where user_id = $1', [userId]);
      return { order: await getOrder(orderId, userId, c), replayed: false };
    });
  } catch (err) {
    // A concurrent request with the same key committed first: return its order.
    if (isPgError(err, PG.uniqueViolation)) {
      const id = await findByKey(userId, idempotencyKey);
      if (id) return { order: await getOrder(id, userId), replayed: true };
    }
    throw err;
  }
}

async function findByKey(userId: number, key: string, db: Db = pool): Promise<number | undefined> {
  const { rows } = await db.query<{ id: number }>(
    'select id from orders where user_id = $1 and idempotency_key = $2',
    [userId, key],
  );
  return rows[0]?.id;
}
