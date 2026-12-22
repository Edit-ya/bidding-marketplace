import { pool } from '../../db/pool.js';
import type { AuthUser } from '../../middleware/auth.js';
import { getSummaries, type ProductSummary } from '../products.service.js';
import { getEmbedder } from './index.js';

export const toVectorLiteral = (v: number[]) => `[${v.join(',')}]`;

export function withTimeout<T>(promise: Promise<T>, ms: number, what = 'AI call'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

/** The text a product is embedded from: what a shopper would search for. */
export function productDocument(p: { title: string; category: string; tags: string[]; description: string }): string {
  return `${p.title}. ${p.category}. ${p.tags.join(', ')}. ${p.description.slice(0, 300)}`;
}

/**
 * Embeds every product whose vector is missing or came from a different model.
 * Runs after seeding and after admin edits; if the model is down, rows simply wait for the next run.
 */
export async function backfillEmbeddings(log = console.log): Promise<number> {
  const embedder = getEmbedder();
  let done = 0;
  for (;;) {
    const { rows } = await pool.query<{ id: number; title: string; tags: string[]; description: string; category: string; stamp: string }>(
      // updated_at as text: a JS Date drops its microseconds, and then the update below never matches
      `select p.id, p.title, p.tags, p.description, c.name as category, p.updated_at::text as stamp
         from products p join categories c on c.id = p.category_id
        where p.embedding_model is distinct from $1 or p.embedding is null
        order by p.id limit 16`,
      [embedder.model],
    );
    if (!rows.length) break;
    const vectors = await embedder.embed(rows.map(productDocument), 'document');
    let saved = 0;
    for (let i = 0; i < rows.length; i++) {
      // Only if the row wasn't edited meanwhile: an edit nulls the vector, so the next pass embeds the new text.
      const res = await pool.query(
        'update products set embedding = $2::vector, embedding_model = $3 where id = $1 and updated_at = $4::timestamptz',
        [rows[i].id, toVectorLiteral(vectors[i]), embedder.model, rows[i].stamp],
      );
      saved += res.rowCount ?? 0;
    }
    done += saved;
    if (!saved) break; // every row changed under us: stop rather than spin; the edit itself schedules another run
  }
  if (done) log(`embeddings: embedded ${done} product(s) with ${embedder.model}`);
  return done;
}

let running: Promise<unknown> | undefined;
let again = false;

/** Fire-and-forget backfill; never throws, never runs twice at once. */
export function embedProductsInBackground(): void {
  if (running) {
    again = true;
    return;
  }
  running = backfillEmbeddings()
    .catch((err) => console.warn(`embeddings: backfill skipped (${(err as Error).message})`))
    .finally(() => {
      running = undefined;
      if (again) {
        again = false;
        embedProductsInBackground();
      }
    });
}

export async function embedQuery(text: string, timeoutMs: number): Promise<number[]> {
  const [v] = await withTimeout(getEmbedder().embed([text], 'query'), timeoutMs, 'embedding');
  return v;
}

/**
 * Every product vector plus the fields the filters need, for on-device search in the browser.
 * Small: 36 products x 384 floats.
 */
export async function embeddingIndex() {
  const embedder = getEmbedder();
  const { rows } = await pool.query<{ id: number; v: string; category: string; listing_type: string; price: number }>(
    `select p.id, p.embedding::text as v, c.slug as category, p.listing_type,
            coalesce(p.price, a.current_amount, a.starting_price) as price
       from products p join categories c on c.id = p.category_id left join auctions a on a.product_id = p.id
      where p.embedding_model = $1 order by p.id`,
    [embedder.model],
  );
  const items = rows.map((r) => ({
    id: r.id,
    category: r.category,
    listingType: r.listing_type,
    price: r.price,
    vector: (JSON.parse(r.v) as number[]).map((x) => Math.round(x * 1e5) / 1e5),
  }));
  return { model: embedder.model, provider: embedder.name, dims: items[0]?.vector.length ?? 0, items };
}

/**
 * Nearest neighbours by stored vectors (no model call needed at request time).
 * Falls back to other items in the same category when this product has no vector yet.
 */
export async function similarProducts(
  productId: number,
  viewer?: AuthUser,
): Promise<{ items: ProductSummary[]; mode: 'ai' | 'fallback' }> {
  const model = getEmbedder().model;
  const { rows } = await pool.query<{ id: number }>(
    `select o.id from products p
       join products o on o.id <> p.id and o.embedding_model = $2
      where p.id = $1 and p.embedding_model = $2
      order by o.embedding <=> p.embedding limit 8`,
    [productId, model],
  );
  if (rows.length) return { items: await getSummaries(rows.map((r) => r.id), viewer), mode: 'ai' };

  const { rows: same } = await pool.query<{ id: number }>(
    `select o.id from products p join products o on o.category_id = p.category_id and o.id <> p.id
      where p.id = $1 order by o.created_at desc limit 8`,
    [productId],
  );
  return { items: await getSummaries(same.map((r) => r.id), viewer), mode: 'fallback' };
}
