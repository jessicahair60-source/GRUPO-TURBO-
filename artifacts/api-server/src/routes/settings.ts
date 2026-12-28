import { Router, type Request, type Response } from 'express';
import { getSetting, setSetting } from '../lib/db.js';

const router = Router();

async function renderSettings(res: Response, tid: number, success: string | null, error: string | null) {
  const [intervalMinutes, schedulerEnabled] = await Promise.all([
    getSetting('interval_minutes', tid),
    getSetting('scheduler_enabled', tid),
  ]);
  res.render('settings', {
    title: 'Configurações',
    intervalMinutes,
    schedulerEnabled,
    success,
    error,
  });
}

router.get('/settings', async (req: Request, res: Response) => {
  await renderSettings(res, req.session.tenantId!, null, null);
});

router.post('/settings', async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const tid = req.session.tenantId!;
  const body = req.body as {
    interval_minutes?: string;
    scheduler_enabled?: string;
  };

  const interval = parseInt(body.interval_minutes ?? '60', 10);
  if (isNaN(interval) || interval < 1) {
    if (isAjax) { res.json({ ok: false, error: 'Intervalo inválido. Mínimo: 1 minuto.' }); return; }
    await renderSettings(res, tid, null, 'Intervalo inválido. Mínimo: 1 minuto.');
    return;
  }

  await setSetting('interval_minutes', String(interval), tid);
  await setSetting('scheduler_enabled', body.scheduler_enabled === 'on' ? 'true' : 'false', tid);

  if (isAjax) { res.json({ ok: true, success: 'Configurações salvas com sucesso!' }); return; }
  await renderSettings(res, tid, 'Configurações salvas com sucesso!', null);
});

export default router;
