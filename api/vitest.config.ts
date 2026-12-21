import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Load the repo-root .env (if any) before anything imports src/config.ts, so TEST_DATABASE_URL is known.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(repoRoot, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const TEST_DATABASE_URL = (process.env.TEST_DATABASE_URL ??=
  'postgres://postgres:postgres@localhost:5432/marketplace_test');

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // One shared test database: files run one after another (tests inside a file are sequential too).
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
    globalSetup: ['test/global-setup.ts'], // creates the test database if it is missing
    setupFiles: ['test/setup.ts'],
    env: {
      TEST_DATABASE_URL,
      // AI calls give up quickly in tests (the fakes that hang honour the abort signal).
      AI_TIMEOUT_MS: '500',
    },
  },
});
