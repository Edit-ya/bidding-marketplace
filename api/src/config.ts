import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// src/config.ts and dist/config.js both sit one level below the api package root.
export const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.resolve(API_ROOT, '..');

const env = process.env;
const isTest = env.NODE_ENV === 'test' || env.VITEST === 'true';

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  isTest,
  isProduction: env.NODE_ENV === 'production',
  port: int(env.PORT, 4000),
  databaseUrl: (isTest ? env.TEST_DATABASE_URL : env.DATABASE_URL) ?? 'postgres://postgres:postgres@localhost:5432/marketplace',
  // Without JWT_SECRET, production picks a random secret per start (sessions end on restart) rather than
  // a well-known default anyone could sign an admin token with.
  jwtSecret: env.JWT_SECRET || (env.NODE_ENV === 'production' ? randomBytes(32).toString('hex') : 'dev-only-secret-change-me'),
  seedOnBoot: (env.SEED_ON_BOOT ?? 'true') === 'true',

  ai: {
    provider: (env.AI_PROVIDER ?? 'local') as 'local' | 'gemini',
    timeoutMs: int(env.AI_TIMEOUT_MS, 8000),
    llmBaseUrl: env.LLM_BASE_URL ?? 'http://localhost:8080/v1',
    llmModel: env.LLM_MODEL ?? 'qwen2.5-1.5b-instruct',
    llmApiKey: env.LLM_API_KEY ?? '',
    embeddingsProvider: (env.EMBEDDINGS_PROVIDER ?? 'local') as 'local' | 'gemini',
    embeddingsModel: env.EMBEDDINGS_MODEL ?? 'Xenova/all-MiniLM-L6-v2',
    modelsDir: path.resolve(REPO_ROOT, env.MODELS_DIR ?? './models'),
    geminiApiKey: env.GEMINI_API_KEY ?? '',
    geminiModel: env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
    geminiEmbedModel: env.GEMINI_EMBED_MODEL ?? 'gemini-embedding-001',
  },

  auction: {
    antiSnipeWindowSeconds: 120,
    antiSnipeExtensionSeconds: 120,
    closerIntervalMs: 1000,
  },
};
