---
name: WhatsApp session backup strategy
description: How WA session persistence works across deploys (Chromium LocalStorage backup)
---

## Rule
Backup ONLY auth-critical Chromium profile files (Local Storage, Cookies, Session Storage = ~79KB gzip) to PostgreSQL. IndexedDB (288MB) and Cache (233MB) are NOT needed for WhatsApp authentication.

**Why:** Total session is 818MB — too large for PostgreSQL. But the auth token (WASecretBundle in LocalStorage's LevelDB) is only ~112KB. WhatsApp Web auto-authenticates from LocalStorage alone; IndexedDB is just message history (re-synced from server after auth).

## Two backup moments — both required

1. **After `ready` event** (30s delay, `backupSessionFromCopy`): uses `cp -r` to make a static snapshot before tar. This is the GUARANTEED-VALID backup. The 30s delay ensures Chromium has fully flushed all auth state.

2. **On SIGTERM** (`backupSession`): runs AFTER `destroyClient()` so Chromium has stopped and files are stable. No live-file issue.

## On startup (fresh deploy)
- `bootServices()` calls `getAuthenticatedTenantIds()` (local marker+dir) — if found, starts from disk
- ALSO queries `whatsapp_session_backups` table for any tenant_id not already handled — calls `initializeClient()` for each
- `initializeClient()` detects `!hasLocalSession()` → calls `restoreSession()` → extracts tar to `whatsapp-sessions/{id}/` + writes `.authenticated` marker

## Critical lesson: session revocation
WhatsApp servers revoke a web session if the same session reconnects too many times in a short period (security feature). During testing with rapid restarts, the backed-up session became invalid. In production (normal deploys), this won't happen. The after-ready backup captures a guaranteed-live session.

## Storage
Table: `whatsapp_session_backups` (tenant_id PK, archive TEXT base64, size_bytes, updated_at)
Typical size: ~75-80KB gzip, ~107KB base64 — trivial for PostgreSQL.
