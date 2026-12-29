import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

// Usage: yarn seed [rows]    (default 5,000,000)
async function main() {
  const rows = Number(process.argv[2] ?? process.env.SEED_ROWS ?? 5_000_000);
  if (!Number.isInteger(rows) || rows < 1)
    throw new Error('rows must be a positive integer');

  const client = new Client({
    connectionString:
      process.env.DATABASE_URL ??
      'postgres://postgres:example@localhost:5432/postgres',
  });
  await client.connect();
  const sql = readFileSync(join(__dirname, '..', 'db', 'seed.sql'), 'utf8');

  console.log(`Seeding ${rows.toLocaleString()} rows...`);
  const t0 = Date.now();
  // `rows` is validated as an integer above, so inlining it is safe.
  await client.query(sql.replaceAll('$1::int', String(rows)));
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await client.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
