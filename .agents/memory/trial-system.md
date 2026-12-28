---
name: Trial system design — Grupo Turbo
description: How the 24h trial works, what limits apply, and where the clock starts
---

**Limits:** 24h, 5 dispatches, 5 groups, 1 WhatsApp number (TRIAL_MAX_* constants in lib/trial.ts)

**Clock start:** trial_started_at is NULL at signup. Set to NOW() in TWO places:
1. `routes/auth.ts` POST login — after successful login, if subscription_status='trial' and trial_started_at IS NULL
2. `services/whatsapp.service.ts` — in the `authenticated` event, via dynamic import of startTrialClock()

**Why NOT at signup:** Users who register but don't log in yet shouldn't burn their 24h. Clock starts on first meaningful action.

**getTrialStatus(tenantId):** Returns TrialStatus with fields: isTrial, started, active, expired, limitReached, hoursLeft, minutesLeft, secondsLeft, dispatchesUsed/Left, groupsUsed/Left, trialStartedAt, trialExpiresAt.
- When trial_started_at = null → started=false, active=true, full 24h remaining
- When expired or limitReached → active=false

**Group sync limit:** routes/groups.ts POST /groups/sync checks trial status before each INSERT, blocks once groupsCount >= TRIAL_MAX_GROUPS.

**Admin endpoints added:**
- POST /admin/tenant/:id/activate — sets active + subscription_ends_at (default +1 month)
- POST /admin/tenant/:id/block — sets suspended
- POST /admin/tenant/:id/cancel — sets pending, clears subscription_ends_at
- POST /admin/tenant/:id/extend — existing route, sets active + custom date

**How to apply:** Any new scheduler/dispatch logic should check getTrialStatus before sending and call incrementTrialDispatches() after success.
