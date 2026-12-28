---
name: WhatsApp route ownership
description: How WhatsApp control routes are isolated per tenant in the single-client phase
---

## Current design

Only tenant_id=1 (or a super-admin session) can access WhatsApp control actions:
- `/whatsapp` (GET — status page)
- `/whatsapp/initialize`, `/whatsapp/restart`, `/whatsapp/disconnect`
- `/whatsapp/send-now` (manual trigger)
- `/api/whatsapp/test-send`, `/api/whatsapp/cleanup-chat`, `/api/whatsapp/dissolve-group`, `/api/whatsapp/leave-group`
- `/groups/sync`, `/groups/join`, `/api/groups/whatsapp` (interact with the shared WhatsApp client)

The status endpoint (`GET /api/whatsapp/status`) is accessible to all authenticated tenants for the sidebar badge, but non-owners receive only `{status}` — no QR code, pairing code, phone number, or user identity fields.

**Why:** During the single-client phase only one WhatsApp number is connected (the primary tenant's). Allowing other tenants to trigger sends/disconnects or read session material would cause cross-tenant interference.

**Middleware:** `requireWhatsAppOwner` in `src/lib/auth.ts` — returns 403 JSON for `/api/` paths, renders whatsapp/groups page with error message for HTML paths.

## Multi-client upgrade path

When multi-client WhatsApp support is added:
1. Replace the `tenantId === 1` check in `requireWhatsAppOwner` with `hasClientForTenant(tenantId)` lookup in the WhatsApp service.
2. Each tenant's control routes operate on their own client instance.
3. Status endpoint can return full data for each tenant's own client.
4. Remove the `requireWhatsAppOwner` restriction or convert it to an ownership check per tenant.
