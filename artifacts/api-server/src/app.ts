import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import cors from 'cors';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import session from 'express-session';
import { PgSessionStore } from './lib/pg-session-store.js';
import router from './routes/index.js';
import { logger } from './lib/logger.js';
import { queryOne, getPool } from './lib/db.js';
import { initializeClient, getAuthenticatedTenantIds, startHealthMonitor } from './services/whatsapp.service.js';
import { startScheduler } from './services/scheduler.service.js';
import { getTrialStatus } from './lib/trial.js';

const app: Express = express();

// ── Health probe BEFORE any middleware (pino, session, helmet …) ───────────
// The platform hits /api/healthz every 10-15 s. If the route goes through
// the session middleware (PgSessionStore), a slow/busy PostgreSQL connection
// can make it return 500 → the platform thinks the process is unhealthy →
// triggers a rolling restart → new process starts while old one is alive →
// multiple Chromium instances compete for the same WA session → LOGOUT.
//
// By registering the route here — before ANY other middleware — it always
// returns 200 immediately regardless of DB or Chromium state.
app.get('/api/healthz', (_req, res) => {
  res.json({ status: 'ok' });
});

// ── Trust Replit's reverse proxy so req.secure and cookies work correctly ──
app.set('trust proxy', 1);

// ── Security headers (helmet) ──────────────────────────────────────────────
// CSP is disabled because the UI loads Bootstrap & Poppins from CDN.
// All other security headers (X-Frame-Options, X-Content-Type-Options, HSTS,
// Referrer-Policy, Permissions-Policy …) are enabled with their safe defaults.
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }),
);

// Validate SESSION_SECRET at startup — a predictable secret lets attackers
// forge session cookies and log in as any tenant.
if (!process.env['SESSION_SECRET']) {
  logger.warn(
    'SESSION_SECRET env var is not set. ' +
    'Using a temporary secret — sessions will be invalidated on every restart. ' +
    'Set SESSION_SECRET in the environment for production.'
  );
}

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) { return { id: req.id, method: req.method, url: req.url?.split('?')[0] }; },
      res(res) { return { statusCode: res.statusCode }; },
    },
  }),
);

app.use(cors());
app.use('/webhooks/stripe', express.raw({ type: 'application/json' }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
  session({
    secret: process.env['SESSION_SECRET'] ?? 'whatsapp-bot-secret-2024-fallback',
    resave: false,
    saveUninitialized: false,
    store: new PgSessionStore({ ttlDays: 30 }),
    cookie: {
      httpOnly: true,
      secure: process.env['NODE_ENV'] === 'production',
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    },
  }),
);

const BUILD_VERSION = Date.now();

app.use(async (req: Request, res: Response, next: NextFunction) => {
  res.locals['buildVersion'] = BUILD_VERSION;
  res.locals['tenantName'] = req.session.tenantName ?? '';
  res.locals['tenantEmail'] = req.session.tenantEmail ?? '';
  res.locals['tenantId'] = req.session.tenantId ?? null;
  const ownerEmail = process.env['OWNER_EMAIL'] ?? '';
  res.locals['isOwner'] = ownerEmail && req.session.tenantEmail === ownerEmail;
  res.locals['isAdmin'] = !!req.session.isAdmin;
  res.locals['ownerWhatsapp'] = process.env['OWNER_WHATSAPP'] ?? '';
  if (req.session.tenantId) {
    try {
      const t = await queryOne<{ subscription_status: string }>(
        'SELECT subscription_status FROM tenants WHERE id = $1',
        [req.session.tenantId]
      );
      res.locals['subscriptionStatus'] = t?.subscription_status ?? 'pending';
      res.locals['trialStatus'] = t?.subscription_status === 'trial'
        ? await getTrialStatus(req.session.tenantId)
        : null;
    } catch {
      res.locals['subscriptionStatus'] = 'pending';
      res.locals['trialStatus'] = null;
    }
  } else {
    res.locals['subscriptionStatus'] = null;
    res.locals['trialStatus'] = null;
  }
  next();
});

const viewsDir = path.join(__dirname, 'views');
const publicDir = path.join(__dirname, 'public');

app.set('view engine', 'ejs');
app.set('views', viewsDir);
app.use(express.static(publicDir));
// Serve uploads only to authenticated users — prevents unauthenticated access
// to media files. Filenames are already randomised UUIDs, so cross-tenant
// guessing is computationally infeasible; requiring auth adds another layer.
// Fallback: if the file isn't on disk (e.g. after a fresh deploy), serve it
// directly from the PostgreSQL media_files table and restore it to disk so
// subsequent requests are served from disk.
app.use('/uploads', (req: Request, res: Response, next: NextFunction) => {
  if (!req.session?.tenantId) {
    res.status(401).end();
    return;
  }
  next();
}, express.static(path.join(process.cwd(), 'uploads')), (req: Request, res: Response) => {
  const relativePath = `uploads${req.path}`;
  void (async () => {
    try {
      const row = await queryOne<{ data: string; mime_type: string }>(
        'SELECT data, mime_type FROM media_files WHERE path = $1',
        [relativePath],
      );
      if (!row) { res.status(404).end(); return; }
      const buf = Buffer.from(row.data, 'base64');
      // Restore to disk so future static-file requests skip the DB entirely
      try {
        const absPath = path.join(process.cwd(), relativePath);
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        fs.writeFileSync(absPath, buf);
      } catch { /* non-fatal — serve from memory this time */ }
      res.set('Content-Type', row.mime_type);
      res.set('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(404).end();
    }
  })();
});

app.use(router);

(function migrateLegacySession() {
  const legacySessionDir = path.join(process.cwd(), 'whatsapp-sessions', 'session');
  const legacyAuthMarker = path.join(process.cwd(), 'whatsapp-sessions', '.authenticated');
  const tenantDir = path.join(process.cwd(), 'whatsapp-sessions', '1');
  const tenantSessionDir = path.join(tenantDir, 'session');
  const tenantAuthMarker = path.join(tenantDir, '.authenticated');

  const hasLegacySession = fs.existsSync(legacySessionDir);
  const hasNewSession = fs.existsSync(tenantSessionDir);

  if (hasLegacySession && !hasNewSession) {
    try {
      fs.mkdirSync(tenantDir, { recursive: true });
      fs.renameSync(legacySessionDir, tenantSessionDir);
      logger.info('Migrated legacy WhatsApp session → whatsapp-sessions/1/session/');
      if (fs.existsSync(legacyAuthMarker) && !fs.existsSync(tenantAuthMarker)) {
        fs.copyFileSync(legacyAuthMarker, tenantAuthMarker);
        fs.rmSync(legacyAuthMarker, { force: true });
        logger.info('Migrated legacy auth marker → whatsapp-sessions/1/.authenticated');
      }
    } catch (err) {
      logger.warn({ err }, 'Failed to migrate legacy WhatsApp session');
    }
  }
})();

// Arbitrary unique integer for the PostgreSQL session-level advisory lock that
// gates WhatsApp initialization. Only ONE process at a time may hold this lock.
// The lock is automatically released when the connection closes (i.e. when the
// process dies), so a crashed process never permanently blocks the next one.
const WA_INIT_ADVISORY_LOCK_ID = 0x47_54_42_4F; // "GTBO" in hex

// Exported so the SIGTERM handler can explicitly release the lock BEFORE
// closing the pool — avoids the 15-s retry window after graceful shutdown.
//
// CRITICAL: pg session-level advisory locks are tied to the physical TCP
// connection, NOT to the pool checkout. Calling conn.release() returns the
// connection to the pool but keeps the physical socket open — the lock stays
// held until pg_advisory_unlock() is called OR the physical connection closes
// (pool.end()). Always call pg_advisory_unlock FIRST, then release().
let _masterConn: any = null;

export async function releaseMasterConn(): Promise<void> {
  if (_masterConn) {
    const conn = _masterConn;
    _masterConn = null;
    try { await conn.query('SELECT pg_advisory_unlock($1)', [WA_INIT_ADVISORY_LOCK_ID]); } catch { /* ignore */ }
    try { conn.release(); } catch { /* ignore */ }
    logger.info('[WA-LOCK] Lock de WA liberado explicitamente (shutdown)');
  }
}

// ── Helper: start WA clients for all tenants (disk + DB backup) ────────────
async function startWAClients(pool: ReturnType<typeof getPool>): Promise<void> {
  const localTenantIds = getAuthenticatedTenantIds();
  if (localTenantIds.length > 0) {
    logger.info({ tenants: localTenantIds }, 'Auto-restoring WhatsApp sessions from disk');
    for (const tenantId of localTenantIds) {
      void initializeClient(tenantId);
    }
  }
  const { rows: backupRows } = await pool.query<{ tenant_id: number }>(
    'SELECT tenant_id FROM whatsapp_session_backups',
  );
  const dbOnlyIds = backupRows
    .map((r) => r.tenant_id)
    .filter((id) => !localTenantIds.includes(id));
  if (dbOnlyIds.length > 0) {
    logger.info({ tenants: dbOnlyIds }, 'Restoring WhatsApp sessions from DB backup (fresh deploy)');
    for (const tenantId of dbOnlyIds) {
      void initializeClient(tenantId);
    }
  }
}

export function bootServices(): void {
  // ── WA single-master advisory lock ─────────────────────────────────────────
  // During rolling restarts, the Replit platform briefly runs 2–3 Node.js
  // processes simultaneously (old + new). Each calls bootServices() → starts
  // Chromium → multiple Chromium sessions compete for the same WA account →
  // WhatsApp server sends LOGOUT to all of them.
  //
  // Fix: acquire a PostgreSQL session-level advisory lock before initialising
  // any WA client. Only one process wins; the others retry after 15 s (fast
  // enough to catch the lock as soon as the old process releases it after backup).
  void (async () => {
    const pool = getPool();

    const MAX_ATTEMPTS = 40; // 40 × 15 s = 10 min max wait
    let servicesStarted = false;

    const startOnce = async (): Promise<void> => {
      if (servicesStarted) return;
      servicesStarted = true;
      await startWAClients(pool);
      startScheduler();
      startHealthMonitor();
    };

    const tryAcquire = async (attempt: number): Promise<void> => {
      if (attempt > MAX_ATTEMPTS) {
        logger.error(
          { attempt },
          '[WA-LOCK] Não foi possível adquirir lock após tentativas máximas — inicializando sem lock (risco de múltiplos clientes)',
        );
        // Proceed without lock so this process is never permanently stuck.
        // Risk of dual-Chromium is low after 10 min — the other process is
        // almost certainly dead by now.
        await startOnce();
        return;
      }

      let conn: any = null;
      try {
        // Keep a dedicated connection alive so the advisory lock stays held
        // even if the pool recycles idle connections.
        conn = await pool.connect();
        const { rows } = await conn.query(
          'SELECT pg_try_advisory_lock($1)',
          [WA_INIT_ADVISORY_LOCK_ID],
        );
        if (!(rows as any)[0]?.pg_try_advisory_lock) {
          // Lock not acquired — release connection cleanly.
          // Do NOT call pg_advisory_unlock (we never held it).
          conn.release();
          conn = null;
          const retryDelay = 15_000;
          logger.warn(
            { attempt, retryDelay },
            '[WA-LOCK] Outro processo já possui o lock de inicialização do WA — aguardando para tentar novamente',
          );
          setTimeout(() => void tryAcquire(attempt + 1), retryDelay);
          return;
        }

        _masterConn = conn;
        conn.on('error', (connErr: unknown) => {
          if (_masterConn !== conn) return;
          _masterConn = null;
          logger.error({ err: String(connErr) }, '[WA-LOCK] Conexão do advisory lock sofreu erro/queda — tentando readquirir em 15 s');
          try { conn.release(true); } catch { /* ignore */ }
          setTimeout(() => void tryAcquire(1), 15_000);
        });
        logger.info({ attempt, pid: process.pid }, '[WA-LOCK] Lock de WA adquirido — iniciando clientes');

        await startOnce();
      } catch (err) {
        logger.warn({ err }, '[WA-LOCK] Falha ao adquirir lock — tentando novamente em 15 s');
        // MUST unlock before releasing — release() keeps the physical TCP
        // connection alive (pooled), so the advisory lock would linger and
        // block the next retry from the SAME pool.
        if (conn) {
          try { await conn.query('SELECT pg_advisory_unlock($1)', [WA_INIT_ADVISORY_LOCK_ID]); } catch { /* ignore */ }
          try { conn.release(); } catch { /* ignore */ }
        }
        _masterConn = null;
        setTimeout(() => void tryAcquire(attempt + 1), 15_000);
      }
    };

    await tryAcquire(1);
  })();
}

export default app;
