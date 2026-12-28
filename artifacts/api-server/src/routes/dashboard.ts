import { Router, type Request, type Response } from 'express';
import { query, queryOne, getSetting } from '../lib/db.js';
import { getStatus } from '../services/whatsapp.service.js';
import { getSchedulerStatus } from '../services/scheduler.service.js';
import { getTrialStatus } from '../lib/trial.js';

const router = Router();

const TIPS = [
  'Agende suas mensagens nos horários de maior engajamento: entre 8h–9h e 19h–21h.',
  'Grupos com mais de 50 membros têm em média 3× mais interações por publicação.',
  'Use emojis no início da mensagem para aumentar a taxa de visualização em até 40%.',
  'Mensagens curtas (até 3 linhas) têm melhor retenção do que textos longos.',
  'Variar o conteúdo entre informativo, promocional e interativo mantém o grupo engajado.',
  'Publicar no domingo à noite garante atenção logo na segunda-feira de manhã.',
  'Personalize a saudação com o nome do grupo para criar proximidade com os membros.',
];

router.get('/dashboard', async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;

  const [tenant, totalGroupsRow, activeGroupsRow, activeMessagesRow, todaySentRow, recentLogs, scheduledTimes, trialStatus] =
    await Promise.all([
      queryOne<{ name: string; email: string; subscription_status: string }>(
        'SELECT name, email, subscription_status FROM tenants WHERE id = $1', [tid]
      ),
      queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id = $1', [tid]),
      queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id = $1 AND active = 1', [tid]),
      queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM messages WHERE tenant_id = $1 AND active = 1', [tid]),
      queryOne<{ c: number }>(
        "SELECT COUNT(*)::int as c FROM logs WHERE tenant_id = $1 AND status='success' AND (sent_at AT TIME ZONE 'America/Sao_Paulo')::date = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date",
        [tid]
      ),
      query('SELECT * FROM logs WHERE tenant_id = $1 ORDER BY sent_at DESC LIMIT 5', [tid]),
      query<{ send_hour: number; send_minute: number }>(
        'SELECT DISTINCT send_hour, COALESCE(send_minute,0) as send_minute FROM messages WHERE tenant_id=$1 AND active=1 AND send_hour IS NOT NULL ORDER BY send_hour, send_minute',
        [tid]
      ),
      getTrialStatus(tid),
    ]);

  const userName = tenant?.name || tenant?.email?.split('@')[0] || 'Usuário';
  const subscriptionStatus = tenant?.subscription_status ?? 'trial';
  const totalGroups = totalGroupsRow?.c ?? 0;
  const activeGroups = activeGroupsRow?.c ?? 0;
  const activeMessages = activeMessagesRow?.c ?? 0;
  const todaySent = todaySentRow?.c ?? 0;

  const waStatus = getStatus(tid);
  const schedulerStatus = getSchedulerStatus(tid);

  let nextSendTime: string | null = null;
  if (scheduledTimes.length > 0) {
    const now = new Date();
    const h = now.getHours(); const m = now.getMinutes();
    const upcoming = scheduledTimes.find(t => t.send_hour > h || (t.send_hour === h && t.send_minute > m));
    const next = upcoming ?? scheduledTimes[0];
    nextSendTime = `${String(next!.send_hour).padStart(2,'0')}:${String(next!.send_minute).padStart(2,'0')}`;
  }
  if (!nextSendTime && schedulerStatus.lastSentAt) {
    const intervalMin = parseInt(await getSetting('interval_minutes', tid) || '60', 10);
    const nextAt = new Date(schedulerStatus.lastSentAt.getTime() + intervalMin * 60_000);
    if (nextAt > new Date()) {
      nextSendTime = `${String(nextAt.getHours()).padStart(2,'0')}:${String(nextAt.getMinutes()).padStart(2,'0')}`;
    }
  }

  const tip = TIPS[new Date().getDay() % TIPS.length];

  res.render('dashboard', {
    title: 'Dashboard',
    userName, totalGroups, activeGroups, activeMessages, todaySent,
    recentLogs, waStatus, schedulerStatus, nextSendTime, tip,
    trialStatus, subscriptionStatus,
  });
});

export default router;
