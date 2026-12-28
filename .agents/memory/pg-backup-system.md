---
name: PostgreSQL backup system
description: Daily auto-backup of business data to system_backups table with admin download UI
---

# PostgreSQL Business Data Backup System

## Architecture
- `src/lib/backup.ts` — core backup logic: `createBackup(label)`, `listBackups()`, `getBackupData(id)`, `getLatestBackupData()`
- Table: `system_backups (id, created_at, label, size_bytes, data TEXT)`
- Max 7 backups kept (older ones pruned on each run)
- Data exported: tenants (no password_hash), groups, messages, settings, rotation_state, last 10k logs

## Scheduler
Daily cron at `0 6 * * *` UTC = 03:00 BRT (Brasília, UTC-3), added in `scheduler.service.ts`.

## Admin UI routes
- `GET /admin/backups` — list backups, render `admin-backups.ejs`
- `POST /admin/backups/create` — manual backup trigger
- `GET /admin/backups/latest/download` — download latest as JSON file
- `GET /admin/backups/:id/download` — download specific backup by ID

**Why:** Replit's managed PostgreSQL (heliumdb) has its own infrastructure backups, but no user-facing export. This gives the owner a downloadable JSON export of all tenant business data.

**How to apply:** All backup routes are protected by `requireAdmin`. The system_backups table is created lazily on first use (via `ensureBackupTable()`).
