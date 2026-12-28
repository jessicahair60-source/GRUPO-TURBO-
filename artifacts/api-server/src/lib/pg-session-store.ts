import { Store } from 'express-session';
import { getPool } from './db.js';

export class PgSessionStore extends Store {
  private readonly ttlMs: number;

  constructor(options: { ttlDays?: number } = {}) {
    super();
    this.ttlMs = (options.ttlDays ?? 365) * 24 * 60 * 60 * 1000;
  }

  get(sid: string, cb: (err: any, session?: any) => void): void {
    getPool()
      .query('SELECT data, expires_at FROM http_sessions WHERE sid = $1', [sid])
      .then((res) => {
        const row = res.rows[0] as { data: string; expires_at: string } | undefined;
        if (!row) return cb(null, null);
        if (Date.now() > Number(row.expires_at)) {
          this.destroy(sid, () => {});
          return cb(null, null);
        }
        cb(null, JSON.parse(row.data));
      })
      .catch((err) => cb(err));
  }

  set(sid: string, session: unknown, cb?: (err?: unknown) => void): void {
    const data = JSON.stringify(session);
    const expiresAt = Date.now() + this.ttlMs;
    getPool()
      .query(
        'INSERT INTO http_sessions (sid, data, expires_at) VALUES ($1, $2, $3) ON CONFLICT (sid) DO UPDATE SET data = $2, expires_at = $3',
        [sid, data, expiresAt]
      )
      .then(() => cb?.())
      .catch((err) => cb?.(err));
  }

  destroy(sid: string, cb?: (err?: unknown) => void): void {
    getPool()
      .query('DELETE FROM http_sessions WHERE sid = $1', [sid])
      .then(() => cb?.())
      .catch((err) => cb?.(err));
  }

  touch(sid: string, session: unknown, cb?: (err?: unknown) => void): void {
    this.set(sid, session, cb);
  }
}
