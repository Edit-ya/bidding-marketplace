import { z } from 'zod';
import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import type { AuthUser } from '../../middleware/auth.js';
import { formatINR } from '../../utils/money.js';
import { getProductRow, getSummaries, type ProductSummary } from '../products.service.js';
import { getChat, getEmbedder } from './index.js';
import { generateValidated } from './provider.js';

export type Verdict = 'low' | 'fair' | 'high';
export type Guidance =
  | { mode: 'ai'; verdict: Verdict; reasoning: string; compared: ProductSummary[] }
  | { mode: 'unavailable'; notice: string };

interface Comparable {
  id: number;
  title: string;
  price: number;
  kind: string;
}

/**
 * Real price points of the most similar items (fixed prices, final prices of sold auctions, live
 * bids): the same category first, then the closest by embedding.
 */
async function comparables(productId: number): Promise<Comparable[]> {
  const { rows } = await pool.query<Comparable>(
    `select o.id, o.title,
            coalesce(o.price, a.current_amount, a.starting_price) as price,
            case when o.listing_type = 'fixed' then 'fixed price'
                 when a.status in ('sold', 'bought_now') then 'sold at auction'
                 when a.status = 'unsold' then 'unsold at auction, highest bid'
                 when a.current_amount is not null then 'current bid'
                 else 'auction starting price' end as kind
       from products p
       join products o on o.id <> p.id and o.embedding_model = p.embedding_model
       left join auctions a on a.product_id = o.id
      where p.id = $1 and p.embedding_model = $2
      order by (o.category_id = p.category_id) desc, o.embedding <=> p.embedding
      limit 3`,
    [productId, getEmbedder().model],
  );
  return rows;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** The verdict comes from the numbers, not the model: a 1.5B model wrote "₹7,200 is lower than ₹2,499". */
export function verdictFor(price: number, comparablePrices: number[]): Verdict {
  const ratio = price / median(comparablePrices);
  return ratio < 0.8 ? 'low' : ratio > 1.25 ? 'high' : 'fair';
}

const VERDICT_WORDS: Record<Verdict, string> = {
  low: 'LOW: cheaper than most of these similar listings',
  fair: 'FAIR: in line with these similar listings',
  high: 'HIGH: dearer than most of these similar listings',
};

/** "costs 35% less" / "costs 2.1× as much": worked out here, so the model never does arithmetic. */
function relation(price: number, other: number): string {
  if (price === other) return 'the same price as the item';
  if (price < other) return `the item costs ${Math.round((1 - price / other) * 100)}% less`;
  if (price >= 2 * other) return `the item costs ${(price / other).toFixed(1)}× as much`;
  return `the item costs ${Math.round((price / other - 1) * 100)}% more`;
}

/** Ends at the last full sentence, else the last comma or whole word: the grammar's length cap can cut mid-number. */
export function wholeSentences(text: string): string {
  const t = text.trim();
  if (/[.!?]$/.test(t)) return t;
  const end = Math.max(t.lastIndexOf('. '), t.lastIndexOf('! '), t.lastIndexOf('? '));
  if (end > 20) return t.slice(0, end + 1);
  const comma = t.lastIndexOf(', ');
  return `${comma > 40 ? t.slice(0, comma) : t.replace(/\s+\S*$/, '')}…`;
}

/**
 * "Is this a fair price?" The verdict is the item's price against the median of its three closest
 * comparables, and those three are shown with it so the buyer can check it. The model only writes the
 * sentence that explains it: a short answer keeps a CPU model within the deadline.
 */
export async function priceGuidance(productId: number, viewer?: AuthUser): Promise<Guidance> {
  const row = await getProductRow(productId); // an unknown product is a 404, not "unavailable"
  try {
    const comps = await comparables(productId);
    if (comps.length < 2) return { mode: 'unavailable', notice: 'Not enough similar items to compare yet.' };

    const price = row.price ?? row.current_amount ?? row.starting_price ?? 0;
    const priceLabel = row.listing_type === 'fixed' ? 'price' : row.current_amount ? 'current bid' : 'starting price';
    const verdict = verdictFor(price, comps.map((c) => c.price));

    const result = await generateValidated(getChat(), {
      system:
        'You explain a price verdict to a marketplace shopper in one short sentence (under 30 words). ' +
        'The verdict is already decided. Do not calculate anything: use only the prices and percentages given, ' +
        'and name one or two of the listings.',
      user:
        `Item: "${row.title}", ${priceLabel} ${formatINR(price)}.\n` +
        `Verdict: ${VERDICT_WORDS[verdict]}.\n` +
        `Similar listings in ${row.category_name}:\n` +
        comps.map((c) => `- "${c.title}", ${c.kind} ${formatINR(c.price)}: ${relation(price, c.price)}`).join('\n'),
      jsonSchema: {
        type: 'object',
        additionalProperties: false,
        properties: { reasoning: { type: 'string', maxLength: 220 } },
        required: ['reasoning'],
      },
      schema: z.object({ reasoning: z.string().min(10).max(400) }),
      timeoutMs: config.ai.timeoutMs * 2, // writes a sentence, so it gets more time than a search
    });
    return {
      mode: 'ai',
      verdict,
      reasoning: wholeSentences(result.reasoning),
      compared: await getSummaries(comps.map((c) => c.id), viewer),
    };
  } catch (err) {
    console.warn(`guidance: unavailable (${(err as Error).message})`);
    return { mode: 'unavailable', notice: 'Price guidance is unavailable right now.' };
  }
}
