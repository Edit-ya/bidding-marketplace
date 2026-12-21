import { z } from 'zod';
import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import type { AuthUser } from '../../middleware/auth.js';
import { formatINR } from '../../utils/money.js';
import { getProductRow, getSummaries, type ProductSummary } from '../products.service.js';
import { getChat, getEmbedder } from './index.js';
import { generateValidated } from './provider.js';

export type Guidance =
  | { mode: 'ai'; verdict: 'low' | 'fair' | 'high'; reasoning: string; compared: ProductSummary[] }
  | { mode: 'unavailable'; notice: string };

interface Comparable {
  id: number;
  title: string;
  price: number;
  kind: string;
}

/** Real price points of the most similar items: fixed prices, final prices of sold auctions, live bids. */
async function comparables(productId: number): Promise<Comparable[]> {
  const { rows } = await pool.query<Comparable>(
    `select o.id, o.title,
            coalesce(o.price, a.current_amount, a.starting_price) as price,
            case when o.listing_type = 'fixed' then 'fixed price'
                 when a.status in ('sold', 'bought_now') then 'sold at auction'
                 when a.current_amount is not null then 'current bid'
                 else 'auction starting price' end as kind
       from products p
       join products o on o.id <> p.id and o.embedding_model = p.embedding_model
       left join auctions a on a.product_id = o.id
      where p.id = $1 and p.embedding_model = $2
      order by o.embedding <=> p.embedding
      limit 6`,
    [productId, getEmbedder().model],
  );
  return rows;
}

/**
 * "Is this a fair price?" The model only sees real comparable listings and must cite them by id;
 * an id it invents fails validation, so the explanation can always be checked by the buyer.
 */
export async function priceGuidance(productId: number, viewer?: AuthUser): Promise<Guidance> {
  const unavailable: Guidance = { mode: 'unavailable', notice: 'Price guidance is unavailable right now.' };
  try {
    const row = await getProductRow(productId);
    const comps = await comparables(productId);
    if (comps.length < 2) return { mode: 'unavailable', notice: 'Not enough similar items to compare yet.' };

    const price = row.price ?? row.current_amount ?? row.starting_price ?? 0;
    const priceLabel = row.listing_type === 'fixed' ? 'price' : row.current_amount ? 'current bid' : 'starting price';
    const ids = comps.map((c) => c.id);
    const schema = z.object({
      verdict: z.enum(['low', 'fair', 'high']),
      reasoning: z.string().min(10).max(400),
      comparedIds: z
        .array(z.number().int())
        .min(1)
        .max(4)
        .refine((xs) => xs.every((x) => ids.includes(x)), 'Only use ids from the list'),
    });

    const result = await generateValidated(getChat(), {
      system:
        'You judge whether a marketplace price is low, fair or high compared with similar listings. ' +
        'Use only the listings given. Reasoning: at most 2 short sentences that mention the compared prices. ' +
        'comparedIds: the ids of the 1-4 listings you relied on.',
      user:
        `Item: "${row.title}" (${row.category_name}), ${priceLabel} ${formatINR(price)}.\n` +
        `Similar listings:\n${comps.map((c) => `- id ${c.id}: "${c.title}", ${c.kind} ${formatINR(c.price)}`).join('\n')}`,
      jsonSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          verdict: { type: 'string', enum: ['low', 'fair', 'high'] },
          reasoning: { type: 'string', maxLength: 300 },
          comparedIds: { type: 'array', items: { type: 'integer', enum: ids }, minItems: 1, maxItems: 4 },
        },
        required: ['verdict', 'reasoning', 'comparedIds'],
      },
      schema,
      timeoutMs: config.ai.timeoutMs * 2, // writes a sentence, so it gets more time than a search
    });
    const unique = [...new Set(result.comparedIds)];
    return { mode: 'ai', verdict: result.verdict, reasoning: result.reasoning, compared: await getSummaries(unique, viewer) };
  } catch (err) {
    console.warn(`guidance: unavailable (${(err as Error).message})`);
    return unavailable;
  }
}
