import mysql from 'mysql2/promise';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { migrations } from './migrations.js';

const LOCK_NAME = 'mailflow_schema_migrations';

/**
 * Applies pending migrations. Safe to call from several processes at once
 * (API and worker both boot it): a MySQL named lock serialises the runners,
 * and the second one simply finds nothing left to do.
 */
export async function runMigrations(): Promise<void> {
  const conn = await mysql.createConnection({ uri: env.DATABASE_URL, timezone: 'Z' });
  try {
    await conn.query("SET time_zone = '+00:00'");
    const [lockRows] = await conn.query<mysql.RowDataPacket[]>('SELECT GET_LOCK(?, 30) AS acquired', [LOCK_NAME]);
    if (lockRows[0]?.acquired !== 1) throw new Error('Timed out waiting for the migration lock');

    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INT UNSIGNED NOT NULL PRIMARY KEY,
      name       VARCHAR(200) NOT NULL,
      applied_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB`);

    const [appliedRows] = await conn.query<mysql.RowDataPacket[]>('SELECT version FROM schema_migrations');
    const applied = new Set(appliedRows.map((r) => Number(r.version)));

    for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
      if (applied.has(migration.version)) continue;
      // DDL auto-commits in MySQL, so statements are made idempotent (IF NOT EXISTS)
      // rather than relying on a transaction that would not actually protect us.
      for (const statement of migration.statements) await conn.query(statement);
      await conn.query('INSERT INTO schema_migrations (version, name) VALUES (?, ?)', [migration.version, migration.name]);
      logger.info({ version: migration.version, name: migration.name }, 'migration applied');
    }
  } finally {
    await conn.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]).catch(() => undefined);
    await conn.end();
  }
}
