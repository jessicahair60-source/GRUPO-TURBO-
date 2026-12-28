import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { query, queryOne, queryRun, getSetting } from '../lib/db.js';
import type { Message, Group } from '../lib/db.js';
import { persistUploadedFiles } from '../lib/media-store.js';

const router = Router();

const uploadsDir = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 64 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const extOk = /\.(jpg|jpeg|png|gif|webp|mp4|mov|avi|mkv|3gp|ogg|mp3|wav|m4a|webm|oga|pdf|doc|docx|xls|xlsx|ppt|pptx|zip|rar|txt)$/i.test(
      path.extname(file.originalname)
    );
    const mimeOk = /^(image|video|audio|application)\//.test(file.mimetype);
    cb(null, extOk || mimeOk);
  },
});

interface BlockMeta {
  id: string;
  position: number;
  type: string;
  content: string;
  delay_seconds: number;
  existing_media_path?: string | null;
  existing_media_filename?: string | null;
}

interface ProcessedBlock {
  id: string;
  position: number;
  type: string;
  content: string;
  delay_seconds: number;
  media_path: string | null;
  media_filename: string | null;
}

function processBlocks(
  blocksJson: string,
  files: Express.Multer.File[],
  oldBlocksJson?: string | null,
): ProcessedBlock[] {
  const metas = JSON.parse(blocksJson) as BlockMeta[];

  // Build map: block index → uploaded file
  const filesByIndex = new Map<number, Express.Multer.File>();
  for (const file of files) {
    const m = file.fieldname.match(/^block_(\d+)_media$/);
    if (m) filesByIndex.set(Number(m[1]), file);
  }

  // Build map: block id → old media paths (for edit mode)
  const oldById = new Map<string, { media_path: string | null; media_filename: string | null }>();
  if (oldBlocksJson) {
    try {
      const oldBlocks = JSON.parse(oldBlocksJson) as ProcessedBlock[];
      for (const ob of oldBlocks) oldById.set(ob.id, { media_path: ob.media_path, media_filename: ob.media_filename });
    } catch { /* ignore */ }
  }

  return metas.map((meta, i) => {
    const uploadedFile = filesByIndex.get(i);
    let mediaPath: string | null = null;
    let mediaFilename: string | null = null;

    if (uploadedFile) {
      mediaPath     = `uploads/${uploadedFile.filename}`;
      mediaFilename = uploadedFile.originalname;
    } else if (meta.existing_media_path) {
      mediaPath     = meta.existing_media_path;
      mediaFilename = meta.existing_media_filename || null;
    } else {
      // Fall back to old block media (by id) for edit mode
      const old = oldById.get(meta.id);
      mediaPath     = old?.media_path     ?? null;
      mediaFilename = old?.media_filename ?? null;
    }

    return {
      id:            meta.id,
      position:      i,
      type:          meta.type || 'text',
      content:       meta.content || '',
      delay_seconds: Number(meta.delay_seconds) || 0,
      media_path:    mediaPath,
      media_filename: mediaFilename,
    };
  });
}

async function allMessages(tid: number): Promise<Message[]> {
  return query<Message>(
    'SELECT * FROM messages WHERE tenant_id = $1 ORDER BY (send_hour IS NULL) ASC, send_hour ASC, send_minute ASC, created_at DESC',
    [tid]
  );
}

function parseContentField(body: Record<string, unknown>): string {
  const raw = body['content'];
  if (Array.isArray(raw)) {
    const texts = (raw as string[]).map((t) => t.trim()).filter(Boolean);
    if (texts.length === 0) return '';
    if (texts.length === 1) return texts[0]!;
    return JSON.stringify(texts);
  }
  return typeof raw === 'string' ? raw.trim() : '';
}

function parseTimeField(send_time?: string): { hour: number | null; minute: number } {
  if (!send_time || send_time.trim() === '') return { hour: null, minute: 0 };
  const [h, m] = send_time.split(':').map(Number);
  if (isNaN(h!) || h! < 0 || h! > 23) return { hour: null, minute: 0 };
  const minute = (!isNaN(m!) && m! >= 0 && m! <= 59) ? m! : 0;
  return { hour: h!, minute };
}

function parseSendDays(body: Record<string, unknown>): string | null {
  const raw = body['send_days'];
  if (Array.isArray(raw)) {
    const days = (raw as string[]).filter(d => /^[0-6]$/.test(d));
    if (days.length === 0 || days.length === 7) return null;
    return days.join(',');
  }
  if (typeof raw === 'string' && /^[0-6](,[0-6])*$/.test(raw.trim())) {
    const parts = raw.trim().split(',');
    return parts.length === 7 ? null : raw.trim();
  }
  return null;
}

function parseGroupIds(body: Record<string, unknown>): string | null {
  const raw = body['group_ids'];
  if (Array.isArray(raw)) {
    const ids = (raw as string[]).map(Number).filter(n => !isNaN(n) && n > 0);
    return ids.length > 0 ? JSON.stringify(ids) : null;
  }
  if (typeof raw === 'string') {
    const n = Number(raw);
    if (!isNaN(n) && n > 0) return JSON.stringify([n]);
  }
  return null;
}

async function getStatsAndNext(tid: number) {
  const [totalRow, activeRow, pausedRow, scheduledRow, todayRow, groupsRow, scheduledTimes] = await Promise.all([
    queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM messages WHERE tenant_id = $1', [tid]),
    queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM messages WHERE tenant_id = $1 AND active = 1', [tid]),
    queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM messages WHERE tenant_id = $1 AND active = 0', [tid]),
    queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM messages WHERE tenant_id = $1 AND active = 1 AND send_hour IS NOT NULL', [tid]),
    queryOne<{ c: number }>(
      "SELECT COUNT(*)::int as c FROM logs WHERE tenant_id = $1 AND status='success' AND (sent_at AT TIME ZONE 'America/Sao_Paulo')::date = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date",
      [tid]
    ),
    queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id = $1 AND active = 1', [tid]),
    query<{ send_hour: number; send_minute: number }>(
      'SELECT DISTINCT send_hour, COALESCE(send_minute,0) as send_minute FROM messages WHERE tenant_id=$1 AND active=1 AND send_hour IS NOT NULL ORDER BY send_hour, send_minute',
      [tid]
    ),
  ]);

  let nextSendTime: string | null = null;
  if (scheduledTimes.length > 0) {
    const now = new Date();
    const h = now.getHours(); const m = now.getMinutes();
    const upcoming = scheduledTimes.find(t => t.send_hour > h || (t.send_hour === h && t.send_minute > m));
    const next = upcoming ?? scheduledTimes[0];
    nextSendTime = `${String(next!.send_hour).padStart(2, '0')}:${String(next!.send_minute).padStart(2, '0')}`;
  }

  return {
    totalMessages: totalRow?.c ?? 0,
    activeMessages: activeRow?.c ?? 0,
    pausedMessages: pausedRow?.c ?? 0,
    scheduledCount: scheduledRow?.c ?? 0,
    todaySent: todayRow?.c ?? 0,
    totalGroups: groupsRow?.c ?? 0,
    nextSendTime,
  };
}

router.get('/messages', async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const tab = (['active', 'paused', 'scheduled'].includes(req.query.tab as string)) ? (req.query.tab as string) : 'all';
  const page    = Math.max(1, parseInt((req.query.page as string) || '1', 10));
  const perPage = 10;

  const [stats, groups, filteredTotalRow] = await Promise.all([
    getStatsAndNext(tid),
    query<Group>('SELECT * FROM groups WHERE tenant_id = $1 AND active = 1 ORDER BY name ASC', [tid]),
    queryOne<{ c: number }>(
      `SELECT COUNT(*)::int as c FROM messages WHERE tenant_id = $1${
        tab === 'active' ? ' AND active = 1' : tab === 'paused' ? ' AND active = 0' : tab === 'scheduled' ? ' AND active = 1 AND send_hour IS NOT NULL' : ''
      }`,
      [tid]
    ),
  ]);

  const filteredTotal = filteredTotalRow?.c ?? 0;
  const totalPages = Math.max(1, Math.ceil(filteredTotal / perPage));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * perPage;

  const filterSQL = tab === 'active' ? ' AND active = 1' : tab === 'paused' ? ' AND active = 0' : tab === 'scheduled' ? ' AND active = 1 AND send_hour IS NOT NULL' : '';
  const messages = await query<Message>(
    `SELECT * FROM messages WHERE tenant_id = $1${filterSQL} ORDER BY (send_hour IS NULL) ASC, send_hour ASC, send_minute ASC, created_at DESC LIMIT $2 OFFSET $3`,
    [tid, perPage, offset]
  );

  res.render('messages', {
    title: 'Mensagens',
    messages, tab, page: safePage, totalPages, filteredTotal,
    groups, ...stats, success: null, error: null,
  });
});

router.post('/messages', upload.any(), async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const body   = req.body as Record<string, unknown>;
  const tid    = req.session.tenantId!;
  const files  = (req.files as Express.Multer.File[]) ?? [];

  const blocksJson = typeof body['blocks_json'] === 'string' ? body['blocks_json'] : null;

  if (blocksJson) {
    let blocks: ProcessedBlock[];
    try { blocks = processBlocks(blocksJson, files); }
    catch {
      for (const f of files) fs.rmSync(f.path, { force: true });
      if (isAjax) { res.json({ ok: false, error: 'Erro ao processar blocos.' }); return; }
      res.redirect('/messages'); return;
    }

    const hasContent = blocks.some(b => (b.content?.trim()) || b.media_path);
    if (!hasContent) {
      for (const f of files) fs.rmSync(f.path, { force: true });
      if (isAjax) { res.json({ ok: false, error: 'Adicione pelo menos um bloco com conteúdo.' }); return; }
      res.redirect('/messages'); return;
    }

    const { hour, minute } = parseTimeField(body['send_time'] as string | undefined);
    const send_days  = parseSendDays(body);
    const group_ids  = parseGroupIds(body);
    const active     = body['active_flag'] !== undefined ? 1 : 0;

    try {
      await queryRun(
        'INSERT INTO messages (tenant_id, content, send_hour, send_minute, send_days, group_ids, media_paths, blocks, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [tid, '', hour, minute, send_days, group_ids, null, JSON.stringify(blocks), active]
      );
    } catch {
      for (const f of files) fs.rmSync(f.path, { force: true });
      if (isAjax) { res.json({ ok: false, error: 'Erro ao salvar mensagem.' }); return; }
      res.redirect('/messages'); return;
    }

    void persistUploadedFiles(files, tid);

    if (isAjax) { res.json({ ok: true, success: 'Sequência criada com sucesso!' }); return; }
    res.redirect('/messages');
    return;
  }

  // ── Legacy path (text + media_paths) ──────────────────────────────────────
  const content = parseContentField(body);
  if (!content && files.length === 0) {
    if (isAjax) { res.json({ ok: false, error: 'Digite uma mensagem ou adicione uma mídia.' }); return; }
    const [grps, stats] = await Promise.all([
      query<Group>('SELECT * FROM groups WHERE tenant_id = $1 AND active = 1 ORDER BY name ASC', [tid]),
      getStatsAndNext(tid),
    ]);
    res.render('messages', { title: 'Mensagens', messages: await allMessages(tid), groups: grps, error: 'Digite uma mensagem ou adicione uma mídia.', success: null, tab: 'all', page: 1, totalPages: 1, filteredTotal: 0, ...stats });
    return;
  }

  const { hour, minute } = parseTimeField(body['send_time'] as string | undefined);
  const send_days  = parseSendDays(body);
  const group_ids  = parseGroupIds(body);
  const active     = body['active_flag'] !== undefined ? 1 : 0;
  const mediaPaths = files.map((f) => `uploads/${f.filename}`);

  try {
    await queryRun(
      'INSERT INTO messages (tenant_id, content, send_hour, send_minute, send_days, group_ids, media_paths, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [tid, content, hour, minute, send_days, group_ids, mediaPaths.length > 0 ? JSON.stringify(mediaPaths) : null, active]
    );
  } catch {
    const msg = 'Erro ao salvar mensagem. Tente novamente.';
    if (isAjax) { res.json({ ok: false, error: msg }); return; }
    const [grps, stats] = await Promise.all([
      query<Group>('SELECT * FROM groups WHERE tenant_id = $1 AND active = 1 ORDER BY name ASC', [tid]),
      getStatsAndNext(tid),
    ]);
    res.render('messages', { title: 'Mensagens', messages: await allMessages(tid), groups: grps, error: msg, success: null, tab: 'all', page: 1, totalPages: 1, filteredTotal: 0, ...stats });
    return;
  }

  void persistUploadedFiles(files, tid);

  if (isAjax) { res.json({ ok: true, success: 'Mensagem criada com sucesso!' }); return; }
  res.redirect('/messages');
});

router.get('/api/messages/:id', async (req: Request, res: Response) => {
  const { id } = req.params as { id: string };
  const tid = req.session.tenantId!;
  const msg = await queryOne<Message>('SELECT * FROM messages WHERE id = $1 AND tenant_id = $2', [Number(id), tid]);
  if (!msg) { res.status(404).json({ error: 'Not found' }); return; }
  res.json(msg);
});

router.post('/messages/:id/edit', upload.any(), async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  const body   = req.body as Record<string, unknown>;
  const tid    = req.session.tenantId!;
  const msg    = await queryOne<Message>('SELECT * FROM messages WHERE id = $1 AND tenant_id = $2', [Number(id), tid]);
  if (!msg) {
    if (isAjax) { res.json({ ok: false, error: 'Mensagem não encontrada.' }); return; }
    res.redirect('/messages'); return;
  }

  const files      = (req.files as Express.Multer.File[]) ?? [];
  const blocksJson = typeof body['blocks_json'] === 'string' ? body['blocks_json'] : null;

  if (blocksJson) {
    let blocks: ProcessedBlock[];
    const oldBlocksJson = msg.blocks ? JSON.stringify(msg.blocks) : null;
    try { blocks = processBlocks(blocksJson, files, oldBlocksJson); }
    catch {
      for (const f of files) fs.rmSync(f.path, { force: true });
      if (isAjax) { res.json({ ok: false, error: 'Erro ao processar blocos.' }); return; }
      res.redirect('/messages'); return;
    }

    const { hour, minute } = parseTimeField(body['send_time'] as string | undefined);
    const send_days = parseSendDays(body);
    const group_ids = parseGroupIds(body);

    await queryRun(
      'UPDATE messages SET content=$1, send_hour=$2, send_minute=$3, send_days=$4, group_ids=$5, blocks=$6, media_paths=NULL WHERE id=$7 AND tenant_id=$8',
      ['', hour, minute, send_days, group_ids, JSON.stringify(blocks), Number(id), tid]
    );

    if (isAjax) { res.json({ ok: true, success: 'Sequência atualizada!' }); return; }
    res.redirect('/messages');
    return;
  }

  // ── Legacy edit ────────────────────────────────────────────────────────────
  const content    = parseContentField(body);
  const keep_media = body['keep_media'] as string | undefined;
  const newPaths   = files.map((f) => `uploads/${f.filename}`);
  let mediaPaths: string[] = [];
  if (keep_media !== '0' && msg.media_paths) {
    try { mediaPaths = JSON.parse(msg.media_paths) as string[]; } catch { /* ignore */ }
  }
  mediaPaths = [...mediaPaths, ...newPaths];

  const { hour, minute } = parseTimeField(body['send_time'] as string | undefined);
  const send_days = parseSendDays(body);
  const group_ids = parseGroupIds(body);

  await queryRun(
    'UPDATE messages SET content=$1, send_hour=$2, send_minute=$3, send_days=$4, group_ids=$5, media_paths=$6 WHERE id=$7 AND tenant_id=$8',
    [content, hour, minute, send_days, group_ids, mediaPaths.length > 0 ? JSON.stringify(mediaPaths) : null, Number(id), tid]
  );

  if (isAjax) { res.json({ ok: true, success: 'Mensagem atualizada!' }); return; }
  res.redirect('/messages');
});

router.post('/messages/:id/toggle', async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  const tid = req.session.tenantId!;
  const msg = await queryOne<Message>('SELECT * FROM messages WHERE id = $1 AND tenant_id = $2', [Number(id), tid]);
  if (!msg) {
    if (isAjax) { res.json({ ok: false, error: 'Mensagem não encontrada.' }); return; }
    res.redirect('/messages'); return;
  }
  const nextActive = msg.active ? 0 : 1;
  await queryRun('UPDATE messages SET active = $1 WHERE id = $2 AND tenant_id = $3', [nextActive, Number(id), tid]);
  if (isAjax) { res.json({ ok: true, success: nextActive ? 'Mensagem ativada!' : 'Mensagem pausada.' }); return; }
  res.redirect('/messages');
});

router.post('/messages/:id/delete', async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  const tid = req.session.tenantId!;
  const msg = await queryOne<Message>('SELECT * FROM messages WHERE id = $1 AND tenant_id = $2', [Number(id), tid]);

  // Clean up all media files (legacy media_paths + block media)
  if (msg) {
    if (msg.media_paths) {
      try {
        const paths = JSON.parse(msg.media_paths) as string[];
        for (const p of paths) fs.rmSync(path.resolve(process.cwd(), p), { force: true });
      } catch { /* ignore */ }
    }
    if (msg.blocks) {
      try {
        const blocks = (typeof msg.blocks === 'string' ? JSON.parse(msg.blocks) : msg.blocks) as Array<{ media_path?: string | null }>;
        for (const b of blocks) {
          if (b.media_path) fs.rmSync(path.resolve(process.cwd(), b.media_path), { force: true });
        }
      } catch { /* ignore */ }
    }
  }

  await queryRun('DELETE FROM messages WHERE id = $1 AND tenant_id = $2', [Number(id), tid]);
  if (isAjax) { res.json({ ok: true, success: 'Mensagem excluída.' }); return; }
  res.redirect('/messages');
});

export default router;
