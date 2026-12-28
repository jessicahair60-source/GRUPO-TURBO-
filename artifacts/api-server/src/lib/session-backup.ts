/**
 * WhatsApp session persistence markers via PostgreSQL for Evolution API.
 *
 * Since Evolution API manages its own session storage and database,
 * we do not need to backup or restore binary Chromium directories.
 * Instead, we use simple database markers to keep track of which
 * tenants have active sessions.
 */
import { getPool, queryOne, queryRun } from './db.js';
import { logger } from './logger.js';

export async function ensureSessionBackupTable(): Promise<void> {
  await getPool().query(`
    CREATE TABLE IF NOT EXISTS whatsapp_session_backups (
      tenant_id INTEGER PRIMARY KEY,
      archive TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export function hasLocalSession(tenantId: number): boolean {
  // Evolution API doesn't use local files
  return false;
}

export function hasIndexedDb(tenantId: number): boolean {
  // Evolution API doesn't use local files
  return false;
}

/**
 * Saves a mock session marker in the database to indicate the tenant has an active session.
 */
export async function backupSession(tenantId: number): Promise<void> {
  try {
    await ensureSessionBackupTable();
    await queryRun(
      `INSERT INTO whatsapp_session_backups (tenant_id, archive, size_bytes, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (tenant_id) DO UPDATE SET updated_at = NOW()`,
      [tenantId, 'evolution_mock_session', 22]
    );
    logger.info({ tenantId }, 'Evolution API session marker saved to PostgreSQL');
  } catch (err) {
    logger.warn({ err, tenantId }, 'Failed to backup Evolution API session marker');
  }
}

/**
 * Restore checks if the mock session marker exists in PostgreSQL.
 */
export async function restoreSession(tenantId: number): Promise<boolean> {
  try {
    await ensureSessionBackupTable();
    const row = await queryOne<{ archive: string }>(
      'SELECT archive FROM whatsapp_session_backups WHERE tenant_id = $1',
      [tenantId]
    );
    if (!row) return false;
    logger.info({ tenantId }, 'WhatsApp Evolution API session marker found in PostgreSQL');
    return true;
  } catch (err) {
    logger.warn({ err, tenantId }, 'Failed to restore WhatsApp session marker from PostgreSQL');
    return false;
  }
}

/**
 * Saves a mock session marker, same as backupSession.
 */
export async function backupSessionFromCopy(tenantId: number): Promise<void> {
  await backupSession(tenantId);
}

export async function deleteSessionBackup(tenantId: number): Promise<void> {
  try {
    await ensureSessionBackupTable();
    await queryRun('DELETE FROM whatsapp_session_backups WHERE tenant_id = $1', [tenantId]);
    logger.info({ tenantId }, 'WhatsApp Evolution API session marker deleted from PostgreSQL');
  } catch (err) {
    logger.warn({ err, tenantId }, 'Failed to delete session marker');
  }
}
