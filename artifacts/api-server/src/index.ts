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
    const { getAuthenticatedTenantIds, getActiveTenantIds, getBackupEligibleTenantIds, destroyClient } = await import('./services/whatsapp.service.js');
    const { backupSession } = await import('./lib/session-backup.js');

    const authenticatedIds = getAuthenticatedTenantIds();
    const activeIds = getActiveTenantIds();
    const backupIds = getBackupEligibleTenantIds();
    const stopIds = [...new Set([...authenticatedIds, ...activeIds])];

    if (stopIds.length > 0) {
      logger.info({ stopIds, backupIds }, 'Stopping WhatsApp clients...');
      await Promise.allSettled(stopIds.map((tid) => destroyClient(tid)));
    }

    if (backupIds.length > 0) {
      logger.info({ backupIds }, 'Backing up authenticated WhatsApp session markers...');
      await Promise.allSettled(backupIds.map((tid) => backupSession(tid)));
      logger.info({ backupIds }, 'Session backup complete');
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
