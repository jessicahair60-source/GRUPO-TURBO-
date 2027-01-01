import pg from 'pg';
import bcrypt from 'bcryptjs';
import { logger } from './logger.js';

const { Pool } = pg;

let _pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!_pool) {
    _pool = new Pool({
      connectionString: process.env['DATABASE_URL'],
      keepAlive: true,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      max: 20,
    });
  }
  return _pool;
}

export async function query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> {
  const res = await getPool().query(sql, params);
  return res.rows as T[];
}

export async function queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined> {
  const res = await getPool().query(sql, params);
  return res.rows[0] as T | undefined;
}

export async function queryRun(sql: string, params?: unknown[]): Promise<{ rowCount: number; rows: Record<string, unknown>[] }> {
  const res = await getPool().query(sql, params);
  return { rowCount: res.rowCount ?? 0, rows: res.rows };
}

async function addFkIfNotExists(pool: pg.Pool, name: string, table: string, column: string, refTable: string, refColumn: string): Promise<void> {
  try {
    await pool.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} FOREIGN KEY (${column}) REFERENCES ${refTable}(${refColumn}) ON DELETE CASCADE`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('already exists') || msg.includes('duplicate constraint')) return;
    throw err;
  }
}

export async function initSchema(): Promise<void> {
  const pool = getPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tenants (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      plan TEXT NOT NULL DEFAULT 'active',
      stripe_customer_id TEXT DEFAULT NULL,
      stripe_subscription_id TEXT DEFAULT NULL,
      subscription_status TEXT NOT NULL DEFAULT 'pending',
      subscription_ends_at TEXT DEFAULT NULL,
      trial_started_at TEXT DEFAULT NULL,
      trial_dispatches INTEGER NOT NULL DEFAULT 0,
      phone TEXT DEFAULT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS settings (
      tenant_id INTEGER NOT NULL DEFAULT 1,
      key TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (tenant_id, key)
    )
  `);

  const ownerEmail = (process.env['OWNER_EMAIL'] || 'jessicahair60@gmail.com').toLowerCase();
  const ownerExists = await queryOne('SELECT id FROM tenants WHERE email = $1', [ownerEmail]);
  if (!ownerExists) {
    const ownerHash = bcrypt.hashSync('32371067', 8);
    const res = await pool.query(
      "INSERT INTO tenants (name, email, password_hash, plan, subscription_status) VALUES ($1,$2,$3,'active','active') RETURNING id",
      ['JESSICA', ownerEmail, ownerHash]
    );
    const newOwnerId = (res.rows[0] as { id: number }).id;
    await insertDefaultSettings(newOwnerId);
    logger.info('Owner account seeded: ' + ownerEmail);
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS groups (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      name TEXT NOT NULL,
      whatsapp_id TEXT NOT NULL,
      active INTEGER DEFAULT 1,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(tenant_id, whatsapp_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      content TEXT NOT NULL DEFAULT '',
      active INTEGER DEFAULT 1,
      is_ai_generated INTEGER DEFAULT 0,
      send_hour INTEGER DEFAULT NULL,
      send_minute INTEGER DEFAULT 0,
      send_days TEXT DEFAULT NULL,
      group_ids TEXT DEFAULT NULL,
      media_paths TEXT DEFAULT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS logs (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      group_id INTEGER,
      group_name TEXT NOT NULL,
      message_id INTEGER,
      message_preview TEXT NOT NULL,
      status TEXT NOT NULL,
      error_message TEXT,
      sent_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS delivery_locks (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      group_id INTEGER NOT NULL,
      message_id INTEGER NOT NULL,
      execution_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'sending',
      attempts INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, group_id, message_id, execution_key)
    )
  `);

  try {
    await pool.query(`ALTER TABLE delivery_locks ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 1`);
  } catch { /* column exists */ }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS rotation_state (
      tenant_id INTEGER NOT NULL DEFAULT 1,
      group_id INTEGER NOT NULL,
      last_message_index INTEGER DEFAULT -1,
      PRIMARY KEY (tenant_id, group_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS http_sessions (
      sid TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      expires_at BIGINT NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS signup_rate (
      id SERIAL PRIMARY KEY,
      ip TEXT NOT NULL,
      phone TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`DELETE FROM signup_rate WHERE created_at < NOW() - INTERVAL '7 days'`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL,
      token TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`DELETE FROM password_reset_tokens WHERE expires_at < NOW()`);

  // ── Media file persistence (idempotent) ──────────────────────────────────
  // Stores uploaded file content as base64 so media survives redeploys.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_files (
      path       TEXT PRIMARY KEY,
      tenant_id  INTEGER NOT NULL DEFAULT 1,
      data       TEXT NOT NULL,
      mime_type  TEXT NOT NULL DEFAULT 'application/octet-stream',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_media_files_tenant ON media_files (tenant_id)`);

  // ── Multi-block sequences (idempotent) ────────────────────────────────────
  try { await pool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS blocks JSONB`); } catch { /* already exists */ }

  // ── Performance indexes (idempotent) ──────────────────────────────────────
  // All hot query paths filter by tenant_id; these indexes avoid full-table scans
  // at scale. logs table also benefits from sent_at for time-range filters.
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_groups_tenant   ON groups   (tenant_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_messages_tenant ON messages (tenant_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_logs_tenant     ON logs     (tenant_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_logs_sent_at    ON logs     (sent_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_settings_tenant ON settings (tenant_id)`);

  // Pool-level error handler prevents unhandled promise rejections on
  // idle-connection errors (e.g. Neon serverless drops idle connections).
  pool.on('error', (err) => {
    logger.error({ err }, 'PostgreSQL pool idle-connection error');
  });

  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_modules (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      cover_image TEXT DEFAULT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_lessons (
      id SERIAL PRIMARY KEY,
      module_id INTEGER NOT NULL,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      video_url TEXT DEFAULT NULL,
      video_type TEXT NOT NULL DEFAULT 'upload',
      cover_image TEXT DEFAULT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_modules_tenant ON member_modules (tenant_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_lessons_module ON member_lessons (module_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_lessons_tenant ON member_lessons (tenant_id)`);

  // ── Foreign key integrity constraints (soft enforcement, idempotent) ──
  // These cascade deletes ensure child rows are cleaned up when a parent is removed,
  // preventing orphaned records and data integrity issues across all tables.
  await addFkIfNotExists(pool, 'fk_groups_tenant', 'groups', 'tenant_id', 'tenants', 'id');
  await addFkIfNotExists(pool, 'fk_messages_tenant', 'messages', 'tenant_id', 'tenants', 'id');
  await addFkIfNotExists(pool, 'fk_logs_tenant', 'logs', 'tenant_id', 'tenants', 'id');
  await addFkIfNotExists(pool, 'fk_settings_tenant', 'settings', 'tenant_id', 'tenants', 'id');
  await addFkIfNotExists(pool, 'fk_rotation_tenant', 'rotation_state', 'tenant_id', 'tenants', 'id');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_session_backups (
      tenant_id INTEGER PRIMARY KEY,
      archive TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await addFkIfNotExists(pool, 'fk_sessions_tenant', 'whatsapp_session_backups', 'tenant_id', 'tenants', 'id');
  await addFkIfNotExists(pool, 'fk_lessons_module', 'member_lessons', 'module_id', 'member_modules', 'id');
  await addFkIfNotExists(pool, 'fk_lessons_tenant', 'member_lessons', 'tenant_id', 'tenants', 'id');
  await addFkIfNotExists(pool, 'fk_modules_tenant', 'member_modules', 'tenant_id', 'tenants', 'id');
  await addFkIfNotExists(pool, 'fk_password_reset_tenant', 'password_reset_tokens', 'tenant_id', 'tenants', 'id');

  // ── Member Area: Categories + Progress ────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_categories (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  try { await pool.query(`ALTER TABLE member_modules ADD COLUMN IF NOT EXISTS category_id INTEGER DEFAULT NULL`); } catch {}

  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_progress (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL,
      lesson_id INTEGER NOT NULL,
      completed_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(tenant_id, lesson_id)
    )
  `);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_categories_tenant ON member_categories (tenant_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_progress_tenant   ON member_progress (tenant_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_progress_lesson   ON member_progress (lesson_id)`);

  await addFkIfNotExists(pool, 'fk_categories_tenant', 'member_categories', 'tenant_id', 'tenants', 'id');
  await addFkIfNotExists(pool, 'fk_progress_lesson',   'member_progress',   'lesson_id', 'member_lessons', 'id');

  await insertDefaultSettings(1);

  logger.info('Database initialized');
}

export async function insertDefaultSettings(tenantId: number): Promise<void> {
  const defaults: Record<string, string> = {
    interval_minutes: '60',
    ai_api_key: '',
    ai_theme: 'dicas de saúde e bem-estar',
    ai_max_chars: '500',
    ai_enabled: 'false',
    scheduler_enabled: 'true',
  };
  for (const [k, v] of Object.entries(defaults)) {
    await queryRun(
      'INSERT INTO settings (tenant_id, key, value) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [tenantId, k, v]
    );
  }
}

export async function getSetting(key: string, tenantId: number = 1): Promise<string> {
  const row = await queryOne<{ value: string }>(
    'SELECT value FROM settings WHERE tenant_id = $1 AND key = $2',
    [tenantId, key]
  );
  return row?.value ?? '';
}

export async function setSetting(key: string, value: string, tenantId: number = 1): Promise<void> {
  await queryRun(
    'INSERT INTO settings (tenant_id, key, value) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, key) DO UPDATE SET value = $3',
    [tenantId, key, value]
  );
}

export interface Tenant {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  plan: string;
  created_at: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string;
  subscription_ends_at: string | null;
  trial_started_at: string | null;
  trial_dispatches: number;
  phone: string | null;
}

export interface Group {
  id: number;
  tenant_id: number;
  name: string;
  whatsapp_id: string;
  active: number;
  created_at: string;
}

export interface Message {
  id: number;
  tenant_id: number;
  content: string;
  active: number;
  is_ai_generated: number;
  send_hour: number | null;
  send_minute: number;
  send_days: string | null;
  group_ids: string | null;
  media_paths: string | null;
  blocks: unknown | null;
  created_at: string;
}

export interface Log {
  id: number;
  tenant_id: number;
  group_id: number | null;
  group_name: string;
  message_id: number | null;
  message_preview: string;
  status: string;
  error_message: string | null;
  sent_at: string;
}

export interface RotationState {
  tenant_id: number;
  group_id: number;
  last_message_index: number;
}
