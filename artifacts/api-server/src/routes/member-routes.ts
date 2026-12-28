import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { query, queryOne, queryRun } from '../lib/db.js';
import { requireAuth, requireOwner } from '../lib/auth.js';

const router = Router();

// All /admin/members routes require the system owner
router.use('/admin/members', requireOwner);

const uploadsDir = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `member-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 256 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = /\.(jpg|jpeg|png|gif|webp|mp4|mov|avi|mkv|webm|ogv|mp3|m4a|wav|ogg)$/i;
    cb(null, allowed.test(path.extname(file.originalname)));
  },
});

interface MemberCategory {
  id: number;
  tenant_id: number;
  title: string;
  description: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

interface MemberModule {
  id: number;
  tenant_id: number;
  title: string;
  description: string;
  cover_image: string | null;
  category_id: number | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

interface MemberLesson {
  id: number;
  module_id: number;
  tenant_id: number;
  title: string;
  description: string;
  video_url: string | null;
  video_type: string;
  cover_image: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

async function getModule(id: number, tenantId: number): Promise<MemberModule | undefined> {
  return queryOne<MemberModule>(
    'SELECT * FROM member_modules WHERE id = $1 AND tenant_id = $2',
    [id, tenantId]
  );
}

async function getCategory(id: number, tenantId: number): Promise<MemberCategory | undefined> {
  return queryOne<MemberCategory>(
    'SELECT * FROM member_categories WHERE id = $1 AND tenant_id = $2',
    [id, tenantId]
  );
}

async function getLessons(moduleId: number, tenantId: number): Promise<MemberLesson[]> {
  return query<MemberLesson>(
    'SELECT * FROM member_lessons WHERE module_id = $1 AND tenant_id = $2 ORDER BY sort_order ASC, created_at ASC',
    [moduleId, tenantId]
  );
}

function rmFile(p: string | null | undefined): void {
  if (p) { try { fs.rmSync(path.resolve(process.cwd(), p), { force: true }); } catch {} }
}

function isAjax(req: Request): boolean {
  return req.headers['x-requested-with'] === 'XMLHttpRequest';
}

/* ══════════════════════════════════════════════════════════════════════════════
   ADMIN — CATEGORIES
   ══════════════════════════════════════════════════════════════════════════════ */

router.post('/admin/members/categories', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const { title, description } = req.body as Record<string, string>;
  if (!title?.trim()) {
    if (isAjax(req)) return void res.json({ ok: false, error: 'Título da categoria é obrigatório.' });
    res.redirect('/admin/members?err=' + encodeURIComponent('Título da categoria é obrigatório.')); return;
  }
  const maxOrder = await queryOne<{ max: number }>('SELECT COALESCE(MAX(sort_order),0) as max FROM member_categories WHERE tenant_id=$1', [tid]);
  await queryRun('INSERT INTO member_categories (tenant_id,title,description,sort_order) VALUES ($1,$2,$3,$4)',
    [tid, title.trim(), description?.trim() || '', (maxOrder?.max ?? 0) + 1]);
  if (isAjax(req)) return void res.json({ ok: true, success: 'Categoria criada!' });
  res.redirect('/admin/members?msg=' + encodeURIComponent('Categoria criada!'));
});

router.post('/admin/members/categories/reorder', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const { order } = req.body as { order?: string[] };
  if (!order || !Array.isArray(order)) { res.json({ ok: false }); return; }
  for (let i = 0; i < order.length; i++) {
    await queryRun('UPDATE member_categories SET sort_order=$1,updated_at=NOW() WHERE id=$2 AND tenant_id=$3',
      [i + 1, Number(order[i]), tid]);
  }
  res.json({ ok: true });
});

router.post('/admin/members/categories/:catId/edit', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const cat = await getCategory(Number(req.params.catId), tid);
  if (!cat) {
    if (isAjax(req)) return void res.json({ ok: false, error: 'Categoria não encontrada.' });
    res.redirect('/admin/members?err=' + encodeURIComponent('Categoria não encontrada.')); return;
  }
  const { title, description } = req.body as Record<string, string>;
  if (!title?.trim()) {
    if (isAjax(req)) return void res.json({ ok: false, error: 'Título obrigatório.' });
    res.redirect('/admin/members?err=' + encodeURIComponent('Título obrigatório.')); return;
  }
  await queryRun('UPDATE member_categories SET title=$1,description=$2,updated_at=NOW() WHERE id=$3 AND tenant_id=$4',
    [title.trim(), description?.trim() || '', cat.id, tid]);
  if (isAjax(req)) return void res.json({ ok: true, success: 'Categoria atualizada!' });
  res.redirect('/admin/members?msg=' + encodeURIComponent('Categoria atualizada!'));
});

router.post('/admin/members/categories/:catId/delete', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const cat = await getCategory(Number(req.params.catId), tid);
  if (!cat) {
    if (isAjax(req)) return void res.json({ ok: false, error: 'Categoria não encontrada.' });
    res.redirect('/admin/members?err=' + encodeURIComponent('Categoria não encontrada.')); return;
  }
  await queryRun('UPDATE member_modules SET category_id=NULL WHERE category_id=$1 AND tenant_id=$2', [cat.id, tid]);
  await queryRun('DELETE FROM member_categories WHERE id=$1 AND tenant_id=$2', [cat.id, tid]);
  if (isAjax(req)) return void res.json({ ok: true, success: 'Categoria excluída.' });
  res.redirect('/admin/members?msg=' + encodeURIComponent('Categoria excluída. Módulos movidos para "Sem categoria".'));
});

/* ══════════════════════════════════════════════════════════════════════════════
   ADMIN — MODULES
   ══════════════════════════════════════════════════════════════════════════════ */

router.get('/admin/members', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const categories = await query<MemberCategory>(
    'SELECT * FROM member_categories WHERE tenant_id=$1 ORDER BY sort_order ASC, created_at ASC', [tid]);
  const modules = await query<MemberModule & { lesson_count: number }>(
    `SELECT mm.*, COALESCE(lc.cnt, 0)::int as lesson_count
     FROM member_modules mm
     LEFT JOIN (SELECT module_id, COUNT(*)::int as cnt FROM member_lessons WHERE tenant_id=$1 GROUP BY module_id) lc
     ON lc.module_id = mm.id
     WHERE mm.tenant_id=$1
     ORDER BY mm.sort_order ASC, mm.created_at ASC`, [tid]);
  const flash = req.query.msg as string | undefined;
  const flashErr = req.query.err as string | undefined;
  res.render('admin-members', { title: 'Área de Membros', categories, modules, flash: flash ?? null, flashErr: flashErr ?? null });
});

router.post('/admin/members', requireAuth, upload.single('cover'), async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const { title, description, category_id } = req.body as Record<string, string>;
  if (!title?.trim()) { res.redirect('/admin/members?err=' + encodeURIComponent('Título do módulo é obrigatório.')); return; }
  const coverImage = req.file ? `uploads/${req.file.filename}` : null;
  const catId = category_id ? Number(category_id) : null;
  const maxOrder = await queryOne<{ max: number }>('SELECT COALESCE(MAX(sort_order),0) as max FROM member_modules WHERE tenant_id=$1', [tid]);
  await queryRun(
    'INSERT INTO member_modules (tenant_id,title,description,cover_image,category_id,sort_order) VALUES ($1,$2,$3,$4,$5,$6)',
    [tid, title.trim(), description?.trim() || '', coverImage, catId, (maxOrder?.max ?? 0) + 1]);
  res.redirect('/admin/members?msg=' + encodeURIComponent('Módulo criado!'));
});

router.post('/admin/members/reorder', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const { order } = req.body as { order?: string[] };
  if (!order || !Array.isArray(order)) { res.json({ ok: false }); return; }
  for (let i = 0; i < order.length; i++) {
    await queryRun('UPDATE member_modules SET sort_order=$1,updated_at=NOW() WHERE id=$2 AND tenant_id=$3',
      [i + 1, Number(order[i]), tid]);
  }
  res.json({ ok: true });
});

router.post('/admin/members/:id/edit', requireAuth, upload.single('cover'), async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const mod = await getModule(Number(req.params.id), tid);
  if (!mod) { res.redirect('/admin/members?err=' + encodeURIComponent('Módulo não encontrado.')); return; }
  const { title, description, remove_cover, category_id } = req.body as Record<string, string>;
  const coverImage = req.file ? `uploads/${req.file.filename}` : (remove_cover ? null : mod.cover_image);
  if (remove_cover && mod.cover_image) rmFile(mod.cover_image);
  const catId = category_id ? Number(category_id) : null;
  await queryRun(
    'UPDATE member_modules SET title=$1,description=$2,cover_image=$3,category_id=$4,updated_at=NOW() WHERE id=$5 AND tenant_id=$6',
    [title.trim(), description?.trim() || '', coverImage, catId, mod.id, tid]);
  res.redirect('/admin/members?msg=' + encodeURIComponent('Módulo atualizado!'));
});

router.post('/admin/members/:id/delete', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const mod = await getModule(Number(req.params.id), tid);
  if (!mod) {
    if (isAjax(req)) return void res.json({ ok: false, error: 'Módulo não encontrado.' });
    res.redirect('/admin/members?err=' + encodeURIComponent('Módulo não encontrado.')); return;
  }
  const lessons = await getLessons(mod.id, tid);
  for (const l of lessons) {
    rmFile(l.cover_image);
    if (l.video_type === 'upload') rmFile(l.video_url);
  }
  rmFile(mod.cover_image);
  await queryRun('DELETE FROM member_lessons WHERE module_id=$1 AND tenant_id=$2', [mod.id, tid]);
  await queryRun('DELETE FROM member_modules WHERE id=$1 AND tenant_id=$2', [mod.id, tid]);
  if (isAjax(req)) return void res.json({ ok: true, success: 'Módulo e aulas excluídos.' });
  res.redirect('/admin/members?msg=' + encodeURIComponent('Módulo e aulas excluídos.'));
});

/* ══════════════════════════════════════════════════════════════════════════════
   ADMIN — LESSONS
   ══════════════════════════════════════════════════════════════════════════════ */

router.get('/admin/members/:id/lessons', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const mod = await getModule(Number(req.params.id), tid);
  if (!mod) { res.redirect('/admin/members?err=' + encodeURIComponent('Módulo não encontrado.')); return; }
  const lessons = await getLessons(mod.id, tid);
  const flash = req.query.msg as string | undefined;
  const flashErr = req.query.err as string | undefined;
  res.render('admin-members-lessons', { title: 'Aulas — ' + mod.title, module: mod, lessons, flash: flash ?? null, flashErr: flashErr ?? null });
});

router.post('/admin/members/:id/lessons', requireAuth, upload.fields([
  { name: 'cover', maxCount: 1 },
  { name: 'video', maxCount: 1 },
]), async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const mod = await getModule(Number(req.params.id), tid);
  if (!mod) { res.redirect('/admin/members?err=' + encodeURIComponent('Módulo não encontrado.')); return; }
  const { title, description, video_url, video_type } = req.body as Record<string, string>;
  if (!title?.trim()) { res.redirect(`/admin/members/${req.params.id}/lessons?err=` + encodeURIComponent('Título obrigatório.')); return; }
  const files = req.files as Record<string, Express.Multer.File[]>;
  const coverImage = files?.cover?.[0] ? `uploads/${files.cover[0].filename}` : null;
  const uploadedVideo = files?.video?.[0] ? `uploads/${files.video[0].filename}` : null;
  const vtype = video_type === 'upload' ? 'upload' : 'url';
  const vurl = vtype === 'upload' ? uploadedVideo : (video_url?.trim() || null);
  const maxOrder = await queryOne<{ max: number }>('SELECT COALESCE(MAX(sort_order),0) as max FROM member_lessons WHERE module_id=$1 AND tenant_id=$2', [mod.id, tid]);
  await queryRun(
    'INSERT INTO member_lessons (module_id,tenant_id,title,description,video_url,video_type,cover_image,sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [mod.id, tid, title.trim(), description?.trim() || '', vurl, vtype, coverImage, (maxOrder?.max ?? 0) + 1]);
  res.redirect(`/admin/members/${req.params.id}/lessons?msg=` + encodeURIComponent('Aula criada!'));
});

router.post('/admin/members/:id/lessons/:lid/edit', requireAuth, upload.fields([
  { name: 'cover', maxCount: 1 },
  { name: 'video', maxCount: 1 },
]), async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const mod = await getModule(Number(req.params.id), tid);
  if (!mod) { res.redirect('/admin/members?err=' + encodeURIComponent('Módulo não encontrado.')); return; }
  const lesson = await queryOne<MemberLesson>(
    'SELECT * FROM member_lessons WHERE id=$1 AND module_id=$2 AND tenant_id=$3',
    [Number(req.params.lid), mod.id, tid]);
  if (!lesson) { res.redirect(`/admin/members/${req.params.id}/lessons?err=` + encodeURIComponent('Aula não encontrada.')); return; }
  const { title, description, video_url, video_type, remove_cover, remove_video } = req.body as Record<string, string>;
  const files = req.files as Record<string, Express.Multer.File[]>;
  const coverImage = files?.cover?.[0] ? `uploads/${files.cover[0].filename}` : (remove_cover ? null : lesson.cover_image);
  if (remove_cover && lesson.cover_image) rmFile(lesson.cover_image);
  const vtype = video_type === 'upload' ? 'upload' : 'url';
  const uploadedVideo = files?.video?.[0] ? `uploads/${files.video[0].filename}` : null;
  const vurl = vtype === 'upload' ? (uploadedVideo || (remove_video ? null : lesson.video_url)) : (video_url?.trim() || null);
  if (uploadedVideo && lesson.video_url && lesson.video_type === 'upload') rmFile(lesson.video_url);
  await queryRun(
    'UPDATE member_lessons SET title=$1,description=$2,video_url=$3,video_type=$4,cover_image=$5,updated_at=NOW() WHERE id=$6 AND tenant_id=$7',
    [title.trim(), description?.trim() || '', vurl, vtype, coverImage, lesson.id, tid]);
  res.redirect(`/admin/members/${req.params.id}/lessons?msg=` + encodeURIComponent('Aula atualizada!'));
});

router.post('/admin/members/:id/lessons/:lid/delete', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const lesson = await queryOne<MemberLesson>(
    'SELECT * FROM member_lessons WHERE id=$1 AND module_id=$2 AND tenant_id=$3',
    [Number(req.params.lid), Number(req.params.id), tid]);
  if (!lesson) {
    if (isAjax(req)) return void res.json({ ok: false, error: 'Aula não encontrada.' });
    res.redirect(`/admin/members/${req.params.id}/lessons?err=` + encodeURIComponent('Aula não encontrada.')); return;
  }
  rmFile(lesson.cover_image);
  if (lesson.video_type === 'upload') rmFile(lesson.video_url);
  await queryRun('DELETE FROM member_progress WHERE lesson_id=$1', [lesson.id]);
  await queryRun('DELETE FROM member_lessons WHERE id=$1 AND tenant_id=$2', [lesson.id, tid]);
  if (isAjax(req)) return void res.json({ ok: true, success: 'Aula excluída.' });
  res.redirect(`/admin/members/${req.params.id}/lessons?msg=` + encodeURIComponent('Aula excluída.'));
});

router.post('/admin/members/:id/lessons/reorder', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const { order } = req.body as { order?: string[] };
  if (!order || !Array.isArray(order)) { res.json({ ok: false }); return; }
  for (let i = 0; i < order.length; i++) {
    await queryRun('UPDATE member_lessons SET sort_order=$1,updated_at=NOW() WHERE id=$2 AND module_id=$3 AND tenant_id=$4',
      [i + 1, Number(order[i]), Number(req.params.id), tid]);
  }
  res.json({ ok: true });
});

/* ══════════════════════════════════════════════════════════════════════════════
   PROGRESS API
   ══════════════════════════════════════════════════════════════════════════════ */

router.post('/api/member/progress/toggle', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const { lesson_id } = req.body as { lesson_id?: number };
  if (!lesson_id) { res.json({ ok: false }); return; }
  const existing = await queryOne<{ id: number }>(
    'SELECT id FROM member_progress WHERE tenant_id=$1 AND lesson_id=$2', [tid, lesson_id]);
  if (existing) {
    await queryRun('DELETE FROM member_progress WHERE tenant_id=$1 AND lesson_id=$2', [tid, lesson_id]);
    res.json({ ok: true, completed: false });
  } else {
    await queryRun('INSERT INTO member_progress (tenant_id,lesson_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [tid, lesson_id]);
    res.json({ ok: true, completed: true });
  }
});

router.get('/api/member/progress', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const rows = await query<{ lesson_id: number }>('SELECT lesson_id FROM member_progress WHERE tenant_id=$1', [tid]);
  res.json({ completed: rows.map(r => r.lesson_id) });
});

/* ══════════════════════════════════════════════════════════════════════════════
   CLIENT — MEMBER AREA
   ══════════════════════════════════════════════════════════════════════════════ */

router.get('/area-de-membros', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const categories = await query<MemberCategory>(
    'SELECT * FROM member_categories WHERE tenant_id=$1 ORDER BY sort_order ASC, created_at ASC', [tid]);
  const modules = await query<MemberModule>(
    'SELECT * FROM member_modules WHERE tenant_id=$1 ORDER BY sort_order ASC, created_at ASC', [tid]);
  const counts = await query<{ module_id: number; total: number }>(
    'SELECT module_id, COUNT(*)::int as total FROM member_lessons WHERE tenant_id=$1 GROUP BY module_id', [tid]);
  const progress = await query<{ module_id: number; completed: number }>(
    `SELECT ml.module_id, COUNT(mp.id)::int as completed
     FROM member_lessons ml
     LEFT JOIN member_progress mp ON mp.lesson_id=ml.id AND mp.tenant_id=$1
     WHERE ml.tenant_id=$1 GROUP BY ml.module_id`, [tid]);
  const countMap: Record<number, number> = Object.fromEntries(counts.map(c => [c.module_id, c.total]));
  const progressMap: Record<number, number> = Object.fromEntries(progress.map(p => [p.module_id, p.completed]));
  res.render('member-area', { title: 'Área de Membros', categories, modules, countMap, progressMap, memberView: true });
});

router.get('/area-de-membros/:id', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  const mod = await getModule(Number(req.params.id), tid);
  if (!mod) { res.redirect('/area-de-membros'); return; }
  const lessons = await getLessons(mod.id, tid);
  const lessonIds = lessons.map(l => l.id);
  let completedIds: number[] = [];
  if (lessonIds.length > 0) {
    const rows = await query<{ lesson_id: number }>(
      'SELECT lesson_id FROM member_progress WHERE tenant_id=$1 AND lesson_id = ANY($2::int[])',
      [tid, lessonIds]);
    completedIds = rows.map(r => r.lesson_id);
  }
  res.render('member-module', { title: mod.title, module: mod, lessons, completedIds, memberView: true });
});

export default router;
