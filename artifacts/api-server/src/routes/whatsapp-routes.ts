import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import {
  getStatus, initializeClient, restartClient, destroyClient,
  sendMessage, sendMediaMessage, sendPttMessage, sendBlocks, deleteRecentBotMessages, leaveGroup,
  removeAllParticipantsAndLeave, getEventsForTenant, type MessageBlock, handleWebhookEvent,
} from '../services/whatsapp.service.js';
import { triggerManualSend, dispatchMessageById } from '../services/scheduler.service.js';
import { requireAuth } from '../lib/auth.js';
import { getTrialStatus, incrementTrialDispatches, TRIAL_MAX_DISPATCHES } from '../lib/trial.js';
import { query, queryOne, queryRun } from '../lib/db.js';
import type { Group } from '../lib/db.js';
import { timingSafeEqual } from 'crypto';
import { persistUploadedFiles } from '../lib/media-store.js';

const uploadsDir = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

const qsStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `qs-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  },
});
const qsUpload = multer({
  storage: qsStorage,
  limits: { fileSize: 256 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = /\.(jpg|jpeg|png|gif|webp|mp4|mov|avi|mkv|webm|ogv|mp3|m4a|wav|ogg|oga|aac|pdf|doc|docx|xls|xlsx|ppt|pptx|zip|rar|txt)$/i;
    cb(null, allowed.test(path.extname(file.originalname)));
  },
});

function tokensMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

// Public router for Evolution API webhooks — must be mounted BEFORE requireAuth/requireSubscription.
export const whatsappWebhookRouter = Router();

whatsappWebhookRouter.post('/api/whatsapp/webhook', async (req: Request, res: Response) => {
  const expectedSecret = process.env['EVOLUTION_WEBHOOK_SECRET'];
  if (expectedSecret) {
    const incoming =
      (req.query['token'] as string) ||
      (req.headers['x-webhook-secret'] as string) ||
      (req.headers['apikey'] as string) ||
      '';
    if (!incoming || !tokensMatch(incoming, expectedSecret)) {
      req.log.warn('[WEBHOOK] Rejeitado: token/segredo inválido');
      res.status(401).json({ error: 'Invalid webhook secret' });
      return;
    }
  }

  try {
    await handleWebhookEvent(req.body);
    res.status(200).json({ ok: true });
  } catch (err) {
    req.log.error({ err }, 'Error handling WhatsApp webhook');
    res.status(500).json({ error: 'Internal server error' });
  }
});

const router = Router();

router.get('/api/whatsapp/status', (req: Request, res: Response) => {
  const tenantId = req.session.tenantId;
  if (!tenantId) { res.status(401).json({ error: 'Não autenticado.' }); return; }
  const status = getStatus(tenantId);
  req.log.info(
    { tenantId, instanceId: status.instanceId, waStatus: status.status, ts: new Date().toISOString() },
    '[PAGE-RENDER] GET /api/whatsapp/status — consultando estado sem recriar instância',
  );
  res.json(status);
});

router.get('/api/whatsapp/events', (req: Request, res: Response) => {
  const tenantId = req.session.tenantId;
  if (!tenantId) { res.status(401).end(); return; }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  // Sem isto o nginx segura os eventos e o QR Code não chega na tela
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  // Send QR/code immediately if available (page may have rendered before they were ready).
  // Do NOT send a 'status' event here — the server-rendered HTML already has the correct
  // initial state, and sending 'disconnected' on connect would trigger an infinite reload loop.
  const currentStatus = getStatus(tenantId);
  req.log.info(
    { tenantId, instanceId: currentStatus.instanceId, waStatus: currentStatus.status, ts: new Date().toISOString() },
    '[SSE-CONNECT] Nova conexão SSE aberta — instanceId deve permanecer o mesmo a cada refresh de página',
  );
  if (currentStatus.status === 'qr_ready' && currentStatus.qrCodeDataUrl) {
    res.write(`data: ${JSON.stringify({ type: 'qr', dataUrl: currentStatus.qrCodeDataUrl })}\n\n`);
  }
  if (currentStatus.status === 'code_ready' && currentStatus.pairingCode) {
    res.write(`data: ${JSON.stringify({ type: 'code', code: currentStatus.pairingCode })}\n\n`);
  }

  // Keep-alive ping every 25s to prevent proxy timeouts
  const pingInterval = setInterval(() => { res.write(': ping\n\n'); }, 25_000);

  const events = getEventsForTenant(tenantId);
  const onStatus = (status: string) => {
    const st = getStatus(tenantId);
    res.write(`data: ${JSON.stringify({ type: 'status', status, reconnecting: st.reconnecting })}\n\n`);
  };
  const onQr = (_qr: string) => {
    const st = getStatus(tenantId);
    res.write(`data: ${JSON.stringify({ type: 'qr', dataUrl: st.qrCodeDataUrl })}\n\n`);
  };
  const onCode = (code: string) => { res.write(`data: ${JSON.stringify({ type: 'code', code })}\n\n`); };
  const onReconnecting = () => { res.write(`data: ${JSON.stringify({ type: 'reconnecting' })}\n\n`); };

  events.on('status', onStatus);
  events.on('qr', onQr);
  events.on('code', onCode);
  events.on('reconnecting', onReconnecting);
  req.on('close', () => {
    clearInterval(pingInterval);
    events.off('status', onStatus);
    events.off('qr', onQr);
    events.off('code', onCode);
    events.off('reconnecting', onReconnecting);
  });
});

router.get('/whatsapp', requireAuth, async (req: Request, res: Response) => {
  const tenantId = req.session.tenantId!;
  const status = getStatus(tenantId);
  req.log.info(
    { tenantId, instanceId: status.instanceId, waStatus: status.status, ts: new Date().toISOString() },
    '[PAGE-RENDER] GET /whatsapp — renderizando página com estado atual (sem recriar instância)',
  );
  const [todaySentRow, totalGroupsRow, lastLog, recentLogs] = await Promise.all([
    queryOne<{ c: number }>(
      "SELECT COUNT(*)::int as c FROM logs WHERE tenant_id=$1 AND status='success' AND (sent_at AT TIME ZONE 'America/Sao_Paulo')::date = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date",
      [tenantId]
    ),
    queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id=$1 AND active=1', [tenantId]),
    queryOne<{ sent_at: string }>("SELECT sent_at FROM logs WHERE tenant_id=$1 AND status='success' ORDER BY sent_at DESC LIMIT 1", [tenantId]),
    query<{ group_name: string; status: string; sent_at: string }>(
      'SELECT group_name, status, sent_at FROM logs WHERE tenant_id=$1 ORDER BY sent_at DESC LIMIT 5', [tenantId]
    ),
  ]);
  res.render('whatsapp', {
    title: 'Status WhatsApp', waStatus: status,
    todaySent: todaySentRow?.c ?? 0,
    totalGroups: totalGroupsRow?.c ?? 0,
    lastSentAt: lastLog?.sent_at ?? null,
    recentLogs,
    success: null, error: null,
  });
});

router.post('/whatsapp/initialize', requireAuth, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const tenantId = req.session.tenantId!;
  const { method, phone_number } = req.body as { method?: string; phone_number?: string };
  // Fire-and-forget — respond immediately; initialization runs in the background.
  // Awaiting client.initialize() would block this HTTP request for 30-150 s.
  if (method === 'phone') {
    void initializeClient(tenantId, { method: 'phone', phoneNumber: phone_number ?? '', fresh: true });
  } else {
    void initializeClient(tenantId, { method: 'qr', fresh: true });
  }
  if (isAjax) { res.json({ ok: true, success: 'Inicializando WhatsApp… aguarde o QR Code.' }); return; }
  res.redirect('/whatsapp');
});

router.post('/whatsapp/restart', requireAuth, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const tid = req.session.tenantId!;
  // Destroy synchronously (stops Chromium), then fire-and-forget re-init.
  // Never await initializeClient here — it would block the HTTP response.
  await destroyClient(tid, true);
  // Fire re-init in background BEFORE responding so status is 'initializing' by the time the page reloads
  setTimeout(() => { void initializeClient(tid, { method: 'qr', fresh: true }); }, 1000);
  if (isAjax) { res.json({ ok: true, success: 'Sessão reiniciada! Aguarde o QR Code.' }); return; }
  res.redirect('/whatsapp');
});

router.post('/whatsapp/disconnect', requireAuth, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  await destroyClient(req.session.tenantId!, true);
  if (isAjax) { res.json({ ok: true, success: 'WhatsApp desconectado.' }); return; }
  res.redirect('/whatsapp');
});

router.post('/whatsapp/send-now', requireAuth, async (req: Request, res: Response) => {
  const tenantId = req.session.tenantId!;
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  try {
    const result = await triggerManualSend(tenantId);
    const msg = `Envio concluído: ${result.sent} mensagens enviadas, ${result.errors} erros.`;
    if (isAjax) {
      res.json({ ok: true, success: msg });
    } else {
      const [todaySentRow, totalGroupsRow, lastLog, recentLogs] = await Promise.all([
        queryOne<{ c: number }>(
          "SELECT COUNT(*)::int as c FROM logs WHERE tenant_id=$1 AND status='success' AND (sent_at AT TIME ZONE 'America/Sao_Paulo')::date = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date",
          [tenantId]
        ),
        queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id=$1 AND active=1', [tenantId]),
        queryOne<{ sent_at: string }>("SELECT sent_at FROM logs WHERE tenant_id=$1 AND status='success' ORDER BY sent_at DESC LIMIT 1", [tenantId]),
        query<{ group_name: string; status: string; sent_at: string }>(
          'SELECT group_name, status, sent_at FROM logs WHERE tenant_id=$1 ORDER BY sent_at DESC LIMIT 5', [tenantId]
        ),
      ]);
      res.render('whatsapp', { title: 'Status WhatsApp', waStatus: getStatus(tenantId), todaySent: todaySentRow?.c ?? 0, totalGroups: totalGroupsRow?.c ?? 0, lastSentAt: lastLog?.sent_at ?? null, recentLogs, success: msg, error: null });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isAjax) {
      res.json({ ok: false, error: msg });
    } else {
      const [todaySentRow, totalGroupsRow, lastLog, recentLogs] = await Promise.all([
        queryOne<{ c: number }>(
          "SELECT COUNT(*)::int as c FROM logs WHERE tenant_id=$1 AND status='success' AND (sent_at AT TIME ZONE 'America/Sao_Paulo')::date = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date",
          [tenantId]
        ),
        queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id=$1 AND active=1', [tenantId]),
        queryOne<{ sent_at: string }>("SELECT sent_at FROM logs WHERE tenant_id=$1 AND status='success' ORDER BY sent_at DESC LIMIT 1", [tenantId]),
        query<{ group_name: string; status: string; sent_at: string }>(
          'SELECT group_name, status, sent_at FROM logs WHERE tenant_id=$1 ORDER BY sent_at DESC LIMIT 5', [tenantId]
        ),
      ]);
      res.render('whatsapp', { title: 'Status WhatsApp', waStatus: getStatus(tenantId), todaySent: todaySentRow?.c ?? 0, totalGroups: totalGroupsRow?.c ?? 0, lastSentAt: lastLog?.sent_at ?? null, recentLogs, success: null, error: msg });
    }
  }
});

router.post('/api/whatsapp/test-send', requireAuth, async (req: Request, res: Response) => {
  const tenantId = req.session.tenantId!;
  const { chatId, message } = req.body as { chatId?: string; message?: string };
  if (!chatId || !message) { res.status(400).json({ ok: false, error: 'chatId e message são obrigatórios' }); return; }
  try {
    await sendMessage(tenantId, chatId, message);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

router.post('/api/whatsapp/cleanup-chat', requireAuth, async (req: Request, res: Response) => {
  const tenantId = req.session.tenantId!;
  const { chatId } = req.body as { chatId?: string };
  if (!chatId) { res.status(400).json({ ok: false, error: 'chatId obrigatório' }); return; }
  try {
    const deleted = await deleteRecentBotMessages(tenantId, chatId);
    res.json({ ok: true, deleted });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

router.post('/api/whatsapp/dissolve-group', requireAuth, async (req: Request, res: Response) => {
  const tenantId = req.session.tenantId!;
  const { chatId } = req.body as { chatId?: string };
  if (!chatId) { res.status(400).json({ ok: false, error: 'chatId obrigatório' }); return; }
  try {
    const result = await removeAllParticipantsAndLeave(tenantId, chatId);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

router.post('/api/whatsapp/leave-group', requireAuth, async (req: Request, res: Response) => {
  const tenantId = req.session.tenantId!;
  const { chatId } = req.body as { chatId?: string };
  if (!chatId) { res.status(400).json({ ok: false, error: 'chatId obrigatório' }); return; }
  try {
    await leaveGroup(tenantId, chatId);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

router.post('/api/whatsapp/quick-send', requireAuth, qsUpload.any(), async (req: Request, res: Response) => {
  const tenantId = req.session.tenantId!;
  const body  = req.body as Record<string, unknown>;
  const files = (req.files as Express.Multer.File[]) ?? [];

  // ── Helper: clean up temp files ────────────────────────────────────────────
  const cleanup = () => { for (const f of files) fs.rmSync(f.path, { force: true }); };

  // ── Helper: parse target groups ────────────────────────────────────────────
  async function resolveGroups(): Promise<{ all: Group[]; target: Group[] } | null> {
    const allGroups = await query<Group>('SELECT * FROM groups WHERE tenant_id = $1 AND active = 1', [tenantId]);
    if (allGroups.length === 0) return null;
    let targetGroups: Group[] = allGroups;
    const rawIds = body['group_ids'];
    if (rawIds) {
      try {
        const parsed = typeof rawIds === 'string' ? (JSON.parse(rawIds) as number[]) : (rawIds as unknown as number[]);
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.length < allGroups.length) {
          const ids = parsed.map(Number).filter(n => !isNaN(n));
          targetGroups = allGroups.filter(g => ids.includes(g.id));
        }
      } catch { /* use all groups */ }
    }
    return { all: allGroups, target: targetGroups };
  }

  // ── Guard: WA ready ────────────────────────────────────────────────────────
  const waStatus = getStatus(tenantId);
  if (waStatus.status !== 'ready') {
    cleanup();
    res.json({ ok: false, error: 'WhatsApp não está conectado. Conecte primeiro.' }); return;
  }

  // ── Guard: trial ───────────────────────────────────────────────────────────
  const tenantRow = await queryOne<{ subscription_status: string }>('SELECT subscription_status FROM tenants WHERE id = $1', [tenantId]);
  const isTrial = tenantRow?.subscription_status === 'trial';
  if (isTrial) {
    const trial = await getTrialStatus(tenantId);
    if (!trial.active) {
      cleanup();
      res.json({ ok: false, error: trial.expired
        ? 'Seu período de teste expirou. Assine o plano para continuar.'
        : 'Você já usou todas as ' + TRIAL_MAX_DISPATCHES + ' mensagens do teste. Assine para continuar.' });
      return;
    }
  }

  // ── New blocks-based path ──────────────────────────────────────────────────
  const blocksJson = typeof body['blocks_json'] === 'string' ? body['blocks_json'] : null;
  if (blocksJson) {
    let blocksMeta: Array<{ id: string; position: number; type: string; content: string; delay_seconds: number }>;
    try { blocksMeta = JSON.parse(blocksJson) as typeof blocksMeta; }
    catch { cleanup(); res.json({ ok: false, error: 'Erro ao processar blocos.' }); return; }

    const filesByIndex = new Map<number, Express.Multer.File>();
    for (const file of files) {
      const m = file.fieldname.match(/^block_(\d+)_media$/);
      if (m) filesByIndex.set(Number(m[1]), file);
    }

    const blocks: MessageBlock[] = blocksMeta.map((meta, i) => {
      const uf = filesByIndex.get(i);
      return {
        id:            meta.id,
        position:      i,
        type:          meta.type as MessageBlock['type'],
        content:       meta.content || '',
        delay_seconds: Number(meta.delay_seconds) || 0,
        media_path:    uf ? `uploads/${uf.filename}` : null,
        media_filename: uf ? uf.originalname : null,
      };
    });

    if (!blocks.some(b => b.content?.trim() || b.media_path)) {
      cleanup();
      res.json({ ok: false, error: 'Adicione pelo menos um bloco com conteúdo.' }); return;
    }

    const grps = await resolveGroups();
    if (!grps || grps.all.length === 0) { cleanup(); res.json({ ok: false, error: 'Nenhum grupo ativo cadastrado.' }); return; }
    if (grps.target.length === 0)       { cleanup(); res.json({ ok: false, error: 'Nenhum grupo selecionado.' }); return; }

    const firstText = blocks.find(b => b.content?.trim())?.content ?? '';
    const preview   = firstText.length > 100 ? firstText.slice(0, 100) + '...' : (firstText || `[${blocks.length} bloco(s)]`);

    let sent = 0, errors = 0;
    for (const group of grps.target) {
      if (isTrial && (await getTrialStatus(tenantId)).limitReached) break;
      try {
        await sendBlocks(tenantId, group.whatsapp_id, blocks);
        await queryRun(
          'INSERT INTO logs (tenant_id, group_id, group_name, message_id, message_preview, status, error_message) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [tenantId, group.id, group.name, null, preview, 'success', null]
        );
        if (isTrial) await incrementTrialDispatches(tenantId);
        sent++;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await queryRun(
          'INSERT INTO logs (tenant_id, group_id, group_name, message_id, message_preview, status, error_message) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [tenantId, group.id, group.name, null, preview, 'error', errMsg]
        );
        errors++;
      }
    }

    await persistUploadedFiles(files, tenantId);
    cleanup();
    res.json({ ok: true, sent, errors, total: grps.target.length });
    return;
  }

  // ── Legacy path (backward compat) ─────────────────────────────────────────
  const mediaType = ((body['media_type'] as string) || 'text').toLowerCase();
  const content   = ((body['content']    as string) || '').trim();
  const caption   = ((body['caption']   as string) || '').trim();
  const uploadedFile = files[0] ?? null;

  if (mediaType === 'text' && !content) {
    cleanup(); res.json({ ok: false, error: 'Digite uma mensagem para enviar.' }); return;
  }
  if ((mediaType === 'photo' || mediaType === 'video' || mediaType === 'audio') && !uploadedFile) {
    cleanup(); res.json({ ok: false, error: 'Selecione um arquivo para enviar.' }); return;
  }

  const grps = await resolveGroups();
  if (!grps || grps.all.length === 0) { cleanup(); res.json({ ok: false, error: 'Nenhum grupo ativo cadastrado.' }); return; }
  if (grps.target.length === 0)       { cleanup(); res.json({ ok: false, error: 'Nenhum grupo selecionado.' }); return; }

  const filePath    = uploadedFile ? path.resolve(process.cwd(), uploadedFile.path) : null;
  const previewText = content || caption || `[${mediaType}]`;
  const preview     = previewText.length > 100 ? previewText.slice(0, 100) + '...' : previewText;

  let sent = 0, errors = 0;
  for (const group of grps.target) {
    if (isTrial && (await getTrialStatus(tenantId)).limitReached) break;
    try {
      if (mediaType === 'text') {
        await sendMessage(tenantId, group.whatsapp_id, content);
      } else if ((mediaType === 'photo' || mediaType === 'video') && filePath) {
        await sendMediaMessage(tenantId, group.whatsapp_id, [filePath], caption);
      } else if (mediaType === 'audio' && filePath) {
        await sendPttMessage(tenantId, group.whatsapp_id, filePath);
      }
      await queryRun(
        'INSERT INTO logs (tenant_id, group_id, group_name, message_id, message_preview, status, error_message) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [tenantId, group.id, group.name, null, preview, 'success', null]
      );
      if (isTrial) await incrementTrialDispatches(tenantId);
      sent++;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      await queryRun(
        'INSERT INTO logs (tenant_id, group_id, group_name, message_id, message_preview, status, error_message) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [tenantId, group.id, group.name, null, preview, 'error', errMsg]
      );
      errors++;
    }
  }

  res.json({ ok: true, sent, errors, total: grps.target.length });
});

// Test-dispatch a specific message to all its target groups immediately
router.post('/api/whatsapp/dispatch-message', requireAuth, async (req: Request, res: Response) => {
  const tenantId = req.session.tenantId!;
  const messageId = Number((req.body as Record<string, unknown>)['message_id']);
  if (!messageId || isNaN(messageId)) {
    res.json({ ok: false, error: 'message_id inválido' });
    return;
  }
  try {
    const result = await dispatchMessageById(tenantId, messageId);
    res.json({ ok: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.json({ ok: false, error: msg });
  }
});

router.get('/api/whatsapp/groups', requireAuth, async (req: Request, res: Response) => {
  const tenantId = req.session.tenantId!;
  const groups = await query('SELECT id, name FROM groups WHERE tenant_id = $1 AND active = 1 ORDER BY name ASC', [tenantId]);
  res.json({ ok: true, groups });
});

export default router;
