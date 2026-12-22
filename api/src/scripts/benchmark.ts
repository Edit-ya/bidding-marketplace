/**
 * Local model vs hosted model on the natural-language search task.
 *   npm run benchmark -w api                (both providers; Gemini only if GEMINI_API_KEY is set)
 * Needs the dev database seeded (npm run db:reset) and llama-server running for the local model.
 * Writes docs/benchmark.md. Only measured numbers go in the README.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config, REPO_ROOT } from '../config.js';
import { pool } from '../db/pool.js';
import { GeminiChat } from '../services/ai/gemini.js';
import { setProviders } from '../services/ai/index.js';
import { OpenAICompatibleChat } from '../services/ai/openai-compatible.js';
import type { ChatProvider } from '../services/ai/provider.js';
import { smartSearch } from '../services/ai/search.service.js';

interface Case {
  query: string;
  category: string | null; // null = no category filter expected
  listingType: 'fixed' | 'auction' | null;
  minPrice: number | null;
  maxPrice: number | null;
  expect: string[]; // a top-3 result title must contain one of these
}

const CASES: Case[] = [
  { query: 'red leather sofa under 50k', category: 'furniture', listingType: null, minPrice: null, maxPrice: 50000, expect: ['Red leather Chesterfield'] },
  { query: 'noise cancelling headphones', category: 'electronics', listingType: null, minPrice: null, maxPrice: null, expect: ['noise-cancelling headphones'] },
  { query: 'vintage film camera auction', category: 'electronics', listingType: 'auction', minPrice: null, maxPrice: null, expect: ['35mm SLR'] },
  { query: 'running shoes under 5000', category: 'fashion', listingType: null, minPrice: null, maxPrice: 5000, expect: ['running shoes'] },
  { query: 'gift for a coffee lover', category: null, listingType: null, minPrice: null, maxPrice: null, expect: ['espresso', 'barista', 'coffee grinder'] },
  { query: 'something to read on a long flight', category: 'books', listingType: null, minPrice: null, maxPrice: null, expect: ['trilogy', 'novel', 'folk tales'] },
  { query: 'oak dining table for six', category: 'furniture', listingType: null, minPrice: null, maxPrice: null, expect: ['oak six-seater dining table'] },
  { query: 'cricket bat below 15k', category: 'sports', listingType: null, minPrice: null, maxPrice: 15000, expect: ['cricket bat'] },
  { query: 'old coins to bid on', category: 'collectibles', listingType: 'auction', minPrice: null, maxPrice: null, expect: ['coin'] },
  { query: 'mechanical keyboard for programming', category: 'electronics', listingType: null, minPrice: null, maxPrice: null, expect: ['mechanical keyboard'] },
  { query: 'warm winter coat', category: 'fashion', listingType: null, minPrice: null, maxPrice: null, expect: ['wool overcoat'] },
  { query: 'home gym equipment between 2000 and 15000', category: 'sports', listingType: null, minPrice: 2000, maxPrice: 15000, expect: ['dumbbells'] },
  { query: 'jazz records', category: 'collectibles', listingType: null, minPrice: null, maxPrice: null, expect: ['jazz vinyl'] },
  { query: 'smartwatch with gps under 20k', category: 'electronics', listingType: null, minPrice: null, maxPrice: 20000, expect: ['smartwatch'] },
  { query: 'silk saree for a wedding', category: 'fashion', listingType: null, minPrice: null, maxPrice: null, expect: ['saree'] },
  { query: 'lamp for my study desk', category: 'furniture', listingType: null, minPrice: null, maxPrice: null, expect: ['desk lamp'] },
  { query: 'learn to code book', category: 'books', listingType: null, minPrice: null, maxPrice: null, expect: ['programming textbook'] },
  { query: 'mountain bike auction', category: 'sports', listingType: 'auction', minPrice: null, maxPrice: null, expect: ['mountain bike'] },
  { query: 'retro toys for collectors', category: 'collectibles', listingType: null, minPrice: null, maxPrice: null, expect: ['toy robot'] },
  { query: 'laptop auction under 40k', category: 'electronics', listingType: 'auction', minPrice: null, maxPrice: 40000, expect: ['laptop', 'ultrabook'] },
];

/** Wraps a provider to record each raw model answer and its latency. */
class Recorder implements ChatProvider {
  calls: { raw?: unknown; ms: number; error?: string }[] = [];
  constructor(private inner: ChatProvider) {}
  get name() {
    return this.inner.name;
  }
  get model() {
    return this.inner.model;
  }
  async completeJson(req: Parameters<ChatProvider['completeJson']>[0]) {
    const t = performance.now();
    try {
      const raw = await this.inner.completeJson(req);
      this.calls.push({ raw, ms: performance.now() - t });
      return raw;
    } catch (err) {
      this.calls.push({ ms: performance.now() - t, error: (err as Error).message });
      throw err;
    }
  }
  health(signal: AbortSignal) {
    return this.inner.health(signal);
  }
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN;
};
const norm = (v: unknown) => (v === 'any' || v === undefined ? null : v);

interface Row {
  provider: string;
  model: string;
  n: number;
  validFirstTry: number;
  fallbacks: number;
  fieldAcc: Record<string, number>;
  allFields: number;
  top3: number;
  p50: number;
  p90: number;
  failures: string[];
}

async function run(provider: ChatProvider): Promise<Row> {
  const rec = new Recorder(provider);
  setProviders({ chat: rec });
  const row: Row = {
    provider: provider.name,
    model: provider.model,
    n: CASES.length,
    validFirstTry: 0,
    fallbacks: 0,
    fieldAcc: { category: 0, listingType: 0, minPrice: 0, maxPrice: 0 },
    allFields: 0,
    top3: 0,
    p50: 0,
    p90: 0,
    failures: [],
  };
  const latencies: number[] = [];
  // one untimed warm-up so the first case doesn't pay for loading the prompt cache
  await smartSearch('warm up').catch(() => {});
  for (const c of CASES) {
    rec.calls = [];
    const t = performance.now();
    const res = await smartSearch(c.query);
    latencies.push(performance.now() - t);
    const first = rec.calls[0];
    const raw = (first?.raw ?? {}) as Record<string, unknown>;
    if (res.mode === 'fallback') row.fallbacks++;
    if (first && !first.error && rec.calls.length === 1 && res.mode === 'ai') row.validFirstTry++;
    let all = true;
    for (const f of ['category', 'listingType', 'minPrice', 'maxPrice'] as const) {
      const ok = norm(raw[f] ?? null) === c[f];
      if (ok) row.fieldAcc[f]++;
      else all = false;
    }
    if (all) row.allFields++;
    const top = res.items.slice(0, 3).map((i) => i.title.toLowerCase());
    const hit = top.some((t) => c.expect.some((e) => t.includes(e.toLowerCase())));
    if (hit) row.top3++;
    if (!all || !hit) {
      // For a fallback, say why: a provider error (e.g. HTTP 503), invalid JSON twice, or the deadline.
      const errors = rec.calls.map((x) => x.error?.replace(/\s+/g, ' ').slice(0, 140)).filter(Boolean);
      const answer =
        res.mode === 'fallback'
          ? `fell back to keyword search (${errors.join('; ') || `no valid answer within ${config.ai.timeoutMs / 1000} s`})`
          : JSON.stringify(raw);
      row.failures.push(
        `"${c.query}" → ${answer}${hit ? '' : ` · top 3: ${res.items.slice(0, 3).map((i) => i.title.slice(0, 30)).join(' | ') || '(none)'}`}`,
      );
    }
    process.stdout.write(hit ? '.' : 'x');
    // the free Gemini tier allows ~10 requests a minute; pace so 429s don't count as model errors
    if (provider.name === 'gemini') await new Promise((r) => setTimeout(r, 7000));
  }
  process.stdout.write('\n');
  row.p50 = pct(latencies, 50);
  row.p90 = pct(latencies, 90);
  return row;
}

const providers: ChatProvider[] = [new OpenAICompatibleChat(config.ai.llmBaseUrl, config.ai.llmModel, config.ai.llmApiKey)];
if (config.ai.geminiApiKey) providers.push(new GeminiChat(config.ai.geminiApiKey, config.ai.geminiModel));

const rows: Row[] = [];
for (const p of providers) {
  if (!(await p.health(AbortSignal.timeout(3000)))) {
    console.log(`skipping ${p.name} (${p.model}): not reachable`);
    continue;
  }
  console.log(`benchmarking ${p.name} (${p.model}) on ${CASES.length} queries`);
  rows.push(await run(p));
}

const f = (x: number, n: number) => `${x}/${n} (${Math.round((100 * x) / n)}%)`;
const md = `# Benchmark: natural-language search, local vs hosted

Measured ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC on ${os.cpus()[0]?.model.trim()} (${os.cpus().length} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB RAM, no GPU), ${CASES.length} fixed queries (\`api/src/scripts/benchmark.ts\`).
Embeddings are local (${config.ai.embeddingsModel}) in every run, so only the chat model differs.

| Provider | Model | Valid JSON, first try | Fell back | Category | Listing type | Min price | Max price | All 4 filters right | Expected item in top 3 | Latency p50 | Latency p90 |
|---|---|---|---|---|---|---|---|---|---|---|---|
${rows
  .map(
    (r) =>
      `| ${r.provider} | ${r.model} | ${f(r.validFirstTry, r.n)} | ${r.fallbacks} | ${f(r.fieldAcc.category, r.n)} | ${f(r.fieldAcc.listingType, r.n)} | ${f(r.fieldAcc.minPrice, r.n)} | ${f(r.fieldAcc.maxPrice, r.n)} | ${f(r.allFields, r.n)} | ${f(r.top3, r.n)} | ${(r.p50 / 1000).toFixed(1)} s | ${(r.p90 / 1000).toFixed(1)} s |`,
  )
  .join('\n')}

Latency is the whole \`/search/smart\` pipeline (model call + query embedding + pgvector ranking).
All four filter columns score the model's raw answer, before the app's checks. The app then drops a category the embedding index disagrees with and a price that isn't written in the query, takes the listing type from the query's words, and turns a single amount into one bound on the side the words say ("under" = max). That is why "top 3" can be right when a filter was wrong.
Two of those checks were written after a query in this set failed: the listing-type check after "old coins to bid on" came back "fixed" (top 3 was 19/20 before it), and the one-amount rule after "red leather sofa under 50k" came back with min and max both 50000. The prompt's worked examples are not benchmark queries.

${rows
  .map((r) => `## Misses: ${r.provider} (${r.model})\n\n${r.failures.length ? r.failures.map((x) => `- ${x}`).join('\n') : 'None.'}`)
  .join('\n\n')}
`;
await fs.writeFile(path.join(REPO_ROOT, 'docs', 'benchmark.md'), md);
console.log(md);
await pool.end();
