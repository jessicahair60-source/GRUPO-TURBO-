---
name: Grupo Turbo security hardening
description: All production security/performance fixes applied during full audit.
---

## Fixes applied

### app.ts
- `app.set('trust proxy', 1)` — required for `req.secure` and secure cookies behind Replit's proxy
- `helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false })` — CSP disabled because UI loads Bootstrap/Poppins from CDN; all other headers active (HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy)
- SESSION_SECRET: warns loudly at startup if not set (does NOT crash)
- Cookie: `httpOnly: true`, `secure: NODE_ENV==='production'`, `sameSite: 'lax'`, maxAge 30 days (was 365)
- `/uploads` route: requires `req.session.tenantId`, returns 401 otherwise

### routes/auth.ts
- Login brute-force protection: in-memory Map, max 10 failed attempts per IP per 15 min; successful login clears counter
- Cleanup interval every 60 min to prevent memory growth
- bcrypt rounds: 8 → 12 for new signups

### routes/password-reset.ts
- Rate limit: max 5 requests per IP per 10 min on `/forgot-password`

### routes/kiwify-routes.ts
- PII fix: logs only `{ event, orderId }`, not the full request body (which contains customer name/email/CPF)

### lib/db.ts
- 5 DB indexes: `idx_groups_tenant`, `idx_messages_tenant`, `idx_logs_tenant`, `idx_logs_sent_at`, `idx_settings_tenant`
- Pool error handler: `pool.on('error', ...)` to prevent unhandled promise rejections on idle-connection drops

**Why:** Full production security audit commissioned by owner. No UI or functionality changes were permitted.
