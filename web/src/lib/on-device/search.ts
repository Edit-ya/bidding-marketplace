// On-device smart search: everything that needs a model happens in this tab.
//   1. (optional, WebGPU) a small LLM turns the query into filters, using the server's prompt + schema
//   2. the query is embedded with the same MiniLM file the server indexed with (WebAssembly)
//   3. products are filtered and ranked by cosine similarity right here
// The server only supplies data: the vector index and the product cards for the winning ids.
import { api } from '@/lib/api';
import type { ProductSummary, SmartFilters } from '@/lib/types';
import { embed, EMBEDDING_MODEL } from './embedder';
import { completeJson, llmReady } from './llm';

interface IndexItem {
  id: number;
  category: string;
  listingType: 'fixed' | 'auction';
  price: number;
  vector: number[];
}
interface Spec {
  system: string;
  jsonSchema: object;
  minSimilarity: number;
  relativeFloor: number;
}

let index: { at: number; promise: Promise<{ model: string; items: IndexItem[] }> } | null = null;
let specPromise: Promise<Spec> | null = null;
const INDEX_MAX_AGE_MS = 60_000; // prices change with every bid, and admins add products

/** The product vectors, fetched again once a minute old; a failed fetch is retried on the next search. */
function getIndex() {
  if (!index || Date.now() - index.at > INDEX_MAX_AGE_MS) {
    const promise = api.get<{ model: string; items: IndexItem[] }>('/embeddings/index');
    const entry = { at: Date.now(), promise };
    promise.catch(() => {
      if (index === entry) index = null;
    });
    index = entry;
  }
  return index.promise;
}
const getSpec = () => (specPromise ??= api.get<Spec>('/search/spec'));

/**
 * One throwaway request with the real prompt and schema. WebLLM compiles the JSON schema into a
 * grammar on first use (about 15 s on a laptop iGPU), so this moves that wait into "Load".
 */
export async function warmUpLlm(): Promise<void> {
  const spec = await getSpec();
  await completeJson(spec.system, 'warm up', spec.jsonSchema);
}

export interface OnDeviceResult {
  items: ProductSummary[];
  filters: SmartFilters;
  notice?: string;
  timings: { llmMs: number | null; embedMs: number; rankMs: number };
  usedLlm: boolean;
}

/** Same rule as the server: a price must be one the shopper actually wrote. */
function priceMentions(query: string): number[] {
  const text = query.toLowerCase().replace(/(\d),(?=\d)/g, '$1');
  const out: number[] = [];
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l)?\b/g)) {
    const n = Number(m[1]);
    const unit = m[2] ?? '';
    out.push(Math.round(unit.startsWith('k') || unit === 'thousand' ? n * 1000 : unit.startsWith('la') || unit === 'l' ? n * 100000 : n));
  }
  return out;
}
function listingTypeMentioned(query: string): 'fixed' | 'auction' | null {
  const q = query.toLowerCase();
  if (/\b(auctions?|bid|bids|bidding)\b/.test(q)) return 'auction';
  if (/\b(buy[- ]?(it[- ]?)?now|fixed[- ]price)\b/.test(q)) return 'fixed';
  return null;
}
function priceSide(query: string): 'min' | 'max' | null {
  const q = query.toLowerCase();
  if (/\b(under|below|less than|cheaper than|up ?to|within|max|maximum|at most|budget)\b/.test(q)) return 'max';
  if (/\b(over|above|more than|at least|min|minimum|from|starting)\b/.test(q)) return 'min';
  return null;
}
function checkPrice(value: unknown, query: string, only: boolean): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  const mentioned = priceMentions(query);
  if (mentioned.includes(value)) return value;
  if (only && mentioned.length === 1) return mentioned[0];
  return undefined;
}

function toFilters(raw: Record<string, unknown>, query: string, categories: Set<string>): SmartFilters {
  const f: SmartFilters = { keywords: typeof raw.keywords === 'string' && raw.keywords.trim() ? raw.keywords.trim() : query };
  if (typeof raw.category === 'string' && categories.has(raw.category)) f.category = raw.category;
  // Same rule as the server: only the query's own words decide the listing type.
  const listingType = listingTypeMentioned(query);
  if (listingType) f.listingType = listingType;
  let min = checkPrice(raw.minPrice, query, raw.maxPrice == null);
  let max = checkPrice(raw.maxPrice, query, raw.minPrice == null);
  // Same rule as the server: one amount in the query is one bound, and its words say which.
  const amounts = priceMentions(query);
  if (amounts.length === 1 && (min != null || max != null)) {
    const side = priceSide(query) ?? (max != null ? 'max' : 'min');
    [min, max] = side === 'max' ? [undefined, amounts[0]] : [amounts[0], undefined];
  }
  if (min != null && max != null && min > max) [min, max] = [max, min];
  if (min != null) f.minPrice = min;
  if (max != null) f.maxPrice = max;
  return f;
}

const dot = (a: number[], b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s; // both are unit vectors, so this is the cosine similarity
};

function rank(items: { item: IndexItem; score: number }[], f: SmartFilters, floor: number): number[] {
  return items
    .filter(({ item }) =>
      (!f.category || item.category === f.category) &&
      (!f.listingType || item.listingType === f.listingType) &&
      (f.minPrice == null || item.price >= f.minPrice) &&
      (f.maxPrice == null || item.price <= f.maxPrice))
    .filter(({ score }) => score >= floor)
    .slice(0, 24)
    .map(({ item }) => item.id);
}

export async function onDeviceSearch(query: string, opts: { useLlm: boolean }): Promise<OnDeviceResult> {
  const [index, spec] = await Promise.all([getIndex(), getSpec()]);
  // Vectors from another model (EMBEDDINGS_PROVIDER=gemini) can't be compared with this one's.
  if (index.model !== EMBEDDING_MODEL) {
    throw new Error(
      `On-device search needs the catalogue indexed with ${EMBEDDING_MODEL}, but this server uses ${index.model}. ` +
        'Set EMBEDDINGS_PROVIDER=local on the server.',
    );
  }
  const categories = new Set(index.items.map((i) => i.category));

  let filters: SmartFilters = { keywords: query };
  let llmMs: number | null = null;
  const useLlm = opts.useLlm && llmReady();
  if (useLlm) {
    const t = performance.now();
    try {
      const raw = (await completeJson(spec.system, query, spec.jsonSchema)) as Record<string, unknown>;
      filters = toFilters(raw, query, categories);
    } catch {
      filters = { keywords: query }; // model hiccup: plain semantic search still works
    }
    llmMs = performance.now() - t;
  }

  let t = performance.now();
  const qv = await embed(filters.keywords ?? query);
  const embedMs = performance.now() - t;

  t = performance.now();
  const scored = index.items.map((item) => ({ item, score: dot(item.vector, qv) })).sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (filters.category && best && best.item.category !== filters.category) filters = { ...filters, category: undefined };
  const floor = Math.max(spec.minSimilarity, (best?.score ?? 0) * spec.relativeFloor);

  let ids = rank(scored, filters, floor);
  let notice: string | undefined;
  if (!ids.length) {
    const dropped: string[] = [];
    const steps: [string, (f: SmartFilters) => SmartFilters, boolean][] = [
      ['price limit', (f) => ({ ...f, minPrice: undefined, maxPrice: undefined }), filters.minPrice != null || filters.maxPrice != null],
      ['listing type', (f) => ({ ...f, listingType: undefined }), filters.listingType != null],
      ['category', (f) => ({ ...f, category: undefined }), filters.category != null],
    ];
    let relaxed = filters;
    for (const [label, relax, applies] of steps) {
      if (!applies) continue;
      relaxed = relax(relaxed);
      dropped.push(label);
      ids = rank(scored, relaxed, floor);
      if (ids.length) {
        filters = relaxed;
        notice = `No exact matches, so these are the closest items without the ${dropped.join(' and ')}.`;
        break;
      }
    }
  }
  const rankMs = performance.now() - t;

  const items = ids.length
    ? (await api.get<{ items: ProductSummary[] }>(`/products?ids=${ids.join(',')}&pageSize=${ids.length}`)).items
    : [];
  return { items, filters, notice, timings: { llmMs, embedMs, rankMs }, usedLlm: useLlm };
}
