---
name: Scheduler tenant isolation
description: How the scheduler handles multi-tenancy in the single-client phase and what changes when multi-client lands
---

## Current design (single WhatsApp client)

`SCHEDULER_TENANT_ID = 1` is hardcoded in `scheduler.service.ts`. All scheduler queries (groups, messages, logs, rotation_state, settings, and AI generation) use this constant. The WhatsApp client is a single global instance owned by the primary tenant.

**Why:** During the initial single-client phase, only one WhatsApp number is connected. Generalizing the scheduler before the multi-client service layer exists would be premature.

**How to apply:** Search for `SCHEDULER_TENANT_ID` in `scheduler.service.ts` — it is the single change point for expanding to per-tenant iteration.

## Upgrade path to multi-client

When multi-client WhatsApp support is added:
1. Replace the global WhatsApp client with a `Map<tenantId, Client>` in `whatsapp.service.ts`.
2. Update `scheduler.service.ts` to iterate all active tenants and dispatch using each tenant's own client.
3. Each tenant's scheduler run calls `getSetting(key, tenantId)` and `generateMessage(theme, maxChars, tenantId)` with their specific tenantId.
4. Session files stored per tenant in `whatsapp-sessions/<tenantId>/`.
5. Remove the `SCHEDULER_TENANT_ID` constant and the `requireWhatsAppOwner` restriction in `auth.ts`.
