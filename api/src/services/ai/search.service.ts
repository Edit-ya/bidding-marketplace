import { z } from 'zod';
import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import type { AuthUser } from '../../middleware/auth.js';
import { MAX_INT } from '../../schemas/index.js';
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
/** ...and it must score at least this fraction of the best match in the whole catalogue. */
const RELATIVE_FLOOR = 0.6;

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

// The examples are deliberately not benchmark queries (api/src/scripts/benchmark.ts), so the benchmark measures the model.
export function systemPrompt(categories: { slug: string; hint: string }[]): string {
  return `You convert a shopper's search into JSON filters for a marketplace.
Categories: ${categories.map((c) => `${c.slug} (${c.hint})`).join(', ')}.
Rules: keywords = the item and its attributes (colour, material, style), without price words. Use category "any" if unsure. Prices are rupees: 50k = 50000, 1.5 lakh = 150000. "auction"/"bid" -> listingType auction; "buy now"/"fixed price" -> fixed; otherwise any.
Examples:
"blue velvet armchair under 30k" -> {"keywords":"blue velvet armchair","category":"furniture","listingType":"any","minPrice":null,"maxPrice":30000}
"used camera lens auctions between 5000 and 20000" -> {"keywords":"camera lens","category":"electronics","listingType":"auction","minPrice":5000,"maxPrice":20000}
"tennis racket below 8000" -> {"keywords":"tennis racket","category":"sports","listingType":"any","minPrice":null,"maxPrice":8000}
"present for someone who loves baking" -> {"keywords":"baking gift","category":"any","listingType":"any","minPrice":null,"maxPrice":null}`;
}

// Short descriptions so the model knows what each category holds. Unknown categories just use their name.
const CATEGORY_HINTS: Record<string, string> = {
  electronics: 'phones, laptops, audio, cameras, gadgets',
  furniture: 'sofas, chairs, tables, lamps, home decor',
  fashion: 'clothes, shoes, bags, watches, jewellery',
  books: 'novels, textbooks, comics, box sets',
  sports: 'bikes, cricket, fitness, outdoor gear',
  collectibles: 'coins, stamps, vinyl records, memorabilia, antiques, pens',
};

async function categorySlugs(): Promise<{ slug: string; hint: string }[]> {
  const { rows } = await pool.query<{ slug: string; name: string }>('select slug, name from categories order by slug');
  return rows.map((r) => ({ slug: r.slug, hint: CATEGORY_HINTS[r.slug] ?? r.name }));
}

/**
 * The exact prompt and schema the server uses, for the browser's on-device model (WebGPU),
 * so both paths are driven by one definition.
 */
export async function searchSpec() {
  const categories = await categorySlugs();
  return {
    system: systemPrompt(categories),
    jsonSchema: filtersJsonSchema(categories.map((c) => c.slug)),
    minSimilarity: MIN_SIMILARITY,
    relativeFloor: RELATIVE_FLOOR,
  };
}

/** Step 1: the LLM reads the query and proposes filters (schema-constrained JSON, then zod). */
export async function parseQuery(query: string, opts: { timeoutMs?: number } = {}): Promise<SmartFilters> {
  const categories = await categorySlugs();
  const raw = await generateValidated(getChat(), {
    system: systemPrompt(categories),
    user: query,
    jsonSchema: filtersJsonSchema(categories.map((c) => c.slug)),
    schema: rawFiltersSchema,
    timeoutMs: opts.timeoutMs ?? config.ai.timeoutMs,
  });
  const filters: SmartFilters = { keywords: raw.keywords.trim() || query };
  if (raw.category !== 'any' && categories.some((c) => c.slug === raw.category)) filters.category = raw.category;
  // The prompt's listing-type rule, checked in code: small models add "auction" to "retro toys for
  // collectors" and "fixed" to "old coins to bid on". Only the query's own words decide.
  const listingType = listingTypeMentioned(query);
  if (listingType) filters.listingType = listingType;
  let minPrice = checkPrice(raw.minPrice, query, raw.maxPrice == null);
  let maxPrice = checkPrice(raw.maxPrice, query, raw.minPrice == null);
  // One amount in the query is one bound, and the query's words say which: the 1.5B model answered
  // "red leather sofa under 50k" with minPrice and maxPrice both 50000.
  const amounts = priceMentions(query).filter((n) => n <= MAX_INT);
  if (amounts.length === 1 && (minPrice != null || maxPrice != null)) {
    const side = priceSide(query) ?? (maxPrice != null ? 'max' : 'min');
    [minPrice, maxPrice] = side === 'max' ? [null, amounts[0]] : [amounts[0], null];
  }
  if (minPrice != null && maxPrice != null && minPrice > maxPrice) [minPrice, maxPrice] = [maxPrice, minPrice];
  if (minPrice) filters.minPrice = minPrice;
  if (maxPrice) filters.maxPrice = maxPrice;
  return filters;
}

/** "auction"/"bid" -> auction, "buy now"/"fixed price" -> fixed, otherwise none (the rule the prompt states). */
export function listingTypeMentioned(query: string): 'fixed' | 'auction' | null {
  const q = query.toLowerCase();
  if (/\b(auctions?|bid|bids|bidding)\b/.test(q)) return 'auction';
  if (/\b(buy[- ]?(it[- ]?)?now|fixed[- ]price)\b/.test(q)) return 'fixed';
  return null;
}

/** "under 50k" -> max, "over 5000" -> min, otherwise null. */
export function priceSide(query: string): 'min' | 'max' | null {
  const q = query.toLowerCase();
  if (/\b(under|below|less than|cheaper than|up ?to|within|max|maximum|at most|budget)\b/.test(q)) return 'max';
  if (/\b(over|above|more than|at least|min|minimum|from|starting)\b/.test(q)) return 'min';
  return null;
}

/** Every amount written in the query: "5000", "₹5,000", "5k", "1.5 lakh" -> 5000, 5000, 5000, 150000. */
export function priceMentions(query: string): number[] {
  const text = query.toLowerCase().replace(/(\d),(?=\d)/g, '$1');
  const out: number[] = [];
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l)?\b/g)) {
    const n = Number(m[1]);
    const unit = m[2] ?? '';
    out.push(Math.round(unit.startsWith('k') || unit === 'thousand' ? n * 1000 : unit.startsWith('la') || unit === 'l' ? n * 100000 : n));
  }
  return out;
}

/**
 * A price the model returns must be one the shopper actually wrote. A small model sometimes copies
 * a number from the prompt's examples ("under 5000" came back as 50000); when the query has exactly
 * one amount and this is the only price field, that amount is used instead, otherwise the field is dropped.
 */
function checkPrice(value: number | null, query: string, onlyPriceField: boolean): number | null {
  if (value == null) return null;
  const mentioned = priceMentions(query).filter((n) => n <= MAX_INT); // "under 99999999999" is no filter

  if (mentioned.includes(value)) return value;
  if (onlyPriceField && mentioned.length === 1) return mentioned[0];
  return null;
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
  // the single best match in the whole catalogue, ignoring filters
  const { rows: best } = await pool.query<{ slug: string; score: number }>(
    `select c.slug, 1 - (p.embedding <=> $1::vector) as score from products p join categories c on c.id = p.category_id
      where p.embedding_model = $2 order by p.embedding <=> $1::vector limit 1`,
    [vec, model],
  );
  if (filters.category && best[0] && best[0].slug !== filters.category) filters = { ...filters, category: undefined };
  // A result must be reasonably close to the best possible match, not just above a fixed floor:
  // "red leather sofa under 5000" should not return a desk lamp just because it is cheap furniture.
  const floor = Math.max(MIN_SIMILARITY, (best[0]?.score ?? 0) * RELATIVE_FLOOR);
  const params: unknown[] = [vec, model];
  const where = productFilters(toProductQuery(filters), params);
  const { rows } = await pool.query<{ id: number; score: number }>(
    `select p.id, 1 - (p.embedding <=> $1::vector) as score
       from products p join categories c on c.id = p.category_id left join auctions a on a.product_id = p.id
      where p.embedding_model = $2 ${where.length ? `and ${where.join(' and ')}` : ''}
      order by p.embedding <=> $1::vector limit 24`,
    params,
  );
  return { ids: rows.filter((r) => r.score >= floor).map((r) => r.id), filters };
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

/**
 * Zero-result rescue: drop one filter at a time (price, then listing type, then category) and
 * show the closest real matches, saying which filter was relaxed. Nothing is invented.
 */
async function rescue(filters: SmartFilters, vector: number[], viewer?: AuthUser): Promise<SmartSearchResult> {
  const steps: { label: string; relax: (f: SmartFilters) => SmartFilters; applies: boolean }[] = [
    { label: 'price limit', relax: (f) => ({ ...f, minPrice: undefined, maxPrice: undefined }), applies: filters.minPrice != null || filters.maxPrice != null },
    { label: 'listing type', relax: (f) => ({ ...f, listingType: undefined }), applies: filters.listingType != null },
    { label: 'category', relax: (f) => ({ ...f, category: undefined }), applies: filters.category != null },
  ];
  let relaxed = filters;
  const dropped: string[] = [];
  for (const step of steps) {
    if (!step.applies) continue;
    relaxed = step.relax(relaxed);
    dropped.push(step.label);
    const ranked = await semanticRank(relaxed, vector);
    if (ranked.ids.length) {
      return {
        items: await getSummaries(ranked.ids, viewer),
        filters: ranked.filters,
        mode: 'ai',
        notice: `No exact matches, so these are the closest items without the ${dropped.join(' and ')}.`,
      };
    }
  }
  return { items: [], filters, mode: 'ai' };
}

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
    if (ranked.ids.length) return { items: await getSummaries(ranked.ids, viewer), filters: ranked.filters, mode: 'ai' };
    return await rescue(ranked.filters, vector, viewer);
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
