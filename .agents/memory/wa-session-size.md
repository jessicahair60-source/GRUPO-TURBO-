---
name: WA session size
description: WhatsApp LocalAuth Chromium session is 818MB — too large for PostgreSQL backup
---

# WhatsApp Session Size — LocalAuth Chromium Profile

## The rule
Do NOT attempt to backup whatsapp-web.js LocalAuth sessions to PostgreSQL. The Chromium user data directory for a single active tenant is ~818MB even without cache dirs.

**Why:** WhatsApp stores all messages, contacts, and media references in IndexedDB inside the Chromium profile. Even excluding cache/GPUCache/Code Cache, the IndexedDB alone is hundreds of MB. Base64-encoding this and inserting into PostgreSQL causes connection termination or query timeouts.

**How to apply:**
- Session backup hooks (`backupSession`) were removed from `whatsapp.service.ts` authenticated/ready events.
- `restoreSession` is still called on startup (harmless no-op if no backup exists).
- `whatsapp_session_backups` table exists but won't have data unless someone implements object storage.
- Sessions persist between app restarts within the same container (Reserved VM deployment).
- Sessions are lost on new deploys — users must re-scan QR code. This is standard for whatsapp-web.js bots.

## Alternative (if needed in future)
Use Replit Object Storage (`setupObjectStorage()` via code_execution) to store session archives. Object storage handles large binary files natively. This would require using SIGTERM hook to tar the session AFTER Chromium stops (while running, files change constantly causing tar exit=1).
