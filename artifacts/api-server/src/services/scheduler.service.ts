import cron from 'node-cron';
import path from 'path';
import { query, queryOne, queryRun, getSetting, type Group, type Message, type RotationState, type Tenant } from '../lib/db.js';
import { sendMessage, sendMediaMessage, sendBlocks, getStatus, getEventsForTenant, type MessageBlock } from './whatsapp.service.js';
import { logger } from '../lib/logger.js';
import { getTrialStatus, incrementTrialDispatches, TRIAL_MAX_DISPATCHES } from '../lib/trial.js';
import { createBackup } from '../lib/backup.js';

let schedulerTask: ReturnType<typeof cron.schedule> | null = null;

const lastSentAtByTenant = new Map<number, Date>();
const sentTimekeysToday = new Map<number, Set<number>>();

// Randomized delay between groups (4s–8s) to avoid predictable bot patterns / WA disconnects.
function groupDispatchDelay(): Promise<void> {
  const delayMs = 4_000 + Math.floor(Math.random() * 4_000);
  return new Promise((r) => setTimeout(r, delayMs));
}

function getBrTime(d: Date): { hour: number; minute: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
  }).formatToParts(d);
  const brDateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
  const weekday = new Date(brDateStr + 'T12:00:00').getDay();
  return {
    hour:   parseInt(parts.find((p) => p.type === 'hour')!.value,   10),
    minute: parseInt(parts.find((p) => p.type === 'minute')!.value, 10),
    weekday,
  };
}

function isDayAllowed(msg: Message, weekday: number): boolean {
  if (!msg.send_days) return true;
  const allowed = msg.send_days.split(',').map(Number);
  return allowed.includes(weekday);
}

function getTargetGroups(msg: Message, allGroups: Group[]): Group[] {
  if (!msg.group_ids) return allGroups;
  try {
    const ids = JSON.parse(msg.group_ids) as number[];
    return allGroups.filter(g => ids.includes(g.id));
  } catch { return allGroups; }
}

function markSent(tenantId: number, timeKey: number): void {
  if (!sentTimekeysToday.has(tenantId)) sentTimekeysToday.set(tenantId, new Set());
  sentTimekeysToday.get(tenantId)!.add(timeKey);
}

function wasSentToday(tenantId: number, timeKey: number): boolean {
  return sentTimekeysToday.get(tenantId)?.has(timeKey) ?? false;
}

function getTodayDateStr(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
}

export async function acquireDeliveryLock(
  tenantId: number,
  groupId: number,
  messageId: number,
  executionKey: string
): Promise<boolean> {
  try {
    // Passo 1: Reserva atômica inicial para novo envio
    const insRes = await queryRun(
      `INSERT INTO delivery_locks (tenant_id, group_id, message_id, execution_key, status, attempts, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'sending', 1, NOW(), NOW())
       ON CONFLICT (tenant_id, group_id, message_id, execution_key) DO NOTHING
       RETURNING id`,
      [tenantId, groupId, messageId, executionKey]
    );

    if (insRes.rowCount > 0) {
      return true;
    }

    // Passo 2: Recuperação atômica de lease expirado (sending/uncertain > 10 min baseado em updated_at)
    const recRes = await queryRun(
      `UPDATE delivery_locks 
       SET status = 'uncertain', attempts = attempts + 1, updated_at = NOW()
       WHERE tenant_id = $1 AND group_id = $2 AND message_id = $3 AND execution_key = $4
         AND status IN ('sending', 'uncertain')
         AND updated_at < NOW() - INTERVAL '10 minutes'
       RETURNING id`,
      [tenantId, groupId, messageId, executionKey]
    );

    if (recRes.rowCount > 0) {
      logger.warn({ tenantId, groupId, messageId, executionKey }, '[IDEMPOTENCY] Re-adquirido lock expirado (at-least-once recovery)');
      return true;
    }

    // Passo 3: Re-tentativa atômica controlada de falha (failed com cool-down de 2 min e limite de 3 tentativas)
    const retryRes = await queryRun(
      `UPDATE delivery_locks 
       SET status = 'sending', attempts = attempts + 1, updated_at = NOW()
       WHERE tenant_id = $1 AND group_id = $2 AND message_id = $3 AND execution_key = $4
         AND status = 'failed'
         AND attempts < 3
         AND updated_at < NOW() - INTERVAL '2 minutes'
       RETURNING id`,
      [tenantId, groupId, messageId, executionKey]
    );

    if (retryRes.rowCount > 0) {
      logger.info({ tenantId, groupId, messageId, executionKey }, '[IDEMPOTENCY] Re-adquirido lock em falha para retry controlado');
      return true;
    }

    // Nenhum lock obtido: já enviado com sucesso, em processamento ativo ou atingiu limite de tentativas
    return false;
  } catch (err) {
    logger.error({ err, tenantId, groupId, messageId, executionKey }, 'Error acquiring delivery lock');
    return false;
  }
}

export async function releaseDeliveryLock(
  tenantId: number,
  groupId: number,
  messageId: number,
  executionKey: string,
  status: 'success' | 'failed'
): Promise<void> {
  try {
    await queryRun(
      `UPDATE delivery_locks SET status = $1, updated_at = NOW()
       WHERE tenant_id = $2 AND group_id = $3 AND message_id = $4 AND execution_key = $5`,
      [status, tenantId, groupId, messageId, executionKey]
    );
  } catch (err) {
    logger.error({ err, tenantId, groupId, messageId, executionKey, status }, 'Error releasing delivery lock');
  }
}

async function wasDeliverySuccessfulToday(tenantId: number, groupId: number, messageId: number, executionKey?: string): Promise<boolean> {
  if (executionKey) {
    const row = await queryOne<{ status: string }>(
      `SELECT status FROM delivery_locks WHERE tenant_id = $1 AND group_id = $2 AND message_id = $3 AND execution_key = $4`,
      [tenantId, groupId, messageId, executionKey]
    );
    if (row?.status === 'success') return true;
  }
  const row = await queryOne<{ c: number }>(
    `SELECT COUNT(*)::int as c FROM logs 
     WHERE tenant_id = $1 AND group_id = $2 AND message_id = $3 AND status = 'success' 
     AND (sent_at AT TIME ZONE 'America/Sao_Paulo')::date = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date`,
    [tenantId, groupId, messageId]
  );
  return (row?.c ?? 0) > 0;
}

async function initAndCatchUp(tenantId: number): Promise<void> {
  const now = new Date();
  const todayStr = getTodayDateStr(now);
  const { hour: curHour, minute: curMinute } = getBrTime(now);
  const curKey = curHour * 60 + curMinute;

  const scheduledMsgs = await query<Message>(
    'SELECT * FROM messages WHERE tenant_id = $1 AND active = 1 AND send_hour IS NOT NULL',
    [tenantId]
  );

  // Filter messages missed earlier today within a 2-hour recovery window (120 minutes)
  const missed = scheduledMsgs.filter((m) => {
    const msgKey = m.send_hour! * 60 + (m.send_minute ?? 0);
    const diff = curKey - msgKey;
    return msgKey <= curKey && diff <= 120;
  });

  if (missed.length === 0) return;

  const waStatus = getStatus(tenantId);
  if (waStatus.status !== 'ready') {
    logger.info({ tenantId, missed: missed.length }, 'Catch-up pending — WhatsApp not ready yet');
    return;
  }

  const activeGroups = await query<Group>('SELECT * FROM groups WHERE tenant_id = $1 AND active = 1', [tenantId]);
  if (activeGroups.length === 0) return;

  logger.info({ tenantId, missed: missed.length }, 'Catch-up: checking per-group missed scheduled deliveries with 2h cutoff window');
  for (const msg of missed) {
    const targetGroups = getTargetGroups(msg, activeGroups);
    const pad = (n: number) => String(n).padStart(2, '0');
    const execKey = `${todayStr}_${pad(msg.send_hour!)}:${pad(msg.send_minute ?? 0)}`;
    let catchUpGroupIdx = 0;

    for (const group of targetGroups) {
      const locked = await acquireDeliveryLock(tenantId, group.id, msg.id, execKey);
      if (!locked) {
        continue;
      }

      if (catchUpGroupIdx > 0) await groupDispatchDelay();
      catchUpGroupIdx++;
      try {
        await dispatchMessage(group, msg, tenantId);
        await releaseDeliveryLock(tenantId, group.id, msg.id, execKey, 'success');
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        logger.error({ err, groupId: group.id, tenantId }, 'Catch-up send failed');
        await releaseDeliveryLock(tenantId, group.id, msg.id, execKey, 'failed');
        await queryRun(
          'INSERT INTO logs (tenant_id, group_id, group_name, message_id, message_preview, status, error_message) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [tenantId, group.id, group.name, msg.id, '(erro catch-up)', 'error', errMsg]
        );
      }
    }
  }
}

let backupTask: ReturnType<typeof cron.schedule> | null = null;

export function startScheduler(): void {
  if (schedulerTask) { (schedulerTask as any).destroy(); schedulerTask = null; }
  schedulerTask = cron.schedule('* * * * *', () => { void runScheduledSend(); });
  logger.info('Scheduler started (checks every minute)');

  // Daily backup at 03:00 Brasília time (06:00 UTC = UTC-3)
  if (backupTask) { (backupTask as any).destroy(); backupTask = null; }
  backupTask = cron.schedule('0 6 * * *', () => {
    void createBackup('daily-auto').catch((err) => logger.error({ err }, 'Daily backup failed'));
  }, { timezone: 'UTC' });
  logger.info('Daily backup scheduled at 03:00 BRT');

  void query<Tenant>("SELECT * FROM tenants WHERE subscription_status IN ('active','trial')")
    .then((tenants) => {
      for (const t of tenants) {
        const events = getEventsForTenant(t.id);
        const onReady = () => {
          void initAndCatchUp(t.id);
        };
        events.on('ready', onReady);
      }
    })
    .catch((err) => logger.error({ err }, 'Scheduler: failed to load tenants for catch-up'));
}

export function stopScheduler(): void {
  if (schedulerTask) { (schedulerTask as any).destroy(); schedulerTask = null; logger.info('Scheduler stopped'); }
}

export function getSchedulerStatus(tenantId?: number): { running: boolean; lastSentAt: Date | null } {
  if (tenantId !== undefined) {
    return { running: schedulerTask !== null, lastSentAt: lastSentAtByTenant.get(tenantId) ?? null };
  }
  let latest: Date | null = null;
  for (const d of lastSentAtByTenant.values()) {
    if (!latest || d > latest) latest = d;
  }
  return { running: schedulerTask !== null, lastSentAt: latest };
}

function parseTexts(content: string): string[] {
  if (!content) return [];
  try {
    const parsed = JSON.parse(content) as unknown;
    if (Array.isArray(parsed)) return (parsed as string[]).map(String).filter(Boolean);
  } catch { /* plain string */ }
  return [content];
}

async function dispatchMessage(group: Group, msg: Message, tenantId: number): Promise<void> {
  let preview = '';

  if (msg.blocks) {
    // ── New blocks-based path ─────────────────────────────────────────────────
    const blocks = (typeof msg.blocks === 'string'
      ? JSON.parse(msg.blocks)
      : msg.blocks) as MessageBlock[];
    await sendBlocks(tenantId, group.whatsapp_id, blocks);
    const firstText = blocks.find(b => b.content?.trim())?.content ?? '';
    preview = firstText.length > 100 ? firstText.slice(0, 100) + '...' : (firstText || `[${blocks.length} bloco(s)]`);
  } else {
    // ── Legacy path (backward compat) ─────────────────────────────────────────
    const mediaPaths: string[] = msg.media_paths
      ? (JSON.parse(msg.media_paths) as string[]).map((p) => path.resolve(process.cwd(), p))
      : [];
    const texts = parseTexts(msg.content);
    if (mediaPaths.length > 0) {
      await sendMediaMessage(tenantId, group.whatsapp_id, mediaPaths, texts[0] ?? '');
      for (const t of texts.slice(1)) {
        await new Promise((r) => setTimeout(r, 500));
        await sendMessage(tenantId, group.whatsapp_id, t);
      }
    } else {
      for (let i = 0; i < texts.length; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 500));
        await sendMessage(tenantId, group.whatsapp_id, texts[i]!);
      }
    }
    const raw = msg.content ?? '';
    preview = raw.length > 100 ? raw.slice(0, 100) + '...' : raw;
  }

  await queryRun(
    'INSERT INTO logs (tenant_id, group_id, group_name, message_id, message_preview, status, error_message) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [tenantId, group.id, group.name, msg.id, preview, 'success', null]
  );
  logger.info({ groupId: group.id, groupName: group.name, tenantId }, 'Message sent successfully');
}

async function getNextMessage(group: Group, messages: Message[], tenantId: number): Promise<Message> {
  const state = await queryOne<RotationState>(
    'SELECT * FROM rotation_state WHERE tenant_id = $1 AND group_id = $2',
    [tenantId, group.id]
  );
  const lastIndex = state?.last_message_index ?? -1;
  const nextIndex = (lastIndex + 1) % messages.length;
  await queryRun(
    'INSERT INTO rotation_state (tenant_id, group_id, last_message_index) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, group_id) DO UPDATE SET last_message_index = $3',
    [tenantId, group.id, nextIndex]
  );
  return messages[nextIndex] ?? messages[0]!;
}

async function runScheduledSendForTenant(tenantId: number, now: Date, currentHour: number, currentMinute: number, currentWeekday: number): Promise<void> {
  const enabled = await getSetting('scheduler_enabled', tenantId);
  if (enabled !== 'true') return;

  const tenantRow = await queryOne<{ subscription_status: string }>(
    'SELECT subscription_status FROM tenants WHERE id = $1', [tenantId]
  );
  if (tenantRow?.subscription_status === 'trial') {
    const trial = await getTrialStatus(tenantId);
    if (!trial.active) {
      logger.info({ tenantId, expired: trial.expired, limitReached: trial.limitReached }, 'Trial inactive, skipping scheduled send');
      return;
    }
  }

  const waStatus = getStatus(tenantId);
  if (waStatus.status !== 'ready') return;

  const activeGroups = await query<Group>('SELECT * FROM groups WHERE tenant_id = $1 AND active = 1', [tenantId]);
  if (activeGroups.length === 0) return;

  const currentTimeKey = currentHour * 60 + currentMinute;

  if (!wasSentToday(tenantId, currentTimeKey)) {
    const hourMessages = await query<Message>(
      'SELECT * FROM messages WHERE tenant_id = $1 AND active = 1 AND send_hour = $2 AND (send_minute IS NULL OR send_minute = $3)',
      [tenantId, currentHour, currentMinute]
    );

    if (hourMessages.length > 0) {
      markSent(tenantId, currentTimeKey);
      logger.info({ hour: currentHour, minute: currentMinute, groups: activeGroups.length, tenantId }, 'Running time-scheduled send');
      const isTrial = tenantRow?.subscription_status === 'trial';
      const todayStr = getTodayDateStr(now);
      const pad = (n: number) => String(n).padStart(2, '0');

      for (const msg of hourMessages) {
        if (!isDayAllowed(msg, currentWeekday)) continue;
        const targetGroups = getTargetGroups(msg, activeGroups);
        const execKey = `${todayStr}_${pad(currentHour)}:${pad(currentMinute)}`;
        let groupIdx = 0;

        for (const group of targetGroups) {
          const locked = await acquireDeliveryLock(tenantId, group.id, msg.id, execKey);
          if (!locked) {
            continue;
          }

          if (isTrial && (await getTrialStatus(tenantId)).limitReached) {
            logger.info({ tenantId }, 'Trial dispatch limit reached mid-send, stopping');
            await releaseDeliveryLock(tenantId, group.id, msg.id, execKey, 'failed');
            break;
          }
          // Delay between groups to avoid WhatsApp spam detection / session disconnect.
          if (groupIdx > 0) await groupDispatchDelay();
          groupIdx++;
          try {
            await dispatchMessage(group, msg, tenantId);
            await releaseDeliveryLock(tenantId, group.id, msg.id, execKey, 'success');
            if (isTrial) await incrementTrialDispatches(tenantId);
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            logger.error({ err, groupId: group.id, tenantId }, 'Failed to send scheduled message');
            await releaseDeliveryLock(tenantId, group.id, msg.id, execKey, 'failed');
            await queryRun(
              'INSERT INTO logs (tenant_id, group_id, group_name, message_id, message_preview, status, error_message) VALUES ($1, $2, $3, $4, $5, $6, $7)',
              [tenantId, group.id, group.name, msg.id, '(erro no envio)', 'error', errMsg]
            );
          }
        }
      }
      return;
    }
  }

  const intervalMinutes = parseInt(await getSetting('interval_minutes', tenantId) || '60', 10);
  const lastSentAt = lastSentAtByTenant.get(tenantId);
  if (lastSentAt) {
    const diffMinutes = (now.getTime() - lastSentAt.getTime()) / 60000;
    if (diffMinutes < intervalMinutes) return;
  }

  const rotationMessages = await query<Message>(
    'SELECT * FROM messages WHERE tenant_id = $1 AND active = 1 AND send_hour IS NULL', [tenantId]
  );
  if (rotationMessages.length === 0) return;

  const allowedRotation = rotationMessages.filter(m => isDayAllowed(m, currentWeekday));
  if (allowedRotation.length === 0) return;

  logger.info({ groups: activeGroups.length, messages: allowedRotation.length, tenantId }, 'Running interval send');
  lastSentAtByTenant.set(tenantId, now);

  const isTrialInterval = tenantRow?.subscription_status === 'trial';
  const baseMsg = await getNextMessage(activeGroups[0] ?? { id: 0, tenant_id: tenantId, whatsapp_id: '', name: '', active: 1, created_at: '' }, allowedRotation, tenantId);

  const targetGroups = getTargetGroups(baseMsg, activeGroups);
  let intervalGroupIdx = 0;
  for (const group of targetGroups) {
    if (isTrialInterval && (await getTrialStatus(tenantId)).limitReached) {
      logger.info({ tenantId }, 'Trial dispatch limit reached mid-interval-send, stopping');
      break;
    }
    // Delay between groups to avoid WhatsApp spam detection / session disconnect.
    if (intervalGroupIdx > 0) await groupDispatchDelay();
    intervalGroupIdx++;
    try {
      await dispatchMessage(group, baseMsg, tenantId);
      if (isTrialInterval) await incrementTrialDispatches(tenantId);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.error({ err, groupId: group.id, tenantId }, 'Failed to send message to group');
      await queryRun(
        'INSERT INTO logs (tenant_id, group_id, group_name, message_id, message_preview, status, error_message) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [tenantId, group.id, group.name, null, '(erro no envio)', 'error', errMsg]
      );
    }
  }
}

async function runScheduledSend(): Promise<void> {
  const tenants = await query<Tenant>("SELECT * FROM tenants WHERE subscription_status IN ('active','trial')");
  if (tenants.length === 0) return;

  const now = new Date();
  const { hour: currentHour, minute: currentMinute, weekday: currentWeekday } = getBrTime(now);

  for (const tenant of tenants) {
    try {
      await runScheduledSendForTenant(tenant.id, now, currentHour, currentMinute, currentWeekday);
    } catch (err) {
      logger.error({ err, tenantId: tenant.id }, 'Scheduler error for tenant');
    }
  }
}

export async function triggerManualSend(tenantId: number): Promise<{ sent: number; errors: number }> {
  const waStatus = getStatus(tenantId);
  if (waStatus.status !== 'ready') throw new Error('WhatsApp não está conectado');

  const tenantRow = await queryOne<{ subscription_status: string }>(
    'SELECT subscription_status FROM tenants WHERE id = $1', [tenantId]
  );
  const isTrial = tenantRow?.subscription_status === 'trial';
  if (isTrial) {
    const trial = await getTrialStatus(tenantId);
    if (!trial.active) {
      throw new Error(trial.expired
        ? 'Seu período de teste de 24 horas expirou. Assine o plano para continuar.'
        : `Você já usou todas as ${TRIAL_MAX_DISPATCHES} mensagens do período de teste. Assine o plano para continuar.`);
    }
  }

  const [activeGroups, activeMessages] = await Promise.all([
    query<Group>('SELECT * FROM groups WHERE tenant_id = $1 AND active = 1', [tenantId]),
    query<Message>('SELECT * FROM messages WHERE tenant_id = $1 AND active = 1', [tenantId]),
  ]);

  if (activeGroups.length === 0)   throw new Error('Nenhum grupo ativo cadastrado');
  if (activeMessages.length === 0) throw new Error('Nenhuma mensagem ativa cadastrada');

  let sent = 0, errors = 0;
  let manualGroupIdx = 0;
  for (const group of activeGroups) {
    if (isTrial && (await getTrialStatus(tenantId)).limitReached) {
      logger.info({ tenantId }, 'Trial dispatch limit reached mid-manual-send, stopping');
      break;
    }
    if (manualGroupIdx > 0) await groupDispatchDelay();
    manualGroupIdx++;
    try {
      const msg = await getNextMessage(group, activeMessages, tenantId);
      await dispatchMessage(group, msg, tenantId);
      if (isTrial) await incrementTrialDispatches(tenantId);
      sent++;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      await queryRun(
        'INSERT INTO logs (tenant_id, group_id, group_name, message_id, message_preview, status, error_message) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [tenantId, group.id, group.name, null, '(erro no envio)', 'error', errMsg]
      );
      errors++;
    }
  }
  lastSentAtByTenant.set(tenantId, new Date());
  return { sent, errors };
}

// ── Test dispatch: send a specific message to all active groups immediately ──
export async function dispatchMessageById(
  tenantId: number,
  messageId: number,
): Promise<{ sent: number; errors: number }> {
  const waStatus = getStatus(tenantId);
  if (waStatus.status !== 'ready') throw new Error('WhatsApp não está conectado');

  const [msg, activeGroups] = await Promise.all([
    queryOne<Message>('SELECT * FROM messages WHERE id = $1 AND tenant_id = $2', [messageId, tenantId]),
    query<Group>('SELECT * FROM groups WHERE tenant_id = $1 AND active = 1', [tenantId]),
  ]);

  if (!msg) throw new Error('Mensagem não encontrada');
  if (activeGroups.length === 0) throw new Error('Nenhum grupo ativo cadastrado');

  const targetGroups = getTargetGroups(msg, activeGroups);
  if (targetGroups.length === 0) throw new Error('Nenhum grupo-alvo para esta mensagem');

  let sent = 0, errors = 0;
  let idx = 0;
  for (const group of targetGroups) {
    if (idx > 0) await groupDispatchDelay();
    idx++;
    try {
      await dispatchMessage(group, msg, tenantId);
      sent++;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.error({ err, groupId: group.id, tenantId }, 'Test dispatch failed');
      await queryRun(
        'INSERT INTO logs (tenant_id, group_id, group_name, message_id, message_preview, status, error_message) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [tenantId, group.id, group.name, msg.id, '(teste)', 'error', errMsg],
      );
      errors++;
    }
  }
  return { sent, errors };
}
