import { query, queryOne, queryRun, getPool } from './db.js';
import { logger } from './logger.js';

const MAX_LOG_ROWS = 10_000;
const MAX_BACKUPS = 7;

export interface BackupMeta {
  id: number;
  created_at: string;
  size_bytes: number;
  label: string;
}

export async function ensureBackupTable(): Promise<void> {
  await getPool().query(`
    CREATE TABLE IF NOT EXISTS system_backups (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      label TEXT NOT NULL DEFAULT 'auto',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      data TEXT NOT NULL
    )
  `);
}

export async function createBackup(label = 'auto'): Promise<number> {
  await ensureBackupTable();

  const [tenants, groups, messages, settings, rotationState, recentLogs] = await Promise.all([
    query('SELECT id, name, email, plan, subscription_status, subscription_ends_at, trial_started_at, trial_dispatches, phone, created_at FROM tenants ORDER BY id'),
    query('SELECT * FROM groups ORDER BY tenant_id, id'),
    query('SELECT * FROM messages ORDER BY tenant_id, id'),
    query('SELECT * FROM settings ORDER BY tenant_id, key'),
    query('SELECT * FROM rotation_state'),
    query(`SELECT * FROM logs ORDER BY sent_at DESC LIMIT ${MAX_LOG_ROWS}`),
  ]);

  const payload = JSON.stringify({
    version: 2,
    created_at: new Date().toISOString(),
    label,
    tables: { tenants, groups, messages, settings, rotation_state: rotationState, logs: recentLogs },
  });

  const sizeBytes = Buffer.byteLength(payload, 'utf8');

  const res = await queryRun(
    'INSERT INTO system_backups (label, size_bytes, data) VALUES ($1, $2, $3) RETURNING id',
    [label, sizeBytes, payload]
  );
  const newId = res.rows[0]?.['id'] as number;

  // Prune old backups — keep only MAX_BACKUPS
  await queryRun(`
    DELETE FROM system_backups WHERE id NOT IN (
      SELECT id FROM system_backups ORDER BY created_at DESC LIMIT ${MAX_BACKUPS}
    )
  `);

  logger.info({ id: newId, label, sizeBytes }, 'Database backup created');
  return newId;
}

export async function listBackups(): Promise<BackupMeta[]> {
  await ensureBackupTable();
  return query<BackupMeta>(
    'SELECT id, created_at, size_bytes, label FROM system_backups ORDER BY created_at DESC LIMIT 20'
  );
}

export async function getBackupData(id: number): Promise<string | null> {
  await ensureBackupTable();
  const row = await queryOne<{ data: string }>('SELECT data FROM system_backups WHERE id = $1', [id]);
  return row?.data ?? null;
}

export async function getLatestBackupData(): Promise<{ data: string; meta: BackupMeta } | null> {
  await ensureBackupTable();
  const row = await queryOne<BackupMeta & { data: string }>(
    'SELECT id, created_at, size_bytes, label, data FROM system_backups ORDER BY created_at DESC LIMIT 1'
  );
  if (!row) return null;
  const { data, ...meta } = row;
  return { data, meta };
}
