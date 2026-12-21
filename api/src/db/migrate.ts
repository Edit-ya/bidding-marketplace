import fs from 'node:fs/promises';
import path from 'node:path';
import { API_ROOT } from '../config.js';
import { pool } from './pool.js';

const MIGRATIONS_DIR = path.join(API_ROOT, 'migrations');

/** Applies every migrations/*.sql file not yet recorded, in name order, each in its own transaction. */
export async function migrate(log = console.log): Promise<void> {
  const client = await pool.connect();
  try {
    // one migrator at a time, even with several API instances starting together
    await client.query('select pg_advisory_lock(727001)');
    await client.query(`create table if not exists schema_migrations (
      name text primary key, applied_at timestamptz not null default now())`);
    const applied = new Set(
      (await client.query<{ name: string }>('select name from schema_migrations')).rows.map((r) => r.name),
    );
    const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into schema_migrations (name) values ($1)', [file]);
        await client.query('commit');
        log(`migrated ${file}`);
      } catch (err) {
        await client.query('rollback');
        throw new Error(`migration ${file} failed: ${(err as Error).message}`);
      }
    }
  } finally {
    await client.query('select pg_advisory_unlock(727001)').catch(() => {});
    client.release();
  }
}

/** Drops everything (used by tests and `npm run db:reset`). */
export async function dropAll(): Promise<void> {
  await pool.query('drop schema public cascade; create schema public;');
}
