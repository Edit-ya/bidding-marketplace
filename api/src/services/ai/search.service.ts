import { z } from 'zod';
import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import type { AuthUser } from '../../middleware/auth.js';
import { getSummaries, listProducts, productFilters, type ProductQuery, type ProductSummary } from '../products.service.js';
import { embedQuery, toVectorLiteral } from './embeddings.service.js';
import { getChat, getEmbedder } from './index.js';
import { generateValidated } from './provider.js';

export interface SmartFilters {
  keywords?: string;
  category?: string;
  minPrice?: number;
  maxPrice?: number;
  listingType?: 'fixed' | 'auction';
}

export interface SmartSearchResult {
  items: ProductSummary[];
  filters: SmartFilters;
  mode: 'ai' | 'fallback';
  notice?: string;
}

/** Below this cosine similarity a product is not shown as a semantic match (all-MiniLM-L6-v2 scale). */
const MIN_SIMILARITY = 0.2;

// Field order matters for a small model: it writes the keywords first, then decides the category from them.
function filtersJsonSchema(categorySlugs: string[]) {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      keywords: { type: 'string', maxLength: 120 },
      category: { type: 'string', enum: [...categorySlugs, 'any'] },
      listingType: { type: 'string', enum: ['fixed', 'auction', 'any'] },
      minPrice: { type: ['integer', 'null'] },
      maxPrice: { type: ['integer', 'null'] },
    },
    required: ['keywords', 'category', 'listingType', 'minPrice', 'maxPrice'],
  };
}

const rawFiltersSchema = z.object({
  keywords: z.string().max(200),
  category: z.string(),
  listingType: z.enum(['fixed', 'auction', 'any']),
  minPrice: z.number().int().nonnegative().nullable(),
  maxPrice: z.number().int().nonnegative().nullable(),
});

export function systemPrompt(categories: { slug: string; hint: string }[]): string {
  return `You convert a shopper's search into JSON filters for a marketplace.
Categories: ${categories.map((c) => `${c.slug} (${c.hint})`).join(', ')}.
Rules: keywords = the item and its attributes (colour, material, style), without price words. Use category "any" if unsure. Prices are rupees: 50k = 50000, 1.5 lakh = 150000. "auction"/"bid" -> listingType auction; "buy now"/"fixed price" -> fixed; otherwise any.
Examples:
"red leather sofa under 50k" -> {"keywords":"red leather sofa","category":"furniture","listingType":"any","minPrice":null,"maxPrice":50000}
"vintage camera auctions between 5000 and 20000" -> {"keywords":"vintage film camera","category":"electronics","listingType":"auction","minPrice":5000,"maxPrice":20000}
"cricket bat below 8000" -> {"keywords":"cricket bat","category":"sports","listingType":"any","minPrice":null,"maxPrice":8000}
"gift for a coffee lover" -> {"keywords":"coffee gift","category":"any","listingType":"any","minPrice":null,"maxPrice":null}`;
}

// Short descriptions so the model knows what each category holds. Unknown categories just use their name.
const CATEGORY_HINTS: Record<string, string> = {
  electronics: 'phones, laptops, audio, cameras, gadgets',
  furniture: 'sofas, chairs, tables, lamps, home decor',
  fashion: 'clothes, shoes, bags, watches, jewellery',
  books: 'novels, textbooks, comics, box sets',
  sports: 'bikes, cricket, running, fitness, outdoor gear',
  collectibles: 'coins, stamps, vinyl records, memorabilia, antiques, pens',
};

async function categorySlugs(): Promise<{ slug: string; hint: string }[]> {
  const { rows } = await pool.query<{ slug: string; name: string }>('select slug, name from categories order by slug');
  return rows.map((r) => ({ slug: r.slug, hint: CATEGORY_HINTS[r.slug] ?? r.name }));
}

/** Step 1: the LLM reads the query and proposes filters (schema-constrained JSON, then zod). */
export async function parseQuery(query: string): Promise<SmartFilters> {
  const categories = await categorySlugs();
  const raw = await generateValidated(getChat(), {
    system: systemPrompt(categories),
    user: query,
    jsonSchema: filtersJsonSchema(categories.map((c) => c.slug)),
    schema: rawFiltersSchema,
    timeoutMs: config.ai.timeoutMs,
  });
  const filters: SmartFilters = { keywords: raw.keywords.trim() || query };
  if (raw.category !== 'any' && categories.some((c) => c.slug === raw.category)) filters.category = raw.category;
  if (raw.listingType !== 'any') filters.listingType = raw.listingType;
  let { minPrice, maxPrice } = raw;
  if (minPrice != null && maxPrice != null && minPrice > maxPrice) [minPrice, maxPrice] = [maxPrice, minPrice];
  if (minPrice) filters.minPrice = minPrice;
  if (maxPrice) filters.maxPrice = maxPrice;
  return filters;
}

function toProductQuery(f: SmartFilters): ProductQuery {
  return { category: f.category, type: f.listingType, minPrice: f.minPrice, maxPrice: f.maxPrice };
}

/**
 * Step 2: rank by meaning (pgvector cosine distance) inside the filters.
 * The model's category is only a hint: if the closest product overall is in another category,
 * the hint is dropped, so a wrong guess ("running shoes" -> sports, when they are listed under
 * fashion) can't hide the best match.
 */
async function semanticRank(filters: SmartFilters, vector: number[]): Promise<{ ids: number[]; filters: SmartFilters }> {
  const model = getEmbedder().model;
  const vec = toVectorLiteral(vector);
  if (filters.category) {
    const { rows } = await pool.query<{ slug: string }>(
      `select c.slug from products p join categories c on c.id = p.category_id
        where p.embedding_model = $2 order by p.embedding <=> $1::vector limit 1`,
      [vec, model],
    );
    if (rows[0] && rows[0].slug !== filters.category) filters = { ...filters, category: undefined };
  }
  const params: unknown[] = [vec, model];
  const where = productFilters(toProductQuery(filters), params);
  const { rows } = await pool.query<{ id: number; score: number }>(
    `select p.id, 1 - (p.embedding <=> $1::vector) as score
       from products p join categories c on c.id = p.category_id left join auctions a on a.product_id = p.id
      where p.embedding_model = $2 ${where.length ? `and ${where.join(' and ')}` : ''}
      order by p.embedding <=> $1::vector limit 24`,
    params,
  );
  return { ids: rows.filter((r) => r.score >= MIN_SIMILARITY).map((r) => r.id), filters };
}

/** Keyword search that matches any of the words (the fallback when the model is unavailable). */
async function keywordFallback(text: string, extra: ProductQuery, viewer?: AuthUser) {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !/^\d+k?$/.test(w) && !STOPWORDS.has(w));
  const q = words.length ? words.join(' or ') : text;
  return (await listProducts({ ...extra, q, sort: 'relevance', pageSize: 24 }, viewer)).items;
}
const STOPWORDS = new Set(['under', 'below', 'above', 'over', 'between', 'and', 'the', 'for', 'with', 'less', 'than', 'cheap', 'something', 'want', 'need']);

export async function smartSearch(query: string, viewer?: AuthUser): Promise<SmartSearchResult> {
  let filters: SmartFilters;
  try {
    filters = await parseQuery(query);
  } catch (err) {
    console.warn(`smart search: falling back to keywords (${(err as Error).message})`);
    return {
      items: await keywordFallback(query, {}, viewer),
      filters: { keywords: query },
      mode: 'fallback',
      notice: 'Smart search is unavailable right now, so these are keyword results.',
    };
  }
  try {
    const vector = await embedQuery(filters.keywords ?? query, config.ai.timeoutMs);
    const ranked = await semanticRank(filters, vector);
    return { items: await getSummaries(ranked.ids, viewer), filters: ranked.filters, mode: 'ai' };
  } catch (err) {
    // The LLM worked but embeddings did not: still apply its filters, with keyword matching.
    console.warn(`smart search: embeddings unavailable (${(err as Error).message})`);
    return {
      items: await keywordFallback(filters.keywords ?? query, toProductQuery(filters), viewer),
      filters,
      mode: 'ai',
      notice: 'Semantic ranking is unavailable, so results are keyword matches within these filters.',
    };
  }
}
