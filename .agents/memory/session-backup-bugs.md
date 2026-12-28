---
name: Session backup bugs (B1 + B2)
description: Root cause of WhatsApp failing to restore session after server restart — two bugs in backup/restore logic
---

# Session Backup Bugs — Fixed Jun/Jul 2026

## Bug B1: Backup missing IndexedDB
**Problem**: `backupSessionFromCopy` ran 30s after `ready` event. WhatsApp Web populates IndexedDB (`https_web.whatsapp.com_0.indexeddb.leveldb`) AFTER ready — the 30s window missed it. Restoring a backup without IndexedDB makes WA Web do a new registration (QR code) instead of restoring the session.

**Evidence**: DB backup from Jun 25 had 88 files, no `session/Default/IndexedDB/` path. IndexedDB log showed `getClientPayloadForRegistration` (new registration, not restore).

**Fix**: Changed backup schedule to: backup#1 at 2min after ready, backup#2 at 12min. Both log `hasIndexedDb` so you can verify.

## Bug B2: hasLocalSession skipped DB restore for stale sessions
**Problem**: `hasLocalSession()` only checks if `session/` dir exists (no `.authenticated` marker check). QR-state Chromium runs leave files in `session/` that are stale. `initializeClient` saw `hasLocalSession=TRUE` and SKIPPED the DB restore, loading the stale QR-state session instead of the DB backup.

**Evidence**: `session/Default/Local Storage/leveldb/` on disk had files 000008, 000011, 000013, 000014 (from QR-state runs). DB backup had 000084, 000086 (from real connected session). Completely different files — DB restore was never applied.

**Fix**: In `initializeClient`, before checking `hasLocalSession`, check if `hasLocalSession=TRUE && hasAuthenticatedSession=FALSE` → clear stale `session/` dir → proceed to DB restore.

## SIGTERM issue
The SIGTERM handler called `getAuthenticatedTenantIds()` which requires `.authenticated` marker. If marker absent (e.g. after restart-before-first-auth), backup was skipped. Fixed to also call `getActiveTenantIds()` and union both sets.

## Auto-reconnect for Chromium crashes
Added reconnect for transient Chromium errors (Protocol error, Execution context destroyed, Target closed, etc.) even when `wasAuthenticated=false`. Without this, state stuck in `disconnected` forever.

## `restoreSession` creates `.authenticated` marker
`restoreSession()` writes `.authenticated` marker on success. This means after a successful DB restore, the marker exists — next restart goes through "disk" path (not "DB-only" path in bootServices).

## What to do after all fixes applied
User must scan QR once. After `ready`:
- 2min backup captures IndexedDB ✓
- 12min backup is safety net ✓
- Future restarts auto-connect without QR ✓
