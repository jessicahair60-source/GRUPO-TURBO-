import app, { bootServices, releaseMasterConn } from "./app";
import { initSchema, getPool } from "./lib/db.js";
import { logger } from "./lib/logger";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error("PORT environment variable is required but was not provided.");
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

initSchema()
  .then(() => {
    bootServices();
    app.listen(port, (err) => {
      if (err) {
        logger.error({ err }, "Error listening on port");
        process.exit(1);
      }
      logger.info({ port }, "Server listening");
    });
  })
  .catch((err) => {
    logger.error({ err }, "Failed to initialize database schema");
    process.exit(1);
  });

// ── Graceful shutdown ────────────────────────────────────────────────────────
// On SIGTERM/SIGINT:
//   1. Destroy all active WhatsApp clients (stops Chromium → files become stable)
//   2. Backup auth session files to PostgreSQL (~75 KB per tenant)
//   3. Close the PostgreSQL pool cleanly
//   4. Exit
//
// This ensures sessions survive redeploys: on next startup, restoreSession()
// restores LocalStorage/Cookies so WhatsApp auto-authenticates without QR scan.

let isShuttingDown = false;

async function shutdown(signal: string) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info({ signal }, "Graceful shutdown started");

  try {
    const { getAuthenticatedTenantIds, getActiveTenantIds, destroyClient } = await import('./services/whatsapp.service.js');
    const { backupSession } = await import('./lib/session-backup.js');

    // BUG-B1 FIX (SIGTERM): Back up ALL tenants with an active WA client, not just
    // the authenticated ones. If WA is in ready state (wasAuthenticated=true) but the
    // .authenticated marker is somehow absent, we still want to save the session.
    const authenticatedIds = getAuthenticatedTenantIds();
    const activeIds = getActiveTenantIds();
    const tenantIds = [...new Set([...authenticatedIds, ...activeIds])];

    if (tenantIds.length > 0) {
      logger.info({ tenantIds, authenticatedIds, activeIds }, 'Stopping WhatsApp clients...');
      await Promise.allSettled(tenantIds.map((tid) => destroyClient(tid)));

      // Give Chromium 2 s to fully release file locks before archiving
      await new Promise<void>((r) => setTimeout(r, 2000));

      logger.info({ tenantIds }, 'Backing up WhatsApp sessions...');
      await Promise.allSettled(tenantIds.map((tid) => backupSession(tid)));

      logger.info({ tenantIds }, 'Session backup complete');
    }
  } catch (err) {
    logger.warn({ err }, 'Shutdown session backup failed — continuing');
  }

  // Release the advisory lock NOW so the new process can acquire it
  // immediately — before pool.end() closes the connection automatically.
  await releaseMasterConn();

  try { await getPool().end(); } catch { /* ignore */ }
  logger.info('Shutdown complete. Bye!');
  process.exit(0);
}

process.on("SIGTERM", () => { void shutdown("SIGTERM"); });
process.on("SIGINT",  () => { void shutdown("SIGINT"); });

// Prevent any raw string / non-Error promise rejection (e.g. whatsapp-web.js
// throwing "auth timeout" as a string) from crashing the Node.js process.
// Node.js 15+ treats UnhandledPromiseRejection as fatal by default.
process.on("unhandledRejection", (reason) => {
  logger.error({ reason: String(reason) }, "UnhandledPromiseRejection capturado — servidor continua rodando");
});
