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

// Warm the chat model's prompt cache so the first real search is not the slowest one.
parseQuery('warm up').catch(() => console.warn(`ai: chat model (${config.ai.provider}) not reachable yet; smart search will fall back`));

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
