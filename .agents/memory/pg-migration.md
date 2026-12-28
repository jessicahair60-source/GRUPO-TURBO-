---
name: PostgreSQL migration
description: Migração completa de SQLite (better-sqlite3) para PostgreSQL (pg pool) — padrões async, SQL diffs.
---

## Regra
Toda acesso ao banco é assíncrono via `query/queryOne/queryRun` do `src/lib/db.ts` (usa `pg.Pool`).

**Why:** SQLite no Autoscale (Cloud Run) usa sistema de arquivos efêmero — DB perdido a cada restart/deploy. PostgreSQL (PGDATABASE=heliumdb) é persistente.

## SQL diffs SQLite → PostgreSQL
- `?` → `$1, $2, ...` (posicionais)
- `INTEGER PRIMARY KEY AUTOINCREMENT` → `SERIAL PRIMARY KEY`
- `DATETIME DEFAULT CURRENT_TIMESTAMP` → `TIMESTAMPTZ DEFAULT NOW()`
- `datetime('now', '+31 days')` → JS: `new Date(Date.now() + 31*24*3600*1000).toISOString()`
- `datetime('now', '-N hours')` → `NOW() - INTERVAL 'N hours'`
- `expires_at > datetime('now')` → `expires_at > NOW()` (coluna TIMESTAMPTZ)
- `INSERT OR IGNORE INTO` → `INSERT INTO ... ON CONFLICT DO NOTHING`
- `INSERT OR REPLACE INTO settings` → `ON CONFLICT (tenant_id, key) DO UPDATE SET value = $3`
- `date(sent_at,'localtime') = date('now','localtime')` → `(sent_at AT TIME ZONE 'America/Sao_Paulo')::date = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date`
- `COUNT(*)` retorna string no pg → usar `COUNT(*)::int as c`
- `result.lastInsertRowid` → `RETURNING id` + `rows[0].id`

## Session store
Custom `PgSessionStore` em `src/lib/pg-session-store.ts` (sem connect-pg-simple). Tabela `http_sessions (sid TEXT PK, data TEXT, expires_at BIGINT)`.

## getSetting/setSetting
Agora async — qualquer chamada precisa de `await`.
