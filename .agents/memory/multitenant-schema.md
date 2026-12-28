---
name: Multi-tenant schema decisions
description: How the SQLite schema was migrated to multi-tenant for the WhatsApp Bot SaaS
---

## Rules

**Settings and rotation_state required full table recreation** — SQLite doesn't support altering PRIMARY KEY. Used the `_new` table pattern: create new table, copy data with tenant_id=1, drop old, rename.

**Groups required table recreation** — the old schema had `UNIQUE(whatsapp_id)`. With multi-tenant, two clients can manage the same WhatsApp group ID. New schema has `UNIQUE(tenant_id, whatsapp_id)`.

**Messages and logs only needed ALTER TABLE ADD COLUMN** — no constraint changes needed.

**Why:** SQLite's ALTER TABLE only supports ADD COLUMN; changing PRIMARY KEY or UNIQUE constraints requires recreating the table.

**How to apply:** Before any future schema change involving PK or UNIQUE constraints, use the `_new` table pattern. Use `hasColumn()` helper to detect if migration is needed.

## Tenant migration

The first existing admin user from the old `users` table is migrated to the `tenants` table as tenant_id=1. The login email field accepts the old username as well as a real email address (no format validation enforced at DB level). New tenants sign up via `/signup` with name, email, and password.
