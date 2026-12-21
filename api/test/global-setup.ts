import pg from 'pg';

/** Creates the test database if it doesn't exist yet, so `npm test` needs nothing but a running Postgres. */
export default async function createTestDatabase() {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  const name = decodeURIComponent(url.pathname.slice(1));
  url.pathname = '/postgres';
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [name]);
    if (!rowCount) await client.query(`create database "${name.replace(/"/g, '""')}"`);
  } finally {
    await client.end();
  }
}
