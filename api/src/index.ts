import { createApp } from './app.js';
import { config } from './config.js';
import { migrate } from './db/migrate.js';
import { pool } from './db/pool.js';
import { embedProductsInBackground } from './services/ai/embeddings.service.js';
import { parseQuery } from './services/ai/search.service.js';
import { startCloser } from './services/bidding.service.js';
import { liveHub } from './services/events.service.js';
import { isEmpty, seedDemo } from './seed/seed.js';

await migrate();
if (config.seedOnBoot && (await isEmpty())) await seedDemo();

await liveHub.start();
const stopCloser = startCloser(); // closes due auctions every second, starting now
embedProductsInBackground(); // fills in any missing vectors; never blocks startup

/**
 * Warm the chat model's prompt cache so the first real search is not the slowest one. A local model
 * may still be downloading or loading (the llm container's first start), so keep trying until it
 * answers; the warm-up gets a long deadline because the first, uncached prompt is the slow one.
 */
async function warmUpChat() {
  const giveUpAt = Date.now() + 30 * 60_000;
  for (let attempt = 0; ; attempt++) {
    try {
      await parseQuery('warm up', { timeoutMs: 120_000 });
      if (attempt > 0) console.log(`ai: chat model (${config.ai.provider}) is ready`);
      return;
    } catch {
      if (attempt === 0) console.warn(`ai: chat model (${config.ai.provider}) not ready yet; smart search falls back until it is`);
      if (config.ai.provider !== 'local' || Date.now() > giveUpAt) return;
      await new Promise((r) => setTimeout(r, 5_000).unref());
    }
  }
}
void warmUpChat();

const server = createApp().listen(config.port, () => {
  console.log(`api listening on http://localhost:${config.port}`);
});

async function shutdown() {
  stopCloser();
  await liveHub.stop();
  server.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
