import { migrate } from '../db/migrate.js';
import { pool } from '../db/pool.js';
import { backfillEmbeddings } from '../services/ai/embeddings.service.js';
import { isEmpty, seedDemo } from '../seed/seed.js';

// Seeds an empty database. To start over (fresh short auctions), use `npm run db:reset`.
await migrate();
if (await isEmpty()) {
  await seedDemo();
  await backfillEmbeddings().catch((err) => console.warn(`embeddings skipped: ${(err as Error).message}`));
} else {
  console.log('database already has data; run `npm run db:reset` to wipe and re-seed');
}
await pool.end();
