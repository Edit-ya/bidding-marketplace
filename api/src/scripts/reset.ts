import { dropAll, migrate } from '../db/migrate.js';
import { pool } from '../db/pool.js';
import { backfillEmbeddings } from '../services/ai/embeddings.service.js';
import { seedDemo } from '../seed/seed.js';

// Wipes the database and loads fresh demo data (auction end times are relative to now).
await dropAll();
await migrate();
await seedDemo();
await backfillEmbeddings().catch((err) => console.warn(`embeddings skipped: ${(err as Error).message}`));
await pool.end();
