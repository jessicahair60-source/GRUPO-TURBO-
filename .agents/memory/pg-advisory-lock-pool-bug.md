---
name: PostgreSQL Advisory Lock + pg-pool Release Bug
description: Session-level advisory locks are NOT released by pool.release() — must call pg_advisory_unlock() first or the lock lingers on the physical connection indefinitely.
---

## The Rule
ALWAYS call `pg_advisory_unlock($1)` on the connection BEFORE calling `conn.release()` back to the pool. Never rely on `release()` alone to free a session-level advisory lock.

**Why:** `pg_try_advisory_lock` / `pg_advisory_lock` are **session-level** — they are tied to the physical TCP socket, not the pool checkout. `pool.release()` returns the connection to the pool keeping the socket alive. The lock stays held. Next `pool.connect()` call from the SAME process may return that same physical connection, causing self-deadlock where `pg_try_advisory_lock` returns false because the current process already holds it via a pooled connection.

**How to apply:**

```typescript
// ✅ Correct — unlock first, then release
try { await conn.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]); } catch {}
try { conn.release(); } catch {}

// ❌ Wrong — lock lingers on the pooled connection
conn.release();
```

Apply this in every code path that may have acquired the lock:
1. Normal release (`releaseMasterConn`)
2. Error/catch block fallback
3. MAX_ATTEMPTS fallback

## Symptom
- pid=19 (new process) starts and calls `pg_try_advisory_lock` on attempt 1 → returns TRUE
- Initialization fails for any reason → catch block calls `conn.release()` WITHOUT unlocking
- Attempts 2-N: lock still appears "held" even though pid=18 (old process) is dead
- `pg_locks` query from outside may show EMPTY (confusingly) because the holding connection is inside the same process's pool

## Replit VM Deployment Pattern
Replit runs TWO simultaneous Node.js processes during rolling deploys (old + new both alive). Advisory lock ensures only one runs Chromium/WA. This is correct — BUT the lock must be properly released via `pg_advisory_unlock` (not just `conn.release()`).

## MAX_ATTEMPTS Fallback
After N failed attempts, the process must STILL call `initializeClient()` for all tenants — never just start scheduler/healthMonitor alone. After 10 min the old process is certainly dead; proceed without lock.
