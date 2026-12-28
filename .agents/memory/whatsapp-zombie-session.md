---
name: WhatsApp zombie session / staying connected
description: Why whatsapp-web.js sessions drop or stop sending, and the heartbeat fix
---

## The core problem
whatsapp-web.js does NOT reliably emit `disconnected` when the underlying
Chromium/Puppeteer page silently dies or becomes unresponsive. The in-memory
status stays `ready` (panel shows "connected") but every send fails with
`protocolTimeout` — a "zombie session". Nothing recovers it until a manual
restart.

## Two distinct failure modes (both must be handled)
1. **Puppeteer protocolTimeout** — CDP calls time out under load / slow server.
   Fix: set `protocolTimeout` in puppeteer launch options (default is too low).
2. **Zombie session** — page dead but no `disconnected` event fired.
   Fix: an active heartbeat, NOT event-driven detection.

## The fix: active health monitor (heartbeat)
An interval probe periodically calls the client's `getState()` (with its own
timeout) for every tenant whose status is `ready`. `CONNECTED` resets the
failure count; any other outcome (probe error/timeout, or a stuck non-connected
state) accumulates and, past a small threshold, destroys Chromium and
auto-reconnects from the saved session.

**Why:** relying on the `disconnected` event alone is insufficient — the panel
shows a false "connected" and sends fail silently. Only an active probe catches
the zombie case.

**Critical gotcha:** do NOT treat any state (e.g. `TIMEOUT`/`OPENING`) as a
"free pass" that never counts as a failure. A session stuck in `TIMEOUT` while
status is `ready` IS the zombie — give transient states a higher threshold, not
infinite immunity, or the heartbeat never fires.

**How to apply:** any "WhatsApp keeps disconnecting / stops sending / panel
lies about connection" report → confirm the heartbeat is running before
touching reconnect logic.

## Session persistence (survives redeploys)
Sessions are backed up to PostgreSQL (only the auth profile dir), on shutdown
and shortly after `ready`. On boot, tenants with a DB backup but no local
session are restored and re-initialized, so reconnect needs no QR re-scan.
