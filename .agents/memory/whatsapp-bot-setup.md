---
name: WhatsApp Bot setup
description: Key decisions and quirks for the api-server WhatsApp Bot artifact (artifacts/api-server)
---

## Chromium location
Installed via `installSystemDependencies({ packages: ["chromium"] })`.
Path: `/nix/store/qa9cnw4v5xkxyip6mb9kxqfq1z4x2dx1-chromium-138.0.7204.100/bin/chromium`
Hardcoded in `whatsapp.service.ts` as fallback; override with `CHROMIUM_PATH` env var.

**Why:** Replit does not ship Chromium by default; `PUPPETEER_SKIP_DOWNLOAD=true` in `.npmrc` skips auto-download. Must install via Nix.

## whatsapp-web.js import
Must use `globalThis.require('whatsapp-web.js')` (not ESM dynamic import).

**Why:** The ESM bundle banner sets `globalThis.require = createRequire(import.meta.url)`. ESM dynamic import of CJS modules loses named exports (`Client`, `LocalAuth`, etc.).

## node:sqlite
Using `DatabaseSync` from built-in `node:sqlite` (Node.js 24). No native compilation needed.

**Why:** `better-sqlite3` requires Python/node-gyp native build which fails on Replit.

## Port conflict fix
The Replit workflow system may leave old processes alive when renaming/restarting. If EADDRINUSE on 8080 persists, find the stale process with `ps aux | grep node` and kill by PID. The system does not always send SIGKILL to the old named workflow.

## Default admin login
A default admin user is seeded on first boot in `initializeDb()` (see `db.ts` for the credentials). Change before deploying.

## EJS view pattern
`<% const body = \`...\`; %><%- include('layout', {title, username, body}) %>` — template literals evaluate EJS locals in scope, allowing inline HTML passed to a layout partial.

## Pairing Code (phone number) auth
whatsapp-web.js v1.34.7 supports Pairing Code. Two ways: Client constructor option `pairWithPhoneNumber: { phoneNumber, showNotification }` (auto-requests on init, emits `code` event) OR `requestPairingCode(phone)` after page load. We use the constructor option.

**Why constructor option:** calling the request method manually requires the puppeteer page to be loaded; the constructor option handles timing internally and emits the `code` event reliably.

- Phone must be digits-only, international format (e.g. 5511999999999). Sanitize with `replace(/\D/g,'')`, validate length 8-15.
- Capability detection: `typeof Client.prototype.requestPairingCode === 'function'`.
- Pairing code (8 chars like "GC47H35E") arrives via the `code` event ~20s after init (Chromium loads WhatsApp Web first).

## Startup auto-init / when to auto-restore
Do NOT use "session dir exists" as the restore signal — LocalAuth/Chromium creates the dir as soon as a QR/pairing attempt starts, so an ABANDONED (never scanned) attempt would wrongly trigger auto-QR-init on next boot. Instead write a `.authenticated` marker file inside `whatsapp-sessions/` only on the `authenticated`/`ready` events, clear it on `auth_failure` and on LOGOUT disconnect, and gate boot restore on `hasAuthenticatedSession()` (marker AND session dir present). Without it, stay `disconnected` so the user can choose QR vs phone.

Auto-reconnect on `disconnected` is gated by: (1) `manualDisconnect` flag (Desconectar button must not trigger background reconnect) and (2) `wasAuthenticated` — seed it from `hasAuthenticatedSession()` at init start (NOT always false), so a restored session that drops before re-auth still keeps retrying, while a fresh unauthenticated attempt that drops does not.

## Security: session files must be gitignored
`whatsapp-sessions/` contains WhatsApp auth tokens/cookies - added `**/whatsapp-sessions/` to root .gitignore. Files already tracked from before still need to be untracked from the index (a destructive git index operation, requires a Project Task) to fully remove them.

## Chromium launch on Replit: NEVER use --single-process
Puppeteer launch args `--single-process` (and `--no-zygote`) cause intermittent `TimeoutError: Timed out after 30000 ms while waiting for the WS endpoint URL to appear in stdout` with Chromium 138 / puppeteer-core 24. Symptom: WhatsApp status stuck on "initializing" forever ("só fica conectando").

**Fix:** remove `--single-process` and `--no-zygote`; keep `--no-sandbox --disable-setuid-sandbox --disable-dev-shm-usage --disable-gpu`. Also set puppeteer `timeout: 90000`. After removal, Chromium runs multi-process (several procs) and launches reliably.

## Auto-reconnect must not hijack auth method
The `disconnected` handler's auto-reconnect must only fire after a prior successful auth (track a `wasAuthenticated` flag set on `authenticated`/`ready`). Otherwise a failed/slow initial pairing attempt disconnects, then auto-reconnect calls initializeClient() with default method=qr, silently overriding the user's phone choice. Also pass the saved method+phone into the reconnect call.
