import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { pool } from '../src/db/pool.js';
import { backfillEmbeddings } from '../src/services/ai/embeddings.service.js';
import { wholeSentences } from '../src/services/ai/guidance.service.js';
import { setProviders } from '../src/services/ai/index.js';
import { parseQuery } from '../src/services/ai/search.service.js';
import type { ChatProvider, EmbeddingProvider } from '../src/services/ai/provider.js';
import { anon, createAuction, createCategory, createFixed, offlineEmbedder, resetDb, setEmbedding } from './helpers.js';

// ---- fakes ----

type CompleteJson = ChatProvider['completeJson'];

function fakeChat(impl: CompleteJson) {
  const completeJson = vi.fn<CompleteJson>(impl);
  const provider: ChatProvider = { name: 'fake-chat', model: 'fake-chat-1', completeJson, health: async () => true };
  return { provider, completeJson };
}

const throwingChat = () =>
  fakeChat(async () => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:8080');
  });

/** Never answers on its own; gives up only when the caller's AbortSignal fires (as fetch does). */
const hangingChat = () =>
  fakeChat(
    ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  );

/** Deterministic 4-d "meaning": one axis per thing, a small floor so no vector is zero. */
const FAKE_EMBED_MODEL = 'fake-embed-4d';
const AXES = ['sofa', 'camera', 'bat', 'lamp'];
const vectorFor = (text: string) => AXES.map((w) => (text.toLowerCase().includes(w) ? 1 : 0.05));
const fakeEmbedder = (): EmbeddingProvider => ({
  name: 'fake-embed',
  model: FAKE_EMBED_MODEL,
  embed: async (texts) => texts.map(vectorFor),
  health: async () => true,
});

// ---- catalogue ----

const ids: Record<string, number> = {};

beforeAll(async () => {
  await resetDb();
  const furniture = await createCategory({ slug: 'furniture', name: 'Furniture' });
  const electronics = await createCategory({ slug: 'electronics', name: 'Electronics' });
  const sports = await createCategory({ slug: 'sports', name: 'Sports' });
  ids.cheapSofa = await createFixed({ title: 'Red leather sofa', tags: ['sofa', 'leather'], price: 800, stock: 1, categoryId: furniture.id });
  ids.dearSofa = await createFixed({ title: 'Velvet sofa', tags: ['sofa'], price: 4500, stock: 1, categoryId: furniture.id });
  ids.auctionSofa = await createAuction({ title: 'Chesterfield sofa', startingPrice: 2000, minIncrement: 100, endsInSec: 3600, categoryId: furniture.id });
  ids.camera = await createFixed({ title: 'Vintage film camera', tags: ['camera'], price: 600, stock: 1, categoryId: electronics.id });
  ids.bat = await createFixed({ title: 'Cricket bat', tags: ['bat'], price: 900, stock: 1, categoryId: sports.id });
  const docs: Record<string, string> = {
    cheapSofa: 'sofa',
    dearSofa: 'sofa',
    auctionSofa: 'sofa',
    camera: 'camera',
    bat: 'bat',
  };
  for (const [key, text] of Object.entries(docs)) await setEmbedding(ids[key], vectorFor(text), FAKE_EMBED_MODEL);
});

beforeEach(() => {
  setProviders({ embedder: fakeEmbedder() });
});

const smartSearch = async (query: string) => (await anon()).post('/api/search/smart').send({ query });
const titles = (items: { title: string }[]) => items.map((i) => i.title).sort();
const effectivePrice = (p: { price: number | null; auction: { currentAmount: number | null; startingPrice: number } | null }) =>
  p.price ?? p.auction?.currentAmount ?? p.auction?.startingPrice;

describe('smart search', () => {
  it('falls back to keyword results with a notice when the chat model throws', async () => {
    const chat = throwingChat();
    setProviders({ chat: chat.provider });
    const res = await smartSearch('leather sofa');
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('fallback');
    expect(res.body.notice).toEqual(expect.stringMatching(/keyword/i));
    expect(titles(res.body.items)).toEqual(['Chesterfield sofa', 'Red leather sofa', 'Velvet sofa']);
    expect(chat.completeJson).toHaveBeenCalledTimes(1); // a connection error is not retried
  });

  it('falls back within the AI timeout when the chat model never answers', async () => {
    expect(config.ai.timeoutMs).toBe(500); // set in vitest.config.ts
    const chat = hangingChat();
    setProviders({ chat: chat.provider });
    const t0 = Date.now();
    const res = await smartSearch('cricket bat');
    const elapsed = Date.now() - t0;
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('fallback');
    expect(res.body.notice).toEqual(expect.any(String));
    expect(titles(res.body.items)).toEqual(['Cricket bat']);
    expect(elapsed).toBeGreaterThanOrEqual(config.ai.timeoutMs - 50);
    expect(elapsed).toBeLessThan(config.ai.timeoutMs + 1500);
  });

  it('retries invalid model output exactly once, then falls back', async () => {
    const chat = fakeChat(async () => ({ keywords: 42, category: 'sofas please' }));
    setProviders({ chat: chat.provider });
    const res = await smartSearch('leather sofa');
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('fallback');
    expect(res.body.notice).toEqual(expect.any(String));
    expect(chat.completeJson).toHaveBeenCalledTimes(2);
    // the retry tells the model what was wrong
    expect(chat.completeJson.mock.calls[1][0].user).toContain('Your previous answer was invalid');
  });

  it('uses the model filters and the embeddings; every result respects maxPrice', async () => {
    const chat = fakeChat(async () => ({
      keywords: 'sofa',
      category: 'any',
      listingType: 'any',
      minPrice: null,
      maxPrice: 1000,
    }));
    setProviders({ chat: chat.provider });
    const res = await smartSearch('a sofa under 1000 rupees');
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('ai');
    expect(res.body.notice).toBeUndefined();
    expect(res.body.filters).toMatchObject({ keywords: 'sofa', maxPrice: 1000 });
    expect(res.body.items.length).toBeGreaterThan(0);
    for (const item of res.body.items) expect(effectivePrice(item)).toBeLessThanOrEqual(1000);
    // the cheap sofa matches; the dearer sofas are priced out; the cheap camera and bat are not similar enough
    expect(titles(res.body.items)).toEqual(['Red leather sofa']);
  });

  it("keeps a listing type or a price only when the query's words ask for it", async () => {
    // what small models really did: "fixed" for a query about bidding, a price nobody wrote, "auction" from nowhere
    const chat = fakeChat(async ({ user }) =>
      user.includes('bid')
        ? { keywords: 'sofa', category: 'any', listingType: 'fixed', minPrice: 50000, maxPrice: null }
        : { keywords: 'sofa', category: 'any', listingType: 'auction', minPrice: null, maxPrice: null },
    );
    setProviders({ chat: chat.provider });
    expect(await parseQuery('a sofa to bid on')).toEqual({ keywords: 'sofa', listingType: 'auction' });
    expect(await parseQuery('a comfortable sofa')).toEqual({ keywords: 'sofa' });
  });

  it('turns one amount into one bound, on the side the words say', async () => {
    // what the 1.5B model really answered for "red leather sofa under 50k"
    const chat = fakeChat(async () => ({ keywords: 'sofa', category: 'any', listingType: 'any', minPrice: 50000, maxPrice: 50000 }));
    setProviders({ chat: chat.provider });
    expect(await parseQuery('red leather sofa under 50k')).toEqual({ keywords: 'sofa', maxPrice: 50000 });
    expect(await parseQuery('a sofa over 50,000')).toEqual({ keywords: 'sofa', minPrice: 50000 });
    // two amounts: both bounds stay
    expect(await parseQuery('a sofa between 50000 and 50k')).toEqual({ keywords: 'sofa', minPrice: 50000, maxPrice: 50000 });
  });

  it('keeps the model filters with keyword matching when only the embeddings are down', async () => {
    const chat = fakeChat(async () => ({ keywords: 'sofa', category: 'any', listingType: 'any', minPrice: null, maxPrice: 1000 }));
    setProviders({ chat: chat.provider, embedder: offlineEmbedder });
    const res = await smartSearch('a sofa under 1000 rupees');
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('ai');
    expect(res.body.notice).toEqual(expect.any(String));
    for (const item of res.body.items) expect(effectivePrice(item)).toBeLessThanOrEqual(1000);
    expect(titles(res.body.items)).toEqual(['Red leather sofa']);
  });
});

describe('price guidance', () => {
  const guidance = async (id: number) => (await anon()).get(`/api/products/${id}/guidance`);

  it('says "unavailable" (never a made-up verdict) when the chat model throws', async () => {
    const chat = throwingChat();
    setProviders({ chat: chat.provider });
    const res = await guidance(ids.cheapSofa);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mode: 'unavailable', notice: expect.any(String) });
    expect(chat.completeJson).toHaveBeenCalled(); // there were enough comparables: the model really was asked
  });

  it('says "unavailable" when the model answers badly twice', async () => {
    const chat = fakeChat(async () => ({ reasoning: 'ok' })); // fails the length check
    setProviders({ chat: chat.provider });
    const res = await guidance(ids.cheapSofa);
    expect(res.body).toEqual({ mode: 'unavailable', notice: expect.any(String) });
    expect(chat.completeJson).toHaveBeenCalledTimes(2);
  });

  it('returns the verdict with the three listings it was worked out from, same category first', async () => {
    const chat = fakeChat(async () => ({ reasoning: 'At ₹800 it is well below the ₹4,500 velvet sofa.' }));
    setProviders({ chat: chat.provider });
    const res = await guidance(ids.cheapSofa);
    expect(res.body).toMatchObject({ mode: 'ai', verdict: 'low', reasoning: 'At ₹800 it is well below the ₹4,500 velvet sofa.' });
    const compared = res.body.compared.map((p: { id: number }) => p.id);
    expect(compared).toHaveLength(3);
    expect(compared.slice(0, 2).sort()).toEqual([ids.dearSofa, ids.auctionSofa].sort());
  });

  it('takes the verdict from the prices, not the model, and hands the model the comparisons worked out', async () => {
    // what the 1.5B model did live: a verdict its own numbers contradict, and text cut mid-sentence
    const chat = fakeChat(async () => ({
      verdict: 'high',
      reasoning: 'At ₹800 it is well below the ₹4,500 velvet sofa. The other listings are also more exp',
    }));
    setProviders({ chat: chat.provider });
    const res = await guidance(ids.cheapSofa);
    expect(res.body).toMatchObject({ mode: 'ai', verdict: 'low', reasoning: 'At ₹800 it is well below the ₹4,500 velvet sofa.' });
    const { user } = chat.completeJson.mock.calls[0][0];
    expect(user).toContain('Verdict: LOW');
    expect(user).not.toMatch(/middle price/); // no ratio for the model to parrot
    expect(user).toMatch(/"Velvet sofa", fixed price ₹4,500: the item costs 82% less/);
  });

  it('cuts an answer the length cap ended early at a comma or a whole word, never mid-number', () => {
    const cut = 'At ₹46,500 it is in line with similar listings, with the walnut chair costing ₹29,0';
    expect(wholeSentences(cut)).toBe('At ₹46,500 it is in line with similar listings…');
    expect(wholeSentences('Cheaper than the ₹4,500 velvet sofa and the ₹2,0')).toBe('Cheaper than the ₹4,500 velvet sofa and the…');
  });

  it('is a 404 for a product that does not exist', async () => {
    setProviders({ chat: throwingChat().provider });
    expect((await guidance(999999)).status).toBe(404);
  });
});

describe('embedding backfill', () => {
  it('embeds products that have no vector, then has nothing left to do', async () => {
    // a fresh row: updated_at has microseconds, which the update must match exactly (a JS Date would not)
    const lamp = await createFixed({ title: 'Brass desk lamp', tags: ['lamp'], price: 700, stock: 1 });
    expect(await backfillEmbeddings(() => {})).toBe(1);
    const { rows } = await pool.query('select embedding_model from products where id = $1', [lamp]);
    expect(rows[0].embedding_model).toBe(FAKE_EMBED_MODEL);
    expect(await backfillEmbeddings(() => {})).toBe(0);
  });
});
