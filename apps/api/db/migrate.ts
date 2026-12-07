/**
 * Plain-SQL migration runner. Run with: pnpm --filter @audit/api migrate (tsx db/migrate.ts)
 *
 * - Connects as audit_migrator (DATABASE_MIGRATION_URL), the role that owns all tables.
 * - Applies db/migrations/NNNN_name.sql in numeric order, each in its own transaction.
 * - Records filename + sha256 in schema_migrations; refuses to run if an applied file changed.
 * - A session-level advisory lock prevents two runners from overlapping.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const MIGRATIONS_DIR = join(__dirname, 'migrations');
const FILE_RE = /^(\d{4})_[a-z0-9_]+\.sql$/;
// Arbitrary fixed 64-bit key identifying "audit migrations" for pg_advisory_lock.
const LOCK_KEY = '727274001';

const log = (msg: string) => console.log(`[migrate] ${msg}`);

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function listMigrations(): Array<{ name: string; sql: string; checksum: string }> {
  const names = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort(); // 4-digit prefix => lexical order equals numeric order
  const seen = new Set<string>();
  return names.map((name) => {
    const m = FILE_RE.exec(name);
    if (!m) throw new Error(`Bad migration filename "${name}" (expected NNNN_name.sql)`);
    if (seen.has(m[1])) throw new Error(`Duplicate migration number ${m[1]}`);
    seen.add(m[1]);
    // Normalise line endings so Windows checkouts do not change the checksum.
    const sql = readFileSync(join(MIGRATIONS_DIR, name), 'utf8').replace(/\r\n/g, '\n');
    return { name, sql, checksum: sha256(sql) };
  });
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_MIGRATION_URL;
  if (!url) throw new Error('DATABASE_MIGRATION_URL is not set');

  const files = listMigrations();
  const client = new Client({ connectionString: url });
  await client.connect();

  try {
    log('acquiring advisory lock');
    await client.query('SELECT pg_advisory_lock($1::bigint)', [LOCK_KEY]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   text PRIMARY KEY,
        checksum   text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    // Default privileges would hand audit_app arwd on this bookkeeping table; the runtime role must not be able to edit checksums.
    await client.query('REVOKE ALL ON schema_migrations FROM audit_app');

    const { rows } = await client.query<{ filename: string; checksum: string }>(
      'SELECT filename, checksum FROM schema_migrations',
    );
    const applied = new Map(rows.map((r) => [r.filename, r.checksum]));

    // Verify every applied file first, before changing anything.
    for (const f of files) {
      const prev = applied.get(f.name);
      if (prev !== undefined && prev !== f.checksum) {
        throw new Error(
          `Checksum mismatch for already-applied migration ${f.name}. ` +
            'Never edit an applied migration; add a new one.',
        );
      }
    }
    for (const name of applied.keys()) {
      if (!files.some((f) => f.name === name)) {
        throw new Error(`Applied migration ${name} is missing from ${MIGRATIONS_DIR}`);
      }
    }

    let count = 0;
    for (const f of files) {
      if (applied.has(f.name)) {
        log(`skip   ${f.name} (already applied)`);
        continue;
      }
      log(`apply  ${f.name}`);
      try {
        await client.query('BEGIN');
        await client.query(f.sql);
        await client.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [
          f.name,
          f.checksum,
        ]);
        await client.query('COMMIT');
        count++;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw new Error(`Migration ${f.name} failed and was rolled back: ${(err as Error).message}`);
      }
    }
    log(count === 0 ? 'database is up to date' : `applied ${count} migration(s)`);
  } finally {
    // Closing the connection also releases the session-level advisory lock.
    await client.end();
  }
}

main().catch((err) => {
  console.error(`[migrate] ERROR: ${(err as Error).message}`);
  process.exit(1);
});
