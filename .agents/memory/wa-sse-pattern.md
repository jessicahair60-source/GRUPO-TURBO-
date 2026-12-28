---
name: WhatsApp SSE always-on pattern
description: How the SSE /api/whatsapp/events endpoint and frontend whatsapp.ejs should work for stable real-time status updates.
---

## Rule
The SSE connection must ALWAYS be started from `whatsapp.ejs`, regardless of current status. Do NOT gate it on `status === 'initializing'` etc.

## Backend SSE route (/api/whatsapp/events)
- Sends current status immediately on connect (avoids race on page load)
- Sends qrCodeDataUrl immediately if status is qr_ready
- Sends pairingCode immediately if status is code_ready
- Keepalive `: ping` every 25 seconds (prevents proxy timeout)
- Emits `reconnecting` flag in every status event
- Listens to `reconnecting` EventEmitter event from service

## WhatsApp state — reconnecting flag
- `state.reconnecting = true` set in `disconnected` handler BEFORE the 30-second auto-reconnect setTimeout
- Emits `events.emit('reconnecting')` so SSE picks it up immediately
- `state.reconnecting = false` cleared when the reconnect actually starts (or if manualDisconnect/status changed)
- Exposed via `getStatus()` so server-rendered page can show banner on first load

## Frontend SSE handler (whatsapp.ejs)
- NO periodic `setTimeout(location.reload, N)` timers in the HTML body
- Only scheduleReload() once per lifecycle, guarded by `reloadScheduled` flag
- Status transitions:
  - `ready` → close SSE, reload after 500ms
  - `authenticated` → show spinner, reload after 8s (safety net)
  - `reconnecting` event → show amber banner (not a page reload)
  - `disconnected + reconnecting:true` → show banner only
  - `disconnected + reconnecting:false` OR `auth_failure` → reload after 1s
  - `qr`/`code` events → update DOM in place, reload fallback after 65s/120s

## Why
The old pattern used `setTimeout(location.reload, 5000)` baked into the server-rendered HTML. This caused rapid successive reloads every 5-8 seconds during QR/initializing states, creating a "flashing" UX. The SSE-only approach gives instant updates and exactly one reload per meaningful event.

**How to apply:** Any future changes to the WhatsApp page should preserve the always-on SSE pattern. Do not add periodic reload timers.
