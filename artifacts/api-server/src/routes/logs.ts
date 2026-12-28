import { Router, type Request, type Response } from 'express';
import { query, queryOne, queryRun } from '../lib/db.js';
import type { Log } from '../lib/db.js';

const router = Router();

router.get('/logs', async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const page  = Math.max(1, parseInt((req.query as Record<string, string>).page ?? '1', 10));
  const limit = 50;
  const offset = (page - 1) * limit;

  const [totalRow, successRow, todayRow, logs] = await Promise.all([
    queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM logs WHERE tenant_id = $1', [tid]),
    queryOne<{ c: number }>("SELECT COUNT(*)::int as c FROM logs WHERE tenant_id = $1 AND status = 'success'", [tid]),
    queryOne<{ c: number }>(
      "SELECT COUNT(*)::int as c FROM logs WHERE tenant_id = $1 AND (sent_at AT TIME ZONE 'America/Sao_Paulo')::date = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date",
      [tid]
    ),
    query<Log>('SELECT * FROM logs WHERE tenant_id = $1 ORDER BY sent_at DESC LIMIT $2 OFFSET $3', [tid, limit, offset]),
  ]);

  const total = totalRow?.c ?? 0;
  const successLogs = successRow?.c ?? 0;
  const errorLogs = total - successLogs;
  const todayLogs = todayRow?.c ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  res.render('logs', { title: 'Relatórios', logs, page, totalPages, total, successLogs, errorLogs, todayLogs });
});

router.post('/logs/clear', async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  await queryRun('DELETE FROM logs WHERE tenant_id = $1', [req.session.tenantId!]);
  if (isAjax) { res.json({ ok: true, success: 'Logs limpos com sucesso!' }); return; }
  res.redirect('/logs');
});

export default router;
