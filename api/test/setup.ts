import { afterAll } from 'vitest';
import { pool } from '../src/db/pool.js';
import { setProviders } from '../src/services/ai/index.js';
import { closeServer, offlineChat, offlineEmbedder } from './helpers.js';

// Runs before every test file (each file gets its own module graph, so its own pool and server).

// No test may reach a real model or download one: admin edits start a background re-embed, for example.
// AI tests install their own fakes on top of these.
setProviders({ chat: offlineChat, embedder: offlineEmbedder });

// Registered first, so it runs after the file's own afterAll hooks (after-hooks run in reverse order).
afterAll(async () => {
  await closeServer();
  await pool.end();
});
