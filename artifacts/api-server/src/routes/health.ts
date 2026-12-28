import { Router, type IRouter, type Request, type Response } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { getStatus } from "../services/whatsapp.service.js";
import { getPool } from "../lib/db.js";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

// Diagnostic endpoint — returns WA instance ID + status without requiring user session.
// Protected by ADMIN_SECRET so it is not publicly accessible.
// Used for the 10-refresh-test: instanceId MUST be the same across all calls while
// the server is running and WA is connected.
router.get("/debug/wa-instance", async (req: Request, res: Response) => {
  const secret = (req.query['secret'] as string) || (req.headers['x-admin-secret'] as string);
  if (!secret || secret !== process.env['ADMIN_SECRET']) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }

  // Query DB to check if a session backup exists
  let dbBackupExists = false;
  try {
    const r = await getPool().query('SELECT tenant_id FROM whatsapp_session_backups LIMIT 1');
    dbBackupExists = r.rows.length > 0;
  } catch { /* ignore */ }

  const status = getStatus(1); // tenant 1 for diagnosis
  req.log.info(
    { instanceId: status.instanceId, waStatus: status.status, ts: new Date().toISOString() },
    '[DIAGNÓSTICO] /api/debug/wa-instance consultado',
  );
  res.json({
    ts: new Date().toISOString(),
    instanceId: status.instanceId,
    instanceCreatedAt: status.instanceCreatedAt,
    waStatus: status.status,
    phoneNumber: status.phoneNumber,
    reconnecting: status.reconnecting,
    dbBackupExists,
  });
});

export default router;
